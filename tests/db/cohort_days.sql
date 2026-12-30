-- ---- Cohort days: that cohort only, that cohort first, or no limit (20270104010000) ----
\i supabase/migrations/20270104010000_cohort_days.sql
begin;
\set CD_IN 'fa000000-0000-0000-0000-000000000001'
\set CD_OUT 'fa000000-0000-0000-0000-000000000002'
\set CD_ADMIN 'fa000000-0000-0000-0000-000000000003'
\set CD_LEAD 'fa000000-0000-0000-0000-000000000004'
\set CD_1 'fa000000-0000-0000-0000-000000000011'
\set CD_2 'fa000000-0000-0000-0000-000000000012'
select pg_temp.acct(:'CD_IN', 'Ollie', 'Otter', date '1990-01-01');
select pg_temp.acct(:'CD_OUT', 'Mel', 'Merthem', date '1990-01-01');
select pg_temp.acct(:'CD_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CD_LEAD', 'Lee', 'Lead', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CD_ADMIN';
update public.profiles set role = 'coach' where id = :'CD_LEAD';
insert into public.player_cohorts (user_id, cohort) values (:'CD_IN', 'C'), (:'CD_OUT', 'B');
-- Two practices on the same weekday, a week apart, both already open under the usual rules.
insert into public.practices (id, title, starts_at, ends_at, opens_at, lead_user_id) values
  (:'CD_1', 'Cohort Pool', now() + interval '5 days', now() + interval '122 hours', now() - interval '1 day',
    :'CD_LEAD'),
  (:'CD_2', 'Cohort Pool', now() + interval '12 days', now() + interval '290 hours', now() - interval '1 day', null);
create function pg_temp.told(p_user uuid, p_practice uuid) returns text language sql as $$
  select coalesce(public.join_problem(p_user, p_practice), '') $$;
create function pg_temp.limited(p_user uuid) returns boolean language sql as $$
  select pg_temp.told(p_user, 'fa000000-0000-0000-0000-000000000011') ~ '^(This practice is for|Signups have not)' $$;

select pg_temp.chk('cohort days: to begin with there is no limit',
  (select cohort_days = 'any' and cohort_first_hours = 48 from public.settings));

set role authenticated;
select pg_temp.as_user(:'CD_ADMIN');
select public.coach_set_cohort_days('C', (now() at time zone 'America/Los_Angeles')::date,
  (now() at time zone 'America/Los_Angeles')::date + 20,
  array[extract(isodow from (now() + interval '5 days') at time zone 'America/Los_Angeles')::int]) as cd_marked \gset
select pg_temp.chk('cohort days: an admin marks every practice on a weekday in a run of dates',
  :cd_marked >= 2 and (select count(*) = 2 from public.practices where id in (:'CD_1', :'CD_2') and cohort = 'C'));
select pg_temp.fails('cohort days: only the three cohorts',
  'select public.coach_set_cohort_days(''D'', current_date, current_date, array[1])', 'Choose a cohort');
select pg_temp.fails('cohort days: a last day before the first is refused',
  'select public.coach_set_cohort_days(''A'', current_date, current_date - 1, array[1])', 'last day on or after');
select pg_temp.fails('cohort days: at least one weekday',
  'select public.coach_set_cohort_days(''A'', current_date, current_date, array[]::int[])', 'one or more weekdays');
reset role;
select pg_temp.chk('cohort days: the activity log has one line for the whole run', (
  select count(*) = 1 from public.activity_log where actor = :'CD_ADMIN' and summary like 'Set the cohort for%Otters'));
select pg_temp.chk('cohort days, no limit: everyone can sign up at the usual time',
  not pg_temp.limited(:'CD_IN') and not pg_temp.limited(:'CD_OUT')
  and public.opens_for(:'CD_OUT', :'CD_1') = now() - interval '1 day');

set role authenticated;
select pg_temp.as_user(:'CD_ADMIN');
update public.settings set cohort_days = 'first', cohort_first_hours = 72;
reset role;
select pg_temp.chk('cohort days: the activity log says who changed the rule and to what', exists (
  select 1 from public.activity_log where actor = :'CD_ADMIN' and summary = 'Changed settings: cohort days no limit → '
    || 'that cohort first, then everyone; cohort days open to everyone (hours before) 48 → 72'));
select pg_temp.chk('cohort days, first: the cohort signs up now, and everyone else 72 hours before',
  not pg_temp.limited(:'CD_IN') and pg_temp.told(:'CD_OUT', :'CD_1') = 'Signups have not opened yet.'
  and public.opens_for(:'CD_OUT', :'CD_1') = now() + interval '2 days');
select pg_temp.chk('cohort days, first: admins and the practice''s lead do not wait, on their own practice only',
  not pg_temp.limited(:'CD_ADMIN') and not pg_temp.limited(:'CD_LEAD')
  and pg_temp.told(:'CD_LEAD', :'CD_2') = 'Signups have not opened yet.');
select pg_temp.chk('cohort days, first: visitors see when it opens to everyone',
  (select cohort = 'C' and cohort_limit = 'first' and opens_at = now() + interval '2 days'
   from public.public_schedule() where id = :'CD_1'));
update public.practices set starts_at = now() + interval '70 hours', opens_at = now() - interval '1 day'
  where id = :'CD_1';
select pg_temp.chk('cohort days, first: once that time comes, everyone can sign up', not pg_temp.limited(:'CD_OUT'));
update public.practices set starts_at = now() + interval '5 days', opens_at = now() + interval '3 days'
  where id = :'CD_1';
select pg_temp.chk('cohort days, first: it never opens earlier than the practice itself',
  public.opens_for(:'CD_OUT', :'CD_1') = now() + interval '3 days');
update public.practices set opens_at = now() - interval '1 day' where id = :'CD_1';

set role authenticated;
select pg_temp.as_user(:'CD_OUT');
select pg_temp.fails('cohort days, first: the database refuses an early booking',
  format('select public.claim_spot(%L, ''field'')', :'CD_1'), 'Signups have not opened yet');
select pg_temp.fails('cohort days: a player cannot mark practices',
  'select public.coach_set_cohort_days(''B'', current_date, current_date, array[1])', 'Admins only');
select pg_temp.as_user(:'CD_LEAD');
select pg_temp.fails('cohort days: nor can a practice lead',
  'select public.coach_set_cohort_days(''B'', current_date, current_date, array[1])', 'Admins only');
select pg_temp.as_user(:'CD_ADMIN');
update public.settings set cohort_days = 'only';
reset role;
select pg_temp.chk('cohort days, only: the cohort books, and everyone else is told whose day it is',
  not pg_temp.limited(:'CD_IN')
  and pg_temp.told(:'CD_OUT', :'CD_1') = 'This practice is for Otters only. You''re in Merthems.'
  and not pg_temp.limited(:'CD_ADMIN') and not pg_temp.limited(:'CD_LEAD'));
delete from public.player_cohorts where user_id = :'CD_OUT';
select pg_temp.chk('cohort days, only: someone with no cohort is not in it, and hears how to get one',
  pg_temp.told(:'CD_OUT', :'CD_1')
    = 'This practice is for Otters only. You don''t have a cohort yet, so ask a coach to set one.');
insert into public.invites (practice_id, user_id) values (:'CD_1', :'CD_OUT');
select pg_temp.chk('cohort days, only: an invite gets someone in', not pg_temp.limited(:'CD_OUT'));
delete from public.invites where user_id = :'CD_OUT';
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'CD_1', :'CD_OUT', 'field', 'waitlist', null);
select public.promote_waitlist(:'CD_1');
select pg_temp.chk('cohort days, only: a waitlist place someone already had still gets its spot',
  (select status in ('pending', 'confirmed') from public.signups where user_id = :'CD_OUT' and practice_id = :'CD_1'));

-- Who Setup counts as active without a cohort.
set role authenticated;
select pg_temp.as_user(:'CD_LEAD');
select pg_temp.fails('cohort days: only admins see who has no cohort', 'select public.coach_players_without_cohort()',
  'Admins only');
select pg_temp.as_user(:'CD_ADMIN');
select public.coach_players_without_cohort() as cd_gap \gset
reset role;
update public.signups set status = 'confirmed' where user_id = :'CD_OUT' and practice_id = :'CD_1';
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'CD_1', :'CD_IN', 'field', 'confirmed', null);
set role authenticated;
select pg_temp.chk('cohort days: an active player without a cohort is named, and one with a cohort only counted',
  (public.coach_players_without_cohort() -> 'names') ? 'Mel Merthem'
  and not (public.coach_players_without_cohort() -> 'names') ?| array['Ollie Otter', 'Ada Admin', 'Lee Lead']
  and (public.coach_players_without_cohort() ->> 'active')::int > (:'cd_gap'::jsonb ->> 'active')::int);
reset role;
update public.practices set starts_at = now() - interval '61 days', ends_at = now() - interval '60 days'
  where id = :'CD_1';
set role authenticated;
select pg_temp.chk('cohort days: someone last here over 60 days ago, with no membership, is not active',
  not (public.coach_players_without_cohort() -> 'names') ? 'Mel Merthem');
update public.practices set cohort = null where id = :'CD_2';
select pg_temp.fails('cohort days: only the three rules', 'update public.settings set cohort_days = ''maybe''',
  'settings_cohort_days_check');
reset role;
select pg_temp.chk('cohort days: a practice with no cohort is open to everyone, and clearing one is logged',
  pg_temp.told(:'CD_OUT', :'CD_2') !~ '^(This practice is for|Signups have not)'
  and exists (select 1 from public.activity_log where practice_id = :'CD_2' and summary like '%: none'));
select pg_temp.as_user(null);
rollback;
