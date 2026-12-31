-- ---- A first spot with less information, finished before the water (20270106230000) ----
\i supabase/migrations/20270106230000_first_spot.sql
begin;
create function pg_temp.fs(n int) returns uuid language sql immutable as $$
  select ('d4000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.fsp(n int) returns uuid language sql immutable as $$
  select ('d4000000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.fs_basics() returns jsonb language sql immutable as $$
  select '{"first_name": "Nia", "last_name": "New", "phone": "415 555 0101", "emergency_name": "Sam",
    "emergency_phone": "415 555 0102"}'::jsonb $$;
create function pg_temp.fs_full() returns jsonb language sql stable as $$
  select pg_temp.fs_basics() || jsonb_build_object('birthday', '1990-01-01', 'gender', 'Woman', 'pronouns', 'she/her',
    'address_line1', '1 Main St', 'city', 'San Francisco', 'region', 'CA', 'postcode', '94110', 'country', 'USA',
    'emergency_relationship', 'Friend', 'usaw_number', '1234567', 'usaw_expires', current_date + 14) $$;
create function pg_temp.fs_needs() returns text[] language sql security definer as $$
  select public.water_needs(pg_temp.fs(1), current_date) $$;
grant execute on function pg_temp.fs_needs(),
  pg_temp.fs(int), pg_temp.fsp(int), pg_temp.fs_basics(), pg_temp.fs_full() to public;
update public.settings set new_account_booking = 'any' where id = 1;
insert into auth.users (id, email, email_confirmed_at) select pg_temp.fs(n), 'fs' || n || '@x.test', now()
  from generate_series(1, 3) n;
-- These tests fill in every new account's details, so take them out again.
update public.profiles set first_name = '', last_name = '', phone = null, birthday = null, gender = null,
  pronouns = null, address_line1 = null, city = null, region = null, postcode = null, emergency_name = null,
  emergency_phone = null, emergency_relationship = null, usaw_number = null, usaw_expires = null,
  profile_confirmed_at = null where id in (select pg_temp.fs(n) from generate_series(1, 3) n);
select pg_temp.acct(pg_temp.fs(4), 'Cody', 'Coach', date '1990-01-01');
update public.profiles set role = 'coach' where id = pg_temp.fs(4);
insert into public.agreements (kind, version, title, body, counts_from)
  select k, v, 'First ' || k, 'Text', v from unnest(array['code_of_conduct', 'usa_water_polo']) k cross join lateral
    (select coalesce((select max(version) from public.agreements where kind = k), 0) + 1 as v) next;
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap, fee_cents, kind) values
  (pg_temp.fsp(1), 'Spot Pool', now() + interval '20 hours', now() + interval '22 hours', 20, 2, 0, 'practice'),
  (pg_temp.fsp(2), 'Spot Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 20, 2, 0, 'practice'),
  (pg_temp.fsp(3), 'Spot Pool', now() - interval '10 minutes', now() + interval '2 hours', 20, 2, 0, 'practice'),
  (pg_temp.fsp(4), 'Old Pool', now() - interval '9 days', now() - interval '9 days' + interval '2 hours', 20, 2, 0,
    'practice');
insert into public.checkin_codes (practice_id, code) values (pg_temp.fsp(1), '1234')
  on conflict (practice_id) do update set code = '1234';

set role authenticated;
select pg_temp.as_user(pg_temp.fs(1)::text);
select pg_temp.chk('first spot: a new player is told what it takes to hold one',
  public.my_price(pg_temp.fsp(1)) ->> 'problem'
    = 'Add your name, phone number and an emergency contact to hold your first spot.');
select pg_temp.chk('first spot: not for a practice that has started',
  public.my_price(pg_temp.fsp(3)) ->> 'problem' like '%on your Account page first%');
select pg_temp.fails('first spot: an emergency contact is needed', format('select public.save_first_spot(%L)',
  pg_temp.fs_basics() - 'emergency_phone'), 'Please fill in: emergency contact phone number');
select pg_temp.fails('first spot: only those details', format('select public.save_first_spot(%L)',
  pg_temp.fs_basics() || '{"role": "admin"}'), 'Unknown profile field');
select public.save_first_spot(pg_temp.fs_basics());
select pg_temp.chk('first spot: with them it can be held', (select s.status = 'confirmed'
  from public.claim_spot(pg_temp.fsp(1), 'field') s));
select pg_temp.chk('first spot: a second practice needs everything',
  public.my_price(pg_temp.fsp(2)) ->> 'problem' = 'Accept the code of conduct on your Account page first.');
select pg_temp.chk('first spot: what is left before the water is known',
  pg_temp.fs_needs() = array['code_of_conduct', 'usa_water_polo', 'membership', 'details']);
reset role;
select public.queue_first_practice_messages();
select pg_temp.chk('first spot: the message the day before says what is left', exists (select 1
  from public.email_outbox where user_id = pg_temp.fs(1) and kind = 'first_practice'
    and body like '%Before you get in the water, please finish: the code of conduct, the USA Water Polo agreement, '
      || 'a USA Water Polo membership or free trial and your details.%/#account%'));

update public.practices set starts_at = now() - interval '5 minutes', ends_at = now() + interval '2 hours'
  where id = pg_temp.fsp(1);
select id as fs_signup from public.signups where user_id = pg_temp.fs(1) \gset
set role authenticated;
select pg_temp.fails('first spot: no check-in with the code until it is done',
  format('select public.self_check_in(%L, ''1234'')', pg_temp.fsp(1)), 'Before you get in the water, finish');
select pg_temp.as_user(pg_temp.fs(4)::text);
select pg_temp.fails('first spot: a coach can''t check them in either',
  format('select public.staff_check_in(%L, true)', :'fs_signup'),
  'Nia New can''t get in the water yet. Still needed: the code of conduct, the USA Water Polo agreement');
select pg_temp.chk('first spot: the check-in list says what is missing', (select r.still_needs
  = array['code_of_conduct', 'usa_water_polo', 'membership', 'details']
  from public.staff_roster(array[pg_temp.fsp(1)]) r where r.user_id = pg_temp.fs(1)));
select pg_temp.fails('first spot: a new player can''t walk in without it either',
  format('select public.coach_add_player(%L, %L, ''field'')', pg_temp.fsp(3), pg_temp.fs(2)),
  'can''t get in the water yet');

select pg_temp.as_user(pg_temp.fs(1)::text);
select public.accept_agreement(a.id) from public.current_agreements a
  where a.kind in ('code_of_conduct', 'usa_water_polo');
select public.confirm_my_profile(pg_temp.fs_full() || jsonb_build_object('usaw_expires', current_date - 2));
select pg_temp.chk('first spot: an expired membership doesn''t count',
  pg_temp.fs_needs() = array['membership']);
select public.confirm_my_profile(pg_temp.fs_full());
select pg_temp.chk('first spot: a trial that covers the day does', pg_temp.fs_needs() = '{}');
select pg_temp.chk('first spot: then the code checks them in',
  public.self_check_in(pg_temp.fsp(1), '1234') is not null);

-- Someone who has been before is checked in as always, even if a detail is missing or the membership has expired.
reset role;
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (pg_temp.fsp(4), pg_temp.fs(3), 'field', 'confirmed', 'free'),
  (pg_temp.fsp(3), pg_temp.fs(3), 'field', 'confirmed', 'free');
select id as fs_old from public.signups where user_id = pg_temp.fs(3) and practice_id = pg_temp.fsp(3) \gset
set role authenticated;
select pg_temp.as_user(pg_temp.fs(4)::text);
select pg_temp.chk('first spot: nothing changes for someone who has been before',
  public.staff_check_in(:'fs_old', true) is not null);
select pg_temp.as_user(pg_temp.fs(3)::text);
select pg_temp.fails('first spot: they use their Account page', format('select public.save_first_spot(%L)',
  pg_temp.fs_basics()), 'Account page');
rollback;
select pg_temp.fails('first spot: signed out, there is nothing to save',
  'select public.save_first_spot(''{}'')', 'permission denied', 'anon');
