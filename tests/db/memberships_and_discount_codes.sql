-- ---- 007: buying a membership while you still have one ------------------------------------------------------------
reset role;
\set M1 e8100000-0000-0000-0000-000000000001
\set M2 e8200000-0000-0000-0000-000000000002
insert into auth.users (id, email, raw_user_meta_data) values (:'M1', 'm1@example.com', '{}'), (:'M2',
  'm2@example.com', '{}');
select id as monthly from public.plans where name = 'Monthly' \gset
select id as quarterly from public.plans where name = 'Quarterly' \gset
-- M1 has a membership carried over from TeamUp until 20 days from now.
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'M1', :'monthly', 'active', now() + interval '20 days', true, 'teamup');
select pg_temp.chk('007: a membership bought while another still covers you starts when that one ends',
  (public.membership_purchase_terms(:'M1', :'quarterly') ->> 'starts_at')::timestamptz
    = (select current_period_end from public.memberships where user_id = :'M1')
  and (public.membership_purchase_terms(:'M1', :'AN') ->> 'problem') is null);
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'incomplete', null, false);
select pg_temp.chk('007: a bank payment that is still clearing does not take away the cover they have',
  public.member_covers(:'M1', now()) and (select source = 'teamup' from public.memberships where user_id = :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'trialing', now() + interval '20 days', false);
select pg_temp.chk('...and once Stripe starts the subscription (charging when the old one ends), it takes over: marked'
    ' as Stripe, so re-imports leave it alone',
  (select source = 'stripe' and stripe_subscription_id = 'sub_ach_1' and status = 'trialing' and teamup_customer is null
          and plan_id = :'quarterly' from public.memberships where user_id = :'M1')
  and public.member_covers(:'M1', now() + interval '19 days'));
select pg_temp.chk('007: a subscription that renews by itself cannot be doubled up...',
  (public.membership_purchase_terms(:'M1', :'AN') ->> 'problem') like 'Your membership renews by itself%');
update public.memberships set cancel_at_period_end = true where user_id = :'M1';
select current_period_end as m1_end from public.memberships where user_id = :'M1' \gset
select pg_temp.chk('...but once it is set to end, the next one starts when it does',
  (public.membership_purchase_terms(:'M1', :'AN') ->> 'starts_at')::timestamptz = :'m1_end'::timestamptz);
select public.record_membership_once(:'M1', null, :'AN', 'cs_once_1', 'pi_once_1', 60000, null);
select pg_temp.chk('007: the annual plan bought then runs from the end of the old one for 365 days',
  (select source = 'once' and stripe_subscription_id is null
    and current_period_end = :'m1_end'::timestamptz + interval '365 days'
   from public.memberships where user_id = :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'active', :'m1_end'::timestamptz, true);
select pg_temp.chk('...and later news about the old subscription that is ending does not shorten it',
  (select source = 'once'
    and current_period_end = :'m1_end'::timestamptz + interval '365 days' from public.memberships where user_id =
    :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'canceled', now() + interval '20 days', true);
select pg_temp.chk('...nor does it ending',
  (select source = 'once' and status = 'active' from public.memberships where user_id = :'M1'));
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
  cancel_at_period_end)
  values (:'M2', :'monthly', 'sub_m2', 'past_due', now() + interval '3 days', false);
select pg_temp.chk('007: someone whose renewal failed is sent to Manage billing instead of buying a second membership',
  (public.membership_purchase_terms(:'M2', :'AN') ->> 'problem') like 'Your membership payment has not gone through%');
select pg_temp.as_user(:'M1');
select pg_temp.chk('007: the Account page can show what buying each plan would do',
  (public.my_membership_terms() -> :'quarterly' ->> 'starts_at') is not null);
reset role;

-- ---- 008: failed membership renewals ------------------------------------------------------------------------------
reset role;
\set F1 e9100000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values (:'F1', 'f1@example.com', '{"full_name":"Fran Fail"}');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'active', now() + interval '20 days',
  false);
select pg_temp.chk('008: an active subscription covers practices', public.member_covers(:'F1',
  now() + interval '1 hour'));
-- The renewal fails: Stripe sends invoice.payment_failed and marks the subscription past due.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 1,
  now() + interval '3 days', 'Your card was declined.');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('008: a failed renewal is recorded once, with its plan, amount and reason, and the member is'
    ' emailed',
  (select count(*) = 1 and bool_and(status = 'retrying' and amount_cents = 6000 and plan_id = :'monthly'
    and attempts = 1
          and reason = 'Your card was declined.' and emailed_at is not null)
   from public.payment_failures where user_id = :'F1')
  and (select count(*) = 1 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'
       and body like '%$60.00%Monthly%#account%' and body like '%try again%'));
select pg_temp.chk('008: for the first day after it fails, the membership still covers practices',
  public.member_covers(:'F1', now() + interval '1 hour'));
-- Stripe retries, fails again, and sends more updates while retrying.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2,
  now() + interval '5 days', null);
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2,
  now() + interval '5 days', null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('...a retry that fails again (or a repeated event) adds to the same row and does not email again',
  (select count(*) = 1 and bool_and(attempts = 2
    and reason = 'Your card was declined.') from public.payment_failures where user_id = :'F1')
  and (select count(*) = 1 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'));
select pg_temp.chk('...and Stripe''s later updates do not restart the one day of cover',
  (select past_due_since < now() + interval '1 second' from public.memberships where user_id = :'F1'));
update public.memberships set past_due_since = now() - interval '25 hours' where user_id = :'F1';
select pg_temp.chk('008: a day after it failed, the membership stops covering practices',
  not public.member_covers(:'F1', now() + interval '1 hour')
  and public.pricing_for(:'F1', :'P1') ->> 'via' is distinct from 'membership');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('008: coaches see the failed payment: member, plan, amount, attempts, next retry, and that cover'
    ' has ended',
  (select count(*) = 1 and bool_and(name = 'Fran Fail' and plan = 'Monthly' and amount_cents = 6000 and attempts = 2
          and status = 'retrying' and next_attempt_at > now() and covered_until < now())
   from public.coach_failed_payments() where user_id = :'F1'));
select pg_temp.as_user(:'F1');
select pg_temp.fails('008: players cannot see the failed-payments list',
  'select * from public.coach_failed_payments()', 'Coaches only');
select pg_temp.fails('008: players cannot record a failed payment',
  'select public.record_payment_failed(null, ''cus_fail1'', ''in_x'', ''sub_fail1'', null, 1, 1, null, null)',
    'permission denied');
select pg_temp.fails('008: players cannot read failed payments directly', 'select * from public.payment_failures',
  'permission denied');
reset role;
-- A retry goes through: invoice.paid, and the subscription is active again.
select public.record_membership_invoice(:'F1', 'cus_fail1', 'in_fail1', 6000, 'https://invoice.stripe.com/i/f1',
  'Monthly membership');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'active', now() + interval '20 days',
  false);
select pg_temp.chk('008: when a retry succeeds the membership covers practices again, and the failure shows as paid',
  public.member_covers(:'F1', now() + interval '1 hour')
  and (select past_due_since is null from public.memberships where user_id = :'F1')
  and (select status = 'paid' and resolved_at is not null
    and next_attempt_at is null from public.payment_failures where stripe_invoice_id = 'in_fail1'));
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2, null, null);
select pg_temp.chk('...and a late copy of an old failure event does not reopen it',
  (select status = 'paid' from public.payment_failures where stripe_invoice_id = 'in_fail1'));
-- The next renewal fails and Stripe gives up after its retries.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail2', 'sub_fail1', null, 6000, 1,
  now() + interval '3 days', null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('008: a new failed renewal later starts a fresh day of cover and a new email',
  public.member_covers(:'F1', now() + interval '1 hour')
  and (select count(*) = 2 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'));
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail2', 'sub_fail1', null, 6000, 4, null, null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'canceled', now() + interval '20 days',
  false);
select pg_temp.chk('008: when Stripe gives up and cancels, the failure shows as given up and the membership has ended',
  (select status = 'gave_up' and attempts = 4
    and next_attempt_at is null from public.payment_failures where stripe_invoice_id = 'in_fail2')
  and not public.member_covers(:'F1', now() + interval '1 hour'));
select public.record_payment_failed(null, 'cus_nobody', 'in_nobody', 'sub_nobody', null, 100, 1, null, null);
select pg_temp.chk('008: a failure for someone we do not know changes nothing',
  not exists (select 1 from public.payment_failures where stripe_invoice_id = 'in_nobody'));
-- A failure Stripe will not retry (no next attempt) tells the member to pay it themselves.
\set F2 e9200000-0000-0000-0000-000000000002
insert into auth.users (id, email, raw_user_meta_data) values (:'F2', 'f2@example.com', '{}');
select public.apply_subscription(:'F2', null, :'quarterly', 'sub_fail2', 'active', now() + interval '60 days', false);
select public.record_payment_failed(:'F2', null, 'in_fail3', 'sub_fail2', null, 16500, 1, null, null);
select public.record_payment_failed(null, 'cus_unsaved', 'in_fail4', 'sub_fail2', null, 16500, 1, null, null);
select pg_temp.chk('008: a failure with no user id or known customer is matched to the member by its subscription',
  (select user_id = :'F2' from public.payment_failures where stripe_invoice_id = 'in_fail4'));
select pg_temp.chk('008: if Stripe will not retry, the email says to pay from Manage billing',
  exists (select 1 from public.email_outbox where user_id = :'F2' and kind = 'payment_failed'
    and body like '%will not try again%Manage billing%'));

-- ---- 009: discount codes ------------------------------------------------------------------------------------------
reset role;
\set D1 ea100000-0000-0000-0000-000000000001
\set D2 ea200000-0000-0000-0000-000000000002
\set DP ea300000-0000-0000-0000-000000000003
\set COACH d0000000-0000-0000-0000-00000000000d
insert into auth.users (id, email, raw_user_meta_data) values (:'D1', 'd1@example.com', '{"full_name":"Dee One"}'),
  (:'D2', 'd2@example.com', '{"full_name":"Dee Two"}');
update public.profiles set code_of_conduct_at = now() where id in (:'D1', :'D2');
insert into public.agreement_acceptances (user_id, agreement_id) select u, a.id from public.current_agreements a,
  unnest(array[:'D1', :'D2']::uuid[]) u
  on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'DP', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 5, 1, 1500);
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(null, ' board ', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members')
  as board \gset
select pg_temp.chk('009: a coach makes a code; it is stored in capitals',
  (select code = 'BOARD' and percent_off = 50 from public.discount_codes where id = :'board'));
select pg_temp.fails('009: a code needs 3 to 30 letters or numbers',
  'select public.coach_save_discount_code(null, ''a b'', 10, current_date, null, null, true, ''{}'', true, '''')',
    '3 to 30');
select pg_temp.fails('009: 100% off is refused (that is the Complimentary plan)',
  'select public.coach_save_discount_code(null, ''FREE'', 100, current_date, null, null, true, ''{}'', true, '''')',
    'Complimentary');
select pg_temp.fails('009: a code must be for something',
  'select public.coach_save_discount_code(null, ''EMPTY'', 10, current_date, null, null, false, ''{}'', true, '''')',
    'Pick what the code is for');
select pg_temp.fails('009: two codes cannot share a name',
  'select public.coach_save_discount_code(null, ''Board'', 10, current_date, null, null, true, ''{}'', true, '''')',
    'already a code');
select pg_temp.fails('009: a code cannot be for the Complimentary plan',
  'select public.coach_save_discount_code(null, ''COMPY'', 10, current_date, null, null, false, array[(select id from'
      ' public.plans where billing = ''coach'' limit 1)], true, '''')',
  'memberships players buy');
select pg_temp.as_user(:'D1');
select pg_temp.fails('009: players cannot make codes',
  'select public.coach_save_discount_code(null, ''MINE'', 90, current_date, null, null, true, ''{}'', true, '''')',
    'Coaches only');
select pg_temp.fails('009: players cannot list codes', 'select * from public.coach_discount_codes()', 'Coaches only');
select pg_temp.fails('009: players cannot read the codes table', 'select * from public.discount_codes',
  'permission denied');
select pg_temp.fails('009: players cannot tell Stripe what to do with subscriptions',
  'select * from public.discount_subscription_actions()', 'permission denied');
select pg_temp.fails('009: players cannot record membership code checks',
  'select public.membership_code_check(''sub_x'', null)', 'permission denied');
select pg_temp.chk('009: a wrong code is turned down without saying whether it exists',
  (public.set_my_discount_code('NOPE') ->> 'message') = 'That code isn''t valid.'
    and public.my_discount_code() is null);
select (public.set_my_discount_code('  board') ->> 'ok')::boolean as board_ok \gset
select pg_temp.chk('009: a player adds a code (any capitals or spaces) and sees what it is for',
  :'board_ok'::boolean
  and (public.my_discount_code() ->> 'percent_off')::int = 50 and (public.my_discount_code() ->> 'live')::boolean
  and (public.my_discount_code() -> 'plans') = '["Monthly"]'::jsonb);
reset role;
select pg_temp.chk('009: a drop-in practice is half price with the code',
  public.pricing_for(:'D1', :'DP') @> jsonb_build_object('via', 'stripe', 'amount', 750, 'full_amount', 1500, 'code',
    'BOARD'));
select pg_temp.chk('009: never for Olympic Club', (public.pricing_for(:'D1', :'OC') -> 'code') is null);
select pg_temp.chk('009: a player without the code pays full price', (public.pricing_for(:'D2',
  :'DP') ->> 'amount')::int = 1500);
select pg_temp.as_user(:'D1');
select (public.claim_spot(:'DP', 'field')).id as dsig \gset
reset role;
select pg_temp.chk('009: the hold is priced with the code and remembers it; it counts as a use while held',
  (select status = 'pending' and amount_cents = 750
    and discount_code_id = :'board' from public.signups where id = :'dsig')
  and public.code_uses(:'board') = 1);
select pg_temp.as_user(:'D1');
select public.clear_my_discount_code();
reset role;
select pg_temp.chk('009: removing the code prices the hold again at full price',
  (select amount_cents = 1500 and discount_code_id is null from public.signups where id = :'dsig')
    and public.code_uses(:'board') = 0);
select pg_temp.as_user(:'D1');
select public.set_my_discount_code('BOARD');
reset role;
select pg_temp.chk('...and adding it again brings the discount back',
  (select amount_cents = 750 and discount_code_id = :'board' from public.signups where id = :'dsig'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, 1, true,
  array[:'monthly']::uuid[], true, 'Board members');
select pg_temp.fails('009: once a code has been used, its discount cannot change',
  'select public.coach_save_discount_code(' || quote_literal(:'board') ||
    ', ''BOARD'', 40, current_date, null, 1, true, array[' || quote_literal(:'monthly') || ']::uuid[], true, '''')',
  'People have used this code');
select pg_temp.as_user(:'D2');
select pg_temp.chk('009: a code at its usage limit is turned down',
  (public.set_my_discount_code('board') ->> 'message') = 'That code has been used up.');
reset role;
update public.profiles set discount_code_id = :'board' where id = :'D2';  -- as if they had added it before it ran out
select pg_temp.chk('...and someone who added it earlier pays full price once it is used up',
  (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500 and (public.pricing_for(:'D2', :'DP') -> 'code') is null);
update public.profiles set discount_code_id = null where id = :'D2';
select public.confirm_paid(:'dsig', 'pi_code1', 'cs_code1', 750, null);
select pg_temp.chk('009: paying for the discounted spot keeps the code on it and still counts once',
  (select status = 'confirmed' and paid_via = 'stripe' and amount_cents = 750
    and discount_code_id = :'board' from public.signups where id = :'dsig')
  and public.code_uses(:'board') = 1);
select pg_temp.as_user(:'COACH');
select pg_temp.chk('009: coaches see each code''s uses, who has it, and that it is used up',
  (select uses = 1 and drop_in_uses = 1 and membership_uses = 0 and saved_by = 1 and status = 'used_up'
    and plan_names = array['Monthly']
   from public.coach_discount_codes() where code = 'BOARD'));
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
-- Memberships
select pg_temp.chk('009: a membership the code is for is discounted; one it is not for is full price',
  public.membership_purchase_terms(:'D1', :'monthly') @> jsonb_build_object('amount_cents', 3000, 'full_cents', 6000,
    'code', 'BOARD', 'code_id', :'board')
  and (public.membership_purchase_terms(:'D1', :'quarterly') ->> 'amount_cents')::int = 16500
  and (public.membership_purchase_terms(:'D1', :'quarterly') -> 'code') is null);
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '30 days', false);
select coalesce(public.membership_code_check('sub_code1', :'board') ->> 'action', 'none') as act1 \gset
select pg_temp.chk('009: a subscription bought with the code renews by itself while the code has no end',
  :'act1' = 'none' and (select discount_code_id = :'board' from public.memberships where user_id = :'D1'));
select public.membership_code_check('sub_code1', :'board');
select pg_temp.chk('...and counts as one use, however many times Stripe tells us about it',
  (select count(*) = 1 from public.discount_uses where ref = 'sub_code1' and amount_off_cents = 3000));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, pg_temp.d(5)::date, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
select string_agg(sub || ':' || action, ',') as acts from public.discount_subscription_actions() \gset
select pg_temp.chk('009: when a coach gives the code an end date before the renewal, Stripe is told not to renew it',
  :'acts' = 'sub_code1:end' and (select code_ending_sub = 'sub_code1' from public.memberships where user_id = :'D1'));
select pg_temp.chk('...and a renewal event before Stripe has done it says the same',
  (public.membership_code_check('sub_code1', :'board') ->> 'action') = 'end');
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '30 days', true);
select coalesce(public.membership_code_check('sub_code1', :'board') ->> 'action', 'none') as act2 \gset
select pg_temp.chk('...once Stripe has it ending, nothing more to do, and it still covers until then',
  :'act2' = 'none' and public.member_covers(:'D1', now() + interval '29 days')
  and not exists (select 1 from public.discount_subscription_actions()));
update public.memberships set current_period_end = now() + interval '10 days' where user_id = :'D1';
select public.queue_membership_reminders();
select public.queue_membership_reminders();
select pg_temp.chk('009: 14 days before it ends, the member is emailed once: renew at full price or with a new code',
  (select count(*) = 1 and bool_and(body like '%code BOARD, which has ended%full price or with a new code%#account%')
   from public.email_outbox where user_id = :'D1' and kind = 'membership_code_ending'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
select string_agg(sub || ':' || action, ',') as acts2 from public.discount_subscription_actions() \gset
select pg_temp.chk('009: if a coach brings the code back, Stripe is told it can renew again',
  :'acts2' = 'sub_code1:resume');
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '10 days', false);
select public.membership_code_check('sub_code1', :'board');
select pg_temp.chk('...and once it renews again, it is no longer marked as ending for its code',
  (select code_ending_sub is null from public.memberships where user_id = :'D1'));
select pg_temp.as_user(:'COACH');
-- Ended two days ago, not yesterday: in the first hour after midnight Pacific, "an hour ago" below is still yesterday.
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(-30)::date, pg_temp.d(-2)::date, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
update public.profiles set discount_code_id = :'board' where id = :'D2';
select pg_temp.chk('009: an ended code no longer discounts anything',
  (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500 and (public.pricing_for(:'D2', :'DP') -> 'code') is null
  and (public.membership_purchase_terms(:'D2', :'monthly') -> 'code') is null);
update public.profiles set discount_code_id = null where id = :'D2';
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'canceled', now() - interval '1 hour', true);
select public.membership_code_check('sub_code1', :'board');
select public.queue_membership_reminders();
select public.queue_membership_reminders();
select pg_temp.chk('009: when it has ended, the member is emailed once more',
  (select count(*) = 1 and bool_and(body like '%has ended%full price or with a new code%') from public.email_outbox
   where user_id = :'D1' and kind = 'membership_code_ended'));
-- One-payment plans, codes that start later, and guessing
select public.record_discount_use(:'D2', null, :'board', 'cs_code_once', :'AN');
select public.record_discount_use(:'D2', null, :'board', 'cs_code_once', :'AN');
select pg_temp.chk('009: an annual plan bought with a code counts once',
  (select count(*) = 1 from public.discount_uses where ref = 'cs_code_once'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(null, 'SPRING', 20, pg_temp.d(10)::date, null, null, true, '{}', true,
  '') as spring \gset
select pg_temp.as_user(:'D2');
select (public.set_my_discount_code('spring') ->> 'ok')::boolean as spring_ok \gset
select pg_temp.chk('009: a code that starts later can be added now, and does nothing until then',
  :'spring_ok'::boolean and not (public.my_discount_code() ->> 'live')::boolean);
reset role;
select pg_temp.chk('...so the price is still full', (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500);
select pg_temp.as_user(:'D2');
select public.set_my_discount_code('GUESS' || n) from generate_series(1, 10) n;
select pg_temp.chk('009: after 10 wrong tries in an hour, even a right code waits',
  (public.set_my_discount_code('SPRING') ->> 'message') like 'Too many tries%');
reset role;
