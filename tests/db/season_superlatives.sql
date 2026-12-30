-- Season superlatives: taking part, voting, sharing and leaving (20270104070000).
\i supabase/migrations/20270104070000_season_superlatives.sql
begin;
\set SS_ADMIN f7300000-0000-0000-0000-000000000001
\set SS_COACH f7300000-0000-0000-0000-000000000002
\set SS_A f7300000-0000-0000-0000-000000000003
\set SS_B f7300000-0000-0000-0000-000000000004
\set SS_C f7300000-0000-0000-0000-000000000005
\set SS_NEW f7300000-0000-0000-0000-000000000006
\set SS_P f7300000-0000-0000-0000-000000000011
select pg_temp.acct(:'SS_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'SS_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'SS_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'SS_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'SS_C', 'Casey', 'Cole', date '1990-01-01');
select pg_temp.acct(:'SS_NEW', 'Nia', 'New', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'SS_ADMIN';
update public.profiles set role = 'coach' where id = :'SS_COACH';
insert into public.practices (id, title, starts_at, ends_at, fee_cents)
  values (:'SS_P', 'MLK Pool', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select :'SS_P', u, 'field', 'confirmed', 'free' from unnest(array[:'SS_A', :'SS_B', :'SS_C']::uuid[]) u;
select (now() at time zone 'America/Los_Angeles')::date + 7 as ss_day \gset
create function pg_temp.ss_award(p_title text) returns uuid language sql security definer as $$
  select id from public.superlative_awards where title = p_title $$;
grant execute on function pg_temp.ss_award(text) to authenticated;

select pg_temp.as_user(:'SS_A');
select pg_temp.fails('superlatives: off to begin with', 'select public.superlatives_feed()', 'are off');
select pg_temp.as_user(:'SS_ADMIN');
select public.coach_set_features('{"superlatives": true}');
select pg_temp.as_user(:'SS_A');
select pg_temp.fails('superlatives: players cannot open a vote',
  format('select public.staff_save_superlatives(%L, array[''Best Speedo''])', :'ss_day'), 'Coaches and admins only');
select pg_temp.as_user(:'SS_COACH');
select pg_temp.fails('superlatives: at least one award',
  format('select public.staff_save_superlatives(%L, array['' ''])', :'ss_day'), 'between 1 and 12');
select pg_temp.fails('superlatives: a last day in reach',
  $$select public.staff_save_superlatives('2020-01-01', array['Best Speedo'])$$, 'next 60 days');
select public.staff_save_superlatives(:'ss_day', array['Best Speedo', 'Loudest on Deck', 'Best Assist']);

select pg_temp.as_user(:'SS_NEW');
select pg_temp.chk('superlatives: someone who has not been to a practice sees no names or awards',
  public.superlatives_feed() = '{"phase": "none", "can_vote": false}');
select pg_temp.fails('superlatives: and cannot take part', 'select public.set_superlatives_running(true)',
  'first practice');
select pg_temp.as_user(:'SS_A');
select pg_temp.chk('superlatives: nobody is in until they say so',
  public.superlatives_feed() @> '{"phase": "open", "in": false, "players": []}');
select pg_temp.fails('superlatives: no votes for someone who has not said yes',
  format('select public.vote_superlative(%L, %L)', pg_temp.ss_award('Best Speedo'), :'SS_B'), 'no longer taking part');
select public.set_superlatives_running(true);
select pg_temp.fails('superlatives: no votes for yourself',
  format('select public.vote_superlative(%L, %L)', pg_temp.ss_award('Best Speedo'), :'SS_A'), 'vote for yourself');
select pg_temp.as_user(:'SS_B');
select public.set_superlatives_running(true);
select pg_temp.chk('superlatives: voters see who is taking part',
  public.superlatives_feed() -> 'players' = jsonb_build_array(jsonb_build_object('id', :'SS_A', 'name', 'Alex A.')));
select public.vote_superlative(pg_temp.ss_award('Best Speedo'), :'SS_A'),
  public.vote_superlative(pg_temp.ss_award('Best Assist'), :'SS_A');
select pg_temp.as_user(:'SS_C');
select public.vote_superlative(pg_temp.ss_award('Best Speedo'), :'SS_B');
select public.vote_superlative(pg_temp.ss_award('Best Speedo'), :'SS_A'),
  public.vote_superlative(pg_temp.ss_award('Loudest on Deck'), :'SS_B');
select pg_temp.chk('superlatives: a vote can change, and the data download has it',
  public.my_club_records() @> '[{"record": "Season superlatives", "taking_part": false,
    "votes": [{"award": "Best Speedo", "for": "Alex A."}]}]');
select pg_temp.fails('superlatives: players cannot read the votes', 'select * from public.superlative_votes',
  'permission denied');
select pg_temp.as_user(:'SS_A');
select public.vote_superlative(pg_temp.ss_award('Loudest on Deck'), :'SS_B');

select pg_temp.as_user(:'SS_COACH');
select pg_temp.chk('superlatives: while voting is open a coach sees how many voted, and nothing about who is ahead',
  public.superlatives_feed() @> '{"voters": 3, "awards": [{"title": "Best Speedo", "winners": null}]}');
select pg_temp.fails('superlatives: the awards are fixed once someone voted',
  format('select public.staff_save_superlatives(%L, array[''Other''])', :'ss_day'), 'People have voted');
select public.staff_save_superlatives(:'ss_day'::date + 1, array['Best Speedo', 'Loudest on Deck', 'Best Assist']);
select pg_temp.fails('superlatives: nothing is shared while voting is open',
  'select public.staff_share_superlatives(''{}'')', 'still open');
select public.staff_end_superlatives();
select pg_temp.chk('superlatives: once it ends a coach sees the winners, and 1 vote is not enough',
  public.superlatives_feed() @> '{"phase": "closed", "awards": [{"title": "Best Speedo", "winners": ["Alex A."]}]}'
  and public.superlatives_feed() -> 'awards' -> 2 -> 'winners' = '[]');
select pg_temp.as_user(:'SS_A');
select pg_temp.chk('superlatives: players wait for the results',
  public.superlatives_feed() -> 'awards' -> 0 -> 'winners' = 'null');
select pg_temp.fails('superlatives: no votes after the end',
  format('select public.vote_superlative(%L, null)', pg_temp.ss_award('Best Speedo')), 'Voting has ended');
select pg_temp.as_user(:'SS_COACH');
select pg_temp.fails('superlatives: an award without a winner cannot be shared alone',
  format('select public.staff_share_superlatives(array[%L]::uuid[])', pg_temp.ss_award('Best Assist')),
  'at least one award');
select public.staff_share_superlatives(array[pg_temp.ss_award('Best Speedo'), pg_temp.ss_award('Loudest on Deck')]);
reset role;
select pg_temp.chk('superlatives: sharing deletes the votes', not exists (select 1 from public.superlative_votes));
select pg_temp.as_user(:'SS_C');
select pg_temp.chk('superlatives: everyone who can vote sees the winners, and awards without one are gone',
  jsonb_array_length(public.superlatives_feed() -> 'awards') = 2
  and public.superlatives_feed() @> '{"phase": "shared",
    "awards": [{"title": "Loudest on Deck", "winners": ["Blair B."]}]}');
select pg_temp.as_user(:'SS_B');
select public.set_superlatives_running(false);
select pg_temp.chk('superlatives: a winner can take their name off afterwards',
  public.superlatives_feed() -> 'awards' -> 1 -> 'winners' = '[]');
reset role;
update public.profiles set closed_at = now() where id = :'SS_A';
select pg_temp.chk('superlatives: closing an account takes the name off too',
  not exists (select 1 from public.superlative_winners));
select pg_temp.as_user(:'SS_COACH');
select public.staff_remove_superlatives();
select pg_temp.chk('superlatives: a coach can remove it all', public.superlatives_feed() ->> 'phase' = 'none');
select pg_temp.as_user(null);
rollback;
