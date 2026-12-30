-- Smaller booking, money and TeamUp fixes found by the bug hunt of December 30, 2026.
--   * TeamUp practices count in the season rank and match and in practices_attended. The import saves 'attended' in
--     lowercase, and these looked for 'Attended'. A booking carried over from TeamUp counts once, from its signup.
--   * Complimentary, and a membership carried over from TeamUp,
-- no longer replace a subscription Stripe can still charge.
--   * Closing an account warns about account credit and about a paused membership.
--   * The public schedule counts spots booked in TeamUp.
--   * Picking a date whose practice was canceled adds it again. Weekly ranges still leave canceled dates alone.
--   * A pool closure also tells players who were midway through paying.
--   * Marking a waitlisted player paid records the price.
--   * Changing roles on the waitlist takes a free spot in the new role, in turn.
--   * After an admin pauses a member, they hear how many spots that member still has booked in that time.

create or replace function public.season_for(p_user uuid, p_now timestamp with time zone) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare today date := (p_now at time zone 'America/Los_Angeles')::date;
  this_year int := extract(year from today); recap_year int; mine jsonb; milestone int; recap jsonb; back boolean;
  my_rank int; my_match jsonb; match_on boolean;
  first boolean; lifetime int;
begin
  select p.season_match_on into match_on
    from public.profiles p where p.id = p_user and p.closed_at is null and not p.season_notes_off;
  if not found then
    return jsonb_build_object('on', false);
  end if;
  recap_year := case when extract(month from today) = 1 then this_year - 1 else this_year end;

  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'day', (at at time zone 'America/Los_Angeles')::date,
    'pool', pool)), '[]'::jsonb) into mine
  from (
    select pr.starts_at as at, pr.title as pool
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
    union all
    select (x ->> 'starts_at')::timestamptz, x ->> 'venue'
    from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
      where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= p_now
  ) went;

  select case when count(*) in (5, 10, 25, 50, 75, 100, 150, 200) and max((x ->> 'at')::timestamptz)
    > p_now - interval '7 days' then count(*) end into milestone
  from jsonb_array_elements(mine) x where extract(year from (x ->> 'day')::date) = this_year;

  -- Every practice they have been to, TeamUp history included. Only the exact count shows, so someone who passed a
  -- number before this existed, or whose TeamUp history is linked later, waits for the next one.
  select case when count(*) > 0 and (count(*) in (10, 25) or count(*) % 50 = 0)
    and max((x ->> 'at')::timestamptz) > p_now - interval '7 days' then count(*) end into lifetime
  from jsonb_array_elements(mine) x;

  select coalesce(max((x ->> 'at')::timestamptz) < p_now - interval '60 days', false) into back
  from jsonb_array_elements(mine) x;

  -- The week after someone's first practice ever. Coaches, people an admin has marked as not new and members brought
  -- over from TeamUp have been before, whatever their history here says, and so had anyone who came before the club
  -- started counting new players (settings.new_player_from).
  select count(*) = 1 and max((x ->> 'at')::timestamptz) > p_now - interval '7 days'
      and max((x ->> 'day')::date) >= (select st.new_player_from from public.settings st where st.id = 1)
      and coalesce(public.dropin_exempt(p_user), '') not in ('staff', 'lifted')
      and not exists (select 1 from public.memberships m where m.user_id = p_user and m.source = 'teamup')
    into first
  from jsonb_array_elements(mine) x;

  -- All club attendances in recap_year for active (non-closed) profiles, used for private rank and opted-in match.
  with all_went as (
    select s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
    from public.signups s
    join public.practices pr on pr.id = s.practice_id
    join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
    where s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
      and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    union all
    select c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
    from teamup.attendances a
    join teamup.customers c on lower(c.email) = lower(a.email) and c.linked_user is not null
    join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
    where teamup.session_status(a.status, a.starts_at) = 'came' and a.starts_at <= p_now
      and not exists (select 1 from public.signups carried
      where carried.user_id = c.linked_user and carried.practice_id = a.practice_id and carried.from_teamup)
      and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
  ), totals as (
    select user_id, count(*) as n from all_went group by user_id
  ), ranked as (
    select user_id, dense_rank() over (order by n desc) as rk from totals
  )
  select rk into my_rank from ranked where user_id = p_user;

  if match_on then
    with my_days as (
      select distinct (x ->> 'day')::date as day
      from jsonb_array_elements(mine) x
      where extract(year from (x ->> 'day')::date) = recap_year
    ), other_days as (
      select distinct s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
      from public.signups s
      join public.practices pr on pr.id = s.practice_id
      join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where s.user_id <> p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= p_now
        and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
      union
      select distinct c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
      from teamup.attendances a
      join teamup.customers c on lower(c.email) = lower(a.email)
        and c.linked_user is not null and c.linked_user <> p_user
      join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where teamup.session_status(a.status, a.starts_at) = 'came' and a.starts_at <= p_now
      and not exists (select 1 from public.signups carried
      where carried.user_id = c.linked_user and carried.practice_id = a.practice_id and carried.from_teamup)
        and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    ), shared as (
      select o.user_id, count(*) as shared_days, max(o.day) as last_day
      from other_days o join my_days m on m.day = o.day
      group by o.user_id
      having count(*) >= 2
      order by count(*) desc, max(o.day) desc, o.user_id asc
      limit 1
    )
    select jsonb_build_object(
      'name', trim(coalesce(pf.first_name, '') || case when nullif(trim(pf.last_name), '') is not null
        then ' ' || left(trim(pf.last_name), 1) || '.' else '' end),
      'shared_days', s.shared_days
    ) into my_match
    from shared s join public.profiles pf on pf.id = s.user_id;
  end if;

  with days as (
    select (x ->> 'day')::date as day, nullif(trim(x ->> 'pool'), '') as pool from jsonb_array_elements(mine) x
    where extract(year from (x ->> 'day')::date) = recap_year
  ), pools as (
    select pool, count(*) as n from days where pool is not null group by pool order by n desc, max(day) desc limit 1
  ), weeks as (
    select distinct date_trunc('week', day)::date as week from days
  ), runs as (
    select count(*) as n from (select week - 7 * (row_number() over (order by week))::int as run from weeks) w
    group by run
  )
  select jsonb_build_object('season', recap_year, 'practices', count(*),
    'pool', (select pool from pools), 'pool_practices', (select n from pools),
    'streak', (select max(n) from runs),
    'rank', my_rank,
    'match', my_match,
    'ready', today >= make_date(recap_year, 12, 15)) into recap
  from days having count(*) > 0;

  return jsonb_build_object('on', true, 'milestone', milestone, 'recap', recap, 'back', back, 'match_on', match_on,
    'first', coalesce(first, false), 'lifetime', lifetime);
end;
$$;

create or replace function public.practices_attended(p_user uuid, p_now timestamp with time zone) returns integer
  language sql stable security definer
  set search_path to ''
  as $$
  select (
    (select count(*) from public.signups s join public.practices pr on pr.id = s.practice_id
     where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
       and pr.kind <> 'event' and pr.ends_at <= p_now and pr.starts_at > p_now - interval '6 months')
    + (select count(*) from teamup.attendances a join teamup.customers c on lower(c.email) = lower(a.email)
       where c.linked_user = p_user and teamup.session_status(a.status, a.starts_at) = 'came'
         and not exists (select 1 from public.signups carried
           where carried.user_id = c.linked_user and carried.practice_id = a.practice_id and carried.from_teamup)
         and a.starts_at <= p_now and a.starts_at > p_now - interval '6 months')
  )::integer
$$;

create or replace function public.first_practice_at(p_user uuid) returns timestamp with time zone
  language sql stable security definer
  set search_path to ''
  as $$
  select least(
    (select min(pr.starts_at) from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= now()),
    (select min(a.starts_at) from teamup.attendances a join teamup.customers c on c.email = a.email
      where c.linked_user = p_user and teamup.session_status(a.status, a.starts_at) = 'came'
        and not exists (select 1 from public.signups carried
          where carried.user_id = c.linked_user and carried.practice_id = a.practice_id and carried.from_teamup)))
$$;

create or replace function public.coach_set_complimentary(
  p_user uuid, p_on boolean, p_note text, p_grant_reason text default NULL) returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare m public.memberships; cur public.plans; comp uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such player.'; end if;
  select id into comp from public.plans where billing = 'coach' order by sort limit 1;
  select * into m from public.memberships where user_id = p_user for update;
  select * into cur from public.plans where id = m.plan_id;
  if p_on then
    if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
      raise exception 'Their % payment hasn''t gone through, and Stripe can still charge their card. Cancel the '
        'subscription in Stripe first.', cur.name;
    end if;
    if m.user_id is not null and m.plan_id is distinct from comp and public.member_covers(p_user, now()) then
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it '
        'ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is canceled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
      cancel_at_period_end,
                                    source, note, granted_by, grant_reason, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(),
        nullif(coalesce(p_grant_reason, case when m.plan_id = comp and m.status = 'active' then m.grant_reason end),
          ''), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), grant_reason = excluded.grant_reason, reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.';
      end if;
    update public.memberships set status = 'canceled', current_period_end = now(), note = coalesce(nullif(p_note,
      ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

create or replace function teamup.apply(p_customer uuid, p_user uuid) returns jsonb
  language plpgsql security definer
  set search_path to 'public', 'teamup'
  as $$
declare c teamup.customers; e jsonb; mem jsonb; cr jsonb; a record; s record; n int := 0; gone int := 0; blocked uuid;
  ours public.memberships; packs text[] := '{}'; used_here int; cid uuid;
begin
  select * into c from teamup.customers where id = p_customer for update;
  e := teamup.entitlements(c.id);
  mem := e -> 'membership';

  -- Membership
  select * into ours from public.memberships where user_id = p_user for update;
  if jsonb_typeof(mem) = 'object' then
    if ours.user_id is not null and not (ours.source = 'teamup' and ours.teamup_customer = c.id)
       and (public.member_covers(p_user, now()) or (ours.stripe_subscription_id is not null
         and ours.status in ('past_due', 'incomplete', 'unpaid'))) then
      e := e || jsonb_build_object('membership_not_applied',
          'They already had a membership here; nothing was changed.');
    else
      insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
          cancel_at_period_end,
                                      source, note, teamup_customer, updated_at)
      values (p_user, (mem ->> 'plan_id')::uuid, null, 'active', (mem ->> 'ends')::timestamptz,
          mem ->> 'ends' is not null,
              'teamup', 'Carried over from TeamUp: ' || (mem ->> 'membership'), c.id, now())
      on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
        current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        source = 'teamup', note = excluded.note, teamup_customer = c.id,
        reminded_at = case when public.memberships.current_period_end is distinct from excluded.current_period_end
                           then null else public.memberships.reminded_at end,
        updated_at = now();
    end if;
  elsif ours.source = 'teamup' and ours.teamup_customer = c.id and ours.status = 'active' then
    -- The latest exports no longer show an active membership: it ended in TeamUp.
    update public.memberships set status = 'canceled', current_period_end = least(coalesce(current_period_end,
        now()), now()),
      updated_at = now() where user_id = p_user;
  end if;

  -- Credits: one row per TeamUp pack, granted = what TeamUp says is left (uses here are subtracted by credits_left).
  for cr in select * from jsonb_array_elements(e -> 'credits') loop
    packs := packs || (cr ->> 'membership');
    select id into cid from public.credits where teamup_customer = c.id and teamup_pack = cr ->> 'membership'
        and user_id = p_user;
    if cid is null then
      insert into public.credits (user_id, kinds, granted, expires_on, note, source, teamup_customer, teamup_pack)
      values (p_user, array(select jsonb_array_elements_text(cr -> 'kinds')), (cr ->> 'count')::int,
          (cr ->> 'expires_on')::date,
              'TeamUp ' || (cr ->> 'membership'), 'teamup', c.id, cr ->> 'membership');
    else
      used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
      update public.credits set granted = greatest((cr ->> 'count')::int + used_here, used_here, 1),
        expires_on = (cr ->> 'expires_on')::date where id = cid;
    end if;
  end loop;
  for cid in select id from public.credits where teamup_customer = c.id and user_id = p_user
      and not (teamup_pack = any (packs)) loop
    used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
    if used_here = 0 then delete from public.credits where id = cid;
    else update public.credits set granted = used_here where id = cid; end if;
  end loop;

  if coalesce(c.registration_blocked, false) and (select tier_id from public.profiles where id = p_user) is null then
    select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
    update public.profiles set tier_id = blocked, tier_until = null, tier_note = 'Registration blocked in TeamUp'
        where id = p_user;
  end if;

  -- Future registrations become signups here (they already held the spot). Paid or covered in TeamUp.
  for a in
    select distinct on (x.practice_id) x.*, pr.kind
        from teamup.attendances x join public.practices pr on pr.id = x.practice_id
    where x.email = c.email and x.status = 'registered' and pr.starts_at > now() and not pr.cancelled
    order by x.practice_id, x.id
  loop
    continue when exists (select 1 from public.signups s2 where s2.practice_id = a.practice_id and s2.user_id = p_user);
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, from_teamup)
    values (a.practice_id, p_user, a.role, 'confirmed', 'teamup', 0, true);
    n := n + 1;
  end loop;
  -- Registrations cancelled in TeamUp since the last import: cancel their signups here and offer the spot.
  for s in
    select s2.id, s2.practice_id from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where s2.user_id = p_user and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed'
        and pr.starts_at > now()
      and not exists (select 1 from teamup.attendances x where x.email = c.email and x.practice_id = s2.practice_id
                      and x.status = 'registered')
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach',
        hold_expires_at = null
    where id = s.id;
    perform public.promote_waitlist(s.practice_id);
    gone := gone + 1;
  end loop;

  e := e || jsonb_build_object('signups_made', n, 'signups_cancelled', gone);
  update teamup.customers set applied_at = now(), applied = e where id = c.id;
  return e;
end;
$$;

create or replace function public.account_closing(p_user uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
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
  where ms.user_id = p_user and ms.status in ('active', 'trialing', 'past_due')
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

  left_n := public.account_balance(p_user);
  if left_n > 0 then
    warnings := warnings || format('Your %s of account credit will be lost.', public.fmt_money(left_n));
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$$;

create or replace function public.public_schedule(
    p_days integer default 28) returns TABLE(id uuid, kind text, name text, title text, address text, starts_at
  timestamp with time zone, ends_at timestamp with time zone, opens_at timestamp with time zone, fee_cents integer,
  field_cap integer, goalie_cap integer, field_taken integer, goalie_taken integer, waiting integer, cancelled
  boolean, types text[], cohort text, cohort_limit text)
  language sql stable security definer
  set search_path to 'public'
  as $$
  select p.id, p.kind, p.name, p.title, p.address, p.starts_at, p.ends_at,
         case when x.rule = 'first'
           then greatest(p.opens_at, p.starts_at - make_interval(hours => st.cohort_first_hours))
           else p.opens_at end,
         p.fee_cents, p.field_cap, p.goalie_cap,
         public.spots_taken(p.id, 'field'),
         public.spots_taken(p.id, 'goalie'),
         (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'waitlist')::int,
         p.cancelled, p.types, p.cohort, x.rule
  from public.practices p
  join public.settings st on st.id = 1
  cross join lateral (select public.cohort_limit(null, p.id) as rule) x
  where p.ends_at > now()
    and p.starts_at < now() + make_interval(days => least(greatest(coalesce(p_days, 28), 1), 90))
    and coalesce(p.eligibility, 'everyone') = 'everyone'
  order by p.starts_at, p.id;
$$;

create or replace function public.coach_add_practices(
    p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap
  integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text default NULL) returns
  jsonb
  language plpgsql
  set search_path to ''
  SET "TimeZone" TO 'UTC'
  as $$
declare
  pacific constant text := 'America/Los_Angeles';
  pool public.venues;
  defaults public.settings;
  dates date[];
  rows jsonb;
  token text;
  ready boolean;
  added int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_start is null or p_end is null or p_end <= p_start
      then raise exception 'Set a start time and a later end time.'; end if;
  if p_field_cap < 0 or p_goalie_cap < 0 then raise exception 'Spot limits must be zero or more.'; end if;

  if p_dates is not null then
    if cardinality(p_dates) = 0 or exists (select 1 from unnest(p_dates) as d(day)
        where not coalesce(isfinite(d.day), false)) then
      raise exception 'Pick one or more calendar dates.';
    end if;
    select array_agg(distinct d.day order by d.day) into dates from unnest(p_dates) as d(day);
  else
    if p_from is null or p_through is null or not isfinite(p_from) or not isfinite(p_through) or p_through < p_from then
      raise exception 'Choose a first date and a permit end date on or after it.';
    end if;
    if coalesce(cardinality(p_weekdays), 0) = 0
      or exists (select 1 from unnest(p_weekdays) as d(day) where d.day is null or d.day not between 1 and 7) then
      raise exception 'Pick one or more weekdays.';
    end if;
    if p_through - p_from > 366 * 7 then raise exception 'Choose up to 366 dates at a time.'; end if;
    select array_agg(p_from + n order by n) into dates
      from generate_series(0, p_through - p_from) as g(n)
      where extract(isodow from p_from + n) = any(p_weekdays);
  end if;
  if cardinality(dates) > 366 then raise exception 'Choose up to 366 dates at a time.'; end if;

  if p_token is not null then
    perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  end if;
  select * into pool from public.venues where id = p_pool;
  if not found then raise exception 'Choose a saved pool.'; end if;
  select * into defaults from public.settings where id = 1;

  with proposed as (
    select d.day, pool.name as title, pool.address,
      (d.day + p_start) at time zone pacific as starts_at, (d.day + p_end) at time zone pacific as ends_at,
      coalesce(p_field_cap, defaults.field_cap) as field_cap, coalesce(p_goalie_cap, defaults.goalie_cap) as goalie_cap
    from unnest(dates) as d(day)
  ), checked as (
    select proposed.*,
      exists (select 1 from public.practices pr where pr.kind = 'practice' and pr.title = proposed.title
        and pr.starts_at = proposed.starts_at and (not pr.cancelled or p_dates is null)) as existing,
      not exists (select 1 from public.practices pr where pr.kind = 'practice' and pr.title = proposed.title
        and pr.starts_at = proposed.starts_at and not pr.cancelled)
      and exists (select 1 from public.practices pr where pr.kind = 'practice' and pr.title = proposed.title
        and pr.starts_at = proposed.starts_at and pr.cancelled) as canceled,
      case
        when starts_at <= now() then 'The start time has already passed.'
        when (starts_at at time zone pacific)::time <> p_start or (ends_at at time zone pacific)::time <> p_end
          then 'That time is unavailable on this daylight saving date.'
      end as problem
    from proposed
  )
  select coalesce(jsonb_agg(to_jsonb(checked) order by day), '[]'),
    count(*) filter (where not existing) > 0 and count(problem) filter (where not existing) = 0
  into rows, ready from checked;

  token := md5(rows::text);
  if p_token is null then
    return jsonb_build_object('rows', rows, 'token', token, 'ready', ready);
  end if;
  if token <> p_token then raise exception 'The schedule changed. Preview the dates again.'; end if;
  if not ready then raise exception 'Resolve the issues in the preview before adding practices.'; end if;

  insert into public.practices (kind, title, address, starts_at, ends_at, field_cap, goalie_cap)
    select 'practice', title, address, starts_at, ends_at, field_cap, goalie_cap
    from jsonb_to_recordset(rows) as proposed(title text, address text, starts_at timestamptz, ends_at timestamptz,
                                              field_cap int, goalie_cap int, existing boolean)
    where not existing order by starts_at;
  get diagnostics added = row_count;
  return jsonb_build_object('count', added);
end;
$$;

create or replace function public.coach_crisis_cancel_practice(
    p_practice uuid, p_pivot_note text default NULL, p_pin_until timestamp with time zone default NULL::timestamp
  with time zone, p_publish boolean default true) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  pr public.practices; note text := nullif(btrim(p_pivot_note), '');
  headline text; message text; recipient uuid; until timestamptz; queued integer := 0; result jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  if char_length(note) > 500 then raise exception 'Keep the pivot note to 500 characters.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then return jsonb_build_object('already', true); end if;
  if pr.kind = 'event' or pr.ends_at <= now() then raise exception 'Choose an upcoming pool session.'; end if;
  until := coalesce(p_pin_until, pr.ends_at + interval '2 hours');
  if coalesce(p_publish, true) and (until <= now() or until > pr.ends_at + interval '2 hours') then
    raise exception 'Choose a future banner cutoff no later than two hours after practice ends.';
  end if;
  headline := 'Pool closed: ' || public.session_label(pr.id);
  message := 'Practice is canceled. If you paid for this practice, you will receive a full refund.';
  if note is not null then message := message || E'\n\n' || note; end if;
  -- Record a crisis even if staff opt out of a public pin. The cancellation trigger uses the row
  -- to avoid also sending a routine push. Both the cancellation and the outbox inserts are atomic.
  insert into public.club_alerts (practice_id, title, pivot_note, pin_until)
    values (pr.id, headline, note, case when coalesce(p_publish, true) then until else now() end);
  for recipient in select distinct user_id from public.signups
    where practice_id = pr.id and status in ('pending', 'confirmed', 'waitlist')
  loop
    perform public.queue_email(recipient, 'pool_closure', headline, message, pr.id);
    perform practice_scheduling.queue_practice_push(
      recipient, 'pool_closure', headline, coalesce(note, message), '/#practices', pr.id);
    queued := queued + 1;
  end loop;
  result := practice_scheduling.cancel_practice_impl(pr.id, auth.uid());
  -- pg_net delivers after commit. The existing scheduled workers retry if an immediate request fails.
  begin
    perform public.request_push_send();
    perform public.request_email_send();
  exception when others then
    raise warning 'Pool closure dispatch will retry on the next scheduled send: %', sqlstate;
  end;
  return jsonb_build_object(
    'notified', queued,
    'refunds_queued', jsonb_array_length(result -> 'refunds'),
    'signup_ids', coalesce(
      (select jsonb_agg(r ->> 'signup_id') from jsonb_array_elements(result -> 'refunds') r),
      '[]'::jsonb
    )
  );
end;
$$;

create or replace function practice_scheduling.capture_pool_closure() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if not new.cancelled then
    delete from practice_scheduling.pool_closure_checklists where practice_id = new.id;
  elsif new.kind <> 'event' then
    insert into practice_scheduling.pool_closure_checklists (practice_id, canceled_at, players_to_tell)
    select new.id, now(), count(distinct s.user_id)
    from public.signups s where s.practice_id = new.id
      and s.status in ('pending', 'confirmed', 'waitlist')
    on conflict (practice_id) do update set canceled_at = excluded.canceled_at,
      players_to_tell = excluded.players_to_tell, pool_called_at = null, pool_called_by = null;
  end if;
  return null;
end;
$$;

create or replace function public.coach_mark_paid(p_signup uuid) returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare s public.signups; pr public.practices; cap int; taken int; price jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  -- The practice first, then the signup (011's order).
  select * into pr from public.practices where id = (select practice_id from public.signups where id = p_signup) for
    update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return; end if;
  if s.status in ('pending', 'waitlist') then
    if pr.cancelled then raise exception 'This has been canceled.'; end if;
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    taken := public.spots_taken(s.practice_id, s.role);
    if s.status = 'pending' and s.hold_expires_at > now() then taken := taken - 1; end if;
    if taken >= cap then raise exception 'The % list is full.', s.role; end if;
  end if;
  -- A waitlist place has no price yet: what they paid is what the spot costs them now.
  if s.status = 'waitlist' then price := public.pricing_for(s.user_id, s.practice_id); end if;
  update public.signups set status = 'confirmed', paid_via = 'manual',
      amount_cents = case when price ->> 'via' = 'stripe' then (price ->> 'amount')::int else amount_cents end,
      hold_expires_at = null, owed_since = null
    where id = p_signup
      and (status in ('pending', 'waitlist') or (status = 'confirmed' and owed_since is not null and paid_via is null));
end;
$$;

create or replace function public.switch_role(p_signup uuid) returns public.signups
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare s public.signups; pr public.practices; target text; cap int;
begin
  perform public.refuse_if_bookings_paused();
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status not in ('pending', 'confirmed', 'waitlist') or pr.ends_at <= now() then
    raise exception 'This signup cannot be changed.';
  end if;
  target := case s.role when 'field' then 'goalie' else 'field' end;
  if s.status = 'waitlist' then
    -- 019: keep created_at, so changing lists does not reset the player's place in the queue.
    update public.signups set role = target where id = s.id;
    perform public.promote_waitlist(s.practice_id);   -- the other list may have room
    select * into s from public.signups where id = p_signup;
    return s;
  end if;
  cap := case target when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(s.practice_id, target) >= cap then
    raise exception 'The % list is full.', target;
  end if;
  update public.signups set role = target where id = s.id returning * into s;
  perform public.promote_waitlist(s.practice_id);   -- the role we left may have opened a spot
  return s;
end;
$$;

create or replace function public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return public.save_pause(p_user, p_starts, p_ends, p_note) || jsonb_build_object('still_booked', (
    select count(*) from public.signups g join public.practices p on p.id = g.practice_id
    where g.user_id = p_user and g.status in ('pending', 'confirmed', 'waitlist') and not p.cancelled
      and p.starts_at > now()
      and (p.starts_at at time zone 'America/Los_Angeles')::date between p_starts and p_ends));
end;
$$;

-- These two told people the wrong thing about who may use them.
create or replace function public.coach_money_report(p_from date, p_to date)
  returns table(month date, category text, payments integer, gross_cents integer, refunds_cents integer,
    fees_cents integer, net_cents integer, fees_unknown integer)
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.log_report_opened('Money', p_from, p_to);
  return query select * from public.money_report(p_from, p_to);
end;
$$;

create or replace function public.staff_log_export(p_what text, p_practice uuid default null, p_from date default null,
  p_to date default null) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare line text; session text;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_what in ('roster', 'roster_emails') then
    session := public.session_label(p_practice);
    if session is null then raise exception 'That practice is gone. Reload the page.'; end if;
    line := case p_what when 'roster' then 'Downloaded the roster of ' else 'Copied player emails for ' end || session;
  else
    if not public.is_admin() then raise exception 'Admins only.'; end if;
    line := case p_what
      when 'payments' then 'Downloaded every payment'
      when 'volunteers' then 'Downloaded the volunteer record'
      when 'member_register' then 'Downloaded the member register'
      when 'renewal_handoff' then 'Downloaded the TeamUp renewal handoff'
      when 'member_emails' then 'Copied member emails from the Members page' end;
    if line is null then raise exception 'Unknown download.'; end if;
    if p_from is not null and p_to is not null then
      line := line || ', ' || to_char(p_from, 'Mon FMDD, YYYY') || ' to ' || to_char(p_to, 'Mon FMDD, YYYY');
    end if;
  end if;
  perform public.log_action(auth.uid(), 'details_exported', null,
    case when session is not null then p_practice end, line);
end;
$$;
