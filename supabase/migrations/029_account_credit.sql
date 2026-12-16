-- 029: account credit, as TeamUp had it (TEAMUP_AUDIT.md gap 3).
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
