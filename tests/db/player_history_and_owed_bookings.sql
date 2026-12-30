-- ---- 020: a person's whole history: this app and TeamUp together --------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
 ('f2000000-0000-0000-0000-0000000000a1', 'hist@x.com', '{"full_name":"Hana History"}'),
 ('f2000000-0000-0000-0000-0000000000a2', 'other.hist@x.com', '{"full_name":"Omar Other"}');
insert into public.practices (id, title, kind, name, starts_at, ends_at, opens_at, cancel_by, cancelled,
  fee_cents) values
 ('f2100000-0000-0000-0000-000000000001', 'MLK Pool', 'practice', '', now() - interval '10 days',
   now() - interval '10 days' + interval '2 hours', now() - interval '17 days', now() - interval '10 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000002', 'MLK Pool', 'practice', '', now() - interval '8 days',
   now() - interval '8 days' + interval '2 hours', now() - interval '15 days', now() - interval '8 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000003', 'CCSF', 'practice', '', now() - interval '6 days',
   now() - interval '6 days' + interval '2 hours', now() - interval '13 days', now() - interval '6 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000004', 'MLK Pool', 'practice', '', now() - interval '4 days',
   now() - interval '4 days' + interval '2 hours', now() - interval '11 days', now() - interval '4 days 2 hours', true,
   1500),
 ('f2100000-0000-0000-0000-000000000005', 'MLK Pool', 'practice', '', now() + interval '5 days',
   now() + interval '5 days 2 hours', now() - interval '2 days', now() + interval '5 days' - interval '2 hours', false,
   1500),
 ('f2100000-0000-0000-0000-000000000006', 'MLK Pool', 'practice', '', now() + interval '6 days',
   now() + interval '6 days 2 hours', now() - interval '1 day', now() + interval '6 days' - interval '2 hours', false,
   1500),
 ('f2100000-0000-0000-0000-000000000007', 'Aquatic Park', 'event', 'Summer Social', now() - interval '3 days',
   now() - interval '3 days' + interval '3 hours', now() - interval '20 days', now() - interval '3 days 2 hours',
   false, 2500);
insert into public.signups (practice_id, user_id, role, status, amount_cents, paid_via, no_show, late_cancel,
  cancel_reason, cancelled_at, from_teamup) values
 ('f2100000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 0,
   'membership', false, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-0000000000a1', 'goalie', 'confirmed', 1500,
   'stripe', true, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 1500, 'stripe',
   false, true, 'self', now() - interval '6 days 1 hour', false),
 ('f2100000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 0,
   'membership', false, false, 'practice_cancelled', now() - interval '5 days', false),
 ('f2100000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 1500, 'stripe',
   false, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000006', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 0, 'teamup',
   false, false, null, null, true),
 ('f2100000-0000-0000-0000-000000000007', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 0, null, false,
   false, 'expired', now() - interval '19 days', false);
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, created_at) values
 ('f2000000-0000-0000-0000-0000000000a1', 'drop_in', 'Practice · MLK Pool', 1500, 'pi_hist_1',
   now() - interval '9 days'),
 ('f2000000-0000-0000-0000-0000000000a1', 'refund', 'Refund: Practice · CCSF', -750, 're_hist_1',
   now() - interval '6 days');
insert into teamup.customers (email, name, linked_user, linked_at) values
 ('hist@x.com', 'Hana History', 'f2000000-0000-0000-0000-0000000000a1', now()),
 ('other.hist@x.com', 'Omar Other', 'f2000000-0000-0000-0000-0000000000a2', now())
on conflict (email) do update set linked_user = excluded.linked_user, linked_at = excluded.linked_at;
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership, status,
  practice_id, role) values
 ('hist@x.com', 'Hana History', now() - interval '400 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Attended', null, null),
 ('hist@x.com', 'Hana History', now() - interval '390 days', 'Water Polo Practice', 'CCSF', 'Drop in', '',
   'Registered', null, null),
 ('hist@x.com', 'Hana History', now() - interval '380 days', 'Water Polo Practice', 'MLK Pool', 'Drop in', '',
   'No show', null, null),
 ('hist@x.com', 'Hana History', now() - interval '370 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Late Cancelled', null, null),
 ('hist@x.com', 'Hana History', now() + interval '6 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Registered', 'f2100000-0000-0000-0000-000000000006', 'field'),
 ('other.hist@x.com', 'Omar Other', now() - interval '200 days', 'Water Polo Practice', 'MLK Pool', 'Drop in', '',
   'Attended', null, null);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, description,
  refunds_cents) values
 ('hist@x.com', 'Hana History', 'Paid', (now() - interval '390 days')::date, 1500, now() - interval '390 days',
   'Class Registration: Water Polo Practice', 0),
 ('hist@x.com', 'Hana History', 'Paid', (now() - interval '420 days')::date, 4500, now() - interval '420 days',
   'Membership Purchase: Monthly Membership - Recurring', 1500),
 ('hist@x.com', 'Hana History', 'Failed', (now() - interval '380 days')::date, 4500, null,
   'Membership Purchase: Monthly Membership - Recurring', 0),
 ('other.hist@x.com', 'Omar Other', 'Paid', (now() - interval '200 days')::date, 1500, now() - interval '200 days',
   'Class Registration: Water Polo Practice', 0);
insert into teamup.memberships (email, customer_name, membership, type, status, start_date) values
 ('hist@x.com', 'Hana History', 'Monthly Membership - Recurring', 'recurring plan', 'cancelled',
   (now() - interval '420 days')::date);

select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a1', 'aal1');
select public.my_history() as hist \gset
select pg_temp.chk('020: a player sees every session they booked, here and in TeamUp, newest first',
  (select string_agg(x ->> 'status',
    ',' order by n) from jsonb_array_elements(:'hist'::jsonb -> 'sessions') with ordinality t(x, n))
  = 'booked,booked,session cancelled,late cancel,no-show,came,late cancel,no-show,came,came');
select pg_temp.chk('...with the pool, field or goalie, how it was paid, and TeamUp sessions marked as TeamUp',
  (:'hist'::jsonb -> 'sessions' -> 5 ->> 'venue') = 'MLK Pool'
    and (:'hist'::jsonb -> 'sessions' -> 5 ->> 'paid_with') = 'membership'
  and (:'hist'::jsonb -> 'sessions' -> 4 ->> 'role') = 'goalie'
  and (select count(*) = 4 from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->> 'source' = 'teamup')
  and (:'hist'::jsonb -> 'sessions' -> 9 ->> 'paid_with') = 'Membership: Monthly Membership - Recurring');
select pg_temp.chk('...a payment that was never finished is left out (they never had the spot)',
  not exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->> 'what' = 'Summer Social'));
select pg_temp.chk('...a TeamUp registration carried over onto a session here shows once, as this app''s signup',
  (select count(*) = 1 and bool_and(x ->> 'source' = 'app') from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x
   where (x ->> 'starts_at')::timestamptz > now() + interval '5 days 12 hours'));
select pg_temp.chk('...with totals: came, booked, cancels, late cancels, no-shows, and when they first came',
  (:'hist'::jsonb -> 'totals') @>
    '{"came": 3, "booked": 2, "cancelled": 2, "late_cancels": 2, "no_shows": 2, "from_teamup": 4}'
  and (:'hist'::jsonb -> 'totals' ->> 'first_came')::timestamptz < now() - interval '399 days');
select pg_temp.chk('...and every payment in both: paid (a failed TeamUp payment is not counted) and refunded',
  jsonb_array_length(:'hist'::jsonb -> 'payments') = 5
  and (:'hist'::jsonb -> 'totals') @> '{"paid_cents": 7500, "refunded_cents": 2250}'
  and (:'hist'::jsonb -> 'payments' -> 0 ->> 'source') = 'app');
select pg_temp.chk('...and their TeamUp memberships',
  jsonb_array_length(:'hist'::jsonb -> 'teamup_memberships') = 1);
select pg_temp.chk('036: TeamUp sessions read "Practice", not TeamUp''s class name',
  (select bool_and(x ->> 'what' = 'Practice') from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->>
    'source' = 'teamup'));
select pg_temp.chk('...and TeamUp payments drop "Class Registration:" and "Membership Purchase:"',
  exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' = 'Practice')
  and exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' =
    'Monthly Membership - Recurring')
  and not exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' ~*
    '(registration|purchase):'));
select pg_temp.chk('...while what was imported stays exactly as TeamUp wrote it',
  (select count(*) = 2 from teamup.invoices where email = 'hist@x.com' and description like 'Membership Purchase: %')
  and (select count(*) = 1 from teamup.invoices where email = 'hist@x.com'
    and description = 'Class Registration: Water Polo Practice'));
select pg_temp.chk('036/037: TeamUp names: practices, goalie practices, Olympic Club, bootcamps and memberships',
  teamup.nice_item('Class Registration: Water Polo Practice at Martin Luther King Jr. Pool on Tuesday, Aug. 18, 2026,'
      ' 6:45 p.m.')
    = 'Practice at Martin Luther King Jr. Pool on Tuesday, Aug. 18, 2026, 6:45 p.m.'
  and teamup.nice_item('Class Registration: Goalie - Water Polo Practice at CCSF on Thursday, May 4, 2023, 7 p.m.')
    = 'Practice (goalie) at CCSF on Thursday, May 4, 2023, 7 p.m.'
  and teamup.nice_item('Class Registration: Olympic Club at Olympic Club on Sunday, Jan. 18, 2026, 1:30 p.m.')
    = 'Olympic Club on Sunday, Jan. 18, 2026, 1:30 p.m.'
  and teamup.nice_item('Class Registration: Goalie - Olympic Club at Olympic Club on Sunday, Feb. 15, 2026, 12 p.m.')
    = 'Olympic Club (goalie) on Sunday, Feb. 15, 2026, 12 p.m.'
  and teamup.nice_item('Course Registration: Olympic Club') = 'Olympic Club'
  and teamup.nice_item('Course Registration: Taster Practice (Bootcamp)') = 'Taster Practice (Bootcamp)'
  and teamup.nice_item('Membership Purchase: Monthly Membership - Recurring') = 'Monthly Membership - Recurring'
  and teamup.nice_item('Membership Purchase: Annual Membership - Bills Once (SF Tsunami Water Polo)') =
    'Annual Membership - Bills Once'
  and teamup.nice_item('Monthly Membership - Recurring: 07/26/2025') = 'Monthly Membership - Recurring: 07/26/2025'
  and teamup.nice_item('Class Registration: Water Polo Practice at CCSF on Thursday, Jan. 16, 2025, 7 p.m., Membership'
      ' Purchase: Annual Membership - Bills Once (SF Tsunami Water Polo)')
    = 'Practice at CCSF on Thursday, Jan. 16, 2025, 7 p.m.; Annual Membership - Bills Once'
  and teamup.nice_item('Quarterly Membership - Recurring') = 'Quarterly Membership - Recurring'
  and teamup.nice_item(null) is null
  and teamup.session_name('Goalie - Water Polo Practice') = 'Practice'
  and teamup.session_name('Goalie - Olympic Club') = 'Olympic Club'
  and teamup.session_name('Water Polo Bootcamp!') = 'Water Polo Bootcamp!' and teamup.session_name('') = 'Session');
select s.user_id as oc_user from public.signups s
  where s.practice_id = :'OC' and coalesce(s.cancel_reason, '') <> 'expired' order by s.created_at limit 1 \gset
select pg_temp.chk('037: this app''s own Olympic Club sessions read "Olympic Club" in history',
  exists (select 1 from jsonb_array_elements(public.history_for(:'oc_user') -> 'sessions') x
          where x ->> 'source' = 'app' and x ->> 'what' = 'Olympic Club'));
select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a2', 'aal1');
select pg_temp.chk('020: another player sees only their own history',
  (select jsonb_array_length(public.my_history() -> 'sessions') = 1
    and (public.my_history() -> 'totals' ->> 'paid_cents')::int = 1500));
select pg_temp.fails('...and cannot open someone else''s',
  'select public.coach_member_history(''f2000000-0000-0000-0000-0000000000a1'')', 'Coaches only');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.fails('...nor can a coach signed in with only a password',
  'select public.coach_member_history(''f2000000-0000-0000-0000-0000000000a1'')', 'Coaches only');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('020: a coach with two-step sign-in sees a player''s whole history, the same as the player does',
  public.coach_member_history('f2000000-0000-0000-0000-0000000000a1') = :'hist'::jsonb);
select pg_temp.as_user('');
select pg_temp.fails('...and nobody signed out sees any', 'select public.my_history()', 'Sign in first');
select pg_temp.chk('...the shared function behind both cannot be called directly',
  not has_function_privilege('authenticated', 'public.history_for(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.history_for(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.my_history()', 'execute'));
reset role;

-- ---- 021: the TeamUp tab shows a TeamUp person's whole history, with no limit ---------------------------------------
reset role;
insert into teamup.customers (email, name) values ('tu.only@x.com', 'Terry Only');
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership, status)
select 'tu.only@x.com', 'Terry Only', now() - make_interval(days => 7 * g), 'Water Polo Practice', 'MLK Pool',
  'Drop in', '',
  case g when 3 then 'No show' when 5 then 'Late Cancelled' else 'Attended' end
from generate_series(1, 70) g;
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership,
  status) values
 ('tu.only@x.com', 'Terry Only', now() + interval '4 days', 'Water Polo Practice', 'CCSF', 'Drop in', '', 'Registered'),
 ('tu.only@x.com', 'Terry Only', now() - interval '600 days', 'Water Polo Practice', 'CCSF', 'Drop in', '',
   'Registered');
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, description,
  refunds_cents) values
 ('tu.only@x.com', 'Terry Only', 'Paid', (now() - interval '30 days')::date, 1500, now() - interval '30 days',
   'Class Registration: Water Polo Practice', 1500),
 ('tu.only@x.com', 'Terry Only', 'Paid', (now() - interval '60 days')::date, 1500, now() - interval '60 days',
   'Class Registration: Water Polo Practice', 0);
insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo) values
 ('tu.only@x.com', 'Terry Only', '2025-01-01', 2000, 500, 'Credit for a cancelled practice');
select id as tu_only from teamup.customers where email = 'tu.only@x.com' \gset
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_teamup_history(:'tu_only') as tuh \gset
select pg_temp.chk('021: the TeamUp tab gets every one of a TeamUp person''s sessions, not just the first 60',
  jsonb_array_length(:'tuh'::jsonb -> 'sessions') = 72
  and (:'tuh'::jsonb -> 'sessions' -> 0 ->> 'status') = 'booked'
    and (:'tuh'::jsonb -> 'sessions' -> 71 ->> 'status') = 'came');
select pg_temp.chk('...with the same statuses and totals as a member''s history',
  (:'tuh'::jsonb -> 'totals') @>
    '{"came": 69, "booked": 1, "no_shows": 1, "late_cancels": 1, "cancelled": 1, "from_teamup": 72}'
  and (:'tuh'::jsonb -> 'sessions' -> 3 ->> 'status') = 'no-show'
    and (:'tuh'::jsonb -> 'sessions' -> 5 ->> 'status') = 'late cancel');
select pg_temp.chk('...their payments, with refunds, and their account credit',
  jsonb_array_length(:'tuh'::jsonb -> 'payments') = 2
    and (:'tuh'::jsonb -> 'totals') @> '{"paid_cents": 3000, "refunded_cents": 1500}'
  and (:'tuh'::jsonb -> 'account_credits' -> 0 ->> 'balance_cents')::int = 500);
select pg_temp.chk('...and what it returned before is still there',
  jsonb_array_length(:'tuh'::jsonb -> 'attendances') = 72 and jsonb_array_length(:'tuh'::jsonb -> 'invoices') = 2);
select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a1');
select pg_temp.fails('021: players cannot read a TeamUp person''s history',
  'select public.coach_teamup_history(' || quote_literal(:'tu_only') || ')', 'Coaches only');
select pg_temp.chk('...a member''s own history is unchanged by the shared TeamUp parts',
  public.my_history() = :'hist'::jsonb);
reset role;
select pg_temp.chk('...and the shared parts cannot be called directly',
  not has_function_privilege('authenticated', 'teamup.history_parts(text[], uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.history_totals(jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'teamup.session_status(text, timestamptz)', 'execute'));

-- ---- 022: a tab must be paid before the next signup ------------------------------------------------------------
reset role;
\set OB1 ec100000-0000-0000-0000-000000000001
\set OB2 ec200000-0000-0000-0000-000000000002
\set OB3 ec300000-0000-0000-0000-000000000003
\set OBX ec400000-0000-0000-0000-000000000004
\set OP ec900000-0000-0000-0000-000000000001
\set OP2 ec900000-0000-0000-0000-000000000002
\set OE ec900000-0000-0000-0000-000000000003
\set OF ec900000-0000-0000-0000-000000000004
\set OG ec900000-0000-0000-0000-000000000005
\set OH ec900000-0000-0000-0000-000000000006
insert into auth.users (id, email, raw_user_meta_data) values
  (:'OB1', 'ob1@example.com', '{"full_name":"Owen One"}'), (:'OB2', 'ob2@example.com', '{"full_name":"Owen Two"}'),
  (:'OB3', 'ob3@example.com', '{"full_name":"Owen Three"}'), (:'OBX', 'obx@example.com', '{"full_name":"Owen Filler"}');
update public.profiles set code_of_conduct_at = now() where id in (:'OB1', :'OB2', :'OB3', :'OBX');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'OB1', :'OB2', :'OB3',
    :'OBX']::uuid[]) u on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'OP', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 5, 0, 1500),
 (:'OP2', 'MLK Pool', now() - interval '2 days', now() - interval '2 days' + interval '2 hours', 5, 0, 1500),
 (:'OF', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 1, 0, 1500),
 (:'OG', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 5, 0, 1500),
 (:'OH', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', 1, 0, 1500);
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'OE', 'event', 'Beach day', 'Aquatic Park', now() - interval '4 hours', now() - interval '1 hour', 2500, 10, 0);
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values
 (:'OF', :'OBX', 'field', 'confirmed', 'manual', 1500), (:'OH', :'OBX', 'field', 'confirmed', 'manual', 1500);
select public.apply_subscription(:'OB3', null, :'monthly', 'sub_owed_ob3', 'active', now() + interval '20 days', false);
select pg_temp.as_user(:'OB1');
select public.claim_spot(:'OF', 'field');
select pg_temp.as_user(:'OB2');
select public.claim_spot(:'OF', 'field');
select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OP', :'OB1', 'field') ->> 'signup_id') as ob1_owed \gset

select pg_temp.as_user(:'OB1');
select pg_temp.chk('022: someone who owes sees why they cannot sign up, with the amount and the session',
  (public.my_price(:'OG') ->> 'problem') like 'You owe $15 for MLK Pool, % Pay it, then you can sign up.');
select pg_temp.fails('022: ...and cannot sign up', format('select public.claim_spot(%L, ''field'')', :'OG'),
  'You owe $15 for');
select pg_temp.fails('022: ...or join a waitlist', format('select public.claim_spot(%L, ''field'')', :'OH'),
  'You owe $15 for');
select pg_temp.as_user(:'OB2');
select pg_temp.chk('022: someone else is not affected', (public.my_price(:'OG') ->> 'problem') is null);

reset role;
update public.signups set status = 'cancelled', cancelled_at = now() where practice_id = :'OF' and user_id = :'OBX';
select public.promote_waitlist(:'OF');
select pg_temp.chk('022: a waitlist promotion passes over someone who owes; they keep their place and the next person'
    ' gets the offer',
  (select status = 'waitlist' from public.signups where practice_id = :'OF' and user_id = :'OB1')
  and (select status = 'pending' and hold_expires_at > now() from public.signups where practice_id = :'OF'
    and user_id = :'OB2'));
update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null
  where practice_id = :'OF' and user_id = :'OB2';
select public.promote_waitlist(:'OF');
select pg_temp.chk('...an open spot is not offered to them while they owe',
  public.spots_taken(:'OF',
    'field') = 0 and (select status = 'waitlist' from public.signups where practice_id = :'OF' and user_id = :'OB1'));
select pg_temp.as_user(:'COACH');
select public.coach_mark_paid(:'ob1_owed');
reset role;
select pg_temp.chk('022: once it is paid, the spot they were passed over for is offered to them at once',
  (select status = 'pending' and hold_expires_at > now() and amount_cents = 1500 from public.signups
   where practice_id = :'OF' and user_id = :'OB1')
  and exists (select 1 from public.email_outbox where user_id = :'OB1' and kind = 'promoted'
    and subject like 'A spot opened%'));
select pg_temp.as_user(:'OB1');
select pg_temp.chk('...and they can sign up again', (public.claim_spot(:'OG', 'field')).status = 'pending'
  and (public.my_price(:'OH') ->> 'problem') is null);

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OE', :'OB3', 'field') ->> 'signup_id') as ob3_owed \gset
select pg_temp.as_user(:'OB3');
select pg_temp.chk('022: a member who owes for an event cannot sign up for a practice their membership covers',
  (public.my_price(:'OG') ->> 'via') = 'membership'
    and (public.my_price(:'OG') ->> 'problem') like 'You owe $25 for Beach day, %');
select pg_temp.fails('...', format('select public.claim_spot(%L, ''field'')', :'OG'), 'You owe $25 for');
select pg_temp.as_user(:'COACH');
select public.coach_waive_owed(:'ob3_owed');
select pg_temp.as_user(:'OB3');
select pg_temp.chk('...until a coach waives it', (public.claim_spot(:'OG', 'field')).paid_via = 'membership');

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OP', :'OB2', 'field') ->> 'signup_id') as ob2_a \gset
select (public.coach_add_player(:'OP2', :'OB2', 'field') ->> 'signup_id') as ob2_b \gset
select pg_temp.chk('022: a coach can still add someone who owes', :'ob2_b' <> '');
select pg_temp.as_user(:'OB2');
select pg_temp.chk('022: two sessions owed are added up',
  (public.my_price(:'OG') ->> 'problem') = 'You owe $30 for 2 sessions. Pay them, then you can sign up.');
reset role;
select public.confirm_paid(:'ob2_a', 'pi_owed_ob2', null, 1500, null);
select pg_temp.as_user(:'OB2');
select pg_temp.chk('...paying one by card leaves the other',
  (public.my_price(:'OG') ->> 'problem') like 'You owe $15 for MLK Pool, %');
reset role;
select pg_temp.chk('022: the new helpers cannot be called directly',
  not has_function_privilege('authenticated', 'public.owes(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.owed_problem(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owed_problem(uuid)', 'execute'));
