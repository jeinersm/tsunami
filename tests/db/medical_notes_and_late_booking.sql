-- ---- 027: allergies, a staff-only note, and the roster's emails ---------------
select pg_temp.as_user(:'L_PP');
select public.confirm_my_profile('{"allergies": "  Peanuts  "}'::jsonb);
select pg_temp.chk('027: a player saves allergies apart from medical notes',
  (select allergies = 'Peanuts' from public.profiles where id = :'L_PP'));
select pg_temp.fails('...cannot read staff notes', 'select * from public.staff_notes', 'permission denied');
select pg_temp.fails('...cannot write a staff note', format('select public.coach_set_staff_note(%L, %L)', :'L_PP',
  'x'), 'Admins only');
select pg_temp.fails('...cannot read one either', format('select public.coach_member_note(%L)', :'L_PP'),
  'Coaches and admins only');
select pg_temp.as_user(:'L_CO');
select pg_temp.fails('027: a coach cannot write a staff note', format('select public.coach_set_staff_note(%L, %L)',
  :'L_PP', 'x'), 'Admins only');
reset role;
insert into teamup.customers (email, name, notes, linked_user) values ('notes.only@x.com', 'Notes Only',
  'Bad shoulder', :'L_PP');
select pg_temp.as_user(:'D');
select public.coach_set_staff_note(:'L_PP', '  Prefers goalie on Saturdays  ');
select pg_temp.as_user(:'L_CO');
select pg_temp.chk('027: coaches see the staff note with TeamUp''s notes, the email and allergies on the roster',
  (select staff_note = 'Prefers goalie on Saturdays' || E'\n' || 'From TeamUp: Bad shoulder'
          and email = (select email from public.profiles where id = :'L_PP') and allergies = 'Peanuts'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.chk('...and in the member view',
  public.coach_member_note(:'L_PP') = jsonb_build_object('note', 'Prefers goalie on Saturdays', 'teamup_note',
    'Bad shoulder', 'allergies', 'Peanuts'));
select pg_temp.as_user(:'D');
select public.coach_set_staff_note(:'L_PP', '   ');
select pg_temp.chk('027: an empty note removes it, and both changes are logged',
  not exists (select 1 from public.staff_notes where user_id = :'L_PP')
  and (select count(*) = 2 from public.activity_log where action = 'staff_note' and subject_user = :'L_PP'));
select pg_temp.chk('...the roster still shows TeamUp''s notes', (select staff_note = 'From TeamUp: Bad shoulder'
   from public.staff_roster(array[:'K_NOW'::uuid]) where user_id = :'L_PP'));
select pg_temp.as_user(null);

-- ---- 028: players book a session they went to, until 3 days after it started ------
\set LB_NOW 20280000-0000-0000-0000-0000000000b1
\set LB_OLD 20280000-0000-0000-0000-0000000000b2
\set LB_FULL 20280000-0000-0000-0000-0000000000b3
\set LB_DONE 20280000-0000-0000-0000-0000000000b4
\set LB_INV 20280000-0000-0000-0000-0000000000b5
\set LB_P 20280000-0000-0000-0000-0000000000a1
\set LB_Q 20280000-0000-0000-0000-0000000000a2
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'LB_P', 'late.booker@x.com', '{"full_name":"Lena Late"}'), (:'LB_Q', 'late.two@x.com', '{"full_name":"Lou Late"}');
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by, fee_cents, field_cap) values
  (:'LB_NOW', 'Started an hour ago', now() - interval '1 hour', now() + interval '45 minutes',
    now() - interval '7 days', now() - interval '4 hours', 1500, 28),
  (:'LB_OLD', 'Started 4 days ago', now() - interval '4 days', now() - interval '4 days' + interval '2 hours',
    now() - interval '11 days', now() - interval '4 days 4 hours', 1500, 28),
  (:'LB_FULL', 'Started an hour ago, full', now() - interval '1 hour', now() + interval '45 minutes',
    now() - interval '7 days', now() - interval '4 hours', 1500, 1),
  (:'LB_DONE', 'Ended 2 days ago', now() - interval '2 days 2 hours', now() - interval '2 days',
    now() - interval '9 days', now() - interval '2 days 5 hours', 1500, 28);
insert into public.practices (id, kind, title, name, starts_at, ends_at, fee_cents, field_cap, goalie_cap, eligibility)
  values (:'LB_INV', 'event', 'Invite-only clinic', 'MLK Pool', now() + interval '20 days',
    now() + interval '20 days 2 hours', 0, 8, 0, 'invite');
insert into public.signups (practice_id, user_id, role, status, paid_via) values (:'LB_FULL', :'LB_Q', 'field',
  'confirmed', 'stripe');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'LB_P', :'LB_Q',
    :'D']::uuid[]) u on conflict do nothing;
select pg_temp.as_user(:'LB_P');
select id as lb_sid, status as lb_status, amount_cents as lb_amount from public.claim_spot(:'LB_NOW', 'field') \gset
select pg_temp.chk('028: a player books a session that started an hour ago, priced as usual',
  :'lb_status' = 'pending' and :'lb_amount'::int = 1500);
select status as lb_status2 from public.claim_spot(:'LB_DONE', 'field') \gset
select pg_temp.chk('...and one that ended 2 days ago', :'lb_status2' = 'pending');
select id as lb_sid2 from public.signups where practice_id = :'LB_DONE' and user_id = :'LB_P' \gset
reset role;
select public.confirm_paid(:'lb_sid2', 'pi_late_028', 'cs_late_028', 1500, null) ->> 'ok' as lb_paid \gset
select pg_temp.chk('...and paying for it afterwards confirms the spot (the session having ended does not refuse it)',
  :'lb_paid' = 'true' and (select status = 'confirmed'
    and paid_via = 'stripe' from public.signups where id = :'lb_sid2'));
select pg_temp.as_user(:'LB_P');
select pg_temp.fails('...but not one that started more than 3 days ago',
  format('select public.claim_spot(%L, ''field'')', :'LB_OLD'), 'Booking for this closed 3 days after it started');
select pg_temp.fails('...and once it has started, a full list does not take a waitlist',
  format('select public.claim_spot(%L, ''field'')', :'LB_FULL'), 'This one has started and is full');
reset role;
update public.settings set late_booking_hours = 0;
select pg_temp.as_user(:'LB_Q');
select pg_temp.fails('028: with no late booking, a session that ended cannot be booked',
  format('select public.claim_spot(%L, ''field'')', :'LB_DONE'), 'This has already ended');
select status as lb_status3 from public.claim_spot(:'LB_NOW', 'field') \gset
select pg_temp.chk('...one still going can, as before', :'lb_status3' = 'pending');
reset role;
update public.settings set late_booking_hours = 72;
select pg_temp.as_user(:'D');
select status as lb_inv from public.claim_spot(:'LB_INV', 'field') \gset
select pg_temp.chk('028: an admin can still sign up for an invite-only session (024 had left admins out)',
  :'lb_inv' = 'confirmed');
select pg_temp.as_user(null);
