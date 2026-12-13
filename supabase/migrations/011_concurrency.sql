-- 011: many players at once.
--
-- tests/rush/rush_test.py lets dozens of players act at the same instant. It found that a membership starting while
-- others were signing up could put 19 players into a 13-spot practice: membership_activated (and expire_holds, and
-- through them promote_waitlist) counted the free spots without waiting for signups still being written.
--
-- The fix: every change to who is on a practice's list now locks that practice first, so changes take turns.
-- Functions that touch several practices lock them in id order, and functions that start from a signup lock its
-- practice before the signup, the same order claim_spot uses, so two of them never wait on each other (deadlock).
-- The bodies are otherwise unchanged from their latest versions (005, 003, 010 and 001).

create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text;
begin
  select * into pr from public.practices where id = p_practice for update;   -- one change to this list at a time
  if not found or pr.cancelled or pr.starts_at <= now() then return; end if;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  until_ := least(public.shift_counting(now(), st.promo_hold_minutes), pr.starts_at);
  label := public.session_label(p_practice);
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

create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; p uuid;
begin
  -- Lock the practices first, in id order, so this never waits on a signup that is waiting on it.
  perform 1 from public.practices
    where id in (select practice_id from public.signups where status = 'pending' and hold_expires_at <= now())
    order by id for update;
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
  -- Every future practice may get a waitlist promotion below: lock them in id order first (see expire_holds).
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  for s in
    select si.id, si.practice_id from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free', 'comp', 'credit') then
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
        credit_id = (price ->> 'credit_id')::uuid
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

create or replace function public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'coach') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'credit') and pr.refund_policy = 'none' then 0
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
$$;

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
  elsif pr.cancelled or pr.ends_at <= now() then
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

create or replace function public.switch_role(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; target text; cap int;
begin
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
    update public.signups set role = target, created_at = now() where id = s.id returning * into s;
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
