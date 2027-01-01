-- Problems players run into, and who is dealing with each one (James, Jan 1 2027).
-- Before this, nobody was told when a membership payment was declined, when a bank sent a refund back, or when someone
-- wrote "Report a problem". Someone who couldn't join or book had no way to ask for help from the error itself.
-- Now each of those is a numbered case in Club tools, Reports. Admins get an email within five minutes, and a
-- notification between 8 AM and 10 PM. The app also counts why people were stopped, without saying who.

create table public.problem_cases (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('help', 'note', 'renewal', 'refund')),
  -- What it is about outside this table, so the same invoice or refund is never two cases.
  source_key text unique,
  user_id uuid references public.profiles(id) on delete cascade,
  practice_id uuid references public.practices(id) on delete set null,
  what_happened text not null default '' check (char_length(what_happened) <= 500),
  message text not null default '' check (char_length(message) <= 4000),
  contact text not null default '' check (char_length(contact) <= 200),
  screen text not null default '',
  build text not null default '',
  browser text not null default '',
  details text not null default '',
  times integer not null default 1,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  told_at timestamptz,
  handled_by uuid references public.profiles(id) on delete set null,
  closed_at timestamptz,
  closed_by uuid references public.profiles(id) on delete set null,
  outcome text not null default '' check (char_length(outcome) <= 500)
);
comment on table public.problem_cases is
  'Problems players ran into: asked for help, reported, a declined renewal or a refund the bank sent back.';
create index problem_cases_user on public.problem_cases (user_id);
create index problem_cases_practice on public.problem_cases (practice_id);
create index problem_cases_handled_by on public.problem_cases (handled_by);
create index problem_cases_closed_by on public.problem_cases (closed_by);
create index problem_cases_open on public.problem_cases (last_at desc) where closed_at is null;
create index problem_cases_to_tell on public.problem_cases (id) where told_at is null;
alter table public.problem_cases enable row level security;
revoke all on table public.problem_cases from public, anon, authenticated;
grant all on table public.problem_cases to service_role;

-- Why people were stopped while joining, booking or paying. Counts only: nothing here says who.
create table public.refusals (
  day date not null,
  message text not null,
  times integer not null default 1,
  primary key (day, message)
);
comment on table public.refusals is 'How often each reason stopped someone from joining, booking or paying, by day.';
alter table public.refusals enable row level security;
revoke all on table public.refusals from public, anon, authenticated;
grant all on table public.refusals to service_role;

-- "Get help", beside an error and on the sign-in page. Returns the case's number, or null past the daily limit.
-- Signed in, the case has their account. Signed out, they have to say how to reach them.
create function public.ask_for_help(p_message text, p_what_happened text, p_contact text, p_practice uuid,
  p_screen text, p_build text, p_browser text, p_details text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); said text := left(btrim(coalesce(p_message, '')), 1000);
  happened text := left(btrim(coalesce(p_what_happened, '')), 300);
  reach text := left(btrim(coalesce(p_contact, '')), 200); found_id bigint;
begin
  if me is not null and not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in first.';
  end if;
  if me is null and char_length(reach) < 5 then
    raise exception 'Add your email or phone number so we can answer you.';
  end if;
  if said = '' and happened = '' then raise exception 'Say what you need help with.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tsunami.help:' || coalesce(me::text, 'signed out'), 0));
  -- The same person stuck on the same thing is one case, so admins aren't told about it again and again.
  if me is not null then
    update public.problem_cases c set times = c.times + 1, last_at = now(),
        message = left(concat_ws(E'\n', nullif(c.message, ''), nullif(said, '')), 4000)
      where c.id = (select o.id from public.problem_cases o where o.user_id = me and o.kind = 'help'
          and o.closed_at is null and o.what_happened = happened and happened <> ''
          and o.practice_id is not distinct from p_practice and o.times < 20 order by o.id desc limit 1)
      returning c.id into found_id;
    if found then return found_id; end if;
  end if;
  if (select count(*) from public.problem_cases where kind = 'help' and user_id is not distinct from me
      and created_at > now() - interval '24 hours') >= (case when me is null then 20 else 10 end) then
    return null;
  end if;
  insert into public.problem_cases (kind, user_id, practice_id, what_happened, message, contact, screen, build,
      browser, details)
    values ('help', me, (select id from public.practices where id = p_practice), happened, said,
      case when me is null then reach else '' end, public.app_error_clean(p_screen, 40),
      public.app_error_clean(p_build, 20), public.app_error_clean(p_browser, 80),
      public.app_error_clean(p_details, 2000))
    returning id into found_id;
  return found_id;
end;
$$;

-- One refusal, such as "This practice is full." The wording loses anything that looks personal, as in app errors.
create function public.count_refusal(p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare said text := public.app_error_clean(p_message, 200); today date := public.pacific_today();
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if said = '' then return; end if;
  update public.refusals set times = least(times + 1, 1000000) where day = today and message = said;
  if found then return; end if;
  if (select count(*) from public.refusals where day = today) >= 200 then return; end if;
  insert into public.refusals (day, message) values (today, said)
    on conflict (day, message) do update set times = least(public.refusals.times + 1, 1000000);
end;
$$;

-- A declined renewal opens a case, and closes it again once the payment goes through.
create function public.case_for_failed_renewal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'retrying' then
    insert into public.problem_cases (kind, source_key, user_id, what_happened)
      values ('renewal', 'renewal:' || new.stripe_invoice_id, new.user_id,
        left('A ' || public.fmt_money(new.amount_cents) || ' payment for their '
          || coalesce((select name || ' ' from public.plans where id = new.plan_id), '')
          || 'membership didn''t go through' || coalesce(': ' || nullif(rtrim(new.reason, '.'), ''), '') || '.', 500))
      on conflict (source_key) do nothing;
  elsif new.status = 'paid' then
    update public.problem_cases set closed_at = now(), outcome = 'The payment went through.'
      where source_key = 'renewal:' || new.stripe_invoice_id and closed_at is null;
  end if;
  return null;
end;
$$;
create trigger payment_failures_case after insert or update of status on public.payment_failures
  for each row execute function public.case_for_failed_renewal();

-- So does a refund that the bank sent back.
create function public.case_for_returned_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = new.payment_id;
  insert into public.problem_cases (kind, source_key, user_id, practice_id, what_happened)
    values ('refund', 'refund:' || new.refund_id, pay.user_id,
      (select practice_id from public.signups where id = pay.signup_id),
      left('A ' || public.fmt_money(new.amount_cents) || ' refund came back'
        || coalesce(' (' || nullif(pay.description, '') || ')', '') || ': '
        || public.refund_failed_why(new.reason) || '.', 500))
    on conflict (source_key) do nothing;
  return null;
end;
$$;
create trigger refund_failures_case after insert on public.refund_failures
  for each row execute function public.case_for_returned_refund();

-- "Mark reviewed" on a returned refund in Problems is the same answer, so it closes the case too.
create function public.case_for_reviewed_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.problem_cases set closed_at = now(), closed_by = new.reviewed_by, outcome = left(new.note, 500)
    where source_key = 'refund:' || new.stripe_id and closed_at is null;
  return null;
end;
$$;
create trigger money_check_reviewed_case after insert or update on public.money_check_reviewed
  for each row execute function public.case_for_reviewed_refund();

-- "Report a problem" stays without a name. Its case is where an admin says who is looking into it.
create function public.case_for_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.problem_cases (kind, source_key, message, screen, build, browser, details)
    values ('note', 'note:' || new.id, new.message, new.screen, new.build, new.browser, new.details)
    on conflict (source_key) do nothing;
  return null;
end;
$$;
create trigger app_errors_case after insert on public.app_errors
  for each row when (new.kind = 'note') execute function public.case_for_note();

revoke all on function public.case_for_failed_renewal(), public.case_for_returned_refund(),
  public.case_for_reviewed_refund(), public.case_for_note() from public, anon, authenticated;

-- What was already waiting, without an alert for each.
insert into public.problem_cases (kind, source_key, message, screen, build, browser, details, created_at, last_at,
    told_at)
  select 'note', 'note:' || id, message, screen, build, browser, details, first_at, last_at, now()
  from public.app_errors where kind = 'note';
insert into public.problem_cases (kind, source_key, user_id, what_happened, created_at, last_at, told_at)
  select 'renewal', 'renewal:' || f.stripe_invoice_id, f.user_id,
    left('A ' || public.fmt_money(f.amount_cents) || ' payment for their '
      || coalesce((select name || ' ' from public.plans where id = f.plan_id), '')
      || 'membership didn''t go through' || coalesce(': ' || nullif(rtrim(f.reason, '.'), ''), '') || '.', 500),
    f.first_failed_at, f.last_failed_at, now()
  from public.payment_failures f where f.status = 'retrying';

-- Every five minutes: one email for everything new, however many there are, and one notification in the daytime.
-- Neither says who or what about, because both pass through other companies.
create function public.tell_new_cases() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; kinds text; url text; subject text; at_hour integer;
begin
  perform pg_advisory_xact_lock(hashtext('tell_new_cases'));
  with new as (
    update public.problem_cases set told_at = now() where told_at is null returning id, kind, closed_at
  ), waiting as (select * from new where closed_at is null)
  select count(*), string_agg('Case ' || id || ': ' || case kind
      when 'help' then 'someone asked for help.'
      when 'note' then 'someone reported a problem with the app.'
      when 'renewal' then 'a membership payment was declined.'
      else 'a refund was sent back by the bank.' end, E'\n' order by id)
    into n, kinds from waiting;
  if n = 0 then return 0; end if;
  select site_url || '/#coach/reports' into url from public.settings where id = 1;
  subject := 'The Pod: ' || case when n = 1 then 'a player has a problem' else n || ' new player problems' end;
  perform public.queue_email(p.id, 'app_alert', subject, kinds || E'\n\n'
      || 'See who it is and say that you''re on it: ' || url)
    from public.profiles p where p.role = 'admin' and p.closed_at is null;
  at_hour := extract(hour from now() at time zone 'America/Los_Angeles');
  if at_hour between 8 and 21 then
    perform public.queue_push(p.id, 'app_alert', subject, kinds, '/#coach/reports')
      from public.profiles p where p.role = 'admin' and p.closed_at is null;
  end if;
  return n;
end;
$$;
revoke all on function public.tell_new_cases() from public, anon, authenticated;
grant execute on function public.tell_new_cases() to service_role;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('problem-cases', '*/5 * * * *', 'select public.tell_new_cases()');
  end if;
end;
$$;

-- The list in Club tools: everything open, then the last 100 that were closed.
create function public.admin_problem_cases() returns table(id bigint, kind text, name text, email text, phone text,
  contact text, practice text, what_happened text, message text, screen text, build text, browser text, details text,
  times integer, created_at timestamptz, last_at timestamptz, handled_by_name text, mine boolean,
  closed_at timestamptz, closed_by_name text, outcome text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
    with shown as (
      (select * from public.problem_cases c where c.closed_at is null)
      union all
      (select * from public.problem_cases c where c.closed_at is not null order by c.closed_at desc limit 100)
    )
    select c.id, c.kind, case when c.user_id is not null then public.person_name(c.user_id) end, p.email, p.phone,
      c.contact, case when c.practice_id is not null then public.session_label(c.practice_id) end, c.what_happened,
      c.message, c.screen, c.build, c.browser, c.details, c.times, c.created_at, c.last_at,
      case when c.handled_by is not null then public.person_name(c.handled_by) end,
      coalesce(c.handled_by = auth.uid(), false), c.closed_at,
      case when c.closed_by is not null then public.person_name(c.closed_by) end, c.outcome
    from shown c left join public.profiles p on p.id = c.user_id
    order by (c.closed_at is not null), c.closed_at desc, c.last_at desc, c.id desc;
end;
$$;

-- 'take' puts the admin's name on it, 'leave' takes it off, 'close' ends it with what was done, 'reopen' undoes that.
create function public.admin_update_case(p_case bigint, p_step text, p_outcome text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_step is null or p_step not in ('take', 'leave', 'close', 'reopen') then raise exception 'Unknown step.'; end if;
  update public.problem_cases set
      handled_by = case p_step when 'take' then auth.uid() when 'leave' then null
        when 'close' then coalesce(handled_by, auth.uid()) else handled_by end,
      closed_at = case p_step when 'close' then now() when 'reopen' then null else closed_at end,
      closed_by = case p_step when 'close' then auth.uid() when 'reopen' then null else closed_by end,
      outcome = case p_step when 'close' then left(btrim(coalesce(p_outcome, '')), 500)
        when 'reopen' then '' else outcome end
    where id = p_case;
  if not found then raise exception 'That case is gone. Reload the page.'; end if;
end;
$$;

-- What stopped people over the last days, most often first.
create function public.admin_refusals(p_days integer) returns table(message text, times bigint, last_day date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query select r.message, sum(r.times), max(r.day) from public.refusals r
    where r.day > public.pacific_today() - least(greatest(coalesce(p_days, 30), 1), 366)
    group by r.message order by sum(r.times) desc, r.message limit 30;
end;
$$;

revoke all on function public.ask_for_help(text, text, text, uuid, text, text, text, text),
  public.count_refusal(text), public.admin_problem_cases(), public.admin_update_case(bigint, text, text),
  public.admin_refusals(integer) from public, anon;
grant execute on function public.ask_for_help(text, text, text, uuid, text, text, text, text)
  to anon, authenticated, service_role;
grant execute on function public.count_refusal(text), public.admin_problem_cases(),
  public.admin_update_case(bigint, text, text), public.admin_refusals(integer) to authenticated, service_role;

-- The banner in Club tools counts people waiting for an answer. Declined renewals and refunds are in it already.
do $do$
declare
  source text := pg_get_functiondef('public.coach_problems()'::regprocedure);
  part constant text := $x$  return out;$x$;
begin
  if strpos(source, part) = 0 then raise exception 'The end of coach_problems was not found.'; end if;
  execute replace(source, part, $x$  select count(*) into n from public.problem_cases
    where kind = 'help' and closed_at is null;
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'help_waiting', 'count', n,
      'message', n || case when n = 1 then ' person has' else ' people have' end
        || ' asked for help. See Player problems in Reports.');
  end if;
$x$ || part);
end;
$do$;

-- "Download my data" gains what the player asked and what the app noted about their payments.
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'club_records', public.my_club_records(),$sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The club records in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$
    'problems_and_help', coalesce((
      select jsonb_agg(jsonb_build_object('number', c.id, 'what_happened', c.what_happened, 'message', c.message,
                                          'started_at', c.created_at, 'closed_at', c.closed_at) order by c.id desc)
      from public.problem_cases c where c.user_id = me), '[]'::jsonb),$sql$);
end;
$do$;

-- Closing an account deletes the person's cases.
do $do$
declare
  source text := pg_get_functiondef('public.close_account(uuid)'::regprocedure);
  part constant text := $x$  delete from public.discount_code_tries where user_id = p_user;$x$;
begin
  if strpos(source, part) = 0 then raise exception 'The discount code tries in close_account were not found.'; end if;
  execute replace(source, part, part || $x$
  delete from public.problem_cases where user_id = p_user;$x$);
end;
$do$;

-- Cases go 90 days after they're closed, and after a year whatever happens. Notes go after 90 days, as promised where
-- they're written. Counts are kept for a year.
do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  ending constant text := $x$  return gone;$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.problem_cases where closed_at < now() - interval '90 days'
    or (kind = 'note' and last_at < now() - interval '90 days') or last_at < now() - interval '1 year';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('problem_cases', n);
  delete from public.refusals where day < public.pacific_today() - 366;
  get diagnostics n = row_count; gone := gone || jsonb_build_object('refusals', n);
$x$ || ending);
end;
$do$;
