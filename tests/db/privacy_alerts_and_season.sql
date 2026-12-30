-- Architecture rules. These hold for every table
-- and function in the app's schemas, so a new one that breaks a rule fails here. The code's half of the rules is in
-- tests/functions/architecture_test.ts.
\i supabase/migrations/20261222100000_least_privilege_grants.sql
\i supabase/migrations/20261223080000_preferred_cap_numbers.sql
\i supabase/migrations/20261223200000_data_retention.sql
\i supabase/migrations/20261223230000_app_errors.sql
\i supabase/migrations/20261224000000_checkout_attempts_row_security.sql
\i supabase/migrations/20261224010000_app_alerts.sql
\i supabase/migrations/20261224040000_free_plan_limits.sql
\i supabase/migrations/20261224180000_adults_only.sql
\i supabase/migrations/20261225040000_season.sql
\i supabase/migrations/20261225160000_welcome_back.sql
\i supabase/migrations/20261225210000_app_address.sql
\i supabase/migrations/20261225220000_plays.sql
\i supabase/migrations/20261226000000_skills_checklist.sql
\i supabase/migrations/20261226010000_plays_formation_and_rename.sql
\i supabase/migrations/20261226020000_season_rank_match.sql
\i supabase/migrations/20261227000000_video_clips.sql
\i supabase/migrations/20261227003000_coach_refund_reservations.sql
\i supabase/migrations/20261227010000_team_news.sql
\i supabase/migrations/20261227020000_tournament_calendar.sql
\i supabase/migrations/20261227030000_split_cron_tokens.sql
\i supabase/migrations/20261227040000_harden_app_errors_and_alerts.sql
\i supabase/migrations/20261227050000_copy_polish.sql
select pg_temp.chk('rule: signed-out visitors can run two database functions: the schedule, and reporting an app error',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_schedule', 'report_app_error']);
select pg_temp.chk('rule: every full-rights (security definer) function pins its search_path', not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'teamup', 'usawp') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')));
select pg_temp.chk('rule: signed-out visitors and players hold no TRUNCATE, TRIGGER or REFERENCES on any table',
  not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon', 'authenticated']) r
  where n.nspname in ('public', 'teamup', 'usawp') and c.relkind in ('r', 'p')
    and has_table_privilege(r, c.oid, 'truncate, trigger, references')));
select pg_temp.chk('rule: a new table in public gives visitors and players no TRUNCATE, TRIGGER or REFERENCES',
  not exists (
  select 1 from pg_default_acl d, aclexplode(d.defaclacl) a
  where d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'r'
    and a.grantee in ('anon'::regrole, 'authenticated'::regrole) and a.privilege_type in ('TRUNCATE', 'TRIGGER',
      'REFERENCES')));
select pg_temp.chk('rule: every table visitors or players can reach has row level security on', not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'teamup', 'usawp') and c.relkind in ('r', 'p') and not c.relrowsecurity
    and (has_table_privilege('anon', c.oid, 'select, insert, update, delete')
      or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'))));
-- Players and visitors change booking, payment, credit and membership data only through database functions
-- (docs/decisions/0002). The only policies that let them write a table are a player's own profile and the staff
-- settings the Coach tools edit, and those need a coach or an admin.
select pg_temp.chk('rule: the only write policies are a player''s own profile and staff settings', (
  select array_agg(tablename || '.' || cmd order by tablename, cmd) from pg_policies
  where schemaname in ('public', 'teamup', 'usawp') and cmd <> 'SELECT') = array[
    'invites.DELETE', 'plans.DELETE', 'plans.INSERT', 'plans.UPDATE', 'player_cohorts.ALL', 'practices.DELETE',
    'practices.INSERT', 'practices.UPDATE', 'profiles.UPDATE', 'settings.UPDATE', 'tiers.DELETE', 'tiers.INSERT',
    'tiers.UPDATE', 'venues.DELETE', 'venues.INSERT', 'venues.UPDATE']);
select pg_temp.chk('rule: every staff-settings write policy needs a coach or an admin, and none is for visitors',
  not exists (
  select 1 from pg_policies
  where schemaname in ('public', 'teamup', 'usawp') and cmd <> 'SELECT' and tablename <> 'profiles'
    and (roles <> '{authenticated}'
      or coalesce(qual, with_check) !~ '\m(is_coach|is_admin)\(\)'
      or (with_check is not null and with_check !~ '\m(is_coach|is_admin)\(\)'))));

-- Preferred cap numbers: a player's own ranking of up to three, for coaches to read on the roster.
begin;
\set CN_P 7c000000-0000-0000-0000-0000000000a1
\set CN_O 7c000000-0000-0000-0000-0000000000a2
\set CN_C 7c000000-0000-0000-0000-0000000000a3
\set CN_E 7c000000-0000-0000-0000-0000000000e1
select pg_temp.acct(:'CN_P', 'Cap', 'Picker', null);
select pg_temp.acct(:'CN_O', 'Olive', 'Other', null);
select pg_temp.acct(:'CN_C', 'Cory', 'Coach', null);
update public.profiles set role = 'coach' where id = :'CN_C';
insert into public.practices (id, title, fee_cents, starts_at, ends_at, kind, name)
  values (:'CN_E', 'Pool', 0, now() + interval '5 days', now() + interval '6 days', 'event', 'Cap Cup');
insert into public.signups (practice_id, user_id, role, status) values
  (:'CN_E', :'CN_P', 'field', 'confirmed'), (:'CN_E', :'CN_O', 'field', 'confirmed');
insert into public.practices (title, fee_cents, starts_at, ends_at, kind, name)
  select 'Pool ' || k, 0, now() + interval '5 days', now() + interval '6 days', k, 'Cap Cup'
  from unnest(array['practice', 'olympic_club', 'bootcamp']) k;
insert into public.signups (practice_id, user_id, role, status)
  select id, :'CN_P', 'field', 'confirmed' from public.practices where name = 'Cap Cup' and kind <> 'event';
select pg_temp.as_user(:'CN_P');
select pg_temp.chk('caps: a player saves three in order',
  public.save_my_cap_numbers(array['7', '11', '4']) = array['7', '11', '4']);
select pg_temp.chk('caps: only the caller''s own ranking changes',
  (select cap_numbers from public.profiles where id = :'CN_P') = array['7', '11', '4']
  and (select cap_numbers is null from public.profiles where id = :'CN_O'));
select pg_temp.chk('caps: the ranking is in the player''s data download',
  public.my_data() -> 'profile' -> 'cap_numbers' = '["7", "11", "4"]'::jsonb);
select pg_temp.fails('caps: the same number twice is refused',
  $q$select public.save_my_cap_numbers(array['7', '7'])$q$, 'different number');
select pg_temp.fails('caps: more than three is refused',
  $q$select public.save_my_cap_numbers(array['1', '2', '3', '4'])$q$, 'up to three');
select pg_temp.fails('caps: zero is refused',
  $q$select public.save_my_cap_numbers(array['0'])$q$, '1, 1A and 2 to 15');
select pg_temp.fails('caps: 16 is refused',
  $q$select public.save_my_cap_numbers(array['16'])$q$, '1, 1A and 2 to 15');
select pg_temp.fails('caps: no writing the column directly',
  $q$update public.profiles set cap_numbers = array['9'] where id = auth.uid()$q$, 'permission denied');
select pg_temp.fails('caps: a player can''t read the coaches'' roster',
  'select * from public.staff_roster(array[' || quote_literal(:'CN_E') || '::uuid])', 'Coaches and admins only');
select pg_temp.chk('caps: a refused save leaves the ranking alone',
  (select cap_numbers from public.profiles where id = :'CN_P') = array['7', '11', '4']);
select pg_temp.as_user(:'CN_C');
select pg_temp.chk('caps: an attendance coach sees each ranking on the roster',
  (select array_agg(cap_numbers::text order by first_name) from public.staff_roster(array[:'CN_E'::uuid]))
    = array['{7,11,4}', null]);
select pg_temp.chk('caps: only an event''s roster shows them, never a practice, Olympic Club or bootcamp',
  (select array_agg(pr.kind) from public.practices pr, public.staff_roster(array[pr.id]) r
   where pr.name = 'Cap Cup' and r.user_id = :'CN_P' and r.cap_numbers is not null) = array['event']
  and (select count(*) = 4 from public.practices pr, public.staff_roster(array[pr.id]) r
       where pr.name = 'Cap Cup' and r.user_id = :'CN_P'));
update public.profiles set cap_numbers_added = '{"7": "2026-01-01", "11": "2026-02-01", "4": "2026-03-01"}'
  where id = :'CN_P';
select pg_temp.as_user(:'CN_P');
select public.save_my_cap_numbers(array['4', '7', '9']);
select pg_temp.chk('caps: reordering keeps the date each number was added; a new one starts now and a dropped one goes',
  (select cap_numbers_added - '9' = '{"4": "2026-03-01", "7": "2026-01-01"}'
     and (cap_numbers_added ->> '9')::timestamptz = now() from public.profiles where id = :'CN_P'));
select public.save_my_cap_numbers(array['4', '7', '11']);
select pg_temp.chk('caps: a number dropped and added again counts from the second time',
  (select (cap_numbers_added ->> '11')::timestamptz = now() from public.profiles where id = :'CN_P'));
select pg_temp.chk('caps: a blank first choice moves the others up',
  public.save_my_cap_numbers(array[null, '8', null]) = array['8']);
select pg_temp.chk('caps: goalies'' 1, 1A and 13 are allowed, typed either way',
  public.save_my_cap_numbers(array['1a', '1', '13']) = array['1A', '1', '13']);
select pg_temp.chk('caps: field players can pick 13 to 15',
  public.save_my_cap_numbers(array['15', '14', '13']) = array['15', '14', '13']);
select public.save_my_cap_numbers(array[]::text[]);
select pg_temp.chk('caps: saving nothing clears it',
  (select cap_numbers is null and cap_numbers_added is null from public.profiles where id = :'CN_P'));
select pg_temp.as_user(null);
select pg_temp.fails('caps: signed out is refused',
  $q$select public.save_my_cap_numbers(array['7'])$q$, 'Sign in first');
select pg_temp.fails('caps: visitors can''t call it', $q$select public.save_my_cap_numbers(array['7'])$q$,
  'permission denied', 'anon');
select pg_temp.as_user(:'CN_O');
select public.save_my_cap_numbers(array['5']);
update public.profiles set closed_at = now() where id = :'CN_O';
select pg_temp.chk('caps: closing an account clears its ranking',
  (select cap_numbers is null and cap_numbers_added is null from public.profiles where id = :'CN_O'));
rollback;

-- Errors from people's phones.
begin;
\set AE_C 7d000000-0000-0000-0000-0000000000a1
\set AE_P 7d000000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'AE_C', 'Erin', 'Coach', null);
select pg_temp.acct(:'AE_P', 'Pat', 'Player', null);
update public.profiles set role = 'admin' where id = :'AE_C';
create function pg_temp.oops(m text, b text default 'aaaaaaaaaaaa', k text default 'error', d text default '')
  returns boolean language sql as $$
  select public.report_app_error(k, m, 'app.js:10:5', '#practices', b, 'iPhone iOS 26, Safari 26', d) $$;
grant execute on function pg_temp.oops(text, text, text, text) to anon, authenticated;
set role anon;
select pg_temp.as_user(null);
select pg_temp.chk('errors: a signed-out visitor''s phone can report one', pg_temp.oops('TypeError: x is undefined'));
select pg_temp.fails('errors: a visitor can''t read them', 'select * from public.app_errors', 'permission denied',
  'anon');
select pg_temp.fails('errors: ...or through the coaches'' list', 'select * from public.coach_app_errors()',
  'permission denied', 'anon');
reset role;
select pg_temp.as_user(:'AE_P');
select pg_temp.fails('errors: a player can''t read them', 'select * from public.coach_app_errors()', 'Coaches only');
select pg_temp.fails('errors: ...or write the table directly',
  $q$insert into public.app_errors (kind) values ('error')$q$, 'permission denied');
select pg_temp.fails('errors: an unknown kind is refused', $q$select pg_temp.oops('x', 'a', 'other')$q$,
  'Unknown kind');
select pg_temp.fails('errors: a missing kind is refused', $q$select pg_temp.oops('x', 'a', null)$q$, 'Unknown kind');
select pg_temp.fails('errors: an empty note is refused', $q$select pg_temp.oops('  ', 'a', 'note')$q$, 'Say what went');
select pg_temp.oops('TypeError: x is undefined');
select pg_temp.chk('errors: the same one again is counted, not repeated', (select count(*) = 1 and max(times) = 2
  from public.app_errors));
select pg_temp.chk('errors: only signed-in hits contribute to the signed-in tally',
  (select from_auth and auth_times = 1 and times = 2 from public.app_errors));
select pg_temp.oops('TypeError: x is undefined', 'b');
select pg_temp.chk('errors: ...and is new again in another version', (select count(*) = 2 from public.app_errors));
select pg_temp.oops('SyntaxError: "Dana Smith 1990" is not valid JSON, dana.smith+pool@example.com, (415) 555-0100, '
  || '7d000000-0000-0000-0000-0000000000a2, eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'c', 'error',
  'opened #account by dana@example.com, "Dana');
select pg_temp.chk('errors: quoted text, emails, phone numbers, ids and keys are taken out',
  (select message = 'SyntaxError: "…" is not valid JSON, <email>, <number>, <id>, <key>'
     and details = 'opened #account by <email>, "…"' from public.app_errors where build = 'c'));
select pg_temp.chk('errors: the place in the code and the phone are kept as sent',
  (select place = 'app.js:10:5' and browser = 'iPhone iOS 26, Safari 26' and screen = '#practices'
   from public.app_errors where build = 'c'));
select pg_temp.oops('Pay does nothing. Dana, dana@example.com', 'd', 'note');
select pg_temp.chk('errors: a note keeps what was typed, so someone can ask for an answer', (
  select message = 'Pay does nothing. Dana, dana@example.com'
  from public.app_errors where build = 'd'));
select pg_temp.oops(repeat('long words ', 2000), 'e', 'error', repeat('more words ', 2000));
select pg_temp.chk('errors: long text is cut', (select length(message) <= 300 and length(details) <= 2000
  from public.app_errors where build = 'e'));
select pg_temp.chk('errors: nothing in the table can say who it came from', not exists (
  select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_errors'
    and (data_type = 'uuid' or column_name ~ 'user|name|email')));
select pg_temp.as_user(:'AE_C');
select pg_temp.chk('errors: a coach sees them, newest first',
  (select count(*) = 5 and bool_or(times = 2) from public.coach_app_errors()));
select pg_temp.as_user(:'AE_C', 'aal1');
select pg_temp.fails('errors: ...but not without two-step sign-in', 'select * from public.coach_app_errors()',
  'Coaches only');
select pg_temp.as_user(null);
select pg_temp.chk('errors: an unauthenticated flood stops at 40 new ones in a day',
  (select count(*) filter (where pg_temp.oops('anon flood ' || g || 'x', 'f')) = 40 from generate_series(1, 60) g));
select pg_temp.chk('errors: ...one already known is still counted', pg_temp.oops('TypeError: x is undefined'));
select pg_temp.as_user(:'AE_P');
select pg_temp.chk('errors: ...while signed-in players keep their own 200/day budget',
  (select count(*) filter (where pg_temp.oops('auth flood ' || g || 'x', 'f')) = 196 from generate_series(1, 250) g));
select pg_temp.as_user(null);
select pg_temp.chk('errors: anonymous notes have their own limit of 10',
  (select count(*) filter (where pg_temp.oops('note ' || g, 'f', 'note')) = 10 from generate_series(1, 80) g));
update public.app_errors set first_at = now() - interval '25 hours' where build = 'f';
select pg_temp.chk('errors: the next day they are taken again', pg_temp.oops('a new day', 'g'));
update public.app_errors set last_at = now() - interval '90 days 1 hour' where build = 'c';
update public.app_errors set last_at = now() - interval '89 days 23 hours' where build = 'd';
select pg_temp.chk('errors: one is past 90 days, and goes', public.prune_app_errors() = 1);
select pg_temp.chk('errors: ...and one an hour short of it stays',
  not exists (select 1 from public.app_errors where build = 'c')
  and exists (select 1 from public.app_errors where build = 'd'));
rollback;

-- Old records are deleted once past their limit (20261223200000)
begin;
\set RT_P '20261223-0000-0000-0000-0000000000f1'
insert into auth.users (id, email, raw_user_meta_data)
  values (:'RT_P', 'retention@x.com', '{"full_name":"Rita Retention"}');
delete from public.email_outbox;
delete from public.push_outbox;
delete from public.discount_code_tries;
delete from public.activity_log;
-- one just inside each limit and one just past it, and an email and an alert that never went out
insert into public.email_outbox (user_id, to_email, kind, subject, body, created_at, sent_at, attempts) values
  (:'RT_P', 'retention@x.com', 'reminder', 'kept', '', now() - interval '89 days 23 hours', now(), 1),
  (:'RT_P', 'retention@x.com', 'reminder', 'old', '', now() - interval '90 days 1 hour', now(), 1),
  (:'RT_P', 'retention@x.com', 'reminder', 'old, never sent', '', now() - interval '90 days 1 hour', null, 5),
  (:'RT_P', 'retention@x.com', 'reminder', 'waiting', '', now(), null, 0);
insert into public.push_outbox (user_id, kind, title, created_at, sent_at, attempts) values
  (:'RT_P', 'reminder', 'kept', now() - interval '89 days 23 hours', now(), 1),
  (:'RT_P', 'reminder', 'old', now() - interval '90 days 1 hour', now(), 1),
  (:'RT_P', 'reminder', 'old, never sent', now() - interval '90 days 1 hour', null, 5),
  (:'RT_P', 'reminder', 'waiting', now(), null, 0);
insert into public.discount_code_tries (user_id, tried_at) values
  (:'RT_P', now() - interval '29 days 23 hours'), (:'RT_P', now() - interval '30 days 1 hour');
insert into public.activity_log (action, summary, at) values
  ('refund', 'kept', now() - interval '2 years' + interval '1 hour'),
  ('refund', 'old', now() - interval '2 years 1 hour');
insert into public.payments (user_id, kind, amount_cents, description, created_at)
  values (:'RT_P', 'drop_in', 1500, 'Retention test', now() - interval '8 years');
select pg_temp.chk('retention: it says how many of each it deleted',
  public.prune_old_records() = '{"emails": 2, "phone_alerts": 2, "discount_code_tries": 1, "activity_log": 1}');
select pg_temp.chk('retention: emails go after 90 days, sent or not, and newer ones stay',
  (select array_agg(subject order by subject) from public.email_outbox) = array['kept', 'waiting']);
select pg_temp.chk('retention: phone alerts go after 90 days, sent or not, and newer ones stay',
  (select array_agg(title order by title) from public.push_outbox) = array['kept', 'waiting']);
select pg_temp.chk('retention: discount-code tries go after 30 days',
  (select count(*) = 1 and min(tried_at) > now() - interval '30 days' from public.discount_code_tries));
select pg_temp.chk('retention: the activity log goes after 2 years',
  (select array_agg(summary) from public.activity_log) = array['kept']);
select pg_temp.chk('retention: payments are never deleted, however old',
  (select count(*) = 1 from public.payments where user_id = :'RT_P'));
select pg_temp.chk('retention: a second run finds nothing more',
  public.prune_old_records() = '{"emails": 0, "phone_alerts": 0, "discount_code_tries": 0, "activity_log": 0}');
select pg_temp.chk('retention: nobody can call it but the scheduled job',
  not has_function_privilege('anon', 'public.prune_old_records()', 'execute')
  and not has_function_privilege('authenticated', 'public.prune_old_records()', 'execute')
  and not has_function_privilege('service_role', 'public.prune_old_records()', 'execute'));
rollback;

-- ---- alerts when something stops working (20261224010000_app_alerts.sql) ----
begin;
reset role;
-- Control database size independently of the local server and its other test databases.
create or replace function public.database_bytes() returns bigint language sql as 'select 0::bigint';
-- Stand-in for pg_net: each request is noted, and the test writes the answers.
create table net._http_response (id bigint, status_code int, content text);
create table net.asked (id bigint generated always as identity, url text);
create function net.http_get(url text, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.asked (url) values (url) returning id $$;
create function pg_temp.answer(p_site int, p_page text, p_functions int) returns void language sql as $$
  insert into net._http_response
  select max(id), p_site, p_page from net.asked where url not like '%/functions/%'
  union all select max(id), p_functions, '' from net.asked where url like '%/functions/%' $$;
create function pg_temp.good() returns void language sql as $$
  select pg_temp.answer(200, '<script src="app.js">', 405) $$;
update public.profiles set role = 'coach' where role = 'admin';
update public.profiles set role = 'admin' where id in (:'A1', :'SC_ADMIN');
delete from public.push_subscriptions;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  (:'A1', 'https://push.example/alerts', 'k', 'a');
delete from public.email_outbox;
delete from public.push_outbox;
delete from public.money_checks;
insert into public.money_checks (days) values (3);

select public.check_app_health()::text as health \gset
select pg_temp.chk('alerts: the first check asks the site and a function, and reports nothing',
  :'health' = '{}' and (select array_agg(url order by id) from net.asked)
  = array['https://app.tsunamipolo.org/', 'https://project.test/functions/v1/stripe-webhook']);
select pg_temp.good();
select pg_temp.chk('alerts: good answers are no problem', public.check_app_health() = '{}');
select pg_temp.answer(500, 'app.js', 405);
select pg_temp.chk('alerts: one bad answer is not a problem yet', public.check_app_health() = '{}');
select pg_temp.answer(200, 'Some other page', 405);
select pg_temp.chk('alerts: two in a row are, even when the page loads without the app',
  public.check_app_health() = array['site']);
select pg_temp.chk('...and every admin gets one email',
  (select count(*) = 2 and bool_and(kind = 'app_alert' and body like '%The site isn''t loading.%')
   from public.email_outbox));
select pg_temp.chk('...and a phone alert where it is on',
  (select count(*) = 1 and bool_and(user_id = :'A1' and body = 'The site isn''t loading.')
   from public.push_outbox));
select pg_temp.answer(0, '', 405);
select public.check_app_health()::text as health \gset
select pg_temp.chk('alerts: a problem that goes on is told once',
  :'health' = '{site}' and (select count(*) = 2 from public.email_outbox));
select pg_temp.good();
select public.check_app_health()::text as health \gset
select pg_temp.chk('alerts: when it works again admins get an email and no phone alert',
  :'health' = '{}'
  and (select count(*) = 2 from public.email_outbox where body like '%Working again: the site.%')
  and (select count(*) = 1 from public.push_outbox));
select public.check_app_health();
select pg_temp.chk('alerts: no answer at all counts as a bad one',
  public.check_app_health() = array['functions', 'site']);
select pg_temp.good();
select public.check_app_health();

delete from public.email_outbox;
insert into public.email_outbox (to_email, kind, subject, body, created_at) values
  ('a@example.com', 'x', 'x', 'x', now() - interval '29 minutes');
select pg_temp.chk('alerts: an email waiting 29 minutes is fine', public.app_problems() = '{}');
update public.email_outbox set created_at = now() - interval '31 minutes';
select pg_temp.chk('...31 minutes is not', public.app_problems() = array['emails']);
update public.email_outbox set kind = 'app_alert';
select pg_temp.chk('...unless it is one of these alerts, which would keep the problem open',
  public.app_problems() = '{}');
update public.email_outbox set kind = 'x', attempts = 5, last_error = '550 5.1.1 No such user';
select pg_temp.chk('alerts: a refused address is not the app''s fault', public.app_problems() = '{}');
update public.email_outbox set last_error = '421 4.7.0 Try again later';
select pg_temp.chk('alerts: an email given up on counts', public.app_problems() = array['emails']);
update public.email_outbox set created_at = now() - interval '25 hours';
select pg_temp.chk('...for a day', public.app_problems() = '{}');

insert into public.money_checks (days, problems) values (3, '[{"kind": "undelivered", "stripe_id": "pi_alert"}]');
select pg_temp.chk('alerts: a money check that found something', public.app_problems() = array['money']);
insert into public.money_check_reviewed (stripe_id) values ('pi_alert');
select pg_temp.chk('...until it is marked as looked at', public.app_problems() = '{}');
update public.money_checks set ran_at = now() - interval '27 hours';
select pg_temp.chk('alerts: a money check that stopped running', public.app_problems() = array['money_late']);
update public.money_checks set ran_at = now();
delete from public.app_errors;
insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details,
  times, first_at, from_auth, auth_times)
  values ('error', 'anon_spam', 'x', 'x', 'x', 'x', 'x', '', 25, now() - interval '50 minutes', false, 0),
    ('error', 'auth_new', 'x', 'x', 'x', 'x', 'x', '', 14, now() - interval '50 minutes', true, 14),
    ('error', 'old', 'x', 'x', 'x', 'x', 'x', '', 500, now() - interval '61 minutes', true, 500),
    ('note', 'note', 'x', 'x', 'x', 'x', 'x', '', 5, now(), true, 5);
select pg_temp.chk('alerts: one anonymous fingerprint or < 15 signed-in errors are not a burst',
  public.app_problems() = '{}');
update public.app_errors set times = 15, auth_times = 15 where fingerprint = 'auth_new';
select pg_temp.chk('...15 signed-in errors within an hour are', public.app_problems() = array['errors']);
delete from public.app_errors;
insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details,
  times, first_at, from_auth)
  select 'error', 'anon_' || g, 'x', 'x', 'x', 'x', 'x', '', 6, now() - interval '30 minutes', false
  from generate_series(1, 5) g;
select pg_temp.chk('...and 5 distinct anonymous fingerprints totaling 30 hits also alert',
  public.app_problems() = array['errors']);
delete from public.app_errors;
update public.money_checks set ran_at = now() - interval '27 hours';
select pg_temp.chk('alerts: a problem in the database is told at the first check',
  public.check_app_health() = array['money_late']);

update public.money_checks set ran_at = now();
create or replace function public.database_bytes() returns bigint language sql as 'select 399 * 1024 * 1024::bigint';
select pg_temp.chk('limits: 399 MB of the 500 is fine', public.app_problems() = '{}');
create or replace function public.database_bytes() returns bigint language sql as 'select 400 * 1024 * 1024::bigint';
select pg_temp.chk('...80% is not', public.app_problems() = array['space']);
select public.check_app_health();
select pg_temp.chk('...and admins are told, with a link to what to do',
  exists (select 1 from public.email_outbox where body like '%The database is over 80% full%docs/runbook.md%'));

create schema if not exists cron;
create table cron.job_run_details (start_time timestamptz);
insert into cron.job_run_details values (now() - interval '15 days'), (now() - interval '13 days');
select pg_temp.chk('limits: the log of scheduled jobs is kept 14 days',
  (public.prune_old_records() ->> 'job_runs')::int = 1);
select pg_temp.chk('...and no longer', (select count(*) = 1 from cron.job_run_details));

select pg_temp.chk('alerts: nobody can call them but the scheduled job', not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) r,
    unnest(array['public.app_problems()', 'public.check_app_health()', 'public.database_bytes()',
      'public.prune_old_records()']) f
  where has_function_privilege(r, f, 'execute')));
rollback;

-- ---- Adults only (James, Dec 24 2026) -----------------------------------------------------------------------------
begin;
\set MI 18000000-0000-0000-0000-0000000000a1
\set PF 18000000-0000-0000-0000-0000000000f1
\set PP 18000000-0000-0000-0000-0000000000f2
select pg_temp.acct(:'MI', 'Mina', 'Young', date '1990-01-01');
update public.profiles set usaw_number = '1234567', usaw_expires = current_date + 400 where id = :'MI';
insert into public.agreement_acceptances (user_id, agreement_id)
  select :'MI', id from public.current_agreements on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
  (:'PF', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 10, 2, 1500),
  (:'PP', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 10, 2, 1500);
select (now() at time zone 'America/Los_Angeles')::date - interval '18 years' as adult \gset
select pg_temp.as_user(:'MI');
select pg_temp.fails('adults: a birthday that makes the player 17 is refused when they confirm their details',
  format('select public.confirm_my_profile(jsonb_build_object(''birthday'', %L::date + 1))', :'adult'), 'under 18');
select pg_temp.fails('...and when it is saved directly',
  format('update public.profiles set birthday = %L::date + 1 where id = auth.uid()', :'adult'), 'under 18');
select pg_temp.chk('...so it is not kept', (select birthday = '1990-01-01' from public.profiles where id = :'MI'));
select pg_temp.fails('adults: a birthday in the future still asks for the date',
  format('select public.confirm_my_profile(jsonb_build_object(''birthday'', %L::date + 9999))', :'adult'),
  'date of birth');
select pg_temp.chk('adults: someone who turns 18 today is let in',
  (select profile_confirmed_at is not null
   from public.confirm_my_profile(jsonb_build_object('birthday', :'adult'::date))));
select pg_temp.chk('...and can book', (public.my_price(:'PF') ->> 'problem') is null);
-- An import can still bring in a birthday under 18; nobody typed it, so it must not stop the whole import.
select pg_temp.as_user(null);
update public.profiles set birthday = :'adult'::date + 1 where id = :'MI';
select pg_temp.as_user(:'MI');
select pg_temp.chk('adults: a player under 18 is told so, and how to put it right',
  (public.my_price(:'PF') ->> 'problem') like '%under 18%Account page%secretary@tsunamipolo.org%');
select pg_temp.fails('...cannot book', format('select public.claim_spot(%L, ''field'')', :'PF'), 'under 18');
select pg_temp.chk('...or buy a membership', (public.membership_purchase_terms(:'MI',
  '11111111-1111-1111-1111-111111111111') ->> 'problem') like '%under 18%');
select pg_temp.chk('...or a bootcamp pack', public.pack_problem(:'MI') like '%under 18%');
select pg_temp.as_user(:'D');
select pg_temp.fails('...and a coach cannot add them at the pool',
  format('select public.coach_add_player(%L, %L, ''field'')', :'PP', :'MI'), 'under 18');
select pg_temp.as_user(:'MI');
update public.profiles set phone = '4155550111' where id = :'MI';
select pg_temp.chk('adults: they can still change other details',
  (select phone = '4155550111' from public.profiles where id = :'MI'));
update public.profiles set birthday = '1990-01-01' where id = :'MI';
select pg_temp.chk('...and correct a wrong birthday, which clears the way',
  (public.my_price(:'PF') ->> 'problem') is null);
select pg_temp.chk('the data download says what is not in it',
  public.my_data() ->> 'about' like '%coaches'' notes%secretary@tsunamipolo.org%');
rollback;

-- Milestones and the season recap (20261225040000), at fixed dates in 2025 and 2026.
begin;
\set SE_P 5ea50000-0000-0000-0000-0000000000a1
\set SE_O 5ea50000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'SE_P', 'Sam', 'Season', date '1990-01-01');
select pg_temp.acct(:'SE_O', 'Olly', 'Other', date '1990-01-01');
create function pg_temp.went(p_user uuid, p_at timestamptz, p_title text default 'MLK Pool',
  p_kind text default 'practice', p_no_show boolean default false) returns void language sql as $f$
  with p as (insert into public.practices (title, starts_at, ends_at, kind, name, fee_cents)
    values (p_title, p_at, p_at + interval '2 hours', p_kind, case p_kind when 'event' then 'Party' else '' end, 0)
    returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via, no_show)
    select id, p_user, 'field', 'confirmed', 'free', p_no_show from p $f$;
select pg_temp.chk('season: nothing to say before the first practice',
  public.season_for(:'SE_P', '2026-03-01 12:00-08') =
    '{"on": true, "milestone": null, "recap": null, "back": false, "match_on": true}');
-- Four Tuesdays in a row in February, one at another pool; then what must not count.
select pg_temp.went(:'SE_P', '2026-02-03 19:00-08'), pg_temp.went(:'SE_P', '2026-02-10 19:00-08'),
  pg_temp.went(:'SE_P', '2026-02-17 19:00-08'), pg_temp.went(:'SE_P', '2026-02-24 19:00-08', 'Balboa Pool');
select pg_temp.went(:'SE_P', '2026-03-03 19:00-08', 'MLK Pool', 'practice', true),
  pg_temp.went(:'SE_P', '2026-03-04 19:00-08', 'City Hall', 'event'),
  pg_temp.went(:'SE_P', '2025-12-30 19:00-08', 'Balboa Pool'), pg_temp.went(:'SE_O', '2026-03-05 19:00-08');
select pg_temp.chk('season: recap includes the ranked practice count, favourite pool and streak',
  public.season_for(:'SE_P', '2026-03-06 12:00-08') = '{"on": true, "milestone": null, "recap": {"season": 2026,
    "practices": 4, "pool": "MLK Pool", "pool_practices": 3, "streak": 4, "rank": 1, "match": null, "ready": false},
    "back": false, "match_on": true}');
select pg_temp.chk('season: private rank uses dense_rank across active players',
  (public.season_for(:'SE_O', '2026-03-06 12:00-08') #>> '{recap,rank}')::int = 2);
select pg_temp.went(:'SE_P', '2026-03-10 19:00-07', 'MLK Pool', 'olympic_club');
select pg_temp.chk('season: a practice still going on is not counted',
  (public.season_for(:'SE_P', '2026-03-10 20:00-07') #>> '{recap,practices}')::int = 4);
select pg_temp.chk('season: the 5th practice is a milestone',
  (public.season_for(:'SE_P', '2026-03-10 21:30-07') ->> 'milestone')::int = 5);
select pg_temp.chk('season: ...for a week', public.season_for(:'SE_P', '2026-03-18 12:00-07') ->> 'milestone' is null);
select pg_temp.chk('season: a week off starts the run again, and the longest stays',
  (public.season_for(:'SE_P', '2026-03-18 12:00-07') #>> '{recap,streak}')::int = 4);
select pg_temp.went(:'SE_P', '2026-03-11 19:00-07');
select pg_temp.chk('season: ...or until the next practice',
  public.season_for(:'SE_P', '2026-03-12 12:00-07') ->> 'milestone' is null);
select pg_temp.chk('season: the recap is ready from December 15',
  not (public.season_for(:'SE_P', '2026-12-14 23:00-08') #>> '{recap,ready}')::boolean
  and (public.season_for(:'SE_P', '2026-12-15 00:30-08') #>> '{recap,ready}')::boolean);
select pg_temp.chk('season: in January it is still last year''s',
  public.season_for(:'SE_P', '2027-01-31 23:00-08') -> 'recap' @> '{"season": 2026, "practices": 6, "ready": true}'
  and public.season_for(:'SE_P', '2026-01-10 12:00-08') -> 'recap' @> '{"season": 2025, "practices": 1}');
select pg_temp.chk('season: from February it is the new one',
  public.season_for(:'SE_P', '2027-02-01 00:30-08') -> 'recap' = 'null');
insert into teamup.customers (email, name, linked_user) values ('sam.season@example.com', 'Sam Season', :'SE_P');
insert into teamup.attendances (email, starts_at, venue, status) values
  ('sam.season@example.com', '2026-01-06 19:00-08', 'MLK Pool', 'Attended'),
  ('sam.season@example.com', '2026-01-13 19:00-08', 'MLK Pool', 'No Show');
select pg_temp.chk('season: practices booked in TeamUp count too',
  public.season_for(:'SE_P', '2026-12-20 12:00-08') -> 'recap' @> '{"practices": 7, "pool_practices": 6}');
select pg_temp.chk('welcome back: after 60 days away, and not before',
  not (public.season_for(:'SE_P', '2026-05-10 18:00-07') ->> 'back')::boolean
  and (public.season_for(:'SE_P', '2026-05-10 20:00-07') ->> 'back')::boolean);
select pg_temp.went(:'SE_P', '2026-05-20 19:00-07');
select pg_temp.chk('welcome back: gone once they have been again',
  (public.season_for(:'SE_P', '2026-05-20 20:00-07') ->> 'back')::boolean
  and not (public.season_for(:'SE_P', '2026-05-20 21:30-07') ->> 'back')::boolean);
insert into teamup.attendances (email, starts_at, venue, status) values
  ('sam.season@example.com', '2026-08-01 10:00-07', 'MLK Pool', 'Attended');
select pg_temp.chk('welcome back: a practice booked in TeamUp counts as being there',
  not (public.season_for(:'SE_P', '2026-09-01 12:00-07') ->> 'back')::boolean);
select pg_temp.as_user(:'SE_P');
select pg_temp.chk('season: my_season is the caller''s own', public.my_season() ->> 'on' = 'true');
select public.set_my_season_notes(false);
select pg_temp.chk('season: turned off, it says nothing else', public.my_season() = '{"on": false}');
select pg_temp.chk('season: ...for them alone', (select not season_notes_off from public.profiles where id = :'SE_O'));
-- Two shared days qualify only when both players have opted in.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select id, :'SE_O', 'field', 'confirmed', 'free'
  from public.practices where title = 'MLK Pool' and starts_at in ('2026-02-03 19:00-08', '2026-02-10 19:00-08');
select public.set_my_season_notes(true);
select pg_temp.chk('season: practice match shows first name and last initial by default after two shared days',
  public.season_for(:'SE_P', '2026-03-06 12:00-08') #> '{recap,match}' = '{"name":"Olly O.","shared_days":2}');
select pg_temp.as_user(:'SE_O');
select public.set_my_season_match(false);
select pg_temp.chk('season: a player who opts out stops appearing in matches',
  public.season_for(:'SE_P', '2026-03-06 12:00-08') #> '{recap,match}' = 'null');
select public.set_my_season_match(true);
select pg_temp.chk('season: opting back in restores practice matches',
  public.season_for(:'SE_P', '2026-03-06 12:00-08') #> '{recap,match}' = '{"name":"Olly O.","shared_days":2}');
select pg_temp.as_user(:'SE_P');
select public.set_my_season_match(false);
select pg_temp.chk('season: opting yourself out hides practice matches',
  public.season_for(:'SE_P', '2026-03-06 12:00-08') #> '{recap,match}' = 'null');
select public.set_my_season_match(true);
select pg_temp.chk('season: ...and back on', public.my_season() ->> 'on' = 'true');
set local role authenticated;
select pg_temp.fails('season: nobody can ask for someone else''s',
  format('select public.season_for(%L, now())', :'SE_O'), 'permission denied');
reset role;
select pg_temp.as_user(null);
select pg_temp.fails('season: signed out, there is nothing', 'select public.my_season()', 'Sign in first');
select pg_temp.fails('season: ...and nothing to switch', 'select public.set_my_season_notes(true)', 'Sign in first');
rollback;
