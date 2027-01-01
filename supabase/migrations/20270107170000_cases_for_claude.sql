-- A player's problem can go to Claude, which looks for the cause in the app's public code and tells the person who set
-- it up what to do (James, Jan 1 2027). Off until an admin turns it on, and nothing can be sent until the address and
-- key of the scheduled task are in Vault (docs/deployment.md, Keys). Claude gets the words of the case and nothing
-- else: no name, no way to reach the player, no account id, and no connection to this database or to Stripe.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure);
begin
  if strpos(source, '}''::jsonb') = 0 then raise exception 'The end of feature_defaults was not found.'; end if;
  execute replace(source, '}''::jsonb', E',\n    "cases_to_claude": false}''::jsonb');
end;
$do$;

alter table public.problem_cases add column claude_asked_at timestamptz, add column claude_request bigint,
  add column claude_failed boolean not null default false, add column claude_words text not null default '';
comment on column public.problem_cases.claude_words is 'Exactly what was sent to Claude about the case.';

-- A case as Claude sees it. Free text loses addresses, phone numbers, ids, anything in quotes, and the player's own
-- names. What's left is only as private as what they wrote, so the form asks them to leave out medical details.
create function public.case_for_claude(p_case bigint) returns text
language plpgsql stable security definer set search_path = '' as $$
declare c public.problem_cases; who text[]; said text; n text;
begin
  select * into c from public.problem_cases where id = p_case;
  if not found then return null; end if;
  said := concat_ws(E'\n',
    'Case ' || c.id,
    'Kind: ' || case c.kind when 'help' then 'asked for help' when 'note' then 'reported a problem with the app'
      when 'renewal' then 'membership payment declined' else 'refund sent back by the bank' end,
    'Signed in: ' || case when c.kind = 'note' then 'not recorded' when c.user_id is null then 'no' else 'yes' end,
    'What the app showed or recorded: ' || nullif(public.app_error_clean(c.what_happened, 500), ''),
    'What they wrote: ' || nullif(public.app_error_clean(c.message, 2000), ''),
    'Practice: ' || case when c.practice_id is not null then public.session_label(c.practice_id) end,
    'Times: ' || c.times,
    'First and last: ' || public.fmt_when(c.created_at) || ', ' || public.fmt_when(c.last_at) || ' Pacific',
    'Screen: ' || nullif(c.screen, ''), 'App version: ' || nullif(c.build, ''), 'Phone: ' || nullif(c.browser, ''),
    'Steps before it:' || E'\n' || nullif(c.details, ''));
  select array[p.first_name, p.last_name, p.drag_name] || regexp_split_to_array(
      concat_ws(' ', p.first_name, p.last_name, p.drag_name), '[^[:alnum:]]+')
    into who from public.profiles p where p.id = c.user_id;
  -- The longest first, so a part of a name isn't left behind.
  for n in select btrim(x) from unnest(who) x where char_length(btrim(x)) > 1
    group by 1 order by max(char_length(btrim(x))) desc loop
    said := regexp_replace(said, '(^|\W)' || regexp_replace(n, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?=\W|$)',
      '\1<name>', 'gi');
  end loop;
  return said;
end;
$$;

-- Every five minutes, after admins are told. Only cases from the last day, so that turning this on doesn't send old
-- ones, and at most 20 a day, because each one uses the plan of the person whose task it is. A case is sent once.
create function public.send_cases_to_claude() returns integer
language plpgsql security definer set search_path = '' as $$
declare url text; token text; words text; c record; sent integer := 0; today integer; req bigint;
begin
  if not public.feature_enabled('cases_to_claude') or to_regclass('vault.decrypted_secrets') is null then
    return 0;
  end if;
  perform pg_advisory_xact_lock(hashtext('send_cases_to_claude'));
  -- The last round's answers, so that the list says when Claude didn't get one.
  update public.problem_cases p set claude_failed = true from net._http_response r
    where r.id = p.claude_request and p.claude_asked_at > now() - interval '6 hours' and not p.claude_failed
      and coalesce(r.status_code, 0) not between 200 and 299;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'case_task_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'case_task_token';
  if url is null or token is null or url not like 'https://api.anthropic.com/%' then return 0; end if;
  select count(*) into today from public.problem_cases where claude_asked_at > now() - interval '24 hours';
  for c in select id from public.problem_cases where claude_asked_at is null and closed_at is null
      and created_at > now() - interval '24 hours' order by id limit least(5, greatest(20 - today, 0)) loop
    words := public.case_for_claude(c.id);
    select net.http_post(url := url, headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || token, 'anthropic-version', '2023-06-01',
        'anthropic-beta', 'experimental-cc-routine-2026-04-01'),
      body := jsonb_build_object('text', words), timeout_milliseconds := 30000) into req;
    update public.problem_cases set claude_asked_at = now(), claude_request = req, claude_words = words where id = c.id;
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.case_for_claude(bigint), public.send_cases_to_claude() from public, anon, authenticated;
grant execute on function public.case_for_claude(bigint), public.send_cases_to_claude() to service_role;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cases-to-claude', '*/5 * * * *', 'select public.send_cases_to_claude()');
  end if;
end;
$$;

-- What an admin sees of it: which cases went, whether Claude got them, and the exact words.
create function public.admin_cases_sent() returns table(case_id bigint, asked_at timestamptz,
  failed boolean, words text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query select c.id, c.claude_asked_at, c.claude_failed, c.claude_words from public.problem_cases c
    where c.claude_asked_at is not null order by c.id desc limit 200;
end;
$$;
revoke all on function public.admin_cases_sent() from public, anon;
grant execute on function public.admin_cases_sent() to authenticated, service_role;
