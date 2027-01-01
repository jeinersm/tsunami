-- ---- Suggesting a play, and teaching one thing (20270107160000) ----
begin;
\set PH_STAFF f9a00000-0000-0000-0000-000000000001
\set PH_PRO f9a00000-0000-0000-0000-000000000002
\set PH_NEW f9a00000-0000-0000-0000-000000000003
\set PH_OUT f9a00000-0000-0000-0000-000000000004
\set PH_OLD f9a00000-0000-0000-0000-000000000011
\set PH_SOON f9a00000-0000-0000-0000-000000000012
\set PH_PARTY f9a00000-0000-0000-0000-000000000013
\set PH_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22]}]}'
select pg_temp.acct(:'PH_STAFF', 'Sage', 'Staff', date '1990-01-01');
select pg_temp.acct(:'PH_PRO', 'Perry', 'Prior', date '1990-01-01');
select pg_temp.acct(:'PH_NEW', 'Nico', 'Newer', date '1990-01-01');
select pg_temp.acct(:'PH_OUT', 'Ollie', 'Out', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PH_STAFF';
update public.profiles set pronouns = 'They/Them', pronouns_shown = true where id = :'PH_PRO';
update public.settings set roster_names = 'going';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'PH_STAFF', 'https://push.example/ph', 'k', 'a');
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, name) values
  (:'PH_OLD', 'MLK Pool', now() - interval '3 days', now() - interval '70 hours', 0, 'practice', ''),
  (:'PH_SOON', 'MLK Pool', now() + interval '1 day', now() + interval '26 hours', 0, 'practice', ''),
  (:'PH_PARTY', 'City Hall', now() + interval '1 day', now() + interval '26 hours', 0, 'event', 'Party');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'PH_OLD', :'PH_PRO', 'field', 'confirmed', 'free'), (:'PH_SOON', :'PH_PRO', 'field', 'confirmed', 'free'),
  (:'PH_PARTY', :'PH_PRO', 'field', 'confirmed', 'free'), (:'PH_SOON', :'PH_NEW', 'field', 'confirmed', 'free');
select id as skill, title as skill_title from public.skills order by sort limit 1 \gset
select id as other from public.skills order by sort offset 1 limit 1 \gset

set role authenticated;
-- Suggesting.
select pg_temp.as_user(:'PH_NEW');
select pg_temp.fails('suggest a play: it opens after a first practice, as plays do',
  format('select public.suggest_play(''Mine'', ''steps'', %L, ''6v6'', '''', true)', :'PH_BODY'), 'after your first');
select pg_temp.as_user(:'PH_PRO');
select public.suggest_play(' Back door ', 'steps', :'PH_BODY', '6v6', ' For a slow defense ', true) as sent \gset
select pg_temp.chk('suggest a play: the player sees it waiting, with their note',
  public.my_play_suggestions() -> 0 @> jsonb_build_object('id', :'sent', 'title', 'Back door', 'status', 'waiting',
    'note', 'For a slow defense', 'body', (:'PH_BODY')::jsonb));
select pg_temp.fails('suggest a play: a play the app can''t draw is refused',
  'select public.suggest_play(''Bad'', ''steps'', ''{"steps": []}'', ''6v6'', '''', true)', '1 to 40 steps');
select pg_temp.fails('suggest a play: players can''t read what others sent', 'select public.coach_play_suggestions()',
  'Coaches and admins only');
select pg_temp.fails('suggest a play: players can''t add their own',
  format('select public.coach_answer_play(%L, true, ''Mine'', '''')', :'sent'), 'Coaches and admins only');
select pg_temp.chk('suggest a play: the tables can''t be read directly',
  not has_table_privilege('authenticated', 'public.play_suggestions', 'select')
  and not has_table_privilege('authenticated', 'public.skill_offers', 'select'));
select public.suggest_play('Back door cut', 'steps', :'PH_BODY', '6v5', '', true, :'sent') = :'sent' as changed \gset
select pg_temp.chk('suggest a play: one that is waiting can be changed', :'changed'
  and public.my_play_suggestions() #>> '{0,title}' = 'Back door cut'
  and jsonb_array_length(public.my_play_suggestions()) = 1);
select pg_temp.as_user(:'PH_NEW');
select pg_temp.fails('suggest a play: nobody else can take it back',
  format('select public.withdraw_play_suggestion(%L)', :'sent'), 'already been answered');
select pg_temp.as_user(:'PH_PRO');
select public.suggest_play('Play ' || n, 'steps', :'PH_BODY', '6v6', '', n <> 2) from generate_series(2, 5) n;
select pg_temp.fails('suggest a play: five can wait at once',
  format('select public.suggest_play(''Sixth'', ''steps'', %L, ''6v6'', '''', true)', :'PH_BODY'), '5 plays waiting');
select public.withdraw_play_suggestion((x ->> 'id')::uuid) from jsonb_array_elements(public.my_play_suggestions()) x
  where x ->> 'title' in ('Play 4', 'Play 5');
select pg_temp.chk('suggest a play: one that is waiting can be taken back',
  jsonb_array_length(public.my_play_suggestions()) = 3);

-- Answering.
select pg_temp.as_user(:'PH_STAFF');
select pg_temp.chk('suggest a play: staff see who sent it, oldest first',
  public.coach_play_suggestions() #>> '{0,name}' = 'Perry Prior'
  and jsonb_array_length(public.coach_play_suggestions()) = 3);
select public.coach_save_play('Taken', 'steps', :'PH_BODY') as taken \gset
select pg_temp.fails('suggest a play: adding never replaces a play with the same name',
  format('select public.coach_answer_play(%L, true, ''taken'', '''')', :'sent'), 'already has that name');
select pg_temp.fails('suggest a play: not now needs a reason',
  format('select public.coach_answer_play(%L, false, '''', '' '')', :'sent'), 'Tell the player why');
select public.coach_answer_play(:'sent', true, 'Back door cut', 'Lovely.') as added \gset
select pg_temp.chk('suggest a play: the play has their name on it, as a roster shows it',
  public.play_details(:'added') ->> 'suggested_by' = 'Perry P.'
  and not public.play_details(:'taken') ? 'suggested_by');
select pg_temp.fails('suggest a play: it is answered once',
  format('select public.coach_answer_play(%L, false, '''', ''No'')', :'sent'), 'already answered');
select public.coach_answer_play((x ->> 'id')::uuid, x ->> 'title' = 'Play 2', x ->> 'title',
    'Too close to one of ours.')
  from jsonb_array_elements(public.coach_play_suggestions()) x;
select pg_temp.as_user(:'PH_PRO');
select pg_temp.chk('suggest a play: the player sees each answer, and a link to the play that was added',
  (select jsonb_object_agg(x ->> 'title', x ->> 'status') from jsonb_array_elements(public.my_play_suggestions()) x)
    = '{"Back door cut": "added", "Play 2": "added", "Play 3": "not_now"}'
  and exists (select 1 from jsonb_array_elements(public.my_play_suggestions()) x where x ->> 'play_id' = :'added'));
reset role;
select pg_temp.chk('suggest a play: a name is left off when the player asked for that',
  (select suggested_by is null from public.plays where title = 'Play 2'));
select pg_temp.chk('suggest a play: staff get an alert for each, and the player gets one email for each answer',
  (select count(*) from public.push_outbox where user_id = :'PH_STAFF' and kind = 'play_suggestion') = 5
  and (select count(*) from public.email_outbox where user_id = :'PH_PRO' and kind = 'play_answer') = 3
  and (select body like '%They wrote: Lovely.%/#plays' from public.email_outbox
       where user_id = :'PH_PRO' and subject = 'Your play is in the playbook' order by id limit 1));

-- Teaching one thing.
set role authenticated;
select pg_temp.as_user(:'PH_PRO');
select pg_temp.fails('teach one thing: it takes a skill they marked Comfortable',
  format('select public.offer_skill(%L, %L)', :'PH_SOON', :'skill'), 'Comfortable first');
select public.set_my_skill_status(s, 'comfortable') from unnest(array[:'skill', :'other']) s;
select pg_temp.fails('teach one thing: not at a practice that is over',
  format('select public.offer_skill(%L, %L)', :'PH_OLD', :'skill'), 'over or was canceled');
select pg_temp.fails('teach one thing: not at a party',
  format('select public.offer_skill(%L, %L)', :'PH_PARTY', :'skill'), 'over or was canceled');
select public.offer_skill(:'PH_SOON', :'other');
select public.offer_skill(:'PH_SOON', :'skill');
select pg_temp.chk('teach one thing: one skill for each practice, and the last one counts',
  public.skill_helpers() -> 'mine' = jsonb_build_object(:'PH_SOON', :'skill')
  and public.skill_helpers() -> 'helpers' = '[]' and jsonb_array_length(public.skill_helpers() -> 'practices') = 1);
select pg_temp.chk('teach one thing: it is in the player''s own data, with their plays',
  public.my_data() #>> '{skills_offered,0,skill}' = :'skill_title'
  and jsonb_array_length(public.my_data() -> 'suggested_plays') = 3);
select pg_temp.as_user(:'PH_NEW');
select public.set_my_skill_status(:'skill', 'comfortable');
select pg_temp.fails('teach one thing: offering waits for a first practice',
  format('select public.offer_skill(%L, %L)', :'PH_SOON', :'skill'), 'after your first practice');
select pg_temp.chk('teach one thing: someone going sees who to ask, with pronouns as on the roster',
  public.skill_helpers() -> 'helpers' -> 0 @> jsonb_build_object('practice', :'PH_SOON', 'skill', :'skill',
    'title', :'skill_title', 'name', 'Perry P.', 'pronouns', 'They/Them'));
select pg_temp.as_user(:'PH_OUT');
select pg_temp.chk('teach one thing: someone who can''t see the roster learns when, and no name',
  public.skill_helpers() #>> '{helpers,0,skill}' = :'skill' and public.skill_helpers() #> '{helpers,0,name}' = 'null');
select pg_temp.fails('teach one thing: it takes a spot in the practice',
  format('select public.offer_skill(%L, %L)', :'PH_SOON', :'skill'), 'Book a spot');
select pg_temp.as_user(:'PH_PRO');
select public.set_my_skill_status(:'skill', 'working');
select pg_temp.as_user(:'PH_NEW');
select pg_temp.chk('teach one thing: the offer goes when they no longer mark it Comfortable',
  public.skill_helpers() -> 'helpers' = '[]');
select pg_temp.as_user(:'PH_PRO');
select public.set_my_skill_status(:'skill', 'comfortable');
reset role;
update public.signups set status = 'cancelled' where practice_id = :'PH_SOON' and user_id = :'PH_PRO';
set role authenticated;
select pg_temp.as_user(:'PH_NEW');
select pg_temp.chk('teach one thing: the offer goes when they give up their spot',
  public.skill_helpers() -> 'helpers' = '[]');
select pg_temp.as_user(:'PH_PRO');
select public.offer_skill(:'PH_SOON', null);
select pg_temp.chk('teach one thing: an offer can be taken back', public.skill_helpers() -> 'mine' = '{}');

-- Cleanup and closing.
reset role;
insert into public.skill_offers (practice_id, user_id, skill_id) values (:'PH_OLD', :'PH_PRO', :'skill'),
  (:'PH_SOON', :'PH_PRO', :'skill');
update public.practices set starts_at = now() - interval '9 days', ends_at = now() - interval '8 days'
  where id = :'PH_OLD';
update public.play_suggestions set answered_at = now() - interval '13 months' where title = 'Play 3';
select pg_temp.chk('player help: the nightly cleanup clears old offers and answers',
  public.prune_old_records() @> '{"skill_offers": 1, "play_suggestions": 1}');
update public.profiles set closed_at = now() where id = :'PH_PRO';
select pg_temp.chk('player help: closing an account takes its suggestions, offers and name, and keeps the play',
  not exists (select 1 from public.play_suggestions where user_id = :'PH_PRO')
  and not exists (select 1 from public.skill_offers where user_id = :'PH_PRO')
  and (select suggested_by is null and removed_at is null from public.plays where id = :'added'));
rollback;
