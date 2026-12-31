-- Caps for 100 practices are gone (20270106030000), and what was added around them stays.
\i supabase/migrations/20270106030000_remove_hundredth_cap.sql
begin;
select pg_temp.chk('caps for 100 practices: the switch is gone, and the ones added since stay',
  not public.feature_defaults() ? 'hundredth_cap'
  and public.feature_defaults() ?& array['after_practice', 'superlatives']);
select pg_temp.chk('caps for 100 practices: nothing in the database mentions them',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prokind = 'f' and p.prosrc ~* 'hundredth_cap|practice_totals')
  and to_regclass('public.hundredth_caps') is null);
\set HC_A f7300000-0000-0000-0000-000000000001
select pg_temp.acct(:'HC_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.as_user(:'HC_A');
select pg_temp.chk('caps for 100 practices: the data download still works', public.my_club_records() = '[]');
select pg_temp.as_user(null);
rollback;
