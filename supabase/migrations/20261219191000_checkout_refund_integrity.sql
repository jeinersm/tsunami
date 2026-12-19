-- Reserve annual and subscription Checkouts under the same per-member lock.
create or replace function public.reserve_recurring_checkout(
  p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare checkout public.recurring_checkouts; terms jsonb;
begin
  perform public.lock_recurring_checkout(p_user);
  select * into checkout from public.recurring_checkouts where user_id = p_user;
  if found and checkout.id is distinct from p_replace then
    return to_jsonb(checkout) || jsonb_build_object('current',
      checkout.plan_id = p_plan and checkout.terms is not distinct from p_terms);
  end if;
  terms := public.membership_purchase_terms(p_user, p_plan);
  if terms ->> 'problem' is not null then return terms; end if;
  if not exists (select 1 from public.plans where id = p_plan and billing in ('subscription', 'once')) then
    return jsonb_build_object('problem', 'That membership plan is not available.');
  end if;
  if terms is distinct from p_terms then
    return jsonb_build_object('problem', 'Your membership price or start date changed. Try checkout again.');
  end if;
  delete from public.recurring_checkouts where user_id = p_user;
  insert into public.recurring_checkouts (user_id, plan_id, terms, params)
    values (p_user, p_plan, p_terms, p_params) returning * into checkout;
  return to_jsonb(checkout) || '{"current": true}';
end;
$$;

alter table public.membership_checkout_attempts add column attempt_id uuid,
  add column refund_id text, add column refund_state text, add column subscription_id text, add column rejected boolean not null default false;
create unique index membership_checkout_attempts_attempt_idx on public.membership_checkout_attempts(attempt_id)
  where attempt_id is not null;

create function public.checkout_attempt_current(p_user uuid, p_attempt uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.recurring_checkouts where user_id = p_user and id = p_attempt);
$$;
revoke all on function public.checkout_attempt_current(uuid,uuid) from public, anon, authenticated;
grant execute on function public.checkout_attempt_current(uuid,uuid) to service_role;

create or replace function public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.recurring_checkouts set stripe_session_id = p_session
    where user_id = p_user and id = p_attempt and stripe_session_id is null;
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
    select p_session, rc.user_id, (select p.id from public.plans p where p.id = rc.plan_id for key share), rc.id, 'processing'
    from public.recurring_checkouts rc
    where rc.user_id = p_user and rc.id = p_attempt and rc.stripe_session_id = p_session
    on conflict (session_id) do update set attempt_id = excluded.attempt_id;
end;
$$;

-- Saving a retry must not reset a terminal result.
create or replace function public.save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text)
returns void language sql security definer set search_path = public as $$
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, status)
    values (p_session, p_user, (select p.id from public.plans p where p.id = p_plan for key share), 'processing')
    on conflict (session_id) do nothing;
$$;

create or replace function public.finish_membership_checkout_attempt(p_session text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('confirmed', 'refunded', 'failed') then raise exception 'Unknown membership Checkout status.'; end if;
  update public.membership_checkout_attempts set status = p_status, updated_at = now()
    where session_id = p_session and (status = 'processing' or (status = 'failed' and p_status = 'confirmed'));
end;
$$;

-- A refund event can arrive before the Checkout worker stores its refund ID.
create table public.checkout_refund_states (
  refund_id text primary key,
  state text not null
);
alter table public.checkout_refund_states enable row level security;
revoke all on public.checkout_refund_states from public, anon, authenticated;

create function public.merge_checkout_refund_state(p_refund text, p_state text) returns text
language sql set search_path = '' as $$
  insert into public.checkout_refund_states as existing(refund_id,state) values (p_refund,p_state)
  on conflict (refund_id) do update set state=case
    when existing.state in ('failed','canceled') then existing.state
    when excluded.state in ('failed','canceled','succeeded') then excluded.state
    else existing.state end
  returning state;
$$;
revoke all on function public.merge_checkout_refund_state(text,text) from public, anon, authenticated;

create function public.record_membership_checkout_refund(p_session text, p_refund text, p_state text) returns void
language plpgsql security definer set search_path = '' as $$
declare state text := public.merge_checkout_refund_state(p_refund,p_state);
begin
  update public.membership_checkout_attempts
    set status = case when state='succeeded' then 'refunded' when state in ('failed','canceled') then 'failed' else 'processing' end,
      refund_id=p_refund, refund_state=state, updated_at=now()
    where session_id=p_session and status <> 'confirmed';
end;
$$;
revoke all on function public.record_membership_checkout_refund(text,text,text) from public, anon, authenticated;
grant execute on function public.record_membership_checkout_refund(text,text,text) to service_role;

-- A refused annual payment must remain refused on every webhook retry, even if eligibility later changes.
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
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session) where stripe_id = p_intent;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.membership_checkout_attempts where session_id = p_session and rejected) then
    return jsonb_build_object('ok', false, 'reason', 'already_refused');
  end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan');
  end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
                                  cancel_at_period_end, source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
  on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
    current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
    reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url,
                               payment_intent, checkout_session_id)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent, p_session)
  on conflict (stripe_id) do update set checkout_session_id = coalesce(public.payments.checkout_session_id, excluded.checkout_session_id);
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

create or replace function public.finish_recurring_checkout(p_user uuid, p_attempt uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.membership_checkout_attempts set status = 'failed', updated_at = now()
    where user_id = p_user and attempt_id = p_attempt and status = 'processing' and refund_id is null;
  delete from public.recurring_checkouts where user_id = p_user and id = p_attempt;
end;
$$;

create function public.link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.recurring_checkouts where user_id = p_user and id = p_attempt) then
    update public.memberships set checkout_attempt_id = p_attempt::text
      where user_id = p_user and stripe_subscription_id = p_sub and status in ('active', 'trialing');
    if not found then return; end if;
    insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
      select stripe_session_id, user_id, plan_id, id, 'confirmed' from public.recurring_checkouts
      where user_id = p_user and id = p_attempt and stripe_session_id is not null
      on conflict (session_id) do update set attempt_id = excluded.attempt_id;
    update public.membership_checkout_attempts set status = 'confirmed', subscription_id = p_sub, updated_at = now()
      where user_id = p_user and attempt_id = p_attempt;
  end if;
end;
$$;
revoke all on function public.link_subscription_checkout(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.link_subscription_checkout(uuid,uuid,text) to service_role;

create table public.signup_checkout_attempts (
  session_id text primary key,
  signup_id uuid not null references public.signups(id) on delete cascade
);
revoke all on public.signup_checkout_attempts from public, anon, authenticated;
create function public.save_signup_checkout(p_signup uuid, p_session text, p_intent text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.signup_checkout_attempts(session_id, signup_id)
    select p_session, id from public.signups where id = p_signup
    on conflict (session_id) do nothing;
  if p_intent is not null then
    update public.payments set checkout_session_id = p_session
      where signup_id = p_signup and stripe_id = p_intent;
  end if;
end;
$$;
revoke all on function public.save_signup_checkout(uuid,text,text) from public, anon, authenticated;
grant execute on function public.save_signup_checkout(uuid,text,text) to service_role;

create table public.rejected_pack_checkouts (
  payment_intent text primary key,
  purchase_id uuid not null references public.pack_purchases(id) on delete cascade,
  session_id text unique,
  refund_id text,
  refund_state text
);
alter table public.rejected_pack_checkouts enable row level security;
revoke all on public.rejected_pack_checkouts from public, anon, authenticated;
create function public.record_rejected_pack_checkout(p_purchase uuid, p_intent text, p_refund text, p_state text default 'succeeded')
returns void language plpgsql security definer set search_path = '' as $$
declare state text := public.merge_checkout_refund_state(p_refund,p_state);
begin
  update public.rejected_pack_checkouts set refund_id=p_refund, refund_state=state
    where purchase_id=p_purchase and payment_intent=p_intent;
end;
$$;
revoke all on function public.record_rejected_pack_checkout(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.record_rejected_pack_checkout(uuid,text,text,text) to service_role;

alter table public.payments add column checkout_subscription_id text;
create function public.link_checkout_invoice(p_invoice text, p_subscription text) returns void
language sql security definer set search_path = '' as $$
  update public.payments set checkout_subscription_id=p_subscription
    where stripe_id=p_invoice and kind='membership';
$$;
create function public.update_checkout_refund_state(p_refund text, p_state text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_state not in ('succeeded','failed','canceled') then return; end if;
  p_state := public.merge_checkout_refund_state(p_refund,p_state);
  update public.membership_checkout_attempts set refund_state=p_state,
    status=case when p_state='succeeded' then 'refunded' else 'failed' end, updated_at=now()
    where refund_id=p_refund and coalesce(refund_state,'') not in ('failed','canceled');
  update public.rejected_pack_checkouts set refund_state=p_state
    where refund_id=p_refund and coalesce(refund_state,'') not in ('failed','canceled');
end;
$$;
revoke all on function public.link_checkout_invoice(text,text), public.update_checkout_refund_state(text,text) from public, anon, authenticated;
grant execute on function public.link_checkout_invoice(text,text), public.update_checkout_refund_state(text,text) to service_role;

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

create or replace function public.checkout_status(p_kind text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); s public.signups; pp public.pack_purchases; pay public.payments;
  attempt public.recurring_checkouts; a public.membership_checkout_attempts;
  m public.memberships; rejected public.rejected_pack_checkouts; refunded_cents int;
begin
  if uid is null then return jsonb_build_object('status', 'signed_out'); end if;
  if p_ref is null or char_length(p_ref) > 256 then return jsonb_build_object('status', 'unknown'); end if;
  if p_kind = 'practice' then
    select s0.* into s from public.signups s0
      left join public.signup_checkout_attempts ca on ca.signup_id = s0.id and ca.session_id = p_ref
      where s0.user_id = uid and (s0.id::text = p_ref or s0.stripe_session_id = p_ref or ca.session_id is not null) limit 1;
    if s.id is null then return jsonb_build_object('status', 'unknown'); end if;
    if s.id::text <> p_ref then
      select * into pay from public.payments where signup_id = s.id and checkout_session_id = p_ref and kind = 'drop_in'
        order by created_at desc limit 1;
      if pay.id is null then return jsonb_build_object('status', 'processing'); end if;
      refunded_cents := greatest(public.refunded_so_far(pay.stripe_id), 0);
      if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
        'full', refunded_cents >= pay.amount_cents); end if;
      if s.status = 'confirmed' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
      end if;
      if s.status = 'cancelled' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'failed');
      end if;
      if exists (select 1 from public.refund_failures where payment_id = pay.id or payment_intent = pay.stripe_id) then
        return jsonb_build_object('status', 'failed');
      end if;
      return jsonb_build_object('status', 'processing');
    end if;
    if s.status = 'confirmed' and s.owed_since is null
        and (s.added_by is null or s.stripe_payment_intent is not null) then
      return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
    end if;
    select greatest(-coalesce(sum(p.amount_cents), 0), 0) into refunded_cents from public.payments p
      where p.signup_id = s.id and p.kind = 'refund'
        and (s.stripe_payment_intent is null or p.refund_for = s.stripe_payment_intent);
    if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
      'full', refunded_cents >= s.amount_cents); end if;
    if s.status = 'cancelled' then return jsonb_build_object('status', 'failed'); end if;
    return jsonb_build_object('status', 'processing');
  elsif p_kind = 'pack' then
    select r.* into rejected from public.rejected_pack_checkouts r join public.pack_purchases p on p.id=r.purchase_id
      where p.user_id=uid and r.session_id=p_ref;
    if found then
      if rejected.refund_state in ('failed','canceled') or exists
        (select 1 from public.refund_failures where refund_id=rejected.refund_id)
      then return jsonb_build_object('status','failed'); end if;
      return jsonb_build_object('status',case when rejected.refund_state='succeeded' then 'refunded' else 'processing' end);
    end if;
    select * into pp from public.pack_purchases where user_id=uid and (stripe_session_id=p_ref or id::text=p_ref);
    if pp.id is null then return jsonb_build_object('status','unknown'); end if;
    -- A legacy purchase-only link cannot identify which session paid or was refunded.
    if pp.id::text=p_ref then return jsonb_build_object('status','unknown'); end if;
    if pp.status='paid' then return jsonb_build_object('status','confirmed'); end if;
    if pp.status='refunded' then return jsonb_build_object('status','refunded'); end if;
    return jsonb_build_object('status','processing');
  elsif p_kind = 'membership' then
    select * into a from public.membership_checkout_attempts where user_id = uid
      and (session_id = p_ref or attempt_id::text = p_ref) limit 1;
    select * into pay from public.payments where kind = 'membership' and user_id = uid
      and (checkout_session_id = coalesce(a.session_id, p_ref) or checkout_subscription_id = a.subscription_id) order by created_at limit 1;
    if pay.id is not null then
      refunded_cents := public.refunded_so_far(pay.stripe_id);
      if refunded_cents > 0 then return jsonb_build_object('status',case when refunded_cents>=pay.amount_cents then 'refunded' else 'partially_refunded' end); end if;
      return jsonb_build_object('status', 'confirmed');
    end if;
    if a.session_id is not null then
      if a.refund_id is not null and exists (select 1 from public.refund_failures where refund_id = a.refund_id) then
        return jsonb_build_object('status', 'failed');
      end if;
      return jsonb_build_object('status', a.status);
    end if;
    select * into attempt from public.recurring_checkouts where id::text = p_ref and user_id = uid;
    if attempt.id is not null then
      select * into a from public.membership_checkout_attempts where session_id = attempt.stripe_session_id and user_id = uid;
      return jsonb_build_object('status', coalesce(a.status, 'processing'));
    end if;
    select * into m from public.memberships where user_id = uid and checkout_attempt_id = p_ref;
    if m.user_id is not null and m.status in ('active', 'trialing') then return jsonb_build_object('status', 'confirmed'); end if;
  end if;
  return jsonb_build_object('status', 'unknown');
end;
$$;

-- Freeze Stripe's request while creation is uncertain. Once the session ID is known,
-- only keep the references needed to retrieve it. A new attempt must replace the
-- same expired session or the same reservation Stripe definitively did not create.
create table public.booking_checkout_reservations (
  kind text not null check (kind in ('practice','pack')),
  booking_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  params jsonb,
  stripe_customer_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  session_id text,
  primary key (kind,booking_id)
);
create index booking_checkout_reservations_user_idx on public.booking_checkout_reservations(user_id);
alter table public.booking_checkout_reservations enable row level security;
revoke all on public.booking_checkout_reservations from public, anon, authenticated;

create function public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text default null,
  p_uncreated uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.booking_checkout_reservations; owner_id uuid;
begin
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id=p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id=p_booking;
  end if;
  -- Serialize against the closed_at update and its cleanup trigger.
  perform 1 from public.profiles where id=owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem','This booking is no longer available.'); end if;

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

create function public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where closed_at is null and id=(
    select user_id from public.booking_checkout_reservations where kind=p_kind and booking_id=p_booking
  ) for share;
  if not found then return false; end if;
  update public.booking_checkout_reservations set session_id=p_session, params=null
    where kind=p_kind and booking_id=p_booking and id=p_reservation
      and (session_id is null or session_id=p_session);
  if not found then return false; end if;
  if p_kind='practice' then
    perform public.save_signup_checkout(p_booking,p_session);
    update public.signups set stripe_session_id=p_session
      where id=p_booking and status in ('pending','confirmed')
        and stripe_payment_intent is null;
  else
    perform public.pack_checkout_opened(p_booking,p_session);
  end if;
  return true;
end;
$$;
revoke all on function public.reserve_booking_checkout(text,uuid,jsonb,text,uuid), public.save_booking_checkout(text,uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.reserve_booking_checkout(text,uuid,jsonb,text,uuid), public.save_booking_checkout(text,uuid,uuid,text)
  to service_role;

create function public.forget_closed_booking_checkouts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.booking_checkout_reservations where user_id=new.id;
  return new;
end;
$$;
create trigger profiles_closed_booking_checkouts before update of closed_at on public.profiles
for each row when (old.closed_at is null and new.closed_at is not null)
execute function public.forget_closed_booking_checkouts();

create function public.prune_booking_checkout_requests() returns void
language sql security definer set search_path = '' as $$
  update public.booking_checkout_reservations set params=null
    where params is not null and created_at <= clock_timestamp() - interval '24 hours';
$$;
revoke all on function public.forget_closed_booking_checkouts(), public.prune_booking_checkout_requests()
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('booking-checkout-retention','17 * * * *','select public.prune_booking_checkout_requests()');
  end if;
end;
$$;
