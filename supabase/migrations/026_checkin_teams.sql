-- 026: check-in at the pool, cap-colour teams, birthdays on the roster, and coaches adding walk-ins (James, Dec 14).
--  * Check-in opens 30 minutes before the start. A coach or admin taps people in on the check-in screen
--    (staff_check_in) and can fix it until a day after the end. Checking someone in clears a no-show.
--  * Self check-in: during the same window, a player on the list can check themselves in with the 4-digit code shown
--    on the coach's check-in screen (self_check_in, staff_checkin_code), so it only works at the pool.
--  * Teams: a coach or admin puts field players in a cap colour available at the practice pool, usually 60-90
--    minutes before (staff_set_teams). Goalies don't get a team (James, Dec 14): switching to goalie clears it.
--    Each player sees their own team on their signup; nobody else's.
--  * Birthdays: the roster says when someone's birthday is within 7 days of the session, without the year
--    (birthday_days: 0 on the day, 3 three days after, -2 two days before).
--  * Walk-ins: coaches can now add someone who turns up (coach_add_player), from when check-in opens until a day after
--    the end. A coach can only add them as owing (they get a Pay link, or their membership, Complimentary plan or a
--    credit covers it as usual); marking paid, waiving and charging a saved card stay with admins.
-- Constants: 30 minutes and a day live in checkin_opens() and checkin_closes(); the site shows the same 30 minutes.

-- The practice form copies the selected venue name into title. Keep one source
-- of truth for both the client and the write check, including the order of caps.
alter table public.practices add column team_colors text[] generated always as (
  case
    when kind = 'olympic_club' or title ~* 'olympic club' then '{}'::text[]
    when title ~* '\m(ccsf|city college of san francisco)\M' then array['black','white','blue','green']
    when title ~* '\m(mlk|martin luther king)\M' then array['blue','white','orange','brown']
    when title ~* '\m(pacifica|brink)\M' then array['green','white','orange']
    else '{}'::text[]
  end
) stored;

-- Separate from billing and signup eligibility. Admins maintain the mapping.
-- Coaches get just the cohort of each person on the staff roster.
create table public.player_cohorts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  cohort text check (cohort in ('A','B','C'))
);
alter table public.player_cohorts enable row level security;
revoke all on public.player_cohorts from public, anon, authenticated;
grant select, insert, update on public.player_cohorts to authenticated;
create policy cohort_admin on public.player_cohorts for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()) and exists (
    select 1 from public.profiles pf where pf.id = user_id and pf.closed_at is null
  ));

create or replace function public.clear_closed_cohort() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.player_cohorts where user_id = new.id;
  return new;
end;
$$;
revoke execute on function public.clear_closed_cohort() from public, anon, authenticated;
create trigger clear_closed_cohort after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.clear_closed_cohort();

alter table public.signups
  add column if not exists checked_in_at timestamptz,
  add column if not exists checked_in_by uuid references public.profiles (id) on delete set null,
  add column if not exists team text check (team in ('black', 'blue', 'white', 'orange', 'brown', 'green'));
create index if not exists signups_checked_in_by_idx on public.signups (checked_in_by);   -- every foreign key has one (012)
comment on column public.signups.checked_in_at is 'When they were checked in at the pool (by a coach, or themselves with the pool code).';
comment on column public.signups.team is 'Cap colour for this session, set by a coach or admin. Field players only.';

-- Goalies don't get a team: whatever makes someone a goalie (switching lists, a coach adding them) clears it.
create or replace function public.signups_goalie_no_team() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.role = 'goalie' or new.status <> 'confirmed' then new.team := null; end if;
  return new;
end;
$$;
revoke execute on function public.signups_goalie_no_team() from public, anon, authenticated;
drop trigger if exists signups_goalie_no_team on public.signups;
create trigger signups_goalie_no_team before insert or update of role, team, status on public.signups
  for each row execute function public.signups_goalie_no_team();

-- Moving a practice to another pool must not leave stale cap assignments.
create or replace function public.reset_practice_teams() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.signups set team = null where practice_id = new.id and team is not null;
  return new;
end;
$$;
revoke execute on function public.reset_practice_teams() from public, anon, authenticated;
create trigger reset_practice_teams after update on public.practices
  for each row when (old.team_colors is distinct from new.team_colors)
  execute function public.reset_practice_teams();

create or replace function public.checkin_opens(p_start timestamptz) returns timestamptz
language sql stable set search_path = public as $$ select p_start - interval '30 minutes' $$;
create or replace function public.checkin_closes(p_end timestamptz) returns timestamptz
language sql stable set search_path = public as $$ select p_end + interval '1 day' $$;

-- Days from the session to the nearest birthday (negative: it was before), or null when it's more than 7 days away.
-- A 29 February birthday falls on the 28th in other years.
create or replace function public.birthday_days(p_birthday date, p_on date) returns int
language sql immutable set search_path = public as $$
  select g from (
    select make_date(y, extract(month from p_birthday)::int,
             least(extract(day from p_birthday)::int,
                   extract(day from make_date(y, extract(month from p_birthday)::int, 1) + interval '1 month - 1 day')::int))
           - p_on as g
    from unnest(array[extract(year from p_on)::int - 1, extract(year from p_on)::int, extract(year from p_on)::int + 1]) as y
  ) x
  where p_birthday is not null and abs(g) <= 7
  order by abs(g), g limit 1;
$$;

-- The pool code for self check-in: one per session, made the first time a coach opens check-in.
create table if not exists public.checkin_codes (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  code text not null,
  created_at timestamptz not null default now()
);
alter table public.checkin_codes enable row level security;   -- no policies: only the functions below read it
revoke all on public.checkin_codes from anon, authenticated;

create or replace function public.staff_checkin_code(p_practice uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if not exists (select 1 from public.practices where id = p_practice and not cancelled) then raise exception 'Practice not found.'; end if;
  insert into public.checkin_codes (practice_id, code)
    values (p_practice, lpad((floor(random() * 10000))::int::text, 4, '0'))
    on conflict (practice_id) do nothing;
  select code into c from public.checkin_codes where practice_id = p_practice;
  return c;
end;
$$;

create or replace function public.staff_check_in(p_signup uuid, p_here boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.status <> 'confirmed' then raise exception 'They are not on the list. Use Add walk-in.'; end if;
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then raise exception 'Check-in opens 30 minutes before the start.'; end if;
  if now() > public.checkin_closes(pr.ends_at) then raise exception 'Check-in closed a day after this ended.'; end if;
  if p_here then
    update public.signups set checked_in_at = coalesce(checked_in_at, now()),
        checked_in_by = case when checked_in_at is null then auth.uid() else checked_in_by end, no_show = false
      where id = s.id returning * into s;
  else
    update public.signups set checked_in_at = null, checked_in_by = null where id = s.id returning * into s;
  end if;
  return s.checked_in_at;
end;
$$;

create or replace function public.self_check_in(p_practice uuid, p_code text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; c text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into pr from public.practices where id = p_practice;
  if not found or pr.cancelled then raise exception 'Practice not found.'; end if;
  select * into s from public.signups where practice_id = p_practice and user_id = auth.uid() and status = 'confirmed' for update;
  if not found then raise exception 'You are not on the list for this. Ask a coach to add you.'; end if;
  if s.checked_in_at is not null then return s.checked_in_at; end if;
  if now() < public.checkin_opens(pr.starts_at) or now() > pr.ends_at then
    raise exception 'Check-in is open from 30 minutes before the start until the end.';
  end if;
  select code into c from public.checkin_codes where practice_id = p_practice;
  if c is null then raise exception 'Self check-in isn''t open yet. Ask a coach.'; end if;
  if c is distinct from trim(coalesce(p_code, '')) then raise exception 'That code isn''t right. The coach has it on their check-in screen.'; end if;
  update public.signups set checked_in_at = now(), checked_in_by = auth.uid(), no_show = false
    where id = s.id returning * into s;
  return s.checked_in_at;
end;
$$;

-- Teams: {"<signup id>": "blue", "<signup id>": null, ...}. null takes someone off their team.
create or replace function public.staff_set_teams(p_teams jsonb, p_expected jsonb default null) returns int
language plpgsql security definer set search_path = public as $$
declare k text; v text; n int := 0; s public.signups; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if jsonb_typeof(p_teams) is distinct from 'object' then raise exception 'Nothing to change.'; end if;
  -- Lock practices before signups, matching venue changes and cancellations.
  perform 1 from public.practices
    where id in (select practice_id from public.signups where id in
      (select key::uuid from jsonb_each(p_teams)))
    order by id for share;
  for k, v in select key, value #>> '{}' from jsonb_each(p_teams) order by key loop   -- in order, so two coaches can't deadlock
    if v is not null and v not in ('black', 'blue', 'white', 'orange', 'brown', 'green') then
      raise exception 'Pick black, blue, white, orange, brown or green.';
    end if;
    select * into s from public.signups where id = k::uuid for update;
    if not found or s.status <> 'confirmed' then raise exception 'Only people on the list can be put on a team.'; end if;
    if p_expected is not null and (not (p_expected ? k) or s.team is distinct from (p_expected ->> k)) then
      raise exception 'Teams changed. Check the latest roster and try again.';
    end if;
    if s.role = 'goalie' and v is not null then raise exception 'Goalies don''t get a team.'; end if;
    select * into pr from public.practices where id = s.practice_id;
    if pr.cancelled or now() > public.checkin_closes(pr.ends_at) then raise exception 'This one is closed.'; end if;
    if v is not null and not (v = any(pr.team_colors)) then
      raise exception 'That cap colour is unavailable at this pool.';
    end if;
    update public.signups set team = v where id = s.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Walk-ins: find someone by name. Names only; coaches don't see emails or anything else here.
create or replace function public.staff_find_players(p_query text)
returns table (id uuid, first_name text, last_name text, pronouns text)
language plpgsql stable security definer set search_path = public as $$
declare ql text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if length(ql) < 2 then return; end if;
  return query
  select pf.id, pf.first_name, pf.last_name, pf.pronouns from public.profiles pf
  where pf.closed_at is null
    and (position(ql in lower(coalesce(pf.first_name, '') || ' ' || coalesce(pf.last_name, ''))) > 0 or lower(pf.email) = ql)
  order by pf.first_name, pf.last_name limit 10;
end;
$$;

-- The roster gains birthday_days, checked_in_at, team and walk_in. Its columns change, so it is made again.
drop function if exists public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place int, paid_via text, owes_cents int, no_show boolean, created_at timestamptz, phone text,
  emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows int, birthday_days int, checked_in_at timestamptz, team text, walk_in boolean, cohort text)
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
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

-- Walk-ins (from 010, with 019's membership lock): coaches too now, but only as owing; and from when check-in opens.
create or replace function public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text default 'owe')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare pr public.practices; p public.profiles; st public.settings; s public.signups; price jsonb; via text;
        amt int := 0; owed boolean := false; code uuid; credit uuid;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_how not in ('owe', 'manual', 'waive') then raise exception 'Pick owe, paid another way or no charge.'; end if;
  if p_how <> 'owe' and not public.is_admin() then
    raise exception 'Only an admin can mark this paid or free. Add them as owing and an admin can sort it out.';
  end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then
    raise exception '%', 'Check-in has not opened yet (30 minutes before the start). '
      || case when public.is_admin() then 'Use Invite so they can sign up themselves.' else 'Until then they can sign up themselves.' end;
  end if;
  if not public.is_admin() and now() > public.checkin_closes(pr.ends_at) then
    raise exception 'This ended more than a day ago. Ask an admin to add them.';
  end if;
  if p_role = 'goalie' and pr.goalie_cap = 0 then raise exception 'This has no goalie spots.'; end if;
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'No account for that player.'; end if;
  select * into s from public.signups where practice_id = p_practice and user_id = p_user
    and status in ('pending', 'confirmed', 'waitlist') for update;
  if found and s.status = 'confirmed' then raise exception 'They are already on the list.'; end if;

  perform public.lock_membership_bucket(p_user, pr.starts_at);   -- 019
  price := public.pricing_for(p_user, p_practice);
  via := price ->> 'via';
  if via = 'blocked' then raise exception 'Their account is blocked. Unblock them on the Members tab first.'; end if;
  if via = 'stripe' then
    if p_how = 'owe' then
      via := null; amt := (price ->> 'amount')::int; owed := true; code := (price ->> 'code_id')::uuid;
    elsif p_how = 'manual' then
      amt := (price ->> 'amount')::int; via := 'manual';
    else
      via := 'free';
    end if;
  elsif via = 'credit' then
    credit := (price ->> 'credit_id')::uuid;
  end if;

  if s.id is not null then
    -- On the waitlist, or holding a spot to pay for: this replaces that.
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt, credit_id = credit,
        hold_expires_at = null, owed_since = case when owed then now() end, discount_code_id = code, added_by = auth.uid()
      where id = s.id returning * into s;
  else
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, owed_since,
                                discount_code_id, added_by)
    values (p_practice, p_user, p_role, 'confirmed', via, amt, credit, case when owed then now() end, code, auth.uid())
    returning * into s;
  end if;

  if owed then
    select * into st from public.settings;
    perform public.queue_email(p_user, 'owed',
      'You owe ' || to_char(amt / 100.0, 'FM$999,990.00') || ' for ' || public.owed_label(s.id),
      'Hi ' || coalesce(nullif(p.first_name, ''), 'there') || ',' || E'\n\n'
        || 'A coach added you to ' || public.session_label(p_practice) || '. You owe '
        || to_char(amt / 100.0, 'FM$999,990.00') || '.' || E'\n\n'
        || 'Pay here: ' || st.site_url || '/?pay=' || s.id, p_practice);
  end if;

  return jsonb_build_object('signup_id', s.id, 'via', coalesce(via, 'owe'), 'amount', amt,
    'name', trim(p.first_name || ' ' || p.last_name),
    'card_ok', p.card_charge_ok_at is not null and p.stripe_customer_id is not null,
    'plan', price ->> 'plan', 'credits_left', price -> 'credits_left');
end;
$$;

revoke execute on function public.checkin_opens(timestamptz), public.checkin_closes(timestamptz),
  public.birthday_days(date, date) from public, anon, authenticated;
revoke execute on function public.staff_checkin_code(uuid), public.staff_check_in(uuid, boolean),
  public.self_check_in(uuid, text), public.staff_set_teams(jsonb, jsonb), public.staff_find_players(text),
  public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_checkin_code(uuid), public.staff_check_in(uuid, boolean),
  public.self_check_in(uuid, text), public.staff_set_teams(jsonb, jsonb), public.staff_find_players(text),
  public.staff_roster(uuid[]) to authenticated;
