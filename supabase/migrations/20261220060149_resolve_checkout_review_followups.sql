-- Match the quote and the specific Checkout before closing it, and repeat the check under the booking locks.
create function public.signup_cancellation_matches(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.signups s where s.id = p_signup and s.status::text = p_status
      and s.stripe_session_id is not distinct from p_session
      and (s.user_id = p_actor or exists (
        select 1 from public.profiles where id = p_actor and role = 'admin' and closed_at is null
      ))
      and (p_quote is null or (s.user_id = p_actor
        and public.cancellation_quote_for(p_signup, p_actor) = p_quote))
  );
$$;

create function public.cancel_signup_after_checkout_check(
  p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text, p_force_refund boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  perform 1 from public.signups where id = p_signup for update;
  if not public.signup_cancellation_matches(p_signup, p_actor, p_quote, p_session, p_status) then
    raise exception 'The cancellation details changed. Review the new quote and try again.';
  end if;
  return public.cancel_signup_db(p_signup, p_actor, p_force_refund);
end;
$$;

revoke all on function public.signup_cancellation_matches(uuid,uuid,jsonb,text,text),
  public.cancel_signup_after_checkout_check(uuid,uuid,jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.signup_cancellation_matches(uuid,uuid,jsonb,text,text),
  public.cancel_signup_after_checkout_check(uuid,uuid,jsonb,text,text,boolean) to service_role;

alter table public.signup_checkout_attempts add column refund_id text;

create function public.record_signup_checkout_refund(p_session text, p_refund text, p_state text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.merge_checkout_refund_state(p_refund, p_state);
  update public.signup_checkout_attempts set refund_id = p_refund
    where session_id = p_session and (refund_id is null or refund_id = p_refund);
end;
$$;
revoke all on function public.record_signup_checkout_refund(text,text,text) from public, anon, authenticated;
grant execute on function public.record_signup_checkout_refund(text,text,text) to service_role;

create or replace function public.save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text)
returns void language sql security definer set search_path = public as $$
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, status)
    select p_session, owner.id, (select p.id from public.plans p where p.id = p_plan for key share), 'processing'
    from (select id from public.profiles where id = p_user and closed_at is null for key share) owner
    on conflict (session_id) do nothing;
$$;

create or replace function public.finish_recurring_checkout(p_user uuid, p_attempt uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- An active subscription can arrive before Checkout creation stores the session ID.
  perform public.lock_member(p_user);
  if exists (
    select 1 from public.recurring_checkouts r join public.memberships m on m.user_id = r.user_id
    where r.id = p_attempt and r.user_id = p_user and r.stripe_session_id is null
      and m.checkout_attempt_id = p_attempt::text and m.stripe_subscription_id is not null
      and m.status in ('active','trialing')
  ) then return; end if;
  update public.membership_checkout_attempts set status = 'failed', updated_at = now()
    where user_id = p_user and attempt_id = p_attempt and status = 'processing' and refund_id is null;
  delete from public.recurring_checkouts where user_id = p_user and id = p_attempt;
end;
$$;

create or replace function public.link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_member(p_user);
  if exists (select 1 from public.recurring_checkouts where user_id = p_user and id = p_attempt) then
    update public.memberships set checkout_attempt_id = p_attempt::text
      where user_id = p_user and stripe_subscription_id = p_sub and status in ('active', 'trialing');
    if not found then return; end if;
    insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
      select stripe_session_id, user_id, plan_id, id, 'confirmed' from public.recurring_checkouts
      where user_id = p_user and id = p_attempt and stripe_session_id is not null
      on conflict (session_id) do update set attempt_id = excluded.attempt_id;
    update public.membership_checkout_attempts set status = 'confirmed', subscription_id = p_sub, updated_at = now()
      where user_id = p_user and attempt_id = p_attempt;
  end if;
end;
$$;

create or replace function public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) returns void
language plpgsql security definer set search_path = '' as $$
declare sub text;
begin
  perform public.lock_member(p_user);
  update public.recurring_checkouts set stripe_session_id = p_session
    where user_id = p_user and id = p_attempt and stripe_session_id is null;
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
    select p_session, rc.user_id, (select p.id from public.plans p where p.id = rc.plan_id for key share), rc.id, 'processing'
    from public.recurring_checkouts rc
    where rc.user_id = p_user and rc.id = p_attempt and rc.stripe_session_id = p_session
    on conflict (session_id) do update set attempt_id = excluded.attempt_id;

  select stripe_subscription_id into sub from public.memberships
    where user_id = p_user and checkout_attempt_id = p_attempt::text and status in ('active','trialing');
  if sub is not null and exists (
    select 1 from public.membership_checkout_attempts
    where session_id = p_session and user_id = p_user and attempt_id = p_attempt
  ) then
    perform public.link_subscription_checkout(p_user, p_attempt, sub);
    perform public.finish_recurring_checkout(p_user, p_attempt);
  end if;
end;
$$;

create or replace function public.cancellation_quote_for(p_signup uuid, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.signups; pr public.practices; pct int; left_cents int; credit_text text;
begin
  select * into s from public.signups where id = p_signup and user_id = p_user;
  if s.id is null then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', 'This spot was not found on your account.');
  end if;
  if s.status = 'cancelled' then return jsonb_build_object('status',s.status,'text','This spot is already cancelled.'); end if;
  if s.status <> 'confirmed' then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', case s.status
      when 'waitlist' then 'You will lose your place in line.'
      else 'You have not paid yet, so nothing is charged. Your spot goes to the next person.'
    end);
  end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.paid_via = 'teamup' then
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'You booked this in TeamUp. Cancelling frees your spot. If you paid in TeamUp, ask a coach about a refund.'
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
  if s.paid_via in ('credit', 'credit_account') then
    if pr.refund_policy = 'none' or now() > pr.cancel_by then
      return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0, 'text',
        case
          when s.paid_via = 'credit_account' then 'No account credit is returned. Cancelling still frees your spot.'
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
        else 'No account credit is returned. Cancelling still frees your spot.' end);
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
      else least(s.amount_cents * pct / 100, greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0)) end;
    credit_text := case when s.credit_cents * pct / 100 > 0 then ' '
      || public.fmt_money(s.credit_cents * pct / 100) || ' is returned to your account balance.' else '' end;
    return jsonb_build_object('status',s.status,'pct',pct,'amount_cents',left_cents,'credit_cents',s.credit_cents * pct / 100,
      'text', (case when left_cents > 0 then case when pct=100 then 'Your ' || public.fmt_money(left_cents) || ' is refunded to your card.'
        else 'You get ' || pct || '% back (' || public.fmt_money(left_cents) || ').' end
        else 'No further card refund is due.' end) || credit_text);
  end if;
  return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
    'text', 'Refunds ended ' || to_char(pr.cancel_by at time zone 'America/Los_Angeles',
      'Dy Mon FMDD, FMHH12:MI AM')
      || ', so your payment is not refunded. It still frees your spot.');
end;
$$;

create or replace function public.checkout_status(p_kind text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); s public.signups; pp public.pack_purchases; pay public.payments;
  attempt public.recurring_checkouts; a public.membership_checkout_attempts;
  m public.memberships; rejected public.rejected_pack_checkouts; refunded_cents int; practice_refund text;
begin
  if uid is null then return jsonb_build_object('status', 'signed_out'); end if;
  if p_ref is null or char_length(p_ref) > 256 then return jsonb_build_object('status', 'unknown'); end if;
  if p_kind = 'practice' then
    select s0.* into s from public.signups s0
      left join public.signup_checkout_attempts ca on ca.signup_id = s0.id and ca.session_id = p_ref
      where s0.user_id = uid and (s0.id::text = p_ref or s0.stripe_session_id = p_ref or ca.session_id is not null) limit 1;
    if s.id is null then return jsonb_build_object('status', 'unknown'); end if;
    if s.id::text <> p_ref then
      select * into pay from public.payments where signup_id = s.id and checkout_session_id = p_ref and kind = 'drop_in'
        order by created_at desc limit 1;
      select state.state into practice_refund
        from public.signup_checkout_attempts ca join public.checkout_refund_states state on state.refund_id = ca.refund_id
        where ca.session_id = p_ref;
      if practice_refund in ('failed','canceled') then
        return jsonb_build_object('status', 'refund_failed');
      end if;
      if pay.id is null or practice_refund in ('pending','requires_action') then
        return jsonb_build_object('status', 'processing');
      end if;
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status', 'refund_failed'); end if;
      refunded_cents := greatest(public.refunded_so_far(pay.stripe_id), 0);
      if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
        'full', refunded_cents >= pay.amount_cents); end if;
      if s.status = 'confirmed' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
      end if;
      if s.status = 'cancelled' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'failed');
      end if;
      if exists (select 1 from public.refund_failures where payment_id = pay.id or payment_intent = pay.stripe_id) then
        return jsonb_build_object('status', 'failed');
      end if;
      return jsonb_build_object('status', 'processing');
    end if;
    if s.status = 'confirmed' and s.owed_since is null
        and (s.added_by is null or s.stripe_payment_intent is not null) then
      return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
    end if;
    select greatest(-coalesce(sum(p.amount_cents), 0), 0) into refunded_cents from public.payments p
      where p.signup_id = s.id and p.kind = 'refund'
        and (s.stripe_payment_intent is null or p.refund_for = s.stripe_payment_intent);
    if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
      'full', refunded_cents >= s.amount_cents); end if;
    if s.status = 'cancelled' then return jsonb_build_object('status', 'failed'); end if;
    return jsonb_build_object('status', 'processing');
  elsif p_kind = 'pack' then
    select r.* into rejected from public.rejected_pack_checkouts r join public.pack_purchases p on p.id=r.purchase_id
      where p.user_id=uid and r.session_id=p_ref;
    if found then
      if rejected.refund_state in ('failed','canceled') or exists
        (select 1 from public.refund_failures where refund_id=rejected.refund_id)
      then return jsonb_build_object('status','refund_failed'); end if;
      return jsonb_build_object('status',case when rejected.refund_state='succeeded' then 'refunded' else 'processing' end);
    end if;
    select * into pp from public.pack_purchases where user_id=uid and (stripe_session_id=p_ref or id::text=p_ref);
    if pp.id is null then return jsonb_build_object('status','unknown'); end if;
    -- A legacy purchase-only link cannot identify which session paid or was refunded.
    if pp.id::text=p_ref then return jsonb_build_object('status','unknown'); end if;
    if pp.status='paid' then return jsonb_build_object('status','confirmed'); end if;
    if pp.status='refunded' then
      select * into pay from public.payments where stripe_id = pp.payment_intent and kind = 'pack';
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status','refund_failed'); end if;
      return jsonb_build_object('status','refunded');
    end if;
    return jsonb_build_object('status','processing');
  elsif p_kind = 'membership' then
    select * into a from public.membership_checkout_attempts where user_id = uid
      and (session_id = p_ref or attempt_id::text = p_ref) limit 1;
    select * into pay from public.payments where kind = 'membership' and user_id = uid
      and (checkout_session_id = coalesce(a.session_id, p_ref) or checkout_subscription_id = a.subscription_id) order by created_at limit 1;
    if a.refund_state in ('failed','canceled') or exists (
      select 1 from public.refund_failures where refund_id = a.refund_id
    ) then return jsonb_build_object('status', 'refund_failed'); end if;
    if pay.id is not null then
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status','refund_failed'); end if;
      refunded_cents := public.refunded_so_far(pay.stripe_id);
      if refunded_cents > 0 then return jsonb_build_object('status',case when refunded_cents>=pay.amount_cents then 'refunded' else 'partially_refunded' end); end if;
      return jsonb_build_object('status', 'confirmed');
    end if;
    if a.session_id is not null then
      return jsonb_build_object('status', a.status);
    end if;
    select * into attempt from public.recurring_checkouts where id::text = p_ref and user_id = uid;
    if attempt.id is not null then
      select * into a from public.membership_checkout_attempts where session_id = attempt.stripe_session_id and user_id = uid;
      return jsonb_build_object('status', coalesce(a.status, 'processing'));
    end if;
    select * into m from public.memberships where user_id = uid and checkout_attempt_id = p_ref;
    if m.user_id is not null and m.status in ('active', 'trialing') then return jsonb_build_object('status', 'confirmed'); end if;
  end if;
  return jsonb_build_object('status', 'unknown');
end;
$$;

create or replace function public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text,
  p_intent text, p_amount int, p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session) where stripe_id = p_intent;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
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
                               payment_intent, checkout_session_id)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent, p_session)
  on conflict (stripe_id) do update set checkout_session_id = coalesce(public.payments.checkout_session_id, excluded.checkout_session_id);
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

create or replace function public.my_owed() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', s.id, 'practice_id', s.practice_id,
                                               'label', public.owed_label(s.id), 'amount', s.amount_cents,
                                               'starts_at', pr.starts_at, 'owed_since', s.owed_since,
                                               'stripe_session_id', s.stripe_session_id)
                            order by pr.starts_at), '[]'::jsonb)
  from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = auth.uid() and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
$$;
