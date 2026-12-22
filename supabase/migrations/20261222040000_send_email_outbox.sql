-- Sending the email outbox (005_teamup_rules.sql). Waitlist spots, Pay links, membership reminders, failed payments and
-- codes ending have been queued in email_outbox since 005, but nothing sent them. The send-email Edge Function now
-- does, through the club's Gmail account (the same one Supabase Auth uses for sign-up and password emails), woken
-- every minute by pg_cron when something is waiting, like send-push (033).
--
-- Safety limits, in the database so every caller gets them:
-- - An email not sent within 2 days is given up ("Too old to send."): a waitlist spot or a reminder days late is
--   wrong, and turning the sender on must not flood players with old news.
-- - At most 400 emails in any 24 hours. A Gmail account sends about 500 a day, and sign-up and password emails use
--   the same account.
-- - Each email is tried at most 5 times; one the mail server refuses outright (a bad address) is not retried.

alter table public.email_outbox add column if not exists taken_at timestamptz;

create or replace function public.email_give_up_old() returns void
language sql security definer set search_path = public as $$
  update public.email_outbox set attempts = greatest(attempts, 5), last_error = 'Too old to send.', taken_at = null
  where sent_at is null and attempts < 5 and created_at < now() - interval '2 days';
$$;

-- How many more may go out now under the 24-hour limit.
create or replace function public.email_room() returns int
language sql stable security definer set search_path = public as $$
  select greatest(400 - (select count(*)::int from public.email_outbox where sent_at > now() - interval '24 hours'), 0);
$$;

-- send-email: the next emails to send, each taken for 2 minutes so two runs never send the same one.
create or replace function public.email_batch(p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb; room int;
begin
  perform public.email_give_up_old();
  room := least(greatest(coalesce(p_limit, 20), 1), 50, public.email_room());
  if room = 0 then return '[]'::jsonb; end if;
  with picked as (
    select id from public.email_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by id limit room
    for update skip locked
  ), taken as (
    update public.email_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id
    returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'to_email', t.to_email, 'subject', t.subject, 'body', t.body)
                            order by t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

-- send-email: how it went. Not sent is tried again next minute, up to 5 times; p_permanent (the server refused the
-- address) stops it now.
create or replace function public.email_done(p_id bigint, p_ok boolean, p_error text, p_permanent boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.email_outbox
    set sent_at = case when p_ok then now() end,
        last_error = case when p_ok then null else left(coalesce(p_error, 'Not sent.'), 500) end,
        attempts = case when not p_ok and p_permanent then greatest(attempts, 5) else attempts end,
        taken_at = null
    where id = p_id and sent_at is null;
end;
$$;

-- pg_cron, every minute: wake send-email only when something can go out. Uses the address and token the nightly money
-- check uses (Vault: project_url, money_check_token; see README). Without them it does nothing.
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
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-email',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('email-send', '* * * * *', 'select public.request_email_send()');
  end if;
end $$;

revoke execute on function public.email_give_up_old(), public.email_room(), public.email_batch(int),
  public.email_done(bigint, boolean, text, boolean), public.request_email_send()
  from public, anon, authenticated;
grant execute on function public.email_batch(int), public.email_done(bigint, boolean, text, boolean) to service_role;
