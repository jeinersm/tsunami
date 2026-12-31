-- ---- Limits and conditions that no other test would notice losing (issue 326) ----
begin;
\set LC_ADMIN f3260000-0000-0000-0000-000000000001
\set LC_ONE f3260000-0000-0000-0000-000000000002
select pg_temp.acct(:'LC_ADMIN', 'Lee', 'Limits', date '1990-01-01');
select pg_temp.acct(:'LC_ONE', 'Lou', 'Limits', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'LC_ADMIN';

-- What the tables refuse, whoever is asking.
select pg_temp.fails('limits: a membership pause can''t end before it starts', format(
  'insert into public.membership_pauses (user_id, starts_on, ends_on) values (%L, ''2027-03-02'', ''2027-03-01'')',
  :'LC_ONE'), '"membership_pauses_check"', 'postgres');
select pg_temp.fails('limits: a pause''s note has 500 characters at most', format(
  'insert into public.membership_pauses (user_id, starts_on, ends_on, note)
   values (%L, ''2027-03-01'', ''2027-03-01'', repeat(''x'', 501))', :'LC_ONE'),
  '"membership_pauses_note_check"', 'postgres');
select pg_temp.fails('limits: a note in the award jar can''t be blank', format(
  'insert into public.award_notes (season, author, note) values (2027, %L, ''  '')', :'LC_ONE'),
  '"award_notes_note_check"', 'postgres');
select pg_temp.fails('limits: ...or longer than 280 characters', format(
  'insert into public.award_notes (season, author, note) values (2027, %L, repeat(''x'', 281))', :'LC_ONE'),
  '"award_notes_note_check"', 'postgres');
select pg_temp.fails('limits: a refund is for more than nothing', format(
  'insert into public.coach_refund_attempts (request_id, payment_id, actor_id, amount_cents)
   values (''limits-refund'', gen_random_uuid(), %L, 0)', :'LC_ADMIN'),
  '"coach_refund_attempts_amount_cents_check"', 'postgres');
select pg_temp.fails('limits: a message to the board is a question, a comment or a concern',
  'insert into public.member_feedback (kind, body) values (''other'', ''Hello'')',
  '"member_feedback_kind_check"', 'postgres');
select pg_temp.fails('limits: a pool can''t cost less than nothing',
  'insert into public.practice_costs (pool, what, cents, per, starts_on)
   values (''Limits Pool'', ''pool'', -1, ''hour'', ''2027-01-01'')', '"practice_costs_cents_check"', 'postgres');
select pg_temp.fails('limits: ...or more than $100,000',
  'insert into public.practice_costs (pool, what, cents, per, starts_on)
   values (''Limits Pool'', ''pool'', 10000001, ''hour'', ''2027-01-01'')', '"practice_costs_cents_check"', 'postgres');

-- Club events: one guest each at most, and the list says which are canceled.
\set LC_ON f3260000-0000-0000-0001-000000000001
\set LC_OFF f3260000-0000-0000-0001-000000000002
select pg_temp.as_user(:'LC_ADMIN');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(null);
insert into public.club_events (id, kind, title, starts_at, ends_at, cancelled_at)
  values (:'LC_ON', 'social', 'Still on', now() + interval '3 days', now() + interval '3 days 2 hours', null),
         (:'LC_OFF', 'social', 'Called off', now() + interval '4 days', now() + interval '4 days 2 hours', now());
select pg_temp.fails('limits: a player brings one guest at most', format(
  'insert into public.event_rsvps (event_id, user_id, guests) values (%L, %L, 2)', :'LC_ON', :'LC_ONE'),
  '"event_rsvps_guests_check"', 'postgres');
select pg_temp.as_user(:'LC_ONE');
select pg_temp.chk('club events: the list says which event is canceled, and only that one',
  public.club_events_feed() @> jsonb_build_array(
    jsonb_build_object('id', :'LC_ON', 'cancelled', false), jsonb_build_object('id', :'LC_OFF', 'cancelled', true)));
select pg_temp.as_user(null);

-- Paying for a pack holds the player's account credit, so a second checkout can't spend the same credit meanwhile.
insert into public.pack_purchases (user_id, price_cents, amount_cents, hold_expires_at)
  values (:'LC_ONE', 6500, 6500, now() + interval '30 minutes') returning id as lc_pack \gset
select pg_temp.holds_lock('account_credit:' || :'LC_ONE') as lc_locked_before \gset
select public.reserve_booking_checkout('pack', :'lc_pack', '{"customer":"cus_limits"}') ->> 'id' as lc_hold \gset
select pg_temp.chk('packs: starting to pay locks the player''s account credit',
  not :'lc_locked_before'::boolean and pg_temp.holds_lock('account_credit:' || :'LC_ONE'));

-- Stripe keeps a checkout for a day, so an admin can record that there was none only after 25 hours.
update public.pack_purchases set hold_expires_at = now() - interval '1 minute' where id = :'lc_pack';
create function pg_temp.can_record(p_pack uuid) returns boolean language sql as $$
  select (hold ->> 'can_record_absence')::boolean from jsonb_array_elements(public.coach_pack_checkout_holds()) hold
  where hold ->> 'id' = p_pack::text
$$;
select pg_temp.as_user(:'LC_ADMIN');
update public.booking_checkout_reservations set created_at = now() - interval '24 hours 59 minutes'
  where id = :'lc_hold';
select pg_temp.chk('packs: an unpaid checkout can''t be settled by hand before 25 hours',
  pg_temp.can_record(:'lc_pack') = false);
update public.booking_checkout_reservations set created_at = now() - interval '25 hours 1 minute' where id = :'lc_hold';
select pg_temp.chk('packs: ...and can after', pg_temp.can_record(:'lc_pack'));
select pg_temp.as_user(null);

-- The alert about errors looks at the last hour, for people who aren't signed in too.
delete from public.app_errors;
insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details, times, first_at)
  select 'error', 'limits-' || n, 'Broken', '', '', 'limits', '', '', 6, now() - interval '59 minutes'
  from generate_series(1, 5) n;
select pg_temp.chk('alerts: errors while signed out count for an hour', 'errors' = any (public.app_problems()));
update public.app_errors set first_at = now() - interval '61 minutes';
select pg_temp.chk('alerts: ...and no longer', 'errors' <> all (public.app_problems()));
rollback;
