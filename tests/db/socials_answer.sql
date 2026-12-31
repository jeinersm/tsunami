-- ---- Injured players and socials (20270106231000) ----
\i supabase/migrations/20270106231000_injured_socials.sql
begin;
\set SO_COACH 'd5000000-0000-0000-0000-000000000001'
\set SO_A 'd5000000-0000-0000-0000-000000000002'
select pg_temp.acct(:'SO_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'SO_A', 'Ari', 'Away', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'SO_COACH';
insert into public.practices (id, title, starts_at, ends_at) values
  ('d5000000-0000-0000-0000-000000000011', 'Social Pool', now() - interval '40 days', now() - interval '40 days'
    + interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  ('d5000000-0000-0000-0000-000000000011', :'SO_A', 'field', 'confirmed', 'free');
insert into public.player_contacts (user_id, contacted_by, contacted_at)
  values (:'SO_A', :'SO_COACH', now() - interval '1 day');
set role authenticated;
select pg_temp.as_user(:'SO_A');
select pg_temp.fails('socials: only asked after saying they are injured', 'select public.answer_socials(true)',
  'injured first');
select public.answer_check_in('injured');
select public.answer_socials(true);
select pg_temp.chk('socials: the answer is saved and in their data', public.my_check_in() ->> 'socials' = 'true'
  and public.my_data() #>> '{check_ins,0,wants_socials}' = 'true');
select pg_temp.as_user(:'SO_COACH');
select pg_temp.chk('socials: coaches see it in the list', (select r.wants_socials
  from public.coach_checkin_radar() r where r.user_id = :'SO_A'));
select pg_temp.as_user(:'SO_A');
select public.answer_check_in('soon');
select pg_temp.chk('socials: another answer clears it', public.my_check_in() -> 'socials' = 'null');
rollback;
select pg_temp.fails('socials: signed out, there is nothing to answer', 'select public.answer_socials(true)',
  'permission denied', 'anon');
