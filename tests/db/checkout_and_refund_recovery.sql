-- ---- refunds owed (20261219011538_refunds_owed.sql; sending them is tested in tests/functions/refunds_test.ts) ----
reset role;
\set RF_P 0f500000-0000-0000-0000-000000000001
\set RF_S 0f500000-0000-0000-0000-000000000002
-- start with none owed
update public.signups set refunded_at = now() where status = 'cancelled' and refunded_at is null;
-- Stand-ins for Supabase Vault and pg_net: what the hourly job would send.
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('project_url', 'https://project.test/'), ('money_check_token',
  'cron-token');
create schema net;
create table net.sent (url text, headers jsonb);
create function net.http_post(url text, headers jsonb, body jsonb,
  timeout_milliseconds int) returns bigint language sql as $$
  insert into net.sent values (url, headers); select 1::bigint $$;

insert into public.practices (id, title, starts_at, ends_at) values (:'RF_P', 'Refund Pool',
  now() + interval '20 days', now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'RF_S', :'RF_P', :'A1', 'field', 'confirmed', 'stripe', 1500, 'pi_refund_owed');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'A1', :'RF_S', 'drop_in', 'Practice', 1500, 'pi_refund_owed');
select pg_temp.chk('refunds owed: the hourly job has nothing to do while none are owed',
  public.request_refund_send() is null);
select public.cancel_practice_db(:'RF_P', :'SC_ADMIN');
select public.record_refund_refused(:'RF_S', 0), public.record_refund_refused(:'RF_S', 0);
select pg_temp.chk('refunds owed: one refused attempt is counted once, even if two callers report it',
  (select failed and tries = 1 from public.refunds_due(:'RF_S')));
update public.signups set refund_status = null, refund_tries = 0 where id = :'RF_S';

select pg_temp.as_user(:'A1');
select pg_temp.fails('refunds owed: players cannot read the list', 'select * from public.coach_refunds_due()',
  'Admins only');
select pg_temp.fails('...or the one the retry uses', 'select * from public.refunds_due()', 'permission denied');
select pg_temp.fails('...or mark one as refused', format('select public.record_refund_refused(%L, 0)', :'RF_S'),
  'permission denied');
select pg_temp.fails('...or start the hourly job', 'select public.request_refund_send()', 'permission denied');
select pg_temp.as_user(:'SC_ADMIN');
set role authenticated;
select pg_temp.chk('refunds owed: an admin sees who is owed what, and for which practice',
  (select count(*) = 1 and bool_and(signup_id = :'RF_S' and amount_cents = 1500 and not failed
    and payment_intent = 'pi_refund_owed'
     and title = 'Refund Pool' and player <> '') from public.coach_refunds_due()));
select pg_temp.chk('...and a refund still on its way is not a problem yet',
  not public.coach_problems() @> '[{"kind": "refund_failed"}]');
reset role;
select pg_temp.chk('...nor retried while the cancellation may still be sending it',
  public.request_refund_send() is null);
update public.signups set cancelled_at = now() - interval '10 minutes' where id = :'RF_S';
select pg_temp.chk('refunds owed: after that the hourly job asks for them to be sent',
  public.request_refund_send() = 1);
select pg_temp.chk('...by calling send-refunds once, with the cron token',
  (select count(*) = 1 and bool_and(url = 'https://project.test/functions/v1/send-refunds'
    and headers ->> 'x-cron-token' = 'cron-token') from net.sent));
update public.signups set cancelled_at = now() - interval '3 hours' where id = :'RF_S';
set role authenticated;
select pg_temp.chk('refunds owed: one the retry has not fixed after 2 hours is on the problems list',
  public.coach_problems() @> '[{"kind": "refund_failed", "count": 1}]');
reset role;
select public.record_refund(:'RF_S', 're_refund_owed', 1500, true);
set role authenticated;
select pg_temp.chk('...and once it is recorded it leaves both lists',
  not exists (select 1 from public.coach_refunds_due())
    and not public.coach_problems() @> '[{"kind": "refund_failed"}]');
reset role;

-- ---- one recurring Checkout per player (20261219021304_recurring_checkout_and_pack_refunds.sql) ----------------
reset role;
\set RC 0f600000-0000-0000-0000-000000000001
\set RC_PLAN 0f600000-0000-0000-0000-000000000002
\set RC_OTHER 0f600000-0000-0000-0000-000000000003
insert into auth.users (id, email, raw_user_meta_data)
values (:'RC', 'recurring@example.com', '{"full_name":"Recurring Checkout"}');
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month, billing)
values (:'RC_PLAN', 'Monthly RC', 6000, 'month', 1, 8, 'subscription'),
       (:'RC_OTHER', 'Quarterly RC', 16500, 'month', 3, 8, 'subscription');
select pg_temp.fails('recurring checkout: players cannot reserve one themselves',
  format('select public.reserve_recurring_checkout(%L, %L, null, %L)', :'RC', :'RC_PLAN', '{}'), 'permission denied');
select public.membership_purchase_terms(:'RC', :'RC_PLAN') as rc_terms \gset
select public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms', '{"customer":"cus_rc"}') as rc_first \gset
select pg_temp.chk('recurring checkout: the same choice again gets the first reservation and its frozen Stripe request',
  public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms', '{"customer":"cus_changed"}') = :'rc_first'::jsonb
  and (:'rc_first'::jsonb ->> 'current')::boolean);
select pg_temp.chk('...another plan gets it marked as out of date, so its Checkout is closed first',
  public.reserve_recurring_checkout(:'RC', :'RC_OTHER', :'rc_terms', '{"customer":"cus_changed"}')
    = jsonb_set(:'rc_first'::jsonb, '{current}', 'false'));
select pg_temp.chk('...and so does a changed price or discount',
  public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms'::jsonb || '{"amount_cents": 4500}',
    '{"customer":"cus_changed"}')
    = jsonb_set(:'rc_first'::jsonb, '{current}', 'false'));
select public.save_recurring_checkout(:'RC', (:'rc_first'::jsonb ->> 'id')::uuid, 'cs_rc');
select public.finish_recurring_checkout(:'RC', gen_random_uuid());
select pg_temp.chk('...and a webhook for another checkout cannot release the active reservation',
  (select stripe_session_id = 'cs_rc' from public.recurring_checkouts where user_id = :'RC'));
select public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'active', now() + interval '30 days', false);
select public.finish_recurring_checkout(:'RC', (:'rc_first'::jsonb ->> 'id')::uuid);
select pg_temp.chk('recurring checkout: once its subscription is saved, a fresh checkout is blocked',
  (public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms',
    '{"customer":"cus_rc"}') ->> 'problem') like '%renews by itself%');
select pg_temp.chk('recurring checkout: a second active subscription cannot replace the current renewing subscription',
  (public.apply_subscription(:'RC', null, :'RC_OTHER', 'sub_rc_second', 'active', now() + interval '90 days', false)
    ->> 'reason') = 'other_recurring_subscription' and
  (select stripe_subscription_id = 'sub_rc_first' from public.memberships where user_id = :'RC'));
select public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'active', now() + interval '30 days', true);
select pg_temp.chk('recurring checkout: a scheduled switch from a subscription that is set to end can still go through',
  (public.apply_subscription(:'RC', null, :'RC_OTHER', 'sub_rc_replacement', 'trialing', now() + interval '30 days',
    false)
    ->> 'ok')::boolean);

select pg_temp.chk('...and the subscription it replaced can no longer change the membership',
  (public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'canceled', now(),
    false) ->> 'reason') = 'superseded'
  and (select stripe_subscription_id = 'sub_rc_replacement' from public.memberships where user_id = :'RC'));
select pg_temp.chk('recurring checkout: only the server functions can touch a reservation',
  bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f,
    'execute')
           and has_function_privilege('service_role', f, 'execute')))
  from unnest(array['public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid)',
    'public.save_recurring_checkout(uuid, uuid, text)',
                    'public.finish_recurring_checkout(uuid, uuid)']) f;
select pg_temp.as_user(:'RC');
select pg_temp.fails('...or read one', 'select * from public.recurring_checkouts', 'permission denied');
select pg_temp.as_user(null);
insert into public.recurring_checkouts (user_id, plan_id, terms, params) values (:'RC', :'RC_PLAN', '{}',
  '{"customer":"cus_rc"}');
select public.close_account(:'RC');
select pg_temp.chk('recurring checkout: closing the account forgets the saved request, which names the Stripe customer',
  not exists (select 1 from public.recurring_checkouts where user_id = :'RC'));

-- ---- pack refunds keep their quote until Stripe is done (same migration) --------------------------------------
\set RB 0f600000-0000-0000-0000-000000000004
insert into auth.users (id, email, raw_user_meta_data)
values (:'RB', 'packrefund@example.com', '{"full_name":"Pack Refund"}');
insert into public.agreement_acceptances (user_id, agreement_id)
select :'RB', id from public.current_agreements on conflict do nothing;
update public.settings set pack_on_sale = true, pack_price_cents = 6500, pack_sessions = 4,
  pack_bootcamp = 'Refund test';
insert into public.account_credit (user_id, cents, reason, note) values (:'RB', 1500, 'added', 'test');
insert into public.practices (kind, name, title, starts_at, ends_at, opens_at, fee_cents)
values ('bootcamp', 'First refund bootcamp', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours',
  now(), 3000)
returning id as rb_first \gset
insert into public.practices (kind, name, title, starts_at, ends_at, opens_at, fee_cents)
values ('bootcamp', 'Second refund bootcamp', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours',
  now(), 3000)
returning id as rb_second \gset
select public.start_pack_purchase(:'RB') ->> 'id' as rb_pack \gset
select public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb', 'cs_pack_rb', 5000, null);
select credit_id as rb_credit from public.pack_purchases where id = :'rb_pack' \gset
select pg_temp.as_user(:'RB');
set role authenticated;
select id as rb_booking, paid_via as rb_via from public.claim_spot(:'rb_first', 'field') \gset
reset role;
select pg_temp.chk('pack refund: the first booking used a session from the pack', :'rb_via' = 'credit');
select public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') as rb_plan \gset
select pg_temp.chk('pack refund: the plan reserves the unused sessions and both parts of the payment',
  :'rb_plan'::jsonb ->> 'unused' = '3' and :'rb_plan'::jsonb ->> 'card_cents' = '3750'
  and :'rb_plan'::jsonb ->> 'credit_cents' = '1125');
select pg_temp.fails('pack refund: a booking that selected credit before the refund cannot spend it afterward',
  format('insert into public.signups(practice_id, user_id, role, status, paid_via, credit_id)
          values (%L, %L, ''field'', ''confirmed'', ''credit'', %L)', :'rb_second', :'RB', :'rb_credit'),
  'bootcamp credits are no longer available', 'postgres');
set role authenticated;
select paid_via is null as rb_second_unpaid, status as rb_second_status from public.claim_spot(:'rb_second',
  'field') \gset
reset role;
select pg_temp.chk('...and normal bookings cannot spend the credits reserved for a refund',
  :'rb_second_unpaid'::boolean and :'rb_second_status' = 'pending');
select public.cancel_signup_db(:'rb_booking', :'RB');
select public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') as rb_retry \gset
select pg_temp.chk('pack refund: a cancellation does not change the refund quote or idempotency key',
  :'rb_retry'::jsonb ->> 'unused' = '3' and :'rb_retry'::jsonb ->> 'card_cents' = '3750'
  and :'rb_retry'::jsonb ->> 'credit_cents' = '1125'
  and :'rb_retry'::jsonb ->> 'idempotency_key' = :'rb_plan'::jsonb ->> 'idempotency_key');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('pack refund: while the card refund is open it cannot be switched to account credit',
  format('select public.coach_refund_pack_as_credit(%L)', :'rb_pack'), 'already in progress');
select pg_temp.fails('...and a pack''s sessions are never just taken back, without the money',
  format('select public.coach_revoke_credits(%L)', :'rb_credit'), 'Use the pack refund');
select pg_temp.chk('...and the admin sees it is under way, with the reserved amounts',
  (select (q ->> 'pending')::boolean and q ->> 'card_cents' = '3750' and q ->> 'credit_cents' = '1125'
    and q ->> 'unused' = '3'
   from public.coach_pack_refund_quote(:'rb_credit', null) q));
select pg_temp.as_user(null);
select pg_temp.fails('pack refund: a card refund of another amount is not recorded as this one',
  format('select public.record_pack_refund(%L, %L, ''re_pack_rb'', 3000)', :'rb_pack', :'SC_ADMIN'), 'does not match',
    'postgres');

-- Stripe's notice records the refund while it is still pending; then Stripe says it failed.
select public.record_refund_for_intent('pi_pack_rb', 're_pack_failed', 3750);
select public.release_failed_pack_refund(:'rb_pack', 'pack-refund-' || :'rb_pack' || '-1', 're_pack_failed');
select pg_temp.chk('pack refund: a late reply about an earlier refund releases nothing',
  (select refund_plan_sessions = 3 from public.pack_purchases where id = :'rb_pack')
  and exists (select 1 from public.payments where stripe_id = 're_pack_failed'));
begin;
select public.release_failed_pack_refund(:'rb_pack', (:'rb_plan'::jsonb ->> 'idempotency_key'), 're_pack_failed');
select pg_temp.chk('pack refund: when Stripe says the refund failed, the sessions can be booked again',
  public.credit_for(:'RB', 'bootcamp', now() + interval '3 days') = :'rb_credit');
select pg_temp.chk('...the ledger no longer says that money went back, so a new refund offers the full share',
  not exists (select 1 from public.payments where stripe_id = 're_pack_failed')
  and (select q ->> 'unused' = '4' and q ->> 'card_cents' = '5000' and q ->> 'credit_cents' = '1500'
    and not (q ->> 'pending')::boolean
       from public.pack_refund_quote(:'rb_pack') q));
select pg_temp.chk('...and it is a new request to Stripe',
  public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') ->> 'idempotency_key' <> :'rb_plan'::jsonb ->> 'idempotency_key');
create temp table rb_keys (key text);
do $$
declare pack uuid := (select id from public.pack_purchases where payment_intent = 'pi_pack_rb');
  admin uuid := (select id from public.profiles where role = 'admin' limit 1); k text;
begin
  for i in 1..50 loop
    k := public.pack_refund_plan(pack, admin) ->> 'idempotency_key';
    perform public.release_failed_pack_refund(pack, k);
    insert into rb_keys values (k);
  end loop;
end $$;
select pg_temp.chk('...every time, however quickly the admin tries again',
  (select count(distinct key) = 50 from rb_keys));
rollback;
delete from public.payments where stripe_id = 're_pack_failed';
begin;
update public.pack_purchases set refund_plan_sessions = null, refund_plan_credit_cents = null where id = :'rb_pack';
select pg_temp.fails('pack refund: one planned before this migration is matched with Stripe by hand, not refunded'
    ' again',
  format('select public.pack_refund_plan(%L, %L)', :'rb_pack', :'SC_ADMIN'), 'older card refund is unresolved',
    'postgres');
rollback;
select pg_temp.chk('pack refund: only the server functions can release one',
  not has_function_privilege('authenticated', 'public.release_failed_pack_refund(uuid, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.release_failed_pack_refund(uuid, text, text)', 'execute'));

select public.record_pack_refund(:'rb_pack', :'SC_ADMIN', 're_pack_rb', 3750) as rb_refunded \gset
select pg_temp.chk('pack refund: finishing removes exactly the reserved sessions and leaves the separately cancelled'
    ' session',
  :'rb_refunded'::jsonb ->> 'sessions' = '3' and public.credits_left(:'rb_credit') = 1);
select public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb', 'cs_pack_rb', 5000, null) as rb_replay \gset
select pg_temp.chk('pack refund: replaying the original payment after refund cannot restore the pack or grant sessions',
  :'rb_replay'::jsonb ->> 'already' = 'true'
  and (select status = 'refunded' and credit_id = :'rb_credit' from public.pack_purchases where id = :'rb_pack')
  and (select count(*) = 1 from public.credits where user_id = :'RB' and source = 'pack')
  and public.credits_left(:'rb_credit') = 1);
select pg_temp.chk('...and a different payment for a refunded pack is refused',
  public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb_duplicate', 'cs_pack_rb_duplicate', 5000,
    null) ->> 'ok' = 'false');

-- ---- refunds that Stripe accepts and that fail later (20261219024344_late_refund_failures.sql) -----------------
reset role;
select pg_temp.as_user(null);
\set LF 0f700000-0000-0000-0000-000000000001
\set LF_P 0f700000-0000-0000-0000-000000000002
\set LF_S 0f700000-0000-0000-0000-000000000003
\set LF_S2 0f700000-0000-0000-0000-000000000004
insert into auth.users (id, email, raw_user_meta_data) values (:'LF', 'laterefund@example.com',
  '{"full_name":"Lou Late"}');
-- start with none owed
update public.signups set refunded_at = now() where status = 'cancelled' and refunded_at is null;
insert into public.practices (id, title, starts_at, ends_at) values (:'LF_P', 'Late Pool', now() + interval '20 days',
  now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'LF_S', :'LF_P', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'LF_S', 'drop_in', 'Practice at Late Pool', 1500, 'pi_late');
select id as lf_pay from public.payments where stripe_id = 'pi_late' \gset
-- What the problems list says to an admin about one refund.
select set_config('test.admin', :'SC_ADMIN', false);
create function pg_temp.late_problem(p_refund text) returns jsonb language plpgsql as $$
declare p jsonb;
begin
  perform pg_temp.as_user(current_setting('test.admin'));
  select x into p from jsonb_array_elements(public.coach_problems()) x where x ->> 'stripe_id' = p_refund;
  perform pg_temp.as_user(null);
  return p;
end $$;

-- Lou cancels late, is owed half, and Stripe takes the refund.
update public.signups set status = 'cancelled', cancelled_at = now() - interval '3 hours',
  refund_pct = 50 where id = :'LF_S';
select public.record_refund(:'LF_S', 're_late', 750, true);
update public.payments set created_at = now() - interval '40 days' where stripe_id = 're_late';
select pg_temp.chk('late refund failure: until Stripe says so, the app counts the refund as back with the player',
  (select refunded_at is not null from public.signups where id = :'LF_S') and public.refunded_so_far('pi_late') = 750);
select pg_temp.as_user(:'LF');
select pg_temp.fails('late refund failure: players cannot report one',
  $q$select public.record_refund_failed('re_late', 'pi_late', 750, 'declined', '{}')$q$, 'permission denied');
select pg_temp.fails('...or read the list', 'select * from public.refund_failures', 'permission denied');
select pg_temp.as_user(null);

select count(*) as lf_rows from public.payments \gset
select pg_temp.chk('late refund failure: one for a payment the app never took (TeamUp shares the Stripe account)'
    ' changes nothing',
  public.record_refund_failed('re_teamup', 'pi_teamup', 4500, 'declined', '{}') = '{"known": false}'
  and (select count(*) = :lf_rows from public.payments) and not exists (select 1 from public.refund_failures)
  and pg_temp.late_problem('re_teamup') is null);

select public.record_refund_failed('re_late', 'pi_late', 750, 'expired_or_canceled_card', '{}') as lf_first \gset
select pg_temp.chk('late refund failure: the payment is no longer counted as refunded, so it can be refunded again',
  :'lf_first'::jsonb = '{"known": true, "already": false}' and public.refunded_so_far('pi_late') = 0
  and (select status = 'paid' and refunded_cents = 0 from public.payment_list where stripe_id = 'pi_late'));
select pg_temp.chk('...by a line dated when it failed, as in Stripe''s balance, so the month that was refunded keeps'
    ' its total',
  (select array_agg(amount_cents order by created_at) = '{-750,750}' and max(created_at) > now() - interval '1 minute'
     and min(created_at) < now() - interval '39 days' from public.payments where refund_for = 'pi_late')
  and exists (select 1 from public.payments where refund_for = 'pi_late' and amount_cents = 750 and kind = 'refund'
              and description = 'Refund failed: Practice at Late Pool' and user_id = :'LF' and signup_id = :'LF_S'));
select pg_temp.chk('...and the signup no longer says it was refunded',
  (select refunded_at is null and refund_id is null
    and refund_status = 'failed' from public.signups where id = :'LF_S'));
select pg_temp.chk('late refund failure: Stripe repeating the event changes nothing',
  public.record_refund_failed('re_late', 'pi_late', 750, 'expired_or_canceled_card',
    '{}') = '{"known": true, "already": true}'
  and public.refunded_so_far('pi_late') = 0 and (select count(*) = 2 from public.payments where refund_for = 'pi_late')
  and (select count(*) = 1 from public.activity_log where action = 'refund_failed' and subject_user = :'LF'));
select public.record_refund(:'LF_S', 're_late', 750, true);
select public.record_refund_for_intent('pi_late', 're_late', 750);
select pg_temp.chk('...and a late reply or notice about that refund cannot count it again',
  public.refunded_so_far('pi_late') = 0
  and (select count(*) = 2 from public.payments where refund_for = 'pi_late')
  and (select refunded_at is null and refund_id is null
    and refund_status = 'failed' from public.signups where id = :'LF_S'));
select pg_temp.fails('...nor be reported to an admin as a refund that worked',
  format('select public.record_payment_refund(%L, ''re_late'', 750)', :'lf_pay'), 'This refund failed', 'postgres');
select pg_temp.chk('late refund failure: it is not sent to the same card again, by the hourly job or Send refunds now',
  not exists (select 1 from public.refunds_due()) and public.request_refund_send() is null);
select pg_temp.late_problem('re_late') as lf_problem \gset
select pg_temp.chk('late refund failure: the problems list says who is owed what, why, and what to do',
  :'lf_problem'::jsonb ->> 'level' = 'bad' and :'lf_problem'::jsonb ->> 'kind' = 'refund_returned'
  and :'lf_problem'::jsonb ->> 'payment_intent' = 'pi_late'
  and :'lf_problem'::jsonb ->> 'message' =
    'Lou Late did not get a $7.50 refund for "Practice at Late Pool": the card has expired or was canceled. '
    || 'It is not sent again by itself. Refund it from Payments, as account credit or to the card again.');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...and not as one the app is still trying',
  not public.coach_problems() @> '[{"kind": "refund_failed"}]'
    and not exists (select 1 from public.coach_refunds_due()));
select public.coach_refund_as_credit(:'lf_pay', 500, '');
select pg_temp.chk('late refund failure: after part of it is given as credit, the rest is still listed',
  pg_temp.late_problem('re_late') ->> 'message' like 'Lou Late did not get a $2.50 refund%');
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_refund_as_credit(:'lf_pay', 250, '');
select pg_temp.chk('...and once it is all given back, it leaves the list and nothing more is due',
  pg_temp.late_problem('re_late') is null and not exists (select 1 from public.refunds_due()));

-- A coach's part refund fails, then the player cancels in time: the cancellation's own refund is still sent, once.
insert into public.practices (title, starts_at, ends_at) values ('Second Late Pool', now() + interval '21 days',
  now() + interval '21 days 2 hours') returning id as lf_p2 \gset
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'LF_S2', :'lf_p2', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late2');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'LF_S2', 'drop_in', 'Practice at Second Late Pool', 1500, 'pi_late2');
select id as lf_pay2 from public.payments where stripe_id = 'pi_late2' \gset
select public.record_payment_refund(:'lf_pay2', 're_part', 500);
select public.record_refund_failed('re_part', 'pi_late2', 500, 'declined', '{}');
select pg_temp.chk('late refund failure: a failed part refund leaves the spot alone',
  (select status = 'confirmed' and refunded_at is null
    and refund_status is null from public.signups where id = :'LF_S2')
  and pg_temp.late_problem('re_part') ->> 'message' like '%did not get a $5 refund%: the bank declined it.%');
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), refund_pct = 100 where id = :'LF_S2';
select pg_temp.chk('...and if they then cancel in time, the whole price is due and is sent',
  (select amount_cents = 1500 from public.refunds_due(:'LF_S2')));
select public.record_refund(:'LF_S2', 're_full', 1500, true);
select pg_temp.chk('...which settles the failed part refund too', pg_temp.late_problem('re_part') is null);
select public.record_refund_failed('re_full', 'pi_late2', 1500, 'lost_or_stolen_card', '{}');
select pg_temp.chk('...but if that one fails, it is not sent again',
  not exists (select 1 from public.refunds_due(:'LF_S2')));
-- An admin tries the card again and that fails as well.
select public.record_payment_refund(:'lf_pay2', 're_again', 1500);
select pg_temp.chk('late refund failure: refunding the card again settles it', pg_temp.late_problem('re_full') is null
  and (select refunded_at is not null from public.signups where id = :'LF_S2'));
select public.record_refund_failed('re_again', 'pi_late2', 1500, 'lost_or_stolen_card', '{}');
select pg_temp.chk('...and if that fails too, the $15 is listed once, not once per attempt',
  pg_temp.late_problem('re_again') ->> 'message' like
    'Lou Late did not get a $15 refund%: the card was lost or stolen.%'
  and pg_temp.late_problem('re_full') is null and pg_temp.late_problem('re_part') is null);
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_review_money_problem('re_again', 'Paid them back in cash');
select pg_temp.chk('late refund failure: an admin who paid them back another way marks it as looked at, and it stays'
    ' off the list',
  pg_temp.late_problem('re_again') is null and pg_temp.late_problem('re_full') is null
    and not exists (select 1 from public.refunds_due(:'LF_S2')));

-- Stripe's event can come before the app recorded the refund (its reply was lost).
insert into public.practices (title, starts_at, ends_at) values ('Third Late Pool', now() + interval '22 days',
  now() + interval '22 days 2 hours') returning id as lf_p3 \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent) values
  (:'lf_p3', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late3') returning id as lf_s3 \gset
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'lf_s3', 'drop_in', 'Practice at Third Late Pool', 1500, 'pi_late3');
update public.signups set status = 'cancelled', cancelled_at = now() - interval '1 hour',
  refund_pct = 100 where id = :'lf_s3';
select public.record_refund_failed('re_unrecorded', 'pi_late3', 1500, 'charge_for_pending_refund_disputed', '{}');
select pg_temp.chk('late refund failure: one the app had not recorded yet is listed, and not sent again',
  public.refunded_so_far('pi_late3') = 0 and not exists (select 1 from public.refunds_due(:'lf_s3')));
select pg_temp.chk('...and when the player disputed the payment, the admin is told not to pay them twice',
  pg_temp.late_problem('re_unrecorded') ->> 'message' =
    'Lou Late did not get a $15 refund for "Practice at Third Late Pool": they disputed the payment with their bank. '
    || 'Settle the dispute in Stripe before refunding it, or they could get the money twice.');

-- Memberships: an invoice, whose refunds are matched by its payment intent.
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent) values
  (:'LF', 'membership', 'Monthly membership', 6000, 'in_late', 'pi_in_late') returning id as lf_mem \gset
select public.record_refund_for_intent('pi_in_late', 're_mem', 6000);
select pg_temp.fails('late refund failure: a refunded membership payment has nothing left to refund',
  format('select public.coach_refund_plan(%L, %L, 6000)', :'lf_mem', :'SC_ADMIN'), 'left to refund', 'postgres');
select public.record_refund_failed('re_mem', 'pi_in_late', 6000, 'canceled', '{}');
select pg_temp.chk('...until Stripe says the refund was canceled: then all of it can be refunded again',
  public.coach_refund_plan(:'lf_mem', :'SC_ADMIN', 6000) ->> 'payment_intent' = 'pi_in_late'
  and pg_temp.late_problem('re_mem') ->> 'message' like
    'Lou Late did not get a $60 refund for "Monthly membership": it was canceled in Stripe.%');

-- A pack already refunded: its sessions are gone, so only the card share is still owed.
select id as lf_rb_pay from public.payments where stripe_id = 'pi_pack_rb' \gset
select public.record_refund_failed('re_pack_rb', 'pi_pack_rb', 3750, 'unknown', '{}');
select pg_temp.chk('late refund failure: a refunded pack stays refunded, without the sessions, but no longer says the'
    ' card got its share',
  (select status = 'refunded' and refund_cents = 0 and refund_credit_cents = 1125
    and stripe_refund_id is null from public.pack_purchases where id = :'rb_pack')
  and public.credits_left(:'rb_credit') = 1 and public.refunded_so_far('pi_pack_rb') = 0);
select pg_temp.chk('...and is on the problems list', pg_temp.late_problem('re_pack_rb') ->> 'message'
  like 'Pack Refund did not get a $37.50 refund for "Bootcamp 4-pack: Refund test": the bank did not say why. It is'
      ' not sent again by itself. Refund it from Payments%');
select pg_temp.fails('late refund failure: an admin can give back what failed and no more, although the pack cost $50',
  format('select public.coach_refund_plan(%L, %L, 3751)', :'lf_rb_pay', :'SC_ADMIN'), 'Only $37.50', 'postgres');
select pg_temp.chk('...to the card again', public.coach_refund_plan(:'lf_rb_pay', :'SC_ADMIN',
  3750) ->> 'payment_intent' = 'pi_pack_rb');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...with the amount for the refund dialog', public.coach_pack_refund_quote(null,
  :'lf_rb_pay') ->> 'failed_cents' = '3750');
select pg_temp.fails('...or as account credit', format('select public.coach_refund_as_credit(%L, 3751, '''')',
  :'lf_rb_pay'), 'Only $37.50');
select public.coach_refund_as_credit(:'lf_rb_pay', 3750, '');
select pg_temp.chk('...after which it is settled', pg_temp.late_problem('re_pack_rb') is null);
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...with nothing more to give back', public.coach_pack_refund_quote(null,
  :'lf_rb_pay') ->> 'failed_cents' = '0');
select pg_temp.fails('...this way', format('select public.coach_refund_as_credit(%L, 1, '''')', :'lf_rb_pay'),
  'Refund a bootcamp pack with its own Refund');
select pg_temp.as_user(null);

-- A pack whose refund fails before it is finished: the sessions were only set aside, so they are the player's again.
update public.settings set pack_bootcamp = 'Late test';
select public.start_pack_purchase(:'LF') ->> 'id' as lf_pack \gset
select amount_cents as lf_pack_paid from public.pack_purchases where id = :'lf_pack' \gset
select public.complete_pack_purchase(:'lf_pack', 'pi_pack_late', 'cs_pack_late', :lf_pack_paid, null);
select public.pack_refund_plan(:'lf_pack', :'SC_ADMIN') ->> 'idempotency_key' as lf_key \gset
select public.record_refund_for_intent('pi_pack_late', 're_pack_late', :lf_pack_paid);
select public.record_refund_failed('re_pack_late', 'pi_pack_late', :lf_pack_paid, 'declined',
  jsonb_build_object('kind', 'pack', 'pack_refund_key', :'lf_key'));
select pg_temp.chk('late refund failure: a pack refund still in progress is called off, and the sessions can be booked',
  (select status = 'paid' and refund_planned_at is null from public.pack_purchases where id = :'lf_pack')
  and public.credit_for(:'LF', 'bootcamp',
    now() + interval '3 days') is not null and public.refunded_so_far('pi_pack_late') = 0);
select pg_temp.chk('...and the admin is told to start it again', pg_temp.late_problem('re_pack_late') ->> 'message'
  = 'Lou Late did not get a ' || public.fmt_money(:lf_pack_paid) ||
    ' refund for "Bootcamp 4-pack: Late test": the bank declined it. '
    || 'They still have the pack and its unused sessions. To refund it, start again from Payments.');
select pg_temp.fails('...by refunding the pack, not an amount', format('select public.coach_refund_plan(%L, %L, 100)',
  (select id from public.payments where stripe_id = 'pi_pack_late'), :'SC_ADMIN'),
    'Refund a bootcamp pack with its own Refund', 'postgres');
select public.pack_refund_plan(:'lf_pack', :'SC_ADMIN');
select pg_temp.fails('...and a late reply about the failed refund cannot finish the new one',
  format('select public.record_pack_refund(%L, %L, ''re_pack_late'', %s)', :'lf_pack', :'SC_ADMIN', :lf_pack_paid),
    'This refund failed', 'postgres');
select public.record_pack_refund(:'lf_pack', :'SC_ADMIN', 're_pack_late2', :lf_pack_paid);
select pg_temp.chk('...and refunding it again settles it', pg_temp.late_problem('re_pack_late') is null
  and (select status = 'refunded' from public.pack_purchases where id = :'lf_pack')
    and public.refunded_so_far('pi_pack_late') = :lf_pack_paid);

-- A membership or pack payment the app turned down was refunded without being recorded, so nothing here says who paid.
select public.record_refund_failed('re_refused', 'pi_refused', 13500, 'declined', '{"kind": "membership_once"}');
select pg_temp.chk('late refund failure: the refund of a payment the app turned down is listed, to look up in Stripe',
  pg_temp.late_problem('re_refused') ->> 'message' = 'A $135 refund did not go through: the bank declined it. '
    || 'The app has no record of that payment, so open it in Stripe to see who it was for and refund it there.'
  and pg_temp.late_problem('re_refused') ->> 'payment_intent' = 'pi_refused'
  and public.record_refund_failed('re_refused', 'pi_refused', 13500, 'declined',
    '{"kind": "membership_once"}') = '{"known": true, "already": true}');
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_review_money_problem('re_refused', 'Refunded in Stripe');
select pg_temp.chk('...until an admin marks it as looked at', pg_temp.late_problem('re_refused') is null);
select pg_temp.as_user(null);


-- Checkout and refund outcomes (apply after the historical rule tests above).
\i supabase/migrations/20261219185000_coach_charge_attempts.sql
\i supabase/migrations/20261219190000_teamup_import_review_fixes.sql
\i supabase/migrations/20261219191000_checkout_refund_integrity.sql

insert into public.practices(title, starts_at, ends_at, opens_at, cancel_by)
  values ('Checkout outcome test', now() + interval '40 days 37 minutes', now() + interval '40 days 2 hours 37 minutes',
          now(), now() + interval '39 days') returning id as co_practice \gset
insert into public.signups(practice_id, user_id, role, status, paid_via, amount_cents, owed_since)
  values (:'co_practice', :'LF', 'field', 'confirmed', null, 1500, now()) returning id as co_signup \gset
select pg_temp.as_user(:'LF');
select pg_temp.chk('unpaid coach-added signup has no card refund quote',
  public.my_cancellation_quote(:'co_signup') ->> 'pct' = '0'
  and public.my_cancellation_quote(:'co_signup') ->> 'amount_cents' = '0'
  and public.my_cancellation_quote(:'co_signup') ->> 'text' like 'This spot has no card refund%');
select pg_temp.as_user(null);
select pg_temp.fails('cancellation asks for a new quote if the signup changed',
  format('select public.cancel_signup_with_quote(%L,%L,%L)', :'co_signup', :'LF', '{"status":"pending"}'),
  'The cancellation details changed', 'postgres');
select pg_temp.chk('a stale cancellation quote leaves the signup untouched',
  (select status = 'confirmed' from public.signups where id = :'co_signup'));
select public.save_signup_checkout(:'co_signup', 'cs_exact_old', null);
select public.save_signup_checkout(:'co_signup', 'cs_exact_new', null);
insert into public.payments(user_id, signup_id, kind, description, amount_cents, stripe_id, checkout_session_id)
  values (:'LF', :'co_signup', 'drop_in', 'Exact checkout', 1500, 'pi_exact_new', 'cs_exact_new');
update public.signups set paid_via = 'stripe', owed_since = null, stripe_payment_intent = 'pi_exact_new'
  where id = :'co_signup';
select pg_temp.as_user(:'LF');
select pg_temp.chk('a different checkout for the same signup is not reported confirmed',
  public.checkout_status('practice', 'cs_exact_old') ->> 'status' = 'processing'
  and public.checkout_status('practice', 'cs_exact_new') ->> 'status' = 'confirmed');
select pg_temp.as_user(null);
insert into public.payments(user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', :'co_signup', 'refund', 'refund', -1500, 're_exact', 'pi_exact_new'),
         (:'LF', :'co_signup', 'refund', 'failed refund', 1500, 're_exact-failed', 'pi_exact_new');
update public.signups set status = 'cancelled' where id = :'co_signup';
select pg_temp.as_user(:'LF');
select pg_temp.chk('a failed refund reversal is netted for both exact and legacy signup URLs',
  public.checkout_status('practice', 'cs_exact_new') ->> 'status' = 'failed'
  and public.checkout_status('practice', :'co_signup') ->> 'status' = 'failed');
select pg_temp.as_user(null);
insert into public.membership_checkout_attempts(session_id, user_id, status)
  values ('cs_annual_early_event', :'LF', 'processing');
select public.update_checkout_refund_state('re_early_event', 'succeeded');
select public.record_membership_checkout_refund('cs_annual_early_event', 're_early_event', 'pending');
select pg_temp.as_user(:'LF');
select pg_temp.chk('an early refund event survives a later pending Checkout response',
  public.checkout_status('membership', 'cs_annual_early_event') ->> 'status' = 'refunded');
select pg_temp.as_user(null);
insert into public.membership_checkout_attempts(session_id, user_id, status)
  values ('cs_annual_outcome', :'LF', 'confirmed');
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, checkout_session_id)
  values (:'LF', 'membership', 'Annual', 60000, 'pi_annual_outcome', 'cs_annual_outcome');
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', 'refund', 'Annual refund', -60000, 're_annual_outcome', 'pi_annual_outcome');
select pg_temp.as_user(:'LF');
select pg_temp.chk('refunded annual checkout is not confirmed',
  public.checkout_status('membership', 'cs_annual_outcome') ->> 'status' = 'refunded');
select pg_temp.as_user(null);
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', 'refund', 'Annual refund failed', 60000, 're_annual_outcome-failed', 'pi_annual_outcome');
select pg_temp.as_user(:'LF');
select pg_temp.chk('failed annual refund does not appear refunded',
  public.checkout_status('membership', 'cs_annual_outcome') ->> 'status' = 'confirmed');
select pg_temp.as_user(null);

\echo CHECKOUT REFUND DB TESTS PASSED

-- A saved-card attempt pins its Stripe request until a definitive failure or completion.
insert into auth.users(id, email, raw_user_meta_data)
values ('d332c77a-92e4-4a43-92f0-04be23890001', 'attempt@example.test', '{"full_name":"Attempt Test"}');
update public.profiles set stripe_customer_id = 'cus_attempt', card_charge_ok_at = now()
where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
insert into public.practices(title, starts_at, ends_at, opens_at, cancel_by)
values ('Attempt test', now() - interval '100 days', now() - interval '100 days' + interval '1 hour',
  now() - interval '101 days', now() - interval '100 days')
returning id as cc_practice \gset
insert into public.signups(practice_id, user_id, role, status, paid_via, amount_cents, owed_since)
values (:'cc_practice', 'd332c77a-92e4-4a43-92f0-04be23890001', 'field', 'confirmed', null, 1500, now())
returning id as cc_signup \gset
select pg_temp.fails('saved-card reservation is service only',
  format('select public.reserve_coach_charge(%L, %L, ''cus_attempt'', ''pm_one'', ''visa 4242'')', :'cc_signup',
    :'SC_ADMIN'),
  'permission denied');
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_one',
  'visa 4242') -> 'attempt' ->> 'id' as cc_attempt \gset
select pg_temp.chk('saved-card reservation persists its parameters and key',
  (select params->>'payment_method' = 'pm_one' and params->>'amount' = '1500' and actor = :'SC_ADMIN'
          and idempotency_key like 'coach-charge-%' from public.coach_charge_attempts where id = :'cc_attempt'));
select pg_temp.chk('a competing reservation cannot change the pending request',
  public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_changed', 'pm_two',
    'amex 0005') -> 'attempt' ->> 'id' = :'cc_attempt'
  and (select params->>'payment_method' = 'pm_one' from public.coach_charge_attempts where id = :'cc_attempt'));
select public.close_coach_charge(:'cc_attempt', 'failed');
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_two',
  'amex 0005') -> 'attempt' ->> 'id' as cc_retry \gset
select pg_temp.chk('a definitive failure permits a new key',
  :'cc_retry' <> :'cc_attempt' and
  (select a.idempotency_key <> b.idempotency_key from public.coach_charge_attempts a, public.coach_charge_attempts b
   where a.id = :'cc_attempt' and b.id = :'cc_retry'));
select public.finish_coach_charge(:'cc_retry', 'pi_attempt_test', 1500, null);
select public.finish_coach_charge(:'cc_retry', 'pi_attempt_test', 1500, null);
select pg_temp.chk('completion and its original coach activity are recorded once',
  (select state = 'completed' from public.coach_charge_attempts where id = :'cc_retry')
  and (select count(*) = 1 and min(actor::text) = :'SC_ADMIN' from public.activity_log
       where action = 'card_charged' and details->>'signup_id' = :'cc_signup'));
\echo COACH CHARGE DB TESTS PASSED

-- TeamUp staged import review fixes.
select pg_temp.chk('TeamUp legacy import RPC is unavailable to authenticated callers',
  not has_function_privilege('authenticated',
    'public.coach_teamup_import(text,jsonb,boolean,text)', 'execute'));
select pg_temp.as_user(:'D');
select pg_temp.fails('TeamUp legacy import RPC cannot bypass staged publication',
  'select public.coach_teamup_import(''customer_list'', ''[]''::jsonb)', 'permission denied');
select pg_temp.fails('TeamUp manifest rejects a fractional row count',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":1.5,'
      '"chunk_count":1}]'::jsonb)$q$,
  'invalid row or chunk counts');
select pg_temp.fails('TeamUp manifest rejects an inconsistent chunk count',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":501,'
      '"chunk_count":1}]'::jsonb)$q$,
  'invalid chunk count');
select pg_temp.fails('TeamUp manifest rejects duplicate report kinds',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0},{"kind":"customer_list","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb)$q$,
  'Only one customer_list');
select pg_temp.fails('TeamUp validates header-only reports on the server',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Wrong Name","Wrong Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb)$q$,
  'there is no "Full Name" column');

update teamup.import_worker_config set available = false where singleton;
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb) as tu_unavailable_run \gset
select pg_temp.fails('TeamUp refuses to queue when its background worker is unavailable',
  format('select public.coach_teamup_import_publish(%L)', :'tu_unavailable_run'),
  'publication worker is unavailable');
select pg_temp.chk('unavailable TeamUp worker leaves the staged run unchanged',
  (select status = 'staging' from teamup.import_runs where id = :'tu_unavailable_run'));
select public.coach_teamup_import_fail(:'tu_unavailable_run', 'worker unavailable test');
update teamup.import_worker_config set available = true, last_worker_run_at = clock_timestamp() where singleton;

insert into teamup.account_credits(email, customer_name, created, amount_cents, balance_cents, memo)
values ('zero-report@example.test', 'Zero Report', '2026-12-19', 1500, 0, 'replace check');
select public.coach_teamup_import_begin(
  '[{"kind":"account_credits","file":"credits.csv","columns":["Balance","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb) as tu_empty_run \gset
select public.coach_teamup_import_publish(:'tu_empty_run') as tu_empty_publish \gset
select pg_temp.chk('an empty account-credit report queues without replacing data in the request',
  (:'tu_empty_publish'::jsonb ->> 'status') = 'queued'
  and (select count(*) = 1 from teamup.account_credits where email = 'zero-report@example.test'));
update teamup.import_worker_config set last_worker_run_at=clock_timestamp() - interval '8 minutes' where singleton;
select pg_temp.chk('a queued import exposes a stale TeamUp worker heartbeat',
  (public.coach_teamup_import_status(:'tu_empty_run')->>'worker_stalled')::boolean);
select public.coach_teamup_import_begin(
  '[{"kind":"account_credits","columns":["Balance","Email"],"row_count":0,"chunk_count":0}]') as tu_stalled_run \gset
select pg_temp.fails('a stalled worker refuses new TeamUp publication requests',
  format('select public.coach_teamup_import_publish(%L)', :'tu_stalled_run'), 'worker is unavailable');
select pg_temp.chk('an already queued import can still be queried without changing it',
  public.coach_teamup_import_publish(:'tu_empty_run')->>'status' = 'queued');
select public.coach_teamup_import_fail(:'tu_stalled_run','worker stale test');
select public.process_teamup_import_queue();
select public.coach_teamup_import_status(:'tu_empty_run') as tu_empty_status \gset
select pg_temp.chk('the atomic worker replaces an empty report and records zero rows',
  (select count(*) = 0 from teamup.account_credits where email = 'zero-report@example.test')
  and (:'tu_empty_status'::jsonb -> 'files' -> 0 ->> 'rows')::int = 0
  and (:'tu_empty_status'::jsonb ->> 'status') = 'published'
  and teamup.import_worker_healthy()
  and (select status = 'published' from teamup.import_runs where id = :'tu_empty_run'));
select pg_temp.chk('published TeamUp reports discard their staged chunks',
  not exists (select 1 from teamup.import_chunks where run_id = :'tu_empty_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_invalid_run \gset
select pg_temp.fails('TeamUp chunk validation reports a missing required column',
  format('select public.coach_teamup_import_chunk(%L, ''customer_list'', 0, ''[{"Full Name":"Missing Email"}]''::jsonb,'
      ' ''customers.csv'')',
    :'tu_invalid_run'), 'there is no "Email" column');
select pg_temp.fails('TeamUp chunk validation reports a row-count mismatch',
  format('select public.coach_teamup_import_chunk(%L, ''customer_list'', 0, ''[{"Full Name":"First",'
      '"Email":"first@example.test"},{"Full Name":"Second","Email":"second@example.test"}]''::jsonb,'
      ' ''customers.csv'')',
    :'tu_invalid_run'), 'has 2 rows; expected 1');
select public.coach_teamup_import_chunk(:'tu_invalid_run', 'customer_list', 0,
  '[{"Full Name":"Failed Staging","Email":"failed-staging@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_fail(:'tu_invalid_run', 'test failure');
select pg_temp.chk('failed TeamUp imports immediately discard staged personal data',
  (select status = 'failed' from teamup.import_runs where id = :'tu_invalid_run')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_invalid_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,"chunk_count":1},'
      '{"kind":"account_credits","file":"credits.csv","columns":["Email","Balance"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_atomic_run \gset
select public.coach_teamup_import_chunk(:'tu_atomic_run', 'customer_list', 0,
  '[{"Full Name":"Atomic Rollback","Email":"atomic-rollback@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_chunk(:'tu_atomic_run', 'account_credits', 0,
  '[{"Email":"atomic-rollback@example.test","Balance":"$15.00"}]'::jsonb, 'credits.csv');
update teamup.import_chunks set
  rows = '[{"Email":"atomic-rollback@example.test","Wrong":"$15.00"}]'::jsonb,
  digest = md5('[{"Email":"atomic-rollback@example.test","Wrong":"$15.00"}]'::jsonb::text)
where run_id = :'tu_atomic_run' and kind = 'account_credits';
select public.coach_teamup_import_publish(:'tu_atomic_run');
select public.process_teamup_import_queue();
select public.coach_teamup_import_status(:'tu_atomic_run') as tu_atomic_status \gset
select pg_temp.chk('a failed TeamUp report rolls back earlier reports and clears all staged chunks',
  (:'tu_atomic_status'::jsonb ->> 'status') = 'failed'
  and not exists (select 1 from teamup.customers where email = 'atomic-rollback@example.test')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_atomic_run'));

create function testkit.cancel_teamup_customer() returns trigger language plpgsql as $$
begin
  if new.email = 'query-cancel@example.test' then
    raise exception 'test query cancellation' using errcode = '57014';
  end if;
  return new;
end $$;
create trigger test_cancel_teamup_customer before insert on teamup.customers
  for each row execute function testkit.cancel_teamup_customer();
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_cancel_run \gset
select public.coach_teamup_import_chunk(:'tu_cancel_run', 'customer_list', 0,
  '[{"Full Name":"Cancelled Publish","Email":"query-cancel@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_publish(:'tu_cancel_run');
select public.process_teamup_import_queue();
drop trigger test_cancel_teamup_customer on teamup.customers;
select public.coach_teamup_import_status(:'tu_cancel_run') as tu_cancel_status \gset
select pg_temp.chk('a query-cancelled TeamUp publication is failed safely, not left queued for endless retries',
  (:'tu_cancel_status'::jsonb ->> 'status') = 'failed'
  and :'tu_cancel_status'::jsonb ->> 'failure' like 'The database cancelled publication%'
  and not exists (select 1 from teamup.customers where email = 'query-cancel@example.test')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_cancel_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_stale_run \gset
select public.coach_teamup_import_chunk(:'tu_stale_run', 'customer_list', 0,
  '[{"Full Name":"Stale Staging","Email":"stale-staging@example.test"}]'::jsonb, 'customers.csv');
update teamup.import_runs set created_at = now() - interval '2 days' where id = :'tu_stale_run';
select public.prune_teamup_imports();
select pg_temp.chk('abandoned TeamUp imports and their chunks expire after one day',
  not exists (select 1 from teamup.import_runs where id = :'tu_stale_run')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_stale_run'));
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_older \gset
select public.coach_teamup_import_chunk(:'tu_older', 'customer_list', 0,
  '[{"Full Name":"Earlier Upload","Email":"earlier-upload@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_newer \gset
select public.coach_teamup_import_chunk(:'tu_newer', 'customer_list', 0,
  '[{"Full Name":"Latest Upload","Email":"latest-upload@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_publish(:'tu_newer');
select public.process_teamup_import_queue();
select public.coach_teamup_import_publish(:'tu_older');
select public.process_teamup_import_queue();
select pg_temp.chk('a later-published report keeps an older staged report from replacing it',
  (select status = 'published' from teamup.import_runs where id = :'tu_newer')
  and (select status = 'failed' from teamup.import_runs where id = :'tu_older')
  and exists (select 1 from teamup.customers where email = 'latest-upload@example.test')
  and not exists (select 1 from teamup.customers where email = 'earlier-upload@example.test'));
select pg_temp.chk('TeamUp atomic publication has an extended statement timeout',
  (select coalesce(array_to_string(proconfig, ','), '') like '%statement_timeout=5min%'
   from pg_proc where oid = 'teamup.publish_import(uuid)'::regprocedure));
select pg_temp.as_user(null);
\echo TEAMUP IMPORT DB TESTS PASSED

-- A pending saved-card attempt can be recovered, but must not authorize a new charge.
update public.signups set paid_via = null, owed_since = now(), stripe_payment_intent = null where id = :'cc_signup';
update public.profiles set card_charge_ok_at = now() where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_safety',
  'visa 4242') -> 'attempt' ->> 'id'
  as cc_safety_attempt \gset
update public.profiles set card_charge_ok_at = null where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
select pg_temp.chk('pending coach attempt reports revoked consent without discarding the attempt',
  (select public.coach_charge_terms(:'cc_signup', :'SC_ADMIN') ->> 'eligibility_problem' like 'They have not allowed%')
  and (select state = 'pending' from public.coach_charge_attempts where id = :'cc_safety_attempt'));
select pg_temp.chk('non-admin cannot inspect a pending coach attempt',
  public.coach_charge_terms(:'cc_signup', :'LF') = '{"problem":"Coaches only."}'::jsonb);
update public.signups set paid_via = 'manual', owed_since = null where id = :'cc_signup';
select pg_temp.chk('pending coach attempt reports an already settled signup',
  public.coach_charge_terms(:'cc_signup', :'SC_ADMIN') ->> 'eligibility_problem' = 'Nothing is owed for that spot.'
  and (select state = 'pending' from public.coach_charge_attempts where id = :'cc_safety_attempt'));
\echo COACH CHARGE SAFETY DB TESTS PASSED

-- Checkout retry data is removed on account closure and from aged reservations.
insert into auth.users (id,email,raw_user_meta_data)
values ('1bf00000-0000-0000-0000-000000000001','booking-privacy@example.test','{"full_name":"Booking Privacy"}');
insert into public.pack_purchases(user_id,bootcamp,price_cents,amount_cents,status)
values ('1bf00000-0000-0000-0000-000000000001','Retention Test',6500,6500,'pending')
returning id as bp_private \gset
select public.reserve_booking_checkout('pack', :'bp_private',
  '{"customer":"cus_private","payment_intent_data":{"receipt_email":"booking-privacy@example.test"}}') ->> 'id' as
    bp_private_res \gset
select pg_temp.chk('a pending unresolved request has the data necessary for a Stripe retry',
  (select params#>>'{payment_intent_data,receipt_email}'='booking-privacy@example.test'
   from public.booking_checkout_reservations where booking_id=:'bp_private'));
select public.close_account('1bf00000-0000-0000-0000-000000000001');
select pg_temp.chk('closing the account removes its pending Checkout request and blocks stale recreation',
  not exists (select 1 from public.booking_checkout_reservations where booking_id=:'bp_private')
  and public.reserve_booking_checkout('pack', :'bp_private','{"customer":"cus_private"}')->>'problem' is not null
  and not public.save_booking_checkout('pack', :'bp_private', :'bp_private_res', 'cs_closed'));

select public.reserve_booking_checkout('practice', :'co_signup', '{"customer":"cus_old_reservation"}')
  ->> 'id' as bp_aged \gset
update public.booking_checkout_reservations set created_at=clock_timestamp() - interval '25 hours'
 where booking_id=:'co_signup';
select public.prune_booking_checkout_requests();
select pg_temp.chk('aged booking requests retain reconciliation references without Stripe request data',
  (select params is null and id=:'bp_aged' and stripe_customer_id='cus_old_reservation'
   from public.booking_checkout_reservations where booking_id=:'co_signup'));

\i supabase/migrations/20261219223518_mark_failure_first_signup_refunds.sql
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by)
values ('Failure-first refund',now()+interval '61 days',now()+interval '61 days 1 hour',now()-interval '1 day',
        now()+interval '60 days',now()+interval '60 days')
returning id as ff_practice \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'ff_practice', :'LF', 'field','confirmed','stripe',1500,'pi_failure_first')
returning id as ff_signup \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'LF',:'ff_signup','drop_in','Failure-first refund',1500,'pi_failure_first');
select public.cancel_signup_db(:'ff_signup',:'LF');
select pg_temp.chk('failure-first starts as a refund obligation', (select refunded_at is null
  and refund_status is null and refund_owed_cents=1500 from public.signups where id=:'ff_signup'));
select public.record_refund_failed('re_failure_first','pi_failure_first',1500,'declined','{}');
select public.record_refund(:'ff_signup','re_failure_first',1500,true);
select public.record_refund_failed('re_failure_first','pi_failure_first',1500,'declined','{}');
select pg_temp.chk('failure before the refund record is shown to the player without scheduling another attempt',
  (select status='cancelled' and refunded_at is null and refund_status='failed' and refund_tries=0
   from public.signups where id=:'ff_signup')
  and public.refunded_so_far('pi_failure_first')=0
  and (select count(*)=2 from public.payments where refund_for='pi_failure_first')
  and not exists (select 1 from public.refunds_due() where signup_id=:'ff_signup' and not failed));

\i supabase/migrations/20261219223959_practice_card_summaries.sql
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'ff_practice',:'LF','field','waitlist',now()-interval '1 minute'),
  (:'ff_practice',:'SC_ADMIN','field','waitlist',now());
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a compact practice summary preserves authoritative counts and only the caller’s waitlist position',
  (select practice_id=:'ff_practice' and field_taken=0 and field_waitlist=2
    and preview='[]'::jsonb and my_waitlist_place=2 from public.practice_card_summaries(array[:'ff_practice'::uuid]))
  and not has_function_privilege('anon','public.practice_card_summaries(uuid[])','execute'));
select pg_temp.as_user(null);

\i supabase/migrations/20261219230157_scope_walk_in_player_lookup.sql
\i supabase/migrations/20261219233500_coach_charge_refund_status.sql
\i supabase/migrations/20261219234300_guard_checkout_credit.sql
\i supabase/migrations/20261219235400_reconcile_expired_pack_checkouts.sql

-- Expired pack Checkout reconciliation is tested only after its reservation and reconciliation migrations exist.
\set BP_R 20310000-0000-0000-0000-0000000000a5
\set BP_R2 20310000-0000-0000-0000-0000000000a6
\set BP_R3 20310000-0000-0000-0000-0000000000a7
\set BP_R4 20310000-0000-0000-0000-0000000000a8
\set BP_R5 20310000-0000-0000-0000-0000000000a9
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP_R', 'rob.reconcile@x.com', '{"full_name":"Rob Reconcile"}'),
  (:'BP_R2', 'rue.reconcile@x.com', '{"full_name":"Rue Reconcile"}'),
  (:'BP_R3', 'ray.other-bootcamp@x.com', '{"full_name":"Ray Other Bootcamp"}'),
  (:'BP_R4', 'ren.refunded@x.com', '{"full_name":"Ren Refunded"}'),
  (:'BP_R5', 'ria.refund-failed@x.com', '{"full_name":"Ria Refund Failed"}');
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_R', 2000, 'added', 'reconcile test');
select public.start_pack_purchase(:'BP_R') as bp_r \gset
select (public.reserve_booking_checkout('pack', (:'bp_r'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile","line_items":[{"price_data":{"unit_amount":4500}}]}') ->> 'id') as bp_r_res \gset
update public.pack_purchases set hold_expires_at = now() - interval '1 minute'
  where id = (:'bp_r'::jsonb ->> 'id')::uuid;
select public.expire_holds();
select pg_temp.chk('expired pack hold with a reserved Checkout stays pending and keeps its credit reserved',
  (select status = 'pending'
    and credit_cents = 2000 from public.pack_purchases where id = (:'bp_r'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_R') = 0);
select public.start_pack_purchase(:'BP_R') as bp_r_retry \gset
select pg_temp.chk('an expired unresolved Checkout blocks a replacement purchase and credit-only checkout',
  :'bp_r_retry'::jsonb ->> 'id' = :'bp_r'::jsonb ->> 'id'
  and (:'bp_r_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R')
  and public.account_balance(:'BP_R') = 0);
select public.reserve_booking_checkout('pack', (:'bp_r'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile","line_items":[{"price_data":{"unit_amount":4500}}]}') as bp_r_blocked_reserve \gset
select pg_temp.chk('reserve cannot create a fresh Checkout after the pack hold expires',
  :'bp_r_blocked_reserve'::jsonb ->> 'problem' = 'This pack is no longer waiting for payment.');
select public.finish_expired_pack_checkout((:'bp_r'::jsonb ->> 'id')::uuid, :'bp_r_res'::uuid, 'cs_recovered')
  as bp_r_reconciled \gset
select pg_temp.chk('an unsaved recovered Stripe session is retained as historical audit data after reconciliation',
  :'bp_r_reconciled'::boolean
  and (select status = 'cancelled' and credit_cents = 0 and stripe_session_id = 'cs_recovered'
         and checkout_reconciled_at is not null
       from public.pack_purchases where id = (:'bp_r'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_R') = 2000
  and not exists (select 1 from public.booking_checkout_reservations
                  where kind = 'pack' and booking_id = (:'bp_r'::jsonb ->> 'id')::uuid));
select public.start_pack_purchase(:'BP_R') as bp_r_replacement \gset
select pg_temp.chk('after reconciliation the replacement uses the returned credit only once',
  (:'bp_r_replacement'::jsonb ->> 'id') <> (:'bp_r'::jsonb ->> 'id')
  and (:'bp_r_replacement'::jsonb ->> 'credit_cents')::int = 2000
  and (:'bp_r_replacement'::jsonb ->> 'amount_cents')::int = 4500
  and public.account_balance(:'BP_R') = 0);
update public.pack_purchases set status = 'cancelled' where user_id = :'BP_R';

-- A cron run before the fix may already have cancelled a purchase while its Checkout reservation remained.
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_R2', 1500, 'added', 'old cron test');
select public.start_pack_purchase(:'BP_R2') as bp_r2 \gset
select (public.reserve_booking_checkout('pack', (:'bp_r2'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile_old","line_items":[{"price_data":{"unit_amount":5000}}]}') ->> 'id') as bp_r2_res \gset
update public.pack_purchases set status = 'cancelled', hold_expires_at = null
  where id = (:'bp_r2'::jsonb ->> 'id')::uuid;
update public.pack_purchases set stripe_session_id = 'cs_old_reconcile'
  where id = (:'bp_r2'::jsonb ->> 'id')::uuid;
select public.start_pack_purchase(:'BP_R2') as bp_r2_retry \gset
select pg_temp.chk('a previously cron-cancelled purchase with an unresolved Checkout still blocks replacement',
  :'bp_r2_retry'::jsonb ->> 'id' = :'bp_r2'::jsonb ->> 'id'
  and (:'bp_r2_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and public.account_balance(:'BP_R2') = 1500
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R2'));
select pg_temp.chk('a new unsaved reservation is not mistaken for the purchase’s previous Checkout session',
  public.pack_checkout_reconciliation((:'bp_r2'::jsonb ->> 'id')::uuid) ->> 'session_id' is null);
select public.finish_expired_pack_checkout((:'bp_r2'::jsonb ->> 'id')::uuid, :'bp_r2_res'::uuid, 'cs_new_reconcile')
  as bp_r2_reconciled \gset
select public.start_pack_purchase(:'BP_R2') as bp_r2_replacement \gset
select pg_temp.chk('reconciliation preserves the historical Checkout id and marks it resolved',
  :'bp_r2_reconciled'::boolean
  and (select stripe_session_id = 'cs_old_reconcile' and checkout_reconciled_at is not null
       from public.pack_purchases where id = (:'bp_r2'::jsonb ->> 'id')::uuid)
  and :'bp_r2_replacement'::jsonb ->> 'reconcile_checkout' is null
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R2'));

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R3', 'Earlier Bootcamp', 4, 6500, 6500, 'cancelled', 'cs_other_bootcamp';
select public.start_pack_purchase(:'BP_R3') as bp_r3_new \gset
select pg_temp.chk('a cancelled Checkout for another bootcamp does not block this bootcamp',
  (:'bp_r3_new'::jsonb ->> 'reconcile_checkout') is null
  and (:'bp_r3_new'::jsonb ->> 'bootcamp') = (select pack_bootcamp from public.settings)
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R3'));
update public.pack_purchases set status = 'cancelled' where id = (:'bp_r3_new'::jsonb ->> 'id')::uuid;

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R4', pack_bootcamp, 4, 6500, 6500, 'cancelled', 'cs_rejected_refunded' from public.settings
returning id as bp_r4_old \gset
insert into public.rejected_pack_checkouts(payment_intent, purchase_id, session_id, refund_id, refund_state)
values ('pi_rejected_refunded', :'bp_r4_old', 'cs_rejected_refunded', 're_rejected_succeeded', 'succeeded');
select public.start_pack_purchase(:'BP_R4') as bp_r4_new \gset
select pg_temp.chk('a rejected Checkout with a succeeded refund no longer blocks the same bootcamp',
  (:'bp_r4_new'::jsonb ->> 'reconcile_checkout') is null
  and (:'bp_r4_new'::jsonb ->> 'id')::uuid <> :'bp_r4_old'::uuid
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R4'));
update public.pack_purchases set status = 'cancelled' where id = (:'bp_r4_new'::jsonb ->> 'id')::uuid;

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R5', pack_bootcamp, 4, 6500, 6500, 'cancelled', null from public.settings
returning id as bp_r5_old \gset
insert into public.rejected_pack_checkouts(payment_intent, purchase_id, session_id, refund_id, refund_state)
values ('pi_rejected_success_first', :'bp_r5_old', 'cs_rejected_success_first', 're_rejected_success_first',
  'succeeded'),
       ('pi_rejected_refund_failed', :'bp_r5_old', 'cs_rejected_refund_failed', 're_rejected_failed', 'failed');
select public.start_pack_purchase(:'BP_R5') as bp_r5_retry \gset
select public.pack_checkout_reconciliation(:'bp_r5_old'::uuid) as bp_r5_reconciliation \gset
select pg_temp.chk('an unsettled rejected payment remains a barrier despite another settled refund and no saved'
    ' session',
  (:'bp_r5_retry'::jsonb ->> 'id')::uuid = :'bp_r5_old'::uuid
  and (:'bp_r5_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and (:'bp_r5_retry'::jsonb ->> 'stripe_session_id') is null
  and :'bp_r5_reconciliation'::jsonb ->> 'problem' is not null
  and not exists (select 1 from public.booking_checkout_reservations where kind = 'pack' and booking_id = :'bp_r5_old')
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R5'));
reset role;

select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('the walk-in search returns only bounded identity and card consent fields',
  (select count(*) > 0 and count(*) <= 8 and bool_and(to_jsonb(p) ? 'card_charge_ok'
    and not to_jsonb(p) ? 'medical_notes')
   from public.coach_find_walk_in_players(:'ff_practice', 'example') p));
select pg_temp.chk('closed accounts are omitted from walk-in search',
  not exists (select 1 from public.coach_find_walk_in_players(:'ff_practice', 'booking-privacy')));
select pg_temp.as_user(:'SC_ADMIN','aal1');
select pg_temp.fails('an admin still needs two-step sign-in to search for a walk-in',
  format('select public.coach_find_walk_in_players(%L,%L)', :'ff_practice', 'example'), 'Admins only.');
select pg_temp.as_user(:'LF');
select pg_temp.fails('a player cannot use admin walk-in search',
  format('select public.coach_find_walk_in_players(%L,%L)', :'ff_practice', 'example'), 'Admins only.');
select pg_temp.as_user(null);


\i supabase/migrations/20261220033342_staff_pack_checkout_recovery.sql

\set BP_REVIEW 20310000-0000-0000-0000-0000000000aa
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP_REVIEW', 'pack-staff-review@example.invalid', '{"full_name":"Pack Staff Review"}');
insert into public.account_credit (user_id, cents, reason, note)
  values (:'BP_REVIEW', 2000, 'added', 'staff review test');
select (public.start_pack_purchase(:'BP_REVIEW') ->> 'id') as bp_review_id \gset
select (public.reserve_booking_checkout('pack', :'bp_review_id',
  '{"customer":"cus_staff_review","line_items":[{"price_data":{"unit_amount":4500}}]}') ->> 'id') as bp_review_res \gset
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where id = :'bp_review_id';

set role authenticated;
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a two-step admin sees a recent unresolved pack hold while verified release is still unavailable',
  public.coach_pack_checkout_holds() @> jsonb_build_array(jsonb_build_object('id', :'bp_review_id',
    'reservation_id', :'bp_review_res', 'credit_cents', 2000, 'can_record_absence', false)));
select pg_temp.fails('an admin browser cannot invoke the service-only release',
  format('select public.release_uncreated_pack_checkout(%L,%L,%L,%L)',
    :'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345'), 'permission denied');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('a one-step admin cannot see pack checkout holds',
  'select public.coach_pack_checkout_holds()', 'Admins only.');
select pg_temp.as_user(:'LF');
select pg_temp.fails('a player cannot see pack checkout holds',
  'select public.coach_pack_checkout_holds()', 'Admins only.');
reset role;
select pg_temp.as_user(null);

select pg_temp.chk('the service cannot release a fresh reservation even with a case reference',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345'));
update public.booking_checkout_reservations set created_at = now() - interval '26 hours', params = null
  where id = :'bp_review_res';
select pg_temp.chk('expired pack release rejects missing evidence, a non-admin actor, and a changed reservation',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', null)
  and not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'LF', 'case_12345')
  and not public.release_uncreated_pack_checkout(:'bp_review_id', gen_random_uuid(), :'SC_ADMIN', 'case_12345'));
update public.booking_checkout_reservations set session_id = 'cs_review_race' where id = :'bp_review_res';
select pg_temp.chk('a saved session blocks an operator release based on absence',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345')
  and public.account_balance(:'BP_REVIEW') = 0);
update public.booking_checkout_reservations set session_id = null where id = :'bp_review_res';

select public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN',
  'case_12345') as bp_review_released \gset
select pg_temp.chk('a verified release atomically returns credit and records who resolved it, once',
  :'bp_review_released'::boolean
  and not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345')
  and public.account_balance(:'BP_REVIEW') = 2000
  and (select status = 'cancelled'
    and checkout_reconciled_at is not null from public.pack_purchases where id = :'bp_review_id')
  and (select count(*) = 1 and bool_and(actor = :'SC_ADMIN'::uuid and details ->> 'stripe_case' = 'case_12345')
    from public.activity_log where action = 'pack_checkout_reconciled'
      and details ->> 'purchase_id' = :'bp_review_id'));
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a resolved hold leaves the staff report',
  not public.coach_pack_checkout_holds() @> jsonb_build_array(jsonb_build_object('id', :'bp_review_id')));
select pg_temp.as_user(null);
select public.start_pack_purchase(:'BP_REVIEW') as bp_review_replacement \gset
select public.complete_pack_purchase(:'bp_review_id', 'pi_review_late', 'cs_review_late', 4500,
  null) as bp_review_late \gset
select pg_temp.chk('a late payment for the released checkout goes to the refund path and keeps the replacement intact',
  :'bp_review_replacement'::jsonb ->> 'id' <> :'bp_review_id'
  and not (:'bp_review_late'::jsonb ->> 'ok')::boolean
  and (select status = 'pending' and credit_cents = 2000 from public.pack_purchases
    where id = (:'bp_review_replacement'::jsonb ->> 'id')::uuid)
  and exists (select 1 from public.rejected_pack_checkouts where payment_intent = 'pi_review_late'));

\i supabase/migrations/20261220060149_resolve_checkout_review_followups.sql


-- Waitlist promotion and Checkout replacement must invalidate the exact cancellation snapshot.
\set CS_REVIEW_USER 20310000-0000-0000-0000-0000000000ab
insert into auth.users(id,email,raw_user_meta_data)
values (:'CS_REVIEW_USER','checkout-review@example.invalid','{"full_name":"Checkout Review"}');
insert into public.practices(title,starts_at,ends_at)
values ('Checkout review pool', now()+interval '72 days', now()+interval '72 days 2 hours')
returning id as cs_review_practice \gset
insert into public.signups(practice_id,user_id,role,status)
values (:'cs_review_practice',:'CS_REVIEW_USER','field','waitlist') returning id as cs_review_signup \gset
select public.cancellation_quote_for(:'cs_review_signup', :'CS_REVIEW_USER') as cs_review_wait \gset
update public.signups set status='pending',hold_expires_at=now()+interval
  '30 minutes',stripe_session_id='cs_new_waitlist'
 where id=:'cs_review_signup';
select pg_temp.chk('the stale waitlist quote fails before Stripe can expire the new Checkout',
  not public.signup_cancellation_matches(:'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_wait', 'cs_new_waitlist',
    'pending'));
select public.cancellation_quote_for(:'cs_review_signup', :'CS_REVIEW_USER') as cs_review_current \gset
select pg_temp.fails('the final locked cancellation rejects a replaced Stripe session',
  format('select public.cancel_signup_after_checkout_check(%L,%L,%L,%L,%L,false)',
    :'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_current', 'cs_stale_waitlist', 'pending'), 'details changed',
      'postgres');
select public.cancel_signup_after_checkout_check(:'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_current',
  'cs_new_waitlist', 'pending', false);
select pg_temp.chk('the matching Checkout snapshot still cancels normally',
  (select status='cancelled' from public.signups where id=:'cs_review_signup'));

-- Simulate the activation webhook winning the race against the session save.
select id as cs_review_plan from public.plans where billing='subscription' and active limit 1 \gset
insert into public.recurring_checkouts(user_id,plan_id,terms,params)
values (:'CS_REVIEW_USER', :'cs_review_plan', '{}', '{}') returning id as cs_review_attempt \gset
insert into public.memberships(user_id,plan_id,stripe_subscription_id,status,current_period_end)
values (:'CS_REVIEW_USER', :'cs_review_plan', 'sub_early_checkout', 'active', now()+interval '30 days');
select public.link_subscription_checkout(:'CS_REVIEW_USER', :'cs_review_attempt', 'sub_early_checkout');
select public.finish_recurring_checkout(:'CS_REVIEW_USER', :'cs_review_attempt');
select pg_temp.chk('an active subscription keeps the reservation until its session ID can be saved',
  exists (select 1 from public.recurring_checkouts where id=:'cs_review_attempt' and stripe_session_id is null));
select public.save_recurring_checkout(:'CS_REVIEW_USER', :'cs_review_attempt', 'cs_early_subscription');
select pg_temp.chk('saving the session links the early subscription and then releases the reservation',
  exists (select 1 from public.membership_checkout_attempts where attempt_id=:'cs_review_attempt'
    and session_id='cs_early_subscription' and subscription_id='sub_early_checkout' and status='confirmed')
  and not exists (select 1 from public.recurring_checkouts where id=:'cs_review_attempt'));

select pg_temp.as_user(:'CS_REVIEW_USER');
select pg_temp.chk('the older paid membership is not used to confirm a different session',
  public.checkout_status('membership','cs_unrelated') ->> 'status' = 'unknown');
select pg_temp.as_user(null);


-- The purchase remains refunded after its sessions are revoked, but its failed card refund is still due.
select public.start_pack_purchase(:'CS_REVIEW_USER') ->> 'id' as cs_refund_pack \gset
select amount_cents as cs_refund_pack_paid from public.pack_purchases where id=:'cs_refund_pack' \gset
select public.complete_pack_purchase(:'cs_refund_pack','pi_review_pack','cs_review_pack',:cs_refund_pack_paid,null);
select public.pack_refund_plan(:'cs_refund_pack',:'SC_ADMIN');
select public.record_pack_refund(:'cs_refund_pack',:'SC_ADMIN','re_review_pack',:cs_refund_pack_paid);
select public.record_refund_failed('re_review_pack','pi_review_pack',:cs_refund_pack_paid,'declined','{}');
select pg_temp.as_user(:'CS_REVIEW_USER');
select pg_temp.chk('the refunded pack return reports a failed card refund',
  public.checkout_status('pack','cs_review_pack')->>'status'='refund_failed');
select pg_temp.as_user(null);

\i supabase/migrations/20261220205045_grant_practice_availability_count.sql

set role authenticated;
select pg_temp.as_user(:'LF', 'aal1');
select pg_temp.chk('an ordinary signed-in player can read card availability through the counts view',
  exists (select 1 from public.practice_card_summaries(array[:'ff_practice'::uuid]) where practice_id=:'ff_practice'));
reset role;
select pg_temp.chk('the counts fix leaves TeamUp records private and grants nothing to anonymous users',
  not has_schema_privilege('authenticated','teamup','usage')
  and not has_table_privilege('authenticated','teamup.attendances','select')
  and not has_function_privilege('anon','teamup.reserved(uuid,text)','execute'));
select pg_temp.as_user(null);

\i supabase/migrations/20261221003400_pack_refund_rounding.sql

begin;
insert into public.credits (user_id, kinds, granted, note, source)
values (:'BP_T', '{bootcamp}', 2, 'Rounding test', 'pack') returning id as rounding_credit \gset
insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, credit_cents, amount_cents, status,
  payment_intent, credit_id)
values (:'BP_T', 'Rounding test', 4, 6500, 1, 6499, 'paid', 'pi_pack_rounding', :'rounding_credit')
returning id as rounding_pack \gset
select pg_temp.chk('pack refund: a one-cent credit and two unused sessions return exactly half of the total',
  (select (q ->> 'card_cents')::int = 3249 and (q ->> 'credit_cents')::int = 1
   from public.pack_refund_quote(:'rounding_pack') q));
update public.pack_purchases set credit_cents = 6499, amount_cents = 1 where id = :'rounding_pack';
select pg_temp.chk('pack refund: a one-cent card payment is not over-refunded',
  (select (q ->> 'card_cents')::int = 0 and (q ->> 'credit_cents')::int = 3250
   from public.pack_refund_quote(:'rounding_pack') q));
update public.pack_purchases set credit_cents = 6500, amount_cents = 0,
  payment_intent = null where id = :'rounding_pack';
select pg_temp.chk('pack refund: an all-credit payment returns its pro-rata share as credit',
  (select (q ->> 'card_cents')::int = 0 and (q ->> 'credit_cents')::int = 3250
   from public.pack_refund_quote(:'rounding_pack') q));

rollback;

\i supabase/migrations/20261221033000_pending_cancellation_refunds.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by)
values ('Pending cancellation refund',now()+interval '62 days',now()+interval '62 days 1 hour',
        now()-interval '1 day',now()+interval '61 days',now()+interval '61 days')
returning id as pending_refund_practice \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'pending_refund_practice', :'LF', 'field','confirmed','stripe',1500,'pi_db_pending_cancel')
returning id as pending_refund_signup \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'LF',:'pending_refund_signup','drop_in','Pending cancellation refund',1500,'pi_db_pending_cancel');
select public.cancel_signup_db(:'pending_refund_signup',:'LF');
select public.record_cancellation_refund_pending(:'pending_refund_signup',
  'pi_db_pending_cancel','re_db_pending_cancel');
select pg_temp.chk('pending cancellation reserves no ledger money and remains eligible for reconciliation',
  (select refund_status='pending' and refunded_at is null from public.signups where id=:'pending_refund_signup')
  and not exists (select 1 from public.payments where refund_for='pi_db_pending_cancel')
  and exists (select 1 from public.refunds_due(:'pending_refund_signup')));
select public.record_refund_failed('re_db_pending_cancel','pi_db_pending_cancel',1500,'declined','{}');
select public.record_refund_failed('re_db_pending_cancel','pi_db_pending_cancel',1500,'declined','{}');
select public.record_cancellation_refund_pending(:'pending_refund_signup',
  'pi_db_pending_cancel','re_db_pending_cancel');
select public.record_refund_for_intent('pi_db_pending_cancel','re_db_pending_cancel',1500);
select pg_temp.chk('a failed pending refund stays failed with no ledger activity or automatic retry',
  (select refund_status='failed' and refunded_at is null from public.signups where id=:'pending_refund_signup')
  and not exists (select 1 from public.payments where refund_for='pi_db_pending_cancel')
  and (public.cancellation_refund_status(:'pending_refund_signup','re_db_pending_cancel')->>'failed')::boolean
  and not exists (select 1 from public.refunds_due(:'pending_refund_signup')));
select pg_temp.chk('pending refund writes and failure lookups are service-only',
  not has_function_privilege('authenticated','public.record_cancellation_refund_pending(uuid,text,text)','execute')
  and not has_function_privilege('anon','public.cancellation_refund_status(uuid,text)','execute'));
rollback;
