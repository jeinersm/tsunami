-- After practice, someone confirms who came (James, Dec 31). It replaces "End practice", which could be tapped while
-- people were still arriving. The person who led it and the admins are reminded for a week. Until someone answers, a
-- player who didn't check in still counts as having come: nothing marks a no-show by itself.
create table public.attendance_checks (
  practice_id uuid primary key references public.practices(id) on delete cascade,
  confirmed_at timestamptz not null default now()
);
comment on table public.attendance_checks is 'Practices where someone has confirmed who came and who was a no-show.';
alter table public.attendance_checks enable row level security;
revoke all on table public.attendance_checks from public, anon, authenticated;
grant all on table public.attendance_checks to service_role;

-- Practices that ended in the last week where someone with a spot didn't check in and nobody has said if they came.
-- `remind` is true for the person who led it and for admins. Anyone who can take attendance can answer.
create function public.staff_attendance_to_confirm()
returns table(practice_id uuid, starts_at timestamptz, missing integer, remind boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
    select p.id, p.starts_at, count(*)::integer,
      public.is_admin() or coalesce(p.lead_user_id = auth.uid(), false)
    from public.practices p join public.signups s on s.practice_id = p.id
    where p.ends_at <= now() and p.ends_at > now() - interval '7 days' and not p.cancelled and p.kind <> 'event'
      and s.status = 'confirmed' and s.checked_in_at is null and not s.no_show
      and not exists (select 1 from public.attendance_checks a where a.practice_id = p.id)
    group by p.id
    order by p.starts_at desc;
end;
$$;

-- Everyone who didn't check in is either in p_no_shows or was there. Someone who checked in meanwhile is left alone.
create function public.staff_confirm_attendance(p_practice uuid, p_no_shows uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  select * into pr from public.practices where id = p_practice for share;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was canceled.'; end if;
  if pr.ends_at > now() then raise exception 'You can confirm who came once practice ends.'; end if;
  update public.signups s set no_show = s.id = any (coalesce(p_no_shows, '{}'))
    where s.practice_id = pr.id and s.status = 'confirmed' and s.checked_in_at is null
      and s.no_show <> (s.id = any (coalesce(p_no_shows, '{}')));
  insert into public.attendance_checks (practice_id) values (pr.id) on conflict on constraint attendance_checks_pkey
    do update set confirmed_at = now();
end;
$$;

revoke all on function public.staff_attendance_to_confirm() from public, anon;
revoke all on function public.staff_confirm_attendance(uuid, uuid[]) from public, anon;
grant execute on function public.staff_attendance_to_confirm() to authenticated, service_role;
grant execute on function public.staff_confirm_attendance(uuid, uuid[]) to authenticated, service_role;
