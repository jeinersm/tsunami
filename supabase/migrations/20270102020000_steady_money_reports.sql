-- Money reports that stay the same.
--
-- The Treasurer report worked some past figures out from what is true today: a membership's current dates, and the
-- reason now on a discount code, a set of credits or Complimentary. Renewing a membership or changing a reason changed
-- last year's report. From here on the facts are saved when they happen, and the report reads those:
--   * payments.covers_from / covers_through: the days a membership payment paid for, from Stripe's invoice or the
--     one-time purchase.
--   * signups.aid_source / aid_reason: how a spot was aided, and why. (A practice's price is locked once booked.)
--   * discount_uses.grant_reason: why the code existed when it was used on a membership.
--   * carried_terms: memberships paid for in TeamUp, which have no payment here.
-- What happened before this is filled in from what the app knows now.

-- ---- The days a membership payment covers ----
alter table public.payments add column covers_from date, add column covers_through date,
  add constraint payments_covers_check check ((covers_from is null) = (covers_through is null)
    and covers_through >= covers_from);
comment on column public.payments.covers_from is
  'First day a membership payment paid for, saved with the payment. A later change to the membership leaves it alone.';

-- When a term that ends then began, from its plan.
create function public.term_start(p_plan public.plans, p_ends timestamptz) returns date
language sql stable set search_path = '' as $$
  select ((p_ends at time zone 'America/Los_Angeles') - case
    when p_plan.billing = 'once' and p_plan.duration_days is not null then make_interval(days => p_plan.duration_days)
    when p_plan."interval" = 'year' then make_interval(years => p_plan.interval_count)
    else make_interval(months => p_plan.interval_count) end)::date;
$$;
revoke all on function public.term_start(public.plans, timestamptz) from public, anon, authenticated;

-- A one-time purchase's description already includes the last day paid for.
update public.payments p set covers_from = d.a, covers_through = greatest(d.a, d.b)
from (select id, to_date(m[1], 'Mon DD, YYYY') as a, to_date(m[2], 'Mon DD, YYYY') as b
      from public.payments, regexp_match(description,
        ' membership, ([A-Z][a-z]{2} \d{1,2}, \d{4}) to ([A-Z][a-z]{2} \d{1,2}, \d{4})$') m
      where kind = 'membership' and m is not null) d
where p.id = d.id;
-- Otherwise the newest payment is for the membership's current days. Earlier ones stay without days.
update public.payments p set covers_from = t.starts, covers_through = t.ends - 1
from (
  select distinct on (m.user_id) pay.id, public.term_start(pl, m.current_period_end) as starts,
    (m.current_period_end at time zone 'America/Los_Angeles')::date as ends
  from public.memberships m join public.plans pl on pl.id = m.plan_id
  join public.payments pay on pay.user_id = m.user_id and pay.kind = 'membership'
    and pay.created_at >= (public.term_start(pl, m.current_period_end)::timestamp at time zone 'America/Los_Angeles')
  where m.source in ('stripe', 'once') and m.current_period_end is not null
  order by m.user_id, pay.created_at desc, pay.id
) t
where p.id = t.id and p.covers_from is null and t.ends > t.starts;

create or replace function public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text,
  p_intent text, p_amount integer,
  p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; pl public.plans; terms jsonb; start_ timestamptz; end_ timestamptz;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then
    if exists (select 1 from public.payments where stripe_id = p_intent) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session)
      where stripe_id = p_intent;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  perform 1 from public.profiles where id = uid and closed_at is null for share;
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  if exists (select 1 from public.membership_checkout_attempts where session_id = p_session and rejected) then
    return jsonb_build_object('ok', false, 'reason', 'already_refused');
  end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan');
  end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
                                  cancel_at_period_end, source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
  on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
    current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
    reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url,
                               payment_intent, checkout_session_id, covers_from, covers_through)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent, p_session,
            (start_ at time zone 'America/Los_Angeles')::date,
            (end_ at time zone 'America/Los_Angeles')::date - 1)
  on conflict (stripe_id) do update set
    checkout_session_id = coalesce(public.payments.checkout_session_id, excluded.checkout_session_id);
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

drop function public.record_membership_invoice(uuid, text, text, integer, text, text, text);
create function public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount integer,
  p_receipt text,
  p_description text, p_intent text default null, p_period_start timestamptz default null,
  p_period_end timestamptz default null) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid;
begin
  -- The invoice is paid, whoever it belongs to: its failure, if any, is resolved.
  update public.payment_failures set status = 'paid', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
  where stripe_invoice_id = p_invoice and status <> 'paid';
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.payment_failures where stripe_invoice_id = p_invoice));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_amount <= 0 then return jsonb_build_object('ok', true, 'skipped', true); end if;
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent,
                               covers_from, covers_through)
    values (uid, 'membership', coalesce(nullif(p_description, ''), 'Membership'), p_amount, p_invoice,
            p_receipt, p_intent,
            (p_period_start at time zone 'America/Los_Angeles')::date,
            greatest((p_period_end at time zone 'America/Los_Angeles')::date - 1,
                     (p_period_start at time zone 'America/Los_Angeles')::date))
    on conflict (stripe_id) do update set
      payment_intent = coalesce(public.payments.payment_intent, excluded.payment_intent),
      covers_from = coalesce(public.payments.covers_from, excluded.covers_from),
      covers_through = coalesce(public.payments.covers_through, excluded.covers_through);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_membership_invoice(uuid, text, text, integer, text, text, text, timestamptz,
  timestamptz) from public, anon, authenticated;
grant execute on function public.record_membership_invoice(uuid, text, text, integer, text, text, text, timestamptz,
  timestamptz) to service_role;

-- ---- Memberships paid for in TeamUp ----
create table public.carried_terms (
  user_id uuid not null references public.profiles(id) on delete cascade,
  starts_on date not null,
  ends_on date not null,          -- the day after the last one covered
  price_cents integer not null check (price_cents > 0),
  saved_at timestamptz not null default now(),
  primary key (user_id, starts_on),
  check (ends_on > starts_on)
);
comment on table public.carried_terms is
  'Terms carried over from TeamUp, at our price for the plan. Kept when a membership bought here replaces one.';
alter table public.carried_terms enable row level security;
revoke all on public.carried_terms from public, anon, authenticated;

-- A new import can correct the dates of a term, so an overlapping one is replaced; one that is over is kept.
create function public.save_carried_term() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pl public.plans; starts date; ends date; today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if new.status <> 'active' then
    delete from public.carried_terms where user_id = new.user_id and starts_on >= today;
    update public.carried_terms set ends_on = today where user_id = new.user_id and ends_on > today;
    return null;
  end if;
  select * into pl from public.plans where id = new.plan_id;
  if new.current_period_end is null or coalesce(pl.amount_cents, 0) <= 0 then return null; end if;
  starts := public.term_start(pl, new.current_period_end);
  ends := (new.current_period_end at time zone 'America/Los_Angeles')::date;
  delete from public.carried_terms where user_id = new.user_id and ends_on > starts and starts_on < ends;
  insert into public.carried_terms (user_id, starts_on, ends_on, price_cents)
    values (new.user_id, starts, ends, pl.amount_cents);
  return null;
end;
$$;
revoke all on function public.save_carried_term() from public, anon, authenticated;
create trigger memberships_save_carried_term after insert or update of plan_id, status, current_period_end, source
  on public.memberships for each row when (new.source = 'teamup') execute function public.save_carried_term();
insert into public.carried_terms (user_id, starts_on, ends_on, price_cents)
select m.user_id, public.term_start(pl, m.current_period_end),
  (m.current_period_end at time zone 'America/Los_Angeles')::date, pl.amount_cents
from public.memberships m join public.plans pl on pl.id = m.plan_id
where m.source = 'teamup' and m.status = 'active' and m.current_period_end is not null and pl.amount_cents > 0;

-- ---- Aid, when it is used ----
alter table public.signups add column aid_source text, add column aid_reason text,
  add constraint signups_aid_source_check check (aid_source in ('complimentary', 'credits', 'practice_discounts'));
comment on column public.signups.aid_reason is
  'Why this spot was free or cheaper, copied when it was confirmed. Changing the reason later leaves it alone.';
alter table public.discount_uses add column grant_reason text;

create function public.signup_save_aid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare src text;
begin
  if new.status <> 'confirmed' then return new; end if;
  src := case
    when new.paid_via = 'comp' then 'complimentary'
    when new.paid_via = 'credit' and exists (select 1 from public.credits c
      where c.id = new.credit_id and c.source = 'coach') then 'credits'
    when new.discount_code_id is not null and new.owed_since is null
      and new.paid_via in ('stripe', 'credit_account', 'manual') then 'practice_discounts' end;
  if src is null then
    new.aid_source := null; new.aid_reason := null;
    return new;
  end if;
  -- The same aid as before: keep what was saved.
  if tg_op = 'UPDATE' and old.status = 'confirmed' and old.aid_source = src
     and old.credit_id is not distinct from new.credit_id
     and old.discount_code_id is not distinct from new.discount_code_id then
    return new;
  end if;
  new.aid_source := src;
  new.aid_reason := case src
    when 'complimentary' then (select m.grant_reason from public.memberships m where m.user_id = new.user_id)
    when 'credits' then (select c.grant_reason from public.credits c where c.id = new.credit_id)
    else (select d.grant_reason from public.discount_codes d where d.id = new.discount_code_id) end;
  return new;
end;
$$;
revoke all on function public.signup_save_aid() from public, anon, authenticated;
-- After signups_discount_code (triggers run by name), which settles whether the code counts.
create trigger signups_save_aid before insert or update of status, paid_via, credit_id, discount_code_id, owed_since
  on public.signups for each row execute function public.signup_save_aid();

create function public.discount_use_reason() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.grant_reason := (select d.grant_reason from public.discount_codes d where d.id = new.code_id);
  return new;
end;
$$;
revoke all on function public.discount_use_reason() from public, anon, authenticated;
create trigger discount_uses_reason before insert on public.discount_uses
  for each row execute function public.discount_use_reason();

update public.signups s set aid_source = 'complimentary',
  aid_reason = (select m.grant_reason from public.memberships m where m.user_id = s.user_id)
where s.status = 'confirmed' and s.paid_via = 'comp';
update public.signups s set aid_source = 'credits', aid_reason = c.grant_reason
from public.credits c where c.id = s.credit_id and c.source = 'coach' and s.status = 'confirmed'
  and s.paid_via = 'credit';
update public.signups s set aid_source = 'practice_discounts', aid_reason = d.grant_reason
from public.discount_codes d where d.id = s.discount_code_id and s.status = 'confirmed' and s.owed_since is null
  and s.paid_via in ('stripe', 'credit_account', 'manual');
update public.discount_uses u set grant_reason = d.grant_reason from public.discount_codes d where d.id = u.code_id;

-- ---- The report reads what was saved ----
create or replace function public.admin_grants_by_reason(p_start date, p_end date)
returns table(reason text, source text, players bigint, uses bigint, value_cents bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  return query
  with given as (
    select s.aid_reason as why, s.aid_source as what, s.user_id,
      case when s.aid_source = 'practice_discounts'
        then greatest(pr.fee_cents - coalesce(s.amount_cents, 0) - s.credit_cents, 0)
        else pr.fee_cents end::bigint as cents
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.aid_source is not null and s.status = 'confirmed' and not pr.cancelled and pr.ends_at <= now()
      and not (s.aid_source = 'complimentary' and s.no_show)
      and pr.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and pr.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
    union all
    select u.grant_reason, 'membership_discounts', u.user_id, u.amount_off_cents
      from public.discount_uses u
      where u.created_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
        and u.created_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
  )
  select g.why, g.what, count(distinct g.user_id), count(*), coalesce(sum(g.cents), 0)::bigint
  from given g group by g.why, g.what
  order by array_position(array['scholarship', 'board_50', 'coach', 'promo', 'other'], g.why), g.what;
end;
$$;

create or replace function public.admin_deferred_revenue(p_as_of date)
returns table(plan text, memberships bigint, estimated_memberships bigint, deferred_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare fiscal_cutoff date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_as_of, p_as_of);
  fiscal_cutoff := make_date(extract(year from p_as_of)::int + 1, 1, 1);
  return query
  with terms as (
    -- What each payment covered, less what was refunded by that day (by its Stripe id, or its invoice's payment).
    -- A renewal bought early is unearned in full.
    select c.covers_from as starts, c.covers_through + 1 as ends, false as estimated,
      greatest(c.amount_cents + coalesce((
        select sum(r.amount_cents) from public.payments r
        where r.kind = 'refund' and r.refund_for in (c.stripe_id, c.payment_intent)
          and r.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')), 0), 0) as cents
    from public.payments c
    where c.kind = 'membership' and c.covers_from is not null
      and c.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
    union all
    select t.starts_on, t.ends_on, true, t.price_cents from public.carried_terms t where t.starts_on <= p_as_of
  ), unearned as (
    -- By length, so a plan that is renamed or changed later doesn't move old terms.
    select case when t.ends - t.starts > 300 then 'Annual' when t.ends - t.starts > 80 then 'Quarterly' end as label,
      t.estimated,
      round(t.cents::numeric * (t.ends - greatest(t.starts, p_as_of + 1)) / (t.ends - t.starts))::bigint as cents
    from terms t
    where t.ends > greatest(p_as_of + 1, fiscal_cutoff) and t.cents > 0
  )
  select labels.label, count(u.label), count(*) filter (where u.estimated),
    coalesce(sum(u.cents), 0)::bigint
  from (values ('Annual'), ('Quarterly')) labels(label) left join unearned u using (label)
  group by labels.label order by labels.label;
end;
$$;
