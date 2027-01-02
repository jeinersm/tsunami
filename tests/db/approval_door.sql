-- ---- The door: waiting for an admin's approval (20270107300000) ----
begin;
\set AD_ADMIN 'f8100000-0000-0000-0000-000000000001'
\set AD_NEW 'f8100000-0000-0000-0000-000000000002'
\set AD_PLAYED 'f8100000-0000-0000-0000-000000000003'
\set AD_NEVER 'f8100000-0000-0000-0000-000000000004'
\set AD_MEMBER 'f8100000-0000-0000-0000-000000000005'
\set AD_FORM 'f8100000-0000-0000-0000-000000000006'
\set AD_PRACTICE 'f8100000-0000-0000-0000-000000000011'
\set AD_CAMP 'f8100000-0000-0000-0000-000000000012'
\set AD_OLDCAMP 'f8100000-0000-0000-0000-000000000014'
\set AD_OLD 'f8100000-0000-0000-0000-000000000013'
select pg_temp.acct(:'AD_ADMIN', 'Ada', 'Door', date '1990-01-01');
select pg_temp.acct(:'AD_NEW', 'Nico', 'Newcomer', date '1990-01-01');
select pg_temp.acct(:'AD_PLAYED', 'Pat', 'Played', date '1990-01-01');
select pg_temp.acct(:'AD_NEVER', 'Nell', 'Never', date '1990-01-01');
select pg_temp.acct(:'AD_MEMBER', 'Mo', 'Member', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'AD_ADMIN';
update public.settings set opens_hours = 24 * 60, new_account_booking = 'any', site_url = 'https://app.example.test';
insert into public.practices (id, title, kind, starts_at, ends_at, opens_at, fee_cents) values
  (:'AD_PRACTICE', 'Door Pool', 'practice', now() + interval '9 days', now() + interval '9 days 2 hours',
    now() - interval '1 day', 0),
  (:'AD_CAMP', 'Door Pool', 'bootcamp', now() + interval '8 days', now() + interval '8 days 2 hours',
    now() - interval '1 day', 0),
  (:'AD_OLDCAMP', 'Door Pool', 'bootcamp', now() - interval '8 days', now() - interval '8 days' + interval '2 hours',
    now() - interval '20 days', 0),
  (:'AD_OLD', 'Door Pool', 'practice', now() - interval '9 days', now() - interval '9 days' + interval '2 hours',
    now() - interval '20 days', 0);
-- Pat came in TeamUp, Nell only ever made an account there, and Nico plays under another email.
insert into teamup.customers (email, name, linked_user) values ('pat@door.example', 'Pat Played', :'AD_PLAYED'),
  ('nell@door.example', 'Nell Never', :'AD_NEVER'), ('other@door.example', 'Nico Newcomer', null);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'AD_OLD', :'AD_PLAYED', 'field', 'confirmed', 'free');
insert into public.memberships (user_id, status, current_period_end, source)
  values (:'AD_MEMBER', 'active', now() + interval '20 days', 'teamup');

-- What a request to the API gets: null when it goes through, and what it says otherwise.
create function pg_temp.asks(p_user uuid, p_path text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user::text);
  perform set_config('request.path', p_path, true);
  perform public.check_door();
  return null;
exception when sqlstate 'PT403' then return sqlerrm;
end $$;

select pg_temp.chk('door: open to everyone while the feature is off',
  public.door(:'AD_NEW') = 'open' and pg_temp.asks(:'AD_NEW', '/practices') is null
  and public.door_problem(:'AD_NEW', 'practice') is null);
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select public.coach_set_features('{"waitlist_intake": true}');
reset role;
select pg_temp.chk('door: staff, anyone who has been to a practice and members go straight in',
  public.door(:'AD_ADMIN') = 'open' and public.door(:'AD_PLAYED') = 'open' and public.door(:'AD_MEMBER') = 'open');
select pg_temp.chk('door: a new account waits, and so does a TeamUp account that never came',
  public.door(:'AD_NEW') = 'waiting' and public.door(:'AD_NEVER') = 'waiting');

-- Every request, whatever page it comes from.
select pg_temp.chk('door: someone waiting can read and book nothing',
  (select bool_and(pg_temp.asks(:'AD_NEW', path) like 'Someone from the team needs to approve%')
   from unnest(array['/practices', '/club_alerts', '/rpc/claim_spot', '/rpc/my_plays', '/rpc/club_events',
     '/rpc/graphql', '/rpc/board', '/rpc/practice_card_summaries', '/rest/v1/practices', '/', '/settingsx',
     '/tiers']) path));
select pg_temp.chk('door: ...but reaches their own account, help and leaving',
  (select bool_and(pg_temp.asks(:'AD_NEW', path) is null)
   from unnest(array['/rpc/my_profile', '/rpc/my_door', '/settings', '/rpc/my_data', '/rpc/my_account_closing',
     '/rpc/ask_for_help', '/rpc/visitor_letter', '/rest/v1/rpc/my_profile', '/rpc/report_app_error']) path));
select pg_temp.chk('door: players, and people who haven''t signed in, are asked nothing',
  pg_temp.asks(:'AD_PLAYED', '/practices') is null and pg_temp.asks(null, '/rpc/public_schedule') is null);
select pg_temp.chk('door: a sign-in with no profile waits too',
  pg_temp.asks('f8100000-0000-0000-0000-0000000000ff', '/practices') like 'Someone from the team%');
select pg_temp.chk('door: every address the list names exists', (select bool_and(case when path like 'rpc/%'
    then exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = substr(path, 5))
    else to_regclass('public.' || path) is not null end)
  from (select (regexp_matches(prosrc, '''([a-z_/]+)''', 'g'))[1] as path from pg_proc
    where oid = 'public.waiting_can_reach(text)'::regprocedure) x));
select pg_temp.chk('door: nothing on the list hands out rows of a table, which would bring related tables with them',
  (select count(*) > 5 and bool_and(t.typrelid = 0) from pg_proc f join pg_type t on t.oid = f.prorettype
   where f.pronamespace = 'public'::regnamespace and public.waiting_can_reach('rpc/' || f.proname)));
select pg_temp.chk('door: the database refuses the booking too, and the tournament, membership and pack',
  public.join_problem(:'AD_NEW', :'AD_CAMP') like 'Someone from the team needs to approve%'
  and public.tournament_join_problem(:'AD_NEW') like 'Someone from the team%'
  and public.teamup_checkout_problem('membership', :'AD_NEW', null) like 'Someone from the team%'
  and public.teamup_checkout_problem('pack', :'AD_NEW', null) like 'Someone from the team%'
  and public.teamup_checkout_problem('membership', :'AD_PLAYED', null) is null);
-- create-checkout asks teamup_checkout_problem() first, and doesn't go through check_door().
update public.profiles set approved_for = 'removed' where id = :'AD_NEW';
insert into public.signups (practice_id, user_id, role, status, hold_expires_at)
  values (:'AD_CAMP', :'AD_NEW', 'field', 'pending', now() - interval '1 minute') returning id as ad_held \gset
select pg_temp.chk('door: ...and paying for a spot held earlier or a tournament',
  public.teamup_checkout_problem('practice', :'AD_NEW', :'ad_held') like 'Someone from the team%'
  and public.teamup_checkout_problem('tournament', :'AD_NEW', null) like 'Someone from the team%');
update public.signups set status = 'confirmed', hold_expires_at = null, paid_via = 'manual' where id = :'ad_held';
select pg_temp.chk('door: ...but what they owe can still be paid',
  public.teamup_checkout_problem('practice', :'AD_NEW', :'ad_held') is null);
select pg_temp.chk('door: someone removed and then added to a bootcamp on the day can open it and pay',
  public.door(:'AD_NEW') = 'bootcamp');
-- Nobody decided about them yet, and they already had a spot when the door went up, or owe for one.
update public.profiles set approved_for = null where id = :'AD_NEW';
select pg_temp.as_user(:'AD_ADMIN');
select pg_temp.chk('door: a bootcamp spot they already had lets them in that far, and an admin still sees them',
  public.door(:'AD_NEW') = 'bootcamp' and exists (select 1
    from jsonb_array_elements(public.admin_door() -> 'waiting') x where x ->> 'user_id' = :'AD_NEW'));
delete from public.signups where id = :'ad_held';
insert into public.signups (practice_id, user_id, role, status, hold_expires_at)
  values (:'AD_PRACTICE', :'AD_NEW', 'field', 'pending', now() + interval '5 minutes') returning id as ad_held \gset
select pg_temp.chk('door: ...and a practice spot all the way', public.door(:'AD_NEW') = 'open');
update public.profiles set approved_for = 'bootcamp' where id = :'AD_NEW';
select pg_temp.chk('door: once approved for bootcamp, they can''t pay for a practice spot they only held',
  public.teamup_checkout_problem('practice', :'AD_NEW', :'ad_held') = 'Regular practices open to you after bootcamp.');
update public.profiles set approved_for = null where id = :'AD_NEW';
update public.signups set hold_expires_at = now() - interval '1 minute' where id = :'ad_held';
select pg_temp.chk('door: ...but not a held spot that ran out', public.door(:'AD_NEW') = 'waiting');
savepoint paused;
alter table public.settings disable trigger user;
update public.settings set bookings_paused_at = now() - interval '5 minutes';
select pg_temp.chk('door: ...unless a pause in bookings is keeping it', public.door(:'AD_NEW') = 'open');
rollback to paused;
delete from public.signups where id = :'ad_held';
insert into public.signups (practice_id, user_id, role, status, no_show, owed_since, amount_cents)
  values (:'AD_OLD', :'AD_NEW', 'field', 'confirmed', true, now(), 1500) returning id as ad_held \gset
select pg_temp.chk('door: someone who owes for a missed practice can get in to pay', public.door(:'AD_NEW') = 'open');
delete from public.signups where id = :'ad_held';
insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, status)
  values ('nell@door.example', 'Nell Never', now() - interval '30 days', 'Social', 'Door Bar', 'Drop in', 'attended');
select pg_temp.chk('door: a social in TeamUp isn''t a practice', public.door(:'AD_NEVER') = 'waiting');
delete from teamup.attendances where email = 'nell@door.example';
select pg_temp.fails('door: someone waiting can''t be invited to a practice they couldn''t open',
  format('insert into public.invites (practice_id, user_id) values (%L, %L)', :'AD_PRACTICE', :'AD_NEW'),
  'Nico Newcomer is waiting for approval');

set role authenticated;
select pg_temp.as_user(:'AD_NEW');
select pg_temp.chk('door: they can ask where they stand', public.my_door() = 'waiting');
select pg_temp.fails('door: nobody approves themselves',
  format('select public.admin_approve_account(%L, ''practice'')', :'AD_NEW'), 'Admins only');
select pg_temp.fails('door: ...or an email',
  'select public.admin_approve_email(''a@b.co'', ''practice'')', 'Admins only');
select pg_temp.fails('door: ...or takes one back',
  'select public.admin_remove_approved_email(''a@b.co'')', 'Admins only');
select pg_temp.fails('door: ...or sees who is waiting', 'select public.admin_door()', 'Admins only');
select pg_temp.fails('door: ...or reads the approved emails',
  'select * from public.approved_emails', 'permission denied');
select pg_temp.fails('door: ...or changes their profile to get in',
  format('update public.profiles set approved_for = ''practice'' where id = %L', :'AD_NEW'), 'permission denied');

select pg_temp.as_user(:'AD_ADMIN');
select pg_temp.chk('door: an admin sees who is waiting, and their likely TeamUp account',
  (select count(*) = 2 and bool_or(x ->> 'name' = 'Nico Newcomer' and x #>> '{teamup,email}' = 'other@door.example')
     and bool_or(x ->> 'name' = 'Nell Never' and x -> 'teamup' = 'null')
   from jsonb_array_elements(public.admin_door() -> 'waiting') x where x ->> 'user_id' like 'f8100000%'));
select pg_temp.fails('door: an approval is for bootcamp or practice',
  format('select public.admin_approve_account(%L, ''both'')', :'AD_NEW'), 'Choose bootcamp or practice');
select pg_temp.fails('door: someone who plays here needs no approval',
  format('select public.admin_approve_account(%L, ''practice'')', :'AD_PLAYED'), 'Pat Played is already in');

-- Bootcamp first.
select public.admin_approve_account(:'AD_NEW', 'bootcamp');
select public.admin_approve_account(:'AD_NEW', 'bootcamp');
reset role;
select pg_temp.chk('door: approved for bootcamp, they get in and can book bootcamp but not a practice',
  public.door(:'AD_NEW') = 'bootcamp' and pg_temp.asks(:'AD_NEW', '/practices') is null
  and coalesce(public.join_problem(:'AD_NEW', :'AD_CAMP'), '') not like '%bootcamp%'
  and public.join_problem(:'AD_NEW', :'AD_PRACTICE') = 'Regular practices open to you after bootcamp.'
  and public.tournament_join_problem(:'AD_NEW') = 'Tournaments open to you after bootcamp.'
  and public.teamup_checkout_problem('membership', :'AD_NEW', null) = 'Memberships open to you after bootcamp.'
  and public.membership_purchase_terms(:'AD_NEW', null) ->> 'problem' = 'Memberships open to you after bootcamp.'
  and public.teamup_checkout_problem('pack', :'AD_NEW', null) is null);
select pg_temp.chk('door: they get one email about it',
  (select count(*) = 1 and bool_and(subject = 'You''re approved for bootcamp' 
      and body like '%https://app.example.test/#new-player%' and body like '%socials%')
  from public.email_outbox where user_id = :'AD_NEW' and kind = 'approved'));
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'AD_OLDCAMP', :'AD_NEW', 'field', 'confirmed', 'free');
select pg_temp.chk('door: a bootcamp session alone doesn''t open regular practices',
  public.door(:'AD_NEW') = 'bootcamp');
update public.settings set new_account_booking = 'none';
select pg_temp.chk('door: they can book bootcamp even while new accounts can''t book by themselves',
  coalesce(public.join_problem(:'AD_NEW', :'AD_CAMP'), '') not like '%new account%'
  and public.new_account_problem(:'AD_NEW', now()) is not null);
update public.settings set new_account_booking = 'any';
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
reset role;
insert into public.signups (practice_id, user_id, role, status) values (:'AD_CAMP', :'AD_NEW', 'field', 'waitlist');
set role authenticated;
select pg_temp.fails('door: nobody is taken off while they have a spot to come',
  format('select public.coach_remove_new_player(%L, true)', :'AD_NEW'), 'has a spot coming up');
reset role;
delete from public.signups where practice_id = :'AD_CAMP' and user_id = :'AD_NEW';
set role authenticated;
select public.coach_remove_new_player(:'AD_NEW', true);
reset role;
select pg_temp.chk('door: taken off after a bootcamp session, they wait instead of getting everything',
  public.door(:'AD_NEW') = 'waiting');
update public.profiles set cleared = false where id = :'AD_NEW';
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select public.coach_remove_new_player(:'AD_NEW', false);
select pg_temp.fails('door: clearing them to book isn''t a way around bootcamp',
  format('select public.coach_set_cleared(%L, true)', :'AD_NEW'), 'for practice first');
select pg_temp.chk('door: ...and they aren''t on the list of accounts to clear',
  not exists (select 1 from jsonb_array_elements(public.coach_accounts_to_clear()) x
    where x ->> 'user_id' = :'AD_NEW'));
select pg_temp.fails('door: an admin approves them for practice before inviting them to one',
  format('select public.coach_invite_new_player(%L, %L)', :'AD_NEW', :'AD_PRACTICE'),
  'Approve them for practice first');
select public.admin_approve_account(:'AD_NEW', 'practice');
update public.settings set new_account_booking = 'none';
reset role;
select pg_temp.chk('door: after bootcamp, an admin opens practices, which also counts as cleared to book',
  public.door(:'AD_NEW') = 'open' and public.account_cleared(:'AD_NEW') = 'admin'
  and public.new_account_problem(:'AD_NEW', now()) is null);

-- Taking someone off the list closes the door, and putting them back opens it again.
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select public.admin_approve_account(:'AD_NEVER', 'practice');
reset role;
insert into public.invites (practice_id, user_id) values (:'AD_PRACTICE', :'AD_NEVER');
set role authenticated;
select public.coach_remove_new_player(:'AD_NEVER', true);
reset role;
select pg_temp.chk('door: taken off the list, they wait again, even with an invitation left',
  public.door(:'AD_NEVER') = 'waiting'
  and exists (select 1 from public.invites where user_id = :'AD_NEVER' and practice_id = :'AD_PRACTICE'));
select pg_temp.chk('door: ...and an approval email that hadn''t gone out yet doesn''t',
  not exists (select 1 from public.email_outbox where user_id = :'AD_NEVER' and kind = 'approved' and sent_at is null));
delete from public.invites where user_id = :'AD_NEVER';
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select public.coach_remove_new_player(:'AD_NEVER', false);
reset role;
select pg_temp.chk('door: put back, they''re in', public.door(:'AD_NEVER') = 'open');

-- Someone who has been to a practice and isn't cleared to book is on that list, and someone at the door isn't.
update public.settings set new_account_booking = 'none', new_accounts_since = now() - interval '1 year';
update public.profiles set approved_for = null where id in (:'AD_NEW', :'AD_NEVER');
update public.player_intros set removed_at = now() where user_id in (:'AD_NEW', :'AD_NEVER');
delete from teamup.customers where linked_user in (:'AD_PLAYED', :'AD_NEVER');
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select pg_temp.chk('door: the list of accounts to clear leaves out who is waiting',
  (select bool_or(x ->> 'user_id' = :'AD_PLAYED') and not bool_or(x ->> 'user_id' = :'AD_NEVER')
   from jsonb_array_elements(public.coach_accounts_to_clear()) x));
reset role;

-- An email approved before its account.
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select pg_temp.fails('door: an approval needs an email', 'select public.admin_approve_email(''nobody'', ''practice'')',
  'Enter the email from their form');
select pg_temp.chk('door: approving an email says there''s no account yet',
  not public.admin_approve_email('  Fern@Door.example ', 'bootcamp'));
select pg_temp.chk('door: ...and lists it until the account is made',
  public.admin_door() -> 'emails' @> '[{"email": "fern@door.example", "for": "bootcamp"}]');
select public.admin_approve_email('gone@door.example', 'practice');
select public.admin_remove_approved_email('gone@door.example');
select pg_temp.fails('door: an approval that was used meanwhile can''t be taken back here',
  'select public.admin_remove_approved_email(''gone@door.example'')', 'look under New players');
reset role;
select pg_temp.chk('door: they''re told how to make the account, unless the approval was taken back first',
  (select count(*) = 1 and bool_and(to_email = 'fern@door.example' and body like '%https://app.example.test/#set-up%')
   from public.email_outbox where to_email in ('fern@door.example', 'gone@door.example')));
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (:'AD_FORM', 'Fern@door.example', null, '{"full_name": "Fern Form"}');
select pg_temp.chk('door: an address nobody has confirmed gets nobody in',
  public.door(:'AD_FORM') = 'waiting' and exists (select 1 from public.approved_emails));
update auth.users set email_confirmed_at = now() where id = :'AD_FORM';
select pg_temp.chk('door: once confirmed, they''re in and on the new players list, and the email is forgotten',
  public.door(:'AD_FORM') = 'bootcamp' and not exists (select 1 from public.approved_emails)
  and exists (select 1 from public.player_intros where user_id = :'AD_FORM' and experience = 'new'));
select pg_temp.as_user(:'AD_ADMIN');
set role authenticated;
select pg_temp.chk('door: approving the email of someone with an account approves the account',
  public.admin_approve_email('fern@door.example', 'practice'));
reset role;
select pg_temp.chk('door: ...for practice now', public.door(:'AD_FORM') = 'open');
select pg_temp.as_user(null);
rollback;
