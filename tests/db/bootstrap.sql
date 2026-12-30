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

-- The sections before "005" test the rules as they were: pin those settings (005 restores James's Dec 12 values).
update public.settings set opens_hours = 72, cancel_hours = 24, full_refund_hours = 24, late_refund_pct = 50,
  promo_hold_minutes = 120, auto_promote_hours = 0, quiet_start = null, quiet_end = null;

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
