-- ---- 034: previewed practice scheduling ----------------------------------
\set SC_POOL 03400000-0000-0000-0000-000000000001
\set SC_NEW_POOL 03400000-0000-0000-0000-000000000002
\set SC_ADMIN d0000000-0000-0000-0000-00000000000d
insert into public.venues (id, name, address) values
  (:'SC_POOL', 'Schedule Test Pool', '1 Test Ave'), (:'SC_NEW_POOL', 'Second Schedule Pool', '2 Test Ave');
select
  'select public.coach_add_practices(''03400000-0000-0000-0000-000000000001'', ''18:45'', ''20:30'', 3, '
  '2, ''2099-03-03'', ''2099-03-17'', array[2], null)' as "SC_REPEAT" \gset
select
  'select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', '
  '''18:45'', ''03400000-0000-0000-0000-000000000002'', ''19:00'', ''20:30'', 2, null)' as "SC_EDIT" \gset
select pg_temp.as_user(:'A1');
select pg_temp.fails('034: players cannot preview recurring practices', :'SC_REPEAT', 'Admins only');
select pg_temp.fails('034: players cannot preview a bulk edit', :'SC_EDIT', 'Admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('034: attendance-only coaches cannot edit the schedule', :'SC_EDIT', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('034: practice scheduling requires two-step sign-in', :'SC_REPEAT', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN');

set role authenticated;
select public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, '2099-03-03', '2099-03-17', array[2],
  null) as weekly \gset
select pg_temp.chk('034: weekly preview includes the permit end date and writes nothing',
  jsonb_array_length(:'weekly'::jsonb -> 'rows') = 3
  and (:'weekly'::jsonb #>> '{rows,2,day}') = '2099-03-17'
  and not exists (select 1 from public.practices where title = 'Schedule Test Pool'));
select pg_temp.chk('034: Tuesday practices stay at 6:45 Pacific across daylight saving',
  (:'weekly'::jsonb #>> '{rows,0,starts_at}')::timestamptz = '2099-03-03 18:45-08'
  and (:'weekly'::jsonb #>> '{rows,1,starts_at}')::timestamptz = '2099-03-10 18:45-07');
select pg_temp.chk('034: applying the weekly preview creates three practices',
  (public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, '2099-03-03', '2099-03-17', array[2], null,
    :'weekly'::jsonb ->> 'token') ->> 'count')::int = 3);
select pg_temp.fails('034: retrying the original preview cannot duplicate the weekly practices',
  format('select public.coach_add_practices(%L, ''18:45'', ''20:30'', 3, 2, ''2099-03-03'', ''2099-03-17'', array[2],'
      ' null, %L)',
    :'SC_POOL', :'weekly'::jsonb ->> 'token'), 'Preview the dates again');

select public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, null, null, null,
  array[date '2099-03-07', date '2099-03-09', date '2099-03-03', date '2099-03-09']) as picked \gset
select pg_temp.chk('034: picked dates include Saturdays and other weekdays, and skip existing dates',
  jsonb_array_length(:'picked'::jsonb -> 'rows') = 3
  and (:'picked'::jsonb #>> '{rows,0,existing}')::boolean
  and (:'picked'::jsonb #>> '{rows,1,day}') = '2099-03-07'
  and (:'picked'::jsonb #>> '{rows,2,day}') = '2099-03-09');
select pg_temp.chk('034: saving picked dates adds two practices with the normal signup rules',
  (public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, null, null, null,
    array[date '2099-03-07', date '2099-03-09', date '2099-03-03', date '2099-03-09'],
    :'picked'::jsonb ->> 'token') ->> 'count')::int = 2);
select pg_temp.chk('034: created practices use settings for price and opening',
  (select count(*) = 5 and bool_and(pr.fee_cents = st.drop_in_cents
       and pr.opens_at = pr.starts_at - make_interval(hours => st.opens_hours))
   from public.practices pr cross join public.settings st where pr.title = 'Schedule Test Pool'));
select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 2, null) as edit_before \gset
reset role;

select id as sc_booked, opens_at as sc_old_opens from public.practices where title = 'Schedule Test Pool'
  and starts_at = '2099-03-10 18:45-07' \gset
insert into public.signups (id, practice_id, user_id, status, role, stripe_payment_intent, amount_cents, paid_via,
  hold_expires_at) values
  ('03400000-0000-0000-0000-000000000011', :'sc_booked', :'A1', 'confirmed', 'field', 'pi_scheduling_test', 1500,
    'stripe', null),
  ('03400000-0000-0000-0000-000000000012', :'sc_booked', 'b0000000-0000-0000-0000-00000000000b', 'pending', 'field',
    null, 1500, null, now() + interval '1 hour'),
  ('03400000-0000-0000-0000-000000000013', :'sc_booked', 'c0000000-0000-0000-0000-00000000000c', 'waitlist', 'goalie',
    null, 0, null, null);
insert into public.practices (title, starts_at, ends_at, field_cap, cancelled)
values ('Schedule Test Pool', '2099-03-24 18:45-07', '2099-03-24 20:30-07', 3, true);
insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents)
values ('event', 'Schedule Test Event', 'Schedule Test Pool', '2099-03-24 18:45-07', '2099-03-24 20:30-07', 3000);

select pg_temp.fails('034: bookings made after preview require a fresh preview before any edits are saved',
  format('select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', ''18:45'', %L,'
      ' ''19:00'', ''20:30'', 2, null, %L)',
    :'SC_NEW_POOL', :'edit_before'::jsonb ->> 'token'), 'Preview the changes again');
set role authenticated;
select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 1, null) as overbook \gset
select pg_temp.chk('034: lowering a cap under confirmed and held spots is identified in preview',
  not (:'overbook'::jsonb ->> 'ready')::boolean
    and (:'overbook'::jsonb #>> '{rows,0,problem}') like '%booked or held%');
select pg_temp.fails('034: a capacity conflict blocks the entire batch',
  format('select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', ''18:45'', %L,'
      ' ''19:00'', ''20:30'', 1, null, %L)',
    :'SC_NEW_POOL', :'overbook'::jsonb ->> 'token'), 'Resolve the issues');

select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 2, null) as edit_ready \gset
select pg_temp.chk('034: bulk preview shows only future, matching, active regular practices',
  (:'edit_ready'::jsonb ->> 'ready')::boolean and jsonb_array_length(:'edit_ready'::jsonb -> 'rows') = 2
  and (:'edit_ready'::jsonb #>> '{rows,0,field_taken}')::int = 2
  and (select starts_at = '2099-03-10 18:45-07' from public.practices where id = :'sc_booked'));
select pg_temp.chk('034: bulk save preserves the IDs and applies the confirmed preview as one batch',
  (public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL', '19:00',
    '20:30', 2, null,
    :'edit_ready'::jsonb ->> 'token') ->> 'count')::int = 2);
reset role;
select pg_temp.chk('034: new venue, start, end, opening time and cap match the approved change',
  (select title = 'Second Schedule Pool' and address = '2 Test Ave' and starts_at = '2099-03-10 19:00-07'
    and ends_at = '2099-03-10 20:30-07' and opens_at = :'sc_old_opens'::timestamptz + interval '15 minutes'
    and field_cap = 2 and goalie_cap = 2 from public.practices where id = :'sc_booked'));
select pg_temp.chk('034: paid, held and waitlisted bookings stay attached with their original status',
  (select count(*) = 3 and count(*) filter (where status = 'confirmed'
    and stripe_payment_intent = 'pi_scheduling_test') = 1
    and count(*) filter (where status = 'pending' and hold_expires_at > now()) = 1
    and count(*) filter (where status = 'waitlist') = 1 from public.signups where practice_id = :'sc_booked'));

-- ---- staff added by email before they sign up ------------------------------------
\set SI_NEW 0a500000-0000-0000-0000-000000000001
\set SI_COACH 0a500000-0000-0000-0000-000000000002
\set SI_HAS 0a500000-0000-0000-0000-000000000003
\set SI_UP 0a500000-0000-0000-0000-000000000004
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (:'SI_HAS', 'has.account@example.com',
  '{"full_name":"Hana Hasaccount"}');
set role authenticated;
select pg_temp.as_user(:'A1');
select pg_temp.fails('staff by email: players cannot add staff',
  'select public.coach_invite_staff(''new.admin@example.com'', ''admin'')', 'Admins only');
select pg_temp.fails('...or see who is waiting', 'select count(*) from public.coach_staff_invites()', 'Admins only');
select pg_temp.fails('...or read the list directly', 'select count(*) from public.staff_invites', 'permission denied');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('...attendance-only coaches cannot add staff either',
  'select public.coach_invite_staff(''new.admin@example.com'', ''coach'')', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('...and admins need two-step sign-in',
  'select public.coach_invite_staff(''new.admin@example.com'', ''admin'')', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('...the level is admin or coach',
  'select public.coach_invite_staff(''someone@example.com'', ''player'')', 'Choose admin or coach');
select pg_temp.fails('...and it needs an email address',
  'select public.coach_invite_staff(''not an email'', ''coach'')', 'Enter an email address');
select public.coach_invite_staff('  New.Admin@Example.com ', 'admin') as si_a,
  public.coach_invite_staff('new.coach@example.com', 'admin') as si_b \gset
select public.coach_invite_staff('new.coach@example.com', 'coach') as si_c,
  public.coach_invite_staff('Has.Account@example.com', 'coach') as si_d \gset
select pg_temp.chk('staff by email: an email nobody has signed up with waits, kept in lower case; adding it again'
    ' changes the level',
  :'si_a' = 'waiting' and :'si_b' = 'waiting' and :'si_c' = 'waiting'
  and (select count(*) = 2 from public.coach_staff_invites() where email in ('new.admin@example.com',
    'new.coach@example.com'))
  and (select role = 'coach' from public.coach_staff_invites() where email = 'new.coach@example.com'));
select pg_temp.chk('...an existing confirmed account gets the level straight away',
  :'si_d' = 'applied'
    and not exists (select 1 from public.coach_staff_invites() where email = 'has.account@example.com'));
select pg_temp.fails('...and adding them again at the same level or lower says to use the Members tab',
  'select public.coach_invite_staff(''has.account@example.com'', ''coach'')', 'already have this access');
select public.coach_invite_staff('cancel.me@example.com', 'admin');
select public.coach_cancel_staff_invite('Cancel.Me@example.com');
select pg_temp.chk('...an admin can cancel one that is waiting',
  not exists (select 1 from public.coach_staff_invites() where email = 'cancel.me@example.com'));
reset role;
select pg_temp.chk('...and adding or cancelling is in the activity log',
  exists (select 1 from public.activity_log where actor = :'SC_ADMIN'
    and summary = 'Added new.admin@example.com as an admin once they sign up')
  and exists (select 1 from public.activity_log where actor = :'SC_ADMIN'
    and summary = 'Cancelled staff access waiting for cancel.me@example.com')
  and (select role = 'coach' from public.profiles where id = :'SI_HAS'));

-- Sign-up and confirmation run with nobody signed in, as Supabase Auth runs them.
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
  (:'SI_NEW', 'new.admin@example.com', '{"full_name":"Nia Newadmin"}', null),
  (:'SI_COACH', 'New.Coach@Example.com', '{"full_name":"Cole Newcoach"}', null);
select pg_temp.chk('staff by email: signing up with that email gives nothing until the email is confirmed',
  (select count(*) = 2 from public.profiles where id in (:'SI_NEW', :'SI_COACH') and role = 'player')
  and (select count(*) = 2 from public.staff_invites where email in ('new.admin@example.com',
    'new.coach@example.com')));
update auth.users set email_confirmed_at = now() where id in (:'SI_NEW', :'SI_COACH');
select pg_temp.chk('...confirming it gives the level, whatever the capitals, and uses the entry up',
  (select role = 'admin' from public.profiles where id = :'SI_NEW')
    and (select role = 'coach' from public.profiles where id = :'SI_COACH')
  and not exists (select 1 from public.staff_invites where email in ('new.admin@example.com',
    'new.coach@example.com')));
select pg_temp.chk('...and the activity log names the admin who added the email as the one who gave the access',
  exists (select 1 from public.activity_log where action = 'role' and subject_user = :'SI_NEW' and actor = :'SC_ADMIN'
    and summary like 'Made % an admin')
  and exists (select 1 from public.activity_log where action = 'role' and subject_user = :'SI_COACH'
    and actor = :'SC_ADMIN' and summary like 'Made % a coach%'));
insert into public.staff_invites (email, role, invited_by) values ('already.up@example.com', 'coach', :'SC_ADMIN');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values (:'SI_UP', 'already.up@example.com',
  '{"full_name":"Uma Up"}', null);
update public.profiles set role = 'admin' where id = :'SI_UP';
update auth.users set email_confirmed_at = now() where id = :'SI_UP';
select pg_temp.chk('...a waiting coach level never lowers someone who is already an admin',
  (select role = 'admin' from public.profiles where id = :'SI_UP')
    and not exists (select 1 from public.staff_invites where email = 'already.up@example.com'));
select pg_temp.as_user(:'SC_ADMIN');
