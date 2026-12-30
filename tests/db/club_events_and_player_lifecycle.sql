-- Club events, volunteer shifts and money outside Stripe (Wave 6, PR 21).
begin;
\set CE_ADMIN c2100000-0000-0000-0000-000000000001
\set CE_COACH c2100000-0000-0000-0000-000000000002
\set CE_A c2100000-0000-0000-0000-000000000003
\set CE_B c2100000-0000-0000-0000-000000000004
select pg_temp.acct(:'CE_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'CE_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CE_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'CE_B', 'Blair', 'Baker', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CE_ADMIN';
update public.profiles set role = 'coach' where id = :'CE_COACH';
create function pg_temp.ce_save(p_id uuid, p_shifts jsonb, p_title text default 'Pride Picnic', p_guests boolean
  default true, p_link text default 'https://www.zeffy.com/x') returns uuid language sql as $$
  select public.coach_save_club_event(p_id, 'social', p_title, 'Dolores Park', now() + interval '3 days',
    now() + interval '3 days 4 hours', 'Bring a dish.', p_link, p_guests, p_shifts)
$$;
grant execute on function pg_temp.ce_save(uuid, jsonb, text, boolean, text) to authenticated;
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: refused while the feature is off', 'select pg_temp.ce_save(null, null)',
  'Club events are off');
select pg_temp.as_user(:'CE_ADMIN');
select public.coach_set_features('{"club_events": true}');
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: players cannot add one', 'select pg_temp.ce_save(null, null)', 'Coaches and admins only');
select pg_temp.fails('events: players cannot read the tables', 'select * from public.event_rsvps', 'permission denied');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: links have to be https', 'select pg_temp.ce_save(null, null, p_link => ''http://x.com'')',
  'valid https');
select pg_temp.fails('events: a shift needs places', 'select pg_temp.ce_save(null, ''[{"title": "Setup"}]'')',
  'between 1 and 100 places');
select pg_temp.ce_save(null, '[{"title": "Setup", "slots": 1}, {"title": "Cleanup", "slots": "3"}]') as ce \gset
select public.club_events_feed() -> 0 -> 'shifts' as ce_shifts \gset
select :'ce_shifts'::jsonb -> 0 ->> 'id' as ce_setup \gset
select pg_temp.as_user(:'CE_A');
select public.answer_club_event(:'ce', true, 1);
select pg_temp.fails('events: one guest at most', format('select public.answer_club_event(%L, true, 2)', :'ce'),
  'one guest');
select pg_temp.as_user(:'CE_B');
select public.take_event_shift(:'ce_setup', true);
select pg_temp.chk('events: players see the count with guests, short names and open places, but not who has a shift',
  (public.club_events_feed() -> 0) @> '{"count": 3, "going": ["Alex A. +1", "Blair B."], "my_guests": 0}'
  and (public.club_events_feed() #> '{0,shifts,0}') @> '{"taken": 1, "mine": true, "people": null}');
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: a full shift is refused', format('select public.take_event_shift(%L, true)', :'ce_setup'),
  'That shift is full');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('events: a taken shift cannot be removed', format('select pg_temp.ce_save(%L, ''[]'')', :'ce'),
  'can''t be removed');
select pg_temp.ce_save(:'ce', jsonb_build_array((:'ce_shifts'::jsonb -> 0) || '{"slots": 2}'), 'Picnic', false);
select pg_temp.chk('events: an edit keeps the taken shift, and drops the free one and guests who aren''t allowed',
  (public.club_events_feed() -> 0) @> '{"title": "Picnic", "count": 2}'
  and jsonb_array_length(public.club_events_feed() #> '{0,shifts}') = 1);
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: no guests at a members-only event',
  format('select public.answer_club_event(%L, true, 1)', :'ce'), 'members only');
select pg_temp.as_user(:'CE_B');
select public.answer_club_event(:'ce', false);
select pg_temp.chk('events: not going gives the shift back too',
  (public.club_events_feed() -> 0) @> '{"count": 1, "my_guests": null}'
  and (public.club_events_feed() #> '{0,shifts,0}') @> '{"taken": 0, "mine": false}');
select public.take_event_shift(:'ce_setup', true);

select pg_temp.as_user(:'CE_ADMIN');
select public.coach_set_features('{"volunteer_ledger": true, "off_stripe_ledger": true}');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('volunteers: a shift counts once the event has started',
  format('select public.coach_log_volunteer(%L, null, null, %L)', :'CE_B', :'ce_setup'), 'once the event has started');
reset role;
update public.club_events set starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour';
select pg_temp.as_user(:'CE_COACH');
select public.coach_log_volunteer(:'CE_B', null, null, :'ce_setup');
select public.coach_log_volunteer(:'CE_B', null, null, :'ce_setup');
select public.coach_log_volunteer(:'CE_B', (now() at time zone 'America/Los_Angeles')::date, 'Lookout booth');
select pg_temp.fails('volunteers: coaches cannot read the club''s record',
  'select public.coach_volunteer_record(current_date, current_date)', 'Admins only');
select pg_temp.fails('events: over is over', format('select public.take_event_shift(%L, true)', :'ce_setup'),
  'That event is over');
select pg_temp.as_user(:'CE_B');
select public.set_my_abc_certificate(date '2028-01-31');
select pg_temp.chk('volunteers: a member sees their shifts and certificate',
  (public.my_volunteering() ->> 'this_quarter')::int between 1 and 2
  and public.my_volunteering() @> '{"shifts": [{"what": "Picnic: Setup"}, {"what": "Lookout booth"}],
    "abc_cert_expires": "2028-01-31"}');
select pg_temp.chk('volunteers: the shifts, event and certificate are in their own data',
  (select count(*) from jsonb_array_elements(public.my_data() -> 'club_records') r
   where r ->> 'record' in ('Volunteer shift', 'Club event', 'ABC certificate')) = 4);
select pg_temp.fails('outside money: players cannot see it', 'select * from public.coach_off_stripe(current_date,
  current_date)', 'Admins only');
select pg_temp.as_user(:'CE_COACH');
select pg_temp.fails('outside money: coaches cannot see it', 'select * from public.coach_off_stripe(current_date,
  current_date)', 'Admins only');
select pg_temp.as_user(:'CE_ADMIN');
select pg_temp.chk('volunteers: the record lists each finished shift once, and certificates',
  jsonb_array_length(public.coach_volunteer_record(current_date - 2, current_date + 2) -> 'shifts') = 2
  and public.coach_volunteer_record(current_date - 2, current_date + 2) @>
    '{"certificates": [{"name": "Blair Baker", "expires_on": "2028-01-31"}]}');
select public.coach_add_off_stripe((now() at time zone 'America/Los_Angeles')::date, 'zeffy', 'fundraising', 12050,
  'Raffle') as ce_off \gset
select pg_temp.fails('outside money: an amount above zero', 'select public.coach_add_off_stripe(current_date - 1,
  ''cash'', ''expense'', 0)', 'Enter an amount');
select pg_temp.chk('outside money: an entry shows in its period and is logged',
  (select amount_cents = 12050 from public.coach_off_stripe(current_date - 2, current_date + 2))
  and exists (select 1 from public.activity_log where action = 'off_stripe'
              and summary = 'Recorded $120.50 outside Stripe (zeffy, fundraising)'));
select public.coach_remove_off_stripe(:'ce_off');
select pg_temp.chk('outside money: an entry can be removed',
  not exists (select 1 from public.coach_off_stripe(current_date - 2, current_date + 2)));
reset role;
update public.club_events set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CE_A', 'https://push.example/ce', 'k', 'a');
select pg_temp.as_user(:'CE_COACH');
select public.coach_cancel_club_event(:'ce');
select public.coach_cancel_club_event(:'ce');
reset role;
select pg_temp.chk('events: cancelling tells people who are going, once',
  (select count(*) from public.push_outbox where user_id = :'CE_A' and title = 'Canceled: Picnic') = 1);
select pg_temp.as_user(:'CE_A');
select pg_temp.fails('events: a cancelled event takes no answers',
  format('select public.answer_club_event(%L, true)', :'ce'), 'That event is canceled');
reset role;
select public.close_account(:'CE_B');
select pg_temp.chk('events and volunteers: closing an account removes its records',
  not exists (select 1 from public.event_rsvps where user_id = :'CE_B')
  and not exists (select 1 from public.volunteer_shifts where user_id = :'CE_B')
  and (select abc_cert_expires is null from public.profiles where id = :'CE_B'));
rollback;

-- Pausing your own membership, coming back, introductions and tournament extras (Wave 6, PR 22).
begin;
\set LC_ADMIN c2200000-0000-0000-0000-000000000001
\set LC_A c2200000-0000-0000-0000-000000000002
\set LC_B c2200000-0000-0000-0000-000000000003
\set LC_PLAN c2200000-0000-0000-0000-0000000000f1
\set LC_P c2200000-0000-0000-0000-0000000000f2
\set LC_OLD c2200000-0000-0000-0000-0000000000f3
\set LC_T c2200000-0000-0000-0000-0000000000f4
select pg_temp.acct(:'LC_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'LC_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'LC_B', 'Blair', 'Baker', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'LC_ADMIN';
select (now() at time zone 'America/Los_Angeles')::date as lc_today \gset
insert into public.plans (id, name, amount_cents, interval, interval_count, practices_per_month)
  values (:'LC_PLAN', 'Pause plan', 6000, 'month', 1, 8);
insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
  values (:'LC_A', :'LC_PLAN', 'sub_lc', 'active', now() + interval '20 days', 'stripe');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'LC_P', 'Lifecycle', ((:'lc_today'::date + 5) + time '19:07') at time zone 'America/Los_Angeles',
    ((:'lc_today'::date + 5) + time '21:00') at time zone 'America/Los_Angeles', now() - interval '1 day',
    now() + interval '4 days', 1500),
  (:'LC_OLD', 'Long ago', now() - interval '120 days', now() - interval '119 days 22 hours',
    now() - interval '130 days', now() - interval '121 days', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via, created_at)
  values (:'LC_P', :'LC_A', 'field', 'confirmed', 'membership', now()),
    (:'LC_OLD', :'LC_B', 'field', 'confirmed', 'free', now() - interval '125 days');
create function pg_temp.lc_pause(p_from int, p_days int) returns jsonb language sql as $$
  select public.pause_my_membership(d + p_from, d + p_from + p_days - 1)
  from (select (now() at time zone 'America/Los_Angeles')::date as d) x
$$;
grant execute on function pg_temp.lc_pause(int, int) to authenticated;
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: refused while switched off', 'select pg_temp.lc_pause(3, 14)', 'pauses are off');
select pg_temp.fails('own pause: players cannot change the limits', 'select public.coach_set_pause_limits(1, 5, 1)',
  'Admins only');
select pg_temp.chk('coming back and introductions: nothing to show while switched off',
  public.my_welcome_back() is null and public.my_intro() is null and public.tournament_extras_feed() is null);
select pg_temp.as_user(:'LC_ADMIN');
select public.coach_set_features('{"self_service_pause": true, "alumni_mode": true, "waitlist_intake": true,
  "tournaments_igla": true}');
select pg_temp.fails('own pause: the limits must make sense', 'select public.coach_set_pause_limits(20, 10, 2)',
  'shortest pause first');
select public.coach_set_pause_limits(10, 40, 1);
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: too short', 'select pg_temp.lc_pause(3, 9)', '10 to 40 days');
select pg_temp.fails('own pause: too long', 'select pg_temp.lc_pause(3, 41)', '10 to 40 days');
select pg_temp.fails('own pause: not over a spot they hold', 'select pg_temp.lc_pause(3, 14)', 'signed up on');
select pg_temp.fails('own pause: before the next renewal', 'select pg_temp.lc_pause(25, 14)',
  'before your next renewal');
select pg_temp.lc_pause(6, 14) as lc_pause \gset
reset role;
select pg_temp.chk('own pause: Stripe is told to move the renewal by the same days, and it is logged',
  public.pause_stripe_target(:'LC_A') - 'rev' = '{"subscription": "sub_lc", "days": 14}'
  and exists (select 1 from public.activity_log where action = 'membership_pause' and actor = :'LC_A'));
select pg_temp.as_user(:'LC_A');
select pg_temp.chk('own pause: the form knows none are left, and lists the one coming up',
  public.my_pause_options() @> '{"left": 0, "min_days": 10, "can_pause": true}'
  and jsonb_array_length(public.my_pause_options() -> 'upcoming') = 1);
select pg_temp.fails('own pause: no more than the yearly limit', 'select pg_temp.lc_pause(8, 10)', 'used your 1 pause');
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('own pause: nobody else can remove it',
  format('select public.remove_my_pause(%L)', :'lc_pause'::jsonb ->> 'id'), 'Pause not found');
select pg_temp.fails('own pause: needs a membership', 'select pg_temp.lc_pause(3, 14)', 'You have no membership');
select pg_temp.as_user(:'LC_A');
select public.remove_my_pause((:'lc_pause'::jsonb ->> 'id')::uuid);
reset role;
select pg_temp.chk('own pause: removing it before it starts moves the renewal back',
  (public.pause_stripe_target(:'LC_A') ->> 'days')::int = 0);
select pg_temp.as_user(:'LC_A');
select pg_temp.chk('own pause: ...and gives the pause back', (public.my_pause_options() ->> 'left')::int = 1);
select pg_temp.lc_pause(6, 14) as lc_pause \gset
reset role;
update public.membership_pauses set starts_on = :'lc_today'::date where id = (:'lc_pause'::jsonb ->> 'id')::uuid;
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: once started, an admin ends it',
  format('select public.remove_my_pause(%L)', :'lc_pause'::jsonb ->> 'id'), 'has started');
reset role;
update public.memberships set cancel_at_period_end = true where user_id = :'LC_A';
select pg_temp.as_user(:'LC_A');
select pg_temp.fails('own pause: not once the membership is set to end', 'select pg_temp.lc_pause(16, 14)',
  'already set to end');
select pg_temp.chk('coming back: nobody with a recent or upcoming practice sees the list',
  public.my_welcome_back() is null);

select pg_temp.as_user(:'LC_B');
select pg_temp.chk('coming back: one list after 90 days away',
  public.my_welcome_back() @> '{"status": "active", "steps": {"membership": false}}');
select public.save_my_intro('swimmer', true, '  Hi! ');
select pg_temp.chk('introductions: someone who has played isn''t asked, and sees what they sent',
  public.my_intro() @> '{"show": false, "intro": {"about": "Hi!", "swim_member": true}}');
select pg_temp.fails('introductions: experience comes from the list',
  'select public.save_my_intro(''pro'', true, '''')', 'Choose your experience');
select pg_temp.fails('introductions: players cannot read them', 'select public.coach_intros()', 'Admins only');
select pg_temp.as_user(:'LC_ADMIN');
select public.coach_welcome_intro(:'LC_B', true);
select pg_temp.chk('introductions: an admin reads one and marks it welcomed',
  public.coach_intros() @> '[{"name": "Blair Baker", "experience": "swimmer", "welcomed": true, "came": true}]');

reset role;
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'LC_T', 'Extras Cup', current_date + 30, current_date + 31, 10, 3, now() - interval '20 days');
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
  values (:'LC_T', :'LC_B', 'in', 'field', 'spot', now()), (:'LC_T', :'LC_A', 'maybe', null, null, null);
update public.profiles set usaw_number = '7654399' where id = :'LC_B';
insert into usawp.roster (member_number, membership_type) values ('7654399', 'Bronze');
insert into public.volunteer_shifts (user_id, done_on, what) values (:'LC_B', :'lc_today', 'Booth');
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('tournament extras: players cannot set them',
  format('select public.coach_save_tournament_extras(%L, ''{rec}'', true, 2, true, '''')', :'LC_T'), 'Coaches only');
select pg_temp.fails('tournament extras: nothing to choose until a coach adds them',
  format('select public.save_my_tournament_extras(%L, ''rec'', null, null)', :'LC_T'), 'Tournament not found');
select pg_temp.as_user(:'LC_ADMIN');
select pg_temp.fails('tournament extras: divisions come from the list',
  format('select public.coach_save_tournament_extras(%L, ''{pro}'', true, 2, true, '''')', :'LC_T'),
  'Choose divisions');
select public.coach_save_tournament_extras(:'LC_T', '{rec,wtnb}', true, 2, true, 'Bring ID.');
select pg_temp.fails('tournament extras: only a player with a spot is registered',
  format('select public.coach_mark_registered(%L, %L, true)', :'LC_T', :'LC_A'), 'Give them a spot');
select public.coach_mark_registered(:'LC_T', :'LC_B', true);
select pg_temp.as_user(:'LC_B');
select pg_temp.fails('tournament extras: a player picks an offered division',
  format('select public.save_my_tournament_extras(%L, ''competitive'', null, null)', :'LC_T'), 'Choose a division');
select public.save_my_tournament_extras(:'LC_T', 'wtnb', 'need', 'offer');
select pg_temp.chk('tournament extras: a player sees their own, with the Silver and volunteer checks',
  public.tournament_extras_feed() -> :'LC_T' @> '{"note": "Bring ID.", "players": null, "mine": {"division": "wtnb",
    "ride": "need", "housing": "offer", "registered": true, "silver": false, "shifts": 1}}');
select pg_temp.chk('introductions and tournament choices are in the player''s own data',
  (select count(*) from jsonb_array_elements(public.my_data() -> 'club_records') r
   where r ->> 'record' in ('New player introduction', 'Tournament choices')) = 2);
select pg_temp.as_user(:'LC_ADMIN');
select pg_temp.chk('tournament extras: coaches see everyone who might come',
  jsonb_array_length(public.tournament_extras_feed() -> :'LC_T' -> 'players') = 2);
select public.coach_save_tournament_extras(:'LC_T', '{rec}', false, 0, true, '');
select pg_temp.chk('tournament extras: dropping a division clears it for the players who chose it',
  public.tournament_extras_feed() -> :'LC_T' -> 'players' @>
    '[{"name": "Blair Baker", "division": null, "ride": "need", "silver": null}]');
reset role;
delete from public.tournament_players where tournament_id = :'LC_T' and user_id = :'LC_B';
select public.close_account(:'LC_B');
select pg_temp.chk('introductions and tournament choices: closing an account removes them',
  not exists (select 1 from public.player_intros where user_id = :'LC_B')
  and not exists (select 1 from public.tournament_player_extras where user_id = :'LC_B'));
rollback;
