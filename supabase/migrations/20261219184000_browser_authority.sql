-- Authoritative cancellation quote for the browser. The database remains the only place with refund policy.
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
      'text', 'You booked this in TeamUp. Cancelling frees your spot. If you paid in TeamUp, ask a coach about a refund.');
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

revoke all on function public.cancellation_quote_for(uuid,uuid) from public, anon, authenticated;
create function public.my_cancellation_quote(p_signup uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.cancellation_quote_for(p_signup,auth.uid());
$$;

revoke all on function public.my_cancellation_quote(uuid) from public, anon;
grant execute on function public.my_cancellation_quote(uuid) to authenticated;

-- Keep the database cancellation result aligned with the browser quote for no-refund events.
create or replace function public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  perform public.set_actor(p_actor);
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit', 'credit_account') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'membership', 'credit', 'credit_account') and pr.refund_policy = 'none' then 0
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


-- Check the exact offer under the same booking locks used for cancellation.
create function public.cancel_signup_with_quote(p_signup uuid, p_actor uuid, p_quote jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.practices where id=(select practice_id from public.signups where id=p_signup) for update;
  perform 1 from public.signups where id=p_signup and user_id=p_actor for update;
  if not found then raise exception 'Signup not found.'; end if;
  if public.cancellation_quote_for(p_signup,p_actor) is distinct from p_quote then
    raise exception 'The cancellation details changed. Review the new quote and try again.';
  end if;
  return public.cancel_signup_db(p_signup,p_actor,false);
end;
$$;
revoke all on function public.cancel_signup_with_quote(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.cancel_signup_with_quote(uuid,uuid,jsonb) to service_role;
