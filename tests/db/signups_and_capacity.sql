-- ---- Signup basics -------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.fails('claim without code of conduct is refused',
  'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'code of conduct');
update public.profiles set code_of_conduct_at = now();

select pg_temp.chk('alice claims field -> pending hold at $15',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at > now() from public.claim_spot(:'P1'::uuid,
    'field')));
select pg_temp.fails('alice cannot sign up twice',
  'select public.claim_spot(' || quote_literal(:'P1') || '::uuid, ''field'')', 'already signed up');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.chk('bob claims field -> pending', (select status = 'pending' from public.claim_spot(:'P1'::uuid,
  'field')));
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select pg_temp.chk('carol claims field -> waitlist (2 live holds fill 2 spots)',
  (select status = 'waitlist' from public.claim_spot(:'P1'::uuid, 'field')));

select pg_temp.chk('counts view: 2 taken, 1 waiting',
  (select field_taken = 2 and field_waitlist = 1
    and goalie_taken = 0 from public.practice_signup_counts where practice_id = :'P1'::uuid));
select pg_temp.chk('roster view shows first name + last initial',
  (select bool_and(display_name in ('Alice A.', 'Bob B.',
    'Carol C.')) and count(*) = 3 from public.practice_roster where practice_id = :'P1'::uuid));
-- docs/decisions/0006: the two views read with full rights, so signed-out visitors must never be able to read them.
select pg_temp.chk('signed-out visitors cannot read the roster or the counts views',
  not has_table_privilege('anon', 'public.practice_roster', 'select')
  and not has_table_privilege('anon', 'public.practice_signup_counts', 'select')
  and has_table_privilege('authenticated', 'public.practice_roster', 'select'));

-- Alice pays (what the Stripe webhook does)
select pg_temp.chk('alice payment confirms her spot',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
    and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'ok')::boolean);
select pg_temp.chk('webhook retry is idempotent',
  (public.confirm_paid((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
    and practice_id = :'P1'::uuid), 'pi_alice', 'cs_alice', 1500, 'https://r/alice') ->> 'already')::boolean);
select pg_temp.chk('exactly one payment row', (select count(*) = 1 from public.payments where stripe_id = 'pi_alice'));

-- Bob never pays: his hold expires, carol is promoted into a held spot
update public.signups set hold_expires_at = now() - interval '1 minute' where user_id =
  'b0000000-0000-0000-0000-00000000000b';
select public.expire_holds() as n \gset
select pg_temp.chk('expire_holds touched one practice', :n = 1);
select pg_temp.chk('bob''s expired hold is cancelled',
  (select status = 'cancelled' from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = :'P1'::uuid));
select pg_temp.chk('carol is promoted to a 2-hour payment hold',
  (select status = 'pending' and hold_expires_at > now() + interval '100 minutes'
    and amount_cents = 1500 from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c'
    and practice_id = :'P1'::uuid));

-- Alice cancels in time: refund is due and the spot goes back
select public.cancel_signup_db((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
  and practice_id = :'P1'::uuid), 'a0000000-0000-0000-0000-00000000000a') as r \gset
select pg_temp.chk('in-time cancel by alice -> refund due for the payment intent',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'payment_intent') = 'pi_alice');
select pg_temp.fails('bob cannot cancel carol''s signup',
  'select public.cancel_signup_db((select id from public.signups where user_id ='
      ' ''c0000000-0000-0000-0000-00000000000c'' limit 1), ''b0000000-0000-0000-0000-00000000000b'')', 'Not allowed',
    'postgres');
select public.record_refund((select id from public.signups where user_id = 'a0000000-0000-0000-0000-00000000000a'
  and practice_id = :'P1'::uuid), 're_alice', 1500, true);
select pg_temp.chk('refund recorded as negative payment',
  (select amount_cents = -1500 from public.payments where stripe_id = 're_alice'));

-- Late payment after losing the spot is refused so the webhook can refund it
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
update public.signups set status = 'confirmed',
  paid_via = 'manual' where user_id = 'c0000000-0000-0000-0000-00000000000c' and practice_id = :'P1'::uuid;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'P1'::uuid, id, 'field', 'confirmed', 'manual' from public.profiles where email = 'dave@x.com';
select pg_temp.chk('late payment when the practice is full -> ok false (webhook refunds it)',
  (public.confirm_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = :'P1'::uuid), 'pi_bob', 'cs_bob', 1500, null) ->> 'reason') = 'full');

-- An expired pending row may remain pending until the cron runs. It must not overbook.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('40000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'field', 'confirmed',
    'manual');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values ('40000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'field', 'pending',
    now() - interval '1 minute', 1500);
select pg_temp.chk('expired pending payment is rejected when another player filled the spot',
  (public.confirm_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = '40000000-0000-0000-0000-000000000001'), 'pi_bob_late', 'cs_bob_late', 1500,
    null) ->> 'reason') = 'full');

-- ---- Memberships: 2 per month in the test plan ----------------------------
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values ('e0000000-0000-0000-0000-00000000000e', '11111111-1111-1111-1111-111111111111', 'sub_erin', 'active',
    '2100-01-01');
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
update public.profiles set code_of_conduct_at = now() where email = 'erin@x.com';
select pg_temp.chk('member signup #1 is confirmed and free',
  (select status = 'confirmed' and paid_via = 'membership'
  and amount_cents = 0 from public.claim_spot('20000000-0000-0000-0000-000000000001', 'field')));
select pg_temp.chk('member signup #2 is confirmed and free',
  (select status = 'confirmed'
  and paid_via = 'membership' from public.claim_spot('20000000-0000-0000-0000-000000000002', 'field')));
select pg_temp.chk('my_price shows allowance used up -> stripe $15',
  (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'via') = 'stripe'
    and (public.my_price('20000000-0000-0000-0000-000000000003') ->> 'amount')::int = 1500);
select pg_temp.chk('member signup #3 same month needs payment',
  (select status = 'pending' and amount_cents = 1500 from public.claim_spot('20000000-0000-0000-0000-000000000003',
  'field')));
select pg_temp.chk('june shows 2 of 2 used; account shows plan and allowance',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 2
  and (public.my_membership() ->> 'allowance')::int = 2 and (public.my_membership() ->> 'plan') = 'Monthly'
  and (public.my_membership() ->> 'active')::boolean);
-- Cancel #1 in time: credit comes back
select public.cancel_signup_db((select id from public.signups where user_id = 'e0000000-0000-0000-0000-00000000000e'
  and practice_id = '20000000-0000-0000-0000-000000000001'), 'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('in-time member cancel needs no refund', not (:'r'::jsonb ->> 'refund')::boolean);
select pg_temp.chk('...and gives the monthly credit back (1 of 2 used in June)',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'used')::int = 1);
-- Late cancel keeps the credit used
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('30000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-00000000000e', 'field', 'confirmed',
    'membership');
select public.cancel_signup_db((select id from public.signups where practice_id =
  '30000000-0000-0000-0000-000000000001' and user_id = 'e0000000-0000-0000-0000-00000000000e'),
  'e0000000-0000-0000-0000-00000000000e') as r \gset
select pg_temp.chk('late cancel is flagged with no refund',
  (:'r'::jsonb ->> 'late')::boolean and not (:'r'::jsonb ->> 'refund')::boolean);
-- Counted in the practice's own month: ten hours from now can already be next month.
select pg_temp.chk('...and the late cancel still uses a credit in its month',
  (public.my_price('30000000-0000-0000-0000-000000000001') ->> 'used')::int = 1);
-- A membership set to cancel before the practice does not cover it
update public.memberships set cancel_at_period_end = true,
  current_period_end = timestamptz '2099-06-11' where user_id = 'e0000000-0000-0000-0000-00000000000e';
select pg_temp.chk('membership ending before the practice does not cover it',
  (public.my_price('20000000-0000-0000-0000-000000000004') ->> 'via') = 'stripe');

-- ---- Switching roles ------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.chk('alice (cancelled) can sign up again on P1 goalie list',
  (select status = 'pending' and role = 'goalie' from public.claim_spot(:'P1'::uuid, 'goalie')));
select pg_temp.fails('switch to full field list is refused',
  'select public.switch_role((select id from public.signups '
    'where user_id = ''a0000000-0000-0000-0000-00000000000a'' and status = ''pending''))',
  'list is full');

-- A player can change a waitlisted role without jumping to the back of the queue.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.chk('bob joins the full field waitlist', (select status = 'waitlist' from public.claim_spot(:'P1'::uuid,
  'field')));
select created_at as bob_waitlisted_at from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = :'P1'::uuid and status = 'waitlist' \gset
select pg_temp.chk('switching waitlist role preserves queue timestamp',
  (select created_at = :'bob_waitlisted_at'::timestamptz and role = 'goalie'
   from public.switch_role((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
     and practice_id = :'P1'::uuid and status = 'waitlist'))));

-- ---- Row-level security ---------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
set role authenticated;
select pg_temp.chk('bob sees only his own signups',
  (select count(*) > 0 and bool_and(user_id = 'b0000000-0000-0000-0000-00000000000b') from public.signups));
select pg_temp.chk('bob sees only his own profile', (select count(*) = 1 from public.profiles));
select pg_temp.chk('roster view still shows everyone to bob',
  (select count(*) >= 2 from public.practice_roster where practice_id = :'P1'::uuid));
reset role;
select pg_temp.fails('player cannot insert signups directly',
  'insert into public.signups (practice_id, user_id, role, status) values (''10000000-0000-0000-0000-000000000001'','
    ' ''b0000000-0000-0000-0000-00000000000b'', ''field'', ''confirmed'')', 'permission denied');
select pg_temp.fails('player cannot make themselves coach',
  'update public.profiles set role = ''coach'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot set a stripe customer',
  'update public.profiles set stripe_customer_id = ''cus_x'' where id = auth.uid()', 'permission denied');
select pg_temp.fails('player cannot write practices',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() +'
    ' interval ''1 hour'', now(), now())', 'row-level security');
select pg_temp.fails('player cannot call coach_mark_paid', 'select public.coach_mark_paid(gen_random_uuid())',
  'Coaches only');
select pg_temp.fails('player cannot call confirm_paid',
  'select public.confirm_paid(gen_random_uuid(), ''x'', ''x'', 1, null)', 'permission denied');
set role anon;
select pg_temp.chk('signed-out visitors see no practices',
  (select count(*) = 0 from public.practices) and (select count(*) = 0 from public.signups));
reset role;

-- ---- Coach ----------------------------------------------------------------
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
set role authenticated;
select pg_temp.chk('coach sees every signup', (select count(*) > 3 from public.signups));
select pg_temp.chk('coach sees every profile', (select count(*) = 5 from public.profiles));
reset role;
select public.coach_set_no_show((select id from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c'
  limit 1), true);
select pg_temp.chk('coach can flag a no-show',
  (select no_show from public.signups where user_id = 'c0000000-0000-0000-0000-00000000000c' limit 1));
select public.coach_set_role('Bob@x.com', 'admin');
select pg_temp.chk('admin can promote by email (case-insensitive)',
  (select role = 'admin' from public.profiles where email = 'bob@x.com'));
insert into public.signups (practice_id, user_id, role, status)
  values (:'P1'::uuid, 'e0000000-0000-0000-0000-00000000000e', 'field', 'waitlist');
select pg_temp.fails('coach cannot confirm waitlisted player when list is full',
  'select public.coach_mark_paid((select id from public.signups where user_id ='
      ' ''e0000000-0000-0000-0000-00000000000e'' and practice_id = ''10000000-0000-0000-0000-000000000001'' and status'
      ' = ''waitlist''))',
  'list is full', 'authenticated');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at, amount_cents)
  values ('50000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'field', 'pending',
    now() + interval '10 minutes', 1500);
select public.coach_mark_paid((select id from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
  and practice_id = '50000000-0000-0000-0000-000000000001'));
select pg_temp.chk('coach can confirm a pending signup when capacity allows it',
  (select status = 'confirmed'
    and paid_via = 'manual' from public.signups where user_id = 'b0000000-0000-0000-0000-00000000000b'
    and practice_id = '50000000-0000-0000-0000-000000000001'));
