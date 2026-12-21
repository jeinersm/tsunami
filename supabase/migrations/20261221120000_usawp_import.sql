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
  staged_at timestamptz not null default clock_timestamp(),   -- wall clock: two runs staged in one transaction still order
  status text not null default 'staged' check (status in ('staged', 'applied', 'superseded')),
  applied_at timestamptz,
  applied_by uuid references public.profiles (id) on delete set null,
  summary jsonb
);
create index usawp_runs_staged_by_idx on usawp.runs (staged_by);
create index usawp_runs_applied_by_idx on usawp.runs (applied_by);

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
-- The import's log lines are found by the record they name when a TeamUp person links, merges or closes their account.
create index if not exists activity_log_usawp_record_idx on public.activity_log ((details ->> 'record'))
  where action in ('usawp_fill', 'usawp_answer', 'usawp_undo');
-- No policies: only the security-definer functions below read or write these (defence in depth, like teamup.closed_people).
alter table usawp.roster enable row level security;
alter table usawp.runs enable row level security;
alter table usawp.run_people enable row level security;
alter table usawp.answers enable row level security;

-- MM/DD/YYYY, M/D/YYYY or YYYY-MM-DD, each with an optional trailing time (Excel rewrites either form); anything else, or blank, is no date.
create or replace function usawp.parse_date(t text) returns date
language plpgsql immutable set search_path = '' as $$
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
  nameless int;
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
  -- rows with neither a first nor a last name can't be matched or folded: counted, like rows with no member number
  select count(*) into nameless from jsonb_array_elements(p_rows) e
  where jsonb_typeof(e) = 'object' and nullif(trim(e ->> 'First Name'), '') is null and nullif(trim(e ->> 'Last Name'), '') is null;

  update usawp.runs set status = 'superseded' where status = 'staged';
  -- People of runs that can no longer be applied go: their candidates hold names, birthdays and numbers of accounts and
  -- TeamUp people that may since have closed or been deleted. Each run's summary keeps the history line.
  delete from usawp.run_people where run_id in (select id from usawp.runs where status <> 'staged');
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
    -- rows fold on name and birthday; a row with no birthday is a person of its own (two such rows may be two people)
    select *, case when birthday is null then 'row ' || ord
                   else teamup.norm_name(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) || '|' || birthday::text end as pkey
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
      'no_number', (select count(*) from usawp.run_people p where p.run_id = runs.id and p.outcome = 'no_number'),
      'no_name', nameless)
  where id = new_run;

  perform usawp.match(new_run);

  return public.coach_usawp_preview(new_run);
end;
$$;

-- Export pronouns -> the app's options; anything else (including the ze/hir/zir form, no longer offered) is not filled.
create or replace function usawp.map_pronouns(t text) returns text
language sql immutable set search_path = '' as $$
  select case lower(regexp_replace(coalesce(t, ''), '\s', '', 'g'))
    when 'he/him/his/himself' then 'he/him'
    when 'she/her/hers/herself' then 'she/her'
    when 'they/them/theirs/themselves' then 'they/them'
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
    -- record numbers are trimmed before they are compared or judged valid
    select 'account'::text as kind, pr.id, trim(pr.first_name || ' ' || pr.last_name) as name,
           array[teamup.norm_name(pr.first_name || ' ' || pr.last_name)] as names,
           pr.birthday, nullif(btrim(pr.usaw_number), '') as num, pr.usaw_expires as expires, pr.usaw_status as status, pr.pronouns
    from public.profiles pr where pr.closed_at is null
    union all
    select 'teamup', c.id, c.name, array(select teamup.norm_name(x) from unnest(c.name || c.other_names) x),
           c.birthday, nullif(btrim(c.usaw_number), ''), c.usaw_expires, c.usaw_status, c.pronouns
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
           -- a remembered confirmation keeps its record; only the other contender goes to review
           bool_and(review_differs) as review_differs, bool_or(wanted_by > 1 and rule <> 1) as shared,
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

-- Each staged person as the preview shows them, with answers read live from usawp.answers (never copied into the run).
-- targets: the records Apply would write into (a sure match, or a candidate answered "same" on a card).
-- conflict: another person in the run would write into one of the same records, or would write a member number this
-- person also has into another record (two rows that didn't fold), so Apply skips both.
create or replace function usawp.people_live(p_run uuid)
returns table (person int, outcome text, bad_dates int, needs_action boolean, conflict boolean, targets jsonb, j jsonb)
language sql stable set search_path = public, usawp, teamup as $$
  with live as (
    -- each candidate gets the latest answer about that record and any of the person's numbers; an answer about a
    -- TeamUp person who has since linked counts for their account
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
  ), ans as (
    select l.*, x.answer,
      coalesce((select jsonb_agg(jsonb_build_object('kind', e ->> 'kind', 'id', e ->> 'id'))
                from jsonb_array_elements(l.cands) e
                where (l.outcome = 'review' and e ->> 'answer' = 'same')
                   or (l.outcome in ('fill', 'no_change') and l.reason is distinct from 'number_differs'
                       and e ->> 'answer' is distinct from 'not_same')), '[]'::jsonb) as targets
    from live l
    cross join lateral (select case
      when exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' = 'same') then 'same'
      when jsonb_array_length(l.cands) > 0
           and not exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' is distinct from 'not_same') then 'not_same'
      end as answer) x
  ), hits as (
    select a.person, t.value as rec from ans a, jsonb_array_elements(a.targets) t
  ), clash as (
    select h.person from hits h join hits o on o.rec = h.rec and o.person <> h.person
    union
    select a.person from ans a join ans b on b.person <> a.person and a.numbers && b.numbers
    where a.targets <> '[]'::jsonb and b.targets <> '[]'::jsonb
  )
  select a.person, a.outcome, a.bad_dates,
    (a.status in ('Action Required', 'Unpaid', 'Invalid')
     and ((a.outcome in ('fill', 'no_change') and a.reason is distinct from 'number_differs')
          or (a.outcome = 'review' and a.answer = 'same'))),
    k.person is not null, a.targets,
    jsonb_build_object(
      'person', a.person, 'numbers', to_jsonb(a.numbers), 'first_name', a.first_name, 'last_name', a.last_name,
      'birthday', a.birthday, 'status', a.status, 'expires', a.expires, 'membership_type', a.membership_type,
      'pronouns', a.pronouns, 'outcome', a.outcome, 'reason', a.reason,
      'candidates', a.cands, 'answer', a.answer, 'conflict', k.person is not null)
  from ans a left join clash k on k.person = a.person
$$;

-- What a staged run would do: counts and the people in each group.
create or replace function public.coach_usawp_preview(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp as $$
declare r usawp.runs; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;

  select jsonb_build_object(
    'counts', jsonb_build_object(
      'people', count(*),
      'fill', count(*) filter (where outcome = 'fill'),
      'review', count(*) filter (where outcome = 'review'),
      'no_change', count(*) filter (where outcome = 'no_change'),
      'none', count(*) filter (where outcome = 'none'),
      'no_number', count(*) filter (where outcome = 'no_number'),
      'no_name', coalesce((r.summary ->> 'no_name')::int, 0),
      'needs_action', count(*) filter (where needs_action),
      'conflicts', count(*) filter (where conflict),
      'bad_dates', count(*) filter (where bad_dates > 0)),
    'fill', coalesce(jsonb_agg(j order by person) filter (where outcome = 'fill'), '[]'),
    'review', coalesce(jsonb_agg(j order by person) filter (where outcome = 'review'), '[]'),
    'no_change', coalesce(jsonb_agg(j order by person) filter (where outcome = 'no_change'), '[]'),
    'none', coalesce(jsonb_agg(j order by person) filter (where outcome = 'none'), '[]'),
    'needs_action', coalesce(jsonb_agg(j order by person) filter (where needs_action), '[]'),
    'conflicts', coalesce(jsonb_agg(j order by person) filter (where conflict), '[]'))
  into res from usawp.people_live(p_run);
  return res || jsonb_build_object('run', to_jsonb(r));
end;
$$;

-- Answer a card: 'same' / 'not_same' remember the answer for each of the person's numbers (replacing earlier answers
-- about that record and those numbers); 'later' takes back what was answered since this run was staged.
-- Matching is not re-run: the preview and Apply read answers live. Returns the person's updated preview entry.
-- Each answer (and each "later" that takes one back) writes a usawp_answer log line naming the record, never the number.
create or replace function public.coach_usawp_answer(p_run uuid, p_person int, p_kind text, p_id uuid, p_answer text)
returns jsonb
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare r usawp.runs; nums text[]; res jsonb; nm text; taken int; actor uuid := public.current_actor();
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_answer is null or p_answer not in ('same', 'not_same', 'later') then raise exception 'Unknown answer.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;
  if r.status <> 'staged' then raise exception 'This import can no longer be changed: upload the export again.'; end if;
  if p_kind = 'account' then
    select trim(p.first_name || ' ' || p.last_name) into nm from public.profiles p where p.id = p_id and p.closed_at is null;
    if not found then raise exception 'That player has closed their account since this export was uploaded.'; end if;
  elsif p_kind = 'teamup' then
    select c.name into nm from teamup.customers c where c.id = p_id;
    if not found then raise exception 'That TeamUp person is no longer on file: upload the export again.'; end if;
  end if;
  select rp.numbers into nums from usawp.run_people rp
  where rp.run_id = p_run and rp.person = p_person and cardinality(rp.numbers) > 0
    and exists (select 1 from jsonb_array_elements(rp.candidates) c
                where c ->> 'kind' = p_kind and (c ->> 'id')::uuid = p_id);
  if not found then raise exception 'That match is not on this import.'; end if;

  delete from usawp.answers a
  where a.member_number = any (nums)
    and ((p_kind = 'account' and (a.profile_id = p_id
                                  or a.customer_id in (select c.id from teamup.customers c where c.linked_user = p_id)))
      or (p_kind = 'teamup' and a.customer_id = p_id))
    and (p_answer <> 'later' or a.answered_at >= r.staged_at);
  get diagnostics taken = row_count;

  if p_answer <> 'later' then
    insert into usawp.answers (profile_id, customer_id, member_number, answer, answered_by, answered_at)
    select case when p_kind = 'account' then p_id end, case when p_kind = 'teamup' then p_id end,
           n, p_answer, auth.uid(), clock_timestamp()
    from unnest(nums) n;
  end if;

  if p_answer <> 'later' or taken > 0 then
    insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
    values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_answer',
            case when p_kind = 'account' then p_id end, coalesce(nm, ''),
            case p_answer when 'same' then 'Confirmed a USA Water Polo import match for '
                          when 'not_same' then 'Rejected a USA Water Polo import match for '
                          else 'Took back a USA Water Polo import answer for ' end || coalesce(nullif(nm, ''), 'someone'),
            jsonb_build_object('run', p_run, 'kind', p_kind, 'record', p_id, 'answer', p_answer));
  end if;

  select l.j into res from usawp.people_live(p_run) l where l.person = p_person;
  return res;
end;
$$;

-- Forget a remembered answer. Details already filled in stay. Writes a usawp_undo log line naming the record.
create or replace function public.coach_usawp_undo(p_answer uuid) returns void
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare a usawp.answers; nm text; actor uuid := public.current_actor();
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  delete from usawp.answers x where x.id = p_answer returning x.* into a;
  if not found then raise exception 'That answer was not found.'; end if;
  nm := coalesce((select nullif(trim(p.first_name || ' ' || p.last_name), '') from public.profiles p where p.id = a.profile_id),
                 (select c.name from teamup.customers c where c.id = a.customer_id), '');
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
  values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_undo', a.profile_id, nm,
          'Forgot a remembered USA Water Polo answer for ' || coalesce(nullif(nm, ''), 'someone'),
          jsonb_build_object('kind', case when a.profile_id is not null then 'account' else 'teamup' end,
                             'record', coalesce(a.profile_id, a.customer_id), 'answer', a.answer));
end;
$$;

-- Remembered answers, newest first.
create or replace function public.coach_usawp_answers() returns jsonb
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'kind', case when a.profile_id is not null then 'account' else 'teamup' end,
           'record_id', coalesce(a.profile_id, a.customer_id),
           'name', coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), c.name, ''),
           'member_number', a.member_number, 'answer', a.answer,
           'answered_by', case when a.answered_by is not null then public.person_name(a.answered_by) end,
           'answered_at', a.answered_at) order by a.answered_at desc, a.id), '[]'::jsonb)
  into res
  from usawp.answers a
  left join public.profiles p on p.id = a.profile_id
  left join teamup.customers c on c.id = a.customer_id;
  return res;
end;
$$;

-- Apply a staged run: fill each sure match and each card answered "same" by the spec's fill rules, set the membership
-- status and its date, write the roster, and mark the run applied. Answers are read live.
create or replace function public.coach_usawp_apply(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare
  r usawp.runs;
  actor uuid := public.current_actor();
  prev_actor text := coalesce(current_setting('app.actor', true), '');
  labels constant jsonb := '{"usaw_number": "member number", "usaw_expires": "expiry", "birthday": "birthday",
                             "pronouns": "pronouns", "usaw_status": "membership status"}';
  t record;
  cur record;
  ch text[];
  filled int := 0;
  by_field jsonb := '{"usaw_number": 0, "usaw_expires": 0, "birthday": 0, "pronouns": 0, "usaw_status": 0}';
  confirmed int;
  skipped_review int;
  conflicts int;
  f text;
  ppl jsonb;
  res jsonb;
  last_applied timestamptz;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run for update;
  if not found then raise exception 'That import was not found.'; end if;
  if r.status = 'applied' then raise exception 'This import was already applied.'; end if;
  if r.staged_at < now() - interval '1 day' then
    raise exception 'Upload the export again: this one is more than a day old.';
  end if;
  -- any later run counts, whatever its status: two uploads at once can both be left 'staged'
  if r.status = 'superseded' or exists (select 1 from usawp.runs o where o.id <> r.id and o.staged_at > r.staged_at) then
    raise exception 'Upload the export again: a newer one was uploaded since.';
  end if;

  -- an answer given since the last applied import has not been applied yet (it may have been given on this run or on
  -- an upload this one replaced); an older one has, and its record may have changed since
  select coalesce(max(o.applied_at), '-infinity') into last_applied from usawp.runs o where o.status = 'applied';

  -- one read of the people, their live answers and conflicts, used for the counts and the fills
  select coalesce(jsonb_agg(to_jsonb(l) - 'j'), '[]'::jsonb) into ppl from usawp.people_live(p_run) l;
  select count(*) filter (where outcome = 'review' and targets <> '[]'::jsonb and not conflict),
         count(*) filter (where outcome = 'review' and targets = '[]'::jsonb and not conflict),
         count(*) filter (where conflict)
  into confirmed, skipped_review, conflicts
  from jsonb_to_recordset(ppl) as l(outcome text, targets jsonb, conflict boolean);

  for t in
    select l.person, l.outcome, x.value ->> 'kind' as kind, (x.value ->> 'id')::uuid as id,
           rp.numbers, rp.birthday as pbd, rp.expires as pexp, rp.status as pstatus, usawp.map_pronouns(rp.pronouns) as ppron
    from jsonb_to_recordset(ppl) as l(person int, outcome text, targets jsonb, conflict boolean)
    join usawp.run_people rp on rp.run_id = p_run and rp.person = l.person
    cross join lateral jsonb_array_elements(l.targets) x
    where not l.conflict
    order by l.person, x.value ->> 'id'
  loop
    if t.kind = 'account' then
      select nullif(btrim(p.usaw_number), '') as num, p.usaw_expires as exp, p.birthday as bd, p.pronouns as pron,
             p.usaw_status as st, p.usaw_status_as_of as asof, trim(p.first_name || ' ' || p.last_name) as name
      into cur from public.profiles p where p.id = t.id and p.closed_at is null for update;
    else
      select nullif(btrim(c.usaw_number), '') as num, c.usaw_expires as exp, c.birthday as bd, c.pronouns as pron,
             c.usaw_status as st, c.usaw_status_as_of as asof, c.name
      into cur from teamup.customers c where c.id = t.id for update;
    end if;
    if not found then continue; end if;
    -- a valid number that isn't one of the person's: only a card confirmed since the last import replaces it; after an
    -- earlier confirmation the player has typed another number since, so change nothing (status included). A card
    -- answered "Same person" on two records comes back as a card each month, so the answer's age decides, not the card.
    if cur.num ~ '^\d{6,7}$' and not (cur.num = any (t.numbers))
       and not (t.outcome = 'review' and exists (
         select 1 from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
         where a.answer = 'same' and a.member_number = any (t.numbers) and a.answered_at > last_applied
           and ((t.kind = 'account' and (a.profile_id = t.id or tc.linked_user = t.id))
             or (t.kind = 'teamup' and a.customer_id = t.id)))) then
      continue;
    end if;

    ch := array_remove(array[
      case when t.numbers[1] ~ '^\d{6,7}$' and cur.num is distinct from t.numbers[1] then 'usaw_number' end,
      case when t.pexp is not null and (cur.exp is null or t.pexp > cur.exp) then 'usaw_expires' end,
      case when cur.bd is null and t.pbd is not null then 'birthday' end,
      case when btrim(coalesce(cur.pron, '')) = '' and t.ppron is not null then 'pronouns' end,
      case when cur.st is distinct from t.pstatus then 'usaw_status' end], null);
    if cardinality(ch) = 0 and cur.asof is not distinct from r.export_date then continue; end if;

    if t.kind = 'account' then
      -- The import writes its own usawp_fill line below. Setting app.actor to the player makes zz_activity treat this
      -- as the player's own edit, so it adds no second "profile_edited" line; restored right after. Any future
      -- profiles trigger must not take current_actor() as the editor during Apply: here it is the player, not the coach.
      perform set_config('app.actor', t.id::text, true);
      perform set_config('usawp.applying', 'on', true);   -- keeps usawp_clear_status from clearing the status written below
      update public.profiles set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date
      where id = t.id;
      perform set_config('app.actor', prev_actor, true);
      perform set_config('usawp.applying', 'off', true);
    else
      update teamup.customers set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date,
        updated_at = case when cardinality(ch) > 0 then now() else updated_at end
      where id = t.id;
    end if;

    if cardinality(ch) > 0 then
      filled := filled + 1;
      foreach f in array ch loop
        by_field := jsonb_set(by_field, array[f], to_jsonb((by_field ->> f)::int + 1));
      end loop;
      -- which fields changed, never their values
      insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
      values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_fill',
              case when t.kind = 'account' then t.id end, coalesce(cur.name, ''),
              'Filled in ' || coalesce(nullif(cur.name, ''), 'someone') || '''s USA Water Polo details from the import: '
                || (select string_agg(labels ->> x, ', ' order by o) from unnest(ch) with ordinality u(x, o)),
              jsonb_build_object('run', p_run, 'kind', t.kind, 'record', t.id, 'fields', to_jsonb(ch)));
    end if;
  end loop;

  -- the roster: every number of every person, folded numbers too; numbers absent from this export stay. One number can
  -- sit with two people (rows that didn't fold: another spelling, a missing birthday): keep one row per number, from
  -- the person whose own number it is, then the latest expiry
  insert into usawp.roster as ro (member_number, first_name, last_name, birthday, status, expires, membership_type, pronouns,
                                  first_seen_run, last_seen_run, updated_at)
  select distinct on (n) n, rp.first_name, rp.last_name, rp.birthday, rp.status, rp.expires, rp.membership_type, rp.pronouns,
         p_run, p_run, now()
  from usawp.run_people rp cross join unnest(rp.numbers) n
  where rp.run_id = p_run
  order by n, (n = rp.numbers[1]) desc, rp.expires desc nulls last, rp.person
  on conflict (member_number) do update set
    first_name = excluded.first_name, last_name = excluded.last_name, birthday = excluded.birthday, status = excluded.status,
    expires = excluded.expires, membership_type = excluded.membership_type, pronouns = excluded.pronouns,
    first_seen_run = coalesce(ro.first_seen_run, excluded.first_seen_run), last_seen_run = excluded.last_seen_run,
    updated_at = excluded.updated_at;

  res := jsonb_build_object('filled', filled, 'by_field', by_field, 'confirmed', confirmed,
                            'skipped_review', skipped_review, 'conflicts', conflicts);
  -- wall clock: an answer given after this Apply, in the same transaction, is still newer than it
  update usawp.runs set status = 'applied', applied_at = clock_timestamp(), applied_by = actor, summary = coalesce(summary, '{}') || res
  where id = p_run;
  -- the run's people go (their candidates name accounts and TeamUp people); the summary keeps the history line
  delete from usawp.run_people where run_id = p_run;
  return res;
end;
$$;

-- The last applied import, for the tab's header line; null if there is none.
create or replace function public.coach_usawp_last() returns jsonb
language plpgsql security definer set search_path = public, usawp as $$
declare res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select jsonb_build_object('id', r.id, 'file_name', r.file_name, 'export_date', r.export_date, 'applied_at', r.applied_at,
                            'applied_by', case when r.applied_by is not null then public.person_name(r.applied_by) end,
                            'summary', r.summary)
  into res
  from usawp.runs r where r.status = 'applied' order by r.applied_at desc, r.staged_at desc limit 1;
  return res;
end;
$$;

revoke all on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid),
  public.coach_usawp_answer(uuid, int, text, uuid, text), public.coach_usawp_undo(uuid), public.coach_usawp_answers(),
  public.coach_usawp_apply(uuid), public.coach_usawp_last() from public, anon;
grant execute on function public.coach_usawp_stage(text, jsonb), public.coach_usawp_preview(uuid),
  public.coach_usawp_answer(uuid, int, text, uuid, text), public.coach_usawp_undo(uuid), public.coach_usawp_answers(),
  public.coach_usawp_apply(uuid), public.coach_usawp_last() to authenticated;

-- ---------------------------------------------------------------------------
-- Lifecycle hooks: sign-up link, closing, Download my data, number changes, TeamUp re-import.
-- Each function below is its latest earlier definition with only the USA Water Polo lines changed.
-- ---------------------------------------------------------------------------

-- A player who changes their member number loses the status (it belonged to the old number). Not when the same
-- statement brings a fresh status (teamup.link), and not while Apply writes the number and the status together.
create or replace function usawp.clear_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.usaw_number is distinct from old.usaw_number
     and new.usaw_status_as_of is not distinct from old.usaw_status_as_of
     and coalesce(current_setting('usawp.applying', true), '') <> 'on' then
    new.usaw_status := null;
    new.usaw_status_as_of := null;
  end if;
  return new;
end;
$$;
create trigger usawp_clear_status before update on public.profiles
for each row execute function usawp.clear_status();

-- TeamUp (030): see the notes inside.
create or replace function teamup.link(p_customer uuid, p_user uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; other uuid; before public.profiles; after public.profiles;
begin
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.linked_user is not null and c.linked_user <> p_user then
    raise exception 'This TeamUp record is already connected to another account.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such account.'; end if;
  select id into other from teamup.customers where linked_user = p_user and id <> c.id order by linked_at nulls last, id limit 1;
  if other is not null then
    perform teamup.merge(other, c.id);
    select * into c from teamup.customers where id = other for update;
  end if;
  update teamup.customers set linked_user = p_user, linked_at = coalesce(linked_at, now()), linked_by = p_by, no_auto_link = false
  where id = c.id;
  select * into before from public.profiles where id = p_user;
  update public.profiles p set
    first_name = case when p.first_name = '' then split_part(trim(c.name), ' ', 1) else p.first_name end,
    last_name = case when p.last_name = '' then regexp_replace(trim(c.name), '^\S+\s*', '') else p.last_name end,
    phone = coalesce(p.phone, c.phone), birthday = coalesce(p.birthday, c.birthday),
    gender = coalesce(p.gender, c.gender), pronouns = coalesce(p.pronouns, c.pronouns),
    address_line1 = coalesce(p.address_line1, c.address_line1), address_line2 = coalesce(p.address_line2, c.address_line2),
    city = coalesce(p.city, c.city), region = coalesce(p.region, c.region), postcode = coalesce(p.postcode, c.postcode),
    country = coalesce(p.country, c.country),
    emergency_name = coalesce(p.emergency_name, c.emergency_name),
    emergency_relationship = coalesce(p.emergency_relationship, c.emergency_relationship),
    emergency_phone = coalesce(p.emergency_phone, c.emergency_phone),
    usaw_number = coalesce(p.usaw_number, c.usaw_number),
    usaw_expires = greatest(p.usaw_expires, case when btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                                                 then c.usaw_expires end),
    -- the TeamUp person's expiry and status come over only when the account ends up with the person's number; the status when it is newer than the account's and belongs to the number the account ends up with
    usaw_status = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                            and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                       then c.usaw_status else p.usaw_status end,
    usaw_status_as_of = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                                  and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                             then c.usaw_status_as_of else p.usaw_status_as_of end,
    marketing_preference = coalesce(p.marketing_preference, c.marketing_preference)
  where p.id = p_user
  returning p.* into after;
  -- Anything filled in from TeamUp: the player confirms their details before signing up.
  -- (USA Water Polo's own details, expiry and status, never ask the player to confirm again)
  if to_jsonb(after) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of']
     is distinct from to_jsonb(before) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of'] then
    update public.profiles set profile_confirmed_at = null where id = p_user;
  end if;
  -- The person's remembered USA Water Polo answers now belong to the account. On the same member number the later
  -- answer wins (usawp.answers has no uniqueness rule, so say it here).
  delete from usawp.answers x using teamup.customers tc
  where x.customer_id = tc.id and tc.linked_user = p_user
    and exists (select 1 from usawp.answers y where y.profile_id = p_user and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.profile_id = p_user
    and exists (select 1 from usawp.answers x join teamup.customers tc on tc.id = x.customer_id
                where tc.linked_user = p_user and x.member_number = y.member_number);
  update usawp.answers x set profile_id = p_user, customer_id = null
  from teamup.customers tc where x.customer_id = tc.id and tc.linked_user = p_user;
  -- The import's log lines about the TeamUp person (filled in, answered) now belong to the account, so closing it
  -- finds them. (A merge above already moved the other record's lines to c.)
  update public.activity_log set subject_user = p_user
  where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup'
    and details ->> 'record' in (c.id::text, p_customer::text);
  return teamup.apply(c.id, p_user);
end;
$$;

-- Closing an account (015): see the notes inside.
create or replace function public.close_account(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare
  pf public.profiles; chk jsonb; nm text; c teamup.customers;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  -- The same lock order as every signup change: the player's open sessions first, then the profile.
  perform 1 from public.practices
  where id in (select practice_id from public.signups where user_id = p_user and status in ('pending', 'confirmed', 'waitlist'))
  order by id for update;
  select * into pf from public.profiles where id = p_user for update;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('already', true, 'stripe_customer_id', pf.stripe_customer_id);
  end if;
  chk := public.account_closing(p_user);
  if jsonb_array_length(chk -> 'blockers') > 0 then raise exception '%', chk -> 'blockers' ->> 0; end if;

  perform public.set_actor(p_user);
  nm := public.person_name(p_user);

  -- A staged USA Water Polo import forgets the people it would match to this account or its TeamUp records: their
  -- candidates hold the account's name, birthday and number.
  delete from usawp.run_people rp
  where exists (select 1 from jsonb_array_elements(coalesce(rp.candidates, '[]'::jsonb)) e
                where (e ->> 'kind' = 'account' and e ->> 'id' = p_user::text)
                   or (e ->> 'kind' = 'teamup' and e ->> 'id' in (select tc.id::text from teamup.customers tc where tc.linked_user = p_user)));

  -- TeamUp: forget the history, and keep them out of later imports.
  for c in select * from teamup.customers where linked_user = p_user loop
    -- the import's log lines about this TeamUp record join the account's, scrubbed below
    update public.activity_log set subject_user = p_user
    where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup'
      and details ->> 'record' = c.id::text;
    insert into teamup.closed_people (hash)
    select h from unnest(array[teamup.closed_hash(teamup.norm_email(c.email)), teamup.closed_hash(c.fingerprint)]) h
    where h is not null on conflict do nothing;
    if c.email is not null then
      delete from teamup.attendances where email = c.email;
      delete from teamup.invoices where email = c.email;
      delete from teamup.memberships where email = c.email;
      delete from teamup.account_credits where email = c.email;
    end if;
    delete from teamup.customers where id = c.id;
  end loop;
  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))
  where teamup.closed_hash(teamup.norm_email(pf.email)) is not null on conflict do nothing;

  -- Coach activity log: keep what happened, without who. The import's lines name the record as it was then (a TeamUp
  -- name can differ from the account's), so that name goes too.
  update public.activity_log set
    summary = replace(replace(case when action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and subject_user = p_user
                                        and subject_name <> '' then replace(summary, subject_name, 'Closed account')
                                   else summary end, nm, 'Closed account'), pf.email, 'Closed account'),
    subject_name = case when subject_user = p_user then 'Closed account' else subject_name end,
    actor_name = case when actor = p_user then 'Closed account' else actor_name end
  where subject_user = p_user or actor = p_user;

  -- What only matters to an open account.
  delete from public.invites where user_id = p_user;
  delete from public.email_outbox where user_id = p_user;
  delete from public.discount_code_tries where user_id = p_user;
  update public.memberships set status = 'canceled', cancel_at_period_end = true,
    current_period_end = least(coalesce(current_period_end, now()), now()), updated_at = now()
  where user_id = p_user and status <> 'canceled';
  update public.credits set expires_on = today - 1
  where user_id = p_user and (expires_on is null or expires_on >= today);

  update public.profiles set
    email = '', first_name = 'Closed account', last_name = '', phone = null, usaw_number = null, usaw_expires = null, usaw_status = null, usaw_status_as_of = null,
    birthday = null, emergency_name = null, emergency_relationship = null, emergency_phone = null, gender = null,
    pronouns = null, address_line1 = null, address_line2 = null, city = null, region = null, postcode = null,
    country = null, marketing_preference = null, medical_notes = null, tier_id = null, tier_until = null, tier_note = '',
    discount_code_id = null, card_charge_ok_at = null, closed_at = now()
  where id = p_user;

  -- Remembered USA Water Polo answers go with the account; the roster rows stay (they mirror the club's monthly roster).
  delete from usawp.answers where profile_id = p_user;

  perform public.log_action(p_user, 'account_closed', p_user, null, 'A player closed their account', '{}'::jsonb);
  return jsonb_build_object('already', false, 'stripe_customer_id', pf.stripe_customer_id);
end;
$$;

-- Download my data (015, wrapped in 041 to add the credit ledger): adds the USA Water Polo status and answers.
create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = public, usawp as $$
declare base jsonb := public.my_data_before_credit();
begin
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number, 'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb)));
end;
$$;

-- The TeamUp re-import (031): a valid member number and existing pronouns on the record are kept.
create or replace function teamup.upsert_customer(j jsonb, p_src text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare
  em text := teamup.norm_email(j ->> 'Email');
  nm text := coalesce(teamup.f(j, 'Full Name', 'Customer', 'Customer Name'), '');
  dob date := teamup.day(teamup.f(j, 'Date of birth', 'Date of Birth'));
  ph text := teamup.f(j, 'Phone', 'Phone Number');
  lst boolean := p_src = 'customer_list';
  kid boolean := false; fp text; c teamup.customers;
  via_alias boolean := false;   -- this row belongs to a record that was merged into c
begin
  -- James: nobody on the team is under 18, so a TeamUp birthday that says so is wrong. Leave it out; the player
  -- enters their birthday when they confirm their details.
  if dob is not null and dob > (now() at time zone 'America/Los_Angeles')::date - interval '18 years' then
    dob := null; kid := true;
  end if;
  if em is null then
    if not lst or nm = '' then return null; end if;
    fp := teamup.norm_name(nm) || '|' || coalesce(dob::text, '') || '|' || coalesce(regexp_replace(ph, '\D', '', 'g'), '');
    select * into c from teamup.customers where fingerprint = fp;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'fp:' || fp;
      via_alias := c.id is not null;
    end if;
  else
    select * into c from teamup.customers where email = em;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'email:' || em;
      via_alias := c.id is not null;
    end if;
  end if;
  if c.id is null then
    insert into teamup.customers (email, fingerprint, name) values (em, fp, nm) returning * into c;
  end if;

  if via_alias then
    -- The combined record keeps its own values; the other record's row only fills what is missing. TeamUp's
    -- per-record totals (spend, counts, last booking) are left to the combined record's own row.
    update teamup.customers set
      other_names = case when nm <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                              and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                         then other_names || nm else other_names end,
      phone = coalesce(phone, ph),
      usaw_number = coalesce(usaw_number, teamup.f(j, 'USAWP #')),
      gender = coalesce(gender, teamup.f(j, 'Gender')),
      pronouns = coalesce(pronouns, teamup.f(j, 'Pronouns')),
      address_line1 = coalesce(address_line1, teamup.f(j, 'Address Line 1')),
      address_line2 = coalesce(address_line2, teamup.f(j, 'Address Line 2')),
      city = coalesce(city, teamup.f(j, 'City')),
      region = coalesce(region, teamup.f(j, 'Region')),
      postcode = coalesce(postcode, teamup.f(j, 'Postcode')),
      country = coalesce(country, teamup.f(j, 'Country')),
      marketing_preference = coalesce(marketing_preference, teamup.f(j, 'Marketing Preference')),
      birthday = coalesce(birthday, dob),
      birthday_left_out = (birthday_left_out or kid) and coalesce(birthday, dob) is null,
      emergency_name = coalesce(emergency_name, teamup.f(j, 'Emergency Contact Name')),
      emergency_relationship = coalesce(emergency_relationship, teamup.f(j, 'Emergency Contact Relationship')),
      emergency_phone = coalesce(emergency_phone, teamup.f(j, 'Emergency Contact Phone')),
      in_customer_list = in_customer_list or lst,
      updated_at = now()
    where id = c.id;
    return c.id;
  end if;

  update teamup.customers set
    name = case when name = '' then nm else name end,
    other_names = case when nm <> '' and name <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                            and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                       then other_names || nm else other_names end,
    phone = coalesce(ph, phone),
    -- a valid member number already on the record stays (it may have come from USA Water Polo)
    usaw_number = case when usaw_number ~ '^\d{6,7}$' then usaw_number else coalesce(teamup.f(j, 'USAWP #'), usaw_number) end,
    -- The Customer List's first Gender column is the person's gender (teamup.normalize_row drops TeamUp's binary
    -- "Male"/"Female" field), so it counts like the other reports'.
    gender = coalesce(teamup.f(j, 'Gender'), gender),
    pronouns = coalesce(nullif(btrim(pronouns), ''), teamup.f(j, 'Pronouns'), pronouns),
    address_line1 = coalesce(teamup.f(j, 'Address Line 1'), address_line1),
    address_line2 = coalesce(teamup.f(j, 'Address Line 2'), address_line2),
    city = coalesce(teamup.f(j, 'City'), city),
    region = coalesce(teamup.f(j, 'Region'), region),
    postcode = coalesce(teamup.f(j, 'Postcode'), postcode),
    country = coalesce(teamup.f(j, 'Country'), country),
    marketing_preference = coalesce(teamup.f(j, 'Marketing Preference'), marketing_preference),
    birthday = coalesce(dob, birthday),
    birthday_left_out = (birthday_left_out or kid) and coalesce(dob, birthday) is null,
    emergency_name = coalesce(teamup.f(j, 'Emergency Contact Name'), emergency_name),
    emergency_relationship = coalesce(teamup.f(j, 'Emergency Contact Relationship'), emergency_relationship),
    emergency_phone = coalesce(teamup.f(j, 'Emergency Contact Phone'), emergency_phone),
    sign_up_date = case when lst then coalesce(teamup.day(j ->> 'Sign Up Date'), sign_up_date) else sign_up_date end,
    registration_blocked = case when lst then teamup.yes(teamup.f(j, 'Registration Blocked', 'Has Registration Block')) else registration_blocked end,
    failed_payments = case when lst then teamup.yes(teamup.f(j, 'Failed Payments', 'Has Failed Payments')) else failed_payments end,
    active_memberships = case when lst then teamup.f(j, 'Active Customer Memberships', 'Memberships') else active_memberships end,
    total_spend_cents = case when lst then teamup.money(j ->> 'Total Spend') else total_spend_cents end,
    last_payment_cents = case when lst then teamup.money(j ->> 'Last Payment Amount') else last_payment_cents end,
    events_count = case when lst then nullif(regexp_replace(coalesce(teamup.f(j, '# Events with Registered or Attended Status', 'Total Registrations'), ''), '\D', '', 'g'), '')::int
                        else events_count end,
    next_registration = case when lst then teamup.ts(j ->> 'Next Registration - Starts At') else next_registration end,
    last_registration = case when lst then teamup.ts(j ->> 'Last Registration - Starts At') else last_registration end,
    notes = case when lst then teamup.clean_notes(teamup.f(j, 'Customer Issues', 'Issues')) else notes end,
    in_customer_list = in_customer_list or lst,
    updated_at = now()
  where id = c.id;
  return c.id;
end;
$$;

-- Merging two TeamUp people (030): the combined record keeps both people's USA Water Polo answers, expiry and status.
create or replace function teamup.merge(p_keep uuid, p_drop uuid) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare k teamup.customers; d teamup.customers; moved_fp text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then raise exception 'Choose two different TeamUp people.'; end if;
  -- Lock both in a fixed order so two merges at once cannot deadlock.
  perform 1 from teamup.customers where id in (p_keep, p_drop) order by id for update;
  select * into k from teamup.customers where id = p_keep;
  select * into d from teamup.customers where id = p_drop;
  if k.id is null or d.id is null then raise exception 'No such TeamUp person.'; end if;
  if k.linked_user is not null and d.linked_user is not null and k.linked_user <> d.linked_user then
    raise exception 'These two TeamUp records are connected to different accounts. Disconnect one first.';
  end if;

  -- The other record's TeamUp rows are filed under the combined record's email (if it has none, it takes theirs).
  if d.email is not null and k.email is not null then
    update teamup.attendances set email = k.email where email = d.email;
    update teamup.invoices set email = k.email where email = d.email;
    update teamup.memberships set email = k.email where email = d.email;
    update teamup.account_credits set email = k.email where email = d.email;
  end if;
  update public.memberships set teamup_customer = k.id where teamup_customer = d.id;
  update public.credits set teamup_customer = k.id where teamup_customer = d.id;
  update teamup.aliases set customer = k.id where customer = d.id;
  -- Review notes about the other record: suggestions it was part of are worked out again from the combined record.
  delete from teamup.dupe_hints where d.id in (a, b);
  delete from teamup.not_same where d.id in (a, b);
  -- The other record's remembered USA Water Polo answers move to the combined record (the later answer wins on a number).
  delete from usawp.answers x
  where x.customer_id = d.id
    and exists (select 1 from usawp.answers y where y.customer_id = k.id and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.customer_id = k.id
    and exists (select 1 from usawp.answers x where x.customer_id = d.id and x.member_number = y.member_number);
  update usawp.answers set customer_id = k.id where customer_id = d.id;
  -- The import's log lines about the other record now point at the combined one, and at its account if either has one.
  update public.activity_log set details = jsonb_set(details, '{record}', to_jsonb(k.id::text)),
    subject_user = coalesce(subject_user, k.linked_user, d.linked_user)
  where action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = d.id::text;
  update public.activity_log set subject_user = coalesce(k.linked_user, d.linked_user)
  where coalesce(k.linked_user, d.linked_user) is not null and subject_user is null
    and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = k.id::text;
  delete from teamup.customers where id = d.id;    -- its email and fingerprint are unique: free them first

  -- Remember the other record, so later uploads add to this one and either email connects it. A record with an email
  -- is found by its email; a no-email fingerprint is kept only as an alias, so that person's no-email Customer List
  -- row fills gaps instead of overwriting the row TeamUp has under the email.
  moved_fp := case when k.email is null and d.email is not null then k.fingerprint end;
  insert into teamup.aliases (key, customer, added_by)
  select x, k.id, auth.uid()
  from unnest(array[case when d.email is not null and k.email is not null then 'email:' || d.email end,
                    'fp:' || d.fingerprint, 'fp:' || moved_fp]) x
  where x is not null
  on conflict (key) do update set customer = excluded.customer;

  update teamup.customers set
    email = coalesce(email, d.email),
    fingerprint = case when moved_fp is not null then null else fingerprint end,
    name = case when name = '' then d.name else name end,
    other_names = (
      select coalesce(array_agg(x order by o), '{}')
      from (select distinct on (teamup.norm_name(x)) x, o
            from unnest(k.other_names || array[d.name] || d.other_names) with ordinality u(x, o)
            where teamup.norm_name(x) <> '' and teamup.norm_name(x) <> teamup.norm_name(case when k.name = '' then d.name else k.name end)
            order by teamup.norm_name(x), o) s),
    phone = coalesce(phone, d.phone), usaw_number = coalesce(usaw_number, d.usaw_number),
    -- the other record's expiry and status come over only when they belong to the number the combined record ends up with
    usaw_expires = greatest(usaw_expires, case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) then d.usaw_expires end),
    usaw_status = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                            and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                       then d.usaw_status else usaw_status end,
    usaw_status_as_of = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                                  and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                             then d.usaw_status_as_of else usaw_status_as_of end,
    gender = coalesce(gender, d.gender), pronouns = coalesce(pronouns, d.pronouns),
    address_line1 = coalesce(address_line1, d.address_line1), address_line2 = coalesce(address_line2, d.address_line2),
    city = coalesce(city, d.city), region = coalesce(region, d.region), postcode = coalesce(postcode, d.postcode),
    country = coalesce(country, d.country), marketing_preference = coalesce(marketing_preference, d.marketing_preference),
    birthday = coalesce(birthday, d.birthday),
    birthday_left_out = (birthday_left_out or d.birthday_left_out) and coalesce(birthday, d.birthday) is null,
    emergency_name = coalesce(emergency_name, d.emergency_name),
    emergency_relationship = coalesce(emergency_relationship, d.emergency_relationship),
    emergency_phone = coalesce(emergency_phone, d.emergency_phone),
    sign_up_date = least(sign_up_date, d.sign_up_date),
    registration_blocked = case when registration_blocked or d.registration_blocked then true
                                else coalesce(registration_blocked, d.registration_blocked) end,
    failed_payments = case when failed_payments or d.failed_payments then true else coalesce(failed_payments, d.failed_payments) end,
    active_memberships = nullif(concat_ws(', ', active_memberships, d.active_memberships), ''),
    merged_events_count = merged_events_count + coalesce(d.events_count, 0) + d.merged_events_count,
    merged_last_seen = greatest(merged_last_seen, d.last_registration, d.merged_last_seen),
    notes = nullif(concat_ws('; ', notes, case when d.notes is distinct from notes then d.notes end), ''),
    in_customer_list = in_customer_list or d.in_customer_list,
    linked_user = coalesce(linked_user, d.linked_user),
    linked_at = coalesce(linked_at, d.linked_at), linked_by = coalesce(linked_by, d.linked_by),
    no_auto_link = no_auto_link or d.no_auto_link,
    updated_at = now()
  where id = k.id;

  perform public.log_action(public.current_actor(), 'teamup_merged', coalesce(k.linked_user, d.linked_user), null,
    'Combined two TeamUp records into one: ' || coalesce(nullif(k.name, ''), 'a TeamUp person')
    || case when teamup.norm_name(d.name) <> teamup.norm_name(k.name) and d.name <> '' then ' and ' || d.name else ' (twice)' end);
  return k.id;
end;
$$;

-- ---- Status prompts ---------------------------------------------------------------------------------------------
-- A player whose USA Water Polo status needs action gets one warning, the status sentence, in place of the expiry
-- warning (from 20261221095000). Still only a warning: my_price takes the problem from join_problem, never from this.
create or replace function public.usaw_warning(p_user uuid, p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select 'USA Water Polo shows your membership as ' || p.usaw_status
            || coalesce(' (as of ' || to_char(p.usaw_status_as_of, 'Mon FMDD, YYYY') || ')', '')
            || '. Sign in at USA Water Polo to finish it so you''re covered at practice.'
     from public.profiles p
     where p.id = p_user and p.usaw_status in ('Action Required', 'Unpaid', 'Invalid')),
    (select 'Your USA Water Polo membership expires before this '
            || case pr.kind when 'practice' then 'practice' when 'event' then 'event' else 'session' end
            || '. Renew it before then so you''re covered.'
     from public.profiles p, public.practices pr
     where p.id = p_user and pr.id = p_practice and p.usaw_expires is not null
       and p.usaw_expires < (pr.starts_at at time zone 'America/Los_Angeles')::date));
$$;

-- Members and the roster show the status. Their columns change, so each is dropped and made again with its grants.
drop function if exists public.coach_members(integer);
create function public.coach_members(p_days integer DEFAULT 90)
 RETURNS TABLE(id uuid, email text, first_name text, last_name text, role app_role, phone text, usaw_number text, usaw_expires date, birthday date, age_dec31 integer, emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamp with time zone, tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean, membership_status text, membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean, sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with time zone, gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text, country text, marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone, membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary boolean, credits_left integer, usaw_status text, usaw_status_as_of date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone 'America/Los_Angeles'))::int, 12, 31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone 'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels, coalesce(c.late_cancels, 0) + tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference, p.medical_notes, p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone 'America/Los_Angeles')::date)), 0),
    p.usaw_status, p.usaw_status_as_of
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join lateral (select * from public.tier_of(p.id, now())) t on true
  left join public.memberships m on m.user_id = p.id
  left join public.plans pl on pl.id = m.plan_id
  left join lateral (
    select
      count(*) filter (where s.status = 'confirmed' and pr.ends_at < now() and not s.no_show)::int as practices,
      count(*) filter (where s.cancel_reason = 'self')::int as cancels,
      count(*) filter (where s.cancel_reason = 'self' and s.late_cancel)::int as late_cancels,
      count(*) filter (where s.status = 'confirmed' and s.no_show)::int as no_shows,
      max(pr.starts_at) filter (where s.status = 'confirmed' and pr.ends_at < now()) as last_practice
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p.id and (p_days is null or pr.starts_at >= now() - make_interval(days => p_days))
  ) c on true
  cross join lateral teamup.session_counts(p.id, p_days) tc
  where p.closed_at is null
  order by lower(p.last_name), lower(p.first_name), p.email;
end;
$function$;

revoke execute on function public.coach_members(int) from public, anon;
grant execute on function public.coach_members(int) to authenticated;

drop function if exists public.staff_roster(uuid[]);
create function public.staff_roster(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text,
  status text, place int, paid_via text, owes_cents int, no_show boolean, created_at timestamptz, phone text,
  emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date,
  warning text, no_shows int, birthday_days int, checked_in_at timestamptz, team text, walk_in boolean, cohort text,
  email text, allergies text, staff_note text, usaw_status text, usaw_status_as_of date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    pf.medical_notes, pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
      + (select tc.no_shows from teamup.session_counts(s.user_id, null) tc),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email, pf.allergies, nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), ''),
    pf.usaw_status, pf.usaw_status_as_of
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

revoke execute on function public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_roster(uuid[]) to authenticated;
