-- ---- Fixes from the fifth bug hunt of December 30, 2026 (20270106024000) ----
begin;
create function pg_temp.fh(n int) returns uuid language sql immutable as $$
  select ('c5000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.fm(n int) returns public.memberships language sql stable as $$
  select * from public.memberships where user_id = pg_temp.fh(n) $$;
select pg_temp.acct(pg_temp.fh(n), 'Fifth', 'Hunt' || n, date '1990-01-01') from generate_series(1, 9) n;
update public.profiles set role = 'admin' where id = pg_temp.fh(9);
insert into public.plans (id, name, amount_cents, interval, interval_count, billing, duration_days, practices_per_month)
  values ('c5000000-0000-0000-0000-000000000901', 'Fifth Annual', 60000, 'year', 1, 'once', 365, 8);
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values ('c5000000-0000-0000-0000-000000000902', 'Fifth Monthly', 6000, 'month', 1, 8);
\set annual '''c5000000-0000-0000-0000-000000000901'''
\set monthly '''c5000000-0000-0000-0000-000000000902'''

-- An old monthly subscription turned back on after Annual was bought to follow it.
select public.apply_subscription(pg_temp.fh(1), null, :monthly, 'sub_fh1', 'active', now() + interval '20 days', true);
select public.record_membership_once(pg_temp.fh(1), null, :annual, 'cs_fh1', 'pi_fh1', 60000, null);
select public.apply_subscription(pg_temp.fh(1), null, :monthly, 'sub_fh1', 'active', now() + interval '20 days', false)
  ->> 'reason' as fh_reason \gset
select pg_temp.chk('fifth hunt: turning an old subscription back on leaves a paid Annual membership alone',
  :'fh_reason' = 'superseded' and (pg_temp.fm(1)).source = 'once'
  and (pg_temp.fm(1)).current_period_end > now() + interval '380 days');
update public.memberships set current_period_end = now() + interval '10 days' where user_id = pg_temp.fh(1);
select public.apply_subscription(pg_temp.fh(1), null, :monthly, 'sub_fh1', 'active', now() + interval '30 days', false);
select pg_temp.chk('fifth hunt: ...and it takes over once a renewal runs longer, with no gap',
  (pg_temp.fm(1)).stripe_subscription_id = 'sub_fh1');
select public.record_membership_once(pg_temp.fh(2), null, :annual, 'cs_fh2', 'pi_fh2', 60000, null);
select public.apply_subscription(pg_temp.fh(2), null, :monthly, 'sub_fh2', 'trialing',
  date_trunc('second', (pg_temp.fm(2)).current_period_end), false);
select pg_temp.chk('fifth hunt: a monthly membership bought to follow Annual is still recorded',
  (pg_temp.fm(2)).stripe_subscription_id = 'sub_fh2');

-- The board summary, in a month with nothing else in it.
select pg_temp.as_user(pg_temp.fh(9)::text);
select public.coach_set_features('{"off_stripe_ledger": true, "superlatives": true}');
insert into public.payments (user_id, kind, amount_cents, fee_cents, stripe_id, created_at)
  values (pg_temp.fh(1), 'drop_in', 1500, 74, 'pi_fh3', '2003-03-05 20:00Z');
insert into public.off_stripe_entries (on_date, amount_cents, source, category) values
  ('2003-03-04', 5000, 'cash', 'fundraising'), ('2003-03-05', 30000, 'check', 'expense'),
  ('2003-03-06', 10000, 'check', 'scholarship_payout');
select pg_temp.chk('fifth hunt: the board summary keeps money paid out apart from money that came in',
  public.board_month('2003-03-01') -> 'money' @> '{"outside_cents": 5000, "outside_out_cents": 40000}');

-- The times a coach marked on a plan that is only plays.
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (pg_temp.fh(50), 'MLK Pool', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 0);
select public.coach_save_play('Fifth wheel', 'steps',
  '{"steps": [{"say": "Go", "at": {"1": [10, 20], "X1": [30, 40]}, "ball": [12, 22], "jobs": {"1": "Go"}}]}')
  as fh_play \gset
select public.coach_save_plan(pg_temp.fh(50), jsonb_build_object('plays', jsonb_build_array(:'fh_play')));
select public.coach_save_plan_times(pg_temp.fh(50), jsonb_build_object(:'fh_play', 35));
select public.coach_save_plan(pg_temp.fh(50), jsonb_build_object('plays', jsonb_build_array(:'fh_play'),
  'sets', '[]'::jsonb, 'skills', '[]'::jsonb, 'note', '', 'minutes', '{}'::jsonb));
select pg_temp.chk('fifth hunt: saving a plan with only plays keeps the times',
  public.coach_plan_times(pg_temp.fh(50)) -> 'took' = jsonb_build_object(:'fh_play', 35));
select public.coach_save_plan(pg_temp.fh(50), '{"plays": []}');
select pg_temp.chk('fifth hunt: ...and a part that leaves the plan loses its time',
  not exists (select 1 from public.practice_plans where practice_id = pg_temp.fh(50)));

-- Superlatives from one season to the next.
-- In 2026 the season before is one the app never had.
alter table public.superlative_seasons drop constraint superlative_seasons_season_check;
delete from public.superlative_seasons;
select extract(year from public.pacific_today())::int
  - case when extract(month from public.pacific_today()) = 1 then 1 else 0 end as fh_season \gset
insert into public.superlative_seasons (season, closes_at, opened_by)
  values (:fh_season - 1, now() + interval '5 days', pg_temp.fh(9));
select public.staff_save_superlatives(public.pacific_today() + 9, array['Best Speedo']);
select pg_temp.chk('fifth hunt: changing a vote that runs past January doesn''t start another one',
  (select count(*) = 1 and max(season) = :fh_season - 1 from public.superlative_seasons));
update public.superlative_seasons set closes_at = now() - interval '300 days', shared_at = now() - interval '290 days';
select pg_temp.chk('fifth hunt: staff can start the next season''s vote after the last one was shared',
  public.superlatives_feed() @> '{"phase": "shared", "can_start": true}');
select public.staff_save_superlatives(public.pacific_today() + 9, array['Best Speedo']);
select pg_temp.chk('fifth hunt: ...as its own season',
  public.superlatives_feed() @> jsonb_build_object('phase', 'open', 'season', :fh_season, 'can_start', false));
rollback;
