-- ---- A private calendar link that keeps up with bookings (20270106180000) ----
\i supabase/migrations/20270106180000_calendar_link.sql
begin;
\set CL_A f7500000-0000-0000-0000-000000000001
\set CL_B f7500000-0000-0000-0000-000000000002
select pg_temp.acct(:'CL_A', 'Cal', 'Able', date '1990-01-01');
select pg_temp.acct(:'CL_B', 'Lee', 'Baker', date '1990-01-01');
create function pg_temp.cl_book(p_user uuid, p_title text, p_in interval, p_status public.signup_status)
returns uuid language sql as $f$
  with p as (insert into public.practices (title, address, starts_at, ends_at, fee_cents)
    values (p_title, '1 Pool St', now() + p_in, now() + p_in + interval '2 hours', 0) returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    select id, p_user, 'field', p_status, case when p_status = 'confirmed' then 'free' end from p returning practice_id
$f$;
create function pg_temp.cl_titles(p_token text) returns text[] language sql as $f$
  select array(select x ->> 'title' from jsonb_array_elements(public.calendar_feed(p_token) -> 'practices') x)
$f$;
select pg_temp.cl_book(:'CL_A', 'Soon', interval '2 days', 'confirmed') as cl_soon \gset
select pg_temp.cl_book(:'CL_A', 'Later', interval '9 days', 'confirmed') as cl_later \gset
select pg_temp.cl_book(:'CL_A', 'Last month', interval '-30 days', 'confirmed');
select pg_temp.cl_book(:'CL_A', 'Two years ago', interval '-2 years', 'confirmed');
select pg_temp.cl_book(:'CL_A', 'Waiting', interval '3 days', 'waitlist');
select pg_temp.cl_book(:'CL_A', 'Unpaid hold', interval '4 days', 'pending');
select pg_temp.cl_book(:'CL_B', 'Somebody else''s', interval '5 days', 'confirmed');

select pg_temp.as_user(:'CL_A');
set local role authenticated;
select pg_temp.chk('calendar link: none until the player makes one', public.my_calendar_link() is null);
select public.make_my_calendar_link(false) ->> 'token' as cl_first \gset
select pg_temp.chk('calendar link: the player reads it back, long and random',
  public.my_calendar_link() = jsonb_build_object('token', :'cl_first', 'neutral', false)
    and :'cl_first' ~ '^[0-9a-f]{64}$');
select pg_temp.fails('calendar link: a player cannot read the table', 'select * from public.calendar_links',
  'permission denied');
select pg_temp.fails('calendar link: ...or the feed, with or without the right key',
  format('select public.calendar_feed(%L)', :'cl_first'), 'permission denied');
reset role;
select pg_temp.fails('calendar link: a visitor cannot make one', 'select public.make_my_calendar_link(false)',
  'permission denied', 'anon');
select pg_temp.fails('calendar link: ...or read the feed directly',
  format('select public.calendar_feed(%L)', :'cl_first'), 'permission denied', 'anon');

select pg_temp.chk('calendar link: only their own booked practices, from the last year on',
  pg_temp.cl_titles(:'cl_first') = array['Last month', 'Soon', 'Later']);
select pg_temp.chk('calendar link: nothing for a wrong key, no key, or part of one',
  public.calendar_feed(repeat('0', 64)) is null and public.calendar_feed(null) is null
    and public.calendar_feed('') is null and public.calendar_feed(left(:'cl_first', 63)) is null);
select pg_temp.chk('calendar link: no price, payment, note or person in it',
  (select array_agg(k order by k) = array['address', 'changed_at', 'ends_at', 'has_goalies', 'kind', 'name',
      'practice_id', 'role', 'signup_id', 'starts_at', 'title']
    from jsonb_object_keys(public.calendar_feed(:'cl_first') -> 'practices' -> 0) k));

update public.practices set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
  where id = :'cl_soon';
select pg_temp.chk('calendar link: a practice that moves shows its new time',
  (select (x ->> 'starts_at')::timestamptz = now() + interval '2 days 1 hour'
    from jsonb_array_elements(public.calendar_feed(:'cl_first') -> 'practices') x where x ->> 'title' = 'Soon'));
update public.practices set cancelled = true where id = :'cl_soon';
select pg_temp.chk('calendar link: a canceled practice leaves it',
  pg_temp.cl_titles(:'cl_first') = array['Last month', 'Later']);
update public.signups set status = 'cancelled', cancel_reason = 'self', cancelled_at = now()
  where practice_id = :'cl_later';
select pg_temp.chk('calendar link: a canceled spot leaves it', pg_temp.cl_titles(:'cl_first') = array['Last month']);

-- Tournaments and club events.
insert into public.tournaments (name, starts_on, ends_on, pool_name)
  select n, public.pacific_today() + 20, public.pacific_today() + 21, 'Balboa Pool'
  from unnest(array['On the roster', 'On its waitlist', 'Maybe']) n;
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at, spot_at)
  select id, :'CL_A', case name when 'Maybe' then 'maybe' else 'in' end, case when name <> 'Maybe' then 'goalie' end,
    case name when 'On the roster' then 'spot' when 'On its waitlist' then 'waitlist' end,
    case when name <> 'Maybe' then now() end, case name when 'On the roster' then now() end
  from public.tournaments where name in ('On the roster', 'On its waitlist', 'Maybe');
select pg_temp.chk('calendar link: a tournament they are on the roster for, not its waitlist or a maybe',
  (select jsonb_agg(x - 'id') = jsonb_build_array(jsonb_build_object('role', 'goalie', 'name', 'On the roster',
      'pool_name', 'Balboa Pool', 'starts_on', public.pacific_today() + 20, 'ends_on', public.pacific_today() + 21))
    from jsonb_array_elements(public.calendar_feed(:'cl_first') -> 'tournaments') x));
update public.tournament_players set status = 'waitlist', spot_at = null where user_id = :'CL_A' and status = 'spot';
select pg_temp.chk('calendar link: losing the roster spot takes the tournament out',
  public.calendar_feed(:'cl_first') -> 'tournaments' = '[]');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.coach_set_features('{"club_events": true}');
create function pg_temp.cl_events(p_token text) returns text[] language sql as $f$
  select array(select x ->> 'title' from jsonb_array_elements(public.calendar_feed(p_token) -> 'events') x)
$f$;
insert into public.club_events (kind, title, starts_at, ends_at)
  select 'social', t, now() + interval '6 days', now() + interval '6 days 3 hours'
  from unnest(array['Going', 'Not answered']) t;
insert into public.event_rsvps (event_id, user_id) select id, :'CL_A' from public.club_events where title = 'Going';
select pg_temp.chk('calendar link: a club event they said yes to, and no other',
  pg_temp.cl_events(:'cl_first') = array['Going']);
insert into public.event_shifts (event_id, title, slots) select id, 'Grill', 2 from public.club_events
  where title = 'Not answered';
insert into public.event_shift_people (shift_id, user_id) select id, :'CL_A' from public.event_shifts
  where title = 'Grill';
select pg_temp.chk('calendar link: ...and one they took a shift at', cardinality(pg_temp.cl_events(:'cl_first')) = 2);
update public.club_events set cancelled_at = now() where title = 'Going';
select pg_temp.chk('calendar link: a canceled club event leaves it',
  pg_temp.cl_events(:'cl_first') = array['Not answered']);
select public.coach_set_features('{"club_events": false}');
select pg_temp.chk('calendar link: with club events off, none are in it', pg_temp.cl_events(:'cl_first') = '{}');

select pg_temp.as_user(:'CL_B');
select public.make_my_calendar_link(false) ->> 'token' as cl_other \gset
select pg_temp.as_user(:'CL_A');
select public.set_my_calendar_link_neutral(true);
select pg_temp.chk('calendar link: the Pool title changes the player''s own link alone, and keeps the address',
  public.my_calendar_link() = jsonb_build_object('token', :'cl_first', 'neutral', true)
    and public.calendar_feed(:'cl_first') ->> 'neutral' = 'true'
    and public.calendar_feed(:'cl_other') ->> 'neutral' = 'false');
select public.make_my_calendar_link(true) ->> 'token' as cl_second \gset
select pg_temp.chk('calendar link: a new link stops the old one, and nobody else''s',
  :'cl_second' <> :'cl_first' and public.calendar_feed(:'cl_first') is null
    and pg_temp.cl_titles(:'cl_second') = array['Last month'] and public.calendar_feed(:'cl_other') is not null);
select pg_temp.chk('calendar link: the data download says there is one, without the link itself',
  public.my_data() -> 'calendar_link' @> '{"titled_pool": true}'
    and public.my_data() -> 'calendar_link' ? 'made_at'
    and public.my_data()::text not like '%' || :'cl_second' || '%');
select public.remove_my_calendar_link();
select pg_temp.chk('calendar link: turned off, it answers nothing',
  public.my_calendar_link() is null and public.calendar_feed(:'cl_second') is null
    and public.calendar_feed(:'cl_other') is not null);
select pg_temp.as_user(null);
update public.profiles set closed_at = now() where id = :'CL_B';
select pg_temp.chk('calendar link: closing an account ends its link', public.calendar_feed(:'cl_other') is null
  and not exists (select 1 from public.calendar_links where user_id = :'CL_B'));
rollback;
