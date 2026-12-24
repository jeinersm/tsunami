-- Staying inside Supabase's Free plan (gold star plan F13; docs/decisions/0007-supabase-free-plan.md).
--  * pg_cron writes a line for every run of every scheduled job, about 5,000 a day, and never deletes one. At about
--    0.9 MB a day that alone would fill the plan's 500 MB in under a year and a half. Now kept 14 days.
--  * Admins are told when the database passes 400 MB, 80% of the plan.
--  * Alerts link to docs/runbook.md, which says what to do for each.

create function public.database_bytes() returns bigint
language sql stable security definer set search_path = public as $$
  select sum(pg_database_size(oid))::bigint from pg_database
$$;
revoke execute on function public.database_bytes() from public, anon, authenticated, service_role;

create or replace function public.prune_old_records() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare n bigint; gone jsonb := '{}'::jsonb;
begin
  delete from public.email_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('emails', n);
  delete from public.push_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('phone_alerts', n);
  delete from public.discount_code_tries where tried_at < now() - interval '30 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('discount_code_tries', n);
  delete from public.activity_log where at < now() - interval '2 years';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('activity_log', n);
  -- pg_cron's own log, which nothing else trims. It only exists where pg_cron does.
  if to_regclass('cron.job_run_details') is not null then
    execute $q$ delete from cron.job_run_details where start_time < now() - interval '14 days' $q$;
    get diagnostics n = row_count; gone := gone || jsonb_build_object('job_runs', n);
  end if;
  return gone;
end;
$$;

-- As in 20261224010000_app_alerts.sql, with the space check.
create or replace function public.app_problems() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(name order by name) filter (where wrong), '{}') from (values
    -- An email is given up on after 5 quick tries, so those count for a day. A refused address (5.1.x) is that
    -- address's fault. Our own alerts are left out: one that can't be sent would keep the problem open.
    ('emails', exists (
      select 1 from public.email_outbox
      where sent_at is null and kind <> 'app_alert' and (
        (attempts < 5 and created_at < now() - interval '30 minutes')
        or (attempts >= 5 and created_at > now() - interval '24 hours'
            and coalesce(last_error, '') !~ '\m5\.1\.\d')))),
    ('money', exists (
      select 1 from (select problems from public.money_checks order by id desc limit 1) m,
        jsonb_array_elements(m.problems) p
      where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = p ->> 'stripe_id'))),
    ('money_late', not exists (
      select 1 from public.money_checks where ran_at > now() - interval '26 hours')),
    -- Each version of the site counts its errors afresh, so a bad release shows up here.
    ('errors', (
      select coalesce(sum(times), 0) >= 20 from public.app_errors
      where kind = 'error' and first_at > now() - interval '1 hour')),
    ('space', public.database_bytes() >= 400 * 1024 * 1024::bigint)
  ) as c(name, wrong)
$$;

create or replace function public.tell_admins(p_subject text, p_text text, p_phone boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.queue_email(id, 'app_alert', p_subject, p_text || E'\n\n'
      || 'What to do: https://github.com/jeinersm/tsunami/blob/main/docs/runbook.md')
    from public.profiles where role = 'admin';
  if p_phone then
    perform public.queue_push(id, 'app_alert', p_subject, p_text, '/') from public.profiles where role = 'admin';
  end if;
end;
$$;

create or replace function public.check_app_health() returns text[]
language plpgsql security definer set search_path = public as $$
declare
  base text; c record; good boolean; started text; over text;
begin
  -- Two runs at once would both tell admins.
  perform pg_advisory_xact_lock(hashtext('check_app_health'));

  select rtrim(decrypted_secret, '/') into base from vault.decrypted_secrets where name = 'project_url';
  for c in
    select w.name, w.url, h.request_id
    from (values ('site', (select site_url || '/' from public.settings)),
                 -- Refuses a GET with 405 from its own code, so the answer shows that functions run.
                 ('functions', base || '/functions/v1/stripe-webhook')) as w(name, url)
    left join public.app_health h on h.name = w.name
    where w.url is not null order by w.name desc
  loop
    select c.request_id is null or exists (
      select 1 from net._http_response r where r.id = c.request_id
        and case c.name when 'site' then r.status_code = 200 and r.content like '%app.js%'
                        else r.status_code = 405 end) into good;
    insert into public.app_health as h (name, request_id)
      values (c.name, net.http_get(url := c.url, timeout_milliseconds := 20000))
      on conflict (name) do update set request_id = excluded.request_id, checked_at = now(),
        failing = case when good then 0 else h.failing + 1 end;
  end loop;

  insert into public.app_health as h (name, failing)
    select n, case when n = any (wrong) then 2 else 0 end
    from public.app_problems() wrong, unnest(array['emails', 'errors', 'money', 'money_late', 'space']) n
    on conflict (name) do update set failing = excluded.failing, checked_at = now();

  with new as (
    update public.app_health set down_since = now() where failing >= 2 and down_since is null returning name
  )
  select string_agg(case name
      when 'site' then 'The site isn''t loading.'
      when 'functions' then 'The server functions aren''t answering, so paying and cancelling may fail.'
      when 'emails' then 'Emails aren''t going out: one has waited over 30 minutes or was given up on.'
      when 'errors' then 'The app is failing on people''s phones: 20 or more new errors in an hour. See Coach tools, '
        'Reports.'
      when 'space' then 'The database is over 80% full. At 500 MB Supabase may stop the app.'
      when 'money' then 'The money check found a difference between Stripe and the app. See Coach tools, Reports.'
      else 'The nightly money check hasn''t run for over a day.' end, ' ' order by name)
    into started from new;
  with fixed as (
    update public.app_health set down_since = null where failing = 0 and down_since is not null returning name
  )
  select string_agg(case name when 'site' then 'the site' when 'functions' then 'the server functions'
      when 'emails' then 'emails' when 'errors' then 'the app on phones'
      when 'space' then 'database space' when 'money' then 'the money check' else 'the nightly money check' end,
      ', ' order by name)
    into over from fixed;

  if started is not null then
    perform public.tell_admins('SF Tsunami app: something needs a look', started, true);
  end if;
  if over is not null then
    perform public.tell_admins('SF Tsunami app: working again', 'Working again: ' || over || '.', false);
  end if;
  return (select coalesce(array_agg(name order by name), '{}') from public.app_health where down_since is not null);
end;
$$;
