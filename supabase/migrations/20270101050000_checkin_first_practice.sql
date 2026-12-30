-- Staff-only list of players on a practice's roster who have never been to a practice before.
-- Kept separate from staff_roster() so open PRs touching rosters do not conflict.
-- Follows the first-practice rules in 20261230020500_first_practice.sql: TeamUp history and TeamUp
-- memberships count as having been before, and a prior no-show does not.
create or replace function public.staff_first_practice_players(p_practice uuid)
returns table (user_id uuid)
language plpgsql stable security definer
set search_path to 'public'
as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select distinct s.user_id
  from public.signups s
  where s.practice_id = p_practice
    and s.status in ('pending', 'confirmed', 'waitlist')
    and coalesce(public.dropin_exempt(s.user_id), '') not in ('staff', 'lifted')
    and not exists (
      select 1 from public.memberships m
      where m.user_id = s.user_id and m.source = 'teamup'
    )
    and not exists (
      select 1 from public.signups s2
      join public.practices pr on pr.id = s2.practice_id
      where s2.user_id = s.user_id and s2.practice_id <> p_practice
        and s2.status = 'confirmed' and not s2.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= now()
    )
    and not exists (
      select 1 from jsonb_array_elements(
        teamup.history_parts(
          coalesce((select array_agg(c.email) from teamup.customers c
            where c.linked_user = s.user_id and c.email is not null), '{}'),
          s.user_id
        ) -> 'sessions'
      ) x
      where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= now()
    );
end;
$$;

revoke all on function public.staff_first_practice_players(uuid) from public, anon;
grant execute on function public.staff_first_practice_players(uuid) to authenticated;
