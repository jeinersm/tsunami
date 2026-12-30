-- ---- The new player waitlist, with stages and hosts (20270103010000) ----
\i supabase/migrations/20270103010000_new_player_waitlist.sql
begin;
\set NP_ADMIN 'f7100000-0000-0000-0000-000000000001'
\set NP_NEW 'f7100000-0000-0000-0000-000000000002'
\set NP_HOST 'f7100000-0000-0000-0000-000000000003'
\set NP_OTHER 'f7100000-0000-0000-0000-000000000004'
\set NP_SAT 'f7100000-0000-0000-0000-000000000011'
\set NP_NEXT 'f7100000-0000-0000-0000-000000000012'
\set NP_OLD 'f7100000-0000-0000-0000-000000000013'
select pg_temp.acct(:'NP_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'NP_NEW', 'Casey', 'Lane', date '1990-01-01');
select pg_temp.acct(:'NP_HOST', 'Harper', 'Host', date '1990-01-01');
select pg_temp.acct(:'NP_OTHER', 'Oak', 'Other', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'NP_ADMIN';
update public.settings set opens_hours = 24 * 60, new_account_booking = 'any', site_url = 'https://app.example.test';
insert into public.practices (id, title, starts_at, ends_at, opens_at) values
  (:'NP_SAT', 'List Pool', now() + interval '9 days', now() + interval '9 days 2 hours', now() - interval '1 day'),
  (:'NP_NEXT', 'List Pool', now() + interval '16 days', now() + interval '16 days 2 hours', now() - interval '1 day'),
  (:'NP_OLD', 'List Pool', now() - interval '9 days', now() - interval '9 days' + interval '2 hours',
    now() - interval '20 days');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'NP_OLD', :'NP_HOST', 'field', 'confirmed', 'free');
create function pg_temp.np_person(p_user uuid) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.coach_new_players() -> 'people') x where x ->> 'user_id' = p_user::text $$;
grant execute on function pg_temp.np_person(uuid) to authenticated;

set role authenticated;
select pg_temp.as_user(:'NP_NEW');
select pg_temp.chk('new players: nothing to show while switched off',
  public.my_new_player_waitlist() is null and public.my_new_players() = '[]');
select pg_temp.fails('new players: nobody joins while switched off',
  'select public.join_new_player_waitlist(''new'', false, '''')', 'are off');
select pg_temp.as_user(:'NP_ADMIN');
select public.coach_set_features('{"waitlist_intake": true}');

select pg_temp.as_user(:'NP_HOST');
select pg_temp.chk('new players: someone who has played isn''t offered the list',
  public.my_new_player_waitlist() = '{"show": false, "entry": null}');
select pg_temp.fails('new players: ...and can''t join it',
  'select public.join_new_player_waitlist(''played'', false, '''')', 'already book practices');
select pg_temp.as_user(:'NP_NEW');
select pg_temp.chk('new players: a new account is offered the list',
  public.my_new_player_waitlist() = '{"show": true, "entry": null}');
select pg_temp.fails('new players: experience comes from the list',
  'select public.join_new_player_waitlist(''pro'', true, '''')', 'Choose your experience');
select public.join_new_player_waitlist('new', false, 'Hi');
select public.join_new_player_waitlist('swimmer', true, '  Swam in college. ');
select pg_temp.chk('new players: they see their stage and what they said, and can change it',
  public.my_new_player_waitlist() @> '{"show": true, "entry": {"stage": "applied", "experience": "swimmer",
    "swim_member": true, "about": "Swam in college.", "practice": null, "host": null}}');
select pg_temp.fails('new players: players can''t read the list', 'select public.coach_new_players()', 'Admins only');
select pg_temp.fails('new players: players can''t read the table', 'select * from public.player_intros',
  'permission denied');
select pg_temp.fails('new players: players can''t invite themselves',
  format('select public.coach_invite_new_player(%L, %L)', :'NP_NEW', :'NP_SAT'), 'Admins only');
select pg_temp.fails('new players: ...or pick a host',
  format('select public.coach_set_new_player_host(%L, %L)', :'NP_NEW', :'NP_HOST'), 'Admins only');
select pg_temp.fails('new players: ...or take someone off the list',
  format('select public.coach_remove_new_player(%L, true)', :'NP_NEW'), 'Admins only');

-- The rule about new accounts, on after this account was made; the list says what to do next.
select pg_temp.as_user(:'NP_ADMIN');
update public.settings set new_account_booking = 'none';
reset role;
update public.profiles set created_at = now() + interval '1 second' where id in (:'NP_NEW', :'NP_OTHER');
update public.profiles set created_at = now() - interval '1 day' where id = :'NP_HOST';
select pg_temp.chk('new players: a refused booking points to the list, or says they are on it',
  public.new_account_problem(:'NP_OTHER', now()) like '%Join the new player waitlist on the Practices page.'
  and public.new_account_problem(:'NP_NEW', now()) like '%You''re on the new player waitlist, and an admin will%');
set role authenticated;
select pg_temp.as_user(:'NP_ADMIN');
select pg_temp.chk('new players: people on the list aren''t also under accounts to clear',
  (select array_agg(x ->> 'name') = '{Oak Other}' from jsonb_array_elements(public.coach_accounts_to_clear()) x
   where x ->> 'user_id' like 'f7100000%'));

select pg_temp.fails('new players: a host is someone else',
  format('select public.coach_set_new_player_host(%L, %L)', :'NP_NEW', :'NP_NEW'), 'Pick someone else');
select pg_temp.fails('new players: a host has been to a practice',
  format('select public.coach_set_new_player_host(%L, %L)', :'NP_NEW', :'NP_OTHER'), 'hasn''t been to a practice');
select public.coach_set_new_player_host(:'NP_NEW', :'NP_HOST');
select pg_temp.fails('new players: the invitation is to an upcoming practice',
  format('select public.coach_invite_new_player(%L, %L)', :'NP_NEW', :'NP_OLD'), 'Pick an upcoming practice');
select public.coach_invite_new_player(:'NP_NEW', :'NP_SAT');
select pg_temp.fails('new players: the same invitation isn''t sent twice',
  format('select public.coach_invite_new_player(%L, %L)', :'NP_NEW', :'NP_SAT'), 'already invited');
select pg_temp.chk('new players: an admin sees the stage, the host and the practice',
  pg_temp.np_person(:'NP_NEW') @> '{"stage": "invited", "host": "Harper Host", "first_on": null,
    "practice": {"state": "coming", "booked": false}}'
  and public.coach_new_players() -> 'practices' @> jsonb_build_array(jsonb_build_object('id', :'NP_SAT')));
reset role;
select pg_temp.chk('new players: the invitation gets them past the new-account rule, for that practice only',
  coalesce(public.join_problem(:'NP_NEW', :'NP_SAT'), '') not like 'New accounts%'
  and public.join_problem(:'NP_NEW', :'NP_NEXT') like 'New accounts need%');
select pg_temp.chk('new players: they get the invitation by email, with their host''s first name',
  (select count(*) = 1 and bool_and(body like '%/#practice-' || :'NP_SAT' || '%' and body like '%Your host is Harper.%')
   from public.email_outbox where user_id = :'NP_NEW' and kind = 'new_player'));
select pg_temp.chk('new players: the host''s email doesn''t name anyone',
  (select count(*) = 1 and not bool_or(subject || body like '%Casey%')
   from public.email_outbox where user_id = :'NP_HOST' and kind = 'new_player'));

set role authenticated;
select pg_temp.as_user(:'NP_HOST');
select pg_temp.chk('new players: the host sees who they look after',
  public.my_new_players() @> '[{"name": "Casey Lane", "stage": "invited", "about": "Swam in college."}]');
select pg_temp.as_user(:'NP_OTHER');
select pg_temp.chk('new players: nobody else does', public.my_new_players() = '[]');
select pg_temp.as_user(:'NP_NEW');
select pg_temp.chk('new players: the player sees the host''s first name and initial',
  public.my_new_player_waitlist() #>> '{entry,host}' = 'Harper H.');

-- A canceled practice puts them back to waiting, and a new invitation replaces the old one.
reset role;
update public.practices set cancelled = true where id = :'NP_SAT';
set role authenticated;
select pg_temp.as_user(:'NP_ADMIN');
select pg_temp.chk('new players: a canceled practice puts them back to waiting, and says why',
  pg_temp.np_person(:'NP_NEW') @> '{"stage": "applied", "practice": {"state": "canceled"}}');
select public.coach_invite_new_player(:'NP_NEW', :'NP_NEXT');
reset role;
select pg_temp.chk('new players: a new invitation replaces the old one',
  (select array_agg(practice_id) = array[:'NP_NEXT'::uuid] from public.invites where user_id = :'NP_NEW'));

-- They came to one, so they have tried it; clearing uses the same answer as the new-account rule.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'NP_OLD', :'NP_NEW', 'field', 'confirmed', 'free');
set role authenticated;
select pg_temp.as_user(:'NP_ADMIN');
select pg_temp.chk('new players: coming to a practice moves them to tried',
  pg_temp.np_person(:'NP_NEW') ->> 'stage' = 'tried' and pg_temp.np_person(:'NP_NEW') ->> 'first_on' is not null);
select public.coach_set_cleared(:'NP_NEW', true);
select pg_temp.chk('new players: clearing them is the last stage',
  pg_temp.np_person(:'NP_NEW') ->> 'stage' = 'cleared');
select pg_temp.fails('new players: someone cleared needs no invitation',
  format('select public.coach_invite_new_player(%L, %L)', :'NP_NEW', :'NP_NEXT'), 'can book any practice');
reset role;
select pg_temp.chk('new players: ...and lifts the new-account rule',
  public.new_account_problem(:'NP_NEW', now()) is null);
set role authenticated;
select pg_temp.as_user(:'NP_HOST');
select pg_temp.chk('new players: the host is done', public.my_new_players() = '[]');
select pg_temp.as_user(:'NP_NEW');
select pg_temp.chk('new players: the player has nothing left to do',
  not (public.my_new_player_waitlist() ->> 'show')::boolean);
select pg_temp.chk('new players: what they said is in their own data, without the host''s name',
  (select count(*) = 1 and bool_and((r ->> 'has_host')::boolean) and not bool_or(r::text like '%Harper%')
   from jsonb_array_elements(public.my_data() -> 'club_records') r where r ->> 'record' = 'New player waitlist'));

select pg_temp.as_user(:'NP_ADMIN');
select public.coach_set_cleared(:'NP_NEW', null);
select public.coach_remove_new_player(:'NP_NEW', true);
select pg_temp.chk('new players: an admin takes someone off the list',
  pg_temp.np_person(:'NP_NEW') @> '{"stage": "removed", "host": null, "practice": null}');
select pg_temp.fails('new players: someone removed goes back on before an invitation',
  format('select public.coach_invite_new_player(%L, %L)', :'NP_NEW', :'NP_NEXT'), 'Put them back');
reset role;
select pg_temp.chk('new players: ...and their unused invitation goes',
  not exists (select 1 from public.invites where user_id = :'NP_NEW'));
set role authenticated;
select pg_temp.as_user(:'NP_ADMIN');
select public.coach_remove_new_player(:'NP_NEW', false);
select public.coach_set_new_player_host(:'NP_NEW', :'NP_HOST');
select public.coach_invite_new_player(:'NP_NEW', :'NP_NEXT');
reset role;
update public.profiles set closed_at = now() where id = :'NP_HOST';
select pg_temp.chk('new players: a host who closes their account stops being the host',
  (select host_id is null from public.player_intros where user_id = :'NP_NEW'));
set role authenticated;
select pg_temp.as_user(:'NP_NEW');
select public.leave_new_player_waitlist();
reset role;
select pg_temp.chk('new players: leaving the list deletes what they said and their unused invitation',
  not exists (select 1 from public.player_intros where user_id = :'NP_NEW')
  and not exists (select 1 from public.invites where user_id = :'NP_NEW'));
-- A practice invitation already sent by a coach belongs to that practice, even if the waitlist uses it.
update public.practices set cancelled = false where id = :'NP_SAT';
insert into public.invites (practice_id, user_id, invited_by) values (:'NP_NEXT', :'NP_OTHER', :'NP_ADMIN');
set role authenticated;
select pg_temp.as_user(:'NP_OTHER');
select public.join_new_player_waitlist('new', false, '');
select pg_temp.as_user(:'NP_ADMIN');
select public.coach_invite_new_player(:'NP_OTHER', :'NP_NEXT');
select public.coach_invite_new_player(:'NP_OTHER', :'NP_SAT');
select public.coach_remove_new_player(:'NP_OTHER', true);
reset role;
select pg_temp.chk('new players: replacing and removing a waitlist invite keeps the separate practice invitation',
  (select array_agg(practice_id) = array[:'NP_NEXT'::uuid]
    from public.invites where user_id = :'NP_OTHER'));

select pg_temp.as_user(null);
rollback;
