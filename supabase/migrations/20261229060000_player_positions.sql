-- Positions for balanced scrimmage teams (Wave 5 PR 16). Staff mark who plays set, who plays hole D and who is
-- left-handed, next to the practice cohort. Auto-balance in coach-checkin.js spreads them over the teams. Like cohorts,
-- they are for teams only: they never affect signups or prices.
alter table public.player_cohorts
  add column plays_set boolean not null default false,
  add column plays_hole_d boolean not null default false,
  add column lefty boolean not null default false;
comment on table public.player_cohorts is
  'What staff use to balance teams: the practice cohort (set by admins) and positions (set by any coach).';

-- Any coach, since they see it in the water. Cohorts stay with admins.
create function public.coach_set_positions(p_player uuid, p_set boolean, p_hole_d boolean, p_lefty boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform 1 from public.profiles where id = p_player and closed_at is null for share;
  if not found then raise exception 'Player not found.'; end if;
  insert into public.player_cohorts as pc (user_id, plays_set, plays_hole_d, lefty)
    values (p_player, coalesce(p_set, false), coalesce(p_hole_d, false), coalesce(p_lefty, false))
    on conflict (user_id) do update set plays_set = excluded.plays_set, plays_hole_d = excluded.plays_hole_d,
      lefty = excluded.lefty;
end;
$$;
revoke all on function public.coach_set_positions(uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.coach_set_positions(uuid, boolean, boolean, boolean) to authenticated;

-- The roster gains the three positions.
drop function public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[]) returns table(
  signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place integer, paid_via text, owes_cents integer, no_show boolean, created_at timestamptz,
  phone text, emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text,
  usaw_expires date, warning text, no_shows integer, birthday_days integer, checked_in_at timestamptz,
  team text, walk_in boolean, cohort text, email text, allergies text, staff_note text, usaw_status text,
  usaw_status_as_of date, cap_numbers text[], plays_set boolean, plays_hole_d boolean, lefty boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    pf.medical_notes, pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
      + (select tc.no_shows from teamup.session_counts(s.user_id, null) tc),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email, pf.allergies, nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), ''),
    pf.usaw_status, pf.usaw_status_as_of,
    case when pr.kind = 'event' then pf.cap_numbers end,
    coalesce(pc.plays_set, false), coalesce(pc.plays_hole_d, false), coalesce(pc.lefty, false)
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;
revoke all on function public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_roster(uuid[]) to authenticated;
