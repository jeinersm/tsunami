-- ---- Disputes, two memberships that renew, and refunded payments in the money check (20270107250000) ----
begin;
\set DQ_P f9a00000-0000-0000-0000-000000000001
\set DQ_M f9a00000-0000-0000-0000-000000000002
\set DQ_PR f9a00000-0000-0000-0002-000000000001
\set DQ_S f9a00000-0000-0000-0003-000000000001
select pg_temp.acct(:'DQ_P', 'Dana', 'Dispute', date '1990-01-01');
select pg_temp.acct(:'DQ_M', 'Moe', 'Member', date '1990-01-01');
select id as dq_admin from public.profiles where role = 'admin' order by created_at limit 1 \gset
create function pg_temp.dq(p_id text, p_intent text, p_cents int, p_status text, p_closed boolean default false)
returns boolean language sql as $$
  select public.log_stripe_dispute(case when p_closed then 'stripe_dispute_closed' else 'stripe_dispute_created' end,
    p_id, 'A dispute', jsonb_build_object('dispute_id', p_id, 'payment_intent', p_intent, 'amount_cents', p_cents,
      'currency', 'usd', 'reason', 'fraudulent', 'status', p_status, 'evidence_due_by', '2099-03-08T12:00:00Z'));
$$;
create function pg_temp.dq_says(p_id text) returns text language sql as $$
  select message from public.dispute_problems() where review_id = p_id;
$$;

-- A canceled spot with a refund on its way, disputed.
insert into public.practices (id, title, starts_at, ends_at)
  values (:'DQ_PR', 'Dispute Pool', now() + interval '3 days', now() + interval '3 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent)
  values (:'DQ_S', :'DQ_PR', :'DQ_P', 'field', 'confirmed', 'stripe', 1500, 'pi_dq');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id)
  values (:'DQ_P', :'DQ_S', 'drop_in', 'Practice at Dispute Pool', 1500, 'pi_dq') returning id as dq_pay \gset
update public.signups set status = 'cancelled', cancelled_at = now(), refund_pct = 100 where id = :'DQ_S';
select pg_temp.chk('dispute: before it, the canceled spot''s refund is due',
  exists (select 1 from public.refunds_due(:'DQ_S')) and not public.signup_refund_disputed(:'DQ_S'));
select pg_temp.dq('dp_1', 'pi_dq', 1500, 'needs_response');
select pg_temp.chk('dispute: the refund isn''t sent while the bank decides',
  not exists (select 1 from public.refunds_due(:'DQ_S')) and public.signup_refund_disputed(:'DQ_S'));
select pg_temp.chk('dispute: admins are told whose payment it is and when to answer', pg_temp.dq_says('dp_1') =
  'Dana Dispute disputed "Practice at Dispute Pool" ($15) with their bank. Answer it in Stripe by March 8, or the '
  'club loses the money. Don''t pay them back another way meanwhile, or they could get the money twice.');
select pg_temp.chk('dispute: ...and alerted', 'disputes' = any (public.app_problems()));
select pg_temp.fails('dispute: no refund to the card meanwhile',
  format('select public.coach_refund_reserve(%L, %L, 500, ''dispute-1'')', :'dq_pay', :'dq_admin'), 'disputed',
  'postgres');
select pg_temp.fails('dispute: ...in the older refund too',
  format('select public.coach_refund_plan(%L, %L, 500)', :'dq_pay', :'dq_admin'), 'disputed', 'postgres');
select pg_temp.chk('dispute: nothing leaves the books yet', public.refunded_so_far('pi_dq') = 0);

-- Won: the refund is due again. A late "created" doesn't open it again.
savepoint open_;
select pg_temp.dq('dp_1', 'pi_dq', 1500, 'won', true);
delete from public.activity_log where details ->> 'dispute_id' = 'dp_1';
select pg_temp.dq('dp_1', 'pi_dq', 1500, 'needs_response');
select pg_temp.chk('dispute: once the club wins, the refund it still owes is due again, and nothing is left to answer',
  exists (select 1 from public.refunds_due(:'DQ_S')) and pg_temp.dq_says('dp_1') is null);
rollback to open_;

-- Lost: the money left, once, and it counts as the refund they were owed.
insert into public.money_check_reviewed (stripe_id, reviewed_by) values ('dp_1', :'dq_admin');
select pg_temp.chk('dispute: marking an open one reviewed takes it off the list', pg_temp.dq_says('dp_1') is null);
select pg_temp.dq('dp_1', 'pi_dq', 1500, 'lost', true);
select pg_temp.dq('dp_1', 'pi_dq', 1500, 'lost', true);
select pg_temp.chk('dispute: lost money leaves the books once', (select count(*) = 1 and sum(amount_cents) = -1500
  and min(description) = 'Taken back by the bank: Practice at Dispute Pool'
  from public.payments where refund_for = 'pi_dq'));
select pg_temp.chk('dispute: ...so the canceled spot is owed nothing more', not exists (
  select 1 from public.refunds_due(:'DQ_S')) and not public.signup_refund_disputed(:'DQ_S'));
select pg_temp.chk('dispute: ...and it''s listed again, because something changed', pg_temp.dq_says('dp_1:lost') =
  'The bank took back $15 from the club: Dana Dispute had disputed "Practice at Dispute Pool".');
select pg_temp.chk('dispute: the money check knows Stripe doesn''t call that a refund', jsonb_array_length(
  public.record_money_check(now() - interval '1 hour', 1, jsonb_build_array(jsonb_build_object('id', 'ch_dq',
    'payment_intent', 'pi_dq', 'amount', 1500, 'refunded', 0, 'created', extract(epoch from now())::bigint)), '[]')
    -> 'problems') = 0);

-- Part of it was refunded before: only the rest can leave again.
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent)
  values (:'DQ_M', 'membership', 'Monthly membership', 6000, 'in_dq', 'pi_dq_m');
select public.record_refund_for_intent('pi_dq_m', 're_dq', 1000);
insert into public.memberships (user_id, plan_id, status, current_period_end, source, stripe_subscription_id)
  select :'DQ_M', id, 'active', now() + interval '20 days', 'stripe', 'sub_dq' from public.plans order by id limit 1;
select pg_temp.dq('dp_2', 'pi_dq_m', 6000, 'lost');
select pg_temp.chk('dispute: with part refunded before, only the rest is taken off',
  public.refunded_so_far('in_dq') = 6000);
select pg_temp.chk('dispute: one lost at once says the membership is still on', pg_temp.dq_says('dp_2:lost') like
  '%Their membership is still on. End it from their page in Members, or ask them to pay again.');

-- A late payment that bought no spot, disputed before it could be sent back, and won by the club.
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'DQ_P', 'drop_in', 'Practice (spot not available, refunded)', 1500, 'pi_dq_late');
select pg_temp.dq('dp_4', 'pi_dq_late', 1500, 'won', true);
select pg_temp.chk('dispute: a payment for no spot that the club wins is still the player''s money',
  pg_temp.dq_says('dp_4:won') = 'The club won Dana Dispute''s dispute, but their $15 paid for a spot that was gone. '
    'Refund it from Payments.');

-- A pack refund that was on its way.
insert into public.pack_purchases (user_id, sessions, price_cents, amount_cents, status, paid_at, payment_intent,
    refund_planned_at, refund_plan_cents, refund_plan_sessions, refund_plan_credit_cents)
  values (:'DQ_P', 4, 6500, 6500, 'paid', now(), 'pi_dq_pack', now(), 6500, 4, 0) returning id as dq_pack \gset
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'DQ_P', 'pack', 'Bootcamp 4-pack', 6500, 'pi_dq_pack');
select pg_temp.dq('dp_5', 'pi_dq_pack', 6500, 'needs_response');
select pg_temp.fails('dispute: a pack can''t be refunded meanwhile', format('select public.pack_refund_plan(%L, %L)',
  :'dq_pack', :'dq_admin'), 'disputed', 'postgres');
select pg_temp.dq('dp_5', 'pi_dq_pack', 6500, 'lost', true);
select pg_temp.chk('dispute: once lost, a refund of the pack that was on its way is let go',
  (select refund_planned_at is null from public.pack_purchases where id = :'dq_pack')
  and public.refunded_so_far('pi_dq_pack') = 6500);

-- The bank decides before Stripe's message about the payment gets through.
select pg_temp.dq('dp_early', 'pi_dq_early', 1500, 'lost', true);
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'DQ_P', 'drop_in', 'Practice at Dispute Pool', 1500, 'pi_dq_early');
select pg_temp.chk('dispute: one lost before the app knew of the payment still leaves the books',
  public.refunded_so_far('pi_dq_early') = 1500);

-- A refund from Payments whose answer was lost.
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'DQ_P', 'drop_in', 'Practice', 1500, 'pi_dq_quiet') returning id as dq_quiet \gset
select public.coach_refund_reserve(:'dq_quiet', :'dq_admin', 1500, 'quiet-try-1');
select pg_temp.chk('a refund that got no answer is left alone while it could still be on its way',
  not exists (select 1 from public.coach_refunds_unanswered(:'dq_quiet')));
update public.coach_refund_attempts set updated_at = now() - interval '11 minutes' where request_id = 'quiet-try-1';
select pg_temp.chk('...and after ten minutes Stripe can be asked about it', (select request_id = 'quiet-try-1'
  and payment_intent = 'pi_dq_quiet' from public.coach_refunds_unanswered(:'dq_quiet')));

-- A question from the bank, and a payment the app doesn't know.
select pg_temp.dq('dp_3', 'pi_elsewhere', 2000, 'warning_needs_response');
select pg_temp.chk('dispute: a bank''s question can be settled with a refund', pg_temp.dq_says('dp_3') like
  'Someone disputed a $20 payment%no record%You can also settle it by refunding the payment.');

-- Two memberships that both renew.
select public.apply_subscription(:'DQ_M', null, null, 'sub_old', 'active', now() + interval '9 days', false);
select pg_temp.chk('two memberships: admins are told, and the one in use stays',
  (select count(*) = 1 from public.extra_subscriptions where user_id = :'DQ_M')
  and (select stripe_subscription_id = 'sub_dq' from public.memberships where user_id = :'DQ_M'));
set local request.jwt.claims = '{}';
select public.apply_subscription(:'DQ_M', null, null, 'sub_old', 'active', now() + interval '9 days', true);
select pg_temp.chk('two memberships: ...until one is set to end',
  not exists (select 1 from public.extra_subscriptions where user_id = :'DQ_M'));

-- A membership bought to follow the current one, and canceled before it started.
insert into auth.users (id, email) values (gen_random_uuid(), 'dq-next@example.test') returning id as dq_next \gset
select id as dq_plan from public.plans order by id limit 1 \gset
create function pg_temp.dq_sub(p_sub text, p_status text, p_days int, p_ending boolean) returns jsonb language sql as $$
  select public.apply_subscription((select id from auth.users where email = 'dq-next@example.test'), null,
    (select id from public.plans order by id limit 1), p_sub, p_status, now() + make_interval(days => p_days),
  p_ending);
$$;
select pg_temp.dq_sub('sub_dq_now', 'active', 200, true), pg_temp.dq_sub('sub_dq_next', 'trialing', 200, false);
select pg_temp.dq_sub('sub_dq_next', 'canceled', 0, false) as dq_back \gset
select pg_temp.chk('the next membership is canceled before it starts: back to the one that is running',
  (:'dq_back'::jsonb ->> 'restored')::boolean and public.member_covers(:'dq_next', now() + interval '190 days')
  and (select stripe_subscription_id = 'sub_dq_now' and cancel_at_period_end from public.memberships
    where user_id = :'dq_next') and not exists (select 1 from public.membership_before where user_id = :'dq_next'));
select pg_temp.dq_sub('sub_dq_late', 'active', 230, false), pg_temp.dq_sub('sub_dq_late', 'canceled', 0, false);
select pg_temp.chk('...also when Stripe''s first message about it already said active',
  (select stripe_subscription_id = 'sub_dq_now' from public.memberships where user_id = :'dq_next'));
select pg_temp.dq_sub('sub_dq_3', 'trialing', 200, false), pg_temp.dq_sub('sub_dq_now', 'canceled', 0, true),
  pg_temp.dq_sub('sub_dq_3', 'canceled', 0, false);
select pg_temp.chk('...and not when that one is over too', not public.member_covers(:'dq_next', now()));

-- Very long text in a profile.
insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), 'dq-long@example.test',
  jsonb_build_object('first_name', repeat('a', 500), 'last_name', E'Two\nLines')) returning id as dq_long \gset
select pg_temp.chk('profile: an account with a very long name still opens, with what fits, on one line',
  (select char_length(first_name) = 80 and last_name = 'Two Lines' from public.profiles where id = :'dq_long'));
create function pg_temp.dq_profile(p_set text) returns text language plpgsql as $$
begin
  execute 'update public.profiles set ' || p_set || ' where email = ''dq-long@example.test''';
  return 'saved';
exception when raise_exception then return sqlerrm;
end $$;
select pg_temp.chk('profile: text that is too long is refused, and says how long it can be',
  pg_temp.dq_profile($q$first_name = repeat('b', 81)$q$) = 'First name must be 80 characters or fewer.'
  and pg_temp.dq_profile($q$emergency_phone = repeat('1', 61)$q$) = 'Emergency phone must be 60 characters or fewer.'
  and pg_temp.dq_profile($q$medical_notes = repeat('b', 4000)$q$) = 'saved');
select pg_temp.chk('name search: a very long text finds nobody, quickly',
  not public.name_is_close(repeat('x', 1000000), 'Xavier', 'Xu') and public.name_is_close('xaveir', 'Xavier', 'Xu'));

-- The money check and a payment sent back in full.
create function pg_temp.dq_check(p_refunded int) returns int language sql as $$
  select jsonb_array_length(public.record_money_check(now() - interval '1 hour', 1, jsonb_build_array(
    jsonb_build_object('id', 'ch_x', 'payment_intent', 'pi_turned_down', 'amount', 60000, 'refunded', p_refunded,
      'created', extract(epoch from now())::bigint), jsonb_build_object('id', 'ch_dq', 'payment_intent', 'pi_dq',
      'amount', 1500, 'refunded', 0, 'created', 1), jsonb_build_object('id', 'ch_m', 'payment_intent', 'pi_dq_m',
      'amount', 6000, 'refunded', 1000, 'created', 1)), '[]') -> 'problems');
$$;
select pg_temp.chk('money check: a payment without a record is fine once all of it was refunded, and not before',
  pg_temp.dq_check(60000) = 0 and pg_temp.dq_check(59999) = 1);
rollback;
