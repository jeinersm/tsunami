-- What someone who hasn't signed in gets from the database: nothing but the three functions in the rule at the top of
-- privacy_alerts_and_season.sql.
select pg_temp.chk('behind sign-in: visitors can''t read or change any table, view or column, or use a sequence',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'teamup', 'usawp', 'practice_scheduling') and case
      when c.relkind in ('r', 'p', 'v', 'm') then has_any_column_privilege('anon', c.oid,
        'select, insert, update, references') or has_table_privilege('anon', c.oid, 'delete, truncate, trigger')
      when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'usage, select, update') end));
begin;
create table public.zz_added_later (id bigserial);
select pg_temp.chk('behind sign-in: a table added later starts closed to visitors, and its sequence too',
  not has_table_privilege('anon', 'public.zz_added_later', 'select, insert, update, delete')
  and not has_sequence_privilege('anon', 'public.zz_added_later_id_seq', 'usage, select, update')
  and has_table_privilege('authenticated', 'public.zz_added_later', 'select'));
rollback;
select pg_temp.fails('behind sign-in: a visitor can''t read the practices', 'select * from public.practices',
  'permission denied', 'anon');
select pg_temp.fails('behind sign-in: ...or pool closures', 'select * from public.club_alerts', 'permission denied',
  'anon');
select pg_temp.fails('behind sign-in: ...or what has been checked', 'select public.coach_read_marks()',
  'permission denied', 'anon');
select pg_temp.fails('behind sign-in: ...or where signups are', 'select public.teamup_signup_url()',
  'permission denied', 'anon');
