\i supabase/migrations/20270101010000_tournament_payment_hold_release.sql

begin;
select gen_random_uuid() as hold_coach, gen_random_uuid() as hold_player, gen_random_uuid() as hold_waiting,
  public.pacific_today() as hold_today \gset
select pg_temp.acct(:'hold_coach', 'Hold', 'Coach', date '1990-01-01');
select pg_temp.acct(:'hold_player', 'Hold', 'Player', date '1990-01-01');
select pg_temp.acct(:'hold_waiting', 'Hold', 'Waiting', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'hold_coach';

set local role authenticated;
select pg_temp.as_user(:'hold_coach');
select public.coach_save_tournament('Payment hold release', :'hold_today'::date + 30, :'hold_today'::date + 31,
  p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000, p_individual_entry => true,
  p_payment_due_on => :'hold_today'::date + 1, p_refund_until => :'hold_today'::date + 7) as hold_event \gset
select public.coach_give_tournament_spot(:'hold_event', :'hold_player', 'field');
reset role;

-- Let the original deadline pass while a spot is held and its team is unpublished.
update public.tournaments set payment_due_on = :'hold_today'::date - 4 where id = :'hold_event';
update public.tournament_players
set spot_at = (:'hold_today'::date - 10)::timestamp at time zone 'America/Los_Angeles',
  pay_reminded_at = now() - interval '5 days', pay_late_told_at = now() - interval '4 days'
where tournament_id = :'hold_event' and user_id = :'hold_player';
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
values (:'hold_event', :'hold_waiting', 'in', 'field', 'waitlist', clock_timestamp());
select pg_temp.chk('payment hold: setup has no published team or outstanding payment request',
  (select individual_entry and teams_published_at is null from public.tournaments where id = :'hold_event')
  and not exists (select 1 from public.email_outbox where subject = 'Pay for Payment hold release'));

set local role authenticated;
select pg_temp.as_user(:'hold_coach');
select public.coach_save_tournament('Payment hold release', :'hold_today'::date + 30, :'hold_today'::date + 31,
  :'hold_event', p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000, p_individual_entry => false,
  p_payment_due_on => :'hold_today'::date - 4, p_refund_until => :'hold_today'::date + 7);
reset role;
select public.run_tournament_payments();
select pg_temp.chk('payment hold: an immediate run keeps the spot and leaves the next player waiting',
  (select status = 'spot' from public.tournament_players
   where tournament_id = :'hold_event' and user_id = :'hold_player')
  and (select status = 'waitlist' from public.tournament_players
    where tournament_id = :'hold_event' and user_id = :'hold_waiting'));
select pg_temp.chk('payment hold: payment flags reset and the original spot time stays',
  (select pay_reminded_at is null and pay_late_told_at is null
      and (spot_at at time zone 'America/Los_Angeles')::date = :'hold_today'::date - 10
    from public.tournament_players where tournament_id = :'hold_event' and user_id = :'hold_player'));
select pg_temp.chk('payment hold: the player gets one request with three Pacific days to pay',
  (select count(*) = 1 and bool_and(body like '%' || to_char(:'hold_today'::date + 3, 'FMDay Mon FMDD') || '%')
   from public.email_outbox where user_id = :'hold_player' and subject = 'Pay for Payment hold release')
  and not exists (select 1 from public.email_outbox where user_id = :'hold_waiting'
    and subject = 'Pay for Payment hold release'));
set local role authenticated;
select pg_temp.as_user(:'hold_player');
select pg_temp.chk('payment hold: the player calendar uses the extended deadline',
  (select my_payment = 'due' and my_pay_by = :'hold_today'::date + 3
   from public.tournament_calendar() where id = :'hold_event'));
reset role;

-- A player whose team was already published keeps their 3-day deadline when individual entry is turned off.
set local role authenticated;
select pg_temp.as_user(:'hold_coach');
select public.coach_save_tournament('Published hold keep', :'hold_today'::date + 30, :'hold_today'::date + 31,
  p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000, p_individual_entry => true,
  p_payment_due_on => :'hold_today'::date + 1, p_refund_until => :'hold_today'::date + 7) as pub_event \gset
select public.coach_give_tournament_spot(:'pub_event', :'hold_player', 'field');
reset role;
update public.tournaments set payment_due_on = :'hold_today'::date - 4 where id = :'pub_event';
update public.tournament_players
set spot_at = (:'hold_today'::date - 10)::timestamp at time zone 'America/Los_Angeles'
where tournament_id = :'pub_event' and user_id = :'hold_player';
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at)
values (:'pub_event', :'hold_waiting', 'in', 'field', 'waitlist', clock_timestamp());
set local role authenticated;
select pg_temp.as_user(:'hold_coach');
select public.coach_publish_tournament_teams(:'pub_event', true);
reset role;
select pg_temp.chk('published hold: publishing emails the player a deadline 3 days out',
  (select count(*) = 1 and bool_and(body like '%' || to_char(:'hold_today'::date + 3, 'FMDay Mon FMDD') || '%')
   from public.email_outbox where user_id = :'hold_player' and subject = 'Pay for Published hold keep'));
set local role authenticated;
select pg_temp.as_user(:'hold_coach');
select public.coach_save_tournament('Published hold keep', :'hold_today'::date + 30, :'hold_today'::date + 31,
  :'pub_event', p_field_cap => 1, p_goalie_cap => 0, p_price_cents => 6000, p_individual_entry => false,
  p_payment_due_on => :'hold_today'::date - 4, p_refund_until => :'hold_today'::date + 7);
reset role;
select public.run_tournament_payments();
select pg_temp.chk('published hold: turning off individual entry does not shorten the deadline or release the spot',
  (select status = 'spot' from public.tournament_players
   where tournament_id = :'pub_event' and user_id = :'hold_player')
  and (select status = 'waitlist' from public.tournament_players
    where tournament_id = :'pub_event' and user_id = :'hold_waiting')
  and (select count(*) = 1 from public.email_outbox
    where user_id = :'hold_player' and subject = 'Pay for Published hold keep'));
set local role authenticated;
select pg_temp.as_user(:'hold_player');
select pg_temp.chk('published hold: the player calendar keeps the 3-day deadline',
  (select my_payment = 'due' and my_pay_by = :'hold_today'::date + 3
   from public.tournament_calendar() where id = :'pub_event'));
reset role;
select pg_temp.as_user(null);
rollback;
