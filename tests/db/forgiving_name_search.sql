-- Searches for a player that forgive a typo (20270107070000): name_is_close, and the three searches that use it.
begin;
\set FS_ADMIN 91b80000-0000-0000-0000-0000000000a1
\set FS_ANNA 91b80000-0000-0000-0000-0000000000a2
\set FS_ANNE 91b80000-0000-0000-0000-0000000000a3
\set FS_JOSE 91b80000-0000-0000-0000-0000000000a4
\set FS_GONE 91b80000-0000-0000-0000-0000000000a5
\set FS_PR 91b80000-0000-0000-0000-0000000000b1
\set FS_T 91b80000-0000-0000-0000-0000000000c1
select pg_temp.acct(:'FS_ADMIN', 'Quorra', 'Zebedee', date '1990-01-01');
select pg_temp.acct(:'FS_ANNA', 'Annalise', 'Quimbleton', date '1990-01-01');
select pg_temp.acct(:'FS_ANNE', 'Annelise', 'Quimbleton', date '1990-01-01');
select pg_temp.acct(:'FS_JOSE', 'José', 'O''Quillan', date '1990-01-01');
select pg_temp.acct(:'FS_GONE', 'Annalisa', 'Quimbleton', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'FS_ADMIN';
update public.profiles set closed_at = now() where id = :'FS_GONE';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'FS_PR', 'Search pool', now() + interval '1 day', now() + interval '26 hours', 0);

select pg_temp.chk('name search: ' || typed || case when want then ' is close to ' else ' is not close to ' end || first
    || ' ' || last, public.name_is_close(typed, first, last) = want)
from (values
  ('jonathon', 'Jonathan', 'Reyes', true), ('jonthan', 'Jonathan', 'Reyes', true),
  ('jonnathan', 'Jonathan', 'Reyes', true), ('jonahtan', 'Jonathan', 'Reyes', true),
  ('JONTHAN rey', 'Jonathan', 'Reyes', true), ('jose', 'José', 'Núñez', true), ('nunes', 'José', 'Núñez', true),
  ('jnthn', 'Jonathan', 'Reyes', false), ('jonathon smith', 'Jonathan', 'Reyes', false), ('ryes', 'Al', 'Reyes', true),
  ('bo', 'Jo', 'Reyes', false), ('ron', 'Rob', 'Reyes', false), ('jonath0n', 'Jonathan', 'Reyes', false),
  ('jonathon@example.com', 'Jonathan', 'Reyes', false), (' - ', 'Jonathan', 'Reyes', false),
  ('jonathon', null, null, false)) x(typed, first, last, want);

set local role authenticated;
select pg_temp.as_user(:'FS_ADMIN');
select pg_temp.chk('name search: at check-in, an exact match comes alone',
  (select array_agg(id) from public.staff_find_players('annalise')) = array[:'FS_ANNA'::uuid]);
select pg_temp.chk('name search: at check-in, a typo finds everyone it is close to, but no closed account',
  (select array_agg(id order by first_name) from public.staff_find_players('annilise quimb'))
    = array[:'FS_ANNA'::uuid, :'FS_ANNE']);
select pg_temp.chk('name search: adding a walk-in works the same way',
  (select array_agg(id) from public.coach_find_walk_in_players(:'FS_PR', 'annalise')) = array[:'FS_ANNA'::uuid]
  and (select array_agg(id) from public.coach_find_walk_in_players(:'FS_PR', 'jose o''quilan'))
    = array[:'FS_JOSE'::uuid]
  and not exists (select 1 from public.coach_find_walk_in_players(:'FS_PR', 'zzyzx')));
select pg_temp.chk('name search: so does adding someone to a tournament',
  (select array_agg(id) from public.coach_find_tournament_players(:'FS_T', 'annelise')) = array[:'FS_ANNE'::uuid]
  and (select array_agg(id) from public.coach_find_tournament_players(:'FS_T', 'quilan')) = array[:'FS_JOSE'::uuid]);
select pg_temp.as_user(:'FS_ANNA');
select pg_temp.fails('name search: a player still cannot look people up',
  'select * from public.staff_find_players(''annilise'')', 'Coaches and admins only');
reset role;
rollback;
