-- New-name day (20270105030000): a new name replaces the old one in the activity log, on rosters and on voting lists.
begin;
\set NW_A 'f9000000-0000-0000-0000-000000000001'
\set NW_B 'f9000000-0000-0000-0000-000000000002'
\set NW_P 'f9000000-0000-0000-0000-000000000011'
insert into auth.users (id, email, raw_user_meta_data) values (:'NW_A', 'nw_a@x.com',
    '{"full_name":"Old O''Name (Jr.)"}'),
  (:'NW_B', 'nw_b@x.com', '{"full_name":"Ada Admin"}');
update public.profiles set role = 'admin' where id = :'NW_B';
update public.profiles set first_name = 'Old', last_name = 'O''Name (Jr.)' where id = :'NW_A';
insert into public.practices (id, title, starts_at, ends_at)
  values (:'NW_P', 'Name Pool', now() + interval '3 days', now() + interval '74 hours');
update public.settings set roster_names = 'signed_in';
select public.log_action(:'NW_B', 'test', :'NW_A', null, 'Marked Old O''Name (Jr.) paid at Old Pool');
select public.log_action(:'NW_A', 'test', :'NW_B', null, 'Checked in Ada Admin');
select public.log_action(:'NW_B', 'test_host', :'NW_B', null, 'Made Old O''Name (Jr.) the host for Ada Admin');
select public.log_action(:'NW_B', 'test_other', :'NW_B', null, 'Checked in MacOld O''Name (Jr.)');
-- Saved voting lists come with 20270104030000. A stand-in with the same columns is used until that is here.
create table if not exists public.voting_lists (id uuid primary key default gen_random_uuid(), meeting text not null,
  held_on date not null, voters integer not null, quorum integer not null, quorum_pct integer not null,
  rules jsonb not null);
create table if not exists public.voting_list_members (id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.voting_lists(id), user_id uuid, place integer not null, name text not null,
  membership text not null, paused boolean not null, can_vote boolean not null, missing text[] not null default '{}');
insert into public.voting_lists (meeting, held_on, voters, quorum, quorum_pct, rules)
  values ('Name meeting', current_date, 1, 1, 40, '{}') returning id as nw_list \gset
insert into public.voting_list_members (list_id, user_id, place, name, membership, paused, can_vote, missing) values
  (:'nw_list', :'NW_A', 1, 'Old O''Name (Jr.)', 'Full', false, false, '{usa_water_polo}'),
  (:'nw_list', :'NW_B', 2, 'Ada Admin', 'Full', false, true, '{}');
insert into teamup.customers (email, name, linked_user) values ('nw_a@x.com', 'Old O''Name', :'NW_A'),
  ('nw_c@x.com', 'Cy Unlinked', null);
insert into teamup.attendances (email, customer_name, starts_at, status, role, practice_id)
  select e, 'x', now() + interval '3 days', 'registered', 'field', :'NW_P'
  from unnest(array['nw_a@x.com', 'nw_c@x.com']) e;
update public.profiles set first_name = 'Sam', last_name = 'N\1ew' where id = :'NW_A';
select pg_temp.chk('new name: the activity log uses it, and only the name changes',
  (select summary = 'Marked Sam N\1ew paid at Old Pool' and subject_name = 'Sam N\1ew' and actor_name = 'Ada Admin'
   from public.activity_log where subject_user = :'NW_A' and action = 'test'));
select pg_temp.chk('new name: also for what the player did as staff, leaving others alone',
  (select summary = 'Checked in Ada Admin' and subject_name = 'Ada Admin' and actor_name = 'Sam N\1ew'
   from public.activity_log where actor = :'NW_A' and action = 'test'));
select pg_temp.chk('new name: also in an entry about someone else that names the player, and only as a whole name',
  (select array_agg(summary order by action) = array['Made Sam N\1ew the host for Ada Admin',
    'Checked in MacOld O''Name (Jr.)'] from public.activity_log where action in ('test_host', 'test_other')));
select pg_temp.chk('new name: a saved voting list uses it, and keeps who could vote and why',
  (select array_agg(name || ' ' || can_vote || ' ' || missing::text order by place)
    = array['Sam N\1ew false {usa_water_polo}', 'Ada Admin true {}']
   from public.voting_list_members where list_id = :'nw_list'));
select pg_temp.as_user(:'NW_B');
set role authenticated;
select pg_temp.chk('new name: rosters use it for a linked TeamUp booking, and TeamUp''s name for anyone else',
  (select array_agg(display_name order by display_name) = array['Cy U. (TeamUp)', 'Sam N. (TeamUp)']
   from public.practice_roster where practice_id = :'NW_P'));
reset role;
rollback;
