-- ---- Fixes from the ninth bug hunt (20270107095000) ----
-- The two players acting at the same moment are in tests/rush/rush_test.py. This is what stops them.
begin;
\set NH_ONE f9900000-0000-0000-0000-000000000001
\set NH_CREDIT f9900000-0000-0000-0001-000000000001
\set NH_GONE f9900000-0000-0000-0001-000000000002
\set NH_FIRST f9900000-0000-0000-0002-000000000001
\set NH_SECOND f9900000-0000-0000-0002-000000000002
select pg_temp.acct(:'NH_ONE', 'Nia', 'Ninth', date '1990-01-01');
insert into public.practices (id, title, starts_at, ends_at)
  values (:'NH_FIRST', 'Ninth Pool', now() + interval '3 days', now() + interval '3 days 2 hours'),
         (:'NH_SECOND', 'Ninth Pool', now() + interval '4 days', now() + interval '4 days 2 hours');
insert into public.credits (id, user_id, kinds, granted, note)
  values (:'NH_CREDIT', :'NH_ONE', '{practice}', 1, 'Test');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
  values (:'NH_FIRST', :'NH_ONE', 'field', 'confirmed', 'credit', 0, :'NH_CREDIT');
select pg_temp.chk('ninth hunt: a credit from the board pays for a booking', public.credits_left(:'NH_CREDIT') = 0);
select pg_temp.fails('ninth hunt: ...and never for a second one that picked it at the same moment',
  format('insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
          values (%L, %L, ''field'', ''confirmed'', ''credit'', 0, %L)', :'NH_SECOND', :'NH_ONE', :'NH_CREDIT'),
  'just used or taken back', 'postgres');
select pg_temp.fails('ninth hunt: a credit taken back at that moment gives a message, not a database error',
  format('insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
          values (%L, %L, ''field'', ''confirmed'', ''credit'', 0, %L)', :'NH_SECOND', :'NH_ONE', :'NH_GONE'),
  'just used or taken back', 'postgres');
rollback;
