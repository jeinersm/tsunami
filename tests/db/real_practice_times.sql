\i supabase/migrations/20270106180000_real_practice_times.sql

begin;
select gen_random_uuid() as pt_coach, gen_random_uuid() as pt_player, gen_random_uuid() as pt_done,
  gen_random_uuid() as pt_plays, gen_random_uuid() as pt_next, gen_random_uuid() as pt_off \gset
select pg_temp.acct(:'pt_coach', 'Tia', 'Timer', date '1990-01-01');
select pg_temp.acct(:'pt_player', 'Pat', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'pt_coach';
insert into public.practices (id, title, starts_at, ends_at, cancelled) values
  (:'pt_done', 'Timed pool', now() - interval '5 days', now() - interval '118 hours', false),
  (:'pt_plays', 'Timed pool', now() - interval '1 hour', now() + interval '1 hour', false),
  (:'pt_next', 'Timed pool', now() + interval '2 days', now() + interval '50 hours', false),
  (:'pt_off', 'Timed pool', now() - interval '3 days', now() - interval '70 hours', true);
\set PT_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}'
set local role authenticated;
select pg_temp.as_user(:'pt_coach');
select public.coach_save_play('Timed wheel', 'steps', :'PT_BODY') as pt_play \gset
select public.coach_save_plan(:'pt_done', jsonb_build_object('plays', jsonb_build_array(:'pt_play'),
  'sets', '["rec-warm-up", "drill-3s", "drill-monkey"]'::jsonb,
  'minutes', jsonb_build_object('rec-warm-up', 15, 'drill-3s', 10, :'pt_play', 20)));
select public.coach_save_plan(:'pt_plays', jsonb_build_object('plays', jsonb_build_array(:'pt_play')));
select public.coach_save_plan(:'pt_next', '{"sets": ["drill-3s"]}');
select public.coach_save_plan(:'pt_off', '{"sets": ["drill-3s"]}');

select pg_temp.chk('plan times: a coach reads the whole plan days later, with nothing marked yet',
  (select t -> 'sets' = '["rec-warm-up", "drill-3s", "drill-monkey"]' and t -> 'took' = '{}'
     and t #>> '{plays,0,title}' = 'Timed wheel' and t #> '{minutes,drill-3s}' = '10'
   from public.coach_plan_times(:'pt_done') t));
select public.coach_save_plan_times(:'pt_done', jsonb_build_object('rec-warm-up', 25, 'drill-3s', 0,
  'drill-monkey', 12, 'drill-counter', 9));
select pg_temp.chk('plan times: they are saved, without anything that isn''t in the plan',
  public.coach_plan_times(:'pt_done') -> 'took' = '{"rec-warm-up": 25, "drill-3s": 0, "drill-monkey": 12}');
create temp table pt_copy as select x from jsonb_array_elements(public.coach_other_plans(:'pt_next')) x
  where x ->> 'id' = :'pt_done';
select pg_temp.chk('plan times: a copy has the times parts took, and the planned time of the rest',
  (select x -> 'minutes' = jsonb_build_object('rec-warm-up', 25, 'drill-3s', 10, 'drill-monkey', 12, :'pt_play', 20)
     and x -> 'skipped' = '["drill-3s"]' and (x ->> 'timed')::boolean from pt_copy));
select pg_temp.chk('plan times: a plan nobody marked says so',
  (select not (x ->> 'timed')::boolean and x -> 'skipped' = '[]'
   from jsonb_array_elements(public.coach_other_plans(:'pt_next')) x where x ->> 'id' = :'pt_plays'));
select public.coach_save_plan_times(:'pt_plays', jsonb_build_object(:'pt_play', 35));
select pg_temp.chk('plan times: a plan that is only plays can be marked during practice',
  public.coach_plan_times(:'pt_plays') -> 'took' = jsonb_build_object(:'pt_play', 35));
select public.coach_save_plan(:'pt_done', '{"note": "Good one."}');
select pg_temp.chk('plan times: editing the plan keeps them',
  public.coach_plan_times(:'pt_done') #> '{took,rec-warm-up}' = '25');

select pg_temp.fails('plan times: not before practice starts',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_next', '{"drill-3s": 10}'), 'once practice starts');
select pg_temp.fails('plan times: not for a canceled practice',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_off', '{"drill-3s": 10}'), 'was canceled');
select pg_temp.fails('plan times: up to 180 minutes',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '{"drill-3s": 181}'), '180 minutes');
select pg_temp.fails('plan times: whole minutes',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '{"drill-3s": 7.5}'), '180 minutes');
select pg_temp.fails('plan times: something in the plan has to be marked',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '{"drill-counter": 9}'), 'at least one part');
select pg_temp.fails('plan times: they come by part',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '[10]'), 'Couldn''t read those times');

select pg_temp.as_user(:'pt_player');
select pg_temp.fails('plan times: players can''t read them',
  format('select public.coach_plan_times(%L)', :'pt_done'), 'Coaches only');
select pg_temp.fails('plan times: or mark them',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '{"drill-3s": 10}'), 'Coaches only');
reset role;
select set_config('tsunami.feature_switch', 'on', true);
update public.settings set features = features || '{"practice_plans": false}' where id = 1;
select set_config('tsunami.feature_switch', '', true);
set local role authenticated;
select pg_temp.as_user(:'pt_coach');
select pg_temp.chk('plan times: switched off, there is nothing to mark', public.coach_plan_times(:'pt_done') is null);
select pg_temp.fails('plan times: ...or save',
  format('select public.coach_save_plan_times(%L, %L)', :'pt_done', '{"drill-3s": 10}'), 'Practice plans are off');
rollback;
