\i supabase/migrations/20270101040000_pool_closure_checklist.sql

begin;
select gen_random_uuid() as pc_coach, gen_random_uuid() as pc_admin, gen_random_uuid() as pc_player,
  gen_random_uuid() as pc_waiting, gen_random_uuid() as pc_practice, gen_random_uuid() as pc_routine,
  gen_random_uuid() as pc_signup \gset
select pg_temp.acct(:'pc_coach', 'Checklist', 'Coach', date '1990-01-01');
select pg_temp.acct(:'pc_admin', 'Checklist', 'Admin', date '1990-01-01');
select pg_temp.acct(:'pc_player', 'Checklist', 'Player', date '1990-01-01');
select pg_temp.acct(:'pc_waiting', 'Checklist', 'Waiting', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'pc_coach';
update public.profiles set role = 'admin' where id = :'pc_admin';
insert into public.practices(id, title, starts_at, ends_at) values
  (:'pc_practice', 'Checklist pool', now() + interval '1 day', now() + interval '26 hours'),
  (:'pc_routine', 'Other pool', now() + interval '2 days', now() + interval '50 hours');
insert into public.signups(id, practice_id, user_id, role, status, paid_via, amount_cents, stripe_payment_intent)
values (:'pc_signup', :'pc_practice', :'pc_player', 'field', 'confirmed', 'stripe', 1500, 'pi_checklist');
insert into public.payments(user_id, signup_id, kind, description, amount_cents, stripe_id)
values (:'pc_player', :'pc_signup', 'drop_in', 'Practice', 1500, 'pi_checklist');
insert into public.signups(practice_id, user_id, role, status, paid_via) values
  (:'pc_practice', :'pc_waiting', 'field', 'waitlist', null),
  (:'pc_routine', :'pc_waiting', 'field', 'confirmed', 'membership');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  (:'pc_player', 'https://push.example.test/checklist-confirmed', 'key', 'auth'),
  (:'pc_waiting', 'https://push.example.test/checklist-waiting', 'key', 'auth');

select pg_temp.as_user(:'pc_coach');
set local role authenticated;
select public.coach_crisis_cancel_practice(:'pc_practice', p_publish => false);
select pg_temp.chk('closure checklist: queued notices and card refunds are still pending for staff',
  public.staff_pool_closure_checklist(:'pc_practice') @> '{"pool_called_at":null,"players_to_tell":2,"players_told":0,
    "refunds_needed":1,"refunds_sent":0}'
  and not public.staff_pool_closure_checklist(:'pc_practice') ? 'refunds_due_cents');
select pg_temp.chk('closure checklist: a coach can record their call',
  public.staff_mark_pool_called(:'pc_practice') @> '{"pool_called_by":"Checklist Coach"}');
select public.staff_pool_closure_checklist(:'pc_practice') ->> 'pool_called_at' as pc_called \gset
select pg_temp.as_user(:'pc_admin');
select pg_temp.chk('closure checklist: an admin sees refund amounts and a repeat keeps the first caller and time',
  public.staff_mark_pool_called(:'pc_practice') @> '{"pool_called_by":"Checklist Coach","refunds_due_cents":1500}'
  and public.staff_pool_closure_checklist(:'pc_practice') ->> 'pool_called_at' = :'pc_called');
select pg_temp.as_user(:'pc_player');
select pg_temp.fails('closure checklist: players cannot read the checklist',
  format('select public.staff_pool_closure_checklist(%L)', :'pc_practice'), 'Staff only');
select pg_temp.fails('closure checklist: players cannot mark the call',
  format('select public.staff_mark_pool_called(%L)', :'pc_practice'), 'Staff only');
select pg_temp.as_user(:'pc_coach', 'aal1');
select pg_temp.fails('closure checklist: staff need two-step sign-in',
  format('select public.staff_pool_closure_checklist(%L)', :'pc_practice'), 'two-step');
reset role;

-- The existing workers stamp real delivery and settled refund records.
update public.email_outbox set sent_at = now() where practice_id = :'pc_practice' and user_id = :'pc_player';
select public.cancel_practice_db(:'pc_routine', :'pc_admin');
update public.push_outbox set sent_at = now() where practice_id = :'pc_routine' or user_id = :'pc_player';
select pg_temp.as_user(:'pc_coach');
select pg_temp.chk('closure checklist: email and push to one player count once and another practice does not count',
  public.staff_pool_closure_checklist(:'pc_practice') @> '{"players_told":1,"refunds_sent":0}'
  and public.staff_pool_closure_checklist(:'pc_routine') @> '{"players_to_tell":1,"players_told":1}');
update public.push_outbox set sent_at = now() where practice_id = :'pc_practice';
select public.record_refund(:'pc_signup', 're_checklist', 1500, true);
select pg_temp.chk('closure checklist: both automated steps follow actual delivery and refund records',
  public.staff_pool_closure_checklist(:'pc_practice') @> '{"players_told":2,"refunds_sent":1}');
select pg_temp.as_user(:'pc_admin');
select pg_temp.chk('closure checklist: the admin sees the remaining refund amount drop to zero',
  public.staff_pool_closure_checklist(:'pc_practice') @> '{"refunds_due_cents":0}');
update public.practices set cancelled = false where id = :'pc_practice';
select pg_temp.fails('closure checklist: reopening clears the previous checklist',
  format('select public.staff_pool_closure_checklist(%L)', :'pc_practice'), 'Choose a canceled');
select pg_temp.as_user(null);
rollback;
