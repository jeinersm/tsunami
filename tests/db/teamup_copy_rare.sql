-- ---- Rarer things in the copy from TeamUp: closed accounts, new names, replaced classes (20270107380000) ----
begin;
\ir teamup_copy_start.sql
create function pg_temp.as_who(p_id int, p_event int, p_num text, p_email text, p_name text,
  p_status text default 'registered') returns jsonb language sql as $$
  select pg_temp.att(p_id, p_event, p_num, p_status) || jsonb_build_object('email', p_email || '.copy@example.test',
    'name', p_name) $$;
create function pg_temp.admin(p_sql text) returns void language plpgsql security definer as $$
begin
  perform pg_temp.as_user('f9960000-0000-0000-0000-000000000001');
  execute p_sql;
  perform pg_temp.as_user(null);
end $$;
create function pg_temp.rec(p_name text) returns uuid language sql security definer as $$
  select id from teamup.customers where name = p_name $$;
create function pg_temp.has(p_who text, p_name text, p_plan text default 'Monthly Membership - Recurring')
returns jsonb language sql as $$
  select pg_temp.cust(p_name, p_who || '.copy@example.test') || jsonb_build_object('Membership', p_plan, 'Type',
    case when p_plan like '%Pack%' then 'Pack' else 'Recurring' end, 'Status', 'Active', 'Start Date',
    pg_temp.d(-3)) $$;
create function pg_temp.covered(p_user uuid) returns boolean language sql security definer as $$
  select public.member_covers(p_user, now()) $$;
create function pg_temp.packs(p_user uuid) returns bigint language sql security definer as $$
  select coalesce(sum(public.credits_left(id)), 0) from public.credits where user_id = p_user $$;
grant execute on all functions in schema pg_temp to public;
savepoint cz;

-- Closing an account takes only that person's records. The copy is off.
select pg_temp.report('attendances', array[pg_temp.went('family', 4, 'Attended', 'Ann Copy')]);
select pg_temp.report('memberships', array[pg_temp.has('family', 'Ann Copy')]);
select pg_temp.member(:'CF_A', 'Zed', 'Copy', 'family.copy@example.test');
select pg_temp.admin(format('select public.coach_teamup_unlink(%L)', pg_temp.rec('Ann Copy')));
select public.close_account(:'CF_A');
select pg_temp.chk('TeamUp, rarer: closing leaves the record of someone else with that address',
  pg_temp.rec('Ann Copy') is not null and exists (select 1 from teamup.memberships where customer_name = 'Ann Copy')
  and exists (select 1 from teamup.attendances where customer_name = 'Ann Copy'));
select pg_temp.report('attendances', array[pg_temp.went('family', 4, 'Attended', 'Ann Copy'),
  pg_temp.went('family', 1, 'Registered', 'Ann Copy')]);
select pg_temp.chk('...whose signups keep coming in', (select count(*) = 2 from teamup.attendances
  where customer_name = 'Ann Copy'));
rollback to cz;
-- The copy is on, and TeamUp has only Ann there.
select pg_temp.report('attendances', array[pg_temp.went('p1', 1)]);
select pg_temp.member(:'CF_A', 'Zed', 'Copy', 'family.copy@example.test');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'family', 'Ann Copy')]);
select public.close_account(:'CF_A');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'family', 'Ann Copy'),
  pg_temp.as_who(2, 2, 'ann', 'family', 'Ann Copy')]);
select pg_temp.chk('...also while copying, and she is still copied', pg_temp.whose('ann') like 'Ann Copy%'
  and public.spots_taken(:'CF_Q', 'field') = 1 and pg_temp.shown() -> 'left_out' = '[]');
rollback to cz;
-- Two people with one name, at different addresses.
select pg_temp.member(:'CF_A', 'John', 'Smith');
select pg_temp.report('attendances', array[pg_temp.went('john', 4, 'Attended', 'John Smith')]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'other', 'other', 'John Smith')]);
select pg_temp.chk('...two with one name are asked about', jsonb_array_length(pg_temp.shown() -> 'same') = 1);
select public.close_account(:'CF_A');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'other', 'other', 'John Smith'),
  pg_temp.as_who(2, 2, 'other', 'other', 'John Smith')]);
select pg_temp.chk('...and when one closes their account, the other stays',
  pg_temp.whose('other') = 'John Smith/other.copy@example.test' and public.spots_taken(:'CF_Q', 'field') = 1);
rollback to cz;
-- A report named the partner first.
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.report('attendances', array[pg_temp.went('avery', 4, 'Attended', 'Ben Other'),
  pg_temp.went('avery', 4, 'Attended', 'Avery Copy')]);
select pg_temp.chk('...one record with two names is the account''s', pg_temp.rec('Ben Other') is not null
  and (select linked_user = :'CF_A' from teamup.customers where name = 'Ben Other'));
select public.close_account(:'CF_A');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ben', 'avery', 'Ben Other'),
  pg_temp.as_who(2, 1, 'avery', 'avery', 'Avery Copy')]);
select pg_temp.chk('...closing it doesn''t shut out the partner: an admin is asked', pg_temp.shown() -> 'left_out'
  = jsonb_build_array(jsonb_build_object('number', pg_temp.num('ben'), 'name', 'Ben Other')));
select pg_temp.chk('...and Setup counts who closed and still signs up, without a name',
  (pg_temp.shown() ->> 'stay_out')::int = 1 and pg_temp.shown()::text not like '%Avery%');
-- They come back.
select pg_temp.member(:'CF_B', 'Avery', 'Copy');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ben', 'avery', 'Ben Other'),
  pg_temp.as_who(2, 1, 'avery', 'avery', 'Avery Copy')]);
select pg_temp.chk('...a new account with that name and address brings their signups back',
  pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed' and (pg_temp.shown() ->> 'stay_out')::int = 0);
rollback to cz;
-- An address of a closed account isn't given to anyone.
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.report('customer_list', array['{"Full Name": "Nell Noemail", "Email": ""}'::jsonb,
  '{"Full Name": "Avery Copy", "Email": "avery.copy@example.test"}'::jsonb]);
select public.close_account(:'CF_A');
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.fails('...an admin can''t give someone a closed account''s address',
  format('select public.coach_teamup_set_email(%L, ''avery.copy@example.test'')', pg_temp.rec('Nell Noemail')),
  'closed their account');
select pg_temp.as_user(null);
select pg_temp.report('emails', array['{"Name": "Nell Noemail", "Email": "avery.copy@example.test"}'::jsonb]);
select pg_temp.chk('...nor does a list of addresses', (select email is null from teamup.customers
  where name = 'Nell Noemail'));
rollback to cz;

-- Someone with a new name in TeamUp keeps what they have at the next report.
select pg_temp.member(:'CF_A', 'Samantha', 'Lee', 'sam.copy@example.test');
select pg_temp.report('attendances', array[pg_temp.went('sam', 4, 'Attended', 'Samantha Lee', 'Practice 10-Pack'),
  pg_temp.went('sam', 1, 'Registered', 'Samantha Lee', 'Practice 10-Pack')]);
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Samantha Lee'),
  pg_temp.has('sam', 'Samantha Lee', 'Practice 10-Pack')]);
select pg_temp.packs(:'CF_A') as cz_left \gset
select pg_temp.chk('...a report gives a membership and a pack', pg_temp.covered(:'CF_A') and :cz_left > 0);
savepoint cz_sam;
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'sam', 'sam', 'Sam Lee')]);
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Sam Lee'),
  pg_temp.has('sam', 'Sam Lee', 'Practice 10-Pack')]);
select pg_temp.chk('...a new name before the first copy ends neither', pg_temp.covered(:'CF_A')
  and pg_temp.packs(:'CF_A') = :cz_left and jsonb_array_length(pg_temp.shown() -> 'same') = 1);
savepoint cz_asked;
select pg_temp.admin('select public.coach_teamup_merge(a, b) from teamup.undecided()');
select pg_temp.chk('...and once an admin says it''s one person, both are theirs', pg_temp.covered(:'CF_A')
  and pg_temp.packs(:'CF_A') > 0 and (select count(*) = 2 from teamup.memberships
    where email = 'sam.copy@example.test'));
rollback to cz_asked;
select pg_temp.admin('select public.coach_teamup_not_same(a, b) from teamup.undecided()');
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Sam Lee')]);
select pg_temp.chk('...or if it''s two, the other one has it', not pg_temp.covered(:'CF_A')
  and pg_temp.packs(:'CF_A') = 0);
rollback to cz_asked;
select pg_temp.admin('select public.coach_set_teamup_copy(false)');
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Sam Lee'),
  pg_temp.has('sam', 'Sam Lee', 'Practice 10-Pack')]);
select pg_temp.report('attendances', array[pg_temp.went('sam', 4, 'Attended', 'Sam Lee', 'Practice 10-Pack'),
  pg_temp.went('sam', 1, 'Registered', 'Sam Lee', 'Practice 10-Pack')]);
select pg_temp.chk('...after the copy stops, reports end nothing either, and the spot stays',
  pg_temp.covered(:'CF_A') and pg_temp.packs(:'CF_A') > 0 and pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed');
rollback to cz_sam;
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'sam', 'sam', 'Samantha Lee')]);
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Sam Lee'),
  pg_temp.has('sam', 'Sam Lee', 'Practice 10-Pack')]);
select pg_temp.chk('...nor does a new name later, with no signup to show it', pg_temp.covered(:'CF_A')
  and pg_temp.packs(:'CF_A') > 0 and (select count(*) = 2 from teamup.memberships
    where email = 'sam.copy@example.test'));
-- Two people there now, and a row with neither's name.
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'sam', 'sam', 'Samantha Lee'),
  pg_temp.as_who(2, 1, 'kit', 'sam', 'Kit Lee')]);
select pg_temp.admin('select public.coach_teamup_not_same(a, b) from teamup.undecided()');
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Sam Lee'), pg_temp.has('sam', 'Kit Lee')])
  as cz_two \gset
select pg_temp.chk('...a row that could be either of two people waits, and ends nothing',
  (:'cz_two'::jsonb ->> 'other_people')::int = 1 and pg_temp.covered(:'CF_A') and pg_temp.packs(:'CF_A') > 0);
select pg_temp.chk('...one without an address of their own has their membership on file', (select count(*) = 1
  from teamup.memberships where email = 'teamup:' || pg_temp.num('kit')));
select pg_temp.report('memberships', array[pg_temp.has('sam', 'Kit Lee')]);
select pg_temp.chk('...and one that is really over ends', not pg_temp.covered(:'CF_A'));
rollback to cz;

-- Names typed another way, and nicknames.
select pg_temp.member(:'CF_A', 'Liz', 'O’Brien', 'liz.copy@example.test');
select pg_temp.member(:'CF_B', 'Ann', 'Lee-Kim', 'ann.copy@example.test');
select pg_temp.member(:'CF_C', 'Bob', 'Ray', 'bob.copy@example.test');
select pg_temp.report('attendances', array[pg_temp.went('p1', 1)]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'liz', 'liz', 'Liz O''Brien'),
  pg_temp.as_who(2, 1, 'ann', 'ann', 'Ann Lee Kim'), pg_temp.as_who(3, 1, 'bob', 'bob', 'Robert Ray')]);
select pg_temp.chk('...an apostrophe or a hyphen doesn''t keep a name from matching',
  pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed' and pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed');
select pg_temp.chk('...a nickname is an admin''s to connect', pg_temp.shown() -> 'by_hand'
  = '[{"name": "Robert Ray", "account": "Bob Ray"}]');
select pg_temp.admin('select public.coach_set_teamup_copy(false)');
select pg_temp.admin('select public.coach_teamup_sync()');
select pg_temp.chk('...and once the copy stops, the address connects again', pg_temp.whose('bob') like '%/linked');
rollback to cz;

-- Classes. Ten people at the first practice, and a class deleted and made again.
select pg_temp.report('attendances', pg_temp.crowd_went(1, 1, 10));
select pg_temp.go(pg_temp.evs(), pg_temp.crowd(1, 1, 10));
savepoint cz_on;
select pg_temp.copy((pg_temp.evs())[2:4] || pg_temp.ev(7, pg_temp.at(1)), pg_temp.crowd(7, 1, 8));
select pg_temp.chk('...a class made again has its practice and its people at once',
  (select practice_id = :'CF_P' from teamup.events where id = 7)
  and public.spots_taken(:'CF_P', 'field') = 10 and pg_temp.shown() -> 'missing' = '[]');
select pg_temp.twice((pg_temp.evs())[2:4] || pg_temp.ev(7, pg_temp.at(1)), pg_temp.crowd(7, 1, 8));
select pg_temp.chk('...and nobody has to agree to it', pg_temp.shown() -> 'held' = 'null'
  and public.spots_taken(:'CF_P', 'field') = 8
  and not (select cancelled from public.practices where id = :'CF_P')
  and (select cancelled from teamup.events where id = 1));
rollback to cz_on;

-- One that is off in TeamUp and on here.
select pg_temp.member(:'CF_A', 'Avery');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'CF_P', :'CF_A', 'field', 'confirmed', 'free');
select pg_temp.pushed(:'CF_ADMIN', 'app_alert') as cz_told \gset
select pg_temp.twice(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4], '{}');
select pg_temp.chk('...a practice canceled there and booked here stays on, and admins hear',
  not (select cancelled from public.practices where id = :'CF_P') and pg_temp.shown() -> 'held' = 'null'
  and pg_temp.shown() -> 'cancel' @> jsonb_build_array(jsonb_build_object('id', :'CF_P', 'role', null))
  and pg_temp.pushed(:'CF_ADMIN', 'app_alert') > :cz_told);
select pg_temp.pushed(:'CF_ADMIN', 'app_alert') as cz_told \gset
update teamup.copy set told_at = told_at - interval '2 hours' where true;
update teamup.events set held_at = held_at - interval '3 hours' where held_at is not null;
select pg_temp.copy(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4], '{}');
select pg_temp.chk('...once', pg_temp.pushed(:'CF_ADMIN', 'app_alert') = :cz_told);
rollback to cz_on;

-- Only the goalies' class.
create function pg_temp.goalies(p_more jsonb) returns jsonb[] language sql as $$
  select pg_temp.evs() || pg_temp.ev(6, pg_temp.at(1), '{"class_type": "Practice (Goalie)"}' || p_more) $$;
select pg_temp.copy(pg_temp.goalies('{}'), pg_temp.crowd(1, 1, 10));
select pg_temp.twice(pg_temp.goalies('{"cancelled": true}'), pg_temp.crowd(1, 1, 10));
select pg_temp.chk('...a goalie class that is off is listed for goalies', teamup.class_off(:'CF_P', 'goalie')
  and pg_temp.shown() -> 'cancel' @> jsonb_build_array(jsonb_build_object('id', :'CF_P', 'role', 'goalie')));
select pg_temp.chk('...nobody is asked to come and play goalie there',
  pg_get_functiondef('public.queue_goalie_calls()'::regprocedure) like '%not teamup.class_off(p.id, ''goalie'')%');
select pg_temp.admin('select public.coach_set_teamup_copy(false)');
select pg_temp.chk('...and it can be booked here once the copy stops', not teamup.class_off(:'CF_P', 'goalie'));
rollback to cz_on;

-- An admin's OK is for now.
select pg_temp.twice((pg_temp.evs())[2:4], '{}');
select pg_temp.chk('...a deleted class waits for an admin', pg_temp.shown() -> 'held' -> 'off' -> 0 ->> 'why' = 'gone'
  and (pg_temp.shown() -> 'held' -> 'off' -> 0 ->> 'people')::int = 10);
select pg_temp.accept();
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10));
select pg_temp.copy((pg_temp.evs())[2:4], '{}');
select pg_temp.chk('...who agreed to it once, not to the next time',
  not (select cancelled from public.practices where id = :'CF_P') and public.spots_taken(:'CF_P', 'field') = 10);
rollback to cz_on;

-- Someone without an account leaves, and the waitlist here moves.
update public.practices set field_cap = 10 where id = :'CF_P';
update public.settings set teamup_signups_at = null where id = 1;
select pg_temp.member(:'CF_A', 'Avery');
insert into public.signups (practice_id, user_id, role, status) values (:'CF_P', :'CF_A', 'field', 'waitlist');
select pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 9));
select pg_temp.chk('...a spot opened by someone without an account goes to the waitlist',
  pg_temp.spot(:'CF_P', :'CF_A') <> 'waitlist');
rollback to cz_on;

-- A report while the copy is stuck could change dates the copy has.
update teamup.copy set worked_at = now() - interval '2 hours' where true;
select pg_temp.fails('...an attendance report waits until the copy works',
  $$select pg_temp.report('attendances', array[pg_temp.went('p1', 1)])$$, 'not working right now', 'service_role');
rollback;
