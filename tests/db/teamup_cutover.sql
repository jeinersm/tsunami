-- ---- the renewal handoff for the switch from TeamUp (20261222060000_renewal_handoff.sql) ----
\i supabase/migrations/20261222060000_renewal_handoff.sql
begin;
reset role;
\set RH_CONN e4a00000-0000-0000-0000-000000000001
\set RH_SUB e4a00000-0000-0000-0000-000000000002
\set RH_EARLY e4a00000-0000-0000-0000-000000000003
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:'RH_CONN', 'rh.conn@x.com', '{"full_name":"Rae Connected"}'),
  (:'RH_SUB', 'rh.sub@x.com', '{"full_name":"Sid Subscribed"}'),
  (:'RH_EARLY', 'rh.early@x.com', '{"full_name":"Eli Early"}');
insert into teamup.customers (email, name, linked_user) values
  ('rh.conn@x.com', 'Rae Connected', :'RH_CONN'), ('rh.loose@x.com', 'Lou Loose', null),
  ('rh.annual@x.com', 'Ann Annual', null), ('rh.comp@x.com', 'Cam Comp', null), ('rh.failed@x.com', 'Fay Failed', null),
  ('rh.pack@x.com', 'Pat Pack', null), ('rh.sub@x.com', 'Sid Subscribed', :'RH_SUB'), ('rh.early@x.com', 'Eli Early',
    :'RH_EARLY');
-- Start dates 10 days ago: the next TeamUp billing date is about three weeks away (a month, or three, from the start).
insert into teamup.memberships (email, customer_name, membership, type, status, start_date, expiration_date) values
  ('rh.conn@x.com', 'Rae Connected', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.loose@x.com', 'Lou Loose', 'Tsunami Quarterly', 'recurring', 'active', current_date - 10, null),
  ('rh.annual@x.com', 'Ann Annual', 'Tsunami Annual', 'prepaid', 'active', current_date - 100, current_date + 265),
  ('rh.comp@x.com', 'Cam Comp', 'Complimentary', 'recurring', 'active', current_date - 10, null),
  ('rh.failed@x.com', 'Fay Failed', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.pack@x.com', 'Pat Pack', '10 Pack', 'pack', 'active', current_date - 10, current_date + 100),
  ('rh.sub@x.com', 'Sid Subscribed', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null),
  ('rh.early@x.com', 'Eli Early', 'Tsunami Monthly', 'recurring', 'active', current_date - 10, null);
insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, customer_membership)
  values ('rh.failed@x.com', 'Fay Failed', 'Failed', current_date - 10, 6000, 'Tsunami Monthly');
-- Sid bought Monthly here, starting when his TeamUp cover ends; Eli's subscription here is paid only to next week.
insert into public.memberships (user_id, plan_id, status, current_period_end, source, stripe_subscription_id) values
  (:'RH_SUB', :'MONTHLY', 'trialing', ((current_date + 60)::timestamp at time zone 'America/Los_Angeles'), 'stripe',
    'sub_rh_sid'),
  (:'RH_EARLY', :'MONTHLY', 'active', ((current_date + 7)::timestamp at time zone 'America/Los_Angeles'), 'stripe',
    'sub_rh_eli');
select pg_temp.as_user(:'SC_ADMIN');
create temp table rh on commit drop as select * from public.coach_renewal_handoff() where email like 'rh.%@x.com';
select pg_temp.chk('renewal handoff: one row per TeamUp person with a membership; a class pack is not a renewal',
  (select count(*) = 7 from rh) and not exists (select 1 from rh where email = 'rh.pack@x.com'));
select pg_temp.chk('...a connected Monthly: TeamUp''s next charge is the day after the cover, and Tsunami bills when'
    ' they renew here',
  (select teamup_next_charge = covered_until + 1 and covered_until > current_date and connected
          and billing_owner = 'Tsunami, when they renew here' and action like 'Stop the TeamUp renewal before %'
          and not needs_attention from rh where email = 'rh.conn@x.com'));
select pg_temp.chk('...not connected yet: they need an account and a membership here, so it needs attention',
  (select not connected and billing_owner = 'Tsunami, once they sign up' and action like '%No account here yet%'
    and needs_attention
   from rh where email = 'rh.loose@x.com'));
select pg_temp.chk('...an Annual is paid up front: no TeamUp charge to stop, covered through its expiration date',
  (select teamup_next_charge is null and covered_until = current_date + 265
    and action like 'Check TeamUp will not renew it.%'
   from rh where email = 'rh.annual@x.com'));
select pg_temp.chk('...Complimentary has no billing owner and no charge',
  (select billing_owner = 'None (Complimentary)' and teamup_next_charge is null
    and not needs_attention from rh where email = 'rh.comp@x.com'));
select pg_temp.chk('...a membership whose last TeamUp payment failed carries nothing over and needs attention',
  (select billing_owner = 'Nobody yet' and action like '%its last payment failed%' and needs_attention
    and covered_until is null
   from rh where email = 'rh.failed@x.com'));
select pg_temp.chk('...a subscription here starting after the TeamUp cover: Stripe bills next, nothing to fix',
  (select billing_owner = 'Tsunami (Stripe)' and tsunami_renews and tsunami_plan is not null and not needs_attention
   from rh where email = 'rh.sub@x.com'));
select pg_temp.chk('...a subscription here paid only to before the TeamUp cover ends is flagged as a possible double'
    ' charge',
  (select needs_attention and action like '%double charge%' from rh where email = 'rh.early@x.com'));
select pg_temp.as_user(:'A1');
select pg_temp.fails('renewal handoff: players cannot read it', 'select * from public.coach_renewal_handoff()',
  'Coaches only');
select pg_temp.as_user(null);
rollback;

-- ---- one switch to pause bookings and payments, for the switch from TeamUp (20261222070000_bookings_pause.sql) ----
\i supabase/migrations/20261222070000_bookings_pause.sql
begin;
reset role;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paused practice',now()+interval '70 days',now()+interval '70 days 1 hour',
        now()-interval '1 day',now()+interval '69 days',now()+interval '69 days',1,1,1500)
returning id as bp_practice \gset
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paused practice with a waitlist',now()+interval '71 days',now()+interval '71 days 1 hour',
        now()-interval '1 day',now()+interval '70 days',now()+interval '70 days',1,1,1500)
returning id as bp_full \gset
-- Lou holds bp_practice's field spot and is paying; Lena is confirmed in bp_full's field spot and Lou waits behind her.
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'bp_practice',:'LB_Q','field','pending',1500,now()+interval '20 minutes',now()-interval '5 minutes')
returning id as bp_hold \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents)
values (:'bp_full',:'LB_P','field','confirmed','stripe',1500) returning id as bp_lena \gset
insert into public.signups(practice_id,user_id,role,status,created_at)
values (:'bp_full',:'LB_Q','field','waitlist',now()-interval '1 hour') returning id as bp_waiting \gset

select pg_temp.chk('pause: open by default', public.bookings_paused_message() is null);
select pg_temp.as_user(:'LB_P');
select pg_temp.fails('pause: players cannot pause bookings', 'select public.coach_set_bookings_paused(true, null)',
  'Admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('...nor can coaches who are not admins', 'select public.coach_set_bookings_paused(true, null)',
  'Admins only');
set role authenticated;
update public.settings set bookings_paused_at = now() where id = 1;
reset role;
select pg_temp.chk('...and changing the settings row does not pause around the switch',
  public.bookings_paused_message() is null);
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('...not even by an admin', 'update public.settings set bookings_paused_at = now() where id = 1',
  'pause switch');
select public.coach_set_bookings_paused(true, 'We are moving from TeamUp. Back by 9 PM.');
select pg_temp.chk('pause: an admin pauses, with a note players see, and it is logged',
  (select bookings_paused_at is not null and bookings_paused_note = 'We are moving from TeamUp. Back by 9 PM.'
     and bookings_paused_by = :'SC_ADMIN'::uuid from public.settings)
  and public.bookings_paused_message() like
    'Bookings and payments are paused. We are moving from TeamUp. Back by 9 PM.%'
  and exists (select 1 from public.activity_log where action = 'bookings_paused' and actor = :'SC_ADMIN'::uuid));

select pg_temp.as_user(:'LB_P');
select pg_temp.fails('pause: a player cannot book', format('select public.claim_spot(%L, %L)', :'bp_practice',
  'goalie'), 'Bookings and payments are paused');
select pg_temp.fails('...or join a waitlist', format('select public.claim_spot(%L, %L)', :'bp_practice', 'field'),
  'Back by 9 PM');
select pg_temp.fails('...or switch role', format('select public.switch_role(%L)', :'bp_lena'),
  'Bookings and payments are paused');
select pg_temp.as_user(:'LB_Q');
select pg_temp.fails('...or claim a spot held for them', format('select public.claim_held_spot(%L)', :'bp_hold'),
  'Bookings and payments are paused');
select pg_temp.as_user(null);
select pg_temp.fails('...and no practice Checkout opens',
  format('select public.reserve_booking_checkout(%L, %L, %L)', 'practice', :'bp_hold', '{}'),
    'Bookings and payments are paused', 'service_role');
select pg_temp.fails('...nor a pack purchase', format('select public.start_pack_purchase(%L)', :'LB_P'),
  'Bookings and payments are paused', 'service_role');
select pg_temp.fails('...nor a membership Checkout',
  format('select public.reserve_recurring_checkout(%L, %L, %L, %L)', :'LB_P', '11111111-1111-1111-1111-111111111111',
    '{}', '{}'),
  'Bookings and payments are paused', 'service_role');

-- Lena drops out while paused: nobody is offered the spot they could not claim or pay for.
update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self' where id = :'bp_lena';
select public.promote_waitlist(:'bp_full');
select pg_temp.chk('pause: an opened spot is not offered to the waitlist while paused',
  (select status = 'waitlist' and promoted_at is null from public.signups where id = :'bp_waiting'));
-- Lou's hold runs out while paused: it is not released, because he could not pay.
reset role;
select set_config('tsunami.pause_switch', 'on', true);
update public.settings set bookings_paused_at = now() - interval '30 minutes';
select set_config('tsunami.pause_switch', '', true);
update public.signups set hold_expires_at = now() - interval '10 minutes' where id = :'bp_hold';
select public.expire_holds();
select pg_temp.chk('...and a hold that runs out while paused is not released',
  (select status = 'pending' from public.signups where id = :'bp_hold'));
-- Payments already made are still recorded, and coaches can still add people.
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Paid before the pause, starting soon',now()+interval '10 minutes',now()+interval '70 minutes',
        now()-interval '1 day',now()-interval '1 hour',now()-interval '1 hour',5,1,1500)
returning id as bp_paid_practice \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at)
values (:'bp_paid_practice',:'LB_P','field','pending',1500,now()+interval '20 minutes') returning id as bp_paying \gset
select public.confirm_paid(:'bp_paying','pi_bp_paid','cs_bp_paid',1500,null) as bp_r \gset
select pg_temp.chk('pause: a payment Stripe already took is recorded',
  (:'bp_r'::jsonb ->> 'ok')::boolean and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'bp_paying'));
select pg_temp.as_user(:'SC_ADMIN');
select public.coach_add_player(:'bp_paid_practice', :'E', 'field');
select pg_temp.chk('...and a coach can still add someone',
  exists (select 1 from public.signups where practice_id = :'bp_paid_practice' and user_id = :'E'
    and status in ('confirmed', 'pending')));

-- Lena's hold on another practice also ran out while paused, and someone took that spot meanwhile.
reset role;
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('Spot filled while paused',now()+interval '73 days',now()+interval '73 days 1 hour',
        now()-interval '1 day',now()+interval '72 days',now()+interval '72 days',1,1,1500)
returning id as bp_taken \gset
insert into public.signups(practice_id,user_id,role,status,amount_cents,hold_expires_at,created_at)
values (:'bp_taken',:'LB_P','field','pending',1500,now()-interval '5 minutes',now()-interval '40 minutes') returning id
  as bp_lost \gset
insert into public.signups(practice_id,user_id,role,status,paid_via,amount_cents) values
  (:'bp_taken',:'E','field','confirmed','manual',0);
select pg_temp.as_user(:'SC_ADMIN');
select (select hold_expires_at from public.signups where id = :'bp_hold') as bp_hold_before \gset
select public.coach_set_bookings_paused(false, null);
select pg_temp.chk('pause: resuming clears the pause and logs it',
  public.bookings_paused_message() is null
  and (select bookings_paused_at is null and bookings_paused_note is null from public.settings)
  and exists (select 1 from public.activity_log where action = 'bookings_resumed' and actor = :'SC_ADMIN'::uuid));
select pg_temp.chk('...gives a hold back the time it lost while paused',
  (select status = 'pending' and hold_expires_at > now() + interval '15 minutes'
          and hold_expires_at between :'bp_hold_before'::timestamptz + interval '29 minutes'
            and :'bp_hold_before'::timestamptz + interval '31 minutes'
   from public.signups where id = :'bp_hold'));
select pg_temp.chk('...but not to a hold whose spot was filled meanwhile, so the practice is never over capacity',
  (select hold_expires_at <= now() from public.signups where id = :'bp_lost')
  and public.spots_taken(:'bp_taken', 'field') = 1);
select pg_temp.chk('...and offers the spot that opened to the waitlist',
  (select status = 'pending' and promoted_at is not null
    and hold_expires_at > now() from public.signups where id = :'bp_waiting'));
select pg_temp.as_user(:'LB_P');
select status as bp_after from public.claim_spot(:'bp_practice', 'goalie') \gset
select pg_temp.chk('...and players can book again', :'bp_after' = 'pending');
select pg_temp.as_user(:'SC_ADMIN');
select pg_temp.fails('pause: resuming when not paused says so', 'select public.coach_set_bookings_paused(false, null)',
  'not paused');
select pg_temp.as_user(null);
rollback;
