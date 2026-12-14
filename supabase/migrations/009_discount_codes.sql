-- 009: Discount codes (James, Dec 12)
--
--   Hidden codes replace TeamUp's board and hardship codes. Nothing lists codes to players. A coach makes a code: % off,
--   the dates it can be used, a usage limit (or none), and what it applies to (drop-in practices and/or particular
--   membership plans). A player types it once, on the Account page or under "Have a code?" next to Pay and the plans;
--   it is saved on their profile and used for every purchase it covers while it is live.
--
--   * Never Olympic Club, events or bootcamps: James named drop-in practices and memberships.
--   * Drop-ins: the hold is priced with the discount, so refunds work from what was paid.
--   * Monthly and Quarterly: the Stripe subscription is made at the discounted price, so every renewal is discounted
--     while the code is live. When the code will not be live on the next renewal date (it ends, or a coach turns it
--     off), the subscription is set to end at the close of its paid period: the webhook does this at each renewal, and
--     Coach tools do it at once when a coach ends a code early. The member is emailed 14 days before it ends and again
--     when it has ended. Renewing in the app starts when the current membership ends (007).
--   * Annual (one payment): discounted once.
--   * A use is a drop-in paid with the code (or a live hold on one) or a membership bought with it. A cancelled drop-in
--     gives its use back; renewals are not new uses.
--   * Codes are 1-99% off (free access is the Complimentary plan), and a price never goes below Stripe's $0.50 minimum.

-- ---------------------------------------------------------------------------
-- Codes, and who has one
-- ---------------------------------------------------------------------------

create table if not exists public.discount_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  percent_off int not null check (percent_off between 1 and 99),
  starts_on date not null default ((now() at time zone 'America/Los_Angeles')::date),
  ends_on date,                                  -- last day it can be used (Pacific); null = no end date
  max_uses int check (max_uses is null or max_uses >= 1),
  for_practices boolean not null default false,  -- drop-in practices
  plan_ids uuid[] not null default '{}',         -- membership plans
  active boolean not null default true,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  check (ends_on is null or ends_on >= starts_on),
  check (for_practices or cardinality(plan_ids) > 0)
);
alter table public.discount_codes enable row level security;
revoke all on public.discount_codes from anon, authenticated;

-- Memberships bought with a code (drop-in uses are the signups that carry the code).
create table if not exists public.discount_uses (
  id bigint generated always as identity primary key,
  code_id uuid not null references public.discount_codes (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  ref text not null unique,                      -- the Stripe subscription, or the Checkout session of a one-payment plan
  plan_id uuid references public.plans (id) on delete set null,
  amount_off_cents int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists discount_uses_code_idx on public.discount_uses (code_id);
alter table public.discount_uses enable row level security;
revoke all on public.discount_uses from anon, authenticated;

-- Failed tries at typing a code, so codes cannot be guessed by trying many.
create table if not exists public.discount_code_tries (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  tried_at timestamptz not null default now()
);
create index if not exists discount_code_tries_user_idx on public.discount_code_tries (user_id, tried_at);
alter table public.discount_code_tries enable row level security;
revoke all on public.discount_code_tries from anon, authenticated;

-- Players cannot write this column themselves (profiles grants update by column); set_my_discount_code checks the code.
alter table public.profiles add column if not exists discount_code_id uuid references public.discount_codes (id) on delete set null;
alter table public.signups add column if not exists discount_code_id uuid references public.discount_codes (id) on delete set null;
alter table public.memberships
  add column if not exists discount_code_id uuid references public.discount_codes (id) on delete set null,
  add column if not exists code_ending_sub text,   -- the subscription this app set to end because its code ended
  add column if not exists ended_notice_sub text;  -- the subscription whose "your membership has ended" email went out

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- Whether a code can be used at this moment: switched on and within its dates (Pacific). The usage limit is separate.
create or replace function public.code_live_at(c public.discount_codes, p_at timestamptz) returns boolean
language sql stable set search_path = public as $$
  select c.id is not null and c.active and c.starts_on <= (p_at at time zone 'America/Los_Angeles')::date
         and (c.ends_on is null or (p_at at time zone 'America/Los_Angeles')::date <= c.ends_on);
$$;

create or replace function public.code_uses(p_code uuid) returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.signups s where s.discount_code_id = p_code
            and ((s.status = 'confirmed' and s.paid_via = 'stripe') or (s.status = 'pending' and s.hold_expires_at > now())))::int
       + (select count(*) from public.discount_uses u where u.code_id = p_code)::int;
$$;

-- The price with the discount, never below Stripe's 50-cent minimum.
create or replace function public.discounted(p_amount int, p_percent int) returns int
language sql immutable as $$
  select greatest(least(p_amount, 50), round(p_amount * (100 - p_percent) / 100.0)::int);
$$;

-- The player's saved code if it can be used now: for drop-in practices (p_plan null) or for that plan.
create or replace function public.usable_code(p_user uuid, p_plan uuid default null) returns public.discount_codes
language sql stable security definer set search_path = public as $$
  select c.* from public.profiles p join public.discount_codes c on c.id = p.discount_code_id
  where p.id = p_user and public.code_live_at(c, now())
    and case when p_plan is null then c.for_practices else p_plan = any (c.plan_ids) end
    and (c.max_uses is null or public.code_uses(c.id) < c.max_uses);
$$;

-- Drop-in practices: the price with the player's code. The rules before codes are unchanged (005's pricing_for).
alter function public.pricing_for(uuid, uuid) rename to pricing_before_codes;
create or replace function public.pricing_for(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare base jsonb; k text; c public.discount_codes;
begin
  base := public.pricing_before_codes(p_user, p_practice);
  if base ->> 'via' is distinct from 'stripe' then return base; end if;
  select kind into k from public.practices where id = p_practice;
  if k is distinct from 'practice' then return base; end if;
  c := public.usable_code(p_user, null);
  if c.id is null then return base; end if;
  return base || jsonb_build_object('amount', public.discounted((base ->> 'amount')::int, c.percent_off),
    'full_amount', (base ->> 'amount')::int, 'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
end;
$$;

-- Every hold waiting for payment remembers the code its price was made with (claim_spot, the waitlist and repricing
-- all go through here); a spot that ends up paid another way carries none.
create or replace function public.signup_discount_code() returns trigger
language plpgsql security definer set search_path = public as $$
declare price jsonb;
begin
  if new.status = 'pending' and coalesce(new.amount_cents, 0) > 0 then
    if tg_op = 'UPDATE' and old.status = 'pending' and old.amount_cents is not distinct from new.amount_cents then
      return new;
    end if;
    price := public.pricing_for(new.user_id, new.practice_id);
    new.discount_code_id := case when price ->> 'via' = 'stripe' and (price ->> 'amount')::int = new.amount_cents
                                 then (price ->> 'code_id')::uuid end;
  elsif new.status in ('pending', 'confirmed') and new.paid_via is distinct from 'stripe' then
    new.discount_code_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists signups_discount_code on public.signups;
create trigger signups_discount_code before insert or update of status, amount_cents on public.signups
  for each row execute function public.signup_discount_code();

-- After a player adds or removes a code, the spots they are holding for payment are priced again.
create or replace function public.reprice_my_holds(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb;
begin
  for s in select * from public.signups where user_id = p_user and status = 'pending' and hold_expires_at > now()
             and amount_cents > 0 for update
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' = 'stripe' and (price ->> 'amount')::int <> s.amount_cents then
      update public.signups set amount_cents = (price ->> 'amount')::int where id = s.id;
    end if;
  end loop;
end;
$$;

-- Memberships: what buying this plan now costs with the player's code. 007's terms are unchanged.
alter function public.membership_purchase_terms(uuid, uuid) rename to membership_terms_before_codes;
create or replace function public.membership_purchase_terms(p_user uuid, p_plan uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t jsonb; pl public.plans; c public.discount_codes;
begin
  t := public.membership_terms_before_codes(p_user, p_plan);
  select * into pl from public.plans where id = p_plan;
  if pl.id is null then return t; end if;
  t := t || jsonb_build_object('amount_cents', pl.amount_cents);
  if t ->> 'problem' is not null then return t; end if;
  c := public.usable_code(p_user, p_plan);
  if c.id is null then return t; end if;
  -- Bought now to start later: the code must still be live when it starts (its first charge).
  if not public.code_live_at(c, greatest(now(), coalesce((t ->> 'starts_at')::timestamptz, now()))) then
    return t || jsonb_build_object('code_note', 'Your code ' || c.code || ' ends before this membership starts, so it is not used.');
  end if;
  return t || jsonb_build_object('amount_cents', public.discounted(pl.amount_cents, c.percent_off), 'full_cents', pl.amount_cents,
    'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
end;
$$;

-- What to tell Stripe about a subscription bought with a code: 'end' (do not renew: the code will not be live on the
-- renewal date), 'resume' (this app ended it for its code, and the code is live again), or nothing.
create or replace function public.code_membership_action(m public.memberships) returns text
language sql stable security definer set search_path = public as $$
  select case
    when m.stripe_subscription_id is null or m.discount_code_id is null or m.current_period_end is null
         or m.status not in ('active', 'trialing', 'past_due') then null
    when not m.cancel_at_period_end and not public.code_live_at(c, m.current_period_end) then 'end'
    when m.cancel_at_period_end and m.code_ending_sub = m.stripe_subscription_id
         and public.code_live_at(c, m.current_period_end) then 'resume'
  end
  from public.discount_codes c where c.id = m.discount_code_id;
$$;

-- The webhook, after every subscription event: remember the code (from the subscription's metadata), count the use
-- once, and say what to tell Stripe.
create or replace function public.membership_code_check(p_sub text, p_code uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.memberships; act text;
begin
  select * into m from public.memberships where stripe_subscription_id = p_sub for update;
  if not found then return jsonb_build_object('action', null); end if;
  if p_code is not null and not exists (select 1 from public.discount_codes where id = p_code) then p_code := null; end if;
  if m.discount_code_id is distinct from p_code then
    update public.memberships set discount_code_id = p_code where user_id = m.user_id;
    m.discount_code_id := p_code;
  end if;
  if p_code is not null and m.status in ('active', 'trialing', 'past_due') then
    insert into public.discount_uses (code_id, user_id, ref, plan_id, amount_off_cents)
      select p_code, m.user_id, p_sub, pl.id, pl.amount_cents - public.discounted(pl.amount_cents, c.percent_off)
      from public.plans pl, public.discount_codes c where pl.id = m.plan_id and c.id = p_code
      on conflict (ref) do nothing;
  end if;
  act := public.code_membership_action(m);
  if act = 'end' then
    update public.memberships set code_ending_sub = p_sub where user_id = m.user_id;
  elsif act is null and m.code_ending_sub = p_sub and not m.cancel_at_period_end then
    update public.memberships set code_ending_sub = null where user_id = m.user_id;  -- resumed
  end if;
  return jsonb_build_object('action', act);
end;
$$;

-- Coach tools, after a coach changes a code: every subscription Stripe must be told about now.
create or replace function public.discount_subscription_actions() returns table (sub text, action text)
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.user_id, m.stripe_subscription_id as s, public.code_membership_action(m) as act
           from public.memberships m where m.discount_code_id is not null
  loop
    continue when r.act is null;
    if r.act = 'end' then update public.memberships set code_ending_sub = r.s where user_id = r.user_id; end if;
    sub := r.s; action := r.act;
    return next;
  end loop;
end;
$$;

-- One-payment memberships (the annual plan) bought with a code.
create or replace function public.record_discount_use(p_user uuid, p_customer text, p_code uuid, p_ref text, p_plan uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; pl public.plans; c public.discount_codes;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  select * into c from public.discount_codes where id = p_code;
  select * into pl from public.plans where id = p_plan;
  if uid is null or c.id is null then return jsonb_build_object('ok', false); end if;
  insert into public.discount_uses (code_id, user_id, ref, plan_id, amount_off_cents)
    values (c.id, uid, p_ref, pl.id, coalesce(pl.amount_cents - public.discounted(pl.amount_cents, c.percent_off), 0))
    on conflict (ref) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Players: add or remove a code
-- ---------------------------------------------------------------------------

create or replace function public.code_summary(c public.discount_codes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', c.code, 'percent_off', c.percent_off, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
    'for_practices', c.for_practices,
    'plans', coalesce((select jsonb_agg(pl.name order by pl.sort, pl.amount_cents) from public.plans pl where pl.id = any (c.plan_ids)), '[]'),
    'live', public.code_live_at(c, now()),
    'used_up', c.max_uses is not null and public.code_uses(c.id) >= c.max_uses,
    'ended', not c.active or (c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date));
$$;

create or replace function public.my_discount_code() returns jsonb
language sql stable security definer set search_path = public as $$
  select public.code_summary(c) from public.profiles p join public.discount_codes c on c.id = p.discount_code_id
  where p.id = auth.uid();
$$;

-- Returns {ok, code} or {ok: false, message}: a wrong code is not an error, so the failed try is kept and counted.
create or replace function public.set_my_discount_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c public.discount_codes;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from public.discount_code_tries where user_id = uid and tried_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'message', 'Too many tries. Try again in an hour.');
  end if;
  select * into c from public.discount_codes where code = upper(btrim(coalesce(p_code, '')));
  if c.id is null or not c.active or (c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date) then
    insert into public.discount_code_tries (user_id) values (uid);
    return jsonb_build_object('ok', false, 'message', 'That code isn''t valid.');
  end if;
  if c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then
    return jsonb_build_object('ok', false, 'message', 'That code has been used up.');
  end if;
  update public.profiles set discount_code_id = c.id where id = uid;
  perform public.reprice_my_holds(uid);
  return jsonb_build_object('ok', true, 'code', public.code_summary(c));
end;
$$;

create or replace function public.clear_my_discount_code() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.profiles set discount_code_id = null where id = auth.uid();
  perform public.reprice_my_holds(auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- Coaches: make and change codes, and see how much each is used
-- ---------------------------------------------------------------------------

create or replace function public.coach_save_discount_code(p_id uuid, p_code text, p_percent int, p_starts date, p_ends date,
  p_max_uses int, p_practices boolean, p_plans uuid[], p_active boolean, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cur public.discount_codes; code_ text := upper(btrim(coalesce(p_code, ''))); plans uuid[] := coalesce(p_plans, '{}');
  id_ uuid; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if code_ !~ '^[A-Z0-9_-]{3,30}$' then raise exception 'A code is 3 to 30 letters, numbers, dashes or underscores.'; end if;
  if p_percent is null or p_percent < 1 or p_percent > 99 then
    raise exception 'The discount is 1 to 99%%. For free access, give the Complimentary plan.';
  end if;
  if p_starts is null then raise exception 'Pick the first day the code can be used.'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The last day is before the first day.'; end if;
  if p_max_uses is not null and p_max_uses < 1 then raise exception 'The usage limit is at least 1, or blank for no limit.'; end if;
  if not coalesce(p_practices, false) and cardinality(plans) = 0 then
    raise exception 'Pick what the code is for: drop-in practices, memberships, or both.';
  end if;
  if exists (select 1 from unnest(plans) x where not exists (select 1 from public.plans pl where pl.id = x and pl.billing <> 'coach')) then
    raise exception 'Codes can only be for memberships players buy.';
  end if;
  if exists (select 1 from public.discount_codes where code = code_ and id is distinct from p_id) then
    raise exception 'There is already a code %.', code_;
  end if;
  if p_id is null then
    insert into public.discount_codes (code, percent_off, starts_on, ends_on, max_uses, for_practices, plan_ids, active, note,
                                       created_by, updated_by)
      values (code_, p_percent, p_starts, p_ends, p_max_uses, coalesce(p_practices, false), plans, coalesce(p_active, true),
              coalesce(p_note, ''), auth.uid(), auth.uid())
      returning id into id_;
    return id_;
  end if;
  select * into cur from public.discount_codes where id = p_id for update;
  if not found then raise exception 'No such code.'; end if;
  used := public.code_uses(cur.id);
  if used > 0 and (code_ <> cur.code or p_percent <> cur.percent_off or coalesce(p_practices, false) <> cur.for_practices
                   or not (plans @> cur.plan_ids and cur.plan_ids @> plans)) then
    raise exception 'People have used this code, so its name, discount and what it is for cannot change. End it and make a new code.';
  end if;
  update public.discount_codes set code = code_, percent_off = p_percent, starts_on = p_starts, ends_on = p_ends,
    max_uses = p_max_uses, for_practices = coalesce(p_practices, false), plan_ids = plans, active = coalesce(p_active, true),
    note = coalesce(p_note, ''), updated_at = now(), updated_by = auth.uid()
  where id = p_id;
  return p_id;
end;
$$;

create or replace function public.coach_discount_codes()
returns table (id uuid, code text, percent_off int, starts_on date, ends_on date, max_uses int, for_practices boolean,
  plan_ids uuid[], plan_names text[], active boolean, note text, uses int, drop_in_uses int, membership_uses int,
  saved_by int, memberships_on_it int, status text, updated_at timestamptz, updated_by_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.code, c.percent_off, c.starts_on, c.ends_on, c.max_uses, c.for_practices, c.plan_ids,
    coalesce(array(select pl.name from public.plans pl where pl.id = any (c.plan_ids) order by pl.sort, pl.amount_cents), '{}'),
    c.active, c.note, public.code_uses(c.id),
    (select count(*) from public.signups s where s.discount_code_id = c.id
       and ((s.status = 'confirmed' and s.paid_via = 'stripe') or (s.status = 'pending' and s.hold_expires_at > now())))::int,
    (select count(*) from public.discount_uses u where u.code_id = c.id)::int,
    (select count(*) from public.profiles p where p.discount_code_id = c.id)::int,
    (select count(*) from public.memberships m where m.discount_code_id = c.id and m.stripe_subscription_id is not null
       and m.status in ('active', 'trialing', 'past_due') and not m.cancel_at_period_end)::int,
    case when not c.active then 'off'
         when c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'ended'
         when c.starts_on > (now() at time zone 'America/Los_Angeles')::date then 'scheduled'
         when c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then 'used_up'
         else 'live' end,
    c.updated_at, trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
  from public.discount_codes c left join public.profiles u on u.id = c.updated_by
  order by c.active desc, c.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Emails: a membership ending because its code ended (14 days before, and when it has ended)
-- ---------------------------------------------------------------------------

create or replace function public.queue_membership_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; url text;
  ends text;
begin
  select site_url into url from public.settings;
  -- 005: memberships that do not renew by itself (TeamUp, the annual plan), 14 days before they end.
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
  -- A subscription that will not renew because its discount code ended: 14 days before it ends.
  for r in
    select m.user_id, m.current_period_end, pl.name, c.code from public.memberships m
      join public.plans pl on pl.id = m.plan_id join public.discount_codes c on c.id = m.discount_code_id
    where m.stripe_subscription_id is not null and m.status in ('active', 'trialing', 'past_due') and m.cancel_at_period_end
      and m.reminded_at is null and m.current_period_end > now() and m.current_period_end <= now() + interval '14 days'
      and not public.code_live_at(c, m.current_period_end)
    for update of m
  loop
    ends := to_char(r.current_period_end at time zone 'America/Los_Angeles', 'FMDay, Mon FMDD');
    perform public.queue_email(r.user_id, 'membership_code_ending', 'Your SF Tsunami membership ends ' || ends,
      'Your ' || r.name || ' membership ends on ' || ends || '. It was discounted with the code ' || r.code
      || ', which has ended, so it will not renew by itself.' || chr(10) || chr(10)
      || 'To keep your membership, renew in the app at full price or with a new code. A renewal starts when this one ends: '
      || url || '/#account');
    update public.memberships set reminded_at = now() where user_id = r.user_id;
    n := n + 1;
  end loop;
  -- ...and once it has ended (unless they have already renewed: a renewal replaces this membership).
  for r in
    select m.user_id, m.stripe_subscription_id, pl.name, c.code from public.memberships m
      join public.plans pl on pl.id = m.plan_id join public.discount_codes c on c.id = m.discount_code_id
    where m.stripe_subscription_id is not null and m.ended_notice_sub is distinct from m.stripe_subscription_id
      and (m.status = 'canceled' or m.current_period_end <= now())
      and m.current_period_end > now() - interval '7 days' and not public.code_live_at(c, m.current_period_end)
    for update of m
  loop
    perform public.queue_email(r.user_id, 'membership_code_ended', 'Your SF Tsunami membership has ended',
      'Your ' || r.name || ' membership has ended. It was discounted with the code ' || r.code || ', which has ended.'
      || chr(10) || chr(10) || 'Renew in the app at full price or with a new code: ' || url || '/#account');
    update public.memberships set ended_notice_sub = r.stripe_subscription_id where user_id = r.user_id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (Supabase lets the browser call new functions unless told otherwise)
-- ---------------------------------------------------------------------------

revoke execute on function public.code_live_at(public.discount_codes, timestamptz), public.code_uses(uuid),
  public.discounted(int, int), public.usable_code(uuid, uuid), public.pricing_for(uuid, uuid),
  public.signup_discount_code(), public.reprice_my_holds(uuid), public.membership_purchase_terms(uuid, uuid),
  public.code_membership_action(public.memberships), public.membership_code_check(text, uuid),
  public.discount_subscription_actions(), public.record_discount_use(uuid, text, uuid, text, uuid),
  public.code_summary(public.discount_codes), public.my_discount_code(), public.set_my_discount_code(text),
  public.clear_my_discount_code(), public.coach_save_discount_code(uuid, text, int, date, date, int, boolean, uuid[], boolean, text),
  public.coach_discount_codes(), public.queue_membership_reminders()
  from public, anon, authenticated;
grant execute on function public.my_discount_code(), public.set_my_discount_code(text), public.clear_my_discount_code(),
  public.coach_save_discount_code(uuid, text, int, date, date, int, boolean, uuid[], boolean, text), public.coach_discount_codes()
  to authenticated;
grant execute on function public.membership_purchase_terms(uuid, uuid), public.membership_code_check(text, uuid),
  public.discount_subscription_actions(), public.record_discount_use(uuid, text, uuid, text, uuid),
  public.queue_membership_reminders(), public.pricing_for(uuid, uuid)
  to service_role;
