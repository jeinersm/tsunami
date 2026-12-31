-- ---- News players ask for (20270106236000) ----
\i supabase/migrations/20270106236000_club_news.sql
begin;
create function pg_temp.cn(n int) returns uuid language sql immutable as $$
  select ('d3600000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.cnp(n int) returns uuid language sql immutable as $$
  select ('d3600000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
-- Ages what is waiting, so it is due. now() stands still in a transaction, and so does the hour these tests run at.
create function pg_temp.send(p_age interval default '20 minutes') returns int language plpgsql as $$
declare source text := pg_get_functiondef('public.queue_club_news()'::regprocedure);
begin
  if to_regprocedure('pg_temp.news_now()') is null then
    source := replace(source, 'public.queue_club_news()', 'pg_temp.news_now()');
    execute replace(source, 'pacific::time not between', 'time ''12:00'' not between');
  end if;
  update public.club_news set created_at = created_at - p_age where sent_at is null;
  return pg_temp.news_now();
end;
$$;
create function pg_temp.told(n int) returns text language sql as $$
  select coalesce(string_agg(subject || ' / ' || body, ' || ' order by id), '') from public.email_outbox
  where user_id = pg_temp.cn(n) and kind = 'club_news' $$;
create function pg_temp.forget() returns void language sql as $$
  delete from public.email_outbox where kind = 'club_news'; delete from public.push_outbox where kind = 'club_news' $$;
grant execute on function pg_temp.cn(int) to public;
select pg_temp.acct(pg_temp.cn(n), 'News' || n, 'Reader', date '1990-01-01') from generate_series(1, 7) n;
update public.profiles set role = 'admin' where id = pg_temp.cn(7);
-- Anything from before stays out of these tests.
delete from public.club_news;

set role authenticated;
select pg_temp.as_user(pg_temp.cn(1)::text);
select pg_temp.fails('club news: the topics come from a list',
  'select public.set_my_news(''gossip'', true)', 'news listed');
select pg_temp.fails('club news: players can''t send it', 'select public.queue_club_news()', 'permission denied');
select pg_temp.fails('club news: players can''t read the list',
  'select * from public.club_news', 'permission denied');
select public.set_my_news(t, true) from unnest(array['tournaments', 'events', 'schedule', 'events']) t;
select pg_temp.chk('club news: each choice is kept once', (select news_about @> '{tournaments,events,schedule}'
  and cardinality(news_about) = 3 from public.my_profile()));
select pg_temp.as_user(pg_temp.cn(2)::text);
select public.set_my_news('events', true);
select public.set_my_news('events', false);
select pg_temp.chk('club news: a player can turn one off', (select news_about = '{}' from public.my_profile()));
select pg_temp.as_user(pg_temp.cn(3)::text);
select public.set_my_news('schedule', true);
select pg_temp.as_user(pg_temp.cn(6)::text);
select public.set_my_news('tournaments', true);
reset role;

-- Tournaments: added, then spots open.
insert into public.tournaments (id, name, starts_on, ends_on)
  values (pg_temp.cnp(1), 'News Cup', public.pacific_today() + 60, public.pacific_today() + 61);
select pg_temp.chk('club news: it waits until the coach has stopped for a while', pg_temp.send('5 minutes') = 0
  and (select count(*) from public.club_news where sent_at is null) = 1);
select pg_temp.chk('club news: only players who asked hear about a new tournament', pg_temp.send() = 2
  and pg_temp.told(1) like 'New tournament: News Cup / %Tell us if you''re interested.%/#tournaments%/#account%'
  and pg_temp.told(6) <> '' and pg_temp.told(2) = '' and pg_temp.told(3) = '');
select pg_temp.chk('club news: never twice', pg_temp.send() = 0);
select pg_temp.forget();
insert into public.tournament_players (tournament_id, user_id, answer)
  values (pg_temp.cnp(1), pg_temp.cn(2), 'maybe'), (pg_temp.cnp(1), pg_temp.cn(6), 'out');
update public.tournaments set field_cap = 10, goalie_cap = 2, response_due_on = public.pacific_today() + 20,
  announced_at = now() where id = pg_temp.cnp(1);
select pg_temp.chk('club news: when spots open, players who said they''re interested hear too, and those Out don''t',
  pg_temp.send() = 2 and pg_temp.told(1) like 'Tournament spots are open: News Cup / %Answer In by %'
  and pg_temp.told(2) like '%You said you were interested%' and pg_temp.told(6) = '');
select pg_temp.forget();

-- Practices: another week of the usual schedule is no news.
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, eligibility)
select pg_temp.cnp(n), title, at, at + interval '2 hours', 1500, kind, eligibility from (values
  (11, 'News Pool', 10, 'practice', 'everyone'), (12, 'News Pool', 17, 'practice', 'everyone'),
  (13, 'Other Pool', 12, 'practice', 'everyone'), (14, 'News Pool', 14, 'practice', 'invite')) v(n, title, days, kind,
  eligibility), lateral (select
    (public.pacific_today() + days + time '19:00') at time zone 'America/Los_Angeles' as at) x;
select pg_temp.chk('club news: an extra practice is news, and the usual weeks and invite-only ones are not',
  pg_temp.send() = 2 and pg_temp.told(3) like 'Added to the schedule: Other Pool, %'
  and pg_temp.told(3) not like '%News Pool%' and pg_temp.told(2) = '');
select pg_temp.forget();
insert into public.signups (practice_id, user_id, role, status)
  values (pg_temp.cnp(11), pg_temp.cn(1), 'field', 'confirmed');
update public.practices set cancelled = true where id = pg_temp.cnp(11);
select pg_temp.chk('club news: a canceled practice is news to players without a spot in it', pg_temp.send() = 1
  and pg_temp.told(3) like 'Canceled: News Pool, %' and pg_temp.told(1) = '');
select pg_temp.forget();
update public.practices set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
  where id = pg_temp.cnp(12);
select pg_temp.chk('club news: so is a new time', pg_temp.send() = 2 and pg_temp.told(3) like 'Changed: News Pool, %');
select pg_temp.forget();
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (pg_temp.cnp(15), 'Oops Pool', now() + interval '5 days', now() + interval '5 days 2 hours', 1500);
update public.practices set cancelled = true where id = pg_temp.cnp(15);
select pg_temp.chk('club news: added by mistake and canceled is no news', pg_temp.send() = 0);

-- Several at once, and phone alerts.
set role authenticated;
select pg_temp.as_user(pg_temp.cn(7)::text);
select public.coach_set_features('{"club_events": true}');
reset role;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (pg_temp.cn(3), 'https://push.test/news', 'k', 'a');
insert into public.club_events (kind, title, place, starts_at, ends_at)
  values ('social', 'News Picnic', 'Dolores Park', now() + interval '9 days', now() + interval '9 days 2 hours');
insert into public.practices (title, starts_at, ends_at, fee_cents, kind)
  values ('Camp Pool', now() + interval '8 days', now() + interval '8 days 2 hours', 1500, 'bootcamp');
select pg_temp.chk('club news: changes made together are one message', pg_temp.send() = 2
  and pg_temp.told(1) like
    '2 updates from Tsunami / Added to the schedule: Camp Pool%New event: News Picnic%Dolores Park.%');
select pg_temp.chk('club news: a phone alert instead of an email when alerts are on', pg_temp.told(3) = '' and exists (
  select 1 from public.push_outbox where user_id = pg_temp.cn(3) and kind = 'club_news'
    and title like 'Added to the schedule: Camp Pool%' and url like '/#practice-%'));
select public.close_account(pg_temp.cn(6));
select pg_temp.chk('club news: closing an account turns it off',
  (select news_about = '{}' from public.profiles where id = pg_temp.cn(6)));
rollback;
