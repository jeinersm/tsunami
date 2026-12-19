-- Exact purchase state for browser return URLs. Return URLs carry only server-owned identifiers:
-- signup ids, pack purchase ids, recurring attempt ids, or Stripe Checkout session ids.
alter table public.payments add column if not exists checkout_session_id text;
alter table public.memberships add column if not exists checkout_attempt_id text;

create index if not exists payments_checkout_session_idx
  on public.payments(checkout_session_id) where checkout_session_id is not null;

create table if not exists public.membership_checkout_attempts (
  session_id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid references public.plans(id) on delete set null,
  status text not null check (status in ('processing', 'confirmed', 'refunded', 'failed')),
  updated_at timestamptz not null default now()
);
revoke all on public.membership_checkout_attempts from public, anon, authenticated;
create index if not exists membership_checkout_attempts_user_idx
  on public.membership_checkout_attempts(user_id);
create index if not exists membership_checkout_attempts_plan_idx
  on public.membership_checkout_attempts(plan_id);

create or replace function public.save_membership_checkout_attempt(
  p_user uuid, p_plan uuid, p_session text
) returns void language sql security definer set search_path = public as $$
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, status)
  values (p_session, p_user, p_plan, 'processing')
  on conflict (session_id) do update set status = 'processing', updated_at = now();
$$;

create or replace function public.finish_membership_checkout_attempt(
  p_session text, p_status text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('confirmed', 'refunded', 'failed') then
    raise exception 'Unknown membership Checkout status.';
  end if;
  update public.membership_checkout_attempts
    set status = p_status, updated_at = now()
    where session_id = p_session;
end;
$$;
revoke all on function public.save_membership_checkout_attempt(uuid,uuid,text),
  public.finish_membership_checkout_attempt(text,text) from public, anon, authenticated;
grant execute on function public.save_membership_checkout_attempt(uuid,uuid,text),
  public.finish_membership_checkout_attempt(text,text) to service_role;

-- Store the annual membership Checkout on the ledger row. It is also idempotent on the payment intent.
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
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session)
      where stripe_id = p_intent;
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

-- Keep the recurring attempt with the membership after its Stripe reservation row is deleted.
create or replace function public.finish_recurring_checkout(p_user uuid, p_attempt uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.memberships set checkout_attempt_id = p_attempt::text
    where user_id = p_user;
  delete from public.recurring_checkouts where user_id = p_user and id = p_attempt;
end;
$$;

create or replace function public.checkout_status(p_kind text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); s public.signups; pp public.pack_purchases; pay public.payments;
  attempt public.recurring_checkouts; m public.memberships; attempt_status public.membership_checkout_attempts;
  refunded_cents int;
begin
  if uid is null then return jsonb_build_object('status', 'signed_out'); end if;
  if p_ref is null or char_length(p_ref) > 256 then return jsonb_build_object('status', 'unknown'); end if;
  if p_kind = 'practice' then
    select * into s from public.signups where id::text = p_ref and user_id = uid;
    if s.id is null then return jsonb_build_object('status', 'unknown'); end if;
    if s.status = 'confirmed' then
      return jsonb_build_object('status', 'confirmed', 'owed',
        s.owed_since is not null or s.added_by is not null);
    end if;
    if exists (select 1 from public.payments p
               where p.signup_id = s.id and p.kind = 'refund'
                 and (s.stripe_payment_intent is null or p.refund_for = s.stripe_payment_intent)) then
      select coalesce(sum(abs(p.amount_cents)), 0) into refunded_cents
        from public.payments p where p.signup_id = s.id and p.kind = 'refund'
          and (s.stripe_payment_intent is null or p.refund_for = s.stripe_payment_intent);
      return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
        'full', refunded_cents >= s.amount_cents);
    end if;
    if s.status = 'cancelled' then
      return jsonb_build_object('status', 'failed');
    end if;
    return jsonb_build_object('status', 'processing');
  elsif p_kind = 'pack' then
    select * into pp from public.pack_purchases where id::text = p_ref and user_id = uid;
    if pp.id is null then return jsonb_build_object('status', 'unknown'); end if;
    if pp.status = 'paid' then return jsonb_build_object('status', 'confirmed');
    elsif pp.status = 'refunded' then return jsonb_build_object('status', 'refunded');
    elsif pp.status = 'cancelled' then
      if exists (select 1 from public.payments pay
                 where pay.kind = 'pack' and pay.stripe_id = pp.payment_intent
                   and exists (select 1 from public.payments refund
                               where refund.kind = 'refund' and refund.refund_for = pay.stripe_id)) then
        return jsonb_build_object('status', 'refunded');
      end if;
      return jsonb_build_object('status', 'failed');
    end if;
    return jsonb_build_object('status', 'processing');
  elsif p_kind = 'membership' then
    select * into pay from public.payments
      where kind = 'membership' and checkout_session_id = p_ref and user_id = uid
      order by created_at desc limit 1;
    if pay.id is not null then
      if pay.amount_cents > 0 and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
        return jsonb_build_object('status', 'refunded');
      end if;
      return jsonb_build_object('status', 'confirmed');
    end if;
    select * into attempt_status from public.membership_checkout_attempts
      where session_id = p_ref and user_id = uid;
    if attempt_status.session_id is not null then
      return jsonb_build_object('status', attempt_status.status);
    end if;
    select * into attempt from public.recurring_checkouts
      where id::text = p_ref and user_id = uid;
    if attempt.id is not null then
      if attempt.stripe_session_id is null then return jsonb_build_object('status', 'processing');
      end if;
      return jsonb_build_object('status', 'processing');
    end if;
    select * into m from public.memberships
      where user_id = uid and checkout_attempt_id = p_ref;
    if m.user_id is not null and m.status in ('active', 'trialing') then
      return jsonb_build_object('status', 'confirmed');
    end if;
    return jsonb_build_object('status', 'unknown');
  end if;
  return jsonb_build_object('status', 'unknown');
end;
$$;

revoke all on function public.checkout_status(text, text) from public, anon;
grant execute on function public.checkout_status(text, text) to authenticated;
