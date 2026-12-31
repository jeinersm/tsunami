-- ---- Who came, confirmed after practice (20270107120000) ----
begin;
\set CA_LEAD f9910000-0000-0000-0000-000000000001
\set CA_COACH f9910000-0000-0000-0000-000000000002
\set CA_ADMIN f9910000-0000-0000-0000-000000000003
\set CA_A f9910000-0000-0000-0000-000000000004
\set CA_B f9910000-0000-0000-0000-000000000005
\set CA_C f9910000-0000-0000-0000-000000000006
\set CA_LAST f9910000-0000-0000-0000-000000000011
\set CA_NOW f9910000-0000-0000-0000-000000000012
\set CA_OLD f9910000-0000-0000-0000-000000000013
\set CA_ALL f9910000-0000-0000-0000-000000000014
\set CA_OFF f9910000-0000-0000-0000-000000000015
\set CA_EVENT f9910000-0000-0000-0000-000000000016
\set CA_SA f9910000-0000-0000-0000-000000000021
\set CA_SB f9910000-0000-0000-0000-000000000022
\set CA_SC f9910000-0000-0000-0000-000000000023
\set CA_SNOW f9910000-0000-0000-0000-000000000024
select pg_temp.acct(:'CA_LEAD', 'Lee', 'Lead', date '1990-01-01');
select pg_temp.acct(:'CA_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CA_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CA_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'CA_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'CA_C', 'Cam', 'Chen', date '1990-01-01');
update public.profiles set role = 'coach' where id in (:'CA_LEAD', :'CA_COACH');
update public.profiles set role = 'admin' where id = :'CA_ADMIN';
insert into public.practices (id, title, starts_at, ends_at, kind, cancelled, fee_cents) values
  (:'CA_LAST', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 'practice', false, 0),
  (:'CA_NOW', 'MLK Pool', now() - interval '1 hour', now() + interval '1 hour', 'practice', false, 0),
  (:'CA_OLD', 'MLK Pool', now() - interval '194 hours', now() - interval '192 hours', 'practice', false, 0),
  (:'CA_ALL', 'MLK Pool', now() - interval '27 hours', now() - interval '25 hours', 'practice', false, 0),
  (:'CA_OFF', 'MLK Pool', now() - interval '29 hours', now() - interval '28 hours', 'practice', true, 0),
  (:'CA_EVENT', 'Social', now() - interval '29 hours', now() - interval '28 hours', 'event', false, 0);
update public.practices set lead_user_id = :'CA_LEAD' where id = :'CA_LAST';
insert into public.signups (id, practice_id, user_id, role, status, paid_via, checked_in_at) values
  (:'CA_SA', :'CA_LAST', :'CA_A', 'field', 'confirmed', 'free', null),
  (:'CA_SB', :'CA_LAST', :'CA_B', 'field', 'confirmed', 'free', null),
  (:'CA_SC', :'CA_LAST', :'CA_C', 'field', 'confirmed', 'free', now() - interval '3 hours'),
  (:'CA_SNOW', :'CA_NOW', :'CA_A', 'field', 'confirmed', 'free', null),
  (gen_random_uuid(), :'CA_OLD', :'CA_A', 'field', 'confirmed', 'free', null),
  (gen_random_uuid(), :'CA_ALL', :'CA_A', 'field', 'confirmed', 'free', now() - interval '27 hours'),
  (gen_random_uuid(), :'CA_OFF', :'CA_A', 'field', 'confirmed', 'free', null),
  (gen_random_uuid(), :'CA_EVENT', :'CA_A', 'field', 'confirmed', 'free', null);
create temp view ca_open as select * from public.staff_attendance_to_confirm() where practice_id::text like 'f9910000%';
grant select on ca_open to authenticated;

set role authenticated;
select pg_temp.as_user(:'CA_A');
select pg_temp.fails('confirm attendance: players cannot see what is left to confirm',
  'select * from public.staff_attendance_to_confirm()', 'Coaches and admins only');
select pg_temp.fails('confirm attendance: players cannot confirm who came',
  format('select public.staff_confirm_attendance(%L, %L)', :'CA_LAST', '{}'), 'Coaches and admins only');
select pg_temp.as_user(:'CA_LEAD');
select pg_temp.chk('confirm attendance: only a practice from the last week that ended with someone missing is listed',
  (select array_agg(practice_id) = array[:'CA_LAST'::uuid] and min(missing) = 2 and bool_and(remind) from ca_open));
select pg_temp.as_user(:'CA_COACH');
select pg_temp.chk('confirm attendance: someone who didn''t lead it can answer but isn''t reminded',
  (select count(*) = 1 and not bool_or(remind) from ca_open));
select pg_temp.as_user(:'CA_ADMIN');
select pg_temp.chk('confirm attendance: admins are reminded', (select bool_and(remind) from ca_open));
select pg_temp.fails('confirm attendance: not before practice ends',
  format('select public.staff_confirm_attendance(%L, %L)', :'CA_NOW', '{}'), 'once practice ends');
select pg_temp.fails('confirm attendance: not for a canceled practice',
  format('select public.staff_confirm_attendance(%L, %L)', :'CA_OFF', '{}'), 'This was canceled');
select pg_temp.as_user(:'CA_COACH');
select public.staff_confirm_attendance(:'CA_LAST', array[:'CA_SA', :'CA_SC', :'CA_SNOW']::uuid[]);
select pg_temp.chk('confirm attendance: once answered, nobody is asked again', (select count(*) = 0 from ca_open));
reset role;
select pg_temp.chk('confirm attendance: only people who didn''t check in to this practice become no-shows',
  (select array_agg(id order by id) = array[:'CA_SA'::uuid] from public.signups
   where no_show and practice_id in (:'CA_LAST', :'CA_NOW')));
set role authenticated;
select pg_temp.as_user(:'CA_COACH');
select public.staff_confirm_attendance(:'CA_LAST', array[:'CA_SB']::uuid[]);
reset role;
select pg_temp.chk('confirm attendance: answering again replaces the first answer',
  (select array_agg(id) = array[:'CA_SB'::uuid] from public.signups where no_show and practice_id = :'CA_LAST'));
rollback;
