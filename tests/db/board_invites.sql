-- Meet the board cards for people with no account yet, and how they connect (20270107055000). Made-up people only.
begin;
\set BI_ADMIN f7700000-0000-0000-0000-000000000001
\set BI_PLAYER f7700000-0000-0000-0000-000000000002
\set BI_NEW f7700000-0000-0000-0000-000000000003
\set BI_HERE f7700000-0000-0000-0000-000000000004
select pg_temp.acct(:'BI_ADMIN', 'Ivy', 'Admin', date '1990-01-01');
select pg_temp.acct(:'BI_PLAYER', 'Pia', 'Player', date '1990-01-01');
select pg_temp.acct(:'BI_HERE', 'Hollis', 'Here', date '1990-01-01');
update auth.users set email_confirmed_at = now() where id = :'BI_HERE';
update public.profiles set role = 'admin' where id = :'BI_ADMIN';
create function pg_temp.seats() returns text language sql as $f$
  select string_agg(x ->> 'name', ', ' order by n) from jsonb_array_elements(public.board() -> 'members')
    with ordinality j(x, n) $f$;
create function pg_temp.invite(p_first text, p_join text, p_email text, p_yes boolean) returns boolean
language sql as $f$
  select public.admin_save_board_invite(null, p_first, 'Waits', p_join, 'Chair', p_email, p_yes) $f$;
grant execute on function pg_temp.seats(), pg_temp.invite(text, text, text, boolean) to authenticated;

select pg_temp.as_user(:'BI_ADMIN');
select pg_temp.chk('board invite: added before they have an account',
  not pg_temp.invite('Noor', ' Noor@Home.example ', null, false) and pg_temp.seats() = 'Noor W.');
select pg_temp.fails('board invite: a name is required', 'select pg_temp.invite('' '', ''a@b.example'', null, false)',
  'first and last name');
select pg_temp.fails('board invite: so is the email they''ll join with',
  'select pg_temp.invite(''Bo'', ''nope'', null, false)', 'email they''ll join with');
select pg_temp.fails('board invite: one card for each email',
  'select pg_temp.invite(''Bo'', ''noor@home.example'', null, false)', 'waiting for that email');
select pg_temp.fails('board invite: an email on the card needs their yes',
  'select pg_temp.invite(''Bo'', ''bo@home.example'', ''chair@club.example'', false)', 'Ask them first');
select pg_temp.invite('Bo', 'bo@home.example', 'chair@club.example', true);
select public.admin_save_board_role(:'BI_PLAYER', 'Treasurer');
select pg_temp.chk('board invite: people with and without an account share one order',
  pg_temp.seats() = 'Noor W., Bo W., Pia P.');
select public.admin_order_board(array(select (x ->> 'id')::uuid from jsonb_array_elements(public.board() -> 'members') x
  order by x ->> 'name'));
select pg_temp.chk('board invite: an admin can reorder them together', pg_temp.seats() = 'Bo W., Noor W., Pia P.');
select pg_temp.chk('board invite: an admin sees who is waiting, and for which email',
  jsonb_path_query_array(public.board(), '$.members[*].waiting.email') = '["bo@home.example", "noor@home.example"]');

select pg_temp.as_user(:'BI_PLAYER');
select pg_temp.chk('board invite: nobody else sees that email', public.board()::text !~ 'home[.]example|waiting|Waits');
select pg_temp.fails('board invite: nobody reads the table', 'select 1 from public.board_invites', 'permission denied');
select pg_temp.fails('board invite: a player can''t add one',
  'select pg_temp.invite(''Zed'', ''z@home.example'', null, true)', 'Admins only');

-- Joining. Typing the address isn't enough: it has to be confirmed.
reset role;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (:'BI_NEW', 'BO@home.example', null, '{"first_name":"Bodhi","last_name":"Waits"}');
select pg_temp.chk('board invite: an unconfirmed email connects nothing',
  exists (select 1 from public.board_invites where join_email = 'bo@home.example')
    and not exists (select 1 from public.board_members where user_id = :'BI_NEW'));
update auth.users set email_confirmed_at = now() where id = :'BI_NEW';
select pg_temp.as_user(:'BI_ADMIN');
select pg_temp.chk('board invite: confirming it connects the card, with the name from the account',
  pg_temp.seats() = 'Bodhi W., Noor W., Pia P.'
    and (select x - 'photo_at' from jsonb_array_elements(public.board() -> 'members') x where x ->> 'id' = :'BI_NEW')
      = jsonb_build_object('id', :'BI_NEW', 'name', 'Bodhi W.', 'role', 'Chair', 'email', 'chair@club.example',
        'pronouns', null, 'show_pronouns', false));

-- The other way around: the email belongs to someone who already joined.
select pg_temp.chk('board invite: someone with an account is connected at once',
  pg_temp.invite('Hollis', 'hollishere@x.com', null, false)
    and pg_temp.seats() = 'Bodhi W., Noor W., Pia P., Hollis H.');
select pg_temp.fails('board invite: and only once',
  'select pg_temp.invite(''Hollis'', ''hollishere@x.com'', null, false)',
  'already on this page');
select (x ->> 'id') as bi_card from jsonb_array_elements(public.board() -> 'members') x where x ? 'waiting' \gset
select public.admin_save_board_invite(:'bi_card', 'Noor', 'Later', 'noor@work.example', 'President', null, false);
select pg_temp.chk('board invite: an admin can change a waiting card',
  jsonb_path_query_array(public.board(), '$.members[*].waiting') =
    '[{"first": "Noor", "last": "Later", "email": "noor@work.example"}]' and pg_temp.seats() ~ 'Noor L[.]');
select public.admin_remove_board_member(:'bi_card');
reset role;
select pg_temp.chk('board invite: and take it off', not exists (select 1 from public.board_invites));
rollback;
