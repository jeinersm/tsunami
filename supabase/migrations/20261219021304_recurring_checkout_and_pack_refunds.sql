-- One recurring Checkout per player, and pack refunds that keep their quote until Stripe is done.
--
-- 1. Recurring Checkouts. Two taps, two tabs or a retry after a lost reply could open two Checkouts for a membership that
--    renews, and paying both meant two subscriptions. create-checkout now reserves the player's one attempt here first,
--    and closes its Checkout before opening one for another plan or price.
--    If two subscriptions turn up anyway, apply_subscription keeps the one already in use.
-- 2. Pack refunds. The plan only fixed the card amount, for an hour. A booking or a cancellation while Stripe worked could
--    change how many sessions came off, and a retry after the hour could refund the card twice. The plan now reserves
--    the sessions and both amounts until the refund is recorded, or Stripe says it failed.

-- Reserve one recurring Checkout per player. The frozen Stripe request lets a second tap or a retry after a
-- dropped response use the same idempotency key and request, even from another page. terms are what they were offered.
create table public.recurring_checkouts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  plan_id uuid not null,
  terms jsonb not null,
  params jsonb not null,
  created_at bigint not null default floor(extract(epoch from now()))::bigint,
  expires_at bigint not null default (floor(extract(epoch from now()))::bigint + 7200),
  stripe_session_id text
);
alter table public.recurring_checkouts enable row level security;
revoke all on public.recurring_checkouts from public, anon, authenticated;

create function public.lock_recurring_checkout(p_user uuid) returns void
language sql volatile set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('recurring_checkout:' || p_user::text, 0));
$$;

-- The player's attempt: the one they have, or a new one in place of p_replace. current is false when theirs is for another
-- plan, price, discount or start date than they chose now, so its Checkout must be closed in Stripe and then replaced.
create function public.reserve_recurring_checkout(
  p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
  if not exists (select 1 from public.plans where id = p_plan and billing = 'subscription') then
    return jsonb_build_object('problem', 'That recurring plan is not available.');
  end if;
  if terms is distinct from p_terms then
    return jsonb_build_object('problem', 'Your membership price or start date changed. Try checkout again.');
  end if;

  delete from public.recurring_checkouts where user_id = p_user;
  insert into public.recurring_checkouts (user_id, plan_id, terms, params) values (p_user, p_plan, p_terms, p_params)
    returning * into checkout;
  return to_jsonb(checkout) || '{"current": true}';
end;
$$;

create function public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) returns void
language sql security definer set search_path = '' as $$
  update public.recurring_checkouts set stripe_session_id = p_session
    where user_id = p_user and id = p_attempt and stripe_session_id is null;
$$;

-- A subscription webhook releases only its own attempt, after the DB has recorded the subscription.
create function public.finish_recurring_checkout(p_user uuid, p_attempt uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.recurring_checkouts where user_id = p_user and id = p_attempt;
$$;

revoke execute on function public.lock_recurring_checkout(uuid),
  public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid),
  public.save_recurring_checkout(uuid, uuid, text),
  public.finish_recurring_checkout(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid),
  public.save_recurring_checkout(uuid, uuid, text), public.finish_recurring_checkout(uuid, uuid) to service_role;

-- Closing an account (015) forgets the Stripe customer, which the saved request names.
create function public.forget_closed_recurring_checkout() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.recurring_checkouts where user_id = new.id;
  return new;
end;
$$;
create trigger profiles_closed_recurring_checkout before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_recurring_checkout();
revoke execute on function public.forget_closed_recurring_checkout() from public, anon, authenticated;

-- As in 028_member_lock.sql, plus the second lock and the rule that keeps the subscription already in use.
create or replace function public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamptz, p_cancel_at_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  perform public.lock_member(uid);   -- 028: one membership change per member at a time. First, before any other lock.
  perform public.lock_recurring_checkout(uid);   -- a Checkout being reserved waits, then sees this subscription
  if p_status in ('canceled', 'unpaid', 'incomplete_expired') then
    update public.payment_failures set status = 'gave_up', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
    where stripe_subscription_id = p_sub and status = 'retrying';
  end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  -- Keep the subscription this player is already using if an old Checkout completes after deployment.
  -- A planned switch is still valid once the existing subscription is set to end.
  if found and cur.stripe_subscription_id is not null and cur.stripe_subscription_id <> p_sub
     and cur.status in ('active', 'trialing', 'past_due', 'incomplete', 'unpaid') and not cur.cancel_at_period_end then
    return jsonb_build_object('ok', false, 'reason',
      case when p_status in ('active', 'trialing', 'incomplete') then 'other_recurring_subscription' else 'superseded' end);
  end if;
  if found and cur.stripe_subscription_id is distinct from p_sub and public.member_covers(uid, now()) then
    -- A different, still-covering membership: news about this subscription must not end it early...
    if p_status not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- ...nor replace one that runs longer with an old subscription that is ending.
    if coalesce(p_cancel_at_end, false) and cur.current_period_end is not null and p_period_end is not null
       and p_period_end <= cur.current_period_end then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, note, teamup_customer, reminded_at, past_due_since, updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false),
            'stripe', '', null, null, case when p_status = 'past_due' then now() end, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, source = 'stripe', note = '', teamup_customer = null,
      reminded_at = case when public.memberships.stripe_subscription_id is distinct from excluded.stripe_subscription_id
                         then null else public.memberships.reminded_at end,
      -- Keep the first time it fell behind while it stays past due (Stripe sends several updates while retrying).
      past_due_since = case when excluded.status <> 'past_due' then null
                            when public.memberships.status = 'past_due'
                                 and public.memberships.stripe_subscription_id = excluded.stripe_subscription_id
                              then coalesce(public.memberships.past_due_since, now())
                            else now() end,
      updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;

-- A refunded pack is terminal. The original payment event is still an acknowledged duplicate.
create or replace function public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount int,
  p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status in ('paid', 'refunded') then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already', true); end if;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  owned := public.pack_owned(pp.user_id, pp.bootcamp);
  if owned is not null then
    update public.pack_purchases set status = 'cancelled', hold_expires_at = null where id = pp.id and status = 'pending';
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

-- Reserve the exact pro-rata quote while Stripe processes the refund. A cancellation can free an extra
-- session during the refund, but cannot change the card refund or the number of sessions reserved.
alter table public.pack_purchases
  add column refund_plan_sessions int check (refund_plan_sessions > 0),
  add column refund_plan_credit_cents int check (refund_plan_credit_cents >= 0);

create or replace function public.credit_for(p_user uuid, p_kind text, p_start timestamptz) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.credits c
  where c.user_id = p_user and p_kind = any (c.kinds)
    and (c.expires_on is null or c.expires_on >= (p_start at time zone 'America/Los_Angeles')::date)
    and public.credits_left(c.id) > 0
    and not exists (select 1 from public.pack_purchases p
                    where p.credit_id = c.id and p.status = 'paid' and p.refund_planned_at is not null)
  order by c.expires_on nulls last, c.created_at, c.id
  limit 1;
$$;

-- A booking can already have selected its price before the refund transaction takes the credit lock.
-- Recheck on the write after taking the same lock. Existing bookings can still move or be cancelled.
create function public.guard_pack_credit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.credit_id is null or new.status not in ('pending', 'confirmed') then return new; end if;
  if tg_op = 'UPDATE' and old.credit_id = new.credit_id and old.status in ('pending', 'confirmed') then
    return new;
  end if;

  perform 1 from public.credits where id = new.credit_id and source = 'pack' for no key update;
  if found and (
    exists (select 1 from public.pack_purchases
            where credit_id = new.credit_id and status = 'paid' and refund_planned_at is not null)
    or coalesce(public.credits_left(new.credit_id), 0) <= 0
  ) then
    raise exception 'These bootcamp credits are no longer available. Please try booking again.';
  end if;
  return new;
end;
$$;
create trigger signups_guard_pack_credit before insert or update of credit_id, status on public.signups
  for each row execute function public.guard_pack_credit();
revoke execute on function public.guard_pack_credit() from public, anon, authenticated;

create or replace function public.coach_revoke_credits(p_credit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.credits; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from public.credits where id = p_credit for update;
  if not found then raise exception 'No such credits.'; end if;
  if c.source = 'pack' then raise exception 'Use the pack refund to take back these credits.'; end if;
  used := c.granted - public.credits_left(c.id);
  if used <= 0 and not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  elsif used <= 0 then
    raise exception 'These credits have history; they cannot be removed, only used up.';
  else
    update public.credits set granted = used, note = note || case when note = '' then '' else ' ' end || '(rest taken back)'
    where id = c.id;
  end if;
end;
$$;

create or replace function public.pack_refund_quote(p_purchase uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pp public.pack_purchases; unused int := 0; card int := 0; problem text;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found then return jsonb_build_object('problem', 'No such pack.'); end if;
  if pp.credit_id is not null then unused := greatest(least(public.credits_left(pp.credit_id), pp.sessions), 0); end if;
  problem := case when pp.status = 'refunded' then 'This pack was already refunded.'
                  when pp.status <> 'paid' then 'This pack was never paid for.'
                  when unused = 0 then 'Every session of this pack is used or booked, so there is nothing to refund.' end;
  if pp.status = 'paid' and pp.refund_planned_at is not null and pp.refund_plan_sessions is null then
    problem := 'An older card refund is unresolved. Match it with Stripe before refunding again.';
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then
    unused := pp.refund_plan_sessions;
    problem := null;
  end if;
  if pp.payment_intent is not null and pp.amount_cents > 0 then
    card := least(round(pp.amount_cents * unused::numeric / pp.sessions)::int,
                  greatest(pp.amount_cents - public.refunded_so_far(pp.payment_intent), 0));
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then card := pp.refund_plan_cents; end if;
  return jsonb_build_object('purchase_id', pp.id, 'user_id', pp.user_id, 'name', public.person_name(pp.user_id),
    'label', public.pack_label(pp.sessions, pp.bootcamp), 'sessions', pp.sessions, 'unused', unused,
    'card_cents', card, 'pending', pp.status = 'paid' and pp.refund_plan_sessions is not null,
    'credit_cents', case when pp.status = 'paid' then coalesce(pp.refund_plan_credit_cents,
      round(pp.credit_cents * unused::numeric / pp.sessions)::int) else 0 end,
    'paid_cents', pp.amount_cents, 'paid_credit_cents', pp.credit_cents, 'payment_intent', pp.payment_intent,
    'payment_id', (select id from public.payments where kind = 'pack' and stripe_id = pp.payment_intent), 'problem', problem);
end;
$$;

create or replace function public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card int, p_refund text,
  p_card_as_credit int, p_credit int, p_unused int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases; c public.credits; left_after int; how text;
begin
  q := public.pack_refund_quote(p_purchase);
  select * into pp from public.pack_purchases where id = p_purchase;
  select * into c from public.credits where id = pp.credit_id for update;
  left_after := c.granted - p_unused;
  if left_after > 0 then
    update public.credits set granted = left_after, note = note || ' (' || p_unused || ' refunded)' where id = c.id;
  elsif not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  else   -- only bookings cancelled in time used it: keep the history, nothing left to use
    update public.credits set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1, note = note || ' (refunded)'
    where id = c.id;
  end if;
  if p_card_as_credit > 0 then
    insert into public.account_credit (user_id, cents, reason, note, payment_id, created_by)
      values (pp.user_id, p_card_as_credit, 'refund', 'Refund: ' || (q ->> 'label') || ', ' || p_unused || ' unused sessions',
              (q ->> 'payment_id')::uuid, p_actor);
  end if;
  if p_credit - coalesce(p_card_as_credit, 0) > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note, created_by)
      values (pp.user_id, p_credit - coalesce(p_card_as_credit, 0), 'returned', pp.id,
              'Refund: ' || (q ->> 'label') || ', ' || p_unused || ' unused sessions', p_actor);
  end if;
  update public.pack_purchases set status = 'refunded', refunded_at = now(), refund_cents = coalesce(p_card, 0),
    refund_credit_cents = coalesce(p_credit, 0), refunded_sessions = p_unused, stripe_refund_id = p_refund
  where id = pp.id;
  how := concat_ws(' and ', case when p_card > 0 then public.fmt_money(p_card) || ' to the card' end,
                   case when p_credit > 0 then public.fmt_money(p_credit) || ' as account credit' end);
  perform public.log_action(p_actor, 'pack_refund', pp.user_id, null,
    'Refunded ' || coalesce(nullif(how, ''), 'nothing') || ' for ' || p_unused || ' unused sessions of ' || (q ->> 'name') || '''s '
      || (q ->> 'label'),
    jsonb_build_object('purchase_id', pp.id, 'card_cents', p_card, 'credit_cents', p_credit, 'sessions', p_unused, 'refund', p_refund));
  return jsonb_build_object('already', false, 'card_cents', coalesce(p_card, 0), 'credit_cents', coalesce(p_credit, 0),
                            'sessions', p_unused);
end;
$$;

create or replace function public.pack_refund_plan(p_purchase uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Admins only.'; end if;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  perform 1 from public.credits where id = pp.credit_id for no key update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if pp.refund_planned_at is null then
    update public.pack_purchases set refund_plan_cents = (q ->> 'card_cents')::int,
      refund_plan_sessions = (q ->> 'unused')::int, refund_plan_credit_cents = (q ->> 'credit_cents')::int,
      refund_planned_at = clock_timestamp()
    where id = pp.id returning * into pp;
  end if;
  return q || jsonb_build_object('card_cents', pp.refund_plan_cents,
    'idempotency_key', 'pack-refund-' || pp.id || '-' || (extract(epoch from pp.refund_planned_at) * 1000000)::bigint);
end;
$$;

create or replace function public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);       -- the same order as buying: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'refunded' then
    return jsonb_build_object('already', true, 'card_cents', pp.refund_cents, 'credit_cents', pp.refund_credit_cents,
                              'sessions', pp.refunded_sessions);
  end if;
  if pp.refund_plan_sessions is null or p_card is distinct from pp.refund_plan_cents
     or (p_card > 0 and p_refund is null) then
    raise exception 'The card refund does not match the reserved pack refund.';
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if p_refund is not null and coalesce(p_card, 0) > 0 then
    perform public.record_payment_refund((q ->> 'payment_id')::uuid, p_refund, p_card);
  end if;
  return public.pack_refund_finish(p_purchase, p_actor, coalesce(p_card, 0), p_refund, 0, pp.refund_plan_credit_cents, pp.refund_plan_sessions);
end;
$$;

create or replace function public.coach_refund_pack_as_credit(p_purchase uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'paid' and pp.refund_planned_at is not null then
    raise exception 'A card refund is already in progress. Retry that refund.';
  end if;
  perform 1 from public.credits where id = pp.credit_id for no key update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  return public.pack_refund_finish(p_purchase, auth.uid(), 0, null, (q ->> 'card_cents')::int,
                                   (q ->> 'card_cents')::int + (q ->> 'credit_cents')::int, (q ->> 'unused')::int);
end;
$$;

revoke execute on function public.pack_refund_finish(uuid, uuid, int, text, int, int, int)
  from public, anon, authenticated;
drop function public.pack_refund_finish(uuid, uuid, int, text, int, int);

-- refund-payment, once Stripe confirms that the reserved refund failed, was cancelled or was refused: let the sessions go
-- so the admin can start again. p_key is the plan's idempotency_key, so a delayed reply cannot release a newer refund. Stripe's notice about a
-- refund arrives while it is still pending, so the ledger may already count p_refund as money given back; it was not.
create function public.release_failed_pack_refund(p_purchase uuid, p_key text, p_refund text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare intent text;
begin
  update public.pack_purchases set refund_planned_at = null, refund_plan_cents = null,
      refund_plan_sessions = null, refund_plan_credit_cents = null
    where id = p_purchase and status = 'paid' and refund_plan_sessions is not null
      and p_key = 'pack-refund-' || id || '-' || (extract(epoch from refund_planned_at) * 1000000)::bigint
    returning payment_intent into intent;
  if found and p_refund is not null then
    delete from public.payments where kind = 'refund' and stripe_id = p_refund and refund_for = intent;
  end if;
end;
$$;
revoke execute on function public.release_failed_pack_refund(uuid, text, text) from public, anon, authenticated;
grant execute on function public.release_failed_pack_refund(uuid, text, text) to service_role;
