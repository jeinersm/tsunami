-- Refunds that survive an interruption.
--
-- Cancelling commits here first and refunds in Stripe second. If the Edge Function died between the two, the spot was
-- gone, the money was not back, and cancelling again said there was nothing to refund. Now the cancellation saves what
-- is owed in the same transaction, and an hourly job sends whatever has not gone out (send-refunds).
--
-- signups.refund_owed_cents is how much of the payment should be back with the player in all: what had already been
-- refunded when they cancelled, plus the cancellation's share. What is left to send is that minus what has been
-- refunded by now, so a retry, a refund made by hand in Stripe and an earlier part refund can never add up to too much.

-- signups.refund_tries counts the attempts Stripe answered with an error. Stripe repeats a saved answer to the same
-- request for about a day, so the next attempt has to be a new one.

alter table public.signups add column refund_owed_cents int check (refund_owed_cents >= 0),
  add column refund_tries int not null default 0;
create index signups_refund_owed_idx on public.signups (cancelled_at) where refund_owed_cents is not null and refunded_at is null;

-- On the table rather than in cancel_signup_db and cancel_practice_db, so anything that cancels a paid spot is covered.
create function public.signup_refund_owed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare back int;
begin
  if new.status <> 'cancelled' then
    new.refund_owed_cents := null;   -- a late payment brought the spot back
  elsif old.status <> 'cancelled' and new.paid_via = 'stripe' and new.stripe_payment_intent is not null
        and new.refunded_at is null and new.refund_pct > 0 then
    back := public.refunded_so_far(new.stripe_payment_intent);
    new.refund_owed_cents := back + least((new.amount_cents * new.refund_pct) / 100, greatest(new.amount_cents - back, 0));
  end if;
  return new;
end;
$$;
create trigger signups_refund_owed before update of status on public.signups
  for each row execute function public.signup_refund_owed();

-- Cancelled before this migration and not recorded as refunded: the cancellation's share is the most that can be owed.
update public.signups set refund_owed_cents = (amount_cents * refund_pct) / 100
  where status = 'cancelled' and paid_via = 'stripe' and stripe_payment_intent is not null and refunded_at is null and refund_pct > 0;

-- What is still to send: for one signup, or all of them with the ones not tried yet first. For the Edge Functions.
create function public.refunds_due(p_signup uuid default null)
returns table (signup_id uuid, payment_intent text, amount_cents int, failed boolean, cancelled_at timestamptz, tries int)
language sql stable security definer set search_path = '' as $$
  select s.id, s.stripe_payment_intent, s.refund_owed_cents - r.back, coalesce(s.refund_status = 'failed', false), s.cancelled_at, s.refund_tries
  from public.signups s cross join lateral (select public.refunded_so_far(s.stripe_payment_intent) as back) r
  where s.status = 'cancelled' and s.refunded_at is null and s.refund_owed_cents > r.back
    and (p_signup is null or s.id = p_signup)
  order by 4, 5;
$$;

-- Stripe refused attempt p_try. Counted once, however many callers made that same attempt.
create function public.record_refund_refused(p_signup uuid, p_try int) returns void
language sql security definer set search_path = '' as $$
  update public.signups set refund_status = 'failed', refund_tries = p_try + 1
    where id = p_signup and refund_tries = p_try and refunded_at is null;
$$;

-- The same list for Coach tools > Practices > Needs attention.
create function public.coach_refunds_due()
returns table (signup_id uuid, player text, amount_cents int, failed boolean, payment_intent text, starts_at timestamptz, title text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
    select d.signup_id, public.person_name(s.user_id), d.amount_cents, d.failed, d.payment_intent, p.starts_at, p.title
    from public.refunds_due() d join public.signups s on s.id = d.signup_id join public.practices p on p.id = s.practice_id
    order by d.cancelled_at;
end;
$$;

-- pg_cron, hourly: wake send-refunds only when something is owed. The first 5 minutes belong to the cancellation itself.
-- Uses the address and token the nightly money check uses (Vault: project_url, money_check_token; see README).
create function public.request_refund_send() returns bigint
language plpgsql security definer set search_path = '' as $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from public.refunds_due() d where d.cancelled_at < now() - interval '5 minutes') then return null; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then return null; end if;   -- the problems list reports the refund after 2 hours
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-refunds',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('refund-retry', '41 * * * *', 'select public.request_refund_send()');
  end if;
end $$;

-- The problems list, as in 014_money_check.sql, with one change: it counts the refunds still owed.
-- It used to count failed attempts only, so a refund that was never tried did not show.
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

revoke execute on function public.signup_refund_owed(), public.refunds_due(uuid), public.record_refund_refused(uuid, int),
  public.coach_refunds_due(), public.request_refund_send()
  from public, anon, authenticated;
grant execute on function public.refunds_due(uuid), public.record_refund_refused(uuid, int) to service_role;
grant execute on function public.coach_refunds_due() to authenticated;
