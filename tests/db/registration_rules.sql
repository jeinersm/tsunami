-- ---- 005: TeamUp's rules (James, Dec 12) ------------------------------------
reset role;
update public.settings set opens_hours = 168, cancel_hours = 2, full_refund_hours = 2, late_refund_pct = 0,
  promo_hold_minutes = 30, auto_promote_hours = 3, quiet_start = '20:00', quiet_end = '09:00';
select pg_temp.chk('005: James''s defaults: 7-day opening, 2-hour cutoff, no late refund, 30-minute claim, 3-hour'
    ' auto-promote',
  (select string_agg(column_name || '=' || column_default, ',' order by column_name) from information_schema.columns
   where table_schema = 'public' and table_name = 'settings'
     and column_name in ('opens_hours', 'cancel_hours', 'full_refund_hours', 'late_refund_pct', 'promo_hold_minutes',
       'auto_promote_hours'))
  = 'auto_promote_hours=3,cancel_hours=2,full_refund_hours=2,late_refund_pct=0,opens_hours=168,promo_hold_minutes=30');

-- Quiet hours (8 PM - 9 AM Pacific) do not count
select pg_temp.chk('005: a 30-minute claim window opened at 7:50 PM pauses overnight and ends at 9:20 AM',
  public.shift_counting(timestamptz '2027-01-12 19:50-08', 30) = timestamptz '2027-01-13 09:20-08');
select pg_temp.chk('...one opened at 10 PM runs 9:00-9:30 AM; one opened at 6 PM ends at 6:30 PM',
  public.shift_counting(timestamptz '2027-01-12 22:00-08', 30) = timestamptz '2027-01-13 09:30-08'
  and public.shift_counting(timestamptz '2027-01-12 18:00-08', 30) = timestamptz '2027-01-12 18:30-08');
select pg_temp.chk('...across the spring clock change it still ends at 9:20 AM local',
  public.shift_counting(timestamptz '2027-03-13 19:50-08', 30) = timestamptz '2027-03-14 09:20-07');
select pg_temp.chk('005: 2 hours before a 9:30 AM start is 6:30 PM the day before; before 6:45 PM it is 4:45 PM',
  public.shift_counting(timestamptz '2027-01-13 09:30-08', -120) = timestamptz '2027-01-12 18:30-08'
  and public.shift_counting(timestamptz '2027-01-12 18:45-08', -120) = timestamptz '2027-01-12 16:45-08');
select pg_temp.chk('...and counting_minutes measures it back',
  public.counting_minutes(timestamptz '2027-01-12 18:30-08', timestamptz '2027-01-13 09:30-08') = 120);

\set M1 91000000-0000-0000-0000-000000000001
insert into public.practices (id, title, starts_at, ends_at) values
 (:'M1', 'CCSF', timestamptz '2099-01-13 09:30-08', timestamptz '2099-01-13 11:00-08');
select pg_temp.chk('005: a new 9:30 AM practice opens 7 days before; full refund until 6:30 PM the day before, nothing'
    ' after',
  (select opens_at = starts_at - interval '7 days' and cancel_by = timestamptz '2099-01-12 18:30-08'
          and full_refund_by = cancel_by and late_refund_pct = 0
            and fee_cents = 1500 from public.practices where id = :'M1'));
update public.practices set starts_at = timestamptz '2099-01-13 18:45-08',
  ends_at = timestamptz '2099-01-13 20:30-08' where id = :'M1';
select pg_temp.chk('...moved to 6:45 PM, its cutoff becomes 4:45 PM the same day',
  (select cancel_by = timestamptz '2099-01-13 16:45-08' and full_refund_by = cancel_by
    and opens_at = starts_at - interval '7 days'
   from public.practices where id = :'M1'));

-- Players for this section: a payer, a paid member, a Complimentary player, one with credits, one buying the annual
-- plan
\set U1 f1000000-0000-0000-0000-000000000001
\set U2 f2000000-0000-0000-0000-000000000002
\set U3 f3000000-0000-0000-0000-000000000003
\set U4 f4000000-0000-0000-0000-000000000004
\set U5 f5000000-0000-0000-0000-000000000005
insert into auth.users (id, email, raw_user_meta_data) values
 (:'U1', 'pat@x.com', '{"full_name":"Pat Payer"}'), (:'U2', 'mo@x.com', '{"full_name":"Mo Member"}'),
 (:'U3', 'cy@x.com', '{"full_name":"Cy Comp"}'), (:'U4', 'cri@x.com', '{"full_name":"Cri Credits"}'),
 (:'U5', 'ann@x.com', '{"full_name":"Ann Annual"}');
update public.profiles set code_of_conduct_at = now() where id in (:'U1', :'U2', :'U3', :'U4', :'U5');
insert into public.agreement_acceptances (user_id, agreement_id)
  select id, :'waiver1' from public.profiles where id in (:'U1', :'U2', :'U3', :'U4', :'U5') on conflict do nothing;
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values (:'U2', '11111111-1111-1111-1111-111111111111', 'sub_mo', 'active', now() + interval '30 days');
select pg_temp.as_user(:'D');
select public.coach_set_complimentary(:'U3', true, 'Financial aid');

-- Profile: every field required, confirmed by the player
select pg_temp.as_user(:'U1');
update public.profiles set pronouns = null, profile_confirmed_at = null where id = :'U1';
select pg_temp.chk('005: signups stay blocked while a required field is missing',
  (public.my_price(:'Q1') ->> 'problem') like '%missing: pronouns%');
select pg_temp.fails('005: confirming details with a field missing is refused',
  'select public.confirm_my_profile(''{"phone": "415 555"}''::jsonb)', 'Please fill in: phone number, pronouns');
select pg_temp.fails('...an odd USA Water Polo number is refused',
  'select public.confirm_my_profile(''{"pronouns": "they/them", "usaw_number": "-12"}''::jsonb)',
  'USA Water Polo number (6 or 7 digits)');
select pg_temp.chk('035: the marketing question is not required (every test profile leaves it blank)',
  (select marketing_preference is null from public.profiles where id = :'U1')
  and not ('marketing preference' = any (public.profile_missing(:'U1'))));
select pg_temp.fails('...but a tab opened before the change can still send it (refused only for the missing field)',
  'select public.confirm_my_profile(''{"marketing_preference": "No"}''::jsonb)', 'Please fill in: pronouns.');
select pg_temp.fails('...and unknown fields are refused',
  'select public.confirm_my_profile(''{"role": "coach"}''::jsonb)', 'Unknown profile field');
update public.profiles set pronouns = 'they/them', usaw_number = '1234567', phone = '4155550100' where id = :'U1';
select pg_temp.chk('...a complete profile still has to be confirmed',
  (public.my_price(:'Q1') ->> 'problem') like 'Confirm your details%');
select pg_temp.chk('...confirming it records when',
  (select profile_confirmed_at is not null from
    public.confirm_my_profile('{"usaw_number": "123456", "medical_notes": "asthma"}'::jsonb)));
select pg_temp.chk('...and clears the way', (public.my_price(:'Q1') ->> 'problem') is null);
select pg_temp.fails('players cannot mark their own details confirmed',
  'update public.profiles set profile_confirmed_at = now() where id = auth.uid()', 'permission denied');
select pg_temp.fails('005: the USA Water Polo number and expiry are required',
  'select public.confirm_my_profile(''{"usaw_expires": ""}''::jsonb)', 'USA Water Polo membership expiry date');
update public.profiles set usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'U1';
select pg_temp.chk('005: an expiry before the practice warns but does not block',
  (public.my_price(:'Q1') ->> 'problem') is null
  and (public.my_price(:'Q1') ->> 'warning') =
    'Your USA Water Polo membership expires before this practice. Renew it, or register for a trial at least two days'
      ' before, so you''re covered.');
select pg_temp.as_user(:'U2');
set role authenticated;
select count(*) as comp_plans_seen from public.plans where billing = 'coach' \gset
select count(*) as others_profiles from public.profiles where id = :'U1' \gset
reset role;
select pg_temp.chk('005: players do not see the Complimentary plan, or anyone else''s profile (medical notes, address)',
  :comp_plans_seen = 0 and :others_profiles = 0);

-- Session types and who pays for them
\set OC 93000000-0000-0000-0000-000000000003
\set BC 94000000-0000-0000-0000-000000000004
insert into public.practices (id, kind, name, title, starts_at, ends_at, field_cap, goalie_cap, opens_at,
  cancel_by) values
 (:'OC', 'olympic_club', 'Olympic Club', 'Olympic Club', now() + interval '2 days', now() + interval '2 days 2 hours',
   13, 0,
  now() - interval '1 hour', now() + interval '1 day');
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap, opens_at,
  cancel_by) values
 (:'BC', 'bootcamp', 'Beginner bootcamp', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours',
   3000, 10, 0,
  now() - interval '1 hour', now() + interval '2 days');
select pg_temp.chk('005: Olympic Club costs $20 unless a coach sets another price',
  (select fee_cents = 2000 from public.practices where id = :'OC'));
select pg_temp.fails('005: a bootcamp needs a price',
  'insert into public.practices (kind, title, starts_at, ends_at) values (''bootcamp'', ''MLK'', now() + interval ''5'
    ' days'', now() + interval ''5 days 2 hours'')', 'Set a price', 'postgres');
select pg_temp.chk('005: Complimentary covers practices, Olympic Club and bootcamps, but not events',
  public.pricing_for(:'U3', :'Q2') ->> 'via' = 'comp' and public.pricing_for(:'U3', :'OC') ->> 'via' = 'comp'
  and public.pricing_for(:'U3', :'BC') ->> 'via' = 'comp' and public.pricing_for(:'U3', :'E1') ->> 'via' = 'stripe');
select pg_temp.chk('005: a paid membership covers practices only: Olympic Club and bootcamps are paid',
  public.pricing_for(:'U2', :'Q2') ->> 'via' = 'membership' and (public.pricing_for(:'U2',
    :'OC') ->> 'amount')::int = 2000
  and public.pricing_for(:'U2', :'BC') ->> 'via' = 'stripe');
select pg_temp.as_user(:'U1');
select pg_temp.fails('players cannot give Complimentary',
  'select public.coach_set_complimentary(auth.uid(), true, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.fails('005: Complimentary is refused while a paid membership runs',
  'select public.coach_set_complimentary(' || quote_literal(:'U2') || ', true, '''')', 'paid membership until');

-- Practice credits (a TeamUp class pack)
select pg_temp.as_user(:'U1');
select pg_temp.fails('players cannot give themselves credits',
  'select public.coach_grant_credits(auth.uid(), ''{bootcamp}'', 4, null, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select id as cr1 from public.coach_grant_credits(:'U4', '{bootcamp}', 2, null, 'Bootcamp 4-pack') \gset
select pg_temp.chk('005: bootcamp credits pay for a bootcamp, not Olympic Club',
  public.pricing_for(:'U4', :'BC') ->> 'via' = 'credit' and public.pricing_for(:'U4', :'OC') ->> 'via' = 'stripe');
select pg_temp.as_user(:'U4');
select id as c4a from public.claim_spot(:'BC', 'field') \gset
select pg_temp.chk('...signing up uses one: confirmed, no charge, one left',
  (select status = 'confirmed' and paid_via = 'credit' and credit_id = :'cr1'
    and amount_cents = 0 from public.signups where id = :'c4a')
  and public.credits_left(:'cr1') = 1 and (public.my_membership() -> 'credits' -> 0 ->> 'left')::int = 1);
select public.cancel_signup_db(:'c4a', :'U4');
select pg_temp.chk('...cancelling in time gives it back', public.credits_left(:'cr1') = 2);
select id as c4b from public.claim_spot(:'BC', 'field') \gset
update public.practices set cancel_by = now() - interval '1 minute',
  full_refund_by = now() - interval '1 minute' where id = :'BC';
select pg_temp.chk('...a late cancel', (public.cancel_signup_db(:'c4b', :'U4') ->> 'pct')::int = 0);
select pg_temp.chk('...uses it up', public.credits_left(:'cr1') = 1);
select pg_temp.fails('players cannot list credits', 'select * from public.coach_member_credits(auth.uid())',
  'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.chk('005: coaches see each credit with how many are left',
  (select left_count = 1 and granted = 2 and kinds = '{bootcamp}'
    and note = 'Bootcamp 4-pack' from public.coach_member_credits(:'U4') where id = :'cr1'));
select id as cr2 from public.coach_grant_credits(:'U4', '{practice}', 1,
  (now() at time zone 'America/Los_Angeles')::date - 1, 'expired') \gset
select pg_temp.chk('005: expired credits are not used', public.pricing_for(:'U4', :'Q2') ->> 'via' = 'stripe');
select public.coach_revoke_credits(:'cr1');
select public.coach_revoke_credits(:'cr2');
select pg_temp.chk('005: a coach can take back unused credits; used ones stay in the history',
  public.credits_left(:'cr1') = 0 and (select granted = 1 from public.credits where id = :'cr1')
  and not exists (select 1 from public.credits where id = :'cr2'));

-- The waitlist: line order, 30-minute claims, automatic promotion more than 3 hours out
\set WL 95000000-0000-0000-0000-000000000005
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WL', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 1, 0, now() - interval '1 hour',
   now() + interval '1 day');
select pg_temp.as_user(:'U3');
select id as wl_holder from public.claim_spot(:'WL', 'field') \gset
select pg_temp.as_user(:'U1');
select id as wl_payer from public.claim_spot(:'WL', 'field') \gset
select pg_temp.as_user(:'U2');
select id as wl_member from public.claim_spot(:'WL', 'field') \gset
select pg_temp.chk('005: full practice: the payer is first on the waitlist, the member second',
  (select string_agg(status::text, ',' order by created_at) from public.signups where id in (:'wl_holder', :'wl_payer',
    :'wl_member'))
  = 'confirmed,waitlist,waitlist');
select public.cancel_signup_db(:'wl_holder', :'U3');
select pg_temp.chk('005: a spot opens: the payer keeps their place and gets 30 counting minutes to pay; the member'
    ' waits',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at = least(public.shift_counting(promoted_at,
    30), (select starts_at from public.practices where id = :'WL'))
   from public.signups where id = :'wl_payer')
  and (select status = 'waitlist' from public.signups where id = :'wl_member'));
select pg_temp.chk('...with an email to pay and claim it',
  exists (select 1 from public.email_outbox where user_id = :'U1' and kind = 'promoted'
    and body like '%claim it and pay by%' and body like '%#practice-' || :'WL' || '%'));
update public.signups set hold_expires_at = now() - interval '1 second' where id = :'wl_payer';
select public.expire_holds();
select pg_temp.chk('005: the claim runs out: more than 3 hours before, the member is signed up straight away',
  (select status = 'cancelled' and cancel_reason = 'expired' from public.signups where id = :'wl_payer')
  and (select status = 'confirmed' and paid_via = 'membership' from public.signups where id = :'wl_member')
  and exists (select 1 from public.email_outbox where user_id = :'U2' and subject like 'You''re in:%'));

\set WN 96000000-0000-0000-0000-000000000006
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WN', 'MLK Pool', now() + interval '2 hours', now() + interval '4 hours', 1, 0, now() - interval '1 day',
   now() + interval '1 hour');
select pg_temp.as_user(:'U3');
select id as wn_holder from public.claim_spot(:'WN', 'field') \gset
select pg_temp.as_user(:'U2');
select id as wn_member from public.claim_spot(:'WN', 'field') \gset
select public.cancel_signup_db(:'wn_holder', :'U3');
select pg_temp.chk('005: inside 3 hours even a covered member gets a claim window, ending no later than the start',
  (select status = 'pending' and amount_cents = 0
    and hold_expires_at <= (select starts_at from public.practices where id = :'WN')
   from public.signups where id = :'wn_member'));
select pg_temp.as_user(:'U1');
select pg_temp.fails('...nobody else can claim it',
  'select public.claim_held_spot(' || quote_literal(:'wn_member') || ')', 'not found');
select pg_temp.as_user(:'U2');
select pg_temp.chk('...the member claims it without paying',
  (select status = 'confirmed' and paid_via = 'membership' from public.claim_held_spot(:'wn_member')));
select pg_temp.as_user(:'U1');
select id as oc_payer from public.claim_spot(:'OC', 'field') \gset
select pg_temp.fails('005: someone who has to pay cannot claim without paying',
  'select public.claim_held_spot(' || quote_literal(:'oc_payer') || ')', 'needs payment');
select pg_temp.as_user(:'D');
select pg_temp.chk('005: coaches see the USA Water Polo warning on that signup',
  (select warning like '%expires before this session%' from public.coach_usaw_warnings(array[:'OC']::uuid[]) where
    signup_id = :'oc_payer'));
update public.profiles set usaw_expires = date '2099-12-31' where id = :'U1';
select pg_temp.as_user(:'D');
select pg_temp.fails('005: a session''s type is locked once players sign up',
  'update public.practices set kind = ''practice'' where id = ' || quote_literal(:'OC'), 'locked', 'postgres');

\set WS 97000000-0000-0000-0000-000000000007
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by) values
 (:'WS', 'MLK Pool', now() - interval '10 minutes', now() + interval '1 hour', 1, 0, now() - interval '1 day',
   now() - interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'WS', :'U3', 'field', 'confirmed',
  'comp');
insert into public.signups (practice_id, user_id, role, status) values (:'WS', :'U1', 'field', 'waitlist');
select public.cancel_signup_db((select id from public.signups where practice_id = :'WS' and user_id = :'U3'), :'U3');
select pg_temp.chk('005: nobody is promoted once the session has started',
  (select status = 'waitlist' from public.signups where practice_id = :'WS' and user_id = :'U1'));

-- Refunds: full until 2 hours before, nothing after
\set RF 98000000-0000-0000-0000-000000000008
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'RF', 'MLK Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 5, 0, now() - interval '1 hour');
select pg_temp.as_user(:'U1');
select id as rf1 from public.claim_spot(:'RF', 'field') \gset
select public.confirm_paid(:'rf1', 'pi_rf1', 'cs_rf1', 1500, null);
select pg_temp.chk('005: cancelling more than 2 hours before refunds in full',
  (public.cancel_signup_db(:'rf1', :'U1') ->> 'amount')::int = 1500);
select id as rf2 from public.claim_spot(:'RF', 'field') \gset
select public.confirm_paid(:'rf2', 'pi_rf2', 'cs_rf2', 1500, null);
update public.practices set starts_at = now() + interval '90 minutes', ends_at = now() + interval '3 hours',
  cancel_by = now() - interval '1 minute', full_refund_by = now() - interval '1 minute' where id = :'RF';
select pg_temp.chk('...and inside 2 hours it is a late cancel with no refund',
  (select (r ->> 'refund')::boolean = false and (r ->> 'pct')::int = 0
    and (r ->> 'late')::boolean from public.cancel_signup_db(:'rf2', :'U1') r));

-- The annual plan: one payment for 365 days; a renewal starts when the current one ends
\set AN 22222222-2222-2222-2222-222222222222
select pg_temp.fails('005: a one-payment plan needs a length',
  'insert into public.plans (name, amount_cents, interval, billing) values (''Bad'', 100, ''year'', ''once'')',
  'plans_once_duration', 'postgres');
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month, billing, duration_days)
  values (:'AN', 'Annual', 60000, 'year', 1, 8, 'once', 365);
select pg_temp.chk('005: someone without a membership can buy the annual plan, starting now',
  (select terms ->> 'problem' is null and terms ->> 'starts_at' is null from public.membership_purchase_terms(:'U5',
    :'AN') terms));
select pg_temp.chk('...paying for it is recorded',
  (public.record_membership_once(:'U5', null, :'AN', 'cs_an1', 'pi_an1', 60000, 'https://r/1') ->> 'ok')::boolean);
select pg_temp.chk('...as a 365-day membership that does not renew, with the payment',
  (select status = 'active' and source = 'once' and cancel_at_period_end and stripe_subscription_id is null
              and current_period_end between now() + interval '364 days' and now() + interval '366 days'
       from public.memberships where user_id = :'U5')
  and exists (select 1 from public.payments where stripe_id = 'pi_an1' and kind = 'membership'
    and amount_cents = 60000));
select pg_temp.chk('...the same payment twice changes nothing',
  (public.record_membership_once(:'U5', null, :'AN', 'cs_an1', 'pi_an1', 60000, null) ->> 'already')::boolean);
select pg_temp.chk('...it covers 8 practices a month', public.pricing_for(:'U5', :'R7') ->> 'via' = 'membership');
select current_period_end as an_end from public.memberships where user_id = :'U5' \gset
select pg_temp.chk('005: renewing early (annual or monthly) starts when the current membership ends',
  (public.membership_purchase_terms(:'U5', :'AN') ->> 'starts_at')::timestamptz = :'an_end'::timestamptz
  and (public.membership_purchase_terms(:'U5',
    '11111111-1111-1111-1111-111111111111') ->> 'starts_at')::timestamptz = :'an_end'::timestamptz);
select public.record_membership_once(:'U5', null, :'AN', 'cs_an2', 'pi_an2', 60000, null);
select pg_temp.chk('...the renewal adds 365 days to the end',
  (select current_period_end = :'an_end'::timestamptz + interval '365 days' from public.memberships where user_id =
  :'U5'));
select pg_temp.chk('005: Complimentary players and Stripe members cannot buy another membership',
  public.membership_purchase_terms(:'U3', :'AN') ->> 'problem' like '%Complimentary%'
  and public.membership_purchase_terms(:'U2', :'AN') ->> 'problem' like '%Manage billing%');
select pg_temp.chk('...a payment for one anyway is refused (and refunded by the webhook)',
  (public.record_membership_once(:'U2', null, :'AN', 'cs_an3', 'pi_an3', 60000, null) ->> 'reason') = 'conflict');
update public.memberships set current_period_end = now() + interval '10 days', reminded_at = null where user_id = :'U5';
select pg_temp.chk('005: 14 days before it ends, a renewal reminder is queued',
  public.queue_membership_reminders() >= 1);
select pg_temp.chk('...once',
  exists (select 1 from public.email_outbox where user_id = :'U5' and kind = 'membership_ending')
  and public.queue_membership_reminders() = 0);

-- Coaches see it all
select pg_temp.as_user(:'D');
select pg_temp.chk('005: Members tab shows Complimentary, credits, address and medical notes',
  (select complimentary and membership_plan = 'Complimentary' from public.coach_members(90) where id = :'U3')
  and (select medical_notes = 'asthma' and profile_confirmed_at is not null
    and city = 'San Francisco' from public.coach_members(90) where id = :'U1')
  and (select credits_left = 0 from public.coach_members(90) where id = :'U4'));
select public.coach_set_complimentary(:'U3', false, 'Aid ended');
select pg_temp.chk('...and can end Complimentary', not public.member_covers(:'U3', now()) and public.pricing_for(:'U3',
  :'Q2') ->> 'via' = 'stripe');
select public.coach_set_blocked(:'U4', true, 'test');
select pg_temp.chk('005: a coach can block and unblock someone', public.pricing_for(:'U4',
  :'Q2') ->> 'via' = 'blocked');
select public.coach_set_blocked(:'U4', false, '');

select pg_temp.as_user(:'U2');
select public.confirm_my_profile('{"gender": "Non-binary, Two-Spirit, my own words", "pronouns": "she/her,'
    ' they/them"}');
select pg_temp.chk('005: gender and pronouns take several choices and the player''s own words',
  (select gender = 'Non-binary, Two-Spirit, my own words' and pronouns = 'she/her, they/them'
    and profile_confirmed_at is not null
   from public.profiles where id = :'U2'));
select pg_temp.fails('...an empty answer is refused ("Prefer not to answer" is always a choice)',
  'select public.confirm_my_profile(''{"pronouns": " "}'')', 'pronouns');
reset role;
