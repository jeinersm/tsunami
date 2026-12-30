-- ---- 031: the bootcamp 4-pack, sold here: $65 for 4 bootcamp sessions, never expires, one per person per bootcamp
\set BP 20310000-0000-0000-0000-0000000000a1
\set BP_T 20310000-0000-0000-0000-0000000000a2
\set BP_C 20310000-0000-0000-0000-0000000000a3
\set BP_H 20310000-0000-0000-0000-0000000000a4
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'BP', 'bea.boot@x.com', '{"full_name":"Bea Boot"}'), (:'BP_T', 'tom.teamup@x.com', '{"full_name":"Tom Teamup"}'),
  (:'BP_C', 'cal.credit@x.com', '{"full_name":"Cal Credit"}'), (:'BP_H', 'hal.hold@x.com', '{"full_name":"Hal Hold"}');
select pg_temp.chk('031: on sale by default at $65 for 4 sessions',
  (select pack_on_sale and pack_price_cents = 6500 and pack_sessions = 4 from public.settings));
update public.settings set pack_bootcamp = 'Spring 2027';
-- The pack is for sale only while a bootcamp is on the schedule (Dec 18): one for these checks.
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
  ('20310000-0000-0000-0000-0000000000c9', 'bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '40 days',
    now() + interval '40 days 2 hours', 2000, 20, 0);
select pg_temp.as_user(:'BP');
select pg_temp.chk('031: a player who never bought one may', (public.my_pack() ->> 'problem') is null
  and (public.my_pack() ->> 'price_cents')::int = 6500);
select pg_temp.fails('...but cannot start a purchase themselves (the checkout function does)',
  format('select public.start_pack_purchase(%L)', :'BP'), 'permission denied');
reset role;
select public.start_pack_purchase(:'BP') as bp1 \gset
select pg_temp.chk('031: starting a purchase holds it while they pay', :'bp1'::jsonb ->> 'status' = 'pending'
  and (:'bp1'::jsonb ->> 'amount_cents')::int = 6500 and (:'bp1'::jsonb ->> 'hold_expires_at')::timestamptz > now());
select pg_temp.chk('...and starting again (a second tap) gives back the same one',
  public.start_pack_purchase(:'BP') ->> 'id' = :'bp1'::jsonb ->> 'id');
select public.complete_pack_purchase((:'bp1'::jsonb ->> 'id')::uuid, 'pi_pack_1', 'cs_pack_1', 6500,
  'https://r/1') as bp_done \gset
select pg_temp.chk('031: paying grants 4 bootcamp credits that never expire, and records the payment',
  :'bp_done'::jsonb ->> 'ok' = 'true'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack' and kinds = '{bootcamp}'
    and granted = 4 and expires_on is null)
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_pack_1' and kind = 'pack' and amount_cents = 6500
    and user_id = :'BP'));
select pg_temp.chk('...once, however often Stripe tells us',
  public.complete_pack_purchase((:'bp1'::jsonb ->> 'id')::uuid, 'pi_pack_1', 'cs_pack_1', 6500,
    'https://r/1') ->> 'ok' = 'true'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack'));
select pg_temp.chk('031: one pack per person per bootcamp',
  public.start_pack_purchase(:'BP') ->> 'problem' =
    'You already have the pack for Spring 2027. It is one per person per bootcamp.');
select pg_temp.chk('...and the pack is named for its bootcamp',
  (select note = 'Bootcamp 4-pack: Spring 2027' from public.credits where user_id = :'BP' and source = 'pack')
  and (select description = 'Bootcamp 4-pack: Spring 2027' from public.payments where stripe_id = 'pi_pack_1'));
select pg_temp.as_user(:'BP');
select pg_temp.chk('...which their Account page shows', public.my_pack() ->> 'bootcamp' = 'Spring 2027'
  and public.my_pack() ->> 'problem' like 'You already have the pack for Spring 2027%');
select pg_temp.as_user(null);
insert into public.credits (user_id, kinds, granted, note, source, teamup_pack) values (:'BP_T', '{bootcamp}', 4,
  'TeamUp Bootcamp 4-Pack', 'teamup', 'Bootcamp 4-Pack');
select pg_temp.chk('031: a pack bought in TeamUp was for an earlier bootcamp, so it does not stop one now',
  public.start_pack_purchase(:'BP_T') ->> 'problem' is null);
update public.pack_purchases set status = 'cancelled' where user_id = :'BP_T';

-- Account credit pays first; a pack it covers needs no Stripe at all.
insert into public.account_credit (user_id, cents, reason, note) values (:'BP_C', 7000, 'added', 'test'), (:'BP_H',
  1500, 'added', 'test');
select public.start_pack_purchase(:'BP_C') as bp_c \gset
select pg_temp.chk('031: account credit that covers the pack buys it at once',
  :'bp_c'::jsonb ->> 'status' = 'paid' and public.account_balance(:'BP_C') = 500
  and (select count(*) = 1 from public.credits where user_id = :'BP_C' and source = 'pack' and granted = 4)
  and not exists (select 1 from public.payments where user_id = :'BP_C'));
select public.start_pack_purchase(:'BP_H') as bp_h \gset
select pg_temp.chk('031: partial credit lowers what the card pays', (:'bp_h'::jsonb ->> 'amount_cents')::int = 5000
  and (:'bp_h'::jsonb ->> 'credit_cents')::int = 1500 and public.account_balance(:'BP_H') = 0);
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where id = (:'bp_h'::jsonb ->>
  'id')::uuid;
select public.expire_holds();
select pg_temp.chk('...and an expired purchase gives the credit back',
  (select status = 'cancelled'
    and credit_cents = 0 from public.pack_purchases where id = (:'bp_h'::jsonb ->> 'id')::uuid)
  and public.account_balance(:'BP_H') = 1500);
select public.complete_pack_purchase((:'bp_h'::jsonb ->> 'id')::uuid, 'pi_pack_h', 'cs_pack_h', 5000,
  null) as bp_h_late \gset
select pg_temp.chk('031: a payment that arrives after the hold expired still buys it, taking the rest from credit'
    ' again',
  :'bp_h_late'::jsonb ->> 'ok' = 'true' and public.account_balance(:'BP_H') = 0
  and (select status = 'paid' and credit_cents = 1500
    and amount_cents = 5000 from public.pack_purchases where id = (:'bp_h'::jsonb ->> 'id')::uuid));
insert into public.pack_purchases (id, user_id, bootcamp, price_cents, amount_cents, status, hold_expires_at)
  values ('20310000-0000-0000-0000-0000000000f1', :'BP', 'Spring 2027', 6500, 6500, 'pending',
    now() + interval '30 minutes');
select pg_temp.chk('031: a second pack for the same bootcamp paid by mistake (an old Checkout tab) is refused, so the'
    ' webhook refunds it',
  public.complete_pack_purchase('20310000-0000-0000-0000-0000000000f1', 'pi_pack_x', 'cs_x', 6500,
    null) ->> 'ok' = 'false'
  and (select count(*) = 1 from public.credits where user_id = :'BP' and source = 'pack'));
update public.settings set pack_on_sale = false;
select pg_temp.chk('031: off sale, nobody can start one',
  public.start_pack_purchase(:'BP_H') ->> 'problem' like '%not on sale%');
update public.settings set pack_on_sale = true;
select receipt_no as bp_receipt from public.payments where stripe_id = 'pi_pack_1' \gset
select pg_temp.as_user(:'D');
select pg_temp.chk('031: money reports file pack payments under Bootcamps',
  (select category = 'Bootcamps' from public.coach_money_lines(current_date - 1,
    current_date + 1) where receipt_no = :'bp_receipt'));
select pg_temp.as_user(null);
update public.settings set pack_bootcamp = 'Fall 2027';
select pg_temp.chk('031: once admins name the next bootcamp, everyone may buy its pack',
  public.pack_problem(:'BP') is null);
update public.settings set pack_bootcamp = 'Spring 2027';

-- With no bootcamp scheduled, nobody sees the pack or can start buying one (James, Dec 18). Only cancelled bootcamps
-- and
-- ones that have already started are left here; the rollback puts the schedule back.
begin;
update public.practices set cancelled = true where kind = 'bootcamp' and not cancelled and starts_at > now();
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
  ('20310000-0000-0000-0000-0000000000ca', 'bootcamp', 'Bootcamp under way', 'MLK Pool', now() - interval '30 minutes',
    now() + interval '90 minutes', 2000, 20, 0);
select pg_temp.as_user(:'BP_H');
select pg_temp.chk('pack: with no bootcamp scheduled (only cancelled or already started ones), the Account page does'
    ' not offer the pack',
  not (public.my_pack() ->> 'on_sale')::boolean and not (public.my_pack() ->> 'bootcamp_scheduled')::boolean
  and public.my_pack() ->> 'problem' = 'The bootcamp pack goes on sale when a bootcamp is scheduled.');
select pg_temp.as_user(null);
select pg_temp.chk('...and the checkout function cannot start a purchase',
  public.start_pack_purchase(:'BP_H') ->> 'problem' = 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
  and not exists (select 1 from public.pack_purchases where user_id = :'BP_H' and status = 'pending'));
rollback;
select pg_temp.as_user(:'BP_H');
select pg_temp.chk('pack: with a bootcamp on the schedule it is on sale again (this player already has it; someone new'
    ' may buy one)',
  (public.my_pack() ->> 'on_sale')::boolean and (public.my_pack() ->> 'bootcamp_scheduled')::boolean
  and public.my_pack() ->> 'problem' like 'You already have the pack%'
  and public.pack_problem('20310000-0000-0000-0000-0000000000ff') is null);
select pg_temp.as_user(null);

-- Refunds are pro-rata (James, Dec 15): the unused sessions' share of what they paid, and those sessions come off.
\set BPP 20310000-0000-0000-0000-0000000000b1
insert into public.practices (id, kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap) values
 (:'BPP', 'bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours',
   3000, 10, 0);
select id as bp_credit from public.credits where user_id = :'BP' and source = 'pack' \gset
select id as bp_pay from public.payments where stripe_id = 'pi_pack_1' \gset
select id as bp_pack from public.pack_purchases where user_id = :'BP' and status = 'paid' \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id) values (:'BPP', :'BP', 'field',
  'confirmed', 'credit', :'bp_credit');
select pg_temp.as_user(:'BP');
select pg_temp.fails('031: only admins see what refunding a pack would give back',
  format('select public.coach_pack_refund_quote(%L, null)', :'bp_credit'), 'Admins only');
select pg_temp.as_user(:'D');
select public.coach_pack_refund_quote(:'bp_credit', null) as bpq \gset
select pg_temp.chk('031: with 1 of 4 sessions booked, refunding gives back 3/4 of the $65 card payment: $48.75',
  :'bpq'::jsonb ->> 'problem' is null and :'bpq'::jsonb ->> 'purchase_id' = :'bp_pack'
  and (:'bpq'::jsonb ->> 'unused')::int = 3 and (:'bpq'::jsonb ->> 'sessions')::int = 4
  and (:'bpq'::jsonb ->> 'card_cents')::int = 4875 and (:'bpq'::jsonb ->> 'credit_cents')::int = 0);
select pg_temp.chk('...and the Payments screen finds the same pack from its payment',
  public.coach_pack_refund_quote(null, :'bp_pay') ->> 'purchase_id' = :'bp_pack');
select pg_temp.fails('031: a pack payment is not refunded by amount (its sessions would stay on their account)',
  format('select public.coach_refund_as_credit(%L, 100, null)', :'bp_pay'), 'Refund a bootcamp pack');
select pg_temp.as_user(null);
select pg_temp.fails('...not to the card either', format('select public.coach_refund_plan(%L, %L, 100)', :'bp_pay',
  :'D'),
  'Refund a bootcamp pack', 'postgres');
select pg_temp.fails('031: the card refund of a pack runs in refund-payment, not the browser',
  format('select public.pack_refund_plan(%L, %L)', :'bp_pack', :'D'), 'permission denied');
select pg_temp.fails('...for admins only', format('select public.pack_refund_plan(%L, %L)', :'bp_pack', :'BP'),
  'Admins only', 'postgres');
select public.pack_refund_plan(:'bp_pack', :'D') as bpr \gset
select pg_temp.chk('031: the refund plan says what goes back to the card, and from which payment',
  (:'bpr'::jsonb ->> 'card_cents')::int = 4875 and :'bpr'::jsonb ->> 'payment_intent' = 'pi_pack_1'
  and :'bpr'::jsonb ->> 'idempotency_key' like 'pack-refund-' || :'bp_pack' || '-%');
-- Stripe refunded the card, but refund-payment failed before recording it; Stripe's own notice records the refund.
select public.record_refund_for_intent('pi_pack_1', 're_pack_1', 4875);
select pg_temp.chk('031: a retry within the hour sends Stripe the same refund again (same amount and key), not a'
    ' smaller one',
  (select (r ->> 'card_cents')::int = 4875 and r ->> 'idempotency_key' = :'bpr'::jsonb ->> 'idempotency_key'
   from public.pack_refund_plan(:'bp_pack', :'D') r));
select public.record_pack_refund(:'bp_pack', :'D', 're_pack_1', 4875) as bprr \gset
select pg_temp.chk('031: after the card refund the 3 unused sessions come off, and the booked one stays',
  (select granted = 1 and public.credits_left(id) = 0
    and note = 'Bootcamp 4-pack: Spring 2027 (3 refunded)' from public.credits where id = :'bp_credit')
  and exists (select 1 from public.signups where practice_id = :'BPP' and user_id = :'BP' and status = 'confirmed')
  and (select count(*) = 1 from public.payments where stripe_id = 're_pack_1' and amount_cents = -4875
    and refund_for = 'pi_pack_1')
  and (select status = 'refunded' and refund_cents = 4875 and refund_credit_cents = 0 and refunded_sessions = 3
       from public.pack_purchases where id = :'bp_pack'));
select pg_temp.chk('...once, however often refund-payment retries',
  public.record_pack_refund(:'bp_pack', :'D', 're_pack_1', 4875) ->> 'already' = 'true'
  and (select granted = 1 from public.credits where id = :'bp_credit')
  and (select count(*) = 1 from public.payments where refund_for = 'pi_pack_1'));
select pg_temp.chk('...and the activity log says what happened',
  (select count(*) = 1 from public.activity_log where action = 'pack_refund' and subject_user = :'BP'
     and summary = 'Refunded $48.75 to the card for 3 unused sessions of Bea Boot''s Bootcamp 4-pack: Spring 2027'));
select pg_temp.chk('031: a refunded pack has nothing more to refund',
  public.pack_refund_quote(:'bp_pack') ->> 'problem' = 'This pack was already refunded.');
select pg_temp.chk('...and no longer counts, so they may buy that bootcamp''s pack again',
  public.pack_problem(:'BP') is null);

-- Hal paid $50 by card and $15 from account credit, and hasn't used it: as account credit, all $65 goes back.
select id as bph_pack from public.pack_purchases where user_id = :'BP_H' and status = 'paid' \gset
select pg_temp.chk('031: refunded to the card, Hal would get $50 back on the card and $15 as account credit',
  (select (q ->> 'card_cents')::int = 5000 and (q ->> 'credit_cents')::int = 1500 and (q ->> 'unused')::int = 4
   from public.pack_refund_quote(:'bph_pack') q));
select pg_temp.as_user(:'D');
select public.coach_refund_pack_as_credit(:'bph_pack') as bphr \gset
select pg_temp.as_user(null);
select pg_temp.chk('031: refunding an unused pack as account credit gives back the card part and the credit part, and'
    ' all 4 sessions',
  public.account_balance(:'BP_H') = 6500 and (:'bphr'::jsonb ->> 'credit_cents')::int = 6500
    and (:'bphr'::jsonb ->> 'sessions')::int = 4
  and not exists (select 1 from public.credits where user_id = :'BP_H' and source = 'pack')
  and (select status from public.payment_list where stripe_id = 'pi_pack_h') = 'refunded'
  and (select status = 'refunded' from public.pack_purchases where id = :'bph_pack'));

-- Cal's pack has every session used or booked.
update public.credits set granted = 1 where user_id = :'BP_C' and source = 'pack';
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
  select :'BPP', :'BP_C', 'field', 'confirmed', 'credit',
    id from public.credits where user_id = :'BP_C' and source = 'pack';
select pg_temp.chk('031: a pack with every session used or booked has nothing to refund',
  public.pack_refund_quote((select id from public.pack_purchases where user_id = :'BP_C'
    and status = 'paid')) ->> 'problem'
    = 'Every session of this pack is used or booked, so there is nothing to refund.');

-- ---- 032: more reports for admins: renewals coming up, birthdays, account credit balances ------------------------
\set RP_A 20320000-0000-0000-0000-0000000000a1
\set RP_B 20320000-0000-0000-0000-0000000000a2
\set RP_C 20320000-0000-0000-0000-0000000000a3
\set RP_D 20320000-0000-0000-0000-0000000000a4
\set RP_E 20320000-0000-0000-0000-0000000000a5
reset role;
select (now() at time zone 'America/Los_Angeles')::date as rp_today \gset
insert into auth.users (id, email, raw_user_meta_data) values
  (:'RP_A', 'rae.renew@x.com', '{"full_name":"Rae Renew"}'), (:'RP_B', 'ben.code@x.com', '{"full_name":"Ben Code"}'),
  (:'RP_C', 'cat.cancel@x.com', '{"full_name":"Cat Cancel"}'), (:'RP_D', 'dot.later@x.com',
    '{"full_name":"Dot Later"}'),
  (:'RP_E', 'eve.annual@x.com', '{"full_name":"Eve Annual"}');
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
  cancel_at_period_end, source) values
  (:'RP_A', '11111111-1111-1111-1111-111111111111', 'sub_rp_a', 'active', now() + interval '10 days', false, 'stripe'),
  (:'RP_B', '11111111-1111-1111-1111-111111111111', 'sub_rp_b', 'active', now() + interval '5 days', false, 'stripe'),
  (:'RP_C', '11111111-1111-1111-1111-111111111111', 'sub_rp_c', 'active', now() + interval '3 days', true, 'stripe'),
  (:'RP_D', '11111111-1111-1111-1111-111111111111', 'sub_rp_d', 'active', now() + interval '40 days', false, 'stripe');
insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
  values (:'RP_E', :'AN', 'active', now() + interval '20 days', true, 'once');
insert into public.discount_codes (id, code, percent_off, plan_ids)
  values ('20320000-0000-0000-0000-0000000000c1', 'RPTEN', 10, array['11111111-1111-1111-1111-111111111111']::uuid[]);
-- The code on the subscription now (what Stripe charges against), not the record of its first use.
update public.memberships set discount_code_id = '20320000-0000-0000-0000-0000000000c1' where user_id = :'RP_B';
update public.profiles set birthday = case id
    when :'RP_A' then make_date(1990, extract(month from :'rp_today'::date + 5)::int,
      extract(day from :'rp_today'::date + 5)::int)
    when :'RP_B' then make_date(1985, extract(month from :'rp_today'::date + 1)::int,
      extract(day from :'rp_today'::date + 1)::int)
    when :'RP_C' then make_date(1992, extract(month from :'rp_today'::date + 20)::int,
      extract(day from :'rp_today'::date + 20)::int)
    when :'RP_D' then make_date(1980, extract(month from :'rp_today'::date)::int,
      extract(day from :'rp_today'::date)::int) end
  where id in (:'RP_A', :'RP_B', :'RP_C', :'RP_D');
insert into public.account_credit (user_id, cents, reason, note) values (:'RP_A', 1234, 'added', 'test'), (:'RP_B',
  500, 'added', 'test'),
  (:'RP_B', -500, 'used', 'test');

select pg_temp.as_user(:'L_CO');
select pg_temp.fails('032: coaches cannot see renewals', 'select * from public.coach_renewals(30)', 'Admins only');
select pg_temp.fails('...or birthdays', 'select * from public.coach_birthdays(14)', 'Admins only');
select pg_temp.fails('...or credit balances', 'select * from public.coach_credit_balances()', 'Admins only');
select pg_temp.as_user(:'D');
select pg_temp.chk('032: renewals in the next 30 days, soonest first, with what each will charge (a code taken off)',
  (select array_agg(user_id order by renews_on, name) from public.coach_renewals(30) where user_id in (:'RP_A',
    :'RP_B', :'RP_C', :'RP_D', :'RP_E'))
    = array[:'RP_C', :'RP_B', :'RP_A', :'RP_E']::uuid[]
  and (select amount_cents from public.coach_renewals(30) where user_id = :'RP_A') = (select amount_cents from
    public.plans where id = '11111111-1111-1111-1111-111111111111')
  and (select amount_cents from public.coach_renewals(30) where user_id = :'RP_B') = (select amount_cents * 9 / 10 from
    public.plans where id = '11111111-1111-1111-1111-111111111111'));
select pg_temp.chk('...and says which end instead (cancelling, or paid once) with nothing to charge',
  (select bool_and(ends and amount_cents is null) from public.coach_renewals(30) where user_id in (:'RP_C', :'RP_E'))
  and (select not ends from public.coach_renewals(30) where user_id = :'RP_A'));
select pg_temp.chk('032: birthdays in the next 14 days (today first), as month and day with no year',
  (select array_agg(user_id order by days, name) from public.coach_birthdays(14) where user_id in (:'RP_A', :'RP_B',
    :'RP_C', :'RP_D'))
    = array[:'RP_D', :'RP_B', :'RP_A']::uuid[]
  and (select days = 5 and month_day = to_char(:'rp_today'::date + 5,
    'FMMon FMDD') from public.coach_birthdays(14) where user_id = :'RP_A')
  and (select month_day !~ '19[0-9][0-9]' from public.coach_birthdays(14) where user_id = :'RP_A'));
select pg_temp.chk('032: credit balances list who has some, largest first, and leave out a spent balance',
  (select balance_cents from public.coach_credit_balances() where user_id = :'RP_A') = 1234
  and not exists (select 1 from public.coach_credit_balances() where user_id = :'RP_B')
  and (select bool_and(balance_cents > 0) from public.coach_credit_balances()));
select pg_temp.as_user(null);
