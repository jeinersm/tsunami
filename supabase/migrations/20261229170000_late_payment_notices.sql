-- Two notices the Stripe rehearsal on staging (Dec 28, 2026) showed going wrong.
--
-- 1. A refund that fails before it settles was missing from the coaches' problems list, so nobody was told the player
--    is still owed. Failures after settling were listed.
create or replace function public.record_refund_failed(p_refund text, p_intent text, p_amount integer, p_reason text,
  p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  pay public.payments;
  pack public.pack_purchases;
  back int;
  unposted_cancellation boolean;
  unposted_coach boolean;
begin
  select * into pay from public.payments p
    where p.kind <> 'refund' and (p.stripe_id = p_intent or p.payment_intent = p_intent
      or p.stripe_id = (select r.refund_for from public.payments r where r.stripe_id = p_refund and r.kind = 'refund'))
    order by p.created_at limit 1;

  if pay.id is null then
    if not (coalesce(p_meta, '{}') ?| array['signup_id', 'payment_id', 'pack_purchase_id']
            or coalesce(p_meta ->> 'kind', '') in ('membership_once', 'pack')) then
      return jsonb_build_object('known', false);
    end if;
    insert into public.refund_failures (refund_id, payment_intent, amount_cents, reason)
      values (p_refund, p_intent, p_amount, p_reason) on conflict (refund_id) do nothing;
    if not found then return jsonb_build_object('known', true, 'already', true); end if;
    perform public.log_action(null, 'refund_failed', null, null,
      'A ' || public.fmt_money(p_amount) || ' refund failed: ' || public.refund_failed_why(p_reason),
      jsonb_build_object('refund', p_refund, 'amount', p_amount, 'reason', p_reason));
    return jsonb_build_object('known', true, 'already', false);
  end if;

  if pay.kind = 'pack' then
    select * into pack from public.pack_purchases where payment_intent = pay.stripe_id for update;
  end if;
  perform 1 from public.payments where id = pay.id for no key update;

  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    return jsonb_build_object('known', true, 'already', true);
  end if;

  select exists (
    select 1 from public.signups s where s.id = pay.signup_id and s.status = 'cancelled'
      and s.stripe_payment_intent = pay.stripe_id and s.refund_owed_cents > 0
      and (s.pending_cancellation_refund_id = p_refund or p_meta ->> 'signup_id' = s.id::text)
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_cancellation;

  select exists (
    select 1 from public.coach_refund_attempts a
    where a.payment_id = pay.id and a.status in ('reserved', 'pending', 'failed')
      and (a.stripe_refund_id = p_refund or a.request_id = p_meta ->> 'request_id')
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_coach;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
      on conflict (stripe_id) do nothing;
  end if;

  -- back_cents is what the player would have back had this refund worked. The ledger has no entry for a refund that
  -- failed before it settled, so add it here. Without it the coaches' problems list counts nothing as missing.
  back := least(public.refunded_so_far(pay.stripe_id)
    + case when unposted_cancellation or unposted_coach then abs(p_amount) else 0 end, pay.amount_cents);
  insert into public.refund_failures (refund_id, payment_id, payment_intent, amount_cents, reason, back_cents)
    values (p_refund, pay.id, p_intent, p_amount, p_reason, case when pack.status is distinct from 'paid' then back end)
    on conflict (refund_id) do nothing;
  if not found then return jsonb_build_object('known', true, 'already', true); end if;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund failed: ' || pay.description, abs(p_amount),
              p_refund || '-failed', pay.stripe_id);
  end if;

  update public.coach_refund_attempts
    set status = 'failed',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        error_message = left(coalesce(p_reason, 'failed'), 300),
        updated_at = now()
    where payment_id = pay.id
      and (stripe_refund_id = p_refund or request_id = p_meta ->> 'request_id')
      and status in ('reserved', 'pending', 'succeeded');

  update public.signups set refunded_at = null, refund_id = null, refund_status = 'failed',
    pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
    where id = pay.signup_id and stripe_payment_intent = pay.stripe_id
      and (refunded_at is not null or (status = 'cancelled' and refund_owed_cents > 0))
      and public.refunded_so_far(pay.stripe_id) < coalesce(refund_owed_cents, amount_cents);

  if pack.status = 'paid' then
    perform public.release_failed_pack_refund(pack.id, p_meta ->> 'pack_refund_key');
  elsif pack.stripe_refund_id = p_refund then
    update public.pack_purchases set refund_cents = greatest(refund_cents - p_amount, 0), stripe_refund_id = null
      where id = pack.id;
  end if;

  perform public.log_action(null, 'refund_failed', pay.user_id,
    (select practice_id from public.signups where id = pay.signup_id),
    public.fmt_money(p_amount) || ' refund to ' || public.person_name(pay.user_id) || ' failed: '
      || public.refund_failed_why(p_reason) || ' (' || pay.description || ')',
    jsonb_build_object('payment_id', pay.id, 'refund', p_refund, 'amount', p_amount, 'reason', p_reason));
  return jsonb_build_object('known', true, 'already', false);
end;
$$;
-- The same for failures already recorded: those with no ledger entry of their own.
update public.refund_failures f set back_cents = least(f.back_cents + f.amount_cents, p.amount_cents)
  from public.payments p
  where p.id = f.payment_id and f.back_cents is not null
    and not exists (select 1 from public.payments r where r.stripe_id = f.refund_id);

-- 2. A failed payment's notice can arrive after the payment went through, because Stripe sends a notice again when the
--    app could not take it the first time. The member was then emailed that the payment failed, and coaches saw it as
--    still being retried, with nothing left to resolve it.
create or replace function public.record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text,
  p_plan uuid, p_amount integer, p_attempts integer, p_next_attempt timestamp with time zone, p_reason text)
  RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare uid uuid; f public.payment_failures; pl public.plans; url text; paid boolean;
begin
  -- Older Stripe API versions leave the subscription's metadata off the invoice: the subscription id finds the member.
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.memberships where stripe_subscription_id = p_sub and p_sub is not null));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  select * into pl from public.plans
  where id = coalesce(p_plan,
    (select plan_id from public.memberships where user_id = uid and stripe_subscription_id = p_sub));
  -- Stripe can deliver this notice after the one saying the invoice was paid. Keep the failure as history, already
  -- resolved: no email, and nothing for the coaches to follow up.
  paid := exists (select 1 from public.payments where stripe_id = p_invoice and kind = 'membership');
  insert into public.payment_failures (stripe_invoice_id, user_id, stripe_subscription_id, plan_id, amount_cents,
                                       attempts, next_attempt_at, reason, status, resolved_at)
    values (p_invoice, uid, p_sub, pl.id, coalesce(p_amount, 0), greatest(coalesce(p_attempts, 1), 1),
            case when not paid then p_next_attempt end, p_reason,
            case when paid then 'paid' else 'retrying' end, case when paid then now() end)
    on conflict (stripe_invoice_id) do update set
      last_failed_at = case when excluded.attempts > public.payment_failures.attempts then now()
                            else public.payment_failures.last_failed_at end,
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
$_$;
