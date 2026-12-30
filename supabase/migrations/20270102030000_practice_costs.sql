-- What a practice really costs.
--
-- The pool permit table showed what each practice took in, but not what the pool and coaches cost, and it left out
-- members, who pay by the month or year. Admins now enter those costs, and the Treasurer report shows each practice's
-- money in, cost, and how many people it needs to break even. A cost nobody entered is reported as missing, not as $0.
create table public.practice_costs (
  id uuid primary key default gen_random_uuid(),
  pool text not null check (char_length(btrim(pool)) between 1 and 200),
  what text not null check (what in ('pool', 'coach')),
  cents integer not null check (cents between 0 and 10000000),
  per text not null check (per in ('hour', 'practice')),
  starts_on date not null check (isfinite(starts_on)),
  added_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (pool, what, starts_on)
);
comment on table public.practice_costs is
  'What the club pays for a pool and its coaches, from a day on. A later rate leaves earlier practices alone.';
comment on column public.practice_costs.pool is 'The practice''s title, which is the name of its pool.';
create index practice_costs_added_by on public.practice_costs (added_by);
alter table public.practice_costs enable row level security;
revoke all on table public.practice_costs from public, anon, authenticated;

create function public.admin_save_practice_cost(p_pool text, p_what text, p_cents integer, p_per text,
  p_starts_on date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_pool text := btrim(coalesce(p_pool, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(v_pool) not between 1 and 200 then raise exception 'Pick a pool.'; end if;
  if p_what is null or p_what not in ('pool', 'coach') then raise exception 'Pick what the cost is for.'; end if;
  if p_cents is null or p_cents not between 0 and 10000000 then
    raise exception 'Enter an amount. Use 0 if it is free.';
  end if;
  if p_per is null or p_per not in ('hour', 'practice') then raise exception 'Pick per hour or per practice.'; end if;
  if p_starts_on is null or not isfinite(p_starts_on) then
    raise exception 'Enter the first day this cost applies.';
  end if;
  insert into public.practice_costs (pool, what, cents, per, starts_on, added_by)
    values (v_pool, p_what, p_cents, p_per, p_starts_on, auth.uid())
  on conflict (pool, what, starts_on) do update set cents = excluded.cents, per = excluded.per,
    added_by = excluded.added_by, updated_at = now();
  perform public.log_action(auth.uid(), 'practice_cost', null, null,
    'Set the ' || p_what || ' cost at ' || v_pool || ' to ' || public.fmt_money(p_cents) || ' per ' || p_per ||
      ' from ' || to_char(p_starts_on, 'Mon FMDD, YYYY'));
end;
$$;

create function public.admin_remove_practice_cost(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.practice_costs;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.practice_costs where id = p_id returning * into c;
  if found then
    perform public.log_action(auth.uid(), 'practice_cost', null, null,
      'Removed the ' || c.what || ' cost at ' || c.pool || ', ' || public.fmt_money(c.cents) || ' per ' || c.per ||
        ' from ' || to_char(c.starts_on, 'Mon FMDD, YYYY'));
  end if;
end;
$$;

-- Money in is what was paid for the practice itself (after refunds and recorded card fees), a bootcamp pack's price per
-- session, and the members' share: each month's dues, split evenly across that month's member visits. This month's dues
-- count through today. Break-even uses what the average person at any practice brought in that month.
create function public.admin_practice_costs(p_start date, p_end date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  with months as (
    select m::date as month, least((m + interval '1 month')::date - 1, today) as last_day
    from generate_series(date_trunc('month', p_start::timestamp), p_end::timestamp, interval '1 month') m
    where m::date <= today
  ), held as (
    -- Whole months, so a practice's share doesn't depend on the dates chosen.
    select p.id, btrim(p.title) as pool, p.kind, p.starts_at,
      (p.starts_at at time zone 'America/Los_Angeles')::date as day,
      date_trunc('month', p.starts_at at time zone 'America/Los_Angeles')::date as month,
      extract(epoch from p.ends_at - p.starts_at)::numeric / 3600 as hours
    from public.practices p
    where not p.cancelled and p.kind in ('practice', 'bootcamp') and p.ends_at <= now()
      and p.starts_at >= (date_trunc('month', p_start::timestamp) at time zone 'America/Los_Angeles')
      and p.starts_at < ((date_trunc('month', p_end::timestamp) + interval '1 month')
                         at time zone 'America/Los_Angeles')
  ), spots as (
    select s.id, s.practice_id, s.status, s.paid_via, s.amount_cents, s.credit_id,
      s.status = 'confirmed' and not s.no_show as came,
      s.status = 'confirmed' and not s.no_show and (s.paid_via = 'membership'
        or (s.paid_via = 'teamup' and exists (select 1 from public.carried_terms t
              where t.user_id = s.user_id and h.day >= t.starts_on and h.day < t.ends_on))) as member,
      s.status = 'confirmed' or (s.status = 'cancelled'
        and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0) as used
    from held h join public.signups s on s.practice_id = h.id
  ), paid as (
    select s.practice_id, sum(pay.amount_cents - coalesce(pay.fee_cents, 0)) as cents
    from spots s join public.payments pay on pay.signup_id = s.id and pay.kind in ('drop_in', 'refund')
    group by s.practice_id
  ), packs as (
    select s.practice_id, sum((pp.amount_cents - coalesce(pp.refund_cents, 0) - coalesce(pay.fee_cents, 0))::numeric
      / nullif(pp.sessions - coalesce(pp.refunded_sessions, 0), 0)) as cents
    from spots s join public.pack_purchases pp on pp.credit_id = s.credit_id and pp.status in ('paid', 'refunded')
    left join public.payments pay on pay.kind = 'pack' and pay.stripe_id = pp.payment_intent
    where s.used
    group by s.practice_id
  ), counted as (
    select s.practice_id, count(*) filter (where s.came) as people, count(*) filter (where s.member) as members,
      coalesce(sum(s.amount_cents) filter (where s.status = 'confirmed' and s.paid_via = 'manual'), 0) as manual
    from spots s group by s.practice_id
  ), terms as (
    select pay.covers_from as first_day, pay.covers_through as last_day,
      pay.amount_cents - coalesce(pay.fee_cents, 0) + coalesce((select sum(r.amount_cents) from public.payments r
        where r.kind = 'refund' and r.refund_for in (pay.stripe_id, pay.payment_intent)), 0) as cents
    from public.payments pay where pay.kind = 'membership' and pay.covers_from is not null
    union all
    select t.starts_on, t.ends_on - 1, t.price_cents from public.carried_terms t
  ), dues as (
    select m.month, sum(t.cents::numeric / (t.last_day - t.first_day + 1)
      * (least(t.last_day, m.last_day) - greatest(t.first_day, m.month) + 1)) as cents
    from months m join terms t on t.first_day <= m.last_day and t.last_day >= m.month
    group by m.month
  ), visits as (
    select h.month, sum(c.members) as n from held h join counted c on c.practice_id = h.id group by h.month
  ), money as (
    select h.*, coalesce(c.people, 0) as people, coalesce(c.members, 0) as members,
      coalesce(paid.cents, 0) + coalesce(packs.cents, 0) + coalesce(c.manual, 0) as direct,
      coalesce(c.members * d.cents / nullif(v.n, 0), 0) as share
    from held h
    left join counted c on c.practice_id = h.id
    left join paid on paid.practice_id = h.id
    left join packs on packs.practice_id = h.id
    left join dues d on d.month = h.month
    left join visits v on v.month = h.month
  ), averages as (
    select m.month, sum(m.direct + m.share) / nullif(sum(m.people), 0) as each from money m group by m.month
  ), costed as (
    select m.*, a.each, pool_rate.cents as pool_cents, coach_rate.cents as coach_cents
    from money m join averages a on a.month = m.month
    left join lateral (select c.cents * case c.per when 'hour' then m.hours else 1 end as cents
      from public.practice_costs c where c.pool = m.pool and c.what = 'pool' and c.starts_on <= m.day
      order by c.starts_on desc limit 1) pool_rate on true
    left join lateral (select c.cents * case c.per when 'hour' then m.hours else 1 end as cents
      from public.practice_costs c where c.pool = m.pool and c.what = 'coach' and c.starts_on <= m.day
      order by c.starts_on desc limit 1) coach_rate on true
    where m.day between p_start and p_end
  )
  select jsonb_build_object(
    'practices', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'day', c.day, 'starts_at', c.starts_at,
        'pool', c.pool, 'kind', c.kind, 'people', c.people, 'members', c.members, 'paid_cents', round(c.direct),
        'members_cents', round(c.share), 'pool_cents', round(c.pool_cents), 'coach_cents', round(c.coach_cents),
        'needed', case when c.each > 0 then ceil(round((c.pool_cents + c.coach_cents) / c.each, 6)) end)
      order by c.starts_at desc, c.pool, c.id) from costed c), '[]'),
    'rates', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'pool', r.pool, 'what', r.what,
        'cents', r.cents, 'per', r.per, 'starts_on', r.starts_on)
      order by r.pool, r.what desc, r.starts_on desc) from public.practice_costs r), '[]'),
    'pools', coalesce((select jsonb_agg(x.pool order by x.pool) from (
        select btrim(v.name) as pool from public.venues v where btrim(v.name) <> ''
        union select c.pool from costed c where c.pool <> '') x), '[]'),
    -- Older membership payments whose days aren't known can't be shared out.
    'undated_memberships', (select count(*) from public.payments p where p.kind = 'membership'
      and p.covers_from is null
      and (p.created_at at time zone 'America/Los_Angeles')::date between p_start and p_end))
  into result;
  return result;
end;
$$;

revoke all on function public.admin_save_practice_cost(text, text, integer, text, date),
  public.admin_remove_practice_cost(uuid), public.admin_practice_costs(date, date) from public, anon, authenticated;
grant execute on function public.admin_save_practice_cost(text, text, integer, text, date),
  public.admin_remove_practice_cost(uuid), public.admin_practice_costs(date, date) to authenticated;
