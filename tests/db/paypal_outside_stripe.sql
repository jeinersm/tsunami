-- ---- Outside payments can be recorded as PayPal (20270105120000) ----
\i supabase/migrations/20270105120000_paypal_outside_stripe.sql
begin;
\set PP_ADMIN 'f7300000-0000-0000-0000-000000000001'
\set PP_COACH 'f7300000-0000-0000-0000-000000000002'
select pg_temp.acct(:'PP_ADMIN', 'Penny', 'Admin', date '1990-01-01');
select pg_temp.acct(:'PP_COACH', 'Cody', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'PP_ADMIN';
update public.profiles set role = 'coach' where id = :'PP_COACH';
select pg_temp.as_user(:'PP_ADMIN');
select public.coach_set_features('{"off_stripe_ledger": true}');
select public.coach_add_off_stripe((now() at time zone 'America/Los_Angeles')::date, 'paypal', 'swag', 2500) as pp \gset
select pg_temp.chk('outside money: a PayPal entry shows in its period and is logged',
  (select source = 'paypal' and amount_cents = 2500 from public.coach_off_stripe(current_date - 2, current_date + 2)
   where id = :'pp')
  and exists (select 1 from public.activity_log where action = 'off_stripe'
              and summary = 'Recorded $25 outside Stripe (paypal, swag)'));
select pg_temp.fails('outside money: other ways to pay are still refused', 'select public.coach_add_off_stripe(
  current_date - 1, ''zelle'', ''swag'', 2500)', 'Pick how it was paid');
select pg_temp.as_user(:'PP_COACH');
select pg_temp.fails('outside money: coaches still cannot add an entry', 'select public.coach_add_off_stripe(
  current_date - 1, ''paypal'', ''swag'', 2500)', 'Admins only');
select pg_temp.as_user(null);
rollback;
