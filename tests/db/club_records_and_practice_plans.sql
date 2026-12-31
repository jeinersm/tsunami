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
  format('update public.practices set lead_user_id = %L where id = %L', :'PL_REG', :'PL_P'),
  'Pick a PDC member or an admin',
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
