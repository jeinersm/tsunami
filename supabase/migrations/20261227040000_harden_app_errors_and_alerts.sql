-- Harden report_app_error against unauthenticated quota exhaustion and alert spam, and send a phone alert
-- when email delivery recovers so admins know mail is back even if email was the failing subsystem.

alter table public.app_errors
  add column if not exists from_auth boolean not null default false,
  add column if not exists auth_times integer not null default 0;

create index if not exists app_errors_kind_auth_first_at_idx
  on public.app_errors (kind, from_auth, first_at);

create or replace function public.report_app_error(p_kind text, p_message text, p_place text, p_screen text,
  p_build text, p_browser text, p_details text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  is_note boolean := p_kind = 'note';
  is_auth boolean := auth.uid() is not null;
  msg text := case when p_kind = 'note' then left(btrim(coalesce(p_message, '')), 1000)
                   else public.app_error_clean(p_message, 300) end;
  at_place text := public.app_error_clean(p_place, 200);
  on_screen text := public.app_error_clean(p_screen, 40);
  ver text := public.app_error_clean(p_build, 20);
  daily_cap int := case
    when is_note and is_auth then 50
    when is_note then 10
    when is_auth then 200
    else 40
  end;
  mark text;
begin
  if p_kind is null or p_kind not in ('error', 'note') then raise exception 'Unknown kind of report.'; end if;
  if msg = '' then raise exception 'Say what went wrong.'; end if;
  mark := case when is_note then gen_random_uuid()::text else md5(concat_ws('|', msg, at_place, ver)) end;
  update public.app_errors
    set times = least(times + 1, 1000000),
        last_at = now(),
        screen = on_screen,
        from_auth = app_errors.from_auth or is_auth,
        auth_times = least(auth_times + is_auth::integer, 1000000)
    where fingerprint = mark;
  if found then return true; end if;
  perform pg_advisory_xact_lock(hashtext('app_errors')); -- one at a time, so the limit holds
  if (select count(*) from public.app_errors
      where kind = p_kind and from_auth = is_auth and first_at > now() - interval '24 hours')
     >= daily_cap then
    return false;
  end if;
  insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details,
    from_auth, auth_times)
    values (p_kind, mark, msg, at_place, on_screen, ver, public.app_error_clean(p_browser, 80),
            public.app_error_clean(p_details, 2000), is_auth, is_auth::integer)
    on conflict (fingerprint) do update
      set times = least(app_errors.times + 1, 1000000),
          last_at = now(),
          from_auth = app_errors.from_auth or excluded.from_auth,
          auth_times = least(app_errors.auth_times + excluded.auth_times, 1000000);
  return true;
end;
$$;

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
    -- Signed-in error bursts page at 15 hits/hour; unauthenticated errors require >= 5 distinct fingerprints and
    -- >= 30 hits/hour so a single anonymous spam loop cannot page admins while a broken sign-in page still does.
    ('errors', (
      (select coalesce(sum(auth_times), 0) >= 15 from public.app_errors
       where kind = 'error' and from_auth and first_at > now() - interval '1 hour')
      or (select count(*) >= 5 and coalesce(sum(times), 0) >= 30 from public.app_errors
          where kind = 'error' and not from_auth and first_at > now() - interval '1 hour'))),
    ('space', public.database_bytes() >= 400 * 1024 * 1024::bigint)
  ) as c(name, wrong)
$$;

create or replace function public.check_app_health() returns text[]
language plpgsql security definer set search_path = public as $$
declare
  base text; c record; good boolean; started text; over text; emails_fixed boolean := false;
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
      when 'errors' then 'The app is failing on people''s phones: a burst of new errors in the last hour. '
        'See Coach tools, '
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
      ', ' order by name),
    coalesce(bool_or(name = 'emails'), false)
    into over, emails_fixed from fixed;

  if started is not null then
    perform public.tell_admins('SF Tsunami app: something needs a look', started, true);
  end if;
  if over is not null then
    perform public.tell_admins('SF Tsunami app: working again', 'Working again: ' || over || '.', emails_fixed);
  end if;
  return (select coalesce(array_agg(name order by name), '{}') from public.app_health where down_since is not null);
end;
$$;
