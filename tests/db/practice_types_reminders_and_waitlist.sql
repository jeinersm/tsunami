-- ---- What kind of practice it is (20261231100000) ----
\i supabase/migrations/20261231100000_practice_types.sql
begin;
\set PT_P 'f9000000-0000-0000-0000-000000000001'
\set PT_COACH 'f9000000-0000-0000-0000-000000000002'
\set PT_1 'f9000000-0000-0000-0000-000000000011'
\set PT_OC 'f9000000-0000-0000-0000-000000000012'
insert into auth.users (id, email, raw_user_meta_data) values (:'PT_P', 'pia@x.com', '{"full_name":"Pia Player"}'),
  (:'PT_COACH', 'cody@x.com', '{"full_name":"Cody Coach"}');
update public.profiles set role = 'coach' where id = :'PT_COACH';
insert into public.practices (id, kind, title, starts_at, ends_at) values
  (:'PT_1', 'practice', 'Type Pool', now() + interval '3 days', now() + interval '74 hours'),
  (:'PT_OC', 'olympic_club', 'Olympic Club', now() + interval '4 days', now() + interval '98 hours');
select pg_temp.chk('types: a practice starts with none',
  (select types = '{}' from public.practices where id = :'PT_1'));
set role authenticated;
select pg_temp.as_user(:'PT_COACH');
select public.coach_set_practice_types(:'PT_1', array['scrimmage', 'skills', 'scrimmage']);
select pg_temp.chk('types: a coach can choose more than one, kept once each in the usual order',
  (select types = array['skills', 'scrimmage'] from public.practices where id = :'PT_1'));
select pg_temp.fails('types: only the ones listed', format('select public.coach_set_practice_types(%L, %L)', :'PT_1',
  '{yoga}'), 'types listed');
select pg_temp.fails('types: not for Olympic Club', format('select public.coach_set_practice_types(%L, %L)', :'PT_OC',
  '{skills}'), 'Only practices');
select pg_temp.as_user(:'PT_P');
select pg_temp.fails('types: players cannot change them', format('select public.coach_set_practice_types(%L, %L)',
  :'PT_1', '{skills}'), 'Coaches only');
select pg_temp.as_user(:'PT_COACH', 'aal1');
select pg_temp.fails('types: nor a coach before two-step sign-in',
  format('select public.coach_set_practice_types(%L, %L)', :'PT_1', '{skills}'), 'Coaches only');
reset role;
select pg_temp.as_user(null);
set role anon;
select pg_temp.chk('types: visitors see them on the schedule',
  (select types = array['skills', 'scrimmage'] from public.public_schedule() where id = :'PT_1'));
reset role;
select pg_temp.chk('types: the activity log says who set them', exists (select 1 from public.activity_log
  where actor = :'PT_COACH' and practice_id = :'PT_1'
    and summary like 'Set the practice type for %: skills, scrimmage'));
rollback;

-- ---- Reminders before practice (20261231110000) ----
\i supabase/migrations/20261231110000_practice_reminders.sql
begin;
\set PR_A 'f9100000-0000-0000-0000-000000000001'
\set PR_B 'f9100000-0000-0000-0000-000000000002'
\set PR_C 'f9100000-0000-0000-0000-000000000003'
\set PR_D 'f9100000-0000-0000-0000-000000000004'
\set PR_1 'f9100000-0000-0000-0000-000000000011'
\set PR_2 'f9100000-0000-0000-0000-000000000012'
insert into auth.users (id, email, raw_user_meta_data) values (:'PR_A', 'ana@x.com', '{"full_name":"Ana A"}'),
  (:'PR_B', 'ben@x.com', '{"full_name":"Ben B"}'), (:'PR_C', 'cal@x.com', '{"full_name":"Cal C"}'),
  (:'PR_D', 'dee@x.com', '{"full_name":"Dee D"}');
insert into public.practices (id, title, starts_at, ends_at) values
  (:'PR_1', 'Reminder Pool', now() + interval '23 hours 50 minutes', now() + interval '26 hours'),
  (:'PR_2', 'Reminder Pool', now() + interval '20 hours', now() + interval '22 hours');
-- Ana, Ben and Dee booked days ago; Cal booked an hour after the 24-hour point of the second one.
insert into public.signups (practice_id, user_id, role, status, created_at) values
  (:'PR_1', :'PR_A', 'field', 'confirmed', now() - interval '3 days'),
  (:'PR_1', :'PR_B', 'field', 'confirmed', now() - interval '3 days'),
  (:'PR_1', :'PR_C', 'field', 'waitlist', now() - interval '3 days'),
  (:'PR_1', :'PR_D', 'field', 'confirmed', now() - interval '3 days'),
  (:'PR_2', :'PR_A', 'field', 'confirmed', now() - interval '3 days');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'PR_B', 'https://push.example.test/reminder', 'k', 'a');
create function pg_temp.reminded(p uuid) returns int language sql as $$
  select (select count(*) from public.email_outbox where user_id = p and kind = 'reminder')::int
       + 100 * (select count(*) from public.push_outbox where user_id = p and kind = 'reminder')::int $$;
select pg_temp.chk('reminders: off for everyone until they choose', public.queue_practice_reminders() = 0);
set role authenticated;
select pg_temp.as_user(:'PR_A');
select public.set_my_practice_reminder(24);
select pg_temp.chk('reminders: the choice is on the player''s own profile',
  (select practice_reminder_hours = 24 from public.my_profile()));
select pg_temp.fails('reminders: only the times listed', 'select public.set_my_practice_reminder(3)', 'times listed');
select pg_temp.as_user(:'PR_B');
select public.set_my_practice_reminder(24);
select pg_temp.as_user(:'PR_C');
select public.set_my_practice_reminder(24);
select pg_temp.as_user(:'PR_D');
select public.set_my_practice_reminder(12);
select pg_temp.as_user(null);
select pg_temp.fails('reminders: signed out, there is nothing to set', 'select public.set_my_practice_reminder(24)',
  'Sign in first');
reset role;
select pg_temp.chk('reminders: one each for the two due now', public.queue_practice_reminders() = 2);
select pg_temp.chk('reminders: by email without phone alerts, and to the phone alone with them',
  pg_temp.reminded(:'PR_A') = 1 and pg_temp.reminded(:'PR_B') = 100);
select pg_temp.chk('reminders: not on the waitlist, not before the chosen time',
  pg_temp.reminded(:'PR_C') = 0 and pg_temp.reminded(:'PR_D') = 0);
select pg_temp.chk('reminders: it says when and where, and links to the practice and the setting', exists (
  select 1 from public.email_outbox where user_id = :'PR_A' and subject like 'Reminder: Reminder Pool, % at %'
    and body like 'You have a spot at Reminder Pool. Can''t make it? Cancel %'
    and body like '%/#practice-' || :'PR_1' || '%' and body like '%/#account'));
select pg_temp.chk('reminders: never twice', public.queue_practice_reminders() = 0);
update public.practices set starts_at = starts_at - interval '10 minutes' where id = :'PR_1';
select pg_temp.chk('reminders: a practice that moves gets a new one', public.queue_practice_reminders() = 2);
update public.signups set reminded_for = null, created_at = now() - interval '5 minutes' where practice_id = :'PR_1';
select pg_temp.chk('reminders: none for someone who booked after that time', public.queue_practice_reminders() = 0);
update public.signups set created_at = now() - interval '3 days' where practice_id = :'PR_1';
update public.practices set cancelled = true where id = :'PR_1';
select pg_temp.chk('reminders: none for a canceled practice', public.queue_practice_reminders() = 0);
select public.close_account(:'PR_D');
select pg_temp.chk('reminders: closing an account clears the choice',
  (select practice_reminder_hours is null from public.profiles where id = :'PR_D'));
rollback;

-- ---- Faster waitlist offers close to the start (20261231120000) ----
\i supabase/migrations/20261231120000_faster_waitlist.sql
begin;
\set FW_1 'f9200000-0000-0000-0000-000000000001'
\set FW_2 'f9200000-0000-0000-0000-000000000002'
\set FW_3 'f9200000-0000-0000-0000-000000000003'
\set FW_P 'f9200000-0000-0000-0000-000000000011'
insert into auth.users (id, email, raw_user_meta_data) select x::uuid, 'fw' || n || '@x.com',
  jsonb_build_object('full_name', 'Fay W' || n)
  from unnest(array[:'FW_1', :'FW_2', :'FW_3']) with ordinality as l(x, n);
select pg_temp.chk('waitlist: James''s times: 15 minutes in the last 3 hours, open to all in the last 30 minutes',
  (select late_claim_hours = 3 and late_claim_minutes = 15 and open_claim_minutes = 30 from public.settings));
update public.settings set promo_hold_minutes = 30, auto_promote_hours = 3, quiet_start = null, quiet_end = null;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents) values
  (:'FW_P', 'Fast Pool', now() + interval '12 hours', now() + interval '14 hours', 0, 0, 1500);
-- Three people wait and one spot opens, with the practice this far away. Answers how long the first person has to claim
-- it, or null if nobody was offered it alone.
create function pg_temp.offer(p_before interval) returns interval language plpgsql as $$
declare out interval;
begin
  delete from public.payments where signup_id in
    (select id from public.signups where practice_id = 'f9200000-0000-0000-0000-000000000011');
  delete from public.signups where practice_id = 'f9200000-0000-0000-0000-000000000011';
  update public.practices set field_cap = 0 where id = 'f9200000-0000-0000-0000-000000000011';
  delete from public.email_outbox where practice_id = 'f9200000-0000-0000-0000-000000000011';
  update public.practices set starts_at = now() + p_before, ends_at = now() + p_before + interval '2 hours'
    where id = 'f9200000-0000-0000-0000-000000000011';
  insert into public.signups (id, practice_id, user_id, role, status, created_at)
    select ('f9200000-0000-0000-0000-00000000002' || n)::uuid, 'f9200000-0000-0000-0000-000000000011',
      ('f9200000-0000-0000-0000-00000000000' || n)::uuid, 'field', 'waitlist', now() - make_interval(hours => 9 - n)
    from generate_series(1, 3) n;
  update public.practices set field_cap = 1 where id = 'f9200000-0000-0000-0000-000000000011';
  select hold_expires_at - now() into out from public.signups
    where practice_id = 'f9200000-0000-0000-0000-000000000011' and status = 'pending';
  return out;
end $$;
select pg_temp.chk('waitlist: well before the start, 30 minutes as before',
  pg_temp.offer('12 hours') = interval '30 minutes');
select pg_temp.chk('waitlist: ...but never past 3 hours before the start',
  pg_temp.offer('3 hours 20 minutes') = interval '20 minutes');
select pg_temp.chk('waitlist: ...and never less than a short offer',
  pg_temp.offer('3 hours 5 minutes') = interval '15 minutes');
select pg_temp.chk('waitlist: in the last 3 hours, 15 minutes', pg_temp.offer('2 hours') = interval '15 minutes');
-- Friday night, 12 hours before a Saturday morning practice, with quiet hours ending 2 hours before it.
update public.settings set quiet_start = (now() at time zone 'America/Los_Angeles' - interval '1 hour')::time,
  quiet_end = (now() at time zone 'America/Los_Angeles' + interval '10 hours')::time;
select pg_temp.chk('waitlist: an offer made overnight ends 3 hours before the start, not after quiet hours',
  pg_temp.offer('12 hours') = interval '9 hours');
select pg_temp.chk('waitlist: ...and quiet hours don''t stretch a short one',
  pg_temp.offer('2 hours') = interval '15 minutes');
update public.settings set quiet_start = null, quiet_end = null;
select pg_temp.chk('waitlist: in the last 30 minutes nobody is offered it alone', pg_temp.offer('29 minutes') is null);
select pg_temp.chk('waitlist: ...everyone waiting is told at once',
  (select count(*) = 3 from public.email_outbox
  where practice_id = :'FW_P' and subject like 'First to claim: Fast Pool%'
    and body like '%claim it and pay gets it.%'));
select public.promote_waitlist(:'FW_P');
select pg_temp.chk('waitlist: ...once, however often the list is checked',
  (select count(*) = 3 from public.email_outbox where practice_id = :'FW_P'));
\set fw2 'f9200000-0000-0000-0000-000000000022'
\set fw3 'f9200000-0000-0000-0000-000000000023'
set role authenticated;
select pg_temp.as_user(:'FW_3');
select pg_temp.fails('waitlist: nobody can claim for someone else', format('select public.claim_open_spot(%L)', :'fw2'),
  'Signup not found');
select pg_temp.chk('waitlist: the last in line can take it, with 15 minutes to pay',
  (select status = 'pending' and amount_cents = 1500 and hold_expires_at = now() + interval '15 minutes'
   from public.claim_open_spot(:'fw3')));
select pg_temp.as_user(:'FW_2');
select pg_temp.fails('waitlist: the next person is told it''s gone, and stays on the list',
  format('select public.claim_open_spot(%L)', :'fw2'), 'claimed that spot first');
reset role;
select pg_temp.as_user(null);
-- The hold runs out: the two still waiting hear again at once.
update public.signups set hold_expires_at = now() where id = :'fw3';
select public.expire_holds();
select pg_temp.chk('waitlist: when that hold runs out, everyone still waiting is told again',
  (select count(*) = 5 from public.email_outbox where practice_id = :'FW_P')
  and (select status = 'cancelled' and cancel_reason = 'expired' from public.signups where id = :'fw3'));
select public.confirm_paid(:'fw3', 'pi_fw3', 'cs_fw3', 1500, null) as late_payment \gset
select pg_temp.chk('waitlist: a late payment takes the spot if it is still open', :'late_payment' = '{"ok": true}'
  and public.spots_taken(:'FW_P', 'field') = 1);
select pg_temp.offer('29 minutes');
set role authenticated;
select pg_temp.as_user(:'FW_2');
select pg_temp.chk('waitlist: claiming twice keeps the one hold',
  (select status = 'pending' from public.claim_open_spot(:'fw2'))
  and (select id = :'fw2' and status = 'pending' from public.claim_open_spot(:'fw2')));
reset role;
select pg_temp.as_user(null);
select pg_temp.offer('2 hours');
set role authenticated;
select pg_temp.as_user(:'FW_2');
select pg_temp.fails('waitlist: before the last 30 minutes, turns still count',
  format('select public.claim_open_spot(%L)', :'fw2'), 'next person on the waitlist');
reset role;
select pg_temp.as_user(null);
update public.profiles set tier_id = (select id from public.tiers where not can_sign_up limit 1) where id = :'FW_1';
select pg_temp.offer('29 minutes');
select pg_temp.chk('waitlist: a blocked player leaves the list instead of being told',
  (select status = 'cancelled' and cancel_reason = 'blocked' from public.signups
   where practice_id = :'FW_P' and user_id = :'FW_1')
  and (select count(*) = 2 from public.email_outbox where practice_id = :'FW_P'));
update public.profiles set tier_id = null where id = :'FW_1';
update public.settings set open_claim_minutes = 0;
select pg_temp.chk('waitlist: 0 minutes keeps turns to the end', pg_temp.offer('20 minutes') = interval '15 minutes');
update public.settings set late_claim_hours = 0;
select pg_temp.chk('waitlist: ...and 0 hours keeps long offers', pg_temp.offer('2 hours') = interval '30 minutes');
rollback;
