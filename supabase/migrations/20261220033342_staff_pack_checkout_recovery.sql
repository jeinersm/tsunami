-- Keep ambiguous pack holds visible until Stripe settles the outcome or an admin records verified evidence.
create function public.coach_pack_checkout_holds() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(hold) order by hold.held_since, hold.id), '[]'::jsonb)
    from (
      select p.id, public.person_name(p.user_id) as name, p.bootcamp, p.credit_cents,
        p.created_at as held_since, r.id as reservation_id, r.stripe_customer_id,
        coalesce(r.session_id, p.stripe_session_id) as session_id,
        coalesce(r.created_at <= now() - interval '25 hours'
          and r.session_id is null and p.stripe_session_id is null
          and not exists (select 1 from public.rejected_pack_checkouts where purchase_id = p.id), false)
          as can_record_absence
      from public.pack_purchases p
      left join public.booking_checkout_reservations r on r.kind = 'pack' and r.booking_id = p.id
      where p.checkout_reconciled_at is null
        and (r.id is not null or p.stripe_session_id is not null)
        and (
          (p.status = 'pending' and p.hold_expires_at <= now())
          or (p.status = 'cancelled' and p.bootcamp = (select pack_bootcamp from public.settings)
            and not public.rejected_pack_checkouts_settled(p.id))
        )
    ) hold
  );
end;
$$;

-- Only the Edge Function can attest that its fresh Stripe lookup completed without a session.
-- The Stripe support reference represents the operator's separate confirmation of no Checkout creation.
create function public.release_uncreated_pack_checkout(
  p_purchase uuid, p_reservation uuid, p_actor uuid, p_stripe_case text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid; pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  if p_stripe_case is null or p_stripe_case !~ '^[A-Za-z0-9_-]{6,100}$' then return false; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return false; end if;
  perform public.lock_account_credit(uid);

  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = p_purchase for update;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  -- Checkout creation freezes its expiry at most 23 hours ahead. Give provider requests time to finish
  -- and recheck the same reservation plus the local payment evidence under the purchase lock.
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin' and closed_at is null)
     or r.id is null or r.id is distinct from p_reservation or r.user_id is distinct from uid
     or r.created_at > now() - interval '25 hours' or r.stripe_customer_id is null
     or r.session_id is not null or pp.stripe_session_id is not null or pp.payment_intent is not null
     or pp.checkout_reconciled_at is not null
     or exists (select 1 from public.rejected_pack_checkouts where purchase_id = p_purchase) then
    return false;
  end if;

  if not public.finish_expired_pack_checkout(p_purchase, p_reservation, null) then return false; end if;
  insert into public.activity_log(actor, actor_name, action, subject_user, subject_name, summary, details)
    values (p_actor, public.person_name(p_actor), 'pack_checkout_reconciled', uid, public.person_name(uid),
      'Released a bootcamp checkout hold after Stripe confirmed no session. Case ' || p_stripe_case,
      jsonb_build_object('purchase_id', p_purchase, 'reservation_id', p_reservation, 'stripe_case', p_stripe_case));
  return true;
end;
$$;

revoke all on function public.coach_pack_checkout_holds() from public, anon;
grant execute on function public.coach_pack_checkout_holds() to authenticated;
revoke all on function public.release_uncreated_pack_checkout(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.release_uncreated_pack_checkout(uuid, uuid, uuid, text) to service_role;

create or replace function public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount int,
  p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if exists (select 1 from public.rejected_pack_checkouts where payment_intent=p_intent) then
    return jsonb_build_object('ok',false,'reason','This payment was already refused.');
  end if;
  if pp.status in ('paid', 'refunded') then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already', true); end if;
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id) values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  if pp.checkout_reconciled_at is not null then
    -- A late payment after release belongs in the webhook's rejected-payment refund path.
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id)
      values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack checkout was released.');
  end if;
  owned := public.pack_owned(pp.user_id, pp.bootcamp);
  if owned is not null then
    update public.pack_purchases set status = 'cancelled', hold_expires_at = null where id = pp.id and status = 'pending';
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id) values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', owned);
  end if;
  if pp.status = 'cancelled' then
    -- The hold ran out (its credit went back) before the payment arrived. They paid: honour it.
    update public.pack_purchases set status = 'pending' where id = pp.id;
  end if;
  perform public.pack_true_up(pp.id, p_amount);
  update public.pack_purchases set amount_cents = coalesce(p_amount, 0), payment_intent = p_intent,
    stripe_session_id = coalesce(p_session, stripe_session_id) where id = pp.id;
  perform public.pack_paid(pp.id);
  if coalesce(p_amount, 0) > 0 then
    insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url)
      values (pp.user_id, 'pack', public.pack_label(pp.sessions, pp.bootcamp), p_amount, p_intent, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;
