-- Local test of 001_schema.sql against plain Postgres, with a stub of Supabase's auth layer.
-- Usage (from the repo root): createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   (see README,
-- "Testing")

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
create schema testkit;
create function testkit.complete_profile() returns trigger language plpgsql as $$
begin
  update public.profiles set
    first_name = case when first_name = '' then 'Test' else first_name end,
    last_name = case when last_name = '' then 'Player' else last_name end,
    phone = coalesce(phone, '4155550100'), birthday = coalesce(birthday, date '1990-01-01'),
    gender = coalesce(gender, 'Prefer not to answer'), pronouns = coalesce(pronouns, 'Prefer not to answer'),
    address_line1 = coalesce(address_line1, '1 Test St'), city = coalesce(city, 'San Francisco'),
    region = coalesce(region, 'CA'), postcode = coalesce(postcode, '94124'), country = coalesce(country,
      'United States'),
    emergency_name = coalesce(emergency_name, 'Pat Test'), emergency_relationship = coalesce(emergency_relationship,
      'Friend'),
    emergency_phone = coalesce(emergency_phone, '4155550101'),
    usaw_number = coalesce(usaw_number, '123456'), usaw_expires = coalesce(usaw_expires, date '2099-12-31'),
    profile_confirmed_at = coalesce(profile_confirmed_at, now())
  where id = new.id;
  insert into public.agreement_acceptances (user_id, agreement_id)
    select new.id, id from public.current_agreements where kind = 'usa_water_polo' on conflict do nothing;
  return null;
end $$;
create trigger zz_test_complete_profile after insert on public.profiles for each row execute function
  testkit.complete_profile();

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

-- ---- Signup basics -------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.fails('claim without code of conduct is refused',
  'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'code of conduct');
update public.profiles set code_of_conduct_at = now();

select pg_temp.chk('alice claims field -> pending hold at $15',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at > now() from public.claim_spot(:'P1'::uuid,
    'field')));
select pg_temp.fails('alice cannot sign up twice',
  'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'already signed up');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.chk('bob claims field -> pending', (select status = 'pending' from public.claim_spot(:'P1'::uuid,
  'field')));
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select pg_temp.chk('carol claims field -> waitlist (2 live holds fill 2 spots)',
  (select status = 'waitlist' from public.claim_spot(:'P1'::uuid, 'field')));

select pg_temp.chk('counts view: 2 taken, 1 waiting',
  (select field_taken = 2 and field_waitlist = 1
    and goalie_taken = 0 from public.practice_signup_counts where practice_id = :'P1'::uuid));
select pg_temp.chk('roster view shows first name + last initial',
  (select bool_and(display_name in ('Alice A.', 'Bob B.',
    'Carol C.')) and count(*) = 3 from public.practice_roster where practice_id = :'P1'::uuid));
-- docs/decisions/0006: the two views read with full rights, so signed-out visitors must never be able to read them.
select pg_temp.chk('signed-out visitors cannot read the roster or the counts views',
  not has_table_privilege('anon', 'public.practice_roster', 'select')
  and not has_table_privilege('anon', 'public.practice_signup_counts', 'select')
  and has_table_privilege('authenticated', 'public.practice_roster', 'select'));

-- Alice pays (what the Stripe webhook does)
select pg_temp.chk('alice payment confirms her spot',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
    and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'ok')::boolean);
select pg_temp.chk('webhook retry is idempotent',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
    and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'already')::boolean);
select pg_temp.chk('exactly one payment row', (select count(*) = 1 from public.payments where stripe_id = 'pi_alice'));

-- Bob never pays: his hold expires, carol is promoted into a held spot
update public.signups set hold_expires_at = now() - interval '1 minute' where user_id =
  'b0000000-0000-0000-0000-00000000000b';
select public.expire_holds() as n \gset
select pg_temp.chk('expire_holds touched one practice', :n = 1);
select pg_temp.chk('bob''s expired hold is cancelled',
  (select status = 'cancelled' from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = :'P1'::uuid));
select pg_temp.chk('carol is promoted to a 2-hour payment hold',
  (select status = 'pending' and hold_expires_at > now() + interval '100 minutes'
    and amount_cents = 1500 from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c'
    and practice_id = :'P1'::uuid));

-- Alice cancels in time: refund is due and the spot goes back
select public.cancel_signup_db((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
  and practice_id = :'P1'::uuid), 'a0000000-0000-0000-0000-00000000000a') as r \gset
select pg_temp.chk('in-time cancel by alice -> refund due for the payment intent',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'payment_intent') = 'pi_alice');
select pg_temp.fails('bob cannot cancel carol''s signup',
  'select public.cancel_signup_db((select id from public.signups where user_id ='
      ' ''c0000000-0000-0000-0000-00000000000c'' limit 1), ''b0000000-0000-0000-0000-00000000000b'')', 'Not allowed',
    'postgres');
select public.record_refund((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
  and practice_id = :'P1'::uuid), 're_alice', 1500, true);
select pg_temp.chk('refund recorded as negative payment',
  (select amount_cents = -1500 from public.payments where stripe_id = 're_alice'));

-- Late payment after losing the spot is refused so the webhook can refund it
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
update public.signups set status = 'confirmed',
  paid_via = 'manual' where user_id = 'c0000000-0000-0000-0000-00000000000c' and practice_id = :'P1'::uuid;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'P1'::uuid, id, 'field', 'confirmed', 'manual' from public.profiles where email = 'dave@x.com';
select pg_temp.chk('late payment when the practice is full -> ok false (webhook refunds it)',
  (public.confirm_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = :'P1'::uuid), 'pi_bob', 'cs_bob', 1500, null) ->> 'reason') = 'full');

-- An expired pending row may remain pending until the cron runs. It must not overbook.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('40000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'field', 'confirmed',
    'manual');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values ('40000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'field', 'pending',
    now() - interval '1 minute', 1500);
select pg_temp.chk('expired pending payment is rejected when another player filled the spot',
  (public.confirm_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = '40000000-0000-0000-0000-000000000001'), 'pi_bob_late', 'cs_bob_late', 1500,
    null) ->> 'reason') = 'full');

-- ---- Memberships: 2 per month in the test plan ----------------------------
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values ('e0000000-0000-0000-0000-00000000000e', '11111111-1111-1111-1111-111111111111', 'sub_erin', 'active',
    '2100-01-01');
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
update public.profiles set code_of_conduct_at = now() where email = 'erin@x.com';
select pg_temp.chk('member signup #1 is confirmed and free',
  (select status = 'confirmed' and paid_via = 'membership'
  and amount_cents = 0 from public.claim_spot('20000000-0000-0000-0000-000000000001', 'field')));
select pg_temp.chk('member signup #2 is confirmed and free',
  (select status = 'confirmed'
  and paid_via = 'membership' from public.claim_spot('20000000-0000-0000-0000-000000000002', 'field')));
select pg_temp.chk('my_price shows allowance used up -> stripe $15',
  (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'via') = 'stripe'
    and (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'amount')::int = 1500);
select pg_temp.chk('member signup #3 same month needs payment',
  (select status = 'pending' and amount_cents = 1500 from public.claim_spot('20000000-0000-0000-0000-000000000003',
  'field')));
select pg_temp.chk('june shows 2 of 2 used; account shows plan and allowance',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 2
  and (public.my_membership() ->> 'allowance')::int = 2 and (public.my_membership() ->> 'plan') = 'Monthly'
  and (public.my_membership() ->> 'active')::boolean);
-- Cancel #1 in time: credit comes back
select public.cancel_signup_db((select id from public.signups where user_id = 'e0000000-0000-0000-0000-00000000000e'
  and practice_id = '20000000-0000-0000-0000-000000000001'), 'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('in-time member cancel needs no refund', not (:'r'::jsonb ->> 'refund')::boolean);
select pg_temp.chk('...and gives the monthly credit back (1 of 2 used in June)',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 1);
-- Late cancel keeps the credit used
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('30000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-00000000000e', 'field', 'confirmed',
    'membership');
select public.cancel_signup_db((select id from public.signups where practice_id =
  '30000000-0000-0000-0000-000000000001' and user_id = 'e0000000-0000-0000-0000-00000000000e'),
  'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('late cancel is flagged with no refund',
  (:'r'::jsonb ->> 'late')::boolean and not (:'r'::jsonb ->> 'refund')::boolean);
-- Counted in the practice's own month: ten hours from now can already be next month.
select pg_temp.chk('...and the late cancel still uses a credit in its month',
  (public.my_price('30000000-0000-0000-0000-000000000001') ->> 'used')::int = 1);
-- A membership set to cancel before the practice does not cover it
update public.memberships set cancel_at_period_end = true,
  current_period_end = timestamptz '2099-06-11' where user_id = 'e0000000-0000-0000-0000-00000000000e';
select pg_temp.chk('membership ending before the practice does not cover it',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'via') = 'stripe');

-- ---- Switching roles ------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.chk('alice (cancelled) can sign up again on P1 goalie list',
  (select status = 'pending' and role = 'goalie' from public.claim_spot(:'P1'::uuid, 'goalie')));
select pg_temp.fails('switch to full field list is refused',
  'select public.switch_role((select id from public.signups '
    'where user_id = ''a0000000-0000-0000-0000-00000000000a'' and status = ''pending''))',
  'list is full');

-- A player can change a waitlisted role without jumping to the back of the queue.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.chk('bob joins the full field waitlist', (select status = 'waitlist' from public.claim_spot(:'P1'::uuid,
  'field')));
select created_at as bob_waitlisted_at from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = :'P1'::uuid and status = 'waitlist' \gset
select pg_temp.chk('switching waitlist role preserves queue timestamp',
  (select created_at = :'bob_waitlisted_at'::timestamptz and role = 'goalie'
   from public.switch_role((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
     and practice_id = :'P1'::uuid and status = 'waitlist'))));

-- ---- Row-level security ---------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
set role authenticated;
select pg_temp.chk('bob sees only his own signups',
  (select count(*) > 0 and bool_and(user_id = 'b0000000-0000-0000-0000-00000000000b') from public.signups));
select pg_temp.chk('bob sees only his own profile', (select count(*) = 1 from public.profiles));
select pg_temp.chk('roster view still shows everyone to bob',
  (select count(*) >= 2 from public.practice_roster where practice_id = :'P1'::uuid));
reset role;
select pg_temp.fails('player cannot insert signups directly',
  'insert into public.signups (practice_id, user_id, role, status) values (''10000000-0000-0000-0000-000000000001'','
    ' ''b0000000-0000-0000-0000-00000000000b'', ''field'', ''confirmed'')', 'permission denied');
select pg_temp.fails('player cannot make themselves coach',
  'update public.profiles set role = ''coach'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot set a stripe customer',
  'update public.profiles set stripe_customer_id = ''cus_x'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot write practices',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() +'
    ' interval ''1 hour'', now(), now())', 'row-level security');
select pg_temp.fails('player cannot call coach_mark_paid', 'select public.coach_mark_paid(gen_random_uuid())',
  'Coaches only');
select pg_temp.fails('player cannot call confirm_paid',
  'select public.confirm_paid(gen_random_uuid(), ''x'', ''x'', 1, null)', 'permission denied');
set role anon;
select pg_temp.chk('signed-out visitors see no practices',
  (select count(*) = 0 from public.practices) and (select count(*) = 0 from public.signups));
reset role;

-- ---- Coach ----------------------------------------------------------------
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set role authenticated;
select pg_temp.chk('coach sees every signup', (select count(*) > 3 from public.signups));
select pg_temp.chk('coach sees every profile', (select count(*) = 5 from public.profiles));
reset role;
select public.coach_set_no_show((select id from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c'
  limit 1), true);
select pg_temp.chk('coach can flag a no-show',
  (select no_show from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c' limit 1));
select public.coach_set_role('Bob@x.com', 'admin');
select pg_temp.chk('admin can promote by email (case-insensitive)',
  (select role = 'admin' from public.profiles where email = 'bob@x.com'));
insert into public.signups (practice_id, user_id, role, status)
  values (:'P1'::uuid, 'e0000000-0000-0000-0000-00000000000e', 'field', 'waitlist');
select pg_temp.fails('coach cannot confirm waitlisted player when list is full',
  'select public.coach_mark_paid((select id from public.signups where user_id ='
      ' ''e0000000-0000-0000-0000-00000000000e'' and practice_id = ''10000000-0000-0000-0000-000000000001'' and status'
      ' = ''waitlist''))',
  'list is full', 'authenticated');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values ('50000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'field', 'pending',
    now() + interval '10 minutes', 1500);
select public.coach_mark_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = '50000000-0000-0000-0000-000000000001'));
select pg_temp.chk('coach can confirm a pending signup when capacity allows it',
  (select status = 'confirmed'
    and paid_via = 'manual' from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = '50000000-0000-0000-0000-000000000001'));

-- ---- 002: payment fixes ----------------------------------------------------
\set A a0000000-0000-0000-0000-00000000000a
\set C c0000000-0000-0000-0000-00000000000c
\set D d0000000-0000-0000-0000-00000000000d
\set E e0000000-0000-0000-0000-00000000000e
\set F f0000000-0000-0000-0000-00000000000f
\set G 90000000-0000-0000-0000-000000000009
\set H 80000000-0000-0000-0000-000000000008
\set P6 60000000-0000-0000-0000-000000000001
\set P7 70000000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values
 (:'F', 'frank@x.com', '{"full_name":"Frank Fox"}'),
 (:'G', 'grace@x.com', '{"full_name":"Grace Gil"}'),
 (:'H', 'hank@x.com',  '{"full_name":"Hank Hu"}');
update public.profiles set code_of_conduct_at = now() where code_of_conduct_at is null;

select pg_temp.chk('waitlist promotion records when the spot opened',
  (select promoted_at is not null from public.signups where user_id = :'C' and practice_id = :'P1'::uuid));

insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'P6', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 1, 1);
select pg_temp.chk('opens_at and cancel_by fill in from settings when left out',
  (select opens_at = starts_at - interval '72 hours'
    and cancel_by = starts_at - interval '24 hours' from public.practices where id = :'P6'));

-- Fix 1: hold expired before the cron ran, someone else took the spot, then the payment arrives
select pg_temp.as_user(:'A');
select id as a6 from public.claim_spot(:'P6', 'field') \gset
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'a6';
select pg_temp.as_user(:'C');
select id as c6 from public.claim_spot(:'P6', 'field') \gset
select public.confirm_paid(:'a6', 'pi_a6', 'cs_a6', 1500, null) as r \gset
select pg_temp.chk('payment after an expired hold, spot since taken -> refused as full',
  not (:'r'::jsonb ->> 'ok')::boolean and (:'r'::jsonb ->> 'reason') = 'full');
select pg_temp.chk('...so the 1-spot field list is not overbooked', public.spots_taken(:'P6', 'field') = 1
  and (select status = 'pending' from public.signups where id = :'a6'));
select pg_temp.chk('...and the refused charge is in alice''s history',
  (select amount_cents = 1500 and user_id = :'A' from public.payments where stripe_id = 'pi_a6'));
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select pg_temp.chk('refund of the refused charge is recorded once and nets to zero',
  (select count(*) = 2 and sum(amount_cents) = 0 from public.payments where stripe_id in ('pi_a6', 're_a6')));
select public.cancel_signup_db(:'c6', :'C');
select pg_temp.chk('a retried refused payment stays refused even after a spot opens',
  (select not (r ->> 'ok')::boolean and (r ->> 'already')::boolean from public.confirm_paid(:'a6', 'pi_a6', 'cs_a6',
    1500, null) r)
  and public.spots_taken(:'P6', 'field') = 0);

-- Expired hold, but the spot is still free: the late payment is accepted
select pg_temp.as_user(:'F');
select id as f6 from public.claim_spot(:'P6', 'goalie') \gset
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'f6';
select public.confirm_paid(:'f6', 'pi_f6', 'cs_f6', 1500, 'https://r/f6') as r \gset
select pg_temp.chk('payment after an expired hold is accepted while the spot is still free',
  (:'r'::jsonb ->> 'ok')::boolean and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'f6'));

-- Fix 2: webhook delivered again after the player cancelled in time and was refunded
select public.cancel_signup_db(:'f6', :'F') as r \gset
select pg_temp.chk('frank cancels in time -> refund due', (:'r'::jsonb ->> 'refund')::boolean);
select public.record_refund(:'f6', 're_f6', 1500, true);
select pg_temp.chk('a retried webhook after cancel and refund changes nothing',
  (select (r ->> 'already')::boolean from public.confirm_paid(:'f6', 'pi_f6', 'cs_f6', 1500, null) r)
  and (select status = 'cancelled' and refunded_at is not null from public.signups where id = :'f6')
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_f6'));

-- Fix 3: two Checkout tabs for one hold, both paid
select pg_temp.as_user(:'G');
select id as g6 from public.claim_spot(:'P6', 'field') \gset
select pg_temp.chk('grace''s first payment confirms her spot', (public.confirm_paid(:'g6', 'pi_g1', 'cs_g1', 1500,
  null) ->> 'ok')::boolean);
select public.confirm_paid(:'g6', 'pi_g2', 'cs_g2', 1500, null) as r \gset
select pg_temp.chk('a second payment for the same spot is refused as duplicate',
  not (:'r'::jsonb ->> 'ok')::boolean and (:'r'::jsonb ->> 'reason') = 'duplicate');
select public.record_refund_for_intent('pi_g2', 're_g2', 1500);
select pg_temp.chk('refunding the duplicate leaves the real payment unrefunded',
  (select refunded_at is null and stripe_payment_intent = 'pi_g1' from public.signups where id = :'g6'));
select pg_temp.chk('...so an in-time cancel still refunds the real payment',
  (select (r ->> 'refund')::boolean and r ->> 'payment_intent' = 'pi_g1' from public.cancel_signup_db(:'g6', :'G') r));

-- Coach cancels a practice
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'P7', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', 2, 1, now() - interval '1 hour');
select public.membership_used(:'E', starts_at) as erin_before from public.practices where id = :'P7' \gset
select pg_temp.as_user(:'F');
select id as f7 from public.claim_spot(:'P7', 'field') \gset
select public.confirm_paid(:'f7', 'pi_f7', 'cs_f7', 1500, null);
select pg_temp.as_user(:'E');
select pg_temp.chk('member erin takes the second field spot',
  (select paid_via = 'membership' from public.claim_spot(:'P7', 'field')));
select pg_temp.as_user(:'G');
select id as g7 from public.claim_spot(:'P7', 'goalie') \gset
select pg_temp.as_user(:'A');
select pg_temp.chk('alice is waitlisted on the full field list',
  (select status = 'waitlist' from public.claim_spot(:'P7', 'field')));
select pg_temp.fails('a player cannot cancel a practice',
  'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'A') || ')', 'Coaches only',
  'postgres');
select pg_temp.fails('the browser cannot call cancel_practice_db',
  'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'D') || ')',
  'permission denied');
select public.cancel_practice_db(:'P7', :'D') as r \gset
select pg_temp.chk('cancelling a practice returns exactly the Stripe refunds owed',
  jsonb_array_length(:'r'::jsonb -> 'refunds') = 1 and (:'r'::jsonb -> 'refunds' -> 0 ->> 'payment_intent') = 'pi_f7');
select pg_temp.chk('...cancels every signup, none counted as late',
  (select cancelled from public.practices where id = :'P7')
  and (select bool_and(status = 'cancelled' and not late_cancel)
    and count(*) = 4 from public.signups where practice_id = :'P7'));
select pg_temp.chk('...and gives erin her membership credit back',
  (select public.membership_used(:'E', starts_at) from public.practices where id = :'P7') = :erin_before);
select pg_temp.chk('a late payment for a cancelled practice is refused as closed',
  (public.confirm_paid(:'g7', 'pi_g7', 'cs_g7', 1500, null) ->> 'reason') = 'closed');

-- A membership starts while the player has unpaid holds
select pg_temp.as_user(:'H');
select public.claim_spot('20000000-0000-0000-0000-000000000001', 'field');
select public.claim_spot('20000000-0000-0000-0000-000000000002', 'field');
select public.claim_spot('20000000-0000-0000-0000-000000000003', 'field');
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values (:'H', '11111111-1111-1111-1111-111111111111', 'sub_hank', 'active', '2100-01-01');
select pg_temp.chk('new membership covers held spots up to the monthly allowance',
  public.membership_activated(:'H') = 2);
select pg_temp.chk('...the third June hold still needs payment',
  (select array_agg(status::text || ':' || coalesce(paid_via,
    '-') order by pr.starts_at) = array['confirmed:membership', 'confirmed:membership', 'pending:-']
   from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = :'H'));

-- Venues and coach practice editing under row-level security
insert into public.venues (name, address) values ('Test Pool', '1 Test St');
select pg_temp.as_user(:'A');
set role authenticated;
select pg_temp.chk('players can read venues', (select count(*) = 1 from public.venues));
reset role;
select pg_temp.fails('players cannot add venues', 'insert into public.venues (name) values (''x'')',
  'row-level security');
select pg_temp.as_user(:'D');
set role authenticated;
insert into public.practices (title, starts_at, ends_at) values ('Coach added', now() + interval '9 days',
  now() + interval '9 days 2 hours');
select pg_temp.chk('a coach can add a practice with just a title and times',
  (select opens_at is not null and cancel_by is not null from public.practices where title = 'Coach added'));
reset role;

-- Memberships from Stripe
update public.profiles set stripe_customer_id = 'cus_frank' where id = :'F';
select public.apply_subscription(null, 'cus_frank', '11111111-1111-1111-1111-111111111111', 'sub_f1', 'active',
  '2100-01-01', false) as r \gset
select pg_temp.chk('subscription found by customer id when metadata has no user',
  (:'r'::jsonb ->> 'ok')::boolean
  and (select status = 'active'
    and plan_id = '11111111-1111-1111-1111-111111111111' from public.memberships where user_id = :'F'));
select pg_temp.chk('a late "canceled" for an older subscription does not end the current one',
  (public.apply_subscription(:'F', 'cus_frank', null, 'sub_old', 'canceled', '2000-01-01',
    false) ->> 'reason') = 'superseded'
  and (select status = 'active' and stripe_subscription_id = 'sub_f1' from public.memberships where user_id = :'F'));
select public.apply_subscription(:'F', 'cus_frank', null, 'sub_f1', 'canceled', '2100-01-01', false);
select pg_temp.chk('cancelling the current subscription ends the membership and keeps the plan',
  (select status = 'canceled' and plan_id is not null from public.memberships where user_id = :'F')
  and not public.member_covers(:'F', now() + interval '1 day'));
select pg_temp.chk('unknown Stripe customer is reported, not guessed',
  (public.apply_subscription(null, 'cus_nobody', null, 'sub_x', 'active', null, false) ->> 'reason') = 'unknown_user');
select public.record_membership_invoice(null, 'cus_frank', 'in_1', 6000, 'https://inv/1', 'Monthly membership');
select public.record_membership_invoice(null, 'cus_frank', 'in_1', 6000, 'https://inv/1', 'Monthly membership');
select public.record_membership_invoice(:'F', null, 'in_0', 0, null, '');
select pg_temp.chk('membership invoice recorded once; $0 invoices skipped',
  (select count(*) = 1 and min(amount_cents) = 6000
    and min(kind) = 'membership' from public.payments where user_id = :'F' and stripe_id like 'in_%'));
insert into public.plans (name, amount_cents, interval) values ('Default test', 100, 'month');
select pg_temp.chk('new plans default to 8 practices a month',
  (select practices_per_month = 8 from public.plans where name = 'Default test'));

-- ---- 003: admin side --------------------------------------------------------
\set I 11000000-0000-0000-0000-000000000011
\set J 12000000-0000-0000-0000-000000000012
\set K 13000000-0000-0000-0000-000000000013
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
 (:'I', 'ivy@x.com',  '{"full_name":"Ivy Ito"}',  '{"providers":["google"]}'),
 (:'J', 'jack@x.com', '{"full_name":"Jack Jones"}', '{"providers":["email"]}'),
 (:'K', 'kim@x.com',  '{"full_name":"Kim Kato"}',  '{}');
update public.profiles set code_of_conduct_at = now() where id in (:'I', :'J', :'K');
update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, opens_hours = 72;
select id as t_dropin from public.tiers where auto = 'drop_in' \gset
select id as t_member from public.tiers where auto = 'member' \gset
select id as t_comp from public.tiers where name = 'Comp' \gset
select id as t_blocked from public.tiers where name = 'Blocked' \gset

select pg_temp.chk('four tiers are seeded, two of them automatic',
  (select count(*) = 4 and count(auto) = 2 from public.tiers));
select pg_temp.chk('a new player is Drop In', (public.tier_of(:'I')).name = 'Drop In');
select pg_temp.chk('a Stripe member is Member automatically', (public.tier_of(:'H')).name = 'Member');
select pg_temp.chk('the automatic Member tier does not add to the plan''s allowance', public.allowance_for(:'H',
  now()) = 2);

-- Q1: an ordinary practice in 2 days, Q2: in 3 days and already open
\set Q1 a1000000-0000-0000-0000-000000000001
\set Q2 a2000000-0000-0000-0000-000000000002
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'Q1', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 10, 2);
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'Q2', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 10, 2, now() - interval '1 hour');
select pg_temp.chk('a new practice locks today''s price and refund terms',
  (select fee_cents = 1500 and late_refund_pct = 50 and full_refund_by = starts_at - interval '24 hours'
          and cancel_by = starts_at - interval '3 hours' from public.practices where id = :'Q1'));

-- Coach-set tiers
select pg_temp.as_user(:'I');
select pg_temp.fails('a player cannot set tiers',
  'select public.coach_set_tier(auth.uid(), ' || quote_literal(:'t_comp') || ', null, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'I', :'t_comp', null, 'Assistant coach');
select public.coach_set_tier(:'J', :'t_blocked', null, '');
select pg_temp.as_user(:'I');
select pg_temp.chk('005: the Comp tier alone no longer makes a practice free',
  (public.my_price(:'Q1') ->> 'via') = 'stripe');
select pg_temp.as_user(:'D');
select public.coach_set_complimentary(:'I', true, 'Assistant coach');
select pg_temp.as_user(:'I');
select pg_temp.chk('Complimentary plan: practice is confirmed free, as comp',
  (select status = 'confirmed' and paid_via = 'comp' and amount_cents = 0 from public.claim_spot(:'Q1', 'field')));
select pg_temp.as_user(:'J');
select pg_temp.chk('Blocked: price card says blocked', (public.my_price(:'Q1') ->> 'via') = 'blocked'
  and (public.my_price(:'Q1') ->> 'problem') like '%cannot sign up%');
select pg_temp.fails('Blocked: signing up is refused',
  'select public.claim_spot(' || quote_literal(:'Q1') || ', ''field'')', 'cannot sign up');

select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', :'t_comp', (now() at time zone 'America/Los_Angeles')::date - 1, '');
select pg_temp.chk('a coach-set tier that has ended falls back to Drop In', (public.tier_of(:'K')).name = 'Drop In');
select public.coach_set_tier(:'K', :'t_comp', (now() at time zone 'America/Los_Angeles')::date + 1, '');
select pg_temp.chk('a tier set until tomorrow covers today but not a practice in 3 days',
  (public.tier_of(:'K')).name = 'Comp' and (public.tier_of(:'K', now() + interval '3 days')).name = 'Drop In');
select pg_temp.fails('005: a tier cannot have its own price',
  'insert into public.tiers (name, practice_fee_cents) values (''Student'', 1000)', 'tiers_no_fees', 'postgres');
insert into public.tiers (name) values ('Student');
select public.coach_set_tier(:'K', (select id from public.tiers where name = 'Student'), null, '');
select pg_temp.as_user(:'K');
select pg_temp.chk('a custom tier keeps the practice price',
  (public.my_price(:'Q1') ->> 'amount')::int = 1500 and (public.my_price(:'Q1') ->> 'via') = 'stripe');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', :'t_member', null, 'TeamUp member until further notice');
select pg_temp.as_user(:'K');
select pg_temp.chk('005: Member set by a coach without a membership covers nothing',
  (public.my_price(:'Q1') ->> 'via') = 'stripe' and (public.my_membership() ->> 'allowance')::int = 0
  and (public.my_membership() ->> 'tier') = 'Member');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', null, null, '');
select pg_temp.chk('clearing the tier puts the player back on Drop In', (public.tier_of(:'K')).name = 'Drop In');

select pg_temp.as_user(:'K');
select pg_temp.chk('my_prices answers for several practices at once',
  (select (r -> :'Q1' ->> 'amount')::int = 1500 and r ? :'Q2' and not r ? '00000000-0000-0000-0000-000000000000'
   from public.my_prices(array[:'Q1', :'Q2', '00000000-0000-0000-0000-000000000000']::uuid[]) r));

-- Early access by tier
update public.tiers set practice_open_hours = 24 where auto = 'drop_in';
select pg_temp.as_user(:'K');
select pg_temp.chk('Drop In window of 24 hours: Q2 is not open to Kim yet',
  (public.my_price(:'Q2') ->> 'problem') = 'Signups have not opened yet.');
select pg_temp.fails('...so Kim cannot sign up', 'select public.claim_spot(' || quote_literal(:'Q2') || ', ''field'')',
  'not opened');
select pg_temp.as_user(:'H');
select pg_temp.chk('a member (no window on Member) can sign up for Q2 now',
  (select status = 'confirmed' from public.claim_spot(:'Q2', 'goalie')));
select pg_temp.as_user(:'D');
select pg_temp.chk('a coach can invite by email', public.coach_invite(:'Q2', 'KIM@x.com') = 'Kim Kato');
select pg_temp.as_user(:'K');
select pg_temp.chk('an invite lets Kim in before her tier opens',
  (select status = 'pending' from public.claim_spot(:'Q2', 'field'))
  and (public.my_price(:'Q2') ->> 'invited')::boolean);
update public.practices set opens_by_tier = false where id = :'Q1';
select pg_temp.chk('a practice that opens for everyone ignores tier windows',
  (public.my_price(:'Q1') ->> 'problem') is null);
update public.tiers set practice_open_hours = null where auto = 'drop_in';

-- Events
select pg_temp.fails('an event needs a price',
  'insert into public.practices (kind, name, title, starts_at, ends_at) values (''event'', ''Cup'', ''CCSF'', now() +'
    ' interval ''20 days'', now() + interval ''21 days'')', 'Set a price', 'postgres');
\set E1 e1000000-0000-0000-0000-000000000001
\set E2 e2000000-0000-0000-0000-000000000002
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap, eligibility,
  eligible_tiers, opens_by_tier, refund_policy) values
 (:'E1', 'event', 'Mavericks Cup', 'CCSF', now() + interval '20 days', now() + interval '22 days', 4000, 12, 2,
   'tiers', array[:'t_member'::uuid], false, 'none'),
 (:'E2', 'event', 'Coaches clinic', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 3 hours', 0, 8, 0,
   'invite', '{}', false, 'standard');
select pg_temp.chk('an event that opens right away is open now, and can run several days',
  (select opens_at <= now() and ends_at - starts_at = interval '2 days' from public.practices where id = :'E1'));
select pg_temp.as_user(:'I');
select pg_temp.fails('tier-only event refuses other tiers',
  'select public.claim_spot(' || quote_literal(:'E1') || ', ''field'')', 'open to Member only');
select pg_temp.as_user(:'H');
select id as h_e1 from public.claim_spot(:'E1', 'field') \gset
select pg_temp.chk('a member joins the members event and pays its price (membership does not cover events)',
  (select status = 'pending' and amount_cents = 4000 from public.signups where id = :'h_e1'));
select pg_temp.fails('invite-only event refuses the uninvited',
  'select public.claim_spot(' || quote_literal(:'E2') || ', ''field'')', 'invite only');
select pg_temp.as_user(:'D');
select public.coach_invite(:'E2', 'hank@x.com');
select pg_temp.as_user(:'H');
select pg_temp.chk('invited to a free event: confirmed',
  (select status = 'confirmed' and paid_via = 'free' from public.claim_spot(:'E2', 'field')));
select public.confirm_paid(:'h_e1', 'pi_h_e1', 'cs_h_e1', 4000, null);
select public.cancel_signup_db(:'h_e1', :'H') as r \gset
select pg_temp.chk('"no refunds" event: cancelling refunds nothing',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'pct')::int = 0);
select pg_temp.as_user(:'I');
set role authenticated;
select pg_temp.chk('players see their own invites only', (select count(*) = 0 from public.invites));
reset role;

-- Refund windows: 100% until 24 hours before, 50% until 3 hours before, nothing after
\set R1 b1000000-0000-0000-0000-000000000001
\set R2 b2000000-0000-0000-0000-000000000002
\set R3 b3000000-0000-0000-0000-000000000003
insert into public.practices (id, title, starts_at, ends_at, opens_at) values
 (:'R1', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours', now() - interval '1 hour'),
 (:'R2', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', now() - interval '1 hour'),
 (:'R3', 'MLK Pool', now() + interval '2 hours', now() + interval '4 hours', now() - interval '1 hour');
select pg_temp.as_user(:'K');
select id as k1 from public.claim_spot(:'R1', 'field') \gset
select id as k2 from public.claim_spot(:'R2', 'field') \gset
select id as k3 from public.claim_spot(:'R3', 'field') \gset
select public.confirm_paid(:'k1', 'pi_k1', 'cs_k1', 1500, null);
select public.confirm_paid(:'k2', 'pi_k2', 'cs_k2', 1500, null);
select public.confirm_paid(:'k3', 'pi_k3', 'cs_k3', 1500, null);
select public.cancel_signup_db(:'k2', :'K') as r \gset
select pg_temp.chk('cancel 2 days before: full refund, not late',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 1500
    and not (:'r'::jsonb ->> 'late')::boolean);
select public.cancel_signup_db(:'k1', :'K') as r \gset
select pg_temp.chk('cancel 10 hours before: 50% refund ($7.50), counted as a late cancel',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 750 and (:'r'::jsonb ->> 'pct')::int = 50
    and (:'r'::jsonb ->> 'late')::boolean);
select public.cancel_signup_db(:'k3', :'K') as r \gset
select pg_temp.chk('cancel 2 hours before: no refund',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 0);
select pg_temp.chk('cancellations record who cancelled and the refund percent',
  (select array_agg(cancel_reason || ':' || refund_pct order by created_at) = array['self:50', 'self:100',
    'self:0'] from public.signups where user_id = :'K' and practice_id in (:'R1', :'R2', :'R3')));
select pg_temp.as_user(:'H');
select public.membership_used(:'H', now() + interval '10 hours') as h_used \gset
select id as h_r1 from public.claim_spot(:'R1', 'field') \gset
select public.cancel_signup_db(:'h_r1', :'H') as r \gset
select pg_temp.chk('a member cancelling 10 hours before gets the practice back',
  (select public.membership_used(:'H', now() + interval '10 hours')) = :h_used and (:'r'::jsonb ->> 'pct')::int = 100);
select id as h_r3 from public.claim_spot(:'R3', 'field') \gset
select public.cancel_signup_db(:'h_r3', :'H');
select pg_temp.chk('a member cancelling 2 hours before uses the practice',
  (select public.membership_used(:'H', now() + interval '2 hours')) = :h_used + 1);
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'J', null, null, '');
select pg_temp.as_user(:'J');
select id as j3 from public.claim_spot(:'R3', 'goalie') \gset
select public.confirm_paid(:'j3', 'pi_j3', 'cs_j3', 1500, null);
select public.cancel_signup_db(:'j3', :'D') as r \gset
select pg_temp.chk('a coach removing a player after the cutoff refunds in full',
  (:'r'::jsonb ->> 'amount')::int = 1500 and (select cancel_reason = 'coach' from public.signups where id = :'j3'));

-- Practices keep their terms; price lock; moving a practice; caps; delete
update public.settings set late_refund_pct = 30;
insert into public.practices (title, starts_at, ends_at, note) values ('MLK Pool', now() + interval '6 days',
  now() + interval '6 days 2 hours', 'pct30');
select pg_temp.chk('changing settings does not change existing practices',
  (select late_refund_pct = 50 from public.practices where id = :'R1')
    and (select late_refund_pct = 30 from public.practices where note = 'pct30'));
update public.settings set late_refund_pct = 50;
select pg_temp.fails('price is locked once someone has signed up',
  'update public.practices set fee_cents = 2000 where id = ' || quote_literal(:'Q1'), 'locked', 'postgres');
update public.practices set fee_cents = 2000 where note = 'pct30';
select pg_temp.chk('price can change before anyone signs up',
  (select fee_cents = 2000 from public.practices where note = 'pct30'));
update public.practices set starts_at = starts_at + interval '1 day' where note = 'pct30';
select pg_temp.chk('moving a practice moves its end, opening time and deadlines',
  (select ends_at - starts_at = interval '2 hours' and starts_at - opens_at = interval '72 hours'
    and starts_at - cancel_by = interval '3 hours'
          and starts_at - full_refund_by = interval '24 hours' from public.practices where note = 'pct30'));
\set W1 c1000000-0000-0000-0000-000000000001
insert into public.practices (id, title, starts_at, ends_at, field_cap, opens_at) values (:'W1', 'MLK Pool',
  now() + interval '4 days', now() + interval '4 days 2 hours', 1, now() - interval '1 hour');
select pg_temp.as_user(:'I');
select public.claim_spot(:'W1', 'field');
select pg_temp.as_user(:'K');
select id as kw from public.claim_spot(:'W1', 'field') \gset
update public.practices set field_cap = 2 where id = :'W1';
select pg_temp.chk('raising a cap moves the next person off the waitlist',
  (select status = 'pending' and promoted_at is not null from public.signups where id = :'kw'));
select pg_temp.fails('a practice with signups cannot be deleted',
  'delete from public.practices where id = ' || quote_literal(:'W1'), 'Cancel it instead', 'postgres');
delete from public.practices where note = 'pct30';
select pg_temp.chk('a practice nobody signed up for can be deleted',
  not exists (select 1 from public.practices where note = 'pct30'));

-- Agreements
select pg_temp.as_user(:'K');
select pg_temp.fails('a player cannot publish agreements',
  'select public.coach_publish_agreement(''privacy'', '''', ''x'', null)', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.fails('an agreement needs text, a link or statements',
  'select public.coach_publish_agreement(''privacy'', ''Privacy'', '''', '''')', 'a link or the statements');
select id as priv1 from public.coach_publish_agreement('privacy', '', '', 'https://example.org/privacy') \gset
select id as waiver1 from public.coach_publish_agreement('usa_water_polo', '', '', null,
  array['I have an active membership.', 'Trials take two days.']) \gset
select pg_temp.as_user(:'K');
select pg_temp.chk('005: a new USA Water Polo agreement must be accepted before signing up',
  (public.my_price(:'Q1') ->> 'problem') like '%USA Water Polo agreement%'
  and (select title = 'USA Water Polo membership' and version = 2
    and cardinality(statements) = 2 from public.agreements where id = :'waiver1'));
select pg_temp.fails('005: accepting it needs every statement ticked',
  'select public.accept_agreement(' || quote_literal(:'waiver1') || ', array[1])', 'Tick each statement');
select public.accept_agreement(:'waiver1', array[1, 2]);
select pg_temp.chk('...accepting it clears the way, with the date recorded; the privacy policy is optional',
  (public.my_price(:'Q1') ->> 'problem') is null
    and (select accepted_at is not null from public.agreement_acceptances where user_id = :'K'
    and agreement_id = :'waiver1')
  and not exists (select 1 from public.agreement_acceptances where user_id = :'K' and agreement_id = :'priv1'));
select public.accept_agreement(:'priv1');
-- everyone else, for the tests below
insert into public.agreement_acceptances (user_id, agreement_id) select id,
  :'waiver1' from public.profiles on conflict do nothing;
select id as coc1 from public.agreements where kind = 'code_of_conduct' and version = 1 \gset
select pg_temp.as_user(:'D');
select id as coc2 from public.coach_publish_agreement('code_of_conduct', 'Team code of conduct',
  'Be kind. Respect the lifeguards.', null) \gset
select pg_temp.as_user(:'K');
select pg_temp.chk('a new version of the code of conduct must be accepted again',
  (public.my_price(:'Q1') ->> 'problem') like '%code of conduct%'
  and (select version = 2 from public.agreements where id = :'coc2'));
select pg_temp.fails('accepting an old version is refused',
  'select public.accept_agreement(' || quote_literal(:'coc1') || ')', 'not the current version');
select public.accept_agreement(:'coc2');
select pg_temp.chk('...after accepting version 2 Kim can sign up again',
  (public.my_price(:'Q1') ->> 'problem') is null);
update public.profiles set code_of_conduct_at = null where id = :'J';
update public.profiles set code_of_conduct_at = now() where id = :'J';
select pg_temp.chk('the profile''s old code-of-conduct box accepts the current version',
  exists (select 1 from public.agreement_acceptances where user_id = :'J' and agreement_id = :'coc2'));
select pg_temp.as_user(:'I');
select public.accept_agreement(:'coc2');
select public.accept_agreement(:'priv1');

-- Payments list, receipt numbers and coach refunds
select pg_temp.chk('payments get receipt numbers from 1001',
  (select min(receipt_no) >= 1001 and count(distinct receipt_no) = count(*) from public.payments));
select pg_temp.chk('payment list: a paid payment with no refund yet shows as paid',
  (select status = 'paid' and refunded_cents = 0 from public.payment_list where stripe_id = 'pi_k1'));
select public.record_refund(:'k1', 're_k1', 750, true);
select public.record_refund(:'k2', 're_k2', 1500, true);
select pg_temp.chk('...after the refunds are recorded: partly refunded and refunded',
  (select status = 'partly_refunded' and refunded_cents = 750 from public.payment_list where stripe_id = 'pi_k1')
  and (select status = 'refunded' from public.payment_list where stripe_id = 'pi_k2')
  and (select status = 'paid' from public.payment_list where stripe_id = 'pi_k3'));
select pg_temp.fails('a player cannot plan a refund',
  'select public.coach_refund_plan((select id from public.payments where stripe_id = ''pi_k3''), ' ||
  quote_literal(:'K') || ', 100)', 'Coaches only', 'postgres');
select pg_temp.fails('a refund cannot exceed what is left',
  'select public.coach_refund_plan((select id from public.payments where stripe_id = ''pi_k1''), ' ||
  quote_literal(:'D') || ', 800)', 'left to refund', 'postgres');
select pg_temp.chk('coach refund plan: refund the other $7.50 of the partly refunded payment',
  (select (r ->> 'payment_intent') = 'pi_k1' and (r ->> 'remaining')::int = 0
   from public.coach_refund_plan((select id from public.payments where stripe_id = 'pi_k1'), :'D', 750) r));
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_k1'), 're_k1b', 750);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_k1'), 're_k1b', 750);
select pg_temp.chk('...recorded once, and the payment is now fully refunded',
  (select count(*) = 1 from public.payments where stripe_id = 're_k1b')
  and (select status = 'refunded' and refunded_cents = 1500 from public.payment_list where stripe_id = 'pi_k1'));
select public.record_membership_invoice(:'K', null, 'in_k1', 6000, null, 'Monthly membership', 'pi_in_k1');
select public.record_refund_for_intent('pi_in_k1', 're_in_k1', 2000);
select pg_temp.chk('a refund of a membership invoice is found by its payment intent',
  (select status = 'partly_refunded' and refunded_cents = 2000 from public.payment_list where stripe_id = 'in_k1')
  and (select (r ->> 'payment_intent') = 'pi_in_k1' from public.coach_refund_plan((select id from public.payments where
    stripe_id = 'in_k1'), :'D', 4000) r));
select pg_temp.as_user(:'K');
set role authenticated;
select pg_temp.chk('players see only their own payments in the list',
  (select count(*) > 0 and bool_and(user_id = :'K') from public.payment_list));
reset role;

-- Members list for coaches
update public.profiles set birthday = date '1990-12-31', usaw_number = 'U123',
  usaw_expires = date '2027-08-31' where id = :'K';
insert into public.practices (id, title, starts_at, ends_at, opens_at) values
 ('d1000000-0000-0000-0000-000000000001', 'MLK Pool', now() - interval '10 days',
   now() - interval '10 days' + interval '2 hours', now() - interval '20 days'),
 ('d2000000-0000-0000-0000-000000000002', 'MLK Pool', now() - interval '12 days',
   now() - interval '12 days' + interval '2 hours', now() - interval '20 days'),
 ('d3000000-0000-0000-0000-000000000003', 'MLK Pool', now() - interval '200 days',
   now() - interval '200 days' + interval '2 hours', now() - interval '210 days');
insert into public.signups (practice_id, user_id, role, status, paid_via, no_show) values
 ('d1000000-0000-0000-0000-000000000001', :'K', 'field', 'confirmed', 'manual', false),
 ('d2000000-0000-0000-0000-000000000002', :'K', 'field', 'confirmed', 'manual', true),
 ('d3000000-0000-0000-0000-000000000003', :'K', 'field', 'confirmed', 'manual', false);
select pg_temp.as_user(:'K');
select pg_temp.fails('players cannot list members', 'select * from public.coach_members(90)', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.chk('members list: last 90 days of practices, cancels, late cancels and no-shows',
  (select practices = 1 and cancels = 3 and late_cancels = 2
    and no_shows = 1 from public.coach_members(90) where id = :'K'));
select pg_temp.chk('...all time includes older practices',
  (select practices = 2 from public.coach_members(null) where id = :'K'));
select pg_temp.chk('...with age as of Dec 31, USA Water Polo number, tier and sign-in method',
  (select age_dec31 = extract(year from now() at time zone 'America/Los_Angeles')::int - 1990 and usaw_number = 'U123'
          and tier_name = 'Drop In' and not tier_set and agreements_ok from public.coach_members(90) where id = :'K')
  and (select sign_in = 'google' and tier_name = 'Comp' and tier_set from public.coach_members(90) where id = :'I'));
select pg_temp.chk('...and flags players who have not accepted the latest agreements',
  (select not agreements_ok from public.coach_members(90) where id = :'A'));

-- Settings remember who changed them
select pg_temp.as_user(:'D');
set role authenticated;
update public.settings set hold_minutes = 35;
reset role;
select pg_temp.chk('settings record who changed them and when',
  (select updated_by = :'D' and updated_at > now() - interval '1 minute' from public.settings));

-- ---- 004: a refund never asks for more than is left ----------------------------
reset role;
\set L 14000000-0000-0000-0000-000000000014
\set R4 b4000000-0000-0000-0000-000000000004
\set R5 b5000000-0000-0000-0000-000000000005
\set R6 b6000000-0000-0000-0000-000000000006
\set R7 b7000000-0000-0000-0000-000000000007
insert into auth.users (id, email, raw_user_meta_data) values (:'L', 'lee@x.com', '{"full_name":"Lee Lam"}');
update public.profiles set code_of_conduct_at = now() where id = :'L';
insert into public.practices (id, title, starts_at, ends_at, opens_at, fee_cents) values
 (:'R4', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', now() - interval '1 hour', 1500),
 (:'R5', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours', now() - interval '1 hour', 1500),
 (:'R6', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', now() - interval '1 hour', 1500),
 (:'R7', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours', now() - interval '1 hour', 1500);
select pg_temp.as_user(:'L');
select public.accept_agreement(:'priv1');
select public.accept_agreement(:'waiver1', array[2, 1]);
select id as l4 from public.claim_spot(:'R4', 'field') \gset
select id as l5 from public.claim_spot(:'R5', 'field') \gset
select id as l6 from public.claim_spot(:'R6', 'field') \gset
select id as l7 from public.claim_spot(:'R7', 'field') \gset
reset role;
select pg_temp.chk('Lee holds four $15 spots',
  (select count(*) = 4 and min(amount_cents) = 1500 and max(amount_cents) = 1500
  and bool_and(status = 'pending') from public.signups where user_id = :'L'));
select public.confirm_paid(:'l4', 'pi_l4', 'cs_l4', 1500, null);
select public.confirm_paid(:'l5', 'pi_l5', 'cs_l5', 1500, null);
select public.confirm_paid(:'l6', 'pi_l6', 'cs_l6', 1500, null);
select public.confirm_paid(:'l7', 'pi_l7', 'cs_l7', 1500, null);
-- A coach refunds part of each payment from the Payments tab.
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l4'), 're_l4', 500);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l5'), 're_l5', 1000);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l6'), 're_l6', 1500);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l7'), 're_l7', 500);
select pg_temp.chk('a partial coach refund does not mark the signup refunded; a full one does',
  (select bool_and(refunded_at is null) from public.signups where id in (:'l4', :'l5', :'l7'))
  and (select refunded_at is not null and refund_status = 'refunded' from public.signups where id = :'l6'));
select public.record_refund_for_intent('pi_l4', 're_l4', 500);
select pg_temp.chk('the same refund arriving again from the webhook is recorded once',
  (select count(*) = 1 from public.payments where stripe_id = 're_l4')
    and (select refunded_at is null from public.signups where id = :'l4'));
select public.cancel_signup_db(:'l4', :'L') as r \gset
select pg_temp.chk('after a coach refunded $5, cancelling in time refunds the $10 left, not $15',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 1000);
select public.cancel_signup_db(:'l5', :'L') as r \gset
select pg_temp.chk('in the 50% window with $5 left, the refund is $5, not $7.50',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 500 and (:'r'::jsonb ->> 'pct')::int = 50);
select public.cancel_signup_db(:'l6', :'L') as r \gset
select pg_temp.chk('a payment the coach already refunded in full asks Stripe for nothing',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 0);
select public.cancel_practice_db(:'R7', :'D') as r \gset
select pg_temp.chk('cancelling a practice refunds only what is left of each payment',
  jsonb_array_length(:'r'::jsonb -> 'refunds') = 1 and (:'r'::jsonb -> 'refunds' -> 0 ->> 'amount')::int = 1000);
select pg_temp.chk('the browser cannot call refunded_so_far',
  not has_function_privilege('authenticated', 'public.refunded_so_far(text)', 'execute')
  and not has_function_privilege('anon', 'public.refunded_so_far(text)', 'execute'));

-- The browser cannot reach the internal functions
select pg_temp.as_user(:'K');
select pg_temp.fails('players cannot call pricing_for for someone else',
  'select public.pricing_for(' || quote_literal(:'H') || ', ' || quote_literal(:'Q1') || ')', 'permission denied');
select pg_temp.fails('players cannot call coach_refund_plan',
  'select public.coach_refund_plan(gen_random_uuid(), auth.uid(), 1)', 'permission denied');
select pg_temp.fails('players cannot record refunds',
  'select public.record_payment_refund(gen_random_uuid(), ''re_x'', 1)', 'permission denied');
select pg_temp.fails('players cannot set their own tier',
  'update public.profiles set tier_id = ' || quote_literal(:'t_comp') || ' where id = auth.uid()', 'permission denied');
select pg_temp.fails('players cannot add tiers', 'insert into public.tiers (name) values (''VIP'')',
  'row-level security');
select pg_temp.fails('signed-out visitors cannot sign up',
  'select public.claim_spot(' || quote_literal(:'Q1') || ', ''field'')', 'permission denied', 'anon');

-- ---- 005: TeamUp's rules (James, Dec 12) ------------------------------------
reset role;
update public.settings set opens_hours = 168, cancel_hours = 2, full_refund_hours = 2, late_refund_pct = 0,
  promo_hold_minutes = 30, auto_promote_hours = 3, quiet_start = '20:00', quiet_end = '09:00';
select pg_temp.chk('005: James''s defaults: 7-day opening, 2-hour cutoff, no late refund, 30-minute claim, 3-hour'
    ' auto-promote',
  (select string_agg(column_name || '=' || column_default, ',' order by column_name) from information_schema.columns
   where table_schema = 'public' and table_name = 'settings'
     and column_name in ('opens_hours', 'cancel_hours', 'full_refund_hours', 'late_refund_pct', 'promo_hold_minutes',
       'auto_promote_hours'))
  = 'auto_promote_hours=3,cancel_hours=2,full_refund_hours=2,late_refund_pct=0,opens_hours=168,promo_hold_minutes=30');

-- Quiet hours (8 PM - 9 AM Pacific) do not count
select pg_temp.chk('005: a 30-minute claim window opened at 7:50 PM pauses overnight and ends at 9:20 AM',
  public.shift_counting(timestamptz '2027-01-12 19:50-08', 30) = timestamptz '2027-01-13 09:20-08');
select pg_temp.chk('...one opened at 10 PM runs 9:00-9:30 AM; one opened at 6 PM ends at 6:30 PM',
  public.shift_counting(timestamptz '2027-01-12 22:00-08', 30) = timestamptz '2027-01-13 09:30-08'
  and public.shift_counting(timestamptz '2027-01-12 18:00-08', 30) = timestamptz '2027-01-12 18:30-08');
select pg_temp.chk('...across the spring clock change it still ends at 9:20 AM local',
  public.shift_counting(timestamptz '2027-03-13 19:50-08', 30) = timestamptz '2027-03-14 09:20-07');
select pg_temp.chk('005: 2 hours before a 9:30 AM start is 6:30 PM the day before; before 6:45 PM it is 4:45 PM',
  public.shift_counting(timestamptz '2027-01-13 09:30-08', -120) = timestamptz '2027-01-12 18:30-08'
  and public.shift_counting(timestamptz '2027-01-12 18:45-08', -120) = timestamptz '2027-01-12 16:45-08');
select pg_temp.chk('...and counting_minutes measures it back',
  public.counting_minutes(timestamptz '2027-01-12 18:30-08', timestamptz '2027-01-13 09:30-08') = 120);

\set M1 91000000-0000-0000-0000-000000000001
insert into public.practices (id, title, starts_at, ends_at) values
 (:'M1', 'CCSF', timestamptz '2099-01-13 09:30-08', timestamptz '2099-01-13 11:00-08');
select pg_temp.chk('005: a new 9:30 AM practice opens 7 days before; full refund until 6:30 PM the day before, nothing'
    ' after',
  (select opens_at = starts_at - interval '7 days' and cancel_by = timestamptz '2099-01-12 18:30-08'
          and full_refund_by = cancel_by and late_refund_pct = 0
            and fee_cents = 1500 from public.practices where id = :'M1'));
update public.practices set starts_at = timestamptz '2099-01-13 18:45-08',
  ends_at = timestamptz '2099-01-13 20:30-08' where id = :'M1';
select pg_temp.chk('...moved to 6:45 PM, its cutoff becomes 4:45 PM the same day',
  (select cancel_by = timestamptz '2099-01-13 16:45-08' and full_refund_by = cancel_by
    and opens_at = starts_at - interval '7 days'
   from public.practices where id = :'M1'));

-- Players for this section: a payer, a paid member, a Complimentary player, one with credits, one buying the annual
-- plan
\set U1 f1000000-0000-0000-0000-000000000001
\set U2 f2000000-0000-0000-0000-000000000002
\set U3 f3000000-0000-0000-0000-000000000003
\set U4 f4000000-0000-0000-0000-000000000004
\set U5 f5000000-0000-0000-0000-000000000005
insert into auth.users (id, email, raw_user_meta_data) values
 (:'U1', 'pat@x.com', '{"full_name":"Pat Payer"}'), (:'U2', 'mo@x.com', '{"full_name":"Mo Member"}'),
 (:'U3', 'cy@x.com', '{"full_name":"Cy Comp"}'), (:'U4', 'cri@x.com', '{"full_name":"Cri Credits"}'),
 (:'U5', 'ann@x.com', '{"full_name":"Ann Annual"}');
update public.profiles set code_of_conduct_at = now() where id in (:'U1', :'U2', :'U3', :'U4', :'U5');
insert into public.agreement_acceptances (user_id, agreement_id)
  select id, :'waiver1' from public.profiles where id in (:'U1', :'U2', :'U3', :'U4', :'U5') on conflict do nothing;
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values (:'U2', '11111111-1111-1111-1111-111111111111', 'sub_mo', 'active', now() + interval '30 days');
select pg_temp.as_user(:'D');
select public.coach_set_complimentary(:'U3', true, 'Financial aid');

-- Profile: every field required, confirmed by the player
select pg_temp.as_user(:'U1');
update public.profiles set pronouns = null, profile_confirmed_at = null where id = :'U1';
select pg_temp.chk('005: signups stay blocked while a required field is missing',
  (public.my_price(:'Q1') ->> 'problem') like '%missing: pronouns%');
select pg_temp.fails('005: confirming details with a field missing is refused',
  'select public.confirm_my_profile(''{"phone": "415 555"}''::jsonb)', 'Please fill in: phone number, pronouns');
select pg_temp.fails('...an odd USA Water Polo number is refused',
  'select public.confirm_my_profile(''{"pronouns": "they/them", "usaw_number": "-12"}''::jsonb)',
  'USA Water Polo number (6 or 7 digits)');
select pg_temp.chk('035: the marketing question is not required (every test profile leaves it blank)',
  (select marketing_preference is null from public.profiles where id = :'U1')
  and not ('marketing preference' = any (public.profile_missing(:'U1'))));
select pg_temp.fails('...but a tab opened before the change can still send it (refused only for the missing field)',
  'select public.confirm_my_profile(''{"marketing_preference": "No"}''::jsonb)', 'Please fill in: pronouns.');
select pg_temp.fails('...and unknown fields are refused',
  'select public.confirm_my_profile(''{"role": "coach"}''::jsonb)', 'Unknown profile field');
update public.profiles set pronouns = 'they/them', usaw_number = '1234567', phone = '4155550100' where id = :'U1';
select pg_temp.chk('...a complete profile still has to be confirmed',
  (public.my_price(:'Q1') ->> 'problem') like 'Confirm your details%');
select pg_temp.chk('...confirming it records when',
  (select profile_confirmed_at is not null from
    public.confirm_my_profile('{"usaw_number": "123456", "medical_notes": "asthma"}'::jsonb)));
select pg_temp.chk('...and clears the way', (public.my_price(:'Q1') ->> 'problem') is null);
select pg_temp.fails('players cannot mark their own details confirmed',
  'update public.profiles set profile_confirmed_at = now() where id = auth.uid()', 'permission denied');
select pg_temp.fails('005: the USA Water Polo number and expiry are required',
  'select public.confirm_my_profile(''{"usaw_expires": ""}''::jsonb)', 'USA Water Polo membership expiry date');
update public.profiles set usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'U1';
select pg_temp.chk('005: an expiry before the practice warns but does not block',
  (public.my_price(:'Q1') ->> 'problem') is null
  and (public.my_price(:'Q1') ->> 'warning') =
    'Your USA Water Polo membership expires before this practice. Renew it, or register for a trial at least two days'
      ' before, so you''re covered.');
select pg_temp.as_user(:'U2');
set role authenticated;
select count(*) as comp_plans_seen from public.plans where billing = 'coach' \gset
select count(*) as others_profiles from public.profiles where id = :'U1' \gset
reset role;
select pg_temp.chk('005: players do not see the Complimentary plan, or anyone else''s profile (medical notes, address)',
  :comp_plans_seen = 0 and :others_profiles = 0);

-- Session types and who pays for them
\set OC 93000000-0000-0000-0000-000000000003
\set BC 94000000-0000-0000-0000-000000000004
insert into public.practices (id, kind, name, title, starts_at, ends_at, field_cap, goalie_cap, opens_at,
  cancel_by) values
 (:'OC', 'olympic_club', 'Olympic Club', 'Olympic Club', now() + interval '2 days', now() + interval '2 days 2 hours',
   13, 0,
  now() - interval '1 hour', now() + interval '1 day');
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap, opens_at,
  cancel_by) values
 (:'BC', 'bootcamp', 'Beginner bootcamp', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours',
   3000, 10, 0,
  now() - interval '1 hour', now() + interval '2 days');
select pg_temp.chk('005: Olympic Club costs $20 unless a coach sets another price',
  (select fee_cents = 2000 from public.practices where id = :'OC'));
select pg_temp.fails('005: a bootcamp needs a price',
  'insert into public.practices (kind, title, starts_at, ends_at) values (''bootcamp'', ''MLK'', now() + interval ''5'
    ' days'', now() + interval ''5 days 2 hours'')', 'Set a price', 'postgres');
select pg_temp.chk('005: Complimentary covers practices, Olympic Club and bootcamps, but not events',
  public.pricing_for(:'U3', :'Q2') ->> 'via' = 'comp' and public.pricing_for(:'U3', :'OC') ->> 'via' = 'comp'
  and public.pricing_for(:'U3', :'BC') ->> 'via' = 'comp' and public.pricing_for(:'U3', :'E1') ->> 'via' = 'stripe');
select pg_temp.chk('005: a paid membership covers practices only: Olympic Club and bootcamps are paid',
  public.pricing_for(:'U2', :'Q2') ->> 'via' = 'membership' and (public.pricing_for(:'U2',
    :'OC') ->> 'amount')::int = 2000
  and public.pricing_for(:'U2', :'BC') ->> 'via' = 'stripe');
select pg_temp.as_user(:'U1');
select pg_temp.fails('players cannot give Complimentary',
  'select public.coach_set_complimentary(auth.uid(), true, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.fails('005: Complimentary is refused while a paid membership runs',
  'select public.coach_set_complimentary(' || quote_literal(:'U2') || ', true, '''')', 'paid membership until');

-- Practice credits (a TeamUp class pack)
select pg_temp.as_user(:'U1');
select pg_temp.fails('players cannot give themselves credits',
  'select public.coach_grant_credits(auth.uid(), ''{bootcamp}'', 4, null, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select id as cr1 from public.coach_grant_credits(:'U4', '{bootcamp}', 2, null, 'Bootcamp 4-pack') \gset
select pg_temp.chk('005: bootcamp credits pay for a bootcamp, not Olympic Club',
  public.pricing_for(:'U4', :'BC') ->> 'via' = 'credit' and public.pricing_for(:'U4', :'OC') ->> 'via' = 'stripe');
select pg_temp.as_user(:'U4');
select id as c4a from public.claim_spot(:'BC', 'field') \gset
select pg_temp.chk('...signing up uses one: confirmed, no charge, one left',
  (select status = 'confirmed' and paid_via = 'credit' and credit_id = :'cr1'
    and amount_cents = 0 from public.signups where id = :'c4a')
  and public.credits_left(:'cr1') = 1 and (public.my_membership() -> 'credits' -> 0 ->> 'left')::int = 1);
select public.cancel_signup_db(:'c4a', :'U4');
select pg_temp.chk('...cancelling in time gives it back', public.credits_left(:'cr1') = 2);
select id as c4b from public.claim_spot(:'BC', 'field') \gset
update public.practices set cancel_by = now() - interval '1 minute',
  full_refund_by = now() - interval '1 minute' where id = :'BC';
select pg_temp.chk('...a late cancel', (public.cancel_signup_db(:'c4b', :'U4') ->> 'pct')::int = 0);
select pg_temp.chk('...uses it up', public.credits_left(:'cr1') = 1);
select pg_temp.fails('players cannot list credits', 'select * from public.coach_member_credits(auth.uid())',
  'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.chk('005: coaches see each credit with how many are left',
  (select left_count = 1 and granted = 2 and kinds = '{bootcamp}'
    and note = 'Bootcamp 4-pack' from public.coach_member_credits(:'U4') where id = :'cr1'));
select id as cr2 from public.coach_grant_credits(:'U4', '{practice}', 1,
  (now() at time zone 'America/Los_Angeles')::date - 1, 'expired') \gset
select pg_temp.chk('005: expired credits are not used', public.pricing_for(:'U4', :'Q2') ->> 'via' = 'stripe');
select public.coach_revoke_credits(:'cr1');
select public.coach_revoke_credits(:'cr2');
select pg_temp.chk('005: a coach can take back unused credits; used ones stay in the history',
  public.credits_left(:'cr1') = 0 and (select granted = 1 from public.credits where id = :'cr1')
  and not exists (select 1 from public.credits where id = :'cr2'));

-- The waitlist: line order, 30-minute claims, automatic promotion more than 3 hours out
\set WL 95000000-0000-0000-0000-000000000005
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WL', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 1, 0, now() - interval '1 hour',
   now() + interval '1 day');
select pg_temp.as_user(:'U3');
select id as wl_holder from public.claim_spot(:'WL', 'field') \gset
select pg_temp.as_user(:'U1');
select id as wl_payer from public.claim_spot(:'WL', 'field') \gset
select pg_temp.as_user(:'U2');
select id as wl_member from public.claim_spot(:'WL', 'field') \gset
select pg_temp.chk('005: full practice: the payer is first on the waitlist, the member second',
  (select string_agg(status::text, ',' order by created_at) from public.signups where id in (:'wl_holder', :'wl_payer',
    :'wl_member'))
  = 'confirmed,waitlist,waitlist');
select public.cancel_signup_db(:'wl_holder', :'U3');
select pg_temp.chk('005: a spot opens: the payer keeps their place and gets 30 counting minutes to pay; the member'
    ' waits',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at = least(public.shift_counting(promoted_at,
    30), (select starts_at from public.practices where id = :'WL'))
   from public.signups where id = :'wl_payer')
  and (select status = 'waitlist' from public.signups where id = :'wl_member'));
select pg_temp.chk('...with an email to pay and claim it',
  exists (select 1 from public.email_outbox where user_id = :'U1' and kind = 'promoted'
    and body like '%claim it and pay by%' and body like '%#practice-' || :'WL' || '%'));
update public.signups set hold_expires_at = now() - interval '1 second' where id = :'wl_payer';
select public.expire_holds();
select pg_temp.chk('005: the claim runs out: more than 3 hours before, the member is signed up straight away',
  (select status = 'cancelled' and cancel_reason = 'expired' from public.signups where id = :'wl_payer')
  and (select status = 'confirmed' and paid_via = 'membership' from public.signups where id = :'wl_member')
  and exists (select 1 from public.email_outbox where user_id = :'U2' and subject like 'You''re in:%'));

\set WN 96000000-0000-0000-0000-000000000006
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WN', 'MLK Pool', now() + interval '2 hours', now() + interval '4 hours', 1, 0, now() - interval '1 day',
   now() + interval '1 hour');
select pg_temp.as_user(:'U3');
select id as wn_holder from public.claim_spot(:'WN', 'field') \gset
select pg_temp.as_user(:'U2');
select id as wn_member from public.claim_spot(:'WN', 'field') \gset
select public.cancel_signup_db(:'wn_holder', :'U3');
select pg_temp.chk('005: inside 3 hours even a covered member gets a claim window, ending no later than the start',
  (select status = 'pending' and amount_cents = 0
    and hold_expires_at <= (select starts_at from public.practices where id = :'WN')
   from public.signups where id = :'wn_member'));
select pg_temp.as_user(:'U1');
select pg_temp.fails('...nobody else can claim it',
  'select public.claim_held_spot(' || quote_literal(:'wn_member') || ')', 'not found');
select pg_temp.as_user(:'U2');
select pg_temp.chk('...the member claims it without paying',
  (select status = 'confirmed' and paid_via = 'membership' from public.claim_held_spot(:'wn_member')));
select pg_temp.as_user(:'U1');
select id as oc_payer from public.claim_spot(:'OC', 'field') \gset
select pg_temp.fails('005: someone who has to pay cannot claim without paying',
  'select public.claim_held_spot(' || quote_literal(:'oc_payer') || ')', 'needs payment');
select pg_temp.as_user(:'D');
select pg_temp.chk('005: coaches see the USA Water Polo warning on that signup',
  (select warning like '%expires before this session%' from public.coach_usaw_warnings(array[:'OC']::uuid[]) where
    signup_id = :'oc_payer'));
update public.profiles set usaw_expires = date '2099-12-31' where id = :'U1';
select pg_temp.as_user(:'D');
select pg_temp.fails('005: a session''s type is locked once players sign up',
  'update public.practices set kind = ''practice'' where id = ' || quote_literal(:'OC'), 'locked', 'postgres');

\set WS 97000000-0000-0000-0000-000000000007
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WS', 'MLK Pool', now() - interval '10 minutes', now() + interval '1 hour', 1, 0, now() - interval '1 day',
   now() - interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'WS', :'U3', 'field', 'confirmed',
  'comp');
insert into public.signups (practice_id, user_id, role, status) values (:'WS', :'U1', 'field', 'waitlist');
select public.cancel_signup_db((select id from public.signups where practice_id = :'WS' and user_id = :'U3'), :'U3');
select pg_temp.chk('005: nobody is promoted once the session has started',
  (select status = 'waitlist' from public.signups where practice_id = :'WS' and user_id = :'U1'));

-- Refunds: full until 2 hours before, nothing after
\set RF 98000000-0000-0000-0000-000000000008
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'RF', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 5, 0, now() - interval '1 hour');
select pg_temp.as_user(:'U1');
select id as rf1 from public.claim_spot(:'RF', 'field') \gset
select public.confirm_paid(:'rf1', 'pi_rf1', 'cs_rf1', 1500, null);
select pg_temp.chk('005: cancelling more than 2 hours before refunds in full',
  (public.cancel_signup_db(:'rf1', :'U1') ->> 'amount')::int = 1500);
select id as rf2 from public.claim_spot(:'RF', 'field') \gset
select public.confirm_paid(:'rf2', 'pi_rf2', 'cs_rf2', 1500, null);
update public.practices set starts_at = now() + interval '90 minutes', ends_at = now() + interval '3 hours',
  cancel_by = now() - interval '1 minute', full_refund_by = now() - interval '1 minute' where id = :'RF';
select pg_temp.chk('...and inside 2 hours it is a late cancel with no refund',
  (select (r ->> 'refund')::boolean = false and (r ->> 'pct')::int = 0
    and (r ->> 'late')::boolean from public.cancel_signup_db(:'rf2', :'U1') r));

-- The annual plan: one payment for 365 days; a renewal starts when the current one ends
\set AN 22222222-2222-2222-2222-222222222222
select pg_temp.fails('005: a one-payment plan needs a length',
  'insert into public.plans (name, amount_cents, interval, billing) values (''Bad'', 100, ''year'', ''once'')',
  'plans_once_duration', 'postgres');
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month, billing, duration_days)
  values (:'AN', 'Annual', 60000, 'year', 1, 8, 'once', 365);
select pg_temp.chk('005: someone without a membership can buy the annual plan, starting now',
  (select terms ->> 'problem' is null and terms ->> 'starts_at' is null from public.membership_purchase_terms(:'U5',
    :'AN') terms));
select pg_temp.chk('...paying for it is recorded',
  (public.record_membership_once(:'U5', null, :'AN', 'cs_an1', 'pi_an1', 60000, 'https://r/1') ->> 'ok')::boolean);
select pg_temp.chk('...as a 365-day membership that does not renew, with the payment',
  (select status = 'active' and source = 'once' and cancel_at_period_end and stripe_subscription_id is null
              and current_period_end between now() + interval '364 days' and now() + interval '366 days'
       from public.memberships where user_id = :'U5')
  and exists (select 1 from public.payments where stripe_id = 'pi_an1' and kind = 'membership'
    and amount_cents = 60000));
select pg_temp.chk('...the same payment twice changes nothing',
  (public.record_membership_once(:'U5', null, :'AN', 'cs_an1', 'pi_an1', 60000, null) ->> 'already')::boolean);
select pg_temp.chk('...it covers 8 practices a month', public.pricing_for(:'U5', :'R7') ->> 'via' = 'membership');
select current_period_end as an_end from public.memberships where user_id = :'U5' \gset
select pg_temp.chk('005: renewing early (annual or monthly) starts when the current membership ends',
  (public.membership_purchase_terms(:'U5', :'AN') ->> 'starts_at')::timestamptz = :'an_end'::timestamptz
  and (public.membership_purchase_terms(:'U5',
    '11111111-1111-1111-1111-111111111111') ->> 'starts_at')::timestamptz = :'an_end'::timestamptz);
select public.record_membership_once(:'U5', null, :'AN', 'cs_an2', 'pi_an2', 60000, null);
select pg_temp.chk('...the renewal adds 365 days to the end',
  (select current_period_end = :'an_end'::timestamptz + interval '365 days' from public.memberships where user_id =
  :'U5'));
select pg_temp.chk('005: Complimentary players and Stripe members cannot buy another membership',
  public.membership_purchase_terms(:'U3', :'AN') ->> 'problem' like '%Complimentary%'
  and public.membership_purchase_terms(:'U2', :'AN') ->> 'problem' like '%Manage billing%');
select pg_temp.chk('...a payment for one anyway is refused (and refunded by the webhook)',
  (public.record_membership_once(:'U2', null, :'AN', 'cs_an3', 'pi_an3', 60000, null) ->> 'reason') = 'conflict');
update public.memberships set current_period_end = now() + interval '10 days', reminded_at = null where user_id = :'U5';
select pg_temp.chk('005: 14 days before it ends, a renewal reminder is queued',
  public.queue_membership_reminders() >= 1);
select pg_temp.chk('...once',
  exists (select 1 from public.email_outbox where user_id = :'U5' and kind = 'membership_ending')
  and public.queue_membership_reminders() = 0);

-- Coaches see it all
select pg_temp.as_user(:'D');
select pg_temp.chk('005: Members tab shows Complimentary, credits, address and medical notes',
  (select complimentary and membership_plan = 'Complimentary' from public.coach_members(90) where id = :'U3')
  and (select medical_notes = 'asthma' and profile_confirmed_at is not null
    and city = 'San Francisco' from public.coach_members(90) where id = :'U1')
  and (select credits_left = 0 from public.coach_members(90) where id = :'U4'));
select public.coach_set_complimentary(:'U3', false, 'Aid ended');
select pg_temp.chk('...and can end Complimentary', not public.member_covers(:'U3', now()) and public.pricing_for(:'U3',
  :'Q2') ->> 'via' = 'stripe');
select public.coach_set_blocked(:'U4', true, 'test');
select pg_temp.chk('005: a coach can block and unblock someone', public.pricing_for(:'U4',
  :'Q2') ->> 'via' = 'blocked');
select public.coach_set_blocked(:'U4', false, '');

select pg_temp.as_user(:'U2');
select public.confirm_my_profile('{"gender": "Non-binary, Two-Spirit, my own words", "pronouns": "she/her,'
    ' they/them"}');
select pg_temp.chk('005: gender and pronouns take several choices and the player''s own words',
  (select gender = 'Non-binary, Two-Spirit, my own words' and pronouns = 'she/her, they/them'
    and profile_confirmed_at is not null
   from public.profiles where id = :'U2'));
select pg_temp.fails('...an empty answer is refused ("Prefer not to answer" is always a choice)',
  'select public.confirm_my_profile(''{"pronouns": " "}'')', 'pronouns');
reset role;

-- ---- 006: moving over from TeamUp (made-up rows in the exact shape of TeamUp's exports) -------------------------
reset role;
insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing, sort)
  values ('Quarterly', 16500, 'month', 3, 8, 'subscription', 2);
select pg_temp.as_user(:'D');
-- The 18 customer columns that start every Customer Memberships and All Attendances row.
create function pg_temp.cust(p_name text, p_email text, p_gender text default 'Woman',
  p_pronouns text default 'she/her')
returns jsonb language sql as $$
  select jsonb_build_object('Customer', p_name, 'Email', p_email, 'USAWP #', '', 'Gender', p_gender, 'Pronouns',
    p_pronouns,
    'Address Line 1', '5701 3rd St', 'Address Line 2', '', 'City', 'San Francisco', 'Region', 'CA', 'Postcode', '94124',
    'Country', 'United States', 'Marketing Preference', '', 'Phone', '4155550199', 'Gender (binary)', '',
    'Date of birth', '1991-03-04', 'Emergency Contact Name', 'Em Contact', 'Emergency Contact Phone', 'call my mum',
    'Emergency Contact Relationship', 'Sibling')
$$;
create function pg_temp.d(p_days int) returns text language sql as $$
  select to_char((now() at time zone 'America/Los_Angeles')::date + p_days, 'YYYY-MM-DD') $$;
grant execute on function pg_temp.cust(text, text, text, text), pg_temp.d(int) to public;

-- FP is 6 days out because no earlier test puts a practice on that day. Earlier practices start at now() + N days,
-- so at the time of day the tests run; on a shared day, an evening run puts one beside 6:45 PM and the import
-- matches it instead of FP.
\set FP a9100000-0000-0000-0000-000000000001
\set BP a9200000-0000-0000-0000-000000000002
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'FP', 'MLK Pool',
   ((now() at time zone 'America/Los_Angeles')::date + 6 + time '18:45') at time zone 'America/Los_Angeles',
                     ((now() at time zone 'America/Los_Angeles')::date + 6 + time '20:30') at time zone
                       'America/Los_Angeles', 1, 1);
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BP', 'bootcamp', 'Beginner bootcamp', 'MLK Pool',
  ((now() at time zone 'America/Los_Angeles')::date + 4 + time '10:00') at time zone 'America/Los_Angeles',
  ((now() at time zone 'America/Los_Angeles')::date + 4 + time '11:30') at time zone 'America/Los_Angeles', 3000, 10,
    0);
\set BP2 a9200000-0000-0000-0000-000000000003
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BP2', 'bootcamp', 'Beginner bootcamp', 'MLK Pool',
  ((now() at time zone 'America/Los_Angeles')::date + 6 + time '10:00') at time zone 'America/Los_Angeles',
  ((now() at time zone 'America/Los_Angeles')::date + 6 + time '11:30') at time zone 'America/Los_Angeles', 3000, 10,
    0);
select pg_temp.chk('006 setup: FP is the only practice on its day, so the import cannot match an earlier test''s'
    ' practice whatever the time',
  not exists (select 1 from public.practices where kind = 'practice' and not cancelled and id <> :'FP'
              and (starts_at at time zone 'America/Los_Angeles')::date = (now() at time zone
                'America/Los_Angeles')::date + 6));

select pg_temp.as_user(:'K');
select pg_temp.fails('006: players cannot import TeamUp data',
  'select public.coach_teamup_import(''customer_list'', ''[]''::jsonb)', 'Coaches only');
select pg_temp.as_user(:'D');
select public.coach_teamup_import_begin('[{"kind":"customer_list","file":"customer-list.csv","row_count":1,'
    '"chunk_count":1}]'::jsonb) as staged_run \gset
select pg_temp.chk('006: staged TeamUp customer row is not published before publication',
  (select count(*) = 0 from teamup.customers where email = 'staged-teamup@example.test'));
select public.coach_teamup_import_chunk(:'staged_run', 'customer_list', 0,
  '[{"Full Name":"Staged Person","Email":"staged-teamup@example.test"}]'::jsonb, 'customer-list.csv') as staged_chunk;
select pg_temp.fails('006: replayed TeamUp chunk with different rows is refused',
  'select public.coach_teamup_import_chunk(' || quote_literal(:'staged_run') ||
    ', ''customer_list'', 0, ''[{"Full Name":"Changed Person","Email":"staged-teamup@example.test"}]''::jsonb,'
      ' ''customer-list.csv'')',
  'has different rows');
select pg_temp.chk('006: staged TeamUp replay leaves the live customer out',
  (select count(*) = 0 from teamup.customers where email = 'staged-teamup@example.test'));
select public.coach_teamup_import_publish(:'staged_run') as staged_publish \gset
select pg_temp.chk('006: staged TeamUp publish adds the customer in one transaction',
  (select count(*) = 1 from teamup.customers where email = 'staged-teamup@example.test'));
select pg_temp.chk('006: replaying TeamUp publication is acknowledged',
  ((select public.coach_teamup_import_publish(:'staged_run') ->> 'already') = 'true'));
delete from teamup.customers where email = 'staged-teamup@example.test';
select pg_temp.as_user(:'D');
select pg_temp.fails('006: players cannot read the TeamUp tables', 'select count(*) from teamup.customers',
  'permission denied');
select pg_temp.as_user(:'D');
select pg_temp.fails('006: a file with the wrong columns is refused',
  'select public.coach_teamup_import(''memberships'', ''[{"Customer": "x", "Email": "x@y.z"}]''::jsonb, true)',
    'no "Membership" column');

-- Customer List (the master list, including people without an email)
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Tess Teamup', 'Email', ' Tess@Example.com ', 'USAWP #', '123456', 'Gender', 'Female',
    'Pronouns', 'she/her', 'Marketing Preference', '', 'Date of birth', '1990-05-01', 'Date of Birth', '1990-05-01',
    'Phone Number', '4155550111', 'Address Line 1', '1 Pool St', 'Address Line 2', '', 'City', 'San Francisco',
      'Region', 'CA',
    'Postcode', '94124', 'Country', 'United States', 'Registration Blocked', 'No', 'Failed Payments', 'No', 'Status',
      'converted',
    'Account Claimed', 'Yes', 'Customer Issues', 'USAWP 2022, COVID vaccinated 2021-04-01; Booster 2022-01-10',
    'Emergency Contact Name', 'Ed', 'Emergency Contact Relationship', 'Partner', 'Emergency Contact Phone',
      '4155550112',
    '# Events with Registered or Attended Status', '12', 'Total Spend', '$60.00'),
  jsonb_build_object('Full Name', 'Nora Noemail', 'Email', '', 'Date of birth',
    (now()::date - interval '15 years')::date::text, 'Phone Number', '415555013',
    'Registration Blocked', 'No', 'Failed Payments', 'No', 'USAWP #', '-12'),
  jsonb_build_object('Full Name', 'Nora  Noemail', 'Email', '', 'Date of birth', '1985-01-01', 'Phone Number',
    '4155550140',
    'Registration Blocked', 'No', 'Failed Payments', 'No'),
  jsonb_build_object('Full Name', 'Hal Hidden', 'Email', '', 'Date of birth', '1980-02-02', 'Phone Number',
    '4155550150',
    'Registration Blocked', 'No', 'Failed Payments', 'No'),
  jsonb_build_object('Full Name', 'Fay Failing', 'Email', 'fay@example.com', 'Registration Blocked', 'No',
    'Failed Payments', 'Yes'),
  jsonb_build_object('Full Name', 'Bob Blocked', 'Email', 'bob@example.com', 'Registration Blocked', 'Yes',
    'Failed Payments', 'No')
), true, 'customer_list.csv');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Nora Noemail', 'Email', '', 'Date of birth',
    (now()::date - interval '15 years')::date::text, 'Phone Number', '415555013',
    'Registration Blocked', 'No', 'Failed Payments', 'No')), true, 'customer_list.csv');
select pg_temp.chk('006: Customer List: one person per email, people without one kept once each (importing again adds'
    ' nobody)',
  (select count(*) = 6 and count(*) filter (where email is null) = 3 from teamup.customers));
select pg_temp.chk('...emails are lower-cased and trimmed; TeamUp''s binary gender column is not kept; COVID and'
    ' booster notes are dropped',
  (select email = 'tess@example.com' and gender is null and notes = 'USAWP 2022' and total_spend_cents = 6000
   from teamup.customers where name = 'Tess Teamup'));

-- Customer Memberships
select public.coach_teamup_import('memberships', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'TESS@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'cancelled', 'Start Date', '2023-01-05', 'Renewal Date', '', 'Expiration Date', '', 'Processor',
      'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Membership', 'Tsunami Waitlist', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2024-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', ''),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'active', 'Start Date', pg_temp.d(-10), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring', 'Type', 'recurring plan',
    'Status', 'upgraded', 'Start Date', '2024-02-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring',
    'Type', 'recurring plan', 'Status', 'active', 'Start Date', pg_temp.d(-100), 'Renewal Date', '', 'Expiration Date',
      '', 'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Ann Annual', 'annt@example.com') || jsonb_build_object('Membership', 'Annual Membership - Bills Once',
    'Type', 'prepaid',
    'Status', 'active', 'Start Date', pg_temp.d(-200), 'Renewal Date', '', 'Expiration Date', pg_temp.d(165),
      'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Membership',
    '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Type', 'pack',
    'Status', 'active', 'Start Date', pg_temp.d(-30), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Complimentary Membership', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', '',
      'Other Active Memberships', 'Tsunami Member'),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Tsunami Member', 'Type', 'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', ''),
  pg_temp.cust('Fay Failing', 'fay@example.com') || jsonb_build_object('Membership', 'Monthly Membership - Recurring',
    'Type', 'recurring plan',
    'Status', 'active', 'Start Date', '2022-06-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Hal Hidden', 'hal@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Monthly Membership - Recurring', 'Type', 'recurring plan',
    'Status', 'completed', 'Start Date', '2021-06-01', 'Renewal Date', '', 'Expiration Date', '2021-12-01',
      'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Bob Blocked', 'bob@example.com', 'Man', 'he/him') || jsonb_build_object('Membership', 'Tsunami Member',
    'Type', 'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '2122-01-01', 'Processor',
      '', 'Other Active Memberships', '')
), true, 'customer_memberships.csv');
select pg_temp.chk('006: Customer Memberships: gender and other details fill in, blanks never wipe a value; people are'
    ' matched on email whatever the case',
  (select gender = 'Woman' and usaw_number = '123456'
    and in_customer_list from teamup.customers where email = 'tess@example.com')
  and (select count(*) = 12 from teamup.customers) and (select count(*) = 12 from teamup.memberships));

-- All Attendances (past history and future registrations), Invoices, Account Credits
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-04', 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Attended'),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-06', 'Time', '7 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'No show'),
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', pg_temp.d(6), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Registered'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', pg_temp.d(6), 'Time', '7 p.m.',
    'Class Type', 'Goalie - Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Registered'),
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com') || jsonb_build_object('Date', pg_temp.d(5), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'CCSF', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      'Quarterly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Registered'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-20), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-13), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(4), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Registered')
), true, 'attendances.csv');
select public.coach_teamup_sync();
select public.coach_teamup_import('invoices', jsonb_build_array(
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2025-11-04', 'Total', '$15.00', 'Payment date',
    '2025-11-04T10:00:00-08:00', 'Customer', 'Tess Teamup',
    'Email', 'tess@example.com', 'Customer Membership', '', 'Description',
      'Class Registration: Water Polo Practice (Nov 4)', 'Refunds', '$0.00', 'Refund Date', ''),
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$45.00', 'Payment date',
    '2026-10-01T09:00:00-07:00', 'Customer', 'Fay Failing',
    'Email', 'fay@example.com', 'Customer Membership', 'Monthly Membership - Recurring', 'Description',
      'Membership Purchase: Monthly Membership - Recurring', 'Refunds', '', 'Refund Date', ''),
  jsonb_build_object('Status', 'Failed', 'Invoice date', '2026-11-01', 'Total', '$45.00', 'Payment date', '',
    'Customer', 'Fay Failing',
    'Email', 'fay@example.com', 'Customer Membership', 'Monthly Membership - Recurring', 'Description',
      'Membership Purchase: Monthly Membership - Recurring', 'Refunds', '', 'Refund Date', '')
), true, 'invoices.csv');
select public.coach_teamup_import('account_credits', jsonb_build_array(
  jsonb_build_object('Customer', 'Tess Teamup', 'Email', 'tess@example.com', 'Created', '2025-01-01', 'Amount',
    '$10.00', 'Balance', '$10.00', 'Memo', 'Pool closed')
), true, 'account_credits.csv');
select pg_temp.chk('006: TeamUp times are read in Pacific time ("6:45 p.m.", "7 p.m.") and money in cents',
  (select starts_at = timestamptz '2025-11-04 18:45-08' from teamup.attendances where email = 'tess@example.com'
    and status = 'attended')
  and (select starts_at = timestamptz '2025-11-06 19:00-08' from teamup.attendances where email = 'tess@example.com'
    and status = 'no show')
  and (select total_cents = 1500
    and payment_at = timestamptz '2025-11-04 10:00-08' from teamup.invoices where email = 'tess@example.com'));
select pg_temp.chk('006: future registrations are matched to the session here (a TeamUp goalie class listed at 7 PM'
    ' joins the 6:45 practice), others are listed for a coach',
  (select practice_id = :'FP' and role = 'field' from teamup.attendances where email = 'tess@example.com'
    and status = 'registered')
  and (select practice_id = :'FP' and role = 'goalie' from teamup.attendances where email = 'mia@example.com')
  and (select practice_id = :'BP' from teamup.attendances where email = 'pam@example.com' and starts_at > now())
  and (select jsonb_array_length(public.coach_teamup_summary() -> 'unmatched_registrations') = 1));
select pg_temp.chk('006: a TeamUp registration holds its spot: the practice shows it, and the next person is'
    ' waitlisted',
  public.spots_taken(:'FP', 'field') = 1
  and exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name = 'Tess T. (TeamUp)'
    and user_id is null));
select pg_temp.as_user(:'U2');
select pg_temp.chk('...', (select status = 'waitlist' from public.claim_spot(:'FP', 'field')));

-- What carries over
select pg_temp.as_user(:'D');
create temp table tu as select * from public.coach_teamup_people();
select pg_temp.chk('006: Monthly: covered until the day before the next billing date after the import',
  (select entitlements -> 'membership' ->> 'plan' = 'Monthly'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date - 10 + interval '1 month')::date::timestamp at time zone 'America/Los_Angeles')
   from tu where email = 'mia@example.com'));
select pg_temp.chk('006: Quarterly: every 3 months from the start date',
  (select entitlements -> 'membership' ->> 'plan' = 'Quarterly'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date - 100 + interval '6 months')::date::timestamp at time zone
            'America/Los_Angeles')
   from tu where email = 'quinn@example.com'));
select pg_temp.chk('006: Annual: through its expiration date',
  (select entitlements -> 'membership' ->> 'plan' = 'Annual'
          and (entitlements -> 'membership' ->> 'ends')::timestamptz = (((now() at time zone
            'America/Los_Angeles')::date + 166)::timestamp at time zone 'America/Los_Angeles')
   from tu where email = 'annt@example.com'));
select pg_temp.chk('006: a 4-pack with 3 TeamUp bookings (the future registration included) leaves 1 credit, for'
    ' bootcamps only',
  (select entitlements -> 'credits' -> 0 ->> 'count' = '1'
    and entitlements -> 'credits' -> 0 -> 'kinds' ->> 0 = 'bootcamp'
          and entitlements -> 'membership' = 'null'::jsonb from tu where email = 'pam@example.com'));
select pg_temp.chk('006: Complimentary carries over; "Tsunami Member" and "Tsunami Waitlist" are notes only',
  (select (entitlements -> 'membership' ->> 'complimentary')::boolean
    and entitlements -> 'notes' ->> 0 like 'Tsunami Member%' from tu where email = 'cora@example.com')
  and (select entitlements -> 'membership' = 'null'::jsonb and entitlements -> 'notes' ->> 0 like 'Tsunami Waitlist%'
              and (entitlements ->> 'credit_balance_cents')::int = 1000 from tu where email = 'tess@example.com'));
select pg_temp.chk('006: a recurring membership whose last payment failed is not carried over',
  (select entitlements -> 'membership' = 'null'::jsonb
    and entitlements -> 'skipped' -> 0 ->> 'reason' = 'its last payment failed'
          and 'failed payments in TeamUp' = any (flags) from tu where email = 'fay@example.com'));
select pg_temp.chk('006: coaches see who needs a look: no email, same name, odd USA Water Polo number, credit balance',
  -- both Noras, and Hal until the emails file
  (select count(*) = 3 from tu where email is null and 'same name as someone else' = any (flags)
    and 'no email' = any (flags))
  and (select odd_usaw from tu where email is null and usaw_number = '-12')
  and (select 'account credit balance' = any (flags) from tu where email = 'tess@example.com'));

-- The Name,Email file for people TeamUp has no email for
select public.coach_teamup_import('emails', jsonb_build_array(
  jsonb_build_object('Name', 'Hal Hidden', 'Email', 'hal@example.com'),
  jsonb_build_object('Name', 'nora noemail', 'Email', 'nora@example.com'),
  jsonb_build_object('Name', 'Gina Ghost', 'Email', 'gina@example.com')), false, 'emails.csv') as em \gset
select pg_temp.chk('006/030: Name,Email file: a name whose email another TeamUp person already has is listed for'
    ' review,'
  || ' not combined (James confirms each merge); a name shared by two people, or no one, is listed for a coach',
  (:'em'::jsonb ->> 'matched')::int = 0 and :'em'::jsonb -> 'review' -> 0 ->> 'email' = 'hal@example.com'
  and :'em'::jsonb -> 'ambiguous' -> 0 ->> 'name' = 'nora noemail'
  and :'em'::jsonb -> 'unmatched' -> 0 ->> 'email' = 'gina@example.com'
  and (select count(*) = 2 from teamup.customers where teamup.norm_name(name) = 'hal hidden'));
select pg_temp.chk('030: ...the pair shows under possible duplicates, with why, and can be merged',
  exists (select 1 from public.coach_teamup_duplicates() d where d.a ->> 'name' = 'Hal Hidden'
    and d.b ->> 'name' = 'Hal Hidden'
          and 'the emails file gives them the same email' = any (d.matches) and 'same name' = any (d.matches)
            and d.can_merge));
select d.a ->> 'id' as hal_a, d.b ->> 'id' as hal_b from public.coach_teamup_duplicates() d
  where d.a ->> 'name' = 'Hal Hidden' and d.b ->> 'name' = 'Hal Hidden' \gset
select public.coach_teamup_merge(:'hal_a', :'hal_b');
select pg_temp.chk('030: once a coach merges them: one record, with the email, on the Customer List, the no-email'
    ' fingerprint remembered',
  (select count(*) = 1 and bool_and(email = 'hal@example.com' and in_customer_list and fingerprint is null)
   from teamup.customers where teamup.norm_name(name) = 'hal hidden')
  and exists (select 1 from teamup.aliases a join teamup.customers c on c.id = a.customer
              where c.email = 'hal@example.com' and a.key = 'fp:hal hidden|1980-02-02|4155550150')
  and not exists (select 1 from public.coach_teamup_duplicates() d where d.a ->> 'name' = 'Hal Hidden'
    and d.b ->> 'name' = 'Hal Hidden'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Hal Hidden', 'Email', '', 'Date of birth', '1980-02-02', 'Phone Number',
    '4155550150',
    'Registration Blocked', 'No', 'Failed Payments', 'No')), false, 'customer_list.csv');
select pg_temp.chk('...and uploading the Customer List again does not bring the person back without an email',
  (select count(*) = 1 from teamup.customers where teamup.norm_name(name) = 'hal hidden'));
select pg_temp.chk('006: a TeamUp birthday that makes someone under 18 is left out and flagged; adult birthdays are'
    ' kept',
  (select birthday is null and birthday_left_out and 'birthday left out: TeamUp had them under 18' = any (flags)
   from tu where email is null and usaw_number = '-12')
  and (select birthday = date '1985-01-01' and not birthday_left_out from tu where email is null
    and phone = '4155550140'));
select id as nora_kid from teamup.customers where email is null and usaw_number = '-12' \gset
select public.coach_teamup_set_email(:'nora_kid', 'Nora.Kid@Example.com');
select pg_temp.chk('...and a coach can give one an email by hand',
  (select email = 'nora.kid@example.com' from teamup.customers where id = :'nora_kid'));

-- Connecting happens automatically on a verified email (James: no "Connect your TeamUp history?" question)
\set T1 e7100000-0000-0000-0000-000000000001
\set T2 e7200000-0000-0000-0000-000000000002
\set T3 e7300000-0000-0000-0000-000000000003
\set T4 e7400000-0000-0000-0000-000000000004
\set T5 e7500000-0000-0000-0000-000000000005
reset role;
alter table public.profiles disable trigger zz_test_complete_profile;   -- these players start with blank profiles
insert into auth.users (id, email, raw_user_meta_data) values (:'T1', 'Mia@Example.com', '{}'), (:'T3',
  'pam.new@example.com', '{"full_name":"Pam Pack"}'),
  (:'T4', 'cora@example.com', '{"full_name":"Cora Comp"}'), (:'T5', 'bob@example.com', '{"full_name":"Bob Blocked"}');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values (:'T2', 'quinn@example.com', '{}',
  null);
alter table public.profiles enable trigger zz_test_complete_profile;
insert into public.agreement_acceptances (user_id, agreement_id)
  select :'T1', id from public.current_agreements where kind in ('code_of_conduct', 'usa_water_polo');
select pg_temp.as_user(:'T1');
select pg_temp.chk('006: signing up with a matching verified email connects the TeamUp history straight away, carrying'
    ' the membership over until its TeamUp end date',
  (select m.source = 'teamup' and pl.name = 'Monthly' and m.status = 'active' and m.cancel_at_period_end
    and m.stripe_subscription_id is null
          and m.current_period_end = (((now() at time zone 'America/Los_Angeles')::date - 10 + interval
            '1 month')::date::timestamp at time zone 'America/Los_Angeles')
   from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = :'T1')
  and (public.my_teamup_history() -> 0 ->> 'name') = 'Mia Monthly');
select pg_temp.chk('...pre-fills the profile from TeamUp and asks the player to confirm it before signing up',
  (select first_name = 'Mia' and last_name = 'Monthly' and pronouns = 'she/her' and gender = 'Woman'
    and profile_confirmed_at is null
          and phone = '4155550199' and birthday = date '1991-03-04' and city = 'San Francisco'
            and emergency_phone = 'call my mum'
   from public.profiles where id = :'T1')
  and (public.my_price(:'FP') ->> 'problem') like '%emergency contact phone number%');
select pg_temp.chk('...turns the future TeamUp registration into a signup that keeps its spot, marked as paid in'
    ' TeamUp',
  (select status = 'confirmed' and role = 'goalie' and from_teamup and paid_via = 'teamup' and amount_cents = 0
   from public.signups where user_id = :'T1' and practice_id = :'FP')
  and public.spots_taken(:'FP', 'goalie') = 1
  and not exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name like 'Mia%(TeamUp)'));
-- James: this month's TeamUp practices count toward the 8 (the switch-over will be mid-month).
reset role;
select public.membership_used(:'T1', now()) as used_before \gset
select pg_temp.as_user(:'D');
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles'), 'YYYY-MM-DD'),
    'Time', '12:30 a.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach',
      'Booking Method', 'Drop in',
    'Membership', '', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Mia Monthly', 'mia@example.com') || jsonb_build_object('Date', to_char(date_trunc('month',
    now() at time zone 'America/Los_Angeles') - interval '1 day', 'YYYY-MM-DD'),
    'Time', '7 p.m.', 'Class Type', 'Water Polo Practice', 'Venue', 'MLK', 'Instructors', 'Coach', 'Booking Method',
      'Membership',
    'Membership', 'Monthly Membership - Recurring', 'Booking Source', 'Web', 'Status', 'Attended')));
reset role;
select pg_temp.chk('006: a connected member''s TeamUp practices this month count toward their 8 (late cancels too; not'
    ' drop-ins or other months)',
  public.membership_used(:'T1', now()) = :used_before + 2);
select pg_temp.as_user(:'U2');
select pg_temp.chk('006: other players see no one else''s TeamUp history', public.my_teamup_history() = '[]'::jsonb);

select pg_temp.chk('006: an account whose email is not verified yet is not connected',
  not exists (select 1 from teamup.customers where linked_user = :'T2'));
reset role;
update auth.users set email_confirmed_at = now() where id = :'T2';
select pg_temp.chk('...and is connected as soon as the email is verified',
  (select c.email = 'quinn@example.com' from teamup.customers c where c.linked_user = :'T2')
  and public.member_covers(:'T2', now()));
select pg_temp.chk('006: Complimentary carries over automatically too, covering Olympic Club; so does a TeamUp'
    ' registration block',
  public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp' and public.pricing_for(:'T5', :'Q2') ->> 'via' = 'blocked');

select pg_temp.as_user(:'D');
select id as cora from teamup.customers where email = 'cora@example.com' \gset
select id as pam from teamup.customers where email = 'pam@example.com' \gset
select id as mia from teamup.customers where email = 'mia@example.com' \gset
select id as quinn from teamup.customers where email = 'quinn@example.com' \gset
select pg_temp.chk('006: a different email is not connected automatically',
  (select linked_user is null from teamup.customers where id = :'pam'));
select public.coach_teamup_link(:'pam', :'T3');
select pg_temp.chk('...but a coach can connect it by hand: the registration becomes a signup paid in TeamUp, and the 1'
    ' credit left pays for another bootcamp',
  (select paid_via = 'teamup' and from_teamup from public.signups where user_id = :'T3' and practice_id = :'BP')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and public.pricing_for(:'T3', :'BP2') ->> 'via' = 'credit'
  and public.pricing_for(:'T3', :'FP') ->> 'via' = 'stripe');
select pg_temp.fails('006: a TeamUp record connected to one account cannot be connected to another',
  'select public.coach_teamup_link(' || quote_literal(:'mia') || ', ' || quote_literal(:'T3') || ')',
    'already connected', 'postgres');
select public.coach_teamup_unlink(:'mia');
select pg_temp.chk('006: disconnecting takes back the membership and the future signup; the registration holds its'
    ' spot again',
  not public.member_covers(:'T1', now())
  and not exists (select 1 from public.signups where user_id = :'T1' and practice_id = :'FP' and status = 'confirmed')
  and public.spots_taken(:'FP', 'goalie') = 1
  and exists (select 1 from public.practice_roster where practice_id = :'FP' and display_name = 'Mia M. (TeamUp)'));
select public.coach_teamup_unlink(:'cora');
select public.coach_teamup_sync();
select pg_temp.chk('...and a coach''s disconnect is not undone by the next import',
  (select linked_user is null and no_auto_link from teamup.customers where id = :'cora')
  and (select linked_user is null from teamup.customers where id = :'mia'));
select public.coach_teamup_link(:'cora', :'T4');
select pg_temp.chk('...until a coach connects them again', public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp');

-- Re-importing before switch-over brings connected people up to date
select public.coach_teamup_import('memberships', jsonb_build_array(
  pg_temp.cust('Quinn Quarterly', 'quinn@example.com', 'Man', 'he/him') || jsonb_build_object('Membership',
    'Quarterly Membership - Recurring',
    'Type', 'recurring plan', 'Status', 'cancelled', 'Start Date', pg_temp.d(-100), 'Renewal Date', '',
      'Expiration Date', '', 'Processor', 'Stripe', 'Other Active Memberships', ''),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Membership',
    '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Type', 'pack',
    'Status', 'active', 'Start Date', pg_temp.d(-30), 'Renewal Date', '', 'Expiration Date', '', 'Processor', 'Stripe',
      'Other Active Memberships', ''),
  pg_temp.cust('Cora Comp', 'cora@example.com') || jsonb_build_object('Membership', 'Complimentary Membership', 'Type',
    'prepaid',
    'Status', 'active', 'Start Date', '2022-01-01', 'Renewal Date', '', 'Expiration Date', '', 'Processor', '',
      'Other Active Memberships', '')
), true, 'customer_memberships.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(
  pg_temp.cust('Tess Teamup', 'tess@example.com') || jsonb_build_object('Date', '2025-11-04', 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Drop in', 'Membership', '', 'Booking Source',
      'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-20), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Attended'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(-13), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Late Cancelled'),
  pg_temp.cust('Pam Pack', 'pam@example.com') || jsonb_build_object('Date', pg_temp.d(10), 'Time', '10 a.m.',
    'Class Type', 'Beginner Bootcamp',
    'Venue', 'MLK Pool', 'Instructors', 'Coach', 'Booking Method', 'Membership', 'Membership',
      '2026 Beginner/Intermediate Bootcamp 4-Pack (Test)', 'Booking Source', 'Web', 'Status', 'Registered')
), true, 'attendances.csv');
select pg_temp.chk('006: uploading a report again replaces the earlier upload',
  (select count(*) = 4 from teamup.attendances));
select public.coach_teamup_sync();
select pg_temp.chk('006: after a re-import, a membership cancelled in TeamUp stops covering here',
  not public.member_covers(:'T2', now()) and public.pricing_for(:'T4', :'OC') ->> 'via' = 'comp');
select pg_temp.chk('...a registration cancelled in TeamUp is cancelled here, and credits follow TeamUp''s latest count',
  (select status = 'cancelled' from public.signups where user_id = :'T3' and practice_id = :'BP')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup'));
select public.coach_teamup_sync();
select pg_temp.chk('...and finishing the import again changes nothing',
  (select count(*) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and (select sum(public.credits_left(id)) = 1 from public.credits where user_id = :'T3' and source = 'teamup')
  and (select count(*) from public.signups where user_id = :'T3') = 1);

-- ---- 007: buying a membership while you still have one ------------------------------------------------------------
reset role;
\set M1 e8100000-0000-0000-0000-000000000001
\set M2 e8200000-0000-0000-0000-000000000002
insert into auth.users (id, email, raw_user_meta_data) values (:'M1', 'm1@example.com', '{}'), (:'M2',
  'm2@example.com', '{}');
select id as monthly from public.plans where name = 'Monthly' \gset
select id as quarterly from public.plans where name = 'Quarterly' \gset
-- M1 has a membership carried over from TeamUp until 20 days from now.
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'M1', :'monthly', 'active', now() + interval '20 days', true, 'teamup');
select pg_temp.chk('007: a membership bought while another still covers you starts when that one ends',
  (public.membership_purchase_terms(:'M1', :'quarterly') ->> 'starts_at')::timestamptz
    = (select current_period_end from public.memberships where user_id = :'M1')
  and (public.membership_purchase_terms(:'M1', :'AN') ->> 'problem') is null);
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'incomplete', null, false);
select pg_temp.chk('007: a bank payment that is still clearing does not take away the cover they have',
  public.member_covers(:'M1', now()) and (select source = 'teamup' from public.memberships where user_id = :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'trialing', now() + interval '20 days', false);
select pg_temp.chk('...and once Stripe starts the subscription (charging when the old one ends), it takes over: marked'
    ' as Stripe, so re-imports leave it alone',
  (select source = 'stripe' and stripe_subscription_id = 'sub_ach_1' and status = 'trialing' and teamup_customer is null
          and plan_id = :'quarterly' from public.memberships where user_id = :'M1')
  and public.member_covers(:'M1', now() + interval '19 days'));
select pg_temp.chk('007: a subscription that renews by itself cannot be doubled up...',
  (public.membership_purchase_terms(:'M1', :'AN') ->> 'problem') like 'Your membership renews by itself%');
update public.memberships set cancel_at_period_end = true where user_id = :'M1';
select current_period_end as m1_end from public.memberships where user_id = :'M1' \gset
select pg_temp.chk('...but once it is set to end, the next one starts when it does',
  (public.membership_purchase_terms(:'M1', :'AN') ->> 'starts_at')::timestamptz = :'m1_end'::timestamptz);
select public.record_membership_once(:'M1', null, :'AN', 'cs_once_1', 'pi_once_1', 60000, null);
select pg_temp.chk('007: the annual plan bought then runs from the end of the old one for 365 days',
  (select source = 'once' and stripe_subscription_id is null
    and current_period_end = :'m1_end'::timestamptz + interval '365 days'
   from public.memberships where user_id = :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'active', :'m1_end'::timestamptz, true);
select pg_temp.chk('...and later news about the old subscription that is ending does not shorten it',
  (select source = 'once'
    and current_period_end = :'m1_end'::timestamptz + interval '365 days' from public.memberships where user_id =
    :'M1'));
select public.apply_subscription(:'M1', null, :'quarterly', 'sub_ach_1', 'canceled', now() + interval '20 days', true);
select pg_temp.chk('...nor does it ending',
  (select source = 'once' and status = 'active' from public.memberships where user_id = :'M1'));
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
  cancel_at_period_end)
  values (:'M2', :'monthly', 'sub_m2', 'past_due', now() + interval '3 days', false);
select pg_temp.chk('007: someone whose renewal failed is sent to Manage billing instead of buying a second membership',
  (public.membership_purchase_terms(:'M2', :'AN') ->> 'problem') like 'Your membership payment has not gone through%');
select pg_temp.as_user(:'M1');
select pg_temp.chk('007: the Account page can show what buying each plan would do',
  (public.my_membership_terms() -> :'quarterly' ->> 'starts_at') is not null);
reset role;

-- ---- 008: failed membership renewals ------------------------------------------------------------------------------
reset role;
\set F1 e9100000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values (:'F1', 'f1@example.com', '{"full_name":"Fran Fail"}');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'active', now() + interval '20 days',
  false);
select pg_temp.chk('008: an active subscription covers practices', public.member_covers(:'F1',
  now() + interval '1 hour'));
-- The renewal fails: Stripe sends invoice.payment_failed and marks the subscription past due.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 1,
  now() + interval '3 days', 'Your card was declined.');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('008: a failed renewal is recorded once, with its plan, amount and reason, and the member is'
    ' emailed',
  (select count(*) = 1 and bool_and(status = 'retrying' and amount_cents = 6000 and plan_id = :'monthly'
    and attempts = 1
          and reason = 'Your card was declined.' and emailed_at is not null)
   from public.payment_failures where user_id = :'F1')
  and (select count(*) = 1 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'
       and body like '%$60.00%Monthly%#account%' and body like '%try again%'));
select pg_temp.chk('008: for the first day after it fails, the membership still covers practices',
  public.member_covers(:'F1', now() + interval '1 hour'));
-- Stripe retries, fails again, and sends more updates while retrying.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2,
  now() + interval '5 days', null);
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2,
  now() + interval '5 days', null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('...a retry that fails again (or a repeated event) adds to the same row and does not email again',
  (select count(*) = 1 and bool_and(attempts = 2
    and reason = 'Your card was declined.') from public.payment_failures where user_id = :'F1')
  and (select count(*) = 1 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'));
select pg_temp.chk('...and Stripe''s later updates do not restart the one day of cover',
  (select past_due_since < now() + interval '1 second' from public.memberships where user_id = :'F1'));
update public.memberships set past_due_since = now() - interval '25 hours' where user_id = :'F1';
select pg_temp.chk('008: a day after it failed, the membership stops covering practices',
  not public.member_covers(:'F1', now() + interval '1 hour')
  and public.pricing_for(:'F1', :'P1') ->> 'via' is distinct from 'membership');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('008: coaches see the failed payment: member, plan, amount, attempts, next retry, and that cover'
    ' has ended',
  (select count(*) = 1 and bool_and(name = 'Fran Fail' and plan = 'Monthly' and amount_cents = 6000 and attempts = 2
          and status = 'retrying' and next_attempt_at > now() and covered_until < now())
   from public.coach_failed_payments() where user_id = :'F1'));
select pg_temp.as_user(:'F1');
select pg_temp.fails('008: players cannot see the failed-payments list',
  'select * from public.coach_failed_payments()', 'Coaches only');
select pg_temp.fails('008: players cannot record a failed payment',
  'select public.record_payment_failed(null, ''cus_fail1'', ''in_x'', ''sub_fail1'', null, 1, 1, null, null)',
    'permission denied');
select pg_temp.fails('008: players cannot read failed payments directly', 'select * from public.payment_failures',
  'permission denied');
reset role;
-- A retry goes through: invoice.paid, and the subscription is active again.
select public.record_membership_invoice(:'F1', 'cus_fail1', 'in_fail1', 6000, 'https://invoice.stripe.com/i/f1',
  'Monthly membership');
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'active', now() + interval '20 days',
  false);
select pg_temp.chk('008: when a retry succeeds the membership covers practices again, and the failure shows as paid',
  public.member_covers(:'F1', now() + interval '1 hour')
  and (select past_due_since is null from public.memberships where user_id = :'F1')
  and (select status = 'paid' and resolved_at is not null
    and next_attempt_at is null from public.payment_failures where stripe_invoice_id = 'in_fail1'));
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail1', 'sub_fail1', null, 6000, 2, null, null);
select pg_temp.chk('...and a late copy of an old failure event does not reopen it',
  (select status = 'paid' from public.payment_failures where stripe_invoice_id = 'in_fail1'));
-- The next renewal fails and Stripe gives up after its retries.
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail2', 'sub_fail1', null, 6000, 1,
  now() + interval '3 days', null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'past_due', now() + interval '20 days',
  false);
select pg_temp.chk('008: a new failed renewal later starts a fresh day of cover and a new email',
  public.member_covers(:'F1', now() + interval '1 hour')
  and (select count(*) = 2 from public.email_outbox where user_id = :'F1' and kind = 'payment_failed'));
select public.record_payment_failed(:'F1', 'cus_fail1', 'in_fail2', 'sub_fail1', null, 6000, 4, null, null);
select public.apply_subscription(:'F1', 'cus_fail1', :'monthly', 'sub_fail1', 'canceled', now() + interval '20 days',
  false);
select pg_temp.chk('008: when Stripe gives up and cancels, the failure shows as given up and the membership has ended',
  (select status = 'gave_up' and attempts = 4
    and next_attempt_at is null from public.payment_failures where stripe_invoice_id = 'in_fail2')
  and not public.member_covers(:'F1', now() + interval '1 hour'));
select public.record_payment_failed(null, 'cus_nobody', 'in_nobody', 'sub_nobody', null, 100, 1, null, null);
select pg_temp.chk('008: a failure for someone we do not know changes nothing',
  not exists (select 1 from public.payment_failures where stripe_invoice_id = 'in_nobody'));
-- A failure Stripe will not retry (no next attempt) tells the member to pay it themselves.
\set F2 e9200000-0000-0000-0000-000000000002
insert into auth.users (id, email, raw_user_meta_data) values (:'F2', 'f2@example.com', '{}');
select public.apply_subscription(:'F2', null, :'quarterly', 'sub_fail2', 'active', now() + interval '60 days', false);
select public.record_payment_failed(:'F2', null, 'in_fail3', 'sub_fail2', null, 16500, 1, null, null);
select public.record_payment_failed(null, 'cus_unsaved', 'in_fail4', 'sub_fail2', null, 16500, 1, null, null);
select pg_temp.chk('008: a failure with no user id or known customer is matched to the member by its subscription',
  (select user_id = :'F2' from public.payment_failures where stripe_invoice_id = 'in_fail4'));
select pg_temp.chk('008: if Stripe will not retry, the email says to pay from Manage billing',
  exists (select 1 from public.email_outbox where user_id = :'F2' and kind = 'payment_failed'
    and body like '%will not try again%Manage billing%'));

-- ---- 009: discount codes ------------------------------------------------------------------------------------------
reset role;
\set D1 ea100000-0000-0000-0000-000000000001
\set D2 ea200000-0000-0000-0000-000000000002
\set DP ea300000-0000-0000-0000-000000000003
\set COACH d0000000-0000-0000-0000-00000000000d
insert into auth.users (id, email, raw_user_meta_data) values (:'D1', 'd1@example.com', '{"full_name":"Dee One"}'),
  (:'D2', 'd2@example.com', '{"full_name":"Dee Two"}');
update public.profiles set code_of_conduct_at = now() where id in (:'D1', :'D2');
insert into public.agreement_acceptances (user_id, agreement_id) select u, a.id from public.current_agreements a,
  unnest(array[:'D1', :'D2']::uuid[]) u
  on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'DP', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 5, 1, 1500);
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(null, ' board ', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members')
  as board \gset
select pg_temp.chk('009: a coach makes a code; it is stored in capitals',
  (select code = 'BOARD' and percent_off = 50 from public.discount_codes where id = :'board'));
select pg_temp.fails('009: a code needs 3 to 30 letters or numbers',
  'select public.coach_save_discount_code(null, ''a b'', 10, current_date, null, null, true, ''{}'', true, '''')',
    '3 to 30');
select pg_temp.fails('009: 100% off is refused (that is the Complimentary plan)',
  'select public.coach_save_discount_code(null, ''FREE'', 100, current_date, null, null, true, ''{}'', true, '''')',
    'Complimentary');
select pg_temp.fails('009: a code must be for something',
  'select public.coach_save_discount_code(null, ''EMPTY'', 10, current_date, null, null, false, ''{}'', true, '''')',
    'Pick what the code is for');
select pg_temp.fails('009: two codes cannot share a name',
  'select public.coach_save_discount_code(null, ''Board'', 10, current_date, null, null, true, ''{}'', true, '''')',
    'already a code');
select pg_temp.fails('009: a code cannot be for the Complimentary plan',
  'select public.coach_save_discount_code(null, ''COMPY'', 10, current_date, null, null, false, array[(select id from'
      ' public.plans where billing = ''coach'' limit 1)], true, '''')',
  'memberships players buy');
select pg_temp.as_user(:'D1');
select pg_temp.fails('009: players cannot make codes',
  'select public.coach_save_discount_code(null, ''MINE'', 90, current_date, null, null, true, ''{}'', true, '''')',
    'Coaches only');
select pg_temp.fails('009: players cannot list codes', 'select * from public.coach_discount_codes()', 'Coaches only');
select pg_temp.fails('009: players cannot read the codes table', 'select * from public.discount_codes',
  'permission denied');
select pg_temp.fails('009: players cannot tell Stripe what to do with subscriptions',
  'select * from public.discount_subscription_actions()', 'permission denied');
select pg_temp.fails('009: players cannot record membership code checks',
  'select public.membership_code_check(''sub_x'', null)', 'permission denied');
select pg_temp.chk('009: a wrong code is turned down without saying whether it exists',
  (public.set_my_discount_code('NOPE') ->> 'message') = 'That code isn''t valid.'
    and public.my_discount_code() is null);
select (public.set_my_discount_code('  board') ->> 'ok')::boolean as board_ok \gset
select pg_temp.chk('009: a player adds a code (any capitals or spaces) and sees what it is for',
  :'board_ok'::boolean
  and (public.my_discount_code() ->> 'percent_off')::int = 50 and (public.my_discount_code() ->> 'live')::boolean
  and (public.my_discount_code() -> 'plans') = '["Monthly"]'::jsonb);
reset role;
select pg_temp.chk('009: a drop-in practice is half price with the code',
  public.pricing_for(:'D1', :'DP') @> jsonb_build_object('via', 'stripe', 'amount', 750, 'full_amount', 1500, 'code',
    'BOARD'));
select pg_temp.chk('009: never for Olympic Club', (public.pricing_for(:'D1', :'OC') -> 'code') is null);
select pg_temp.chk('009: a player without the code pays full price', (public.pricing_for(:'D2',
  :'DP') ->> 'amount')::int = 1500);
select pg_temp.as_user(:'D1');
select (public.claim_spot(:'DP', 'field')).id as dsig \gset
reset role;
select pg_temp.chk('009: the hold is priced with the code and remembers it; it counts as a use while held',
  (select status = 'pending' and amount_cents = 750
    and discount_code_id = :'board' from public.signups where id = :'dsig')
  and public.code_uses(:'board') = 1);
select pg_temp.as_user(:'D1');
select public.clear_my_discount_code();
reset role;
select pg_temp.chk('009: removing the code prices the hold again at full price',
  (select amount_cents = 1500 and discount_code_id is null from public.signups where id = :'dsig')
    and public.code_uses(:'board') = 0);
select pg_temp.as_user(:'D1');
select public.set_my_discount_code('BOARD');
reset role;
select pg_temp.chk('...and adding it again brings the discount back',
  (select amount_cents = 750 and discount_code_id = :'board' from public.signups where id = :'dsig'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, 1, true,
  array[:'monthly']::uuid[], true, 'Board members');
select pg_temp.fails('009: once a code has been used, its discount cannot change',
  'select public.coach_save_discount_code(' || quote_literal(:'board') ||
    ', ''BOARD'', 40, current_date, null, 1, true, array[' || quote_literal(:'monthly') || ']::uuid[], true, '''')',
  'People have used this code');
select pg_temp.as_user(:'D2');
select pg_temp.chk('009: a code at its usage limit is turned down',
  (public.set_my_discount_code('board') ->> 'message') = 'That code has been used up.');
reset role;
update public.profiles set discount_code_id = :'board' where id = :'D2';  -- as if they had added it before it ran out
select pg_temp.chk('...and someone who added it earlier pays full price once it is used up',
  (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500 and (public.pricing_for(:'D2', :'DP') -> 'code') is null);
update public.profiles set discount_code_id = null where id = :'D2';
select public.confirm_paid(:'dsig', 'pi_code1', 'cs_code1', 750, null);
select pg_temp.chk('009: paying for the discounted spot keeps the code on it and still counts once',
  (select status = 'confirmed' and paid_via = 'stripe' and amount_cents = 750
    and discount_code_id = :'board' from public.signups where id = :'dsig')
  and public.code_uses(:'board') = 1);
select pg_temp.as_user(:'COACH');
select pg_temp.chk('009: coaches see each code''s uses, who has it, and that it is used up',
  (select uses = 1 and drop_in_uses = 1 and membership_uses = 0 and saved_by = 1 and status = 'used_up'
    and plan_names = array['Monthly']
   from public.coach_discount_codes() where code = 'BOARD'));
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
-- Memberships
select pg_temp.chk('009: a membership the code is for is discounted; one it is not for is full price',
  public.membership_purchase_terms(:'D1', :'monthly') @> jsonb_build_object('amount_cents', 3000, 'full_cents', 6000,
    'code', 'BOARD', 'code_id', :'board')
  and (public.membership_purchase_terms(:'D1', :'quarterly') ->> 'amount_cents')::int = 16500
  and (public.membership_purchase_terms(:'D1', :'quarterly') -> 'code') is null);
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '30 days', false);
select coalesce(public.membership_code_check('sub_code1', :'board') ->> 'action', 'none') as act1 \gset
select pg_temp.chk('009: a subscription bought with the code renews by itself while the code has no end',
  :'act1' = 'none' and (select discount_code_id = :'board' from public.memberships where user_id = :'D1'));
select public.membership_code_check('sub_code1', :'board');
select pg_temp.chk('...and counts as one use, however many times Stripe tells us about it',
  (select count(*) = 1 from public.discount_uses where ref = 'sub_code1' and amount_off_cents = 3000));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, pg_temp.d(5)::date, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
select string_agg(sub || ':' || action, ',') as acts from public.discount_subscription_actions() \gset
select pg_temp.chk('009: when a coach gives the code an end date before the renewal, Stripe is told not to renew it',
  :'acts' = 'sub_code1:end' and (select code_ending_sub = 'sub_code1' from public.memberships where user_id = :'D1'));
select pg_temp.chk('...and a renewal event before Stripe has done it says the same',
  (public.membership_code_check('sub_code1', :'board') ->> 'action') = 'end');
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '30 days', true);
select coalesce(public.membership_code_check('sub_code1', :'board') ->> 'action', 'none') as act2 \gset
select pg_temp.chk('...once Stripe has it ending, nothing more to do, and it still covers until then',
  :'act2' = 'none' and public.member_covers(:'D1', now() + interval '29 days')
  and not exists (select 1 from public.discount_subscription_actions()));
update public.memberships set current_period_end = now() + interval '10 days' where user_id = :'D1';
select public.queue_membership_reminders();
select public.queue_membership_reminders();
select pg_temp.chk('009: 14 days before it ends, the member is emailed once: renew at full price or with a new code',
  (select count(*) = 1 and bool_and(body like '%code BOARD, which has ended%full price or with a new code%#account%')
   from public.email_outbox where user_id = :'D1' and kind = 'membership_code_ending'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(0)::date, null, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
select string_agg(sub || ':' || action, ',') as acts2 from public.discount_subscription_actions() \gset
select pg_temp.chk('009: if a coach brings the code back, Stripe is told it can renew again',
  :'acts2' = 'sub_code1:resume');
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'active', now() + interval '10 days', false);
select public.membership_code_check('sub_code1', :'board');
select pg_temp.chk('...and once it renews again, it is no longer marked as ending for its code',
  (select code_ending_sub is null from public.memberships where user_id = :'D1'));
select pg_temp.as_user(:'COACH');
-- Ended two days ago, not yesterday: in the first hour after midnight Pacific, "an hour ago" below is still yesterday.
select public.coach_save_discount_code(:'board', 'BOARD', 50, pg_temp.d(-30)::date, pg_temp.d(-2)::date, null, true,
  array[:'monthly']::uuid[], true, 'Board members');
reset role;
update public.profiles set discount_code_id = :'board' where id = :'D2';
select pg_temp.chk('009: an ended code no longer discounts anything',
  (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500 and (public.pricing_for(:'D2', :'DP') -> 'code') is null
  and (public.membership_purchase_terms(:'D2', :'monthly') -> 'code') is null);
update public.profiles set discount_code_id = null where id = :'D2';
select public.apply_subscription(:'D1', null, :'monthly', 'sub_code1', 'canceled', now() - interval '1 hour', true);
select public.membership_code_check('sub_code1', :'board');
select public.queue_membership_reminders();
select public.queue_membership_reminders();
select pg_temp.chk('009: when it has ended, the member is emailed once more',
  (select count(*) = 1 and bool_and(body like '%has ended%full price or with a new code%') from public.email_outbox
   where user_id = :'D1' and kind = 'membership_code_ended'));
-- One-payment plans, codes that start later, and guessing
select public.record_discount_use(:'D2', null, :'board', 'cs_code_once', :'AN');
select public.record_discount_use(:'D2', null, :'board', 'cs_code_once', :'AN');
select pg_temp.chk('009: an annual plan bought with a code counts once',
  (select count(*) = 1 from public.discount_uses where ref = 'cs_code_once'));
select pg_temp.as_user(:'COACH');
select public.coach_save_discount_code(null, 'SPRING', 20, pg_temp.d(10)::date, null, null, true, '{}', true,
  '') as spring \gset
select pg_temp.as_user(:'D2');
select (public.set_my_discount_code('spring') ->> 'ok')::boolean as spring_ok \gset
select pg_temp.chk('009: a code that starts later can be added now, and does nothing until then',
  :'spring_ok'::boolean and not (public.my_discount_code() ->> 'live')::boolean);
reset role;
select pg_temp.chk('...so the price is still full', (public.pricing_for(:'D2', :'DP') ->> 'amount')::int = 1500);
select pg_temp.as_user(:'D2');
select public.set_my_discount_code('GUESS' || n) from generate_series(1, 10) n;
select pg_temp.chk('009: after 10 wrong tries in an hour, even a right code waits',
  (public.set_my_discount_code('SPRING') ->> 'message') like 'Too many tries%');
reset role;

-- ---- 010: a coach adds someone after a session started -----------------------------------------------------------
reset role;
\set A1 eb100000-0000-0000-0000-000000000001
\set A2 eb200000-0000-0000-0000-000000000002
\set A3 eb300000-0000-0000-0000-000000000003
\set A4 eb400000-0000-0000-0000-000000000004
\set A5 eb500000-0000-0000-0000-000000000005
\set A6 eb600000-0000-0000-0000-000000000006
\set A7 eb700000-0000-0000-0000-000000000007
\set AP eb900000-0000-0000-0000-000000000009
\set AF eb900000-0000-0000-0000-00000000000f
insert into auth.users (id, email, raw_user_meta_data) values
  (:'A1', 'a1@example.com', '{"full_name":"Ann One"}'), (:'A2', 'a2@example.com', '{"full_name":"Ann Two"}'),
  (:'A3', 'a3@example.com', '{"full_name":"Ann Three"}'), (:'A4', 'a4@example.com', '{"full_name":"Ann Four"}'),
  (:'A5', 'a5@example.com', '{"full_name":"Ann Five"}'), (:'A6', 'a6@example.com', '{"full_name":"Ann Six"}'),
  (:'A7', 'a7@example.com', '{"full_name":"Ann Seven"}');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'AP', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 1, 0, 1500),
 (:'AF', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 10, 2, 1500);
select public.apply_subscription(:'A2', null, :'monthly', 'sub_add_a2', 'active', now() + interval '20 days', false);
insert into public.signups (practice_id, user_id, role, status) values (:'AP', :'A3', 'field', 'waitlist');

select pg_temp.as_user(:'A1');
select pg_temp.fails('010: players cannot add people', format('select public.coach_add_player(%L, %L, ''field'')',
  :'AP', :'A1'), 'Coaches and admins only');
select pg_temp.fails('010: players cannot ask to charge a saved card', format('select public.owed_charge(%L, %L)',
  :'AP', :'A1'), 'permission denied');
select pg_temp.as_user(:'COACH');
select pg_temp.fails('010: before the start, a coach uses Invite instead',
  format('select public.coach_add_player(%L, %L, ''field'')', :'AF', :'A1'), 'Use Invite');
select pg_temp.fails('010: no goalie spots, no goalies', format('select public.coach_add_player(%L, %L, ''goalie'')',
  :'AP', :'A1'), 'no goalie spots');
select public.coach_add_player(:'AP', :'A1', 'field') as add1 \gset
select (:'add1'::jsonb ->> 'signup_id') as s1 \gset
select pg_temp.chk('010: someone with nothing covering it owes the drop-in price',
  :'add1'::jsonb @> '{"via": "owe", "amount": 1500, "card_ok": false}'
  and (select status = 'confirmed' and paid_via is null and owed_since is not null and added_by = :'COACH'::uuid
    and amount_cents = 1500
       from public.signups where id = :'s1'));
select pg_temp.chk('...and gets an email with a Pay link',
  (select count(*) = 1 and bool_and(body like '%/?pay=' || :'s1' || '%'
    and subject like 'You owe $15.00 for%') from public.email_outbox
   where user_id = :'A1' and kind = 'owed'));
select pg_temp.fails('010: someone already on the list is not added twice',
  format('select public.coach_add_player(%L, %L, ''field'')', :'AP', :'A1'), 'already on the list');
select public.coach_add_player(:'AP', :'A2', 'field') as add2 \gset
select pg_temp.chk('010: a member is covered, over the cap (it already happened), and it counts toward their month',
  (:'add2'::jsonb ->> 'via') = 'membership' and (select paid_via = 'membership'
    and owed_since is null from public.signups
   where practice_id = :'AP' and user_id = :'A2')
  and public.membership_used(:'A2', now() - interval '3 hours') = 1);
select public.coach_add_player(:'AP', :'A3', 'field', 'manual') as add3 \gset
select pg_temp.chk('010: someone on the waitlist becomes the added spot, paid another way',
  (select count(*) = 1 and bool_and(status = 'confirmed' and paid_via = 'manual'
    and amount_cents = 1500) from public.signups
   where practice_id = :'AP' and user_id = :'A3'));
select public.coach_add_player(:'AP', :'A4', 'field', 'waive') as add4 \gset
select pg_temp.chk('010: no charge',
  (select paid_via = 'free' and amount_cents = 0 from public.signups where practice_id = :'AP' and user_id = :'A4'));
select pg_temp.chk('010: coaches see who owes',
  (select count(*) = 1 and bool_and(amount_cents = 1500 and not card_ok and added_by_name <> '')
  from public.coach_owed() where user_id = :'A1'));

select pg_temp.as_user(:'A1');
select pg_temp.chk('010: the player sees what they owe',
  (public.my_owed() -> 0 ->> 'amount')::int = 1500 and jsonb_array_length(public.my_owed()) = 1);
reset role;
select pg_temp.chk('010: no saved-card charge until the player allows it',
  (public.owed_charge(:'s1', :'COACH') ->> 'problem') like 'They have not allowed%' and not public.saves_card(:'A1'));
select pg_temp.as_user(:'A1');
select public.set_card_charge_ok(true);
reset role;
select pg_temp.chk('...allowed, but no card on file yet', (public.owed_charge(:'s1',
  :'COACH') ->> 'problem') like 'They have no saved card%'
  and public.saves_card(:'A1'));
update public.profiles set stripe_customer_id = 'cus_add_a1' where id = :'A1';
select pg_temp.chk('...then a coach can charge it', public.owed_charge(:'s1',
  :'COACH') @> '{"amount": 1500, "customer": "cus_add_a1"}'
  and (public.owed_charge(:'s1', :'A2') ->> 'problem') = 'Coaches only.');
select pg_temp.as_user(:'COACH');
select pg_temp.chk('...and coaches see that', (select card_ok from public.coach_owed() where user_id = :'A1'));
select public.confirm_paid(:'s1', 'pi_add_1', null, 1500, 'https://r/1') as paid1 \gset
select pg_temp.chk('010: a card payment after the session ended pays what is owed',
  (:'paid1'::jsonb ->> 'ok')::boolean and (select paid_via = 'stripe' and owed_since is null
    and stripe_payment_intent = 'pi_add_1'
   from public.signups where id = :'s1')
  and exists (select 1 from public.payments where stripe_id = 'pi_add_1' and amount_cents = 1500
    and signup_id = :'s1'::uuid)
  and (public.owed_charge(:'s1', :'COACH') ->> 'problem') = 'Nothing is owed for that spot.');
select pg_temp.chk('...once', (public.confirm_paid(:'s1', 'pi_add_1', null, 1500, null) ->> 'already')::boolean
  and (public.confirm_paid(:'s1', 'pi_add_2', null, 1500, null) ->> 'reason') = 'duplicate');
select pg_temp.as_user(:'A1');
select pg_temp.chk('...and nothing is owed any more', public.my_owed() = '[]'::jsonb);
select public.set_card_charge_ok(false);
reset role;
select pg_temp.chk('010: the player can turn coach charges off again', not public.saves_card(:'A1'));

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'AP', :'A5', 'field') ->> 'signup_id') as s5 \gset
select (public.coach_add_player(:'AP', :'A6', 'field') ->> 'signup_id') as s6 \gset
select public.coach_mark_paid(:'s5');
select public.coach_waive_owed(:'s6');
reset role;
select pg_temp.chk('010: a coach marks an owed spot paid, or waives it',
  (select paid_via = 'manual' and owed_since is null and amount_cents = 1500 from public.signups where id = :'s5')
  and (select paid_via = 'free' and owed_since is null and amount_cents = 0 from public.signups where id = :'s6'));
select pg_temp.as_user(:'COACH');
select pg_temp.fails('...only while it is owed', format('select public.coach_waive_owed(%L)', :'s5'),
  'Nothing is owed');
select public.coach_save_discount_code(null, 'WALKIN', 20, pg_temp.d(0)::date, null, null, true, '{}', true,
  '') as walkin \gset
select pg_temp.as_user(:'A7');
select public.set_my_discount_code('WALKIN');
select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'AP', :'A7', 'field') ->> 'signup_id') as s7 \gset
reset role;
select pg_temp.chk('010: a player''s discount code prices what they owe',
  (select amount_cents = 1200 and discount_code_id = :'walkin'::uuid from public.signups where id = :'s7'));
select (public.confirm_paid(:'s7', 'pi_add_7', null, 1200, null) ->> 'ok')::boolean as paid7 \gset
select pg_temp.chk('...and it stays on the spot once paid',
  :'paid7'::boolean and (select discount_code_id = :'walkin'::uuid
    and paid_via = 'stripe' from public.signups where id = :'s7')
  and (select uses = 1 from public.coach_discount_codes() where id = :'walkin'));

-- ---- 011/012: many at once (tests/rush/rush_test.py), and Supabase's security checks ------------------------------
select pg_temp.chk('012/020: every coach_ or staff_ function signed-in players can call checks is_coach(), is_admin()'
    ' or is_staff()',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and (p.proname like 'coach\_%' or p.proname like 'staff\_%')
                and has_function_privilege('authenticated', p.oid, 'execute')
                and p.prosrc !~* 'is_(coach|admin|staff)\(\)'));
select pg_temp.chk('012: every function of ours has a fixed search_path',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('public', 'teamup') and p.prokind = 'f'
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
                and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')));
select pg_temp.chk('012: every foreign key has an index',
  not exists (select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
              where c.contype = 'f' and n.nspname in ('public', 'teamup')
                and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
                                and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey)));
select pg_temp.as_user(:'A1');
select pg_temp.fails('012: a player still cannot add a practice',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now() + interval ''2'
      ' days'', now() + interval ''2 days 2 hours'', now(), now() + interval ''1 day'')',
  'row-level security');
set role authenticated;
select pg_temp.chk('012: ...sees only their own profile, and can read the agreements',
  (select count(*) = 1 and bool_and(id = :'A1'::uuid) from public.profiles)
  and (select count(*) >= 1 from public.current_agreements));
reset role;
select pg_temp.as_user(:'COACH');
set role authenticated;
insert into public.venues (name, address) values ('Rush Test Pool', '1 Test St');
update public.venues set address = '2 Test St' where name = 'Rush Test Pool';
select pg_temp.chk('012: a coach can still add and edit venues, and sees every profile',
  (select address = '2 Test St' from public.venues where name = 'Rush Test Pool')
  and (select count(*) > 1 from public.profiles));
reset role;

-- ---- 013: coach activity log ---------------------------------------------------------------------------------------
create function pg_temp.logged(p_action text, p_like text) returns boolean language sql as $$
  select exists (select 1 from public.activity_log where action = p_action and summary like p_like) $$;
select max(id) as log_start from public.activity_log \gset
select pg_temp.as_user(:'COACH');
set role authenticated;
update public.practices set field_cap = field_cap + 1, note = 'Bring a cap' where id = :'AF';
reset role;
select pg_temp.chk('013: a coach editing a practice is logged with what changed',
  pg_temp.logged('practice_edited', 'Edited MLK Pool, %: field spots 10 → 11; note changed'));
select public.coach_set_blocked(:'A2', true, 'Missed payments');
select public.coach_set_blocked(:'A2', false, '');
select public.coach_set_complimentary(:'A3', true, 'Financial aid');
select pg_temp.chk('013: blocking, unblocking and the Complimentary plan are logged with the coach''s name',
  pg_temp.logged('blocked', 'Blocked %: Missed payments') and pg_temp.logged('unblocked', 'Unblocked %')
  and pg_temp.logged('comp_on', 'Gave % the Complimentary plan: Financial aid')
  and (select bool_and(actor = :'COACH'::uuid and actor_name <> '') from public.activity_log where id > :log_start));
update public.profiles set code_of_conduct_at = now() where id = :'A4';
insert into public.agreement_acceptances (user_id, agreement_id) select :'A4',
  id from public.current_agreements on conflict do nothing;
select pg_temp.as_user(:'A4');
select id as a4_spot from public.claim_spot(:'AF', 'field') \gset
reset role;
select pg_temp.chk('013: a player signing themselves up is not logged',
  not exists (select 1 from public.activity_log where id > :log_start and actor = :'A4'::uuid));
select pg_temp.as_user('');
select public.cancel_signup_db(:'a4_spot', :'COACH');   -- what cancel-signup does for a coach, with the service key
select pg_temp.chk('013: a coach removing a player through an edge function is logged as that coach',
  (select actor = :'COACH'::uuid from public.activity_log where action = 'player_removed'
    and subject_user = :'A4'::uuid));
select pg_temp.as_user(:'COACH');
set role authenticated;
update public.settings set cancel_hours = cancel_hours + 1;
update public.settings set cancel_hours = cancel_hours - 1;
reset role;
select pg_temp.chk('013: settings changes are logged with before and after',
  pg_temp.logged('settings', 'Changed settings: cancel cut-off (hours before) 2 → 3'));
select id as pay_id from public.payments where stripe_id = 'pi_add_7' \gset
select public.log_refund(:'pay_id', :'COACH', 500, 're_log_1');
select public.log_refund(:'pay_id', :'COACH', 500, 're_log_1');
select pg_temp.chk('013: a coach refund is logged once, even when the click is retried',
  (select count(*) = 1 from public.activity_log where action = 'refund' and details ->> 'refund' = 're_log_1')
  and pg_temp.logged('refund', 'Refunded $5 of $12 to %'));
select pg_temp.chk('013: personal details are never copied into the log',
  not exists (select 1 from public.activity_log where summary ~ '4155550|1990-01-01|1 Test St'));
select pg_temp.as_user(:'A1');
select pg_temp.fails('013: players cannot read the log', 'select * from public.coach_activity()', 'Coaches only');
select pg_temp.fails('...or the table', 'select * from public.activity_log');
select pg_temp.fails('...or log things themselves', format('select public.log_refund(%L, %L, 1, ''re_x'')', :'pay_id',
  :'A1'), 'permission denied');
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('013: coaches read it newest first, and one person''s on its own',
  (select bool_and(true) and count(*) > 5 from public.coach_activity())
  and (select (array_agg(id))[1] > (array_agg(id))[2] from public.coach_activity())
  and (select bool_and(subject_user = :'A2'::uuid) and count(*) >= 2 from public.coach_activity(:'A2'::uuid)));
reset role;

-- ---- 014: the money check and the problems list (behaviour is tested in tests/functions/money_check_test.ts) --------
select pg_temp.as_user(:'A1');
select pg_temp.fails('014: players cannot record a money check',
  'select public.record_money_check(now(), 3, ''[]'', ''[]'', null)', 'permission denied');
select pg_temp.fails('...or read the problems list', 'select public.coach_problems()', 'Coaches only');
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('014: a coach''s problems list says the money check has not run yet',
  public.coach_problems() @> '[{"kind": "money_check_never"}]');
reset role;

-- ---- 015: download my data, and closing an account ----------------------------------------------------------------
\set Z1 ef500000-0000-0000-0000-000000000001
insert into teamup.customers (email, name) values ('zed@x.com', 'Zed Closer');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status) values
  ('zed@x.com', 'Zed Closer', now() - interval '300 days', 'Water Polo Practice', 'Attended'),
  ('zed@x.com', 'Zed Closer', now() - interval '200 days', 'Water Polo Practice', 'Attended');
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, description) values
  ('zed@x.com', 'Zed Closer', 'paid', current_date - 300, 1500, 'Class Registration: Water Polo Practice');
insert into auth.users (id, email, raw_user_meta_data) values (:'Z1', 'Zed@X.com', '{"full_name":"Zed Closer"}');
update public.profiles set code_of_conduct_at = now(), medical_notes = 'Asthma' where id = :'Z1';
insert into public.agreement_acceptances (user_id, agreement_id) select :'Z1',
  id from public.current_agreements on conflict do nothing;
insert into public.memberships (user_id, plan_id, status, current_period_end, source, stripe_subscription_id)
  values (:'Z1', '11111111-1111-1111-1111-111111111111', 'active', now() + interval '10 days', 'stripe', 'sub_zed');
insert into public.credits (user_id, kinds, granted, note) values (:'Z1', '{bootcamp}', 2, 'Bootcamp pack');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
  ('ef500000-0000-0000-0000-0000000000aa', 'MLK Pool', now() - interval '26 hours', now() - interval '24 hours',
    now() - interval '9 days', now() - interval '28 hours');
select pg_temp.as_user(:'Z1');
select id as zed_spot from public.claim_spot(:'AF', 'field') \gset
reset role;   -- 022: owing blocks new signups, so the owed spot comes after the signup above
insert into public.signups (practice_id, user_id, role, status, amount_cents, owed_since)
  values ('ef500000-0000-0000-0000-0000000000aa', :'Z1', 'field', 'confirmed', 1500,
    now() - interval '1 day') returning id as zed_owed \gset
select pg_temp.as_user(:'COACH');
select public.coach_set_blocked(:'Z1', true, 'Testing the log');
select public.coach_set_blocked(:'Z1', false, '');
select pg_temp.as_user(:'Z1');
set role authenticated;
select public.my_data() as zed_data \gset
reset role;
select pg_temp.chk('015: Download my data has the profile, signups, membership, payments owed, credits, agreements and'
    ' TeamUp history',
  lower(:'zed_data'::jsonb #>> '{profile,email}') = 'zed@x.com'
    and (:'zed_data'::jsonb #>> '{profile,medical_notes}') = 'Asthma'
  and not (:'zed_data'::jsonb -> 'profile') ? 'stripe_customer_id'
  and jsonb_array_length(:'zed_data'::jsonb -> 'signups') = 2
    and (:'zed_data'::jsonb #>> '{memberships,0,plan}') = 'Monthly'
  and (:'zed_data'::jsonb #>> '{credits,0,left}')::int = 2
    and jsonb_array_length(:'zed_data'::jsonb -> 'agreements_accepted') >= 2
  and jsonb_array_length(:'zed_data'::jsonb #> '{teamup_history,0,attendances}') = 2);
select pg_temp.as_user(:'A1');
set role authenticated;
select pg_temp.chk('015: another player downloading gets only their own data',
  lower(public.my_data() #>> '{profile,email}') <> 'zed@x.com' and public.my_data() -> 'teamup_history' = '[]'::jsonb);
reset role;
select pg_temp.as_user('');
select pg_temp.fails('015: signed out, there is nothing to download', 'select public.my_data()', 'Sign in first');
select pg_temp.as_user(:'Z1');
set role authenticated;
select public.my_account_closing() as zed_check \gset
reset role;
select pg_temp.chk('015: closing is blocked by an upcoming signup and money owed, and warns about the membership and'
    ' credits',
  (:'zed_check'::jsonb -> 'blockers') = jsonb_build_array(
     'You''re signed up for 1 upcoming session. Cancel it first, so any refund comes back to you.',
     'You owe $15 for 1 session you attended. Pay it first.')
  and (:'zed_check'::jsonb #>> '{warnings,0}') like
    'Your Monthly membership ends now (it would have run through %), with no refund for the time left. It won''t renew.'
  and (:'zed_check'::jsonb #>> '{warnings,1}') = 'Your 2 unused credits will be lost.');
select pg_temp.fails('015: players cannot close an account directly (only the close-account function can)',
  format('select public.close_account(%L)', :'Z1'), 'permission denied');
select pg_temp.as_user('');
select pg_temp.fails('015: the database refuses to close it while something is still open',
  format('select public.close_account(%L)', :'Z1'), 'signed up for 1 upcoming session', 'postgres');
select public.cancel_signup_db(:'zed_spot', :'Z1');
update public.signups set paid_via = 'manual' where id = :'zed_owed';
select pg_temp.chk('015: an admin can''t close their own account',
  (public.account_closing(:'COACH') -> 'blockers') ->> 0 like 'Staff can''t close their account%');
select count(*) as zed_signups from public.signups where user_id = :'Z1' \gset
select public.close_account(:'Z1') as zed_closed \gset
select pg_temp.chk('015: closing returns the Stripe customer to delete, once; a retry says it is already closed',
  (:'zed_closed'::jsonb ->> 'already') = 'false' and (public.close_account(:'Z1') ->> 'already') = 'true');
select pg_temp.chk('015: the profile is blanked and renamed "Closed account"',
  (select first_name = 'Closed account' and last_name = '' and email = '' and closed_at is not null and phone is null
          and birthday is null and medical_notes is null and address_line1 is null and emergency_name is null
          and pronouns is null and gender is null and usaw_number is null from public.profiles where id = :'Z1'));
select pg_temp.chk('015: signups and payments stay for the club''s accounts; the membership ends and credits lapse',
  (select count(*) = :zed_signups from public.signups where user_id = :'Z1')
  and (select status = 'canceled' and current_period_end <= now() from public.memberships where user_id = :'Z1')
  and (select coalesce(sum(public.credits_left(id)),
    0) = 2 and bool_and(expires_on < current_date) from public.credits where user_id = :'Z1')
  and public.credit_for(:'Z1', 'bootcamp', now()) is null);
select pg_temp.chk('015: the TeamUp history is gone',
  not exists (select 1 from teamup.customers where email = 'zed@x.com' or linked_user = :'Z1')
  and not exists (select 1 from teamup.attendances where email = 'zed@x.com')
  and not exists (select 1 from teamup.invoices where email = 'zed@x.com'));
insert into teamup.attendances (email, customer_name, starts_at, class_type, status)
  values ('zed@x.com', 'Zed Closer', now() - interval '100 days', 'Water Polo Practice', 'Attended');
select pg_temp.chk('015: ...and a later TeamUp import leaves them out, without keeping their email',
  not exists (select 1 from teamup.attendances where email = 'zed@x.com')
  and teamup.upsert_customer('{"Email": " ZED@x.com ", "Customer": "Zed Closer"}', 'memberships') is null
  and not exists (select 1 from teamup.customers where email = 'zed@x.com')
  and not exists (select 1 from teamup.closed_people where hash like '%zed%'));
select pg_temp.chk('015: their name is taken out of the activity log, and the closing is logged',
  not exists (select 1 from public.activity_log where summary like '%Zed%' or actor_name like '%Zed%'
    or subject_name like '%Zed%')
  and pg_temp.logged('blocked', 'Blocked Closed account: Testing the log')
  and pg_temp.logged('account_closed', 'A player closed their account'));
select pg_temp.as_user(:'COACH');
set role authenticated;
select pg_temp.chk('015: coaches no longer see them in the member list',
  not exists (select 1 from public.coach_members() where id = :'Z1'::uuid)
  and exists (select 1 from public.coach_members() where id = :'A1'::uuid));
reset role;
select public.close_account_stripe_done(:'Z1');
select pg_temp.chk('015: once Stripe is done, the Stripe customer id is forgotten',
  (select stripe_customer_id is null from public.profiles where id = :'Z1'));

-- ---- 016: treasurer's report and attendance trends ----------------------------------------------------------------
-- Money in March 2030: a practice paid by card and half refunded, an event, a membership refunded in full, and a
-- session a coach marked as paid in cash.
insert into public.practices (id, title, kind, name, fee_cents, starts_at, ends_at, opens_at, cancel_by) values
  ('ef600000-0000-0000-0000-0000000000a1', 'MLK Pool', 'practice', '', null, timestamptz '2030-03-04 18:45-08',
    timestamptz '2030-03-04 20:30-08', timestamptz '2030-02-01 00:00-08', timestamptz '2030-03-04 16:45-08'),
  ('ef600000-0000-0000-0000-0000000000a2', 'CCSF', 'event', 'Spring Invitational', 2500,
    timestamptz '2030-03-07 09:00-08', timestamptz '2030-03-07 17:00-08', timestamptz '2030-02-01 00:00-08',
    timestamptz '2030-03-06 09:00-08'),
  ('ef600000-0000-0000-0000-0000000000a3', 'MLK Pool', 'practice', '', null, timestamptz '2030-03-11 18:45-07',
    timestamptz '2030-03-11 20:30-07', timestamptz '2030-02-01 00:00-08', timestamptz '2030-03-11 16:45-07');
insert into public.signups (id, practice_id, user_id, role, status, amount_cents, paid_via,
  stripe_payment_intent) values
  ('ef600000-0000-0000-0000-0000000000b1', 'ef600000-0000-0000-0000-0000000000a1', :'A1', 'field', 'confirmed', 1500,
    'stripe', 'pi_rep_1'),
  ('ef600000-0000-0000-0000-0000000000b2', 'ef600000-0000-0000-0000-0000000000a2', :'A1', 'field', 'confirmed', 2500,
    'stripe', 'pi_rep_2'),
  ('ef600000-0000-0000-0000-0000000000b3', 'ef600000-0000-0000-0000-0000000000a3', :'A2', 'field', 'confirmed', 1500,
    'manual', null);
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, payment_intent, fee_cents,
  refund_for, created_at) values
  (:'A1', 'ef600000-0000-0000-0000-0000000000b1', 'drop_in', 'Practice Mon Mar 4', 1500, 'pi_rep_1', null, 74, null,
    timestamptz '2030-03-01 10:00-08'),
  (:'A1', 'ef600000-0000-0000-0000-0000000000b1', 'refund', 'Refund: Practice Mon Mar 4', -750, 're_rep_1', null, null,
    'pi_rep_1', timestamptz '2030-03-04 12:00-08'),
  (:'A1', 'ef600000-0000-0000-0000-0000000000b2', 'drop_in', 'Spring Invitational', 2500, 'pi_rep_2', null, null, null,
    timestamptz '2030-03-02 10:00-08'),
  (:'A2', null, 'membership', 'Monthly membership', 4500, 'in_rep_3', 'pi_rep_3', 161, null,
    timestamptz '2030-03-03 10:00-08'),
  (:'A2', null, 'refund', 'Refund: Monthly membership', -4500, 're_rep_3', null, null, 'pi_rep_3',
    timestamptz '2030-04-01 10:00-07'),
  (:'A2', null, 'drop_in', 'Practice in February', 1500, 'pi_rep_4', null, 74, null, timestamptz '2030-02-28 23:30-08');
select pg_temp.as_user(:'COACH');
set role authenticated;
create temp table rep as select * from public.coach_money_report('2030-03-01', '2030-03-31');
create temp table rep_lines as select * from public.coach_money_lines('2030-03-01', '2030-04-30');
reset role;
select pg_temp.chk('016: the treasurer''s report adds up each month by what was paid for, net of refunds and Stripe'
    ' fees',
  (select payments = 1 and gross_cents = 1500 and refunds_cents = 750 and fees_cents = 74 and net_cents = 676
    and fees_unknown = 0
   from rep where category = 'Practices')
  and (select gross_cents = 2500 and fees_unknown = 1 and net_cents = 2500 from rep where category = 'Events')
  and (select gross_cents = 4500 and refunds_cents = 0 and net_cents = 4339 from rep where category = 'Memberships')
  and (select payments = 1 and gross_cents = 1500 and net_cents = 1500 from rep where category = 'Paid to a coach')
  and (select count(*) = 4 and bool_and(month = '2030-03-01') from rep));
select pg_temp.chk('016: a refund counts in the month it was made, against the membership it refunded; months use'
    ' Pacific time',
  (select category = 'Memberships' and month = '2030-04-01' from rep_lines where stripe_id = 're_rep_3')
  and not exists (select 1 from rep_lines where stripe_id = 'pi_rep_4'));
-- Attendance: two practices five weeks back (one full, with a no-show, a late cancel and a waitlist), and TeamUp
-- history
-- eight weeks ago (one row already carried over onto an app session, which is not counted twice).
-- A Wednesday at noon Pacific, five weeks back, so the two sessions an hour apart always fall in the same week and on
-- the same day, whatever time the tests run. Use a dedicated pool label to avoid other fixtures in those slots.
select (date_trunc('week', now() at time zone 'America/Los_Angeles') - interval '5 weeks' + interval '2 days 12 hours')
  at time zone 'America/Los_Angeles' as t35 \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
  ('ef600000-0000-0000-0000-0000000000c1', 'Attendance report pool', :'t35'::timestamptz,
    :'t35'::timestamptz + interval '105 minutes', 2, 1, now() - interval '40 days',
    (:'t35'::timestamptz - interval '2 hours')),
  ('ef600000-0000-0000-0000-0000000000c2', 'Attendance report pool', :'t35'::timestamptz + interval '1 hour',
    :'t35'::timestamptz + interval '165 minutes', 4, 0, now() - interval '40 days',
    (:'t35'::timestamptz - interval '1 hour'));
insert into public.signups (practice_id, user_id, role, status, amount_cents, paid_via, no_show, late_cancel,
  cancel_reason) values
  ('ef600000-0000-0000-0000-0000000000c1', :'A1', 'field', 'confirmed', 0, 'membership', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A2', 'field', 'confirmed', 1500, 'stripe', true, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A3', 'goalie', 'confirmed', 1500, 'stripe', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c1', :'A4', 'field', 'waitlist', 1500, null, false, false, null),
  ('ef600000-0000-0000-0000-0000000000c2', :'A1', 'field', 'confirmed', 0, 'membership', false, false, null),
  ('ef600000-0000-0000-0000-0000000000c2', :'A4', 'field', 'cancelled', 1500, null, false, true, 'self');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id) values
  ('tu1@x.com', 'TU One', now() - interval '56 days', 'Water Polo Practice', 'attended', null),
  ('tu2@x.com', 'TU Two', now() - interval '56 days', 'Water Polo Practice', 'registered', null),
  ('tu3@x.com', 'TU Three', now() - interval '56 days', 'Water Polo Practice', 'no show', null),
  ('tu1@x.com', 'TU One', now() - interval '54 days', 'Water Polo Practice', 'late cancelled', null),
  ('tu2@x.com', 'TU Two', now() - interval '56 days', 'Water Polo Practice', 'attended',
    'ef600000-0000-0000-0000-0000000000c1');
select date_trunc('week', (:'t35'::timestamptz) at time zone 'America/Los_Angeles')::date as app_week,
       date_trunc('week', (now() - interval '56 days') at time zone 'America/Los_Angeles')::date as tu_week,
       date_trunc('week', (now() - interval '54 days') at time zone 'America/Los_Angeles')::date as tu_week2 \gset
-- That row came over as A2's app signup (034 counts a matched TeamUp booking only while it is not carried over).
insert into teamup.customers (email, name, linked_user) values ('tu2@x.com', 'TU Two', :'A2');
update public.signups set from_teamup = true where practice_id = 'ef600000-0000-0000-0000-0000000000c1'
  and user_id = :'A2';
select pg_temp.as_user(:'COACH');
set role authenticated;
create temp table wk as select * from public.coach_attendance_weeks(12);
create temp table slots as select * from public.coach_attendance_slots(60);
reset role;
update public.signups set from_teamup = false where practice_id = 'ef600000-0000-0000-0000-0000000000c1'
  and user_id = :'A2';
delete from teamup.customers where email = 'tu2@x.com';
select pg_temp.chk('016: attendance per week counts sessions, players who came, no-shows, late cancels, spots and the'
    ' waitlist',
  (select sessions = 2 and attended = 3 and players = 2 and no_shows = 1 and late_cancels = 1 and spots = 7
    and waitlisted = 1
   from wk where week = :'app_week' and source = 'app')
  and (select count(*) = 12 from wk) and (select count(distinct week) = 12 from wk));
select pg_temp.chk('016: TeamUp history continues the trend, without the rows already carried over',
  (select sum(sessions) = case when :'tu_week' = :'tu_week2' then 2 else 2 end and sum(attended) = 2
    and sum(no_shows) = 1
          and sum(late_cancels) = 1 from wk where week in (:'tu_week',
            :'tu_week2') and source = 'teamup' and spots is null)
  and (select players = 2 from wk where week = :'tu_week' and source = 'teamup'));
select pg_temp.chk('016: each weekly time slot shows how full it runs and how many waited',
  (select sessions = 1 and avg_attended = 2.0 and avg_spots = 3.0 and fill_pct = 67 and avg_waitlisted = 1.0
    and no_shows = 1
   from slots where place = 'Attendance report pool'
     and weekday = extract(isodow from (:'t35'::timestamptz) at time zone 'America/Los_Angeles')
     and start_time = to_char((:'t35'::timestamptz) at time zone 'America/Los_Angeles', 'FMHH12:MI AM'))
  and (select fill_pct = 25 and late_cancels = 1 from slots where place = 'Attendance report pool'
       and start_time = to_char((:'t35'::timestamptz + interval '1 hour') at time zone 'America/Los_Angeles',
         'FMHH12:MI AM')
       and weekday = extract(isodow from (:'t35'::timestamptz + interval '1 hour') at time zone
         'America/Los_Angeles')));
select pg_temp.as_user(:'A1');
select pg_temp.fails('016: players cannot read the treasurer''s report',
  'select * from public.coach_money_report(''2030-01-01'', ''2030-12-31'')', 'Coaches only');
select pg_temp.fails('...or attendance trends', 'select * from public.coach_attendance_weeks(4)',
  'Coaches and admins only');

-- ---- 017: security hardening ------------------------------------------------
reset role;
-- New functions start closed, and players can run exactly the functions meant for them.
select pg_temp.chk('017/024/026/029/030/034: signed-in users can run exactly these TeamUp and app database functions',
  (select array_agg(p.proname::text order by p.proname collate "C") from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute'))
  = array[
    'accept_agreement', 'checkout_status', 'claim_held_spot', 'claim_spot', 'clear_my_discount_code',
      'coach_account_credit',
    'coach_activity', 'coach_add_player', 'coach_add_practices', 'coach_attendance_sessions', 'coach_attendance_slots',
    'coach_attendance_weeks', 'coach_birthdays', 'coach_cancel_staff_invite', 'coach_change_account_credit',
      'coach_credit_balances', 'coach_discount_codes',
    'coach_edit_agreement', 'coach_edit_practices', 'coach_end_pause', 'coach_failed_payments', 'coach_grant_credits',
    'coach_invite', 'coach_invite_staff', 'coach_mark_paid', 'coach_member_credits', 'coach_member_history',
      'coach_member_note',
    'coach_members', 'coach_money_checks', 'coach_money_lines', 'coach_money_report', 'coach_owed',
    'coach_pack_refund_quote', 'coach_pauses', 'coach_problems', 'coach_publish_agreement', 'coach_refund_as_credit',
    'coach_refund_pack_as_credit', 'coach_refunds_due', 'coach_renewals', 'coach_review_money_problem',
      'coach_revoke_credits', 'coach_save_discount_code',
    'coach_save_pause', 'coach_set_blocked', 'coach_set_complimentary', 'coach_set_no_show', 'coach_set_role',
    'coach_set_staff_note', 'coach_set_tier', 'coach_staff_invites', 'coach_teamup_duplicates', 'coach_teamup_history',
      'coach_teamup_import',
    'coach_teamup_import_begin', 'coach_teamup_import_chunk', 'coach_teamup_import_fail', 'coach_teamup_import_publish',
    'coach_teamup_link', 'coach_teamup_match_registrations', 'coach_teamup_merge', 'coach_teamup_not_same',
      'coach_teamup_people',
    'coach_teamup_set_email', 'coach_teamup_summary', 'coach_teamup_sync', 'coach_teamup_unlink', 'coach_usaw_warnings',
    'coach_waive_owed', 'confirm_my_profile', 'is_admin', 'is_coach', 'is_staff',
    'my_account_closing', 'my_account_credit', 'my_cancellation_quote', 'my_data', 'my_discount_code', 'my_history',
    'my_membership', 'my_membership_terms', 'my_owed', 'my_pack', 'my_price',
    'my_prices', 'my_teamup_history', 'public_schedule', 'remove_push_subscription', 'save_push_subscription',
    'self_check_in', 'set_card_charge_ok', 'set_my_discount_code', 'staff_check_in', 'staff_checkin_code',
    'staff_find_players', 'staff_roster', 'staff_set_teams', 'switch_role']);
select pg_temp.chk('017/029: signed-out visitors can run exactly one database function, the schedule with counts only',
  (select array_agg(p.proname::text) from pg_proc p where p.pronamespace = 'public'::regnamespace
    and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_schedule']);
create function public.zz_added_later() returns int language sql as $$ select 1 $$;
select pg_temp.chk('017: a function added by a later migration is closed to players and visitors until it is granted',
  not has_function_privilege('authenticated', 'public.zz_added_later()', 'execute')
  and not has_function_privilege('anon', 'public.zz_added_later()', 'execute'));
drop function public.zz_added_later();

-- Players may accept the current agreement, but cannot forge acceptance via the legacy profile timestamp.
insert into auth.users (id, email, raw_user_meta_data)
  values ('07000000-0000-0000-0000-0000000000f3', 'consent.test@x.com', '{"full_name":"Connie Test"}');
select pg_temp.chk('018: players cannot update the legacy consent timestamp directly',
  not has_column_privilege('authenticated', 'public.profiles', 'code_of_conduct_at', 'UPDATE'));
select pg_temp.as_user('07000000-0000-0000-0000-0000000000f3');
select pg_temp.fails('018: direct consent timestamp update is denied',
  'update public.profiles set code_of_conduct_at = now() where id = auth.uid()', 'permission denied');
set role authenticated;
select public.accept_agreement((select id from public.current_agreements where kind = 'code_of_conduct'));
reset role;
select pg_temp.chk('018: versioned acceptance remains available and records consent',
  exists (select 1 from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f3'
          and agreement_id = (select id from public.current_agreements where kind = 'code_of_conduct'))
  and (select code_of_conduct_at is not null from public.profiles where id = '07000000-0000-0000-0000-0000000000f3'));

-- Coaches need two-step sign-in (aal2).
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.chk('017: a coach signed in with only a password is not a coach yet', not public.is_coach());
set role authenticated;
select pg_temp.chk('...sees only their own profile, like a player', (select count(*) = 1 from public.profiles));
select pg_temp.chk('...and only their own signups', (select coalesce(bool_and(user_id = auth.uid()),
  true) from public.signups));
reset role;
select pg_temp.fails('...cannot run coach functions', 'select public.coach_set_no_show(gen_random_uuid(), true)',
  'Coaches and admins only');
select pg_temp.fails('...cannot make anyone a coach', 'select public.coach_set_role(''erin@x.com'', ''coach'')',
  'Admins only');
select pg_temp.fails('...cannot add practices',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() +'
      ' interval ''1 hour'', now(), now())', 'row-level security');
select set_config('request.jwt.claims', jsonb_build_object('sub', 'd0000000-0000-0000-0000-00000000000d')::text, false);
select pg_temp.chk('017: a token without a two-step level does not count as a coach', not public.is_coach());
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal2');
select pg_temp.chk('017: after two-step sign-in the coach is a coach again', public.is_coach());
set role authenticated;
select pg_temp.chk('...and sees every profile', (select count(*) > 1 from public.profiles));
reset role;

-- Making someone a coach needs a confirmed email; the only coach cannot be demoted.
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  values ('07000000-0000-0000-0000-0000000000f1', 'future.coach@x.com', '{"full_name":"Fay Future"}', null);
select pg_temp.fails('017: an account whose email is not confirmed cannot be made a coach',
  'select public.coach_set_role(''Future.Coach@x.com'', ''admin'')', 'No confirmed account');
select pg_temp.chk('...it stays a player',
  (select role = 'player' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));
update auth.users set email_confirmed_at = now() where id = '07000000-0000-0000-0000-0000000000f1';
set role authenticated;
select public.coach_set_role('Future.Coach@x.com', 'admin');
reset role;
select pg_temp.chk('...once the email is confirmed, an admin can promote it',
  (select role = 'admin' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));
create temp table coaches_before as select id from public.profiles where role = 'admin';
update public.profiles set role = 'player' where role = 'admin' and id <> 'd0000000-0000-0000-0000-00000000000d';
select pg_temp.fails('017/020: the only admin cannot be demoted',
  'select public.coach_set_role(''dave@x.com'', ''player'')', 'only admin');
select pg_temp.fails('...not even to coach', 'select public.coach_set_role(''dave@x.com'', ''coach'')', 'only admin');
update public.profiles set role = 'admin' where id in (select id from coaches_before);
set role authenticated;
select public.coach_set_role('future.coach@x.com', 'player');
reset role;
select pg_temp.chk('...with another admin around, an admin can be demoted',
  (select role = 'player' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));

-- Payment and agreement records are kept.
select pg_temp.fails('017: an account with payments cannot be deleted',
  'delete from auth.users where id = ''a0000000-0000-0000-0000-00000000000a''', 'payment or agreement records',
    'postgres');
select pg_temp.fails('017: an account that accepted an agreement cannot be deleted either',
  'delete from auth.users where id = ' || quote_literal('07000000-0000-0000-0000-0000000000f1'),
    'payment or agreement records', 'postgres');
select pg_temp.chk('...both accounts and their records are still there',
  exists (select 1 from public.payments where user_id = 'a0000000-0000-0000-0000-00000000000a')
  and exists (select 1 from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f1'));
insert into auth.users (id, email) values ('07000000-0000-0000-0000-0000000000f2', 'never.used@x.com');
delete from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f2';
delete from auth.users where id = '07000000-0000-0000-0000-0000000000f2';
select pg_temp.chk('017: an account with no payments or agreements can still be deleted',
  not exists (select 1 from public.profiles where id = '07000000-0000-0000-0000-0000000000f2'));

-- A practice with TeamUp registrations cannot be deleted, and cancelling goes through Cancel (refunds).
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('07000000-0000-0000-0000-0000000000a1', 'MLK Pool', now() + interval '20 days', now() + interval '20 days 2 hours',
   now() + interval '13 days', now() + interval '19 days'),
 ('07000000-0000-0000-0000-0000000000a2', 'MLK Pool', now() + interval '21 days', now() + interval '21 days 2 hours',
   now() + interval '14 days', now() + interval '20 days');
insert into teamup.attendances (email, status, practice_id, role)
  values ('reg@example.com', 'registered', '07000000-0000-0000-0000-0000000000a2', 'field');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.fails('017: a practice someone registered for in TeamUp cannot be deleted',
  'delete from public.practices where id = ''07000000-0000-0000-0000-0000000000a2''', 'cannot be deleted');
set role authenticated;
delete from public.practices where id = '07000000-0000-0000-0000-0000000000a1';
reset role;
select pg_temp.chk('...a practice nobody joined can still be deleted',
  not exists (select 1 from public.practices where id = '07000000-0000-0000-0000-0000000000a1'));
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('07000000-0000-0000-0000-0000000000a3', 'MLK Pool', now() + interval '22 days', now() + interval '22 days 2 hours',
   now() + interval '15 days', now() + interval '21 days');
select pg_temp.fails('017: a coach cannot cancel a practice straight through the API (that would skip refunds)',
  'update public.practices set cancelled = true where id = ''07000000-0000-0000-0000-0000000000a3''',
    'Use Cancel in Coach tools');
select public.cancel_practice_db('07000000-0000-0000-0000-0000000000a3', 'd0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('...Cancel in Coach tools (cancel_practice_db) still cancels it',
  (select cancelled from public.practices where id = '07000000-0000-0000-0000-0000000000a3'));
set role authenticated;
update public.practices set cancelled = false where id = '07000000-0000-0000-0000-0000000000a3';
reset role;
select pg_temp.chk('...and a coach can still reopen it',
  (select not cancelled from public.practices where id = '07000000-0000-0000-0000-0000000000a3'));

-- Agreement links must be https://.
select id as ag from public.current_agreements where kind = 'usa_water_polo' \gset
select pg_temp.fails('017: an agreement link cannot be a javascript: address',
  'update public.agreements set url = ''javascript:alert(1)'' where id = ' || quote_literal(:'ag'), 'https://',
    'postgres');
select pg_temp.fails('...or a plain http:// address',
  'update public.agreements set url = ''http://example.org/rules'' where id = ' || quote_literal(:'ag'), 'https://',
    'postgres');
update public.agreements set url = '  https://example.org/rules  ' where id = :'ag';
select pg_temp.chk('...an https:// link is kept (trimmed)',
  (select url = 'https://example.org/rules' from public.agreements where id = :'ag'));
update public.agreements set url = '' where id = :'ag';
select pg_temp.chk('...and clearing the link stores no link',
  (select url is null from public.agreements where id = :'ag'));

-- ---- 019: the capacity fixes take effect in the functions that run ----------------------------------------------
-- (The behaviour is checked near the top: switching waitlist lists keeps the queue order, and a coach cannot mark a
-- waitlisted player paid on a full list. Taking turns can only be seen with two connections at once; these check that
-- the functions that hand out a membership practice take the turn first.)
select pg_temp.chk('019: signing up takes its turn per member and month before counting membership practices',
  position('public.lock_membership_bucket(' in pg_get_functiondef('public.claim_spot(uuid, text)'::regprocedure))
    between 1 and position('public.pricing_for(' in pg_get_functiondef('public.claim_spot(uuid, text)'::regprocedure)));
select pg_temp.chk('...and so does an automatic waitlist promotion',
  position('public.lock_membership_bucket(' in pg_get_functiondef('public.promote_waitlist(uuid)'::regprocedure))
    between 1 and position('public.pricing_for(' in pg_get_functiondef('public.promote_waitlist(uuid)'::regprocedure)));
select pg_temp.chk('...and players cannot call the turn-taking function directly',
  not has_function_privilege('authenticated', 'public.lock_membership_bucket(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.lock_membership_bucket(uuid, timestamptz)', 'execute'));

-- ---- 020: a person's whole history: this app and TeamUp together --------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
 ('f2000000-0000-0000-0000-0000000000a1', 'hist@x.com', '{"full_name":"Hana History"}'),
 ('f2000000-0000-0000-0000-0000000000a2', 'other.hist@x.com', '{"full_name":"Omar Other"}');
insert into public.practices (id, title, kind, name, starts_at, ends_at, opens_at, cancel_by, cancelled,
  fee_cents) values
 ('f2100000-0000-0000-0000-000000000001', 'MLK Pool', 'practice', '', now() - interval '10 days',
   now() - interval '10 days' + interval '2 hours', now() - interval '17 days', now() - interval '10 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000002', 'MLK Pool', 'practice', '', now() - interval '8 days',
   now() - interval '8 days' + interval '2 hours', now() - interval '15 days', now() - interval '8 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000003', 'CCSF', 'practice', '', now() - interval '6 days',
   now() - interval '6 days' + interval '2 hours', now() - interval '13 days', now() - interval '6 days 2 hours',
   false, 1500),
 ('f2100000-0000-0000-0000-000000000004', 'MLK Pool', 'practice', '', now() - interval '4 days',
   now() - interval '4 days' + interval '2 hours', now() - interval '11 days', now() - interval '4 days 2 hours', true,
   1500),
 ('f2100000-0000-0000-0000-000000000005', 'MLK Pool', 'practice', '', now() + interval '5 days',
   now() + interval '5 days 2 hours', now() - interval '2 days', now() + interval '5 days' - interval '2 hours', false,
   1500),
 ('f2100000-0000-0000-0000-000000000006', 'MLK Pool', 'practice', '', now() + interval '6 days',
   now() + interval '6 days 2 hours', now() - interval '1 day', now() + interval '6 days' - interval '2 hours', false,
   1500),
 ('f2100000-0000-0000-0000-000000000007', 'Aquatic Park', 'event', 'Summer Social', now() - interval '3 days',
   now() - interval '3 days' + interval '3 hours', now() - interval '20 days', now() - interval '3 days 2 hours',
   false, 2500);
insert into public.signups (practice_id, user_id, role, status, amount_cents, paid_via, no_show, late_cancel,
  cancel_reason, cancelled_at, from_teamup) values
 ('f2100000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 0,
   'membership', false, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-0000000000a1', 'goalie', 'confirmed', 1500,
   'stripe', true, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 1500, 'stripe',
   false, true, 'self', now() - interval '6 days 1 hour', false),
 ('f2100000-0000-0000-0000-000000000004', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 0,
   'membership', false, false, 'practice_cancelled', now() - interval '5 days', false),
 ('f2100000-0000-0000-0000-000000000005', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 1500, 'stripe',
   false, false, null, null, false),
 ('f2100000-0000-0000-0000-000000000006', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 0, 'teamup',
   false, false, null, null, true),
 ('f2100000-0000-0000-0000-000000000007', 'f2000000-0000-0000-0000-0000000000a1', 'field', 'cancelled', 0, null, false,
   false, 'expired', now() - interval '19 days', false);
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, created_at) values
 ('f2000000-0000-0000-0000-0000000000a1', 'drop_in', 'Practice · MLK Pool', 1500, 'pi_hist_1',
   now() - interval '9 days'),
 ('f2000000-0000-0000-0000-0000000000a1', 'refund', 'Refund: Practice · CCSF', -750, 're_hist_1',
   now() - interval '6 days');
insert into teamup.customers (email, name, linked_user, linked_at) values
 ('hist@x.com', 'Hana History', 'f2000000-0000-0000-0000-0000000000a1', now()),
 ('other.hist@x.com', 'Omar Other', 'f2000000-0000-0000-0000-0000000000a2', now())
on conflict (email) do update set linked_user = excluded.linked_user, linked_at = excluded.linked_at;
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership, status,
  practice_id, role) values
 ('hist@x.com', 'Hana History', now() - interval '400 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Attended', null, null),
 ('hist@x.com', 'Hana History', now() - interval '390 days', 'Water Polo Practice', 'CCSF', 'Drop in', '',
   'Registered', null, null),
 ('hist@x.com', 'Hana History', now() - interval '380 days', 'Water Polo Practice', 'MLK Pool', 'Drop in', '',
   'No show', null, null),
 ('hist@x.com', 'Hana History', now() - interval '370 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Late Cancelled', null, null),
 ('hist@x.com', 'Hana History', now() + interval '6 days', 'Water Polo Practice', 'MLK Pool', 'Membership',
   'Monthly Membership - Recurring', 'Registered', 'f2100000-0000-0000-0000-000000000006', 'field'),
 ('other.hist@x.com', 'Omar Other', now() - interval '200 days', 'Water Polo Practice', 'MLK Pool', 'Drop in', '',
   'Attended', null, null);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, description,
  refunds_cents) values
 ('hist@x.com', 'Hana History', 'Paid', (now() - interval '390 days')::date, 1500, now() - interval '390 days',
   'Class Registration: Water Polo Practice', 0),
 ('hist@x.com', 'Hana History', 'Paid', (now() - interval '420 days')::date, 4500, now() - interval '420 days',
   'Membership Purchase: Monthly Membership - Recurring', 1500),
 ('hist@x.com', 'Hana History', 'Failed', (now() - interval '380 days')::date, 4500, null,
   'Membership Purchase: Monthly Membership - Recurring', 0),
 ('other.hist@x.com', 'Omar Other', 'Paid', (now() - interval '200 days')::date, 1500, now() - interval '200 days',
   'Class Registration: Water Polo Practice', 0);
insert into teamup.memberships (email, customer_name, membership, type, status, start_date) values
 ('hist@x.com', 'Hana History', 'Monthly Membership - Recurring', 'recurring plan', 'cancelled',
   (now() - interval '420 days')::date);

select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a1', 'aal1');
select public.my_history() as hist \gset
select pg_temp.chk('020: a player sees every session they booked, here and in TeamUp, newest first',
  (select string_agg(x ->> 'status',
    ',' order by n) from jsonb_array_elements(:'hist'::jsonb -> 'sessions') with ordinality t(x, n))
  = 'booked,booked,session cancelled,late cancel,no-show,came,late cancel,no-show,came,came');
select pg_temp.chk('...with the pool, field or goalie, how it was paid, and TeamUp sessions marked as TeamUp',
  (:'hist'::jsonb -> 'sessions' -> 5 ->> 'venue') = 'MLK Pool'
    and (:'hist'::jsonb -> 'sessions' -> 5 ->> 'paid_with') = 'membership'
  and (:'hist'::jsonb -> 'sessions' -> 4 ->> 'role') = 'goalie'
  and (select count(*) = 4 from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->> 'source' = 'teamup')
  and (:'hist'::jsonb -> 'sessions' -> 9 ->> 'paid_with') = 'Membership: Monthly Membership - Recurring');
select pg_temp.chk('...a payment that was never finished is left out (they never had the spot)',
  not exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->> 'what' = 'Summer Social'));
select pg_temp.chk('...a TeamUp registration carried over onto a session here shows once, as this app''s signup',
  (select count(*) = 1 and bool_and(x ->> 'source' = 'app') from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x
   where (x ->> 'starts_at')::timestamptz > now() + interval '5 days 12 hours'));
select pg_temp.chk('...with totals: came, booked, cancels, late cancels, no-shows, and when they first came',
  (:'hist'::jsonb -> 'totals') @>
    '{"came": 3, "booked": 2, "cancelled": 2, "late_cancels": 2, "no_shows": 2, "from_teamup": 4}'
  and (:'hist'::jsonb -> 'totals' ->> 'first_came')::timestamptz < now() - interval '399 days');
select pg_temp.chk('...and every payment in both: paid (a failed TeamUp payment is not counted) and refunded',
  jsonb_array_length(:'hist'::jsonb -> 'payments') = 5
  and (:'hist'::jsonb -> 'totals') @> '{"paid_cents": 7500, "refunded_cents": 2250}'
  and (:'hist'::jsonb -> 'payments' -> 0 ->> 'source') = 'app');
select pg_temp.chk('...and their TeamUp memberships',
  jsonb_array_length(:'hist'::jsonb -> 'teamup_memberships') = 1);
select pg_temp.chk('036: TeamUp sessions read "Practice", not TeamUp''s class name',
  (select bool_and(x ->> 'what' = 'Practice') from jsonb_array_elements(:'hist'::jsonb -> 'sessions') x where x ->>
    'source' = 'teamup'));
select pg_temp.chk('...and TeamUp payments drop "Class Registration:" and "Membership Purchase:"',
  exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' = 'Practice')
  and exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' =
    'Monthly Membership - Recurring')
  and not exists (select 1 from jsonb_array_elements(:'hist'::jsonb -> 'payments') x where x ->> 'description' ~*
    '(registration|purchase):'));
select pg_temp.chk('...while what was imported stays exactly as TeamUp wrote it',
  (select count(*) = 2 from teamup.invoices where email = 'hist@x.com' and description like 'Membership Purchase: %')
  and (select count(*) = 1 from teamup.invoices where email = 'hist@x.com'
    and description = 'Class Registration: Water Polo Practice'));
select pg_temp.chk('036/037: TeamUp names: practices, goalie practices, Olympic Club, bootcamps and memberships',
  teamup.nice_item('Class Registration: Water Polo Practice at Martin Luther King Jr. Pool on Tuesday, Aug. 18, 2026,'
      ' 6:45 p.m.')
    = 'Practice at Martin Luther King Jr. Pool on Tuesday, Aug. 18, 2026, 6:45 p.m.'
  and teamup.nice_item('Class Registration: Goalie - Water Polo Practice at CCSF on Thursday, May 4, 2023, 7 p.m.')
    = 'Practice (goalie) at CCSF on Thursday, May 4, 2023, 7 p.m.'
  and teamup.nice_item('Class Registration: Olympic Club at Olympic Club on Sunday, Jan. 18, 2026, 1:30 p.m.')
    = 'Olympic Club on Sunday, Jan. 18, 2026, 1:30 p.m.'
  and teamup.nice_item('Class Registration: Goalie - Olympic Club at Olympic Club on Sunday, Feb. 15, 2026, 12 p.m.')
    = 'Olympic Club (goalie) on Sunday, Feb. 15, 2026, 12 p.m.'
  and teamup.nice_item('Course Registration: Olympic Club') = 'Olympic Club'
  and teamup.nice_item('Course Registration: Taster Practice (Bootcamp)') = 'Taster Practice (Bootcamp)'
  and teamup.nice_item('Membership Purchase: Monthly Membership - Recurring') = 'Monthly Membership - Recurring'
  and teamup.nice_item('Membership Purchase: Annual Membership - Bills Once (SF Tsunami Water Polo)') =
    'Annual Membership - Bills Once'
  and teamup.nice_item('Monthly Membership - Recurring: 07/26/2025') = 'Monthly Membership - Recurring: 07/26/2025'
  and teamup.nice_item('Class Registration: Water Polo Practice at CCSF on Thursday, Jan. 16, 2025, 7 p.m., Membership'
      ' Purchase: Annual Membership - Bills Once (SF Tsunami Water Polo)')
    = 'Practice at CCSF on Thursday, Jan. 16, 2025, 7 p.m.; Annual Membership - Bills Once'
  and teamup.nice_item('Quarterly Membership - Recurring') = 'Quarterly Membership - Recurring'
  and teamup.nice_item(null) is null
  and teamup.session_name('Goalie - Water Polo Practice') = 'Practice'
  and teamup.session_name('Goalie - Olympic Club') = 'Olympic Club'
  and teamup.session_name('Water Polo Bootcamp!') = 'Water Polo Bootcamp!' and teamup.session_name('') = 'Session');
select s.user_id as oc_user from public.signups s
  where s.practice_id = :'OC' and coalesce(s.cancel_reason, '') <> 'expired' order by s.created_at limit 1 \gset
select pg_temp.chk('037: this app''s own Olympic Club sessions read "Olympic Club" in history',
  exists (select 1 from jsonb_array_elements(public.history_for(:'oc_user') -> 'sessions') x
          where x ->> 'source' = 'app' and x ->> 'what' = 'Olympic Club'));
select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a2', 'aal1');
select pg_temp.chk('020: another player sees only their own history',
  (select jsonb_array_length(public.my_history() -> 'sessions') = 1
    and (public.my_history() -> 'totals' ->> 'paid_cents')::int = 1500));
select pg_temp.fails('...and cannot open someone else''s',
  'select public.coach_member_history(''f2000000-0000-0000-0000-0000000000a1'')', 'Coaches only');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.fails('...nor can a coach signed in with only a password',
  'select public.coach_member_history(''f2000000-0000-0000-0000-0000000000a1'')', 'Coaches only');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('020: a coach with two-step sign-in sees a player''s whole history, the same as the player does',
  public.coach_member_history('f2000000-0000-0000-0000-0000000000a1') = :'hist'::jsonb);
select pg_temp.as_user('');
select pg_temp.fails('...and nobody signed out sees any', 'select public.my_history()', 'Sign in first');
select pg_temp.chk('...the shared function behind both cannot be called directly',
  not has_function_privilege('authenticated', 'public.history_for(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.history_for(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.my_history()', 'execute'));
reset role;

-- ---- 021: the TeamUp tab shows a TeamUp person's whole history, with no limit ---------------------------------------
reset role;
insert into teamup.customers (email, name) values ('tu.only@x.com', 'Terry Only');
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership, status)
select 'tu.only@x.com', 'Terry Only', now() - make_interval(days => 7 * g), 'Water Polo Practice', 'MLK Pool',
  'Drop in', '',
  case g when 3 then 'No show' when 5 then 'Late Cancelled' else 'Attended' end
from generate_series(1, 70) g;
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership,
  status) values
 ('tu.only@x.com', 'Terry Only', now() + interval '4 days', 'Water Polo Practice', 'CCSF', 'Drop in', '', 'Registered'),
 ('tu.only@x.com', 'Terry Only', now() - interval '600 days', 'Water Polo Practice', 'CCSF', 'Drop in', '',
   'Registered');
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, description,
  refunds_cents) values
 ('tu.only@x.com', 'Terry Only', 'Paid', (now() - interval '30 days')::date, 1500, now() - interval '30 days',
   'Class Registration: Water Polo Practice', 1500),
 ('tu.only@x.com', 'Terry Only', 'Paid', (now() - interval '60 days')::date, 1500, now() - interval '60 days',
   'Class Registration: Water Polo Practice', 0);
insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo) values
 ('tu.only@x.com', 'Terry Only', '2025-01-01', 2000, 500, 'Credit for a cancelled practice');
select id as tu_only from teamup.customers where email = 'tu.only@x.com' \gset
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_teamup_history(:'tu_only') as tuh \gset
select pg_temp.chk('021: the TeamUp tab gets every one of a TeamUp person''s sessions, not just the first 60',
  jsonb_array_length(:'tuh'::jsonb -> 'sessions') = 72
  and (:'tuh'::jsonb -> 'sessions' -> 0 ->> 'status') = 'booked'
    and (:'tuh'::jsonb -> 'sessions' -> 71 ->> 'status') = 'came');
select pg_temp.chk('...with the same statuses and totals as a member''s history',
  (:'tuh'::jsonb -> 'totals') @>
    '{"came": 69, "booked": 1, "no_shows": 1, "late_cancels": 1, "cancelled": 1, "from_teamup": 72}'
  and (:'tuh'::jsonb -> 'sessions' -> 3 ->> 'status') = 'no-show'
    and (:'tuh'::jsonb -> 'sessions' -> 5 ->> 'status') = 'late cancel');
select pg_temp.chk('...their payments, with refunds, and their account credit',
  jsonb_array_length(:'tuh'::jsonb -> 'payments') = 2
    and (:'tuh'::jsonb -> 'totals') @> '{"paid_cents": 3000, "refunded_cents": 1500}'
  and (:'tuh'::jsonb -> 'account_credits' -> 0 ->> 'balance_cents')::int = 500);
select pg_temp.chk('...and what it returned before is still there',
  jsonb_array_length(:'tuh'::jsonb -> 'attendances') = 72 and jsonb_array_length(:'tuh'::jsonb -> 'invoices') = 2);
select pg_temp.as_user('f2000000-0000-0000-0000-0000000000a1');
select pg_temp.fails('021: players cannot read a TeamUp person''s history',
  'select public.coach_teamup_history(' || quote_literal(:'tu_only') || ')', 'Coaches only');
select pg_temp.chk('...a member''s own history is unchanged by the shared TeamUp parts',
  public.my_history() = :'hist'::jsonb);
reset role;
select pg_temp.chk('...and the shared parts cannot be called directly',
  not has_function_privilege('authenticated', 'teamup.history_parts(text[], uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.history_totals(jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'teamup.session_status(text, timestamptz)', 'execute'));

-- ---- 022: a tab must be paid before the next signup ------------------------------------------------------------
reset role;
\set OB1 ec100000-0000-0000-0000-000000000001
\set OB2 ec200000-0000-0000-0000-000000000002
\set OB3 ec300000-0000-0000-0000-000000000003
\set OBX ec400000-0000-0000-0000-000000000004
\set OP ec900000-0000-0000-0000-000000000001
\set OP2 ec900000-0000-0000-0000-000000000002
\set OE ec900000-0000-0000-0000-000000000003
\set OF ec900000-0000-0000-0000-000000000004
\set OG ec900000-0000-0000-0000-000000000005
\set OH ec900000-0000-0000-0000-000000000006
insert into auth.users (id, email, raw_user_meta_data) values
  (:'OB1', 'ob1@example.com', '{"full_name":"Owen One"}'), (:'OB2', 'ob2@example.com', '{"full_name":"Owen Two"}'),
  (:'OB3', 'ob3@example.com', '{"full_name":"Owen Three"}'), (:'OBX', 'obx@example.com', '{"full_name":"Owen Filler"}');
update public.profiles set code_of_conduct_at = now() where id in (:'OB1', :'OB2', :'OB3', :'OBX');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'OB1', :'OB2', :'OB3',
    :'OBX']::uuid[]) u on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'OP', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 5, 0, 1500),
 (:'OP2', 'MLK Pool', now() - interval '2 days', now() - interval '2 days' + interval '2 hours', 5, 0, 1500),
 (:'OF', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 1, 0, 1500),
 (:'OG', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 5, 0, 1500),
 (:'OH', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', 1, 0, 1500);
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'OE', 'event', 'Beach day', 'Aquatic Park', now() - interval '4 hours', now() - interval '1 hour', 2500, 10, 0);
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values
 (:'OF', :'OBX', 'field', 'confirmed', 'manual', 1500), (:'OH', :'OBX', 'field', 'confirmed', 'manual', 1500);
select public.apply_subscription(:'OB3', null, :'monthly', 'sub_owed_ob3', 'active', now() + interval '20 days', false);
select pg_temp.as_user(:'OB1');
select public.claim_spot(:'OF', 'field');
select pg_temp.as_user(:'OB2');
select public.claim_spot(:'OF', 'field');
select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OP', :'OB1', 'field') ->> 'signup_id') as ob1_owed \gset

select pg_temp.as_user(:'OB1');
select pg_temp.chk('022: someone who owes sees why they cannot sign up, with the amount and the session',
  (public.my_price(:'OG') ->> 'problem') like 'You owe $15 for MLK Pool, % Pay it, then you can sign up.');
select pg_temp.fails('022: ...and cannot sign up', format('select public.claim_spot(%L, ''field'')', :'OG'),
  'You owe $15 for');
select pg_temp.fails('022: ...or join a waitlist', format('select public.claim_spot(%L, ''field'')', :'OH'),
  'You owe $15 for');
select pg_temp.as_user(:'OB2');
select pg_temp.chk('022: someone else is not affected', (public.my_price(:'OG') ->> 'problem') is null);

reset role;
update public.signups set status = 'cancelled', cancelled_at = now() where practice_id = :'OF' and user_id = :'OBX';
select public.promote_waitlist(:'OF');
select pg_temp.chk('022: a waitlist promotion passes over someone who owes; they keep their place and the next person'
    ' gets the offer',
  (select status = 'waitlist' from public.signups where practice_id = :'OF' and user_id = :'OB1')
  and (select status = 'pending' and hold_expires_at > now() from public.signups where practice_id = :'OF'
    and user_id = :'OB2'));
update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null
  where practice_id = :'OF' and user_id = :'OB2';
select public.promote_waitlist(:'OF');
select pg_temp.chk('...an open spot is not offered to them while they owe',
  public.spots_taken(:'OF',
    'field') = 0 and (select status = 'waitlist' from public.signups where practice_id = :'OF' and user_id = :'OB1'));
select pg_temp.as_user(:'COACH');
select public.coach_mark_paid(:'ob1_owed');
reset role;
select pg_temp.chk('022: once it is paid, the spot they were passed over for is offered to them at once',
  (select status = 'pending' and hold_expires_at > now() and amount_cents = 1500 from public.signups
   where practice_id = :'OF' and user_id = :'OB1')
  and exists (select 1 from public.email_outbox where user_id = :'OB1' and kind = 'promoted'
    and subject like 'A spot opened%'));
select pg_temp.as_user(:'OB1');
select pg_temp.chk('...and they can sign up again', (public.claim_spot(:'OG', 'field')).status = 'pending'
  and (public.my_price(:'OH') ->> 'problem') is null);

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OE', :'OB3', 'field') ->> 'signup_id') as ob3_owed \gset
select pg_temp.as_user(:'OB3');
select pg_temp.chk('022: a member who owes for an event cannot sign up for a practice their membership covers',
  (public.my_price(:'OG') ->> 'via') = 'membership'
    and (public.my_price(:'OG') ->> 'problem') like 'You owe $25 for Beach day, %');
select pg_temp.fails('...', format('select public.claim_spot(%L, ''field'')', :'OG'), 'You owe $25 for');
select pg_temp.as_user(:'COACH');
select public.coach_waive_owed(:'ob3_owed');
select pg_temp.as_user(:'OB3');
select pg_temp.chk('...until a coach waives it', (public.claim_spot(:'OG', 'field')).paid_via = 'membership');

select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'OP', :'OB2', 'field') ->> 'signup_id') as ob2_a \gset
select (public.coach_add_player(:'OP2', :'OB2', 'field') ->> 'signup_id') as ob2_b \gset
select pg_temp.chk('022: a coach can still add someone who owes', :'ob2_b' <> '');
select pg_temp.as_user(:'OB2');
select pg_temp.chk('022: two sessions owed are added up',
  (public.my_price(:'OG') ->> 'problem') = 'You owe $30 for 2 sessions. Pay them, then you can sign up.');
reset role;
select public.confirm_paid(:'ob2_a', 'pi_owed_ob2', null, 1500, null);
select pg_temp.as_user(:'OB2');
select pg_temp.chk('...paying one by card leaves the other',
  (public.my_price(:'OG') ->> 'problem') like 'You owe $15 for MLK Pool, %');
reset role;
select pg_temp.chk('022: the new helpers cannot be called directly',
  not has_function_privilege('authenticated', 'public.owes(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.owed_problem(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owed_problem(uuid)', 'execute'));

-- ---- 024: staff levels -------------------------------------------------------
-- Admins keep every power; coaches see rosters and attendance only. Both need two-step sign-in.
insert into auth.users (id, email, raw_user_meta_data) values
  ('20200000-0000-0000-0000-0000000000c1', 'cora.coach@x.com', '{"full_name":"Cora Coach"}'),
  ('20200000-0000-0000-0000-0000000000a1', 'pat.player@x.com', '{"full_name":"Pat Player"}');
\set L_CO 20200000-0000-0000-0000-0000000000c1
\set L_PP 20200000-0000-0000-0000-0000000000a1
\set L_PR 20200000-0000-0000-0000-0000000000e1
\set L_UP 20200000-0000-0000-0000-0000000000e2
update public.profiles set medical_notes = 'Asthma: inhaler in bag' where id = :'L_PP';
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
  (:'L_PR', 'Staff test (over)', now() - interval '3 hours', now() - interval '1 hour', now() - interval '8 days',
    now() - interval '5 hours'),
  (:'L_UP', 'Staff test (upcoming)', now() + interval '2 days', now() + interval '2 days 2 hours',
    now() - interval '1 hour', now() + interval '1 day');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'L_PR', :'L_PP', 'field', 'confirmed', 'membership'),
  (:'L_UP', :'L_PP', 'field', 'confirmed', 'membership');
select id as l_su from public.signups where practice_id = :'L_PR' and user_id = :'L_PP' \gset
select id as l_su2 from public.signups where practice_id = :'L_UP' and user_id = :'L_PP' \gset

select pg_temp.chk('024: everyone who was a coach is now an admin (no coach-level accounts yet)',
  not exists (select 1 from public.profiles where role = 'coach')
    and exists (select 1 from public.profiles where role = 'admin'));
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set role authenticated;
select public.coach_set_role('Cora.Coach@x.com', 'coach');
reset role;
select pg_temp.chk('024: an admin can make someone a coach',
  (select role = 'coach' from public.profiles where id = :'L_CO'));
select pg_temp.chk('...and the activity log says which level',
  exists (select 1 from public.activity_log where action = 'role' and subject_user = :'L_CO'
    and summary like '%a coach (attendance only)%'));
select pg_temp.chk('...an admin is staff and gets the roster too',
  public.is_admin() and public.is_staff() and public.is_coach()
    and (select count(*) = 1 from public.staff_roster(array[:'L_PR'::uuid])));

select pg_temp.as_user(:'L_CO');
select pg_temp.chk('024: a coach is staff but not an admin',
  public.is_staff() and not public.is_admin() and not public.is_coach());
set role authenticated;
select pg_temp.chk('...sees the roster with what matters at the pool',
  (select first_name = 'Pat' and medical_notes like 'Asthma%' and emergency_phone is not null
    and paid_via = 'membership' and not no_show
   from public.staff_roster(array[:'L_PR'::uuid]) where user_id = :'L_PP'));
select pg_temp.chk('...but reads only their own row in profiles and signups', (select count(*) = 1 from public.profiles)
  and (select coalesce(bool_and(user_id = auth.uid()), true) from public.signups));
select pg_temp.chk('...and no one else''s payments', (select coalesce(bool_and(user_id = auth.uid()),
  true) from public.payments));
select public.coach_set_no_show(:'l_su'::uuid, true);
select pg_temp.chk('...reads attendance trends', (select count(*) >= 1 from public.coach_attendance_weeks(4))
  and (select count(*) >= 1 from public.coach_attendance_slots(30)));
reset role;
select pg_temp.chk('...marks a no-show', (select no_show from public.signups where id = :'l_su'));
select pg_temp.chk('...which the roster then shows',
  (select no_show and no_shows >= 1 from public.staff_roster(array[:'L_PR'::uuid]) where user_id = :'L_PP'));
select pg_temp.fails('...cannot mark someone paid',
  'select public.coach_mark_paid(' || quote_literal(:'l_su2') || '::uuid)', 'Coaches only');
select pg_temp.fails('...cannot add practices',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() +'
      ' interval ''1 hour'', now(), now())', 'row-level security');
set role authenticated;
update public.settings set drop_in_cents = 1;
update public.practices set field_cap = 99 where id = :'L_UP';
reset role;
select pg_temp.chk('...cannot change prices or practices (the updates touch nothing)',
  (select drop_in_cents <> 1 from public.settings)
    and (select field_cap <> 99 from public.practices where id = :'L_UP'));
select pg_temp.fails('...cannot open the members list', 'select * from public.coach_members(90)', 'Coaches only');
select pg_temp.fails('...cannot read the activity log', 'select * from public.coach_activity(null, null, 10)',
  'Coaches only');
select pg_temp.fails('...cannot change anyone''s level',
  'select public.coach_set_role(''pat.player@x.com'', ''admin'')', 'Admins only');
select pg_temp.fails('...cannot cancel a practice through the Edge Function (cancel_practice_db)',
  'select public.cancel_practice_db(' || quote_literal(:'L_UP') || '::uuid, ' || quote_literal(:'L_CO') || '::uuid)',
    'Coaches only', 'postgres');
select pg_temp.fails('...or take someone off a list (cancel_signup_db)',
  'select public.cancel_signup_db(' || quote_literal(:'l_su2') || '::uuid, ' || quote_literal(:'L_CO') ||
    '::uuid, true)', 'Not allowed', 'postgres');
select pg_temp.chk('...can''t close their account while they are staff',
  (public.account_closing(:'L_CO'::uuid) -> 'blockers')::text like '%Staff can''t close%');

select pg_temp.as_user(:'L_CO', 'aal1');
select pg_temp.chk('024: a coach without two-step sign-in is not staff', not public.is_staff());
select pg_temp.fails('...and gets no roster',
  'select * from public.staff_roster(array[' || quote_literal(:'L_PR') || '::uuid])', 'Coaches and admins only');
select pg_temp.as_user(:'L_PP');
select pg_temp.fails('024: a player gets no roster',
  'select * from public.staff_roster(array[' || quote_literal(:'L_PR') || '::uuid])', 'Coaches and admins only');
select pg_temp.fails('...cannot mark no-shows',
  'select public.coach_set_no_show(' || quote_literal(:'l_su') || '::uuid, false)', 'Coaches and admins only');
select pg_temp.fails('...and cannot read attendance trends', 'select * from public.coach_attendance_weeks(4)',
  'Coaches and admins only');

select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set role authenticated;
select public.coach_set_role('cora.coach@x.com', 'player');
reset role;
select pg_temp.chk('024: an admin can take coach access away',
  (select role = 'player' from public.profiles where id = :'L_CO'));
select pg_temp.chk('...logged as no staff access',
  exists (select 1 from public.activity_log where action = 'role' and subject_user = :'L_CO'
    and summary like '%a player (no staff access)%'));
select pg_temp.as_user(null);

-- ---- 019/025: the Dec 13 capacity fixes --------------------------------------
-- (The field/goalie waitlist switch and the full-list Mark paid checks above pass again because of 019.)
reset role;
\set R_PR 20210000-0000-0000-0000-0000000000e1
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
  (:'R_PR', 'Restore test', now() + interval '3 days', now() + interval '3 days 2 hours', 1, 1,
    now() - interval '1 hour', now() + interval '2 days');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'R_PR',
  'a0000000-0000-0000-0000-00000000000a', 'field', 'confirmed', 'manual');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values (:'R_PR', 'c0000000-0000-0000-0000-00000000000c', 'field', 'pending', now() - interval '1 minute', 1500);
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.fails('025: Mark paid on a hold that ran out, when someone else took the spot, is refused',
  format('select public.coach_mark_paid(%L)',
    (select id from public.signups where practice_id = :'R_PR' and user_id = 'c0000000-0000-0000-0000-00000000000c')),
  'list is full');
select pg_temp.chk('025: the membership lock is only for the database itself',
  not has_function_privilege('authenticated', 'public.lock_membership_bucket(uuid, timestamptz)', 'execute'));

-- ---- 026: check-in, teams, birthdays, walk-ins -------------------------------
reset role;
select pg_temp.chk('026: a birthday 5 days after the session', public.birthday_days('1990-12-20', '2026-12-15') = 5);
select pg_temp.chk('...5 days before', public.birthday_days('1990-12-10', '2026-12-15') = -5);
select pg_temp.chk('...across New Year, both ways', public.birthday_days('1990-01-02',
  '2026-12-30') = 3 and public.birthday_days('1990-12-30', '2027-01-02') = -3);
select pg_temp.chk('...29 February falls on the 28th in other years', public.birthday_days('1992-02-29',
  '2027-02-27') = 1);
select pg_temp.chk('...nothing when more than a week away, or unknown', public.birthday_days('1990-12-23',
  '2026-12-15') is null and public.birthday_days(null, '2026-12-15') is null);

\set K_NOW 20220000-0000-0000-0000-0000000000e1
\set K_SOON 20220000-0000-0000-0000-0000000000e2
\set K_P2 20220000-0000-0000-0000-0000000000a2
\set K_WK 20220000-0000-0000-0000-0000000000a3
insert into auth.users (id, email, raw_user_meta_data) values
  (:'K_P2', 'quinn.q@x.com', '{"full_name":"Quinn Quill"}'), (:'K_WK', 'wally.w@x.com', '{"full_name":"Wally Walkin"}');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'K_NOW', 'MLK Pool (starts in 20 minutes)', now() + interval '20 minutes', now() + interval '2 hours',
    now() - interval '6 days', now() - interval '1 hour', 1500),
  (:'K_SOON', 'Jean E. Brink Pool (starts in 2 hours)', now() + interval '2 hours', now() + interval '4 hours',
    now() - interval '6 days', now() + interval '1 hour', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'K_NOW', :'L_PP', 'field', 'confirmed', 'membership'), (:'K_NOW', :'K_P2', 'goalie', 'confirmed', 'stripe'),
  (:'K_SOON', :'L_PP', 'field', 'confirmed', 'membership');
insert into public.signups (practice_id, user_id, role, status) values (:'K_SOON', :'K_P2', 'field', 'waitlist');
select id as k_pp from public.signups where practice_id = :'K_NOW' and user_id = :'L_PP' \gset
select id as k_p2 from public.signups where practice_id = :'K_NOW' and user_id = :'K_P2' \gset
select id as k_soon from public.signups where practice_id = :'K_SOON' and user_id = :'L_PP' \gset
select id as k_wait from public.signups where practice_id = :'K_SOON' and user_id = :'K_P2' \gset
-- Two days after the session's date, 28 years ago (a multiple of 4, so 29 February stays put).
update public.profiles set birthday = (((now() + interval '20 minutes') at time zone 'America/Los_Angeles')::date + 2 -
  interval '28 years')::date
  where id = :'L_PP';
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_set_role('cora.coach@x.com', 'coach');

select pg_temp.as_user(:'L_CO');
select pg_temp.chk('026: the roster shows a birthday two days after the session, without the year',
  (select birthday_days = 2 and checked_in_at is null and team is null
    and not walk_in from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.fails('026: check-in is not open 2 hours before', format('select public.staff_check_in(%L, true)',
  :'k_soon'), 'opens 30 minutes before');
select public.staff_check_in(:'k_pp', true) as k_first \gset
select pg_temp.chk('...a coach checks someone in 20 minutes before',
  (select checked_in_at = :'k_first'::timestamptz and checked_in_by = :'L_CO' from public.signups where id = :'k_pp'));
select pg_temp.chk('...checking in again keeps the first time', public.staff_check_in(:'k_pp',
  true) = :'k_first'::timestamptz);
select public.staff_check_in(:'k_pp', false) is null as k_undo \gset
select pg_temp.chk('...undo',
  :'k_undo' and (select checked_in_at is null and checked_in_by is null from public.signups where id = :'k_pp'));
select public.coach_set_no_show(:'k_pp', true);
select public.staff_check_in(:'k_pp', true);
select pg_temp.chk('...checking in clears a no-show',
  (select not no_show and checked_in_at is not null from public.signups where id = :'k_pp'));
select pg_temp.chk('...and check-ins don''t fill the activity log',
  not exists (select 1 from public.activity_log where subject_user = :'L_PP' and practice_id = :'K_NOW'
  and action <> 'no_show'));
select pg_temp.fails('...someone on the waitlist is added as a walk-in, not checked in',
  format('select public.staff_check_in(%L, true)', :'k_wait'), 'Use Add walk-in');

select public.staff_set_teams(jsonb_build_object(:'k_pp', 'blue', :'k_soon', 'white'),
  jsonb_build_object(:'k_pp', null, :'k_soon', null)) as k_n \gset
select pg_temp.chk('026: a coach puts people on teams in one go', :'k_n' = '2'
  and (select team = 'blue' from public.signups where id = :'k_pp')
    and (select team = 'white' from public.signups where id = :'k_soon'));
select pg_temp.fails('...stale undo cannot overwrite a newer assignment',
  format('select public.staff_set_teams(%L, %L)', jsonb_build_object(:'k_pp', null), jsonb_build_object(:'k_pp',
    'white')), 'Teams changed');
select pg_temp.fails('...MLK cannot use a CCSF black cap',
  format('select public.staff_set_teams(%L)', jsonb_build_object(:'k_pp', 'black')), 'unavailable at this pool');
select pg_temp.chk('...Brink has three cap colors',
  (select team_colors = array['green','white','orange'] from public.practices where id = :'K_SOON'));
select pg_temp.fails('...but not goalies', format('select public.staff_set_teams(%L)', jsonb_build_object(:'k_p2',
  'white')), 'Goalies don''t get a team');
select pg_temp.chk('...before check-in opens too (teams are picked 60-90 minutes ahead)',
  public.staff_set_teams(jsonb_build_object(:'k_soon', 'orange')) = 1);
select public.staff_set_teams(jsonb_build_object(:'k_soon', null));
select pg_temp.chk('...and takes someone off a team', (select team is null from public.signups where id = :'k_soon'));
select public.staff_set_teams(jsonb_build_object(:'k_soon', 'green'));
select pg_temp.as_user(:'L_PP');
select public.switch_role(:'k_soon');
select pg_temp.chk('...switching to goalie takes them off their team',
  (select role = 'goalie' and team is null from public.signups where id = :'k_soon'));
select public.switch_role(:'k_soon');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('...only known cap colours', format('select public.staff_set_teams(%L)',
  jsonb_build_object(:'k_pp', 'red')), 'Pick black, blue, white, orange, brown or green');
select pg_temp.fails('...only people on the list', format('select public.staff_set_teams(%L)',
  jsonb_build_object(:'k_wait', 'green')), 'Only people on the list');

select pg_temp.as_user(:'K_P2');
select pg_temp.fails('026: self check-in waits until a coach opens check-in (the pool code)',
  format('select public.self_check_in(%L, ''1234'')', :'K_NOW'), 'isn''t open yet');
select pg_temp.as_user(:'L_CO');
select public.staff_checkin_code(:'K_NOW') as k_code \gset
select pg_temp.chk('...the coach''s screen shows a 4-digit code, the same each time',
  :'k_code' ~ '^[0-9]{4}$' and public.staff_checkin_code(:'K_NOW') = :'k_code');
select pg_temp.as_user(:'K_P2');
select pg_temp.fails('...a wrong code is refused', format('select public.self_check_in(%L, %L)', :'K_NOW',
  case when :'k_code' = '0000' then '1111' else '0000' end), 'isn''t right');
select public.self_check_in(:'K_NOW', ' ' || :'k_code' || ' ');
select pg_temp.chk('...the right code checks them in',
  (select checked_in_at is not null and checked_in_by = :'K_P2' from public.signups where id = :'k_p2'));
select pg_temp.as_user(:'L_PP');
select pg_temp.fails('...not 2 hours before', format('select public.self_check_in(%L, %L)', :'K_SOON', :'k_code'),
  'open from 30 minutes');
select pg_temp.as_user(:'K_WK');
select pg_temp.fails('...not for someone who isn''t on the list', format('select public.self_check_in(%L, %L)',
  :'K_NOW', :'k_code'), 'not on the list');

select pg_temp.as_user(:'L_PP');
set role authenticated;
select pg_temp.chk('026: a player sees their own team, and nobody else''s',
  (select team = 'blue' from public.signups where id = :'k_pp')
    and (select count(*) = 1 from public.signups where practice_id = :'K_NOW'));
reset role;
select pg_temp.fails('...cannot read the pool codes', 'select * from public.checkin_codes', 'permission denied');
select pg_temp.fails('...cannot get the pool code', format('select public.staff_checkin_code(%L)', :'K_NOW'),
  'Coaches and admins only');
select pg_temp.fails('...cannot check people in', format('select public.staff_check_in(%L, true)', :'k_p2'),
  'Coaches and admins only');
select pg_temp.fails('...cannot change teams', format('select public.staff_set_teams(%L)', jsonb_build_object(:'k_pp',
  'green')), 'Coaches and admins only');
select pg_temp.fails('...cannot look people up', 'select * from public.staff_find_players(''wally'')',
  'Coaches and admins only');
select pg_temp.fails('...cannot set their own team directly',
  format('update public.signups set team = ''green'' where id = %L', :'k_pp'), 'permission denied');

select pg_temp.as_user(:'L_CO');
select pg_temp.chk('026: a coach finds a walk-in by name (names only)',
  (select count(*) = 1 and bool_and(first_name = 'Wally') from public.staff_find_players('walki')));
select pg_temp.fails('...cannot add them as paid or free',
  format('select public.coach_add_player(%L, %L, ''field'', ''manual'')', :'K_NOW', :'K_WK'), 'Only an admin');
select pg_temp.fails('...cannot add them before check-in opens',
  format('select public.coach_add_player(%L, %L, ''field'')', :'K_SOON', :'K_WK'),
  'Until then they can sign up themselves');
select public.coach_add_player(:'K_NOW', :'K_WK', 'field') as k_add \gset
select pg_temp.chk('...adds them as owing once check-in is open',
  (:'k_add'::jsonb ->> 'via') = 'owe' and (:'k_add'::jsonb ->> 'amount')::int = 1500);
select pg_temp.chk('...shown as a walk-in on the roster, and logged',
  (select walk_in and owes_cents = 1500 from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'K_WK')
  and exists (select 1 from public.activity_log where action = 'player_added' and actor = :'L_CO'
    and subject_user = :'K_WK'));
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_add_player(:'K_NOW', 'e0000000-0000-0000-0000-00000000000e', 'field', 'manual');
select pg_temp.chk('026: an admin can still mark a walk-in paid, once check-in opens and before the start',
  exists (select 1 from public.signups where practice_id = :'K_NOW'
    and user_id = 'e0000000-0000-0000-0000-00000000000e' and status = 'confirmed' and added_by is not null));
select pg_temp.as_user(null);

-- ---- 027: a held spot can't be claimed or paid for while the player owes ---------------------------------------
reset role;
\set HB1 ed100000-0000-0000-0000-000000000001
\set HB2 ed200000-0000-0000-0000-000000000002
\set HB3 ed300000-0000-0000-0000-000000000003
\set HQ1 ed900000-0000-0000-0000-000000000001
\set HQ2 ed900000-0000-0000-0000-000000000002
\set HQ3 ed900000-0000-0000-0000-000000000003
insert into auth.users (id, email, raw_user_meta_data) values
  (:'HB1', 'hb1@example.com', '{"full_name":"Hana Held"}'), (:'HB2', 'hb2@example.com', '{"full_name":"Hugo Held"}'),
  (:'HB3', 'hb3@example.com', '{"full_name":"Hal Held"}');
update public.profiles set code_of_conduct_at = now() where id in (:'HB1', :'HB2', :'HB3');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'HB1', :'HB2',
    :'HB3']::uuid[]) u on conflict do nothing;
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'HQ1', 'event', 'Held test day', 'Aquatic Park', now() - interval '3 hours', now() - interval '1 hour', 2500, 10, 0);
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
 (:'HQ2', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 5, 0, 1500),
 (:'HQ3', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 5, 0, 1500);
select public.apply_subscription(:'HB1', null, :'monthly', 'sub_held_hb1', 'active', now() + interval '20 days', false);
-- Spots offered to all three before anyone owed anything: HB1's membership covers it, HB2 and HB3 must pay.
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at, promoted_at) values
 (:'HQ2', :'HB1', 'field', 'pending', 1500, now() + interval '25 minutes', now()),
 (:'HQ2', :'HB2', 'field', 'pending', 1500, now() + interval '25 minutes', now()),
 (:'HQ3', :'HB3', 'field', 'pending', 1500, now() + interval '25 minutes', now());
select id as hb1_held from public.signups where practice_id = :'HQ2' and user_id = :'HB1' \gset
select id as hb2_held from public.signups where practice_id = :'HQ2' and user_id = :'HB2' \gset
select id as hb3_held from public.signups where practice_id = :'HQ3' and user_id = :'HB3' \gset
-- Then a coach adds HB1 and HB2 to an event that already happened (a membership doesn't cover events), as owing.
select pg_temp.as_user(:'COACH');
select (public.coach_add_player(:'HQ1', :'HB1', 'field') ->> 'signup_id') as hb1_owed \gset
select (public.coach_add_player(:'HQ1', :'HB2', 'field') ->> 'signup_id') as hb2_owed \gset

select pg_temp.as_user(:'HB1');
select pg_temp.fails('027: a spot offered before they owed can''t be claimed while they owe, and says what they owe',
  format('select public.claim_held_spot(%L)', :'hb1_held'), 'You owe $25 for Held test day');
reset role;
select pg_temp.chk('...the spot stays held for them, so they can pay and come back before it ends',
  (select status = 'pending' and hold_expires_at > now() from public.signups where id = :'hb1_held'));
select pg_temp.chk('027: Checkout won''t open for a held spot while they owe',
  public.pay_problem(:'hb2_held') like 'You owe $25 for Held test day, % Pay it, then you can sign up.');
select pg_temp.chk('...but paying what they owe is allowed', public.pay_problem(:'hb2_owed') is null);
begin;
insert into public.account_credit (user_id, cents, reason) values (:'HB2', 2500, 'added');
select public.use_account_credit(:'hb2_held') as blocked_credit \gset
select pg_temp.chk('041: account credit cannot bypass the unpaid-tab rule for a held spot',
  (:'blocked_credit'::jsonb ->> 'problem') like 'You owe $25 for Held test day,%'
  and public.account_balance(:'HB2') = 2500
  and (select status = 'pending' and credit_cents = 0 from public.signups where id = :'hb2_held'));
select public.use_account_credit(:'hb2_owed') as paid_tab \gset
select pg_temp.chk('041: the same credit can settle the outstanding tab',
  (:'paid_tab'::jsonb ->> 'paid')::boolean and public.pay_problem(:'hb2_held') is null
  and public.account_balance(:'HB2') = 0);
rollback;

select pg_temp.chk('...and someone who owes nothing can pay for their held spot',
  public.pay_problem(:'hb3_held') is null);

select pg_temp.as_user(:'COACH');
select public.coach_mark_paid(:'hb1_owed');
select pg_temp.as_user(:'HB1');
select pg_temp.chk('027: once it''s paid, they can claim the held spot, covered by their membership',
  (public.claim_held_spot(:'hb1_held')).paid_via = 'membership');
reset role;
select public.confirm_paid(:'hb2_owed', 'pi_held_hb2', null, 2500, null);
select pg_temp.chk('...and once a card payment settles the tab, Checkout opens for the held spot',
  public.pay_problem(:'hb2_held') is null);
select pg_temp.chk('027: only the server functions can ask pay_problem',
  not has_function_privilege('authenticated', 'public.pay_problem(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.pay_problem(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.pay_problem(uuid)', 'execute'));
select pg_temp.as_user(null);

-- ---------------------------------------------------------------------------
-- 028: one membership change per member at a time (the two-at-once races themselves are in tests/rush/rush_test.py)
-- ---------------------------------------------------------------------------
\set LK1 ed400000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values (:'LK1', 'lk1@example.com', '{"full_name":"Lena Lock"}');
-- Does this transaction hold the advisory lock made from this text?
create function pg_temp.holds_lock(p_key text) returns boolean language sql as $$
  select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted
    and objsubid = 1
                   and (classid::bigint << 32 | objid::bigint) = hashtextextended(p_key, 0)) $$;
begin;
select public.apply_subscription(:'LK1', null, null, 'sub_lock_lk1', 'active', now() + interval '30 days', false);
select pg_temp.chk('028: saving a subscription takes the member''s lock until the save is committed',
  pg_temp.holds_lock('tsunami.member:' || :'LK1'));
select pg_temp.chk('...and the one a recurring Checkout is reserved under',
  pg_temp.holds_lock('recurring_checkout:' || :'LK1'));
commit;
select pg_temp.chk('028: the member''s lock comes first, so two changes can never wait on each other',
  strpos(f.def, 'perform public.lock_member(uid)') between 1 and strpos(f.def,
    'perform public.lock_recurring_checkout(uid)'))
  from pg_get_functiondef('public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean)'::regprocedure)
    f(def);
select pg_temp.chk('...and still saves it', (select status = 'active' and stripe_subscription_id = 'sub_lock_lk1'
  from public.memberships where user_id = :'LK1'));
select pg_temp.chk('...and a repeat of the same event changes nothing and doesn''t fail',
  (public.apply_subscription(:'LK1', null, null, 'sub_lock_lk1', 'active', now() + interval '30 days',
    false) ->> 'ok')::boolean
  and (select count(*) = 1 from public.memberships where user_id = :'LK1'));
select pg_temp.chk('028: a one-time payment for someone we can''t find still says so',
  (public.record_membership_once(null, 'cus_nobody', :'AN', 'cs_x', 'pi_lock_none', 46000,
    null) ->> 'reason') = 'unknown_user');
select pg_temp.chk('028: players can''t take a member''s lock',
  not has_function_privilege('authenticated', 'public.lock_member(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.lock_member(uuid)', 'execute'));

-- ---------------------------------------------------------------------------
-- 029: what's coming up, for people who aren't signed in: counts only, never names
-- ---------------------------------------------------------------------------
\set PS1 ed500000-0000-0000-0000-000000000001
\set PS2 ed500000-0000-0000-0000-000000000002
\set PS3 ed500000-0000-0000-0000-000000000003
\set PS4 ed500000-0000-0000-0000-000000000004
\set PU1 ed500000-0000-0000-0000-0000000000a1
\set PU2 ed500000-0000-0000-0000-0000000000a2
\set PU3 ed500000-0000-0000-0000-0000000000a3
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PU1', 'pu1@example.com', '{"full_name":"Pia Public"}'),
  (:'PU2', 'pu2@example.com', '{"full_name":"Paz Public"}'),
  (:'PU3', 'pu3@example.com', '{"full_name":"Pip Public"}');
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by, field_cap, goalie_cap,
  fee_cents, note) values
  (:'PS1', 'Public test pool', '1 Pool St', now() + interval '3 days', now() + interval '3 days 2 hours',
    now() - interval '1 day',
   now() + interval '3 days', 1, 2, 1500, 'Gate code 1234, for players only');
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by, kind, name, eligibility,
  fee_cents) values
  (:'PS2', 'Invite test pool', '2 Pool St', now() + interval '4 days', now() + interval '4 days 2 hours', now(),
    now() + interval '4 days',
   'event', 'Invite-only test tournament', 'invite', 2500);
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by) values
  (:'PS3', 'Far test pool', '3 Pool St', now() + interval '60 days', now() + interval '60 days 2 hours',
    now() + interval '53 days', now() + interval '60 days'),
  (:'PS4', 'Past test pool', '4 Pool St', now() - interval '3 days', now() - interval '3 days' + interval '2 hours',
    now() - interval '10 days', now() - interval '3 days');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, hold_expires_at) values
  (:'PS1', :'PU1', 'field', 'confirmed', 'manual', 1500, null),
  (:'PS1', :'PU2', 'goalie', 'pending', null, 1500, now() + interval '30 minutes'),
  (:'PS1', :'PU3', 'field', 'waitlist', null, 0, null);
set role anon;
select pg_temp.chk('029: a signed-out visitor sees the next weeks: field and goalie spots taken (a spot being paid for'
    ' counts) and how many wait',
  (select field_cap = 1 and field_taken = 1 and goalie_cap = 2 and goalie_taken = 1 and waiting = 1
    and fee_cents = 1500 and not cancelled
   from public.public_schedule() where id = :'PS1'));
select pg_temp.chk('...not invite-only events, past sessions, or sessions past the four weeks asked for',
  not exists (select 1 from public.public_schedule() where id in (:'PS2', :'PS4', :'PS3')));
select pg_temp.chk('...and asking for more weeks reaches further (up to 90 days)',
  exists (select 1 from public.public_schedule(70) where id = :'PS3'));
select pg_temp.chk('...but still no names, no notes and no direct access to practices or signups',
  (select count(*) = 0 from public.practices) and (select count(*) = 0 from public.signups)
  and not exists (select 1 from public.public_schedule(90) s
                  where to_jsonb(s)::text ~* 'pia|paz|pip|gate code|ed500000-0000-0000-0000-0000000000a'));
reset role;
select pg_temp.chk('029: anyone may ask for the schedule; it is the only way a visitor sees it',
  has_function_privilege('anon', 'public.public_schedule(int)', 'execute')
  and has_function_privilege('authenticated', 'public.public_schedule(int)', 'execute'));
delete from public.signups where practice_id in (:'PS1', :'PS2', :'PS3', :'PS4');

-- ---- 030: combining TeamUp records that belong to one person (a coach confirms each merge) ---------------------
reset role;
select pg_temp.as_user(:'D');
\set MP e3000000-0000-0000-0000-0000000000a1
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'MP', 'MLK Pool',
   ((now() at time zone 'America/Los_Angeles')::date + 12 + time '18:45') at time zone 'America/Los_Angeles',
                     ((now() at time zone 'America/Los_Angeles')::date + 12 + time '20:30') at time zone
                       'America/Los_Angeles', 5, 1);
select pg_temp.chk('030 setup: MP is the only practice on its day, so the future TeamUp booking can only match it',
  not exists (select 1 from public.practices where kind = 'practice' and not cancelled and id <> :'MP'
              and (starts_at at time zone 'America/Los_Angeles')::date = (now() at time zone
                'America/Los_Angeles')::date + 12));
-- Customer List rows: Max has two TeamUp accounts (same phone and birthday, two spellings); the Sams are namesakes;
-- Cleo has two emails and a third row with none; the Danas and Lous are pairs for the account checks.
create function pg_temp.cl(p_name text, p_email text, p_phone text, p_dob text, p_events text default '',
  p_pronouns text default '')
returns jsonb language sql as $$
  select jsonb_build_object('Full Name', p_name, 'Email', p_email, 'Phone Number', p_phone, 'Date of birth', p_dob,
    '# Events with Registered or Attended Status', p_events, 'Pronouns', p_pronouns, 'Registration Blocked', 'No',
      'Failed Payments', 'No')
$$;
create function pg_temp.att(p_name text, p_email text, p_days int,
  p_status text default 'Attended') returns jsonb language sql as $$
  select jsonb_build_object('Customer', p_name, 'Email', p_email, 'Date', pg_temp.d(p_days), 'Time', '6:45 p.m.',
    'Class Type', 'Water Polo Practice', 'Venue', 'MLK Pool', 'Booking Method', 'Drop in', 'Status', p_status)
$$;
grant execute on function pg_temp.cl(text, text, text, text, text, text), pg_temp.att(text, text, int, text) to public;
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Max Merge', 'max.one@example.com', '4155557001', '1988-08-08', '3'),
  pg_temp.cl('Maxwell Merge', 'max.two@example.com', '(415) 555-7001', '1988-08-08', '2', 'they/them'),
  pg_temp.cl('Sam Same', 'sam.one@example.com', '4155557101', '1980-01-01'),
  pg_temp.cl('Sam Same', 'sam.two@example.com', '4155557102', '1995-05-05'),
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', 'cleo.two@example.com', '', '', ''),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4'),
  pg_temp.cl('Dana Diff', 'dana.one@example.com', '4155557301', '1990-03-03'),
  pg_temp.cl('Dana Diff', 'dana.two@example.com', '4155557301', '1990-03-03'),
  pg_temp.cl('Lou Link', 'lou.one@example.com', '4155557401', ''),
  pg_temp.cl('Louis Link', 'lou.two@example.com', '', '')), false, 'customer_list.csv');
create temp table att30 as select jsonb_build_array(
  pg_temp.att('Max Merge', 'max.one@example.com', -30), pg_temp.att('Max Merge', 'max.one@example.com', -20),
  pg_temp.att('Max Merge', 'max.one@example.com', -10),
  pg_temp.att('Maxwell Merge', 'max.two@example.com', -25), pg_temp.att('Maxwell Merge', 'max.two@example.com', -15),
  pg_temp.att('Maxwell Merge', 'Max.Two@Example.com ', 12, 'Registered'),
  pg_temp.att('Cleo Close', 'cleo.one@example.com', -40), pg_temp.att('Cleo Close', 'cleo.two@example.com', -35),
  pg_temp.att('Louis Link', 'lou.two@example.com', -5)) as rows;
grant select on att30 to public;
select public.coach_teamup_import('attendances', (select rows from att30), false, 'attendances.csv');
select public.coach_teamup_import('invoices', jsonb_build_array(jsonb_build_object('Customer', 'Maxwell Merge',
  'Email', 'max.two@example.com',
  'Status', 'Paid', 'Invoice date', pg_temp.d(-25), 'Total', '$15.00', 'Payment date',
    pg_temp.d(-25) || 'T19:00:00-08:00',
  'Description', 'Class Registration: Water Polo Practice', 'Refunds', '$0.00')), false, 'invoices.csv');
select public.coach_teamup_sync();
create temp view tu30 as select * from public.coach_teamup_people();
create temp view dupes30 as select * from public.coach_teamup_duplicates();
grant select on tu30, dupes30 to public;

select pg_temp.chk('030: possible duplicates: Max''s two records match on phone and birthday though the names differ',
  exists (select 1 from dupes30 d where d.a ->> 'name' in ('Max Merge',
    'Maxwell Merge') and d.b ->> 'name' in ('Max Merge', 'Maxwell Merge')
          and d.matches @> array['same phone number', 'same birthday'] and not ('same name' = any (d.matches))
          and d.differences = array['two different emails'] and d.can_merge
          and (d.a ->> 'sessions')::int + (d.b ->> 'sessions')::int = 5));
select pg_temp.chk('...and namesakes show what speaks against it: different birthdays and phone numbers',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Sam Same' and d.b ->> 'name' = 'Sam Same'
          and d.matches = array['same name'] and d.differences @> array['different birthdays',
            'different phone numbers']));
select pg_temp.chk('...a no-email row with the same name, phone and birthday is suggested too',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Cleo Close' and d.b ->> 'name' = 'Cleo Close'
          and (d.a ->> 'email' is null or d.b ->> 'email' is null) and d.matches @> array['same name',
            'same phone number', 'same birthday']));
select pg_temp.chk('038: "same name as someone else" goes to exactly the people the old one-by-one check found',
  (select count(*) from tu30 where 'same name as someone else' = any (flags)) > 0
  and not exists (select 1 from tu30 t join teamup.customers c on c.id = t.id
    where ('same name as someone else' = any (t.flags))
          <> exists (select 1 from teamup.customers x where x.id <> c.id
            and teamup.norm_name(x.name) = teamup.norm_name(c.name))));
select pg_temp.chk('...both Sam Sames are flagged, and Maxwell Merge and Louis Link, whose names nobody else has, are'
    ' not',
  (select count(*) = 2 and bool_and('same name as someone else' = any (flags)) from tu30 where name = 'Sam Same')
  and (select count(*) = 2
    and bool_and(not ('same name as someone else' = any (flags))) from tu30 where name in ('Maxwell Merge',
    'Louis Link')));
select pg_temp.chk('030: nothing is combined until a coach says so',
  (select count(*) = 11 from teamup.customers where name ~ '^(Max|Maxwell|Sam|Cleo|Dana|Lou|Louis) ')
  and not exists (select 1 from teamup.aliases where key ~ '(max|sam|cleo|dana|lou)'));

select pg_temp.as_user(:'K');
select pg_temp.fails('030: players cannot see possible duplicates',
  'select count(*) from public.coach_teamup_duplicates()', 'Coaches only');
select pg_temp.fails('...or merge', format('select public.coach_teamup_merge(%L, %L)',
  (select id from teamup.customers where email = 'sam.one@example.com'),
    (select id from teamup.customers where email = 'sam.two@example.com')), 'Coaches only');
select pg_temp.fails('...or mark two people as different', format('select public.coach_teamup_not_same(%L, %L)',
  (select id from teamup.customers where email = 'sam.one@example.com'),
    (select id from teamup.customers where email = 'sam.two@example.com')), 'Coaches only');
select pg_temp.as_user(:'D', 'aal1');
select pg_temp.fails('...nor can an admin without two-step sign-in',
  'select count(*) from public.coach_teamup_duplicates()', 'Coaches only');
select pg_temp.as_user('');
select pg_temp.fails('...nor a signed-out visitor', 'select count(*) from public.coach_teamup_duplicates()',
  'permission denied', 'anon');
select pg_temp.as_user(:'D');

-- Not the same person
select public.coach_teamup_not_same((select id from teamup.customers where email = 'sam.two@example.com'),
                                    (select id from teamup.customers where email = 'sam.one@example.com'));
select public.coach_teamup_import('customer_list', jsonb_build_array(pg_temp.cl('Sam Same', 'sam.two@example.com',
  '4155557102', '1995-05-05')),
  false, 'customer_list.csv');
select pg_temp.chk('030: "Not the same person" stops the suggestion, also after the next upload; both stay',
  not exists (select 1 from dupes30 d where d.a ->> 'name' = 'Sam Same' and d.b ->> 'name' = 'Sam Same')
  and (select count(*) = 2 from teamup.customers where name = 'Sam Same'));

-- Merging Max
select id as max1 from teamup.customers where email = 'max.one@example.com' \gset
select id as max2 from teamup.customers where email = 'max.two@example.com' \gset
select public.coach_teamup_merge(:'max2', :'max1') as maxm \gset
select pg_temp.chk('030: merging keeps the record with more sessions, fills its gaps and remembers the other email and'
    ' spelling',
  (:'maxm'::jsonb ->> 'kept') = :'max1' and not exists (select 1 from teamup.customers where id = :'max2')
  and (select name = 'Max Merge' and other_names = array['Maxwell Merge'] and pronouns = 'they/them'
    and phone = '4155557001'
       from teamup.customers where id = :'max1')
  and exists (select 1 from teamup.aliases where key = 'email:max.two@example.com' and customer = :'max1'));
select pg_temp.chk('...and combines their sessions, payments and future booking under one record',
  (select count(*) = 6 from teamup.attendances where email = 'max.one@example.com')
  and not exists (select 1 from teamup.attendances where email = 'max.two@example.com')
  and (select count(*) = 1 from teamup.invoices where email = 'max.one@example.com')
  and (select events_count = 6 and also_emails = array['max.two@example.com'] from tu30 where id = :'max1'));
select pg_temp.chk('...the coach activity log says so',
  exists (select 1 from public.activity_log where action = 'teamup_merged'
    and summary like '%Max Merge and Maxwell Merge%'));
select pg_temp.chk('...and the pair is no longer suggested',
  not exists (select 1 from dupes30 d where d.a ->> 'id' in (:'max1', :'max2') and d.b ->> 'id' in (:'max1', :'max2')));

-- The next uploads (each replaces the last) add to the combined record instead of bringing the other one back
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Max Merge', 'max.one@example.com', '4155557001', '1988-08-08', '3'),
  pg_temp.cl('Maxwell Merge', 'MAX.TWO@example.com', '(415) 555-7001', '1988-08-08', '2', 'they/them')), true,
    'customer_list.csv');
select public.coach_teamup_import('attendances', (select rows from att30), true, 'attendances.csv');
select public.coach_teamup_sync();
select pg_temp.chk('030: re-importing both of Max''s TeamUp accounts adds nobody and keeps the combined record''s own'
    ' details',
  not exists (select 1 from teamup.customers where email = 'max.two@example.com' or name = 'Maxwell Merge')
  and (select phone = '4155557001' and name = 'Max Merge' from teamup.customers where id = :'max1')
  and (select count(*) = 6 from teamup.attendances where email = 'max.one@example.com')
  and exists (select 1 from teamup.attendances where email = 'max.one@example.com' and practice_id = :'MP'
    and status = 'registered'));

-- Signing up with the other email connects the whole history
\set MX e3000000-0000-0000-0000-0000000000b1
insert into auth.users (id, email, raw_user_meta_data) values (:'MX', 'Max.Two@Example.com',
  '{"full_name":"Max Merge"}');
select public.history_for(:'MX') as mxh \gset
select pg_temp.chk('030: signing up with the other TeamUp email connects the combined record; its future booking'
    ' becomes a signup',
  (select linked_user = :'MX' from teamup.customers where id = :'max1')
  and exists (select 1 from public.signups where user_id = :'MX' and practice_id = :'MP' and status = 'confirmed'
    and from_teamup));
select pg_temp.chk('...and their history has both TeamUp accounts'' sessions and payments',
  (:'mxh'::jsonb -> 'totals' ->> 'from_teamup')::int = 5 and (:'mxh'::jsonb -> 'totals' ->> 'came')::int = 5
  and (select count(*) = 1 from jsonb_array_elements(:'mxh'::jsonb -> 'payments') x where x ->> 'source' = 'teamup'));

-- Two records connected to different accounts can't be merged
\set DA1 e3000000-0000-0000-0000-0000000000c1
\set DA2 e3000000-0000-0000-0000-0000000000c2
insert into auth.users (id, email, raw_user_meta_data) values
  (:'DA1', 'dana.one@example.com', '{"full_name":"Dana Diff"}'), (:'DA2', 'dana.two@example.com',
    '{"full_name":"Dana Diff"}');
select pg_temp.chk('030: two records connected to different accounts are shown, but cannot be merged',
  exists (select 1 from dupes30 d where d.a ->> 'name' = 'Dana Diff' and d.b ->> 'name' = 'Dana Diff'
    and not d.can_merge
          and 'connected to two different accounts' = any (d.differences)));
select pg_temp.fails('...and merging them is refused', format('select public.coach_teamup_merge(%L, %L)',
  (select id from teamup.customers where email = 'dana.one@example.com'),
    (select id from teamup.customers where email = 'dana.two@example.com')),
  'different accounts', 'postgres');

-- Connecting a second record to an account that already has one combines them
\set LU e3000000-0000-0000-0000-0000000000d1
insert into auth.users (id, email, raw_user_meta_data) values (:'LU', 'lou.one@example.com',
  '{"full_name":"Lou Link"}');
select id as lou1 from teamup.customers where email = 'lou.one@example.com' \gset
select public.coach_teamup_link((select id from teamup.customers where email = 'lou.two@example.com'), :'LU');
select pg_temp.chk('030: a coach connecting a second TeamUp record to an account combines it with the first',
  (select count(*) = 1 from teamup.customers where linked_user = :'LU')
  and (select id = :'lou1' and other_names = array['Louis Link'] from teamup.customers where linked_user = :'LU')
  and exists (select 1 from teamup.aliases where key = 'email:lou.two@example.com' and customer = :'lou1')
  and (public.history_for(:'LU') -> 'totals' ->> 'came')::int = 1);

-- Cleo: two emails and a no-email row become one; giving the no-email row an email someone else has is refused
select id as cleo_none from teamup.customers where name = 'Cleo Close' and email is null \gset
select id as cleo1 from teamup.customers where email = 'cleo.one@example.com' \gset
select id as cleo2 from teamup.customers where email = 'cleo.two@example.com' \gset
select pg_temp.fails('030: giving someone an email another TeamUp person has is refused, pointing to Merge',
  format('select public.coach_teamup_set_email(%L, %L)', :'cleo_none', 'Cleo.Two@example.com'), 'merge them instead',
    'postgres');
select public.coach_teamup_merge(:'cleo_none', :'cleo1');
select public.coach_teamup_merge(:'cleo2', :'cleo1');
select pg_temp.chk('030: merging a no-email row keeps the record with the email and remembers the no-email'
    ' fingerprint; sessions add up',
  (select count(*) = 1 from teamup.customers where name = 'Cleo Close')
  and (select email = 'cleo.one@example.com' and fingerprint is null from teamup.customers where name = 'Cleo Close')
  and (select events_count = 5 from tu30 where name = 'Cleo Close')
  and (select array_agg(key order by key) = array['email:cleo.two@example.com', 'fp:cleo close|1979-09-09|4155557201']
       from teamup.aliases where customer = :'cleo1'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4')), false, 'customer_list.csv');
select pg_temp.chk('...the no-email row fills gaps on the next upload instead of overwriting the row TeamUp has under'
    ' the email',
  (select count(*) = 1 from teamup.customers where name = 'Cleo Close')
  and (select events_count = 1 and merged_events_count = 4 from teamup.customers where id = :'cleo1'));
\set CL e3000000-0000-0000-0000-0000000000e1
insert into auth.users (id, email, raw_user_meta_data) values (:'CL', 'cleo.two@example.com',
  '{"full_name":"Cleo Close"}');
select pg_temp.chk('030: Cleo signs up with her second email and is connected',
  (select linked_user = :'CL' from teamup.customers where id = :'cleo1'));
reset role;
select pg_temp.as_user('');
select public.close_account(:'CL');
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  pg_temp.cl('Cleo Close', 'cleo.one@example.com', '4155557201', '1979-09-09', '1'),
  pg_temp.cl('Cleo Close', 'cleo.two@example.com', '', '', ''),
  pg_temp.cl('Cleo Close', '', '4155557201', '1979-09-09', '4')), false, 'customer_list.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(pg_temp.att('Cleo Close', 'cleo.two@example.com',
  -35)), false, 'attendances.csv');
select pg_temp.chk('030: after Cleo closes her account, none of her emails or her no-email row come back with later'
    ' uploads',
  not exists (select 1 from teamup.customers where name = 'Cleo Close')
  and not exists (select 1 from teamup.attendances where customer_name = 'Cleo Close')
  and not exists (select 1 from teamup.aliases where key like '%cleo%'));
reset role;

-- ---- 031: TeamUp's newer report layouts, and Pacific times ---------------------------------------------------
reset role;
select pg_temp.chk('031: a TeamUp time without a zone is Pacific time; one with an offset or Z stays as written',
  teamup.ts('2026-11-02T00:30:00') = '2026-11-02 08:30:00+00'
  and teamup.ts('2026-07-02T18:45:00') = '2026-07-03 01:45:00+00'
  and teamup.ts('2026-12-15T18:45:00-08:00') = '2026-12-16 02:45:00+00'
  and teamup.ts('2026-12-16T02:45:00Z') = '2026-12-16 02:45:00+00'
  and teamup.ts('') is null and teamup.ts('soon') is null);
select pg_temp.chk('031: the new layout''s column names are mapped to the older ones; a value under the older name'
    ' wins',
  teamup.normalize_row('attendances',
    '{"Customer Name":"N","Customer Email":"n@x.com","Offering Type Name":"Olympic Club","Venue Name":"V"}')
    @> '{"Customer":"N","Email":"n@x.com","Class Type":"Olympic Club","Venue":"V"}'
  and teamup.normalize_row('memberships',
    '{"Email":"old@x.com","Customer Email":"new@x.com","Membership Name":"Annual","Payment Processor":"Stripe","Other'
      ' Active":"Bootcamp"}')
    @> '{"Email":"old@x.com","Membership":"Annual","Processor":"Stripe","Other Active Memberships":"Bootcamp"}'
  and not teamup.normalize_row('customer_list', '{"Full Name":"N","Gender":"Male"}') ? 'Gender'
  and teamup.normalize_row('customer_list', '{"Full Name":"N","Gender":"Transgender"}') ->> 'Gender' = 'Transgender');
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Nia New', 'Email', 'Nia.New@Example.com', 'Gender', 'Non-binary/non-conforming',
                     'Gender (2)', 'Male', 'Pronouns', 'they/them', 'Phone Number', '4155558001'),
  jsonb_build_object('Full Name', 'Bo Binary', 'Email', 'bo.binary@example.com', 'Gender', 'Male', 'Phone Number',
    '4155558002')),
  false, 'customer_list.csv');
select pg_temp.chk('031: the Customer List''s gender is kept; TeamUp''s binary "Male" is not taken as someone''s'
    ' gender',
  (select gender = 'Non-binary/non-conforming'
    and pronouns = 'they/them' from teamup.customers where email = 'nia.new@example.com')
  and (select gender is null from teamup.customers where email = 'bo.binary@example.com'));
select public.coach_teamup_import('memberships', jsonb_build_array(jsonb_build_object(
  'Customer Name', 'Nia New', 'Customer Email', 'NIA.NEW@example.com', 'Other Active', '', 'Membership Name',
    'Quarterly Membership - Recurring',
  'Type', 'recurring', 'Status', 'active', 'Payment Processor', 'Stripe', 'Purchase Date', pg_temp.d(-20),
    'Start Date', pg_temp.d(-20),
  'Expiration Date', '', 'Cancelled Date', '', 'Is First Membership', 'Yes', 'Completed At', '', 'Gender',
    'Non-binary/non-conforming')),
  false, 'customer_memberships.csv');
select public.coach_teamup_import('attendances', jsonb_build_array(jsonb_build_object(
  'Customer Name', 'Nia New', 'Customer Email', 'nia.new@example.com', 'Event Starts At', '2026-11-17T18:45:00-08:00',
  'Offering Type Name', 'Goalie - Water Polo Practice', 'Venue Name', 'Martin Luther King Jr. Pool', 'Instructors',
    'Coach Example,',
  'Booking Method', 'Membership', 'Customer Membership ID', '1000001', 'Membership ID', '100001',
  'Membership Name', 'Quarterly Membership - Recurring', 'Booking Source', 'TeamUp Members App', 'Status', 'Attended',
    'Checkin Timestamp', '')),
  false, 'all_attendances.csv');
select public.coach_teamup_import('invoices', jsonb_build_array(jsonb_build_object(
  'Status', 'Paid', 'Invoice date', '2026-11-02', 'Total', '$125.00', 'Payment date', '2026-11-02T00:30:00',
    'Customer', 'Nia New',
  'Email', 'nia.new@example.com', 'Customer Membership', 'Quarterly Membership - Recurring',
  'Description', 'Membership Purchase: Quarterly Membership - Recurring', 'Discounts', '$0.00', 'Subtotal', '$125.00',
    'Refunds', '$0.00')),
  false, 'invoices.csv');
select pg_temp.chk('031: memberships in TeamUp''s new layout are read: plan, type, status, processor, start date',
  exists (select 1 from teamup.memberships where email = 'nia.new@example.com'
    and membership = 'Quarterly Membership - Recurring'
          and type = 'recurring' and status = 'active' and processor = 'Stripe' and start_date = pg_temp.d(-20)::date));
select pg_temp.chk('031: attendances in the new layout keep the exact start time (with its offset), session type, pool,'
    ' membership used',
  exists (select 1 from teamup.attendances where email = 'nia.new@example.com' and starts_at = '2026-11-18 02:45:00+00'
          and class_type = 'Goalie - Water Polo Practice' and venue = 'Martin Luther King Jr. Pool'
            and instructors = 'Coach Example'
          and membership = 'Quarterly Membership - Recurring' and status = 'attended' and customer_name = 'Nia New'));
select pg_temp.chk('031: a payment just after midnight is on its own (Pacific) day, as TeamUp shows it',
  (select payment_at = '2026-11-02 08:30:00+00'
          and (payment_at at time zone 'America/Los_Angeles')::date = invoice_date
   from teamup.invoices where email = 'nia.new@example.com'));
select pg_temp.chk('031: a quarterly membership from the new layout carries over until the day before its next billing'
    ' date',
  (select e -> 'membership' ->> 'plan' = 'Quarterly'
          and (e -> 'membership' ->> 'ends')::timestamptz
              = ((pg_temp.d(-20)::date + interval '3 months')::date::timestamp at time zone 'America/Los_Angeles')
   from (select teamup.entitlements(id) e from teamup.customers where email = 'nia.new@example.com') x));
select pg_temp.fails('031: an attendances file with no start time is refused',
  $q$select public.coach_teamup_import('attendances',
    '[{"Customer Email":"nia.new@example.com","Offering Type Name":"Water Polo Practice","Status":"Attended"}]', false,
    'x.csv')$q$,
  'no "Event Starts At" column');
select pg_temp.fails('031: a memberships file with neither column name for the membership is refused',
  $q$select public.coach_teamup_import('memberships',
    '[{"Customer Email":"nia.new@example.com","Type":"pack","Status":"active","Start Date":"2026-01-01"}]', false,
    'x.csv')$q$,
  'no "Membership" column');
reset role;

-- 031: sessions of people TeamUp had without an email.
select pg_temp.as_user(:'D');
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Ola Only', 'Email', ''),
  jsonb_build_object('Full Name', 'Ola Only', 'Email', 'ola.namesake@example.com'),
  jsonb_build_object('Full Name', 'Pat Pending', 'Email', '')), false, 'customer_list.csv');
select public.coach_teamup_import('emails', '[{"Name":"Ola Only","Email":"ola.real@example.com"}]', false,
  'emails.csv');
create temp table imp31 as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Ola Only', 'Customer Email', '', 'Event Starts At', '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended'),
  jsonb_build_object('Customer Name', 'Pat Pending', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended'),
  jsonb_build_object('Customer Name', 'Nobody Known', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31 to public;
select pg_temp.chk('031: a session with no email goes to the one no-email TeamUp person with that name, under the'
    ' email they were given',
  exists (select 1 from teamup.attendances where email = 'ola.real@example.com' and customer_name = 'Ola Only'
    and venue = 'CCSF')
  and not exists (select 1 from teamup.attendances where email = 'ola.namesake@example.com'));
select pg_temp.chk('...one for someone still without an email, or for nobody known, is left out and counted for the'
    ' coach',
  (select (r ->> 'rows')::int = 1 and (r ->> 'no_email_left_out')::int = 2 from imp31)
  and not exists (select 1 from teamup.attendances where customer_name in ('Pat Pending', 'Nobody Known')));
select public.coach_teamup_set_email((select id from teamup.customers where name = 'Pat Pending'),
  'pat.pending@example.com');
create temp table imp31b as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Pat Pending', 'Customer Email', '', 'Event Starts At',
    '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31b to public;
select pg_temp.chk('...and arrives once a coach gives them an email and All Attendances is uploaded again',
  (select (r ->> 'no_email_left_out')::int = 0 from imp31b)
  and exists (select 1 from teamup.attendances where email = 'pat.pending@example.com'));
select public.coach_teamup_import('customer_list', jsonb_build_array(
  jsonb_build_object('Full Name', 'Twin Name', 'Email', '', 'Phone Number', '4155558101'),
  jsonb_build_object('Full Name', 'Twin Name', 'Email', '', 'Phone Number', '4155558102')), false, 'customer_list.csv');
select public.coach_teamup_set_email((select id from teamup.customers where name = 'Twin Name'
  and phone = '4155558101'), 'twin.one@example.com');
create temp table imp31c as select public.coach_teamup_import('attendances', jsonb_build_array(
  jsonb_build_object('Customer Name', 'Twin Name', 'Customer Email', '', 'Event Starts At', '2026-10-06T18:45:00-07:00',
                     'Offering Type Name', 'Water Polo Practice', 'Venue Name', 'CCSF', 'Status', 'Attended')),
  false, 'all_attendances.csv') r;
grant select on imp31c to public;
select pg_temp.chk('...but when two no-email people share the name, the session is left out rather than guessed',
  (select (r ->> 'no_email_left_out')::int = 1 from imp31c)
  and not exists (select 1 from teamup.attendances where email = 'twin.one@example.com'));
reset role;

-- ---- 032: an email column holding something that is not an email address -------------------------------------
reset role;
select pg_temp.chk('032: an email column holding something that is not an email address ("none", "n/a") counts as no'
    ' email',
  teamup.normalize_row('invoices', '{"Email":"none","Customer":"N"}') ->> 'Email' = ''
  and teamup.normalize_row('attendances', '{"Customer Email":"n/a","Customer Name":"N"}') ->> 'Email' = ''
  and teamup.normalize_row('invoices', '{"Email":" Real@Example.com "}') ->> 'Email' = ' Real@Example.com ');
select pg_temp.as_user(:'D');
create temp table imp32 as select public.coach_teamup_import('invoices', jsonb_build_array(
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$15.00', 'Customer', 'Gil Ghost',
    'Email', 'none',
                     'Description', 'Class Registration: Water Polo Practice'),
  jsonb_build_object('Status', 'Paid', 'Invoice date', '2026-10-01', 'Total', '$15.00', 'Customer', 'Hana Ghost',
    'Email', 'none',
                     'Description', 'Class Registration: Water Polo Practice')), false, 'invoices.csv') r;
grant select on imp32 to public;
select pg_temp.chk('...so payments of different people marked "none" are not lumped into one TeamUp person: they are'
    ' left out and counted',
  (select (r ->> 'no_email_left_out')::int = 2 from imp32)
  and not exists (select 1 from teamup.customers where email = 'none' or name in ('Gil Ghost', 'Hana Ghost'))
  and not exists (select 1 from teamup.invoices where email = 'none'));
reset role;
insert into teamup.customers (email, name, other_names) values ('none', 'Gil Ghost', array['Hana Ghost']);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents) values ('none', 'Gil Ghost',
  'paid', '2026-10-01', 1500);
create temp table drop32 as select teamup.drop_bad_emails() n;
select pg_temp.chk('032: a record already filed under "none", and its rows, are removed; real records stay',
  (select n = 1 from drop32)
  and not exists (select 1 from teamup.customers where email = 'none')
  and not exists (select 1 from teamup.invoices where email = 'none')
  and exists (select 1 from teamup.customers where email = 'nia.new@example.com'));

-- ---- 033: TeamUp sessions count in the Members list and the check-in roster ---------------------------------------
-- James's Members row said "0 practices" though his account had 357 TeamUp sessions: the counts only read this app.
reset role;
select pg_temp.as_user(:'D');
create temp table base33 as select practices, cancels, late_cancels, no_shows,
  last_practice from public.coach_members(90) where id = :'L_PP';
create temp table base33all as select practices, cancels, late_cancels,
  no_shows from public.coach_members(null) where id = :'L_PP';
create temp table base33r as select no_shows from public.staff_roster(array[:'L_PR'::uuid]) where user_id = :'L_PP';
grant select on base33, base33all, base33r to public;
reset role;
insert into teamup.customers (email, name, linked_user) values ('counts33@example.com', 'Count Teamup', :'L_PP');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id) values
  ('counts33@example.com', 'Count Teamup', now() - interval '10 days', 'Water Polo Practice', 'attended', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '20 days', 'Water Polo Practice', 'Registered', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '5 days', 'Water Polo Practice', 'late cancelled', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '6 days', 'Water Polo Practice', 'no show', null),
  ('counts33@example.com', 'Count Teamup', now() + interval '3 days', 'Water Polo Practice', 'registered', null),
  ('counts33@example.com', 'Count Teamup', now() - interval '200 days', 'Water Polo Practice', 'attended', null),
  ('counts33@example.com', 'Count Teamup', (select starts_at from public.practices where id = :'L_PR'),
    'Water Polo Practice', 'attended', :'L_PR');
-- That last booking came over from TeamUp as this app's signup, so it counts once (as the app's no-show), not twice.
update public.signups set from_teamup = true where practice_id = :'L_PR' and user_id = :'L_PP';
select pg_temp.as_user(:'D');
select pg_temp.chk('033: the Members list counts a connected player''s TeamUp sessions: came (attended, or registered'
    ' and past), late cancels as cancels, no-shows; not upcoming bookings',
  (select m.practices = b.practices + 2 and m.cancels = b.cancels + 1 and m.late_cancels = b.late_cancels + 1
    and m.no_shows = b.no_shows + 1
     and m.last_practice >= now() - interval '11 days'
   from public.coach_members(90) m, base33 b where m.id = :'L_PP'));
select pg_temp.chk('..."All time" adds older TeamUp sessions',
  (select m.practices = b.practices + 3 and m.no_shows = b.no_shows + 1 from public.coach_members(null) m,
    base33all b where m.id = :'L_PP'));
select pg_temp.chk('...a TeamUp booking that came over as this app''s signup is not counted a second time',
  (select m.practices = b.practices + 2 from public.coach_members(90) m, base33 b where m.id = :'L_PP')
  and (select count(*) = 1 from public.coach_members(90) where id = :'L_PP'));
select pg_temp.chk('...and the check-in roster''s no-show count includes TeamUp no-shows',
  (select r.no_shows = b.no_shows + 1 from public.staff_roster(array[:'L_PR'::uuid]) r,
    base33r b where r.user_id = :'L_PP'));
reset role;
select pg_temp.chk('...the helper is not callable by players or the public',
  not has_function_privilege('authenticated', 'teamup.session_counts(uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'teamup.session_counts(uuid, integer)', 'execute'));
update public.signups set from_teamup = false where practice_id = :'L_PR' and user_id = :'L_PP';
delete from teamup.attendances where email = 'counts33@example.com';
delete from teamup.customers where email = 'counts33@example.com';

-- ---- 034: attendance by session, goalies counted in their practice ------------------------------------------------
-- James: the weekly numbers looked off and should go by session, goalies together with field. TeamUp books goalies as
-- their own class 15 minutes after the practice; TeamUp bookings matched to an app practice were dropped; and empty
-- practices on the app's schedule counted. Fifteen weeks back, where no other test puts anything:
select (date_trunc('week',
  now() at time zone 'America/Los_Angeles') - interval '15 weeks' + interval '1 day 18 hours 45 minutes')
  at time zone 'America/Los_Angeles' as t105 \gset
select date_trunc('week', (:'t105'::timestamptz) at time zone 'America/Los_Angeles')::date as wk105 \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
  ('ef340000-0000-0000-0000-0000000000a1', 'Pool 034', :'t105'::timestamptz, :'t105'::timestamptz + interval '2 hours',
    10, 2, now() - interval '120 days', :'t105'::timestamptz - interval '2 hours'),
  ('ef340000-0000-0000-0000-0000000000a2', 'Pool 034', :'t105'::timestamptz + interval '4 days',
    :'t105'::timestamptz + interval '4 days 2 hours', 10, 2, now() - interval '120 days',
    :'t105'::timestamptz + interval '4 days' - interval '2 hours');
insert into teamup.attendances (email, customer_name, starts_at, venue, class_type, status, practice_id) values
  -- Tuesday: the app's practice. One booking the import matched to it (the player has no account yet), and a goalie
  -- class 15 minutes later that the import did not match.
  ('f1@x.com', 'F One', :'t105'::timestamptz, 'Pool 034', 'Water Polo Practice', 'attended',
    'ef340000-0000-0000-0000-0000000000a1'),
  ('g1@x.com', 'G One', :'t105'::timestamptz + interval '15 minutes', 'Pool 034', 'Goalie - Water Polo Practice',
    'attended', null),
  -- Thursday: only in TeamUp. Field and goalie classes, one session.
  ('f2@x.com', 'F Two', :'t105'::timestamptz + interval '2 days', 'Other Pool 034', 'Water Polo Practice', 'attended',
    null),
  ('f3@x.com', 'F Three', :'t105'::timestamptz + interval '2 days', 'Other Pool 034', 'Water Polo Practice', 'no show',
    null),
  ('g2@x.com', 'G Two', :'t105'::timestamptz + interval '2 days 15 minutes', 'Other Pool 034',
    'Goalie - Water Polo Practice', 'registered', null);
-- Saturday's practice on the app's schedule has nobody at all: it is not a session.
select pg_temp.as_user(:'D');
set role authenticated;
create temp table wk34 as select * from public.coach_attendance_weeks(20);
create temp table ses34 as select * from public.coach_attendance_sessions(20);
create temp table slot34 as select * from public.coach_attendance_slots(120);
reset role;
select pg_temp.chk('034: a TeamUp goalie class counts in the practice it belongs to, so a week of two practices has'
    ' two sessions',
  (select sessions = 2 and attended = 4 and players = 4 and no_shows = 1
    and source = 'teamup' from wk34 where week = :'wk105'));
select pg_temp.chk('...TeamUp bookings matched to an app practice count there while the player has not connected, with'
    ' the app''s spots',
  (select came = 2 and goalies = 1 and spots = 12 and source = 'teamup' and place = 'Pool 034'
   from ses34 where starts_at = :'t105'::timestamptz)
  and (select spots = 12 and attended_of_spots = 2 from wk34 where week = :'wk105'));
select pg_temp.chk('...a session only in TeamUp joins its goalie class by day and pool',
  (select came = 2 and goalies = 1 and no_shows = 1 and spots is null and place = 'Other Pool 034'
   from ses34 where starts_at = :'t105'::timestamptz + interval '2 days'));
select pg_temp.chk('...a practice on the app''s schedule that nobody signed up for is not a session',
  not exists (select 1 from ses34 where starts_at = :'t105'::timestamptz + interval '4 days')
  and (select count(*) = 2 from ses34 where starts_at >= :'t105'::timestamptz
    and starts_at < :'t105'::timestamptz + interval '5 days'));
select pg_temp.chk('...time slots use the same sessions: TeamUp''s Thursday slot appears once, goalies included',
  (select sessions = 1 and avg_attended = 2.0 and fill_pct is null from slot34 where place = 'Other Pool 034')
  and (select sessions = 1 and avg_attended = 2.0 and fill_pct = 17 from slot34 where place = 'Pool 034'));
select pg_temp.as_user(:'L_PP');
select pg_temp.fails('...players cannot list sessions', 'select * from public.coach_attendance_sessions(4)',
  'Coaches and admins only');
reset role;
select pg_temp.chk('...the session builder is not callable from the browser',
  not has_function_privilege('authenticated', 'public.attendance_sessions(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.attendance_sessions(timestamptz)', 'execute'));
delete from teamup.attendances where email in ('f1@x.com', 'g1@x.com', 'f2@x.com', 'f3@x.com', 'g2@x.com');
delete from public.practices where id in ('ef340000-0000-0000-0000-0000000000a1',
  'ef340000-0000-0000-0000-0000000000a2');
-- ---- 027: allergies, a staff-only note, and the roster's emails ---------------
select pg_temp.as_user(:'L_PP');
select public.confirm_my_profile('{"allergies": "  Peanuts  "}'::jsonb);
select pg_temp.chk('027: a player saves allergies apart from medical notes',
  (select allergies = 'Peanuts' from public.profiles where id = :'L_PP'));
select pg_temp.fails('...cannot read staff notes', 'select * from public.staff_notes', 'permission denied');
select pg_temp.fails('...cannot write a staff note', format('select public.coach_set_staff_note(%L, %L)', :'L_PP',
  'x'), 'Admins only');
select pg_temp.fails('...cannot read one either', format('select public.coach_member_note(%L)', :'L_PP'),
  'Coaches and admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('027: a coach cannot write a staff note', format('select public.coach_set_staff_note(%L, %L)',
  :'L_PP', 'x'), 'Admins only');
reset role;
insert into teamup.customers (email, name, notes, linked_user) values ('notes.only@x.com', 'Notes Only',
  'Bad shoulder', :'L_PP');
select pg_temp.as_user(:'D');
select public.coach_set_staff_note(:'L_PP', '  Prefers goalie on Saturdays  ');
select pg_temp.as_user(:'L_CO');
select pg_temp.chk('027: coaches see the staff note with TeamUp''s notes, the email and allergies on the roster',
  (select staff_note = 'Prefers goalie on Saturdays' || E'\n' || 'From TeamUp: Bad shoulder'
          and email = (select email from public.profiles where id = :'L_PP') and allergies = 'Peanuts'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.chk('...and in the member view',
  public.coach_member_note(:'L_PP') = jsonb_build_object('note', 'Prefers goalie on Saturdays', 'teamup_note',
    'Bad shoulder', 'allergies', 'Peanuts'));
select pg_temp.as_user(:'D');
select public.coach_set_staff_note(:'L_PP', '   ');
select pg_temp.chk('027: an empty note removes it, and both changes are logged',
  not exists (select 1 from public.staff_notes where user_id = :'L_PP')
  and (select count(*) = 2 from public.activity_log where action = 'staff_note' and subject_user = :'L_PP'));
select pg_temp.chk('...the roster still shows TeamUp''s notes', (select staff_note = 'From TeamUp: Bad shoulder'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.as_user(null);

-- ---- 028: players book a session they went to, until 3 days after it started ------
\set LB_NOW 20280000-0000-0000-0000-0000000000b1
\set LB_OLD 20280000-0000-0000-0000-0000000000b2
\set LB_FULL 20280000-0000-0000-0000-0000000000b3
\set LB_DONE 20280000-0000-0000-0000-0000000000b4
\set LB_INV 20280000-0000-0000-0000-0000000000b5
\set LB_P 20280000-0000-0000-0000-0000000000a1
\set LB_Q 20280000-0000-0000-0000-0000000000a2
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'LB_P', 'late.booker@x.com', '{"full_name":"Lena Late"}'), (:'LB_Q', 'late.two@x.com', '{"full_name":"Lou Late"}');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents, field_cap) values
  (:'LB_NOW', 'Started an hour ago', now() - interval '1 hour', now() + interval '45 minutes',
    now() - interval '7 days', now() - interval '4 hours', 1500, 28),
  (:'LB_OLD', 'Started 4 days ago', now() - interval '4 days', now() - interval '4 days' + interval '2 hours',
    now() - interval '11 days', now() - interval '4 days 4 hours', 1500, 28),
  (:'LB_FULL', 'Started an hour ago, full', now() - interval '1 hour', now() + interval '45 minutes',
    now() - interval '7 days', now() - interval '4 hours', 1500, 1),
  (:'LB_DONE', 'Ended 2 days ago', now() - interval '2 days 2 hours', now() - interval '2 days',
    now() - interval '9 days', now() - interval '2 days 5 hours', 1500, 28);
insert into public.practices (id, kind, title, name, starts_at, ends_at, fee_cents, field_cap, goalie_cap, eligibility)
  values (:'LB_INV', 'event', 'Invite-only clinic', 'MLK Pool', now() + interval '20 days',
    now() + interval '20 days 2 hours', 0, 8, 0, 'invite');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'LB_FULL', :'LB_Q', 'field',
  'confirmed', 'stripe');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'LB_P', :'LB_Q',
    :'D']::uuid[]) u on conflict do nothing;
select pg_temp.as_user(:'LB_P');
select id as lb_sid, status as lb_status, amount_cents as lb_amount from public.claim_spot(:'LB_NOW', 'field') \gset
select pg_temp.chk('028: a player books a session that started an hour ago, priced as usual',
  :'lb_status' = 'pending' and :'lb_amount'::int = 1500);
select status as lb_status2 from public.claim_spot(:'LB_DONE', 'field') \gset
select pg_temp.chk('...and one that ended 2 days ago', :'lb_status2' = 'pending');
select id as lb_sid2 from public.signups where practice_id = :'LB_DONE' and user_id = :'LB_P' \gset
reset role;
select public.confirm_paid(:'lb_sid2', 'pi_late_028', 'cs_late_028', 1500, null) ->> 'ok' as lb_paid \gset
select pg_temp.chk('...and paying for it afterwards confirms the spot (the session having ended does not refuse it)',
  :'lb_paid' = 'true' and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'lb_sid2'));
select pg_temp.as_user(:'LB_P');
select pg_temp.fails('...but not one that started more than 3 days ago',
  format('select public.claim_spot(%L, ''field'')', :'LB_OLD'), 'Booking for this closed 3 days after it started');
select pg_temp.fails('...and once it has started, a full list does not take a waitlist',
  format('select public.claim_spot(%L, ''field'')', :'LB_FULL'), 'This one has started and is full');
reset role;
update public.settings set late_booking_hours = 0;
select pg_temp.as_user(:'LB_Q');
select pg_temp.fails('028: with no late booking, a session that ended cannot be booked',
  format('select public.claim_spot(%L, ''field'')', :'LB_DONE'), 'This has already ended');
select status as lb_status3 from public.claim_spot(:'LB_NOW', 'field') \gset
select pg_temp.chk('...one still going can, as before', :'lb_status3' = 'pending');
reset role;
update public.settings set late_booking_hours = 72;
select pg_temp.as_user(:'D');
select status as lb_inv from public.claim_spot(:'LB_INV', 'field') \gset
select pg_temp.chk('028: an admin can still sign up for an invite-only session (024 had left admins out)',
  :'lb_inv' = 'confirmed');
select pg_temp.as_user(null);

-- ---- 029: account credit (TeamUp's "account credit"), spent before a card ---------
\set CR_P 20290000-0000-0000-0000-0000000000a1
\set CR_O 20290000-0000-0000-0000-0000000000a2
\set CR_T 20290000-0000-0000-0000-0000000000a3
\set CR_A 20290000-0000-0000-0000-0000000000b1
\set CR_B 20290000-0000-0000-0000-0000000000b2
\set CR_C 20290000-0000-0000-0000-0000000000b3
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'CR_P', 'cara.credit@x.com', '{"full_name":"Cara Credit"}'), (:'CR_O', 'otto.other@x.com',
    '{"full_name":"Otto Other"}'),
  (:'CR_T', 'tia.teamup@x.com', '{"full_name":"Tia Teamup"}');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'CR_P', :'CR_O',
    :'CR_T']::uuid[]) u on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, full_refund_by, fee_cents) values
  (:'CR_A', 'Credit A', now() + interval '5 days', now() + interval '5 days 2 hours', now() - interval '1 hour',
    now() + interval '4 days', now() + interval '4 days', 1500),
  (:'CR_B', 'Credit B', now() + interval '6 days', now() + interval '6 days 2 hours', now() - interval '1 hour',
    now() + interval '5 days', now() + interval '5 days', 1500),
  (:'CR_C', 'Credit C', now() + interval '7 days', now() + interval '7 days 2 hours', now() - interval '1 hour',
    now() + interval '6 days', now() + interval '6 days', 1500);

select pg_temp.as_user(:'CR_P');
select pg_temp.fails('029: a player cannot give themselves credit',
  format('select public.coach_change_account_credit(%L, 500, %L)', :'CR_P', 'x'), 'Admins only');
select pg_temp.fails('...or write to the ledger',
  format('insert into public.account_credit (user_id, cents, reason) values (%L, 500, %L)', :'CR_P', 'added'),
  'permission denied');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('029: a coach cannot change credit',
  format('select public.coach_change_account_credit(%L, 500, %L)', :'CR_P', 'x'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('029: a note is required', format('select public.coach_change_account_credit(%L, 500, %L)',
  :'CR_P', '  '), 'Add a note');
select pg_temp.chk('029: an admin adds $20 of credit', public.coach_change_account_credit(:'CR_P', 2000,
  'Makeup for the cancelled clinic') = 2000);
select pg_temp.fails('...and cannot take it below $0',
  format('select public.coach_change_account_credit(%L, -2500, %L)', :'CR_P', 'oops'), 'below $0');
select pg_temp.chk('...and it is logged',
  exists (select 1 from public.activity_log where action = 'account_credit' and subject_user = :'CR_P'));

select pg_temp.as_user(:'CR_P');
select pg_temp.chk('029: the price says how much comes from credit',
  (public.my_price(:'CR_A') ->> 'credit')::int = 1500);
select id as cr_a, status as cr_a_status, paid_via as cr_a_via,
  credit_cents as cr_a_credit from public.claim_spot(:'CR_A', 'field') \gset
select pg_temp.chk('029: credit that covers the price confirms the spot at once',
  :'cr_a_status' = 'confirmed' and :'cr_a_via' = 'credit_account' and :'cr_a_credit'::int = 1500);
select pg_temp.chk('...and the balance drops', (public.my_account_credit() ->> 'balance')::int = 500);
select id as cr_b, status as cr_b_status, amount_cents as cr_b_amount,
  credit_cents as cr_b_credit from public.claim_spot(:'CR_B', 'field') \gset
select pg_temp.chk('029: partial credit lowers what the card pays and leaves a hold',
  :'cr_b_status' = 'pending' and :'cr_b_amount'::int = 1000 and :'cr_b_credit'::int = 500);
select pg_temp.chk('...a second hold finds no credit left (it is never spent twice)',
  (public.my_account_credit() ->> 'balance')::int = 0
  and (select amount_cents = 1500 and credit_cents = 0 from public.claim_spot(:'CR_C', 'field')));
select pg_temp.chk('029: a player sees their own ledger only', (select count(*) from public.account_credit) = 3
  and (select count(*) from public.account_credit where user_id <> :'CR_P') = 0);
reset role;
select public.cancel_signup_db(:'cr_b', :'CR_P');
select pg_temp.chk('029: giving up an unpaid hold returns its credit',
  public.account_balance(:'CR_P') = 500 and (select credit_cents = 0 from public.signups where id = :'cr_b'));
select pg_temp.as_user(:'CR_P');
select id as cr_b2 from public.claim_spot(:'CR_B', 'field') \gset
reset role;
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'cr_b2';
select public.expire_holds();
select pg_temp.chk('029: so does a hold that expires', public.account_balance(:'CR_P') = 500
  and (select status = 'cancelled' and credit_cents = 0
    and amount_cents = 1500 from public.signups where id = :'cr_b2'));
select public.cancel_signup_db(:'cr_a', :'CR_P');
select pg_temp.chk('029: cancelling in time refunds the credit it used', public.account_balance(:'CR_P') = 2000
  and exists (select 1 from public.account_credit where signup_id = :'cr_a' and reason = 'refund' and cents = 1500));

-- A card payment for a different amount than the hold expected (an old Checkout tab, or a revived expired hold).
select pg_temp.as_user(:'CR_P');
select id as cr_b3, amount_cents as cr_b3_amount from public.claim_spot(:'CR_B', 'field') \gset
reset role;
select pg_temp.chk('029: (with $20 back, the next booking is covered in full)', :'cr_b3_amount'::int = 0
  and (select status = 'confirmed' from public.signups where id = :'cr_b3'));
select public.cancel_signup_db(:'cr_b3', :'CR_P');
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'CR_P', -1500, 'Test: leave $5');
reset role;
select pg_temp.as_user(:'CR_P');
select id as cr_b4, amount_cents as cr_b4_amount, credit_cents as cr_b4_credit from public.claim_spot(:'CR_B',
  'field') \gset
reset role;
select public.confirm_paid(:'cr_b4', 'pi_cr_full', 'cs_cr_full', 1500, null) ->> 'ok' as cr_paid \gset
select pg_temp.chk('029: a full-price card payment for a hold that used credit gives the credit back',
  :'cr_b4_amount'::int = 1000 and :'cr_b4_credit'::int = 500 and :'cr_paid' = 'true'
  and (select status = 'confirmed' and amount_cents = 1500 and credit_cents = 0 from public.signups where id = :'cr_b4')
  and public.account_balance(:'CR_P') = 500);

-- Refund as credit, and card refunds share its limit.
select id as cr_pay from public.payments where stripe_id = 'pi_cr_full' \gset
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('029: a coach cannot refund as credit',
  format('select public.coach_refund_as_credit(%L, 500, %L)', :'cr_pay', 'x'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('029: refund as credit cannot exceed the payment',
  format('select public.coach_refund_as_credit(%L, 2000, %L)', :'cr_pay', 'x'), 'Only $15.00');
select pg_temp.chk('029: an admin refunds $5 of a payment as credit', public.coach_refund_as_credit(:'cr_pay', 500,
  'Pool closed early') = 1000);
select pg_temp.chk('...and the payments list shows it next to card refunds',
  (select credit_refunded_cents = 500 and refunded_cents = 0
    and status = 'partly_refunded' from public.payment_list where id = :'cr_pay'));
select pg_temp.chk('...and admins can read anyone''s ledger',
  (select count(*) > 0 from public.account_credit where user_id = :'CR_P'));
reset role;
select pg_temp.fails('...after which a card refund is limited to the rest',
  format('select public.coach_refund_plan(%L, %L, 1100)', :'cr_pay', :'D'), 'Only $10.00', 'service_role');

-- TeamUp balances carry over for a linked person.
insert into teamup.customers (email, name, linked_user) values ('tia.teamup@x.com', 'Tia Teamup', :'CR_T');
insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo) values
  ('tia.teamup@x.com', 'Tia Teamup', '2026-03-01', 2000, 700, 'Refund as credit'), ('tia.teamup@x.com', 'Tia Teamup',
    '2026-05-01', 500, 0, 'Used');
select pg_temp.as_user(:'CR_T');
select pg_temp.chk('029: a TeamUp balance carries over', (public.my_account_credit() ->> 'balance')::int = 700
  and (public.my_account_credit() ->> 'teamup_cents')::int = 700);
select status as cr_t_status, amount_cents as cr_t_amount from public.claim_spot(:'CR_A', 'field') \gset
select pg_temp.chk('...and is spent like any other credit', :'cr_t_status' = 'pending' and :'cr_t_amount'::int = 800
  and (public.my_account_credit() ->> 'balance')::int = 0);

-- Cancelling a practice gives everyone's credit back.
reset role;
select id as cr_t_signup from public.signups where practice_id = :'CR_A' and user_id = :'CR_T' \gset
select public.confirm_paid(:'cr_t_signup', 'pi_cr_t', 'cs_cr_t', 800, null);
select public.cancel_practice_db(:'CR_A', :'D');
select pg_temp.chk('029: cancelling a practice refunds the credit people used on it',
  public.account_balance(:'CR_T') = 700);
select pg_temp.as_user(null);

-- ---- 030: pausing a membership (injury, travel): those days aren't covered, and the renewal moves by as many ----
\set PZ 20300000-0000-0000-0000-0000000000a1
\set PZ_A 20300000-0000-0000-0000-0000000000a2
\set PZ_IN 20300000-0000-0000-0000-0000000000b1
\set PZ_OUT 20300000-0000-0000-0000-0000000000b2
reset role;
select (now() at time zone 'America/Los_Angeles')::date as pz_today \gset
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PZ', 'paula.pause@x.com', '{"full_name":"Paula Pause"}'), (:'PZ_A', 'abe.annual@x.com',
    '{"full_name":"Abe Annual"}');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'PZ', :'PZ_A']::uuid[]) u on conflict do nothing;
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
  values (:'PZ', '11111111-1111-1111-1111-111111111111', 'sub_pause', 'active', now() + interval '20 days', 'stripe');
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'PZ_A', :'AN', 'active', now() + interval '200 days', true, 'once');
select current_period_end as pz_a_end from public.memberships where user_id = :'PZ_A' \gset
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'PZ_IN', 'During the pause', ((:'pz_today'::date + 5) + time '19:00') at time zone 'America/Los_Angeles',
     ((:'pz_today'::date + 5) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 hour',
       now() + interval '4 days', 1500),
  (:'PZ_OUT', 'After the pause', ((:'pz_today'::date + 12) + time '19:00') at time zone 'America/Los_Angeles',
     ((:'pz_today'::date + 12) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 hour',
       now() + interval '11 days', 1500);

select pg_temp.as_user(:'L_CO');
select pg_temp.fails('030: a coach cannot pause a membership',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 3, :'pz_today'::date + 9,
    'Travel'), 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.fails('030: a pause cannot start in the past',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date - 1, :'pz_today'::date + 9,
    'Travel'), 'cannot start in the past');
select pg_temp.fails('030: a pause must start before the next renewal',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 25, :'pz_today'::date + 30,
    'Travel'), 'before their next renewal');
select pg_temp.fails('030: someone with no membership cannot be paused',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'L_PP', :'pz_today'::date + 1, :'pz_today'::date + 2, 'x'),
    'no membership to pause');
select public.coach_save_pause(:'PZ', :'pz_today'::date + 3, :'pz_today'::date + 9, 'Travel') as pz_save \gset
select pg_temp.chk('030: an admin pauses a Stripe membership for 7 days; Stripe is told to move the renewal by 7 days',
  (:'pz_save'::jsonb ->> 'shift_days')::int = 7 and :'pz_save'::jsonb ->> 'stripe_subscription_id' = 'sub_pause'
  and public.pause_stripe_target(:'PZ') = jsonb_build_object('subscription', 'sub_pause', 'days', 7));
select pg_temp.fails('030: pauses cannot overlap',
  format('select public.coach_save_pause(%L, %L, %L, %L)', :'PZ', :'pz_today'::date + 8, :'pz_today'::date + 12,
    'Again'), 'overlaps');
select pg_temp.as_user(:'PZ');
select pg_temp.chk('030: a practice during the pause is priced as a drop-in',
  public.my_price(:'PZ_IN') ->> 'via' = 'stripe');
select pg_temp.chk('...one after it is covered', public.my_price(:'PZ_OUT') ->> 'via' = 'membership');
select pg_temp.chk('...and the member sees the pause',
  public.my_membership() -> 'pause' ->> 'starts_on' = (:'pz_today'::date + 3)::text);
select pg_temp.chk('030: a paused member still has a membership, so cannot buy a second one',
  public.my_membership_terms() -> '11111111-1111-1111-1111-111111111111' ->> 'problem' like
    'Your membership renews by itself%');
select pg_temp.as_user(:'D');
select public.coach_end_pause((:'pz_save'::jsonb ->> 'id')::uuid) as pz_end \gset
select pg_temp.chk('030: removing a pause that has not started moves the renewal back',
  (:'pz_end'::jsonb ->> 'shift_days')::int = 0 and (public.pause_stripe_target(:'PZ') ->> 'days')::int = 0);
reset role;
select pg_temp.as_user(:'PZ');
select pg_temp.chk('...and the practice is covered again', public.my_price(:'PZ_IN') ->> 'via' = 'membership');

-- A one-payment (annual) membership: its end moves by the pause, inside the database.
select pg_temp.as_user(:'D');
select public.coach_save_pause(:'PZ_A', :'pz_today'::date + 2, :'pz_today'::date + 8, 'Injury') as pz_a_save \gset
select pg_temp.chk('030: pausing an annual membership for 7 days moves its end 7 days later',
  (select current_period_end = :'pz_a_end'::timestamptz + interval '7 days' from public.memberships where user_id =
    :'PZ_A')
  and :'pz_a_save'::jsonb ->> 'stripe_subscription_id' is null);
select public.coach_end_pause((:'pz_a_save'::jsonb ->> 'id')::uuid);
reset role;
-- One that started 3 days ago and was meant to run 14 days, ended today: 3 days paused, so the end moves back by 11.
insert into public.membership_pauses (id, user_id, starts_on, ends_on, shift_days, note)
  values ('20300000-0000-0000-0000-0000000000c1', :'PZ_A', :'pz_today'::date - 3, :'pz_today'::date + 10, 14, 'Injury');
update public.memberships set current_period_end = :'pz_a_end'::timestamptz + interval '14 days' where user_id =
  :'PZ_A';
select pg_temp.as_user(:'D');
select public.coach_end_pause('20300000-0000-0000-0000-0000000000c1') as pz_a_end2 \gset
select pg_temp.chk('030: ending a pause early shortens it to the days already paused, and moves the end back',
  (:'pz_a_end2'::jsonb ->> 'shift_days')::int = 3
  and (select ends_on = :'pz_today'::date - 1 from public.membership_pauses where id =
    '20300000-0000-0000-0000-0000000000c1')
  and (select current_period_end = :'pz_a_end'::timestamptz + interval '3 days' from public.memberships where user_id =
    :'PZ_A'));
select pg_temp.chk('030: admins list pauses', jsonb_array_length(public.coach_pauses(:'PZ_A')) >= 1);
select pg_temp.as_user(:'PZ');
select pg_temp.fails('030: players cannot read the list', format('select public.coach_pauses(%L)', :'PZ_A'),
  'Admins only');
select pg_temp.as_user(null);

-- ---- 031: the bootcamp 4-pack, sold here: $65 for 4 bootcamp sessions, never expires, one per person per bootcamp
\set BP 20310000-0000-0000-0000-0000000000a1
\set BP_T 20310000-0000-0000-0000-0000000000a2
\set BP_C 20310000-0000-0000-0000-0000000000a3
\set BP_H 20310000-0000-0000-0000-0000000000a4
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP', 'bea.boot@x.com', '{"full_name":"Bea Boot"}'), (:'BP_T', 'tom.teamup@x.com', '{"full_name":"Tom Teamup"}'),
  (:'BP_C', 'cal.credit@x.com', '{"full_name":"Cal Credit"}'), (:'BP_H', 'hal.hold@x.com', '{"full_name":"Hal Hold"}');
select pg_temp.chk('031: on sale by default at $65 for 4 sessions',
  (select pack_on_sale and pack_price_cents = 6500 and pack_sessions = 4 from public.settings));
update public.settings set pack_bootcamp = 'Spring 2027';
-- The pack is for sale only while a bootcamp is on the schedule (Dec 18): one for these checks.
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
  ('20310000-0000-0000-0000-0000000000c9', 'bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '40 days',
    now() + interval '40 days 2 hours', 2000, 20, 0);
select pg_temp.as_user(:'BP');
select pg_temp.chk('031: a player who never bought one may', (public.my_pack() ->> 'problem') is null
  and (public.my_pack() ->> 'price_cents')::int = 6500);
select pg_temp.fails('...but cannot start a purchase themselves (the checkout function does)',
  format('select public.start_pack_purchase(%L)', :'BP'), 'permission denied');
reset role;
select public.start_pack_purchase(:'BP') as bp1 \gset
select pg_temp.chk('031: starting a purchase holds it while they pay', :'bp1'::jsonb ->> 'status' = 'pending'
  and (:'bp1'::jsonb ->> 'amount_cents')::int = 6500 and (:'bp1'::jsonb ->> 'hold_expires_at')::timestamptz > now());
select pg_temp.chk('...and starting again (a second tap) gives back the same one',
  public.start_pack_purchase(:'BP') ->> 'id' = :'bp1'::jsonb ->> 'id');
select public.complete_pack_purchase((:'bp1'::jsonb ->> 'id')::uuid, 'pi_pack_1', 'cs_pack_1', 6500,
  'https://r/1') as bp_done \gset
select pg_temp.chk('031: paying grants 4 bootcamp credits that never expire, and records the payment',
  :'bp_done'::jsonb ->> 'ok' = 'true'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack' and kinds = '{bootcamp}'
    and granted = 4 and expires_on is null)
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_pack_1' and kind = 'pack' and amount_cents = 6500
    and user_id = :'BP'));
select pg_temp.chk('...once, however often Stripe tells us',
  public.complete_pack_purchase((:'bp1'::jsonb ->> 'id')::uuid, 'pi_pack_1', 'cs_pack_1', 6500,
    'https://r/1') ->> 'ok' = 'true'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack'));
select pg_temp.chk('031: one pack per person per bootcamp',
  public.start_pack_purchase(:'BP') ->> 'problem' =
    'You already have the pack for Spring 2027. It is one per person per bootcamp.');
select pg_temp.chk('...and the pack is named for its bootcamp',
  (select note = 'Bootcamp 4-pack: Spring 2027' from public.credits where user_id = :'BP' and source = 'pack')
  and (select description = 'Bootcamp 4-pack: Spring 2027' from public.payments where stripe_id = 'pi_pack_1'));
select pg_temp.as_user(:'BP');
select pg_temp.chk('...which their Account page shows', public.my_pack() ->> 'bootcamp' = 'Spring 2027'
  and public.my_pack() ->> 'problem' like 'You already have the pack for Spring 2027%');
select pg_temp.as_user(null);
insert into public.credits (user_id, kinds, granted, note, source, teamup_pack) values (:'BP_T', '{bootcamp}', 4,
  'TeamUp Bootcamp 4-Pack', 'teamup', 'Bootcamp 4-Pack');
select pg_temp.chk('031: a pack bought in TeamUp was for an earlier bootcamp, so it does not stop one now',
  public.start_pack_purchase(:'BP_T') ->> 'problem' is null);
update public.pack_purchases set status = 'cancelled' where user_id = :'BP_T';

-- Account credit pays first; a pack it covers needs no Stripe at all.
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_C', 7000, 'added', 'test'), (:'BP_H',
  1500, 'added', 'test');
select public.start_pack_purchase(:'BP_C') as bp_c \gset
select pg_temp.chk('031: account credit that covers the pack buys it at once',
  :'bp_c'::jsonb ->> 'status' = 'paid' and public.account_balance(:'BP_C') = 500
  and (select count(*) = 1 from public.credits where user_id = :'BP_C' and source = 'pack' and granted = 4)
  and not exists (select 1 from public.payments where user_id = :'BP_C'));
select public.start_pack_purchase(:'BP_H') as bp_h \gset
select pg_temp.chk('031: partial credit lowers what the card pays', (:'bp_h'::jsonb ->> 'amount_cents')::int = 5000
  and (:'bp_h'::jsonb ->> 'credit_cents')::int = 1500 and public.account_balance(:'BP_H') = 0);
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where id = (:'bp_h'::jsonb ->>
  'id')::uuid;
select public.expire_holds();
select pg_temp.chk('...and an expired purchase gives the credit back',
  (select status = 'cancelled'
    and credit_cents = 0 from public.pack_purchases where id = (:'bp_h'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_H') = 1500);
select public.complete_pack_purchase((:'bp_h'::jsonb ->> 'id')::uuid, 'pi_pack_h', 'cs_pack_h', 5000,
  null) as bp_h_late \gset
select pg_temp.chk('031: a payment that arrives after the hold expired still buys it, taking the rest from credit'
    ' again',
  :'bp_h_late'::jsonb ->> 'ok' = 'true' and public.account_balance(:'BP_H') = 0
  and (select status = 'paid' and credit_cents = 1500
    and amount_cents = 5000 from public.pack_purchases where id = (:'bp_h'::jsonb ->> 'id')::uuid));
insert into public.pack_purchases (id, user_id, bootcamp, price_cents, amount_cents, status, hold_expires_at)
  values ('20310000-0000-0000-0000-0000000000f1', :'BP', 'Spring 2027', 6500, 6500, 'pending',
    now() + interval '30 minutes');
select pg_temp.chk('031: a second pack for the same bootcamp paid by mistake (an old Checkout tab) is refused, so the'
    ' webhook refunds it',
  public.complete_pack_purchase('20310000-0000-0000-0000-0000000000f1', 'pi_pack_x', 'cs_x', 6500,
    null) ->> 'ok' = 'false'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack'));
update public.settings set pack_on_sale = false;
select pg_temp.chk('031: off sale, nobody can start one',
  public.start_pack_purchase(:'BP_H') ->> 'problem' like '%not on sale%');
update public.settings set pack_on_sale = true;
select receipt_no as bp_receipt from public.payments where stripe_id = 'pi_pack_1' \gset
select pg_temp.as_user(:'D');
select pg_temp.chk('031: money reports file pack payments under Bootcamps',
  (select category = 'Bootcamps' from public.coach_money_lines(current_date - 1,
    current_date + 1) where receipt_no = :'bp_receipt'));
select pg_temp.as_user(null);
update public.settings set pack_bootcamp = 'Fall 2027';
select pg_temp.chk('031: once admins name the next bootcamp, everyone may buy its pack',
  public.pack_problem(:'BP') is null);
update public.settings set pack_bootcamp = 'Spring 2027';

-- With no bootcamp scheduled, nobody sees the pack or can start buying one (James, Dec 18). Only cancelled bootcamps
-- and
-- ones that have already started are left here; the rollback puts the schedule back.
begin;
update public.practices set cancelled = true where kind = 'bootcamp' and not cancelled and starts_at > now();
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
  ('20310000-0000-0000-0000-0000000000ca', 'bootcamp', 'Bootcamp under way', 'MLK Pool', now() - interval '30 minutes',
    now() + interval '90 minutes', 2000, 20, 0);
select pg_temp.as_user(:'BP_H');
select pg_temp.chk('pack: with no bootcamp scheduled (only cancelled or already started ones), the Account page does'
    ' not offer the pack',
  not (public.my_pack() ->> 'on_sale')::boolean and not (public.my_pack() ->> 'bootcamp_scheduled')::boolean
  and public.my_pack() ->> 'problem' = 'The bootcamp pack goes on sale when a bootcamp is scheduled.');
select pg_temp.as_user(null);
select pg_temp.chk('...and the checkout function cannot start a purchase',
  public.start_pack_purchase(:'BP_H') ->> 'problem' = 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
  and not exists (select 1 from public.pack_purchases where user_id = :'BP_H' and status = 'pending'));
rollback;
select pg_temp.as_user(:'BP_H');
select pg_temp.chk('pack: with a bootcamp on the schedule it is on sale again (this player already has it; someone new'
    ' may buy one)',
  (public.my_pack() ->> 'on_sale')::boolean and (public.my_pack() ->> 'bootcamp_scheduled')::boolean
  and public.my_pack() ->> 'problem' like 'You already have the pack%'
  and public.pack_problem('20310000-0000-0000-0000-0000000000ff') is null);
select pg_temp.as_user(null);

-- Refunds are pro-rata (James, Dec 15): the unused sessions' share of what they paid, and those sessions come off.
\set BPP 20310000-0000-0000-0000-0000000000b1
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BPP', 'bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours',
   3000, 10, 0);
select id as bp_credit from public.credits where user_id = :'BP' and source = 'pack' \gset
select id as bp_pay from public.payments where stripe_id = 'pi_pack_1' \gset
select id as bp_pack from public.pack_purchases where user_id = :'BP' and status = 'paid' \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id) values (:'BPP', :'BP', 'field',
  'confirmed', 'credit', :'bp_credit');
select pg_temp.as_user(:'BP');
select pg_temp.fails('031: only admins see what refunding a pack would give back',
  format('select public.coach_pack_refund_quote(%L, null)', :'bp_credit'), 'Admins only');
select pg_temp.as_user(:'D');
select public.coach_pack_refund_quote(:'bp_credit', null) as bpq \gset
select pg_temp.chk('031: with 1 of 4 sessions booked, refunding gives back 3/4 of the $65 card payment: $48.75',
  :'bpq'::jsonb ->> 'problem' is null and :'bpq'::jsonb ->> 'purchase_id' = :'bp_pack'
  and (:'bpq'::jsonb ->> 'unused')::int = 3 and (:'bpq'::jsonb ->> 'sessions')::int = 4
  and (:'bpq'::jsonb ->> 'card_cents')::int = 4875 and (:'bpq'::jsonb ->> 'credit_cents')::int = 0);
select pg_temp.chk('...and the Payments screen finds the same pack from its payment',
  public.coach_pack_refund_quote(null, :'bp_pay') ->> 'purchase_id' = :'bp_pack');
select pg_temp.fails('031: a pack payment is not refunded by amount (its sessions would stay on their account)',
  format('select public.coach_refund_as_credit(%L, 100, null)', :'bp_pay'), 'Refund a bootcamp pack');
select pg_temp.as_user(null);
select pg_temp.fails('...not to the card either', format('select public.coach_refund_plan(%L, %L, 100)', :'bp_pay',
  :'D'),
  'Refund a bootcamp pack', 'postgres');
select pg_temp.fails('031: the card refund of a pack runs in refund-payment, not the browser',
  format('select public.pack_refund_plan(%L, %L)', :'bp_pack', :'D'), 'permission denied');
select pg_temp.fails('...for admins only', format('select public.pack_refund_plan(%L, %L)', :'bp_pack', :'BP'),
  'Admins only', 'postgres');
select public.pack_refund_plan(:'bp_pack', :'D') as bpr \gset
select pg_temp.chk('031: the refund plan says what goes back to the card, and from which payment',
  (:'bpr'::jsonb ->> 'card_cents')::int = 4875 and :'bpr'::jsonb ->> 'payment_intent' = 'pi_pack_1'
  and :'bpr'::jsonb ->> 'idempotency_key' like 'pack-refund-' || :'bp_pack' || '-%');
-- Stripe refunded the card, but refund-payment failed before recording it; Stripe's own notice records the refund.
select public.record_refund_for_intent('pi_pack_1', 're_pack_1', 4875);
select pg_temp.chk('031: a retry within the hour sends Stripe the same refund again (same amount and key), not a'
    ' smaller one',
  (select (r ->> 'card_cents')::int = 4875 and r ->> 'idempotency_key' = :'bpr'::jsonb ->> 'idempotency_key'
   from public.pack_refund_plan(:'bp_pack', :'D') r));
select public.record_pack_refund(:'bp_pack', :'D', 're_pack_1', 4875) as bprr \gset
select pg_temp.chk('031: after the card refund the 3 unused sessions come off, and the booked one stays',
  (select granted = 1 and public.credits_left(id) = 0
    and note = 'Bootcamp 4-pack: Spring 2027 (3 refunded)' from public.credits where id = :'bp_credit')
  and exists (select 1 from public.signups where practice_id = :'BPP' and user_id = :'BP' and status = 'confirmed')
  and (select count(*) = 1 from public.payments where stripe_id = 're_pack_1' and amount_cents = -4875
    and refund_for = 'pi_pack_1')
  and (select status = 'refunded' and refund_cents = 4875 and refund_credit_cents = 0 and refunded_sessions = 3
       from public.pack_purchases where id = :'bp_pack'));
select pg_temp.chk('...once, however often refund-payment retries',
  public.record_pack_refund(:'bp_pack', :'D', 're_pack_1', 4875) ->> 'already' = 'true'
  and (select granted = 1 from public.credits where id = :'bp_credit')
  and (select count(*) = 1 from public.payments where refund_for = 'pi_pack_1'));
select pg_temp.chk('...and the activity log says what happened',
  (select count(*) = 1 from public.activity_log where action = 'pack_refund' and subject_user = :'BP'
     and summary = 'Refunded $48.75 to the card for 3 unused sessions of Bea Boot''s Bootcamp 4-pack: Spring 2027'));
select pg_temp.chk('031: a refunded pack has nothing more to refund',
  public.pack_refund_quote(:'bp_pack') ->> 'problem' = 'This pack was already refunded.');
select pg_temp.chk('...and no longer counts, so they may buy that bootcamp''s pack again',
  public.pack_problem(:'BP') is null);

-- Hal paid $50 by card and $15 from account credit, and hasn't used it: as account credit, all $65 goes back.
select id as bph_pack from public.pack_purchases where user_id = :'BP_H' and status = 'paid' \gset
select pg_temp.chk('031: refunded to the card, Hal would get $50 back on the card and $15 as account credit',
  (select (q ->> 'card_cents')::int = 5000 and (q ->> 'credit_cents')::int = 1500 and (q ->> 'unused')::int = 4
   from public.pack_refund_quote(:'bph_pack') q));
select pg_temp.as_user(:'D');
select public.coach_refund_pack_as_credit(:'bph_pack') as bphr \gset
select pg_temp.as_user(null);
select pg_temp.chk('031: refunding an unused pack as account credit gives back the card part and the credit part, and'
    ' all 4 sessions',
  public.account_balance(:'BP_H') = 6500 and (:'bphr'::jsonb ->> 'credit_cents')::int = 6500
    and (:'bphr'::jsonb ->> 'sessions')::int = 4
  and not exists (select 1 from public.credits where user_id = :'BP_H' and source = 'pack')
  and (select status from public.payment_list where stripe_id = 'pi_pack_h') = 'refunded'
  and (select status = 'refunded' from public.pack_purchases where id = :'bph_pack'));

-- Cal's pack has every session used or booked.
update public.credits set granted = 1 where user_id = :'BP_C' and source = 'pack';
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
  select :'BPP', :'BP_C', 'field', 'confirmed', 'credit',
    id from public.credits where user_id = :'BP_C' and source = 'pack';
select pg_temp.chk('031: a pack with every session used or booked has nothing to refund',
  public.pack_refund_quote((select id from public.pack_purchases where user_id = :'BP_C'
    and status = 'paid')) ->> 'problem'
    = 'Every session of this pack is used or booked, so there is nothing to refund.');

-- ---- 032: more reports for admins: renewals coming up, birthdays, account credit balances ------------------------
\set RP_A 20320000-0000-0000-0000-0000000000a1
\set RP_B 20320000-0000-0000-0000-0000000000a2
\set RP_C 20320000-0000-0000-0000-0000000000a3
\set RP_D 20320000-0000-0000-0000-0000000000a4
\set RP_E 20320000-0000-0000-0000-0000000000a5
reset role;
select (now() at time zone 'America/Los_Angeles')::date as rp_today \gset
insert into auth.users (id, email, raw_user_meta_data) values
  (:'RP_A', 'rae.renew@x.com', '{"full_name":"Rae Renew"}'), (:'RP_B', 'ben.code@x.com', '{"full_name":"Ben Code"}'),
  (:'RP_C', 'cat.cancel@x.com', '{"full_name":"Cat Cancel"}'), (:'RP_D', 'dot.later@x.com',
    '{"full_name":"Dot Later"}'),
  (:'RP_E', 'eve.annual@x.com', '{"full_name":"Eve Annual"}');
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
  cancel_at_period_end, source) values
  (:'RP_A', '11111111-1111-1111-1111-111111111111', 'sub_rp_a', 'active', now() + interval '10 days', false, 'stripe'),
  (:'RP_B', '11111111-1111-1111-1111-111111111111', 'sub_rp_b', 'active', now() + interval '5 days', false, 'stripe'),
  (:'RP_C', '11111111-1111-1111-1111-111111111111', 'sub_rp_c', 'active', now() + interval '3 days', true, 'stripe'),
  (:'RP_D', '11111111-1111-1111-1111-111111111111', 'sub_rp_d', 'active', now() + interval '40 days', false, 'stripe');
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'RP_E', :'AN', 'active', now() + interval '20 days', true, 'once');
insert into public.discount_codes (id, code, percent_off, plan_ids)
  values ('20320000-0000-0000-0000-0000000000c1', 'RPTEN', 10, array['11111111-1111-1111-1111-111111111111']::uuid[]);
-- The code on the subscription now (what Stripe charges against), not the record of its first use.
update public.memberships set discount_code_id = '20320000-0000-0000-0000-0000000000c1' where user_id = :'RP_B';
update public.profiles set birthday = case id
    when :'RP_A' then make_date(1990, extract(month from :'rp_today'::date + 5)::int,
      extract(day from :'rp_today'::date + 5)::int)
    when :'RP_B' then make_date(1985, extract(month from :'rp_today'::date + 1)::int,
      extract(day from :'rp_today'::date + 1)::int)
    when :'RP_C' then make_date(1992, extract(month from :'rp_today'::date + 20)::int,
      extract(day from :'rp_today'::date + 20)::int)
    when :'RP_D' then make_date(1980, extract(month from :'rp_today'::date)::int,
      extract(day from :'rp_today'::date)::int) end
  where id in (:'RP_A', :'RP_B', :'RP_C', :'RP_D');
insert into public.account_credit (user_id, cents, reason, note) values (:'RP_A', 1234, 'added', 'test'), (:'RP_B',
  500, 'added', 'test'),
  (:'RP_B', -500, 'used', 'test');

select pg_temp.as_user(:'L_CO');
select pg_temp.fails('032: coaches cannot see renewals', 'select * from public.coach_renewals(30)', 'Admins only');
select pg_temp.fails('...or birthdays', 'select * from public.coach_birthdays(14)', 'Admins only');
select pg_temp.fails('...or credit balances', 'select * from public.coach_credit_balances()', 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.chk('032: renewals in the next 30 days, soonest first, with what each will charge (a code taken off)',
  (select array_agg(user_id order by renews_on, name) from public.coach_renewals(30) where user_id in (:'RP_A',
    :'RP_B', :'RP_C', :'RP_D', :'RP_E'))
    = array[:'RP_C', :'RP_B', :'RP_A', :'RP_E']::uuid[]
  and (select amount_cents from public.coach_renewals(30) where user_id = :'RP_A') = (select amount_cents from
    public.plans where id = '11111111-1111-1111-1111-111111111111')
  and (select amount_cents from public.coach_renewals(30) where user_id = :'RP_B') = (select amount_cents * 9 / 10 from
    public.plans where id = '11111111-1111-1111-1111-111111111111'));
select pg_temp.chk('...and says which end instead (cancelling, or paid once) with nothing to charge',
  (select bool_and(ends and amount_cents is null) from public.coach_renewals(30) where user_id in (:'RP_C', :'RP_E'))
  and (select not ends from public.coach_renewals(30) where user_id = :'RP_A'));
select pg_temp.chk('032: birthdays in the next 14 days (today first), as month and day with no year',
  (select array_agg(user_id order by days, name) from public.coach_birthdays(14) where user_id in (:'RP_A', :'RP_B',
    :'RP_C', :'RP_D'))
    = array[:'RP_D', :'RP_B', :'RP_A']::uuid[]
  and (select days = 5 and month_day = to_char(:'rp_today'::date + 5,
    'FMMon FMDD') from public.coach_birthdays(14) where user_id = :'RP_A')
  and (select month_day !~ '19[0-9][0-9]' from public.coach_birthdays(14) where user_id = :'RP_A'));
select pg_temp.chk('032: credit balances list who has some, largest first, and leave out a spent balance',
  (select balance_cents from public.coach_credit_balances() where user_id = :'RP_A') = 1234
  and not exists (select 1 from public.coach_credit_balances() where user_id = :'RP_B')
  and (select bool_and(balance_cents > 0) from public.coach_credit_balances()));
select pg_temp.as_user(null);

-- ---- 033: phone alerts (web push). Players turn them on per device; alerts queue only for people who did --------
\set PU 20330000-0000-0000-0000-0000000000a1
\set PU_N 20330000-0000-0000-0000-0000000000a2
\set PU_P 20330000-0000-0000-0000-0000000000b1
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PU', 'pia.push@x.com', '{"full_name":"Pia Push"}'), (:'PU_N', 'ned.nopush@x.com', '{"full_name":"Ned Nopush"}');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'PU_P', 'Push pool', now() + interval '3 days', now() + interval '3 days 2 hours', now() - interval '1 hour',
    now() + interval '2 days', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
  values (:'PU_P', :'PU', 'field', 'confirmed', 'membership', 0), (:'PU_P', :'PU_N', 'field', 'confirmed',
    'membership', 0);
select pg_temp.as_user(:'PU');
select pg_temp.fails('033: only https push addresses are accepted',
  'select public.save_push_subscription(''http://push.example/x'', ''key'', ''auth'')', 'not a push address');
select pg_temp.fails('...only from a known push service',
  'select public.save_push_subscription(''https://example.com/collect'', ''key'', ''auth'')', 'not a push address');
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/pia-1', 'p256-pia', 'auth-pia');
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/pia-1', 'p256-pia2', 'auth-pia2');
select pg_temp.chk('033: a player turns on alerts on a device; saving it again updates it',
  (select count(*) = 1 and bool_and(p256dh = 'p256-pia2') from public.push_subscriptions where user_id = :'PU'));
select pg_temp.fails('033: players cannot read the subscriptions table', 'select * from public.push_subscriptions',
  'permission denied');
select pg_temp.fails('...or the push outbox', 'select * from public.push_outbox', 'permission denied');
reset role;
select public.queue_email(:'PU', 'promoted', 'A spot opened: Push pool',
  'Claim it within 2 hours.' || E'\n' || 'More text', :'PU_P');
select public.queue_email(:'PU_N', 'promoted', 'A spot opened: Push pool', 'Claim it within 2 hours.', :'PU_P');
select public.queue_email(:'PU', 'not_an_alert_kind', 'Something else', 'Body', null);
select public.queue_email(:'PU', 'owed', 'You owe $15.00 for Push pool',
  'Hi Pia,' || E'\n\n' || 'A coach added you to Push pool. You owe $15.00.', :'PU_P');
select pg_temp.chk('033: an alert skips the email''s greeting and shows what happened',
  (select body = 'A coach added you to Push pool. You owe $15.00.' from public.push_outbox where user_id = :'PU'
    and kind = 'owed'));
delete from public.push_outbox where kind = 'owed';
select pg_temp.chk('033: an emailed alert (a spot opened) also queues a phone alert, only for people who turned them'
    ' on',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'promoted'
    and title = 'A spot opened: Push pool'
     and body = 'Claim it within 2 hours.' and url = '/#practices')
  and not exists (select 1 from public.push_outbox where user_id = :'PU_N')
  and not exists (select 1 from public.push_outbox where kind = 'not_an_alert_kind'));
update public.practices set starts_at = starts_at + interval '1 hour',
  ends_at = ends_at + interval '1 hour' where id = :'PU_P';
select pg_temp.chk('033: moving a practice alerts the people signed up',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'practice_changed'
    and title like 'Changed: Push pool%'));
update public.practices set note = 'Bring a cap' where id = :'PU_P';
select pg_temp.chk('...a change to just the note does not',
  (select count(*) = 1 from public.push_outbox where kind = 'practice_changed'));
select public.cancel_practice_db(:'PU_P', :'D');
select pg_temp.chk('033: cancelling a practice alerts the people who were signed up',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'practice_cancelled'
    and title like 'Cancelled: Push pool%'));
select public.push_batch(10) as pu_batch \gset
select pg_temp.chk('033: the sender gets each alert with the devices to send it to',
  jsonb_array_length(:'pu_batch'::jsonb) = 3
  and (select bool_and(jsonb_array_length(b -> 'subscriptions') = 1
    and b -> 'subscriptions' -> 0 ->> 'endpoint' = 'https://fcm.googleapis.com/fcm/send/pia-1')
       from jsonb_array_elements(:'pu_batch'::jsonb) b));
select public.push_done((:'pu_batch'::jsonb -> 0 ->> 'id')::bigint, true, null,
  array['https://fcm.googleapis.com/fcm/send/pia-1']);
select pg_temp.chk('033: a sent alert is marked sent, and a device the push service says is gone is forgotten',
  (select sent_at is not null from public.push_outbox where id = (:'pu_batch'::jsonb -> 0 ->> 'id')::bigint)
  and not exists (select 1 from public.push_subscriptions where endpoint =
    'https://fcm.googleapis.com/fcm/send/pia-1'));
select pg_temp.chk('...and alerts for someone with no devices left are dropped, not retried',
  jsonb_array_length(public.push_batch(10)) = 0);
select pg_temp.chk('...(marked as having no device)',
  (select count(*) = 2 from public.push_outbox where user_id = :'PU' and sent_at is null
    and last_error = 'No device to send to.' and attempts >= 5));
select pg_temp.chk('033: a request to send goes out only when something is waiting',
  public.request_push_send() is null);
select pg_temp.as_user(:'PU');
select public.save_push_subscription('https://web.push.apple.com/pia-2', 'k', 'a');
select public.remove_push_subscription('https://web.push.apple.com/pia-2');
select pg_temp.chk('033: turning alerts off forgets the device',
  not exists (select 1 from public.push_subscriptions where user_id = :'PU'));
select pg_temp.fails('033: players cannot take the send queue', 'select public.push_batch(10)', 'permission denied');
select pg_temp.as_user(null);

-- ---- 027/030/033 and closing an account: what this round added is forgotten too -------------------------------
\set CL 20330000-0000-0000-0000-0000000000c1
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (:'CL', 'cleo.close@x.com', '{"full_name":"Cleo Close"}');
update public.profiles set allergies = 'Peanuts' where id = :'CL';
insert into public.staff_notes (user_id, note) values (:'CL', 'Prefers the deep end');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'CL',
  'https://fcm.googleapis.com/fcm/send/cleo', 'k', 'a');
insert into public.push_outbox (user_id, kind, title) values (:'CL', 'promoted', 'A spot opened');
insert into public.membership_pauses (user_id, starts_on, ends_on, note) values (:'CL', current_date - 30,
  current_date - 20, 'Broken wrist');
select public.close_account(:'CL');
select pg_temp.chk('closing an account clears allergies and the staff note (027)',
  (select allergies is null from public.profiles where id = :'CL')
    and not exists (select 1 from public.staff_notes where user_id = :'CL'));
select pg_temp.chk('...the reasons given for pauses, which can be about health (030)',
  (select bool_and(note is null) from public.membership_pauses where user_id = :'CL'));
select pg_temp.chk('...and its phone alert devices and waiting alerts (033)',
  not exists (select 1 from public.push_subscriptions where user_id = :'CL')
    and not exists (select 1 from public.push_outbox where user_id = :'CL'));

-- ---- 034: previewed practice scheduling ----------------------------------
\set SC_POOL 03400000-0000-0000-0000-000000000001
\set SC_NEW_POOL 03400000-0000-0000-0000-000000000002
\set SC_ADMIN d0000000-0000-0000-0000-00000000000d
insert into public.venues (id, name, address) values
  (:'SC_POOL', 'Schedule Test Pool', '1 Test Ave'), (:'SC_NEW_POOL', 'Second Schedule Pool', '2 Test Ave');
select
  'select public.coach_add_practices(''03400000-0000-0000-0000-000000000001'', ''18:45'', ''20:30'', 3, '
  '2, ''2099-03-03'', ''2099-03-17'', array[2], null)' as "SC_REPEAT" \gset
select
  'select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', '
  '''18:45'', ''03400000-0000-0000-0000-000000000002'', ''19:00'', ''20:30'', 2, null)' as "SC_EDIT" \gset
select pg_temp.as_user(:'A1');
select pg_temp.fails('034: players cannot preview recurring practices', :'SC_REPEAT', 'Admins only');
select pg_temp.fails('034: players cannot preview a bulk edit', :'SC_EDIT', 'Admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('034: attendance-only coaches cannot edit the schedule', :'SC_EDIT', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('034: practice scheduling requires two-step sign-in', :'SC_REPEAT', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN');

set role authenticated;
select public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, '2099-03-03', '2099-03-17', array[2],
  null) as weekly \gset
select pg_temp.chk('034: weekly preview includes the permit end date and writes nothing',
  jsonb_array_length(:'weekly'::jsonb -> 'rows') = 3
  and (:'weekly'::jsonb #>> '{rows,2,day}') = '2099-03-17'
  and not exists (select 1 from public.practices where title = 'Schedule Test Pool'));
select pg_temp.chk('034: Tuesday practices stay at 6:45 Pacific across daylight saving',
  (:'weekly'::jsonb #>> '{rows,0,starts_at}')::timestamptz = '2099-03-03 18:45-08'
  and (:'weekly'::jsonb #>> '{rows,1,starts_at}')::timestamptz = '2099-03-10 18:45-07');
select pg_temp.chk('034: applying the weekly preview creates three practices',
  (public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, '2099-03-03', '2099-03-17', array[2], null,
    :'weekly'::jsonb ->> 'token') ->> 'count')::int = 3);
select pg_temp.fails('034: retrying the original preview cannot duplicate the weekly practices',
  format('select public.coach_add_practices(%L, ''18:45'', ''20:30'', 3, 2, ''2099-03-03'', ''2099-03-17'', array[2],'
      ' null, %L)',
    :'SC_POOL', :'weekly'::jsonb ->> 'token'), 'Preview the dates again');

select public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, null, null, null,
  array[date '2099-03-07', date '2099-03-09', date '2099-03-03', date '2099-03-09']) as picked \gset
select pg_temp.chk('034: picked dates include Saturdays and other weekdays, and skip existing dates',
  jsonb_array_length(:'picked'::jsonb -> 'rows') = 3
  and (:'picked'::jsonb #>> '{rows,0,existing}')::boolean
  and (:'picked'::jsonb #>> '{rows,1,day}') = '2099-03-07'
  and (:'picked'::jsonb #>> '{rows,2,day}') = '2099-03-09');
select pg_temp.chk('034: saving picked dates adds two practices with the normal signup rules',
  (public.coach_add_practices(:'SC_POOL', '18:45', '20:30', 3, 2, null, null, null,
    array[date '2099-03-07', date '2099-03-09', date '2099-03-03', date '2099-03-09'],
    :'picked'::jsonb ->> 'token') ->> 'count')::int = 2);
select pg_temp.chk('034: created practices use settings for price and opening',
  (select count(*) = 5 and bool_and(pr.fee_cents = st.drop_in_cents
       and pr.opens_at = pr.starts_at - make_interval(hours => st.opens_hours))
   from public.practices pr cross join public.settings st where pr.title = 'Schedule Test Pool'));
select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 2, null) as edit_before \gset
reset role;

select id as sc_booked, opens_at as sc_old_opens from public.practices where title = 'Schedule Test Pool'
  and starts_at = '2099-03-10 18:45-07' \gset
insert into public.signups (id, practice_id, user_id, status, role, stripe_payment_intent, amount_cents, paid_via,
  hold_expires_at) values
  ('03400000-0000-0000-0000-000000000011', :'sc_booked', :'A1', 'confirmed', 'field', 'pi_scheduling_test', 1500,
    'stripe', null),
  ('03400000-0000-0000-0000-000000000012', :'sc_booked', 'b0000000-0000-0000-0000-00000000000b', 'pending', 'field',
    null, 1500, null, now() + interval '1 hour'),
  ('03400000-0000-0000-0000-000000000013', :'sc_booked', 'c0000000-0000-0000-0000-00000000000c', 'waitlist', 'goalie',
    null, 0, null, null);
insert into public.practices (title, starts_at, ends_at, field_cap, cancelled)
values ('Schedule Test Pool', '2099-03-24 18:45-07', '2099-03-24 20:30-07', 3, true);
insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents)
values ('event', 'Schedule Test Event', 'Schedule Test Pool', '2099-03-24 18:45-07', '2099-03-24 20:30-07', 3000);

select pg_temp.fails('034: bookings made after preview require a fresh preview before any edits are saved',
  format('select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', ''18:45'', %L,'
      ' ''19:00'', ''20:30'', 2, null, %L)',
    :'SC_NEW_POOL', :'edit_before'::jsonb ->> 'token'), 'Preview the changes again');
set role authenticated;
select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 1, null) as overbook \gset
select pg_temp.chk('034: lowering a cap under confirmed and held spots is identified in preview',
  not (:'overbook'::jsonb ->> 'ready')::boolean
    and (:'overbook'::jsonb #>> '{rows,0,problem}') like '%booked or held%');
select pg_temp.fails('034: a capacity conflict blocks the entire batch',
  format('select public.coach_edit_practices(''2099-03-08'', null, array[2], ''Schedule Test Pool'', ''18:45'', %L,'
      ' ''19:00'', ''20:30'', 1, null, %L)',
    :'SC_NEW_POOL', :'overbook'::jsonb ->> 'token'), 'Resolve the issues');

select public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL',
  '19:00', '20:30', 2, null) as edit_ready \gset
select pg_temp.chk('034: bulk preview shows only future, matching, active regular practices',
  (:'edit_ready'::jsonb ->> 'ready')::boolean and jsonb_array_length(:'edit_ready'::jsonb -> 'rows') = 2
  and (:'edit_ready'::jsonb #>> '{rows,0,field_taken}')::int = 2
  and (select starts_at = '2099-03-10 18:45-07' from public.practices where id = :'sc_booked'));
select pg_temp.chk('034: bulk save preserves the IDs and applies the confirmed preview as one batch',
  (public.coach_edit_practices('2099-03-08', null, array[2], 'Schedule Test Pool', '18:45', :'SC_NEW_POOL', '19:00',
    '20:30', 2, null,
    :'edit_ready'::jsonb ->> 'token') ->> 'count')::int = 2);
reset role;
select pg_temp.chk('034: new venue, start, end, opening time and cap match the approved change',
  (select title = 'Second Schedule Pool' and address = '2 Test Ave' and starts_at = '2099-03-10 19:00-07'
    and ends_at = '2099-03-10 20:30-07' and opens_at = :'sc_old_opens'::timestamptz + interval '15 minutes'
    and field_cap = 2 and goalie_cap = 2 from public.practices where id = :'sc_booked'));
select pg_temp.chk('034: paid, held and waitlisted bookings stay attached with their original status',
  (select count(*) = 3 and count(*) filter (where status = 'confirmed'
    and stripe_payment_intent = 'pi_scheduling_test') = 1
    and count(*) filter (where status = 'pending' and hold_expires_at > now()) = 1
    and count(*) filter (where status = 'waitlist') = 1 from public.signups where practice_id = :'sc_booked'));

-- ---- staff added by email before they sign up ------------------------------------
\set SI_NEW 0a500000-0000-0000-0000-000000000001
\set SI_COACH 0a500000-0000-0000-0000-000000000002
\set SI_HAS 0a500000-0000-0000-0000-000000000003
\set SI_UP 0a500000-0000-0000-0000-000000000004
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (:'SI_HAS', 'has.account@example.com',
  '{"full_name":"Hana Hasaccount"}');
set role authenticated;
select pg_temp.as_user(:'A1');
select pg_temp.fails('staff by email: players cannot add staff',
  'select public.coach_invite_staff(''new.admin@example.com'', ''admin'')', 'Admins only');
select pg_temp.fails('...or see who is waiting', 'select count(*) from public.coach_staff_invites()', 'Admins only');
select pg_temp.fails('...or read the list directly', 'select count(*) from public.staff_invites', 'permission denied');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('...attendance-only coaches cannot add staff either',
  'select public.coach_invite_staff(''new.admin@example.com'', ''coach'')', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('...and admins need two-step sign-in',
  'select public.coach_invite_staff(''new.admin@example.com'', ''admin'')', 'Admins only');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('...the level is admin or coach',
  'select public.coach_invite_staff(''someone@example.com'', ''player'')', 'Choose admin or coach');
select pg_temp.fails('...and it needs an email address',
  'select public.coach_invite_staff(''not an email'', ''coach'')', 'Enter an email address');
select public.coach_invite_staff('  New.Admin@Example.com ', 'admin') as si_a,
  public.coach_invite_staff('new.coach@example.com', 'admin') as si_b \gset
select public.coach_invite_staff('new.coach@example.com', 'coach') as si_c,
  public.coach_invite_staff('Has.Account@example.com', 'coach') as si_d \gset
select pg_temp.chk('staff by email: an email nobody has signed up with waits, kept in lower case; adding it again'
    ' changes the level',
  :'si_a' = 'waiting' and :'si_b' = 'waiting' and :'si_c' = 'waiting'
  and (select count(*) = 2 from public.coach_staff_invites() where email in ('new.admin@example.com',
    'new.coach@example.com'))
  and (select role = 'coach' from public.coach_staff_invites() where email = 'new.coach@example.com'));
select pg_temp.chk('...an existing confirmed account gets the level straight away',
  :'si_d' = 'applied'
    and not exists (select 1 from public.coach_staff_invites() where email = 'has.account@example.com'));
select pg_temp.fails('...and adding them again at the same level or lower says to use the Members tab',
  'select public.coach_invite_staff(''has.account@example.com'', ''coach'')', 'already have this access');
select public.coach_invite_staff('cancel.me@example.com', 'admin');
select public.coach_cancel_staff_invite('Cancel.Me@example.com');
select pg_temp.chk('...an admin can cancel one that is waiting',
  not exists (select 1 from public.coach_staff_invites() where email = 'cancel.me@example.com'));
reset role;
select pg_temp.chk('...and adding or cancelling is in the activity log',
  exists (select 1 from public.activity_log where actor = :'SC_ADMIN'
    and summary = 'Added new.admin@example.com as an admin once they sign up')
  and exists (select 1 from public.activity_log where actor = :'SC_ADMIN'
    and summary = 'Cancelled staff access waiting for cancel.me@example.com')
  and (select role = 'coach' from public.profiles where id = :'SI_HAS'));

-- Sign-up and confirmation run with nobody signed in, as Supabase Auth runs them.
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
  (:'SI_NEW', 'new.admin@example.com', '{"full_name":"Nia Newadmin"}', null),
  (:'SI_COACH', 'New.Coach@Example.com', '{"full_name":"Cole Newcoach"}', null);
select pg_temp.chk('staff by email: signing up with that email gives nothing until the email is confirmed',
  (select count(*) = 2 from public.profiles where id in (:'SI_NEW', :'SI_COACH') and role = 'player')
  and (select count(*) = 2 from public.staff_invites where email in ('new.admin@example.com',
    'new.coach@example.com')));
update auth.users set email_confirmed_at = now() where id in (:'SI_NEW', :'SI_COACH');
select pg_temp.chk('...confirming it gives the level, whatever the capitals, and uses the entry up',
  (select role = 'admin' from public.profiles where id = :'SI_NEW')
    and (select role = 'coach' from public.profiles where id = :'SI_COACH')
  and not exists (select 1 from public.staff_invites where email in ('new.admin@example.com',
    'new.coach@example.com')));
select pg_temp.chk('...and the activity log names the admin who added the email as the one who gave the access',
  exists (select 1 from public.activity_log where action = 'role' and subject_user = :'SI_NEW' and actor = :'SC_ADMIN'
    and summary like 'Made % an admin')
  and exists (select 1 from public.activity_log where action = 'role' and subject_user = :'SI_COACH'
    and actor = :'SC_ADMIN' and summary like 'Made % a coach%'));
insert into public.staff_invites (email, role, invited_by) values ('already.up@example.com', 'coach', :'SC_ADMIN');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values (:'SI_UP', 'already.up@example.com',
  '{"full_name":"Uma Up"}', null);
update public.profiles set role = 'admin' where id = :'SI_UP';
update auth.users set email_confirmed_at = now() where id = :'SI_UP';
select pg_temp.chk('...a waiting coach level never lowers someone who is already an admin',
  (select role = 'admin' from public.profiles where id = :'SI_UP')
    and not exists (select 1 from public.staff_invites where email = 'already.up@example.com'));
select pg_temp.as_user(:'SC_ADMIN');

-- ---- refunds owed (20261219011538_refunds_owed.sql; sending them is tested in tests/functions/refunds_test.ts) ----
reset role;
\set RF_P 0f500000-0000-0000-0000-000000000001
\set RF_S 0f500000-0000-0000-0000-000000000002
-- start with none owed
update public.signups set refunded_at = now() where status = 'cancelled' and refunded_at is null;
-- Stand-ins for Supabase Vault and pg_net: what the hourly job would send.
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('project_url', 'https://project.test/'), ('money_check_token',
  'cron-token');
create schema net;
create table net.sent (url text, headers jsonb);
create function net.http_post(url text, headers jsonb, body jsonb,
  timeout_milliseconds int) returns bigint language sql as $$
  insert into net.sent values (url, headers); select 1::bigint $$;

insert into public.practices (id, title, starts_at, ends_at) values (:'RF_P', 'Refund Pool',
  now() + interval '20 days', now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'RF_S', :'RF_P', :'A1', 'field', 'confirmed', 'stripe', 1500, 'pi_refund_owed');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'A1', :'RF_S', 'drop_in', 'Practice', 1500, 'pi_refund_owed');
select pg_temp.chk('refunds owed: the hourly job has nothing to do while none are owed',
  public.request_refund_send() is null);
select public.cancel_practice_db(:'RF_P', :'SC_ADMIN');
select public.record_refund_refused(:'RF_S', 0), public.record_refund_refused(:'RF_S', 0);
select pg_temp.chk('refunds owed: one refused attempt is counted once, even if two callers report it',
  (select failed and tries = 1 from public.refunds_due(:'RF_S')));
update public.signups set refund_status = null, refund_tries = 0 where id = :'RF_S';

select pg_temp.as_user(:'A1');
select pg_temp.fails('refunds owed: players cannot read the list', 'select * from public.coach_refunds_due()',
  'Admins only');
select pg_temp.fails('...or the one the retry uses', 'select * from public.refunds_due()', 'permission denied');
select pg_temp.fails('...or mark one as refused', format('select public.record_refund_refused(%L, 0)', :'RF_S'),
  'permission denied');
select pg_temp.fails('...or start the hourly job', 'select public.request_refund_send()', 'permission denied');
select pg_temp.as_user(:'SC_ADMIN');
set role authenticated;
select pg_temp.chk('refunds owed: an admin sees who is owed what, and for which practice',
  (select count(*) = 1 and bool_and(signup_id = :'RF_S' and amount_cents = 1500 and not failed
    and payment_intent = 'pi_refund_owed'
     and title = 'Refund Pool' and player <> '') from public.coach_refunds_due()));
select pg_temp.chk('...and a refund still on its way is not a problem yet',
  not public.coach_problems() @> '[{"kind": "refund_failed"}]');
reset role;
select pg_temp.chk('...nor retried while the cancellation may still be sending it',
  public.request_refund_send() is null);
update public.signups set cancelled_at = now() - interval '10 minutes' where id = :'RF_S';
select pg_temp.chk('refunds owed: after that the hourly job asks for them to be sent',
  public.request_refund_send() = 1);
select pg_temp.chk('...by calling send-refunds once, with the cron token',
  (select count(*) = 1 and bool_and(url = 'https://project.test/functions/v1/send-refunds'
    and headers ->> 'x-cron-token' = 'cron-token') from net.sent));
update public.signups set cancelled_at = now() - interval '3 hours' where id = :'RF_S';
set role authenticated;
select pg_temp.chk('refunds owed: one the retry has not fixed after 2 hours is on the problems list',
  public.coach_problems() @> '[{"kind": "refund_failed", "count": 1}]');
reset role;
select public.record_refund(:'RF_S', 're_refund_owed', 1500, true);
set role authenticated;
select pg_temp.chk('...and once it is recorded it leaves both lists',
  not exists (select 1 from public.coach_refunds_due())
    and not public.coach_problems() @> '[{"kind": "refund_failed"}]');
reset role;

-- ---- one recurring Checkout per player (20261219021304_recurring_checkout_and_pack_refunds.sql) ----------------
reset role;
\set RC 0f600000-0000-0000-0000-000000000001
\set RC_PLAN 0f600000-0000-0000-0000-000000000002
\set RC_OTHER 0f600000-0000-0000-0000-000000000003
insert into auth.users (id, email, raw_user_meta_data)
values (:'RC', 'recurring@example.com', '{"full_name":"Recurring Checkout"}');
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month, billing)
values (:'RC_PLAN', 'Monthly RC', 6000, 'month', 1, 8, 'subscription'),
       (:'RC_OTHER', 'Quarterly RC', 16500, 'month', 3, 8, 'subscription');
select pg_temp.fails('recurring checkout: players cannot reserve one themselves',
  format('select public.reserve_recurring_checkout(%L, %L, null, %L)', :'RC', :'RC_PLAN', '{}'), 'permission denied');
select public.membership_purchase_terms(:'RC', :'RC_PLAN') as rc_terms \gset
select public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms', '{"customer":"cus_rc"}') as rc_first \gset
select pg_temp.chk('recurring checkout: the same choice again gets the first reservation and its frozen Stripe request',
  public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms', '{"customer":"cus_changed"}') = :'rc_first'::jsonb
  and (:'rc_first'::jsonb ->> 'current')::boolean);
select pg_temp.chk('...another plan gets it marked as out of date, so its Checkout is closed first',
  public.reserve_recurring_checkout(:'RC', :'RC_OTHER', :'rc_terms', '{"customer":"cus_changed"}')
    = jsonb_set(:'rc_first'::jsonb, '{current}', 'false'));
select pg_temp.chk('...and so does a changed price or discount',
  public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms'::jsonb || '{"amount_cents": 4500}',
    '{"customer":"cus_changed"}')
    = jsonb_set(:'rc_first'::jsonb, '{current}', 'false'));
select public.save_recurring_checkout(:'RC', (:'rc_first'::jsonb ->> 'id')::uuid, 'cs_rc');
select public.finish_recurring_checkout(:'RC', gen_random_uuid());
select pg_temp.chk('...and a webhook for another checkout cannot release the active reservation',
  (select stripe_session_id = 'cs_rc' from public.recurring_checkouts where user_id = :'RC'));
select public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'active', now() + interval '30 days', false);
select public.finish_recurring_checkout(:'RC', (:'rc_first'::jsonb ->> 'id')::uuid);
select pg_temp.chk('recurring checkout: once its subscription is saved, a fresh checkout is blocked',
  (public.reserve_recurring_checkout(:'RC', :'RC_PLAN', :'rc_terms',
    '{"customer":"cus_rc"}') ->> 'problem') like '%renews by itself%');
select pg_temp.chk('recurring checkout: a second active subscription cannot replace the current renewing subscription',
  (public.apply_subscription(:'RC', null, :'RC_OTHER', 'sub_rc_second', 'active', now() + interval '90 days', false)
    ->> 'reason') = 'other_recurring_subscription' and
  (select stripe_subscription_id = 'sub_rc_first' from public.memberships where user_id = :'RC'));
select public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'active', now() + interval '30 days', true);
select pg_temp.chk('recurring checkout: a scheduled switch from a subscription that is set to end can still go through',
  (public.apply_subscription(:'RC', null, :'RC_OTHER', 'sub_rc_replacement', 'trialing', now() + interval '30 days',
    false)
    ->> 'ok')::boolean);

select pg_temp.chk('...and the subscription it replaced can no longer change the membership',
  (public.apply_subscription(:'RC', null, :'RC_PLAN', 'sub_rc_first', 'canceled', now(),
    false) ->> 'reason') = 'superseded'
  and (select stripe_subscription_id = 'sub_rc_replacement' from public.memberships where user_id = :'RC'));
select pg_temp.chk('recurring checkout: only the server functions can touch a reservation',
  bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f,
    'execute')
           and has_function_privilege('service_role', f, 'execute')))
  from unnest(array['public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid)',
    'public.save_recurring_checkout(uuid, uuid, text)',
                    'public.finish_recurring_checkout(uuid, uuid)']) f;
select pg_temp.as_user(:'RC');
select pg_temp.fails('...or read one', 'select * from public.recurring_checkouts', 'permission denied');
select pg_temp.as_user(null);
insert into public.recurring_checkouts (user_id, plan_id, terms, params) values (:'RC', :'RC_PLAN', '{}',
  '{"customer":"cus_rc"}');
select public.close_account(:'RC');
select pg_temp.chk('recurring checkout: closing the account forgets the saved request, which names the Stripe customer',
  not exists (select 1 from public.recurring_checkouts where user_id = :'RC'));

-- ---- pack refunds keep their quote until Stripe is done (same migration) --------------------------------------
\set RB 0f600000-0000-0000-0000-000000000004
insert into auth.users (id, email, raw_user_meta_data)
values (:'RB', 'packrefund@example.com', '{"full_name":"Pack Refund"}');
insert into public.agreement_acceptances (user_id, agreement_id)
select :'RB', id from public.current_agreements on conflict do nothing;
update public.settings set pack_on_sale = true, pack_price_cents = 6500, pack_sessions = 4,
  pack_bootcamp = 'Refund test';
insert into public.account_credit (user_id, cents, reason, note) values (:'RB', 1500, 'added', 'test');
insert into public.practices (kind, name, title, starts_at, ends_at, opens_at, fee_cents)
values ('bootcamp', 'First refund bootcamp', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours',
  now(), 3000)
returning id as rb_first \gset
insert into public.practices (kind, name, title, starts_at, ends_at, opens_at, fee_cents)
values ('bootcamp', 'Second refund bootcamp', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours',
  now(), 3000)
returning id as rb_second \gset
select public.start_pack_purchase(:'RB') ->> 'id' as rb_pack \gset
select public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb', 'cs_pack_rb', 5000, null);
select credit_id as rb_credit from public.pack_purchases where id = :'rb_pack' \gset
select pg_temp.as_user(:'RB');
set role authenticated;
select id as rb_booking, paid_via as rb_via from public.claim_spot(:'rb_first', 'field') \gset
reset role;
select pg_temp.chk('pack refund: the first booking used a session from the pack', :'rb_via' = 'credit');
select public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') as rb_plan \gset
select pg_temp.chk('pack refund: the plan reserves the unused sessions and both parts of the payment',
  :'rb_plan'::jsonb ->> 'unused' = '3' and :'rb_plan'::jsonb ->> 'card_cents' = '3750'
  and :'rb_plan'::jsonb ->> 'credit_cents' = '1125');
select pg_temp.fails('pack refund: a booking that selected credit before the refund cannot spend it afterward',
  format('insert into public.signups(practice_id, user_id, role, status, paid_via, credit_id)
          values (%L, %L, ''field'', ''confirmed'', ''credit'', %L)', :'rb_second', :'RB', :'rb_credit'),
  'bootcamp credits are no longer available', 'postgres');
set role authenticated;
select paid_via is null as rb_second_unpaid, status as rb_second_status from public.claim_spot(:'rb_second',
  'field') \gset
reset role;
select pg_temp.chk('...and normal bookings cannot spend the credits reserved for a refund',
  :'rb_second_unpaid'::boolean and :'rb_second_status' = 'pending');
select public.cancel_signup_db(:'rb_booking', :'RB');
select public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') as rb_retry \gset
select pg_temp.chk('pack refund: a cancellation does not change the refund quote or idempotency key',
  :'rb_retry'::jsonb ->> 'unused' = '3' and :'rb_retry'::jsonb ->> 'card_cents' = '3750'
  and :'rb_retry'::jsonb ->> 'credit_cents' = '1125'
  and :'rb_retry'::jsonb ->> 'idempotency_key' = :'rb_plan'::jsonb ->> 'idempotency_key');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('pack refund: while the card refund is open it cannot be switched to account credit',
  format('select public.coach_refund_pack_as_credit(%L)', :'rb_pack'), 'already in progress');
select pg_temp.fails('...and a pack''s sessions are never just taken back, without the money',
  format('select public.coach_revoke_credits(%L)', :'rb_credit'), 'Use the pack refund');
select pg_temp.chk('...and the admin sees it is under way, with the reserved amounts',
  (select (q ->> 'pending')::boolean and q ->> 'card_cents' = '3750' and q ->> 'credit_cents' = '1125'
    and q ->> 'unused' = '3'
   from public.coach_pack_refund_quote(:'rb_credit', null) q));
select pg_temp.as_user(null);
select pg_temp.fails('pack refund: a card refund of another amount is not recorded as this one',
  format('select public.record_pack_refund(%L, %L, ''re_pack_rb'', 3000)', :'rb_pack', :'SC_ADMIN'), 'does not match',
    'postgres');

-- Stripe's notice records the refund while it is still pending; then Stripe says it failed.
select public.record_refund_for_intent('pi_pack_rb', 're_pack_failed', 3750);
select public.release_failed_pack_refund(:'rb_pack', 'pack-refund-' || :'rb_pack' || '-1', 're_pack_failed');
select pg_temp.chk('pack refund: a late reply about an earlier refund releases nothing',
  (select refund_plan_sessions = 3 from public.pack_purchases where id = :'rb_pack')
  and exists (select 1 from public.payments where stripe_id = 're_pack_failed'));
begin;
select public.release_failed_pack_refund(:'rb_pack', (:'rb_plan'::jsonb ->> 'idempotency_key'), 're_pack_failed');
select pg_temp.chk('pack refund: when Stripe says the refund failed, the sessions can be booked again',
  public.credit_for(:'RB', 'bootcamp', now() + interval '3 days') = :'rb_credit');
select pg_temp.chk('...the ledger no longer says that money went back, so a new refund offers the full share',
  not exists (select 1 from public.payments where stripe_id = 're_pack_failed')
  and (select q ->> 'unused' = '4' and q ->> 'card_cents' = '5000' and q ->> 'credit_cents' = '1500'
    and not (q ->> 'pending')::boolean
       from public.pack_refund_quote(:'rb_pack') q));
select pg_temp.chk('...and it is a new request to Stripe',
  public.pack_refund_plan(:'rb_pack', :'SC_ADMIN') ->> 'idempotency_key' <> :'rb_plan'::jsonb ->> 'idempotency_key');
create temp table rb_keys (key text);
do $$
declare pack uuid := (select id from public.pack_purchases where payment_intent = 'pi_pack_rb');
  admin uuid := (select id from public.profiles where role = 'admin' limit 1); k text;
begin
  for i in 1..50 loop
    k := public.pack_refund_plan(pack, admin) ->> 'idempotency_key';
    perform public.release_failed_pack_refund(pack, k);
    insert into rb_keys values (k);
  end loop;
end $$;
select pg_temp.chk('...every time, however quickly the admin tries again',
  (select count(distinct key) = 50 from rb_keys));
rollback;
delete from public.payments where stripe_id = 're_pack_failed';
begin;
update public.pack_purchases set refund_plan_sessions = null, refund_plan_credit_cents = null where id = :'rb_pack';
select pg_temp.fails('pack refund: one planned before this migration is matched with Stripe by hand, not refunded'
    ' again',
  format('select public.pack_refund_plan(%L, %L)', :'rb_pack', :'SC_ADMIN'), 'older card refund is unresolved',
    'postgres');
rollback;
select pg_temp.chk('pack refund: only the server functions can release one',
  not has_function_privilege('authenticated', 'public.release_failed_pack_refund(uuid, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.release_failed_pack_refund(uuid, text, text)', 'execute'));

select public.record_pack_refund(:'rb_pack', :'SC_ADMIN', 're_pack_rb', 3750) as rb_refunded \gset
select pg_temp.chk('pack refund: finishing removes exactly the reserved sessions and leaves the separately cancelled'
    ' session',
  :'rb_refunded'::jsonb ->> 'sessions' = '3' and public.credits_left(:'rb_credit') = 1);
select public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb', 'cs_pack_rb', 5000, null) as rb_replay \gset
select pg_temp.chk('pack refund: replaying the original payment after refund cannot restore the pack or grant sessions',
  :'rb_replay'::jsonb ->> 'already' = 'true'
  and (select status = 'refunded' and credit_id = :'rb_credit' from public.pack_purchases where id = :'rb_pack')
  and (select count(*) = 1 from public.credits where user_id = :'RB' and source = 'pack')
  and public.credits_left(:'rb_credit') = 1);
select pg_temp.chk('...and a different payment for a refunded pack is refused',
  public.complete_pack_purchase(:'rb_pack', 'pi_pack_rb_duplicate', 'cs_pack_rb_duplicate', 5000,
    null) ->> 'ok' = 'false');

-- ---- refunds that Stripe accepts and that fail later (20261219024344_late_refund_failures.sql) -----------------
reset role;
select pg_temp.as_user(null);
\set LF 0f700000-0000-0000-0000-000000000001
\set LF_P 0f700000-0000-0000-0000-000000000002
\set LF_S 0f700000-0000-0000-0000-000000000003
\set LF_S2 0f700000-0000-0000-0000-000000000004
insert into auth.users (id, email, raw_user_meta_data) values (:'LF', 'laterefund@example.com',
  '{"full_name":"Lou Late"}');
-- start with none owed
update public.signups set refunded_at = now() where status = 'cancelled' and refunded_at is null;
insert into public.practices (id, title, starts_at, ends_at) values (:'LF_P', 'Late Pool', now() + interval '20 days',
  now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'LF_S', :'LF_P', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'LF_S', 'drop_in', 'Practice at Late Pool', 1500, 'pi_late');
select id as lf_pay from public.payments where stripe_id = 'pi_late' \gset
-- What the problems list says to an admin about one refund.
select set_config('test.admin', :'SC_ADMIN', false);
create function pg_temp.late_problem(p_refund text) returns jsonb language plpgsql as $$
declare p jsonb;
begin
  perform pg_temp.as_user(current_setting('test.admin'));
  select x into p from jsonb_array_elements(public.coach_problems()) x where x ->> 'stripe_id' = p_refund;
  perform pg_temp.as_user(null);
  return p;
end $$;

-- Lou cancels late, is owed half, and Stripe takes the refund.
update public.signups set status = 'cancelled', cancelled_at = now() - interval '3 hours',
  refund_pct = 50 where id = :'LF_S';
select public.record_refund(:'LF_S', 're_late', 750, true);
update public.payments set created_at = now() - interval '40 days' where stripe_id = 're_late';
select pg_temp.chk('late refund failure: until Stripe says so, the app counts the refund as back with the player',
  (select refunded_at is not null from public.signups where id = :'LF_S') and public.refunded_so_far('pi_late') = 750);
select pg_temp.as_user(:'LF');
select pg_temp.fails('late refund failure: players cannot report one',
  $q$select public.record_refund_failed('re_late', 'pi_late', 750, 'declined', '{}')$q$, 'permission denied');
select pg_temp.fails('...or read the list', 'select * from public.refund_failures', 'permission denied');
select pg_temp.as_user(null);

select count(*) as lf_rows from public.payments \gset
select pg_temp.chk('late refund failure: one for a payment the app never took (TeamUp shares the Stripe account)'
    ' changes nothing',
  public.record_refund_failed('re_teamup', 'pi_teamup', 4500, 'declined', '{}') = '{"known": false}'
  and (select count(*) = :lf_rows from public.payments) and not exists (select 1 from public.refund_failures)
  and pg_temp.late_problem('re_teamup') is null);

select public.record_refund_failed('re_late', 'pi_late', 750, 'expired_or_canceled_card', '{}') as lf_first \gset
select pg_temp.chk('late refund failure: the payment is no longer counted as refunded, so it can be refunded again',
  :'lf_first'::jsonb = '{"known": true, "already": false}' and public.refunded_so_far('pi_late') = 0
  and (select status = 'paid' and refunded_cents = 0 from public.payment_list where stripe_id = 'pi_late'));
select pg_temp.chk('...by a line dated when it failed, as in Stripe''s balance, so the month that was refunded keeps'
    ' its total',
  (select array_agg(amount_cents order by created_at) = '{-750,750}' and max(created_at) > now() - interval '1 minute'
     and min(created_at) < now() - interval '39 days' from public.payments where refund_for = 'pi_late')
  and exists (select 1 from public.payments where refund_for = 'pi_late' and amount_cents = 750 and kind = 'refund'
              and description = 'Refund failed: Practice at Late Pool' and user_id = :'LF' and signup_id = :'LF_S'));
select pg_temp.chk('...and the signup no longer says it was refunded',
  (select refunded_at is null and refund_id is null
    and refund_status = 'failed' from public.signups where id = :'LF_S'));
select pg_temp.chk('late refund failure: Stripe repeating the event changes nothing',
  public.record_refund_failed('re_late', 'pi_late', 750, 'expired_or_canceled_card',
    '{}') = '{"known": true, "already": true}'
  and public.refunded_so_far('pi_late') = 0 and (select count(*) = 2 from public.payments where refund_for = 'pi_late')
  and (select count(*) = 1 from public.activity_log where action = 'refund_failed' and subject_user = :'LF'));
select public.record_refund(:'LF_S', 're_late', 750, true);
select public.record_refund_for_intent('pi_late', 're_late', 750);
select pg_temp.chk('...and a late reply or notice about that refund cannot count it again',
  public.refunded_so_far('pi_late') = 0
  and (select count(*) = 2 from public.payments where refund_for = 'pi_late')
  and (select refunded_at is null and refund_id is null
    and refund_status = 'failed' from public.signups where id = :'LF_S'));
select pg_temp.fails('...nor be reported to an admin as a refund that worked',
  format('select public.record_payment_refund(%L, ''re_late'', 750)', :'lf_pay'), 'This refund failed', 'postgres');
select pg_temp.chk('late refund failure: it is not sent to the same card again, by the hourly job or Send refunds now',
  not exists (select 1 from public.refunds_due()) and public.request_refund_send() is null);
select pg_temp.late_problem('re_late') as lf_problem \gset
select pg_temp.chk('late refund failure: the problems list says who is owed what, why, and what to do',
  :'lf_problem'::jsonb ->> 'level' = 'bad' and :'lf_problem'::jsonb ->> 'kind' = 'refund_returned'
  and :'lf_problem'::jsonb ->> 'payment_intent' = 'pi_late'
  and :'lf_problem'::jsonb ->> 'message' =
    'Lou Late did not get a $7.50 refund for "Practice at Late Pool": the card has expired or was canceled. '
    || 'It is not sent again by itself. Refund it from Payments, as account credit or to the card again.');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...and not as one the app is still trying',
  not public.coach_problems() @> '[{"kind": "refund_failed"}]'
    and not exists (select 1 from public.coach_refunds_due()));
select public.coach_refund_as_credit(:'lf_pay', 500, '');
select pg_temp.chk('late refund failure: after part of it is given as credit, the rest is still listed',
  pg_temp.late_problem('re_late') ->> 'message' like 'Lou Late did not get a $2.50 refund%');
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_refund_as_credit(:'lf_pay', 250, '');
select pg_temp.chk('...and once it is all given back, it leaves the list and nothing more is due',
  pg_temp.late_problem('re_late') is null and not exists (select 1 from public.refunds_due()));

-- A coach's part refund fails, then the player cancels in time: the cancellation's own refund is still sent, once.
insert into public.practices (title, starts_at, ends_at) values ('Second Late Pool', now() + interval '21 days',
  now() + interval '21 days 2 hours') returning id as lf_p2 \gset
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents,
  stripe_payment_intent) values
  (:'LF_S2', :'lf_p2', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late2');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'LF_S2', 'drop_in', 'Practice at Second Late Pool', 1500, 'pi_late2');
select id as lf_pay2 from public.payments where stripe_id = 'pi_late2' \gset
select public.record_payment_refund(:'lf_pay2', 're_part', 500);
select public.record_refund_failed('re_part', 'pi_late2', 500, 'declined', '{}');
select pg_temp.chk('late refund failure: a failed part refund leaves the spot alone',
  (select status = 'confirmed' and refunded_at is null
    and refund_status is null from public.signups where id = :'LF_S2')
  and pg_temp.late_problem('re_part') ->> 'message' like '%did not get a $5 refund%: the bank declined it.%');
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), refund_pct = 100 where id = :'LF_S2';
select pg_temp.chk('...and if they then cancel in time, the whole price is due and is sent',
  (select amount_cents = 1500 from public.refunds_due(:'LF_S2')));
select public.record_refund(:'LF_S2', 're_full', 1500, true);
select pg_temp.chk('...which settles the failed part refund too', pg_temp.late_problem('re_part') is null);
select public.record_refund_failed('re_full', 'pi_late2', 1500, 'lost_or_stolen_card', '{}');
select pg_temp.chk('...but if that one fails, it is not sent again',
  not exists (select 1 from public.refunds_due(:'LF_S2')));
-- An admin tries the card again and that fails as well.
select public.record_payment_refund(:'lf_pay2', 're_again', 1500);
select pg_temp.chk('late refund failure: refunding the card again settles it', pg_temp.late_problem('re_full') is null
  and (select refunded_at is not null from public.signups where id = :'LF_S2'));
select public.record_refund_failed('re_again', 'pi_late2', 1500, 'lost_or_stolen_card', '{}');
select pg_temp.chk('...and if that fails too, the $15 is listed once, not once per attempt',
  pg_temp.late_problem('re_again') ->> 'message' like
    'Lou Late did not get a $15 refund%: the card was lost or stolen.%'
  and pg_temp.late_problem('re_full') is null and pg_temp.late_problem('re_part') is null);
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_review_money_problem('re_again', 'Paid them back in cash');
select pg_temp.chk('late refund failure: an admin who paid them back another way marks it as looked at, and it stays'
    ' off the list',
  pg_temp.late_problem('re_again') is null and pg_temp.late_problem('re_full') is null
    and not exists (select 1 from public.refunds_due(:'LF_S2')));

-- Stripe's event can come before the app recorded the refund (its reply was lost).
insert into public.practices (title, starts_at, ends_at) values ('Third Late Pool', now() + interval '22 days',
  now() + interval '22 days 2 hours') returning id as lf_p3 \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent) values
  (:'lf_p3', :'LF', 'field', 'confirmed', 'stripe', 1500, 'pi_late3') returning id as lf_s3 \gset
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LF', :'lf_s3', 'drop_in', 'Practice at Third Late Pool', 1500, 'pi_late3');
update public.signups set status = 'cancelled', cancelled_at = now() - interval '1 hour',
  refund_pct = 100 where id = :'lf_s3';
select public.record_refund_failed('re_unrecorded', 'pi_late3', 1500, 'charge_for_pending_refund_disputed', '{}');
select pg_temp.chk('late refund failure: one the app had not recorded yet is listed, and not sent again',
  public.refunded_so_far('pi_late3') = 0 and not exists (select 1 from public.refunds_due(:'lf_s3')));
select pg_temp.chk('...and when the player disputed the payment, the admin is told not to pay them twice',
  pg_temp.late_problem('re_unrecorded') ->> 'message' =
    'Lou Late did not get a $15 refund for "Practice at Third Late Pool": they disputed the payment with their bank. '
    || 'Settle the dispute in Stripe before refunding it, or they could get the money twice.');

-- Memberships: an invoice, whose refunds are matched by its payment intent.
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent) values
  (:'LF', 'membership', 'Monthly membership', 6000, 'in_late', 'pi_in_late') returning id as lf_mem \gset
select public.record_refund_for_intent('pi_in_late', 're_mem', 6000);
select pg_temp.fails('late refund failure: a refunded membership payment has nothing left to refund',
  format('select public.coach_refund_plan(%L, %L, 6000)', :'lf_mem', :'SC_ADMIN'), 'left to refund', 'postgres');
select public.record_refund_failed('re_mem', 'pi_in_late', 6000, 'canceled', '{}');
select pg_temp.chk('...until Stripe says the refund was canceled: then all of it can be refunded again',
  public.coach_refund_plan(:'lf_mem', :'SC_ADMIN', 6000) ->> 'payment_intent' = 'pi_in_late'
  and pg_temp.late_problem('re_mem') ->> 'message' like
    'Lou Late did not get a $60 refund for "Monthly membership": it was canceled in Stripe.%');

-- A pack already refunded: its sessions are gone, so only the card share is still owed.
select id as lf_rb_pay from public.payments where stripe_id = 'pi_pack_rb' \gset
select public.record_refund_failed('re_pack_rb', 'pi_pack_rb', 3750, 'unknown', '{}');
select pg_temp.chk('late refund failure: a refunded pack stays refunded, without the sessions, but no longer says the'
    ' card got its share',
  (select status = 'refunded' and refund_cents = 0 and refund_credit_cents = 1125
    and stripe_refund_id is null from public.pack_purchases where id = :'rb_pack')
  and public.credits_left(:'rb_credit') = 1 and public.refunded_so_far('pi_pack_rb') = 0);
select pg_temp.chk('...and is on the problems list', pg_temp.late_problem('re_pack_rb') ->> 'message'
  like 'Pack Refund did not get a $37.50 refund for "Bootcamp 4-pack: Refund test": the bank did not say why. It is'
      ' not sent again by itself. Refund it from Payments%');
select pg_temp.fails('late refund failure: an admin can give back what failed and no more, although the pack cost $50',
  format('select public.coach_refund_plan(%L, %L, 3751)', :'lf_rb_pay', :'SC_ADMIN'), 'Only $37.50', 'postgres');
select pg_temp.chk('...to the card again', public.coach_refund_plan(:'lf_rb_pay', :'SC_ADMIN',
  3750) ->> 'payment_intent' = 'pi_pack_rb');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...with the amount for the refund dialog', public.coach_pack_refund_quote(null,
  :'lf_rb_pay') ->> 'failed_cents' = '3750');
select pg_temp.fails('...or as account credit', format('select public.coach_refund_as_credit(%L, 3751, '''')',
  :'lf_rb_pay'), 'Only $37.50');
select public.coach_refund_as_credit(:'lf_rb_pay', 3750, '');
select pg_temp.chk('...after which it is settled', pg_temp.late_problem('re_pack_rb') is null);
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('...with nothing more to give back', public.coach_pack_refund_quote(null,
  :'lf_rb_pay') ->> 'failed_cents' = '0');
select pg_temp.fails('...this way', format('select public.coach_refund_as_credit(%L, 1, '''')', :'lf_rb_pay'),
  'Refund a bootcamp pack with its own Refund');
select pg_temp.as_user(null);

-- A pack whose refund fails before it is finished: the sessions were only set aside, so they are the player's again.
update public.settings set pack_bootcamp = 'Late test';
select public.start_pack_purchase(:'LF') ->> 'id' as lf_pack \gset
select amount_cents as lf_pack_paid from public.pack_purchases where id = :'lf_pack' \gset
select public.complete_pack_purchase(:'lf_pack', 'pi_pack_late', 'cs_pack_late', :lf_pack_paid, null);
select public.pack_refund_plan(:'lf_pack', :'SC_ADMIN') ->> 'idempotency_key' as lf_key \gset
select public.record_refund_for_intent('pi_pack_late', 're_pack_late', :lf_pack_paid);
select public.record_refund_failed('re_pack_late', 'pi_pack_late', :lf_pack_paid, 'declined',
  jsonb_build_object('kind', 'pack', 'pack_refund_key', :'lf_key'));
select pg_temp.chk('late refund failure: a pack refund still in progress is called off, and the sessions can be booked',
  (select status = 'paid' and refund_planned_at is null from public.pack_purchases where id = :'lf_pack')
  and public.credit_for(:'LF', 'bootcamp',
    now() + interval '3 days') is not null and public.refunded_so_far('pi_pack_late') = 0);
select pg_temp.chk('...and the admin is told to start it again', pg_temp.late_problem('re_pack_late') ->> 'message'
  = 'Lou Late did not get a ' || public.fmt_money(:lf_pack_paid) ||
    ' refund for "Bootcamp 4-pack: Late test": the bank declined it. '
    || 'They still have the pack and its unused sessions. To refund it, start again from Payments.');
select pg_temp.fails('...by refunding the pack, not an amount', format('select public.coach_refund_plan(%L, %L, 100)',
  (select id from public.payments where stripe_id = 'pi_pack_late'), :'SC_ADMIN'),
    'Refund a bootcamp pack with its own Refund', 'postgres');
select public.pack_refund_plan(:'lf_pack', :'SC_ADMIN');
select pg_temp.fails('...and a late reply about the failed refund cannot finish the new one',
  format('select public.record_pack_refund(%L, %L, ''re_pack_late'', %s)', :'lf_pack', :'SC_ADMIN', :lf_pack_paid),
    'This refund failed', 'postgres');
select public.record_pack_refund(:'lf_pack', :'SC_ADMIN', 're_pack_late2', :lf_pack_paid);
select pg_temp.chk('...and refunding it again settles it', pg_temp.late_problem('re_pack_late') is null
  and (select status = 'refunded' from public.pack_purchases where id = :'lf_pack')
    and public.refunded_so_far('pi_pack_late') = :lf_pack_paid);

-- A membership or pack payment the app turned down was refunded without being recorded, so nothing here says who paid.
select public.record_refund_failed('re_refused', 'pi_refused', 13500, 'declined', '{"kind": "membership_once"}');
select pg_temp.chk('late refund failure: the refund of a payment the app turned down is listed, to look up in Stripe',
  pg_temp.late_problem('re_refused') ->> 'message' = 'A $135 refund did not go through: the bank declined it. '
    || 'The app has no record of that payment, so open it in Stripe to see who it was for and refund it there.'
  and pg_temp.late_problem('re_refused') ->> 'payment_intent' = 'pi_refused'
  and public.record_refund_failed('re_refused', 'pi_refused', 13500, 'declined',
    '{"kind": "membership_once"}') = '{"known": true, "already": true}');
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_review_money_problem('re_refused', 'Refunded in Stripe');
select pg_temp.chk('...until an admin marks it as looked at', pg_temp.late_problem('re_refused') is null);
select pg_temp.as_user(null);


-- Checkout and refund outcomes (apply after the historical rule tests above).
\i supabase/migrations/20261219185000_coach_charge_attempts.sql
\i supabase/migrations/20261219190000_teamup_import_review_fixes.sql
\i supabase/migrations/20261219191000_checkout_refund_integrity.sql

insert into public.practices(title, starts_at, ends_at, opens_at, cancel_by)
  values ('Checkout outcome test', now() + interval '40 days 37 minutes', now() + interval '40 days 2 hours 37 minutes',
          now(), now() + interval '39 days') returning id as co_practice \gset
insert into public.signups(practice_id, user_id, role, status, paid_via, amount_cents, owed_since)
  values (:'co_practice', :'LF', 'field', 'confirmed', null, 1500, now()) returning id as co_signup \gset
select pg_temp.as_user(:'LF');
select pg_temp.chk('unpaid coach-added signup has no card refund quote',
  public.my_cancellation_quote(:'co_signup') ->> 'pct' = '0'
  and public.my_cancellation_quote(:'co_signup') ->> 'amount_cents' = '0'
  and public.my_cancellation_quote(:'co_signup') ->> 'text' like 'This spot has no card refund%');
select pg_temp.as_user(null);
select pg_temp.fails('cancellation asks for a new quote if the signup changed',
  format('select public.cancel_signup_with_quote(%L,%L,%L)', :'co_signup', :'LF', '{"status":"pending"}'),
  'The cancellation details changed', 'postgres');
select pg_temp.chk('a stale cancellation quote leaves the signup untouched',
  (select status = 'confirmed' from public.signups where id = :'co_signup'));
select public.save_signup_checkout(:'co_signup', 'cs_exact_old', null);
select public.save_signup_checkout(:'co_signup', 'cs_exact_new', null);
insert into public.payments(user_id, signup_id, kind, description, amount_cents, stripe_id, checkout_session_id)
  values (:'LF', :'co_signup', 'drop_in', 'Exact checkout', 1500, 'pi_exact_new', 'cs_exact_new');
update public.signups set paid_via = 'stripe', owed_since = null, stripe_payment_intent = 'pi_exact_new'
  where id = :'co_signup';
select pg_temp.as_user(:'LF');
select pg_temp.chk('a different checkout for the same signup is not reported confirmed',
  public.checkout_status('practice', 'cs_exact_old') ->> 'status' = 'processing'
  and public.checkout_status('practice', 'cs_exact_new') ->> 'status' = 'confirmed');
select pg_temp.as_user(null);
insert into public.payments(user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', :'co_signup', 'refund', 'refund', -1500, 're_exact', 'pi_exact_new'),
         (:'LF', :'co_signup', 'refund', 'failed refund', 1500, 're_exact-failed', 'pi_exact_new');
update public.signups set status = 'cancelled' where id = :'co_signup';
select pg_temp.as_user(:'LF');
select pg_temp.chk('a failed refund reversal is netted for both exact and legacy signup URLs',
  public.checkout_status('practice', 'cs_exact_new') ->> 'status' = 'failed'
  and public.checkout_status('practice', :'co_signup') ->> 'status' = 'failed');
select pg_temp.as_user(null);
insert into public.membership_checkout_attempts(session_id, user_id, status)
  values ('cs_annual_early_event', :'LF', 'processing');
select public.update_checkout_refund_state('re_early_event', 'succeeded');
select public.record_membership_checkout_refund('cs_annual_early_event', 're_early_event', 'pending');
select pg_temp.as_user(:'LF');
select pg_temp.chk('an early refund event survives a later pending Checkout response',
  public.checkout_status('membership', 'cs_annual_early_event') ->> 'status' = 'refunded');
select pg_temp.as_user(null);
insert into public.membership_checkout_attempts(session_id, user_id, status)
  values ('cs_annual_outcome', :'LF', 'confirmed');
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, checkout_session_id)
  values (:'LF', 'membership', 'Annual', 60000, 'pi_annual_outcome', 'cs_annual_outcome');
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', 'refund', 'Annual refund', -60000, 're_annual_outcome', 'pi_annual_outcome');
select pg_temp.as_user(:'LF');
select pg_temp.chk('refunded annual checkout is not confirmed',
  public.checkout_status('membership', 'cs_annual_outcome') ->> 'status' = 'refunded');
select pg_temp.as_user(null);
insert into public.payments(user_id, kind, description, amount_cents, stripe_id, refund_for)
  values (:'LF', 'refund', 'Annual refund failed', 60000, 're_annual_outcome-failed', 'pi_annual_outcome');
select pg_temp.as_user(:'LF');
select pg_temp.chk('failed annual refund does not appear refunded',
  public.checkout_status('membership', 'cs_annual_outcome') ->> 'status' = 'confirmed');
select pg_temp.as_user(null);

\echo CHECKOUT REFUND DB TESTS PASSED

-- A saved-card attempt pins its Stripe request until a definitive failure or completion.
insert into auth.users(id, email, raw_user_meta_data)
values ('d332c77a-92e4-4a43-92f0-04be23890001', 'attempt@example.test', '{"full_name":"Attempt Test"}');
update public.profiles set stripe_customer_id = 'cus_attempt', card_charge_ok_at = now()
where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
insert into public.practices(title, starts_at, ends_at, opens_at, cancel_by)
values ('Attempt test', now() - interval '100 days', now() - interval '100 days' + interval '1 hour',
  now() - interval '101 days', now() - interval '100 days')
returning id as cc_practice \gset
insert into public.signups(practice_id, user_id, role, status, paid_via, amount_cents, owed_since)
values (:'cc_practice', 'd332c77a-92e4-4a43-92f0-04be23890001', 'field', 'confirmed', null, 1500, now())
returning id as cc_signup \gset
select pg_temp.fails('saved-card reservation is service only',
  format('select public.reserve_coach_charge(%L, %L, ''cus_attempt'', ''pm_one'', ''visa 4242'')', :'cc_signup',
    :'SC_ADMIN'),
  'permission denied');
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_one',
  'visa 4242') -> 'attempt' ->> 'id' as cc_attempt \gset
select pg_temp.chk('saved-card reservation persists its parameters and key',
  (select params->>'payment_method' = 'pm_one' and params->>'amount' = '1500' and actor = :'SC_ADMIN'
          and idempotency_key like 'coach-charge-%' from public.coach_charge_attempts where id = :'cc_attempt'));
select pg_temp.chk('a competing reservation cannot change the pending request',
  public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_changed', 'pm_two',
    'amex 0005') -> 'attempt' ->> 'id' = :'cc_attempt'
  and (select params->>'payment_method' = 'pm_one' from public.coach_charge_attempts where id = :'cc_attempt'));
select public.close_coach_charge(:'cc_attempt', 'failed');
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_two',
  'amex 0005') -> 'attempt' ->> 'id' as cc_retry \gset
select pg_temp.chk('a definitive failure permits a new key',
  :'cc_retry' <> :'cc_attempt' and
  (select a.idempotency_key <> b.idempotency_key from public.coach_charge_attempts a, public.coach_charge_attempts b
   where a.id = :'cc_attempt' and b.id = :'cc_retry'));
select public.finish_coach_charge(:'cc_retry', 'pi_attempt_test', 1500, null);
select public.finish_coach_charge(:'cc_retry', 'pi_attempt_test', 1500, null);
select pg_temp.chk('completion and its original coach activity are recorded once',
  (select state = 'completed' from public.coach_charge_attempts where id = :'cc_retry')
  and (select count(*) = 1 and min(actor::text) = :'SC_ADMIN' from public.activity_log
       where action = 'card_charged' and details->>'signup_id' = :'cc_signup'));
\echo COACH CHARGE DB TESTS PASSED

-- TeamUp staged import review fixes.
select pg_temp.chk('TeamUp legacy import RPC is unavailable to authenticated callers',
  not has_function_privilege('authenticated',
    'public.coach_teamup_import(text,jsonb,boolean,text)', 'execute'));
select pg_temp.as_user(:'D');
select pg_temp.fails('TeamUp legacy import RPC cannot bypass staged publication',
  'select public.coach_teamup_import(''customer_list'', ''[]''::jsonb)', 'permission denied');
select pg_temp.fails('TeamUp manifest rejects a fractional row count',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":1.5,'
      '"chunk_count":1}]'::jsonb)$q$,
  'invalid row or chunk counts');
select pg_temp.fails('TeamUp manifest rejects an inconsistent chunk count',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":501,'
      '"chunk_count":1}]'::jsonb)$q$,
  'invalid chunk count');
select pg_temp.fails('TeamUp manifest rejects duplicate report kinds',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0},{"kind":"customer_list","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb)$q$,
  'Only one customer_list');
select pg_temp.fails('TeamUp validates header-only reports on the server',
  $q$select
    public.coach_teamup_import_begin('[{"kind":"customer_list","columns":["Wrong Name","Wrong Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb)$q$,
  'there is no "Full Name" column');

update teamup.import_worker_config set available = false where singleton;
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb) as tu_unavailable_run \gset
select pg_temp.fails('TeamUp refuses to queue when its background worker is unavailable',
  format('select public.coach_teamup_import_publish(%L)', :'tu_unavailable_run'),
  'publication worker is unavailable');
select pg_temp.chk('unavailable TeamUp worker leaves the staged run unchanged',
  (select status = 'staging' from teamup.import_runs where id = :'tu_unavailable_run'));
select public.coach_teamup_import_fail(:'tu_unavailable_run', 'worker unavailable test');
update teamup.import_worker_config set available = true, last_worker_run_at = clock_timestamp() where singleton;

insert into teamup.account_credits(email, customer_name, created, amount_cents, balance_cents, memo)
values ('zero-report@example.test', 'Zero Report', '2026-12-19', 1500, 0, 'replace check');
select public.coach_teamup_import_begin(
  '[{"kind":"account_credits","file":"credits.csv","columns":["Balance","Email"],"row_count":0,'
      '"chunk_count":0}]'::jsonb) as tu_empty_run \gset
select public.coach_teamup_import_publish(:'tu_empty_run') as tu_empty_publish \gset
select pg_temp.chk('an empty account-credit report queues without replacing data in the request',
  (:'tu_empty_publish'::jsonb ->> 'status') = 'queued'
  and (select count(*) = 1 from teamup.account_credits where email = 'zero-report@example.test'));
update teamup.import_worker_config set last_worker_run_at=clock_timestamp() - interval '8 minutes' where singleton;
select pg_temp.chk('a queued import exposes a stale TeamUp worker heartbeat',
  (public.coach_teamup_import_status(:'tu_empty_run')->>'worker_stalled')::boolean);
select public.coach_teamup_import_begin(
  '[{"kind":"account_credits","columns":["Balance","Email"],"row_count":0,"chunk_count":0}]') as tu_stalled_run \gset
select pg_temp.fails('a stalled worker refuses new TeamUp publication requests',
  format('select public.coach_teamup_import_publish(%L)', :'tu_stalled_run'), 'worker is unavailable');
select pg_temp.chk('an already queued import can still be queried without changing it',
  public.coach_teamup_import_publish(:'tu_empty_run')->>'status' = 'queued');
select public.coach_teamup_import_fail(:'tu_stalled_run','worker stale test');
select public.process_teamup_import_queue();
select public.coach_teamup_import_status(:'tu_empty_run') as tu_empty_status \gset
select pg_temp.chk('the atomic worker replaces an empty report and records zero rows',
  (select count(*) = 0 from teamup.account_credits where email = 'zero-report@example.test')
  and (:'tu_empty_status'::jsonb -> 'files' -> 0 ->> 'rows')::int = 0
  and (:'tu_empty_status'::jsonb ->> 'status') = 'published'
  and teamup.import_worker_healthy()
  and (select status = 'published' from teamup.import_runs where id = :'tu_empty_run'));
select pg_temp.chk('published TeamUp reports discard their staged chunks',
  not exists (select 1 from teamup.import_chunks where run_id = :'tu_empty_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_invalid_run \gset
select pg_temp.fails('TeamUp chunk validation reports a missing required column',
  format('select public.coach_teamup_import_chunk(%L, ''customer_list'', 0, ''[{"Full Name":"Missing Email"}]''::jsonb,'
      ' ''customers.csv'')',
    :'tu_invalid_run'), 'there is no "Email" column');
select pg_temp.fails('TeamUp chunk validation reports a row-count mismatch',
  format('select public.coach_teamup_import_chunk(%L, ''customer_list'', 0, ''[{"Full Name":"First",'
      '"Email":"first@example.test"},{"Full Name":"Second","Email":"second@example.test"}]''::jsonb,'
      ' ''customers.csv'')',
    :'tu_invalid_run'), 'has 2 rows; expected 1');
select public.coach_teamup_import_chunk(:'tu_invalid_run', 'customer_list', 0,
  '[{"Full Name":"Failed Staging","Email":"failed-staging@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_fail(:'tu_invalid_run', 'test failure');
select pg_temp.chk('failed TeamUp imports immediately discard staged personal data',
  (select status = 'failed' from teamup.import_runs where id = :'tu_invalid_run')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_invalid_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,"chunk_count":1},'
      '{"kind":"account_credits","file":"credits.csv","columns":["Email","Balance"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_atomic_run \gset
select public.coach_teamup_import_chunk(:'tu_atomic_run', 'customer_list', 0,
  '[{"Full Name":"Atomic Rollback","Email":"atomic-rollback@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_chunk(:'tu_atomic_run', 'account_credits', 0,
  '[{"Email":"atomic-rollback@example.test","Balance":"$15.00"}]'::jsonb, 'credits.csv');
update teamup.import_chunks set
  rows = '[{"Email":"atomic-rollback@example.test","Wrong":"$15.00"}]'::jsonb,
  digest = md5('[{"Email":"atomic-rollback@example.test","Wrong":"$15.00"}]'::jsonb::text)
where run_id = :'tu_atomic_run' and kind = 'account_credits';
select public.coach_teamup_import_publish(:'tu_atomic_run');
select public.process_teamup_import_queue();
select public.coach_teamup_import_status(:'tu_atomic_run') as tu_atomic_status \gset
select pg_temp.chk('a failed TeamUp report rolls back earlier reports and clears all staged chunks',
  (:'tu_atomic_status'::jsonb ->> 'status') = 'failed'
  and not exists (select 1 from teamup.customers where email = 'atomic-rollback@example.test')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_atomic_run'));

create function testkit.cancel_teamup_customer() returns trigger language plpgsql as $$
begin
  if new.email = 'query-cancel@example.test' then
    raise exception 'test query cancellation' using errcode = '57014';
  end if;
  return new;
end $$;
create trigger test_cancel_teamup_customer before insert on teamup.customers
  for each row execute function testkit.cancel_teamup_customer();
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_cancel_run \gset
select public.coach_teamup_import_chunk(:'tu_cancel_run', 'customer_list', 0,
  '[{"Full Name":"Cancelled Publish","Email":"query-cancel@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_publish(:'tu_cancel_run');
select public.process_teamup_import_queue();
drop trigger test_cancel_teamup_customer on teamup.customers;
select public.coach_teamup_import_status(:'tu_cancel_run') as tu_cancel_status \gset
select pg_temp.chk('a query-cancelled TeamUp publication is failed safely, not left queued for endless retries',
  (:'tu_cancel_status'::jsonb ->> 'status') = 'failed'
  and :'tu_cancel_status'::jsonb ->> 'failure' like 'The database cancelled publication%'
  and not exists (select 1 from teamup.customers where email = 'query-cancel@example.test')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_cancel_run'));

select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_stale_run \gset
select public.coach_teamup_import_chunk(:'tu_stale_run', 'customer_list', 0,
  '[{"Full Name":"Stale Staging","Email":"stale-staging@example.test"}]'::jsonb, 'customers.csv');
update teamup.import_runs set created_at = now() - interval '2 days' where id = :'tu_stale_run';
select public.prune_teamup_imports();
select pg_temp.chk('abandoned TeamUp imports and their chunks expire after one day',
  not exists (select 1 from teamup.import_runs where id = :'tu_stale_run')
  and not exists (select 1 from teamup.import_chunks where run_id = :'tu_stale_run'));
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_older \gset
select public.coach_teamup_import_chunk(:'tu_older', 'customer_list', 0,
  '[{"Full Name":"Earlier Upload","Email":"earlier-upload@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_begin(
  '[{"kind":"customer_list","file":"customers.csv","columns":["Full Name","Email"],"row_count":1,'
      '"chunk_count":1}]'::jsonb) as tu_newer \gset
select public.coach_teamup_import_chunk(:'tu_newer', 'customer_list', 0,
  '[{"Full Name":"Latest Upload","Email":"latest-upload@example.test"}]'::jsonb, 'customers.csv');
select public.coach_teamup_import_publish(:'tu_newer');
select public.process_teamup_import_queue();
select public.coach_teamup_import_publish(:'tu_older');
select public.process_teamup_import_queue();
select pg_temp.chk('a later-published report keeps an older staged report from replacing it',
  (select status = 'published' from teamup.import_runs where id = :'tu_newer')
  and (select status = 'failed' from teamup.import_runs where id = :'tu_older')
  and exists (select 1 from teamup.customers where email = 'latest-upload@example.test')
  and not exists (select 1 from teamup.customers where email = 'earlier-upload@example.test'));
select pg_temp.chk('TeamUp atomic publication has an extended statement timeout',
  (select coalesce(array_to_string(proconfig, ','), '') like '%statement_timeout=5min%'
   from pg_proc where oid = 'teamup.publish_import(uuid)'::regprocedure));
select pg_temp.as_user(null);
\echo TEAMUP IMPORT DB TESTS PASSED

-- A pending saved-card attempt can be recovered, but must not authorize a new charge.
update public.signups set paid_via = null, owed_since = now(), stripe_payment_intent = null where id = :'cc_signup';
update public.profiles set card_charge_ok_at = now() where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
select public.reserve_coach_charge(:'cc_signup', :'SC_ADMIN', 'cus_attempt', 'pm_safety',
  'visa 4242') -> 'attempt' ->> 'id'
  as cc_safety_attempt \gset
update public.profiles set card_charge_ok_at = null where id = 'd332c77a-92e4-4a43-92f0-04be23890001';
select pg_temp.chk('pending coach attempt reports revoked consent without discarding the attempt',
  (select public.coach_charge_terms(:'cc_signup', :'SC_ADMIN') ->> 'eligibility_problem' like 'They have not allowed%')
  and (select state = 'pending' from public.coach_charge_attempts where id = :'cc_safety_attempt'));
select pg_temp.chk('non-admin cannot inspect a pending coach attempt',
  public.coach_charge_terms(:'cc_signup', :'LF') = '{"problem":"Coaches only."}'::jsonb);
update public.signups set paid_via = 'manual', owed_since = null where id = :'cc_signup';
select pg_temp.chk('pending coach attempt reports an already settled signup',
  public.coach_charge_terms(:'cc_signup', :'SC_ADMIN') ->> 'eligibility_problem' = 'Nothing is owed for that spot.'
  and (select state = 'pending' from public.coach_charge_attempts where id = :'cc_safety_attempt'));
\echo COACH CHARGE SAFETY DB TESTS PASSED

-- Checkout retry data is removed on account closure and from aged reservations.
insert into auth.users (id,email,raw_user_meta_data)
values ('1bf00000-0000-0000-0000-000000000001','booking-privacy@example.test','{"full_name":"Booking Privacy"}');
insert into public.pack_purchases(user_id,bootcamp,price_cents,amount_cents,status)
values ('1bf00000-0000-0000-0000-000000000001','Retention Test',6500,6500,'pending')
returning id as bp_private \gset
select public.reserve_booking_checkout('pack', :'bp_private',
  '{"customer":"cus_private","payment_intent_data":{"receipt_email":"booking-privacy@example.test"}}') ->> 'id' as
    bp_private_res \gset
select pg_temp.chk('a pending unresolved request has the data necessary for a Stripe retry',
  (select params#>>'{payment_intent_data,receipt_email}'='booking-privacy@example.test'
   from public.booking_checkout_reservations where booking_id=:'bp_private'));
select public.close_account('1bf00000-0000-0000-0000-000000000001');
select pg_temp.chk('closing the account removes its pending Checkout request and blocks stale recreation',
  not exists (select 1 from public.booking_checkout_reservations where booking_id=:'bp_private')
  and public.reserve_booking_checkout('pack', :'bp_private','{"customer":"cus_private"}')->>'problem' is not null
  and not public.save_booking_checkout('pack', :'bp_private', :'bp_private_res', 'cs_closed'));

select public.reserve_booking_checkout('practice', :'co_signup', '{"customer":"cus_old_reservation"}')
  ->> 'id' as bp_aged \gset
update public.booking_checkout_reservations set created_at=clock_timestamp() - interval '25 hours'
 where booking_id=:'co_signup';
select public.prune_booking_checkout_requests();
select pg_temp.chk('aged booking requests retain reconciliation references without Stripe request data',
  (select params is null and id=:'bp_aged' and stripe_customer_id='cus_old_reservation'
   from public.booking_checkout_reservations where booking_id=:'co_signup'));

\i supabase/migrations/20261219223518_mark_failure_first_signup_refunds.sql
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by)
values ('Failure-first refund',now()+interval '61 days',now()+interval '61 days 1 hour',now()-interval '1 day',
        now()+interval '60 days',now()+interval '60 days')
returning id as ff_practice \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'ff_practice', :'LF', 'field','confirmed','stripe',1500,'pi_failure_first')
returning id as ff_signup \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'LF',:'ff_signup','drop_in','Failure-first refund',1500,'pi_failure_first');
select public.cancel_signup_db(:'ff_signup',:'LF');
select pg_temp.chk('failure-first starts as a refund obligation', (select refunded_at is null
  and refund_status is null and refund_owed_cents=1500 from public.signups where id=:'ff_signup'));
select public.record_refund_failed('re_failure_first','pi_failure_first',1500,'declined','{}');
select public.record_refund(:'ff_signup','re_failure_first',1500,true);
select public.record_refund_failed('re_failure_first','pi_failure_first',1500,'declined','{}');
select pg_temp.chk('failure before the refund record is shown to the player without scheduling another attempt',
  (select status='cancelled' and refunded_at is null and refund_status='failed' and refund_tries=0
   from public.signups where id=:'ff_signup')
  and public.refunded_so_far('pi_failure_first')=0
  and (select count(*)=2 from public.payments where refund_for='pi_failure_first')
  and not exists (select 1 from public.refunds_due() where signup_id=:'ff_signup' and not failed));

\i supabase/migrations/20261219223959_practice_card_summaries.sql
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'ff_practice',:'LF','field','waitlist',now()-interval '1 minute'),
  (:'ff_practice',:'SC_ADMIN','field','waitlist',now());
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a compact practice summary preserves authoritative counts and only the caller’s waitlist position',
  (select practice_id=:'ff_practice' and field_taken=0 and field_waitlist=2
    and preview='[]'::jsonb and my_waitlist_place=2 from public.practice_card_summaries(array[:'ff_practice'::uuid]))
  and not has_function_privilege('anon','public.practice_card_summaries(uuid[])','execute'));
select pg_temp.as_user(null);

\i supabase/migrations/20261219230157_scope_walk_in_player_lookup.sql
\i supabase/migrations/20261219233500_coach_charge_refund_status.sql
\i supabase/migrations/20261219234300_guard_checkout_credit.sql
\i supabase/migrations/20261219235400_reconcile_expired_pack_checkouts.sql

-- Expired pack Checkout reconciliation is tested only after its reservation and reconciliation migrations exist.
\set BP_R 20310000-0000-0000-0000-0000000000a5
\set BP_R2 20310000-0000-0000-0000-0000000000a6
\set BP_R3 20310000-0000-0000-0000-0000000000a7
\set BP_R4 20310000-0000-0000-0000-0000000000a8
\set BP_R5 20310000-0000-0000-0000-0000000000a9
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP_R', 'rob.reconcile@x.com', '{"full_name":"Rob Reconcile"}'),
  (:'BP_R2', 'rue.reconcile@x.com', '{"full_name":"Rue Reconcile"}'),
  (:'BP_R3', 'ray.other-bootcamp@x.com', '{"full_name":"Ray Other Bootcamp"}'),
  (:'BP_R4', 'ren.refunded@x.com', '{"full_name":"Ren Refunded"}'),
  (:'BP_R5', 'ria.refund-failed@x.com', '{"full_name":"Ria Refund Failed"}');
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_R', 2000, 'added', 'reconcile test');
select public.start_pack_purchase(:'BP_R') as bp_r \gset
select (public.reserve_booking_checkout('pack', (:'bp_r'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile","line_items":[{"price_data":{"unit_amount":4500}}]}') ->> 'id') as bp_r_res \gset
update public.pack_purchases set hold_expires_at = now() - interval '1 minute'
  where id = (:'bp_r'::jsonb ->> 'id')::uuid;
select public.expire_holds();
select pg_temp.chk('expired pack hold with a reserved Checkout stays pending and keeps its credit reserved',
  (select status = 'pending'
    and credit_cents = 2000 from public.pack_purchases where id = (:'bp_r'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_R') = 0);
select public.start_pack_purchase(:'BP_R') as bp_r_retry \gset
select pg_temp.chk('an expired unresolved Checkout blocks a replacement purchase and credit-only checkout',
  :'bp_r_retry'::jsonb ->> 'id' = :'bp_r'::jsonb ->> 'id'
  and (:'bp_r_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R')
  and public.account_balance(:'BP_R') = 0);
select public.reserve_booking_checkout('pack', (:'bp_r'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile","line_items":[{"price_data":{"unit_amount":4500}}]}') as bp_r_blocked_reserve \gset
select pg_temp.chk('reserve cannot create a fresh Checkout after the pack hold expires',
  :'bp_r_blocked_reserve'::jsonb ->> 'problem' = 'This pack is no longer waiting for payment.');
select public.finish_expired_pack_checkout((:'bp_r'::jsonb ->> 'id')::uuid, :'bp_r_res'::uuid, 'cs_recovered')
  as bp_r_reconciled \gset
select pg_temp.chk('an unsaved recovered Stripe session is retained as historical audit data after reconciliation',
  :'bp_r_reconciled'::boolean
  and (select status = 'cancelled' and credit_cents = 0 and stripe_session_id = 'cs_recovered'
         and checkout_reconciled_at is not null
       from public.pack_purchases where id = (:'bp_r'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_R') = 2000
  and not exists (select 1 from public.booking_checkout_reservations
                  where kind = 'pack' and booking_id = (:'bp_r'::jsonb ->> 'id')::uuid));
select public.start_pack_purchase(:'BP_R') as bp_r_replacement \gset
select pg_temp.chk('after reconciliation the replacement uses the returned credit only once',
  (:'bp_r_replacement'::jsonb ->> 'id') <> (:'bp_r'::jsonb ->> 'id')
  and (:'bp_r_replacement'::jsonb ->> 'credit_cents')::int = 2000
  and (:'bp_r_replacement'::jsonb ->> 'amount_cents')::int = 4500
  and public.account_balance(:'BP_R') = 0);
update public.pack_purchases set status = 'cancelled' where user_id = :'BP_R';

-- A cron run before the fix may already have cancelled a purchase while its Checkout reservation remained.
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_R2', 1500, 'added', 'old cron test');
select public.start_pack_purchase(:'BP_R2') as bp_r2 \gset
select (public.reserve_booking_checkout('pack', (:'bp_r2'::jsonb ->> 'id')::uuid,
  '{"customer":"cus_reconcile_old","line_items":[{"price_data":{"unit_amount":5000}}]}') ->> 'id') as bp_r2_res \gset
update public.pack_purchases set status = 'cancelled', hold_expires_at = null
  where id = (:'bp_r2'::jsonb ->> 'id')::uuid;
update public.pack_purchases set stripe_session_id = 'cs_old_reconcile'
  where id = (:'bp_r2'::jsonb ->> 'id')::uuid;
select public.start_pack_purchase(:'BP_R2') as bp_r2_retry \gset
select pg_temp.chk('a previously cron-cancelled purchase with an unresolved Checkout still blocks replacement',
  :'bp_r2_retry'::jsonb ->> 'id' = :'bp_r2'::jsonb ->> 'id'
  and (:'bp_r2_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and public.account_balance(:'BP_R2') = 1500
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R2'));
select pg_temp.chk('a new unsaved reservation is not mistaken for the purchase’s previous Checkout session',
  public.pack_checkout_reconciliation((:'bp_r2'::jsonb ->> 'id')::uuid) ->> 'session_id' is null);
select public.finish_expired_pack_checkout((:'bp_r2'::jsonb ->> 'id')::uuid, :'bp_r2_res'::uuid, 'cs_new_reconcile')
  as bp_r2_reconciled \gset
select public.start_pack_purchase(:'BP_R2') as bp_r2_replacement \gset
select pg_temp.chk('reconciliation preserves the historical Checkout id and marks it resolved',
  :'bp_r2_reconciled'::boolean
  and (select stripe_session_id = 'cs_old_reconcile' and checkout_reconciled_at is not null
       from public.pack_purchases where id = (:'bp_r2'::jsonb ->> 'id')::uuid)
  and :'bp_r2_replacement'::jsonb ->> 'reconcile_checkout' is null
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R2'));

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R3', 'Earlier Bootcamp', 4, 6500, 6500, 'cancelled', 'cs_other_bootcamp';
select public.start_pack_purchase(:'BP_R3') as bp_r3_new \gset
select pg_temp.chk('a cancelled Checkout for another bootcamp does not block this bootcamp',
  (:'bp_r3_new'::jsonb ->> 'reconcile_checkout') is null
  and (:'bp_r3_new'::jsonb ->> 'bootcamp') = (select pack_bootcamp from public.settings)
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R3'));
update public.pack_purchases set status = 'cancelled' where id = (:'bp_r3_new'::jsonb ->> 'id')::uuid;

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R4', pack_bootcamp, 4, 6500, 6500, 'cancelled', 'cs_rejected_refunded' from public.settings
returning id as bp_r4_old \gset
insert into public.rejected_pack_checkouts(payment_intent, purchase_id, session_id, refund_id, refund_state)
values ('pi_rejected_refunded', :'bp_r4_old', 'cs_rejected_refunded', 're_rejected_succeeded', 'succeeded');
select public.start_pack_purchase(:'BP_R4') as bp_r4_new \gset
select pg_temp.chk('a rejected Checkout with a succeeded refund no longer blocks the same bootcamp',
  (:'bp_r4_new'::jsonb ->> 'reconcile_checkout') is null
  and (:'bp_r4_new'::jsonb ->> 'id')::uuid <> :'bp_r4_old'::uuid
  and (select count(*) = 2 from public.pack_purchases where user_id = :'BP_R4'));
update public.pack_purchases set status = 'cancelled' where id = (:'bp_r4_new'::jsonb ->> 'id')::uuid;

insert into public.pack_purchases(user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id)
select :'BP_R5', pack_bootcamp, 4, 6500, 6500, 'cancelled', null from public.settings
returning id as bp_r5_old \gset
insert into public.rejected_pack_checkouts(payment_intent, purchase_id, session_id, refund_id, refund_state)
values ('pi_rejected_success_first', :'bp_r5_old', 'cs_rejected_success_first', 're_rejected_success_first',
  'succeeded'),
       ('pi_rejected_refund_failed', :'bp_r5_old', 'cs_rejected_refund_failed', 're_rejected_failed', 'failed');
select public.start_pack_purchase(:'BP_R5') as bp_r5_retry \gset
select public.pack_checkout_reconciliation(:'bp_r5_old'::uuid) as bp_r5_reconciliation \gset
select pg_temp.chk('an unsettled rejected payment remains a barrier despite another settled refund and no saved'
    ' session',
  (:'bp_r5_retry'::jsonb ->> 'id')::uuid = :'bp_r5_old'::uuid
  and (:'bp_r5_retry'::jsonb ->> 'reconcile_checkout')::boolean
  and (:'bp_r5_retry'::jsonb ->> 'stripe_session_id') is null
  and :'bp_r5_reconciliation'::jsonb ->> 'problem' is not null
  and not exists (select 1 from public.booking_checkout_reservations where kind = 'pack' and booking_id = :'bp_r5_old')
  and (select count(*) = 1 from public.pack_purchases where user_id = :'BP_R5'));
reset role;

select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('the walk-in search returns only bounded identity and card consent fields',
  (select count(*) > 0 and count(*) <= 8 and bool_and(to_jsonb(p) ? 'card_charge_ok'
    and not to_jsonb(p) ? 'medical_notes')
   from public.coach_find_walk_in_players(:'ff_practice', 'example') p));
select pg_temp.chk('closed accounts are omitted from walk-in search',
  not exists (select 1 from public.coach_find_walk_in_players(:'ff_practice', 'booking-privacy')));
select pg_temp.as_user(:'SC_ADMIN','aal1');
select pg_temp.fails('an admin still needs two-step sign-in to search for a walk-in',
  format('select public.coach_find_walk_in_players(%L,%L)', :'ff_practice', 'example'), 'Admins only.');
select pg_temp.as_user(:'LF');
select pg_temp.fails('a player cannot use admin walk-in search',
  format('select public.coach_find_walk_in_players(%L,%L)', :'ff_practice', 'example'), 'Admins only.');
select pg_temp.as_user(null);


\i supabase/migrations/20261220033342_staff_pack_checkout_recovery.sql

\set BP_REVIEW 20310000-0000-0000-0000-0000000000aa
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP_REVIEW', 'pack-staff-review@example.invalid', '{"full_name":"Pack Staff Review"}');
insert into public.account_credit (user_id, cents, reason, note)
  values (:'BP_REVIEW', 2000, 'added', 'staff review test');
select (public.start_pack_purchase(:'BP_REVIEW') ->> 'id') as bp_review_id \gset
select (public.reserve_booking_checkout('pack', :'bp_review_id',
  '{"customer":"cus_staff_review","line_items":[{"price_data":{"unit_amount":4500}}]}') ->> 'id') as bp_review_res \gset
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where id = :'bp_review_id';

set role authenticated;
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a two-step admin sees a recent unresolved pack hold while verified release is still unavailable',
  public.coach_pack_checkout_holds() @> jsonb_build_array(jsonb_build_object('id', :'bp_review_id',
    'reservation_id', :'bp_review_res', 'credit_cents', 2000, 'can_record_absence', false)));
select pg_temp.fails('an admin browser cannot invoke the service-only release',
  format('select public.release_uncreated_pack_checkout(%L,%L,%L,%L)',
    :'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345'), 'permission denied');
select pg_temp.as_user(:'SC_ADMIN', 'aal1');
select pg_temp.fails('a one-step admin cannot see pack checkout holds',
  'select public.coach_pack_checkout_holds()', 'Admins only.');
select pg_temp.as_user(:'LF');
select pg_temp.fails('a player cannot see pack checkout holds',
  'select public.coach_pack_checkout_holds()', 'Admins only.');
reset role;
select pg_temp.as_user(null);

select pg_temp.chk('the service cannot release a fresh reservation even with a case reference',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345'));
update public.booking_checkout_reservations set created_at = now() - interval '26 hours', params = null
  where id = :'bp_review_res';
select pg_temp.chk('expired pack release rejects missing evidence, a non-admin actor, and a changed reservation',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', null)
  and not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'LF', 'case_12345')
  and not public.release_uncreated_pack_checkout(:'bp_review_id', gen_random_uuid(), :'SC_ADMIN', 'case_12345'));
update public.booking_checkout_reservations set session_id = 'cs_review_race' where id = :'bp_review_res';
select pg_temp.chk('a saved session blocks an operator release based on absence',
  not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345')
  and public.account_balance(:'BP_REVIEW') = 0);
update public.booking_checkout_reservations set session_id = null where id = :'bp_review_res';

select public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN',
  'case_12345') as bp_review_released \gset
select pg_temp.chk('a verified release atomically returns credit and records who resolved it, once',
  :'bp_review_released'::boolean
  and not public.release_uncreated_pack_checkout(:'bp_review_id', :'bp_review_res', :'SC_ADMIN', 'case_12345')
  and public.account_balance(:'BP_REVIEW') = 2000
  and (select status = 'cancelled'
    and checkout_reconciled_at is not null from public.pack_purchases where id = :'bp_review_id')
  and (select count(*) = 1 and bool_and(actor = :'SC_ADMIN'::uuid and details ->> 'stripe_case' = 'case_12345')
    from public.activity_log where action = 'pack_checkout_reconciled'
      and details ->> 'purchase_id' = :'bp_review_id'));
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.chk('a resolved hold leaves the staff report',
  not public.coach_pack_checkout_holds() @> jsonb_build_array(jsonb_build_object('id', :'bp_review_id')));
select pg_temp.as_user(null);
select public.start_pack_purchase(:'BP_REVIEW') as bp_review_replacement \gset
select public.complete_pack_purchase(:'bp_review_id', 'pi_review_late', 'cs_review_late', 4500,
  null) as bp_review_late \gset
select pg_temp.chk('a late payment for the released checkout goes to the refund path and keeps the replacement intact',
  :'bp_review_replacement'::jsonb ->> 'id' <> :'bp_review_id'
  and not (:'bp_review_late'::jsonb ->> 'ok')::boolean
  and (select status = 'pending' and credit_cents = 2000 from public.pack_purchases
    where id = (:'bp_review_replacement'::jsonb ->> 'id')::uuid)
  and exists (select 1 from public.rejected_pack_checkouts where payment_intent = 'pi_review_late'));

\i supabase/migrations/20261220060149_resolve_checkout_review_followups.sql


-- Waitlist promotion and Checkout replacement must invalidate the exact cancellation snapshot.
\set CS_REVIEW_USER 20310000-0000-0000-0000-0000000000ab
insert into auth.users(id,email,raw_user_meta_data)
values (:'CS_REVIEW_USER','checkout-review@example.invalid','{"full_name":"Checkout Review"}');
insert into public.practices(title,starts_at,ends_at)
values ('Checkout review pool', now()+interval '72 days', now()+interval '72 days 2 hours')
returning id as cs_review_practice \gset
insert into public.signups(practice_id,user_id,role,status)
values (:'cs_review_practice',:'CS_REVIEW_USER','field','waitlist') returning id as cs_review_signup \gset
select public.cancellation_quote_for(:'cs_review_signup', :'CS_REVIEW_USER') as cs_review_wait \gset
update public.signups set status='pending',hold_expires_at=now()+interval
  '30 minutes',stripe_session_id='cs_new_waitlist'
 where id=:'cs_review_signup';
select pg_temp.chk('the stale waitlist quote fails before Stripe can expire the new Checkout',
  not public.signup_cancellation_matches(:'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_wait', 'cs_new_waitlist',
    'pending'));
select public.cancellation_quote_for(:'cs_review_signup', :'CS_REVIEW_USER') as cs_review_current \gset
select pg_temp.fails('the final locked cancellation rejects a replaced Stripe session',
  format('select public.cancel_signup_after_checkout_check(%L,%L,%L,%L,%L,false)',
    :'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_current', 'cs_stale_waitlist', 'pending'), 'details changed',
      'postgres');
select public.cancel_signup_after_checkout_check(:'cs_review_signup', :'CS_REVIEW_USER', :'cs_review_current',
  'cs_new_waitlist', 'pending', false);
select pg_temp.chk('the matching Checkout snapshot still cancels normally',
  (select status='cancelled' from public.signups where id=:'cs_review_signup'));

-- Simulate the activation webhook winning the race against the session save.
select id as cs_review_plan from public.plans where billing='subscription' and active limit 1 \gset
insert into public.recurring_checkouts(user_id,plan_id,terms,params)
values (:'CS_REVIEW_USER', :'cs_review_plan', '{}', '{}') returning id as cs_review_attempt \gset
insert into public.memberships(user_id,plan_id,stripe_subscription_id,status,current_period_end)
values (:'CS_REVIEW_USER', :'cs_review_plan', 'sub_early_checkout', 'active', now()+interval '30 days');
select public.link_subscription_checkout(:'CS_REVIEW_USER', :'cs_review_attempt', 'sub_early_checkout');
select public.finish_recurring_checkout(:'CS_REVIEW_USER', :'cs_review_attempt');
select pg_temp.chk('an active subscription keeps the reservation until its session ID can be saved',
  exists (select 1 from public.recurring_checkouts where id=:'cs_review_attempt' and stripe_session_id is null));
select public.save_recurring_checkout(:'CS_REVIEW_USER', :'cs_review_attempt', 'cs_early_subscription');
select pg_temp.chk('saving the session links the early subscription and then releases the reservation',
  exists (select 1 from public.membership_checkout_attempts where attempt_id=:'cs_review_attempt'
    and session_id='cs_early_subscription' and subscription_id='sub_early_checkout' and status='confirmed')
  and not exists (select 1 from public.recurring_checkouts where id=:'cs_review_attempt'));

select pg_temp.as_user(:'CS_REVIEW_USER');
select pg_temp.chk('the older paid membership is not used to confirm a different session',
  public.checkout_status('membership','cs_unrelated') ->> 'status' = 'unknown');
select pg_temp.as_user(null);


-- The purchase remains refunded after its sessions are revoked, but its failed card refund is still due.
select public.start_pack_purchase(:'CS_REVIEW_USER') ->> 'id' as cs_refund_pack \gset
select amount_cents as cs_refund_pack_paid from public.pack_purchases where id=:'cs_refund_pack' \gset
select public.complete_pack_purchase(:'cs_refund_pack','pi_review_pack','cs_review_pack',:cs_refund_pack_paid,null);
select public.pack_refund_plan(:'cs_refund_pack',:'SC_ADMIN');
select public.record_pack_refund(:'cs_refund_pack',:'SC_ADMIN','re_review_pack',:cs_refund_pack_paid);
select public.record_refund_failed('re_review_pack','pi_review_pack',:cs_refund_pack_paid,'declined','{}');
select pg_temp.as_user(:'CS_REVIEW_USER');
select pg_temp.chk('the refunded pack return reports a failed card refund',
  public.checkout_status('pack','cs_review_pack')->>'status'='refund_failed');
select pg_temp.as_user(null);

\i supabase/migrations/20261220205045_grant_practice_availability_count.sql

set role authenticated;
select pg_temp.as_user(:'LF', 'aal1');
select pg_temp.chk('an ordinary signed-in player can read card availability through the counts view',
  exists (select 1 from public.practice_card_summaries(array[:'ff_practice'::uuid]) where practice_id=:'ff_practice'));
reset role;
select pg_temp.chk('the counts fix leaves TeamUp records private and grants nothing to anonymous users',
  not has_schema_privilege('authenticated','teamup','usage')
  and not has_table_privilege('authenticated','teamup.attendances','select')
  and not has_function_privilege('anon','teamup.reserved(uuid,text)','execute'));
select pg_temp.as_user(null);

\i supabase/migrations/20261221003400_pack_refund_rounding.sql

begin;
insert into public.credits (user_id, kinds, granted, note, source)
values (:'BP_T', '{bootcamp}', 2, 'Rounding test', 'pack') returning id as rounding_credit \gset
insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, credit_cents, amount_cents, status,
  payment_intent, credit_id)
values (:'BP_T', 'Rounding test', 4, 6500, 1, 6499, 'paid', 'pi_pack_rounding', :'rounding_credit')
returning id as rounding_pack \gset
select pg_temp.chk('pack refund: a one-cent credit and two unused sessions return exactly half of the total',
  (select (q ->> 'card_cents')::int = 3249 and (q ->> 'credit_cents')::int = 1
   from public.pack_refund_quote(:'rounding_pack') q));
update public.pack_purchases set credit_cents = 6499, amount_cents = 1 where id = :'rounding_pack';
select pg_temp.chk('pack refund: a one-cent card payment is not over-refunded',
  (select (q ->> 'card_cents')::int = 0 and (q ->> 'credit_cents')::int = 3250
   from public.pack_refund_quote(:'rounding_pack') q));
update public.pack_purchases set credit_cents = 6500, amount_cents = 0,
  payment_intent = null where id = :'rounding_pack';
select pg_temp.chk('pack refund: an all-credit payment returns its pro-rata share as credit',
  (select (q ->> 'card_cents')::int = 0 and (q ->> 'credit_cents')::int = 3250
   from public.pack_refund_quote(:'rounding_pack') q));

rollback;

\i supabase/migrations/20261221033000_pending_cancellation_refunds.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by)
values ('Pending cancellation refund',now()+interval '62 days',now()+interval '62 days 1 hour',
        now()-interval '1 day',now()+interval '61 days',now()+interval '61 days')
returning id as pending_refund_practice \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'pending_refund_practice', :'LF', 'field','confirmed','stripe',1500,'pi_db_pending_cancel')
returning id as pending_refund_signup \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'LF',:'pending_refund_signup','drop_in','Pending cancellation refund',1500,'pi_db_pending_cancel');
select public.cancel_signup_db(:'pending_refund_signup',:'LF');
select public.record_cancellation_refund_pending(:'pending_refund_signup',
  'pi_db_pending_cancel','re_db_pending_cancel');
select pg_temp.chk('pending cancellation reserves no ledger money and remains eligible for reconciliation',
  (select refund_status='pending' and refunded_at is null from public.signups where id=:'pending_refund_signup')
  and not exists (select 1 from public.payments where refund_for='pi_db_pending_cancel')
  and exists (select 1 from public.refunds_due(:'pending_refund_signup')));
select public.record_refund_failed('re_db_pending_cancel','pi_db_pending_cancel',1500,'declined','{}');
select public.record_refund_failed('re_db_pending_cancel','pi_db_pending_cancel',1500,'declined','{}');
select public.record_cancellation_refund_pending(:'pending_refund_signup',
  'pi_db_pending_cancel','re_db_pending_cancel');
select public.record_refund_for_intent('pi_db_pending_cancel','re_db_pending_cancel',1500);
select pg_temp.chk('a failed pending refund stays failed with no ledger activity or automatic retry',
  (select refund_status='failed' and refunded_at is null from public.signups where id=:'pending_refund_signup')
  and not exists (select 1 from public.payments where refund_for='pi_db_pending_cancel')
  and (public.cancellation_refund_status(:'pending_refund_signup','re_db_pending_cancel')->>'failed')::boolean
  and not exists (select 1 from public.refunds_due(:'pending_refund_signup')));
select pg_temp.chk('pending refund writes and failure lookups are service-only',
  not has_function_privilege('authenticated','public.record_cancellation_refund_pending(uuid,text,text)','execute')
  and not has_function_privilege('anon','public.cancellation_refund_status(uuid,text)','execute'));
rollback;


\i supabase/migrations/20261221070000_late_payment_for_cancelled_booking.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap)
values ('Late payment for a cancelled booking',now()+interval '63 days',now()+interval '63 days 1 hour',
        now()-interval '1 day',now()+interval '62 days',now()+interval '62 days',4,4)
returning id as lp_practice \gset
-- The hold lapsed and the worker cancelled it; the player booked again; then the old Checkout was paid.
insert into public.signups(practice_id,user_id,role,status,amount_cents,cancelled_at,cancel_reason)
values (:'lp_practice',:'LF','field','cancelled',1500,now(),'expired') returning id as lp_old \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'lp_practice',:'LF','goalie','pending',1500,now()+interval '10 minutes') returning id as lp_new \gset
select public.confirm_paid(:'lp_old','pi_lp_old','cs_lp_old',1500,null) as r \gset
select pg_temp.chk('a lapsed hold paid after booking again is refused as rebooked, not an error',
  not (:'r'::jsonb->>'ok')::boolean and :'r'::jsonb->>'reason' = 'rebooked'
  and (select status='cancelled' and cancel_reason='expired' from public.signups where id=:'lp_old')
  and (select status='pending' from public.signups where id=:'lp_new')
  and exists (select 1 from public.payments where stripe_id='pi_lp_old' and amount_cents=1500));
-- Without the new booking, a lapsed hold can still be paid for late while a spot is free.
update public.signups set status='cancelled',cancelled_at=now(),hold_expires_at=null,cancel_reason='withdrew' where
  id=:'lp_new';
select public.confirm_paid(:'lp_old','pi_lp_old2','cs_lp_old2',1500,null) as r \gset
select pg_temp.chk('a lapsed hold with no new booking is still accepted late while a spot is free',
  (:'r'::jsonb->>'ok')::boolean
  and (select status='confirmed' and stripe_payment_intent='pi_lp_old2' from public.signups where id=:'lp_old'));
-- Paid, cancelled with a refund owed, then a second Checkout for the same booking was paid.
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'lp_practice',:'U1','field','confirmed','stripe',1500,'pi_lp_first') returning id as lp_paid \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'U1',:'lp_paid','drop_in','Late payment test',1500,'pi_lp_first');
select public.cancel_signup_db(:'lp_paid',:'U1');
select public.confirm_paid(:'lp_paid','pi_lp_second','cs_lp_second',1500,null) as r \gset
select pg_temp.chk('a second payment for a cancelled booking is refused and keeps the refund owed on the first',
  not (:'r'::jsonb->>'ok')::boolean and :'r'::jsonb->>'reason' = 'cancelled'
  and (select status='cancelled' and stripe_payment_intent='pi_lp_first' from public.signups where id=:'lp_paid')
  and (select payment_intent='pi_lp_first' and amount_cents=1500 from public.refunds_due(:'lp_paid')));
-- Withdrawn before paying, then the open Checkout was paid.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'lp_practice',:'U1','goalie','pending',1500,now()+interval '10 minutes') returning id as lp_withdrew \gset
select public.cancel_signup_db(:'lp_withdrew',:'U1');
select public.confirm_paid(:'lp_withdrew','pi_lp_withdrew','cs_lp_withdrew',1500,null) as r \gset
select pg_temp.chk('a payment for a withdrawn booking is refused, not booked',
  (:'r'::jsonb->>'reason') = 'cancelled'
  and (select status='cancelled' from public.signups where id=:'lp_withdrew'));

-- A late payment uses the credit that was returned when the original hold expired.
-- The history and attendance views both omit rows still marked as expired.
\set LP_CREDIT_USER f7000000-0000-0000-0000-000000000001
insert into auth.users(id,email,raw_user_meta_data)
values (:'LP_CREDIT_USER','late.payment.credit@x.com','{"full_name":"Late Payment"}');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Late payment credit attendance',now()-interval '1 hour',now()+interval '1 hour',
        now()-interval '1 day',now()-interval '2 hours',now()-interval '2 hours',2,1,1500)
returning id as lp_credit_practice \gset
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Late payment owed credit',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',2,1,1500)
returning id as lp_owed_practice \gset
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'LP_CREDIT_USER',500,'Late payment credit test');
select pg_temp.as_user(null);
insert into public.signups(practice_id,user_id,role,status,amount_cents,credit_cents,hold_expires_at)
values (:'lp_credit_practice',:'LP_CREDIT_USER','field','pending',1000,500,now()-interval '1 minute')
returning id as lp_credit_signup \gset
insert into public.account_credit(user_id,cents,reason,signup_id,note)
values (:'LP_CREDIT_USER',-500,'used',:'lp_credit_signup','Late payment credit test');
update public.signups set status='cancelled',cancelled_at=now(),cancel_reason='expired'
where id=:'lp_credit_signup';
select pg_temp.chk('expiry returned the credit and restored the full price',
  (select amount_cents=1500 and credit_cents=0
    and cancel_reason='expired' from public.signups where id=:'lp_credit_signup')
  and public.account_balance(:'LP_CREDIT_USER')=500);
select public.confirm_paid(:'lp_credit_signup','pi_lp_credit','cs_lp_credit',1000,null) as r \gset
select pg_temp.chk('late card payment re-debits returned credit and removes only the expiry marker',
  (:'r'::jsonb->>'ok')::boolean
  and (select status='confirmed' and amount_cents=1000 and credit_cents=500 and cancel_reason is null
       from public.signups where id=:'lp_credit_signup')
  and public.account_balance(:'LP_CREDIT_USER')=0
  and exists (select 1 from public.account_credit where signup_id=:'lp_credit_signup' and reason='used'
    and cents=-500));
select pg_temp.chk('late paid expired booking appears in both history and attendance',
  exists (select 1 from jsonb_array_elements(public.history_for(:'LP_CREDIT_USER'::uuid)->'sessions') h
          where h->>'venue'='Late payment credit attendance' and h->>'status'='came')
  and exists (select 1 from public.attendance_sessions(now()-interval '1 day') a
              where a.session_key='app:'||:'lp_credit_practice' and a.came=1
                and a.people @> array['u:'||:'LP_CREDIT_USER']));

-- Paying a coach-added owed signup must also reconcile available account credit.
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'LP_CREDIT_USER',500,'Late owed payment credit test');
select pg_temp.as_user(null);
insert into public.signups(practice_id,user_id,role,status,amount_cents,owed_since)
values (:'lp_owed_practice',:'LP_CREDIT_USER','field','confirmed',1500,now())
returning id as lp_owed_signup \gset
select public.confirm_paid(:'lp_owed_signup','pi_lp_owed','cs_lp_owed',1000,null) as r \gset
select pg_temp.chk('payment of an owed signup reconciles credit before recording the card amount',
  (:'r'::jsonb->>'ok')::boolean and (:'r'::jsonb->>'owed')::boolean
  and (select paid_via='stripe' and amount_cents=1000 and credit_cents=500 and owed_since is null
       from public.signups where id=:'lp_owed_signup')
  and public.account_balance(:'LP_CREDIT_USER')=0);
rollback;


\i supabase/migrations/20261221071000_claim_respects_waitlist.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Lapsed hold and a waitlist',now()+interval '64 days',now()+interval '64 days 1 hour',
        now()-interval '1 day',now()+interval '63 days',now()+interval '63 days',1,1,1500)
returning id as wl_practice \gset
-- Lena's field hold lapsed before the worker ran, Lou waits for field, then Lena books goalie instead.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'wl_practice',:'LB_P','field','pending',1500,now()-interval '1 minute',now()-interval '20 minutes')
returning id as wl_lapsed \gset
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'wl_practice',:'LB_Q','field','waitlist',now()-interval '10 minutes') returning id as wl_waiting \gset
select pg_temp.as_user(:'LB_P');
select status as wl_goalie from public.claim_spot(:'wl_practice','goalie') \gset
reset role;
select pg_temp.chk('a claim that cancels the claimer''s own lapsed hold moves the waitlist up into that spot',
  :'wl_goalie' = 'pending'
  and (select status='cancelled' and cancel_reason='expired' from public.signups where id=:'wl_lapsed')
  and (select status='pending' and hold_expires_at > now() from public.signups where id=:'wl_waiting'));

insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Lapsed hold, someone waiting, a new claim',now()+interval '65 days',now()+interval '65 days 1 hour',
        now()-interval '1 day',now()+interval '64 days',now()+interval '64 days',1,1,1500)
returning id as wl_practice2 \gset
-- Someone else's field hold lapsed before the worker ran, Lou waits for field, then Lena claims field.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'wl_practice2',:'LF','field','pending',1500,now()-interval '1 minute',now()-interval '20 minutes');
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'wl_practice2',:'LB_Q','field','waitlist',now()-interval '10 minutes') returning id as wl_waiting2 \gset
select pg_temp.as_user(:'LB_P');
select status as wl_new from public.claim_spot(:'wl_practice2','field') \gset
reset role;
select pg_temp.chk('a new claim does not take a lapsed hold''s spot ahead of the waitlist',
  :'wl_new' = 'waitlist' and (select status='pending' from public.signups where id=:'wl_waiting2'));
rollback;

\i supabase/migrations/20261221090000_credit_on_covered_holds_and_discounts.sql

-- Found by the generated booking sequences: account credit on a hold that a new membership then covers, and a
-- discount paid partly or wholly with account credit.
begin;
\set MA 2026c000-0000-0000-0000-0000000000a1
\set DC 2026c000-0000-0000-0000-0000000000a2
\set DCODE 2026c000-0000-0000-0000-0000000000c2
insert into auth.users (id, email, raw_user_meta_data) values
  (:'MA', 'mia.activate@x.com', '{"full_name":"Mia Activate"}'), (:'DC', 'dev.code@x.com', '{"full_name":"Dev Code"}');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Credit, then a membership',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',5,1,1500)
returning id as ma_practice \gset
insert into public.account_credit (user_id, cents, reason, note) values (:'MA', 500, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'ma_practice',:'MA','field','pending',1500,now()+interval '30 minutes') returning id as ma_hold \gset
select public.use_account_credit(:'ma_hold');
insert into public.memberships (user_id, plan_id, status, current_period_end, source)
values (:'MA', '11111111-1111-1111-1111-111111111111', 'active', now() + interval '90 days', 'stripe');
select public.membership_activated(:'MA');
select pg_temp.chk('a hold that a new membership covers gives back the account credit put toward it',
  (select status='confirmed' and paid_via='membership' and amount_cents=0 and credit_cents=0
   from public.signups where id=:'ma_hold')
  and public.account_balance(:'MA')=500);

insert into public.discount_codes (id, code, percent_off, for_practices, max_uses)
values (:'DCODE', 'SEQTWENTY', 20, true, 5);
update public.profiles set discount_code_id = :'DCODE' where id = :'DC';
insert into public.account_credit (user_id, cents, reason, note) values (:'DC', 500, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'ma_practice',:'DC','field','pending',1200,now()+interval '30 minutes') returning id as dc_part \gset
select public.use_account_credit(:'dc_part');
select pg_temp.chk('a discounted hold keeps its code when account credit pays part of it',
  (select amount_cents=700 and credit_cents=500 and discount_code_id=:'DCODE' from public.signups where id=:'dc_part'));
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('A discount paid with credit',now()+interval '67 days',now()+interval '67 days 1 hour',
        now()-interval '1 day',now()+interval '66 days',now()+interval '66 days',5,1,1500)
returning id as dc_practice \gset
insert into public.account_credit (user_id, cents, reason, note) values (:'DC', 1200, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'dc_practice',:'DC','field','pending',1200,now()+interval '30 minutes') returning id as dc_whole \gset
select public.use_account_credit(:'dc_whole');
select pg_temp.chk('a discounted booking paid wholly with account credit keeps its code and counts as a use',
  (select status='confirmed' and paid_via='credit_account' and credit_cents=1200 and discount_code_id=:'DCODE'
   from public.signups where id=:'dc_whole')
  and public.code_uses(:'DCODE')=2);
rollback;

\i supabase/migrations/20261221095000_usaw_warning_no_trial.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('USA Water Polo renewal wording',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',1,1,1500)
returning id as uw_practice \gset
update public.profiles set usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'U1';
select pg_temp.chk('the USA Water Polo expiry warning says to renew, with no trial (trials are for new players only)',
  public.usaw_warning(:'U1', :'uw_practice')
    = 'Your USA Water Polo membership expires before this practice. Renew it before then so you''re covered.');
rollback;
-- ---- Pacific day and month boundaries ----------------------------------------------------------------------------
-- The database runs in UTC, so from 4 or 5 PM Pacific its date is already tomorrow, and in a month's last evening its
-- month is already next month. Each rule below must use the Pacific date. The times sit on either side of that line, so
-- a rule that used the UTC date would fail whatever time of day the test runs.
begin;
\set BM '2027d000-0000-0000-0000-0000000000b1'
\set BLATE '2027d000-0000-0000-0000-0000000000a1'
\set BNEXT '2027d000-0000-0000-0000-0000000000a2'
insert into auth.users (id, email, raw_user_meta_data) values (:'BM', 'boundary@x.com', '{"full_name":"Bea Boundary"}');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'BLATE', 'MLK Pool', timestamptz '2027-01-31 20:00-08', timestamptz '2027-01-31 21:30-08', 10, 2,
   now() - interval '1 hour', timestamptz '2027-01-31 17:00-08'),
 (:'BNEXT', 'MLK Pool', timestamptz '2027-02-01 07:00-08', timestamptz '2027-02-01 08:30-08', 10, 2,
   now() - interval '1 hour', timestamptz '2027-02-01 04:00-08');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'BLATE', :'BM', 'field',
  'confirmed', 'membership');
select pg_temp.chk('boundary: a member''s 8 PM practice on Jan 31 counts toward January, not February',
  public.membership_used(:'BM', timestamptz '2027-01-15 12:00-08') = 1
  and public.membership_used(:'BM', timestamptz '2027-02-01 07:00-08') = 0);

insert into public.membership_pauses (user_id, starts_on, ends_on, note) values (:'BM', date '2027-01-31',
  date '2027-01-31', 'boundary');
select pg_temp.chk('boundary: a pause for Jan 31 covers 8 PM that evening, and not 8 PM the evening before',
  public.paused_on(:'BM', timestamptz '2027-01-31 20:00-08') and not public.paused_on(:'BM',
    timestamptz '2027-01-30 20:00-08'));

insert into public.discount_codes (id, code, percent_off, starts_on, ends_on, for_practices)
  values ('2027d000-0000-0000-0000-0000000000c1', 'BOUNDARY', 10, date '2027-01-31', date '2027-01-31', true);
select pg_temp.chk('boundary: a code for Jan 31 works at 8 PM that evening, and not at 8 PM the evening before',
  public.code_live_at((select c from public.discount_codes c where code = 'BOUNDARY'),
    timestamptz '2027-01-31 20:00-08')
  and not public.code_live_at((select c from public.discount_codes c where code = 'BOUNDARY'),
    timestamptz '2027-01-30 20:00-08'));

insert into public.credits (user_id, kinds, granted, note, expires_on) values (:'BM', '{practice}', 1, 'boundary',
  date '2027-01-31');
select pg_temp.chk('boundary: a credit expiring Jan 31 still pays for an 8 PM practice that day, not one the next'
    ' morning',
  public.credit_for(:'BM', 'practice', timestamptz '2027-01-31 20:00-08') is not null
  and public.credit_for(:'BM', 'practice', timestamptz '2027-02-01 07:00-08') is null);

update public.profiles set usaw_expires = date '2027-01-31' where id = :'BM';
select pg_temp.chk('boundary: USA Water Polo cover ending Jan 31 covers an 8 PM practice that day, not one the next'
    ' morning',
  public.usaw_warning(:'BM', :'BLATE') is null and public.usaw_warning(:'BM', :'BNEXT') is not null);

select pg_temp.chk('boundary: an 8 PM practice is labelled with its Pacific day',
  public.fmt_when(timestamptz '2027-01-31 20:00-08') like 'Sun Jan 31,%'
  and public.session_label(:'BLATE') like '%Jan 31%');
rollback;

\i supabase/migrations/20261221120000_usawp_import.sql

-- USA Water Polo import: staging, date and number cleaning, duplicate folding. Made-up people only.
begin;
select pg_temp.as_user(:'D');
select pg_temp.fails('usawp: staging refuses a file without the member number column',
  $q$select public.coach_usawp_stage('x.csv',
    '[{"First Name":"A","Last Name":"B","Date of Birth":"01/02/2000","Individual Membership Exp'
      ' Date":"12/31/2027"}]'::jsonb)$q$,
  'Individual Membership Memb No.');
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: staging is coaches only',
  $q$select public.coach_usawp_stage('x.csv', '[]'::jsonb)$q$, 'Coaches only.');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('first.csv',
  '[{"First Name":"Zed","Last Name":"Nomber","Date of Birth":"1/2/1990","Individual Membership Memb No.":" ",'
    '"Individual Membership Exp Date":""}]'::jsonb) as r0 \gset
select public.coach_usawp_stage('june.csv', $j$[
  {"First Name":"Zed","Last Name":"Nomber","Date of Birth":"1/2/1990","Gender":"Male",
   "Individual Membership Memb No.":"","Individual Membership Exp Date":"","Individual Membership Status":""},
  {"First Name":"Ana","Last Name":"Fold","Date of Birth":"03/04/1995","Gender":"Female",
   "Individual Membership Memb No.":" 111111 ","Individual Membership Exp Date":"12/31/2025",
   "Individual Membership Status":"Lapsed"},
  {"First Name":" ana ","Last Name":"Fold","Date of Birth":"03/04/1995","Individual Membership Memb No.":"222222",
   "Individual Membership Exp Date":"2027-01-31","Individual Membership Status":"Current"},
  {"First Name":"Bo","Last Name":"Dates","Date of Birth":"2/9/1988","Individual Membership Memb No.":"333333",
   "Individual Membership Exp Date":"1/24/2027"},
  {"First Name":"Cy","Last Name":"Iso","Date of Birth":"1988-02-10","Individual Membership Memb No.":"444444",
   "Individual Membership Exp Date":"2027-01-24"}
]$j$::jsonb) as r1 \gset
select (:'r1'::jsonb #>> '{run,id}') as run1 \gset
select pg_temp.chk('usawp: rows with no member number are counted, not matched',
  (:'r1'::jsonb -> 'counts' ->> 'no_number')::int = 1
  and (select count(*) = 4 from usawp.run_people where run_id = :'run1'::uuid));
select pg_temp.chk('usawp: two rows for one person fold into one, keeping the later expiry',
  (select count(*) = 1 and bool_and(numbers = '{222222,111111}' and expires = date '2027-01-31' and status = 'Current')
   from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Fold'));
select pg_temp.chk('usawp: dates parse from MM/DD/YYYY, M/D/YYYY and YYYY-MM-DD',
  usawp.parse_date('01/24/2027') = date '2027-01-24' and usawp.parse_date('1/24/2027') = date '2027-01-24'
  and usawp.parse_date('2027-01-24') = date '2027-01-24' and usawp.parse_date('1/24/2027 0:00') = date '2027-01-24'
  and usawp.parse_date('01/24/2027 12:30:00') = date '2027-01-24' and usawp.parse_date('') is null
    and usawp.parse_date(null) is null
  and (select birthday = date '1988-02-09'
    and expires = date '2027-01-24' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Dates')
  and (select birthday = date '1988-02-10'
    and expires = date '2027-01-24' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Iso'));
select pg_temp.chk('usawp: member numbers are trimmed',
  (select numbers = '{333333}' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Dates')
  and not exists (select 1 from usawp.run_people where run_id = :'run1'::uuid
    and exists (select 1 from unnest(numbers) n where n <> trim(n))));
select pg_temp.chk('usawp: gender is never stored',
  not exists (select 1 from information_schema.columns where table_schema = 'usawp' and column_name ilike '%gender%')
  and not exists (select 1 from usawp.runs where summary::text ilike '%gender%')
  and not exists (select 1 from usawp.run_people where to_jsonb(run_people)::text ilike '%male%'));
select pg_temp.chk('usawp: staging a new run supersedes the earlier staged one',
  (select status = 'superseded' from usawp.runs where id = (:'r0'::jsonb #>> '{run,id}')::uuid)
  and (select status = 'staged' from usawp.runs where id = :'run1'::uuid));
select pg_temp.fails('usawp: the tables are closed to the browser', 'select * from usawp.run_people',
  'permission denied');
rollback;

-- Players cannot change their own membership status.
begin;
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: a player cannot update their own membership status',
  $q$update public.profiles set usaw_status = 'Current' where id = auth.uid()$q$, 'permission denied');
rollback;

-- USA Water Polo import test helpers (session-wide, used by the matching and apply blocks).
create function pg_temp.acct(p_id uuid, p_first text, p_last text, p_bday date,
  p_num text default null) returns void language plpgsql as $$
begin
  insert into auth.users (id, email, raw_user_meta_data) values (p_id, lower(p_first || p_last) || '@x.com', '{}');
  update public.profiles set first_name = p_first, last_name = p_last, birthday = p_bday,
    usaw_number = p_num where id = p_id;
end $$;
create function pg_temp.tc(p_name text, p_bday date, p_num text default null, p_exp date default null,
  p_status text default null,
                           p_pron text default null, p_other text[] default '{}',
                             p_linked uuid default null) returns uuid language sql as $$
  insert into teamup.customers (email, name, birthday, usaw_number, usaw_expires, usaw_status, pronouns, other_names,
    linked_user)
  values (lower(replace(p_name, ' ', '')) || coalesce(p_num, '') || random()::text || '@x.com', p_name, p_bday, p_num,
    p_exp, p_status, p_pron, p_other, p_linked)
  returning id $$;
create function pg_temp.xr(p_first text, p_last text, p_dob text, p_num text, p_exp text default '',
  p_status text default 'Current', p_pron text default '')
returns jsonb language sql as $$
  select jsonb_build_object('First Name', p_first, 'Last Name', p_last, 'Date of Birth', p_dob,
    'Individual Membership Memb No.', p_num,
    'Individual Membership Exp Date', p_exp, 'Individual Membership Status', p_status, 'Gender Pronouns', p_pron) $$;
create function pg_temp.mp(p_last text, out o text, out rsn text, out ncand int) language sql as $$
  select outcome, reason, coalesce(jsonb_array_length(candidates), 0)
  from usawp.run_people where run_id = (select id from usawp.runs where status = 'staged') and last_name = p_last $$;
grant execute on function pg_temp.acct(uuid, text, text, date, text), pg_temp.tc(text, date, text, date, text, text,
  text[], uuid),
  pg_temp.xr(text, text, text, text, text, text, text), pg_temp.mp(text) to public;

-- USA Water Polo import: matching. Made-up people only.
begin;
select pg_temp.tc('Nicholas Numa', null, '111111');
select pg_temp.tc('Ben Bday', date '1990-05-05');
select pg_temp.tc('Cy Differ', date '1991-01-01', '999999');
select pg_temp.tc('Christopher Fname', date '1992-07-08');
select pg_temp.tc('Nora Nameonly', null);
select pg_temp.tc('Bea Bdiff', date '1994-02-02');
select pg_temp.tc('Sam Several', date '1995-04-04');
select pg_temp.tc('Sam Several', date '1995-04-04');
select pg_temp.tc('Shay Shared', date '1996-06-06');
select pg_temp.acct('a1000000-0000-0000-0000-000000000001', 'Lin', 'Linked', date '1997-07-07');
select pg_temp.tc('Lin Linked', date '1997-07-07', null, null, null, null, '{}',
  'a1000000-0000-0000-0000-000000000001');
select pg_temp.acct('a1000000-0000-0000-0000-000000000002', 'Cleo', 'Closed', date '1998-08-08');
update public.profiles set closed_at = now() where id = 'a1000000-0000-0000-0000-000000000002';
select pg_temp.tc('Una Unchanged', date '1999-09-09', '123123', date '2027-01-24', 'Current', 'she/her');
select pg_temp.tc('Fay Folded', date '2002-02-02', '818181');
select pg_temp.tc('Otto Othername', date '2003-03-03', null, null, null, null, array['Otis Alias']);
-- remembered answers: a confirmation, a confirmation where the player typed another number, a rejection
select pg_temp.tc('Remy Remembered', null) as remy \gset
select pg_temp.tc('Con Confirmed', date '2000-01-01', '424242') as con \gset
select pg_temp.tc('Rex Rejected', date '2001-01-01') as rex \gset
insert into usawp.answers (customer_id, member_number, answer) values
  (:'remy', '616161', 'same'), (:'con', '515151', 'same'), (:'rex', '626262', 'not_same');

select pg_temp.as_user(:'D');
select public.coach_usawp_stage('match.csv', jsonb_build_array(
  pg_temp.xr('Nick', 'Numa', '2/2/1985', '111111', '1/24/2027', 'Unpaid'),
  pg_temp.xr('Ben', 'Bday', '5/5/1990', '222222', '2027-02-01', 'Current', 'They/them/theirs/themselves'),
  pg_temp.xr('Cy', 'Differ', '1/1/1991', '333333', '3/3/2027'),
  pg_temp.xr('Chris', 'Fname', '07/08/1992', '444444'),
  pg_temp.xr('Nora', 'Nameonly', '1/1/1993', '555555'),
  pg_temp.xr('Bea', 'Bdiff', '3/3/1994', '666666'),
  pg_temp.xr('Sam', 'Several', '4/4/1995', '777777'),
  pg_temp.xr('Shay', 'Shared', '6/6/1996', '888881'),
  pg_temp.xr('Shea', 'Shared', '6/6/1996', '888882'),
  pg_temp.xr('Lin', 'Linked', '7/7/1997', '888888'),
  pg_temp.xr('Cleo', 'Closed', '8/8/1998', '999991'),
  pg_temp.xr('Nobody', 'Nowhere', '1/1/1980', '999992', '1/1/2027', 'Action Required'),
  pg_temp.xr('Una', 'Unchanged', '9/9/1999', '123123', '1/24/2027', 'Current', 'She/her/hers/herself'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '818181', '1/1/2026'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '828282', '1/1/2027'),
  pg_temp.xr('Otis', 'Alias', '3/3/2003', '838383'),
  pg_temp.xr('Ray', 'Other', '1/1/1970', '616161', '', 'Invalid'),
  pg_temp.xr('Con', 'Confirmed', '1/1/2000', '515151', '5/5/2027', 'Unpaid'),
  pg_temp.xr('Rex', 'Rejected', '1/1/2001', '626262'),
  pg_temp.xr('Bad', 'Dates', 'garbage', '848484', '13/45/2027'),
  pg_temp.xr('Good', 'Dates', '', '858585', '1/24/2027 0:00'))) as _ \gset
select id as mrun from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp: same member number is sure',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Numa')));
select pg_temp.chk('usawp: same name and birthday is sure',
  (select o = 'fill' and rsn = 'name_birthday' from pg_temp.mp('Bday')));
select pg_temp.chk('usawp: same name and birthday but another valid number needs a check',
  (select o = 'review' and rsn = 'number_differs' from pg_temp.mp('Differ')));
select pg_temp.chk('usawp: different first name, same last name and birthday needs a check',
  (select o = 'review' and rsn = 'first_name_differs' from pg_temp.mp('Fname')));
select pg_temp.chk('usawp: name only when the record has no birthday needs a check',
  (select o = 'review' and rsn = 'name_only' from pg_temp.mp('Nameonly')));
select pg_temp.chk('usawp: same name, different birthday needs a check',
  (select o = 'review' and rsn = 'birthday_differs' from pg_temp.mp('Bdiff')));
select pg_temp.chk('usawp: two candidates needs a check listing both',
  (select o = 'review' and rsn = 'several' and ncand = 2 from pg_temp.mp('Several')));
select pg_temp.chk('usawp: one record wanted by two export people sends both to review',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record')
   from usawp.run_people where run_id = :'mrun' and last_name = 'Shared'));
select pg_temp.chk('usawp: a TeamUp person linked to an account matches as the account',
  (select o = 'fill' and rsn = 'name_birthday' and ncand = 1 from pg_temp.mp('Linked'))
  and (select candidates -> 0 ->> 'kind' = 'account'
    and (candidates -> 0 ->> 'id')::uuid = 'a1000000-0000-0000-0000-000000000001'
       from usawp.run_people where run_id = :'mrun' and last_name = 'Linked'));
select pg_temp.chk('usawp: a closed account is never a candidate', (select o = 'none' from pg_temp.mp('Closed')));
select pg_temp.chk('usawp: no candidate means no match', (select o = 'none' and ncand = 0 from pg_temp.mp('Nowhere')));
select pg_temp.chk('usawp: an unchanged sure match is no_change',
  (select o = 'no_change' and rsn = 'number' from pg_temp.mp('Unchanged')));
select pg_temp.chk('usawp: a folded older number on the record matches and is replaced by the kept number',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Folded'))
  and (select candidates -> 0 -> 'would_fill' ? 'usaw_number' from usawp.run_people where run_id = :'mrun'
    and last_name = 'Folded'));
select pg_temp.chk('usawp: TeamUp other names are searched',
  (select o = 'fill' and rsn = 'name_birthday' from pg_temp.mp('Alias')));
select pg_temp.chk('usawp: a remembered confirmation is sure whatever the name',
  (select o = 'fill' and rsn = 'remembered' and ncand = 1 from pg_temp.mp('Other'))
  and (select e -> 'candidates' -> 0 ->> 'answer' = 'same' from
    jsonb_array_elements(public.coach_usawp_preview(:'mrun'::uuid) -> 'fill') e
       where e ->> 'last_name' = 'Other'));
select pg_temp.chk('usawp: a confirmed match whose record holds another valid number changes nothing',
  (select o = 'no_change' and rsn = 'number_differs' from pg_temp.mp('Confirmed'))
  and (select candidates -> 0 -> 'would_fill' = '[]'::jsonb from usawp.run_people where run_id = :'mrun'
    and last_name = 'Confirmed'));
select pg_temp.chk('usawp: a remembered rejection removes the candidate',
  (select o = 'none' from pg_temp.mp('Rejected')));
select pg_temp.chk('usawp: would_fill lists the number, expiry, birthday, pronouns and status that would change',
  (select candidates -> 0 -> 'would_fill' = '["usaw_number","usaw_expires","pronouns","usaw_status"]'::jsonb
   from usawp.run_people where run_id = :'mrun' and last_name = 'Bday')
  and (select candidates -> 0 -> 'would_fill' = '["usaw_expires","birthday","usaw_status"]'::jsonb
   from usawp.run_people where run_id = :'mrun' and last_name = 'Numa'));
select pg_temp.chk('usawp: pronouns map to the app options',
  usawp.map_pronouns('He/him/his/himself') = 'he/him' and usawp.map_pronouns('She/her/hers/herself') = 'she/her'
  and usawp.map_pronouns('They/them/theirs/themselves') = 'they/them'
  and usawp.map_pronouns('Ze/Hir/Zir/Hirs/Zirs/Hirself/Zirself') is null
  and usawp.map_pronouns('Xe/xem') is null and usawp.map_pronouns('') is null);
select pg_temp.chk('usawp: unparseable birthday or expiry is counted',
  (select bad_dates = 2 from usawp.run_people where run_id = :'mrun' and last_name = 'Dates' and first_name = 'Bad')
  and (select bad_dates = 0 from usawp.run_people where run_id = :'mrun' and last_name = 'Dates'
    and first_name = 'Good')
  and (select expires = date '2027-01-24' from usawp.run_people where run_id = :'mrun' and last_name = 'Dates'
    and first_name = 'Good')
  and (public.coach_usawp_preview(:'mrun'::uuid) -> 'counts' ->> 'bad_dates')::int = 1);
select pg_temp.chk('usawp: the preview counts and lists each outcome',
  (select (v -> 'counts' ->> 'fill')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
    and outcome = 'fill')
      and (v -> 'counts' ->> 'review')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
        and outcome = 'review')
      and (v -> 'counts' ->> 'none')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
        and outcome = 'none')
      and (v -> 'counts' ->> 'no_change')::int = 2
      and jsonb_array_length(v -> 'review') = (v -> 'counts' ->> 'review')::int
      and jsonb_array_length(v -> 'fill') = (v -> 'counts' ->> 'fill')::int
      and jsonb_array_length(v -> 'none') = (v -> 'counts' ->> 'none')::int
      and v -> 'review' -> 0 ? 'candidates' and v -> 'fill' -> 0 ? 'numbers'
   from (select public.coach_usawp_preview(:'mrun'::uuid) as v) x));
select pg_temp.chk('usawp: needs_action lists Action Required, Unpaid and Invalid players who have a sure match',
  (select (v -> 'counts' ->> 'needs_action')::int = 2
      and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') = array['Numa',
        'Other'] from jsonb_array_elements(v -> 'needs_action') e)
   from (select public.coach_usawp_preview(:'mrun'::uuid) as v) x));

-- answers given after staging show up live in the preview
select pg_temp.tc('Dan Duo', date '2004-04-04') as duo1 \gset
select pg_temp.tc('Dan Duo', date '2004-04-04') as duo2 \gset
select pg_temp.tc('Ari Askme', null, null, null, null) as askme \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('live.csv', jsonb_build_array(
  pg_temp.xr('Dan', 'Duo', '4/4/2004', '171717'),
  pg_temp.xr('Ari', 'Askme', '1/1/1981', '181818', '', 'Action Required'),
  pg_temp.xr('Bo', 'Nobody', '1/1/1982', '191919', '', 'Unpaid'))) as _ \gset
select id as lrun from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: before any answer, no candidate has one and the card is not needs_action',
  (select bool_and(e ->> 'answer' is null) from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) ->
    'review') r, jsonb_array_elements(r -> 'candidates') e)
  and (public.coach_usawp_preview(:'lrun'::uuid) -> 'counts' ->> 'needs_action')::int = 0);
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'duo1', '171717', 'not_same', now() - interval '2 minutes'),
  (:'duo2', '171717', 'same', now() - interval '1 minute'),
  (:'askme', '181818', 'same', now() - interval '1 minute');
select pg_temp.chk('usawp: a two-candidate card shows each candidate its own answer, and the person has same',
  (select (select array_agg(e ->> 'answer' order by e ->> 'answer') from jsonb_array_elements(r -> 'candidates') e) =
    array['not_same', 'same']
      and r ->> 'answer' = 'same'
   from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r ->> 'last_name' = 'Duo'));
select pg_temp.chk('usawp: a same-answered Action Required review person is in needs_action; answered cards stay in'
    ' review',
  (select array_agg(e ->> 'last_name') = array['Askme'] from
    jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'needs_action') e)
  and (select count(*) = 2 from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r
    ->> 'last_name' in ('Duo', 'Askme')));
insert into usawp.answers (customer_id, member_number, answer, answered_at) values (:'askme', '181818', 'not_same',
  now());
select pg_temp.chk('usawp: the latest answer wins, and a not_same card stays in review showing it',
  (select r ->> 'answer' = 'not_same' and r -> 'candidates' -> 0 ->> 'answer' = 'not_same'
   from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r ->> 'last_name' = 'Askme')
  and (public.coach_usawp_preview(:'lrun'::uuid) -> 'counts' ->> 'needs_action')::int = 0);
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: the preview is coaches only',
  format($q$select public.coach_usawp_preview(%L::uuid)$q$, :'mrun'), 'Coaches only.');
rollback;

-- USA Water Polo import: answers and apply. Made-up people only.
begin;
create function pg_temp.pn(p_run uuid, p_last text) returns int language sql as $$
  select person from usawp.run_people where run_id = p_run and last_name = p_last $$;
create function pg_temp.cu(p_id uuid) returns teamup.customers language sql as $$ select * from teamup.customers where
  id = p_id $$;
grant execute on function pg_temp.pn(uuid, text), pg_temp.cu(uuid) to public;
\set F a3000000-0000-0000-0000-000000000001
\set K a3000000-0000-0000-0000-000000000002
select pg_temp.acct(:'F', 'Fia', 'Fill', null);
select pg_temp.acct(:'K', 'Bea', 'Keep', date '1991-01-01', '700006');
\set AR a3000000-0000-0000-0000-000000000003
select pg_temp.acct(:'AR', 'Ace', 'Action', date '1977-07-07');
-- the test kit fills every new profile; blank what these players haven't given
update public.profiles set usaw_expires = null, pronouns = null where id = :'F';
update public.profiles set usaw_expires = null where id = :'AR';
update public.profiles set usaw_expires = null, pronouns = 'she/her', gender = 'woman',
  profile_confirmed_at = '2026-12-01 10:00+00' where id = :'K';
select coalesce(profile_confirmed_at::text, '-') as fia_pc, coalesce(gender,
  '-') as fia_gender from public.profiles where id = :'F' \gset
select pg_temp.tc('Una One', date '1990-01-01', '1') as una \gset
select pg_temp.tc('Fay Folded', date '2002-02-02', '818181') as fay \gset
select pg_temp.tc('Lou Later', date '1984-04-04', '700004', date '2027-01-01') as lou \gset
select pg_temp.tc('Ed Earlier', date '1985-05-05', '700005', date '2027-12-31') as ed \gset
select pg_temp.tc('Sid Same', date '1986-06-06', '700007', date '2027-01-24', 'Current', 'he/him') as sid \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'sid';
select pg_temp.tc('Pat Pron', date '1987-07-07', '700008') as pat \gset
select pg_temp.tc('Christopher Fname', date '1992-07-08') as chris \gset
select pg_temp.tc('Nora Nameonly', null) as nora \gset
select pg_temp.tc('Sam Several', date '1995-04-04') as sam1 \gset
select pg_temp.tc('Sam Several', date '1995-04-04') as sam2 \gset
select pg_temp.tc('Gilbert Gemini', date '1996-06-06') as gil \gset
select pg_temp.tc('Bea Bdiff', date '1994-02-02') as bdiff \gset
select pg_temp.tc('Con Confirmed', date '2000-01-01', '424242', date '2026-01-01', 'Unpaid') as con \gset
select pg_temp.tc('Cy Differ', date '1991-01-01', '999999') as cy \gset
select pg_temp.tc('Remy Remembered', null) as remy \gset
select pg_temp.tc('Tim Trim', date '1975-05-05', ' 700020 ') as tim \gset
select pg_temp.tc('Val Valid', date '1976-06-06', ' 700021 ') as val \gset
select pg_temp.tc('Dee Dupe', date '1978-08-08', '700030') as dee \gset
insert into usawp.answers (profile_id, customer_id, member_number, answer) values
  (:'F', null, '700001', 'same'), (null, :'con', '515151', 'same'), (null, :'remy', '616161', 'same');
insert into usawp.roster (member_number, first_name) values ('900000', 'Old');

select jsonb_build_array(
  pg_temp.xr('Fia', 'Fill', '5/15/1985', '700001', '12/31/2027', '', 'She/her/hers/herself') || '{"Gender":"Female"}',
  pg_temp.xr('Una', 'One', '1/1/1990', '700002', '1/24/2027', 'Lapsed'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '818181', '1/1/2026', 'Lapsed'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '828282', '1/1/2027', 'Current'),
  pg_temp.xr('Lou', 'Later', '4/4/1984', '700004', '6/30/2027', 'Action Required'),
  pg_temp.xr('Ed', 'Earlier', '5/5/1985', '700005', '1/31/2027', 'Unpaid'),
  pg_temp.xr('Bea', 'Keep', '2/2/1992', '700006', '12/31/2027', 'Invalid',
    'They/them/theirs/themselves') || '{"Gender":"Male"}',
  pg_temp.xr('Sid', 'Same', '6/6/1986', '700007', '1/24/2027', 'Current', 'He/him/his/himself'),
  pg_temp.xr('Pat', 'Pron', '7/7/1987', '700008', '', 'Current', 'Xe/xem'),
  pg_temp.xr('Chris', 'Fname', '07/08/1992', '444444', '3/3/2027', 'Action Required'),
  pg_temp.xr('Nora', 'Nameonly', '1/1/1993', '555555'),
  pg_temp.xr('Sam', 'Several', '4/4/1995', '777777'),
  pg_temp.xr('Gil', 'Gemini', '6/6/1996', '700011', '1/1/2026'),
  pg_temp.xr('Gil', 'Gemini', '6/6/1996', '700012', '1/1/2027'),
  pg_temp.xr('Bea', 'Bdiff', '3/3/1994', '666666'),
  pg_temp.xr('Con', 'Confirmed', '1/1/2000', '515151', '5/5/2027', 'Current'),
  pg_temp.xr('Cy', 'Differ', '1/1/1991', '333333', '3/3/2027'),
  pg_temp.xr('Ray', 'Other', '1/1/1970', '616161', '', 'Invalid'),
  pg_temp.xr('Remy', 'Remembered', '2/2/1972', '717171'),
  pg_temp.xr('Timothy', 'Trimmed', '1/1/1960', '700020'),
  pg_temp.xr('Val', 'Valid', '6/6/1976', '700099'),
  pg_temp.xr('Ace', 'Action', '7/7/1977', '700031', '9/9/2027', 'Action Required'),
  -- one member number on two rows that don't fold (another spelling and birthday): two people share it
  pg_temp.xr('Dee', 'Dupe', '8/8/1978', '700030', '1/1/2027', 'Current'),
  pg_temp.xr('Deanna', 'Dupe-Wed', '', '700030', '2/2/2027', 'Lapsed')) as xa \gset

select pg_temp.as_user(:'D');
select pg_temp.chk('usawp: no import has been applied yet', public.coach_usawp_last() is null);
select public.coach_usawp_stage('a.csv', :'xa'::jsonb) as _ \gset
select id as ra from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp: a remembered confirmation is never demoted to shared_record; only the other contender is',
  (select o = 'fill' and rsn = 'remembered' from pg_temp.mp('Other'))
  and (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Remembered')));
select pg_temp.chk('usawp: record member numbers are trimmed before comparing',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Trimmed')));
select pg_temp.chk('usawp: a record number with spaces around it is still a valid number',
  (select o = 'review' and rsn = 'number_differs' from pg_temp.mp('Valid')));
select pg_temp.chk('usawp: one number on two unfolded people: both are cards on the record holding it',
  (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Dupe'))
  and (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Dupe-Wed')));
select pg_temp.chk('usawp: staging alone does not write the roster',
  not exists (select 1 from usawp.roster where member_number in ('818181', '828282', '700002'))
  and exists (select 1 from usawp.roster where member_number = '900000'));

-- answers on cards
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Fname'), 'teamup', :'chris', 'same') as ans \gset
select pg_temp.chk('usawp: answering returns the person''s updated preview entry',
  (:'ans'::jsonb ->> 'answer') = 'same' and (:'ans'::jsonb ->> 'last_name') = 'Fname'
  and (:'ans'::jsonb -> 'candidates' -> 0 ->> 'answer') = 'same' and (:'ans'::jsonb ->> 'outcome') = 'review');
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Several'), 'teamup', :'sam2', 'same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'same') as _ \gset
select pg_temp.chk('usawp: an answer is remembered for each of the person''s numbers',
  (select count(*) = 2 and bool_and(answer = 'same' and answered_by = :'D'::uuid)
          and array_agg(member_number order by member_number) = array['700011', '700012']
   from usawp.answers where customer_id = :'gil'));
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'not_same') as _ \gset
select pg_temp.chk('usawp: answering again replaces the earlier answer',
  (select count(*) = 2 and bool_and(answer = 'not_same') from usawp.answers where customer_id = :'gil'));
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'later') as ans \gset
select pg_temp.chk('usawp: decide later removes this import''s answer and leaves the card open',
  not exists (select 1 from usawp.answers where customer_id = :'gil') and (:'ans'::jsonb ->> 'answer') is null);
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Bdiff'), 'teamup', :'bdiff', 'not_same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Differ'), 'teamup', :'cy', 'same') as _ \gset
select pg_temp.fails('usawp: an answer must be about one of the person''s candidates',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'same')$q$, :'ra', pg_temp.pn(:'ra', 'Fname'),
    :'nora'),
  'not on this import');
select pg_temp.fails('usawp: an answer is same, not_same or later',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'maybe')$q$, :'ra', pg_temp.pn(:'ra', 'Fname'),
    :'chris'),
  'Unknown answer');
select pg_temp.chk('usawp: no conflict while each record has one export person',
  (public.coach_usawp_preview(:'ra'::uuid) -> 'counts' ->> 'conflicts')::int = 0);
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Remembered'), 'teamup', :'remy', 'same') as _ \gset
-- an answer is keyed on the number, so "same" on one Dupe card reads as "same" on the other card for that record too
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Dupe'), 'teamup', :'dee', 'same') as _ \gset
select pg_temp.chk('usawp: the preview flags two export people who would write into one record',
  (select (v -> 'counts' ->> 'conflicts')::int = 4
      and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') from jsonb_array_elements(v -> 'conflicts') e)
          = array['Dupe', 'Dupe-Wed', 'Other', 'Remembered']
   from (select public.coach_usawp_preview(:'ra'::uuid) as v) x));

-- apply (Apply deletes the run's people, so note what the checks below need first)
select outcome || '/' || reason as con_before from usawp.run_people where run_id = :'ra'
  and last_name = 'Confirmed' \gset
select count(distinct n) as ra_numbers from usawp.run_people, unnest(numbers) n where run_id = :'ra' \gset
select public.coach_usawp_apply(:'ra') as sa \gset
select export_date as xd from usawp.runs where id = :'ra' \gset
select pg_temp.chk('usawp: apply fills an empty number, expiry, birthday and pronouns',
  (select usaw_number = '700001' and usaw_expires = date '2027-12-31' and birthday = date '1985-05-15'
    and pronouns = 'she/her'
   from public.profiles where id = :'F'));
select pg_temp.chk('usawp: apply replaces a 1-digit number', (pg_temp.cu(:'una')).usaw_number = '700002');
select pg_temp.chk('usawp: apply fills an empty account number and keeps the Action Required status it sets with it',
  (select usaw_number = '700031' and usaw_expires = date '2027-09-09' and usaw_status = 'Action Required'
          and usaw_status_as_of = :'xd'::date from public.profiles where id = :'AR'));
select pg_temp.chk('usawp: one number on two people applies without error, skips both, and writes one roster row',
  (select usaw_number = '700030' and usaw_expires is null and usaw_status is null
    and usaw_status_as_of is null from pg_temp.cu(:'dee'))
  and (select count(*) = 1 from usawp.roster where member_number = '700030')
  -- both people hold it as their own number: the later expiry wins
  and (select last_name = 'Dupe-Wed' and expires = date '2027-02-02' and last_seen_run = :'ra'::uuid
       from usawp.roster where member_number = '700030'));
select pg_temp.chk('usawp: apply replaces a folded older number with the kept one',
  (select usaw_number = '828282' and usaw_expires = date '2027-01-01' from pg_temp.cu(:'fay')));
select pg_temp.chk('usawp: apply moves the expiry later, never earlier',
  (pg_temp.cu(:'lou')).usaw_expires = date '2027-06-30' and (pg_temp.cu(:'ed')).usaw_expires = date '2027-12-31');
select pg_temp.chk('usawp: apply never overwrites a birthday or pronouns, never touches gender or profile confirmation',
  (select birthday = date '1991-01-01' and pronouns = 'she/her' and gender = 'woman'
    and profile_confirmed_at = '2026-12-01 10:00+00'
          and usaw_expires = date '2027-12-31' from public.profiles where id = :'K')
  and (select coalesce(profile_confirmed_at::text, '-') = :'fia_pc' and coalesce(gender,
    '-') = :'fia_gender' from public.profiles where id = :'F'));
select pg_temp.chk('usawp: apply sets the status and its date for every status, Lapsed included',
  (select usaw_status is null and usaw_status_as_of = :'xd'::date from public.profiles where id = :'F')
  and (select usaw_status = 'Invalid' and usaw_status_as_of = :'xd'::date from public.profiles where id = :'K')
  and (select usaw_status = 'Lapsed' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'una'))
  and (select usaw_status = 'Current' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'fay'))
  and (select usaw_status = 'Action Required' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'lou'))
  and (select usaw_status = 'Unpaid' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'ed')));
select pg_temp.chk('usawp: unmapped pronouns are not filled',
  (select pronouns is null and usaw_status = 'Current' from pg_temp.cu(:'pat')));
select pg_temp.chk('usawp: a review card answered same is applied to the chosen record; unanswered cards are not',
  (select usaw_number = '444444' and usaw_expires = date '2027-03-03'
    and usaw_status = 'Action Required' from pg_temp.cu(:'chris'))
  and (pg_temp.cu(:'sam2')).usaw_number = '777777' and (pg_temp.cu(:'sam1')).usaw_number is null
  and (pg_temp.cu(:'gil')).usaw_number = '700012'
  and (select usaw_number is null and usaw_status is null and usaw_status_as_of is null from pg_temp.cu(:'nora'))
  and (pg_temp.cu(:'bdiff')).usaw_number is null and (pg_temp.cu(:'val')).usaw_number = ' 700021 '
  and (:'sa'::jsonb ->> 'skipped_review')::int = 3);
select pg_temp.chk('usawp: confirming a card whose record holds another valid number replaces it',
  (pg_temp.cu(:'cy')).usaw_number = '333333');
select pg_temp.chk('usawp: a confirmed person whose player changed their number is left alone, with no card',
  :'con_before' = 'no_change/number_differs'
  and (select usaw_number = '424242' and usaw_expires = date '2026-01-01' and usaw_status = 'Unpaid'
    and usaw_status_as_of is null
       from pg_temp.cu(:'con')));
select pg_temp.chk('usawp: two export people pointed at one record are both skipped and counted',
  (select usaw_number is null and usaw_status is null and usaw_status_as_of is null from pg_temp.cu(:'remy'))
  and (:'sa'::jsonb ->> 'conflicts')::int = 4);
select pg_temp.chk('usawp: an unchanged match gets a fresh status date and no log line',
  (pg_temp.cu(:'sid')).usaw_status_as_of = :'xd'::date
  and not exists (select 1 from public.activity_log where action = 'usawp_fill' and subject_name = 'Sid Same'));
select pg_temp.chk('usawp: one usawp_fill log line per changed record, listing fields and not values',
  (select count(*) = 1 and bool_and(subject_user = :'F'::uuid and actor = :'D'::uuid and summary like '%member number%'
                                    and summary not like '%700001%')
   from public.activity_log where action = 'usawp_fill' and subject_name = 'Fia Fill')
  and not exists (select 1 from public.activity_log where action = 'profile_edited' and subject_user = :'F'::uuid)
  and (select count(*) = 1 and bool_and(subject_user is null) from public.activity_log where action = 'usawp_fill'
    and subject_name = 'Una One')
  and (:'sa'::jsonb ->> 'filled')::int = (select count(*) from public.activity_log where action = 'usawp_fill'
    and details ->> 'run' = :'ra')
  and (:'sa'::jsonb -> 'by_field' ->> 'usaw_number')::int = 8 and (:'sa'::jsonb -> 'by_field' ->> 'pronouns')::int = 1
  and (:'sa'::jsonb -> 'by_field' ->> 'birthday')::int = 1);
select pg_temp.chk('usawp: apply writes the roster, including folded numbers',
  (select count(*) = 2 and bool_and(first_seen_run = :'ra'::uuid and last_seen_run = :'ra'::uuid
    and last_name = 'Folded')
   from usawp.roster where member_number in ('818181', '828282'))
  and (select count(*) = :'ra_numbers' from usawp.roster where last_seen_run = :'ra'::uuid)
  and exists (select 1 from usawp.roster where member_number = '900000'));
select pg_temp.chk('usawp: apply marks the run applied with its summary',
  (:'sa'::jsonb ->> 'confirmed')::int = 4
  and (select status = 'applied' and applied_at is not null and applied_by = :'D'::uuid
    and (summary ->> 'filled')::int > 0
          and (summary ->> 'rows')::int = 24 from usawp.runs where id = :'ra'));
select pg_temp.fails('usawp: a run applies only once',
  format($q$select public.coach_usawp_apply(%L)$q$, :'ra'), 'This import was already applied.');

-- the same export again next month
select md5(string_agg(to_jsonb(p)::text, '' order by p.id)) as before_p from public.profiles p \gset
select md5(string_agg(to_jsonb(c)::text, '' order by c.id)) as before_c from teamup.customers c \gset
select count(*) as before_log from public.activity_log \gset
select public.coach_usawp_stage('a-again.csv', :'xa'::jsonb) as _ \gset
select id as rb from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: a same answer is remembered and the next run matches as remembered',
  (select o = 'no_change' and rsn = 'remembered' from pg_temp.mp('Fname')));
select pg_temp.chk('usawp: a not_same answer is remembered and the pair is never offered again',
  (select o = 'none' and ncand = 0 from pg_temp.mp('Bdiff')));
select public.coach_usawp_apply(:'rb') as sb \gset
select pg_temp.chk('usawp: applying the same export twice changes nothing and logs nothing',
  (select md5(string_agg(to_jsonb(p)::text, '' order by p.id)) = :'before_p' from public.profiles p)
  and (select md5(string_agg(to_jsonb(c)::text, '' order by c.id)) = :'before_c' from teamup.customers c)
  and (select count(*) = :'before_log' from public.activity_log)
  and (:'sb'::jsonb ->> 'filled')::int = 0);
select pg_temp.chk('usawp: a later import updates last_seen_run and keeps first_seen_run',
  (select first_seen_run = :'ra'::uuid
    and last_seen_run = :'rb'::uuid from usawp.roster where member_number = '828282'));
select pg_temp.chk('usawp: the last import shows its file, who and summary',
  (select v ->> 'file_name' = 'a-again.csv' and v ->> 'applied_by' = 'Dave Diaz' and v ->> 'applied_at' is not null
          and (v -> 'summary' ->> 'filled')::int = 0 and (v -> 'summary' ->> 'rows')::int = 24
   from (select public.coach_usawp_last() as v) x));

-- superseded and day-old runs
select public.coach_usawp_stage('c.csv', :'xa'::jsonb) as _ \gset
select id as rc from usawp.runs where status = 'staged' \gset
select pg_temp.pn(:'rc', 'Nameonly') as rc_nora \gset
select public.coach_usawp_answer(:'rc', :'rc_nora', 'teamup', :'nora', 'same') as _ \gset
select public.coach_usawp_stage('d.csv', :'xa'::jsonb) as _ \gset
select id as rd from usawp.runs where status = 'staged' \gset
select pg_temp.fails('usawp: a superseded run cannot be applied',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rc'), 'Upload the export again: a newer one was uploaded since.');
select pg_temp.fails('usawp: a superseded run takes no more answers',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'not_same')$q$, :'rc', :'rc_nora', :'nora'),
  'upload the export again');
select pg_temp.chk('usawp: answers given on a superseded run are remembered',
  exists (select 1 from usawp.answers where customer_id = :'nora' and member_number = '555555' and answer = 'same')
  and (select outcome = 'fill' and reason = 'remembered' from usawp.run_people where run_id = :'rd'
    and last_name = 'Nameonly'));
update usawp.runs set staged_at = now() - interval '25 hours' where id = :'rd';
select pg_temp.fails('usawp: a day-old run cannot be applied',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rd'),
    'Upload the export again: this one is more than a day old.');
update usawp.runs set staged_at = now() where id = :'rd';
select public.coach_usawp_stage('e.csv', :'xa'::jsonb) as _ \gset
update usawp.runs set status = 'staged' where id = :'rd';   -- as if two admins staged at once
select pg_temp.fails('usawp: an older run still marked staged cannot be applied once a newer one exists',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rd'), 'a newer one was uploaded since');

-- remembered answers: list and undo
select public.coach_usawp_answers() as al \gset
select pg_temp.chk('usawp: remembered answers list the record, number, answer, who and when',
  exists (select 1 from jsonb_array_elements(:'al'::jsonb) e
          where e ->> 'name' = 'Bea Bdiff' and e ->> 'member_number' = '666666' and e ->> 'answer' = 'not_same'
            and e ->> 'kind' = 'teamup' and e ->> 'answered_by' = 'Dave Diaz' and e ->> 'answered_at' is not null)
  and exists (select 1 from jsonb_array_elements(:'al'::jsonb) e where e ->> 'name' = 'Fia Fill'
    and e ->> 'kind' = 'account'));
select e ->> 'id' as bdans from jsonb_array_elements(:'al'::jsonb) e where e ->> 'member_number' = '666666' \gset
select public.coach_usawp_undo(:'bdans') as _ \gset
select public.coach_usawp_stage('f.csv', :'xa'::jsonb) as _ \gset
select pg_temp.chk('usawp: an undone answer is asked again',
  not exists (select 1 from usawp.answers where customer_id = :'bdiff')
  and (select outcome = 'review' and reason = 'birthday_differs' from usawp.run_people
       where run_id = (select id from usawp.runs order by staged_at desc limit 1) and last_name = 'Bdiff'));

select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: answering is coaches only',
  format($q$select public.coach_usawp_answer(%L, 1, 'teamup', %L, 'same')$q$, :'rd', :'nora'), 'Coaches only.');
select pg_temp.fails('usawp: apply is coaches only', format($q$select public.coach_usawp_apply(%L)$q$, :'rd'),
  'Coaches only.');
select pg_temp.fails('usawp: undo is coaches only', format($q$select public.coach_usawp_undo(%L)$q$, :'bdans'),
  'Coaches only.');
select pg_temp.fails('usawp: the answers list is coaches only', 'select public.coach_usawp_answers()', 'Coaches only.');
select pg_temp.fails('usawp: the last import is coaches only', 'select public.coach_usawp_last()', 'Coaches only.');
rollback;

-- USA Water Polo import: lifecycle hooks (sign-up link, Download my data, closing, number changes, TeamUp re-import).
begin;
\set L a4000000-0000-0000-0000-000000000001
\set M a4000000-0000-0000-0000-000000000002
\set N a4000000-0000-0000-0000-000000000003
select pg_temp.tc('Lena Linker', date '1990-03-03') as lcust \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('hooks.csv', jsonb_build_array(
  pg_temp.xr('Lena', 'Linker', '3/3/1990', '414141', '1/24/2027', 'Unpaid'))) as _ \gset
select id as hrun from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'hrun') as _ \gset
select pg_temp.chk('usawp: the matched TeamUp person has number, expiry and status before they sign up',
  (select usaw_number = '414141' and usaw_expires = date '2027-01-24' and usaw_status = 'Unpaid'
    and usaw_status_as_of is not null
   from teamup.customers where id = :'lcust'));
-- they sign up later; answers: a customer answer that is newer than the account's on the same number, and one of each
-- alone
select pg_temp.acct(:'L', 'Lena', 'Linker', date '1990-03-03');
update public.profiles set usaw_expires = null where id = :'L';   -- test sign-ups start with a far-off expiry
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'lcust', '414141', 'same', now() - interval '1 day'), (:'lcust', '424242', 'not_same', now() - interval '1 day');
insert into usawp.answers (profile_id, member_number, answer, answered_at) values
  (:'L', '414141', 'not_same', now() - interval '2 days'), (:'L', '434343', 'same', now() - interval '2 days');
select public.coach_teamup_link(:'lcust', :'L') as _ \gset
select pg_temp.chk('usawp: linking a matched TeamUp person carries expiry, status and answers to the account',
  (select usaw_number = '414141' and usaw_expires = date '2027-01-24' and usaw_status = 'Unpaid'
          and usaw_status_as_of = (select export_date from usawp.runs where id = :'hrun')
   from public.profiles where id = :'L')
  and not exists (select 1 from usawp.answers where customer_id = :'lcust')
  and (select count(*) = 3 and count(*) filter (where member_number = '414141' and answer = 'same') = 1
          and count(*) filter (where member_number = '424242' and answer = 'not_same') = 1
          and count(*) filter (where member_number = '434343' and answer = 'same') = 1
       from usawp.answers where profile_id = :'L'));
select public.coach_usawp_stage('hooks2.csv', jsonb_build_array(
  pg_temp.xr('Lena', 'Linker', '3/3/1990', '414141', '1/24/2027', 'Unpaid'))) as _ \gset
select pg_temp.chk('usawp: a person matched as TeamUp last month is remembered on the account this month',
  (select o = 'no_change' and rsn = 'remembered' from pg_temp.mp('Linker')));

-- Download my data
select pg_temp.as_user(:'L');
set role authenticated;
select public.my_data() as ld \gset
reset role;
select pg_temp.chk('usawp: Download my data includes USA Water Polo status and answers',
  (:'ld'::jsonb #>> '{usa_water_polo,status}') = 'Unpaid'
  and (:'ld'::jsonb #>> '{usa_water_polo,status_as_of}')::date = (select export_date from usawp.runs where id = :'hrun')
  and jsonb_array_length(:'ld'::jsonb #> '{usa_water_polo,answers}') = 3
  and not exists (select 1 from jsonb_array_elements(:'ld'::jsonb #> '{usa_water_polo,answers}') e
                  where not (e ? 'member_number' and e ? 'answer' and e ? 'answered_at'))
  and exists (select 1 from jsonb_array_elements(:'ld'::jsonb #> '{usa_water_polo,answers}') e
              where e ->> 'member_number' = '414141' and e ->> 'answer' = 'same'));

-- closing
select public.close_account(:'L') as _ \gset
select pg_temp.chk('usawp: closing an account deletes its answers and keeps the roster',
  not exists (select 1 from usawp.answers where profile_id = :'L')
  -- the line Apply wrote while they were a TeamUp person names them too
  and not exists (select 1 from public.activity_log where action like 'usawp%' and (summary like '%Lena%'
    or subject_name like '%Lena%'))
  and exists (select 1 from public.activity_log where action = 'usawp_fill' and subject_user = :'L'::uuid
    and subject_name = 'Closed account')
  and exists (select 1 from usawp.roster where member_number = '414141')
  and (select usaw_status is null and usaw_status_as_of is null
    and usaw_number is null from public.profiles where id = :'L'));

-- a player changing their member number
select pg_temp.acct(:'M', 'Mo', 'Mover', date '1991-01-01', '515151');
update public.profiles set usaw_status = 'Action Required', usaw_status_as_of = date '2026-12-01' where id = :'M';
select pg_temp.as_user(:'M');
set role authenticated;
update public.profiles set phone = '4155550100' where id = :'M';
reset role;
select pg_temp.chk('usawp: another edit keeps the status',
  (select usaw_status = 'Action Required' from public.profiles where id = :'M'));
set role authenticated;
update public.profiles set usaw_number = '525252' where id = :'M';
reset role;
select pg_temp.chk('usawp: a player changing their member number clears their status',
  (select usaw_number = '525252' and usaw_status is null
    and usaw_status_as_of is null from public.profiles where id = :'M'));

-- Apply changing a number with the status value unchanged keeps the status (the as-of date even equals the export date)
select pg_temp.acct(:'N', 'Nia', 'Numberfix', date '1992-02-02', 'oops');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('hooks3.csv', jsonb_build_array(
  pg_temp.xr('Nia', 'Numberfix', '2/2/1992', '616263', '2/1/2027', 'Current'))) as _ \gset
select id as nrun from usawp.runs where status = 'staged' \gset
update public.profiles set usaw_status = 'Current',
  usaw_status_as_of = (select export_date from usawp.runs where id = :'nrun') where id = :'N';
select public.coach_usawp_apply(:'nrun') as _ \gset
select pg_temp.chk('usawp: Apply changing a number while the status is unchanged keeps the status',
  (select usaw_number = '616263' and usaw_status = 'Current'
    and usaw_status_as_of = (select export_date from usawp.runs where id = :'nrun')
   from public.profiles where id = :'N'));
rollback;

-- Linking that fills an empty number and brings a status keeps the status; an older customer status does not replace a
-- newer one.
begin;
\set P a4000000-0000-0000-0000-000000000004
\set Q a4000000-0000-0000-0000-000000000005
select pg_temp.tc('Pip Plain', date '1993-03-03', '717171', date '2027-05-05', 'Invalid') as pcust \gset
update teamup.customers set usaw_status_as_of = date '2026-12-15' where id = :'pcust';
select pg_temp.acct(:'P', 'Pip', 'Plain', date '1993-03-03');
update public.profiles set usaw_expires = null where id = :'P';
select pg_temp.as_user(:'D');
select public.coach_teamup_link(:'pcust', :'P') as _ \gset
select pg_temp.chk('usawp: linking that fills an empty number and brings a status keeps that status',
  (select usaw_number = '717171' and usaw_status = 'Invalid' and usaw_status_as_of = date '2026-12-15'
    and usaw_expires = date '2027-05-05'
   from public.profiles where id = :'P'));
select pg_temp.tc('Quin Newer', date '1994-04-04', '818283', date '2026-06-06', 'Unpaid') as qcust \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'qcust';
select pg_temp.acct(:'Q', 'Quin', 'Newer', date '1994-04-04', '818283');
update public.profiles set usaw_status = 'Current', usaw_status_as_of = date '2026-12-01',
  usaw_expires = date '2027-07-07' where id = :'Q';
select public.coach_teamup_link(:'qcust', :'Q') as _ \gset
select pg_temp.chk('usawp: linking keeps a newer status and the later expiry already on the account',
  (select usaw_status = 'Current' and usaw_status_as_of = date '2026-12-01' and usaw_expires = date '2027-07-07'
   from public.profiles where id = :'Q'));
rollback;

-- The TeamUp re-import keeps a valid member number and existing pronouns, and still fills what is missing.
begin;
select teamup.upsert_customer('{"Email": "rei@x.com", "Customer": "Rei Import", "USAWP #": "111222", "Pronouns":'
    ' "she/her"}', 'customer_list') as rid \gset
select teamup.upsert_customer('{"Email": "rei@x.com", "Customer": "Rei Import", "USAWP #": "999888", "Pronouns":'
    ' "they/them"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import keeps a valid number and existing pronouns',
  (select usaw_number = '111222' and pronouns = 'she/her' from teamup.customers where id = :'rid'));
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two", "USAWP #": "abc"}',
  'customer_list') as rid2 \gset
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two", "USAWP #": "333444", "Pronouns":'
    ' "he/him"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import replaces an odd number and fills empty pronouns',
  (select usaw_number = '333444' and pronouns = 'he/him' from teamup.customers where id = :'rid2'));
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import with no number leaves the number alone',
  (select usaw_number = '333444' from teamup.customers where id = :'rid2'));
rollback;

-- USA Water Polo import: merging TeamUp people and the expiry guard.
begin;
\set R a4000000-0000-0000-0000-000000000006
\set S a4000000-0000-0000-0000-000000000007
select pg_temp.acct(:'R', 'Rae', 'Renew', date '1995-05-05', '919191');
update public.profiles set usaw_expires = null where id = :'R';
select pg_temp.tc('Rae Renew', date '1995-05-05', '919191', date '2026-08-08', 'Current', null, '{}', :'R') as c1 \gset
update teamup.customers set usaw_status_as_of = date '2026-10-01' where id = :'c1';
select pg_temp.tc('Rae Renew Again', date '1995-05-05', '919191', date '2027-08-08', 'Unpaid') as c2 \gset
update teamup.customers set usaw_status_as_of = date '2026-12-01' where id = :'c2';
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'c2', '919191', 'same', now()), (:'c2', '929292', 'not_same', now());
insert into usawp.answers (customer_id, member_number, answer, answered_at) values (:'c1', '919191', 'not_same',
  now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_teamup_link(:'c2', :'R') as _ \gset
select pg_temp.chk('usawp: linking a second TeamUp person to an account that has one keeps their answers, expiry and'
    ' status',
  (select usaw_expires = date '2027-08-08' and usaw_status = 'Unpaid' and usaw_status_as_of = date '2026-12-01'
    and usaw_number = '919191'
   from public.profiles where id = :'R')
  and not exists (select 1 from usawp.answers where customer_id in (:'c1', :'c2'))
  and (select count(*) = 2 and count(*) filter (where member_number = '919191' and answer = 'same') = 1
          and count(*) filter (where member_number = '929292' and answer = 'not_same') = 1
       from usawp.answers where profile_id = :'R'));

-- a coach merging two unlinked TeamUp people
select pg_temp.tc('Mel Merge', date '1996-06-06') as ma \gset
select pg_temp.tc('Mel Merge', date '1996-06-06', '929299', date '2027-02-02', 'Invalid') as mb \gset
update teamup.customers set usaw_status_as_of = date '2026-12-05' where id = :'mb';
insert into usawp.answers (customer_id, member_number, answer) values (:'mb', '929299', 'same');
select public.coach_teamup_merge(:'ma', :'mb') as _ \gset
select pg_temp.chk('usawp: merging two TeamUp people carries answers, expiry and status',
  (select usaw_number = '929299' and usaw_expires = date '2027-02-02' and usaw_status = 'Invalid'
    and usaw_status_as_of = date '2026-12-05'
   from teamup.customers where id in (:'ma', :'mb'))
  and (select count(*) = 1 from usawp.answers where customer_id in (:'ma',
    :'mb') and member_number = '929299' and answer = 'same'));
-- different numbers: the other person's expiry and status stay behind
select pg_temp.tc('Nan Number', date '1997-07-07', '939393', date '2026-03-03', 'Current') as na \gset
select pg_temp.tc('Nan Number', date '1997-07-07', '949494', date '2028-04-04', 'Unpaid') as nb \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'na';
update teamup.customers set usaw_status_as_of = date '2026-12-09' where id = :'nb';
select public.coach_teamup_merge(:'na', :'nb') as _ \gset
select pg_temp.chk('usawp: merging TeamUp people with different numbers keeps the kept number''s expiry and status',
  (select usaw_number = '939393' and usaw_expires = date '2026-03-03' and usaw_status = 'Current'
    and usaw_status_as_of = date '2026-11-01'
   from teamup.customers where id in (:'na', :'nb')));
-- linking: a different number leaves the expiry alone
select pg_temp.acct(:'S', 'Sol', 'Stays', date '1998-08-08', '959595');
update public.profiles set usaw_expires = null where id = :'S';
select pg_temp.tc('Sol Stays', date '1998-08-08', '969696', date '2028-09-09', 'Unpaid') as sc \gset
select public.coach_teamup_link(:'sc', :'S') as _ \gset
select pg_temp.chk('usawp: linking a person with another number leaves the account''s expiry and status alone',
  (select usaw_number = '959595' and usaw_expires is null
    and usaw_status is null from public.profiles where id = :'S'));
rollback;

-- ---- usawp: status prompts ---------------------------------------------------------------------------------------
begin;
\set SW 'a5000000-0000-0000-0000-000000000001'
\set SP 'a5000000-0000-0000-0000-000000000002'
select pg_temp.acct(:'SW', 'Wren', 'Warned', date '1990-01-01', '818181');
select pg_temp.acct(:'SP', 'Pat', 'Plain', date '1990-02-02', '828282');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('usawp status practice',now()+interval '70 days',now()+interval '70 days 1 hour',
        now()-interval '1 day',now()+interval '69 days',now()+interval '69 days',5,5,1500)
returning id as sw_pr \gset
insert into public.signups (practice_id, user_id, role, status) values (:'sw_pr', :'SW', 'field', 'confirmed');
update public.profiles set usaw_status = 'Action Required', usaw_status_as_of = date '2026-12-01',
  usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'SW';
select pg_temp.chk('usawp: an Action Required player gets the status warning, instead of the expiry one',
  public.usaw_warning(:'SW', :'sw_pr')
    = 'USA Water Polo shows your membership as Action Required (as of Dec 1, 2026). Sign in at USA Water Polo to'
        ' finish it so you''re covered at practice.');
update public.profiles set usaw_status = 'Unpaid', usaw_status_as_of = date '2026-12-09' where id = :'SW';
select pg_temp.chk('usawp: Unpaid warns too, with the day unpadded',
  public.usaw_warning(:'SW', :'sw_pr') like 'USA Water Polo shows your membership as Unpaid (as of Dec 9, 2026). %');
update public.profiles set usaw_status = 'Invalid' where id = :'SW';
select pg_temp.chk('usawp: Invalid warns too', public.usaw_warning(:'SW',
  :'sw_pr') like '%as Invalid (as of Dec 9, 2026)%');
select pg_temp.chk('usawp: a blank status does not warn', public.usaw_warning(:'SP', :'sw_pr') is null);
update public.profiles set usaw_status = 'Current', usaw_expires = date '2027-01-01' where id = :'SW';
select pg_temp.chk('usawp: Current does not warn on status; an expiry before the practice shows the expiry warning',
  public.usaw_warning(:'SW', :'sw_pr') like 'Your USA Water Polo membership expires before this practice.%');
update public.profiles set usaw_status = 'Lapsed' where id = :'SW';
select pg_temp.chk('usawp: Lapsed gets the expiry warning only, never the status sentence',
  public.usaw_warning(:'SW', :'sw_pr') like 'Your USA Water Polo membership expires before this practice.%');
update public.profiles set usaw_status = 'Current', usaw_expires = date '2099-01-01' where id = :'SW';
select pg_temp.chk('usawp: Current and covered gives no warning', public.usaw_warning(:'SW', :'sw_pr') is null);

update public.profiles set usaw_status = 'Unpaid', usaw_status_as_of = date '2026-12-09' where id = :'SW';
insert into public.agreement_acceptances (user_id, agreement_id) select :'SW',
  id from public.current_agreements on conflict do nothing;
delete from public.signups where user_id = :'SW';
select pg_temp.as_user(:'SW');
select pg_temp.chk('usawp: the status warning never blocks booking',
  (public.my_price(:'sw_pr') ->> 'problem') is null
  and (public.my_price(:'sw_pr') ->> 'warning') like 'USA Water Polo shows your membership as Unpaid%');
select pg_temp.as_user(:'D');
insert into public.signups (practice_id, user_id, role, status) values (:'sw_pr', :'SW', 'field', 'confirmed');
select pg_temp.chk('usawp: coaches see the status in Members and the roster',
  (select usaw_status = 'Unpaid'
    and usaw_status_as_of = date '2026-12-09' from public.coach_members(null) where id = :'SW')
  and (select usaw_status is null and usaw_status_as_of is null from public.coach_members(null) where id = :'SP')
  and (select usaw_status = 'Unpaid' and usaw_status_as_of = date '2026-12-09'
         and warning like 'USA Water Polo shows your membership as Unpaid%'
       from public.staff_roster(array[:'sw_pr'::uuid]) where user_id = :'SW'));
select pg_temp.chk('usawp: coach_usaw_warnings carries the status warning',
  (select warning like 'USA Water Polo shows your membership as Unpaid%' from
    public.coach_usaw_warnings(array[:'sw_pr'::uuid]) limit 1));
select pg_temp.fails('usawp: players cannot read the roster or members',
  'select * from public.staff_roster(array[' || quote_literal(:'sw_pr') || '::uuid])', 'denied', 'anon');
rollback;

-- USA Water Polo import: closing an account, run clean-up, shared numbers, typed numbers, folding, nameless rows,
-- logging answers, grants. Made-up people only.
begin;
create function pg_temp.pn(p_run uuid, p_last text) returns int language sql as $$
  select person from usawp.run_people where run_id = p_run and last_name = p_last $$;
create function pg_temp.cu(p_id uuid) returns teamup.customers language sql as $$ select * from teamup.customers where
  id = p_id $$;
grant execute on function pg_temp.pn(uuid, text), pg_temp.cu(uuid) to public;
\set T1 a6000000-0000-0000-0000-000000000001
\set T2 a6000000-0000-0000-0000-000000000002
\set T3 a6000000-0000-0000-0000-000000000003
\set T4 a6000000-0000-0000-0000-000000000004
\set T5 a6000000-0000-0000-0000-000000000005
\set T6 a6000000-0000-0000-0000-000000000006

-- The import writes log lines about TeamUp people; they follow the person to their account, and closing it scrubs them.
select pg_temp.tc('Teo Teamname', date '1980-01-01') as teo \gset
select pg_temp.tc('Mae Mergedrop', date '1981-01-01') as maedrop \gset
select pg_temp.tc('Ula Unsure', null) as ula \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('f1.csv', jsonb_build_array(
  pg_temp.xr('Teo', 'Teamname', '1/1/1980', '740001', '1/1/2027'),
  pg_temp.xr('Mae', 'Mergedrop', '1/1/1981', '740002', '1/1/2027'),
  pg_temp.xr('Ula', 'Unsure', '2/2/1982', '740003'))) as _ \gset
select id as f1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f1', pg_temp.pn(:'f1', 'Unsure'), 'teamup', :'ula', 'same') as _ \gset
select pg_temp.chk('usawp: answering a card writes a log line naming the record, never the number',
  (select count(*) = 1 and bool_and(subject_user is null and subject_name = 'Ula Unsure' and actor = :'D'::uuid
    and actor_name = 'Dave Diaz'
          and summary = 'Confirmed a USA Water Polo import match for Ula Unsure' and summary !~ '\d'
          and details ->> 'record' = :'ula' and details ->> 'kind' = 'teamup' and not details::text ~ '740003')
   from public.activity_log where action = 'usawp_answer'));
select public.coach_usawp_apply(:'f1') as _ \gset
select pg_temp.chk('usawp: an applied run keeps its summary but not its people',
  not exists (select 1 from usawp.run_people where run_id = :'f1')
  and (select (summary ->> 'people')::int = 3 and (summary ->> 'filled')::int = 3 from usawp.runs where id = :'f1'));
select pg_temp.tc('Mae Mergekeep', date '1981-01-01') as maekeep \gset
select teamup.merge(:'maekeep', :'maedrop') as _ \gset
select pg_temp.chk('usawp: merging TeamUp people moves the import''s log lines to the combined record',
  (select details ->> 'record' = :'maekeep' from public.activity_log where action = 'usawp_fill'
    and subject_name = 'Mae Mergedrop'));
select pg_temp.acct(:'T1', 'Theo', 'Accountside', date '1980-01-01');
select pg_temp.acct(:'T4', 'Mira', 'Accountside', date '1981-01-01');
select pg_temp.acct(:'T5', 'Una', 'Accountside', null);
select public.coach_teamup_link(:'teo', :'T1') as _ \gset
select public.coach_teamup_link(:'maekeep', :'T4') as _ \gset
select public.coach_teamup_link(:'ula', :'T5') as _ \gset
select pg_temp.chk('usawp: linking a TeamUp person moves the import''s log lines about them to the account',
  (select subject_user = :'T1'::uuid from public.activity_log where action = 'usawp_fill'
    and details ->> 'record' = :'teo')
  and (select subject_user = :'T4'::uuid from public.activity_log where action = 'usawp_fill'
    and details ->> 'record' = :'maekeep')
  and (select count(*) = 2 and bool_and(subject_user = :'T5'::uuid) from public.activity_log
       where action in ('usawp_fill', 'usawp_answer') and details ->> 'record' = :'ula'));
select public.close_account(:'T1') as _ \gset
select public.close_account(:'T4') as _ \gset
select public.close_account(:'T5') as _ \gset
select pg_temp.chk('usawp: closing an account scrubs the TeamUp name from the import''s log lines, whatever the'
    ' account''s name',
  not exists (select 1 from public.activity_log where action like 'usawp%'
              and (summary ~ 'Teo|Teamname|Mae|Merge|Ula|Unsure|Accountside'
                or subject_name ~ 'Teo|Teamname|Mae|Merge|Ula|Unsure|Accountside'))
  and (select count(*) = 4 and bool_and(subject_name = 'Closed account' and summary like '%Closed account%')
       from public.activity_log where action in ('usawp_fill', 'usawp_answer')));

-- Closing an account while a staged import names it as a candidate.
select pg_temp.acct(:'T3', 'Cora', 'Closer', date '1983-03-03');
select pg_temp.tc('Kai Customer', date '1984-04-04') as kai \gset
select public.coach_usawp_stage('f2.csv', jsonb_build_array(
  pg_temp.xr('Cora', 'Closer', '3/3/1983', '740004'),
  pg_temp.xr('Coralie', 'Closer', '3/3/1983', '740005'),
  pg_temp.xr('Kai', 'Customer', '4/4/1984', '740006'),
  pg_temp.xr('Zoe', 'Bystander', '5/5/1985', '740007'))) as _ \gset
select id as f2 from usawp.runs where status = 'staged' \gset
select person as coralie from usawp.run_people where run_id = :'f2' and first_name = 'Coralie' \gset
select pg_temp.chk('usawp: (setup) the staged import lists the account and the TeamUp person as candidates',
  (select count(*) = 3 from usawp.run_people where run_id = :'f2'
   and (candidates::text like '%' || :'T3' || '%' or candidates::text like '%' || :'kai' || '%')));
select pg_temp.acct(:'T6', 'Kai', 'Customer', date '1984-04-04');
select public.coach_teamup_link(:'kai', :'T6') as _ \gset
select public.close_account(:'T3') as _ \gset
select public.close_account(:'T6') as _ \gset
-- closing acts as the player for the rest of the transaction
select set_config('app.actor', '', true) as _ \gset
select pg_temp.chk('usawp: closing an account forgets staged people whose candidates name it or its TeamUp record',
  not exists (select 1 from usawp.run_people where candidates::text like '%' || :'T3' || '%'
    or candidates::text like '%' || :'kai' || '%')
  and not exists (select 1 from usawp.run_people where to_jsonb(run_people)::text ~ 'Cora|Kai')
  and exists (select 1 from usawp.run_people where run_id = :'f2' and last_name = 'Bystander'));
select pg_temp.fails('usawp: an answer about an account closed since the upload is refused',
  format($q$select public.coach_usawp_answer(%L, %s, 'account', %L, 'same')$q$, :'f2', :'coralie', :'T3'),
    'closed their account');

-- Two export people with one member number, matched to two different records: neither is filled.
select pg_temp.tc('Ann Alpha', date '1986-06-06') as ann \gset
select pg_temp.tc('Bob Beta', date '1987-07-07') as bob \gset
select public.coach_usawp_stage('f3.csv', jsonb_build_array(
  pg_temp.xr('Ann', 'Alpha', '6/6/1986', '750001', '1/1/2027'),
  pg_temp.xr('Bob', 'Beta', '7/7/1987', '750001', '1/1/2027'),
  pg_temp.xr('Cal', 'Gamma', '8/8/1988', '750002'))) as _ \gset
select id as f3 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: staging forgets the people of runs that can no longer be applied',
  not exists (select 1 from usawp.run_people where run_id = :'f2')
  and (select status = 'superseded' and (summary ->> 'people')::int = 4 from usawp.runs where id = :'f2'));
select pg_temp.chk('usawp: two people sharing a member number but matched to different records are both conflicts',
  (select o = 'fill' from pg_temp.mp('Alpha')) and (select o = 'fill' from pg_temp.mp('Beta'))
  and (select (v -> 'counts' ->> 'conflicts')::int = 2
          and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') from jsonb_array_elements(v ->
            'conflicts') e) = array['Alpha', 'Beta']
       from (select public.coach_usawp_preview(:'f3'::uuid) as v) x));
select public.coach_usawp_apply(:'f3') as s3 \gset
select pg_temp.chk('usawp: Apply fills neither record when two people share a member number',
  (select usaw_number is null and usaw_status_as_of is null from pg_temp.cu(:'ann'))
  and (select usaw_number is null and usaw_status_as_of is null from pg_temp.cu(:'bob'))
  and (:'s3'::jsonb ->> 'conflicts')::int = 2);

-- A card answered "Same person" on two records, then the player types another number: next month leaves it alone.
select pg_temp.acct(:'T2', 'Twin', 'Typed', date '1988-08-08');
update public.profiles set usaw_expires = null where id = :'T2';
select pg_temp.tc('Twin Typed', date '1988-08-08') as twin \gset
select public.coach_usawp_stage('f4.csv', jsonb_build_array(pg_temp.xr('Twin', 'Typed', '8/8/1988', '760001',
  '1/1/2027', 'Current'))) as _ \gset
select id as f4 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f4', pg_temp.pn(:'f4', 'Typed'), 'account', :'T2', 'same') as _ \gset
select public.coach_usawp_answer(:'f4', pg_temp.pn(:'f4', 'Typed'), 'teamup', :'twin', 'same') as _ \gset
select pg_temp.chk('usawp: an answer about an account is logged against the account',
  (select count(*) = 1 from public.activity_log where action = 'usawp_answer' and subject_user = :'T2'::uuid
    and subject_name = 'Twin Typed'));
select public.coach_usawp_apply(:'f4') as _ \gset
select pg_temp.chk('usawp: (setup) both records answered same get the number',
  (select usaw_number = '760001' from public.profiles where id = :'T2')
    and (pg_temp.cu(:'twin')).usaw_number = '760001');
select pg_temp.as_user(:'T2');
set role authenticated;
update public.profiles set usaw_number = '760099' where id = :'T2';
reset role;
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('f5.csv', jsonb_build_array(pg_temp.xr('Twin', 'Typed', '8/8/1988', '760001',
  '6/6/2027', 'Lapsed'))) as _ \gset
select id as f5 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: (setup) the two-record card comes back already answered',
  (select o = 'review' and rsn = 'several' from pg_temp.mp('Typed'))
  and (select r ->> 'answer' = 'same' from jsonb_array_elements(public.coach_usawp_preview(:'f5'::uuid) -> 'review')
    r));
select public.coach_usawp_apply(:'f5') as _ \gset
select pg_temp.chk('usawp: a number the player typed after a confirmation on two records is left alone, status'
    ' included',
  (select usaw_number = '760099' and usaw_status is null
    and usaw_expires = date '2027-01-01' from public.profiles where id = :'T2')
  and (select usaw_number = '760001' and usaw_status = 'Lapsed'
    and usaw_expires = date '2027-06-06' from pg_temp.cu(:'twin')));

-- Undo writes a log line too.
select id as twin_ans from usawp.answers where customer_id = :'twin' \gset
select public.coach_usawp_undo(:'twin_ans') as _ \gset
select pg_temp.chk('usawp: forgetting an answer writes a log line naming the record',
  (select count(*) = 1 and bool_and(subject_user is null and subject_name = 'Twin Typed' and actor = :'D'::uuid
          and summary = 'Forgot a remembered USA Water Polo answer for Twin Typed' and details ->> 'record' = :'twin')
   from public.activity_log where action = 'usawp_undo'));

-- Folding needs a birthday; rows with no name are counted.
select public.coach_usawp_stage('f6.csv', jsonb_build_array(
  pg_temp.xr('Ned', 'Nobday', '', '770001'),
  pg_temp.xr('Ned', 'Nobday', '', '770002'),
  pg_temp.xr('Ona', 'Onebday', '1/1/1990', '770004', '1/1/2026'),
  pg_temp.xr('Ona', 'Onebday', '1/1/1990', '770005', '1/1/2027'),
  pg_temp.xr('', '', '1/1/1990', '770003'),
  pg_temp.xr(' ', '', '', ''))) as f6 \gset
select pg_temp.chk('usawp: rows with one name and no birthday are not folded together',
  (select count(*) = 2 from usawp.run_people where run_id = (:'f6'::jsonb #>> '{run,id}')::uuid
    and last_name = 'Nobday')
  and (select count(*) = 1 and bool_and(numbers = '{770005,770004}') from usawp.run_people
       where run_id = (:'f6'::jsonb #>> '{run,id}')::uuid and last_name = 'Onebday'));
select pg_temp.chk('usawp: rows with no name are counted in the preview and the run summary',
  (:'f6'::jsonb -> 'counts' ->> 'no_name')::int = 2
  and (select (summary ->> 'no_name')::int = 2
    and (summary ->> 'rows')::int = 6 from usawp.runs where id = (:'f6'::jsonb #>> '{run,id}')::uuid));

-- Security: helpers have a fixed search_path; the tables have row security; the browser can't reach any of it.
select pg_temp.chk('usawp: every function in the usawp schema has a fixed search_path',
  not exists (select 1 from pg_proc p where p.pronamespace = 'usawp'::regnamespace
              and not coalesce(array_to_string(p.proconfig, ',') like '%search_path=%', false)));
select pg_temp.chk('usawp: row level security is on for every usawp table',
  (select count(*) = 4 and bool_and(c.relrowsecurity) from pg_class c where c.relnamespace = 'usawp'::regnamespace
    and c.relkind = 'r'));
select pg_temp.chk('usawp: anon cannot run the coach_usawp functions; nobody signed in can use the usawp schema',
  (select count(*) = 7 and bool_and(not has_function_privilege('anon', p.oid,
    'execute') and has_function_privilege('authenticated', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'coach\_usawp\_%')
  and not has_schema_privilege('authenticated', 'usawp', 'usage') and not has_schema_privilege('anon', 'usawp',
    'usage'));
select pg_temp.fails('usawp: anon cannot run the import', 'select public.coach_usawp_last()', 'permission denied',
  'anon');
select pg_temp.as_user(:'A');
select pg_temp.chk('usawp: every coach_usawp function refuses a player',
  (select bool_and(pg_get_functiondef(p.oid) like '%if not public.is_coach() then raise exception ''Coaches only.''%')
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'coach\_usawp\_%'));
select pg_temp.fails('usawp: a player cannot read the remembered answers', 'select public.coach_usawp_answers()',
  'Coaches only.');
select pg_temp.fails('usawp: a player cannot stage an export',
  $q$select public.coach_usawp_stage('x.csv', '[{"First Name":"A"}]'::jsonb)$q$, 'Coaches only.');
rollback;


-- Clearing test mode before Stripe goes live (20261221130000): test bookings and payments go; people and real records
-- stay.
\i supabase/migrations/20261221130000_clear_test_mode_data.sql
begin;
\set CT c1ea0000-0000-0000-0000-000000000001
\set CC c1ea0000-0000-0000-0000-000000000002
\set CR c1ea0000-0000-0000-0000-000000000003
\set MONTHLY 11111111-1111-1111-1111-111111111111
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'CT', 'tess.tester@x.com', '{"full_name":"Tess Tester"}'), (:'CC', 'cody.comp@x.com', '{"full_name":"Cody Comp"}'),
  (:'CR', 'cara.carry@x.com', '{"full_name":"Cara Carry"}');
update public.profiles set stripe_customer_id = 'cus_test_tess', card_charge_ok_at = now() where id = :'CT';
-- Tess: a card booking with its payment, a booking paid with account credit, and a TeamUp registration carried over.
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_session_id,
  stripe_payment_intent) values
  ('c1ea5000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', :'CT', 'field', 'confirmed',
    'stripe', 1500, 'cs_test_tess', 'pi_test_tess'),
  ('c1ea5000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', :'CT', 'field', 'confirmed',
    'credit_account', 0, null, null);
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, from_teamup) values
  ('c1ea5000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', :'CT', 'field', 'confirmed',
    'teamup', 0, true);
insert into public.payments (id, user_id, signup_id, kind, description, amount_cents, stripe_id,
  checkout_session_id) values
  ('c1ea6000-0000-0000-0000-000000000001', :'CT', 'c1ea5000-0000-0000-0000-000000000001', 'drop_in', 'Practice', 1500,
    'pi_test_tess', 'cs_test_tess');
insert into public.account_credit (user_id, cents, reason, note, created_by) values (:'CT', 1000, 'added',
  'Staff gift', 'd0000000-0000-0000-0000-00000000000d');
insert into public.account_credit (user_id, cents, reason, signup_id) values (:'CT', -500, 'used',
  'c1ea5000-0000-0000-0000-000000000002');
insert into public.account_credit (user_id, cents, reason, payment_id) values (:'CT', 300, 'refund',
  'c1ea6000-0000-0000-0000-000000000001');
insert into public.credits (id, user_id, kinds, granted, source) values ('c1ea7000-0000-0000-0000-000000000001', :'CT',
  '{bootcamp}', 4, 'pack');
insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, status, stripe_session_id,
  credit_id)
  values (:'CT', 'Winter', 4, 6500, 6500, 'paid', 'cs_test_pack', 'c1ea7000-0000-0000-0000-000000000001');
insert into public.money_checks (days, charges_checked) values (7, 3);
insert into public.money_check_reviewed (stripe_id, note) values ('ch_test_other_app', 'Not ours');
insert into public.push_outbox (user_id, kind, title) values (:'CT', 'promoted', 'A spot opened');
-- Cody: a Complimentary membership, two practices from a coach, and a reminder that his membership ends.
insert into public.memberships (user_id, plan_id, status, current_period_end, source, note)
  values (:'CC', :'MONTHLY', 'active', now() + interval '60 days', 'coach', 'Complimentary');
insert into public.credits (user_id, kinds, granted, source) values (:'CC', '{practice}', 2, 'coach');
-- Cara: a TeamUp Monthly carried over, then replaced by an annual membership bought in test mode, then paused.
insert into teamup.customers (email, name, linked_user, linked_at) values ('cara.carry@x.com', 'Cara Carry', :'CR',
  now())
  on conflict (email) do update set linked_user = excluded.linked_user, linked_at = excluded.linked_at;
insert into teamup.memberships (email, customer_name, membership, type, status, start_date, expiration_date)
  values ('cara.carry@x.com', 'Cara Carry', 'Monthly Membership - Recurring', 'recurring plan', 'active',
    current_date - 10, current_date + 20);
insert into public.memberships (user_id, plan_id, status, current_period_end, source, checkout_attempt_id)
  values (:'CR', :'MONTHLY', 'active', now() + interval '365 days', 'once', 'cs_test_annual')
  on conflict (user_id) do update set source = 'once', current_period_end = excluded.current_period_end,
    teamup_customer = null,
    checkout_attempt_id = excluded.checkout_attempt_id;
insert into public.membership_checkout_attempts (session_id, user_id, plan_id, status) values ('cs_test_annual', :'CR',
  :'MONTHLY', 'confirmed');
insert into public.membership_pauses (user_id, starts_on, ends_on, shift_days) values (:'CR', current_date + 1,
  current_date + 7, 7);
insert into public.email_outbox (user_id, to_email, kind, subject, body, sent_at) values
  (:'CT', 'tess.tester@x.com', 'promoted', 'A spot opened', 'Pay by 3pm', null),
  (:'CT', 'tess.tester@x.com', 'promoted', 'A spot opened', 'Pay by 2pm', now() - interval '1 day'),
  (:'CC', 'cody.comp@x.com', 'membership_ending', 'Your membership ends soon', '...', null),
  (:'CR', 'cara.carry@x.com', 'membership_ending', 'Your membership ends soon', '...', null);

select pg_temp.chk('live switch: only the database owner can clear test mode; the site, players and edge functions'
    ' cannot',
  not has_function_privilege('anon', 'public.clear_test_mode_data(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.clear_test_mode_data(text)', 'execute')
  and not has_function_privilege('service_role', 'public.clear_test_mode_data(text)', 'execute'));
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.fails('live switch: an admin signed in to the site cannot run it',
  'select public.clear_test_mode_data()', 'permission denied');
select pg_temp.as_user(null);
select pg_temp.fails('live switch: anything but the exact phrase is refused, so a typo never clears',
  $q$select public.clear_test_mode_data('clear test mode data')$q$, 'pass exactly', 'postgres');

select count(*) as pays_before from public.payments \gset
select count(*) as signups_before from public.signups \gset
select public.clear_test_mode_data() as prev \gset
select pg_temp.chk('live switch: the preview counts what would go and changes nothing',
  :'prev'::jsonb ->> 'mode' = 'preview'
  and (:'prev'::jsonb -> 'deleted' ->> 'payments_and_refunds')::int = :pays_before
  and (:'prev'::jsonb -> 'deleted' ->> 'bookings')::int = (select count(*) from public.signups where not
    coalesce(from_teamup, false))
  and (:'prev'::jsonb -> 'deleted' ->> 'memberships_bought_here')::int >= 1
  and (:'prev'::jsonb -> 'kept' ->> 'teamup_memberships_given_back')::int >= 1
  and (select count(*) from public.payments) = :pays_before and (select count(*) from public.signups) = :signups_before
  and (select source = 'once' from public.memberships where user_id = :'CR')
  and (select stripe_customer_id = 'cus_test_tess' from public.profiles where id = :'CT')
  and :'prev'::jsonb ->> 'next' like '%CLEAR TEST-MODE DATA%'
  and :'prev'::jsonb -> 'review' ?& array['pending_coach_card_charges', 'refunds_still_owed', 'open_booking_checkouts',
                                          'test_script_accounts_left_in_place']);

update public.payments set checkout_session_id = 'cs_live_a1' where id = 'c1ea6000-0000-0000-0000-000000000001';
select pg_temp.fails('live switch: once a live-mode Checkout is recorded, it refuses to run',
  'select public.clear_test_mode_data()', 'Live-mode Checkouts are already recorded', 'postgres');
update public.payments set checkout_session_id = 'cs_test_tess' where id = 'c1ea6000-0000-0000-0000-000000000001';

select public.clear_test_mode_data('CLEAR TEST-MODE DATA') as done \gset
select pg_temp.chk('live switch: clearing reports the same counts the preview showed',
  :'done'::jsonb ->> 'mode' = 'cleared' and :'done'::jsonb -> 'deleted' = :'prev'::jsonb -> 'deleted'
  and :'done'::jsonb -> 'kept' = :'prev'::jsonb -> 'kept');
select pg_temp.chk('live switch: no payment, refund, Checkout, card charge, failed renewal, pack, code use or money'
    ' check is left',
  not exists (select 1 from public.payments) and not exists (select 1 from public.refund_failures)
  and not exists (select 1 from public.signup_checkout_attempts)
    and not exists (select 1 from public.membership_checkout_attempts)
  and not exists (select 1 from public.booking_checkout_reservations)
    and not exists (select 1 from public.recurring_checkouts)
  and not exists (select 1 from public.checkout_refund_states)
    and not exists (select 1 from public.coach_charge_attempts)
  and not exists (select 1 from public.payment_failures) and not exists (select 1 from public.pack_purchases)
  and not exists (select 1 from public.rejected_pack_checkouts)
    and not exists (select 1 from public.credits where source = 'pack')
  and not exists (select 1 from public.discount_uses) and not exists (select 1 from public.money_checks)
  and not exists (select 1 from public.money_check_reviewed));
select pg_temp.chk('live switch: every booking made here goes, held spots and owed sessions included; TeamUp'
    ' registrations stay',
  not exists (select 1 from public.signups where not coalesce(from_teamup, false))
  and exists (select 1 from public.signups where id = 'c1ea5000-0000-0000-0000-000000000003' and status = 'confirmed'));
select pg_temp.chk('live switch: staff-added credit stays and credit spent on a test booking comes back; refunds to'
    ' credit go',
  (select sum(cents) = 1000 and count(*) = 1 from public.account_credit where user_id = :'CT')
  and not exists (select 1 from public.account_credit where reason in ('refund', 'used', 'returned')));
select pg_temp.chk('live switch: nobody keeps a test-mode Stripe customer or saved-card flag; accounts and details'
    ' stay',
  not exists (select 1 from public.profiles where stripe_customer_id is not null or card_charge_ok_at is not null)
  and (select email = 'tess.tester@x.com' and first_name = 'Tess' from public.profiles where id = :'CT')
  and (:'done'::jsonb -> 'kept' ->> 'accounts')::int = (select count(*) from public.profiles));
select pg_temp.chk('live switch: Complimentary memberships and coach-granted practices stay',
  (select source = 'coach' and status = 'active' from public.memberships where user_id = :'CC')
  and exists (select 1 from public.credits where user_id = :'CC' and source = 'coach' and granted = 2));
select pg_temp.chk('live switch: a TeamUp membership replaced by a test purchase comes back, to its TeamUp end date,'
    ' and its pause goes',
  (select source = 'teamup' and status = 'active' and stripe_subscription_id is null and checkout_attempt_id is null
          and current_period_end = ((current_date + 21)::timestamp at time zone 'America/Los_Angeles')
   from public.memberships where user_id = :'CR')
  and not exists (select 1 from public.membership_pauses where user_id = :'CR')
  and not exists (select 1 from public.memberships where source in ('stripe', 'once')));
select pg_temp.chk('live switch: unsent messages about test bookings go; sent ones, and reminders for memberships that'
    ' stay, are kept',
  (select count(*) = 1 from public.email_outbox where user_id = :'CT' and sent_at is not null)
  and not exists (select 1 from public.email_outbox where user_id = :'CT' and sent_at is null)
  and exists (select 1 from public.email_outbox where user_id = :'CC' and kind = 'membership_ending'
    and sent_at is null)
  and not exists (select 1 from public.email_outbox where user_id = :'CR' and sent_at is null)
  and not exists (select 1 from public.push_outbox where sent_at is null));
select pg_temp.chk('live switch: the activity log records the clearing and what it removed',
  (select count(*) = 1 from public.activity_log where action = 'test_data_cleared'
     and (details -> 'deleted' ->> 'payments_and_refunds')::int = :pays_before));
select pg_temp.chk('live switch: running it again finds nothing left to clear',
  (select bool_and(value::int = 0) from jsonb_each_text(public.clear_test_mode_data() -> 'deleted'))
  and (public.clear_test_mode_data() ->> 'stripe_details_cleared')::int = 0);
rollback;

-- A failed bank payment for a one-payment membership (Annual): ACH tells Stripe days later
-- (checkout.session.async_payment_failed), after the player has left. They get an email and a notice on the site.
\i supabase/migrations/20261222030000_annual_bank_failure_notice.sql
begin;
\set BF b4f00000-0000-0000-0000-000000000001
\set BG b4f00000-0000-0000-0000-000000000002
\set BANNUAL b4f0a000-0000-0000-0000-000000000001
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BF', 'bea.bank@x.com', '{"full_name":"Bea Bank"}'), (:'BG', 'gus.gone@x.com', '{"full_name":"Gus Gone"}');
insert into public.plans (id, name, amount_cents, interval, billing, duration_days)
  values (:'BANNUAL', 'Annual bank test', 60000, 'year', 'once', 365);
insert into public.memberships (user_id, plan_id, status, current_period_end, source)
  values (:'BF', :'MONTHLY', 'active', '2031-03-05 20:00:00+00', 'coach');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'BF',
  'https://fcm.googleapis.com/fcm/send/bea', 'k', 'a');
select public.save_membership_checkout_attempt(:'BF', :'BANNUAL', 'cs_bank_fail');
select public.finish_membership_checkout_attempt('cs_bank_fail', 'failed');
select pg_temp.chk('annual bank failure: the player is emailed once, naming the plan, their current cover and where to'
    ' try again',
  (select count(*) = 1 from public.email_outbox where user_id = :'BF' and kind = 'payment_failed'
     and to_email = 'bea.bank@x.com' and body like '%Annual bank test%' and body like '%Mar 5, 2031%'
       and body like '%/#account%'));
select pg_temp.chk('...and it reaches their phone like a failed renewal does',
  exists (select 1 from public.push_outbox where user_id = :'BF' and kind = 'payment_failed'));
select public.finish_membership_checkout_attempt('cs_bank_fail', 'failed');
select pg_temp.chk('...a repeated failure notice from Stripe does not email again',
  (select count(*) = 1 from public.email_outbox where user_id = :'BF' and kind = 'payment_failed'));
select pg_temp.as_user(:'BF');
select pg_temp.chk('annual bank failure: the site is told, with the plan',
  public.my_membership() -> 'bank_failed' ->> 'plan' = 'Annual bank test'
  and (public.my_membership() ->> 'active')::boolean);
select pg_temp.as_user(null);
update public.membership_checkout_attempts set bank_failed_at = now() - interval '1 hour',
  updated_at = now() - interval '1 hour'
  where session_id = 'cs_bank_fail';
select public.save_membership_checkout_attempt(:'BF', :'BANNUAL', 'cs_bank_retry');
select pg_temp.as_user(:'BF');
select pg_temp.chk('...a later purchase clears the notice',
  public.my_membership() -> 'bank_failed' = 'null'::jsonb or public.my_membership() -> 'bank_failed' is null);
select pg_temp.as_user(null);
delete from public.membership_checkout_attempts where session_id = 'cs_bank_retry';
update public.membership_checkout_attempts set bank_failed_at = now() - interval '15 days',
  updated_at = now() - interval '15 days'
  where session_id = 'cs_bank_fail';
select pg_temp.as_user(:'BF');
select pg_temp.chk('...and after two weeks it is no longer shown',
  coalesce(public.my_membership() -> 'bank_failed', 'null'::jsonb) = 'null'::jsonb);
select pg_temp.as_user(null);
-- Gus: no membership. An attempt that failed another way (a renewing Checkout given up, finish_recurring_checkout) is
-- not
-- a bank failure: no notice, no email.
insert into public.membership_checkout_attempts (session_id, user_id, plan_id, status, updated_at)
  values ('cs_gave_up', :'BG', :'MONTHLY', 'failed', now() - interval '1 hour');
select public.save_membership_checkout_attempt(:'BG', :'BANNUAL', 'cs_bank_late');
select public.finish_membership_checkout_attempt('cs_bank_late', 'failed');
select pg_temp.chk('annual bank failure without a membership: the email says nothing about current cover',
  (select count(*) = 1 from public.email_outbox where user_id = :'BG' and kind = 'payment_failed'
    and body not like '%still covers%'));
select pg_temp.as_user(:'BG');
select pg_temp.chk('...the site is told although they have no membership',
  public.my_membership() -> 'bank_failed' ->> 'plan' = 'Annual bank test');
select pg_temp.as_user(null);
select public.finish_membership_checkout_attempt('cs_bank_late', 'confirmed');
select pg_temp.as_user(:'BG');
select pg_temp.chk('...a bank payment that goes through after all clears the notice',
  coalesce(public.my_membership() -> 'bank_failed', 'null'::jsonb) = 'null'::jsonb);
select pg_temp.as_user(null);
select pg_temp.chk('...and a failure that was not a bank payment emailed nobody',
  (select count(*) = 1 from public.email_outbox where user_id = :'BG'));
rollback;

-- ---- sending the email outbox (20261222040000_send_email_outbox.sql; the sender is tested in
-- tests/functions/email_send_test.ts) ----
\i supabase/migrations/20261222040000_send_email_outbox.sql
begin;
reset role;
delete from public.email_outbox;
delete from net.sent;
select pg_temp.chk('email: the minute job has nothing to do while nothing is waiting',
  public.request_email_send() is null);
select public.queue_email(:'A1', 'owed', 'You owe for Tuesday', 'A coach added you.');
select public.request_email_send();   -- its pg_net request is seen from the next statement on
select pg_temp.chk('email: with one waiting, it wakes send-email with the cron token',
  (select count(*) = 1 and bool_and(url = 'https://project.test/functions/v1/send-email'
    and headers ->> 'x-cron-token' = 'cron-token')
   from net.sent));
update public.email_outbox set created_at = now() - interval '3 days';
delete from net.sent;
select pg_temp.chk('email: one more than 2 days old does not wake it', public.request_email_send() is null);
select pg_temp.chk('...and is given up, unsent',
  not exists (select 1 from net.sent)
  and (select attempts = 5 and last_error = 'Too old to send.' and sent_at is null from public.email_outbox));
delete from public.email_outbox;
insert into public.email_outbox (user_id, to_email, kind, subject, body, sent_at)
  select :'A1', 'a1@example.test', 'owed', 'Earlier', 'x', now() - interval '1 hour' from generate_series(1, 400);
select public.queue_email(:'A1', 'owed', 'Over the limit', 'x');
select pg_temp.chk('email: after 400 in 24 hours it waits',
  public.request_email_send() is null and public.email_batch(20) = '[]'::jsonb);
select pg_temp.as_user(:'A1');
select pg_temp.fails('email: players cannot take emails to send', 'select public.email_batch(20)', 'permission denied');
select pg_temp.fails('...or mark one sent', 'select public.email_done(1, true, null, false)', 'permission denied');
select pg_temp.fails('...or wake the sender', 'select public.request_email_send()', 'permission denied');
select pg_temp.as_user(null);
rollback;

-- USA Water Polo import, one person with two memberships (20261222050000): two rows that land on the same record and
-- are one person fold into one card, keeping the newest membership. Made-up people only.
\i supabase/migrations/20261222050000_usawp_two_memberships.sql
begin;
select pg_temp.tc('Pia Pairing', date '2000-05-05') as pia \gset
select pg_temp.tc('Margaret Mock', date '2001-03-03') as mock \gset
select pg_temp.tc('Danielle Dorsey', date '1999-09-09', null, null, null, null, array['Dani Dorsey']) as dorsey \gset
select pg_temp.tc('Robert Rook', date '1985-01-01', null, null, null, null, array['Bob Rook']) as rook \gset
select pg_temp.tc('Tess Thirty', date '1990-01-01') as thirty \gset
select pg_temp.tc('Mo Missing', date '1991-01-01') as missing \gset
select pg_temp.tc('Nell Noday', null) as noday \gset
select pg_temp.tc('Tri Triple', date '1993-03-03') as triple \gset
-- the record holds the older membership's number
select pg_temp.tc('Ola Oldnum', date '1994-04-04', '790002') as oldnum \gset
-- one-word names: no last name to compare
select pg_temp.tc('Sol', date '1980-01-01', '791002') as sol \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('dupes.csv', jsonb_build_array(
  -- the older membership comes first in the file: the kept one is chosen by expiry, not by order
  pg_temp.xr('Pia', 'Pairing', '5/6/2000', '710002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pia', 'Pairing', '5/5/2000', '710001', '1/1/2027', 'Current'),
  pg_temp.xr('Margaret', 'Mock', '3/3/2001', '720001', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Peggy', 'Mock', '3/3/2001', '720002', '1/1/2027', 'Current'),
  pg_temp.xr('Danielle', 'Dorsey', '9/9/1999', '730001', '1/1/2027', 'Current'),
  pg_temp.xr('Dani', 'Dorsey', '9/11/1999', '730002', '1/1/2022', 'Lapsed'),
  pg_temp.xr('Robert', 'Rook', '1/1/1985', '740001', '1/1/2027', 'Current'),
  pg_temp.xr('Bob', 'Rook', '1/2/1985', '740002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Tess', 'Thirty', '1/1/1990', '750001', '1/1/2027', 'Current'),
  pg_temp.xr('Tess', 'Thirty', '1/31/1990', '750002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Mo', 'Missing', '1/1/1991', '760001', '1/1/2027', 'Current'),
  pg_temp.xr('Mo', 'Missing', '', '760002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tri', 'Triple', '3/4/1993', '780001', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Tri', 'Triple', '3/3/1993', '780002', '1/1/2027', 'Current'),
  pg_temp.xr('Tri', 'Triple', '3/2/1993', '780003', '1/1/2023', 'Lapsed'),
  pg_temp.xr('Ola', 'Oldnum', '4/4/1994', '790001', '1/1/2027', 'Current'),
  pg_temp.xr('Ola', 'Oldnum', '4/5/1994', '790002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Sol', '', '1/1/1980', '791001', '1/1/2027', 'Current'),
  pg_temp.xr('Sky', '', '1/1/1980', '791002', '1/1/2021', 'Lapsed'))) as _ \gset
select id as f1 from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp2: same name, birthdays 1 day apart, one record: one person, the other folded into it',
  (select outcome = 'fill' and reason = 'name_birthday' and numbers = '{710001,710002}' and folded_into is null
          and memberships =
    '[{"number":"710001","birthday":"2000-05-05","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"710002","birthday":"2000-05-06","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'::jsonb
          and jsonb_array_length(candidates) = 1 and (candidates -> 0 ->> 'id')::uuid = :'pia'
   from usawp.run_people where run_id = :'f1' and last_name = 'Pairing' and numbers[1] = '710001')
  and (select outcome = 'folded' and reason = 'second_membership' and numbers = '{710002}' and memberships is null
              and folded_into = (select person from usawp.run_people where run_id = :'f1' and numbers[1] = '710001')
              and (candidates -> 0 ->> 'id')::uuid = :'pia'
       from usawp.run_people where run_id = :'f1' and last_name = 'Pairing' and numbers[1] = '710002'));
select pg_temp.chk('usawp2: a nickname (same last name and birthday, different first names) folds',
  (select first_name = 'Peggy' and numbers = '{720002,720001}' and jsonb_array_length(memberships) = 2
          and memberships -> 0 ->> 'number' = '720002'
   from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and folded_into is null)
  and (select first_name = 'Margaret' and outcome = 'folded'
              and folded_into = (select person from usawp.run_people where run_id = :'f1' and numbers[1] = '720002')
       from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and numbers[1] = '720001'));
select pg_temp.chk('usawp2: a combined person matches by its best membership (the older membership''s name and'
    ' birthday)',
  -- Peggy alone matches the record by last name only; the folded Margaret matches it by name and birthday
  (select first_name = 'Peggy' and outcome = 'fill' and reason = 'name_birthday'
          and candidates -> 0 -> 'would_fill' ? 'usaw_number' and (candidates -> 0 ->> 'id')::uuid = :'mock'
   from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and folded_into is null));
select pg_temp.chk('usawp2: similar first names (same first letter, same last name) with birthdays 2 days apart fold',
  (select first_name = 'Danielle' and outcome = 'fill' and numbers = '{730001,730002}'
    and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'f1' and last_name = 'Dorsey' and folded_into is null)
  and (select first_name = 'Dani' and outcome = 'folded' from usawp.run_people where run_id = :'f1'
    and numbers[1] = '730002'));
select pg_temp.chk('usawp2: first names with different first letters and birthdays 1 day apart are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
                                    and memberships is null and cardinality(numbers) = 1)
   from usawp.run_people where run_id = :'f1' and last_name = 'Rook'));
select pg_temp.chk('usawp2: same name, birthdays 30 days apart, are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'f1' and last_name = 'Thirty'));
select pg_temp.chk('usawp2: same name, one birthday missing, are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'f1' and last_name = 'Missing'));
select pg_temp.chk('usawp2: a name-only match stays a review card, now one card showing both memberships',
  (select outcome = 'review' and reason = 'name_only' and numbers = '{770001,770002}'
          and jsonb_array_length(memberships) = 2 and memberships -> 1 ->> 'number' = '770002'
          -- the two memberships disagree on the birthday, so Apply would leave the record's birthday alone
          and not (candidates -> 0 -> 'would_fill' ? 'birthday')
   from usawp.run_people where run_id = :'f1' and last_name = 'Noday' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'f1' and numbers[1] = '770002'));
select pg_temp.chk('usawp2: three memberships fold into the newest',
  (select outcome = 'fill' and numbers = '{780002,780003,780001}'
          and (select array_agg(m ->> 'number' order by o) from jsonb_array_elements(memberships) with ordinality x(m,
            o))
              = array['780002', '780003', '780001']
   from usawp.run_people where run_id = :'f1' and last_name = 'Triple' and folded_into is null)
  and (select count(*) = 2 and bool_and(outcome = 'folded' and folded_into = (
              select person from usawp.run_people where run_id = :'f1' and numbers[1] = '780002'))
       from usawp.run_people where run_id = :'f1' and last_name = 'Triple' and numbers[1] <> '780002'));
select pg_temp.chk('usawp2: a record holding the older membership''s number still fills in the newer one',
  (select outcome = 'fill' and reason = 'number' and numbers = '{790001,790002}'
          and candidates -> 0 -> 'would_fill' ? 'usaw_number' and (candidates -> 0 ->> 'id')::uuid = :'oldnum'
   from usawp.run_people where run_id = :'f1' and last_name = 'Oldnum' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'f1' and numbers[1] = '790002'));
select pg_temp.chk('usawp2: two people with no last name are not folded by the last-name rules',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null)
   from usawp.run_people where run_id = :'f1' and first_name in ('Sol', 'Sky')));
select jsonb_agg(to_jsonb(rp) order by person) as before_rematch from usawp.run_people rp where run_id = :'f1' \gset
select usawp.match(:'f1');
select pg_temp.chk('usawp2: matching the same run again gives the same people, numbers and memberships',
  (select jsonb_agg(to_jsonb(rp) order by person) from usawp.run_people rp where run_id = :'f1') =
    :'before_rematch'::jsonb);

-- the preview: one card per person, folded people counted
select public.coach_usawp_stage('pair.csv', jsonb_build_array(
  pg_temp.xr('Pia', 'Pairing', '5/6/2000', '710002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pia', 'Pairing', '5/5/2000', '710001', '1/1/2027', 'Unpaid'),
  pg_temp.xr('Tess', 'Thirty', '1/1/1990', '750001', '1/1/2027', 'Current'))) as pv \gset
select id as f2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: the preview counts folded people and lists none of them',
  (:'pv'::jsonb -> 'counts' ->> 'folded')::int = 1 and (:'pv'::jsonb -> 'counts' ->> 'two_memberships')::int = 1
  and (select count(*) = 0 from jsonb_array_elements(
         (:'pv'::jsonb -> 'fill') || (:'pv'::jsonb -> 'review') || (:'pv'::jsonb -> 'none') || (:'pv'::jsonb ->
           'no_change')
         || (:'pv'::jsonb -> 'needs_action') || (:'pv'::jsonb -> 'conflicts')) e
       where e -> 'numbers' ->> 0 = '710002')
  and (select e -> 'numbers' = '["710001","710002"]' and jsonb_array_length(e -> 'memberships') = 2
    and e -> 'folded_into' = 'null'
       from jsonb_array_elements(:'pv'::jsonb -> 'fill') e where e ->> 'last_name' = 'Pairing')
  and (select count(*) = 1 from jsonb_array_elements(:'pv'::jsonb -> 'needs_action') e where e ->> 'last_name' =
    'Pairing')
  and (:'pv'::jsonb -> 'counts' ->> 'conflicts')::int = 0
  and (select targets = '[]' and not needs_action and not conflict and outcome = 'folded'
              and (j ->> 'folded_into')::int = (select person from usawp.run_people where run_id = :'f2'
                and numbers[1] = '710001')
       from usawp.people_live(:'f2') where j -> 'numbers' ->> 0 = '710002'));

-- a coach confirms a combined card; the next import remembers both numbers and keeps it combined
select public.coach_usawp_stage('confirm1.csv', jsonb_build_array(
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'))) as _ \gset
select id as f3 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f3',
  (select person from usawp.run_people where run_id = :'f3' and folded_into is null and outcome = 'review'),
                                 'teamup', :'noday', 'same') as _ \gset
select public.coach_usawp_apply(:'f3') as _ \gset
select public.coach_usawp_stage('confirm2.csv', jsonb_build_array(
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'))) as pc \gset
select id as f4 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a combined card a coach confirmed stays combined at the next import',
  (select usaw_number = '770001' from teamup.customers where id = :'noday')
  and (select count(*) = 1 and bool_and(outcome in ('fill',
    'no_change') and reason = 'remembered' and numbers = '{770001,770002}'
                                        and jsonb_array_length(memberships) = 2)
       from usawp.run_people where run_id = :'f4' and folded_into is null)
  and (select count(*) = 1 and bool_and(outcome = 'folded' and numbers = '{770002}')
       from usawp.run_people where run_id = :'f4' and folded_into is not null)
  and (:'pc'::jsonb -> 'counts' ->> 'conflicts')::int = 0 and (:'pc'::jsonb -> 'counts' ->> 'folded')::int = 1);
rollback;

-- Apply on a combined card: fills the newer membership and saves the question on the record
begin;
select 'b0000000-0000-0000-0000-0000000000b1'::uuid as kay \gset
select pg_temp.acct(:'kay', 'Kay', 'Acctpair', null, '810001');
select pg_temp.tc('Tee Teamup', date '1997-07-07', '820001') as tee \gset
select pg_temp.tc('Una Unasked', date '1998-08-08', '830001') as una \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('ask.csv', jsonb_build_array(
  pg_temp.xr('Kay', 'Acctpair', '6/6/1996', '810001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Kay', 'Acctpair', '6/7/1996', '810002', '1/1/2027', 'Current'),
  pg_temp.xr('Tee', 'Teamup', '7/7/1997', '820001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tee', 'Teamup', '7/8/1997', '820002', '1/1/2027', 'Current'),
  pg_temp.xr('Una', 'Unasked', '8/8/1998', '830001', '1/1/2027', 'Current'))) as pv \gset
select id as fa from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) the account pair and the TeamUp pair each fold into one person',
  (select count(*) = 2 from usawp.run_people where run_id = :'fa' and outcome = 'folded'));
select memberships as kay_mem from usawp.run_people where run_id = :'fa' and last_name = 'Acctpair'
  and folded_into is null \gset
select public.coach_usawp_apply(:'fa') as ap \gset
select pg_temp.chk('usawp2: Apply fills the newer number, expiry and status, and asks the player',
  (select usaw_number = '810002' and usaw_status = 'Current'
          and usaw_choice = :'kay_mem'::jsonb and jsonb_array_length(usaw_choice) = 2
          and usaw_choice -> 0 ->> 'number' = '810002' and usaw_choice -> 1 ->> 'number' = '810001'
   from public.profiles where id = :'kay')
  and (:'ap'::jsonb ->> 'asked')::int = 2);
select pg_temp.chk('usawp2: Apply leaves the birthday alone when the two memberships disagree',
  (select birthday is null from public.profiles where id = :'kay'));
select pg_temp.chk('usawp2: Apply on a TeamUp record saves the question there',
  (select usaw_number = '820002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and birthday = date '1997-07-07'
          and jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '820002'
   from teamup.customers where id = :'tee')
  and (select usaw_choice is null from teamup.customers where id = :'una'));
select pg_temp.chk('usawp2: the roster keeps each membership under its own number with its own birthday and expiry',
  (select count(*) = 4 and bool_and(case member_number
            when '810001' then birthday = date '1996-06-06' and expires = date '2020-01-01'
            when '810002' then birthday = date '1996-06-07' and expires = date '2027-01-01'
            when '820001' then birthday = date '1997-07-07' and expires = date '2020-01-01'
            when '820002' then birthday = date '1997-07-08' and expires = date '2027-01-01' end)
   from usawp.roster where member_number in ('810001', '810002', '820001', '820002')));
select pg_temp.chk('usawp2: a folded person''s number is not a conflict',
  (:'pv'::jsonb -> 'counts' ->> 'conflicts')::int = 0 and (:'ap'::jsonb ->> 'conflicts')::int = 0);
select pg_temp.chk('usawp2: coach_members reports a player waiting to choose',
  (select usaw_choice_pending from public.coach_members() where id = :'kay')
  and (select count(*) = 1 from public.coach_members() where usaw_choice_pending));
select pg_temp.as_user(:'kay');
select pg_temp.fails('usawp2: a player still cannot write usaw_choice',
  $q$update public.profiles set usaw_choice = '[]' where id = auth.uid()$q$, 'permission denied');
rollback;

-- The player's answer to the two-memberships question, and the question's life: choosing, the next import, typing a
-- number, signing up from TeamUp, combining TeamUp records, closing the account, the log and the download. Made-up
-- people.
begin;
select 'b0000000-0000-0000-0000-0000000000c1'::uuid as pat \gset
select 'b0000000-0000-0000-0000-0000000000c2'::uuid as quin \gset
select 'b0000000-0000-0000-0000-0000000000c3'::uuid as ria \gset
select 'b0000000-0000-0000-0000-0000000000c4'::uuid as sid \gset
select 'b0000000-0000-0000-0000-0000000000c5'::uuid as wes \gset
select pg_temp.acct(:'pat', 'Pat', 'Pickone', null, '910001');
select pg_temp.acct(:'quin', 'Quin', 'Quickpick', null, '920001');
select pg_temp.acct(:'ria', 'Ria', 'Roundone', null, '930001');
select pg_temp.acct(:'sid', 'Sid', 'Sixdigits', null, '940001');
select pg_temp.acct(:'wes', 'Wes', 'Twice', null, '950001');
-- no expiry yet (the test profiles start with a far-off one): a choice of the number already held keeps a later expiry
update public.profiles set usaw_expires = null where id in (:'pat', :'quin', :'ria', :'sid', :'wes');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('choose1.csv', jsonb_build_array(
  pg_temp.xr('Pat', 'Pickone', '6/6/1996', '910001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pat', 'Pickone', '6/7/1996', '910002', '1/1/2027', 'Current'),
  pg_temp.xr('Quin', 'Quickpick', '2/2/1995', '920001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Quin', 'Quickpick', '2/3/1995', '920002', '1/1/2027', 'Current'),
  pg_temp.xr('Ria', 'Roundone', '3/3/1994', '930001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ria', 'Roundone', '3/4/1994', '930002', '1/1/2027', 'Current'),
  pg_temp.xr('Sid', 'Sixdigits', '4/4/1993', '940001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Sid', 'Sixdigits', '4/5/1993', '940002', '1/1/2027', 'Current'),
  pg_temp.xr('Wes', 'Twice', '5/5/1992', '950001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wes', 'Twice', '5/6/1992', '950002', '1/1/2027', 'Current'))) as _ \gset
select id as c1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'c1') as ap1 \gset
select pg_temp.chk('usawp2: (setup) five players are each asked which membership is theirs',
  (:'ap1'::jsonb ->> 'asked')::int = 5
  and (select count(*) = 5 from public.profiles where usaw_choice is not null and id in (:'pat', :'quin', :'ria',
    :'sid', :'wes')));

-- the question survives a second Apply before the player answers
select public.coach_usawp_stage('choose1b.csv', jsonb_build_array(
  pg_temp.xr('Wes', 'Twice', '5/5/1992', '950001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wes', 'Twice', '5/6/1992', '950002', '1/1/2027', 'Current'))) as _ \gset
select id as c1b from usawp.runs where status = 'staged' \gset
select to_jsonb(p) - 'updated_at' as wes_before from public.profiles p where id = :'wes' \gset
select public.coach_usawp_apply(:'c1b') as ap1b \gset
select pg_temp.chk('usawp2: a second Apply before the player answers keeps the question',
  (select usaw_choice is not null and jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '950002'
   from public.profiles where id = :'wes')
  and (:'ap1b'::jsonb ->> 'asked')::int = 1 and (:'ap1b'::jsonb ->> 'filled')::int = 0
  and (select to_jsonb(p) - 'updated_at' = :'wes_before'::jsonb from public.profiles p where id = :'wes'));

-- Pat picks the older membership
select usaw_status_as_of as pat_asof from public.profiles where id = :'pat' \gset
select pg_temp.as_user(:'pat');
select public.choose_usawp_membership('910001') as _ \gset
select pg_temp.chk('usawp2: choosing sets the number, expiry, status and birthday from the picked membership and'
    ' clears the question',
  (select usaw_number = '910001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed'
          and birthday = date '1996-06-06' and usaw_choice is null
   from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: choosing keeps the membership status',
  (select usaw_status = 'Lapsed' and usaw_status_as_of = :'pat_asof'::date from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: choosing remembers same for the pick and not the same for the others, answered by the'
    ' player',
  (select count(*) = 2 and bool_and(answered_by = :'pat' and profile_id = :'pat' and customer_id is null
                                    and answer = case member_number when '910001' then 'same' else 'not_same' end)
   from usawp.answers where profile_id = :'pat'));
select pg_temp.chk('usawp2: choosing writes a usawp_choice log line naming the player, without numbers',
  (select count(*) = 1 and bool_and(actor = :'pat' and subject_user = :'pat' and details = jsonb_build_object('record',
    :'pat'::text)
                                    and summary !~ '\d{6}' and details - 'record' = '{}'::jsonb)
   from public.activity_log where action = 'usawp_choice' and subject_user = :'pat'));
select pg_temp.fails('usawp2: choosing with nothing to choose fails',
  $q$select public.choose_usawp_membership('910001')$q$, 'There is nothing to choose.');

-- Quin picks the newer membership
select pg_temp.as_user(:'quin');
select public.choose_usawp_membership('920002') as _ \gset
select pg_temp.chk('usawp2: (setup) Quin kept the newer membership',
  (select usaw_number = '920002' and usaw_status = 'Current'
    and usaw_choice is null from public.profiles where id = :'quin'));

-- Ria still has her question
select pg_temp.as_user(:'ria');
select pg_temp.fails('usawp2: choosing a number that is not offered fails',
  $q$select public.choose_usawp_membership('999999')$q$, 'That membership is not one of yours.');
select pg_temp.fails('usawp2: a player cannot choose for someone else',
  $q$select public.choose_usawp_membership('910002')$q$, 'That membership is not one of yours.');
-- Wes still has his question: Ria passing one of his offered numbers gets the error, and Wes's record is untouched
select to_jsonb(p) as wes_open from public.profiles p where id = :'wes' \gset
select pg_temp.fails('usawp2: another signed-in player passing your offered number gets the error',
  $q$select public.choose_usawp_membership('950001')$q$, 'That membership is not one of yours.');
select pg_temp.chk('usawp2: another player passing your number leaves your record and answers untouched',
  (select to_jsonb(p) = :'wes_open'::jsonb and usaw_choice is not null from public.profiles p where id = :'wes')
  and not exists (select 1 from usawp.answers where member_number in ('950001', '950002')));
select pg_temp.chk('usawp2: a failed choice changes nothing',
  (select usaw_number = '930002' and usaw_choice is not null from public.profiles where id = :'ria')
  and (select usaw_choice is null and usaw_number = '910001' from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: Download my data includes the open question',
  (public.my_data() -> 'profile' -> 'usaw_choice') = (select usaw_choice from public.profiles where id = :'ria')
  and jsonb_array_length(public.my_data() -> 'profile' -> 'usaw_choice') = 2);

-- Sid types a different number: the question goes away (the player did not choose, so no answers either)
select pg_temp.as_user(:'sid');
set local role authenticated;
update public.profiles set usaw_number = '999888' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: a player typing a different member number clears the question',
  (select usaw_number = '999888' and usaw_choice is null
    and usaw_status is null from public.profiles where id = :'sid'));

-- the next import after the choices: nothing folds, the picked membership is remembered, the pick is not overwritten
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('choose2.csv', jsonb_build_array(
  pg_temp.xr('Pat', 'Pickone', '6/6/1996', '910001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pat', 'Pickone', '6/7/1996', '910002', '1/1/2027', 'Current'),
  pg_temp.xr('Quin', 'Quickpick', '2/2/1995', '920001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Quin', 'Quickpick', '2/3/1995', '920002', '1/1/2027', 'Current'))) as _ \gset
select id as c2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: the next import after a choice does not fold',
  (select count(*) = 0 from usawp.run_people where run_id = :'c2' and (outcome = 'folded' or memberships is not null)));
select public.coach_usawp_apply(:'c2') as ap2 \gset
select pg_temp.chk('usawp2: the next import after a choice fills the picked membership, older number included',
  (select usaw_number = '910001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed' and usaw_choice is null
   from public.profiles where id = :'pat')
  and (select usaw_number = '920002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is null
       from public.profiles where id = :'quin')
  and (:'ap2'::jsonb ->> 'asked')::int = 0);

-- a TeamUp person with a question signs up: the question comes to the account, and "details confirmed" stays
select pg_temp.tc('Tee Linkable', date '1997-07-07', '960001') as tee \gset
select pg_temp.tc('Una Linkable', date '1998-08-08', '970001') as una \gset
select pg_temp.tc('Vic Linkable', date '1999-09-09', '980001') as vic \gset
select public.coach_usawp_stage('choose3.csv', jsonb_build_array(
  pg_temp.xr('Tee', 'Linkable', '7/7/1997', '960001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tee', 'Linkable', '7/8/1997', '960002', '1/1/2027', 'Current'),
  pg_temp.xr('Una', 'Linkable', '8/8/1998', '970001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Una', 'Linkable', '8/9/1998', '970002', '1/1/2027', 'Current'),
  pg_temp.xr('Vic', 'Linkable', '9/9/1999', '980001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Vic', 'Linkable', '9/10/1999', '980002', '1/1/2027', 'Current'))) as _ \gset
select id as c3 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'c3') as ap3 \gset
select pg_temp.chk('usawp2: (setup) three TeamUp people hold a question',
  (select count(*) = 3 and bool_and(usaw_choice is not null) from teamup.customers where id in (:'tee', :'una',
    :'vic')));
select 'b0000000-0000-0000-0000-0000000000d1'::uuid as tacct \gset
select 'b0000000-0000-0000-0000-0000000000d2'::uuid as uacct \gset
select 'b0000000-0000-0000-0000-0000000000d3'::uuid as vacct \gset
select pg_temp.acct(:'tacct', 'Tee', 'Linkable', date '1997-07-07', '960001');
select pg_temp.acct(:'uacct', 'Una', 'Linkable', date '1998-08-08');
select pg_temp.acct(:'vacct', 'Vic', 'Linkable', date '1999-09-09', '555555');
update public.profiles set profile_confirmed_at = now() where id in (:'tacct', :'uacct', :'vacct');
select teamup.link(:'tee', :'tacct', :'D') as _ \gset
select teamup.link(:'una', :'uacct', :'D') as _ \gset
select teamup.link(:'vic', :'vacct', :'D') as _ \gset
select pg_temp.chk('usawp2: a TeamUp person''s question moves to their account when they sign up, without resetting'
    ' confirmed details',
  (select jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '960002' and usaw_number = '960001'
          and profile_confirmed_at is not null
   from public.profiles where id = :'tacct'));
select pg_temp.chk('usawp2: a TeamUp person''s question also moves to an account with no number, which takes the'
    ' number',
  (select usaw_choice is not null and usaw_number = '970002' from public.profiles where id = :'uacct'));
select pg_temp.chk('usawp2: a TeamUp person''s question does not move to an account with another number',
  (select usaw_choice is null and usaw_number = '555555' from public.profiles where id = :'vacct'));
select pg_temp.chk('usawp2: linking to an account with another number drops the question from the TeamUp record',
  (select usaw_choice is null and linked_user = :'vacct' from teamup.customers where id = :'vic'));

select pg_temp.as_user(:'tacct');
select public.choose_usawp_membership('960001') as _ \gset
select pg_temp.as_user(:'D');
select teamup.link(:'tee', :'tacct', :'D') as _ \gset
select pg_temp.chk('usawp2: linking moves the question off the TeamUp record',
  (select usaw_choice is null from teamup.customers where id = :'tee')
  and (select usaw_choice is null and usaw_number = '960001' from public.profiles where id = :'tacct'));

-- two TeamUp records combined: the question is kept
select pg_temp.tc('Kit Keeper', date '1990-10-10', '711111') as kit \gset
select pg_temp.tc('Kit Keeper', date '1990-10-10', '711111') as kit2 \gset
update teamup.customers set usaw_choice =
  '[{"number":"711111","birthday":"1990-10-10","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"711112","birthday":"1990-10-10","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kit2';
select teamup.merge(:'kit', :'kit2') as _ \gset
select pg_temp.chk('usawp2: combining two TeamUp records keeps the question',
  (select usaw_choice -> 0 ->> 'number' = '711111' and jsonb_array_length(usaw_choice) = 2
   from teamup.customers where id = :'kit') and not exists (select 1 from teamup.customers where id = :'kit2'));

-- closing the account clears the question and scrubs the player's own log line
select pg_temp.as_user(:'ria');
select public.choose_usawp_membership('930001') as _ \gset
select pg_temp.chk('usawp2: (setup) Ria chose, so her log line exists',
  exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'ria'));
update public.profiles set usaw_choice = '[{"number":"930001"}]'::jsonb where id = :'ria';
select pg_temp.as_user(:'D');
select public.close_account(:'ria') as _ \gset
select pg_temp.chk('usawp2: closing the account clears the question',
  (select usaw_choice is null and closed_at is not null from public.profiles where id = :'ria')
  and (select count(*) > 0 and bool_and(subject_name = 'Closed account' and actor_name = 'Closed account')
       from public.activity_log where action = 'usawp_choice' and subject_user = :'ria'));

select pg_temp.chk('usawp2: choose_usawp_membership runs for signed-in players and not for visitors',
  has_function_privilege('authenticated', 'public.choose_usawp_membership(text)', 'execute')
  and not has_function_privilege('anon', 'public.choose_usawp_membership(text)', 'execute'));
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;

-- an answer filed under the player's linked TeamUp record does not outlive their choice
begin;
select 'b0000000-0000-0000-0000-0000000000e1'::uuid as zed \gset
select pg_temp.acct(:'zed', 'Zed', 'Zeroes', null, '990001');
select pg_temp.tc('Zed Zeroes', date '1991-01-01', null, null, null, null, '{}', :'zed') as zedtu \gset
select pg_temp.tc('Zeddy Dupe', date '1980-01-01') as zdup \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('zed1.csv', jsonb_build_array(
  pg_temp.xr('Zed', 'Zeroes', '1/1/1991', '990001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zed', 'Zeroes', '1/2/1991', '990002', '1/1/2027', 'Current'))) as _ \gset
select id as z1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'z1') as _ \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'zdup', '990002', 'not_same', :'D', now());
select teamup.merge(:'zedtu', :'zdup') as _ \gset
select pg_temp.chk('usawp2: (setup) the linked TeamUp record holds a not_same for the newer number, and Zed has a'
    ' question',
  exists (select 1 from usawp.answers where customer_id = :'zedtu' and member_number = '990002' and answer = 'not_same')
  and (select usaw_choice is not null from public.profiles where id = :'zed'));
select pg_temp.as_user(:'zed');
select public.choose_usawp_membership('990002') as _ \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('zed2.csv', jsonb_build_array(
  pg_temp.xr('Zed', 'Zeroes', '1/1/1991', '990001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zed', 'Zeroes', '1/2/1991', '990002', '1/1/2027', 'Current'))) as _ \gset
select id as z2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: choosing also replaces answers filed under the player''s linked TeamUp record',
  not exists (select 1 from usawp.answers where customer_id = :'zedtu' and member_number in ('990001', '990002'))
  and exists (select 1 from usawp.run_people where run_id = :'z2' and numbers[1] = '990002' and outcome <> 'none'
              and jsonb_array_length(candidates) >= 1));
rollback;

-- USA Water Polo combines the two memberships: the next export has one row, and the question goes. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f1'::uuid as lou \gset
select pg_temp.acct(:'lou', 'Lou', 'Lateone', null, '861001');
update public.profiles set usaw_expires = null where id = :'lou';
select pg_temp.tc('Tia Teamclear', date '1992-02-02', '862001') as tia \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('combine1.csv', jsonb_build_array(
  pg_temp.xr('Lou', 'Lateone', '1/1/1990', '861001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Lou', 'Lateone', '1/2/1990', '861002', '1/1/2027', 'Current'),
  pg_temp.xr('Tia', 'Teamclear', '2/2/1992', '862001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tia', 'Teamclear', '2/3/1992', '862002', '1/1/2027', 'Current'))) as _ \gset
select id as g1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'g1') as _ \gset
select pg_temp.chk('usawp2: (setup) Lou and Tia are each asked which membership is theirs',
  (select usaw_number = '861002' and usaw_expires = date '2027-01-01'
    and usaw_choice is not null from public.profiles where id = :'lou')
  and (select usaw_number = '862002' and usaw_choice is not null from teamup.customers where id = :'tia'));
-- the next month USA Water Polo has combined them: one row each. Lou's is renewed; Tia's is unchanged (nothing to
-- fill).
select public.coach_usawp_stage('combine2.csv', jsonb_build_array(
  pg_temp.xr('Lou', 'Lateone', '1/2/1990', '861002', '1/1/2028', 'Current'),
  pg_temp.xr('Tia', 'Teamclear', '2/3/1992', '862002', '1/1/2027', 'Current'))) as _ \gset
select id as g2 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'g2') as apg2 \gset
select pg_temp.chk('usawp2: after USA Water Polo combines the memberships, the next import clears the question and'
    ' fills the new expiry',
  (select usaw_number = '861002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'lou')
  and not (select usaw_choice_pending from public.coach_members() where id = :'lou'));
select pg_temp.chk('usawp2: the question also clears on a record with nothing else to fill in, and Apply counts the'
    ' cleared questions',
  (select usaw_number = '862002' and usaw_expires = date '2027-01-01'
    and usaw_choice is null from teamup.customers where id = :'tia')
  and (:'apg2'::jsonb ->> 'cleared')::int = 2 and (:'apg2'::jsonb ->> 'asked')::int = 0);
rollback;

-- Choosing the number the record already holds never moves its expiry back. A question that came with a TeamUp record
-- at sign-up can sit on an account whose own expiry, for the same number, is later. Made-up people.
begin;
select pg_temp.tc('Kim Keeplater', date '1992-02-02') as kimtu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('keep1.csv', jsonb_build_array(
  pg_temp.xr('Kim', 'Keeplater', '2/2/1992', '863001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Kim', 'Keeplater', '2/3/1992', '863002', '1/1/2027', 'Unpaid'))) as _ \gset
select id as k1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'k1') as _ \gset
select 'b0000000-0000-0000-0000-0000000000f3'::uuid as kim \gset
select pg_temp.acct(:'kim', 'Kim', 'Keeplater', date '1992-02-02', '863002');
-- a later import renewed the account's own copy of that number
update public.profiles set usaw_expires = date '2028-01-01', usaw_status = 'Current',
  usaw_status_as_of = date '2099-01-01' where id = :'kim';
select teamup.link(:'kimtu', :'kim', :'D') as _ \gset
select pg_temp.chk('usawp2: (setup) Kim''s question came to the account, whose expiry for the same number is later',
  (select usaw_number = '863002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is not null
          and (select e ->> 'expires' from jsonb_array_elements(usaw_choice) e where e ->> 'number' = '863002') =
            '2027-01-01'
   from public.profiles where id = :'kim'));
select pg_temp.as_user(:'kim');
select public.choose_usawp_membership('863002') as _ \gset
select pg_temp.chk('usawp2: choosing the number the record already holds keeps its later expiry and status',
  (select usaw_number = '863002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'kim'));
rollback;

-- A player who types the older number has chosen it: the answers are saved, so the next import keeps it. Made-up
-- people.
begin;
select 'b0000000-0000-0000-0000-0000000000f4'::uuid as ty \gset
select 'b0000000-0000-0000-0000-0000000000f5'::uuid as uma \gset
select 'b0000000-0000-0000-0000-0000000000f7'::uuid as vee \gset
select pg_temp.acct(:'ty', 'Ty', 'Typeold', null, '870001');
select pg_temp.acct(:'uma', 'Uma', 'Typeother', null, '871001');
select pg_temp.acct(:'vee', 'Vee', 'Typelinked', null, '872001');
select pg_temp.tc('Vee Typelinked', date '1980-01-01', null, null, null, null, '{}', :'vee') as veetu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type1.csv', jsonb_build_array(
  pg_temp.xr('Ty', 'Typeold', '3/3/1991', '870001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ty', 'Typeold', '3/4/1991', '870002', '1/1/2027', 'Current'),
  pg_temp.xr('Uma', 'Typeother', '4/4/1991', '871001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Uma', 'Typeother', '4/5/1991', '871002', '1/1/2027', 'Current'),
  pg_temp.xr('Vee', 'Typelinked', '5/5/1991', '872001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Vee', 'Typelinked', '5/6/1991', '872002', '1/1/2027', 'Current'))) as _ \gset
select id as t1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'t1') as _ \gset
select pg_temp.chk('usawp2: (setup) Ty, Uma and Vee are asked, holding the newer numbers',
  (select count(*) = 3 and bool_and(usaw_choice is not null) from public.profiles where id in (:'ty', :'uma', :'vee'))
  and (select usaw_number = '870002' from public.profiles where id = :'ty'));
select usaw_status_as_of as ty_asof from public.profiles where id = :'ty' \gset
select pg_temp.as_user(:'ty');
set local role authenticated;
update public.profiles set usaw_number = '870001' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing the older, lapsed number on offer sets its expiry, status and birthday, as choosing'
    ' it does',
  (select usaw_number = '870001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed'
          and usaw_status_as_of = :'ty_asof'::date and birthday = date '1991-03-03'
   from public.profiles where id = :'ty'));
select pg_temp.chk('usawp2: typing a number on offer saves same for it and not the same for the others',
  (select usaw_number = '870001' and usaw_choice is null from public.profiles where id = :'ty')
  and (select count(*) = 2 and bool_and(profile_id = :'ty' and customer_id is null and answered_by = :'ty'
                                        and answer = case member_number when '870001' then 'same' else 'not_same' end)
       from usawp.answers where member_number in ('870001', '870002')));
select pg_temp.chk('usawp2: typing a number on offer writes one usawp_choice log line, as choosing does, without'
    ' numbers',
  (select count(*) = 1 and bool_and(actor = :'ty' and actor_name = 'Ty Typeold' and subject_name = 'Ty Typeold'
                                    and summary = 'Chose their USA Water Polo membership'
                                    and details = jsonb_build_object('record', :'ty'::text))
   from public.activity_log where action = 'usawp_choice' and subject_user = :'ty'));
-- Vee's linked TeamUp record holds an older answer on the number Vee types
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'veetu', '872001', 'not_same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'vee');
set local role authenticated;
update public.profiles set usaw_number = ' 872001 ' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing a number on offer replaces earlier answers on those numbers, a linked TeamUp'
    ' record''s too',
  (select usaw_choice is null from public.profiles where id = :'vee')
  and (select count(*) = 2 and bool_and(profile_id = :'vee'
    and answer = case member_number when '872001' then 'same' else 'not_same' end)
       from usawp.answers where member_number in ('872001', '872002'))
  and not exists (select 1 from usawp.answers where customer_id = :'veetu'));
select to_jsonb(p) - 'updated_at' as uma_before from public.profiles p where id = :'uma' \gset
select pg_temp.as_user(:'uma');
set local role authenticated;
update public.profiles set usaw_number = ' 871002 ' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: a number change of whitespace only keeps the question, the status and the answers',
  (select usaw_choice is not null and usaw_status = 'Current' and usaw_status_as_of is not null
          and to_jsonb(p) - 'updated_at' - 'usaw_number' = :'uma_before'::jsonb - 'usaw_number'
   from public.profiles p where id = :'uma')
  and not exists (select 1 from usawp.answers where profile_id = :'uma'));
set local role authenticated;
update public.profiles set usaw_number = '999777' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing a number not on offer clears the question and saves no answers',
  (select usaw_number = '999777' and usaw_choice is null from public.profiles where id = :'uma')
  and not exists (select 1 from usawp.answers where profile_id = :'uma'));
select pg_temp.chk('usawp2: typing a number not on offer, or the same number with other spacing, writes no'
    ' usawp_choice line',
  not exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'uma'));
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type2.csv', jsonb_build_array(
  pg_temp.xr('Ty', 'Typeold', '3/3/1991', '870001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ty', 'Typeold', '3/4/1991', '870002', '1/1/2027', 'Current'))) as _ \gset
select id as t2 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'t2') as apt2 \gset
select pg_temp.chk('usawp2: after typing the older number, the next import with both rows keeps it and does not ask'
    ' again',
  (select usaw_number = '870001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed' and usaw_choice is null
   from public.profiles where id = :'ty')
  and (:'apt2'::jsonb ->> 'asked')::int = 0);
rollback;

-- Linking is not choosing: a link that fills an account's empty number with one of the question's numbers, and brings
-- no
-- newer status, moves the question to the account and saves no answers or log line. Made-up people.
begin;
select pg_temp.tc('Lux Linkfill', date '1993-03-13') as luxtu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('linkfill.csv', jsonb_build_array(
  pg_temp.xr('Lux', 'Linkfill', '3/13/1993', '874001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Lux', 'Linkfill', '3/14/1993', '874002', '1/1/2027', 'Current'))) as _ \gset
select id as lf1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'lf1') as _ \gset
select 'b0000000-0000-0000-0000-0000000001a2'::uuid as lux \gset
select pg_temp.acct(:'lux', 'Lux', 'Linkfill', date '1993-03-13', null);
-- the account's own status date is later than the record's, so the link brings no newer status
update public.profiles set usaw_status_as_of = date '2099-01-01' where id = :'lux';
select pg_temp.chk('usawp2: (setup) Lux''s TeamUp record holds the question and the newer number; the account has no'
    ' number',
  (select usaw_number = '874002' and jsonb_array_length(usaw_choice) = 2 from teamup.customers where id = :'luxtu')
  and (select usaw_number is null from public.profiles where id = :'lux'));
select teamup.link(:'luxtu', :'lux', :'D') as _ \gset
select pg_temp.chk('usawp2: a link that fills an offered number moves the question and is not taken as the player'
    ' choosing',
  (select usaw_number = '874002' and jsonb_array_length(usaw_choice) = 2 from public.profiles where id = :'lux')
  and (select usaw_choice is null from teamup.customers where id = :'luxtu')
  and not exists (select 1 from usawp.answers where profile_id = :'lux')
  and not exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'lux'));
rollback;

-- Typing an offered number in the same save as a new expiry or birthday (the profile form saves them together): what
-- the
-- player typed wins over the export's copy. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001a1'::uuid as wyn \gset
select pg_temp.acct(:'wyn', 'Wyn', 'Typeboth', null, '873001');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type2.csv', jsonb_build_array(
  pg_temp.xr('Wyn', 'Typeboth', '6/6/1991', '873001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wyn', 'Typeboth', '6/7/1991', '873002', '1/1/2027', 'Current'))) as _ \gset
select id as w1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'w1') as _ \gset
select pg_temp.chk('usawp2: (setup) Wyn is asked, holding the newer number',
  (select usaw_number = '873002' and usaw_choice is not null from public.profiles where id = :'wyn'));
select pg_temp.as_user(:'wyn');
set local role authenticated;
update public.profiles set usaw_number = ' 873001 ', usaw_expires = date '2028-06-30', birthday = date '1991-06-08'
where id = auth.uid();
reset role;
select pg_temp.as_user(null);
select pg_temp.chk('usawp2: typing an offered number with a new expiry and birthday in the same save keeps what was'
    ' typed',
  (select usaw_number = '873001' and usaw_expires = date '2028-06-30' and birthday = date '1991-06-08'
          and usaw_status is null and usaw_status_as_of is null and usaw_choice is null
   from public.profiles where id = :'wyn')
  and (select count(*) = 1 from usawp.answers where profile_id = :'wyn' and member_number = '873001'
    and answer = 'same'));
rollback;

-- Apply compares a membership's birthday as a date, whatever the session's date format. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f6'::uuid as bea \gset
select pg_temp.acct(:'bea', 'Bea', 'Bdaytext', null, '880001');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('bday.csv', jsonb_build_array(
  -- the same birthday under two first names (a nickname): the stage keeps them two people, and they fold
  pg_temp.xr('Beatrice', 'Bdaytext', '2/2/1990', '880001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Bea', 'Bdaytext', '2/2/1990', '880002', '1/1/2027', 'Current'))) as _ \gset
select id as b1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) Bea''s two memberships fold and agree on the birthday',
  (select jsonb_array_length(memberships) = 2 from usawp.run_people where run_id = :'b1' and folded_into is null));
set local datestyle = 'SQL, MDY';
select public.coach_usawp_apply(:'b1') as _ \gset
reset datestyle;
select pg_temp.chk('usawp2: Apply fills the birthday the memberships agree on, whatever the date format',
  (select birthday = date '1990-02-02' and usaw_number = '880002'
    and usaw_choice is not null from public.profiles where id = :'bea'));
rollback;

-- A mixed group (one row a sure match by a remembered answer, the other not) does not fold. Made-up people.
begin;
select pg_temp.tc('Mia Mixed', date '1993-03-03') as mia \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'mia', '890001', 'same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('mixed.csv', jsonb_build_array(
  pg_temp.xr('Mia', 'Mixed', '3/3/1993', '890001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Mia', 'Mixed', '3/4/1993', '890002', '1/1/2027', 'Current'))) as _ \gset
select id as m1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a mixed group (one sure match by a remembered answer, one not) does not fold and stays'
    ' shared-record cards',
  (select count(*) = 2 and bool_and(folded_into is null and memberships is null and cardinality(numbers) = 1
                                    and (candidates -> 0 ->> 'id')::uuid = :'mia')
   from usawp.run_people where run_id = :'m1')
  and (select outcome in ('fill',
    'no_change') and reason = 'remembered' from usawp.run_people where run_id = :'m1' and numbers[1] = '890001')
  and (select outcome = 'review' and reason = 'shared_record' from usawp.run_people where run_id = :'m1'
    and numbers[1] = '890002'));
rollback;

-- The fold is judged over the people who pass the same-person rule together: an unrelated row on the same record with
-- the opposite kind of match (a remembered answer) does not stop a pair folding, and stays its own card. A folded
-- person's card cannot be answered. Made-up people.
begin;
select pg_temp.tc('Hal Hybrid', date '1994-06-06') as hal \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'hal', '891003', 'same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('unrelated.csv', jsonb_build_array(
  pg_temp.xr('Hal', 'Hybrid', '6/6/1994', '891001', '1/1/2027', 'Current'),
  pg_temp.xr('Hal', 'Hybrid', '6/7/1994', '891002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zoe', 'Zzother', '1/1/1980', '891003', '1/1/2021', 'Current'))) as _ \gset
select id as u1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a pair folds even when an unrelated row on the record is matched by a remembered answer',
  (select numbers = '{891001,891002}' and jsonb_array_length(memberships) = 2 and folded_into is null
   from usawp.run_people where run_id = :'u1' and numbers[1] = '891001')
  and (select outcome = 'folded' and folded_into = (select person from usawp.run_people where run_id = :'u1'
    and numbers[1] = '891001')
       from usawp.run_people where run_id = :'u1' and numbers[1] = '891002'));
select pg_temp.chk('usawp2: the unrelated row stays its own card',
  (select folded_into is null and memberships is null and numbers = '{891003}' and outcome in ('fill', 'no_change')
          and reason = 'remembered' and (candidates -> 0 ->> 'id')::uuid = :'hal'
   from usawp.run_people where run_id = :'u1' and numbers[1] = '891003'));
select pg_temp.fails('usawp2: a coach cannot answer a folded person''s card',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'same')$q$, :'u1',
         (select person from usawp.run_people where run_id = :'u1' and numbers[1] = '891002'), :'hal'),
  'That membership is shown on another card');
select pg_temp.chk('usawp2: the refused answer saves nothing',
  not exists (select 1 from usawp.answers where member_number in ('891001', '891002')));
rollback;

-- Apply clears the question only when USA Water Polo really combined the memberships: not while the other offered
-- number is still in the file, even if the two rows stopped folding. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f8'::uuid as nan \gset
select pg_temp.acct(:'nan', 'Nan', 'Notyet', null, '864001');
update public.profiles set usaw_expires = null where id = :'nan';
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('still1.csv', jsonb_build_array(
  pg_temp.xr('Nan', 'Notyet', '1/1/1990', '864001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Nan', 'Notyet', '1/2/1990', '864002', '1/1/2027', 'Current'))) as _ \gset
select id as s1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'s1') as _ \gset
select pg_temp.chk('usawp2: (setup) Nan is asked, holding the newer number',
  (select usaw_number = '864002' and usaw_choice is not null from public.profiles where id = :'nan'));
-- the older membership's name changed, so the rows no longer fold, but both numbers are still in the file
select public.coach_usawp_stage('still2.csv', jsonb_build_array(
  pg_temp.xr('Nan', 'Notyet', '1/2/1990', '864002', '1/1/2028', 'Current'),
  pg_temp.xr('Xan', 'Elsewhere', '1/1/1990', '864001', '1/1/2020', 'Lapsed'))) as _ \gset
select id as s2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) the two rows no longer fold',
  (select count(*) = 0 from usawp.run_people where run_id = :'s2' and (outcome = 'folded' or memberships is not null)));
select public.coach_usawp_apply(:'s2') as aps2 \gset
select pg_temp.chk('usawp2: Apply keeps the question while another offered number is still in the file',
  (select usaw_number = '864002' and usaw_expires = date '2028-01-01'
    and usaw_choice is not null from public.profiles where id = :'nan')
  and (:'aps2'::jsonb ->> 'cleared')::int = 0);
rollback;

-- Choosing the number the record already holds, with the same expiry: the record's expiry and status stay. Made-up
-- people.
begin;
select pg_temp.tc('Eve Equalexp', date '1992-02-02') as evetu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('equal1.csv', jsonb_build_array(
  pg_temp.xr('Eve', 'Equalexp', '2/2/1992', '865001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Eve', 'Equalexp', '2/3/1992', '865002', '1/1/2027', 'Unpaid'))) as _ \gset
select id as e1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'e1') as _ \gset
select 'b0000000-0000-0000-0000-0000000000f9'::uuid as eve \gset
select pg_temp.acct(:'eve', 'Eve', 'Equalexp', date '1992-02-02', '865002');
update public.profiles set usaw_expires = date '2027-01-01', usaw_status = 'Current',
  usaw_status_as_of = date '2099-01-01' where id = :'eve';
select teamup.link(:'evetu', :'eve', :'D') as _ \gset
select pg_temp.chk('usawp2: (setup) Eve''s question came to the account, whose expiry for the same number is the same',
  (select usaw_number = '865002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is not null
   from public.profiles where id = :'eve'));
select pg_temp.as_user(:'eve');
select public.choose_usawp_membership('865002') as _ \gset
select pg_temp.chk('usawp2: choosing the number the record already holds, with the same expiry, keeps the record''s'
    ' status',
  (select usaw_number = '865002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'eve'));
rollback;

-- The remembered choice trims the offered numbers and saves each once. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000fa'::uuid as rae \gset
select pg_temp.acct(:'rae', 'Rae', 'Remember', null, '866001');
insert into usawp.answers (profile_id, member_number, answer, answered_by, answered_at)
values (:'rae', '866002', 'same', :'rae', now() - interval '1 day');
select usawp.remember_choice(:'rae', '[{"number":" 866001 "},{"number":"866001"},{"number":"866002 "}]', ' 866001',
  :'rae');
select pg_temp.chk('usawp2: remembering a choice trims the numbers, saves each once and replaces earlier answers',
  (select count(*) = 2
    and bool_and(answer = case member_number when '866001' then 'same' when '866002' then 'not_same' end)
   from usawp.answers where profile_id = :'rae'));
rollback;

-- Combining TeamUp records: a question merged into a record linked to an account goes to the account by the sign-up
-- link's rule, and the kept record's own question wins over the other's. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000fb'::uuid as lin \gset
select 'b0000000-0000-0000-0000-0000000000fc'::uuid as max \gset
select pg_temp.acct(:'lin', 'Lin', 'Linkedkeep', null, '867001');
select pg_temp.acct(:'max', 'Max', 'Mismatch', null, '555444');
select pg_temp.tc('Lin Linkedkeep', date '1990-01-01', null, null, null, null, '{}', :'lin') as lintu \gset
select pg_temp.tc('Lin Linkedkeep', date '1990-01-01', '867001') as lind \gset
select pg_temp.tc('Max Mismatch', date '1991-01-01', null, null, null, null, '{}', :'max') as maxtu \gset
select pg_temp.tc('Max Mismatch', date '1991-01-01', '868001') as maxd \gset
select pg_temp.tc('Kai Keepsown', date '1992-01-01', '869101') as kai \gset
select pg_temp.tc('Kai Keepsown', date '1992-01-01', '869101') as kai2 \gset
update teamup.customers set usaw_choice =
  '[{"number":"867001","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"867002","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'lind';
update teamup.customers set usaw_choice =
  '[{"number":"868001","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"868002","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'maxd';
update teamup.customers set usaw_choice =
  '[{"number":"869101","birthday":"1992-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"869102","birthday":"1992-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kai';
update teamup.customers set usaw_choice =
  '[{"number":"869101","birthday":"1992-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"869103","birthday":"1992-01-03","expires":"2021-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kai2';
select usaw_choice as lin_q from teamup.customers where id = :'lind' \gset
select usaw_choice as max_q from teamup.customers where id = :'maxd' \gset
select usaw_choice as kai_q from teamup.customers where id = :'kai' \gset
select pg_temp.as_user(:'D');
select teamup.merge(:'lintu', :'lind') as _ \gset
select teamup.merge(:'maxtu', :'maxd') as _ \gset
select teamup.merge(:'kai', :'kai2') as _ \gset
select pg_temp.chk('usawp2: combining into a record linked to an account moves the question to the account and off the'
    ' record',
  (select usaw_choice = :'lin_q'::jsonb and usaw_number = '867001' from public.profiles where id = :'lin')
  and (select usaw_choice is null from teamup.customers where id = :'lintu'));
select pg_temp.chk('usawp2: combining into a record linked to an account with another number drops the question from'
    ' the record',
  (select usaw_choice is null and usaw_number = '555444' from public.profiles where id = :'max')
  and (select usaw_choice is null from teamup.customers where id = :'maxtu'));
select pg_temp.chk('usawp2: combining two records that both hold a question keeps the kept record''s own',
  (select usaw_choice = :'kai_q'::jsonb from teamup.customers where id = :'kai'));
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;

-- More fold shapes: the 7-day boundary, a third row that fails the rule, a group whose best rule is 6, the birthday
-- filled on a TeamUp record when the memberships agree. Made-up people.
begin;
select pg_temp.tc('Sev Seven', date '1990-01-01') as sev \gset
select pg_temp.tc('Ate Eight', date '1990-01-01') as ate \gset
select pg_temp.tc('Thea Thirdrow', date '1993-05-05') as thea \gset
select pg_temp.tc('Sixto Sixrule', date '1980-01-01') as sixto \gset
select pg_temp.tc('Cal Bdayagree', null, '869001') as cal \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('shapes.csv', jsonb_build_array(
  pg_temp.xr('Sev', 'Seven', '1/1/1990', '892001', '1/1/2027', 'Current'),
  pg_temp.xr('Sev', 'Seven', '1/8/1990', '892002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ate', 'Eight', '1/1/1990', '893001', '1/1/2027', 'Current'),
  pg_temp.xr('Ate', 'Eight', '1/9/1990', '893002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Thea', 'Thirdrow', '5/5/1993', '894001', '1/1/2027', 'Current'),
  pg_temp.xr('Thea', 'Thirdrow', '5/6/1993', '894002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Thea', 'Thirdrow', '6/5/1993', '894003', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Sixto', 'Sixrule', '2/2/1985', '895001', '1/1/2027', 'Current'),
  pg_temp.xr('Sixto', 'Sixrule', '2/3/1985', '895002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Calvin', 'Bdayagree', '7/7/1990', '869001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Cal', 'Bdayagree', '7/7/1990', '869002', '1/1/2027', 'Current'))) as _ \gset
select id as h1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: birthdays exactly 7 days apart fold',
  (select numbers = '{892001,892002}' and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'h1' and last_name = 'Seven' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '892002'));
select pg_temp.chk('usawp2: birthdays 8 days apart do not fold',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'h1' and last_name = 'Eight'));
select pg_temp.chk('usawp2: in a group of three, two fold and the third, failing the rule, stays its own card',
  (select numbers = '{894001,894002}' and jsonb_array_length(memberships) = 2 and outcome = 'review'
    and reason = 'shared_record'
   from usawp.run_people where run_id = :'h1' and numbers[1] = '894001')
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '894002')
  and (select outcome = 'review' and reason = 'shared_record' and folded_into is null and memberships is null
    and numbers = '{894003}'
       from usawp.run_people where run_id = :'h1' and numbers[1] = '894003'));
select pg_temp.chk('usawp2: a group whose best rule is 6 (name, other birthday) folds into one review card',
  (select outcome = 'review' and reason = 'birthday_differs' and numbers = '{895001,895002}'
    and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'h1' and last_name = 'Sixrule' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '895002'));
select pg_temp.chk('usawp2: (setup) Cal''s memberships fold and the card fills in by the older membership''s number',
  (select outcome = 'fill' and reason = 'number' and numbers = '{869002,869001}'
   from usawp.run_people where run_id = :'h1' and last_name = 'Bdayagree' and folded_into is null));
select public.coach_usawp_apply(:'h1') as _ \gset
select pg_temp.chk('usawp2: Apply fills the birthday on a TeamUp record when the memberships agree on it',
  (select birthday = date '1990-07-07' and usaw_number = '869002' and usaw_expires = date '2027-01-01'
    and usaw_choice is not null
   from teamup.customers where id = :'cal'));
rollback;

-- The kept membership is picked among the people who fold together: an unrelated person on the same record with a later
-- expiry neither becomes the kept one nor stops the pair folding. Made-up people.
begin;
-- the record holds the unrelated person's number, so all three rows land on it
select pg_temp.tc('Gus Groupkeep', date '1990-01-01', '896103') as gus \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('keeper.csv', jsonb_build_array(
  pg_temp.xr('Gus', 'Groupkeep', '1/1/1990', '896101', '1/1/2027', 'Current'),
  pg_temp.xr('Gus', 'Groupkeep', '1/2/1990', '896102', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Opal', 'Otherone', '5/5/1985', '896103', '1/1/2029', 'Current'))) as _ \gset
select id as kp1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a pair folds, keeping the newer of the two, when an unrelated person on the record has a'
    ' later expiry',
  (select numbers = '{896101,896102}' and jsonb_array_length(memberships) = 2
    and memberships -> 0 ->> 'number' = '896101'
          and folded_into is null and (candidates -> 0 ->> 'id')::uuid = :'gus'
   from usawp.run_people where run_id = :'kp1' and numbers[1] = '896101')
  and (select outcome = 'folded' and folded_into = (select person from usawp.run_people where run_id = :'kp1'
    and numbers[1] = '896101')
       from usawp.run_people where run_id = :'kp1' and numbers[1] = '896102'));
select pg_temp.chk('usawp2: the unrelated person with the later expiry stays its own card',
  (select outcome = 'review' and folded_into is null and memberships is null and numbers = '{896103}'
          and (candidates -> 0 ->> 'id')::uuid = :'gus'
   from usawp.run_people where run_id = :'kp1' and numbers[1] = '896103'));
rollback;

-- Three memberships for one person: Apply asks with all three, and coach_members says how many. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001c1'::uuid as tre \gset
select 'b0000000-0000-0000-0000-0000000001c2'::uuid as duo \gset
select pg_temp.acct(:'tre', 'Tre', 'Threeway', null, '878101');
select pg_temp.acct(:'duo', 'Duo', 'Twoway', null, '879101');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('three.csv', jsonb_build_array(
  pg_temp.xr('Tre', 'Threeway', '3/3/1993', '878101', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Tre', 'Threeway', '3/4/1993', '878102', '1/1/2027', 'Current'),
  pg_temp.xr('Tre', 'Threeway', '3/5/1993', '878103', '1/1/2023', 'Lapsed'),
  pg_temp.xr('Duo', 'Twoway', '4/4/1994', '879101', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Duo', 'Twoway', '4/5/1994', '879102', '1/1/2027', 'Current'))) as _ \gset
select id as th1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'th1') as apth \gset
select pg_temp.chk('usawp2: a three-membership fold asks with three entries, newest first',
  (select usaw_number = '878102' and jsonb_array_length(usaw_choice) = 3
          and (select array_agg(m ->> 'number' order by o) from jsonb_array_elements(usaw_choice) with ordinality x(m,
            o))
              = array['878102', '878103', '878101']
   from public.profiles where id = :'tre')
  and (:'apth'::jsonb ->> 'asked')::int = 2);
select pg_temp.chk('usawp2: coach_members says how many memberships the question offers: 3, 2, or none without a'
    ' question',
  (select usaw_choice_pending and usaw_choice_count = 3 from public.coach_members() where id = :'tre')
  and (select usaw_choice_pending and usaw_choice_count = 2 from public.coach_members() where id = :'duo')
  and not exists (select 1 from public.coach_members() where usaw_choice_count is not null and id not in (:'tre',
    :'duo'))
  and not exists (select 1 from public.coach_members() where (usaw_choice_count is null) = usaw_choice_pending));
rollback;

-- A linked TeamUp record never keeps a question: the player only sees the account's. Signing up and combining move it
-- to the account (which has none, and holds one of its numbers or none) or drop it; the next import asks on the account
-- if the memberships are still there. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001b1'::uuid as ada \gset
select 'b0000000-0000-0000-0000-0000000001b2'::uuid as cy \gset
select 'b0000000-0000-0000-0000-0000000001b3'::uuid as dee \gset
select pg_temp.acct(:'ada', 'Ada', 'Ownquestion', null, '874101');
select pg_temp.acct(:'cy', 'Cy', 'Mergeasked', null, '876101');
-- another last name on the account, so the export matches only the TeamUp record
select pg_temp.acct(:'dee', 'Dee', 'Joinslater', null);
update public.profiles set usaw_choice =
  '[{"number":"874101","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"874102","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'ada';
update public.profiles set usaw_choice =
  '[{"number":"876101","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"876102","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'cy';
select usaw_choice as ada_q from public.profiles where id = :'ada' \gset
select usaw_choice as cy_q from public.profiles where id = :'cy' \gset
select pg_temp.tc('Ada Ownquestion', date '1990-01-01', '874201') as adatu \gset
select pg_temp.tc('Cy Mergeasked', date '1991-01-01', null, null, null, null, '{}', :'cy') as cytu \gset
select pg_temp.tc('Cy Mergeasked', date '1991-01-01', '876201') as cyd \gset
select pg_temp.tc('Dee Linklater', date '1992-02-02') as deetu \gset
update teamup.customers set usaw_choice =
  '[{"number":"874201","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"874202","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'adatu';
update teamup.customers set usaw_choice =
  '[{"number":"876201","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"876202","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'cyd';
select pg_temp.as_user(:'D');
select teamup.link(:'adatu', :'ada', :'D') as _ \gset
select pg_temp.chk('usawp2: linking to an account with its own question drops the TeamUp record''s, and the account'
    ' keeps its own',
  (select usaw_choice is null and linked_user = :'ada' from teamup.customers where id = :'adatu')
  and (select usaw_choice = :'ada_q'::jsonb and usaw_number = '874101' from public.profiles where id = :'ada'));
select teamup.merge(:'cytu', :'cyd') as _ \gset
select pg_temp.chk('usawp2: combining into a linked record whose account has a question drops the other''s, and the'
    ' account keeps its own',
  (select usaw_choice is null and linked_user = :'cy' from teamup.customers where id = :'cytu')
  and (select usaw_choice = :'cy_q'::jsonb from public.profiles where id = :'cy')
  and not exists (select 1 from teamup.customers where id = :'cyd'));
-- Dee signs up between the upload and Apply: Apply puts no question on the record that is now linked
select public.coach_usawp_stage('linklater.csv', jsonb_build_array(
  pg_temp.xr('Dee', 'Linklater', '2/2/1992', '877101', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Dee', 'Linklater', '2/3/1992', '877102', '1/1/2027', 'Current'))) as _ \gset
select id as ll1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) Dee''s two memberships fold onto the unlinked TeamUp record',
  (select jsonb_array_length(memberships) = 2 and (candidates -> 0 ->> 'id')::uuid = :'deetu'
   from usawp.run_people where run_id = :'ll1' and folded_into is null));
select teamup.link(:'deetu', :'dee', :'D') as _ \gset
select public.coach_usawp_apply(:'ll1') as apll \gset
select pg_temp.chk('usawp2: Apply puts no question on a TeamUp record linked since the upload, and does not count it'
    ' as asked',
  (select usaw_choice is null from teamup.customers where id = :'deetu')
  and (:'apll'::jsonb ->> 'asked')::int = 0);
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;

-- ---- the renewal handoff for the switch from TeamUp (20261222060000_renewal_handoff.sql) ----
\i supabase/migrations/20261222060000_renewal_handoff.sql
begin;
reset role;
\set RH_CONN e4a00000-0000-0000-0000-000000000001
\set RH_SUB e4a00000-0000-0000-0000-000000000002
\set RH_EARLY e4a00000-0000-0000-0000-000000000003
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'RH_CONN', 'rh.conn@x.com', '{"full_name":"Rae Connected"}'),
  (:'RH_SUB', 'rh.sub@x.com', '{"full_name":"Sid Subscribed"}'),
  (:'RH_EARLY', 'rh.early@x.com', '{"full_name":"Eli Early"}');
insert into teamup.customers (email, name, linked_user) values
  ('rh.conn@x.com', 'Rae Connected', :'RH_CONN'), ('rh.loose@x.com', 'Lou Loose', null),
  ('rh.annual@x.com', 'Ann Annual', null), ('rh.comp@x.com', 'Cam Comp', null), ('rh.failed@x.com', 'Fay Failed', null),
  ('rh.pack@x.com', 'Pat Pack', null), ('rh.sub@x.com', 'Sid Subscribed', :'RH_SUB'), ('rh.early@x.com', 'Eli Early',
    :'RH_EARLY');
-- Start dates 10 days ago: the next TeamUp billing date is about three weeks away (a month, or three, from the start).
insert into teamup.memberships (email, customer_name, membership, type, status, start_date, expiration_date) values
  ('rh.conn@x.com', 'Rae Connected', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.loose@x.com', 'Lou Loose', 'Tsunami Quarterly', 'recurring', 'active', current_date - 10, null),
  ('rh.annual@x.com', 'Ann Annual', 'Tsunami Annual', 'prepaid', 'active', current_date - 100, current_date + 265),
  ('rh.comp@x.com', 'Cam Comp', 'Complimentary', 'recurring', 'active', current_date - 10, null),
  ('rh.failed@x.com', 'Fay Failed', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.pack@x.com', 'Pat Pack', '10 Pack', 'pack', 'active', current_date - 10, current_date + 100),
  ('rh.sub@x.com', 'Sid Subscribed', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.early@x.com', 'Eli Early', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, customer_membership)
  values ('rh.failed@x.com', 'Fay Failed', 'Failed', current_date - 10, 6000, 'Tsunami Monthly');
-- Sid bought Monthly here, starting when his TeamUp cover ends; Eli's subscription here is paid only to next week.
insert into public.memberships (user_id, plan_id, status, current_period_end, source, stripe_subscription_id) values
  (:'RH_SUB', :'MONTHLY', 'trialing', ((current_date + 60)::timestamp at time zone 'America/Los_Angeles'), 'stripe',
    'sub_rh_sid'),
  (:'RH_EARLY', :'MONTHLY', 'active', ((current_date + 7)::timestamp at time zone 'America/Los_Angeles'), 'stripe',
    'sub_rh_eli');
select pg_temp.as_user(:'SC_ADMIN');
create temp table rh on commit drop as select * from public.coach_renewal_handoff() where email like 'rh.%@x.com';
select pg_temp.chk('renewal handoff: one row per TeamUp person with a membership; a class pack is not a renewal',
  (select count(*) = 7 from rh) and not exists (select 1 from rh where email = 'rh.pack@x.com'));
select pg_temp.chk('...a connected Monthly: TeamUp''s next charge is the day after the cover, and Tsunami bills when'
    ' they renew here',
  (select teamup_next_charge = covered_until + 1 and covered_until > current_date and connected
          and billing_owner = 'Tsunami, when they renew here' and action like 'Stop the TeamUp renewal before %'
          and not needs_attention from rh where email = 'rh.conn@x.com'));
select pg_temp.chk('...not connected yet: they need an account and a membership here, so it needs attention',
  (select not connected and billing_owner = 'Tsunami, once they sign up' and action like '%No account here yet%'
    and needs_attention
   from rh where email = 'rh.loose@x.com'));
select pg_temp.chk('...an Annual is paid up front: no TeamUp charge to stop, covered through its expiration date',
  (select teamup_next_charge is null and covered_until = current_date + 265
    and action like 'Check TeamUp will not renew it.%'
   from rh where email = 'rh.annual@x.com'));
select pg_temp.chk('...Complimentary has no billing owner and no charge',
  (select billing_owner = 'None (Complimentary)' and teamup_next_charge is null
    and not needs_attention from rh where email = 'rh.comp@x.com'));
select pg_temp.chk('...a membership whose last TeamUp payment failed carries nothing over and needs attention',
  (select billing_owner = 'Nobody yet' and action like '%its last payment failed%' and needs_attention
    and covered_until is null
   from rh where email = 'rh.failed@x.com'));
select pg_temp.chk('...a subscription here starting after the TeamUp cover: Stripe bills next, nothing to fix',
  (select billing_owner = 'Tsunami (Stripe)' and tsunami_renews and tsunami_plan is not null and not needs_attention
   from rh where email = 'rh.sub@x.com'));
select pg_temp.chk('...a subscription here paid only to before the TeamUp cover ends is flagged as a possible double'
    ' charge',
  (select needs_attention and action like '%double charge%' from rh where email = 'rh.early@x.com'));
select pg_temp.as_user(:'A1');
select pg_temp.fails('renewal handoff: players cannot read it', 'select * from public.coach_renewal_handoff()',
  'Coaches only');
select pg_temp.as_user(null);
rollback;

-- ---- one switch to pause bookings and payments, for the switch from TeamUp (20261222070000_bookings_pause.sql) ----
\i supabase/migrations/20261222070000_bookings_pause.sql
begin;
reset role;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paused practice',now()+interval '70 days',now()+interval '70 days 1 hour',
        now()-interval '1 day',now()+interval '69 days',now()+interval '69 days',1,1,1500)
returning id as bp_practice \gset
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paused practice with a waitlist',now()+interval '71 days',now()+interval '71 days 1 hour',
        now()-interval '1 day',now()+interval '70 days',now()+interval '70 days',1,1,1500)
returning id as bp_full \gset
-- Lou holds bp_practice's field spot and is paying; Lena is confirmed in bp_full's field spot and Lou waits behind her.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'bp_practice',:'LB_Q','field','pending',1500,now()+interval '20 minutes',now()-interval '5 minutes')
returning id as bp_hold \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents)
values (:'bp_full',:'LB_P','field','confirmed','stripe',1500) returning id as bp_lena \gset
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'bp_full',:'LB_Q','field','waitlist',now()-interval '1 hour') returning id as bp_waiting \gset

select pg_temp.chk('pause: open by default', public.bookings_paused_message() is null);
select pg_temp.as_user(:'LB_P');
select pg_temp.fails('pause: players cannot pause bookings', 'select public.coach_set_bookings_paused(true, null)',
  'Admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('...nor can coaches who are not admins', 'select public.coach_set_bookings_paused(true, null)',
  'Admins only');
set role authenticated;
update public.settings set bookings_paused_at = now() where id = 1;
reset role;
select pg_temp.chk('...and changing the settings row does not pause around the switch',
  public.bookings_paused_message() is null);
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('...not even by an admin', 'update public.settings set bookings_paused_at = now() where id = 1',
  'pause switch');
select public.coach_set_bookings_paused(true, 'We are moving from TeamUp. Back by 9 PM.');
select pg_temp.chk('pause: an admin pauses, with a note players see, and it is logged',
  (select bookings_paused_at is not null and bookings_paused_note = 'We are moving from TeamUp. Back by 9 PM.'
     and bookings_paused_by = :'SC_ADMIN'::uuid from public.settings)
  and public.bookings_paused_message() like
    'Bookings and payments are paused. We are moving from TeamUp. Back by 9 PM.%'
  and exists (select 1 from public.activity_log where action = 'bookings_paused' and actor = :'SC_ADMIN'::uuid));

select pg_temp.as_user(:'LB_P');
select pg_temp.fails('pause: a player cannot book', format('select public.claim_spot(%L, %L)', :'bp_practice',
  'goalie'), 'Bookings and payments are paused');
select pg_temp.fails('...or join a waitlist', format('select public.claim_spot(%L, %L)', :'bp_practice', 'field'),
  'Back by 9 PM');
select pg_temp.fails('...or switch role', format('select public.switch_role(%L)', :'bp_lena'),
  'Bookings and payments are paused');
select pg_temp.as_user(:'LB_Q');
select pg_temp.fails('...or claim a spot held for them', format('select public.claim_held_spot(%L)', :'bp_hold'),
  'Bookings and payments are paused');
select pg_temp.as_user(null);
select pg_temp.fails('...and no practice Checkout opens',
  format('select public.reserve_booking_checkout(%L, %L, %L)', 'practice', :'bp_hold', '{}'),
    'Bookings and payments are paused', 'service_role');
select pg_temp.fails('...nor a pack purchase', format('select public.start_pack_purchase(%L)', :'LB_P'),
  'Bookings and payments are paused', 'service_role');
select pg_temp.fails('...nor a membership Checkout',
  format('select public.reserve_recurring_checkout(%L, %L, %L, %L)', :'LB_P', '11111111-1111-1111-1111-111111111111',
    '{}', '{}'),
  'Bookings and payments are paused', 'service_role');

-- Lena drops out while paused: nobody is offered the spot they could not claim or pay for.
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self' where id = :'bp_lena';
select public.promote_waitlist(:'bp_full');
select pg_temp.chk('pause: an opened spot is not offered to the waitlist while paused',
  (select status = 'waitlist' and promoted_at is null from public.signups where id = :'bp_waiting'));
-- Lou's hold runs out while paused: it is not released, because he could not pay.
reset role;
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now() - interval '30 minutes';
select set_config('tsunami.pause_switch', '', true);
update public.signups set hold_expires_at = now() - interval '10 minutes' where id = :'bp_hold';
select public.expire_holds();
select pg_temp.chk('...and a hold that runs out while paused is not released',
  (select status = 'pending' from public.signups where id = :'bp_hold'));
-- Payments already made are still recorded, and coaches can still add people.
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paid before the pause, starting soon',now()+interval '10 minutes',now()+interval '70 minutes',
        now()-interval '1 day',now()-interval '1 hour',now()-interval '1 hour',5,1,1500)
returning id as bp_paid_practice \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'bp_paid_practice',:'LB_P','field','pending',1500,now()+interval '20 minutes') returning id as bp_paying \gset
select public.confirm_paid(:'bp_paying','pi_bp_paid','cs_bp_paid',1500,null) as bp_r \gset
select pg_temp.chk('pause: a payment Stripe already took is recorded',
  (:'bp_r'::jsonb ->> 'ok')::boolean and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'bp_paying'));
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_add_player(:'bp_paid_practice', :'E', 'field');
select pg_temp.chk('...and a coach can still add someone',
  exists (select 1 from public.signups where practice_id = :'bp_paid_practice' and user_id = :'E'
    and status in ('confirmed', 'pending')));

-- Lena's hold on another practice also ran out while paused, and someone took that spot meanwhile.
reset role;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Spot filled while paused',now()+interval '73 days',now()+interval '73 days 1 hour',
        now()-interval '1 day',now()+interval '72 days',now()+interval '72 days',1,1,1500)
returning id as bp_taken \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'bp_taken',:'LB_P','field','pending',1500,now()-interval '5 minutes',now()-interval '40 minutes') returning id
  as bp_lost \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents) values
  (:'bp_taken',:'E','field','confirmed','manual',0);
select pg_temp.as_user(:'SC_ADMIN');
select (select hold_expires_at from public.signups where id = :'bp_hold') as bp_hold_before \gset
select public.coach_set_bookings_paused(false, null);
select pg_temp.chk('pause: resuming clears the pause and logs it',
  public.bookings_paused_message() is null
  and (select bookings_paused_at is null and bookings_paused_note is null from public.settings)
  and exists (select 1 from public.activity_log where action = 'bookings_resumed' and actor = :'SC_ADMIN'::uuid));
select pg_temp.chk('...gives a hold back the time it lost while paused',
  (select status = 'pending' and hold_expires_at > now() + interval '15 minutes'
          and hold_expires_at between :'bp_hold_before'::timestamptz + interval '29 minutes'
            and :'bp_hold_before'::timestamptz + interval '31 minutes'
   from public.signups where id = :'bp_hold'));
select pg_temp.chk('...but not to a hold whose spot was filled meanwhile, so the practice is never over capacity',
  (select hold_expires_at <= now() from public.signups where id = :'bp_lost')
  and public.spots_taken(:'bp_taken', 'field') = 1);
select pg_temp.chk('...and offers the spot that opened to the waitlist',
  (select status = 'pending' and promoted_at is not null
    and hold_expires_at > now() from public.signups where id = :'bp_waiting'));
select pg_temp.as_user(:'LB_P');
select status as bp_after from public.claim_spot(:'bp_practice', 'goalie') \gset
select pg_temp.chk('...and players can book again', :'bp_after' = 'pending');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('pause: resuming when not paused says so', 'select public.coach_set_bookings_paused(false, null)',
  'not paused');
select pg_temp.as_user(null);
rollback;

-- USA Water Polo agreement, membership or trial (20261222080000): players say which applies and tick only that choice's
-- statements. The migration's version 2 keeps earlier agreements counting, so nobody who agreed already is asked again.
\i supabase/migrations/20261222080000_usawp_agreement_trial_choice.sql
begin;
\set TA 7a000000-0000-0000-0000-0000000000a1
\set TB 7a000000-0000-0000-0000-0000000000b2
\set TC 7a000000-0000-0000-0000-0000000000c3
select pg_temp.acct(:'TA', 'Tess', 'Member', null);
select pg_temp.acct(:'TB', 'Tim', 'Trial', null);
select pg_temp.acct(:'TC', 'Theo', 'Earlier', null);
-- the test kit agrees for every new player
delete from public.agreement_acceptances where user_id in (:'TA', :'TB', :'TC');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'TA', :'TB',
    :'TC']::uuid[]) u where a.kind = 'code_of_conduct';
select id as uwn from public.current_agreements where kind = 'usa_water_polo' \gset
select id as uwp from public.agreements where kind = 'usa_water_polo'
  and version = (select version - 1 from public.agreements where id = :'uwn') \gset
select pg_temp.chk('usawtrial: the migration publishes James''s wording word for word, keeping the earlier version''s'
    ' agreements',
  (select statements = array['I have an active USA Water Polo membership.']
          and trial_statements = array['I have registered, or will register, for a USA Water Polo trial membership.',
                                       'I acknowledge that USA Water Polo''s trial membership does not go into effect'
                                           ' immediately and that I must register for the trial at least two days'
                                           ' before attending practice.']
          and counts_from = (select counts_from from public.agreements where id = :'uwp')
            and title = 'USA Water Polo membership'
   from public.agreements where id = :'uwn')
  and (select trial_statements = '{}' and counts_from <= version from public.agreements where id = :'uwp'));
insert into public.agreement_acceptances (user_id, agreement_id) values (:'TC', :'uwp');
select pg_temp.chk('usawtrial: a player who agreed to the earlier version still counts as agreed',
  public.missing_agreement(:'TC') is null
  and (select accepted_version < (select version from public.agreements where id = :'uwn') and on_trial is null
       from public.agreement_status where user_id = :'TC' and agreement_id = :'uwn'));
select pg_temp.chk('usawtrial: a player who has not agreed is asked',
  public.missing_agreement(:'TA') = 'usa_water_polo'
    and not exists (select 1 from public.agreement_status where user_id = :'TA' and agreement_id = :'uwn'));
select pg_temp.as_user(:'TA');
select pg_temp.fails('usawtrial: agreeing needs the choice',
  'select public.accept_agreement(' || quote_literal(:'uwn') || ', array[1])', 'membership or a trial');
select pg_temp.fails('usawtrial: a trial needs both trial statements ticked',
  'select public.accept_agreement(' || quote_literal(:'uwn') || ', array[1], true)', 'Tick each statement');
select public.accept_agreement(:'uwn', array[1], false);
select pg_temp.chk('usawtrial: a member ticks their one statement, and the choice is saved and in their data download',
  (select on_trial = false from public.agreement_acceptances where user_id = :'TA' and agreement_id = :'uwn')
  and (select on_trial = false from public.agreement_status where agreement_id = :'uwn' and user_id = :'TA')
  and (public.my_data() -> 'usa_water_polo' ->> 'agreed_as') = 'member');
set role authenticated;
select (select count(*) from public.agreement_status where user_id <> :'TA') as others_seen,
       (select count(*) from public.agreement_status where user_id = :'TA'
         and kind = 'usa_water_polo') as own_seen \gset
reset role;
select pg_temp.chk('usawtrial: a player reads only their own agreement status',
  :'others_seen'::int = 0 and :'own_seen'::int = 1);
select pg_temp.as_user(:'TB');
select public.accept_agreement(:'uwn', array[1, 2], true);
select pg_temp.chk('usawtrial: a trial player ticks both trial statements, and the choice is saved',
  (select on_trial from public.agreement_status where agreement_id = :'uwn' and user_id = :'TB')
    and (public.my_data() -> 'usa_water_polo' ->> 'agreed_as') = 'trial'
  and public.missing_agreement(:'TB') is null);
select pg_temp.as_user(null);
select pg_temp.fails('usawtrial: signed out, agreement status is not readable',
  'select count(*) from public.agreement_status', 'permission denied', 'anon');
select pg_temp.as_user(:'D');
set role authenticated;
select count(*) as coach_seen from public.agreement_status where agreement_id = :'uwn' and user_id in (:'TA', :'TB',
  :'TC') \gset
reset role;
select pg_temp.chk('usawtrial: coaches see every player''s agreement status', :'coach_seen'::int = 3);
select pg_temp.fails('usawtrial: only the USA Water Polo agreement has trial statements',
  'select public.coach_publish_agreement(''privacy'', '''', '''', null, array[''A''], array[''B''])',
    'Only the USA Water Polo agreement');
select pg_temp.fails('usawtrial: trial statements need statements for members too',
  'select public.coach_publish_agreement(''usa_water_polo'', '''', '''', null, null, array[''B''])',
    'statements for members');
select id as uwk from public.coach_publish_agreement('usa_water_polo', '', '', null, array[' Member line. ', ''],
  array['Trial line.', '  '], false) \gset
select pg_temp.chk('usawtrial: a new version that does not ask again keeps earlier agreements counting, with its lists'
    ' tidied',
  (select counts_from = (select counts_from from public.agreements where id = :'uwn')
    and statements = array['Member line.']
          and trial_statements = array['Trial line.'] from public.agreements where id = :'uwk')
  and (select count(*) = 3 from public.agreement_status where agreement_id = :'uwk' and user_id in (:'TA', :'TB',
    :'TC'))
  and (select on_trial = false from public.agreement_status where agreement_id = :'uwk' and user_id = :'TA'));
select id as uwa from public.coach_publish_agreement('usa_water_polo', '', '', null, array['Only line.']) \gset
select pg_temp.chk('usawtrial: by default a new version asks everyone again, and without trial statements there is no'
    ' choice',
  (select counts_from = version and trial_statements = '{}' from public.agreements where id = :'uwa')
  and not exists (select 1 from public.agreement_status where agreement_id = :'uwa')
  and public.missing_agreement(:'TC') = 'usa_water_polo');
select pg_temp.as_user(:'TC');
select public.accept_agreement(:'uwa', array[1], true);
select pg_temp.chk('usawtrial: an agreement without a choice ignores it',
  (select on_trial is null from public.agreement_status where agreement_id = :'uwa' and user_id = :'TC'));
select pg_temp.as_user(null);
rollback;


-- Foreign-key indexes and one read policy for account credit (20261222090000): every foreign key has
-- an
-- index starting with its columns, and account_credit's two read policies are one, with the same reach.
\i supabase/migrations/20261222090000_fk_indexes_credit_policy.sql
begin;
select pg_temp.chk('fkidx: every foreign key in the app''s schemas has an index that starts with its columns',
  not exists (
  select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
  where c.contype = 'f' and n.nspname in ('public', 'teamup', 'usawp')
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey
      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] <@ c.conkey)));
select pg_temp.chk('fkidx: account_credit has a single read policy', (select count(*) = 1 from pg_policy
  where polrelid = 'public.account_credit'::regclass and polcmd = 'r'));
\set FK_P 7b000000-0000-0000-0000-0000000000a1
\set FK_O 7b000000-0000-0000-0000-0000000000a2
\set FK_A 7b000000-0000-0000-0000-0000000000a3
reset role;
select pg_temp.acct(:'FK_P', 'Fay', 'Ledger', null);
select pg_temp.acct(:'FK_O', 'Finn', 'Other', null);
select pg_temp.acct(:'FK_A', 'Faye', 'Admin', null);
update public.profiles set role = 'admin' where id = :'FK_A';
insert into public.account_credit (user_id, cents, reason) values (:'FK_P', 500, 'added'), (:'FK_O', 700, 'added');
set role authenticated;
select pg_temp.as_user(:'FK_P');
select pg_temp.chk('fkidx: a player still reads only their own credit',
  (select count(*) = 1 and bool_and(user_id = :'FK_P') from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(:'FK_A');
select pg_temp.chk('fkidx: an admin signed in with two-step still reads everyone''s credit',
  (select count(*) = 2 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(:'FK_A', 'aal1');
select pg_temp.chk('fkidx: an admin without two-step reads no one else''s credit',
  (select count(*) = 0 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(null);
select pg_temp.chk('fkidx: signed out, a signed-in-role request with no user reads nothing',
  (select count(*) = 0 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
reset role;
rollback;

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

-- Plays and the plan for a practice (20261225220000). Made-up plays: the real ones never go in this repo.
begin;
\set PL_NEW 91a70000-0000-0000-0000-0000000000a1
\set PL_WAS 91a70000-0000-0000-0000-0000000000a2
\set PL_TU 91a70000-0000-0000-0000-0000000000a3
\set PL_COACH 91a70000-0000-0000-0000-0000000000a4
\set PL_SOON 91a70000-0000-0000-0000-0000000000b1
\set PL_OLD 91a70000-0000-0000-0000-0000000000b2
\set PL_PARTY 91a70000-0000-0000-0000-0000000000b3
select pg_temp.acct(:'PL_NEW', 'Nia', 'New', date '1990-01-01');
select pg_temp.acct(:'PL_WAS', 'Wes', 'Was', date '1990-01-01');
select pg_temp.acct(:'PL_TU', 'Tia', 'Teamup', date '1990-01-01');
select pg_temp.acct(:'PL_COACH', 'Cam', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PL_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, name) values
  (:'PL_SOON', 'MLK Pool', now() + interval '1 day', now() + interval '26 hours', 0, 'practice', ''),
  (:'PL_OLD', 'MLK Pool', now() - interval '3 days', now() - interval '70 hours', 0, 'practice', ''),
  (:'PL_PARTY', 'City Hall', now() - interval '3 days', now() - interval '70 hours', 0, 'event', 'Party');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'PL_OLD', :'PL_WAS', 'field', 'confirmed', 'free'), (:'PL_SOON', :'PL_NEW', 'field', 'confirmed', 'free'),
  (:'PL_PARTY', :'PL_NEW', 'field', 'confirmed', 'free');
\set PL_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}'

select pg_temp.as_user(:'PL_COACH');
select public.coach_save_play(' Test wheel ', 'steps', :'PL_BODY') as wheel \gset
select public.coach_save_play('Test press', 'ball', :'PL_BODY') as press \gset
select public.coach_set_plan(:'PL_SOON', array[:'wheel', :'press', :'wheel']::uuid[]);
select public.coach_set_plan(:'PL_OLD', array[:'wheel']::uuid[]);
select pg_temp.chk('plays: a coach sees the plays, and the plan in the order chosen, without a finished practice''s',
  public.my_plays() = jsonb_build_object('allowed', true, 'plays', jsonb_build_array(
      jsonb_build_object('id', :'press', 'title', 'Test press', 'kind', 'ball', 'formation', '6v6', 'steps', 1),
      jsonb_build_object('id', :'wheel', 'title', 'Test wheel', 'kind', 'steps', 'formation', '6v6', 'steps', 1)),
    'plans', jsonb_build_object(:'PL_SOON', jsonb_build_array(:'wheel', :'press'))));
select pg_temp.fails('plays: creating a duplicate name with replacement disabled is refused',
  format('select public.coach_save_play(''TEST WHEEL'', ''ball'', %L, ''6v5'', null, false)', :'PL_BODY'),
  'Another play already has that name');
select pg_temp.chk('plays: refusing a duplicate leaves the original formation, diagram and plan intact',
  public.play_details(:'wheel') @> jsonb_build_object('kind', 'steps', 'formation', '6v6', 'body', (:'PL_BODY')::jsonb)
  and public.my_plays() #> array['plans', :'PL_SOON'] = jsonb_build_array(:'wheel', :'press'));
select pg_temp.chk('plays: saving the same name again replaces the play and keeps it in the plan',
  public.coach_save_play('TEST WHEEL', 'steps', :'PL_BODY') = :'wheel'
  and jsonb_array_length(public.my_plays() #> array['plans', :'PL_SOON']) = 2);
select pg_temp.chk('plays: each change is in the activity log',
  (select array_agg(summary order by id) from public.activity_log where actor = :'PL_COACH')
  = array['Added the play Test wheel', 'Added the play Test press', 'Set the plan: Test wheel, Test press',
    'Set the plan: Test wheel', 'Replaced the play TEST WHEEL']);
select pg_temp.fails('plays: a plan can''t name a play that isn''t there',
  format('select public.coach_set_plan(%L, array[gen_random_uuid()])', :'PL_SOON'), 'was removed');
select pg_temp.fails('plays: a play needs a name', format('select public.coach_save_play('' '', ''steps'', %L)',
  :'PL_BODY'), 'Give the play a name');
select pg_temp.fails('plays: formation must be valid',
  format('select public.coach_save_play(''Bad'', ''steps'', %L, ''7v7'')', :'PL_BODY'), 'Formation must be');
select public.coach_save_play('Test wheel renamed', 'steps', :'PL_BODY', '6v5', :'wheel') as renamed \gset
select pg_temp.chk('plays: renaming by p_id keeps id, plan attachment, and updates formation',
  :'renamed' = :'wheel'
  and public.play_details(:'wheel') ->> 'title' = 'Test wheel renamed'
  and public.play_details(:'wheel') ->> 'formation' = '6v5'
  and jsonb_array_length(public.my_plays() #> array['plans', :'PL_SOON']) = 2);
select pg_temp.fails('plays: renaming onto another active play name is refused',
  format('select public.coach_save_play(''Test press'', ''steps'', %L, ''6v5'', %L)', :'PL_BODY', :'wheel'),
  'Another play already has that name');
select public.coach_save_play('TEST WHEEL', 'steps', :'PL_BODY', '6v6', :'wheel');
select pg_temp.chk('plays: a file the site couldn''t draw is refused, with the step', bool_and(coalesce(
    public.play_problem(body::jsonb) like want, false))) from (values
  ('[]', '%play file%'), ('null', '%play file%'),
  ('{"steps": []}', '%1 to 40%'), ('{"steps": [{}]}', 'Step 1 has no pl%'),
  ('{"steps": [{"at": {"1": [1, 2]}}, {"at": {"9": [1, 2]}}]}', 'Step 2 names%'),
  ('{"steps": [{"at": {"1": [1]}}]}', '%two numbers%'), ('{"steps": [{"at": {"1": [1, "2"]}}]}', '%two numbers%'),
  ('{"steps": [{"at": {"1": 5}}]}', '%two numbers%'), ('{"steps": [{"at": {"1": [1, 900]}}]}', '%outside%'),
  ('{"steps": [{"at": {"1": [1, 2]}, "ball": null}]}', '%two numbers%'),
  ('{"steps": [{"at": {"1": [1, 2]}, "line": [[1, 2]]}]}', '%arrow%'),
  ('{"steps": [{"at": {"1": [1, 2]}, "shooter": "Bob"}]}', '%names a player%'),
  ('{"steps": [{"at": {"1": [1, 2]}, "jobs": {"1": 7}}]}', '%text%'),
  ('{"steps": [{"at": {"1": [1, 2]}, "html": "x"}]}', '%doesn''t know: html%')) t(body, want);

select pg_temp.as_user(:'PL_COACH', 'aal1');
select pg_temp.fails('plays: a coach without two-step sign-in can''t change them',
  format('select public.coach_remove_play(%L)', :'wheel'), 'Coaches only');
select pg_temp.chk('plays: ...or see them', not (public.my_plays() ->> 'allowed')::boolean);

select pg_temp.as_user(:'PL_WAS');
select pg_temp.chk('plays: a player who has been to a practice sees the plays, the plan and a play',
  (public.my_plays() ->> 'allowed')::boolean
  and jsonb_array_length(public.my_plays() #> array['plans', :'PL_SOON']) = 2
  and public.play_details(:'wheel') -> 'body' = (:'PL_BODY')::jsonb);
select pg_temp.fails('plays: ...but can''t change them', format('select public.coach_set_plan(%L, ''{}'')', :'PL_SOON'),
  'Coaches only');
select pg_temp.fails('plays: ...or add one',
  format('select public.coach_save_play(''Mine'', ''steps'', %L)', :'PL_BODY'),
  'Coaches only');
select pg_temp.fails('plays: ...or remove one',
  format('select public.coach_remove_play(%L)', :'wheel'), 'Coaches only');
select pg_temp.fails('plays: nobody reads the table directly', 'select * from public.plays', 'permission denied');
select pg_temp.fails('plays: ...or the plans', 'select * from public.practice_plays', 'permission denied');
update public.signups set no_show = true where user_id = :'PL_WAS';
select pg_temp.chk('plays: a no-show doesn''t count', not (public.my_plays() ->> 'allowed')::boolean);
update public.signups set no_show = false where user_id = :'PL_WAS';
update public.practices set cancelled = true where id = :'PL_OLD';
select pg_temp.chk('plays: ...nor a cancelled practice', not (public.my_plays() ->> 'allowed')::boolean);
update public.practices set cancelled = false where id = :'PL_OLD';
update public.profiles set tier_id = (select id from public.tiers where not can_sign_up limit 1) where id = :'PL_WAS';
select pg_temp.chk('plays: a blocked player can''t see them', not (public.my_plays() ->> 'allowed')::boolean);

select pg_temp.as_user(:'PL_NEW');
select pg_temp.chk('plays: booked for a first practice, and been to a party, is not enough, and says nothing else',
  public.my_plays() = '{"allowed": false, "plays": [], "plans": {}}');
select pg_temp.fails('plays: ...even with a play''s address', format('select public.play_details(%L)', :'wheel'),
  'after your first practice');

insert into teamup.customers (email, name, linked_user) values ('tia.teamup@example.com', 'Tia Teamup', :'PL_TU');
insert into teamup.attendances (email, starts_at, venue, status) values
  ('tia.teamup@example.com', now() - interval '90 days', 'MLK Pool', 'No Show');
select pg_temp.as_user(:'PL_TU');
select pg_temp.chk('plays: a TeamUp no-show doesn''t count', not (public.my_plays() ->> 'allowed')::boolean);
insert into teamup.attendances (email, starts_at, venue, status) values
  ('tia.teamup@example.com', now() - interval '80 days', 'MLK Pool', 'Attended');
select pg_temp.chk('plays: a practice in TeamUp does', (public.my_plays() ->> 'allowed')::boolean);

select pg_temp.as_user(:'PL_COACH');
select public.coach_remove_play(:'wheel');
select pg_temp.chk('plays: a removed play leaves the list and the plan',
  jsonb_array_length(public.my_plays() -> 'plays') = 1
  and public.my_plays() #> array['plans', :'PL_SOON'] = jsonb_build_array(:'press'));
select pg_temp.fails('plays: ...and can''t be opened', format('select public.play_details(%L)', :'wheel'), 'any more');
select pg_temp.chk('plays: ...and its name can be used again',
  public.coach_save_play('Test wheel', 'steps', :'PL_BODY') <> :'wheel');
select public.coach_set_plan(:'PL_SOON', '{}');
select pg_temp.chk('plays: an empty plan clears it', public.my_plays() -> 'plans' = '{}');
select pg_temp.as_user(null);
select pg_temp.fails('plays: signed out, there is nothing', 'select public.my_plays()', 'Sign in first');
select pg_temp.fails('plays: ...and a visitor can''t ask', 'select public.my_plays()', 'permission denied', 'anon');
rollback;
-- Skills checklist and private coach notes (20261226000000).
begin;
\set SK_P1 91a80000-0000-0000-0000-0000000000a1
\set SK_P2 91a80000-0000-0000-0000-0000000000a2
\set SK_COACH 91a80000-0000-0000-0000-0000000000a3
select pg_temp.acct(:'SK_P1', 'Pat', 'One', date '1990-01-01');
select pg_temp.acct(:'SK_P2', 'Sam', 'Two', date '1990-01-01');
select pg_temp.acct(:'SK_COACH', 'Cam', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'SK_COACH';

select pg_temp.as_user(:'SK_P1');
select pg_temp.chk('skills: seeded with Recreational, Intermediate, Competitive, and Goalie tiers',
  (select count(distinct x ->> 'tier') from jsonb_array_elements(public.my_skills() -> 'skills') x) = 4
  and jsonb_array_length(public.my_skills() -> 'skills') >= 20);
select public.set_my_skill_status('rec-eggbeater', 'working');
select pg_temp.chk('skills: a player saves and reads their own status',
  public.my_skills() #>> array['statuses', 'rec-eggbeater'] = 'working');
select pg_temp.fails('skills: invalid status is rejected',
  $$select public.set_my_skill_status('rec-eggbeater', 'expert')$$, 'Choose Not yet');
select pg_temp.fails('skills: a player cannot leave coach notes',
  format('select public.coach_set_skill_note(%L, ''rec-eggbeater'', ''hi'')', :'SK_P1'), 'Coaches only');
select pg_temp.fails('skills: a player cannot read another player''s skills',
  format('select public.coach_player_skills(%L)', :'SK_P2'), 'Coaches only');

select pg_temp.as_user(:'SK_COACH');
select public.coach_set_skill_note(:'SK_P1', 'rec-eggbeater', 'Keep hips high on pivots.');
select pg_temp.chk('skills: coach reads player status and private note',
  public.coach_player_skills(:'SK_P1') #>> array['statuses', 'rec-eggbeater'] = 'working'
  and public.coach_player_skills(:'SK_P1') #>> array['notes', 'rec-eggbeater', 'note'] = 'Keep hips high on pivots.');

select pg_temp.as_user(:'SK_P1');
select pg_temp.chk('skills: the player reads their own private coach note',
  public.my_skills() #>> array['notes', 'rec-eggbeater', 'note'] = 'Keep hips high on pivots.');
select pg_temp.chk('skills: my_data exports skills statuses and notes while keeping about text',
  public.my_data() #>> array['skills', 'statuses', 'rec-eggbeater'] = 'working'
  and public.my_data() #>> array['skills', 'notes', 'rec-eggbeater', 'note'] = 'Keep hips high on pivots.'
  and (public.my_data() ->> 'about') like '%coaches'' notes%secretary@tsunamipolo.org%');

select pg_temp.as_user(:'SK_P2');
select pg_temp.chk('skills: another player sees none of player 1''s notes or statuses',
  public.my_skills() -> 'notes' = '{}'::jsonb and public.my_skills() -> 'statuses' = '{}'::jsonb);
select pg_temp.fails('skills: nobody reads player_skill_notes directly',
  'select * from public.player_skill_notes', 'permission denied');
select pg_temp.fails('skills: nobody reads player_skill_status directly',
  'select * from public.player_skill_status', 'permission denied');

select pg_temp.as_user(:'SK_COACH', 'aal1');
select pg_temp.fails('skills: coach without two-step sign-in cannot read or write notes',
  format('select public.coach_player_skills(%L)', :'SK_P1'), 'Coaches only');
select pg_temp.fails('skills: coach without two-step sign-in cannot write notes',
  format('select public.coach_set_skill_note(%L, ''rec-eggbeater'', ''hi'')', :'SK_P1'), 'Coaches only');

select pg_temp.as_user(:'SK_COACH');
select public.coach_set_skill_note(:'SK_P1', 'rec-eggbeater', '   ');
select pg_temp.chk('skills: blank note clears it',
  public.coach_player_skills(:'SK_P1') -> 'notes' = '{}'::jsonb);
select pg_temp.as_user(:'SK_COACH');
select public.coach_set_skill_note(:'SK_P1', 'rec-eggbeater', 'Cleanup check.');
select pg_temp.as_user(null);
update public.profiles set closed_at = now() where id = :'SK_P1';
select pg_temp.chk('skills: closing an account removes skill statuses and notes',
  not exists (select 1 from public.player_skill_status where user_id = :'SK_P1')
  and not exists (select 1 from public.player_skill_notes where player_id = :'SK_P1'));

select pg_temp.as_user(null);
select pg_temp.fails('skills: signed out cannot call my_skills', 'select public.my_skills()', 'Sign in first');
select pg_temp.fails('skills: anon cannot call my_skills', 'select public.my_skills()', 'permission denied', 'anon');
rollback;



-- Video clips (D7): external https:// links beside plays and skills.
begin;
\set W3_COACH 91a90000-0000-0000-0000-0000000000a1
\set W3_PLAYER 91a90000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'W3_COACH', 'Wave', 'Coach', date '1990-01-01');
select pg_temp.acct(:'W3_PLAYER', 'Wave', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'W3_COACH';
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_save_video_clip(
    'skill', 'rec-eggbeater', 'Eggbeater drill', 'https://example.com/eggbeater'
  ) as skill_clip \gset
  select pg_temp.fails('video clips: reject non-https links',
    $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Bad', 'http://example.com')$$);
  select pg_temp.fails('video clips: reject javascript links',
    $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Bad', 'javascript:alert(1)')$$);
  select pg_temp.chk('video clips: coach sees added skill clip',
    jsonb_array_length(public.my_video_clips()) = 1
    and public.my_video_clips() -> 0 ->> 'title' = 'Eggbeater drill');
  select pg_temp.as_user(:'W3_PLAYER');
  select pg_temp.fails('video clips: non-coach cannot add clip',
    $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'X', 'https://youtu.be/abc')$$);
  select pg_temp.fails('video clips: non-coach cannot remove clip',
    format('select public.coach_remove_video_clip(%L)', :'skill_clip'));
  select pg_temp.chk('video clips: player sees skill clip',
    jsonb_array_length(public.my_video_clips()) = 1);
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_remove_video_clip(:'skill_clip');
  select pg_temp.chk('video clips: removed clip is gone',
    jsonb_array_length(public.my_video_clips()) = 0);
rollback;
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
-- Coach review: the new skills are on the checklist under the right tiers.
begin;
\set CR_P 92ab0000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'CR_P', 'Skill', 'Reader', date '1990-01-01');
select pg_temp.as_user(:'CR_P');
select pg_temp.chk('skills: coach-reviewed additions appear under the right tiers',
  public.my_skills() -> 'skills' @> '[
    {"id":"rec-rules","title":"2 m box, 5 m and 6 m lines"},
    {"id":"rec-free-throw","tier":"recreational"},
    {"id":"rec-treading-pass","tier":"recreational"},
    {"id":"int-man-down","tier":"intermediate"},
    {"id":"int-field-block","tier":"intermediate"},
    {"id":"comp-draw-exclusions","tier":"competitive"},
    {"id":"comp-man-up-clock","tier":"competitive"}]'::jsonb);
rollback;

-- Manual refund reservations (Gold Medal Wave 0).
begin;
\set RS_ADMIN 91a90000-0000-0000-0000-0000000000b1
\set RS_PLAYER 91a90000-0000-0000-0000-0000000000b2
select pg_temp.acct(:'RS_ADMIN', 'Refund', 'Admin', date '1990-01-01');
select pg_temp.acct(:'RS_PLAYER', 'Refund', 'Player', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'RS_ADMIN';
insert into public.payments(user_id, kind, description, amount_cents, stripe_id)
values (:'RS_PLAYER', 'membership', 'Refund reservation fixture', 1500, 'pi_reservation_test')
returning id as rs_payment \gset

set local role service_role;
select public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1000, 'reserve-one') as rs_plan \gset
select pg_temp.chk('reservation: reserves once and is idempotent',
  public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1000, 'reserve-one') = :'rs_plan'::jsonb);
select pg_temp.fails('reservation: a competing request cannot over-refund',
  format('select public.coach_refund_reserve(%L, %L, 600, %L)', :'rs_payment', :'RS_ADMIN', 'reserve-two'),
  'already in progress', 'service_role');
select public.coach_refund_mark_pending('reserve-one', 're_reservation_pending');
reset role;
select pg_temp.chk('reservation: pending holds the amount without a settled ledger entry',
  public.coach_refund_reserved(:'rs_payment') = 1000 and public.refunded_so_far('pi_reservation_test') = 0);
select pg_temp.as_user(:'RS_ADMIN');
select pg_temp.fails('reservation: account credit cannot consume a pending card refund',
  format('select public.coach_refund_as_credit(%L, 600, %L)', :'rs_payment', ''),
  'Only $5.00', 'authenticated');
set local role service_role;
select public.coach_refund_release('reserve-one', 'processor refused', 're_reservation_pending');
select public.record_refund_failed('re_reservation_pending', 'pi_reservation_test', 1000, 'failed', '{}');
reset role;
select pg_temp.chk('reservation: a failed pending refund never writes settlement ledger rows',
  not exists (select 1 from public.payments
    where stripe_id in ('re_reservation_pending', 're_reservation_pending-failed')));
set local role service_role;
select public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1200, 'reserve-next');
select public.record_refund_for_intent('pi_reservation_test', 're_reservation_success', 1200, 'reserve-next');
select public.record_refund_for_intent('pi_reservation_test', 're_reservation_success', 1200, 'reserve-next');
select pg_temp.chk('reservation: a webhook settles an interrupted request and retries reuse the refund',
  (public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1200, 'reserve-next') ->> 'already_succeeded')::boolean);
reset role;
select pg_temp.chk('reservation: settlement is recorded once and releases the reservation',
  public.coach_refund_reserved(:'rs_payment') = 0
  and public.refunded_so_far('pi_reservation_test') = 1200
  and (select count(*) = 1 from public.payments where stripe_id = 're_reservation_success'));
set local role service_role;
select public.record_refund_failed('re_reservation_success', 'pi_reservation_test', 1200, 'failed', '{}');
select pg_temp.fails('reservation: a later failure invalidates the previous successful response',
  format('select public.coach_refund_reserve(%L, %L, 1200, %L)', :'rs_payment', :'RS_ADMIN', 'reserve-next'),
  'attempt failed in Stripe', 'service_role');
reset role;
select pg_temp.chk('reservation: the reversal restores the refundable balance',
  public.refunded_so_far('pi_reservation_test') = 0);
select pg_temp.chk('reservation: browser roles cannot execute the service RPCs',
  not has_function_privilege('anon', 'public.coach_refund_reserve(uuid,uuid,integer,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.coach_refund_release(text,text,text)', 'execute'));
rollback;

-- Team news (D8): coach posts announcements that auto-expire after expires_on.
begin;
\set W3_COACH 91a90000-0000-0000-0000-0000000000a1
\set W3_PLAYER 91a90000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'W3_COACH', 'Wave', 'Coach', date '1990-01-01');
select pg_temp.acct(:'W3_PLAYER', 'Wave', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'W3_COACH';
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_post_team_news(
    'Spring mixer', 'Meet at 7pm after practice.',
    (now() at time zone 'America/Los_Angeles')::date, 'https://www.tsunamipolo.org', 'Details'
  ) as post_id \gset
  select pg_temp.fails('team news: reject a past Pacific expiry date',
    $$select public.coach_post_team_news('Expired', 'Body', (now() at time zone 'America/Los_Angeles')::date - 1)$$,
    'can''t be in the past');
  select pg_temp.fails('team news: reject non-https link',
    $$select public.coach_post_team_news(
      'Bad', 'Body', (now() at time zone 'America/Los_Angeles')::date, 'http://example.com'
    )$$, 'Enter a valid https:// link');
  select pg_temp.as_user(:'W3_PLAYER');
  select pg_temp.fails('team news: non-coach cannot post',
    $$select public.coach_post_team_news('Hi', 'Body', (now() at time zone 'America/Los_Angeles')::date)$$,
    'Coaches only');
  select pg_temp.chk('team news: visible on expiry date',
    jsonb_array_length(public.team_news_feed()) = 1);
  update public.team_news set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1
    where id = :'post_id';
  select pg_temp.chk('team news: disappears automatically the day after expiry',
    jsonb_array_length(public.team_news_feed()) = 0);
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_remove_team_news(:'post_id');
  select pg_temp.chk('team news: removed post is gone',
    jsonb_array_length(public.team_news_feed()) = 0);
rollback;

-- Tournament calendar and Golden Gate weeks (20261227020000).
begin;
\set TC_PLAYER 91a80000-0000-0000-0000-0000000000c1
\set TC_COACH 91a80000-0000-0000-0000-0000000000c2
select pg_temp.acct(:'TC_PLAYER', 'Pat', 'Player', date '1990-01-01');
select pg_temp.acct(:'TC_COACH', 'Cam', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TC_COACH';
select date_trunc('week', (now() at time zone 'America/Los_Angeles')::date + 21)::date as tc_monday \gset

select pg_temp.as_user(:'TC_COACH');
select public.coach_save_tournament(' Bay Open ', :'tc_monday'::date + 5, :'tc_monday'::date + 6) as tc_id \gset
select pg_temp.fails('tournaments: coach cannot save an invalid date range',
  $$select public.coach_save_tournament('Bad dates', '2026-07-15', '2026-07-14')$$, 'Enter a start date');
select public.coach_save_tournament('Past', current_date - 10, current_date - 9);

select pg_temp.as_user(:'TC_PLAYER');
select pg_temp.chk('tournaments: a signed-in player sees an upcoming name-and-date-only entry',
  (select name = 'Bay Open' and price_cents is null and golden_gate_from is null
     and response_due_on is null and payment_due_on is null from public.tournament_calendar() where id = :'tc_id'));
select pg_temp.chk('tournaments: past entries stay out of the calendar',
  not exists (select 1 from public.tournament_calendar() where name = 'Past'));
select pg_temp.fails('tournaments: player cannot create a tournament',
  $$select public.coach_save_tournament('Unauthorized', current_date, current_date)$$, 'Coaches only');

select pg_temp.as_user(:'TC_COACH');
select public.coach_save_tournament(
  'Bay Open', :'tc_monday'::date + 5, :'tc_monday'::date + 6, :'tc_id', 'MLK', 6000,
  :'tc_monday'::date - 7, :'tc_monday'::date, true
);
select pg_temp.as_user(:'TC_PLAYER');
select pg_temp.chk('tournaments: big tournaments show their Monday and final day',
  (select golden_gate_from = :'tc_monday'::date and ends_on = :'tc_monday'::date + 6
    and price_cents = 6000 and pool_name = 'MLK' from public.tournament_calendar() where id = :'tc_id'));
select pg_temp.chk('tournaments: raw rows are private',
  not has_table_privilege('authenticated', 'public.tournaments', 'select, insert, update, delete'));
select pg_temp.as_user(null);
select pg_temp.fails('tournaments: visitors cannot ask for the calendar',
  'select * from public.tournament_calendar()', 'permission denied', 'anon');
select pg_temp.chk('tournaments: visitors cannot execute saves',
  not has_function_privilege('anon',
    'public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date)',
    'execute'));
rollback;

-- Tournament rosters (20261228120000).
begin;
\set TR_COACH 91a90000-0000-0000-0000-0000000000c0
\set TR_A 91a90000-0000-0000-0000-0000000000a1
\set TR_B 91a90000-0000-0000-0000-0000000000a2
\set TR_C 91a90000-0000-0000-0000-0000000000a3
\set TR_D 91a90000-0000-0000-0000-0000000000a4
\set TR_G 91a90000-0000-0000-0000-0000000000a5
select pg_temp.acct(:'TR_COACH', 'Cam', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TR_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TR_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TR_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TR_D', 'Di', 'Delta', date '1990-01-01');
select pg_temp.acct(:'TR_G', 'Gus', 'Goal', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TR_COACH';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like '91a90000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like '91a90000%'
  on conflict do nothing;
select (now() at time zone 'America/Los_Angeles')::date as tr_today \gset
-- What one player has: answer, status and team, straight from the table.
create function pg_temp.tr(u uuid) returns text language sql security definer as $$
  select concat_ws(' ', answer, role, status, team) from public.tournament_players where user_id = u $$;
create function pg_temp.answer(t uuid, a text, r text default null) returns text language sql as $$
  select concat_ws(' ', x ->> 'answer', x ->> 'status') from public.answer_tournament(t, a, r) x $$;

select pg_temp.as_user(:'TR_COACH');
select public.coach_save_tournament('Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31) as tr_id \gset
select pg_temp.as_user(:'TR_A');
select pg_temp.fails('rosters: a name and dates alone can''t be answered',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'isn''t taking answers yet');
select pg_temp.chk('rosters: the calendar says answers are closed',
  (select not answers_open and my_answer is null from public.tournament_calendar() where id = :'tr_id'));

select pg_temp.as_user(:'TR_COACH');
select pg_temp.fails('rosters: field and goalie spots come together',
  format('select public.coach_save_tournament(%L, %L, %L, p_id => %L, p_field_cap => 2)',
    'Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31, :'tr_id'), 'both the field and goalie');
select pg_temp.fails('rosters: the reply date is before the start',
  format('select public.coach_save_tournament(%L, %L, %L, p_id => %L, p_response_due_on => %L)',
    'Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31, :'tr_id', :'tr_today'::date + 30), 'before the start');
create function pg_temp.tr_save(t uuid, today date, field int, goalie int, teams int, due int default 5) returns uuid
language sql as $$
  select public.coach_save_tournament('Rosters', today + 30, today + 31, t, p_response_due_on => today + due,
    p_field_cap => field, p_goalie_cap => goalie, p_team_count => teams) $$;
grant execute on function pg_temp.tr_save(uuid, date, int, int, int, int) to authenticated;
select pg_temp.tr_save(:'tr_id', :'tr_today', null, null, 1);
reset role;
select pg_temp.chk('rosters: a reply date without limits does not announce it',
  (select announced_at is null from public.tournaments where id = :'tr_id'));
select pg_temp.as_user(:'TR_COACH');
select pg_temp.tr_save(:'tr_id', :'tr_today', 2, 1, 1);
reset role;
select pg_temp.chk('rosters: it is announced when players can first answer',
  (select announced_at is not null from public.tournaments where id = :'tr_id'));
update public.tournaments set announced_at = now() - interval '3 days' where id = :'tr_id';

select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: first In takes a field spot', pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.chk('rosters: answering In again changes nothing',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.fails('rosters: switching position means leaving first',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'goalie'), 'To switch, answer Out');
select pg_temp.as_user(:'TR_B');
select pg_temp.chk('rosters: Maybe holds no spot', pg_temp.answer(:'tr_id', 'maybe') = 'maybe');
select pg_temp.chk('rosters: the calendar counts only spots',
  (select field_taken = 1 from public.tournament_calendar() where id = :'tr_id'));
select pg_temp.fails('rosters: In needs a position',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'in'), 'Pick field or goalie');
select pg_temp.as_user(:'TR_C');
select pg_temp.chk('rosters: second In takes the last field spot',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.as_user(:'TR_B');
select pg_temp.chk('rosters: an earlier Maybe does not jump the line',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.as_user(:'TR_D');
select pg_temp.chk('rosters: the next one waits too', pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.chk('rosters: the calendar shows a player''s place in line',
  (select my_place = 2 and my_status = 'waitlist' from public.tournament_calendar() where id = :'tr_id'));
select pg_temp.as_user(:'TR_G');
select pg_temp.chk('rosters: goalies have their own limit', pg_temp.answer(:'tr_id', 'in', 'goalie') = 'in spot');

-- A drop-out: the spot goes to the longest-waiting player, who is told.
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: Out gives the spot up', pg_temp.answer(:'tr_id', 'out') = 'out');
reset role;
select pg_temp.chk('rosters: the spot goes to the first on the waitlist',
  pg_temp.tr(:'TR_B') = 'in field spot' and pg_temp.tr(:'TR_D') = 'in field waitlist');
select pg_temp.chk('rosters: only the promoted player is emailed',
  (select array_agg(user_id) = array[:'TR_B'::uuid] from public.email_outbox
    where kind = 'tournament' and subject = 'You have a spot: Rosters'));
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: coming back means the end of the line',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.chk('rosters: they are behind everyone who was waiting',
  (select my_place = 2 from public.tournament_calendar() where id = :'tr_id'));

-- Coach changes: over the limit is allowed, and a free spot fills only below it.
select pg_temp.fails('rosters: players can''t give spots',
  format('select public.coach_give_tournament_spot(%L, %L, %L)', :'tr_id', :'TR_A', 'field'), 'Coaches only');
select pg_temp.fails('rosters: players can''t remove anyone',
  format('select public.coach_remove_tournament_player(%L, %L)', :'tr_id', :'TR_B'), 'Coaches only');
select pg_temp.fails('rosters: players can''t search accounts',
  format('select public.coach_find_tournament_players(%L, %L)', :'tr_id', 'ana'), 'Coaches only');
select pg_temp.as_user(:'TR_COACH');
select pg_temp.chk('rosters: the coach search skips players who have a spot, and hides emails from coaches',
  (select array_agg(name order by name) = array['Ana Alpha'] and bool_and(email is null)
   from public.coach_find_tournament_players(:'tr_id', 'alpha'))
  and not exists (select 1 from public.coach_find_tournament_players(:'tr_id', 'bravo')));
select public.coach_give_tournament_spot(:'tr_id', :'TR_A', 'field');
select pg_temp.chk('rosters: a coach can go over the limit, past the line',
  pg_temp.tr(:'TR_A') = 'in field spot' and pg_temp.tr(:'TR_D') = 'in field waitlist'
  and (select field_taken = 3 from public.tournament_calendar() where id = :'tr_id'));
select public.coach_remove_tournament_player(:'tr_id', :'TR_B');
select pg_temp.chk('rosters: removing someone over the limit promotes nobody',
  pg_temp.tr(:'TR_B') = 'out' and pg_temp.tr(:'TR_D') = 'in field waitlist');
select pg_temp.fails('rosters: a second removal says so',
  format('select public.coach_remove_tournament_player(%L, %L)', :'tr_id', :'TR_B'), 'no longer on this list');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 1);
select pg_temp.chk('rosters: another spot goes to the waitlist', pg_temp.tr(:'TR_D') = 'in field spot');
select pg_temp.fails('rosters: limits stay once players are In',
  format('select pg_temp.tr_save(%L, %L, null, null, 1)', :'tr_id', :'tr_today'), 'already answered In');

-- Teams: hidden until published, one a player.
select pg_temp.fails('teams: one team has nothing to sort',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_A', 1)), 'two or more');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 2);
select public.coach_set_tournament_teams(:'tr_id', jsonb_build_object(:'TR_A', 1, :'TR_C', 2, :'TR_D', 2));
select pg_temp.fails('teams: a team that doesn''t exist is refused',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_G', 3)), 'Pick one of');
select pg_temp.fails('teams: someone without a spot can''t be put on one',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_B', 1)),
  'roster changed');
select pg_temp.fails('teams: everyone needs a team before publishing',
  format('select public.coach_publish_tournament_teams(%L, true)', :'tr_id'), 'Put every player on a team');
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('teams: a player can''t read an unpublished team',
  (select my_team is null and not teams_published from public.tournament_calendar() where id = :'tr_id')
  and not jsonb_path_exists(public.tournament_rosters() -> :'tr_id', '$[*].team ? (@ != null)')
  and public.my_data() #>> '{tournaments,0,team}' is null);
select pg_temp.fails('teams: players can''t publish',
  format('select public.coach_publish_tournament_teams(%L, true)', :'tr_id'), 'Coaches only');
select pg_temp.fails('teams: players can''t set teams',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_A', 2)),
  'Coaches only');
select pg_temp.chk('teams: raw answers are private',
  not has_table_privilege('authenticated', 'public.tournament_players', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.tournament_players', 'select, insert, update, delete'));
select pg_temp.chk('rosters: players see short names of those with a spot, and nothing else',
  (select jsonb_array_length(r) = 4 and r @> '[{"name": "Ana A.", "role": "field"}]'
     and not r::text like any (array['%user_id%', '%cap_numbers%', '%said_in%', '%Bo B%'])
   from (select public.tournament_rosters() -> :'tr_id' as r) x));
select pg_temp.as_user(:'TR_COACH');
select pg_temp.chk('rosters: coaches see every answer and the unpublished teams',
  (select jsonb_array_length(r) = 5 and r @> '[{"name": "Ana Alpha", "team": 1}, {"name": "Bo Bravo", "answer": "out"}]'
   from (select public.tournament_rosters() -> :'tr_id' as r) x));
select public.coach_set_tournament_teams(:'tr_id', jsonb_build_object(:'TR_G', 1, :'TR_A', 2));
select pg_temp.chk('teams: moving a player replaces their team', pg_temp.tr(:'TR_A') = 'in field spot 2');
select public.coach_publish_tournament_teams(:'tr_id', true);
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('teams: published teams show',
  (select my_team = 2 and teams_published from public.tournament_calendar() where id = :'tr_id')
  and jsonb_path_exists(public.tournament_rosters() -> :'tr_id', '$[*].team ? (@ == 1)'));
select pg_temp.as_user(:'TR_D');
select pg_temp.answer(:'tr_id', 'out');
select pg_temp.answer(:'tr_id', 'in', 'field');
select pg_temp.chk('teams: leaving clears the team', pg_temp.tr(:'TR_D') = 'in field spot');
select pg_temp.as_user(:'TR_COACH');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 1);
select pg_temp.chk('teams: going back to one team clears and hides them', pg_temp.tr(:'TR_A') = 'in field spot'
  and (select not teams_published from public.tournament_calendar() where id = :'tr_id'));

-- Who can answer, and until when.
reset role;
select pg_temp.chk('rosters: the announced time never moves',
  (select announced_at = now() - interval '3 days' from public.tournaments where id = :'tr_id'));
update public.profiles set profile_confirmed_at = null where id = :'TR_B';
select pg_temp.as_user(:'TR_B');
select pg_temp.fails('rosters: In needs a confirmed profile',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'Confirm your details');
reset role;
update public.profiles set profile_confirmed_at = now() where id = :'TR_B';
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now();
select pg_temp.as_user(:'TR_B');
select pg_temp.fails('rosters: In waits while bookings are paused',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'paused');
reset role;
update public.settings set bookings_paused_at = null;
select pg_temp.as_user(:'TR_B');
select pg_temp.answer(:'tr_id', 'in', 'field');
reset role;
update public.tournaments set response_due_on = :'tr_today'::date - 1 where id = :'tr_id';
select pg_temp.as_user(:'TR_G');
select pg_temp.fails('rosters: no Maybe after the reply date',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'maybe'), 'reply date has passed');
select pg_temp.fails('close account: a tournament spot blocks it',
  format('select public.close_account(%L)', :'TR_G'), 'permission denied');
reset role;
select pg_temp.chk('close account: a tournament spot is a reason to wait',
  public.account_closing(:'TR_G') ->> 'blockers' like '%upcoming tournament%Out first%');
select pg_temp.as_user(:'TR_C');
select pg_temp.chk('rosters: Out still works after the reply date', pg_temp.answer(:'tr_id', 'out') = 'out');
reset role;
select pg_temp.chk('rosters: the waitlist still moves after the reply date', pg_temp.tr(:'TR_B') = 'in field spot');
select public.close_account(:'TR_C');
select pg_temp.chk('close account: other tournament answers are deleted', pg_temp.tr(:'TR_C') is null);
update public.tournaments set starts_on = :'tr_today'::date where id = :'tr_id';
select pg_temp.as_user(:'TR_G');
select pg_temp.fails('rosters: answers are final once it starts',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'out'), 'has started');
select pg_temp.as_user(null);
select pg_temp.fails('rosters: visitors can''t see rosters',
  'select public.tournament_rosters()', 'permission denied', 'anon');
rollback;

-- Tournament payments (20261228150000).
begin;
\set TP_ADMIN 91aa0000-0000-0000-0000-0000000000c0
\set TP_A 91aa0000-0000-0000-0000-0000000000a1
\set TP_B 91aa0000-0000-0000-0000-0000000000a2
\set TP_C 91aa0000-0000-0000-0000-0000000000a3
\set TP_D 91aa0000-0000-0000-0000-0000000000a4
select pg_temp.acct(:'TP_ADMIN', 'Ad', 'Min', date '1990-01-01');
select pg_temp.acct(:'TP_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TP_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TP_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TP_D', 'Di', 'Delta', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'TP_ADMIN';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like '91aa0000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like '91aa0000%'
  on conflict do nothing;
select (now() at time zone 'America/Los_Angeles')::date as tp_today \gset
create function pg_temp.tp(u uuid) returns text language sql security definer as $$
  select string_agg(status, ' ' order by created_at, paid_at) from public.tournament_payments where user_id = u $$;
create function pg_temp.tp_spot(u uuid) returns text language sql security definer as $$
  select coalesce(status, answer) from public.tournament_players where user_id = u $$;
create function pg_temp.tp_mail(u uuid, words text) returns bigint language sql security definer as $$
  select count(*) from public.email_outbox where user_id = u and kind = 'tournament'
    and subject || ' ' || body like '%' || words || '%' $$;
create function pg_temp.tp_save(t uuid, today date, price int, due int, refund int) returns uuid language sql as $$
  select public.coach_save_tournament('Bay Open', today + 30, today + 31, t, p_response_due_on => today + 5,
    p_field_cap => 2, p_goalie_cap => 0, p_price_cents => price, p_payment_due_on => today + due,
    p_refund_until => today + refund) $$;
grant execute on function pg_temp.tp_save(uuid, date, int, int, int) to authenticated;
-- Pay the way create-checkout and the webhook do. Returns the problem, or whether the money goes back.
create function pg_temp.tp_pay(t uuid, u uuid, intent text) returns text language plpgsql as $$
declare s jsonb := public.start_tournament_payment(u, t);
begin
  if s ->> 'problem' is not null then return s ->> 'problem'; end if;
  return public.complete_tournament_payment((s ->> 'id')::uuid, intent, 'cs_' || intent, (s ->> 'amount_cents')::int,
    null) ->> 'refund';
end $$;

select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.tp_save(null, :'tp_today', 6000, 10, null) as tp_id \gset
select pg_temp.fails('tournament pay: the price is free or at least 50 cents',
  format('select pg_temp.tp_save(%L, %L, 20, 10, 10)', :'tp_id', :'tp_today'), 'at least $0.50');
select pg_temp.fails('tournament pay: the pay-by date is before the start',
  format('select pg_temp.tp_save(%L, %L, 6000, 30, 10)', :'tp_id', :'tp_today'), 'pay-by date before');
select pg_temp.fails('tournament pay: the refund date is before the start',
  format('select pg_temp.tp_save(%L, %L, 6000, 10, 30)', :'tp_id', :'tp_today'), 'refund date before');
select pg_temp.fails('tournament pay: the pay-by date can''t have passed',
  format('select pg_temp.tp_save(%L, %L, 6000, -1, 10)', :'tp_id', :'tp_today'), 'hasn''t passed');
select pg_temp.as_user(:'TP_A');
select public.answer_tournament(:'tp_id', 'in', 'field');
update public.tournament_players set cap = '7' where tournament_id = :'tp_id' and user_id = :'TP_A';
select pg_temp.chk('tournament export retains the assigned cap',
  public.my_data() -> 'tournaments' @> '[{"name":"Bay Open","cap":"7"}]');
select pg_temp.chk('tournament pay: nothing is due until all three details are set',
  (select my_payment is null from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('tournament pay: checkout waits for them too',
  pg_temp.tp_pay(:'tp_id', :'TP_A', 'pi_tp_0') like '%isn''t taking payments yet%');
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.tp_save(:'tp_id', :'tp_today', 6000, 10, 15);
reset role;
select pg_temp.chk('tournament pay: players with a spot hear that they can pay',
  pg_temp.tp_mail(:'TP_A', 'Pay $60 by') = 1);
select pg_temp.as_user(:'TP_A');
select pg_temp.chk('tournament pay: the calendar shows what is due and when',
  (select (my_payment, my_payment_cents, my_pay_by) = ('due', 6000, :'tp_today'::date + 10)
   from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_B');
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;


-- A player without a spot can't be charged.
select pg_temp.chk('tournament pay: the waitlist can''t pay',
  pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c0') = 'You need a spot on the roster to pay.'
  and pg_temp.tp(:'TP_C') is null);
select pg_temp.chk('tournament pay: someone who never answered can''t pay',
  pg_temp.tp_pay(:'tp_id', :'TP_D', 'pi_tp_d0') = 'You need a spot on the roster to pay.');
select pg_temp.chk('tournament pay: players can''t read or call the payment tables and functions',
  not has_table_privilege('authenticated', 'public.tournament_payments', 'select, insert, update, delete')
  and not has_function_privilege('authenticated', 'public.start_tournament_payment(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated',
    'public.complete_tournament_payment(uuid, text, text, integer, text)', 'execute'));

-- Checkout is reserved for the price the database set, and only while they have the spot.
select public.start_tournament_payment(:'TP_A', :'tp_id') ->> 'id' as tp_pay \gset
create function pg_temp.tp_params(cents int) returns jsonb language sql as $$
  select jsonb_build_object('customer', 'cus_tp', 'line_items',
    jsonb_build_array(jsonb_build_object('price_data', jsonb_build_object('unit_amount', cents)))) $$;
select pg_temp.chk('tournament pay: checkout refuses another price',
  public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(100)) ->> 'problem'
    like 'Your payment details changed%');
select public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(6000)) ->> 'id' as tp_res \gset
select pg_temp.chk('tournament pay: the Stripe page is saved',
  public.save_booking_checkout('tournament', :'tp_pay', :'tp_res', 'cs_tp_open'));
select pg_temp.chk('...as open',
  (select checkout_open from public.tournament_payments where id = :'tp_pay'));
select pg_temp.as_user(:'TP_A');
select public.answer_tournament(:'tp_id', 'out');
reset role;
select pg_temp.chk('tournament pay: dropping out marks the open Stripe page for closing',
  (select session_id = 'cs_tp_open' from public.tournament_checkouts_to_close())
  and public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(6000)) ->> 'problem'
    = 'You need a spot on the roster to pay.');
select pg_temp.chk('tournament pay: the next player is told what to pay', pg_temp.tp_mail(:'TP_C', 'Pay $60 by') = 1);
select pg_temp.chk('tournament pay: coaches hear who dropped out and who got the spot',
  pg_temp.tp_mail(:'TP_ADMIN', 'Ana Alpha dropped out and no longer has a field spot at Bay Open. Cy Charlie got') = 1);
select pg_temp.chk('tournament pay: money that arrives after they dropped out goes back',
  (public.complete_tournament_payment(:'tp_pay', 'pi_tp_a1', 'cs_tp_open', 6000, null) ->> 'refund')::boolean);
select pg_temp.chk('...all of it, and they hear why',
  (select amount_cents = 6000 from public.tournament_refunds_due(:'tp_pay'))
  and pg_temp.tp_mail(:'TP_A', 'no longer have a spot') = 1);
select pg_temp.chk('tournament pay: the same payment reported twice counts once',
  (public.complete_tournament_payment(:'tp_pay', 'pi_tp_a1', 'cs_tp_open', 6000, null) ->> 'already')::boolean
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_tp_a1'));
select public.tournament_refund_refused(:'tp_pay', 0);
select public.tournament_refund_refused(:'tp_pay', 0);
select pg_temp.chk('tournament pay: a refused refund counts one try',
  (select tries = 1 from public.tournament_refunds_due(:'tp_pay')));
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: coaches see a refund that hasn''t gone through',
  public.coach_problems()::text like '%1 tournament refund has not gone through%');
reset role;
select public.record_refund_for_intent('pi_tp_a1', 're_tp_a1', 6000);
select pg_temp.chk('tournament pay: a recorded refund is no longer owed',
  not exists (select 1 from public.tournament_refunds_due()));

-- Paid, then dropped out by the refund date: all of it goes back.
select pg_temp.chk('tournament pay: a player with a spot pays',
  pg_temp.tp_pay(:'tp_id', :'TP_B', 'pi_tp_b1') = 'false');
select pg_temp.chk('tournament pay: once is enough',
  pg_temp.tp_pay(:'tp_id', :'TP_B', 'pi_tp_b2') = 'You already paid for this tournament.');
select pg_temp.chk('tournament pay: a second payment from an old page goes back',
  (public.complete_tournament_payment((select id from public.tournament_payments where payment_intent = 'pi_tp_b1'),
    'pi_tp_b2', 'cs_tp_b2', 6000, null) ->> 'refund')::boolean
  and pg_temp.tp_mail(:'TP_B', 'already paid') = 1);
select public.record_refund_for_intent('pi_tp_b2', 're_tp_b2', 6000);
select pg_temp.as_user(:'TP_B');
select pg_temp.chk('tournament pay: the calendar says paid',
  (select my_payment = 'paid' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'out');
select pg_temp.chk('tournament pay: dropping out by the refund date starts a full refund',
  (select my_payment = 'refund' and my_payment_cents = 6000 from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('...which is owed in full',
  (select (payment_intent, amount_cents) = ('pi_tp_b1', 6000) from public.tournament_refunds_due()));
select public.record_refund_for_intent('pi_tp_b1', 're_tp_b1', 6000);
select pg_temp.as_user(:'TP_B');
select pg_temp.chk('...and then shows as refunded',
  (select my_payment = 'refunded' from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: the money report has its own line',
  (select sum(payments) = 3 and sum(refunds_cents) = 18000
   from public.coach_money_report(:'tp_today'::date - 1, :'tp_today'::date + 1) where category = 'Tournaments'));

-- After the refund date the money goes back only when another player takes the spot.
reset role;
select pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c1');
update public.tournaments set refund_until = :'tp_today'::date - 1 where id = :'tp_id';
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'out');
select pg_temp.chk('tournament pay: dropping out later waits for a replacement',
  (select my_payment = 'dropped' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.chk('tournament pay: coming back uses the money already paid',
  (select my_payment = 'paid' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'out');
reset role;
select pg_temp.chk('...and nothing is owed while the spot is free',
  not exists (select 1 from public.tournament_refunds_due()));
select pg_temp.as_user(:'TP_D');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;
select pg_temp.chk('tournament pay: the refund is owed once someone takes the spot',
  (select payment_intent = 'pi_tp_c1' from public.tournament_refunds_due())
  and pg_temp.tp_mail(:'TP_C', 'another player took your spot') = 1);
select public.record_refund_for_intent('pi_tp_c1', 're_tp_c1', 6000);

-- Pay-by dates. D and B have the two spots; C waits.
select pg_temp.as_user(:'TP_B');
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;
update public.tournaments set payment_due_on = :'tp_today'::date + 1 where id = :'tp_id';
update public.tournament_players set spot_at = now() - interval '20 days' where user_id = :'TP_B';
select pg_temp.as_user(:'TP_D');
select pg_temp.chk('tournament pay: a new spot always has 3 days to pay',
  (select my_pay_by = :'tp_today'::date + 3 from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('tournament pay: a reminder goes out 2 days before', public.run_tournament_payments() = 1
  and pg_temp.tp_mail(:'TP_B', 'your spot can go to the next player') = 1);
select pg_temp.chk('...once', public.run_tournament_payments() = 0);
update public.tournaments set payment_due_on = :'tp_today'::date - 1 where id = :'tp_id';
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: a missed date shows for the coach',
  jsonb_path_exists(public.tournament_rosters() -> :'tp_id',
    '$[*] ? (@.name == "Bo Bravo" && @.payment == "late")'));
reset role;
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now();
select pg_temp.chk('tournament pay: nobody loses a spot while payments are paused',
  public.run_tournament_payments() = 0 and pg_temp.tp_spot(:'TP_B') = 'spot');
update public.settings set bookings_paused_at = null;
select public.run_tournament_payments();
select pg_temp.chk('tournament pay: an unpaid spot goes to the next player waiting',
  pg_temp.tp_spot(:'TP_B') = 'out' and pg_temp.tp_spot(:'TP_C') = 'spot' and pg_temp.tp_spot(:'TP_D') = 'spot'
  and pg_temp.tp_mail(:'TP_B', 'You no longer have a spot') = 1
  and pg_temp.tp_mail(:'TP_ADMIN', 'Bo Bravo didn''t pay in time and no longer has') = 1);
update public.tournament_players set spot_at = now() - interval '20 days' where user_id = :'TP_D';
select public.run_tournament_payments();
select public.run_tournament_payments();
select pg_temp.chk('tournament pay: with nobody waiting they keep the spot, and coaches hear once',
  pg_temp.tp_spot(:'TP_D') = 'spot' and pg_temp.tp_mail(:'TP_ADMIN', 'Di Delta hasn''t paid') = 1);

-- Paid outside the app.
select pg_temp.as_user(:'TP_D');
select pg_temp.fails('tournament pay: players can''t mark themselves paid',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_D'), 'Admins only');
reset role;
update public.profiles set role = 'coach' where id = :'TP_D';
select pg_temp.as_user(:'TP_D');
select pg_temp.fails('tournament pay: a coach who isn''t an admin can''t mark a payment',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_D'), 'Admins only');
reset role;
update public.profiles set role = 'player' where id = :'TP_D';
select pg_temp.as_user(:'TP_ADMIN');
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D');
select pg_temp.fails('tournament pay: only a player with a spot can be marked paid',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_B'), 'need a spot');
select pg_temp.as_user(:'TP_D');
select pg_temp.chk('tournament pay: an admin records a payment made outside the app',
  (select my_payment = 'paid_outside' from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_ADMIN');
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D', false);
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D');
select public.coach_remove_tournament_player(:'tp_id', :'TP_D');
reset role;
select pg_temp.chk('tournament pay: the app never refunds money it didn''t take',
  not exists (select 1 from public.tournament_refunds_due())
  and not exists (select 1 from public.payments where user_id = :'TP_D'));
select pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c2');
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.fails('tournament pay: a card payment is refunded, not unmarked',
  format('select public.coach_mark_tournament_paid(%L, %L, false)', :'tp_id', :'TP_C'), 'Refund it from Payments');
reset role;
select pg_temp.chk('tournament pay: the go-live clean-up removes test payments',
  (public.clear_test_mode_data() #>> '{deleted,tournament_payments}')::int > 5);
rollback;

-- Tournament cap numbers (20261228180000).
begin;
\set TC_COACH 91ab0000-0000-0000-0000-0000000000c0
\set TC_A 91ab0000-0000-0000-0000-0000000000a1
\set TC_B 91ab0000-0000-0000-0000-0000000000a2
\set TC_C 91ab0000-0000-0000-0000-0000000000a3
\set TC_D 91ab0000-0000-0000-0000-0000000000a4
\set TC_G 91ab0000-0000-0000-0000-0000000000a5
\set TC_H 91ab0000-0000-0000-0000-0000000000a6
\set TC_T 91ab0000-0000-0000-0000-0000000000f1
\set TC_PR 91ab0000-0000-0000-0000-0000000000f2
select pg_temp.acct(:'TC_COACH', 'Cam', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TC_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TC_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TC_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TC_D', 'Di', 'Delta', date '1990-01-01');
select pg_temp.acct(:'TC_G', 'Gus', 'Goal', date '1990-01-01');
select pg_temp.acct(:'TC_H', 'Hal', 'Hands', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TC_COACH';
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'TC_T', 'Caps', current_date + 30, current_date + 31, 10, 3, now() - interval '20 days');
create function pg_temp.tc_picks(u uuid, picks text[], saved timestamptz) returns void language sql as $$
  update public.profiles set cap_numbers = picks,
    cap_numbers_added = (select jsonb_object_agg(n, saved) from unnest(picks) n) where id = u $$;
-- A and B said In during the first week, B first; C and D came later, C first.
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
select :'TC_T', x.u::uuid, 'in', x.r, 'spot', now() - x.ago::interval from (values
  (:'TC_A', 'field', '14 days'), (:'TC_B', 'field', '19 days'), (:'TC_C', 'field', '10 days'),
  (:'TC_D', 'field', '9 days'), (:'TC_G', 'goalie', '18 days'), (:'TC_H', 'goalie', '17 days')) x(u, r, ago);
create function pg_temp.tc(u uuid) returns text language sql security definer as $$
  select concat_ws('/', x ->> 'cap', coalesce(x ->> 'choice', '-'))
  from (select public.coach_suggest_tournament_caps('91ab0000-0000-0000-0000-0000000000f1') -> u::text as x) y $$;

select pg_temp.tc_picks(:'TC_A', '{7,8}', now() - interval '1 day');
select pg_temp.tc_picks(:'TC_B', '{7,9}', now() - interval '3 days');
select pg_temp.tc_picks(:'TC_C', '{9,7}', now() - interval '9 days');
select pg_temp.tc_picks(:'TC_D', '{9,7}', now() - interval '10 days');
select pg_temp.tc_picks(:'TC_G', '{7,13}', now());
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: within the first week, whoever saved the number earliest gets it when attendance ties',
  pg_temp.tc(:'TC_B') = '7/1' and pg_temp.tc(:'TC_A') = '8/2');
select pg_temp.chk('caps: a first choice beats a second choice, even from someone who said In earlier',
  pg_temp.tc(:'TC_C') = '9/1');
select pg_temp.chk('caps: after the first week, saying In first wins over saving the number first',
  pg_temp.tc(:'TC_D') = '2/-');
select pg_temp.chk('caps: a pick that doesn''t fit is skipped, and a player without picks gets a free number',
  pg_temp.tc(:'TC_G') = '13/2' and pg_temp.tc(:'TC_H') = '1/-');
reset role;
insert into public.practices (id, title, starts_at, ends_at)
  values (:'TC_PR', 'Pool', now() - interval '30 days', now() - interval '30 days' + interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
  values (:'TC_PR', :'TC_A', 'field', 'confirmed', 'comp', 0);
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: attendance settles a tie before the date the number was saved',
  pg_temp.tc(:'TC_A') = '7/1' and pg_temp.tc(:'TC_B') = '2/-');
reset role;
update public.practices set starts_at = now() - interval '7 months',
  ends_at = now() - interval '7 months' + interval '2 hours'
  where id = :'TC_PR';
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: attendance goes back 6 months', pg_temp.tc(:'TC_B') = '7/1');
reset role;
update public.practices set starts_at = now() - interval '30 days',
  ends_at = now() - interval '30 days' + interval '2 hours'
  where id = :'TC_PR';
update public.settings set cap_tie_days = 0;
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: with no tie days, saying In first wins over attendance', pg_temp.tc(:'TC_B') = '7/1');
reset role;
update public.settings set cap_tie_days = 7;

-- Saving.
select pg_temp.as_user(:'TC_A');
select pg_temp.fails('caps: players can''t save them',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_A', '7')),
  'Coaches only');
select pg_temp.fails('caps: players can''t ask for suggestions',
  format('select public.coach_suggest_tournament_caps(%L)', :'TC_T'), 'Coaches only');
select pg_temp.as_user(:'TC_COACH');
select pg_temp.fails('caps: no number twice on a team',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T',
    jsonb_build_object(:'TC_A', '7', :'TC_B', '7')), 'same team have cap 7');
select pg_temp.fails('caps: a field player can''t wear 1',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_A', '1')),
  'Ana Alpha''s cap doesn''t fit');
select pg_temp.fails('caps: a goalie can''t wear 7',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_G', '7')),
  'doesn''t fit their position');
select pg_temp.fails('caps: only players with a spot get one',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_COACH', '7')),
  'roster changed');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '7', :'TC_B', '8', :'TC_G', '13'));
select pg_temp.fails('caps: a number someone else keeps can''t be given out',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_C', '13')),
  'have cap 13');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '8', :'TC_B', '7'));
select pg_temp.as_user(:'TC_B');
select pg_temp.chk('caps: two players can swap, and each sees their own',
  (select my_cap = '7' from public.tournament_calendar() where id = :'TC_T')
  and public.my_data() #>> '{tournaments,0,cap}' = '7');
select pg_temp.chk('caps: players don''t get anyone else''s number',
  not jsonb_path_exists(public.tournament_rosters() -> :'TC_T', '$[*].cap'));

-- Two teams each have their own set.
reset role;
update public.tournaments set team_count = 2 where id = :'TC_T';
select pg_temp.as_user(:'TC_COACH');
select pg_temp.fails('caps: teams come first',
  format('select public.coach_suggest_tournament_caps(%L)', :'TC_T'), 'Put every player on a team');
select public.coach_set_tournament_teams(:'TC_T',
  jsonb_build_object(:'TC_A', 1, :'TC_B', 2, :'TC_C', 1, :'TC_D', 2, :'TC_G', 1, :'TC_H', 2));
select pg_temp.chk('caps: changing teams clears the numbers',
  not jsonb_path_exists(public.tournament_rosters() -> :'TC_T', '$[*].cap ? (@ != null)'));
select pg_temp.chk('caps: the same pick works on both teams',
  pg_temp.tc(:'TC_A') = '7/1' and pg_temp.tc(:'TC_B') = '7/1');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '7', :'TC_B', '7'));
select public.coach_remove_tournament_player(:'TC_T', :'TC_A');
select public.coach_give_tournament_spot(:'TC_T', :'TC_A', 'field');
select pg_temp.as_user(:'TC_A');
select pg_temp.chk('caps: leaving the roster gives up the number',
  (select my_status = 'spot' and my_cap is null from public.tournament_calendar() where id = :'TC_T'));

-- More players than numbers.
reset role;
update public.tournaments set team_count = 1 where id = :'TC_T';
update public.tournament_players set team = null where tournament_id = :'TC_T';
update public.profiles set cap_numbers = null, cap_numbers_added = null where id::text like '91ab0000%';
insert into auth.users (id, email) select ('91ab0000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid,
  'caps' || n || '@example.test' from generate_series(1, 12) n;
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
select :'TC_T', ('91ab0000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'in', 'field', 'spot', now()
from generate_series(1, 12) n;
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: no suggestion repeats a number, and players left over get none',
  (select count(*) = 18 and count(v ->> 'cap') = 16 and count(distinct v ->> 'cap') = 16
   from jsonb_each(public.coach_suggest_tournament_caps(:'TC_T')) e(k, v)));
reset role;
select pg_temp.chk('caps: sessions have no cap numbers', not exists (
  select 1 from information_schema.columns where table_schema = 'public' and table_name in ('signups', 'practices')
    and column_name = 'cap'));
rollback;

-- Browser roles should not have maintenance rights from earlier GRANT ALL statements.
do $$
begin
  if current_setting('server_version_num')::integer >= 170000 and exists (
    select 1 from unnest(array['public.profiles', 'public.signups', 'public.credits']) as t(name)
    cross join unnest(array['anon', 'authenticated']) as role(name)
    where has_table_privilege(role.name, t.name, 'MAINTAIN')
  ) then
    raise exception 'Browser roles cannot maintain payment and signup tables';
  end if;
end;
$$;

-- Dedicated cron secrets and a database-first rollout.
begin;
delete from net.sent;
select public.request_money_check();
select pg_temp.chk('cron tokens: money-check sends both headers while the old worker is still deployed',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'cron-token'
    and headers ->> 'x-money-check-token' = 'cron-token') from net.sent));
delete from public.email_outbox;
select public.queue_email(:'A1', 'owed', 'Cron token fixture', 'Test.');
delete from net.sent;
select public.request_email_send();
select pg_temp.chk('cron tokens: email falls back to the shared token',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'cron-token') from net.sent));
insert into vault.decrypted_secrets (name, decrypted_secret) values ('send_email_token', 'fixture-email-only');
delete from net.sent;
select public.request_email_send();
select pg_temp.chk('cron tokens: email prefers the dedicated token',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'fixture-email-only') from net.sent));
rollback;
-- Playing status is a private account preference, independent of registration and membership.
begin;
\set BREAK_PLAYER 3ba80000-0000-0000-0000-000000000001
\set OTHER_PLAYER 3ba80000-0000-0000-0000-000000000002
select pg_temp.acct(:'BREAK_PLAYER', 'Break', 'Player', date '1990-02-01');
select pg_temp.acct(:'OTHER_PLAYER', 'Other', 'Player', date '1991-02-01');
select pg_temp.as_user(:'BREAK_PLAYER');
select pg_temp.chk('new playing status defaults to active', public.my_data() #>> '{profile,member_status}' = 'active');
select public.set_my_member_status('break');
select pg_temp.chk('the player can take a break and export that choice',
  public.my_data() #>> '{profile,member_status}' = 'break');
select pg_temp.fails('unsupported playing statuses are rejected', $$select public.set_my_member_status('away')$$,
  'valid playing status');
select pg_temp.fails('direct playing status writes are denied',
  $$update public.profiles set member_status = 'active'$$, 'permission denied');
select pg_temp.as_user(:'OTHER_PLAYER');
select pg_temp.chk('another account keeps its own playing status',
  public.my_data() #>> '{profile,member_status}' = 'active');
select pg_temp.fails('visitors cannot change status', $$select public.set_my_member_status('social_only')$$,
  'permission denied', 'anon');
select pg_temp.as_user(:'BREAK_PLAYER');
select public.set_my_member_status('active');
select pg_temp.chk('players can return to active play', public.my_data() #>> '{profile,member_status}' = 'active');
select public.set_my_member_status('social_only');
select pg_temp.chk('players can choose social-only', public.my_data() #>> '{profile,member_status}' = 'social_only');
select public.close_account(:'BREAK_PLAYER');
select pg_temp.chk('closing the account resets the preference',
  public.my_data() #>> '{profile,member_status}' = 'active');
select pg_temp.fails('a closed account cannot set its playing status', $$select public.set_my_member_status('break')$$,
  'Account unavailable');
rollback;
-- Only AAL2 admins can see aggregate treasurer figures or pool details. The payout ledger is service-only.
begin;
\set FIN_ADMIN 3ba90000-0000-0000-0000-000000000001
\set FIN_PLAYER 3ba90000-0000-0000-0000-000000000002
\set FIN_COMP 3ba90000-0000-0000-0000-000000000003
\set FIN_MLK 3ba90000-0000-0000-0000-000000000004
\set FIN_BRINK 3ba90000-0000-0000-0000-000000000005
\set FIN_SIGNUP 3ba90000-0000-0000-0000-000000000006
\set FIN_ANNUAL 3ba90000-0000-0000-0000-000000000007
\set FIN_QUARTER 3ba90000-0000-0000-0000-000000000008
select pg_temp.acct(:'FIN_ADMIN', 'Treasurer', 'Admin', date '1990-01-01');
select pg_temp.acct(:'FIN_PLAYER', 'Treasurer', 'Player', date '1990-01-01');
select pg_temp.acct(:'FIN_COMP', 'Treasurer', 'CompFixture', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'FIN_ADMIN';

insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'FIN_MLK', 'Martin Luther King Jr. Pool', '2001-01-03 01:00Z', '2001-01-03 02:00Z',
   '2000-12-30 00:00Z', '2001-01-02 20:00Z', 1500),
  (:'FIN_BRINK', 'Jean E. Brink Pool', '2001-01-04 01:00Z', '2001-01-04 02:00Z',
   '2000-12-30 00:00Z', '2001-01-03 20:00Z', 1500);
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, checked_in_at) values
  (:'FIN_SIGNUP', :'FIN_MLK', :'FIN_PLAYER', 'field', 'confirmed', 'stripe', 10000, '2001-01-03 01:00Z'),
  (gen_random_uuid(), :'FIN_MLK', :'FIN_COMP', 'field', 'confirmed', 'comp', 0, '2001-01-03 01:15Z'),
  (gen_random_uuid(), :'FIN_BRINK', :'FIN_PLAYER', 'field', 'confirmed', 'manual', 1000, null);
insert into public.payments (user_id, signup_id, kind, created_at, stripe_id, amount_cents, fee_cents, refund_for)
values
  (:'FIN_PLAYER', :'FIN_SIGNUP', 'drop_in', '2001-01-03 01:00Z', 'pi_fin_report', 10000, 300, null),
  (:'FIN_PLAYER', null, 'pack', '2001-01-04 01:00Z', 'pi_fin_nofee', 5000, null, null),
  (:'FIN_PLAYER', :'FIN_SIGNUP', 'refund', '2001-01-04 01:00Z', 're_fin_report', -2000, 0, 'pi_fin_report');
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing, duration_days) values
  (:'FIN_ANNUAL', 'Annual test report', 60000, 'year', 1, 'once', 365),
  (:'FIN_QUARTER', 'Quarterly test report', 16500, 'month', 3, 'subscription', null);
insert into public.memberships (user_id, plan_id, status, source, current_period_end) values
  (:'FIN_PLAYER', :'FIN_ANNUAL', 'active', 'once', '2002-06-01 07:00Z'),
  (:'FIN_COMP', :'FIN_QUARTER', 'active', 'stripe', '2002-03-01 08:00Z');

select pg_temp.as_user(:'FIN_PLAYER');
select pg_temp.fails('treasurer: a player cannot read aggregate financial data',
  $$select public.admin_treasurer_summary('2001-01-01', '2001-01-04')$$, 'Admins only');
select pg_temp.fails('treasurer: a player cannot write payout totals',
  $$select public.record_treasurer_payout_days('2001-01-01','2001-01-04',false,'{}')$$, 'permission denied');
select pg_temp.as_user(:'FIN_ADMIN', 'aal1');
select pg_temp.fails('treasurer: admin needs AAL2 for deferred revenue',
  $$select public.admin_deferred_revenue('2001-12-31')$$, 'Admins only');
select pg_temp.fails('treasurer: admin needs AAL2 for permit ROI',
  $$select public.admin_pool_permit_roi('2001-01-01','2001-01-04')$$, 'Admins only');
select pg_temp.as_user(:'FIN_ADMIN');
select public.admin_treasurer_summary('2001-01-01', '2001-01-04') as fin_report \gset
select pg_temp.chk('treasurer: gross, refunds, fee estimate, and net reconcile',
  :'fin_report'::jsonb @> '{"gross_cents":16000,"refunds_cents":2000,"recorded_stripe_fees_cents":300,
                          "estimated_missing_fees_cents":150,"net_app_cents":13550}');
select pg_temp.chk('treasurer: anonymous Complimentary utilization uses the posted pool fee',
  :'fin_report'::jsonb @> '{"complimentary_players":1,"complimentary_visits":1,"complimentary_value_cents":1500}');
select pg_temp.chk('treasurer: unsynced payout days do not appear as zero payouts',
  :'fin_report'::jsonb ->> 'bank_payout_cents' is null);
select public.record_treasurer_payout_days('2001-01-01', '2001-01-04', false, '{"2001-01-03":7550}');
select pg_temp.chk('treasurer: bank payouts are recorded separately from the app ledger',
  public.admin_treasurer_summary('2001-01-01','2001-01-04') @> '{"payouts_live":false,"bank_payout_cents":7550}');
select pg_temp.chk('treasurer: annual deferred revenue prorates through the rest of the paid 365-day term',
  (select memberships = 1 and estimated_memberships = 1 and deferred_cents = 24822
   from public.admin_deferred_revenue('2001-12-31') where plan = 'Annual'));
select pg_temp.chk('treasurer: quarterly deferred revenue uses the actual number of calendar days',
  (select memberships = 1 and deferred_cents = 10817
   from public.admin_deferred_revenue('2001-12-31') where plan = 'Quarterly'));
select pg_temp.chk('treasurer: MLK check-ins and net receipts are counted once',
  (select practices_held = 1 and checkins = 2 and average_attendance = 2 and revenue_cents = 8000
   from public.admin_pool_permit_roi('2001-01-01','2001-01-04') where pool = 'MLK Jr. Pool'));
select pg_temp.chk('treasurer: permit reporting includes zero attendance and direct payments',
  (select practices_held = 1 and checkins = 0 and revenue_cents = 1000
   from public.admin_pool_permit_roi('2001-01-01','2001-01-04') where pool = 'Jean E. Brink Pool'));
 rollback;  
-- Pool closure is atomic, works for staff with two-step sign-in, and keeps the public alert anonymous.
begin;
\set CRISIS_COACH 3ba70000-0000-0000-0000-000000000001
\set CRISIS_CONF 3ba70000-0000-0000-0000-000000000002
\set CRISIS_WAIT 3ba70000-0000-0000-0000-000000000003
\set CRISIS_PRACTICE 3ba70000-0000-0000-0000-000000000009
select pg_temp.acct(:'CRISIS_COACH', 'Crisis', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CRISIS_CONF', 'Crisis', 'Booked', date '1990-01-01');
select pg_temp.acct(:'CRISIS_WAIT', 'Crisis', 'Waiting', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'CRISIS_COACH';
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by)
  values (:'CRISIS_PRACTICE', 'MLK Jr. Pool', now() + interval '30 minutes', now() + interval '2 hours',
          now() - interval '1 day', now() + interval '10 minutes');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'CRISIS_PRACTICE', :'CRISIS_CONF', 'field', 'confirmed', 'membership'),
  (:'CRISIS_PRACTICE', :'CRISIS_WAIT', 'field', 'waitlist', null);
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  (:'CRISIS_CONF', 'https://push.example.test/closure-confirmed', 'key', 'auth'),
  (:'CRISIS_WAIT', 'https://push.example.test/closure-waitlist', 'key', 'auth');
select pg_temp.as_user(:'CRISIS_CONF');
select pg_temp.fails('pool closure: a player cannot cancel', format(
  'select public.coach_crisis_cancel_practice(%L)', :'CRISIS_PRACTICE'), 'Staff only');
select pg_temp.as_user(:'CRISIS_COACH', 'aal1');
select pg_temp.fails('pool closure: a coach needs two-step verification', format(
  'select public.coach_crisis_cancel_practice(%L)', :'CRISIS_PRACTICE'), 'two-step');
select pg_temp.as_user(:'CRISIS_COACH');
select public.coach_crisis_cancel_practice(:'CRISIS_PRACTICE', 'Meet at Hi Tops at 7 PM.');
select pg_temp.chk('pool closure: both confirmed and waitlisted players are cancelled',
  (select count(*) = 2 and bool_and(status = 'cancelled') from public.signups where practice_id = :'CRISIS_PRACTICE'));
select pg_temp.chk('pool closure: emails mention the pivot and are queued for both players',
  (select count(*) = 2 and bool_and(body like '%Hi Tops%') from public.email_outbox
    where practice_id = :'CRISIS_PRACTICE' and kind = 'pool_closure'));
select pg_temp.chk('pool closure: devices get one urgent push each without a duplicate routine push',
  (select count(*) = 2 and bool_and(kind = 'pool_closure') from public.push_outbox
    where user_id in (:'CRISIS_CONF', :'CRISIS_WAIT')));
select pg_temp.chk('pool closure: default pin lasts two hours beyond practice',
  (select a.pin_until = p.ends_at + interval '2 hours' from public.club_alerts a
    join public.practices p on a.practice_id = p.id where a.practice_id = :'CRISIS_PRACTICE'));
select pg_temp.chk('pool closure: retry does not send another blast',
  public.coach_crisis_cancel_practice(:'CRISIS_PRACTICE') ->> 'already' = 'true');
select id as crisis_alert from public.club_alerts where practice_id = :'CRISIS_PRACTICE' \gset
set local role anon;
select pg_temp.chk('pool closure: signed-out visitors can read the active alert',
  (select pivot_note = 'Meet at Hi Tops at 7 PM.' from public.club_alerts where id = :'crisis_alert'));
reset role;
select pg_temp.as_user(:'CRISIS_CONF');
select pg_temp.fails('pool closure: a player cannot dismiss the alert',
  format('select public.coach_dismiss_club_alert(%L)', :'crisis_alert'), 'Staff only');
select pg_temp.as_user(:'CRISIS_COACH');
select public.coach_dismiss_club_alert(:'crisis_alert');
set local role authenticated;
select pg_temp.chk('pool closure: dismissal hides the public alert immediately',
  not exists (select 1 from public.club_alerts where id = :'crisis_alert'));
reset role; rollback;
-- A legal name is private, can match the USA Water Polo CSV, and is erased on account closure.
begin;
\set LEGAL_PLAYER 3ba60000-0000-0000-0000-000000000001
\set LEGAL_ADMIN 3ba60000-0000-0000-0000-000000000002
select pg_temp.acct(:'LEGAL_PLAYER', 'Chosen', 'Roster', date '1994-02-01', '9283747');
select pg_temp.acct(:'LEGAL_ADMIN', 'Legal', 'Admin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'LEGAL_ADMIN';
select pg_temp.as_user(:'LEGAL_PLAYER');
select public.confirm_my_profile('{"legal_name": "  Legal Example  "}');
select pg_temp.chk('legal name is trimmed, optional, and included in the owner profile and export',
  (public.my_profile()).legal_name = 'Legal Example'
  and public.my_data() #>> '{profile,legal_name}' = 'Legal Example');
select pg_temp.fails('legal name is limited to 120 characters',
  $$select public.confirm_my_profile(jsonb_build_object('legal_name', repeat('a', 121)))$$, '120 characters');
select pg_temp.fails('the roster table cannot expose the legal name to an authenticated reader',
  'select legal_name from public.profiles', 'permission denied');
select pg_temp.fails('the roster table cannot expose the legal name to a visitor',
  'select legal_name from public.profiles', 'permission denied', 'anon');
select pg_temp.fails('an ordinary member cannot read the private staff directory',
  'select legal_name from public.coach_members()', 'Coaches only');

select pg_temp.as_user(:'LEGAL_ADMIN');
select pg_temp.chk('the admin membership directory reads the legal name while keeping the chosen name',
  (select legal_name = 'Legal Example' and first_name = 'Chosen' from public.coach_members()
    where id = :'LEGAL_PLAYER'));
update public.profiles set usaw_number = null where id = :'LEGAL_PLAYER';
select (public.coach_usawp_stage('legal.csv', '[
  {"First Name":"Legal","Last Name":"Example","Date of Birth":"02/01/1994",
   "Individual Membership Memb No.":"9283746","Individual Membership Exp Date":"12/31/2039"}
]') #>> '{run,id}') as legal_run \gset
select pg_temp.chk('the import matches legal name with birthday, retaining the chosen name as the candidate label',
  public.coach_usawp_preview(:'legal_run') #>> '{fill,0,candidates,0,name}' = 'Chosen Roster'
  and public.coach_usawp_preview(:'legal_run') #>> '{fill,0,candidates,0,legal_name_match}' = 'true');
select public.coach_usawp_apply(:'legal_run');
select pg_temp.chk('the import leaves roster names alone',
  (select first_name = 'Chosen' and last_name = 'Roster' from public.profiles where id = :'LEGAL_PLAYER'));
select public.close_account(:'LEGAL_PLAYER');
select pg_temp.chk('close_account wipes the legal name',
  (select legal_name is null from public.profiles where id = :'LEGAL_PLAYER'));
rollback;

-- Feature switches (Wave 6, PR 17): admins only, known keys only, logged, and enforced where the feature is used.
begin;
\set FS_PLAYER f5170000-0000-0000-0000-000000000001
\set FS_ADMIN f5170000-0000-0000-0000-000000000002
\set FS_COACH f5170000-0000-0000-0000-000000000003
select pg_temp.acct(:'FS_PLAYER', 'Flag', 'Player', date '1994-02-01');
select pg_temp.acct(:'FS_ADMIN', 'Flag', 'Admin', date '1990-01-01');
select pg_temp.acct(:'FS_COACH', 'Flag', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'FS_ADMIN';
update public.profiles set role = 'coach' where id = :'FS_COACH';
insert into public.tiers (name) values ('Switch test');
select id as fs_tier from public.tiers where name = 'Switch test' \gset
insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents,
  eligibility, eligible_tiers)
values ('Pool', 'Old tier event', 'event', now() + interval '9 days', now() + interval '9 days 2 hours', now(),
  now() + interval '9 days', 0, 'tiers', array[:'fs_tier'::uuid]) returning id as fs_old \gset
insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents)
values ('Pool', 'Open event', 'event', now() + interval '10 days', now() + interval '10 days 2 hours', now(),
  now() + interval '10 days', 0) returning id as fs_open \gset

select pg_temp.chk('features: nothing is stored to begin with, and player tiers start off',
  (select features = '{}'::jsonb from public.settings) and not public.feature_enabled('tiers'));
select pg_temp.fails('features: an unknown key is an error, not off', 'select public.feature_enabled(''teirs'')',
  'Unknown feature: teirs', 'postgres');
select pg_temp.fails('features: ...and so is no key', 'select public.feature_enabled(null)', 'Unknown feature',
  'postgres');
select pg_temp.fails('features: visitors cannot change them', 'select public.coach_set_features(''{"tiers": true}'')',
  'permission denied', 'anon');
select pg_temp.as_user(:'FS_PLAYER');
select pg_temp.fails('features: players cannot change them', 'select public.coach_set_features(''{"tiers": true}'')',
  'Admins only');
select pg_temp.as_user(:'FS_COACH');
select pg_temp.fails('features: coaches who are not admins cannot either',
  'select public.coach_set_features(''{"tiers": true}'')', 'Admins only');

select pg_temp.as_user(:'FS_ADMIN');
select pg_temp.fails('features: an unknown key is refused', 'select public.coach_set_features(''{"nope": true}'')',
  'Unknown feature: nope');
select pg_temp.fails('features: a value that is not on or off is refused',
  'select public.coach_set_features(''{"tiers": "yes"}'')', 'either on or off');
select pg_temp.fails('features: ...null included', 'select public.coach_set_features(''{"tiers": null}'')',
  'either on or off');
select pg_temp.fails('features: a list is refused', 'select public.coach_set_features(''["tiers"]'')',
  'Choose a feature');
select pg_temp.fails('features: an admin cannot write the column directly',
  'update public.settings set features = ''{"tiers": true}'' where id = 1', 'Use Features in Coach tools');
set role authenticated;
update public.settings set drop_in_cents = drop_in_cents where id = 1;
reset role;

-- Off: no new tier changes, and what was set earlier still works.
select pg_temp.fails('tiers off: a player cannot be put on a tier',
  format('select public.coach_set_tier(%L, %L, null, %L)', :'FS_PLAYER', :'fs_tier', ''), 'Player tiers are off');
select pg_temp.fails('tiers off: no new tier', 'insert into public.tiers (name) values (''Late'')',
  'Player tiers are off');
select pg_temp.fails('tiers off: no tier edits',
  format('update public.tiers set sort = 9 where id = %L', :'fs_tier'), 'Player tiers are off');
select pg_temp.fails('tiers off: no tier deleted', format('delete from public.tiers where id = %L', :'fs_tier'),
  'Player tiers are off');
select pg_temp.fails('tiers off: an open event cannot be limited to tiers',
  format('update public.practices set eligibility = %L, eligible_tiers = array[%L::uuid] where id = %L',
    'tiers', :'fs_tier', :'fs_open'), 'Player tiers are off');
select pg_temp.fails('tiers off: no new event for tiers', format(
  'insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents, '
  'eligibility, eligible_tiers) values (''Pool'', ''New'', ''event'', now() + interval ''9 days'', '
  'now() + interval ''10 days'', now(), now(), 0, ''tiers'', array[%L::uuid])', :'fs_tier'), 'Player tiers are off');
set role authenticated;
update public.practices set eligibility = 'tiers', note = 'Bring caps' where id = :'fs_old';
reset role;
select pg_temp.chk('tiers off: an event limited earlier can still be edited, and stays limited',
  (select note = 'Bring caps' and eligibility = 'tiers' and eligible_tiers = array[:'fs_tier'::uuid]
     from public.practices where id = :'fs_old'));
select public.coach_set_blocked(:'FS_PLAYER', true, 'Test');
select pg_temp.chk('tiers off: blocking a player still works', not (public.tier_of(:'FS_PLAYER')).can_sign_up);
select public.coach_set_blocked(:'FS_PLAYER', false, '');

-- On, then off again.
select pg_temp.chk('features: an admin turns one on and gets every switch back',
  public.coach_set_features('{"tiers": true}') = public.feature_defaults() || '{"tiers": true}');
select pg_temp.chk('features: it is on, and logged', public.feature_enabled('tiers')
  and exists (select 1 from public.activity_log where action = 'feature' and actor = :'FS_ADMIN'::uuid
    and summary = 'Turned on tiers'));
select public.coach_set_features('{"tiers": true}');
select pg_temp.chk('features: turning on what is already on is not logged again',
  (select count(*) = 1 from public.activity_log where action = 'feature' and actor = :'FS_ADMIN'::uuid));
select pg_temp.fails('features: the guard is back after a change',
  'update public.settings set features = ''{}'' where id = 1', 'Use Features in Coach tools');
select public.coach_set_tier(:'FS_PLAYER', :'fs_tier', null, '');
set role authenticated;
insert into public.tiers (name) values ('While on');
update public.practices set eligibility = 'tiers', eligible_tiers = array[:'fs_tier'::uuid] where id = :'fs_open';
reset role;
select public.coach_set_features('{"tiers": false}');
select pg_temp.chk('features: turning it off keeps the tiers, who is on them and the events they limit',
  not public.feature_enabled('tiers') and exists (select 1 from public.tiers where name = 'While on')
  and (public.tier_of(:'FS_PLAYER')).name = 'Switch test'
  and (select eligibility = 'tiers' from public.practices where id = :'fs_open')
  and exists (select 1 from public.activity_log where summary = 'Turned off tiers' and actor = :'FS_ADMIN'::uuid));
rollback;

-- Safety and money (Wave 6, PR 18): the new-player drop-in limit, setup, the optional pledge and reasons for aid.
begin;
\set SM_NEW f5180000-0000-0000-0000-000000000001
\set SM_OLD f5180000-0000-0000-0000-000000000002
\set SM_TU f5180000-0000-0000-0000-000000000003
\set SM_ADMIN f5180000-0000-0000-0000-000000000004
\set SM_COACH f5180000-0000-0000-0000-000000000005
select pg_temp.acct(:'SM_NEW', 'Nova', 'New', date '1994-02-01');
select pg_temp.acct(:'SM_OLD', 'Otto', 'Old', date '1994-02-01');
select pg_temp.acct(:'SM_TU', 'Tully', 'Teamup', date '1994-02-01');
select pg_temp.acct(:'SM_ADMIN', 'Safety', 'Admin', date '1990-01-01');
select pg_temp.acct(:'SM_COACH', 'Safety', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'SM_ADMIN';
update public.profiles set role = 'coach' where id = :'SM_COACH';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like 'f5180000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like 'f5180000%'
  on conflict do nothing;
insert into teamup.customers (name, email, fingerprint, linked_user)
  values ('Tully Teamup', 'tully-sm@example.com', 'tully-sm', :'SM_TU'),
    ('Otto Old', 'otto-sm@example.com', 'otto-sm', :'SM_OLD');
insert into teamup.attendances (email, starts_at, class_type, status)
  values ('otto-sm@example.com', '2026-06-02 18:45-07', 'Practice', 'attended');
create temp table sm_practice as
  with added as (
    insert into public.practices (title, kind, name, starts_at, ends_at, opens_at, cancel_by, fee_cents, field_cap)
    select 'Limit pool', case when n = 6 then 'olympic_club' else 'practice' end, '',
      now() + make_interval(days => n + 1), now() + make_interval(days => n + 1, hours => 2), now() - interval '1 day',
      now() + make_interval(days => n + 1), 1500, case when n = 3 then 0 else 10 end
    from generate_series(1, 6) n returning id, starts_at)
  select id, row_number() over (order by starts_at)::int as n from added;
grant select on sm_practice to authenticated;
create function pg_temp.sm(p_n int) returns uuid language sql as $$ select id from sm_practice where n = p_n $$;
grant execute on function pg_temp.sm(int) to authenticated;
select pg_temp.chk('new players: no TeamUp account, or a TeamUp account and no practice yet',
  public.dropin_exempt(:'SM_NEW') is null and public.dropin_exempt(:'SM_TU') is null);
select pg_temp.chk('new players: a TeamUp player who came before the start day is not one',
  public.dropin_exempt(:'SM_OLD') = 'returning');
savepoint sm_start;
insert into teamup.attendances (email, starts_at, class_type, status) values
  ('tully-sm@example.com', '2026-11-03 18:45-08', 'Practice', 'no show'),
  ('tully-sm@example.com', '2026-12-01 23:30-08', 'Practice', 'attended');
update public.settings set new_player_from = '2026-12-02' where id = 1;
select pg_temp.chk('new players: a no-show is not a first practice, and days are San Francisco days',
  public.first_practice_at(:'SM_TU') = '2026-12-01 23:30-08' and public.dropin_exempt(:'SM_TU') = 'returning');
update public.settings set new_player_from = '2026-06-02' where id = 1;
select pg_temp.chk('new players: a first practice on the start day makes someone new',
  public.dropin_exempt(:'SM_OLD') is null);
rollback to savepoint sm_start;

-- Off, as it starts: no limit, and no exceptions to manage.
select pg_temp.chk('drop-in limit: off to begin with, and the two notes on',
  not public.feature_enabled('new_player_dropin_cap')
  and public.feature_enabled('incident_reporting') and public.feature_enabled('financial_aid_signpost'));
select pg_temp.as_user(:'SM_ADMIN');
select public.coach_set_new_player(:'SM_NEW', true);
select pg_temp.chk('new players: an admin can decide while the limit is off',
  public.coach_member_standing(:'SM_NEW') -> 'dropins'
    = '{"on": false, "used": 0, "limit": 3, "exempt": null, "set": true}');
select public.coach_set_new_player(:'SM_NEW', null);
select pg_temp.as_user(:'SM_NEW');
select public.claim_spot(pg_temp.sm(1), 'field');
select pg_temp.chk('drop-in limit: off, prices say nothing about it',
  public.my_price(pg_temp.sm(2)) -> 'dropins' = 'null'::jsonb);
select pg_temp.as_user(:'SM_ADMIN');
select public.coach_set_features('{"new_player_dropin_cap": true}');

-- On: a held spot and a waitlist place both count.
select pg_temp.as_user(:'SM_NEW');
select public.claim_spot(pg_temp.sm(2), 'field');
select pg_temp.chk('drop-in limit: the price says how many are used',
  public.my_price(pg_temp.sm(4)) -> 'dropins' = '{"used": 2, "limit": 3}');
select public.claim_spot(pg_temp.sm(3), 'field');
select pg_temp.chk('drop-in limit: the third is on a waitlist',
  (select status = 'waitlist' from public.signups where user_id = :'SM_NEW' and practice_id = pg_temp.sm(3)));
select pg_temp.fails('drop-in limit: a fourth is refused', 'select public.claim_spot(pg_temp.sm(4), ''field'')',
  'New players can book 3 drop-in practices');
select pg_temp.chk('drop-in limit: the practice card says why',
  public.my_price(pg_temp.sm(4)) ->> 'problem' like 'New players can book 3 drop-in practices%Account page.');
select pg_temp.chk('drop-in limit: Olympic Club is not a drop-in practice',
  public.my_price(pg_temp.sm(6)) ->> 'problem' is null and public.my_price(pg_temp.sm(6)) -> 'dropins' = 'null');
select public.cancel_signup_db((select id from public.signups where user_id = :'SM_NEW'
  and practice_id = pg_temp.sm(3)), :'SM_NEW');
select pg_temp.chk('drop-in limit: leaving a waitlist gives that one back',
  public.my_price(pg_temp.sm(4)) ->> 'problem' is null);
select public.claim_spot(pg_temp.sm(4), 'field');
update public.signups set hold_expires_at = now() - interval '1 minute'
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a hold that ran out no longer counts', public.dropins_used(:'SM_NEW') = 2);
update public.signups set status = 'confirmed', hold_expires_at = null, paid_via = 'stripe'
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a paid one counts', public.dropins_used(:'SM_NEW') = 3);
update public.signups set paid_via = 'free' where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: one a coach made free does not', public.dropins_used(:'SM_NEW') = 2);
update public.signups set paid_via = null, owed_since = now()
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a walk-in who still owes counts', public.dropins_used(:'SM_NEW') = 3);
update public.signups set paid_via = 'stripe', owed_since = null
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);

-- Ways past it: an invite for one practice, a credit, a membership, or an admin.
insert into public.invites (practice_id, user_id) values (pg_temp.sm(5), :'SM_NEW');
select pg_temp.chk('drop-in limit: an invite gets past it for that practice',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null and public.join_problem(:'SM_NEW', pg_temp.sm(3)) is not null);
delete from public.invites where user_id = :'SM_NEW';
insert into public.credits (user_id, kinds, granted) values (:'SM_NEW', '{practice}', 1);
select pg_temp.chk('drop-in limit: a credit is not a drop-in', public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
delete from public.credits where user_id = :'SM_NEW';
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'SM_NEW', 'membership', 'Monthly', 6000, 'pi_sm_member');
select pg_temp.chk('drop-in limit: someone who has paid for a membership is past it',
  public.dropin_exempt(:'SM_NEW') = 'member' and public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
update public.payments set user_id = :'SM_OLD' where stripe_id = 'pi_sm_member';
select pg_temp.chk('drop-in limit: staff have none, and without a membership a new player has it again',
  public.dropin_exempt(:'SM_COACH') = 'staff' and public.dropin_exempt(:'SM_NEW') is null);
select pg_temp.as_user(:'SM_NEW');
select pg_temp.fails('new players: a player cannot decide it',
  format('select public.coach_set_new_player(%L, false)', :'SM_NEW'), 'Admins only');
select pg_temp.fails('drop-in limit: ...or write the column',
  'update public.profiles set new_player = false', 'permission denied');
select pg_temp.fails('safety: a player cannot read where a member stands',
  format('select public.coach_member_standing(%L)', :'SM_NEW'), 'Admins only');
select pg_temp.as_user(:'SM_COACH');
select pg_temp.fails('new players: a coach who is not an admin cannot decide it',
  format('select public.coach_set_new_player(%L, false)', :'SM_NEW'), 'Admins only');
select pg_temp.as_user(:'SM_ADMIN');
select pg_temp.chk('safety: an admin sees where a new player stands',
  public.coach_member_standing(:'SM_NEW') -> 'dropins'
    = '{"on": true, "used": 3, "limit": 3, "exempt": null, "set": null}');
select public.coach_set_new_player(:'SM_NEW', false);
select pg_temp.chk('new players: an admin says someone is not one, and that is logged',
  public.dropin_exempt(:'SM_NEW') = 'lifted');
select pg_temp.chk('new players: ...so they can book past the limit',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null and exists (select 1 from public.activity_log
    where action = 'new_player' and actor = :'SM_ADMIN' and subject_user = :'SM_NEW'));
select public.coach_set_new_player(:'SM_OLD', true);
select pg_temp.chk('new players: an admin can also say a returning player is new',
  public.dropin_exempt(:'SM_OLD') is null);
select public.coach_set_new_player(:'SM_OLD', null);
select public.coach_set_new_player(:'SM_NEW', null);
select pg_temp.chk('new players: automatic again, as before',
  public.dropin_exempt(:'SM_NEW') is null and public.dropin_exempt(:'SM_OLD') is not null);
select pg_temp.fails('drop-in limit: an unknown player is refused',
  'select public.coach_set_new_player(gen_random_uuid(), true)', 'No such player');

-- Setup: https links and plain addresses only, and every change is logged.
select set_config('app.actor', '', true);   -- left by cancel_signup_db above
set role authenticated;
update public.settings set incident_report_url = 'https://forms.example.com/report',
  financial_aid_email = 'aid@example.com', new_player_dropins = 4 where id = 1;
reset role;
select pg_temp.chk('safety: changing the report form, aid address or limit is logged',
  (select summary like '%financial aid email%incident report form%new-player drop-in limit 3 → 4'
    from public.activity_log where actor = :'SM_ADMIN' and action = 'settings' order by id desc limit 1));
select pg_temp.chk('drop-in limit: a higher limit counts at once',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
select pg_temp.fails('safety: the report form must be an https link',
  'update public.settings set incident_report_url = ''javascript:alert(1)'' where id = 1', 'incident_report_url_check');
select pg_temp.fails('safety: the aid address must be an email address',
  'update public.settings set financial_aid_email = ''a@b.co?cc=x@y.co'' where id = 1', 'financial_aid_email_check');

-- The pledge is optional.
select public.coach_publish_agreement('team_culture_pledge', '', 'Look out for each other.', null);
select pg_temp.chk('safety: the culture pledge is published and nobody needs it to sign up',
  (select title = 'Team culture pledge' from public.current_agreements where kind = 'team_culture_pledge')
  and public.missing_agreement(:'SM_NEW') is null);

-- Reasons, and the treasurer's report by reason.
select public.coach_set_complimentary(:'SM_OLD', true, 'Fall term', 'scholarship');
select pg_temp.chk('grants: Complimentary keeps its reason',
  public.coach_member_standing(:'SM_OLD') ->> 'comp_reason' = 'scholarship');
select public.coach_set_complimentary(:'SM_OLD', true, 'Spring term');
select pg_temp.chk('grants: editing the note without a reason keeps the reason',
  public.coach_member_standing(:'SM_OLD') ->> 'comp_reason' = 'scholarship');
select pg_temp.fails('grants: an unknown reason is refused',
  format('select public.coach_set_complimentary(%L, true, null, %L)', :'SM_OLD', 'friend'), 'grant_reason_check');
select (public.coach_grant_credits(:'SM_TU', '{practice}', 1, null, '', 'coach')).id as sm_credit \gset
select public.coach_save_discount_code(null, 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}', true,
  '', 'board_50') as sm_code \gset
select public.coach_save_discount_code(:'sm_code', 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}',
  true, 'Edited');
select pg_temp.chk('grants: editing a code from an older page keeps its reason',
  (select grant_reason = 'board_50' and note = 'Edited' from public.coach_discount_codes() where id = :'sm_code'));
select public.coach_save_discount_code(:'sm_code', 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}',
  true, '', '');
select pg_temp.chk('grants: a reason can be cleared',
  (select grant_reason is null from public.discount_codes where id = :'sm_code'));
update public.discount_codes set grant_reason = 'board_50' where id = :'sm_code';
insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by, fee_cents)
  values ('Limit pool', '2001-03-06 19:00-08', '2001-03-06 21:00-08', '2001-03-01', '2001-03-06', 1500)
  returning id as sm_past \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, discount_code_id)
values (:'sm_past', :'SM_OLD', 'field', 'confirmed', 'comp', 0, null, null),
  (:'sm_past', :'SM_TU', 'field', 'confirmed', 'credit', 0, :'sm_credit', null),
  (:'sm_past', :'SM_NEW', 'field', 'confirmed', 'stripe', 750, null, :'sm_code');
insert into public.discount_uses (code_id, user_id, ref, amount_off_cents, created_at)
  values (:'sm_code', :'SM_NEW', 'sm-use', 3000, '2001-03-31 23:30-08');
select pg_temp.chk('grants: the report adds up each kind of aid by reason',
  (select jsonb_agg(to_jsonb(g)) from public.admin_grants_by_reason('2001-03-01', '2001-03-31') g) = '[
    {"reason": "scholarship", "source": "complimentary", "players": 1, "uses": 1, "value_cents": 1500},
    {"reason": "board_50", "source": "membership_discounts", "players": 1, "uses": 1, "value_cents": 3000},
    {"reason": "board_50", "source": "practice_discounts", "players": 1, "uses": 1, "value_cents": 750},
    {"reason": "coach", "source": "credits", "players": 1, "uses": 1, "value_cents": 1500}]'::jsonb);
select pg_temp.as_user(:'SM_COACH');
select pg_temp.fails('grants: only admins read the report',
  'select * from public.admin_grants_by_reason(''2001-03-01'', ''2001-03-31'')', 'Admins only');
rollback;

-- Wave 2 PR 08: legacy wrappers, immutable signup practice, and late payments behind the waitlist.
begin;
select pg_temp.chk('booking: no historical before wrappers are left in public', not exists (
  select 1 from pg_proc where pronamespace = 'public'::regnamespace and strpos(proname, '_before_') > 0));
select pg_temp.chk('booking: the practice guard is not a callable RPC', not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) as role_name
  where has_function_privilege(role_name, 'public.prevent_signup_practice_change()', 'EXECUTE')));

\set W2_LATE 92a80000-0000-0000-0000-0000000000a1
\set W2_FIRST 92a80000-0000-0000-0000-0000000000a2
\set W2_SECOND 92a80000-0000-0000-0000-0000000000a3
select pg_temp.acct(:'W2_LATE', 'Late', 'Player', date '1990-01-01');
select pg_temp.acct(:'W2_FIRST', 'First', 'Waiting', date '1990-01-01');
select pg_temp.acct(:'W2_SECOND', 'Second', 'Waiting', date '1990-01-01');
insert into public.practices (title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents)
values ('Waitlist priority', now() + interval '5 days', now() + interval '5 days 1 hour', now(), 1, 1, 1500)
returning id as w2_priority \gset
insert into public.practices (title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents)
values ('Other practice', now() + interval '6 days', now() + interval '6 days 1 hour', now(), 1, 1, 1500)
returning id as w2_other \gset

insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
values (:'w2_priority', :'W2_LATE', 'field', 'pending', 1500, now() - interval '1 minute')
returning id as w2_late \gset
insert into public.signups (practice_id, user_id, role, status, created_at) values
  (:'w2_priority', :'W2_FIRST', 'field', 'waitlist', now() - interval '2 hours'),
  (:'w2_priority', :'W2_SECOND', 'field', 'waitlist', now() - interval '1 hour');

select pg_temp.fails('booking: a signup cannot move to another practice even as the database owner',
  format('update public.signups set practice_id = %L where id = %L', :'w2_other', :'w2_late'),
  'signups.practice_id cannot be changed.', current_user);
update public.signups set practice_id = practice_id where id = :'w2_late';

select public.confirm_paid(:'w2_late', 'pi_w2_waitlist', 'cs_w2_waitlist', 1500, null) as result \gset
select pg_temp.chk('booking: the first waiting player gets the lapsed spot before the late payment',
  :'result'::jsonb @> '{"ok":false,"reason":"full"}'
  and (select status = 'cancelled' and cancel_reason = 'expired' and hold_expires_at is null
       from public.signups where id = :'w2_late')
  and (select status = 'pending' and hold_expires_at > now()
       from public.signups where practice_id = :'w2_priority' and user_id = :'W2_FIRST')
  and (select status = 'waitlist' from public.signups where practice_id = :'w2_priority' and user_id = :'W2_SECOND')
  and exists (select 1 from public.payments where stripe_id = 'pi_w2_waitlist'
              and signup_id = :'w2_late' and amount_cents = 1500));
select pg_temp.chk('booking: replaying a refused late payment changes nothing',
  public.confirm_paid(:'w2_late', 'pi_w2_waitlist', 'cs_w2_waitlist', 1500, null)
    @> '{"ok":false,"already":true,"reason":"refused"}');
select id as w2_promoted from public.signups where practice_id = :'w2_priority' and user_id = :'W2_FIRST' \gset
select public.confirm_paid(:'w2_promoted', 'pi_w2_current', 'cs_w2_current', 1500, null) as result \gset
select pg_temp.chk('booking: the waitlist does not preempt a live promoted hold',
  :'result'::jsonb @> '{"ok":true}'
  and (select status = 'confirmed' from public.signups where id = :'w2_promoted')
  and (select status = 'waitlist' from public.signups where practice_id = :'w2_priority' and user_id = :'W2_SECOND'));

insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
values (:'w2_other', :'W2_LATE', 'field', 'pending', 1500, now() - interval '1 minute')
returning id as w2_uncontested \gset
insert into public.signups (practice_id, user_id, role, status)
values (:'w2_other', :'W2_FIRST', 'goalie', 'waitlist');
select public.confirm_paid(:'w2_uncontested', 'pi_w2_uncontested', 'cs_w2_uncontested', 1500, null) as result \gset
select pg_temp.chk('booking: a late payment can reclaim a free spot when its role has no waitlist',
  :'result'::jsonb @> '{"ok":true}' and (select status = 'confirmed' and cancel_reason is null
    and stripe_payment_intent = 'pi_w2_uncontested' from public.signups where id = :'w2_uncontested'));
rollback;

-- Wave 2 PR 09: declarative signup_status_transitions guard.
begin;
select pg_temp.chk('transitions: only database owners can change the allowed edges', not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) as role_name
  where has_table_privilege(role_name, 'public.signup_status_transitions', 'INSERT,UPDATE,DELETE,TRUNCATE')
     or has_function_privilege(role_name, 'public.check_signup_status_transition()', 'EXECUTE')));
\set W2_T 92a90000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'W2_T', 'Trans', 'Guard', date '1990-01-01');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
  ('92a90000-0000-0000-0000-0000000000b1', 'PR09 Pool',
   now() + interval '2 days', now() + interval '2 days 2 hours', 2, 1, now() - interval '1 hour');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at)
values ('92a90000-0000-0000-0000-0000000000b1', :'W2_T', 'field', 'pending', now() + interval '5 minutes')
returning id as st_id \gset

select pg_temp.fails('transitions: pending cannot jump directly to waitlist',
  format('update public.signups set status = %L where id = %L', 'waitlist', :'st_id'),
  'Illegal signup status transition: pending -> waitlist', current_user);

update public.signups set status = 'cancelled', cancel_reason = 'self' where id = :'st_id';
select pg_temp.fails('transitions: self-cancelled signup cannot return to confirmed',
  format('update public.signups set status = %L where id = %L', 'confirmed', :'st_id'),
  'Only an expired signup may move from cancelled to confirmed', current_user);

update public.signups set cancel_reason = 'expired' where id = :'st_id';
update public.signups set status = 'confirmed' where id = :'st_id';
select pg_temp.chk('transitions: expired signup may return to confirmed',
  (select status = 'confirmed' from public.signups where id = :'st_id'));

-- Club records (Wave 6, PR 19): voting members, club deadlines and pinned announcements.
begin;
\set CR_ADMIN c1b00000-0000-0000-0000-000000000001
\set CR_COACH c1b00000-0000-0000-0000-000000000002
\set CR_VOTER c1b00000-0000-0000-0000-000000000003
\set CR_LAPSED c1b00000-0000-0000-0000-000000000004
\set CR_DROPIN c1b00000-0000-0000-0000-000000000005
select pg_temp.acct(:'CR_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CR_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CR_VOTER', 'Vera', 'Voter', date '1990-01-01');
select pg_temp.acct(:'CR_LAPSED', 'Lee', 'Lapsed', date '1990-01-01');
select pg_temp.acct(:'CR_DROPIN', 'Drew', 'Dropin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CR_ADMIN';
update public.profiles set role = 'coach' where id = :'CR_COACH';
select (now() at time zone 'America/Los_Angeles')::date as cr_today \gset
delete from public.memberships;
insert into public.memberships (user_id, plan_id, status, source)
  select u, (select id from public.plans where billing = 'coach' limit 1), 'active', 'coach'
  from unnest(array[:'CR_VOTER', :'CR_LAPSED']::uuid[]) u;
update public.profiles set usaw_number = '7654321', usaw_expires = :'cr_today', usaw_status = null, city = 'Oakland'
  where id = :'CR_VOTER';
update public.profiles set usaw_expires = :'cr_today'::date - 1 where id = :'CR_LAPSED';
insert into usawp.roster (member_number, membership_type) values ('7654321', 'Silver');
insert into public.agreements (kind, version, title, counts_from)
  select 'code_of_conduct', coalesce(max(version), 0) + 1, 'Club code', coalesce(max(version), 0) + 1
  from public.agreements where kind = 'code_of_conduct' returning id as cr_code \gset

select pg_temp.as_user(:'CR_COACH');
select pg_temp.fails('voting: coaches who are not admins cannot read the register',
  'select public.coach_voting_members()', 'Admins only');
select pg_temp.fails('deadlines: coaches who are not admins cannot read them', 'select public.coach_compliance()',
  'Admins only');
select pg_temp.fails('deadlines: ...or add one',
  format('select public.coach_save_compliance(null, %L, null, null, %L, null)', 'usawp_club', :'cr_today'),
  'Admins only');
select pg_temp.as_user(:'CR_ADMIN');
select pg_temp.chk('voting: nobody votes until they accept the current code of conduct',
  public.coach_voting_members() @> '{"voters": 0, "quorum": 0, "quorum_pct": 40}'
  and jsonb_array_length(public.coach_voting_members() -> 'members') = 2);
insert into public.agreement_acceptances (user_id, agreement_id)
  values (:'CR_VOTER', :'cr_code'), (:'CR_LAPSED', :'cr_code');
select public.coach_voting_members() as cr \gset
select pg_temp.chk('voting: current dues, valid USA Water Polo and the code make a voter; drop-ins are out',
  :'cr'::jsonb @> '{"voters": 1, "quorum": 1}'
  and :'cr'::jsonb -> 'members' -> 1 @> '{"name": "Vera Voter", "can_vote": true, "missing": [], "city": "Oakland",
    "usawp_type": "Silver"}'
  and :'cr'::jsonb -> 'members' -> 0 @> '{"name": "Lee Lapsed", "can_vote": false, "missing": ["usa_water_polo"]}');
update public.profiles set usaw_expires = :'cr_today'::date + 90, usaw_status = 'Unpaid' where id = :'CR_LAPSED';
select pg_temp.chk('voting: a USA Water Polo membership that needs action does not count',
  public.coach_voting_members() @> '{"voters": 1}');
update public.profiles set usaw_status = 'Active' where id = :'CR_LAPSED';
select pg_temp.chk('voting: the quorum is 40%, rounded up',
  public.coach_voting_members() @> '{"voters": 2, "quorum": 1}');
update public.memberships set status = 'canceled' where user_id = :'CR_LAPSED';
select pg_temp.chk('voting: someone whose dues ended leaves the register',
  jsonb_array_length(public.coach_voting_members() -> 'members') = 1);

select public.coach_save_compliance(null, 'pool_safety_meeting', null, '', :'cr_today'::date - 74, 'Room 2') as cr_meet
  \gset
select pg_temp.chk('deadlines: a safety meeting is due again after 90 days, with no warning on day 74',
  public.coach_compliance() -> 0 @> jsonb_build_object('due_on', :'cr_today'::date + 16, 'status', 'ok')
  and not public.coach_problems() @> '[{"kind": "compliance"}]');
select public.coach_save_compliance(:'cr_meet', 'pool_safety_meeting', null, '', :'cr_today'::date - 75, 'Room 2');
select pg_temp.chk('deadlines: the warning starts on day 75, in Problems too',
  public.coach_compliance() @> '[{"status": "soon", "note": "Room 2"}]'
  and jsonb_array_length(public.coach_compliance()) = 1
  and public.coach_problems() @> '[{"kind": "compliance", "level": "warn"}]');
select public.coach_save_compliance(null, 'cpr', :'CR_COACH', null, :'cr_today'::date - 1, null) as cr_cpr \gset
select pg_temp.chk('deadlines: an expired certification needs review and names the person',
  exists (select 1 from jsonb_array_elements(public.coach_problems()) p where p ->> 'level' = 'bad'
    and p ->> 'message' like 'CPR certification for Cody Coach expired %'));
select public.coach_save_compliance(null, 'coach_level_1', :'CR_COACH', null, null, null);
select pg_temp.chk('deadlines: Level 1 can have no expiration date',
  public.coach_compliance() @> '[{"kind": "coach_level_1", "due_on": null, "status": "ok"}]');
select pg_temp.fails('deadlines: one record for each certification and person',
  format('select public.coach_save_compliance(null, %L, %L, null, %L, null)', 'cpr', :'CR_COACH', :'cr_today'),
  'already has this certification');
select pg_temp.fails('deadlines: a certification needs a person',
  format('select public.coach_save_compliance(null, %L, null, null, %L, null)', 'cpr', :'cr_today'),
  'whose certification');
select pg_temp.fails('deadlines: a date is required',
  'select public.coach_save_compliance(null, ''insurance'', null, null, null, null)', 'expiration date');
select pg_temp.fails('deadlines: a meeting cannot be in the future', format(
  'select public.coach_save_compliance(null, %L, null, null, %L, null)', 'pool_safety_meeting', :'cr_today'::date + 1),
  'in the future');
select pg_temp.fails('deadlines: a custom record needs a name',
  format('select public.coach_save_compliance(null, %L, null, null, %L, null)', 'other', :'cr_today'), 'Enter a name');
select pg_temp.fails('deadlines: the table is closed to browsers', 'select 1 from public.club_compliance',
  'permission denied');
select pg_temp.as_user(:'CR_COACH');
select pg_temp.chk('deadlines: a person''s download of their data has their certifications',
  jsonb_array_length(public.my_data() -> 'club_records') = 2);
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_features('{"compliance_tracker": false, "voting_standing": false}');
select pg_temp.chk('deadlines off: no warnings, and the records are kept',
  not public.coach_problems() @> '[{"kind": "compliance"}]' and jsonb_array_length(public.coach_compliance()) = 3);
select pg_temp.fails('deadlines off: no changes', format('select public.coach_remove_compliance(%L)', :'cr_cpr'),
  'Club deadlines is off');
select pg_temp.fails('deadlines off: no new records',
  format('select public.coach_save_compliance(null, %L, null, null, %L, null)', 'insurance', :'cr_today'),
  'Club deadlines is off');
select pg_temp.fails('voting off: no register', 'select public.coach_voting_members()', 'Voting members is off');
select public.coach_set_features('{"compliance_tracker": true, "voting_standing": true}');
select public.coach_remove_compliance(:'cr_meet');
select pg_temp.chk('deadlines: a removed record is gone, and logged',
  jsonb_array_length(public.coach_compliance()) = 2 and exists (select 1 from public.activity_log
    where action = 'compliance' and summary = 'Removed Pool safety meeting from Club records'));
update public.profiles set role = 'player' where id = :'CR_COACH';
select public.close_account(:'CR_COACH');
select pg_temp.chk('deadlines: closing an account removes the person''s certifications',
  jsonb_array_length(public.coach_compliance()) = 0);

select pg_temp.fails('pinned news: refused while the feature is off', format(
  'select public.coach_post_team_news(%L, %L, %L, p_pinned => true)', 'AGM', 'Vote', :'cr_today'),
  'Pinned announcements are off');
select public.coach_set_features('{"club_notices": true}');
select public.coach_post_team_news('AGM', 'Vote', :'cr_today', p_pinned => true);
select public.coach_post_team_news('Later', 'Soon', :'cr_today'::date + 9, p_starts_on => :'cr_today'::date + 1);
select pg_temp.fails('news: it cannot start after it ends', format(
  'select public.coach_post_team_news(%L, %L, %L, p_starts_on => %L)', 'A', 'B', :'cr_today', :'cr_today'::date + 1),
  'on or before the last day');
select pg_temp.chk('news: staff see announcements that have not started',
  jsonb_array_length(public.team_news_feed()) = 2 and public.team_news_feed() -> 0 @> '{"pinned": true}');
select pg_temp.as_user(:'CR_VOTER');
select pg_temp.chk('news: players see them from their first day',
  jsonb_array_length(public.team_news_feed()) = 1 and public.team_news_feed() @> '[{"title": "AGM", "pinned": true}]');
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_features('{"club_notices": false}');
select pg_temp.chk('news: with the feature off a pinned announcement is an ordinary one',
  public.team_news_feed() @> '[{"title": "AGM", "pinned": false}]');
rollback;

-- Video clip URL rules also cover legacy rows and retain a staff removal path.
begin;
\set VIDEO_STAFF 37af0000-0000-0000-0000-000000000001
\set VIDEO_PLAYER 37af0000-0000-0000-0000-000000000002
select pg_temp.acct(:'VIDEO_STAFF', 'Video', 'Coach', date '1990-01-01');
select pg_temp.acct(:'VIDEO_PLAYER', 'Video', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'VIDEO_STAFF';
select pg_temp.as_user(:'VIDEO_STAFF');
select pg_temp.fails('video clips: reject raw spaces',
  $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Space', 'https://example.com/one two')$$,
  'valid https');
select pg_temp.fails('video clips: reject embedded controls',
  $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Control', E'https://example.com/a\nb')$$,
  'valid https');
select pg_temp.fails('video clips: reject Unicode whitespace',
  $$select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Space', U&'https://example.com/a\00A0b')$$,
  'valid https');
select pg_temp.chk('video clips: retain an encoded URL with query and fragment',
  public.coach_save_video_clip(
    'skill', 'rec-eggbeater', 'Eggbeater', 'https://example.com/clip%20one?v=5#start') is not null);
select public.coach_save_video_clip('skill', 'rec-eggbeater', 'Pasted', ' https://example.com/pasted ') is not null;
select pg_temp.chk('video clips: spaces around a pasted link are dropped',
  public.my_video_clips() @> '[{"title":"Pasted","url":"https://example.com/pasted"}]');
select pg_temp.fails('video clips: the table also enforces the URL rule',
  $$insert into public.video_clips (target_kind, target_id, title, url)
    values ('skill', 'rec-eggbeater', 'Bad', 'https://example.com/a b')$$,
  'video_clips_url_format_check', 'postgres');

-- Simulate a malformed row kept by the migration on an existing installation.
alter table public.video_clips drop constraint video_clips_url_format_check;
insert into public.video_clips (target_kind, target_id, title, url)
  values ('skill', 'rec-eggbeater', 'Old invalid link', 'https://example.com/a b');
select pg_temp.chk('video clips: staff can remove an old invalid clip without opening its URL',
  public.my_video_clips() @> '[{"title":"Old invalid link","url":null}]');
select pg_temp.as_user(:'VIDEO_PLAYER');
select pg_temp.chk('video clips: old invalid clips are hidden from players',
  not (public.my_video_clips() @> '[{"title":"Old invalid link"}]'));
rollback;

-- Positions for balanced teams: any coach sets them, the roster shows them, and cohorts stay with admins.
begin;
insert into public.player_cohorts (user_id, cohort) values (:'L_PP', 'B')
  on conflict (user_id) do update set cohort = 'B';
select pg_temp.as_user(:'L_PP');
select pg_temp.fails('positions: a player can''t set them',
  format('select public.coach_set_positions(%L, true, false, false)', :'L_PP'), 'Coaches only');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_set_positions(:'L_PP', true, false, true);
select pg_temp.chk('positions: a coach''s marks show on the roster, and the cohort stays',
  (select plays_set and not plays_hole_d and lefty and cohort = 'B'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select public.coach_set_positions(:'L_PP', false, true, null);
select pg_temp.chk('positions: saving again replaces them',
  (select not plays_set and plays_hole_d and not lefty and cohort = 'B'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.fails('positions: only for a real player',
  format('select public.coach_set_positions(%L, true, false, false)', gen_random_uuid()), 'Player not found');
rollback;

-- Practice leads and attendance follow-up (Wave 6, PR 20).
begin;
\set PL_ADMIN c2000000-0000-0000-0000-000000000001
\set PL_COACH c2000000-0000-0000-0000-000000000002
\set PL_REG c2000000-0000-0000-0000-000000000003
\set PL_NEW c2000000-0000-0000-0000-000000000004
\set PL_BACK c2000000-0000-0000-0000-000000000005
\set PL_REST c2000000-0000-0000-0000-000000000006
\set PL_P c2000000-0000-0000-0000-0000000000a1
\set PL_EV c2000000-0000-0000-0000-0000000000a2
create function pg_temp.pl_went(p_user uuid, p_days int) returns void language sql as $$
  with p as (
    insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, fee_cents, opens_at, cancel_by)
      select 'Radar ' || p_user, d, d + interval '2 hours', 28, 4, 0, d - interval '9 days', d
      from (select now() - make_interval(days => p_days) as d) x returning id
  )
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    select id, p_user, 'field', 'confirmed', 'free' from p
$$;
select pg_temp.acct(:'PL_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'PL_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'PL_REG', 'Remy', 'Regular', date '1990-01-01');
select pg_temp.acct(:'PL_NEW', 'Nico', 'Newcomer', date '1990-01-01');
select pg_temp.acct(:'PL_BACK', 'Bo', 'Booked', date '1990-01-01');
select pg_temp.acct(:'PL_REST', 'Ren', 'Resting', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'PL_ADMIN';
update public.profiles set role = 'coach' where id = :'PL_COACH';
insert into public.venues (name, deck_notes) values ('Lead Pool', 'Meet in the lobby at 6:45.');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents, opens_at, cancel_by)
  values (:'PL_P', 'lead pool ', now() + interval '1 day', now() + interval '26 hours', 28, 4, 0, now(), now());
insert into public.practices (id, kind, name, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents, opens_at,
  cancel_by) values (:'PL_EV', 'event', 'Cup', 'Elsewhere', now() + interval '1 day', now() + interval '26 hours', 28,
  4, 0, now(), now());

select pg_temp.fails('leads: a player cannot lead a practice',
  format('update public.practices set lead_user_id = %L where id = %L', :'PL_REG', :'PL_P'), 'Pick a coach or an admin',
  'postgres');
update public.practices set lead_user_id = :'PL_COACH' where id in (:'PL_P', :'PL_EV');
select pg_temp.as_user(:'PL_COACH');
select pg_temp.fails('focus: coaches cannot set it',
  'select public.coach_set_monthly_focus(current_date, ''Passing'')',
  'Admins only');
select pg_temp.as_user(:'PL_ADMIN');
select public.coach_set_monthly_focus(
  ((now() + interval '1 day') at time zone 'America/Los_Angeles')::date, ' Passing ');
select pg_temp.fails('focus: it stays short', format('select public.coach_set_monthly_focus(current_date, %L)',
  repeat('x', 201)), '200 characters');
select pg_temp.as_user(:'PL_REG');
select pg_temp.chk('cards: players see the lead, the pool notes and the focus',
  (select (lead_name, deck_notes, focus) = ('Cody C.', 'Meet in the lobby at 6:45.', 'Passing')
   from public.practice_card_summaries(array[:'PL_P']::uuid[])));
select pg_temp.chk('cards: an event has no monthly focus, and another pool''s notes stay off it',
  (select lead_name = 'Cody C.' and deck_notes is null and focus is null
   from public.practice_card_summaries(array[:'PL_EV']::uuid[])));
select pg_temp.fails('focus: players cannot write the table',
  'insert into public.monthly_focus values (date ''2030-01-01'', ''x'')', 'permission denied');
select pg_temp.fails('referees: players cannot read the table', 'select * from public.referees', 'permission denied');
reset role;

-- Remy came twice a week and stopped 40 days ago; Bo did the same but is booked again; Ren said they're on a break.
select pg_temp.pl_went(u, 40 + 3 * n) from unnest(array[:'PL_REG', :'PL_BACK', :'PL_REST']::uuid[]) u,
  generate_series(0, 8) n;
select pg_temp.pl_went(:'PL_NEW', 12);
update public.profiles set member_status = 'break' where id = :'PL_REST';
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'PL_P', :'PL_BACK', 'field', 'confirmed', 'free');
select pg_temp.as_user(:'PL_REG');
select pg_temp.fails('radar: players cannot see it', 'select * from public.coach_checkin_radar()',
  'Coaches and admins');
select pg_temp.as_user(:'PL_COACH');
select pg_temp.chk('radar: lists the regular who stopped and the newcomer who came once, and nobody else',
  (select array_agg(name || ':' || reason || ':' || times order by reason) from public.coach_checkin_radar()
   where user_id::text like 'c2000000-%') = array['Nico Newcomer:newcomer:1', 'Remy Regular:regular:9']);
reset role;
select pg_temp.pl_went(:'PL_NEW', 2);
select pg_temp.pl_went(:'PL_REG', 20);
select pg_temp.as_user(:'PL_COACH');
select pg_temp.chk('radar: coming back takes them off the list',
  not exists (select 1 from public.coach_checkin_radar() where user_id in (:'PL_NEW', :'PL_REG')));

select pg_temp.fails('referees: refused while the feature is off',
  format('select public.staff_set_referee(%L, %L)', :'PL_BACK', 'mentor'), 'Referee levels are off');
select pg_temp.as_user(:'PL_ADMIN');
select public.coach_set_features('{"referee_program": true, "attrition_radar": false}');
select pg_temp.fails('radar: refused while the feature is off', 'select * from public.coach_checkin_radar()',
  'Check-in radar is off');
select pg_temp.as_user(:'PL_BACK');
select pg_temp.fails('referees: players cannot set levels',
  format('select public.staff_set_referee(%L, %L)', :'PL_BACK', 'mentor'), 'Coaches and admins only');
select pg_temp.as_user(:'PL_COACH');
select public.staff_set_referee(:'PL_BACK', 'trainee');
select public.staff_set_referee(:'PL_BACK', 'mentor');
select public.staff_set_referee(:'PL_NEW', 'trainee');
select pg_temp.fails('referees: only the two levels',
  format('select public.staff_set_referee(%L, %L)', :'PL_BACK', 'boss'),
  'Pick a referee level');
select pg_temp.chk('referees: a practice lists the ones with a spot',
  (select array_agg(user_id || level) from public.staff_referees(:'PL_P')) = array[:'PL_BACK' || 'mentor']);
select pg_temp.as_user(:'PL_BACK');
select pg_temp.chk('referees: the level is in the player''s own data',
  public.my_data() -> 'club_records' @> '[{"record": "Referee level", "note": "Mentor"}]');
reset role;
update public.profiles set role = 'player' where id = :'PL_COACH';
select public.close_account(:'PL_COACH');
select public.close_account(:'PL_NEW');
select pg_temp.chk('leads and referees: closing an account clears both',
  not exists (select 1 from public.practices where lead_user_id = :'PL_COACH')
  and not exists (select 1 from public.referees where user_id = :'PL_NEW'));
rollback;

-- The rest of the plan (20261229140000): sets, skills in focus and a note.
begin;
\set PL_NEW 91a70000-0000-0000-0000-0000000000a1
\set PL_WAS 91a70000-0000-0000-0000-0000000000a2
\set PL_COACH 91a70000-0000-0000-0000-0000000000a4
\set PL_SOON 91a70000-0000-0000-0000-0000000000b1
\set PL_OLD 91a70000-0000-0000-0000-0000000000b2
select pg_temp.acct(:'PL_NEW', 'Nia', 'New', date '1990-01-01');
select pg_temp.acct(:'PL_WAS', 'Wes', 'Was', date '1990-01-01');
select pg_temp.acct(:'PL_COACH', 'Cam', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PL_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, name) values
  (:'PL_SOON', 'MLK Pool', now() + interval '1 day', now() + interval '26 hours', 0, 'practice', ''),
  (:'PL_OLD', 'MLK Pool', now() - interval '3 days', now() - interval '70 hours', 0, 'practice', '');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'PL_OLD', :'PL_WAS', 'field', 'confirmed', 'free'), (:'PL_SOON', :'PL_NEW', 'field', 'confirmed', 'free');
\set PL_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}'

select pg_temp.as_user(:'PL_COACH');
select public.coach_save_play(' Test wheel ', 'steps', :'PL_BODY') as wheel \gset
select public.coach_save_play('Test press', 'ball', :'PL_BODY') as press \gset
select public.coach_save_plan(:'PL_SOON', jsonb_build_object('plays', jsonb_build_array(:'press'),
  'sets', '["rec-warm-up", "drill-3s", "rec-warm-up"]'::jsonb, 'skills', '["rec-passing", "rec-eggbeater"]'::jsonb,
  'note', ' Bring both caps. '));
select pg_temp.chk('plan: sets once each, focus skills and the note come back, in the order chosen',
  public.my_plays() #> array['plans', :'PL_SOON'] = jsonb_build_array(:'press')
  and public.my_plays() #> array['sessions', :'PL_SOON', 'sets'] = '["rec-warm-up", "drill-3s"]'
  and public.my_plays() #>> array['sessions', :'PL_SOON', 'note'] = 'Bring both caps.'
  and public.my_plays() #>> array['sessions', :'PL_SOON', 'skills', '0', 'id'] = 'rec-passing'
  and public.my_plays() #>> array['sessions', :'PL_SOON', 'skills', '1', 'title'] = 'Steady eggbeater & hip pivots'
  and public.my_plays() #> array['sessions', :'PL_SOON', 'check'] = 'false');
select pg_temp.chk('plan: the activity log says what is in it',
  (select summary from public.activity_log where actor = :'PL_COACH' order by id desc limit 1)
  = 'Set the plan: Test press, 2 sets and drills, focus on Basic dry & wet passing, Steady eggbeater & hip pivots, '
    'a note');
select public.coach_set_plan(:'PL_SOON', '{}');
select pg_temp.chk('plan: a page from before this change clears the plays and leaves the rest',
  public.my_plays() -> 'plans' = '{}'
  and jsonb_array_length(public.my_plays() #> array['sessions', :'PL_SOON', 'sets']) = 2);
select pg_temp.fails('plan: a skill has to exist',
  format('select public.coach_save_plan(%L, ''{"skills": ["nope"]}'')', :'PL_SOON'), 'Skill not found');
select pg_temp.fails('plan: up to 3 skills', format('select public.coach_save_plan(%L, %L)', :'PL_SOON',
  '{"skills": ["rec-passing", "rec-eggbeater", "rec-shooting", "rec-defense"]}'), 'up to 3 skills');
select pg_temp.fails('plan: set ids are plain names',
  format('select public.coach_save_plan(%L, ''{"sets": ["<b>"]}'')', :'PL_SOON'), 'Couldn''t read that plan');
select pg_temp.fails('plan: ...and an unknown part is refused',
  format('select public.coach_save_plan(%L, ''{"lead": "me"}'')', :'PL_SOON'), 'Couldn''t read that plan');
select pg_temp.fails('plan: a long note is refused', format('select public.coach_save_plan(%L, %L)', :'PL_SOON',
  jsonb_build_object('note', repeat('x', 501))), '500 characters');

select pg_temp.as_user(:'PL_NEW');
select pg_temp.chk('plan: someone booked for their first practice sees the sets and focus, and no plays',
  not (public.my_plays() ->> 'allowed')::boolean and public.my_plays() -> 'plans' = '{}'
  and jsonb_array_length(public.my_plays() #> array['sessions', :'PL_SOON', 'skills']) = 2);
select pg_temp.fails('plan: a player can''t change it',
  format('select public.coach_save_plan(%L, ''{"note": "x"}'')', :'PL_SOON'), 'Coaches only');
select pg_temp.fails('plan: ...or read the table', 'select * from public.practice_plans', 'permission denied');
select public.set_my_skill_status('rec-passing', 'working');
update public.practices set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour'
  where id = :'PL_SOON';
update public.player_skill_status set updated_at = now() - interval '1 day' where user_id = :'PL_NEW';
select pg_temp.chk('plan: afterwards, a player who was there is asked about the focus skills',
  (public.my_plays() #>> array['sessions', :'PL_SOON', 'check'])::boolean
  and public.my_plays() #>> array['sessions', :'PL_SOON', 'skills', '0', 'status'] = 'working');
select public.set_my_skill_status('rec-passing', 'comfortable');
select pg_temp.chk('plan: ...until they have rated each one',
  (public.my_plays() #>> array['sessions', :'PL_SOON', 'check'])::boolean);
select public.set_my_skill_status('rec-eggbeater', 'working');
select pg_temp.chk('plan: ...and then not again',
  not (public.my_plays() #>> array['sessions', :'PL_SOON', 'check'])::boolean);
select pg_temp.as_user(:'PL_WAS');
select pg_temp.chk('plan: nobody else is asked',
  not (public.my_plays() #>> array['sessions', :'PL_SOON', 'check'])::boolean);

select set_config('tsunami.feature_switch', 'on', true);
update public.settings set features = features || '{"practice_plans": false}' where id = 1;
select set_config('tsunami.feature_switch', '', true);
select pg_temp.as_user(:'PL_COACH');
select pg_temp.chk('plan: switched off, no practice shows a plan, and the plays stay',
  public.my_plays() -> 'sessions' = '{}' and public.my_plays() -> 'plans' = '{}'
  and jsonb_array_length(public.my_plays() -> 'plays') = 2);
select pg_temp.fails('plan: ...and nobody can change one',
  format('select public.coach_set_plan(%L, ''{}'')', :'PL_SOON'), 'Practice plans are off');
rollback;

-- Club events, volunteer shifts and money outside Stripe (Wave 6, PR 21).
begin;
\set CE_ADMIN c2100000-0000-0000-0000-000000000001
\set CE_COACH c2100000-0000-0000-0000-000000000002
\set CE_A c2100000-0000-0000-0000-000000000003
\set CE_B c2100000-0000-0000-0000-000000000004
select pg_temp.acct(:'CE_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CE_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CE_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'CE_B', 'Blair', 'Baker', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CE_ADMIN';
update public.profiles set role = 'coach' where id = :'CE_COACH';
create function pg_temp.ce_save(p_id uuid, p_shifts jsonb, p_title text default 'Pride Picnic', p_guests boolean
  default true, p_link text default 'https://www.zeffy.com/x') returns uuid language sql as $$
  select public.coach_save_club_event(p_id, 'social', p_title, 'Dolores Park', now() + interval '3 days',
    now() + interval '3 days 4 hours', 'Bring a dish.', p_link, p_guests, p_shifts)
$$;
grant execute on function pg_temp.ce_save(uuid, jsonb, text, boolean, text) to authenticated;
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: refused while the feature is off', 'select pg_temp.ce_save(null, null)',
  'Club events are off');
select pg_temp.as_user(:'CE_ADMIN');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: players cannot add one', 'select pg_temp.ce_save(null, null)', 'Coaches and admins only');
select pg_temp.fails('events: players cannot read the tables', 'select * from public.event_rsvps', 'permission denied');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: links have to be https', 'select pg_temp.ce_save(null, null, p_link => ''http://x.com'')',
  'valid https');
select pg_temp.fails('events: a shift needs places', 'select pg_temp.ce_save(null, ''[{"title": "Setup"}]'')',
  'between 1 and 100 places');
select pg_temp.ce_save(null, '[{"title": "Setup", "slots": 1}, {"title": "Cleanup", "slots": "3"}]') as ce \gset
select public.club_events_feed() -> 0 -> 'shifts' as ce_shifts \gset
select :'ce_shifts'::jsonb -> 0 ->> 'id' as ce_setup \gset
select pg_temp.as_user(:'CE_A');
select public.answer_club_event(:'ce', true, 1);
select pg_temp.fails('events: one guest at most', format('select public.answer_club_event(%L, true, 2)', :'ce'),
  'one guest');
select pg_temp.as_user(:'CE_B');
select public.take_event_shift(:'ce_setup', true);
select pg_temp.chk('events: players see the count with guests, short names and open places, but not who has a shift',
  (public.club_events_feed() -> 0) @> '{"count": 3, "going": ["Alex A. +1", "Blair B."], "my_guests": 0}'
  and (public.club_events_feed() #> '{0,shifts,0}') @> '{"taken": 1, "mine": true, "people": null}');
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: a full shift is refused', format('select public.take_event_shift(%L, true)', :'ce_setup'),
  'That shift is full');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: a taken shift cannot be removed', format('select pg_temp.ce_save(%L, ''[]'')', :'ce'),
  'can''t be removed');
select pg_temp.ce_save(:'ce', jsonb_build_array((:'ce_shifts'::jsonb -> 0) || '{"slots": 2}'), 'Picnic', false);
select pg_temp.chk('events: an edit keeps the taken shift, and drops the free one and guests who aren''t allowed',
  (public.club_events_feed() -> 0) @> '{"title": "Picnic", "count": 2}'
  and jsonb_array_length(public.club_events_feed() #> '{0,shifts}') = 1);
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: no guests at a members-only event',
  format('select public.answer_club_event(%L, true, 1)', :'ce'), 'members only');
select pg_temp.as_user(:'CE_B');
select public.answer_club_event(:'ce', false);
select pg_temp.chk('events: not going gives the shift back too',
  (public.club_events_feed() -> 0) @> '{"count": 1, "my_guests": null}'
  and (public.club_events_feed() #> '{0,shifts,0}') @> '{"taken": 0, "mine": false}');
select public.take_event_shift(:'ce_setup', true);

select pg_temp.as_user(:'CE_ADMIN');
select public.coach_set_features('{"volunteer_ledger": true, "off_stripe_ledger": true}');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('volunteers: a shift counts once the event has started',
  format('select public.coach_log_volunteer(%L, null, null, %L)', :'CE_B', :'ce_setup'), 'once the event has started');
reset role;
update public.club_events set starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour';
select pg_temp.as_user(:'CE_COACH');
select public.coach_log_volunteer(:'CE_B', null, null, :'ce_setup');
select public.coach_log_volunteer(:'CE_B', null, null, :'ce_setup');
select public.coach_log_volunteer(:'CE_B', (now() at time zone 'America/Los_Angeles')::date, 'Lookout booth');
select pg_temp.fails('volunteers: coaches cannot read the club''s record',
  'select public.coach_volunteer_record(current_date, current_date)', 'Admins only');
select pg_temp.fails('events: over is over', format('select public.take_event_shift(%L, true)', :'ce_setup'),
  'That event is over');
select pg_temp.as_user(:'CE_B');
select public.set_my_abc_certificate(date '2028-01-31');
select pg_temp.chk('volunteers: a member sees their shifts and certificate',
  (public.my_volunteering() ->> 'this_quarter')::int between 1 and 2
  and public.my_volunteering() @> '{"shifts": [{"what": "Picnic: Setup"}, {"what": "Lookout booth"}],
    "abc_cert_expires": "2028-01-31"}');
select pg_temp.chk('volunteers: the shifts, event and certificate are in their own data',
  (select count(*) from jsonb_array_elements(public.my_data() -> 'club_records') r
   where r ->> 'record' in ('Volunteer shift', 'Club event', 'ABC certificate')) = 4);
select pg_temp.fails('outside money: players cannot see it', 'select * from public.coach_off_stripe(current_date,
  current_date)', 'Admins only');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('outside money: coaches cannot see it', 'select * from public.coach_off_stripe(current_date,
  current_date)', 'Admins only');
select pg_temp.as_user(:'CE_ADMIN');
select pg_temp.chk('volunteers: the record lists each finished shift once, and certificates',
  jsonb_array_length(public.coach_volunteer_record(current_date - 2, current_date + 2) -> 'shifts') = 2
  and public.coach_volunteer_record(current_date - 2, current_date + 2) @>
    '{"certificates": [{"name": "Blair Baker", "expires_on": "2028-01-31"}]}');
select public.coach_add_off_stripe((now() at time zone 'America/Los_Angeles')::date, 'zeffy', 'fundraising', 12050,
  'Raffle') as ce_off \gset
select pg_temp.fails('outside money: an amount above zero', 'select public.coach_add_off_stripe(current_date - 1,
  ''cash'', ''expense'', 0)', 'Enter an amount');
select pg_temp.chk('outside money: an entry shows in its period and is logged',
  (select amount_cents = 12050 from public.coach_off_stripe(current_date - 2, current_date + 2))
  and exists (select 1 from public.activity_log where action = 'off_stripe'
              and summary = 'Recorded $120.50 outside Stripe (zeffy, fundraising)'));
select public.coach_remove_off_stripe(:'ce_off');
select pg_temp.chk('outside money: an entry can be removed',
  not exists (select 1 from public.coach_off_stripe(current_date - 2, current_date + 2)));
reset role;
update public.club_events set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CE_A', 'https://push.example/ce', 'k', 'a');
select pg_temp.as_user(:'CE_COACH');
select public.coach_cancel_club_event(:'ce');
select public.coach_cancel_club_event(:'ce');
reset role;
select pg_temp.chk('events: cancelling tells people who are going, once',
  (select count(*) from public.push_outbox where user_id = :'CE_A' and title = 'Cancelled: Picnic') = 1);
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: a cancelled event takes no answers',
  format('select public.answer_club_event(%L, true)', :'ce'), 'That event is cancelled');
reset role;
select public.close_account(:'CE_B');
select pg_temp.chk('events and volunteers: closing an account removes its records',
  not exists (select 1 from public.event_rsvps where user_id = :'CE_B')
  and not exists (select 1 from public.volunteer_shifts where user_id = :'CE_B')
  and (select abc_cert_expires is null from public.profiles where id = :'CE_B'));
rollback;

-- Pausing your own membership, coming back, introductions and tournament extras (Wave 6, PR 22).
begin;
\set LC_ADMIN c2200000-0000-0000-0000-000000000001
\set LC_A c2200000-0000-0000-0000-000000000002
\set LC_B c2200000-0000-0000-0000-000000000003
\set LC_PLAN c2200000-0000-0000-0000-0000000000f1
\set LC_P c2200000-0000-0000-0000-0000000000f2
\set LC_OLD c2200000-0000-0000-0000-0000000000f3
\set LC_T c2200000-0000-0000-0000-0000000000f4
select pg_temp.acct(:'LC_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'LC_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'LC_B', 'Blair', 'Baker', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'LC_ADMIN';
select (now() at time zone 'America/Los_Angeles')::date as lc_today \gset
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values (:'LC_PLAN', 'Pause plan', 6000, 'month', 1, 8);
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
  values (:'LC_A', :'LC_PLAN', 'sub_lc', 'active', now() + interval '20 days', 'stripe');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'LC_P', 'Lifecycle', ((:'lc_today'::date + 5) + time '19:07') at time zone 'America/Los_Angeles',
    ((:'lc_today'::date + 5) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 day',
    now() + interval '4 days', 1500),
  (:'LC_OLD', 'Long ago', now() - interval '120 days', now() - interval '119 days 22 hours',
    now() - interval '130 days', now() - interval '121 days', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via, created_at)
  values (:'LC_P', :'LC_A', 'field', 'confirmed', 'membership', now()),
    (:'LC_OLD', :'LC_B', 'field', 'confirmed', 'free', now() - interval '125 days');
create function pg_temp.lc_pause(p_from int, p_days int) returns jsonb language sql as $$
  select public.pause_my_membership(d + p_from, d + p_from + p_days - 1)
  from (select (now() at time zone 'America/Los_Angeles')::date as d) x
$$;
grant execute on function pg_temp.lc_pause(int, int) to authenticated;
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: refused while switched off', 'select pg_temp.lc_pause(3, 14)', 'pauses are off');
select pg_temp.fails('own pause: players cannot change the limits', 'select public.coach_set_pause_limits(1, 5, 1)',
  'Admins only');
select pg_temp.chk('coming back and introductions: nothing to show while switched off',
  public.my_welcome_back() is null and public.my_intro() is null and public.tournament_extras_feed() is null);
select pg_temp.as_user(:'LC_ADMIN');
select public.coach_set_features('{"self_service_pause": true, "alumni_mode": true, "waitlist_intake": true,
  "tournaments_igla": true}');
select pg_temp.fails('own pause: the limits must make sense', 'select public.coach_set_pause_limits(20, 10, 2)',
  'shortest pause first');
select public.coach_set_pause_limits(10, 40, 1);
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: too short', 'select pg_temp.lc_pause(3, 9)', '10 to 40 days');
select pg_temp.fails('own pause: too long', 'select pg_temp.lc_pause(3, 41)', '10 to 40 days');
select pg_temp.fails('own pause: not over a spot they hold', 'select pg_temp.lc_pause(3, 14)', 'signed up on');
select pg_temp.fails('own pause: before the next renewal', 'select pg_temp.lc_pause(25, 14)',
  'before your next renewal');
select pg_temp.lc_pause(6, 14) as lc_pause \gset
reset role;
select pg_temp.chk('own pause: Stripe is told to move the renewal by the same days, and it is logged',
  public.pause_stripe_target(:'LC_A') = '{"subscription": "sub_lc", "days": 14}'
  and exists (select 1 from public.activity_log where action = 'membership_pause' and actor = :'LC_A'));
select pg_temp.as_user(:'LC_A');
select pg_temp.chk('own pause: the form knows none are left, and lists the one coming up',
  public.my_pause_options() @> '{"left": 0, "min_days": 10, "can_pause": true}'
  and jsonb_array_length(public.my_pause_options() -> 'upcoming') = 1);
select pg_temp.fails('own pause: no more than the yearly limit', 'select pg_temp.lc_pause(8, 10)', 'used your 1 pause');
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('own pause: nobody else can remove it',
  format('select public.remove_my_pause(%L)', :'lc_pause'::jsonb ->> 'id'), 'Pause not found');
select pg_temp.fails('own pause: needs a membership', 'select pg_temp.lc_pause(3, 14)', 'You have no membership');
select pg_temp.as_user(:'LC_A');
select public.remove_my_pause((:'lc_pause'::jsonb ->> 'id')::uuid);
reset role;
select pg_temp.chk('own pause: removing it before it starts moves the renewal back',
  (public.pause_stripe_target(:'LC_A') ->> 'days')::int = 0);
select pg_temp.as_user(:'LC_A');
select pg_temp.chk('own pause: ...and gives the pause back', (public.my_pause_options() ->> 'left')::int = 1);
select pg_temp.lc_pause(6, 14) as lc_pause \gset
reset role;
update public.membership_pauses set starts_on = :'lc_today'::date where id = (:'lc_pause'::jsonb ->> 'id')::uuid;
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: once started, an admin ends it',
  format('select public.remove_my_pause(%L)', :'lc_pause'::jsonb ->> 'id'), 'has started');
reset role;
update public.memberships set cancel_at_period_end = true where user_id = :'LC_A';
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: not once the membership is set to end', 'select pg_temp.lc_pause(16, 14)',
  'already set to end');
select pg_temp.chk('coming back: nobody with a recent or upcoming practice sees the list',
  public.my_welcome_back() is null);

select pg_temp.as_user(:'LC_B');
select pg_temp.chk('coming back: one list after 90 days away',
  public.my_welcome_back() @> '{"status": "active", "steps": {"membership": false}}');
select public.save_my_intro('swimmer', true, '  Hi! ');
select pg_temp.chk('introductions: someone who has played isn''t asked, and sees what they sent',
  public.my_intro() @> '{"show": false, "intro": {"about": "Hi!", "swim_member": true}}');
select pg_temp.fails('introductions: experience comes from the list',
  'select public.save_my_intro(''pro'', true, '''')', 'Choose your experience');
select pg_temp.fails('introductions: players cannot read them', 'select public.coach_intros()', 'Admins only');
select pg_temp.as_user(:'LC_ADMIN');
select public.coach_welcome_intro(:'LC_B', true);
select pg_temp.chk('introductions: an admin reads one and marks it welcomed',
  public.coach_intros() @> '[{"name": "Blair Baker", "experience": "swimmer", "welcomed": true, "came": true}]');

reset role;
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'LC_T', 'Extras Cup', current_date + 30, current_date + 31, 10, 3, now() - interval '20 days');
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
  values (:'LC_T', :'LC_B', 'in', 'field', 'spot', now()), (:'LC_T', :'LC_A', 'maybe', null, null, null);
update public.profiles set usaw_number = '7654399' where id = :'LC_B';
insert into usawp.roster (member_number, membership_type) values ('7654399', 'Bronze');
insert into public.volunteer_shifts (user_id, done_on, what) values (:'LC_B', :'lc_today', 'Booth');
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('tournament extras: players cannot set them',
  format('select public.coach_save_tournament_extras(%L, ''{rec}'', true, 2, true, '''')', :'LC_T'), 'Coaches only');
select pg_temp.fails('tournament extras: nothing to choose until a coach adds them',
  format('select public.save_my_tournament_extras(%L, ''rec'', null, null)', :'LC_T'), 'Tournament not found');
select pg_temp.as_user(:'LC_ADMIN');
select pg_temp.fails('tournament extras: divisions come from the list',
  format('select public.coach_save_tournament_extras(%L, ''{pro}'', true, 2, true, '''')', :'LC_T'),
  'Choose divisions');
select public.coach_save_tournament_extras(:'LC_T', '{rec,wtnb}', true, 2, true, 'Bring ID.');
select pg_temp.fails('tournament extras: only a player with a spot is registered',
  format('select public.coach_mark_registered(%L, %L, true)', :'LC_T', :'LC_A'), 'Give them a spot');
select public.coach_mark_registered(:'LC_T', :'LC_B', true);
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('tournament extras: a player picks an offered division',
  format('select public.save_my_tournament_extras(%L, ''competitive'', null, null)', :'LC_T'), 'Choose a division');
select public.save_my_tournament_extras(:'LC_T', 'wtnb', 'need', 'offer');
select pg_temp.chk('tournament extras: a player sees their own, with the Silver and volunteer checks',
  public.tournament_extras_feed() -> :'LC_T' @> '{"note": "Bring ID.", "players": null, "mine": {"division": "wtnb",
    "ride": "need", "housing": "offer", "registered": true, "silver": false, "shifts": 1}}');
select pg_temp.chk('introductions and tournament choices are in the player''s own data',
  (select count(*) from jsonb_array_elements(public.my_data() -> 'club_records') r
   where r ->> 'record' in ('New player introduction', 'Tournament choices')) = 2);
select pg_temp.as_user(:'LC_ADMIN');
select pg_temp.chk('tournament extras: coaches see everyone who might come',
  jsonb_array_length(public.tournament_extras_feed() -> :'LC_T' -> 'players') = 2);
select public.coach_save_tournament_extras(:'LC_T', '{rec}', false, 0, true, '');
select pg_temp.chk('tournament extras: dropping a division clears it for the players who chose it',
  public.tournament_extras_feed() -> :'LC_T' -> 'players' @>
    '[{"name": "Blair Baker", "division": null, "ride": "need", "silver": null}]');
reset role;
delete from public.tournament_players where tournament_id = :'LC_T' and user_id = :'LC_B';
select public.close_account(:'LC_B');
select pg_temp.chk('introductions and tournament choices: closing an account removes them',
  not exists (select 1 from public.player_intros where user_id = :'LC_B')
  and not exists (select 1 from public.tournament_player_extras where user_id = :'LC_B'));
rollback;

-- ---- Late payment notices (20261229170000) ----
\i supabase/migrations/20261229170000_late_payment_notices.sql
\i supabase/migrations/20261229180000_audit_concurrency_accounting_and_roles.sql
\i supabase/migrations/20261229190000_audit_pass3_to_6_fixes.sql
begin;
\set LN_P 'f4000000-0000-0000-0000-000000000001'
\set LN_S 'f4000000-0000-0000-0000-000000000002'
\set LN_PR 'f4000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, raw_user_meta_data) values (:'LN_P', 'nia@x.com', '{"full_name":"Nia Notice"}');
insert into public.practices (id, title, starts_at, ends_at) values (:'LN_PR', 'Notice Pool',
  now() + interval '20 days', now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent)
  values (:'LN_S', :'LN_PR', :'LN_P', 'field', 'confirmed', 'stripe', 1500, 'pi_notice');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LN_P', :'LN_S', 'drop_in', 'Practice at Notice Pool', 1500, 'pi_notice') returning id as ln_pay \gset
update public.signups set status = 'cancelled', cancelled_at = now() - interval '1 hour', refund_pct = 100
  where id = :'LN_S';
select public.record_cancellation_refund_pending(:'LN_S', 'pi_notice', 're_notice');
select public.record_refund_failed('re_notice', 'pi_notice', 1500, 'merchant_request', '{}');
select pg_temp.chk('late notices: a refund that fails before it settles posts no money and is not sent again',
  public.refunded_so_far('pi_notice') = 0 and not exists (select 1 from public.refunds_due(:'LN_S')));
select pg_temp.chk('...so it is on the problems list, with the amount',
  pg_temp.late_problem('re_notice') ->> 'message' like 'Nia Notice did not get a $15 refund%');
select public.record_payment_refund(:'ln_pay', 're_notice2', 500);
select pg_temp.chk('...for what is still missing',
  pg_temp.late_problem('re_notice') ->> 'message' like '%a $10 refund%');
select public.record_payment_refund(:'ln_pay', 're_notice3', 1000);
select pg_temp.chk('...until it is all given back', pg_temp.late_problem('re_notice') is null);

select public.record_membership_invoice(:'LN_P', null, 'in_notice', 6000, null, 'Monthly', 'pi_in_notice');
select public.record_payment_failed(:'LN_P', null, 'in_notice', 'sub_notice', null, 6000, 1,
  now() + interval '3 days', 'Your card was declined.');
select pg_temp.chk('late notices: a failed payment''s notice arriving after it was paid is history, with no email',
  (select status = 'paid' and resolved_at is not null and next_attempt_at is null and emailed_at is null
   from public.payment_failures where stripe_invoice_id = 'in_notice')
  and not exists (select 1 from public.email_outbox where user_id = :'LN_P'));
rollback;

\i supabase/migrations/20261229200000_us_english_copy_sweep.sql

-- ---- Who sees names on rosters (20261229210000) ----
\i supabase/migrations/20261229210000_roster_privacy.sql
begin;
\set RP_NEW 'f5000000-0000-0000-0000-000000000001'
\set RP_REG 'f5000000-0000-0000-0000-000000000002'
\set RP_PAL 'f5000000-0000-0000-0000-000000000003'
\set RP_ADMIN 'f5000000-0000-0000-0000-000000000004'
\set RP_PAST 'f5000000-0000-0000-0000-000000000011'
\set RP_NEXT 'f5000000-0000-0000-0000-000000000012'
\set RP_OTHER 'f5000000-0000-0000-0000-000000000013'
\set RP_T 'f5000000-0000-0000-0000-000000000021'
\set RP_E 'f5000000-0000-0000-0000-000000000031'
insert into auth.users (id, email, raw_user_meta_data) values (:'RP_NEW', 'nell@x.com', '{"full_name":"Nell New"}'),
  (:'RP_REG', 'remy@x.com', '{"full_name":"Remy Regular"}'), (:'RP_PAL', 'pat@x.com', '{"full_name":"Pat Pal"}'),
  (:'RP_ADMIN', 'ada@x.com', '{"full_name":"Ada Admin"}');
update public.profiles set role = 'admin' where id = :'RP_ADMIN';
insert into public.practices (id, title, starts_at, ends_at) values
  (:'RP_PAST', 'Roster Pool', now() - interval '3 days', now() - interval '70 hours'),
  (:'RP_NEXT', 'Roster Pool', now() + interval '3 days', now() + interval '74 hours'),
  (:'RP_OTHER', 'Roster Pool', now() + interval '4 days', now() + interval '98 hours');
insert into public.signups (practice_id, user_id, role, status, created_at) values
  (:'RP_PAST', :'RP_REG', 'field', 'confirmed', now() - interval '9 days'),
  (:'RP_PAST', :'RP_PAL', 'field', 'confirmed', now() - interval '8 days'),
  (:'RP_NEXT', :'RP_REG', 'field', 'confirmed', now() - interval '3 hours'),
  (:'RP_NEXT', :'RP_PAL', 'goalie', 'waitlist', now() - interval '2 hours'),
  (:'RP_NEXT', :'RP_NEW', 'goalie', 'waitlist', now() - interval '1 hour'),
  (:'RP_OTHER', :'RP_PAL', 'field', 'confirmed', now());
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'RP_T', 'Roster Cup', public.pacific_today() + 30, public.pacific_today() + 31, 10, 2, now());
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at, spot_at) values
  (:'RP_T', :'RP_REG', 'in', 'field', 'spot', now(), now()), (:'RP_T', :'RP_PAL', 'in', 'field', 'spot', now(), now());
select pg_temp.as_user(:'RP_ADMIN');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(null);
insert into public.club_events (id, kind, title, starts_at, ends_at)
  values (:'RP_E', 'social', 'Roster Picnic', now() + interval '5 days', now() + interval '125 hours');
insert into public.event_rsvps (event_id, user_id) values (:'RP_E', :'RP_REG'), (:'RP_E', :'RP_PAL');

-- Who the caller sees: the practice roster, the names on its card, the tournament and the event.
create function pg_temp.names(p uuid) returns text language sql as $$
  select coalesce(string_agg(display_name, ', ' order by display_name), '') from public.practice_roster
  where practice_id = p $$;
create function pg_temp.card_names(p uuid) returns text language sql as $$
  select coalesce(string_agg(x ->> 'display_name', ', ' order by x ->> 'display_name'), '')
  from public.practice_card_summaries(array[p]) c, jsonb_array_elements(c.preview) x $$;
create function pg_temp.cup_names() returns text language sql as $$
  select coalesce(string_agg(x ->> 'name', ', ' order by x ->> 'name'), '')
  from jsonb_array_elements(public.tournament_rosters() -> 'f5000000-0000-0000-0000-000000000021') x $$;
create function pg_temp.picnic() returns jsonb language sql as $$
  select x from jsonb_array_elements(public.club_events_feed()) x where x ->> 'title' = 'Roster Picnic' $$;
grant execute on function pg_temp.names(uuid), pg_temp.card_names(uuid), pg_temp.cup_names(), pg_temp.picnic()
  to authenticated;

select pg_temp.chk('roster names: to begin with, players who have been to a practice see them',
  (select roster_names = 'been' from public.settings));
set role authenticated;
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names: a new account sees only itself, with its true place in line',
  pg_temp.names(:'RP_NEXT') = 'Nell N.' and pg_temp.names(:'RP_OTHER') = ''
  and (select place = 2 from public.practice_roster where practice_id = :'RP_NEXT' and user_id = :'RP_NEW'));
select pg_temp.chk('roster names: ...the card has the counts and no names',
  pg_temp.card_names(:'RP_NEXT') = '' and (select field_taken = 1 and goalie_waitlist = 2 and my_waitlist_place = 2
    from public.practice_card_summaries(array[:'RP_NEXT'::uuid])));
select pg_temp.chk('roster names: ...nor on tournaments and events, which still give the count',
  pg_temp.cup_names() = '' and pg_temp.picnic() @> '{"count": 2, "going": [], "names_hidden": true}');
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names: someone who has been to a practice sees who is coming, booked or not',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_OTHER') = 'Pat P.'
  and pg_temp.card_names(:'RP_NEXT') = 'Remy R.' and pg_temp.cup_names() = 'Pat P., Remy R.'
  and pg_temp.picnic() @> '{"going": ["Remy R.", "Pat P."], "names_hidden": false}');
select pg_temp.chk('roster names: a practice that is over shows a player only their own name',
  pg_temp.names(:'RP_PAST') = 'Remy R.' and pg_temp.card_names(:'RP_PAST') = 'Remy R.');
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.chk('roster names: an admin sees everyone, past practices too',
  pg_temp.names(:'RP_PAST') = 'Pat P., Remy R.' and pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.');
select pg_temp.as_user(:'RP_ADMIN', 'aal1');
select pg_temp.chk('roster names: ...but not without two-step sign-in', pg_temp.names(:'RP_PAST') = '');

select pg_temp.as_user(:'RP_ADMIN');
update public.settings set roster_names = 'going';
reset role;
select pg_temp.chk('roster names: the activity log says who changed it and to what', exists (
  select 1 from public.activity_log where actor = :'RP_ADMIN' and summary =
    'Changed settings: who sees names on rosters players who have been to a practice → people going to that one'));
set role authenticated;
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names, only people going: names show where you have a spot',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_OTHER') = ''
  and pg_temp.cup_names() = 'Pat P., Remy R.' and pg_temp.picnic() @> '{"names_hidden": false}');
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names, only people going: a place on the waitlist is not a spot',
  pg_temp.names(:'RP_NEXT') = 'Nell N.' and pg_temp.cup_names() = '' and pg_temp.picnic() @> '{"names_hidden": true}');

select pg_temp.as_user(:'RP_ADMIN');
update public.settings set roster_names = 'numbers';
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names, numbers only: a player sees themselves and the counts',
  pg_temp.names(:'RP_NEXT') = 'Remy R.' and pg_temp.names(:'RP_OTHER') = '' and pg_temp.cup_names() = 'Remy R.'
  and pg_temp.picnic() @> '{"count": 2, "going": ["Remy R."], "names_hidden": true}'
  and (select field_taken = 1 from public.practice_card_summaries(array[:'RP_OTHER'::uuid])));
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.chk('roster names, numbers only: an admin still sees everyone',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.cup_names() = 'Pat Pal, Remy Regular');

update public.settings set roster_names = 'signed_in';
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names, anyone signed in: a new account sees who is coming, and still no past roster',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_PAST') = '');
select pg_temp.as_user(:'RP_REG');
update public.settings set roster_names = 'numbers';
reset role;
select pg_temp.chk('roster names: a player cannot change the setting',
  (select roster_names = 'signed_in' from public.settings));
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.fails('roster names: only the four choices', 'update public.settings set roster_names = ''everyone''',
  'settings_roster_names_check');
select pg_temp.chk('roster names: signed-out visitors cannot ask',
  not has_function_privilege('anon', 'public.roster_access()', 'execute')
  and not has_table_privilege('anon', 'public.practice_roster', 'select'));

-- The season screen: two shared practice days name a teammate, unless the club shows numbers only.
insert into public.practices (id, title, starts_at, ends_at)
  select ('f5000000-0000-0000-0000-00000000004' || n)::uuid, 'Roster Pool', d, d + interval '1 hour'
  from (select n, (make_timestamp(extract(year from public.pacific_today())::int
    - case when extract(month from public.pacific_today()) = 1 then 1 else 0 end, 1, 1, 0, 30, 0)
    + n * interval '1 minute' + (n - 1) * interval '1 day') at time zone 'America/Los_Angeles' as d
    from generate_series(1, 2) n) x;
insert into public.signups (practice_id, user_id, role, status)
  select p.id, u, 'field', 'confirmed' from public.practices p, unnest(array[:'RP_REG', :'RP_PAL']::uuid[]) u
  where p.id::text like 'f5000000-0000-0000-0000-00000000004%' and p.ends_at < now();
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('season: the teammate you shared the most days with is named',
  public.my_season() #>> '{recap,match,name}' = 'Pat P.');
update public.settings set roster_names = 'numbers';
select pg_temp.chk('season: ...and not when the club shows numbers only',
  public.my_season() #>> '{recap,match,name}' is null and public.my_season() #> '{recap,practices}' is not null);
select pg_temp.as_user(null);
rollback;

-- ---- What a brand-new account can book (20261229220000) ----
\i supabase/migrations/20261229220000_new_account_booking.sql
begin;
\set NB_NEW 'f6000000-0000-0000-0000-000000000001'
\set NB_OLD 'f6000000-0000-0000-0000-000000000002'
\set NB_TU 'f6000000-0000-0000-0000-000000000003'
\set NB_ADMIN 'f6000000-0000-0000-0000-000000000004'
\set NB_COACH 'f6000000-0000-0000-0000-000000000005'
\set NB_SAT 'f6000000-0000-0000-0000-000000000011'
\set NB_TUE 'f6000000-0000-0000-0000-000000000012'
\set NB_FRI 'f6000000-0000-0000-0000-000000000013'
insert into auth.users (id, email, raw_user_meta_data) values (:'NB_NEW', 'nora@x.com', '{"full_name":"Nora New"}'),
  (:'NB_OLD', 'otis@x.com', '{"full_name":"Otis Old"}'), (:'NB_TU', 'tess@x.com', '{"full_name":"Tess Teamup"}'),
  (:'NB_ADMIN', 'abel@x.com', '{"full_name":"Abel Admin"}'), (:'NB_COACH', 'cole@x.com', '{"full_name":"Cole Coach"}');
update public.profiles set role = 'admin' where id = :'NB_ADMIN';
update public.profiles set role = 'coach' where id = :'NB_COACH';
update public.profiles set created_at = now() - interval '1 day' where id = :'NB_OLD';
update public.profiles set created_at = now() + interval '1 second'
  where id in (:'NB_NEW', :'NB_TU', :'NB_ADMIN', :'NB_COACH');
insert into teamup.customers (email, name, linked_user) values ('tess@x.com', 'Tess Teamup', :'NB_TU');
update public.settings set opens_hours = 24 * 60;
-- The Saturday after next in San Francisco, the Tuesday after it, and late on the Friday before it, when it is already
-- Saturday in UTC.
insert into public.practices (id, title, starts_at, ends_at)
  select v.id::uuid, 'Clear Pool', v.at at time zone 'America/Los_Angeles',
    v.at at time zone 'America/Los_Angeles' + interval '1 hour'
  from (select date_trunc('week', now() at time zone 'America/Los_Angeles') + interval '12 days' as sat) d,
  lateral (values (:'NB_SAT', sat + interval '10 hours'), (:'NB_TUE', sat + interval '3 days 20 hours'),
    (:'NB_FRI', sat - interval '3 hours')) v(id, at);
create function pg_temp.held(p_user uuid, p_practice uuid) returns boolean language sql as $$
  select coalesce(public.join_problem(p_user, p_practice) like 'New accounts%', false) $$;

select pg_temp.chk('new accounts: to begin with, they can book any practice',
  (select new_account_booking = 'any' and new_accounts_since is null from public.settings)
  and not pg_temp.held(:'NB_NEW', :'NB_TUE') and not pg_temp.held(:'NB_NEW', :'NB_SAT')
  and coalesce(public.tournament_join_problem(:'NB_NEW') not like 'New accounts%', true));

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
update public.settings set new_account_booking = 'saturdays';
select pg_temp.chk('new accounts: an admin sees who is waiting to be cleared, and only them',
  (select jsonb_agg(x ->> 'name') = '["Nora New"]' from jsonb_array_elements(public.coach_accounts_to_clear()) x
    where x ->> 'user_id' like 'f6000000%'));
reset role;
select pg_temp.chk('new accounts: the activity log says who changed it and to what', exists (
  select 1 from public.activity_log where actor = :'NB_ADMIN' and summary =
    'Changed settings: what new accounts can book any practice → Saturdays only until cleared'));
select pg_temp.chk('new accounts, Saturdays only: Saturday is open, Tuesday and late Friday are not',
  not pg_temp.held(:'NB_NEW', :'NB_SAT') and pg_temp.held(:'NB_NEW', :'NB_TUE') and pg_temp.held(:'NB_NEW', :'NB_FRI'));
select pg_temp.chk('new accounts, Saturdays only: a tournament waits for an admin',
  public.tournament_join_problem(:'NB_NEW') like 'New accounts need%');
select pg_temp.chk('new accounts: staff, TeamUp players and accounts from before the rule count as cleared',
  public.account_cleared(:'NB_ADMIN') = 'staff' and public.account_cleared(:'NB_COACH') = 'staff'
  and public.account_cleared(:'NB_TU') = 'teamup' and public.account_cleared(:'NB_OLD') = 'before'
  and public.account_cleared(:'NB_NEW') is null
  and not (pg_temp.held(:'NB_ADMIN', :'NB_TUE') or pg_temp.held(:'NB_COACH', :'NB_TUE')
    or pg_temp.held(:'NB_TU', :'NB_TUE') or pg_temp.held(:'NB_OLD', :'NB_TUE')));

set role authenticated;
select pg_temp.as_user(:'NB_NEW');
select pg_temp.fails('new accounts: booking a Tuesday is refused by the database, with what to do',
  format('select public.claim_spot(%L, ''field'')', :'NB_TUE'),
  'New accounts start with Saturday practices. Ask a coach');
select pg_temp.fails('new accounts: a player cannot clear themselves',
  format('select public.coach_set_cleared(%L, true)', :'NB_NEW'), 'Admins only');
select pg_temp.fails('new accounts: ...nor by writing to their profile',
  format('update public.profiles set cleared = true where id = %L', :'NB_NEW'), 'permission denied');
select pg_temp.fails('new accounts: a player cannot see who is waiting',
  'select public.coach_accounts_to_clear()', 'Admins only');
select pg_temp.as_user(:'NB_COACH');
select pg_temp.fails('new accounts: a practice lead cannot clear accounts',
  format('select public.coach_set_cleared(%L, true)', :'NB_NEW'), 'Admins only');
reset role;
insert into public.invites (practice_id, user_id) values (:'NB_TUE', :'NB_NEW');
select pg_temp.chk('new accounts: an invite gets them into that practice', not pg_temp.held(:'NB_NEW', :'NB_TUE'));
delete from public.invites where user_id = :'NB_NEW';

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
update public.settings set new_account_booking = 'none';
reset role;
select pg_temp.chk('new accounts, nothing until cleared: Saturday waits too, and older accounts still book',
  pg_temp.held(:'NB_NEW', :'NB_SAT') and pg_temp.held(:'NB_NEW', :'NB_TUE') and not pg_temp.held(:'NB_OLD', :'NB_TUE'));
set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
select public.coach_set_cleared(:'NB_NEW', true);
select pg_temp.chk('new accounts: once cleared they are off the list, and their page says who decided',
  not exists (select 1 from jsonb_array_elements(public.coach_accounts_to_clear()) x
    where x ->> 'user_id' = :'NB_NEW')
  and public.coach_member_standing(:'NB_NEW') -> 'booking' = '{"rule": "none", "why": "admin", "set": true}');
select public.coach_set_cleared(:'NB_OLD', false);
reset role;
select pg_temp.chk('new accounts: a cleared account books any practice, and an admin can hold back an older one',
  not pg_temp.held(:'NB_NEW', :'NB_TUE') and pg_temp.held(:'NB_OLD', :'NB_TUE'));
select pg_temp.chk('new accounts: the activity log says who cleared whom', exists (select 1 from public.activity_log
  where actor = :'NB_ADMIN' and subject_user = :'NB_NEW' and summary = 'Nora New: cleared to book any practice'));

set role authenticated;
select pg_temp.as_user(:'NB_ADMIN');
select pg_temp.fails('new accounts: only the three choices',
  'update public.settings set new_account_booking = ''weekends''', 'settings_new_account_booking_check');
update public.settings set new_accounts_since = 'infinity';
select pg_temp.chk('new accounts: when the rule started cannot be edited',
  (select new_accounts_since = now() from public.settings));
update public.settings set new_account_booking = 'any';
reset role;
select pg_temp.chk('new accounts: back to any practice, nobody is held', not pg_temp.held(:'NB_OLD', :'NB_TUE'));
select pg_temp.as_user(null);
rollback;

-- ---- Suspensions (20261229230000) ----
\i supabase/migrations/20261229230000_suspensions.sql
begin;
\set SU_P 'f7000000-0000-0000-0000-000000000001'
\set SU_PAL 'f7000000-0000-0000-0000-000000000002'
\set SU_ADMIN 'f7000000-0000-0000-0000-000000000003'
\set SU_PAST 'f7000000-0000-0000-0000-000000000011'
\set SU_SOON 'f7000000-0000-0000-0000-000000000012'
\set SU_LATER 'f7000000-0000-0000-0000-000000000013'
\set SU_T 'f7000000-0000-0000-0000-000000000021'
insert into auth.users (id, email, raw_user_meta_data) values (:'SU_P', 'sasha@x.com', '{"full_name":"Sasha Sus"}'),
  (:'SU_PAL', 'pim@x.com', '{"full_name":"Pim Pal"}'), (:'SU_ADMIN', 'ari@x.com', '{"full_name":"Ari Admin"}');
update public.profiles set role = 'admin' where id = :'SU_ADMIN';
update public.settings set opens_hours = 24 * 60;
insert into public.practices (id, title, starts_at, ends_at) values
  (:'SU_PAST', 'Block Pool', now() - interval '3 days', now() - interval '70 hours'),
  (:'SU_SOON', 'Block Pool', now() + interval '3 days', now() + interval '74 hours'),
  (:'SU_LATER', 'Block Pool', now() + interval '20 days', now() + interval '482 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values
  (:'SU_PAST', :'SU_P', 'field', 'confirmed', 'free', 0), (:'SU_SOON', :'SU_P', 'field', 'confirmed', 'stripe', 1500),
  (:'SU_LATER', :'SU_P', 'field', 'waitlist', null, 0), (:'SU_SOON', :'SU_PAL', 'field', 'confirmed', 'free', 0);
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'SU_T', 'Block Cup', public.pacific_today() + 5, public.pacific_today() + 6, 10, 2, now());
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at, spot_at)
  values (:'SU_T', :'SU_P', 'in', 'field', 'spot', now(), now());
create function pg_temp.roster(p uuid) returns text language sql as $$
  select coalesce(string_agg(display_name, ', ' order by display_name), '') from public.practice_roster
  where practice_id = p $$;
grant execute on function pg_temp.roster(uuid) to authenticated;

select public.pacific_today() + 10 as su_end, public.pacific_today() - 1 as su_gone \gset
set role authenticated;
select pg_temp.as_user(:'SU_P');
select pg_temp.chk('suspension: before it, a regular sees who is coming',
  pg_temp.roster(:'SU_SOON') = 'Pim P., Sasha S.');
select pg_temp.fails('suspension: a player cannot look up the spots someone holds',
  format('select public.coach_spots_held(%L)', :'SU_PAL'), 'Admins only');
select pg_temp.as_user(:'SU_ADMIN');
select pg_temp.chk('suspension: to begin with, the coach is asked about their spots each time',
  (select suspension_spots = 'ask' from public.settings));
select pg_temp.chk('suspension: the coach sees every spot they hold, with what was paid',
  (select jsonb_array_length(x -> 'practices') = 2 and x #>> '{practices,0,paid_cents}' = '1500'
     and x #>> '{practices,1,status}' = 'waitlist' and x #>> '{tournaments,0,label}' = 'Block Cup'
   from public.coach_spots_held(:'SU_P') x));
select pg_temp.chk('suspension: ...and only those up to the last day when it ends',
  (select jsonb_array_length(x -> 'practices') = 1 and jsonb_array_length(x -> 'tournaments') = 1
   from public.coach_spots_held(:'SU_P', :'su_end') x));
select pg_temp.fails('suspension: it cannot end in the past',
  format('select public.coach_set_blocked(%L, true, ''x'', %L)', :'SU_P', :'su_gone'),
  'Pick today or a later');
select public.coach_set_blocked(:'SU_P', true, 'Missed payments', :'su_end');
reset role;
select pg_temp.chk('suspension: the activity log says who, until when and why',
  exists (select 1 from public.activity_log
  where actor = :'SU_ADMIN' and action = 'blocked'
    and summary = 'Blocked Sasha Sus through ' || :'su_end' || ': Missed payments'));
select pg_temp.chk('suspension: no booking through the last day, and a practice after it is open to them',
  public.join_problem(:'SU_P', :'SU_SOON') like 'Your account cannot sign up%'
  and coalesce(public.join_problem(:'SU_P', :'SU_LATER') not like 'Your account cannot sign up%', true)
  and public.tournament_join_problem(:'SU_P') like 'Your account cannot sign up%');
set role authenticated;
select pg_temp.as_user(:'SU_P');
select pg_temp.chk('suspension: they see only themselves on the roster, and still hold the spot',
  pg_temp.roster(:'SU_SOON') = 'Sasha S.');
select pg_temp.as_user(:'SU_ADMIN');
update public.settings set roster_names = 'signed_in';
select pg_temp.as_user(:'SU_P');
select pg_temp.chk('suspension: ...even when the club shows names to anyone signed in',
  pg_temp.roster(:'SU_SOON') = 'Sasha S.' and public.roster_access() = 'own');
select pg_temp.chk('suspension: ...nor a teammate''s name on their season',
  public.my_season() #>> '{recap,match,name}' is null);
select pg_temp.as_user(:'SU_PAL');
select pg_temp.chk('suspension: teammates still see names', pg_temp.roster(:'SU_SOON') = 'Pim P., Sasha S.');
reset role;
update public.profiles set tier_until = public.pacific_today() where id = :'SU_P';
select pg_temp.chk('suspension: it still holds on its last day', public.is_suspended(:'SU_P'));
update public.profiles set tier_until = public.pacific_today() - 1 where id = :'SU_P';
select pg_temp.chk('suspension: the day after, it has ended by itself', not public.is_suspended(:'SU_P')
  and coalesce(public.join_problem(:'SU_P', :'SU_LATER') not like 'Your account cannot sign up%', true));
set role authenticated;
select pg_temp.as_user(:'SU_P');
select pg_temp.chk('suspension: ...and names are back', pg_temp.roster(:'SU_SOON') = 'Pim P., Sasha S.');
select pg_temp.as_user(:'SU_ADMIN');
select public.coach_set_blocked(:'SU_P', true, '');
reset role;
select pg_temp.chk('suspension: without a last day it stays until a coach ends it',
  (select tier_until is null from public.profiles where id = :'SU_P') and public.is_suspended(:'SU_P')
  and public.join_problem(:'SU_P', :'SU_LATER') like 'Your account cannot sign up%');
set role authenticated;
select pg_temp.as_user(:'SU_ADMIN');
select public.coach_set_blocked(:'SU_P', false, '', :'su_end');
update public.settings set suspension_spots = 'cancel';
reset role;
select pg_temp.chk('suspension: unblocking clears it, and the last day with it', not public.is_suspended(:'SU_P')
  and (select tier_id is null and tier_until is null from public.profiles where id = :'SU_P'));
select pg_temp.chk('suspension: the activity log says who changed what happens to spots', exists (
  select 1 from public.activity_log where actor = :'SU_ADMIN'
    and summary = 'Changed settings: spots when someone is blocked ask each time → cancel and refund'));
select pg_temp.as_user(null);
rollback;

-- ---- The reason for a block is for coaches (20261229235000) ----
\i supabase/migrations/20261229235000_block_reason_for_coaches.sql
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

\echo ALL DB TESTS PASSED
