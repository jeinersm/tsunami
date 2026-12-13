-- 016_reports.sql: the treasurer's report and attendance trends, for Coach tools > Reports.
--
-- Money: every payment and refund the app recorded, by Pacific month and by what it paid for (practices, events,
-- Olympic Club, bootcamps, memberships), with Stripe's fee (saved by the nightly money check, 014) and what is left.
-- Sessions a coach marked as paid outside the app (cash, Venmo) are listed separately: the money went to the coach,
-- not through Stripe. Refunds count in the month they were made, against what they refunded.
--
-- Attendance: sessions and players per week, from the app and from TeamUp's history (so the trend runs across the
-- switch-over), and per weekly time slot, to help plan pool time.

-- ---------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------

-- Each payment and refund in the period (Pacific dates, both ends included), with what it paid for.
create or replace function public.coach_money_lines(p_from date, p_to date)
returns table (paid_at timestamptz, month date, receipt_no bigint, name text, category text, kind text, description text,
               amount_cents int, fee_cents int, stripe_id text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.created_at, date_trunc('month', p.created_at at time zone 'America/Los_Angeles')::date, p.receipt_no,
    coalesce(nullif(trim(pf.first_name || ' ' || pf.last_name), ''), pf.email),
    case when coalesce(o.kind, p.kind) = 'membership' then 'Memberships'
         when pr.kind = 'event' then 'Events'
         when pr.kind = 'olympic_club' then 'Olympic Club'
         when pr.kind = 'bootcamp' then 'Bootcamps'
         when pr.kind = 'practice' then 'Practices'
         else 'Other' end,
    p.kind, p.description, p.amount_cents, p.fee_cents, p.stripe_id
  from public.payments p
  join public.profiles pf on pf.id = p.user_id
  -- A refund belongs with the payment it refunded (a practice payment's intent, or a membership invoice's intent).
  left join lateral (select x.kind, x.signup_id from public.payments x
                     where p.kind = 'refund' and x.kind <> 'refund' and (x.stripe_id = p.refund_for or x.payment_intent = p.refund_for)
                     limit 1) o on true
  left join public.signups s on s.id = coalesce(p.signup_id, o.signup_id)
  left join public.practices pr on pr.id = s.practice_id
  where (p.created_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  order by p.created_at, p.receipt_no;
end;
$$;

-- Totals per month and category. Net is what the club keeps: payments, less refunds, less Stripe's fees.
create or replace function public.coach_money_report(p_from date, p_to date)
returns table (month date, category text, payments int, gross_cents int, refunds_cents int, fees_cents int, net_cents int,
               fees_unknown int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select l.month, l.category,
    count(*) filter (where l.kind <> 'refund')::int,
    coalesce(sum(l.amount_cents) filter (where l.kind <> 'refund'), 0)::int,
    coalesce(-sum(l.amount_cents) filter (where l.kind = 'refund'), 0)::int,
    coalesce(sum(l.fee_cents), 0)::int,
    (coalesce(sum(l.amount_cents), 0) - coalesce(sum(l.fee_cents), 0))::int,
    count(*) filter (where l.kind <> 'refund' and l.fee_cents is null and l.amount_cents > 0)::int
  from public.coach_money_lines(p_from, p_to) l
  group by l.month, l.category
  union all
  -- Marked paid by a coach: money that did not go through Stripe, in the month of the session.
  select date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')::date, 'Paid to a coach', count(*)::int,
    coalesce(sum(s.amount_cents), 0)::int, 0, 0, coalesce(sum(s.amount_cents), 0)::int, 0
  from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.paid_via = 'manual' and s.status = 'confirmed' and s.amount_cents > 0
    and (pr.starts_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  group by 1
  order by 1, 2;
end;
$$;

-- ---------------------------------------------------------------------------
-- Attendance
-- ---------------------------------------------------------------------------

-- Per week (Monday to Sunday, Pacific), for the last p_weeks weeks including this one. Weeks with no sessions are
-- listed too, so a chart shows the gaps. TeamUp history rows already carried over onto an app session are not
-- counted twice.
create or replace function public.coach_attendance_weeks(p_weeks int default 26)
returns table (week date, source text, sessions int, attended int, no_shows int, late_cancels int, players int, spots int,
               waitlisted int)
language plpgsql stable security definer set search_path = public, teamup as $$
declare
  first_week date := (date_trunc('week', now() at time zone 'America/Los_Angeles') - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1))::date;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  with weeks as (select generate_series(first_week, (now() at time zone 'America/Los_Angeles')::date, interval '1 week')::date as wk),
  app as (
    select date_trunc('week', pr.starts_at at time zone 'America/Los_Angeles')::date as wk, pr.id,
      pr.field_cap + pr.goalie_cap as cap,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as att,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl
    from public.practices pr left join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now()
      and (pr.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1, 2, 3
  ),
  app_players as (
    select date_trunc('week', pr.starts_at at time zone 'America/Los_Angeles')::date as wk, count(distinct s.user_id) as n
    from public.practices pr join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now() and s.status = 'confirmed' and not s.no_show
      and (pr.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1
  ),
  tu as (
    select date_trunc('week', a.starts_at at time zone 'America/Los_Angeles')::date as wk,
      count(distinct (a.starts_at, coalesce(a.class_type, ''))) as sess,
      count(*) filter (where lower(a.status) in ('attended', 'registered')) as att,
      count(*) filter (where lower(a.status) = 'no show') as ns,
      count(*) filter (where lower(a.status) = 'late cancelled') as lc,
      count(distinct a.email) filter (where lower(a.status) in ('attended', 'registered')) as n
    from teamup.attendances a
    where a.practice_id is null and a.starts_at < now() and a.starts_at is not null
      and (a.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1
  )
  select w.wk, 'app', coalesce((select count(*) from app where app.wk = w.wk), 0)::int,
    coalesce((select sum(att) from app where app.wk = w.wk), 0)::int, coalesce((select sum(ns) from app where app.wk = w.wk), 0)::int,
    coalesce((select sum(lc) from app where app.wk = w.wk), 0)::int, coalesce((select n from app_players ap where ap.wk = w.wk), 0)::int,
    coalesce((select sum(cap) from app where app.wk = w.wk), 0)::int, coalesce((select sum(wl) from app where app.wk = w.wk), 0)::int
  from weeks w
  union all
  select w.wk, 'teamup', t.sess::int, t.att::int, t.ns::int, t.lc::int, t.n::int, null::int, null::int
  from weeks w join tu t on t.wk = w.wk
  order by 1, 2;
end;
$$;

-- Per weekly time slot (kind, weekday, start time, place) over the last p_days days: how full each slot runs and how
-- many were left on the waitlist. App sessions only: TeamUp's history has no capacities.
create or replace function public.coach_attendance_slots(p_days int default 90)
returns table (kind text, weekday int, day_name text, start_time text, place text, sessions int, avg_attended numeric,
               avg_spots numeric, fill_pct int, avg_waitlisted numeric, no_shows int, late_cancels int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  with per as (
    select pr.id, pr.kind as k, pr.title as t,
      extract(isodow from pr.starts_at at time zone 'America/Los_Angeles')::int as dow,
      to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM') as tm,
      (pr.starts_at at time zone 'America/Los_Angeles')::time as tod,
      pr.field_cap + pr.goalie_cap as cap,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as att,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl
    from public.practices pr left join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now() and pr.starts_at >= now() - make_interval(days => greatest(least(p_days, 3650), 1))
    group by pr.id
  )
  select per.k, per.dow, trim(to_char(make_date(2024, 1, per.dow), 'Day')), per.tm, per.t, count(*)::int,
    round(avg(per.att), 1), round(avg(per.cap), 1),
    case when sum(per.cap) > 0 then round(100.0 * sum(per.att) / sum(per.cap))::int end,
    round(avg(per.wl), 1), sum(per.ns)::int, sum(per.lc)::int
  from per
  group by per.k, per.dow, per.tm, per.t
  order by per.dow, min(per.tod), per.t;
end;
$$;

revoke execute on function public.coach_money_lines(date, date), public.coach_money_report(date, date),
  public.coach_attendance_weeks(int), public.coach_attendance_slots(int) from public, anon;
grant execute on function public.coach_money_lines(date, date), public.coach_money_report(date, date),
  public.coach_attendance_weeks(int), public.coach_attendance_slots(int) to authenticated;
