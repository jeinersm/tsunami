-- Clearing test mode before Stripe goes live (20261221130000): test bookings and payments go; people and real records
-- stay.
\i supabase/migrations/20261221130000_clear_test_mode_data.sql
begin;
\set CT c1ea0000-0000-0000-0000-000000000001
\set CC c1ea0000-0000-0000-0000-000000000002
\set CR c1ea0000-0000-0000-0000-000000000003
\set MONTHLY 11111111-1111-1111-1111-111111111111
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'CT', 'tess.tester@x.com', '{"full_name":"Tess Tester"}'), (:'CC', 'cody.comp@x.com', '{"full_name":"Cody Comp"}'),
  (:'CR', 'cara.carry@x.com', '{"full_name":"Cara Carry"}');
update public.profiles set stripe_customer_id = 'cus_test_tess', card_charge_ok_at = now() where id = :'CT';
-- Tess: a card booking with its payment, a booking paid with account credit, and a TeamUp registration carried over.
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_session_id,
  stripe_payment_intent) values
  ('c1ea5000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', :'CT', 'field', 'confirmed',
    'stripe', 1500, 'cs_test_tess', 'pi_test_tess'),
  ('c1ea5000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', :'CT', 'field', 'confirmed',
    'credit_account', 0, null, null);
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, from_teamup) values
  ('c1ea5000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', :'CT', 'field', 'confirmed',
    'teamup', 0, true);
insert into public.payments (id, user_id, signup_id, kind, description, amount_cents, stripe_id,
  checkout_session_id) values
  ('c1ea6000-0000-0000-0000-000000000001', :'CT', 'c1ea5000-0000-0000-0000-000000000001', 'drop_in', 'Practice', 1500,
    'pi_test_tess', 'cs_test_tess');
insert into public.account_credit (user_id, cents, reason, note, created_by) values (:'CT', 1000, 'added',
  'Staff gift', 'd0000000-0000-0000-0000-00000000000d');
insert into public.account_credit (user_id, cents, reason, signup_id) values (:'CT', -500, 'used',
  'c1ea5000-0000-0000-0000-000000000002');
insert into public.account_credit (user_id, cents, reason, payment_id) values (:'CT', 300, 'refund',
  'c1ea6000-0000-0000-0000-000000000001');
insert into public.credits (id, user_id, kinds, granted, source) values ('c1ea7000-0000-0000-0000-000000000001', :'CT',
  '{bootcamp}', 4, 'pack');
insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id,
  credit_id)
  values (:'CT', 'Winter', 4, 6500, 6500, 'paid', 'cs_test_pack', 'c1ea7000-0000-0000-0000-000000000001');
insert into public.money_checks (days, charges_checked) values (7, 3);
insert into public.money_check_reviewed (stripe_id, note) values ('ch_test_other_app', 'Not ours');
insert into public.push_outbox (user_id, kind, title) values (:'CT', 'promoted', 'A spot opened');
-- Cody: a Complimentary membership, two practices from a coach, and a reminder that his membership ends.
insert into public.memberships (user_id, plan_id, status, current_period_end, source, note)
  values (:'CC', :'MONTHLY', 'active', now() + interval '60 days', 'coach', 'Complimentary');
insert into public.credits (user_id, kinds, granted, source) values (:'CC', '{practice}', 2, 'coach');
-- Cara: a TeamUp Monthly carried over, then replaced by an annual membership bought in test mode, then paused.
insert into teamup.customers (email, name, linked_user, linked_at) values ('cara.carry@x.com', 'Cara Carry', :'CR',
  now())
  on conflict (email) do update set linked_user = excluded.linked_user, linked_at = excluded.linked_at;
insert into teamup.memberships (email, customer_name, membership, type, status, start_date, expiration_date)
  values ('cara.carry@x.com', 'Cara Carry', 'Monthly Membership - Recurring', 'recurring plan', 'active',
    current_date - 10, current_date + 20);
insert into public.memberships (user_id, plan_id, status, current_period_end, source, checkout_attempt_id)
  values (:'CR', :'MONTHLY', 'active', now() + interval '365 days', 'once', 'cs_test_annual')
  on conflict (user_id) do update set source = 'once', current_period_end = excluded.current_period_end,
    teamup_customer = null,
    checkout_attempt_id = excluded.checkout_attempt_id;
insert into public.membership_checkout_attempts (session_id, user_id, plan_id, status) values ('cs_test_annual', :'CR',
  :'MONTHLY', 'confirmed');
insert into public.membership_pauses (user_id, starts_on, ends_on, shift_days) values (:'CR', current_date + 1,
  current_date + 7, 7);
insert into public.email_outbox (user_id, to_email, kind, subject, body, sent_at) values
  (:'CT', 'tess.tester@x.com', 'promoted', 'A spot opened', 'Pay by 3pm', null),
  (:'CT', 'tess.tester@x.com', 'promoted', 'A spot opened', 'Pay by 2pm', now() - interval '1 day'),
  (:'CC', 'cody.comp@x.com', 'membership_ending', 'Your membership ends soon', '...', null),
  (:'CR', 'cara.carry@x.com', 'membership_ending', 'Your membership ends soon', '...', null);

select pg_temp.chk('live switch: only the database owner can clear test mode; the site, players and edge functions'
    ' cannot',
  not has_function_privilege('anon', 'public.clear_test_mode_data(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.clear_test_mode_data(text)', 'execute')
  and not has_function_privilege('service_role', 'public.clear_test_mode_data(text)', 'execute'));
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.fails('live switch: an admin signed in to the site cannot run it',
  'select public.clear_test_mode_data()', 'permission denied');
select pg_temp.as_user(null);
select pg_temp.fails('live switch: anything but the exact phrase is refused, so a typo never clears',
  $q$select public.clear_test_mode_data('clear test mode data')$q$, 'pass exactly', 'postgres');

select count(*) as pays_before from public.payments \gset
select count(*) as signups_before from public.signups \gset
select public.clear_test_mode_data() as prev \gset
select pg_temp.chk('live switch: the preview counts what would go and changes nothing',
  :'prev'::jsonb ->> 'mode' = 'preview'
  and (:'prev'::jsonb -> 'deleted' ->> 'payments_and_refunds')::int = :pays_before
  and (:'prev'::jsonb -> 'deleted' ->> 'bookings')::int = (select count(*) from public.signups where not
    coalesce(from_teamup, false))
  and (:'prev'::jsonb -> 'deleted' ->> 'memberships_bought_here')::int >= 1
  and (:'prev'::jsonb -> 'kept' ->> 'teamup_memberships_given_back')::int >= 1
  and (select count(*) from public.payments) = :pays_before and (select count(*) from public.signups) = :signups_before
  and (select source = 'once' from public.memberships where user_id = :'CR')
  and (select stripe_customer_id = 'cus_test_tess' from public.profiles where id = :'CT')
  and :'prev'::jsonb ->> 'next' like '%CLEAR TEST-MODE DATA%'
  and :'prev'::jsonb -> 'review' ?& array['pending_coach_card_charges', 'refunds_still_owed', 'open_booking_checkouts',
                                          'test_script_accounts_left_in_place']);

update public.payments set checkout_session_id = 'cs_live_a1' where id = 'c1ea6000-0000-0000-0000-000000000001';
select pg_temp.fails('live switch: once a live-mode Checkout is recorded, it refuses to run',
  'select public.clear_test_mode_data()', 'Live-mode Checkouts are already recorded', 'postgres');
update public.payments set checkout_session_id = 'cs_test_tess' where id = 'c1ea6000-0000-0000-0000-000000000001';

select public.clear_test_mode_data('CLEAR TEST-MODE DATA') as done \gset
select pg_temp.chk('live switch: clearing reports the same counts the preview showed',
  :'done'::jsonb ->> 'mode' = 'cleared' and :'done'::jsonb -> 'deleted' = :'prev'::jsonb -> 'deleted'
  and :'done'::jsonb -> 'kept' = :'prev'::jsonb -> 'kept');
select pg_temp.chk('live switch: no payment, refund, Checkout, card charge, failed renewal, pack, code use or money'
    ' check is left',
  not exists (select 1 from public.payments) and not exists (select 1 from public.refund_failures)
  and not exists (select 1 from public.signup_checkout_attempts)
    and not exists (select 1 from public.membership_checkout_attempts)
  and not exists (select 1 from public.booking_checkout_reservations)
    and not exists (select 1 from public.recurring_checkouts)
  and not exists (select 1 from public.checkout_refund_states)
    and not exists (select 1 from public.coach_charge_attempts)
  and not exists (select 1 from public.payment_failures) and not exists (select 1 from public.pack_purchases)
  and not exists (select 1 from public.rejected_pack_checkouts)
    and not exists (select 1 from public.credits where source = 'pack')
  and not exists (select 1 from public.discount_uses) and not exists (select 1 from public.money_checks)
  and not exists (select 1 from public.money_check_reviewed));
select pg_temp.chk('live switch: every booking made here goes, held spots and owed sessions included; TeamUp'
    ' registrations stay',
  not exists (select 1 from public.signups where not coalesce(from_teamup, false))
  and exists (select 1 from public.signups where id = 'c1ea5000-0000-0000-0000-000000000003' and status = 'confirmed'));
select pg_temp.chk('live switch: staff-added credit stays and credit spent on a test booking comes back; refunds to'
    ' credit go',
  (select sum(cents) = 1000 and count(*) = 1 from public.account_credit where user_id = :'CT')
  and not exists (select 1 from public.account_credit where reason in ('refund', 'used', 'returned')));
select pg_temp.chk('live switch: nobody keeps a test-mode Stripe customer or saved-card flag; accounts and details'
    ' stay',
  not exists (select 1 from public.profiles where stripe_customer_id is not null or card_charge_ok_at is not null)
  and (select email = 'tess.tester@x.com' and first_name = 'Tess' from public.profiles where id = :'CT')
  and (:'done'::jsonb -> 'kept' ->> 'accounts')::int = (select count(*) from public.profiles));
select pg_temp.chk('live switch: Complimentary memberships and coach-granted practices stay',
  (select source = 'coach' and status = 'active' from public.memberships where user_id = :'CC')
  and exists (select 1 from public.credits where user_id = :'CC' and source = 'coach' and granted = 2));
select pg_temp.chk('live switch: a TeamUp membership replaced by a test purchase comes back, to its TeamUp end date,'
    ' and its pause goes',
  (select source = 'teamup' and status = 'active' and stripe_subscription_id is null and checkout_attempt_id is null
          and current_period_end = ((current_date + 21)::timestamp at time zone 'America/Los_Angeles')
   from public.memberships where user_id = :'CR')
  and not exists (select 1 from public.membership_pauses where user_id = :'CR')
  and not exists (select 1 from public.memberships where source in ('stripe', 'once')));
select pg_temp.chk('live switch: unsent messages about test bookings go; sent ones, and reminders for memberships that'
    ' stay, are kept',
  (select count(*) = 1 from public.email_outbox where user_id = :'CT' and sent_at is not null)
  and not exists (select 1 from public.email_outbox where user_id = :'CT' and sent_at is null)
  and exists (select 1 from public.email_outbox where user_id = :'CC' and kind = 'membership_ending'
    and sent_at is null)
  and not exists (select 1 from public.email_outbox where user_id = :'CR' and sent_at is null)
  and not exists (select 1 from public.push_outbox where sent_at is null));
select pg_temp.chk('live switch: the activity log records the clearing and what it removed',
  (select count(*) = 1 from public.activity_log where action = 'test_data_cleared'
     and (details -> 'deleted' ->> 'payments_and_refunds')::int = :pays_before));
select pg_temp.chk('live switch: running it again finds nothing left to clear',
  (select bool_and(value::int = 0) from jsonb_each_text(public.clear_test_mode_data() -> 'deleted'))
  and (public.clear_test_mode_data() ->> 'stripe_details_cleared')::int = 0);
rollback;

-- A failed bank payment for a one-payment membership (Annual): ACH tells Stripe days later
-- (checkout.session.async_payment_failed), after the player has left. They get an email and a notice on the site.
\i supabase/migrations/20261222030000_annual_bank_failure_notice.sql
begin;
\set BF b4f00000-0000-0000-0000-000000000001
\set BG b4f00000-0000-0000-0000-000000000002
\set BANNUAL b4f0a000-0000-0000-0000-000000000001
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BF', 'bea.bank@x.com', '{"full_name":"Bea Bank"}'), (:'BG', 'gus.gone@x.com', '{"full_name":"Gus Gone"}');
insert into public.plans (id, name, amount_cents, interval, billing, duration_days)
  values (:'BANNUAL', 'Annual bank test', 60000, 'year', 'once', 365);
insert into public.memberships (user_id, plan_id, status, current_period_end, source)
  values (:'BF', :'MONTHLY', 'active', '2031-03-05 20:00:00+00', 'coach');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'BF',
  'https://fcm.googleapis.com/fcm/send/bea', 'k', 'a');
select public.save_membership_checkout_attempt(:'BF', :'BANNUAL', 'cs_bank_fail');
select public.finish_membership_checkout_attempt('cs_bank_fail', 'failed');
select pg_temp.chk('annual bank failure: the player is emailed once, naming the plan, their current cover and where to'
    ' try again',
  (select count(*) = 1 from public.email_outbox where user_id = :'BF' and kind = 'payment_failed'
     and to_email = 'bea.bank@x.com' and body like '%Annual bank test%' and body like '%Mar 5, 2031%'
       and body like '%/#account%'));
select pg_temp.chk('...and it reaches their phone like a failed renewal does',
  exists (select 1 from public.push_outbox where user_id = :'BF' and kind = 'payment_failed'));
select public.finish_membership_checkout_attempt('cs_bank_fail', 'failed');
select pg_temp.chk('...a repeated failure notice from Stripe does not email again',
  (select count(*) = 1 from public.email_outbox where user_id = :'BF' and kind = 'payment_failed'));
select pg_temp.as_user(:'BF');
select pg_temp.chk('annual bank failure: the site is told, with the plan',
  public.my_membership() -> 'bank_failed' ->> 'plan' = 'Annual bank test'
  and (public.my_membership() ->> 'active')::boolean);
select pg_temp.as_user(null);
update public.membership_checkout_attempts set bank_failed_at = now() - interval '1 hour',
  updated_at = now() - interval '1 hour'
  where session_id = 'cs_bank_fail';
select public.save_membership_checkout_attempt(:'BF', :'BANNUAL', 'cs_bank_retry');
select pg_temp.as_user(:'BF');
select pg_temp.chk('...a later purchase clears the notice',
  public.my_membership() -> 'bank_failed' = 'null'::jsonb or public.my_membership() -> 'bank_failed' is null);
select pg_temp.as_user(null);
delete from public.membership_checkout_attempts where session_id = 'cs_bank_retry';
update public.membership_checkout_attempts set bank_failed_at = now() - interval '15 days',
  updated_at = now() - interval '15 days'
  where session_id = 'cs_bank_fail';
select pg_temp.as_user(:'BF');
select pg_temp.chk('...and after two weeks it is no longer shown',
  coalesce(public.my_membership() -> 'bank_failed', 'null'::jsonb) = 'null'::jsonb);
select pg_temp.as_user(null);
-- Gus: no membership. An attempt that failed another way (a renewing Checkout given up, finish_recurring_checkout) is
-- not
-- a bank failure: no notice, no email.
insert into public.membership_checkout_attempts (session_id, user_id, plan_id, status, updated_at)
  values ('cs_gave_up', :'BG', :'MONTHLY', 'failed', now() - interval '1 hour');
select public.save_membership_checkout_attempt(:'BG', :'BANNUAL', 'cs_bank_late');
select public.finish_membership_checkout_attempt('cs_bank_late', 'failed');
select pg_temp.chk('annual bank failure without a membership: the email says nothing about current cover',
  (select count(*) = 1 from public.email_outbox where user_id = :'BG' and kind = 'payment_failed'
    and body not like '%still covers%'));
select pg_temp.as_user(:'BG');
select pg_temp.chk('...the site is told although they have no membership',
  public.my_membership() -> 'bank_failed' ->> 'plan' = 'Annual bank test');
select pg_temp.as_user(null);
select public.finish_membership_checkout_attempt('cs_bank_late', 'confirmed');
select pg_temp.as_user(:'BG');
select pg_temp.chk('...a bank payment that goes through after all clears the notice',
  coalesce(public.my_membership() -> 'bank_failed', 'null'::jsonb) = 'null'::jsonb);
select pg_temp.as_user(null);
select pg_temp.chk('...and a failure that was not a bank payment emailed nobody',
  (select count(*) = 1 from public.email_outbox where user_id = :'BG'));
rollback;

-- ---- sending the email outbox (20261222040000_send_email_outbox.sql; the sender is tested in
-- tests/functions/email_send_test.ts) ----
\i supabase/migrations/20261222040000_send_email_outbox.sql
begin;
reset role;
delete from public.email_outbox;
delete from net.sent;
select pg_temp.chk('email: the minute job has nothing to do while nothing is waiting',
  public.request_email_send() is null);
select public.queue_email(:'A1', 'owed', 'You owe for Tuesday', 'A coach added you.');
select public.request_email_send();   -- its pg_net request is seen from the next statement on
select pg_temp.chk('email: with one waiting, it wakes send-email with the cron token',
  (select count(*) = 1 and bool_and(url = 'https://project.test/functions/v1/send-email'
    and headers ->> 'x-cron-token' = 'cron-token')
   from net.sent));
update public.email_outbox set created_at = now() - interval '3 days';
delete from net.sent;
select pg_temp.chk('email: one more than 2 days old does not wake it', public.request_email_send() is null);
select pg_temp.chk('...and is given up, unsent',
  not exists (select 1 from net.sent)
  and (select attempts = 5 and last_error = 'Too old to send.' and sent_at is null from public.email_outbox));
delete from public.email_outbox;
insert into public.email_outbox (user_id, to_email, kind, subject, body, sent_at)
  select :'A1', 'a1@example.test', 'owed', 'Earlier', 'x', now() - interval '1 hour' from generate_series(1, 400);
select public.queue_email(:'A1', 'owed', 'Over the limit', 'x');
select pg_temp.chk('email: after 400 in 24 hours it waits',
  public.request_email_send() is null and public.email_batch(20) = '[]'::jsonb);
select pg_temp.as_user(:'A1');
select pg_temp.fails('email: players cannot take emails to send', 'select public.email_batch(20)', 'permission denied');
select pg_temp.fails('...or mark one sent', 'select public.email_done(1, true, null, false)', 'permission denied');
select pg_temp.fails('...or wake the sender', 'select public.request_email_send()', 'permission denied');
select pg_temp.as_user(null);
rollback;
