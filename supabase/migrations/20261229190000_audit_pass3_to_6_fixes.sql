-- Audit Passes 3-6 fixes:
-- 1. pause_stripe_target: return a deterministic revision token of the member's pauses so
--    pause -> remove -> re-pause within 24h gets a fresh Stripe idempotency key.
-- 2. Lock-order alignment across take_event_shift, coach_end_pause, reserve_coach_charge,
--    and coach_add_player to eliminate AB/BA deadlocks.
-- 3. Idempotent Stripe dispute logging (log_stripe_dispute) so webhook retries don't duplicate
--    activity_log entries.
-- 4. record_refund_failed: recognize orphan tournament refund failures (pay.id is null).
-- 5. coach_set_monthly_focus: allow coaches (is_staff) alongside admins.
-- 6. my_data: include membership_pauses in personal data export.

create or replace function public.pause_stripe_target(p_user uuid) returns jsonb
  language sql stable security definer
  set search_path to 'public'
  as $$
  select jsonb_build_object(
    'subscription', m.stripe_subscription_id,
    'days', coalesce((
      select sum(shift_days) from public.membership_pauses
      where user_id = p_user and stripe_subscription_id = m.stripe_subscription_id
    ), 0)::int,
    'rev', md5(coalesce((
      select string_agg(
        id::text || ':' || shift_days::text || ':' || coalesce(extract(epoch from removed_at)::bigint::text, ''),
        ',' order by id
      )
      from public.membership_pauses
      where user_id = p_user and stripe_subscription_id = m.stripe_subscription_id
    ), ''))
  )
  from public.memberships m where m.user_id = p_user;
$$;

create or replace function public.take_event_shift(p_shift uuid, p_take boolean) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare me uuid := auth.uid(); v_event uuid; s public.event_shifts; e public.club_events;
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in to take a shift.';
  end if;
  perform public.require_feature('club_events', 'Club events');
  select event_id into v_event from public.event_shifts where id = p_shift;
  if not found then raise exception 'That shift is gone. Reload the page.'; end if;
  select * into e from public.club_events where id = v_event for share;
  if not found then raise exception 'That event is gone. Reload the page.'; end if;
  select * into s from public.event_shifts where id = p_shift and event_id = v_event for update;
  if not found then raise exception 'That shift is gone. Reload the page.'; end if;
  if e.ends_at <= now() then raise exception 'That event is over.'; end if;
  if not coalesce(p_take, false) then
    delete from public.event_shift_people where shift_id = s.id and user_id = me;
    return;
  end if;
  if e.cancelled_at is not null then raise exception 'That event is cancelled.'; end if;
  if exists (select 1 from public.event_shift_people where shift_id = s.id and user_id = me) then return; end if;
  if (select count(*) from public.event_shift_people where shift_id = s.id) >= s.slots then
    raise exception 'That shift is full.';
  end if;
  insert into public.event_shift_people (shift_id, user_id) values (s.id, me);
  insert into public.event_rsvps (event_id, user_id) values (e.id, me) on conflict do nothing;
end;
$$;

create or replace function public.coach_end_pause(p_pause uuid) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_user uuid;
  pz public.membership_pauses;
  today date := (now() at time zone 'America/Los_Angeles')::date;
  days int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into v_user from public.membership_pauses where id = p_pause and removed_at is null;
  if not found then raise exception 'Pause not found.'; end if;
  perform public.lock_member(v_user);
  perform 1 from public.memberships where user_id = v_user for update;
  select * into pz from public.membership_pauses
    where id = p_pause and user_id = v_user and removed_at is null for update;
  if not found then raise exception 'Pause not found.'; end if;
  if pz.ends_on < today then raise exception 'That pause is already over.'; end if;
  if pz.starts_on >= today then
    days := 0;
    update public.membership_pauses set removed_at = now(), shift_days = 0 where id = pz.id;
  else
    days := today - pz.starts_on;
    update public.membership_pauses set ends_on = today - 1, shift_days = days where id = pz.id;
  end if;
  perform public.shift_membership_end(pz.user_id, days - pz.shift_days);
  perform public.log_action(auth.uid(), 'membership_pause', pz.user_id, null,
    case when days = 0 then 'Removed the pause on ' else 'Ended early the pause on ' end
      || public.person_name(pz.user_id)
      || '''s membership (' || to_char(pz.starts_on, 'FMMon FMDD') || '–' || to_char(pz.ends_on, 'FMMon FMDD') || ')');
  return jsonb_build_object('id', pz.id, 'shift_days', days, 'stripe_subscription_id', pz.stripe_subscription_id);
end;
$$;

create or replace function public.reserve_coach_charge(
  p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text
) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_user uuid;
  t jsonb;
  credit jsonb;
  a public.coach_charge_attempts;
  attempt_id uuid := gen_random_uuid();
begin
  -- Match reserve_booking_checkout lock order: profiles FOR SHARE before signups FOR UPDATE.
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
    'description', 'SF Tsunami: ' || (t->>'label') || ' (added by a coach)',
    'metadata', jsonb_build_object('signup_id', p_signup, 'user_id', t->>'user_id', 'coach_attempt', attempt_id),
    'expand', jsonb_build_array('latest_charge'))
    || case when coalesce(t->>'email', '') <> '' then jsonb_build_object('receipt_email', t->>'email')
            else '{}'::jsonb end)
  returning * into a;
  return jsonb_build_object('attempt', to_jsonb(a), 'expired', false);
end;
$$;

create or replace function public.coach_add_player(
  p_practice uuid, p_user uuid, p_role text, p_how text default 'owe'::text
) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $_$
declare pr public.practices; p public.profiles; st public.settings; s public.signups; price jsonb; via text;
        amt int := 0; owed boolean := false; code uuid; credit uuid;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_how not in ('owe', 'manual', 'waive') then raise exception 'Pick owe, paid another way or no charge.'; end if;
  if p_how <> 'owe' and not public.is_admin() then
    raise exception 'Only an admin can mark this paid or free. Add them as owing and an admin can sort it out.';
  end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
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

  if s.id is not null then
    -- On the waitlist, or holding a spot to pay for: this replaces that.
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt,
        credit_id = credit, hold_expires_at = null, owed_since = case when owed then now() end,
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

create or replace function public.log_stripe_dispute(
  p_action text, p_dispute_id text, p_summary text, p_details jsonb
) returns boolean
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('stripe_dispute:' || coalesce(p_action, '') || ':'
    || coalesce(p_dispute_id, ''), 0));
  if exists (
    select 1 from public.activity_log
    where action = p_action and details ->> 'dispute_id' = p_dispute_id
  ) then
    return false;
  end if;
  perform public.log_action(null, p_action, null, null, p_summary, p_details);
  return true;
end;
$$;

revoke all on function public.log_stripe_dispute(text, text, text, jsonb) from public;
grant all on function public.log_stripe_dispute(text, text, text, jsonb) to service_role;

create or replace function public.record_refund_failed(
  p_refund text, p_intent text, p_amount integer, p_reason text, p_meta jsonb
) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  pay public.payments;
  pack public.pack_purchases;
  back int;
  unposted_cancellation boolean;
  unposted_coach boolean;
begin
  select * into pay from public.payments p
    where p.kind <> 'refund' and (p.stripe_id = p_intent or p.payment_intent = p_intent
      or p.stripe_id = (select r.refund_for from public.payments r where r.stripe_id = p_refund and r.kind = 'refund'))
    order by p.created_at limit 1;

  if pay.id is null then
    if not (coalesce(p_meta, '{}') ?| array['signup_id', 'payment_id', 'pack_purchase_id', 'tournament_payment_id']
            or coalesce(p_meta ->> 'kind', '') in ('membership_once', 'pack', 'tournament')) then
      return jsonb_build_object('known', false);
    end if;
    insert into public.refund_failures (refund_id, payment_intent, amount_cents, reason)
      values (p_refund, p_intent, p_amount, p_reason) on conflict (refund_id) do nothing;
    if not found then return jsonb_build_object('known', true, 'already', true); end if;
    perform public.log_action(null, 'refund_failed', null, null,
      'A ' || public.fmt_money(p_amount) || ' refund failed: ' || public.refund_failed_why(p_reason),
      jsonb_build_object('refund', p_refund, 'amount', p_amount, 'reason', p_reason));
    return jsonb_build_object('known', true, 'already', false);
  end if;

  if pay.kind = 'pack' then
    select * into pack from public.pack_purchases where payment_intent = pay.stripe_id for update;
  end if;
  perform 1 from public.payments where id = pay.id for no key update;

  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    return jsonb_build_object('known', true, 'already', true);
  end if;

  select exists (
    select 1 from public.signups s where s.id = pay.signup_id and s.status = 'cancelled'
      and s.stripe_payment_intent = pay.stripe_id and s.refund_owed_cents > 0
      and (s.pending_cancellation_refund_id = p_refund or p_meta ->> 'signup_id' = s.id::text)
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_cancellation;

  select exists (
    select 1 from public.coach_refund_attempts a
    where a.payment_id = pay.id and a.status in ('reserved', 'pending', 'failed')
      and (a.stripe_refund_id = p_refund or a.request_id = p_meta ->> 'request_id')
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_coach;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
      on conflict (stripe_id) do nothing;
  end if;

  back := least(public.refunded_so_far(pay.stripe_id)
    + case when unposted_cancellation or unposted_coach then abs(p_amount) else 0 end, pay.amount_cents);
  insert into public.refund_failures (refund_id, payment_id, payment_intent, amount_cents, reason, back_cents)
    values (p_refund, pay.id, p_intent, p_amount, p_reason, case when pack.status is distinct from 'paid' then back end)
    on conflict (refund_id) do nothing;
  if not found then return jsonb_build_object('known', true, 'already', true); end if;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund failed: ' || pay.description, abs(p_amount),
              p_refund || '-failed', pay.stripe_id);
  end if;

  update public.coach_refund_attempts
    set status = 'failed',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        error_message = left(coalesce(p_reason, 'failed'), 300),
        updated_at = now()
    where payment_id = pay.id
      and (stripe_refund_id = p_refund or request_id = p_meta ->> 'request_id')
      and status in ('reserved', 'pending', 'succeeded');

  update public.signups set refunded_at = null, refund_id = null, refund_status = 'failed',
    pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
    where id = pay.signup_id and stripe_payment_intent = pay.stripe_id
      and (refunded_at is not null or (status = 'cancelled' and refund_owed_cents > 0))
      and public.refunded_so_far(pay.stripe_id) < coalesce(refund_owed_cents, amount_cents);

  if pack.status = 'paid' then
    perform public.release_failed_pack_refund(pack.id, p_meta ->> 'pack_refund_key');
  elsif pack.stripe_refund_id = p_refund then
    update public.pack_purchases set refund_cents = greatest(refund_cents - p_amount, 0), stripe_refund_id = null
      where id = pack.id;
  end if;

  perform public.log_action(null, 'refund_failed', pay.user_id,
    (select practice_id from public.signups where id = pay.signup_id),
    public.fmt_money(p_amount) || ' refund to ' || public.person_name(pay.user_id) || ' failed: '
      || public.refund_failed_why(p_reason) || ' (' || pay.description || ')',
    jsonb_build_object('payment_id', pay.id, 'refund', p_refund, 'amount', p_amount, 'reason', p_reason));
  return jsonb_build_object('known', true, 'already', false);
end;
$$;

create or replace function public.coach_set_monthly_focus(p_month date, p_focus text) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare first date := date_trunc('month', p_month)::date; words text := btrim(coalesce(p_focus, ''));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if first is null then raise exception 'Pick a month.'; end if;
  if char_length(words) > 200 then raise exception 'Keep the focus to 200 characters.'; end if;
  if words = '' then
    delete from public.monthly_focus where month = first;
  else
    insert into public.monthly_focus (month, focus) values (first, words)
      on conflict (month) do update set focus = excluded.focus;
  end if;
  perform public.log_action(auth.uid(), 'monthly_focus', null, null,
    case when words = '' then 'Cleared the focus for ' else 'Set the focus for ' end
      || to_char(first, 'FMMonth YYYY'));
end;
$$;

create or replace function public.my_data() returns jsonb
  language plpgsql stable security definer
  set search_path to 'public', 'usawp'
  as $_$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'about', 'Everything the SF Tsunami practice signup app holds about you, as of '
             || to_char(now() at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY "at" FMHH12:MI AM')
             || ' Pacific time. '
             || 'Amounts are in cents: 1500 is $15.00. It leaves out coaches'' notes on your profile '
             || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
             || 'To ask about those, email secretary@tsunamipolo.org.',
    'profile', (select to_jsonb(p) - 'id' - 'tier_id' - 'discount_code_id' - 'stripe_customer_id'
                       || jsonb_build_object('tier', (select t.name from public.tiers t where t.id = p.tier_id),
                                             'discount_code', (select d.code from public.discount_codes d
                                                               where d.id = p.discount_code_id),
                                             'has_stripe_billing_account', p.stripe_customer_id is not null)
                from public.profiles p where p.id = me),
    'signups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'session', coalesce(nullif(pr.name, ''), pr.title), 'kind', pr.kind, 'starts_at', pr.starts_at,
               'place', pr.address, 'session_cancelled', pr.cancelled, 'role', s.role, 'status', s.status,
               'paid_with', s.paid_via, 'amount_cents', s.amount_cents, 'signed_up_at', s.created_at,
               'cancelled_at', s.cancelled_at, 'late_cancel', s.late_cancel, 'refund_percent', s.refund_pct,
               'refunded_at', s.refunded_at, 'no_show', s.no_show, 'from_teamup', s.from_teamup)
             order by pr.starts_at desc)
      from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = me), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object('plan', pl.name, 'status', m.status, 'source', m.source,
                                          'runs_until', m.current_period_end,
                                          'renews', m.stripe_subscription_id is not null and not m.cancel_at_period_end,
                                          'note', m.note))
      from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = me), '[]'::jsonb),
    'membership_pauses', coalesce((
      select jsonb_agg(jsonb_build_object('starts_on', z.starts_on, 'ends_on', z.ends_on, 'shift_days', z.shift_days,
                                          'note', z.note, 'removed_at', z.removed_at)
             order by z.starts_on desc, z.id)
      from public.membership_pauses z where z.user_id = me), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('date', py.created_at, 'description', py.description, 'kind', py.kind,
                                          'amount_cents', py.amount_cents, 'receipt_number', py.receipt_no,
                                          'receipt_url', py.receipt_url, 'refund_of', py.refund_for)
             order by py.created_at desc)
      from public.payments py where py.user_id = me), '[]'::jsonb),
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('for', c.kinds, 'granted', c.granted, 'left', public.credits_left(c.id),
                                          'last_day', c.expires_on, 'note', c.note, 'source', c.source,
                                          'given_at', c.created_at)
             order by c.created_at desc)
      from public.credits c where c.user_id = me), '[]'::jsonb),
    'agreements_accepted', coalesce((
      select jsonb_agg(jsonb_build_object('agreement', a.title, 'version', a.version, 'accepted_at', aa.accepted_at)
             order by aa.accepted_at)
      from public.agreement_acceptances aa join public.agreements a on a.id = aa.agreement_id
      where aa.user_id = me), '[]'::jsonb),
    'discount_codes_used', coalesce((
      select jsonb_agg(jsonb_build_object('code', d.code, 'amount_off_cents', u.amount_off_cents,
                                          'used_at', u.created_at)
             order by u.created_at)
      from public.discount_uses u join public.discount_codes d on d.id = u.code_id where u.user_id = me), '[]'::jsonb),
    'emails', coalesce((
      select jsonb_agg(jsonb_build_object('subject', e.subject, 'body', e.body, 'to', e.to_email,
                                          'queued_at', e.created_at, 'sent_at', e.sent_at)
             order by e.created_at desc)
      from public.email_outbox e where e.user_id = me), '[]'::jsonb),
    'teamup_history', public.my_teamup_history(),
    'account_credit', public.my_account_credit(),
    'tournaments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on, 'answer', tp.answer,
        'position', tp.role, 'place', tp.status, 'cap', tp.cap, 'said_in_at', tp.said_in_at,
        'team', case when t.teams_published_at is not null then tp.team end) order by t.starts_on, t.id)
      from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
      where tp.user_id = me), '[]'::jsonb),
    'club_records', public.my_club_records(),
    'usa_water_polo', jsonb_build_object(
      'status', (select p.usaw_status from public.profiles p where p.id = me),
      'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = me),
      'answers', coalesce((
        select jsonb_agg(jsonb_build_object('member_number', a.member_number, 'answer', a.answer,
                                            'answered_at', a.answered_at) order by a.answered_at, a.member_number)
        from usawp.answers a where a.profile_id = me), '[]'::jsonb),
      'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                    from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = me and b.kind = 'usa_water_polo' and x.on_trial is not null
                    order by b.version desc limit 1)),
    'skills', jsonb_build_object(
      'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
        from public.player_skill_status st where st.user_id = me), '{}'::jsonb),
      'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )) from public.player_skill_notes n where n.player_id = me), '{}'::jsonb))
  );
end;
$_$;
