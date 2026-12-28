-- Safety and money (Wave 6, PR 18): three switches (incident reporting, the financial aid note and the new-player
-- drop-in limit), the club's own report form and financial aid address in settings, an optional culture pledge, and a
-- reason on every discount code, Complimentary plan and coach's credit so the treasurer can report aid by reason.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false}'::jsonb
$$;

-- What the screens link to. A blank link or address is stored as null.
alter table public.settings
  add column incident_report_url text,
  add column financial_aid_email text,
  add column new_player_dropins integer not null default 3,
  add column new_player_from date not null default '2027-01-01',
  add constraint settings_incident_report_url_check
    check (incident_report_url ~* '^https://[^[:space:]]+$' and char_length(incident_report_url) <= 500),
  add constraint settings_financial_aid_email_check
    check (financial_aid_email ~* '^[^@[:space:]?&]+@[^@[:space:]?&]+\.[^@[:space:]?&]+$'
      and char_length(financial_aid_email) <= 200),
  add constraint settings_new_player_dropins_check check (new_player_dropins between 1 and 50);
comment on column public.settings.incident_report_url is
  'The club''s own incident report form, linked from the Safety and conduct page. The app stores no reports.';
comment on column public.settings.financial_aid_email is
  'Where the financial aid note sends players. Null: secretary@tsunamipolo.org.';
comment on column public.settings.new_player_dropins is
  'Drop-in practices a new player can book before a membership, while new_player_dropin_cap is on.';

comment on column public.settings.new_player_from is
  'Someone whose first practice is on or after this day is a new player, even with a TeamUp account.';

-- Players rely on these, so a change is always in the activity log.
create function public.log_safety_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.current_actor(); changes text;
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(to_jsonb(old), to_jsonb(new),
    '{"incident_report_url": "incident report form", "financial_aid_email": "financial aid email",
      "new_player_dropins": "new-player drop-in limit", "new_player_from": "new-player start date"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_safety_settings() from public, anon, authenticated;
create trigger log_safety_settings after update of incident_report_url, financial_aid_email, new_player_dropins,
  new_player_from on public.settings for each row execute function public.log_safety_settings();

-- The culture pledge is optional, like the privacy policy: missing_agreement() names only the two required kinds.
alter table public.agreements drop constraint agreements_kind_check;
alter table public.agreements add constraint agreements_kind_check
  check (kind in ('code_of_conduct', 'usa_water_polo', 'privacy', 'team_culture_pledge'));

create or replace function public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text,
  p_statements text[] DEFAULT NULL::text[], p_trial_statements text[] DEFAULT NULL::text[], p_ask_again boolean
    DEFAULT true) RETURNS public.agreements
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.agreements; prev public.agreements; st text[]; tst text[]; v int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  st := array(select trim(x) from unnest(coalesce(p_statements, '{}')) x where trim(x) <> '');
  tst := array(select trim(x) from unnest(coalesce(p_trial_statements, '{}')) x where trim(x) <> '');
  if cardinality(tst) > 0 and p_kind <> 'usa_water_polo' then
    raise exception 'Only the USA Water Polo agreement has statements for players on a trial.';
  end if;
  if cardinality(tst) > 0 and cardinality(st) = 0 then
    raise exception 'Add the statements for members too.';
  end if;
  if coalesce(trim(p_body), '') = '' and coalesce(trim(p_url), '') = '' and cardinality(st) = 0 then
    raise exception 'Add the text, a link or the statements to agree to.';
  end if;
  select * into prev from public.current_agreements where kind = p_kind;
  v := coalesce(prev.version, 0) + 1;
  insert into public.agreements (kind, version, title, body, url, statements, trial_statements, counts_from,
    published_by)
  values (p_kind, v,
          coalesce(nullif(trim(p_title), ''), case p_kind when 'privacy' then 'Privacy policy'
                                                          when 'team_culture_pledge' then 'Team culture pledge'
                                                          when 'usa_water_polo' then 'USA Water Polo membership'
                                                          else 'Team code of conduct' end),
          coalesce(p_body, ''), nullif(trim(coalesce(p_url, '')), ''), st, tst,
          case when coalesce(p_ask_again, true) or prev.id is null then v else prev.counts_from end, auth.uid())
  returning * into a;
  return a;
end;
$$;


-- New-player drop-in limit. A new player has no TeamUp account, or came to their first practice on or after
-- settings.new_player_from (James, Dec 28, 2026). An admin can decide for one player.
alter table public.profiles add column new_player boolean;
comment on column public.profiles.new_player is
  'Whether the new-player drop-in limit applies, when an admin has decided. Null: worked out by dropin_exempt().';

-- The first practice someone came to, here or in TeamUp. Events don't count.
create function public.first_practice_at(p_user uuid) returns timestamp with time zone
language sql stable security definer set search_path = '' as $$
  select least(
    (select min(pr.starts_at) from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= now()),
    (select min(a.starts_at) from teamup.attendances a join teamup.customers c on c.email = a.email
      where c.linked_user = p_user and teamup.session_status(a.status, a.starts_at) = 'came'))
$$;
revoke all on function public.first_practice_at(uuid) from public, anon, authenticated;

-- Why the limit doesn't apply to someone, or null when it does. Anyone who has had a membership is past it too.
create function public.dropin_exempt(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.new_player then null
    when not p.new_player then 'lifted'
    when p.role in ('admin', 'coach') then 'staff'
    when exists (select 1 from public.payments y where y.user_id = p.id and y.kind = 'membership' and y.amount_cents
      > 0)
      or exists (select 1 from public.memberships m where m.user_id = p.id
                   and (m.source in ('coach', 'teamup') or m.status in ('active', 'trialing'))) then 'member'
    when exists (select 1 from teamup.customers c where c.linked_user = p.id)
      and (public.first_practice_at(p.id) at time zone 'America/Los_Angeles')::date
        < (select st.new_player_from from public.settings st where st.id = 1) then 'returning'
  end
  from public.profiles p where p.id = p_user
$$;
revoke all on function public.dropin_exempt(uuid) from public, anon, authenticated;

-- Drop-in practices used: booked and paid for (or owed), held while paying, or waiting for. A cancelled booking no
-- longer counts, nor does a practice a membership, credit or coach covered.
create function public.dropins_used(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and pr.kind = 'practice' and not pr.cancelled
    and (s.status = 'waitlist'
      or (s.status = 'pending' and s.hold_expires_at > now())
      or (s.status = 'confirmed' and (s.paid_via in ('stripe', 'manual', 'credit_account')
                                      or (s.paid_via is null and s.owed_since is not null))))
$$;
revoke all on function public.dropins_used(uuid) from public, anon, authenticated;

-- Where someone stands against the limit, or null when it doesn't apply to them for this practice.
create function public.dropin_standing(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare allowed integer;
begin
  if not public.feature_enabled('new_player_dropin_cap') then return null; end if;
  if not exists (select 1 from public.practices where id = p_practice and kind = 'practice') then return null; end if;
  if public.dropin_exempt(p_user) is not null then return null; end if;
  if public.pricing_for(p_user, p_practice) ->> 'via' <> 'stripe' then return null; end if;
  select new_player_dropins into allowed from public.settings where id = 1;
  return jsonb_build_object('used', public.dropins_used(p_user), 'limit', allowed);
end;
$$;
revoke all on function public.dropin_standing(uuid, uuid) from public, anon, authenticated;

create or replace function public.join_problem(p_user uuid, p_practice uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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

create or replace function public.my_price(p_practice uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.pricing_for(auth.uid(), p_practice)
    || jsonb_build_object('opens_at', public.opens_for(auth.uid(), p_practice),
                          'problem', public.join_problem(auth.uid(), p_practice),
                          'warning', public.usaw_warning(auth.uid(), p_practice),
                          'invited', exists (select 1 from public.invites where practice_id = p_practice and user_id
                            = auth.uid()))
    || jsonb_build_object('credit', public.credit_toward(auth.uid(), p_practice),
                          'dropins', public.dropin_standing(auth.uid(), p_practice));
$$;


-- The player's own key joins the locks below, in the same order, so two claims at once for practices in different
-- months can't both take a new player's last drop-in.
create or replace function public.claim_spot(p_practice uuid, p_role text) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
        bucket bigint;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been cancelled.'; end if;
  -- 028: open until 3 days after the start (settings.late_booking_hours), or until the end if that is later.
  if public.booking_closes_at(p_practice) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  for bucket in
    select distinct hashtextextended(
      user_id::text || ':' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
    ) from (
      select user_id from public.signups where practice_id = p_practice and status = 'waitlist'
      union select me.id
    ) affected
    union select hashtextextended('tsunami.dropins:' || me.id, 0)
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  -- Holds that have lapsed here, anyone's: cancel them as the hold worker would, and let the waitlist take those spots
  -- in order before this claim is decided.
  update public.signups
    set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and status = 'pending' and hold_expires_at <= now();
  if found then perform public.promote_waitlist(p_practice); end if;
  why := public.join_problem(me.id, p_practice);
  if why is not null then raise exception '%', why; end if;

  if exists (select 1 from public.signups where practice_id = p_practice and user_id = me.id
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this.';
  end if;

  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(p_practice, p_role) < cap then
    price := public.pricing_for(me.id, p_practice);
    if price ->> 'via' = 'stripe' then
      insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int,
              now() + make_interval(mins => st.hold_minutes))
      returning * into s;
      -- 029: account credit first; a hold it covers in full is confirmed at once.
      perform public.use_account_credit(s.id);
      select * into s from public.signups where id = s.id;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid)
      returning * into s;
    end if;
  elsif pr.starts_at <= now() then
    -- 028: nobody would be promoted from a waitlist once it has started (promote_waitlist), so don't start one.
    raise exception 'This one has started and is full.';
  else
    insert into public.signups (practice_id, user_id, role, status) values (p_practice, me.id, p_role, 'waitlist')
    returning * into s;
  end if;
  return s;
end;
$$;


-- What an admin sees on a member's page: why they have Complimentary, and where they stand as a new player. Shown while
-- the limit is off too, so an admin can sort out who is new before turning it on.
create function public.coach_member_standing(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'comp_reason', (select m.grant_reason from public.memberships m where m.user_id = p_user),
    'dropins', jsonb_build_object(
      'on', public.feature_enabled('new_player_dropin_cap'),
      'used', public.dropins_used(p_user), 'exempt', public.dropin_exempt(p_user),
      'set', (select p.new_player from public.profiles p where p.id = p_user),
      'limit', (select st.new_player_dropins from public.settings st where st.id = 1)));
end;
$$;

-- An admin decides whether someone counts as a new player. Null goes back to working it out.
create function public.coach_set_new_player(p_user uuid, p_new boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.profiles set new_player = p_new
    where id = p_user and closed_at is null and new_player is distinct from p_new;
  if found then
    perform public.log_action((select auth.uid()), 'new_player', p_user, null,
      public.person_name(p_user) || case when p_new then ': set as a new player'
        when not p_new then ': set as not a new player' else ': new player worked out automatically' end);
  elsif not exists (select 1 from public.profiles where id = p_user and closed_at is null) then
    raise exception 'No such player.';
  end if;
end;
$$;

-- Why a discount, free plan or credit was given, for the club's financial aid reporting. Null: not recorded.
alter table public.discount_codes add column grant_reason text
  constraint discount_codes_grant_reason_check check (grant_reason in ('scholarship', 'board_50', 'coach', 'promo',
    'other'));
alter table public.memberships add column grant_reason text
  constraint memberships_grant_reason_check check (grant_reason in ('scholarship', 'board_50', 'coach', 'promo',
    'other'));
alter table public.credits add column grant_reason text
  constraint credits_grant_reason_check check (grant_reason in ('scholarship', 'board_50', 'coach', 'promo', 'other'));
comment on column public.memberships.grant_reason is
  'Why Complimentary was last given. Kept after it ends, so earlier free practices are still reported under it.';

-- These gain a last argument, so the old versions go. A page still open from before the change leaves it out: a new
-- grant then has no reason, and an edited code keeps the one it had.
drop function public.coach_save_discount_code(uuid, text, integer, date, date, integer, boolean, uuid[], boolean, text);
drop function public.coach_set_complimentary(uuid, boolean, text);
drop function public.coach_grant_credits(uuid, text[], integer, date, text);
drop function public.coach_discount_codes();
drop function public.coach_member_credits(uuid);

create function public.coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends
  date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text,
  p_grant_reason text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare cur public.discount_codes; code_ text := upper(btrim(coalesce(p_code, ''))); plans uuid[] :=
  coalesce(p_plans, '{}');
  id_ uuid; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if code_ !~ '^[A-Z0-9_-]{3,30}$' then raise exception 'A code is 3 to 30 letters, numbers, dashes or underscores.';
    end if;
  if p_percent is null or p_percent < 1 or p_percent > 99 then
    raise exception 'The discount is 1 to 99%%. For free access, give the Complimentary plan.';
  end if;
  if p_starts is null then raise exception 'Pick the first day the code can be used.'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The last day is before the first day.'; end if;
  if p_max_uses is not null and p_max_uses < 1 then raise exception
    'The usage limit is at least 1, or blank for no limit.'; end if;
  if not coalesce(p_practices, false) and cardinality(plans) = 0 then
    raise exception 'Pick what the code is for: drop-in practices, memberships, or both.';
  end if;
  if exists (select 1 from unnest(plans) x where not exists (select 1 from public.plans pl where pl.id = x and
    pl.billing <> 'coach')) then
    raise exception 'Codes can only be for memberships players buy.';
  end if;
  if exists (select 1 from public.discount_codes where code = code_ and id is distinct from p_id) then
    raise exception 'There is already a code %.', code_;
  end if;
  if p_id is null then
    insert into public.discount_codes (code, percent_off, starts_on, ends_on, max_uses, for_practices, plan_ids,
      active, note, grant_reason,
                                       created_by, updated_by)
      values (code_, p_percent, p_starts, p_ends, p_max_uses, coalesce(p_practices, false), plans, coalesce(p_active,
        true),
              coalesce(p_note, ''), nullif(p_grant_reason, ''), auth.uid(), auth.uid())
      returning id into id_;
    return id_;
  end if;
  select * into cur from public.discount_codes where id = p_id for update;
  if not found then raise exception 'No such code.'; end if;
  used := public.code_uses(cur.id);
  if used > 0 and (code_ <> cur.code or p_percent <> cur.percent_off or coalesce(p_practices, false) <>
    cur.for_practices
                   or not (plans @> cur.plan_ids and cur.plan_ids @> plans)) then
    raise exception 'People have used this code, so its name, discount and what it is for cannot change. End it and '
      'make a new code.';
  end if;
  update public.discount_codes set code = code_, percent_off = p_percent, starts_on = p_starts, ends_on = p_ends,
    max_uses = p_max_uses, for_practices = coalesce(p_practices, false), plan_ids = plans, active =
      coalesce(p_active, true),
    note = coalesce(p_note, ''), grant_reason = nullif(coalesce(p_grant_reason, grant_reason), ''),
    updated_at = now(), updated_by = auth.uid()
  where id = p_id;
  return p_id;
end;
$_$;

create function public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text, p_grant_reason text DEFAULT
  NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare m public.memberships; cur public.plans; comp uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such player.'; end if;
  select id into comp from public.plans where billing = 'coach' order by sort limit 1;
  select * into m from public.memberships where user_id = p_user for update;
  select * into cur from public.plans where id = m.plan_id;
  if p_on then
    if m.user_id is not null and m.plan_id is distinct from comp and public.member_covers(p_user, now()) then
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it '
        'ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is cancelled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
      cancel_at_period_end,
                                    source, note, granted_by, grant_reason, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(),
        nullif(coalesce(p_grant_reason, case when m.plan_id = comp and m.status = 'active' then m.grant_reason end),
          ''), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), grant_reason = excluded.grant_reason, reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.';
      end if;
    update public.memberships set status = 'canceled', current_period_end = now(), note = coalesce(nullif(p_note,
      ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

create function public.coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text,
  p_grant_reason text DEFAULT NULL::text) RETURNS public.credits
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c public.credits;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Give at least one credit.'; end if;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source, created_by, grant_reason)
    values (p_user, coalesce(nullif(p_kinds, '{}'), '{practice}'), p_count, p_expires, coalesce(p_note, ''), 'coach',
      auth.uid(),
      nullif(p_grant_reason, ''))
    returning * into c;
  perform public.membership_activated(p_user);
  return c;
end;
$$;

create function public.coach_discount_codes() RETURNS TABLE(id uuid, code text, percent_off integer, starts_on date,
  ends_on date, max_uses integer, for_practices boolean, plan_ids uuid[], plan_names text[], active boolean, note
    text, uses integer, drop_in_uses integer, membership_uses integer, saved_by integer, memberships_on_it integer,
      status text, updated_at timestamp with time zone, updated_by_name text, grant_reason text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.code, c.percent_off, c.starts_on, c.ends_on, c.max_uses, c.for_practices, c.plan_ids,
    coalesce(array(select pl.name from public.plans pl where pl.id = any (c.plan_ids) order by pl.sort,
      pl.amount_cents), '{}'),
    c.active, c.note, public.code_uses(c.id),
    (select count(*) from public.signups s where s.discount_code_id = c.id
       and ((s.status = 'confirmed' and s.paid_via = 'stripe') or (s.status = 'pending' and s.hold_expires_at >
         now())))::int,
    (select count(*) from public.discount_uses u where u.code_id = c.id)::int,
    (select count(*) from public.profiles p where p.discount_code_id = c.id)::int,
    (select count(*) from public.memberships m where m.discount_code_id = c.id and m.stripe_subscription_id is not null
       and m.status in ('active', 'trialing', 'past_due') and not m.cancel_at_period_end)::int,
    case when not c.active then 'off'
         when c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'ended'
         when c.starts_on > (now() at time zone 'America/Los_Angeles')::date then 'scheduled'
         when c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then 'used_up'
         else 'live' end,
    c.updated_at, trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), c.grant_reason
  from public.discount_codes c left join public.profiles u on u.id = c.updated_by
  order by c.active desc, c.created_at desc;
end;
$$;

create function public.coach_member_credits(p_user uuid) RETURNS TABLE(id uuid, kinds text[], granted integer,
  left_count integer, expires_on date, note text, source text, created_at timestamp with time zone,
  grant_reason text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.kinds, c.granted, public.credits_left(c.id), c.expires_on, c.note, c.source, c.created_at,
    c.grant_reason
  from public.credits c where c.user_id = p_user order by c.created_at desc;
end;
$$;


-- What the club gave away in a period, by reason. Practices count on the day they were held, at the practice's
-- drop-in price; membership discounts on the day they were charged.
create function public.admin_grants_by_reason(p_start date, p_end date)
returns table (reason text, source text, players bigint, uses bigint, value_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  return query
  with held as (
    select s.user_id, s.paid_via, s.amount_cents, s.credit_cents, s.owed_since, s.no_show, s.credit_id,
      s.discount_code_id, pr.fee_cents
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.status = 'confirmed' and not pr.cancelled and pr.ends_at <= now()
      and pr.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and pr.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
  ), given as (
    select m.grant_reason as why, 'complimentary' as what, x.user_id, x.fee_cents::bigint as cents
      from held x left join public.memberships m on m.user_id = x.user_id
      where x.paid_via = 'comp' and not x.no_show
    union all
    select c.grant_reason, 'credits', x.user_id, x.fee_cents
      from held x join public.credits c on c.id = x.credit_id where x.paid_via = 'credit' and c.source = 'coach'
    union all
    select d.grant_reason, 'practice_discounts', x.user_id,
        greatest(x.fee_cents - coalesce(x.amount_cents, 0) - x.credit_cents, 0)
      from held x join public.discount_codes d on d.id = x.discount_code_id
      where x.owed_since is null and x.paid_via in ('stripe', 'credit_account', 'manual')
    union all
    select d.grant_reason, 'membership_discounts', u.user_id, u.amount_off_cents
      from public.discount_uses u join public.discount_codes d on d.id = u.code_id
      where u.created_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
        and u.created_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
  )
  select g.why, g.what, count(distinct g.user_id), count(*), coalesce(sum(g.cents), 0)::bigint
  from given g group by g.why, g.what
  order by array_position(array['scholarship', 'board_50', 'coach', 'promo', 'other'], g.why), g.what;
end;
$$;

revoke all on function public.coach_save_discount_code(uuid, text, integer, date, date, integer, boolean, uuid[],
  boolean, text, text)
  from public, anon;
grant execute on function public.coach_save_discount_code(uuid, text, integer, date, date, integer, boolean, uuid[],
  boolean, text, text)
  to authenticated;
revoke all on function public.coach_set_complimentary(uuid, boolean, text, text) from public, anon;
grant execute on function public.coach_set_complimentary(uuid, boolean, text, text) to authenticated;
revoke all on function public.coach_grant_credits(uuid, text[], integer, date, text, text) from public, anon;
grant execute on function public.coach_grant_credits(uuid, text[], integer, date, text, text) to authenticated;
revoke all on function public.coach_discount_codes() from public, anon;
grant execute on function public.coach_discount_codes() to authenticated;
revoke all on function public.coach_member_credits(uuid) from public, anon;
grant execute on function public.coach_member_credits(uuid) to authenticated;
revoke all on function public.coach_member_standing(uuid) from public, anon;
grant execute on function public.coach_member_standing(uuid) to authenticated;
revoke all on function public.coach_set_new_player(uuid, boolean) from public, anon;
grant execute on function public.coach_set_new_player(uuid, boolean) to authenticated;
revoke all on function public.admin_grants_by_reason(date, date) from public, anon;
grant execute on function public.admin_grants_by_reason(date, date) to authenticated;
