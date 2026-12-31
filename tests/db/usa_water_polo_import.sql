
-- USA Water Polo import: staging, date and number cleaning, duplicate folding. Made-up people only.
begin;
select pg_temp.as_user(:'D');
select pg_temp.fails('usawp: staging refuses a file without the member number column',
  $q$select public.coach_usawp_stage('x.csv',
    '[{"First Name":"A","Last Name":"B","Date of Birth":"01/02/2000","Individual Membership Exp'
      ' Date":"12/31/2027"}]'::jsonb)$q$,
  'Individual Membership Memb No.');
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: staging is coaches only',
  $q$select public.coach_usawp_stage('x.csv', '[]'::jsonb)$q$, 'Coaches only.');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('first.csv',
  '[{"First Name":"Zed","Last Name":"Nomber","Date of Birth":"1/2/1990","Individual Membership Memb No.":" ",'
    '"Individual Membership Exp Date":""}]'::jsonb) as r0 \gset
select public.coach_usawp_stage('june.csv', $j$[
  {"First Name":"Zed","Last Name":"Nomber","Date of Birth":"1/2/1990","Gender":"Male",
   "Individual Membership Memb No.":"","Individual Membership Exp Date":"","Individual Membership Status":""},
  {"First Name":"Ana","Last Name":"Fold","Date of Birth":"03/04/1995","Gender":"Female",
   "Individual Membership Memb No.":" 111111 ","Individual Membership Exp Date":"12/31/2025",
   "Individual Membership Status":"Lapsed"},
  {"First Name":" ana ","Last Name":"Fold","Date of Birth":"03/04/1995","Individual Membership Memb No.":"222222",
   "Individual Membership Exp Date":"2027-01-31","Individual Membership Status":"Current"},
  {"First Name":"Bo","Last Name":"Dates","Date of Birth":"2/9/1988","Individual Membership Memb No.":"333333",
   "Individual Membership Exp Date":"1/24/2027"},
  {"First Name":"Cy","Last Name":"Iso","Date of Birth":"1988-02-10","Individual Membership Memb No.":"444444",
   "Individual Membership Exp Date":"2027-01-24"}
]$j$::jsonb) as r1 \gset
select (:'r1'::jsonb #>> '{run,id}') as run1 \gset
select pg_temp.chk('usawp: rows with no member number are counted, not matched',
  (:'r1'::jsonb -> 'counts' ->> 'no_number')::int = 1
  and (select count(*) = 4 from usawp.run_people where run_id = :'run1'::uuid));
select pg_temp.chk('usawp: two rows for one person fold into one, keeping the later expiry',
  (select count(*) = 1 and bool_and(numbers = '{222222,111111}' and expires = date '2027-01-31' and status = 'Current')
   from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Fold'));
select pg_temp.chk('usawp: dates parse from MM/DD/YYYY, M/D/YYYY and YYYY-MM-DD',
  usawp.parse_date('01/24/2027') = date '2027-01-24' and usawp.parse_date('1/24/2027') = date '2027-01-24'
  and usawp.parse_date('2027-01-24') = date '2027-01-24' and usawp.parse_date('1/24/2027 0:00') = date '2027-01-24'
  and usawp.parse_date('01/24/2027 12:30:00') = date '2027-01-24' and usawp.parse_date('') is null
    and usawp.parse_date(null) is null
  and (select birthday = date '1988-02-09'
    and expires = date '2027-01-24' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Dates')
  and (select birthday = date '1988-02-10'
    and expires = date '2027-01-24' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Iso'));
select pg_temp.chk('usawp: member numbers are trimmed',
  (select numbers = '{333333}' from usawp.run_people where run_id = :'run1'::uuid and last_name = 'Dates')
  and not exists (select 1 from usawp.run_people where run_id = :'run1'::uuid
    and exists (select 1 from unnest(numbers) n where n <> trim(n))));
select pg_temp.chk('usawp: gender is never stored',
  not exists (select 1 from information_schema.columns where table_schema = 'usawp' and column_name ilike '%gender%')
  and not exists (select 1 from usawp.runs where summary::text ilike '%gender%')
  and not exists (select 1 from usawp.run_people where to_jsonb(run_people)::text ilike '%male%'));
select pg_temp.chk('usawp: staging a new run supersedes the earlier staged one',
  (select status = 'superseded' from usawp.runs where id = (:'r0'::jsonb #>> '{run,id}')::uuid)
  and (select status = 'staged' from usawp.runs where id = :'run1'::uuid));
select pg_temp.fails('usawp: the tables are closed to the browser', 'select * from usawp.run_people',
  'permission denied');
rollback;

-- Players cannot change their own membership status.
begin;
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: a player cannot update their own membership status',
  $q$update public.profiles set usaw_status = 'Current' where id = auth.uid()$q$, 'permission denied');
rollback;

-- USA Water Polo import test helpers (session-wide, used by the matching and apply blocks).
create function pg_temp.acct(p_id uuid, p_first text, p_last text, p_bday date,
  p_num text default null) returns void language plpgsql as $$
begin
  insert into auth.users (id, email, raw_user_meta_data) values (p_id, lower(p_first || p_last) || '@x.com', '{}');
  update public.profiles set first_name = p_first, last_name = p_last, birthday = p_bday,
    usaw_number = p_num where id = p_id;
end $$;
create function pg_temp.tc(p_name text, p_bday date, p_num text default null, p_exp date default null,
  p_status text default null,
                           p_pron text default null, p_other text[] default '{}',
                             p_linked uuid default null) returns uuid language sql as $$
  insert into teamup.customers (email, name, birthday, usaw_number, usaw_expires, usaw_status, pronouns, other_names,
    linked_user)
  values (lower(replace(p_name, ' ', '')) || coalesce(p_num, '') || random()::text || '@x.com', p_name, p_bday, p_num,
    p_exp, p_status, p_pron, p_other, p_linked)
  returning id $$;
create function pg_temp.xr(p_first text, p_last text, p_dob text, p_num text, p_exp text default '',
  p_status text default 'Current', p_pron text default '')
returns jsonb language sql as $$
  select jsonb_build_object('First Name', p_first, 'Last Name', p_last, 'Date of Birth', p_dob,
    'Individual Membership Memb No.', p_num,
    'Individual Membership Exp Date', p_exp, 'Individual Membership Status', p_status, 'Gender Pronouns', p_pron) $$;
create function pg_temp.mp(p_last text, out o text, out rsn text, out ncand int) language sql as $$
  select outcome, reason, coalesce(jsonb_array_length(candidates), 0)
  from usawp.run_people where run_id = (select id from usawp.runs where status = 'staged') and last_name = p_last $$;
grant execute on function pg_temp.acct(uuid, text, text, date, text), pg_temp.tc(text, date, text, date, text, text,
  text[], uuid),
  pg_temp.xr(text, text, text, text, text, text, text), pg_temp.mp(text) to public;

-- USA Water Polo import: matching. Made-up people only.
begin;
select pg_temp.tc('Nicholas Numa', null, '111111');
select pg_temp.tc('Ben Bday', date '1990-05-05');
select pg_temp.tc('Cy Differ', date '1991-01-01', '999999');
select pg_temp.tc('Christopher Fname', date '1992-07-08');
select pg_temp.tc('Nora Nameonly', null);
select pg_temp.tc('Bea Bdiff', date '1994-02-02');
select pg_temp.tc('Sam Several', date '1995-04-04');
select pg_temp.tc('Sam Several', date '1995-04-04');
select pg_temp.tc('Shay Shared', date '1996-06-06');
select pg_temp.acct('a1000000-0000-0000-0000-000000000001', 'Lin', 'Linked', date '1997-07-07');
select pg_temp.tc('Lin Linked', date '1997-07-07', null, null, null, null, '{}',
  'a1000000-0000-0000-0000-000000000001');
select pg_temp.acct('a1000000-0000-0000-0000-000000000002', 'Cleo', 'Closed', date '1998-08-08');
update public.profiles set closed_at = now() where id = 'a1000000-0000-0000-0000-000000000002';
select pg_temp.tc('Una Unchanged', date '1999-09-09', '123123', date '2027-01-24', 'Current', 'she/her');
select pg_temp.tc('Fay Folded', date '2002-02-02', '818181');
select pg_temp.tc('Otto Othername', date '2003-03-03', null, null, null, null, array['Otis Alias']);
-- remembered answers: a confirmation, a confirmation where the player typed another number, a rejection
select pg_temp.tc('Remy Remembered', null) as remy \gset
select pg_temp.tc('Con Confirmed', date '2000-01-01', '424242') as con \gset
select pg_temp.tc('Rex Rejected', date '2001-01-01') as rex \gset
insert into usawp.answers (customer_id, member_number, answer) values
  (:'remy', '616161', 'same'), (:'con', '515151', 'same'), (:'rex', '626262', 'not_same');

select pg_temp.as_user(:'D');
select public.coach_usawp_stage('match.csv', jsonb_build_array(
  pg_temp.xr('Nick', 'Numa', '2/2/1985', '111111', '1/24/2027', 'Unpaid'),
  pg_temp.xr('Ben', 'Bday', '5/5/1990', '222222', '2027-02-01', 'Current', 'They/them/theirs/themselves'),
  pg_temp.xr('Cy', 'Differ', '1/1/1991', '333333', '3/3/2027'),
  pg_temp.xr('Chris', 'Fname', '07/08/1992', '444444'),
  pg_temp.xr('Nora', 'Nameonly', '1/1/1993', '555555'),
  pg_temp.xr('Bea', 'Bdiff', '3/3/1994', '666666'),
  pg_temp.xr('Sam', 'Several', '4/4/1995', '777777'),
  pg_temp.xr('Shay', 'Shared', '6/6/1996', '888881'),
  pg_temp.xr('Shea', 'Shared', '6/6/1996', '888882'),
  pg_temp.xr('Lin', 'Linked', '7/7/1997', '888888'),
  pg_temp.xr('Cleo', 'Closed', '8/8/1998', '999991'),
  pg_temp.xr('Nobody', 'Nowhere', '1/1/1980', '999992', '1/1/2027', 'Action Required'),
  pg_temp.xr('Una', 'Unchanged', '9/9/1999', '123123', '1/24/2027', 'Current', 'She/her/hers/herself'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '818181', '1/1/2026'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '828282', '1/1/2027'),
  pg_temp.xr('Otis', 'Alias', '3/3/2003', '838383'),
  pg_temp.xr('Ray', 'Other', '1/1/1970', '616161', '', 'Invalid'),
  pg_temp.xr('Con', 'Confirmed', '1/1/2000', '515151', '5/5/2027', 'Unpaid'),
  pg_temp.xr('Rex', 'Rejected', '1/1/2001', '626262'),
  pg_temp.xr('Bad', 'Dates', 'garbage', '848484', '13/45/2027'),
  pg_temp.xr('Good', 'Dates', '', '858585', '1/24/2027 0:00'))) as _ \gset
select id as mrun from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp: same member number is sure',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Numa')));
select pg_temp.chk('usawp: same name and birthday is sure',
  (select o = 'fill' and rsn = 'name_birthday' from pg_temp.mp('Bday')));
select pg_temp.chk('usawp: same name and birthday but another valid number needs a check',
  (select o = 'review' and rsn = 'number_differs' from pg_temp.mp('Differ')));
select pg_temp.chk('usawp: different first name, same last name and birthday needs a check',
  (select o = 'review' and rsn = 'first_name_differs' from pg_temp.mp('Fname')));
select pg_temp.chk('usawp: name only when the record has no birthday needs a check',
  (select o = 'review' and rsn = 'name_only' from pg_temp.mp('Nameonly')));
select pg_temp.chk('usawp: same name, different birthday needs a check',
  (select o = 'review' and rsn = 'birthday_differs' from pg_temp.mp('Bdiff')));
select pg_temp.chk('usawp: two candidates needs a check listing both',
  (select o = 'review' and rsn = 'several' and ncand = 2 from pg_temp.mp('Several')));
select pg_temp.chk('usawp: two export people with one name and birthday are one person with two memberships',
  (select count(*) = 2 and bool_or(first_name = 'Shay' and outcome = 'fill' and reason = 'name_birthday')
     and bool_or(first_name = 'Shea' and outcome = 'folded' and reason = 'second_membership')
   from usawp.run_people where run_id = :'mrun' and last_name = 'Shared'));
select pg_temp.chk('usawp: a TeamUp person linked to an account matches as the account',
  (select o = 'fill' and rsn = 'name_birthday' and ncand = 1 from pg_temp.mp('Linked'))
  and (select candidates -> 0 ->> 'kind' = 'account'
    and (candidates -> 0 ->> 'id')::uuid = 'a1000000-0000-0000-0000-000000000001'
       from usawp.run_people where run_id = :'mrun' and last_name = 'Linked'));
select pg_temp.chk('usawp: a closed account is never a candidate', (select o = 'none' from pg_temp.mp('Closed')));
select pg_temp.chk('usawp: no candidate means no match', (select o = 'none' and ncand = 0 from pg_temp.mp('Nowhere')));
select pg_temp.chk('usawp: an unchanged sure match is no_change',
  (select o = 'no_change' and rsn = 'number' from pg_temp.mp('Unchanged')));
select pg_temp.chk('usawp: a folded older number on the record matches and is replaced by the kept number',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Folded'))
  and (select candidates -> 0 -> 'would_fill' ? 'usaw_number' from usawp.run_people where run_id = :'mrun'
    and last_name = 'Folded'));
select pg_temp.chk('usawp: TeamUp other names are searched',
  (select o = 'fill' and rsn = 'name_birthday' from pg_temp.mp('Alias')));
select pg_temp.chk('usawp: a remembered confirmation is sure whatever the name',
  (select o = 'fill' and rsn = 'remembered' and ncand = 1 from pg_temp.mp('Other'))
  and (select e -> 'candidates' -> 0 ->> 'answer' = 'same' from
    jsonb_array_elements(public.coach_usawp_preview(:'mrun'::uuid) -> 'fill') e
       where e ->> 'last_name' = 'Other'));
select pg_temp.chk('usawp: a confirmed match whose record holds another valid number changes nothing',
  (select o = 'no_change' and rsn = 'number_differs' from pg_temp.mp('Confirmed'))
  and (select candidates -> 0 -> 'would_fill' = '[]'::jsonb from usawp.run_people where run_id = :'mrun'
    and last_name = 'Confirmed'));
select pg_temp.chk('usawp: a remembered rejection removes the candidate',
  (select o = 'none' from pg_temp.mp('Rejected')));
select pg_temp.chk('usawp: would_fill lists the number, expiry, birthday, pronouns and status that would change',
  (select candidates -> 0 -> 'would_fill' = '["usaw_number","usaw_expires","pronouns","usaw_status"]'::jsonb
   from usawp.run_people where run_id = :'mrun' and last_name = 'Bday')
  and (select candidates -> 0 -> 'would_fill' = '["usaw_expires","birthday","usaw_status"]'::jsonb
   from usawp.run_people where run_id = :'mrun' and last_name = 'Numa'));
select pg_temp.chk('usawp: pronouns map to the app options',
  usawp.map_pronouns('He/him/his/himself') = 'he/him' and usawp.map_pronouns('She/her/hers/herself') = 'she/her'
  and usawp.map_pronouns('They/them/theirs/themselves') = 'they/them'
  and usawp.map_pronouns('Ze/Hir/Zir/Hirs/Zirs/Hirself/Zirself') is null
  and usawp.map_pronouns('Xe/xem') is null and usawp.map_pronouns('') is null);
select pg_temp.chk('usawp: unparseable birthday or expiry is counted',
  (select bad_dates = 2 from usawp.run_people where run_id = :'mrun' and last_name = 'Dates' and first_name = 'Bad')
  and (select bad_dates = 0 from usawp.run_people where run_id = :'mrun' and last_name = 'Dates'
    and first_name = 'Good')
  and (select expires = date '2027-01-24' from usawp.run_people where run_id = :'mrun' and last_name = 'Dates'
    and first_name = 'Good')
  and (public.coach_usawp_preview(:'mrun'::uuid) -> 'counts' ->> 'bad_dates')::int = 1);
select pg_temp.chk('usawp: the preview counts and lists each outcome',
  (select (v -> 'counts' ->> 'fill')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
    and outcome = 'fill')
      and (v -> 'counts' ->> 'review')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
        and outcome = 'review')
      and (v -> 'counts' ->> 'none')::int = (select count(*) from usawp.run_people where run_id = :'mrun'
        and outcome = 'none')
      and (v -> 'counts' ->> 'no_change')::int = 2
      and jsonb_array_length(v -> 'review') = (v -> 'counts' ->> 'review')::int
      and jsonb_array_length(v -> 'fill') = (v -> 'counts' ->> 'fill')::int
      and jsonb_array_length(v -> 'none') = (v -> 'counts' ->> 'none')::int
      and v -> 'review' -> 0 ? 'candidates' and v -> 'fill' -> 0 ? 'numbers'
   from (select public.coach_usawp_preview(:'mrun'::uuid) as v) x));
select pg_temp.chk('usawp: needs_action lists Action Required, Unpaid and Invalid players who have a sure match',
  (select (v -> 'counts' ->> 'needs_action')::int = 2
      and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') = array['Numa',
        'Other'] from jsonb_array_elements(v -> 'needs_action') e)
   from (select public.coach_usawp_preview(:'mrun'::uuid) as v) x));

-- answers given after staging show up live in the preview
select pg_temp.tc('Dan Duo', date '2004-04-04') as duo1 \gset
select pg_temp.tc('Dan Duo', date '2004-04-04') as duo2 \gset
select pg_temp.tc('Ari Askme', null, null, null, null) as askme \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('live.csv', jsonb_build_array(
  pg_temp.xr('Dan', 'Duo', '4/4/2004', '171717'),
  pg_temp.xr('Ari', 'Askme', '1/1/1981', '181818', '', 'Action Required'),
  pg_temp.xr('Bo', 'Nobody', '1/1/1982', '191919', '', 'Unpaid'))) as _ \gset
select id as lrun from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: before any answer, no candidate has one and the card is not needs_action',
  (select bool_and(e ->> 'answer' is null) from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) ->
    'review') r, jsonb_array_elements(r -> 'candidates') e)
  and (public.coach_usawp_preview(:'lrun'::uuid) -> 'counts' ->> 'needs_action')::int = 0);
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'duo1', '171717', 'not_same', now() - interval '2 minutes'),
  (:'duo2', '171717', 'same', now() - interval '1 minute'),
  (:'askme', '181818', 'same', now() - interval '1 minute');
select pg_temp.chk('usawp: a two-candidate card shows each candidate its own answer, and the person has same',
  (select (select array_agg(e ->> 'answer' order by e ->> 'answer') from jsonb_array_elements(r -> 'candidates') e) =
    array['not_same', 'same']
      and r ->> 'answer' = 'same'
   from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r ->> 'last_name' = 'Duo'));
select pg_temp.chk('usawp: a same-answered Action Required review person is in needs_action; answered cards stay in'
    ' review',
  (select array_agg(e ->> 'last_name') = array['Askme'] from
    jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'needs_action') e)
  and (select count(*) = 2 from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r
    ->> 'last_name' in ('Duo', 'Askme')));
insert into usawp.answers (customer_id, member_number, answer, answered_at) values (:'askme', '181818', 'not_same',
  now());
select pg_temp.chk('usawp: the latest answer wins, and a not_same card stays in review showing it',
  (select r ->> 'answer' = 'not_same' and r -> 'candidates' -> 0 ->> 'answer' = 'not_same'
   from jsonb_array_elements(public.coach_usawp_preview(:'lrun'::uuid) -> 'review') r where r ->> 'last_name' = 'Askme')
  and (public.coach_usawp_preview(:'lrun'::uuid) -> 'counts' ->> 'needs_action')::int = 0);
select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: the preview is coaches only',
  format($q$select public.coach_usawp_preview(%L::uuid)$q$, :'mrun'), 'Coaches only.');
rollback;

-- USA Water Polo import: answers and apply. Made-up people only.
begin;
create function pg_temp.pn(p_run uuid, p_last text) returns int language sql as $$
  select person from usawp.run_people where run_id = p_run and last_name = p_last $$;
create function pg_temp.cu(p_id uuid) returns teamup.customers language sql as $$ select * from teamup.customers where
  id = p_id $$;
grant execute on function pg_temp.pn(uuid, text), pg_temp.cu(uuid) to public;
\set F a3000000-0000-0000-0000-000000000001
\set K a3000000-0000-0000-0000-000000000002
select pg_temp.acct(:'F', 'Fia', 'Fill', null);
select pg_temp.acct(:'K', 'Bea', 'Keep', date '1991-01-01', '700006');
\set AR a3000000-0000-0000-0000-000000000003
select pg_temp.acct(:'AR', 'Ace', 'Action', date '1977-07-07');
-- the test kit fills every new profile; blank what these players haven't given
update public.profiles set usaw_expires = null, pronouns = null where id = :'F';
update public.profiles set usaw_expires = null where id = :'AR';
update public.profiles set usaw_expires = null, pronouns = 'she/her', gender = 'woman',
  profile_confirmed_at = '2026-12-01 10:00+00' where id = :'K';
select coalesce(profile_confirmed_at::text, '-') as fia_pc, coalesce(gender,
  '-') as fia_gender from public.profiles where id = :'F' \gset
select pg_temp.tc('Una One', date '1990-01-01', '1') as una \gset
select pg_temp.tc('Fay Folded', date '2002-02-02', '818181') as fay \gset
select pg_temp.tc('Lou Later', date '1984-04-04', '700004', date '2027-01-01') as lou \gset
select pg_temp.tc('Ed Earlier', date '1985-05-05', '700005', date '2027-12-31') as ed \gset
select pg_temp.tc('Sid Same', date '1986-06-06', '700007', date '2027-01-24', 'Current', 'he/him') as sid \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'sid';
select pg_temp.tc('Pat Pron', date '1987-07-07', '700008') as pat \gset
select pg_temp.tc('Christopher Fname', date '1992-07-08') as chris \gset
select pg_temp.tc('Nora Nameonly', null) as nora \gset
select pg_temp.tc('Sam Several', date '1995-04-04') as sam1 \gset
select pg_temp.tc('Sam Several', date '1995-04-04') as sam2 \gset
select pg_temp.tc('Gilbert Gemini', date '1996-06-06') as gil \gset
select pg_temp.tc('Bea Bdiff', date '1994-02-02') as bdiff \gset
select pg_temp.tc('Con Confirmed', date '2000-01-01', '424242', date '2026-01-01', 'Unpaid') as con \gset
select pg_temp.tc('Cy Differ', date '1991-01-01', '999999') as cy \gset
select pg_temp.tc('Remy Remembered', null) as remy \gset
select pg_temp.tc('Tim Trim', date '1975-05-05', ' 700020 ') as tim \gset
select pg_temp.tc('Val Valid', date '1976-06-06', ' 700021 ') as val \gset
select pg_temp.tc('Dee Dupe', date '1978-08-08', '700030') as dee \gset
insert into usawp.answers (profile_id, customer_id, member_number, answer) values
  (:'F', null, '700001', 'same'), (null, :'con', '515151', 'same'), (null, :'remy', '616161', 'same');
insert into usawp.roster (member_number, first_name) values ('900000', 'Old');

select jsonb_build_array(
  pg_temp.xr('Fia', 'Fill', '5/15/1985', '700001', '12/31/2027', '', 'She/her/hers/herself') || '{"Gender":"Female"}',
  pg_temp.xr('Una', 'One', '1/1/1990', '700002', '1/24/2027', 'Lapsed'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '818181', '1/1/2026', 'Lapsed'),
  pg_temp.xr('Fay', 'Folded', '2/2/2002', '828282', '1/1/2027', 'Current'),
  pg_temp.xr('Lou', 'Later', '4/4/1984', '700004', '6/30/2027', 'Action Required'),
  pg_temp.xr('Ed', 'Earlier', '5/5/1985', '700005', '1/31/2027', 'Unpaid'),
  pg_temp.xr('Bea', 'Keep', '2/2/1992', '700006', '12/31/2027', 'Invalid',
    'They/them/theirs/themselves') || '{"Gender":"Male"}',
  pg_temp.xr('Sid', 'Same', '6/6/1986', '700007', '1/24/2027', 'Current', 'He/him/his/himself'),
  pg_temp.xr('Pat', 'Pron', '7/7/1987', '700008', '', 'Current', 'Xe/xem'),
  pg_temp.xr('Chris', 'Fname', '07/08/1992', '444444', '3/3/2027', 'Action Required'),
  pg_temp.xr('Nora', 'Nameonly', '1/1/1993', '555555'),
  pg_temp.xr('Sam', 'Several', '4/4/1995', '777777'),
  pg_temp.xr('Gil', 'Gemini', '6/6/1996', '700011', '1/1/2026'),
  pg_temp.xr('Gil', 'Gemini', '6/6/1996', '700012', '1/1/2027'),
  pg_temp.xr('Bea', 'Bdiff', '3/3/1994', '666666'),
  pg_temp.xr('Con', 'Confirmed', '1/1/2000', '515151', '5/5/2027', 'Current'),
  pg_temp.xr('Cy', 'Differ', '1/1/1991', '333333', '3/3/2027'),
  pg_temp.xr('Ray', 'Other', '1/1/1970', '616161', '', 'Invalid'),
  pg_temp.xr('Remy', 'Remembered', '2/2/1972', '717171'),
  pg_temp.xr('Timothy', 'Trimmed', '1/1/1960', '700020'),
  pg_temp.xr('Val', 'Valid', '6/6/1976', '700099'),
  pg_temp.xr('Ace', 'Action', '7/7/1977', '700031', '9/9/2027', 'Action Required'),
  -- one member number on two rows that don't fold (another spelling and birthday): two people share it
  pg_temp.xr('Dee', 'Dupe', '8/8/1978', '700030', '1/1/2027', 'Current'),
  pg_temp.xr('Deanna', 'Dupe-Wed', '', '700030', '2/2/2027', 'Lapsed')) as xa \gset

select pg_temp.as_user(:'D');
select pg_temp.chk('usawp: no import has been applied yet', public.coach_usawp_last() is null);
select public.coach_usawp_stage('a.csv', :'xa'::jsonb) as _ \gset
select id as ra from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp: a remembered confirmation is never demoted to shared_record; only the other contender is',
  (select o = 'fill' and rsn = 'remembered' from pg_temp.mp('Other'))
  and (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Remembered')));
select pg_temp.chk('usawp: record member numbers are trimmed before comparing',
  (select o = 'fill' and rsn = 'number' from pg_temp.mp('Trimmed')));
select pg_temp.chk('usawp: a record number with spaces around it is still a valid number',
  (select o = 'review' and rsn = 'number_differs' from pg_temp.mp('Valid')));
select pg_temp.chk('usawp: one number on two unfolded people: both are cards on the record holding it',
  (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Dupe'))
  and (select o = 'review' and rsn = 'shared_record' from pg_temp.mp('Dupe-Wed')));
select pg_temp.chk('usawp: staging alone does not write the roster',
  not exists (select 1 from usawp.roster where member_number in ('818181', '828282', '700002'))
  and exists (select 1 from usawp.roster where member_number = '900000'));

-- answers on cards
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Fname'), 'teamup', :'chris', 'same') as ans \gset
select pg_temp.chk('usawp: answering returns the person''s updated preview entry',
  (:'ans'::jsonb ->> 'answer') = 'same' and (:'ans'::jsonb ->> 'last_name') = 'Fname'
  and (:'ans'::jsonb -> 'candidates' -> 0 ->> 'answer') = 'same' and (:'ans'::jsonb ->> 'outcome') = 'review');
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Several'), 'teamup', :'sam2', 'same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'same') as _ \gset
select pg_temp.chk('usawp: an answer is remembered for each of the person''s numbers',
  (select count(*) = 2 and bool_and(answer = 'same' and answered_by = :'D'::uuid)
          and array_agg(member_number order by member_number) = array['700011', '700012']
   from usawp.answers where customer_id = :'gil'));
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'not_same') as _ \gset
select pg_temp.chk('usawp: answering again replaces the earlier answer',
  (select count(*) = 2 and bool_and(answer = 'not_same') from usawp.answers where customer_id = :'gil'));
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'later') as ans \gset
select pg_temp.chk('usawp: decide later removes this import''s answer and leaves the card open',
  not exists (select 1 from usawp.answers where customer_id = :'gil') and (:'ans'::jsonb ->> 'answer') is null);
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Gemini'), 'teamup', :'gil', 'same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Bdiff'), 'teamup', :'bdiff', 'not_same') as _ \gset
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Differ'), 'teamup', :'cy', 'same') as _ \gset
select pg_temp.fails('usawp: an answer must be about one of the person''s candidates',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'same')$q$, :'ra', pg_temp.pn(:'ra', 'Fname'),
    :'nora'),
  'not on this import');
select pg_temp.fails('usawp: an answer is same, not_same or later',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'maybe')$q$, :'ra', pg_temp.pn(:'ra', 'Fname'),
    :'chris'),
  'Unknown answer');
select pg_temp.chk('usawp: no conflict while each record has one export person',
  (public.coach_usawp_preview(:'ra'::uuid) -> 'counts' ->> 'conflicts')::int = 0);
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Remembered'), 'teamup', :'remy', 'same') as _ \gset
-- an answer is keyed on the number, so "same" on one Dupe card reads as "same" on the other card for that record too
select public.coach_usawp_answer(:'ra', pg_temp.pn(:'ra', 'Dupe'), 'teamup', :'dee', 'same') as _ \gset
select pg_temp.chk('usawp: the preview flags two export people who would write into one record',
  (select (v -> 'counts' ->> 'conflicts')::int = 4
      and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') from jsonb_array_elements(v -> 'conflicts') e)
          = array['Dupe', 'Dupe-Wed', 'Other', 'Remembered']
   from (select public.coach_usawp_preview(:'ra'::uuid) as v) x));

-- apply (Apply deletes the run's people, so note what the checks below need first)
select outcome || '/' || reason as con_before from usawp.run_people where run_id = :'ra'
  and last_name = 'Confirmed' \gset
select count(distinct n) as ra_numbers from usawp.run_people, unnest(numbers) n where run_id = :'ra' \gset
select public.coach_usawp_apply(:'ra') as sa \gset
select export_date as xd from usawp.runs where id = :'ra' \gset
select pg_temp.chk('usawp: apply fills an empty number, expiry, birthday and pronouns',
  (select usaw_number = '700001' and usaw_expires = date '2027-12-31' and birthday = date '1985-05-15'
    and pronouns = 'she/her'
   from public.profiles where id = :'F'));
select pg_temp.chk('usawp: apply replaces a 1-digit number', (pg_temp.cu(:'una')).usaw_number = '700002');
select pg_temp.chk('usawp: apply fills an empty account number and keeps the Action Required status it sets with it',
  (select usaw_number = '700031' and usaw_expires = date '2027-09-09' and usaw_status = 'Action Required'
          and usaw_status_as_of = :'xd'::date from public.profiles where id = :'AR'));
select pg_temp.chk('usawp: one number on two people applies without error, skips both, and writes one roster row',
  (select usaw_number = '700030' and usaw_expires is null and usaw_status is null
    and usaw_status_as_of is null from pg_temp.cu(:'dee'))
  and (select count(*) = 1 from usawp.roster where member_number = '700030')
  -- both people hold it as their own number: the later expiry wins
  and (select last_name = 'Dupe-Wed' and expires = date '2027-02-02' and last_seen_run = :'ra'::uuid
       from usawp.roster where member_number = '700030'));
select pg_temp.chk('usawp: apply replaces a folded older number with the kept one',
  (select usaw_number = '828282' and usaw_expires = date '2027-01-01' from pg_temp.cu(:'fay')));
select pg_temp.chk('usawp: apply moves the expiry later, never earlier',
  (pg_temp.cu(:'lou')).usaw_expires = date '2027-06-30' and (pg_temp.cu(:'ed')).usaw_expires = date '2027-12-31');
select pg_temp.chk('usawp: apply never overwrites a birthday or pronouns, never touches gender or profile confirmation',
  (select birthday = date '1991-01-01' and pronouns = 'she/her' and gender = 'woman'
    and profile_confirmed_at = '2026-12-01 10:00+00'
          and usaw_expires = date '2027-12-31' from public.profiles where id = :'K')
  and (select coalesce(profile_confirmed_at::text, '-') = :'fia_pc' and coalesce(gender,
    '-') = :'fia_gender' from public.profiles where id = :'F'));
select pg_temp.chk('usawp: apply sets the status and its date for every status, Lapsed included',
  (select usaw_status is null and usaw_status_as_of = :'xd'::date from public.profiles where id = :'F')
  and (select usaw_status = 'Invalid' and usaw_status_as_of = :'xd'::date from public.profiles where id = :'K')
  and (select usaw_status = 'Lapsed' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'una'))
  and (select usaw_status = 'Current' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'fay'))
  and (select usaw_status = 'Action Required' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'lou'))
  and (select usaw_status = 'Unpaid' and usaw_status_as_of = :'xd'::date from pg_temp.cu(:'ed')));
select pg_temp.chk('usawp: unmapped pronouns are not filled',
  (select pronouns is null and usaw_status = 'Current' from pg_temp.cu(:'pat')));
select pg_temp.chk('usawp: a review card answered same is applied to the chosen record; unanswered cards are not',
  (select usaw_number = '444444' and usaw_expires = date '2027-03-03'
    and usaw_status = 'Action Required' from pg_temp.cu(:'chris'))
  and (pg_temp.cu(:'sam2')).usaw_number = '777777' and (pg_temp.cu(:'sam1')).usaw_number is null
  and (pg_temp.cu(:'gil')).usaw_number = '700012'
  and (select usaw_number is null and usaw_status is null and usaw_status_as_of is null from pg_temp.cu(:'nora'))
  and (pg_temp.cu(:'bdiff')).usaw_number is null and (pg_temp.cu(:'val')).usaw_number = ' 700021 '
  and (:'sa'::jsonb ->> 'skipped_review')::int = 3);
select pg_temp.chk('usawp: confirming a card whose record holds another valid number replaces it',
  (pg_temp.cu(:'cy')).usaw_number = '333333');
select pg_temp.chk('usawp: a confirmed person whose player changed their number is left alone, with no card',
  :'con_before' = 'no_change/number_differs'
  and (select usaw_number = '424242' and usaw_expires = date '2026-01-01' and usaw_status = 'Unpaid'
    and usaw_status_as_of is null
       from pg_temp.cu(:'con')));
select pg_temp.chk('usawp: two export people pointed at one record are both skipped and counted',
  (select usaw_number is null and usaw_status is null and usaw_status_as_of is null from pg_temp.cu(:'remy'))
  and (:'sa'::jsonb ->> 'conflicts')::int = 4);
select pg_temp.chk('usawp: an unchanged match gets a fresh status date and no log line',
  (pg_temp.cu(:'sid')).usaw_status_as_of = :'xd'::date
  and not exists (select 1 from public.activity_log where action = 'usawp_fill' and subject_name = 'Sid Same'));
select pg_temp.chk('usawp: one usawp_fill log line per changed record, listing fields and not values',
  (select count(*) = 1 and bool_and(subject_user = :'F'::uuid and actor = :'D'::uuid and summary like '%member number%'
                                    and summary not like '%700001%')
   from public.activity_log where action = 'usawp_fill' and subject_name = 'Fia Fill')
  and not exists (select 1 from public.activity_log where action = 'profile_edited' and subject_user = :'F'::uuid)
  and (select count(*) = 1 and bool_and(subject_user is null) from public.activity_log where action = 'usawp_fill'
    and subject_name = 'Una One')
  and (:'sa'::jsonb ->> 'filled')::int = (select count(*) from public.activity_log where action = 'usawp_fill'
    and details ->> 'run' = :'ra')
  and (:'sa'::jsonb -> 'by_field' ->> 'usaw_number')::int = 8 and (:'sa'::jsonb -> 'by_field' ->> 'pronouns')::int = 1
  and (:'sa'::jsonb -> 'by_field' ->> 'birthday')::int = 1);
select pg_temp.chk('usawp: apply writes the roster, including folded numbers',
  (select count(*) = 2 and bool_and(first_seen_run = :'ra'::uuid and last_seen_run = :'ra'::uuid
    and last_name = 'Folded')
   from usawp.roster where member_number in ('818181', '828282'))
  and (select count(*) = :'ra_numbers' from usawp.roster where last_seen_run = :'ra'::uuid)
  and exists (select 1 from usawp.roster where member_number = '900000'));
select pg_temp.chk('usawp: apply marks the run applied with its summary',
  (:'sa'::jsonb ->> 'confirmed')::int = 4
  and (select status = 'applied' and applied_at is not null and applied_by = :'D'::uuid
    and (summary ->> 'filled')::int > 0
          and (summary ->> 'rows')::int = 24 from usawp.runs where id = :'ra'));
select pg_temp.fails('usawp: a run applies only once',
  format($q$select public.coach_usawp_apply(%L)$q$, :'ra'), 'This import was already applied.');

-- the same export again next month
select md5(string_agg(to_jsonb(p)::text, '' order by p.id)) as before_p from public.profiles p \gset
select md5(string_agg(to_jsonb(c)::text, '' order by c.id)) as before_c from teamup.customers c \gset
select count(*) as before_log from public.activity_log \gset
select public.coach_usawp_stage('a-again.csv', :'xa'::jsonb) as _ \gset
select id as rb from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: a same answer is remembered and the next run matches as remembered',
  (select o = 'no_change' and rsn = 'remembered' from pg_temp.mp('Fname')));
select pg_temp.chk('usawp: a not_same answer is remembered and the pair is never offered again',
  (select o = 'none' and ncand = 0 from pg_temp.mp('Bdiff')));
select public.coach_usawp_apply(:'rb') as sb \gset
select pg_temp.chk('usawp: applying the same export twice changes nothing and logs nothing',
  (select md5(string_agg(to_jsonb(p)::text, '' order by p.id)) = :'before_p' from public.profiles p)
  and (select md5(string_agg(to_jsonb(c)::text, '' order by c.id)) = :'before_c' from teamup.customers c)
  and (select count(*) = :'before_log' from public.activity_log)
  and (:'sb'::jsonb ->> 'filled')::int = 0);
select pg_temp.chk('usawp: a later import updates last_seen_run and keeps first_seen_run',
  (select first_seen_run = :'ra'::uuid
    and last_seen_run = :'rb'::uuid from usawp.roster where member_number = '828282'));
select pg_temp.chk('usawp: the last import shows its file, who and summary',
  (select v ->> 'file_name' = 'a-again.csv' and v ->> 'applied_by' = 'Dave Diaz' and v ->> 'applied_at' is not null
          and (v -> 'summary' ->> 'filled')::int = 0 and (v -> 'summary' ->> 'rows')::int = 24
   from (select public.coach_usawp_last() as v) x));

-- superseded and day-old runs
select public.coach_usawp_stage('c.csv', :'xa'::jsonb) as _ \gset
select id as rc from usawp.runs where status = 'staged' \gset
select pg_temp.pn(:'rc', 'Nameonly') as rc_nora \gset
select public.coach_usawp_answer(:'rc', :'rc_nora', 'teamup', :'nora', 'same') as _ \gset
select public.coach_usawp_stage('d.csv', :'xa'::jsonb) as _ \gset
select id as rd from usawp.runs where status = 'staged' \gset
select pg_temp.fails('usawp: a superseded run cannot be applied',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rc'), 'Upload the export again: a newer one was uploaded since.');
select pg_temp.fails('usawp: a superseded run takes no more answers',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'not_same')$q$, :'rc', :'rc_nora', :'nora'),
  'upload the export again');
select pg_temp.chk('usawp: answers given on a superseded run are remembered',
  exists (select 1 from usawp.answers where customer_id = :'nora' and member_number = '555555' and answer = 'same')
  and (select outcome = 'fill' and reason = 'remembered' from usawp.run_people where run_id = :'rd'
    and last_name = 'Nameonly'));
update usawp.runs set staged_at = now() - interval '25 hours' where id = :'rd';
select pg_temp.fails('usawp: a day-old run cannot be applied',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rd'),
    'Upload the export again: this one is more than a day old.');
update usawp.runs set staged_at = now() where id = :'rd';
select public.coach_usawp_stage('e.csv', :'xa'::jsonb) as _ \gset
update usawp.runs set status = 'staged' where id = :'rd';   -- as if two admins staged at once
select pg_temp.fails('usawp: an older run still marked staged cannot be applied once a newer one exists',
  format($q$select public.coach_usawp_apply(%L)$q$, :'rd'), 'a newer one was uploaded since');

-- remembered answers: list and undo
select public.coach_usawp_answers() as al \gset
select pg_temp.chk('usawp: remembered answers list the record, number, answer, who and when',
  exists (select 1 from jsonb_array_elements(:'al'::jsonb) e
          where e ->> 'name' = 'Bea Bdiff' and e ->> 'member_number' = '666666' and e ->> 'answer' = 'not_same'
            and e ->> 'kind' = 'teamup' and e ->> 'answered_by' = 'Dave Diaz' and e ->> 'answered_at' is not null)
  and exists (select 1 from jsonb_array_elements(:'al'::jsonb) e where e ->> 'name' = 'Fia Fill'
    and e ->> 'kind' = 'account'));
select e ->> 'id' as bdans from jsonb_array_elements(:'al'::jsonb) e where e ->> 'member_number' = '666666' \gset
select public.coach_usawp_undo(:'bdans') as _ \gset
select public.coach_usawp_stage('f.csv', :'xa'::jsonb) as _ \gset
select pg_temp.chk('usawp: an undone answer is asked again',
  not exists (select 1 from usawp.answers where customer_id = :'bdiff')
  and (select outcome = 'review' and reason = 'birthday_differs' from usawp.run_people
       where run_id = (select id from usawp.runs order by staged_at desc limit 1) and last_name = 'Bdiff'));

select pg_temp.as_user(:'A');
select pg_temp.fails('usawp: answering is coaches only',
  format($q$select public.coach_usawp_answer(%L, 1, 'teamup', %L, 'same')$q$, :'rd', :'nora'), 'Coaches only.');
select pg_temp.fails('usawp: apply is coaches only', format($q$select public.coach_usawp_apply(%L)$q$, :'rd'),
  'Coaches only.');
select pg_temp.fails('usawp: undo is coaches only', format($q$select public.coach_usawp_undo(%L)$q$, :'bdans'),
  'Coaches only.');
select pg_temp.fails('usawp: the answers list is coaches only', 'select public.coach_usawp_answers()', 'Coaches only.');
select pg_temp.fails('usawp: the last import is coaches only', 'select public.coach_usawp_last()', 'Coaches only.');
rollback;

-- USA Water Polo import: lifecycle hooks (sign-up link, Download my data, closing, number changes, TeamUp re-import).
begin;
\set L a4000000-0000-0000-0000-000000000001
\set M a4000000-0000-0000-0000-000000000002
\set N a4000000-0000-0000-0000-000000000003
select pg_temp.tc('Lena Linker', date '1990-03-03') as lcust \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('hooks.csv', jsonb_build_array(
  pg_temp.xr('Lena', 'Linker', '3/3/1990', '414141', '1/24/2027', 'Unpaid'))) as _ \gset
select id as hrun from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'hrun') as _ \gset
select pg_temp.chk('usawp: the matched TeamUp person has number, expiry and status before they sign up',
  (select usaw_number = '414141' and usaw_expires = date '2027-01-24' and usaw_status = 'Unpaid'
    and usaw_status_as_of is not null
   from teamup.customers where id = :'lcust'));
-- they sign up later; answers: a customer answer that is newer than the account's on the same number, and one of each
-- alone
select pg_temp.acct(:'L', 'Lena', 'Linker', date '1990-03-03');
update public.profiles set usaw_expires = null where id = :'L';   -- test sign-ups start with a far-off expiry
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'lcust', '414141', 'same', now() - interval '1 day'), (:'lcust', '424242', 'not_same', now() - interval '1 day');
insert into usawp.answers (profile_id, member_number, answer, answered_at) values
  (:'L', '414141', 'not_same', now() - interval '2 days'), (:'L', '434343', 'same', now() - interval '2 days');
select public.coach_teamup_link(:'lcust', :'L') as _ \gset
select pg_temp.chk('usawp: linking a matched TeamUp person carries expiry, status and answers to the account',
  (select usaw_number = '414141' and usaw_expires = date '2027-01-24' and usaw_status = 'Unpaid'
          and usaw_status_as_of = (select export_date from usawp.runs where id = :'hrun')
   from public.profiles where id = :'L')
  and not exists (select 1 from usawp.answers where customer_id = :'lcust')
  and (select count(*) = 3 and count(*) filter (where member_number = '414141' and answer = 'same') = 1
          and count(*) filter (where member_number = '424242' and answer = 'not_same') = 1
          and count(*) filter (where member_number = '434343' and answer = 'same') = 1
       from usawp.answers where profile_id = :'L'));
select public.coach_usawp_stage('hooks2.csv', jsonb_build_array(
  pg_temp.xr('Lena', 'Linker', '3/3/1990', '414141', '1/24/2027', 'Unpaid'))) as _ \gset
select pg_temp.chk('usawp: a person matched as TeamUp last month is remembered on the account this month',
  (select o = 'no_change' and rsn = 'remembered' from pg_temp.mp('Linker')));

-- Download my data
select pg_temp.as_user(:'L');
set role authenticated;
select public.my_data() as ld \gset
reset role;
select pg_temp.chk('usawp: Download my data includes USA Water Polo status and answers',
  (:'ld'::jsonb #>> '{usa_water_polo,status}') = 'Unpaid'
  and (:'ld'::jsonb #>> '{usa_water_polo,status_as_of}')::date = (select export_date from usawp.runs where id = :'hrun')
  and jsonb_array_length(:'ld'::jsonb #> '{usa_water_polo,answers}') = 3
  and not exists (select 1 from jsonb_array_elements(:'ld'::jsonb #> '{usa_water_polo,answers}') e
                  where not (e ? 'member_number' and e ? 'answer' and e ? 'answered_at'))
  and exists (select 1 from jsonb_array_elements(:'ld'::jsonb #> '{usa_water_polo,answers}') e
              where e ->> 'member_number' = '414141' and e ->> 'answer' = 'same'));

-- closing
select public.close_account(:'L') as _ \gset
select pg_temp.chk('usawp: closing an account deletes its answers and keeps the roster',
  not exists (select 1 from usawp.answers where profile_id = :'L')
  -- the line Apply wrote while they were a TeamUp person names them too
  and not exists (select 1 from public.activity_log where action like 'usawp%' and (summary like '%Lena%'
    or subject_name like '%Lena%'))
  and exists (select 1 from public.activity_log where action = 'usawp_fill' and subject_user = :'L'::uuid
    and subject_name = 'Closed account')
  and exists (select 1 from usawp.roster where member_number = '414141')
  and (select usaw_status is null and usaw_status_as_of is null
    and usaw_number is null from public.profiles where id = :'L'));

-- a player changing their member number
select pg_temp.acct(:'M', 'Mo', 'Mover', date '1991-01-01', '515151');
update public.profiles set usaw_status = 'Action Required', usaw_status_as_of = date '2026-12-01' where id = :'M';
select pg_temp.as_user(:'M');
set role authenticated;
update public.profiles set phone = '4155550100' where id = :'M';
reset role;
select pg_temp.chk('usawp: another edit keeps the status',
  (select usaw_status = 'Action Required' from public.profiles where id = :'M'));
set role authenticated;
update public.profiles set usaw_number = '525252' where id = :'M';
reset role;
select pg_temp.chk('usawp: a player changing their member number clears their status',
  (select usaw_number = '525252' and usaw_status is null
    and usaw_status_as_of is null from public.profiles where id = :'M'));

-- Apply changing a number with the status value unchanged keeps the status (the as-of date even equals the export date)
select pg_temp.acct(:'N', 'Nia', 'Numberfix', date '1992-02-02', 'oops');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('hooks3.csv', jsonb_build_array(
  pg_temp.xr('Nia', 'Numberfix', '2/2/1992', '616263', '2/1/2027', 'Current'))) as _ \gset
select id as nrun from usawp.runs where status = 'staged' \gset
update public.profiles set usaw_status = 'Current',
  usaw_status_as_of = (select export_date from usawp.runs where id = :'nrun') where id = :'N';
select public.coach_usawp_apply(:'nrun') as _ \gset
select pg_temp.chk('usawp: Apply changing a number while the status is unchanged keeps the status',
  (select usaw_number = '616263' and usaw_status = 'Current'
    and usaw_status_as_of = (select export_date from usawp.runs where id = :'nrun')
   from public.profiles where id = :'N'));
rollback;

-- Linking that fills an empty number and brings a status keeps the status; an older customer status does not replace a
-- newer one.
begin;
\set P a4000000-0000-0000-0000-000000000004
\set Q a4000000-0000-0000-0000-000000000005
select pg_temp.tc('Pip Plain', date '1993-03-03', '717171', date '2027-05-05', 'Invalid') as pcust \gset
update teamup.customers set usaw_status_as_of = date '2026-12-15' where id = :'pcust';
select pg_temp.acct(:'P', 'Pip', 'Plain', date '1993-03-03');
update public.profiles set usaw_expires = null where id = :'P';
select pg_temp.as_user(:'D');
select public.coach_teamup_link(:'pcust', :'P') as _ \gset
select pg_temp.chk('usawp: linking that fills an empty number and brings a status keeps that status',
  (select usaw_number = '717171' and usaw_status = 'Invalid' and usaw_status_as_of = date '2026-12-15'
    and usaw_expires = date '2027-05-05'
   from public.profiles where id = :'P'));
select pg_temp.tc('Quin Newer', date '1994-04-04', '818283', date '2026-06-06', 'Unpaid') as qcust \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'qcust';
select pg_temp.acct(:'Q', 'Quin', 'Newer', date '1994-04-04', '818283');
update public.profiles set usaw_status = 'Current', usaw_status_as_of = date '2026-12-01',
  usaw_expires = date '2027-07-07' where id = :'Q';
select public.coach_teamup_link(:'qcust', :'Q') as _ \gset
select pg_temp.chk('usawp: linking keeps a newer status and the later expiry already on the account',
  (select usaw_status = 'Current' and usaw_status_as_of = date '2026-12-01' and usaw_expires = date '2027-07-07'
   from public.profiles where id = :'Q'));
rollback;

-- The TeamUp re-import keeps a valid member number and existing pronouns, and still fills what is missing.
begin;
select teamup.upsert_customer('{"Email": "rei@x.com", "Customer": "Rei Import", "USAWP #": "111222", "Pronouns":'
    ' "she/her"}', 'customer_list') as rid \gset
select teamup.upsert_customer('{"Email": "rei@x.com", "Customer": "Rei Import", "USAWP #": "999888", "Pronouns":'
    ' "they/them"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import keeps a valid number and existing pronouns',
  (select usaw_number = '111222' and pronouns = 'she/her' from teamup.customers where id = :'rid'));
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two", "USAWP #": "abc"}',
  'customer_list') as rid2 \gset
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two", "USAWP #": "333444", "Pronouns":'
    ' "he/him"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import replaces an odd number and fills empty pronouns',
  (select usaw_number = '333444' and pronouns = 'he/him' from teamup.customers where id = :'rid2'));
select teamup.upsert_customer('{"Email": "rei2@x.com", "Customer": "Rei Two"}', 'customer_list') as _ \gset
select pg_temp.chk('usawp: a TeamUp re-import with no number leaves the number alone',
  (select usaw_number = '333444' from teamup.customers where id = :'rid2'));
rollback;

-- USA Water Polo import: merging TeamUp people and the expiry guard.
begin;
\set R a4000000-0000-0000-0000-000000000006
\set S a4000000-0000-0000-0000-000000000007
select pg_temp.acct(:'R', 'Rae', 'Renew', date '1995-05-05', '919191');
update public.profiles set usaw_expires = null where id = :'R';
select pg_temp.tc('Rae Renew', date '1995-05-05', '919191', date '2026-08-08', 'Current', null, '{}', :'R') as c1 \gset
update teamup.customers set usaw_status_as_of = date '2026-10-01' where id = :'c1';
select pg_temp.tc('Rae Renew Again', date '1995-05-05', '919191', date '2027-08-08', 'Unpaid') as c2 \gset
update teamup.customers set usaw_status_as_of = date '2026-12-01' where id = :'c2';
insert into usawp.answers (customer_id, member_number, answer, answered_at) values
  (:'c2', '919191', 'same', now()), (:'c2', '929292', 'not_same', now());
insert into usawp.answers (customer_id, member_number, answer, answered_at) values (:'c1', '919191', 'not_same',
  now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_teamup_link(:'c2', :'R') as _ \gset
select pg_temp.chk('usawp: linking a second TeamUp person to an account that has one keeps their answers, expiry and'
    ' status',
  (select usaw_expires = date '2027-08-08' and usaw_status = 'Unpaid' and usaw_status_as_of = date '2026-12-01'
    and usaw_number = '919191'
   from public.profiles where id = :'R')
  and not exists (select 1 from usawp.answers where customer_id in (:'c1', :'c2'))
  and (select count(*) = 2 and count(*) filter (where member_number = '919191' and answer = 'same') = 1
          and count(*) filter (where member_number = '929292' and answer = 'not_same') = 1
       from usawp.answers where profile_id = :'R'));

-- a coach merging two unlinked TeamUp people
select pg_temp.tc('Mel Merge', date '1996-06-06') as ma \gset
select pg_temp.tc('Mel Merge', date '1996-06-06', '929299', date '2027-02-02', 'Invalid') as mb \gset
update teamup.customers set usaw_status_as_of = date '2026-12-05' where id = :'mb';
insert into usawp.answers (customer_id, member_number, answer) values (:'mb', '929299', 'same');
select public.coach_teamup_merge(:'ma', :'mb') as _ \gset
select pg_temp.chk('usawp: merging two TeamUp people carries answers, expiry and status',
  (select usaw_number = '929299' and usaw_expires = date '2027-02-02' and usaw_status = 'Invalid'
    and usaw_status_as_of = date '2026-12-05'
   from teamup.customers where id in (:'ma', :'mb'))
  and (select count(*) = 1 from usawp.answers where customer_id in (:'ma',
    :'mb') and member_number = '929299' and answer = 'same'));
-- different numbers: the other person's expiry and status stay behind
select pg_temp.tc('Nan Number', date '1997-07-07', '939393', date '2026-03-03', 'Current') as na \gset
select pg_temp.tc('Nan Number', date '1997-07-07', '949494', date '2028-04-04', 'Unpaid') as nb \gset
update teamup.customers set usaw_status_as_of = date '2026-11-01' where id = :'na';
update teamup.customers set usaw_status_as_of = date '2026-12-09' where id = :'nb';
select public.coach_teamup_merge(:'na', :'nb') as _ \gset
select pg_temp.chk('usawp: merging TeamUp people with different numbers keeps the kept number''s expiry and status',
  (select usaw_number = '939393' and usaw_expires = date '2026-03-03' and usaw_status = 'Current'
    and usaw_status_as_of = date '2026-11-01'
   from teamup.customers where id in (:'na', :'nb')));
-- linking: a different number leaves the expiry alone
select pg_temp.acct(:'S', 'Sol', 'Stays', date '1998-08-08', '959595');
update public.profiles set usaw_expires = null where id = :'S';
select pg_temp.tc('Sol Stays', date '1998-08-08', '969696', date '2028-09-09', 'Unpaid') as sc \gset
select public.coach_teamup_link(:'sc', :'S') as _ \gset
select pg_temp.chk('usawp: linking a person with another number leaves the account''s expiry and status alone',
  (select usaw_number = '959595' and usaw_expires is null
    and usaw_status is null from public.profiles where id = :'S'));
rollback;

-- ---- usawp: status prompts ---------------------------------------------------------------------------------------
begin;
\set SW 'a5000000-0000-0000-0000-000000000001'
\set SP 'a5000000-0000-0000-0000-000000000002'
select pg_temp.acct(:'SW', 'Wren', 'Warned', date '1990-01-01', '818181');
select pg_temp.acct(:'SP', 'Pat', 'Plain', date '1990-02-02', '828282');
insert into public.practices(title,starts_at,ends_at,opens_at,full_refund_by,cancel_by,field_cap,goalie_cap,fee_cents)
values ('usawp status practice',now()+interval '70 days',now()+interval '70 days 1 hour',
        now()-interval '1 day',now()+interval '69 days',now()+interval '69 days',5,5,1500)
returning id as sw_pr \gset
insert into public.signups (practice_id, user_id, role, status) values (:'sw_pr', :'SW', 'field', 'confirmed');
update public.profiles set usaw_status = 'Action Required', usaw_status_as_of = date '2026-12-01',
  usaw_expires = (now() at time zone 'America/Los_Angeles')::date where id = :'SW';
select pg_temp.chk('usawp: an Action Required player gets the status warning, instead of the expiry one',
  public.usaw_warning(:'SW', :'sw_pr')
    = 'USA Water Polo shows your membership as Action Required (as of Dec 1, 2026). Sign in at USA Water Polo to'
        ' finish it so you''re covered at practice.');
update public.profiles set usaw_status = 'Unpaid', usaw_status_as_of = date '2026-12-09' where id = :'SW';
select pg_temp.chk('usawp: Unpaid warns too, with the day unpadded',
  public.usaw_warning(:'SW', :'sw_pr') like 'USA Water Polo shows your membership as Unpaid (as of Dec 9, 2026). %');
update public.profiles set usaw_status = 'Invalid' where id = :'SW';
select pg_temp.chk('usawp: Invalid warns too', public.usaw_warning(:'SW',
  :'sw_pr') like '%as Invalid (as of Dec 9, 2026)%');
select pg_temp.chk('usawp: a blank status does not warn', public.usaw_warning(:'SP', :'sw_pr') is null);
update public.profiles set usaw_status = 'Current', usaw_expires = date '2027-01-01' where id = :'SW';
select pg_temp.chk('usawp: Current does not warn on status; an expiry before the practice shows the expiry warning',
  public.usaw_warning(:'SW', :'sw_pr') like 'Your USA Water Polo membership expires before this practice.%');
update public.profiles set usaw_status = 'Lapsed' where id = :'SW';
select pg_temp.chk('usawp: Lapsed gets the expiry warning only, never the status sentence',
  public.usaw_warning(:'SW', :'sw_pr') like 'Your USA Water Polo membership expires before this practice.%');
update public.profiles set usaw_status = 'Current', usaw_expires = date '2099-01-01' where id = :'SW';
select pg_temp.chk('usawp: Current and covered gives no warning', public.usaw_warning(:'SW', :'sw_pr') is null);

update public.profiles set usaw_status = 'Unpaid', usaw_status_as_of = date '2026-12-09' where id = :'SW';
insert into public.agreement_acceptances (user_id, agreement_id) select :'SW',
  id from public.current_agreements on conflict do nothing;
delete from public.signups where user_id = :'SW';
select pg_temp.as_user(:'SW');
select pg_temp.chk('usawp: the status warning never blocks booking',
  (public.my_price(:'sw_pr') ->> 'problem') is null
  and (public.my_price(:'sw_pr') ->> 'warning') like 'USA Water Polo shows your membership as Unpaid%');
select pg_temp.as_user(:'D');
insert into public.signups (practice_id, user_id, role, status) values (:'sw_pr', :'SW', 'field', 'confirmed');
select pg_temp.chk('usawp: coaches see the status in Members and the roster',
  (select usaw_status = 'Unpaid'
    and usaw_status_as_of = date '2026-12-09' from public.coach_members(null) where id = :'SW')
  and (select usaw_status is null and usaw_status_as_of is null from public.coach_members(null) where id = :'SP')
  and (select usaw_status = 'Unpaid' and usaw_status_as_of = date '2026-12-09'
         and warning like 'USA Water Polo shows your membership as Unpaid%'
       from public.staff_roster(array[:'sw_pr'::uuid]) where user_id = :'SW'));
select pg_temp.chk('usawp: coach_usaw_warnings carries the status warning',
  (select warning like 'USA Water Polo shows your membership as Unpaid%' from
    public.coach_usaw_warnings(array[:'sw_pr'::uuid]) limit 1));
select pg_temp.fails('usawp: players cannot read the roster or members',
  'select * from public.staff_roster(array[' || quote_literal(:'sw_pr') || '::uuid])', 'denied', 'anon');
rollback;

-- USA Water Polo import: closing an account, run clean-up, shared numbers, typed numbers, folding, nameless rows,
-- logging answers, grants. Made-up people only.
begin;
create function pg_temp.pn(p_run uuid, p_last text) returns int language sql as $$
  select person from usawp.run_people where run_id = p_run and last_name = p_last $$;
create function pg_temp.cu(p_id uuid) returns teamup.customers language sql as $$ select * from teamup.customers where
  id = p_id $$;
grant execute on function pg_temp.pn(uuid, text), pg_temp.cu(uuid) to public;
\set T1 a6000000-0000-0000-0000-000000000001
\set T2 a6000000-0000-0000-0000-000000000002
\set T3 a6000000-0000-0000-0000-000000000003
\set T4 a6000000-0000-0000-0000-000000000004
\set T5 a6000000-0000-0000-0000-000000000005
\set T6 a6000000-0000-0000-0000-000000000006

-- The import writes log lines about TeamUp people; they follow the person to their account, and closing it scrubs them.
select pg_temp.tc('Teo Teamname', date '1980-01-01') as teo \gset
select pg_temp.tc('Mae Mergedrop', date '1981-01-01') as maedrop \gset
select pg_temp.tc('Ula Unsure', null) as ula \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('f1.csv', jsonb_build_array(
  pg_temp.xr('Teo', 'Teamname', '1/1/1980', '740001', '1/1/2027'),
  pg_temp.xr('Mae', 'Mergedrop', '1/1/1981', '740002', '1/1/2027'),
  pg_temp.xr('Ula', 'Unsure', '2/2/1982', '740003'))) as _ \gset
select id as f1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f1', pg_temp.pn(:'f1', 'Unsure'), 'teamup', :'ula', 'same') as _ \gset
select pg_temp.chk('usawp: answering a card writes a log line naming the record, never the number',
  (select count(*) = 1 and bool_and(subject_user is null and subject_name = 'Ula Unsure' and actor = :'D'::uuid
    and actor_name = 'Dave Diaz'
          and summary = 'Confirmed a USA Water Polo import match for Ula Unsure' and summary !~ '\d'
          and details ->> 'record' = :'ula' and details ->> 'kind' = 'teamup' and not details::text ~ '740003')
   from public.activity_log where action = 'usawp_answer'));
select public.coach_usawp_apply(:'f1') as _ \gset
select pg_temp.chk('usawp: an applied run keeps its summary but not its people',
  not exists (select 1 from usawp.run_people where run_id = :'f1')
  and (select (summary ->> 'people')::int = 3 and (summary ->> 'filled')::int = 3 from usawp.runs where id = :'f1'));
select pg_temp.tc('Mae Mergekeep', date '1981-01-01') as maekeep \gset
select teamup.merge(:'maekeep', :'maedrop') as _ \gset
select pg_temp.chk('usawp: merging TeamUp people moves the import''s log lines to the combined record',
  (select details ->> 'record' = :'maekeep' from public.activity_log where action = 'usawp_fill'
    and subject_name = 'Mae Mergedrop'));
select pg_temp.acct(:'T1', 'Theo', 'Accountside', date '1980-01-01');
select pg_temp.acct(:'T4', 'Mira', 'Accountside', date '1981-01-01');
select pg_temp.acct(:'T5', 'Una', 'Accountside', null);
select public.coach_teamup_link(:'teo', :'T1') as _ \gset
select public.coach_teamup_link(:'maekeep', :'T4') as _ \gset
select public.coach_teamup_link(:'ula', :'T5') as _ \gset
select pg_temp.chk('usawp: linking a TeamUp person moves the import''s log lines about them to the account',
  (select subject_user = :'T1'::uuid from public.activity_log where action = 'usawp_fill'
    and details ->> 'record' = :'teo')
  and (select subject_user = :'T4'::uuid from public.activity_log where action = 'usawp_fill'
    and details ->> 'record' = :'maekeep')
  and (select count(*) = 2 and bool_and(subject_user = :'T5'::uuid) from public.activity_log
       where action in ('usawp_fill', 'usawp_answer') and details ->> 'record' = :'ula'));
select public.close_account(:'T1') as _ \gset
select public.close_account(:'T4') as _ \gset
select public.close_account(:'T5') as _ \gset
select pg_temp.chk('usawp: closing an account scrubs the TeamUp name from the import''s log lines, whatever the'
    ' account''s name',
  not exists (select 1 from public.activity_log where action like 'usawp%'
              and (summary ~ 'Teo|Teamname|Mae|Merge|Ula|Unsure|Accountside'
                or subject_name ~ 'Teo|Teamname|Mae|Merge|Ula|Unsure|Accountside'))
  and (select count(*) = 4 and bool_and(subject_name = 'Closed account' and summary like '%Closed account%')
       from public.activity_log where action in ('usawp_fill', 'usawp_answer')));

-- Closing an account while a staged import names it as a candidate.
select pg_temp.acct(:'T3', 'Cora', 'Closer', date '1983-03-03');
select pg_temp.tc('Kai Customer', date '1984-04-04') as kai \gset
select public.coach_usawp_stage('f2.csv', jsonb_build_array(
  pg_temp.xr('Cora', 'Closer', '3/3/1983', '740004'),
  pg_temp.xr('Coralie', 'Closer', '3/3/1983', '740005'),
  pg_temp.xr('Kai', 'Customer', '4/4/1984', '740006'),
  pg_temp.xr('Zoe', 'Bystander', '5/5/1985', '740007'))) as _ \gset
select id as f2 from usawp.runs where status = 'staged' \gset
select person as coralie from usawp.run_people where run_id = :'f2' and first_name = 'Coralie' \gset
select pg_temp.chk('usawp: (setup) the staged import lists the account and the TeamUp person as candidates',
  (select count(*) = 3 from usawp.run_people where run_id = :'f2'
   and (candidates::text like '%' || :'T3' || '%' or candidates::text like '%' || :'kai' || '%')));
select pg_temp.acct(:'T6', 'Kai', 'Customer', date '1984-04-04');
select public.coach_teamup_link(:'kai', :'T6') as _ \gset
select public.close_account(:'T3') as _ \gset
select public.close_account(:'T6') as _ \gset
-- closing acts as the player for the rest of the transaction
select set_config('app.actor', '', true) as _ \gset
select pg_temp.chk('usawp: closing an account forgets staged people whose candidates name it or its TeamUp record',
  not exists (select 1 from usawp.run_people where candidates::text like '%' || :'T3' || '%'
    or candidates::text like '%' || :'kai' || '%')
  and not exists (select 1 from usawp.run_people where to_jsonb(run_people)::text ~ 'Cora|Kai')
  and exists (select 1 from usawp.run_people where run_id = :'f2' and last_name = 'Bystander'));
select pg_temp.fails('usawp: an answer about an account closed since the upload is refused',
  format($q$select public.coach_usawp_answer(%L, %s, 'account', %L, 'same')$q$, :'f2', :'coralie', :'T3'),
    'closed their account');

-- Two export people with one member number, matched to two different records: neither is filled.
select pg_temp.tc('Ann Alpha', date '1986-06-06') as ann \gset
select pg_temp.tc('Bob Beta', date '1987-07-07') as bob \gset
select public.coach_usawp_stage('f3.csv', jsonb_build_array(
  pg_temp.xr('Ann', 'Alpha', '6/6/1986', '750001', '1/1/2027'),
  pg_temp.xr('Bob', 'Beta', '7/7/1987', '750001', '1/1/2027'),
  pg_temp.xr('Cal', 'Gamma', '8/8/1988', '750002'))) as _ \gset
select id as f3 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: staging forgets the people of runs that can no longer be applied',
  not exists (select 1 from usawp.run_people where run_id = :'f2')
  and (select status = 'superseded' and (summary ->> 'people')::int = 4 from usawp.runs where id = :'f2'));
select pg_temp.chk('usawp: two people sharing a member number but matched to different records are both conflicts',
  (select o = 'fill' from pg_temp.mp('Alpha')) and (select o = 'fill' from pg_temp.mp('Beta'))
  and (select (v -> 'counts' ->> 'conflicts')::int = 2
          and (select array_agg(e ->> 'last_name' order by e ->> 'last_name') from jsonb_array_elements(v ->
            'conflicts') e) = array['Alpha', 'Beta']
       from (select public.coach_usawp_preview(:'f3'::uuid) as v) x));
select public.coach_usawp_apply(:'f3') as s3 \gset
select pg_temp.chk('usawp: Apply fills neither record when two people share a member number',
  (select usaw_number is null and usaw_status_as_of is null from pg_temp.cu(:'ann'))
  and (select usaw_number is null and usaw_status_as_of is null from pg_temp.cu(:'bob'))
  and (:'s3'::jsonb ->> 'conflicts')::int = 2);

-- A card answered "Same person" on two records, then the player types another number: next month leaves it alone.
select pg_temp.acct(:'T2', 'Twin', 'Typed', date '1988-08-08');
update public.profiles set usaw_expires = null where id = :'T2';
select pg_temp.tc('Twin Typed', date '1988-08-08') as twin \gset
select public.coach_usawp_stage('f4.csv', jsonb_build_array(pg_temp.xr('Twin', 'Typed', '8/8/1988', '760001',
  '1/1/2027', 'Current'))) as _ \gset
select id as f4 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f4', pg_temp.pn(:'f4', 'Typed'), 'account', :'T2', 'same') as _ \gset
select public.coach_usawp_answer(:'f4', pg_temp.pn(:'f4', 'Typed'), 'teamup', :'twin', 'same') as _ \gset
select pg_temp.chk('usawp: an answer about an account is logged against the account',
  (select count(*) = 1 from public.activity_log where action = 'usawp_answer' and subject_user = :'T2'::uuid
    and subject_name = 'Twin Typed'));
select public.coach_usawp_apply(:'f4') as _ \gset
select pg_temp.chk('usawp: (setup) both records answered same get the number',
  (select usaw_number = '760001' from public.profiles where id = :'T2')
    and (pg_temp.cu(:'twin')).usaw_number = '760001');
select pg_temp.as_user(:'T2');
set role authenticated;
update public.profiles set usaw_number = '760099' where id = :'T2';
reset role;
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('f5.csv', jsonb_build_array(pg_temp.xr('Twin', 'Typed', '8/8/1988', '760001',
  '6/6/2027', 'Lapsed'))) as _ \gset
select id as f5 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp: (setup) the two-record card comes back already answered',
  (select o = 'review' and rsn = 'several' from pg_temp.mp('Typed'))
  and (select r ->> 'answer' = 'same' from jsonb_array_elements(public.coach_usawp_preview(:'f5'::uuid) -> 'review')
    r));
select public.coach_usawp_apply(:'f5') as _ \gset
select pg_temp.chk('usawp: a number the player typed after a confirmation on two records is left alone, status'
    ' included',
  (select usaw_number = '760099' and usaw_status is null
    and usaw_expires = date '2027-01-01' from public.profiles where id = :'T2')
  and (select usaw_number = '760001' and usaw_status = 'Lapsed'
    and usaw_expires = date '2027-06-06' from pg_temp.cu(:'twin')));

-- Undo writes a log line too.
select id as twin_ans from usawp.answers where customer_id = :'twin' \gset
select public.coach_usawp_undo(:'twin_ans') as _ \gset
select pg_temp.chk('usawp: forgetting an answer writes a log line naming the record',
  (select count(*) = 1 and bool_and(subject_user is null and subject_name = 'Twin Typed' and actor = :'D'::uuid
          and summary = 'Forgot a remembered USA Water Polo answer for Twin Typed' and details ->> 'record' = :'twin')
   from public.activity_log where action = 'usawp_undo'));

-- Folding needs a birthday; rows with no name are counted.
select public.coach_usawp_stage('f6.csv', jsonb_build_array(
  pg_temp.xr('Ned', 'Nobday', '', '770001'),
  pg_temp.xr('Ned', 'Nobday', '', '770002'),
  pg_temp.xr('Ona', 'Onebday', '1/1/1990', '770004', '1/1/2026'),
  pg_temp.xr('Ona', 'Onebday', '1/1/1990', '770005', '1/1/2027'),
  pg_temp.xr('', '', '1/1/1990', '770003'),
  pg_temp.xr(' ', '', '', ''))) as f6 \gset
select pg_temp.chk('usawp: rows with one name and no birthday are not folded together',
  (select count(*) = 2 from usawp.run_people where run_id = (:'f6'::jsonb #>> '{run,id}')::uuid
    and last_name = 'Nobday')
  and (select count(*) = 1 and bool_and(numbers = '{770005,770004}') from usawp.run_people
       where run_id = (:'f6'::jsonb #>> '{run,id}')::uuid and last_name = 'Onebday'));
select pg_temp.chk('usawp: rows with no name are counted in the preview and the run summary',
  (:'f6'::jsonb -> 'counts' ->> 'no_name')::int = 2
  and (select (summary ->> 'no_name')::int = 2
    and (summary ->> 'rows')::int = 6 from usawp.runs where id = (:'f6'::jsonb #>> '{run,id}')::uuid));

-- Security: helpers have a fixed search_path; the tables have row security; the browser can't reach any of it.
select pg_temp.chk('usawp: every function in the usawp schema has a fixed search_path',
  not exists (select 1 from pg_proc p where p.pronamespace = 'usawp'::regnamespace
              and not coalesce(array_to_string(p.proconfig, ',') like '%search_path=%', false)));
select pg_temp.chk('usawp: row level security is on for every usawp table',
  (select count(*) = 4 and bool_and(c.relrowsecurity) from pg_class c where c.relnamespace = 'usawp'::regnamespace
    and c.relkind = 'r'));
select pg_temp.chk('usawp: anon cannot run the coach_usawp functions; nobody signed in can use the usawp schema',
  (select count(*) = 7 and bool_and(not has_function_privilege('anon', p.oid,
    'execute') and has_function_privilege('authenticated', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'coach\_usawp\_%')
  and not has_schema_privilege('authenticated', 'usawp', 'usage') and not has_schema_privilege('anon', 'usawp',
    'usage'));
select pg_temp.fails('usawp: anon cannot run the import', 'select public.coach_usawp_last()', 'permission denied',
  'anon');
select pg_temp.as_user(:'A');
select pg_temp.chk('usawp: every coach_usawp function refuses a player',
  (select bool_and(pg_get_functiondef(p.oid) like '%if not public.is_coach() then raise exception ''Coaches only.''%')
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'coach\_usawp\_%'));
select pg_temp.fails('usawp: a player cannot read the remembered answers', 'select public.coach_usawp_answers()',
  'Coaches only.');
select pg_temp.fails('usawp: a player cannot stage an export',
  $q$select public.coach_usawp_stage('x.csv', '[{"First Name":"A"}]'::jsonb)$q$, 'Coaches only.');
rollback;
