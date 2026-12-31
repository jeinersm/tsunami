-- USA Water Polo agreement, membership or trial (20261222080000): players say which applies and tick only that choice's
-- statements. The migration's version 2 keeps earlier agreements counting, so nobody who agreed already is asked again.
begin;
\set TA 7a000000-0000-0000-0000-0000000000a1
\set TB 7a000000-0000-0000-0000-0000000000b2
\set TC 7a000000-0000-0000-0000-0000000000c3
-- Back to the version the migration published: admin_settings_and_tiers.sql published a later one.
delete from public.agreements where kind = 'usa_water_polo' and version > 2;
select pg_temp.acct(:'TA', 'Tess', 'Member', null);
select pg_temp.acct(:'TB', 'Tim', 'Trial', null);
select pg_temp.acct(:'TC', 'Theo', 'Earlier', null);
-- the test kit agrees for every new player
delete from public.agreement_acceptances where user_id in (:'TA', :'TB', :'TC');
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'TA', :'TB',
    :'TC']::uuid[]) u where a.kind in ('code_of_conduct', 'payment');
select id as uwn from public.current_agreements where kind = 'usa_water_polo' \gset
select id as uwp from public.agreements where kind = 'usa_water_polo'
  and version = (select version - 1 from public.agreements where id = :'uwn') \gset
select pg_temp.chk('usawtrial: the migration publishes James''s wording word for word, keeping the earlier version''s'
    ' agreements',
  (select statements = array['I have an active USA Water Polo membership.']
          and trial_statements = array['I have registered, or will register, for a USA Water Polo trial membership.',
                                       'I acknowledge that USA Water Polo''s trial membership does not go into effect'
                                           ' immediately and that I must register for the trial at least two days'
                                           ' before attending practice.']
          and counts_from = (select counts_from from public.agreements where id = :'uwp')
            and title = 'USA Water Polo membership'
   from public.agreements where id = :'uwn')
  and (select trial_statements = '{}' and counts_from <= version from public.agreements where id = :'uwp'));
insert into public.agreement_acceptances (user_id, agreement_id) values (:'TC', :'uwp');
select pg_temp.chk('usawtrial: a player who agreed to the earlier version still counts as agreed',
  public.missing_agreement(:'TC') is null
  and (select accepted_version < (select version from public.agreements where id = :'uwn') and on_trial is null
       from public.agreement_status where user_id = :'TC' and agreement_id = :'uwn'));
select pg_temp.chk('usawtrial: a player who has not agreed is asked',
  public.missing_agreement(:'TA') = 'usa_water_polo'
    and not exists (select 1 from public.agreement_status where user_id = :'TA' and agreement_id = :'uwn'));
select pg_temp.as_user(:'TA');
select pg_temp.fails('usawtrial: agreeing needs the choice',
  'select public.accept_agreement(' || quote_literal(:'uwn') || ', array[1])', 'membership or a trial');
select pg_temp.fails('usawtrial: a trial needs both trial statements ticked',
  'select public.accept_agreement(' || quote_literal(:'uwn') || ', array[1], true)', 'Tick each statement');
select public.accept_agreement(:'uwn', array[1], false);
select pg_temp.chk('usawtrial: a member ticks their one statement, and the choice is saved and in their data download',
  (select on_trial = false from public.agreement_acceptances where user_id = :'TA' and agreement_id = :'uwn')
  and (select on_trial = false from public.agreement_status where agreement_id = :'uwn' and user_id = :'TA')
  and (public.my_data() -> 'usa_water_polo' ->> 'agreed_as') = 'member');
set role authenticated;
select (select count(*) from public.agreement_status where user_id <> :'TA') as others_seen,
       (select count(*) from public.agreement_status where user_id = :'TA'
         and kind = 'usa_water_polo') as own_seen \gset
reset role;
select pg_temp.chk('usawtrial: a player reads only their own agreement status',
  :'others_seen'::int = 0 and :'own_seen'::int = 1);
select pg_temp.as_user(:'TB');
select public.accept_agreement(:'uwn', array[1, 2], true);
select pg_temp.chk('usawtrial: a trial player ticks both trial statements, and the choice is saved',
  (select on_trial from public.agreement_status where agreement_id = :'uwn' and user_id = :'TB')
    and (public.my_data() -> 'usa_water_polo' ->> 'agreed_as') = 'trial'
  and public.missing_agreement(:'TB') is null);
select pg_temp.as_user(null);
select pg_temp.fails('usawtrial: signed out, agreement status is not readable',
  'select count(*) from public.agreement_status', 'permission denied', 'anon');
select pg_temp.as_user(:'D');
set role authenticated;
select count(*) as coach_seen from public.agreement_status where agreement_id = :'uwn' and user_id in (:'TA', :'TB',
  :'TC') \gset
reset role;
select pg_temp.chk('usawtrial: coaches see every player''s agreement status', :'coach_seen'::int = 3);
select pg_temp.fails('usawtrial: only the USA Water Polo agreement has trial statements',
  'select public.coach_publish_agreement(''privacy'', '''', '''', null, array[''A''], array[''B''])',
    'Only the USA Water Polo agreement');
select pg_temp.fails('usawtrial: trial statements need statements for members too',
  'select public.coach_publish_agreement(''usa_water_polo'', '''', '''', null, null, array[''B''])',
    'statements for members');
select id as uwk from public.coach_publish_agreement('usa_water_polo', '', '', null, array[' Member line. ', ''],
  array['Trial line.', '  '], false) \gset
select pg_temp.chk('usawtrial: a new version that does not ask again keeps earlier agreements counting, with its lists'
    ' tidied',
  (select counts_from = (select counts_from from public.agreements where id = :'uwn')
    and statements = array['Member line.']
          and trial_statements = array['Trial line.'] from public.agreements where id = :'uwk')
  and (select count(*) = 3 from public.agreement_status where agreement_id = :'uwk' and user_id in (:'TA', :'TB',
    :'TC'))
  and (select on_trial = false from public.agreement_status where agreement_id = :'uwk' and user_id = :'TA'));
select id as uwa from public.coach_publish_agreement('usa_water_polo', '', '', null, array['Only line.']) \gset
select pg_temp.chk('usawtrial: by default a new version asks everyone again, and without trial statements there is no'
    ' choice',
  (select counts_from = version and trial_statements = '{}' from public.agreements where id = :'uwa')
  and not exists (select 1 from public.agreement_status where agreement_id = :'uwa')
  and public.missing_agreement(:'TC') = 'usa_water_polo');
select pg_temp.as_user(:'TC');
select public.accept_agreement(:'uwa', array[1], true);
select pg_temp.chk('usawtrial: an agreement without a choice ignores it',
  (select on_trial is null from public.agreement_status where agreement_id = :'uwa' and user_id = :'TC'));
select pg_temp.as_user(null);
rollback;


-- Foreign-key indexes and one read policy for account credit (20261222090000): every foreign key has
-- an
-- index starting with its columns, and account_credit's two read policies are one, with the same reach.
begin;
select pg_temp.chk('fkidx: every foreign key in the app''s schemas has an index that starts with its columns',
  not exists (
  select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
  where c.contype = 'f' and n.nspname in ('public', 'teamup', 'usawp')
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey
      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] <@ c.conkey)));
select pg_temp.chk('fkidx: account_credit has a single read policy', (select count(*) = 1 from pg_policy
  where polrelid = 'public.account_credit'::regclass and polcmd = 'r'));
\set FK_P 7b000000-0000-0000-0000-0000000000a1
\set FK_O 7b000000-0000-0000-0000-0000000000a2
\set FK_A 7b000000-0000-0000-0000-0000000000a3
reset role;
select pg_temp.acct(:'FK_P', 'Fay', 'Ledger', null);
select pg_temp.acct(:'FK_O', 'Finn', 'Other', null);
select pg_temp.acct(:'FK_A', 'Faye', 'Admin', null);
update public.profiles set role = 'admin' where id = :'FK_A';
insert into public.account_credit (user_id, cents, reason) values (:'FK_P', 500, 'added'), (:'FK_O', 700, 'added');
set role authenticated;
select pg_temp.as_user(:'FK_P');
select pg_temp.chk('fkidx: a player still reads only their own credit',
  (select count(*) = 1 and bool_and(user_id = :'FK_P') from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(:'FK_A');
select pg_temp.chk('fkidx: an admin signed in with two-step still reads everyone''s credit',
  (select count(*) = 2 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(:'FK_A', 'aal1');
select pg_temp.chk('fkidx: an admin without two-step reads no one else''s credit',
  (select count(*) = 0 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
select pg_temp.as_user(null);
select pg_temp.chk('fkidx: signed out, a signed-in-role request with no user reads nothing',
  (select count(*) = 0 from public.account_credit where user_id in (:'FK_P', :'FK_O')));
reset role;
rollback;
