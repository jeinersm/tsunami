-- 004: partial refunds no longer block or break later refunds.
--
-- A coach can refund part of a payment from the Payments tab (or anyone can in the Stripe dashboard). Two problems:
--   1. Recording a partial refund marked the whole signup as refunded, so if the player then cancelled in time they
--      got nothing more back, with no error.
--   2. The automatic refund on a cancel, or when a coach cancels the practice, asked Stripe for the full amount even
--      when part was already refunded; Stripe refuses that, so the refund failed.
-- Now a signup counts as refunded only once the whole payment is back, and an automatic refund is the smaller of what
-- the refund rules give and what is left of the payment. A payment already refunded in full is skipped.

-- Refunds already recorded against a payment (coach refunds, dashboard refunds, earlier automatic refunds).
create or replace function public.refunded_so_far(p_intent text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(-sum(amount_cents), 0)::int from public.payments where kind = 'refund' and refund_for = p_intent;
$$;

create or replace function public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'coach') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via = 'stripe' and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via = 'membership' then 100 else pr.late_refund_pct end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct, 0) > 0;
  amt := case when refund then least((s.amount_cents * pct) / 100,
                                     greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0))
              else 0 end;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = late, hold_expires_at = null,
      refund_pct = pct,
      cancel_reason = case when not self then 'coach' when s.status = 'confirmed' then 'self' else 'withdrew' end
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
  return jsonb_build_object('refund', refund and amt > 0, 'payment_intent', s.stripe_payment_intent, 'amount', amt,
                            'paid', s.amount_cents, 'pct', pct, 'late', late, 'user_id', s.user_id);
end;
$$;

create or replace function public.cancel_practice_db(p_practice uuid, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pr public.practices; refunds jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'coach') then
    raise exception 'Coaches only.';
  end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  update public.practices set cancelled = true where id = p_practice;
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', id, 'payment_intent', stripe_payment_intent,
                                               'amount', amount_left, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from (select s.*, s.amount_cents - public.refunded_so_far(s.stripe_payment_intent) as amount_left
          from public.signups s
          where s.practice_id = p_practice and s.status = 'confirmed' and s.paid_via = 'stripe'
            and s.stripe_payment_intent is not null and s.refunded_at is null) x
    where amount_left > 0;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null,
      cancel_reason = 'practice_cancelled', refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership') then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;

-- Coach refunds (Payments tab) and dashboard refunds (charge.refunded webhook): record the refund, and mark the signup
-- refunded only when nothing is left of the payment.
create or replace function public.record_payment_refund(p_payment uuid, p_refund text, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if pay.kind = 'drop_in' and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = pay.stripe_id;
  end if;
end;
$$;

create or replace function public.record_refund_for_intent(p_intent text, p_refund text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments
  where kind <> 'refund' and (stripe_id = p_intent or payment_intent = p_intent)
  order by created_at limit 1;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if pay.kind = 'drop_in' and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = p_intent;
  end if;
end;
$$;

revoke execute on function public.refunded_so_far(text) from public, anon, authenticated;
grant execute on function public.refunded_so_far(text) to service_role;
