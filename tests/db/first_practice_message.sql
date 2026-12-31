-- ---- A message the day before someone's first practice (20270106140000) ----
\i supabase/migrations/20270106140000_first_practice_message.sql
begin;
create function pg_temp.fm(n int) returns uuid language sql immutable as $$
  select ('d1000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.fmp(n int) returns uuid language sql immutable as $$
  select ('d1000000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.fm_sent(n int) returns int language sql as $$
  select count(*)::int from public.email_outbox where user_id = pg_temp.fm(n) and kind = 'first_practice' $$;
select pg_temp.acct(pg_temp.fm(n), 'First' || n, 'Timer', date '1990-01-01') from generate_series(1, 8) n;
update public.profiles set role = 'coach', first_name = 'Cody', last_name = 'Coach' where id = pg_temp.fm(8);
insert into public.venues (name, deck_notes) values ('First Pool', 'Use the side door.');
insert into public.practices (id, title, address, starts_at, ends_at, field_cap, goalie_cap, fee_cents, kind) values
  (pg_temp.fmp(1), 'First Pool', '1 Pool St', now() + interval '23 hours', now() + interval '25 hours', 20, 2, 1500,
    'practice'),
  (pg_temp.fmp(2), 'First Pool', '1 Pool St', now() + interval '30 hours', now() + interval '32 hours', 20, 2, 1500,
    'practice'),
  (pg_temp.fmp(3), 'Old Pool', '', now() - interval '9 days', now() - interval '9 days' + interval '2 hours', 20, 2,
    1500, 'practice'),
  (pg_temp.fmp(4), 'First Party', '', now() + interval '20 hours', now() + interval '22 hours', 20, 0, 0, 'event'),
  (pg_temp.fmp(5), 'Soon Pool', '', now() + interval '30 minutes', now() + interval '2 hours', 20, 2, 1500, 'practice');
update public.practices set lead_user_id = pg_temp.fm(8) where id = pg_temp.fmp(1);
insert into public.signups (practice_id, user_id, role, status) values
  (pg_temp.fmp(1), pg_temp.fm(1), 'field', 'confirmed'), (pg_temp.fmp(1), pg_temp.fm(2), 'field', 'waitlist'),
  (pg_temp.fmp(3), pg_temp.fm(3), 'field', 'confirmed'), (pg_temp.fmp(1), pg_temp.fm(3), 'field', 'confirmed'),
  (pg_temp.fmp(2), pg_temp.fm(4), 'field', 'confirmed'), (pg_temp.fmp(4), pg_temp.fm(5), 'field', 'confirmed'),
  (pg_temp.fmp(1), pg_temp.fm(6), 'field', 'confirmed'), (pg_temp.fmp(5), pg_temp.fm(7), 'field', 'confirmed'),
  (pg_temp.fmp(1), pg_temp.fm(8), 'field', 'confirmed');
update public.profiles set new_player = false where id = pg_temp.fm(6);
select public.queue_first_practice_messages();
select pg_temp.chk('first practice message: sent to someone whose first practice is tomorrow', pg_temp.fm_sent(1) = 1);
select pg_temp.chk('first practice message: not on the waitlist, after a practice, over a day before, for an event, '
  || 'for someone marked as not new, in the last hour, or to a coach',
  (select sum(pg_temp.fm_sent(n)) from generate_series(2, 8) n) = 0);
select pg_temp.chk('first practice message: it says where, when, who to look for and what happens first', exists (
  select 1 from public.email_outbox where user_id = pg_temp.fm(1) and kind = 'first_practice'
    and practice_id = pg_temp.fmp(1) and subject like 'Your first practice: First Pool, % at %'
    and body like 'Hi First1,%' and body like '%First Pool, 1 Pool St%' and body like '%Use the side door.%'
    and body like '%Cody C. is leading%' and body like '%names and pronouns%' and body like '%/#new-player%'
    and body like '%/#practice-' || pg_temp.fmp(1) || '%'));
select public.queue_first_practice_messages();
select pg_temp.chk('first practice message: never twice', pg_temp.fm_sent(1) = 1);
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents, kind) values
  (pg_temp.fmp(6), 'Early Pool', now() + interval '5 hours', now() + interval '7 hours', 20, 2, 1500, 'practice');
update public.profiles set new_player = null where id = pg_temp.fm(6);
insert into public.signups (practice_id, user_id, role, status)
  select pg_temp.fmp(6), pg_temp.fm(n), 'field', 'confirmed' from unnest(array[1, 6]) n;
select public.queue_first_practice_messages();
select public.queue_first_practice_messages();
select pg_temp.chk('first practice message: with two practices booked, one message, about the first of them',
  pg_temp.fm_sent(6) = 1 and exists (select 1 from public.email_outbox where user_id = pg_temp.fm(6)
    and kind = 'first_practice' and practice_id = pg_temp.fmp(6)));
update public.practices set starts_at = now() + interval '22 hours', ends_at = now() + interval '24 hours',
  cancelled = true where id = pg_temp.fmp(2);
select public.queue_first_practice_messages();
select pg_temp.chk('first practice message: not for a canceled practice', pg_temp.fm_sent(4) = 0);
rollback;
select pg_temp.fails('first practice message: players can''t send it', 'select public.queue_first_practice_messages()',
  'permission denied');
