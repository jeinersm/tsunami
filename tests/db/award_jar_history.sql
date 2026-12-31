-- The award jar's past years: kept by the nightly cleanup, and read by admins (20270105019000).
\i supabase/migrations/20270105019000_award_jar_history.sql
begin;
\set AH_ADMIN f7500000-0000-0000-0000-000000000001
\set AH_COACH f7500000-0000-0000-0000-000000000002
\set AH_A f7500000-0000-0000-0000-000000000003
select pg_temp.acct(:'AH_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'AH_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'AH_A', 'Alex', 'Able', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'AH_ADMIN';
update public.profiles set role = 'coach' where id = :'AH_COACH';
-- Two seasons long closed, last season (its jar open, as in January) and this one (not open yet).
create or replace function public.pacific_today() returns date language sql stable set search_path = '' as $$
  select date '2030-01-10' $$;
create or replace function public.award_jar_dates(p_season integer) returns table (opens timestamptz, ends timestamptz)
language sql stable set search_path = '' as $$
  select now() + make_interval(days => (p_season - 2029) * 100 - 1),
    now() + make_interval(days => (p_season - 2029) * 100 + 1)
$$;
insert into public.award_notes (season, author, note) values (2026, :'AH_A', 'Oldest'), (2027, :'AH_A', 'Older'),
  (2029, :'AH_A', 'Last year'), (2030, :'AH_A', 'This year');
select public.prune_old_records();
select pg_temp.chk('award jar history: the nightly cleanup keeps every year',
  (select count(*) = 4 from public.award_notes));

select pg_temp.as_user(:'AH_ADMIN');
select public.coach_set_features('{"award_jar": true}');
select pg_temp.chk('award jar history: an admin reads every year, newest first, and awards are for the one still open',
  jsonb_path_query_array(public.award_jar_feed(), '$.seasons[*].season') = '[2030, 2029, 2027, 2026]'
  and public.award_jar_feed() @> '{"reading": 2029, "seasons": [{"season": 2026, "notes": [{"note": "Oldest"}]}]}');
select pg_temp.as_user(:'AH_COACH');
select pg_temp.chk('award jar history: a coach reads only the year whose jar is open',
  jsonb_path_query_array(public.award_jar_feed(), '$.seasons[*].season') = '[2029]');
select pg_temp.as_user(:'AH_A');
select pg_temp.chk('award jar history: a player sees their own notes with the year, and no one else''s',
  public.award_jar_feed() -> 'seasons' = 'null' and public.award_jar_feed() -> 'mine' @> '[{"season": 2026}]'
  and jsonb_array_length(public.award_jar_feed() -> 'mine') = 4);
select pg_temp.as_user(:'AH_ADMIN');
select public.remove_award_note((public.award_jar_feed() #>> '{seasons,3,notes,0,id}')::uuid);
select pg_temp.chk('award jar history: an admin can remove a past note, and an empty past year goes',
  jsonb_path_query_array(public.award_jar_feed(), '$.seasons[*].season') = '[2030, 2029, 2027]');
reset role;
update public.profiles set closed_at = now() where id = :'AH_A';
select pg_temp.chk('award jar history: closing an account still deletes that person''s notes',
  not exists (select 1 from public.award_notes));
rollback;
