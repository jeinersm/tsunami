-- SF Tsunami practice signup: payment fixes and additions on top of 001_schema.sql.
-- Safe to run on a database that already has 001 applied.
--
-- Fixes (each one is covered by tests/db_test.sql):
--   1. A payment that arrives after the hold expired, but before the 5-minute cron released it, no longer
--      confirms a spot someone else has since taken. It is refused, so the webhook refunds it.
--   2. A retried or duplicated webhook for a payment we already processed changes nothing, even if the
--      player has since cancelled and been refunded.
--   3. A second payment for a spot that is already confirmed (two Checkout tabs, or the player bought a
--      membership meanwhile) is refused and refunded instead of being kept.
-- Additions:
--   - payments for refused checkouts are recorded, so a player's history shows the charge and the refund.
--   - record_refund_for_intent(): records any Stripe refund by payment intent (webhook and dashboard refunds).
--   - cancel_practice_db(): a coach cancels a practice; every signup is cancelled and the refunds owed are returned.
--   - membership_activated(): a new member's held (unpaid) spots are covered by the membership.
--   - signups.promoted_at: set when the waitlist promotes someone, so the app can say "a spot opened".
--   - practices.opens_at / cancel_by fill in from settings when left out.
--   - venues: the coach's list of pools for the practice form.
--   - plans.practices_per_month defaults to 8.

-- ---------------------------------------------------------------------------
-- Schema additions
-- ---------------------------------------------------------------------------

-- Memberships cover 8 practices per calendar month (James, Dec 2026; HANDOFF said 10).
alter table public.plans alter column practices_per_month set default 8;

alter table public.signups add column if not exists promoted_at timestamptz;

create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  sort int not null default 0
);
alter table public.venues enable row level security;
drop policy if exists venues_read on public.venues;
create policy venues_read on public.venues for select to authenticated using (true);
drop policy if exists venues_write on public.venues;
create policy venues_write on public.venues for all to authenticated using (public.is_coach()) with check (public.is_coach());
grant select, insert, update, delete on public.venues to authenticated;

-- Signup window and free-cancellation cutoff come from settings unless the coach sets them.
create or replace function public.practice_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.settings;
begin
  select * into st from public.settings;
  if new.opens_at is null then new.opens_at := new.starts_at - make_interval(hours => st.opens_hours); end if;
  if new.cancel_by is null then new.cancel_by := new.starts_at - make_interval(hours => st.cancel_hours); end if;
  return new;
end;
$$;
drop trigger if exists practices_defaults on public.practices;
create trigger practices_defaults before insert or update on public.practices
  for each row execute function public.practice_defaults();

-- ---------------------------------------------------------------------------
-- Waitlist promotion: same rules as 001, and records when the spot opened.
-- ---------------------------------------------------------------------------

create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; r text; cap int; w public.signups; price jsonb; promo int;
begin
  select * into pr from public.practices where id = p_practice;
  if not found or pr.cancelled or pr.ends_at <= now() then return; end if;
  select promo_hold_minutes into promo from public.settings;
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist'
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'stripe' then
        update public.signups set status = 'pending', amount_cents = (price ->> 'amount')::int, promoted_at = now(),
          hold_expires_at = now() + make_interval(mins => promo) where id = w.id;
      else
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
          hold_expires_at = null where id = w.id;
      end if;
    end loop;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stripe payment confirmation (webhook only)
-- Returns {ok, already?, reason?}. When ok is false the webhook refunds the payment.
-- ---------------------------------------------------------------------------

create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  select * into pr from public.practices where id = s.practice_id for update;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;

  if s.status = 'confirmed' then
    reason := 'duplicate';                                   -- already paid for, covered or marked paid
  elsif pr.cancelled or pr.ends_at <= now() then
    reason := 'closed';
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- Hold expired, cancelled or waitlisted: the payment only counts if a spot is still free.
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if public.spots_taken(s.practice_id, s.role) >= cap then reason := 'full'; end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- Record a Stripe refund of a payment intent. Idempotent on the refund id.
-- Marks the signup refunded only if that payment is the one the signup is confirmed with.
create or replace function public.record_refund_for_intent(p_intent text, p_refund text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where stripe_id = p_intent and kind = 'drop_in';
  if not found then return; end if;
  update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
      refund_status = 'refunded'
    where id = pay.signup_id and stripe_payment_intent = p_intent;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund)
    on conflict (stripe_id) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Coach cancels a practice (edge function cancel-practice).
-- Cancels every active signup (members get their credit back) and returns the Stripe refunds owed.
-- ---------------------------------------------------------------------------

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
                                               'amount', amount_cents, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from public.signups
    where practice_id = p_practice and status = 'confirmed' and paid_via = 'stripe'
      and stripe_payment_intent is not null and refunded_at is null;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;

-- ---------------------------------------------------------------------------
-- A membership just became active (stripe-webhook): cover the member's unpaid holds, oldest practice
-- first, up to the monthly allowance, then fill any open spots from the waitlists.
-- ---------------------------------------------------------------------------

create or replace function public.membership_activated(p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s record; price jsonb; n int := 0; p uuid;
begin
  for s in
    select si.id, si.practice_id from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free') then
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and ends_at > now() loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (001 revoked execute on every function; new ones need explicit grants)
-- ---------------------------------------------------------------------------

revoke execute on function public.practice_defaults(), public.record_refund_for_intent(text, text, int),
  public.cancel_practice_db(uuid, uuid), public.membership_activated(uuid) from public, anon, authenticated;
grant execute on function public.record_refund_for_intent(text, text, int), public.cancel_practice_db(uuid, uuid),
  public.membership_activated(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Memberships from Stripe (stripe-webhook). The webhook passes the subscription as Stripe has it now,
-- fetched fresh, so out-of-order events cannot roll a membership back.
-- ---------------------------------------------------------------------------

create or replace function public.user_for_stripe(p_user uuid, p_customer text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select id from public.profiles where id = p_user),
                  (select id from public.profiles where stripe_customer_id = p_customer and p_customer is not null limit 1));
$$;

create or replace function public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamptz, p_cancel_at_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  -- News about an older subscription must not replace a newer one that is still running.
  if found and cur.stripe_subscription_id is distinct from p_sub
     and cur.status in ('active', 'trialing', 'past_due') and p_status not in ('active', 'trialing') then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end, updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false), now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;

create or replace function public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount int,
  p_receipt text, p_description text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_amount <= 0 then return jsonb_build_object('ok', true, 'skipped', true); end if;
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (uid, 'membership', coalesce(nullif(p_description, ''), 'Membership'), p_amount, p_invoice, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.user_for_stripe(uuid, text),
  public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean),
  public.record_membership_invoice(uuid, text, text, int, text, text) from public, anon, authenticated;
grant execute on function public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean),
  public.record_membership_invoice(uuid, text, text, int, text, text) to service_role;
