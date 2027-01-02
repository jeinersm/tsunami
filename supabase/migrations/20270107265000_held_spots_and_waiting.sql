-- Fixes to held spots, account credit and waiting, found by random histories of signing up and paying:
--   1. Claiming a held spot that became free (a free practice came back, say) gives back the account credit on it.
--   2. A spot offered as covered can be paid for once what covered it is used somewhere else.
--   3. Settling what someone owes locks every practice it can reach, even when the spot became an owed one meanwhile.
--   4. Jobs that fill several waitlists take everyone's turn in one order, so two of them can't wait for each other.
--   5. Account credit never leaves less than 50 cents to pay, which Stripe won't charge.
set search_path = public;

-- How much of someone's account credit goes toward what is due. All of it, or as much as it covers, except that Stripe
-- won't charge less than 50 cents: credit that would leave less than that to pay leaves 50 cents.
create function public.credit_to_use(p_balance integer, p_due integer) returns integer
language sql immutable set search_path = '' as $$
  select case when p_due - p_balance between 1 and 49 then greatest(p_due - 50, 0) else least(p_balance, p_due) end;
$$;
revoke all on function public.credit_to_use(integer, integer) from public, anon, authenticated;
grant execute on function public.credit_to_use(integer, integer) to service_role;

create or replace function public.claim_held_spot(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; st public.settings; v_practice uuid; price jsonb; owed text;
begin
  perform public.refuse_if_bookings_paused();
  perform public.refuse_if_teamup_signups(auth.uid());
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select practice_id into v_practice from public.signups where id = p_signup and user_id = auth.uid();
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = v_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
  select * into st from public.settings;
  if public.booking_closes_at(pr.id) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  perform public.lock_membership_bucket(auth.uid(), pr.starts_at);
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then
    raise exception 'This spot is no longer held for you.';
  end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then
    raise exception 'Your account cannot sign up right now. Contact the board.';
  end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  -- Account credit already put toward this hold isn't needed now: give it back, as membership_activated does.
  if s.credit_cents > 0 then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (s.user_id, s.credit_cents, 'returned', s.id, 'Now covered: ' || public.session_label(s.practice_id));
  end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, credit_cents = 0,
    hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

create or replace function public.use_account_credit(p_signup uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; take int; owed boolean; price jsonb;
begin
  -- The practice first, then the signup: the same order as signing up and paying, so they never wait on each other.
  perform public.lock_to_settle(p_signup);
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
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
  if exists (select 1 from public.booking_checkout_reservations
             where kind = 'practice' and booking_id = s.id) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'checkout_in_flight', true);
  end if;
  -- Offered as covered, but the free practice or membership practice has since gone to another booking: it costs the
  -- usual price now. Without this the spot could be neither claimed nor paid for.
  if s.status = 'pending' and coalesce(s.amount_cents, 0) = 0 and s.credit_cents = 0 then
    price := public.pricing_for(s.user_id, s.practice_id);
    if price ->> 'via' = 'stripe' then
      update public.signups set amount_cents = (price ->> 'amount')::int, discount_code_id = (price ->> 'code_id')::uuid
        where id = s.id returning * into s;
    end if;
  end if;
  take := 0;
  if coalesce(s.amount_cents, 0) > 0 then
    perform public.lock_account_credit(s.user_id);
    take := public.credit_to_use(public.account_balance(s.user_id), s.amount_cents);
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
    update public.signups set status = 'confirmed', paid_via = 'credit_account', hold_expires_at = null,
        owed_since = null
      where id = s.id returning * into s;
  end if;
  return jsonb_build_object('paid', s.amount_cents = 0, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
    'used', take);
end;
$$;

-- The practices that settling a spot, or every spot at a practice, can change: it, and those players' other waitlists.
create function public.practices_to_settle(p_signup uuid, p_practice uuid) returns setof uuid
language sql volatile security definer set search_path = '' as $$
  select p_practice where p_practice is not null
  union select s.practice_id from public.signups s where s.id = p_signup
  union select w.practice_id from public.signups o
    join public.signups w on w.user_id = o.user_id and w.status = 'waitlist'
    join public.practices pr on pr.id = w.practice_id and not pr.cancelled and pr.starts_at > now()
    where (o.id = p_signup or o.practice_id = p_practice)
      and o.status = 'confirmed' and o.owed_since is not null and o.paid_via is null;
$$;
revoke all on function public.practices_to_settle(uuid, uuid) from public, anon, authenticated;
grant execute on function public.practices_to_settle(uuid, uuid) to service_role;

create or replace function public.lock_to_settle(p_signup uuid, p_practice uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare held uuid[]; needed uuid[];
begin
  -- While this waits its turn, the list can grow: a held spot becomes an owed one, or they join another waitlist.
  -- Locking the new one on top of the rest would be out of order, and two people could then wait for each other. So let
  -- go of everything (leaving the inner block with an error does that) and start again with the longer list.
  for attempt in 1..20 loop
    begin
      held := array(select pr.id from public.practices pr
        where pr.id in (select public.practices_to_settle(p_signup, p_practice)) order by pr.id for update);
      needed := array(select public.practices_to_settle(p_signup, p_practice));
      if needed <@ held or attempt = 20 then
        perform public.lock_waitlists(held);
        return;
      end if;
      raise exception using errcode = 'TS001';
    exception when sqlstate 'TS001' then null;
    end;
  end loop;
end;
$$;

-- Filling several waitlists in one go: everyone's turns (lock_membership_bucket) and credits for all of them, in one
-- order. One waitlist at a time, two of these jobs could each hold what the other needed next. Practices come first.
create function public.lock_waitlists(p_practices uuid[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare bucket bigint; waiting uuid[];
begin
  for bucket in
    select distinct hashtextextended(
      s.user_id::text || ':' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'YYYY-MM'), 0)
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.practice_id = any (p_practices) and s.status = 'waitlist' and not pr.cancelled and pr.starts_at > now()
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  waiting := array(select distinct s.user_id from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.practice_id = any (p_practices) and s.status = 'waitlist' and not pr.cancelled and pr.starts_at > now());
  perform 1 from public.credits where user_id = any (waiting) order by id for no key update;
end;
$$;
revoke all on function public.lock_waitlists(uuid[]) from public, anon, authenticated;
grant execute on function public.lock_waitlists(uuid[]) to service_role;

create or replace function public.expire_holds_signups() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n int := 0; p uuid; places uuid[];
begin
  -- Lock the practices first, in id order, so this never waits on a signup that is waiting on it.
  places := array(select id from public.practices
    where id in (select practice_id from public.signups where status = 'pending' and hold_expires_at <= now())
    order by id for update);
  perform public.lock_waitlists(places);
  for p in
    with gone as (
      update public.signups
      set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
      where status = 'pending' and hold_expires_at <= now() returning practice_id
    ) select distinct practice_id from gone
  loop
    perform public.promote_waitlist(p);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.membership_activated(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s record; price jsonb; n int := 0; p uuid;
begin
  -- Every future practice may get a waitlist promotion below: lock them in id order first (see expire_holds).
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  perform public.lock_waitlists(array(select id from public.practices where not cancelled and starts_at > now()));
  for s in
    select si.id, si.practice_id, si.credit_cents
    from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free', 'comp', 'credit') then
      -- Account credit already put toward this hold is not needed now: give it back.
      if s.credit_cents > 0 then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (p_user, s.credit_cents, 'returned', s.id, 'Now covered: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, credit_cents = 0,
        hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and starts_at > now() order by id loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

create or replace function public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text,
  p_intent text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; pl public.plans; terms jsonb; start_ timestamptz; end_ timestamptz;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then
    if exists (select 1 from public.payments where stripe_id = p_intent) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session)
      where stripe_id = p_intent;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  -- What membership_activated locks comes before the profile, as it does when someone enters a discount code.
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  perform public.lock_waitlists(array(select id from public.practices where not cancelled and starts_at > now()));
  perform 1 from public.profiles where id = uid and closed_at is null for share;
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  if exists (select 1 from public.membership_checkout_attempts where session_id = p_session and rejected) then
    return jsonb_build_object('ok', false, 'reason', 'already_refused');
  end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan');
  end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
                                  cancel_at_period_end, source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
  on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
    current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
    reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url,
                               payment_intent, checkout_session_id, covers_from, covers_through)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent, p_session,
            (start_ at time zone 'America/Los_Angeles')::date,
            (end_ at time zone 'America/Los_Angeles')::date - 1)
  on conflict (stripe_id) do update set
    checkout_session_id = coalesce(public.payments.checkout_session_id, excluded.checkout_session_id);
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

create or replace function public.after_owed_settled() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare p uuid;
begin
  if public.owes(new.user_id) then return null; end if;
  perform public.lock_waitlists(array(select s.practice_id from public.signups s
    where s.user_id = new.user_id and s.status = 'waitlist'));
  for p in select s.practice_id from public.signups s join public.practices pr on pr.id = s.practice_id
           where s.user_id = new.user_id and s.status = 'waitlist' and not pr.cancelled and pr.starts_at > now()
           order by s.practice_id loop
    perform public.promote_waitlist(p);
  end loop;
  return null;
end;
$$;

create or replace function public.coach_set_bookings_paused(p_paused boolean, p_note text DEFAULT NULL::text)
    RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  st public.settings; lost interval; h record; pr public.practices; restored int := 0; rechecked int := 0;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(note) > 300 then raise exception 'Keep the note under 300 characters.'; end if;
  select * into st from public.settings where id = 1 for update;
  perform set_config('tsunami.pause_switch', 'on', true);

  if p_paused then
    update public.settings set bookings_paused_at = coalesce(st.bookings_paused_at, now()), bookings_paused_note = note,
      bookings_paused_by = (select auth.uid()) where id = 1;
    perform set_config('tsunami.pause_switch', '', true);
    perform public.log_action((select auth.uid()), 'bookings_paused', null, null,
      case when st.bookings_paused_at is null then 'Paused bookings and payments' else 'Changed the pause note' end
      || coalesce(': ' || note, ''));
    return jsonb_build_object('paused', true);
  end if;

  if st.bookings_paused_at is null then
    perform set_config('tsunami.pause_switch', '', true);
    raise exception 'Bookings are not paused.';
  end if;
  update public.settings set bookings_paused_at = null, bookings_paused_note = null, bookings_paused_by = null
    where id = 1;
  perform set_config('tsunami.pause_switch', '', true);
  lost := now() - st.bookings_paused_at;
  -- Everything this can touch, in id order (see expire_holds).
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  perform public.lock_waitlists(array(select id from public.practices where not cancelled and starts_at > now()));

  -- Holds live when the pause began get back the time they lost, oldest first, while their spot is still free.
  for h in
    select s.id, s.practice_id, s.role, s.hold_expires_at from public.signups s
    where s.status = 'pending' and s.hold_expires_at > st.bookings_paused_at
    order by s.created_at, s.id
  loop
    select * into pr from public.practices where id = h.practice_id for update;
    if pr.cancelled or pr.starts_at <= now() then continue; end if;
    if h.hold_expires_at <= now()
       and public.spots_taken(h.practice_id, h.role)
         >= (case h.role when 'goalie' then pr.goalie_cap else pr.field_cap end) then
      continue;   -- someone a coach added took the spot while paused; expire_holds releases this hold as usual
    end if;
    update public.signups set hold_expires_at = least(h.hold_expires_at + lost, pr.starts_at) where id = h.id;
    restored := restored + 1;
  end loop;
  update public.pack_purchases set hold_expires_at = hold_expires_at + lost
    where status = 'pending' and hold_expires_at > st.bookings_paused_at;

  -- Spots that opened while paused go to the waitlist now.
  for pr in
    select p.* from public.practices p
    where not p.cancelled and p.starts_at > now()
      and exists (select 1 from public.signups w where w.practice_id = p.id and w.status = 'waitlist')
    order by p.starts_at
  loop
    perform public.promote_waitlist(pr.id);
    rechecked := rechecked + 1;
  end loop;

  perform public.log_action((select auth.uid()), 'bookings_resumed', null, null,
    'Resumed bookings and payments after ' || public.plural_minutes(lost)
    || case when restored > 0 then '; gave ' || restored || ' held spot' || case when restored = 1 then '' else 's' end
         || ' back the time lost' else '' end);
  return jsonb_build_object('paused', false, 'holds_restored', restored, 'practices_rechecked', rechecked);
end;
$$;

create or replace function public.credit_toward(p_user uuid, p_practice uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when p.price ->> 'via' = 'stripe' then
      public.credit_to_use(public.account_balance(p_user), (p.price ->> 'amount')::int) else 0 end
  from (select public.pricing_for(p_user, p_practice) as price) p;
$$;

create or replace function public.start_pack_purchase(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.refuse_if_bookings_paused();
  perform public.refuse_teamup_checkout('pack', p_user, null);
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

  -- Held until commit, so an account can't close while its payment page opens.
  perform 1 from public.profiles where id = p_user and closed_at is null for key share;
  if not found then return jsonb_build_object('problem', 'Sign in first.'); end if;
  problem := public.pack_problem(p_user);
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, hold_expires_at)
    values (p_user, st.pack_bootcamp, st.pack_sessions, st.pack_price_cents, st.pack_price_cents,
            now() + make_interval(mins => st.hold_minutes))
    returning * into pp;
  take := public.credit_to_use(public.account_balance(p_user), pp.price_cents);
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

-- Entering or removing a code changes the spots someone holds. Their practices come first, in id order, before the
-- profile and the spots: canceling, paying and closing an account do the same.
create function public.lock_my_holds(p_user uuid) RETURNS uuid[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare held uuid[];
begin
  -- As in lock_to_settle: a spot can start being held while this waits, so check again once everything is locked.
  for attempt in 1..20 loop
    begin
      held := array(select pr.id from public.practices pr where pr.id in
        (select public.practices_to_settle(s.id, null) from public.signups s
         where s.user_id = p_user and s.status = 'pending' and s.hold_expires_at > now()) order by pr.id for update);
      perform public.lock_waitlists(held);
      perform 1 from public.profiles where id = p_user for no key update;
      if attempt = 20 or not exists (select 1 from public.signups s where s.user_id = p_user and s.status = 'pending'
          and s.hold_expires_at > now() and s.practice_id <> all (held)) then
        return held;
      end if;
      raise exception using errcode = 'TS001';
    exception when sqlstate 'TS001' then null;
    end;
  end loop;
end;
$$;
revoke all on function public.lock_my_holds(uuid) from public, anon, authenticated;
grant execute on function public.lock_my_holds(uuid) to service_role;

-- Only at the practices locked above: any other spot's practice would be locked after the spot itself.
drop function public.reprice_my_holds(uuid);
create function public.reprice_my_holds(p_user uuid, p_practices uuid[] default null) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; price jsonb; p int; keep int;
begin
  for s in select * from public.signups where user_id = p_user and status = 'pending' and hold_expires_at > now()
             and (amount_cents > 0 or credit_cents > 0)
             and (p_practices is null or practice_id = any (p_practices)) for update
  loop
    price := public.pricing_for(p_user, s.practice_id);
    p := (price ->> 'amount')::int;
    if price ->> 'via' = 'stripe' and p <> s.amount_cents + s.credit_cents then
      keep := public.credit_to_use(s.credit_cents, p);
      -- With a payment page open the spot can't be confirmed from credit, and there must be something left to pay, or
      -- it could be neither paid for nor claimed. Keep 50 cents for the card, the least Stripe charges.
      if keep = p and exists (select 1 from public.booking_checkout_reservations
                              where kind = 'practice' and booking_id = s.id) then
        keep := greatest(p - 50, 0);
      end if;
      if s.credit_cents > keep then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (s.user_id, s.credit_cents - keep, 'returned', s.id,
            'Price changed: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set amount_cents = p - keep, credit_cents = keep where id = s.id;
      perform public.use_account_credit(s.id);
    end if;
  end loop;
end;
$$;
revoke all on function public.reprice_my_holds(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reprice_my_holds(uuid, uuid[]) to service_role;

create or replace function public.clear_my_discount_code() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare held uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  held := public.lock_my_holds(auth.uid());
  update public.profiles set discount_code_id = null where id = auth.uid();
  perform public.reprice_my_holds(auth.uid(), held);
end;
$$;

create or replace function public.set_my_discount_code(p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid := auth.uid(); c public.discount_codes; held uuid[];
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from public.discount_code_tries where user_id = uid
    and tried_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'message', 'Too many tries. Try again in an hour.');
  end if;
  select * into c from public.discount_codes where code = upper(btrim(coalesce(p_code, '')));
  if c.id is null or not c.active or (c.ends_on is not null
    and c.ends_on < (now() at time zone 'America/Los_Angeles')::date) then
    insert into public.discount_code_tries (user_id) values (uid);
    return jsonb_build_object('ok', false, 'message', 'That code isn''t valid.');
  end if;
  if c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then
    return jsonb_build_object('ok', false, 'message', 'That code has been used up.');
  end if;
  held := public.lock_my_holds(uid);
  update public.profiles set discount_code_id = c.id where id = uid;
  perform public.reprice_my_holds(uid, held);
  return jsonb_build_object('ok', true, 'code', public.code_summary(c));
end;
$$;

create or replace function public.reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text,
  p_card_id text, p_card text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  t jsonb;
  credit jsonb;
  a public.coach_charge_attempts;
  attempt_id uuid := gen_random_uuid();
begin
  -- The practice first, as everything that changes a booking does (using account credit below takes it too). Then, like
  -- reserve_booking_checkout, the profile before the signup.
  perform public.lock_to_settle(p_signup);
  select user_id into v_user from public.signups where id = p_signup;
  if v_user is not null then
    perform 1 from public.profiles where id = v_user for share;
  end if;
  perform 1 from public.signups where id = p_signup for update;
  t := public.coach_charge_terms(p_signup, p_actor);
  if t ? 'problem' or t ? 'attempt' then return t; end if;
  if t->>'customer' is distinct from p_customer then
    return jsonb_build_object('problem', 'The saved customer changed. Try again.');
  end if;
  credit := public.use_account_credit(p_signup);
  if (credit->>'paid')::boolean then return jsonb_build_object('credit', true); end if;
  if p_card_id is null then
    return jsonb_build_object('needs_card', true, 'customer', t->>'customer');
  end if;
  insert into public.coach_charge_attempts(id, signup_id, actor, card, idempotency_key, params)
  values (attempt_id, p_signup, p_actor, p_card,
    'coach-charge-' || p_signup || '-' || p_card_id || '-' || (credit->>'amount_cents') || '-' || attempt_id,
    jsonb_build_object(
    'amount', (credit->>'amount_cents')::int, 'currency', 'usd', 'customer', t->>'customer',
    'payment_method', p_card_id, 'payment_method_types', jsonb_build_array('card'),
    'off_session', true, 'confirm', true,
    'description', 'SF Tsunami: ' || (t->>'label') || ' (added at practice)',
    'metadata', jsonb_build_object('signup_id', p_signup, 'user_id', t->>'user_id', 'coach_attempt', attempt_id),
    'expand', jsonb_build_array('latest_charge'))
    || case when coalesce(t->>'email', '') <> '' then jsonb_build_object('receipt_email', t->>'email')
            else '{}'::jsonb end)
  returning * into a;
  return jsonb_build_object('attempt', to_jsonb(a), 'expired', false);
end;
$$;

-- Refunding a pack takes its session credits before the owner's account credit, as booking does.
create or replace function public.coach_refund_pack_as_credit(p_purchase uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform 1 from public.credits where id = (select credit_id from public.pack_purchases where id = p_purchase)
    for no key update;
  perform public.lock_account_credit(uid);
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'paid' and pp.refund_planned_at is not null then
    raise exception 'A card refund is already in progress. Retry that refund.';
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  return public.pack_refund_finish(p_purchase, auth.uid(), 0, null, (q ->> 'card_cents')::int,
                                   (q ->> 'card_cents')::int + (q ->> 'credit_cents')::int, (q ->> 'unused')::int);
end;
$$;

create or replace function public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text,
  p_card integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform 1 from public.credits where id = (select credit_id from public.pack_purchases where id = p_purchase)
    for no key update;
  perform public.lock_account_credit(uid);       -- the same order as buying: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'refunded' then
    return jsonb_build_object('already', true, 'card_cents', pp.refund_cents, 'credit_cents', pp.refund_credit_cents,
                              'sessions', pp.refunded_sessions);
  end if;
  if pp.refund_plan_sessions is null or p_card is distinct from pp.refund_plan_cents
     or (p_card > 0 and p_refund is null) then
    raise exception 'The card refund does not match the reserved pack refund.';
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if p_refund is not null and coalesce(p_card, 0) > 0 then
    perform public.record_payment_refund((q ->> 'payment_id')::uuid, p_refund, p_card);
  end if;
  return public.pack_refund_finish(p_purchase, p_actor, coalesce(p_card, 0), p_refund, 0,
    pp.refund_plan_credit_cents, pp.refund_plan_sessions);
end;
$$;

create or replace function public.pack_refund_plan(p_purchase uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare q jsonb; pp public.pack_purchases;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin')
    then raise exception 'Admins only.'; end if;
  perform 1 from public.credits where id = (select credit_id from public.pack_purchases where id = p_purchase)
    for no key update;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if exists (select 1 from public.stripe_disputes where payment_intent = pp.payment_intent
    and status in ('needs_response', 'under_review', 'lost')) then
    raise exception 'They disputed this payment with their bank, so refunding it could pay them twice.';
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if pp.refund_planned_at is null then
    update public.pack_purchases set refund_plan_cents = (q ->> 'card_cents')::int,
      refund_plan_sessions = (q ->> 'unused')::int, refund_plan_credit_cents = (q ->> 'credit_cents')::int,
      refund_planned_at = clock_timestamp()
    where id = pp.id returning * into pp;
  end if;
  return q || jsonb_build_object('card_cents', pp.refund_plan_cents,
    'idempotency_key', 'pack-refund-' || pp.id || '-' || (extract(epoch from pp.refund_planned_at) * 1000000)::bigint);
end;
$$;

create or replace function public.claim_open_spot(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; st public.settings; v_practice uuid; price jsonb; owed text; cap int;
begin
  perform public.refuse_if_bookings_paused();
  perform public.refuse_if_teamup_signups(auth.uid());
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select practice_id into v_practice from public.signups where id = p_signup and user_id = auth.uid();
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = v_practice for update;   -- one claim at a time
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
  -- Everyone's turn on this waitlist, in one order: using account credit below takes them too.
  perform public.lock_waitlists(array[v_practice]);
  perform public.lock_membership_bucket(auth.uid(), pr.starts_at);
  select * into s from public.signups where id = p_signup for update;
  if s.status in ('confirmed', 'pending') then return s; end if;
  if s.status <> 'waitlist' then raise exception 'You are no longer on this waitlist.'; end if;
  if not public.first_to_claim(pr.starts_at) then
    raise exception 'Open spots still go to the next person on the waitlist.';
  end if;
  owed := public.owed_problem(s.user_id);
  if owed is not null then raise exception '%', owed; end if;
  cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(pr.id, s.role) >= cap then
    raise exception 'Someone else claimed that spot first. You are still on the waitlist.';
  end if;
  price := public.pricing_for(s.user_id, pr.id);
  if price ->> 'via' = 'blocked' then
    raise exception 'Your account cannot sign up right now. Contact the board.'; end if;
  if price ->> 'via' = 'stripe' then
    select * into st from public.settings;
    update public.signups set status = 'pending', promoted_at = now(), amount_cents = (price ->> 'amount')::int,
        hold_expires_at = least(now() + make_interval(mins => st.late_claim_minutes), pr.starts_at)
      where id = s.id;
    perform public.use_account_credit(s.id);
  else
    update public.signups set status = 'confirmed', promoted_at = now(), hold_expires_at = null, amount_cents = 0,
        paid_via = price ->> 'via', credit_id = (price ->> 'credit_id')::uuid
      where id = s.id;
  end if;
  -- Full again: if another spot opens, tell everyone still waiting, however recently they last heard.
  if public.spots_taken(pr.id, s.role) >= cap then
    update public.signups set open_told_at = null
      where practice_id = pr.id and role = s.role and status = 'waitlist' and open_told_at is not null;
  end if;
  select * into s from public.signups where id = s.id;
  return s;
end;
$$;
