-- New-name day (James, Dec 30 2026): when a player changes their name on their Account page, the old one goes from the
-- app. Nearly every screen reads the name from their profile already. Three places kept a copy:
--  * The coaches' activity log holds the name as it was when something happened. A change of name now changes it there
--    too, as closing an account does. What happened, when and to whom stays the same.
--  * Practice rosters showed TeamUp's name for a TeamUp booking, even for someone whose TeamUp history is linked to
--    their account. They now show the account's name.
--  * Voting lists saved for a meeting (20270104030000) hold the name each member went by. The new name replaces it. Who
--    could vote, the counts and the rules stay as they were that day.
-- What the TeamUp and USA Water Polo imports hold is those services' own record of a person, and doesn't change.

create function public.rename_saved_copies() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  now_name text := public.person_name(new.id); new_text text := replace(now_name, '\', '\\');
  old_name text := trim(old.first_name || ' ' || old.last_name);
begin
  -- The stored name as whole words, with anything special in it taken literally.
  update public.activity_log a set
    summary = case when a.subject_user = new.id and a.subject_name <> '' then
      regexp_replace(a.summary, '(?<!\w)' || regexp_replace(a.subject_name, '([^\w\s])', '\\\1', 'g') || '(?!\w)',
        new_text, 'g') else a.summary end,
    subject_name = case when a.subject_user = new.id then now_name else a.subject_name end,
    actor_name = case when a.actor = new.id then now_name else a.actor_name end
  where a.subject_user = new.id or a.actor = new.id;
  -- Entries about someone else can name this player too, such as "Made Alex Rivera the host for Bo Lee". Only a full
  -- name nobody else has is safe to look for.
  if old.first_name <> '' and old.last_name <> '' and not exists (select 1 from public.profiles p
      where p.id <> new.id and lower(trim(p.first_name || ' ' || p.last_name)) = lower(old_name)) then
    update public.activity_log a set summary =
      regexp_replace(a.summary, '(?<!\w)' || regexp_replace(old_name, '([^\w\s])', '\\\1', 'g') || '(?!\w)',
        new_text, 'g')
    where strpos(a.summary, old_name) > 0 and a.subject_user is distinct from new.id;
  end if;
  if to_regclass('public.voting_list_members') is not null then
    update public.voting_list_members set name = now_name where user_id = new.id;
  end if;
  return null;
end;
$$;
revoke execute on function public.rename_saved_copies() from public, anon, authenticated;
create trigger profiles_renamed after update of first_name, last_name on public.profiles for each row
  when (new.closed_at is null and (old.first_name, old.last_name) is distinct from (new.first_name, new.last_name))
  execute function public.rename_saved_copies();

-- The same view as 20270105010000, with the account's name for a linked TeamUp booking.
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
    coalesce(nullif(trim(lp.first_name || case when lp.last_name <> '' then ' ' || left(lp.last_name, 1) || '.'
        else '' end), ''),
      nullif(trim(split_part(trim(c.name), ' ', 1)
        || coalesce(' ' || left(nullif(regexp_replace(trim(c.name), '^\S+\s*', ''), ''), 1) || '.', '')), ''), 'Player')
      || ' (TeamUp)',
    null::bigint, a.starts_at, null::text, null::text
  from teamup.attendances a join teamup.customers c on c.email = a.email
    left join public.profiles lp on lp.id = c.linked_user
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
