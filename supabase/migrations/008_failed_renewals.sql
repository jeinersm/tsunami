-- 008: Failed membership renewals (James, Dec 12)
--
--   Stripe retries a failed renewal by itself for a week or two (Stripe dashboard: Billing, Revenue recovery), then
--   cancels the subscription. While it retries:
--   * the membership keeps covering practices for one day after the first failed payment, then stops;
--   * a retry that succeeds makes the subscription active again, and the membership covers practices again;
--   * the member is emailed once, with a link to update their card (Account page, Manage billing);
--   * coaches see every failed payment: member, plan, amount, when it failed, and whether Stripe is still retrying,
--     it was paid in the end, or Stripe gave up.
--   Stripe sends invoice.payment_failed for each failed attempt; the webhook endpoint must include that event.

-- ---------------------------------------------------------------------------
-- When a subscription fell behind, and the one day of grace
-- ---------------------------------------------------------------------------

alter table public.memberships add column if not exists past_due_since timestamptz;
comment on column public.memberships.past_due_since is
  'When Stripe first reported this subscription past due. It still covers practices for one day after that.';

create or replace function public.member_covers(p_user uuid, p_start timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = p_user
      and (m.status in ('active', 'trialing')
           -- A renewal payment failed: still covered for a day while Stripe retries.
           or (m.status = 'past_due' and m.past_due_since is not null and now() < m.past_due_since + interval '1 day'))
      and (not m.cancel_at_period_end or m.current_period_end is null or m.current_period_end > p_start)
  );
$$;

-- ---------------------------------------------------------------------------
-- Failed payments, one row per Stripe invoice
-- ---------------------------------------------------------------------------

create table if not exists public.payment_failures (
  id bigint generated always as identity primary key,
  stripe_invoice_id text not null unique,
  user_id uuid references public.profiles (id) on delete cascade,
  stripe_subscription_id text,
  plan_id uuid references public.plans (id) on delete set null,
  amount_cents int not null default 0,
  first_failed_at timestamptz not null default now(),
  last_failed_at timestamptz not null default now(),
  attempts int not null default 1,
  next_attempt_at timestamptz,                 -- when Stripe tries again; null once it has stopped trying
  reason text,                                 -- the bank's or Stripe's reason for the last failure
  status text not null default 'retrying' check (status in ('retrying', 'paid', 'gave_up')),
  resolved_at timestamptz,
  emailed_at timestamptz
);
create index if not exists payment_failures_user_idx on public.payment_failures (user_id);
create index if not exists payment_failures_sub_idx on public.payment_failures (stripe_subscription_id);
alter table public.payment_failures enable row level security;
revoke all on public.payment_failures from anon, authenticated;

-- invoice.payment_failed (every failed attempt; Stripe can repeat an event). The first failure of an invoice emails the
-- member once.
create or replace function public.record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text, p_plan uuid,
  p_amount int, p_attempts int, p_next_attempt timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; f public.payment_failures; pl public.plans; url text;
begin
  -- Older Stripe API versions leave the subscription's metadata off the invoice: the subscription id finds the member.
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.memberships where stripe_subscription_id = p_sub and p_sub is not null));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  select * into pl from public.plans
  where id = coalesce(p_plan, (select plan_id from public.memberships where user_id = uid and stripe_subscription_id = p_sub));
  insert into public.payment_failures (stripe_invoice_id, user_id, stripe_subscription_id, plan_id, amount_cents, attempts,
                                       next_attempt_at, reason)
    values (p_invoice, uid, p_sub, pl.id, coalesce(p_amount, 0), greatest(coalesce(p_attempts, 1), 1), p_next_attempt, p_reason)
    on conflict (stripe_invoice_id) do update set
      last_failed_at = case when excluded.attempts > public.payment_failures.attempts then now() else public.payment_failures.last_failed_at end,
      attempts = greatest(public.payment_failures.attempts, excluded.attempts),
      next_attempt_at = case when excluded.attempts >= public.payment_failures.attempts then excluded.next_attempt_at
                             else public.payment_failures.next_attempt_at end,
      reason = coalesce(excluded.reason, public.payment_failures.reason),
      plan_id = coalesce(public.payment_failures.plan_id, excluded.plan_id)
    returning * into f;
  if f.status = 'retrying' and f.emailed_at is null then
    select site_url into url from public.settings;
    perform public.queue_email(uid, 'payment_failed', 'Your SF Tsunami membership payment did not go through',
      'We could not take the ' || to_char(f.amount_cents / 100.0, 'FM$999,990.00') || ' payment for your '
      || coalesce(pl.name, '') || ' membership' || coalesce(' (' || f.reason || ')', '') || '. '
      || case when f.next_attempt_at is not null then 'Stripe will try again over the next week or two. '
              else 'Stripe will not try again by itself, so please pay it from Manage billing. ' end
      || 'Your membership stops covering practices a day after a payment fails, and covers them again as soon '
      || 'as a payment goes through.' || chr(10) || chr(10)
      || 'Update your card or bank account: ' || coalesce(url, '') || '/#account (Manage billing).');
    update public.payment_failures set emailed_at = now() where id = f.id;
  end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'status', f.status, 'attempts', f.attempts);
end;
$$;

-- invoice.paid: a retry (or the member) paid the invoice.
create or replace function public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount int,
  p_receipt text, p_description text, p_intent text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  -- The invoice is paid, whoever it belongs to: its failure, if any, is resolved.
  update public.payment_failures set status = 'paid', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
  where stripe_invoice_id = p_invoice and status <> 'paid';
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.payment_failures where stripe_invoice_id = p_invoice));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_amount <= 0 then return jsonb_build_object('ok', true, 'skipped', true); end if;
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent)
    values (uid, 'membership', coalesce(nullif(p_description, ''), 'Membership'), p_amount, p_invoice, p_receipt, p_intent)
    on conflict (stripe_id) do update set payment_intent = coalesce(public.payments.payment_intent, excluded.payment_intent);
  return jsonb_build_object('ok', true);
end;
$$;

-- Subscription status: remember when it fell behind; when Stripe gives up, the open failures are closed.
create or replace function public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamptz, p_cancel_at_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_status in ('canceled', 'unpaid', 'incomplete_expired') then
    update public.payment_failures set status = 'gave_up', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
    where stripe_subscription_id = p_sub and status = 'retrying';
  end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  if found and cur.stripe_subscription_id is distinct from p_sub and public.member_covers(uid, now()) then
    -- A different, still-covering membership: news about this subscription must not end it early...
    if p_status not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- ...nor replace one that runs longer with an old subscription that is ending.
    if coalesce(p_cancel_at_end, false) and cur.current_period_end is not null and p_period_end is not null
       and p_period_end <= cur.current_period_end then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, note, teamup_customer, reminded_at, past_due_since, updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false),
            'stripe', '', null, null, case when p_status = 'past_due' then now() end, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, source = 'stripe', note = '', teamup_customer = null,
      reminded_at = case when public.memberships.stripe_subscription_id is distinct from excluded.stripe_subscription_id
                         then null else public.memberships.reminded_at end,
      -- Keep the first time it fell behind while it stays past due (Stripe sends several updates while retrying).
      past_due_since = case when excluded.status <> 'past_due' then null
                            when public.memberships.status = 'past_due'
                                 and public.memberships.stripe_subscription_id = excluded.stripe_subscription_id
                              then coalesce(public.memberships.past_due_since, now())
                            else now() end,
      updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;

-- The Account page: the same as 005, plus when a membership whose renewal failed stops covering practices.
create or replace function public.my_membership() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); m public.memberships; pl public.plans; covers boolean;
begin
  select * into m from public.memberships where user_id = uid;
  select * into pl from public.plans where id = m.plan_id;
  covers := public.member_covers(uid, now());
  return jsonb_build_object(
    'active', covers and 'practice' = any (coalesce(pl.covers, '{}')),
    'allowance', case when covers then public.allowance_for(uid, now()) else 0 end,
    'unlimited', covers and pl.practices_per_month is null and 'practice' = any (coalesce(pl.covers, '{}')),
    'used', public.membership_used(uid, now()),
    'tier', (public.tier_of(uid, now())).name,
    'tier_until', (select tier_until from public.profiles where id = uid and tier_id is not null),
    'plan', pl.name, 'plan_id', pl.id, 'billing', pl.billing, 'covers', pl.covers, 'source', m.source,
    'status', m.status, 'renews', m.current_period_end, 'ends', m.cancel_at_period_end,
    'stripe', m.stripe_subscription_id is not null,
    -- A renewal failed: when it stops covering practices unless a payment goes through.
    'covered_until', case when m.status = 'past_due' and m.past_due_since is not null then m.past_due_since + interval '1 day' end,
    'credits', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kinds', c.kinds, 'left', public.credits_left(c.id),
                                                             'granted', c.granted, 'expires_on', c.expires_on, 'note', c.note)
                                          order by c.created_at)
                         from public.credits c
                         where c.user_id = uid and public.credits_left(c.id) > 0
                           and (c.expires_on is null or c.expires_on >= (now() at time zone 'America/Los_Angeles')::date)),
                        '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Coaches: the failed-payments list
-- ---------------------------------------------------------------------------

create or replace function public.coach_failed_payments(p_days int default 90)
returns table (id bigint, user_id uuid, name text, email text, plan text, amount_cents int, first_failed_at timestamptz,
  last_failed_at timestamptz, attempts int, next_attempt_at timestamptz, reason text, status text, resolved_at timestamptz,
  covered_until timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select f.id, f.user_id, trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), p.email, pl.name, f.amount_cents,
    f.first_failed_at, f.last_failed_at, f.attempts, f.next_attempt_at, f.reason, f.status, f.resolved_at,
    case when f.status = 'retrying' and m.status = 'past_due' and m.past_due_since is not null
         then m.past_due_since + interval '1 day' end
  from public.payment_failures f
  left join public.profiles p on p.id = f.user_id
  left join public.plans pl on pl.id = f.plan_id
  left join public.memberships m on m.user_id = f.user_id and m.stripe_subscription_id = f.stripe_subscription_id
  where f.status = 'retrying' or p_days is null or f.last_failed_at >= now() - make_interval(days => p_days)
  order by (f.status = 'retrying') desc, f.last_failed_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.record_payment_failed(uuid, text, text, text, uuid, int, int, timestamptz, text),
  public.record_membership_invoice(uuid, text, text, int, text, text, text),
  public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function public.record_payment_failed(uuid, text, text, text, uuid, int, int, timestamptz, text),
  public.record_membership_invoice(uuid, text, text, int, text, text, text),
  public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean)
  to service_role;
revoke execute on function public.coach_failed_payments(int) from public, anon;
grant execute on function public.coach_failed_payments(int) to authenticated;
