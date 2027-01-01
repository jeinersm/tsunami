-- ---- Watch one thing for me, and the weekly challenge (20270107210000) ----
begin;
\set LU_ASK f9b00000-0000-0000-0000-000000000001
\set LU_EYE f9b00000-0000-0000-0000-000000000002
\set LU_NEW f9b00000-0000-0000-0000-000000000003
\set LU_OUT f9b00000-0000-0000-0000-000000000004
\set LU_OLD f9b00000-0000-0000-0000-000000000011
\set LU_SOON f9b00000-0000-0000-0000-000000000012
select pg_temp.acct(:'LU_ASK', 'Asa', 'Asker', date '1990-01-01');
select pg_temp.acct(:'LU_EYE', 'Evan', 'Eyes', date '1990-01-01');
select pg_temp.acct(:'LU_NEW', 'Nell', 'Newer', date '1990-01-01');
select pg_temp.acct(:'LU_OUT', 'Oz', 'Outside', date '1990-01-01');
update public.settings set roster_names = 'going';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'LU_EYE', 'https://push.example/lu', 'k', 'a');
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, name) values
  (:'LU_OLD', 'MLK Pool', now() - interval '3 days', now() - interval '70 hours', 0, 'practice', ''),
  (:'LU_SOON', 'MLK Pool', now() + interval '1 day', now() + interval '26 hours', 0, 'practice', '');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'LU_OLD', u, 'field', 'confirmed', 'free' from unnest(array[:'LU_ASK', :'LU_EYE', :'LU_OUT']::uuid[]) u;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'LU_SOON', u, 'field', 'confirmed', 'free' from unnest(array[:'LU_ASK', :'LU_EYE', :'LU_NEW']::uuid[]) u;

set role authenticated;
select pg_temp.as_user(:'LU_ASK');
select pg_temp.chk('watch me: a player sees who is going to each practice they have a spot in',
  (select jsonb_agg(g ->> 'name') from jsonb_array_elements(public.my_watches() #> '{practices,0,going}') g)
    = '["Evan E.", "Nell N."]');
select pg_temp.fails('watch me: not somebody who isn''t going',
  format('select public.ask_to_watch(%L, %L, ''My legs'', '''')', :'LU_SOON', :'LU_OUT'), 'going to that practice');
select pg_temp.fails('watch me: not yourself',
  format('select public.ask_to_watch(%L, %L, ''My legs'', '''')', :'LU_SOON', :'LU_ASK'), 'going to that practice');
select pg_temp.fails('watch me: not at a practice that is over',
  format('select public.ask_to_watch(%L, %L, ''My legs'', '''')', :'LU_OLD', :'LU_EYE'), 'over or was canceled');
select pg_temp.fails('watch me: it needs one thing to watch',
  format('select public.ask_to_watch(%L, %L, '' '', '''')', :'LU_SOON', :'LU_EYE'), 'Choose what');
select pg_temp.as_user(:'LU_OUT');
select pg_temp.fails('watch me: it takes a spot in the practice',
  format('select public.ask_to_watch(%L, %L, ''My legs'', '''')', :'LU_SOON', :'LU_EYE'), 'Book a spot');
select pg_temp.as_user(:'LU_ASK');
select public.ask_to_watch(:'LU_SOON', :'LU_NEW', 'My legs', '');
select public.ask_to_watch(:'LU_SOON', :'LU_EYE', 'My legs', 'I think I sink.');
select pg_temp.chk('watch me: asking again replaces the last one',
  jsonb_array_length(public.my_watches() -> 'asked') = 1
  and public.my_watches() -> 'asked' -> 0 @> '{"name": "Evan E.", "topic": "My legs", "status": "asked"}');
select public.my_watches() #>> '{asked,0,id}' as ask \gset
select pg_temp.chk('watch me: the table can''t be read directly',
  not has_table_privilege('authenticated', 'public.watch_requests', 'select')
  and not has_table_privilege('authenticated', 'public.challenge_scores', 'select')
  and not has_function_privilege('authenticated', 'public.short_name(uuid)', 'execute'));
select pg_temp.as_user(:'LU_NEW');
select pg_temp.chk('watch me: nobody else sees it', public.my_watches() -> 'watching' = '[]');
select pg_temp.fails('watch me: nobody else can answer it', format('select public.answer_watch(%L, true)', :'ask'),
  'took this back');
select pg_temp.fails('watch me: nobody else can take it back', format('select public.stop_asking(%L)', :'ask'),
  'already told');
select pg_temp.as_user(:'LU_EYE');
select pg_temp.chk('watch me: the teammate sees who asked, and the note',
  public.my_watches() -> 'watching' -> 0 @> '{"name": "Asa A.", "note": "I think I sink.", "started": false}');
select pg_temp.fails('watch me: they say yes before they write',
  format('select public.tell_watched(%L, ''Hi'')', :'ask'),
  'already answered');
select public.answer_watch(:'ask', true);
select pg_temp.fails('watch me: what they saw waits for practice',
  format('select public.tell_watched(%L, ''Hi'')', :'ask'), 'once practice starts');
reset role;
savepoint spots;
update public.signups set status = 'cancelled', cancelled_at = now()
  where practice_id = :'LU_SOON' and user_id = :'LU_EYE';
set role authenticated;
select pg_temp.fails('watch me: without a spot they can''t say yes',
  format('select public.answer_watch(%L, true)', :'ask'), 'Book a spot');
select pg_temp.as_user(:'LU_ASK');
select pg_temp.chk('watch me: when they give up their spot, the player sees they can''t and can ask someone else',
  public.my_watches() #>> '{asked,0,status}' = 'not_now');
select public.ask_to_watch(:'LU_SOON', :'LU_NEW', 'My legs', '');
reset role;
update public.signups set status = 'cancelled', cancelled_at = now()
  where practice_id = :'LU_SOON' and user_id = :'LU_ASK';
select pg_temp.chk('watch me: and when the player isn''t coming, nobody is left to watch',
  not exists (select 1 from public.watch_requests where practice_id = :'LU_SOON'));
rollback to spots;
set role authenticated;
select pg_temp.as_user(:'LU_ASK');
select pg_temp.fails('watch me: once they said yes, nobody else is asked',
  format('select public.ask_to_watch(%L, %L, ''My legs'', '''')', :'LU_SOON', :'LU_NEW'), 'already watching');
reset role;
update public.practices set starts_at = now() - interval '1 hour' where id = :'LU_SOON';
set role authenticated;
select pg_temp.as_user(:'LU_EYE');
select public.tell_watched(:'ask', ' Your hips drop when you pass. ');
select pg_temp.fails('watch me: it is written once', format('select public.tell_watched(%L, ''Again'')', :'ask'),
  'already answered');
select pg_temp.as_user(:'LU_ASK');
select pg_temp.chk('watch me: the player reads what they saw, and it is in their own data',
  public.my_watches() -> 'asked' -> 0 @> '{"status": "told", "saw": "Your hips drop when you pass."}'
  and public.my_data() #>> '{asked_to_watch,0,saw}' = 'Your hips drop when you pass.');
select pg_temp.fails('watch me: what somebody wrote can''t be taken back',
  format('select public.stop_asking(%L)', :'ask'),
  'already told');
reset role;
select pg_temp.chk('watch me: an alert and an email when asked, and an email that leaves out what they saw',
  (select count(*) from public.push_outbox where user_id = :'LU_EYE' and kind = 'watch_request') = 1
  and (select count(*) from public.email_outbox where user_id = :'LU_EYE' and kind = 'watch_request'
       and body like '%They wrote: I think I sink.%') = 1
  and (select count(*) from public.email_outbox where user_id = :'LU_ASK' and kind = 'watch_answer'
       and body not like '%hips%') = 1);

-- The weekly challenge.
select public.challenge_week() as week \gset
set role authenticated;
select pg_temp.as_user(:'LU_NEW');
select pg_temp.fails('weekly challenge: it opens after a first practice',
  format('select public.save_challenge(%L, 5, true)', :'week'), 'after your first practice');
select pg_temp.as_user(:'LU_ASK');
select pg_temp.fails('weekly challenge: only this week',
  format('select public.save_challenge(%L, 5, true)', :'week'::date - 7), 'new week');
select pg_temp.fails('weekly challenge: out of ten', format('select public.save_challenge(%L, 11, true)', :'week'),
  'from 0 to 10');
select public.save_challenge(:'week', 7, false);
select public.save_challenge(:'week', 10, true);
select pg_temp.chk('weekly challenge: the first score counts',
  public.challenge_board() -> 'mine' = '{"score": 7, "shown": false}');
select pg_temp.as_user(:'LU_EYE');
select public.save_challenge(:'week', 9, true);
select pg_temp.chk('weekly challenge: a name is on the list only when its player chose that, and everyone is counted',
  public.challenge_board() -> 'list' = '[{"me": true, "name": "Evan E.", "score": 9}]'
  and public.challenge_board() ->> 'players' = '2');
select pg_temp.as_user(:'LU_ASK');
select public.show_challenge(true);
select pg_temp.chk('weekly challenge: they can join the list later, best score first',
  (select jsonb_agg(x ->> 'name') from jsonb_array_elements(public.challenge_board() -> 'list') x)
    = '["Evan E.", "Asa A."]');
select public.show_challenge(false);
select pg_temp.chk('weekly challenge: and leave it again', jsonb_array_length(public.challenge_board() -> 'list') = 1);
select pg_temp.as_user(:'LU_NEW');
select pg_temp.chk('weekly challenge: no names for someone who hasn''t been to a practice',
  public.challenge_board() -> 'list' = '[]' and public.challenge_board() ->> 'can_play' = 'false');

-- Cleanup and closing.
reset role;
insert into public.challenge_scores (week, user_id, score, shown) values (:'week'::date - 7, :'LU_OUT', 8, true),
  (:'week'::date - 70, :'LU_OUT', 8, true);
select pg_temp.chk('level up: the nightly cleanup clears old scores and keeps what someone was told',
  public.prune_old_records() @> '{"challenge_scores": 1, "watch_requests": 0}');
set role authenticated;
select pg_temp.as_user(:'LU_EYE');
select pg_temp.chk('weekly challenge: last week''s best is named', public.challenge_board() -> 'last' = '["Oz O."]');
reset role;
update public.profiles set closed_at = now() where id = :'LU_EYE';
select pg_temp.chk('level up: closing an account takes what they asked, wrote and scored',
  not exists (select 1 from public.watch_requests where :'LU_EYE' in (user_id, watcher_id))
  and not exists (select 1 from public.challenge_scores where user_id = :'LU_EYE'));
rollback;
