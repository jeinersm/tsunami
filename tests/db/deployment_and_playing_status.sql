
-- Browser roles should not have maintenance rights from earlier GRANT ALL statements.
do $$
begin
  if current_setting('server_version_num')::integer >= 170000 and exists (
    select 1 from unnest(array['public.profiles', 'public.signups', 'public.credits']) as t(name)
    cross join unnest(array['anon', 'authenticated']) as role(name)
    where has_table_privilege(role.name, t.name, 'MAINTAIN')
  ) then
    raise exception 'Browser roles cannot maintain payment and signup tables';
  end if;
end;
$$;

-- Dedicated cron secrets and a database-first rollout.
begin;
delete from net.sent;
select public.request_money_check();
select pg_temp.chk('cron tokens: money-check sends both headers while the old worker is still deployed',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'cron-token'
    and headers ->> 'x-money-check-token' = 'cron-token') from net.sent));
delete from public.email_outbox;
select public.queue_email(:'A1', 'owed', 'Cron token fixture', 'Test.');
delete from net.sent;
select public.request_email_send();
select pg_temp.chk('cron tokens: email falls back to the shared token',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'cron-token') from net.sent));
insert into vault.decrypted_secrets (name, decrypted_secret) values ('send_email_token', 'fixture-email-only');
delete from net.sent;
select public.request_email_send();
select pg_temp.chk('cron tokens: email prefers the dedicated token',
  (select count(*) = 1 and bool_and(headers ->> 'x-cron-token' = 'fixture-email-only') from net.sent));
rollback;
-- Playing status is a private account preference, independent of registration and membership.
begin;
\set BREAK_PLAYER 3ba80000-0000-0000-0000-000000000001
\set OTHER_PLAYER 3ba80000-0000-0000-0000-000000000002
select pg_temp.acct(:'BREAK_PLAYER', 'Break', 'Player', date '1990-02-01');
select pg_temp.acct(:'OTHER_PLAYER', 'Other', 'Player', date '1991-02-01');
select pg_temp.as_user(:'BREAK_PLAYER');
select pg_temp.chk('new playing status defaults to active', public.my_data() #>> '{profile,member_status}' = 'active');
select public.set_my_member_status('break');
select pg_temp.chk('the player can take a break and export that choice',
  public.my_data() #>> '{profile,member_status}' = 'break');
select pg_temp.fails('unsupported playing statuses are rejected', $$select public.set_my_member_status('away')$$,
  'valid playing status');
select pg_temp.fails('direct playing status writes are denied',
  $$update public.profiles set member_status = 'active'$$, 'permission denied');
select pg_temp.as_user(:'OTHER_PLAYER');
select pg_temp.chk('another account keeps its own playing status',
  public.my_data() #>> '{profile,member_status}' = 'active');
select pg_temp.fails('visitors cannot change status', $$select public.set_my_member_status('social_only')$$,
  'permission denied', 'anon');
select pg_temp.as_user(:'BREAK_PLAYER');
select public.set_my_member_status('active');
select pg_temp.chk('players can return to active play', public.my_data() #>> '{profile,member_status}' = 'active');
select public.set_my_member_status('social_only');
select pg_temp.chk('players can choose social-only', public.my_data() #>> '{profile,member_status}' = 'social_only');
select public.close_account(:'BREAK_PLAYER');
select pg_temp.chk('closing the account resets the preference',
  public.my_data() #>> '{profile,member_status}' = 'active');
select pg_temp.fails('a closed account cannot set its playing status', $$select public.set_my_member_status('break')$$,
  'Account unavailable');
rollback;
