-- 005: TeamUp's rules (James's decisions, Dec 12 2026). These replace earlier answers where they differ.
--
--   Refunds        Cancelling 2 hours or more before the start: full refund. Later: late cancel, no refund. A member's
--                  late cancel still uses one of their 8 practices that month.
--   Opening        Signups open 7 days before the start, for everyone.
--   Waitlist       A spot that opens more than 3 hours before the start goes straight to the next person in line if
--                  their membership (practices left, or Complimentary) or practice credits cover it. Inside 3 hours,
--                  and for anyone who has to pay, the next person gets 30 minutes to claim it (and pay). Line order is
--                  kept: someone further back never jumps ahead. Each promotion queues an email with a link.
--   Quiet hours    From 8 PM to 9 AM (Pacific) claim windows and cancel cutoffs stop counting: a 30-minute claim
--                  window opened at 10 PM runs 9:00-9:30 AM, and "2 hours before" a 9:30 AM start is 6:30 PM the day
--                  before.
--   Sessions       Practices, events, Olympic Club ($20, set in settings) and bootcamps (coach-created, own price).
--                  Goalies and field players start at the same time.
--   Plans          Paid memberships cover practices only, 8 a month. The annual plan is one payment for 365 days; a
--                  renewal starts when the current membership ends. Complimentary is a hidden $0 plan only coaches
--                  give: unlimited practices, Olympic Club and bootcamps, and the only thing that makes Olympic Club
--                  free.
--   Tiers          Never cover fees. They only control who can sign up (Blocked) and early access.
--   Credits        Practice credits (for example a TeamUp class pack): used before any card charge, given back on a
--                  cancel in time, used up by a late cancel.
--   Agreements     The code of conduct and the USA Water Polo agreement (two statements, each ticked) are required;
--                  the privacy policy is optional.
--   USA Water Polo The number and expiry date are required profile fields. An expiry before a session warns the
--                  player (and coaches, on the signup) but never blocks the booking.
--   Profile        Every field is required (address line 2 and medical notes are optional; the USA Water Polo number
--                  and expiry included), and each player confirms their details once
--                  (again after TeamUp history is connected). Signups stay blocked until then, like the code of
--                  conduct. Profiles are visible only to the player and coaches.
--   Email          An outbox. Nothing is sent until an email provider is connected.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists auto_promote_hours int not null default 3 check (auto_promote_hours >= 0),
  add column if not exists quiet_start time default '20:00',
  add column if not exists quiet_end time default '09:00',
  add column if not exists olympic_club_cents int not null default 2000 check (olympic_club_cents >= 0),
  add column if not exists site_url text not null default 'https://signup.tsunamipolo.org';
comment on column public.settings.auto_promote_hours is 'A spot opening more than this many hours before the start goes straight to a covered member on the waitlist.';
comment on column public.settings.quiet_start is 'Claim windows and cancel cutoffs stop counting from this time (Pacific)...';
comment on column public.settings.quiet_end is '...until this time. Equal or empty: no quiet hours.';
comment on column public.settings.promo_hold_minutes is 'Minutes (not counting quiet hours) the next person on the waitlist has to claim an open spot.';

alter table public.settings
  alter column opens_hours set default 168,
  alter column cancel_hours set default 2,
  alter column full_refund_hours set default 2,
  alter column late_refund_pct set default 0,
  alter column promo_hold_minutes set default 30;
update public.settings set opens_hours = 168, cancel_hours = 2, full_refund_hours = 2, late_refund_pct = 0,
  promo_hold_minutes = 30;

-- ---------------------------------------------------------------------------
-- Quiet hours: time that does not count towards claim windows and cancel cutoffs
-- ---------------------------------------------------------------------------

create or replace function public.in_quiet(p_local timestamp, p_qs time, p_qe time) returns boolean
language sql immutable as $$
  select case when p_qs is null or p_qe is null or p_qs = p_qe then false
              when p_qs > p_qe then p_local::time >= p_qs or p_local::time < p_qe
              else p_local::time >= p_qs and p_local::time < p_qe end;
$$;

-- p_at moved by p_minutes (negative = earlier), counting only time outside quiet hours.
create or replace function public.shift_counting(p_at timestamptz, p_minutes numeric) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  tz constant text := 'America/Los_Angeles';
  qs time; qe time; loc timestamp; left_ interval; edge timestamp; n int := 0;
begin
  select quiet_start, quiet_end into qs, qe from public.settings;
  if p_minutes = 0 or qs is null or qe is null or qs = qe then
    return p_at + make_interval(secs => p_minutes * 60);
  end if;
  loc := p_at at time zone tz;
  left_ := make_interval(secs => abs(p_minutes) * 60);
  while left_ > interval '0' loop
    n := n + 1;
    if n > 10000 then raise exception 'shift_counting: too many steps'; end if;
    if p_minutes > 0 then
      if public.in_quiet(loc, qs, qe) then
        edge := loc::date + qe; if edge <= loc then edge := edge + interval '1 day'; end if;
        loc := edge;
      else
        edge := loc::date + qs; if edge <= loc then edge := edge + interval '1 day'; end if;
        if edge - loc >= left_ then loc := loc + left_; left_ := interval '0';
        else left_ := left_ - (edge - loc); loc := edge; end if;
      end if;
    else
      if public.in_quiet(loc - interval '1 microsecond', qs, qe) then
        edge := loc::date + qs; if edge >= loc then edge := edge - interval '1 day'; end if;
        loc := edge;
      else
        edge := loc::date + qe; if edge > loc then edge := edge - interval '1 day'; end if;
        if loc - edge >= left_ then loc := loc - left_; left_ := interval '0';
        else left_ := left_ - (loc - edge); loc := edge; end if;
      end if;
    end if;
  end loop;
  return loc at time zone tz;
end;
$$;

-- Minutes between two times that are outside quiet hours (negative when p_to is before p_from).
create or replace function public.counting_minutes(p_from timestamptz, p_to timestamptz) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare
  tz constant text := 'America/Los_Angeles';
  qs time; qe time; loc timestamp; stop timestamp; total interval := interval '0'; edge timestamp; n int := 0;
begin
  if p_to = p_from then return 0; end if;
  if p_to < p_from then return -public.counting_minutes(p_to, p_from); end if;
  select quiet_start, quiet_end into qs, qe from public.settings;
  if qs is null or qe is null or qs = qe then return extract(epoch from p_to - p_from) / 60; end if;
  loc := p_from at time zone tz;
  stop := p_to at time zone tz;
  while loc < stop loop
    n := n + 1;
    if n > 10000 then raise exception 'counting_minutes: too many steps'; end if;
    if public.in_quiet(loc, qs, qe) then
      edge := loc::date + qe; if edge <= loc then edge := edge + interval '1 day'; end if;
      loc := least(edge, stop);
    else
      edge := loc::date + qs; if edge <= loc then edge := edge + interval '1 day'; end if;
      total := total + (least(edge, stop) - loc);
      loc := least(edge, stop);
    end if;
  end loop;
  return extract(epoch from total) / 60;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sessions: Olympic Club and bootcamps
-- ---------------------------------------------------------------------------

alter table public.practices drop constraint if exists practices_kind_check;
alter table public.practices add constraint practices_kind_check
  check (kind in ('practice', 'event', 'olympic_club', 'bootcamp'));

create or replace function public.practice_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.settings; delta interval;
begin
  select * into st from public.settings;
  if tg_op = 'INSERT' then
    if new.fee_cents is null then
      if new.kind in ('event', 'bootcamp') then raise exception 'Set a price (0 for free).'; end if;
      new.fee_cents := case new.kind when 'olympic_club' then st.olympic_club_cents else st.drop_in_cents end;
    end if;
    if new.opens_at is null then
      new.opens_at := case when new.opens_by_tier then new.starts_at - make_interval(hours => st.opens_hours) else now() end;
    end if;
    if new.cancel_by is null then
      new.cancel_by := public.shift_counting(new.starts_at, -60 * st.cancel_hours);
      new.full_refund_by := coalesce(new.full_refund_by, public.shift_counting(new.starts_at, -60 * st.full_refund_hours));
    end if;
    new.full_refund_by := least(coalesce(new.full_refund_by, new.cancel_by), new.cancel_by);  -- one deadline given: no partial window
    new.late_refund_pct := coalesce(new.late_refund_pct, st.late_refund_pct);
    return new;
  end if;

  if (new.fee_cents, new.late_refund_pct, new.refund_policy, new.kind)
       is distinct from (old.fee_cents, old.late_refund_pct, old.refund_policy, old.kind)
     and exists (select 1 from public.signups where practice_id = old.id
                 and (status in ('pending', 'confirmed', 'waitlist') or stripe_payment_intent is not null)) then
    raise exception 'The price, type and refund terms are locked once players have signed up.';
  end if;
  if new.starts_at is distinct from old.starts_at then
    delta := new.starts_at - old.starts_at;
    if new.ends_at = old.ends_at then new.ends_at := old.ends_at + delta; end if;
    if new.opens_at = old.opens_at then new.opens_at := old.opens_at + delta; end if;
    -- Cutoffs keep the same number of counting hours before the new start.
    if new.cancel_by = old.cancel_by then
      new.cancel_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.cancel_by, old.starts_at));
    end if;
    if new.full_refund_by = old.full_refund_by then
      new.full_refund_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.full_refund_by, old.starts_at));
    end if;
  end if;
  new.full_refund_by := least(new.full_refund_by, new.cancel_by);
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

-- Goalies start with everyone else: drop the old seed's "Goalies start at 7:00 PM" note everywhere.
update public.practices set note = '' where note ilike 'Goalies start at%';

-- Upcoming practices nobody has signed up for yet move to the new terms.
update public.practices pr set
  opens_at = case when pr.opens_by_tier then pr.starts_at - make_interval(hours => st.opens_hours) else pr.opens_at end,
  cancel_by = public.shift_counting(pr.starts_at, -60 * st.cancel_hours),
  full_refund_by = public.shift_counting(pr.starts_at, -60 * st.full_refund_hours),
  late_refund_pct = st.late_refund_pct
from public.settings st
where pr.starts_at > now() and not pr.cancelled and pr.kind = 'practice'
  and not exists (select 1 from public.signups s where s.practice_id = pr.id);

-- ---------------------------------------------------------------------------
-- Plans: what each covers, the annual plan as one payment, and Complimentary
-- ---------------------------------------------------------------------------

alter table public.plans drop constraint if exists plans_amount_cents_check;
alter table public.plans add constraint plans_amount_cents_check check (amount_cents >= 0);
alter table public.plans alter column practices_per_month drop not null;   -- null = unlimited
alter table public.plans
  add column if not exists billing text not null default 'subscription' check (billing in ('subscription', 'once', 'coach')),
  add column if not exists duration_days int check (duration_days > 0),
  add column if not exists covers text[] not null default '{practice}'
    check (covers <@ array['practice', 'event', 'olympic_club', 'bootcamp']);
comment on column public.plans.billing is 'subscription: renews in Stripe. once: one payment for duration_days. coach: given by a coach, never sold.';
comment on column public.plans.covers is 'Session types the plan makes free (practices count against practices_per_month).';
alter table public.plans drop constraint if exists plans_once_duration;
alter table public.plans add constraint plans_once_duration check (billing <> 'once' or duration_days is not null);
alter table public.plans drop constraint if exists plans_sold_have_price;
alter table public.plans add constraint plans_sold_have_price check (billing = 'coach' or amount_cents > 0);

update public.plans set billing = 'once', duration_days = 365 where interval = 'year' and billing = 'subscription';
insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing, covers, sort)
select 'Complimentary', 0, 'year', 1, null, 'coach', '{practice,olympic_club,bootcamp}', 99
where not exists (select 1 from public.plans where billing = 'coach');

-- Players see the plans they can buy; Complimentary stays hidden.
drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to authenticated
  using ((active and billing <> 'coach') or public.is_coach());

alter table public.memberships
  add column if not exists source text not null default 'stripe' check (source in ('stripe', 'once', 'coach', 'teamup')),
  add column if not exists note text not null default '',
  add column if not exists granted_by uuid references public.profiles (id) on delete set null,
  add column if not exists reminded_at timestamptz;
comment on column public.memberships.source is 'stripe: a Stripe subscription. once: a one-time payment. coach: given by a coach. teamup: carried over from TeamUp.';

-- Tiers never change what anyone pays.
update public.tiers set practice_fee_cents = null, practices_per_month = null
where practice_fee_cents is not null or practices_per_month is not null;
alter table public.tiers drop constraint if exists tiers_no_fees;
alter table public.tiers add constraint tiers_no_fees check (practice_fee_cents is null and practices_per_month is null);
update public.tiers set note = 'Coaches can set this by hand. Tiers control who can sign up and when; they never change the price.'
where name = 'Comp' and note = 'Practices are free.';
update public.tiers set note = 'Anyone with an active membership.' where auto = 'member'
  and note = 'Anyone with an active membership. Coaches can also set it by hand, for example until a date.';

-- ---------------------------------------------------------------------------
-- Practice credits
-- ---------------------------------------------------------------------------

create table if not exists public.credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kinds text[] not null default '{practice}' check (kinds <@ array['practice', 'event', 'olympic_club', 'bootcamp'] and kinds <> '{}'),
  granted int not null check (granted > 0),
  expires_on date,                              -- last day (Pacific) a session can start; null = never
  note text not null default '',
  source text not null default 'coach' check (source in ('coach', 'teamup')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists credits_user_idx on public.credits (user_id);
alter table public.credits enable row level security;
drop policy if exists credits_read on public.credits;
create policy credits_read on public.credits for select to authenticated using (user_id = auth.uid() or public.is_coach());
grant select on public.credits to authenticated;
revoke insert, update, delete on public.credits from authenticated, anon;

alter table public.signups add column if not exists credit_id uuid references public.credits (id) on delete set null;
alter table public.signups drop constraint if exists signups_paid_via_check;
alter table public.signups add constraint signups_paid_via_check
  check (paid_via in ('membership', 'stripe', 'manual', 'free', 'comp', 'credit'));

-- Credits used: a signup holding or confirmed with it, or cancelled late (refund_pct 0). A cancel in time gives it back.
create or replace function public.credits_left(p_credit uuid) returns int
language sql stable security definer set search_path = public as $$
  select c.granted - (select count(*)::int from public.signups s
                      where s.credit_id = c.id
                        and (s.status in ('pending', 'confirmed')
                             or (s.status = 'cancelled' and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0)))
  from public.credits c where c.id = p_credit;
$$;

-- The credit to use for this session: the one that runs out soonest.
create or replace function public.credit_for(p_user uuid, p_kind text, p_start timestamptz) returns uuid
language sql stable security definer set search_path = public as $$
  select c.id from public.credits c
  where c.user_id = p_user and p_kind = any (c.kinds)
    and (c.expires_on is null or c.expires_on >= (p_start at time zone 'America/Los_Angeles')::date)
    and public.credits_left(c.id) > 0
  order by c.expires_on nulls last, c.created_at, c.id
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Email outbox (sent once an email provider is connected)
-- ---------------------------------------------------------------------------

create table if not exists public.email_outbox (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles (id) on delete cascade,
  to_email text not null,
  kind text not null,
  subject text not null,
  body text not null,
  practice_id uuid references public.practices (id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index if not exists email_outbox_unsent on public.email_outbox (created_at) where sent_at is null;
alter table public.email_outbox enable row level security;
drop policy if exists email_outbox_read on public.email_outbox;
create policy email_outbox_read on public.email_outbox for select to authenticated using (public.is_coach());
grant select on public.email_outbox to authenticated;
revoke insert, update, delete on public.email_outbox from authenticated, anon;

create or replace function public.queue_email(p_user uuid, p_kind text, p_subject text, p_body text, p_practice uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.email_outbox (user_id, to_email, kind, subject, body, practice_id)
  select p.id, p.email, p_kind, p_subject, p_body, p_practice from public.profiles p where p.id = p_user and p.email <> '';
$$;

create or replace function public.session_label(p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(pr.name, ''), pr.title) || ', '
         || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMDay Mon FMDD "at" FMHH12:MI AM')
  from public.practices pr where pr.id = p_practice;
$$;

-- ---------------------------------------------------------------------------
-- Who covers what
-- ---------------------------------------------------------------------------

-- Practices a month for this person's membership at p_at: 0 = no membership covering practices, null = unlimited.
create or replace function public.allowance_for(p_user uuid, p_at timestamptz) returns int
language sql stable security definer set search_path = public as $$
  select case when not public.member_covers(p_user, p_at) then 0
              else (select case when pl.id is null or not ('practice' = any (pl.covers)) then 0 else pl.practices_per_month end
                    from public.memberships m left join public.plans pl on pl.id = m.plan_id where m.user_id = p_user) end;
$$;

-- Kept for older callers: the allowance now (null = unlimited).
create or replace function public.membership_allowance(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select public.allowance_for(p_user, now());
$$;

-- What this person would pay, and how: 'blocked', 'free' (no price), 'comp' (a coach-given plan), 'membership',
-- 'credit', or 'stripe'.
create or replace function public.pricing_for(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; pl public.plans; used int; credit uuid; out jsonb;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return jsonb_build_object('via', 'blocked', 'amount', 0, 'tier', t.name); end if;
  if pr.fee_cents = 0 then return jsonb_build_object('via', 'free', 'amount', 0, 'tier', t.name); end if;

  if public.member_covers(p_user, pr.starts_at) then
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

create or replace function public.join_problem(p_user uuid, p_practice uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.'; end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'coach');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

create or replace function public.my_membership() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); m public.memberships; pl public.plans; covers boolean;
begin
  select * into m from public.memberships where user_id = uid;
  select * into pl from public.plans where id = m.plan_id;
  covers := public.member_covers(uid, now());
  return jsonb_build_object(
    'active', covers and 'practice' = any (coalesce(pl.covers, '{}')),
    'allowance', case when covers then public.allowance_for(uid, now()) else 0 end,
    'unlimited', covers and pl.practices_per_month is null and 'practice' = any (coalesce(pl.covers, '{}')),
    'used', public.membership_used(uid, now()),
    'tier', (public.tier_of(uid, now())).name,
    'tier_until', (select tier_until from public.profiles where id = uid and tier_id is not null),
    'plan', pl.name, 'plan_id', pl.id, 'billing', pl.billing, 'covers', pl.covers, 'source', m.source,
    'status', m.status, 'renews', m.current_period_end, 'ends', m.cancel_at_period_end,
    'stripe', m.stripe_subscription_id is not null,
    'credits', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kinds', c.kinds, 'left', public.credits_left(c.id),
                                                             'granted', c.granted, 'expires_on', c.expires_on, 'note', c.note)
                                          order by c.created_at)
                         from public.credits c
                         where c.user_id = uid and public.credits_left(c.id) > 0
                           and (c.expires_on is null or c.expires_on >= (now() at time zone 'America/Los_Angeles')::date)),
                        '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Signing up and the waitlist
-- ---------------------------------------------------------------------------

create or replace function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer set search_path = public as $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been cancelled.'; end if;
  if pr.ends_at <= now() then raise exception 'This has already ended.'; end if;
  why := public.join_problem(me.id, p_practice);
  if why is not null then raise exception '%', why; end if;

  update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and user_id = me.id and status = 'pending' and hold_expires_at <= now();
  if exists (select 1 from public.signups where practice_id = p_practice and user_id = me.id
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this.';
  end if;

  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(p_practice, p_role) < cap then
    price := public.pricing_for(me.id, p_practice);
    if price ->> 'via' = 'stripe' then
      insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int, now() + make_interval(mins => st.hold_minutes))
      returning * into s;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid) returning * into s;
    end if;
  else
    insert into public.signups (practice_id, user_id, role, status) values (p_practice, me.id, p_role, 'waitlist')
    returning * into s;
  end if;
  return s;
end;
$$;

-- Fill open spots from the waitlist, in line order. More than auto_promote_hours before the start, someone whose
-- membership or credits cover it is signed up straight away. Otherwise (inside that time, or they would have to pay)
-- they get promo_hold_minutes of counting time to claim it, ending no later than the start. Nobody is promoted once
-- the session has started.
create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text;
begin
  select * into pr from public.practices where id = p_practice;
  if not found or pr.cancelled or pr.starts_at <= now() then return; end if;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  until_ := least(public.shift_counting(now(), st.promo_hold_minutes), pr.starts_at);
  label := public.session_label(p_practice);
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist'
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'blocked' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked' where id = w.id;
      elsif auto and price ->> 'via' <> 'stripe' then
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
          hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'You''re in: ' || label,
          'A spot opened and you are now signed up for ' || label || '.' || chr(10) || chr(10)
          || 'Can''t make it? Cancel here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      else
        update public.signups set status = 'pending', amount_cents = case when price ->> 'via' = 'stripe' then (price ->> 'amount')::int else 0 end,
          promoted_at = now(), hold_expires_at = until_ where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'A spot opened: ' || label,
          'A spot opened for ' || label || '. It is yours if you claim it'
          || case when price ->> 'via' = 'stripe' then ' and pay' else '' end
          || ' by ' || to_char(until_ at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay') || '.' || chr(10) || chr(10)
          || 'Claim it here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      end if;
    end loop;
  end loop;
end;
$$;

-- Claim a spot held for you without paying: your membership, Complimentary plan or credits cover it.
create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then raise exception 'This spot is no longer held for you.'; end if;
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

create or replace function public.membership_activated(p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s record; price jsonb; n int := 0; p uuid;
begin
  for s in
    select si.id, si.practice_id from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free', 'comp', 'credit') then
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
        credit_id = (price ->> 'credit_id')::uuid
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and starts_at > now() loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

-- Cancelling: as before, and credits behave like a membership practice (back on a cancel in time, used when late).
-- A "no refunds" session gives no credit back either.
create or replace function public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'coach') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'credit') and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via in ('membership', 'credit') then 100 else pr.late_refund_pct end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct, 0) > 0;
  amt := case when refund then least((s.amount_cents * pct) / 100,
                                     greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0))
              else 0 end;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = late, hold_expires_at = null,
      refund_pct = pct,
      cancel_reason = case when not self then 'coach' when s.status = 'confirmed' then 'self' else 'withdrew' end
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
  return jsonb_build_object('refund', refund and amt > 0, 'payment_intent', s.stripe_payment_intent, 'amount', amt,
                            'paid', s.amount_cents, 'pct', pct, 'late', late, 'user_id', s.user_id);
end;
$$;

create or replace function public.cancel_practice_db(p_practice uuid, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pr public.practices; refunds jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'coach') then
    raise exception 'Coaches only.';
  end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  update public.practices set cancelled = true where id = p_practice;
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', id, 'payment_intent', stripe_payment_intent,
                                               'amount', amount_left, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from (select s.*, s.amount_cents - public.refunded_so_far(s.stripe_payment_intent) as amount_left
          from public.signups s
          where s.practice_id = p_practice and s.status = 'confirmed' and s.paid_via = 'stripe'
            and s.stripe_payment_intent is not null and s.refunded_at is null) x
    where amount_left > 0;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null,
      cancel_reason = 'practice_cancelled',
      refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership', 'credit') then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;

-- ---------------------------------------------------------------------------
-- Buying a membership
-- ---------------------------------------------------------------------------

-- Can this person buy this plan now, and when would it start? {problem: text|null, starts_at: timestamptz|null}.
-- A membership that is not a Stripe subscription (annual, carried over from TeamUp) can be renewed early: the new one
-- starts when it ends.
create or replace function public.membership_purchase_terms(p_user uuid, p_plan uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.plans; m public.memberships; cur public.plans; covering boolean;
begin
  select * into pl from public.plans where id = p_plan and active and billing <> 'coach';
  if not found then return jsonb_build_object('problem', 'That plan is not available.'); end if;
  select * into m from public.memberships where user_id = p_user;
  if not found then return jsonb_build_object('problem', null, 'starts_at', null); end if;
  select * into cur from public.plans where id = m.plan_id;
  if m.stripe_subscription_id is not null and m.status in ('active', 'trialing', 'past_due', 'incomplete', 'unpaid') then
    return jsonb_build_object('problem', 'You already have a membership. Use Manage billing to change or cancel it.');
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

-- A one-time membership payment (the annual plan) went through. Idempotent on the payment intent. Starts now, or
-- when the current membership ends.
create or replace function public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text,
  p_intent text, p_amount int, p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; pl public.plans; terms jsonb; start_ timestamptz; end_ timestamptz;
begin
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan'); end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
      current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
      reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent)
    on conflict (stripe_id) do nothing;
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

-- Reminders 14 days before a membership that does not renew by itself ends (scheduled daily; see README).
create or replace function public.queue_membership_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; url text;
begin
  select site_url into url from public.settings;
  for r in
    select m.user_id, m.current_period_end, pl.name from public.memberships m join public.plans pl on pl.id = m.plan_id
    where m.status = 'active' and m.stripe_subscription_id is null and pl.billing <> 'coach'
      and m.current_period_end is not null and m.reminded_at is null
      and m.current_period_end > now() and m.current_period_end <= now() + interval '14 days'
    for update of m
  loop
    perform public.queue_email(r.user_id, 'membership_ending', 'Your SF Tsunami membership ends soon',
      'Your ' || r.name || ' membership ends on '
      || to_char((r.current_period_end - interval '1 second') at time zone 'America/Los_Angeles', 'FMDay, Mon FMDD') || '.'
      || chr(10) || chr(10) || 'Renew in the app; a renewal starts when this one ends: ' || url || '/#account');
    update public.memberships set reminded_at = now() where user_id = r.user_id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('membership-reminders', '17 17 * * *', 'select public.queue_membership_reminders()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Coach tools: Complimentary, credits, blocking
-- ---------------------------------------------------------------------------

create or replace function public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.memberships; cur public.plans; comp uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such player.'; end if;
  select id into comp from public.plans where billing = 'coach' order by sort limit 1;
  select * into m from public.memberships where user_id = p_user for update;
  select * into cur from public.plans where id = m.plan_id;
  if p_on then
    if m.user_id is not null and m.plan_id is distinct from comp and public.member_covers(p_user, now()) then
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is cancelled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                    source, note, granted_by, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.'; end if;
    update public.memberships set status = 'canceled', current_period_end = now(), note = coalesce(nullif(p_note, ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

create or replace function public.coach_grant_credits(p_user uuid, p_kinds text[], p_count int, p_expires date, p_note text)
returns public.credits language plpgsql security definer set search_path = public as $$
declare c public.credits;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Give at least one credit.'; end if;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source, created_by)
    values (p_user, coalesce(nullif(p_kinds, '{}'), '{practice}'), p_count, p_expires, coalesce(p_note, ''), 'coach', auth.uid())
    returning * into c;
  perform public.membership_activated(p_user);
  return c;
end;
$$;

-- Take back the credits not used yet.
create or replace function public.coach_revoke_credits(p_credit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.credits; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from public.credits where id = p_credit for update;
  if not found then raise exception 'No such credits.'; end if;
  used := c.granted - public.credits_left(c.id);
  if used <= 0 and not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  elsif used <= 0 then
    raise exception 'These credits have history; they cannot be removed, only used up.';
  else
    update public.credits set granted = used, note = note || case when note = '' then '' else ' ' end || '(rest taken back)'
    where id = c.id;
  end if;
end;
$$;

-- Coaches: one player's credits, each with how many are left.
create or replace function public.coach_member_credits(p_user uuid)
returns table (id uuid, kinds text[], granted int, left_count int, expires_on date, note text, source text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.kinds, c.granted, public.credits_left(c.id), c.expires_on, c.note, c.source, c.created_at
  from public.credits c where c.user_id = p_user order by c.created_at desc;
end;
$$;

create or replace function public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare blocked uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
  if blocked is null then raise exception 'No Blocked tier.'; end if;
  update public.profiles set tier_id = case when p_blocked then blocked end, tier_until = null,
    tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agreements: the USA Water Polo agreement is required; the privacy policy becomes optional
-- ---------------------------------------------------------------------------

alter table public.agreements drop constraint if exists agreements_kind_check;
alter table public.agreements add constraint agreements_kind_check check (kind in ('code_of_conduct', 'usa_water_polo', 'privacy'));
alter table public.agreements add column if not exists statements text[] not null default '{}';
comment on column public.agreements.statements is 'Statements the player ticks one by one; all must be ticked to accept.';
create or replace view public.current_agreements as
select distinct on (kind) * from public.agreements order by kind, version desc;

-- James's text, word for word (Dec 2026).
insert into public.agreements (kind, version, title, statements)
select 'usa_water_polo', 1, 'USA Water Polo membership', array[
  'I have an active USA Water Polo membership or trial.',
  'I acknowledge that USA Water Polo''s trial membership does not go into effect immediately and that I must register for the trial at least two days before attending practice.']
where not exists (select 1 from public.agreements where kind = 'usa_water_polo');

create or replace function public.missing_agreement(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select a.kind from public.current_agreements a
  where a.kind in ('code_of_conduct', 'usa_water_polo')
    and not exists (select 1 from public.agreement_acceptances x where x.user_id = p_user and x.agreement_id = a.id)
  order by a.kind limit 1;
$$;

-- Accepting: an agreement with statements needs every one ticked (p_checked: their numbers, from 1).
drop function if exists public.accept_agreement(uuid);
create or replace function public.accept_agreement(p_agreement uuid, p_checked int[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare a public.agreements;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into a from public.current_agreements where id = p_agreement;
  if not found then raise exception 'That is not the current version. Reload the page.'; end if;
  if cardinality(a.statements) > 0
     and not (array(select generate_series(1, cardinality(a.statements))) <@ coalesce(p_checked, '{}')) then
    raise exception 'Tick each statement to accept.';
  end if;
  insert into public.agreement_acceptances (user_id, agreement_id) values (auth.uid(), a.id) on conflict do nothing;
  if a.kind = 'code_of_conduct' then
    update public.profiles set code_of_conduct_at = coalesce(code_of_conduct_at, now()) where id = auth.uid();
  end if;
end;
$$;

drop function if exists public.coach_publish_agreement(text, text, text, text);
create or replace function public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text,
  p_statements text[] default null) returns public.agreements
language plpgsql security definer set search_path = public as $$
declare a public.agreements; st text[];
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  st := array(select trim(x) from unnest(coalesce(p_statements, '{}')) x where trim(x) <> '');
  if coalesce(trim(p_body), '') = '' and coalesce(trim(p_url), '') = '' and cardinality(st) = 0 then
    raise exception 'Add the text, a link or the statements to agree to.';
  end if;
  insert into public.agreements (kind, version, title, body, url, statements, published_by)
  values (p_kind, coalesce((select max(version) from public.agreements where kind = p_kind), 0) + 1,
          coalesce(nullif(trim(p_title), ''), case p_kind when 'privacy' then 'Privacy policy'
                                                          when 'usa_water_polo' then 'USA Water Polo membership'
                                                          else 'Team code of conduct' end),
          coalesce(p_body, ''), nullif(trim(coalesce(p_url, '')), ''), st, auth.uid())
  returning * into a;
  return a;
end;
$$;

-- USA Water Polo membership running out before a session: a warning for the player and coaches, never a block.
create or replace function public.usaw_warning(p_user uuid, p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
  select 'Your USA Water Polo membership expires before this '
         || case pr.kind when 'practice' then 'practice' when 'event' then 'event' else 'session' end
         || '. Renew it, or register for a trial at least two days before, so you''re covered.'
  from public.profiles p, public.practices pr
  where p.id = p_user and pr.id = p_practice and p.usaw_expires is not null
    and p.usaw_expires < (pr.starts_at at time zone 'America/Los_Angeles')::date;
$$;

create or replace function public.my_price(p_practice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.pricing_for(auth.uid(), p_practice)
    || jsonb_build_object('opens_at', public.opens_for(auth.uid(), p_practice),
                          'problem', public.join_problem(auth.uid(), p_practice),
                          'warning', public.usaw_warning(auth.uid(), p_practice),
                          'invited', exists (select 1 from public.invites where practice_id = p_practice and user_id = auth.uid()));
$$;

-- Coaches: USA Water Polo warnings for the signups on these sessions.
create or replace function public.coach_usaw_warnings(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, warning text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, public.usaw_warning(s.user_id, s.practice_id)
  from public.signups s
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist')
    and public.usaw_warning(s.user_id, s.practice_id) is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profile
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists gender text,
  add column if not exists pronouns text,
  add column if not exists address_line1 text,
  add column if not exists address_line2 text,
  add column if not exists city text,
  add column if not exists region text,
  add column if not exists postcode text,
  add column if not exists country text,
  add column if not exists marketing_preference text,
  add column if not exists medical_notes text,
  add column if not exists profile_confirmed_at timestamptz;
comment on column public.profiles.medical_notes is 'Optional. Seen only by the player and coaches (row-level security on profiles).';
-- Gender and pronouns (an LGBTQ+ team): the player's own words. The form offers several choices (any number can be
-- picked, e.g. "Non-binary, Genderqueer" or "she/her, they/them"), a box to self-describe, and "Prefer not to answer".
-- There is no binary gender field.
alter table public.profiles drop constraint if exists profiles_gender_len;
alter table public.profiles add constraint profiles_gender_len check (char_length(gender) <= 200);
alter table public.profiles drop constraint if exists profiles_pronouns_len;
alter table public.profiles add constraint profiles_pronouns_len check (char_length(pronouns) <= 100);
comment on column public.profiles.gender is 'Gender identity in the player''s own words or choices (several allowed). Player and coaches only.';
comment on column public.profiles.pronouns is 'Pronouns in the player''s own words or choices (several allowed). Player and coaches only.';
comment on column public.profiles.profile_confirmed_at is 'When the player last confirmed their details (confirm_my_profile). Null: signups blocked.';
grant update (gender, pronouns, address_line1, address_line2, city, region, postcode, country, marketing_preference,
              medical_notes) on public.profiles to authenticated;

-- What is missing or wrong in this person's profile (empty array = complete).
create or replace function public.profile_missing(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when trim(coalesce(p.first_name, '')) = '' then 'first name' end,
    case when trim(coalesce(p.last_name, '')) = '' then 'last name' end,
    case when length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) not between 10 and 15 then 'phone number' end,
    case when p.birthday is null or p.birthday > current_date or p.birthday < date '1900-01-01' then 'date of birth' end,
    case when trim(coalesce(p.gender, '')) = '' then 'gender' end,
    case when trim(coalesce(p.pronouns, '')) = '' then 'pronouns' end,
    case when trim(coalesce(p.address_line1, '')) = '' then 'street address' end,
    case when trim(coalesce(p.city, '')) = '' then 'city' end,
    case when trim(coalesce(p.region, '')) = '' then 'state' end,
    case when trim(coalesce(p.postcode, '')) = '' then 'ZIP code' end,
    case when trim(coalesce(p.country, '')) = '' then 'country' end,
    case when trim(coalesce(p.emergency_name, '')) = '' then 'emergency contact name' end,
    case when length(regexp_replace(coalesce(p.emergency_phone, ''), '\D', '', 'g')) not between 10 and 15
         then 'emergency contact phone number' end,
    case when trim(coalesce(p.emergency_relationship, '')) = '' then 'emergency contact relationship' end,
    case when trim(coalesce(p.marketing_preference, '')) = '' then 'marketing preference' end,
    case when coalesce(p.usaw_number, '') !~ '^\d{6,7}$' then 'USA Water Polo number (6 or 7 digits)' end,
    case when p.usaw_expires is null then 'USA Water Polo membership expiry date' end
  ], null)
  from public.profiles p where p.id = p_user;
$$;

-- The player saves and confirms their details. Every rule is checked here, not only in the form.
create or replace function public.confirm_my_profile(p jsonb) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare me public.profiles; missing text[];
  function_fields constant text[] := array['first_name', 'last_name', 'phone', 'birthday', 'gender', 'pronouns',
    'address_line1', 'address_line2', 'city', 'region', 'postcode', 'country', 'emergency_name', 'emergency_relationship',
    'emergency_phone', 'marketing_preference', 'usaw_number', 'usaw_expires', 'medical_notes'];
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
    medical_notes = case when p ? 'medical_notes' then nullif(trim(p ->> 'medical_notes'), '') else medical_notes end
  where id = auth.uid() returning * into me;
  missing := public.profile_missing(me.id);
  if cardinality(missing) > 0 then raise exception 'Please fill in: %.', array_to_string(missing, ', '); end if;
  update public.profiles set profile_confirmed_at = now() where id = me.id returning * into me;
  return me;
end;
$$;

-- Why this person's profile blocks signups (null when it does not).
create or replace function public.profile_problem(p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare missing text[] := public.profile_missing(p_user);
begin
  if cardinality(missing) > 0 then
    return 'Complete your details on your Account page first (missing: ' || array_to_string(missing, ', ') || ').';
  end if;
  if (select profile_confirmed_at from public.profiles where id = p_user) is null then
    return 'Confirm your details on your Account page first.';
  end if;
  return null;
end;
$$;

drop function if exists public.coach_members(int);
create or replace function public.coach_members(p_days int default 90)
returns table (
  id uuid, email text, first_name text, last_name text, role public.app_role, phone text,
  usaw_number text, usaw_expires date, birthday date, age_dec31 int,
  emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamptz,
  tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean,
  membership_status text, membership_plan text, membership_renews timestamptz,
  agreements_ok boolean, sign_in text,
  practices int, cancels int, late_cancels int, no_shows int, last_practice timestamptz,
  gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text, country text,
  marketing_preference text, medical_notes text, profile_confirmed_at timestamptz,
  membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary boolean,
  credits_left int)
language plpgsql stable security definer set search_path = public as $$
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
    coalesce(c.practices, 0), coalesce(c.cancels, 0), coalesce(c.late_cancels, 0), coalesce(c.no_shows, 0), c.last_practice,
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
  order by lower(p.last_name), lower(p.first_name), p.email;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon;
revoke execute on function public.in_quiet(timestamp, time, time), public.shift_counting(timestamptz, numeric),
  public.counting_minutes(timestamptz, timestamptz), public.credits_left(uuid), public.credit_for(uuid, text, timestamptz),
  public.queue_email(uuid, text, text, text, uuid), public.session_label(uuid), public.allowance_for(uuid, timestamptz),
  public.membership_allowance(uuid), public.pricing_for(uuid, uuid), public.join_problem(uuid, uuid),
  public.promote_waitlist(uuid), public.membership_activated(uuid), public.cancel_signup_db(uuid, uuid, boolean),
  public.cancel_practice_db(uuid, uuid), public.membership_purchase_terms(uuid, uuid),
  public.record_membership_once(uuid, text, uuid, text, text, int, text), public.queue_membership_reminders(),
  public.missing_agreement(uuid), public.practice_defaults(), public.profile_missing(uuid), public.profile_problem(uuid),
  public.usaw_warning(uuid, uuid)
  from authenticated;
grant execute on function public.claim_spot(uuid, text), public.claim_held_spot(uuid), public.my_membership(),
  public.coach_set_complimentary(uuid, boolean, text), public.coach_grant_credits(uuid, text[], int, date, text),
  public.coach_revoke_credits(uuid), public.coach_member_credits(uuid), public.coach_set_blocked(uuid, boolean, text), public.coach_members(int),
  public.coach_publish_agreement(text, text, text, text, text[]), public.confirm_my_profile(jsonb),
  public.accept_agreement(uuid, int[]), public.my_price(uuid), public.coach_usaw_warnings(uuid[])
  to authenticated;
grant execute on function public.membership_purchase_terms(uuid, uuid),
  public.record_membership_once(uuid, text, uuid, text, text, int, text), public.queue_membership_reminders(),
  public.promote_waitlist(uuid), public.membership_activated(uuid), public.cancel_signup_db(uuid, uuid, boolean),
  public.cancel_practice_db(uuid, uuid), public.expire_holds()
  to service_role;
