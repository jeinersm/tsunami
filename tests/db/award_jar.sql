-- The award jar: adding notes, who reads them and when, and when they are deleted (20270106060000).
\i supabase/migrations/20270106060000_award_jar.sql
begin;
\set AJ_ADMIN f7400000-0000-0000-0000-000000000001
\set AJ_COACH f7400000-0000-0000-0000-000000000002
\set AJ_A f7400000-0000-0000-0000-000000000003
\set AJ_B f7400000-0000-0000-0000-000000000004
\set AJ_NEW f7400000-0000-0000-0000-000000000005
\set AJ_P f7400000-0000-0000-0000-000000000011
select pg_temp.acct(:'AJ_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'AJ_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'AJ_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'AJ_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'AJ_NEW', 'Nia', 'New', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'AJ_ADMIN';
update public.profiles set role = 'coach' where id = :'AJ_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'AJ_P', 'MLK Pool', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'AJ_P', u, 'field', 'confirmed', 'free' from unnest(array[:'AJ_A', :'AJ_B']::uuid[]) u;
create function pg_temp.aj_note(p_note text) returns uuid language sql security definer as $$
  select id from public.award_notes where note = p_note $$;
grant execute on function pg_temp.aj_note(text) to authenticated;

select pg_temp.chk('award jar: coaches can read from December 1 through January 31, Pacific time',
  (select opens = '2027-12-01 00:00-08' and ends = '2028-02-01 00:00-08' from public.award_jar_dates(2027)));

-- The dates below move with the day the test runs, so each part says whether the jar is open.
create or replace function public.award_jar_dates(p_season integer) returns table (opens timestamptz, ends timestamptz)
language sql stable set search_path = '' as $$ select now() + interval '1 day', now() + interval '2 days' $$;

select pg_temp.as_user(:'AJ_A');
select pg_temp.fails('award jar: off to begin with', 'select public.award_jar_feed()', 'are off');
select pg_temp.fails('award jar: nothing goes in while it is off', $$select public.add_award_note('Hi', null)$$,
  'are off');
select pg_temp.as_user(:'AJ_ADMIN');
select public.coach_set_features('{"award_jar": true}');

select pg_temp.as_user(:'AJ_NEW');
select pg_temp.fails('award jar: not before a first practice', $$select public.add_award_note('Hi', null)$$,
  'first practice');
select pg_temp.as_user(:'AJ_A');
select pg_temp.fails('award jar: a note says something', $$select public.add_award_note('  ', 'The Brick')$$,
  'Write what happened');
select pg_temp.fails('award jar: a note has a limit', $$select public.add_award_note(repeat('x', 281), null)$$,
  '280 characters');
select pg_temp.fails('award jar: so does an award name', $$select public.add_award_note('Hi', repeat('x', 61))$$,
  '60 characters');
select public.add_award_note(' Threw six shots off the post ', ' The Brick '),
  public.add_award_note('Sang on deck', ' ');
select pg_temp.chk('award jar: you see your own notes',
  public.award_jar_feed() -> 'mine' @> '[{"note": "Threw six shots off the post", "title": "The Brick"},
    {"note": "Sang on deck", "title": null}]' and public.award_jar_feed() -> 'seasons' = 'null');
select pg_temp.chk('award jar: your notes are in the data download',
  public.my_club_records() @> '[{"record": "Award jar", "note": "Sang on deck"}]');
select pg_temp.fails('award jar: players cannot read the table', 'select * from public.award_notes',
  'permission denied');
select pg_temp.as_user(:'AJ_B');
select public.add_award_note('Lost a cap in the gutter', null);
select pg_temp.chk('award jar: a player never gets a teammate''s note',
  jsonb_array_length(public.award_jar_feed() -> 'mine') = 1 and public.award_jar_feed()::text not like '%Brick%');
select pg_temp.fails('award jar: or removes it',
  format('select public.remove_award_note(%L)', pg_temp.aj_note('Sang on deck')), 'note is gone');
select pg_temp.as_user(:'AJ_COACH');
select pg_temp.chk('award jar: a coach can''t read it before it opens',
  public.award_jar_feed() @> '{"reading": null, "seasons": null, "can_add": true}');
select pg_temp.fails('award jar: or remove a note',
  format('select public.remove_award_note(%L)', pg_temp.aj_note('Sang on deck')), 'note is gone');
select pg_temp.as_user(:'AJ_ADMIN');
select pg_temp.chk('award jar: an admin can read this year''s notes at any time',
  jsonb_array_length(public.award_jar_feed() -> 'seasons') = 1
  and jsonb_array_length(public.award_jar_feed() -> 'seasons' -> 0 -> 'notes') = 3);
select public.remove_award_note(pg_temp.aj_note('Lost a cap in the gutter'));
select pg_temp.chk('award jar: and remove one',
  jsonb_array_length(public.award_jar_feed() -> 'seasons' -> 0 -> 'notes') = 2);
select pg_temp.as_user(:'AJ_B');
select public.add_award_note('Lost a cap in the gutter', null);

reset role;
create or replace function public.award_jar_dates(p_season integer) returns table (opens timestamptz, ends timestamptz)
language sql stable set search_path = '' as $$ select now() - interval '1 day', now() + interval '1 day' $$;
select pg_temp.as_user(:'AJ_B');
select pg_temp.chk('award jar: once it opens, players still see only their own',
  public.award_jar_feed() -> 'seasons' = 'null' and jsonb_array_length(public.award_jar_feed() -> 'mine') = 1);
select pg_temp.as_user(:'AJ_COACH');
select pg_temp.chk('award jar: once it opens, a coach reads every note',
  (select sum(jsonb_array_length(y -> 'notes')) = 3 from jsonb_array_elements(public.award_jar_feed() -> 'seasons') y));
select pg_temp.chk('award jar: with nothing that says who wrote it or when',
  not exists (select 1 from jsonb_array_elements(public.award_jar_feed() -> 'seasons') y,
      jsonb_array_elements(y -> 'notes') n, jsonb_object_keys(n) k
    where k not in ('id', 'note', 'title')));
select public.remove_award_note(pg_temp.aj_note('Lost a cap in the gutter'));
select pg_temp.chk('award jar: a coach can remove a note then',
  (select sum(jsonb_array_length(y -> 'notes')) = 2 from jsonb_array_elements(public.award_jar_feed() -> 'seasons') y));
select pg_temp.chk('award jar: when two seasons can be read, the awards are for the earlier one',
  (public.award_jar_feed() ->> 'reading')::integer = extract(year from public.pacific_today()) - 1);
select pg_temp.as_user(:'AJ_A');
select public.remove_award_note(pg_temp.aj_note('Sang on deck'));
select pg_temp.chk('award jar: you can remove your own', jsonb_array_length(public.award_jar_feed() -> 'mine') = 1);
select count(public.add_award_note('Note ' || n, null)) from generate_series(1, 29) n;
select pg_temp.fails('award jar: 30 notes a year', $$select public.add_award_note('One more', null)$$, 'have 30 notes');

reset role;
update public.profiles set closed_at = now() where id = :'AJ_A';
select pg_temp.chk('award jar: closing an account deletes the notes', not exists (select 1 from public.award_notes));

insert into public.award_notes (season, author, note) values (2026, :'AJ_B', 'Kept'), (2027, :'AJ_B', 'Also kept');
select public.prune_old_records();
select pg_temp.chk('award jar: the nightly cleanup leaves the jar alone while it can be read',
  (select count(*) = 2 from public.award_notes));
create or replace function public.award_jar_dates(p_season integer) returns table (opens timestamptz, ends timestamptz)
language sql stable set search_path = '' as $$
  select now() - interval '2 days', case when p_season = 2026 then now() else now() + interval '1 day' end $$;
select public.prune_old_records();
select pg_temp.chk('award jar: and deletes the notes of a season that is over',
  (select array_agg(note) = array['Also kept'] from public.award_notes));
rollback;
