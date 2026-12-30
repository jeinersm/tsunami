\i supabase/migrations/20261227070000_close_account_wipe_allergies.sql
\i supabase/migrations/20261227100000_legal_usawp_name.sql
\i supabase/migrations/20261227110000_pool_closure_crisis.sql
\i supabase/migrations/20261227130000_treasurer_reports.sql
\i supabase/migrations/20261227140000_social_only_status.sql
-- Hotfix: close_account() wipes allergies, cap_numbers, season flags, and push queues, and fails if a new
-- non-structural column is added to public.profiles without being handled in close_account().
begin;
\set CA_P 92aa0000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'CA_P', 'Close', 'Test', date '1990-01-01');
update public.profiles
  set allergies = 'Peanuts',
      medical_notes = 'Asthma',
      cap_numbers = array['7', '12'],
      cap_numbers_added = '{"7":"2026-12-01","12":"2026-12-01"}'::jsonb,
      season_notes_off = true,
      season_match_on = true
  where id = :'CA_P';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CA_P', 'https://push.example.test/close-account', 'k', 'a');
insert into public.push_outbox (user_id, kind, title, body)
  values (:'CA_P', 'test', 'Hello', 'World');

select public.close_account(:'CA_P');

select pg_temp.chk('close_account: allergies, cap_numbers, season flags, and push queues are wiped',
  (select allergies is null and medical_notes is null and cap_numbers is null and cap_numbers_added is null
          and not season_notes_off and not season_match_on
     from public.profiles where id = :'CA_P')
  and not exists (select 1 from public.push_subscriptions where user_id = :'CA_P')
  and not exists (select 1 from public.push_outbox where user_id = :'CA_P'));

-- Guard against future profile columns silently leaking PII after account closure.
select pg_temp.chk('close_account: every non-structural profiles column is explicitly handled',
  not exists (
    select 1
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'profiles'
      and c.column_name not in ('id', 'role', 'created_at', 'closed_at', 'stripe_customer_id',
                                'code_of_conduct_at', 'profile_confirmed_at')
      and position(c.column_name in pg_get_functiondef('public.close_account(uuid)'::regprocedure)) = 0
      and not exists (
        select 1 from pg_trigger t
        where t.tgrelid = 'public.profiles'::regclass and not t.tgisinternal and t.tgenabled in ('O', 'A')
          and pg_get_triggerdef(t.oid) like '% BEFORE UPDATE OF closed_at ON %'
          and pg_get_functiondef(t.tgfoid) ~ ('\mnew\.' || c.column_name || '\M\s*:=')
      )
  ));
rollback;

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
