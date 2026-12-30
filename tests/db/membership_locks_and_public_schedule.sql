-- ---------------------------------------------------------------------------
-- 028: one membership change per member at a time (the two-at-once races themselves are in tests/rush/rush_test.py)
-- ---------------------------------------------------------------------------
\set LK1 ed400000-0000-0000-0000-000000000001
insert into auth.users (id, email, raw_user_meta_data) values (:'LK1', 'lk1@example.com', '{"full_name":"Lena Lock"}');
-- Does this transaction hold the advisory lock made from this text?
create function pg_temp.holds_lock(p_key text) returns boolean language sql as $$
  select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted
    and objsubid = 1
                   and (classid::bigint << 32 | objid::bigint) = hashtextextended(p_key, 0)) $$;
begin;
select public.apply_subscription(:'LK1', null, null, 'sub_lock_lk1', 'active', now() + interval '30 days', false);
select pg_temp.chk('028: saving a subscription takes the member''s lock until the save is committed',
  pg_temp.holds_lock('tsunami.member:' || :'LK1'));
select pg_temp.chk('...and the one a recurring Checkout is reserved under',
  pg_temp.holds_lock('recurring_checkout:' || :'LK1'));
commit;
select pg_temp.chk('028: the member''s lock comes first, so two changes can never wait on each other',
  strpos(f.def, 'perform public.lock_member(uid)') between 1 and strpos(f.def,
    'perform public.lock_recurring_checkout(uid)'))
  from pg_get_functiondef('public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean)'::regprocedure)
    f(def);
select pg_temp.chk('...and still saves it', (select status = 'active' and stripe_subscription_id = 'sub_lock_lk1'
  from public.memberships where user_id = :'LK1'));
select pg_temp.chk('...and a repeat of the same event changes nothing and doesn''t fail',
  (public.apply_subscription(:'LK1', null, null, 'sub_lock_lk1', 'active', now() + interval '30 days',
    false) ->> 'ok')::boolean
  and (select count(*) = 1 from public.memberships where user_id = :'LK1'));
select pg_temp.chk('028: a one-time payment for someone we can''t find still says so',
  (public.record_membership_once(null, 'cus_nobody', :'AN', 'cs_x', 'pi_lock_none', 46000,
    null) ->> 'reason') = 'unknown_user');
select pg_temp.chk('028: players can''t take a member''s lock',
  not has_function_privilege('authenticated', 'public.lock_member(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.lock_member(uuid)', 'execute'));

-- ---------------------------------------------------------------------------
-- 029: what's coming up, for people who aren't signed in: counts only, never names
-- ---------------------------------------------------------------------------
\set PS1 ed500000-0000-0000-0000-000000000001
\set PS2 ed500000-0000-0000-0000-000000000002
\set PS3 ed500000-0000-0000-0000-000000000003
\set PS4 ed500000-0000-0000-0000-000000000004
\set PU1 ed500000-0000-0000-0000-0000000000a1
\set PU2 ed500000-0000-0000-0000-0000000000a2
\set PU3 ed500000-0000-0000-0000-0000000000a3
insert into auth.users (id, email, raw_user_meta_data) values
  (:'PU1', 'pu1@example.com', '{"full_name":"Pia Public"}'),
  (:'PU2', 'pu2@example.com', '{"full_name":"Paz Public"}'),
  (:'PU3', 'pu3@example.com', '{"full_name":"Pip Public"}');
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by, field_cap, goalie_cap,
  fee_cents, note) values
  (:'PS1', 'Public test pool', '1 Pool St', now() + interval '3 days', now() + interval '3 days 2 hours',
    now() - interval '1 day',
   now() + interval '3 days', 1, 2, 1500, 'Gate code 1234, for players only');
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by, kind, name, eligibility,
  fee_cents) values
  (:'PS2', 'Invite test pool', '2 Pool St', now() + interval '4 days', now() + interval '4 days 2 hours', now(),
    now() + interval '4 days',
   'event', 'Invite-only test tournament', 'invite', 2500);
insert into public.practices (id, title, address, starts_at, ends_at, opens_at, cancel_by) values
  (:'PS3', 'Far test pool', '3 Pool St', now() + interval '60 days', now() + interval '60 days 2 hours',
    now() + interval '53 days', now() + interval '60 days'),
  (:'PS4', 'Past test pool', '4 Pool St', now() - interval '3 days', now() - interval '3 days' + interval '2 hours',
    now() - interval '10 days', now() - interval '3 days');
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, hold_expires_at) values
  (:'PS1', :'PU1', 'field', 'confirmed', 'manual', 1500, null),
  (:'PS1', :'PU2', 'goalie', 'pending', null, 1500, now() + interval '30 minutes'),
  (:'PS1', :'PU3', 'field', 'waitlist', null, 0, null);
set role anon;
select pg_temp.chk('029: a signed-out visitor sees the next weeks: field and goalie spots taken (a spot being paid for'
    ' counts) and how many wait',
  (select field_cap = 1 and field_taken = 1 and goalie_cap = 2 and goalie_taken = 1 and waiting = 1
    and fee_cents = 1500 and not cancelled
   from public.public_schedule() where id = :'PS1'));
select pg_temp.chk('...not invite-only events, past sessions, or sessions past the four weeks asked for',
  not exists (select 1 from public.public_schedule() where id in (:'PS2', :'PS4', :'PS3')));
select pg_temp.chk('...and asking for more weeks reaches further (up to 90 days)',
  exists (select 1 from public.public_schedule(70) where id = :'PS3'));
select pg_temp.chk('...but still no names, no notes and no direct access to practices or signups',
  (select count(*) = 0 from public.practices) and (select count(*) = 0 from public.signups)
  and not exists (select 1 from public.public_schedule(90) s
                  where to_jsonb(s)::text ~* 'pia|paz|pip|gate code|ed500000-0000-0000-0000-0000000000a'));
reset role;
select pg_temp.chk('029: anyone may ask for the schedule; it is the only way a visitor sees it',
  has_function_privilege('anon', 'public.public_schedule(int)', 'execute')
  and has_function_privilege('authenticated', 'public.public_schedule(int)', 'execute'));
delete from public.signups where practice_id in (:'PS1', :'PS2', :'PS3', :'PS4');
