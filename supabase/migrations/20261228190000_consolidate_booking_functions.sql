-- Keep the public booking API and its grants while folding historical wrappers into their callers.
-- The practice row lock also protects late payments and waitlist promotions.

create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer
set search_path to public
as $$
declare s public.signups; price jsonb; owed text;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then
    raise exception 'This spot is no longer held for you.';
  end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  perform public.lock_membership_bucket(s.user_id, (select starts_at from public.practices where id = s.practice_id));
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

create or replace function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer
set search_path to public
as $$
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

create or replace function public.expire_holds() returns integer
language plpgsql security definer
set search_path to public
as $$
declare n int; k int; expired record;
begin
  if public.bookings_paused_message() is not null then return 0; end if;
  n := public.expire_holds_signups();
  for expired in
    select id, user_id from public.pack_purchases
    where status = 'pending' and hold_expires_at <= now()
    order by user_id, id
  loop
    perform public.lock_account_credit(expired.user_id);
    update public.pack_purchases p
      set status = 'cancelled', hold_expires_at = null
      where p.id = expired.id and p.status = 'pending' and p.hold_expires_at <= now()
        and p.stripe_session_id is null
        and not exists (
          select 1 from public.booking_checkout_reservations r
          where r.kind = 'pack' and r.booking_id = p.id
        );
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end;
$$;

create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer
set search_path to public
as $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text; bucket bigint;
begin
  if public.bookings_paused_message() is not null then return; end if;
  select * into pr from public.practices where id = p_practice for update;   -- one change to this list at a time
  if not found or pr.cancelled or pr.starts_at <= now() then return; end if;
  for bucket in
    select distinct hashtextextended(
      user_id::text || ':' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
    ) from public.signups where practice_id = p_practice and status = 'waitlist'
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  until_ := least(public.shift_counting(now(), st.promo_hold_minutes), pr.starts_at);
  label := public.session_label(p_practice);
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      -- 022: someone who owes for a session is passed over; they keep their place and are next once it is paid.
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist' and not public.owes(user_id)
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      -- 019: an automatic promotion can use a membership practice, so it takes its turn like a signup does.
      perform public.lock_membership_bucket(w.user_id, pr.starts_at);
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'blocked' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked' where id = w.id;
      elsif auto and price ->> 'via' <> 'stripe' then
        update public.signups
          set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
              hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'You''re in: ' || label,
          'A spot opened and you are now signed up for ' || label || '.' || chr(10) || chr(10)
          || 'Can''t make it? Cancel here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      else
        update public.signups
          set status = 'pending', promoted_at = now(), hold_expires_at = until_,
              amount_cents = case when price ->> 'via' = 'stripe' then (price ->> 'amount')::int else 0 end
          where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'A spot opened: ' || label,
          'A spot opened for ' || label || '. It is yours if you claim it'
          || case when price ->> 'via' = 'stripe' then ' and pay' else '' end
          || ' by ' || to_char(until_ at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay') || '.'
          || chr(10) || chr(10) || 'Claim it here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.reserve_booking_checkout(
  p_kind text,
  p_booking uuid,
  p_params jsonb,
  p_expired text DEFAULT NULL::text,
  p_uncreated uuid DEFAULT NULL::uuid
) returns jsonb
language plpgsql security definer
set search_path to ''
as $$
declare
  r public.booking_checkout_reservations;
  owner_id uuid;
  s public.signups;
  pp public.pack_purchases;
  tp public.tournament_payments;
  checkout_amount int;
begin
  perform public.refuse_if_bookings_paused();
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id = p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id = p_booking;
  elsif p_kind = 'tournament' then
    select user_id into owner_id from public.tournament_payments where id = p_booking;
  else
    return jsonb_build_object('problem', 'This booking is no longer available.');
  end if;
  if p_kind = 'pack' and owner_id is not null then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where id = owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem', 'This booking is no longer available.'); end if;

  select * into r from public.booking_checkout_reservations
    where kind = p_kind and booking_id = p_booking for update;

  if p_kind = 'practice' then
    select * into s from public.signups where id = p_booking for update;
    if not found or s.user_id is distinct from owner_id or s.stripe_payment_intent is not null
       or not ((s.status = 'pending' and s.paid_via is null and s.hold_expires_at > now())
         or (s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null)) then
      return jsonb_build_object('problem', 'This spot is no longer waiting for payment.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is null or checkout_amount <= 0 or checkout_amount is distinct from s.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  elsif p_kind = 'tournament' then
    select * into tp from public.tournament_payments where id = p_booking for update;
    if not found or tp.user_id is distinct from owner_id or tp.status <> 'open' then
      return jsonb_build_object('problem', 'You need a spot on the roster to pay.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is distinct from tp.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  else
    select * into pp from public.pack_purchases where id = p_booking for update;
    if not found or pp.user_id is distinct from owner_id or pp.status <> 'pending'
       or pp.hold_expires_at is null or pp.hold_expires_at <= now() then
      return jsonb_build_object('problem', 'This pack is no longer waiting for payment.');
    end if;
  end if;

  insert into public.booking_checkout_reservations as existing(kind, booking_id, user_id, params, stripe_customer_id)
    values (p_kind, p_booking, owner_id, p_params, p_params->>'customer')
    on conflict (kind, booking_id) do update
      set id = gen_random_uuid(), params = excluded.params, session_id = null,
        stripe_customer_id = excluded.stripe_customer_id, created_at = clock_timestamp()
    where existing.session_id = p_expired or (existing.session_id is null and existing.id = p_uncreated);
  select * into r from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  return to_jsonb(r);
end;
$$;

create or replace function public.reserve_recurring_checkout(
  p_user uuid,
  p_plan uuid,
  p_terms jsonb,
  p_params jsonb,
  p_replace uuid DEFAULT NULL::uuid
) returns jsonb
language plpgsql security definer
set search_path to ''
as $$
declare checkout public.recurring_checkouts; terms jsonb;
begin
  perform public.refuse_if_bookings_paused();
  perform public.lock_recurring_checkout(p_user);
  select * into checkout from public.recurring_checkouts where user_id = p_user;
  if found and checkout.id is distinct from p_replace then
    return to_jsonb(checkout) || jsonb_build_object('current',
      checkout.plan_id = p_plan and checkout.terms is not distinct from p_terms);
  end if;
  terms := public.membership_purchase_terms(p_user, p_plan);
  if terms ->> 'problem' is not null then return terms; end if;
  if not exists (select 1 from public.plans where id = p_plan and billing in ('subscription', 'once')) then
    return jsonb_build_object('problem', 'That membership plan is not available.');
  end if;
  if terms is distinct from p_terms then
    return jsonb_build_object('problem', 'Your membership price or start date changed. Try checkout again.');
  end if;
  delete from public.recurring_checkouts where user_id = p_user;
  insert into public.recurring_checkouts (user_id, plan_id, terms, params)
    values (p_user, p_plan, p_terms, p_params) returning * into checkout;
  return to_jsonb(checkout) || '{"current": true}';
end;
$$;

create or replace function public.start_pack_purchase(p_user uuid) returns jsonb
language plpgsql security definer
set search_path to public
as $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.refuse_if_bookings_paused();
  perform public.lock_account_credit(p_user);
  select * into st from public.settings;

  -- Expired pending rows still occupy the user's one-pending-purchase slot, whatever the bootcamp.
  -- A cancelled row blocks only its own bootcamp, unless its rejected payments and known Checkout links are settled.
  select * into pp
    from public.pack_purchases p
    where p.user_id = p_user
      and p.checkout_reconciled_at is null
      and (
        (p.status = 'pending' and p.hold_expires_at <= now())
        or (
          p.status = 'cancelled' and p.bootcamp = st.pack_bootcamp
          and not public.rejected_pack_checkouts_settled(p.id)
        )
      )
      and (p.stripe_session_id is not null or exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      ) or exists (
        select 1 from public.rejected_pack_checkouts rejected
        where rejected.purchase_id = p.id
      ))
    order by case when p.status = 'pending' then 0 else 1 end, p.created_at desc
    limit 1;
  if found then
    return to_jsonb(pp) || jsonb_build_object('problem', null, 'reconcile_checkout', true);
  end if;

  update public.pack_purchases p
    set status = 'cancelled', hold_expires_at = null
    where p.user_id = p_user and p.status = 'pending' and p.hold_expires_at <= now()
      and p.stripe_session_id is null
      and not exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      );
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

create or replace function public.switch_role(p_signup uuid) returns public.signups
language plpgsql security definer
set search_path to public
as $$
declare s public.signups; pr public.practices; target text; cap int;
begin
  perform public.refuse_if_bookings_paused();
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status not in ('pending', 'confirmed', 'waitlist') or pr.ends_at <= now() then
    raise exception 'This signup cannot be changed.';
  end if;
  target := case s.role when 'field' then 'goalie' else 'field' end;
  if s.status = 'waitlist' then
    -- 019: keep created_at, so changing lists does not reset the player's place in the queue.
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

create or replace function public.membership_purchase_terms(p_user uuid, p_plan uuid) returns jsonb
language plpgsql stable security definer
set search_path to public
as $$
declare
  pl public.plans;
  m public.memberships;
  cur public.plans;
  covering boolean;
  problem text;
  starts_at timestamptz;
  t jsonb;
  c public.discount_codes;
begin
  select * into pl from public.plans where id = p_plan;
  if public.is_under_18(p_user) then
    problem := public.under_18_message();
  elsif pl.id is null or not pl.active or pl.billing = 'coach' then
    problem := 'That plan is not available.';
  else
    select * into m from public.memberships where user_id = p_user;
    if found then
      select * into cur from public.plans where id = m.plan_id;
      if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
        problem := 'Your membership payment has not gone through. '
                   'Update it with Manage billing on your Account page.';
      elsif m.stripe_subscription_id is not null and m.status in ('active', 'trialing')
            and not m.cancel_at_period_end then
        problem := 'Your membership renews by itself. To switch plans, cancel it with '
                   'Manage billing; a new one bought after that starts when the current one ends.';
      else
        covering := public.member_covers(p_user, now());
        if covering and cur.billing = 'coach' then
          problem := 'You are on the Complimentary plan, so you do not need to buy one.';
        elsif covering and m.current_period_end is null then
          problem := 'You already have a membership.';
        elsif covering then
          starts_at := m.current_period_end;
        end if;
      end if;
    end if;
  end if;
  if pl.id is null then return jsonb_build_object('problem', problem); end if;
  if problem is not null then return jsonb_build_object('problem', problem, 'amount_cents', pl.amount_cents); end if;

  t := jsonb_build_object('problem', null, 'starts_at', starts_at, 'amount_cents', pl.amount_cents);
  c := public.usable_code(p_user, p_plan);
  if c.id is null then return t; end if;
  -- Bought now to start later: the code must still be live when it starts (its first charge).
  if not public.code_live_at(c, greatest(now(), coalesce(starts_at, now()))) then
    return t || jsonb_build_object('code_note',
      'Your code ' || c.code || ' ends before this membership starts, so it is not used.');
  end if;
  return t || jsonb_build_object(
    'amount_cents', public.discounted(pl.amount_cents, c.percent_off), 'full_cents', pl.amount_cents,
    'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
end;
$$;

create or replace function public.pricing_for(p_user uuid, p_practice uuid) returns jsonb
language plpgsql stable security definer
set search_path to public
as $$
declare
  pr public.practices;
  t public.tiers;
  pl public.plans;
  used int;
  credit uuid;
  price jsonb;
  c public.discount_codes;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then
    return jsonb_build_object('via', 'blocked', 'amount', 0, 'tier', t.name);
  end if;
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
    return jsonb_build_object('via', 'credit', 'amount', 0, 'credit_id', credit,
                              'credits_left', public.credits_left(credit), 'tier', t.name);
  end if;

  price := jsonb_build_object('via', 'stripe', 'amount', pr.fee_cents, 'tier', t.name);
  if used is not null then
    price := price || jsonb_build_object('used', used, 'allowance', pl.practices_per_month);
  end if;
  if pr.kind = 'practice' then
    c := public.usable_code(p_user, null);
    if c.id is not null then
      price := price || jsonb_build_object('amount', public.discounted(pr.fee_cents, c.percent_off),
        'full_amount', pr.fee_cents, 'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
    end if;
  end if;
  return price;
end;
$$;

create or replace function public.my_data() returns jsonb
language plpgsql stable security definer
set search_path to public, usawp
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'about', 'Everything the SF Tsunami practice signup app holds about you, as of '
             || to_char(now() at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY "at" FMHH12:MI AM')
             || ' Pacific time. '
             || 'Amounts are in cents: 1500 is $15.00. It leaves out coaches'' notes on your profile '
             || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
             || 'To ask about those, email secretary@tsunamipolo.org.',
    'profile', (select to_jsonb(p) - 'id' - 'tier_id' - 'discount_code_id' - 'stripe_customer_id'
                       || jsonb_build_object('tier', (select t.name from public.tiers t where t.id = p.tier_id),
                                             'discount_code', (select d.code from public.discount_codes d
                                                               where d.id = p.discount_code_id),
                                             'has_stripe_billing_account', p.stripe_customer_id is not null)
                from public.profiles p where p.id = me),
    'signups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'session', coalesce(nullif(pr.name, ''), pr.title), 'kind', pr.kind, 'starts_at', pr.starts_at,
               'place', pr.address, 'session_cancelled', pr.cancelled, 'role', s.role, 'status', s.status,
               'paid_with', s.paid_via, 'amount_cents', s.amount_cents, 'signed_up_at', s.created_at,
               'cancelled_at', s.cancelled_at, 'late_cancel', s.late_cancel, 'refund_percent', s.refund_pct,
               'refunded_at', s.refunded_at, 'no_show', s.no_show, 'from_teamup', s.from_teamup)
             order by pr.starts_at desc)
      from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = me), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object('plan', pl.name, 'status', m.status, 'source', m.source,
                                          'runs_until', m.current_period_end,
                                          'renews', m.stripe_subscription_id is not null and not m.cancel_at_period_end,
                                          'note', m.note))
      from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = me), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('date', py.created_at, 'description', py.description, 'kind', py.kind,
                                          'amount_cents', py.amount_cents, 'receipt_number', py.receipt_no,
                                          'receipt_url', py.receipt_url, 'refund_of', py.refund_for)
             order by py.created_at desc)
      from public.payments py where py.user_id = me), '[]'::jsonb),
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('for', c.kinds, 'granted', c.granted, 'left', public.credits_left(c.id),
                                          'last_day', c.expires_on, 'note', c.note, 'source', c.source,
                                          'given_at', c.created_at)
             order by c.created_at desc)
      from public.credits c where c.user_id = me), '[]'::jsonb),
    'agreements_accepted', coalesce((
      select jsonb_agg(jsonb_build_object('agreement', a.title, 'version', a.version, 'accepted_at', aa.accepted_at)
             order by aa.accepted_at)
      from public.agreement_acceptances aa join public.agreements a on a.id = aa.agreement_id
      where aa.user_id = me), '[]'::jsonb),
    'discount_codes_used', coalesce((
      select jsonb_agg(jsonb_build_object('code', d.code, 'amount_off_cents', u.amount_off_cents,
                                          'used_at', u.created_at)
             order by u.created_at)
      from public.discount_uses u join public.discount_codes d on d.id = u.code_id where u.user_id = me), '[]'::jsonb),
    'emails', coalesce((
      select jsonb_agg(jsonb_build_object('subject', e.subject, 'body', e.body, 'to', e.to_email,
                                          'queued_at', e.created_at, 'sent_at', e.sent_at)
             order by e.created_at desc)
      from public.email_outbox e where e.user_id = me), '[]'::jsonb),
    'teamup_history', public.my_teamup_history(),
    'account_credit', public.my_account_credit(),
    'tournaments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on, 'answer', tp.answer,
        'position', tp.role, 'place', tp.status, 'cap', to_jsonb(tp) -> 'cap', 'said_in_at', tp.said_in_at,
        'team', case when t.teams_published_at is not null then tp.team end) order by t.starts_on, t.id)
      from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
      where tp.user_id = me), '[]'::jsonb),
    'usa_water_polo', jsonb_build_object(
      'status', (select p.usaw_status from public.profiles p where p.id = me),
      'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = me),
      'answers', coalesce((
        select jsonb_agg(jsonb_build_object('member_number', a.member_number, 'answer', a.answer,
                                            'answered_at', a.answered_at) order by a.answered_at, a.member_number)
        from usawp.answers a where a.profile_id = me), '[]'::jsonb),
      'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                    from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = me and b.kind = 'usa_water_polo' and x.on_trial is not null
                    order by b.version desc limit 1)),
    'skills', jsonb_build_object(
      'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
        from public.player_skill_status st where st.user_id = me), '{}'::jsonb),
      'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )) from public.player_skill_notes n where n.player_id = me), '{}'::jsonb))
  );
end;
$$;

create or replace function public.my_membership() returns jsonb
language plpgsql stable security definer
set search_path to public
as $$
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
    -- A renewal failed: when it stops covering practices unless a payment goes through.
    'covered_until', case when m.status = 'past_due' and m.past_due_since is not null
      then m.past_due_since + interval '1 day' end,
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'kinds', c.kinds, 'left', public.credits_left(c.id),
                                          'granted', c.granted, 'expires_on', c.expires_on, 'note', c.note)
                       order by c.created_at)
      from public.credits c
      where c.user_id = uid and public.credits_left(c.id) > 0
        and (c.expires_on is null or c.expires_on >= (now() at time zone 'America/Los_Angeles')::date)
    ), '[]'::jsonb),
    'pause', (select jsonb_build_object('starts_on', z.starts_on, 'ends_on', z.ends_on,
                                        'now', z.starts_on <= (now() at time zone 'America/Los_Angeles')::date)
              from public.membership_pauses z
              where z.user_id = uid and z.removed_at is null
                and z.ends_on >= (now() at time zone 'America/Los_Angeles')::date
              order by z.starts_on limit 1),
    'bank_failed', (select jsonb_build_object('plan', coalesce(plan.name, 'membership'), 'at', a.bank_failed_at)
                    from public.membership_checkout_attempts a
                    left join public.plans plan on plan.id = a.plan_id
                    where a.user_id = uid and a.status = 'failed' and a.bank_failed_at > now() - interval '14 days'
                      and not exists (select 1 from public.membership_checkout_attempts b
                                      where b.user_id = a.user_id and b.session_id <> a.session_id
                                        and b.updated_at >= a.bank_failed_at)
                    order by a.bank_failed_at desc limit 1)
  );
end;
$$;

create or replace function public.confirm_paid(
  p_signup uuid,
  p_intent text,
  p_session text,
  p_amount integer,
  p_receipt text
) returns jsonb
language plpgsql security definer
set search_path to public
as $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text; has_waitlist boolean;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  select * into pr from public.practices
    where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD')
    || ' at ' || pr.title;

  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    perform public.true_up_credit(s.id, p_amount);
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
  elsif s.status = 'cancelled' and s.cancel_reason is distinct from 'expired' then
    -- An old Checkout cannot undo a withdrawal or cancellation.
    reason := 'cancelled';
  elsif exists (select 1 from public.signups o
                where o.practice_id = s.practice_id and o.user_id = s.user_id and o.id <> s.id
                  and o.status in ('pending', 'confirmed', 'waitlist')) then
    reason := 'rebooked';                                    -- the hold lapsed and they have booked again since
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- This hold no longer reserves a place. Release it and give the role's waitlist first refusal.
    select exists (select 1 from public.signups
      where practice_id = pr.id and role = s.role and status = 'waitlist') into has_waitlist;
    if s.status = 'pending' then
      -- Keep attached credit available for the same payment if it can reclaim the spot.
      if not has_waitlist and s.credit_cents > 0 then perform public.lock_account_credit(s.user_id); end if;
      update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null,
        cancel_reason = 'expired' where id = s.id;
    end if;
    if has_waitlist then
      perform public.promote_waitlist(pr.id);
      reason := 'full';  -- The late payment has no claim to a place while someone is waiting.
    else
      cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
      if public.spots_taken(pr.id, s.role) >= cap then reason := 'full'; end if;
    end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  perform public.true_up_credit(s.id, p_amount);
  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false,
    cancel_reason = case when cancel_reason = 'expired' then null else cancel_reason end
    where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.prevent_signup_practice_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'signups.practice_id cannot be changed.';
end;
$$;
revoke all on function public.prevent_signup_practice_change() from public, anon, authenticated, service_role;

create trigger signups_practice_immutable
  before update of practice_id on public.signups
  for each row when (old.practice_id is distinct from new.practice_id)
  execute function public.prevent_signup_practice_change();

drop function if exists public.claim_held_spot_before_pause(uuid);
drop function if exists public.claim_spot_before_pause(uuid, text);
drop function if exists public.expire_holds_before_pause();
drop function if exists public.membership_terms_before_codes(uuid, uuid);
drop function if exists public.my_data_before_credit();
drop function if exists public.my_membership_before_bank_failure();
drop function if exists public.my_membership_before_pause();
drop function if exists public.pricing_before_codes(uuid, uuid);
drop function if exists public.promote_waitlist_before_pause(uuid);
drop function if exists public.reserve_booking_checkout_before_pause(text, uuid, jsonb, text, uuid);
drop function if exists public.reserve_recurring_checkout_before_pause(uuid, uuid, jsonb, jsonb, uuid);
drop function if exists public.start_pack_purchase_before_pause(uuid);
drop function if exists public.switch_role_before_pause(uuid);
