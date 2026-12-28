-- Only daily USD bank totals are kept. An absent day means it has not been synced, rather than a zero payout.
create table public.treasurer_payout_days (
  day date not null,
  live boolean not null,
  cents bigint not null,
  synced_at timestamptz not null default clock_timestamp(),
  primary key (day, live)
);
alter table public.treasurer_payout_days enable row level security;
revoke all on public.treasurer_payout_days from public, anon, authenticated;

create function public.treasurer_check_range(p_start date, p_end date) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
       or p_end < p_start or p_end - p_start > 370 then
    raise exception 'Choose a report range of up to 371 days.';
  end if;
end;
$$;
revoke all on function public.treasurer_check_range(date, date) from public, anon, authenticated;

-- The money-check Edge Function fetches the Stripe account's read-only payout list.
create function public.record_treasurer_payout_days(p_start date, p_end date, p_live boolean, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.treasurer_check_range(p_start, p_end);
  insert into public.treasurer_payout_days (day, live, cents)
    select d.day, p_live, coalesce((p_days ->> d.day::text)::bigint, 0)
    from (select p_start + i as day from generate_series(0, p_end - p_start) i) d
  on conflict (day, live) do update set cents = excluded.cents, synced_at = excluded.synced_at;
end;
$$;
revoke all on function public.record_treasurer_payout_days(date, date, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_treasurer_payout_days(date, date, boolean, jsonb) to service_role;

create function public.admin_treasurer_summary(p_start date, p_end date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  with payments as (
    select l.kind, l.amount_cents, l.fee_cents from public.coach_money_lines(p_start, p_end) l
  ), ledger as (
    select coalesce(sum(amount_cents) filter (where kind <> 'refund'), 0) as gross,
      coalesce(-sum(amount_cents) filter (where kind = 'refund'), 0) as refunds,
      coalesce(sum(fee_cents), 0) as recorded_fees,
      count(*) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is null) as missing,
      coalesce(sum(amount_cents) filter (
        where kind <> 'refund' and amount_cents > 0 and fee_cents is null), 0) as missing_gross,
      sum(fee_cents) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is not null) as sample_fees,
      sum(amount_cents) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is not null) as sample_gross
    from payments
  ), practices as (
    select s.user_id, s.paid_via, s.amount_cents, p.fee_cents
    from public.signups s join public.practices p on p.id = s.practice_id
    where p.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and p.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
      and p.ends_at <= now() and not p.cancelled and s.status = 'confirmed'
      and (s.paid_via = 'manual' or (s.paid_via = 'comp' and not s.no_show))
  ), manual as (
    select coalesce(sum(amount_cents) filter (where paid_via = 'manual'), 0) as gross,
      count(*) filter (where paid_via = 'comp') as comp_visits,
      count(distinct user_id) filter (where paid_via = 'comp') as comp_players,
      coalesce(sum(fee_cents) filter (where paid_via = 'comp'), 0) as comp_value
    from practices
  ), payout_mode as (
    select live from public.treasurer_payout_days where day between p_start and p_end order by synced_at desc limit 1
  ), payouts as (
    select d.live, count(*) as days, sum(d.cents) as cents, min(d.synced_at) as synced
    from public.treasurer_payout_days d join payout_mode m using (live)
    where d.day between p_start and p_end group by d.live
  )
  select jsonb_build_object(
    'gross_cents', l.gross + m.gross, 'refunds_cents', l.refunds, 'manual_cents', m.gross,
    'recorded_stripe_fees_cents', l.recorded_fees, 'charges_without_fee', l.missing,
    'estimated_missing_fees_cents', e.estimate,
    'net_app_cents', l.gross + m.gross - l.refunds - l.recorded_fees - e.estimate,
    'bank_payout_cents', case when p.days = p_end - p_start + 1 then p.cents end,
    'payouts_synced_at', case when p.days = p_end - p_start + 1 then p.synced end,
    'payouts_live', p.live,
    'complimentary_players', m.comp_players, 'complimentary_visits', m.comp_visits,
    'complimentary_value_cents', m.comp_value)
  into result from ledger l cross join manual m left join payouts p on true
  cross join lateral (select case when l.missing = 0 then 0
    else round(l.missing_gross::numeric * l.sample_fees / nullif(l.sample_gross, 0))::bigint end as estimate) e;
  return result;
end;
$$;
revoke all on function public.admin_treasurer_summary(date, date) from public, anon;
grant execute on function public.admin_treasurer_summary(date, date) to authenticated;

create function public.admin_deferred_revenue(p_as_of date)
returns table(plan text, memberships bigint, estimated_memberships bigint, deferred_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare fiscal_cutoff date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_as_of, p_as_of);
  fiscal_cutoff := make_date(extract(year from p_as_of)::int + 1, 1, 1);
  return query
  with periods as (
    select m.user_id, m.source, m.stripe_subscription_id,
      case when p."interval" = 'year' then 'Annual' else 'Quarterly' end as label,
      p.amount_cents as price,
      (m.current_period_end at time zone 'America/Los_Angeles')::date as ends,
      ((m.current_period_end at time zone 'America/Los_Angeles') - case
        when p.billing = 'once' and p.duration_days is not null then make_interval(days => p.duration_days)
        when p."interval" = 'year' then interval '1 year' else interval '3 months' end)::date as starts
    from public.memberships m join public.plans p on p.id = m.plan_id
    where m.status = 'active' and m.source <> 'coach' and p.amount_cents > 0
      and ((p."interval" = 'year' and p.interval_count = 1) or (p."interval" = 'month' and p.interval_count = 3))
  ), unearned as (
    select a.label, charge.amount is null as estimated,
      round(coalesce(charge.amount, a.price)::numeric * (a.ends - (p_as_of + 1)) /
        nullif(a.ends - a.starts, 0))::bigint as cents
    from periods a
    left join lateral (
      select greatest(c.amount_cents + coalesce((
        select sum(r.amount_cents) from public.payments r
        where r.kind = 'refund' and r.refund_for = c.stripe_id
          and r.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
      ), 0), 0) as amount
      from public.payments c
      where c.kind = 'membership' and c.user_id = a.user_id
        and c.created_at >= (a.starts::timestamp at time zone 'America/Los_Angeles')
        and c.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
        and (c.checkout_subscription_id is null or c.checkout_subscription_id = a.stripe_subscription_id)
      order by c.created_at desc, c.id limit 1
    ) charge on true
    where a.starts <= p_as_of and a.ends > greatest(p_as_of + 1, fiscal_cutoff)
  )
  select labels.label, count(u.label), count(*) filter (where u.estimated),
    coalesce(sum(u.cents), 0)::bigint
  from (values ('Annual'), ('Quarterly')) labels(label) left join unearned u using (label)
  group by labels.label order by labels.label;
end;
$$;
revoke all on function public.admin_deferred_revenue(date) from public, anon;
grant execute on function public.admin_deferred_revenue(date) to authenticated;

create function public.admin_pool_permit_roi(p_start date, p_end date)
returns table(pool text, practices_held bigint, checkins bigint, average_attendance numeric, revenue_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  return query
  with sessions as (
    select p.id, case
      when p.title ~* '\m(mlk|martin luther king)\M' then 'MLK Jr. Pool'
      when p.title ~* '\m(ccsf|city college of san francisco)\M' then 'CCSF'
      when p.title ~* '\m(jean([ .]+e\.?)?[ .]+brink|je brink)\M' then 'Jean E. Brink Pool'
    end as venue
    from public.practices p
    where not p.cancelled and p.kind in ('practice', 'bootcamp') and p.ends_at <= now()
      and p.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and p.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
  ), counts as (
    select p.id, p.venue,
      (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'confirmed'
         and s.checked_in_at is not null and not s.no_show) as attended,
      (select coalesce(sum(s.amount_cents), 0) from public.signups s where s.practice_id = p.id
         and s.status = 'confirmed' and s.paid_via = 'manual') +
      (select coalesce(sum(pay.amount_cents), 0) from public.signups s join public.payments pay on pay.signup_id = s.id
       where s.practice_id = p.id and pay.kind in ('drop_in', 'refund')) as collected
    from sessions p where p.venue is not null
  )
  select venues.venue, count(c.id), coalesce(sum(c.attended), 0)::bigint,
    coalesce(round(avg(c.attended), 1), 0), coalesce(sum(c.collected), 0)::bigint
  from (values ('MLK Jr. Pool'), ('CCSF'), ('Jean E. Brink Pool')) venues(venue) left join counts c using (venue)
  group by venues.venue order by venues.venue;
end;
$$;
revoke all on function public.admin_pool_permit_roi(date, date) from public, anon;
grant execute on function public.admin_pool_permit_roi(date, date) to authenticated;
