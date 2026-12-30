-- Drag names (James, Dec 29 2026): an optional name a player saves on their Account page. Teammates see it next to the
-- player's own name on practice rosters in the week of Splish, the club's drag show, and at no other time.
--  * profiles.drag_name. Players have no direct right to read or change the column: my_profile() gives them their own
--    and save_my_drag_name saves it. my_data() includes it, because it copies the whole profile.
--  * practice_roster gives it out only in that week, so the app can't show it early. Whoever may not see a player's
--    name on a roster (settings.roster_names) doesn't get this one either.
--  * The week is the one site/seasonal.js uses: from six days before a club event with "Splish" in its name until the
--    event ends, Pacific time, while Club events is on.
--  * Closing the account clears it.

alter table public.profiles add column drag_name text
  constraint profiles_drag_name_check check (drag_name = btrim(drag_name) and char_length(drag_name) between 1 and 40);
comment on column public.profiles.drag_name is
  'Optional. On practice rosters in the week of Splish only (null: none). Set by save_my_drag_name.';

create function public.save_my_drag_name(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare wanted text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(wanted) > 40 then raise exception 'Keep your drag name to 40 characters.'; end if;
  update public.profiles set drag_name = wanted where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Account not found.'; end if;
  return wanted;
end;
$$;
revoke execute on function public.save_my_drag_name(text) from public, anon;
grant execute on function public.save_my_drag_name(text) to authenticated;

create function public.forget_closed_drag_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.drag_name := null;
  return new;
end;
$$;
revoke execute on function public.forget_closed_drag_name() from public, anon, authenticated;
create trigger profiles_closed_drag_name before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_drag_name();

-- The same view as 20261229210000, with drag_name added at the end. It reads settings.features itself (Club events
-- starts off) because a view runs functions as the caller, and players can't call feature_enabled.
create or replace view public.practice_roster with (security_barrier = true) as
select r.practice_id, r.user_id, r.role, r.status, r.display_name, r.place, r.created_at,
  case when (select coalesce((st.features -> 'club_events')::boolean, false)
        from public.settings st where st.id = 1)
      and (select exists (select 1 from public.club_events e
      where e.title ilike '%splish%' and e.cancelled_at is null and e.ends_at > now()
        and (e.starts_at at time zone 'America/Los_Angeles')::date
          - (now() at time zone 'America/Los_Angeles')::date < 7))
    then r.drag_name end as drag_name
from (
  select s.practice_id, s.user_id, s.role, s.status::text as status,
    coalesce(nullif(trim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
      else '' end), ''), 'Player') as display_name,
    case when s.status = 'waitlist' then row_number() over (partition by s.practice_id, s.role, s.status
      order by s.created_at, s.id) end as place,
    s.created_at, p.drag_name
  from public.signups s join public.profiles p on p.id = s.user_id
  where s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now())
  union all
  select a.practice_id, null::uuid, a.role, 'confirmed',
    coalesce(nullif(trim(split_part(trim(c.name), ' ', 1)
      || coalesce(' ' || left(nullif(regexp_replace(trim(c.name), '^\S+\s*', ''), ''), 1) || '.', '')), ''), 'Player')
      || ' (TeamUp)',
    null::bigint, a.starts_at, null::text
  from teamup.attendances a join teamup.customers c on c.email = a.email
  where a.practice_id is not null and a.status = 'registered'
    and not exists (select 1 from public.signups s2 where s2.user_id = c.linked_user and s2.practice_id = a.practice_id)
) r
join public.practices pr on pr.id = r.practice_id
where r.user_id = (select auth.uid())
  or case (select public.roster_access())
    when 'staff' then true
    when 'all' then pr.ends_at > now()
    when 'going' then pr.ends_at > now() and exists (select 1 from public.signups me
      where me.practice_id = r.practice_id and me.user_id = (select auth.uid()) and me.status = 'confirmed')
    else false end;
