-- ---- 006: moving over from TeamUp (made-up rows in the exact shape of TeamUp's exports) -------------------------
reset role;
insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing, sort)
  values ('Quarterly', 16500, 'month', 3, 8, 'subscription', 2);
select pg_temp.as_user(:'D');
-- The 18 customer columns that start every Customer Memberships and All Attendances row.
create function pg_temp.cust(p_name text, p_email text, p_gender text default 'Woman',
  p_pronouns text default 'she/her')
returns jsonb language sql as $$
  select jsonb_build_object('Customer', p_name, 'Email', p_email, 'USAWP #', '', 'Gender', p_gender, 'Pronouns',
    p_pronouns,
    'Address Line 1', '5701 3rd St', 'Address Line 2', '', 'City', 'San Francisco', 'Region', 'CA', 'Postcode', '94124',
    'Country', 'United States', 'Marketing Preference', '', 'Phone', '4155550199', 'Gender (binary)', '',
    'Date of birth', '1991-03-04', 'Emergency Contact Name', 'Em Contact', 'Emergency Contact Phone', 'call my mum',
    'Emergency Contact Relationship', 'Sibling')
$$;
create function pg_temp.d(p_days int) returns text language sql as $$
  select to_char((now() at time zone 'America/Los_Angeles')::date + p_days, 'YYYY-MM-DD') $$;
grant execute on function pg_temp.cust(text, text, text, text), pg_temp.d(int) to public;

-- FP is 6 days out because no earlier test puts a practice on that day. Earlier practices start at now() + N days,
-- so at the time of day the tests run; on a shared day, an evening run puts one beside 6:45 PM and the import
-- matches it instead of FP.
\set FP a9100000-0000-0000-0000-000000000001
\set BP a9200000-0000-0000-0000-000000000002
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'FP', 'MLK Pool',
   ((now() at time zone 'America/Los_Angeles')::date + 6 + time '18:45') at time zone 'America/Los_Angeles',
                     ((now() at time zone 'America/Los_Angeles')::date + 6 + time '20:30') at time zone
                       'America/Los_Angeles', 1, 1);
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BP', 'bootcamp', 'Beginner bootcamp', 'MLK Pool',
  ((now() at time zone 'America/Los_Angeles')::date + 4 + time '10:00') at time zone 'America/Los_Angeles',
  ((now() at time zone 'America/Los_Angeles')::date + 4 + time '11:30') at time zone 'America/Los_Angeles', 3000, 10,
    0);
\set BP2 a9200000-0000-0000-0000-000000000003
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BP2', 'bootcamp', 'Beginner bootcamp', 'MLK Pool',
  ((now() at time zone 'America/Los_Angeles')::date + 6 + time '10:00') at time zone 'America/Los_Angeles',
  ((now() at time zone 'America/Los_Angeles')::date + 6 + time '11:30') at time zone 'America/Los_Angeles', 3000, 10,
    0);
select pg_temp.chk('006 setup: FP is the only practice on its day, so the import cannot match an earlier test''s'
    ' practice whatever the time',
  not exists (select 1 from public.practices where kind = 'practice' and not cancelled and id <> :'FP'
              and (starts_at at time zone 'America/Los_Angeles')::date = (now() at time zone
                'America/Los_Angeles')::date + 6));

select pg_temp.as_user(:'K');
select pg_temp.fails('006: players cannot import TeamUp data',
  'select public.coach_teamup_import(''customer_list'', ''[]''::jsonb)', 'permission denied');
select pg_temp.as_user(:'D');
select public.coach_teamup_import_begin('[{"kind":"customer_list","file":"customer-list.csv",'
    '"columns":["Full Name","Email"],"row_count":1,"chunk_count":1}]'::jsonb) as staged_run \gset
select pg_temp.chk('006: staged TeamUp customer row is not published before publication',
  (select count(*) = 0 from teamup.customers where email = 'staged-teamup@example.test'));
select public.coach_teamup_import_chunk(:'staged_run', 'customer_list', 0,
  '[{"Full Name":"Staged Person","Email":"staged-teamup@example.test"}]'::jsonb, 'customer-list.csv') as staged_chunk;
select pg_temp.fails('006: replayed TeamUp chunk with different rows is refused',
  'select public.coach_teamup_import_chunk(' || quote_literal(:'staged_run') ||
    ', ''customer_list'', 0, ''[{"Full Name":"Changed Person","Email":"staged-teamup@example.test"}]''::jsonb,'
      ' ''customer-list.csv'')',
  'has different rows');
select pg_temp.chk('006: staged TeamUp replay leaves the live customer out',
  (select count(*) = 0 from teamup.customers where email = 'staged-teamup@example.test'));
update teamup.import_worker_config set available = true, last_worker_run_at = clock_timestamp() where singleton;
select public.coach_teamup_import_publish(:'staged_run') as staged_publish \gset
select public.process_teamup_import_queue();
select pg_temp.chk('006: staged TeamUp publish adds the customer in one transaction',
  (select count(*) = 1 from teamup.customers where email = 'staged-teamup@example.test'));
select pg_temp.chk('006: replaying TeamUp publication is acknowledged',
  ((select public.coach_teamup_import_publish(:'staged_run') ->> 'already') = 'true'));
delete from teamup.customers where email = 'staged-teamup@example.test';
select pg_temp.as_user(:'D');
select pg_temp.fails('006: players cannot read the TeamUp tables', 'select count(*) from teamup.customers',
  'permission denied');
select pg_temp.as_user(:'D');
select pg_temp.fails('006: a file with the wrong columns is refused',
  'select public.coach_teamup_import(''memberships'', ''[{"Customer": "x", "Email": "x@y.z"}]''::jsonb, true)',
    'no "Membership" column', 'service_role');

-- Customer List (the master list, including people without an email)
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Tess Teamup', 'Email', ' Tess@Example.com ', 'USAWP #', '123456', 'Gender', 'Female',
    'Pronouns', 'she/her', 'Marketing Preference', '', 'Date of birth', '1990-05-01', 'Date of Birth', '1990-05-01',
    'Phone Number', '4155550111', 'Address Line 1', '1 Pool St', 'Address Line 2', '', 'City', 'San Francisco',
      'Region', 'CA',
    'Postcode', '94124', 'Country', 'United States', 'Registration Blocked', 'No', 'Failed Payments', 'No', 'Status',
      'converted',
    'Account Claimed', 'Yes', 'Customer Issues', 'USAWP 2022, COVID vaccinated 2021-04-01; Booster 2022-01-10',
    'Emergency Contact Name', 'Ed', 'Emergency Contact Relationship', 'Partner', 'Emergency Contact Phone',
      '4155550112',
    '# Events with Registered or Attended Status', '12', 'Total Spend', '$60.00'),
  jsonb_build_object('Full Name', 'Nora Noemail', 'Email', '', 'Date of birth',
    (now()::date - interval '15 years')::date::text, 'Phone Number', '415555013',
    'Registration Blocked', 'No', 'Failed Payments', 'No', 'USAWP #', '-12'),
  jsonb_build_object('Full Name', 'Nora  Noemail', 'Email', '', 'Date of birth', '1985-01-01', 'Phone Number',
    '4155550140',
    'Registration Blocked', 'No', 'Failed Payments', 'No'),
  jsonb_build_object('Full Name', 'Hal Hidden', 'Email', '', 'Date of birth', '1980-02-02', 'Phone Number',
    '4155550150',
    'Registration Blocked', 'No', 'Failed Payments', 'No'),
  jsonb_build_object('Full Name', 'Fay Failing', 'Email', 'fay@example.com', 'Registration Blocked', 'No',
    'Failed Payments', 'Yes'),
  jsonb_build_object('Full Name', 'Bob Blocked', 'Email', 'bob@example.com', 'Registration Blocked', 'Yes',
    'Failed Payments', 'No')
), true, 'customer_list.csv');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Nora Noemail', 'Email', '', 'Date of birth',
    (now()::date - interval '15 years')::date::text, 'Phone Number', '415555013',
    'Registration Blocked', 'No', 'Failed Payments', 'No')), true, 'customer_list.csv');
select pg_temp.chk('006: Customer List: one person per email, people without one kept once each (importing again adds'
    ' nobody)',
  (select count(*) = 6 and count(*) filter (where email is null) = 3 from teamup.customers));
select pg_temp.chk('...emails are lower-cased and trimmed; TeamUp''s binary gender column is not kept; COVID and'
    ' booster notes are dropped',
  (select email = 'tess@example.com' and gender is null and notes = 'USAWP 2022' and total_spend_cents = 6000
   from teamup.customers where name = 'Tess Teamup'));

-- Customer Memberships
select public.coach_teamup_import('memberships', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'TESS@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'cancelled', 'Start Date', '2023-01-05', 'Renewal Date', '', 'Expiration Date', '', 'Processor',
      'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Membership', 'Tsunami Waitlist', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2024-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', ''),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'active', 'Start Date', pg_temp.d(-10), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring', 'Type', 'recurring plan',
    'Status', 'upgraded', 'Start Date', '2024-02-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring',
    'Type', 'recurring plan', 'Status', 'active', 'Start Date', pg_temp.d(-100), 'Renewal Date', '', 'Expiration Date',
      '', 'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Ann Annual', 'annt@example.com') || jsonb_build_object('Membership', 'Annual Membership - Bills Once',
    'Type', 'prepaid',
    'Status', 'active', 'Start Date', pg_temp.d(-200), 'Renewal Date', '', 'Expiration Date', pg_temp.d(165),
      'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Membership',
    '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Type', 'pack',
    'Status', 'active', 'Start Date', pg_temp.d(-30), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Complimentary Membership', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', '',
      'Other Active Memberships', 'Tsunami Member'),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Tsunami Member', 'Type', 'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', ''),
  pg_temp.cust('Fay Failing', 'fay@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'active', 'Start Date', '2022-06-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Hal Hidden', 'hal@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Monthly Membership - Recurring', 'Type', 'recurring plan',
    'Status', 'completed', 'Start Date', '2021-06-01', 'Renewal Date', '', 'Expiration Date', '2021-12-01',
      'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Bob Blocked', 'bob@example.com', 'Man', 'he/him') || jsonb_build_object('Membership', 'Tsunami Member',
    'Type', 'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', '')
), true, 'customer_memberships.csv');
select pg_temp.chk('006: Customer Memberships: gender and other details fill in, blanks never wipe a value; people are'
    ' matched on email whatever the case',
  (select gender = 'Woman' and usaw_number = '123456'
    and in_customer_list from teamup.customers where email = 'tess@example.com')
  and (select count(*) = 12 from teamup.customers) and (select count(*) = 12 from teamup.memberships));

-- All Attendances (past history and future registrations), Invoices, Account Credits
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-04', 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Attended'),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-06', 'Time', '7 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'No show'),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', pg_temp.d(6), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Registered'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', pg_temp.d(6), 'Time', '7 p.m.',
    'Class Type', 'Goalie - Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Registered'),
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com') || jsonb_build_object('Date', pg_temp.d(5), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'CCSF', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      'Quarterly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Registered'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-20), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-13), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(4), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Registered')
), true, 'attendances.csv');
select public.coach_teamup_sync();
select public.coach_teamup_import('invoices', jsonb_build_array(
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2025-11-04', 'Total', '$15.00', 'Payment date',
    '2025-11-04T10:00:00-08:00', 'Customer', 'Tess Teamup',
    'Email', 'tess@example.com', 'Customer Membership', '', 'Description',
      'Class Registration: Water Polo Practice (Nov 4)', 'Refunds', '$0.00', 'Refund Date', ''),
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$45.00', 'Payment date',
    '2026-10-01T09:00:00-07:00', 'Customer', 'Fay Failing',
    'Email', 'fay@example.com', 'Customer Membership', 'Monthly Membership - Recurring', 'Description',
      'Membership Purchase: Monthly Membership - Recurring', 'Refunds', '', 'Refund Date', ''),
  jsonb_build_object('Status', 'Failed', 'Invoice date', '2026-11-01', 'Total', '$45.00', 'Payment date', '',
    'Customer', 'Fay Failing',
    'Email', 'fay@example.com', 'Customer Membership', 'Monthly Membership - Recurring', 'Description',
      'Membership Purchase: Monthly Membership - Recurring', 'Refunds', '', 'Refund Date', '')
), true, 'invoices.csv');
select public.coach_teamup_import('account_credits', jsonb_build_array(
  jsonb_build_object('Customer', 'Tess Teamup', 'Email', 'tess@example.com', 'Created', '2025-01-01', 'Amount',
    '$10.00', 'Balance', '$10.00', 'Memo', 'Pool closed')
), true, 'account_credits.csv');
select pg_temp.chk('006: TeamUp times are read in Pacific time ("6:45 p.m.", "7 p.m.") and money in cents',
  (select starts_at = timestamptz '2025-11-04 18:45-08' from teamup.attendances where email = 'tess@example.com'
    and status = 'attended')
  and (select starts_at = timestamptz '2025-11-06 19:00-08' from teamup.attendances where email = 'tess@example.com'
    and status = 'no show')
  and (select total_cents = 1500
    and payment_at = timestamptz '2025-11-04 10:00-08' from teamup.invoices where email = 'tess@example.com'));
select pg_temp.chk('006: future registrations are matched to the session here (a TeamUp goalie class listed at 7 PM'
    ' joins the 6:45 practice), others are listed for a coach',
  (select practice_id = :'FP' and role = 'field' from teamup.attendances where email = 'tess@example.com'
    and status = 'registered')
  and (select practice_id = :'FP' and role = 'goalie' from teamup.attendances where email = 'mia@example.com')
  and (select practice_id = :'BP' from teamup.attendances where email = 'pam@example.com' and starts_at > now())
  and (select jsonb_array_length(public.coach_teamup_summary() -> 'unmatched_registrations') = 1));
select pg_temp.chk('006: a TeamUp registration holds its spot: the practice shows it, and the next person is'
    ' waitlisted',
  public.spots_taken(:'FP', 'field') = 1
  and exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name = 'Tess T. (TeamUp)'
    and user_id is null));
select pg_temp.as_user(:'U2');
select pg_temp.chk('...', (select status = 'waitlist' from public.claim_spot(:'FP', 'field')));

-- What carries over
select pg_temp.as_user(:'D');
create temp table tu as select * from public.coach_teamup_people();
select pg_temp.chk('006: Monthly: covered until the day before the next billing date after the import',
  (select entitlements -> 'membership' ->> 'plan' = 'Monthly'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date - 10 + interval '1 month')::date::timestamp at time zone 'America/Los_Angeles')
   from tu where email = 'mia@example.com'));
select pg_temp.chk('006: Quarterly: every 3 months from the start date',
  (select entitlements -> 'membership' ->> 'plan' = 'Quarterly'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date - 100 + interval '6 months')::date::timestamp at time zone
            'America/Los_Angeles')
   from tu where email = 'quinn@example.com'));
select pg_temp.chk('006: Annual: through its expiration date',
  (select entitlements -> 'membership' ->> 'plan' = 'Annual'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date + 166)::timestamp at time zone 'America/Los_Angeles')
   from tu where email = 'annt@example.com'));
select pg_temp.chk('006: a 4-pack with 3 TeamUp bookings (the future registration included) leaves 1 credit, for'
    ' bootcamps only',
  (select entitlements -> 'credits' -> 0 ->> 'count' = '1'
    and entitlements -> 'credits' -> 0 -> 'kinds' ->> 0 = 'bootcamp'
          and entitlements -> 'membership' = 'null'::jsonb from tu where email = 'pam@example.com'));
select pg_temp.chk('006: Complimentary carries over; "Tsunami Member" and "Tsunami Waitlist" are notes only',
  (select (entitlements -> 'membership' ->> 'complimentary')::boolean
    and entitlements -> 'notes' ->> 0 like 'Tsunami Member%' from tu where email = 'cora@example.com')
  and (select entitlements -> 'membership' = 'null'::jsonb and entitlements -> 'notes' ->> 0 like 'Tsunami Waitlist%'
              and (entitlements ->> 'credit_balance_cents')::int = 1000 from tu where email = 'tess@example.com'));
select pg_temp.chk('006: a recurring membership whose last payment failed is not carried over',
  (select entitlements -> 'membership' = 'null'::jsonb
    and entitlements -> 'skipped' -> 0 ->> 'reason' = 'its last payment failed'
          and 'failed payments in TeamUp' = any (flags) from tu where email = 'fay@example.com'));
select pg_temp.chk('006: coaches see who needs a look: no email, same name, odd USA Water Polo number, credit balance',
  -- both Noras, and Hal until the emails file
  (select count(*) = 3 from tu where email is null and 'same name as someone else' = any (flags)
    and 'no email' = any (flags))
  and (select odd_usaw from tu where email is null and usaw_number = '-12')
  and (select 'account credit balance' = any (flags) from tu where email = 'tess@example.com'));

-- The Name,Email file for people TeamUp has no email for
select public.coach_teamup_import('emails', jsonb_build_array(
  jsonb_build_object('Name', 'Hal Hidden', 'Email', 'hal@example.com'),
  jsonb_build_object('Name', 'nora noemail', 'Email', 'nora@example.com'),
  jsonb_build_object('Name', 'Gina Ghost', 'Email', 'gina@example.com')), false, 'emails.csv') as em \gset
select pg_temp.chk('006/030: Name,Email file: a name whose email another TeamUp person already has is listed for'
    ' review,'
  || ' not combined (James confirms each merge); a name shared by two people, or no one, is listed for a coach',
  (:'em'::jsonb ->> 'matched')::int = 0 and :'em'::jsonb -> 'review' -> 0 ->> 'email' = 'hal@example.com'
  and :'em'::jsonb -> 'ambiguous' -> 0 ->> 'name' = 'nora noemail'
  and :'em'::jsonb -> 'unmatched' -> 0 ->> 'email' = 'gina@example.com'
  and (select count(*) = 2 from teamup.customers where teamup.norm_name(name) = 'hal hidden'));
select pg_temp.chk('030: ...the pair shows under possible duplicates, with why, and can be merged',
  exists (select 1 from public.coach_teamup_duplicates() d where d.a ->> 'name' = 'Hal Hidden'
    and d.b ->> 'name' = 'Hal Hidden'
          and 'the emails file gives them the same email' = any (d.matches) and 'same name' = any (d.matches)
            and d.can_merge));
select d.a ->> 'id' as hal_a, d.b ->> 'id' as hal_b from public.coach_teamup_duplicates() d
  where d.a ->> 'name' = 'Hal Hidden' and d.b ->> 'name' = 'Hal Hidden' \gset
select public.coach_teamup_merge(:'hal_a', :'hal_b');
select pg_temp.chk('030: once a coach merges them: one record, with the email, on the Customer List, the no-email'
    ' fingerprint remembered',
  (select count(*) = 1 and bool_and(email = 'hal@example.com' and in_customer_list and fingerprint is null)
   from teamup.customers where teamup.norm_name(name) = 'hal hidden')
  and exists (select 1 from teamup.aliases a join teamup.customers c on c.id = a.customer
              where c.email = 'hal@example.com' and a.key = 'fp:hal hidden|1980-02-02|4155550150')
  and not exists (select 1 from public.coach_teamup_duplicates() d where d.a ->> 'name' = 'Hal Hidden'
    and d.b ->> 'name' = 'Hal Hidden'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Hal Hidden', 'Email', '', 'Date of birth', '1980-02-02', 'Phone Number',
    '4155550150',
    'Registration Blocked', 'No', 'Failed Payments', 'No')), false, 'customer_list.csv');
select pg_temp.chk('...and uploading the Customer List again does not bring the person back without an email',
  (select count(*) = 1 from teamup.customers where teamup.norm_name(name) = 'hal hidden'));
select pg_temp.chk('006: a TeamUp birthday that makes someone under 18 is left out and flagged; adult birthdays are'
    ' kept',
  (select birthday is null and birthday_left_out and 'birthday left out: TeamUp had them under 18' = any (flags)
   from tu where email is null and usaw_number = '-12')
  and (select birthday = date '1985-01-01' and not birthday_left_out from tu where email is null
    and phone = '4155550140'));
select id as nora_kid from teamup.customers where email is null and usaw_number = '-12' \gset
select public.coach_teamup_set_email(:'nora_kid', 'Nora.Kid@Example.com');
select pg_temp.chk('...and a coach can give one an email by hand',
  (select email = 'nora.kid@example.com' from teamup.customers where id = :'nora_kid'));

-- Connecting happens automatically on a verified email (James: no "Connect your TeamUp history?" question)
\set T1 e7100000-0000-0000-0000-000000000001
\set T2 e7200000-0000-0000-0000-000000000002
\set T3 e7300000-0000-0000-0000-000000000003
\set T4 e7400000-0000-0000-0000-000000000004
\set T5 e7500000-0000-0000-0000-000000000005
reset role;
alter table public.profiles disable trigger zz_test_complete_profile;   -- these players start with blank profiles
insert into auth.users (id, email, raw_user_meta_data) values (:'T1', 'Mia@Example.com', '{}'), (:'T3',
  'pam.new@example.com', '{"full_name":"Pam Pack"}'),
  (:'T4', 'cora@example.com', '{"full_name":"Cora Comp"}'), (:'T5', 'bob@example.com', '{"full_name":"Bob Blocked"}');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values (:'T2', 'quinn@example.com', '{}',
  null);
alter table public.profiles enable trigger zz_test_complete_profile;
insert into public.agreement_acceptances (user_id, agreement_id)
  select :'T1', id from public.current_agreements where kind in ('code_of_conduct', 'usa_water_polo', 'payment');
select pg_temp.as_user(:'T1');
select pg_temp.chk('006: signing up with a matching verified email connects the TeamUp history straight away, carrying'
    ' the membership over until its TeamUp end date',
  (select m.source = 'teamup' and pl.name = 'Monthly' and m.status = 'active' and m.cancel_at_period_end
    and m.stripe_subscription_id is null
          and m.current_period_end = (((now() at time zone 'America/Los_Angeles')::date - 10 + interval
            '1 month')::date::timestamp at time zone 'America/Los_Angeles')
   from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = :'T1')
  and (public.my_teamup_history() -> 0 ->> 'name') = 'Mia Monthly');
select pg_temp.chk('...pre-fills the profile from TeamUp and asks the player to confirm it before signing up',
  (select first_name = 'Mia' and last_name = 'Monthly' and pronouns = 'she/her' and gender = 'Woman'
    and profile_confirmed_at is null
          and phone = '4155550199' and birthday = date '1991-03-04' and city = 'San Francisco'
            and emergency_phone = 'call my mum'
   from public.profiles where id = :'T1')
  and (public.my_price(:'FP') ->> 'problem') like '%emergency contact phone number%');
select pg_temp.chk('...turns the future TeamUp registration into a signup that keeps its spot, marked as paid in'
    ' TeamUp',
  (select status = 'confirmed' and role = 'goalie' and from_teamup and paid_via = 'teamup' and amount_cents = 0
   from public.signups where user_id = :'T1' and practice_id = :'FP')
  and public.spots_taken(:'FP', 'goalie') = 1
  and not exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name like 'Mia%(TeamUp)'));
-- James: this month's TeamUp practices count toward the 8 (the switch-over will be mid-month).
reset role;
select public.membership_used(:'T1', now()) as used_before \gset
select pg_temp.as_user(:'D');
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Drop in',
    'Membership', '', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles') - interval '1 day', 'YYYY-MM-DD'),
    'Time', '7 p.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach', 'Booking Method',
      'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Attended')));
reset role;
select pg_temp.chk('006: a connected member''s TeamUp practices this month count toward their 8 (late cancels too; not'
    ' drop-ins or other months)',
  public.membership_used(:'T1', now()) = :used_before + 2);
select pg_temp.as_user(:'U2');
select pg_temp.chk('006: other players see no one else''s TeamUp history', public.my_teamup_history() = '[]'::jsonb);

select pg_temp.chk('006: an account whose email is not verified yet is not connected',
  not exists (select 1 from teamup.customers where linked_user = :'T2'));
reset role;
update auth.users set email_confirmed_at = now() where id = :'T2';
select pg_temp.chk('...and is connected as soon as the email is verified',
  (select c.email = 'quinn@example.com' from teamup.customers c where c.linked_user = :'T2')
  and public.member_covers(:'T2', now()));
select pg_temp.chk('006: Complimentary carries over automatically too, covering Olympic Club; so does a TeamUp'
    ' registration block',
  public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp' and public.pricing_for(:'T5', :'Q2') ->> 'via' = 'blocked');

select pg_temp.as_user(:'D');
select id as cora from teamup.customers where email = 'cora@example.com' \gset
select id as pam from teamup.customers where email = 'pam@example.com' \gset
select id as mia from teamup.customers where email = 'mia@example.com' \gset
select id as quinn from teamup.customers where email = 'quinn@example.com' \gset
select pg_temp.chk('006: a different email is not connected automatically',
  (select linked_user is null from teamup.customers where id = :'pam'));
select public.coach_teamup_link(:'pam', :'T3');
select pg_temp.chk('...but a coach can connect it by hand: the registration becomes a signup paid in TeamUp, and the 1'
    ' credit left pays for another bootcamp',
  (select paid_via = 'teamup' and from_teamup from public.signups where user_id = :'T3' and practice_id = :'BP')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and public.pricing_for(:'T3', :'BP2') ->> 'via' = 'credit'
  and public.pricing_for(:'T3', :'FP') ->> 'via' = 'stripe');
select pg_temp.fails('006: a TeamUp record connected to one account cannot be connected to another',
  'select public.coach_teamup_link(' || quote_literal(:'mia') || ', ' || quote_literal(:'T3') || ')',
    'already connected', 'postgres');
select public.coach_teamup_unlink(:'mia');
select pg_temp.chk('006: disconnecting takes back the membership and the future signup; the registration holds its'
    ' spot again',
  not public.member_covers(:'T1', now())
  and not exists (select 1 from public.signups where user_id = :'T1' and practice_id = :'FP' and status = 'confirmed')
  and public.spots_taken(:'FP', 'goalie') = 1
  and exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name = 'Mia M. (TeamUp)'));
select public.coach_teamup_unlink(:'cora');
select public.coach_teamup_sync();
select pg_temp.chk('...and a coach''s disconnect is not undone by the next import',
  (select linked_user is null and no_auto_link from teamup.customers where id = :'cora')
  and (select linked_user is null from teamup.customers where id = :'mia'));
select public.coach_teamup_link(:'cora', :'T4');
select pg_temp.chk('...until a coach connects them again', public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp');

-- Re-importing before switch-over brings connected people up to date
select public.coach_teamup_import('memberships', jsonb_build_array(
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring',
    'Type', 'recurring plan', 'Status', 'cancelled', 'Start Date', pg_temp.d(-100), 'Renewal Date', '',
      'Expiration Date', '', 'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Membership',
    '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Type', 'pack',
    'Status', 'active', 'Start Date', pg_temp.d(-30), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Complimentary Membership', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', '',
      'Other Active Memberships', '')
), true, 'customer_memberships.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-04', 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-20), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-13), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(10), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Registered')
), true, 'attendances.csv');
select pg_temp.chk('006: uploading a report again replaces the earlier upload',
  (select count(*) = 4 from teamup.attendances));
select public.coach_teamup_sync();
select pg_temp.chk('006: after a re-import, a membership cancelled in TeamUp stops covering here',
  not public.member_covers(:'T2', now()) and public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp');
select pg_temp.chk('...a registration cancelled in TeamUp is cancelled here, and credits follow TeamUp''s latest count',
  (select status = 'cancelled' from public.signups where user_id = :'T3' and practice_id = :'BP')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup'));
select public.coach_teamup_sync();
select pg_temp.chk('...and finishing the import again changes nothing',
  (select count(*) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and (select count(*) from public.signups where user_id = :'T3') = 1);
