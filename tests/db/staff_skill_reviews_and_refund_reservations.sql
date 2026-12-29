-- Coach review: the new skills are on the checklist under the right tiers.
begin;
\set CR_P 92ab0000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'CR_P', 'Skill', 'Reader', date '1990-01-01');
select pg_temp.as_user(:'CR_P');
select pg_temp.chk('skills: coach-reviewed additions appear under the right tiers',
  public.my_skills() -> 'skills' @> '[
    {"id":"rec-rules","title":"2 m box, 5 m and 6 m lines"},
    {"id":"rec-free-throw","tier":"recreational"},
    {"id":"rec-treading-pass","tier":"recreational"},
    {"id":"int-man-down","tier":"intermediate"},
    {"id":"int-field-block","tier":"intermediate"},
    {"id":"comp-draw-exclusions","tier":"competitive"},
    {"id":"comp-man-up-clock","tier":"competitive"}]'::jsonb);
rollback;

-- Manual refund reservations (Gold Medal Wave 0).
begin;
\set RS_ADMIN 91a90000-0000-0000-0000-0000000000b1
\set RS_PLAYER 91a90000-0000-0000-0000-0000000000b2
select pg_temp.acct(:'RS_ADMIN', 'Refund', 'Admin', date '1990-01-01');
select pg_temp.acct(:'RS_PLAYER', 'Refund', 'Player', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'RS_ADMIN';
insert into public.payments(user_id, kind, description, amount_cents, stripe_id)
values (:'RS_PLAYER', 'membership', 'Refund reservation fixture', 1500, 'pi_reservation_test')
returning id as rs_payment \gset

set local role service_role;
select public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1000, 'reserve-one') as rs_plan \gset
select pg_temp.chk('reservation: reserves once and is idempotent',
  public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1000, 'reserve-one') = :'rs_plan'::jsonb);
select pg_temp.fails('reservation: a competing request cannot over-refund',
  format('select public.coach_refund_reserve(%L, %L, 600, %L)', :'rs_payment', :'RS_ADMIN', 'reserve-two'),
  'already in progress', 'service_role');
select public.coach_refund_mark_pending('reserve-one', 're_reservation_pending');
reset role;
select pg_temp.chk('reservation: pending holds the amount without a settled ledger entry',
  public.coach_refund_reserved(:'rs_payment') = 1000 and public.refunded_so_far('pi_reservation_test') = 0);
select pg_temp.as_user(:'RS_ADMIN');
select pg_temp.fails('reservation: account credit cannot consume a pending card refund',
  format('select public.coach_refund_as_credit(%L, 600, %L)', :'rs_payment', ''),
  'Only $5.00', 'authenticated');
set local role service_role;
select public.coach_refund_release('reserve-one', 'processor refused', 're_reservation_pending');
select public.record_refund_failed('re_reservation_pending', 'pi_reservation_test', 1000, 'failed', '{}');
reset role;
select pg_temp.chk('reservation: a failed pending refund never writes settlement ledger rows',
  not exists (select 1 from public.payments
    where stripe_id in ('re_reservation_pending', 're_reservation_pending-failed')));
set local role service_role;
select public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1200, 'reserve-next');
select public.record_refund_for_intent('pi_reservation_test', 're_reservation_success', 1200, 'reserve-next');
select public.record_refund_for_intent('pi_reservation_test', 're_reservation_success', 1200, 'reserve-next');
select pg_temp.chk('reservation: a webhook settles an interrupted request and retries reuse the refund',
  (public.coach_refund_reserve(:'rs_payment', :'RS_ADMIN', 1200, 'reserve-next') ->> 'already_succeeded')::boolean);
reset role;
select pg_temp.chk('reservation: settlement is recorded once and releases the reservation',
  public.coach_refund_reserved(:'rs_payment') = 0
  and public.refunded_so_far('pi_reservation_test') = 1200
  and (select count(*) = 1 from public.payments where stripe_id = 're_reservation_success'));
set local role service_role;
select public.record_refund_failed('re_reservation_success', 'pi_reservation_test', 1200, 'failed', '{}');
select pg_temp.fails('reservation: a later failure invalidates the previous successful response',
  format('select public.coach_refund_reserve(%L, %L, 1200, %L)', :'rs_payment', :'RS_ADMIN', 'reserve-next'),
  'attempt failed in Stripe', 'service_role');
reset role;
select pg_temp.chk('reservation: the reversal restores the refundable balance',
  public.refunded_so_far('pi_reservation_test') = 0);
select pg_temp.chk('reservation: browser roles cannot execute the service RPCs',
  not has_function_privilege('anon', 'public.coach_refund_reserve(uuid,uuid,integer,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.coach_refund_release(text,text,text)', 'execute'));
rollback;
