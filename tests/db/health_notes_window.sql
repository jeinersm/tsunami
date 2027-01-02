-- Health notes only around practice time for non-admin coaches (20270101060000).
begin;
\set HNW_ADMIN  'f8030000-0000-0000-0000-000000000001'
\set HNW_COACH  'f8030000-0000-0000-0000-000000000002'
\set HNW_PLAYER 'f8030000-0000-0000-0000-000000000003'
\set HNW_OTHER  'f8030000-0000-0000-0000-000000000004'
\set HNW_FUTURE 'f8030000-0000-0000-0000-000000000011'
\set HNW_NEAR   'f8030000-0000-0000-0000-000000000012'
\set HNW_PAST   'f8030000-0000-0000-0000-000000000013'

select pg_temp.acct(:'HNW_ADMIN',  'Ada',   'Admin',  date '1988-01-01');
select pg_temp.acct(:'HNW_COACH',  'Casey', 'Coach',  date '1989-01-01');
select pg_temp.acct(:'HNW_PLAYER', 'Pat',   'Player', date '1992-01-01');
select pg_temp.acct(:'HNW_OTHER',  'Oli',   'Other',  date '1993-01-01');
update public.profiles set role = 'admin' where id = :'HNW_ADMIN';
update public.profiles set role = 'coach' where id = :'HNW_COACH';
update public.profiles set
  medical_notes = 'Asthma: inhaler in bag',
  allergies = 'Peanuts',
  emergency_name = 'Sam Player',
  emergency_relationship = 'spouse',
  emergency_phone = '415-555-0111'
where id = :'HNW_PLAYER';

-- Three practices: >24h before start (outside), within [-24h, +24h] (inside), >24h after end (outside).
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'HNW_FUTURE', 'MLK Pool', now() + interval '48 hours', now() + interval '50 hours', 0),
  (:'HNW_NEAR',   'MLK Pool', now() + interval '6 hours',  now() + interval '8 hours',  0),
  (:'HNW_PAST',   'MLK Pool', now() - interval '28 hours', now() - interval '26 hours', 0);

insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'HNW_FUTURE', :'HNW_PLAYER', 'field', 'confirmed', 'free'),
  (:'HNW_NEAR',   :'HNW_PLAYER', 'field', 'confirmed', 'free'),
  (:'HNW_PAST',   :'HNW_PLAYER', 'field', 'confirmed', 'free');

set role authenticated;

-- 1. Player always sees their own health notes, never someone else's.
select pg_temp.as_user(:'HNW_PLAYER');
select pg_temp.chk(
  'health notes: player sees their own medical notes and allergies on profiles and my_profile',
  (select medical_notes = 'Asthma: inhaler in bag' and allergies = 'Peanuts'
   from public.profiles where id = :'HNW_PLAYER')
  and (select medical_notes = 'Asthma: inhaler in bag' and allergies = 'Peanuts'
       from jsonb_populate_record(null::public.profiles, public.my_profile()))
);

-- 2. Non-admin coach: never via direct profiles read; only inside the 24h practice window via RPCs.
select pg_temp.as_user(:'HNW_COACH');
select pg_temp.chk(
  'health notes: non-admin coach cannot read another player directly from profiles',
  not exists (select 1 from public.profiles where id = :'HNW_PLAYER')
);
select pg_temp.chk(
  'health notes: coach sees medical notes, allergies and emergency contact inside the 24h window',
  (select medical_notes = 'Asthma: inhaler in bag' and allergies = 'Peanuts'
      and emergency_name = 'Sam Player' and emergency_phone = '415-555-0111'
   from public.staff_roster(array[:'HNW_NEAR'::uuid]) where user_id = :'HNW_PLAYER')
);
select pg_temp.chk(
  'health notes: coach does not see medical notes or allergies >24h before start, emergency contact stays',
  (select medical_notes is null and allergies is null
      and emergency_name = 'Sam Player' and emergency_phone = '415-555-0111'
   from public.staff_roster(array[:'HNW_FUTURE'::uuid]) where user_id = :'HNW_PLAYER')
);
select pg_temp.chk(
  'health notes: coach does not see medical notes or allergies >24h after end, emergency contact stays',
  (select medical_notes is null and allergies is null
      and emergency_name = 'Sam Player' and emergency_phone = '415-555-0111'
   from public.staff_roster(array[:'HNW_PAST'::uuid]) where user_id = :'HNW_PLAYER')
);
select pg_temp.chk(
  'health notes: coach_member_note returns allergies while player has a practice in window',
  (public.coach_member_note(:'HNW_PLAYER') ->> 'allergies') = 'Peanuts'
);
select pg_temp.fails(
  'health notes: non-admin coach cannot call coach_members',
  'select * from public.coach_members()',
  'Coaches only.'
);

-- Cancel the in-window booking: coach no longer gets allergies from coach_member_note either.
reset role;
update public.signups set status = 'cancelled'
where practice_id = :'HNW_NEAR' and user_id = :'HNW_PLAYER';
set role authenticated;
select pg_temp.as_user(:'HNW_COACH');
select pg_temp.chk(
  'health notes: coach_member_note hides allergies once no booked practice is in window',
  (public.coach_member_note(:'HNW_PLAYER') ->> 'allergies') is null
);

-- 3. Admin always sees medical notes and allergies on every path, even outside the window.
select pg_temp.as_user(:'HNW_ADMIN');
select pg_temp.chk(
  'health notes: admin always sees medical notes and allergies on profiles, staff_roster, coach_members and note',
  (select medical_notes = 'Asthma: inhaler in bag' and allergies = 'Peanuts'
   from public.profiles where id = :'HNW_PLAYER')
  and (select bool_and(medical_notes = 'Asthma: inhaler in bag' and allergies = 'Peanuts')
       from public.staff_roster(array[:'HNW_FUTURE'::uuid, :'HNW_PAST'::uuid])
       where user_id = :'HNW_PLAYER')
  and (select medical_notes = 'Asthma: inhaler in bag'
       from public.coach_members() where id = :'HNW_PLAYER')
  and (public.coach_member_note(:'HNW_PLAYER') ->> 'allergies') = 'Peanuts'
);

reset role;
select pg_temp.as_user(null);
rollback;
