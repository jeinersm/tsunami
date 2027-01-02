-- ---- Fixes to the copy from TeamUp (20270107347000) ----
begin;
\set CF_ADMIN f9960000-0000-0000-0000-000000000001
\set CF_A f9960000-0000-0000-0000-000000000002
\set CF_B f9960000-0000-0000-0000-000000000003
\set CF_C f9960000-0000-0000-0000-000000000004
\set CF_P f9960000-0000-0000-0000-000000000011
\set CF_Q f9960000-0000-0000-0000-000000000012
\set CF_R f9960000-0000-0000-0000-000000000013
select pg_temp.acct(:'CF_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CF_A', 'Avery', 'Copy', date '1990-01-01');
select pg_temp.acct(:'CF_B', 'Bo', 'Copy', date '1990-01-01');
select pg_temp.acct(:'CF_C', 'Cleo', 'Copy', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CF_ADMIN';
delete from teamup.attendances where starts_at > now() - interval '15 days';
delete from teamup.events where true;
update public.practices set cancelled = true where starts_at > now() and not cancelled;
select (public.pacific_today() + 40 + time '07:00') at time zone 'America/Los_Angeles' as cf_p_at,
  (public.pacific_today() + 41 + time '07:00') at time zone 'America/Los_Angeles' as cf_q_at,
  (public.pacific_today() + 42 + time '07:00') at time zone 'America/Los_Angeles' as cf_r_at,
  (public.pacific_today() + 40 + time '07:30') at time zone 'America/Los_Angeles' as cf_p_later,
  (public.pacific_today() + 42 + time '08:15') at time zone 'America/Los_Angeles' as cf_r_later \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
  (:'CF_P', 'MLK Pool', :'cf_p_at', :'cf_p_at'::timestamptz + interval '90 minutes', 30, 2),
  (:'CF_Q', 'MLK Pool', :'cf_q_at', :'cf_q_at'::timestamptz + interval '90 minutes', 30, 2),
  (:'CF_R', 'MLK Pool', :'cf_r_at', :'cf_r_at'::timestamptz + interval '90 minutes', 30, 2);
insert into teamup.customers (email, name, linked_user) values ('avery.copy@example.test', 'Avery Copy', :'CF_A'),
  ('bo.copy@example.test', 'Bo Copy', :'CF_B'), ('cleo.copy@example.test', 'Cleo Copy', :'CF_C');
\ir teamup_copy_helpers.sql
create function pg_temp.sent() returns bigint language sql security definer as $$
  select (select count(*) from public.email_outbox) + (select count(*) from public.push_outbox)
    + (select count(*) from public.club_news) $$;
create function pg_temp.evs() returns jsonb[] language sql security definer as $$
  select array_agg(pg_temp.ev(n, (select starts_at::text from public.practices
    where id = ('f9960000-0000-0000-0000-00000000001' || n)::uuid))) from generate_series(1, 3) n $$;
create function pg_temp.crowd(p_event int, p_from int, p_to int) returns jsonb[] language sql as $$
  select array_agg(pg_temp.att(1000 * p_event + n, p_event, 'p' || n)
    || jsonb_build_object('customer', 5000 + n)) from generate_series(p_from, p_to) n $$;
grant execute on function pg_temp.sent(), pg_temp.evs(), pg_temp.crowd(int, int, int) to public;

-- What the last report left: Avery and Bo have spots, and ten people without accounts are signed up.
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id, role)
  select x || '.copy@example.test', initcap(x) || ' Copy', :'cf_p_at', 'Practice', 'registered', :'CF_P', 'field'
  from unnest(array['avery', 'bo'] || array(select 'p' || n from generate_series(1, 10) n)) x;
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup) values
  (:'CF_P', :'CF_A', 'field', 'confirmed', 'teamup', true), (:'CF_P', :'CF_B', 'field', 'confirmed', 'teamup', true);
-- Cleo is on the waitlist here, and booked and canceled another one here.
insert into public.signups (practice_id, user_id, role, status) values (:'CF_P', :'CF_C', 'field', 'waitlist');
insert into public.signups (practice_id, user_id, role, status, paid_via, cancelled_at, cancel_reason)
  values (:'CF_Q', :'CF_C', 'field', 'cancelled', 'free', now() - interval '1 day', 'self');

-- The trial.
select pg_temp.as_user(:'CF_A');
select pg_temp.fails('TeamUp copy fixes: only an admin asks for a trial', 'select public.coach_try_teamup_copy()',
  'Admins only');
select pg_temp.fails('...or accepts a list', 'select public.coach_accept_teamup_copy('''')', 'Admins only');
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.as_user(null);
update public.settings set teamup_url = null, teamup_signups_at = null where id = 1;
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.fails('...an address in TeamUp comes first, so people can cancel there',
  'select public.coach_try_teamup_copy()', 'Save Tsunami''s page');
select public.coach_set_teamup_address('https://goteamup.com/p/1');
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.fails('...an empty answer is refused before anything was ever copied',
  $$select pg_temp.copy('{}', '{}')$$, 'listed no practices', 'service_role');
select pg_temp.fails('...and so is one with no class that looks like a practice', format(
  $$select pg_temp.copy(array[pg_temp.ev(1, %L, '{"class_type": ""}')], '{}')$$, :'cf_p_at'), 'listed no practices',
  'service_role');
select pg_temp.fails('...or one that leaves out most email addresses', $$select pg_temp.copy(pg_temp.evs(),
  (select array_agg(x || '{"email": null}') from unnest(pg_temp.crowd(1, 1, 10)) x))$$, 'left out the email address',
  'service_role');
select pg_temp.sent() as cf_sent \gset
select pg_temp.copy(pg_temp.evs() || pg_temp.ev(4, :'cf_q_at', '{"class_type": "Holiday party"}'),
  pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...a trial changes nothing', pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed'
  and pg_temp.spot(:'CF_P', :'CF_C') = 'waitlist' and not exists (select 1 from teamup.events)
  and not exists (select 1 from teamup.attendances where teamup_id is not null)
  and not exists (select 1 from teamup.customer_numbers) and not teamup.copying()
  and (select on_at is null and worked_at is null and covers_from is null from teamup.copy));
select pg_temp.as_user(:'CF_ADMIN');
select public.coach_teamup_copy() -> 'trial' as cf_trial \gset
select pg_temp.chk('...and says what it would do', (:'cf_trial'::jsonb ->> 'add')::int = 2
  and :'cf_trial'::jsonb -> 'gone' -> 0 ->> 'name' = 'Bo Copy'
  and jsonb_array_length(:'cf_trial'::jsonb -> 'gone') = 1
  and :'cf_trial'::jsonb -> 'other' = '["Holiday party"]' and (:'cf_trial'::jsonb ->> 'signups')::int = 13);
select public.coach_set_teamup_copy(true, :'cf_trial'::jsonb ->> 'key');
select pg_temp.as_user(null);

-- The first copy.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...a first copy sends nobody anything', pg_temp.sent() = :cf_sent);
select pg_temp.chk('...a place on the waitlist here becomes the spot in TeamUp',
  pg_temp.spot(:'CF_P', :'CF_C') = 'confirmed');
select pg_temp.chk('...one canceled here and then made in TeamUp is a spot',
  pg_temp.spot(:'CF_Q', :'CF_C') = 'cancelled/self confirmed');
select pg_temp.chk('...everyone is counted once', public.spots_taken(:'CF_P', 'field') = 12);

-- A spot the copy took away comes back. One they or an admin canceled here doesn't, until they sign up again there.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo'));
update teamup.copy set covers_from = null where true;   -- as after a report was uploaded while it was stopped
select pg_temp.chk('...gone from TeamUp, gone here', pg_temp.spot(:'CF_P', :'CF_A') = 'cancelled/self');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...and back when TeamUp lists it again',
  pg_temp.spot(:'CF_P', :'CF_A') = 'cancelled/self confirmed');
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'coach'
  where practice_id = :'CF_P' and user_id = :'CF_A' and status = 'confirmed';
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...an admin''s cancellation lasts, and isn''t counted', public.spots_taken(:'CF_P', 'field') = 11
  and not exists (select 1 from public.signups where practice_id = :'CF_P' and user_id = :'CF_A'
    and status = 'confirmed'));

-- An unpaid hold: left alone while it runs, replaced once it has run out.
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
  values (:'CF_Q', :'CF_B', 'field', 'pending', 1500, now() + interval '20 minutes');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...someone paying here isn''t interrupted, or counted twice',
  pg_temp.spot(:'CF_Q', :'CF_B') = 'pending'
  and public.spots_taken(:'CF_Q', 'field') = 2);
update public.signups set hold_expires_at = now() - interval '1 minute' where user_id = :'CF_B' and status = 'pending';
select pg_temp.chk('...a hold that ran out still counts once', public.spots_taken(:'CF_Q', 'field') = 2);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...and then their spot is the one in TeamUp',
  pg_temp.spot(:'CF_Q', :'CF_B') = 'cancelled/withdrew confirmed');

-- Bringing everything up to date from a report leaves the copy's matches alone.
select pg_temp.copy(array[pg_temp.ev(1, (:'cf_p_at'::timestamptz + interval '5 hours')::text),
    pg_temp.ev(2, :'cf_q_at'), pg_temp.ev(3, :'cf_r_at'), pg_temp.ev(4, :'cf_q_at', '{"class_type": "Holiday party"}')],
  pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo') || pg_temp.att(5, 2, 'bo')
    || pg_temp.att(6, 4, 'gus'));
select teamup.match_registrations();
select pg_temp.chk('...matching a report''s rows leaves the copy''s alone', public.spots_taken(:'CF_P', 'field') = 11
  and public.spots_taken(:'CF_Q', 'field') = 2);

-- One class canceled and another added at nearly the same time is still the practice.
select pg_temp.twice(array[pg_temp.ev(1, :'cf_p_at', '{"cancelled": true}'), pg_temp.ev(2, :'cf_q_at'),
    pg_temp.ev(3, :'cf_r_at'), pg_temp.ev(7, :'cf_p_later')],
  pg_temp.crowd(7, 1, 10) || pg_temp.att(33, 7, 'cleo') || pg_temp.att(4, 2, 'cleo') || pg_temp.att(5, 2, 'bo'));
select pg_temp.copy(array[pg_temp.ev(1, :'cf_p_at', '{"cancelled": true}'), pg_temp.ev(2, :'cf_q_at'),
    pg_temp.ev(3, :'cf_r_at'), pg_temp.ev(7, :'cf_p_later')],
  pg_temp.crowd(7, 1, 10) || pg_temp.att(33, 7, 'cleo') || pg_temp.att(4, 2, 'cleo') || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...a class replaced in TeamUp by one half an hour later doesn''t cancel the practice',
  not (select cancelled from public.practices where id = :'CF_P') and pg_temp.spot(:'CF_P', :'CF_C') = 'confirmed'
  and public.spots_taken(:'CF_P', 'field') = 11 and pg_temp.sent() = :cf_sent);

-- Two classes close together are two practices, and the second is listed as missing here.
select pg_temp.copy(array[pg_temp.ev(7, :'cf_p_later'), pg_temp.ev(2, :'cf_q_at'), pg_temp.ev(8, :'cf_r_later'),
    pg_temp.ev(3, :'cf_r_at')],
  pg_temp.crowd(7, 1, 10) || pg_temp.att(33, 7, 'cleo') || pg_temp.att(4, 2, 'cleo') || pg_temp.att(5, 2, 'bo')
    || pg_temp.att(81, 8, 'bo'));
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...two classes an hour apart aren''t one practice', public.spots_taken(:'CF_R', 'field') = 0
  and public.coach_teamup_copy() -> 'missing' -> 0 ->> 'starts_at' is not null
  and (select practice_id = :'CF_R' from teamup.events where id = 3));
select pg_temp.as_user(null);

-- People who share an email address, have none, or are in TeamUp twice.
insert into teamup.customers (name, fingerprint) values ('Nell Noemail', 'nell noemail||');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo') || (pg_temp.att(91, 3, 'ann') || '{"customer": 91}')
  || (pg_temp.att(92, 3, 'ann') || '{"customer": 92, "name": "Ben Copy"}')
  || (pg_temp.att(93, 3, 'x') || '{"customer": 93, "name": "Nell Noemail", "email": null}')
  || (pg_temp.att(94, 3, 'cleo') || '{"customer": 94}'));
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...two people with one email address are both on the check-in list, and so is one with none',
  (select array_agg(name order by name) from public.staff_teamup_roster(:'CF_R'))
    = array['Ann Copy', 'Ben Copy', 'Nell Noemail'] and public.spots_taken(:'CF_R', 'field') = 4);
select pg_temp.chk('...Setup names the ones that can''t be connected',
  public.coach_teamup_copy() -> 'alone' = '["Ben Copy", "Nell Noemail"]');
select pg_temp.as_user(null);
select pg_temp.chk('...someone in TeamUp twice under one name and email is one person',
  (select count(distinct customer) = 1 from teamup.customer_numbers where number in (3, 94))
  and pg_temp.spot(:'CF_R', :'CF_C') = 'confirmed');
select pg_temp.chk('...and an account with the shared address waits for an admin',
  (select teamup.shares_address(id) from teamup.customers where email = 'ann.copy@example.test'));
select teamup.merge((select customer from teamup.customer_numbers where number = 91),
  (select customer from teamup.customer_numbers where number = 92));
select pg_temp.chk('...combined by an admin, both numbers are theirs', (select count(*) = 2 from teamup.attendances
  where email = 'ann.copy@example.test') and (select count(distinct customer) = 1 from teamup.customer_numbers
  where number in (91, 92)));
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo') || (pg_temp.att(92, 3, 'ann') || '{"customer": 92, "name": "Ben Copy"}')
  || (pg_temp.att(93, 3, 'nell') || '{"customer": 93, "name": "Nell Noemail"}'));
select pg_temp.chk('...and stay that way', (select count(*) = 1 from teamup.attendances
  where email = 'ann.copy@example.test'));
select pg_temp.chk('...an address added in TeamUp later is theirs',
  (select email = 'nell.copy@example.test' from teamup.customers where name = 'Nell Noemail')
  and exists (select 1 from teamup.attendances where email = 'nell.copy@example.test'));

-- Losing a few signups takes two answers that agree. Losing many takes an admin.
select pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 11, 30) || pg_temp.att(5, 2, 'bo'));
delete from teamup.lost_spots where true;   -- as after a quiet day
select pg_temp.fails('...an answer missing five is asked for again',
  $$select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 5) || pg_temp.crowd(2, 11, 30) || pg_temp.att(5, 2, 'bo'))$$,
  'being asked again', 'service_role');
select pg_temp.chk('...and changes nothing', public.spots_taken(:'CF_P', 'field') = 10);
select pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 5) || pg_temp.crowd(2, 11, 30) || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...a second one like it is believed', public.spots_taken(:'CF_P', 'field') = 5);
select pg_temp.fails('...twenty at once isn''t, however often it comes',
  $$select pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 5) || pg_temp.att(5, 2, 'bo'))$$, 'left out 20 of 26',
  'service_role');
select public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '14 days',
  now() + interval '60 days', to_jsonb(pg_temp.evs()), to_jsonb(pg_temp.crowd(1, 1, 5) || pg_temp.att(5, 2, 'bo')));
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...Setup says so', (public.coach_teamup_copy() -> 'refused' ->> 'lost')::int = 20
  and public.coach_teamup_copy() ->> 'failure' like 'TeamUp left out 20 of 26%');
select public.coach_accept_teamup_copy(public.coach_teamup_copy() -> 'refused' ->> 'key');
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 5) || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...until an admin accepts it', public.spots_taken(:'CF_Q', 'field') = 1);
select pg_temp.fails('...TeamUp''s own count is checked for every practice', $$select pg_temp.copy(array[
  (pg_temp.evs())[1] || '{"taken": 9}'], pg_temp.crowd(1, 1, 4))$$, 'counts 9 signups but listed only 4',
  'service_role');

-- Canceling here while it copies, and the dates it asks for.
update public.settings set teamup_url = 'https://goteamup.com/p/1', teamup_signups_at = null where id = 1;
select pg_temp.chk('...a TeamUp spot is canceled in TeamUp while it copies, whatever the signup setting',
  (select public.teamup_cancel_url(id) is not null from public.signups where user_id = :'CF_B'
    and practice_id = :'CF_Q' and status = 'confirmed'));
update teamup.copy set tried_at = null, worked_at = now() - interval '30 days' where true;
select public.teamup_copy_begin() ->> 'from' as cf_from \gset
select pg_temp.chk('...after a month off, it starts where it stopped',
  
  :'cf_from'::timestamptz between now() - interval '32 days' and now() - interval '30 days');
rollback;
