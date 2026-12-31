-- ---- 029: account credit (TeamUp's "account credit"), spent before a card ---------
\set CR_P 20290000-0000-0000-0000-0000000000a1
\set CR_O 20290000-0000-0000-0000-0000000000a2
\set CR_T 20290000-0000-0000-0000-0000000000a3
\set CR_A 20290000-0000-0000-0000-0000000000b1
\set CR_B 20290000-0000-0000-0000-0000000000b2
\set CR_C 20290000-0000-0000-0000-0000000000b3
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'CR_P', 'cara.credit@x.com', '{"full_name":"Cara Credit"}'), (:'CR_O', 'otto.other@x.com',
    '{"full_name":"Otto Other"}'),
  (:'CR_T', 'tia.teamup@x.com', '{"full_name":"Tia Teamup"}');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'CR_P', :'CR_O',
    :'CR_T']::uuid[]) u on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, full_refund_by, fee_cents) values
  (:'CR_A', 'Credit A', now() + interval '5 days', now() + interval '5 days 2 hours', now() - interval '1 hour',
    now() + interval '4 days', now() + interval '4 days', 1500),
  (:'CR_B', 'Credit B', now() + interval '6 days', now() + interval '6 days 2 hours', now() - interval '1 hour',
    now() + interval '5 days', now() + interval '5 days', 1500),
  (:'CR_C', 'Credit C', now() + interval '7 days', now() + interval '7 days 2 hours', now() - interval '1 hour',
    now() + interval '6 days', now() + interval '6 days', 1500);

select pg_temp.as_user(:'CR_P');
select pg_temp.fails('029: a player cannot give themselves credit',
  format('select public.coach_change_account_credit(%L, 500, %L)', :'CR_P', 'x'), 'Admins only');
select pg_temp.fails('...or write to the ledger',
  format('insert into public.account_credit (user_id, cents, reason) values (%L, 500, %L)', :'CR_P', 'added'),
  'permission denied');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('029: a coach cannot change credit',
  format('select public.coach_change_account_credit(%L, 500, %L)', :'CR_P', 'x'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('029: a note is required', format('select public.coach_change_account_credit(%L, 500, %L)',
  :'CR_P', '  '), 'Add a note');
select pg_temp.chk('029: an admin adds $20 of credit', public.coach_change_account_credit(:'CR_P', 2000,
  'Makeup for the cancelled clinic') = 2000);
select pg_temp.fails('...and cannot take it below $0',
  format('select public.coach_change_account_credit(%L, -2500, %L)', :'CR_P', 'oops'), 'below $0');
select pg_temp.chk('...and it is logged',
  exists (select 1 from public.activity_log where action = 'account_credit' and subject_user = :'CR_P'));

select pg_temp.as_user(:'CR_P');
select pg_temp.chk('029: the price says how much comes from credit',
  (public.my_price(:'CR_A') ->> 'credit')::int = 1500);
select id as cr_a, status as cr_a_status, paid_via as cr_a_via,
  credit_cents as cr_a_credit from public.claim_spot(:'CR_A', 'field') \gset
select pg_temp.chk('029: credit that covers the price confirms the spot at once',
  :'cr_a_status' = 'confirmed' and :'cr_a_via' = 'credit_account' and :'cr_a_credit'::int = 1500);
select pg_temp.chk('...and the balance drops', (public.my_account_credit() ->> 'balance')::int = 500);
select id as cr_b, status as cr_b_status, amount_cents as cr_b_amount,
  credit_cents as cr_b_credit from public.claim_spot(:'CR_B', 'field') \gset
select pg_temp.chk('029: partial credit lowers what the card pays and leaves a hold',
  :'cr_b_status' = 'pending' and :'cr_b_amount'::int = 1000 and :'cr_b_credit'::int = 500);
select pg_temp.chk('...a second hold finds no credit left (it is never spent twice)',
  (public.my_account_credit() ->> 'balance')::int = 0
  and (select amount_cents = 1500 and credit_cents = 0 from public.claim_spot(:'CR_C', 'field')));
select pg_temp.chk('029: a player sees their own ledger only', (select count(*) from public.account_credit) = 3
  and (select count(*) from public.account_credit where user_id <> :'CR_P') = 0);
reset role;
select public.cancel_signup_db(:'cr_b', :'CR_P');
select pg_temp.chk('029: giving up an unpaid hold returns its credit',
  public.account_balance(:'CR_P') = 500 and (select credit_cents = 0 from public.signups where id = :'cr_b'));
select pg_temp.as_user(:'CR_P');
select id as cr_b2 from public.claim_spot(:'CR_B', 'field') \gset
reset role;
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'cr_b2';
select public.expire_holds();
select pg_temp.chk('029: so does a hold that expires', public.account_balance(:'CR_P') = 500
  and (select status = 'cancelled' and credit_cents = 0
    and amount_cents = 1500 from public.signups where id = :'cr_b2'));
select public.cancel_signup_db(:'cr_a', :'CR_P');
select pg_temp.chk('029: cancelling in time refunds the credit it used', public.account_balance(:'CR_P') = 2000
  and exists (select 1 from public.account_credit where signup_id = :'cr_a' and reason = 'refund' and cents = 1500));

-- A card payment for a different amount than the hold expected (an old Checkout tab, or a revived expired hold).
select pg_temp.as_user(:'CR_P');
select id as cr_b3, amount_cents as cr_b3_amount from public.claim_spot(:'CR_B', 'field') \gset
reset role;
select pg_temp.chk('029: (with $20 back, the next booking is covered in full)', :'cr_b3_amount'::int = 0
  and (select status = 'confirmed' from public.signups where id = :'cr_b3'));
select public.cancel_signup_db(:'cr_b3', :'CR_P');
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'CR_P', -1500, 'Test: leave $5');
reset role;
select pg_temp.as_user(:'CR_P');
select id as cr_b4, amount_cents as cr_b4_amount, credit_cents as cr_b4_credit from public.claim_spot(:'CR_B',
  'field') \gset
reset role;
select public.confirm_paid(:'cr_b4', 'pi_cr_full', 'cs_cr_full', 1500, null) ->> 'ok' as cr_paid \gset
select pg_temp.chk('029: a full-price card payment for a hold that used credit gives the credit back',
  :'cr_b4_amount'::int = 1000 and :'cr_b4_credit'::int = 500 and :'cr_paid' = 'true'
  and (select status = 'confirmed' and amount_cents = 1500 and credit_cents = 0 from public.signups where id = :'cr_b4')
  and public.account_balance(:'CR_P') = 500);

-- Refund as credit, and card refunds share its limit.
select id as cr_pay from public.payments where stripe_id = 'pi_cr_full' \gset
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('029: a coach cannot refund as credit',
  format('select public.coach_refund_as_credit(%L, 500, %L)', :'cr_pay', 'x'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('029: refund as credit cannot exceed the payment',
  format('select public.coach_refund_as_credit(%L, 2000, %L)', :'cr_pay', 'x'), 'Only $15.00');
select pg_temp.chk('029: an admin refunds $5 of a payment as credit', public.coach_refund_as_credit(:'cr_pay', 500,
  'Pool closed early') = 1000);
select pg_temp.chk('...and the payments list shows it next to card refunds',
  (select credit_refunded_cents = 500 and refunded_cents = 0
    and status = 'partly_refunded' from public.payment_list where id = :'cr_pay'));
select pg_temp.chk('...and admins can read anyone''s ledger',
  (select count(*) > 0 from public.account_credit where user_id = :'CR_P'));
reset role;
select pg_temp.fails('...after which a card refund is limited to the rest',
  format('select public.coach_refund_plan(%L, %L, 1100)', :'cr_pay', :'D'), 'Only $10.00', 'service_role');

-- TeamUp balances carry over for a linked person.
insert into teamup.customers (email, name, linked_user) values ('tia.teamup@x.com', 'Tia Teamup', :'CR_T');
insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo) values
  ('tia.teamup@x.com', 'Tia Teamup', '2026-03-01', 2000, 700, 'Refund as credit'), ('tia.teamup@x.com', 'Tia Teamup',
    '2026-05-01', 500, 0, 'Used');
select pg_temp.as_user(:'CR_T');
select pg_temp.chk('029: a TeamUp balance carries over', (public.my_account_credit() ->> 'balance')::int = 700
  and (public.my_account_credit() ->> 'teamup_cents')::int = 700);
select status as cr_t_status, amount_cents as cr_t_amount from public.claim_spot(:'CR_A', 'field') \gset
select pg_temp.chk('...and is spent like any other credit', :'cr_t_status' = 'pending' and :'cr_t_amount'::int = 800
  and (public.my_account_credit() ->> 'balance')::int = 0);

-- Cancelling a practice gives everyone's credit back.
reset role;
select id as cr_t_signup from public.signups where practice_id = :'CR_A' and user_id = :'CR_T' \gset
select public.confirm_paid(:'cr_t_signup', 'pi_cr_t', 'cs_cr_t', 800, null);
select public.cancel_practice_db(:'CR_A', :'D');
select pg_temp.chk('029: cancelling a practice refunds the credit people used on it',
  public.account_balance(:'CR_T') = 700);
select pg_temp.as_user(null);

-- ---- 030: pausing a membership (injury, travel): those days aren't covered, and the renewal moves by as many ----
\set PZ 20300000-0000-0000-0000-0000000000a1
\set PZ_A 20300000-0000-0000-0000-0000000000a2
\set PZ_IN 20300000-0000-0000-0000-0000000000b1
\set PZ_OUT 20300000-0000-0000-0000-0000000000b2
reset role;
select (now() at time zone 'America/Los_Angeles')::date as pz_today \gset
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PZ', 'paula.pause@x.com', '{"full_name":"Paula Pause"}'), (:'PZ_A', 'abe.annual@x.com',
    '{"full_name":"Abe Annual"}');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'PZ', :'PZ_A']::uuid[]) u on conflict do nothing;
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
  values (:'PZ', '11111111-1111-1111-1111-111111111111', 'sub_pause', 'active', now() + interval '20 days', 'stripe');
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'PZ_A', :'AN', 'active', now() + interval '200 days', true, 'once');
select current_period_end as pz_a_end from public.memberships where user_id = :'PZ_A' \gset
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'PZ_IN', 'During the pause', ((:'pz_today'::date + 5) + time '19:00') at time zone 'America/Los_Angeles',
     ((:'pz_today'::date + 5) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 hour',
       now() + interval '4 days', 1500),
  (:'PZ_OUT', 'After the pause', ((:'pz_today'::date + 12) + time '19:00') at time zone 'America/Los_Angeles',
     ((:'pz_today'::date + 12) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 hour',
       now() + interval '11 days', 1500);

select pg_temp.as_user(:'L_CO');
select pg_temp.fails('030: a coach cannot pause a membership',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 3, :'pz_today'::date + 9,
    'Travel'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('030: a pause cannot start in the past',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date - 1, :'pz_today'::date + 9,
    'Travel'), 'cannot start in the past');
select pg_temp.fails('030: a pause must start before the next renewal',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 25, :'pz_today'::date + 30,
    'Travel'), 'before their next renewal');
select pg_temp.fails('030: someone with no membership cannot be paused',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'L_PP', :'pz_today'::date + 1, :'pz_today'::date + 2, 'x'),
    'no membership to pause');
select public.coach_save_pause(:'PZ', :'pz_today'::date + 3, :'pz_today'::date + 9, 'Travel') as pz_save \gset
select pg_temp.chk('030: an admin pauses a Stripe membership for 7 days; Stripe is told to move the renewal by 7 days',
  (:'pz_save'::jsonb ->> 'shift_days')::int = 7 and :'pz_save'::jsonb ->> 'stripe_subscription_id' = 'sub_pause'
  and public.pause_stripe_target(:'PZ') - 'rev' = jsonb_build_object('subscription', 'sub_pause', 'days', 7));
select pg_temp.fails('030: pauses cannot overlap',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 8, :'pz_today'::date + 12,
    'Again'), 'overlaps');
select pg_temp.as_user(:'PZ');
select pg_temp.chk('030: a practice during the pause is priced as a drop-in',
  public.my_price(:'PZ_IN') ->> 'via' = 'stripe');
select pg_temp.chk('...one after it is covered', public.my_price(:'PZ_OUT') ->> 'via' = 'membership');
select pg_temp.chk('...and the member sees the pause',
  public.my_membership() -> 'pause' ->> 'starts_on' = (:'pz_today'::date + 3)::text);
select pg_temp.chk('030: a paused member still has a membership, so cannot buy a second one',
  public.my_membership_terms() -> '11111111-1111-1111-1111-111111111111' ->> 'problem' like
    'Your membership renews by itself%');
select pg_temp.as_user(:'D');
select public.coach_end_pause((:'pz_save'::jsonb ->> 'id')::uuid) as pz_end \gset
select pg_temp.chk('030: removing a pause that has not started moves the renewal back',
  (:'pz_end'::jsonb ->> 'shift_days')::int = 0 and (public.pause_stripe_target(:'PZ') ->> 'days')::int = 0);
reset role;
select pg_temp.as_user(:'PZ');
select pg_temp.chk('...and the practice is covered again', public.my_price(:'PZ_IN') ->> 'via' = 'membership');

-- A one-payment (annual) membership: its end moves by the pause, inside the database.
select pg_temp.as_user(:'D');
select public.coach_save_pause(:'PZ_A', :'pz_today'::date + 2, :'pz_today'::date + 8, 'Injury') as pz_a_save \gset
select pg_temp.chk('030: pausing an annual membership for 7 days moves its end 7 days later',
  (select current_period_end = :'pz_a_end'::timestamptz + interval '7 days' from public.memberships where user_id =
    :'PZ_A')
  and :'pz_a_save'::jsonb ->> 'stripe_subscription_id' is null);
select public.coach_end_pause((:'pz_a_save'::jsonb ->> 'id')::uuid);
reset role;
-- One that started 3 days ago and was meant to run 14 days, ended today: 3 days paused, so the end moves back by 11.
insert into public.membership_pauses (id, user_id, starts_on, ends_on, shift_days, note)
  values ('20300000-0000-0000-0000-0000000000c1', :'PZ_A', :'pz_today'::date - 3, :'pz_today'::date + 10, 14, 'Injury');
update public.memberships set current_period_end = :'pz_a_end'::timestamptz + interval '14 days' where user_id =
  :'PZ_A';
select pg_temp.as_user(:'D');
select public.coach_end_pause('20300000-0000-0000-0000-0000000000c1') as pz_a_end2 \gset
select pg_temp.chk('030: ending a pause early shortens it to the days already paused, and moves the end back',
  (:'pz_a_end2'::jsonb ->> 'shift_days')::int = 3
  and (select ends_on = :'pz_today'::date - 1 from public.membership_pauses where id =
    '20300000-0000-0000-0000-0000000000c1')
  and (select current_period_end = :'pz_a_end'::timestamptz + interval '3 days' from public.memberships where user_id =
    :'PZ_A'));
select pg_temp.chk('030: admins list pauses', jsonb_array_length(public.coach_pauses(:'PZ_A')) >= 1);
select pg_temp.as_user(:'PZ');
select pg_temp.fails('030: players cannot read the list', format('select public.coach_pauses(%L)', :'PZ_A'),
  'Admins only');
select pg_temp.as_user(null);
