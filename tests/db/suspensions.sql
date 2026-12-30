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
