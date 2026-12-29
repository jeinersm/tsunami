-- ---- Late payment notices (20261229170000) ----
\i supabase/migrations/20261229170000_late_payment_notices.sql
\i supabase/migrations/20261229180000_audit_concurrency_accounting_and_roles.sql
\i supabase/migrations/20261229190000_audit_pass3_to_6_fixes.sql
begin;
\set LN_P 'f4000000-0000-0000-0000-000000000001'
\set LN_S 'f4000000-0000-0000-0000-000000000002'
\set LN_PR 'f4000000-0000-0000-0000-000000000003'
insert into auth.users (id, email, raw_user_meta_data) values (:'LN_P', 'nia@x.com', '{"full_name":"Nia Notice"}');
insert into public.practices (id, title, starts_at, ends_at) values (:'LN_PR', 'Notice Pool',
  now() + interval '20 days', now() + interval '20 days 2 hours');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent)
  values (:'LN_S', :'LN_PR', :'LN_P', 'field', 'confirmed', 'stripe', 1500, 'pi_notice');
insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id) values
  (:'LN_P', :'LN_S', 'drop_in', 'Practice at Notice Pool', 1500, 'pi_notice') returning id as ln_pay \gset
update public.signups set status = 'cancelled', cancelled_at = now() - interval '1 hour', refund_pct = 100
  where id = :'LN_S';
select public.record_cancellation_refund_pending(:'LN_S', 'pi_notice', 're_notice');
select public.record_refund_failed('re_notice', 'pi_notice', 1500, 'merchant_request', '{}');
select pg_temp.chk('late notices: a refund that fails before it settles posts no money and is not sent again',
  public.refunded_so_far('pi_notice') = 0 and not exists (select 1 from public.refunds_due(:'LN_S')));
select pg_temp.chk('...so it is on the problems list, with the amount',
  pg_temp.late_problem('re_notice') ->> 'message' like 'Nia Notice did not get a $15 refund%');
select public.record_payment_refund(:'ln_pay', 're_notice2', 500);
select pg_temp.chk('...for what is still missing',
  pg_temp.late_problem('re_notice') ->> 'message' like '%a $10 refund%');
select public.record_payment_refund(:'ln_pay', 're_notice3', 1000);
select pg_temp.chk('...until it is all given back', pg_temp.late_problem('re_notice') is null);

select public.record_membership_invoice(:'LN_P', null, 'in_notice', 6000, null, 'Monthly', 'pi_in_notice');
select public.record_payment_failed(:'LN_P', null, 'in_notice', 'sub_notice', null, 6000, 1,
  now() + interval '3 days', 'Your card was declined.');
select pg_temp.chk('late notices: a failed payment''s notice arriving after it was paid is history, with no email',
  (select status = 'paid' and resolved_at is not null and next_attempt_at is null and emailed_at is null
   from public.payment_failures where stripe_invoice_id = 'in_notice')
  and not exists (select 1 from public.email_outbox where user_id = :'LN_P'));
rollback;

\i supabase/migrations/20261229200000_us_english_copy_sweep.sql
