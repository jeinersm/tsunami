-- ---- 033: phone alerts (web push). Players turn them on per device; alerts queue only for people who did --------
\set PU 20330000-0000-0000-0000-0000000000a1
\set PU_N 20330000-0000-0000-0000-0000000000a2
\set PU_P 20330000-0000-0000-0000-0000000000b1
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PU', 'pia.push@x.com', '{"full_name":"Pia Push"}'), (:'PU_N', 'ned.nopush@x.com', '{"full_name":"Ned Nopush"}');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'PU_P', 'Push pool', now() + interval '3 days', now() + interval '3 days 2 hours', now() - interval '1 hour',
    now() + interval '2 days', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
  values (:'PU_P', :'PU', 'field', 'confirmed', 'membership', 0), (:'PU_P', :'PU_N', 'field', 'confirmed',
    'membership', 0);
select pg_temp.as_user(:'PU');
select pg_temp.fails('033: only https push addresses are accepted',
  'select public.save_push_subscription(''http://push.example/x'', ''key'', ''auth'')', 'not a push address');
select pg_temp.fails('...only from a known push service',
  'select public.save_push_subscription(''https://example.com/collect'', ''key'', ''auth'')', 'not a push address');
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/pia-1', 'p256-pia', 'auth-pia');
select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/pia-1', 'p256-pia2', 'auth-pia2');
select pg_temp.chk('033: a player turns on alerts on a device; saving it again updates it',
  (select count(*) = 1 and bool_and(p256dh = 'p256-pia2') from public.push_subscriptions where user_id = :'PU'));
select pg_temp.fails('033: players cannot read the subscriptions table', 'select * from public.push_subscriptions',
  'permission denied');
select pg_temp.fails('...or the push outbox', 'select * from public.push_outbox', 'permission denied');
reset role;
select public.queue_email(:'PU', 'promoted', 'A spot opened: Push pool',
  'Claim it within 2 hours.' || E'\n' || 'More text', :'PU_P');
select public.queue_email(:'PU_N', 'promoted', 'A spot opened: Push pool', 'Claim it within 2 hours.', :'PU_P');
select public.queue_email(:'PU', 'not_an_alert_kind', 'Something else', 'Body', null);
select public.queue_email(:'PU', 'owed', 'You owe $15.00 for Push pool',
  'Hi Pia,' || E'\n\n' || 'You were added to Push pool. You owe $15.00.', :'PU_P');
select pg_temp.chk('033: an alert skips the email''s greeting and shows what happened',
  (select body = 'You were added to Push pool. You owe $15.00.' from public.push_outbox where user_id = :'PU'
    and kind = 'owed'));
delete from public.push_outbox where kind = 'owed';
select pg_temp.chk('033: an emailed alert (a spot opened) also queues a phone alert, only for people who turned them'
    ' on',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'promoted'
    and title = 'A spot opened: Push pool'
     and body = 'Claim it within 2 hours.' and url = '/#practice-' || :'PU_P')
  and not exists (select 1 from public.push_outbox where user_id = :'PU_N')
  and not exists (select 1 from public.push_outbox where kind = 'not_an_alert_kind'));
update public.practices set starts_at = starts_at + interval '1 hour',
  ends_at = ends_at + interval '1 hour' where id = :'PU_P';
select pg_temp.chk('033: moving a practice alerts the people signed up',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'practice_changed'
    and title like 'Changed: Push pool%' and url = '/#practice-' || :'PU_P'));
update public.practices set note = 'Bring a cap' where id = :'PU_P';
select pg_temp.chk('...a change to just the note does not',
  (select count(*) = 1 from public.push_outbox where kind = 'practice_changed'));
select public.cancel_practice_db(:'PU_P', :'D');
select pg_temp.chk('033: cancelling a practice alerts the people who were signed up',
  (select count(*) = 1 from public.push_outbox where user_id = :'PU' and kind = 'practice_cancelled'
    and title like 'Canceled: Push pool%' and url = '/#practice-' || :'PU_P'));
begin;
select public.queue_email(:'PU', 'tournament', 'Pay for Push Cup',
  'Pay here: https://app.test/#tournaments/' || :'PU_P');
select public.queue_email(:'PU', 'tournament', 'Push Cup', 'It starts Saturday.');
select public.queue_email(:'PU', 'payment_failed', 'Payment failed',
  'Fix it: https://app.test/#account/membership (Here).');
select public.queue_email(:'PU', 'owed', 'You owe $15.00', 'Pay here: https://app.test/?pay=1', :'PU_P');
select pg_temp.chk('479: a phone alert opens the same part of the app as its email',
  (select array_agg(url order by id) = array['/#tournaments/' || :'PU_P', '/#tournaments', '/#account/membership',
    '/#practices'] from (select id, url from public.push_outbox where user_id = :'PU' order by id desc limit 4) last));
rollback;
select public.push_batch(10) as pu_batch \gset
select pg_temp.chk('033: the sender gets each alert with the devices to send it to',
  jsonb_array_length(:'pu_batch'::jsonb) = 3
  and (select bool_and(jsonb_array_length(b -> 'subscriptions') = 1
    and b -> 'subscriptions' -> 0 ->> 'endpoint' = 'https://fcm.googleapis.com/fcm/send/pia-1')
       from jsonb_array_elements(:'pu_batch'::jsonb) b));
select public.push_done((:'pu_batch'::jsonb -> 0 ->> 'id')::bigint, true, null,
  array['https://fcm.googleapis.com/fcm/send/pia-1']);
select pg_temp.chk('033: a sent alert is marked sent, and a device the push service says is gone is forgotten',
  (select sent_at is not null from public.push_outbox where id = (:'pu_batch'::jsonb -> 0 ->> 'id')::bigint)
  and not exists (select 1 from public.push_subscriptions where endpoint =
    'https://fcm.googleapis.com/fcm/send/pia-1'));
select pg_temp.chk('...and alerts for someone with no devices left are dropped, not retried',
  jsonb_array_length(public.push_batch(10)) = 0);
select pg_temp.chk('...(marked as having no device)',
  (select count(*) = 2 from public.push_outbox where user_id = :'PU' and sent_at is null
    and last_error = 'No device to send to.' and attempts >= 5));
select pg_temp.chk('033: a request to send goes out only when something is waiting',
  public.request_push_send() is null);
select pg_temp.as_user(:'PU');
select public.save_push_subscription('https://web.push.apple.com/pia-2', 'k', 'a');
select public.remove_push_subscription('https://web.push.apple.com/pia-2');
select pg_temp.chk('033: turning alerts off forgets the device',
  not exists (select 1 from public.push_subscriptions where user_id = :'PU'));
select pg_temp.fails('033: players cannot take the send queue', 'select public.push_batch(10)', 'permission denied');
select pg_temp.as_user(null);

-- ---- 027/030/033 and closing an account: what this round added is forgotten too -------------------------------
\set CL 20330000-0000-0000-0000-0000000000c1
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (:'CL', 'cleo.close@x.com', '{"full_name":"Cleo Close"}');
update public.profiles set allergies = 'Peanuts' where id = :'CL';
insert into public.staff_notes (user_id, note) values (:'CL', 'Prefers the deep end');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'CL',
  'https://fcm.googleapis.com/fcm/send/cleo', 'k', 'a');
insert into public.push_outbox (user_id, kind, title) values (:'CL', 'promoted', 'A spot opened');
insert into public.membership_pauses (user_id, starts_on, ends_on, note) values (:'CL', current_date - 30,
  current_date - 20, 'Broken wrist');
select public.close_account(:'CL');
select pg_temp.chk('closing an account clears allergies and the staff note (027)',
  (select allergies is null from public.profiles where id = :'CL')
    and not exists (select 1 from public.staff_notes where user_id = :'CL'));
select pg_temp.chk('...the reasons given for pauses, which can be about health (030)',
  (select bool_and(note is null) from public.membership_pauses where user_id = :'CL'));
select pg_temp.chk('...and its phone alert devices and waiting alerts (033)',
  not exists (select 1 from public.push_subscriptions where user_id = :'CL')
    and not exists (select 1 from public.push_outbox where user_id = :'CL'));
