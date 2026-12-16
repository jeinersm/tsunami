-- 030: pausing a membership, for an injury or travel (TEAMUP_AUDIT.md: TeamUp's "hold"; needed at launch).
--
-- An admin pauses a member from one date to another (Pacific dates, both included). Practices on those days are not
-- covered: they are priced as drop-ins, and the member's tier is drop-in. The membership itself is untouched (they
-- still have it, so they can't buy a second one), and its renewal moves later by the number of paused days, so they
-- lose nothing and gain nothing:
--   * Stripe subscriptions: the pause-membership Edge Function moves the next charge (trial_end) by the days the
--     member's pauses add up to, and notes that total on the subscription so a retry never moves it twice.
--   * One-payment, TeamUp and coach memberships: their end date (current_period_end) moves here, in the database.
-- A pause must start before the next renewal, so the renewal date never moves for a pause that hasn't begun in the
-- paid period (otherwise cancelling before the pause would keep the extra days). Pauses can't overlap or start in the
-- past. Removing one that hasn't started undoes it; ending one early keeps only the days already paused.

create table if not exists public.membership_pauses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  note text check (char_length(note) <= 500),
  shift_days int not null default 0 check (shift_days >= 0),
  stripe_subscription_id text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  check (ends_on >= starts_on)
);
create index if not exists membership_pauses_user_idx on public.membership_pauses (user_id, starts_on);
create index if not exists membership_pauses_created_by_idx on public.membership_pauses (created_by);
alter table public.membership_pauses enable row level security;
revoke all on public.membership_pauses from anon, authenticated;
comment on table public.membership_pauses is 'Membership pauses. shift_days: how many days the renewal moved for this one (0 once removed).';

-- Is this person's membership paused at this moment (its Pacific date)?
create or replace function public.paused_on(p_user uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membership_pauses
                 where user_id = p_user and removed_at is null
                   and (p_at at time zone 'America/Los_Angeles')::date between starts_on and ends_on);
$$;

-- Covered for a practice at p_at: a membership (008's member_covers) that isn't paused then. member_covers itself
-- still means "has a membership", which purchases and Stripe's webhooks rely on.
create or replace function public.member_covers_at(p_user uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select public.member_covers(p_user, p_at) and not public.paused_on(p_user, p_at);
$$;

-- tier_of (003), allowance_for (005) and the price before codes (005, renamed in 009) ask member_covers_at.
create or replace function public.tier_of(p_user uuid, p_at timestamptz default now()) returns public.tiers
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles; t public.tiers;
begin
  select * into p from public.profiles where id = p_user;
  if p.tier_id is not null and (p.tier_until is null or p.tier_until >= (p_at at time zone 'America/Los_Angeles')::date) then
    select * into t from public.tiers where id = p.tier_id;
    if found then return t; end if;
  end if;
  select * into t from public.tiers
  where auto = case when public.member_covers_at(p_user, p_at) then 'member' else 'drop_in' end;
  return t;
end;
$$;

create or replace function public.allowance_for(p_user uuid, p_at timestamptz) returns int
language sql stable security definer set search_path = public as $$
  select case when not public.member_covers_at(p_user, p_at) then 0
              else (select case when pl.id is null or not ('practice' = any (pl.covers)) then 0 else pl.practices_per_month end
                    from public.memberships m left join public.plans pl on pl.id = m.plan_id where m.user_id = p_user) end;
$$;

create or replace function public.pricing_before_codes(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; pl public.plans; used int; credit uuid; out jsonb;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return jsonb_build_object('via', 'blocked', 'amount', 0, 'tier', t.name); end if;
  if pr.fee_cents = 0 then return jsonb_build_object('via', 'free', 'amount', 0, 'tier', t.name); end if;

  if public.member_covers_at(p_user, pr.starts_at) then
    select pl2.* into pl from public.memberships m join public.plans pl2 on pl2.id = m.plan_id where m.user_id = p_user;
    if pl.id is not null and pr.kind = any (pl.covers) then
      if pl.billing = 'coach' then
        return jsonb_build_object('via', 'comp', 'amount', 0, 'plan', pl.name, 'tier', t.name);
      end if;
      if pl.practices_per_month is null then
        return jsonb_build_object('via', 'membership', 'amount', 0, 'plan', pl.name, 'unlimited', true, 'tier', t.name);
      end if;
      used := public.membership_used(p_user, pr.starts_at);
      if used < pl.practices_per_month then
        return jsonb_build_object('via', 'membership', 'amount', 0, 'used', used, 'allowance', pl.practices_per_month,
                                  'plan', pl.name, 'tier', t.name);
      end if;
    end if;
  end if;

  credit := public.credit_for(p_user, pr.kind, pr.starts_at);
  if credit is not null then
    return jsonb_build_object('via', 'credit', 'amount', 0, 'credit_id', credit, 'credits_left', public.credits_left(credit),
                              'tier', t.name);
  end if;

  out := jsonb_build_object('via', 'stripe', 'amount', pr.fee_cents, 'tier', t.name);
  if used is not null then out := out || jsonb_build_object('used', used, 'allowance', pl.practices_per_month); end if;
  return out;
end;
$$;

-- Moves a database-kept end date (not Stripe's) by p_days.
create or replace function public.shift_membership_end(p_user uuid, p_days int) returns void
language sql security definer set search_path = public as $$
  update public.memberships set current_period_end = current_period_end + make_interval(days => p_days), updated_at = now()
  where user_id = p_user and stripe_subscription_id is null and current_period_end is not null and p_days <> 0;
$$;

create or replace function public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.memberships; today date := (now() at time zone 'America/Los_Angeles')::date; days int; pid uuid;
        renew date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into m from public.memberships where user_id = p_user for update;
  if not found or not public.member_covers(p_user, now()) then raise exception 'They have no membership to pause.'; end if;
  if m.status = 'past_due' then raise exception 'Their last payment failed. Sort that out before pausing.'; end if;
  if p_starts is null or p_ends is null then raise exception 'Pick the first and last day of the pause.'; end if;
  if p_starts < today then raise exception 'A pause cannot start in the past.'; end if;
  if p_ends < p_starts then raise exception 'The last day is before the first.'; end if;
  days := p_ends - p_starts + 1;
  if days > 180 then raise exception 'A pause can be 180 days at most.'; end if;
  renew := (m.current_period_end at time zone 'America/Los_Angeles')::date;
  if renew is not null and p_starts >= renew then
    raise exception 'Start the pause before their next renewal on %. To pause later, add it after that renewal.',
      to_char(renew, 'FMDy FMMon FMDD');
  end if;
  if exists (select 1 from public.membership_pauses where user_id = p_user and removed_at is null
             and starts_on <= p_ends and ends_on >= p_starts) then
    raise exception 'That overlaps a pause they already have.';
  end if;
  insert into public.membership_pauses (user_id, starts_on, ends_on, note, shift_days, stripe_subscription_id, created_by)
    values (p_user, p_starts, p_ends, nullif(trim(coalesce(p_note, '')), ''), days, m.stripe_subscription_id, auth.uid())
    returning id into pid;
  perform public.shift_membership_end(p_user, days);
  perform public.log_action(auth.uid(), 'membership_pause', p_user, null,
    'Paused ' || public.person_name(p_user) || '''s membership ' || to_char(p_starts, 'FMMon FMDD') || '–'
      || to_char(p_ends, 'FMMon FMDD') || ' (' || public.plural_text(days, 'day') || ')');
  return jsonb_build_object('id', pid, 'shift_days', days, 'stripe_subscription_id', m.stripe_subscription_id);
end;
$$;

-- Remove a pause that hasn't started, or end one early (today is no longer paused).
create or replace function public.coach_end_pause(p_pause uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pz public.membership_pauses; today date := (now() at time zone 'America/Los_Angeles')::date; days int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pz from public.membership_pauses where id = p_pause and removed_at is null for update;
  if not found then raise exception 'Pause not found.'; end if;
  perform 1 from public.memberships where user_id = pz.user_id for update;
  if pz.ends_on < today then raise exception 'That pause is already over.'; end if;
  if pz.starts_on >= today then
    days := 0;
    update public.membership_pauses set removed_at = now(), shift_days = 0 where id = pz.id;
  else
    days := today - pz.starts_on;
    update public.membership_pauses set ends_on = today - 1, shift_days = days where id = pz.id;
  end if;
  perform public.shift_membership_end(pz.user_id, days - pz.shift_days);
  perform public.log_action(auth.uid(), 'membership_pause', pz.user_id, null,
    case when days = 0 then 'Removed the pause on ' else 'Ended early the pause on ' end || public.person_name(pz.user_id)
      || '''s membership (' || to_char(pz.starts_on, 'FMMon FMDD') || '–' || to_char(pz.ends_on, 'FMMon FMDD') || ')');
  return jsonb_build_object('id', pz.id, 'shift_days', days, 'stripe_subscription_id', pz.stripe_subscription_id);
end;
$$;

-- For the Edge Function: the member's current subscription, and the days its renewal should have moved in total.
create or replace function public.pause_stripe_target(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('subscription', m.stripe_subscription_id,
    'days', coalesce((select sum(shift_days) from public.membership_pauses
                      where user_id = p_user and stripe_subscription_id = m.stripe_subscription_id), 0)::int)
  from public.memberships m where m.user_id = p_user;
$$;

-- Admins: pauses that are on or coming (with the last 60 days), for one person or everyone.
create or replace function public.coach_pauses(p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'user_id', z.user_id, 'name', public.person_name(z.user_id),
                                                       'starts_on', z.starts_on, 'ends_on', z.ends_on, 'shift_days', z.shift_days,
                                                       'note', z.note, 'stripe', z.stripe_subscription_id is not null,
                                                       'created_at', z.created_at)
                                    order by z.starts_on desc)
                   from public.membership_pauses z
                   where z.removed_at is null and (p_user is null or z.user_id = p_user)
                     and z.ends_on >= (now() at time zone 'America/Los_Angeles')::date - 60), '[]'::jsonb);
end;
$$;

-- The member sees their pause (on now, or the next one).
alter function public.my_membership() rename to my_membership_before_pause;
create or replace function public.my_membership() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return public.my_membership_before_pause() || jsonb_build_object('pause', (
    select jsonb_build_object('starts_on', z.starts_on, 'ends_on', z.ends_on, 'now', z.starts_on <= (now() at time zone 'America/Los_Angeles')::date)
    from public.membership_pauses z
    where z.user_id = auth.uid() and z.removed_at is null and z.ends_on >= (now() at time zone 'America/Los_Angeles')::date
    order by z.starts_on limit 1));
end;
$$;

revoke execute on function public.paused_on(uuid, timestamptz), public.member_covers_at(uuid, timestamptz),
  public.shift_membership_end(uuid, int), public.pause_stripe_target(uuid), public.my_membership_before_pause(),
  public.tier_of(uuid, timestamptz), public.allowance_for(uuid, timestamptz), public.pricing_before_codes(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.pause_stripe_target(uuid) to service_role;
revoke execute on function public.coach_save_pause(uuid, date, date, text), public.coach_end_pause(uuid),
  public.coach_pauses(uuid), public.my_membership() from public, anon;
grant execute on function public.coach_save_pause(uuid, date, date, text), public.coach_end_pause(uuid),
  public.coach_pauses(uuid), public.my_membership() to authenticated;

-- Closing an account (015): the dates of its pauses stay with the membership's history, the reasons (which can be
-- about health) go.
create or replace function public.forget_closed_030() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.membership_pauses set note = null where user_id = new.id;
  return null;
end;
$$;
drop trigger if exists profiles_closed_030 on public.profiles;
create trigger profiles_closed_030 after update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_030();
revoke execute on function public.forget_closed_030() from public, anon, authenticated;
