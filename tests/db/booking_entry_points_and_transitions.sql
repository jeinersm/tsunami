-- Wave 2 PR 08: legacy wrappers, immutable signup practice, and late payments behind the waitlist.
begin;
select pg_temp.chk('booking: no historical before wrappers are left in public', not exists (
  select 1 from pg_proc where pronamespace = 'public'::regnamespace and strpos(proname, '_before_') > 0));
select pg_temp.chk('booking: the practice guard is not a callable RPC', not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) as role_name
  where has_function_privilege(role_name, 'public.prevent_signup_practice_change()', 'EXECUTE')));

\set W2_LATE 92a80000-0000-0000-0000-0000000000a1
\set W2_FIRST 92a80000-0000-0000-0000-0000000000a2
\set W2_SECOND 92a80000-0000-0000-0000-0000000000a3
select pg_temp.acct(:'W2_LATE', 'Late', 'Player', date '1990-01-01');
select pg_temp.acct(:'W2_FIRST', 'First', 'Waiting', date '1990-01-01');
select pg_temp.acct(:'W2_SECOND', 'Second', 'Waiting', date '1990-01-01');
insert into public.practices (title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents)
values ('Waitlist priority', now() + interval '5 days', now() + interval '5 days 1 hour', now(), 1, 1, 1500)
returning id as w2_priority \gset
insert into public.practices (title, starts_at, ends_at, opens_at, field_cap, goalie_cap, fee_cents)
values ('Other practice', now() + interval '6 days', now() + interval '6 days 1 hour', now(), 1, 1, 1500)
returning id as w2_other \gset

insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
values (:'w2_priority', :'W2_LATE', 'field', 'pending', 1500, now() - interval '1 minute')
returning id as w2_late \gset
insert into public.signups (practice_id, user_id, role, status, created_at) values
  (:'w2_priority', :'W2_FIRST', 'field', 'waitlist', now() - interval '2 hours'),
  (:'w2_priority', :'W2_SECOND', 'field', 'waitlist', now() - interval '1 hour');

select pg_temp.fails('booking: a signup cannot move to another practice even as the database owner',
  format('update public.signups set practice_id = %L where id = %L', :'w2_other', :'w2_late'),
  'signups.practice_id cannot be changed.', current_user);
update public.signups set practice_id = practice_id where id = :'w2_late';

select public.confirm_paid(:'w2_late', 'pi_w2_waitlist', 'cs_w2_waitlist', 1500, null) as result \gset
select pg_temp.chk('booking: the first waiting player gets the lapsed spot before the late payment',
  :'result'::jsonb @> '{"ok":false,"reason":"full"}'
  and (select status = 'cancelled' and cancel_reason = 'expired' and hold_expires_at is null
       from public.signups where id = :'w2_late')
  and (select status = 'pending' and hold_expires_at > now()
       from public.signups where practice_id = :'w2_priority' and user_id = :'W2_FIRST')
  and (select status = 'waitlist' from public.signups where practice_id = :'w2_priority' and user_id = :'W2_SECOND')
  and exists (select 1 from public.payments where stripe_id = 'pi_w2_waitlist'
              and signup_id = :'w2_late' and amount_cents = 1500));
select pg_temp.chk('booking: replaying a refused late payment changes nothing',
  public.confirm_paid(:'w2_late', 'pi_w2_waitlist', 'cs_w2_waitlist', 1500, null)
    @> '{"ok":false,"already":true,"reason":"refused"}');
select id as w2_promoted from public.signups where practice_id = :'w2_priority' and user_id = :'W2_FIRST' \gset
select public.confirm_paid(:'w2_promoted', 'pi_w2_current', 'cs_w2_current', 1500, null) as result \gset
select pg_temp.chk('booking: the waitlist does not preempt a live promoted hold',
  :'result'::jsonb @> '{"ok":true}'
  and (select status = 'confirmed' from public.signups where id = :'w2_promoted')
  and (select status = 'waitlist' from public.signups where practice_id = :'w2_priority' and user_id = :'W2_SECOND'));

insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
values (:'w2_other', :'W2_LATE', 'field', 'pending', 1500, now() - interval '1 minute')
returning id as w2_uncontested \gset
insert into public.signups (practice_id, user_id, role, status)
values (:'w2_other', :'W2_FIRST', 'goalie', 'waitlist');
select public.confirm_paid(:'w2_uncontested', 'pi_w2_uncontested', 'cs_w2_uncontested', 1500, null) as result \gset
select pg_temp.chk('booking: a late payment can reclaim a free spot when its role has no waitlist',
  :'result'::jsonb @> '{"ok":true}' and (select status = 'confirmed' and cancel_reason is null
    and stripe_payment_intent = 'pi_w2_uncontested' from public.signups where id = :'w2_uncontested'));
rollback;

-- Wave 2 PR 09: declarative signup_status_transitions guard.
begin;
select pg_temp.chk('transitions: only database owners can change the allowed edges', not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) as role_name
  where has_table_privilege(role_name, 'public.signup_status_transitions', 'INSERT,UPDATE,DELETE,TRUNCATE')
     or has_function_privilege(role_name, 'public.check_signup_status_transition()', 'EXECUTE')));
\set W2_T 92a90000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'W2_T', 'Trans', 'Guard', date '1990-01-01');
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, opens_at) values
  ('92a90000-0000-0000-0000-0000000000b1', 'PR09 Pool',
   now() + interval '2 days', now() + interval '2 days 2 hours', 2, 1, now() - interval '1 hour');
insert into public.signups (practice_id, user_id, role, status, hold_expires_at)
values ('92a90000-0000-0000-0000-0000000000b1', :'W2_T', 'field', 'pending', now() + interval '5 minutes')
returning id as st_id \gset

select pg_temp.fails('transitions: pending cannot jump directly to waitlist',
  format('update public.signups set status = %L where id = %L', 'waitlist', :'st_id'),
  'Illegal signup status transition: pending -> waitlist', current_user);

update public.signups set status = 'cancelled', cancel_reason = 'self' where id = :'st_id';
select pg_temp.fails('transitions: self-cancelled signup cannot return to confirmed',
  format('update public.signups set status = %L where id = %L', 'confirmed', :'st_id'),
  'Only an expired signup may move from cancelled to confirmed', current_user);

update public.signups set cancel_reason = 'expired' where id = :'st_id';
update public.signups set status = 'confirmed' where id = :'st_id';
select pg_temp.chk('transitions: expired signup may return to confirmed',
  (select status = 'confirmed' from public.signups where id = :'st_id'));
