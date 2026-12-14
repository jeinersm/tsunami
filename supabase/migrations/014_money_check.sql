-- 014: the nightly money check, and one list of anything that needs a coach's attention.
--
-- Every night the money-check edge function reads the last few days of charges from Stripe (and any updates Stripe
-- could not deliver to the webhook) and hands them to record_money_check(), which compares them with the payments
-- the app recorded: a charge the app doesn't know about, a payment Stripe doesn't show, a different amount, or a
-- refund total that differs. It also saves Stripe's fee on each payment, for the treasurer's report. A coach can
-- run the same check from Coach tools > Reports, and mark a problem as looked at so it stops showing.
--
-- coach_problems() gathers everything worth a look in one place: those mismatches, unpaid holds the hold timer
-- should have released, scheduled jobs that failed or stopped, failed refunds, failed membership payments, players
-- who have owed for over a week, and emails waiting to be sent.
--
-- Charges made through another app connected to the same Stripe account (TeamUp, until the switch) carry an
-- application id; they are counted but not compared, since the app never recorded them.

alter table public.payments add column if not exists fee_cents int;

create table if not exists public.money_checks (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  ran_by uuid,                                   -- a coach, or null for the nightly job
  days int not null,
  charges_checked int not null default 0,
  other_apps int not null default 0,
  fees_updated int not null default 0,
  problems jsonb not null default '[]'::jsonb
);
alter table public.money_checks enable row level security;   -- coaches read it through coach_problems()
revoke all on public.money_checks from anon, authenticated;

create table if not exists public.money_check_reviewed (
  stripe_id text primary key,
  reviewed_by uuid,
  reviewed_at timestamptz not null default now(),
  note text not null default ''
);
alter table public.money_check_reviewed enable row level security;
revoke all on public.money_check_reviewed from anon, authenticated;

create or replace function public.record_money_check(p_since timestamptz, p_days int, p_charges jsonb, p_undelivered jsonb,
                                                     p_ran_by uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c jsonb; pay public.payments; app_refunded int; problems jsonb := '[]'::jsonb; matched uuid[] := '{}';
  other int := 0; fees int := 0; checked int := 0; r record; types text; n int; check_id bigint; sid text;
  day_of text;
begin
  for c in select value from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) loop
    if coalesce(c ->> 'application', '') <> '' then other := other + 1; continue; end if;
    checked := checked + 1;
    sid := coalesce(c ->> 'payment_intent', c ->> 'id');
    day_of := to_char(to_timestamp((c ->> 'created')::bigint) at time zone 'America/Los_Angeles', 'Mon FMDD');
    select * into pay from public.payments p
      where p.kind <> 'refund'
        and (p.stripe_id in (c ->> 'payment_intent', c ->> 'invoice', c ->> 'id') or p.payment_intent = c ->> 'payment_intent')
      order by p.created_at limit 1;
    if not found then
      if not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
        problems := problems || jsonb_build_object('kind', 'missing_in_app', 'stripe_id', sid, 'amount', (c ->> 'amount')::int,
          'message', 'Stripe took ' || public.fmt_money((c ->> 'amount')::int)
            || coalesce(' from ' || nullif(c ->> 'email', ''), '') || ' on ' || day_of
            || coalesce(' (' || nullif(c ->> 'description', '') || ')', '') || ', but the app has no record of it.');
      end if;
      continue;
    end if;
    matched := matched || pay.id;
    if pay.amount_cents <> (c ->> 'amount')::int and not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
      problems := problems || jsonb_build_object('kind', 'amount_differs', 'stripe_id', sid, 'payment_id', pay.id,
        'message', 'Stripe took ' || public.fmt_money((c ->> 'amount')::int) || ' for "' || pay.description || '" on ' || day_of
          || ', but the app recorded ' || public.fmt_money(pay.amount_cents) || '.');
    end if;
    select coalesce(-sum(amount_cents), 0) into app_refunded from public.payments where kind = 'refund' and refund_for = pay.stripe_id;
    if app_refunded <> coalesce((c ->> 'refunded')::int, 0) and not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
      problems := problems || jsonb_build_object('kind', 'refund_differs', 'stripe_id', sid, 'payment_id', pay.id,
        'message', 'Stripe has refunded ' || public.fmt_money(coalesce((c ->> 'refunded')::int, 0)) || ' of "' || pay.description
          || '" (' || public.person_name(pay.user_id) || '), but the app shows ' || public.fmt_money(app_refunded) || ' refunded.');
    end if;
    if c ->> 'fee' is not null and pay.fee_cents is distinct from (c ->> 'fee')::int then
      update public.payments set fee_cents = (c ->> 'fee')::int where id = pay.id;
      fees := fees + 1;
    end if;
  end loop;

  -- Recorded here, but no matching charge in Stripe. Stripe's list starts a day earlier than this, so a payment the
  -- webhook recorded late still finds its charge; the last few minutes are left for the next check.
  for r in
    select p.* from public.payments p
    where p.kind <> 'refund' and p.stripe_id is not null and p.amount_cents > 0
      and p.created_at >= p_since and p.created_at < now() - interval '10 minutes'
      and not (p.id = any (matched))
      and not exists (select 1 from public.money_check_reviewed v where v.stripe_id in (p.stripe_id, p.payment_intent))
  loop
    problems := problems || jsonb_build_object('kind', 'missing_in_stripe', 'stripe_id', r.stripe_id, 'payment_id', r.id,
      'message', 'The app recorded ' || public.fmt_money(r.amount_cents) || ' from ' || public.person_name(r.user_id) || ' on '
        || to_char(r.created_at at time zone 'America/Los_Angeles', 'Mon FMDD') || ' ("' || r.description
        || '"), but Stripe shows no such charge.');
  end loop;

  n := jsonb_array_length(coalesce(p_undelivered, '[]'::jsonb));
  if n > 0 then
    select string_agg(distinct value ->> 'type', ', ') into types from jsonb_array_elements(p_undelivered);
    problems := problems || jsonb_build_object('kind', 'undelivered', 'count', n,
      'message', 'Stripe could not deliver ' || n || case when n = 1 then ' update' else ' updates' end
        || ' to the app (' || types || '). A payment, refund or membership change may be missing; Stripe keeps retrying for 3 days.');
  end if;

  insert into public.money_checks (ran_by, days, charges_checked, other_apps, fees_updated, problems)
    values (p_ran_by, p_days, checked, other, fees, problems) returning id into check_id;
  return jsonb_build_object('id', check_id, 'checked', checked, 'other_apps', other, 'fees_updated', fees, 'problems', problems);
end;
$$;

-- A coach has looked at a money-check problem: stop showing it.
create or replace function public.coach_review_money_problem(p_stripe_id text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(p_stripe_id, '') = '' then raise exception 'Nothing to mark.'; end if;
  insert into public.money_check_reviewed (stripe_id, reviewed_by, note) values (p_stripe_id, auth.uid(), coalesce(p_note, ''))
    on conflict (stripe_id) do update set reviewed_by = excluded.reviewed_by, reviewed_at = now(), note = excluded.note;
  perform public.log_action(auth.uid(), 'money_reviewed', null, null,
    'Marked a money-check problem as looked at (' || p_stripe_id || ')' || coalesce(': ' || nullif(p_note, ''), ''));
end;
$$;

-- Everything worth a coach's look, worst first: [{level: bad|warn, kind, message, stripe_id?, count?}].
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

  select count(*) into n from public.signups where refund_status = 'failed';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' refund' else ' refunds' end || ' did not go through in Stripe. See Practices.');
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

-- The last few checks, for Reports.
create or replace function public.coach_money_checks(p_limit int default 10) returns table (
  id bigint, ran_at timestamptz, ran_by_name text, days int, charges_checked int, other_apps int, fees_updated int, problems int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query select m.id, m.ran_at, case when m.ran_by is null then 'nightly' else public.person_name(m.ran_by) end,
    m.days, m.charges_checked, m.other_apps, m.fees_updated, jsonb_array_length(m.problems)
    from public.money_checks m order by m.id desc limit least(greatest(coalesce(p_limit, 10), 1), 100);
end;
$$;

-- The nightly job: ask the money-check edge function to run. Its address and token live in Vault (see README).
create or replace function public.request_money_check() returns bigint
language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then raise exception 'Vault has no project_url or money_check_token; see README.'; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/money-check',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-money-check-token', token),
                       body := '{"days": 3}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('money-check', '23 11 * * *', 'select public.request_money_check()');   -- 3:23 AM Pacific (PST)
  end if;
end $$;

revoke all on function public.record_money_check(timestamptz, int, jsonb, jsonb, uuid), public.coach_review_money_problem(text, text),
  public.coach_problems(), public.coach_money_checks(int), public.request_money_check() from public, anon, authenticated;
grant execute on function public.coach_review_money_problem(text, text), public.coach_problems(), public.coach_money_checks(int)
  to authenticated;
grant execute on function public.record_money_check(timestamptz, int, jsonb, jsonb, uuid) to service_role;
