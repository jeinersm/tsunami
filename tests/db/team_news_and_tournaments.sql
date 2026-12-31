-- Team news (D8): coach posts announcements that auto-expire after expires_on.
begin;
\set W3_COACH 91a90000-0000-0000-0000-0000000000a1
\set W3_PLAYER 91a90000-0000-0000-0000-0000000000a2
select pg_temp.acct(:'W3_COACH', 'Wave', 'Coach', date '1990-01-01');
select pg_temp.acct(:'W3_PLAYER', 'Wave', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'W3_COACH';
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_post_team_news(
    'Spring mixer', 'Meet at 7pm after practice.',
    (now() at time zone 'America/Los_Angeles')::date, 'https://www.tsunamipolo.org', 'Details'
  ) as post_id \gset
  select pg_temp.fails('team news: reject a past Pacific expiry date',
    $$select public.coach_post_team_news('Expired', 'Body', (now() at time zone 'America/Los_Angeles')::date - 1)$$,
    'can''t be in the past');
  select pg_temp.fails('team news: reject non-https link',
    $$select public.coach_post_team_news(
      'Bad', 'Body', (now() at time zone 'America/Los_Angeles')::date, 'http://example.com'
    )$$, 'Enter a valid https:// link');
  select pg_temp.as_user(:'W3_PLAYER');
  select pg_temp.fails('team news: non-coach cannot post',
    $$select public.coach_post_team_news('Hi', 'Body', (now() at time zone 'America/Los_Angeles')::date)$$,
    'Coaches only');
  select pg_temp.chk('team news: visible on expiry date',
    jsonb_array_length(public.team_news_feed()) = 1);
  update public.team_news set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1
    where id = :'post_id';
  select pg_temp.chk('team news: disappears automatically the day after expiry',
    jsonb_array_length(public.team_news_feed()) = 0);
  select pg_temp.as_user(:'W3_COACH');
  select public.coach_remove_team_news(:'post_id');
  select pg_temp.chk('team news: removed post is gone',
    jsonb_array_length(public.team_news_feed()) = 0);
rollback;

-- Tournament calendar and Golden Gate weeks (20261227020000).
begin;
\set TC_PLAYER 91a80000-0000-0000-0000-0000000000c1
\set TC_COACH 91a80000-0000-0000-0000-0000000000c2
select pg_temp.acct(:'TC_PLAYER', 'Pat', 'Player', date '1990-01-01');
select pg_temp.acct(:'TC_COACH', 'Cam', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TC_COACH';
select date_trunc('week', (now() at time zone 'America/Los_Angeles')::date + 21)::date as tc_monday \gset

select pg_temp.as_user(:'TC_COACH');
select public.coach_save_tournament(' Bay Open ', :'tc_monday'::date + 5, :'tc_monday'::date + 6) as tc_id \gset
select pg_temp.fails('tournaments: coach cannot save an invalid date range',
  $$select public.coach_save_tournament('Bad dates', '2026-07-15', '2026-07-14')$$, 'Enter a start date');
select public.coach_save_tournament('Past', current_date - 10, current_date - 9);

select pg_temp.as_user(:'TC_PLAYER');
select pg_temp.chk('tournaments: a signed-in player sees an upcoming name-and-date-only entry',
  (select name = 'Bay Open' and price_cents is null and golden_gate_from is null
     and response_due_on is null and payment_due_on is null from public.tournament_calendar() where id = :'tc_id'));
select pg_temp.chk('tournaments: past entries stay out of the calendar',
  not exists (select 1 from public.tournament_calendar() where name = 'Past'));
select pg_temp.fails('tournaments: player cannot create a tournament',
  $$select public.coach_save_tournament('Unauthorized', current_date, current_date)$$, 'Coaches only');

select pg_temp.as_user(:'TC_COACH');
select public.coach_save_tournament(
  'Bay Open', :'tc_monday'::date + 5, :'tc_monday'::date + 6, :'tc_id', 'MLK', 6000,
  :'tc_monday'::date - 7, :'tc_monday'::date, true
);
select pg_temp.as_user(:'TC_PLAYER');
select pg_temp.chk('tournaments: big tournaments show their Monday and final day',
  (select golden_gate_from = :'tc_monday'::date and ends_on = :'tc_monday'::date + 6
    and price_cents = 6000 and pool_name = 'MLK' from public.tournament_calendar() where id = :'tc_id'));
select pg_temp.chk('tournaments: raw rows are private',
  not has_table_privilege('authenticated', 'public.tournaments', 'select, insert, update, delete'));
select pg_temp.as_user(null);
select pg_temp.fails('tournaments: visitors cannot ask for the calendar',
  'select * from public.tournament_calendar()', 'permission denied', 'anon');
select pg_temp.chk('tournaments: visitors cannot execute saves',
  not has_function_privilege('anon',
    'public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,'
      'boolean,integer)', 'execute'));
rollback;

-- Tournament rosters (20261228120000).
begin;
\set TR_COACH 91a90000-0000-0000-0000-0000000000c0
\set TR_A 91a90000-0000-0000-0000-0000000000a1
\set TR_B 91a90000-0000-0000-0000-0000000000a2
\set TR_C 91a90000-0000-0000-0000-0000000000a3
\set TR_D 91a90000-0000-0000-0000-0000000000a4
\set TR_G 91a90000-0000-0000-0000-0000000000a5
select pg_temp.acct(:'TR_COACH', 'Cam', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TR_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TR_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TR_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TR_D', 'Di', 'Delta', date '1990-01-01');
select pg_temp.acct(:'TR_G', 'Gus', 'Goal', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TR_COACH';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like '91a90000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like '91a90000%'
  on conflict do nothing;
select (now() at time zone 'America/Los_Angeles')::date as tr_today \gset
-- What one player has: answer, status and team, straight from the table.
create function pg_temp.tr(u uuid) returns text language sql security definer as $$
  select concat_ws(' ', answer, role, status, team) from public.tournament_players where user_id = u $$;
create function pg_temp.answer(t uuid, a text, r text default null) returns text language sql as $$
  select concat_ws(' ', x ->> 'answer', x ->> 'status') from public.answer_tournament(t, a, r) x $$;

select pg_temp.as_user(:'TR_COACH');
select public.coach_save_tournament('Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31) as tr_id \gset
select pg_temp.as_user(:'TR_A');
select pg_temp.fails('rosters: a name and dates alone can''t be answered',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'isn''t taking answers yet');
select pg_temp.chk('rosters: the calendar says answers are closed',
  (select not answers_open and my_answer is null from public.tournament_calendar() where id = :'tr_id'));

select pg_temp.as_user(:'TR_COACH');
select pg_temp.fails('rosters: field and goalie spots come together',
  format('select public.coach_save_tournament(%L, %L, %L, p_id => %L, p_field_cap => 2)',
    'Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31, :'tr_id'), 'both the field and goalie');
select pg_temp.fails('rosters: the reply date is before the start',
  format('select public.coach_save_tournament(%L, %L, %L, p_id => %L, p_response_due_on => %L)',
    'Rosters', :'tr_today'::date + 30, :'tr_today'::date + 31, :'tr_id', :'tr_today'::date + 30), 'before the start');
create function pg_temp.tr_save(t uuid, today date, field int, goalie int, teams int, due int default 5) returns uuid
language sql as $$
  select public.coach_save_tournament('Rosters', today + 30, today + 31, t, p_response_due_on => today + due,
    p_field_cap => field, p_goalie_cap => goalie, p_team_count => teams) $$;
grant execute on function pg_temp.tr_save(uuid, date, int, int, int, int) to authenticated;
select pg_temp.tr_save(:'tr_id', :'tr_today', null, null, 1);
reset role;
select pg_temp.chk('rosters: a reply date without limits does not announce it',
  (select announced_at is null from public.tournaments where id = :'tr_id'));
select pg_temp.as_user(:'TR_COACH');
select pg_temp.tr_save(:'tr_id', :'tr_today', 2, 1, 1);
reset role;
select pg_temp.chk('rosters: it is announced when players can first answer',
  (select announced_at is not null from public.tournaments where id = :'tr_id'));
update public.tournaments set announced_at = now() - interval '3 days' where id = :'tr_id';

select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: first In takes a field spot', pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.chk('rosters: answering In again changes nothing',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.fails('rosters: switching position means leaving first',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'goalie'), 'To switch, answer Out');
select pg_temp.as_user(:'TR_B');
select pg_temp.chk('rosters: Maybe holds no spot', pg_temp.answer(:'tr_id', 'maybe') = 'maybe');
select pg_temp.chk('rosters: the calendar counts only spots',
  (select field_taken = 1 from public.tournament_calendar() where id = :'tr_id'));
select pg_temp.fails('rosters: In needs a position',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'in'), 'Pick field or goalie');
select pg_temp.as_user(:'TR_C');
select pg_temp.chk('rosters: second In takes the last field spot',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in spot');
select pg_temp.as_user(:'TR_B');
select pg_temp.chk('rosters: an earlier Maybe does not jump the line',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.as_user(:'TR_D');
select pg_temp.chk('rosters: the next one waits too', pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.chk('rosters: the calendar shows a player''s place in line',
  (select my_place = 2 and my_status = 'waitlist' from public.tournament_calendar() where id = :'tr_id'));
select pg_temp.as_user(:'TR_G');
select pg_temp.chk('rosters: goalies have their own limit', pg_temp.answer(:'tr_id', 'in', 'goalie') = 'in spot');

-- A drop-out: the spot goes to the longest-waiting player, who is told.
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: Out gives the spot up', pg_temp.answer(:'tr_id', 'out') = 'out');
reset role;
select pg_temp.chk('rosters: the spot goes to the first on the waitlist',
  pg_temp.tr(:'TR_B') = 'in field spot' and pg_temp.tr(:'TR_D') = 'in field waitlist');
select pg_temp.chk('rosters: only the promoted player is emailed',
  (select array_agg(user_id) = array[:'TR_B'::uuid] from public.email_outbox
    where kind = 'tournament' and subject = 'You have a spot: Rosters'));
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('rosters: coming back means the end of the line',
  pg_temp.answer(:'tr_id', 'in', 'field') = 'in waitlist');
select pg_temp.chk('rosters: they are behind everyone who was waiting',
  (select my_place = 2 from public.tournament_calendar() where id = :'tr_id'));

-- Coach changes: over the limit is allowed, and a free spot fills only below it.
select pg_temp.fails('rosters: players can''t give spots',
  format('select public.coach_give_tournament_spot(%L, %L, %L)', :'tr_id', :'TR_A', 'field'), 'Coaches only');
select pg_temp.fails('rosters: players can''t remove anyone',
  format('select public.coach_remove_tournament_player(%L, %L)', :'tr_id', :'TR_B'), 'Coaches only');
select pg_temp.fails('rosters: players can''t search accounts',
  format('select public.coach_find_tournament_players(%L, %L)', :'tr_id', 'ana'), 'Coaches only');
select pg_temp.as_user(:'TR_COACH');
select pg_temp.chk('rosters: the coach search skips players who have a spot, and hides emails from coaches',
  (select array_agg(name order by name) = array['Ana Alpha'] and bool_and(email is null)
   from public.coach_find_tournament_players(:'tr_id', 'alpha'))
  and not exists (select 1 from public.coach_find_tournament_players(:'tr_id', 'bravo')));
select public.coach_give_tournament_spot(:'tr_id', :'TR_A', 'field');
select pg_temp.chk('rosters: a coach can go over the limit, past the line',
  pg_temp.tr(:'TR_A') = 'in field spot' and pg_temp.tr(:'TR_D') = 'in field waitlist'
  and (select field_taken = 3 from public.tournament_calendar() where id = :'tr_id'));
select public.coach_remove_tournament_player(:'tr_id', :'TR_B');
select pg_temp.chk('rosters: removing someone over the limit promotes nobody',
  pg_temp.tr(:'TR_B') = 'out' and pg_temp.tr(:'TR_D') = 'in field waitlist');
select pg_temp.fails('rosters: a second removal says so',
  format('select public.coach_remove_tournament_player(%L, %L)', :'tr_id', :'TR_B'), 'no longer on this list');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 1);
select pg_temp.chk('rosters: another spot goes to the waitlist', pg_temp.tr(:'TR_D') = 'in field spot');
select pg_temp.fails('rosters: limits stay once players are In',
  format('select pg_temp.tr_save(%L, %L, null, null, 1)', :'tr_id', :'tr_today'), 'already answered In');

-- Teams: hidden until published, one a player.
select pg_temp.fails('teams: one team has nothing to sort',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_A', 1)), 'two or more');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 2);
select public.coach_set_tournament_teams(:'tr_id', jsonb_build_object(:'TR_A', 1, :'TR_C', 2, :'TR_D', 2));
select pg_temp.fails('teams: a team that doesn''t exist is refused',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_G', 3)), 'Pick one of');
select pg_temp.fails('teams: someone without a spot can''t be put on one',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_B', 1)),
  'roster changed');
select pg_temp.fails('teams: everyone needs a team before publishing',
  format('select public.coach_publish_tournament_teams(%L, true)', :'tr_id'), 'Put every player on a team');
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('teams: a player can''t read an unpublished team',
  (select my_team is null and not teams_published from public.tournament_calendar() where id = :'tr_id')
  and not jsonb_path_exists(public.tournament_rosters() -> :'tr_id', '$[*].team ? (@ != null)')
  and public.my_data() #>> '{tournaments,0,team}' is null);
select pg_temp.fails('teams: players can''t publish',
  format('select public.coach_publish_tournament_teams(%L, true)', :'tr_id'), 'Coaches only');
select pg_temp.fails('teams: players can''t set teams',
  format('select public.coach_set_tournament_teams(%L, %L)', :'tr_id', jsonb_build_object(:'TR_A', 2)),
  'Coaches only');
select pg_temp.chk('teams: raw answers are private',
  not has_table_privilege('authenticated', 'public.tournament_players', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.tournament_players', 'select, insert, update, delete'));
select pg_temp.chk('rosters: players see short names and account IDs of those with a spot, and nothing else',
  (select jsonb_array_length(r) = 4 and r @> '[{"name": "Ana A.", "role": "field"}]'
     and not r::text like any (array['%cap_numbers%', '%said_in%', '%Bo B%'])
   from (select public.tournament_rosters() -> :'tr_id' as r) x));
select pg_temp.as_user(:'TR_COACH');
select pg_temp.chk('rosters: coaches see every answer and the unpublished teams',
  (select jsonb_array_length(r) = 5 and r @> '[{"name": "Ana Alpha", "team": 1}, {"name": "Bo Bravo", "answer": "out"}]'
   from (select public.tournament_rosters() -> :'tr_id' as r) x));
select public.coach_set_tournament_teams(:'tr_id', jsonb_build_object(:'TR_G', 1, :'TR_A', 2));
select pg_temp.chk('teams: moving a player replaces their team', pg_temp.tr(:'TR_A') = 'in field spot 2');
select public.coach_publish_tournament_teams(:'tr_id', true);
select pg_temp.as_user(:'TR_A');
select pg_temp.chk('teams: published teams show',
  (select my_team = 2 and teams_published from public.tournament_calendar() where id = :'tr_id')
  and jsonb_path_exists(public.tournament_rosters() -> :'tr_id', '$[*].team ? (@ == 1)'));
select pg_temp.as_user(:'TR_D');
select pg_temp.answer(:'tr_id', 'out');
select pg_temp.answer(:'tr_id', 'in', 'field');
select pg_temp.chk('teams: leaving clears the team', pg_temp.tr(:'TR_D') = 'in field spot');
select pg_temp.as_user(:'TR_COACH');
select pg_temp.tr_save(:'tr_id', :'tr_today', 3, 1, 1);
select pg_temp.chk('teams: going back to one team clears and hides them', pg_temp.tr(:'TR_A') = 'in field spot'
  and (select not teams_published from public.tournament_calendar() where id = :'tr_id'));

-- Who can answer, and until when.
reset role;
select pg_temp.chk('rosters: the announced time never moves',
  (select announced_at = now() - interval '3 days' from public.tournaments where id = :'tr_id'));
update public.profiles set profile_confirmed_at = null where id = :'TR_B';
select pg_temp.as_user(:'TR_B');
select pg_temp.fails('rosters: In needs a confirmed profile',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'Confirm your details');
reset role;
update public.profiles set profile_confirmed_at = now() where id = :'TR_B';
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now();
select pg_temp.as_user(:'TR_B');
select pg_temp.fails('rosters: In waits while bookings are paused',
  format('select public.answer_tournament(%L, %L, %L)', :'tr_id', 'in', 'field'), 'paused');
reset role;
update public.settings set bookings_paused_at = null;
select pg_temp.as_user(:'TR_B');
select pg_temp.answer(:'tr_id', 'in', 'field');
reset role;
update public.tournaments set response_due_on = :'tr_today'::date - 1 where id = :'tr_id';
select pg_temp.as_user(:'TR_G');
select pg_temp.fails('rosters: no Maybe after the reply date',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'maybe'), 'reply date has passed');
select pg_temp.fails('close account: a tournament spot blocks it',
  format('select public.close_account(%L)', :'TR_G'), 'permission denied');
reset role;
select pg_temp.chk('close account: a tournament spot is a reason to wait',
  public.account_closing(:'TR_G') ->> 'blockers' like '%upcoming tournament%Out first%');
select pg_temp.as_user(:'TR_C');
select pg_temp.chk('rosters: Out still works after the reply date', pg_temp.answer(:'tr_id', 'out') = 'out');
reset role;
select pg_temp.chk('rosters: the waitlist still moves after the reply date', pg_temp.tr(:'TR_B') = 'in field spot');
select public.close_account(:'TR_C');
select pg_temp.chk('close account: other tournament answers are deleted', pg_temp.tr(:'TR_C') is null);
update public.tournaments set starts_on = :'tr_today'::date where id = :'tr_id';
select pg_temp.as_user(:'TR_G');
select pg_temp.fails('rosters: answers are final once it starts',
  format('select public.answer_tournament(%L, %L)', :'tr_id', 'out'), 'has started');
select pg_temp.as_user(null);
select pg_temp.fails('rosters: visitors can''t see rosters',
  'select public.tournament_rosters()', 'permission denied', 'anon');
rollback;

-- Tournament payments (20261228150000).
begin;
\set TP_ADMIN 91aa0000-0000-0000-0000-0000000000c0
\set TP_A 91aa0000-0000-0000-0000-0000000000a1
\set TP_B 91aa0000-0000-0000-0000-0000000000a2
\set TP_C 91aa0000-0000-0000-0000-0000000000a3
\set TP_D 91aa0000-0000-0000-0000-0000000000a4
select pg_temp.acct(:'TP_ADMIN', 'Ad', 'Min', date '1990-01-01');
select pg_temp.acct(:'TP_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TP_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TP_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TP_D', 'Di', 'Delta', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'TP_ADMIN';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like '91aa0000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like '91aa0000%'
  on conflict do nothing;
select (now() at time zone 'America/Los_Angeles')::date as tp_today \gset
create function pg_temp.tp(u uuid) returns text language sql security definer as $$
  select string_agg(status, ' ' order by created_at, paid_at) from public.tournament_payments where user_id = u $$;
create function pg_temp.tp_spot(u uuid) returns text language sql security definer as $$
  select coalesce(status, answer) from public.tournament_players where user_id = u $$;
create function pg_temp.tp_mail(u uuid, words text) returns bigint language sql security definer as $$
  select count(*) from public.email_outbox where user_id = u and kind = 'tournament'
    and subject || ' ' || body like '%' || words || '%' $$;
create function pg_temp.tp_save(t uuid, today date, price int, due int, refund int) returns uuid language sql as $$
  select public.coach_save_tournament('Bay Open', today + 30, today + 31, t, p_response_due_on => today + 5,
    p_field_cap => 2, p_goalie_cap => 0, p_price_cents => price, p_payment_due_on => today + due,
    p_refund_until => today + refund) $$;
grant execute on function pg_temp.tp_save(uuid, date, int, int, int) to authenticated;
-- Pay the way create-checkout and the webhook do. Returns the problem, or whether the money goes back.
create function pg_temp.tp_pay(t uuid, u uuid, intent text) returns text language plpgsql as $$
declare s jsonb := public.start_tournament_payment(u, t);
begin
  if s ->> 'problem' is not null then return s ->> 'problem'; end if;
  return public.complete_tournament_payment((s ->> 'id')::uuid, intent, 'cs_' || intent, (s ->> 'amount_cents')::int,
    null) ->> 'refund';
end $$;

select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.tp_save(null, :'tp_today', 6000, 10, null) as tp_id \gset
select pg_temp.fails('tournament pay: the price is free or at least 50 cents',
  format('select pg_temp.tp_save(%L, %L, 20, 10, 10)', :'tp_id', :'tp_today'), 'at least $0.50');
select pg_temp.fails('tournament pay: the pay-by date is before the start',
  format('select pg_temp.tp_save(%L, %L, 6000, 30, 10)', :'tp_id', :'tp_today'), 'pay-by date before');
select pg_temp.fails('tournament pay: the refund date is before the start',
  format('select pg_temp.tp_save(%L, %L, 6000, 10, 30)', :'tp_id', :'tp_today'), 'refund date before');
select pg_temp.fails('tournament pay: the pay-by date can''t have passed',
  format('select pg_temp.tp_save(%L, %L, 6000, -1, 10)', :'tp_id', :'tp_today'), 'hasn''t passed');
select pg_temp.as_user(:'TP_A');
select public.answer_tournament(:'tp_id', 'in', 'field');
update public.tournament_players set cap = '7' where tournament_id = :'tp_id' and user_id = :'TP_A';
select pg_temp.chk('tournament export retains the assigned cap',
  public.my_data() -> 'tournaments' @> '[{"name":"Bay Open","cap":"7"}]');
select pg_temp.chk('tournament pay: nothing is due until all three details are set',
  (select my_payment is null from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('tournament pay: checkout waits for them too',
  pg_temp.tp_pay(:'tp_id', :'TP_A', 'pi_tp_0') like '%isn''t taking payments yet%');
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.tp_save(:'tp_id', :'tp_today', 6000, 10, 15);
reset role;
select pg_temp.chk('tournament pay: players with a spot hear that they can pay',
  pg_temp.tp_mail(:'TP_A', 'Pay $60 by') = 1);
select pg_temp.as_user(:'TP_A');
select pg_temp.chk('tournament pay: the calendar shows what is due and when',
  (select (my_payment, my_payment_cents, my_pay_by) = ('due', 6000, :'tp_today'::date + 10)
   from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_B');
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;


-- A player without a spot can't be charged.
select pg_temp.chk('tournament pay: the waitlist can''t pay',
  pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c0') = 'You need a spot on the roster to pay.'
  and pg_temp.tp(:'TP_C') is null);
select pg_temp.chk('tournament pay: someone who never answered can''t pay',
  pg_temp.tp_pay(:'tp_id', :'TP_D', 'pi_tp_d0') = 'You need a spot on the roster to pay.');
select pg_temp.chk('tournament pay: players can''t read or call the payment tables and functions',
  not has_table_privilege('authenticated', 'public.tournament_payments', 'select, insert, update, delete')
  and not has_function_privilege('authenticated', 'public.start_tournament_payment(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated',
    'public.complete_tournament_payment(uuid, text, text, integer, text)', 'execute'));

-- Checkout is reserved for the price the database set, and only while they have the spot.
select public.start_tournament_payment(:'TP_A', :'tp_id') ->> 'id' as tp_pay \gset
create function pg_temp.tp_params(cents int) returns jsonb language sql as $$
  select jsonb_build_object('customer', 'cus_tp', 'line_items',
    jsonb_build_array(jsonb_build_object('price_data', jsonb_build_object('unit_amount', cents)))) $$;
select pg_temp.chk('tournament pay: checkout refuses another price',
  public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(100)) ->> 'problem'
    like 'Your payment details changed%');
select public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(6000)) ->> 'id' as tp_res \gset
select pg_temp.chk('tournament pay: the Stripe page is saved',
  public.save_booking_checkout('tournament', :'tp_pay', :'tp_res', 'cs_tp_open'));
select pg_temp.chk('...as open',
  (select checkout_open from public.tournament_payments where id = :'tp_pay'));
select pg_temp.as_user(:'TP_A');
select public.answer_tournament(:'tp_id', 'out');
reset role;
select pg_temp.chk('tournament pay: dropping out marks the open Stripe page for closing',
  (select session_id = 'cs_tp_open' from public.tournament_checkouts_to_close())
  and public.reserve_booking_checkout('tournament', :'tp_pay', pg_temp.tp_params(6000)) ->> 'problem'
    = 'You need a spot on the roster to pay.');
select pg_temp.chk('tournament pay: the next player is told what to pay', pg_temp.tp_mail(:'TP_C', 'Pay $60 by') = 1);
select pg_temp.chk('tournament pay: coaches hear who dropped out and who got the spot',
  pg_temp.tp_mail(:'TP_ADMIN', 'Ana Alpha dropped out and no longer has a field spot at Bay Open. Cy Charlie got') = 1);
select pg_temp.chk('tournament pay: money that arrives after they dropped out goes back',
  (public.complete_tournament_payment(:'tp_pay', 'pi_tp_a1', 'cs_tp_open', 6000, null) ->> 'refund')::boolean);
select pg_temp.chk('...all of it, and they hear why',
  (select amount_cents = 6000 from public.tournament_refunds_due(:'tp_pay'))
  and pg_temp.tp_mail(:'TP_A', 'no longer have a spot') = 1);
select pg_temp.chk('tournament pay: the same payment reported twice counts once',
  (public.complete_tournament_payment(:'tp_pay', 'pi_tp_a1', 'cs_tp_open', 6000, null) ->> 'already')::boolean
  and (select count(*) = 1 from public.payments where stripe_id = 'pi_tp_a1'));
select public.tournament_refund_refused(:'tp_pay', 0);
select public.tournament_refund_refused(:'tp_pay', 0);
select pg_temp.chk('tournament pay: a refused refund counts one try',
  (select tries = 1 from public.tournament_refunds_due(:'tp_pay')));
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: coaches see a refund that hasn''t gone through',
  public.coach_problems()::text like '%1 tournament refund has not gone through%');
reset role;
select public.record_refund_for_intent('pi_tp_a1', 're_tp_a1', 6000);
select pg_temp.chk('tournament pay: a recorded refund is no longer owed',
  not exists (select 1 from public.tournament_refunds_due()));

-- Paid, then dropped out by the refund date: all of it goes back.
select pg_temp.chk('tournament pay: a player with a spot pays',
  pg_temp.tp_pay(:'tp_id', :'TP_B', 'pi_tp_b1') = 'false');
select pg_temp.chk('tournament pay: once is enough',
  pg_temp.tp_pay(:'tp_id', :'TP_B', 'pi_tp_b2') = 'You already paid for this tournament.');
select pg_temp.chk('tournament pay: a second payment from an old page goes back',
  (public.complete_tournament_payment((select id from public.tournament_payments where payment_intent = 'pi_tp_b1'),
    'pi_tp_b2', 'cs_tp_b2', 6000, null) ->> 'refund')::boolean
  and pg_temp.tp_mail(:'TP_B', 'already paid') = 1);
select public.record_refund_for_intent('pi_tp_b2', 're_tp_b2', 6000);
select pg_temp.as_user(:'TP_B');
select pg_temp.chk('tournament pay: the calendar says paid',
  (select my_payment = 'paid' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'out');
select pg_temp.chk('tournament pay: dropping out by the refund date starts a full refund',
  (select my_payment = 'refund' and my_payment_cents = 6000 from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('...which is owed in full',
  (select (payment_intent, amount_cents) = ('pi_tp_b1', 6000) from public.tournament_refunds_due()));
select public.record_refund_for_intent('pi_tp_b1', 're_tp_b1', 6000);
select pg_temp.as_user(:'TP_B');
select pg_temp.chk('...and then shows as refunded',
  (select my_payment = 'refunded' from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: the money report has its own line',
  (select sum(payments) = 3 and sum(refunds_cents) = 18000
   from public.coach_money_report(:'tp_today'::date - 1, :'tp_today'::date + 1) where category = 'Tournaments'));

-- After the refund date the money goes back only when another player takes the spot.
reset role;
select pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c1');
update public.tournaments set refund_until = :'tp_today'::date - 1 where id = :'tp_id';
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'out');
select pg_temp.chk('tournament pay: dropping out later waits for a replacement',
  (select my_payment = 'dropped' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.chk('tournament pay: coming back uses the money already paid',
  (select my_payment = 'paid' from public.tournament_calendar() where id = :'tp_id'));
select public.answer_tournament(:'tp_id', 'out');
reset role;
select pg_temp.chk('...and nothing is owed while the spot is free',
  not exists (select 1 from public.tournament_refunds_due()));
select pg_temp.as_user(:'TP_D');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;
select pg_temp.chk('tournament pay: the refund is owed once someone takes the spot',
  (select payment_intent = 'pi_tp_c1' from public.tournament_refunds_due())
  and pg_temp.tp_mail(:'TP_C', 'another player took your spot') = 1);
select public.record_refund_for_intent('pi_tp_c1', 're_tp_c1', 6000);

-- Pay-by dates. D and B have the two spots; C waits.
select pg_temp.as_user(:'TP_B');
select public.answer_tournament(:'tp_id', 'in', 'field');
select pg_temp.as_user(:'TP_C');
select public.answer_tournament(:'tp_id', 'in', 'field');
reset role;
update public.tournaments set payment_due_on = :'tp_today'::date + 1 where id = :'tp_id';
update public.tournament_players set spot_at = now() - interval '20 days' where user_id = :'TP_B';
select pg_temp.as_user(:'TP_D');
select pg_temp.chk('tournament pay: a new spot always has 3 days to pay',
  (select my_pay_by = :'tp_today'::date + 3 from public.tournament_calendar() where id = :'tp_id'));
reset role;
select pg_temp.chk('tournament pay: a reminder goes out 2 days before', public.run_tournament_payments() = 1
  and pg_temp.tp_mail(:'TP_B', 'your spot can go to the next player') = 1);
select pg_temp.chk('...once', public.run_tournament_payments() = 0);
update public.tournaments set payment_due_on = :'tp_today'::date - 1 where id = :'tp_id';
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.chk('tournament pay: a missed date shows for the coach',
  jsonb_path_exists(public.tournament_rosters() -> :'tp_id',
    '$[*] ? (@.name == "Bo Bravo" && @.payment == "late")'));
reset role;
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now();
select pg_temp.chk('tournament pay: nobody loses a spot while payments are paused',
  public.run_tournament_payments() = 0 and pg_temp.tp_spot(:'TP_B') = 'spot');
update public.settings set bookings_paused_at = null;
select public.run_tournament_payments();
select pg_temp.chk('tournament pay: an unpaid spot goes to the next player waiting',
  pg_temp.tp_spot(:'TP_B') = 'out' and pg_temp.tp_spot(:'TP_C') = 'spot' and pg_temp.tp_spot(:'TP_D') = 'spot'
  and pg_temp.tp_mail(:'TP_B', 'You no longer have a spot') = 1
  and pg_temp.tp_mail(:'TP_ADMIN', 'Bo Bravo didn''t pay in time and no longer has') = 1);
update public.tournament_players set spot_at = now() - interval '20 days' where user_id = :'TP_D';
select public.run_tournament_payments();
select public.run_tournament_payments();
select pg_temp.chk('tournament pay: with nobody waiting they keep the spot, and coaches hear once',
  pg_temp.tp_spot(:'TP_D') = 'spot' and pg_temp.tp_mail(:'TP_ADMIN', 'Di Delta hasn''t paid') = 1);

-- Paid outside the app.
select pg_temp.as_user(:'TP_D');
select pg_temp.fails('tournament pay: players can''t mark themselves paid',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_D'), 'Admins only');
reset role;
update public.profiles set role = 'coach' where id = :'TP_D';
select pg_temp.as_user(:'TP_D');
select pg_temp.fails('tournament pay: a coach who isn''t an admin can''t mark a payment',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_D'), 'Admins only');
reset role;
update public.profiles set role = 'player' where id = :'TP_D';
select pg_temp.as_user(:'TP_ADMIN');
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D');
select pg_temp.fails('tournament pay: only a player with a spot can be marked paid',
  format('select public.coach_mark_tournament_paid(%L, %L)', :'tp_id', :'TP_B'), 'need a spot');
select pg_temp.as_user(:'TP_D');
select pg_temp.chk('tournament pay: an admin records a payment made outside the app',
  (select my_payment = 'paid_outside' from public.tournament_calendar() where id = :'tp_id'));
select pg_temp.as_user(:'TP_ADMIN');
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D', false);
select public.coach_mark_tournament_paid(:'tp_id', :'TP_D');
select public.coach_remove_tournament_player(:'tp_id', :'TP_D');
reset role;
select pg_temp.chk('tournament pay: the app never refunds money it didn''t take',
  not exists (select 1 from public.tournament_refunds_due())
  and not exists (select 1 from public.payments where user_id = :'TP_D'));
select pg_temp.tp_pay(:'tp_id', :'TP_C', 'pi_tp_c2');
select pg_temp.as_user(:'TP_ADMIN');
select pg_temp.fails('tournament pay: a card payment is refunded, not unmarked',
  format('select public.coach_mark_tournament_paid(%L, %L, false)', :'tp_id', :'TP_C'), 'Refund it from Payments');
reset role;
select pg_temp.chk('tournament pay: the go-live clean-up removes test payments',
  (public.clear_test_mode_data() #>> '{deleted,tournament_payments}')::int > 5);
rollback;

-- Tournament cap numbers (20261228180000).
begin;
\set TC_COACH 91ab0000-0000-0000-0000-0000000000c0
\set TC_A 91ab0000-0000-0000-0000-0000000000a1
\set TC_B 91ab0000-0000-0000-0000-0000000000a2
\set TC_C 91ab0000-0000-0000-0000-0000000000a3
\set TC_D 91ab0000-0000-0000-0000-0000000000a4
\set TC_G 91ab0000-0000-0000-0000-0000000000a5
\set TC_H 91ab0000-0000-0000-0000-0000000000a6
\set TC_T 91ab0000-0000-0000-0000-0000000000f1
\set TC_PR 91ab0000-0000-0000-0000-0000000000f2
select pg_temp.acct(:'TC_COACH', 'Cam', 'Coach', date '1990-01-01');
select pg_temp.acct(:'TC_A', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'TC_B', 'Bo', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'TC_C', 'Cy', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'TC_D', 'Di', 'Delta', date '1990-01-01');
select pg_temp.acct(:'TC_G', 'Gus', 'Goal', date '1990-01-01');
select pg_temp.acct(:'TC_H', 'Hal', 'Hands', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'TC_COACH';
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'TC_T', 'Caps', current_date + 30, current_date + 31, 10, 3, now() - interval '20 days');
create function pg_temp.tc_picks(u uuid, picks text[], saved timestamptz) returns void language sql as $$
  update public.profiles set cap_numbers = picks,
    cap_numbers_added = (select jsonb_object_agg(n, saved) from unnest(picks) n) where id = u $$;
-- A and B said In during the first week, B first; C and D came later, C first.
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
select :'TC_T', x.u::uuid, 'in', x.r, 'spot', now() - x.ago::interval from (values
  (:'TC_A', 'field', '14 days'), (:'TC_B', 'field', '19 days'), (:'TC_C', 'field', '10 days'),
  (:'TC_D', 'field', '9 days'), (:'TC_G', 'goalie', '18 days'), (:'TC_H', 'goalie', '17 days')) x(u, r, ago);
create function pg_temp.tc(u uuid) returns text language sql security definer as $$
  select concat_ws('/', x ->> 'cap', coalesce(x ->> 'choice', '-'))
  from (select public.coach_suggest_tournament_caps('91ab0000-0000-0000-0000-0000000000f1') -> u::text as x) y $$;

select pg_temp.tc_picks(:'TC_A', '{7,8}', now() - interval '1 day');
select pg_temp.tc_picks(:'TC_B', '{7,9}', now() - interval '3 days');
select pg_temp.tc_picks(:'TC_C', '{9,7}', now() - interval '9 days');
select pg_temp.tc_picks(:'TC_D', '{9,7}', now() - interval '10 days');
select pg_temp.tc_picks(:'TC_G', '{7,13}', now());
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: within the first week, whoever saved the number earliest gets it when attendance ties',
  pg_temp.tc(:'TC_B') = '7/1' and pg_temp.tc(:'TC_A') = '8/2');
select pg_temp.chk('caps: a first choice beats a second choice, even from someone who said In earlier',
  pg_temp.tc(:'TC_C') = '9/1');
select pg_temp.chk('caps: after the first week, saying In first wins over saving the number first',
  pg_temp.tc(:'TC_D') = '2/-');
select pg_temp.chk('caps: a pick that doesn''t fit is skipped, and a player without picks gets a free number',
  pg_temp.tc(:'TC_G') = '13/2' and pg_temp.tc(:'TC_H') = '1/-');
reset role;
insert into public.practices (id, title, starts_at, ends_at)
  values (:'TC_PR', 'Pool', now() - interval '30 days', now() - interval '30 days' + interval '2 hours');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
  values (:'TC_PR', :'TC_A', 'field', 'confirmed', 'comp', 0);
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: attendance settles a tie before the date the number was saved',
  pg_temp.tc(:'TC_A') = '7/1' and pg_temp.tc(:'TC_B') = '2/-');
reset role;
update public.practices set starts_at = now() - interval '7 months',
  ends_at = now() - interval '7 months' + interval '2 hours'
  where id = :'TC_PR';
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: attendance goes back 6 months', pg_temp.tc(:'TC_B') = '7/1');
reset role;
update public.practices set starts_at = now() - interval '30 days',
  ends_at = now() - interval '30 days' + interval '2 hours'
  where id = :'TC_PR';
update public.settings set cap_tie_days = 0;
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: with no tie days, saying In first wins over attendance', pg_temp.tc(:'TC_B') = '7/1');
reset role;
update public.settings set cap_tie_days = 7;

-- Saving.
select pg_temp.as_user(:'TC_A');
select pg_temp.fails('caps: players can''t save them',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_A', '7')),
  'Coaches only');
select pg_temp.fails('caps: players can''t ask for suggestions',
  format('select public.coach_suggest_tournament_caps(%L)', :'TC_T'), 'Coaches only');
select pg_temp.as_user(:'TC_COACH');
select pg_temp.fails('caps: no number twice on a team',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T',
    jsonb_build_object(:'TC_A', '7', :'TC_B', '7')), 'same team have cap 7');
select pg_temp.fails('caps: a field player can''t wear 1',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_A', '1')),
  'Ana Alpha''s cap doesn''t fit');
select pg_temp.fails('caps: a goalie can''t wear 7',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_G', '7')),
  'doesn''t fit their position');
select pg_temp.fails('caps: only players with a spot get one',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_COACH', '7')),
  'roster changed');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '7', :'TC_B', '8', :'TC_G', '13'));
select pg_temp.fails('caps: a number someone else keeps can''t be given out',
  format('select public.coach_save_tournament_caps(%L, %L)', :'TC_T', jsonb_build_object(:'TC_C', '13')),
  'have cap 13');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '8', :'TC_B', '7'));
select pg_temp.as_user(:'TC_B');
select pg_temp.chk('caps: two players can swap, and each sees their own',
  (select my_cap = '7' from public.tournament_calendar() where id = :'TC_T')
  and public.my_data() #>> '{tournaments,0,cap}' = '7');
select pg_temp.chk('caps: players don''t get anyone else''s number',
  not jsonb_path_exists(public.tournament_rosters() -> :'TC_T', '$[*].cap'));

-- Two teams each have their own set.
reset role;
update public.tournaments set team_count = 2 where id = :'TC_T';
select pg_temp.as_user(:'TC_COACH');
select pg_temp.fails('caps: teams come first',
  format('select public.coach_suggest_tournament_caps(%L)', :'TC_T'), 'Put every player on a team');
select public.coach_set_tournament_teams(:'TC_T',
  jsonb_build_object(:'TC_A', 1, :'TC_B', 2, :'TC_C', 1, :'TC_D', 2, :'TC_G', 1, :'TC_H', 2));
select pg_temp.chk('caps: changing teams clears the numbers',
  not jsonb_path_exists(public.tournament_rosters() -> :'TC_T', '$[*].cap ? (@ != null)'));
select pg_temp.chk('caps: the same pick works on both teams',
  pg_temp.tc(:'TC_A') = '7/1' and pg_temp.tc(:'TC_B') = '7/1');
select public.coach_save_tournament_caps(:'TC_T', jsonb_build_object(:'TC_A', '7', :'TC_B', '7'));
select public.coach_remove_tournament_player(:'TC_T', :'TC_A');
select public.coach_give_tournament_spot(:'TC_T', :'TC_A', 'field');
select pg_temp.as_user(:'TC_A');
select pg_temp.chk('caps: leaving the roster gives up the number',
  (select my_status = 'spot' and my_cap is null from public.tournament_calendar() where id = :'TC_T'));

-- More players than numbers.
reset role;
update public.tournaments set team_count = 1 where id = :'TC_T';
update public.tournament_players set team = null where tournament_id = :'TC_T';
update public.profiles set cap_numbers = null, cap_numbers_added = null where id::text like '91ab0000%';
insert into auth.users (id, email) select ('91ab0000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid,
  'caps' || n || '@example.test' from generate_series(1, 12) n;
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
select :'TC_T', ('91ab0000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'in', 'field', 'spot', now()
from generate_series(1, 12) n;
select pg_temp.as_user(:'TC_COACH');
select pg_temp.chk('caps: no suggestion repeats a number, and players left over get none',
  (select count(*) = 18 and count(v ->> 'cap') = 16 and count(distinct v ->> 'cap') = 16
   from jsonb_each(public.coach_suggest_tournament_caps(:'TC_T')) e(k, v)));
reset role;
select pg_temp.chk('caps: sessions have no cap numbers', not exists (
  select 1 from information_schema.columns where table_schema = 'public' and table_name in ('signups', 'practices')
    and column_name = 'cap'));
rollback;
