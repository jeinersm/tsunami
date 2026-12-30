-- Staff check-in marks players who have never been to a practice (20270101020000).
begin;
\set CFP_COACH 'f8020000-0000-0000-0000-000000000001'
\set CFP_NEW   'f8020000-0000-0000-0000-000000000002'
\set CFP_TU_M  'f8020000-0000-0000-0000-000000000003'
\set CFP_TU_H  'f8020000-0000-0000-0000-000000000004'
\set CFP_NS    'f8020000-0000-0000-0000-000000000005'
\set CFP_OLD   'f8020000-0000-0000-0000-000000000006'
\set CFP_PAST  'f8020000-0000-0000-0000-000000000011'
\set CFP_NOW   'f8020000-0000-0000-0000-000000000012'

select pg_temp.acct(:'CFP_COACH', 'Casey', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'CFP_COACH';
select pg_temp.acct(:'CFP_NEW',  'Nia',   'New',    date '1992-01-01');
select pg_temp.acct(:'CFP_TU_M', 'Toby',  'Member', date '1991-01-01');
select pg_temp.acct(:'CFP_TU_H', 'Tess',  'History', date '1991-02-01');
select pg_temp.acct(:'CFP_NS',   'Noah',  'NoShow', date '1993-01-01');
select pg_temp.acct(:'CFP_OLD',  'Owen',  'Vet',    date '1989-01-01');

-- TeamUp member (membership brought over from TeamUp, even with no attendance rows).
insert into public.memberships (user_id, source, status)
values (:'CFP_TU_M', 'teamup', 'active');

-- Longtime member with TeamUp attendance history.
insert into teamup.customers (teamup_id, name, email, linked_user)
values ('tu-cfp-h', 'Tess History', 'tess-cfp@example.test', :'CFP_TU_H');
insert into teamup.attendances (teamup_id, email, starts_at, venue, status)
values ('tu-att-cfp-h', 'tess-cfp@example.test', now() - interval '60 days', 'MLK Pool', 'Attended');

-- A past practice and a current practice.
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'CFP_PAST', 'MLK Pool', now() - interval '7 days', now() - interval '7 days' + interval '2 hours', 0),
  (:'CFP_NOW',  'MLK Pool', now() + interval '15 minutes', now() + interval '2 hours 15 minutes', 0);

-- Noah's only earlier booking was a no-show; Owen attended the earlier practice.
insert into public.signups (practice_id, user_id, role, status, paid_via, no_show) values
  (:'CFP_PAST', :'CFP_NS',  'field', 'confirmed', 'free', true),
  (:'CFP_PAST', :'CFP_OLD', 'field', 'confirmed', 'free', false);

-- Everyone is booked in today's practice.
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'CFP_NOW', :'CFP_NEW',  'field', 'confirmed', 'free'),
  (:'CFP_NOW', :'CFP_TU_M', 'field', 'confirmed', 'free'),
  (:'CFP_NOW', :'CFP_TU_H', 'field', 'confirmed', 'free'),
  (:'CFP_NOW', :'CFP_NS',   'field', 'confirmed', 'free'),
  (:'CFP_NOW', :'CFP_OLD',  'field', 'confirmed', 'free');

set role authenticated;
select pg_temp.as_user(:'CFP_COACH');
select pg_temp.chk(
  'first-timers at check-in: marks new player and prior no-show only, never TeamUp or returning players',
  (select coalesce(array_agg(user_id order by user_id), '{}')
   from public.staff_first_practice_players(:'CFP_NOW'))
  = array[:'CFP_NEW'::uuid, :'CFP_NS'::uuid]
);

select pg_temp.as_user(:'CFP_NEW');
select pg_temp.fails(
  'first-timers at check-in: a player cannot call staff_first_practice_players',
  format('select * from public.staff_first_practice_players(%L)', :'CFP_NOW'),
  'Coaches and admins only.'
);
reset role;
select pg_temp.as_user(null);
rollback;
