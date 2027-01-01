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

create or replace function public.reprice_my_holds(p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; price jsonb; p int; keep int;
begin
  for s in select * from public.signups where user_id = p_user and status = 'pending' and hold_expires_at > now()
             and (amount_cents > 0 or credit_cents > 0) for update
  loop
    price := public.pricing_for(p_user, s.practice_id);
    p := (price ->> 'amount')::int;
    if price ->> 'via' = 'stripe' and p <> s.amount_cents + s.credit_cents then
      keep := public.credit_to_use(s.credit_cents, p);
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
