-- Every function players or visitors can call is on the reviewed list, with the check it makes (gold star plan F1).
-- Run after tests/db_test.sql, on the same database, from the repo root (CI does):
--   psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql
-- db_test.sql applies every migration outside its test transactions, so this sees the database as production has it.
-- The list's format is explained at the top of tests/callable_functions.txt.
\set ON_ERROR_STOP 1
\set list `cat tests/callable_functions.txt`
set search_path = '';

create temp table listed as
  select btrim(split_part(l, ' | ', 1)) as fn, btrim(split_part(l, ' | ', 2)) as who, btrim(split_part(l, ' | ', 3)) as chk
  from regexp_split_to_table(:'list', E'\n') as l
  where l !~ '^\s*(#|$)';

-- The gates a function body uses, in the list's spelling.
create function pg_temp.gates(src text) returns text language sql immutable as $$
  select concat_ws(',', case when src ~ 'is_admin\(' then 'admin' end,
                        case when src ~ 'is_coach\(|is_staff\(' then 'coach' end,
                        case when src ~ 'auth\.uid\(\)' then 'own' end)
$$;

create temp table actual as
  select p.oid::regprocedure::text as fn, p.prosrc as src, pg_temp.gates(p.prosrc) as gates,
         case when has_function_privilege('anon', p.oid, 'execute') then 'anon' else 'authenticated' end as who
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'teamup', 'usawp', 'practice_scheduling') and p.prokind in ('f', 'p')
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'));

create temp table problems as
  -- Callable but not listed: print the line to add, with the gates found (read the body before trusting them).
  select 'not listed, add after reading it: ' || a.fn || ' | ' || a.who || ' | ' || coalesce(nullif(a.gates, ''), 'public') as problem
  from actual a left join listed l using (fn) where l.fn is null
  union all
  select 'listed but no longer callable, remove it: ' || l.fn from listed l left join actual a using (fn) where a.fn is null
  union all
  select 'who can call changed: ' || a.fn || ' is now callable by ' || a.who || ', the list says ' || l.who
  from actual a join listed l using (fn) where a.who <> l.who
  union all
  select 'check changed: ' || a.fn || ' uses ' || coalesce(nullif(a.gates, ''), 'no gate') || ', the list says ' || l.chk
  from actual a join listed l using (fn)
  where l.chk !~ '^(public|delegates:)' and a.gates <> l.chk
  union all
  select 'listed as public but uses ' || a.gates || ': ' || a.fn || ' (list its gates instead)'
  from actual a join listed l using (fn) where l.chk = 'public' and a.gates <> ''
  union all
  select 'delegates, but ' || a.fn || ' does not call ' || substr(l.chk, 11) || ', or that function makes no check'
  from actual a join listed l using (fn)
  where l.chk like 'delegates:%'
    and not (a.src ~ ('\m' || split_part(substr(l.chk, 11), '.', 2) || '\M')
             and exists (select 1 from pg_catalog.pg_proc t join pg_catalog.pg_namespace tn on tn.oid = t.pronamespace
                         where tn.nspname || '.' || t.proname = substr(l.chk, 11) and pg_temp.gates(t.prosrc) <> ''));

do $$
declare
  found text := (select string_agg(problem, E'\n  ' order by problem) from problems);
  n int := (select count(*) from actual);
begin
  if found is not null then
    raise exception E'The callable functions differ from tests/callable_functions.txt:\n  %', found;
  end if;
  raise notice 'All % callable functions are on the reviewed list with the checks it names.', n;
end $$;
\echo CALLABLE FUNCTION LIST MATCHES
