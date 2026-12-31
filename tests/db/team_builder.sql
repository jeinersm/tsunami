-- ---- The team builder (20270107110000) ----
begin;
\set TB_COACH f9900000-0000-0000-0000-000000000001
\set TB_A f9900000-0000-0000-0000-000000000002
\set TB_B f9900000-0000-0000-0000-000000000003
\set TB_C f9900000-0000-0000-0000-000000000004
\set TB_NOW f9900000-0000-0000-0000-000000000011
\set TB_LAST f9900000-0000-0000-0000-000000000012
\set TB_OLD f9900000-0000-0000-0000-000000000013
select pg_temp.acct(:'TB_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TB_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'TB_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'TB_C', 'Cam', 'Chen', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TB_COACH';
insert into public.player_cohorts (user_id, cohort) values (:'TB_A', 'C');
insert into public.practices (id, title, starts_at, ends_at) values
  (:'TB_NOW', 'MLK Pool', now() + interval '1 day', now() + interval '26 hours'),
  (:'TB_LAST', 'MLK Pool', now() - interval '6 days', now() - interval '142 hours'),
  (:'TB_OLD', 'MLK Pool', now() - interval '70 days', now() - interval '1678 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select p, u, 'field', 'confirmed', 'free'
  from unnest(array[:'TB_NOW', :'TB_LAST', :'TB_OLD']::uuid[]) p, unnest(array[:'TB_A', :'TB_B', :'TB_C']::uuid[]) u;
update public.signups set team = 'blue' where practice_id in (:'TB_LAST', :'TB_OLD');
update public.signups set team = 'white' where practice_id = :'TB_LAST' and user_id = :'TB_C';

set role authenticated;
select pg_temp.as_user(:'TB_A');
select pg_temp.chk('team builder: a player starts with nothing chosen, and isn''t told their cohort',
  public.my_positions() = '{"set": false, "hole_d": false, "lefty": false, "goal": false, "welcome": false}');
select public.save_my_positions(true, false, true, true, false);
select pg_temp.chk('team builder: a player''s own answers are saved',
  public.my_positions() = '{"set": true, "hole_d": false, "lefty": true, "goal": true, "welcome": false}');
select pg_temp.chk('team builder: they are in the player''s own data',
  public.my_data() -> 'positions' = public.my_positions());
select pg_temp.fails('team builder: players cannot see who has played together',
  format('select public.staff_team_hints(%L)', :'TB_NOW'), 'Coaches and admins only');
select pg_temp.as_user(:'TB_B');
select pg_temp.chk('team builder: one player''s answers don''t show as another''s',
  not (public.my_positions() ->> 'set')::boolean);
select public.save_my_positions(false, false, false, false, true);
select pg_temp.as_user(:'TB_COACH');
select pg_temp.chk('team builder: who can play goal, who offered to help, and who shared a team in the last 60 days',
  public.staff_team_hints(:'TB_NOW') = jsonb_build_object('goal', jsonb_build_array(:'TB_A'),
    'welcome', jsonb_build_array(:'TB_B'), 'met', jsonb_build_array(jsonb_build_array(:'TB_A', :'TB_B', 1))));
select public.coach_set_positions(:'TB_A', false, true, false);
select pg_temp.as_user(:'TB_A');
select pg_temp.chk('team builder: marking a position by hand keeps the player''s other answers',
  public.my_positions() = '{"set": false, "hole_d": true, "lefty": false, "goal": true, "welcome": false}');
reset role;
select pg_temp.chk('team builder: and saving positions keeps the cohort',
  (select cohort = 'C' from public.player_cohorts where user_id = :'TB_A'));
update public.signups set no_show = true where practice_id = :'TB_LAST' and user_id = :'TB_B';
select pg_temp.as_user(:'TB_COACH');
select pg_temp.chk('team builder: someone who didn''t come didn''t play together',
  public.staff_team_hints(:'TB_NOW') -> 'met' = '[]');
rollback;
