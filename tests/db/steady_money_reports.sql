-- ---- Money reports that stay the same (20270102020000) ----
-- First with money already in the database, to see what the migration fills in. It can run only once here, so this
-- takes its rows away again (all but the four accounts) instead of rolling back.
select gen_random_uuid() as st_once, gen_random_uuid() as st_sub, gen_random_uuid() as st_teamup,
  gen_random_uuid() as st_comp, gen_random_uuid() as st_annual, gen_random_uuid() as st_quarter,
  gen_random_uuid() as st_practice, gen_random_uuid() as st_free \gset
select pg_temp.acct(:'st_once', 'Steady', 'Once', date '1990-01-01');
select pg_temp.acct(:'st_sub', 'Steady', 'Sub', date '1990-01-01');
select pg_temp.acct(:'st_teamup', 'Steady', 'Teamup', date '1990-01-01');
select pg_temp.acct(:'st_comp', 'Steady', 'Comp', date '1990-01-01');
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing, duration_days) values
  (:'st_annual', 'Steady annual', 60000, 'year', 1, 'once', 365),
  (:'st_quarter', 'Steady quarterly', 16500, 'month', 3, 'subscription', null);
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing) values
  (:'st_free', 'Steady comp', 0, 'month', 1, 'coach');
insert into public.memberships (user_id, plan_id, status, source, current_period_end, grant_reason) values
  (:'st_once', :'st_annual', 'active', 'once', '2002-06-01 07:00Z', null),
  (:'st_sub', :'st_quarter', 'active', 'stripe', '2002-03-01 20:00Z', null),
  (:'st_teamup', :'st_annual', 'active', 'teamup', '2002-06-01 07:00Z', null),
  (:'st_comp', :'st_free', 'active', 'coach', null, 'scholarship');
insert into public.payments (user_id, kind, description, amount_cents, stripe_id, created_at) values
  (:'st_once', 'membership', 'Steady annual membership, Jun 1, 2001 to May 31, 2002', 60000, 'pi_st_once',
   '2001-05-01 19:00Z'),
  (:'st_sub', 'membership', '1 x Steady quarterly', 16500, 'in_st_old', '2001-09-01 19:00Z'),
  (:'st_sub', 'membership', '1 x Steady quarterly', 16500, 'in_st_new', '2001-12-01 20:00Z');
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'st_practice', 'Steady pool', '2001-02-03 01:00Z', '2001-02-03 02:00Z', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'st_practice', :'st_comp', 'field', 'confirmed', 'comp');
\i supabase/migrations/20270102020000_steady_money_reports.sql
select pg_temp.chk('steady reports: a previous one-time purchase includes the last day printed on its receipt',
  (select covers_from = '2001-06-01' and covers_through = '2002-05-31' from public.payments
   where stripe_id = 'pi_st_once'));
select pg_temp.chk('steady reports: ...a subscription''s newest payment gets its current days, and older ones none',
  (select covers_from = '2001-12-01' and covers_through = '2002-02-28' from public.payments
   where stripe_id = 'in_st_new')
  and (select covers_from is null and covers_through is null from public.payments where stripe_id = 'in_st_old'));
select pg_temp.chk('steady reports: ...a term from TeamUp is saved at our price',
  (select starts_on = '2001-06-01' and ends_on = '2002-06-01' and price_cents = 60000 from public.carried_terms
   where user_id = :'st_teamup'));
select pg_temp.chk('steady reports: ...and a free spot gets its reason',
  (select aid_source = 'complimentary' and aid_reason = 'scholarship'
   from public.signups where practice_id = :'st_practice'));
delete from public.payments where user_id in (:'st_once', :'st_sub');
delete from public.signups where practice_id = :'st_practice';
delete from public.practices where id = :'st_practice';
delete from public.memberships where user_id in (:'st_once', :'st_sub', :'st_teamup', :'st_comp');
delete from public.carried_terms where user_id = :'st_teamup';
delete from public.plans where id in (:'st_annual', :'st_quarter', :'st_free');

begin;
select gen_random_uuid() as st_admin, gen_random_uuid() as st_sub, gen_random_uuid() as st_teamup,
  gen_random_uuid() as st_comp, gen_random_uuid() as st_credit, gen_random_uuid() as st_code_user,
  gen_random_uuid() as st_annual, gen_random_uuid() as st_free, gen_random_uuid() as st_practice,
  gen_random_uuid() as st_credits, gen_random_uuid() as st_code, gen_random_uuid() as st_once,
  gen_random_uuid() as st_code_signup \gset
select pg_temp.acct(:'st_admin', 'Steady', 'Admin', date '1990-01-01');
select pg_temp.acct(:'st_sub', 'Steady', 'Sub', date '1990-01-01');
select pg_temp.acct(:'st_teamup', 'Steady', 'Teamup', date '1990-01-01');
select pg_temp.acct(:'st_comp', 'Steady', 'Comp', date '1990-01-01');
select pg_temp.acct(:'st_credit', 'Steady', 'Credit', date '1990-01-01');
select pg_temp.acct(:'st_code_user', 'Steady', 'Code', date '1990-01-01');
select pg_temp.acct(:'st_once', 'Steady', 'Once', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'st_admin';
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing, duration_days) values
  (:'st_annual', 'Steady annual', 60000, 'year', 1, 'once', 365);
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing) values
  (:'st_free', 'Steady comp', 0, 'month', 1, 'coach');

-- Payments keep the days they covered
select public.record_membership_invoice(:'st_sub', null, 'in_st', 16500, null, 'Quarterly', 'pi_st',
  '2001-12-01 20:00Z', '2002-03-01 20:00Z');
select public.record_membership_invoice(:'st_sub', null, 'in_st', 16500, null, 'Quarterly', 'pi_st',
  '2003-01-01 20:00Z', '2003-04-01 20:00Z');
update public.payments set created_at = '2001-12-01 20:00Z' where stripe_id = 'in_st';
select pg_temp.chk('steady reports: a Stripe invoice saves its days once',
  (select covers_from = '2001-12-01' and covers_through = '2002-02-28' from public.payments
   where stripe_id = 'in_st'));
select public.record_membership_invoice(:'st_sub', null, 'in_st_nodays', 16500, null, 'Quarterly', 'pi_st_nodays');
select pg_temp.chk('steady reports: ...and one without days is still recorded',
  (select covers_from is null and amount_cents = 16500 from public.payments where stripe_id = 'in_st_nodays'));
select public.record_membership_once(:'st_once', null, :'st_annual', 'cs_st', 'pi_st_once', 60000, null);
select pg_temp.chk('steady reports: a one-time purchase saves the days it pays for',
  (select covers_from = (now() at time zone 'America/Los_Angeles')::date
     and covers_through between covers_from + 363 and covers_from + 364
   from public.payments where stripe_id = 'pi_st_once'));

insert into public.memberships (user_id, plan_id, status, source, current_period_end) values
  (:'st_teamup', :'st_annual', 'active', 'teamup', '2002-06-01 07:00Z');
create temp table st_deferred (label text, body jsonb);
grant all on st_deferred to authenticated;
select pg_temp.as_user(:'st_admin');
set local role authenticated;
insert into st_deferred select 'before', jsonb_agg(to_jsonb(d)) from public.admin_deferred_revenue('2001-12-31') d;
reset role;
select pg_temp.chk('steady reports: deferred revenue adds up the days left on each payment and TeamUp term',
  (select body from st_deferred where label = 'before') = '[
    {"plan": "Annual", "memberships": 1, "estimated_memberships": 1, "deferred_cents": 24822},
    {"plan": "Quarterly", "memberships": 1, "estimated_memberships": 0, "deferred_cents": 10817}]'::jsonb);

-- The members move on: the TeamUp one buys here, the plan changes price, and the subscriber gets Complimentary.
update public.memberships set source = 'once', current_period_end = '2003-06-01 07:00Z' where user_id = :'st_teamup';
update public.plans set amount_cents = 99900, interval_count = 2 where id = :'st_annual';
insert into public.memberships (user_id, plan_id, status, source) values (:'st_sub', :'st_free', 'active', 'coach')
  on conflict (user_id) do update set plan_id = excluded.plan_id, source = 'coach', current_period_end = null;
insert into public.payments (user_id, kind, amount_cents, stripe_id, refund_for, created_at) values
  (:'st_sub', 'refund', -16500, 're_st', 'pi_st', '2002-01-10 20:00Z');
select pg_temp.as_user(:'st_admin');
set local role authenticated;
select pg_temp.chk('steady reports: ...and stays the same after memberships, prices and later refunds change',
  (select jsonb_agg(to_jsonb(d)) from public.admin_deferred_revenue('2001-12-31') d)
  = (select body from st_deferred where label = 'before'));
reset role;
update public.payments set created_at = '2001-12-20 20:00Z' where stripe_id = 're_st';
set local role authenticated;
select pg_temp.chk('steady reports: a refund of the invoice''s payment by that day counts',
  (select memberships = 0 and deferred_cents = 0 from public.admin_deferred_revenue('2001-12-31')
   where plan = 'Quarterly'));
reset role;
insert into public.payments (user_id, kind, amount_cents, stripe_id, created_at, covers_from, covers_through) values
  (:'st_sub', 'membership', 16500, 'in_st_early', '2004-12-20 20:00Z', '2005-01-05', '2005-04-04');
set local role authenticated;
select pg_temp.chk('steady reports: a renewal paid before it starts is unearned in full',
  (select memberships = 1 and deferred_cents = 16500 from public.admin_deferred_revenue('2004-12-31')
   where plan = 'Quarterly'));
reset role;

-- TeamUp terms: a corrected import replaces one, a renewal adds one, and an end shortens one
insert into public.memberships (user_id, plan_id, status, source, current_period_end) values
  (:'st_credit', :'st_annual', 'active', 'teamup', '2010-06-01 07:00Z');
update public.memberships set current_period_end = '2010-07-01 07:00Z' where user_id = :'st_credit';
select pg_temp.chk('steady reports: corrected TeamUp dates replace the term',
  (select array_agg(ends_on) = array['2010-07-01'::date] from public.carried_terms where user_id = :'st_credit'));
update public.memberships set current_period_end = '2011-07-01 07:00Z' where user_id = :'st_credit';
select pg_temp.chk('steady reports: a TeamUp renewal is a term of its own',
  (select array_agg(ends_on order by ends_on) = array['2010-07-01', '2011-07-01']::date[]
   from public.carried_terms where user_id = :'st_credit'));
update public.memberships set current_period_end = now() + interval '30 days' where user_id = :'st_credit';
update public.memberships set status = 'canceled' where user_id = :'st_credit';
select pg_temp.chk('steady reports: a TeamUp membership that ends early ends its term',
  (select max(ends_on) = (now() at time zone 'America/Los_Angeles')::date from public.carried_terms
   where user_id = :'st_credit'));

-- Aid keeps its reason
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'st_practice', 'Steady pool', '2001-02-03 01:00Z', '2001-02-03 02:00Z', 1500);
insert into public.memberships (user_id, plan_id, status, source, grant_reason) values
  (:'st_comp', :'st_free', 'active', 'coach', 'scholarship');
insert into public.credits (id, user_id, granted, source, grant_reason) values
  (:'st_credits', :'st_credit', 2, 'coach', 'board_50');
insert into public.discount_codes (id, code, percent_off, for_practices, grant_reason) values
  (:'st_code', 'STEADY', 50, true, 'promo');
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id) values
  (:'st_practice', :'st_comp', 'field', 'confirmed', 'comp', null),
  (:'st_practice', :'st_credit', 'field', 'confirmed', 'credit', :'st_credits');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, discount_code_id) values
  (:'st_code_signup', :'st_practice', :'st_code_user', 'field', 'confirmed', 'stripe', 750, :'st_code');
insert into public.discount_uses (code_id, user_id, ref, amount_off_cents, created_at) values
  (:'st_code', :'st_code_user', 'st_use', 3000, '2001-02-03 01:00Z');
create temp table st_aid (body jsonb);
grant all on st_aid to authenticated;
select pg_temp.as_user(:'st_admin');
set local role authenticated;
insert into st_aid select jsonb_agg(to_jsonb(g)) from public.admin_grants_by_reason('2001-02-01', '2001-02-28') g;
reset role;
select pg_temp.chk('steady reports: aid is listed by reason',
  (select body from st_aid) = '[
    {"reason": "scholarship", "source": "complimentary", "players": 1, "uses": 1, "value_cents": 1500},
    {"reason": "board_50", "source": "credits", "players": 1, "uses": 1, "value_cents": 1500},
    {"reason": "promo", "source": "membership_discounts", "players": 1, "uses": 1, "value_cents": 3000},
    {"reason": "promo", "source": "practice_discounts", "players": 1, "uses": 1, "value_cents": 750}]'::jsonb);
update public.memberships set grant_reason = 'other' where user_id = :'st_comp';
update public.credits set grant_reason = 'other' where id = :'st_credits';
update public.discount_codes set grant_reason = 'other' where id = :'st_code';
update public.signups set checked_in_at = now(), paid_via = paid_via where practice_id = :'st_practice';
set local role authenticated;
select pg_temp.chk('steady reports: ...and stays the same after the reasons change',
  (select jsonb_agg(to_jsonb(g)) from public.admin_grants_by_reason('2001-02-01', '2001-02-28') g)
    = (select body from st_aid));
reset role;
update public.signups set paid_via = 'free', amount_cents = 0 where id = :'st_code_signup';
select pg_temp.chk('steady reports: a spot that stops being aided drops its reason',
  (select aid_source is null and aid_reason is null from public.signups where id = :'st_code_signup'));
select pg_temp.as_user(:'st_sub');
set local role authenticated;
select pg_temp.fails('steady reports: players cannot read TeamUp terms', 'select * from public.carried_terms',
  'permission denied');
reset role;
select pg_temp.as_user(null);
rollback;
