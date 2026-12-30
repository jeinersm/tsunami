-- Pronouns on practice rosters, by choice (James, Dec 30 2026). Until now only staff saw a player's pronouns.
--  * profiles.pronouns_shown is off for everyone until the player turns it on (set_pronouns_shown). Players have no
--    direct right to read or change the column: my_profile() gives them their own.
--  * practice_roster gives out pronouns only while it is on, and never "Prefer not to answer". Whoever may not see a
--    player's name on a roster (settings.roster_names) doesn't get these either.
--  * It turns off by itself when the pronouns are emptied, as closing an account does, so pronouns an import fills in
--    later are never shown on an old choice.

alter table public.profiles add column pronouns_shown boolean not null default false;
comment on column public.profiles.pronouns_shown is
  'The player chose to show their pronouns to teammates on practice rosters. Set by set_pronouns_shown.';
comment on column public.profiles.pronouns is
  'Pronouns in the player''s own words or choices (several allowed). Player and coaches only, unless pronouns_shown.';

create function public.set_pronouns_shown(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.profiles set pronouns_shown = coalesce(p_on, false) where id = auth.uid() and closed_at is null
    and (p_on is not true or coalesce(btrim(pronouns), '') not in ('', 'Prefer not to answer'));
  if not found then raise exception 'Add your pronouns to your details first.'; end if;
end;
$$;
revoke execute on function public.set_pronouns_shown(boolean) from public, anon;
grant execute on function public.set_pronouns_shown(boolean) to authenticated;

create function public.hide_emptied_pronouns() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.pronouns_shown := false;
  return new;
end;
$$;
revoke execute on function public.hide_emptied_pronouns() from public, anon, authenticated;
create trigger profiles_pronouns_emptied before update on public.profiles for each row
  when (new.pronouns_shown and coalesce(btrim(new.pronouns), '') in ('', 'Prefer not to answer'))
  execute function public.hide_emptied_pronouns();

-- The same view as 20261231130000, with pronouns added at the end.
create or replace view public.practice_roster with (security_barrier = true) as
select r.practice_id, r.user_id, r.role, r.status, r.display_name, r.place, r.created_at,
  case when (select coalesce((st.features -> 'club_events')::boolean, false)
        from public.settings st where st.id = 1)
      and (select exists (select 1 from public.club_events e
      where e.title ilike '%splish%' and e.cancelled_at is null and e.ends_at > now()
        and (e.starts_at at time zone 'America/Los_Angeles')::date
          - (now() at time zone 'America/Los_Angeles')::date < 7))
    then r.drag_name end as drag_name,
  case when pr.kind <> 'event' then r.pronouns end as pronouns
from (
  select s.practice_id, s.user_id, s.role, s.status::text as status,
    coalesce(nullif(trim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
      else '' end), ''), 'Player') as display_name,
    case when s.status = 'waitlist' then row_number() over (partition by s.practice_id, s.role, s.status
      order by s.created_at, s.id) end as place,
    s.created_at, p.drag_name,
    case when p.pronouns_shown and p.pronouns <> 'Prefer not to answer' then p.pronouns end as pronouns
  from public.signups s join public.profiles p on p.id = s.user_id
  where s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now())
  union all
  select a.practice_id, null::uuid, a.role, 'confirmed',
    coalesce(nullif(trim(split_part(trim(c.name), ' ', 1)
      || coalesce(' ' || left(nullif(regexp_replace(trim(c.name), '^\S+\s*', ''), ''), 1) || '.', '')), ''), 'Player')
      || ' (TeamUp)',
    null::bigint, a.starts_at, null::text, null::text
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
