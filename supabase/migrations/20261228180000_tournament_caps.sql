-- Phase 8 T5: cap numbers for tournaments. A coach asks for suggestions, changes anything, and saves. Each team has its
-- own set: 2 to 15 for field players, 1, 1A or 13 for goalies. Nothing outside tournaments has cap numbers.
-- As in 20261228120000, every change to one tournament locks its tournaments row first.

alter table public.settings add column cap_tie_days integer not null default 7 check (cap_tie_days between 0 and 60);
comment on column public.settings.cap_tie_days is
  'Everyone who says In within this many days of a tournament being announced ties for first when picks clash.';

create function public.tournament_cap_fits(p_role text, p_cap text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_role when 'goalie' then p_cap in ('1', '1A', '13')
                     when 'field' then p_cap ~ '^([2-9]|1[0-5])$' else false end
$$;

alter table public.tournament_players
  add column cap text,
  add constraint tournament_players_cap_fits
    check (cap is null or (status is not distinct from 'spot' and public.tournament_cap_fits(role, cap)));
comment on column public.tournament_players.cap is
  'The cap number a coach saved for them. Cleared when they lose the spot or change position or team.';
create unique index tournament_players_one_cap on public.tournament_players (tournament_id, coalesce(team, 0), cap)
  where cap is not null;

create function public.clear_tournament_cap() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from 'spot' or new.role is distinct from old.role or new.team is distinct from old.team then
    new.cap := null;
  end if;
  return new;
end;
$$;
create trigger tournament_players_cap before update on public.tournament_players
  for each row execute function public.clear_tournament_cap();

-- Sessions attended in the 6 months before p_now, in the app and in TeamUp, counted as the season recap does.
create function public.practices_attended(p_user uuid, p_now timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select (
    (select count(*) from public.signups s join public.practices pr on pr.id = s.practice_id
     where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
       and pr.kind <> 'event' and pr.ends_at <= p_now and pr.starts_at > p_now - interval '6 months')
    + (select count(*) from teamup.attendances a join teamup.customers c on lower(c.email) = lower(a.email)
       where c.linked_user = p_user and a.status = 'Attended'
         and a.starts_at <= p_now and a.starts_at > p_now - interval '6 months')
  )::integer
$$;

-- The order James set for a clash: the higher choice, then who said In first (everyone within cap_tie_days of the
-- announcement ties), then most practices in the previous 6 months, then who saved the number earliest. A player who
-- misses all their picks gets the lowest number left. Choices are only suggested here: nothing is saved.
create function public.coach_suggest_tournament_caps(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t public.tournaments;
  roster jsonb;
  given jsonb := '{}';
  used jsonb := '{}';
  next record;
  p record;
  number text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.team_count > 1 and exists (select 1 from public.tournament_players x
                                  where x.tournament_id = t.id and x.status = 'spot' and x.team is null) then
    raise exception 'Put every player on a team first.';
  end if;

  -- One pick at a time, best claim first. Taking every first choice before any second choice makes this one pass.
  for next in
    select x.user_id, coalesce(x.team, 0)::text as team, pick.cap, pick.choice
    from public.tournament_players x
    join public.profiles pf on pf.id = x.user_id
    cross join lateral unnest(pf.cap_numbers) with ordinality as pick(cap, choice)
    where x.tournament_id = t.id and x.status = 'spot' and public.tournament_cap_fits(x.role, pick.cap)
    order by pick.choice,
      case when x.said_in_at <= t.announced_at
                  + make_interval(days => (select s.cap_tie_days from public.settings s where s.id = 1))
           then '-infinity' else x.said_in_at end,
      public.practices_attended(x.user_id, now()) desc,
      (pf.cap_numbers_added ->> pick.cap)::timestamptz, x.user_id
  loop
    if given ? next.user_id::text or used ? (next.team || ':' || next.cap) then continue; end if;
    given := given || jsonb_build_object(next.user_id, jsonb_build_object('cap', next.cap, 'choice', next.choice));
    used := used || jsonb_build_object(next.team || ':' || next.cap, true);
  end loop;

  -- Goalies first, because they have three numbers and one of them, 13, also fits a field player.
  for p in
    select x.user_id, coalesce(x.team, 0)::text as team, x.role from public.tournament_players x
    where x.tournament_id = t.id and x.status = 'spot' and not given ? x.user_id::text
    order by x.role desc, x.said_in_at, x.user_id
  loop
    select n into number from unnest(case p.role when 'goalie' then array['1', '1A', '13']
      else array['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '14', '15', '13'] end)
      with ordinality as free(n, place)
    where not used ? (p.team || ':' || n) order by place limit 1;
    given := given || jsonb_build_object(p.user_id, jsonb_build_object('cap', number, 'choice', null));
    if number is not null then used := used || jsonb_build_object(p.team || ':' || number, true); end if;
  end loop;
  return given;
end;
$$;
comment on function public.coach_suggest_tournament_caps(uuid) is
  'Coach-only: a cap number for each player with a spot, and which of their choices it was. Saves nothing.';

-- p_caps maps player ids to a cap number, or null for none. Players left out keep theirs.
create function public.coach_save_tournament_caps(p_tournament uuid, p_caps jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  changed integer;
  clash record;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if p_caps is null or jsonb_typeof(p_caps) <> 'object' then
    raise exception 'Pick a cap number for each player.';
  end if;
  -- Cleared first, so two players can swap numbers.
  update public.tournament_players p set cap = null
  where p.tournament_id = t.id and p.status = 'spot' and p_caps ? p.user_id::text;
  get diagnostics changed = row_count;
  if changed <> (select count(*) from jsonb_object_keys(p_caps)) then
    raise exception 'The roster changed. Check it and save the cap numbers again.';
  end if;
  select public.person_name(p.user_id) as name, p.role into clash
  from public.tournament_players p join jsonb_each_text(p_caps) e on e.key = p.user_id::text
  where p.tournament_id = t.id and e.value is not null and not public.tournament_cap_fits(p.role, e.value)
  order by p.user_id limit 1;
  if found then
    raise exception '%''s cap doesn''t fit their position. Field players wear 2 to 15; goalies wear 1, 1A or 13.',
      clash.name;
  end if;
  select coalesce(e.value, p.cap) as cap into clash
  from public.tournament_players p left join jsonb_each_text(p_caps) e on e.key = p.user_id::text
  where p.tournament_id = t.id and p.status = 'spot' and coalesce(e.value, p.cap) is not null
  group by coalesce(p.team, 0), coalesce(e.value, p.cap) having count(*) > 1 order by 1 limit 1;
  if found then raise exception 'Two players on the same team have cap %.', clash.cap; end if;
  update public.tournament_players p set cap = e.value
  from jsonb_each_text(p_caps) e where p.tournament_id = t.id and p.user_id::text = e.key;
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved cap numbers for ' || t.name);
end;
$$;
comment on function public.coach_save_tournament_caps(uuid, jsonb) is
  'Coach-only: save cap numbers for players with a spot. Each player sees their own.';

create or replace function public.tournament_rosters() returns jsonb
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
          'status', p.status, 'said_in_at', p.said_in_at, 'team', p.team, 'cap_numbers', pf.cap_numbers, 'cap', p.cap,
          'payment', public.tournament_payment_state(t, p), 'pay_by', public.tournament_pay_by(t, p.spot_at)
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
  my_cap text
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
      case when t.team_count > 1 and t.teams_published_at is not null then me.team end,
      t.refund_until, public.tournament_payment_state(t, me),
      coalesce((select tp.amount_cents from public.tournament_payments tp
                where tp.tournament_id = t.id and tp.user_id = auth.uid() and tp.status in ('paid', 'dropped', 'refund')
                order by tp.status = 'paid' desc, greatest(tp.refund_owed_at, tp.left_at) desc limit 1), t.price_cents),
      case when me.status = 'spot' then public.tournament_pay_by(t, me.spot_at) end, me.cap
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
  'Upcoming tournaments for signed-in players, with their own answer, spot, payment, cap and published team, and '
  'the Monday of each flagged tournament week.';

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
                   'position', tp.role, 'place', tp.status, 'cap', tp.cap, 'said_in_at', tp.said_in_at,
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

revoke execute on function public.tournament_cap_fits(text, text), public.clear_tournament_cap(),
  public.practices_attended(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke execute on function public.tournament_calendar(), public.coach_suggest_tournament_caps(uuid),
  public.coach_save_tournament_caps(uuid, jsonb) from public, anon;
grant execute on function public.tournament_calendar(), public.coach_suggest_tournament_caps(uuid),
  public.coach_save_tournament_caps(uuid, jsonb) to authenticated, service_role;
