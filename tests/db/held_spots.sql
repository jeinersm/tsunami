-- ---- Held spots that became free, or stopped being free (20270107265000) ----
begin;
\set HS_A f9b00000-0000-0000-0000-000000000001
\set HS_P f9b00000-0000-0000-0002-000000000001
\set HS_Q f9b00000-0000-0000-0002-000000000002
select pg_temp.acct(:'HS_A', 'Hana', 'Holder', date '1990-01-01');
insert into public.practices (id, title, starts_at, ends_at) values
  (:'HS_P', 'Held Pool', now() + interval '3 days', now() + interval '3 days 2 hours'),
  (:'HS_Q', 'Other Pool', now() + interval '5 days', now() + interval '5 days 2 hours');
create function pg_temp.hs_me() returns void language sql as $$
  select set_config('request.jwt.claim.sub', 'f9b00000-0000-0000-0000-000000000001', true); $$;
savepoint fresh;

-- Part of their account credit is on a held spot, and then a free practice covers it.
insert into public.account_credit (user_id, cents, reason, note) values (:'HS_A', 500, 'added', 'test');
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 1500, now() + interval '20 minutes') returning id as hs \gset
select public.use_account_credit(:'hs') \g /dev/null
select pg_temp.chk('held spot: the account credit is on it', public.account_balance(:'HS_A') = 0
  and (select credit_cents = 500 and amount_cents = 1000 from public.signups where id = :'hs'));
insert into public.credits (user_id, kinds, granted, source, note) values (:'HS_A', '{practice}', 1, 'coach', 'test');
select pg_temp.hs_me();
select public.claim_held_spot(:'hs') \g /dev/null
select pg_temp.chk('held spot: claiming it with a free practice gives the account credit back',
  public.account_balance(:'HS_A') = 500 and (select status = 'confirmed' and paid_via = 'credit' and amount_cents = 0
    and credit_cents = 0 from public.signups where id = :'hs'));
rollback to fresh;

-- Offered as covered, and then the free practice goes to another booking.
insert into public.credits (user_id, kinds, granted, source, note) values (:'HS_A', '{practice}', 1, 'coach', 'test');
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at, promoted_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 0, now() + interval '20 minutes', now()) returning id as hs \gset
select pg_temp.chk('held spot: covered, so there is nothing to pay',
  (public.use_account_credit(:'hs') ->> 'amount_cents')::int = 0);
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
  select :'HS_Q', :'HS_A', 'field', 'confirmed', 'credit', 0, id from public.credits where user_id = :'HS_A';
select pg_temp.hs_me();
select pg_temp.fails('held spot: not free any more',
  format('select public.claim_held_spot(%L)', :'hs'), 'needs payment', 'postgres');
select pg_temp.chk('held spot: so it can be paid for at the usual price',
  (public.use_account_credit(:'hs') ->> 'amount_cents')::int
    = (public.pricing_for(:'HS_A', :'HS_P') ->> 'amount')::int);
select pg_temp.chk('held spot: ...which the spot now shows',
  (select amount_cents > 0 and status = 'pending' from public.signups where id = :'hs'));
rollback to fresh;

-- The same, with enough account credit to pay for it.
insert into public.account_credit (user_id, cents, reason, note) values (:'HS_A', 9000, 'added', 'test');
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at, promoted_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 0, now() + interval '20 minutes', now()) returning id as hs \gset
select pg_temp.chk('held spot: account credit pays for it', (public.use_account_credit(:'hs') ->> 'paid')::boolean);
select pg_temp.chk('held spot: ...at the usual price',
  (select credit_cents > 0 and status = 'confirmed' and public.account_balance(:'HS_A') = 9000 - credit_cents
   from public.signups where id = :'hs'));
rollback to fresh;

-- Stripe won't charge less than 50 cents, so account credit never leaves less than that to pay (20270107265000).
select pg_temp.chk('small change: credit that covers it all, or leaves enough, is used in full',
  public.credit_to_use(1500, 1500) = 1500 and public.credit_to_use(9000, 1500) = 1500
  and public.credit_to_use(1450, 1500) = 1450 and public.credit_to_use(0, 1500) = 0);
select pg_temp.chk('small change: credit that would leave 1 to 49 cents leaves 50',
  public.credit_to_use(1451, 1500) = 1450 and public.credit_to_use(1499, 1500) = 1450
  and public.credit_to_use(20, 50) = 0);
insert into public.account_credit (user_id, cents, reason, note) values (:'HS_A', 1475, 'added', 'test');
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 1500, now() + interval '20 minutes') returning id as hs \gset
select public.use_account_credit(:'hs') \g /dev/null
select pg_temp.chk('small change: a spot', public.account_balance(:'HS_A') = 25
  and (select credit_cents = 1450 and amount_cents = 50 from public.signups where id = :'hs'));
select public.use_account_credit(:'hs') \g /dev/null
select pg_temp.chk('small change: ...and the rest of the credit waits', public.account_balance(:'HS_A') = 25);
update public.signups set status = 'cancelled' where id = :'hs';
insert into public.account_credit (user_id, cents, reason, note)
  values (:'HS_A', -public.account_balance(:'HS_A'), 'removed', 'test');
update public.practices set fee_cents = 1460 where id = :'HS_Q';
insert into public.signups (practice_id, user_id, role, status, amount_cents, credit_cents, hold_expires_at)
  values (:'HS_Q', :'HS_A', 'field', 'pending', 50, 1450, now() + interval '20 minutes') returning id as hs \gset
select public.reprice_my_holds(:'HS_A') \g /dev/null
select pg_temp.chk('small change: a hold that got cheaper',
  (select amount_cents = 50 and credit_cents = 1410 from public.signups where id = :'hs'));
rollback to fresh;

-- It gets cheaper while a payment page is open, and the credit on it would now cover everything.
update public.practices set fee_cents = 1200 where id = :'HS_P';
insert into public.signups (practice_id, user_id, role, status, amount_cents, credit_cents, hold_expires_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 50, 1450, now() + interval '20 minutes') returning id as hs \gset
insert into public.booking_checkout_reservations (kind, booking_id, user_id, stripe_customer_id, session_id)
  values ('practice', :'hs', :'HS_A', 'cus_hs', 'cs_hs_open');
select public.reprice_my_holds(:'HS_A') \g /dev/null
select pg_temp.chk('payment page open: a spot that got cheaper can still be paid for',
  public.account_balance(:'HS_A') = 300
  and (select status = 'pending' and amount_cents = 50 and credit_cents = 1150 from public.signups where id = :'hs'));
delete from public.booking_checkout_reservations where booking_id = :'hs';
select pg_temp.chk('payment page closed: account credit pays the rest',
  (public.use_account_credit(:'hs') ->> 'paid')::boolean);
select pg_temp.chk('...once', public.account_balance(:'HS_A') = 250);
rollback to fresh;

-- Rules nothing else here tried, found by breaking them on purpose.
select pg_temp.hs_me();
update public.practices set cancelled = true where id = :'HS_P';
select pg_temp.fails('a canceled practice can''t be booked', format('select public.claim_spot(%L, ''field'')', :'HS_P'),
  'has been canceled', 'postgres');
rollback to fresh;
insert into public.signups (practice_id, user_id, role, status, cancelled_at, amount_cents)
  values (:'HS_P', :'HS_A', 'field', 'cancelled', now(), 1500) returning id as hs \gset
insert into public.signups (practice_id, user_id, role, status, cancelled_at, amount_cents)
  values (:'HS_Q', :'HS_A', 'field', 'cancelled', now(), 1500) returning id as hs2 \gset
select public.record_refund(:'hs', null, 0, false) \g /dev/null
select pg_temp.chk('a refund that failed marks only its own booking',
  (select refund_status = 'failed' from public.signups where id = :'hs')
  and (select refund_status is null from public.signups where id = :'hs2'));
select pg_temp.chk('paying for a pack that isn''t there is never ok',
  not (public.complete_pack_purchase(gen_random_uuid(), 'cs_none', 'pi_none', 5000, null) ->> 'ok')::boolean);
rollback to fresh;
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
  values (:'HS_P', :'HS_A', 'field', 'pending', 1500, now() + interval '20 minutes') returning id as hs \gset
select id as annual from public.plans where billing = 'once' and active order by amount_cents desc limit 1 \gset
select public.record_membership_once(:'HS_A', null, :'annual', 'cs_hs_annual', 'pi_hs_annual', 60000, null) \g /dev/null
select pg_temp.chk('buying the annual membership covers a spot that was waiting for payment',
  (select status = 'confirmed' and paid_via = 'membership' from public.signups where id = :'hs'));
rollback;
