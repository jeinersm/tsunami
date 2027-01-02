-- ---- What the copy from TeamUp adds and takes away (20270107380000) ----
begin;
\ir teamup_copy_start.sql
select pg_temp.member(:'CF_A', 'Avery');
select pg_temp.member(:'CF_B', 'Bo');
select pg_temp.member(:'CF_C', 'Cleo');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CF_B', 'https://push.example.test/bo', 'x', 'x');
-- The last report: Avery and Bo signed up with ten people who have no account, and six came to a past practice.
select pg_temp.report('attendances', pg_temp.crowd_went(1, 1, 10) || pg_temp.went('avery', 1) || pg_temp.went('bo', 1)
  || (select array_agg(pg_temp.went('p' || n, 4, 'Attended')) from generate_series(1, 6) n)
  || pg_temp.went('cleo', 4, 'Attended'));
-- Cleo is on the waitlist here, and booked and canceled another one here.
insert into public.signups (practice_id, user_id, role, status) values (:'CF_P', :'CF_C', 'field', 'waitlist');
insert into public.signups (practice_id, user_id, role, status, paid_via, cancelled_at, cancel_reason)
  values (:'CF_Q', :'CF_C', 'field', 'cancelled', 'free', now() - interval '1 day', 'self');
select pg_temp.chk('TeamUp copy rules: a report left everyone their spot', pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed'
  and pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed' and public.spots_taken(:'CF_P', 'field') = 12);

-- The check before it starts.
select pg_temp.as_user(:'CF_A');
select pg_temp.fails('...only an admin asks for a check', 'select public.coach_try_teamup_copy()', 'Admins only');
select pg_temp.fails('...or agrees to what waits', 'select public.coach_accept_teamup_copy('''')', 'Admins only');
select pg_temp.fails('...or to someone left out', 'select public.coach_teamup_left_out(1, true)', 'Admins only');
select pg_temp.as_user(null);
update public.settings set teamup_url = null, teamup_signups_at = null where id = 1;
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.fails('...an address in TeamUp comes first, so people can cancel there',
  'select public.coach_try_teamup_copy()', 'Save Tsunami''s page');
select public.coach_set_teamup_address('https://goteamup.com/p/1');
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.fails('...an empty answer is refused before anything was ever copied',
  $$select pg_temp.copy('{}', '{}')$$, 'listed no practices', 'service_role');
select pg_temp.fails('...and so is one with no class that looks like a practice',
  $$select pg_temp.copy(array[pg_temp.ev(1, pg_temp.at(1), '{"class_type": ""}')], '{}')$$, 'listed no practices',
  'service_role');
select pg_temp.fails('...or one that leaves out most email addresses', $$select pg_temp.copy(pg_temp.evs(),
  (select array_agg(x || '{"email": null}') from unnest(pg_temp.crowd(1, 1, 10)) x))$$, 'left out the email address',
  'service_role');
select pg_temp.sent() as cf_sent \gset
select pg_temp.copy(pg_temp.evs() || pg_temp.ev(9, :'cf_q_at', '{"class_type": "Holiday party"}'),
  pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...a check changes nothing and sends nothing', pg_temp.spot(:'CF_P', :'CF_B') = 'confirmed'
  and pg_temp.spot(:'CF_P', :'CF_C') = 'waitlist' and not exists (select 1 from teamup.events)
  and not exists (select 1 from teamup.attendances where teamup_id is not null or missing_since is not null)
  and not exists (select 1 from teamup.customer_numbers) and not teamup.copying() and pg_temp.sent() = :cf_sent
  and (select on_at is null and worked_at is null and covers_from is null from teamup.copy));
select pg_temp.shown() -> 'trial' as cf_trial \gset
select pg_temp.chk('...and says what it would do', (:'cf_trial'::jsonb ->> 'add')::int = 2
  and :'cf_trial'::jsonb -> 'gone' -> 0 ->> 'name' = 'Bo Copy' and (:'cf_trial'::jsonb ->> 'lost')::int = 1
  and jsonb_array_length(:'cf_trial'::jsonb -> 'gone') = 1
  and :'cf_trial'::jsonb -> 'other' = '["Holiday party"]' and (:'cf_trial'::jsonb ->> 'signups')::int = 13);
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.fails('...starting takes the check that was on the screen',
  'select public.coach_set_teamup_copy(true, ''older'')', 'newer check');
select public.coach_set_teamup_copy(true, :'cf_trial'::jsonb ->> 'key');
select pg_temp.as_user(null);

-- The first copy: what the check showed goes at once, and nobody hears about spots that opened weeks ago.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 9) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...a first copy sends nobody anything', pg_temp.sent() = :cf_sent);
select pg_temp.chk('...what the admin saw go is gone, and a tenth person who left since then isn''t yet',
  pg_temp.spot(:'CF_P', :'CF_B') = 'cancelled/self' and public.spots_taken(:'CF_P', 'field') = 12);
select pg_temp.chk('...a place on the waitlist here becomes the spot in TeamUp',
  pg_temp.spot(:'CF_P', :'CF_C') = 'confirmed');
select pg_temp.chk('...one canceled here and then made in TeamUp is a spot',
  pg_temp.spot(:'CF_Q', :'CF_C') = 'cancelled/self confirmed');
select pg_temp.chk('...past practices TeamUp leaves out stay, and Setup lists them',
  (select count(*) = 7 from teamup.attendances where practice_id = :'CF_PAST')
  and jsonb_array_length(pg_temp.shown() -> 'kept') = 7);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo') || pg_temp.att(4001, 4, 'p1', 'attended'));
select pg_temp.chk('...a copied past signup takes the report''s place, for the same person',
  (select count(*) = 7 from teamup.attendances where practice_id = :'CF_PAST')
  and (select count(*) = 1 from teamup.attendances where practice_id = :'CF_PAST'
    and email = 'p1.copy@example.test' and teamup_id = 4001));
savepoint cf_on;

-- One answer never takes anyone away. Two that agree do.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...missing from one answer changes nothing', pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed'
  and public.spots_taken(:'CF_P', 'field') = 12);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 9) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo'));
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...nor do two that leave out different people', public.spots_taken(:'CF_P', 'field') = 12);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(7, 2, 'p11'));
select pg_temp.chk('...missing from two in a row is gone', pg_temp.spot(:'CF_P', :'CF_A') = 'cancelled/self'
  and public.spots_taken(:'CF_P', 'field') = 11);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo') || pg_temp.att(7, 2, 'p11'));
select pg_temp.chk('...and back when TeamUp lists it again',
  pg_temp.spot(:'CF_P', :'CF_A') = 'cancelled/self confirmed');
update public.signups set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'coach'
  where practice_id = :'CF_P' and user_id = :'CF_A' and status = 'confirmed';
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.att(4, 2, 'cleo') || pg_temp.att(7, 2, 'p11'));
select pg_temp.chk('...an admin''s cancellation lasts, and isn''t counted', public.spots_taken(:'CF_P', 'field') = 11
  and not exists (select 1 from public.signups where practice_id = :'CF_P' and user_id = :'CF_A'
    and status = 'confirmed'));
rollback to cf_on;

-- An unpaid hold: left alone while it runs, replaced once it has run out.
insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
  values (:'CF_Q', :'CF_B', 'field', 'pending', 1500, now() + interval '20 minutes');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...someone paying here isn''t interrupted, or counted twice',
  pg_temp.spot(:'CF_Q', :'CF_B') = 'pending' and public.spots_taken(:'CF_Q', 'field') = 2);
update public.signups set hold_expires_at = now() - interval '1 minute' where user_id = :'CF_B' and status = 'pending';
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.att(4, 2, 'cleo')
  || pg_temp.att(5, 2, 'bo'));
select pg_temp.chk('...and then their spot is the one in TeamUp',
  pg_temp.spot(:'CF_Q', :'CF_B') = 'cancelled/withdrew confirmed' and public.spots_taken(:'CF_Q', 'field') = 2);
rollback to cf_on;

-- What looks wrong waits for an admin, and everything else in the same answer is saved.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.crowd(2, 11, 30) || pg_temp.att(4, 2, 'cleo'));
savepoint cf_thirty;
select pg_temp.twice(array[(pg_temp.evs())[1] || '{"taken": 12}'] || (pg_temp.evs())[2:4], pg_temp.crowd(1, 1, 7)
  || pg_temp.crowd(2, 11, 29) || pg_temp.att(4, 2, 'cleo') || pg_temp.att(3, 1, 'cleo') || pg_temp.att(6, 3, 'bo'));
select pg_temp.chk('...fewer people listed than TeamUp counts there takes nobody''s spot',
  public.spots_taken(:'CF_P', 'field') = 12 and pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed'
  and (select count(*) = 4 from teamup.attendances where held = 'short'));
select pg_temp.chk('...while the rest of that answer is saved', pg_temp.spot(:'CF_R', :'CF_B') = 'confirmed'
  and public.spots_taken(:'CF_Q', 'field') = 20);
select pg_temp.chk('...Setup lists who and why, and admins hear at once',
  jsonb_array_length(pg_temp.shown() -> 'held' -> 'gone') = 4
  and pg_temp.shown() -> 'held' -> 'gone' @> '[{"name": "Avery Copy", "why": "short"}]'
  and pg_temp.shown() ->> 'failure' is null and pg_temp.pushed(:'CF_ADMIN', 'app_alert') > 0);
select pg_temp.accept();
select pg_temp.copy(array[(pg_temp.evs())[1] || '{"taken": 12}'] || (pg_temp.evs())[2:4], pg_temp.crowd(1, 1, 7)
  || pg_temp.crowd(2, 11, 29) || pg_temp.att(4, 2, 'cleo') || pg_temp.att(3, 1, 'cleo') || pg_temp.att(6, 3, 'bo'));
select pg_temp.chk('...once an admin agrees, they go', public.spots_taken(:'CF_P', 'field') = 8
  and pg_temp.shown() -> 'held' = 'null');
rollback to cf_thirty;
select pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo'));
select pg_temp.chk('...a practice that empties waits', public.spots_taken(:'CF_Q', 'field') = 21
  and pg_temp.shown() -> 'held' -> 'gone' -> 0 ->> 'why' = 'empty');
select pg_temp.shown() -> 'held' ->> 'key' as cf_key \gset
select pg_temp.twice(pg_temp.evs(), pg_temp.att(3, 1, 'cleo') || '{}'::jsonb[]);
select pg_temp.as_user(:'CF_ADMIN');
select pg_temp.fails('...a button that showed one list doesn''t agree to a longer one', format(
  'select public.coach_accept_teamup_copy(%L)', :'cf_key'), 'list changed');
select pg_temp.as_user(null);
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.crowd(2, 11, 30) || pg_temp.att(4, 2, 'cleo'));
select pg_temp.chk('...and a full answer leaves nothing to ask', pg_temp.shown() -> 'held' = 'null'
  and not exists (select 1 from teamup.attendances where missing_since is not null));
do $$
begin
  for n in 1..9 loop
    perform pg_temp.twice(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery')
      || pg_temp.att(3, 1, 'cleo') || pg_temp.crowd(2, 11, 30 - 2 * n) || pg_temp.att(4, 2, 'cleo'));
  end loop;
end $$;
select pg_temp.chk('...a list that loses two at a time is noticed before most are gone',
  public.spots_taken(:'CF_Q', 'field') between 11 and 14
  and exists (select 1 from teamup.attendances where held = 'many'));
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(3, 1, 'cleo')
  || pg_temp.crowd(2, 11, 12) || pg_temp.att(4, 2, 'cleo') || pg_temp.att(6, 3, 'bo'));
select pg_temp.chk('...and new signups still come in meanwhile', pg_temp.spot(:'CF_R', :'CF_B') = 'confirmed');
rollback to cf_thirty;
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.crowd(2, 11, 30)
  || pg_temp.att(4, 2, 'cleo') || pg_temp.att(1, 1, 'avery', 'late cancelled'));
select pg_temp.chk('...a late cancel waits for a second answer too', pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.att(3, 1, 'cleo') || pg_temp.crowd(2, 11, 30)
  || pg_temp.att(4, 2, 'cleo') || pg_temp.att(1, 1, 'avery', 'late cancelled'));
select pg_temp.chk('...and is one here', pg_temp.spot(:'CF_P', :'CF_A') = 'cancelled/self/late');
rollback to cf_on;

-- A canceled class: nobody is offered a spot in it, and its players hear that it's off, also on a first copy.
update public.practices set field_cap = 12 where id = :'CF_P';
insert into public.signups (practice_id, user_id, role, status) values (:'CF_P', :'CF_ADMIN', 'field', 'waitlist');
select pg_temp.copy(pg_temp.evs() || pg_temp.ev(6, :'cf_p_at', '{"class_type": "Practice (Goalie)"}'),
  pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery') || pg_temp.att(4, 2, 'cleo') || pg_temp.att(61, 6, 'cleo')
    || pg_temp.att(2, 1, 'bo'));
select pg_temp.copy(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4]
    || pg_temp.ev(6, :'cf_p_at', '{"class_type": "Practice (Goalie)"}'),
  pg_temp.att(4, 2, 'cleo') || array[pg_temp.att(61, 6, 'cleo')]);
select pg_temp.chk('...a class canceled in one answer keeps its players', public.spots_taken(:'CF_P', 'field') = 12);
update public.practices set field_cap = 20 where id = :'CF_P';
select public.promote_waitlist(:'CF_P');
select pg_temp.chk('...but nobody new gets a spot in it from the waitlist',
  pg_temp.spot(:'CF_P', :'CF_ADMIN') = 'waitlist');
select pg_temp.fails('...or by booking it', format('insert into public.signups (practice_id, user_id, role, status,
  paid_via) values (%L, %L, ''field'', ''confirmed'', ''free'')', :'CF_P', :'CF_C'), 'TeamUp canceled this class',
  'postgres');
select pg_temp.twice(array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4]
    || pg_temp.ev(6, :'cf_p_at', '{"class_type": "Practice (Goalie)"}'),
  pg_temp.att(4, 2, 'cleo') || array[pg_temp.att(61, 6, 'cleo')]);
select pg_temp.chk('...a canceled field class isn''t its players leaving', public.spots_taken(:'CF_P', 'field') = 0
  and pg_temp.spot(:'CF_P', :'CF_B') like '%cancelled/practice_cancelled%'
  and (select role = 'goalie' and status = 'confirmed' from public.signups
    where practice_id = :'CF_P' and user_id = :'CF_C') and pg_temp.pushed(:'CF_B', 'practice_cancelled') = 1);
select pg_temp.chk('...the waitlist for it isn''t told that spots opened',
  pg_temp.spot(:'CF_P', :'CF_ADMIN') = 'waitlist');
select pg_temp.chk('...and an admin is asked to cancel it here, for field players',
  pg_temp.shown() -> 'cancel' @> jsonb_build_array(jsonb_build_object('id', :'CF_P', 'role', 'field')));
rollback to cf_on;

-- Canceled in TeamUp before it starts: the check says so, and the first copy tells its players.
select pg_temp.as_user(:'CF_ADMIN');
select public.coach_set_teamup_copy(false);
select pg_temp.as_user(null);
select pg_temp.go(array[(pg_temp.evs())[1], (pg_temp.evs())[2] || '{"cancelled": true}'] || (pg_temp.evs())[3:4],
  pg_temp.crowd(1, 1, 10) || pg_temp.att(1, 1, 'avery')) as cf_saw \gset
select pg_temp.chk('...a class canceled before it starts is in the check',
  :'cf_saw'::jsonb -> 'off' -> 0 ->> 'id' = :'CF_Q' and (:'cf_saw'::jsonb -> 'off' -> 0 ->> 'people')::int = 1);
select pg_temp.chk('...and canceled here, which isn''t the player''s doing',
  (select cancelled from public.practices where id = :'CF_Q')
  and pg_temp.spot(:'CF_Q', :'CF_C') like '%cancelled/practice_cancelled%');
rollback to cf_on;

-- Three practices at once wait for an admin. So does a class that is gone, or renamed.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
savepoint cf_three;
select pg_temp.twice(pg_temp.evs('{"cancelled": true}'), '{}');
select pg_temp.chk('...three practices canceled at once aren''t believed, and Setup says which',
  jsonb_array_length(pg_temp.shown() -> 'held' -> 'off') = 3
  and not exists (select 1 from public.practices where id in (:'CF_P', :'CF_Q', :'CF_R') and cancelled)
  and public.spots_taken(:'CF_P', 'field') >= 10);
select pg_temp.accept();
select pg_temp.copy(pg_temp.evs('{"cancelled": true}'), '{}');
select pg_temp.chk('...until an admin agrees', (select count(*) = 3 from public.practices
  where id in (:'CF_P', :'CF_Q', :'CF_R') and cancelled));
rollback to cf_three;
select pg_temp.twice(pg_temp.evs('{"cancelled": true}'), '{}');
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
select pg_temp.chk('...and a normal answer forgets it', pg_temp.shown() -> 'held' = 'null'
  and not exists (select 1 from teamup.events where off_since is not null or cancelled));
select pg_temp.twice((pg_temp.evs())[1:2] || (pg_temp.evs())[4:4], pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5));
select pg_temp.chk('...a class TeamUp deleted keeps its people, and an admin is asked',
  public.spots_taken(:'CF_R', 'field') = 5 and pg_temp.shown() -> 'held' -> 'off' -> 0 ->> 'why' = 'gone'
  and jsonb_array_length(pg_temp.shown() -> 'held' -> 'gone') = 0);
select pg_temp.accept();
select pg_temp.copy((pg_temp.evs())[1:2] || (pg_temp.evs())[4:4], pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5));
select pg_temp.chk('...who can agree that it''s off', (select cancelled from public.practices where id = :'CF_R'));
rollback to cf_three;
select pg_temp.twice(array[(pg_temp.evs())[1] || '{"class_type": "Water polo"}'] || (pg_temp.evs())[2:4],
  pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5));
select pg_temp.chk('...one renamed to something else isn''t ten people leaving',
  public.spots_taken(:'CF_P', 'field') >= 10 and pg_temp.shown() -> 'held' -> 'off' -> 0 ->> 'why' = 'renamed');
rollback to cf_three;

-- A class replaced by one half an hour later is still the practice. Who didn't sign up again hears that theirs is off.
select pg_temp.copy(pg_temp.evs(), pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5)
  || pg_temp.att(1, 1, 'avery') || pg_temp.att(2, 1, 'bo'));
create function pg_temp.moved() returns jsonb[] language sql as $$
  select array[(pg_temp.evs())[1] || '{"cancelled": true}'] || (pg_temp.evs())[2:4]
    || pg_temp.ev(7, (pg_temp.at(1)::timestamptz + interval '30 minutes')::text) $$;
select pg_temp.copy(pg_temp.moved(), pg_temp.crowd(7, 1, 4) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5)
  || pg_temp.att(71, 7, 'avery'));
select pg_temp.chk('...while it waits, the new class isn''t offered as a practice to add',
  pg_temp.shown() -> 'missing' = '[]');
select pg_temp.twice(pg_temp.moved(), pg_temp.crowd(7, 1, 4) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5)
  || pg_temp.att(71, 7, 'avery'));
select pg_temp.chk('...a replaced class is still the practice',
  not (select cancelled from public.practices where id = :'CF_P') and pg_temp.spot(:'CF_P', :'CF_A') = 'confirmed'
  and public.spots_taken(:'CF_P', 'field') = 5 and pg_temp.shown() -> 'missing' = '[]');
select pg_temp.chk('...who didn''t sign up again is told it was canceled',
  pg_temp.spot(:'CF_P', :'CF_B') like '%cancelled/practice_cancelled'
  and pg_temp.pushed(:'CF_B', 'practice_cancelled') = 1);
rollback to cf_three;

-- Two classes close together are two practices, and the second is listed as missing here.
select pg_temp.copy(pg_temp.evs() || pg_temp.ev(8, (:'cf_p_at'::timestamptz + interval '75 minutes')::text),
  pg_temp.crowd(1, 1, 10) || pg_temp.crowd(2, 1, 5) || pg_temp.crowd(3, 1, 5) || pg_temp.att(81, 8, 'bo'));
select pg_temp.chk('...two classes an hour apart aren''t one practice', public.spots_taken(:'CF_P', 'field') <= 12
  and jsonb_array_length(pg_temp.shown() -> 'missing') = 1
  and (select practice_id = :'CF_P' from teamup.events where id = 1));
rollback to cf_three;

-- More people than one copy handles. Nobody hears about old spots until everyone is up to date.
select pg_temp.as_user(:'CF_ADMIN');
select public.coach_set_teamup_copy(false);
select pg_temp.as_user(null);
do $$
begin
  for n in 1..70 loop
    perform pg_temp.member(('f9961000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Q' || n);
  end loop;
end $$;
select pg_temp.report('attendances', (select array_agg(pg_temp.went('q' || n, 3)) from generate_series(1, 70) n));
update public.settings set teamup_signups_at = null where id = 1;
update public.practices set field_cap = 69 where id = :'CF_R';
insert into public.signups (practice_id, user_id, role, status) values (:'CF_R', :'CF_ADMIN', 'field', 'waitlist');
select count(*) as cf_mail from public.email_outbox \gset
select pg_temp.go(pg_temp.evs(), (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 5) n));
select pg_temp.chk('...the first sixty people are brought up to date quietly',
  (select quiet from teamup.copy) and (select count(*) = :cf_mail from public.email_outbox)
  and pg_temp.spot(:'CF_R', :'CF_ADMIN') = 'waitlist');
select pg_temp.copy(pg_temp.evs(),
  (select array_agg(pg_temp.att(8000 + n, 3, 'q' || n)) from generate_series(1, 5) n));
select pg_temp.chk('...and then a spot that opened goes to the waitlist', (select not quiet from teamup.copy)
  and pg_temp.spot(:'CF_R', :'CF_ADMIN') <> 'waitlist');
rollback to cf_on;

-- Canceling goes to TeamUp while the copy is on, also when it has trouble. And where it starts after a month off.
update public.settings set teamup_signups_at = null where id = 1;
update teamup.copy set worked_at = now() - interval '2 hours' where true;
select pg_temp.chk('...a TeamUp spot is canceled in TeamUp, also when the copy is stuck', not teamup.copying()
  and (select public.teamup_cancel_url(id) is not null from public.signups where user_id = :'CF_A'
    and practice_id = :'CF_P' and status = 'confirmed'));
update teamup.copy set tried_at = null, worked_at = now() - interval '30 days' where true;
select public.teamup_copy_begin() ->> 'from' as cf_from \gset
select pg_temp.chk('...after a month off, it starts where it stopped',
  :'cf_from'::timestamptz between now() - interval '32 days' and now() - interval '30 days');
-- A check nobody answers.
select pg_temp.as_user(:'CF_ADMIN');
select public.coach_set_teamup_copy(false);
select public.coach_try_teamup_copy();
select pg_temp.as_user(null);
select pg_temp.chk('...a check says when it''s waiting', (pg_temp.shown() ->> 'checking')::boolean);
update teamup.copy set trial_at = now() - interval '11 minutes' where true;
select pg_temp.chk('...and when it isn''t coming', not (pg_temp.shown() ->> 'checking')::boolean
  and (pg_temp.shown() ->> 'stuck')::boolean);
rollback;
