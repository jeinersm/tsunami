-- ---- Checking in people who signed up in TeamUp, and gaps in the setting (20270107320000) ----
begin;
\set CI_ADMIN f9950000-0000-0000-0000-000000000001
\set CI_COACH f9950000-0000-0000-0000-000000000002
\set CI_A f9950000-0000-0000-0000-000000000003
\set CI_NOW f9950000-0000-0000-0000-000000000011
\set CI_LATER f9950000-0000-0000-0000-000000000012
\set CI_FULL f9950000-0000-0000-0000-000000000013
select pg_temp.acct(:'CI_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CI_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CI_A', 'Alex', 'Able', date '1990-01-01', '7651235');
update public.profiles set role = 'admin' where id = :'CI_ADMIN';
update public.profiles set role = 'coach' where id = :'CI_COACH';
insert into public.agreement_acceptances (user_id, agreement_id)
  select :'CI_A', a.id from public.current_agreements a on conflict do nothing;
update public.settings set new_account_booking = 'any' where id = 1;
insert into public.practices (id, title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents) values
  (:'CI_NOW', 'MLK Pool', now() + interval '10 minutes', now() + interval '2 hours', now() - interval '1 day', 9, 2, 0),
  (:'CI_LATER', 'MLK Pool', now() + interval '6 days', now() + interval '146 hours', now() - interval '1 day', 9, 2,
    1500),
  (:'CI_FULL', 'MLK Pool', now() + interval '7 days', now() + interval '170 hours', now() - interval '1 day', 9, 2, 0);
insert into teamup.customers (email, name, linked_user, emergency_name, notes) values
  ('guest.ci@example.test', 'Gus Guest', null, 'Pat Guest', 'Bad knee'),
  ('alex.ci@example.test', 'Alex Able', :'CI_A', null, null);
insert into teamup.attendances (email, customer_name, starts_at, class_type, status, practice_id, role) values
  ('guest.ci@example.test', 'Gus Guest', now(), 'Practice', 'registered', :'CI_NOW', 'field'),
  ('gone.ci@example.test', 'Gia Gone', now(), 'Practice', 'late cancelled', :'CI_NOW', 'field'),
  ('alex.ci@example.test', 'Alex Able', now(), 'Practice', 'registered', :'CI_NOW', 'field'),
  ('guest.ci@example.test', 'Gus Guest', now() + interval '6 days', 'Practice', 'registered', :'CI_LATER', 'goalie');
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup) values
  (:'CI_NOW', :'CI_A', 'field', 'confirmed', 'teamup', true) returning id as ci_spot \gset
select id as ci_guest from teamup.attendances where practice_id = :'CI_NOW' and email = 'guest.ci@example.test' \gset
select id as ci_later from teamup.attendances where practice_id = :'CI_LATER' \gset
select id as ci_alex from teamup.attendances where practice_id = :'CI_NOW' and email = 'alex.ci@example.test' \gset

select pg_temp.as_user(:'CI_A');
select pg_temp.fails('TeamUp check-in: players can''t see the list',
  format('select * from public.staff_teamup_roster(%L)', :'CI_NOW'), 'Coaches and admins only');
select pg_temp.fails('...or check anyone in', format('select public.staff_check_in_teamup(%s, true)', :'ci_guest'),
  'Coaches and admins only');
select pg_temp.as_user(:'CI_COACH');
select pg_temp.chk('...someone without an account is listed, with who to call',
  (select count(*) = 1 and bool_and(name = 'Gus Guest' and not has_account and emergency_name = 'Pat Guest'
    and staff_note = 'From TeamUp: Bad knee') from public.staff_teamup_roster(:'CI_NOW')));
select pg_temp.chk('...checks in', public.staff_check_in_teamup(:'ci_guest', true) is not null);
select pg_temp.chk('...and shows as here', (select here_at is not null from public.staff_teamup_roster(:'CI_NOW')));
select pg_temp.chk('...and can be undone', public.staff_check_in_teamup(:'ci_guest', false) is null);
select pg_temp.fails('...not days ahead', format('select public.staff_check_in_teamup(%s, true)', :'ci_later'),
  'opens 30 minutes');
select pg_temp.fails('...and someone with a spot here is checked in on that',
  format('select public.staff_check_in_teamup(%s, true)', :'ci_alex'), 'have a spot here');

-- A hold or a place on a waitlist from before signups moved to TeamUp isn't confirmed here afterward.
select pg_temp.as_user(null);
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) values
  (:'CI_LATER', :'CI_A', 'field', 'pending', 1500, now() + interval '20 minutes') returning id as ci_hold \gset
insert into public.signups (practice_id, user_id, role, status) values
  (:'CI_FULL', :'CI_A', 'field', 'waitlist') returning id as ci_wait \gset
insert into public.account_credit (user_id, cents, reason, note) values (:'CI_A', 5000, 'added', 'Test');
select pg_temp.as_user(:'CI_ADMIN');
select public.coach_set_teamup_signups(true, 'https://teamup.example/tsunami');
select pg_temp.fails('...an admin can''t mark a hold paid while signups are in TeamUp',
  format('select public.coach_mark_paid(%L)', :'ci_hold'), 'in TeamUp');
select pg_temp.fails('...or a waitlist place', format('select public.coach_mark_paid(%L)', :'ci_wait'), 'in TeamUp');
select pg_temp.as_user(:'CI_A');
select pg_temp.fails('...a spot from TeamUp changes role there', format('select public.switch_role(%L)', :'ci_spot'),
  'change it there');
select pg_temp.as_user(null);
select pg_temp.chk('...account credit isn''t spent on a hold',
  public.use_account_credit(:'ci_hold') ->> 'problem' like '%in TeamUp%'
  and public.account_balance(:'CI_A') = 5000);
insert into public.credits (user_id, kinds, granted, note) values (:'CI_A', '{practice}', 3, 'Test');
select public.membership_activated(:'CI_A');
select pg_temp.chk('...a membership or credits don''t confirm one',
  (select status = 'pending' from public.signups where id = :'ci_hold'));
select pg_temp.as_user(:'CI_ADMIN');
select public.coach_set_teamup_exception(:'CI_A', true);
select pg_temp.as_user(null);
select pg_temp.chk('...someone who signs up here again gets a spot that opened while they waited',
  (select status <> 'waitlist' from public.signups where id = :'ci_wait'));
rollback;
