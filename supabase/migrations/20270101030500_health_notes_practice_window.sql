-- Health notes (medical_notes and allergies) are visible to non-admin coaches only for practices
-- that player is booked in, from 24 hours before the start to 24 hours after the end.
-- Admins and the player themselves always see them. Emergency contacts stay as they are.
revoke select (medical_notes, allergies) on public.profiles from anon;

comment on column public.profiles.medical_notes is
  'Optional. Seen by the player, admins, and coaches within 24h before/after a booked practice.';
comment on column public.profiles.allergies is
  'Optional. Seen by the player, admins, and coaches within 24h before/after a booked practice.';

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using ((id = (select auth.uid())) or (select public.is_admin()));

create or replace function public.can_see_health_notes(p_user uuid, p_practice uuid default null)
returns boolean
language sql stable security definer
set search_path to 'public'
as $$
  select p_user = (select auth.uid())
    or public.is_admin()
    or (
      public.is_staff()
      and exists (
        select 1
        from public.signups s
        join public.practices pr on pr.id = s.practice_id
        where s.user_id = p_user
          and (p_practice is null or s.practice_id = p_practice)
          and s.status = 'confirmed'
          and not pr.cancelled
          and now() between pr.starts_at - interval '24 hours' and pr.ends_at + interval '24 hours'
      )
    );
$$;

revoke all on function public.can_see_health_notes(uuid, uuid) from public, anon, authenticated;

create or replace function public.coach_member_note(p_user uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to 'public', 'teamup'
    as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return jsonb_build_object(
    'note', (select note from public.staff_notes where user_id = p_user),
    'teamup_note', (select string_agg(c.notes, E'\n' order by c.name) from teamup.customers c
                    where c.linked_user = p_user and nullif(trim(c.notes), '') is not null),
    'allergies', case when public.can_see_health_notes(p_user)
                      then (select allergies from public.profiles where id = p_user) end);
end;
$$;

create or replace function public.coach_members(p_days integer default 90)
returns table(
  id uuid, email text, first_name text, last_name text, role public.app_role, phone text,
  usaw_number text, usaw_expires date, birthday date, age_dec31 integer,
  emergency_name text, emergency_relationship text, emergency_phone text,
  created_at timestamp with time zone, tier_id uuid, tier_name text, tier_set boolean,
  tier_until date, tier_note text, can_sign_up boolean, membership_status text,
  membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean,
  sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer,
  last_practice timestamp with time zone, gender text, pronouns text, address_line1 text,
  address_line2 text, city text, region text, postcode text, country text,
  marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone,
  membership_covers boolean, membership_ends boolean, membership_source text,
  membership_note text, complimentary boolean, credits_left integer, usaw_status text,
  usaw_status_as_of date, usaw_choice_pending boolean, usaw_choice_count integer, legal_name text
)
language plpgsql stable security definer
set search_path to 'public'
as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone
           'America/Los_Angeles'))::int, 12, 31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone
      'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data ->
      'providers', '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels,
    coalesce(c.late_cancels, 0) + tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference,
    case when public.can_see_health_notes(p.id) then p.medical_notes end,
    p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone
                'America/Los_Angeles')::date)), 0),
    p.usaw_status, p.usaw_status_as_of, p.usaw_choice is not null,
    case when jsonb_typeof(p.usaw_choice) = 'array' then jsonb_array_length(p.usaw_choice) end,
    p.legal_name
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join lateral (select * from public.tier_of(p.id, now())) t on true
  left join public.memberships m on m.user_id = p.id
  left join public.plans pl on pl.id = m.plan_id
  left join lateral (
    select
      count(*) filter (where s.status = 'confirmed' and pr.ends_at < now() and not s.no_show)::int as practices,
      count(*) filter (where s.cancel_reason = 'self')::int as cancels,
      count(*) filter (where s.cancel_reason = 'self' and s.late_cancel)::int as late_cancels,
      count(*) filter (where s.status = 'confirmed' and s.no_show)::int as no_shows,
      max(pr.starts_at) filter (where s.status = 'confirmed' and pr.ends_at < now()) as last_practice
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p.id and (p_days is null or pr.starts_at >= now() - make_interval(days => p_days))
  ) c on true
  left join lateral teamup.session_counts(p.id, p_days) tc on true
  where p.closed_at is null
  order by p.first_name, p.last_name, p.email;
end;
$$;

create or replace function public.staff_roster(p_practices uuid[])
returns table(
  signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text,
  role text, status text, place integer, paid_via text, owes_cents integer, no_show boolean,
  created_at timestamp with time zone, phone text, emergency_name text,
  emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows integer, birthday_days integer, checked_in_at timestamp with time zone,
  team text, walk_in boolean, cohort text, email text, allergies text, staff_note text,
  usaw_status text, usaw_status_as_of date, cap_numbers text[], plays_set boolean,
  plays_hole_d boolean, lefty boolean
)
language plpgsql stable security definer
set search_path to 'public'
as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    case when public.can_see_health_notes(s.user_id, s.practice_id) then pf.medical_notes end,
    pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
      + (select tc.no_shows from teamup.session_counts(s.user_id, null) tc),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email,
    case when public.can_see_health_notes(s.user_id, s.practice_id) then pf.allergies end,
    nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), ''),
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
