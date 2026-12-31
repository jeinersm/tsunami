-- ---- Monthly board summary (20270105110000) ----
\i supabase/migrations/20270105110000_board_summary.sql
begin;
-- March 2002, in a year with nothing else in it. Its own history: Old came in January, New first came in March, twice.
select gen_random_uuid() as bs_admin, gen_random_uuid() as bs_coach, gen_random_uuid() as bs_old,
  gen_random_uuid() as bs_new, gen_random_uuid() as bs_once, gen_random_uuid() as bs_jan, gen_random_uuid() as bs_a,
  gen_random_uuid() as bs_b, gen_random_uuid() as bs_party, gen_random_uuid() as bs_off, gen_random_uuid() as bs_spot
  \gset
select pg_temp.acct(:'bs_admin', 'Board', 'Admin', date '1990-01-01');
select pg_temp.acct(:'bs_coach', 'Board', 'Coach', date '1990-01-01');
select pg_temp.acct(:'bs_old', 'Board', 'Old', date '1970-01-01');
select pg_temp.acct(:'bs_new', 'Board', 'New', date '1970-01-01');
select pg_temp.acct(:'bs_once', 'Board', 'Once', date '1970-01-01');
update public.profiles set role = 'admin' where id = :'bs_admin';
update public.profiles set role = 'coach' where id = :'bs_coach';
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, cancelled) values
  (:'bs_jan', 'Board Pool', '2002-01-10 03:00Z', '2002-01-10 05:00Z', 1500, 'practice', false),
  (:'bs_a', 'Board Pool', '2002-03-06 03:00Z', '2002-03-06 05:00Z', 1500, 'practice', false),
  -- 7 PM Pacific on March 31, already April in UTC.
  (:'bs_b', 'Board Pool', '2002-04-01 03:00Z', '2002-04-01 05:00Z', 1500, 'practice', false),
  (:'bs_party', 'Party', '2002-03-09 03:00Z', '2002-03-09 05:00Z', 0, 'event', false),
  (:'bs_off', 'Board Pool', '2002-03-12 03:00Z', '2002-03-12 05:00Z', 1500, 'practice', true);
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, no_show) values
  (gen_random_uuid(), :'bs_jan', :'bs_old', 'field', 'confirmed', 'membership', 0, false),
  (gen_random_uuid(), :'bs_a', :'bs_old', 'field', 'confirmed', 'membership', 0, false),
  (:'bs_spot', :'bs_a', :'bs_new', 'field', 'confirmed', 'stripe', 1500, false),
  (gen_random_uuid(), :'bs_b', :'bs_new', 'goalie', 'confirmed', 'manual', 1000, false),
  (gen_random_uuid(), :'bs_b', :'bs_once', 'field', 'confirmed', 'membership', 0, false),
  (gen_random_uuid(), :'bs_b', :'bs_old', 'field', 'confirmed', 'membership', 0, true),
  (gen_random_uuid(), :'bs_party', :'bs_admin', 'field', 'confirmed', 'free', 0, false);
insert into public.payments (user_id, signup_id, kind, amount_cents, fee_cents, stripe_id, created_at) values
  (:'bs_new', :'bs_spot', 'drop_in', 1500, 74, 'pi_bs', '2002-03-05 20:00Z'),
  (:'bs_new', :'bs_spot', 'refund', -500, null, 're_bs', '2002-03-07 20:00Z');

create temp table bs_seen (label text, body jsonb);
grant all on bs_seen to authenticated;
select pg_temp.as_user(:'bs_admin');
set local role authenticated;
insert into bs_seen select 'first', public.admin_board_summary('2002-03-01');
select pg_temp.chk('board summary: counts practices, visits and people, without events, no-shows or canceled practices',
  (select body -> 'months' -> 0 @> '{"month":"2002-03-01","through":"2002-03-31","practices":2,"visits":4,"people":3}'
   from bs_seen));
select pg_temp.chk('board summary: new players are those whose first practice was that month, and who came again',
  (select body -> 'months' -> 0 @> '{"new_players":2,"came_again":1}' from bs_seen));
select pg_temp.chk('board summary: money matches the Money report, with payments to coaches apart',
  (select body -> 'months' -> 0 -> 'money' @> '{"gross_cents":1500,"refunds_cents":500,"fees_cents":74,
     "net_cents":926,"coach_cents":1000,"fees_unknown":0,"outside_cents":0,
     "categories":[{"name":"Practices","net_cents":926}]}' from bs_seen));
select pg_temp.chk('board summary: a cost nobody entered is missing',
  (select body -> 'months' -> 0 -> 'costs' = '{"practices":2,"missing":2,"cents":0}' from bs_seen));
select pg_temp.chk('board summary: the month before and the year before come with it',
  (select body -> 'months' -> 1 ->> 'month' = '2002-02-01' and body -> 'months' -> 2 ->> 'month' = '2001-03-01'
     and body ->> 'finished' = 'true' and body ->> 'good_thing' is null from bs_seen));
select pg_temp.chk('board summary: opening it is in the activity log',
  (select count(*) = 1 from public.coach_activity(null, null, 50) where action = 'report_opened'
     and summary = 'Opened the Board summary report, Mar 1, 2002 to Mar 31, 2002'));

select public.admin_save_practice_cost('Board Pool', 'pool', 9000, 'hour', '2002-01-01');
select public.admin_save_practice_cost('Board Pool', 'coach', 2000, 'practice', '2002-01-01');
select public.admin_save_good_thing('2002-03-01', '  Three people played their first scrimmage.  ');
insert into bs_seen select 'second', public.admin_board_summary('2002-03-01');
select pg_temp.chk('board summary: adds up pool and coach costs once they are in',
  (select body -> 'months' -> 0 -> 'costs' = '{"practices":2,"missing":0,"cents":40000}'
   from bs_seen where label = 'second'));
select pg_temp.chk('board summary: keeps the good thing, trimmed',
  (select body ->> 'good_thing' = 'Three people played their first scrimmage.' from bs_seen where label = 'second'));
select public.admin_save_good_thing('2002-03-01', ' ');
select pg_temp.chk('board summary: saving nothing takes the good thing off',
  public.admin_board_summary('2002-03-01') ->> 'good_thing' is null);
select pg_temp.fails('board summary: only whole months', $$select public.admin_board_summary('2002-03-02')$$,
  'Pick a month');
select pg_temp.fails('board summary: no future months',
  $$select public.admin_board_summary((date_trunc('month', now()) + interval '2 months')::date)$$, 'Pick a month');
select pg_temp.fails('board summary: the good thing has a limit',
  $$select public.admin_save_good_thing('2002-03-01', repeat('a', 501))$$, '500 characters');
select pg_temp.fails('board summary: nobody reads the table directly', 'select * from public.board_summary_notes',
  'permission denied');
reset role;

-- Someone only in TeamUp counts too, and a practice only in TeamUp has no costs.
insert into teamup.customers (email, name) values ('bs-teamup@example.invalid', 'Board Teamup');
insert into teamup.attendances (email, starts_at, venue, class_type, role, status) values
  ('bs-teamup@example.invalid', '2002-03-20 03:00Z', 'Board Pool', 'Practice', 'field', 'Attended');
select pg_temp.as_user(:'bs_admin');
set local role authenticated;
select pg_temp.chk('board summary: TeamUp practices count, with their costs missing',
  public.admin_board_summary('2002-03-01') -> 'months' -> 0
    @> '{"practices":3,"visits":5,"people":4,"new_players":3,"costs":{"practices":3,"missing":1}}');
reset role;
select pg_temp.as_user(:'bs_coach');
set local role authenticated;
select pg_temp.fails('board summary: coaches can''t open it', $$select public.admin_board_summary('2002-03-01')$$,
  'Admins only');
select pg_temp.fails('board summary: coaches can''t write the good thing',
  $$select public.admin_save_good_thing('2002-03-01', 'Hi')$$, 'Admins only');
reset role;
rollback;
