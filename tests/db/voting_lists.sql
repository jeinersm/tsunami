-- Who can vote: the board's choices as settings, and lists saved for a meeting (20270104030000).
begin;
select gen_random_uuid() as vl_export_user \gset
select pg_temp.acct(:'vl_export_user', 'Voting', 'Export', date '1990-01-01');
insert into public.player_intros (user_id, experience, about)
  values (:'vl_export_user', 'new', 'Existing club record');
select pg_temp.as_user(:'vl_export_user');
select public.my_data() -> 'club_records' as vl_previous_records \gset
\i supabase/migrations/20270104030000_voting_lists.sql
select pg_temp.chk('voting lists: the migration preserves all existing personal club records',
  jsonb_array_length(:'vl_previous_records'::jsonb) > 0
  and (public.my_data() -> 'club_records') = :'vl_previous_records'::jsonb);
select pg_temp.as_user(null);
delete from public.player_intros where user_id = :'vl_export_user';
commit;

begin;
\set VL_ADMIN c1c00000-0000-0000-0000-000000000001
\set VL_COACH c1c00000-0000-0000-0000-000000000002
\set VL_PAID c1c00000-0000-0000-0000-000000000003
\set VL_COMP c1c00000-0000-0000-0000-000000000004
\set VL_BARE c1c00000-0000-0000-0000-000000000005
select pg_temp.acct(:'VL_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'VL_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'VL_PAID', 'Pat', 'Paid', date '1990-01-01');
select pg_temp.acct(:'VL_COMP', 'Cam', 'Comp', date '1990-01-01');
select pg_temp.acct(:'VL_BARE', 'Bea', 'Bare', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'VL_ADMIN';
update public.profiles set role = 'coach' where id = :'VL_COACH';
select (now() at time zone 'America/Los_Angeles')::date as vl_today \gset
delete from public.memberships;
insert into public.memberships (user_id, plan_id, status, source)
  select u, (select id from public.plans where billing <> 'coach' order by id limit 1), 'active', 'stripe'
  from unnest(array[:'VL_PAID', :'VL_BARE']::uuid[]) u;
insert into public.memberships (user_id, plan_id, status, source)
  values (:'VL_COMP', (select id from public.plans where billing = 'coach' limit 1), 'active', 'coach');
update public.profiles set usaw_expires = :'vl_today'::date + 90, usaw_status = null
  where id in (:'VL_PAID', :'VL_COMP');
update public.profiles set usaw_expires = null where id = :'VL_BARE';
insert into public.agreements (kind, version, title, counts_from)
  select 'code_of_conduct', coalesce(max(version), 0) + 1, 'Club code', coalesce(max(version), 0) + 1
  from public.agreements where kind = 'code_of_conduct' returning id as vl_code \gset
insert into public.agreement_acceptances (user_id, agreement_id)
  values (:'VL_PAID', :'vl_code'), (:'VL_COMP', :'vl_code');

select pg_temp.as_user(:'VL_COACH');
select pg_temp.fails('voting lists: coaches who are not admins cannot read them', 'select public.coach_voting_lists()',
  'Admins only');
select pg_temp.fails('voting lists: ...save one',
  format('select public.coach_save_voting_list(%L, %L)', 'AGM', :'vl_today'), 'Admins only');
select pg_temp.fails('voting lists: ...or remove one',
  format('select public.coach_remove_voting_list(%L)', gen_random_uuid()), 'Admins only');
select pg_temp.as_user(:'VL_ADMIN');
select pg_temp.chk('voting rules: they start as before: USA Water Polo and the code needed, Complimentary counts, 40%',
  public.coach_voting_members() @> '{"voters": 2, "quorum": 1, "quorum_pct": 40, "rules": {"needs_usawp": true,
    "needs_code": true, "paused_counts": true, "comp_counts": true, "notice_days": 20}}');
select public.coach_save_voting_list('  Annual meeting ', :'vl_today'::date + 30, 'Two proxies') as vl_first \gset
select pg_temp.chk('voting lists: a saved list has the names, counts, rules and the day notice is due',
  public.coach_voting_lists() -> 0 @> jsonb_build_object('meeting', 'Annual meeting', 'note', 'Two proxies',
    'voters', 2, 'quorum', 1, 'notice_by', :'vl_today'::date + 10, 'saved_by', 'Ada Admin')
  and public.coach_voting_lists() -> 0 -> 'members' @> '[{"name": "Pat Paid", "can_vote": true},
    {"name": "Bea Bare", "can_vote": false, "missing": ["usa_water_polo", "code_of_conduct"]}]'
  and not public.coach_voting_lists()::text like '%address%');

update public.settings set voting_comp_counts = false where id = 1;
select pg_temp.chk('voting rules: Complimentary members can be left out, and the list says why',
  public.coach_voting_members() @> '{"voters": 1, "members": [{"name": "Cam Comp", "can_vote": false,
    "missing": ["complimentary"]}]}');
update public.settings set voting_comp_counts = true, voting_needs_usawp = false where id = 1;
select pg_temp.chk('voting rules: without USA Water Polo, only the code is missing',
  public.coach_voting_members() @> '{"voters": 2, "members": [{"name": "Bea Bare", "missing": ["code_of_conduct"]}]}');
update public.settings set voting_needs_code = false, voting_quorum_pct = 50 where id = 1;
select pg_temp.chk('voting rules: with neither, everyone with dues votes, and the quorum follows its setting',
  public.coach_voting_members() @> '{"voters": 3, "quorum": 2, "quorum_pct": 50}');
select pg_temp.chk('voting rules: changes are logged', exists (select 1 from public.activity_log
  where action = 'settings' and summary like '%voters need the code of conduct yes → no%quorum 40\% → 50\%%'));
select pg_temp.fails('voting rules: the quorum is a percentage',
  'update public.settings set voting_quorum_pct = 101 where id = 1', 'settings_voting_quorum_pct_check');
select pg_temp.chk('voting lists: a saved one keeps the rules it was saved with',
  public.coach_voting_lists() -> 0 @> '{"voters": 2, "quorum_pct": 40, "rules": {"needs_code": true}}');

select pg_temp.fails('voting lists: a meeting needs a name',
  format('select public.coach_save_voting_list(%L, %L)', ' ', :'vl_today'), 'Enter the name');
select pg_temp.fails('voting lists: ...and a day', 'select public.coach_save_voting_list(''AGM'', null)',
  'Choose the day');
select pg_temp.fails('voting lists: ...that is not over',
  format('select public.coach_save_voting_list(%L, %L)', 'AGM', :'vl_today'::date - 1), 'in the past');
select pg_temp.fails('voting lists: the tables are closed to browsers', 'select 1 from public.voting_list_members',
  'permission denied');

select pg_temp.as_user(:'VL_PAID');
select pg_temp.chk('voting lists: a person''s download of their data has the lists they are on',
  public.my_data() -> 'club_records' @> '[{"record": "Voting list", "meeting": "Annual meeting", "can_vote": true}]');
update public.memberships set status = 'canceled' where user_id = :'VL_PAID';
select public.close_account(:'VL_PAID');
select pg_temp.as_user(:'VL_ADMIN');
select pg_temp.chk('voting lists: a closed account loses its name, and the counts stay',
  public.coach_voting_lists() -> 0 @> '{"voters": 2, "members": [{"name": "Closed account", "can_vote": true}]}'
  and not public.coach_voting_lists()::text like '%Pat Paid%');
select public.coach_set_features('{"voting_standing": false}');
select pg_temp.fails('voting off: saved lists are hidden', 'select public.coach_voting_lists()', 'Voting members');
select public.coach_set_features('{"voting_standing": true}');
select public.coach_remove_voting_list(:'vl_first');
select pg_temp.chk('voting lists: a removed one is gone, and logged',
  public.coach_voting_lists() = '[]' and not exists (select 1 from public.voting_list_members)
  and exists (select 1 from public.activity_log where summary = 'Removed the voting list for Annual meeting'));
rollback;
