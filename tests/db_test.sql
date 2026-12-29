-- Local database regression suite with a stub of Supabase auth.
-- Usage (from the repo root): createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   (see README,
-- "Testing")
-- Run these areas in order. Some check a historical schema before a later migration replaces it.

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
\ir db/membership_locks_and_public_schedule.sql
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

\echo ALL DB TESTS PASSED
