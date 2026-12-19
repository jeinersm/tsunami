-- Lock the original payment before reading refund state or updating its signup.
-- record_refund_failed takes the same lock, so only one path can decide the refund state at a time.

create or replace function public.record_refund(p_signup uuid, p_refund text, p_amount int, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.signups; d text;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    select description into d from public.payments where stripe_id = s.stripe_payment_intent for no key update;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (s.user_id, s.id, 'refund', 'Refund: ' || coalesce(d, 'practice'), -abs(p_amount), p_refund, s.stripe_payment_intent)
      on conflict (stripe_id) do nothing;
    if not exists (select 1 from public.refund_failures where refund_id = p_refund) then
      update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded' where id = p_signup;
    end if;
  else
    update public.signups set refund_status = 'failed' where id = p_signup;
  end if;
end;
$$;

create or replace function public.record_payment_refund(p_payment uuid, p_refund text, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment for no key update;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    raise exception 'This refund failed in Stripe, so the money did not go back.';
  end if;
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
  order by created_at limit 1 for no key update;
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
