-- 028: one membership change per member at a time.
--
-- Found in the Dec 15 bug audit. Stripe sends customer.subscription.created and customer.subscription.updated for a new
-- member within the same second, and the webhook handles them at the same time. apply_subscription locked the member's
-- membership row before saving, but a new member has no row yet, so both calls inserted and the second failed on the
-- unique subscription id (3 of about 10 new test subscriptions on Dec 15; Stripe retried and the second try worked, but
-- until then the membership could show the older of the two states). The same gap let one annual payment delivered
-- twice at the same moment add the year twice for someone who had a membership row already: both deliveries checked
-- "is this payment recorded?" before either had recorded it.
--
-- The fix: lock_member(uid) takes a lock on the member (a transaction-level advisory lock, which works whether or not
-- the row exists yet), and both functions take it before they read anything about the membership. The bodies are
-- otherwise unchanged from their latest versions (008 and 005). tests/rush/rush_test.py has both races.

create or replace function public.lock_member(p_user uuid) returns void
language sql set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('tsunami.member:' || p_user::text, 0));
$$;
revoke execute on function public.lock_member(uuid) from public, anon, authenticated;

create or replace function public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamptz, p_cancel_at_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  perform public.lock_member(uid);   -- 028: one membership change per member at a time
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

create or replace function public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text,
  p_intent text, p_amount int, p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; pl public.plans; terms jsonb; start_ timestamptz; end_ timestamptz;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then
    if exists (select 1 from public.payments where stripe_id = p_intent) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  -- 028: take the member's turn first, then ask whether this payment is already recorded, so a second delivery of the
  -- same payment waits for the first and then sees it (before, both saw "not yet" and the year was added twice).
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan'); end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
      current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
      reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent)
    on conflict (stripe_id) do nothing;
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;
