-- Adults only (James, Dec 24 2026: no accounts for players under 18). The app asked for a birthday but took any age.
--  * A player can't save a birthday that makes them under 18, so that birthday isn't kept.
--  * If one got in another way (an import, or before this), they can't book, be added by a coach, or buy a
--    membership or a pack until it is corrected. What they already have stays, for the club to sort out.
--  * The data download says what it leaves out (coaches' notes and the log of changes).

-- 18 on the birthday itself, by the club's calendar; someone born on 29 February turns 18 on 1 March.
create function public.under_18(p_birthday date) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_birthday > ((now() at time zone 'America/Los_Angeles')::date - interval '18 years')::date, false)
$$;

create function public.is_under_18(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select public.under_18(birthday) from public.profiles where id = p_user), false)
$$;

create function public.under_18_message() returns text
language sql immutable set search_path = '' as $$
  select 'Your birthday says you''re under 18, and this app is for adults only. If it''s wrong, correct it on your '
    || 'Account page. If it''s right, email secretary@tsunamipolo.org.'
$$;

-- Only for what players save themselves: an import with one such birthday must not fail as a whole. A date in the
-- future is left to profile_missing, which asks for the birthday again.
create function public.profile_adults_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.id = auth.uid() and new.birthday <= current_date and public.under_18(new.birthday) then
    raise exception '%', public.under_18_message();
  end if;
  return new;
end $$;
-- Named to run after usawp_clear_status, which can fill in the birthday of the membership a player picks.
create trigger zz_adults_only before update on public.profiles
  for each row when (new.birthday is distinct from old.birthday)
  execute function public.profile_adults_only();

-- Players are stopped in join_problem before this; it is for coaches adding someone at the pool.
create function public.signup_adults_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_under_18(new.user_id) then
    raise exception 'Their birthday says they are under 18. If it is wrong, ask them to correct it on their Account '
      'page.';
  end if;
  return new;
end $$;
create trigger signup_adults_only before insert on public.signups
  for each row when (not new.from_teamup) execute function public.signup_adults_only();

revoke execute on function public.under_18(date), public.is_under_18(uuid), public.under_18_message(),
  public.profile_adults_only(), public.signup_adults_only() from public, anon, authenticated, service_role;

create or replace function public.profile_problem(p_user uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare missing text[] := public.profile_missing(p_user);
begin
  if public.is_under_18(p_user) then return public.under_18_message(); end if;
  if cardinality(missing) > 0 then
    return 'Complete your details on your Account page first (missing: ' || array_to_string(missing, ', ') || ').';
  end if;
  if (select profile_confirmed_at from public.profiles where id = p_user) is null then
    return 'Confirm your details on your Account page first.';
  end if;
  return null;
end;
$$;

create or replace function public.pack_problem(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when public.is_under_18(p_user) then public.under_18_message()
              when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              when not public.bootcamp_scheduled() then 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
              else public.pack_owned(p_user) end;
$$;

create or replace function public.membership_terms_before_codes(p_user uuid, p_plan uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pl public.plans; m public.memberships; cur public.plans; covering boolean;
begin
  if public.is_under_18(p_user) then return jsonb_build_object('problem', public.under_18_message()); end if;
  select * into pl from public.plans where id = p_plan and active and billing <> 'coach';
  if not found then return jsonb_build_object('problem', 'That plan is not available.'); end if;
  select * into m from public.memberships where user_id = p_user;
  if not found then return jsonb_build_object('problem', null, 'starts_at', null); end if;
  select * into cur from public.plans where id = m.plan_id;
  if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
    return jsonb_build_object('problem', 'Your membership payment has not gone through. '
                                         || 'Update it with Manage billing on your Account page.');
  end if;
  if m.stripe_subscription_id is not null and m.status in ('active', 'trialing') and not m.cancel_at_period_end then
    return jsonb_build_object('problem', 'Your membership renews by itself. To switch plans, cancel it with '
                                         || 'Manage billing; a new one bought after that starts when the current '
                                         || 'one ends.');
  end if;
  covering := public.member_covers(p_user, now());
  if covering and cur.billing = 'coach' then
    return jsonb_build_object('problem', 'You are on the Complimentary plan, so you do not need to buy one.');
  end if;
  if covering and m.current_period_end is null then
    return jsonb_build_object('problem', 'You already have a membership.');
  end if;
  if covering then return jsonb_build_object('problem', null, 'starts_at', m.current_period_end); end if;
  return jsonb_build_object('problem', null, 'starts_at', null);
end;
$$;

create or replace function public.my_data() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'usawp'
    AS $$
declare base jsonb := public.my_data_before_credit();
begin
  base := base || jsonb_build_object('about', (base ->> 'about') || ' It leaves out coaches'' notes and the coaches'' '
    || 'log of changes. To ask about those, email secretary@tsunamipolo.org.');
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number,
                                                                           'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb),
                   'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                                 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                                 where x.user_id = auth.uid() and b.kind = 'usa_water_polo' and x.on_trial is not null
                                 order by b.version desc limit 1)));
end;
$$;
