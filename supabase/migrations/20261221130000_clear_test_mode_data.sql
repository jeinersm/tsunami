-- Before Stripe switches to live keys: clear what test-mode Stripe left behind, and keep the people and the real records.
--
-- Testers were told their test bookings and payments are cleared before launch, while their accounts and details stay
-- (HANDOFF.md, "Left before launch"). Test-mode Stripe customers, cards, Checkouts and refunds don't exist in live mode,
-- so every reference to them goes too.
--
-- Run it in the SQL editor, once, after the last test payment and before the live keys go in:
--   select public.clear_test_mode_data();                          -- preview: what would go, what stays; changes nothing
--   select public.clear_test_mode_data('CLEAR TEST-MODE DATA');    -- clears, in one transaction
-- It refuses to run once any live-mode Checkout (cs_live_...) is recorded. Only the database owner can run it.
--
-- Cleared: every booking made in this app (TeamUp registrations carried over stay), every payment and refund entry,
-- held spots and owed sessions (they are bookings), Checkout and refund bookkeeping, coach card charges, failed renewals,
-- bootcamp packs and their sessions, discount-code uses, money checks, memberships bought here (Stripe or one-off), their
-- pauses, unsent messages about any of it, and each person's Stripe customer and saved-card flag.
-- Kept: accounts and details, practices and the schedule, plans, tiers, codes, settings, Complimentary memberships, TeamUp
-- carry-overs, TeamUp credits and staff-granted credits, staff-added or removed account credit, and the activity log.
-- Account credit used on a test booking comes back, since the 'used' entry goes. A TeamUp membership that a test purchase
-- replaced is applied again from the TeamUp records.

create or replace function public.clear_test_mode_data(p_confirm text default null) returns jsonb
language plpgsql set search_path = public, teamup as $$
declare
  phrase constant text := 'CLEAR TEST-MODE DATA';
  go constant boolean := p_confirm is not distinct from phrase;
  live text; n int; gone jsonb := '{}'; doomed uuid[]; bought uuid[]; c record; restored int := 0; reset int;
  kept jsonb; review jsonb;
begin
  if p_confirm is not null and not go then
    raise exception 'To clear, pass exactly ''%''. Pass nothing to preview.', phrase;
  end if;

  -- Worth a look in Stripe's test dashboard first. None of it moves real money, so none of it stops the clearing.
  review := jsonb_build_object(
    'pending_coach_card_charges', (select count(*) from public.coach_charge_attempts where state = 'pending'),
    'refunds_still_owed', (select count(*) from public.refunds_due()),
    'open_booking_checkouts', (select count(*) from public.booking_checkout_reservations where params is not null),
    'test_script_accounts_left_in_place', (select count(*) from auth.users
      where lower(email) ~ '^tsunami-e2e-(player|coach|leaver|staff)-[0-9a-f]{6}@example[.]com$'));

  select s into live from (
    select stripe_session_id from public.signups union all select checkout_session_id from public.payments
    union all select stripe_session_id from public.pack_purchases union all select session_id from public.membership_checkout_attempts
    union all select stripe_session_id from public.recurring_checkouts union all select session_id from public.booking_checkout_reservations
    union all select session_id from public.signup_checkout_attempts) x(s)
  where s like 'cs\_live\_%' limit 1;
  if live is not null then
    raise exception 'Live-mode Checkouts are already recorded (%). This is only for clearing test mode before going live.', live;
  end if;

  begin
    select coalesce(array_agg(id), '{}') into doomed from public.signups where not coalesce(from_teamup, false);
    select coalesce(array_agg(user_id), '{}') into bought from public.memberships where source in ('stripe', 'once');

    -- Account credit: entries tied to a test booking, payment or pack, and money refunded to credit. Staff additions
    -- and removals stay, so credit spent on a test booking comes back.
    delete from public.account_credit
    where signup_id = any (doomed) or payment_id is not null or pack_purchase_id is not null
       or (reason in ('refund', 'used', 'returned') and signup_id is null);
    get diagnostics n = row_count; gone := gone || jsonb_build_object('account_credit_entries', n);

    delete from public.coach_charge_attempts; get diagnostics n = row_count; gone := gone || jsonb_build_object('coach_card_charges', n);
    delete from public.discount_uses; get diagnostics n = row_count; gone := gone || jsonb_build_object('discount_code_uses', n);
    delete from public.discount_code_tries; get diagnostics n = row_count; gone := gone || jsonb_build_object('discount_code_tries', n);
    delete from public.refund_failures; get diagnostics n = row_count; gone := gone || jsonb_build_object('refund_failures', n);
    delete from public.payments; get diagnostics n = row_count; gone := gone || jsonb_build_object('payments_and_refunds', n);
    delete from public.checkout_refund_states; get diagnostics n = row_count; gone := gone || jsonb_build_object('checkout_refund_states', n);
    delete from public.signup_checkout_attempts; get diagnostics n = row_count; gone := gone || jsonb_build_object('booking_checkouts', n);
    delete from public.booking_checkout_reservations; get diagnostics n = row_count; gone := gone || jsonb_build_object('booking_checkout_reservations', n);
    delete from public.membership_checkout_attempts; get diagnostics n = row_count; gone := gone || jsonb_build_object('membership_checkouts', n);
    delete from public.recurring_checkouts; get diagnostics n = row_count; gone := gone || jsonb_build_object('recurring_checkouts', n);
    delete from public.payment_failures; get diagnostics n = row_count; gone := gone || jsonb_build_object('failed_renewals', n);

    delete from public.signups where id = any (doomed); get diagnostics n = row_count; gone := gone || jsonb_build_object('bookings', n);

    delete from public.rejected_pack_checkouts; get diagnostics n = row_count; gone := gone || jsonb_build_object('rejected_pack_checkouts', n);
    delete from public.pack_purchases; get diagnostics n = row_count; gone := gone || jsonb_build_object('bootcamp_packs', n);
    delete from public.credits where source = 'pack'; get diagnostics n = row_count; gone := gone || jsonb_build_object('bootcamp_pack_sessions', n);

    delete from public.membership_pauses where user_id = any (bought) or stripe_subscription_id is not null;
    get diagnostics n = row_count; gone := gone || jsonb_build_object('membership_pauses', n);
    delete from public.memberships where source in ('stripe', 'once');
    get diagnostics n = row_count; gone := gone || jsonb_build_object('memberships_bought_here', n);
    -- A purchase replaces the membership row, so a TeamUp carry-over it replaced comes back from the TeamUp records.
    for c in select id, linked_user from teamup.customers where linked_user = any (bought) order by linked_at, id loop
      perform teamup.apply(c.id, c.linked_user);
    end loop;
    select count(*) into restored from public.memberships where user_id = any (bought) and source = 'teamup';

    delete from public.email_outbox where sent_at is null and (kind <> 'membership_ending' or user_id = any (bought));
    get diagnostics n = row_count; gone := gone || jsonb_build_object('unsent_emails', n);
    delete from public.push_outbox where sent_at is null; get diagnostics n = row_count; gone := gone || jsonb_build_object('unsent_phone_alerts', n);
    delete from public.money_check_reviewed; get diagnostics n = row_count; gone := gone || jsonb_build_object('money_check_reviews', n);
    delete from public.money_checks; get diagnostics n = row_count; gone := gone || jsonb_build_object('money_checks', n);

    update public.profiles set stripe_customer_id = null, card_charge_ok_at = null
    where stripe_customer_id is not null or card_charge_ok_at is not null;
    get diagnostics reset = row_count;

    kept := jsonb_build_object(
      'accounts', (select count(*) from public.profiles),
      'teamup_bookings', (select count(*) from public.signups),
      'memberships', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from public.memberships group by 1) m), '{}'),
      'teamup_memberships_given_back', restored,
      'session_credits', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from public.credits group by 1) m), '{}'),
      'account_credit_cents', (select coalesce(sum(cents), 0) from public.account_credit));

    if not go then
      raise exception using errcode = 'TSPRV', message = 'preview';
    end if;
  exception when sqlstate 'TSPRV' then
    -- Preview: everything above is undone; the counts are what clearing would do.
    null;
  end;

  if go then
    perform public.log_action(null, 'test_data_cleared', null, null, 'Cleared test-mode bookings and payments before going live',
      jsonb_build_object('deleted', gone, 'stripe_details_cleared', reset, 'kept', kept, 'review', review));
  end if;
  return jsonb_build_object('mode', case when go then 'cleared' else 'preview' end, 'deleted', gone,
    'stripe_details_cleared', reset, 'kept', kept, 'review', review,
    'next', case when go then 'Done. Now set the live Stripe keys (HANDOFF.md).'
                 else format('Nothing changed. To clear, run: select public.clear_test_mode_data(%L);', phrase) end);
end $$;

revoke all on function public.clear_test_mode_data(text) from public, anon, authenticated, service_role;
