-- 033: TeamUp sessions count in the Members list and the check-in roster.
--
-- James (Dec 16): his row in Coach tools -> Members said "0 practices" although his account is connected to 357 TeamUp
-- sessions. coach_members counted only this app's signups, and so did the roster's "no-shows in all". Both now add the
-- sessions of the TeamUp records connected to the account, read the way the practice history reads them
-- (teamup.session_status): attended, or registered and already started, is a practice; "late cancelled" is a late cancel
-- (TeamUp's export has no other kind of cancel); "no show" is a no-show. Upcoming TeamUp bookings are not counted, and a
-- TeamUp booking that came over as this app's signup (signups.from_teamup) counts once, as the app's.
--
-- coach_members and staff_roster are written out below from their definitions after 032 (015 changed coach_members to
-- leave closed accounts out; that stays).

create or replace function teamup.session_counts(p_user uuid, p_days int default null)
returns table (practices int, cancels int, late_cancels int, no_shows int, last_practice timestamptz)
language sql stable security definer set search_path = public, teamup as $$
  select
    count(*) filter (where x.st = 'came')::int,
    count(*) filter (where x.st = 'late cancel')::int,
    count(*) filter (where x.st = 'late cancel')::int,
    count(*) filter (where x.st = 'no-show')::int,
    max(a.starts_at) filter (where x.st = 'came')
  from teamup.attendances a
  cross join lateral (select teamup.session_status(a.status, a.starts_at) as st) x
  where p_user is not null
    and a.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)
    and a.starts_at is not null and a.starts_at <= now()
    and (p_days is null or a.starts_at >= now() - make_interval(days => p_days))
    and not exists (select 1 from public.signups s
                    where s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup);
$$;
revoke execute on function teamup.session_counts(uuid, int) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.coach_members(p_days integer DEFAULT 90)
 RETURNS TABLE(id uuid, email text, first_name text, last_name text, role app_role, phone text, usaw_number text, usaw_expires date, birthday date, age_dec31 integer, emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamp with time zone, tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean, membership_status text, membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean, sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with time zone, gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text, country text, marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone, membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary boolean, credits_left integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone 'America/Los_Angeles'))::int, 12, 31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone 'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels, coalesce(c.late_cancels, 0) + tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference, p.medical_notes, p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone 'America/Los_Angeles')::date)), 0)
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
  cross join lateral teamup.session_counts(p.id, p_days) tc
  where p.closed_at is null
  order by lower(p.last_name), lower(p.first_name), p.email;
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_roster(p_practices uuid[])
 RETURNS TABLE(signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text, status text, place integer, paid_via text, owes_cents integer, no_show boolean, created_at timestamp with time zone, phone text, emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date, warning text, no_shows integer, birthday_days integer, checked_in_at timestamp with time zone, team text, walk_in boolean, cohort text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$function$;
