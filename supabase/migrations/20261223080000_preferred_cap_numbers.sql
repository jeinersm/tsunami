-- Preferred cap numbers (James, Dec 23 2026): each player keeps a ranking of up to three favourite cap numbers, so
-- coaches stop asking everyone before every tournament.
--  * profiles.cap_numbers holds them in order, first choice first. Null: no ranking saved.
--  * profiles.cap_numbers_added holds when they added each of those numbers, kept when they reorder or change another
--    choice. James wants it for settling clashes when tournaments come: whoever added a number first can win it.
--    Dropping a number forgets its date.
--  * It is optional: profile_missing() ignores it, so it never blocks booking.
--  * save_my_cap_numbers saves, replaces or (with nothing in it) clears the caller's own ranking. Players have no
--    direct update right on the column.
--  * Cap numbers are only for tournaments, never practices, Olympic Club sessions or bootcamps (James, Dec 23).
--    Tournaments are added as events today, so staff_roster returns the ranking for events and null for the rest.
--  * Teammates don't see it: practice_roster is unchanged. my_data() includes it already, because it copies the
--    whole profile.
--  * Closing the account clears it.

-- The club's caps (James, Dec 23): field players wear 2 to 15, goalies 1, 1A or 13. Text, because of 1A.
alter table public.profiles add column cap_numbers text[], add column cap_numbers_added jsonb;
alter table public.profiles add constraint profiles_cap_numbers_check check (
  array_ndims(cap_numbers) = 1 and array_lower(cap_numbers, 1) = 1 and cardinality(cap_numbers) between 1 and 3
  and array_position(cap_numbers, null) is null
  and cap_numbers <@ array['1', '1A', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']
  and (cardinality(cap_numbers) < 2 or cap_numbers[1] <> cap_numbers[2])
  and (cardinality(cap_numbers) < 3 or (cap_numbers[1] <> cap_numbers[3] and cap_numbers[2] <> cap_numbers[3]))
);
comment on column public.profiles.cap_numbers is
  'Up to three favourite cap numbers, first choice first (null: none saved). Set by save_my_cap_numbers.';

alter table public.profiles add constraint profiles_cap_numbers_added_check
  check ((cap_numbers is null) = (cap_numbers_added is null));
comment on column public.profiles.cap_numbers_added is
  'When each number in cap_numbers was added, by number: {"7": "2026-12-23T08:00:00+00:00"}.';

create function public.save_my_cap_numbers(p_numbers text[]) returns text[]
language plpgsql security definer set search_path = public as $$
declare picks text[]; saved text[];
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  -- Blank choices are skipped, so a second choice without a first becomes the first.
  select array_agg(upper(trim(n)) order by ord) into picks
    from unnest(p_numbers) with ordinality as x(n, ord) where trim(n) <> '';
  if cardinality(picks) > 3 then raise exception 'Pick up to three cap numbers.'; end if;
  if exists (select 1 from unnest(picks) n where n !~ '^(1A|[1-9]|1[0-5])$') then
    raise exception 'Pick a cap from 1, 1A and 2 to 15.';
  end if;
  if (select count(distinct n) from unnest(picks) n) < cardinality(picks) then
    raise exception 'Pick a different number for each choice.';
  end if;
  update public.profiles pf set cap_numbers = picks,
      cap_numbers_added = (select jsonb_object_agg(n, coalesce(pf.cap_numbers_added -> n, to_jsonb(now())))
                           from unnest(picks) n)
    where pf.id = auth.uid() and pf.closed_at is null returning pf.cap_numbers into saved;
  if not found then raise exception 'Account not found.'; end if;
  return saved;
end;
$$;
revoke execute on function public.save_my_cap_numbers(text[]) from public, anon;
grant execute on function public.save_my_cap_numbers(text[]) to authenticated;

create function public.forget_closed_cap_numbers() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.cap_numbers := null;
  new.cap_numbers_added := null;
  return new;
end;
$$;
revoke execute on function public.forget_closed_cap_numbers() from public, anon, authenticated;
create trigger profiles_closed_cap_numbers before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_cap_numbers();

-- The same roster as 20261221120000, with cap_numbers added at the end. A new column needs a drop and create.
drop function public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[]) returns table (
  signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place int, paid_via text, owes_cents int, no_show boolean, created_at timestamptz, phone text,
  emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows int, birthday_days int, checked_in_at timestamptz, team text, walk_in boolean, cohort text,
  email text, allergies text, staff_note text, usaw_status text, usaw_status_as_of date, cap_numbers text[]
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
    case when pr.kind = 'event' then pf.cap_numbers end
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;
revoke execute on function public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_roster(uuid[]) to authenticated;
