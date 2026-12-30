\i supabase/migrations/20261230030000_tournament_team_cost.sql

begin;
select gen_random_uuid() as cost_coach, public.pacific_today() as cost_today \gset
select pg_temp.acct(:'cost_coach', 'Cost', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'cost_coach';
create temp table cost_players (n int primary key, id uuid not null default gen_random_uuid());
insert into cost_players (n) select generate_series(1, 11);
select pg_temp.acct(id, 'Cost', 'Player' || n, date '1990-01-01') from cost_players;
grant select on cost_players to authenticated;
select id as cost_one from cost_players where n = 1 \gset
select id as cost_two from cost_players where n = 2 \gset
select id as cost_three from cost_players where n = 3 \gset
select id as cost_last from cost_players where n = 11 \gset

set local role authenticated;
select pg_temp.as_user(:'cost_coach');
select public.coach_save_tournament('Team cost', :'cost_today'::date + 30, :'cost_today'::date + 31,
  p_field_cap => 10, p_goalie_cap => 2, p_price_cents => 5000, p_team_fee_cents => 80000) as cost_event \gset
select public.coach_give_tournament_spot(:'cost_event', id, 'field') from cost_players where n <= 9;
select pg_temp.chk('team cost: the share is an estimate, rounded up to the cent, and no price is set yet',
  (select team_fee_cents = 80000 and price_cents is null and share_now_cents = 8889 and share_full_cents = 6667
   from public.tournament_calendar() where id = :'cost_event'));
select pg_temp.fails('team cost: the share waits for the pay-by date',
  format('select public.coach_set_tournament_share(%L, 8889)', :'cost_event'), 'pay-by date first');
select public.coach_save_tournament('Team cost', :'cost_today'::date + 30, :'cost_today'::date + 31, :'cost_event',
  p_field_cap => 10, p_goalie_cap => 2, p_payment_due_on => :'cost_today'::date + 2,
  p_refund_until => :'cost_today'::date + 10);
select pg_temp.chk('team cost: a save that sends no cost keeps it',
  (select team_fee_cents = 80000 and price_cents is null from public.tournament_calendar() where id = :'cost_event'));
select pg_temp.fails('team cost: players get at least 3 days to pay',
  format('select public.coach_set_tournament_share(%L, 8889)', :'cost_event'), 'at least 3 days');
select public.coach_save_tournament('Team cost', :'cost_today'::date + 30, :'cost_today'::date + 31, :'cost_event',
  p_field_cap => 10, p_goalie_cap => 2, p_payment_due_on => :'cost_today'::date + 5);
select pg_temp.fails('team cost: a team cost and individual entry can''t go together',
  format('select public.coach_save_tournament(%L, %L, %L, %L, p_field_cap => 10, p_goalie_cap => 2,
    p_individual_entry => true, p_team_fee_cents => 80000)', 'Team cost', :'cost_today'::date + 30,
    :'cost_today'::date + 31, :'cost_event'), 'enters as a team');

select pg_temp.as_user(:'cost_one');
select pg_temp.chk('team cost: nobody is asked to pay before the share is set',
  (select my_payment is null and my_pay_by is null from public.tournament_calendar() where id = :'cost_event'));
select pg_temp.fails('team cost: players can''t set the share',
  format('select public.coach_set_tournament_share(%L, 8889)', :'cost_event'), 'Coaches only');
reset role;
select pg_temp.chk('team cost: checkout is closed before the share is set',
  public.start_tournament_payment(:'cost_one', :'cost_event') ->> 'problem' like '%isn''t taking payments yet%');

set local role authenticated;
select pg_temp.as_user(:'cost_coach');
select public.coach_give_tournament_spot(:'cost_event', id, 'field') from cost_players where n = 10;
select pg_temp.fails('team cost: a share worked out from an older roster is refused',
  format('select public.coach_set_tournament_share(%L, 8889)', :'cost_event'), 'share is now $80');
select public.coach_set_tournament_share(:'cost_event', 8000);
select public.coach_set_tournament_share(:'cost_event', 8000);
reset role;
select pg_temp.chk('team cost: $800 between 10 players asks each for $80 once, with the pay-by date',
  (select count(*) = 10 and bool_and(body like '%is $80%costs $800%between 10 players%Pay $80%by %')
   from public.email_outbox where subject = 'Pay for Team cost'));
select pg_temp.chk('team cost: checkout charges the share',
  (public.start_tournament_payment(:'cost_one', :'cost_event') ->> 'amount_cents')::int = 8000);
update public.tournament_payments set stripe_session_id = 'cs_cost_old', checkout_open = true
where tournament_id = :'cost_event';

-- An 11th player before anyone pays: the coach can set it again, and the page open at the old amount closes.
set local role authenticated;
select pg_temp.as_user(:'cost_coach');
select public.coach_give_tournament_spot(:'cost_event', :'cost_last', 'goalie');
select public.coach_set_tournament_share(:'cost_event', 7273);
reset role;
select pg_temp.chk('team cost: a changed share closes checkout pages open at the old one',
  exists (select 1 from public.tournament_checkouts_to_close() where session_id = 'cs_cost_old')
  and (public.start_tournament_payment(:'cost_one', :'cost_event') ->> 'amount_cents')::int = 7273);

set local role authenticated;
select pg_temp.as_user(:'cost_coach');
select public.coach_save_tournament('Team cost', :'cost_today'::date + 30, :'cost_today'::date + 31, :'cost_event',
  p_field_cap => 10, p_goalie_cap => 2, p_payment_due_on => :'cost_today'::date + 5,
  p_refund_until => :'cost_today'::date + 10, p_team_count => 2);
select pg_temp.chk('team cost: another team before anyone pays clears the share, and everyone splits both teams'' cost',
  (select price_cents is null and share_now_cents = 14546 from public.tournament_calendar() where id = :'cost_event'));
select public.coach_set_tournament_share(:'cost_event', 14546);
select public.coach_mark_tournament_paid(:'cost_event', :'cost_two');
select public.coach_remove_tournament_player(:'cost_event', :'cost_one');
select pg_temp.chk('team cost: once someone has paid, a dropout changes nobody''s share',
  (select price_cents = 14546 from public.tournament_calendar() where id = :'cost_event'));
select pg_temp.fails('team cost: the share can''t change once someone has paid',
  format('select public.coach_set_tournament_share(%L, 16000)', :'cost_event'), 'already paid');
select pg_temp.fails('team cost: the cost can''t change once someone has paid',
  format('select public.coach_save_tournament(%L, %L, %L, %L, p_field_cap => 10, p_goalie_cap => 2,
    p_team_fee_cents => 90000)', 'Team cost', :'cost_today'::date + 30, :'cost_today'::date + 31, :'cost_event'),
  'already paid');
reset role;

-- Dropping out: the money waits for someone to take the spot, however early it is.
select public.complete_tournament_payment(
  (public.start_tournament_payment(:'cost_three', :'cost_event') ->> 'id')::uuid,
  'pi_cost', 'cs_cost', 14546, null);
set local role authenticated;
select pg_temp.as_user(:'cost_three');
select public.answer_tournament(:'cost_event', 'out');
select pg_temp.chk('team cost: a paid player who drops out gets nothing back while the spot is empty',
  (select my_payment = 'dropped' and refund_until is null and my_payment_cents = 14546
   from public.tournament_calendar() where id = :'cost_event'));
reset role;
select pg_temp.chk('team cost: no refund is due for the empty spot',
  not exists (select 1 from public.tournament_refunds_due() where payment_intent = 'pi_cost'));
set local role authenticated;
select pg_temp.as_user(:'cost_coach');
select public.coach_give_tournament_spot(:'cost_event', :'cost_one', 'field');
reset role;
select pg_temp.chk('team cost: the refund goes out once another player takes the spot, who owes the same share',
  exists (select 1 from public.tournament_refunds_due() where payment_intent = 'pi_cost' and amount_cents = 14546)
  and (public.start_tournament_payment(:'cost_one', :'cost_event') ->> 'amount_cents')::int = 14546);
select pg_temp.as_user(null);
rollback;
