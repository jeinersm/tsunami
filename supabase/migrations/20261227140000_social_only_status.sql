alter table public.profiles
  add column member_status text not null default 'active'
  check (member_status in ('active', 'break', 'social_only'));
grant select (member_status) on public.profiles to authenticated;

create function public.set_my_member_status(p_status text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_status is null or p_status not in ('active', 'break', 'social_only') then
    raise exception 'Choose a valid playing status.';
  end if;
  update public.profiles set member_status = p_status where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Account unavailable.'; end if;
  return p_status;
end;
$$;
revoke all on function public.set_my_member_status(text) from public, anon;
grant execute on function public.set_my_member_status(text) to authenticated;

-- close_account() sets closed_at during its privacy scrub. Reset the preference at that same write.
create function public.reset_closed_member_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.member_status := 'active';
  return new;
end;
$$;
revoke all on function public.reset_closed_member_status() from public, anon, authenticated;
create trigger reset_closed_member_status before update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.reset_closed_member_status();
alter table public.profiles add constraint profiles_closed_member_status_reset
  check (closed_at is null or member_status = 'active');
