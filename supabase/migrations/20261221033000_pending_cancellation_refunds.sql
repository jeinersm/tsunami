-- Stripe has accepted the request but has not returned the money yet.
alter table public.signups
  add column pending_cancellation_refund_id text,
  add column pending_cancellation_refund_checked_at timestamptz,
  drop constraint signups_refund_status_check,
  add constraint signups_refund_status_check check (refund_status in ('pending', 'refunded', 'failed'));

create function public.record_cancellation_refund_pending(p_signup uuid, p_intent text, p_refund text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.payments
    where stripe_id = p_intent and signup_id = p_signup and kind <> 'refund' for no key update;
  if not found then return; end if;

  update public.signups set refund_status = 'pending', pending_cancellation_refund_id = p_refund,
      pending_cancellation_refund_checked_at = clock_timestamp()
    where id = p_signup and stripe_payment_intent = p_intent and status = 'cancelled'
      and refunded_at is null and refund_owed_cents > public.refunded_so_far(p_intent)
      and not exists (select 1 from public.payments where stripe_id = p_refund)
      and not exists (select 1 from public.refund_failures where refund_id = p_refund);
end;
$$;

revoke execute on function public.record_cancellation_refund_pending(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_cancellation_refund_pending(uuid, text, text) to service_role;

create function public.cancellation_refund_status(p_signup uuid, p_refund text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pending_id', (select pending_cancellation_refund_id from public.signups where id = p_signup),
    'failed', exists (select 1 from public.refund_failures where refund_id = p_refund)
  );
$$;

revoke execute on function public.cancellation_refund_status(uuid, text) from public, anon, authenticated;
grant execute on function public.cancellation_refund_status(uuid, text) to service_role;

create or replace function public.record_refund(p_signup uuid, p_refund text, p_amount int, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.signups; d text;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    select description into d from public.payments where stripe_id = s.stripe_payment_intent for no key update;
    if exists (select 1 from public.refund_failures where refund_id = p_refund) then return; end if;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (s.user_id, s.id, 'refund', 'Refund: ' || coalesce(d, 'practice'), -abs(p_amount), p_refund, s.stripe_payment_intent)
      on conflict (stripe_id) do nothing;
    if not exists (select 1 from public.refund_failures where refund_id = p_refund) then
      update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded', pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null where id = p_signup;
    end if;
  else
    update public.signups set refund_status = 'failed' where id = p_signup and refund_status is distinct from 'pending';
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
  if not found or exists (select 1 from public.refund_failures where refund_id = p_refund) then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if pay.kind = 'drop_in' then
    update public.signups
      set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
          refund_status = 'refunded', pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
      where id = pay.signup_id and stripe_payment_intent = p_intent
        and public.refunded_so_far(pay.stripe_id) >=
          case when status = 'cancelled' and refund_owed_cents > 0 then refund_owed_cents else pay.amount_cents end;
    if not found then
      update public.signups set pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null, refund_status = null
        where id = pay.signup_id and pending_cancellation_refund_id = p_refund and refund_status = 'pending';
    end if;
  end if;
end;
$$;

-- A failed refund can reach the webhook before the cancellation worker records its response.
-- Show that failure on the cancelled signup even when refunded_at was never populated.
create or replace function public.record_refund_failed(p_refund text, p_intent text, p_amount int, p_reason text, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare pay public.payments; pack public.pack_purchases; back int;
  unposted_cancellation boolean;
begin
  select * into pay from public.payments p
    where p.kind <> 'refund' and (p.stripe_id = p_intent or p.payment_intent = p_intent
      or p.stripe_id = (select r.refund_for from public.payments r where r.stripe_id = p_refund and r.kind = 'refund'))
    order by p.created_at limit 1;

  if pay.id is null then
    -- TeamUp's refunds, until the switch: the same Stripe account, and nothing to do with this app.
    if not (coalesce(p_meta, '{}') ?| array['signup_id', 'payment_id', 'pack_purchase_id']
            or coalesce(p_meta ->> 'kind', '') in ('membership_once', 'pack')) then
      return jsonb_build_object('known', false);
    end if;
    -- This app made the refund but never recorded the payment: a membership or a pack it turned down.
    insert into public.refund_failures (refund_id, payment_intent, amount_cents, reason)
      values (p_refund, p_intent, p_amount, p_reason) on conflict (refund_id) do nothing;
    if not found then return jsonb_build_object('known', true, 'already', true); end if;
    perform public.log_action(null, 'refund_failed', null, null,
      'A ' || public.fmt_money(p_amount) || ' refund failed: ' || public.refund_failed_why(p_reason),
      jsonb_build_object('refund', p_refund, 'amount', p_amount, 'reason', p_reason));
    return jsonb_build_object('known', true, 'already', false);
  end if;

  -- The pack's row, then the payment's, as the pack refund functions do, so they never wait on each other. The payment's
  -- lock makes other refunds of it wait, but not rows that only refer to it.
  if pay.kind = 'pack' then
    select * into pack from public.pack_purchases where payment_intent = pay.stripe_id for update;
  end if;
  perform 1 from public.payments where id = pay.id for no key update;

  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    return jsonb_build_object('known', true, 'already', true);
  end if;

  -- A cancellation refund that never settled has no money movement to reverse.
  select exists (
    select 1 from public.signups s where s.id = pay.signup_id and s.status = 'cancelled'
      and s.stripe_payment_intent = pay.stripe_id and s.refund_owed_cents > 0
      and (s.pending_cancellation_refund_id = p_refund or p_meta ->> 'signup_id' = s.id::text)
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_cancellation;

  if not unposted_cancellation then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
      on conflict (stripe_id) do nothing;
  end if;
  back := least(public.refunded_so_far(pay.stripe_id), pay.amount_cents);
  insert into public.refund_failures (refund_id, payment_id, payment_intent, amount_cents, reason, back_cents)
    values (p_refund, pay.id, p_intent, p_amount, p_reason, case when pack.status is distinct from 'paid' then back end)
    on conflict (refund_id) do nothing;
  if not found then return jsonb_build_object('known', true, 'already', true); end if;

  if not unposted_cancellation then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund failed: ' || pay.description, abs(p_amount),
              p_refund || '-failed', pay.stripe_id);
  end if;

  update public.signups set refunded_at = null, refund_id = null, refund_status = 'failed', pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
    where id = pay.signup_id and stripe_payment_intent = pay.stripe_id
      and (refunded_at is not null or (status = 'cancelled' and refund_owed_cents > 0))
      and public.refunded_so_far(pay.stripe_id) < coalesce(refund_owed_cents, amount_cents);

  if pack.status = 'paid' then
    perform public.release_failed_pack_refund(pack.id, p_meta ->> 'pack_refund_key');   -- if this refund was the one in progress
  elsif pack.stripe_refund_id = p_refund then
    update public.pack_purchases set refund_cents = greatest(refund_cents - p_amount, 0), stripe_refund_id = null where id = pack.id;
  end if;

  perform public.log_action(null, 'refund_failed', pay.user_id, (select practice_id from public.signups where id = pay.signup_id),
    public.fmt_money(p_amount) || ' refund to ' || public.person_name(pay.user_id) || ' failed: '
      || public.refund_failed_why(p_reason) || ' (' || pay.description || ')',
    jsonb_build_object('payment_id', pay.id, 'refund', p_refund, 'amount', p_amount, 'reason', p_reason));
  return jsonb_build_object('known', true, 'already', false);
end;
$$;

create or replace function public.refunds_due(p_signup uuid default null)
returns table (signup_id uuid, payment_intent text, amount_cents int, failed boolean, cancelled_at timestamptz, tries int)
language sql stable security definer set search_path = '' as $$
  select s.id, s.stripe_payment_intent, s.refund_owed_cents - r.back, coalesce(s.refund_status = 'failed', false), s.cancelled_at, s.refund_tries
  from public.signups s cross join lateral (select public.refunded_so_far(s.stripe_payment_intent) as back) r
  where s.status = 'cancelled' and s.refunded_at is null and s.refund_owed_cents > r.back
    and (p_signup is null or s.id = p_signup)
    and not exists (select 1 from public.payments p join public.refund_failures f on f.payment_id = p.id
                    where p.stripe_id = s.stripe_payment_intent and f.failed_at >= s.cancelled_at)
  order by s.pending_cancellation_refund_checked_at nulls first, 4, 5, s.id;
$$;

drop function public.coach_refunds_due();
create function public.coach_refunds_due()
returns table (signup_id uuid, player text, amount_cents int, failed boolean, payment_intent text, starts_at timestamptz, title text, pending boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
    select d.signup_id, public.person_name(s.user_id), d.amount_cents, d.failed, d.payment_intent, p.starts_at, p.title, coalesce(s.refund_status = 'pending', false)
    from public.refunds_due() d join public.signups s on s.id = d.signup_id join public.practices p on p.id = s.practice_id
    order by d.cancelled_at;
end;
$$;

revoke execute on function public.coach_refunds_due() from public, anon;
grant execute on function public.coach_refunds_due() to authenticated;

create or replace function public.history_for(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  with app as (
    select jsonb_build_object('source', 'app', 'starts_at', pr.starts_at,
      'what', case pr.kind when 'event' then coalesce(nullif(pr.name, ''), 'Event')
                           when 'bootcamp' then coalesce(nullif(pr.name, ''), 'Bootcamp')
                           when 'olympic_club' then 'Olympic Club'
                           else 'Practice' end,
      'venue', pr.title, 'role', s.role,
      'status', case
        when s.status = 'cancelled' and s.cancel_reason = 'practice_cancelled' then 'session cancelled'
        when pr.cancelled and s.status <> 'cancelled' then 'session cancelled'
        when s.status = 'cancelled' and s.cancel_reason = 'withdrew' then 'left the waitlist'
        when s.status = 'cancelled' and s.late_cancel then 'late cancel'
        when s.status = 'cancelled' then 'cancelled'
        when s.status = 'waitlist' then case when pr.starts_at > now() then 'waitlist' else 'waitlist, did not get in' end
        when s.status = 'pending' then 'awaiting payment'
        when s.no_show then 'no-show'
        when pr.starts_at <= now() then 'came'
        else 'booked' end,
      'paid_with', s.paid_via, 'amount_cents', s.amount_cents,
      'refund_status', case when s.status = 'cancelled' then s.refund_status end) as x, pr.starts_at as at
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and coalesce(s.cancel_reason, '') <> 'expired'
  ), app_pay as (
    select jsonb_build_object('source', 'app', 'at', p.created_at, 'description', p.description, 'kind', p.kind,
      'amount_cents', p.amount_cents, 'refunded_cents', 0, 'status', 'paid', 'receipt_url', p.receipt_url) as x, p.created_at as at
    from public.payments p where p.user_id = p_user
  ), tu as (
    select teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
                                          where c.linked_user = p_user and c.email is not null), '{}'), p_user) as j
  ), merged as (
    select
      (select coalesce(jsonb_agg(x order by (x ->> 'starts_at')::timestamptz desc), '[]'::jsonb)
       from (select x from app union all select x from tu, jsonb_array_elements(tu.j -> 'sessions') x) s) as sessions,
      (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc nulls last), '[]'::jsonb)
       from (select x from app_pay union all select x from tu, jsonb_array_elements(tu.j -> 'payments') x) p) as payments,
      (select j -> 'teamup_memberships' from tu) as memberships
  )
  select jsonb_build_object('sessions', sessions, 'payments', payments, 'teamup_memberships', memberships,
                            'totals', public.history_totals(sessions, payments))
  from merged;
$$;

create or replace function public.coach_refund_as_credit(p_payment uuid, p_cents int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare pay public.payments; lft int; bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id) else pay.amount_cents - public.refunded_so_far(pay.stripe_id) end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.user_id is null then raise exception 'This payment has no account to credit.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_cents > lft then raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00'); end if;
  perform public.lock_account_credit(pay.user_id);
  insert into public.account_credit (user_id, cents, reason, note, payment_id, signup_id, created_by)
    values (pay.user_id, p_cents, 'refund', coalesce(n, 'Refund as credit: ' || pay.description), pay.id, pay.signup_id, auth.uid());
  bal := public.account_balance(pay.user_id);
  perform public.log_action(auth.uid(), 'account_credit', pay.user_id, null,
    'Refunded $' || to_char(p_cents / 100.0, 'FM999990.00') || ' of "' || pay.description || '" as account credit for '
      || public.person_name(pay.user_id));
  return bal;
end;
$$;

create or replace function public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments; lft int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id) else pay.amount_cents - public.refunded_so_far(pay.stripe_id) end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > lft then raise exception 'Only $% of this payment is left to refund.', to_char(lft / 100.0, 'FM999990.00'); end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', lft - p_amount);
end;
$$;

