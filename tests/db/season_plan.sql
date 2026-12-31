\i supabase/migrations/20270105230000_season_plan.sql

begin;
select gen_random_uuid() as sp_coach, gen_random_uuid() as sp_player, gen_random_uuid() as sp_first,
  gen_random_uuid() as sp_last, gen_random_uuid() as sp_off, gen_random_uuid() as sp_past \gset
select pg_temp.acct(:'sp_coach', 'Sky', 'Season', date '1990-01-01');
select pg_temp.acct(:'sp_player', 'Pia', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'sp_coach';
-- 2090 has nothing from other tests. The last practice is on February 28 in San Francisco, and already March in UTC.
insert into public.practices (id, title, kind, name, starts_at, ends_at, cancelled, fee_cents) values
  (:'sp_first', 'Season pool', 'practice', '', '2090-02-07 12:00-08', '2090-02-07 14:00-08', false, 0),
  (:'sp_last', 'Season pool', 'practice', '', '2090-02-28 20:00-08', '2090-02-28 22:00-08', false, 0),
  (:'sp_off', 'Season pool', 'practice', '', '2090-02-14 12:00-08', '2090-02-14 14:00-08', true, 0),
  (gen_random_uuid(), 'Season pool', 'bootcamp', 'Winter camp', '2090-02-10 12:00-08', '2090-02-10 14:00-08', false, 0);
insert into public.tournaments (name, starts_on, ends_on) values ('Season cup', '2090-02-20', '2090-02-22');
set local role authenticated;
select pg_temp.as_user(:'sp_coach');
select public.coach_save_plan(:'sp_first', '{"skills": ["rec-passing", "int-drives"]}');
select public.coach_save_plan(:'sp_last', '{"skills": ["rec-passing"]}');
select public.coach_save_plan(:'sp_off', '{"skills": ["rec-passing"]}');
select public.coach_save_season_month('2090-02-15',
  '{"focus": " Passing ", "skills": ["int-drives", "rec-passing", "int-drives"], "note": " Check legs. "}');
select pg_temp.chk('season plan: a coach plans a month, and the month counts its practices and what they cover',
  (select m = '{"month": "2090-02-01", "focus": "Passing", "skills": ["int-drives", "rec-passing"],
      "note": "Check legs.", "practices": 2, "planned": 2, "covered": {"rec-passing": 2, "int-drives": 1},
      "dates": [{"title": "Winter camp", "starts_on": "2090-02-10", "ends_on": "2090-02-10", "tournament": false},
        {"title": "Season cup", "starts_on": "2090-02-20", "ends_on": "2090-02-22", "tournament": true}]}'::jsonb
   from (select public.coach_season_plan(2090) -> 1 as m) x));
select pg_temp.chk('season plan: a season has twelve months, and an empty one is empty',
  (select jsonb_array_length(y) = 12 and y #>> '{2,practices}' = '0' and y #> '{2,skills}' = '[]'
   from public.coach_season_plan(2090) y));
select public.coach_save_season_month('2090-02-01', '{"focus": "", "skills": [], "note": ""}');
select pg_temp.chk('season plan: a month can be cleared',
  (select m -> 'focus' = '""' and m -> 'skills' = '[]' and m -> 'note' = '""'
   from (select public.coach_season_plan(2090) -> 1 as m) x));
select pg_temp.fails('season plan: up to 6 skills a month', $$select public.coach_save_season_month('2090-02-01',
  jsonb_build_object('focus', '', 'note', '', 'skills', (select jsonb_agg(n::text) from generate_series(1, 7) n)))$$,
  'up to 6 skills');
select pg_temp.fails('season plan: only skills on the checklist', $$select public.coach_save_season_month('2090-02-01',
  '{"focus": "", "note": "", "skills": ["nope"]}')$$, 'Skill not found');
select pg_temp.fails('season plan: a short focus', $$select public.coach_save_season_month('2090-02-01',
  jsonb_build_object('focus', repeat('x', 201), 'note', '', 'skills', '[]'::jsonb))$$, '200 characters');
select pg_temp.fails('season plan: a short note', $$select public.coach_save_season_month('2090-02-01',
  jsonb_build_object('focus', '', 'note', repeat('x', 501), 'skills', '[]'::jsonb))$$, '500 characters');
select pg_temp.fails('season plan: a plan it can read',
  $$select public.coach_save_season_month('2090-02-01', '{"focus": "x"}')$$, 'Couldn''t read that plan');

select pg_temp.as_user(:'sp_player');
select pg_temp.fails('season plan: players can''t read it', 'select public.coach_season_plan(2090)', 'Coaches only');
select pg_temp.fails('season plan: ...or change it',
  $$select public.coach_save_season_month('2090-02-01', '{"focus": "", "skills": [], "note": ""}')$$, 'Coaches only');
select pg_temp.fails('season plan: ...or see how the team rates itself',
  'select * from public.coach_team_skills()', 'Coaches only');
select pg_temp.fails('season plan: ...or read the coaches'' notes',
  'select * from public.season_months', 'permission denied');

-- Five players came last week. Four of them rated one skill, and all five another.
reset role;
insert into public.practices (id, title, starts_at, ends_at) values
  (:'sp_past', 'Season pool', now() - interval '7 days', now() - interval '166 hours');
create temp table sp_people as select gen_random_uuid() as id, n from generate_series(1, 6) n;
select pg_temp.acct(id, 'Rater' || n, 'Season', date '1990-01-01') from sp_people;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'sp_past', id, 'field', 'confirmed', 'free' from sp_people where n <= 5;
delete from public.player_skill_status;
insert into public.player_skill_status (user_id, skill_id, status)
  select id, 'int-drives', case when n = 1 then 'not_yet' when n <= 3 then 'working' else 'comfortable' end
  from sp_people
  union all select id, 'rec-passing', 'not_yet' from sp_people where n <> 1 and n <= 5;
set local role authenticated;
select pg_temp.as_user(:'sp_coach');
select pg_temp.chk('season plan: team ratings count players who came lately, for skills 5 of them have rated',
  (select array_agg(t::text) from public.coach_team_skills() t) = array['(int-drives,1,2,5)']);
rollback;
