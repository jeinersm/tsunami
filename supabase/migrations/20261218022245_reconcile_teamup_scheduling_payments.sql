-- 039: allergies apart from medical notes, a staff-only note per person, and the roster's emails.
--
-- TeamUp keeps three kinds of notes on a customer: medical issues, allergies and general notes. Players now fill in
-- allergies next to their medical notes (optional, like medical notes). The general note is staff-only: admins write
-- it, coaches and admins read it on the roster, and players never see it (it is not on their profile row). For
-- people linked to TeamUp, TeamUp's own customer notes show under it. The roster also gains each person's email, for
-- "Download roster" and "Copy emails" on the check-in screen and Coach tools.

alter table public.profiles add column if not exists allergies text check (char_length(allergies) <= 1000);
comment on column public.profiles.allergies is 'Optional. Seen only by the player and staff (row-level security on profiles).';
grant update (allergies) on public.profiles to authenticated;

create table if not exists public.staff_notes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  note text not null check (note <> '' and char_length(note) <= 4000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists staff_notes_updated_by_idx on public.staff_notes (updated_by);
alter table public.staff_notes enable row level security;
revoke all on public.staff_notes from anon, authenticated;
comment on table public.staff_notes is 'A staff-only general note about a person. Read through staff_roster and coach_member_note only.';

-- Admins write the note; an empty one removes it.
create or replace function public.coach_set_staff_note(p_user uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No account for that player.'; end if;
  if n is null then
    delete from public.staff_notes where user_id = p_user;
  else
    insert into public.staff_notes (user_id, note, updated_by) values (p_user, n, auth.uid())
    on conflict (user_id) do update set note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform public.log_action(auth.uid(), 'staff_note', p_user, null,
    case when n is null then 'Removed the staff note about ' else 'Updated the staff note about ' end || public.person_name(p_user));
end;
$$;

-- Coaches and admins read it (with TeamUp's notes for a linked person, and allergies) on a member's page.
create or replace function public.coach_member_note(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return jsonb_build_object(
    'note', (select note from public.staff_notes where user_id = p_user),
    'teamup_note', (select string_agg(c.notes, E'\n' order by c.name) from teamup.customers c
                    where c.linked_user = p_user and nullif(trim(c.notes), '') is not null),
    'allergies', (select allergies from public.profiles where id = p_user));
end;
$$;

-- Players save allergies with the rest of their profile (005's function, with one more field).
create or replace function public.confirm_my_profile(p jsonb) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare me public.profiles; missing text[];
  function_fields constant text[] := array['first_name', 'last_name', 'phone', 'birthday', 'gender', 'pronouns',
    'address_line1', 'address_line2', 'city', 'region', 'postcode', 'country', 'emergency_name', 'emergency_relationship',
    'emergency_phone', 'marketing_preference', 'usaw_number', 'usaw_expires', 'medical_notes', 'allergies'];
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
    medical_notes = case when p ? 'medical_notes' then nullif(trim(p ->> 'medical_notes'), '') else medical_notes end,
    allergies = case when p ? 'allergies' then nullif(trim(p ->> 'allergies'), '') else allergies end
  where id = auth.uid() returning * into me;
  missing := public.profile_missing(me.id);
  if cardinality(missing) > 0 then raise exception 'Please fill in: %.', array_to_string(missing, ', '); end if;
  update public.profiles set profile_confirmed_at = now() where id = me.id returning * into me;
  return me;
end;
$$;

-- The roster (026) gains email, allergies and the staff note. Its columns change, so it is made again.
drop function if exists public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place int, paid_via text, owes_cents int, no_show boolean, created_at timestamptz, phone text,
  emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows int, birthday_days int, checked_in_at timestamptz, team text, walk_in boolean, cohort text,
  email text, allergies text, staff_note text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    pf.medical_notes, pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
      + (select tc.no_shows from teamup.session_counts(s.user_id, null) tc),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email, pf.allergies, nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), '')
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

revoke execute on function public.coach_set_staff_note(uuid, text), public.coach_member_note(uuid),
  public.staff_roster(uuid[]) from public, anon;
grant execute on function public.coach_set_staff_note(uuid, text), public.coach_member_note(uuid),
  public.staff_roster(uuid[]) to authenticated;

-- Closing an account (015) blanks the profile; allergies and the staff note go too.
create or replace function public.forget_closed_027() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.allergies := null;
  delete from public.staff_notes where user_id = new.id;
  return new;
end;
$$;
drop trigger if exists profiles_closed_027 on public.profiles;
create trigger profiles_closed_027 before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_027();
revoke execute on function public.forget_closed_027() from public, anon, authenticated;

-- 040: players book a session they went to, until 3 days after it started (TeamUp's rule, TEAMUP_AUDIT.md).
--
-- Until now a session could not be booked once it ended. A player who came without booking (or whose booking failed)
-- can now book it afterwards, at the price they would have paid, so attendance and money line up. The window is
-- settings.late_booking_hours (72; 0 goes back to closing at the end). Once a session has started, a full list says
-- so instead of taking a waitlist that nobody would ever be promoted from.
-- confirm_paid used the end as its "closed" line too, so a late booking's payment would have been refunded; it now
-- uses the same window.

alter table public.settings add column if not exists late_booking_hours int not null default 72
  check (late_booking_hours between 0 and 336);

-- "1 day", "3 days": for messages.
create or replace function public.plural_text(n int, word text) returns text
language sql immutable set search_path = public as $$
  select n || ' ' || word || case when n = 1 then '' else 's' end;
$$;

-- When booking closes: the end, or the start plus the late-booking window if that is later.
create or replace function public.booking_closes_at(p_practice uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select greatest(pr.ends_at, pr.starts_at + make_interval(hours => st.late_booking_hours))
  from public.practices pr, public.settings st where pr.id = p_practice;
$$;

-- claim_spot (019) with the window and the no-waitlist-after-the-start rule.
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
  -- 028: open until 3 days after the start (settings.late_booking_hours), or until the end if that is later.
  if public.booking_closes_at(p_practice) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  -- 019: count this member's practices this month one signup at a time (pricing_for reads the count below).
  perform public.lock_membership_bucket(me.id, pr.starts_at);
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

-- confirm_paid (011) with the window.
create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  select * into pr from public.practices where id = s.practice_id for update;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;

  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    update public.signups set paid_via = 'stripe', amount_cents = p_amount, stripe_payment_intent = p_intent,
        stripe_session_id = coalesce(p_session, stripe_session_id), owed_since = null
      where id = s.id;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', true, 'owed', true);
  end if;

  if s.status = 'confirmed' then
    reason := 'duplicate';                                   -- already paid for, covered or marked paid
  elsif pr.cancelled or public.booking_closes_at(pr.id) <= now() then   -- 028: was the end; late bookings pay after it
    reason := 'closed';
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- Hold expired, cancelled or waitlisted: the payment only counts if a spot is still free.
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if public.spots_taken(s.practice_id, s.role) >= cap then reason := 'full'; end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.plural_text(int, text), public.booking_closes_at(uuid) from public, anon, authenticated;

-- 041: account credit, as TeamUp had it (TEAMUP_AUDIT.md gap 3).
--
-- A player's credit is a dollar balance kept here, not in Stripe: admins add or remove it with a note, or refund part
-- of a payment as credit instead of to the card. When a player books, credit is spent before the card: a booking it
-- covers in full is confirmed at once (paid_via 'credit_account'), otherwise Checkout asks only for the rest. Credit
-- comes back when an unpaid hold is given up or expires, and when a booking is cancelled in time (the same share a card
-- would get back). Balances people had in TeamUp carry over for whoever is linked to that TeamUp customer.
-- Memberships are not paid with credit (James's default, Dec 14 2026: one-off charges only).
--
-- Rules that keep it honest: the balance never goes below $0; spending it takes a per-person lock (after the practice
-- and membership locks, in that order), so two holds cannot spend the same dollars; every change is a row in
-- account_credit, which players can read but nobody can write except through these functions.

-- ---------------------------------------------------------------------------
-- 1. The ledger.
-- ---------------------------------------------------------------------------
create table if not exists public.account_credit (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  cents int not null check (cents <> 0),
  reason text not null check (reason in ('added', 'removed', 'refund', 'used', 'returned')),
  note text check (char_length(note) <= 500),
  signup_id uuid references public.signups (id) on delete set null,
  pack_purchase_id uuid,
  payment_id uuid references public.payments (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists account_credit_user_idx on public.account_credit (user_id, created_at);
create index if not exists account_credit_signup_idx on public.account_credit (signup_id);
create index if not exists account_credit_payment_idx on public.account_credit (payment_id);
create index if not exists account_credit_created_by_idx on public.account_credit (created_by);
alter table public.account_credit enable row level security;
revoke all on public.account_credit from anon, authenticated;
grant select on public.account_credit to authenticated;
drop policy if exists account_credit_own on public.account_credit;
create policy account_credit_own on public.account_credit for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists account_credit_admin on public.account_credit;
create policy account_credit_admin on public.account_credit for select to authenticated using (public.is_admin());
comment on table public.account_credit is 'Account credit in cents: + added/refunded/returned, - removed/used. Written only by the functions in 029.';

alter table public.signups add column if not exists credit_cents int not null default 0 check (credit_cents >= 0);
comment on column public.signups.credit_cents is 'Account credit put toward this spot. amount_cents is what the card pays.';
alter table public.signups drop constraint if exists signups_paid_via_check;
alter table public.signups add constraint signups_paid_via_check
  check (paid_via in ('membership', 'stripe', 'manual', 'free', 'comp', 'credit', 'teamup', 'credit_account'));

-- ---------------------------------------------------------------------------
-- 2. The balance, the lock, and spending.
-- ---------------------------------------------------------------------------
-- TeamUp's balances (each TeamUp credit row keeps what is left of it) for the TeamUp customers linked to this person,
-- plus everything since. Never below $0, even if a later TeamUp import shows less than was already spent here.
create or replace function public.teamup_credit_cents(p_user uuid) returns int
language sql stable security definer set search_path = public, teamup as $$
  select coalesce(sum(ac.balance_cents), 0)::int from teamup.account_credits ac
  where ac.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)
    and ac.balance_cents > 0;
$$;
create or replace function public.account_balance(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, public.teamup_credit_cents(p_user)
                     + coalesce((select sum(cents) from public.account_credit where user_id = p_user), 0))::int;
$$;
create or replace function public.lock_account_credit(p_user uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account_credit:' || p_user::text, 0));
end;
$$;

-- Put credit toward a spot waiting for payment: a live hold, or a session someone owes for. Returns what happened.
create or replace function public.use_account_credit(p_signup uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.signups; take int; owed boolean;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  owed := s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
  if not (owed or (s.status = 'pending' and s.hold_expires_at > now())) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  if s.status = 'pending' and public.owed_problem(s.user_id) is not null then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'problem', public.owed_problem(s.user_id));
  end if;
  take := 0;
  if coalesce(s.amount_cents, 0) > 0 then
    perform public.lock_account_credit(s.user_id);
    take := least(public.account_balance(s.user_id), s.amount_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (s.user_id, -take, 'used', s.id, public.session_label(s.practice_id));
    end if;
  end if;
  if take = 0 and not (coalesce(s.amount_cents, 0) = 0 and s.credit_cents > 0) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  update public.signups set amount_cents = amount_cents - take, credit_cents = credit_cents + take
    where id = s.id returning * into s;
  if s.amount_cents = 0 then
    -- Nothing left to pay: the spot is paid with credit.
    update public.signups set status = 'confirmed', paid_via = 'credit_account', hold_expires_at = null, owed_since = null
      where id = s.id returning * into s;
  end if;
  return jsonb_build_object('paid', s.amount_cents = 0, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', take);
end;
$$;

-- After a card payment of p_card for this spot: keep exactly the credit the rest of its price needs. More than that
-- (an old Checkout opened before credit was used) goes back; less (a hold that expired, gave its credit back, and was
-- paid anyway) takes what it can from the balance.
create or replace function public.true_up_credit(p_signup uuid, p_card int) returns int
language plpgsql security definer set search_path = public as $$
declare s public.signups; need int; take int;
begin
  select * into s from public.signups where id = p_signup for update;
  need := greatest(coalesce(s.amount_cents, 0) + s.credit_cents - coalesce(p_card, 0), 0);
  if s.credit_cents > need then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (s.user_id, s.credit_cents - need, 'returned', s.id, 'Paid by card: ' || public.session_label(s.practice_id));
    update public.signups set credit_cents = need where id = s.id;
    return need;
  elsif s.credit_cents < need then
    perform public.lock_account_credit(s.user_id);
    take := least(public.account_balance(s.user_id), need - s.credit_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (s.user_id, -take, 'used', s.id, public.session_label(s.practice_id));
      update public.signups set credit_cents = credit_cents + take where id = s.id;
    end if;
    return s.credit_cents + take;
  end if;
  return s.credit_cents;
end;
$$;

-- Credit comes back when a spot it was put toward is cancelled: all of it for an unpaid hold (which goes back to its
-- full price, in case the card payment still arrives), and the refund share for a booking.
create or replace function public.signup_credit_back() returns trigger
language plpgsql security definer set search_path = public as $$
declare amt int;
begin
  if old.status = 'pending' then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (old.user_id, old.credit_cents, 'returned', old.id, public.session_label(old.practice_id));
    new.amount_cents := coalesce(new.amount_cents, 0) + new.credit_cents;
    new.credit_cents := 0;
  elsif old.status = 'confirmed' then
    amt := (old.credit_cents * coalesce(new.refund_pct, 0)) / 100;
    if amt > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (old.user_id, amt, 'refund', old.id, public.session_label(old.practice_id));
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists signups_credit_back on public.signups;
create trigger signups_credit_back before update of status on public.signups for each row
  when (old.credit_cents > 0 and new.status = 'cancelled' and old.status in ('pending', 'confirmed'))
  execute function public.signup_credit_back();

-- What credit would go toward this session's price for this player (shown on the price line).
create or replace function public.credit_toward(p_user uuid, p_practice uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when p.price ->> 'via' = 'stripe' then least(public.account_balance(p_user), (p.price ->> 'amount')::int) else 0 end
  from (select public.pricing_for(p_user, p_practice) as price) p;
$$;

-- A discount code changes a held price (009): keep the credit, give back any the new price doesn't need.
create or replace function public.reprice_my_holds(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb; p int; keep int;
begin
  for s in select * from public.signups where user_id = p_user and status = 'pending' and hold_expires_at > now()
             and (amount_cents > 0 or credit_cents > 0) for update
  loop
    price := public.pricing_for(p_user, s.practice_id);
    p := (price ->> 'amount')::int;
    if price ->> 'via' = 'stripe' and p <> s.amount_cents + s.credit_cents then
      keep := least(s.credit_cents, p);
      if s.credit_cents > keep then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (s.user_id, s.credit_cents - keep, 'returned', s.id, 'Price changed: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set amount_cents = p - keep, credit_cents = keep where id = s.id;
      perform public.use_account_credit(s.id);
    end if;
  end loop;
end;
$$;

-- Card refunds and refunds as credit come out of the same payment.
create or replace function public.refunded_so_far(p_intent text) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select -sum(amount_cents) from public.payments where kind = 'refund' and refund_for = p_intent), 0)
        + coalesce((select sum(ac.cents) from public.account_credit ac join public.payments p on p.id = ac.payment_id
                    where p.stripe_id = p_intent and ac.reason = 'refund'), 0))::int;
$$;

-- The payments list (003) shows refunds as credit beside card refunds; a payment is refunded when both cover it.
create or replace view public.payment_list with (security_invoker = true) as
select p.id, p.receipt_no, p.created_at, p.kind, p.description, p.amount_cents, p.stripe_id, p.receipt_url, p.user_id,
  trim(pf.first_name || ' ' || pf.last_name) as name, pf.email,
  s.practice_id, pc.starts_at as practice_starts_at, coalesce(nullif(pc.name, ''), pc.title) as practice_title,
  coalesce(r.refunded, 0)::int as refunded_cents,
  case when coalesce(r.refunded, 0) + coalesce(c.credited, 0) = 0 then 'paid'
       when coalesce(r.refunded, 0) + coalesce(c.credited, 0) >= p.amount_cents then 'refunded'
       else 'partly_refunded' end as status,
  coalesce(c.credited, 0)::int as credit_refunded_cents
from public.payments p
join public.profiles pf on pf.id = p.user_id
left join public.signups s on s.id = p.signup_id
left join public.practices pc on pc.id = s.practice_id
left join lateral (select -sum(x.amount_cents) as refunded from public.payments x
                   where x.kind = 'refund' and x.refund_for = p.stripe_id) r on true
left join lateral (select sum(ac.cents) as credited from public.account_credit ac
                   where ac.payment_id = p.id and ac.reason = 'refund') c on true
where p.kind <> 'refund';

-- ---------------------------------------------------------------------------
-- 3. Admins.
-- ---------------------------------------------------------------------------
create or replace function public.coach_change_account_credit(p_user uuid, p_cents int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No account for that player.'; end if;
  if coalesce(p_cents, 0) = 0 then raise exception 'Enter an amount.'; end if;
  if abs(p_cents) > 100000 then raise exception 'That is more than $1,000. Check the amount.'; end if;
  if n is null then raise exception 'Add a note saying why.'; end if;
  perform public.lock_account_credit(p_user);
  bal := public.account_balance(p_user);
  if bal + p_cents < 0 then
    raise exception 'That would take their credit below $0 (they have $%).', to_char(bal / 100.0, 'FM999990.00');
  end if;
  insert into public.account_credit (user_id, cents, reason, note, created_by)
    values (p_user, p_cents, case when p_cents > 0 then 'added' else 'removed' end, n, auth.uid());
  perform public.log_action(auth.uid(), 'account_credit', p_user, null,
    (case when p_cents > 0 then 'Added $' else 'Removed $' end) || to_char(abs(p_cents) / 100.0, 'FM999990.00')
      || ' of account credit for ' || public.person_name(p_user) || ': ' || n);
  return bal + p_cents;
end;
$$;

-- Refund part of a Stripe payment as account credit instead of to the card. Nothing is sent to Stripe.
create or replace function public.coach_refund_as_credit(p_payment uuid, p_cents int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare pay public.payments; lft int; bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if pay.kind = 'pack' then   -- 031: a pack is refunded pro-rata, with its sessions
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.user_id is null then raise exception 'This payment has no account to credit.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Enter an amount to refund.'; end if;
  lft := pay.amount_cents - public.refunded_so_far(pay.stripe_id);
  if p_cents > lft then raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00'); end if;
  perform public.lock_account_credit(pay.user_id);
  insert into public.account_credit (user_id, cents, reason, note, payment_id, signup_id, created_by)
    values (pay.user_id, p_cents, 'refund', coalesce(n, 'Refund as credit: ' || pay.description), pay.id, pay.signup_id, auth.uid());
  bal := public.account_balance(pay.user_id);
  perform public.log_action(auth.uid(), 'account_credit', pay.user_id, null,
    'Refunded $' || to_char(p_cents / 100.0, 'FM999990.00') || ' of "' || pay.description || '" as account credit for '
      || public.person_name(pay.user_id));
  return bal;
end;
$$;

create or replace function public.account_credit_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'balance', public.account_balance(p_user),
    'teamup_cents', public.teamup_credit_cents(p_user),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', ac.id, 'cents', ac.cents, 'reason', ac.reason, 'note', ac.note,
                                                             'created_at', ac.created_at, 'payment_id', ac.payment_id,
                                                             'signup_id', ac.signup_id)
                                          order by ac.created_at desc, ac.id desc)
                         from public.account_credit ac where ac.user_id = p_user), '[]'::jsonb));
$$;
create or replace function public.my_account_credit() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.account_credit_of(auth.uid());
end;
$$;
create or replace function public.coach_account_credit(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return public.account_credit_of(p_user);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Existing functions, from their latest definitions.
-- ---------------------------------------------------------------------------
-- claim_spot (028) uses credit before leaving a hold to pay.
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
  -- 028: open until 3 days after the start (settings.late_booking_hours), or until the end if that is later.
  if public.booking_closes_at(p_practice) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  -- 019: count this member's practices this month one signup at a time (pricing_for reads the count below).
  perform public.lock_membership_bucket(me.id, pr.starts_at);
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
      -- 029: account credit first; a hold it covers in full is confirmed at once.
      perform public.use_account_credit(s.id);
      select * into s from public.signups where id = s.id;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid) returning * into s;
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

-- confirm_paid (028) trues up credit against what the card paid.
create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  select * into pr from public.practices where id = s.practice_id for update;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;

  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    perform public.true_up_credit(s.id, p_amount);   -- 029
    update public.signups set paid_via = 'stripe', amount_cents = p_amount, stripe_payment_intent = p_intent,
        stripe_session_id = coalesce(p_session, stripe_session_id), owed_since = null
      where id = s.id;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', true, 'owed', true);
  end if;

  if s.status = 'confirmed' then
    reason := 'duplicate';                                   -- already paid for, covered or marked paid
  elsif pr.cancelled or public.booking_closes_at(pr.id) <= now() then   -- 028: was the end; late bookings pay after it
    reason := 'closed';
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- Hold expired, cancelled or waitlisted: the payment only counts if a spot is still free.
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if public.spots_taken(s.practice_id, s.role) >= cap then reason := 'full'; end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  perform public.true_up_credit(s.id, p_amount);   -- 029: keep exactly the credit the rest of the price needs
  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- cancel_signup_db (024): a booking paid with credit refunds like a card booking (the trigger below gives the credit back).
CREATE OR REPLACE FUNCTION public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  perform public.set_actor(p_actor);
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit', 'credit_account') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'credit', 'credit_account') and pr.refund_policy = 'none' then 0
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
$function$;

-- cancel_practice_db (024): the same for a cancelled practice.
CREATE OR REPLACE FUNCTION public.cancel_practice_db(p_practice uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pr public.practices; refunds jsonb;
begin
  perform public.set_actor(p_actor);
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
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
      refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership', 'credit', 'credit_account') then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$function$;

-- coach_refund_plan (024): what is left counts refunds as credit too.
CREATE OR REPLACE FUNCTION public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pay public.payments; refunded int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if pay.kind = 'pack' then   -- 031: a pack is refunded pro-rata, with its sessions
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  refunded := public.refunded_so_far(pay.stripe_id);   -- 029: card refunds and refunds as credit
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > pay.amount_cents - refunded then
    raise exception 'Only $% of this payment is left to refund.', to_char((pay.amount_cents - refunded) / 100.0, 'FM999990.00');
  end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', pay.amount_cents - refunded - p_amount);
end;
$function$;

-- my_price (005) says how much of the price comes from credit.
create or replace function public.my_price(p_practice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.pricing_for(auth.uid(), p_practice)
    || jsonb_build_object('opens_at', public.opens_for(auth.uid(), p_practice),
                          'problem', public.join_problem(auth.uid(), p_practice),
                          'warning', public.usaw_warning(auth.uid(), p_practice),
                          'invited', exists (select 1 from public.invites where practice_id = p_practice and user_id = auth.uid()))
    || jsonb_build_object('credit', public.credit_toward(auth.uid(), p_practice));
$$;

-- "Download my data" (015) includes the credit ledger.
alter function public.my_data() rename to my_data_before_credit;
create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return public.my_data_before_credit() || jsonb_build_object('account_credit', public.my_account_credit());
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Who can run what (017: closed unless granted).
-- ---------------------------------------------------------------------------
revoke execute on function public.teamup_credit_cents(uuid), public.account_balance(uuid), public.lock_account_credit(uuid),
  public.use_account_credit(uuid), public.true_up_credit(uuid, int), public.signup_credit_back(), public.credit_toward(uuid, uuid),
  public.account_credit_of(uuid), public.my_data_before_credit(), public.reprice_my_holds(uuid), public.refunded_so_far(text)
  from public, anon, authenticated;
grant execute on function public.use_account_credit(uuid) to service_role;
grant execute on function public.refunded_so_far(text) to service_role;
revoke execute on function public.coach_change_account_credit(uuid, int, text), public.coach_refund_as_credit(uuid, int, text),
  public.my_account_credit(), public.coach_account_credit(uuid), public.my_data(), public.claim_spot(uuid, text),
  public.my_price(uuid), public.confirm_paid(uuid, text, text, int, text), public.cancel_signup_db(uuid, uuid, boolean),
  public.cancel_practice_db(uuid, uuid), public.coach_refund_plan(uuid, uuid, int)
  from public, anon;
grant execute on function public.coach_change_account_credit(uuid, int, text), public.coach_refund_as_credit(uuid, int, text),
  public.my_account_credit(), public.coach_account_credit(uuid), public.my_data(), public.claim_spot(uuid, text),
  public.my_price(uuid) to authenticated;

-- 042: pausing a membership, for an injury or travel (TEAMUP_AUDIT.md: TeamUp's "hold"; needed at launch).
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

-- 043: the bootcamp 4-pack, sold here (TEAMUP_AUDIT.md: "$65, never expires, one purchase per customer, 4 uses").
--
-- A player buys it on their Account page. It grants a credits row (005) good for pack_sessions bootcamp sessions that
-- never expires. One per person per bootcamp (James, Dec 15: "not more than one per bootcamp (we will likely run 1-2 per
-- year)"): admins name the bootcamp the pack is sold for in Setup (pack_bootcamp), each purchase keeps that name, and a
-- person can have one paid pack per name. TeamUp packs were for earlier bootcamps and don't count. Account credit (029)
-- pays first; a pack it covers needs no
-- Stripe. Otherwise create-checkout opens Stripe Checkout and the webhook completes the purchase. Like a held spot, a
-- purchase waits hold_minutes for payment; expire_holds cancels it after that and the credit it used goes back.
--
-- Refunds are pro-rata (James, Dec 15: "for packs we should refund pro-rata"). An admin refunds a pack, not an amount:
-- the unused sessions (not used or booked) come off their account, and the same share of what they paid goes back, the
-- card part to the card (refund-payment) or as account credit, and any account credit part as account credit. A pack
-- is refunded once, and a refunded pack no longer counts against the one per bootcamp. Refunding a pack payment by
-- amount (the Payments screen's ordinary Refund) is refused in 029, since its sessions would stay.

alter table public.settings
  add column if not exists pack_price_cents int not null default 6500 check (pack_price_cents > 0),
  add column if not exists pack_sessions int not null default 4 check (pack_sessions between 1 and 50),
  add column if not exists pack_on_sale boolean not null default true,
  add column if not exists pack_bootcamp text not null default '' check (char_length(pack_bootcamp) <= 60);
comment on column public.settings.pack_bootcamp is 'The bootcamp the pack is sold for, such as "Spring 2027". One pack per person per name.';

create table if not exists public.pack_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  bootcamp text not null default '',                               -- settings.pack_bootcamp when it was bought
  sessions int not null default 4 check (sessions between 1 and 50),   -- settings.pack_sessions then
  price_cents int not null check (price_cents > 0),
  credit_cents int not null default 0 check (credit_cents >= 0),   -- account credit put toward it
  amount_cents int not null check (amount_cents >= 0),             -- what the card pays (or paid)
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled', 'refunded')),
  stripe_session_id text,
  payment_intent text,
  hold_expires_at timestamptz,
  credit_id uuid references public.credits (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  refunded_at timestamptz,
  refund_cents int,                 -- back to the card
  refund_credit_cents int,          -- back as account credit
  refunded_sessions int,
  stripe_refund_id text,
  refund_plan_cents int,            -- the card refund refund-payment last asked Stripe for, and when (pack_refund_plan)
  refund_planned_at timestamptz
);
create unique index if not exists pack_purchases_one_paid on public.pack_purchases (user_id, bootcamp) where status = 'paid';
create unique index if not exists pack_purchases_one_pending on public.pack_purchases (user_id) where status = 'pending';
create index if not exists pack_purchases_user_idx on public.pack_purchases (user_id);
create index if not exists pack_purchases_credit_idx on public.pack_purchases (credit_id);
create index if not exists pack_purchases_hold_idx on public.pack_purchases (hold_expires_at) where status = 'pending';
alter table public.pack_purchases enable row level security;
revoke all on public.pack_purchases from anon, authenticated;

create index if not exists account_credit_pack_idx on public.account_credit (pack_purchase_id);
alter table public.account_credit drop constraint if exists account_credit_pack_purchase_fkey;
alter table public.account_credit add constraint account_credit_pack_purchase_fkey
  foreign key (pack_purchase_id) references public.pack_purchases (id) on delete set null;
alter table public.credits drop constraint if exists credits_source_check;
alter table public.credits add constraint credits_source_check check (source in ('coach', 'teamup', 'pack'));
alter table public.payments drop constraint if exists payments_kind_check;
alter table public.payments add constraint payments_kind_check check (kind in ('drop_in', 'membership', 'refund', 'pack'));

-- What a pack is called on receipts, credits and the account page: "Bootcamp 4-pack: Spring 2027".
create or replace function public.pack_label(p_sessions int, p_bootcamp text) returns text
language sql immutable set search_path = public as $$
  select 'Bootcamp ' || p_sessions || '-pack' || coalesce(': ' || nullif(p_bootcamp, ''), '');
$$;

-- Already has the pack for this bootcamp (the one on sale now unless named). Null if not.
create or replace function public.pack_owned(p_user uuid, p_bootcamp text default null) returns text
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.pack_purchases
                           where user_id = p_user and status = 'paid' and bootcamp = b.name)
    then coalesce('You already have the pack for ' || nullif(b.name, '') || '.', 'You already have this bootcamp''s pack.')
         || ' It is one per person per bootcamp.' end
  from (select coalesce(p_bootcamp, (select pack_bootcamp from public.settings)) as name) b;
$$;

create or replace function public.pack_problem(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              else public.pack_owned(p_user) end;
$$;

-- Paid in full (card, credit or both): grant the sessions.
create or replace function public.pack_paid(p_purchase uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; cid uuid;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source)
    values (pp.user_id, '{bootcamp}', pp.sessions, null, public.pack_label(pp.sessions, pp.bootcamp), 'pack')
    returning id into cid;
  update public.pack_purchases set status = 'paid', paid_at = now(), hold_expires_at = null, credit_id = cid where id = pp.id;
end;
$$;

-- Keep exactly the credit the price still needs after a card payment of p_card (see true_up_credit in 029).
create or replace function public.pack_true_up(p_purchase uuid, p_card int) returns void
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; need int; take int;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  need := greatest(pp.price_cents - coalesce(p_card, 0), 0);
  if pp.credit_cents > need then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (pp.user_id, pp.credit_cents - need, 'returned', pp.id, public.pack_label(pp.sessions, pp.bootcamp) || ' paid by card');
    update public.pack_purchases set credit_cents = need where id = pp.id;
  elsif pp.credit_cents < need then
    take := least(public.account_balance(pp.user_id), need - pp.credit_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
        values (pp.user_id, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
      update public.pack_purchases set credit_cents = credit_cents + take where id = pp.id;
    end if;
  end if;
end;
$$;

-- create-checkout: start (or pick up) a purchase. Returns {problem} when they can't buy one, else the purchase, which
-- is already paid when account credit covered it.
create or replace function public.start_pack_purchase(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.lock_account_credit(p_user);   -- one purchase at a time per person, and their balance
  select * into st from public.settings;
  update public.pack_purchases set status = 'cancelled', hold_expires_at = null
    where user_id = p_user and status = 'pending' and hold_expires_at <= now();
  select * into pp from public.pack_purchases where user_id = p_user and status = 'pending';
  if found then return to_jsonb(pp) || jsonb_build_object('problem', null); end if;
  problem := public.pack_problem(p_user);
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, hold_expires_at)
    values (p_user, st.pack_bootcamp, st.pack_sessions, st.pack_price_cents, st.pack_price_cents,
            now() + make_interval(mins => st.hold_minutes))
    returning * into pp;
  take := least(public.account_balance(p_user), pp.price_cents);
  if take > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (p_user, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
    update public.pack_purchases set credit_cents = take, amount_cents = amount_cents - take where id = pp.id;
  end if;
  if take = pp.price_cents then perform public.pack_paid(pp.id); end if;
  select * into pp from public.pack_purchases where id = pp.id;
  return to_jsonb(pp) || jsonb_build_object('problem', null);
end;
$$;

-- create-checkout: the Checkout session opened for a purchase still waiting for payment.
create or replace function public.pack_checkout_opened(p_purchase uuid, p_session text) returns void
language sql security definer set search_path = public as $$
  update public.pack_purchases set stripe_session_id = p_session where id = p_purchase and status = 'pending';
$$;

-- The webhook: Stripe took p_amount for this purchase. {ok: true} once it's paid; {ok: false, reason} when it can't be
-- honoured (they already have this bootcamp's pack), and the webhook refunds the card.
create or replace function public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount int,
  p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'paid' then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already', true); end if;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  owned := public.pack_owned(pp.user_id, pp.bootcamp);
  if owned is not null then
    update public.pack_purchases set status = 'cancelled', hold_expires_at = null where id = pp.id and status = 'pending';
    return jsonb_build_object('ok', false, 'reason', owned);
  end if;
  if pp.status = 'cancelled' then
    -- The hold ran out (its credit went back) before the payment arrived. They paid: honour it.
    update public.pack_purchases set status = 'pending' where id = pp.id;
  end if;
  perform public.pack_true_up(pp.id, p_amount);
  update public.pack_purchases set amount_cents = coalesce(p_amount, 0), payment_intent = p_intent,
    stripe_session_id = coalesce(p_session, stripe_session_id) where id = pp.id;
  perform public.pack_paid(pp.id);
  if coalesce(p_amount, 0) > 0 then
    insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url)
      values (pp.user_id, 'pack', public.pack_label(pp.sessions, pp.bootcamp), p_amount, p_intent, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;

-- A purchase that is cancelled while waiting for payment gives back the credit it used.
create or replace function public.pack_credit_back() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
    values (old.user_id, old.credit_cents, 'returned', old.id, public.pack_label(old.sessions, old.bootcamp) || ' not paid');
  new.amount_cents := new.amount_cents + old.credit_cents;
  new.credit_cents := 0;
  return new;
end;
$$;
drop trigger if exists pack_purchases_credit_back on public.pack_purchases;
create trigger pack_purchases_credit_back before update of status on public.pack_purchases for each row
  when (old.credit_cents > 0 and old.status = 'pending' and new.status = 'cancelled')
  execute function public.pack_credit_back();

-- expire_holds (011) also lets go of pack purchases nobody paid for.
alter function public.expire_holds() rename to expire_holds_signups;
create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int; k int;
begin
  n := public.expire_holds_signups();
  update public.pack_purchases set status = 'cancelled', hold_expires_at = null
    where status = 'pending' and hold_expires_at <= now();
  get diagnostics k = row_count;
  return n + k;
end;
$$;

-- The player's Account page: the price, the bootcamp, and whether they can buy one.
create or replace function public.my_pack() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('price_cents', st.pack_price_cents, 'sessions', st.pack_sessions, 'on_sale', st.pack_on_sale,
                            'bootcamp', st.pack_bootcamp, 'problem', public.pack_problem(auth.uid()),
                            'paid_at', (select paid_at from public.pack_purchases
                                        where user_id = auth.uid() and status = 'paid' and bootcamp = st.pack_bootcamp))
  from public.settings st where auth.uid() is not null;
$$;

-- Money reports file pack payments (and their refunds) under Bootcamps (016).
create or replace function public.coach_money_lines(p_from date, p_to date)
returns table (paid_at timestamptz, month date, receipt_no bigint, name text, category text, kind text, description text,
               amount_cents int, fee_cents int, stripe_id text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.created_at, date_trunc('month', p.created_at at time zone 'America/Los_Angeles')::date, p.receipt_no,
    coalesce(nullif(trim(pf.first_name || ' ' || pf.last_name), ''), pf.email),
    case when coalesce(o.kind, p.kind) = 'membership' then 'Memberships'
         when coalesce(o.kind, p.kind) = 'pack' then 'Bootcamps'
         when pr.kind = 'event' then 'Events'
         when pr.kind = 'olympic_club' then 'Olympic Club'
         when pr.kind = 'bootcamp' then 'Bootcamps'
         when pr.kind = 'practice' then 'Practices'
         else 'Other' end,
    p.kind, p.description, p.amount_cents, p.fee_cents, p.stripe_id
  from public.payments p
  join public.profiles pf on pf.id = p.user_id
  -- A refund belongs with the payment it refunded (a practice payment's intent, or a membership invoice's intent).
  left join lateral (select x.kind, x.signup_id from public.payments x
                     where p.kind = 'refund' and x.kind <> 'refund' and (x.stripe_id = p.refund_for or x.payment_intent = p.refund_for)
                     limit 1) o on true
  left join public.signups s on s.id = coalesce(p.signup_id, o.signup_id)
  left join public.practices pr on pr.id = s.practice_id
  where (p.created_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  order by p.created_at, p.receipt_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pro-rata refunds
-- ---------------------------------------------------------------------------

-- What refunding this pack would give back now, or the problem. card_cents goes to the card (capped by what Stripe
-- still holds of the payment), credit_cents is the share of the account credit put toward it.
create or replace function public.pack_refund_quote(p_purchase uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pp public.pack_purchases; unused int := 0; card int := 0; problem text;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found then return jsonb_build_object('problem', 'No such pack.'); end if;
  if pp.credit_id is not null then unused := greatest(least(public.credits_left(pp.credit_id), pp.sessions), 0); end if;
  problem := case when pp.status = 'refunded' then 'This pack was already refunded.'
                  when pp.status <> 'paid' then 'This pack was never paid for.'
                  when unused = 0 then 'Every session of this pack is used or booked, so there is nothing to refund.' end;
  if pp.payment_intent is not null and pp.amount_cents > 0 then
    card := least(round(pp.amount_cents * unused::numeric / pp.sessions)::int,
                  greatest(pp.amount_cents - public.refunded_so_far(pp.payment_intent), 0));
  end if;
  return jsonb_build_object('purchase_id', pp.id, 'user_id', pp.user_id, 'name', public.person_name(pp.user_id),
    'label', public.pack_label(pp.sessions, pp.bootcamp), 'sessions', pp.sessions, 'unused', unused,
    'card_cents', card, 'credit_cents', round(pp.credit_cents * unused::numeric / pp.sessions)::int,
    'paid_cents', pp.amount_cents, 'paid_credit_cents', pp.credit_cents, 'payment_intent', pp.payment_intent,
    'payment_id', (select id from public.payments where kind = 'pack' and stripe_id = pp.payment_intent), 'problem', problem);
end;
$$;

-- Admins: the quote for a pack, found from its credits (the member's page) or its payment (the Payments screen).
create or replace function public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select pp.id into pid from public.pack_purchases pp
  where (p_credit is not null and pp.credit_id = p_credit)
     or (p_payment is not null and pp.payment_intent = (select stripe_id from public.payments where id = p_payment and kind = 'pack'))
  order by pp.created_at desc limit 1;
  if pid is null then raise exception 'That is not a bootcamp pack bought here.'; end if;
  return public.pack_refund_quote(pid);
end;
$$;

-- The rest of a refund, once any card refund went through: the unused sessions come off, p_credit goes back as account
-- credit (p_card_as_credit of it is the card part, which counts against the payment), and the pack is marked refunded.
-- The caller holds lock_account_credit and the pack row.
create or replace function public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card int, p_refund text,
  p_card_as_credit int, p_credit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases; c public.credits; unused int; left_after int; how text;
begin
  q := public.pack_refund_quote(p_purchase);
  select * into pp from public.pack_purchases where id = p_purchase;
  unused := (q ->> 'unused')::int;
  select * into c from public.credits where id = pp.credit_id for update;
  left_after := c.granted - unused;
  if left_after > 0 then
    update public.credits set granted = left_after, note = note || ' (' || unused || ' refunded)' where id = c.id;
  elsif not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  else   -- only bookings cancelled in time used it: keep the history, nothing left to use
    update public.credits set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1, note = note || ' (refunded)'
    where id = c.id;
  end if;
  if p_card_as_credit > 0 then
    insert into public.account_credit (user_id, cents, reason, note, payment_id, created_by)
      values (pp.user_id, p_card_as_credit, 'refund', 'Refund: ' || (q ->> 'label') || ', ' || unused || ' unused sessions',
              (q ->> 'payment_id')::uuid, p_actor);
  end if;
  if p_credit - coalesce(p_card_as_credit, 0) > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note, created_by)
      values (pp.user_id, p_credit - coalesce(p_card_as_credit, 0), 'returned', pp.id,
              'Refund: ' || (q ->> 'label') || ', ' || unused || ' unused sessions', p_actor);
  end if;
  update public.pack_purchases set status = 'refunded', refunded_at = now(), refund_cents = coalesce(p_card, 0),
    refund_credit_cents = coalesce(p_credit, 0), refunded_sessions = unused, stripe_refund_id = p_refund
  where id = pp.id;
  how := concat_ws(' and ', case when p_card > 0 then public.fmt_money(p_card) || ' to the card' end,
                   case when p_credit > 0 then public.fmt_money(p_credit) || ' as account credit' end);
  perform public.log_action(p_actor, 'pack_refund', pp.user_id, null,
    'Refunded ' || coalesce(nullif(how, ''), 'nothing') || ' for ' || unused || ' unused sessions of ' || (q ->> 'name') || '''s '
      || (q ->> 'label'),
    jsonb_build_object('purchase_id', pp.id, 'card_cents', p_card, 'credit_cents', p_credit, 'sessions', unused, 'refund', p_refund));
  return jsonb_build_object('already', false, 'card_cents', coalesce(p_card, 0), 'credit_cents', coalesce(p_credit, 0),
                            'sessions', unused);
end;
$$;

-- refund-payment, before refunding the card: what to refund. Raises the problem when there is nothing to refund.
-- Within an hour of the last plan, a retry gets the same card amount and Stripe idempotency key, so if Stripe refunded
-- but recording failed (and Stripe's own refund notice has since lowered what is left), Stripe returns that refund
-- instead of refusing a different amount under the same key.
create or replace function public.pack_refund_plan(p_purchase uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Admins only.'; end if;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if pp.refund_planned_at is null or pp.refund_planned_at < now() - interval '1 hour' then
    update public.pack_purchases set refund_plan_cents = (q ->> 'card_cents')::int, refund_planned_at = now()
    where id = pp.id returning * into pp;
  end if;
  return q || jsonb_build_object('card_cents', pp.refund_plan_cents,
    'idempotency_key', 'pack-refund-' || pp.id || '-' || floor(extract(epoch from pp.refund_planned_at))::bigint);
end;
$$;

-- refund-payment, after Stripe refunded p_card (or with no card part, p_refund null): record it and finish.
create or replace function public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);       -- the same order as buying: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'refunded' then
    return jsonb_build_object('already', true, 'card_cents', pp.refund_cents, 'credit_cents', pp.refund_credit_cents,
                              'sessions', pp.refunded_sessions);
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if p_refund is not null and coalesce(p_card, 0) > 0 then
    perform public.record_payment_refund((q ->> 'payment_id')::uuid, p_refund, p_card);
  end if;
  return public.pack_refund_finish(p_purchase, p_actor, coalesce(p_card, 0), p_refund, 0, (q ->> 'credit_cents')::int);
end;
$$;

-- Admins: refund a pack as account credit instead: the card part and the credit part both go to their balance.
create or replace function public.coach_refund_pack_as_credit(p_purchase uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);
  select * into pp from public.pack_purchases where id = p_purchase for update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  return public.pack_refund_finish(p_purchase, auth.uid(), 0, null, (q ->> 'card_cents')::int,
                                   (q ->> 'card_cents')::int + (q ->> 'credit_cents')::int);
end;
$$;

revoke execute on function public.pack_label(int, text), public.pack_owned(uuid, text), public.pack_problem(uuid), public.pack_paid(uuid),
  public.pack_true_up(uuid, int), public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_credit_back(), public.expire_holds(), public.expire_holds_signups() from public, anon, authenticated;
revoke execute on function public.pack_checkout_opened(uuid, text) from public, anon, authenticated;
grant execute on function public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_checkout_opened(uuid, text) to service_role;
revoke execute on function public.pack_refund_quote(uuid), public.pack_refund_finish(uuid, uuid, int, text, int, int),
  public.pack_refund_plan(uuid, uuid), public.record_pack_refund(uuid, uuid, text, int),
  public.coach_pack_refund_quote(uuid, uuid), public.coach_refund_pack_as_credit(uuid) from public, anon, authenticated;
grant execute on function public.pack_refund_plan(uuid, uuid), public.record_pack_refund(uuid, uuid, text, int) to service_role;
grant execute on function public.coach_pack_refund_quote(uuid, uuid), public.coach_refund_pack_as_credit(uuid) to authenticated;
revoke execute on function public.my_pack() from public, anon;
grant execute on function public.my_pack() to authenticated;

-- 044: more reports for admins (TEAMUP_AUDIT.md gap 11): memberships renewing or ending soon, birthdays coming up,
-- and who has account credit. The fourth, pauses, is coach_pauses (030). Birthdays never show the year.

create or replace function public.coach_renewals(p_days int default 30)
returns table (user_id uuid, name text, plan text, amount_cents int, renews_on date, ends boolean, source text)
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select m.user_id, public.person_name(m.user_id), pl.name,
    -- What the next renewal charges: the plan, less the code on the subscription now (009). A code that won't be live
    -- then has already set the subscription to end.
    case when m.cancel_at_period_end or m.stripe_subscription_id is null then null
         when c.id is not null then public.discounted(pl.amount_cents, c.percent_off)
         else pl.amount_cents end,
    (m.current_period_end at time zone 'America/Los_Angeles')::date,
    m.cancel_at_period_end or m.stripe_subscription_id is null,
    m.source
  from public.memberships m join public.plans pl on pl.id = m.plan_id
  left join public.discount_codes c on c.id = m.discount_code_id
  where m.status in ('active', 'trialing') and pl.billing <> 'coach' and m.current_period_end is not null
    and (m.current_period_end at time zone 'America/Los_Angeles')::date between today and today + greatest(p_days, 0)
  order by 5, 2;
end;
$$;

create or replace function public.coach_birthdays(p_days int default 14)
returns table (user_id uuid, name text, month_day text, days int)
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  with b as (
    -- This year's birthday (29 Feb falls on 28 Feb in other years), or next year's once it has passed.
    select p.id, (p.birthday + make_interval(years => extract(year from today)::int - extract(year from p.birthday)::int))::date as this_year,
           p.birthday
    from public.profiles p where p.birthday is not null
  ), n as (
    select b.id, case when b.this_year >= today then b.this_year
                      else (b.birthday + make_interval(years => extract(year from today)::int + 1 - extract(year from b.birthday)::int))::date end as next_on
    from b
  )
  select n.id, public.person_name(n.id), to_char(n.next_on, 'FMMon FMDD'), n.next_on - today
  from n where n.next_on - today between 0 and greatest(p_days, 0)
  order by 4, 2;
end;
$$;

create or replace function public.coach_credit_balances()
returns table (user_id uuid, name text, balance_cents int)
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select x.id, public.person_name(x.id), x.bal
  from (select p.id, public.account_balance(p.id) as bal from public.profiles p
        where exists (select 1 from public.account_credit ac where ac.user_id = p.id)
           or exists (select 1 from teamup.customers c join teamup.account_credits t on t.email = c.email
                      where c.linked_user = p.id and t.balance_cents > 0)) x
  where x.bal > 0
  order by 3 desc, 2;
end;
$$;

revoke execute on function public.coach_renewals(int), public.coach_birthdays(int), public.coach_credit_balances() from public, anon;
grant execute on function public.coach_renewals(int), public.coach_birthdays(int), public.coach_credit_balances() to authenticated;

-- 045: phone alerts (web push), for the moments that matter before email is set up (TEAMUP_AUDIT.md gap 10).
--
-- A player turns alerts on for a device from their Account page; the browser gives a push address and keys, kept in
-- push_subscriptions. Alerts queue in push_outbox, only for people with a device:
--   * whenever an email of an alert kind is queued (a spot opened for them or they're in, a coach added them and they
--     owe for it, a membership payment failed, a membership is ending), with the email's subject and first line;
--   * when a practice someone is signed up or waiting for is cancelled, or its time or pool changes.
-- The send-push Edge Function sends them (push_batch / push_done). pg_cron asks it to every minute, but only when
-- something is waiting. A device the push service says is gone is forgotten. Alerts older than 6 hours are dropped.

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create table if not exists public.push_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  url text not null default '/',
  created_at timestamptz not null default now(),
  taken_at timestamptz,                       -- handed to the sender; another run waits 2 minutes before retrying it
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index if not exists push_outbox_user_idx on public.push_outbox (user_id);
create index if not exists push_outbox_unsent on public.push_outbox (id) where sent_at is null and attempts < 5;
alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from anon, authenticated;

-- Players: turn alerts on (or refresh the keys) for this device, or off.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  -- Only the browsers' push services: send-push posts to this address, so it must not be just any web address.
  if p_endpoint is null or char_length(p_endpoint) > 1000 or p_endpoint !~ ('^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com'
       || '|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/') then
    raise exception 'That is not a push address.';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'The browser gave no keys for alerts.';
  end if;
  -- One device signed in to another account moves to this one.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = uid, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  -- At most 10 devices each: the oldest go.
  delete from public.push_subscriptions where user_id = uid and id not in
    (select id from public.push_subscriptions where user_id = uid order by updated_at desc, id desc limit 10);
end;
$$;

create or replace function public.remove_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

create or replace function public.queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language sql security definer set search_path = public as $$
  insert into public.push_outbox (user_id, kind, title, body, url)
  select p_user, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), coalesce(p_url, '/')
  where exists (select 1 from public.push_subscriptions where user_id = p_user);
$$;

-- An email of an alert kind also goes to their phone: the subject, and the email's first line after any greeting.
create or replace function public.email_to_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind in ('promoted', 'owed') then '/#practices' else '/#account' end);
  end if;
  return null;
end;
$$;
drop trigger if exists email_outbox_push on public.email_outbox;
create trigger email_outbox_push after insert on public.email_outbox for each row
  when (new.kind in ('promoted', 'owed', 'payment_failed', 'membership_ending', 'membership_code_ending', 'membership_code_ended'))
  execute function public.email_to_push();

-- A practice that is cancelled, or moves (time or pool), tells the people signed up or waiting for it.
create or replace function public.practice_to_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid; kind text; title text; body text;
begin
  if new.ends_at <= now() then return null; end if;
  if new.cancelled and not old.cancelled then
    kind := 'practice_cancelled'; title := 'Cancelled: ' || public.session_label(new.id);
    body := 'This session is cancelled. If you paid for it, that comes back in full.';
  elsif not new.cancelled and (old.starts_at, old.ends_at, old.title, old.address)
                               is distinct from (new.starts_at, new.ends_at, new.title, new.address) then
    kind := 'practice_changed'; title := 'Changed: ' || public.session_label(new.id);
    body := 'It is now ' || to_char(new.starts_at at time zone 'America/Los_Angeles', 'FMDy FMMon FMDD "at" FMHH12:MI AM')
            || ' at ' || new.title || '.';
  else
    return null;
  end if;
  for u in select distinct s.user_id from public.signups s
           where s.practice_id = new.id and s.status in ('pending', 'confirmed', 'waitlist') loop
    perform public.queue_push(u, kind, title, body, '/#practices');
  end loop;
  return null;
end;
$$;
drop trigger if exists practices_push on public.practices;
create trigger practices_push after update of cancelled, starts_at, ends_at, title, address on public.practices
  for each row execute function public.practice_to_push();

-- send-push: the next alerts to send, each with the devices to send it to.
create or replace function public.push_batch(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  update public.push_outbox o set attempts = greatest(o.attempts, 5),
      last_error = case when o.created_at < now() - interval '6 hours' then 'Too old to send.' else 'No device to send to.' end
    where o.sent_at is null and o.attempts < 5
      and (o.created_at < now() - interval '6 hours'
           or not exists (select 1 from public.push_subscriptions s where s.user_id = o.user_id));
  with picked as (
    select id from public.push_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by id limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), taken as (
    update public.push_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'url', t.url,
           'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
                             from public.push_subscriptions s where s.user_id = t.user_id)) order by t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

-- send-push: how it went. Sent to at least one device (p_ok), or not (tried again later, up to 5 times).
create or replace function public.push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_subscriptions where endpoint = any (coalesce(p_gone_endpoints, '{}'));
  update public.push_outbox set sent_at = case when p_ok then now() end, last_error = left(p_error, 500), taken_at = null
    where id = p_id;
end;
$$;

-- pg_cron, every minute: wake send-push only when something is waiting. Uses the address and token the nightly money
-- check uses (Vault: project_url, money_check_token; see README). Without them it does nothing.
create or replace function public.request_push_send() returns bigint
language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from public.push_outbox where sent_at is null and attempts < 5
                 and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-push',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 30000) into req;
  return req;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('push-alerts', '* * * * *', 'select public.request_push_send()');
  end if;
end $$;

revoke execute on function public.queue_push(uuid, text, text, text, text), public.email_to_push(), public.practice_to_push(),
  public.push_batch(int), public.push_done(bigint, boolean, text, text[]), public.request_push_send()
  from public, anon, authenticated;
grant execute on function public.push_batch(int), public.push_done(bigint, boolean, text, text[]) to service_role;
revoke execute on function public.save_push_subscription(text, text, text), public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text), public.remove_push_subscription(text) to authenticated;

-- Closing an account (015): its devices and any alerts waiting for it go.
create or replace function public.forget_closed_033() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_subscriptions where user_id = new.id;
  delete from public.push_outbox where user_id = new.id;
  return null;
end;
$$;
drop trigger if exists profiles_closed_033 on public.profiles;
create trigger profiles_closed_033 after update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_033();
revoke execute on function public.forget_closed_033() from public, anon, authenticated;
