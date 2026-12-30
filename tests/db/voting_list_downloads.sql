-- Downloads of saved voting lists are in the activity log (20270106110000).
\i supabase/migrations/20270106110000_log_voting_list_downloads.sql
begin;
\set VD_ADMIN c1d00000-0000-0000-0000-000000000001
\set VD_COACH c1d00000-0000-0000-0000-000000000002
select pg_temp.acct(:'VD_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'VD_COACH', 'Cody', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'VD_ADMIN';
update public.profiles set role = 'coach' where id = :'VD_COACH';
insert into public.voting_lists (meeting, held_on, voters, quorum, quorum_pct, rules)
  values ('Annual meeting', '2027-11-14', 2, 1, 40, '{"notice_days": 20}') returning id as vd_list \gset
set role authenticated;
select pg_temp.as_user(:'VD_COACH');
select pg_temp.fails('voting list downloads: admins only',
  format('select public.coach_log_voting_list_download(%L)', :'vd_list'), 'Admins only');
select pg_temp.as_user(:'VD_ADMIN');
select public.coach_log_voting_list_download(:'vd_list');
select pg_temp.fails('voting list downloads: a removed list is refused',
  'select public.coach_log_voting_list_download(gen_random_uuid())', 'was removed');
reset role;
select pg_temp.chk('voting list downloads: the log says who downloaded which list',
  (select count(*) = 1 from public.activity_log where actor = :'VD_ADMIN' and action = 'details_exported'
    and summary = 'Downloaded the voting list for Annual meeting, Nov 14, 2027'));
rollback;
