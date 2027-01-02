\i tests/auth_stub.sql
\i supabase/migrations/20270107090000_combined.sql
\i supabase/migrations/20270107095000_ninth_bug_hunt_fixes.sql
\i supabase/migrations/20270107100000_blessings_and_birthday_hats.sql
\i supabase/migrations/20270107110000_team_builder.sql
\i supabase/migrations/20270107120000_confirm_attendance.sql
\i supabase/migrations/20270107130000_looking_after_each_other.sql
\i supabase/migrations/20270107150000_player_problems.sql
\i supabase/migrations/20270107160000_suggest_a_play_and_teach_a_skill.sql
\i supabase/migrations/20270107170000_cases_for_claude.sql
\i supabase/migrations/20270107180000_teamup_booking_names.sql
\i supabase/migrations/20270107190000_waiver.sql
\i supabase/migrations/20270107200000_why_each_play_works.sql
\i supabase/migrations/20270107210000_watch_me_and_weekly_challenge.sql
\i supabase/migrations/20270107220000_close_while_booking.sql
\i supabase/migrations/20270107230000_past_teams.sql
\i supabase/migrations/20270107240000_tenth_bug_hunt_fixes.sql
\i supabase/migrations/20270107250000_disputes_and_payment_fixes.sql
\i supabase/migrations/20270107260000_teamup_signups.sql
\i supabase/migrations/20270107265000_held_spots_and_waiting.sql
\i supabase/migrations/20270107270000_teamup_copy.sql
\i supabase/migrations/20270107290000_behind_sign_in.sql
\i supabase/migrations/20270107320000_teamup_check_in.sql
\i supabase/migrations/20270107325000_swim_to_san_diego.sql
\i supabase/migrations/20270107340000_alerts_open_what_they_are_about.sql
\i supabase/migrations/20270107345000_trial_only_once.sql
\i supabase/migrations/20270107347000_teamup_copy_fixes.sql
\i supabase/migrations/20270107350000_teamup_behind.sql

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
