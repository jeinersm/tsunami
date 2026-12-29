-- Who sees names on rosters (James, Dec 28, 2026: a setting, so the club can change its mind).
-- settings.roster_names:
--   'signed_in'  anyone with an account (how it worked before this)
--   'been'       players who have been to a practice, TeamUp history included (how it starts)
--   'going'      only people with a spot in that practice, tournament or event
--   'numbers'    nobody: how many are going, without names
-- Whatever the choice: you see yourself, coaches and admins with two-step sign-in see everyone, counts and waitlist
-- places stay right, and players can't read the roster of a practice that is over.

alter table public.settings add column roster_names text not null default 'been'
  constraint settings_roster_names_check check (roster_names in ('signed_in', 'been', 'going', 'numbers'));
comment on column public.settings.roster_names is
  'Who sees names on rosters: signed_in, been (to a practice), going (to that one) or numbers (nobody).';

-- What the caller may see: 'staff', 'all', 'going' (only where they have a spot) or 'own'. The view below runs this as
-- the caller, so players can call it; it says nothing about anyone else.
create function public.roster_access() returns text
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare who text;
begin
  if auth.uid() is null then
    -- The server's own connections and the service key. A visitor's token carries another role.
    return case when coalesce(auth.jwt() ->> 'role', 'service_role') = 'service_role' then 'staff' else 'own' end;
  end if;
  if public.is_staff() then return 'staff'; end if;
  select s.roster_names into who from public.settings s;
  return case who
    when 'signed_in' then 'all'
    when 'been' then case when public.been_to_practice(auth.uid()) then 'all' else 'own' end
    when 'going' then 'going'
    else 'own' end;
end;
$$;
revoke all on function public.roster_access() from public, anon;
grant execute on function public.roster_access() to authenticated, service_role;

-- The same columns as before, with the rule outside: a waitlist place is counted over the whole line first.
-- security_barrier: a filter in a request can't look at a row before the rule has.
create or replace view public.practice_roster with (security_barrier = true) as
select r.practice_id, r.user_id, r.role, r.status, r.display_name, r.place, r.created_at
from (
  select s.practice_id, s.user_id, s.role, s.status::text as status,
    coalesce(nullif(trim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
      else '' end), ''), 'Player') as display_name,
    case when s.status = 'waitlist' then row_number() over (partition by s.practice_id, s.role, s.status
      order by s.created_at, s.id) end as place,
    s.created_at
  from public.signups s join public.profiles p on p.id = s.user_id
  where s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now())
  union all
  select a.practice_id, null::uuid, a.role, 'confirmed',
    coalesce(nullif(trim(split_part(trim(c.name), ' ', 1)
      || coalesce(' ' || left(nullif(regexp_replace(trim(c.name), '^\S+\s*', ''), ''), 1) || '.', '')), ''), 'Player')
      || ' (TeamUp)',
    null::bigint, a.starts_at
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

-- Tournaments: the same rule. "Going" is having a spot in that tournament.
create or replace function public.tournament_rosters() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare staff boolean := public.is_staff(); access text;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  access := public.roster_access();
  return coalesce((
    select jsonb_object_agg(r.tournament_id, r.players) from (
      select p.tournament_id, jsonb_agg(
        case when staff then jsonb_build_object(
          'user_id', p.user_id, 'name', public.person_name(p.user_id), 'answer', p.answer, 'role', p.role,
          'status', p.status, 'said_in_at', p.said_in_at, 'team', p.team, 'cap_numbers', pf.cap_numbers, 'cap', p.cap,
          'payment', public.tournament_payment_state(t, p), 'pay_by', public.tournament_pay_by(t, p.spot_at)
        ) else jsonb_build_object(
          'name', coalesce(nullif(btrim(pf.first_name || case when pf.last_name <> ''
            then ' ' || left(pf.last_name, 1) || '.' else '' end), ''), 'Player'),
          'role', p.role, 'status', p.status,
          'team', case when t.team_count > 1 and t.teams_published_at is not null then p.team end
        ) end
        order by p.answer, p.status, p.role, p.said_in_at, p.answered_at, p.user_id
      ) as players
      from public.tournament_players p
      join public.tournaments t on t.id = p.tournament_id
      join public.profiles pf on pf.id = p.user_id
      where t.ends_on >= public.pacific_today() and (staff or p.status = 'spot')
        and (p.user_id = auth.uid() or access in ('staff', 'all') or (access = 'going' and exists (
          select 1 from public.tournament_players me
          where me.tournament_id = p.tournament_id and me.user_id = auth.uid() and me.status = 'spot')))
      group by p.tournament_id
    ) r
  ), '{}'::jsonb);
end;
$$;

-- Club events: the same rule. "Going" is having answered yes. names_hidden: the list has only the caller, at most.
create or replace function public.club_events_feed() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare me uuid := auth.uid(); staff boolean := public.is_staff(); access text;
begin
  if me is null then raise exception 'Sign in to see club events.'; end if;
  perform public.require_feature('club_events', 'Club events');
  access := public.roster_access();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'kind', e.kind, 'title', e.title, 'place', e.place, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'details', e.details, 'link_url', e.link_url, 'guests_ok', e.guests_ok,
      'cancelled', e.cancelled_at is not null,
      'my_guests', (select r.guests from public.event_rsvps r where r.event_id = e.id and r.user_id = me),
      'count', (select coalesce(sum(1 + r.guests), 0) from public.event_rsvps r where r.event_id = e.id),
      'names_hidden', not sees.names,
      'going', coalesce((
        select jsonb_agg(btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
            else '' end) || case when r.guests > 0 then ' +1' else '' end order by r.created_at, r.user_id)
        from public.event_rsvps r join public.profiles p on p.id = r.user_id
        where r.event_id = e.id and (sees.names or r.user_id = me)), '[]'::jsonb),
      'shifts', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'slots', s.slots,
          'taken', (select count(*) from public.event_shift_people w where w.shift_id = s.id),
          'mine', exists (select 1 from public.event_shift_people w where w.shift_id = s.id and w.user_id = me),
          'people', case when staff then coalesce((
            select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'name', public.person_name(w.user_id),
              'logged', (select v.id from public.volunteer_shifts v
                         where v.shift_id = s.id and v.user_id = w.user_id)) order by w.created_at, w.user_id)
            from public.event_shift_people w where w.shift_id = s.id), '[]'::jsonb) end) order by s.sort, s.id)
        from public.event_shifts s where s.event_id = e.id), '[]'::jsonb)) order by e.starts_at, e.id)
    from public.club_events e
    cross join lateral (select access in ('staff', 'all') or (access = 'going' and exists (
      select 1 from public.event_rsvps mine where mine.event_id = e.id and mine.user_id = me)) as names) sees
    where e.ends_at > now() - case when staff then interval '90 days' else interval '0' end), '[]'::jsonb);
end;
$$;

-- The season screen names the teammate who shared the most practice days. Both people were at those practices, so only
-- 'numbers' takes the name away.
create or replace function public.my_season() returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare season jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  season := public.season_for(auth.uid(), now());
  if not public.is_staff() and (select roster_names from public.settings) = 'numbers' then
    return season #- '{recap,match}';
  end if;
  return season;
end;
$$;

-- The activity log says who changed it, in the words the Setup page uses.
create or replace function public.log_safety_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
  words jsonb := '{"signed_in": "anyone signed in", "been": "players who have been to a practice",
    "going": "people going to that one", "numbers": "nobody, numbers only"}';
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(
    to_jsonb(old) || jsonb_build_object('roster_names', words -> old.roster_names),
    to_jsonb(new) || jsonb_build_object('roster_names', words -> new.roster_names),
    '{"incident_report_url": "incident report form", "financial_aid_email": "financial aid email",
      "new_player_dropins": "new-player drop-in limit", "new_player_from": "new-player start date",
      "roster_names": "who sees names on rosters"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
drop trigger log_safety_settings on public.settings;
create trigger log_safety_settings after update of incident_report_url, financial_aid_email, new_player_dropins,
  new_player_from, roster_names on public.settings for each row execute function public.log_safety_settings();
