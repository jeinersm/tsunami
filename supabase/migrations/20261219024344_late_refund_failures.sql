-- Refunds that Stripe accepts and that fail later.
--
-- Stripe can accept a refund, even report it as succeeded, and take it back up to 30 days later because the card was
-- cancelled or the bank refused it; or someone can cancel it in the Stripe dashboard. The money is then in the club's
-- Stripe balance again, but the app went on saying the player had it. Now stripe-webhook tells record_refund_failed, which:
--   - adds a line to payments that cancels the refund's own line, dated when it failed. Stripe's balance shows the same
--     two entries, and the month the refund was made in keeps its total;
--   - takes "refunded" off the signup or the pack it was for;
--   - keeps the failure in refund_failures, so it is undone once however often Stripe says so, and shows in coach_problems().
--
-- Nothing is sent to the card again by itself: the card is usually gone, so the hourly retry would fail for ever. An admin
-- refunds it from Payments, as account credit or to the card. A refunded pack's sessions stay off; only the card share that
-- came back can be given again. A pack refund that had not finished is called off, and the player keeps the sessions.

create table public.refund_failures (
  refund_id text primary key,                  -- Stripe's re_... id
  payment_id uuid references public.payments (id) on delete set null,   -- null: the app never recorded the payment
  payment_intent text,
  amount_cents int not null,
  reason text not null,                        -- Stripe's failure_reason
  -- What the app thought was back with the player, this refund included: the payment is settled once refunds and credit
  -- reach it again. Null when nothing is owed, because the player still has the pack the refund was for.
  back_cents int,
  failed_at timestamptz not null default clock_timestamp()
);
create index refund_failures_payment_idx on public.refund_failures (payment_id);
alter table public.refund_failures enable row level security;   -- no policies: coaches see it through coach_problems()
revoke all on public.refund_failures from anon, authenticated;

-- How much of a payment failed refunds still owe the player.
create function public.refund_failed_left(p_payment uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(coalesce((select max(f.back_cents) from public.refund_failures f where f.payment_id = p.id), 0)
                  - public.refunded_so_far(p.stripe_id), 0)
  from public.payments p where p.id = p_payment;
$$;

create function public.refund_failed_why(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case p_reason
    when 'expired_or_canceled_card' then 'the card has expired or was canceled'
    when 'lost_or_stolen_card' then 'the card was lost or stolen'
    when 'declined' then 'the bank declined it'
    when 'insufficient_funds' then 'the club''s Stripe balance stayed too low to pay it'
    when 'charge_for_pending_refund_disputed' then 'they disputed the payment with their bank'
    when 'merchant_request' then 'it was canceled in Stripe'
    when 'canceled' then 'it was canceled in Stripe'
    else 'the bank did not say why' end;
$$;

-- stripe-webhook, and refund-payment when it finds a pack refund that failed. Safe to repeat, and to run before or while
-- the refund itself is being recorded. p_meta is the refund's metadata in Stripe.
create function public.record_refund_failed(p_refund text, p_intent text, p_amount int, p_reason text, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare pay public.payments; pack public.pack_purchases; back int;
begin
  select * into pay from public.payments p
    where p.kind <> 'refund' and (p.stripe_id = p_intent or p.payment_intent = p_intent
      or p.stripe_id = (select r.refund_for from public.payments r where r.stripe_id = p_refund and r.kind = 'refund'))
    order by p.created_at limit 1;

  if pay.id is null then
    -- TeamUp's refunds, until the switch: the same Stripe account, and nothing to do with this app.
    if not (coalesce(p_meta, '{}') ?| array['signup_id', 'payment_id', 'pack_purchase_id']
            or coalesce(p_meta ->> 'kind', '') in ('membership_once', 'pack')) then
      return jsonb_build_object('known', false);
    end if;
    -- This app made the refund but never recorded the payment: a membership or a pack it turned down.
    insert into public.refund_failures (refund_id, payment_intent, amount_cents, reason)
      values (p_refund, p_intent, p_amount, p_reason) on conflict (refund_id) do nothing;
    if not found then return jsonb_build_object('known', true, 'already', true); end if;
    perform public.log_action(null, 'refund_failed', null, null,
      'A ' || public.fmt_money(p_amount) || ' refund failed: ' || public.refund_failed_why(p_reason),
      jsonb_build_object('refund', p_refund, 'amount', p_amount, 'reason', p_reason));
    return jsonb_build_object('known', true, 'already', false);
  end if;

  -- The pack's row, then the payment's, as the pack refund functions do, so they never wait on each other. The payment's
  -- lock makes other refunds of it wait, but not rows that only refer to it.
  if pay.kind = 'pack' then
    select * into pack from public.pack_purchases where payment_intent = pay.stripe_id for update;
  end if;
  perform 1 from public.payments where id = pay.id for no key update;

  -- The refund's own line, if the app had not recorded it yet. From here on, recording it late adds nothing.
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  back := least(public.refunded_so_far(pay.stripe_id), pay.amount_cents);
  insert into public.refund_failures (refund_id, payment_id, payment_intent, amount_cents, reason, back_cents)
    values (p_refund, pay.id, p_intent, p_amount, p_reason, case when pack.status is distinct from 'paid' then back end)
    on conflict (refund_id) do nothing;
  if not found then return jsonb_build_object('known', true, 'already', true); end if;

  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund failed: ' || pay.description, abs(p_amount), p_refund || '-failed', pay.stripe_id);

  update public.signups set refunded_at = null, refund_id = null, refund_status = 'failed'
    where id = pay.signup_id and stripe_payment_intent = pay.stripe_id and refunded_at is not null
      and public.refunded_so_far(pay.stripe_id) < coalesce(refund_owed_cents, amount_cents);

  if pack.status = 'paid' then
    perform public.release_failed_pack_refund(pack.id, p_meta ->> 'pack_refund_key');   -- if this refund was the one in progress
  elsif pack.stripe_refund_id = p_refund then
    update public.pack_purchases set refund_cents = greatest(refund_cents - p_amount, 0), stripe_refund_id = null where id = pack.id;
  end if;

  perform public.log_action(null, 'refund_failed', pay.user_id, (select practice_id from public.signups where id = pay.signup_id),
    public.fmt_money(p_amount) || ' refund to ' || public.person_name(pay.user_id) || ' failed: '
      || public.refund_failed_why(p_reason) || ' (' || pay.description || ')',
    jsonb_build_object('payment_id', pay.id, 'refund', p_refund, 'amount', p_amount, 'reason', p_reason));
  return jsonb_build_object('known', true, 'already', false);
end;
$$;

-- As in 003, with the payment line first, then the signup only if the refund has not failed since. Recording a refund and
-- undoing it then take their locks in the same order, and whichever comes second sees the other.
create or replace function public.record_refund(p_signup uuid, p_refund text, p_amount int, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.signups; d text;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    select description into d from public.payments where stripe_id = s.stripe_payment_intent;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (s.user_id, s.id, 'refund', 'Refund: ' || coalesce(d, 'practice'), -abs(p_amount), p_refund, s.stripe_payment_intent)
      on conflict (stripe_id) do nothing;
    if not exists (select 1 from public.refund_failures where refund_id = p_refund) then
      update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded' where id = p_signup;
    end if;
  else
    update public.signups set refund_status = 'failed' where id = p_signup;
  end if;
end;
$$;

-- As in 004, except that a refund which has failed since is an error: refund-payment would otherwise tell the admin that
-- the money went back, and record_pack_refund would take the sessions.
create or replace function public.record_payment_refund(p_payment uuid, p_refund text, p_amount int) returns void
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description, -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    raise exception 'This refund failed in Stripe, so the money did not go back.';
  end if;
  if pay.kind = 'drop_in' and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = pay.stripe_id;
  end if;
end;
$$;

-- As in 20261219011538, without the signups whose refund failed after they cancelled: those wait for an admin.
create or replace function public.refunds_due(p_signup uuid default null)
returns table (signup_id uuid, payment_intent text, amount_cents int, failed boolean, cancelled_at timestamptz, tries int)
language sql stable security definer set search_path = '' as $$
  select s.id, s.stripe_payment_intent, s.refund_owed_cents - r.back, coalesce(s.refund_status = 'failed', false), s.cancelled_at, s.refund_tries
  from public.signups s cross join lateral (select public.refunded_so_far(s.stripe_payment_intent) as back) r
  where s.status = 'cancelled' and s.refunded_at is null and s.refund_owed_cents > r.back
    and (p_signup is null or s.id = p_signup)
    and not exists (select 1 from public.payments p join public.refund_failures f on f.payment_id = p.id
                    where p.stripe_id = s.stripe_payment_intent and f.failed_at >= s.cancelled_at)
  order by 4, 5;
$$;

-- The next three, as in 20261218022245, let an admin give back what a failed refund still owes for a pack that has been
-- refunded. Until then a pack is refunded as a whole, with its sessions.
create or replace function public.coach_refund_as_credit(p_payment uuid, p_cents int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare pay public.payments; lft int; bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id) else pay.amount_cents - public.refunded_so_far(pay.stripe_id) end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.user_id is null then raise exception 'This payment has no account to credit.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_cents > lft then raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00'); end if;
  perform public.lock_account_credit(pay.user_id);
  insert into public.account_credit (user_id, cents, reason, note, payment_id, signup_id, created_by)
    values (pay.user_id, p_cents, 'refund', coalesce(n, 'Refund as credit: ' || pay.description), pay.id, pay.signup_id, auth.uid());
  bal := public.account_balance(pay.user_id);
  perform public.log_action(auth.uid(), 'account_credit', pay.user_id, null,
    'Refunded $' || to_char(p_cents / 100.0, 'FM999990.00') || ' of "' || pay.description || '" as account credit for '
      || public.person_name(pay.user_id));
  return bal;
end;
$$;

create or replace function public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments; lft int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id) else pay.amount_cents - public.refunded_so_far(pay.stripe_id) end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > lft then raise exception 'Only $% of this payment is left to refund.', to_char(lft / 100.0, 'FM999990.00'); end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', lft - p_amount);
end;
$$;

create or replace function public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pid uuid; q jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select pp.id into pid from public.pack_purchases pp
  where (p_credit is not null and pp.credit_id = p_credit)
     or (p_payment is not null and pp.payment_intent = (select stripe_id from public.payments where id = p_payment and kind = 'pack'))
  order by pp.created_at desc limit 1;
  if pid is null then raise exception 'That is not a bootcamp pack bought here.'; end if;
  q := public.pack_refund_quote(pid);
  return q || jsonb_build_object('failed_cents', coalesce(public.refund_failed_left((q ->> 'payment_id')::uuid), 0));
end;
$$;

-- The problems list, as in 20261219011538, plus the refunds that failed later.
create or replace function public.coach_problems() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb := '[]'::jsonb; mc public.money_checks; n int; last_ok timestamptz; j record;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;

  select * into mc from public.money_checks order by id desc limit 1;
  if mc.id is null then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_never',
      'message', 'The money check has not run yet. Run it from Reports, or wait for tonight''s.');
  else
    if mc.ran_at < now() - interval '36 hours' then
      out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_stale',
        'message', 'The nightly money check has not run since ' || public.fmt_when(mc.ran_at) || '.');
    end if;
    out := out || coalesce((select jsonb_agg(p || jsonb_build_object('level', 'bad'))
                            from jsonb_array_elements(mc.problems) p
                            where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = p ->> 'stripe_id')), '[]'::jsonb);
  end if;

  select count(*) into n from public.signups where status = 'pending' and hold_expires_at < now() - interval '20 minutes';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'stuck_holds', 'count', n,
      'message', n || case when n = 1 then ' unpaid hold should have' else ' unpaid holds should have' end
        || ' been released by now, so those spots look taken. The hold timer may have stopped.');
  end if;

  if to_regclass('cron.job_run_details') is not null then
    for j in execute $q$
      select jb.jobname, count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '2 days') as failed,
             max(d.end_time) filter (where d.status = 'succeeded') as last_ok
      from cron.job jb left join cron.job_run_details d on d.jobid = jb.jobid group by jb.jobname $q$
    loop
      if j.failed > 0 then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'job_failed', 'count', j.failed,
          'message', 'The scheduled job "' || j.jobname || '" failed ' || j.failed || ' time' || case when j.failed = 1 then '' else 's' end
            || ' in the last 2 days.');
      end if;
      if j.jobname = 'expire-holds' and (j.last_ok is null or j.last_ok < now() - interval '20 minutes') then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'hold_timer_stopped',
          'message', 'The hold timer has not run since ' || coalesce(public.fmt_when(j.last_ok), 'it was set up') || '.');
      end if;
    end loop;
  end if;

  -- What is still owed, whatever the last attempt said. A refund gets 2 hours, so at least one hourly retry, first.
  select count(*) into n from public.refunds_due() d where d.failed or d.cancelled_at < now() - interval '2 hours';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' refund has' else ' refunds have' end
        || ' not gone through. Refunds are tried again every hour. See Practices.');
  end if;

  -- Refunds Stripe accepted that failed later: one entry per payment, for what is still missing, until it is given back or
  -- someone marks the entry as looked at (which covers the payment's earlier failures too).
  for j in
    select distinct on (coalesce(f.payment_id::text, f.refund_id))
      f.refund_id, f.payment_intent, f.reason, p.id as payment_id, p.description, p.user_id, f.back_cents is null as has_pack,
      least(sum(f.amount_cents) over (partition by coalesce(f.payment_id::text, f.refund_id)),
            case when f.back_cents is not null then public.refund_failed_left(p.id) end)::int as cents
    from public.refund_failures f left join public.payments p on p.id = f.payment_id
    where not exists (select 1 from public.refund_failures l join public.money_check_reviewed v on v.stripe_id = l.refund_id
                      where l.refund_id = f.refund_id or (l.payment_id = f.payment_id and l.failed_at >= f.failed_at))
      and (p.id is null or public.refund_failed_left(p.id) > 0
           or (f.back_cents is null and exists (select 1 from public.pack_purchases where payment_intent = p.stripe_id and status = 'paid')))
    order by coalesce(f.payment_id::text, f.refund_id), f.failed_at desc
  loop
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_returned', 'stripe_id', j.refund_id, 'payment_intent', j.payment_intent,
      'message', case when j.payment_id is null then 'A ' || public.fmt_money(j.cents) || ' refund did not go through: '
                      else public.person_name(j.user_id) || ' did not get a ' || public.fmt_money(j.cents) || ' refund for "' || j.description || '": ' end
        || public.refund_failed_why(j.reason) || '. '
        || case when j.payment_id is null then 'The app has no record of that payment, so open it in Stripe to see who it was for and refund it there.'
                when j.reason = 'charge_for_pending_refund_disputed' then
                  'Settle the dispute in Stripe before refunding it, or they could get the money twice.'
                when j.has_pack then 'They still have the pack and its unused sessions. To refund it, start again from Payments.'
                else 'It is not sent again by itself. Refund it from Payments, as account credit or to the card again.' end);
  end loop;

  select count(*) into n from public.payment_failures where status = 'retrying';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'membership_failed', 'count', n,
      'message', n || case when n = 1 then ' membership payment has' else ' membership payments have' end || ' failed. See Payments.');
  end if;

  select count(*) into n from public.signups where owed_since < now() - interval '7 days' and paid_via is null and status = 'confirmed';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'owed_long', 'count', n,
      'message', n || case when n = 1 then ' player has' else ' players have' end || ' owed for a session for over a week. See Payments.');
  end if;

  select count(*) into n from public.email_outbox where sent_at is null and created_at < now() - interval '1 hour';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'emails_waiting', 'count', n,
      'message', n || case when n = 1 then ' email is' else ' emails are' end
        || ' waiting to be sent. Until email is set up, players only see these messages in the app.');
  end if;
  return out;
end;
$$;

revoke execute on function public.refund_failed_left(uuid), public.refund_failed_why(text),
  public.record_refund_failed(text, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_refund_failed(text, text, int, text, jsonb) to service_role;
