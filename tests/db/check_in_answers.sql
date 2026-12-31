-- ---- One-tap answers to a check-in (20270106210000) ----
\i supabase/migrations/20270106210000_check_in_answers.sql
begin;
\set CA_COACH 'd2000000-0000-0000-0000-000000000001'
\set CA_A 'd2000000-0000-0000-0000-000000000002'
\set CA_B 'd2000000-0000-0000-0000-000000000003'
select pg_temp.acct(:'CA_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CA_A', 'Ari', 'Away', date '1990-01-01');
select pg_temp.acct(:'CA_B', 'Bo', 'Back', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'CA_COACH';
insert into public.practices (id, title, starts_at, ends_at) values
  ('d2000000-0000-0000-0000-000000000011', 'Answer Pool', now() - interval '40 days', now() - interval '40 days'
    + interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select 'd2000000-0000-0000-0000-000000000011', u::uuid, 'field', 'confirmed', 'free'
  from unnest(array[:'CA_A', :'CA_B']) u;
set role authenticated;
select pg_temp.as_user(:'CA_A');
select pg_temp.chk('check-in answers: nothing to answer until someone writes', public.my_check_in() is null);
select pg_temp.fails('check-in answers: ...so an answer is refused', 'select public.answer_check_in(''soon'')',
  'no message to answer');
select pg_temp.as_user(:'CA_COACH');
select public.staff_mark_contacted(:'CA_A', true);
select pg_temp.as_user(:'CA_A');
select pg_temp.chk('check-in answers: the player sees who wrote',
  public.my_check_in() = '{"from": "Cody C.", "answer": null}');
select pg_temp.fails('check-in answers: only the three answers', 'select public.answer_check_in(''never'')',
  'Choose one of the answers');
select public.answer_check_in('soon');
select public.answer_check_in('injured');
select pg_temp.chk('check-in answers: it is saved, can change and is in their data',
  public.my_check_in() ->> 'answer' = 'injured' and public.my_data() #>> '{check_ins,0,answer}' = 'injured');
select pg_temp.as_user(:'CA_B');
select pg_temp.chk('check-in answers: nobody else sees it as theirs', public.my_check_in() is null);
select pg_temp.as_user(:'CA_COACH');
select pg_temp.chk('check-in answers: coaches see the answer in the list', (select r.answer = 'injured'
  from public.coach_checkin_radar() r where r.user_id = :'CA_A'));
reset role;
select pg_temp.chk('check-in answers: the coach who wrote hears once, without the answer itself',
  (select count(*) = 1 and bool_and(body not ilike '%injur%' and body like '%/#coach/reports%')
   from public.email_outbox where user_id = :'CA_COACH' and kind = 'check_in_answer'));
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  ('d2000000-0000-0000-0000-000000000011', :'CA_COACH', 'field', 'confirmed', 'free');
update public.player_contacts set contacted_at = now() - interval '50 days' where user_id = :'CA_A';
set role authenticated;
select pg_temp.as_user(:'CA_A');
select pg_temp.chk('check-in answers: a message from before their last practice is closed',
  public.my_check_in() is null);
reset role;
delete from public.signups where user_id = :'CA_A';
insert into public.practices (id, title, starts_at, ends_at) values
  ('d2000000-0000-0000-0000-000000000012', 'Answer Pool', now() - interval '60 days', now() - interval '60 days'
    + interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  ('d2000000-0000-0000-0000-000000000012', :'CA_A', 'field', 'confirmed', 'free');
set role authenticated;
select pg_temp.as_user(:'CA_COACH');
select public.staff_mark_contacted(:'CA_A', true);
select pg_temp.chk('check-in answers: the answer stays when a coach writes again', (select r.answer = 'injured'
  from public.coach_checkin_radar() r where r.user_id = :'CA_A'));
reset role;
insert into teamup.customers (email, name, linked_user) values ('ari.away@x.test', 'Ari Away', :'CA_A');
insert into teamup.attendances (email, status, starts_at, venue, class_type)
  values ('ari.away@x.test', 'attended', now() - interval '1 day', 'Answer Pool', 'Practice');
update public.player_contacts set contacted_at = now() - interval '3 days' where user_id = :'CA_A';
set role authenticated;
select pg_temp.as_user(:'CA_A');
select pg_temp.chk('check-in answers: a practice booked in TeamUp closes the message too',
  public.my_check_in() is null);
rollback;
select pg_temp.fails('check-in answers: signed out, there is nothing to see', 'select public.my_check_in()',
  'permission denied', 'anon');
