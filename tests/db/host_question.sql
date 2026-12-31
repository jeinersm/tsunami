-- ---- Asking the host a week later (20270106232000) ----
\i supabase/migrations/20270106232000_host_question.sql
begin;
create function pg_temp.hq(n int) returns uuid language sql immutable as $$
  select ('d6000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.hq_sent() returns int language sql as $$
  select count(*)::int from public.email_outbox where user_id = pg_temp.hq(1) and kind = 'host_question' $$;
grant execute on function pg_temp.hq(int) to public;
select pg_temp.acct(pg_temp.hq(n), 'Host' || n, 'Asked', date '1990-01-01') from generate_series(1, 6) n;
update public.profiles set role = 'admin' where id = pg_temp.hq(6);
set role authenticated;
select pg_temp.as_user(pg_temp.hq(6)::text);
select public.coach_set_features('{"waitlist_intake": true}');
reset role;
insert into public.practices (id, title, starts_at, ends_at) values
  (pg_temp.hq(11), 'Host Pool', now() - interval '8 days', now() - interval '8 days' + interval '2 hours'),
  (pg_temp.hq(12), 'Host Pool', now() - interval '3 days', now() - interval '3 days' + interval '2 hours'),
  (pg_temp.hq(13), 'Host Pool', now() + interval '3 days', now() + interval '3 days 2 hours'),
  (pg_temp.hq(14), 'Host Pool', now() - interval '40 days', now() - interval '40 days' + interval '2 hours');
-- 2 came once and has a spot, 3 has been back, 4 came three days ago, 5 came long ago.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select pg_temp.hq(p), pg_temp.hq(u), 'field', 'confirmed', 'free'
  from (values (11, 2), (13, 2), (11, 3), (12, 3), (12, 4), (14, 5)) x(p, u);
insert into public.player_intros (user_id, experience, host_id)
  select pg_temp.hq(n), 'new', pg_temp.hq(1) from generate_series(2, 5) n;
select public.queue_host_questions();
select public.queue_host_questions();
select pg_temp.chk('host question: asked once, a week after a first practice they haven''t come back from',
  pg_temp.hq_sent() = 1);
select pg_temp.chk('host question: the email names nobody', not exists (select 1 from public.email_outbox
  where kind = 'host_question' and (subject || body) like '%Host2%'));
set role authenticated;
select pg_temp.as_user(pg_temp.hq(1)::text);
select pg_temp.chk('host question: the host sees who, and that they have a spot',
  jsonb_array_length(public.my_host_questions()) = 1
  and public.my_host_questions() @> jsonb_build_array(jsonb_build_object('user_id', pg_temp.hq(2),
    'name', 'Host2 Asked', 'answer', null))
  and public.my_host_questions() #>> '{0,next_at}' is not null);
select pg_temp.fails('host question: only the answers listed',
  format('select public.answer_host_question(%L, ''maybe'')', pg_temp.hq(2)), 'Choose one of the answers');
select pg_temp.fails('host question: only about someone they were asked about',
  format('select public.answer_host_question(%L, ''yes'')', pg_temp.hq(4)), 'no question to answer');
select public.answer_host_question(pg_temp.hq(2), 'yes');
select pg_temp.chk('host question: the answer is saved',
  public.my_host_questions() #>> '{0,answer}' = 'yes');
select pg_temp.as_user(pg_temp.hq(2)::text);
select pg_temp.chk('host question: the answer is in the new player''s own data', public.my_club_records()::text
  like '%"host_said_coming_back": "yes"%');
select pg_temp.fails('host question: nobody else can answer',
  format('select public.answer_host_question(%L, ''no'')', pg_temp.hq(2)), 'no question to answer');
select pg_temp.as_user(pg_temp.hq(6)::text);
select pg_temp.chk('host question: admins see the answer in the waitlist', exists (
  select 1 from jsonb_array_elements(public.coach_new_players() -> 'people') x
  where x ->> 'user_id' = pg_temp.hq(2)::text and x ->> 'host_answer' = 'yes'));
select public.coach_set_new_player_host(pg_temp.hq(2), pg_temp.hq(3));
select pg_temp.chk('host question: a new host gives their own answer', exists (
  select 1 from jsonb_array_elements(public.coach_new_players() -> 'people') x
  where x ->> 'user_id' = pg_temp.hq(2)::text and x -> 'host_answer' = 'null'));
select public.coach_set_features('{"waitlist_intake": false}');
reset role;
update public.player_intros set host_asked_at = null, host_id = pg_temp.hq(1);
select public.queue_host_questions();
select pg_temp.chk('host question: nothing is sent while the waitlist is off', pg_temp.hq_sent() = 1);
rollback;
select pg_temp.fails('host question: players can''t send it', 'select public.queue_host_questions()',
  'permission denied');
