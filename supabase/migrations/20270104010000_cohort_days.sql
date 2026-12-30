-- Cohort days: an admin says which cohort a practice is for, and one setting says what that means for everyone else.
-- settings.cohort_days:
--   'any'    no limit: the card names the cohort and anyone can sign up (how it starts)
--   'first'  that cohort first, then everyone, from settings.cohort_first_hours before the practice
--   'only'   that cohort only
-- Admins, the practice's lead and anyone invited to it can always sign up. Spots and waitlist places people already
-- have stay theirs, and coaches can still add walk-ins.

alter table public.practices
  add column cohort text
    constraint practices_cohort_check check (cohort is null or (cohort in ('A', 'B', 'C') and kind = 'practice'));
comment on column public.practices.cohort is
  'Which practice cohort this day is for (as in player_cohorts), or null. settings.cohort_days says what it limits.';

alter table public.settings
  add column cohort_days text not null default 'any'
    constraint settings_cohort_days_check check (cohort_days in ('any', 'first', 'only')),
  add column cohort_first_hours integer not null default 48
    constraint settings_cohort_first_hours_check check (cohort_first_hours between 0 and 336);
comment on column public.settings.cohort_days is
  'Who can sign up on a cohort''s day: any (everyone), first (that cohort, then everyone) or only (that cohort).';
comment on column public.settings.cohort_first_hours is
  'With cohort_days = first, how many hours before the start signups open to everyone else.';

create function public.cohort_name(p_cohort text) returns text
  language sql immutable
  set search_path to ''
  as $$ select case p_cohort when 'A' then 'Nauti Nymphs' when 'B' then 'Merthems' when 'C' then 'Otters' end $$;
revoke all on function public.cohort_name(text) from public, anon, authenticated;
grant execute on function public.cohort_name(text) to service_role;

-- How a cohort day limits this player: 'first' or 'only', or null when it doesn't. A null p_user is a visitor.
create function public.cohort_limit(p_user uuid, p_practice uuid) returns text
  language sql stable security definer
  set search_path to ''
  as $$
  select st.cohort_days
  from public.practices pr join public.settings st on st.id = 1
  where pr.id = p_practice and pr.cohort is not null and st.cohort_days <> 'any'
    and pr.lead_user_id is distinct from coalesce(p_user, '00000000-0000-0000-0000-000000000000')
    and not exists (select 1 from public.player_cohorts c where c.user_id = p_user and c.cohort = pr.cohort)
    and not exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin')
    and not exists (select 1 from public.invites i where i.practice_id = pr.id and i.user_id = p_user)
$$;
revoke all on function public.cohort_limit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cohort_limit(uuid, uuid) to service_role;

-- As before, and later for everyone else on a day that starts with one cohort.
create or replace function public.opens_for(p_user uuid, p_practice uuid) returns timestamptz
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare pr public.practices; t public.tiers; hrs int; opens timestamptz;
begin
  select * into pr from public.practices where id = p_practice;
  if exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user) then
    return '-infinity';
  end if;
  opens := pr.opens_at;
  if pr.opens_by_tier then
    t := public.tier_of(p_user, pr.starts_at);
    hrs := case pr.kind when 'event' then t.event_open_hours else t.practice_open_hours end;
    if hrs is not null then opens := pr.starts_at - make_interval(hours => hrs); end if;
  end if;
  if public.cohort_limit(p_user, p_practice) = 'first' then
    opens := greatest(opens, pr.starts_at - make_interval(hours =>
      (select st.cohort_first_hours from public.settings st where st.id = 1)));
  end if;
  return opens;
end;
$$;

-- The same checks as before, with the cohort rule after who the practice is open to.
create or replace function public.join_problem(p_user uuid, p_practice uuid) returns text
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text; owed text;
  dropins jsonb;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.';
    end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'admin');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if public.cohort_limit(p_user, p_practice) = 'only' then
      select public.cohort_name(c.cohort) into names from public.player_cohorts c where c.user_id = p_user;
      return 'This practice is for ' || public.cohort_name(pr.cohort) || ' only. '
        || coalesce('You''re in ' || names || '.', 'You don''t have a cohort yet, so ask a coach to set one.');
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  if not invited then
    missing := public.new_account_problem(p_user, pr.starts_at);
    if missing is not null then return missing; end if;
  end if;
  owed := public.owed_problem(p_user);   -- Keep the block from 022 for unpaid sessions.
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  missing := public.profile_problem(p_user);
  if missing is not null then return missing; end if;
  -- An admin's invite gets a new player into that practice past the drop-in limit.
  if not invited then
    dropins := public.dropin_standing(p_user, p_practice);
    if (dropins ->> 'used')::integer >= (dropins ->> 'limit')::integer then
      return 'New players can book ' || public.plural_text((dropins ->> 'limit')::integer, 'drop-in practice')
        || ', including upcoming ones and waitlists. To book more, buy a membership on your Account page.';
    end if;
  end if;
  return null;
end;
$$;

-- The schedule for visitors names the cohort, and shows when signups open to everyone.
drop function public.public_schedule(integer);
create function public.public_schedule(p_days integer default 28) returns table (id uuid, kind text, name text,
  title text, address text, starts_at timestamptz, ends_at timestamptz, opens_at timestamptz, fee_cents integer,
  field_cap integer, goalie_cap integer, field_taken integer, goalie_taken integer, waiting integer, cancelled boolean,
  types text[], cohort text, cohort_limit text)
  language sql stable security definer
  set search_path to 'public'
  as $$
  select p.id, p.kind, p.name, p.title, p.address, p.starts_at, p.ends_at,
         case when x.rule = 'first'
           then greatest(p.opens_at, p.starts_at - make_interval(hours => st.cohort_first_hours))
           else p.opens_at end,
         p.fee_cents, p.field_cap, p.goalie_cap,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'field'
            and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'goalie'
            and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'waitlist')::int,
         p.cancelled, p.types, p.cohort, x.rule
  from public.practices p
  join public.settings st on st.id = 1
  cross join lateral (select public.cohort_limit(null, p.id) as rule) x
  where p.ends_at > now()
    and p.starts_at < now() + make_interval(days => least(greatest(coalesce(p_days, 28), 1), 90))
    and coalesce(p.eligibility, 'everyone') = 'everyone'
  order by p.starts_at, p.id;
$$;
revoke all on function public.public_schedule(integer) from public;
grant execute on function public.public_schedule(integer) to anon, authenticated, service_role;

-- Every upcoming practice on these weekdays (1 is Monday) becomes this cohort's day; a null cohort clears them.
create function public.coach_set_cohort_days(p_cohort text, p_from date, p_through date, p_weekdays integer[])
  returns integer
  language plpgsql security definer
  set search_path to ''
  as $$
declare changed integer;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_cohort is not null and public.cohort_name(p_cohort) is null then raise exception 'Choose a cohort.'; end if;
  if p_from is null or p_through is null or p_through < p_from then
    raise exception 'Choose a first day and a last day on or after it.';
  end if;
  if coalesce(cardinality(p_weekdays), 0) = 0
    or exists (select 1 from unnest(p_weekdays) d(day) where d.day is null or d.day not between 1 and 7) then
    raise exception 'Pick one or more weekdays.';
  end if;
  perform set_config('app.cohort_days_batch', 'on', true);
  update public.practices pr set cohort = p_cohort
    where pr.kind = 'practice' and not pr.cancelled and pr.starts_at > now()
      and (pr.starts_at at time zone 'America/Los_Angeles')::date between p_from and p_through
      and extract(isodow from pr.starts_at at time zone 'America/Los_Angeles') = any (p_weekdays)
      and pr.cohort is distinct from p_cohort;
  get diagnostics changed = row_count;
  perform set_config('app.cohort_days_batch', '', true);
  if changed > 0 then
    perform public.log_action((select auth.uid()), 'practice_edited', null, null,
      'Set the cohort for ' || public.plural_text(changed, 'practice') || ' from ' || to_char(p_from, 'FMMon FMDD')
        || ' to ' || to_char(p_through, 'FMMon FMDD') || ': ' || coalesce(public.cohort_name(p_cohort), 'none'));
  end if;
  return changed;
end;
$$;
revoke all on function public.coach_set_cohort_days(text, date, date, integer[]) from public, anon;
grant execute on function public.coach_set_cohort_days(text, date, date, integer[]) to authenticated, service_role;

-- For Setup: the active players a cohort day would keep out because nobody has set their cohort. Active means a
-- membership that covers today, or a practice in the last 60 days or still to come. Admins can always sign up.
create function public.coach_players_without_cohort() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (
    select jsonb_build_object('active', count(*), 'names', coalesce(
      jsonb_agg(public.person_name(p.id) order by lower(p.last_name), lower(p.first_name), p.id)
        filter (where c.cohort is null), '[]'::jsonb))
    from public.profiles p left join public.player_cohorts c on c.user_id = p.id
    where p.closed_at is null and p.role <> 'admin' and (public.member_covers(p.id, now()) or exists (
      select 1 from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = p.id and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind = 'practice' and pr.starts_at > now() - interval '60 days')));
end;
$$;
revoke all on function public.coach_players_without_cohort() from public, anon;
grant execute on function public.coach_players_without_cohort() to authenticated, service_role;

create function public.log_practice_cohort() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor();
begin
  if actor is not null and current_setting('app.cohort_days_batch', true) is distinct from 'on' then
    perform public.log_action(actor, 'practice_edited', null, new.id, 'Set the cohort for '
      || public.session_label(new.id) || ': ' || coalesce(public.cohort_name(new.cohort), 'none'));
  end if;
  return null;
end;
$$;
revoke all on function public.log_practice_cohort() from public, anon, authenticated;
create trigger log_practice_cohort after update of cohort on public.practices
  for each row when (old.cohort is distinct from new.cohort) execute function public.log_practice_cohort();

create function public.log_cohort_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
  words jsonb := '{"any": "no limit", "first": "that cohort first, then everyone", "only": "that cohort only"}';
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(
    to_jsonb(old) || jsonb_build_object('cohort_days', words -> old.cohort_days),
    to_jsonb(new) || jsonb_build_object('cohort_days', words -> new.cohort_days),
    '{"cohort_days": "cohort days", "cohort_first_hours": "cohort days open to everyone (hours before)"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_cohort_settings() from public, anon, authenticated;
create trigger log_cohort_settings after update of cohort_days, cohort_first_hours on public.settings
  for each row execute function public.log_cohort_settings();
