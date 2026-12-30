\i supabase/migrations/20270102010000_access_log.sql

begin;
select gen_random_uuid() as al_admin, gen_random_uuid() as al_coach, gen_random_uuid() as al_player,
  gen_random_uuid() as al_practice \gset
select pg_temp.acct(:'al_admin', 'Olive', 'Officer', date '1990-01-01');
select pg_temp.acct(:'al_coach', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'al_player', 'Pat', 'Player', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'al_admin';
update public.profiles set role = 'coach' where id = :'al_coach';
insert into public.practices (id, title, starts_at, ends_at) values
  (:'al_practice', 'Log pool', '2027-02-02 03:00Z', '2027-02-02 04:30Z');
create temp view al_lines as select * from public.activity_log
  where actor in (:'al_admin', :'al_coach', :'al_player') and action in ('report_opened', 'details_exported');

-- Opening a money report
select pg_temp.as_user(:'al_admin');
set local role authenticated;
select public.admin_treasurer_summary('2026-01-01', '2026-12-31') is not null as opened \gset
select count(*) from public.coach_money_report('2026-01-01', '2026-12-31') \g /dev/null
reset role;
select pg_temp.chk('access log: opening the Treasurer and Money reports says who, which and for when',
  (select array_agg(actor_name || ': ' || summary order by summary) = array[
     'Olive Officer: Opened the Money report, Jan 1, 2026 to Dec 31, 2026',
     'Olive Officer: Opened the Treasurer report, Jan 1, 2026 to Dec 31, 2026'] from al_lines));
set local role authenticated;
select public.admin_treasurer_summary('2026-01-01', '2026-12-31') is not null as opened \gset
select count(*) from public.coach_money_report('2026-01-01', '2026-12-31') \g /dev/null
reset role;
select pg_temp.chk('access log: the page reading the same report again is not another visit',
  (select count(*) = 2 from al_lines));
set local role authenticated;
select public.admin_treasurer_summary('2025-01-01', '2025-12-31') is not null as opened \gset
reset role;
select pg_temp.chk('access log: ...but another period is', (select count(*) = 3 from al_lines));
update public.activity_log set at = at - interval '31 minutes' where actor = :'al_admin';
set local role authenticated;
select public.admin_treasurer_summary('2025-01-01', '2025-12-31') is not null as opened \gset
reset role;
select pg_temp.chk('access log: ...and so is coming back later', (select count(*) = 4 from al_lines));

-- Coaches have no money reports, and nobody can get round the log
select pg_temp.as_user(:'al_coach');
set local role authenticated;
select pg_temp.fails('access levels: a coach cannot open the Treasurer report',
  $$select public.admin_treasurer_summary('2026-01-01', '2026-12-31')$$, 'Admins only');
select pg_temp.fails('access levels: ...or the Money report',
  $$select * from public.coach_money_report('2026-01-01', '2026-12-31')$$, 'Coaches only');
select pg_temp.fails('access levels: ...or every payment',
  $$select * from public.coach_money_lines('2026-01-01', '2026-12-31')$$, 'Coaches only');
select pg_temp.fails('access levels: ...or refund as account credit',
  $$select public.coach_refund_as_credit(gen_random_uuid(), 100, '')$$, 'Admins only');
select pg_temp.fails('access levels: ...or the member register', 'select public.coach_voting_members()', 'Admins only');
select pg_temp.fails('access levels: ...or the members list', 'select * from public.coach_members()', 'Coaches only');
select pg_temp.fails('access levels: ...or read the log', 'select * from public.coach_activity()', 'Coaches only');
select pg_temp.fails('access log: a coach cannot save the member register',
  $$select public.staff_log_export('member_register')$$, 'Admins only');
select public.staff_log_export('roster', :'al_practice');
reset role;
select pg_temp.chk('access log: a coach saving a roster is logged with the practice',
  (select count(*) = 1 from al_lines where actor = :'al_coach' and practice_id = :'al_practice'
     and summary = 'Downloaded the roster of Log pool, Monday Feb 1 at 7:00 PM'));
select pg_temp.as_user(:'al_admin');
set local role authenticated;
select pg_temp.fails('access log: the figures cannot be read without the log',
  $$select public.treasurer_summary('2026-01-01', '2026-12-31')$$, 'permission denied');
select pg_temp.fails('access log: ...the monthly ones neither',
  $$select * from public.money_report('2026-01-01', '2026-12-31')$$, 'permission denied');
select pg_temp.fails('access log: ...and nobody can write a visit by hand',
  $$select public.log_report_opened('Money', '2026-01-01', '2026-12-31')$$, 'permission denied');

-- Taking members' details out
select public.staff_log_export('payments', null, '2026-01-01', '2026-12-31');
select public.staff_log_export('member_register');
select public.staff_log_export('renewal_handoff');
select public.staff_log_export('volunteers', null, '2026-01-01', '2026-12-31');
select public.staff_log_export('member_emails');
select public.staff_log_export('roster_emails', :'al_practice');
select pg_temp.fails('access log: an unknown download is refused', $$select public.staff_log_export('x')$$,
  'Unknown download');
select pg_temp.fails('access log: so is a roster of no practice',
  $$select public.staff_log_export('roster', gen_random_uuid())$$, 'practice is gone');
reset role;
select pg_temp.chk('access log: each download is logged in plain words',
  (select array_agg(summary order by id) = array[
     'Downloaded every payment, Jan 1, 2026 to Dec 31, 2026', 'Downloaded the member register',
     'Downloaded the TeamUp renewal handoff', 'Downloaded the volunteer record, Jan 1, 2026 to Dec 31, 2026',
     'Copied member emails from the Members page', 'Copied player emails for Log pool, Monday Feb 1 at 7:00 PM']
   from al_lines where actor = :'al_admin' and action = 'details_exported'));
select pg_temp.as_user(:'al_player');
set local role authenticated;
select pg_temp.fails('access log: players cannot write to it',
  $$select public.staff_log_export('roster_emails', gen_random_uuid())$$, 'Coaches only');
reset role;

-- The short list
select public.log_action(:'al_admin', x.action, :'al_player', null, x.summary)
from (values ('refund', 'Refunded $15 of $15 to Pat Player: Practice'),
  ('account_credit', 'Refunded $15.00 of "Practice" as account credit for Pat Player'),
  ('account_credit', 'Added $5.00 of account credit for Pat Player: thanks'),
  ('pack_refund', 'Refunded $30 to the card for 2 unused sessions'),
  ('player_removed', 'Removed Pat Player from Log pool (50% refund)'),
  ('player_removed', 'Removed Pat Player from Log pool (0% refund)'),
  ('player_removed', 'Removed Pat Player from Log pool')) x(action, summary);
select pg_temp.as_user(:'al_admin');
set local role authenticated;
select pg_temp.chk('access log: Activity can show only reports, downloads and refunds',
  (select count(*) = 4 and bool_and(summary ~ 'Refunded|50% refund')
   from public.coach_activity(:'al_player', p_sensitive => true))
  and (select count(*) >= 15 and bool_and(action in ('report_opened', 'details_exported', 'refund', 'pack_refund',
     'account_credit', 'player_removed')) from public.coach_activity(p_sensitive => true, p_limit => 15)));
select pg_temp.chk('access log: ...or everything, as before',
  (select count(*) = 7 from public.coach_activity(:'al_player')));
reset role;
select pg_temp.as_user(null);
rollback;
