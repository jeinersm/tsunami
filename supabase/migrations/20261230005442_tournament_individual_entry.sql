-- Individual entry uses the coach's published team assignment as confirmation.
alter table public.tournaments add column individual_entry boolean not null default false;
comment on column public.tournaments.individual_entry is
  'Players with a published Tsunami team assignment register individually with the host.';

-- The same published assignment controls the roster, the calendar and payment eligibility.
create function public.tournament_published_team(t public.tournaments, p public.tournament_players) returns smallint
language sql stable set search_path = '' as $$
  select case when t.teams_published_at is not null and p.status = 'spot' then
    case when t.team_count > 1 then p.team when p.spot_at <= t.teams_published_at then 1::smallint end
  end
$$;
revoke all on function public.tournament_published_team(public.tournaments, public.tournament_players)
from public, anon, authenticated;

create or replace function public.tournament_pay_by(t public.tournaments, p_spot_at timestamptz) returns date
language sql stable set search_path = '' as $$
  select case when t.price_cents > 0 and p_spot_at is not null
      and (not t.individual_entry or t.teams_published_at is not null)
    then greatest(t.payment_due_on, (greatest(p_spot_at,
      case when t.individual_entry then t.teams_published_at end) at time zone 'America/Los_Angeles')::date + 3) end
  where t.payment_due_on is not null
$$;
comment on function public.tournament_pay_by(public.tournaments, timestamptz) is
  'The last Pacific day to pay, with at least 3 days after getting a spot or individual-entry roster publication.';

create or replace function public.tournament_payment_state(t public.tournaments, p public.tournament_players)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.status = 'spot' then coalesce(
      (select case tp.method when 'coach' then 'paid_outside' else 'paid' end from public.tournament_payments tp
       where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status = 'paid'),
      case when public.tournament_payable(t)
        and (not t.individual_entry or public.tournament_published_team(t, p) is not null) then
        case when public.tournament_pay_by(t, p.spot_at) < public.pacific_today() then 'late' else 'due' end end)
    else (
      select case when tp.status = 'refund' and public.refunded_so_far(tp.payment_intent) >= tp.amount_cents
                  then 'refunded' else tp.status end
      from public.tournament_payments tp
      where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status in ('dropped', 'refund')
      order by greatest(tp.refund_owed_at, tp.left_at) desc limit 1
    ) end
$$;

create or replace function public.start_tournament_payment(p_user uuid, p_tournament uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  player public.tournament_players;
  mine public.tournament_payments;
  problem text;
begin
  perform public.refuse_if_bookings_paused();
  select * into t from public.tournaments where id = p_tournament for update;
  select p.* into player from public.tournament_players p join public.profiles pf on pf.id = p.user_id
  where p.tournament_id = t.id and p.user_id = p_user and p.status = 'spot' and pf.closed_at is null;
  problem := case
    when t.id is null then 'Tournament not found.'
    when player.user_id is null then 'You need a spot on the roster to pay.'
    when exists (select 1 from public.tournament_payments tp
                 where tp.tournament_id = t.id and tp.user_id = p_user and tp.status = 'paid')
      then 'You already paid for this tournament.'
    when t.starts_on <= public.pacific_today() then 'This tournament has started. Talk to a coach about paying.'
    when t.individual_entry and public.tournament_published_team(t, player) is null
      then 'Your team assignment needs to be published before you can pay.'
    when not public.tournament_payable(t) then 'This tournament isn''t taking payments yet.'
  end;
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.tournament_payments as tp (tournament_id, user_id, role, amount_cents)
  values (t.id, p_user, player.role, t.price_cents)
  on conflict (tournament_id, user_id) where status = 'open'
    do update set amount_cents = excluded.amount_cents, role = excluded.role
  returning * into mine;
  return jsonb_build_object('problem', null, 'id', mine.id, 'amount_cents', mine.amount_cents, 'name', t.name,
    'starts_on', t.starts_on, 'stripe_session_id', mine.stripe_session_id);
end;
$$;

-- Replace the signatures while keeping earlier callers compatible with the optional new argument.
drop function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date
);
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
  p_team_count integer default null,
  p_refund_until date default null,
  p_individual_entry boolean default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  t public.tournaments;
  was public.tournaments;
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
  if p_price_cents between 1 and 49 then raise exception 'Enter a price of $0, or at least $0.50.'; end if;
  if p_payment_due_on >= p_starts_on then raise exception 'Set the pay-by date before the start date.'; end if;
  if p_refund_until >= p_starts_on then raise exception 'Set the refund date before the start date.'; end if;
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
    was := t;
  end if;
  update public.tournaments set
    name = chosen_name,
    starts_on = p_starts_on,
    ends_on = p_ends_on,
    pool_name = chosen_pool,
    price_cents = p_price_cents,
    response_due_on = p_response_due_on,
    payment_due_on = p_payment_due_on,
    refund_until = p_refund_until,
    is_big = coalesce(p_is_big, false),
    field_cap = p_field_cap,
    goalie_cap = p_goalie_cap,
    team_count = coalesce(p_team_count, team_count),
    individual_entry = coalesce(p_individual_entry, individual_entry),
    teams_published_at = case when coalesce(p_team_count, team_count) = team_count
      and coalesce(p_individual_entry, individual_entry) = individual_entry then teams_published_at end
  where id = t.id returning * into t;
  if t.announced_at is null and public.tournament_answers_open(t) then
    update public.tournaments set announced_at = now() where id = t.id;
  end if;
  if public.tournament_payable(t) and t.payment_due_on is distinct from was.payment_due_on then
    if t.payment_due_on < public.pacific_today() then
      raise exception 'Set a pay-by date that hasn''t passed.';
    end if;
    update public.tournament_players set pay_reminded_at = null, pay_late_told_at = null where tournament_id = t.id;
  end if;
  if public.tournament_payable(t) and not coalesce(public.tournament_payable(was), false) then
    perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
      'You can now pay for ' || t.name || '.' || chr(10) || chr(10)
        || public.tournament_pay_line(t.id, p.user_id))
    from public.tournament_players p where p.tournament_id = t.id and public.tournament_payment_state(t, p) = 'due';
  end if;
  update public.tournament_players set team = null
  where tournament_id = t.id and (t.team_count = 1 or team > t.team_count) and team is not null;
  perform public.fill_tournament(t.id);
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return t.id;
end;
$$;
comment on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean
) is 'Coach-only: add or edit a tournament, including how players enter with the host.';
revoke all on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean
) from public, anon;
grant execute on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean
) to authenticated, service_role;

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
  my_team smallint,
  refund_until date,
  my_payment text,
  my_payment_cents integer,
  my_pay_by date,
  my_cap text,
  individual_entry boolean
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
      t.field_cap, t.goalie_cap, t.team_count, t.teams_published_at is not null,
      public.tournament_answers_open(t), taken.field, taken.goalie,
      me.answer, me.role, me.status,
      case when me.status = 'waitlist' then (
        select count(*)::integer from public.tournament_players w
        where w.tournament_id = t.id and w.role = me.role and w.status = 'waitlist'
          and (w.said_in_at, w.user_id) <= (me.said_in_at, me.user_id)
      ) end,
      published.team,
      t.refund_until, public.tournament_payment_state(t, me),
      coalesce((select tp.amount_cents from public.tournament_payments tp
                where tp.tournament_id = t.id and tp.user_id = auth.uid() and tp.status in ('paid', 'dropped', 'refund')
                order by tp.status = 'paid' desc, greatest(tp.refund_owed_at, tp.left_at) desc limit 1), t.price_cents),
      case when me.status = 'spot' and (not t.individual_entry or published.team is not null)
        then public.tournament_pay_by(t, me.spot_at) end, me.cap,
      t.individual_entry
    from public.tournaments t
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    cross join lateral (select public.tournament_published_team(t, me) as team) published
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
  'Upcoming tournaments, the caller''s answer, spot, payment, cap and published team, and each tournament''s '
  'entry method.';
revoke all on function public.tournament_calendar() from public, anon;
grant execute on function public.tournament_calendar() to authenticated, service_role;

create or replace function public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  published public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if coalesce(p_published, false) then
    if not exists (select 1 from public.tournament_players p where p.tournament_id = p_tournament and p.status = 'spot')
    then raise exception 'Add a player to the roster first.'; end if;
    if t.team_count > 1 and exists (select 1 from public.tournament_players p where p.tournament_id = p_tournament
                                     and p.status = 'spot' and p.team is null) then
      raise exception 'Put every player on a team first.';
    end if;
  end if;
  -- For a one-team roster, the publication time identifies the players who held spots when the coach published.
  update public.tournaments set teams_published_at = case when p_published then clock_timestamp() end
  where id = p_tournament returning * into published;
  if p_published and t.individual_entry and public.tournament_payable(published) then
    update public.tournament_players p set pay_reminded_at = null, pay_late_told_at = null
    where p.tournament_id = t.id and public.tournament_payment_state(published, p) = 'due'
      and (public.tournament_published_team(t, p) is null
        or public.tournament_pay_by(t, p.spot_at) is distinct from public.tournament_pay_by(published, p.spot_at));
    perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
      'You can now pay for ' || t.name || '.' || chr(10) || chr(10) || public.tournament_pay_line(t.id, p.user_id))
    from public.tournament_players p
    where p.tournament_id = t.id and public.tournament_published_team(t, p) is null
      and public.tournament_payment_state(published, p) = 'due';
  end if;
  perform public.log_action(auth.uid(), 'tournament', null, null,
    case when p_published then 'Published teams for ' else 'Hid teams for ' end || t.name);
end;
$$;
comment on function public.coach_publish_tournament_teams(uuid, boolean) is
  'Coach-only: publish or hide the roster. Publishing a one-team roster assigns its current players to Team A.';

create or replace function public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) returns void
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
  if t.individual_entry and t.teams_published_at is not null and exists (
    select 1 from jsonb_each_text(p_teams) e join public.tournament_players p on p.user_id::text = e.key
    where p.tournament_id = p_tournament and p.status = 'spot' and p.team is distinct from e.value::smallint
  ) then
    update public.tournaments set teams_published_at = null where id = p_tournament;
  end if;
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

create or replace function public.tournament_rosters() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare staff boolean := public.is_staff(); access text;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  access := public.roster_access();
  return coalesce((
    select jsonb_object_agg(r.tournament_id, r.players) from (
      select p.tournament_id, jsonb_agg(
        case when staff then jsonb_build_object(
          'user_id', p.user_id, 'name', public.person_name(p.user_id), 'answer', p.answer, 'role', p.role,
          'status', p.status, 'said_in_at', p.said_in_at,
          'team', case when t.team_count = 1 then published.team else p.team end,
          'cap_numbers', pf.cap_numbers, 'cap', p.cap,
          'payment', public.tournament_payment_state(t, p),
          'pay_by', case when not t.individual_entry or published.team is not null
            then public.tournament_pay_by(t, p.spot_at) end
        ) else jsonb_build_object(
          'name', coalesce(nullif(btrim(pf.first_name || case when pf.last_name <> ''
            then ' ' || left(pf.last_name, 1) || '.' else '' end), ''), 'Player'),
          'role', p.role, 'status', p.status,
          'team', published.team
        ) end
        order by p.answer, p.status, p.role, p.said_in_at, p.answered_at, p.user_id
      ) as players
      from public.tournament_players p
      join public.tournaments t on t.id = p.tournament_id
      join public.profiles pf on pf.id = p.user_id
      cross join lateral (select public.tournament_published_team(t, p) as team) published
      where t.ends_on >= public.pacific_today() and (staff or p.status = 'spot')
        and (p.user_id = auth.uid() or access in ('staff', 'all') or (access = 'going' and exists (
          select 1 from public.tournament_players me
          where me.tournament_id = p.tournament_id and me.user_id = auth.uid() and me.status = 'spot')))
      group by p.tournament_id
    ) r
  ), '{}'::jsonb);
end;
$$;

create or replace function public.tell_tournament_spot(p_tournament uuid, p_user uuid) returns void
language sql security definer set search_path = '' as $$
  select public.queue_email(p_user, 'tournament',
    (case when t.individual_entry then 'Waiting for team assignment: ' else 'You have a spot: ' end) || t.name,
    (case when t.individual_entry then 'You''re waiting for a Tsunami team assignment for '
      else 'You have a spot on the roster for ' end) || t.name || ', starting '
      || to_char(t.starts_on, 'FMDay Mon FMDD') || '.' || chr(10) || chr(10)
      || public.tournament_pay_line(p_tournament, p_user)
      || 'If you can''t make it, change your answer to Out: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.tournaments t where t.id = p_tournament
$$;
