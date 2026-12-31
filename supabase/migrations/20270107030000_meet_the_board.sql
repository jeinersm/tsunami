-- Meet the board: a page for signed-in players with each board member's name and role, and the photo, pronouns and
-- email they have agreed to show. Off until an admin turns it on in Setup, Features. Until then only admins and the
-- people on it can open it, so it can be filled in first.
--
-- The photo belongs to the person's account (profile_photos), not to a storage bucket: no address opens it, only
-- board_photo() gives it out. When someone leaves the board or closes their account, it is deleted in the same step.
create table public.profile_photos (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  photo bytea not null constraint profile_photos_photo_check
    check (octet_length(photo) <= 200000 and substring(photo from 1 for 3) = '\xffd8ff'::bytea),
  photo_at timestamptz not null default clock_timestamp(),
  added_by uuid references public.profiles(id) on delete set null
);
comment on table public.profile_photos is
  'A small square JPEG of a person, added by them, or by an admin once they agreed.';
alter table public.profile_photos enable row level security;
revoke all on public.profile_photos from public, anon, authenticated;
grant all on public.profile_photos to service_role;
create index profile_photos_added_by_idx on public.profile_photos (added_by);

create table public.board_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null constraint board_members_role_check check (char_length(btrim(role)) between 1 and 60),
  place integer not null,
  email text constraint board_members_email_check
    check (char_length(email) <= 200 and email ~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$'),
  show_pronouns boolean not null default false,
  added_at timestamptz not null default now()
);
comment on table public.board_members is
  'The Meet the board page. Names, pronouns and photos come from the account. All but the role show by choice.';
alter table public.board_members enable row level security;
revoke all on public.board_members from public, anon, authenticated;
grant all on public.board_members to service_role;

-- Added to whatever the function holds now, so switches added by other migrations stay.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure); ending text := $x$}'::jsonb$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "board_page": false' || ending);
end;
$do$;

-- Signed-in players, once the page is on. A blocked player can't see it, as with who is going to a practice.
create function public.can_see_board() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.board_members b where b.user_id = auth.uid())
    or (public.feature_enabled('board_page') and not public.is_suspended(auth.uid())
      and exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null))
$$;

create function public.board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
      select jsonb_agg(jsonb_build_object('id', b.user_id, 'name', public.feedback_name(b.user_id), 'role', b.role,
        'email', b.email, 'photo_at', f.photo_at,
        'pronouns', case when b.show_pronouns and coalesce(btrim(p.pronouns), '') not in ('', 'Prefer not to answer')
          then p.pronouns end)
        -- For the form: whoever can change the card also needs to know what is chosen.
        || case when admin or b.user_id = me then jsonb_build_object('show_pronouns', b.show_pronouns) else '{}' end
        order by b.place, b.added_at, b.user_id)
      from public.board_members b join public.profiles p on p.id = b.user_id
        left join public.profile_photos f on f.user_id = b.user_id
      where p.closed_at is null), '[]'::jsonb));
end;
$$;

-- One photo, as base64. The page asks for each one by itself, so a slow phone shows names first.
create function public.board_photo(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select translate(encode(f.photo, 'base64'), E'\n', '')
  from public.board_members b join public.profile_photos f on f.user_id = b.user_id
  where auth.uid() is not null and b.user_id = p_user and public.can_see_board()
$$;

create function public.admin_save_board_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare title text := btrim(coalesce(p_role, '')); fresh boolean;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if title = '' then raise exception 'Enter their role on the board.'; end if;
  if char_length(title) > 60 then raise exception 'Use up to 60 characters for the role.'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then
    raise exception 'That account was not found.';
  end if;
  insert into public.board_members as b (user_id, role, place)
    values (p_user, title, coalesce((select max(m.place) from public.board_members m), 0) + 1)
    on conflict (user_id) do update set role = excluded.role
    returning b.xmax = 0 into fresh;
  if fresh then
    perform public.log_action(auth.uid(), 'board_page', p_user, null,
      public.person_name(p_user) || ' added to Meet the board as ' || title);
  end if;
end;
$$;

create function public.admin_remove_board_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.board_members b where b.user_id = p_user;
  if found then
    delete from public.profile_photos f where f.user_id = p_user;
    perform public.log_action(auth.uid(), 'board_page', p_user, null,
      public.person_name(p_user) || ' removed from Meet the board');
  end if;
end;
$$;

create function public.admin_order_board(p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.board_members b set place = x.n
    from unnest(p_users) with ordinality x(id, n) where b.user_id = x.id;
end;
$$;

-- Who may change a card: the person on it, or an admin they have said yes to.
create function public.check_board_card(p_user uuid, p_adds boolean, p_said_yes boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_user is distinct from auth.uid() and not public.is_admin() then
    raise exception 'You can only change your own card.';
  end if;
  if not exists (select 1 from public.board_members b where b.user_id = p_user) then
    raise exception 'That person isn''t on the board page.';
  end if;
  if p_adds and p_user <> auth.uid() and p_said_yes is not true then
    raise exception 'Ask them first, then check the box that says they agreed.';
  end if;
end;
$$;

create function public.save_board_card(p_user uuid, p_email text, p_show_pronouns boolean, p_said_yes boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare address text := nullif(lower(btrim(coalesce(p_email, ''))), ''); old public.board_members;
begin
  select * into old from public.board_members b where b.user_id = p_user for update;
  perform public.check_board_card(p_user, (address is not null and address is distinct from old.email)
    or (p_show_pronouns is true and not coalesce(old.show_pronouns, false)), p_said_yes);
  if address !~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$' or char_length(address) > 200 then
    raise exception 'Enter an email address.';
  end if;
  update public.board_members b set email = address, show_pronouns = coalesce(p_show_pronouns, false)
    where b.user_id = p_user;
end;
$$;

-- p_photo is a JPEG as base64, already cut to a small square by the browser. Empty takes the photo away.
create function public.save_board_photo(p_user uuid, p_photo text, p_said_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare picture bytea;
begin
  perform public.check_board_card(p_user, p_photo is not null, p_said_yes);
  if char_length(p_photo) > 270000 then raise exception 'That photo is too big. Try another one.'; end if;
  begin
    picture := decode(p_photo, 'base64');
  exception when invalid_parameter_value then
    raise exception 'That photo couldn''t be read. Try another one.';
  end;
  if octet_length(picture) > 200000 then raise exception 'That photo is too big. Try another one.'; end if;
  if picture is not null and substring(picture from 1 for 3) is distinct from '\xffd8ff'::bytea then
    raise exception 'That photo couldn''t be read. Try another one.';
  end if;
  delete from public.profile_photos f where f.user_id = p_user;
  if picture is not null then
    insert into public.profile_photos (user_id, photo, added_by) values (p_user, picture, auth.uid());
  end if;
end;
$$;

-- Closing an account takes the person off the page, photo included.
create function public.forget_closed_board_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.board_members where user_id = new.id;
  delete from public.profile_photos where user_id = new.id;
  return new;
end;
$$;
create trigger forget_closed_board_member after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_board_member();

revoke all on function public.can_see_board(), public.board(), public.board_photo(uuid),
  public.admin_save_board_role(uuid, text), public.admin_remove_board_member(uuid), public.admin_order_board(uuid[]),
  public.check_board_card(uuid, boolean, boolean), public.save_board_card(uuid, text, boolean, boolean),
  public.save_board_photo(uuid, text, boolean), public.forget_closed_board_member()
  from public, anon, authenticated;
grant execute on function public.board(), public.board_photo(uuid), public.admin_save_board_role(uuid, text),
  public.admin_remove_board_member(uuid), public.admin_order_board(uuid[]),
  public.save_board_card(uuid, text, boolean, boolean), public.save_board_photo(uuid, text, boolean) to authenticated;

-- A person's download of their data has their photo and their card.
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$    'club_records', public.my_club_records(),$sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, part, part || $sql$
    'photo', (select 'data:image/jpeg;base64,' || translate(encode(f.photo, 'base64'), E'\n', '')
      from public.profile_photos f where f.user_id = me),
    'board_page', (select jsonb_build_object('role', b.role, 'email', b.email, 'pronouns_shown', b.show_pronouns)
      from public.board_members b where b.user_id = me),$sql$);
end;
$do$;
