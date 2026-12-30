-- USA Water Polo import, one person with two memberships (20261222050000): two rows that land on the same record and
-- are one person fold into one card, keeping the newest membership. Made-up people only.
\i supabase/migrations/20261222050000_usawp_two_memberships.sql
begin;
select pg_temp.tc('Pia Pairing', date '2000-05-05') as pia \gset
select pg_temp.tc('Margaret Mock', date '2001-03-03') as mock \gset
select pg_temp.tc('Danielle Dorsey', date '1999-09-09', null, null, null, null, array['Dani Dorsey']) as dorsey \gset
select pg_temp.tc('Robert Rook', date '1985-01-01', null, null, null, null, array['Bob Rook']) as rook \gset
select pg_temp.tc('Tess Thirty', date '1990-01-01') as thirty \gset
select pg_temp.tc('Mo Missing', date '1991-01-01') as missing \gset
select pg_temp.tc('Nell Noday', null) as noday \gset
select pg_temp.tc('Tri Triple', date '1993-03-03') as triple \gset
-- the record holds the older membership's number
select pg_temp.tc('Ola Oldnum', date '1994-04-04', '790002') as oldnum \gset
-- one-word names: no last name to compare
select pg_temp.tc('Sol', date '1980-01-01', '791002') as sol \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('dupes.csv', jsonb_build_array(
  -- the older membership comes first in the file: the kept one is chosen by expiry, not by order
  pg_temp.xr('Pia', 'Pairing', '5/6/2000', '710002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pia', 'Pairing', '5/5/2000', '710001', '1/1/2027', 'Current'),
  pg_temp.xr('Margaret', 'Mock', '3/3/2001', '720001', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Peggy', 'Mock', '3/3/2001', '720002', '1/1/2027', 'Current'),
  pg_temp.xr('Danielle', 'Dorsey', '9/9/1999', '730001', '1/1/2027', 'Current'),
  pg_temp.xr('Dani', 'Dorsey', '9/11/1999', '730002', '1/1/2022', 'Lapsed'),
  pg_temp.xr('Robert', 'Rook', '1/1/1985', '740001', '1/1/2027', 'Current'),
  pg_temp.xr('Bob', 'Rook', '1/2/1985', '740002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Tess', 'Thirty', '1/1/1990', '750001', '1/1/2027', 'Current'),
  pg_temp.xr('Tess', 'Thirty', '1/31/1990', '750002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Mo', 'Missing', '1/1/1991', '760001', '1/1/2027', 'Current'),
  pg_temp.xr('Mo', 'Missing', '', '760002', '1/1/2021', 'Lapsed'),
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tri', 'Triple', '3/4/1993', '780001', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Tri', 'Triple', '3/3/1993', '780002', '1/1/2027', 'Current'),
  pg_temp.xr('Tri', 'Triple', '3/2/1993', '780003', '1/1/2023', 'Lapsed'),
  pg_temp.xr('Ola', 'Oldnum', '4/4/1994', '790001', '1/1/2027', 'Current'),
  pg_temp.xr('Ola', 'Oldnum', '4/5/1994', '790002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Sol', '', '1/1/1980', '791001', '1/1/2027', 'Current'),
  pg_temp.xr('Sky', '', '1/1/1980', '791002', '1/1/2021', 'Lapsed'))) as _ \gset
select id as f1 from usawp.runs where status = 'staged' \gset

select pg_temp.chk('usawp2: same name, birthdays 1 day apart, one record: one person, the other folded into it',
  (select outcome = 'fill' and reason = 'name_birthday' and numbers = '{710001,710002}' and folded_into is null
          and memberships =
    '[{"number":"710001","birthday":"2000-05-05","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"710002","birthday":"2000-05-06","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'::jsonb
          and jsonb_array_length(candidates) = 1 and (candidates -> 0 ->> 'id')::uuid = :'pia'
   from usawp.run_people where run_id = :'f1' and last_name = 'Pairing' and numbers[1] = '710001')
  and (select outcome = 'folded' and reason = 'second_membership' and numbers = '{710002}' and memberships is null
              and folded_into = (select person from usawp.run_people where run_id = :'f1' and numbers[1] = '710001')
              and (candidates -> 0 ->> 'id')::uuid = :'pia'
       from usawp.run_people where run_id = :'f1' and last_name = 'Pairing' and numbers[1] = '710002'));
select pg_temp.chk('usawp2: a nickname (same last name and birthday, different first names) folds',
  (select first_name = 'Peggy' and numbers = '{720002,720001}' and jsonb_array_length(memberships) = 2
          and memberships -> 0 ->> 'number' = '720002'
   from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and folded_into is null)
  and (select first_name = 'Margaret' and outcome = 'folded'
              and folded_into = (select person from usawp.run_people where run_id = :'f1' and numbers[1] = '720002')
       from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and numbers[1] = '720001'));
select pg_temp.chk('usawp2: a combined person matches by its best membership (the older membership''s name and'
    ' birthday)',
  -- Peggy alone matches the record by last name only; the folded Margaret matches it by name and birthday
  (select first_name = 'Peggy' and outcome = 'fill' and reason = 'name_birthday'
          and candidates -> 0 -> 'would_fill' ? 'usaw_number' and (candidates -> 0 ->> 'id')::uuid = :'mock'
   from usawp.run_people where run_id = :'f1' and last_name = 'Mock' and folded_into is null));
select pg_temp.chk('usawp2: similar first names (same first letter, same last name) with birthdays 2 days apart fold',
  (select first_name = 'Danielle' and outcome = 'fill' and numbers = '{730001,730002}'
    and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'f1' and last_name = 'Dorsey' and folded_into is null)
  and (select first_name = 'Dani' and outcome = 'folded' from usawp.run_people where run_id = :'f1'
    and numbers[1] = '730002'));
select pg_temp.chk('usawp2: first names with different first letters and birthdays 1 day apart are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
                                    and memberships is null and cardinality(numbers) = 1)
   from usawp.run_people where run_id = :'f1' and last_name = 'Rook'));
select pg_temp.chk('usawp2: same name, birthdays 30 days apart, are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'f1' and last_name = 'Thirty'));
select pg_temp.chk('usawp2: same name, one birthday missing, are not folded',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'f1' and last_name = 'Missing'));
select pg_temp.chk('usawp2: a name-only match stays a review card, now one card showing both memberships',
  (select outcome = 'review' and reason = 'name_only' and numbers = '{770001,770002}'
          and jsonb_array_length(memberships) = 2 and memberships -> 1 ->> 'number' = '770002'
          -- the two memberships disagree on the birthday, so Apply would leave the record's birthday alone
          and not (candidates -> 0 -> 'would_fill' ? 'birthday')
   from usawp.run_people where run_id = :'f1' and last_name = 'Noday' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'f1' and numbers[1] = '770002'));
select pg_temp.chk('usawp2: three memberships fold into the newest',
  (select outcome = 'fill' and numbers = '{780002,780003,780001}'
          and (select array_agg(m ->> 'number' order by o) from jsonb_array_elements(memberships) with ordinality x(m,
            o))
              = array['780002', '780003', '780001']
   from usawp.run_people where run_id = :'f1' and last_name = 'Triple' and folded_into is null)
  and (select count(*) = 2 and bool_and(outcome = 'folded' and folded_into = (
              select person from usawp.run_people where run_id = :'f1' and numbers[1] = '780002'))
       from usawp.run_people where run_id = :'f1' and last_name = 'Triple' and numbers[1] <> '780002'));
select pg_temp.chk('usawp2: a record holding the older membership''s number still fills in the newer one',
  (select outcome = 'fill' and reason = 'number' and numbers = '{790001,790002}'
          and candidates -> 0 -> 'would_fill' ? 'usaw_number' and (candidates -> 0 ->> 'id')::uuid = :'oldnum'
   from usawp.run_people where run_id = :'f1' and last_name = 'Oldnum' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'f1' and numbers[1] = '790002'));
select pg_temp.chk('usawp2: two people with no last name are not folded by the last-name rules',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null)
   from usawp.run_people where run_id = :'f1' and first_name in ('Sol', 'Sky')));
select jsonb_agg(to_jsonb(rp) order by person) as before_rematch from usawp.run_people rp where run_id = :'f1' \gset
select usawp.match(:'f1');
select pg_temp.chk('usawp2: matching the same run again gives the same people, numbers and memberships',
  (select jsonb_agg(to_jsonb(rp) order by person) from usawp.run_people rp where run_id = :'f1') =
    :'before_rematch'::jsonb);

-- the preview: one card per person, folded people counted
select public.coach_usawp_stage('pair.csv', jsonb_build_array(
  pg_temp.xr('Pia', 'Pairing', '5/6/2000', '710002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pia', 'Pairing', '5/5/2000', '710001', '1/1/2027', 'Unpaid'),
  pg_temp.xr('Tess', 'Thirty', '1/1/1990', '750001', '1/1/2027', 'Current'))) as pv \gset
select id as f2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: the preview counts folded people and lists none of them',
  (:'pv'::jsonb -> 'counts' ->> 'folded')::int = 1 and (:'pv'::jsonb -> 'counts' ->> 'two_memberships')::int = 1
  and (select count(*) = 0 from jsonb_array_elements(
         (:'pv'::jsonb -> 'fill') || (:'pv'::jsonb -> 'review') || (:'pv'::jsonb -> 'none') || (:'pv'::jsonb ->
           'no_change')
         || (:'pv'::jsonb -> 'needs_action') || (:'pv'::jsonb -> 'conflicts')) e
       where e -> 'numbers' ->> 0 = '710002')
  and (select e -> 'numbers' = '["710001","710002"]' and jsonb_array_length(e -> 'memberships') = 2
    and e -> 'folded_into' = 'null'
       from jsonb_array_elements(:'pv'::jsonb -> 'fill') e where e ->> 'last_name' = 'Pairing')
  and (select count(*) = 1 from jsonb_array_elements(:'pv'::jsonb -> 'needs_action') e where e ->> 'last_name' =
    'Pairing')
  and (:'pv'::jsonb -> 'counts' ->> 'conflicts')::int = 0
  and (select targets = '[]' and not needs_action and not conflict and outcome = 'folded'
              and (j ->> 'folded_into')::int = (select person from usawp.run_people where run_id = :'f2'
                and numbers[1] = '710001')
       from usawp.people_live(:'f2') where j -> 'numbers' ->> 0 = '710002'));

-- a coach confirms a combined card; the next import remembers both numbers and keeps it combined
select public.coach_usawp_stage('confirm1.csv', jsonb_build_array(
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'))) as _ \gset
select id as f3 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_answer(:'f3',
  (select person from usawp.run_people where run_id = :'f3' and folded_into is null and outcome = 'review'),
                                 'teamup', :'noday', 'same') as _ \gset
select public.coach_usawp_apply(:'f3') as _ \gset
select public.coach_usawp_stage('confirm2.csv', jsonb_build_array(
  pg_temp.xr('Nell', 'Noday', '4/4/1992', '770001', '1/1/2027', 'Current'),
  pg_temp.xr('Nell', 'Noday', '4/5/1992', '770002', '1/1/2020', 'Lapsed'))) as pc \gset
select id as f4 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a combined card a coach confirmed stays combined at the next import',
  (select usaw_number = '770001' from teamup.customers where id = :'noday')
  and (select count(*) = 1 and bool_and(outcome in ('fill',
    'no_change') and reason = 'remembered' and numbers = '{770001,770002}'
                                        and jsonb_array_length(memberships) = 2)
       from usawp.run_people where run_id = :'f4' and folded_into is null)
  and (select count(*) = 1 and bool_and(outcome = 'folded' and numbers = '{770002}')
       from usawp.run_people where run_id = :'f4' and folded_into is not null)
  and (:'pc'::jsonb -> 'counts' ->> 'conflicts')::int = 0 and (:'pc'::jsonb -> 'counts' ->> 'folded')::int = 1);
rollback;

-- Apply on a combined card: fills the newer membership and saves the question on the record
begin;
select 'b0000000-0000-0000-0000-0000000000b1'::uuid as kay \gset
select pg_temp.acct(:'kay', 'Kay', 'Acctpair', null, '810001');
select pg_temp.tc('Tee Teamup', date '1997-07-07', '820001') as tee \gset
select pg_temp.tc('Una Unasked', date '1998-08-08', '830001') as una \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('ask.csv', jsonb_build_array(
  pg_temp.xr('Kay', 'Acctpair', '6/6/1996', '810001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Kay', 'Acctpair', '6/7/1996', '810002', '1/1/2027', 'Current'),
  pg_temp.xr('Tee', 'Teamup', '7/7/1997', '820001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tee', 'Teamup', '7/8/1997', '820002', '1/1/2027', 'Current'),
  pg_temp.xr('Una', 'Unasked', '8/8/1998', '830001', '1/1/2027', 'Current'))) as pv \gset
select id as fa from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) the account pair and the TeamUp pair each fold into one person',
  (select count(*) = 2 from usawp.run_people where run_id = :'fa' and outcome = 'folded'));
select memberships as kay_mem from usawp.run_people where run_id = :'fa' and last_name = 'Acctpair'
  and folded_into is null \gset
select public.coach_usawp_apply(:'fa') as ap \gset
select pg_temp.chk('usawp2: Apply fills the newer number, expiry and status, and asks the player',
  (select usaw_number = '810002' and usaw_status = 'Current'
          and usaw_choice = :'kay_mem'::jsonb and jsonb_array_length(usaw_choice) = 2
          and usaw_choice -> 0 ->> 'number' = '810002' and usaw_choice -> 1 ->> 'number' = '810001'
   from public.profiles where id = :'kay')
  and (:'ap'::jsonb ->> 'asked')::int = 2);
select pg_temp.chk('usawp2: Apply leaves the birthday alone when the two memberships disagree',
  (select birthday is null from public.profiles where id = :'kay'));
select pg_temp.chk('usawp2: Apply on a TeamUp record saves the question there',
  (select usaw_number = '820002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and birthday = date '1997-07-07'
          and jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '820002'
   from teamup.customers where id = :'tee')
  and (select usaw_choice is null from teamup.customers where id = :'una'));
select pg_temp.chk('usawp2: the roster keeps each membership under its own number with its own birthday and expiry',
  (select count(*) = 4 and bool_and(case member_number
            when '810001' then birthday = date '1996-06-06' and expires = date '2020-01-01'
            when '810002' then birthday = date '1996-06-07' and expires = date '2027-01-01'
            when '820001' then birthday = date '1997-07-07' and expires = date '2020-01-01'
            when '820002' then birthday = date '1997-07-08' and expires = date '2027-01-01' end)
   from usawp.roster where member_number in ('810001', '810002', '820001', '820002')));
select pg_temp.chk('usawp2: a folded person''s number is not a conflict',
  (:'pv'::jsonb -> 'counts' ->> 'conflicts')::int = 0 and (:'ap'::jsonb ->> 'conflicts')::int = 0);
select pg_temp.chk('usawp2: coach_members reports a player waiting to choose',
  (select usaw_choice_pending from public.coach_members() where id = :'kay')
  and (select count(*) = 1 from public.coach_members() where usaw_choice_pending));
select pg_temp.as_user(:'kay');
select pg_temp.fails('usawp2: a player still cannot write usaw_choice',
  $q$update public.profiles set usaw_choice = '[]' where id = auth.uid()$q$, 'permission denied');
rollback;

-- The player's answer to the two-memberships question, and the question's life: choosing, the next import, typing a
-- number, signing up from TeamUp, combining TeamUp records, closing the account, the log and the download. Made-up
-- people.
begin;
select 'b0000000-0000-0000-0000-0000000000c1'::uuid as pat \gset
select 'b0000000-0000-0000-0000-0000000000c2'::uuid as quin \gset
select 'b0000000-0000-0000-0000-0000000000c3'::uuid as ria \gset
select 'b0000000-0000-0000-0000-0000000000c4'::uuid as sid \gset
select 'b0000000-0000-0000-0000-0000000000c5'::uuid as wes \gset
select pg_temp.acct(:'pat', 'Pat', 'Pickone', null, '910001');
select pg_temp.acct(:'quin', 'Quin', 'Quickpick', null, '920001');
select pg_temp.acct(:'ria', 'Ria', 'Roundone', null, '930001');
select pg_temp.acct(:'sid', 'Sid', 'Sixdigits', null, '940001');
select pg_temp.acct(:'wes', 'Wes', 'Twice', null, '950001');
-- no expiry yet (the test profiles start with a far-off one): a choice of the number already held keeps a later expiry
update public.profiles set usaw_expires = null where id in (:'pat', :'quin', :'ria', :'sid', :'wes');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('choose1.csv', jsonb_build_array(
  pg_temp.xr('Pat', 'Pickone', '6/6/1996', '910001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pat', 'Pickone', '6/7/1996', '910002', '1/1/2027', 'Current'),
  pg_temp.xr('Quin', 'Quickpick', '2/2/1995', '920001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Quin', 'Quickpick', '2/3/1995', '920002', '1/1/2027', 'Current'),
  pg_temp.xr('Ria', 'Roundone', '3/3/1994', '930001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ria', 'Roundone', '3/4/1994', '930002', '1/1/2027', 'Current'),
  pg_temp.xr('Sid', 'Sixdigits', '4/4/1993', '940001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Sid', 'Sixdigits', '4/5/1993', '940002', '1/1/2027', 'Current'),
  pg_temp.xr('Wes', 'Twice', '5/5/1992', '950001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wes', 'Twice', '5/6/1992', '950002', '1/1/2027', 'Current'))) as _ \gset
select id as c1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'c1') as ap1 \gset
select pg_temp.chk('usawp2: (setup) five players are each asked which membership is theirs',
  (:'ap1'::jsonb ->> 'asked')::int = 5
  and (select count(*) = 5 from public.profiles where usaw_choice is not null and id in (:'pat', :'quin', :'ria',
    :'sid', :'wes')));

-- the question survives a second Apply before the player answers
select public.coach_usawp_stage('choose1b.csv', jsonb_build_array(
  pg_temp.xr('Wes', 'Twice', '5/5/1992', '950001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wes', 'Twice', '5/6/1992', '950002', '1/1/2027', 'Current'))) as _ \gset
select id as c1b from usawp.runs where status = 'staged' \gset
select to_jsonb(p) - 'updated_at' as wes_before from public.profiles p where id = :'wes' \gset
select public.coach_usawp_apply(:'c1b') as ap1b \gset
select pg_temp.chk('usawp2: a second Apply before the player answers keeps the question',
  (select usaw_choice is not null and jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '950002'
   from public.profiles where id = :'wes')
  and (:'ap1b'::jsonb ->> 'asked')::int = 1 and (:'ap1b'::jsonb ->> 'filled')::int = 0
  and (select to_jsonb(p) - 'updated_at' = :'wes_before'::jsonb from public.profiles p where id = :'wes'));

-- Pat picks the older membership
select usaw_status_as_of as pat_asof from public.profiles where id = :'pat' \gset
select pg_temp.as_user(:'pat');
select public.choose_usawp_membership('910001') as _ \gset
select pg_temp.chk('usawp2: choosing sets the number, expiry, status and birthday from the picked membership and'
    ' clears the question',
  (select usaw_number = '910001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed'
          and birthday = date '1996-06-06' and usaw_choice is null
   from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: choosing keeps the membership status',
  (select usaw_status = 'Lapsed' and usaw_status_as_of = :'pat_asof'::date from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: choosing remembers same for the pick and not the same for the others, answered by the'
    ' player',
  (select count(*) = 2 and bool_and(answered_by = :'pat' and profile_id = :'pat' and customer_id is null
                                    and answer = case member_number when '910001' then 'same' else 'not_same' end)
   from usawp.answers where profile_id = :'pat'));
select pg_temp.chk('usawp2: choosing writes a usawp_choice log line naming the player, without numbers',
  (select count(*) = 1 and bool_and(actor = :'pat' and subject_user = :'pat' and details = jsonb_build_object('record',
    :'pat'::text)
                                    and summary !~ '\d{6}' and details - 'record' = '{}'::jsonb)
   from public.activity_log where action = 'usawp_choice' and subject_user = :'pat'));
select pg_temp.fails('usawp2: choosing with nothing to choose fails',
  $q$select public.choose_usawp_membership('910001')$q$, 'There is nothing to choose.');

-- Quin picks the newer membership
select pg_temp.as_user(:'quin');
select public.choose_usawp_membership('920002') as _ \gset
select pg_temp.chk('usawp2: (setup) Quin kept the newer membership',
  (select usaw_number = '920002' and usaw_status = 'Current'
    and usaw_choice is null from public.profiles where id = :'quin'));

-- Ria still has her question
select pg_temp.as_user(:'ria');
select pg_temp.fails('usawp2: choosing a number that is not offered fails',
  $q$select public.choose_usawp_membership('999999')$q$, 'That membership is not one of yours.');
select pg_temp.fails('usawp2: a player cannot choose for someone else',
  $q$select public.choose_usawp_membership('910002')$q$, 'That membership is not one of yours.');
-- Wes still has his question: Ria passing one of his offered numbers gets the error, and Wes's record is untouched
select to_jsonb(p) as wes_open from public.profiles p where id = :'wes' \gset
select pg_temp.fails('usawp2: another signed-in player passing your offered number gets the error',
  $q$select public.choose_usawp_membership('950001')$q$, 'That membership is not one of yours.');
select pg_temp.chk('usawp2: another player passing your number leaves your record and answers untouched',
  (select to_jsonb(p) = :'wes_open'::jsonb and usaw_choice is not null from public.profiles p where id = :'wes')
  and not exists (select 1 from usawp.answers where member_number in ('950001', '950002')));
select pg_temp.chk('usawp2: a failed choice changes nothing',
  (select usaw_number = '930002' and usaw_choice is not null from public.profiles where id = :'ria')
  and (select usaw_choice is null and usaw_number = '910001' from public.profiles where id = :'pat'));
select pg_temp.chk('usawp2: Download my data includes the open question',
  (public.my_data() -> 'profile' -> 'usaw_choice') = (select usaw_choice from public.profiles where id = :'ria')
  and jsonb_array_length(public.my_data() -> 'profile' -> 'usaw_choice') = 2);

-- Sid types a different number: the question goes away (the player did not choose, so no answers either)
select pg_temp.as_user(:'sid');
set local role authenticated;
update public.profiles set usaw_number = '999888' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: a player typing a different member number clears the question',
  (select usaw_number = '999888' and usaw_choice is null
    and usaw_status is null from public.profiles where id = :'sid'));

-- the next import after the choices: nothing folds, the picked membership is remembered, the pick is not overwritten
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('choose2.csv', jsonb_build_array(
  pg_temp.xr('Pat', 'Pickone', '6/6/1996', '910001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Pat', 'Pickone', '6/7/1996', '910002', '1/1/2027', 'Current'),
  pg_temp.xr('Quin', 'Quickpick', '2/2/1995', '920001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Quin', 'Quickpick', '2/3/1995', '920002', '1/1/2027', 'Current'))) as _ \gset
select id as c2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: the next import after a choice does not fold',
  (select count(*) = 0 from usawp.run_people where run_id = :'c2' and (outcome = 'folded' or memberships is not null)));
select public.coach_usawp_apply(:'c2') as ap2 \gset
select pg_temp.chk('usawp2: the next import after a choice fills the picked membership, older number included',
  (select usaw_number = '910001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed' and usaw_choice is null
   from public.profiles where id = :'pat')
  and (select usaw_number = '920002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is null
       from public.profiles where id = :'quin')
  and (:'ap2'::jsonb ->> 'asked')::int = 0);

-- a TeamUp person with a question signs up: the question comes to the account, and "details confirmed" stays
select pg_temp.tc('Tee Linkable', date '1997-07-07', '960001') as tee \gset
select pg_temp.tc('Una Linkable', date '1998-08-08', '970001') as una \gset
select pg_temp.tc('Vic Linkable', date '1999-09-09', '980001') as vic \gset
select public.coach_usawp_stage('choose3.csv', jsonb_build_array(
  pg_temp.xr('Tee', 'Linkable', '7/7/1997', '960001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tee', 'Linkable', '7/8/1997', '960002', '1/1/2027', 'Current'),
  pg_temp.xr('Una', 'Linkable', '8/8/1998', '970001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Una', 'Linkable', '8/9/1998', '970002', '1/1/2027', 'Current'),
  pg_temp.xr('Vic', 'Linkable', '9/9/1999', '980001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Vic', 'Linkable', '9/10/1999', '980002', '1/1/2027', 'Current'))) as _ \gset
select id as c3 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'c3') as ap3 \gset
select pg_temp.chk('usawp2: (setup) three TeamUp people hold a question',
  (select count(*) = 3 and bool_and(usaw_choice is not null) from teamup.customers where id in (:'tee', :'una',
    :'vic')));
select 'b0000000-0000-0000-0000-0000000000d1'::uuid as tacct \gset
select 'b0000000-0000-0000-0000-0000000000d2'::uuid as uacct \gset
select 'b0000000-0000-0000-0000-0000000000d3'::uuid as vacct \gset
select pg_temp.acct(:'tacct', 'Tee', 'Linkable', date '1997-07-07', '960001');
select pg_temp.acct(:'uacct', 'Una', 'Linkable', date '1998-08-08');
select pg_temp.acct(:'vacct', 'Vic', 'Linkable', date '1999-09-09', '555555');
update public.profiles set profile_confirmed_at = now() where id in (:'tacct', :'uacct', :'vacct');
select teamup.link(:'tee', :'tacct', :'D') as _ \gset
select teamup.link(:'una', :'uacct', :'D') as _ \gset
select teamup.link(:'vic', :'vacct', :'D') as _ \gset
select pg_temp.chk('usawp2: a TeamUp person''s question moves to their account when they sign up, without resetting'
    ' confirmed details',
  (select jsonb_array_length(usaw_choice) = 2 and usaw_choice -> 0 ->> 'number' = '960002' and usaw_number = '960001'
          and profile_confirmed_at is not null
   from public.profiles where id = :'tacct'));
select pg_temp.chk('usawp2: a TeamUp person''s question also moves to an account with no number, which takes the'
    ' number',
  (select usaw_choice is not null and usaw_number = '970002' from public.profiles where id = :'uacct'));
select pg_temp.chk('usawp2: a TeamUp person''s question does not move to an account with another number',
  (select usaw_choice is null and usaw_number = '555555' from public.profiles where id = :'vacct'));
select pg_temp.chk('usawp2: linking to an account with another number drops the question from the TeamUp record',
  (select usaw_choice is null and linked_user = :'vacct' from teamup.customers where id = :'vic'));

select pg_temp.as_user(:'tacct');
select public.choose_usawp_membership('960001') as _ \gset
select pg_temp.as_user(:'D');
select teamup.link(:'tee', :'tacct', :'D') as _ \gset
select pg_temp.chk('usawp2: linking moves the question off the TeamUp record',
  (select usaw_choice is null from teamup.customers where id = :'tee')
  and (select usaw_choice is null and usaw_number = '960001' from public.profiles where id = :'tacct'));

-- two TeamUp records combined: the question is kept
select pg_temp.tc('Kit Keeper', date '1990-10-10', '711111') as kit \gset
select pg_temp.tc('Kit Keeper', date '1990-10-10', '711111') as kit2 \gset
update teamup.customers set usaw_choice =
  '[{"number":"711111","birthday":"1990-10-10","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"711112","birthday":"1990-10-10","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kit2';
select teamup.merge(:'kit', :'kit2') as _ \gset
select pg_temp.chk('usawp2: combining two TeamUp records keeps the question',
  (select usaw_choice -> 0 ->> 'number' = '711111' and jsonb_array_length(usaw_choice) = 2
   from teamup.customers where id = :'kit') and not exists (select 1 from teamup.customers where id = :'kit2'));

-- closing the account clears the question and scrubs the player's own log line
select pg_temp.as_user(:'ria');
select public.choose_usawp_membership('930001') as _ \gset
select pg_temp.chk('usawp2: (setup) Ria chose, so her log line exists',
  exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'ria'));
update public.profiles set usaw_choice = '[{"number":"930001"}]'::jsonb where id = :'ria';
select pg_temp.as_user(:'D');
select public.close_account(:'ria') as _ \gset
select pg_temp.chk('usawp2: closing the account clears the question',
  (select usaw_choice is null and closed_at is not null from public.profiles where id = :'ria')
  and (select count(*) > 0 and bool_and(subject_name = 'Closed account' and actor_name = 'Closed account')
       from public.activity_log where action = 'usawp_choice' and subject_user = :'ria'));

select pg_temp.chk('usawp2: choose_usawp_membership runs for signed-in players and not for visitors',
  has_function_privilege('authenticated', 'public.choose_usawp_membership(text)', 'execute')
  and not has_function_privilege('anon', 'public.choose_usawp_membership(text)', 'execute'));
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;

-- an answer filed under the player's linked TeamUp record does not outlive their choice
begin;
select 'b0000000-0000-0000-0000-0000000000e1'::uuid as zed \gset
select pg_temp.acct(:'zed', 'Zed', 'Zeroes', null, '990001');
select pg_temp.tc('Zed Zeroes', date '1991-01-01', null, null, null, null, '{}', :'zed') as zedtu \gset
select pg_temp.tc('Zeddy Dupe', date '1980-01-01') as zdup \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('zed1.csv', jsonb_build_array(
  pg_temp.xr('Zed', 'Zeroes', '1/1/1991', '990001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zed', 'Zeroes', '1/2/1991', '990002', '1/1/2027', 'Current'))) as _ \gset
select id as z1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'z1') as _ \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'zdup', '990002', 'not_same', :'D', now());
select teamup.merge(:'zedtu', :'zdup') as _ \gset
select pg_temp.chk('usawp2: (setup) the linked TeamUp record holds a not_same for the newer number, and Zed has a'
    ' question',
  exists (select 1 from usawp.answers where customer_id = :'zedtu' and member_number = '990002' and answer = 'not_same')
  and (select usaw_choice is not null from public.profiles where id = :'zed'));
select pg_temp.as_user(:'zed');
select public.choose_usawp_membership('990002') as _ \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('zed2.csv', jsonb_build_array(
  pg_temp.xr('Zed', 'Zeroes', '1/1/1991', '990001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zed', 'Zeroes', '1/2/1991', '990002', '1/1/2027', 'Current'))) as _ \gset
select id as z2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: choosing also replaces answers filed under the player''s linked TeamUp record',
  not exists (select 1 from usawp.answers where customer_id = :'zedtu' and member_number in ('990001', '990002'))
  and exists (select 1 from usawp.run_people where run_id = :'z2' and numbers[1] = '990002' and outcome <> 'none'
              and jsonb_array_length(candidates) >= 1));
rollback;

-- USA Water Polo combines the two memberships: the next export has one row, and the question goes. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f1'::uuid as lou \gset
select pg_temp.acct(:'lou', 'Lou', 'Lateone', null, '861001');
update public.profiles set usaw_expires = null where id = :'lou';
select pg_temp.tc('Tia Teamclear', date '1992-02-02', '862001') as tia \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('combine1.csv', jsonb_build_array(
  pg_temp.xr('Lou', 'Lateone', '1/1/1990', '861001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Lou', 'Lateone', '1/2/1990', '861002', '1/1/2027', 'Current'),
  pg_temp.xr('Tia', 'Teamclear', '2/2/1992', '862001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Tia', 'Teamclear', '2/3/1992', '862002', '1/1/2027', 'Current'))) as _ \gset
select id as g1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'g1') as _ \gset
select pg_temp.chk('usawp2: (setup) Lou and Tia are each asked which membership is theirs',
  (select usaw_number = '861002' and usaw_expires = date '2027-01-01'
    and usaw_choice is not null from public.profiles where id = :'lou')
  and (select usaw_number = '862002' and usaw_choice is not null from teamup.customers where id = :'tia'));
-- the next month USA Water Polo has combined them: one row each. Lou's is renewed; Tia's is unchanged (nothing to
-- fill).
select public.coach_usawp_stage('combine2.csv', jsonb_build_array(
  pg_temp.xr('Lou', 'Lateone', '1/2/1990', '861002', '1/1/2028', 'Current'),
  pg_temp.xr('Tia', 'Teamclear', '2/3/1992', '862002', '1/1/2027', 'Current'))) as _ \gset
select id as g2 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'g2') as apg2 \gset
select pg_temp.chk('usawp2: after USA Water Polo combines the memberships, the next import clears the question and'
    ' fills the new expiry',
  (select usaw_number = '861002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'lou')
  and not (select usaw_choice_pending from public.coach_members() where id = :'lou'));
select pg_temp.chk('usawp2: the question also clears on a record with nothing else to fill in, and Apply counts the'
    ' cleared questions',
  (select usaw_number = '862002' and usaw_expires = date '2027-01-01'
    and usaw_choice is null from teamup.customers where id = :'tia')
  and (:'apg2'::jsonb ->> 'cleared')::int = 2 and (:'apg2'::jsonb ->> 'asked')::int = 0);
rollback;

-- Choosing the number the record already holds never moves its expiry back. A question that came with a TeamUp record
-- at sign-up can sit on an account whose own expiry, for the same number, is later. Made-up people.
begin;
select pg_temp.tc('Kim Keeplater', date '1992-02-02') as kimtu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('keep1.csv', jsonb_build_array(
  pg_temp.xr('Kim', 'Keeplater', '2/2/1992', '863001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Kim', 'Keeplater', '2/3/1992', '863002', '1/1/2027', 'Unpaid'))) as _ \gset
select id as k1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'k1') as _ \gset
select 'b0000000-0000-0000-0000-0000000000f3'::uuid as kim \gset
select pg_temp.acct(:'kim', 'Kim', 'Keeplater', date '1992-02-02', '863002');
-- a later import renewed the account's own copy of that number
update public.profiles set usaw_expires = date '2028-01-01', usaw_status = 'Current',
  usaw_status_as_of = date '2099-01-01' where id = :'kim';
select teamup.link(:'kimtu', :'kim', :'D') as _ \gset
select pg_temp.chk('usawp2: (setup) Kim''s question came to the account, whose expiry for the same number is later',
  (select usaw_number = '863002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is not null
          and (select e ->> 'expires' from jsonb_array_elements(usaw_choice) e where e ->> 'number' = '863002') =
            '2027-01-01'
   from public.profiles where id = :'kim'));
select pg_temp.as_user(:'kim');
select public.choose_usawp_membership('863002') as _ \gset
select pg_temp.chk('usawp2: choosing the number the record already holds keeps its later expiry and status',
  (select usaw_number = '863002' and usaw_expires = date '2028-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'kim'));
rollback;

-- A player who types the older number has chosen it: the answers are saved, so the next import keeps it. Made-up
-- people.
begin;
select 'b0000000-0000-0000-0000-0000000000f4'::uuid as ty \gset
select 'b0000000-0000-0000-0000-0000000000f5'::uuid as uma \gset
select 'b0000000-0000-0000-0000-0000000000f7'::uuid as vee \gset
select pg_temp.acct(:'ty', 'Ty', 'Typeold', null, '870001');
select pg_temp.acct(:'uma', 'Uma', 'Typeother', null, '871001');
select pg_temp.acct(:'vee', 'Vee', 'Typelinked', null, '872001');
select pg_temp.tc('Vee Typelinked', date '1980-01-01', null, null, null, null, '{}', :'vee') as veetu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type1.csv', jsonb_build_array(
  pg_temp.xr('Ty', 'Typeold', '3/3/1991', '870001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ty', 'Typeold', '3/4/1991', '870002', '1/1/2027', 'Current'),
  pg_temp.xr('Uma', 'Typeother', '4/4/1991', '871001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Uma', 'Typeother', '4/5/1991', '871002', '1/1/2027', 'Current'),
  pg_temp.xr('Vee', 'Typelinked', '5/5/1991', '872001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Vee', 'Typelinked', '5/6/1991', '872002', '1/1/2027', 'Current'))) as _ \gset
select id as t1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'t1') as _ \gset
select pg_temp.chk('usawp2: (setup) Ty, Uma and Vee are asked, holding the newer numbers',
  (select count(*) = 3 and bool_and(usaw_choice is not null) from public.profiles where id in (:'ty', :'uma', :'vee'))
  and (select usaw_number = '870002' from public.profiles where id = :'ty'));
select usaw_status_as_of as ty_asof from public.profiles where id = :'ty' \gset
select pg_temp.as_user(:'ty');
set local role authenticated;
update public.profiles set usaw_number = '870001' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing the older, lapsed number on offer sets its expiry, status and birthday, as choosing'
    ' it does',
  (select usaw_number = '870001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed'
          and usaw_status_as_of = :'ty_asof'::date and birthday = date '1991-03-03'
   from public.profiles where id = :'ty'));
select pg_temp.chk('usawp2: typing a number on offer saves same for it and not the same for the others',
  (select usaw_number = '870001' and usaw_choice is null from public.profiles where id = :'ty')
  and (select count(*) = 2 and bool_and(profile_id = :'ty' and customer_id is null and answered_by = :'ty'
                                        and answer = case member_number when '870001' then 'same' else 'not_same' end)
       from usawp.answers where member_number in ('870001', '870002')));
select pg_temp.chk('usawp2: typing a number on offer writes one usawp_choice log line, as choosing does, without'
    ' numbers',
  (select count(*) = 1 and bool_and(actor = :'ty' and actor_name = 'Ty Typeold' and subject_name = 'Ty Typeold'
                                    and summary = 'Chose their USA Water Polo membership'
                                    and details = jsonb_build_object('record', :'ty'::text))
   from public.activity_log where action = 'usawp_choice' and subject_user = :'ty'));
-- Vee's linked TeamUp record holds an older answer on the number Vee types
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'veetu', '872001', 'not_same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'vee');
set local role authenticated;
update public.profiles set usaw_number = ' 872001 ' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing a number on offer replaces earlier answers on those numbers, a linked TeamUp'
    ' record''s too',
  (select usaw_choice is null from public.profiles where id = :'vee')
  and (select count(*) = 2 and bool_and(profile_id = :'vee'
    and answer = case member_number when '872001' then 'same' else 'not_same' end)
       from usawp.answers where member_number in ('872001', '872002'))
  and not exists (select 1 from usawp.answers where customer_id = :'veetu'));
select to_jsonb(p) - 'updated_at' as uma_before from public.profiles p where id = :'uma' \gset
select pg_temp.as_user(:'uma');
set local role authenticated;
update public.profiles set usaw_number = ' 871002 ' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: a number change of whitespace only keeps the question, the status and the answers',
  (select usaw_choice is not null and usaw_status = 'Current' and usaw_status_as_of is not null
          and to_jsonb(p) - 'updated_at' - 'usaw_number' = :'uma_before'::jsonb - 'usaw_number'
   from public.profiles p where id = :'uma')
  and not exists (select 1 from usawp.answers where profile_id = :'uma'));
set local role authenticated;
update public.profiles set usaw_number = '999777' where id = auth.uid();
reset role;
select pg_temp.chk('usawp2: typing a number not on offer clears the question and saves no answers',
  (select usaw_number = '999777' and usaw_choice is null from public.profiles where id = :'uma')
  and not exists (select 1 from usawp.answers where profile_id = :'uma'));
select pg_temp.chk('usawp2: typing a number not on offer, or the same number with other spacing, writes no'
    ' usawp_choice line',
  not exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'uma'));
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type2.csv', jsonb_build_array(
  pg_temp.xr('Ty', 'Typeold', '3/3/1991', '870001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ty', 'Typeold', '3/4/1991', '870002', '1/1/2027', 'Current'))) as _ \gset
select id as t2 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'t2') as apt2 \gset
select pg_temp.chk('usawp2: after typing the older number, the next import with both rows keeps it and does not ask'
    ' again',
  (select usaw_number = '870001' and usaw_expires = date '2020-01-01' and usaw_status = 'Lapsed' and usaw_choice is null
   from public.profiles where id = :'ty')
  and (:'apt2'::jsonb ->> 'asked')::int = 0);
rollback;

-- Linking is not choosing: a link that fills an account's empty number with one of the question's numbers, and brings
-- no
-- newer status, moves the question to the account and saves no answers or log line. Made-up people.
begin;
select pg_temp.tc('Lux Linkfill', date '1993-03-13') as luxtu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('linkfill.csv', jsonb_build_array(
  pg_temp.xr('Lux', 'Linkfill', '3/13/1993', '874001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Lux', 'Linkfill', '3/14/1993', '874002', '1/1/2027', 'Current'))) as _ \gset
select id as lf1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'lf1') as _ \gset
select 'b0000000-0000-0000-0000-0000000001a2'::uuid as lux \gset
select pg_temp.acct(:'lux', 'Lux', 'Linkfill', date '1993-03-13', null);
-- the account's own status date is later than the record's, so the link brings no newer status
update public.profiles set usaw_status_as_of = date '2099-01-01' where id = :'lux';
select pg_temp.chk('usawp2: (setup) Lux''s TeamUp record holds the question and the newer number; the account has no'
    ' number',
  (select usaw_number = '874002' and jsonb_array_length(usaw_choice) = 2 from teamup.customers where id = :'luxtu')
  and (select usaw_number is null from public.profiles where id = :'lux'));
select teamup.link(:'luxtu', :'lux', :'D') as _ \gset
select pg_temp.chk('usawp2: a link that fills an offered number moves the question and is not taken as the player'
    ' choosing',
  (select usaw_number = '874002' and jsonb_array_length(usaw_choice) = 2 from public.profiles where id = :'lux')
  and (select usaw_choice is null from teamup.customers where id = :'luxtu')
  and not exists (select 1 from usawp.answers where profile_id = :'lux')
  and not exists (select 1 from public.activity_log where action = 'usawp_choice' and subject_user = :'lux'));
rollback;

-- Typing an offered number in the same save as a new expiry or birthday (the profile form saves them together): what
-- the
-- player typed wins over the export's copy. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001a1'::uuid as wyn \gset
select pg_temp.acct(:'wyn', 'Wyn', 'Typeboth', null, '873001');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('type2.csv', jsonb_build_array(
  pg_temp.xr('Wyn', 'Typeboth', '6/6/1991', '873001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Wyn', 'Typeboth', '6/7/1991', '873002', '1/1/2027', 'Current'))) as _ \gset
select id as w1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'w1') as _ \gset
select pg_temp.chk('usawp2: (setup) Wyn is asked, holding the newer number',
  (select usaw_number = '873002' and usaw_choice is not null from public.profiles where id = :'wyn'));
select pg_temp.as_user(:'wyn');
set local role authenticated;
update public.profiles set usaw_number = ' 873001 ', usaw_expires = date '2028-06-30', birthday = date '1991-06-08'
where id = auth.uid();
reset role;
select pg_temp.as_user(null);
select pg_temp.chk('usawp2: typing an offered number with a new expiry and birthday in the same save keeps what was'
    ' typed',
  (select usaw_number = '873001' and usaw_expires = date '2028-06-30' and birthday = date '1991-06-08'
          and usaw_status is null and usaw_status_as_of is null and usaw_choice is null
   from public.profiles where id = :'wyn')
  and (select count(*) = 1 from usawp.answers where profile_id = :'wyn' and member_number = '873001'
    and answer = 'same'));
rollback;

-- Apply compares a membership's birthday as a date, whatever the session's date format. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f6'::uuid as bea \gset
select pg_temp.acct(:'bea', 'Bea', 'Bdaytext', null, '880001');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('bday.csv', jsonb_build_array(
  -- the same birthday under two first names (a nickname): the stage keeps them two people, and they fold
  pg_temp.xr('Beatrice', 'Bdaytext', '2/2/1990', '880001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Bea', 'Bdaytext', '2/2/1990', '880002', '1/1/2027', 'Current'))) as _ \gset
select id as b1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) Bea''s two memberships fold and agree on the birthday',
  (select jsonb_array_length(memberships) = 2 from usawp.run_people where run_id = :'b1' and folded_into is null));
set local datestyle = 'SQL, MDY';
select public.coach_usawp_apply(:'b1') as _ \gset
reset datestyle;
select pg_temp.chk('usawp2: Apply fills the birthday the memberships agree on, whatever the date format',
  (select birthday = date '1990-02-02' and usaw_number = '880002'
    and usaw_choice is not null from public.profiles where id = :'bea'));
rollback;

-- A mixed group (one row a sure match by a remembered answer, the other not) does not fold. Made-up people.
begin;
select pg_temp.tc('Mia Mixed', date '1993-03-03') as mia \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'mia', '890001', 'same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('mixed.csv', jsonb_build_array(
  pg_temp.xr('Mia', 'Mixed', '3/3/1993', '890001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Mia', 'Mixed', '3/4/1993', '890002', '1/1/2027', 'Current'))) as _ \gset
select id as m1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a mixed group (one sure match by a remembered answer, one not) does not fold and stays'
    ' shared-record cards',
  (select count(*) = 2 and bool_and(folded_into is null and memberships is null and cardinality(numbers) = 1
                                    and (candidates -> 0 ->> 'id')::uuid = :'mia')
   from usawp.run_people where run_id = :'m1')
  and (select outcome in ('fill',
    'no_change') and reason = 'remembered' from usawp.run_people where run_id = :'m1' and numbers[1] = '890001')
  and (select outcome = 'review' and reason = 'shared_record' from usawp.run_people where run_id = :'m1'
    and numbers[1] = '890002'));
rollback;

-- The fold is judged over the people who pass the same-person rule together: an unrelated row on the same record with
-- the opposite kind of match (a remembered answer) does not stop a pair folding, and stays its own card. A folded
-- person's card cannot be answered. Made-up people.
begin;
select pg_temp.tc('Hal Hybrid', date '1994-06-06') as hal \gset
insert into usawp.answers (customer_id, member_number, answer, answered_by, answered_at)
values (:'hal', '891003', 'same', :'D', now() - interval '1 day');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('unrelated.csv', jsonb_build_array(
  pg_temp.xr('Hal', 'Hybrid', '6/6/1994', '891001', '1/1/2027', 'Current'),
  pg_temp.xr('Hal', 'Hybrid', '6/7/1994', '891002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Zoe', 'Zzother', '1/1/1980', '891003', '1/1/2021', 'Current'))) as _ \gset
select id as u1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a pair folds even when an unrelated row on the record is matched by a remembered answer',
  (select numbers = '{891001,891002}' and jsonb_array_length(memberships) = 2 and folded_into is null
   from usawp.run_people where run_id = :'u1' and numbers[1] = '891001')
  and (select outcome = 'folded' and folded_into = (select person from usawp.run_people where run_id = :'u1'
    and numbers[1] = '891001')
       from usawp.run_people where run_id = :'u1' and numbers[1] = '891002'));
select pg_temp.chk('usawp2: the unrelated row stays its own card',
  (select folded_into is null and memberships is null and numbers = '{891003}' and outcome in ('fill', 'no_change')
          and reason = 'remembered' and (candidates -> 0 ->> 'id')::uuid = :'hal'
   from usawp.run_people where run_id = :'u1' and numbers[1] = '891003'));
select pg_temp.fails('usawp2: a coach cannot answer a folded person''s card',
  format($q$select public.coach_usawp_answer(%L, %s, 'teamup', %L, 'same')$q$, :'u1',
         (select person from usawp.run_people where run_id = :'u1' and numbers[1] = '891002'), :'hal'),
  'That membership is shown on another card');
select pg_temp.chk('usawp2: the refused answer saves nothing',
  not exists (select 1 from usawp.answers where member_number in ('891001', '891002')));
rollback;

-- Apply clears the question only when USA Water Polo really combined the memberships: not while the other offered
-- number is still in the file, even if the two rows stopped folding. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000f8'::uuid as nan \gset
select pg_temp.acct(:'nan', 'Nan', 'Notyet', null, '864001');
update public.profiles set usaw_expires = null where id = :'nan';
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('still1.csv', jsonb_build_array(
  pg_temp.xr('Nan', 'Notyet', '1/1/1990', '864001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Nan', 'Notyet', '1/2/1990', '864002', '1/1/2027', 'Current'))) as _ \gset
select id as s1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'s1') as _ \gset
select pg_temp.chk('usawp2: (setup) Nan is asked, holding the newer number',
  (select usaw_number = '864002' and usaw_choice is not null from public.profiles where id = :'nan'));
-- the older membership's name changed, so the rows no longer fold, but both numbers are still in the file
select public.coach_usawp_stage('still2.csv', jsonb_build_array(
  pg_temp.xr('Nan', 'Notyet', '1/2/1990', '864002', '1/1/2028', 'Current'),
  pg_temp.xr('Xan', 'Elsewhere', '1/1/1990', '864001', '1/1/2020', 'Lapsed'))) as _ \gset
select id as s2 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) the two rows no longer fold',
  (select count(*) = 0 from usawp.run_people where run_id = :'s2' and (outcome = 'folded' or memberships is not null)));
select public.coach_usawp_apply(:'s2') as aps2 \gset
select pg_temp.chk('usawp2: Apply keeps the question while another offered number is still in the file',
  (select usaw_number = '864002' and usaw_expires = date '2028-01-01'
    and usaw_choice is not null from public.profiles where id = :'nan')
  and (:'aps2'::jsonb ->> 'cleared')::int = 0);
rollback;

-- Choosing the number the record already holds, with the same expiry: the record's expiry and status stay. Made-up
-- people.
begin;
select pg_temp.tc('Eve Equalexp', date '1992-02-02') as evetu \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('equal1.csv', jsonb_build_array(
  pg_temp.xr('Eve', 'Equalexp', '2/2/1992', '865001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Eve', 'Equalexp', '2/3/1992', '865002', '1/1/2027', 'Unpaid'))) as _ \gset
select id as e1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'e1') as _ \gset
select 'b0000000-0000-0000-0000-0000000000f9'::uuid as eve \gset
select pg_temp.acct(:'eve', 'Eve', 'Equalexp', date '1992-02-02', '865002');
update public.profiles set usaw_expires = date '2027-01-01', usaw_status = 'Current',
  usaw_status_as_of = date '2099-01-01' where id = :'eve';
select teamup.link(:'evetu', :'eve', :'D') as _ \gset
select pg_temp.chk('usawp2: (setup) Eve''s question came to the account, whose expiry for the same number is the same',
  (select usaw_number = '865002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is not null
   from public.profiles where id = :'eve'));
select pg_temp.as_user(:'eve');
select public.choose_usawp_membership('865002') as _ \gset
select pg_temp.chk('usawp2: choosing the number the record already holds, with the same expiry, keeps the record''s'
    ' status',
  (select usaw_number = '865002' and usaw_expires = date '2027-01-01' and usaw_status = 'Current'
    and usaw_choice is null
   from public.profiles where id = :'eve'));
rollback;

-- The remembered choice trims the offered numbers and saves each once. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000fa'::uuid as rae \gset
select pg_temp.acct(:'rae', 'Rae', 'Remember', null, '866001');
insert into usawp.answers (profile_id, member_number, answer, answered_by, answered_at)
values (:'rae', '866002', 'same', :'rae', now() - interval '1 day');
select usawp.remember_choice(:'rae', '[{"number":" 866001 "},{"number":"866001"},{"number":"866002 "}]', ' 866001',
  :'rae');
select pg_temp.chk('usawp2: remembering a choice trims the numbers, saves each once and replaces earlier answers',
  (select count(*) = 2
    and bool_and(answer = case member_number when '866001' then 'same' when '866002' then 'not_same' end)
   from usawp.answers where profile_id = :'rae'));
rollback;

-- Combining TeamUp records: a question merged into a record linked to an account goes to the account by the sign-up
-- link's rule, and the kept record's own question wins over the other's. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000000fb'::uuid as lin \gset
select 'b0000000-0000-0000-0000-0000000000fc'::uuid as max \gset
select pg_temp.acct(:'lin', 'Lin', 'Linkedkeep', null, '867001');
select pg_temp.acct(:'max', 'Max', 'Mismatch', null, '555444');
select pg_temp.tc('Lin Linkedkeep', date '1990-01-01', null, null, null, null, '{}', :'lin') as lintu \gset
select pg_temp.tc('Lin Linkedkeep', date '1990-01-01', '867001') as lind \gset
select pg_temp.tc('Max Mismatch', date '1991-01-01', null, null, null, null, '{}', :'max') as maxtu \gset
select pg_temp.tc('Max Mismatch', date '1991-01-01', '868001') as maxd \gset
select pg_temp.tc('Kai Keepsown', date '1992-01-01', '869101') as kai \gset
select pg_temp.tc('Kai Keepsown', date '1992-01-01', '869101') as kai2 \gset
update teamup.customers set usaw_choice =
  '[{"number":"867001","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"867002","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'lind';
update teamup.customers set usaw_choice =
  '[{"number":"868001","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"868002","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'maxd';
update teamup.customers set usaw_choice =
  '[{"number":"869101","birthday":"1992-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"869102","birthday":"1992-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kai';
update teamup.customers set usaw_choice =
  '[{"number":"869101","birthday":"1992-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"869103","birthday":"1992-01-03","expires":"2021-01-01","status":"Lapsed","membership_type":null}]'
where id = :'kai2';
select usaw_choice as lin_q from teamup.customers where id = :'lind' \gset
select usaw_choice as max_q from teamup.customers where id = :'maxd' \gset
select usaw_choice as kai_q from teamup.customers where id = :'kai' \gset
select pg_temp.as_user(:'D');
select teamup.merge(:'lintu', :'lind') as _ \gset
select teamup.merge(:'maxtu', :'maxd') as _ \gset
select teamup.merge(:'kai', :'kai2') as _ \gset
select pg_temp.chk('usawp2: combining into a record linked to an account moves the question to the account and off the'
    ' record',
  (select usaw_choice = :'lin_q'::jsonb and usaw_number = '867001' from public.profiles where id = :'lin')
  and (select usaw_choice is null from teamup.customers where id = :'lintu'));
select pg_temp.chk('usawp2: combining into a record linked to an account with another number drops the question from'
    ' the record',
  (select usaw_choice is null and usaw_number = '555444' from public.profiles where id = :'max')
  and (select usaw_choice is null from teamup.customers where id = :'maxtu'));
select pg_temp.chk('usawp2: combining two records that both hold a question keeps the kept record''s own',
  (select usaw_choice = :'kai_q'::jsonb from teamup.customers where id = :'kai'));
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;

-- More fold shapes: the 7-day boundary, a third row that fails the rule, a group whose best rule is 6, the birthday
-- filled on a TeamUp record when the memberships agree. Made-up people.
begin;
select pg_temp.tc('Sev Seven', date '1990-01-01') as sev \gset
select pg_temp.tc('Ate Eight', date '1990-01-01') as ate \gset
select pg_temp.tc('Thea Thirdrow', date '1993-05-05') as thea \gset
select pg_temp.tc('Sixto Sixrule', date '1980-01-01') as sixto \gset
select pg_temp.tc('Cal Bdayagree', null, '869001') as cal \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('shapes.csv', jsonb_build_array(
  pg_temp.xr('Sev', 'Seven', '1/1/1990', '892001', '1/1/2027', 'Current'),
  pg_temp.xr('Sev', 'Seven', '1/8/1990', '892002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Ate', 'Eight', '1/1/1990', '893001', '1/1/2027', 'Current'),
  pg_temp.xr('Ate', 'Eight', '1/9/1990', '893002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Thea', 'Thirdrow', '5/5/1993', '894001', '1/1/2027', 'Current'),
  pg_temp.xr('Thea', 'Thirdrow', '5/6/1993', '894002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Thea', 'Thirdrow', '6/5/1993', '894003', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Sixto', 'Sixrule', '2/2/1985', '895001', '1/1/2027', 'Current'),
  pg_temp.xr('Sixto', 'Sixrule', '2/3/1985', '895002', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Calvin', 'Bdayagree', '7/7/1990', '869001', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Cal', 'Bdayagree', '7/7/1990', '869002', '1/1/2027', 'Current'))) as _ \gset
select id as h1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: birthdays exactly 7 days apart fold',
  (select numbers = '{892001,892002}' and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'h1' and last_name = 'Seven' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '892002'));
select pg_temp.chk('usawp2: birthdays 8 days apart do not fold',
  (select count(*) = 2 and bool_and(outcome = 'review' and reason = 'shared_record' and folded_into is null
    and memberships is null)
   from usawp.run_people where run_id = :'h1' and last_name = 'Eight'));
select pg_temp.chk('usawp2: in a group of three, two fold and the third, failing the rule, stays its own card',
  (select numbers = '{894001,894002}' and jsonb_array_length(memberships) = 2 and outcome = 'review'
    and reason = 'shared_record'
   from usawp.run_people where run_id = :'h1' and numbers[1] = '894001')
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '894002')
  and (select outcome = 'review' and reason = 'shared_record' and folded_into is null and memberships is null
    and numbers = '{894003}'
       from usawp.run_people where run_id = :'h1' and numbers[1] = '894003'));
select pg_temp.chk('usawp2: a group whose best rule is 6 (name, other birthday) folds into one review card',
  (select outcome = 'review' and reason = 'birthday_differs' and numbers = '{895001,895002}'
    and jsonb_array_length(memberships) = 2
   from usawp.run_people where run_id = :'h1' and last_name = 'Sixrule' and folded_into is null)
  and (select outcome = 'folded' from usawp.run_people where run_id = :'h1' and numbers[1] = '895002'));
select pg_temp.chk('usawp2: (setup) Cal''s memberships fold and the card fills in by the older membership''s number',
  (select outcome = 'fill' and reason = 'number' and numbers = '{869002,869001}'
   from usawp.run_people where run_id = :'h1' and last_name = 'Bdayagree' and folded_into is null));
select public.coach_usawp_apply(:'h1') as _ \gset
select pg_temp.chk('usawp2: Apply fills the birthday on a TeamUp record when the memberships agree on it',
  (select birthday = date '1990-07-07' and usaw_number = '869002' and usaw_expires = date '2027-01-01'
    and usaw_choice is not null
   from teamup.customers where id = :'cal'));
rollback;

-- The kept membership is picked among the people who fold together: an unrelated person on the same record with a later
-- expiry neither becomes the kept one nor stops the pair folding. Made-up people.
begin;
-- the record holds the unrelated person's number, so all three rows land on it
select pg_temp.tc('Gus Groupkeep', date '1990-01-01', '896103') as gus \gset
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('keeper.csv', jsonb_build_array(
  pg_temp.xr('Gus', 'Groupkeep', '1/1/1990', '896101', '1/1/2027', 'Current'),
  pg_temp.xr('Gus', 'Groupkeep', '1/2/1990', '896102', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Opal', 'Otherone', '5/5/1985', '896103', '1/1/2029', 'Current'))) as _ \gset
select id as kp1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: a pair folds, keeping the newer of the two, when an unrelated person on the record has a'
    ' later expiry',
  (select numbers = '{896101,896102}' and jsonb_array_length(memberships) = 2
    and memberships -> 0 ->> 'number' = '896101'
          and folded_into is null and (candidates -> 0 ->> 'id')::uuid = :'gus'
   from usawp.run_people where run_id = :'kp1' and numbers[1] = '896101')
  and (select outcome = 'folded' and folded_into = (select person from usawp.run_people where run_id = :'kp1'
    and numbers[1] = '896101')
       from usawp.run_people where run_id = :'kp1' and numbers[1] = '896102'));
select pg_temp.chk('usawp2: the unrelated person with the later expiry stays its own card',
  (select outcome = 'review' and folded_into is null and memberships is null and numbers = '{896103}'
          and (candidates -> 0 ->> 'id')::uuid = :'gus'
   from usawp.run_people where run_id = :'kp1' and numbers[1] = '896103'));
rollback;

-- Three memberships for one person: Apply asks with all three, and coach_members says how many. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001c1'::uuid as tre \gset
select 'b0000000-0000-0000-0000-0000000001c2'::uuid as duo \gset
select pg_temp.acct(:'tre', 'Tre', 'Threeway', null, '878101');
select pg_temp.acct(:'duo', 'Duo', 'Twoway', null, '879101');
select pg_temp.as_user(:'D');
select public.coach_usawp_stage('three.csv', jsonb_build_array(
  pg_temp.xr('Tre', 'Threeway', '3/3/1993', '878101', '1/1/2019', 'Lapsed'),
  pg_temp.xr('Tre', 'Threeway', '3/4/1993', '878102', '1/1/2027', 'Current'),
  pg_temp.xr('Tre', 'Threeway', '3/5/1993', '878103', '1/1/2023', 'Lapsed'),
  pg_temp.xr('Duo', 'Twoway', '4/4/1994', '879101', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Duo', 'Twoway', '4/5/1994', '879102', '1/1/2027', 'Current'))) as _ \gset
select id as th1 from usawp.runs where status = 'staged' \gset
select public.coach_usawp_apply(:'th1') as apth \gset
select pg_temp.chk('usawp2: a three-membership fold asks with three entries, newest first',
  (select usaw_number = '878102' and jsonb_array_length(usaw_choice) = 3
          and (select array_agg(m ->> 'number' order by o) from jsonb_array_elements(usaw_choice) with ordinality x(m,
            o))
              = array['878102', '878103', '878101']
   from public.profiles where id = :'tre')
  and (:'apth'::jsonb ->> 'asked')::int = 2);
select pg_temp.chk('usawp2: coach_members says how many memberships the question offers: 3, 2, or none without a'
    ' question',
  (select usaw_choice_pending and usaw_choice_count = 3 from public.coach_members() where id = :'tre')
  and (select usaw_choice_pending and usaw_choice_count = 2 from public.coach_members() where id = :'duo')
  and not exists (select 1 from public.coach_members() where usaw_choice_count is not null and id not in (:'tre',
    :'duo'))
  and not exists (select 1 from public.coach_members() where (usaw_choice_count is null) = usaw_choice_pending));
rollback;

-- A linked TeamUp record never keeps a question: the player only sees the account's. Signing up and combining move it
-- to the account (which has none, and holds one of its numbers or none) or drop it; the next import asks on the account
-- if the memberships are still there. Made-up people.
begin;
select 'b0000000-0000-0000-0000-0000000001b1'::uuid as ada \gset
select 'b0000000-0000-0000-0000-0000000001b2'::uuid as cy \gset
select 'b0000000-0000-0000-0000-0000000001b3'::uuid as dee \gset
select pg_temp.acct(:'ada', 'Ada', 'Ownquestion', null, '874101');
select pg_temp.acct(:'cy', 'Cy', 'Mergeasked', null, '876101');
-- another last name on the account, so the export matches only the TeamUp record
select pg_temp.acct(:'dee', 'Dee', 'Joinslater', null);
update public.profiles set usaw_choice =
  '[{"number":"874101","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"874102","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'ada';
update public.profiles set usaw_choice =
  '[{"number":"876101","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"876102","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'cy';
select usaw_choice as ada_q from public.profiles where id = :'ada' \gset
select usaw_choice as cy_q from public.profiles where id = :'cy' \gset
select pg_temp.tc('Ada Ownquestion', date '1990-01-01', '874201') as adatu \gset
select pg_temp.tc('Cy Mergeasked', date '1991-01-01', null, null, null, null, '{}', :'cy') as cytu \gset
select pg_temp.tc('Cy Mergeasked', date '1991-01-01', '876201') as cyd \gset
select pg_temp.tc('Dee Linklater', date '1992-02-02') as deetu \gset
update teamup.customers set usaw_choice =
  '[{"number":"874201","birthday":"1990-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"874202","birthday":"1990-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'adatu';
update teamup.customers set usaw_choice =
  '[{"number":"876201","birthday":"1991-01-01","expires":"2027-01-01","status":"Current","membership_type":null},'
  '{"number":"876202","birthday":"1991-01-02","expires":"2020-01-01","status":"Lapsed","membership_type":null}]'
where id = :'cyd';
select pg_temp.as_user(:'D');
select teamup.link(:'adatu', :'ada', :'D') as _ \gset
select pg_temp.chk('usawp2: linking to an account with its own question drops the TeamUp record''s, and the account'
    ' keeps its own',
  (select usaw_choice is null and linked_user = :'ada' from teamup.customers where id = :'adatu')
  and (select usaw_choice = :'ada_q'::jsonb and usaw_number = '874101' from public.profiles where id = :'ada'));
select teamup.merge(:'cytu', :'cyd') as _ \gset
select pg_temp.chk('usawp2: combining into a linked record whose account has a question drops the other''s, and the'
    ' account keeps its own',
  (select usaw_choice is null and linked_user = :'cy' from teamup.customers where id = :'cytu')
  and (select usaw_choice = :'cy_q'::jsonb from public.profiles where id = :'cy')
  and not exists (select 1 from teamup.customers where id = :'cyd'));
-- Dee signs up between the upload and Apply: Apply puts no question on the record that is now linked
select public.coach_usawp_stage('linklater.csv', jsonb_build_array(
  pg_temp.xr('Dee', 'Linklater', '2/2/1992', '877101', '1/1/2020', 'Lapsed'),
  pg_temp.xr('Dee', 'Linklater', '2/3/1992', '877102', '1/1/2027', 'Current'))) as _ \gset
select id as ll1 from usawp.runs where status = 'staged' \gset
select pg_temp.chk('usawp2: (setup) Dee''s two memberships fold onto the unlinked TeamUp record',
  (select jsonb_array_length(memberships) = 2 and (candidates -> 0 ->> 'id')::uuid = :'deetu'
   from usawp.run_people where run_id = :'ll1' and folded_into is null));
select teamup.link(:'deetu', :'dee', :'D') as _ \gset
select public.coach_usawp_apply(:'ll1') as apll \gset
select pg_temp.chk('usawp2: Apply puts no question on a TeamUp record linked since the upload, and does not count it'
    ' as asked',
  (select usaw_choice is null from teamup.customers where id = :'deetu')
  and (:'apll'::jsonb ->> 'asked')::int = 0);
select pg_temp.chk('usawp2: no linked TeamUp record holds a question',
  not exists (select 1 from teamup.customers where linked_user is not null and usaw_choice is not null));
rollback;
