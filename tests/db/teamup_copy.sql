-- ---- The copy from TeamUp (20270107270000) ----
begin;
\set TC_ADMIN f9930000-0000-0000-0000-000000000001
\set TC_A f9930000-0000-0000-0000-000000000002
\set TC_B f9930000-0000-0000-0000-000000000003
\set TC_P f9930000-0000-0000-0000-000000000011
\set TC_Q f9930000-0000-0000-0000-000000000012
select pg_temp.acct(:'TC_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'TC_A', 'Avery', 'Copy', date '1990-01-01');
select pg_temp.acct(:'TC_B', 'Bo', 'Copy', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'TC_ADMIN';
delete from teamup.attendances where starts_at > now() - interval '15 days';
-- Two practices at hours no other test uses, 40 and 41 days out.
select (public.pacific_today() + 40 + time '05:15') at time zone 'America/Los_Angeles' as tc_p_at,
  (public.pacific_today() + 41 + time '05:15') at time zone 'America/Los_Angeles' as tc_q_at,
  (public.pacific_today() + 42 + time '05:15') at time zone 'America/Los_Angeles' as tc_new_at \gset
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap) values
  (:'TC_P', 'MLK Pool', :'tc_p_at', :'tc_p_at'::timestamptz + interval '90 minutes', 9, 2),
  (:'TC_Q', 'MLK Pool', :'tc_q_at', :'tc_q_at'::timestamptz + interval '90 minutes', 9, 2);
insert into teamup.customers (email, name, linked_user) values
  ('avery.copy@example.test', 'Avery Copy', :'TC_A'), ('bo.copy@example.test', 'Bo Copy', :'TC_B');

create function pg_temp.ev(p_id int, p_at text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'class_type', 'Practice', 'starts_at', p_at, 'ends_at',
    p_at::timestamptz + interval '90 minutes', 'venue', 'MLK Pool', 'cancelled', false, 'max_spots', 20, 'taken', 1,
    'waiting', 0, 'url', 'https://goteamup.com/p/1/e/' || p_id) || p_more $$;
create function pg_temp.att(p_id int, p_event int, p_who text, p_status text default 'registered',
  p_place int default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'event', p_event, 'customer', p_id, 'email', p_who || '.copy@example.test',
    'name', initcap(p_who) || ' Copy', 'status', p_status, 'place', p_place) $$;
create function pg_temp.copy(p_events jsonb[], p_attendances jsonb[]) returns jsonb language sql as $$
  select public.teamup_copy_apply(now() - interval '14 days', now() + interval '60 days', to_jsonb(p_events),
    to_jsonb(p_attendances)) $$;
create function pg_temp.spot(p_practice uuid, p_user uuid) returns text language sql as $$
  select string_agg(status::text || coalesce('/' || cancel_reason, '')
    || case when late_cancel then '/late' else '' end,
    ' ' order by (status = 'cancelled') desc)
  from public.signups where practice_id = p_practice and user_id = p_user $$;

grant execute on function pg_temp.copy(jsonb[], jsonb[]), pg_temp.ev(int, text, jsonb),
  pg_temp.att(int, int, text, text, int) to public;

select pg_temp.chk('TeamUp copy: off to begin with, and then nothing is asked or stored',
  public.teamup_copy_begin() is null and public.request_teamup_copy() is null
  and pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at')], '{}') is null and not exists (select 1 from teamup.events));
select pg_temp.as_user(:'TC_A');
select pg_temp.fails('...only an admin turns it on', 'select public.coach_set_teamup_copy(true)', 'Admins only');
select pg_temp.fails('...or sees how it is doing', 'select public.coach_teamup_copy()', 'Admins only');
select pg_temp.fails('...or adds practices from it', 'select public.coach_add_teamup_practices()', 'Admins only');
select pg_temp.fails('...and players cannot hand it rows',
  'select public.teamup_copy_apply(now(), now(), ''[]'', ''[]'')', 'permission denied');
select pg_temp.as_user(:'TC_ADMIN');
select public.coach_set_teamup_copy(true);
select pg_temp.as_user(null);
select pg_temp.chk('...on, it says which dates to ask for', public.teamup_copy_begin() ? 'from');
select pg_temp.chk('...and one just begun isn''t begun again', public.teamup_copy_begin() is null);

-- A canceled spot from before the copy stays canceled; an uploaded report's rows give way to the copy's.
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup, cancelled_at, cancel_reason)
  values (:'TC_Q', :'TC_A', 'field', 'cancelled', 'teamup', true, now() - interval '1 day', 'coach');
insert into teamup.attendances (email, customer_name, starts_at, class_type, status)
  values ('bo.copy@example.test', 'Bo Copy', :'tc_p_at', 'Practice', 'registered');
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at'), pg_temp.ev(2, :'tc_q_at'),
    pg_temp.ev(3, :'tc_new_at', '{"url": "javascript:alert(1)"}'),
    pg_temp.ev(4, :'tc_p_at', '{"class_type": "Practice (Goalie)", "max_spots": 1}')],
  array[pg_temp.att(11, 1, 'avery'), pg_temp.att(12, 2, 'avery'), pg_temp.att(13, 1, 'cleo'),
    pg_temp.att(14, 4, 'bo', 'waitlisted', 3)]);
select pg_temp.chk('...a TeamUp signup becomes a spot here', pg_temp.spot(:'TC_P', :'TC_A') = 'confirmed');
select pg_temp.chk('...one canceled here before the copy began stays canceled',
  pg_temp.spot(:'TC_Q', :'TC_A') = 'cancelled/coach');
select pg_temp.chk('...someone without an account counts too', public.spots_taken(:'TC_P', 'field') = 2);
select pg_temp.chk('...the report''s row for those dates is gone', pg_temp.spot(:'TC_P', :'TC_B') is null
  and not exists (select 1 from teamup.attendances where email = 'bo.copy@example.test'));
select pg_temp.as_user(:'TC_B');
select pg_temp.chk('...a player sees their place on TeamUp''s waitlist, and the page for that practice',
  exists (select 1 from public.teamup_practices() where practice_id = :'TC_P' and role = 'goalie' and is_full
    and on_waitlist and my_place = 3 and url = 'https://goteamup.com/p/1/e/4'));
select pg_temp.as_user(:'TC_A');
select pg_temp.chk('...and nobody else''s place',
  not exists (select 1 from public.teamup_practices() where on_waitlist));
select pg_temp.as_user(:'TC_ADMIN');
select pg_temp.chk('...Setup lists the practice that isn''t here',
  jsonb_array_length(public.coach_teamup_copy() -> 'missing') = 1
  and (public.coach_teamup_copy() ->> 'working')::boolean);
select pg_temp.chk('...an address that isn''t TeamUp''s is left out',
  (select url is null from teamup.events where id = 3));
select pg_temp.chk('...an admin adds it', public.coach_add_teamup_practices() = 1);
select pg_temp.chk('...once, with TeamUp''s limit', public.coach_add_teamup_practices() = 0
  and (select field_cap = 20 from public.practices where starts_at = :'tc_new_at' and not cancelled));
select pg_temp.as_user(null);

-- Canceling in TeamUp, late canceling, and signing up again.
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at'), pg_temp.ev(2, :'tc_q_at')], array[pg_temp.att(12, 2, 'avery')]);
select pg_temp.chk('...canceling in TeamUp cancels here', pg_temp.spot(:'TC_P', :'TC_A') = 'cancelled/self');
update public.signups set cancelled_at = now() - interval '1 minute' where practice_id = :'TC_P' and user_id = :'TC_A';
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at'), pg_temp.ev(2, :'tc_q_at')],
  array[pg_temp.att(12, 2, 'avery'), pg_temp.att(21, 1, 'avery')]);
select pg_temp.chk('...signing up again in TeamUp gives the spot back',
  pg_temp.spot(:'TC_P', :'TC_A') = 'cancelled/self confirmed');
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at'), pg_temp.ev(2, :'tc_q_at')],
  array[pg_temp.att(12, 2, 'avery'), pg_temp.att(21, 1, 'avery', 'late cancelled')]);
select pg_temp.chk('...a late cancel there is one here',
  (select count(*) = 1 from public.signups where practice_id = :'TC_P' and user_id = :'TC_A' and late_cancel));

-- An answer with most of it missing changes nothing.
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at')],
  (select array_agg(pg_temp.att(100 + n, 1, 'p' || n)) from generate_series(1, 20) n));
select pg_temp.fails('...an answer that leaves out most signups is refused', format(
  'select pg_temp.copy(array[pg_temp.ev(1, %L)], array[pg_temp.att(101, 1, ''p1'')])', :'tc_p_at'),
  'left out 19 of 20', 'service_role');
select pg_temp.fails('...and so is one with no practices', 'select pg_temp.copy(''{}'', ''{}'')', 'left out',
  'service_role');
select pg_temp.fails('...or a signup for a practice it didn''t list', format(
  'select pg_temp.copy(array[pg_temp.ev(1, %L)], array[pg_temp.att(101, 9, ''p1'')])', :'tc_p_at'), 'did not list',
  'service_role');
select pg_temp.chk('...so everyone keeps their spot', public.spots_taken(:'TC_P', 'field') = 20);

-- A practice from a TeamUp pack that is used here stays used after the next copy or upload (issue 432).
insert into teamup.memberships (email, customer_name, membership, type, status, start_date)
  values ('bo.copy@example.test', 'Bo Copy', '5 Pack', 'pack', 'active', public.pacific_today() - 3);
select teamup.apply(id, linked_user) from teamup.customers where email = 'bo.copy@example.test';
select id as tc_pack from public.credits where user_id = :'TC_B' \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
  values (:'TC_Q', :'TC_B', 'field', 'confirmed', 'credit', :'tc_pack');
select teamup.apply(id, linked_user) from teamup.customers where email = 'bo.copy@example.test';
select pg_temp.chk('...a pack practice used here isn''t given back', public.credits_left(:'tc_pack') = 4);
delete from public.signups where practice_id = :'TC_Q' and user_id = :'TC_B';

-- A newer copy wins over an uploaded report; once the copy has stopped, the report replaces it.
insert into teamup.attendances (email, starts_at, class_type, status)
  values ('late.copy@example.test', :'tc_p_at', 'Practice', 'registered');
select pg_temp.chk('...a report doesn''t add to the copied dates',
  not exists (select 1 from teamup.attendances where email = 'late.copy@example.test'));
update teamup.copy set worked_at = now() - interval '2 hours', on_at = now() - interval '3 hours' where true;
select pg_temp.chk('...a copy that has stopped is a problem admins hear about', 'teamup' = any (public.app_problems()));
select pg_temp.as_user(:'TC_A');
select pg_temp.chk('...and its counts and links aren''t shown', not exists (select 1 from public.teamup_practices()));
select pg_temp.as_user(null);
insert into teamup.attendances (email, starts_at, class_type, status)
  values ('late.copy@example.test', :'tc_p_at', 'Practice', 'registered');
select pg_temp.chk('...and then a report counts again',
  exists (select 1 from teamup.attendances where email = 'late.copy@example.test'));

-- A practice canceled in TeamUp is canceled here, unless someone booked it here.
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at'), pg_temp.ev(2, :'tc_q_at')],
  (select array_agg(pg_temp.att(100 + n, 1, 'p' || n)) from generate_series(1, 20) n));
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'TC_Q', :'TC_B', 'field', 'confirmed', 'free');
select pg_temp.copy(array[pg_temp.ev(1, :'tc_p_at', '{"cancelled": true}'),
    pg_temp.ev(2, :'tc_q_at', '{"cancelled": true}')],
  (select array_agg(pg_temp.att(100 + n, 1, 'p' || n)) from generate_series(1, 20) n));
select pg_temp.chk('...a practice canceled in TeamUp is canceled here',
  (select cancelled from public.practices where id = :'TC_P'));
select pg_temp.chk('...but not when someone booked it here',
  (select not cancelled from public.practices where id = :'TC_Q'));
select pg_temp.as_user(:'TC_ADMIN');
select pg_temp.chk('...so an admin is asked to', public.coach_teamup_copy() -> 'cancel' -> 0 ->> 'id' = :'TC_Q');
select public.coach_set_teamup_copy(false);
select pg_temp.as_user(null);
select pg_temp.chk('...off again, it stops and is no problem', public.teamup_copy_begin() is null
  and not 'teamup' = any (public.app_problems()));
rollback;
