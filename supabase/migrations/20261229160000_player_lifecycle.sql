-- Pausing your own membership, coming back after a break, new player introductions and tournament extras (Wave 6,
-- PR 22). Four feature switches, all off to begin with: self_service_pause, alumni_mode, waitlist_intake and
-- tournaments_igla.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false,
    "attrition_radar": true, "referee_program": false, "practice_plans": true, "club_events": false,
    "volunteer_ledger": false, "off_stripe_ledger": false, "self_service_pause": false, "alumni_mode": false,
    "waitlist_intake": false, "tournaments_igla": false}'::jsonb
$$;

-- What a member may choose for themselves. An admin can still save any pause up to 180 days.
alter table public.settings
  add column self_pause_min_days int not null default 14,
  add column self_pause_max_days int not null default 60,
  add column self_pause_per_year int not null default 2,
  add constraint settings_self_pause check (self_pause_min_days between 1 and self_pause_max_days
    and self_pause_max_days <= 180 and self_pause_per_year between 1 and 12);

create function public.coach_set_pause_limits(p_min int, p_max int, p_per_year int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_min is null or p_max is null or p_per_year is null or p_min < 1 or p_max > 180 or p_min > p_max
     or p_per_year not between 1 and 12 then
    raise exception 'Use 1 to 180 days, with the shortest pause first, and 1 to 12 pauses a year.';
  end if;
  update public.settings set self_pause_min_days = p_min, self_pause_max_days = p_max,
    self_pause_per_year = p_per_year where true;
  perform public.log_action(auth.uid(), 'settings', null, null,
    format('Members can pause for %s to %s days, %s a year', p_min, p_max, public.plural_text(p_per_year, 'time')));
end;
$$;
revoke all on function public.coach_set_pause_limits(int, int, int) from public, anon;
grant execute on function public.coach_set_pause_limits(int, int, int) to authenticated;

-- The checks and the save from coach_save_pause (030_membership_pause.sql), shared with members pausing themselves.
create function public.save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; today date := (now() at time zone 'America/Los_Angeles')::date; days int; pid uuid;
        renew date; own boolean := p_user is not distinct from auth.uid();
begin
  select * into m from public.memberships where user_id = p_user for update;
  if not found or not public.member_covers(p_user, now()) then
    raise exception '% have no membership to pause.', case when own then 'You' else 'They' end;
  end if;
  if m.status = 'past_due' then
    raise exception '% last payment failed. Update the payment method before pausing.',
      case when own then 'Your' else 'Their' end;
  end if;
  if p_starts is null or p_ends is null then raise exception 'Pick the first and last day of the pause.'; end if;
  if p_starts < today then raise exception 'A pause cannot start in the past.'; end if;
  if p_ends < p_starts then raise exception 'The last day is before the first.'; end if;
  days := p_ends - p_starts + 1;
  if days > 180 then raise exception 'A pause can be 180 days at most.'; end if;
  renew := (m.current_period_end at time zone 'America/Los_Angeles')::date;
  if renew is not null and p_starts >= renew then
    raise exception 'Start the pause before % next renewal on %. To pause later, add it after that renewal.',
      case when own then 'your' else 'their' end, to_char(renew, 'FMDy FMMon FMDD');
  end if;
  if exists (select 1 from public.membership_pauses where user_id = p_user and removed_at is null
             and starts_on <= p_ends and ends_on >= p_starts) then
    raise exception 'That overlaps a pause % already have.', case when own then 'you' else 'they' end;
  end if;
  insert into public.membership_pauses (user_id, starts_on, ends_on, note, shift_days, stripe_subscription_id,
      created_by)
    values (p_user, p_starts, p_ends, nullif(trim(coalesce(p_note, '')), ''), days, m.stripe_subscription_id,
      auth.uid())
    returning id into pid;
  perform public.shift_membership_end(p_user, days);
  perform public.log_action(auth.uid(), 'membership_pause', p_user, null,
    'Paused ' || public.person_name(p_user) || '''s membership ' || to_char(p_starts, 'FMMon FMDD') || '–'
      || to_char(p_ends, 'FMMon FMDD') || ' (' || public.plural_text(days, 'day') || ')');
  return jsonb_build_object('id', pid, 'shift_days', days, 'stripe_subscription_id', m.stripe_subscription_id);
end;
$$;
revoke all on function public.save_pause(uuid, date, date, text) from public, anon, authenticated;

create or replace function public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return public.save_pause(p_user, p_starts, p_ends, p_note);
end;
$$;

-- Pauses this member saved in the last 12 months. One removed before it began does not count.
create function public.self_pauses_used(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.membership_pauses
  where user_id = p_user and created_by = p_user and removed_at is null and created_at > now() - interval '1 year'
$$;
revoke all on function public.self_pauses_used(uuid) from public, anon, authenticated;

create function public.pause_my_membership(p_starts date, p_ends date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.settings; booked timestamptz; m public.memberships;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('self_service_pause', 'Membership pauses');
  if p_starts is null or p_ends is null then raise exception 'Pick the first and last day of the pause.'; end if;
  perform public.lock_member(me);
  select * into s from public.settings;
  select * into m from public.memberships where user_id = me;
  if exists (select 1 from public.plans where id = m.plan_id and billing = 'coach') then
    raise exception 'A Complimentary membership has no payments to pause.';
  end if;
  if m.cancel_at_period_end and m.stripe_subscription_id is not null then
    raise exception 'Your membership is already set to end. Renew it before pausing.';
  end if;
  if p_ends - p_starts + 1 not between s.self_pause_min_days and s.self_pause_max_days then
    raise exception 'A pause can be % to % days. Ask an admin for anything else.', s.self_pause_min_days,
      s.self_pause_max_days;
  end if;
  if public.self_pauses_used(me) >= s.self_pause_per_year then
    raise exception 'You''ve used your % for the last 12 months. Ask an admin if you need another.',
      public.plural_text(s.self_pause_per_year, 'pause');
  end if;
  select min(p.starts_at) into booked from public.signups g join public.practices p on p.id = g.practice_id
    where g.user_id = me and g.status in ('pending', 'confirmed', 'waitlist') and not p.cancelled
      and (p.starts_at at time zone 'America/Los_Angeles')::date between p_starts and p_ends;
  if booked is not null then
    raise exception 'You''re signed up on %. Cancel that spot first, or pick other days.',
      to_char(booked at time zone 'America/Los_Angeles', 'FMDy FMMon FMDD');
  end if;
  return public.save_pause(me, p_starts, p_ends, null);
end;
$$;
revoke all on function public.pause_my_membership(date, date) from public, anon;
grant execute on function public.pause_my_membership(date, date) to authenticated;

-- A member can take back their own pause until it starts. After that an admin ends it early.
create function public.remove_my_pause(p_pause uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); z public.membership_pauses;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('self_service_pause', 'Membership pauses');
  perform public.lock_member(me);
  perform 1 from public.memberships where user_id = me for update;
  select * into z from public.membership_pauses
    where id = p_pause and user_id = me and created_by = me and removed_at is null for update;
  if not found then raise exception 'Pause not found.'; end if;
  if z.starts_on <= (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Your pause has started. Ask an admin to end it early.';
  end if;
  update public.membership_pauses set removed_at = now(), shift_days = 0 where id = z.id;
  perform public.shift_membership_end(me, -z.shift_days);
  perform public.log_action(me, 'membership_pause', me, null,
    'Removed the pause on ' || public.person_name(me) || '''s membership (' || to_char(z.starts_on, 'FMMon FMDD')
      || '–' || to_char(z.ends_on, 'FMMon FMDD') || ')');
  return jsonb_build_object('id', z.id, 'shift_days', 0, 'stripe_subscription_id', z.stripe_subscription_id);
end;
$$;
revoke all on function public.remove_my_pause(uuid) from public, anon;
grant execute on function public.remove_my_pause(uuid) to authenticated;

-- What a member can still do, for the pause form on their Account page.
create function public.my_pause_options() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.settings; m public.memberships;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('self_service_pause', 'Membership pauses');
  select * into s from public.settings;
  select * into m from public.memberships where user_id = me;
  return jsonb_build_object('min_days', s.self_pause_min_days, 'max_days', s.self_pause_max_days,
    'left', greatest(s.self_pause_per_year - public.self_pauses_used(me), 0), 'per_year', s.self_pause_per_year,
    'renews_on', (m.current_period_end at time zone 'America/Los_Angeles')::date,
    'can_pause', coalesce(public.member_covers(me, now()) and m.status <> 'past_due'
      and not (m.cancel_at_period_end and m.stripe_subscription_id is not null)
      and not exists (select 1 from public.plans where id = m.plan_id and billing = 'coach'), false),
    'upcoming', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'starts_on', z.starts_on,
        'ends_on', z.ends_on) order by z.starts_on)
      from public.membership_pauses z where z.user_id = me and z.created_by = me and z.removed_at is null
        and z.starts_on > (now() at time zone 'America/Los_Angeles')::date), '[]'));
end;
$$;
revoke all on function public.my_pause_options() from public, anon;
grant execute on function public.my_pause_options() to authenticated;

-- Coming back: someone who marked themselves away or social-only, or whose last practice was over 90 days ago, sees
-- everything they need to play again in one list. Null when there is nothing to show.
create function public.my_welcome_back() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); p public.profiles; last_at timestamptz;
        today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.feature_enabled('alumni_mode') then return null; end if;
  select * into p from public.profiles where id = me and closed_at is null;
  if not found then return null; end if;
  select max(n.starts_at) into last_at from public.signups g join public.practices n on n.id = g.practice_id
    where g.user_id = me and g.status = 'confirmed' and not n.cancelled and n.ends_at < now();
  if last_at is null or (p.member_status = 'active' and last_at > now() - interval '90 days') then
    return null;
  end if;
  if exists (select 1 from public.signups g join public.practices n on n.id = g.practice_id
             where g.user_id = me and g.status in ('confirmed', 'waitlist') and not n.cancelled
               and n.ends_at > now()) then
    return null;
  end if;
  return jsonb_build_object('status', p.member_status, 'last_on', (last_at at time zone 'America/Los_Angeles')::date,
    'steps', jsonb_build_object('usawp', p.usaw_expires is not null and p.usaw_expires >= today,
      'agreements', public.missing_agreement(me) is null, 'membership', public.member_covers(me, now())));
end;
$$;
revoke all on function public.my_welcome_back() from public, anon;
grant execute on function public.my_welcome_back() to authenticated;

-- New player introductions, instead of a separate form. The player writes it; admins read it and say hello.
create table public.player_intros (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  experience text not null check (experience in ('new', 'swimmer', 'played', 'club')),
  swim_member boolean not null default false,
  about text not null default '' check (char_length(about) <= 500),
  created_at timestamptz not null default now(),
  welcomed_at timestamptz,
  welcomed_by uuid references public.profiles(id) on delete set null
);
comment on table public.player_intros is
  'What a new player told the club about themselves. swim_member: also in Tsunami Swim.';
create index player_intros_welcomed_by_idx on public.player_intros (welcomed_by);

create function public.my_intro() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.feature_enabled('waitlist_intake') then return null; end if;
  return jsonb_build_object(
    'show', not exists (select 1 from public.signups g join public.practices n on n.id = g.practice_id
      where g.user_id = me and g.status = 'confirmed' and not n.cancelled and n.ends_at < now()),
    'intro', (select jsonb_build_object('experience', i.experience, 'swim_member', i.swim_member, 'about', i.about)
              from public.player_intros i where i.user_id = me));
end;
$$;
revoke all on function public.my_intro() from public, anon;
grant execute on function public.my_intro() to authenticated;

create function public.save_my_intro(p_experience text, p_swim_member boolean, p_about text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('waitlist_intake', 'New player introductions');
  if p_experience is null or p_experience not in ('new', 'swimmer', 'played', 'club') then
    raise exception 'Choose your experience.';
  end if;
  if char_length(trim(coalesce(p_about, ''))) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and closed_at is null) then
    raise exception 'Account unavailable.';
  end if;
  insert into public.player_intros (user_id, experience, swim_member, about)
    values (auth.uid(), p_experience, coalesce(p_swim_member, false), trim(coalesce(p_about, '')))
    on conflict (user_id) do update set experience = excluded.experience, swim_member = excluded.swim_member,
      about = excluded.about;
end;
$$;
revoke all on function public.save_my_intro(text, boolean, text) from public, anon;
grant execute on function public.save_my_intro(text, boolean, text) to authenticated;

create function public.coach_intros() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New player introductions');
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', i.user_id, 'name', public.person_name(i.user_id),
      'email', p.email, 'experience', i.experience, 'swim_member', i.swim_member, 'about', i.about,
      'sent_on', (i.created_at at time zone 'America/Los_Angeles')::date, 'welcomed', i.welcomed_at is not null,
      'came', exists (select 1 from public.signups g join public.practices n on n.id = g.practice_id
        where g.user_id = i.user_id and g.status = 'confirmed' and not n.cancelled and n.ends_at < now()))
      order by i.welcomed_at is not null, i.swim_member desc, i.created_at)
    from public.player_intros i join public.profiles p on p.id = i.user_id
    where i.welcomed_at is null or i.welcomed_at > now() - interval '30 days'), '[]');
end;
$$;
revoke all on function public.coach_intros() from public, anon;
grant execute on function public.coach_intros() to authenticated;

create function public.coach_welcome_intro(p_user uuid, p_welcomed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New player introductions');
  update public.player_intros set welcomed_at = case when p_welcomed then now() end,
    welcomed_by = case when p_welcomed then auth.uid() end where user_id = p_user;
  if not found then raise exception 'Introduction not found.'; end if;
end;
$$;
revoke all on function public.coach_welcome_intro(uuid, boolean) from public, anon;
grant execute on function public.coach_welcome_intro(uuid, boolean) to authenticated;

-- Tournament extras: divisions, a USA Water Polo Silver check, volunteer shifts to work, travel, and who has been
-- registered with the organizers. Kept beside the roster (20261228120000), whose rules stay as they are.
create table public.tournament_extras (
  tournament_id uuid primary key references public.tournaments(id) on delete cascade,
  divisions text[] not null default '{}' check (divisions <@ array['competitive', 'rec', 'wtnb']),
  silver_needed boolean not null default false,
  volunteer_shifts int not null default 0 check (volunteer_shifts between 0 and 10),
  travel boolean not null default false,
  note text not null default '' check (char_length(note) <= 500)
);
create table public.tournament_player_extras (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  division text check (division in ('competitive', 'rec', 'wtnb')),
  ride text check (ride in ('need', 'offer')),
  housing text check (housing in ('need', 'offer')),
  registered_at timestamptz,
  registered_by uuid references public.profiles(id) on delete set null,
  primary key (tournament_id, user_id)
);
comment on table public.tournament_player_extras is
  'What a player chose for a tournament, and when a coach registered them with the organizers.';
create index tournament_player_extras_user_id_idx on public.tournament_player_extras (user_id);
create index tournament_player_extras_registered_by_idx on public.tournament_player_extras (registered_by);
do $$
declare t text;
begin
  foreach t in array array['player_intros', 'tournament_extras', 'tournament_player_extras'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Null when the club's USA Water Polo list has no membership type for them.
create function public.usawp_silver(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select r.membership_type ~* '(silver|gold)' from public.profiles p
  join usawp.roster r on r.member_number = p.usaw_number
  where p.id = p_user and r.membership_type is not null
$$;
revoke all on function public.usawp_silver(uuid) from public, anon, authenticated;

create function public.volunteer_shifts_this_year(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.volunteer_shifts
  where user_id = p_user and done_on >= date_trunc('year', now() at time zone 'America/Los_Angeles')::date
$$;
revoke all on function public.volunteer_shifts_this_year(uuid) from public, anon, authenticated;

-- Each upcoming tournament's extras and the caller's own answers, and for coaches everyone's, by tournament id.
create function public.tournament_extras_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); staff boolean := public.is_staff();
begin
  if me is null then raise exception 'Sign in to see tournaments.'; end if;
  if not public.feature_enabled('tournaments_igla') then return null; end if;
  return coalesce((select jsonb_object_agg(x.tournament_id, jsonb_build_object('divisions', x.divisions,
      'silver_needed', x.silver_needed, 'volunteer_shifts', x.volunteer_shifts, 'travel', x.travel, 'note', x.note,
      'mine', jsonb_build_object('division', e.division, 'ride', e.ride, 'housing', e.housing,
        'registered', e.registered_at is not null,
        'silver', case when x.silver_needed then public.usawp_silver(me) end,
        'shifts', case when x.volunteer_shifts > 0 then public.volunteer_shifts_this_year(me) end),
      'players', case when staff then coalesce((select jsonb_agg(jsonb_build_object('user_id', tp.user_id,
          'name', public.person_name(tp.user_id), 'answer', tp.answer, 'status', tp.status, 'division', o.division,
          'ride', o.ride, 'housing', o.housing, 'registered', o.registered_at is not null,
          'silver', case when x.silver_needed then public.usawp_silver(tp.user_id) end,
          'shifts', case when x.volunteer_shifts > 0 then public.volunteer_shifts_this_year(tp.user_id) end)
          order by public.person_name(tp.user_id))
        from public.tournament_players tp left join public.tournament_player_extras o
          on o.tournament_id = tp.tournament_id and o.user_id = tp.user_id
        where tp.tournament_id = x.tournament_id and tp.answer <> 'out'), '[]') end))
    from public.tournament_extras x join public.tournaments t on t.id = x.tournament_id
    left join public.tournament_player_extras e on e.tournament_id = x.tournament_id and e.user_id = me
    where t.ends_on >= (now() at time zone 'America/Los_Angeles')::date), '{}');
end;
$$;
revoke all on function public.tournament_extras_feed() from public, anon;
grant execute on function public.tournament_extras_feed() to authenticated;

create function public.coach_save_tournament_extras(p_tournament uuid, p_divisions text[], p_silver boolean,
  p_shifts int, p_travel boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform public.require_feature('tournaments_igla', 'Tournament extras');
  if not exists (select 1 from public.tournaments where id = p_tournament) then
    raise exception 'Tournament not found.';
  end if;
  if coalesce(p_shifts, 0) not between 0 and 10 then raise exception 'Use 0 to 10 volunteer shifts.'; end if;
  if not coalesce(p_divisions, '{}') <@ array['competitive', 'rec', 'wtnb'] then
    raise exception 'Choose divisions from the list.';
  end if;
  if char_length(trim(coalesce(p_note, ''))) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  insert into public.tournament_extras (tournament_id, divisions, silver_needed, volunteer_shifts, travel, note)
    values (p_tournament, coalesce(p_divisions, '{}'), coalesce(p_silver, false), coalesce(p_shifts, 0),
      coalesce(p_travel, false), trim(coalesce(p_note, '')))
    on conflict (tournament_id) do update set divisions = excluded.divisions, silver_needed = excluded.silver_needed,
      volunteer_shifts = excluded.volunteer_shifts, travel = excluded.travel, note = excluded.note;
  update public.tournament_player_extras set division = null
    where tournament_id = p_tournament and division is not null and division <> all (coalesce(p_divisions, '{}'));
end;
$$;
revoke all on function public.coach_save_tournament_extras(uuid, text[], boolean, int, boolean, text)
  from public, anon;
grant execute on function public.coach_save_tournament_extras(uuid, text[], boolean, int, boolean, text)
  to authenticated;

create function public.save_my_tournament_extras(p_tournament uuid, p_division text, p_ride text, p_housing text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); x public.tournament_extras;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('tournaments_igla', 'Tournament extras');
  select e.* into x from public.tournament_extras e join public.tournaments t on t.id = e.tournament_id
    where e.tournament_id = p_tournament and t.ends_on >= (now() at time zone 'America/Los_Angeles')::date;
  if not found then raise exception 'Tournament not found.'; end if;
  if not exists (select 1 from public.tournament_players
                 where tournament_id = p_tournament and user_id = me and answer <> 'out') then
    raise exception 'Answer In or Maybe first.';
  end if;
  if p_division is not null and p_division <> all (x.divisions) then
    raise exception 'Choose a division from the list.';
  end if;
  if (p_ride is not null and p_ride not in ('need', 'offer'))
     or (p_housing is not null and p_housing not in ('need', 'offer')) then
    raise exception 'Choose from the list.';
  end if;
  insert into public.tournament_player_extras (tournament_id, user_id, division, ride, housing)
    values (p_tournament, me, p_division, case when x.travel then p_ride end, case when x.travel then p_housing end)
    on conflict (tournament_id, user_id) do update set division = excluded.division, ride = excluded.ride,
      housing = excluded.housing;
end;
$$;
revoke all on function public.save_my_tournament_extras(uuid, text, text, text) from public, anon;
grant execute on function public.save_my_tournament_extras(uuid, text, text, text) to authenticated;

create function public.coach_mark_registered(p_tournament uuid, p_user uuid, p_registered boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform public.require_feature('tournaments_igla', 'Tournament extras');
  if not exists (select 1 from public.tournament_players
                 where tournament_id = p_tournament and user_id = p_user and status = 'spot') then
    raise exception 'Give them a spot before registering them.';
  end if;
  insert into public.tournament_player_extras (tournament_id, user_id, registered_at, registered_by)
    values (p_tournament, p_user, case when p_registered then now() end, case when p_registered then auth.uid() end)
    on conflict (tournament_id, user_id) do update set registered_at = excluded.registered_at,
      registered_by = excluded.registered_by;
end;
$$;
revoke all on function public.coach_mark_registered(uuid, uuid, boolean) from public, anon;
grant execute on function public.coach_mark_registered(uuid, uuid, boolean) to authenticated;

create function public.forget_closed_lifecycle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.player_intros where user_id = new.id;
  delete from public.tournament_player_extras where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_lifecycle() from public, anon, authenticated;
create trigger forget_closed_lifecycle after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_lifecycle();

create or replace function public.my_club_records() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.record order by x.title, x.at), '[]'::jsonb) from (
    select i.title, i.due_on::timestamptz as at,
      jsonb_build_object('record', i.title, 'expires_on', i.due_on, 'note', i.note) as record
    from public.compliance_items() i where i.person_id = auth.uid()
    union all
    select 'Referee level', null, jsonb_build_object('record', 'Referee level', 'expires_on', null, 'note',
      case r.level when 'mentor' then 'Mentor' else 'Learning' end)
    from public.referees r where r.user_id = auth.uid()
    union all
    select 'ABC certificate', null, jsonb_build_object('record', 'ABC certificate', 'expires_on', p.abc_cert_expires)
    from public.profiles p where p.id = auth.uid() and p.abc_cert_expires is not null
    union all
    select 'Club event', e.starts_at, jsonb_build_object('record', 'Club event', 'event', e.title,
      'starts_at', e.starts_at, 'guests', r.guests, 'shifts', coalesce((
        select jsonb_agg(s.title order by s.sort) from public.event_shift_people w
        join public.event_shifts s on s.id = w.shift_id where s.event_id = e.id and w.user_id = auth.uid()), '[]'))
    from public.event_rsvps r join public.club_events e on e.id = r.event_id where r.user_id = auth.uid()
    union all
    select 'Volunteer shift', v.done_on::timestamptz,
      jsonb_build_object('record', 'Volunteer shift', 'done_on', v.done_on, 'note', v.what)
    from public.volunteer_shifts v where v.user_id = auth.uid()
    union all
    select 'New player introduction', i.created_at, jsonb_build_object('record', 'New player introduction',
      'experience', i.experience, 'swim_member', i.swim_member, 'note', i.about)
    from public.player_intros i where i.user_id = auth.uid()
    union all
    select 'Tournament choices', t.starts_on::timestamptz, jsonb_build_object('record', 'Tournament choices',
      'tournament', t.name, 'division', o.division, 'ride', o.ride, 'housing', o.housing,
      'registered', o.registered_at is not null)
    from public.tournament_player_extras o join public.tournaments t on t.id = o.tournament_id
    where o.user_id = auth.uid()) x
$$;
