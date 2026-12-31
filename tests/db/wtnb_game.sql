-- ---- Early interest, Intermediate, a WTNB game and team housing (20270106235000) ----
\i supabase/migrations/20270106235000_wtnb_game.sql
begin;
\set WG_COACH 'd3500000-0000-0000-0000-000000000001'
\set WG_IN 'd3500000-0000-0000-0000-000000000002'
\set WG_OUT 'd3500000-0000-0000-0000-000000000003'
\set WG_T 'd3500000-0000-0000-0000-000000000011'
\set WG_SOON 'd3500000-0000-0000-0000-000000000012'
select pg_temp.acct(:'WG_COACH', 'Wren', 'Coach', date '1990-01-01');
select pg_temp.acct(:'WG_IN', 'Win', 'Player', date '1990-01-01');
select pg_temp.acct(:'WG_OUT', 'Wes', 'Away', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'WG_COACH';
insert into public.tournaments (id, name, starts_on, ends_on, field_cap, goalie_cap, announced_at)
  values (:'WG_T', 'Game Cup', current_date + 30, current_date + 31, 10, 3, now());
insert into public.tournaments (id, name, starts_on, ends_on)
  values (:'WG_SOON', 'Someday Cup', current_date + 200, current_date + 201);
insert into public.tournament_players (tournament_id, user_id, answer, role, status, said_in_at) values
  (:'WG_T', :'WG_IN', 'in', 'field', 'spot', now()), (:'WG_T', :'WG_OUT', 'out', null, null, null);
set role authenticated;
select pg_temp.as_user(:'WG_COACH');
select public.coach_set_features('{"tournaments_igla": true}');
-- A page opened before this change saves without the new question.
select public.coach_save_tournament_extras(p_tournament => :'WG_T', p_divisions => '{competitive,intermediate,rec}',
  p_silver => false, p_shifts => 0, p_travel => true, p_note => '');
select pg_temp.chk('WTNB game: nobody is asked until a coach turns it on',
  public.tournament_extras_feed() -> :'WG_T' @> '{"wtnb_game": false}');
select pg_temp.as_user(:'WG_IN');
select public.save_my_tournament_extras(:'WG_T', 'intermediate', null, null, true);
select pg_temp.chk('tournament extras: a player picks Intermediate, and an answer nobody asked for is not kept',
  public.tournament_extras_feed() -> :'WG_T' -> 'mine' @> '{"division": "intermediate", "wtnb_game": false}');
select pg_temp.as_user(:'WG_COACH');
select public.coach_save_tournament_extras(:'WG_T', '{competitive,intermediate,rec}', false, 0, true, '', true);
select pg_temp.as_user(:'WG_IN');
select public.save_my_tournament_extras(:'WG_T', 'intermediate', null, null, true);
select pg_temp.chk('WTNB game: saying yes leaves the division as it was, and other players are not shown',
  public.tournament_extras_feed() -> :'WG_T' @>
    '{"wtnb_game": true, "players": null, "mine": {"division": "intermediate", "wtnb_game": true}}');
select pg_temp.chk('WTNB game: saying yes leaves the roster spot as it was',
  (select my_status from public.tournament_calendar() where id = :'WG_T') = 'spot');
select public.save_my_tournament_extras(p_tournament => :'WG_T', p_division => 'rec', p_ride => 'need',
  p_housing => null);
select pg_temp.chk('WTNB game: a page opened before this change keeps the answer',
  public.tournament_extras_feed() -> :'WG_T' -> 'mine' @> '{"division": "rec", "wtnb_game": true}');
select pg_temp.chk('WTNB game: the answer is in the player''s own data',
  public.my_data() -> 'club_records' @> '[{"record": "Tournament choices", "wtnb_game": true}]');
select public.save_my_tournament_extras(:'WG_T', 'rec', null, null, null, 'maybe');
select public.save_my_tournament_extras(:'WG_T', 'rec', null, null);
select pg_temp.chk('team housing: a player answers Maybe, and an older page keeps it',
  public.tournament_extras_feed() -> :'WG_T' -> 'mine' @> '{"team_housing": "maybe", "wtnb_game": true}');
select pg_temp.fails('team housing: the answer comes from the list',
  format('select public.save_my_tournament_extras(%L, null, null, null, null, ''perhaps'')', :'WG_T'), 'from the list');
select public.save_my_tournament_extras(:'WG_T', 'rec', null, null, null, '');
select pg_temp.chk('team housing: a player can take the answer back',
  public.tournament_extras_feed() -> :'WG_T' -> 'mine' @> '{"team_housing": null}');
select public.save_my_tournament_extras(:'WG_T', 'rec', null, null, null, 'yes');
-- How far away it is decides what players are asked (an older page's "rides and housing" asks both).
select pg_temp.as_user(:'WG_COACH');
select pg_temp.chk('trip: a coach''s older page asks about both',
  public.tournament_extras_feed() -> :'WG_T' @> '{"trip": "drive"}');
select pg_temp.fails('trip: the distance comes from the list', format('select public.coach_save_tournament_extras(%L,
  ''{rec}'', false, 0, true, '''', null, ''moon'')', :'WG_T'), 'how far');
select public.coach_save_tournament_extras(:'WG_T', '{rec}', false, 0, true, '', null, 'near');
select pg_temp.as_user(:'WG_IN');
select public.save_my_tournament_extras(:'WG_T', 'rec', 'offer', 'need', null, 'yes');
select pg_temp.chk('trip: close by, only rides are asked about', public.tournament_extras_feed() -> :'WG_T' @>
  '{"trip": "near", "mine": {"ride": "offer", "housing": null, "team_housing": null}}');
select pg_temp.as_user(:'WG_COACH');
select public.coach_save_tournament_extras(:'WG_T', '{rec}', false, 0, true, '', null, 'far');
select pg_temp.as_user(:'WG_IN');
select public.save_my_tournament_extras(:'WG_T', 'rec', 'offer', 'need', null, 'yes');
select pg_temp.chk('trip: far away, only housing is asked about', public.tournament_extras_feed() -> :'WG_T' @>
  '{"trip": "far", "mine": {"ride": null, "housing": "need", "team_housing": "yes"}}');
-- A tournament with only a name and dates.
select pg_temp.fails('early interest: nobody can take a spot yet',
  format('select public.answer_tournament(%L, ''in'', ''field'')', :'WG_SOON'), 'isn''t taking answers yet');
select public.answer_tournament(:'WG_SOON', 'maybe');
select pg_temp.chk('early interest: a player says they''re interested before the details are set',
  (select my_answer = 'maybe' and my_status is null and not answers_open from public.tournament_calendar()
   where id = :'WG_SOON'));
select pg_temp.as_user(:'WG_OUT');
select pg_temp.fails('WTNB game: only for players who might come',
  format('select public.save_my_tournament_extras(%L, null, null, null, true)', :'WG_T'), 'Answer In or Maybe');
select pg_temp.as_user(:'WG_COACH');
select pg_temp.chk('WTNB game: coaches see who would play',
  public.tournament_extras_feed() -> :'WG_T' -> 'players' @>
    '[{"name": "Win Player", "wtnb_game": true, "team_housing": "yes"}]');
select public.coach_save_tournament_extras(p_tournament => :'WG_T', p_divisions => '{rec}', p_silver => false,
  p_shifts => 0, p_travel => true, p_note => '');
select pg_temp.chk('WTNB game: a coach''s older page leaves the question and the distance as they were',
  public.tournament_extras_feed() -> :'WG_T' @> '{"wtnb_game": true, "trip": "far"}');
select public.coach_save_tournament_extras(:'WG_T', '{rec}', false, 0, true, '', false);
select public.coach_save_tournament_extras(:'WG_T', '{rec}', false, 0, false, '', false, null);
select pg_temp.chk('trip: a coach can stop asking', public.tournament_extras_feed() -> :'WG_T' @> '{"trip": null}');
select pg_temp.chk('WTNB game: turning the question off clears the answers',
  public.tournament_extras_feed() -> :'WG_T' @> '{"wtnb_game": false, "players": [{"wtnb_game": false}]}');
reset role;
update public.tournaments set response_due_on = public.pacific_today() - 1 where id = :'WG_SOON';
set role authenticated;
select pg_temp.as_user(:'WG_IN');
select public.answer_tournament(:'WG_SOON', 'out');
select pg_temp.fails('early interest: closed after the reply date',
  format('select public.answer_tournament(%L, ''maybe'')', :'WG_SOON'), 'taking answers yet');
rollback;
