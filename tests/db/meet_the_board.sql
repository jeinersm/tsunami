-- Meet the board: who can see it, who can change a card, and when a photo is deleted (20270107030000).
begin;
\set MB_ADMIN f7600000-0000-0000-0000-000000000001
\set MB_PRES f7600000-0000-0000-0000-000000000002
\set MB_TREAS f7600000-0000-0000-0000-000000000003
\set MB_PLAYER f7600000-0000-0000-0000-000000000004
select pg_temp.acct(:'MB_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'MB_PRES', 'Robin', 'Reyes', date '1990-01-01');
select pg_temp.acct(:'MB_TREAS', 'Sasha', 'Stone', date '1990-01-01');
select pg_temp.acct(:'MB_PLAYER', 'Pat', 'Player', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'MB_ADMIN';
update public.profiles set pronouns = 'they/them' where id = :'MB_PRES';
-- The start of a JPEG is all the database looks at.
\set MB_JPEG '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=='
create function pg_temp.card(p_user uuid) returns jsonb language sql as $f$
  select x from jsonb_array_elements(public.board() -> 'members') x where x ->> 'id' = p_user::text $f$;
grant execute on function pg_temp.card(uuid) to authenticated;

select pg_temp.as_user(:'MB_ADMIN');
select public.admin_save_board_role(:'MB_TREAS', ' Treasurer ');
select public.admin_save_board_role(:'MB_PRES', 'President');
select pg_temp.chk('board page: a new card shows only a name and a role',
  pg_temp.card(:'MB_PRES') = jsonb_build_object('id', :'MB_PRES', 'name', 'Robin R.', 'role', 'President',
    'email', null, 'photo_at', null, 'pronouns', null, 'show_pronouns', false));
select public.admin_order_board(array[:'MB_PRES', :'MB_TREAS']::uuid[]);
select public.admin_save_board_role(:'MB_TREAS', 'Treasurer');
select pg_temp.chk('board page: in the order an admin chose, and changing a role keeps it',
  jsonb_path_query_array(public.board(), '$.members[*].role') = '["President", "Treasurer"]');
select pg_temp.fails('board page: a role is required', format('select public.admin_save_board_role(%L, '' '')',
  :'MB_PRES'), 'Enter their role');
select pg_temp.fails('board page: an admin needs their yes for an email',
  format('select public.save_board_card(%L, ''president@club.example'', false, false)', :'MB_PRES'), 'Ask them first');
select pg_temp.fails('board page: and for pronouns',
  format('select public.save_board_card(%L, null, true, null)', :'MB_PRES'), 'Ask them first');
select pg_temp.fails('board page: and for a photo',
  format('select public.save_photo(%L, %L, %L, false)', :'MB_PRES', :'MB_JPEG', :'MB_JPEG'), 'Ask them first');
select public.save_board_card(:'MB_PRES', ' President@Club.example ', false, true);
select pg_temp.chk('board page: with it, the email is saved',
  pg_temp.card(:'MB_PRES') ->> 'email' = 'president@club.example');
select public.save_board_card(:'MB_PRES', 'president@club.example', false, false);
select pg_temp.fails('board page: an email has to look like one',
  format('select public.save_board_card(%L, ''nope'', false, true)', :'MB_PRES'), 'Enter an email');

-- While the page is off, only the board and admins see it.
select pg_temp.as_user(:'MB_PLAYER');
select pg_temp.chk('board page: players see nothing while it is off', public.board() is null);
select pg_temp.as_user(:'MB_PRES', 'aal1');
select pg_temp.chk('board page: someone on it does, to fill in their card', pg_temp.card(:'MB_TREAS') is not null);

-- Their own card, without two-step sign-in and with no box to check.
select public.save_board_card(:'MB_PRES', null, true, false);
select public.save_photo(:'MB_PRES', :'MB_JPEG', :'MB_JPEG', false);
select pg_temp.chk('board page: someone on the board changes their own card',
  pg_temp.card(:'MB_PRES') ->> 'pronouns' = 'they/them' and pg_temp.card(:'MB_PRES') -> 'email' = 'null'
    and pg_temp.card(:'MB_PRES') ->> 'photo_at' is not null and public.board_photo(:'MB_PRES') = :'MB_JPEG');
select pg_temp.chk('board page: their data download has it',
  public.my_data() ->> 'photo' = 'data:image/jpeg;base64,' || :'MB_JPEG');
select pg_temp.fails('board page: but not another card',
  format('select public.save_board_card(%L, null, false, true)', :'MB_TREAS'), 'only change your own');
select pg_temp.fails('board page: or another photo',
  format('select public.save_photo(%L, null, null, true)', :'MB_TREAS'), 'only change your own');
select pg_temp.fails('board page: or their own role',
  format('select public.admin_save_board_role(%L, ''Queen'')', :'MB_PRES'), 'Admins only');
select pg_temp.fails('board page: a photo has to be a JPEG',
  format('select public.save_photo(%L, ''iVBORw0KGgo='', %L, true)', :'MB_PRES', :'MB_JPEG'), 'couldn''t be read');
select pg_temp.fails('board page: a photo has to be readable',
  format('select public.save_photo(%L, ''%%%%'', %L, true)', :'MB_PRES', :'MB_JPEG'), 'couldn''t be read');
select pg_temp.fails('board page: a photo has a limit',
  format('select public.save_photo(%L, %L, %L, true)', :'MB_PRES', '/9j/' || repeat('A', 270000), :'MB_JPEG'),
  'too big');

-- On.
select pg_temp.as_user(:'MB_ADMIN');
select public.coach_set_features('{"board_page": true}');
select pg_temp.as_user(:'MB_PLAYER');
select pg_temp.chk('board page: on, any signed-in player sees it',
  pg_temp.card(:'MB_PRES') ->> 'pronouns' = 'they/them' and public.board_photo(:'MB_PRES') = :'MB_JPEG'
    and not pg_temp.card(:'MB_PRES') ? 'show_pronouns');
select pg_temp.fails('board page: nobody reads the table', 'select 1 from public.board_members', 'permission denied');
select pg_temp.fails('board page: a player on no card can''t change one',
  format('select public.save_board_card(%L, null, false, true)', :'MB_PLAYER'), 'isn''t on the board page');
select pg_temp.fails('board page: or remove one',
  format('select public.admin_remove_board_member(%L)', :'MB_PRES'), 'Admins only');
select pg_temp.fails('board page: or reorder it', 'select public.admin_order_board(''{}'')', 'Admins only');
select pg_temp.fails('board page: signed out, no list', 'select public.board()', 'permission denied', 'anon');
select pg_temp.fails('board page: signed out, no photos', format('select public.board_photo(%L)', :'MB_PRES'),
  'permission denied', 'anon');

-- New players: fewer than five practices.
select pg_temp.chk('board page: someone who has never been is new here', (public.board() ->> 'new_here')::boolean);
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  select ('f7600000-0000-0000-0001-00000000000' || n)::uuid, 'Board Pool', now() - n * interval '2 days',
    now() - n * interval '2 days' + interval '2 hours', 0 from generate_series(1, 5) n;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select ('f7600000-0000-0000-0001-00000000000' || n)::uuid, :'MB_PLAYER', 'field', 'confirmed', 'free'
  from generate_series(1, 4) n;
select pg_temp.chk('board page: after four practices they still are', (public.board() ->> 'new_here')::boolean);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values ('f7600000-0000-0000-0001-000000000005', :'MB_PLAYER', 'field', 'confirmed', 'free');
select pg_temp.chk('board page: after five they aren''t', not (public.board() ->> 'new_here')::boolean);

-- A blocked player sees no faces or emails.
insert into public.tiers (id, name, can_sign_up) values ('f7600000-0000-0000-0002-000000000001', 'MB blocked', false);
update public.profiles set tier_id = 'f7600000-0000-0000-0002-000000000001' where id = :'MB_PLAYER';
select pg_temp.chk('board page: a blocked player can''t see it',
  public.board() is null and public.board_photo(:'MB_PRES') is null);

-- Pronouns come from their details, so a change there changes the card, and emptying them takes them off.
update public.profiles set pronouns = 'she/they' where id = :'MB_PRES';
select pg_temp.as_user(:'MB_TREAS');
select pg_temp.chk('board page: new pronouns show at once', pg_temp.card(:'MB_PRES') ->> 'pronouns' = 'she/they');
update public.profiles set pronouns = 'Prefer not to answer' where id = :'MB_PRES';
select pg_temp.chk('board page: "Prefer not to answer" shows nothing', pg_temp.card(:'MB_PRES') -> 'pronouns' = 'null');

-- A photo an admin added goes when they do. One they added themselves stays on their account.
select public.save_photo(:'MB_TREAS', :'MB_JPEG', :'MB_JPEG', false);
select pg_temp.as_user(:'MB_ADMIN');
select public.admin_remove_board_member(:'MB_PRES');
select pg_temp.chk('board page: someone taken off keeps the photo they added themselves',
  not exists (select 1 from public.board_members where user_id = :'MB_PRES')
    and exists (select 1 from public.profile_photos where user_id = :'MB_PRES'));
select public.admin_save_board_role(:'MB_PRES', 'President');
select public.save_photo(:'MB_PRES', :'MB_JPEG', :'MB_JPEG', true);
select public.admin_remove_board_member(:'MB_PRES');
select pg_temp.chk('board page: but not one an admin added',
  not exists (select 1 from public.profile_photos where user_id = :'MB_PRES'));
update public.profiles set closed_at = now() where id = :'MB_TREAS';
select pg_temp.chk('board page: so does closing an account',
  not exists (select 1 from public.board_members where user_id = :'MB_TREAS')
    and not exists (select 1 from public.profile_photos where user_id = :'MB_TREAS'));
select pg_temp.chk('board page: the activity log says who was added and removed',
  (select count(*) from public.activity_log where action = 'board_page' and actor = :'MB_ADMIN') = 5);
select pg_temp.as_user('');
rollback;
