-- ---- What the second review of the copy from TeamUp found (20270107347000) ----
begin;
\set CR_ADMIN f9970000-0000-0000-0000-000000000001
\set CR_A f9970000-0000-0000-0000-000000000002
\set CR_B f9970000-0000-0000-0000-000000000003
\set CR_C f9970000-0000-0000-0000-000000000004
\set CR_D f9970000-0000-0000-0000-000000000005
\set CR_1 f9970000-0000-0000-0000-000000000011
\set CR_2 f9970000-0000-0000-0000-000000000012
\set CR_3 f9970000-0000-0000-0000-000000000013
\set CR_PAST f9970000-0000-0000-0000-000000000014
select pg_temp.acct(:'CR_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CR_A', 'Avery', 'Copy', date '1990-01-01');
select pg_temp.acct(:'CR_B', 'Bo', 'Copy', date '1990-01-01');
select pg_temp.acct(:'CR_C', 'Cleo', 'Copy', date '1990-01-01');
select pg_temp.acct(:'CR_D', 'Dee', 'Copy', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CR_ADMIN';
delete from teamup.attendances where true;
delete from teamup.events where true;
update public.practices set cancelled = true where starts_at > now() and not cancelled;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap)
  select ('f9970000-0000-0000-0000-00000000001' || n)::uuid, 'MLK Pool', x.at, x.at + interval '90 minutes', 60, 2
  from generate_series(1, 3) n, lateral (select (public.pacific_today() + 39 + n + time '07:00')
    at time zone 'America/Los_Angeles' as at) x;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap)
  values (:'CR_PAST', 'MLK Pool', now() - interval '3 days', now() - interval '3 days' + interval '90 minutes', 60, 2);
insert into teamup.customers (email, name, linked_user) values ('avery.copy@example.test', 'Avery Copy', :'CR_A'),
  ('bo.copy@example.test', 'Bo Copy', :'CR_B'), ('cleo.copy@example.test', 'Cleo Copy', :'CR_C');
\ir teamup_copy_helpers.sql
create function pg_temp.evs(p_more jsonb default '{}') returns jsonb[] language sql security definer as $$
  select array_agg(pg_temp.ev(n, (select starts_at::text from public.practices
    where id = ('f9970000-0000-0000-0000-00000000001' || n)::uuid), p_more)) from generate_series(1, 4) n $$;
create function pg_temp.crowd(p_event int, p_from int, p_to int) returns jsonb[] language sql as $$
  select coalesce(array_agg(pg_temp.att(1000 * p_event + n, p_event, 'p' || n)
    || jsonb_build_object('customer', 5000 + n)), '{}') from generate_series(p_from, p_to) n $$;
create function pg_temp.shown() returns jsonb language plpgsql security definer as $$
declare r jsonb; begin
  perform pg_temp.as_user('f9970000-0000-0000-0000-000000000001');
  r := public.coach_teamup_copy();
  perform pg_temp.as_user(null);
  return r; end $$;
-- An answer that is refused, and what it said.
create function pg_temp.refused(p_events jsonb[], p_attendances jsonb[]) returns text language plpgsql
security definer as $$
begin
  update teamup.copy set tried_at = coalesce(tried_at, now()) where true;
  return public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '14 days',
    now() + interval '60 days', to_jsonb(p_events), to_jsonb(p_attendances)) ->> 'refused';
end $$;
-- Starts it over from nothing but what is here.
create function pg_temp.fresh_start(p_events jsonb[], p_attendances jsonb[]) returns jsonb language plpgsql
security definer as $$
declare saw jsonb;
begin
  perform pg_temp.as_user('f9970000-0000-0000-0000-000000000001');
  perform public.coach_set_teamup_copy(false);
  saw := pg_temp.start_copy(p_events, p_attendances);
  perform pg_temp.as_user(null);
  perform pg_temp.copy(p_events, p_attendances);
  return saw;
end $$;
grant execute on all functions in schema pg_temp to public;

-- What the last report left: 25 people without accounts at the first practice, and six at a past one.
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id, role)
  select 'p' || n || '.copy@example.test', 'P' || n || ' Copy', pr.starts_at, 'Practice',
    case when pr.id = :'CR_1' then 'registered' else 'attended' end, pr.id, 'field'
  from public.practices pr, generate_series(1, 25) n where pr.id = :'CR_1' or (pr.id = :'CR_PAST' and n <= 6);
insert into teamup.customers (email, name)
  select 'p' || n || '.copy@example.test', 'P' || n || ' Copy' from generate_series(1, 25) n;

-- L1, L5: the check lists everyone who would lose a place, with or without an account, and Start is for what it showed.
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_teamup_address('https://goteamup.com/p/1');
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 2));
select pg_temp.shown() -> 'trial' as cr_trial \gset
select pg_temp.chk('TeamUp copy review: a check says how many places are lost, and whose',
  (:'cr_trial'::jsonb ->> 'lost')::int = 23 and (:'cr_trial'::jsonb ->> 'total')::int = 25
  and jsonb_array_length(:'cr_trial'::jsonb -> 'gone') = 23 and (:'cr_trial'::jsonb ->> 'big')::boolean
  and :'cr_trial'::jsonb -> 'gone' -> 0 ->> 'name' = 'P10 Copy'
  and :'cr_trial'::jsonb -> 'gone' -> 0 ->> 'id' = :'CR_1');
select pg_temp.as_user(:'CR_ADMIN');
select pg_temp.fails('...starting takes the check that was on the screen',
  'select public.coach_set_teamup_copy(true, ''older'')', 'newer check');
select pg_temp.as_user(null);
update public.settings set teamup_url = null where id = 1;
select pg_temp.as_user(:'CR_ADMIN');
select pg_temp.fails('...and an address to cancel at', format('select public.coach_set_teamup_copy(true, %L)',
  :'cr_trial'::jsonb ->> 'key'), 'Save Tsunami''s page');
select public.coach_set_teamup_address('https://goteamup.com/p/1');
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25));
select pg_temp.shown() -> 'trial' ->> 'key' as cr_key \gset
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_teamup_copy(true, :'cr_key');
select pg_temp.as_user(null);

-- L2: what already happened stays. A copied signup for the same person and practice takes a report's place.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25) || pg_temp.att(4001, 4, 'p1', 'attended'));
select pg_temp.chk('...past practices TeamUp leaves out stay', (select count(*) = 6 from teamup.attendances
  where practice_id = :'CR_PAST') and (select count(*) = 1 from teamup.attendances where practice_id = :'CR_PAST'
  and email = 'p1.copy@example.test' and teamup_id = 4001));
select pg_temp.chk('...and Setup lists them', jsonb_array_length(pg_temp.shown() -> 'kept') = 5);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25));
select pg_temp.chk('...copied ones too', (select count(*) = 6 from teamup.attendances where practice_id = :'CR_PAST'));
select pg_temp.copy(array[pg_temp.ev(4, (select starts_at::text from public.practices where id = :'CR_PAST'),
  '{"taken": 20}')] || (pg_temp.evs())[1:3], pg_temp.crowd(1, 1, 25));
select pg_temp.chk('...a past class with nobody listed isn''t a count to accept',
  (select short_ok = '{}' and failure is null from teamup.copy));

-- L3: many practices canceled at once wait for an admin.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
select pg_temp.fails('...three practices canceled at once aren''t believed', $$select pg_temp.twice(
  pg_temp.evs('{"cancelled": true}'), '{}')$$, 'canceled 3 practices', 'service_role');
select pg_temp.refused(pg_temp.evs('{"cancelled": true}'), '{}');
update teamup.events set cancelled_since = cancelled_since - interval '30 minutes' where not cancelled;
select pg_temp.refused(pg_temp.evs('{"cancelled": true}'), '{}');
select pg_temp.shown() -> 'refused' as cr_off \gset
select pg_temp.chk('...Setup says which, and with how many people', jsonb_array_length(:'cr_off'::jsonb -> 'off') = 3
  and (:'cr_off'::jsonb -> 'off' -> 0 ->> 'people')::int = 25 and not exists (select 1 from public.practices
    where id in (:'CR_1', :'CR_2', :'CR_3') and cancelled));
savepoint cr_accept;
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_accept_teamup_copy(:'cr_off'::jsonb ->> 'key');
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs('{"cancelled": true}'), '{}');
select pg_temp.chk('...accepted, they''re canceled', (select count(*) = 3 from public.practices
  where id in (:'CR_1', :'CR_2', :'CR_3') and cancelled));
rollback to cr_accept;
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
select pg_temp.chk('...and a normal answer forgets it', (select bool_and(cancelled_since is null) from teamup.events)
  and pg_temp.shown() -> 'refused' = 'null');

savepoint cr_check;
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_teamup_copy(false);
select pg_temp.chk('...a check says which practices it would cancel', jsonb_array_length(pg_temp.start_copy(
  pg_temp.evs('{"cancelled": true}'), '{}') -> 'off') = 3);
rollback to cr_check;

-- L5: accepting takes only the list that was shown.
select pg_temp.refused(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
select pg_temp.shown() -> 'refused' as cr_seen \gset
select pg_temp.chk('...Setup names the people an answer left out', (:'cr_seen'::jsonb ->> 'lost')::int = 15
  and jsonb_array_length(:'cr_seen'::jsonb -> 'gone') = 15);
select pg_temp.refused(pg_temp.evs(), pg_temp.crowd(1, 1, 1));
select pg_temp.as_user(:'CR_ADMIN');
select pg_temp.fails('...a newer, longer list isn''t accepted by a button that showed fifteen', format(
  'select public.coach_accept_teamup_copy(%L)', :'cr_seen'::jsonb ->> 'key'), 'list changed');
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 25) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));

-- L6, L7: a class renamed, a practice that empties, and a list that shrinks a little at a time.
select pg_temp.chk('...a class renamed to something else isn''t twenty-five people leaving', pg_temp.refused(
  array[(pg_temp.evs())[1] || '{"class_type": "Water polo"}'] || (pg_temp.evs())[2:4],
  pg_temp.crowd(1, 1, 25) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5)) like '%names don''t say practice%'
  and public.spots_taken(:'CR_1', 'field') = 25);
select pg_temp.chk('...a practice that empties waits for an admin, however small', pg_temp.refused(pg_temp.evs(),
  pg_temp.crowd(1, 1, 25) || pg_temp.crowd(3, 1, 5)) like '%a whole practice%'
  and (pg_temp.shown() -> 'refused' ->> 'big')::boolean and public.spots_taken(:'CR_2', 'field') = 5);
do $$
declare n int := 25;
begin
  while n > 5 loop
    n := n - 2;
    exit when pg_temp.refused(pg_temp.evs(), pg_temp.crowd(1, 1, n) || pg_temp.crowd(2, 1, 5)
      || pg_temp.crowd(3, 1, 5)) is not null;
  end loop;
end $$;
select pg_temp.chk('...two fewer each time is noticed before most are gone',
  public.spots_taken(:'CR_1', 'field') = 17 and (select failure like '%in a day%' from teamup.copy));
select pg_temp.chk('...someone who canceled late there isn''t counted as left out', pg_temp.refused(pg_temp.evs(),
  pg_temp.crowd(1, 1, 16) || (pg_temp.att(1017, 1, 'p17', 'late cancelled') || '{"customer": 5017}')
  || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5)) is null);
select pg_temp.chk('...and gives up their spot', public.spots_taken(:'CR_1', 'field') = 16);

-- L4: the field class is canceled, and later the goalie class.
select pg_temp.fresh_start((pg_temp.evs())[1:4] || pg_temp.ev(6, (select starts_at::text from public.practices
    where id = :'CR_1'), '{"class_type": "Practice (Goalie)"}'),
  pg_temp.crowd(1, 1, 16) || pg_temp.crowd(2, 1, 25) || pg_temp.att(61, 1, 'bo') || pg_temp.att(62, 6, 'cleo'));
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CR_B', 'https://push.example.test/cr', 'x', 'x');
select pg_temp.twice(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4]
  || pg_temp.ev(6, (select starts_at::text from public.practices where id = :'CR_1'),
    '{"class_type": "Practice (Goalie)"}'), pg_temp.crowd(2, 1, 25) || pg_temp.att(62, 6, 'cleo'));
select pg_temp.chk('...a canceled field class isn''t its players leaving', public.spots_taken(:'CR_1', 'field') = 0
  and pg_temp.spot(:'CR_1', :'CR_B') = 'cancelled/practice_cancelled'
  and pg_temp.spot(:'CR_1', :'CR_C') = 'confirmed');
select pg_temp.chk('...and they''re told', exists (select 1 from public.push_outbox where user_id = :'CR_B'
  and kind = 'practice_cancelled' and practice_id = :'CR_1'));
-- A refused answer doesn't start a canceled class's wait over.
select pg_temp.refused((pg_temp.evs())[1:4] || pg_temp.ev(6, (select starts_at::text from public.practices
  where id = :'CR_1'), '{"class_type": "Practice (Goalie)", "cancelled": true}'), pg_temp.crowd(2, 1, 2));
select pg_temp.chk('...when it was first seen canceled is kept through a refused answer',
  (select cancelled_since is not null and not cancelled from teamup.events where id = 6));

-- L8: a class replaced twenty minutes later, over several copies, is still the practice.
select pg_temp.fresh_start(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 25));
do $$
begin
  for n in 1..5 loop
    perform pg_temp.copy(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4],
      pg_temp.crowd(2, 1, 25));
    update teamup.events set cancelled_since = cancelled_since - interval '2 minutes' where true;
  end loop;
end $$;
select pg_temp.chk('...a canceled class waits for the one that replaces it',
  (select not cancelled from public.practices where id = :'CR_1') and public.spots_taken(:'CR_1', 'field') = 10);

-- L9: more people than one copy handles. Nobody hears about old spots until everyone is up to date.
do $$
begin
  for n in 1..70 loop
    perform pg_temp.acct(('f9971000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
      'Q' || n, 'Copy', date '1990-01-01');
    insert into teamup.customers (email, name, linked_user) values ('q' || n || '.copy@example.test',
      'Q' || n || ' Copy',
      ('f9971000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid);
  end loop;
end $$;
update public.settings set teamup_signups_at = null where id = 1;
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup)
  select :'CR_3', ('f9971000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'field', 'confirmed', 'teamup', true
  from generate_series(1, 62) n;
insert into public.signups (practice_id, user_id, role, status) values (:'CR_3', :'CR_D', 'field', 'waitlist');
update public.practices set field_cap = 61 where id = :'CR_3';
select count(*) as cr_mail from public.email_outbox \gset
select pg_temp.fresh_start(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 25)
  || (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 10) n));
select pg_temp.chk('...the first sixty people are brought up to date quietly',
  (select quiet from teamup.copy) and (select count(*) = :cr_mail from public.email_outbox)
  and pg_temp.spot(:'CR_3', :'CR_D') = 'waitlist');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 25)
  || (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 10) n));
select pg_temp.chk('...and then a spot that opened goes to the waitlist', (select not quiet from teamup.copy)
  and pg_temp.spot(:'CR_3', :'CR_D') <> 'waitlist');

-- L10: what the cancel button opens exists while it copies.
select pg_temp.chk('...a copied spot is canceled in TeamUp', (select public.teamup_cancel_url(s.id) is not null
  from public.signups s where s.from_teamup and s.status = 'confirmed' and s.practice_id = :'CR_3' limit 1));

-- L12: an accepted count is for those classes only.
select pg_temp.refused(array[(pg_temp.evs())[1] || '{"taken": 30}'] || (pg_temp.evs())[2:4], pg_temp.crowd(1, 1, 10)
  || pg_temp.crowd(2, 1, 25) || (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 10) n));
select pg_temp.shown() -> 'refused' ->> 'key' as cr_key \gset
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_accept_teamup_copy(:'cr_key');
select pg_temp.as_user(null);
select pg_temp.chk('...a second class with too few listed is a new question', pg_temp.refused(
  array[(pg_temp.evs())[1] || '{"taken": 30}', (pg_temp.evs())[2], (pg_temp.evs())[3] || '{"taken": 30}'],
  pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 25)
  || (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 10) n)) like 'TeamUp counts%'
  and (select short_ok = '{1}' from teamup.copy));

-- W1 to W4: who is who. Each part starts from records the last report made.
delete from teamup.attendances where true;
delete from teamup.events where true;
delete from public.signups where practice_id in (:'CR_1', :'CR_2', :'CR_3');
delete from teamup.customer_numbers where true;
insert into teamup.customers (email, name) values ('shared.copy@example.test', 'Sam Shared');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id, role)
  select 'avery.copy@example.test', 'Avery Copy', starts_at, 'Practice', 'registered', id, 'field'
  from public.practices where id = :'CR_1';
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup)
  values (:'CR_1', :'CR_A', 'field', 'confirmed', 'teamup', true);
-- Ben uses Avery's address, and comes first. Sam's address has someone else first too. Bo's address changed.
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup)
  values (:'CR_2', :'CR_B', 'field', 'confirmed', 'teamup', true);
select pg_temp.fresh_start(pg_temp.evs(), array[
  pg_temp.att(701, 2, 'avery') || '{"customer": 701, "name": "Ben Other"}',
  pg_temp.att(702, 1, 'avery') || '{"customer": 702}',
  pg_temp.att(703, 1, 'shared') || '{"customer": 703, "name": "Pat Shared"}',
  pg_temp.att(704, 2, 'newbo') || '{"customer": 704, "name": "Bo Copy"}']) as cr_who \gset
select pg_temp.chk('...on a shared address, each number goes to the record with its name',
  (select c.name = 'Ben Other' and c.linked_user is null from teamup.customer_numbers k
    join teamup.customers c on c.id = k.customer where k.number = 701)
  and (select c.linked_user = :'CR_A' from teamup.customer_numbers k join teamup.customers c on c.id = k.customer
    where k.number = 702)
  and pg_temp.spot(:'CR_1', :'CR_A') = 'confirmed' and pg_temp.spot(:'CR_2', :'CR_A') is null);
select pg_temp.chk('...someone who comes alone on another''s address doesn''t get their record',
  (select c.name = 'Pat Shared' from teamup.customer_numbers k join teamup.customers c on c.id = k.customer
    where k.number = 703));
select pg_temp.chk('...a changed address doesn''t cancel the spot they have',
  pg_temp.spot(:'CR_2', :'CR_B') = 'confirmed' and (:'cr_who'::jsonb ->> 'same')::int >= 1);
select pg_temp.chk('...Setup says who is probably the same person, and whose address is shared',
  pg_temp.shown() -> 'same' @> '[{"name": "Bo Copy"}]'
  and pg_temp.shown() -> 'shared' = '[{"name": "Sam Shared", "email": "shared.copy@example.test"}]');
select pg_temp.acct('f9970000-0000-0000-0000-000000000006', 'Sam', 'Shared', date '1990-01-01');
update auth.users set email = 'shared.copy@example.test', email_confirmed_at = now()
  where id = 'f9970000-0000-0000-0000-000000000006';
select pg_temp.chk('...so a new account with it waits for an admin',
  (select linked_user is null and not no_auto_link from teamup.customers where email = 'shared.copy@example.test'));
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_teamup_merge((select id from teamup.customers where email = 'shared.copy@example.test'),
  (select customer from teamup.customer_numbers where number = 703));
select public.coach_teamup_merge((select id from teamup.customers where email = 'bo.copy@example.test'),
  (select customer from teamup.customer_numbers where number = 704));
select pg_temp.as_user(null);
select pg_temp.chk('...combined, the account connects and nothing is left to ask',
  (select linked_user = 'f9970000-0000-0000-0000-000000000006' from teamup.customers
    where email = 'shared.copy@example.test') and pg_temp.shown() -> 'shared' = '[]'
  and pg_temp.shown() -> 'same' = '[]' and pg_temp.spot(:'CR_2', :'CR_B') = 'confirmed');
-- A later change of address, and an account made with the new one.
select pg_temp.copy(pg_temp.evs(), array[pg_temp.att(701, 2, 'avery') || '{"customer": 701, "name": "Ben Other"}',
  pg_temp.att(702, 1, 'avery') || '{"customer": 702}', pg_temp.att(705, 1, 'dee'),
  pg_temp.att(704, 2, 'newbo') || '{"customer": 704, "name": "Bo Copy"}']);
select pg_temp.copy(pg_temp.evs(), array[pg_temp.att(701, 2, 'avery') || '{"customer": 701, "name": "Ben Other"}',
  pg_temp.att(702, 1, 'avery') || '{"customer": 702}', pg_temp.att(705, 1, 'newdee') || '{"name": "Dee Copy"}',
  pg_temp.att(704, 2, 'newbo') || '{"customer": 704, "name": "Bo Copy"}']);
update auth.users set email = 'newdee.copy@example.test', email_confirmed_at = now() where id = :'CR_D';
select pg_temp.chk('...an address changed in TeamUp connects the account made with the new one',
  (select linked_user = :'CR_D' from teamup.customers where email = 'dee.copy@example.test'));

-- W5, W6, W7: people without an address of their own.
select id as cr_ben from teamup.customers where name = 'Ben Other' \gset
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, teamup_id, role, practice_id)
  select 'teamup:701', 'Ben Other', starts_at, 'Practice', 'attended', 7999, 'field', id
  from public.practices where id = :'CR_PAST';
select pg_temp.as_user(:'CR_ADMIN');
select pg_temp.chk('...their history is there', jsonb_array_length(public.coach_teamup_history(:'cr_ben')
  -> 'sessions') = 2);
select pg_temp.as_user(null);
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_teamup_import('attendances', jsonb_build_array(jsonb_build_object(
  'Email', 'avery.copy@example.test',
  'Customer', 'Ben Other', 'Class Type', 'Practice', 'Status', 'Attended', 'Event Starts At',
  (select starts_at::text from public.practices where id = :'CR_PAST'))), true);
select pg_temp.as_user(null);
select pg_temp.chk('...a report doesn''t file their past practices under someone else',
  exists (select 1 from teamup.attendances where teamup_id = 7999 and email = 'teamup:701')
  and not exists (select 1 from teamup.attendances where email = 'avery.copy@example.test'
    and practice_id = :'CR_PAST'));
select teamup.set_email(:'cr_ben', 'ben.copy@example.test');
select pg_temp.chk('...an address added here brings their practices along', (select count(*) > 0
  from teamup.attendances where email = 'ben.copy@example.test')
  and not exists (select 1 from teamup.attendances where email = 'teamup:701'));

-- W3: a closed account stays closed, whatever address TeamUp has now, and its old address can be someone else's.
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self'
  where user_id = :'CR_B' and status = 'confirmed';
select public.close_account(:'CR_B');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.att(701, 2, 'ben') || '{"customer": 701, "name": "Ben Other"}',
  pg_temp.att(702, 1, 'avery') || '{"customer": 702}',
  pg_temp.att(704, 2, 'later') || '{"customer": 704, "name": "Bo Copy"}',
  pg_temp.att(709, 2, 'bo') || '{"customer": 709, "name": "Nia Next"}']);
select pg_temp.chk('...someone who closed their account doesn''t come back under a new address',
  not exists (select 1 from teamup.customers where name = 'Bo Copy')
  and not exists (select 1 from teamup.attendances where teamup_id = 704));
select pg_temp.chk('...but someone new on their old address is there',
  (select c.name = 'Nia Next' and c.email is null from teamup.customer_numbers k
    join teamup.customers c on c.id = k.customer where k.number = 709));

-- L11 and W8: canceled here before, and two classes for one practice.
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self'
  where practice_id = :'CR_1' and user_id = :'CR_A' and status = 'confirmed';
select pg_temp.fresh_start(pg_temp.evs() || pg_temp.ev(9, (select starts_at::text from public.practices
    where id = :'CR_2')), array[pg_temp.att(702, 1, 'avery') || '{"customer": 702}', pg_temp.att(711, 2, 'p1'),
  pg_temp.att(712, 9, 'cleo')]) as cr_last \gset
select pg_temp.chk('...a spot canceled here and still held in TeamUp is listed', :'cr_last'::jsonb -> 'gave_up' -> 0
  ->> 'name' = 'Avery Copy' and (:'cr_last'::jsonb ->> 'missing')::int = 1);

-- W9: a check nobody answers.
select pg_temp.as_user(:'CR_ADMIN');
select public.coach_set_teamup_copy(false);
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.chk('...a check says when it''s waiting', (pg_temp.shown() ->> 'checking')::boolean);
update teamup.copy set trial_at = now() - interval '11 minutes' where true;
select pg_temp.chk('...and when it isn''t coming', not (pg_temp.shown() ->> 'checking')::boolean
  and (pg_temp.shown() ->> 'stuck')::boolean);
rollback;
