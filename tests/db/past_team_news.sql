-- Past team news (20270107060000): what players can look back at, and who can hide it.
begin;
\set PN_PDC 91aa0000-0000-0000-0000-0000000000a1
\set PN_NEW 91aa0000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'PN_PDC', 'Pearl', 'Helper', date '1990-01-01');
select pg_temp.acct(:'PN_NEW', 'Nadia', 'New', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'PN_PDC';
select public.pacific_today() as pn_today \gset

select pg_temp.as_user(:'PN_PDC');
select public.coach_post_team_news('Archive mixer', 'Meet at 7.', :'pn_today', 'https://www.tsunamipolo.org', 'Details')
  as pn_mixer \gset
select public.coach_post_team_news('Archive lost towel', 'It is blue.', :'pn_today', p_keep_after => false)
  as pn_towel \gset
select public.coach_post_team_news('Archive gala', 'Dress up.', :'pn_today') as pn_gala \gset
create function pg_temp.past() returns text language sql as $$
  select string_agg(x ->> 'title', ', ' order by n) from jsonb_array_elements(public.past_team_news())
    with ordinality t(x, n) where x ->> 'title' like 'Archive%' $$;
select pg_temp.chk('past news: an announcement isn''t there through its last day', pg_temp.past() is null);

-- The mixer went up 40 days ago. The gala was written before that, for a first day 20 days ago.
reset role;
update public.team_news set expires_on = :'pn_today'::date - 1, created_at = now() - interval '40 days'
  where id in (:'pn_mixer', :'pn_towel');
update public.team_news set expires_on = :'pn_today'::date - 1, created_at = now() - interval '50 days',
  starts_on = :'pn_today'::date - 20 where id = :'pn_gala';

select pg_temp.as_user(:'PN_NEW');
select pg_temp.chk('past news: anyone signed in sees it from the day after, the newest first, without the one kept out',
  pg_temp.past() = 'Archive gala, Archive mixer');
select pg_temp.chk('past news: it has its link and the day it first showed',
  (select x ->> 'link_url' = 'https://www.tsunamipolo.org' and x ->> 'link_label' = 'Details'
     from jsonb_array_elements(public.past_team_news()) x where x ->> 'id' = :'pn_mixer')
  and (select (x ->> 'posted_on')::date = :'pn_today'::date - 20
     from jsonb_array_elements(public.past_team_news()) x where x ->> 'id' = :'pn_gala'));
select pg_temp.fails('past news: a player can''t hide one',
  format('select public.coach_keep_team_news(%L, false)', :'pn_mixer'), 'Coaches only');

select pg_temp.as_user(:'PN_PDC');
select pg_temp.chk('past news: staff also see the hidden one, marked', pg_temp.past() like '%Archive lost towel%'
  and (select (x ->> 'hidden')::boolean from jsonb_array_elements(public.past_team_news()) x
    where x ->> 'id' = :'pn_towel'));
select public.coach_keep_team_news(:'pn_mixer', false), public.coach_keep_team_news(:'pn_towel', true);
select public.coach_remove_team_news(:'pn_gala');
select pg_temp.fails('past news: hiding one that is gone says so',
  format('select public.coach_keep_team_news(%L, false)', :'pn_gala'), 'Announcement not found');
select pg_temp.as_user(:'PN_NEW');
select pg_temp.chk('past news: staff can hide one, show one and remove one', pg_temp.past() = 'Archive lost towel');

-- A newsletter: only for players who have been to a practice, and it can be longer than an announcement.
reset role;
\set PN_WAS 91aa0000-0000-0000-0000-0000000000a3
select pg_temp.acct(:'PN_WAS', 'Wade', 'Was', date '1990-01-01');
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  ('91aa0000-0000-0000-0000-0000000000b1', 'Archive pool', now() - interval '3 days', now() - interval '70 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  ('91aa0000-0000-0000-0000-0000000000b1', :'PN_WAS', 'field', 'confirmed', 'free');
insert into public.team_news (title, body, expires_on, created_at, newsletter) values
  ('Archive newsletter', repeat('Long. ', 1000), :'pn_today'::date - 60, now() - interval '60 days', true);
insert into public.news_pictures (id, news_id, place, about, width, height, picture)
  select '91aa0000-0000-0000-0000-0000000000c1', id, 1, 'Two caps on the deck', 8, 6, '\xffd8ff00'
  from public.team_news where title = 'Archive newsletter';
\set PN_PIC 91aa0000-0000-0000-0000-0000000000c1
select pg_temp.fails('past news: an announcement keeps its length limit',
  format('insert into public.team_news (title, body, expires_on) values (%L, repeat(%L, 601), %L)', 'A', 'x',
    :'pn_today'), 'team_news_body_check', 'postgres');
select pg_temp.as_user(:'PN_WAS');
select pg_temp.chk('past news: a player who has been to a practice sees newsletters too',
  pg_temp.past() = 'Archive lost towel, Archive newsletter');
select pg_temp.chk('past news: and its pictures, with what they show',
  public.news_picture(:'PN_PIC') = '/9j/AA==' and exists (
    select 1 from jsonb_array_elements(public.past_team_news()) x
    where x -> 'pictures' -> 0 ->> 'about' = 'Two caps on the deck' and x -> 'pictures' -> 0 ->> 'id' = :'PN_PIC'));
select pg_temp.fails('past news: a player can''t read the picture table', 'select * from public.news_pictures',
  'permission denied');
select pg_temp.fails('past news: a player can''t remove a picture',
  format('select public.coach_remove_news_picture(%L)', :'PN_PIC'), 'Coaches only');
select pg_temp.as_user(:'PN_NEW');
select pg_temp.chk('past news: someone with only an account doesn''t get a picture',
  public.news_picture(:'PN_PIC') is null);
select pg_temp.chk('past news: someone with only an account doesn''t see newsletters',
  pg_temp.past() = 'Archive lost towel');
select pg_temp.as_user(:'PN_PDC');
select pg_temp.chk('past news: staff see newsletters', pg_temp.past() like '%Archive newsletter');
select x ->> 'id' as pn_letter from jsonb_array_elements(public.past_team_news()) x
  where x ->> 'title' = 'Archive newsletter' \gset
select public.coach_keep_team_news(:'pn_letter', false);
select pg_temp.as_user(:'PN_WAS');
select pg_temp.chk('past news: hiding a newsletter hides its pictures', public.news_picture(:'PN_PIC') is null);
select pg_temp.as_user(:'PN_PDC');
select public.coach_remove_news_picture(:'PN_PIC');
select pg_temp.fails('past news: staff can take a picture down, once',
  format('select public.coach_remove_news_picture(%L)', :'PN_PIC'), 'already gone');

reset role;
select public.prune_old_records();
select pg_temp.chk('past news: the nightly cleanup leaves it alone, and hiding is logged',
  (select count(*) from public.team_news where title like 'Archive%') = 3
  and exists (select 1 from public.activity_log where summary = 'Hid past team news from players: Archive mixer'));

-- An announcement from before this migration has keep_after false; anything newer starts as true.
insert into public.team_news (title, body, expires_on) values ('Archive default', 'Body', :'pn_today');
select pg_temp.chk('past news: kept unless someone says otherwise',
  (select keep_after from public.team_news where title = 'Archive default'));
select pg_temp.as_user(null);
select pg_temp.fails('past news: not without signing in', 'select public.past_team_news()', 'Sign in first');
rollback;
