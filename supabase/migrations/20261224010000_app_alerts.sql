-- Alerts when something stops working (gold star plan F12). Every 5 minutes this checks that the site loads, that the
-- Edge Functions answer, that no email is stuck, that the nightly money check ran and found nothing, and that phones
-- aren't reporting a burst of new errors. Admins get an email and a phone alert when a problem starts, and an email
-- when it is over.
--  * It runs here because GitHub starts scheduled workflows hours late. A database can't report its own outage, so
--    .github/workflows/alerts.yml checks from outside too, as often as GitHub allows, and opens a GitHub issue.
--  * pg_net answers after the transaction, so each run reads the answers to the requests the last run sent.
--  * The site and the functions must fail twice in a row, so one lost request alerts nobody.

create table public.app_health (
  name text primary key,
  request_id bigint,
  failing int not null default 0,
  down_since timestamptz,
  checked_at timestamptz not null default now()
);
comment on table public.app_health is
  'What check_app_health looks at: bad checks in a row, and since when admins have been told it is down.';
alter table public.app_health enable row level security;
revoke all on public.app_health from public, anon, authenticated;

-- The problems the database can see for itself. alerts.yml reads this too.
create function public.app_problems() returns text[]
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
      where kind = 'error' and first_at > now() - interval '1 hour'))
  ) as c(name, wrong)
$$;
revoke execute on function public.app_problems() from public, anon, authenticated, service_role;

create function public.tell_admins(p_subject text, p_text text, p_phone boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.queue_email(id, 'app_alert', p_subject, p_text || E'\n\n'
      || 'What to do: docs/deployment.md in the app''s GitHub repository, "Alerts".')
    from public.profiles where role = 'admin';
  if p_phone then
    perform public.queue_push(id, 'app_alert', p_subject, p_text, '/') from public.profiles where role = 'admin';
  end if;
end;
$$;
revoke execute on function public.tell_admins(text, text, boolean) from public, anon, authenticated, service_role;

-- Returns what is down now.
create function public.check_app_health() returns text[]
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
    from public.app_problems() wrong, unnest(array['emails', 'errors', 'money', 'money_late']) n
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
      when 'money' then 'The money check found a difference between Stripe and the app. See Coach tools, Reports.'
      else 'The nightly money check hasn''t run for over a day.' end, ' ' order by name)
    into started from new;
  with fixed as (
    update public.app_health set down_since = null where failing = 0 and down_since is not null returning name
  )
  select string_agg(case name when 'site' then 'the site' when 'functions' then 'the server functions'
      when 'emails' then 'emails' when 'errors' then 'the app on phones'
      when 'money' then 'the money check' else 'the nightly money check' end,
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
revoke execute on function public.check_app_health() from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('app-health', '*/5 * * * *', 'select public.check_app_health()');
  end if;
end;
$$;
