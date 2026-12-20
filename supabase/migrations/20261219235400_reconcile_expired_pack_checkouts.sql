-- An expired pack hold is not safe to release while its Stripe Checkout may still be created or paid.
-- Serialize pack holds, Checkout reservations and their reconciliation on the account-credit lock.

alter table public.pack_purchases add column if not exists checkout_reconciled_at timestamptz;

create function public.rejected_pack_checkouts_settled(p_purchase uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
      select 1 from public.rejected_pack_checkouts rejected where rejected.purchase_id = p_purchase
    )
    and not exists (
      select 1 from public.rejected_pack_checkouts rejected
      where rejected.purchase_id = p_purchase
        and (
          rejected.refund_state is distinct from 'succeeded'
          or rejected.refund_id is null
          or rejected.session_id is null
          or exists (
            select 1 from public.refund_failures failed
            where failed.refund_id = rejected.refund_id
          )
        )
    )
    and not exists (
      select 1 from public.booking_checkout_reservations reservation
      where reservation.kind = 'pack' and reservation.booking_id = p_purchase
        and (
          reservation.session_id is null
          or not exists (
            select 1 from public.rejected_pack_checkouts rejected
            where rejected.purchase_id = p_purchase and rejected.session_id = reservation.session_id
          )
        )
    )
    and not exists (
      select 1 from public.pack_purchases purchase
      where purchase.id = p_purchase and purchase.stripe_session_id is not null
        and not exists (
          select 1 from public.rejected_pack_checkouts rejected
          where rejected.purchase_id = p_purchase and rejected.session_id = purchase.stripe_session_id
        )
    );
$$;
revoke all on function public.rejected_pack_checkouts_settled(uuid) from public, anon, authenticated;

create or replace function public.start_pack_purchase(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.lock_account_credit(p_user);
  select * into st from public.settings;

  -- Expired pending rows still occupy the user's one-pending-purchase slot, whatever the bootcamp.
  -- A cancelled row blocks only its own bootcamp, unless its rejected payments and known Checkout links are settled.
  select * into pp
    from public.pack_purchases p
    where p.user_id = p_user
      and p.checkout_reconciled_at is null
      and (
        (p.status = 'pending' and p.hold_expires_at <= now())
        or (
          p.status = 'cancelled' and p.bootcamp = st.pack_bootcamp
          and not public.rejected_pack_checkouts_settled(p.id)
        )
      )
      and (p.stripe_session_id is not null or exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      ) or exists (
        select 1 from public.rejected_pack_checkouts rejected
        where rejected.purchase_id = p.id
      ))
    order by case when p.status = 'pending' then 0 else 1 end, p.created_at desc
    limit 1;
  if found then
    return to_jsonb(pp) || jsonb_build_object('problem', null, 'reconcile_checkout', true);
  end if;

  update public.pack_purchases p
    set status = 'cancelled', hold_expires_at = null
    where p.user_id = p_user and p.status = 'pending' and p.hold_expires_at <= now()
      and p.stripe_session_id is null
      and not exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      );
  select * into pp from public.pack_purchases where user_id = p_user and status = 'pending';
  if found then return to_jsonb(pp) || jsonb_build_object('problem', null); end if;

  problem := public.pack_problem(p_user);
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, hold_expires_at)
    values (p_user, st.pack_bootcamp, st.pack_sessions, st.pack_price_cents, st.pack_price_cents,
            now() + make_interval(mins => st.hold_minutes))
    returning * into pp;
  take := least(public.account_balance(p_user), pp.price_cents);
  if take > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (p_user, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
    update public.pack_purchases set credit_cents = take, amount_cents = amount_cents - take where id = pp.id;
  end if;
  if take = pp.price_cents then perform public.pack_paid(pp.id); end if;
  select * into pp from public.pack_purchases where id = pp.id;
  return to_jsonb(pp) || jsonb_build_object('problem', null);
end;
$$;

-- The expiry job and a new purchase use the same lock as Checkout reservation creation. A session that
-- has not yet been saved is still unresolved, so the cron job must not return its credit.
create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int; k int; expired record;
begin
  n := public.expire_holds_signups();
  for expired in
    select id, user_id from public.pack_purchases
    where status = 'pending' and hold_expires_at <= now()
    order by user_id, id
  loop
    perform public.lock_account_credit(expired.user_id);
    update public.pack_purchases p
      set status = 'cancelled', hold_expires_at = null
      where p.id = expired.id and p.status = 'pending' and p.hold_expires_at <= now()
        and p.stripe_session_id is null
        and not exists (
          select 1 from public.booking_checkout_reservations r
          where r.kind = 'pack' and r.booking_id = p.id
        );
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end;
$$;

-- The server inspects Stripe before it may release this purchase and its reserved account credit.
create function public.pack_checkout_reconciliation(p_purchase uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found or pp.status not in ('pending', 'cancelled')
     or (pp.status = 'pending' and (pp.hold_expires_at is null or pp.hold_expires_at > now())) then
    return jsonb_build_object('problem', 'This pack Checkout does not need reconciliation.');
  end if;
  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = pp.id;
  if found then
    return jsonb_build_object(
      'problem', null,
      'reservation_id', r.id,
      'reservation_session_id', r.session_id,
      'session_id', r.session_id,
      'params', r.params,
      'stripe_customer_id', r.stripe_customer_id,
      'created_at', r.created_at
    );
  end if;
  if pp.stripe_session_id is not null then
    return jsonb_build_object(
      'problem', null,
      'reservation_id', null,
      'reservation_session_id', null,
      'session_id', pp.stripe_session_id,
      'params', null,
      'stripe_customer_id', null,
      'created_at', null
    );
  end if;
  return jsonb_build_object('problem', 'The previous bootcamp Checkout cannot be reconciled safely.');
end;
$$;

-- Only a Stripe-confirmed expired Checkout may call this function. Compare the reservation snapshot
-- again under the same lock before returning the credit or allowing a replacement.
create function public.finish_expired_pack_checkout(p_purchase uuid, p_reservation uuid, p_session text)
returns boolean language plpgsql security definer set search_path = public as $$
declare uid uuid; pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return false; end if;
  perform public.lock_account_credit(uid);

  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = p_purchase for update;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.id is null or pp.user_id is distinct from uid or pp.status not in ('pending', 'cancelled')
     or (pp.status = 'pending' and (pp.hold_expires_at is null or pp.hold_expires_at > now())) then
    return false;
  end if;
  if r.id is not null then
    if p_reservation is distinct from r.id
       or (r.session_id is not null and p_session is distinct from r.session_id)
       or (p_session is null and (r.session_id is not null or pp.stripe_session_id is not null)) then
      return false;
    end if;
    delete from public.booking_checkout_reservations where kind = 'pack' and booking_id = p_purchase and id = r.id;
  elsif p_reservation is not null or p_session is distinct from pp.stripe_session_id then
    return false;
  end if;

  if pp.status = 'pending' then
    update public.pack_purchases
      set status = 'cancelled', hold_expires_at = null,
          stripe_session_id = coalesce(stripe_session_id, p_session), checkout_reconciled_at = clock_timestamp()
      where id = p_purchase;
  else
    update public.pack_purchases
      set stripe_session_id = coalesce(stripe_session_id, p_session), checkout_reconciled_at = clock_timestamp()
      where id = p_purchase;
  end if;
  return true;
end;
$$;

-- Recheck the pack hold under the same account lock before creating/replacing its Checkout reservation.
create or replace function public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text default null,
  p_uncreated uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.booking_checkout_reservations; owner_id uuid; s public.signups; pp public.pack_purchases; checkout_amount int;
begin
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id = p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id = p_booking;
  else
    return jsonb_build_object('problem', 'This booking is no longer available.');
  end if;
  if p_kind = 'pack' and owner_id is not null then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where id = owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem', 'This booking is no longer available.'); end if;

  select * into r from public.booking_checkout_reservations
    where kind = p_kind and booking_id = p_booking for update;

  if p_kind = 'practice' then
    select * into s from public.signups where id = p_booking for update;
    if not found or s.user_id is distinct from owner_id or s.stripe_payment_intent is not null
       or not ((s.status = 'pending' and s.paid_via is null and s.hold_expires_at > now())
         or (s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null)) then
      return jsonb_build_object('problem', 'This spot is no longer waiting for payment.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is null or checkout_amount <= 0 or checkout_amount is distinct from s.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  else
    select * into pp from public.pack_purchases where id = p_booking for update;
    if not found or pp.user_id is distinct from owner_id or pp.status <> 'pending'
       or pp.hold_expires_at is null or pp.hold_expires_at <= now() then
      return jsonb_build_object('problem', 'This pack is no longer waiting for payment.');
    end if;
  end if;

  insert into public.booking_checkout_reservations as existing(kind, booking_id, user_id, params, stripe_customer_id)
    values (p_kind, p_booking, owner_id, p_params, p_params->>'customer')
    on conflict (kind, booking_id) do update
      set id = gen_random_uuid(), params = excluded.params, session_id = null,
        stripe_customer_id = excluded.stripe_customer_id, created_at = clock_timestamp()
    where existing.session_id = p_expired or (existing.session_id is null and existing.id = p_uncreated);
  select * into r from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  return to_jsonb(r);
end;
$$;

-- Saving a Stripe response and releasing an expired hold use a common lock order. A Checkout
-- created before expiry may still be saved after expiry so the next request can reconcile it.
create or replace function public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
  select user_id into owner_id from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  if owner_id is null then return false; end if;
  if p_kind = 'pack' then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where closed_at is null and id = owner_id for share;
  if not found then return false; end if;
  update public.booking_checkout_reservations set session_id = p_session, params = null
    where kind = p_kind and booking_id = p_booking and id = p_reservation
      and (session_id is null or session_id = p_session);
  if not found then return false; end if;
  if p_kind = 'practice' then
    perform public.save_signup_checkout(p_booking, p_session);
    update public.signups set stripe_session_id = p_session
      where id = p_booking and status in ('pending', 'confirmed')
        and stripe_payment_intent is null;
  else
    perform public.pack_checkout_opened(p_booking, p_session);
  end if;
  return true;
end;
$$;

revoke all on function public.pack_checkout_reconciliation(uuid),
  public.finish_expired_pack_checkout(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.pack_checkout_reconciliation(uuid),
  public.finish_expired_pack_checkout(uuid, uuid, text) to service_role;
revoke all on function public.reserve_booking_checkout(text, uuid, jsonb, text, uuid),
  public.save_booking_checkout(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_booking_checkout(text, uuid, jsonb, text, uuid),
  public.save_booking_checkout(text, uuid, uuid, text) to service_role;
