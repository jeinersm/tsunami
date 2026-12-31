-- Meet the board: a card can go up before the person has an account. When someone joins and confirms the email an admin
-- entered, the card connects to their account by itself and keeps its role, place and email.
create table public.board_invites (
  id uuid primary key default gen_random_uuid(),
  first_name text not null constraint board_invites_first_name_check
    check (char_length(btrim(first_name)) between 1 and 60),
  last_name text not null constraint board_invites_last_name_check
    check (char_length(btrim(last_name)) between 1 and 60),
  join_email text not null unique constraint board_invites_join_email_check
    check (char_length(join_email) <= 200 and join_email = lower(join_email)
      and join_email ~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$'),
  role text not null constraint board_invites_role_check check (char_length(btrim(role)) between 1 and 60),
  place integer not null,
  email text constraint board_invites_email_check
    check (char_length(email) <= 200 and email ~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$'),
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz not null default now()
);
comment on table public.board_invites is
  'Meet the board cards for people with no account yet. join_email is only for admins: it finds the account.';
alter table public.board_invites enable row level security;
revoke all on public.board_invites from public, anon, authenticated;
grant all on public.board_invites to service_role;
create index board_invites_added_by_idx on public.board_invites (added_by);

create function public.next_board_place() returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(max(x.place), 0) + 1
  from (select place from public.board_members union all select place from public.board_invites) x
$$;

-- Moves a waiting card to the account with that email. Only for an email someone has confirmed is theirs.
create function public.connect_board_invite(p_user uuid, p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare inv public.board_invites;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then return false; end if;
  delete from public.board_invites i where i.join_email = lower(btrim(p_email)) returning * into inv;
  if not found then return false; end if;
  insert into public.board_members (user_id, role, place, email) values (p_user, inv.role, inv.place, inv.email)
    on conflict (user_id) do nothing;
  perform public.log_action(inv.added_by, 'board_page', p_user, null,
    public.person_name(p_user) || ' joined, and their Meet the board card connected to their account');
  return true;
end;
$$;

-- A problem here must never stop someone from signing up.
create function public.on_auth_user_board_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then
    return null;
  end if;
  perform public.connect_board_invite(new.id, new.email);
  return null;
exception when others then
  raise warning 'The board card waiting for this email was not connected for %: %', new.id, sqlerrm;
  return null;
end;
$$;
create trigger zzzz_board_invite after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public.on_auth_user_board_invite();

-- p_id is empty for a new card. True means that person already has an account, so the card is connected now.
create function public.admin_save_board_invite(p_id uuid, p_first text, p_last text, p_join_email text, p_role text,
  p_email text, p_said_yes boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  first text := btrim(coalesce(p_first, '')); last text := btrim(coalesce(p_last, ''));
  title text := btrim(coalesce(p_role, '')); joins text := lower(btrim(coalesce(p_join_email, '')));
  address text := nullif(lower(btrim(coalesce(p_email, ''))), ''); old public.board_invites; account uuid;
  looks_right constant text := '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$';
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if first = '' or last = '' then raise exception 'Enter their first and last name.'; end if;
  if char_length(first) > 60 or char_length(last) > 60 then
    raise exception 'Use up to 60 characters for each name.';
  end if;
  if title = '' then raise exception 'Enter their role on the board.'; end if;
  if char_length(title) > 60 then raise exception 'Use up to 60 characters for the role.'; end if;
  if joins !~ looks_right or char_length(joins) > 200 then
    raise exception 'Enter the email they''ll join with.';
  end if;
  if address !~ looks_right or char_length(address) > 200 then raise exception 'Enter an email address.'; end if;
  if p_id is not null then
    select * into old from public.board_invites i where i.id = p_id for update;
    if not found then raise exception 'That card has changed. Reload the page and try again.'; end if;
  end if;
  if address is distinct from old.email and address is not null and p_said_yes is not true then
    raise exception 'Ask them first, then check the box that says they agreed.';
  end if;
  if exists (select 1 from public.board_invites i where i.join_email = joins and i.id is distinct from p_id) then
    raise exception 'Someone else on this page is waiting for that email.';
  end if;
  select u.id into account from auth.users u join public.profiles p on p.id = u.id
    where lower(u.email) = joins and u.email_confirmed_at is not null and p.closed_at is null limit 1;
  if account is not null and exists (select 1 from public.board_members b where b.user_id = account) then
    raise exception 'The person with that email is already on this page.';
  end if;
  if p_id is null then
    insert into public.board_invites (first_name, last_name, join_email, role, place, email, added_by)
      values (first, last, joins, title, public.next_board_place(), address, auth.uid());
    perform public.log_action(auth.uid(), 'board_page', null, null,
      first || ' ' || last || ' added to Meet the board as ' || title || ', before they have an account');
  else
    update public.board_invites i set first_name = first, last_name = last, join_email = joins, role = title,
      email = address where i.id = p_id;
  end if;
  return account is not null and public.connect_board_invite(account, joins);
end;
$$;

create or replace function public.board() returns jsonb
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
      select jsonb_agg(x.card order by x.place, x.added_at, x.id) from (
        select b.place, b.added_at, b.user_id as id, jsonb_build_object('id', b.user_id,
          'name', public.feedback_name(b.user_id), 'role', b.role, 'email', b.email, 'photo_at', f.photo_at,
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

create or replace function public.admin_save_board_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare title text := btrim(coalesce(p_role, '')); fresh boolean;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if title = '' then raise exception 'Enter their role on the board.'; end if;
  if char_length(title) > 60 then raise exception 'Use up to 60 characters for the role.'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then
    raise exception 'That account was not found.';
  end if;
  insert into public.board_members as b (user_id, role, place) values (p_user, title, public.next_board_place())
    on conflict (user_id) do update set role = excluded.role
    returning b.xmax = 0 into fresh;
  if fresh then
    perform public.log_action(auth.uid(), 'board_page', p_user, null,
      public.person_name(p_user) || ' added to Meet the board as ' || title);
  end if;
end;
$$;

create or replace function public.admin_remove_board_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare waiting text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.board_members b where b.user_id = p_user;
  if found then
    delete from public.profile_photos f where f.user_id = p_user and f.added_by is distinct from p_user;
    perform public.log_action(auth.uid(), 'board_page', p_user, null,
      public.person_name(p_user) || ' removed from Meet the board');
  end if;
  delete from public.board_invites i where i.id = p_user returning i.first_name || ' ' || i.last_name into waiting;
  if found then
    perform public.log_action(auth.uid(), 'board_page', null, null, waiting || ' removed from Meet the board');
  end if;
end;
$$;

create or replace function public.admin_order_board(p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.board_members b set place = x.n
    from unnest(p_users) with ordinality x(id, n) where b.user_id = x.id;
  update public.board_invites i set place = x.n
    from unnest(p_users) with ordinality x(id, n) where i.id = x.id;
end;
$$;

revoke all on function public.next_board_place(), public.connect_board_invite(uuid, text),
  public.on_auth_user_board_invite(), public.admin_save_board_invite(uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_save_board_invite(uuid, text, text, text, text, text, boolean) to authenticated;
