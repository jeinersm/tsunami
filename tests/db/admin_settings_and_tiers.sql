-- ---- 003: admin side --------------------------------------------------------
\set I 11000000-0000-0000-0000-000000000011
\set J 12000000-0000-0000-0000-000000000012
\set K 13000000-0000-0000-0000-000000000013
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
 (:'I', 'ivy@x.com',  '{"full_name":"Ivy Ito"}',  '{"providers":["google"]}'),
 (:'J', 'jack@x.com', '{"full_name":"Jack Jones"}', '{"providers":["email"]}'),
 (:'K', 'kim@x.com',  '{"full_name":"Kim Kato"}',  '{}');
update public.profiles set code_of_conduct_at = now() where id in (:'I', :'J', :'K');
update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, opens_hours = 72;
select id as t_dropin from public.tiers where auto = 'drop_in' \gset
select id as t_member from public.tiers where auto = 'member' \gset
select id as t_comp from public.tiers where name = 'Comp' \gset
select id as t_blocked from public.tiers where name = 'Blocked' \gset

select pg_temp.chk('four tiers are seeded, two of them automatic',
  (select count(*) = 4 and count(auto) = 2 from public.tiers));
select pg_temp.chk('a new player is Drop In', (public.tier_of(:'I')).name = 'Drop In');
select pg_temp.chk('a Stripe member is Member automatically', (public.tier_of(:'H')).name = 'Member');
select pg_temp.chk('the automatic Member tier does not add to the plan''s allowance', public.allowance_for(:'H',
  now()) = 2);

-- Q1: an ordinary practice in 2 days, Q2: in 3 days and already open
\set Q1 a1000000-0000-0000-0000-000000000001
\set Q2 a2000000-0000-0000-0000-000000000002
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
 (:'Q1', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 10, 2);
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
 (:'Q2', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 10, 2, now() - interval '1 hour');
select pg_temp.chk('a new practice locks today''s price and refund terms',
  (select fee_cents = 1500 and late_refund_pct = 50 and full_refund_by = starts_at - interval '24 hours'
          and cancel_by = starts_at - interval '3 hours' from public.practices where id = :'Q1'));

-- Coach-set tiers
select pg_temp.as_user(:'I');
select pg_temp.fails('a player cannot set tiers',
  'select public.coach_set_tier(auth.uid(), ' || quote_literal(:'t_comp') || ', null, '''')', 'Coaches only');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'I', :'t_comp', null, 'Assistant coach');
select public.coach_set_tier(:'J', :'t_blocked', null, '');
select pg_temp.as_user(:'I');
select pg_temp.chk('005: the Comp tier alone no longer makes a practice free',
  (public.my_price(:'Q1') ->> 'via') = 'stripe');
select pg_temp.as_user(:'D');
select public.coach_set_complimentary(:'I', true, 'Assistant coach');
select pg_temp.as_user(:'I');
select pg_temp.chk('Complimentary plan: practice is confirmed free, as comp',
  (select status = 'confirmed' and paid_via = 'comp' and amount_cents = 0 from public.claim_spot(:'Q1', 'field')));
select pg_temp.as_user(:'J');
select pg_temp.chk('Blocked: price card says blocked', (public.my_price(:'Q1') ->> 'via') = 'blocked'
  and (public.my_price(:'Q1') ->> 'problem') like '%cannot sign up%');
select pg_temp.fails('Blocked: signing up is refused',
  'select public.claim_spot(' || quote_literal(:'Q1') || ', ''field'')', 'cannot sign up');

select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', :'t_comp', (now() at time zone 'America/Los_Angeles')::date - 1, '');
select pg_temp.chk('a coach-set tier that has ended falls back to Drop In', (public.tier_of(:'K')).name = 'Drop In');
select public.coach_set_tier(:'K', :'t_comp', (now() at time zone 'America/Los_Angeles')::date + 1, '');
select pg_temp.chk('a tier set until tomorrow covers today but not a practice in 3 days',
  (public.tier_of(:'K')).name = 'Comp' and (public.tier_of(:'K', now() + interval '3 days')).name = 'Drop In');
select pg_temp.fails('005: a tier cannot have its own price',
  'insert into public.tiers (name, practice_fee_cents) values (''Student'', 1000)', 'tiers_no_fees', 'postgres');
insert into public.tiers (name) values ('Student');
select public.coach_set_tier(:'K', (select id from public.tiers where name = 'Student'), null, '');
select pg_temp.as_user(:'K');
select pg_temp.chk('a custom tier keeps the practice price',
  (public.my_price(:'Q1') ->> 'amount')::int = 1500 and (public.my_price(:'Q1') ->> 'via') = 'stripe');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', :'t_member', null, 'TeamUp member until further notice');
select pg_temp.as_user(:'K');
select pg_temp.chk('005: Member set by a coach without a membership covers nothing',
  (public.my_price(:'Q1') ->> 'via') = 'stripe' and (public.my_membership() ->> 'allowance')::int = 0
  and (public.my_membership() ->> 'tier') = 'Member');
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'K', null, null, '');
select pg_temp.chk('clearing the tier puts the player back on Drop In', (public.tier_of(:'K')).name = 'Drop In');

select pg_temp.as_user(:'K');
select pg_temp.chk('my_prices answers for several practices at once',
  (select (r -> :'Q1' ->> 'amount')::int = 1500 and r ? :'Q2' and not r ? '00000000-0000-0000-0000-000000000000'
   from public.my_prices(array[:'Q1', :'Q2', '00000000-0000-0000-0000-000000000000']::uuid[]) r));

-- Early access by tier
update public.tiers set practice_open_hours = 24 where auto = 'drop_in';
select pg_temp.as_user(:'K');
select pg_temp.chk('Drop In window of 24 hours: Q2 is not open to Kim yet',
  (public.my_price(:'Q2') ->> 'problem') = 'Signups have not opened yet.');
select pg_temp.fails('...so Kim cannot sign up', 'select public.claim_spot(' || quote_literal(:'Q2') || ', ''field'')',
  'not opened');
select pg_temp.as_user(:'H');
select pg_temp.chk('a member (no window on Member) can sign up for Q2 now',
  (select status = 'confirmed' from public.claim_spot(:'Q2', 'goalie')));
select pg_temp.as_user(:'D');
select pg_temp.chk('a coach can invite by email', public.coach_invite(:'Q2', 'KIM@x.com') = 'Kim Kato');
select pg_temp.as_user(:'K');
select pg_temp.chk('an invite lets Kim in before her tier opens',
  (select status = 'pending' from public.claim_spot(:'Q2', 'field'))
  and (public.my_price(:'Q2') ->> 'invited')::boolean);
update public.practices set opens_by_tier = false where id = :'Q1';
select pg_temp.chk('a practice that opens for everyone ignores tier windows',
  (public.my_price(:'Q1') ->> 'problem') is null);
update public.tiers set practice_open_hours = null where auto = 'drop_in';

-- Events
select pg_temp.fails('an event needs a price',
  'insert into public.practices (kind, name, title, starts_at, ends_at) values (''event'', ''Cup'', ''CCSF'', now() +'
    ' interval ''20 days'', now() + interval ''21 days'')', 'Set a price', 'postgres');
\set E1 e1000000-0000-0000-0000-000000000001
\set E2 e2000000-0000-0000-0000-000000000002
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap, eligibility,
  eligible_tiers, opens_by_tier, refund_policy) values
 (:'E1', 'event', 'Mavericks Cup', 'CCSF', now() + interval '20 days', now() + interval '22 days', 4000, 12, 2,
   'tiers', array[:'t_member'::uuid], false, 'none'),
 (:'E2', 'event', 'Coaches clinic', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 3 hours', 0, 8, 0,
   'invite', '{}', false, 'standard');
select pg_temp.chk('an event that opens right away is open now, and can run several days',
  (select opens_at <= now() and ends_at - starts_at = interval '2 days' from public.practices where id = :'E1'));
select pg_temp.as_user(:'I');
select pg_temp.fails('tier-only event refuses other tiers',
  'select public.claim_spot(' || quote_literal(:'E1') || ', ''field'')', 'open to Member only');
select pg_temp.as_user(:'H');
select id as h_e1 from public.claim_spot(:'E1', 'field') \gset
select pg_temp.chk('a member joins the members event and pays its price (membership does not cover events)',
  (select status = 'pending' and amount_cents = 4000 from public.signups where id = :'h_e1'));
select pg_temp.fails('invite-only event refuses the uninvited',
  'select public.claim_spot(' || quote_literal(:'E2') || ', ''field'')', 'invite only');
select pg_temp.as_user(:'D');
select public.coach_invite(:'E2', 'hank@x.com');
select pg_temp.as_user(:'H');
select pg_temp.chk('invited to a free event: confirmed',
  (select status = 'confirmed' and paid_via = 'free' from public.claim_spot(:'E2', 'field')));
select public.confirm_paid(:'h_e1', 'pi_h_e1', 'cs_h_e1', 4000, null);
select public.cancel_signup_db(:'h_e1', :'H') as r \gset
select pg_temp.chk('"no refunds" event: cancelling refunds nothing',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'pct')::int = 0);
select pg_temp.as_user(:'I');
set role authenticated;
select pg_temp.chk('players see their own invites only', (select count(*) = 0 from public.invites));
reset role;

-- Refund windows: 100% until 24 hours before, 50% until 3 hours before, nothing after
\set R1 b1000000-0000-0000-0000-000000000001
\set R2 b2000000-0000-0000-0000-000000000002
\set R3 b3000000-0000-0000-0000-000000000003
insert into public.practices (id, title, starts_at, ends_at, opens_at) values
 (:'R1', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours', now() - interval '1 hour'),
 (:'R2', 'MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', now() - interval '1 hour'),
 (:'R3', 'MLK Pool', now() + interval '2 hours', now() + interval '4 hours', now() - interval '1 hour');
select pg_temp.as_user(:'K');
select id as k1 from public.claim_spot(:'R1', 'field') \gset
select id as k2 from public.claim_spot(:'R2', 'field') \gset
select id as k3 from public.claim_spot(:'R3', 'field') \gset
select public.confirm_paid(:'k1', 'pi_k1', 'cs_k1', 1500, null);
select public.confirm_paid(:'k2', 'pi_k2', 'cs_k2', 1500, null);
select public.confirm_paid(:'k3', 'pi_k3', 'cs_k3', 1500, null);
select public.cancel_signup_db(:'k2', :'K') as r \gset
select pg_temp.chk('cancel 2 days before: full refund, not late',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 1500
    and not (:'r'::jsonb ->> 'late')::boolean);
select public.cancel_signup_db(:'k1', :'K') as r \gset
select pg_temp.chk('cancel 10 hours before: 50% refund ($7.50), counted as a late cancel',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 750 and (:'r'::jsonb ->> 'pct')::int = 50
    and (:'r'::jsonb ->> 'late')::boolean);
select public.cancel_signup_db(:'k3', :'K') as r \gset
select pg_temp.chk('cancel 2 hours before: no refund',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 0);
select pg_temp.chk('cancellations record who cancelled and the refund percent',
  (select array_agg(cancel_reason || ':' || refund_pct order by created_at) = array['self:50', 'self:100',
    'self:0'] from public.signups where user_id = :'K' and practice_id in (:'R1', :'R2', :'R3')));
select pg_temp.as_user(:'H');
select public.membership_used(:'H', now() + interval '10 hours') as h_used \gset
select id as h_r1 from public.claim_spot(:'R1', 'field') \gset
select public.cancel_signup_db(:'h_r1', :'H') as r \gset
select pg_temp.chk('a member cancelling 10 hours before gets the practice back',
  (select public.membership_used(:'H', now() + interval '10 hours')) = :h_used and (:'r'::jsonb ->> 'pct')::int = 100);
-- Counted again: on the last day of a month, this practice and the one 10 hours away can be in different months.
select public.membership_used(:'H', now() + interval '2 hours') as h_used \gset
select id as h_r3 from public.claim_spot(:'R3', 'field') \gset
select public.cancel_signup_db(:'h_r3', :'H');
select pg_temp.chk('a member cancelling 2 hours before uses the practice',
  (select public.membership_used(:'H', now() + interval '2 hours')) = :h_used + 1);
select pg_temp.as_user(:'D');
select public.coach_set_tier(:'J', null, null, '');
select pg_temp.as_user(:'J');
select id as j3 from public.claim_spot(:'R3', 'goalie') \gset
select public.confirm_paid(:'j3', 'pi_j3', 'cs_j3', 1500, null);
select public.cancel_signup_db(:'j3', :'D') as r \gset
select pg_temp.chk('a coach removing a player after the cutoff refunds in full',
  (:'r'::jsonb ->> 'amount')::int = 1500 and (select cancel_reason = 'coach' from public.signups where id = :'j3'));

-- Practices keep their terms; price lock; moving a practice; caps; delete
update public.settings set late_refund_pct = 30;
insert into public.practices (title, starts_at, ends_at, note) values ('MLK Pool', now() + interval '6 days',
  now() + interval '6 days 2 hours', 'pct30');
select pg_temp.chk('changing settings does not change existing practices',
  (select late_refund_pct = 50 from public.practices where id = :'R1')
    and (select late_refund_pct = 30 from public.practices where note = 'pct30'));
update public.settings set late_refund_pct = 50;
select pg_temp.fails('price is locked once someone has signed up',
  'update public.practices set fee_cents = 2000 where id = ' || quote_literal(:'Q1'), 'locked', 'postgres');
update public.practices set fee_cents = 2000 where note = 'pct30';
select pg_temp.chk('price can change before anyone signs up',
  (select fee_cents = 2000 from public.practices where note = 'pct30'));
update public.practices set starts_at = starts_at + interval '1 day' where note = 'pct30';
select pg_temp.chk('moving a practice moves its end, opening time and deadlines',
  (select ends_at - starts_at = interval '2 hours' and starts_at - opens_at = interval '72 hours'
    and starts_at - cancel_by = interval '3 hours'
          and starts_at - full_refund_by = interval '24 hours' from public.practices where note = 'pct30'));
\set W1 c1000000-0000-0000-0000-000000000001
insert into public.practices (id, title, starts_at, ends_at, field_cap, opens_at) values (:'W1', 'MLK Pool',
  now() + interval '4 days', now() + interval '4 days 2 hours', 1, now() - interval '1 hour');
select pg_temp.as_user(:'I');
select public.claim_spot(:'W1', 'field');
select pg_temp.as_user(:'K');
select id as kw from public.claim_spot(:'W1', 'field') \gset
update public.practices set field_cap = 2 where id = :'W1';
select pg_temp.chk('raising a cap moves the next person off the waitlist',
  (select status = 'pending' and promoted_at is not null from public.signups where id = :'kw'));
select pg_temp.fails('a practice with signups cannot be deleted',
  'delete from public.practices where id = ' || quote_literal(:'W1'), 'Cancel it instead', 'postgres');
delete from public.practices where note = 'pct30';
select pg_temp.chk('a practice nobody signed up for can be deleted',
  not exists (select 1 from public.practices where note = 'pct30'));

-- Agreements
select pg_temp.as_user(:'K');
select pg_temp.fails('a player cannot publish agreements',
  'select public.coach_publish_agreement(''privacy'', '''', ''x'', null)', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.fails('an agreement needs text, a link or statements',
  'select public.coach_publish_agreement(''privacy'', ''Privacy'', '''', '''')', 'a link or the statements');
select id as priv1 from public.coach_publish_agreement('privacy', '', '', 'https://example.org/privacy') \gset
select id as waiver1 from public.coach_publish_agreement('usa_water_polo', '', '', null,
  array['I have an active membership.', 'Trials take two days.']) \gset
select pg_temp.as_user(:'K');
select pg_temp.chk('005: a new USA Water Polo agreement must be accepted before signing up',
  (public.my_price(:'Q1') ->> 'problem') like '%USA Water Polo agreement%'
  and (select title = 'USA Water Polo membership' and version = 3
    and cardinality(statements) = 2 from public.agreements where id = :'waiver1'));
select pg_temp.fails('005: accepting it needs every statement ticked',
  'select public.accept_agreement(' || quote_literal(:'waiver1') || ', array[1])', 'Tick each statement');
select public.accept_agreement(:'waiver1', array[1, 2]);
select pg_temp.chk('...accepting it clears the way, with the date recorded; the privacy policy is optional',
  (public.my_price(:'Q1') ->> 'problem') is null
    and (select accepted_at is not null from public.agreement_acceptances where user_id = :'K'
    and agreement_id = :'waiver1')
  and not exists (select 1 from public.agreement_acceptances where user_id = :'K' and agreement_id = :'priv1'));
select public.accept_agreement(:'priv1');
-- everyone else, for the tests below
insert into public.agreement_acceptances (user_id, agreement_id) select id,
  :'waiver1' from public.profiles on conflict do nothing;
select id as coc1 from public.agreements where kind = 'code_of_conduct' and version = 1 \gset
select pg_temp.as_user(:'D');
select id as coc2 from public.coach_publish_agreement('code_of_conduct', 'Team code of conduct',
  'Be kind. Respect the lifeguards.', null) \gset
select pg_temp.as_user(:'K');
select pg_temp.chk('a new version of the code of conduct must be accepted again',
  (public.my_price(:'Q1') ->> 'problem') like '%code of conduct%'
  and (select version = 2 from public.agreements where id = :'coc2'));
select pg_temp.fails('accepting an old version is refused',
  'select public.accept_agreement(' || quote_literal(:'coc1') || ')', 'not the current version');
select public.accept_agreement(:'coc2');
select pg_temp.chk('...after accepting version 2 Kim can sign up again',
  (public.my_price(:'Q1') ->> 'problem') is null);
update public.profiles set code_of_conduct_at = null where id = :'J';
update public.profiles set code_of_conduct_at = now() where id = :'J';
select pg_temp.chk('the profile''s old code-of-conduct box accepts the current version',
  exists (select 1 from public.agreement_acceptances where user_id = :'J' and agreement_id = :'coc2'));
select pg_temp.as_user(:'I');
select public.accept_agreement(:'coc2');
select public.accept_agreement(:'priv1');

-- Payments list, receipt numbers and coach refunds
select pg_temp.chk('payments get receipt numbers from 1001',
  (select min(receipt_no) >= 1001 and count(distinct receipt_no) = count(*) from public.payments));
select pg_temp.chk('payment list: a paid payment with no refund yet shows as paid',
  (select status = 'paid' and refunded_cents = 0 from public.payment_list where stripe_id = 'pi_k1'));
select public.record_refund(:'k1', 're_k1', 750, true);
select public.record_refund(:'k2', 're_k2', 1500, true);
select pg_temp.chk('...after the refunds are recorded: partly refunded and refunded',
  (select status = 'partly_refunded' and refunded_cents = 750 from public.payment_list where stripe_id = 'pi_k1')
  and (select status = 'refunded' from public.payment_list where stripe_id = 'pi_k2')
  and (select status = 'paid' from public.payment_list where stripe_id = 'pi_k3'));
select pg_temp.fails('a player cannot plan a refund',
  'select public.coach_refund_plan((select id from public.payments where stripe_id = ''pi_k3''), ' ||
  quote_literal(:'K') || ', 100)', 'Coaches only', 'postgres');
select pg_temp.fails('a refund cannot exceed what is left',
  'select public.coach_refund_plan((select id from public.payments where stripe_id = ''pi_k1''), ' ||
  quote_literal(:'D') || ', 800)', 'left to refund', 'postgres');
select pg_temp.chk('coach refund plan: refund the other $7.50 of the partly refunded payment',
  (select (r ->> 'payment_intent') = 'pi_k1' and (r ->> 'remaining')::int = 0
   from public.coach_refund_plan((select id from public.payments where stripe_id = 'pi_k1'), :'D', 750) r));
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_k1'), 're_k1b', 750);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_k1'), 're_k1b', 750);
select pg_temp.chk('...recorded once, and the payment is now fully refunded',
  (select count(*) = 1 from public.payments where stripe_id = 're_k1b')
  and (select status = 'refunded' and refunded_cents = 1500 from public.payment_list where stripe_id = 'pi_k1'));
select public.record_membership_invoice(:'K', null, 'in_k1', 6000, null, 'Monthly membership', 'pi_in_k1');
select public.record_refund_for_intent('pi_in_k1', 're_in_k1', 2000);
select pg_temp.chk('a refund of a membership invoice is found by its payment intent',
  (select status = 'partly_refunded' and refunded_cents = 2000 from public.payment_list where stripe_id = 'in_k1')
  and (select (r ->> 'payment_intent') = 'pi_in_k1' from public.coach_refund_plan((select id from public.payments where
    stripe_id = 'in_k1'), :'D', 4000) r));
select pg_temp.as_user(:'K');
set role authenticated;
select pg_temp.chk('players see only their own payments in the list',
  (select count(*) > 0 and bool_and(user_id = :'K') from public.payment_list));
reset role;

-- Members list for coaches
update public.profiles set birthday = date '1990-12-31', usaw_number = 'U123',
  usaw_expires = date '2027-08-31' where id = :'K';
insert into public.practices (id, title, starts_at, ends_at, opens_at) values
 ('d1000000-0000-0000-0000-000000000001', 'MLK Pool', now() - interval '10 days',
   now() - interval '10 days' + interval '2 hours', now() - interval '20 days'),
 ('d2000000-0000-0000-0000-000000000002', 'MLK Pool', now() - interval '12 days',
   now() - interval '12 days' + interval '2 hours', now() - interval '20 days'),
 ('d3000000-0000-0000-0000-000000000003', 'MLK Pool', now() - interval '200 days',
   now() - interval '200 days' + interval '2 hours', now() - interval '210 days');
insert into public.signups (practice_id, user_id, role, status, paid_via, no_show) values
 ('d1000000-0000-0000-0000-000000000001', :'K', 'field', 'confirmed', 'manual', false),
 ('d2000000-0000-0000-0000-000000000002', :'K', 'field', 'confirmed', 'manual', true),
 ('d3000000-0000-0000-0000-000000000003', :'K', 'field', 'confirmed', 'manual', false);
select pg_temp.as_user(:'K');
select pg_temp.fails('players cannot list members', 'select * from public.coach_members(90)', 'Coaches only');
select pg_temp.as_user(:'D');
select pg_temp.chk('members list: last 90 days of practices, cancels, late cancels and no-shows',
  (select practices = 1 and cancels = 3 and late_cancels = 2
    and no_shows = 1 from public.coach_members(90) where id = :'K'));
select pg_temp.chk('...all time includes older practices',
  (select practices = 2 from public.coach_members(null) where id = :'K'));
select pg_temp.chk('...with age as of Dec 31, USA Water Polo number, tier and sign-in method',
  (select age_dec31 = extract(year from now() at time zone 'America/Los_Angeles')::int - 1990 and usaw_number = 'U123'
          and tier_name = 'Drop In' and not tier_set and agreements_ok from public.coach_members(90) where id = :'K')
  and (select sign_in = 'google' and tier_name = 'Comp' and tier_set from public.coach_members(90) where id = :'I'));
select pg_temp.chk('...and flags players who have not accepted the latest agreements',
  (select not agreements_ok from public.coach_members(90) where id = :'A'));

-- Settings remember who changed them
select pg_temp.as_user(:'D');
set role authenticated;
update public.settings set hold_minutes = 35;
reset role;
select pg_temp.chk('settings record who changed them and when',
  (select updated_by = :'D' and updated_at > now() - interval '1 minute' from public.settings));

-- ---- 004: a refund never asks for more than is left ----------------------------
reset role;
\set L 14000000-0000-0000-0000-000000000014
\set R4 b4000000-0000-0000-0000-000000000004
\set R5 b5000000-0000-0000-0000-000000000005
\set R6 b6000000-0000-0000-0000-000000000006
\set R7 b7000000-0000-0000-0000-000000000007
insert into auth.users (id, email, raw_user_meta_data) values (:'L', 'lee@x.com', '{"full_name":"Lee Lam"}');
update public.profiles set code_of_conduct_at = now() where id = :'L';
insert into public.practices (id, title, starts_at, ends_at, opens_at, fee_cents) values
 (:'R4', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', now() - interval '1 hour', 1500),
 (:'R5', 'MLK Pool', now() + interval '10 hours', now() + interval '12 hours', now() - interval '1 hour', 1500),
 (:'R6', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', now() - interval '1 hour', 1500),
 (:'R7', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours', now() - interval '1 hour', 1500);
select pg_temp.as_user(:'L');
select public.accept_agreement(:'priv1');
select public.accept_agreement(:'waiver1', array[2, 1]);
select id as l4 from public.claim_spot(:'R4', 'field') \gset
select id as l5 from public.claim_spot(:'R5', 'field') \gset
select id as l6 from public.claim_spot(:'R6', 'field') \gset
select id as l7 from public.claim_spot(:'R7', 'field') \gset
reset role;
select pg_temp.chk('Lee holds four $15 spots',
  (select count(*) = 4 and min(amount_cents) = 1500 and max(amount_cents) = 1500
  and bool_and(status = 'pending') from public.signups where user_id = :'L'));
select public.confirm_paid(:'l4', 'pi_l4', 'cs_l4', 1500, null);
select public.confirm_paid(:'l5', 'pi_l5', 'cs_l5', 1500, null);
select public.confirm_paid(:'l6', 'pi_l6', 'cs_l6', 1500, null);
select public.confirm_paid(:'l7', 'pi_l7', 'cs_l7', 1500, null);
-- A coach refunds part of each payment from the Payments tab.
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l4'), 're_l4', 500);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l5'), 're_l5', 1000);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l6'), 're_l6', 1500);
select public.record_payment_refund((select id from public.payments where stripe_id = 'pi_l7'), 're_l7', 500);
select pg_temp.chk('a partial coach refund does not mark the signup refunded; a full one does',
  (select bool_and(refunded_at is null) from public.signups where id in (:'l4', :'l5', :'l7'))
  and (select refunded_at is not null and refund_status = 'refunded' from public.signups where id = :'l6'));
select public.record_refund_for_intent('pi_l4', 're_l4', 500);
select pg_temp.chk('the same refund arriving again from the webhook is recorded once',
  (select count(*) = 1 from public.payments where stripe_id = 're_l4')
    and (select refunded_at is null from public.signups where id = :'l4'));
select public.cancel_signup_db(:'l4', :'L') as r \gset
select pg_temp.chk('after a coach refunded $5, cancelling in time refunds the $10 left, not $15',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 1000);
select public.cancel_signup_db(:'l5', :'L') as r \gset
select pg_temp.chk('in the 50% window with $5 left, the refund is $5, not $7.50',
  (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 500 and (:'r'::jsonb ->> 'pct')::int = 50);
select public.cancel_signup_db(:'l6', :'L') as r \gset
select pg_temp.chk('a payment the coach already refunded in full asks Stripe for nothing',
  not (:'r'::jsonb ->> 'refund')::boolean and (:'r'::jsonb ->> 'amount')::int = 0);
select public.cancel_practice_db(:'R7', :'D') as r \gset
select pg_temp.chk('cancelling a practice refunds only what is left of each payment',
  jsonb_array_length(:'r'::jsonb -> 'refunds') = 1 and (:'r'::jsonb -> 'refunds' -> 0 ->> 'amount')::int = 1000);
select pg_temp.chk('the browser cannot call refunded_so_far',
  not has_function_privilege('authenticated', 'public.refunded_so_far(text)', 'execute')
  and not has_function_privilege('anon', 'public.refunded_so_far(text)', 'execute'));

-- The browser cannot reach the internal functions
select pg_temp.as_user(:'K');
select pg_temp.fails('players cannot call pricing_for for someone else',
  'select public.pricing_for(' || quote_literal(:'H') || ', ' || quote_literal(:'Q1') || ')', 'permission denied');
select pg_temp.fails('players cannot call coach_refund_plan',
  'select public.coach_refund_plan(gen_random_uuid(), auth.uid(), 1)', 'permission denied');
select pg_temp.fails('players cannot record refunds',
  'select public.record_payment_refund(gen_random_uuid(), ''re_x'', 1)', 'permission denied');
select pg_temp.fails('players cannot set their own tier',
  'update public.profiles set tier_id = ' || quote_literal(:'t_comp') || ' where id = auth.uid()', 'permission denied');
select pg_temp.fails('players cannot add tiers', 'insert into public.tiers (name) values (''VIP'')',
  'row-level security');
select pg_temp.fails('signed-out visitors cannot sign up',
  'select public.claim_spot(' || quote_literal(:'Q1') || ', ''field'')', 'permission denied', 'anon');
