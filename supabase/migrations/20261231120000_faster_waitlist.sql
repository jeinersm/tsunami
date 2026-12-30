-- Faster waitlist offers close to the start. Today every offer lasts 30 minutes and stops counting overnight, so a spot
-- offered late on Friday could be held until 9:30 on Saturday for a 10 AM practice. Now, by hours before the start:
--   more than 3 hours: as before, but an offer never lasts past 3 hours before the start;
--   3 hours to 30 minutes: the next person gets 15 minutes, and quiet hours don't stop the clock;
--   the last 30 minutes: everyone waiting is told at once, and the first to claim the spot gets it.
-- James chose the times (Dec 29). All three numbers are settings an admin can change in Setup.
alter table public.settings
  add column late_claim_hours int not null default 3
    constraint settings_late_claim_hours_check check (late_claim_hours between 0 and 48),
  add column late_claim_minutes int not null default 15
    constraint settings_late_claim_minutes_check check (late_claim_minutes between 5 and 120),
  add column open_claim_minutes int not null default 30
    constraint settings_open_claim_minutes_check check (open_claim_minutes between 0 and 2880);
comment on column public.settings.late_claim_hours is
  'Within this many hours of the start, waitlist offers last late_claim_minutes and quiet hours don''t count.';
comment on column public.settings.late_claim_minutes is 'Minutes to claim a waitlist offer close to the start.';
comment on column public.settings.open_claim_minutes is
  'Within this many minutes of the start, an open spot goes to the first person to claim it. 0: never.';
alter table public.signups add column open_told_at timestamptz;
comment on column public.signups.open_told_at is
  'When someone on the waitlist was last told a spot is open to whoever claims it first.';

create function public.log_waitlist_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.current_actor(); changes text;
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(to_jsonb(old), to_jsonb(new),
    '{"late_claim_hours": "short waitlist offers start (hours before)",
      "late_claim_minutes": "short waitlist claim time (minutes)",
      "open_claim_minutes": "open spots go to the first to claim (minutes before)"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_waitlist_settings() from public, anon, authenticated;
create trigger log_waitlist_settings
  after update of late_claim_hours, late_claim_minutes, open_claim_minutes on public.settings
  for each row execute function public.log_waitlist_settings();

create function public.first_to_claim(p_start timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_start > now() and p_start - now() <= make_interval(mins => st.open_claim_minutes)
  from public.settings st where st.id = 1;
$$;
revoke execute on function public.first_to_claim(timestamptz) from public, anon, authenticated;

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

-- Someone on the waitlist takes a spot that is open to whoever claims it first.
create function public.claim_open_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; st public.settings; v_practice uuid; price jsonb; owed text; cap int;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select practice_id into v_practice from public.signups where id = p_signup and user_id = auth.uid();
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = v_practice for update;   -- one claim at a time
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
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
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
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
revoke execute on function public.claim_open_spot(uuid) from public, anon;
grant execute on function public.claim_open_spot(uuid) to authenticated;

-- A payment that arrives after its hold ran out may still take the spot when it is open to whoever claims it first.
create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount integer,
  p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
      where practice_id = pr.id and role = s.role and status = 'waitlist')
      and not public.first_to_claim(pr.starts_at) into has_waitlist;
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
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent,
        p_receipt)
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

-- Every minute, not every 5: a 15-minute offer nobody took should move on at 15 minutes.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('expire-holds', '* * * * *', 'select public.expire_holds()');
  end if;
end;
$$;
