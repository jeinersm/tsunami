-- ---- 010: a coach adds someone after a session started -----------------------------------------------------------
reset role;
\set A1 eb100000-0000-0000-0000-000000000001
\set A2 eb200000-0000-0000-0000-000000000002
\set A3 eb300000-0000-0000-0000-000000000003
\set A4 eb400000-0000-0000-0000-000000000004
\set A5 eb500000-0000-0000-0000-000000000005
\set A6 eb600000-0000-0000-0000-000000000006
\set A7 eb700000-0000-0000-0000-000000000007
\set AP eb900000-0000-0000-0000-000000000009
\set AF eb900000-0000-0000-0000-00000000000f
insert into auth.users (id, email, raw_user_meta_data) values
  (:'A1', 'a1@example.com', '{"full_name":"Ann One"}'), (:'A2', 'a2@example.com', '{"full_name":"Ann Two"}'),
  (:'A3', 'a3@example.com', '{"full_name":"Ann Three"}'), (:'A4', 'a4@example.com', '{"full_name":"Ann Four"}'),
  (:'A5', 'a5@example.com', '{"full_name":"Ann Five"}'), (:'A6', 'a6@example.com', '{"full_name":"Ann Six"}'),
  (:'A7', 'a7@example.com', '{"full_name":"Ann Seven"}');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'AP', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 1, 0, 1500),
 (:'AF', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 10, 2, 1500);
select public.apply_subscription(:'A2', null, :'monthly', 'sub_add_a2', 'active', now() + interval '20 days', false);
insert into public.signups (practice_id, user_id, role, status) values (:'AP', :'A3', 'field', 'waitlist');

select pg_temp.as_user(:'A1');
select pg_temp.fails('010: players cannot add people', format('select public.coach_add_player(%L, %L, ''field'')',
  :'AP', :'A1'), 'Coaches and admins only');
select pg_temp.fails('010: players cannot ask to charge a saved card', format('select public.owed_charge(%L, %L)',
  :'AP', :'A1'), 'permission denied');
select pg_temp.as_user(:'COACH');
select pg_temp.fails('010: before the start, a coach uses Invite instead',
  format('select public.coach_add_player(%L, %L, ''field'')', :'AF', :'A1'), 'Use Invite');
select pg_temp.fails('010: no goalie spots, no goalies', format('select public.coach_add_player(%L, %L, ''goalie'')',
  :'AP', :'A1'), 'no goalie spots');
select public.coach_add_player(:'AP', :'A1', 'field') as add1 \gset
select (:'add1'::jsonb ->> 'signup_id') as s1 \gset
select pg_temp.chk('010: someone with nothing covering it owes the drop-in price',
  :'add1'::jsonb @> '{"via": "owe", "amount": 1500, "card_ok": false}'
  and (select status = 'confirmed' and paid_via is null and owed_since is not null and added_by = :'COACH'::uuid
    and amount_cents = 1500
       from public.signups where id = :'s1'));
select pg_temp.chk('...and gets an email with a Pay link',
  (select count(*) = 1 and bool_and(body like '%/?pay=' || :'s1' || '%'
    and subject like 'You owe $15.00 for%') from public.email_outbox
   where user_id = :'A1' and kind = 'owed'));
select pg_temp.fails('010: someone already on the list is not added twice',
  format('select public.coach_add_player(%L, %L, ''field'')', :'AP', :'A1'), 'already on the list');
select public.coach_add_player(:'AP', :'A2', 'field') as add2 \gset
select pg_temp.chk('010: a member is covered, over the cap (it already happened), and it counts toward their month',
  (:'add2'::jsonb ->> 'via') = 'membership' and (select paid_via = 'membership'
    and owed_since is null from public.signups
   where practice_id = :'AP' and user_id = :'A2')
  and public.membership_used(:'A2', now() - interval '3 hours') = 1);
select public.coach_add_player(:'AP', :'A3', 'field', 'manual') as add3 \gset
select pg_temp.chk('010: someone on the waitlist becomes the added spot, paid another way',
  (select count(*) = 1 and bool_and(status = 'confirmed' and paid_via = 'manual'
    and amount_cents = 1500) from public.signups
   where practice_id = :'AP' and user_id = :'A3'));
select public.coach_add_player(:'AP', :'A4', 'field', 'waive') as add4 \gset
select pg_temp.chk('010: no charge',
  (select paid_via = 'free' and amount_cents = 0 from public.signups where practice_id = :'AP' and user_id = :'A4'));
select pg_temp.chk('010: coaches see who owes',
  (select count(*) = 1 and bool_and(amount_cents = 1500 and not card_ok and added_by_name <> '')
  from public.coach_owed() where user_id = :'A1'));

select pg_temp.as_user(:'A1');
select pg_temp.chk('010: the player sees what they owe',
  (public.my_owed() -> 0 ->> 'amount')::int = 1500 and jsonb_array_length(public.my_owed()) = 1);
reset role;
select pg_temp.chk('010: no saved-card charge until the player agrees to it',
  (public.owed_charge(:'s1', :'COACH') ->> 'problem') like 'They have not allowed%' and not public.saves_card(:'A1'));
select pg_temp.as_user(:'A1');
select public.accept_agreement((select id from public.current_agreements where kind = 'payment'), array[1]);
reset role;
select pg_temp.chk('...allowed, but no card on file yet', (public.owed_charge(:'s1',
  :'COACH') ->> 'problem') like 'They have no saved card%'
  and public.saves_card(:'A1'));
update public.profiles set stripe_customer_id = 'cus_add_a1' where id = :'A1';
select pg_temp.chk('...then a coach can charge it', public.owed_charge(:'s1',
  :'COACH') @> '{"amount": 1500, "customer": "cus_add_a1"}'
  and (public.owed_charge(:'s1', :'A2') ->> 'problem') = 'Coaches only.');
select pg_temp.as_user(:'COACH');
select pg_temp.chk('...and coaches see that', (select card_ok from public.coach_owed() where user_id = :'A1'));
select public.confirm_paid(:'s1', 'pi_add_1', null, 1500, 'https://r/1') as paid1 \gset
select pg_temp.chk('010: a card payment after the session ended pays what is owed',
  (:'paid1'::jsonb ->> 'ok')::boolean and (select paid_via = 'stripe' and owed_since is null
    and stripe_payment_intent = 'pi_add_1'
   from public.signups where id = :'s1')
  and exists (select 1 from public.payments where stripe_id = 'pi_add_1' and amount_cents = 1500
    and signup_id = :'s1'::uuid)
  and (public.owed_charge(:'s1', :'COACH') ->> 'problem') = 'Nothing is owed for that spot.');
select pg_temp.chk('...once', (public.confirm_paid(:'s1', 'pi_add_1', null, 1500, null) ->> 'already')::boolean
  and (public.confirm_paid(:'s1', 'pi_add_2', null, 1500, null) ->> 'reason') = 'duplicate');
select pg_temp.as_user(:'A1');
select pg_temp.chk('...and nothing is owed any more', public.my_owed() = '[]'::jsonb);
select public.set_card_charge_ok(false);
reset role;
select pg_temp.chk('010: the player can take back the payment agreement', not public.saves_card(:'A1'));

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'AP', :'A5', 'field') ->> 'signup_id') as s5 \gset
select (public.coach_add_player(:'AP', :'A6', 'field') ->> 'signup_id') as s6 \gset
select public.coach_mark_paid(:'s5');
select public.coach_waive_owed(:'s6');
reset role;
select pg_temp.chk('010: a coach marks an owed spot paid, or waives it',
  (select paid_via = 'manual' and owed_since is null and amount_cents = 1500 from public.signups where id = :'s5')
  and (select paid_via = 'free' and owed_since is null and amount_cents = 0 from public.signups where id = :'s6'));
select pg_temp.as_user(:'COACH');
select pg_temp.fails('...only while it is owed', format('select public.coach_waive_owed(%L)', :'s5'),
  'Nothing is owed');
select public.coach_save_discount_code(null, 'WALKIN', 20, pg_temp.d(0)::date, null, null, true, '{}', true,
  '') as walkin \gset
select pg_temp.as_user(:'A7');
select public.set_my_discount_code('WALKIN');
select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'AP', :'A7', 'field') ->> 'signup_id') as s7 \gset
reset role;
select pg_temp.chk('010: a player''s discount code prices what they owe',
  (select amount_cents = 1200 and discount_code_id = :'walkin'::uuid from public.signups where id = :'s7'));
select (public.confirm_paid(:'s7', 'pi_add_7', null, 1200, null) ->> 'ok')::boolean as paid7 \gset
select pg_temp.chk('...and it stays on the spot once paid',
  :'paid7'::boolean and (select discount_code_id = :'walkin'::uuid
    and paid_via = 'stripe' from public.signups where id = :'s7')
  and (select uses = 1 from public.coach_discount_codes() where id = :'walkin'));

-- ---- 011/012: many at once (tests/rush/rush_test.py), and Supabase's security checks ------------------------------
select pg_temp.chk('012/020: every coach_ or staff_ function signed-in players can call checks is_coach(), is_admin()'
    ' or is_staff()',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and (p.proname like 'coach\_%' or p.proname like 'staff\_%')
                and has_function_privilege('authenticated', p.oid, 'execute')
                and p.prosrc !~* 'is_(coach|admin|staff)\(\)'));
select pg_temp.chk('012: every function of ours has a fixed search_path',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('public', 'teamup') and p.prokind = 'f'
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
                and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')));
select pg_temp.chk('012: every foreign key has an index',
  not exists (select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
              where c.contype = 'f' and n.nspname in ('public', 'teamup')
                and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
                                and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey)));
select pg_temp.as_user(:'A1');
select pg_temp.fails('012: a player still cannot add a practice',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now() + interval ''2'
      ' days'', now() + interval ''2 days 2 hours'', now(), now() + interval ''1 day'')',
  'row-level security');
set role authenticated;
select pg_temp.chk('012: ...sees only their own profile, and can read the agreements',
  (select count(*) = 1 and bool_and(id = :'A1'::uuid) from public.profiles)
  and (select count(*) >= 1 from public.current_agreements));
reset role;
select pg_temp.as_user(:'COACH');
set role authenticated;
insert into public.venues (name, address) values ('Rush Test Pool', '1 Test St');
update public.venues set address = '2 Test St' where name = 'Rush Test Pool';
select pg_temp.chk('012: a coach can still add and edit venues, and sees every profile',
  (select address = '2 Test St' from public.venues where name = 'Rush Test Pool')
  and (select count(*) > 1 from public.profiles));
reset role;

-- ---- 013: coach activity log ---------------------------------------------------------------------------------------
create function pg_temp.logged(p_action text, p_like text) returns boolean language sql as $$
  select exists (select 1 from public.activity_log where action = p_action and summary like p_like) $$;
select max(id) as log_start from public.activity_log \gset
select pg_temp.as_user(:'COACH');
set role authenticated;
update public.practices set field_cap = field_cap + 1, note = 'Bring a cap' where id = :'AF';
reset role;
select pg_temp.chk('013: a coach editing a practice is logged with what changed',
  pg_temp.logged('practice_edited', 'Edited MLK Pool, %: field spots 10 → 11; note changed'));
select public.coach_set_blocked(:'A2', true, 'Missed payments');
select public.coach_set_blocked(:'A2', false, '');
select public.coach_set_complimentary(:'A3', true, 'Financial aid');
select pg_temp.chk('013: blocking, unblocking and the Complimentary plan are logged with the coach''s name',
  pg_temp.logged('blocked', 'Blocked %: Missed payments') and pg_temp.logged('unblocked', 'Unblocked %')
  and pg_temp.logged('comp_on', 'Gave % the Complimentary plan: Financial aid')
  and (select bool_and(actor = :'COACH'::uuid and actor_name <> '') from public.activity_log where id > :log_start));
update public.profiles set code_of_conduct_at = now() where id = :'A4';
insert into public.agreement_acceptances (user_id, agreement_id) select :'A4',
  id from public.current_agreements on conflict do nothing;
select pg_temp.as_user(:'A4');
select id as a4_spot from public.claim_spot(:'AF', 'field') \gset
reset role;
select pg_temp.chk('013: a player signing themselves up is not logged',
  not exists (select 1 from public.activity_log where id > :log_start and actor = :'A4'::uuid));
select pg_temp.as_user('');
select public.cancel_signup_db(:'a4_spot', :'COACH');   -- what cancel-signup does for a coach, with the service key
select pg_temp.chk('013: a coach removing a player through an edge function is logged as that coach',
  (select actor = :'COACH'::uuid from public.activity_log where action = 'player_removed'
    and subject_user = :'A4'::uuid));
select pg_temp.as_user(:'COACH');
set role authenticated;
update public.settings set cancel_hours = cancel_hours + 1;
update public.settings set cancel_hours = cancel_hours - 1;
reset role;
select pg_temp.chk('013: settings changes are logged with before and after',
  pg_temp.logged('settings', 'Changed settings: cancel cut-off (hours before) 2 → 3'));
select id as pay_id from public.payments where stripe_id = 'pi_add_7' \gset
select public.log_refund(:'pay_id', :'COACH', 500, 're_log_1');
select public.log_refund(:'pay_id', :'COACH', 500, 're_log_1');
select pg_temp.chk('013: a coach refund is logged once, even when the click is retried',
  (select count(*) = 1 from public.activity_log where action = 'refund' and details ->> 'refund' = 're_log_1')
  and pg_temp.logged('refund', 'Refunded $5 of $12 to %'));
select pg_temp.chk('013: personal details are never copied into the log',
  not exists (select 1 from public.activity_log where summary ~ '4155550|1990-01-01|1 Test St'));
select pg_temp.as_user(:'A1');
select pg_temp.fails('013: players cannot read the log', 'select * from public.coach_activity()', 'Coaches only');
select pg_temp.fails('...or the table', 'select * from public.activity_log');
select pg_temp.fails('...or log things themselves', format('select public.log_refund(%L, %L, 1, ''re_x'')', :'pay_id',
  :'A1'), 'permission denied');
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('013: coaches read it newest first, and one person''s on its own',
  (select bool_and(true) and count(*) > 5 from public.coach_activity())
  and (select (array_agg(id))[1] > (array_agg(id))[2] from public.coach_activity())
  and (select bool_and(subject_user = :'A2'::uuid) and count(*) >= 2 from public.coach_activity(:'A2'::uuid)));
reset role;

-- ---- 014: the money check and the problems list (behaviour is tested in tests/functions/money_check_test.ts) --------
select pg_temp.as_user(:'A1');
select pg_temp.fails('014: players cannot record a money check',
  'select public.record_money_check(now(), 3, ''[]'', ''[]'', null)', 'permission denied');
select pg_temp.fails('...or read the problems list', 'select public.coach_problems()', 'Coaches only');
select pg_temp.fails('014: players cannot read money-check results', 'select * from public.coach_money_checks()',
  'Coaches only');
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('014: a coach''s problems list says the money check has not run yet',
  public.coach_problems() @> '[{"kind": "money_check_never"}]');
reset role;
