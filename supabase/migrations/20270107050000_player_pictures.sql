-- A picture beside every player's name: a drawn avatar (site/avatar.js), and a photo of themselves if they add one.
-- They keep the avatar either way, and the app shows both.
-- Whoever can see a person's name on a roster or the board page can see their picture, and nobody else.
alter table public.profiles add column avatar text constraint profiles_avatar_check
  check (avatar ~ '^[0-9a-z]{6}$');
comment on column public.profiles.avatar is
  'The avatar they picked: one letter or digit for each part. Empty until then: the app draws one from the account ID.';

-- Closing an account clears it. The photo goes with forget_closed_board_member().
create function public.forget_closed_avatar() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.closed_at is not null then new.avatar := null; end if;
  return new;
end;
$$;
create trigger forget_closed_avatar before update of closed_at on public.profiles
  for each row execute function public.forget_closed_avatar();

-- The photo again, small enough for a roster to load many at once.
alter table public.profile_photos add column thumb bytea constraint profile_photos_thumb_check
  check (octet_length(thumb) <= 20000 and substring(thumb from 1 for 3) = '\xffd8ff'::bytea);

create function public.set_my_avatar(p_avatar text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_avatar is null or p_avatar !~ '^[0-9a-z]{6}$' then raise exception 'Pick an avatar first.'; end if;
  update public.profiles p set avatar = p_avatar where p.id = auth.uid() and p.closed_at is null;
  if not found then raise exception 'That account was not found.'; end if;
end;
$$;

-- The picked avatars and small photos of the people asked about. It leaves out anyone whose name the caller can't see,
-- and anyone who has picked nothing. The rules for names are in practice_roster, tournament_rosters and board.
create function public.player_pictures(p_users uuid[])
returns table (user_id uuid, avatar text, thumb text, photo_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := auth.uid(); access text; board boolean;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if cardinality(p_users) > 500 then raise exception 'Ask for up to 500 people at a time.'; end if;
  access := public.roster_access();
  board := public.can_see_board();
  return query
    select p.id, p.avatar, translate(encode(f.thumb, 'base64'), E'\n', ''), f.photo_at
    from public.profiles p left join public.profile_photos f on f.user_id = p.id
    where p.id = any(p_users) and p.closed_at is null and (p.avatar is not null or f.thumb is not null)
      and (p.id = me or access = 'staff'
        or (board and exists (select 1 from public.board_members b where b.user_id = p.id))
        or p.id in (select r.user_id from public.practice_roster r where r.user_id = any(p_users))
        or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
          where tp.user_id = p.id and tp.status = 'spot' and t.ends_on >= public.pacific_today()
            and (access = 'all' or (access = 'going' and exists (select 1 from public.tournament_players mine
              where mine.tournament_id = t.id and mine.user_id = me and mine.status = 'spot')))));
end;
$$;

-- Your own photo at full size, and the board's.
create or replace function public.board_photo(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select translate(encode(f.photo, 'base64'), E'\n', '') from public.profile_photos f
  where auth.uid() is not null and f.user_id = p_user and (p_user = auth.uid()
    or (public.can_see_board() and exists (select 1 from public.board_members b where b.user_id = p_user)))
$$;

-- Replaces save_board_photo: anyone can save their own photo now. Each picture is a JPEG as base64, already cut to a
-- square by the browser. Empty takes the photo away.
drop function public.save_board_photo(uuid, text, boolean);
create function public.save_photo(p_user uuid, p_photo text, p_thumb text, p_said_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare picture bytea; small bytea;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_user is distinct from auth.uid() then
    perform public.check_board_card(p_user, p_photo is not null, p_said_yes);
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then
    raise exception 'That account was not found.';
  end if;
  if p_photo is null then
    delete from public.profile_photos f where f.user_id = p_user;
    return;
  end if;
  if char_length(p_photo) > 270000 or char_length(p_thumb) > 27000 then
    raise exception 'That photo is too big. Try another one.';
  end if;
  begin
    picture := decode(p_photo, 'base64');
    small := decode(p_thumb, 'base64');
  exception when invalid_parameter_value then
    raise exception 'That photo couldn''t be read. Try another one.';
  end;
  if octet_length(picture) > 200000 or octet_length(small) > 20000 then
    raise exception 'That photo is too big. Try another one.';
  end if;
  if substring(picture from 1 for 3) is distinct from '\xffd8ff'::bytea
      or substring(small from 1 for 3) is distinct from '\xffd8ff'::bytea then
    raise exception 'That photo couldn''t be read. Try another one.';
  end if;
  insert into public.profile_photos as f (user_id, photo, thumb, added_by) values (p_user, picture, small, auth.uid())
    on conflict (user_id) do update set photo = excluded.photo, thumb = excluded.thumb,
      added_by = excluded.added_by, photo_at = clock_timestamp();
end;
$$;

-- An admin can take a photo down from any account.
create function public.admin_remove_photo(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.profile_photos f where f.user_id = p_user;
  if not found then raise exception 'They have no photo.'; end if;
  perform public.log_action(auth.uid(), 'photo_removed', p_user, null,
    public.person_name(p_user) || '''s photo removed');
end;
$$;

-- Leaving the board deletes a photo an admin added for the page. One they added themselves is theirs to keep.
create or replace function public.admin_remove_board_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.board_members b where b.user_id = p_user;
  if found then
    delete from public.profile_photos f where f.user_id = p_user and f.added_by is distinct from p_user;
    perform public.log_action(auth.uid(), 'board_page', p_user, null,
      public.person_name(p_user) || ' removed from Meet the board');
  end if;
end;
$$;

revoke all on function public.forget_closed_avatar(), public.set_my_avatar(text), public.player_pictures(uuid[]),
  public.save_photo(uuid, text, text, boolean), public.admin_remove_photo(uuid) from public, anon, authenticated;
grant execute on function public.set_my_avatar(text), public.player_pictures(uuid[]),
  public.save_photo(uuid, text, text, boolean), public.admin_remove_photo(uuid) to authenticated;

-- Tournament rosters give players each person's account ID, as practice rosters do, so the app can show the picture.
do $do$
declare
  source text := pg_get_functiondef('public.tournament_rosters()'::regprocedure);
  part constant text := $sql$else jsonb_build_object(
          'name', coalesce($sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The names on tournament rosters were not found.'; end if;
  execute replace(source, part, $sql$else jsonb_build_object(
          'user_id', p.user_id, 'name', coalesce($sql$);
end;
$do$;
