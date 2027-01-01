-- Plans for after practice: who sees, posts and joins them (20270106013000).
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
create function pg_temp.ap_post(p_place text default 'Lookout', p_plan uuid default null) returns void
language sql as $$
  select public.save_after_practice('f7200000-0000-0000-0000-000000000011', p_plan, p_place, 'Upstairs, from 9')
$$;
create function pg_temp.ap_id(p_place text) returns uuid language sql security definer as $$
  select id from public.after_practice where place = p_place $$;
create function pg_temp.ap_feed(p_n integer) returns jsonb language sql as $$
  select public.after_practice_feed() -> 'f7200000-0000-0000-0000-000000000011' -> p_n $$;
grant execute on function pg_temp.ap_post(text, uuid), pg_temp.ap_id(text), pg_temp.ap_feed(integer) to authenticated;

select pg_temp.as_user(:'AP_A');
select pg_temp.fails('after practice: off to begin with', 'select pg_temp.ap_post()', 'are off');
select pg_temp.as_user(:'AP_ADMIN');
select public.coach_set_features('{"after_practice": true}');
reset role;
update public.settings set roster_names = 'going' where id = 1;
select pg_temp.as_user(:'AP_OUT');
select pg_temp.fails('after practice: someone without a spot cannot suggest a place', 'select pg_temp.ap_post()',
  'players with a spot');
select pg_temp.as_user(:'AP_A');
select pg_temp.fails('after practice: a place is needed', $$select pg_temp.ap_post('  ')$$, 'Say where');
select pg_temp.ap_post();
select pg_temp.chk('after practice: whoever suggests a place is in and can change it',
  pg_temp.ap_feed(0) @> '{"place": "Lookout", "in": true, "mine": true, "can_edit": true, "count": 1}');
select pg_temp.fails('after practice: one suggestion each', $$select pg_temp.ap_post('Beaux')$$, 'already suggested');
select pg_temp.as_user(:'AP_B');
select pg_temp.fails('after practice: the same place is not listed twice', $$select pg_temp.ap_post(' lookout ')$$,
  'already on the list');
select public.join_after_practice(pg_temp.ap_id('Lookout'), true);
select pg_temp.chk('after practice: players with a spot see who is in',
  pg_temp.ap_feed(0) @> '{"in": true, "can_edit": false, "names": ["Alex A.", "Blair B."]}');
select pg_temp.ap_post('Beaux');
select pg_temp.chk('after practice: a second player can suggest another place, and is then in there only',
  pg_temp.ap_feed(0) @> '{"in": false, "names": ["Alex A."]}'
  and pg_temp.ap_feed(1) @> '{"place": "Beaux", "in": true, "names": ["Blair B."]}');
select pg_temp.fails('after practice: another player cannot change a place',
  $$select pg_temp.ap_post('Elsewhere', pg_temp.ap_id('Lookout'))$$, 'someone else suggested');
select pg_temp.fails('after practice: or remove it',
  $$select public.remove_after_practice(pg_temp.ap_id('Lookout'))$$, 'Only whoever suggested it');
select pg_temp.as_user(:'AP_A');
select public.join_after_practice(pg_temp.ap_id('Beaux'), true);
select pg_temp.chk('after practice: tapping another place moves the player there',
  pg_temp.ap_feed(0) @> '{"in": false, "count": 0}' and pg_temp.ap_feed(1) @> '{"in": true, "count": 2}');
select public.join_after_practice(pg_temp.ap_id('Beaux'), false);
select pg_temp.chk('after practice: and tapping again takes them off',
  pg_temp.ap_feed(1) @> '{"in": false, "count": 1}');
select public.join_after_practice(pg_temp.ap_id('Lookout'), true);
select pg_temp.fails('after practice: players cannot read the tables', 'select * from public.after_practice_people',
  'permission denied');
select pg_temp.chk('after practice: it is in the data download',
  public.my_club_records() @> '[{"record": "After practice", "place": "Lookout", "posted": true, "in": true}]');
select pg_temp.as_user(:'AP_OUT');
select pg_temp.chk('after practice: someone without a spot sees the place and how many, not the details',
  pg_temp.ap_feed(0) @> '{"place": "Lookout", "details": "", "count": 1, "can_join": false, "can_edit": false}');
select pg_temp.fails('after practice: or join',
  $$select public.join_after_practice(pg_temp.ap_id('Lookout'), true)$$, 'is gone');
reset role;
update public.settings set roster_names = 'been' where id = 1;
select pg_temp.as_user(:'AP_B');
select pg_temp.chk('after practice: the setting for names hides them here too, and the count stays',
  pg_temp.ap_feed(0) @> '{"names": null, "count": 1}');
reset role;
update public.signups set status = 'cancelled' where user_id = :'AP_B' and practice_id = :'AP_P';
select pg_temp.as_user(:'AP_COACH');
select pg_temp.chk('after practice: canceling a spot takes the player off, and their place if nobody else is in',
  jsonb_array_length(public.after_practice_feed() -> :'AP_P') = 1);
select pg_temp.ap_post('Toad Hall', pg_temp.ap_id('Lookout'));
select pg_temp.chk('after practice: a coach can change a place, and is not added by that',
  pg_temp.ap_feed(0) @> '{"place": "Toad Hall", "in": false, "names": ["Alex A."], "count": 1}');
reset role;
insert into public.after_practice (practice_id, place, posted_by)
  select :'AP_P', 'Place ' || row_number() over (), p.id
  from (select id from public.profiles where id not in (:'AP_COACH', :'AP_A') limit 5) p;
select pg_temp.as_user(:'AP_COACH');
select pg_temp.fails('after practice: 6 places at most', $$select pg_temp.ap_post('One more')$$, 'already 6 places');
reset role;
delete from public.after_practice where place like 'Place %';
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
