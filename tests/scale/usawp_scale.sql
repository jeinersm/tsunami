-- Scale check for the USA Water Polo import (not part of CI). Supabase's authenticated role times statements out
-- at 8 seconds; this times each import step at about the club's real size, with made-up people only.
--   createdb tsunami_scale && for f in tests/auth_stub.sql supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 tsunami_scale -f $f; done
--   psql -q tsunami_scale -f tests/scale/usawp_scale.sql
\set ON_ERROR_STOP 1
insert into auth.users (id, email, raw_user_meta_data) values
 ('d0000000-0000-0000-0000-00000000000d', 'dave@x.com', '{"full_name":"Dave Diaz"}');
update public.profiles set role = 'admin' where email = 'dave@x.com';

-- 470 TeamUp customers: made-up names from two word lists; 70% have a member number
create temp table pool as
select n, 'F' || chr(65 + n % 26) || chr(97 + (n / 26) % 26) || n as fn, 'L' || chr(65 + (n * 7) % 26) || chr(97 + (n / 3) % 26) || n as ln,
       date '1970-01-01' + (n * 37 % 12000) as dob, (500000 + n * 13)::text as num
from generate_series(1, 800) n;
insert into teamup.customers (email, name, birthday, usaw_number, in_customer_list)
select 'c' || n || '@x.com', fn || ' ' || ln, dob, case when n % 10 < 7 then num end, true from pool where n <= 470;
-- a few accounts
insert into auth.users (id, email, raw_user_meta_data)
select gen_random_uuid(), 'p' || n || '@x.com', jsonb_build_object('full_name', fn || ' ' || ln) from pool where n between 471 and 475;

-- the export: 550 rows. 1-300 are customers (half with their number, half with a different number so they need a card),
-- 471-475 match accounts, then new names; 25 have no number; 5 repeat an earlier person.
create temp table export as
select row_to_json(r)::jsonb as j from (
  select fn as "First Name", ln as "Last Name", to_char(dob, 'MM/DD/YYYY') as "Date of Birth",
         case when n % 22 = 0 then '' when n <= 300 and n % 2 = 0 then (num::int + 1)::text else num end as "Individual Membership Memb No.",
         '01/24/2027' as "Individual Membership Exp Date",
         (array['Active','Active','Active','Unpaid','Action Required','Invalid'])[1 + n % 6] as "Individual Membership Status",
         'Adult' as "Individual Membership Membership Type", (array['He/him/his/himself','She/her/hers/herself','They/them/theirs/themselves',''])[1 + n % 4] as "Gender Pronouns"
  from pool where n <= 300 or n between 471 and 475 or (n > 475 and n <= 720)
  union all
  select fn, ln, to_char(dob, 'MM/DD/YYYY'), num, '01/24/2027', 'Active', 'Adult', '' from pool where n between 1 and 5
) r;
select count(*) as export_rows from export \gset
\echo export rows: :export_rows

select set_config('request.jwt.claim.sub', 'd0000000-0000-0000-0000-00000000000d', false),
       set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-00000000000d","aal":"aal2"}', false);
select jsonb_agg(j) as rows from export \gset
analyze;
set role authenticated;
set statement_timeout = '8s';
\timing on
select public.coach_usawp_stage('scale.csv', :'rows'::jsonb) as prev \gset
select run ->> 'id' as run, (select p -> 'person' from jsonb_array_elements(:'prev'::jsonb -> 'review') p limit 1) as person,
       (select p -> 'candidates' -> 0 ->> 'kind' from jsonb_array_elements(:'prev'::jsonb -> 'review') p limit 1) as kind,
       (select p -> 'candidates' -> 0 ->> 'id' from jsonb_array_elements(:'prev'::jsonb -> 'review') p limit 1) as cand
from (select :'prev'::jsonb -> 'run' as run) s \gset
select :'prev'::jsonb -> 'counts' as counts;
select public.coach_usawp_preview(:'run'::uuid) is not null as preview_ok;
select public.coach_usawp_answer(:'run'::uuid, :'person'::int, :'kind', :'cand'::uuid, 'same') is not null as answer_ok;
select public.coach_usawp_apply(:'run'::uuid) as applied;
