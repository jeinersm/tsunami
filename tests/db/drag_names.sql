-- Drag names (20261231130000): saved by the player, and on rosters only in the week of Splish.
begin;
\set DN_A 'f6000000-0000-0000-0000-000000000001'
\set DN_B 'f6000000-0000-0000-0000-000000000002'
\set DN_C 'f6000000-0000-0000-0000-000000000003'
\set DN_P 'f6000000-0000-0000-0000-000000000011'
insert into auth.users (id, email, raw_user_meta_data) values (:'DN_A', 'dn_a@x.com', '{"full_name":"Dana Diva"}'),
  (:'DN_B', 'dn_b@x.com', '{"full_name":"Bo Buddy"}');
insert into public.practices (id, title, starts_at, ends_at)
  values (:'DN_P', 'Drag Pool', now() + interval '3 days', now() + interval '74 hours');
insert into public.signups (practice_id, user_id, role, status) values (:'DN_P', :'DN_A', 'field', 'confirmed');
insert into auth.users (id, email, raw_user_meta_data) values (:'DN_C', 'dn_c@x.com', '{"full_name":"Cy Admin"}');
update public.profiles set role = 'admin' where id = :'DN_C';
update public.settings set roster_names = 'signed_in';
select pg_temp.as_user(:'DN_C');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(null);
delete from public.club_events where title ilike '%splish%';
create function pg_temp.drag() returns text language sql as $f$
  select drag_name from public.practice_roster where practice_id = 'f6000000-0000-0000-0000-000000000011' $f$;
grant execute on function pg_temp.drag() to authenticated;

set role authenticated;
select pg_temp.as_user(:'DN_A');
select pg_temp.chk('drag name: saved tidied', public.save_my_drag_name('  Anita   Shower ') = 'Anita Shower');
select pg_temp.chk('drag name: the player reads it on their own profile',
  (select drag_name = 'Anita Shower' from public.my_profile()));
select pg_temp.fails('drag name: at most 40 characters', format('select public.save_my_drag_name(%L)', repeat('a', 41)),
  '40 characters');
select pg_temp.fails('drag name: nobody can read the column', 'select drag_name from public.profiles',
  'permission denied');
select pg_temp.fails('drag name: nobody can write it past the function',
  'update public.profiles set drag_name = ''x''', 'permission denied');
select pg_temp.as_user(:'DN_B');
select pg_temp.chk('drag name: not on rosters without a show', pg_temp.drag() is null);
reset role;

insert into public.club_events (kind, title, starts_at, ends_at) values ('social', 'Splish 2027',
  (public.pacific_today() + 7 + time '20:00') at time zone 'America/Los_Angeles',
  (public.pacific_today() + 7 + time '23:00') at time zone 'America/Los_Angeles');
set role authenticated;
select pg_temp.chk('drag name: not a week before the show', pg_temp.drag() is null);
reset role;
update public.club_events set starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day'
  where title = 'Splish 2027';
set role authenticated;
select pg_temp.chk('drag name: teammates see it in the week of the show', pg_temp.drag() = 'Anita Shower');
reset role;
update public.settings set roster_names = 'numbers';
set role authenticated;
select pg_temp.chk('drag name: hidden wherever the player''s name is',
  not exists (select 1 from public.practice_roster where practice_id = :'DN_P'));
reset role;
update public.settings set roster_names = 'signed_in';
select pg_temp.as_user(:'DN_C');
select public.coach_set_features('{"club_events": false}');
select pg_temp.as_user(:'DN_B');
set role authenticated;
select pg_temp.chk('drag name: not while Club events is off', pg_temp.drag() is null);
reset role;
select pg_temp.as_user(:'DN_C');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(:'DN_B');
update public.club_events set cancelled_at = now() where title = 'Splish 2027';
set role authenticated;
select pg_temp.chk('drag name: not when the show is canceled', pg_temp.drag() is null);
reset role;
update public.club_events set cancelled_at = null, starts_at = now() - interval '3 hours',
  ends_at = now() - interval '1 minute' where title = 'Splish 2027';
set role authenticated;
select pg_temp.chk('drag name: gone once the show is over', pg_temp.drag() is null);
select pg_temp.as_user(:'DN_A');
select public.save_my_drag_name(' ');
select pg_temp.chk('drag name: saving nothing clears it', (select drag_name is null from public.my_profile()));
select public.save_my_drag_name('Anita Shower');
reset role;
select pg_temp.as_user(null);
update public.profiles set closed_at = now() where id = :'DN_A';
select pg_temp.chk('drag name: closing the account forgets it',
  (select drag_name is null from public.profiles where id = :'DN_A'));
rollback;
