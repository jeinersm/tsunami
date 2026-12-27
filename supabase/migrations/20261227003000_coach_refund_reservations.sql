-- Two-phase reservation for manual coach refunds (PR 01, Gold Medal Plan Wave 0).
-- Prevents concurrent partial-refund over-refunding by reserving the requested amount under FOR UPDATE
-- before Stripe is called, and ensures pending/failed Stripe refunds never post as settled ledger rows.

create table public.coach_refund_attempts (
  request_id text primary key check (request_id ~ '^[A-Za-z0-9-]{8,64}$'),
  payment_id uuid not null references public.payments(id) on delete cascade,
  actor_id uuid not null references public.profiles(id),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'reserved'
    check (status in ('reserved', 'pending', 'succeeded', 'failed')),
  stripe_refund_id text unique,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index coach_refund_attempts_payment_open_idx
  on public.coach_refund_attempts (payment_id)
  where status in ('reserved', 'pending');

alter table public.coach_refund_attempts enable row level security;
revoke all on table public.coach_refund_attempts from public, anon, authenticated;

create or replace function public.coach_refund_reserved(p_payment uuid) returns integer
language sql stable security definer
set search_path = 'public'
as $$
  select coalesce(sum(amount_cents), 0)::integer
  from public.coach_refund_attempts
  where payment_id = p_payment and status in ('reserved', 'pending');
$$;

-- Keep the previous service-only signature available while the Edge Function rolls forward.

create or replace function public.coach_refund_reserve(
  p_payment uuid,
  p_actor uuid,
  p_amount integer,
  p_request_id text
) returns jsonb
language plpgsql security definer
set search_path = 'public'
as $_$
declare
  pay public.payments;
  existing public.coach_refund_attempts;
  base_left int;
  reserved int;
  lft int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Admins only.';
  end if;
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9-]{8,64}$' then
    raise exception 'Invalid refund request id.';
  end if;

  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;

  base_left := case when pay.kind = 'pack'
    then public.refund_failed_left(pay.id)
    else pay.amount_cents - public.refunded_so_far(pay.stripe_id)
  end;
  if pay.kind = 'pack' and base_left = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;

  -- Idempotent retry for the same request_id under the payment lock.
  select * into existing from public.coach_refund_attempts where request_id = p_request_id for update;
  if found then
    if existing.payment_id <> pay.id or existing.amount_cents <> p_amount then
      raise exception 'That refund request id was already used for another refund.';
    end if;
    if existing.status = 'failed' then
      raise exception 'That refund attempt failed in Stripe. Start a new refund.';
    end if;
    reserved := public.coach_refund_reserved(pay.id);
    return jsonb_build_object(
      'payment_id', pay.id,
      'kind', pay.kind,
      'stripe_id', pay.stripe_id,
      'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
      'amount', existing.amount_cents,
      'remaining', greatest(base_left - reserved, 0),
      'already_succeeded', existing.status = 'succeeded',
      'stripe_refund_id', existing.stripe_refund_id
    );
  end if;

  reserved := public.coach_refund_reserved(pay.id);
  lft := base_left - reserved;
  if p_amount > lft then
    if reserved > 0 and p_amount <= base_left then
      raise exception 'Another refund of $% is already in progress for this payment.',
        to_char(reserved / 100.0, 'FM999990.00') using errcode = 'P0002';
    end if;
    raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00');
  end if;

  insert into public.coach_refund_attempts (request_id, payment_id, actor_id, amount_cents, status)
    values (p_request_id, pay.id, p_actor, p_amount, 'reserved');

  return jsonb_build_object(
    'payment_id', pay.id,
    'kind', pay.kind,
    'stripe_id', pay.stripe_id,
    'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
    'amount', p_amount,
    'remaining', lft - p_amount,
    'already_succeeded', false,
    'stripe_refund_id', null
  );
end;
$_$;

create or replace function public.coach_refund_mark_pending(p_request_id text, p_refund text) returns void
language plpgsql security definer
set search_path = 'public'
as $$
begin
  update public.coach_refund_attempts
    set status = 'pending',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where request_id = p_request_id and status = 'reserved';
end;
$$;

create or replace function public.coach_refund_release(
  p_request_id text,
  p_error text,
  p_refund text default null
) returns void
language plpgsql security definer
set search_path = 'public'
as $$
begin
  update public.coach_refund_attempts
    set status = 'failed',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        error_message = left(coalesce(p_error, 'failed'), 300),
        updated_at = now()
    where request_id = p_request_id and status in ('reserved', 'pending');
end;
$$;

drop function if exists public.record_payment_refund(uuid, text, integer);

create or replace function public.record_payment_refund(
  p_payment uuid,
  p_refund text,
  p_amount integer,
  p_request_id text default null
) returns void
language plpgsql security definer
set search_path = 'public'
as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment for no key update;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    raise exception 'This refund failed in Stripe, so the money did not go back.';
  end if;
  update public.coach_refund_attempts
    set status = 'succeeded',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where payment_id = pay.id
      and (request_id = p_request_id or stripe_refund_id = p_refund)
      and status in ('reserved', 'pending');
  if pay.kind = 'drop_in' and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = pay.stripe_id;
  end if;
end;
$$;

drop function if exists public.record_refund_for_intent(text, text, integer);
create or replace function public.record_refund_for_intent(
  p_intent text, p_refund text, p_amount integer, p_request_id text default null
) returns void
language plpgsql security definer
set search_path = 'public'
as $$
declare pay public.payments;
begin
  select * into pay from public.payments
  where kind <> 'refund' and (stripe_id = p_intent or payment_intent = p_intent)
  order by created_at limit 1 for no key update;
  if not found or exists (select 1 from public.refund_failures where refund_id = p_refund) then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  update public.coach_refund_attempts
    set status = 'succeeded',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where payment_id = pay.id
      and (stripe_refund_id = p_refund or (request_id = p_request_id and amount_cents = abs(p_amount)))
      and status in ('reserved', 'pending');
  if pay.kind = 'drop_in' then
    update public.signups
      set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
          refund_status = 'refunded',
          pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
      where id = pay.signup_id and stripe_payment_intent = p_intent
        and public.refunded_so_far(pay.stripe_id) >=
          case when status = 'cancelled' and refund_owed_cents > 0 then refund_owed_cents else pay.amount_cents end;
    if not found then
      update public.signups set pending_cancellation_refund_id = null,
        pending_cancellation_refund_checked_at = null, refund_status = null
        where id = pay.signup_id and pending_cancellation_refund_id = p_refund and refund_status = 'pending';
    end if;
  end if;
end;
$$;

create or replace function public.record_refund_failed(
  p_refund text,
  p_intent text,
  p_amount integer,
  p_reason text,
  p_meta jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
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

  back := least(public.refunded_so_far(pay.stripe_id), pay.amount_cents);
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

create or replace function public.coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare pay public.payments; lft int; bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id)
    else pay.amount_cents - public.refunded_so_far(pay.stripe_id)
  end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  lft := lft - public.coach_refund_reserved(pay.id);
  if pay.user_id is null then raise exception 'This payment has no account to credit.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_cents > lft then
    raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00');
  end if;
  perform public.lock_account_credit(pay.user_id);
  insert into public.account_credit (user_id, cents, reason, note, payment_id, signup_id, created_by)
    values (pay.user_id, p_cents, 'refund', coalesce(n, 'Refund as credit: ' || pay.description),
            pay.id, pay.signup_id, auth.uid());
  bal := public.account_balance(pay.user_id);
  perform public.log_action(auth.uid(), 'account_credit', pay.user_id, null,
    'Refunded $' || to_char(p_cents / 100.0, 'FM999990.00') || ' of "' || pay.description || '" as account credit for '
      || public.person_name(pay.user_id));
  return bal;
end;
$_$;

revoke execute on function
  public.coach_refund_reserved(uuid),
  public.coach_refund_reserve(uuid, uuid, integer, text),
  public.coach_refund_mark_pending(text, text),
  public.coach_refund_release(text, text, text),
  public.record_payment_refund(uuid, text, integer, text),
  public.record_refund_for_intent(text, text, integer, text),
  public.record_refund_failed(text, text, integer, text, jsonb)
from public, anon, authenticated;


grant execute on function
  public.coach_refund_reserve(uuid, uuid, integer, text),
  public.coach_refund_mark_pending(text, text),
  public.coach_refund_release(text, text, text),
  public.record_payment_refund(uuid, text, integer, text),
  public.record_refund_for_intent(text, text, integer, text),
  public.record_refund_failed(text, text, integer, text, jsonb)
to service_role;
