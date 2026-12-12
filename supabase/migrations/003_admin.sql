-- SF Tsunami: the coach/admin side, on top of 001_schema.sql and 002_payment_fixes.sql.
-- Safe to run on a database that has 001 and 002 applied. Every rule here is covered by tests/db_test.sql.
--
--   Tiers         Coaches define tiers (seeded: Drop In, Member, Comp, Blocked). A tier can block signups, set a practice
--                 price (0 = comp), give a monthly practice allowance like a membership, and set early-access windows
--                 for practices and for events. Players get Member automatically while a Stripe membership is active
--                 and Drop In otherwise; a tier a coach sets wins, optionally until a date (also used for TeamUp carry-over).
--   Refunds       Full refund until full_refund_by (24 hours before), late_refund_pct (50%) until cancel_by (3 hours
--                 before), nothing after. Each practice keeps the terms it was created with. Members get the practice
--                 back unless they cancel after cancel_by. Events can be "no refunds".
--   Practices     Price and refund terms lock once anyone has signed up. Moving a practice moves its deadlines. Raising a
--                 cap fills it from the waitlist. A practice with signups cannot be deleted (cancel it instead).
--   Events        kind = 'event': a name, optional multi-day end, its own price; who can sign up (everyone, certain tiers,
--                 invite only); opens by tier or right away. Memberships never cover events.
--   Invites       A coach invites a player to a practice or event: lets them in despite tier rules, invite-only and the
--                 opening time (not despite capacity or a blocked tier).
--   Agreements    Versioned code of conduct and privacy policy. Players must accept the latest version of each.
--   Payments      Receipt numbers, refunds linked to the payment they refund, a payment list with Paid / Partly refunded /
--                 Refunded, and coach refunds of any amount (edge function refund-payment).
--   Members       coach_members(): profile, tier, membership, agreements, sign-in method, and practices / cancels / late
--                 cancels / no-shows over a period.
--   Settings      Remember who changed them last and when.

-- ---------------------------------------------------------------------------
-- Settings: refund windows and audit
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists full_refund_hours int not null default 24 check (full_refund_hours >= 0),
  add column if not exists late_refund_pct int not null default 50 check (late_refund_pct between 0 and 100),
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by uuid references public.profiles (id) on delete set null;
comment on column public.settings.cancel_hours is 'No refund (and a member''s practice is used) when cancelling within this many hours of the start.';
comment on column public.settings.full_refund_hours is 'Full refund when cancelling at least this many hours before the start.';
comment on column public.settings.late_refund_pct is 'Percent refunded when cancelling between full_refund_hours and cancel_hours before the start.';

create or replace function public.stamp_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists settings_stamp on public.settings;
create trigger settings_stamp before update on public.settings for each row execute function public.stamp_change();

-- ---------------------------------------------------------------------------
-- Tiers
-- ---------------------------------------------------------------------------

create table if not exists public.tiers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (trim(name) <> ''),
  sort int not null default 0,
  can_sign_up boolean not null default true,
  practice_fee_cents int check (practice_fee_cents >= 0),        -- null = the practice's price; 0 = free (comp)
  practices_per_month int check (practices_per_month > 0),       -- monthly allowance like a membership, without Stripe
  practice_open_hours int check (practice_open_hours >= 0),      -- practices open this long before; null = the practice's own time
  event_open_hours int check (event_open_hours >= 0),            -- events that open by tier; null = the event's own time
  auto text unique check (auto in ('drop_in', 'member')),        -- given automatically when a coach has not set a tier
  note text not null default ''
);
insert into public.tiers (name, sort, can_sign_up, practice_fee_cents, practices_per_month, auto, note)
select t.name, t.sort, t.can_sign_up, t.fee, t.per_month, t.auto, t.note
from (values
  ('Drop In', 1, true,  null::int, null::int, 'drop_in', 'Everyone without a membership. Pays the practice price.'),
  ('Member',  2, true,  null,      8,         'member',  'Anyone with an active membership. Coaches can also set it by hand, for example until a date.'),
  ('Comp',    3, true,  0,         null,      null,      'Practices are free.'),
  ('Blocked', 4, false, null,      null,      null,      'Cannot sign up.')
) as t(name, sort, can_sign_up, fee, per_month, auto, note)
where not exists (select 1 from public.tiers x where x.name = t.name or x.auto = t.auto);

alter table public.profiles
  add column if not exists tier_id uuid references public.tiers (id) on delete set null,
  add column if not exists tier_until date,                      -- last day (Pacific) the coach-set tier applies
  add column if not exists tier_note text not null default '';

alter table public.tiers enable row level security;
drop policy if exists tiers_read on public.tiers;
create policy tiers_read on public.tiers for select to authenticated using (true);
drop policy if exists tiers_write on public.tiers;
create policy tiers_write on public.tiers for all to authenticated using (public.is_coach()) with check (public.is_coach());
grant select, insert, update, delete on public.tiers to authenticated;

-- ---------------------------------------------------------------------------
-- Practices and events
-- ---------------------------------------------------------------------------

alter table public.practices
  add column if not exists kind text not null default 'practice' check (kind in ('practice', 'event')),
  add column if not exists name text not null default '',
  add column if not exists full_refund_by timestamptz,
  add column if not exists late_refund_pct int check (late_refund_pct between 0 and 100),
  add column if not exists refund_policy text not null default 'standard' check (refund_policy in ('standard', 'none')),
  add column if not exists eligibility text not null default 'everyone' check (eligibility in ('everyone', 'tiers', 'invite')),
  add column if not exists eligible_tiers uuid[] not null default '{}',
  add column if not exists opens_by_tier boolean not null default true,
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by uuid references public.profiles (id) on delete set null;

-- Practices made before this migration: lock today's price and refund terms.
update public.practices pr set
  fee_cents = coalesce(pr.fee_cents, st.drop_in_cents),
  full_refund_by = coalesce(pr.full_refund_by, least(pr.starts_at - make_interval(hours => st.full_refund_hours), pr.cancel_by)),
  late_refund_pct = coalesce(pr.late_refund_pct, st.late_refund_pct)
from public.settings st
where pr.fee_cents is null or pr.full_refund_by is null or pr.late_refund_pct is null;
alter table public.practices alter column fee_cents set not null;
alter table public.practices alter column full_refund_by set not null;
alter table public.practices alter column late_refund_pct set not null;

-- Fill in price, opening time and refund terms from settings; lock them once people sign up; move deadlines with the start.
create or replace function public.practice_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.settings; delta interval;
begin
  select * into st from public.settings;
  if tg_op = 'INSERT' then
    if new.fee_cents is null then
      if new.kind = 'event' then raise exception 'Set a price for the event (0 for free).'; end if;
      new.fee_cents := st.drop_in_cents;
    end if;
    if new.opens_at is null then
      new.opens_at := case when new.opens_by_tier then new.starts_at - make_interval(hours => st.opens_hours) else now() end;
    end if;
    if new.cancel_by is null then
      new.cancel_by := new.starts_at - make_interval(hours => st.cancel_hours);
      new.full_refund_by := coalesce(new.full_refund_by, new.starts_at - make_interval(hours => st.full_refund_hours));
    end if;
    new.full_refund_by := least(coalesce(new.full_refund_by, new.cancel_by), new.cancel_by);  -- one deadline given: no partial window
    new.late_refund_pct := coalesce(new.late_refund_pct, st.late_refund_pct);
    return new;
  end if;

  if (new.fee_cents, new.late_refund_pct, new.refund_policy) is distinct from (old.fee_cents, old.late_refund_pct, old.refund_policy)
     and exists (select 1 from public.signups where practice_id = old.id
                 and (status in ('pending', 'confirmed', 'waitlist') or stripe_payment_intent is not null)) then
    raise exception 'The price and refund terms are locked once players have signed up.';
  end if;
  if new.starts_at is distinct from old.starts_at then
    delta := new.starts_at - old.starts_at;
    if new.ends_at = old.ends_at then new.ends_at := old.ends_at + delta; end if;
    if new.opens_at = old.opens_at then new.opens_at := old.opens_at + delta; end if;
    if new.cancel_by = old.cancel_by then new.cancel_by := old.cancel_by + delta; end if;
    if new.full_refund_by = old.full_refund_by then new.full_refund_by := old.full_refund_by + delta; end if;
  end if;
  new.full_refund_by := least(new.full_refund_by, new.cancel_by);
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists practices_defaults on public.practices;
create trigger practices_defaults before insert or update on public.practices
  for each row execute function public.practice_defaults();

-- More spots: fill them from the waitlist.
create or replace function public.practice_caps_raised() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.field_cap > old.field_cap or new.goalie_cap > old.goalie_cap then
    perform public.promote_waitlist(new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists practices_caps_raised on public.practices;
create trigger practices_caps_raised after update of field_cap, goalie_cap on public.practices
  for each row execute function public.practice_caps_raised();

-- Deleting would lose who signed up and paid; cancel instead.
create or replace function public.practice_no_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.signups where practice_id = old.id) then
    raise exception 'People have signed up for this, so it cannot be deleted. Cancel it instead.';
  end if;
  return old;
end;
$$;
drop trigger if exists practices_no_delete on public.practices;
create trigger practices_no_delete before delete on public.practices for each row execute function public.practice_no_delete();

-- ---------------------------------------------------------------------------
-- Signups: who cancelled, and what was refunded
-- ---------------------------------------------------------------------------

alter table public.signups
  add column if not exists cancel_reason text check (cancel_reason in ('self', 'withdrew', 'coach', 'expired', 'practice_cancelled', 'blocked')),
  add column if not exists refund_pct int check (refund_pct between 0 and 100);
alter table public.signups drop constraint if exists signups_paid_via_check;
alter table public.signups add constraint signups_paid_via_check
  check (paid_via in ('membership', 'stripe', 'manual', 'free', 'comp'));

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

create table if not exists public.invites (
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (practice_id, user_id)
);
alter table public.invites enable row level security;
drop policy if exists invites_read on public.invites;
create policy invites_read on public.invites for select to authenticated using (user_id = auth.uid() or public.is_coach());
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete to authenticated using (public.is_coach());
grant select, delete on public.invites to authenticated;

-- ---------------------------------------------------------------------------
-- Agreements: versioned code of conduct and privacy policy
-- ---------------------------------------------------------------------------

create table if not exists public.agreements (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('code_of_conduct', 'privacy')),
  version int not null check (version > 0),
  title text not null,
  body text not null default '',
  url text,
  published_at timestamptz not null default now(),
  published_by uuid references public.profiles (id) on delete set null,
  unique (kind, version)
);
create table if not exists public.agreement_acceptances (
  user_id uuid not null references public.profiles (id) on delete cascade,
  agreement_id uuid not null references public.agreements (id) on delete cascade,
  accepted_at timestamptz not null default now(),
  primary key (user_id, agreement_id)
);
alter table public.agreements enable row level security;
alter table public.agreement_acceptances enable row level security;
drop policy if exists agreements_read on public.agreements;
create policy agreements_read on public.agreements for select to authenticated using (true);
drop policy if exists acceptances_read on public.agreement_acceptances;
create policy acceptances_read on public.agreement_acceptances for select to authenticated using (user_id = auth.uid() or public.is_coach());
grant select on public.agreements, public.agreement_acceptances to authenticated;
revoke insert, update, delete on public.agreements, public.agreement_acceptances from authenticated, anon;

-- The code of conduct players were already agreeing to becomes version 1. Its text or link is set in Coach tools.
insert into public.agreements (kind, version, title)
select 'code_of_conduct', 1, 'Team code of conduct'
where not exists (select 1 from public.agreements where kind = 'code_of_conduct');
insert into public.agreement_acceptances (user_id, agreement_id, accepted_at)
select p.id, a.id, p.code_of_conduct_at
from public.profiles p cross join public.agreements a
where a.kind = 'code_of_conduct' and a.version = 1 and p.code_of_conduct_at is not null
on conflict do nothing;

create or replace view public.current_agreements as
select distinct on (kind) * from public.agreements order by kind, version desc;
revoke all on public.current_agreements from anon;
grant select on public.current_agreements to authenticated;

create or replace function public.missing_agreement(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select a.kind from public.current_agreements a
  where not exists (select 1 from public.agreement_acceptances x where x.user_id = p_user and x.agreement_id = a.id)
  order by a.kind limit 1;
$$;

-- Ticking the old "I agree to the code of conduct" box on the profile accepts the current version.
create or replace function public.profile_coc_accept() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.code_of_conduct_at is not null and new.code_of_conduct_at is distinct from old.code_of_conduct_at then
    insert into public.agreement_acceptances (user_id, agreement_id)
    select new.id, id from public.current_agreements where kind = 'code_of_conduct'
    on conflict do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_coc_accept on public.profiles;
create trigger profiles_coc_accept after update of code_of_conduct_at on public.profiles
  for each row execute function public.profile_coc_accept();

create or replace function public.accept_agreement(p_agreement uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.agreements;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into a from public.current_agreements where id = p_agreement;
  if not found then raise exception 'That is not the current version. Reload the page.'; end if;
  insert into public.agreement_acceptances (user_id, agreement_id) values (auth.uid(), a.id) on conflict do nothing;
  if a.kind = 'code_of_conduct' then
    update public.profiles set code_of_conduct_at = coalesce(code_of_conduct_at, now()) where id = auth.uid();
  end if;
end;
$$;

create or replace function public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text) returns public.agreements
language plpgsql security definer set search_path = public as $$
declare a public.agreements;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(trim(p_body), '') = '' and coalesce(trim(p_url), '') = '' then raise exception 'Add the text or a link.'; end if;
  insert into public.agreements (kind, version, title, body, url, published_by)
  values (p_kind, coalesce((select max(version) from public.agreements where kind = p_kind), 0) + 1,
          coalesce(nullif(trim(p_title), ''), case p_kind when 'privacy' then 'Privacy policy' else 'Team code of conduct' end),
          coalesce(p_body, ''), nullif(trim(coalesce(p_url, '')), ''), auth.uid())
  returning * into a;
  return a;
end;
$$;

-- Fix the text of the current version without asking everyone to agree again (typos, a new link).
create or replace function public.coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.agreements set title = coalesce(nullif(trim(p_title), ''), title), body = coalesce(p_body, ''),
    url = nullif(trim(coalesce(p_url, '')), '')
  where id = p_agreement;
end;
$$;

-- ---------------------------------------------------------------------------
-- Payments: receipt numbers and linked refunds
-- ---------------------------------------------------------------------------

alter table public.payments
  add column if not exists receipt_no bigint generated by default as identity (start with 1001),
  add column if not exists refund_for text,                      -- refunds: stripe_id of the payment refunded
  add column if not exists payment_intent text;                  -- membership invoices: the payment intent that paid them
create unique index if not exists payments_receipt_no on public.payments (receipt_no);
create index if not exists payments_refund_for on public.payments (refund_for) where refund_for is not null;
create index if not exists payments_intent on public.payments (payment_intent) where payment_intent is not null;

-- One row per payment, with how much of it has been refunded. Runs with the reader's row-level security:
-- coaches see everyone's, players their own.
create or replace view public.payment_list with (security_invoker = true) as
select p.id, p.receipt_no, p.created_at, p.kind, p.description, p.amount_cents, p.stripe_id, p.receipt_url, p.user_id,
  trim(pf.first_name || ' ' || pf.last_name) as name, pf.email,
  s.practice_id, pc.starts_at as practice_starts_at, coalesce(nullif(pc.name, ''), pc.title) as practice_title,
  coalesce(r.refunded, 0)::int as refunded_cents,
  case when coalesce(r.refunded, 0) = 0 then 'paid'
       when r.refunded >= p.amount_cents then 'refunded'
       else 'partly_refunded' end as status
from public.payments p
join public.profiles pf on pf.id = p.user_id
left join public.signups s on s.id = p.signup_id
left join public.practices pc on pc.id = s.practice_id
left join lateral (select -sum(x.amount_cents) as refunded from public.payments x
                   where x.kind = 'refund' and x.refund_for = p.stripe_id) r on true
where p.kind <> 'refund';
revoke all on public.payment_list from anon;
grant select on public.payment_list to authenticated;

create or replace function public.record_refund(p_signup uuid, p_refund text, p_amount int, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.signups; d text;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
      refund_status = 'refunded' where id = p_signup;
    select description into d from public.payments where stripe_id = s.stripe_payment_intent;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (s.user_id, s.id, 'refund', 'Refund: ' || coalesce(d, 'practice'), -abs(p_amount), p_refund, s.stripe_payment_intent)
      on conflict (stripe_id) do nothing;
  else
    update public.signups set refund_status = 'failed' where id = p_signup;
  end if;
end;
$$;

-- Any Stripe refund (webhook charge.refunded, dashboard refunds): find the payment by its payment intent.
create or replace function public.record_refund_for_intent(p_intent text, p_refund text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments
  where kind <> 'refund' and (stripe_id = p_intent or payment_intent = p_intent)
  order by created_at limit 1;
  if not found then return; end if;
  if pay.kind = 'drop_in' then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = p_intent;
  end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
end;
$$;

-- Coach refund (edge function refund-payment), step 1: check the amount and say what to refund in Stripe.
create or replace function public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments; refunded int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'coach') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  select coalesce(-sum(amount_cents), 0) into refunded from public.payments where kind = 'refund' and refund_for = pay.stripe_id;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > pay.amount_cents - refunded then
    raise exception 'Only $% of this payment is left to refund.', to_char((pay.amount_cents - refunded) / 100.0, 'FM999990.00');
  end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', pay.amount_cents - refunded - p_amount);
end;
$$;

-- Step 2: record the refund Stripe made. Idempotent on the refund id.
create or replace function public.record_payment_refund(p_payment uuid, p_refund text, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment;
  if not found then return; end if;
  if pay.kind = 'drop_in' then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = pay.stripe_id;
  end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
end;
$$;

-- Membership invoices now keep their payment intent, so refunds of them can be found and recorded.
drop function if exists public.record_membership_invoice(uuid, text, text, int, text, text);
create or replace function public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount int,
  p_receipt text, p_description text, p_intent text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_amount <= 0 then return jsonb_build_object('ok', true, 'skipped', true); end if;
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent)
    values (uid, 'membership', coalesce(nullif(p_description, ''), 'Membership'), p_amount, p_invoice, p_receipt, p_intent)
    on conflict (stripe_id) do update set payment_intent = coalesce(public.payments.payment_intent, excluded.payment_intent);
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who someone is for pricing and access
-- ---------------------------------------------------------------------------

-- The tier that applies to this person for something happening at p_at.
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
  where auto = case when public.member_covers(p_user, p_at) then 'member' else 'drop_in' end;
  return t;
end;
$$;

-- Practices a month covered for this person at p_at: their Stripe plan, or the allowance of a tier a coach set
-- for them, whichever is more. (The automatic Member tier adds nothing on top of the plan.)
create or replace function public.allowance_for(p_user uuid, p_at timestamptz) returns int
language sql stable security definer set search_path = public as $$
  select greatest(
    case when public.member_covers(p_user, p_at) then public.membership_allowance(p_user) else 0 end,
    coalesce((select t.practices_per_month from public.profiles p join public.tiers t on t.id = p.tier_id
              where p.id = p_user
                and (p.tier_until is null or p.tier_until >= (p_at at time zone 'America/Los_Angeles')::date)), 0));
$$;

-- Practices (not events) a member has used in the Pacific month of p_start. A cancellation after cancel_by
-- (refund_pct 0) still uses it.
create or replace function public.membership_used(p_user uuid, p_start timestamptz) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.signups s
  join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user
    and pr.kind = 'practice'
    and s.paid_via = 'membership'
    and (s.status in ('pending', 'confirmed')
         or (s.status = 'cancelled' and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0))
    and date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')
        = date_trunc('month', p_start at time zone 'America/Los_Angeles');
$$;

-- When signups open for this person: their tier's window if the practice opens by tier.
create or replace function public.opens_for(p_user uuid, p_practice uuid) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; hrs int;
begin
  select * into pr from public.practices where id = p_practice;
  if exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user) then return '-infinity'; end if;
  if not pr.opens_by_tier then return pr.opens_at; end if;
  t := public.tier_of(p_user, pr.starts_at);
  hrs := case pr.kind when 'event' then t.event_open_hours else t.practice_open_hours end;
  return case when hrs is null then pr.opens_at else pr.starts_at - make_interval(hours => hrs) end;
end;
$$;

-- Why this person cannot sign up (null when they can). Capacity is handled by the waitlist, not here.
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
  if missing = 'privacy' then return 'Accept the privacy policy on your Account page first.'; end if;
  return null;
end;
$$;

-- What this person would pay, and how: 'free' (no price), 'comp' (their tier), 'membership', 'stripe', or 'blocked'.
create or replace function public.pricing_for(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; fee int; used int; allow int;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return jsonb_build_object('via', 'blocked', 'amount', 0, 'tier', t.name); end if;
  if pr.fee_cents = 0 then return jsonb_build_object('via', 'free', 'amount', 0, 'tier', t.name); end if;
  if pr.kind = 'event' then return jsonb_build_object('via', 'stripe', 'amount', pr.fee_cents, 'tier', t.name); end if;
  if t.practice_fee_cents = 0 then return jsonb_build_object('via', 'comp', 'amount', 0, 'tier', t.name); end if;
  fee := coalesce(t.practice_fee_cents, pr.fee_cents);
  allow := public.allowance_for(p_user, pr.starts_at);
  if allow > 0 then
    used := public.membership_used(p_user, pr.starts_at);
    if used < allow then
      return jsonb_build_object('via', 'membership', 'amount', 0, 'used', used, 'allowance', allow, 'tier', t.name);
    end if;
    return jsonb_build_object('via', 'stripe', 'amount', fee, 'used', used, 'allowance', allow, 'tier', t.name);
  end if;
  return jsonb_build_object('via', 'stripe', 'amount', fee, 'tier', t.name);
end;
$$;

-- For the practice cards: price, this person's opening time, and why they cannot sign up (if so).
create or replace function public.my_price(p_practice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.pricing_for(auth.uid(), p_practice)
    || jsonb_build_object('opens_at', public.opens_for(auth.uid(), p_practice),
                          'problem', public.join_problem(auth.uid(), p_practice),
                          'invited', exists (select 1 from public.invites where practice_id = p_practice and user_id = auth.uid()));
$$;

-- The same for several practices in one request: {practice_id: my_price}.
create or replace function public.my_prices(p_practices uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(x.id, public.my_price(x.id)), '{}'::jsonb)
  from unnest(p_practices) as x(id) join public.practices pr on pr.id = x.id;
$$;

create or replace function public.my_membership() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'active', public.allowance_for(auth.uid(), now()) > 0,
    'allowance', public.allowance_for(auth.uid(), now()),
    'used', public.membership_used(auth.uid(), now()),
    'tier', (public.tier_of(auth.uid(), now())).name,
    'tier_until', (select tier_until from public.profiles where id = auth.uid() and tier_id is not null),
    'plan', (select pl.name from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = auth.uid()),
    'status', (select status from public.memberships where user_id = auth.uid()),
    'renews', (select current_period_end from public.memberships where user_id = auth.uid()),
    'ends', (select cancel_at_period_end from public.memberships where user_id = auth.uid())
  );
$$;

-- ---------------------------------------------------------------------------
-- Signing up, the waitlist and cancelling, with tiers, events and refund windows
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
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'blocked' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked' where id = w.id;
      elsif price ->> 'via' = 'stripe' then
        update public.signups set status = 'pending', amount_cents = (price ->> 'amount')::int, promoted_at = now(),
          hold_expires_at = now() + make_interval(mins => promo) where id = w.id;
      else
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
          hold_expires_at = null where id = w.id;
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; p uuid;
begin
  for p in
    with gone as (
      update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
      where status = 'pending' and hold_expires_at <= now() returning practice_id
    ) select distinct practice_id from gone
  loop
    perform public.promote_waitlist(p);
    n := n + 1;
  end loop;
  return n;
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
    if price ->> 'via' in ('membership', 'free', 'comp') then
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and ends_at > now() loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

-- Refund owed when this signup is cancelled now. Returns {refund, amount, pct, late, ...}; the edge function
-- refunds `amount` in Stripe. A player cancelling their own spot: 100% until full_refund_by, late_refund_pct until
-- cancel_by, 0 after (and always 0 for "no refunds" events). A coach removing someone, or force_refund: 100%.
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
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via = 'stripe' and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via = 'membership' then 100 else pr.late_refund_pct end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct, 0) > 0;
  amt := case when refund then (s.amount_cents * pct) / 100 else 0 end;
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
                                               'amount', amount_cents, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from public.signups
    where practice_id = p_practice and status = 'confirmed' and paid_via = 'stripe'
      and stripe_payment_intent is not null and refunded_at is null;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null,
      cancel_reason = 'practice_cancelled', refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership') then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;

-- ---------------------------------------------------------------------------
-- Coach tools
-- ---------------------------------------------------------------------------

create or replace function public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_tier is not null and not exists (select 1 from public.tiers where id = p_tier) then raise exception 'No such tier.'; end if;
  update public.profiles set tier_id = p_tier, tier_until = case when p_tier is null then null else p_until end,
    tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;

create or replace function public.coach_invite(p_practice uuid, p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into p from public.profiles where lower(email) = lower(trim(p_email));
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
  if not exists (select 1 from public.practices where id = p_practice) then raise exception 'Practice not found.'; end if;
  insert into public.invites (practice_id, user_id, invited_by) values (p_practice, p.id, auth.uid()) on conflict do nothing;
  return trim(p.first_name || ' ' || p.last_name);
end;
$$;

-- Everyone, with what coaches need to run the team. p_days limits the counts to the last p_days days (null = all time).
create or replace function public.coach_members(p_days int default 90)
returns table (
  id uuid, email text, first_name text, last_name text, role public.app_role, phone text,
  usaw_number text, usaw_expires date, birthday date, age_dec31 int,
  emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamptz,
  tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean,
  membership_status text, membership_plan text, membership_renews timestamptz,
  agreements_ok boolean, sign_in text,
  practices int, cancels int, late_cancels int, no_shows int, last_practice timestamptz)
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
    coalesce(c.practices, 0), coalesce(c.cancels, 0), coalesce(c.late_cancels, 0), coalesce(c.no_shows, 0), c.last_practice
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
-- Grants (001 revoked execute on every function; new ones need explicit grants)
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon;
revoke execute on function public.stamp_change(), public.practice_defaults(), public.practice_caps_raised(),
  public.practice_no_delete(), public.profile_coc_accept(), public.missing_agreement(uuid),
  public.record_refund_for_intent(text, text, int), public.coach_refund_plan(uuid, uuid, int),
  public.record_payment_refund(uuid, text, int), public.record_membership_invoice(uuid, text, text, int, text, text, text),
  public.tier_of(uuid, timestamptz), public.allowance_for(uuid, timestamptz), public.opens_for(uuid, uuid),
  public.join_problem(uuid, uuid), public.pricing_for(uuid, uuid), public.membership_used(uuid, timestamptz),
  public.promote_waitlist(uuid), public.expire_holds(), public.membership_activated(uuid),
  public.cancel_signup_db(uuid, uuid, boolean), public.cancel_practice_db(uuid, uuid), public.record_refund(uuid, text, int, boolean)
  from authenticated;
grant execute on function public.accept_agreement(uuid), public.coach_publish_agreement(text, text, text, text),
  public.coach_edit_agreement(uuid, text, text, text), public.coach_set_tier(uuid, uuid, date, text),
  public.coach_invite(uuid, text), public.coach_members(int), public.claim_spot(uuid, text), public.my_price(uuid),
  public.my_prices(uuid[]),
  public.my_membership() to authenticated;
grant execute on function public.coach_refund_plan(uuid, uuid, int), public.record_payment_refund(uuid, text, int),
  public.record_membership_invoice(uuid, text, text, int, text, text, text), public.record_refund_for_intent(text, text, int),
  public.cancel_signup_db(uuid, uuid, boolean), public.cancel_practice_db(uuid, uuid), public.record_refund(uuid, text, int, boolean),
  public.expire_holds(), public.promote_waitlist(uuid), public.membership_activated(uuid) to service_role;
