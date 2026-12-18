-- Staff added by email before they have an account. An admin enters an email and a level (admin or coach); the level is
-- applied when someone signs up with that email and confirms it, never before (a confirmed email proves they own it, as
-- coach_set_role requires since 017). The entry is used up then. If the account already exists and is confirmed, the
-- level is applied straight away. An entry never lowers anyone's level.

create table if not exists public.staff_invites (
  email text primary key check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.app_role not null check (role in ('admin', 'coach')),
  invited_by uuid,                    -- no foreign key, like the activity log: the entry outlives the admin who made it
  created_at timestamptz not null default now()
);
alter table public.staff_invites enable row level security;   -- no policies: admins use the functions below
revoke all on public.staff_invites from anon, authenticated;

create or replace function public.staff_rank(r public.app_role) returns int
language sql immutable set search_path = public as $$
  select case r when 'admin' then 2 when 'coach' then 1 else 0 end;
$$;

-- Returns 'applied' when a confirmed account already had that email, or 'waiting' until someone signs up with it.
create or replace function public.coach_invite_staff(p_email text, p_role public.app_role) returns text
language plpgsql security definer set search_path = public as $$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_role is null or p_role not in ('admin', 'coach') then raise exception 'Choose admin or coach.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter an email address.'; end if;
  if exists (select 1 from auth.users u where lower(u.email) = e and u.email_confirmed_at is not null) then
    if exists (select 1 from auth.users u join public.profiles p on p.id = u.id
               where lower(u.email) = e and u.email_confirmed_at is not null and public.staff_rank(p.role) >= public.staff_rank(p_role)) then
      raise exception 'They already have this access or more. To change it, open them on the Members tab.';
    end if;
    perform public.coach_set_role(e, p_role);
    delete from public.staff_invites where email = e;
    return 'applied';
  end if;
  insert into public.staff_invites (email, role, invited_by) values (e, p_role, auth.uid())
    on conflict (email) do update set role = excluded.role, invited_by = excluded.invited_by, created_at = now();
  perform public.log_action(auth.uid(), 'role', null, null,
    'Added ' || e || ' as ' || case p_role when 'admin' then 'an admin' else 'a coach (attendance only)' end || ' once they sign up');
  return 'waiting';
end;
$$;

create or replace function public.coach_cancel_staff_invite(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.staff_invites where email = e;
  if found then
    perform public.log_action(auth.uid(), 'role', null, null, 'Cancelled staff access waiting for ' || e);
  end if;
end;
$$;

create or replace function public.coach_staff_invites()
returns table (email text, role public.app_role, invited_by_name text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select i.email, i.role, case when i.invited_by is null then '' else public.person_name(i.invited_by) end, i.created_at
    from public.staff_invites i order by i.created_at;
end;
$$;

-- On sign-up and on email confirmation. Named to run after the TeamUp connection (zz_teamup_auto_link), which fills in
-- the name the activity log shows. The admin who added the email is recorded as the one who gave the access.
create or replace function public.on_auth_user_staff_invite() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv public.staff_invites; cur public.app_role;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then return null; end if;
  select * into inv from public.staff_invites where email = lower(btrim(new.email));
  if not found then return null; end if;
  select role into cur from public.profiles where id = new.id;
  if not found then return null; end if;
  if public.staff_rank(inv.role) > public.staff_rank(cur) then
    perform public.set_actor(inv.invited_by);
    update public.profiles set role = inv.role where id = new.id;
    perform public.set_actor(null);
  end if;
  delete from public.staff_invites where email = inv.email;
  return null;
exception when others then
  raise warning 'Staff access waiting for this email was not applied for %: %', new.id, sqlerrm;
  return null;
end;
$$;
drop trigger if exists zzz_staff_invite on auth.users;
create trigger zzz_staff_invite after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public.on_auth_user_staff_invite();

revoke execute on function public.coach_invite_staff(text, public.app_role), public.coach_cancel_staff_invite(text),
  public.coach_staff_invites(), public.on_auth_user_staff_invite(), public.staff_rank(public.app_role) from public, anon;
grant execute on function public.coach_invite_staff(text, public.app_role), public.coach_cancel_staff_invite(text),
  public.coach_staff_invites() to authenticated;
