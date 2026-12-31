-- ---- Fixes from the third bug hunt of December 30, 2026 (20270105018000) ----
begin;
create function pg_temp.th(n int) returns uuid language sql immutable as $$
  select ('c3000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.tm(n int) returns public.memberships language sql stable as $$
  select * from public.memberships where user_id = pg_temp.th(n) $$;
create function pg_temp.days_left(n int) returns int language sql stable as $$
  select ((pg_temp.tm(n)).current_period_end at time zone 'America/Los_Angeles')::date - public.pacific_today() $$;
select pg_temp.acct(pg_temp.th(n), 'Third', 'Hunt' || n, date '1990-01-01') from generate_series(1, 9) n;
update public.profiles set role = 'admin' where id = pg_temp.th(9);
update public.profiles set role = 'coach' where id = pg_temp.th(8);
insert into public.plans (id, name, amount_cents, interval, interval_count, billing, duration_days, practices_per_month)
  values ('c3000000-0000-0000-0000-000000000901', 'Third Annual', 60000, 'year', 1, 'once', 365, 8);
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values ('c3000000-0000-0000-0000-000000000902', 'Third Monthly', 6000, 'month', 1, 8);
\set annual '''c3000000-0000-0000-0000-000000000901'''
\set monthly '''c3000000-0000-0000-0000-000000000902'''

-- Ending an Annual membership.
select public.record_membership_once(pg_temp.th(1), null, :annual, 'cs_th1', 'pi_th1', 60000, null);
select pg_temp.as_user(pg_temp.th(9)::text);
select public.coach_refund_as_credit(id, 60000, 'x') from public.payments where stripe_id = 'pi_th1';
select pg_temp.chk('third hunt: a refund alone leaves an Annual membership running',
  public.member_covers(pg_temp.th(1), now()));
select public.coach_end_membership(pg_temp.th(1));
select pg_temp.chk('third hunt: an admin can end an Annual membership',
  not public.member_covers(pg_temp.th(1), now()) and (pg_temp.tm(1)).status = 'canceled');
select pg_temp.chk('third hunt: ...and it is in the activity log', exists (select 1 from public.activity_log
  where action = 'membership_ended' and subject_user = pg_temp.th(1) and actor = pg_temp.th(9)));
select public.coach_set_complimentary(pg_temp.th(1), true, 'x');
select pg_temp.chk('third hunt: ...so they can be given Complimentary', (pg_temp.tm(1)).source = 'coach');
select pg_temp.fails('third hunt: Complimentary isn''t ended with this',
  format('select public.coach_end_membership(%L)', pg_temp.th(1)), 'Only an Annual membership');
select public.apply_subscription(pg_temp.th(2), null, :monthly, 'sub_th2', 'active', now() + interval '20 days', false);
select pg_temp.fails('third hunt: ...nor a subscription Stripe would keep charging',
  format('select public.coach_end_membership(%L)', pg_temp.th(2)), 'Only an Annual membership');
select pg_temp.fails('third hunt: ...nor nothing',
  format('select public.coach_end_membership(%L)', pg_temp.th(3)), 'no membership to end');
select pg_temp.as_user(pg_temp.th(8)::text);
select pg_temp.fails('third hunt: a coach can''t end one',
  format('select public.coach_end_membership(%L)', pg_temp.th(2)), 'Admins only');
select pg_temp.as_user(pg_temp.th(9)::text);

-- A pause planned on a subscription that then ends, and an Annual bought before the pause starts.
select public.coach_save_pause(pg_temp.th(2), public.pacific_today() + 10, public.pacific_today() + 23, 'x');
select public.apply_subscription(pg_temp.th(2), null, :monthly, 'sub_th2', 'canceled', now(), true);
select public.record_membership_once(pg_temp.th(2), null, :annual, 'cs_th2', 'pi_th2', 60000, null);
select pg_temp.chk('third hunt: a pause from a membership that ended doesn''t block the next one',
  public.member_covers_at(pg_temp.th(2), now() + interval '15 days') and pg_temp.days_left(2) between 364 and 366);
select pg_temp.fails('third hunt: ...and can''t take days off it',
  format('select public.coach_end_pause(%L)', (select id from public.membership_pauses where user_id = pg_temp.th(2))),
  'Pause not found');

-- Bought before the old one ends: it follows the paused days, so the pause stays.
select public.apply_subscription(pg_temp.th(4), null, :monthly, 'sub_th4', 'active', now() + interval '25 days', false);
select public.coach_save_pause(pg_temp.th(4), public.pacific_today() + 10, public.pacific_today() + 23, 'x');
select public.apply_subscription(pg_temp.th(4), null, :monthly, 'sub_th4', 'active', now() + interval '39 days', true);
select public.record_membership_once(pg_temp.th(4), null, :annual, 'cs_th4', 'pi_th4', 60000, null);
select pg_temp.chk('third hunt: an Annual bought to follow a paused membership keeps the pause',
  public.paused_on(pg_temp.th(4), now() + interval '15 days'));
-- A late payment that goes through is the same membership, still paused.
select public.apply_subscription(pg_temp.th(5), null, :monthly, 'sub_th5', 'active', now() + interval '25 days', false);
select public.coach_save_pause(pg_temp.th(5), public.pacific_today() + 10, public.pacific_today() + 23, 'x');
select public.apply_subscription(pg_temp.th(5), null, :monthly, 'sub_th5', 'unpaid', now() + interval '25 days', false);
select public.apply_subscription(pg_temp.th(5), null, :monthly, 'sub_th5', 'active', now() + interval '39 days', false);
select pg_temp.chk('third hunt: ...and so does a membership whose late payment goes through',
  public.paused_on(pg_temp.th(5), now() + interval '15 days'));

-- Credits booked with, returned, then taken back.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values (pg_temp.th(50), 'Third Pool', now() + interval '5 days', now() + interval '5 days 1 hour', 5, 1, 1500);
insert into public.credits (id, user_id, kinds, granted, note, source)
  values (pg_temp.th(60), pg_temp.th(6), '{practice}', 1, 'gift', 'coach');
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
  values (pg_temp.th(50), pg_temp.th(6), 'field', 'confirmed', 'credit', pg_temp.th(60));
select public.cancel_signup_db((select id from public.signups where user_id = pg_temp.th(6)), pg_temp.th(9), true);
select pg_temp.chk('third hunt: canceling returned the credit', public.credits_left(pg_temp.th(60)) = 1);
select public.coach_revoke_credits(pg_temp.th(60));
select pg_temp.chk('third hunt: a returned credit can be taken back, and its history stays',
  public.credit_for(pg_temp.th(6), 'practice', now() + interval '5 days') is null
  and exists (select 1 from public.credits where id = pg_temp.th(60) and note = 'gift (taken back)')
  and exists (select 1 from public.signups where credit_id = pg_temp.th(60)));

-- Closing an account while a payment page is open.
update public.settings set pack_on_sale = true, pack_bootcamp = 'Third Camp';
insert into public.practices (title, kind, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values ('Third Camp', 'bootcamp', now() + interval '6 days', now() + interval '6 days 1 hour', 5, 1, 1500);
select public.coach_change_account_credit(pg_temp.th(7), 1000, 'x');
select coalesce(public.start_pack_purchase(pg_temp.th(7)) ->> 'problem', '') as problem \gset
select pg_temp.chk('third hunt: the pack holds the account credit',
  :'problem' = '' and public.account_balance(pg_temp.th(7)) = 0);
select pg_temp.chk('third hunt: an account can''t close with a pack waiting to be paid for',
  public.account_closing(pg_temp.th(7)) ->> 'blockers' like '%bootcamp pack%');
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where user_id = pg_temp.th(7);
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values (pg_temp.th(50), pg_temp.th(7), 'field', 'pending', now() - interval '1 minute', 1500);
select public.expire_holds();
select pg_temp.chk('third hunt: ...once it runs out, the closing says the credit will be lost',
  public.account_closing(pg_temp.th(7)) ->> 'warnings' like '%$10%');
select public.close_account(pg_temp.th(7));
select pg_temp.chk('third hunt: paying for the pack after closing is refunded',
  not (public.complete_pack_purchase(id, 'pk_th7', 'cs_pk7', amount_cents, null) ->> 'ok')::boolean)
  from public.pack_purchases where user_id = pg_temp.th(7);
select pg_temp.chk('third hunt: ...and so is paying for a spot',
  public.confirm_paid(id, 'pi_th7', 'cs_th7', 1500, null) ->> 'reason' = 'cancelled')
  from public.signups where user_id = pg_temp.th(7);
rollback;
