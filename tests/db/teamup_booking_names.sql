-- A booking carried over from TeamUp (20270107180000): players see the name once that person has an account here.
begin;
\set TN_ADMIN 'fa000000-0000-0000-0000-000000000001'
\set TN_PAL 'fa000000-0000-0000-0000-000000000002'
\set TN_JOINED 'fa000000-0000-0000-0000-000000000003'
\set TN_BLANK 'fa000000-0000-0000-0000-000000000004'
\set TN_P 'fa000000-0000-0000-0000-000000000011'
insert into auth.users (id, email, raw_user_meta_data) values
  (:'TN_ADMIN', 'tn_admin@x.com', '{"full_name":"Ada Admin"}'),
  (:'TN_PAL', 'tn_pal@x.com', '{"full_name":"Pat Pal"}'),
  (:'TN_JOINED', 'tn_joined@x.com', '{"full_name":"Jo Joined"}'),
  (:'TN_BLANK', 'tn_blank@x.com', '{}');
update public.profiles set role = 'admin' where id = :'TN_ADMIN';
update public.profiles set first_name = '', last_name = '' where id = :'TN_BLANK';
insert into public.practices (id, title, starts_at, ends_at)
  values (:'TN_P', 'TeamUp Pool', now() + interval '3 days', now() + interval '74 hours');
update public.settings set roster_names = 'signed_in';
insert into teamup.customers (email, name, linked_user) values ('tn_joined@x.com', 'Jordan Teamup', :'TN_JOINED'),
  ('tn_blank@x.com', 'Blair Teamup', :'TN_BLANK'), ('tn_cy@x.com', 'Cy Unlinked', null),
  ('tn_di@x.com', 'Di Unlinked', null);
insert into teamup.attendances (email, customer_name, starts_at, status, role, practice_id)
  select e, 'x', now() + interval '3 days', 'registered', 'field', :'TN_P'
  from unnest(array['tn_joined@x.com', 'tn_blank@x.com', 'tn_cy@x.com', 'tn_di@x.com']) e;
create function pg_temp.tn_names() returns text language sql as $$
  select string_agg(display_name, ', ' order by display_name) from public.practice_roster
  where practice_id = 'fa000000-0000-0000-0000-000000000011' $$;
create function pg_temp.tn_card() returns text language sql as $$
  select string_agg(distinct x ->> 'display_name', ', ') from
  public.practice_card_summaries(array['fa000000-0000-0000-0000-000000000011'::uuid]) c,
  jsonb_array_elements(c.preview) x
  where x ->> 'display_name' ~ 'Unlinked|Cy|Di|Blair|Jordan' $$;
grant execute on function pg_temp.tn_names(), pg_temp.tn_card() to authenticated;

set role authenticated;
select pg_temp.as_user(:'TN_PAL');
select pg_temp.chk('TeamUp bookings: a player sees the name of someone who has joined, and each other booking'
    ' without one',
  pg_temp.tn_names() = 'Jo J. (TeamUp), TeamUp booking, TeamUp booking, TeamUp booking');
select pg_temp.chk('TeamUp bookings: ...and so does the practice''s card', pg_temp.tn_card() is null);
select pg_temp.as_user(:'TN_ADMIN');
select pg_temp.chk('TeamUp bookings: staff see every name, for check-in',
  pg_temp.tn_names() = 'Blair T. (TeamUp), Cy U. (TeamUp), Di U. (TeamUp), Jo J. (TeamUp)');
reset role;
rollback;
