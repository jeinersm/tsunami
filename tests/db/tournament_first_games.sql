\i supabase/migrations/20270106020000_tournament_first_games.sql

begin;
select gen_random_uuid() as fg_coach, gen_random_uuid() as fg_in, gen_random_uuid() as fg_out,
  public.pacific_today() + 30 as fg_day \gset
select pg_temp.acct(:'fg_coach', 'Flo', 'Coach', date '1990-01-01');
select pg_temp.acct(:'fg_in', 'Ira', 'In', date '1990-01-01');
select pg_temp.acct(:'fg_out', 'Oli', 'Out', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'fg_coach';
set local role authenticated;
select pg_temp.as_user(:'fg_coach');
select public.coach_save_tournament('First game cup', :'fg_day', :'fg_day'::date + 1,
  p_field_cap => 10, p_goalie_cap => 2, p_team_count => 2) as fg_cup \gset
select public.coach_give_tournament_spot(:'fg_cup', :'fg_in', 'field');
select public.coach_set_tournament_teams(:'fg_cup', jsonb_build_object(:'fg_in', 2));
select public.coach_save_first_games(:'fg_cup', jsonb_build_array(
  jsonb_build_object('team', 1, 'at', :'fg_day' || 'T08:00', 'place', ' Pool 1 '),
  jsonb_build_object('team', 2, 'at', :'fg_day' || 'T09:40', 'place', '')));
select pg_temp.chk('first games: a coach sees every team''s, in the pool''s own clock time',
  public.tournament_first_games() -> :'fg_cup' = jsonb_build_object(
    '1', jsonb_build_object('at', :'fg_day' || 'T08:00', 'place', 'Pool 1'),
    '2', jsonb_build_object('at', :'fg_day' || 'T09:40', 'place', '')));
select pg_temp.as_user(:'fg_in');
select pg_temp.chk('first games: a player sees none before the teams are published',
  public.tournament_first_games() = '{}');
select pg_temp.fails('first games: a player can''t set one',
  format('select public.coach_save_first_games(%L, ''[]'')', :'fg_cup'), 'Coaches only');
select pg_temp.fails('first games: ...or read the table', 'select * from public.tournament_first_games',
  'permission denied');
select pg_temp.as_user(:'fg_coach');
select public.coach_publish_tournament_teams(:'fg_cup', true);
select pg_temp.as_user(:'fg_in');
select pg_temp.chk('first games: ...and their own team''s after',
  public.tournament_first_games() -> :'fg_cup' = jsonb_build_object(
    '2', jsonb_build_object('at', :'fg_day' || 'T09:40', 'place', '')));
select pg_temp.as_user(:'fg_out');
select pg_temp.chk('first games: someone who isn''t playing sees none', public.tournament_first_games() = '{}');

select pg_temp.as_user(:'fg_coach');
select pg_temp.fails('first games: the day has to be in the tournament', format(
  'select public.coach_save_first_games(%L, %L)', :'fg_cup',
  jsonb_build_array(jsonb_build_object('team', 1, 'at', (:'fg_day'::date + 2) || 'T08:00'))), 'tournament''s days');
select pg_temp.fails('first games: a time is needed', format('select public.coach_save_first_games(%L, %L)',
  :'fg_cup', jsonb_build_array(jsonb_build_object('team', 1, 'at', :'fg_day'))), 'a date and a time');
select pg_temp.fails('first games: one for each team', format('select public.coach_save_first_games(%L, %L)',
  :'fg_cup', jsonb_build_array(jsonb_build_object('team', 1, 'at', :'fg_day' || 'T08:00'),
    jsonb_build_object('team', 1, 'at', :'fg_day' || 'T09:00'))), 'teams changed');
select pg_temp.fails('first games: no game for a team there isn''t', format(
  'select public.coach_save_first_games(%L, %L)', :'fg_cup',
  jsonb_build_array(jsonb_build_object('team', 3, 'at', :'fg_day' || 'T08:00'))), 'teams changed');
select public.coach_save_tournament('First game cup', :'fg_day'::date + 1, :'fg_day'::date + 1, :'fg_cup',
  p_field_cap => 10, p_goalie_cap => 2);
select pg_temp.chk('first games: once the dates move, a game outside them isn''t shown',
  not public.tournament_first_games() ? :'fg_cup');
select public.coach_save_first_games(:'fg_cup', '[]');
reset role;
select pg_temp.chk('first games: a coach can clear them',
  not exists (select 1 from public.tournament_first_games where tournament_id = :'fg_cup'));
select pg_temp.as_user(null);
rollback;
