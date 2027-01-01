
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
    'plans', jsonb_build_object(:'PL_SOON', jsonb_build_array(:'wheel', :'press')), 'sessions', '{}'::jsonb));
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
select pg_temp.chk('plays: an explanation the site couldn''t show is refused, and so is a link that isn''t an address',
  bool_and(coalesce(public.play_problem(
    jsonb_build_object('steps', '[{"at": {"1": [1, 2]}}]'::jsonb, 'about', about::jsonb)) like want, false)))
from (values
  ('"text"', '%can read%'), ('null', '%can read%'), ('{"why": 7}', '%text%'),
  ('{"html": "x"}', '%doesn''t know: html%'),
  (json_build_object('stop', repeat('a', 1501))::text, '%too long%'),
  ('{"sources": {}}', '%up to 8%'), ('{"sources": ["book"]}', '%needs a name%'),
  ('{"sources": [{"name": "Book"}]}', '%needs a name%'),
  ('{"sources": [{"name": "Book", "by": "Someone", "backs": "It.", "read": "today"}]}', '%2027-01-31%'),
  ('{"sources": [{"name": "Book", "by": "Someone", "backs": "It.", "read": "2027-01-01",
    "link": "javascript:alert(1)"}]}', '%https%')
  ) t(about, want);
select pg_temp.chk('plays: a play with a full explanation is fine', public.play_problem('{
  "steps": [{"at": {"1": [1, 2]}}], "about": {"why": "One.", "hope": "Two.", "stop": "Three.", "note": "Four.",
  "sources": [{"name": "Book", "by": "Someone", "date": "2021", "backs": "It.", "read": "2027-01-01",
  "link": "https://example.org/book"}]}}'::jsonb) is null);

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
  public.my_plays() = '{"allowed": false, "plays": [], "plans": {}, "sessions": {}}');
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
  and (public.my_data() ->> 'about') like '%admins'' notes%secretary@tsunamipolo.org%');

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
