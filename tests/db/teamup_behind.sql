-- ---- Signing up in the app with TeamUp behind it (20270107390000) ----
begin;
\set TB_ADMIN f9940000-0000-0000-0000-000000000001
\set TB_A f9940000-0000-0000-0000-000000000002
\set TB_B f9940000-0000-0000-0000-000000000003
\set TB_P f9940000-0000-0000-0000-000000000011
select pg_temp.acct(:'TB_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'TB_A', 'Avery', 'Behind', date '1990-01-01');
select pg_temp.acct(:'TB_B', 'Bo', 'Behind', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'TB_ADMIN';
update public.profiles set usaw_number = '7651235' where id = :'TB_A';
update public.profiles set usaw_number = '7651236' where id = :'TB_B';
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'TB_A', :'TB_B']::uuid[]) u on conflict do nothing;
update public.settings set new_account_booking = 'any' where id = 1;
delete from teamup.attendances where starts_at > now() - interval '15 days';
select (public.pacific_today() + 40 + time '05:25') at time zone 'America/Los_Angeles' as tb_at \gset
insert into public.practices (id, title, starts_at, ends_at, opens_at, field_cap, goalie_cap) values
  (:'TB_P', 'MLK Pool', :'tb_at', :'tb_at'::timestamptz + interval '90 minutes', now() - interval '1 day', 2, 1);
\ir teamup_copy_helpers.sql
insert into teamup.customers (email, name, linked_user) values
  ('avery.behind@example.test', 'Avery Behind', :'TB_A');
create function pg_temp.tb_copy(p_attendances jsonb) returns jsonb language sql as $$
  select public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '14 days',
    now() + interval '60 days', (select jsonb_agg(
    jsonb_build_object('id', n, 'class_type', case n when 72 then 'Practice (Goalie)' else 'Practice' end, 'starts_at',
      p.starts_at, 'ends_at', p.ends_at, 'venue', 'MLK Pool', 'cancelled', false, 'max_spots', 20, 'taken', 0,
      'waiting', 0, 'url', 'https://goteamup.com/p/1/e/' || n))
    from public.practices p, generate_series(71, 72) n where p.id = 'f9940000-0000-0000-0000-000000000011'),
    p_attendances) $$;
create function pg_temp.tb_att(p_id int, p_who text, p_customer int, p_status text default 'registered')
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'event', 71, 'customer', p_customer, 'email', p_who || '.behind@example.test',
    'name', initcap(p_who) || ' Behind', 'status', p_status) $$;
create function pg_temp.tb_spot(p_user uuid) returns text language sql as $$
  select string_agg(status::text || case when late_cancel then '/late' else '' end, ' ' order by created_at, status)
  from public.signups where practice_id = 'f9940000-0000-0000-0000-000000000011' and user_id = p_user $$;

select pg_temp.chk('TeamUp behind: everyone signs up here while the setting is off',
  public.teamup_mode(:'TB_A') = 'here');
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.fails('...and it can''t start before the copy works', 'select public.coach_set_teamup_behind(true)',
  'Start the copy');
select public.coach_set_teamup_signups(true, 'https://goteamup.com/p/1-tsunami');
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select public.teamup_copy_begin();
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901)));
select pg_temp.as_user(:'TB_ADMIN');
select public.coach_set_teamup_copy(true, public.coach_teamup_copy() -> 'trial' ->> 'key');
select pg_temp.as_user(null);
select public.teamup_copy_begin();
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901)));
select pg_temp.chk('...with signups in TeamUp, that is where they go', public.teamup_mode(:'TB_A') = 'teamup');
select pg_temp.fails('...and the app doesn''t ask TeamUp for them',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_A', :'TB_P'), 'has changed', 'service_role');
select pg_temp.as_user(:'TB_A');
select pg_temp.fails('...a player can''t turn it on', 'select public.coach_set_teamup_behind(true)', 'Admins only');
select pg_temp.fails('...or ask for a spot without the app''s server',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_A', :'TB_P'), 'permission denied');
select pg_temp.fails('...or say TeamUp gave them one',
  'select public.teamup_ask_answered(gen_random_uuid(), ''done'', 1)', 'permission denied');
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.fails('...a named player needs a person in TeamUp first',
  format('select public.coach_set_teamup_exception(%L, true, true)', :'TB_A'), 'Nobody in TeamUp');
select pg_temp.as_user(null);
update teamup.customers set teamup_id = 900 where linked_user = :'TB_A';
insert into teamup.customer_numbers (number, customer) select n, id from teamup.customers, unnest(array[899, 900]) n
  where linked_user = :'TB_A';
select pg_temp.as_user(:'TB_ADMIN');
select public.coach_set_teamup_exception(:'TB_A', true, true);
select pg_temp.chk('...Setup says which way a named player signs up',
  (select (x ->> 'behind')::boolean from jsonb_array_elements(public.coach_teamup_signups() -> 'here') x
   where x ->> 'id' = :'TB_A'));
select pg_temp.as_user(:'TB_A');
select pg_temp.chk('...one named player signs up in the app, with TeamUp behind it',
  public.my_teamup_mode() = 'behind');
select pg_temp.fails('...who still can''t take a spot TeamUp doesn''t know about',
  format('select public.claim_spot(%L, ''field'')', :'TB_P'), 'in TeamUp');
select pg_temp.as_user(null);
select pg_temp.chk('...nobody else does', public.teamup_mode(:'TB_B') = 'teamup');

savepoint no_number;
delete from teamup.customer_numbers where number in (899, 900);
select pg_temp.chk('...someone TeamUp has no number for is sent there',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') ->> 'why' = 'unknown');
rollback to no_number;
update teamup.events set off_since = now(), off_why = 'gone' where id = 71;
select pg_temp.fails('...a class TeamUp took away can''t be signed up for',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_A', :'TB_P'), 'canceled this class',
  'service_role');
update teamup.events set off_since = null, off_why = null where id = 71;
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
select pg_temp.chk('...the app asks for their spot at that very practice',
  (:'tb_start'::jsonb ->> 'event')::int = 71 and (:'tb_start'::jsonb -> 'customers') = '[900, 899]'
  and :'tb_start'::jsonb ->> 'url' = 'https://goteamup.com/p/1/e/71' and :'tb_start'::jsonb -> 'others' = '[72]');
select pg_temp.chk('...and shows no spot until TeamUp answers', pg_temp.tb_spot(:'TB_A') is null);
select pg_temp.fails('...a second tap waits for the first',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_A', :'TB_P'), 'still waiting', 'service_role');
select public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'no');
select pg_temp.chk('...a no leaves them without one', pg_temp.tb_spot(:'TB_A') is null);
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
select public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'done', 702, false, 'Monthly') as tb_spot \gset
select pg_temp.chk('...a yes gives them the spot', pg_temp.tb_spot(:'TB_A') = 'confirmed'
  and (select from_teamup and paid_via = 'teamup' and id = :'tb_spot' from public.signups where id = :'tb_spot'));
select pg_temp.chk('...once', public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'done', 702)
  = :'tb_spot' and public.spots_taken(:'TB_P', 'field') = 2);
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901)));
select pg_temp.chk('...a copy that began before the answer doesn''t take it away',
  pg_temp.tb_spot(:'TB_A') = 'confirmed');
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901), pg_temp.tb_att(702, 'avery', 900)));
select pg_temp.chk('...and one that has it doesn''t add a second', pg_temp.tb_spot(:'TB_A') = 'confirmed'
  and public.spots_taken(:'TB_P', 'field') = 2);

-- Two spots here and 20 there, so it's full only here.
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.fails('...someone who signs up in TeamUp is invited there',
  format('select public.coach_invite(%L, (select email from public.profiles where id = %L))', :'TB_P', :'TB_B'),
  'invite them there');
select public.coach_set_teamup_behind(true);
select public.coach_invite(:'TB_P', (select email from public.profiles where id = :'TB_B'));
select pg_temp.chk('...Setup counts the spots TeamUp has too, and lists limits that differ',
  (public.coach_teamup_signups() ->> 'there')::int >= 1
  and (select count(*) = 1 from jsonb_array_elements(public.coach_teamup_copy() -> 'limits') x
    where x ->> 'id' = :'TB_P' and x ->> 'role' = 'field' and (x ->> 'here')::int = 2 and (x ->> 'there')::int = 20));
select pg_temp.as_user(null);
update teamup.customers set linked_user = :'TB_B' where email = 'cleo.behind@example.test';
select pg_temp.chk('...on for everyone', public.teamup_mode(:'TB_B') = 'behind'
  and public.teamup_mode(null) = 'teamup');
select pg_temp.fails('...a practice full only here isn''t sent to TeamUp, which would still take them',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_B', :'TB_P'), 'Check back', 'service_role');
update teamup.events set taken = 20 where id = 71;
select pg_temp.chk('...a practice full there sends them to TeamUp''s waitlist',
  public.teamup_signup_start(:'TB_B', :'TB_P', 'field') ->> 'why' = 'full');
update teamup.events set taken = 2, starts_at = starts_at + interval '1 hour' where id = 71;
select pg_temp.chk('...one TeamUp moved isn''t booked at a time they don''t see',
  public.teamup_signup_start(:'TB_B', :'TB_P', 'field') ->> 'why' = 'moved');
update teamup.events set starts_at = starts_at - interval '1 hour' where id = 71;
select pg_temp.fails('...canceling only here is refused', format(
  'select public.cancel_signup_db(%L, %L)', :'tb_spot', :'TB_A'), 'cancel it there', 'service_role');
select pg_temp.fails('...nobody cancels someone else''s', format(
  'select public.teamup_cancel_start(%L, %L)', :'TB_B', :'tb_spot'), 'not found', 'service_role');
select pg_temp.chk('...looking first changes nothing',
  not public.teamup_cancel_start(:'TB_A', :'tb_spot', true) ? 'ask'
  and not exists (select 1 from teamup.asks where wants = 'out'));
-- TeamUp made the class again, and still has them in the old one too.
savepoint again;
insert into teamup.events (id, class_type, starts_at, ends_at, venue, max_spots, url, role, practice_id, off_since,
    off_why) select 70, class_type, starts_at, ends_at, venue, 9, url, role, practice_id, now(), 'gone'
  from teamup.events where id = 71;
update teamup.attendances set event_id = 70 where teamup_id = 702;
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, status, role, practice_id,
    teamup_id, event_id)
  select email, customer_name, starts_at, class_type, venue, status, role, practice_id, 703, 71
  from teamup.attendances where teamup_id = 702;
select pg_temp.chk('...a class made again in TeamUp is the one they cancel',
  (public.teamup_cancel_start(:'TB_A', :'tb_spot', true) ->> 'attendance')::int = 703);
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.chk('...and the only one whose limits are compared', (select count(*) = 1
  from jsonb_array_elements(public.coach_teamup_copy() -> 'limits') x
  where x ->> 'id' = :'TB_P' and x ->> 'role' = 'field'));
select pg_temp.as_user(null);
rollback to again;
insert into teamup.looks (user_id, what, times) values (:'TB_A', 'look', 10)
  on conflict (user_id, what) do update set times = 10;
select pg_temp.fails('...looking over and over has to wait',
  format('select public.teamup_cancel_start(%L, %L, true)', :'TB_A', :'tb_spot'), 'Give it a minute', 'service_role');
select pg_temp.chk('...and doesn''t use up the tries to cancel',
  public.teamup_cancel_start(:'TB_A', :'tb_spot') ? 'ask');
update teamup.asks set answer = 'no', answered_at = clock_timestamp() where wants = 'out' and answer is null;
update teamup.looks set times = 10 where user_id = :'TB_A' and what = 'out';
select pg_temp.fails('...but asking over and over has to wait too',
  format('select public.teamup_cancel_start(%L, %L)', :'TB_A', :'tb_spot'), 'Give it a minute', 'service_role');
delete from teamup.looks;
select public.teamup_cancel_start(:'TB_A', :'tb_spot') as tb_out \gset
select pg_temp.chk('...they keep the spot until TeamUp answers', pg_temp.tb_spot(:'TB_A') = 'confirmed'
  and (:'tb_out'::jsonb ->> 'attendance')::int = 702);
select public.teamup_ask_answered((:'tb_out'::jsonb ->> 'ask')::uuid, 'done', null, true);
select pg_temp.chk('...then it''s canceled, late if TeamUp counts it so', pg_temp.tb_spot(:'TB_A') = 'cancelled/late'
  and (select cancel_reason = 'self' from public.signups where id = :'tb_spot'));
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901), pg_temp.tb_att(702, 'avery', 900)));
select pg_temp.chk('...a copy that began before that doesn''t bring it back',
  pg_temp.tb_spot(:'TB_A') = 'cancelled/late');
-- TeamUp uses the signup's number again. A copy that still has the late cancel doesn't undo the new spot.
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
select pg_temp.chk('...signing up again after a cancel brings the spot back',
  public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'done', 702) is not null);
select pg_temp.tb_copy(jsonb_build_array(pg_temp.tb_att(701, 'cleo', 901),
  pg_temp.tb_att(702, 'avery', 900, 'late cancelled')));
select pg_temp.chk('...and a copy that read the late cancel doesn''t take it away', exists (select 1
  from public.signups where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed'));
-- An admin takes them off here only. TeamUp still has the spot, so signing up again brings it back.
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'coach'
  where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed';
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
select pg_temp.chk('...a spot an admin took off only here comes back, and counts once in TeamUp''s numbers',
  public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'done', 702) is not null
  and (select count(*) = 1 from teamup.attendances where teamup_id = 702));
-- A cancel whose answer comes after they signed up again isn't about the new spot.
insert into teamup.asks (user_id, practice_id, event_id, customer, wants, attendance, asked_at)
  values (:'TB_A', :'TB_P', 71, 900, 'out', 702, clock_timestamp() - interval '1 minute') returning id as tb_old \gset
select public.teamup_ask_answered(:'tb_old', 'done') is not null as tb_kept \gset
select pg_temp.chk('...a cancel answered late leaves a newer spot', :'tb_kept'::boolean
  and exists (select 1 from teamup.attendances where teamup_id = 702 and status = 'registered')
  and (select answer = 'no' from teamup.asks where id = :'tb_old'));
-- Another TeamUp record that may be theirs is looked at too, until an admin says it isn't.
savepoint maybe;
insert into teamup.customers (email, name, teamup_id) values ('avery.other@example.test', 'Avery Behind', 950)
  returning id as tb_other \gset
insert into teamup.customer_numbers (number, customer) values (950, :'tb_other');
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'coach'
  where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed';
savepoint asked;
select pg_temp.chk('...another TeamUp account that may be theirs is looked at',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') -> 'maybe' = '[950]');
select pg_temp.chk('...and Setup asks an admin about them',
  exists (select 1 from teamup.undecided() u where :'tb_other' in (u.a, u.b)));
rollback to asked;
-- A couple who share an address, each with their own account.
update public.practices set field_cap = 20 where id = :'TB_P';
update teamup.customers set name = 'Blair Behind', linked_user = null where id = :'tb_other';
update teamup.customers set linked_user = null where linked_user = :'TB_B';
update teamup.customers set linked_user = :'TB_B' where id = :'tb_other';
insert into teamup.dupe_hints (a, b, reason) select least(id, :'tb_other'), greatest(id, :'tb_other'),
  'they use the same email address in TeamUp' from teamup.customers where linked_user = :'TB_A';
select pg_temp.chk('...someone else with an account here isn''t looked at, also when they share an address',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') -> 'maybe' = '[]');
delete from teamup.customer_numbers where number = 950;
insert into public.signups (practice_id, user_id, role, status) values (:'TB_P', :'TB_B', 'field', 'confirmed')
  on conflict do nothing;
select pg_temp.chk('...and their spot doesn''t keep this one', not (select teamup.stands_for(id, :'TB_P')
  from teamup.customers where linked_user = :'TB_A') and (select teamup.stands_for(:'tb_other', :'TB_P')) is not true);
rollback to asked;
insert into teamup.not_same (a, b) select least(id, :'tb_other'), greatest(id, :'tb_other')
  from teamup.customers where linked_user = :'TB_A';
select pg_temp.chk('...but not once an admin said it''s someone else',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') -> 'maybe' = '[]');
rollback to maybe;
-- Setup lists what named players ran into, and a spot only TeamUp has.
savepoint listed;
insert into teamup.asks (user_id, practice_id, event_id, customer, wants, answer, why)
  values (:'TB_A', :'TB_P', 71, 900, 'in', 'no', 'closed');
select pg_temp.as_user(:'TB_ADMIN');
select public.coach_set_teamup_behind(false);
select pg_temp.chk('...Setup says when TeamUp isn''t taking signups, while named players try it', exists (select 1
  from jsonb_array_elements(public.coach_teamup_signups() -> 'asks') x where x ->> 'why' = 'closed'));
select public.coach_set_teamup_behind(true);
select pg_temp.chk('...and not once it''s on for everyone', not exists (select 1
  from jsonb_array_elements(public.coach_teamup_signups() -> 'asks') x where x ->> 'why' = 'closed'));
select pg_temp.as_user(null);
rollback to listed;
savepoint off_here;
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'coach'
  where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed';
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
update public.practices set cancelled = true where id = :'TB_P';
select pg_temp.chk('...a spot TeamUp gave for a practice canceled here meanwhile isn''t one',
  public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'done', 702) is null);
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.chk('...and Setup lists it', exists (select 1
  from jsonb_array_elements(public.coach_teamup_signups() -> 'asks') x where x ->> 'why' = 'not_here'));
select pg_temp.as_user(null);
rollback to off_here;
-- The copy is turned off while TeamUp takes a spot back: still their own late cancel.
savepoint copy_off;
select id as tb_spot from public.signups
  where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed' \gset
select public.teamup_cancel_start(:'TB_A', :'tb_spot') as tb_out \gset
update teamup.copy set on_at = null where true;
select public.teamup_ask_answered((:'tb_out'::jsonb ->> 'ask')::uuid, 'done', null, true);
select pg_temp.chk('...a late cancel stays theirs when the copy is turned off meanwhile',
  (select late_cancel and cancel_reason = 'self' from public.signups where id = :'tb_spot'));
rollback to copy_off;
-- No clear answer: the next try waits for a copy that began later.
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp()
  where practice_id = :'TB_P' and user_id = :'TB_A' and status = 'confirmed';
select public.teamup_signup_start(:'TB_A', :'TB_P', 'field') as tb_start \gset
select public.teamup_ask_answered((:'tb_start'::jsonb ->> 'ask')::uuid, 'unsure');
select pg_temp.fails('...after an unclear answer, a new try waits for the copy',
  format('select public.teamup_signup_start(%L, %L, ''field'')', :'TB_A', :'TB_P'), 'still checking', 'service_role');
update teamup.copy set read_from = clock_timestamp() where true;
select pg_temp.chk('...and goes ahead once one that began later has worked',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') ? 'ask');
-- An answer that was never saved, then a try that goes nowhere: trying doesn't push the wait back.
update teamup.asks set answered_at = now() - interval '5 minutes' where user_id = :'TB_A';
update teamup.asks set answer = null, answered_at = null, asked_at = clock_timestamp() - interval '2 minutes'
  where id = (select id from teamup.asks where user_id = :'TB_A' order by asked_at desc limit 1);
update teamup.copy set read_from = clock_timestamp() - interval '1 minute' where true;
select pg_temp.as_user(:'TB_ADMIN');
select pg_temp.chk('...Setup lists a request nobody heard back about', exists (select 1
  from jsonb_array_elements(public.coach_teamup_signups() -> 'asks') x
  where x ->> 'id' = :'TB_P' and x ->> 'why' = 'unsure' and x ->> 'name' = 'Avery Behind'));
select pg_temp.as_user(null);
update teamup.copy set read_from = clock_timestamp() - interval '10 seconds' where true;
select pg_temp.chk('...and an old one without an answer doesn''t block a copy that began after it',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'field') ? 'ask');
update teamup.copy set worked_at = now() - interval '2 hours', on_at = now() - interval '3 hours' where true;
select pg_temp.chk('...once the copy has stopped, they''re sent to TeamUp''s page',
  public.teamup_signup_start(:'TB_A', :'TB_P', 'goalie') ->> 'why' = 'not_ready');
select pg_temp.as_user(:'TB_ADMIN');
select public.coach_set_teamup_signups(false);
select public.coach_set_teamup_signups(true, 'https://goteamup.com/p/1-tsunami');
select pg_temp.chk('...after signups were back here, TeamUp isn''t behind everyone again by itself',
  not (select teamup_behind from public.settings where id = 1));
select public.coach_set_teamup_exception(:'TB_A', true);
select pg_temp.as_user(null);
select pg_temp.chk('...a named player can be moved to the app alone', public.teamup_mode(:'TB_A') = 'here'
  and public.teamup_url_for(:'TB_A') is null and public.teamup_mode(:'TB_B') = 'teamup');
rollback;
