-- ---- 015: download my data, and closing an account ----------------------------------------------------------------
\set Z1 ef500000-0000-0000-0000-000000000001
insert into teamup.customers (email, name) values ('zed@x.com', 'Zed Closer');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status) values
  ('zed@x.com', 'Zed Closer', now() - interval '300 days', 'Water Polo Practice', 'Attended'),
  ('zed@x.com', 'Zed Closer', now() - interval '200 days', 'Water Polo Practice', 'Attended');
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, description) values
  ('zed@x.com', 'Zed Closer', 'paid', current_date - 300, 1500, 'Class Registration: Water Polo Practice');
insert into auth.users (id, email, raw_user_meta_data) values (:'Z1', 'Zed@X.com', '{"full_name":"Zed Closer"}');
update public.profiles set code_of_conduct_at = now(), medical_notes = 'Asthma' where id = :'Z1';
insert into public.agreement_acceptances (user_id, agreement_id) select :'Z1',
  id from public.current_agreements on conflict do nothing;
insert into public.memberships (user_id, plan_id, status, current_period_end, source, stripe_subscription_id)
  values (:'Z1', '11111111-1111-1111-1111-111111111111', 'active', now() + interval '10 days', 'stripe', 'sub_zed');
insert into public.credits (user_id, kinds, granted, note) values (:'Z1', '{bootcamp}', 2, 'Bootcamp pack');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
  ('ef500000-0000-0000-0000-0000000000aa', 'MLK Pool', now() - interval '26 hours', now() - interval '24 hours',
    now() - interval '9 days', now() - interval '28 hours');
select pg_temp.as_user(:'Z1');
select id as zed_spot from public.claim_spot(:'AF', 'field') \gset
reset role;   -- 022: owing blocks new signups, so the owed spot comes after the signup above
insert into public.signups (practice_id, user_id, role, status, amount_cents, owed_since)
  values ('ef500000-0000-0000-0000-0000000000aa', :'Z1', 'field', 'confirmed', 1500,
    now() - interval '1 day') returning id as zed_owed \gset
select pg_temp.as_user(:'COACH');
select public.coach_set_blocked(:'Z1', true, 'Testing the log');
select public.coach_set_blocked(:'Z1', false, '');
select pg_temp.as_user(:'Z1');
set role authenticated;
select public.my_data() as zed_data \gset
reset role;
select pg_temp.chk('015: Download my data has the profile, signups, membership, payments owed, credits, agreements and'
    ' TeamUp history',
  lower(:'zed_data'::jsonb #>> '{profile,email}') = 'zed@x.com'
    and (:'zed_data'::jsonb #>> '{profile,medical_notes}') = 'Asthma'
  and not (:'zed_data'::jsonb -> 'profile') ? 'stripe_customer_id'
  and jsonb_array_length(:'zed_data'::jsonb -> 'signups') = 2
    and (:'zed_data'::jsonb #>> '{memberships,0,plan}') = 'Monthly'
  and (:'zed_data'::jsonb #>> '{credits,0,left}')::int = 2
    and jsonb_array_length(:'zed_data'::jsonb -> 'agreements_accepted') >= 2
  and jsonb_array_length(:'zed_data'::jsonb #> '{teamup_history,0,attendances}') = 2);
select pg_temp.as_user(:'A1');
set role authenticated;
select pg_temp.chk('015: another player downloading gets only their own data',
  lower(public.my_data() #>> '{profile,email}') <> 'zed@x.com' and public.my_data() -> 'teamup_history' = '[]'::jsonb);
reset role;
select pg_temp.as_user('');
select pg_temp.fails('015: signed out, there is nothing to download', 'select public.my_data()', 'Sign in first');
select pg_temp.as_user(:'Z1');
set role authenticated;
select public.my_account_closing() as zed_check \gset
reset role;
select pg_temp.chk('015: closing is blocked by an upcoming signup and money owed, and warns about the membership and'
    ' credits',
  (:'zed_check'::jsonb -> 'blockers') = jsonb_build_array(
     'You''re signed up for 1 upcoming session. Cancel it first, so any refund comes back to you.',
     'You owe $15 for 1 session you attended. Pay it first.')
  and (:'zed_check'::jsonb #>> '{warnings,0}') like
    'Your Monthly membership ends now (it would have run through %), with no refund for the time left. It won''t renew.'
  and (:'zed_check'::jsonb #>> '{warnings,1}') = 'Your 2 unused credits will be lost.');
select pg_temp.fails('015: players cannot close an account directly (only the close-account function can)',
  format('select public.close_account(%L)', :'Z1'), 'permission denied');
select pg_temp.as_user('');
select pg_temp.fails('015: the database refuses to close it while something is still open',
  format('select public.close_account(%L)', :'Z1'), 'signed up for 1 upcoming session', 'postgres');
select public.cancel_signup_db(:'zed_spot', :'Z1');
update public.signups set paid_via = 'manual' where id = :'zed_owed';
select pg_temp.chk('015: an admin can''t close their own account',
  (public.account_closing(:'COACH') -> 'blockers') ->> 0 like 'Staff can''t close their account%');
select count(*) as zed_signups from public.signups where user_id = :'Z1' \gset
select public.close_account(:'Z1') as zed_closed \gset
select pg_temp.chk('015: closing returns the Stripe customer to delete, once; a retry says it is already closed',
  (:'zed_closed'::jsonb ->> 'already') = 'false' and (public.close_account(:'Z1') ->> 'already') = 'true');
select pg_temp.chk('015: the profile is blanked and renamed "Closed account"',
  (select first_name = 'Closed account' and last_name = '' and email = '' and closed_at is not null and phone is null
          and birthday is null and medical_notes is null and address_line1 is null and emergency_name is null
          and pronouns is null and gender is null and usaw_number is null from public.profiles where id = :'Z1'));
select pg_temp.chk('015: signups and payments stay for the club''s accounts; the membership ends and credits lapse',
  (select count(*) = :zed_signups from public.signups where user_id = :'Z1')
  and (select status = 'canceled' and current_period_end <= now() from public.memberships where user_id = :'Z1')
  and (select coalesce(sum(public.credits_left(id)),
    0) = 2 and bool_and(expires_on < current_date) from public.credits where user_id = :'Z1')
  and public.credit_for(:'Z1', 'bootcamp', now()) is null);
select pg_temp.chk('015: the TeamUp history is gone',
  not exists (select 1 from teamup.customers where email = 'zed@x.com' or linked_user = :'Z1')
  and not exists (select 1 from teamup.attendances where email = 'zed@x.com')
  and not exists (select 1 from teamup.invoices where email = 'zed@x.com'));
insert into teamup.attendances (email, customer_name, starts_at, class_type, status)
  values ('zed@x.com', 'Zed Closer', now() - interval '100 days', 'Water Polo Practice', 'Attended');
select pg_temp.chk('015: ...and a later TeamUp import leaves them out, without keeping their email',
  not exists (select 1 from teamup.attendances where email = 'zed@x.com')
  and teamup.upsert_customer('{"Email": " ZED@x.com ", "Customer": "Zed Closer"}', 'memberships') is null
  and not exists (select 1 from teamup.customers where email = 'zed@x.com')
  and not exists (select 1 from teamup.closed_people where hash like '%zed%'));
select pg_temp.chk('015: their name is taken out of the activity log, and the closing is logged',
  not exists (select 1 from public.activity_log where summary like '%Zed%' or actor_name like '%Zed%'
    or subject_name like '%Zed%')
  and pg_temp.logged('blocked', 'Blocked Closed account: Testing the log')
  and pg_temp.logged('account_closed', 'A player closed their account'));
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('015: coaches no longer see them in the member list',
  not exists (select 1 from public.coach_members() where id = :'Z1'::uuid)
  and exists (select 1 from public.coach_members() where id = :'A1'::uuid));
reset role;
select public.close_account_stripe_done(:'Z1');
select pg_temp.chk('015: once Stripe is done, the Stripe customer id is forgotten',
  (select stripe_customer_id is null from public.profiles where id = :'Z1'));

-- ---- 016: treasurer's report and attendance trends ----------------------------------------------------------------
-- Money in March 2030: a practice paid by card and half refunded, an event, a membership refunded in full, and a
-- session a coach marked as paid in cash.
insert into public.practices (id, title, kind, name, fee_cents, starts_at, ends_at, opens_at, cancel_by) values
  ('ef600000-0000-0000-0000-0000000000a1', 'MLK Pool', 'practice', '', null, timestamptz '2030-03-04 18:45-08',
    timestamptz '2030-03-04 20:30-08', timestamptz '2030-02-01 00:00-08', timestamptz '2030-03-04 16:45-08'),
  ('ef600000-0000-0000-0000-0000000000a2', 'CCSF', 'event', 'Spring Invitational', 2500,
    timestamptz '2030-03-07 09:00-08', timestamptz '2030-03-07 17:00-08', timestamptz '2030-02-01 00:00-08',
    timestamptz '2030-03-06 09:00-08'),
  ('ef600000-0000-0000-0000-0000000000a3', 'MLK Pool', 'practice', '', null, timestamptz '2030-03-11 18:45-07',
    timestamptz '2030-03-11 20:30-07', timestamptz '2030-02-01 00:00-08', timestamptz '2030-03-11 16:45-07');
insert into public.signups (id, practice_id, user_id, role, status, amount_cents, paid_via,
  stripe_payment_intent) values
  ('ef600000-0000-0000-0000-0000000000b1', 'ef600000-0000-0000-0000-0000000000a1', :'A1', 'field', 'confirmed', 1500,
    'stripe', 'pi_rep_1'),
  ('ef600000-0000-0000-0000-0000000000b2', 'ef600000-0000-0000-0000-0000000000a2', :'A1', 'field', 'confirmed', 2500,
    'stripe', 'pi_rep_2'),
  ('ef600000-0000-0000-0000-0000000000b3', 'ef600000-0000-0000-0000-0000000000a3', :'A2', 'field', 'confirmed', 1500,
    'manual', null);
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, payment_intent, fee_cents,
  refund_for, created_at) values
  (:'A1', 'ef600000-0000-0000-0000-0000000000b1', 'drop_in', 'Practice Mon Mar 4', 1500, 'pi_rep_1', null, 74, null,
    timestamptz '2030-03-01 10:00-08'),
  (:'A1', 'ef600000-0000-0000-0000-0000000000b1', 'refund', 'Refund: Practice Mon Mar 4', -750, 're_rep_1', null, null,
    'pi_rep_1', timestamptz '2030-03-04 12:00-08'),
  (:'A1', 'ef600000-0000-0000-0000-0000000000b2', 'drop_in', 'Spring Invitational', 2500, 'pi_rep_2', null, null, null,
    timestamptz '2030-03-02 10:00-08'),
  (:'A2', null, 'membership', 'Monthly membership', 4500, 'in_rep_3', 'pi_rep_3', 161, null,
    timestamptz '2030-03-03 10:00-08'),
  (:'A2', null, 'refund', 'Refund: Monthly membership', -4500, 're_rep_3', null, null, 'pi_rep_3',
    timestamptz '2030-04-01 10:00-07'),
  (:'A2', null, 'drop_in', 'Practice in February', 1500, 'pi_rep_4', null, 74, null, timestamptz '2030-02-28 23:30-08');
select pg_temp.as_user(:'COACH');
set role authenticated;
create temp table rep as select * from public.coach_money_report('2030-03-01', '2030-03-31');
create temp table rep_lines as select * from public.coach_money_lines('2030-03-01', '2030-04-30');
reset role;
select pg_temp.chk('016: the treasurer''s report adds up each month by what was paid for, net of refunds and Stripe'
    ' fees',
  (select payments = 1 and gross_cents = 1500 and refunds_cents = 750 and fees_cents = 74 and net_cents = 676
    and fees_unknown = 0
   from rep where category = 'Practices')
  and (select gross_cents = 2500 and fees_unknown = 1 and net_cents = 2500 from rep where category = 'Events')
  and (select gross_cents = 4500 and refunds_cents = 0 and net_cents = 4339 from rep where category = 'Memberships')
  and (select payments = 1 and gross_cents = 1500 and net_cents = 1500 from rep where category = 'Paid to a coach')
  and (select count(*) = 4 and bool_and(month = '2030-03-01') from rep));
select pg_temp.chk('016: a refund counts in the month it was made, against the membership it refunded; months use'
    ' Pacific time',
  (select category = 'Memberships' and month = '2030-04-01' from rep_lines where stripe_id = 're_rep_3')
  and not exists (select 1 from rep_lines where stripe_id = 'pi_rep_4'));
-- Attendance: two practices five weeks back (one full, with a no-show, a late cancel and a waitlist), and TeamUp
-- history
-- eight weeks ago (one row already carried over onto an app session, which is not counted twice).
-- A Wednesday at noon Pacific, five weeks back, so the two sessions an hour apart always fall in the same week and on
-- the same day, whatever time the tests run. Use a dedicated pool label to avoid other fixtures in those slots.
select (date_trunc('week', now() at time zone 'America/Los_Angeles') - interval '5 weeks' + interval '2 days 12 hours')
  at time zone 'America/Los_Angeles' as t35 \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
  ('ef600000-0000-0000-0000-0000000000c1', 'Attendance report pool', :'t35'::timestamptz,
    :'t35'::timestamptz + interval '105 minutes', 2, 1, now() - interval '40 days',
    (:'t35'::timestamptz - interval '2 hours')),
  ('ef600000-0000-0000-0000-0000000000c2', 'Attendance report pool', :'t35'::timestamptz + interval '1 hour',
    :'t35'::timestamptz + interval '165 minutes', 4, 0, now() - interval '40 days',
    (:'t35'::timestamptz - interval '1 hour'));
insert into public.signups (practice_id, user_id, role, status, amount_cents, paid_via, no_show, late_cancel,
  cancel_reason) values
  ('ef600000-0000-0000-0000-0000000000c1', :'A1', 'field', 'confirmed', 0, 'membership', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A2', 'field', 'confirmed', 1500, 'stripe', true, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A3', 'goalie', 'confirmed', 1500, 'stripe', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A4', 'field', 'waitlist', 1500, null, false, false, null),
  ('ef600000-0000-0000-0000-0000000000c2', :'A1', 'field', 'confirmed', 0, 'membership', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c2', :'A4', 'field', 'cancelled', 1500, null, false, true, 'self');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id) values
  ('tu1@x.com', 'TU One', now() - interval '56 days', 'Water Polo Practice', 'attended', null),
  ('tu2@x.com', 'TU Two', now() - interval '56 days', 'Water Polo Practice', 'registered', null),
  ('tu3@x.com', 'TU Three', now() - interval '56 days', 'Water Polo Practice', 'no show', null),
  ('tu1@x.com', 'TU One', now() - interval '54 days', 'Water Polo Practice', 'late cancelled', null),
  ('tu2@x.com', 'TU Two', now() - interval '56 days', 'Water Polo Practice', 'attended',
    'ef600000-0000-0000-0000-0000000000c1');
select date_trunc('week', (:'t35'::timestamptz) at time zone 'America/Los_Angeles')::date as app_week,
       date_trunc('week', (now() - interval '56 days') at time zone 'America/Los_Angeles')::date as tu_week,
       date_trunc('week', (now() - interval '54 days') at time zone 'America/Los_Angeles')::date as tu_week2 \gset
-- That row came over as A2's app signup (034 counts a matched TeamUp booking only while it is not carried over).
insert into teamup.customers (email, name, linked_user) values ('tu2@x.com', 'TU Two', :'A2');
update public.signups set from_teamup = true where practice_id = 'ef600000-0000-0000-0000-0000000000c1'
  and user_id = :'A2';
select pg_temp.as_user(:'COACH');
set role authenticated;
create temp table wk as select * from public.coach_attendance_weeks(12);
create temp table slots as select * from public.coach_attendance_slots(60);
reset role;
update public.signups set from_teamup = false where practice_id = 'ef600000-0000-0000-0000-0000000000c1'
  and user_id = :'A2';
delete from teamup.customers where email = 'tu2@x.com';
select pg_temp.chk('016: attendance per week counts sessions, players who came, no-shows, late cancels, spots and the'
    ' waitlist',
  (select sessions = 2 and attended = 3 and players = 2 and no_shows = 1 and late_cancels = 1 and spots = 7
    and waitlisted = 1
   from wk where week = :'app_week' and source = 'app')
  and (select count(*) = 12 from wk) and (select count(distinct week) = 12 from wk));
select pg_temp.chk('016: TeamUp history continues the trend, without the rows already carried over',
  (select sum(sessions) = case when :'tu_week' = :'tu_week2' then 2 else 2 end and sum(attended) = 2
    and sum(no_shows) = 1
          and sum(late_cancels) = 1 from wk where week in (:'tu_week',
            :'tu_week2') and source = 'teamup' and spots is null)
  and (select players = 2 from wk where week = :'tu_week' and source = 'teamup'));
select pg_temp.chk('016: each weekly time slot shows how full it runs and how many waited',
  (select sessions = 1 and avg_attended = 2.0 and avg_spots = 3.0 and fill_pct = 67 and avg_waitlisted = 1.0
    and no_shows = 1
   from slots where place = 'Attendance report pool'
     and weekday = extract(isodow from (:'t35'::timestamptz) at time zone 'America/Los_Angeles')
     and start_time = to_char((:'t35'::timestamptz) at time zone 'America/Los_Angeles', 'FMHH12:MI AM'))
  and (select fill_pct = 25 and late_cancels = 1 from slots where place = 'Attendance report pool'
       and start_time = to_char((:'t35'::timestamptz + interval '1 hour') at time zone 'America/Los_Angeles',
         'FMHH12:MI AM')
       and weekday = extract(isodow from (:'t35'::timestamptz + interval '1 hour') at time zone
         'America/Los_Angeles')));
select pg_temp.as_user(:'A1');
select pg_temp.fails('016: players cannot read the treasurer''s report',
  'select * from public.coach_money_report(''2030-01-01'', ''2030-12-31'')', 'Coaches only');
select pg_temp.fails('...or attendance trends', 'select * from public.coach_attendance_weeks(4)',
  'Coaches and admins only');
