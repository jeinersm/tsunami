-- What staff should know before they call a player's emergency contact (20270106023000).
begin;
\set EN_PLAYER 'f8120000-0000-0000-0000-000000000001'
\set EN_ADMIN 'f8120000-0000-0000-0000-000000000002'
\set EN_COACH 'f8120000-0000-0000-0000-000000000003'
\set EN_OTHER 'f8120000-0000-0000-0000-000000000004'
\set EN_PRACTICE 'f8120000-0000-0000-0000-000000000011'
select pg_temp.acct(:'EN_PLAYER', 'Noor', 'Note', date '1994-02-01', '9283751');
select pg_temp.acct(:'EN_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'EN_COACH', 'Casey', 'Coach', date '1990-01-01');
select pg_temp.acct(:'EN_OTHER', 'Oli', 'Other', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'EN_ADMIN';
update public.profiles set role = 'coach' where id = :'EN_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
values (:'EN_PRACTICE', 'MLK Pool', now() + interval '6 hours', now() + interval '8 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
values (:'EN_PRACTICE', :'EN_PLAYER', 'field', 'confirmed', 'free');
set role authenticated;

select pg_temp.as_user(:'EN_PLAYER');
select public.confirm_my_profile('{"emergency_note": "  They know me as Sam.  "}');
select pg_temp.chk('emergency note: saved without the spaces around it, and in the player''s own profile and download',
  public.my_profile() ->> 'emergency_note' = 'They know me as Sam.'
  and public.my_data() #>> '{profile,emergency_note}' = 'They know me as Sam.');
select public.confirm_my_profile('{"phone": "415-555-0142"}');
select pg_temp.chk('emergency note: saving something else keeps it',
  public.my_profile() ->> 'emergency_note' = 'They know me as Sam.');
select pg_temp.fails('emergency note: 300 characters at most',
  $$select public.confirm_my_profile(jsonb_build_object('emergency_note', repeat('a', 301)))$$, '300 characters');
select pg_temp.fails('emergency note: nobody reads it from the profiles table, where it isn''t beside the phone number',
  'select emergency_note from public.profiles', 'permission denied');
select pg_temp.fails('emergency note: nor can it be changed there',
  $$update public.profiles set emergency_note = 'x' where id = auth.uid()$$, 'permission denied');
select pg_temp.fails('emergency note: visitors can''t read it',
  'select emergency_note from public.profiles', 'permission denied', 'anon');

select pg_temp.as_user(:'EN_OTHER');
select pg_temp.fails('emergency note: another player can''t read it on the roster',
  format('select emergency_note from public.staff_roster(array[%L::uuid])', :'EN_PRACTICE'), 'Coaches and admins only');

select pg_temp.as_user(:'EN_COACH');
select pg_temp.chk('emergency note: a coach sees it on the roster with the phone number',
  (select emergency_note = 'They know me as Sam.' and lefty = false
   from public.staff_roster(array[:'EN_PRACTICE'::uuid]) where user_id = :'EN_PLAYER'));
select pg_temp.fails('emergency note: a coach still can''t open the member list',
  'select emergency_note from public.coach_members()', 'Coaches only');

select pg_temp.as_user(:'EN_ADMIN');
select pg_temp.chk('emergency note: an admin sees it in Members',
  (select emergency_note = 'They know me as Sam.' and first_name = 'Noor'
   from public.coach_members() where id = :'EN_PLAYER'));
select pg_temp.as_user(:'EN_PLAYER');
select public.confirm_my_profile('{"emergency_note": " "}');
select pg_temp.chk('emergency note: clearing the box removes it', public.my_profile() ->> 'emergency_note' is null);
select public.confirm_my_profile('{"emergency_note": "Call after 5."}');
reset role;
update public.signups set status = 'cancelled' where user_id = :'EN_PLAYER';
select pg_temp.as_user(:'EN_ADMIN');
select public.close_account(:'EN_PLAYER');
select pg_temp.chk('emergency note: closing the account erases it',
  (select emergency_note is null and closed_at is not null from public.profiles where id = :'EN_PLAYER'));
select pg_temp.as_user(null);
rollback;
