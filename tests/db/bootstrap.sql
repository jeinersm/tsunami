\i tests/auth_stub.sql
\i supabase/migrations/001_schema.sql
\i supabase/migrations/002_payment_fixes.sql
\i supabase/migrations/003_admin.sql
\i supabase/migrations/004_refund_left.sql
\i supabase/migrations/005_teamup_rules.sql
\i supabase/migrations/006_teamup_import.sql
\i supabase/migrations/007_memberships.sql
\i supabase/migrations/008_failed_renewals.sql
\i supabase/migrations/009_discount_codes.sql
\i supabase/migrations/010_coach_add.sql
\i supabase/migrations/011_concurrency.sql
\i supabase/migrations/012_hardening.sql
\i supabase/migrations/013_activity_log.sql
\i supabase/migrations/014_money_check.sql
\i supabase/migrations/015_my_data.sql
\i supabase/migrations/016_reports.sql
\i supabase/migrations/017_security.sql
\i supabase/migrations/018_acceptance_security.sql
\i supabase/migrations/019_capacity_fixes.sql
\i supabase/migrations/020_history.sql
\i supabase/migrations/021_teamup_person_history.sql
\i supabase/migrations/022_owed_block.sql
\i supabase/migrations/023_admin_role.sql
\i supabase/migrations/024_staff_levels.sql
\i supabase/migrations/025_held_spot_lock.sql
\i supabase/migrations/026_checkin_teams.sql
\i supabase/migrations/027_owed_held_spot.sql
\i supabase/migrations/028_member_lock.sql
\i supabase/migrations/029_public_schedule.sql
\i supabase/migrations/030_teamup_merge.sql
\i supabase/migrations/031_teamup_new_exports.sql
\i supabase/migrations/032_teamup_bad_emails.sql
\i supabase/migrations/033_teamup_counts.sql
\i supabase/migrations/034_attendance_sessions.sql
\i supabase/migrations/035_no_marketing_question.sql
\i supabase/migrations/036_teamup_names.sql
\i supabase/migrations/037_olympic_club_name.sql
\i supabase/migrations/038_teamup_people_speed.sql
\i supabase/migrations/20261218022106_practice_scheduling.sql
\i supabase/migrations/20261218022245_reconcile_teamup_scheduling_payments.sql
\i supabase/migrations/20261218022434_staff_invites.sql
\i supabase/migrations/20261218023554_pack_needs_bootcamp.sql
\i supabase/migrations/20261219011511_practice_limits.sql
\i supabase/migrations/20261219011538_refunds_owed.sql
\i supabase/migrations/20261219021304_recurring_checkout_and_pack_refunds.sql
\i supabase/migrations/20261219024344_late_refund_failures.sql
\i supabase/migrations/20261219170817_serialize_refund_recording.sql
\i supabase/migrations/20261219182000_teamup_staged_import.sql
\i supabase/migrations/20261219183000_checkout_status.sql
\i supabase/migrations/20261219184000_browser_authority.sql
\i supabase/migrations/20261219185000_coach_charge_attempts.sql
\i supabase/migrations/20261219190000_teamup_import_review_fixes.sql
\i supabase/migrations/20261219191000_checkout_refund_integrity.sql
\i supabase/migrations/20261219223518_mark_failure_first_signup_refunds.sql
\i supabase/migrations/20261219223959_practice_card_summaries.sql
\i supabase/migrations/20261219230157_scope_walk_in_player_lookup.sql
\i supabase/migrations/20261219233500_coach_charge_refund_status.sql
\i supabase/migrations/20261219234300_guard_checkout_credit.sql
\i supabase/migrations/20261219235400_reconcile_expired_pack_checkouts.sql
\i supabase/migrations/20261220033342_staff_pack_checkout_recovery.sql
\i supabase/migrations/20261220060149_resolve_checkout_review_followups.sql
\i supabase/migrations/20261220205045_grant_practice_availability_count.sql
\i supabase/migrations/20261221003400_pack_refund_rounding.sql
\i supabase/migrations/20261221033000_pending_cancellation_refunds.sql
\i supabase/migrations/20261221070000_late_payment_for_cancelled_booking.sql
\i supabase/migrations/20261221071000_claim_respects_waitlist.sql
\i supabase/migrations/20261221090000_credit_on_covered_holds_and_discounts.sql
\i supabase/migrations/20261221095000_usaw_warning_no_trial.sql
\i supabase/migrations/20261221120000_usawp_import.sql
\i supabase/migrations/20261221130000_clear_test_mode_data.sql
\i supabase/migrations/20261222030000_annual_bank_failure_notice.sql
\i supabase/migrations/20261222040000_send_email_outbox.sql
\i supabase/migrations/20261222050000_usawp_two_memberships.sql
\i supabase/migrations/20261222060000_renewal_handoff.sql
\i supabase/migrations/20261222070000_bookings_pause.sql
\i supabase/migrations/20261222080000_usawp_agreement_trial_choice.sql
\i supabase/migrations/20261222090000_fk_indexes_credit_policy.sql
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
\i supabase/migrations/20261227070000_close_account_wipe_allergies.sql
\i supabase/migrations/20261227100000_legal_usawp_name.sql
\i supabase/migrations/20261227110000_pool_closure_crisis.sql
\i supabase/migrations/20261227130000_treasurer_reports.sql
\i supabase/migrations/20261227140000_social_only_status.sql
\i supabase/migrations/20261228000000_coach_reviewed_skill_progression.sql
\i supabase/migrations/20261228090000_feature_switches.sql
\i supabase/migrations/20261228120000_tournament_rosters.sql
\i supabase/migrations/20261228150000_tournament_payments.sql
\i supabase/migrations/20261228180000_tournament_caps.sql
\i supabase/migrations/20261228190000_consolidate_booking_functions.sql
\i supabase/migrations/20261228200000_declarative_invariants.sql
\i supabase/migrations/20261229020000_club_records.sql
\i supabase/migrations/20261229060000_player_positions.sql
\i supabase/migrations/20261229100000_safety_and_money.sql
\i supabase/migrations/20261229110000_validate_video_clip_urls.sql
\i supabase/migrations/20261229120000_practice_leads_and_radar.sql
\i supabase/migrations/20261229140000_practice_plans.sql
\i supabase/migrations/20261229150000_club_events_and_volunteers.sql
\i supabase/migrations/20261229160000_player_lifecycle.sql
\i supabase/migrations/20261229170000_late_payment_notices.sql
\i supabase/migrations/20261229180000_audit_concurrency_accounting_and_roles.sql
\i supabase/migrations/20261229190000_audit_pass3_to_6_fixes.sql
\i supabase/migrations/20261229200000_us_english_copy_sweep.sql
\i supabase/migrations/20261229210000_roster_privacy.sql
\i supabase/migrations/20261229220000_new_account_booking.sql
\i supabase/migrations/20261229230000_suspensions.sql
\i supabase/migrations/20261229235000_block_reason_for_coaches.sql
\i supabase/migrations/20261230005442_tournament_individual_entry.sql
\i supabase/migrations/20261230020500_first_practice.sql
\i supabase/migrations/20261230030000_tournament_team_cost.sql
\i supabase/migrations/20261231100000_practice_types.sql
\i supabase/migrations/20261231110000_practice_reminders.sql
\i supabase/migrations/20261231120000_faster_waitlist.sql
\i supabase/migrations/20261231130000_drag_names.sql
\i supabase/migrations/20261231131000_lifetime_milestones.sql
\i supabase/migrations/20270101010000_tournament_payment_hold_release.sql
\i supabase/migrations/20270101040000_pool_closure_checklist.sql
\i supabase/migrations/20270101050000_checkin_first_practice.sql
\i supabase/migrations/20270101060000_health_notes_practice_window.sql
\i supabase/migrations/20270102010000_access_log.sql
\i supabase/migrations/20270102020000_steady_money_reports.sql
\i supabase/migrations/20270102030000_practice_costs.sql
\i supabase/migrations/20270103010000_new_player_waitlist.sql
\i supabase/migrations/20270103020000_checkin_radar_year.sql
\i supabase/migrations/20270104010000_cohort_days.sql
\i supabase/migrations/20270104020000_free_practice_back.sql
\i supabase/migrations/20270104030000_voting_lists.sql
\i supabase/migrations/20270104040000_credit_and_owed_spots.sql
\i supabase/migrations/20270104050000_bug_hunt_fixes.sql
\i supabase/migrations/20270105010000_pronouns_on_rosters.sql
\i supabase/migrations/20270105012000_member_feedback.sql
\i supabase/migrations/20270105014000_season_superlatives.sql
\i supabase/migrations/20270105016000_award_jar.sql
\i supabase/migrations/20270105017000_second_bug_hunt_fixes.sql
\i supabase/migrations/20270105018000_third_bug_hunt_fixes.sql
\i supabase/migrations/20270105019000_award_jar_history.sql
\i supabase/migrations/20270105110000_board_summary.sql
\i supabase/migrations/20270105120000_paypal_outside_stripe.sql
\i supabase/migrations/20270105130000_log_voting_list_downloads.sql
\i supabase/migrations/20270105210000_reusable_plans.sql
\i supabase/migrations/20270105220000_real_practice_times.sql
\i supabase/migrations/20270105230000_season_plan.sql
\i supabase/migrations/20270106011000_neighbor_note.sql
\i supabase/migrations/20270106012000_hundredth_practice_cap.sql
\i supabase/migrations/20270106013000_after_practice.sql
\i supabase/migrations/20270106014000_team_chat_link.sql
\i supabase/migrations/20270106015000_shared_practices.sql
\i supabase/migrations/20270106021000_tournament_first_games.sql
\i supabase/migrations/20270106022000_new_name.sql
\i supabase/migrations/20270106023000_emergency_contact_note.sql
\i supabase/migrations/20270106024000_fifth_bug_hunt_fixes.sql
\i supabase/migrations/20270106030000_remove_hundredth_cap.sql
\i supabase/migrations/20270106031000_hundred_poster.sql
\i supabase/migrations/20270106170000_meeting_sign_in.sql
\i supabase/migrations/20270106180000_calendar_link.sql
\i supabase/migrations/20270106200000_first_practice_message.sql
\i supabase/migrations/20270106210000_check_in_answers.sql
\i supabase/migrations/20270106220000_visitor_letters.sql
\i supabase/migrations/20270106230000_first_spot.sql
\i supabase/migrations/20270106231000_injured_socials.sql
\i supabase/migrations/20270106232000_host_question.sql
\i supabase/migrations/20270106233000_visitor_thanks.sql
\i supabase/migrations/20270106234000_coach_reads.sql
\i supabase/migrations/20270106235000_wtnb_game.sql
\i supabase/migrations/20270106236000_club_news.sql
\i supabase/migrations/20270107000000_missing_foreign_key_indexes.sql
\i supabase/migrations/20270107010000_payment_agreement.sql
\i supabase/migrations/20270107020000_say_board_and_pdc.sql
\i supabase/migrations/20270107030000_meet_the_board.sql
\i supabase/migrations/20270107040000_past_practice_plans.sql
\i supabase/migrations/20270107050000_player_pictures.sql
\i supabase/migrations/20270107055000_board_invites.sql
\i supabase/migrations/20270107060000_past_team_news.sql
\i supabase/migrations/20270107070000_forgiving_name_search.sql
\i supabase/migrations/20270107080000_check_in_retention.sql
\i supabase/migrations/20270107090000_seventh_bug_hunt_fixes.sql
\i supabase/migrations/20270107100000_blessings_and_birthday_hats.sql

-- The sections before "005" test the rules as they were: pin those settings (005 restores James's Dec 12 values).
update public.settings set opens_hours = 72, cancel_hours = 24, full_refund_hours = 24, late_refund_pct = 50,
  promo_hold_minutes = 120, auto_promote_hours = 0, quiet_start = null, quiet_end = null;
-- Newer choices that start another way: names on rosters are shown to everyone signed in until roster_privacy.sql, and
-- player tiers are on until legal_name_and_feature_settings.sql. Each puts back what a new club starts with.
select set_config('tsunami.feature_switch', 'on', false);   -- what coach_set_features() does to write the switches
update public.settings set roster_names = 'signed_in', features = '{"tiers": true}';

-- Test players get a complete, confirmed profile when they sign up, so every section can sign them up (005 checks
-- what happens when fields are missing). Tests only: real players fill in and confirm their own details.
\ir complete_profile.sql
create function pg_temp.chk(label text, ok boolean) returns void language plpgsql as $$
begin if ok then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;
create function pg_temp.fails(label text, stmt text, want text default '',
  role_name text default 'authenticated') returns void language plpgsql as $$
begin
  execute 'set local role ' || role_name;
  begin execute stmt; execute 'reset role'; raise exception 'FAIL  % (no error)', label;
  exception when others then
    execute 'reset role';
    if sqlerrm like 'FAIL%' then raise; end if;
    if want <> '' and sqlerrm not ilike '%' || want || '%' then raise exception 'FAIL  % (wrong error: %)', label,
      sqlerrm; end if;
    raise notice 'PASS  % [%]', label, left(sqlerrm, 70);
  end;
end $$;
-- Act as a signed-in user. aal2 = signed in with two-step verification, which coaches need (017); aal1 = password only.
create function pg_temp.as_user(u text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u, ''), false);
  perform set_config('request.jwt.claims', case when u is null or u = '' then '' else jsonb_build_object('sub', u,
    'aal', aal)::text end, false);
end $$;

-- 017 closes new functions by default, these test helpers included; checks below call them as a player.
grant execute on function pg_temp.chk(text, boolean), pg_temp.fails(text, text, text, text), pg_temp.as_user(text,
  text) to public;

insert into auth.users (id, email, raw_user_meta_data) values
 ('a0000000-0000-0000-0000-00000000000a', 'alice@x.com', '{"full_name":"Alice Anders"}'),
 ('b0000000-0000-0000-0000-00000000000b', 'bob@x.com',   '{"full_name":"Bob Brown"}'),
 ('c0000000-0000-0000-0000-00000000000c', 'carol@x.com', '{"full_name":"Carol Chu"}'),
 ('d0000000-0000-0000-0000-00000000000d', 'dave@x.com',  '{"full_name":"Dave Diaz"}'),
 ('e0000000-0000-0000-0000-00000000000e', 'erin@x.com',  '{"full_name":"Erin Estes"}');
update public.profiles set new_player = false;   -- they have played, so a first spot's short form isn't for them
update public.profiles set role = 'admin' where email = 'dave@x.com';   -- full powers (024: admin)
update public.settings set drop_in_cents = 1500;
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values ('11111111-1111-1111-1111-111111111111', 'Monthly', 6000, 'month', 1, 2);   -- allowance 2 so the test is short

-- P1: tomorrow, field 2, goalie 1, free cancel until 12h from now
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 ('10000000-0000-0000-0000-000000000001', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 2, 1,
   now() - interval '1 hour', now() + interval '12 hours');
-- Single-cap practice for late payment and capacity regression checks.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 ('40000000-0000-0000-0000-000000000001', 'Capacity test', now() + interval '2 days',
   now() + interval '2 days 2 hours', 1, 1, now() - interval '1 hour', now() + interval '1 day');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 ('50000000-0000-0000-0000-000000000001', 'Coach payment test', now() + interval '3 days',
   now() + interval '3 days 2 hours', 1, 1, now() - interval '1 hour', now() + interval '2 days');
-- Three practices in one future Pacific month for the membership allowance
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('20000000-0000-0000-0000-000000000001', 'MLK Pool', timestamptz '2099-06-10 18:45-07',
   timestamptz '2099-06-10 20:30-07', now() - interval '1 hour', timestamptz '2099-06-09 18:45-07'),
 ('20000000-0000-0000-0000-000000000002', 'MLK Pool', timestamptz '2099-06-12 18:45-07',
   timestamptz '2099-06-12 20:30-07', now() - interval '1 hour', timestamptz '2099-06-11 18:45-07'),
 ('20000000-0000-0000-0000-000000000003', 'MLK Pool', timestamptz '2099-06-14 18:45-07',
   timestamptz '2099-06-14 20:30-07', now() - interval '1 hour', timestamptz '2099-06-13 18:45-07'),
 ('20000000-0000-0000-0000-000000000004', 'MLK Pool', timestamptz '2099-06-16 18:45-07',
   timestamptz '2099-06-16 20:30-07', now() - interval '1 hour', timestamptz '2099-06-15 18:45-07');
-- Late-cancel practice: cancel window already closed
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('30000000-0000-0000-0000-000000000001', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours',
   now() - interval '1 day', now() - interval '14 hours');

\set P1 10000000-0000-0000-0000-000000000001
