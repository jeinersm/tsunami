-- Rules that read the clock, checked against whatever moment tests/clock/run_at.sh has moved it to. They hold at any
-- moment, so CI's clock runs pick the moments where the Pacific and UTC dates or months differ. Run after
-- tests/db_test.sql, in the same database. Everything rolls back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.chk(label text, ok boolean) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL  %', label; end if;
  raise notice 'PASS  %', label;
end $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function pg_temp.as_member() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"2027e000-0000-0000-0000-0000000000a1","role":"authenticated"}', true),
         set_config('request.jwt.claim.sub', '2027e000-0000-0000-0000-0000000000a1', true) $$;

insert into auth.users (id, email, raw_user_meta_data)
  values ('2027e000-0000-0000-0000-0000000000a1', 'clock@x.com', '{"full_name":"Cleo Clock"}');
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values ('2027e000-0000-0000-0000-0000000000b1', 'Clock monthly', 6000, 'month', 1, 4);
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
  values ('2027e000-0000-0000-0000-0000000000a1', '2027e000-0000-0000-0000-0000000000b1', 'sub_clock', 'active', '2100-01-01');

-- Practices in the first and last minutes of this Pacific month, and just outside it on each side. Two at the start and
-- one at the end, so counting by the UTC month gives a different number in a month's first or last hours.
with month as (select date_trunc('month', now() at time zone 'America/Los_Angeles') as m),
at(id, local) as (
  select '2027e000-0000-0000-0000-0000000000c1'::uuid, m + interval '1 minute' from month union all
  select '2027e000-0000-0000-0000-0000000000c5'::uuid, m + interval '3 minutes' from month union all
  select '2027e000-0000-0000-0000-0000000000c2'::uuid, m + interval '1 month' - interval '2 minutes' from month union all
  select '2027e000-0000-0000-0000-0000000000c3'::uuid, m - interval '2 minutes' from month union all
  select '2027e000-0000-0000-0000-0000000000c4'::uuid, m + interval '1 month' + interval '1 minute' from month)
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at, cancel_by)
  select id, 'Clock Pool', local at time zone 'America/Los_Angeles', (local + interval '1 hour') at time zone 'America/Los_Angeles',
         10, 2, now() - interval '30 days', (local - interval '3 hours') at time zone 'America/Los_Angeles'
  from at;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select id, '2027e000-0000-0000-0000-0000000000a1', 'field', 'confirmed', 'membership' from public.practices where title = 'Clock Pool';

select pg_temp.as_member();
select pg_temp.chk('clock: this month''s count is the Pacific month''s practices, not the UTC month''s',
  (public.my_membership() ->> 'used')::int = 3);

-- Pauses: today, tomorrow and yesterday are Pacific days.
reset role;
insert into public.membership_pauses (user_id, starts_on, ends_on, note)
  values ('2027e000-0000-0000-0000-0000000000a1', pg_temp.today() + 1, pg_temp.today() + 3, 'clock');
select pg_temp.as_member();
select pg_temp.chk('clock: a pause from tomorrow has not started yet',
  (public.my_membership() -> 'pause' ->> 'now')::boolean is false
  and not public.paused_on('2027e000-0000-0000-0000-0000000000a1', now()));
reset role;
update public.membership_pauses set starts_on = pg_temp.today() - 3, ends_on = pg_temp.today() where note = 'clock';
select pg_temp.as_member();
select pg_temp.chk('clock: a pause ending today is still on',
  (public.my_membership() -> 'pause' ->> 'now')::boolean
  and public.paused_on('2027e000-0000-0000-0000-0000000000a1', now()));
reset role;
update public.membership_pauses set starts_on = pg_temp.today() - 3, ends_on = pg_temp.today() - 1 where note = 'clock';
select pg_temp.as_member();
select pg_temp.chk('clock: a pause that ended yesterday is over',
  public.my_membership() -> 'pause' = 'null'::jsonb
  and not public.paused_on('2027e000-0000-0000-0000-0000000000a1', now()));
rollback;
\echo ALL CLOCK CHECKS PASSED
