-- ---- Account credit on spots staff settle, and spots that are still owed for (20270104040000) ----
\i supabase/migrations/20270104040000_credit_and_owed_spots.sql
begin;
\set CO_ADMIN 'c0000000-0000-0000-0000-000000000001'
\set CO_NOW 'c0000000-0000-0000-0000-000000000011'
\set CO_LATER 'c0000000-0000-0000-0000-000000000012'
create function pg_temp.co(n int) returns uuid language sql immutable as $$
  select ('c0000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
select pg_temp.acct(:'CO_ADMIN', 'Ada', 'Admin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CO_ADMIN';
select pg_temp.acct(pg_temp.co(n), 'Cody', 'Credit' || n, date '1990-01-01') from generate_series(1, 7) n;
update public.profiles set usaw_number = '55500' || right(id::text, 2) where id in (
  select pg_temp.co(n) from generate_series(1, 7) n);
insert into public.agreement_acceptances (user_id, agreement_id)
  select pg_temp.co(n), a.id from generate_series(1, 7) n, public.current_agreements a on conflict do nothing;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
  (:'CO_NOW', 'Owed Pool', now() + interval '10 minutes', now() + interval '2 hours', 20, 2, 1500),
  (:'CO_LATER', 'Later Pool', now() + interval '4 days', now() + interval '98 hours', 20, 2, 1500);
insert into public.account_credit (user_id, cents, reason, note)
  select pg_temp.co(n), 500, 'added', 'test' from generate_series(1, 6) n;
create function pg_temp.spot(n int) returns text language sql as $$
  select concat_ws(' ', status, coalesce(paid_via, 'unpaid'), amount_cents, credit_cents,
    public.account_balance(user_id))
  from public.signups where user_id = pg_temp.co(n) $$;

-- Six players hold a $15 spot with their $5 of account credit already put toward it.
select pg_temp.as_user(pg_temp.co(n)::text), (public.claim_spot(case when n in (5, 6) then :'CO_LATER'
  else :'CO_NOW' end::uuid, 'field')).status from generate_series(1, 6) n;
select pg_temp.chk('owed spots: a held spot uses their $5 of credit', (select bool_and(
  pg_temp.spot(n) = 'pending unpaid 1000 500 0') from generate_series(1, 6) n));

select pg_temp.as_user(:'CO_ADMIN');
select public.coach_add_player(:'CO_NOW', pg_temp.co(1), 'field', 'owe');
select pg_temp.chk('owed spots: added as owing, they owe the $10 left after their credit',
  pg_temp.spot(1) = 'confirmed unpaid 1000 500 0');
select pg_temp.chk('owed spots: ...and the email asks for $10', exists (select 1 from public.email_outbox
  where user_id = pg_temp.co(1) and kind = 'owed' and subject like 'You owe $10.00%'));
select public.coach_add_player(:'CO_NOW', pg_temp.co(2), 'field', 'waive');
select pg_temp.chk('owed spots: added at no charge, their credit goes back',
  pg_temp.spot(2) = 'confirmed free 0 0 500');
select public.coach_add_player(:'CO_NOW', pg_temp.co(3), 'field', 'manual');
select pg_temp.chk('owed spots: added as paid another way, that covers what their credit did not',
  pg_temp.spot(3) = 'confirmed manual 1000 500 0');
-- Prices lock once people sign up, so a price that dropped since (a discount, say) is set up directly.
alter table public.practices disable trigger user;
update public.practices set fee_cents = 300 where id = :'CO_NOW';
alter table public.practices enable trigger user;
select public.coach_add_player(:'CO_NOW', pg_temp.co(4), 'field', 'owe');
select pg_temp.chk('owed spots: credit that covers a lower price pays for the spot, and the rest goes back',
  pg_temp.spot(4) = 'confirmed credit_account 0 300 200');

-- A player can't cancel what they owe for. A coach can take them off, and their credit comes back.
select pg_temp.chk('owed spots: the cancel question says what they owe',
  public.cancellation_quote_for((select id from public.signups where user_id = pg_temp.co(1)), pg_temp.co(1))
    ->> 'text' = 'You owe $10 for this spot, so you can''t cancel it.');
select pg_temp.fails('owed spots: a player cannot cancel a spot they owe for',
  format('select public.cancel_signup_db(%L, %L)', (select id from public.signups where user_id = pg_temp.co(1)),
    pg_temp.co(1)), 'You owe $10 for this spot', 'postgres');
select pg_temp.chk('owed spots: ...so they still owe it', public.owed_problem(pg_temp.co(1)) is not null);
select public.cancel_signup_db((select id from public.signups where user_id = pg_temp.co(1)), :'CO_ADMIN');
select pg_temp.chk('owed spots: taken off by an admin, they owe nothing and get their credit back',
  public.owed_problem(pg_temp.co(1)) is null and public.account_balance(pg_temp.co(1)) = 500);

-- Taking away the charge later gives the credit back too.
insert into public.signups (practice_id, user_id, role, status, amount_cents, credit_cents, owed_since) values
  (:'CO_NOW', pg_temp.co(7), 'field', 'confirmed', 1000, 500, now());
select public.coach_waive_owed((select id from public.signups where user_id = pg_temp.co(7)));
select pg_temp.chk('owed spots: a charge taken away gives the credit back',
  pg_temp.spot(7) = 'confirmed free 0 0 500');

-- Marked paid, then canceled: by the player before the refund cutoff, and by the club canceling the practice.
select public.coach_mark_paid(id) from public.signups where user_id in (pg_temp.co(5), pg_temp.co(6));
select pg_temp.chk('owed spots: the cancel question says the credit comes back',
  public.cancellation_quote_for((select id from public.signups where user_id = pg_temp.co(5)), pg_temp.co(5))
    ->> 'text' = '$5.00 is returned to your account balance.');
select public.cancel_signup_db((select id from public.signups where user_id = pg_temp.co(5)), pg_temp.co(5));
select pg_temp.chk('owed spots: marked paid then canceled, the credit is back',
  public.account_balance(pg_temp.co(5)) = 500);
select public.cancel_practice_db(:'CO_LATER', :'CO_ADMIN');
select pg_temp.chk('owed spots: ...and when the practice is canceled too',
  public.account_balance(pg_temp.co(6)) = 500);
select pg_temp.as_user(null);
rollback;
