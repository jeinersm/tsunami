-- ---- Who sees names on rosters (20261229210000) ----
\i supabase/migrations/20261229210000_roster_privacy.sql
begin;
\set RP_NEW 'f5000000-0000-0000-0000-000000000001'
\set RP_REG 'f5000000-0000-0000-0000-000000000002'
\set RP_PAL 'f5000000-0000-0000-0000-000000000003'
\set RP_ADMIN 'f5000000-0000-0000-0000-000000000004'
\set RP_PAST 'f5000000-0000-0000-0000-000000000011'
\set RP_NEXT 'f5000000-0000-0000-0000-000000000012'
\set RP_OTHER 'f5000000-0000-0000-0000-000000000013'
\set RP_T 'f5000000-0000-0000-0000-000000000021'
\set RP_E 'f5000000-0000-0000-0000-000000000031'
insert into auth.users (id, email, raw_user_meta_data) values (:'RP_NEW', 'nell@x.com', '{"full_name":"Nell New"}'),
  (:'RP_REG', 'remy@x.com', '{"full_name":"Remy Regular"}'), (:'RP_PAL', 'pat@x.com', '{"full_name":"Pat Pal"}'),
  (:'RP_ADMIN', 'ada@x.com', '{"full_name":"Ada Admin"}');
update public.profiles set role = 'admin' where id = :'RP_ADMIN';
insert into public.practices (id, title, starts_at, ends_at) values
  (:'RP_PAST', 'Roster Pool', now() - interval '3 days', now() - interval '70 hours'),
  (:'RP_NEXT', 'Roster Pool', now() + interval '3 days', now() + interval '74 hours'),
  (:'RP_OTHER', 'Roster Pool', now() + interval '4 days', now() + interval '98 hours');
insert into public.signups (practice_id, user_id, role, status, created_at) values
  (:'RP_PAST', :'RP_REG', 'field', 'confirmed', now() - interval '9 days'),
  (:'RP_PAST', :'RP_PAL', 'field', 'confirmed', now() - interval '8 days'),
  (:'RP_NEXT', :'RP_REG', 'field', 'confirmed', now() - interval '3 hours'),
  (:'RP_NEXT', :'RP_PAL', 'goalie', 'waitlist', now() - interval '2 hours'),
  (:'RP_NEXT', :'RP_NEW', 'goalie', 'waitlist', now() - interval '1 hour'),
  (:'RP_OTHER', :'RP_PAL', 'field', 'confirmed', now());
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'RP_T', 'Roster Cup', public.pacific_today() + 30, public.pacific_today() + 31, 10, 2, now());
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at, spot_at) values
  (:'RP_T', :'RP_REG', 'in', 'field', 'spot', now(), now()), (:'RP_T', :'RP_PAL', 'in', 'field', 'spot', now(), now());
select pg_temp.as_user(:'RP_ADMIN');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(null);
insert into public.club_events (id, kind, title, starts_at, ends_at)
  values (:'RP_E', 'social', 'Roster Picnic', now() + interval '5 days', now() + interval '125 hours');
insert into public.event_rsvps (event_id, user_id) values (:'RP_E', :'RP_REG'), (:'RP_E', :'RP_PAL');

-- Who the caller sees: the practice roster, the names on its card, the tournament and the event.
create function pg_temp.names(p uuid) returns text language sql as $$
  select coalesce(string_agg(display_name, ', ' order by display_name), '') from public.practice_roster
  where practice_id = p $$;
create function pg_temp.card_names(p uuid) returns text language sql as $$
  select coalesce(string_agg(x ->> 'display_name', ', ' order by x ->> 'display_name'), '')
  from public.practice_card_summaries(array[p]) c, jsonb_array_elements(c.preview) x $$;
create function pg_temp.cup_names() returns text language sql as $$
  select coalesce(string_agg(x ->> 'name', ', ' order by x ->> 'name'), '')
  from jsonb_array_elements(public.tournament_rosters() -> 'f5000000-0000-0000-0000-000000000021') x $$;
create function pg_temp.picnic() returns jsonb language sql as $$
  select x from jsonb_array_elements(public.club_events_feed()) x where x ->> 'title' = 'Roster Picnic' $$;
grant execute on function pg_temp.names(uuid), pg_temp.card_names(uuid), pg_temp.cup_names(), pg_temp.picnic()
  to authenticated;

select pg_temp.chk('roster names: to begin with, players who have been to a practice see them',
  (select roster_names = 'been' from public.settings));
set role authenticated;
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names: a new account sees only itself, with its true place in line',
  pg_temp.names(:'RP_NEXT') = 'Nell N.' and pg_temp.names(:'RP_OTHER') = ''
  and (select place = 2 from public.practice_roster where practice_id = :'RP_NEXT' and user_id = :'RP_NEW'));
select pg_temp.chk('roster names: ...the card has the counts and no names',
  pg_temp.card_names(:'RP_NEXT') = '' and (select field_taken = 1 and goalie_waitlist = 2 and my_waitlist_place = 2
    from public.practice_card_summaries(array[:'RP_NEXT'::uuid])));
select pg_temp.chk('roster names: ...nor on tournaments and events, which still give the count',
  pg_temp.cup_names() = '' and pg_temp.picnic() @> '{"count": 2, "going": [], "names_hidden": true}');
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names: someone who has been to a practice sees who is coming, booked or not',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_OTHER') = 'Pat P.'
  and pg_temp.card_names(:'RP_NEXT') = 'Remy R.' and pg_temp.cup_names() = 'Pat P., Remy R.'
  and pg_temp.picnic() @> '{"going": ["Remy R.", "Pat P."], "names_hidden": false}');
select pg_temp.chk('roster names: a practice that is over shows a player only their own name',
  pg_temp.names(:'RP_PAST') = 'Remy R.' and pg_temp.card_names(:'RP_PAST') = 'Remy R.');
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.chk('roster names: an admin sees everyone, past practices too',
  pg_temp.names(:'RP_PAST') = 'Pat P., Remy R.' and pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.');
select pg_temp.as_user(:'RP_ADMIN', 'aal1');
select pg_temp.chk('roster names: ...but not without two-step sign-in', pg_temp.names(:'RP_PAST') = '');

select pg_temp.as_user(:'RP_ADMIN');
update public.settings set roster_names = 'going';
reset role;
select pg_temp.chk('roster names: the activity log says who changed it and to what', exists (
  select 1 from public.activity_log where actor = :'RP_ADMIN' and summary =
    'Changed settings: who sees names on rosters players who have been to a practice → people going to that one'));
set role authenticated;
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names, only people going: names show where you have a spot',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_OTHER') = ''
  and pg_temp.cup_names() = 'Pat P., Remy R.' and pg_temp.picnic() @> '{"names_hidden": false}');
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names, only people going: a place on the waitlist is not a spot',
  pg_temp.names(:'RP_NEXT') = 'Nell N.' and pg_temp.cup_names() = '' and pg_temp.picnic() @> '{"names_hidden": true}');

select pg_temp.as_user(:'RP_ADMIN');
update public.settings set roster_names = 'numbers';
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('roster names, numbers only: a player sees themselves and the counts',
  pg_temp.names(:'RP_NEXT') = 'Remy R.' and pg_temp.names(:'RP_OTHER') = '' and pg_temp.cup_names() = 'Remy R.'
  and pg_temp.picnic() @> '{"count": 2, "going": ["Remy R."], "names_hidden": true}'
  and (select field_taken = 1 from public.practice_card_summaries(array[:'RP_OTHER'::uuid])));
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.chk('roster names, numbers only: an admin still sees everyone',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.cup_names() = 'Pat Pal, Remy Regular');

update public.settings set roster_names = 'signed_in';
select pg_temp.as_user(:'RP_NEW');
select pg_temp.chk('roster names, anyone signed in: a new account sees who is coming, and still no past roster',
  pg_temp.names(:'RP_NEXT') = 'Nell N., Pat P., Remy R.' and pg_temp.names(:'RP_PAST') = '');
select pg_temp.as_user(:'RP_REG');
update public.settings set roster_names = 'numbers';
reset role;
select pg_temp.chk('roster names: a player cannot change the setting',
  (select roster_names = 'signed_in' from public.settings));
select pg_temp.as_user(:'RP_ADMIN');
select pg_temp.fails('roster names: only the four choices', 'update public.settings set roster_names = ''everyone''',
  'settings_roster_names_check');
select pg_temp.chk('roster names: signed-out visitors cannot ask',
  not has_function_privilege('anon', 'public.roster_access()', 'execute')
  and not has_table_privilege('anon', 'public.practice_roster', 'select'));

-- The season screen: two shared practice days name a teammate, unless the club shows numbers only.
insert into public.practices (id, title, starts_at, ends_at)
  select ('f5000000-0000-0000-0000-00000000004' || n)::uuid, 'Roster Pool', d, d + interval '1 hour'
  from (select n, (make_timestamp(extract(year from public.pacific_today())::int
    - case when extract(month from public.pacific_today()) = 1 then 1 else 0 end, 1, 1, 0, 30, 0)
    + n * interval '1 minute' + (n - 1) * interval '1 day') at time zone 'America/Los_Angeles' as d
    from generate_series(1, 2) n) x;
insert into public.signups (practice_id, user_id, role, status)
  select p.id, u, 'field', 'confirmed' from public.practices p, unnest(array[:'RP_REG', :'RP_PAL']::uuid[]) u
  where p.id::text like 'f5000000-0000-0000-0000-00000000004%' and p.ends_at < now();
select pg_temp.as_user(:'RP_REG');
select pg_temp.chk('season: the teammate you shared the most days with is named',
  public.my_season() #>> '{recap,match,name}' = 'Pat P.');
update public.settings set roster_names = 'numbers';
select pg_temp.chk('season: ...and not when the club shows numbers only',
  public.my_season() #>> '{recap,match,name}' is null and public.my_season() #> '{recap,practices}' is not null);
select pg_temp.as_user(null);
rollback;
