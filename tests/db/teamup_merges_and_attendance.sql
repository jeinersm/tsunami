-- ---- 030: combining TeamUp records that belong to one person (a coach confirms each merge) ---------------------
reset role;
select pg_temp.as_user(:'D');
\set MP e3000000-0000-0000-0000-0000000000a1
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'MP', 'MLK Pool',
   ((now() at time zone 'America/Los_Angeles')::date + 12 + time '18:45') at time zone 'America/Los_Angeles',
                     ((now() at time zone 'America/Los_Angeles')::date + 12 + time '20:30') at time zone
                       'America/Los_Angeles', 5, 1);
select pg_temp.chk('030 setup: MP is the only practice on its day, so the future TeamUp booking can only match it',
  not exists (select 1 from public.practices where kind = 'practice' and not cancelled and id <> :'MP'
              and (starts_at at time zone 'America/Los_Angeles')::date = (now() at time zone
                'America/Los_Angeles')::date + 12));
-- Customer List rows: Max has two TeamUp accounts (same phone and birthday, two spellings); the Sams are namesakes;
-- Cleo has two emails and a third row with none; the Danas and Lous are pairs for the account checks.
create function pg_temp.cl(p_name text, p_email text, p_phone text, p_dob text, p_events text default '',
  p_pronouns text default '')
returns jsonb language sql as $$
  select jsonb_build_object('Full Name', p_name, 'Email', p_email, 'Phone Number', p_phone, 'Date of birth', p_dob,
    '# Events with Registered or Attended Status', p_events, 'Pronouns', p_pronouns, 'Registration Blocked', 'No',
      'Failed Payments', 'No')
$$;
create function pg_temp.att(p_name text, p_email text, p_days int,
  p_status text default 'Attended') returns jsonb language sql as $$
  select jsonb_build_object('Customer', p_name, 'Email', p_email, 'Date', pg_temp.d(p_days), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice', 'Venue', 'MLK Pool', 'Booking Method', 'Drop in', 'Status', p_status)
$$;
grant execute on function pg_temp.cl(text, text, text, text, text, text), pg_temp.att(text, text, int, text) to public;
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Max Merge', 'max.one@example.com', '4155557001', '1988-08-08', '3'),
  pg_temp.cl('Maxwell Merge', 'max.two@example.com', '(415) 555-7001', '1988-08-08', '2', 'they/them'),
  pg_temp.cl('Sam Same', 'sam.one@example.com', '4155557101', '1980-01-01'),
  pg_temp.cl('Sam Same', 'sam.two@example.com', '4155557102', '1995-05-05'),
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', 'cleo.two@example.com', '', '', ''),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4'),
  pg_temp.cl('Dana Diff', 'dana.one@example.com', '4155557301', '1990-03-03'),
  pg_temp.cl('Dana Diff', 'dana.two@example.com', '4155557301', '1990-03-03'),
  pg_temp.cl('Lou Link', 'lou.one@example.com', '4155557401', ''),
  pg_temp.cl('Louis Link', 'lou.two@example.com', '', '')), false, 'customer_list.csv');
create temp table att30 as select jsonb_build_array(
  pg_temp.att('Max Merge', 'max.one@example.com', -30), pg_temp.att('Max Merge', 'max.one@example.com', -20),
  pg_temp.att('Max Merge', 'max.one@example.com', -10),
  pg_temp.att('Maxwell Merge', 'max.two@example.com', -25), pg_temp.att('Maxwell Merge', 'max.two@example.com', -15),
  pg_temp.att('Maxwell Merge', 'Max.Two@Example.com ', 12, 'Registered'),
  pg_temp.att('Cleo Close', 'cleo.one@example.com', -40), pg_temp.att('Cleo Close', 'cleo.two@example.com', -35),
  pg_temp.att('Louis Link', 'lou.two@example.com', -5)) as rows;
grant select on att30 to public;
select public.coach_teamup_import('attendances', (select rows from att30), false, 'attendances.csv');
select public.coach_teamup_import('invoices', jsonb_build_array(jsonb_build_object('Customer', 'Maxwell Merge',
  'Email', 'max.two@example.com',
  'Status', 'Paid', 'Invoice date', pg_temp.d(-25), 'Total', '$15.00', 'Payment date',
    pg_temp.d(-25) || 'T19:00:00-08:00',
  'Description', 'Class Registration: Water Polo Practice', 'Refunds', '$0.00')), false, 'invoices.csv');
select public.coach_teamup_sync();
create temp view tu30 as select * from public.coach_teamup_people();
create temp view dupes30 as select * from public.coach_teamup_duplicates();
grant select on tu30, dupes30 to public;

select pg_temp.chk('030: possible duplicates: Max''s two records match on phone and birthday though the names differ',
  exists (select 1 from dupes30 d where d.a ->> 'name' in ('Max Merge',
    'Maxwell Merge') and d.b ->> 'name' in ('Max Merge', 'Maxwell Merge')
          and d.matches @> array['same phone number', 'same birthday'] and not ('same name' = any (d.matches))
          and d.differences = array['two different emails'] and d.can_merge
          and (d.a ->> 'sessions')::int + (d.b ->> 'sessions')::int = 5));
select pg_temp.chk('...and namesakes show what speaks against it: different birthdays and phone numbers',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Sam Same' and d.b ->> 'name' = 'Sam Same'
          and d.matches = array['same name'] and d.differences @> array['different birthdays',
            'different phone numbers']));
select pg_temp.chk('...a no-email row with the same name, phone and birthday is suggested too',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Cleo Close' and d.b ->> 'name' = 'Cleo Close'
          and (d.a ->> 'email' is null or d.b ->> 'email' is null) and d.matches @> array['same name',
            'same phone number', 'same birthday']));
select pg_temp.chk('038: "same name as someone else" goes to exactly the people the old one-by-one check found',
  (select count(*) from tu30 where 'same name as someone else' = any (flags)) > 0
  and not exists (select 1 from tu30 t join teamup.customers c on c.id = t.id
    where ('same name as someone else' = any (t.flags))
          <> exists (select 1 from teamup.customers x where x.id <> c.id
            and teamup.norm_name(x.name) = teamup.norm_name(c.name))));
select pg_temp.chk('...both Sam Sames are flagged, and Maxwell Merge and Louis Link, whose names nobody else has, are'
    ' not',
  (select count(*) = 2 and bool_and('same name as someone else' = any (flags)) from tu30 where name = 'Sam Same')
  and (select count(*) = 2
    and bool_and(not ('same name as someone else' = any (flags))) from tu30 where name in ('Maxwell Merge',
    'Louis Link')));
select pg_temp.chk('030: nothing is combined until a coach says so',
  (select count(*) = 11 from teamup.customers where name ~ '^(Max|Maxwell|Sam|Cleo|Dana|Lou|Louis) ')
  and not exists (select 1 from teamup.aliases where key ~ '(max|sam|cleo|dana|lou)'));

select pg_temp.as_user(:'K');
select pg_temp.fails('030: players cannot see possible duplicates',
  'select count(*) from public.coach_teamup_duplicates()', 'Coaches only');
select pg_temp.fails('...or merge', format('select public.coach_teamup_merge(%L, %L)',
  (select id from teamup.customers where email = 'sam.one@example.com'),
    (select id from teamup.customers where email = 'sam.two@example.com')), 'Coaches only');
select pg_temp.fails('...or mark two people as different', format('select public.coach_teamup_not_same(%L, %L)',
  (select id from teamup.customers where email = 'sam.one@example.com'),
    (select id from teamup.customers where email = 'sam.two@example.com')), 'Coaches only');
select pg_temp.as_user(:'D', 'aal1');
select pg_temp.fails('...nor can an admin without two-step sign-in',
  'select count(*) from public.coach_teamup_duplicates()', 'Coaches only');
select pg_temp.as_user('');
select pg_temp.fails('...nor a signed-out visitor', 'select count(*) from public.coach_teamup_duplicates()',
  'permission denied', 'anon');
select pg_temp.as_user(:'D');

-- Not the same person
select public.coach_teamup_not_same((select id from teamup.customers where email = 'sam.two@example.com'),
                                    (select id from teamup.customers where email = 'sam.one@example.com'));
select public.coach_teamup_import('customer_list', jsonb_build_array(pg_temp.cl('Sam Same', 'sam.two@example.com',
  '4155557102', '1995-05-05')),
  false, 'customer_list.csv');
select pg_temp.chk('030: "Not the same person" stops the suggestion, also after the next upload; both stay',
  not exists (select 1 from dupes30 d where d.a ->> 'name' = 'Sam Same' and d.b ->> 'name' = 'Sam Same')
  and (select count(*) = 2 from teamup.customers where name = 'Sam Same'));

-- Merging Max
select id as max1 from teamup.customers where email = 'max.one@example.com' \gset
select id as max2 from teamup.customers where email = 'max.two@example.com' \gset
select public.coach_teamup_merge(:'max2', :'max1') as maxm \gset
select pg_temp.chk('030: merging keeps the record with more sessions, fills its gaps and remembers the other email and'
    ' spelling',
  (:'maxm'::jsonb ->> 'kept') = :'max1' and not exists (select 1 from teamup.customers where id = :'max2')
  and (select name = 'Max Merge' and other_names = array['Maxwell Merge'] and pronouns = 'they/them'
    and phone = '4155557001'
       from teamup.customers where id = :'max1')
  and exists (select 1 from teamup.aliases where key = 'email:max.two@example.com' and customer = :'max1'));
select pg_temp.chk('...and combines their sessions, payments and future booking under one record',
  (select count(*) = 6 from teamup.attendances where email = 'max.one@example.com')
  and not exists (select 1 from teamup.attendances where email = 'max.two@example.com')
  and (select count(*) = 1 from teamup.invoices where email = 'max.one@example.com')
  and (select events_count = 6 and also_emails = array['max.two@example.com'] from tu30 where id = :'max1'));
select pg_temp.chk('...the coach activity log says so, without names',
  exists (select 1 from public.activity_log where action = 'teamup_merged' and details ->> 'record' = :'max1')
  and not exists (select 1 from public.activity_log where action = 'teamup_merged' and summary like '%Max%'));
select pg_temp.chk('...and the pair is no longer suggested',
  not exists (select 1 from dupes30 d where d.a ->> 'id' in (:'max1', :'max2') and d.b ->> 'id' in (:'max1', :'max2')));

-- The next uploads (each replaces the last) add to the combined record instead of bringing the other one back
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Max Merge', 'max.one@example.com', '4155557001', '1988-08-08', '3'),
  pg_temp.cl('Maxwell Merge', 'MAX.TWO@example.com', '(415) 555-7001', '1988-08-08', '2', 'they/them')), true,
    'customer_list.csv');
select public.coach_teamup_import('attendances', (select rows from att30), true, 'attendances.csv');
select public.coach_teamup_sync();
select pg_temp.chk('030: re-importing both of Max''s TeamUp accounts adds nobody and keeps the combined record''s own'
    ' details',
  not exists (select 1 from teamup.customers where email = 'max.two@example.com' or name = 'Maxwell Merge')
  and (select phone = '4155557001' and name = 'Max Merge' from teamup.customers where id = :'max1')
  and (select count(*) = 6 from teamup.attendances where email = 'max.one@example.com')
  and exists (select 1 from teamup.attendances where email = 'max.one@example.com' and practice_id = :'MP'
    and status = 'registered'));

-- Signing up with the other email connects the whole history
\set MX e3000000-0000-0000-0000-0000000000b1
insert into auth.users (id, email, raw_user_meta_data) values (:'MX', 'Max.Two@Example.com',
  '{"full_name":"Max Merge"}');
select public.history_for(:'MX') as mxh \gset
select pg_temp.chk('030: signing up with the other TeamUp email connects the combined record; its future booking'
    ' becomes a signup',
  (select linked_user = :'MX' from teamup.customers where id = :'max1')
  and exists (select 1 from public.signups where user_id = :'MX' and practice_id = :'MP' and status = 'confirmed'
    and from_teamup));
select pg_temp.chk('...and their history has both TeamUp accounts'' sessions and payments',
  (:'mxh'::jsonb -> 'totals' ->> 'from_teamup')::int = 5 and (:'mxh'::jsonb -> 'totals' ->> 'came')::int = 5
  and (select count(*) = 1 from jsonb_array_elements(:'mxh'::jsonb -> 'payments') x where x ->> 'source' = 'teamup'));

-- Two records connected to different accounts can't be merged
\set DA1 e3000000-0000-0000-0000-0000000000c1
\set DA2 e3000000-0000-0000-0000-0000000000c2
insert into auth.users (id, email, raw_user_meta_data) values
  (:'DA1', 'dana.one@example.com', '{"full_name":"Dana Diff"}'), (:'DA2', 'dana.two@example.com',
    '{"full_name":"Dana Diff"}');
select pg_temp.chk('030: two records connected to different accounts are shown, but cannot be merged',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Dana Diff' and d.b ->> 'name' = 'Dana Diff'
    and not d.can_merge
          and 'connected to two different accounts' = any (d.differences)));
select pg_temp.fails('...and merging them is refused', format('select public.coach_teamup_merge(%L, %L)',
  (select id from teamup.customers where email = 'dana.one@example.com'),
    (select id from teamup.customers where email = 'dana.two@example.com')),
  'different accounts', 'postgres');

-- Connecting a second record to an account that already has one combines them
\set LU e3000000-0000-0000-0000-0000000000d1
insert into auth.users (id, email, raw_user_meta_data) values (:'LU', 'lou.one@example.com',
  '{"full_name":"Lou Link"}');
select id as lou1 from teamup.customers where email = 'lou.one@example.com' \gset
select public.coach_teamup_link((select id from teamup.customers where email = 'lou.two@example.com'), :'LU');
select pg_temp.chk('030: a coach connecting a second TeamUp record to an account combines it with the first',
  (select count(*) = 1 from teamup.customers where linked_user = :'LU')
  and (select id = :'lou1' and other_names = array['Louis Link'] from teamup.customers where linked_user = :'LU')
  and exists (select 1 from teamup.aliases where key = 'email:lou.two@example.com' and customer = :'lou1')
  and (public.history_for(:'LU') -> 'totals' ->> 'came')::int = 1);

-- Cleo: two emails and a no-email row become one; giving the no-email row an email someone else has is refused
select id as cleo_none from teamup.customers where name = 'Cleo Close' and email is null \gset
select id as cleo1 from teamup.customers where email = 'cleo.one@example.com' \gset
select id as cleo2 from teamup.customers where email = 'cleo.two@example.com' \gset
select pg_temp.fails('030: giving someone an email another TeamUp person has is refused, pointing to Merge',
  format('select public.coach_teamup_set_email(%L, %L)', :'cleo_none', 'Cleo.Two@example.com'), 'merge them instead',
    'postgres');
select public.coach_teamup_merge(:'cleo_none', :'cleo1');
select public.coach_teamup_merge(:'cleo2', :'cleo1');
select pg_temp.chk('030: merging a no-email row keeps the record with the email and remembers the no-email'
    ' fingerprint; sessions add up',
  (select count(*) = 1 from teamup.customers where name = 'Cleo Close')
  and (select email = 'cleo.one@example.com' and fingerprint is null from teamup.customers where name = 'Cleo Close')
  and (select events_count = 5 from tu30 where name = 'Cleo Close')
  and (select array_agg(key order by key) = array['email:cleo.two@example.com', 'fp:cleo close|1979-09-09|4155557201']
       from teamup.aliases where customer = :'cleo1'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4')), false, 'customer_list.csv');
select pg_temp.chk('...the no-email row fills gaps on the next upload instead of overwriting the row TeamUp has under'
    ' the email',
  (select count(*) = 1 from teamup.customers where name = 'Cleo Close')
  and (select events_count = 1 and merged_events_count = 4 from teamup.customers where id = :'cleo1'));
\set CL e3000000-0000-0000-0000-0000000000e1
insert into auth.users (id, email, raw_user_meta_data) values (:'CL', 'cleo.two@example.com',
  '{"full_name":"Cleo Close"}');
select pg_temp.chk('030: Cleo signs up with her second email and is connected',
  (select linked_user = :'CL' from teamup.customers where id = :'cleo1'));
reset role;
select pg_temp.as_user('');
select public.close_account(:'CL');
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', 'cleo.two@example.com', '', '', ''),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4')), false, 'customer_list.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(pg_temp.att('Cleo Close', 'cleo.two@example.com',
  -35)), false, 'attendances.csv');
select pg_temp.chk('030: after Cleo closes her account, none of her emails or her no-email row come back with later'
    ' uploads',
  not exists (select 1 from teamup.customers where name = 'Cleo Close')
  and not exists (select 1 from teamup.attendances where customer_name = 'Cleo Close')
  and not exists (select 1 from teamup.aliases where key like '%cleo%'));
reset role;

-- ---- 031: TeamUp's newer report layouts, and Pacific times ---------------------------------------------------
reset role;
select pg_temp.chk('031: a TeamUp time without a zone is Pacific time; one with an offset or Z stays as written',
  teamup.ts('2026-11-02T00:30:00') = '2026-11-02 08:30:00+00'
  and teamup.ts('2026-07-02T18:45:00') = '2026-07-03 01:45:00+00'
  and teamup.ts('2026-12-15T18:45:00-08:00') = '2026-12-16 02:45:00+00'
  and teamup.ts('2026-12-16T02:45:00Z') = '2026-12-16 02:45:00+00'
  and teamup.ts('') is null and teamup.ts('soon') is null);
select pg_temp.chk('031: the new layout''s column names are mapped to the older ones; a value under the older name'
    ' wins',
  teamup.normalize_row('attendances',
    '{"Customer Name":"N","Customer Email":"n@x.com","Offering Type Name":"Olympic Club","Venue Name":"V"}')
    @> '{"Customer":"N","Email":"n@x.com","Class Type":"Olympic Club","Venue":"V"}'
  and teamup.normalize_row('memberships',
    '{"Email":"old@x.com","Customer Email":"new@x.com","Membership Name":"Annual","Payment Processor":"Stripe","Other'
      ' Active":"Bootcamp"}')
    @> '{"Email":"old@x.com","Membership":"Annual","Processor":"Stripe","Other Active Memberships":"Bootcamp"}'
  and not teamup.normalize_row('customer_list', '{"Full Name":"N","Gender":"Male"}') ? 'Gender'
  and teamup.normalize_row('customer_list', '{"Full Name":"N","Gender":"Transgender"}') ->> 'Gender' = 'Transgender');
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Nia New', 'Email', 'Nia.New@Example.com', 'Gender', 'Non-binary/non-conforming',
                     'Gender (2)', 'Male', 'Pronouns', 'they/them', 'Phone Number', '4155558001'),
  jsonb_build_object('Full Name', 'Bo Binary', 'Email', 'bo.binary@example.com', 'Gender', 'Male', 'Phone Number',
    '4155558002')),
  false, 'customer_list.csv');
select pg_temp.chk('031: the Customer List''s gender is kept; TeamUp''s binary "Male" is not taken as someone''s'
    ' gender',
  (select gender = 'Non-binary/non-conforming'
    and pronouns = 'they/them' from teamup.customers where email = 'nia.new@example.com')
  and (select gender is null from teamup.customers where email = 'bo.binary@example.com'));
select public.coach_teamup_import('memberships', jsonb_build_array(jsonb_build_object(
  'Customer Name', 'Nia New', 'Customer Email', 'NIA.NEW@example.com', 'Other Active', '', 'Membership Name',
    'Quarterly Membership - Recurring',
  'Type', 'recurring', 'Status', 'active', 'Payment Processor', 'Stripe', 'Purchase Date', pg_temp.d(-20),
    'Start Date', pg_temp.d(-20),
  'Expiration Date', '', 'Cancelled Date', '', 'Is First Membership', 'Yes', 'Completed At', '', 'Gender',
    'Non-binary/non-conforming')),
  false, 'customer_memberships.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(jsonb_build_object(
  'Customer Name', 'Nia New', 'Customer Email', 'nia.new@example.com', 'Event Starts At', '2026-11-17T18:45:00-08:00',
  'Offering Type Name', 'Goalie - Water Polo Practice', 'Venue Name', 'Martin Luther King Jr. Pool', 'Instructors',
    'Coach Example,',
  'Booking Method', 'Membership', 'Customer Membership ID', '1000001', 'Membership ID', '100001',
  'Membership Name', 'Quarterly Membership - Recurring', 'Booking Source', 'TeamUp Members App', 'Status', 'Attended',
    'Checkin Timestamp', '')),
  false, 'all_attendances.csv');
select public.coach_teamup_import('invoices', jsonb_build_array(jsonb_build_object(
  'Status', 'Paid', 'Invoice date', '2026-11-02', 'Total', '$125.00', 'Payment date', '2026-11-02T00:30:00',
    'Customer', 'Nia New',
  'Email', 'nia.new@example.com', 'Customer Membership', 'Quarterly Membership - Recurring',
  'Description', 'Membership Purchase: Quarterly Membership - Recurring', 'Discounts', '$0.00', 'Subtotal', '$125.00',
    'Refunds', '$0.00')),
  false, 'invoices.csv');
select pg_temp.chk('031: memberships in TeamUp''s new layout are read: plan, type, status, processor, start date',
  exists (select 1 from teamup.memberships where email = 'nia.new@example.com'
    and membership = 'Quarterly Membership - Recurring'
          and type = 'recurring' and status = 'active' and processor = 'Stripe' and start_date = pg_temp.d(-20)::date));
select pg_temp.chk('031: attendances in the new layout keep the exact start time (with its offset), session type, pool,'
    ' membership used',
  exists (select 1 from teamup.attendances where email = 'nia.new@example.com' and starts_at = '2026-11-18 02:45:00+00'
          and class_type = 'Goalie - Water Polo Practice' and venue = 'Martin Luther King Jr. Pool'
            and instructors = 'Coach Example'
          and membership = 'Quarterly Membership - Recurring' and status = 'attended' and customer_name = 'Nia New'));
select pg_temp.chk('031: a payment just after midnight is on its own (Pacific) day, as TeamUp shows it',
  (select payment_at = '2026-11-02 08:30:00+00'
          and (payment_at at time zone 'America/Los_Angeles')::date = invoice_date
   from teamup.invoices where email = 'nia.new@example.com'));
select pg_temp.chk('031: a quarterly membership from the new layout carries over until the day before its next billing'
    ' date',
  (select e -> 'membership' ->> 'plan' = 'Quarterly'
          and (e -> 'membership' ->> 'ends')::timestamptz
              = ((pg_temp.d(-20)::date + interval '3 months')::date::timestamp at time zone 'America/Los_Angeles')
   from (select teamup.entitlements(id) e from teamup.customers where email = 'nia.new@example.com') x));
select pg_temp.fails('031: an attendances file with no start time is refused',
  $q$select public.coach_teamup_import('attendances',
    '[{"Customer Email":"nia.new@example.com","Offering Type Name":"Water Polo Practice","Status":"Attended"}]', false,
    'x.csv')$q$,
  'no "Event Starts At" column', 'service_role');
select pg_temp.fails('031: a memberships file with neither column name for the membership is refused',
  $q$select public.coach_teamup_import('memberships',
    '[{"Customer Email":"nia.new@example.com","Type":"pack","Status":"active","Start Date":"2026-01-01"}]', false,
    'x.csv')$q$,
  'no "Membership" column', 'service_role');
reset role;

-- 031: sessions of people TeamUp had without an email.
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Ola Only', 'Email', ''),
  jsonb_build_object('Full Name', 'Ola Only', 'Email', 'ola.namesake@example.com'),
  jsonb_build_object('Full Name', 'Pat Pending', 'Email', '')), false, 'customer_list.csv');
select public.coach_teamup_import('emails', '[{"Name":"Ola Only","Email":"ola.real@example.com"}]', false,
  'emails.csv');
create temp table imp31 as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Ola Only', 'Customer Email', '', 'Event Starts At', '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended'),
  jsonb_build_object('Customer Name', 'Pat Pending', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended'),
  jsonb_build_object('Customer Name', 'Nobody Known', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31 to public;
select pg_temp.chk('031: a session with no email goes to the one no-email TeamUp person with that name, under the'
    ' email they were given',
  exists (select 1 from teamup.attendances where email = 'ola.real@example.com' and customer_name = 'Ola Only'
    and venue = 'CCSF')
  and not exists (select 1 from teamup.attendances where email = 'ola.namesake@example.com'));
select pg_temp.chk('...one for someone still without an email, or for nobody known, is left out and counted for the'
    ' coach',
  (select (r ->> 'rows')::int = 1 and (r ->> 'no_email_left_out')::int = 2 from imp31)
  and not exists (select 1 from teamup.attendances where customer_name in ('Pat Pending', 'Nobody Known')));
select public.coach_teamup_set_email((select id from teamup.customers where name = 'Pat Pending'),
  'pat.pending@example.com');
create temp table imp31b as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Pat Pending', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31b to public;
select pg_temp.chk('...and arrives once a coach gives them an email and All Attendances is uploaded again',
  (select (r ->> 'no_email_left_out')::int = 0 from imp31b)
  and exists (select 1 from teamup.attendances where email = 'pat.pending@example.com'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Twin Name', 'Email', '', 'Phone Number', '4155558101'),
  jsonb_build_object('Full Name', 'Twin Name', 'Email', '', 'Phone Number', '4155558102')), false, 'customer_list.csv');
select public.coach_teamup_set_email((select id from teamup.customers where name = 'Twin Name'
  and phone = '4155558101'), 'twin.one@example.com');
create temp table imp31c as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Twin Name', 'Customer Email', '', 'Event Starts At', '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31c to public;
select pg_temp.chk('...but when two no-email people share the name, the session is left out rather than guessed',
  (select (r ->> 'no_email_left_out')::int = 1 from imp31c)
  and not exists (select 1 from teamup.attendances where email = 'twin.one@example.com'));
reset role;

-- ---- 032: an email column holding something that is not an email address -------------------------------------
reset role;
select pg_temp.chk('032: an email column holding something that is not an email address ("none", "n/a") counts as no'
    ' email',
  teamup.normalize_row('invoices', '{"Email":"none","Customer":"N"}') ->> 'Email' = ''
  and teamup.normalize_row('attendances', '{"Customer Email":"n/a","Customer Name":"N"}') ->> 'Email' = ''
  and teamup.normalize_row('invoices', '{"Email":" Real@Example.com "}') ->> 'Email' = ' Real@Example.com ');
select pg_temp.as_user(:'D');
create temp table imp32 as select public.coach_teamup_import('invoices', jsonb_build_array(
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$15.00', 'Customer', 'Gil Ghost',
    'Email', 'none',
                     'Description', 'Class Registration: Water Polo Practice'),
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$15.00', 'Customer', 'Hana Ghost',
    'Email', 'none',
                     'Description', 'Class Registration: Water Polo Practice')), false, 'invoices.csv') r;
grant select on imp32 to public;
select pg_temp.chk('...so payments of different people marked "none" are not lumped into one TeamUp person: they are'
    ' left out and counted',
  (select (r ->> 'no_email_left_out')::int = 2 from imp32)
  and not exists (select 1 from teamup.customers where email = 'none' or name in ('Gil Ghost', 'Hana Ghost'))
  and not exists (select 1 from teamup.invoices where email = 'none'));
reset role;
insert into teamup.customers (email, name, other_names) values ('none', 'Gil Ghost', array['Hana Ghost']);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents) values ('none', 'Gil Ghost',
  'paid', '2026-10-01', 1500);
create temp table drop32 as select teamup.drop_bad_emails() n;
select pg_temp.chk('032: a record already filed under "none", and its rows, are removed; real records stay',
  (select n = 1 from drop32)
  and not exists (select 1 from teamup.customers where email = 'none')
  and not exists (select 1 from teamup.invoices where email = 'none')
  and exists (select 1 from teamup.customers where email = 'nia.new@example.com'));

-- ---- 033: TeamUp sessions count in the Members list and the check-in roster ---------------------------------------
-- James's Members row said "0 practices" though his account had 357 TeamUp sessions: the counts only read this app.
reset role;
select pg_temp.as_user(:'D');
create temp table base33 as select practices, cancels, late_cancels, no_shows,
  last_practice from public.coach_members(90) where id = :'L_PP';
create temp table base33all as select practices, cancels, late_cancels,
  no_shows from public.coach_members(null) where id = :'L_PP';
create temp table base33r as select no_shows from public.staff_roster(array[:'L_PR'::uuid]) where user_id = :'L_PP';
grant select on base33, base33all, base33r to public;
reset role;
insert into teamup.customers (email, name, linked_user) values ('counts33@example.com', 'Count Teamup', :'L_PP');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id) values
  ('counts33@example.com', 'Count Teamup', now() - interval '10 days', 'Water Polo Practice', 'attended', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '20 days', 'Water Polo Practice', 'Registered', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '5 days', 'Water Polo Practice', 'late cancelled', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '6 days', 'Water Polo Practice', 'no show', null),
  ('counts33@example.com', 'Count Teamup', now() + interval '3 days', 'Water Polo Practice', 'registered', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '200 days', 'Water Polo Practice', 'attended', null),
  ('counts33@example.com', 'Count Teamup', (select starts_at from public.practices where id = :'L_PR'),
    'Water Polo Practice', 'attended', :'L_PR');
-- That last booking came over from TeamUp as this app's signup, so it counts once (as the app's no-show), not twice.
update public.signups set from_teamup = true where practice_id = :'L_PR' and user_id = :'L_PP';
select pg_temp.as_user(:'D');
select pg_temp.chk('033: the Members list counts a connected player''s TeamUp sessions: came (attended, or registered'
    ' and past), late cancels as cancels, no-shows; not upcoming bookings',
  (select m.practices = b.practices + 2 and m.cancels = b.cancels + 1 and m.late_cancels = b.late_cancels + 1
    and m.no_shows = b.no_shows + 1
     and m.last_practice >= now() - interval '11 days'
   from public.coach_members(90) m, base33 b where m.id = :'L_PP'));
select pg_temp.chk('..."All time" adds older TeamUp sessions',
  (select m.practices = b.practices + 3 and m.no_shows = b.no_shows + 1 from public.coach_members(null) m,
    base33all b where m.id = :'L_PP'));
select pg_temp.chk('...a TeamUp booking that came over as this app''s signup is not counted a second time',
  (select m.practices = b.practices + 2 from public.coach_members(90) m, base33 b where m.id = :'L_PP')
  and (select count(*) = 1 from public.coach_members(90) where id = :'L_PP'));
select pg_temp.chk('...and the check-in roster''s no-show count includes TeamUp no-shows',
  (select r.no_shows = b.no_shows + 1 from public.staff_roster(array[:'L_PR'::uuid]) r,
    base33r b where r.user_id = :'L_PP'));
reset role;
select pg_temp.chk('...the helper is not callable by players or the public',
  not has_function_privilege('authenticated', 'teamup.session_counts(uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'teamup.session_counts(uuid, integer)', 'execute'));
update public.signups set from_teamup = false where practice_id = :'L_PR' and user_id = :'L_PP';
delete from teamup.attendances where email = 'counts33@example.com';
delete from teamup.customers where email = 'counts33@example.com';

-- ---- 034: attendance by session, goalies counted in their practice ------------------------------------------------
-- James: the weekly numbers looked off and should go by session, goalies together with field. TeamUp books goalies as
-- their own class 15 minutes after the practice; TeamUp bookings matched to an app practice were dropped; and empty
-- practices on the app's schedule counted. Fifteen weeks back, where no other test puts anything:
select (date_trunc('week',
  now() at time zone 'America/Los_Angeles') - interval '15 weeks' + interval '1 day 18 hours 45 minutes')
  at time zone 'America/Los_Angeles' as t105 \gset
select date_trunc('week', (:'t105'::timestamptz) at time zone 'America/Los_Angeles')::date as wk105 \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
  ('ef340000-0000-0000-0000-0000000000a1', 'Pool 034', :'t105'::timestamptz, :'t105'::timestamptz + interval '2 hours',
    10, 2, now() - interval '120 days', :'t105'::timestamptz - interval '2 hours'),
  ('ef340000-0000-0000-0000-0000000000a2', 'Pool 034', :'t105'::timestamptz + interval '4 days',
    :'t105'::timestamptz + interval '4 days 2 hours', 10, 2, now() - interval '120 days',
    :'t105'::timestamptz + interval '4 days' - interval '2 hours');
insert into teamup.attendances (email, customer_name, starts_at, venue, class_type, status, practice_id) values
  -- Tuesday: the app's practice. One booking the import matched to it (the player has no account yet), and a goalie
  -- class 15 minutes later that the import did not match.
  ('f1@x.com', 'F One', :'t105'::timestamptz, 'Pool 034', 'Water Polo Practice', 'attended',
    'ef340000-0000-0000-0000-0000000000a1'),
  ('g1@x.com', 'G One', :'t105'::timestamptz + interval '15 minutes', 'Pool 034', 'Goalie - Water Polo Practice',
    'attended', null),
  -- Thursday: only in TeamUp. Field and goalie classes, one session.
  ('f2@x.com', 'F Two', :'t105'::timestamptz + interval '2 days', 'Other Pool 034', 'Water Polo Practice', 'attended',
    null),
  ('f3@x.com', 'F Three', :'t105'::timestamptz + interval '2 days', 'Other Pool 034', 'Water Polo Practice', 'no show',
    null),
  ('g2@x.com', 'G Two', :'t105'::timestamptz + interval '2 days 15 minutes', 'Other Pool 034',
    'Goalie - Water Polo Practice', 'registered', null);
-- Saturday's practice on the app's schedule has nobody at all: it is not a session.
select pg_temp.as_user(:'D');
set role authenticated;
create temp table wk34 as select * from public.coach_attendance_weeks(20);
create temp table ses34 as select * from public.coach_attendance_sessions(20);
create temp table slot34 as select * from public.coach_attendance_slots(120);
reset role;
select pg_temp.chk('034: a TeamUp goalie class counts in the practice it belongs to, so a week of two practices has'
    ' two sessions',
  (select sessions = 2 and attended = 4 and players = 4 and no_shows = 1
    and source = 'teamup' from wk34 where week = :'wk105'));
select pg_temp.chk('...TeamUp bookings matched to an app practice count there while the player has not connected, with'
    ' the app''s spots',
  (select came = 2 and goalies = 1 and spots = 12 and source = 'teamup' and place = 'Pool 034'
   from ses34 where starts_at = :'t105'::timestamptz)
  and (select spots = 12 and attended_of_spots = 2 from wk34 where week = :'wk105'));
select pg_temp.chk('...a session only in TeamUp joins its goalie class by day and pool',
  (select came = 2 and goalies = 1 and no_shows = 1 and spots is null and place = 'Other Pool 034'
   from ses34 where starts_at = :'t105'::timestamptz + interval '2 days'));
select pg_temp.chk('...a practice on the app''s schedule that nobody signed up for is not a session',
  not exists (select 1 from ses34 where starts_at = :'t105'::timestamptz + interval '4 days')
  and (select count(*) = 2 from ses34 where starts_at >= :'t105'::timestamptz
    and starts_at < :'t105'::timestamptz + interval '5 days'));
select pg_temp.chk('...time slots use the same sessions: TeamUp''s Thursday slot appears once, goalies included',
  (select sessions = 1 and avg_attended = 2.0 and fill_pct is null from slot34 where place = 'Other Pool 034')
  and (select sessions = 1 and avg_attended = 2.0 and fill_pct = 17 from slot34 where place = 'Pool 034'));
select pg_temp.as_user(:'L_PP');
select pg_temp.fails('...players cannot list sessions', 'select * from public.coach_attendance_sessions(4)',
  'Coaches and admins only');
reset role;
select pg_temp.chk('...the session builder is not callable from the browser',
  not has_function_privilege('authenticated', 'public.attendance_sessions(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.attendance_sessions(timestamptz)', 'execute'));
delete from teamup.attendances where email in ('f1@x.com', 'g1@x.com', 'f2@x.com', 'f3@x.com', 'g2@x.com');
delete from public.practices where id in ('ef340000-0000-0000-0000-0000000000a1',
  'ef340000-0000-0000-0000-0000000000a2');
