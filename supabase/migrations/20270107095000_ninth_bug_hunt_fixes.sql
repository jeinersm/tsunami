-- Fixes from the ninth bug hunt, for two things that happen at the same moment.
-- 1. A credit pays for one booking. If a spot opened from a waitlist while that person booked something in another
--    month, one credit could pay for both. Only bootcamp packs were checked. A credit taken back at that moment gave a
--    database error instead of a message.
create or replace function public.guard_pack_credit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare c public.credits;
begin
  if new.credit_id is null or new.status not in ('pending', 'confirmed') then return new; end if;
  if tg_op = 'UPDATE' and old.credit_id = new.credit_id and old.status in ('pending', 'confirmed') then
    return new;
  end if;

  select * into c from public.credits where id = new.credit_id for no key update;
  if not found or public.credits_left(c.id) <= 0 or exists (select 1 from public.pack_purchases
      where credit_id = c.id and status = 'paid' and refund_planned_at is not null) then
    raise exception '%', case when c.source = 'pack'
      then 'These bootcamp credits are no longer available. Please try booking again.'
      else 'That credit was just used or taken back. Please try booking again.' end;
  end if;
  return new;
end;
$$;

create or replace function public.promote_waitlist(p_practice uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text; bucket bigint; first_come boolean; closing timestamptz;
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
  -- And their credits, in one order, so nobody's last credit pays for this and for something they book right now.
  perform 1 from public.credits where user_id in
    (select user_id from public.signups where practice_id = p_practice and status = 'waitlist')
    order by id for no key update;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  first_come := public.first_to_claim(pr.starts_at);
  -- An offer made early ends where the short ones begin, but always lasts at least as long as a short one.
  closing := pr.starts_at - make_interval(hours => st.late_claim_hours);
  until_ := least(pr.starts_at, case
    when now() >= closing then now() + make_interval(mins => st.late_claim_minutes)
    else least(public.shift_counting(now(), st.promo_hold_minutes),
               greatest(closing, now() + make_interval(mins => st.late_claim_minutes))) end);
  label := public.session_label(p_practice);
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if first_come then
      -- Told once per opening: this can run several times while the same spot is free.
      if public.spots_taken(p_practice, r) < cap then
        for w in
          select * from public.signups
          where practice_id = p_practice and role = r and status = 'waitlist' and not public.owes(user_id)
            and (open_told_at is null or open_told_at < now() - interval '5 minutes')
          order by created_at, id for update skip locked
        loop
          price := public.pricing_for(w.user_id, p_practice);
          if price ->> 'via' = 'blocked' then
            update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked'
              where id = w.id;
          else
            update public.signups set open_told_at = now() where id = w.id;
            perform public.queue_email(w.user_id, 'promoted', 'First to claim: ' || label,
              'A spot is open for ' || label || '. The first person to claim it'
              || case when price ->> 'via' = 'stripe' then ' and pay' else '' end || ' gets it.'
              || chr(10) || chr(10) || 'Claim it here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
          end if;
        end loop;
      end if;
      continue;
    end if;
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

-- 2. Paying by card and with account credit at the same moment could each wait for the other until one failed.
create or replace function public.use_account_credit(p_signup uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; take int; owed boolean;
begin
  -- The practice first, then the signup: the same order as signing up and paying, so they never wait on each other.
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
    update public.signups set status = 'confirmed', paid_via = 'credit_account', hold_expires_at = null,
        owed_since = null
      where id = s.id returning * into s;
  end if;
  return jsonb_build_object('paid', s.amount_cents = 0, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
    'used', take);
end;
$$;
