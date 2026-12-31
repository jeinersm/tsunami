-- Party hats teammates can see in a birthday week (20270107100000).
begin;
select pg_temp.chk('birthday week: the birthday and the six days before it, over New Year and in short Februaries',
  public.in_birthday_week('1990-06-10', '2027-06-04') and public.in_birthday_week('1990-06-10', '2027-06-10')
  and not public.in_birthday_week('1990-06-10', '2027-06-03')
  and not public.in_birthday_week('1990-06-10', '2027-06-11')
  and public.in_birthday_week('1990-01-02', '2026-12-28') and public.in_birthday_week('1992-02-29', '2027-02-28')
  and not public.in_birthday_week('1992-02-29', '2027-03-01') and public.in_birthday_week('1992-02-29', '2028-02-29')
  and not public.in_birthday_week('1992-02-29', '2028-02-22'));
\set BH_ONE 'f7100000-0000-0000-0000-000000000001'
\set BH_TWO 'f7100000-0000-0000-0000-000000000002'
\set BH_POOL 'f7100000-0000-0000-0000-000000000011'
select pg_temp.acct(:'BH_ONE', 'Bea', 'Birthday', (public.pacific_today() + 2 - interval '30 years')::date);
select pg_temp.acct(:'BH_TWO', 'Tam', 'Teammate', (public.pacific_today() + 90 - interval '30 years')::date);
update public.settings set roster_names = 'signed_in';
create function pg_temp.hat(p_user uuid) returns boolean language sql as $$
  select coalesce((select birthday_hat from public.player_pictures(array[p_user])), false) $$;
grant execute on function pg_temp.hat(uuid) to authenticated;
set role authenticated;
select pg_temp.as_user(:'BH_TWO');
select pg_temp.chk('birthday hat: not for someone whose name they can''t see', not pg_temp.hat(:'BH_ONE'));
reset role;
insert into public.practices (id, title, starts_at, ends_at)
  values (:'BH_POOL', 'Hat Pool', now() + interval '3 days', now() + interval '74 hours');
insert into public.signups (practice_id, user_id, role, status) values
  (:'BH_POOL', :'BH_ONE', 'field', 'confirmed'), (:'BH_POOL', :'BH_TWO', 'field', 'confirmed');
set role authenticated;
select pg_temp.as_user(:'BH_TWO');
select pg_temp.chk('birthday hat: teammates who see their name see it, and nobody has one out of season',
  pg_temp.hat(:'BH_ONE') and not pg_temp.hat(:'BH_TWO'));
select pg_temp.chk('birthday hat: a teammate is never told whether someone turned it off',
  (select hat_off is null from public.player_pictures(array[:'BH_ONE'::uuid])));
select pg_temp.as_user(:'BH_ONE');
select pg_temp.chk('birthday hat: the player sees their own', pg_temp.hat(:'BH_ONE'));
select public.set_my_birthday_hat(false);
select pg_temp.chk('birthday hat: ...and can turn it off',
  (select not birthday_hat and hat_off from public.player_pictures(array[:'BH_ONE'::uuid])));
select pg_temp.as_user(:'BH_TWO');
select pg_temp.chk('birthday hat: ...for everyone', not pg_temp.hat(:'BH_ONE'));
rollback;
