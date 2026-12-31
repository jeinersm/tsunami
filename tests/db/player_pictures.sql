-- Avatars and photos: who can change them, and who can see them (20270107050000).
begin;
\set PP_ADMIN f7700000-0000-0000-0000-000000000001
\set PP_ONE f7700000-0000-0000-0000-000000000002
\set PP_TWO f7700000-0000-0000-0000-000000000003
\set PP_POOL f7700000-0000-0000-0001-000000000001
\set PP_JPEG '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=='
select pg_temp.acct(:'PP_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'PP_ONE', 'Robin', 'Reyes', date '1990-01-01');
select pg_temp.acct(:'PP_TWO', 'Sasha', 'Stone', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'PP_ADMIN';
create function pg_temp.sees(p_user uuid) returns boolean language sql as $f$
  select exists (select 1 from public.player_pictures(array[p_user]) x where x.thumb is not null) $f$;
grant execute on function pg_temp.sees(uuid) to authenticated;

select pg_temp.as_user(:'PP_ONE');
select public.set_my_avatar('102341');
select public.save_photo(:'PP_ONE', :'PP_JPEG', :'PP_JPEG', false);
select pg_temp.chk('pictures: a player sets their own avatar and photo',
  (select avatar = '102341' and thumb = :'PP_JPEG' and photo_at is not null
    from public.player_pictures(array[:'PP_ONE']::uuid[])) and public.board_photo(:'PP_ONE') = :'PP_JPEG');
select pg_temp.chk('pictures: their data download has both',
  public.my_data() ->> 'photo' = 'data:image/jpeg;base64,' || :'PP_JPEG'
    and public.my_data() -> 'profile' ->> 'avatar' = '102341');
select pg_temp.fails('pictures: an avatar is six letters or digits', 'select public.set_my_avatar(''<img>'')',
  'Pick an avatar');
select pg_temp.fails('pictures: the small photo has to be a JPEG too',
  format('select public.save_photo(%L, %L, ''iVBORw0KGgo='', false)', :'PP_ONE', :'PP_JPEG'), 'couldn''t be read');
select pg_temp.fails('pictures: and has to be there',
  format('select public.save_photo(%L, %L, null, false)', :'PP_ONE', :'PP_JPEG'), 'couldn''t be read');

-- Only where their name shows.
update public.settings set roster_names = 'signed_in';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'PP_POOL', 'Picture Pool', now() + interval '1 day', now() + interval '1 day 2 hours', 0);
select pg_temp.as_user(:'PP_TWO');
select pg_temp.chk('pictures: another player can''t see it while they''re on no roster',
  not pg_temp.sees(:'PP_ONE') and public.board_photo(:'PP_ONE') is null);
select pg_temp.fails('pictures: or change it',
  format('select public.save_photo(%L, null, null, true)', :'PP_ONE'), 'only change your own');
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'PP_POOL', :'PP_ONE', 'field', 'confirmed', 'free');
select pg_temp.chk('pictures: they see it once they can see the name on a roster', pg_temp.sees(:'PP_ONE'));
update public.settings set roster_names = 'numbers';
select pg_temp.chk('pictures: not when names are hidden', not pg_temp.sees(:'PP_ONE'));
select pg_temp.fails('pictures: signed out, none',
  format('select * from public.player_pictures(array[%L]::uuid[])', :'PP_ONE'), 'permission denied', 'anon');
select pg_temp.fails('pictures: only an admin takes a photo down',
  format('select public.admin_remove_photo(%L)', :'PP_ONE'), 'Admins only');

select pg_temp.as_user(:'PP_ADMIN');
select pg_temp.chk('pictures: an admin sees it', pg_temp.sees(:'PP_ONE'));
select public.admin_remove_photo(:'PP_ONE');
select pg_temp.chk('pictures: an admin takes a photo down, and the avatar stays',
  (select thumb is null and avatar = '102341' from public.player_pictures(array[:'PP_ONE']::uuid[]))
    and (select count(*) from public.activity_log where action = 'photo_removed' and actor = :'PP_ADMIN') = 1);
select pg_temp.as_user(:'PP_ONE');
select public.save_photo(:'PP_ONE', :'PP_JPEG', :'PP_JPEG', false);
select public.save_photo(:'PP_ONE', null, null, false);
select pg_temp.chk('pictures: removing your photo deletes it',
  not exists (select 1 from public.profile_photos where user_id = :'PP_ONE'));
select public.save_photo(:'PP_ONE', :'PP_JPEG', :'PP_JPEG', false);
update public.profiles set closed_at = now() where id = :'PP_ONE';
select pg_temp.chk('pictures: so does closing the account',
  not exists (select 1 from public.profile_photos where user_id = :'PP_ONE')
    and (select avatar is null from public.profiles where id = :'PP_ONE'));
select pg_temp.as_user('');
rollback;
