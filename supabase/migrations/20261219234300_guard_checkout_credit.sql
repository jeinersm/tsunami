-- Once a Stripe Checkout is reserved, repeat taps must reuse it without changing the amount owed.
create or replace function public.use_account_credit(p_signup uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.signups; take int; owed boolean;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  owed := s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
  if not (owed or (s.status = 'pending' and s.hold_expires_at > now())) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  if s.status = 'pending' and public.owed_problem(s.user_id) is not null then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'problem', public.owed_problem(s.user_id));
  end if;
  if exists (select 1 from public.booking_checkout_reservations
             where kind = 'practice' and booking_id = s.id) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'checkout_in_flight', true);
  end if;
  take := 0;
  if coalesce(s.amount_cents, 0) > 0 then
    perform public.lock_account_credit(s.user_id);
    take := least(public.account_balance(s.user_id), s.amount_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (s.user_id, -take, 'used', s.id, public.session_label(s.practice_id));
    end if;
  end if;
  if take = 0 and not (coalesce(s.amount_cents, 0) = 0 and s.credit_cents > 0) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  update public.signups set amount_cents = amount_cents - take, credit_cents = credit_cents + take
    where id = s.id returning * into s;
  if s.amount_cents = 0 then
    update public.signups set status = 'confirmed', paid_via = 'credit_account', hold_expires_at = null, owed_since = null
      where id = s.id returning * into s;
  end if;
  return jsonb_build_object('paid', s.amount_cents = 0, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', take);
end;
$$;

-- Serialize the reservation with account-credit use and recheck the payable amount before replacing a session.
create or replace function public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text default null,
  p_uncreated uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.booking_checkout_reservations; owner_id uuid; s public.signups; checkout_amount int;
begin
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id = p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id = p_booking;
  else
    return jsonb_build_object('problem', 'This booking is no longer available.');
  end if;
  perform 1 from public.profiles where id = owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem', 'This booking is no longer available.'); end if;

  -- Follow save_booking_checkout's reservation-before-signup lock order.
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
  end if;

  insert into public.booking_checkout_reservations as existing(kind,booking_id,user_id,params,stripe_customer_id)
    values (p_kind,p_booking,owner_id,p_params,p_params->>'customer')
    on conflict (kind,booking_id) do update
      set id=gen_random_uuid(), params=excluded.params, session_id=null,
        stripe_customer_id=excluded.stripe_customer_id, created_at=clock_timestamp()
    where existing.session_id=p_expired or (existing.session_id is null and existing.id=p_uncreated);
  select * into r from public.booking_checkout_reservations where kind=p_kind and booking_id=p_booking;
  return to_jsonb(r);
end;
$$;
