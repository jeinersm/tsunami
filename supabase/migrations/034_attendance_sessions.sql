-- 034: attendance by session, goalies counted in the practice they belong to.
--
-- James (Dec 16): the weekly attendance numbers looked off, and they should go by session, goalies together with field.
-- Three things made them wrong:
-- 1. TeamUp books goalies as a class of their own ("Goalie - Water Polo Practice", 7:00) next to the 6:45 practice.
--    coach_attendance_weeks counted each (start time, class) as a session, so every practice counted twice and the
--    "per session" average was halved.
-- 2. TeamUp bookings that the import matched to one of this app's practices (teamup.attendances.practice_id) were left
--    out, as if they had come over as app signups. They only do once that player connects an account, so before launch
--    a whole practice disappeared (Dec 15: 19 players).
-- 3. A practice on this app's schedule that nobody signed up for (the schedule is loaded before launch) counted as a
--    session nobody came to.
--
-- public.attendance_sessions() lists one row per session since a time:
-- * each practice on this app's schedule that has a signup, or TeamUp bookings that belong to it: matched by the import,
--   or starting within 45 minutes of it on the same day (a goalie class 15 minutes after the practice);
-- * each other TeamUp session: the bookings on one day at one pool for one class, "Goalie - " taken off the class name.
-- A TeamUp booking that came over as an app signup (signups.from_teamup) counts once, as the app's. TeamUp's "Registered"
-- for a session that has started counts as came, as in the practice history (teamup.session_status).
-- coach_attendance_weeks and coach_attendance_slots are built on it, and coach_attendance_sessions lists the sessions.
-- coach_attendance_weeks now returns one row per week (source: app, teamup or both) and the came count that the spots
-- belong to, so "of spots filled" leaves out sessions that have no spots (TeamUp's).

-- A TeamUp class without "Goalie - " in front: the field class it goes with.
create or replace function teamup.base_class(p text) returns text
language sql immutable set search_path = teamup, public as $$
  select coalesce(nullif(trim(regexp_replace(coalesce(p, ''), '^\s*goalies?\s*[-:]\s*', '', 'i')), ''), 'Session');
$$;

-- What kind of session a TeamUp class is, in this app's words.
create or replace function teamup.class_kind(p text) returns text
language sql immutable set search_path = teamup, public as $$
  select case when p ilike '%bootcamp%' then 'bootcamp'
              when p ilike '%olympic%' then 'olympic_club'
              when p ilike '%practice%' then 'practice'
              else 'event' end;
$$;

create or replace function public.attendance_sessions(p_from timestamptz)
returns table (session_key text, source text, starts_at timestamptz, kind text, place text, came int, goalies int,
               no_shows int, late_cancels int, waitlisted int, spots int, people text[])
language sql stable security definer set search_path = public, teamup as $$
  with pr as (
    select p.id, p.starts_at, p.kind::text as kind, p.title, p.field_cap + p.goalie_cap as cap
    from public.practices p
    where not p.cancelled and p.starts_at < now() and p.starts_at >= p_from - interval '1 hour'
  ),
  tu as (
    select a.id, a.starts_at, a.venue, a.class_type, a.role, a.practice_id,
      teamup.session_status(a.status, a.starts_at) as st,
      coalesce('u:' || c.linked_user::text, 'e:' || a.email) as person,
      a.role = 'goalie' or a.class_type ~* '^\s*goalie' as goalie
    from teamup.attendances a
    left join teamup.customers c on c.email = a.email
    where a.starts_at is not null and a.starts_at < now() and a.starts_at >= p_from - interval '1 hour'
      and not exists (select 1 from public.signups s
                      where s.practice_id = a.practice_id and s.from_teamup and s.user_id = c.linked_user)
  ),
  tu_at as (
    select tu.*, coalesce(
      (select pr.id from pr where pr.id = tu.practice_id),
      (select pr.id from pr
       where (pr.starts_at at time zone 'America/Los_Angeles')::date = (tu.starts_at at time zone 'America/Los_Angeles')::date
         and abs(extract(epoch from pr.starts_at - tu.starts_at)) <= 45 * 60
       order by abs(extract(epoch from pr.starts_at - tu.starts_at)), pr.id
       limit 1)) as pid
    from tu
  ),
  app as (
    select pr.id, pr.starts_at, pr.kind, pr.title, pr.cap,
      count(s.id) as n,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as came,
      count(*) filter (where s.status = 'confirmed' and not s.no_show and s.role = 'goalie') as goalies,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl,
      coalesce(array_agg('u:' || s.user_id::text) filter (where s.status = 'confirmed' and not s.no_show), '{}') as people
    from pr left join public.signups s on s.practice_id = pr.id and coalesce(s.cancel_reason, '') <> 'expired'
    group by pr.id, pr.starts_at, pr.kind, pr.title, pr.cap
  ),
  tu_app as (
    select t.pid, count(*) as n,
      count(*) filter (where t.st = 'came') as came,
      count(*) filter (where t.st = 'came' and t.goalie) as goalies,
      count(*) filter (where t.st = 'no-show') as ns,
      count(*) filter (where t.st = 'late cancel') as lc,
      coalesce(array_agg(t.person) filter (where t.st = 'came'), '{}') as people
    from tu_at t where t.pid is not null
    group by t.pid
  ),
  tu_own as (
    select (t.starts_at at time zone 'America/Los_Angeles')::date as d, coalesce(t.venue, '') as venue,
      teamup.base_class(t.class_type) as cls, min(t.starts_at) as starts_at,
      count(*) filter (where t.st = 'came') as came,
      count(*) filter (where t.st = 'came' and t.goalie) as goalies,
      count(*) filter (where t.st = 'no-show') as ns,
      count(*) filter (where t.st = 'late cancel') as lc,
      coalesce(array_agg(t.person) filter (where t.st = 'came'), '{}') as people
    from tu_at t where t.pid is null
    group by 1, 2, 3
  ),
  allsessions as (
    select 'app:' || a.id::text as session_key,
      case when a.n > 0 and coalesce(t.n, 0) > 0 then 'both' when a.n > 0 then 'app' else 'teamup' end as source,
      a.starts_at, a.kind, a.title as place,
      (a.came + coalesce(t.came, 0))::int as came, (a.goalies + coalesce(t.goalies, 0))::int as goalies,
      (a.ns + coalesce(t.ns, 0))::int as no_shows, (a.lc + coalesce(t.lc, 0))::int as late_cancels,
      case when a.n > 0 then a.wl::int end as waitlisted, a.cap::int as spots,
      a.people || coalesce(t.people, '{}') as people
    from app a left join tu_app t on t.pid = a.id
    where a.n > 0 or coalesce(t.n, 0) > 0
    union all
    select 'teamup:' || o.d::text || '|' || o.venue || '|' || o.cls, 'teamup', o.starts_at, teamup.class_kind(o.cls),
      nullif(o.venue, ''), o.came::int, o.goalies::int, o.ns::int, o.lc::int, null::int, null::int, o.people
    from tu_own o
  )
  select x.session_key, x.source, x.starts_at, x.kind, x.place, x.came, x.goalies, x.no_shows, x.late_cancels,
         x.waitlisted, x.spots, x.people
  from allsessions x
  where x.starts_at >= p_from;
$$;
revoke execute on function public.attendance_sessions(timestamptz), teamup.base_class(text), teamup.class_kind(text)
  from public, anon, authenticated;

drop function if exists public.coach_attendance_weeks(int);
create function public.coach_attendance_weeks(p_weeks int default 26)
returns table (week date, source text, sessions int, attended int, no_shows int, late_cancels int, players int,
               spots int, attended_of_spots int, waitlisted int)
language plpgsql stable security definer set search_path = public, teamup as $$
#variable_conflict use_column
declare
  first_week date := (date_trunc('week', now() at time zone 'America/Los_Angeles')
                      - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1))::date;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with weeks as (
    select generate_series(first_week, (now() at time zone 'America/Los_Angeles')::date, interval '1 week')::date as wk
  ),
  s as (
    select date_trunc('week', x.starts_at at time zone 'America/Los_Angeles')::date as wk, x.*
    from public.attendance_sessions(first_week::timestamp at time zone 'America/Los_Angeles') x
  )
  select w.wk,
    case when bool_or(s.source in ('app', 'both')) and bool_or(s.source in ('teamup', 'both')) then 'both'
         when bool_or(s.source in ('app', 'both')) then 'app'
         when bool_or(s.source = 'teamup') then 'teamup' end,
    count(s.session_key)::int, coalesce(sum(s.came), 0)::int, coalesce(sum(s.no_shows), 0)::int,
    coalesce(sum(s.late_cancels), 0)::int,
    (select count(distinct p) from s s2 cross join lateral unnest(s2.people) p where s2.wk = w.wk)::int,
    sum(s.spots)::int, (sum(s.came) filter (where s.spots is not null))::int, sum(s.waitlisted)::int
  from weeks w left join s on s.wk = w.wk
  group by w.wk
  order by w.wk;
end;
$$;

drop function if exists public.coach_attendance_slots(int);
create function public.coach_attendance_slots(p_days int default 90)
returns table (kind text, weekday int, day_name text, start_time text, place text, sessions int, avg_attended numeric,
               avg_spots numeric, fill_pct int, avg_waitlisted numeric, no_shows int, late_cancels int)
language plpgsql stable security definer set search_path = public, teamup as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with s as (
    select x.*, extract(isodow from x.starts_at at time zone 'America/Los_Angeles')::int as dow,
      to_char(x.starts_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM') as tm,
      (x.starts_at at time zone 'America/Los_Angeles')::time as tod
    from public.attendance_sessions(now() - make_interval(days => greatest(least(p_days, 3650), 1))) x
  )
  select s.kind, s.dow, trim(to_char(make_date(2024, 1, s.dow), 'Day')), s.tm, coalesce(s.place, ''), count(*)::int,
    round(avg(s.came), 1), round(avg(s.spots), 1),
    case when sum(s.spots) > 0 then round(100.0 * sum(s.came) filter (where s.spots is not null) / sum(s.spots))::int end,
    round(avg(s.waitlisted), 1), sum(s.no_shows)::int, sum(s.late_cancels)::int
  from s
  group by s.kind, s.dow, s.tm, coalesce(s.place, '')
  order by s.dow, min(s.tod), coalesce(s.place, '');
end;
$$;

-- Every session, newest first: when, where, how many came (goalies among them), no-shows and late cancels.
create or replace function public.coach_attendance_sessions(p_weeks int default 26)
returns table (starts_at timestamptz, kind text, place text, source text, came int, goalies int, no_shows int,
               late_cancels int, waitlisted int, spots int)
language plpgsql stable security definer set search_path = public, teamup as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select x.starts_at, x.kind, x.place, x.source, x.came, x.goalies, x.no_shows, x.late_cancels, x.waitlisted, x.spots
  from public.attendance_sessions((date_trunc('week', now() at time zone 'America/Los_Angeles')
         - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1)) at time zone 'America/Los_Angeles') x
  order by x.starts_at desc;
end;
$$;

revoke execute on function public.coach_attendance_weeks(int), public.coach_attendance_slots(int),
  public.coach_attendance_sessions(int) from public, anon;
grant execute on function public.coach_attendance_weeks(int), public.coach_attendance_slots(int),
  public.coach_attendance_sessions(int) to authenticated;
