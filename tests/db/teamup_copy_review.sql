-- ---- Who is who in the copy from TeamUp (20270107380000) ----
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
grant execute on all functions in schema pg_temp to public;
savepoint cr;

-- Before TeamUp was ever copied, a report's address connects an account, also with a nickname.
select pg_temp.report('attendances', array[pg_temp.went('mike', 1, 'Registered', 'Michael Copy')]);
select pg_temp.member(:'CF_A', 'Mike');
select pg_temp.chk('TeamUp people: without the copy, connecting works as it did', pg_temp.spot(:'CF_P', :'CF_A')
  = 'confirmed');
rollback to cr;

-- Two people on one address. The reports put both under it, as one person.
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.report('attendances', array[
  pg_temp.went('avery', 1, 'Registered', 'Avery Copy', 'Monthly Membership'),
  pg_temp.went('avery', 2, 'Registered', 'Ben Other', 'Monthly Membership'),
  pg_temp.went('avery', 4, 'Attended', 'Ben Other')]);
select pg_temp.chk('...a report makes one person of two with one address',
  (select other_names = '{"Ben Other"}' and linked_user = :'CF_A' from teamup.customers
    where email = 'avery.copy@example.test') and pg_temp.spot(:'CF_Q', :'CF_A') = 'confirmed');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'avery', 'avery', 'Avery Copy'),
  pg_temp.as_who(2, 2, 'ben', 'avery', 'Ben Other'), pg_temp.as_who(3, 1, 'ben', 'avery', 'Ben Other')]);
select pg_temp.chk('...TeamUp''s two numbers are two people', pg_temp.whose('avery')
    = 'Avery Copy/avery.copy@example.test/linked' and pg_temp.whose('ben') = 'Ben Other');
select pg_temp.chk('...each with their own spots', pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed'
  and pg_temp.spot(:'CF_Q', :'CF_A') not like '%confirmed%' and public.spots_taken(:'CF_P', 'field') = 2
  and public.spots_taken(:'CF_Q', 'field') = 1);
select pg_temp.chk('...and their own past practices', not exists (select 1 from teamup.attendances
    where email = 'avery.copy@example.test' and customer_name = 'Ben Other')
  and (select count(*) = 3 from teamup.attendances where email = 'teamup:' || pg_temp.num('ben')));
select pg_temp.chk('...an admin is asked once, with both names', pg_temp.shown() -> 'same'
  = '[{"a": "Avery Copy", "b": "Ben Other", "why": "they use the same email address in TeamUp"}]'
  or pg_temp.shown() -> 'same'
  = '[{"a": "Ben Other", "b": "Avery Copy", "why": "they use the same email address in TeamUp"}]');
-- The next report goes to the person it names, and someone it names there that TeamUp doesn't is held back.
select pg_temp.report('memberships', array[
  pg_temp.cust('Ben Other', 'avery.copy@example.test') || jsonb_build_object('Membership', 'Monthly Membership',
    'Type', 'Recurring', 'Status', 'Active', 'Start Date', pg_temp.d(-3)),
  pg_temp.cust('Dot Kid', 'avery.copy@example.test') || jsonb_build_object('Membership', 'Monthly Membership',
    'Type', 'Recurring', 'Status', 'Active', 'Start Date', pg_temp.d(-3))]) as cr_sent \gset
select pg_temp.chk('...a membership report doesn''t give one of them the other''s',
  not exists (select 1 from teamup.memberships where email = 'avery.copy@example.test')
  and (select count(*) = 1 from teamup.memberships where email = 'teamup:' || pg_temp.num('ben'))
  and (:'cr_sent'::jsonb ->> 'other_people')::int = 1);
select pg_temp.report('attendances', array[pg_temp.went('avery', 4, 'Attended', 'Dot Kid'),
  pg_temp.went('avery', 4, 'Attended', 'Ben Other')]);
select pg_temp.chk('...nor an attendance report, and no name is added to a record',
  not exists (select 1 from teamup.attendances where customer_name = 'Dot Kid')
  and (select other_names = '{}' from teamup.customers where email = 'avery.copy@example.test'));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'avery', 'avery', 'Avery Copy'),
  pg_temp.as_who(2, 2, 'ben', 'avery', 'Ben Other'), pg_temp.as_who(3, 1, 'ben', 'avery', 'Ben Other'),
  pg_temp.as_who(5, 3, 'dot', 'avery', 'Dot Kid')]);
select pg_temp.chk('...a third person there is a third person', pg_temp.whose('dot') = 'Dot Kid');
-- Ben says so, gets an address and an account.
select pg_temp.admin(format('select public.coach_teamup_not_same(%L, %L)', pg_temp.rec('Avery Copy'),
  pg_temp.rec('Ben Other')));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'avery', 'avery', 'Avery Copy'),
  pg_temp.as_who(2, 2, 'ben', 'ben', 'Ben Other'), pg_temp.as_who(3, 1, 'ben', 'ben', 'Ben Other')]);
select pg_temp.member(:'CF_B', 'Ben', 'Other');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'avery', 'avery', 'Avery Copy'),
  pg_temp.as_who(2, 2, 'ben', 'ben', 'Ben Other'), pg_temp.as_who(3, 1, 'ben', 'ben', 'Ben Other')]);
select pg_temp.chk('...one who gets an address of their own connects, with their spots and their past',
  pg_temp.whose('ben') = 'Ben Other/ben.copy@example.test/linked' and pg_temp.spot(:'CF_Q', :'CF_B') = 'confirmed'
  and (select count(*) >= 3 from teamup.attendances where email = 'ben.copy@example.test'));
-- Avery closes their account. Ben stays.
select pg_temp.twice(pg_temp.evs(), array[pg_temp.as_who(2, 2, 'ben', 'ben', 'Ben Other'),
  pg_temp.as_who(3, 1, 'ben', 'ben', 'Ben Other')]);
select public.close_account(:'CF_A');
select pg_temp.chk('...closing one account leaves the other person', pg_temp.whose('ben') is not null
  and pg_temp.whose('avery') is null and pg_temp.whose('dot') is not null);
rollback to cr;

-- An address that changed in TeamUp.
select pg_temp.report('attendances', array[pg_temp.went('work', 1, 'Registered', 'Ann Copy'),
  pg_temp.went('zed', 2, 'Registered')]);
select pg_temp.member(:'CF_C', 'Zed', 'Copy', 'family.copy@example.test');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'work', 'Ann Copy'), pg_temp.att(2, 2, 'zed')]);
select pg_temp.twice(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'ann', 'Ann Copy'), pg_temp.att(2, 2, 'zed')]);
savepoint cr_ann;
select pg_temp.member(:'CF_D', 'Somebody', 'Else', 'work.copy@example.test');
select pg_temp.chk('...an account with someone''s old address doesn''t get their record',
  pg_temp.whose('ann') not like '%linked' and pg_temp.spot(:'CF_P', :'CF_D') is null);
select pg_temp.chk('...and an admin sees it', pg_temp.shown() -> 'by_hand'
  @> '[{"name": "Ann Copy", "account": "Somebody Else"}]');
select pg_temp.member(:'CF_A', 'Ann');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'ann', 'Ann Copy'), pg_temp.att(2, 2, 'zed')]);
select pg_temp.chk('...the address TeamUp has now connects', pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed');
rollback to cr_ann;
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'ann', 'family', 'Ann Copy'), pg_temp.att(2, 2, 'zed')]);
select pg_temp.chk('...moving to an address somebody else has an account with connects nobody',
  pg_temp.whose('ann') not like '%linked' and pg_temp.spot(:'CF_P', :'CF_C') is null
  and pg_temp.shown() -> 'by_hand' @> '[{"name": "Ann Copy", "account": "Zed Copy"}]');
rollback to cr;

-- Someone who may be in TeamUp twice: counted once, listed once, until an admin says.
select pg_temp.member(:'CF_B', 'Bo');
select pg_temp.report('attendances', array[pg_temp.went('bo', 1), pg_temp.went('bo', 2), pg_temp.went('p1', 1)]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bo2', 'newbo', 'Bo Copy'),
  pg_temp.as_who(2, 2, 'bo2', 'newbo', 'Bo Copy'), pg_temp.att(3, 1, 'p1')]);
select pg_temp.chk('...a changed address doesn''t cancel the spot they have', pg_temp.spot(:'CF_P', :'CF_B')
  = 'confirmed');
select pg_temp.chk('...they count once, and are listed once', public.spots_taken(:'CF_P', 'field') = 2);
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...at check-in too', (select count(*) = 1 from public.staff_teamup_roster(:'CF_P')));
select pg_temp.as_user(null);
select pg_temp.chk('...Setup asks', jsonb_array_length(pg_temp.shown() -> 'same') = 1);
savepoint cr_pair;
select pg_temp.twice(pg_temp.evs(), array[pg_temp.as_who(2, 2, 'bo2', 'newbo', 'Bo Copy'), pg_temp.att(3, 1, 'p1')]);
select pg_temp.twice(pg_temp.evs(), array[pg_temp.as_who(2, 2, 'bo2', 'newbo', 'Bo Copy'), pg_temp.att(3, 1, 'p1')]);
select pg_temp.chk('...canceling in TeamUp frees the spot here', pg_temp.spot(:'CF_P', :'CF_B') = 'cancelled/self'
  and public.spots_taken(:'CF_P', 'field') = 1 and pg_temp.spot(:'CF_Q', :'CF_B') = 'confirmed');
rollback to cr_pair;
select pg_temp.admin(format('select public.coach_teamup_merge(a, b) from teamup.undecided()'));
select pg_temp.chk('...merged, it''s one person with both', pg_temp.shown() -> 'same' = '[]'
  and pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed' and public.spots_taken(:'CF_P', 'field') = 2
  and pg_temp.whose('bo2') like 'Bo Copy/bo.copy@example.test/linked');
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bo2', 'newbo', 'Bo Copy'),
  pg_temp.as_who(2, 2, 'bo2', 'newbo', 'Bo Copy'), pg_temp.att(3, 1, 'p1')]);
select pg_temp.chk('...and stays that way', pg_temp.shown() -> 'same' = '[]'
  and public.spots_taken(:'CF_P', 'field') = 2);
rollback to cr_pair;
select pg_temp.admin('select public.coach_teamup_not_same(a, b) from teamup.undecided()');
select pg_temp.twice(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bo2', 'newbo', 'Bo Copy'),
  pg_temp.as_who(2, 2, 'bo2', 'newbo', 'Bo Copy'), pg_temp.att(3, 1, 'p1')]);
select pg_temp.chk('...not the same person: the one TeamUp doesn''t list waits like anyone it leaves out',
  public.spots_taken(:'CF_P', 'field') = 2 and pg_temp.spot(:'CF_P', :'CF_B') = 'cancelled/self');
rollback to cr;

-- A name with an accent, or a nickname their account has, is still them.
select pg_temp.member(:'CF_A', 'Jose');
select pg_temp.report('attendances', array[pg_temp.went('jose', 1)]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'jose', 'jose', 'José Copy')]);
select pg_temp.chk('...José is Jose', pg_temp.whose('jose') like '%/linked' and pg_temp.shown() -> 'same' = '[]');
update public.profiles set first_name = 'Pepe' where id = :'CF_A';
select pg_temp.admin('select public.coach_set_teamup_copy(false)');
delete from teamup.customer_numbers where true;
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'jose', 'jose', 'Pepe Copy')]);
select pg_temp.chk('...and so is the name they go by here', pg_temp.whose('jose') like '%/linked');
-- Their new name shows everywhere.
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'jose', 'jose', 'Pepe Copy'),
  pg_temp.as_who(2, 1, 'kim', 'kim', 'Kimmy Old')]);
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'jose', 'jose', 'Pepe Copy'),
  pg_temp.as_who(2, 1, 'kim', 'kim', 'Kim New')]);
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...a name changed in TeamUp changes on the check-in list',
  (select array_agg(name) = '{"Kim New"}' from public.staff_teamup_roster(:'CF_P')));
select pg_temp.as_user(null);
rollback to cr;

-- Closing an account. Everything of theirs goes, also a record nobody connected at their address, and it stays gone.
select pg_temp.member(:'CF_B', 'Bo');
select pg_temp.report('attendances', array[pg_temp.went('bo', 4, 'Attended')]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 4, 'bo', 'bo', 'Bo Copy', 'attended'),
  pg_temp.as_who(4, 4, 'bo2', 'bo', 'Bo Copy', 'attended')]);
select pg_temp.chk('...a second record waits for an admin', jsonb_array_length(pg_temp.shown() -> 'same') = 1);
select public.close_account(:'CF_B');
select pg_temp.chk('...closing takes it along', pg_temp.whose('bo2') is null and not exists (select 1
  from teamup.customers where name = 'Bo Copy') and not exists (select 1 from teamup.attendances
  where customer_name = 'Bo Copy'));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(1, 4, 'bo2', 'later', 'Bo Copy', 'attended'),
  pg_temp.as_who(2, 1, 'bo3', 'bo', 'Bo Copy'), pg_temp.as_who(3, 1, 'nia', 'bo', 'Nia Next')]);
select pg_temp.chk('...they don''t come back under a new address, or a new number on the old one',
  not exists (select 1 from teamup.customers where name = 'Bo Copy')
  and not exists (select 1 from teamup.attendances where customer_name = 'Bo Copy'));
select pg_temp.chk('...someone else on that address is left out for now, and Setup names them',
  not exists (select 1 from teamup.attendances where customer_name = 'Nia Next')
  and pg_temp.shown() -> 'left_out' = jsonb_build_array(jsonb_build_object('number', pg_temp.num('nia'),
    'name', 'Nia Next')));
savepoint cr_nia;
select pg_temp.admin(format('select public.coach_teamup_left_out(%s, true)', pg_temp.num('nia')));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(3, 1, 'nia', 'bo', 'Nia Next')]);
select pg_temp.chk('...an admin adds them', pg_temp.whose('nia') = 'Nia Next'
  and public.spots_taken(:'CF_P', 'field') = 1 and pg_temp.shown() -> 'left_out' = '[]');
rollback to cr_nia;
select pg_temp.admin(format('select public.coach_teamup_left_out(%s, false)', pg_temp.num('nia')));
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(3, 1, 'nia', 'bo', 'Nia Next')]);
select pg_temp.chk('...or keeps them out', pg_temp.whose('nia') is null and pg_temp.shown() -> 'left_out' = '[]');
rollback to cr_nia;
select pg_temp.copy(pg_temp.evs(), array[pg_temp.as_who(3, 1, 'nia', 'nia', 'Nia Next')]);
select pg_temp.chk('...and an address of their own needs no admin', pg_temp.whose('nia')
  = 'Nia Next/nia.copy@example.test');
rollback to cr;
select pg_temp.member(:'CF_B', 'Robert');
select pg_temp.report('attendances', array[pg_temp.went('robert', 4, 'Attended')]);
select public.close_account(:'CF_B');
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'bob', 'robert', 'Bob Copy')]) as cr_bob \gset
select pg_temp.chk('...closed before the copy began, with another name in TeamUp: an admin is asked',
  (:'cr_bob'::jsonb ->> 'left_out')::int = 1 and pg_temp.shown() -> 'left_out' -> 0 ->> 'name' = 'Bob Copy'
  and not exists (select 1 from teamup.attendances where customer_name = 'Bob Copy'));
rollback to cr;
-- After a merge, the log keeps no name.
select pg_temp.member(:'CF_B', 'Kim');
select pg_temp.report('attendances', array[pg_temp.went('kim', 4, 'Attended'),
  pg_temp.went('kimmy', 4, 'Attended', 'Kimmy Twice')]);
insert into public.activity_log (action, summary) values ('teamup_merged',
  'Combined two TeamUp records into one: Kim Copy and Kimmy Twice');
select pg_temp.admin(format('select public.coach_teamup_merge(%L, %L)', pg_temp.rec('Kim Copy'),
  pg_temp.rec('Kimmy Twice')));
select public.close_account(:'CF_B');
select pg_temp.chk('...closing leaves no old name in the log',
  not exists (select 1 from public.activity_log where summary like '%Kimmy%' or details::text like '%Kimmy%'));
rollback to cr;

-- No address at all. Their practices are on their own record, and come along when they get one.
select pg_temp.report('customer_list', array['{"Full Name": "Nell Noemail", "Email": ""}'::jsonb]);
select pg_temp.go(pg_temp.evs(), array[pg_temp.as_who(1, 1, 'nell', 'x', 'Nell Noemail') || '{"email": null}',
  pg_temp.as_who(2, 4, 'nell', 'x', 'Nell Noemail', 'attended') || '{"email": null}', pg_temp.att(3, 1, 'p1'),
  pg_temp.att(4, 1, 'p2'), pg_temp.att(5, 1, 'p3')]);
select pg_temp.chk('...someone without an address is one person, and Setup says so',
  (select count(*) = 1 from teamup.customers where name = 'Nell Noemail')
  and pg_temp.shown() -> 'alone' = '["Nell Noemail"]' and public.spots_taken(:'CF_P', 'field') = 4);
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.chk('...their history is there',
  jsonb_array_length(public.coach_teamup_history(pg_temp.rec('Nell Noemail')) -> 'sessions') = 2);
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), array[pg_temp.att(1, 1, 'nell') || '{"name": "Nell Noemail"}',
  pg_temp.as_who(2, 4, 'nell', 'nell', 'Nell Noemail', 'attended')]);
select pg_temp.chk('...and comes along to the address they get', (select count(*) = 2 from teamup.attendances
  where email = 'nell.copy@example.test') and pg_temp.shown() -> 'alone' = '[]');
rollback to cr;

-- Canceled here before, and two classes for one practice. Their place on TeamUp's waitlist is in their own data.
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.report('attendances', array[pg_temp.went('avery', 1)]);
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self'
  where practice_id = :'CF_P' and user_id = :'CF_A';
select pg_temp.go(pg_temp.evs() || pg_temp.ev(9, pg_temp.at(2)), array[pg_temp.att(1, 1, 'avery'),
  pg_temp.att(2, 2, 'p1'), pg_temp.att(3, 9, 'p2'), pg_temp.att(4, 3, 'avery', 'waitlisted', 2)]) as cr_last \gset
select pg_temp.chk('...a spot canceled here and still held in TeamUp is listed', :'cr_last'::jsonb -> 'gave_up' -> 0
  ->> 'name' = 'Avery Copy' and (:'cr_last'::jsonb ->> 'missing')::int = 1);
select pg_temp.as_user(:'CF_A');
select pg_temp.chk('...their download has their place on TeamUp''s waitlist',
  (public.my_data() -> 'teamup_waitlists' -> 0 ->> 'place')::int = 2);
select pg_temp.as_user(null);
rollback;
