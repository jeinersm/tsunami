-- ---- 002: payment fixes ----------------------------------------------------
\set A a0000000-0000-0000-0000-00000000000a
\set C c0000000-0000-0000-0000-00000000000c
\set D d0000000-0000-0000-0000-00000000000d
\set E e0000000-0000-0000-0000-00000000000e
\set F f0000000-0000-0000-0000-00000000000f
\set G 90000000-0000-0000-0000-000000000009
\set H 80000000-0000-0000-0000-000000000008
\set P6 60000000-0000-0000-0000-000000000001
\set P7 70000000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values
 (:'F', 'frank@x.com', '{"full_name":"Frank Fox"}'),
 (:'G', 'grace@x.com', '{"full_name":"Grace Gil"}'),
 (:'H', 'hank@x.com',  '{"full_name":"Hank Hu"}');
update public.profiles set code_of_conduct_at = now() where code_of_conduct_at is null;

select pg_temp.chk('waitlist promotion records when the spot opened',
  (select promoted_at is not null from public.signups where user_id = :'C' and practice_id = :'P1'::uuid));

insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'P6', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 1, 1);
select pg_temp.chk('opens_at and cancel_by fill in from settings when left out',
  (select opens_at = starts_at - interval '72 hours'
    and cancel_by = starts_at - interval '24 hours' from public.practices where id = :'P6'));

-- Fix 1: hold expired before the cron ran, someone else took the spot, then the payment arrives
select pg_temp.as_user(:'A');
select id as a6 from public.claim_spot(:'P6', 'field') \gset
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'a6';
select pg_temp.as_user(:'C');
select id as c6 from public.claim_spot(:'P6', 'field') \gset
select public.confirm_paid(:'a6', 'pi_a6', 'cs_a6', 1500, null) as r \gset
select pg_temp.chk('payment after an expired hold, spot since taken -> refused as full',
  not (:'r'::jsonb ->> 'ok')::boolean and (:'r'::jsonb ->> 'reason') = 'full');
select pg_temp.chk('...so the 1-spot field list is not overbooked', public.spots_taken(:'P6', 'field') = 1
  and (select status = 'cancelled' from public.signups where id = :'a6'));
select pg_temp.chk('...and the refused charge is in alice''s history',
  (select amount_cents = 1500 and user_id = :'A' from public.payments where stripe_id = 'pi_a6'));
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select pg_temp.chk('refund of the refused charge is recorded once and nets to zero',
  (select count(*) = 2 and sum(amount_cents) = 0 from public.payments where stripe_id in ('pi_a6', 're_a6')));
select public.cancel_signup_db(:'c6', :'C');
select pg_temp.chk('a retried refused payment stays refused even after a spot opens',
  (select not (r ->> 'ok')::boolean and (r ->> 'already')::boolean from public.confirm_paid(:'a6', 'pi_a6', 'cs_a6',
    1500, null) r)
  and public.spots_taken(:'P6', 'field') = 0);

-- Expired hold, but the spot is still free: the late payment is accepted
select pg_temp.as_user(:'F');
select id as f6 from public.claim_spot(:'P6', 'goalie') \gset
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'f6';
select public.confirm_paid(:'f6', 'pi_f6', 'cs_f6', 1500, 'https://r/f6') as r \gset
select pg_temp.chk('payment after an expired hold is accepted while the spot is still free',
  (:'r'::jsonb ->> 'ok')::boolean and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'f6'));

-- Fix 2: webhook delivered again after the player cancelled in time and was refunded
select public.cancel_signup_db(:'f6', :'F') as r \gset
select pg_temp.chk('frank cancels in time -> refund due', (:'r'::jsonb ->> 'refund')::boolean);
select public.record_refund(:'f6', 're_f6', 1500, true);
select pg_temp.chk('a retried webhook after cancel and refund changes nothing',
  (select (r ->> 'already')::boolean from public.confirm_paid(:'f6', 'pi_f6', 'cs_f6', 1500, null) r)
  and (select status = 'cancelled' and refunded_at is not null from public.signups where id = :'f6')
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_f6'));

-- Fix 3: two Checkout tabs for one hold, both paid
select pg_temp.as_user(:'G');
select id as g6 from public.claim_spot(:'P6', 'field') \gset
select pg_temp.chk('grace''s first payment confirms her spot', (public.confirm_paid(:'g6', 'pi_g1', 'cs_g1', 1500,
  null) ->> 'ok')::boolean);
select public.confirm_paid(:'g6', 'pi_g2', 'cs_g2', 1500, null) as r \gset
select pg_temp.chk('a second payment for the same spot is refused as duplicate',
  not (:'r'::jsonb ->> 'ok')::boolean and (:'r'::jsonb ->> 'reason') = 'duplicate');
select public.record_refund_for_intent('pi_g2', 're_g2', 1500);
select pg_temp.chk('refunding the duplicate leaves the real payment unrefunded',
  (select refunded_at is null and stripe_payment_intent = 'pi_g1' from public.signups where id = :'g6'));
select pg_temp.chk('...so an in-time cancel still refunds the real payment',
  (select (r ->> 'refund')::boolean and r ->> 'payment_intent' = 'pi_g1' from public.cancel_signup_db(:'g6', :'G') r));

-- Coach cancels a practice
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'P7', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', 2, 1, now() - interval '1 hour');
select public.membership_used(:'E', starts_at) as erin_before from public.practices where id = :'P7' \gset
select pg_temp.as_user(:'F');
select id as f7 from public.claim_spot(:'P7', 'field') \gset
select public.confirm_paid(:'f7', 'pi_f7', 'cs_f7', 1500, null);
select pg_temp.as_user(:'E');
select pg_temp.chk('member erin takes the second field spot',
  (select paid_via = 'membership' from public.claim_spot(:'P7', 'field')));
select pg_temp.as_user(:'G');
select id as g7 from public.claim_spot(:'P7', 'goalie') \gset
select pg_temp.as_user(:'A');
select pg_temp.chk('alice is waitlisted on the full field list',
  (select status = 'waitlist' from public.claim_spot(:'P7', 'field')));
select pg_temp.fails('a player cannot cancel a practice',
  'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'A') || ')', 'Coaches only',
  'postgres');
select pg_temp.fails('the browser cannot call cancel_practice_db',
  'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'D') || ')',
  'permission denied');
select public.cancel_practice_db(:'P7', :'D') as r \gset
select pg_temp.chk('cancelling a practice returns exactly the Stripe refunds owed',
  jsonb_array_length(:'r'::jsonb -> 'refunds') = 1 and (:'r'::jsonb -> 'refunds' -> 0 ->> 'payment_intent') = 'pi_f7');
select pg_temp.chk('...cancels every signup, none counted as late',
  (select cancelled from public.practices where id = :'P7')
  and (select bool_and(status = 'cancelled' and not late_cancel)
    and count(*) = 4 from public.signups where practice_id = :'P7'));
select pg_temp.chk('...and gives erin her membership credit back',
  (select public.membership_used(:'E', starts_at) from public.practices where id = :'P7') = :erin_before);
select pg_temp.chk('a late payment for a cancelled practice is refused as closed',
  (public.confirm_paid(:'g7', 'pi_g7', 'cs_g7', 1500, null) ->> 'reason') = 'closed');

-- A membership starts while the player has unpaid holds
select pg_temp.as_user(:'H');
select public.claim_spot('20000000-0000-0000-0000-000000000001', 'field');
select public.claim_spot('20000000-0000-0000-0000-000000000002', 'field');
select public.claim_spot('20000000-0000-0000-0000-000000000003', 'field');
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values (:'H', '11111111-1111-1111-1111-111111111111', 'sub_hank', 'active', '2100-01-01');
select pg_temp.chk('new membership covers held spots up to the monthly allowance',
  public.membership_activated(:'H') = 2);
select pg_temp.chk('...the third June hold still needs payment',
  (select array_agg(status::text || ':' || coalesce(paid_via,
    '-') order by pr.starts_at) = array['confirmed:membership', 'confirmed:membership', 'pending:-']
   from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = :'H'));

-- Venues and coach practice editing under row-level security
insert into public.venues (name, address) values ('Test Pool', '1 Test St');
select pg_temp.as_user(:'A');
set role authenticated;
select pg_temp.chk('players can read venues', (select count(*) = 1 from public.venues));
reset role;
select pg_temp.fails('players cannot add venues', 'insert into public.venues (name) values (''x'')',
  'row-level security');
select pg_temp.as_user(:'D');
set role authenticated;
insert into public.practices (title, starts_at, ends_at) values ('Coach added', now() + interval '9 days',
  now() + interval '9 days 2 hours');
select pg_temp.chk('a coach can add a practice with just a title and times',
  (select opens_at is not null and cancel_by is not null from public.practices where title = 'Coach added'));
reset role;

-- Memberships from Stripe
update public.profiles set stripe_customer_id = 'cus_frank' where id = :'F';
select public.apply_subscription(null, 'cus_frank', '11111111-1111-1111-1111-111111111111', 'sub_f1', 'active',
  '2100-01-01', false) as r \gset
select pg_temp.chk('subscription found by customer id when metadata has no user',
  (:'r'::jsonb ->> 'ok')::boolean
  and (select status = 'active'
    and plan_id = '11111111-1111-1111-1111-111111111111' from public.memberships where user_id = :'F'));
select pg_temp.chk('a late "canceled" for an older subscription does not end the current one',
  (public.apply_subscription(:'F', 'cus_frank', null, 'sub_old', 'canceled', '2000-01-01',
    false) ->> 'reason') = 'superseded'
  and (select status = 'active' and stripe_subscription_id = 'sub_f1' from public.memberships where user_id = :'F'));
select public.apply_subscription(:'F', 'cus_frank', null, 'sub_f1', 'canceled', '2100-01-01', false);
select pg_temp.chk('cancelling the current subscription ends the membership and keeps the plan',
  (select status = 'canceled' and plan_id is not null from public.memberships where user_id = :'F')
  and not public.member_covers(:'F', now() + interval '1 day'));
select pg_temp.chk('unknown Stripe customer is reported, not guessed',
  (public.apply_subscription(null, 'cus_nobody', null, 'sub_x', 'active', null, false) ->> 'reason') = 'unknown_user');
select public.record_membership_invoice(null, 'cus_frank', 'in_1', 6000, 'https://inv/1', 'Monthly membership');
select public.record_membership_invoice(null, 'cus_frank', 'in_1', 6000, 'https://inv/1', 'Monthly membership');
select public.record_membership_invoice(:'F', null, 'in_0', 0, null, '');
select pg_temp.chk('membership invoice recorded once; $0 invoices skipped',
  (select count(*) = 1 and min(amount_cents) = 6000
    and min(kind) = 'membership' from public.payments where user_id = :'F' and stripe_id like 'in_%'));
insert into public.plans (name, amount_cents, interval) values ('Default test', 100, 'month');
select pg_temp.chk('new plans default to 8 practices a month',
  (select practices_per_month = 8 from public.plans where name = 'Default test'));
