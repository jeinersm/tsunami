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
