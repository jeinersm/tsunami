-- SF Tsunami practice signup: schema, row-level security and signup rules.
-- Run this once in the Supabase SQL editor (or with `supabase db push`).

create extension if not exists pgcrypto;

create type public.app_role as enum ('player', 'coach');
create type public.signup_status as enum ('pending', 'confirmed', 'waitlist', 'cancelled');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  first_name text not null default '',
  last_name text not null default '',
  phone text,
  usaw_number text,
  usaw_expires date,
  birthday date,
  emergency_name text,
  emergency_relationship text,
  emergency_phone text,
  code_of_conduct_at timestamptz,
  role public.app_role not null default 'player',
  stripe_customer_id text,
  created_at timestamptz not null default now()
);

-- One row. Prices are in cents. 0 means free, so nobody is charged until a coach sets a price.
create table public.settings (
  id int primary key default 1 check (id = 1),
  drop_in_cents int not null default 0 check (drop_in_cents >= 0),
  opens_hours int not null default 72,          -- signups open this many hours before practice
  cancel_hours int not null default 24,         -- free cancellation until this many hours before
  hold_minutes int not null default 35,         -- how long a spot is held while someone pays
  promo_hold_minutes int not null default 120,  -- how long a waitlist promotion is held for payment
  field_cap int not null default 28,
  goalie_cap int not null default 4,
  default_title text not null default 'Martin Luther King Jr. Pool',
  default_address text not null default ''
);
insert into public.settings default values;

-- Memberships: annual, quarterly, monthly. Each covers `practices_per_month` practices per calendar month.
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  amount_cents int not null check (amount_cents > 0),
  interval text not null check (interval in ('month', 'year')),
  interval_count int not null default 1 check (interval_count > 0),
  practices_per_month int not null default 10 check (practices_per_month > 0),
  active boolean not null default true,
  sort int not null default 0
);

create table public.practices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  address text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  field_cap int not null default 28 check (field_cap >= 0),
  goalie_cap int not null default 4 check (goalie_cap >= 0),
  fee_cents int check (fee_cents >= 0),         -- null = use settings.drop_in_cents
  opens_at timestamptz not null,
  cancel_by timestamptz not null,
  note text not null default '',
  cancelled boolean not null default false,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index practices_starts_idx on public.practices (starts_at);

create table public.signups (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('field', 'goalie')),
  status public.signup_status not null,
  created_at timestamptz not null default now(),
  hold_expires_at timestamptz,
  paid_via text check (paid_via in ('membership', 'stripe', 'manual', 'free')),
  amount_cents int not null default 0,
  stripe_session_id text,
  stripe_payment_intent text,
  cancelled_at timestamptz,
  late_cancel boolean not null default false,
  refunded_at timestamptz,
  refund_id text,
  refund_status text check (refund_status in ('refunded', 'failed')),
  no_show boolean not null default false
);
create unique index signups_one_active on public.signups (practice_id, user_id)
  where status in ('pending', 'confirmed', 'waitlist');
create index signups_user_idx on public.signups (user_id);
create index signups_practice_idx on public.signups (practice_id, role, status);

create table public.memberships (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  plan_id uuid references public.plans (id),
  stripe_subscription_id text unique,
  status text not null,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  signup_id uuid references public.signups (id) on delete set null,
  kind text not null check (kind in ('drop_in', 'membership', 'refund')),
  description text not null default '',
  amount_cents int not null,
  stripe_id text unique,                        -- payment intent, invoice or refund id
  receipt_url text,
  created_at timestamptz not null default now()
);
create index payments_user_idx on public.payments (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.is_coach() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'coach');
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  fullname text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '');
  fn text := coalesce(new.raw_user_meta_data ->> 'first_name', nullif(split_part(fullname, ' ', 1), ''), '');
  ln text := coalesce(new.raw_user_meta_data ->> 'last_name',
                      nullif(trim(substr(fullname, length(split_part(fullname, ' ', 1)) + 1)), ''), '');
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''), fn, ln)
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Is this person's membership covering a practice that starts at p_start?
create or replace function public.member_covers(p_user uuid, p_start timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = p_user
      and m.status in ('active', 'trialing')
      and (not m.cancel_at_period_end or m.current_period_end is null or m.current_period_end > p_start)
  );
$$;

-- How many membership practices has this person used in the calendar month of p_start (Pacific time)?
-- A late cancellation still uses the credit; a cancellation in time gives it back.
create or replace function public.membership_used(p_user uuid, p_start timestamptz) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.signups s
  join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user
    and s.paid_via = 'membership'
    and (s.status in ('pending', 'confirmed') or (s.status = 'cancelled' and s.late_cancel))
    and date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')
        = date_trunc('month', p_start at time zone 'America/Los_Angeles');
$$;

create or replace function public.membership_allowance(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(max(pl.practices_per_month), 0)
  from public.memberships m join public.plans pl on pl.id = m.plan_id
  where m.user_id = p_user and m.status in ('active', 'trialing');
$$;

-- Serialize membership credit allocation for one user and Pacific calendar month.
-- Call before pricing a signup, including waitlist promotions.
create or replace function public.lock_membership_bucket(p_user uuid, p_start timestamptz) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_user::text || ':' || to_char(p_start at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
  ));
end;
$$;

-- What would this person pay for this practice, and how?  Returns 'membership', 'free' or 'stripe'.
create or replace function public.pricing_for(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; fee int; used int; allow int;
begin
  select * into pr from public.practices where id = p_practice;
  fee := coalesce(pr.fee_cents, (select drop_in_cents from public.settings));
  if fee = 0 then return jsonb_build_object('via', 'free', 'amount', 0); end if;
  if public.member_covers(p_user, pr.starts_at) then
    used := public.membership_used(p_user, pr.starts_at);
    allow := public.membership_allowance(p_user);
    if used < allow then
      return jsonb_build_object('via', 'membership', 'amount', 0, 'used', used, 'allowance', allow);
    end if;
    return jsonb_build_object('via', 'stripe', 'amount', fee, 'used', used, 'allowance', allow);
  end if;
  return jsonb_build_object('via', 'stripe', 'amount', fee);
end;
$$;

-- Spots taken: confirmed, or pending with a live hold.
create or replace function public.spots_taken(p_practice uuid, p_role text) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.signups
  where practice_id = p_practice and role = p_role
    and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now()));
$$;

-- Move waitlisted players into any open spots, in order. Not callable from the browser.
create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; r text; cap int; w public.signups; price jsonb; promo int;
begin
  select * into pr from public.practices where id = p_practice;
  if not found or pr.cancelled or pr.ends_at <= now() then return; end if;
  select promo_hold_minutes into promo from public.settings;
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist'
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      perform public.lock_membership_bucket(w.user_id, pr.starts_at);
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'stripe' then
        update public.signups set status = 'pending', amount_cents = (price ->> 'amount')::int,
          hold_expires_at = now() + make_interval(mins => promo) where id = w.id;
      else
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0,
          hold_expires_at = null where id = w.id;
      end if;
    end loop;
  end loop;
end;
$$;

-- Release holds nobody paid for, then promote the waitlist. Scheduled every 5 minutes (see README).
create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; p uuid;
begin
  for p in
    with gone as (
      update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null
      where status = 'pending' and hold_expires_at <= now() returning practice_id
    ) select distinct practice_id from gone
  loop
    perform public.promote_waitlist(p);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Player actions (called from the browser)
-- ---------------------------------------------------------------------------

create or replace function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This practice is cancelled.'; end if;
  if pr.ends_at <= now() then raise exception 'This practice is over.'; end if;
  if now() < pr.opens_at and not public.is_coach() then raise exception 'Signups have not opened yet.'; end if;
  if me.code_of_conduct_at is null then
    raise exception 'Accept the code of conduct on your Account page first.';
  end if;

  update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null
    where practice_id = p_practice and user_id = me.id and status = 'pending' and hold_expires_at <= now();
  if exists (select 1 from public.signups where practice_id = p_practice and user_id = me.id
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this practice.';
  end if;

  perform public.lock_membership_bucket(me.id, pr.starts_at);

  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(p_practice, p_role) < cap then
    price := public.pricing_for(me.id, p_practice);
    if price ->> 'via' = 'stripe' then
      insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int, now() + make_interval(mins => st.hold_minutes))
      returning * into s;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0) returning * into s;
    end if;
  else
    insert into public.signups (practice_id, user_id, role, status) values (p_practice, me.id, p_role, 'waitlist')
    returning * into s;
  end if;
  return s;
end;
$$;

create or replace function public.switch_role(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; target text; cap int;
begin
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status not in ('pending', 'confirmed', 'waitlist') or pr.ends_at <= now() then
    raise exception 'This signup cannot be changed.';
  end if;
  target := case s.role when 'field' then 'goalie' else 'field' end;
  if s.status = 'waitlist' then
    -- Keep the original created_at so changing lists cannot reset queue priority.
    update public.signups set role = target where id = s.id returning * into s;
    return s;
  end if;
  cap := case target when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(s.practice_id, target) >= cap then
    raise exception 'The % list is full.', target;
  end if;
  update public.signups set role = target where id = s.id returning * into s;
  perform public.promote_waitlist(s.practice_id);   -- the role we left may have opened a spot
  return s;
end;
$$;

-- Memberships used this month, for the account page and signup buttons.
create or replace function public.my_membership() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'active', public.membership_allowance(auth.uid()) > 0,
    'allowance', public.membership_allowance(auth.uid()),
    'used', public.membership_used(auth.uid(), now()),
    'plan', (select pl.name from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = auth.uid()),
    'status', (select status from public.memberships where user_id = auth.uid()),
    'renews', (select current_period_end from public.memberships where user_id = auth.uid()),
    'ends', (select cancel_at_period_end from public.memberships where user_id = auth.uid())
  );
$$;

create or replace function public.my_price(p_practice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.pricing_for(auth.uid(), p_practice);
$$;

-- ---------------------------------------------------------------------------
-- Coach actions
-- ---------------------------------------------------------------------------

create or replace function public.coach_mark_paid(p_signup uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; taken int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into s from public.signups where id = p_signup for update;
  if not found or s.status not in ('pending', 'waitlist') then
    raise exception 'Signup is not awaiting payment.';
  end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if pr.cancelled or pr.ends_at <= now() then raise exception 'Practice is closed.'; end if;
  cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  taken := public.spots_taken(s.practice_id, s.role);
  if s.status = 'pending' and s.hold_expires_at > now() then taken := taken - 1; end if;
  if taken >= cap then raise exception 'The % list is full.', s.role; end if;
  update public.signups set status = 'confirmed', paid_via = 'manual', hold_expires_at = null
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
end;
$$;

create or replace function public.coach_set_no_show(p_signup uuid, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.signups set no_show = p_value where id = p_signup;
end;
$$;

create or replace function public.coach_set_role(p_email text, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.profiles set role = p_role where lower(email) = lower(trim(p_email));
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
end;
$$;

-- Edge functions only (service role): cancel, confirm payment, refund bookkeeping.
create or replace function public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; coach boolean; late boolean; refund boolean;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'coach') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  late := s.status = 'confirmed' and now() > pr.cancel_by and s.user_id = p_actor;
  refund := s.status = 'confirmed' and s.paid_via = 'stripe' and s.stripe_payment_intent is not null
            and s.refunded_at is null and (not late or (p_force_refund and coach));
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = late, hold_expires_at = null
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
  return jsonb_build_object('refund', refund, 'payment_intent', s.stripe_payment_intent,
                            'amount', s.amount_cents, 'late', late, 'user_id', s.user_id);
end;
$$;

create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; desc_text text;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  if s.status = 'confirmed' and s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status <> 'confirmed' then
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    -- Expired pending holds no longer reserve capacity; a late payment needs a fresh spot.
    if (s.status in ('cancelled', 'waitlist') or
        (s.status = 'pending' and (s.hold_expires_at is null or s.hold_expires_at <= now())))
       and public.spots_taken(s.practice_id, s.role) >= cap then
      return jsonb_build_object('ok', false, 'reason', 'full');
    end if;
    if pr.cancelled or pr.ends_at <= now() then
      return jsonb_build_object('ok', false, 'reason', 'closed');
    end if;
  end if;
  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false where id = s.id;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.record_refund(p_signup uuid, p_refund text, p_amount int, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.signups;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    update public.signups set refunded_at = now(), refund_id = p_refund, refund_status = 'refunded' where id = p_signup;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id)
      values (s.user_id, s.id, 'refund', 'Refund', -abs(p_amount), p_refund) on conflict (stripe_id) do nothing;
  else
    update public.signups set refund_status = 'failed' where id = p_signup;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Views the browser reads (names are first name plus last initial only)
-- ---------------------------------------------------------------------------

create view public.practice_roster as
select s.practice_id, s.user_id, s.role, s.status::text as status,
  coalesce(nullif(trim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.' else '' end), ''), 'Player') as display_name,
  case when s.status = 'waitlist'
       then row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id) end as place,
  s.created_at
from public.signups s join public.profiles p on p.id = s.user_id
where s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now());

create view public.practice_signup_counts as
select pr.id as practice_id,
  count(*) filter (where s.role = 'field'  and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now()))) as field_taken,
  count(*) filter (where s.role = 'goalie' and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now()))) as goalie_taken,
  count(*) filter (where s.role = 'field'  and s.status = 'waitlist') as field_waitlist,
  count(*) filter (where s.role = 'goalie' and s.status = 'waitlist') as goalie_waitlist
from public.practices pr left join public.signups s on s.practice_id = pr.id
group by pr.id;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.plans enable row level security;
alter table public.practices enable row level security;
alter table public.signups enable row level security;
alter table public.memberships enable row level security;
alter table public.payments enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_coach());
create policy profiles_update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated, anon;
grant update (first_name, last_name, phone, usaw_number, usaw_expires, birthday,
              emergency_name, emergency_relationship, emergency_phone, code_of_conduct_at)
  on public.profiles to authenticated;

create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_write on public.settings for update to authenticated using (public.is_coach()) with check (public.is_coach());

create policy plans_read on public.plans for select to authenticated using (active or public.is_coach());
create policy plans_write on public.plans for all to authenticated using (public.is_coach()) with check (public.is_coach());

create policy practices_read on public.practices for select to authenticated using (true);
create policy practices_write on public.practices for all to authenticated using (public.is_coach()) with check (public.is_coach());

create policy signups_read on public.signups for select to authenticated using (user_id = auth.uid() or public.is_coach());
revoke insert, update, delete on public.signups from authenticated, anon;      -- only the functions above write

create policy memberships_read on public.memberships for select to authenticated using (user_id = auth.uid() or public.is_coach());
revoke insert, update, delete on public.memberships from authenticated, anon;
create policy payments_read on public.payments for select to authenticated using (user_id = auth.uid() or public.is_coach());
revoke insert, update, delete on public.payments from authenticated, anon;

revoke all on public.practice_roster, public.practice_signup_counts from anon;
grant select on public.practice_roster, public.practice_signup_counts to authenticated;

-- Functions: browser may call the player and coach actions; only the service role gets the rest.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_coach(), public.claim_spot(uuid, text), public.switch_role(uuid),
  public.my_membership(), public.my_price(uuid), public.coach_mark_paid(uuid),
  public.coach_set_no_show(uuid, boolean), public.coach_set_role(text, public.app_role) to authenticated;
grant execute on function public.cancel_signup_db(uuid, uuid, boolean), public.confirm_paid(uuid, text, text, int, text),
  public.record_refund(uuid, text, int, boolean), public.expire_holds(), public.promote_waitlist(uuid) to service_role;
