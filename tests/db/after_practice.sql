-- Plans for after practice: who sees, posts and joins them (20270106040000).
\i supabase/migrations/20270106040000_after_practice.sql
begin;
\set AP_ADMIN f7200000-0000-0000-0000-000000000001
\set AP_COACH f7200000-0000-0000-0000-000000000002
\set AP_A f7200000-0000-0000-0000-000000000003
\set AP_B f7200000-0000-0000-0000-000000000004
\set AP_OUT f7200000-0000-0000-0000-000000000005
\set AP_P f7200000-0000-0000-0000-000000000011
select pg_temp.acct(:'AP_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'AP_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'AP_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'AP_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'AP_OUT', 'Olive', 'Out', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'AP_ADMIN';
update public.profiles set role = 'coach' where id = :'AP_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'AP_P', 'MLK Pool', now() + interval '1 hour', now() + interval '3 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'AP_P', :'AP_A', 'field', 'confirmed', 'free'), (:'AP_P', :'AP_B', 'field', 'confirmed', 'free');
create function pg_temp.ap_post(p_place text default 'Lookout') returns void language sql as $$
  select public.save_after_practice('f7200000-0000-0000-0000-000000000011', p_place, 'Upstairs, from 9')
$$;
grant execute on function pg_temp.ap_post(text) to authenticated;

select pg_temp.as_user(:'AP_A');
select pg_temp.fails('after practice: off to begin with', 'select pg_temp.ap_post()', 'are off');
select pg_temp.as_user(:'AP_ADMIN');
select public.coach_set_features('{"after_practice": true}');
reset role;
update public.settings set roster_names = 'going' where id = 1;
select pg_temp.as_user(:'AP_OUT');
select pg_temp.fails('after practice: someone without a spot cannot post', 'select pg_temp.ap_post()',
  'players with a spot');
select pg_temp.as_user(:'AP_A');
select pg_temp.fails('after practice: a place is needed', $$select pg_temp.ap_post('  ')$$, 'Say where');
select pg_temp.ap_post();
select pg_temp.chk('after practice: whoever posts it is in and can change it',
  public.after_practice_feed() -> :'AP_P' @> '{"place": "Lookout", "in": true, "can_edit": true, "count": 1}');
select pg_temp.as_user(:'AP_B');
select pg_temp.fails('after practice: one plan for each practice', $$select pg_temp.ap_post('Elsewhere')$$,
  'already posted');
select pg_temp.fails('after practice: another player cannot remove it',
  format('select public.remove_after_practice(%L)', :'AP_P'), 'Only a coach');
select public.join_after_practice(:'AP_P', true);
select pg_temp.chk('after practice: players with a spot see who is in',
  public.after_practice_feed() -> :'AP_P' @> '{"in": true, "can_edit": false, "names": ["Alex A.", "Blair B."]}');
select pg_temp.fails('after practice: players cannot read the tables', 'select * from public.after_practice_people',
  'permission denied');
select pg_temp.chk('after practice: it is in the data download',
  public.my_club_records() @> '[{"record": "After practice", "place": "Lookout", "posted": false}]');
select pg_temp.as_user(:'AP_OUT');
select pg_temp.chk('after practice: others do not see it', public.after_practice_feed() = '{}');
select pg_temp.fails('after practice: or join', format('select public.join_after_practice(%L, true)', :'AP_P'),
  'is gone');
reset role;
update public.settings set roster_names = 'been' where id = 1;
select pg_temp.as_user(:'AP_B');
select pg_temp.chk('after practice: the setting for names hides them here too, and the count stays',
  public.after_practice_feed() -> :'AP_P' @> '{"names": null, "count": 2}');
reset role;
update public.signups set status = 'cancelled' where user_id = :'AP_B' and practice_id = :'AP_P';
select pg_temp.as_user(:'AP_COACH');
select pg_temp.chk('after practice: canceling a spot leaves the plan too',
  public.after_practice_feed() -> :'AP_P' @> '{"names": ["Alex A."], "count": 1}');
select pg_temp.ap_post('Beaux');
select pg_temp.chk('after practice: a coach can change it, and is not added by that',
  public.after_practice_feed() -> :'AP_P' @> '{"place": "Beaux", "in": false, "count": 1}');
reset role;
update public.practices set starts_at = now() - interval '7 hours', ends_at = now() - interval '5 hours'
  where id = :'AP_P';
select pg_temp.as_user(:'AP_A');
select pg_temp.chk('after practice: gone 4 hours after practice', public.after_practice_feed() = '{}');
reset role;
update public.practices set starts_at = now() - interval '9 days', ends_at = now() - interval '8 days'
  where id = :'AP_P';
select pg_temp.chk('after practice: the nightly cleanup deletes it a week later',
  public.prune_old_records() @> '{"after_practice": 1}');
select pg_temp.chk('after practice: with everyone on its list',
  not exists (select 1 from public.after_practice_people));
insert into public.after_practice (practice_id, place, posted_by) values (:'AP_P', 'Lookout', :'AP_A');
update public.profiles set closed_at = now() where id = :'AP_A';
select pg_temp.chk('after practice: closing an account deletes its plans',
  not exists (select 1 from public.after_practice));
select pg_temp.as_user(null);
rollback;
