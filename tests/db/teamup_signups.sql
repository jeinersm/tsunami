-- ---- Practice signups in TeamUp (20270107260000) ----
begin;
\set TS_ADMIN f9920000-0000-0000-0000-000000000001
\set TS_COACH f9920000-0000-0000-0000-000000000002
\set TS_A f9920000-0000-0000-0000-000000000003
\set TS_B f9920000-0000-0000-0000-000000000004
\set TS_C f9920000-0000-0000-0000-000000000005
\set TS_FULL f9920000-0000-0000-0000-000000000011
\set TS_OPEN f9920000-0000-0000-0000-000000000012
\set TS_NOW f9920000-0000-0000-0000-000000000013
\set TS_SOON f9920000-0000-0000-0000-000000000014
\set TS_T f9920000-0000-0000-0000-000000000021
\set TS_URL https://teamup.example/tsunami
select pg_temp.acct(:'TS_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'TS_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TS_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'TS_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'TS_C', 'Cam', 'Chen', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'TS_ADMIN';
update public.profiles set usaw_number = '7651234' where id = :'TS_C';
update public.profiles set role = 'coach' where id = :'TS_COACH';
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'TS_A', :'TS_B', :'TS_C']::uuid[]) u
  on conflict do nothing;
update public.settings set new_account_booking = 'any' where id = 1;
insert into public.practices (id, title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents) values
  (:'TS_FULL', 'MLK Pool', now() + interval '5 days', now() + interval '122 hours', now() - interval '1 day', 1, 1, 0),
  (:'TS_OPEN', 'MLK Pool', now() + interval '6 days', now() + interval '146 hours',
    now() - interval '1 day', 9, 2, 1500),
  (:'TS_NOW', 'MLK Pool', now() - interval '3 hours', now() - interval '1 hour', now() - interval '1 day', 9, 2, 0),
  (:'TS_SOON', 'MLK Pool', now() + interval '10 minutes', now() + interval '2 hours',
    now() - interval '1 day', 9, 2, 0);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'TS_FULL', :'TS_A', 'field', 'confirmed', 'free');
insert into public.signups (practice_id, user_id, role, status) values (:'TS_FULL', :'TS_B', 'field', 'waitlist');
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at) values
  (:'TS_OPEN', :'TS_B', 'field', 'pending', 0, now() + interval '20 minutes') returning id as ts_hold \gset
insert into public.tournaments (id, name, starts_on, ends_on, response_due_on, field_cap, goalie_cap)
  values (:'TS_T', 'TeamUp Test Cup', public.pacific_today() + 30, public.pacific_today() + 31,
    public.pacific_today() + 10, 12, 2);

select pg_temp.chk('TeamUp signups: off to begin with',
  public.teamup_signup_url() is null and public.teamup_signup_message(:'TS_C') is null);
select pg_temp.as_user(:'TS_COACH');
select pg_temp.fails('...only an admin turns it on',
  format('select public.coach_set_teamup_signups(true, %L)', :'TS_URL'), 'Admins only');
select pg_temp.as_user(:'TS_ADMIN');
select pg_temp.fails('...not without an address',
    'select public.coach_set_teamup_signups(true, null)', 'Add the TeamUp');
select pg_temp.fails('...or with half of one', 'select public.coach_set_teamup_signups(true, ''teamup.example'')',
  'starts with https');
select pg_temp.fails('...or by changing the settings row',
  format('update public.settings set teamup_signups_at = now(), teamup_url = %L where id = 1', :'TS_URL'),
  'Practice signups in TeamUp');
select pg_temp.chk('...and the admin sees who has spots here first',
  (public.coach_teamup_signups() ->> 'spots')::int >= 1 and (public.coach_teamup_signups() ->> 'waiting')::int >= 1);
select public.coach_set_teamup_signups(true, ' https://teamup.example/tsunami ');
select pg_temp.chk('TeamUp signups: on, with who did it, and logged',
  public.teamup_signup_url() = :'TS_URL'
  and (select teamup_signups_by = :'TS_ADMIN'::uuid from public.settings where id = 1)
  and exists (select 1 from public.activity_log where action = 'teamup_signups' and actor = :'TS_ADMIN'::uuid));

select pg_temp.as_user(:'TS_C');
select pg_temp.fails('...a player can''t take a spot', format('select public.claim_spot(%L, %L)', :'TS_OPEN', 'field'),
  'Sign up there: https://teamup.example/tsunami');
select pg_temp.fails('...or join a waitlist',
    format('select public.claim_spot(%L, %L)', :'TS_FULL', 'field'), 'TeamUp');
select pg_temp.chk('...and the card says where to go',
  public.my_price(:'TS_OPEN') ->> 'problem' like '%https://teamup.example/tsunami');
select pg_temp.chk('...nor buy a membership or a pack',
  public.pack_problem(:'TS_C') like '%sold in TeamUp%'
  and not exists (select 1 from jsonb_each(public.my_membership_terms()) t
    where t.value ->> 'problem' not like '%sold in TeamUp%'));
select pg_temp.as_user(:'TS_B');
select pg_temp.fails('...or claim one that was held',
    format('select public.claim_held_spot(%L)', :'ts_hold'), 'TeamUp');
select pg_temp.as_user(null);
select pg_temp.fails('...and no practice Checkout opens',
  format('select public.reserve_booking_checkout(%L, %L, %L)', 'practice', :'ts_hold', '{}'), 'TeamUp', 'service_role');
select pg_temp.fails('...nor a pack purchase', format('select public.start_pack_purchase(%L)', :'TS_C'), 'TeamUp',
  'service_role');
select pg_temp.fails('...nor a membership Checkout',
  format('select public.reserve_recurring_checkout(%L, %L, %L, %L)', :'TS_C', gen_random_uuid(), '{}', '{}'),
  'TeamUp', 'service_role');

select pg_temp.as_user(:'TS_ADMIN');
select pg_temp.fails('...staff can''t invite someone', format('select public.coach_invite(%L, %L)', :'TS_OPEN',
  (select email from public.profiles where id = :'TS_C')), 'invite them there');
select pg_temp.as_user(:'TS_COACH');
select pg_temp.fails('...or add a walk-in', format('select public.coach_add_player(%L, %L, %L)', :'TS_SOON', :'TS_C',
  'field'), 'add them there');
select public.coach_add_player(:'TS_NOW', :'TS_C', 'field');
select pg_temp.chk('...except at a practice from before the change',
  exists (select 1 from public.signups where practice_id = :'TS_NOW' and user_id = :'TS_C' and status = 'confirmed'));

-- Alex keeps the spot, and can give it up. Blair isn't moved into it, because Blair would find out here.
select pg_temp.chk('TeamUp signups: people keep the spots they had',
  (select status = 'confirmed' from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_A'));
reset role;
select public.cancel_signup_db((select id from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_A'),
  :'TS_A', false);
select pg_temp.chk('...a spot given up isn''t offered to the waitlist',
  (select status = 'cancelled' from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_A')
  and (select status = 'waitlist' and promoted_at is null from public.signups
    where practice_id = :'TS_FULL' and user_id = :'TS_B'));

-- An invitation from the new player waitlist sends them to TeamUp, and nothing says to renew in the app.
insert into public.player_intros (user_id, experience) values (:'TS_B', 'new');
select pg_temp.as_user(:'TS_ADMIN');
select public.coach_set_features('{"waitlist_intake": true}');
select public.coach_invite_new_player(:'TS_B', :'TS_OPEN');
reset role;
select pg_temp.chk('TeamUp signups: a new player''s invitation links to TeamUp, not to the practice here',
  (select body like '%Sign up here: https://teamup.example/tsunami%' and body not like '%#practice-%'
    from public.email_outbox where user_id = :'TS_B' and kind = 'new_player'));
insert into public.memberships (user_id, plan_id, status, current_period_end)
  select :'TS_A', id, 'active', now() + interval '10 days' from public.plans where billing = 'once' limit 1;
select pg_temp.chk('...and nobody is told to renew their membership in the app',
  public.queue_membership_reminders() = 0
  and (select reminded_at is null from public.memberships where user_id = :'TS_A'));

-- A spot that came from TeamUp is canceled there, and its reminder says so. An admin can still take it off the list.
insert into public.signups (practice_id, user_id, role, status, paid_via, from_teamup)
  values (:'TS_OPEN', :'TS_A', 'field', 'confirmed', 'teamup', true) returning id as ts_carried \gset
select pg_temp.fails('TeamUp signups: a spot from TeamUp is canceled there',
  format('select public.cancel_signup_db(%L, %L, false)', :'ts_carried', :'TS_A'),
  'cancel it there: https://teamup.example/tsunami', 'service_role');
update public.profiles set practice_reminder_hours = 24 where id = :'TS_A';
update public.signups set created_at = now() - interval '3 days' where id = :'ts_carried';
update public.practices set starts_at = now() + interval '23 hours', ends_at = now() + interval '25 hours'
  where id = :'TS_OPEN';
select public.queue_practice_reminders();
select pg_temp.chk('...and its reminder says so', (select body like '%Cancel it in TeamUp, where you signed up.%'
  from public.email_outbox where user_id = :'TS_A' and kind = 'reminder' order by id desc limit 1));
update public.practices set starts_at = now() + interval '6 days', ends_at = now() + interval '146 hours'
  where id = :'TS_OPEN';
select public.cancel_signup_db(:'ts_carried', :'TS_ADMIN', false);

-- A named player signs up and pays here while everyone else is in TeamUp.
select pg_temp.as_user(:'TS_C');
select pg_temp.fails('TeamUp signups: only an admin names who signs up here anyway',
  format('select public.coach_set_teamup_exception(%L, true)', :'TS_C'), 'Admins only');
select pg_temp.as_user(:'TS_ADMIN');
select public.coach_set_teamup_exception(:'TS_C', true);
select public.coach_set_teamup_exception(:'TS_C', true);
select pg_temp.chk('...and sees them listed', public.coach_teamup_signups() -> 'here' =
  jsonb_build_array(jsonb_build_object('id', :'TS_C', 'behind', false, 'name', 'Cam Chen')));
select pg_temp.as_user(:'TS_C');
select pg_temp.chk('...so they aren''t sent to TeamUp', public.teamup_signup_url() is null
  and public.my_price(:'TS_OPEN') ->> 'problem' is null
  and coalesce(public.pack_problem(:'TS_C'), '') not like '%TeamUp%');
select pg_temp.chk('...and can take a spot', (public.claim_spot(:'TS_OPEN', 'field')).status = 'pending');
select pg_temp.as_user(null);
select pg_temp.chk('...and pay for it or for a membership',
  public.teamup_checkout_problem('practice', :'TS_C', gen_random_uuid()) is null
  and public.teamup_checkout_problem('membership', :'TS_C', null) is null
  and public.teamup_checkout_problem('membership', :'TS_B', null) is not null);
-- The free spot at the full practice goes to the named player, past the person who has waited longer.
insert into public.signups (practice_id, user_id, role, status) values (:'TS_FULL', :'TS_C', 'field', 'waitlist');
select public.promote_waitlist(:'TS_FULL');
select pg_temp.chk('...and only they move off a waitlist',
  (select status <> 'waitlist' from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_C')
  and (select status = 'waitlist' from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_B'));
delete from public.signups where user_id = :'TS_C' and practice_id in (:'TS_FULL', :'TS_OPEN');
select pg_temp.as_user(:'TS_ADMIN');
select public.coach_set_teamup_exception(:'TS_C', false);
select pg_temp.as_user(:'TS_C');
select pg_temp.chk('...until an admin takes them off the list', public.teamup_signup_url() = :'TS_URL');
select pg_temp.as_user(null);

-- Tournaments take answers as before.
select pg_temp.as_user(:'TS_C');
select pg_temp.chk('TeamUp signups: players still answer In for a tournament',
  public.answer_tournament(:'TS_T', 'in', 'field') ->> 'answer' = 'in');
select pg_temp.as_user(null);
select pg_temp.chk('...and pay for one',
    public.teamup_checkout_problem('tournament', :'TS_C', gen_random_uuid()) is null);

select pg_temp.as_user(:'TS_ADMIN');
select public.coach_set_teamup_signups(false);
select pg_temp.chk('TeamUp signups: off again, with the address kept for next time',
  public.teamup_signup_url() is null and (select teamup_url = :'TS_URL' and teamup_signups_by is null
    from public.settings where id = 1));
select pg_temp.chk('...and the waitlist moves again',
  (select status in ('pending', 'confirmed') from public.signups where practice_id = :'TS_FULL' and user_id = :'TS_B'));
select pg_temp.fails('...once', 'select public.coach_set_teamup_signups(false)', 'already sign up');
select pg_temp.as_user(:'TS_C');
select pg_temp.chk('...and players can book here', (public.claim_spot(:'TS_OPEN', 'field')).status is not null);
select pg_temp.as_user(null);
rollback;
