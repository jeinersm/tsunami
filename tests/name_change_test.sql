-- A player who changes their name is not called by the old one anywhere it shouldn't be, with every feature on.
-- Run after tests/db_test.sql, on the same database, from the repo root (CI does):
--   psql -v ON_ERROR_STOP=1 -q t1 -f tests/name_change_test.sql
-- Quillon Zephyrine uses every feature, as a player and as staff, and becomes Marisol Brightwater. Then this looks for
-- the old name in every column of every table, and in everything the app's read functions and views give each person.
--
-- When it fails:
--  * "still has the old name": something saved a copy of a player's name. Read the name from public.profiles instead,
--    or update the copy in public.rename_saved_copies(). Add to keeps_old_name only what should keep it.
--  * "has nothing about the test player": a new table points at players. Have Quillon use the feature, in the steps
--    below, so a name it saves is looked for. A table that holds only ids goes in no_names.
--  * "no value for" an argument: add one to arg_values, so the new function is read too.
\set ON_ERROR_STOP 1
\set QUILLON 'fa000000-0000-0000-0000-000000000001'
\set ADA     'fa000000-0000-0000-0000-000000000002'
\set PAT     'fa000000-0000-0000-0000-000000000003'
\set NEWT    'fa000000-0000-0000-0000-000000000004'
\set NEXT    'fa000000-0000-0000-0000-000000000011'
\set LAST    'fa000000-0000-0000-0000-000000000012'
\set TEAMUP  'fa000000-0000-0000-0000-000000000013'
\set CLOSED  'fa000000-0000-0000-0000-000000000014'
\set PLAN    'fa000000-0000-0000-0000-000000000031'
\set PACK    'fa000000-0000-0000-0000-000000000032'
\set PAID    'fa000000-0000-0000-0000-000000000033'
\o /dev/null
begin;

-- What keeps the old name on purpose (docs/business-rules.md, "A new name").
create temp table keeps_old_name (what text primary key, why text not null);
insert into keeps_old_name values
  ('auth.users.raw_user_meta_data', 'what they typed at sign-up, read only when the account is made'),
  ('public.email_outbox.subject', 'an email already written'), ('public.email_outbox.body', 'an email already written'),
  ('public.push_outbox.title', 'an alert already written'), ('public.push_outbox.body', 'an alert already written'),
  ('public.waiver_signatures.signed_name', 'their signature, as they typed it'),
  ('teamup.customers.name', 'TeamUp''s own record'), ('teamup.customer_numbers.name', 'TeamUp''s own record'),
  ('teamup.attendances.customer_name', 'TeamUp''s own record'),
  ('usawp.roster.first_name', 'USA Water Polo''s own record'),
  ('usawp.roster.last_name', 'USA Water Polo''s own record'),
  ('usawp.run_people.first_name', 'USA Water Polo''s own record'),
  ('usawp.run_people.last_name', 'USA Water Polo''s own record');
-- The same, for what people are shown: a view or function, and which parts of its answer (all of it if none are named).
create temp table shows_old_name (what text primary key, parts text[], why text not null);
insert into shows_old_name values
  ('public.my_data', '{emails,teamup_history,agreements_accepted}',
    'emails already sent, TeamUp''s own record, and how they signed the waiver'),
  ('public.my_teamup_history', null, 'TeamUp''s own record'),
  ('public.coach_teamup_people', null, 'TeamUp''s own record'),
  ('public.coach_usawp_preview', null, 'the names in USA Water Polo''s file');

-- Tables that point at players and hold only ids, times, amounts and Stripe's or the import tools' own values.
create temp table no_names (what text primary key);
insert into no_names values ('public.discount_code_tries'), ('public.own_swims'),
  ('public.booking_checkout_reservations'),
  ('public.coach_charge_attempts'), ('public.coach_refund_attempts'), ('public.membership_checkout_attempts'),
  ('public.recurring_checkouts'), ('public.carried_terms'),
  ('teamup.aliases'), ('teamup.import_runs'), ('teamup.imports'),
  ('teamup.not_same'), ('teamup.copy'), ('teamup.cancelled_spots'), ('teamup.asks'), ('teamup.looks');

-- ---- Everyone in the test, and every switch on ----
insert into auth.users (id, email, raw_user_meta_data) values
  (:'QUILLON', 'player@nc.example', '{"full_name":"Quillon Zephyrine"}'),
  (:'ADA', 'ada@nc.example', '{"full_name":"Ada Admin"}'), (:'PAT', 'pat@nc.example', '{"full_name":"Pat Player"}'),
  (:'NEWT', 'newt@nc.example', '{"full_name":"Newt Newcomer"}');
update public.profiles set role = 'admin' where id = :'ADA';
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'QUILLON', :'ADA', :'PAT']::uuid[]) u
  on conflict do nothing;
create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user::text, true), set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.has(p_table text) returns boolean language sql as $$ select to_regclass(p_table) is not null $$;
select pg_temp.act_as(:'ADA');
select public.coach_set_features((select jsonb_object_agg(k, true)
  from jsonb_object_keys(public.feature_defaults()) k));
update public.settings set roster_names = 'signed_in', new_account_booking = 'any', bookings_paused_at = null;
select public.coach_set_teamup_exception(:'QUILLON', true);
select (now() at time zone 'America/Los_Angeles')::date as today \gset

-- ---- Quillon uses everything as a player, starting on the new player waitlist ----
select pg_temp.act_as(:'QUILLON');
select public.join_new_player_waitlist('played', false, 'I like polo');
select pg_temp.act_as(:'NEWT');
select public.join_new_player_waitlist('new', false, '');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
  (:'NEXT', 'Name Pool', now() + interval '3 days', now() + interval '74 hours', now() - interval '1 day',
    now() + interval '2 days'),
  (:'LAST', 'Name Pool', now() - interval '3 hours', now() - interval '1 hour', now() - interval '9 days',
    now() - interval '2 days'),
  (:'TEAMUP', 'Name Pool', now() + interval '4 days', now() + interval '98 hours', now() - interval '1 day',
    now() + interval '3 days'),
  (:'CLOSED', 'Name Pool', now() + interval '6 days', now() + interval '146 hours', now() - interval '1 day',
    now() + interval '5 days');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, checked_in_at, checked_in_by)
  values (:'LAST', :'QUILLON', 'field', 'confirmed', 'manual', 1500, now() - interval '3 hours', :'QUILLON'),
    (:'LAST', :'PAT', 'field', 'confirmed', 'free', 0, null, null);
select id as last_signup from public.signups where practice_id = :'LAST' and user_id = :'QUILLON' \gset
update public.signups set team = 'white', team_name = 'The Test Team' where practice_id = :'LAST';
-- TeamUp knows Quillon by the old name, with 100 practices there and a booking for the next one.
insert into teamup.customers (email, name, linked_user, linked_by)
  values ('player@nc.example', 'Quillon Zephyrine', :'QUILLON', :'QUILLON') returning id as customer \gset
insert into teamup.customer_numbers (number, customer, name, email)
  values (970009, :'customer', 'Quillon Zephyrine', 'player@nc.example');
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, status, role, practice_id)
  select 'player@nc.example', 'Quillon Zephyrine', now() - n * interval '3 days', 'Practice', 'Name Pool', 'attended',
    'field', null::uuid from generate_series(1, 100) n
  union all select 'player@nc.example', 'Quillon Zephyrine', p.starts_at, 'Practice', 'Name Pool', 'registered',
    'field', p.id from public.practices p where p.id = :'TEAMUP';
update teamup.attendances set here_at = now(), here_by = :'QUILLON' where practice_id is not null;
insert into teamup.import_runs (imported_by, files) values (:'ADA', '[]') returning id as teamup_run \gset
insert into usawp.runs (staged_by, export_date, status, applied_by, applied_at)
  values (:'QUILLON', :'today', 'applied', :'QUILLON', now()) returning id as usawp_run \gset
insert into usawp.roster (member_number, first_name, last_name, expires)
  values ('970009', 'Quillon', 'Zephyrine', '2099-12-31');
insert into usawp.run_people (run_id, person, numbers, first_name, last_name, outcome)
  values (:'usawp_run', 1, '{970009}', 'Quillon', 'Zephyrine', 'review');
insert into usawp.answers (profile_id, member_number, answer, answered_by)
  values (:'QUILLON', '970009', 'same', :'QUILLON');
-- Money. Stripe's part is played by these rows.
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values (:'PLAN', 'Name plan', 6000, 'month', 1, 8);
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
  values (:'QUILLON', :'PLAN', 'sub_nc', 'active', now() + interval '20 days', 'stripe');
insert into public.payments (id, user_id, signup_id, kind, description, amount_cents, stripe_id, payment_intent)
  values (:'PAID', :'QUILLON', :'last_signup', 'drop_in', 'Drop-in practice', 1500, 'pi_nc', 'pi_nc'),
    (:'PACK', :'QUILLON', null, 'pack', 'Bootcamp pack', 5000, 'pi_pack', 'pi_pack');
insert into public.payment_failures (stripe_invoice_id, user_id, stripe_subscription_id, plan_id, amount_cents, reason)
  values ('in_nc', :'QUILLON', 'sub_nc', :'PLAN', 6000, 'Card declined');
insert into public.pack_purchases (id, user_id, sessions, price_cents, amount_cents, status, paid_at,
    payment_intent) values (:'PACK', :'QUILLON', 5, 5000, 5000, 'paid', now(), 'pi_pack');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'QUILLON', 'https://push.example/nc', 'k', 'a'), (:'ADA', 'https://push.example/ada', 'k', 'a');

select pg_temp.act_as(:'ADA');
select public.coach_save_tournament('Name Cup', :'today'::date + 40, :'today'::date + 41, p_price_cents => 9000,
  p_response_due_on => :'today'::date + 20, p_payment_due_on => :'today'::date + 30, p_field_cap => 10,
  p_goalie_cap => 2) as cup \gset
select public.coach_save_tournament_extras(:'cup', '{rec}', false, 0, true, '');
select public.coach_save_club_event(null, 'social', 'Name Picnic', 'Dolores Park', now() + interval '3 days',
  now() + interval '80 hours', '', '', true, '[{"title": "Grill", "slots": 2}]') as picnic \gset
select id as grill from public.event_shifts where event_id = :'picnic' \gset
select id as skill from public.skills order by sort limit 1 \gset
select public.coach_save_discount_code(null, 'NAMECODE', 10, :'today', null, null, true, null, true, '') as code \gset

select pg_temp.act_as(:'QUILLON');
select public.claim_spot(p, 'field') from unnest(array[:'NEXT', :'CLOSED']::uuid[]) p;
select public.set_my_skill_status(:'skill', 'working');
-- Sending a blessing to Newt, whose first practice this is.
insert into public.signups (practice_id, user_id, role, status) values (:'NEXT', :'NEWT', 'field', 'confirmed')
  returning id as newts \gset
insert into public.first_practice_news (signup_id, wants_walk) values (:'newts', true);
select public.bless_newcomer(:'newts');
-- Newt asked for someone to walk in with, and sees who offered.
select public.offer_to_walk_in(:'newts', true);
-- A play to add, a play that waits, and a skill to help with.
select public.set_my_skill_status(:'skill', 'comfortable');
select public.offer_skill(:'NEXT', :'skill');
select public.suggest_play(t, 'steps', '{"steps": [{"at": {"1": [10, 20]}}]}', '6v6', '', true)
  from unnest('{Name drive,Name pick}'::text[]) t;
select public.ask_to_watch(:'NEXT', :'NEWT', 'My legs', '');
select public.save_challenge(public.challenge_week(), 7, true);
select public.answer_club_event(:'picnic', true, 1);
select public.take_event_shift(:'grill', true);
-- Dropping out tells the coaches, by name.
select public.answer_tournament(:'cup', a, 'field') from unnest('{in,out,in}'::text[]) a;
select public.save_my_tournament_extras(:'cup', 'rec', 'need', 'offer');
select public.set_my_abc_certificate(:'today'::date + 90);
select public.save_my_cap_numbers('{7}');
insert into public.tournament_payments (tournament_id, user_id, status, method, role, amount_cents, paid_at)
  values (:'cup', :'QUILLON', 'paid', 'card', 'field', 9000, now());
insert into public.discount_uses (code_id, user_id, ref) values (:'code', :'QUILLON', 'nc');
insert into public.extra_subscriptions (stripe_subscription_id, user_id) values ('sub_nc_second', :'QUILLON');
insert into public.membership_before (user_id, status, current_period_end, cancel_at_period_end, source)
  values (:'QUILLON', 'active', now() + interval '9 days', true, 'stripe');

-- ---- Ada does things about Quillon, whose name the activity log then holds ----
select pg_temp.act_as(:'ADA');
select public.coach_invite(:'TEAMUP', 'player@nc.example');
select public.coach_answer_play(id, true, title, '') from public.play_suggestions where title = 'Name drive';
select public.coach_change_account_credit(:'QUILLON', 500, 'Thanks');
select public.coach_grant_credits(:'QUILLON', '{practice}', 1, null, 'Thanks');
select public.coach_save_pause(:'QUILLON', :'today'::date + 5, :'today'::date + 12, 'Away');
select public.coach_set_staff_note(:'QUILLON', 'Left handed');
select public.coach_set_skill_note(:'QUILLON', :'skill', 'Getting there');
select public.coach_set_positions(:'QUILLON', true, false, true);
select public.coach_set_new_player(:'QUILLON', true);
select public.coach_set_blocked(:'QUILLON', true, 'Late fees');
select public.coach_set_blocked(:'QUILLON', false, '');
select public.coach_waive_owed(id) from public.signups where user_id = :'QUILLON' and owed_since is not null;
select public.staff_set_referee(:'QUILLON', 'mentor');
select public.coach_log_volunteer(:'QUILLON', :'today', 'Lane lines');
select public.coach_set_new_player_host(:'NEWT', :'QUILLON');

-- ---- Quillon joins the staff and does the same for Pat ----
select public.coach_set_role('player@nc.example', 'admin');
select pg_temp.act_as(:'QUILLON');
update public.practices set lead_user_id = :'QUILLON' where id in (:'NEXT', :'LAST');
select public.coach_set_staff_note(:'PAT', 'Right handed');
select public.coach_set_skill_note(:'PAT', :'skill', 'Getting there');
select public.coach_change_account_credit(:'PAT', 500, 'Thanks');
select public.coach_invite_staff('invited@nc.example', 'coach');
select public.coach_post_team_news('Name news', 'We play Monday.', :'today'::date + 9);
select public.coach_save_play('Name wheel', 'steps',
  '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}')
  as play \gset
select public.coach_save_video_clip('play', :'play', 'Name clip', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
select public.coach_save_compliance(null, 'cpr', :'QUILLON', '', :'today'::date + 30, '');
select public.coach_add_off_stripe(:'today', 'zeffy', 'fundraising', 1200, 'Raffle');
select public.coach_save_tournament('Name Cup 2', :'today'::date + 60, :'today'::date + 61);
select public.coach_save_club_event(null, 'social', 'Name Party', '', now() + interval '9 days',
  now() + interval '220 hours', '', '', true, '[]');
select public.coach_save_discount_code(null, 'NAMECODE2', 10, :'today', null, null, true, null, true, '');
select public.coach_publish_agreement('privacy', 'Privacy', '', 'https://example.org/privacy');
select id as waiver from public.coach_publish_agreement('waiver', 'Waiver', 'The text.', null, '{I agree}') \gset
select public.sign_waiver(:'waiver', '{1}', 'Quillon Zephyrine');
select public.admin_save_practice_cost('Name Pool', 'pool', 9000, 'hour', :'today');
select public.staff_mark_contacted(:'QUILLON', true);
update public.settings set default_title = 'Name Pool';
select public.coach_crisis_cancel_practice(:'CLOSED', 'Pool pump broke', null, true);
select public.staff_mark_pool_called(:'CLOSED');

-- ---- Features in pull requests that may not be merged yet ----
select pg_temp.has('public.voting_lists') as voting_lists, pg_temp.has('public.award_notes') as award_jar,
  pg_temp.has('public.superlative_seasons') as superlatives, pg_temp.has('public.after_practice') as after_practice,
  pg_temp.has('public.hundredth_caps') as hundredth_cap, pg_temp.has('public.comeback_practices') as comeback,
  pg_temp.has('public.member_feedback') as feedback, pg_temp.has('public.board_summary_notes') as board_summary,
  pg_temp.has('public.visitor_letters') as visitor_letters, pg_temp.has('public.calendar_links') as calendar_link,
  pg_temp.has('public.board_members') as board_page, pg_temp.has('public.board_invites') as board_invites,
  pg_temp.has('public.problem_cases') as player_problems \gset
\set letter ''
\if :voting_lists
  select public.coach_save_voting_list('Name meeting', :'today', '');
\endif
\if :award_jar
  select public.add_award_note('Best splash', 'Splash award');
\endif
\if :superlatives
  select public.staff_save_superlatives(:'today'::date + 9, '{Best splash}');
  select public.set_superlatives_running(true);
  select pg_temp.act_as(:'PAT');
  select public.set_superlatives_running(true);
  select pg_temp.act_as(:'QUILLON');
  select public.vote_superlative((select id from public.superlative_awards where title = 'Best splash'), :'PAT');
\endif
\if :after_practice
  select public.save_after_practice(:'NEXT', null, 'Name Cafe', '');
\endif
\if :hundredth_cap
  select public.set_my_hundredth_cap('fuss');
  select public.staff_give_hundredth_cap(:'QUILLON', true);
\endif
\if :comeback
  insert into public.comeback_practices (user_id) values (:'QUILLON');
\endif
\if :feedback
  select public.send_feedback('question', 'Where do I park?', true, '{}');
  select public.feedback_pass();
\endif
\if :player_problems
  select public.ask_for_help('I can''t book', '', '', null, '#practices', '', '', '');
\endif
\if :board_summary
  select public.admin_save_good_thing(date_trunc('month', :'today'::date)::date, 'We won.');
\endif

\if :board_page
  select public.admin_save_board_role(:'QUILLON', 'Treasurer');
  select public.save_photo(:'QUILLON', '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', true);
\endif
\if :board_invites
  select public.admin_save_board_invite(null, 'Waiting', 'Person', 'waiting@x.example', 'Chair', null, false);
\endif
\if :calendar_link
  select public.make_my_calendar_link(false);
\endif
\if :visitor_letters
  -- The form fills in the staff member's own name.
  select public.staff_write_visitor_letter(:'NEXT', 'Quillon Zephyrine', '') as letter \gset
\endif

-- ---- The two places to look ----
-- Every column of every table that holds any of these words.
create function pg_temp.columns_with(p_words text) returns setof text language plpgsql as $$
declare c record; hit boolean;
begin
  for c in select a.attrelid::regclass::text as tab, n.nspname || '.' || t.relname as shown, a.attname
      from pg_attribute a join pg_class t on t.oid = a.attrelid join pg_namespace n on n.oid = t.relnamespace
      where t.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
        and n.nspname not in ('pg_catalog', 'information_schema', 'testkit') and n.nspname not like 'pg\_%'
      order by 2, 3 loop
    execute format('select exists (select 1 from %s where %I::text ~* $1)', c.tab, c.attname) into hit using p_words;
    if hit then return next c.shown || '.' || c.attname; end if;
  end loop;
end $$;

-- Everything the app can read: each view, and each function a signed-in person can call that only reads.
create temp table arg_values (arg text primary key, vals text[] not null);
insert into arg_values values ('p_user', array[:'QUILLON']), ('p_player', array[:'QUILLON']),
  ('p_users', array[format('{%s}', :'QUILLON')]),
  ('p_practice', array[:'NEXT', :'LAST', :'TEAMUP', :'CLOSED']),
  ('p_practices', array[format('{%s,%s,%s,%s}', :'NEXT', :'LAST', :'TEAMUP', :'CLOSED')]),
  ('p_tournament', array[:'cup']), ('p_customer', array[:'customer']), ('p_run', array[:'usawp_run', :'teamup_run']),
  ('p_signup', array[:'last_signup']), ('p_payment', array[:'PAID', :'PACK']), ('p_play', array[:'play']),
  ('p_id', array[nullif(:'letter', '')]),
  ('p_credit', array[(select id from public.credits where user_id = :'QUILLON' limit 1)::text]),
  ('p_query', array['quillon', 'marisol', 'player@nc']), ('p_role', array['field']),
  ('p_typed', array['ada']), ('p_first', array['Ada']), ('p_last', array['Lovelace']),
  ('p_year', array[extract(year from :'today'::date)::text]), ('p_kind', array['pack']),
  ('p_ref', array[:'PACK']), ('p_before', array[null]), ('p_limit', array['200']),
  ('p_sensitive', array['false', 'true']), ('p_days', array['60']),
  ('p_weeks', array['8']), ('p_until', array[(:'today'::date + 60)::text]), ('p_as_of', array[:'today']),
  ('p_from', array[(:'today'::date - 30)::text]), ('p_start', array[(:'today'::date - 30)::text]),
  ('p_to', array[:'today']), ('p_end', array[:'today']),
  ('p_month', array[date_trunc('month', :'today'::date)::date::text]);
create temp table reads (phase text, viewer text, what text, said text, problem text);
create function pg_temp.read_all(p_phase text, p_viewer text, p_user uuid) returns void language plpgsql as $$
declare
  f record; missing text; n integer; i integer; call text; said text;
  -- Functions that only read but aren't marked so in the database.
  also constant text[] := '{admin_board_summary,coach_usawp_preview,coach_usawp_last,coach_usawp_answers}';
begin
  perform pg_temp.act_as(p_user);
  for f in
    select c.oid::regclass::text as call, true as is_view, n.nspname || '.' || c.relname as what,
        '{}'::text[] as args, '{}'::text[] as types
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('v', 'm') and n.nspname in ('public', 'teamup', 'usawp', 'practice_scheduling')
    union all
    select p.oid::regproc::text, false, n.nspname || '.' || p.proname, coalesce(p.proargnames[1:p.pronargs], '{}'),
        array(select format_type(t, null) from unnest(p.proargtypes::oid[]) with ordinality x(t, o) order by o)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'teamup', 'usawp', 'practice_scheduling') and p.prokind = 'f'
        and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')
        and has_schema_privilege('authenticated', n.oid, 'usage')
        and (p.provolatile <> 'v' or p.proname = any (also))
  loop
    select string_agg(a, ', ') into missing from unnest(f.args) a where a not in (select arg from arg_values);
    if missing is not null then
      raise exception 'FAIL  no value for %, which % takes. Add one to arg_values in this file.', missing, f.what;
    end if;
    select coalesce(max(cardinality(v.vals)), 1) into n from arg_values v where v.arg = any (f.args);
    for i in 1..n loop
      select f.call || case when f.is_view then '' else '('
          || coalesce(string_agg(format('%L::%s', v.vals[(i - 1) % cardinality(v.vals) + 1], x.t), ', '
              order by x.o), '')
          || ')' end into call
        from unnest(f.args, f.types) with ordinality x(a, t, o) join arg_values v on v.arg = x.a;
      begin
        execute 'set local role authenticated';
        execute format('select coalesce(jsonb_agg(to_jsonb(r)), ''[]'')::text from %s r', call) into said;
        execute 'reset role';
        insert into reads values (p_phase, p_viewer, f.what, said, null);
      exception when others then
        execute 'reset role';
        insert into reads values (p_phase, p_viewer, f.what, null, sqlerrm);
      end;
    end loop;
  end loop;
end $$;

-- ---- The check itself ----
do $$
declare t record; found text[]; at_all boolean;
begin
  for t in select distinct f.conrelid::regclass::text as tab, n.nspname || '.' || c.relname as shown
      from pg_constraint f join pg_class c on c.oid = f.conrelid join pg_namespace n on n.oid = c.relnamespace
      where f.contype = 'f' and f.confrelid = 'public.profiles'::regclass order by 2 loop
    continue when t.shown in (select what from no_names);
    execute format('select exists (select 1 from %s r where to_jsonb(r)::text like $1)', t.tab) into at_all
      using '%fa000000-0000-0000-0000-000000000001%';
    if not at_all then found := found || t.shown; end if;
  end loop;
  if found is not null then
    raise exception 'FAIL  % has nothing about the test player. See the top of tests/name_change_test.sql.', found;
  end if;
  select array_agg(k.what) into found from keeps_old_name k
    where k.what not in (select pg_temp.columns_with('quillon|zephyrine'));
  if found is not null then
    raise exception 'FAIL  % never had the old name, so it needn''t be in keeps_old_name.', found;
  end if;
  raise notice 'PASS  new name: the test player has used every feature that saves something about a player';
end $$;

select pg_temp.read_all('before', 'an admin', :'ADA'), pg_temp.read_all('before', 'the player', :'QUILLON'),
  pg_temp.read_all('before', 'a teammate', :'PAT');
-- As the Account page does it.
select pg_temp.act_as(:'QUILLON');
set local role authenticated;
update public.profiles set first_name = 'Marisol', last_name = 'Brightwater' where id = :'QUILLON';
reset role;
select pg_temp.read_all('after', 'an admin', :'ADA'), pg_temp.read_all('after', 'the player', :'QUILLON'),
  pg_temp.read_all('after', 'a teammate', :'PAT');

do $$
declare found text;
begin
  select string_agg(w, ', ') into found from pg_temp.columns_with('quillon|zephyrine') w
    where w not in (select what from keeps_old_name);
  if found is not null then raise exception 'FAIL  after a name change, % still has the old name.', found; end if;
  raise notice 'PASS  new name: no saved copy of the old one is left, except those kept on purpose';

  select string_agg(distinct r.what || ' (' || r.problem || ')', ', ') into found from reads r
    where not exists (select 1 from reads ok where ok.what = r.what and ok.said is not null);
  if found is not null then
    raise exception 'FAIL  nobody in this test could read %. Give it what it needs in the steps above.', found;
  end if;

  select string_agg(distinct r.what || ' for ' || r.viewer, ', ') into found
    from reads r left join shows_old_name k on k.what = r.what
    where r.phase = 'after' and (k.what is null or k.parts is not null)
      and case when k.parts is null then r.said else ((r.said::jsonb -> 0) - k.parts)::text end
        ~* 'quillon|zephyrine';
  if found is not null then raise exception 'FAIL  after a name change, the old name still shows in %.', found; end if;

  select string_agg(distinct b.what || ' for ' || b.viewer, ', ') into found from reads b
    where b.phase = 'before' and b.said ~* 'quillon|zephyrine' and b.what not in (select what from shows_old_name)
      and not exists (select 1 from reads a where a.phase = 'after' and a.what = b.what and a.viewer = b.viewer
        and a.said ~* 'marisol|brightwater');
  if found is not null then raise exception 'FAIL  after a name change, the new name is missing from %.', found; end if;
  raise notice 'PASS  new name: % views and functions that gave the old one now give the new one',
    (select count(distinct what) from reads where phase = 'before' and said ~* 'quillon|zephyrine'
       and what not in (select what from shows_old_name));
end $$;
rollback;
\o
\echo NAME CHANGE TEST PASSED
