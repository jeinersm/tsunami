-- Local database regression suite with a stub of Supabase auth.
-- Usage (from the repo root): createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   (see README,
-- "Testing")
-- Run these areas in order: later ones use what earlier ones leave behind. bootstrap.sql loads every migration first,
-- so each check is about the rules as they are now.

\ir db/bootstrap.sql
\ir db/signups_and_capacity.sql
\ir db/initial_payments_and_refunds.sql
\ir db/admin_settings_and_tiers.sql
\ir db/registration_rules.sql
\ir db/teamup_import.sql
\ir db/memberships_and_discount_codes.sql
\ir db/walk_ins_and_staff_activity.sql
\ir db/account_data_and_reports.sql
\ir db/permissions_and_capacity_fixes.sql
\ir db/player_history_and_owed_bookings.sql
\ir db/staff_levels_and_check_in.sql
\ir db/membership_locks.sql
\ir db/teamup_merges_and_attendance.sql
\ir db/medical_notes_and_late_booking.sql
\ir db/account_credit_and_membership_pauses.sql
\ir db/bootcamp_packs_and_renewal_reports.sql
\ir db/push_and_account_closure.sql
\ir db/practice_scheduling_and_staff_invites.sql
\ir db/checkout_and_refund_recovery.sql
\ir db/booking_and_waitlist_regressions.sql
\ir db/usa_water_polo_import.sql
\ir db/stripe_switch_and_email.sql
\ir db/usa_water_polo_membership_choices.sql
\ir db/teamup_cutover.sql
\ir db/agreement_choices_and_index_checks.sql
\ir db/privacy_alerts_and_season.sql
\ir db/plays_skills_and_media.sql
\ir db/later_migrations_and_account_closure.sql
\ir db/staff_skill_reviews_and_refund_reservations.sql
\ir db/team_news_and_tournaments.sql
\ir db/deployment_and_playing_status.sql
\ir db/treasurer_and_pool_closure.sql
\ir db/legal_name_and_feature_settings.sql
\ir db/booking_entry_points_and_transitions.sql
\ir db/club_records_and_practice_plans.sql
\ir db/club_events_and_player_lifecycle.sql
\ir db/late_payment_notices.sql
\ir db/roster_privacy.sql
\ir db/new_account_booking.sql
\ir db/suspensions.sql

-- ---- The reason for a block is for coaches (20261229235000) ----
begin;
\set BR_P 'f8000000-0000-0000-0000-000000000001'
\set BR_ADMIN 'f8000000-0000-0000-0000-000000000002'
insert into auth.users (id, email, raw_user_meta_data) values (:'BR_P', 'remy@x.com', '{"full_name":"Remy Reason"}'),
  (:'BR_ADMIN', 'ada@x.com', '{"full_name":"Ada Admin"}');
update public.profiles set role = 'admin' where id = :'BR_ADMIN';
update public.profiles set usaw_choice = '[
  {"number": "970001", "expires": "2099-06-30", "status": "Active", "birthday": "1990-01-01"},
  {"number": "970002", "expires": "2099-08-31", "status": "Active", "birthday": "1990-01-01"}]' where id = :'BR_P';
set role authenticated;
select pg_temp.as_user(:'BR_ADMIN');
select public.coach_set_blocked(:'BR_P', true, 'Private words');
select pg_temp.chk('block reason: the coach still sees it on the Members page',
  (select tier_note = 'Private words' from public.coach_members() where id = :'BR_P'));
select pg_temp.as_user(:'BR_P');
select pg_temp.fails('block reason: a player cannot read it from their profile',
  'select tier_note from public.profiles where id = auth.uid()', 'permission denied');
select pg_temp.chk('block reason: it is not in the profile the app loads, and the rest of it is',
  (select p.tier_note = '' and p.id = :'BR_P' and p.tier_id is not null and p.email = 'remy@x.com'
     and p.birthday = date '1990-01-01' from public.my_profile() p));
select pg_temp.chk('block reason: it is not in what they download',
  public.my_data()::text not like '%Private words%' and not public.my_data() -> 'profile' ? 'tier_note'
  and public.my_data() #>> '{profile,tier}' is not null);
select pg_temp.chk('block reason: it does not come back when they confirm their details',
  (select p.tier_note = '' and p.city = 'Oakland' from public.confirm_my_profile('{"city": "Oakland"}') p));
select pg_temp.chk('block reason: it does not come back when they choose a USA Water Polo membership',
  (select p.tier_note = '' and p.usaw_number = '970002' from public.choose_usawp_membership('970002') p));
reset role;
select pg_temp.chk('block reason: it is still saved', (select tier_note = 'Private words' and city = 'Oakland'
  from public.profiles where id = :'BR_P'));
select pg_temp.chk('rule: only three functions players can call return a whole profile, and each leaves the reason out',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.prorettype = 'public.profiles'::regtype and has_function_privilege('authenticated', p.oid, 'execute'))
  = array['choose_usawp_membership', 'confirm_my_profile', 'my_profile']);
select pg_temp.as_user(null);
rollback;

\ir db/tournament_individual_entry.sql

-- ---- my_season() says when someone has just been to their first practice (20261230020500) ----
\ir db/first_practice.sql

\ir db/tournament_team_cost.sql

\ir db/practice_types_reminders_and_waitlist.sql

-- ---- Drag names, on rosters in the week of Splish (20261231130000) ----
\ir db/drag_names.sql

-- ---- my_season() says when someone reaches a lifetime milestone (20261231131000) ----
\ir db/lifetime_milestones.sql

\ir db/tournament_payment_hold_release.sql
\ir db/pool_closure_checklist.sql

-- ---- Staff check-in marks first-timers (20270101050000) ----
\ir db/checkin_first_practice.sql

-- ---- Health notes only around practice time (20270101060000) ----
\ir db/health_notes_window.sql

\ir db/access_log.sql
\ir db/steady_money_reports.sql
\ir db/practice_costs.sql

\ir db/new_player_waitlist.sql

\ir db/checkin_radar_year.sql

\ir db/cohort_days.sql

\ir db/free_practice_back.sql

-- ---- Voting rules as settings, and saved voting lists (20270104030000) ----
\ir db/voting_lists.sql

-- ---- Account credit on spots staff settle, and spots still owed for (20270104040000) ----
\ir db/credit_and_owed_spots.sql

-- ---- Fixes from the bug hunt of December 30, 2026 (20270104050000) ----
\ir db/bug_hunt_fixes.sql

-- ---- Pronouns on practice rosters, by choice (20270105010000) ----
\ir db/pronouns_on_rosters.sql

\ir db/member_feedback.sql

\ir db/season_superlatives.sql

\ir db/award_jar.sql

-- ---- Fixes from the second bug hunt (20270105017000) ----
\ir db/second_bug_hunt.sql

-- ---- Fixes from the third bug hunt (20270105018000) ----
\ir db/third_bug_hunt.sql

\ir db/award_jar_history.sql

\ir db/board_summary.sql

\ir db/paypal_outside_stripe.sql

\ir db/voting_list_downloads.sql

\ir db/reusable_plans.sql

\ir db/real_practice_times.sql

\ir db/season_plan.sql

-- ---- A good-neighbor note on a practice (20270106011000) ----
\ir db/neighbor_note.sql


\ir db/after_practice.sql

\ir db/team_chat_link.sql

\ir db/shared_practices.sql

\ir db/tournament_first_games.sql

-- ---- New-name day (20270106022000) ----
\ir db/new_name.sql

\ir db/emergency_note.sql

\ir db/fifth_bug_hunt.sql

\ir db/remove_hundredth_cap.sql

\ir db/hundred_poster.sql

-- ---- The sign-in sheet for a meeting (20270106170000) ----
\ir db/meeting_sign_in.sql

\ir db/calendar_link.sql

-- ---- New and returning players (20270106200000 to 20270106220000) ----
\ir db/first_practice_message.sql

\ir db/check_in_answers.sql

\ir db/visitor_letters.sql

-- ---- First spots, hosts and thank-yous (20270106230000 to 20270106233000) ----
\ir db/first_spot.sql

\ir db/socials_answer.sql

\ir db/host_question.sql

\ir db/visitor_thanks.sql

-- ---- Read by a coach, and the month's focus for at-home exercises (20270106234000) ----
\ir db/coach_reads.sql

-- ---- Early interest and the WTNB game (20270106235000) ----
\ir db/wtnb_game.sql

-- ---- News players ask for (20270106236000) ----
\ir db/club_news.sql

-- ---- The payment agreement (20270107010000) ----
\ir db/payment_agreement.sql

-- ---- Meet the board (20270107030000) ----
\ir db/meet_the_board.sql
\ir db/player_pictures.sql
\ir db/board_invites.sql

-- ---- Past practice plans (20270107040000) ----
\ir db/past_practice_plans.sql

-- ---- Past team news (20270107060000) ----
\ir db/past_team_news.sql

-- ---- Searches for a player that forgive a typo (20270107070000) ----
\ir db/forgiving_name_search.sql
-- ---- Who can read memberships, account credit and emails ----
\ir db/private_money_and_email.sql

-- ---- Fixes from the seventh bug hunt (20270107090000) ----
\ir db/seventh_bug_hunt.sql

-- ---- Fixes from the ninth bug hunt (20270107095000) ----
\ir db/ninth_bug_hunt.sql

-- ---- Blessings for a newcomer, and birthday hats (20270107100000) ----
\ir db/first_practice_blessings.sql
\ir db/birthday_hats.sql

-- ---- The team builder (20270107110000) ----
\ir db/team_builder.sql

-- ---- Limits and conditions that no other test would notice losing (issue 326) ----
\ir db/limits_and_conditions.sql

-- ---- Who came, confirmed after practice (20270107120000) ----
\ir db/confirm_attendance.sql

-- ---- Goalie calls, going easy, walking in together, and after practice before you book (20270107130000) ----
\ir db/looking_after_each_other.sql

-- ---- Problems players run into (20270107150000) ----
\ir db/player_problems.sql
\ir db/cases_for_claude.sql

-- ---- Suggesting a play, and teaching one thing (20270107160000) ----
\ir db/player_help.sql

-- ---- Names on bookings carried over from TeamUp (20270107180000) ----
\ir db/teamup_booking_names.sql

-- ---- The waiver (20270107190000) ----
\ir db/waiver.sql

-- ---- Watch one thing for me, and the weekly challenge (20270107210000) ----
\ir db/level_up.sql

-- ---- Past teams in Practice history (20270107230000) ----
\ir db/past_teams.sql

-- ---- Disputes, and other fixes from the Stripe test (20270107250000) ----
\ir db/disputes_and_payment_fixes.sql

-- ---- Practice signups in TeamUp (20270107260000) ----
\ir db/teamup_signups.sql
-- ---- The copy from TeamUp (20270107270000) ----
\ir db/teamup_copy.sql
\ir db/teamup_check_in.sql
-- ---- Fixes to the copy from TeamUp (20270107380000) ----
\ir db/teamup_copy_fixes.sql
\ir db/teamup_copy_review.sql
\ir db/teamup_copy_rare.sql

-- ---- Held spots that became free, or stopped being free (20270107265000) ----
\ir db/held_spots.sql
\ir db/teamup_behind.sql

-- ---- Behind sign-in (20270107290000) ----
\ir db/behind_sign_in.sql
-- ---- The swim to San Diego Pride (20270107325000) ----
\ir db/san_diego.sql

\echo ALL DB TESTS PASSED
