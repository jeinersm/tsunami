-- Account credit already put toward a spot stays with the player, and an unpaid spot can't be canceled away.
--   * Staff settling a held spot (add as owing, paid another way or no charge) used to charge the full price again and
--     keep the credit. Now the credit counts toward the price, and whatever isn't needed goes back to the balance.
--   * A spot marked paid by hand can also hold account credit. Canceling returns it by the usual refund rules.
--   * A player can't cancel a spot they still owe for. They pay it, or a coach takes them off.

create or replace function public.coach_add_player(
  p_practice uuid, p_user uuid, p_role text, p_how text default 'owe') returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $_$
declare pr public.practices; p public.profiles; st public.settings; s public.signups; price jsonb; via text;
        amt int := 0; owed boolean := false; code uuid; credit uuid; keep int := 0;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_how not in ('owe', 'manual', 'waive') then raise exception 'Pick owe, paid another way or no charge.'; end if;
  if p_how <> 'owe' and not public.is_admin() then
    raise exception 'Only an admin can mark this paid or free. Add them as owing and an admin can sort it out.';
  end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was canceled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then
    raise exception '%', 'Check-in has not opened yet (30 minutes before the start). '
      || case when public.is_admin() then 'Use Invite so they can sign up themselves.'
              else 'Until then they can sign up themselves.' end;
  end if;
  if not public.is_admin() and now() > public.checkin_closes(pr.ends_at) then
    raise exception 'This ended more than a day ago. Ask an admin to add them.';
  end if;
  if p_role = 'goalie' and pr.goalie_cap = 0 then raise exception 'This has no goalie spots.'; end if;
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'No account for that player.'; end if;

  -- Lock order matches claim_spot / claim_held_spot: practices -> membership bucket -> signups.
  perform public.lock_membership_bucket(p_user, pr.starts_at);   -- 019
  select * into s from public.signups where practice_id = p_practice and user_id = p_user
    and status in ('pending', 'confirmed', 'waitlist') for update;
  if found and s.status = 'confirmed' then raise exception 'They are already on the list.'; end if;

  price := public.pricing_for(p_user, p_practice);
  via := price ->> 'via';
  if via = 'blocked' then raise exception 'Their account is blocked. Unblock them on the Members tab first.'; end if;
  if via = 'stripe' then
    if p_how = 'owe' then
      via := null; amt := (price ->> 'amount')::int; owed := true; code := (price ->> 'code_id')::uuid;
    elsif p_how = 'manual' then
      amt := (price ->> 'amount')::int; via := 'manual';
    else
      via := 'free';
    end if;
  elsif via = 'credit' then
    credit := (price ->> 'credit_id')::uuid;
  end if;

  -- Credit they put toward a held spot counts toward the price. The rest goes back to their balance.
  if s.credit_cents > 0 then
    keep := least(s.credit_cents, amt);
    amt := amt - keep;
    if s.credit_cents > keep then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (p_user, s.credit_cents - keep, 'returned', s.id, public.session_label(p_practice));
    end if;
    if owed and amt = 0 then
      via := 'credit_account'; owed := false;
    end if;
  end if;

  if s.id is not null then
    -- On the waitlist, or holding a spot to pay for: this replaces that.
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt,
        credit_cents = keep, credit_id = credit, hold_expires_at = null, owed_since = case when owed then now() end,
        discount_code_id = code, added_by = auth.uid()
      where id = s.id returning * into s;
  else
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, owed_since,
                                discount_code_id, added_by)
    values (p_practice, p_user, p_role, 'confirmed', via, amt, credit, case when owed then now() end, code, auth.uid())
    returning * into s;
  end if;

  if owed then
    select * into st from public.settings;
    perform public.queue_email(p_user, 'owed',
      'You owe ' || to_char(amt / 100.0, 'FM$999,990.00') || ' for ' || public.owed_label(s.id),
      'Hi ' || coalesce(nullif(p.first_name, ''), 'there') || ',' || E'\n\n'
        || 'A coach added you to ' || public.session_label(p_practice) || '. You owe '
        || to_char(amt / 100.0, 'FM$999,990.00') || '.' || E'\n\n'
        || 'Pay here: ' || st.site_url || '/?pay=' || s.id, p_practice);
  end if;

  return jsonb_build_object('signup_id', s.id, 'via', coalesce(via, 'owe'), 'amount', amt,
    'name', trim(p.first_name || ' ' || p.last_name),
    'card_ok', p.card_charge_ok_at is not null and p.stripe_customer_id is not null,
    'plan', price ->> 'plan', 'credits_left', price -> 'credits_left');
end;
$_$;

create or replace function public.coach_waive_owed(p_signup uuid) returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare s public.signups;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into s from public.signups
    where id = p_signup and status = 'confirmed' and owed_since is not null and paid_via is null for update;
  if not found then raise exception 'Nothing is owed for that spot.'; end if;
  if s.credit_cents > 0 then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (s.user_id, s.credit_cents, 'returned', s.id, public.session_label(s.practice_id));
  end if;
  update public.signups set paid_via = 'free', amount_cents = 0, credit_cents = 0, owed_since = null
    where id = p_signup;
end;
$$;

create or replace function public.cancel_signup_db(
  p_signup uuid, p_actor uuid, p_force_refund boolean default false) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt
  int;
begin
  perform public.set_actor(p_actor);
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already canceled.'; end if;
  if s.user_id = p_actor and not coach and s.status = 'confirmed' and s.owed_since is not null
    and s.paid_via is null and s.amount_cents > 0 then
    raise exception 'You owe % for this spot, so you can''t cancel it. Pay it, or ask a coach if it''s wrong.',
      public.fmt_money(s.amount_cents);
  end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or (s.credit_cents = 0
      and coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit', 'credit_account')) then null
    when not self or (p_force_refund and coach) then 100
    when pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via in ('membership', 'credit') then 100 else pr.late_refund_pct
      end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct,
    0) > 0;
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

create or replace function public.cancellation_quote_for(p_signup uuid, p_user uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $_$
declare s public.signups; pr public.practices; pct int; left_cents int; credit_text text;
begin
  select * into s from public.signups where id = p_signup and user_id = p_user;
  if s.id is null then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', 'This spot was not found on your account.');
  end if;
  if s.status = 'cancelled' then return jsonb_build_object('status',s.status,'text','This spot is already canceled.');
    end if;
  if s.status <> 'confirmed' then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', case s.status
      when 'waitlist' then 'You will lose your place in line.'
      else 'You have not paid yet, so nothing is charged. Your spot goes to the next person.'
    end);
  end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.owed_since is not null and s.paid_via is null and s.amount_cents > 0 then
    return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
      'text', 'You owe ' || public.fmt_money(s.amount_cents) || ' for this spot, so you can''t cancel it.');
  end if;
  if s.paid_via = 'teamup' then
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'You booked this in TeamUp. Canceling frees your spot. If you paid in TeamUp, ask a coach about a refund.'
        || case when now() > pr.full_refund_by then ' This will count as a late cancellation.'
                else ' Cancel before ' || public.fmt_when(pr.full_refund_by) || ' to avoid a late cancellation.' end);
  end if;
  if s.paid_via = 'membership' then
    if pr.refund_policy = 'none' or now() > pr.cancel_by then
      return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0, 'text',
        case pr.refund_policy
          when 'none' then 'This event keeps the membership practice when you cancel.'
          else 'This cancellation is after the no-refund cutoff, so the membership practice is used.'
        end);
    end if;
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'Your membership practice is returned when you cancel.');
  end if;
  if s.paid_via in ('credit', 'credit_account') or (s.paid_via = 'manual' and s.credit_cents > 0) then
    if pr.refund_policy = 'none' or now() > pr.cancel_by then
      return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0, 'text',
        case
          when s.paid_via <> 'credit' then 'No account credit is returned. Canceling still frees your spot.'
          when pr.refund_policy = 'none' then 'This event keeps its practice credit when you cancel.'
          else 'This cancellation is after the no-refund cutoff, so the practice credit is used.'
        end);
    end if;
    if s.paid_via = 'credit' then
      return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
        'text', 'Your used practice credit is returned when you cancel.');
    end if;
    pct := case when now() <= pr.full_refund_by then 100 else pr.late_refund_pct end;
    left_cents := (s.credit_cents * pct) / 100;
    return jsonb_build_object('status', s.status, 'pct', pct, 'amount_cents', left_cents, 'text',
      case when left_cents > 0 then to_char(left_cents / 100.0, 'FM$999999990.00')
        || ' is returned to your account balance.'
        else 'No account credit is returned. Canceling still frees your spot.' end);
  end if;
  if s.paid_via is distinct from 'stripe' then
    return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
      'text', 'This spot has no card refund. It still frees your spot.');
  end if;
  if pr.refund_policy = 'none' then
    return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
      'text', 'This ' || case when pr.kind = 'event' then 'event' else 'practice' end
        || ' has no refunds, so your payment is not refunded. It still frees your spot.');
  end if;
  if now() <= pr.cancel_by then
    pct := case when now() <= pr.full_refund_by then 100 else pr.late_refund_pct end;
    left_cents := case when s.refunded_at is not null or s.stripe_payment_intent is null then 0
      else least(s.amount_cents * pct / 100, greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent),
        0)) end;
    credit_text := case when s.credit_cents * pct / 100 > 0 then ' '
      || public.fmt_money(s.credit_cents * pct / 100) || ' is returned to your account balance.' else '' end;
    return jsonb_build_object('status',s.status,'pct',pct,'amount_cents',left_cents,'credit_cents',s.credit_cents * pct
      / 100,
      'text', (case when left_cents > 0 then case when pct=100 then 'Your ' || public.fmt_money(left_cents) ||
        ' is refunded to your card.'
        else 'You get ' || pct || '% back (' || public.fmt_money(left_cents) || ').' end
        else 'No further card refund is due.' end) || credit_text);
  end if;
  return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
    'text', 'Refunds ended ' || to_char(pr.cancel_by at time zone 'America/Los_Angeles',
      'Dy Mon FMDD, FMHH12:MI AM')
      || ', so your payment is not refunded. It still frees your spot.');
end;
$_$;

create or replace function practice_scheduling.cancel_practice_impl(p_practice uuid, p_actor uuid) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare pr public.practices; refunds jsonb;
begin
  perform public.set_actor(p_actor);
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
      refund_pct = case when status = 'confirmed'
        and (credit_cents > 0 or paid_via in ('stripe', 'membership', 'credit', 'credit_account')) then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;
