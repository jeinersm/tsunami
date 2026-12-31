-- ---- Fixes from the seventh bug hunt (20270107090000) ----
begin;
\set SH_ADMIN f7900000-0000-0000-0000-000000000001
\set SH_ONE f7900000-0000-0000-0000-000000000002
\set SH_TWO f7900000-0000-0000-0000-000000000003
\set SH_OLD f7900000-0000-0000-0001-000000000001
\set SH_NOW f7900000-0000-0000-0001-000000000002
\set SH_JPEG '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=='
select pg_temp.acct(:'SH_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'SH_ONE', 'Robin', 'Reyes', date '1990-01-01');
select pg_temp.acct(:'SH_TWO', 'Nell', 'New', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'SH_ADMIN';
update public.settings set roster_names = 'numbers', features = features || '{"board_page": true}';
create function pg_temp.sh_sees() returns boolean language sql as $f$
  select public.board_photo('f7900000-0000-0000-0000-000000000002') is not null
    or exists (select 1 from public.player_pictures(array['f7900000-0000-0000-0000-000000000002']::uuid[])
      where thumb is not null or photo_at is not null)
    or jsonb_path_exists(public.board(),
      '$.members[*] ? (@.id == "f7900000-0000-0000-0000-000000000002" && @.photo_at != null)') $f$;
grant execute on function pg_temp.sh_sees() to authenticated;

select pg_temp.as_user(:'SH_ONE');
select public.set_my_avatar('102341');
select public.save_photo(:'SH_ONE', :'SH_JPEG', :'SH_JPEG', false);
select pg_temp.as_user(:'SH_ADMIN');
select public.admin_save_board_role(:'SH_ONE', 'Treasurer');
select pg_temp.as_user(:'SH_TWO');
select pg_temp.chk('seventh hunt: joining the board page doesn''t show a photo they had before', not pg_temp.sh_sees());
select pg_temp.chk('seventh hunt: ...their avatar does show',
  (select avatar = '102341' from public.player_pictures(array[:'SH_ONE']::uuid[])));
select pg_temp.as_user(:'SH_ONE');
select pg_temp.chk('seventh hunt: ...they still have it themselves', public.board_photo(:'SH_ONE') = :'SH_JPEG'
  and (select thumb = :'SH_JPEG' from public.player_pictures(array[:'SH_ONE']::uuid[])));
select public.save_photo(:'SH_ONE', :'SH_JPEG', :'SH_JPEG', false);
select pg_temp.as_user(:'SH_TWO');
select pg_temp.chk('seventh hunt: a photo they add once they''re on the page shows', pg_temp.sh_sees());

-- A second card, still waiting for the email this account moves to.
reset role;
insert into public.board_invites (first_name, last_name, join_email, role, place, email, added_by)
  values ('Robin', 'Reyes', 'robin.new@x.com', 'Secretary', 90, 'treasurer@club.example', :'SH_ADMIN');
select public.connect_board_invite(:'SH_ONE', 'robin.new@x.com');
select pg_temp.chk('seventh hunt: a waiting card gives its email to the card they already have',
  (select role = 'Treasurer' and email = 'treasurer@club.example' from public.board_members where user_id = :'SH_ONE'));

insert into public.team_news (title, body, expires_on, newsletter)
  values ('Seventh letter', 'Names of teammates.', public.pacific_today() + 3, true);
select pg_temp.as_user(:'SH_TWO');
select pg_temp.chk('seventh hunt: a newsletter stays out of Team news',
  not jsonb_path_exists(public.team_news_feed(), '$[*] ? (@.title == "Seventh letter")'));

-- Two players who have been checked in before. Only one of them joined through a first spot.
reset role;
update public.profiles set first_spot_at = now() - interval '20 days', new_player = null where id = :'SH_ONE';
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'SH_OLD', 'Seventh Pool', now() - interval '9 days', now() - interval '9 days' + interval '2 hours', 0),
  (:'SH_NOW', 'Seventh Pool', now() - interval '5 minutes', now() + interval '2 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'SH_OLD', :'SH_ONE', 'field', 'confirmed', 'free'), (:'SH_NOW', :'SH_ONE', 'field', 'confirmed', 'free');
insert into public.agreements (kind, version, title, body, counts_from)
  select 'code_of_conduct', v, 'New words', 'Text', v from (select coalesce(max(version), 0) + 1 as v
    from public.agreements where kind = 'code_of_conduct') x;
select pg_temp.chk('seventh hunt: a held first spot nobody checked in still needs everything',
  public.water_needs(:'SH_ONE', current_date) @> array['code_of_conduct']);
update public.signups set checked_in_at = now() - interval '9 days'
  where practice_id = :'SH_OLD' and user_id = :'SH_ONE';
select id as sh_signup from public.signups where practice_id = :'SH_NOW' and user_id = :'SH_ONE' \gset
select pg_temp.as_user(:'SH_ADMIN');
select pg_temp.chk('seventh hunt: a new code of conduct doesn''t stop someone who has been in the water',
  public.water_needs(:'SH_ONE', current_date) = '{}' and public.staff_check_in(:'sh_signup', true) is not null);
select pg_temp.as_user('');
rollback;
