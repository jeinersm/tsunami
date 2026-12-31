-- The good-neighbor note on a practice (20270106011000).
begin;
\set NN_A 'f8000000-0000-0000-0000-000000000001'
\set NN_B 'f8000000-0000-0000-0000-000000000002'
\set NN_P 'f8000000-0000-0000-0000-000000000011'
insert into auth.users (id, email, raw_user_meta_data) values (:'NN_A', 'nn_a@x.com', '{"full_name":"Ada Admin"}'),
  (:'NN_B', 'nn_b@x.com', '{"full_name":"Bo Buddy"}');
update public.profiles set role = 'admin' where id = :'NN_A';
insert into public.practices (id, title, starts_at, ends_at)
  values (:'NN_P', 'Neighbor Pool', now() + interval '3 days', now() + interval '74 hours');
select pg_temp.chk('neighbor note: empty until someone writes one',
  (select neighbor_note = '' from public.practices where id = :'NN_P'));
set role authenticated;
select pg_temp.as_user(:'NN_B');
update public.practices set neighbor_note = 'Not mine to write' where id = :'NN_P';
select pg_temp.chk('neighbor note: players cannot write it',
  (select neighbor_note = '' from public.practices where id = :'NN_P'));
select pg_temp.as_user(:'NN_A');
update public.practices set neighbor_note = 'Please tighten the lane lines after practice.' where id = :'NN_P';
select pg_temp.as_user(:'NN_B');
select pg_temp.chk('neighbor note: players read it',
  (select neighbor_note = 'Please tighten the lane lines after practice.' from public.practices where id = :'NN_P'));
select pg_temp.as_user(:'NN_A');
update public.practices set neighbor_note = '' where id = :'NN_P';
reset role;
select pg_temp.chk('neighbor note: each change is in the activity log',
  (select count(*) = 2 and bool_and(actor = :'NN_A') from public.activity_log
   where practice_id = :'NN_P' and summary like '%the good-neighbor note for%'));
select pg_temp.fails('neighbor note: one line', format('update public.practices set neighbor_note = %L where id = %L',
  E'Two\nlines', :'NN_P'), 'practices_neighbor_note_check', 'postgres');
select pg_temp.fails('neighbor note: at most 160 characters',
  format('update public.practices set neighbor_note = %L where id = %L', repeat('a', 161), :'NN_P'),
  'practices_neighbor_note_check', 'postgres');
rollback;
