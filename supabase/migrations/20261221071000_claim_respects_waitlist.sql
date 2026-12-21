-- A claim respects the waitlist when a hold has lapsed but the hold worker (expire_holds, every 5 minutes) has not run
-- yet. Found by the generated sequences in tests/functions/booking_sequences_test.ts:
--  - claim_spot cancelled the claimer's own lapsed hold without moving the waitlist, and the worker only promotes for
--    holds it cancels itself, so the people waiting for that spot stayed waiting, possibly until the practice started;
--  - a lapsed hold's spot counts as free, so a new claim in that window took it ahead of the people waiting.
-- Now claim_spot does what the worker would: it cancels every lapsed hold at the practice and promotes the waitlist,
-- in order, before deciding this claim. Lock every affected membership bucket in key order before promoting, so
-- claims at different practices with crossed waitlists cannot each hold the other caller's bucket.
create or replace function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer set search_path = public as $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
        bucket bigint;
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
  update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and status = 'pending' and hold_expires_at <= now();
  if found then perform public.promote_waitlist(p_practice); end if;
  -- 019: count this member's practices this month one signup at a time (pricing_for reads the count below).
  perform public.lock_membership_bucket(me.id, pr.starts_at);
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

-- Promotions by the hold worker, cancellations and capacity changes use the same bucket order as claims.
create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text; bucket bigint;
begin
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
