-- 032: more reports for admins (TEAMUP_AUDIT.md gap 11): memberships renewing or ending soon, birthdays coming up,
-- and who has account credit. The fourth, pauses, is coach_pauses (030). Birthdays never show the year.

create or replace function public.coach_renewals(p_days int default 30)
returns table (user_id uuid, name text, plan text, amount_cents int, renews_on date, ends boolean, source text)
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select m.user_id, public.person_name(m.user_id), pl.name,
    -- What the next renewal charges: the plan, less the code on the subscription now (009). A code that won't be live
    -- then has already set the subscription to end.
    case when m.cancel_at_period_end or m.stripe_subscription_id is null then null
         when c.id is not null then public.discounted(pl.amount_cents, c.percent_off)
         else pl.amount_cents end,
    (m.current_period_end at time zone 'America/Los_Angeles')::date,
    m.cancel_at_period_end or m.stripe_subscription_id is null,
    m.source
  from public.memberships m join public.plans pl on pl.id = m.plan_id
  left join public.discount_codes c on c.id = m.discount_code_id
  where m.status in ('active', 'trialing') and pl.billing <> 'coach' and m.current_period_end is not null
    and (m.current_period_end at time zone 'America/Los_Angeles')::date between today and today + greatest(p_days, 0)
  order by 5, 2;
end;
$$;

create or replace function public.coach_birthdays(p_days int default 14)
returns table (user_id uuid, name text, month_day text, days int)
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  with b as (
    -- This year's birthday (29 Feb falls on 28 Feb in other years), or next year's once it has passed.
    select p.id, (p.birthday + make_interval(years => extract(year from today)::int - extract(year from p.birthday)::int))::date as this_year,
           p.birthday
    from public.profiles p where p.birthday is not null
  ), n as (
    select b.id, case when b.this_year >= today then b.this_year
                      else (b.birthday + make_interval(years => extract(year from today)::int + 1 - extract(year from b.birthday)::int))::date end as next_on
    from b
  )
  select n.id, public.person_name(n.id), to_char(n.next_on, 'FMMon FMDD'), n.next_on - today
  from n where n.next_on - today between 0 and greatest(p_days, 0)
  order by 4, 2;
end;
$$;

create or replace function public.coach_credit_balances()
returns table (user_id uuid, name text, balance_cents int)
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select x.id, public.person_name(x.id), x.bal
  from (select p.id, public.account_balance(p.id) as bal from public.profiles p
        where exists (select 1 from public.account_credit ac where ac.user_id = p.id)
           or exists (select 1 from teamup.customers c join teamup.account_credits t on t.email = c.email
                      where c.linked_user = p.id and t.balance_cents > 0)) x
  where x.bal > 0
  order by 3 desc, 2;
end;
$$;

revoke execute on function public.coach_renewals(int), public.coach_birthdays(int), public.coach_credit_balances() from public, anon;
grant execute on function public.coach_renewals(int), public.coach_birthdays(int), public.coach_credit_balances() to authenticated;
