-- ---- Fixes from the bug hunt of December 30, 2026 (20270104050000) ----
\i supabase/migrations/20270104050000_bug_hunt_fixes.sql
begin;
\set BH_ADMIN 'c1000000-0000-0000-0000-000000000001'
create function pg_temp.bh(n int) returns uuid language sql immutable as $$
  select ('c1000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.bp(n int) returns uuid language sql immutable as $$
  select ('c1000000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
select pg_temp.acct(:'BH_ADMIN', 'Ada', 'Admin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'BH_ADMIN';
select pg_temp.acct(pg_temp.bh(n), 'Hunter', 'Bug' || n, date '1990-01-01') from generate_series(1, 9) n;
update public.profiles set usaw_number = '55600' || right(id::text, 2) where id in (
  select pg_temp.bh(n) from generate_series(1, 9) n);
insert into public.agreement_acceptances (user_id, agreement_id)
  select pg_temp.bh(n), a.id from generate_series(1, 9) n, public.current_agreements a on conflict do nothing;
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values (pg_temp.bp(90), 'Hunt Monthly', 6000, 'month', 1, 8);

-- TeamUp practices, as the import saves them. One was carried over as a signup, which a coach marked a no-show.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
  (pg_temp.bp(1), 'Hunt Pool', timestamptz '2025-05-01 19:00-07', timestamptz '2025-05-01 21:00-07', 20, 2, 1500);
insert into teamup.customers (email, name, linked_user) values
  ('bh1@x.com', 'Hunter Bug1', pg_temp.bh(1)), ('bh2@x.com', 'Hunter Bug2', pg_temp.bh(2)),
  ('bh3@x.com', 'Hunter Bug3', pg_temp.bh(3));
insert into teamup.attendances (email, status, starts_at, venue)
  select 'bh1@x.com', 'attended', timestamptz '2025-05-10 19:00-07' + n * interval '1 day', 'Hunt Pool'
  from generate_series(1, 12) n;
insert into teamup.attendances (email, status, starts_at, venue)
  select 'bh2@x.com', 'attended', timestamptz '2025-05-10 19:00-07' + n * interval '1 day', 'Hunt Pool'
  from generate_series(1, 3) n;
insert into teamup.attendances (email, status, starts_at, venue, practice_id, role) values
  ('bh3@x.com', 'registered', timestamptz '2025-05-01 19:00-07', 'Hunt Pool', pg_temp.bp(1), 'field');
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup, no_show) values
  (pg_temp.bp(1), pg_temp.bh(3), 'field', 'confirmed', 'teamup', true, true);
update public.profiles set season_match_on = true where id in (pg_temp.bh(1), pg_temp.bh(2));
select public.season_for(pg_temp.bh(1), timestamptz '2025-12-20 12:00-08') -> 'recap' as recap \gset
select pg_temp.chk('bug hunt: practices from TeamUp count in the season rank',
  (:'recap'::jsonb ->> 'practices')::int = 12 and (:'recap'::jsonb ->> 'rank')::int = 1);
select pg_temp.chk('bug hunt: ...and in the match', (:'recap'::jsonb #>> '{match,shared_days}')::int = 3);
select pg_temp.chk('bug hunt: ...and in how many practices someone came to',
  public.practices_attended(pg_temp.bh(1), timestamptz '2025-06-30 12:00-07') = 12);
select pg_temp.chk('bug hunt: a carried-over booking marked a no-show is not a practice they came to',
  public.practices_attended(pg_temp.bh(3), timestamptz '2025-06-30 12:00-07') = 0
  and public.first_practice_at(pg_temp.bh(3)) is null and public.new_player_stage(pg_temp.bh(3)) = 'applied');

-- Someone whose card failed: Stripe keeps trying it, so nothing may replace that subscription.
insert into public.memberships (user_id, plan_id, status, stripe_subscription_id, past_due_since, current_period_end)
  values (pg_temp.bh(4), pg_temp.bp(90), 'past_due', 'sub_bh', now() - interval '3 days', now() + interval '20 days');
select pg_temp.as_user(:'BH_ADMIN');
select pg_temp.fails('bug hunt: Complimentary waits until a late subscription is canceled',
  format('select public.coach_set_complimentary(%L, true, null)', pg_temp.bh(4)), 'Cancel the subscription in Stripe');
update public.memberships set status = 'canceled' where user_id = pg_temp.bh(4);
select public.coach_set_complimentary(pg_temp.bh(4), true, 'Aid');
select pg_temp.chk('bug hunt: ...then it can be given', (select source = 'coach' and status = 'active'
  from public.memberships where user_id = pg_temp.bh(4)));

-- Closing an account.
insert into public.account_credit (user_id, cents, reason, note) values (pg_temp.bh(5), 2500, 'added', 'test');
insert into public.memberships (user_id, plan_id, status, stripe_subscription_id, current_period_end)
  values (pg_temp.bh(5), pg_temp.bp(90), 'trialing', 'sub_bh5', now() + interval '20 days');
select pg_temp.chk('bug hunt: closing an account warns about account credit and a paused membership',
  public.account_closing(pg_temp.bh(5)) ->> 'warnings' like '%Hunt Monthly membership ends now%'
  and public.account_closing(pg_temp.bh(5)) ->> 'warnings' like '%Your $25 of account credit will be lost.%');

-- The public schedule, with both field spots booked in TeamUp by people who have no account here.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
  (pg_temp.bp(2), 'Hunt Pool', now() + interval '3 days', now() + interval '74 hours', 2, 1, 1500),
  (pg_temp.bp(3), 'Hunt Pool', now() + interval '4 days', now() + interval '98 hours', 1, 1, 1500),
  (pg_temp.bp(4), 'Hunt Pool', now() + interval '5 days', now() + interval '122 hours', 5, 1, 1500);
insert into teamup.customers (email, name) values ('bh-a@x.com', 'A A'), ('bh-b@x.com', 'B B');
insert into teamup.attendances (email, status, starts_at, venue, practice_id, role)
  select e, 'registered', now() + interval '3 days', 'Hunt Pool', pg_temp.bp(2), 'field'
  from unnest(array['bh-a@x.com', 'bh-b@x.com']) e;
select pg_temp.chk('bug hunt: visitors see spots booked in TeamUp as taken',
  (select field_taken = 2 and goalie_taken = 0 from public.public_schedule() where id = pg_temp.bp(2)));

-- The waitlist: marked paid at the going price, and changing roles into a free spot.
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (pg_temp.bp(3), pg_temp.bh(1), 'field', 'confirmed', 'manual');
insert into public.signups (practice_id, user_id, role, status) values
  (pg_temp.bp(3), pg_temp.bh(6), 'field', 'waitlist'), (pg_temp.bp(4), pg_temp.bh(7), 'field', 'waitlist');
select pg_temp.as_user(pg_temp.bh(6)::text);
select pg_temp.chk('bug hunt: changing roles on the waitlist takes a free spot in the other role',
  (select role = 'goalie' and status = 'pending' and amount_cents = 1500 from public.switch_role(
    (select id from public.signups where user_id = pg_temp.bh(6)))));
select pg_temp.as_user(:'BH_ADMIN');
select public.coach_mark_paid((select id from public.signups where user_id = pg_temp.bh(7)));
select pg_temp.chk('bug hunt: a waitlisted player marked paid is recorded at the price', (select status = 'confirmed'
  and paid_via = 'manual' and amount_cents = 1500 from public.signups where user_id = pg_temp.bh(7)));

-- A pool closure reaches someone who is still paying.
select pg_temp.as_user(pg_temp.bh(8)::text);
select pg_temp.chk('bug hunt: they hold a spot to pay for',
  (public.claim_spot(pg_temp.bp(4), 'field')).status = 'pending');
select pg_temp.as_user(:'BH_ADMIN');
select public.coach_crisis_cancel_practice(pg_temp.bp(4), p_publish => false);
select pg_temp.chk('bug hunt: a pool closure also emails someone midway through paying', exists (
  select 1 from public.email_outbox where user_id = pg_temp.bh(8) and kind = 'pool_closure')
  and public.staff_pool_closure_checklist(pg_temp.bp(4)) @> '{"players_to_tell": 2}');

-- Adding dates again after one was canceled.
insert into public.venues (id, name, address) values (pg_temp.bp(80), 'Hunt Bulk Pool', '1 Pool St');
insert into public.practices (title, starts_at, ends_at, cancelled) values
  ('Hunt Bulk Pool', timestamptz '2099-03-03 19:00-08', timestamptz '2099-03-03 21:00-08', true);
select public.coach_add_practices(pg_temp.bp(80), '19:00', '21:00', 10, 2, null, null, null, array[date '2099-03-03'])
  as bulk \gset
select pg_temp.chk('bug hunt: picking a date whose practice was canceled offers it again',
  (:'bulk'::jsonb ->> 'ready')::boolean and (:'bulk'::jsonb #>> '{rows,0,canceled}')::boolean
  and not (:'bulk'::jsonb #>> '{rows,0,existing}')::boolean);
select pg_temp.chk('bug hunt: ...and adds it', (public.coach_add_practices(pg_temp.bp(80), '19:00', '21:00', 10, 2,
  null, null, null, array[date '2099-03-03'], :'bulk'::jsonb ->> 'token') ->> 'count')::int = 1);
update public.practices set cancelled = true where title = 'Hunt Bulk Pool';
select pg_temp.chk('bug hunt: a weekly range leaves canceled dates canceled',
  (select (r #>> '{rows,0,existing}')::boolean and (r #>> '{rows,0,canceled}')::boolean and not (r ->> 'ready')::boolean
   from public.coach_add_practices(pg_temp.bp(80), '19:00', '21:00', 10, 2, '2099-03-03', '2099-03-03', array[2],
     null) r));

-- An admin's pause says how many spots the member still has in that time.
insert into public.memberships (user_id, plan_id, status, current_period_end)
  values (pg_temp.bh(9), pg_temp.bp(90), 'active', now() + interval '25 days');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (pg_temp.bp(2), pg_temp.bh(9), 'goalie', 'confirmed', 'membership');
select pg_temp.chk('bug hunt: an admin pausing a member hears about the spot they still have',
  (public.coach_save_pause(pg_temp.bh(9), (now() at time zone 'America/Los_Angeles')::date,
    (now() at time zone 'America/Los_Angeles')::date + 14, 'Injury') ->> 'still_booked')::int = 1);
select pg_temp.as_user(pg_temp.bh(8)::text);
select pg_temp.fails('bug hunt: the money report says it is for admins',
  'select * from public.coach_money_report(''2030-01-01'', ''2030-12-31'')', 'Admins only');
select pg_temp.fails('bug hunt: ...and a roster download says coaches and admins',
  $$select public.staff_log_export('roster')$$, 'Coaches and admins only');
select pg_temp.as_user(null);
rollback;
