\i supabase/migrations/20270105210000_reusable_plans.sql

begin;
select gen_random_uuid() as rp_coach, gen_random_uuid() as rp_new, gen_random_uuid() as rp_soon,
  gen_random_uuid() as rp_next, gen_random_uuid() as rp_old, gen_random_uuid() as rp_empty \gset
select pg_temp.acct(:'rp_coach', 'Rae', 'Coach', date '1990-01-01');
select pg_temp.acct(:'rp_new', 'Nia', 'New', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'rp_coach';
insert into public.practices (id, title, starts_at, ends_at, cancelled) values
  (:'rp_soon', 'Reuse pool', now() + interval '1 day', now() + interval '26 hours', false),
  (:'rp_next', 'Reuse pool', now() + interval '8 days', now() + interval '194 hours', false),
  (:'rp_old', 'Reuse pool', now() - interval '60 days', now() - interval '1438 hours', true),
  (:'rp_empty', 'Reuse pool', now() - interval '30 days', now() - interval '718 hours', false);
\set RP_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}'
set local role authenticated;
select pg_temp.as_user(:'rp_coach');
select public.coach_save_play('Reuse wheel', 'steps', :'RP_BODY') as rp_play \gset
select public.coach_save_play('Reuse gone', 'steps', :'RP_BODY') as rp_gone \gset

select public.coach_save_plan(:'rp_soon', jsonb_build_object('plays', jsonb_build_array(:'rp_play'),
  'sets', '["rec-warm-up", "drill-3s"]'::jsonb,
  'minutes', jsonb_build_object('rec-warm-up', 15, :'rp_play', 20, 'drill-counter', 10)));
select pg_temp.chk('reusable plans: each part keeps its time, and a time for something not in the plan is dropped',
  public.my_plays() #> array['sessions', :'rp_soon', 'minutes']
    = jsonb_build_object('rec-warm-up', 15, :'rp_play', 20));
select public.coach_save_plan(:'rp_soon', '{"sets": ["drill-3s"]}');
select pg_temp.chk('reusable plans: a set that leaves the plan takes its time with it, and the play keeps its own',
  public.my_plays() #> array['sessions', :'rp_soon', 'minutes'] = jsonb_build_object(:'rp_play', 20));
select pg_temp.fails('reusable plans: a part takes at least a minute', format('select public.coach_save_plan(%L, %L)',
  :'rp_soon', '{"minutes": {"drill-3s": 0}}'), '1 to 180 minutes');
select pg_temp.fails('reusable plans: ...in whole minutes', format('select public.coach_save_plan(%L, %L)',
  :'rp_soon', '{"minutes": {"drill-3s": 7.5}}'), '1 to 180 minutes');
select pg_temp.fails('reusable plans: ...as a number', format('select public.coach_save_plan(%L, %L)',
  :'rp_soon', '{"minutes": {"drill-3s": "10"}}'), '1 to 180 minutes');
select pg_temp.fails('reusable plans: ...up to 180', format('select public.coach_save_plan(%L, %L)',
  :'rp_soon', '{"minutes": {"drill-3s": 181}}'), '1 to 180 minutes');
select pg_temp.fails('reusable plans: the times come by part', format('select public.coach_save_plan(%L, %L)',
  :'rp_soon', '{"minutes": [10]}'), 'Couldn''t read that plan');

select public.coach_save_plan(:'rp_old', jsonb_build_object('plays', jsonb_build_array(:'rp_gone', :'rp_play'),
  'skills', '["rec-passing"]'::jsonb, 'note', 'Bring both caps.', 'minutes', jsonb_build_object(:'rp_play', 25)));
select public.coach_remove_play(:'rp_gone');
create temp table rp_others as select x from jsonb_array_elements(public.coach_other_plans(:'rp_next')) x
  where x ->> 'title' = 'Reuse pool';
select pg_temp.chk('reusable plans: a coach can copy from any practice with a plan, the newest first',
  (select array_agg(x ->> 'id') from rp_others) = array[:'rp_soon', :'rp_old']);
select pg_temp.chk('reusable plans: a canceled practice''s plan comes whole, without a play removed since',
  (select x -> 'plays' = jsonb_build_array(:'rp_play') and x -> 'skills' = '["rec-passing"]' and x -> 'sets' = '[]'
     and x ->> 'note' = 'Bring both caps.' and x -> 'minutes' = jsonb_build_object(:'rp_play', 25)
   from rp_others where x ->> 'id' = :'rp_old'));
select pg_temp.chk('reusable plans: a practice isn''t offered its own plan',
  not exists (select 1 from jsonb_array_elements(public.coach_other_plans(:'rp_soon')) x
    where x ->> 'id' = :'rp_soon'));

select public.coach_save_plan(:'rp_next', jsonb_build_object('plays', jsonb_build_array(:'rp_play'),
  'minutes', jsonb_build_object(:'rp_play', 30)));
select pg_temp.chk('reusable plans: a plan that is only plays has times too',
  public.my_plays() #> array['sessions', :'rp_next', 'minutes'] = jsonb_build_object(:'rp_play', 30));
select pg_temp.as_user(:'rp_new');
select pg_temp.chk('reusable plans: someone who can''t see the plays doesn''t get their times',
  public.my_plays() #> array['sessions', :'rp_soon', 'minutes'] = '{}');
select pg_temp.chk('reusable plans: ...or a plan that is only plays',
  not public.my_plays() -> 'sessions' ? :'rp_next');
select pg_temp.fails('reusable plans: players can''t list them',
  format('select public.coach_other_plans(%L)', :'rp_next'), 'Coaches only');
reset role;
select set_config('tsunami.feature_switch', 'on', true);
update public.settings set features = features || '{"practice_plans": false}' where id = 1;
select set_config('tsunami.feature_switch', '', true);
select pg_temp.as_user(:'rp_coach');
select pg_temp.chk('reusable plans: switched off, there is nothing to copy',
  public.coach_other_plans(:'rp_next') = '[]');
rollback;
