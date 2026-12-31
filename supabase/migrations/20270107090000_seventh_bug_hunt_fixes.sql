-- Fixes from the seventh bug hunt.
-- 1. A photo someone adds to their account shows on Meet the board only once they, or an admin with their yes, add one
--    while they're on that page.
alter table public.board_members add column show_photo boolean not null default false;
comment on column public.board_members.show_photo is
  'Whether their photo shows on Meet the board. A photo saved while they are on the page turns it on.';
update public.board_members b set show_photo = true
  from public.profile_photos f where f.user_id = b.user_id and f.photo_at >= b.added_at;

create or replace function public.board()
  returns jsonb language plpgsql stable security definer set search_path = ''
  as $$
declare me uuid := auth.uid(); admin boolean := public.is_admin(); been integer;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_board() then return null; end if;
  select (select count(*) from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = me and s.status = 'confirmed' and not s.no_show and not pr.cancelled and pr.kind <> 'event'
        and pr.ends_at <= now())
    + (select count(*) from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email)
        from teamup.customers c where c.linked_user = me and c.email is not null), '{}'), me) -> 'sessions') x
      where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= now()) into been;
  return jsonb_build_object(
    -- Fewer than five practices: the Practices page shows them the board's faces.
    'new_here', been < 5,
    'members', coalesce((
      select jsonb_agg(x.card order by x.place, x.added_at, x.id) from (
        select b.place, b.added_at, b.user_id as id, jsonb_build_object('id', b.user_id,
          'name', public.feedback_name(b.user_id), 'role', b.role, 'email', b.email,
          'photo_at', case when b.show_photo then f.photo_at end,
          'pronouns', case when b.show_pronouns and coalesce(btrim(p.pronouns), '') not in ('', 'Prefer not to answer')
            then p.pronouns end)
          -- For the form: whoever can change the card also needs to know what is chosen.
          || case when admin or b.user_id = me then jsonb_build_object('show_pronouns', b.show_pronouns) else '{}' end
          as card
        from public.board_members b join public.profiles p on p.id = b.user_id
          left join public.profile_photos f on f.user_id = b.user_id
        where p.closed_at is null
        union all
        select i.place, i.added_at, i.id, jsonb_build_object('id', i.id,
          'name', i.first_name || ' ' || left(i.last_name, 1) || '.', 'role', i.role, 'email', i.email,
          'photo_at', null, 'pronouns', null)
          -- The email they'll join with is private, and only admins need to know there is no account yet.
          || case when admin then jsonb_build_object('waiting', jsonb_build_object('first', i.first_name,
            'last', i.last_name, 'email', i.join_email)) else '{}' end
        from public.board_invites i) x), '[]'::jsonb));
end;
$$;

create or replace function public.board_photo(p_user uuid)
  returns text language sql stable security definer set search_path = ''
  as $$
  select translate(encode(f.photo, 'base64'), E'\n', '') from public.profile_photos f
  where auth.uid() is not null and f.user_id = p_user and (p_user = auth.uid()
    or (public.can_see_board() and exists (select 1 from public.board_members b
      where b.user_id = p_user and b.show_photo)))
$$;

create or replace function public.player_pictures(p_users uuid[])
  returns table(user_id uuid, avatar text, thumb text, photo_at timestamptz)
  language plpgsql stable security definer set search_path = ''
  as $$
#variable_conflict use_column
declare me uuid := auth.uid(); access text; board boolean;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if cardinality(p_users) > 500 then raise exception 'Ask for up to 500 people at a time.'; end if;
  access := public.roster_access();
  board := public.can_see_board();
  return query
    select x.id, x.avatar, case when x.named or b.show_photo then translate(encode(f.thumb, 'base64'), E'\n', '') end,
      case when x.named or b.show_photo then f.photo_at end
    from (select p.id, p.avatar, (p.id = me or access = 'staff'
        or p.id in (select r.user_id from public.practice_roster r where r.user_id = any(p_users))
        or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
          where tp.user_id = p.id and tp.status = 'spot' and t.ends_on >= public.pacific_today()
            and (access = 'all' or (access = 'going' and exists (select 1 from public.tournament_players mine
              where mine.tournament_id = t.id and mine.user_id = me and mine.status = 'spot'))))) as named
      from public.profiles p where p.id = any(p_users) and p.closed_at is null) x
    left join public.board_members b on b.user_id = x.id and board
    left join public.profile_photos f on f.user_id = x.id
    where (x.named and (x.avatar is not null or f.thumb is not null))
      or (b.user_id is not null and (x.avatar is not null or (b.show_photo and f.thumb is not null)));
end;
$$;

create or replace function public.save_photo(p_user uuid, p_photo text, p_thumb text, p_said_yes boolean)
  returns void language plpgsql security definer set search_path = ''
  as $$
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
  update public.board_members b set show_photo = true where b.user_id = p_user;
end;
$$;

-- 2. A waiting board card for someone who is already on the page: keep the email they agreed to show.
create or replace function public.connect_board_invite(p_user uuid, p_email text)
  returns boolean language plpgsql security definer set search_path = ''
  as $$
declare inv public.board_invites;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then return false; end if;
  delete from public.board_invites i where i.join_email = lower(btrim(p_email)) returning * into inv;
  if not found then return false; end if;
  insert into public.board_members (user_id, role, place, email) values (p_user, inv.role, inv.place, inv.email)
    on conflict (user_id) do update set email = coalesce(board_members.email, excluded.email);
  perform public.log_action(inv.added_by, 'board_page', p_user, null,
    public.person_name(p_user) || ' joined, and their Meet the board card connected to their account');
  return true;
end;
$$;

-- 3. A newsletter never shows in Team news, which has no pictures and is open to people who haven't been to a practice.
create or replace function public.team_news_feed()
  returns jsonb language plpgsql stable security definer set search_path = 'public'
  as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  pins boolean := public.feature_enabled('club_notices'); staff boolean := public.is_staff();
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'link_url', n.link_url,
      'link_label', n.link_label,
      'starts_on', case when n.starts_on > today then n.starts_on end,
      'expires_on', n.expires_on,
      'pinned', pins and n.pinned,
      'created_at', n.created_at
    ) order by (pins and n.pinned) desc, n.created_at desc, n.id desc)
    from public.team_news n
    where not n.newsletter and n.expires_on >= today and (staff or n.starts_on is null or n.starts_on <= today)
  ), '[]'::jsonb);
end;
$$;

-- 4. Someone who joined through a first spot, and has been checked in since, is checked in like everyone else. Until
--    now a new version of the code of conduct stopped them at the pool, and not players who joined another way.
create or replace function public.water_needs(p_user uuid, p_day date)
  returns text[] language plpgsql stable security definer set search_path = ''
  as $$
declare f public.profiles; missing text[]; is_new boolean; swam boolean;
begin
  select * into f from public.profiles where id = p_user;
  if f.id is null or f.role <> 'player' then return '{}'; end if;
  is_new := public.new_to_practice(p_user);
  -- A held spot can count as a practice before anyone checked them in, so the membership date is asked until they are.
  swam := not is_new and exists (select 1 from public.signups s
    where s.user_id = p_user and s.checked_in_at is not null);
  if not is_new and (swam or f.first_spot_at is null) then return '{}'; end if;
  missing := public.profile_missing(p_user);
  return array_remove(array[
    case when public.is_under_18(p_user) then 'age' end,
    case when exists (select 1 from public.current_agreements a where a.kind = 'code_of_conduct'
        and not public.agreement_done(p_user, a.kind)) then 'code_of_conduct' end,
    case when exists (select 1 from public.current_agreements a where a.kind = 'usa_water_polo'
        and not public.agreement_done(p_user, a.kind)) then 'usa_water_polo' end,
    case when exists (select 1 from unnest(missing) m where m like 'USA Water Polo%')
        or f.usaw_expires < p_day then 'membership' end,
    case when f.profile_confirmed_at is null
        or exists (select 1 from unnest(missing) m where m not like 'USA Water Polo%') then 'details' end
  ], null);
end;
$$;
