-- Past practice plans (20270107040000): who can search them, and what is left out.
begin;
\set PP_COACH 91a80000-0000-0000-0000-0000000000a1
\set PP_WAS 91a80000-0000-0000-0000-0000000000a2
\set PP_NEW 91a80000-0000-0000-0000-0000000000a3
\set PP_JUNE 91a80000-0000-0000-0000-0000000000b1
\set PP_LAST 91a80000-0000-0000-0000-0000000000b2
\set PP_NOW 91a80000-0000-0000-0000-0000000000b3
\set PP_SOON 91a80000-0000-0000-0000-0000000000b4
\set PP_OFF 91a80000-0000-0000-0000-0000000000b5
\set PP_BARE 91a80000-0000-0000-0000-0000000000b6
select pg_temp.acct(:'PP_COACH', 'Quill', 'Leader', date '1990-01-01');
select pg_temp.acct(:'PP_WAS', 'Wren', 'Was', date '1990-01-01');
select pg_temp.acct(:'PP_NEW', 'Nico', 'New', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PP_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents, lead_user_id) values
  (:'PP_JUNE', 'Archive pool', now() - interval '200 days', now() - interval '4798 hours', 0, :'PP_COACH'),
  (:'PP_LAST', 'Archive pool', now() - interval '3 days', now() - interval '70 hours', 0, null),
  (:'PP_NOW', 'Archive pool', now() - interval '1 hour', now() + interval '1 hour', 0, null),
  (:'PP_SOON', 'Archive pool', now() + interval '1 day', now() + interval '26 hours', 0, null),
  (:'PP_OFF', 'Archive pool', now() - interval '9 days', now() - interval '214 hours', 0, null),
  (:'PP_BARE', 'Archive pool', now() - interval '12 days', now() - interval '286 hours', 0, null);
insert into public.venues (name, address, deck_notes) values ('Archive pool', '1 Deep End', 'Door code 4411');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'PP_LAST', :'PP_WAS', 'field', 'confirmed', 'free'), (:'PP_SOON', :'PP_NEW', 'field', 'confirmed', 'free');
\set PP_BODY '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}'

set local role authenticated;
select pg_temp.as_user(:'PP_COACH');
select public.coach_save_play('Archive wheel', 'steps', :'PP_BODY') as pp_play \gset
select public.coach_save_play('Archive gone', 'steps', :'PP_BODY') as pp_gone \gset
select public.coach_save_plan(:'PP_JUNE', jsonb_build_object('plays', jsonb_build_array(:'pp_gone', :'pp_play'),
  'sets', '["drill-3s", "rec-warm-up"]'::jsonb, 'skills', '["rec-passing"]'::jsonb, 'note', 'Bring both caps.',
  'minutes', jsonb_build_object('drill-3s', 15, :'pp_play', 20, :'pp_gone', 10)));
select public.coach_save_plan_times(:'PP_JUNE', '{"drill-3s": 0, "rec-warm-up": 33}');
select public.coach_save_plan(:'PP_LAST', jsonb_build_object('plays', jsonb_build_array(:'pp_gone')));
select public.coach_save_plan(x::uuid, '{"note": "Not yet"}') from unnest(array[:'PP_NOW', :'PP_SOON', :'PP_OFF']) x;
reset role;
update public.practices set cancelled = true where id = :'PP_OFF';
set local role authenticated;

select pg_temp.as_user(:'PP_WAS');
create temp table pp as select public.past_practice_plans() as all_, x as plan
  from jsonb_array_elements(public.past_practice_plans() -> 'plans') x where x ->> 'title' = 'Archive pool';
select pg_temp.chk('past plans: a player who has been to a practice sees the ones that are over, the newest first, and '
    'not one that is on, coming up, canceled or empty',
  (select array_agg(plan ->> 'id') from pp) = array[:'PP_LAST', :'PP_JUNE']);
select pg_temp.chk('past plans: a plan comes with its skills, sets, plays, note and planned minutes, in order',
  (select plan -> 'plays' = jsonb_build_array(:'pp_gone', :'pp_play') and plan -> 'sets' = '["drill-3s", "rec-warm-up"]'
     and plan -> 'skills' = '["rec-passing"]' and plan ->> 'note' = 'Bring both caps.'
     and plan -> 'minutes' = jsonb_build_object('drill-3s', 15, :'pp_play', 20, :'pp_gone', 10)
   from pp where plan ->> 'id' = :'PP_JUNE'));
select pg_temp.chk('past plans: nothing else about the practice comes with it: not who led it or came, the pool''s '
    'notes, or how long the parts took',
  (select array_agg(k order by k) from pp, jsonb_object_keys(plan) k where plan ->> 'id' = :'PP_JUNE')
    = array['id', 'kind', 'minutes', 'name', 'note', 'plays', 'sets', 'skills', 'starts_at', 'title', 'types']
  and (select array_agg(k order by k) from jsonb_object_keys(public.past_practice_plans()) k)
    = array['allowed', 'plans', 'plays', 'skills']
  and public.past_practice_plans()::text !~ 'Quill|Wren|4411');
select pg_temp.fails('past plans: a player still can''t read the table', 'select * from public.practice_plans',
  'permission denied');

select pg_temp.as_user(:'PP_NEW');
select pg_temp.chk('past plans: booked for a first practice is not enough, and says nothing else',
  public.past_practice_plans() = '{"allowed": false, "plans": [], "skills": [], "plays": []}');

select pg_temp.as_user(:'PP_COACH');
select public.coach_remove_play(:'pp_gone');
select pg_temp.chk('past plans: a play removed from the playbook leaves the old plan with its minutes, and a plan with '
    'nothing left isn''t listed',
  (select array_agg(x ->> 'id') = array[:'PP_JUNE'] and bool_and(x -> 'plays' = jsonb_build_array(:'pp_play')
     and x -> 'minutes' = jsonb_build_object('drill-3s', 15, :'pp_play', 20))
   from jsonb_array_elements(public.past_practice_plans() -> 'plans') x where x ->> 'title' = 'Archive pool'));

reset role;
select public.prune_old_records();
select set_config('tsunami.feature_switch', 'on', true);
update public.settings set features = features || '{"practice_plans": false}' where id = 1;
set local role authenticated;
select pg_temp.as_user(:'PP_WAS');
select pg_temp.chk('past plans: switched off, there are none', public.past_practice_plans() -> 'plans' = '[]');
reset role;
update public.settings set features = features || '{"practice_plans": true}' where id = 1;
set local role authenticated;
select pg_temp.chk('past plans: the nightly cleanup keeps them',
  exists (select 1 from jsonb_array_elements(public.past_practice_plans() -> 'plans') x where x ->> 'id' = :'PP_JUNE'));
rollback;
