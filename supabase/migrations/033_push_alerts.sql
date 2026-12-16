-- 033: phone alerts (web push), for the moments that matter before email is set up (TEAMUP_AUDIT.md gap 10).
--
-- A player turns alerts on for a device from their Account page; the browser gives a push address and keys, kept in
-- push_subscriptions. Alerts queue in push_outbox, only for people with a device:
--   * whenever an email of an alert kind is queued (a spot opened for them or they're in, a coach added them and they
--     owe for it, a membership payment failed, a membership is ending), with the email's subject and first line;
--   * when a practice someone is signed up or waiting for is cancelled, or its time or pool changes.
-- The send-push Edge Function sends them (push_batch / push_done). pg_cron asks it to every minute, but only when
-- something is waiting. A device the push service says is gone is forgotten. Alerts older than 6 hours are dropped.

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create table if not exists public.push_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  url text not null default '/',
  created_at timestamptz not null default now(),
  taken_at timestamptz,                       -- handed to the sender; another run waits 2 minutes before retrying it
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index if not exists push_outbox_user_idx on public.push_outbox (user_id);
create index if not exists push_outbox_unsent on public.push_outbox (id) where sent_at is null and attempts < 5;
alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from anon, authenticated;

-- Players: turn alerts on (or refresh the keys) for this device, or off.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  -- Only the browsers' push services: send-push posts to this address, so it must not be just any web address.
  if p_endpoint is null or char_length(p_endpoint) > 1000 or p_endpoint !~ ('^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com'
       || '|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/') then
    raise exception 'That is not a push address.';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'The browser gave no keys for alerts.';
  end if;
  -- One device signed in to another account moves to this one.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = uid, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  -- At most 10 devices each: the oldest go.
  delete from public.push_subscriptions where user_id = uid and id not in
    (select id from public.push_subscriptions where user_id = uid order by updated_at desc, id desc limit 10);
end;
$$;

create or replace function public.remove_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

create or replace function public.queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language sql security definer set search_path = public as $$
  insert into public.push_outbox (user_id, kind, title, body, url)
  select p_user, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), coalesce(p_url, '/')
  where exists (select 1 from public.push_subscriptions where user_id = p_user);
$$;

-- An email of an alert kind also goes to their phone: the subject, and the email's first line after any greeting.
create or replace function public.email_to_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind in ('promoted', 'owed') then '/#practices' else '/#account' end);
  end if;
  return null;
end;
$$;
drop trigger if exists email_outbox_push on public.email_outbox;
create trigger email_outbox_push after insert on public.email_outbox for each row
  when (new.kind in ('promoted', 'owed', 'payment_failed', 'membership_ending', 'membership_code_ending', 'membership_code_ended'))
  execute function public.email_to_push();

-- A practice that is cancelled, or moves (time or pool), tells the people signed up or waiting for it.
create or replace function public.practice_to_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid; kind text; title text; body text;
begin
  if new.ends_at <= now() then return null; end if;
  if new.cancelled and not old.cancelled then
    kind := 'practice_cancelled'; title := 'Cancelled: ' || public.session_label(new.id);
    body := 'This session is cancelled. If you paid for it, that comes back in full.';
  elsif not new.cancelled and (old.starts_at, old.ends_at, old.title, old.address)
                               is distinct from (new.starts_at, new.ends_at, new.title, new.address) then
    kind := 'practice_changed'; title := 'Changed: ' || public.session_label(new.id);
    body := 'It is now ' || to_char(new.starts_at at time zone 'America/Los_Angeles', 'FMDy FMMon FMDD "at" FMHH12:MI AM')
            || ' at ' || new.title || '.';
  else
    return null;
  end if;
  for u in select distinct s.user_id from public.signups s
           where s.practice_id = new.id and s.status in ('pending', 'confirmed', 'waitlist') loop
    perform public.queue_push(u, kind, title, body, '/#practices');
  end loop;
  return null;
end;
$$;
drop trigger if exists practices_push on public.practices;
create trigger practices_push after update of cancelled, starts_at, ends_at, title, address on public.practices
  for each row execute function public.practice_to_push();

-- send-push: the next alerts to send, each with the devices to send it to.
create or replace function public.push_batch(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  update public.push_outbox o set attempts = greatest(o.attempts, 5),
      last_error = case when o.created_at < now() - interval '6 hours' then 'Too old to send.' else 'No device to send to.' end
    where o.sent_at is null and o.attempts < 5
      and (o.created_at < now() - interval '6 hours'
           or not exists (select 1 from public.push_subscriptions s where s.user_id = o.user_id));
  with picked as (
    select id from public.push_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by id limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), taken as (
    update public.push_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'url', t.url,
           'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
                             from public.push_subscriptions s where s.user_id = t.user_id)) order by t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

-- send-push: how it went. Sent to at least one device (p_ok), or not (tried again later, up to 5 times).
create or replace function public.push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_subscriptions where endpoint = any (coalesce(p_gone_endpoints, '{}'));
  update public.push_outbox set sent_at = case when p_ok then now() end, last_error = left(p_error, 500), taken_at = null
    where id = p_id;
end;
$$;

-- pg_cron, every minute: wake send-push only when something is waiting. Uses the address and token the nightly money
-- check uses (Vault: project_url, money_check_token; see README). Without them it does nothing.
create or replace function public.request_push_send() returns bigint
language plpgsql security definer set search_path = public as $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from public.push_outbox where sent_at is null and attempts < 5
                 and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-push',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 30000) into req;
  return req;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('push-alerts', '* * * * *', 'select public.request_push_send()');
  end if;
end $$;

revoke execute on function public.queue_push(uuid, text, text, text, text), public.email_to_push(), public.practice_to_push(),
  public.push_batch(int), public.push_done(bigint, boolean, text, text[]), public.request_push_send()
  from public, anon, authenticated;
grant execute on function public.push_batch(int), public.push_done(bigint, boolean, text, text[]) to service_role;
revoke execute on function public.save_push_subscription(text, text, text), public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text), public.remove_push_subscription(text) to authenticated;

-- Closing an account (015): its devices and any alerts waiting for it go.
create or replace function public.forget_closed_033() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_subscriptions where user_id = new.id;
  delete from public.push_outbox where user_id = new.id;
  return null;
end;
$$;
drop trigger if exists profiles_closed_033 on public.profiles;
create trigger profiles_closed_033 after update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_033();
revoke execute on function public.forget_closed_033() from public, anon, authenticated;
