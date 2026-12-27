-- Give each pg_cron Edge Function worker its own Vault token, with zero-downtime fallback to money_check_token
-- until the dedicated Vault secret (send_email_token, send_push_token, send_refunds_token) is populated.
-- Send both money-check headers during the database-first rollout so the deployed worker still recognizes its token.

create or replace function public.request_email_send() returns bigint
  language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  perform public.email_give_up_old();
  if public.email_room() = 0 or not exists (
       select 1 from public.email_outbox where sent_at is null and attempts < 5
       and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_email_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-email',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

create or replace function public.request_money_check() returns bigint
  language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then
    raise exception 'Vault has no project_url or money_check_token; see README.';
  end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/money-check',
                       headers := jsonb_build_object(
                         'Content-Type', 'application/json', 'x-cron-token', token, 'x-money-check-token', token
                       ),
                       body := '{"days": 3}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

create or replace function public.request_push_send() returns bigint
  language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from public.push_outbox where sent_at is null and attempts < 5
                 and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_push_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-push',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 30000) into req;
  return req;
end;
$$;

create or replace function public.request_refund_send() returns bigint
  language plpgsql security definer set search_path = '' as $$
declare url text; token text; req bigint;
begin
  if not exists (
    select 1 from public.refunds_due() d where d.cancelled_at < now() - interval '5 minutes'
  ) then return null; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_refunds_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;   -- the problems list reports the refund after 2 hours
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-refunds',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;


-- Postgres 17 added MAINTAIN to the old GRANT ALL statements.
do $$
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute 'revoke maintain on public.profiles, public.signups, public.credits from public, anon, authenticated';
  end if;
end;
$$;
