-- ---- The check-in radar remembers people for a year (20270103020000) ----
\i supabase/migrations/20270103020000_checkin_radar_year.sql
begin;
\set CR_COACH 'f7200000-0000-0000-0000-000000000001'
\set CR_REG 'f7200000-0000-0000-0000-000000000002'
\set CR_NEW 'f7200000-0000-0000-0000-000000000003'
\set CR_LONG 'f7200000-0000-0000-0000-000000000004'
\set CR_OWN 'f7200000-0000-0000-0000-000000000005'
select pg_temp.acct(:'CR_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'CR_REG', 'Remy', 'Regular', date '1990-01-01');
select pg_temp.acct(:'CR_NEW', 'Nico', 'Newcomer', date '1990-01-01');
select pg_temp.acct(:'CR_LONG', 'Lou', 'Longago', date '1990-01-01');
select pg_temp.acct(:'CR_OWN', 'Oak', 'Own', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'CR_COACH';
create function pg_temp.cr_went(p_user uuid, p_days int) returns void language plpgsql as $$
declare pid uuid := gen_random_uuid();
begin
  insert into public.practices (id, title, starts_at, ends_at) values (pid, 'Radar ' || p_user,
    now() - make_interval(days => p_days), now() - make_interval(days => p_days) + interval '90 minutes');
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    values (pid, p_user, 'field', 'confirmed', 'free');
end;
$$;
-- Remy stopped 300 days ago, Lou 400; Nico and Oak came once, 200 days ago.
select pg_temp.cr_went(:'CR_REG', 300 + 3 * n), pg_temp.cr_went(:'CR_LONG', 400 + 3 * n) from generate_series(0, 8) n;
select pg_temp.cr_went(:'CR_NEW', 200), pg_temp.cr_went(:'CR_OWN', 200);
create function pg_temp.cr_row(p_user uuid) returns jsonb language sql as $$
  select to_jsonb(r) from public.coach_checkin_radar() r where r.user_id = p_user $$;
grant execute on function pg_temp.cr_row(uuid) to authenticated;

set role authenticated;
select pg_temp.as_user(:'CR_COACH');
select pg_temp.chk('radar: people stay on it for a year, and no longer',
  (select array_agg(name || ':' || reason order by name) from public.coach_checkin_radar()
   where user_id::text like 'f7200000-%')
  = array['Nico Newcomer:newcomer', 'Oak Own:newcomer', 'Remy Regular:regular']);
select pg_temp.chk('radar: nobody has contacted them yet',
  pg_temp.cr_row(:'CR_REG') @> '{"contacted_on": null, "contacted_by": null, "no_contact": false}'
  and pg_temp.cr_row(:'CR_REG') ->> 'email' <> '');

select public.staff_mark_contacted(:'CR_REG', true);
select pg_temp.chk('radar: it says who contacted someone and when',
  pg_temp.cr_row(:'CR_REG') @> '{"contacted_by": "Cody Coach"}'
  and pg_temp.cr_row(:'CR_REG') ->> 'contacted_on' = (now() at time zone 'America/Los_Angeles')::date::text);
select public.staff_mark_contacted(:'CR_REG', false);
select pg_temp.chk('radar: a contact marked by mistake can be taken back',
  pg_temp.cr_row(:'CR_REG') ->> 'contacted_on' is null);
reset role;
insert into public.player_contacts (user_id, contacted_by, contacted_at)
  values (:'CR_REG', :'CR_COACH', now() - interval '310 days'), (:'CR_REG', :'CR_COACH', now() - interval '2 years');
set role authenticated;
select pg_temp.as_user(:'CR_COACH');
select pg_temp.chk('radar: a contact from before their last practice doesn''t count',
  pg_temp.cr_row(:'CR_REG') ->> 'contacted_on' is null);
select public.staff_mark_contacted(:'CR_NEW', true);
reset role;
select pg_temp.chk('radar: contacts older than a year are deleted',
  not exists (select 1 from public.player_contacts where contacted_at < now() - interval '1 year'));
set role authenticated;

select pg_temp.as_user(:'CR_COACH');
select public.staff_set_no_check_ins(:'CR_REG', true);
select pg_temp.chk('radar: someone who told a coach is marked', (pg_temp.cr_row(:'CR_REG') ->> 'no_contact')::boolean);
select pg_temp.fails('radar: ...and can''t be marked as contacted',
  format('select public.staff_mark_contacted(%L, true)', :'CR_REG'), 'asked not to be contacted');
select public.staff_set_no_check_ins(:'CR_REG', false);
select pg_temp.chk('radar: staff can take back what staff saved',
  not (pg_temp.cr_row(:'CR_REG') ->> 'no_contact')::boolean);

select pg_temp.as_user(:'CR_OWN');
select public.set_my_no_check_ins(true);
select pg_temp.chk('radar: a player''s own choice is in their profile and their data',
  (select no_check_ins = 'player' from public.my_profile())
  and public.my_data() #>> '{profile,no_check_ins}' = 'player');
select pg_temp.fails('radar: players can''t mark contacts',
  format('select public.staff_mark_contacted(%L, true)', :'CR_NEW'), 'Coaches and admins');
select pg_temp.fails('radar: ...or choose for someone else',
  format('select public.staff_set_no_check_ins(%L, true)', :'CR_NEW'), 'Coaches and admins');
select pg_temp.fails('radar: ...or read who was contacted', 'select * from public.player_contacts',
  'permission denied');
select pg_temp.as_user(:'CR_COACH');
select pg_temp.chk('radar: a player who chose not to be contacted isn''t listed', pg_temp.cr_row(:'CR_OWN') is null);
select pg_temp.fails('radar: staff can''t change the player''s own choice',
  format('select public.staff_set_no_check_ins(%L, false)', :'CR_OWN'), 'only they can change it');
select public.staff_set_no_check_ins(:'CR_OWN', true);
reset role;
select pg_temp.chk('radar: ...or make it look like theirs',
  (select no_check_ins = 'player' from public.profiles where id = :'CR_OWN'));
set role authenticated;
select pg_temp.as_user(:'CR_OWN');
select public.set_my_no_check_ins(false);
select pg_temp.as_user(:'CR_COACH');
select pg_temp.chk('radar: the player can change their mind', pg_temp.cr_row(:'CR_OWN') is not null);

reset role;
update public.profiles set role = 'admin' where id = :'CR_LONG';
set role authenticated;
select pg_temp.as_user(:'CR_LONG');
select public.coach_set_features('{"attrition_radar": false}');
select pg_temp.as_user(:'CR_COACH');
select pg_temp.fails('radar: contacts are refused while the feature is off',
  format('select public.staff_mark_contacted(%L, true)', :'CR_NEW'), 'are off');
reset role;
update public.profiles set no_check_ins = 'staff' where id = :'CR_NEW';
update public.profiles set closed_at = now() where id = :'CR_NEW';
select pg_temp.chk('radar: closing an account removes its contacts and its choice',
  not exists (select 1 from public.player_contacts where user_id = :'CR_NEW')
  and (select no_check_ins is null from public.profiles where id = :'CR_NEW'));
select pg_temp.as_user(null);
rollback;
