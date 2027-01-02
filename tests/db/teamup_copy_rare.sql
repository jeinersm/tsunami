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
select pg_temp.chk('...also once the copy stops, and Setup still lists it', pg_temp.whose('bob') not like '%/linked'
  and pg_temp.shown() -> 'by_hand' = '[{"name": "Robert Ray", "account": "Bob Ray"}]');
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

-- Canceled practices. Three in a day wait for an admin; once agreed to, they don't hold up the next one.
create function pg_temp.off(variadic p_off int[]) returns jsonb[] language sql as $$
  select array_agg(x || case when (x ->> 'id')::int = any (p_off) then '{"cancelled": true}' else '{}'::jsonb end)
  from unnest(pg_temp.evs() || pg_temp.ev(5, (pg_temp.at(3)::timestamptz + interval '1 day')::text)) x $$;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap)
  select 'f9960000-0000-0000-0000-000000000015', title, starts_at + interval '1 day', ends_at + interval '1 day', 60, 2
  from public.practices where id = :'CF_R';
create function pg_temp.called_off() returns bigint language sql security definer as $$
  select count(*) from public.practices where cancelled and id::text like 'f9960000%' $$;
savepoint cz_days;
select pg_temp.copy(pg_temp.off(0), pg_temp.crowd(1, 1, 10));
select pg_temp.twice(pg_temp.off(1, 2, 3), '{}');
select pg_temp.chk('...three canceled in a day wait for an admin', pg_temp.called_off() = 0);
select pg_temp.accept();
select pg_temp.copy(pg_temp.off(1, 2, 3), '{}');
select pg_temp.chk('...and go once agreed to', pg_temp.called_off() = 3);
select pg_temp.twice(pg_temp.off(1, 2, 3, 5), '{}');
select pg_temp.chk('...after which one more is an ordinary one', pg_temp.called_off() = 4);
rollback to cz_days;
update public.practices set cancelled = true where id in (:'CF_P', :'CF_Q', :'CF_R');
select pg_temp.twice(pg_temp.off(1, 2, 3, 5), '{}');
select pg_temp.chk('...so is one after three that were canceled here first', pg_temp.called_off() = 4);
rollback to cz_days;

-- Reopened here, whatever TeamUp says.
select pg_temp.member(:'CF_A', 'Avery');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'CF_P', :'CF_A', 'field', 'confirmed', 'free');
select pg_temp.twice(pg_temp.off(1), '{}');
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self' where user_id = :'CF_A';
update public.practices set cancelled = true where id = :'CF_P';
update public.practices set cancelled = false where id = :'CF_P';
select pg_temp.twice(pg_temp.off(1), '{}');
select pg_temp.chk('...a practice canceled and reopened here between two copies stays on',
  not (select cancelled from public.practices where id = :'CF_P') and not teamup.class_off(:'CF_P', 'field'));
rollback to cz_days;
select pg_temp.copy(pg_temp.off(1), '{}');
update public.practices set cancelled = true where id = :'CF_P';
update public.practices set cancelled = false where id = :'CF_P';
select pg_temp.twice(pg_temp.off(1), '{}');
select pg_temp.chk('...also while TeamUp''s cancellation was still waiting',
  not (select cancelled from public.practices where id = :'CF_P') and not teamup.class_off(:'CF_P', 'field'));
select pg_temp.copy(pg_temp.off(0), '{}');
select pg_temp.twice(pg_temp.off(1), '{}');
select pg_temp.chk('...until TeamUp puts it on and cancels it again',
  (select cancelled from public.practices where id = :'CF_P'));
rollback to cz_days;

-- Only the goalies are off, after the field players' class was made again.
create function pg_temp.keeper(p_more text default '{}') returns jsonb language sql as $$
  select pg_temp.ev(6, pg_temp.at(1), '{"class_type": "Practice (Goalie)"}' || p_more::jsonb) $$;
select pg_temp.copy(pg_temp.off(0) || pg_temp.keeper(), pg_temp.crowd(1, 1, 10));
select pg_temp.twice(pg_temp.off(1) || pg_temp.keeper('{"cancelled": true}') || pg_temp.ev(7, pg_temp.at(1)),
  pg_temp.crowd(7, 1, 10));
select pg_temp.chk('...a class made again isn''t the one that''s off', pg_temp.shown() -> 'cancel'
  @> jsonb_build_array(jsonb_build_object('id', :'CF_P', 'role', 'goalie')));
rollback to cz_days;

-- The last half hour: everyone waiting hears once about a spot, not at every copy.
update public.settings set teamup_signups_at = null where id = 1;
update public.practices set starts_at = now() + interval '20 minutes', ends_at = now() + interval '110 minutes',
  field_cap = 10 where id = :'CF_P';
select pg_temp.copy(pg_temp.off(0), pg_temp.crowd(1, 1, 10));
select pg_temp.member(:'CF_A', 'Avery');
insert into public.signups (practice_id, user_id, role, status) values (:'CF_P', :'CF_A', 'field', 'waitlist');
create function pg_temp.claims() returns bigint language sql security definer as $$
  select count(*) from public.email_outbox where user_id = 'f9960000-0000-0000-0000-000000000002'
    and subject like 'First to claim%' $$;
-- Long enough later that it could be told again.
create function pg_temp.later() returns void language sql security definer as $$
  update public.signups set open_told_at = open_told_at - interval '6 minutes' where status = 'waitlist' $$;
select pg_temp.twice(pg_temp.off(0), pg_temp.crowd(1, 1, 9));
select pg_temp.chk('...a spot that opens in the last minutes is told once', pg_temp.claims() = 1);
select pg_temp.later();
select pg_temp.copy(pg_temp.off(0), pg_temp.crowd(1, 1, 9));
select pg_temp.chk('...and not again while it is still free', pg_temp.claims() = 1);
select pg_temp.twice(pg_temp.off(0), pg_temp.crowd(1, 1, 8));
select pg_temp.chk('...but the next one that opens is', pg_temp.claims() = 2);
select pg_temp.copy(pg_temp.off(0), pg_temp.crowd(1, 1, 10));
select pg_temp.twice(pg_temp.off(0), pg_temp.crowd(1, 1, 9));
select pg_temp.chk('...also within 5 minutes, when the last one was taken', pg_temp.claims() = 3);
rollback to cz_on;

-- Two people on one address, before any copy and after one.
rollback to cz;
select pg_temp.report('attendances', array[pg_temp.went('fam', 1, 'Registered', 'Ann Copy'),
  pg_temp.went('fam', 1, 'Registered', 'Ben Copy'), pg_temp.went('solo', 1)]);
select pg_temp.chk('TeamUp, rarer: two people on one address are two spots while the copy is off',
  public.spots_taken(:'CF_P', 'field') = 3);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'fam', 'Ann Copy'),
  pg_temp.as_who(2, 1, 'zed', 'fam', 'Zed Copy')]);
select pg_temp.chk('...and while it is on', public.spots_taken(:'CF_P', 'field') = 2);
select pg_temp.admin('select public.coach_set_teamup_copy(false)');
select pg_temp.member(:'CF_A', 'Zed', 'Copy', 'fam.copy@example.test');
select pg_temp.admin('select public.coach_teamup_sync()');
select pg_temp.chk('...after it stops, a new account gets the record with its name, never the other one',
  pg_temp.whose('zed') like '%/linked' and pg_temp.whose('ann') not like '%/linked');
rollback to cz;

-- Closing an account that an admin had disconnected from its record.
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.report('memberships', array[pg_temp.has('avery', 'Avery Copy')]);
select pg_temp.admin(format('select public.coach_teamup_unlink(%L)', pg_temp.rec('Avery Copy')));
savepoint cz_alone;
select public.close_account(:'CF_A');
select pg_temp.report('memberships', array[pg_temp.has('avery', 'Avery Copy')]);
select pg_temp.report('attendances', array[pg_temp.went('avery', 4, 'Attended')]);
select pg_temp.chk('...someone who was disconnected and closes their account isn''t stored again',
  (select count(*) = 0 from teamup.memberships) and (select count(*) = 0 from teamup.attendances)
  and pg_temp.shown() -> 'asked' = '[]');
rollback to cz_alone;
select pg_temp.report('attendances', array[pg_temp.went('p1', 1)]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.att(1, 1, 'avery')]);
select public.close_account(:'CF_A');
select pg_temp.twice(pg_temp.evs(), array[pg_temp.att(1, 1, 'avery'), pg_temp.att(2, 2, 'avery'),
  pg_temp.att(3, 1, 'p2')]);
select pg_temp.chk('...nor copied again', (pg_temp.shown() ->> 'stay_out')::int = 1
  and public.spots_taken(:'CF_Q', 'field') = 0 and public.spots_taken(:'CF_P', 'field') = 1);
rollback to cz;

-- Closing with a nickname in TeamUp: an admin says whether it's them.
select pg_temp.member(:'CF_A', 'Bob', 'Ray', 'bob.copy@example.test');
select pg_temp.report('attendances', array[pg_temp.went('p1', 1)]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bob', 'bob', 'Robert Ray'), pg_temp.att(2, 1, 'p1')]);
select public.close_account(:'CF_A');
select pg_temp.rec('Robert Ray') as cz_bob \gset
select pg_temp.chk('...closing an account lists a record with its address and another name',
  pg_temp.shown() -> 'asked' = jsonb_build_array(jsonb_build_object('id', :'cz_bob', 'name', 'Robert Ray',
    'also', '[]'::jsonb)));
select pg_temp.as_user(:'CF_A');
select pg_temp.fails('...only for admins', format('select public.coach_teamup_asked(%L, true)', :'cz_bob'),
  'Admins only');
select pg_temp.as_user(null);
savepoint cz_ask;
select pg_temp.admin(format('select public.coach_teamup_asked(%L, true)', :'cz_bob'));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bob', 'bob', 'Robert Ray'), pg_temp.att(2, 1, 'p1')]);
select pg_temp.chk('...the same person goes, and stays out', pg_temp.rec('Robert Ray') is null
  and pg_temp.shown() -> 'asked' = '[]' and public.spots_taken(:'CF_P', 'field') = 1
  and not exists (select 1 from teamup.attendances where customer_name = 'Robert Ray')
  and (pg_temp.shown() ->> 'stay_out')::int = 1);
rollback to cz_ask;
-- Two people were one record: only the one Setup asked about stays out.
update teamup.customers set other_names = '{"Ann Ray"}' where id = :'cz_bob';
select pg_temp.chk('...the other name on the record is shown', pg_temp.shown() #>> '{asked,0,also,0}' = 'Ann Ray');
select pg_temp.admin(format('select public.coach_teamup_asked(%L, true)', :'cz_bob'));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bob', 'bob', 'Robert Ray'), pg_temp.att(2, 1, 'p1'),
  pg_temp.as_who(3, 1, 'ann', 'bob', 'Ann Ray')]);
select pg_temp.chk('...the person with that name is left out by name, until an admin adds them',
  pg_temp.shown() #>> '{left_out,0,name}' = 'Ann Ray' and jsonb_array_length(pg_temp.shown() -> 'left_out') = 1
  and (pg_temp.shown() ->> 'stay_out')::int = 1);
select pg_temp.chk('...and the log says it without names', exists (select 1 from public.activity_log
  where action = 'teamup_asked' and summary !~ 'Ray' and subject_user is null));
rollback to cz_ask;
-- Someone opened a new account at that address, under another name.
select pg_temp.member(:'CF_B', 'Rita', 'Ray', 'bob2.copy@example.test');
update auth.users set email = 'bob.copy@example.test' where id = :'CF_B';
select pg_temp.chk('...someone with an open account there isn''t asked about', pg_temp.shown() -> 'asked' = '[]');
select pg_temp.fails('...or taken out', format('select pg_temp.admin(%L)',
  format('select public.coach_teamup_asked(%L, true)', :'cz_bob')), 'on this list anymore', 'postgres');
rollback to cz_ask;
select pg_temp.admin(format('select public.coach_teamup_asked(%L, false)', :'cz_bob'));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bob', 'bob', 'Robert Ray'), pg_temp.att(2, 1, 'p1')]);
select pg_temp.chk('...someone else stays, and nobody is asked again', pg_temp.shown() -> 'asked' = '[]'
  and public.spots_taken(:'CF_P', 'field') = 2);
rollback to cz;

-- TeamUp had nothing of theirs yet, and has a partner at their address.
select pg_temp.report('attendances', array[pg_temp.went('family', 1, 'Registered', 'Ann Copy')]);
update teamup.customers set no_auto_link = true where name = 'Ann Copy';
select pg_temp.member(:'CF_A', 'Zed', 'Copy', 'family.copy@example.test');
select public.close_account(:'CF_A');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'family', 'Ann Copy'),
  pg_temp.as_who(2, 1, 'zed', 'family', 'Zed Copy')]);
select pg_temp.chk('...who signs up in TeamUp only after closing stays out too', pg_temp.whose('zed') is null
  and (pg_temp.shown() ->> 'stay_out')::int = 1 and pg_temp.whose('ann') like 'Ann Copy%'
  and public.spots_taken(:'CF_P', 'field') = 1);
rollback to cz;
select pg_temp.report('attendances', pg_temp.crowd_went(1, 1, 10));
select pg_temp.go(pg_temp.evs(), pg_temp.crowd(1, 1, 10));

-- A report while the copy is stuck could change dates the copy has.
update teamup.copy set worked_at = now() - interval '2 hours' where true;
select pg_temp.fails('...an attendance report waits until the copy works',
  $$select pg_temp.report('attendances', array[pg_temp.went('p1', 1)])$$, 'not working right now', 'service_role');
rollback;
