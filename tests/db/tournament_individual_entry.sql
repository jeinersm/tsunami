\i supabase/migrations/20261230005442_tournament_individual_entry.sql

begin;
select gen_random_uuid() as entry_coach, gen_random_uuid() as entry_player, gen_random_uuid() as entry_later,
  public.pacific_today() as entry_today \gset
select pg_temp.acct(:'entry_coach', 'Entry', 'Coach', date '1990-01-01');
select pg_temp.acct(:'entry_player', 'Entry', 'Player', date '1990-01-01');
select pg_temp.acct(:'entry_later', 'Entry', 'Later', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'entry_coach';
update public.settings set roster_names = 'numbers';

set local role authenticated;
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Club entry', :'entry_today'::date + 30, :'entry_today'::date + 31)
  as entry_club \gset
select pg_temp.chk('individual entry: existing save callers default to club entry',
  (select not individual_entry from public.tournament_calendar() where id = :'entry_club'));
select public.coach_save_tournament('Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31,
  p_field_cap => 2, p_goalie_cap => 0, p_individual_entry => true) as entry_event \gset
select pg_temp.fails('individual entry: an empty roster cannot be published',
  format('select public.coach_publish_tournament_teams(%L, true)', :'entry_event'), 'Add a player');
select public.coach_give_tournament_spot(:'entry_event', :'entry_player', 'field');
select public.coach_save_tournament_caps(:'entry_event', jsonb_build_object(:'entry_player', '7'));
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: a capacity spot is unpublished and has no visible team',
  (select individual_entry and my_status = 'spot' and not teams_published and my_team is null
   from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.fails('individual entry: players cannot publish a roster',
  format('select public.coach_publish_tournament_teams(%L, true)', :'entry_event'), 'Coaches only');
select pg_temp.fails('individual entry: players cannot change the entry method',
  format('select public.coach_save_tournament(%L, %L, %L, %L, p_individual_entry => false)',
    'Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31, :'entry_event'), 'Coaches only');
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: publishing a one-team roster confirms Team A and keeps the saved cap',
  (select teams_published and my_team = 1 and my_cap = '7' from public.tournament_calendar() where id = :'entry_event')
  and (public.tournament_rosters() -> :'entry_event') @> '[{"team":1}]'::jsonb);

select pg_temp.as_user(:'entry_coach');
select public.coach_give_tournament_spot(:'entry_event', :'entry_later', 'field');
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: a later spot waits for the updated roster and other names stay private',
  (select teams_published and my_status = 'spot' and my_team is null
   from public.tournament_calendar() where id = :'entry_event')
  and jsonb_array_length(public.tournament_rosters() -> :'entry_event') = 1);
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: republishing confirms the new team member',
  (select teams_published and my_team = 1 from public.tournament_calendar() where id = :'entry_event'));
reset role;
select pg_temp.chk('individual entry: the spot email says to wait for assignment',
  exists (select 1 from public.email_outbox where user_id = :'entry_later'
    and subject = 'Waiting for team assignment: Individual entry'
    and body like 'You''re waiting for a Tsunami team assignment%'));

set local role authenticated;
select pg_temp.as_user(:'entry_coach');
select public.coach_save_tournament('Individual entry', :'entry_today'::date + 30, :'entry_today'::date + 31,
  :'entry_event', p_field_cap => 2, p_goalie_cap => 0, p_team_count => 2);
select pg_temp.chk('individual entry: changing team count hides the roster and keeps the entry method',
  (select team_count = 2 and not teams_published and individual_entry
   from public.tournament_calendar() where id = :'entry_event'));
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_player', 1, :'entry_later', 2));
select public.coach_publish_tournament_teams(:'entry_event', true);
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_later', 2));
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: a published multi-team roster confirms Team B and a no-op save keeps it visible',
  (select teams_published and my_team = 2 from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.as_user(:'entry_coach');
select public.coach_set_tournament_teams(:'entry_event', jsonb_build_object(:'entry_later', 1));
select pg_temp.as_user(:'entry_later');
select pg_temp.chk('individual entry: changing an assignment requires republishing',
  (select not teams_published and my_team is null from public.tournament_calendar() where id = :'entry_event'));
select pg_temp.as_user(:'entry_coach');
select public.coach_publish_tournament_teams(:'entry_event', true);
select public.coach_publish_tournament_teams(:'entry_event', false);
select pg_temp.as_user(:'entry_player');
select pg_temp.chk('individual entry: hiding the roster hides the confirmation again',
  (select not teams_published and my_team is null from public.tournament_calendar() where id = :'entry_event'));
reset role;
select pg_temp.as_user(null);
rollback;
