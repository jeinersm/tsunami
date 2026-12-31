-- ---- Fixes from the second bug hunt of December 30, 2026 (20270105017000) ----
begin;
create function pg_temp.sh(n int) returns uuid language sql immutable as $$
  select ('c2000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.sp(n int) returns uuid language sql immutable as $$
  select ('c2000000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.sc(n int) returns uuid language sql stable as $$
  select id from teamup.customers where email = 'sh' || n || '@x.com' $$;
create function pg_temp.mem(n int) returns public.memberships language sql stable as $$
  select * from public.memberships where user_id = pg_temp.sh(n) $$;
create function pg_temp.ends_on(n int) returns date language sql stable as $$
  select ((pg_temp.mem(n)).current_period_end at time zone 'America/Los_Angeles')::date $$;
create function pg_temp.pack_left(n int) returns int language sql stable as $$
  select (teamup.entitlements(pg_temp.sc(n)) #>> '{credits,0,count}')::int $$;
select pg_temp.acct(pg_temp.sh(n), 'Second', 'Hunt' || n, date '1990-01-01') from generate_series(1, 13) n;
update public.profiles set role = 'admin' where id = pg_temp.sh(9);
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  select pg_temp.sp(90), 'Second Monthly', 6000, 'month', 1, 8
  where not exists (select 1 from public.plans where billing = 'subscription' and interval = 'month'
    and interval_count = 1 and active);
insert into teamup.customers (email, name) select 'sh' || n || '@x.com', 'Second Hunt' || n
  from generate_series(1, 7) n;
insert into teamup.imports (kind, imported_at) values ('memberships', now());
select pg_temp.as_user(pg_temp.sh(9)::text);

-- A pause on a TeamUp membership.
insert into teamup.memberships (email, membership, type, status, start_date)
  values ('sh1@x.com', 'Monthly', 'recurring', 'active', public.pacific_today() - 10);
select teamup.link(pg_temp.sc(1), pg_temp.sh(1), pg_temp.sh(9));
select pg_temp.ends_on(1) as was \gset
update public.memberships set reminded_at = now() where user_id = pg_temp.sh(1);
select public.coach_save_pause(pg_temp.sh(1), public.pacific_today() + 1, public.pacific_today() + 14, 'x');
select pg_temp.chk('second hunt: a pause that moves the end lets the "ends soon" email go again',
  pg_temp.ends_on(1) = :'was'::date + 14 and (pg_temp.mem(1)).reminded_at is null);
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: days added by a pause survive the next TeamUp upload',
  pg_temp.ends_on(1) = :'was'::date + 14);
select pg_temp.chk('second hunt: ...and TeamUp''s next charge is still on TeamUp''s own date',
  (select teamup_next_charge = :'was'::date and covered_until = :'was'::date + 13
   from public.coach_renewal_handoff() where email = 'sh1@x.com'));
select public.coach_end_pause(id) from public.membership_pauses where user_id = pg_temp.sh(1);
select pg_temp.chk('second hunt: ...and removing the pause takes them back once', pg_temp.ends_on(1) = :'was'::date);
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: ...also after another upload', pg_temp.ends_on(1) = :'was'::date);
-- TeamUp's own end has passed, but paused days are left.
select public.coach_save_pause(pg_temp.sh(1), public.pacific_today() + 1, public.pacific_today() + 14, 'x');
update public.memberships set current_period_end = now() + interval '9 days' where user_id = pg_temp.sh(1);
update teamup.memberships set status = 'expired' where email = 'sh1@x.com';
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: paused days are still theirs after the TeamUp membership ends',
  (pg_temp.mem(1)).status = 'active');
update public.memberships set current_period_end = now() + interval '20 days' where user_id = pg_temp.sh(1);
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: ...but one canceled early in TeamUp still ends here',
  (pg_temp.mem(1)).status = 'canceled');

-- A practice whose time changes after TeamUp players were matched to it.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values (pg_temp.sp(1), 'Second Pool', date_trunc('hour', now()) + interval '45 days',
    date_trunc('hour', now()) + interval '45 days 1 hour', 5, 1, 1500);
insert into teamup.attendances (email, starts_at, class_type, membership, booking_method, status)
  values ('sh2@x.com', date_trunc('hour', now()) + interval '45 days', 'Practice', 'Monthly', 'membership',
    'registered');
select teamup.match_registrations();
select teamup.link(pg_temp.sc(2), pg_temp.sh(2), pg_temp.sh(9));
update public.practices set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day'
  where id = pg_temp.sp(1);
update public.practices set starts_at = starts_at + interval '3 hours', ends_at = ends_at + interval '3 hours'
  where id = pg_temp.sp(1);
-- Another practice added at the old time doesn't take them.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values (pg_temp.sp(2), 'Second Pool', date_trunc('hour', now()) + interval '45 days',
    date_trunc('hour', now()) + interval '45 days 1 hour', 5, 1, 1500);
-- Each upload replaces the TeamUp rows.
delete from teamup.attendances where email = 'sh2@x.com';
insert into teamup.attendances (email, starts_at, class_type, membership, booking_method, status)
  values ('sh2@x.com', date_trunc('hour', now()) + interval '45 days', 'Practice', 'Monthly', 'membership',
    'registered');
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: moving a practice keeps the spots carried over from TeamUp',
  (select array_agg(practice_id) = array[pg_temp.sp(1)] and bool_and(status = 'confirmed') from public.signups
   where user_id = pg_temp.sh(2)));

-- The same pack bought twice.
insert into teamup.memberships (email, membership, type, status, start_date, expiration_date) values
  ('sh3@x.com', '10 Pack', 'pack', 'expired', public.pacific_today() - 300, public.pacific_today() - 100),
  ('sh3@x.com', '10 Pack', 'pack', 'active', public.pacific_today() - 20, public.pacific_today() + 100),
  ('sh4@x.com', '10 Pack', 'pack', 'active', public.pacific_today() - 30, public.pacific_today() + 100),
  ('sh4@x.com', '10 Pack', 'pack', 'active', public.pacific_today() - 20, public.pacific_today() + 120),
  ('sh5@x.com', '10 Pack', 'pack', 'used', public.pacific_today() - 90, public.pacific_today() + 10),
  ('sh5@x.com', '10 Pack', 'pack', 'active', public.pacific_today() - 20, public.pacific_today() + 100);
insert into teamup.attendances (email, starts_at, class_type, membership, booking_method, status)
  select x.email, now() - make_interval(days => x.from_day + i), 'Practice', '10 Pack', 'pack', 'attended'
  from (values ('sh3@x.com', 150, 10), ('sh3@x.com', 0, 3), ('sh4@x.com', 0, 12), ('sh5@x.com', 40, 8),
    ('sh5@x.com', 0, 3)) x (email, from_day, n), generate_series(1, x.n) i;
select pg_temp.chk('second hunt: a new pack isn''t charged for an old one''s sessions', pg_temp.pack_left(3) = 7);
select pg_temp.chk('second hunt: two packs at once are added up and listed once', pg_temp.pack_left(4) = 8
  and jsonb_array_length(teamup.entitlements(pg_temp.sc(4)) -> 'credits') = 1);
select pg_temp.chk('second hunt: the old pack''s last sessions are used before the new one''s',
  pg_temp.pack_left(5) = 9);

-- Complimentary from TeamUp, ended by a coach.
insert into teamup.memberships (email, membership, type, status, start_date) values
  ('sh6@x.com', 'Complimentary', 'recurring', 'active', public.pacific_today() - 10),
  ('sh7@x.com', 'Monthly', 'recurring', 'active', public.pacific_today() - 10);
select teamup.link(pg_temp.sc(6), pg_temp.sh(6), pg_temp.sh(9));
select public.coach_set_complimentary(pg_temp.sh(6), false, 'x');
select public.coach_teamup_sync();
select pg_temp.chk('second hunt: a Complimentary membership a coach ended stays ended',
  (pg_temp.mem(6)).status = 'canceled');

-- Already bought Annual here.
select teamup.link(pg_temp.sc(7), pg_temp.sh(7), pg_temp.sh(9));
select public.record_membership_once(pg_temp.sh(7), null,
  (select id from public.plans where billing = 'once' order by sort limit 1), 'cs_sh7', 'pi_sh7', 60000, null);
select pg_temp.chk('second hunt: the renewal list knows they already have a membership here',
  (select action like '%they already have%' and billing_owner = 'Tsunami' and not needs_attention
   from public.coach_renewal_handoff() where email = 'sh7@x.com'));

-- Complimentary while a payment page is open.
insert into public.recurring_checkouts (user_id, plan_id, terms, params)
  select pg_temp.sh(8), id, '{}', '{}' from public.plans where billing = 'subscription' order by sort limit 1;
select pg_temp.fails('second hunt: Complimentary waits while a membership payment page is open',
  format('select public.coach_set_complimentary(%L, true, null)', pg_temp.sh(8)), 'payment page open');
update public.recurring_checkouts set expires_at = extract(epoch from now())::bigint - 1 where user_id = pg_temp.sh(8);
select public.coach_set_complimentary(pg_temp.sh(8), true, null);
select pg_temp.chk('second hunt: ...until it expires', (pg_temp.mem(8)).status = 'active');

-- Tournaments. 10 pays and drops out after the refund date; the goalie, 11, moves to the open field spot.
select public.coach_save_tournament('Second Cup', public.pacific_today() + 5, public.pacific_today() + 6,
  p_field_cap => 1, p_goalie_cap => 1, p_price_cents => 6000, p_payment_due_on => public.pacific_today() + 1,
  p_refund_until => public.pacific_today() - 1) as t \gset
select public.coach_give_tournament_spot(:'t', pg_temp.sh(10), 'field'),
  public.coach_give_tournament_spot(:'t', pg_temp.sh(11), 'goalie');
select public.start_tournament_payment(pg_temp.sh(10), :'t') ->> 'id' as pay \gset
select public.complete_tournament_payment(:'pay', 'pi_sh10', 'cs_sh10', 6000, null);
select public.coach_remove_tournament_player(:'t', pg_temp.sh(10));
select public.coach_give_tournament_spot(:'t', pg_temp.sh(11), 'field');
select pg_temp.chk('second hunt: a change of position alone doesn''t refund a dropped player',
  (select status = 'dropped' and role = 'goalie' from public.tournament_payments where id = :'pay'));
select public.coach_give_tournament_spot(:'t', pg_temp.sh(12), 'goalie');
select pg_temp.chk('second hunt: ...but filling the spot it left does',
  (select status = 'refund' from public.tournament_payments where id = :'pay'));

-- A full refund.
create function pg_temp.pay_state(p_user uuid) returns text language sql stable as $$
  select public.tournament_payment_state(t, p) from public.tournaments t
  join public.tournament_players p on p.tournament_id = t.id
  where t.name = 'Second Cup' and p.user_id = p_user $$;
select public.start_tournament_payment(pg_temp.sh(12), :'t') ->> 'id' as pay2 \gset
select public.complete_tournament_payment(:'pay2', 'pi_sh12', 'cs_sh12', 6000, null);
select public.record_refund_for_intent('pi_sh12', 're_sh12a', 2000);
select pg_temp.chk('second hunt: a partial refund still counts as paid', pg_temp.pay_state(pg_temp.sh(12)) = 'paid');
select public.record_refund_for_intent('pi_sh12', 're_sh12b', 4000);
select pg_temp.chk('second hunt: after a full refund they can pay again',
  pg_temp.pay_state(pg_temp.sh(12)) = 'due'
  and public.start_tournament_payment(pg_temp.sh(12), :'t') ->> 'problem' is null);
select public.record_refund_failed('re_sh12b', 'pi_sh12', 4000, 'expired_or_canceled_card', '{}');
select pg_temp.chk('second hunt: ...and if the refund fails they are paid again',
  pg_temp.pay_state(pg_temp.sh(12)) = 'paid');
select public.coach_refund_as_credit(id, 4000, 'x') from public.payments where stripe_id = 'pi_sh12';
select pg_temp.chk('second hunt: a refund as account credit counts too', pg_temp.pay_state(pg_temp.sh(12)) = 'due');
select public.coach_remove_tournament_player(:'t', pg_temp.sh(12));
select pg_temp.chk('second hunt: ...and nothing more is owed when they leave',
  (select status = 'closed' from public.tournament_payments where id = :'pay2'));

select public.coach_save_tournament('Old Cup', public.pacific_today() - 10, public.pacific_today() - 9,
  p_field_cap => 5, p_goalie_cap => 1) as old \gset
select pg_temp.fails('second hunt: no spots at a tournament that is over',
  format('select public.coach_give_tournament_spot(%L, %L, ''field'')', :'old', pg_temp.sh(13)), 'is over');
select pg_temp.as_user(null);
rollback;
