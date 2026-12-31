-- Fixes from the third and fourth bug hunts of December 30, 2026.
--   * An admin can end an Annual membership. Refunding it left it running, with no way to stop it.
--   * A pause left over from a membership that ended doesn't block practices on the next one.
--   * Credits that were booked with and then returned can be taken back.
--   * An account can't close while a bootcamp pack is waiting to be paid for, and a payment page left open can't book a
--     spot or a pack for a closed account.

-- ---- End a one-payment membership ----
create function public.coach_end_membership(p_user uuid) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare m public.memberships; plan_name text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.lock_member(p_user);
  select * into m from public.memberships where user_id = p_user for update;
  if not found or not public.member_covers(p_user, now()) then
    raise exception 'They have no membership to end.';
  end if;
  if m.source <> 'once' then
    raise exception 'Only an Annual membership paid in the app can be ended here.';
  end if;
  select name into plan_name from public.plans where id = m.plan_id;
  update public.memberships set status = 'canceled', current_period_end = now(), updated_at = now()
  where user_id = p_user;
  perform public.log_action(auth.uid(), 'membership_ended', p_user, null,
    'Ended ' || public.person_name(p_user) || '''s ' || plan_name || ' membership, which ran until '
      || to_char(m.current_period_end at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY'));
end;
$$;
revoke all on function public.coach_end_membership(uuid) from public, anon;
grant execute on function public.coach_end_membership(uuid) to authenticated;

-- ---- Pauses that outlived their membership ----
-- A new membership bought after the old one ended isn't paused, and its days aren't the old pause's to take back.
create function public.drop_old_pauses() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare today date := public.pacific_today();
begin
  update public.membership_pauses set removed_at = now(), shift_days = 0
  where user_id = new.user_id and removed_at is null and starts_on >= today;
  update public.membership_pauses set ends_on = today - 1
  where user_id = new.user_id and removed_at is null and starts_on < today and ends_on >= today;
  return null;
end;
$$;
revoke all on function public.drop_old_pauses() from public, anon, authenticated;
create trigger memberships_drop_old_pauses after update on public.memberships
  for each row when (
    new.status in ('active', 'trialing')
    and (old.status not in ('active', 'trialing', 'past_due')
      or (old.cancel_at_period_end and old.current_period_end <= now()))
    and not (new.source = 'teamup' and old.source = 'teamup')
    and (new.stripe_subscription_id is null or new.stripe_subscription_id is distinct from old.stripe_subscription_id))
  execute function public.drop_old_pauses();

-- ---- Taking back credits ----
create or replace function public.coach_revoke_credits(p_credit uuid) returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare c public.credits; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from public.credits where id = p_credit for update;
  if not found then raise exception 'No such credits.'; end if;
  if c.source = 'pack' then raise exception 'Use the pack refund to take back these credits.'; end if;
  used := c.granted - public.credits_left(c.id);
  if used <= 0 and not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  elsif used <= 0 then   -- only bookings that gave them back: keep the history, nothing left to use
    update public.credits set expires_on = public.pacific_today() - 1,
      note = note || case when note = '' then '' else ' ' end || '(taken back)'
    where id = c.id;
  else
    update public.credits set granted = used,
      note = note || case when note = '' then '' else ' ' end || '(rest taken back)'
    where id = c.id;
  end if;
end;
$$;

-- ---- Closing an account with a payment page open ----
create or replace function public.account_closing(p_user uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare
  pf public.profiles; n int; owed int; owed_n int; left_n int; m record;
  blockers text[] := '{}'; warnings text[] := '{}';
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  select * into pf from public.profiles where id = p_user;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('closed', true, 'blockers', '[]'::jsonb, 'warnings', '[]'::jsonb);
  end if;

  if pf.role in ('admin', 'coach') then
    blockers := blockers || 'Staff can''t close their account. Ask an admin to make you a player first.'::text;
  end if;
  select count(*) into n from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist')
    and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, '
                                   'so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*) into n from public.tournament_players tp join public.tournaments tt on tt.id = tp.tournament_id
  where tp.user_id = p_user and tp.answer = 'in' and tt.starts_on > today;
  if n > 0 then
    blockers := blockers || format('You answered In for %s upcoming %s. Change your answer to Out first.',
                                   n, case when n = 1 then 'tournament' else 'tournaments' end);
  end if;
  -- Its payment page can still be paid, and it can hold account credit.
  if exists (select 1 from public.pack_purchases pp where pp.user_id = p_user and pp.status = 'pending') then
    blockers := blockers || 'You have a bootcamp pack you haven''t finished paying for. Pay for it, or try again in '
      'an hour.'::text;
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null
    and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you attended. Pay it first.', public.fmt_money(owed), owed_n,
                                   case when owed_n = 1 then 'session' else 'sessions' end);
  end if;

  select ms.*, pl.name as plan_name, pl.billing into m
  from public.memberships ms join public.plans pl on pl.id = ms.plan_id
  where ms.user_id = p_user and ms.status in ('active', 'trialing', 'past_due')
    and coalesce(ms.current_period_end, 'infinity') > now();
  if found then
    if m.billing = 'coach' then
      warnings := warnings || 'Your Complimentary plan ends.'::text;
    else
      warnings := warnings || format('Your %s membership ends now%s, with no refund for the time left.%s', m.plan_name,
        case when m.current_period_end is null then ''
             else ' (it would have run through ' ||
               to_char((m.current_period_end - interval '1 minute') at time zone 'America/Los_Angeles',
                       'FMMon FMDD, YYYY') || ')' end,
        case when m.stripe_subscription_id is not null and not m.cancel_at_period_end
             then ' It won''t renew.' else '' end);
    end if;
  end if;
  select coalesce(sum(public.credits_left(c.id)), 0)::int into left_n from public.credits c
  where c.user_id = p_user and (c.expires_on is null or c.expires_on >= today);
  if left_n > 0 then
    warnings := warnings || format('Your %s unused %s will be lost.', left_n,
                                   case when left_n = 1 then 'credit' else 'credits' end);
  end if;

  left_n := public.account_balance(p_user);
  if left_n > 0 then
    warnings := warnings || format('Your %s of account credit will be lost.', public.fmt_money(left_n));
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$$;

create or replace function public.confirm_paid(
  p_signup uuid, p_intent text, p_session text, p_amount integer, p_receipt text) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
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
  elsif s.status = 'cancelled' and (s.cancel_reason is distinct from 'expired'
        or exists (select 1 from public.profiles where id = s.user_id and closed_at is not null)) then
    -- An old Checkout cannot undo a withdrawal or cancellation, or book for a closed account.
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

create or replace function public.complete_pack_purchase(
  p_purchase uuid, p_intent text, p_session text, p_amount integer, p_receipt text) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if exists (select 1 from public.rejected_pack_checkouts where payment_intent=p_intent) then
    return jsonb_build_object('ok',false,'reason','This payment was already refused.');
  end if;
  if pp.status in ('paid', 'refunded') then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already',
      true); end if;
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id)
      values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  if pp.checkout_reconciled_at is not null then
    -- A late payment after release belongs in the webhook's rejected-payment refund path.
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id)
      values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack checkout was released.');
  end if;
  owned := case when exists (select 1 from public.profiles where id = uid and closed_at is not null)
    then 'This account is closed.' else public.pack_owned(pp.user_id, pp.bootcamp) end;
  if owned is not null then
    update public.pack_purchases set status = 'cancelled',
      hold_expires_at = null where id = pp.id and status = 'pending';
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id)
      values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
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
