\i supabase/migrations/20261230005442_tournament_individual_entry.sql

begin;
select gen_random_uuid() as entry_coach, gen_random_uuid() as entry_player, gen_random_uuid() as entry_later,
  public.pacific_today() as entry_today \gset
select pg_temp.acct(:'entry_coach', 'Entry', 'Coach', date '1990-01-01');
select pg_temp.acct(:'entry_player', 'Entry', 'Player', date '1990-01-01');
select pg_temp.acct(:'entry_later', 'Entry', 'Later', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'entry_coach';
update public.settings set roster_names = 'numbers';

set local role authenticated;
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Club entry', :'entry_today'::date + 30, :'entry_today'::date + 31)
  as entry_club \gset
select pg_temp.chk('individual entry: existing save callers default to club entry',
  (select not individual_entry from public.tournament_calendar() where id = :'entry_club'));
select public.coach_save_tournament('Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31,
  p_field_cap => 2, p_goalie_cap => 0, p_individual_entry => true) as entry_event \gset
select pg_temp.fails('individual entry: an empty roster cannot be published',
  format('select public.coach_publish_tournament_teams(%L, true)', :'entry_event'), 'Add a player');
select public.coach_give_tournament_spot(:'entry_event', :'entry_player', 'field');
select public.coach_save_tournament_caps(:'entry_event', jsonb_build_object(:'entry_player', '7'));
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: a capacity spot is unpublished and has no visible team',
  (select individual_entry and my_status = 'spot' and not teams_published and my_team is null
   from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.fails('individual entry: players cannot publish a roster',
  format('select public.coach_publish_tournament_teams(%L, true)', :'entry_event'), 'Coaches only');
select pg_temp.fails('individual entry: players cannot change the entry method',
  format('select public.coach_save_tournament(%L, %L, %L, %L, p_individual_entry => false)',
    'Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31, :'entry_event'), 'Coaches only');
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: publishing a one-team roster confirms Team A and keeps the saved cap',
  (select teams_published and my_team = 1 and my_cap = '7' from public.tournament_calendar() where id = :'entry_event')
  and (public.tournament_rosters() -> :'entry_event') @> '[{"team":1}]'::jsonb);

select pg_temp.as_user(:'entry_coach');
select public.coach_give_tournament_spot(:'entry_event', :'entry_later', 'field');
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: a later spot waits for the updated roster and other names stay private',
  (select teams_published and my_status = 'spot' and my_team is null
   from public.tournament_calendar() where id = :'entry_event')
  and jsonb_array_length(public.tournament_rosters() -> :'entry_event') = 1);
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: republishing confirms the new team member',
  (select teams_published and my_team = 1 from public.tournament_calendar() where id = :'entry_event'));
reset role;
select pg_temp.chk('individual entry: the spot email says to wait for assignment',
  exists (select 1 from public.email_outbox where user_id = :'entry_later'
    and subject = 'Waiting for team assignment: Individual entry'
    and body like 'You''re waiting for a Tsunami team assignment%'));

set local role authenticated;
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31,
  :'entry_event', p_field_cap => 2, p_goalie_cap => 0, p_team_count => 2);
select pg_temp.chk('individual entry: changing team count hides the roster and keeps the entry method',
  (select team_count = 2 and not teams_published and individual_entry
   from public.tournament_calendar() where id = :'entry_event'));
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_player', 1, :'entry_later', 2));
select public.coach_publish_tournament_teams(:'entry_event', true);
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_later', 2));
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: a published multi-team roster confirms Team B and a no-op save keeps it visible',
  (select teams_published and my_team = 2 from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.as_user(:'entry_coach');
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_later', 1));
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: changing an assignment requires republishing',
  (select not teams_published and my_team is null from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select public.coach_publish_tournament_teams(:'entry_event', false);
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: hiding the roster hides the confirmation again',
  (select not teams_published and my_team is null from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Individual entry payments', :'entry_today'::date + 30, :'entry_today'::date + 31,
  p_field_cap => 1, p_goalie_cap => 0, p_individual_entry => true) as entry_pay \gset
select public.coach_give_tournament_spot(:'entry_pay', :'entry_player', 'field');
select public.coach_save_tournament('Individual entry payments', :'entry_today'::date + 30, :'entry_today'::date + 31,
  :'entry_pay', p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000,
  p_payment_due_on => :'entry_today'::date + 1, p_refund_until => :'entry_today'::date + 10);
select pg_temp.chk('individual entry payment: the coach sees no amount due or deadline before publishing',
  (public.tournament_rosters() -> :'entry_pay' -> 0) @> '{"payment":null,"pay_by":null}'::jsonb);
reset role;

-- Simulate a coach publishing after the original pay-by date, with a waitlisted player ready to move up.
update public.tournaments set payment_due_on = :'entry_today'::date - 7 where id = :'entry_pay';
update public.tournament_players set spot_at = (:'entry_today'::date - 10)::timestamp at time zone 'America/Los_Angeles'
where tournament_id = :'entry_pay' and user_id = :'entry_player';
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
values (:'entry_pay', :'entry_later', 'in', 'field', 'waitlist', clock_timestamp());
select pg_temp.chk('individual entry payment: Checkout waits for publication',
  public.start_tournament_payment(:'entry_player', :'entry_pay') ->> 'problem'
    = 'Your team assignment needs to be published before you can pay.');
select public.run_tournament_payments();
select pg_temp.chk('individual entry payment: no request, reminder or loss of spot before publication',
  (select status = 'spot' and pay_reminded_at is null and pay_late_told_at is null from public.tournament_players
   where tournament_id = :'entry_pay' and user_id = :'entry_player')
  and not exists (select 1 from public.email_outbox where user_id = :'entry_player'
    and subject in ('Pay for Individual entry payments', 'You no longer have a spot: Individual entry payments')));
set local role authenticated;
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry payment: player sees no payment state or deadline before publication',
  (select my_payment is null and my_pay_by is null from public.tournament_calendar() where id = :'entry_pay'));
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_pay', true);
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry payment: late publication gives the player three Pacific days',
  (select my_payment = 'due' and my_pay_by = :'entry_today'::date + 3
   from public.tournament_calendar() where id = :'entry_pay'));
reset role;
select pg_temp.chk('individual entry payment: publication opens Checkout and sends the first request',
  (public.start_tournament_payment(:'entry_player', :'entry_pay') ->> 'id') is not null
  and (select count(*) = 1 from public.email_outbox where user_id = :'entry_player'
    and subject = 'Pay for Individual entry payments' and body like '%You can now pay%'));
select public.run_tournament_payments();
select pg_temp.chk('individual entry payment: the reminder waits until two days before the new deadline',
  (select pay_reminded_at is null from public.tournament_players
   where tournament_id = :'entry_pay' and user_id = :'entry_player'));
update public.tournaments
set teams_published_at = (:'entry_today'::date - 1)::timestamp at time zone 'America/Los_Angeles'
where id = :'entry_pay';
select public.run_tournament_payments();
select public.run_tournament_payments();
select pg_temp.chk('individual entry payment: one reminder goes out and the player keeps the spot until the deadline',
  (select status = 'spot' and pay_reminded_at is not null from public.tournament_players
   where tournament_id = :'entry_pay' and user_id = :'entry_player')
  and (select count(*) = 1 from public.email_outbox where user_id = :'entry_player'
    and subject = 'Pay for Individual entry payments' and body like '%If you don''t pay by then%'));
update public.tournaments
set teams_published_at = (:'entry_today'::date - 4)::timestamp at time zone 'America/Los_Angeles'
where id = :'entry_pay';
select public.run_tournament_payments();
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry payment: an overdue spot passes, but the new player waits for publication',
  (select my_status = 'spot' and my_team is null and my_payment is null and my_pay_by is null
   from public.tournament_calendar() where id = :'entry_pay')
  and (select answer = 'out' from public.tournament_players
    where tournament_id = :'entry_pay' and user_id = :'entry_player')
  and (public.start_tournament_payment(:'entry_later', :'entry_pay') ->> 'problem') is not null);

set local role authenticated;
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Individual entry payments', :'entry_today'::date + 30, :'entry_today'::date + 31,
  :'entry_pay', p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000,
  p_payment_due_on => :'entry_today'::date + 10, p_refund_until => :'entry_today'::date + 10);
select public.coach_publish_tournament_teams(:'entry_pay', true);
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry payment: a later scheduled deadline still applies',
  (select my_payment = 'due' and my_pay_by = :'entry_today'::date + 10
   from public.tournament_calendar() where id = :'entry_pay'));
reset role;
select pg_temp.as_user(null);
rollback;
