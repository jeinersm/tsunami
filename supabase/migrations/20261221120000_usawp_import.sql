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
  bad_dates int not null default 0,              -- birthday/expiry cells in the export that were filled in but did not parse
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

-- MM/DD/YYYY, M/D/YYYY or YYYY-MM-DD, each with an optional trailing time (Excel rewrites either form); anything else, or blank, is no date.
create or replace function usawp.parse_date(t text) returns date
language plpgsql immutable as $$
declare s text := trim(coalesce(t, '')); m text[];
begin
  if s = '' then return null; end if;
  begin
    m := regexp_match(s, '^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$');
    if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
    m := regexp_match(s, '^(\d{1,2})/(\d{1,2})/(\d{4})(?:[ T].*)?$');
    if m is not null then return make_date(m[3]::int, m[1]::int, m[2]::int); end if;
  exception when others then return null;
  end;
  return null;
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
           nullif(trim(e ->> 'Gender Pronouns'), '') as pronouns,
           (case when nullif(trim(e ->> 'Date of Birth'), '') is not null
                      and usawp.parse_date(e ->> 'Date of Birth') is null then 1 else 0 end
            + case when nullif(trim(e ->> 'Individual Membership Exp Date'), '') is not null
                        and usawp.parse_date(e ->> 'Individual Membership Exp Date') is null then 1 else 0 end) as bad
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
           n.ord, (select sum(k.bad) from keyed k where k.pkey = n.pkey)::int as bad_dates
    from numbered n where n.rk = 1
  ), blank as (
    select distinct on (k.pkey) k.pkey, k.first_name, k.last_name, k.birthday, k.status, k.membership_type, k.pronouns, k.ord,
           (select sum(k2.bad) from keyed k2 where k2.pkey = k.pkey)::int as bad_dates
    from keyed k
    where k.num is null and not exists (select 1 from numbered n where n.pkey = k.pkey)
    order by k.pkey, k.ord
  ), allp as (
    select pkey, first_name, last_name, birthday, expires, status, membership_type, pronouns, numbers, ord, bad_dates,
           'none'::text as outcome from people
    union all
    select pkey, first_name, last_name, birthday, null, status, membership_type, pronouns, '{}', ord, bad_dates,
           'no_number' from blank
  )
  insert into usawp.run_people (run_id, person, numbers, first_name, last_name, birthday, status, expires,
                                membership_type, pronouns, bad_dates, outcome)
  select new_run, (row_number() over (order by ord))::int, numbers, first_name, last_name, birthday, status, expires,
         membership_type, pronouns, coalesce(bad_dates, 0), outcome
  from allp;

  update usawp.runs set summary = jsonb_build_object(
      'rows', total,
      'people', (select count(*) from usawp.run_people p where p.run_id = runs.id),
      'no_number', (select count(*) from usawp.run_people p where p.run_id = runs.id and p.outcome = 'no_number'))
  where id = new_run;

  perform usawp.match(new_run);

  return public.coach_usawp_preview(new_run);
end;
$$;

-- Export pronouns -> the app's options; anything else is not filled.
create or replace function usawp.map_pronouns(t text) returns text
language sql immutable as $$
  select case lower(regexp_replace(coalesce(t, ''), '\s', '', 'g'))
    when 'he/him/his/himself' then 'he/him'
    when 'she/her/hers/herself' then 'she/her'
    when 'they/them/theirs/themselves' then 'they/them'
    when 'ze/hir/zir/hirs/zirs/hirself/zirself' then 'ze/zir'
  end
$$;

-- Find each staged person's candidates among open accounts and unlinked TeamUp people, apply the spec's rules in
-- order (a remembered "not the same" removes a candidate first), and set outcome, reason and candidates.
create or replace function usawp.match(p_run uuid) returns void
language plpgsql security definer set search_path = public, usawp, teamup as $$
begin
  update usawp.run_people set outcome = 'none', reason = null, candidates = null
  where run_id = p_run and outcome <> 'no_number';

  with p as (
    select rp.person, rp.numbers, rp.birthday as pbd, rp.expires as pexp, rp.status as pstatus, rp.pronouns as ppron,
           teamup.norm_name(coalesce(rp.first_name, '') || ' ' || coalesce(rp.last_name, '')) as fullname,
           teamup.norm_name(rp.last_name) as lastname
    from usawp.run_people rp
    where rp.run_id = p_run and rp.outcome <> 'no_number'
  ), recs as (
    select 'account'::text as kind, pr.id, trim(pr.first_name || ' ' || pr.last_name) as name,
           array[teamup.norm_name(pr.first_name || ' ' || pr.last_name)] as names,
           pr.birthday, pr.usaw_number as num, pr.usaw_expires as expires, pr.usaw_status as status, pr.pronouns
    from public.profiles pr where pr.closed_at is null
    union all
    select 'teamup', c.id, c.name, array(select teamup.norm_name(x) from unnest(c.name || c.other_names) x),
           c.birthday, c.usaw_number, c.usaw_expires, c.usaw_status, c.pronouns
    from teamup.customers c where c.linked_user is null
  ), answers as (
    -- an answer about a TeamUp person who has since linked counts for their account
    select coalesce(a.profile_id, c.linked_user) as acct, a.customer_id as cust, a.member_number, a.answer
    from usawp.answers a left join teamup.customers c on c.id = a.customer_id
  ), said as (
    select p.person, r.kind, r.id,
           bool_or(a.answer = 'same') as same, bool_or(a.answer = 'not_same') as rejected
    from p
    join answers a on a.member_number = any (p.numbers)
    join recs r on (r.kind = 'account' and r.id = a.acct) or (r.kind = 'teamup' and r.id = a.cust)
    group by 1, 2, 3
  ), pairs as (
    select p.person, p.numbers, p.pbd, p.pexp, p.pstatus, p.ppron, r.kind, r.id, r.name, r.birthday, r.num, r.expires,
           r.status, r.pronouns,
           coalesce(s.same, false) as same, coalesce(s.rejected, false) as rejected,
           (r.num = any (p.numbers)) as num_hit,
           (p.fullname = any (r.names)) as name_eq,
           (p.pbd is not null and r.birthday = p.pbd) as bd_eq,
           exists (select 1 from unnest(r.names) n
                   where p.lastname is not null and n <> p.fullname
                     and right(n, length(p.lastname) + 1) = ' ' || p.lastname) as last_eq
    from p cross join recs r
    left join said s on s.person = p.person and s.kind = r.kind and s.id = r.id
  ), ranked as (
    select *, case
      when same then 1
      when num_hit then 2
      when name_eq and bd_eq then 3
      when last_eq and bd_eq and not name_eq then 4
      when name_eq and (birthday is null or pbd is null) then 5
      when name_eq and birthday <> pbd then 6
    end as rule
    from pairs where not rejected
  ), best as (
    select *, min(rule) over (partition by person) as best_rule
    from ranked where rule is not null
  ), chosen as (
    select *, count(*) over (partition by person) as n,
           (rule = 1 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as confirmed_differs,
           (rule = 3 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as review_differs
    from best where rule = best_rule
  ), filled as (
    select *,
      case when confirmed_differs then '{}'::text[] else array_remove(array[
        case when numbers[1] ~ '^\d{6,7}$' and num is distinct from numbers[1] then 'usaw_number' end,
        case when pexp is not null and (expires is null or pexp > expires) then 'usaw_expires' end,
        case when birthday is null and pbd is not null then 'birthday' end,
        case when btrim(coalesce(pronouns, '')) = '' and usawp.map_pronouns(ppron) is not null then 'pronouns' end,
        case when pstatus is distinct from status then 'usaw_status' end], null) end as would_fill,
      count(*) filter (where n = 1) over (partition by kind, id) as wanted_by
    from chosen
  ), verdict as (
    select person,
           max(n) as n, max(rule) as rule, bool_and(confirmed_differs) as confirmed_differs,
           bool_and(review_differs) as review_differs, bool_or(wanted_by > 1) as shared,
           bool_and(cardinality(would_fill) = 0) as nothing,
           jsonb_agg(jsonb_build_object(
             'kind', kind, 'id', id, 'name', name, 'birthday', birthday, 'usaw_number', num, 'usaw_expires', expires,
             'usaw_status', status, 'would_fill', to_jsonb(would_fill)) order by kind, name, id) as candidates
    from filled group by person
  ), result as (
    select person, candidates,
      case when shared or n > 1 then 'review'
           when rule = 1 then case when confirmed_differs or nothing then 'no_change' else 'fill' end
           when rule = 2 then case when nothing then 'no_change' else 'fill' end
           when rule = 3 and not review_differs then case when nothing then 'no_change' else 'fill' end
           else 'review' end as outcome,
      case when shared then 'shared_record'
           when n > 1 then 'several'
           when rule = 1 then case when confirmed_differs then 'number_differs' else 'remembered' end
           when rule = 2 then 'number'
           when rule = 3 then case when review_differs then 'number_differs' else 'name_birthday' end
           when rule = 4 then 'first_name_differs'
           when rule = 5 then 'name_only'
           when rule = 6 then 'birthday_differs'
      end as reason
    from verdict
  )
  update usawp.run_people rp
  set outcome = r.outcome, reason = r.reason, candidates = r.candidates
  from result r
  where rp.run_id = p_run and rp.person = r.person;
end;
$$;

-- What a staged run would do: counts and the people in each group.
create or replace function public.coach_usawp_preview(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp as $$
declare r usawp.runs; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;

  with live as (
    -- candidates with the latest remembered answer for each (answers are read live, never copied into the run)
    select rp.*,
      coalesce((select jsonb_agg(c.value || jsonb_build_object('answer', (
                  select a.answer from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
                  where a.member_number = any (rp.numbers)
                    and ((c.value ->> 'kind' = 'account'
                          and (a.profile_id = (c.value ->> 'id')::uuid or tc.linked_user = (c.value ->> 'id')::uuid))
                      or (c.value ->> 'kind' = 'teamup' and a.customer_id = (c.value ->> 'id')::uuid))
                  order by a.answered_at desc, a.id limit 1)) order by c.ord)
                from jsonb_array_elements(rp.candidates) with ordinality c(value, ord)), '[]'::jsonb) as cands
    from usawp.run_people rp where rp.run_id = p_run
  ), pp as materialized (
    select l.person, l.outcome, l.bad_dates, x.answer,
           (l.status in ('Action Required', 'Unpaid', 'Invalid')
            and ((l.outcome in ('fill', 'no_change') and l.reason is distinct from 'number_differs')
                 or (l.outcome = 'review' and x.answer = 'same'))) as needs_action,
           jsonb_build_object(
             'person', l.person, 'numbers', to_jsonb(l.numbers), 'first_name', l.first_name, 'last_name', l.last_name,
             'birthday', l.birthday, 'status', l.status, 'expires', l.expires, 'membership_type', l.membership_type,
             'pronouns', l.pronouns, 'outcome', l.outcome, 'reason', l.reason,
             'candidates', l.cands, 'answer', x.answer) as j
    from live l
    cross join lateral (select case
      when exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' = 'same') then 'same'
      when jsonb_array_length(l.cands) > 0
           and not exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' is distinct from 'not_same') then 'not_same'
      end as answer) x
  )
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'people', count(*),
      'fill', count(*) filter (where outcome = 'fill'),
      'review', count(*) filter (where outcome = 'review'),
      'no_change', count(*) filter (where outcome = 'no_change'),
      'none', count(*) filter (where outcome = 'none'),
      'no_number', count(*) filter (where outcome = 'no_number'),
      'needs_action', count(*) filter (where needs_action),
      'bad_dates', count(*) filter (where bad_dates > 0)),
    'fill', coalesce(jsonb_agg(j order by person) filter (where outcome = 'fill'), '[]'),
    'review', coalesce(jsonb_agg(j order by person) filter (where outcome = 'review'), '[]'),
    'no_change', coalesce(jsonb_agg(j order by person) filter (where outcome = 'no_change'), '[]'),
    'none', coalesce(jsonb_agg(j order by person) filter (where outcome = 'none'), '[]'),
    'needs_action', coalesce(jsonb_agg(j order by person) filter (where needs_action), '[]'))
  into res from pp;
  return res || jsonb_build_object('run', to_jsonb(r));
end;
$$;

revoke all on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid) from public, anon;
grant execute on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid) to authenticated;
