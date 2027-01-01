-- Past teams in Practice history: your team's name and who was on it (20270107230000).
begin;
\set PT_COACH f9300000-0000-0000-0000-000000000001
\set PT_A f9300000-0000-0000-0000-000000000002
\set PT_B f9300000-0000-0000-0000-000000000003
\set PT_C f9300000-0000-0000-0000-000000000004
\set PT_D f9300000-0000-0000-0000-000000000005
\set PT_P f9300000-0000-0000-0000-000000000011
select pg_temp.acct(:'PT_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'PT_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'PT_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'PT_C', 'Casey', 'Cole', date '1990-01-01');
select pg_temp.acct(:'PT_D', 'Devon', 'Dale', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PT_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'PT_P', 'MLK Pool', now() + interval '1 hour', now() + interval '3 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'PT_P', u::uuid, 'field', 'confirmed', 'free' from unnest(array[:'PT_A', :'PT_B', :'PT_C', :'PT_D']) u;
create function pg_temp.pt_set(p_color text, variadic p_who uuid[]) returns integer language sql security definer as $$
  select public.staff_set_teams((select jsonb_object_agg(id, p_color) from public.signups
    where practice_id = 'f9300000-0000-0000-0000-000000000011' and user_id = any (p_who)), null,
    '{"blue": " The Blue Names ", "white": "The White Names"}') $$;

select pg_temp.as_user(:'PT_COACH');
select pg_temp.pt_set('blue', :'PT_A', :'PT_B', :'PT_C');
select pg_temp.pt_set('white', :'PT_D');
select pg_temp.as_user(:'PT_A');
select pg_temp.chk('past teams: nothing shows before the practice', public.my_past_teams() = '[]');
reset role;
update public.practices set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour'
  where id = :'PT_P';
update public.settings set roster_names = 'signed_in' where id = 1;
select pg_temp.as_user(:'PT_A');
set role authenticated;
select pg_temp.chk('past teams: a player sees their team, its name and their teammates',
  jsonb_array_length(public.my_past_teams()) = 1
  and public.my_past_teams() -> 0 @> '{"venue": "MLK Pool", "team": "blue", "name": "The Blue Names"}'
  and public.my_past_teams() #> '{0,with}' = '["Blair B.", "Casey C."]');
select pg_temp.chk('past teams: Download my data has the team too',
  public.my_data() -> 'signups' @> '[{"team": "blue", "team_name": "The Blue Names"}]');
reset role;
update public.signups set no_show = true where practice_id = :'PT_P' and user_id = :'PT_B';
update public.profiles set closed_at = now() where id = :'PT_C';
select pg_temp.chk('past teams: no-shows and closed accounts are left out',
  public.my_past_teams() #> '{0,with}' = '[]');
select pg_temp.as_user(:'PT_B');
select pg_temp.chk('past teams: a no-show has no team that day', public.my_past_teams() = '[]');
reset role;
update public.settings set roster_names = 'numbers' where id = 1;
select pg_temp.as_user(:'PT_A');
select pg_temp.chk('past teams: someone who cannot see the roster still sees their own team, with no names',
  public.my_past_teams() #>> '{0,name}' = 'The Blue Names' and public.my_past_teams() #> '{0,with}' = 'null');
select pg_temp.as_user(:'PT_COACH');
select public.staff_set_teams(jsonb_build_object(id, null)) from public.signups
  where practice_id = :'PT_P' and user_id = :'PT_A';
select pg_temp.chk('past teams: taking someone off a team clears its name',
  (select team is null and team_name is null from public.signups where practice_id = :'PT_P' and user_id = :'PT_A'));
select pg_temp.as_user(null);
select pg_temp.fails('past teams: signed out, there is nothing to read', 'select public.my_past_teams()',
  'Sign in first');
rollback;
