-- Only AAL2 admins can see aggregate treasurer figures or pool details. The payout ledger is service-only.
begin;
\set FIN_ADMIN 3ba90000-0000-0000-0000-000000000001
\set FIN_PLAYER 3ba90000-0000-0000-0000-000000000002
\set FIN_COMP 3ba90000-0000-0000-0000-000000000003
\set FIN_MLK 3ba90000-0000-0000-0000-000000000004
\set FIN_BRINK 3ba90000-0000-0000-0000-000000000005
\set FIN_SIGNUP 3ba90000-0000-0000-0000-000000000006
\set FIN_ANNUAL 3ba90000-0000-0000-0000-000000000007
\set FIN_QUARTER 3ba90000-0000-0000-0000-000000000008
select pg_temp.acct(:'FIN_ADMIN', 'Treasurer', 'Admin', date '1990-01-01');
select pg_temp.acct(:'FIN_PLAYER', 'Treasurer', 'Player', date '1990-01-01');
select pg_temp.acct(:'FIN_COMP', 'Treasurer', 'CompFixture', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'FIN_ADMIN';

insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents) values
  (:'FIN_MLK', 'Martin Luther King Jr. Pool', '2001-01-03 01:00Z', '2001-01-03 02:00Z',
   '2000-12-30 00:00Z', '2001-01-02 20:00Z', 1500),
  (:'FIN_BRINK', 'Jean E. Brink Pool', '2001-01-04 01:00Z', '2001-01-04 02:00Z',
   '2000-12-30 00:00Z', '2001-01-03 20:00Z', 1500);
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, checked_in_at) values
  (:'FIN_SIGNUP', :'FIN_MLK', :'FIN_PLAYER', 'field', 'confirmed', 'stripe', 10000, '2001-01-03 01:00Z'),
  (gen_random_uuid(), :'FIN_MLK', :'FIN_COMP', 'field', 'confirmed', 'comp', 0, '2001-01-03 01:15Z'),
  (gen_random_uuid(), :'FIN_BRINK', :'FIN_PLAYER', 'field', 'confirmed', 'manual', 1000, null);
insert into public.payments (user_id, signup_id, kind, created_at, stripe_id, amount_cents, fee_cents, refund_for)
values
  (:'FIN_PLAYER', :'FIN_SIGNUP', 'drop_in', '2001-01-03 01:00Z', 'pi_fin_report', 10000, 300, null),
  (:'FIN_PLAYER', null, 'pack', '2001-01-04 01:00Z', 'pi_fin_nofee', 5000, null, null),
  (:'FIN_PLAYER', :'FIN_SIGNUP', 'refund', '2001-01-04 01:00Z', 're_fin_report', -2000, 0, 'pi_fin_report');
insert into public.plans (id, name, amount_cents, "interval", interval_count, billing, duration_days) values
  (:'FIN_ANNUAL', 'Annual test report', 60000, 'year', 1, 'once', 365),
  (:'FIN_QUARTER', 'Quarterly test report', 16500, 'month', 3, 'subscription', null);
insert into public.memberships (user_id, plan_id, status, source, current_period_end) values
  (:'FIN_PLAYER', :'FIN_ANNUAL', 'active', 'once', '2002-06-01 07:00Z'),
  (:'FIN_COMP', :'FIN_QUARTER', 'active', 'stripe', '2002-03-01 08:00Z');
insert into public.payments (user_id, kind, amount_cents, stripe_id, created_at, covers_from, covers_through) values
  (:'FIN_PLAYER', 'membership', 60000, 'pi_fin_annual', '2001-06-01 19:00Z', '2001-06-01', '2002-05-31'),
  (:'FIN_COMP', 'membership', 16500, 'in_fin_quarter', '2001-12-01 20:00Z', '2001-12-01', '2002-02-28');

select pg_temp.as_user(:'FIN_PLAYER');
select pg_temp.fails('treasurer: a player cannot read aggregate financial data',
  $$select public.admin_treasurer_summary('2001-01-01', '2001-01-04')$$, 'Admins only');
select pg_temp.fails('treasurer: a player cannot write payout totals',
  $$select public.record_treasurer_payout_days('2001-01-01','2001-01-04',false,'{}')$$, 'permission denied');
select pg_temp.as_user(:'FIN_ADMIN', 'aal1');
select pg_temp.fails('treasurer: admin needs AAL2 for deferred revenue',
  $$select public.admin_deferred_revenue('2001-12-31')$$, 'Admins only');
select pg_temp.fails('treasurer: admin needs AAL2 for permit ROI',
  $$select public.admin_pool_permit_roi('2001-01-01','2001-01-04')$$, 'Admins only');
select pg_temp.as_user(:'FIN_ADMIN');
select public.admin_treasurer_summary('2001-01-01', '2001-01-04') as fin_report \gset
select pg_temp.chk('treasurer: gross, refunds, fee estimate, and net reconcile',
  :'fin_report'::jsonb @> '{"gross_cents":16000,"refunds_cents":2000,"recorded_stripe_fees_cents":300,
                          "estimated_missing_fees_cents":150,"net_app_cents":13550}');
select pg_temp.chk('treasurer: anonymous Complimentary utilization uses the posted pool fee',
  :'fin_report'::jsonb @> '{"complimentary_players":1,"complimentary_visits":1,"complimentary_value_cents":1500}');
select pg_temp.chk('treasurer: unsynced payout days do not appear as zero payouts',
  :'fin_report'::jsonb ->> 'bank_payout_cents' is null);
select public.record_treasurer_payout_days('2001-01-01', '2001-01-04', false, '{"2001-01-03":7550}');
select pg_temp.chk('treasurer: bank payouts are recorded separately from the app ledger',
  public.admin_treasurer_summary('2001-01-01','2001-01-04') @> '{"payouts_live":false,"bank_payout_cents":7550}');
select pg_temp.chk('treasurer: annual deferred revenue prorates through the rest of the paid 365-day term',
  (select memberships = 1 and estimated_memberships = 0 and deferred_cents = 24822
   from public.admin_deferred_revenue('2001-12-31') where plan = 'Annual'));
select pg_temp.chk('treasurer: quarterly deferred revenue uses the actual number of calendar days',
  (select memberships = 1 and deferred_cents = 10817
   from public.admin_deferred_revenue('2001-12-31') where plan = 'Quarterly'));
select pg_temp.chk('treasurer: MLK check-ins and net receipts are counted once',
  (select practices_held = 1 and checkins = 2 and average_attendance = 2 and revenue_cents = 8000
   from public.admin_pool_permit_roi('2001-01-01','2001-01-04') where pool = 'MLK Jr. Pool'));
select pg_temp.chk('treasurer: permit reporting includes zero attendance and direct payments',
  (select practices_held = 1 and checkins = 0 and revenue_cents = 1000
   from public.admin_pool_permit_roi('2001-01-01','2001-01-04') where pool = 'Jean E. Brink Pool'));
rollback;
-- Pool closure is atomic, works for staff with two-step sign-in, and keeps the public alert anonymous.
begin;
\set CRISIS_COACH 3ba70000-0000-0000-0000-000000000001
\set CRISIS_CONF 3ba70000-0000-0000-0000-000000000002
\set CRISIS_WAIT 3ba70000-0000-0000-0000-000000000003
\set CRISIS_PRACTICE 3ba70000-0000-0000-0000-000000000009
select pg_temp.acct(:'CRISIS_COACH', 'Crisis', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CRISIS_CONF', 'Crisis', 'Booked', date '1990-01-01');
select pg_temp.acct(:'CRISIS_WAIT', 'Crisis', 'Waiting', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'CRISIS_COACH';
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by)
  values (:'CRISIS_PRACTICE', 'MLK Jr. Pool', now() + interval '30 minutes', now() + interval '2 hours',
          now() - interval '1 day', now() + interval '10 minutes');
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'CRISIS_PRACTICE', :'CRISIS_CONF', 'field', 'confirmed', 'membership'),
  (:'CRISIS_PRACTICE', :'CRISIS_WAIT', 'field', 'waitlist', null);
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  (:'CRISIS_CONF', 'https://push.example.test/closure-confirmed', 'key', 'auth'),
  (:'CRISIS_WAIT', 'https://push.example.test/closure-waitlist', 'key', 'auth');
select pg_temp.as_user(:'CRISIS_CONF');
select pg_temp.fails('pool closure: a player cannot cancel', format(
  'select public.coach_crisis_cancel_practice(%L)', :'CRISIS_PRACTICE'), 'Staff only');
select pg_temp.as_user(:'CRISIS_COACH', 'aal1');
select pg_temp.fails('pool closure: a coach needs two-step verification', format(
  'select public.coach_crisis_cancel_practice(%L)', :'CRISIS_PRACTICE'), 'two-step');
select pg_temp.as_user(:'CRISIS_COACH');
select public.coach_crisis_cancel_practice(:'CRISIS_PRACTICE', 'Meet at Hi Tops at 7 PM.');
select pg_temp.chk('pool closure: both confirmed and waitlisted players are cancelled',
  (select count(*) = 2 and bool_and(status = 'cancelled') from public.signups where practice_id = :'CRISIS_PRACTICE'));
select pg_temp.chk('pool closure: emails mention the pivot and are queued for both players',
  (select count(*) = 2 and bool_and(body like '%Hi Tops%') from public.email_outbox
    where practice_id = :'CRISIS_PRACTICE' and kind = 'pool_closure'));
select pg_temp.chk('pool closure: devices get one urgent push each without a duplicate routine push',
  (select count(*) = 2 and bool_and(kind = 'pool_closure') from public.push_outbox
    where user_id in (:'CRISIS_CONF', :'CRISIS_WAIT')));
select pg_temp.chk('pool closure: default pin lasts two hours beyond practice',
  (select a.pin_until = p.ends_at + interval '2 hours' from public.club_alerts a
    join public.practices p on a.practice_id = p.id where a.practice_id = :'CRISIS_PRACTICE'));
select pg_temp.chk('pool closure: retry does not send another blast',
  public.coach_crisis_cancel_practice(:'CRISIS_PRACTICE') ->> 'already' = 'true');
select id as crisis_alert from public.club_alerts where practice_id = :'CRISIS_PRACTICE' \gset
set local role anon;
select pg_temp.chk('pool closure: signed-out visitors can read the active alert',
  (select pivot_note = 'Meet at Hi Tops at 7 PM.' from public.club_alerts where id = :'crisis_alert'));
reset role;
select pg_temp.as_user(:'CRISIS_CONF');
select pg_temp.fails('pool closure: a player cannot dismiss the alert',
  format('select public.coach_dismiss_club_alert(%L)', :'crisis_alert'), 'Staff only');
select pg_temp.as_user(:'CRISIS_COACH');
select public.coach_dismiss_club_alert(:'crisis_alert');
set local role authenticated;
select pg_temp.chk('pool closure: dismissal hides the public alert immediately',
  not exists (select 1 from public.club_alerts where id = :'crisis_alert'));
reset role; rollback;
