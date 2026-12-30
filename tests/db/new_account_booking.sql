-- ---- What a brand-new account can book (20261229220000) ----
\i supabase/migrations/20261229220000_new_account_booking.sql
begin;
\set NB_NEW 'f6000000-0000-0000-0000-000000000001'
\set NB_OLD 'f6000000-0000-0000-0000-000000000002'
\set NB_TU 'f6000000-0000-0000-0000-000000000003'
\set NB_ADMIN 'f6000000-0000-0000-0000-000000000004'
\set NB_COACH 'f6000000-0000-0000-0000-000000000005'
\set NB_SAT 'f6000000-0000-0000-0000-000000000011'
\set NB_TUE 'f6000000-0000-0000-0000-000000000012'
\set NB_FRI 'f6000000-0000-0000-0000-000000000013'
insert into auth.users (id, email, raw_user_meta_data) values (:'NB_NEW', 'nora@x.com', '{"full_name":"Nora New"}'),
  (:'NB_OLD', 'otis@x.com', '{"full_name":"Otis Old"}'), (:'NB_TU', 'tess@x.com', '{"full_name":"Tess Teamup"}'),
  (:'NB_ADMIN', 'abel@x.com', '{"full_name":"Abel Admin"}'), (:'NB_COACH', 'cole@x.com', '{"full_name":"Cole Coach"}');
update public.profiles set role = 'admin' where id = :'NB_ADMIN';
update public.profiles set role = 'coach' where id = :'NB_COACH';
update public.profiles set created_at = now() - interval '1 day' where id = :'NB_OLD';
update public.profiles set created_at = now() + interval '1 second'
  where id in (:'NB_NEW', :'NB_TU', :'NB_ADMIN', :'NB_COACH');
insert into teamup.customers (email, name, linked_user) values ('tess@x.com', 'Tess Teamup', :'NB_TU');
update public.settings set opens_hours = 24 * 60;
-- The Saturday after next in San Francisco, the Tuesday after it, and late on the Friday before it, when it is already
-- Saturday in UTC.
insert into public.practices (id, title, starts_at, ends_at)
  select v.id::uuid, 'Clear Pool', v.at at time zone 'America/Los_Angeles',
    v.at at time zone 'America/Los_Angeles' + interval '1 hour'
  from (select date_trunc('week', now() at time zone 'America/Los_Angeles') + interval '12 days' as sat) d,
  lateral (values (:'NB_SAT', sat + interval '10 hours'), (:'NB_TUE', sat + interval '3 days 20 hours'),
    (:'NB_FRI', sat - interval '3 hours')) v(id, at);
create function pg_temp.held(p_user uuid, p_practice uuid) returns boolean language sql as $$
  select coalesce(public.join_problem(p_user, p_practice) like 'New accounts%', false) $$;

select pg_temp.chk('new accounts: to begin with, they can book any practice',
  (select new_account_booking = 'any' and new_accounts_since is null from public.settings)
  and not pg_temp.held(:'NB_NEW', :'NB_TUE') and not pg_temp.held(:'NB_NEW', :'NB_SAT')
  and coalesce(public.tournament_join_problem(:'NB_NEW') not like 'New accounts%', true));

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
update public.settings set new_account_booking = 'saturdays';
select pg_temp.chk('new accounts: an admin sees who is waiting to be cleared, and only them',
  (select jsonb_agg(x ->> 'name') = '["Nora New"]' from jsonb_array_elements(public.coach_accounts_to_clear()) x
    where x ->> 'user_id' like 'f6000000%'));
reset role;
select pg_temp.chk('new accounts: the activity log says who changed it and to what', exists (
  select 1 from public.activity_log where actor = :'NB_ADMIN' and summary =
    'Changed settings: what new accounts can book any practice → Saturdays only until cleared'));
select pg_temp.chk('new accounts, Saturdays only: Saturday is open, Tuesday and late Friday are not',
  not pg_temp.held(:'NB_NEW', :'NB_SAT') and pg_temp.held(:'NB_NEW', :'NB_TUE') and pg_temp.held(:'NB_NEW', :'NB_FRI'));
select pg_temp.chk('new accounts, Saturdays only: a tournament waits for an admin',
  public.tournament_join_problem(:'NB_NEW') like 'New accounts need%');
select pg_temp.chk('new accounts: staff, TeamUp players and accounts from before the rule count as cleared',
  public.account_cleared(:'NB_ADMIN') = 'staff' and public.account_cleared(:'NB_COACH') = 'staff'
  and public.account_cleared(:'NB_TU') = 'teamup' and public.account_cleared(:'NB_OLD') = 'before'
  and public.account_cleared(:'NB_NEW') is null
  and not (pg_temp.held(:'NB_ADMIN', :'NB_TUE') or pg_temp.held(:'NB_COACH', :'NB_TUE')
    or pg_temp.held(:'NB_TU', :'NB_TUE') or pg_temp.held(:'NB_OLD', :'NB_TUE')));

set role authenticated;
select pg_temp.as_user(:'NB_NEW');
select pg_temp.fails('new accounts: booking a Tuesday is refused by the database, with what to do',
  format('select public.claim_spot(%L, ''field'')', :'NB_TUE'),
  'New accounts start with Saturday practices. Ask a coach');
select pg_temp.fails('new accounts: a player cannot clear themselves',
  format('select public.coach_set_cleared(%L, true)', :'NB_NEW'), 'Admins only');
select pg_temp.fails('new accounts: ...nor by writing to their profile',
  format('update public.profiles set cleared = true where id = %L', :'NB_NEW'), 'permission denied');
select pg_temp.fails('new accounts: a player cannot see who is waiting',
  'select public.coach_accounts_to_clear()', 'Admins only');
select pg_temp.as_user(:'NB_COACH');
select pg_temp.fails('new accounts: a practice lead cannot clear accounts',
  format('select public.coach_set_cleared(%L, true)', :'NB_NEW'), 'Admins only');
reset role;
insert into public.invites (practice_id, user_id) values (:'NB_TUE', :'NB_NEW');
select pg_temp.chk('new accounts: an invite gets them into that practice', not pg_temp.held(:'NB_NEW', :'NB_TUE'));
delete from public.invites where user_id = :'NB_NEW';

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
update public.settings set new_account_booking = 'none';
reset role;
select pg_temp.chk('new accounts, nothing until cleared: Saturday waits too, and older accounts still book',
  pg_temp.held(:'NB_NEW', :'NB_SAT') and pg_temp.held(:'NB_NEW', :'NB_TUE') and not pg_temp.held(:'NB_OLD', :'NB_TUE'));
set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
select public.coach_set_cleared(:'NB_NEW', true);
select pg_temp.chk('new accounts: once cleared they are off the list, and their page says who decided',
  not exists (select 1 from jsonb_array_elements(public.coach_accounts_to_clear()) x
    where x ->> 'user_id' = :'NB_NEW')
  and public.coach_member_standing(:'NB_NEW') -> 'booking' = '{"rule": "none", "why": "admin", "set": true}');
select public.coach_set_cleared(:'NB_OLD', false);
reset role;
select pg_temp.chk('new accounts: a cleared account books any practice, and an admin can hold back an older one',
  not pg_temp.held(:'NB_NEW', :'NB_TUE') and pg_temp.held(:'NB_OLD', :'NB_TUE'));
select pg_temp.chk('new accounts: the activity log says who cleared whom', exists (select 1 from public.activity_log
  where actor = :'NB_ADMIN' and subject_user = :'NB_NEW' and summary = 'Nora New: cleared to book any practice'));

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
select pg_temp.fails('new accounts: only the three choices',
  'update public.settings set new_account_booking = ''weekends''', 'settings_new_account_booking_check');
update public.settings set new_accounts_since = 'infinity';
select pg_temp.chk('new accounts: when the rule started cannot be edited',
  (select new_accounts_since = now() from public.settings));
update public.settings set new_account_booking = 'any';
reset role;
select pg_temp.chk('new accounts: back to any practice, nobody is held', not pg_temp.held(:'NB_OLD', :'NB_TUE'));
select pg_temp.as_user(null);
rollback;
