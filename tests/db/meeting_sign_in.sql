-- The sign-in sheet for a meeting, made from its saved voting list (20270106170000).
\i supabase/migrations/20270106170000_meeting_sign_in.sql
begin;
\set MS_ADMIN c2c00000-0000-0000-0000-000000000001
\set MS_COACH c2c00000-0000-0000-0000-000000000002
\set MS_ANA c2c00000-0000-0000-0000-000000000003
\set MS_BEN c2c00000-0000-0000-0000-000000000004
\set MS_CAL c2c00000-0000-0000-0000-000000000005
\set MS_DEE c2c00000-0000-0000-0000-000000000006
select pg_temp.acct(:'MS_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'MS_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'MS_ANA', 'Ana', 'Alpha', date '1990-01-01');
select pg_temp.acct(:'MS_BEN', 'Ben', 'Bravo', date '1990-01-01');
select pg_temp.acct(:'MS_CAL', 'Cal', 'Charlie', date '1990-01-01');
select pg_temp.acct(:'MS_DEE', 'Dee', 'Delta', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'MS_ADMIN';
update public.profiles set role = 'coach' where id = :'MS_COACH';
select (now() at time zone 'America/Los_Angeles')::date as ms_today \gset
delete from public.memberships;
insert into public.memberships (user_id, plan_id, status, source)
  select u, (select id from public.plans where billing <> 'coach' order by id limit 1), 'active', 'stripe'
  from unnest(array[:'MS_ANA', :'MS_BEN', :'MS_CAL', :'MS_DEE']::uuid[]) u;
update public.settings set voting_needs_code = false, voting_needs_usawp = true, voting_quorum_pct = 60 where id = 1;
update public.profiles set usaw_expires = :'ms_today'::date + 90, usaw_status = null
  where id in (:'MS_ANA', :'MS_BEN', :'MS_CAL');
update public.profiles set usaw_expires = null where id = :'MS_DEE';

select pg_temp.as_user(:'MS_ADMIN');
select public.coach_save_voting_list('Annual meeting', :'ms_today'::date) as ms_list \gset
select public.coach_save_voting_list('Later meeting', :'ms_today'::date + 10) as ms_later \gset
select pg_temp.as_user(null);
select id as ms_ana from public.voting_list_members where list_id = :'ms_list' and user_id = :'MS_ANA' \gset
select id as ms_ben from public.voting_list_members where list_id = :'ms_list' and user_id = :'MS_BEN' \gset
select id as ms_dee from public.voting_list_members where list_id = :'ms_list' and user_id = :'MS_DEE' \gset
select id as ms_cal_first from public.voting_list_members where list_id = :'ms_list' and user_id = :'MS_CAL' \gset
select id as ms_ana_later from public.voting_list_members where list_id = :'ms_later' and user_id = :'MS_ANA' \gset
select pg_temp.as_user(:'MS_COACH');
select pg_temp.fails('meeting sign-in: coaches who are not admins cannot sign people in',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_ana', 'in_person'), 'Admins only');

select pg_temp.as_user(:'MS_ADMIN');
select pg_temp.chk('meeting sign-in: nobody is there to begin with, and the list says if it was saved before the day',
  (select jsonb_agg(l -> 'here' order by l ->> 'held_on') = '[0, 0]'
      and jsonb_agg(l -> 'saved_early' order by l ->> 'held_on') = '[false, true]'
    from jsonb_array_elements(public.coach_voting_lists()) l));
select pg_temp.chk('meeting sign-in: a voter in the room counts toward the quorum',
  public.coach_sign_in_voter(:'ms_ana', 'in_person') = '{"here": 1, "voted": 0, "quorum": 2}');
select pg_temp.chk('meeting sign-in: ...once, however often they are signed in',
  public.coach_sign_in_voter(:'ms_ana', 'in_person') = '{"here": 1, "voted": 0, "quorum": 2}');
select pg_temp.chk('meeting sign-in: someone who cannot vote signs in and does not count',
  public.coach_sign_in_voter(:'ms_dee', 'in_person') = '{"here": 1, "voted": 0, "quorum": 2}');
select pg_temp.chk('meeting sign-in: a proxy counts',
  public.coach_sign_in_voter(:'ms_ben', 'proxy') = '{"here": 2, "voted": 0, "quorum": 2}');
select pg_temp.chk('meeting sign-in: ...and still counts once when that voter comes in person',
  public.coach_sign_in_voter(:'ms_ben', 'in_person') = '{"here": 2, "voted": 0, "quorum": 2}');
select pg_temp.fails('meeting sign-in: someone in the room has no proxy',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_ben', 'proxy'), 'Ben Bravo already signed in');
select pg_temp.fails('meeting sign-in: someone who cannot vote has no proxy',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_dee', 'proxy'), 'can''t vote at this meeting');
select pg_temp.fails('meeting sign-in: only in person or by proxy',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_ana', 'video'), 'in person or by proxy');
select pg_temp.fails('meeting sign-in: a list that is gone says so',
  format('select public.coach_sign_in_voter(%L, %L)', gen_random_uuid(), 'proxy'), 'was removed');
select pg_temp.chk('meeting votes: a vote from someone who was not there counts apart from the meeting',
  public.coach_mark_voted(:'ms_cal_first', true) = '{"here": 2, "voted": 1, "quorum": 2}');
select pg_temp.chk('meeting votes: ...and so does one from someone who was',
  public.coach_mark_voted(:'ms_ana', true) = '{"here": 2, "voted": 2, "quorum": 2}');
select pg_temp.chk('meeting votes: ...once, however often it is marked',
  public.coach_mark_voted(:'ms_ana', true) = '{"here": 2, "voted": 2, "quorum": 2}');
select pg_temp.chk('meeting votes: a mark can be taken back',
  public.coach_mark_voted(:'ms_cal_first', false) = '{"here": 2, "voted": 1, "quorum": 2}');
select pg_temp.fails('meeting votes: someone who cannot vote is not marked',
  format('select public.coach_mark_voted(%L, true)', :'ms_dee'), 'can''t vote at this meeting');
select pg_temp.fails('meeting votes: a list that is gone says so',
  format('select public.coach_mark_voted(%L, true)', gen_random_uuid()), 'was removed');
select pg_temp.as_user(:'MS_COACH');
select pg_temp.fails('meeting votes: coaches who are not admins cannot mark them',
  format('select public.coach_mark_voted(%L, true)', :'ms_ana'), 'Admins only');
select pg_temp.as_user(:'MS_ADMIN');
select pg_temp.fails('meeting sign-in: nobody signs in before the day',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_ana_later', 'in_person'), 'on the day of the meeting');
select pg_temp.chk('meeting sign-in: ...but a proxy can come in early, on that list alone',
  public.coach_sign_in_voter(:'ms_ana_later', 'proxy') = '{"here": 1, "voted": 0, "quorum": 2}');

-- Dee settles their USA Water Polo membership at the door, and Ben's lapses, so the list is saved again.
select pg_temp.as_user(null);
update public.profiles set usaw_expires = :'ms_today'::date + 90 where id = :'MS_DEE';
select pg_temp.as_user(:'MS_ADMIN');
select public.coach_save_voting_list('annual MEETING', :'ms_today'::date) as ms_again \gset
select pg_temp.chk('meeting sign-in: a list saved again for that meeting keeps who is there, and counts new voters',
  (select l @> '{"voters": 4, "quorum": 3, "here": 3, "voted": 1}'
    from jsonb_array_elements(public.coach_voting_lists()) l where l ->> 'id' = :'ms_again'));
select pg_temp.as_user(null);
select id as ms_cal from public.voting_list_members where list_id = :'ms_again' and user_id = :'MS_CAL' \gset
select pg_temp.as_user(:'MS_ADMIN');
select public.coach_sign_in_voter(:'ms_cal', 'proxy');
select public.coach_mark_voted(:'ms_cal', true);
select pg_temp.as_user(null);
update public.profiles set usaw_expires = null where id = :'MS_CAL';
select pg_temp.as_user(:'MS_ADMIN');
select public.coach_save_voting_list('Annual meeting', :'ms_today'::date) as ms_third \gset
select pg_temp.chk('meeting sign-in: ...and drops a proxy and a vote from someone who can no longer vote',
  (select l @> '{"voters": 3, "here": 3, "voted": 1}'
    from jsonb_array_elements(public.coach_voting_lists()) l where l ->> 'id' = :'ms_third'));
select pg_temp.chk('meeting sign-in: a sign-in can be taken back',
  public.coach_sign_in_voter(:'ms_ana', null) = '{"here": 1, "voted": 1, "quorum": 2}');

select pg_temp.as_user(:'MS_BEN');
select pg_temp.chk('meeting sign-in: a person''s download of their data says they were there',
  public.my_data() -> 'club_records' @> '[{"record": "Voting list", "attendance": "in_person"}]');
select pg_temp.as_user(:'MS_ADMIN');
select public.coach_set_features('{"voting_standing": false}');
select pg_temp.fails('voting off: nobody can be signed in',
  format('select public.coach_sign_in_voter(%L, %L)', :'ms_ana', 'in_person'), 'Voting members');
rollback;
