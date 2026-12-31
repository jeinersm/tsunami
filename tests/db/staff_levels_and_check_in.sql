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
    and summary like '%a PDC member (attendance only)%'));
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
update public.profiles set new_player = false where id in (:'L_PP', :'K_P2', :'K_WK');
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
