-- What a brand-new account can book (James, Dec 28, 2026: a setting, so the board can choose and change its mind).
-- settings.new_account_booking:
--   'any'        any practice (how it worked before this, and how it starts)
--   'saturdays'  only what starts on a Saturday, until an admin clears the account
--   'none'       nothing until an admin clears the account
-- Cleared without anyone doing anything: staff, people whose TeamUp history is linked, and accounts made before the
-- club turned the rule on. An admin can clear an account, or take that back, on the Members tab. An invite to a
-- practice gets a new account into that one, and spots and waitlist places people already have stay theirs.

alter table public.settings
  add column new_account_booking text not null default 'any'
    constraint settings_new_account_booking_check check (new_account_booking in ('any', 'saturdays', 'none')),
  add column new_accounts_since timestamptz;
comment on column public.settings.new_account_booking is
  'What an account can book until an admin clears it: any, saturdays or none.';
comment on column public.settings.new_accounts_since is
  'When new_account_booking last stopped being any; accounts made before then count as cleared. Kept by a trigger.';

alter table public.profiles add column cleared boolean;
comment on column public.profiles.cleared is
  'Whether they can book like everyone else, when an admin has decided. Null: worked out by account_cleared().';

create function public.keep_new_accounts_since() returns trigger
  language plpgsql
  set search_path to ''
  as $$
begin
  new.new_accounts_since := case
    when new.new_account_booking = 'any' then null
    when old.new_account_booking = 'any' then now()
    else old.new_accounts_since end;
  return new;
end;
$$;
revoke all on function public.keep_new_accounts_since() from public, anon, authenticated;
create trigger keep_new_accounts_since before update of new_account_booking, new_accounts_since on public.settings
  for each row execute function public.keep_new_accounts_since();

-- Why this account is cleared, or null when it isn't. Only the functions below call it.
create function public.account_cleared(p_user uuid) returns text
  language sql stable security definer
  set search_path to ''
  as $$
  select case
    when p.role in ('admin', 'coach') then 'staff'
    when p.cleared then 'admin'
    when not p.cleared then null
    when exists (select 1 from teamup.customers c where c.linked_user = p.id) then 'teamup'
    when p.created_at < coalesce((select st.new_accounts_since from public.settings st where st.id = 1), 'infinity')
      then 'before'
  end
  from public.profiles p where p.id = p_user
$$;
revoke all on function public.account_cleared(uuid) from public, anon, authenticated;
grant execute on function public.account_cleared(uuid) to service_role;

-- What stops an account that isn't cleared, or null. p_starts: when the practice starts; null for a tournament, which
-- waits for an admin under either rule.
create function public.new_account_problem(p_user uuid, p_starts timestamptz) returns text
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare rule text;
begin
  select st.new_account_booking into rule from public.settings st where st.id = 1;
  if rule = 'any' or public.account_cleared(p_user) is not null then return null; end if;
  if rule = 'none' then
    return 'New accounts need the club''s OK before booking. Ask a coach to clear yours.';
  end if;
  if p_starts is null then
    return 'New accounts need the club''s OK for tournaments. Ask a coach to clear yours.';
  end if;
  if extract(isodow from p_starts at time zone 'America/Los_Angeles') = 6 then return null; end if;
  return 'New accounts start with Saturday practices. Ask a coach to clear yours for other days.';
end;
$$;
revoke all on function public.new_account_problem(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.new_account_problem(uuid, timestamptz) to service_role;

-- The same checks as before, with the new-account rule after who the practice is open to.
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

create or replace function public.tournament_join_problem(p_user uuid) returns text
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare
  tier public.tiers := public.tier_of(p_user, now());
  missing text;
  owed text := public.owed_problem(p_user);
begin
  if tier.id is not null and not tier.can_sign_up then
    return 'Your account cannot sign up right now. Talk to a coach.';
  end if;
  missing := public.new_account_problem(p_user, null);
  if missing is not null then return missing; end if;
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

create or replace function public.coach_member_standing(p_user uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'booking', jsonb_build_object(
      'rule', (select st.new_account_booking from public.settings st where st.id = 1),
      'why', public.account_cleared(p_user),
      'set', (select p.cleared from public.profiles p where p.id = p_user)),
    'comp_reason', (select m.grant_reason from public.memberships m where m.user_id = p_user),
    'dropins', jsonb_build_object(
      'on', public.feature_enabled('new_player_dropin_cap'),
      'used', public.dropins_used(p_user), 'exempt', public.dropin_exempt(p_user),
      'set', (select p.new_player from public.profiles p where p.id = p_user),
      'limit', (select st.new_player_dropins from public.settings st where st.id = 1)));
end;
$$;

create or replace function public.log_safety_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
  words jsonb := '{"signed_in": "anyone signed in", "been": "players who have been to a practice",
    "going": "people going to that one", "numbers": "nobody, numbers only"}';
  booking jsonb := '{"any": "any practice", "saturdays": "Saturdays only until cleared",
    "none": "nothing until cleared"}';
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(
    to_jsonb(old) || jsonb_build_object('roster_names', words -> old.roster_names,
      'new_account_booking', booking -> old.new_account_booking),
    to_jsonb(new) || jsonb_build_object('roster_names', words -> new.roster_names,
      'new_account_booking', booking -> new.new_account_booking),
    '{"incident_report_url": "incident report form", "financial_aid_email": "financial aid email",
      "new_player_dropins": "new-player drop-in limit", "new_player_from": "new-player start date",
      "roster_names": "who sees names on rosters", "new_account_booking": "what new accounts can book"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
drop trigger log_safety_settings on public.settings;
create trigger log_safety_settings after update of incident_report_url, financial_aid_email, new_player_dropins,
  new_player_from, roster_names, new_account_booking on public.settings
  for each row execute function public.log_safety_settings();

-- Clear an account to book like everyone else (true), hold it to the rule (false), or go back to working it out (null).
create function public.coach_set_cleared(p_user uuid, p_cleared boolean) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.profiles set cleared = p_cleared
    where id = p_user and closed_at is null and cleared is distinct from p_cleared;
  if found then
    perform public.log_action((select auth.uid()), 'cleared', p_user, null,
      public.person_name(p_user) || case when p_cleared then ': cleared to book any practice'
        when not p_cleared then ': not cleared to book any practice' else ': clearance worked out automatically' end);
  elsif not exists (select 1 from public.profiles where id = p_user and closed_at is null) then
    raise exception 'No such player.';
  end if;
end;
$$;
revoke all on function public.coach_set_cleared(uuid, boolean) from public, anon;
grant execute on function public.coach_set_cleared(uuid, boolean) to authenticated, service_role;

-- Who is waiting to be cleared, the longest first, and how often each has come. Empty while anyone can book.
create function public.coach_accounts_to_clear() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if (select st.new_account_booking from public.settings st where st.id = 1) = 'any' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', p.id, 'name', public.person_name(p.id),
      'joined', (p.created_at at time zone 'America/Los_Angeles')::date,
      'came', public.practices_attended(p.id, now())) order by p.created_at, p.id)
    from public.profiles p
    where p.closed_at is null and p.cleared is null and public.account_cleared(p.id) is null), '[]'::jsonb);
end;
$$;
revoke all on function public.coach_accounts_to_clear() from public, anon;
grant execute on function public.coach_accounts_to_clear() to authenticated, service_role;
