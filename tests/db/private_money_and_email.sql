-- ---- Who can read memberships, account credit and emails ----
-- A player reads their own membership and credit and nobody else's. Admins read everyone's, and the
-- emails waiting to go out. A coach who isn't an admin reads only their own, like a player.
begin;
\set PM_COACH '5e110000-0000-0000-0000-000000000001'
\set PM_ADMIN '5e110000-0000-0000-0000-000000000004'
\set PM_A '5e110000-0000-0000-0000-000000000002'
\set PM_B '5e110000-0000-0000-0000-000000000003'
select pg_temp.acct(:'PM_COACH', 'Cam', 'Coach', date '1990-01-01');
select pg_temp.acct(:'PM_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'PM_A', 'Ana', 'Own', date '1990-01-01');
select pg_temp.acct(:'PM_B', 'Ben', 'Other', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PM_COACH';
update public.profiles set role = 'admin' where id = :'PM_ADMIN';
insert into public.memberships (user_id, plan_id, status, current_period_end, source)
  select u::uuid, (select id from public.plans order by id limit 1), 'active',
    now() + interval '20 days', 'coach'
  from unnest(array[:'PM_A', :'PM_B']) u;
insert into public.credits (user_id, source, granted) select u::uuid, 'pack', 1 from unnest(array[:'PM_A', :'PM_B']) u;
delete from public.email_outbox;
insert into public.email_outbox (user_id, to_email, kind, subject, body) values
  (:'PM_A', 'ana@example.com', 'receipt', 'For Ana', 'Hello');
create function pg_temp.pm(t text) returns text language sql as $$
  select case t
    when 'memberships' then (select string_agg(right(user_id::text, 1), ',' order by user_id) from public.memberships
      where user_id::text like '5e110000%')
    when 'credits' then (select string_agg(right(user_id::text, 1), ',' order by user_id) from public.credits
      where user_id::text like '5e110000%') end $$;
grant execute on function pg_temp.pm(text) to authenticated;
set role authenticated;
select pg_temp.as_user(:'PM_A');
select pg_temp.chk('private money: a player reads only their own membership', pg_temp.pm('memberships') = '2');
select pg_temp.chk('private money: a player reads only their own credit', pg_temp.pm('credits') = '2');
select pg_temp.chk('private email: a player cannot read the emails waiting to go out, their own included',
  not exists (select 1 from public.email_outbox));
select pg_temp.as_user(:'PM_COACH');
select pg_temp.chk('private money: a coach who is not an admin reads nobody else''s membership, credit or emails',
  pg_temp.pm('memberships') is null and pg_temp.pm('credits') is null
  and not exists (select 1 from public.email_outbox));
select pg_temp.as_user(:'PM_ADMIN');
select pg_temp.chk('private money: an admin reads everyone''s membership and credit',
  pg_temp.pm('memberships') = '2,3' and pg_temp.pm('credits') = '2,3');
select pg_temp.chk('private email: an admin reads them', exists (select 1 from public.email_outbox));
select pg_temp.as_user(:'PM_ADMIN', 'aal1');
select pg_temp.chk('private money: an admin who has not entered their code reads none of it',
  pg_temp.pm('memberships') is null and pg_temp.pm('credits') is null
  and not exists (select 1 from public.email_outbox));
reset role;
rollback;
