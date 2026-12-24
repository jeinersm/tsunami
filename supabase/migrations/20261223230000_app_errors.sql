-- Errors from people's phones (gold star plan F40). A script error in someone's browser used to leave no trace. The app
-- now sends each one here, and "Report a problem" sends a short note. Coaches read both in Reports, Problems.
--  * Nothing says who it came from: there is no account column, and site/errors.js sends errors without the player's
--    sign-in. A note says so, so that anyone who wants an answer adds their name.
--  * What the browser sends is cleaned here, whatever it claims: addresses, ids, long numbers and keys come out, and so
--    does anything in double quotes, where a browser puts the data it could not read. A note keeps what was typed.
--  * The same error from the same version is one row with a count.
--  * Visitors can call report_app_error, because the sign-in page can break too. So it only ever adds here, returns
--    nothing about anyone, cuts long text, and takes at most 200 new errors and 50 notes in 24 hours.
--  * Kept 90 days after it was last seen.

create table public.app_errors (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('error', 'note')),
  fingerprint text not null unique,
  message text not null,
  place text not null,
  screen text not null,
  build text not null,
  browser text not null,
  details text not null,
  times int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
comment on table public.app_errors is
  'Script errors and "Report a problem" notes from the app, without who sent them. Written by report_app_error.';
create index app_errors_last_at_idx on public.app_errors (last_at);
alter table public.app_errors enable row level security;
revoke all on public.app_errors from public, anon, authenticated;

create function public.app_error_clean(p_text text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      left(coalesce(p_text, ''), 8000),
      '"[^"]*("|$)', '"…"', 'g'),
      '[^\s@<>(),;:]+@[^\s@<>(),;:]+', '<email>', 'g'),
      '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F-]{4,}', '<id>', 'g'),
      '[A-Za-z0-9_-]{25,}', '<key>', 'g'),
      '[+(]?\d[\d() .-]{5,}\d', '<number>', 'g')), p_max)
$$;
revoke execute on function public.app_error_clean(text, int) from public, anon, authenticated;

-- True: kept. False: today's limit is reached.
create function public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text,
  p_browser text, p_details text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  is_note boolean := p_kind = 'note';
  msg text := case when p_kind = 'note' then left(btrim(coalesce(p_message, '')), 1000)
                   else public.app_error_clean(p_message, 300) end;
  at_place text := public.app_error_clean(p_place, 200);
  on_screen text := public.app_error_clean(p_screen, 40);
  ver text := public.app_error_clean(p_build, 20);
  mark text;
begin
  if p_kind is null or p_kind not in ('error', 'note') then raise exception 'Unknown kind of report.'; end if;
  if msg = '' then raise exception 'Say what went wrong.'; end if;
  mark := case when is_note then gen_random_uuid()::text else md5(concat_ws('|', msg, at_place, ver)) end;
  update public.app_errors set times = least(times + 1, 1000000), last_at = now(), screen = on_screen
    where fingerprint = mark;
  if found then return true; end if;
  perform pg_advisory_xact_lock(hashtext('app_errors')); -- one at a time, so the limit holds
  if (select count(*) from public.app_errors where kind = p_kind and first_at > now() - interval '24 hours')
     >= (case when is_note then 50 else 200 end) then
    return false;
  end if;
  insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details)
    values (p_kind, mark, msg, at_place, on_screen, ver, public.app_error_clean(p_browser, 80),
            public.app_error_clean(p_details, 2000))
    on conflict (fingerprint) do update set times = least(app_errors.times + 1, 1000000), last_at = now();
  return true;
end;
$$;
revoke execute on function public.report_app_error(text, text, text, text, text, text, text) from public;
grant execute on function public.report_app_error(text, text, text, text, text, text, text) to anon, authenticated;

create function public.coach_app_errors() returns table (
  id bigint, kind text, message text, place text, screen text, build text, browser text, details text, times int,
  first_at timestamptz, last_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query select e.id, e.kind, e.message, e.place, e.screen, e.build, e.browser, e.details, e.times, e.first_at,
      e.last_at
    from public.app_errors e where e.last_at > now() - interval '90 days' order by e.last_at desc, e.id desc limit 50;
end;
$$;
revoke execute on function public.coach_app_errors() from public, anon;
grant execute on function public.coach_app_errors() to authenticated;

create function public.prune_app_errors() returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  delete from public.app_errors where last_at < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.prune_app_errors() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('app-errors-retention', '53 11 * * *', 'select public.prune_app_errors()');
  end if;
end;
$$;
