
\i supabase/migrations/20261221070000_late_payment_for_cancelled_booking.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap)
values ('Late payment for a cancelled booking',now()+interval '63 days',now()+interval '63 days 1 hour',
        now()-interval '1 day',now()+interval '62 days',now()+interval '62 days',4,4)
returning id as lp_practice \gset
-- The hold lapsed and the worker cancelled it; the player booked again; then the old Checkout was paid.
insert into public.signups(practice_id,user_id,role,status,amount_cents,cancelled_at,cancel_reason)
values (:'lp_practice',:'LF','field','cancelled',1500,now(),'expired') returning id as lp_old \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'lp_practice',:'LF','goalie','pending',1500,now()+interval '10 minutes') returning id as lp_new \gset
select public.confirm_paid(:'lp_old','pi_lp_old','cs_lp_old',1500,null) as r \gset
select pg_temp.chk('a lapsed hold paid after booking again is refused as rebooked, not an error',
  not (:'r'::jsonb->>'ok')::boolean and :'r'::jsonb->>'reason' = 'rebooked'
  and (select status='cancelled' and cancel_reason='expired' from public.signups where id=:'lp_old')
  and (select status='pending' from public.signups where id=:'lp_new')
  and exists (select 1 from public.payments where stripe_id='pi_lp_old' and amount_cents=1500));
-- Without the new booking, a lapsed hold can still be paid for late while a spot is free.
update public.signups set status='cancelled',cancelled_at=now(),hold_expires_at=null,cancel_reason='withdrew' where
  id=:'lp_new';
select public.confirm_paid(:'lp_old','pi_lp_old2','cs_lp_old2',1500,null) as r \gset
select pg_temp.chk('a lapsed hold with no new booking is still accepted late while a spot is free',
  (:'r'::jsonb->>'ok')::boolean
  and (select status='confirmed' and stripe_payment_intent='pi_lp_old2' from public.signups where id=:'lp_old'));
-- Paid, cancelled with a refund owed, then a second Checkout for the same booking was paid.
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents,stripe_payment_intent)
values (:'lp_practice',:'U1','field','confirmed','stripe',1500,'pi_lp_first') returning id as lp_paid \gset
insert into public.payments(user_id,signup_id,kind,description,amount_cents,stripe_id)
values (:'U1',:'lp_paid','drop_in','Late payment test',1500,'pi_lp_first');
select public.cancel_signup_db(:'lp_paid',:'U1');
select public.confirm_paid(:'lp_paid','pi_lp_second','cs_lp_second',1500,null) as r \gset
select pg_temp.chk('a second payment for a cancelled booking is refused and keeps the refund owed on the first',
  not (:'r'::jsonb->>'ok')::boolean and :'r'::jsonb->>'reason' = 'cancelled'
  and (select status='cancelled' and stripe_payment_intent='pi_lp_first' from public.signups where id=:'lp_paid')
  and (select payment_intent='pi_lp_first' and amount_cents=1500 from public.refunds_due(:'lp_paid')));
-- Withdrawn before paying, then the open Checkout was paid.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'lp_practice',:'U1','goalie','pending',1500,now()+interval '10 minutes') returning id as lp_withdrew \gset
select public.cancel_signup_db(:'lp_withdrew',:'U1');
select public.confirm_paid(:'lp_withdrew','pi_lp_withdrew','cs_lp_withdrew',1500,null) as r \gset
select pg_temp.chk('a payment for a withdrawn booking is refused, not booked',
  (:'r'::jsonb->>'reason') = 'cancelled'
  and (select status='cancelled' from public.signups where id=:'lp_withdrew'));

-- A late payment uses the credit that was returned when the original hold expired.
-- The history and attendance views both omit rows still marked as expired.
\set LP_CREDIT_USER f7000000-0000-0000-0000-000000000001
insert into auth.users(id,email,raw_user_meta_data)
values (:'LP_CREDIT_USER','late.payment.credit@x.com','{"full_name":"Late Payment"}');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Late payment credit attendance',now()-interval '1 hour',now()+interval '1 hour',
        now()-interval '1 day',now()-interval '2 hours',now()-interval '2 hours',2,1,1500)
returning id as lp_credit_practice \gset
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Late payment owed credit',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',2,1,1500)
returning id as lp_owed_practice \gset
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'LP_CREDIT_USER',500,'Late payment credit test');
select pg_temp.as_user(null);
insert into public.signups(practice_id,user_id,role,status,amount_cents,credit_cents,hold_expires_at)
values (:'lp_credit_practice',:'LP_CREDIT_USER','field','pending',1000,500,now()-interval '1 minute')
returning id as lp_credit_signup \gset
insert into public.account_credit(user_id,cents,reason,signup_id,note)
values (:'LP_CREDIT_USER',-500,'used',:'lp_credit_signup','Late payment credit test');
update public.signups set status='cancelled',cancelled_at=now(),cancel_reason='expired'
where id=:'lp_credit_signup';
select pg_temp.chk('expiry returned the credit and restored the full price',
  (select amount_cents=1500 and credit_cents=0
    and cancel_reason='expired' from public.signups where id=:'lp_credit_signup')
  and public.account_balance(:'LP_CREDIT_USER')=500);
select public.confirm_paid(:'lp_credit_signup','pi_lp_credit','cs_lp_credit',1000,null) as r \gset
select pg_temp.chk('late card payment re-debits returned credit and removes only the expiry marker',
  (:'r'::jsonb->>'ok')::boolean
  and (select status='confirmed' and amount_cents=1000 and credit_cents=500 and cancel_reason is null
       from public.signups where id=:'lp_credit_signup')
  and public.account_balance(:'LP_CREDIT_USER')=0
  and exists (select 1 from public.account_credit where signup_id=:'lp_credit_signup' and reason='used'
    and cents=-500));
select pg_temp.chk('late paid expired booking appears in both history and attendance',
  exists (select 1 from jsonb_array_elements(public.history_for(:'LP_CREDIT_USER'::uuid)->'sessions') h
          where h->>'venue'='Late payment credit attendance' and h->>'status'='came')
  and exists (select 1 from public.attendance_sessions(now()-interval '1 day') a
              where a.session_key='app:'||:'lp_credit_practice' and a.came=1
                and a.people @> array['u:'||:'LP_CREDIT_USER']));

-- Paying a coach-added owed signup must also reconcile available account credit.
select pg_temp.as_user(:'D');
select public.coach_change_account_credit(:'LP_CREDIT_USER',500,'Late owed payment credit test');
select pg_temp.as_user(null);
insert into public.signups(practice_id,user_id,role,status,amount_cents,owed_since)
values (:'lp_owed_practice',:'LP_CREDIT_USER','field','confirmed',1500,now())
returning id as lp_owed_signup \gset
select public.confirm_paid(:'lp_owed_signup','pi_lp_owed','cs_lp_owed',1000,null) as r \gset
select pg_temp.chk('payment of an owed signup reconciles credit before recording the card amount',
  (:'r'::jsonb->>'ok')::boolean and (:'r'::jsonb->>'owed')::boolean
  and (select paid_via='stripe' and amount_cents=1000 and credit_cents=500 and owed_since is null
       from public.signups where id=:'lp_owed_signup')
  and public.account_balance(:'LP_CREDIT_USER')=0);
rollback;


\i supabase/migrations/20261221071000_claim_respects_waitlist.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Lapsed hold and a waitlist',now()+interval '64 days',now()+interval '64 days 1 hour',
        now()-interval '1 day',now()+interval '63 days',now()+interval '63 days',1,1,1500)
returning id as wl_practice \gset
-- Lena's field hold lapsed before the worker ran, Lou waits for field, then Lena books goalie instead.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'wl_practice',:'LB_P','field','pending',1500,now()-interval '1 minute',now()-interval '20 minutes')
returning id as wl_lapsed \gset
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'wl_practice',:'LB_Q','field','waitlist',now()-interval '10 minutes') returning id as wl_waiting \gset
select pg_temp.as_user(:'LB_P');
select status as wl_goalie from public.claim_spot(:'wl_practice','goalie') \gset
reset role;
select pg_temp.chk('a claim that cancels the claimer''s own lapsed hold moves the waitlist up into that spot',
  :'wl_goalie' = 'pending'
  and (select status='cancelled' and cancel_reason='expired' from public.signups where id=:'wl_lapsed')
  and (select status='pending' and hold_expires_at > now() from public.signups where id=:'wl_waiting'));

insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Lapsed hold, someone waiting, a new claim',now()+interval '65 days',now()+interval '65 days 1 hour',
        now()-interval '1 day',now()+interval '64 days',now()+interval '64 days',1,1,1500)
returning id as wl_practice2 \gset
-- Someone else's field hold lapsed before the worker ran, Lou waits for field, then Lena claims field.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'wl_practice2',:'LF','field','pending',1500,now()-interval '1 minute',now()-interval '20 minutes');
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'wl_practice2',:'LB_Q','field','waitlist',now()-interval '10 minutes') returning id as wl_waiting2 \gset
select pg_temp.as_user(:'LB_P');
select status as wl_new from public.claim_spot(:'wl_practice2','field') \gset
reset role;
select pg_temp.chk('a new claim does not take a lapsed hold''s spot ahead of the waitlist',
  :'wl_new' = 'waitlist' and (select status='pending' from public.signups where id=:'wl_waiting2'));
rollback;

\i supabase/migrations/20261221090000_credit_on_covered_holds_and_discounts.sql

-- Found by the generated booking sequences: account credit on a hold that a new membership then covers, and a
-- discount paid partly or wholly with account credit.
begin;
\set MA 2026c000-0000-0000-0000-0000000000a1
\set DC 2026c000-0000-0000-0000-0000000000a2
\set DCODE 2026c000-0000-0000-0000-0000000000c2
insert into auth.users (id, email, raw_user_meta_data) values
  (:'MA', 'mia.activate@x.com', '{"full_name":"Mia Activate"}'), (:'DC', 'dev.code@x.com', '{"full_name":"Dev Code"}');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Credit, then a membership',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',5,1,1500)
returning id as ma_practice \gset
insert into public.account_credit (user_id, cents, reason, note) values (:'MA', 500, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'ma_practice',:'MA','field','pending',1500,now()+interval '30 minutes') returning id as ma_hold \gset
select public.use_account_credit(:'ma_hold');
insert into public.memberships (user_id, plan_id, status, current_period_end, source)
values (:'MA', '11111111-1111-1111-1111-111111111111', 'active', now() + interval '90 days', 'stripe');
select public.membership_activated(:'MA');
select pg_temp.chk('a hold that a new membership covers gives back the account credit put toward it',
  (select status='confirmed' and paid_via='membership' and amount_cents=0 and credit_cents=0
   from public.signups where id=:'ma_hold')
  and public.account_balance(:'MA')=500);

insert into public.discount_codes (id, code, percent_off, for_practices, max_uses)
values (:'DCODE', 'SEQTWENTY', 20, true, 5);
update public.profiles set discount_code_id = :'DCODE' where id = :'DC';
insert into public.account_credit (user_id, cents, reason, note) values (:'DC', 500, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'ma_practice',:'DC','field','pending',1200,now()+interval '30 minutes') returning id as dc_part \gset
select public.use_account_credit(:'dc_part');
select pg_temp.chk('a discounted hold keeps its code when account credit pays part of it',
  (select amount_cents=700 and credit_cents=500 and discount_code_id=:'DCODE' from public.signups where id=:'dc_part'));
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('A discount paid with credit',now()+interval '67 days',now()+interval '67 days 1 hour',
        now()-interval '1 day',now()+interval '66 days',now()+interval '66 days',5,1,1500)
returning id as dc_practice \gset
insert into public.account_credit (user_id, cents, reason, note) values (:'DC', 1200, 'added', 'test');
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'dc_practice',:'DC','field','pending',1200,now()+interval '30 minutes') returning id as dc_whole \gset
select public.use_account_credit(:'dc_whole');
select pg_temp.chk('a discounted booking paid wholly with account credit keeps its code and counts as a use',
  (select status='confirmed' and paid_via='credit_account' and credit_cents=1200 and discount_code_id=:'DCODE'
   from public.signups where id=:'dc_whole')
  and public.code_uses(:'DCODE')=2);
rollback;

\i supabase/migrations/20261221095000_usaw_warning_no_trial.sql

begin;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('USA Water Polo renewal wording',now()+interval '66 days',now()+interval '66 days 1 hour',
        now()-interval '1 day',now()+interval '65 days',now()+interval '65 days',1,1,1500)
returning id as uw_practice \gset
update public.profiles set usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'U1';
select pg_temp.chk('the USA Water Polo expiry warning says to renew, with no trial (trials are for new players only)',
  public.usaw_warning(:'U1', :'uw_practice')
    = 'Your USA Water Polo membership expires before this practice. Renew it before then so you''re covered.');
rollback;
-- ---- Pacific day and month boundaries ----------------------------------------------------------------------------
-- The database runs in UTC, so from 4 or 5 PM Pacific its date is already tomorrow, and in a month's last evening its
-- month is already next month. Each rule below must use the Pacific date. The times sit on either side of that line, so
-- a rule that used the UTC date would fail whatever time of day the test runs.
begin;
\set BM '2027d000-0000-0000-0000-0000000000b1'
\set BLATE '2027d000-0000-0000-0000-0000000000a1'
\set BNEXT '2027d000-0000-0000-0000-0000000000a2'
insert into auth.users (id, email, raw_user_meta_data) values (:'BM', 'boundary@x.com', '{"full_name":"Bea Boundary"}');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'BLATE', 'MLK Pool', timestamptz '2027-01-31 20:00-08', timestamptz '2027-01-31 21:30-08', 10, 2,
   now() - interval '1 hour', timestamptz '2027-01-31 17:00-08'),
 (:'BNEXT', 'MLK Pool', timestamptz '2027-02-01 07:00-08', timestamptz '2027-02-01 08:30-08', 10, 2,
   now() - interval '1 hour', timestamptz '2027-02-01 04:00-08');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'BLATE', :'BM', 'field',
  'confirmed', 'membership');
select pg_temp.chk('boundary: a member''s 8 PM practice on Jan 31 counts toward January, not February',
  public.membership_used(:'BM', timestamptz '2027-01-15 12:00-08') = 1
  and public.membership_used(:'BM', timestamptz '2027-02-01 07:00-08') = 0);

insert into public.membership_pauses (user_id, starts_on, ends_on, note) values (:'BM', date '2027-01-31',
  date '2027-01-31', 'boundary');
select pg_temp.chk('boundary: a pause for Jan 31 covers 8 PM that evening, and not 8 PM the evening before',
  public.paused_on(:'BM', timestamptz '2027-01-31 20:00-08') and not public.paused_on(:'BM',
    timestamptz '2027-01-30 20:00-08'));

insert into public.discount_codes (id, code, percent_off, starts_on, ends_on, for_practices)
  values ('2027d000-0000-0000-0000-0000000000c1', 'BOUNDARY', 10, date '2027-01-31', date '2027-01-31', true);
select pg_temp.chk('boundary: a code for Jan 31 works at 8 PM that evening, and not at 8 PM the evening before',
  public.code_live_at((select c from public.discount_codes c where code = 'BOUNDARY'),
    timestamptz '2027-01-31 20:00-08')
  and not public.code_live_at((select c from public.discount_codes c where code = 'BOUNDARY'),
    timestamptz '2027-01-30 20:00-08'));

insert into public.credits (user_id, kinds, granted, note, expires_on) values (:'BM', '{practice}', 1, 'boundary',
  date '2027-01-31');
select pg_temp.chk('boundary: a credit expiring Jan 31 still pays for an 8 PM practice that day, not one the next'
    ' morning',
  public.credit_for(:'BM', 'practice', timestamptz '2027-01-31 20:00-08') is not null
  and public.credit_for(:'BM', 'practice', timestamptz '2027-02-01 07:00-08') is null);

update public.profiles set usaw_expires = date '2027-01-31' where id = :'BM';
select pg_temp.chk('boundary: USA Water Polo cover ending Jan 31 covers an 8 PM practice that day, not one the next'
    ' morning',
  public.usaw_warning(:'BM', :'BLATE') is null and public.usaw_warning(:'BM', :'BNEXT') is not null);

select pg_temp.chk('boundary: an 8 PM practice is labelled with its Pacific day',
  public.fmt_when(timestamptz '2027-01-31 20:00-08') like 'Sun Jan 31,%'
  and public.session_label(:'BLATE') like '%Jan 31%');
rollback;
