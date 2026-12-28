-- Phase 8 T3: tournament rosters. Players answer In, Maybe or Out by a date the coach sets. Spots go in the order
-- players said In, with separate field and goalie limits, and everyone after that waits in the same order. A coach can
-- change the roster by hand and sort it into teams, which players see once the coach publishes them.
-- Every change to one tournament's roster locks its tournaments row first, so answers are taken one at a time.

alter table public.tournaments
  add column field_cap integer check (field_cap between 0 and 200),
  add column goalie_cap integer check (goalie_cap between 0 and 50),
  add column team_count smallint not null default 1 check (team_count between 1 and 4),
  add column teams_published_at timestamptz,
  add column announced_at timestamptz,
  add constraint tournaments_caps_together check ((field_cap is null) = (goalie_cap is null));
comment on column public.tournaments.announced_at is
  'When players could first answer In. Cap number clashes count from it (T5); it never moves once set.';

create table public.tournament_players (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  answer text not null check (answer in ('in', 'maybe', 'out')),
  role text check (role in ('field', 'goalie')),
  status text check (status in ('spot', 'waitlist')),
  said_in_at timestamptz,
  team smallint check (team between 1 and 4),
  answered_at timestamptz not null default now(),
  primary key (tournament_id, user_id),
  constraint tournament_players_in check (
    case when answer = 'in' then role is not null and status is not null and said_in_at is not null
         else role is null and status is null and said_in_at is null end
  ),
  constraint tournament_players_team_needs_spot check (team is null or status = 'spot')
);
comment on table public.tournament_players is
  'Each player''s answer to a tournament, with their spot or waitlist place and team. One row a player, so one team.';
comment on column public.tournament_players.said_in_at is
  'When their current In was given. It sets the order of spots, and later the order for cap numbers.';
create index tournament_players_user_idx on public.tournament_players (user_id);
create index tournament_players_line_idx on public.tournament_players (tournament_id, role, status, said_in_at);
alter table public.tournament_players enable row level security;
revoke all on public.tournament_players from anon, authenticated;

create function public.pacific_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Los_Angeles')::date
$$;

create function public.tournament_answers_open(t public.tournaments) returns boolean
language sql stable set search_path = '' as $$
  select t.response_due_on is not null and t.field_cap is not null
    and t.response_due_on >= public.pacific_today() and t.starts_on > public.pacific_today()
$$;
comment on function public.tournament_answers_open(public.tournaments) is
  'Players can answer In or Maybe: the reply date and both limits are set, and neither the date nor the start passed.';

-- Why this player can't say In, or null. The same account checks as signing up for a session.
create function public.tournament_join_problem(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  tier public.tiers := public.tier_of(p_user, now());
  missing text;
  owed text := public.owed_problem(p_user);
begin
  if tier.id is not null and not tier.can_sign_up then
    return 'Your account cannot sign up right now. Talk to a coach.';
  end if;
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

create function public.tell_tournament_spot(p_tournament uuid, p_user uuid) returns void
language sql security definer set search_path = '' as $$
  select public.queue_email(p_user, 'tournament', 'You have a spot: ' || t.name,
    'You have a spot on the roster for ' || t.name || ', starting '
      || to_char(t.starts_on, 'FMDay Mon FMDD') || '.' || chr(10) || chr(10)
      || 'If you can''t make it, change your answer to Out: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.tournaments t where t.id = p_tournament
$$;

-- Give free spots to the waitlist, in the order players said In. The caller holds the tournament's row lock.
create function public.fill_tournament(p_tournament uuid, p_skip_notice uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  position_role text;
  free integer;
  next_player uuid;
begin
  select * into t from public.tournaments where id = p_tournament;
  if t.field_cap is null or t.starts_on <= public.pacific_today() then return; end if;
  foreach position_role in array array['field', 'goalie'] loop
    select case position_role when 'field' then t.field_cap else t.goalie_cap end - count(*) into free
    from public.tournament_players p
    where p.tournament_id = p_tournament and p.role = position_role and p.status = 'spot';
    for next_player in
      select p.user_id from public.tournament_players p
      where p.tournament_id = p_tournament and p.role = position_role and p.status = 'waitlist'
        and coalesce((public.tier_of(p.user_id, now())).can_sign_up, true)
      order by p.said_in_at, p.user_id limit greatest(free, 0)
    loop
      update public.tournament_players p set status = 'spot'
      where p.tournament_id = p_tournament and p.user_id = next_player;
      if next_player is distinct from p_skip_notice then
        perform public.tell_tournament_spot(p_tournament, next_player);
      end if;
    end loop;
  end loop;
end;
$$;
comment on function public.fill_tournament(uuid, uuid) is
  'Moves waitlisted players into free spots, oldest In first, and emails them. p_skip_notice sees it on screen.';

create function public.answer_tournament(p_tournament uuid, p_answer text, p_role text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t public.tournaments;
  mine public.tournament_players;
  problem text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_answer is null or p_answer not in ('in', 'maybe', 'out') then raise exception 'Answer In, Maybe or Out.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  -- Held until commit, so an account can't close while it takes a spot.
  perform 1 from public.profiles p where p.id = me and p.closed_at is null for key share;
  if not found then raise exception 'Sign in first.'; end if;
  if t.starts_on <= public.pacific_today() then
    raise exception 'This tournament has started. Talk to a coach about any change.';
  end if;
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;

  if p_answer = 'in' and mine.answer = 'in' then
    if p_role is distinct from mine.role then
      raise exception 'You answered In as a %. To switch, answer Out, then In again.',
        case mine.role when 'goalie' then 'goalie' else 'field player' end;
    end if;
    return jsonb_build_object('answer', 'in', 'status', mine.status);
  end if;

  if p_answer <> 'out' and not public.tournament_answers_open(t) then
    raise exception '%', case when t.response_due_on is null or t.field_cap is null
      then 'This tournament isn''t taking answers yet.'
      else 'The reply date has passed. Ask a coach about a spot.' end;
  end if;
  if p_answer = 'in' then
    perform public.refuse_if_bookings_paused();
    if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
    if (case p_role when 'goalie' then t.goalie_cap else t.field_cap end) = 0 then
      raise exception 'This tournament has no % spots.', p_role;
    end if;
    problem := public.tournament_join_problem(me);
    if problem is not null then raise exception '%', problem; end if;
  end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (
    p_tournament, me, p_answer,
    case when p_answer = 'in' then p_role end,
    case when p_answer = 'in' then 'waitlist' end,
    case when p_answer = 'in' then clock_timestamp() end,
    clock_timestamp()
  )
  on conflict (tournament_id, user_id) do update set
    answer = excluded.answer, role = excluded.role, status = excluded.status, said_in_at = excluded.said_in_at,
    team = null, answered_at = excluded.answered_at;
  perform public.fill_tournament(p_tournament, me);
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;
  perform public.log_action(me, 'tournament', me, null,
    'Answered ' || initcap(p_answer) || ' for ' || t.name
      || case mine.status when 'spot' then ' and has a spot' when 'waitlist' then ' and is on the waitlist'
                          else '' end);
  return jsonb_build_object('answer', mine.answer, 'status', mine.status);
end;
$$;
comment on function public.answer_tournament(uuid, text, text) is
  'The signed-in player answers In (as field or goalie), Maybe or Out. In takes a free spot or joins the waitlist.';

create function public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  had public.tournament_players;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.field_cap is null then raise exception 'Set the field and goalie spots first.'; end if;
  perform 1 from public.profiles p where p.id = p_user and p.closed_at is null for key share;
  if not found then raise exception 'No account for that player.'; end if;
  if public.is_under_18(p_user) then raise exception '%', public.under_18_message(); end if;
  select * into had from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = p_user;
  if had.status = 'spot' and had.role = p_role then return; end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (p_tournament, p_user, 'in', p_role, 'spot', clock_timestamp(), clock_timestamp())
  on conflict (tournament_id, user_id) do update set
    answer = 'in', role = excluded.role, status = 'spot', said_in_at = coalesce(p.said_in_at, excluded.said_in_at);
  perform public.fill_tournament(p_tournament);
  if had.status is distinct from 'spot' then perform public.tell_tournament_spot(p_tournament, p_user); end if;
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    'Gave ' || public.person_name(p_user) || ' a ' || p_role || ' spot at ' || t.name);
end;
$$;
comment on function public.coach_give_tournament_spot(uuid, uuid, text) is
  'Coach-only: put a player on the roster, whatever their answer and even over the limit, or change their position.';

create function public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  update public.tournament_players p
  set answer = 'out', role = null, status = null, said_in_at = null, team = null, answered_at = clock_timestamp()
  where p.tournament_id = p_tournament and p.user_id = p_user and p.answer = 'in';
  if not found then raise exception 'They are no longer on this list.'; end if;
  perform public.fill_tournament(p_tournament);
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    'Removed ' || public.person_name(p_user) || ' from ' || t.name);
end;
$$;
comment on function public.coach_remove_tournament_player(uuid, uuid) is
  'Coach-only: take a player off the roster or waitlist. A free spot goes to the next player waiting.';

-- p_teams maps player ids to a team number, or null for no team. Players left out keep theirs.
create function public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  changed integer;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.team_count < 2 then raise exception 'Set two or more teams first.'; end if;
  if p_teams is null or jsonb_typeof(p_teams) <> 'object' then raise exception 'Pick a team for each player.'; end if;
  if exists (
    select 1 from jsonb_each_text(p_teams) e
    where e.value is not null and (e.value !~ '^[1-4]$' or e.value::integer > t.team_count)
  ) then raise exception 'Pick one of this tournament''s teams.'; end if;
  update public.tournament_players p set team = e.value::smallint
  from jsonb_each_text(p_teams) e
  where p.tournament_id = p_tournament and p.user_id::text = e.key and p.status = 'spot';
  get diagnostics changed = row_count;
  if changed <> (select count(*) from jsonb_object_keys(p_teams)) then
    raise exception 'The roster changed. Check it and save the teams again.';
  end if;
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved teams for ' || t.name);
end;
$$;
comment on function public.coach_set_tournament_teams(uuid, jsonb) is
  'Coach-only: sort players with a spot into teams. Players see teams once they are published.';

create function public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if coalesce(p_published, false) then
    if t.team_count < 2 then raise exception 'Set two or more teams first.'; end if;
    if not exists (select 1 from public.tournament_players p where p.tournament_id = p_tournament and p.status = 'spot')
      or exists (select 1 from public.tournament_players p
                 where p.tournament_id = p_tournament and p.status = 'spot' and p.team is null) then
      raise exception 'Put every player on a team first.';
    end if;
  end if;
  update public.tournaments set teams_published_at = case when p_published then now() end where id = p_tournament;
  perform public.log_action(auth.uid(), 'tournament', null, null,
    case when p_published then 'Published teams for ' else 'Hid teams for ' end || t.name);
end;
$$;
comment on function public.coach_publish_tournament_teams(uuid, boolean) is
  'Coach-only: show the teams to players, or hide them again.';

create function public.coach_find_tournament_players(p_tournament uuid, p_query text)
returns table (id uuid, name text, email text)
language plpgsql stable security definer set search_path = '' as $$
declare needle text := lower(btrim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if char_length(needle) not between 2 and 254 then return; end if;
  return query
    select pf.id, public.person_name(pf.id), case when public.is_admin() then pf.email end
    from public.profiles pf
    where pf.closed_at is null
      and (strpos(lower(concat_ws(' ', pf.first_name, pf.last_name)), needle) > 0
           or (public.is_admin() and strpos(lower(pf.email), needle) > 0))
      and not exists (select 1 from public.tournament_players p
                      where p.tournament_id = p_tournament and p.user_id = pf.id and p.status = 'spot')
    order by pf.first_name, pf.last_name, pf.id limit 8;
end;
$$;
comment on function public.coach_find_tournament_players(uuid, text) is
  'Coach-only: look up accounts by name to give a spot to. Emails are searched and shown for admins.';

-- One object a tournament. Players get the names on the roster, with teams once published. Coaches also get the
-- waitlist, the other answers and unpublished teams.
create function public.tournament_rosters() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare staff boolean := public.is_staff();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return coalesce((
    select jsonb_object_agg(r.tournament_id, r.players) from (
      select p.tournament_id, jsonb_agg(
        case when staff then jsonb_build_object(
          'user_id', p.user_id, 'name', public.person_name(p.user_id), 'answer', p.answer, 'role', p.role,
          'status', p.status, 'said_in_at', p.said_in_at, 'team', p.team, 'cap_numbers', pf.cap_numbers
        ) else jsonb_build_object(
          'name', coalesce(nullif(btrim(pf.first_name || case when pf.last_name <> ''
            then ' ' || left(pf.last_name, 1) || '.' else '' end), ''), 'Player'),
          'role', p.role, 'status', p.status,
          'team', case when t.team_count > 1 and t.teams_published_at is not null then p.team end
        ) end
        order by p.answer, p.status, p.role, p.said_in_at, p.answered_at, p.user_id
      ) as players
      from public.tournament_players p
      join public.tournaments t on t.id = p.tournament_id
      join public.profiles pf on pf.id = p.user_id
      where t.ends_on >= public.pacific_today() and (staff or p.status = 'spot')
      group by p.tournament_id
    ) r
  ), '{}'::jsonb);
end;
$$;
comment on function public.tournament_rosters() is
  'Rosters of upcoming tournaments, as much of each as the caller may see.';

drop function public.tournament_calendar();
create function public.tournament_calendar()
returns table (
  id uuid,
  name text,
  starts_on date,
  ends_on date,
  pool_name text,
  price_cents integer,
  response_due_on date,
  payment_due_on date,
  is_big boolean,
  golden_gate_from date,
  field_cap integer,
  goalie_cap integer,
  team_count smallint,
  teams_published boolean,
  answers_open boolean,
  field_taken integer,
  goalie_taken integer,
  my_answer text,
  my_role text,
  my_status text,
  my_place integer,
  my_team smallint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return query
    select t.id, t.name, t.starts_on, t.ends_on, t.pool_name, t.price_cents,
      t.response_due_on, t.payment_due_on, t.is_big,
      case when t.is_big then date_trunc('week', t.starts_on::timestamp)::date end,
      t.field_cap, t.goalie_cap, t.team_count, t.team_count > 1 and t.teams_published_at is not null,
      public.tournament_answers_open(t), taken.field, taken.goalie,
      me.answer, me.role, me.status,
      case when me.status = 'waitlist' then (
        select count(*)::integer from public.tournament_players w
        where w.tournament_id = t.id and w.role = me.role and w.status = 'waitlist'
          and (w.said_in_at, w.user_id) <= (me.said_in_at, me.user_id)
      ) end,
      case when t.team_count > 1 and t.teams_published_at is not null then me.team end
    from public.tournaments t
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    cross join lateral (
      select count(*) filter (where p.role = 'field')::integer as field,
        count(*) filter (where p.role = 'goalie')::integer as goalie
      from public.tournament_players p where p.tournament_id = t.id and p.status = 'spot'
    ) taken
    where t.ends_on >= public.pacific_today()
    order by t.starts_on, t.ends_on, t.name, t.id;
end;
$$;
comment on function public.tournament_calendar() is
  'Upcoming tournaments for signed-in players, with their own answer, spot and published team, and the Monday of each '
  'flagged tournament week.';

drop function public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean);
create function public.coach_save_tournament(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_id uuid default null,
  p_pool_name text default null,
  p_price_cents integer default null,
  p_response_due_on date default null,
  p_payment_due_on date default null,
  p_is_big boolean default false,
  p_field_cap integer default null,
  p_goalie_cap integer default null,
  p_team_count integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if chosen_name is null or length(chosen_name) > 120 then
    raise exception 'Enter a tournament name (120 characters or fewer).';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Enter a start date and an end date on or after it.';
  end if;
  if length(chosen_pool) > 120 then raise exception 'Enter a pool name of 120 characters or fewer.'; end if;
  if p_price_cents < 0 then raise exception 'Enter a nonnegative tournament price.'; end if;
  if p_response_due_on >= p_starts_on then raise exception 'Set the reply date before the start date.'; end if;
  if (p_field_cap is null) <> (p_goalie_cap is null) then
    raise exception 'Enter both the field and goalie spots. Use 0 if there are none.';
  end if;
  if p_field_cap not between 0 and 200 or p_goalie_cap not between 0 and 50 then
    raise exception 'Enter up to 200 field spots and up to 50 goalie spots.';
  end if;
  if p_team_count not between 1 and 4 then raise exception 'Pick 1 to 4 teams.'; end if;

  if p_id is null then
    insert into public.tournaments (name, starts_on, ends_on, created_by)
    values (chosen_name, p_starts_on, p_ends_on, auth.uid()) returning * into t;
  else
    select * into t from public.tournaments where id = p_id for update;
    if not found then raise exception 'Tournament not found.'; end if;
    if p_field_cap is null and exists (
      select 1 from public.tournament_players p where p.tournament_id = p_id and p.answer = 'in'
    ) then raise exception 'Players have already answered In. Keep the field and goalie spots.'; end if;
  end if;
  update public.tournaments set
    name = chosen_name,
    starts_on = p_starts_on,
    ends_on = p_ends_on,
    pool_name = chosen_pool,
    price_cents = p_price_cents,
    response_due_on = p_response_due_on,
    payment_due_on = p_payment_due_on,
    is_big = coalesce(p_is_big, false),
    field_cap = p_field_cap,
    goalie_cap = p_goalie_cap,
    team_count = coalesce(p_team_count, team_count),
    teams_published_at = case when coalesce(p_team_count, team_count) > 1 then teams_published_at end
  where id = t.id returning * into t;
  if t.announced_at is null and public.tournament_answers_open(t) then
    update public.tournaments set announced_at = now() where id = t.id;
  end if;
  update public.tournament_players set team = null
  where tournament_id = t.id and (t.team_count = 1 or team > t.team_count) and team is not null;
  perform public.fill_tournament(t.id);
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return t.id;
end;
$$;
comment on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer
) is
  'Coach-only: add a tournament with its name and dates, or edit it. Players can answer once it has a reply date and '
  'both spot limits; more spots go to the waitlist right away.';

-- Closing an account: a spot or waitlist place blocks it, like an upcoming session, and other answers are deleted.
create function public.forget_closed_tournament_answers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.tournament_players where user_id = new.id and answer <> 'in';
  return new;
end;
$$;
create trigger profiles_closed_tournaments after update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null)
  execute function public.forget_closed_tournament_answers();

create or replace function public.account_closing(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  pf public.profiles; n int; owed int; owed_n int; left_n int; m record;
  blockers text[] := '{}'; warnings text[] := '{}';
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  select * into pf from public.profiles where id = p_user;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('closed', true, 'blockers', '[]'::jsonb, 'warnings', '[]'::jsonb);
  end if;

  if pf.role in ('admin', 'coach') then
    blockers := blockers || 'Staff can''t close their account. Ask an admin to make you a player first.'::text;
  end if;
  select count(*) into n from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist')
    and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, '
                                   'so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*) into n from public.tournament_players tp join public.tournaments tt on tt.id = tp.tournament_id
  where tp.user_id = p_user and tp.answer = 'in' and tt.starts_on > today;
  if n > 0 then
    blockers := blockers || format('You answered In for %s upcoming %s. Change your answer to Out first.',
                                   n, case when n = 1 then 'tournament' else 'tournaments' end);
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null
    and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you attended. Pay it first.', public.fmt_money(owed), owed_n,
                                   case when owed_n = 1 then 'session' else 'sessions' end);
  end if;

  select ms.*, pl.name as plan_name, pl.billing into m
  from public.memberships ms join public.plans pl on pl.id = ms.plan_id
  where ms.user_id = p_user and ms.status in ('active', 'past_due')
    and coalesce(ms.current_period_end, 'infinity') > now();
  if found then
    if m.billing = 'coach' then
      warnings := warnings || 'Your Complimentary plan ends.'::text;
    else
      warnings := warnings || format('Your %s membership ends now%s, with no refund for the time left.%s', m.plan_name,
        case when m.current_period_end is null then ''
             else ' (it would have run through ' ||
               to_char((m.current_period_end - interval '1 minute') at time zone 'America/Los_Angeles',
                       'FMMon FMDD, YYYY') || ')' end,
        case when m.stripe_subscription_id is not null and not m.cancel_at_period_end
             then ' It won''t renew.' else '' end);
    end if;
  end if;
  select coalesce(sum(public.credits_left(c.id)), 0)::int into left_n from public.credits c
  where c.user_id = p_user and (c.expires_on is null or c.expires_on >= today);
  if left_n > 0 then
    warnings := warnings || format('Your %s unused %s will be lost.', left_n,
                                   case when left_n = 1 then 'credit' else 'credits' end);
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$$;

-- The data export lists the player's tournament answers.
create or replace function public.my_data() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'usawp'
    AS $$
declare base jsonb := public.my_data_before_credit();
begin
  base := base || jsonb_build_object('about', (base ->> 'about') || ' It leaves out coaches'' notes on your profile '
    || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
    || 'To ask about those, email secretary@tsunamipolo.org.');
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('tournaments', coalesce((select jsonb_agg(jsonb_build_object(
                   'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on, 'answer', tp.answer,
                   'position', tp.role, 'place', tp.status, 'said_in_at', tp.said_in_at,
                   'team', case when t.teams_published_at is not null then tp.team end) order by t.starts_on, t.id)
                 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                 where tp.user_id = auth.uid()), '[]'::jsonb))
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number,
                                                                           'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb),
                   'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                                 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                                 where x.user_id = auth.uid() and b.kind = 'usa_water_polo' and x.on_trial is not null
                                 order by b.version desc limit 1)))
              || jsonb_build_object('skills', jsonb_build_object(
                   'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
                     from public.player_skill_status st where st.user_id = auth.uid()), '{}'::jsonb),
                   'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
                     'note', n.note, 'updated_at', n.updated_at
                   )) from public.player_skill_notes n where n.player_id = auth.uid()), '{}'::jsonb)));
end;
$$;

-- A tournament spot also reaches phones, and opens the Tournaments page.
create or replace function public.email_to_push() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind in ('promoted', 'owed') then '/#practices'
           when new.kind = 'tournament' then '/#tournaments' else '/#account' end);
  end if;
  return null;
end;
$$;

drop trigger email_outbox_push on public.email_outbox;
create trigger email_outbox_push after insert on public.email_outbox for each row
  when (new.kind in ('promoted', 'owed', 'payment_failed', 'membership_ending', 'membership_code_ending',
                     'membership_code_ended', 'tournament'))
  execute function public.email_to_push();

revoke execute on function public.pacific_today(), public.tournament_answers_open(public.tournaments),
  public.tournament_join_problem(uuid), public.tell_tournament_spot(uuid, uuid), public.fill_tournament(uuid, uuid),
  public.forget_closed_tournament_answers() from public, anon, authenticated;
revoke execute on function public.answer_tournament(uuid, text, text),
  public.tournament_rosters(), public.tournament_calendar(),
  public.coach_give_tournament_spot(uuid, uuid, text), public.coach_remove_tournament_player(uuid, uuid),
  public.coach_set_tournament_teams(uuid, jsonb), public.coach_publish_tournament_teams(uuid, boolean),
  public.coach_find_tournament_players(uuid, text),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer)
  from public, anon;
grant execute on function public.answer_tournament(uuid, text, text),
  public.tournament_rosters(), public.tournament_calendar(),
  public.coach_give_tournament_spot(uuid, uuid, text), public.coach_remove_tournament_player(uuid, uuid),
  public.coach_set_tournament_teams(uuid, jsonb), public.coach_publish_tournament_teams(uuid, boolean),
  public.coach_find_tournament_players(uuid, text),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer)
  to authenticated;
