-- ---- What a practice really costs (20270102030000) ----
\i supabase/migrations/20270102030000_practice_costs.sql
begin;
select gen_random_uuid() as pc_admin, gen_random_uuid() as pc_coach, gen_random_uuid() as pc_m1,
  gen_random_uuid() as pc_m2, gen_random_uuid() as pc_drop, gen_random_uuid() as pc_pack,
  gen_random_uuid() as pc_a, gen_random_uuid() as pc_b, gen_random_uuid() as pc_camp, gen_random_uuid() as pc_feb,
  gen_random_uuid() as pc_drop_spot, gen_random_uuid() as pc_credit \gset
select pg_temp.acct(:'pc_admin', 'Cost', 'Admin', date '1990-01-01');
select pg_temp.acct(:'pc_coach', 'Cost', 'Coach', date '1990-01-01');
select pg_temp.acct(:'pc_m1', 'Cost', 'Member', date '1990-01-01');
select pg_temp.acct(:'pc_m2', 'Cost', 'Teamup', date '1990-01-01');
select pg_temp.acct(:'pc_drop', 'Cost', 'Dropin', date '1990-01-01');
select pg_temp.acct(:'pc_pack', 'Cost', 'Pack', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'pc_admin';
update public.profiles set role = 'coach' where id = :'pc_coach';
-- January 2001: two practices and a bootcamp. February: one practice.
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind) values
  (:'pc_a', 'Cost Pool', '2001-01-10 03:00Z', '2001-01-10 05:00Z', 1500, 'practice'),
  (:'pc_b', 'Cost Pool', '2001-01-20 03:00Z', '2001-01-20 04:30Z', 1500, 'practice'),
  (:'pc_camp', 'Other Pool', '2001-01-25 03:00Z', '2001-01-25 04:00Z', 3000, 'bootcamp'),
  (:'pc_feb', 'Cost Pool', '2001-02-10 03:00Z', '2001-02-10 05:00Z', 1500, 'practice');
-- A $31 month and a $365 TeamUp year: January's dues are $31 + $31.
insert into public.payments (user_id, kind, amount_cents, stripe_id, created_at, covers_from, covers_through) values
  (:'pc_m1', 'membership', 3100, 'in_pc', '2001-01-01 20:00Z', '2001-01-01', '2001-01-31');
insert into public.carried_terms (user_id, starts_on, ends_on, price_cents) values
  (:'pc_m2', '2001-01-01', '2002-01-01', 36500);
insert into public.credits (id, user_id, kinds, granted, source) values
  (:'pc_credit', :'pc_pack', '{bootcamp}', 4, 'pack');
insert into public.pack_purchases (user_id, sessions, price_cents, amount_cents, status, payment_intent, credit_id,
  paid_at) values (:'pc_pack', 4, 10000, 10000, 'paid', 'pi_pc_pack', :'pc_credit', '2001-01-02 20:00Z');
insert into public.signups (id, practice_id, user_id, role, status, paid_via, amount_cents, credit_id, no_show) values
  (gen_random_uuid(), :'pc_a', :'pc_m1', 'field', 'confirmed', 'membership', 0, null, false),
  (gen_random_uuid(), :'pc_a', :'pc_m2', 'field', 'confirmed', 'teamup', 0, null, false),
  (:'pc_drop_spot', :'pc_a', :'pc_drop', 'field', 'confirmed', 'stripe', 1500, null, false),
  (gen_random_uuid(), :'pc_b', :'pc_m1', 'field', 'confirmed', 'membership', 0, null, false),
  (gen_random_uuid(), :'pc_b', :'pc_m2', 'field', 'confirmed', 'membership', 0, null, true),
  (gen_random_uuid(), :'pc_camp', :'pc_pack', 'field', 'confirmed', 'credit', 0, :'pc_credit', false),
  (gen_random_uuid(), :'pc_feb', :'pc_m2', 'field', 'confirmed', 'membership', 0, null, false);
insert into public.payments (user_id, signup_id, kind, amount_cents, fee_cents, stripe_id, created_at) values
  (:'pc_drop', :'pc_drop_spot', 'drop_in', 1500, 74, 'pi_pc', '2001-01-09 20:00Z'),
  (:'pc_drop', :'pc_drop_spot', 'refund', -500, null, 're_pc', '2001-01-11 20:00Z');

create temp table pc_seen (label text, body jsonb);
grant all on pc_seen to authenticated;
select pg_temp.as_user(:'pc_admin');
set local role authenticated;
insert into pc_seen select 'none', public.admin_practice_costs('2001-01-01', '2001-01-31');
select pg_temp.chk('practice costs: nothing entered is missing, not zero, and gives no break-even',
  (select jsonb_array_length(body -> 'practices') = 3 and not jsonb_path_exists(body,
     '$.practices[*] ? (@.pool_cents != null || @.coach_cents != null || @.needed != null)')
   from pc_seen where label = 'none'));
-- $62 of dues over 3 member visits is $20.67 a visit; the drop-in left $9.26 after its refund and fee.
select pg_temp.chk('practice costs: money in counts drop-ins, packs and the members'' share of the month''s dues',
  (select array_agg((p ->> 'people') || '|' || (p ->> 'paid_cents') || '|' || (p ->> 'members_cents')
     order by p ->> 'starts_at') = array['3|926|4133', '1|0|2067', '1|2500|0']
   from pc_seen, jsonb_array_elements(body -> 'practices') p where label = 'none'));

select public.admin_save_practice_cost(' Cost Pool ', 'pool', 9000, 'hour', '2001-01-01');
insert into pc_seen select 'half', public.admin_practice_costs('2001-01-01', '2001-01-31');
select pg_temp.chk('practice costs: a pool cost alone still leaves break-even out',
  (select bool_and(p ->> 'needed' is null) and array_agg((p ->> 'pool_cents')::int order by p ->> 'starts_at')
     filter (where p ->> 'pool' = 'Cost Pool') = array[18000, 13500]
   from pc_seen, jsonb_array_elements(body -> 'practices') p where label = 'half'));
select public.admin_save_practice_cost('Cost Pool', 'coach', 2000, 'practice', '2001-01-01');
select public.admin_save_practice_cost('Cost Pool', 'coach', 5000, 'practice', '2001-02-01');
select public.admin_save_practice_cost('Other Pool', 'pool', 0, 'practice', '2001-01-01');
select public.admin_save_practice_cost('Other Pool', 'coach', 0, 'practice', '2001-01-01');
insert into pc_seen select 'all', public.admin_practice_costs('2001-01-01', '2001-02-28');
-- January brought in $96.26 from 5 people, $19.25 each: $200 needs 11 people, and $155 needs 9.
select pg_temp.chk('practice costs: break-even is the cost over what the average person brought in that month',
  (select array_agg((p ->> 'needed')::int order by p ->> 'starts_at') filter (where p ->> 'day' < '2001-02-01')
     = array[11, 9, 0]
   from pc_seen, jsonb_array_elements(body -> 'practices') p where label = 'all'));
select pg_temp.chk('practice costs: a new rate starts on its day and leaves earlier practices alone',
  (select array_agg((p ->> 'coach_cents')::int order by p ->> 'starts_at')
     filter (where p ->> 'pool' = 'Cost Pool') = array[2000, 2000, 5000]
   from pc_seen, jsonb_array_elements(body -> 'practices') p where label = 'all'));
select pg_temp.chk('practice costs: a practice''s figures don''t depend on the dates chosen',
  (select p from jsonb_array_elements(public.admin_practice_costs('2001-01-19', '2001-02-03') -> 'practices') p
   where p ->> 'id' = :'pc_b')
  = (select p from pc_seen, jsonb_array_elements(body -> 'practices') p
     where label = 'all' and p ->> 'id' = :'pc_b'));
select public.admin_save_practice_cost('Cost Pool', 'coach', 2500, 'practice', '2001-01-01');
select pg_temp.chk('practice costs: saving the same day again corrects it',
  (select count(*) = 2 and bool_or((r ->> 'cents')::int = 2500) from
     jsonb_array_elements(public.admin_practice_costs('2001-01-01', '2001-01-31') -> 'rates') r
   where r ->> 'pool' = 'Cost Pool' and r ->> 'what' = 'coach'));
select r ->> 'id' as pc_rate from jsonb_array_elements(
  public.admin_practice_costs('2001-01-01', '2001-01-31') -> 'rates') r
  where r ->> 'pool' = 'Cost Pool' and r ->> 'what' = 'pool' \gset
select public.admin_remove_practice_cost(:'pc_rate');
reset role;
select pg_temp.chk('practice costs: a removed cost is gone, and every change is in Activity',
  not exists (select 1 from public.practice_costs where id = :'pc_rate')
  and (select count(*) = 7 from public.activity_log where action = 'practice_cost' and actor = :'pc_admin')
  and exists (select 1 from public.activity_log where action = 'practice_cost'
    and summary = 'Set the pool cost at Cost Pool to $90 per hour from Jan 1, 2001'));
set local role authenticated;
select pg_temp.fails('practice costs: an empty amount is refused',
  $$select public.admin_save_practice_cost('Cost Pool', 'pool', null, 'hour', '2001-01-01')$$, 'Enter an amount');
select pg_temp.fails('practice costs: nobody reads the table directly', 'select * from public.practice_costs',
  'permission denied');
reset role;
select pg_temp.as_user(:'pc_coach');
set local role authenticated;
select pg_temp.fails('practice costs: a coach cannot see them',
  $$select public.admin_practice_costs('2001-01-01', '2001-01-31')$$, 'Admins only');
select pg_temp.fails('practice costs: a coach cannot save one',
  $$select public.admin_save_practice_cost('Cost Pool', 'pool', 1, 'hour', '2001-01-01')$$, 'Admins only');
select pg_temp.fails('practice costs: a coach cannot remove one',
  $$select public.admin_remove_practice_cost(gen_random_uuid())$$, 'Admins only');
reset role;
rollback;
