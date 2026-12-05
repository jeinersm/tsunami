-- Local test of 001_schema.sql against plain Postgres, with a stub of Supabase's auth layer.
-- Usage (from the repo root): createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   (see README, "Testing")

\i tests/auth_stub.sql
\i supabase/migrations/001_schema.sql
\i supabase/migrations/002_payment_fixes.sql

create function pg_temp.chk(label text, ok boolean) returns void language plpgsql as $$
begin if ok then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;
create function pg_temp.fails(label text, stmt text, want text default '', role_name text default 'authenticated') returns void language plpgsql as $$
begin
  execute 'set local role ' || role_name;
  begin execute stmt; execute 'reset role'; raise exception 'FAIL  % (no error)', label;
  exception when others then
    execute 'reset role';
    if sqlerrm like 'FAIL%' then raise; end if;
    if want <> '' and sqlerrm not ilike '%' || want || '%' then raise exception 'FAIL  % (wrong error: %)', label, sqlerrm; end if;
    raise notice 'PASS  % [%]', label, left(sqlerrm, 70);
  end;
end $$;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;

insert into auth.users (id, email, raw_user_meta_data) values
 ('a0000000-0000-0000-0000-00000000000a', 'alice@x.com', '{"full_name":"Alice Anders"}'),
 ('b0000000-0000-0000-0000-00000000000b', 'bob@x.com',   '{"full_name":"Bob Brown"}'),
 ('c0000000-0000-0000-0000-00000000000c', 'carol@x.com', '{"full_name":"Carol Chu"}'),
 ('d0000000-0000-0000-0000-00000000000d', 'dave@x.com',  '{"full_name":"Dave Diaz"}'),
 ('e0000000-0000-0000-0000-00000000000e', 'erin@x.com',  '{"full_name":"Erin Estes"}');
update public.profiles set role = 'coach' where email = 'dave@x.com';
update public.settings set drop_in_cents = 1500;
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values ('11111111-1111-1111-1111-111111111111', 'Monthly', 6000, 'month', 1, 2);   -- allowance 2 so the test is short

-- P1: tomorrow, field 2, goalie 1, free cancel until 12h from now
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 ('10000000-0000-0000-0000-000000000001', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 2, 1, now() - interval '1 hour', now() + interval '12 hours');
-- Three practices in one future Pacific month for the membership allowance
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('20000000-0000-0000-0000-000000000001', 'MLK Pool', timestamptz '2099-06-10 18:45-07', timestamptz '2099-06-10 20:30-07', now() - interval '1 hour', timestamptz '2099-06-09 18:45-07'),
 ('20000000-0000-0000-0000-000000000002', 'MLK Pool', timestamptz '2099-06-12 18:45-07', timestamptz '2099-06-12 20:30-07', now() - interval '1 hour', timestamptz '2099-06-11 18:45-07'),
 ('20000000-0000-0000-0000-000000000003', 'MLK Pool', timestamptz '2099-06-14 18:45-07', timestamptz '2099-06-14 20:30-07', now() - interval '1 hour', timestamptz '2099-06-13 18:45-07'),
 ('20000000-0000-0000-0000-000000000004', 'MLK Pool', timestamptz '2099-06-16 18:45-07', timestamptz '2099-06-16 20:30-07', now() - interval '1 hour', timestamptz '2099-06-15 18:45-07');
-- Late-cancel practice: cancel window already closed
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('30000000-0000-0000-0000-000000000001', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours', now() - interval '1 day', now() - interval '14 hours');

\set P1 10000000-0000-0000-0000-000000000001

-- ---- Signup basics -------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.fails('claim without code of conduct is refused', 'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'code of conduct');
update public.profiles set code_of_conduct_at = now();

select pg_temp.chk('alice claims field -> pending hold at $15',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at > now() from public.claim_spot(:'P1'::uuid, 'field')));
select pg_temp.fails('alice cannot sign up twice', 'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'already signed up');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.chk('bob claims field -> pending', (select status = 'pending' from public.claim_spot(:'P1'::uuid, 'field')));
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select pg_temp.chk('carol claims field -> waitlist (2 live holds fill 2 spots)', (select status = 'waitlist' from public.claim_spot(:'P1'::uuid, 'field')));

select pg_temp.chk('counts view: 2 taken, 1 waiting',
  (select field_taken = 2 and field_waitlist = 1 and goalie_taken = 0 from public.practice_signup_counts where practice_id = :'P1'::uuid));
select pg_temp.chk('roster view shows first name + last initial',
  (select bool_and(display_name in ('Alice A.', 'Bob B.', 'Carol C.')) and count(*) = 3 from public.practice_roster where practice_id = :'P1'::uuid));

-- Alice pays (what the Stripe webhook does)
select pg_temp.chk('alice payment confirms her spot',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a' and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'ok')::boolean);
select pg_temp.chk('webhook retry is idempotent',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a' and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'already')::boolean);
select pg_temp.chk('exactly one payment row', (select count(*) = 1 from public.payments where stripe_id = 'pi_alice'));

-- Bob never pays: his hold expires, carol is promoted into a held spot
update public.signups set hold_expires_at = now() - interval '1 minute' where user_id = 'b0000000-0000-0000-0000-00000000000b';
select public.expire_holds() as n \gset
select pg_temp.chk('expire_holds touched one practice', :n = 1);
select pg_temp.chk('bob''s expired hold is cancelled', (select status = 'cancelled' from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b' and practice_id = :'P1'::uuid));
select pg_temp.chk('carol is promoted to a 2-hour payment hold',
  (select status = 'pending' and hold_expires_at > now() + interval '100 minutes' and amount_cents = 1500 from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c' and practice_id = :'P1'::uuid));

-- Alice cancels in time: refund is due and the spot goes back
select public.cancel_signup_db((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a' and practice_id = :'P1'::uuid), 'a0000000-0000-0000-0000-00000000000a') as r \gset
select pg_temp.chk('in-time cancel by alice -> refund due for the payment intent', (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'payment_intent') = 'pi_alice');
select pg_temp.fails('bob cannot cancel carol''s signup',
  'select public.cancel_signup_db((select id from public.signups where user_id = ''c0000000-0000-0000-0000-00000000000c'' limit 1), ''b0000000-0000-0000-0000-00000000000b'')', 'Not allowed', 'postgres');
select public.record_refund((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a' and practice_id = :'P1'::uuid), 're_alice', 1500, true);
select pg_temp.chk('refund recorded as negative payment', (select amount_cents = -1500 from public.payments where stripe_id = 're_alice'));

-- Late payment after losing the spot is refused so the webhook can refund it
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
update public.signups set status = 'confirmed', paid_via = 'manual' where user_id = 'c0000000-0000-0000-0000-00000000000c' and practice_id = :'P1'::uuid;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'P1'::uuid, id, 'field', 'confirmed', 'manual' from public.profiles where email = 'dave@x.com';
select pg_temp.chk('late payment when the practice is full -> ok false (webhook refunds it)',
  (public.confirm_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b' and practice_id = :'P1'::uuid), 'pi_bob', 'cs_bob', 1500, null) ->> 'reason') = 'full');

-- ---- Memberships: 2 per month in the test plan ----------------------------
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values ('e0000000-0000-0000-0000-00000000000e', '11111111-1111-1111-1111-111111111111', 'sub_erin', 'active', '2100-01-01');
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
update public.profiles set code_of_conduct_at = now() where email = 'erin@x.com';
select pg_temp.chk('member signup #1 is confirmed and free', (select status = 'confirmed' and paid_via = 'membership' and amount_cents = 0 from public.claim_spot('20000000-0000-0000-0000-000000000001', 'field')));
select pg_temp.chk('member signup #2 is confirmed and free', (select status = 'confirmed' and paid_via = 'membership' from public.claim_spot('20000000-0000-0000-0000-000000000002', 'field')));
select pg_temp.chk('my_price shows allowance used up -> stripe $15',
  (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'via') = 'stripe' and (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'amount')::int = 1500);
select pg_temp.chk('member signup #3 same month needs payment', (select status = 'pending' and amount_cents = 1500 from public.claim_spot('20000000-0000-0000-0000-000000000003', 'field')));
select pg_temp.chk('june shows 2 of 2 used; account shows plan and allowance', (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 2 and (public.my_membership() ->> 'allowance')::int = 2 and (public.my_membership() ->> 'plan') = 'Monthly' and (public.my_membership() ->> 'active')::boolean);
-- Cancel #1 in time: credit comes back
select public.cancel_signup_db((select id from public.signups where user_id = 'e0000000-0000-0000-0000-00000000000e' and practice_id = '20000000-0000-0000-0000-000000000001'), 'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('in-time member cancel needs no refund', not (:'r'::jsonb ->> 'refund')::boolean);
select pg_temp.chk('...and gives the monthly credit back (1 of 2 used in June)', (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 1);
-- Late cancel keeps the credit used
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('30000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-00000000000e', 'field', 'confirmed', 'membership');
select public.cancel_signup_db((select id from public.signups where practice_id = '30000000-0000-0000-0000-000000000001' and user_id = 'e0000000-0000-0000-0000-00000000000e'), 'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('late cancel is flagged with no refund', (:'r'::jsonb ->> 'late')::boolean and not (:'r'::jsonb ->> 'refund')::boolean);
select pg_temp.chk('...and the late cancel still uses a credit this month', (public.my_membership() ->> 'used')::int = 1);
-- A membership set to cancel before the practice does not cover it
update public.memberships set cancel_at_period_end = true, current_period_end = timestamptz '2099-06-11' where user_id = 'e0000000-0000-0000-0000-00000000000e';
select pg_temp.chk('membership ending before the practice does not cover it', (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'via') = 'stripe');

-- ---- Switching roles ------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.chk('alice (cancelled) can sign up again on P1 goalie list', (select status = 'pending' and role = 'goalie' from public.claim_spot(:'P1'::uuid, 'goalie')));
select pg_temp.fails('switch to full field list is refused', 'select public.switch_role((select id from public.signups where user_id = ''a0000000-0000-0000-0000-00000000000a'' and status = ''pending''))', 'list is full');

-- ---- Row-level security ---------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
set role authenticated;
select pg_temp.chk('bob sees only his own signups', (select count(*) > 0 and bool_and(user_id = 'b0000000-0000-0000-0000-00000000000b') from public.signups));
select pg_temp.chk('bob sees only his own profile', (select count(*) = 1 from public.profiles));
select pg_temp.chk('roster view still shows everyone to bob', (select count(*) >= 2 from public.practice_roster where practice_id = :'P1'::uuid));
reset role;
select pg_temp.fails('player cannot insert signups directly', 'insert into public.signups (practice_id, user_id, role, status) values (''10000000-0000-0000-0000-000000000001'', ''b0000000-0000-0000-0000-00000000000b'', ''field'', ''confirmed'')', 'permission denied');
select pg_temp.fails('player cannot make themselves coach', 'update public.profiles set role = ''coach'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot set a stripe customer', 'update public.profiles set stripe_customer_id = ''cus_x'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot write practices', 'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() + interval ''1 hour'', now(), now())', 'row-level security');
select pg_temp.fails('player cannot call coach_mark_paid', 'select public.coach_mark_paid(gen_random_uuid())', 'Coaches only');
select pg_temp.fails('player cannot call confirm_paid', 'select public.confirm_paid(gen_random_uuid(), ''x'', ''x'', 1, null)', 'permission denied');
set role anon;
select pg_temp.chk('signed-out visitors see no practices', (select count(*) = 0 from public.practices) and (select count(*) = 0 from public.signups));
reset role;

-- ---- Coach ----------------------------------------------------------------
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set role authenticated;
select pg_temp.chk('coach sees every signup', (select count(*) > 3 from public.signups));
select pg_temp.chk('coach sees every profile', (select count(*) = 5 from public.profiles));
reset role;
select public.coach_set_no_show((select id from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c' limit 1), true);
select pg_temp.chk('coach can flag a no-show', (select no_show from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c' limit 1));
select public.coach_set_role('Bob@x.com', 'coach');
select pg_temp.chk('coach can promote by email (case-insensitive)', (select role = 'coach' from public.profiles where email = 'bob@x.com'));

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
  (select opens_at = starts_at - interval '72 hours' and cancel_by = starts_at - interval '24 hours' from public.practices where id = :'P6'));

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
  and (select status = 'pending' from public.signups where id = :'a6'));
select pg_temp.chk('...and the refused charge is in alice''s history', (select amount_cents = 1500 and user_id = :'A' from public.payments where stripe_id = 'pi_a6'));
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select public.record_refund_for_intent('pi_a6', 're_a6', 1500);
select pg_temp.chk('refund of the refused charge is recorded once and nets to zero',
  (select count(*) = 2 and sum(amount_cents) = 0 from public.payments where stripe_id in ('pi_a6', 're_a6')));
select public.cancel_signup_db(:'c6', :'C');
select pg_temp.chk('a retried refused payment stays refused even after a spot opens',
  (select not (r ->> 'ok')::boolean and (r ->> 'already')::boolean from public.confirm_paid(:'a6', 'pi_a6', 'cs_a6', 1500, null) r)
  and public.spots_taken(:'P6', 'field') = 0);

-- Expired hold, but the spot is still free: the late payment is accepted
select pg_temp.as_user(:'F');
select id as f6 from public.claim_spot(:'P6', 'goalie') \gset
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'f6';
select public.confirm_paid(:'f6', 'pi_f6', 'cs_f6', 1500, 'https://r/f6') as r \gset
select pg_temp.chk('payment after an expired hold is accepted while the spot is still free',
  (:'r'::jsonb ->> 'ok')::boolean and (select status = 'confirmed' and paid_via = 'stripe' from public.signups where id = :'f6'));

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
select pg_temp.chk('grace''s first payment confirms her spot', (public.confirm_paid(:'g6', 'pi_g1', 'cs_g1', 1500, null) ->> 'ok')::boolean);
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
select pg_temp.chk('member erin takes the second field spot', (select paid_via = 'membership' from public.claim_spot(:'P7', 'field')));
select pg_temp.as_user(:'G');
select id as g7 from public.claim_spot(:'P7', 'goalie') \gset
select pg_temp.as_user(:'A');
select pg_temp.chk('alice is waitlisted on the full field list', (select status = 'waitlist' from public.claim_spot(:'P7', 'field')));
select pg_temp.fails('a player cannot cancel a practice', 'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'A') || ')', 'Coaches only', 'postgres');
select pg_temp.fails('the browser cannot call cancel_practice_db', 'select public.cancel_practice_db(' || quote_literal(:'P7') || ', ' || quote_literal(:'D') || ')', 'permission denied');
select public.cancel_practice_db(:'P7', :'D') as r \gset
select pg_temp.chk('cancelling a practice returns exactly the Stripe refunds owed',
  jsonb_array_length(:'r'::jsonb -> 'refunds') = 1 and (:'r'::jsonb -> 'refunds' -> 0 ->> 'payment_intent') = 'pi_f7');
select pg_temp.chk('...cancels every signup, none counted as late',
  (select cancelled from public.practices where id = :'P7')
  and (select bool_and(status = 'cancelled' and not late_cancel) and count(*) = 4 from public.signups where practice_id = :'P7'));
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
select pg_temp.chk('new membership covers held spots up to the monthly allowance', public.membership_activated(:'H') = 2);
select pg_temp.chk('...the third June hold still needs payment',
  (select array_agg(status::text || ':' || coalesce(paid_via, '-') order by pr.starts_at) = array['confirmed:membership', 'confirmed:membership', 'pending:-']
   from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = :'H'));

-- Venues and coach practice editing under row-level security
insert into public.venues (name, address) values ('Test Pool', '1 Test St');
select pg_temp.as_user(:'A');
set role authenticated;
select pg_temp.chk('players can read venues', (select count(*) = 1 from public.venues));
reset role;
select pg_temp.fails('players cannot add venues', 'insert into public.venues (name) values (''x'')', 'row-level security');
select pg_temp.as_user(:'D');
set role authenticated;
insert into public.practices (title, starts_at, ends_at) values ('Coach added', now() + interval '9 days', now() + interval '9 days 2 hours');
select pg_temp.chk('a coach can add a practice with just a title and times', (select opens_at is not null and cancel_by is not null from public.practices where title = 'Coach added'));
reset role;

-- Memberships from Stripe
update public.profiles set stripe_customer_id = 'cus_frank' where id = :'F';
select public.apply_subscription(null, 'cus_frank', '11111111-1111-1111-1111-111111111111', 'sub_f1', 'active', '2100-01-01', false) as r \gset
select pg_temp.chk('subscription found by customer id when metadata has no user',
  (:'r'::jsonb ->> 'ok')::boolean
  and (select status = 'active' and plan_id = '11111111-1111-1111-1111-111111111111' from public.memberships where user_id = :'F'));
select pg_temp.chk('a late "canceled" for an older subscription does not end the current one',
  (public.apply_subscription(:'F', 'cus_frank', null, 'sub_old', 'canceled', '2000-01-01', false) ->> 'reason') = 'superseded'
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
  (select count(*) = 1 and min(amount_cents) = 6000 and min(kind) = 'membership' from public.payments where user_id = :'F' and stripe_id like 'in_%'));
insert into public.plans (name, amount_cents, interval) values ('Default test', 100, 'month');
select pg_temp.chk('new plans default to 8 practices a month', (select practices_per_month = 8 from public.plans where name = 'Default test'));

\echo ALL DB TESTS PASSED
