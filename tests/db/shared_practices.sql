-- ---- Practices two teammates have been to together (20270106015000) ----
\i supabase/migrations/20270106015000_shared_practices.sql
begin;
\set SP_A '5a000000-0000-0000-0000-000000000001'
\set SP_B '5a000000-0000-0000-0000-000000000002'
\set SP_C '5a000000-0000-0000-0000-000000000003'
select pg_temp.acct(:'SP_A', 'Ana', 'Able', date '1990-01-01');
select pg_temp.acct(:'SP_B', 'Bo', 'Best', date '1990-01-01');
select pg_temp.acct(:'SP_C', 'Cy', 'Cole', date '1990-01-01');
insert into teamup.customers (email, name, linked_user) values
  ('ana-sp@x.com', 'Ana Able', :'SP_A'), ('bo-sp@x.com', 'Bo Best', :'SP_B');
create function pg_temp.shares(p_user uuid, p_ago interval default '0') returns jsonb language sql as $$
  select public.shared_practices_for(p_user, now() - p_ago) $$;
create function pg_temp.together(p_ago interval, p_who uuid[], p_no_show uuid default null,
  p_kind text default 'practice')
  returns uuid language sql as $$
  with p as (insert into public.practices (title, starts_at, ends_at, kind, name, fee_cents)
    values ('Shared Pool', now() - p_ago, now() - p_ago + interval '1 hour', p_kind,
      case p_kind when 'event' then 'Party' else '' end, 0) returning id),
  s as (insert into public.signups (practice_id, user_id, role, status, paid_via, no_show)
    select p.id, u, 'field', 'confirmed', 'free', u is not distinct from p_no_show from p, unnest(p_who) u)
  select id from p $$;

-- Six in the app, two in TeamUp, one with Ana in the app and Bo in TeamUp, and one yesterday: ten.
select pg_temp.together(n * interval '7 days', array[:'SP_A', :'SP_B']::uuid[]) from generate_series(2, 7) n;
insert into teamup.attendances (email, status, starts_at, venue) values
  ('ana-sp@x.com', 'Attended', now() - interval '2 years', 'MLK Pool'),
  ('bo-sp@x.com', 'Attended', now() - interval '2 years', 'MLK Pool'),
  ('ana-sp@x.com', 'Attended', now() - interval '1 year', 'MLK Pool'),
  ('bo-sp@x.com', 'Attended', now() - interval '1 year', 'MLK Pool');
insert into teamup.attendances (email, status, starts_at, venue, practice_id)
  select 'bo-sp@x.com', 'Attended', now() - interval '60 days', 'MLK Pool',
    pg_temp.together(interval '60 days', array[:'SP_A']::uuid[]);
-- None of these count: a no-show, an event, two pools at the same hour, a TeamUp no-show.
select pg_temp.together(interval '61 days', array[:'SP_A', :'SP_B']::uuid[], :'SP_B');
select pg_temp.together(interval '62 days', array[:'SP_A', :'SP_B']::uuid[], null, 'event');
insert into teamup.attendances (email, status, starts_at, venue) values
  ('ana-sp@x.com', 'Attended', now() - interval '500 days', 'MLK Pool'),
  ('bo-sp@x.com', 'Attended', now() - interval '500 days', 'Balboa Pool'),
  ('ana-sp@x.com', 'Attended', now() - interval '501 days', 'MLK Pool'),
  ('bo-sp@x.com', 'No Show', now() - interval '501 days', 'MLK Pool');
-- Nor does a no-show on a TeamUp booking carried over into the app, where TeamUp's own row still says registered.
with carried as (
  select pg_temp.together(interval '63 days', array[:'SP_A', :'SP_B']::uuid[], :'SP_B') as id
), marked as (
  insert into teamup.attendances (email, status, starts_at, venue, practice_id)
    select 'bo-sp@x.com', 'registered', now() - interval '63 days', 'MLK Pool', id from carried returning practice_id
) select practice_id from marked;
update public.signups set from_teamup = true where user_id = :'SP_B' and no_show and practice_id in
  (select practice_id from teamup.attendances where email = 'bo-sp@x.com' and status = 'registered');
select pg_temp.together(interval '1 day', array[:'SP_A', :'SP_B']::uuid[]);

select pg_temp.as_user(:'SP_A');
select pg_temp.chk('shared practices: off until each player turns it on',
  public.my_season() -> 'shared' = 'null' and public.my_season() -> 'shared_on' = 'false');
select public.set_my_shared_practices(true);
select pg_temp.chk('shared practices: one player turning it on shows nothing to either',
  public.my_season() -> 'shared_on' = 'true' and pg_temp.shares(:'SP_A') is null and pg_temp.shares(:'SP_B') is null);
select pg_temp.as_user(:'SP_B');
select public.set_my_shared_practices(true);
select pg_temp.chk('shared practices: with both on, each sees the other at ten, app and TeamUp together',
  public.my_season() -> 'shared' = '{"name": "Ana A.", "practices": 10}'
  and pg_temp.shares(:'SP_A') = '{"name": "Bo B.", "practices": 10}');
select pg_temp.chk('shared practices: nobody else sees it', pg_temp.shares(:'SP_C') is null);
select pg_temp.chk('shared practices: only for the seven days after',
  public.shared_practices_for(:'SP_A', now() + interval '5 days') is not null
  and public.shared_practices_for(:'SP_A', now() + interval '7 days') is null);
select pg_temp.chk('shared practices: not before the tenth', pg_temp.shares(:'SP_A', '2 days') is null);

update public.settings set roster_names = 'numbers';
select pg_temp.chk('shared practices: no names while rosters show only numbers',
  public.my_season() -> 'shared' is null);
update public.settings set roster_names = 'been';
select public.set_my_season_notes(false);
select pg_temp.chk('shared practices: turning milestones off hides them from both',
  public.my_season() = '{"on": false}' and pg_temp.shares(:'SP_A') is null);
select pg_temp.fails('shared practices: can''t be turned on while milestones are off',
  'select public.set_my_shared_practices(true)', 'Turn on milestones first');
select public.set_my_season_notes(true);

select pg_temp.together(interval '3 hours', array[:'SP_A', :'SP_B']::uuid[]);
select pg_temp.chk('shared practices: gone after the eleventh', pg_temp.shares(:'SP_A') is null);

set local role authenticated;
select pg_temp.fails('shared practices: nobody can ask for someone else''s',
  format('select public.shared_practices_for(%L, now())', :'SP_A'), 'permission denied');
select pg_temp.fails('shared practices: nobody can see who turned it on',
  'select shared_practices_on from public.profiles', 'permission denied');
reset role;
select public.close_account(:'SP_B');
select pg_temp.chk('shared practices: closing an account turns it off',
  (select not shared_practices_on from public.profiles where id = :'SP_B'));
select pg_temp.as_user(null);
select pg_temp.fails('shared practices: signed out, there is nothing to switch',
  'select public.set_my_shared_practices(true)', 'Sign in first');
rollback;
