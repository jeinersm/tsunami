-- ---- A letter for visiting players (20270106220000) ----
\i supabase/migrations/20270106220000_visitor_letters.sql
begin;
\set VL_COACH 'd3000000-0000-0000-0000-000000000001'
\set VL_PLAYER 'd3000000-0000-0000-0000-000000000002'
\set VL_P 'd3000000-0000-0000-0000-000000000011'
\set VL_OLD 'd3000000-0000-0000-0000-000000000012'
\set VL_ASK 'd3000000-0000-0000-0000-000000000013'
select pg_temp.acct(:'VL_COACH', 'Vi', 'Coach', date '1990-01-01');
select pg_temp.acct(:'VL_PLAYER', 'Val', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'VL_COACH';
insert into public.practices (id, title, address, starts_at, ends_at, fee_cents, eligibility) values
  (:'VL_P', 'Letter Pool', '2 Pool St', now() + interval '3 days', now() + interval '3 days 2 hours', 1500, 'everyone'),
  (:'VL_OLD', 'Letter Pool', '', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 1500,
    'everyone'),
  (:'VL_ASK', 'Asked Pool', '', now() + interval '3 days', now() + interval '3 days 2 hours', 1500, 'invite');
set role authenticated;
select pg_temp.as_user(:'VL_PLAYER');
select pg_temp.fails('visitor letter: players can''t write one',
  format('select public.staff_write_visitor_letter(%L, ''Vi'', '''')', :'VL_P'), 'Coaches and admins only');
select pg_temp.as_user(:'VL_COACH');
select pg_temp.fails('visitor letter: it needs a name to look for',
  format('select public.staff_write_visitor_letter(%L, '' '', '''')', :'VL_P'), 'who will meet them');
select pg_temp.fails('visitor letter: not for a practice that is over',
  format('select public.staff_write_visitor_letter(%L, ''Vi'', '''')', :'VL_OLD'), 'upcoming practice');
select pg_temp.fails('visitor letter: not for one a visitor couldn''t book',
  format('select public.staff_write_visitor_letter(%L, ''Vi'', '''')', :'VL_ASK'), 'open to everyone');
select public.staff_write_visitor_letter(:'VL_P', ' Vi, in the red cap ', ' Ring the bell. ') as letter \gset
select pg_temp.fails('visitor letter: nobody reads the table itself', 'select * from public.visitor_letters',
  'permission denied');
select pg_temp.as_user(null);
reset role;
set role anon;
select pg_temp.chk('visitor letter: anyone with the link reads it, signed out',
  public.visitor_letter(:'letter') @> jsonb_build_object('practice_id', :'VL_P', 'title', 'Letter Pool',
    'address', '2 Pool St', 'fee_cents', 1500, 'cancelled', false, 'greeter', 'Vi, in the red cap',
    'note', 'Ring the bell.'));
select pg_temp.chk('visitor letter: a made-up link shows nothing', public.visitor_letter(gen_random_uuid()) is null);
reset role;
-- Changing a name changes it on the letters that were filled in with it, and leaves a typed one alone.
insert into public.visitor_letters (practice_id, greeter, created_by) values (:'VL_P', 'Vi Coach', :'VL_COACH')
  returning id as own_letter \gset
update public.profiles set first_name = 'Violet' where id = :'VL_COACH';
select pg_temp.chk('visitor letter: a new name replaces the old one',
  public.visitor_letter(:'own_letter') ->> 'greeter' = 'Violet Coach');
select pg_temp.chk('visitor letter: a name typed by hand stays',
  public.visitor_letter(:'letter') ->> 'greeter' = 'Vi, in the red cap');
update public.practices set cancelled = true where id = :'VL_P';
select pg_temp.chk('visitor letter: it says when the practice is canceled',
  (public.visitor_letter(:'letter') ->> 'cancelled')::boolean);
update public.practices set starts_at = now() - interval '3 days', ends_at = now() - interval '2 days'
  where id = :'VL_P';
select pg_temp.chk('visitor letter: the link stops working a day after practice',
  public.visitor_letter(:'letter') is null);
update public.profiles set role = 'player' where id = :'VL_COACH';
select public.close_account(:'VL_COACH');
select pg_temp.chk('visitor letter: closing the writer''s account deletes it',
  not exists (select 1 from public.visitor_letters where id = :'letter'));
rollback;
