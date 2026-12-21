-- USA Water Polo membership import: staging tables, per-player membership status, and the staging step.
-- The export is staged here and nothing on a player changes until a later step applies it. Gender is never read or stored.

create schema if not exists usawp;
revoke all on schema usawp from public, anon, authenticated;

-- Status shown on the player's account and on the TeamUp record (filled by the import, not editable by the player:
-- these columns are deliberately left out of the profiles update grant).
alter table public.profiles
  add column if not exists usaw_status text,
  add column if not exists usaw_status_as_of date;
alter table teamup.customers
  add column if not exists usaw_expires date,
  add column if not exists usaw_status text,
  add column if not exists usaw_status_as_of date;

-- Everyone USA Water Polo has told us about, as of the last applied import (written when a run is applied).
create table usawp.roster (
  member_number text primary key,
  first_name text,
  last_name text,
  birthday date,
  status text,
  expires date,
  membership_type text,
  pronouns text,
  first_seen_run uuid,
  last_seen_run uuid,
  updated_at timestamptz not null default now()
);

create table usawp.runs (
  id uuid primary key default gen_random_uuid(),
  staged_by uuid references public.profiles (id) on delete set null,
  file_name text,
  export_date date not null,
  staged_at timestamptz not null default now(),
  status text not null default 'staged' check (status in ('staged', 'applied', 'superseded')),
  applied_at timestamptz,
  summary jsonb
);
create index usawp_runs_staged_by_idx on usawp.runs (staged_by);

create table usawp.run_people (
  run_id uuid not null references usawp.runs (id) on delete cascade,
  person int not null,
  numbers text[] not null default '{}',          -- the kept number first, then any folded duplicates
  first_name text,
  last_name text,
  birthday date,
  status text,
  expires date,
  membership_type text,
  pronouns text,
  outcome text not null default 'none' check (outcome in ('fill', 'review', 'none', 'no_change', 'no_number')),
  reason text,
  candidates jsonb,
  primary key (run_id, person)
);

-- A remembered answer: "this member number is / is not this record".
create table usawp.answers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete cascade,
  customer_id uuid references teamup.customers (id) on delete cascade,
  member_number text not null,
  answer text not null check (answer in ('same', 'not_same')),
  answered_by uuid references public.profiles (id) on delete set null,
  answered_at timestamptz not null default now(),
  check (num_nonnulls(profile_id, customer_id) = 1)
);
create index usawp_answers_profile_idx on usawp.answers (profile_id);
create index usawp_answers_customer_idx on usawp.answers (customer_id);
create index usawp_answers_answered_by_idx on usawp.answers (answered_by);
create index usawp_answers_number_idx on usawp.answers (member_number);

revoke all on all tables in schema usawp from public, anon, authenticated;

-- MM/DD/YYYY, M/D/YYYY or YYYY-MM-DD (Excel rewrites either form); anything else, or blank, is no date.
create or replace function usawp.parse_date(t text) returns date
language plpgsql immutable as $$
declare s text := trim(coalesce(t, '')); m text[];
begin
  if s = '' then return null; end if;
  begin
    m := regexp_match(s, '^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$');
    if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
    m := regexp_match(s, '^(\d{1,2})/(\d{1,2})/(\d{4})$');
    if m is not null then return make_date(m[3]::int, m[1]::int, m[2]::int); end if;
  exception when others then return null;
  end;
  return null;
end;
$$;

-- Minimal preview of a run; the matching step replaces this with the full one.
create or replace function public.coach_usawp_preview(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp as $$
declare r usawp.runs;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;
  return jsonb_build_object(
    'run', to_jsonb(r),
    'counts', jsonb_build_object(
      'people', (select count(*) from usawp.run_people where run_id = p_run),
      'no_number', (select count(*) from usawp.run_people where run_id = p_run and outcome = 'no_number')));
end;
$$;

-- Stage an export. p_rows is an array of objects keyed by the CSV header, all values strings.
create or replace function public.coach_usawp_stage(p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare
  new_run uuid;
  col text;
  total int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows.';
  end if;
  foreach col in array array['First Name', 'Last Name', 'Date of Birth', 'Individual Membership Memb No.',
                             'Individual Membership Exp Date'] loop
    if not exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) = 'object' and e ? col) then
      raise exception 'The file is missing the "%" column.', col;
    end if;
  end loop;
  total := jsonb_array_length(p_rows);

  update usawp.runs set status = 'superseded' where status = 'staged';
  insert into usawp.runs (staged_by, file_name, export_date, summary)
  values (auth.uid(), left(p_file, 200), (now() at time zone 'America/Los_Angeles')::date,
          jsonb_build_object('rows', total))
  returning id into new_run;

  with src as (
    select ord,
           nullif(trim(e ->> 'First Name'), '') as first_name,
           nullif(trim(e ->> 'Last Name'), '') as last_name,
           usawp.parse_date(e ->> 'Date of Birth') as birthday,
           nullif(regexp_replace(coalesce(e ->> 'Individual Membership Memb No.', ''), '\s', '', 'g'), '') as num,
           usawp.parse_date(e ->> 'Individual Membership Exp Date') as expires,
           nullif(trim(e ->> 'Individual Membership Status'), '') as status,
           nullif(trim(e ->> 'Individual Membership Membership Type'), '') as membership_type,
           nullif(trim(e ->> 'Gender Pronouns'), '') as pronouns
    from jsonb_array_elements(p_rows) with ordinality as t(e, ord)
    where jsonb_typeof(e) = 'object'
  ), keyed as (
    select *, teamup.norm_name(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) || '|'
              || coalesce(birthday::text, '') as pkey
    from src
    where coalesce(first_name, last_name) is not null
  ), numbered as (
    -- the kept row is the one with the latest expiry (no expiry last, then the later row in the file)
    select *, row_number() over (partition by pkey order by expires desc nulls last, ord desc) as rk
    from keyed where num is not null
  ), people as (
    select n.pkey, n.first_name, n.last_name, n.birthday, n.expires, n.status, n.membership_type, n.pronouns,
           (select array_agg(x.num order by x.rk) from (
              select distinct on (num) num, rk from numbered m where m.pkey = n.pkey order by num, rk) x) as numbers,
           n.ord
    from numbered n where n.rk = 1
  ), blank as (
    select distinct on (k.pkey) k.pkey, k.first_name, k.last_name, k.birthday, k.status, k.membership_type, k.pronouns, k.ord
    from keyed k
    where k.num is null and not exists (select 1 from numbered n where n.pkey = k.pkey)
    order by k.pkey, k.ord
  ), allp as (
    select pkey, first_name, last_name, birthday, expires, status, membership_type, pronouns, numbers, ord,
           'none'::text as outcome from people
    union all
    select pkey, first_name, last_name, birthday, null, status, membership_type, pronouns, '{}', ord,
           'no_number' from blank
  )
  insert into usawp.run_people (run_id, person, numbers, first_name, last_name, birthday, status, expires,
                                membership_type, pronouns, outcome)
  select new_run, (row_number() over (order by ord))::int, numbers, first_name, last_name, birthday, status, expires,
         membership_type, pronouns, outcome
  from allp;

  update usawp.runs set summary = jsonb_build_object(
      'rows', total,
      'people', (select count(*) from usawp.run_people p where p.run_id = runs.id),
      'no_number', (select count(*) from usawp.run_people p where p.run_id = runs.id and p.outcome = 'no_number'))
  where id = new_run;

  return public.coach_usawp_preview(new_run);
end;
$$;

revoke all on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid) from public, anon;
grant execute on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid) to authenticated;
