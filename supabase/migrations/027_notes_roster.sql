-- 027: allergies apart from medical notes, a staff-only note per person, and the roster's emails.
--
-- TeamUp keeps three kinds of notes on a customer: medical issues, allergies and general notes. Players now fill in
-- allergies next to their medical notes (optional, like medical notes). The general note is staff-only: admins write
-- it, coaches and admins read it on the roster, and players never see it (it is not on their profile row). For
-- people linked to TeamUp, TeamUp's own customer notes show under it. The roster also gains each person's email, for
-- "Download roster" and "Copy emails" on the check-in screen and Coach tools.

alter table public.profiles add column if not exists allergies text check (char_length(allergies) <= 1000);
comment on column public.profiles.allergies is 'Optional. Seen only by the player and staff (row-level security on profiles).';
grant update (allergies) on public.profiles to authenticated;

create table if not exists public.staff_notes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  note text not null check (note <> '' and char_length(note) <= 4000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists staff_notes_updated_by_idx on public.staff_notes (updated_by);
alter table public.staff_notes enable row level security;
revoke all on public.staff_notes from anon, authenticated;
comment on table public.staff_notes is 'A staff-only general note about a person. Read through staff_roster and coach_member_note only.';

-- Admins write the note; an empty one removes it.
create or replace function public.coach_set_staff_note(p_user uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No account for that player.'; end if;
  if n is null then
    delete from public.staff_notes where user_id = p_user;
  else
    insert into public.staff_notes (user_id, note, updated_by) values (p_user, n, auth.uid())
    on conflict (user_id) do update set note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform public.log_action(auth.uid(), 'staff_note', p_user, null,
    case when n is null then 'Removed the staff note about ' else 'Updated the staff note about ' end || public.person_name(p_user));
end;
$$;

-- Coaches and admins read it (with TeamUp's notes for a linked person, and allergies) on a member's page.
create or replace function public.coach_member_note(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return jsonb_build_object(
    'note', (select note from public.staff_notes where user_id = p_user),
    'teamup_note', (select string_agg(c.notes, E'\n' order by c.name) from teamup.customers c
                    where c.linked_user = p_user and nullif(trim(c.notes), '') is not null),
    'allergies', (select allergies from public.profiles where id = p_user));
end;
$$;

-- Players save allergies with the rest of their profile (005's function, with one more field).
create or replace function public.confirm_my_profile(p jsonb) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare me public.profiles; missing text[];
  function_fields constant text[] := array['first_name', 'last_name', 'phone', 'birthday', 'gender', 'pronouns',
    'address_line1', 'address_line2', 'city', 'region', 'postcode', 'country', 'emergency_name', 'emergency_relationship',
    'emergency_phone', 'marketing_preference', 'usaw_number', 'usaw_expires', 'medical_notes', 'allergies'];
  k text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  for k in select jsonb_object_keys(coalesce(p, '{}'::jsonb)) loop
    if not (k = any (function_fields)) then raise exception 'Unknown profile field: %', k; end if;
  end loop;
  update public.profiles set
    first_name = case when p ? 'first_name' then trim(coalesce(p ->> 'first_name', '')) else first_name end,
    last_name = case when p ? 'last_name' then trim(coalesce(p ->> 'last_name', '')) else last_name end,
    phone = case when p ? 'phone' then nullif(trim(p ->> 'phone'), '') else phone end,
    birthday = case when p ? 'birthday' then nullif(p ->> 'birthday', '')::date else birthday end,
    gender = case when p ? 'gender' then nullif(trim(p ->> 'gender'), '') else gender end,
    pronouns = case when p ? 'pronouns' then nullif(trim(p ->> 'pronouns'), '') else pronouns end,
    address_line1 = case when p ? 'address_line1' then nullif(trim(p ->> 'address_line1'), '') else address_line1 end,
    address_line2 = case when p ? 'address_line2' then nullif(trim(p ->> 'address_line2'), '') else address_line2 end,
    city = case when p ? 'city' then nullif(trim(p ->> 'city'), '') else city end,
    region = case when p ? 'region' then nullif(trim(p ->> 'region'), '') else region end,
    postcode = case when p ? 'postcode' then nullif(trim(p ->> 'postcode'), '') else postcode end,
    country = case when p ? 'country' then nullif(trim(p ->> 'country'), '') else country end,
    emergency_name = case when p ? 'emergency_name' then nullif(trim(p ->> 'emergency_name'), '') else emergency_name end,
    emergency_relationship = case when p ? 'emergency_relationship' then nullif(trim(p ->> 'emergency_relationship'), '') else emergency_relationship end,
    emergency_phone = case when p ? 'emergency_phone' then nullif(trim(p ->> 'emergency_phone'), '') else emergency_phone end,
    marketing_preference = case when p ? 'marketing_preference' then nullif(trim(p ->> 'marketing_preference'), '') else marketing_preference end,
    usaw_number = case when p ? 'usaw_number' then nullif(regexp_replace(coalesce(p ->> 'usaw_number', ''), '\s', '', 'g'), '') else usaw_number end,
    usaw_expires = case when p ? 'usaw_expires' then nullif(p ->> 'usaw_expires', '')::date else usaw_expires end,
    medical_notes = case when p ? 'medical_notes' then nullif(trim(p ->> 'medical_notes'), '') else medical_notes end,
    allergies = case when p ? 'allergies' then nullif(trim(p ->> 'allergies'), '') else allergies end
  where id = auth.uid() returning * into me;
  missing := public.profile_missing(me.id);
  if cardinality(missing) > 0 then raise exception 'Please fill in: %.', array_to_string(missing, ', '); end if;
  update public.profiles set profile_confirmed_at = now() where id = me.id returning * into me;
  return me;
end;
$$;

-- The roster (026) gains email, allergies and the staff note. Its columns change, so it is made again.
drop function if exists public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place int, paid_via text, owes_cents int, no_show boolean, created_at timestamptz, phone text,
  emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows int, birthday_days int, checked_in_at timestamptz, team text, walk_in boolean, cohort text,
  email text, allergies text, staff_note text)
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
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email, pf.allergies, nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), '')
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

revoke execute on function public.coach_set_staff_note(uuid, text), public.coach_member_note(uuid),
  public.staff_roster(uuid[]) from public, anon;
grant execute on function public.coach_set_staff_note(uuid, text), public.coach_member_note(uuid),
  public.staff_roster(uuid[]) to authenticated;

-- Closing an account (015) blanks the profile; allergies and the staff note go too.
create or replace function public.forget_closed_027() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.allergies := null;
  delete from public.staff_notes where user_id = new.id;
  return new;
end;
$$;
drop trigger if exists profiles_closed_027 on public.profiles;
create trigger profiles_closed_027 before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_027();
revoke execute on function public.forget_closed_027() from public, anon, authenticated;
