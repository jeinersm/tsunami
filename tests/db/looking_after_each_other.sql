-- Goalie calls, going easy, walking in together, and after practice before you book (20270107130000).
begin;
create function pg_temp.la(n int) returns uuid language sql immutable as $$
  select ('d3700000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.lap(n int) returns uuid language sql immutable as $$
  select ('d3700000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function pg_temp.la(int), pg_temp.lap(int) to public;
-- now() stands still in a transaction, so the hour is given here.
create function pg_temp.call_goalies(p_at text) returns int language plpgsql as $$
declare source text := pg_get_functiondef('public.queue_goalie_calls()'::regprocedure); n int;
begin
  source := replace(source, 'public.queue_goalie_calls()', 'pg_temp.goalies_now()');
  execute replace(source, 'pacific timestamp := now() at time zone ''America/Los_Angeles''',
    format('pacific timestamp := public.pacific_today() + time %L', p_at));
  select pg_temp.goalies_now() into n;
  return n;
end;
$$;
create function pg_temp.mail(n int, p_kind text) returns text language sql as $$
  select coalesce(string_agg(subject || ' / ' || body, ' || ' order by id), '') from public.email_outbox
  where user_id = pg_temp.la(n) and kind = p_kind $$;
create function pg_temp.la_hello() returns jsonb language sql as $$
  select hello from public.practice_card_summaries(array[pg_temp.lap(1)]) $$;
grant execute on function pg_temp.la_hello() to authenticated;
update public.settings set roster_names = 'signed_in', cohort_days = 'any';
select pg_temp.acct(pg_temp.la(n), 'Look' || n, 'After', date '1990-01-01') from generate_series(1, 6) n;
update public.profiles set role = 'coach' where id = pg_temp.la(6);
update public.practices set cancelled = true where starts_at > now() and starts_at < now() + interval '4 days';
insert into public.practices (id, title, starts_at, ends_at, goalie_cap, fee_cents) values
  (pg_temp.lap(1), 'Look Pool', (public.pacific_today() + 1 + time '19:00') at time zone 'America/Los_Angeles',
    (public.pacific_today() + 1 + time '21:00') at time zone 'America/Los_Angeles', 4, 0),
  (pg_temp.lap(2), 'Look Pool', now() - interval '5 days', now() - interval '118 hours', 4, 0);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (pg_temp.lap(2), pg_temp.la(2), 'field', 'confirmed', 'free'),
  (pg_temp.lap(2), pg_temp.la(3), 'field', 'confirmed', 'free'),
  (pg_temp.lap(1), pg_temp.la(1), 'field', 'confirmed', 'free'),
  (pg_temp.lap(1), pg_temp.la(2), 'field', 'confirmed', 'free'),
  (pg_temp.lap(1), pg_temp.la(3), 'goalie', 'confirmed', 'free');
select id as la_new from public.signups where practice_id = pg_temp.lap(1) and user_id = pg_temp.la(1) \gset
select id as la_two from public.signups where practice_id = pg_temp.lap(1) and user_id = pg_temp.la(2) \gset

-- A practice needs a goalie.
set role authenticated;
select pg_temp.as_user(pg_temp.la(3)::text);
select public.set_my_news('goalies', true);
select pg_temp.as_user(pg_temp.la(4)::text);
select public.set_my_news('goalies', true);
select pg_temp.fails('goalie call: players can''t send it', 'select public.queue_goalie_calls()', 'permission denied');
reset role;
select pg_temp.chk('goalie call: not before noon the day before', pg_temp.call_goalies('11:45') = 0);
update public.practices set opens_at = now() + interval '2 hours' where id = pg_temp.lap(1);
select pg_temp.chk('goalie call: not before the practice can be booked', pg_temp.call_goalies('12:15') = 0
  and not exists (select 1 from public.goalie_calls where practice_id = pg_temp.lap(1)));
update public.practices set opens_at = now() - interval '2 days' where id = pg_temp.lap(1);
select pg_temp.chk('goalie call: with one goalie, a player who asked hears, and the one already in goal doesn''t',
  pg_temp.call_goalies('12:15') = 1 and pg_temp.mail(3, 'goalie_call') = '' and pg_temp.mail(5, 'goalie_call') = ''
  and pg_temp.mail(4, 'goalie_call') like '%needs a goalie / Look Pool at 7:00 PM. There''s one so far.%/#account');
select pg_temp.chk('goalie call: each practice asks once', pg_temp.call_goalies('14:00') = 0);
delete from public.goalie_calls;
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (pg_temp.lap(1), pg_temp.la(5), 'goalie', 'confirmed', 'free');
select pg_temp.chk('goalie call: two goalies are enough', pg_temp.call_goalies('12:15') = 0);
select pg_temp.chk('goalie call: never at night', pg_temp.call_goalies('21:30') = 0);

-- Going easy.
set role authenticated;
select pg_temp.as_user(pg_temp.la(2)::text);
select public.set_going_easy(:'la_two', 'no_contact'), public.set_going_easy(:'la_two', 'no_shooting');
select pg_temp.chk('going easy: a player sees their own answer', pg_temp.la_hello() ->> 'easy' = 'no_shooting');
select pg_temp.fails('going easy: only the three answers',
  format('select public.set_going_easy(%L, %L)', :'la_two', 'tired'), 'one of the answers');
select pg_temp.fails('going easy: only for your own spot',
  format('select public.set_going_easy(%L, %L)', :'la_new', 'legs_only'), 'need a spot');
select pg_temp.fails('going easy: teammates can''t read the list',
  format('select * from public.staff_going_easy(%L)', pg_temp.lap(1)), 'admins only');
select pg_temp.fails('going easy: or the table', 'select * from public.going_easy', 'permission denied');
select pg_temp.as_user(pg_temp.la(3)::text);
select pg_temp.chk('going easy: a teammate doesn''t see it on the card', pg_temp.la_hello() is null);
select pg_temp.as_user(pg_temp.la(6)::text);
select pg_temp.chk('going easy: whoever runs check-in does',
  (select count(*) = 1 and min(how) = 'no_shooting' from public.staff_going_easy(pg_temp.lap(1))));
select pg_temp.as_user(pg_temp.la(2)::text);
select public.set_going_easy(:'la_two', null);
select pg_temp.chk('going easy: they can take it back', pg_temp.la_hello() is null);
select public.set_going_easy(:'la_two', 'legs_only');
reset role;
select public.prune_old_records();
select pg_temp.chk('going easy: kept until practice is over', (select count(*) from public.going_easy) = 1);

-- Someone to walk in with.
set role authenticated;
select pg_temp.as_user(pg_temp.la(3)::text);
select pg_temp.fails('walking in: nobody can offer before the newcomer asks',
  format('select public.offer_to_walk_in(%L, true)', :'la_new'), 'they asked');
select pg_temp.as_user(pg_temp.la(1)::text);
select public.ask_to_walk_in(:'la_new', true);
select pg_temp.chk('walking in: asking also tells everyone it is their first practice',
  pg_temp.la_hello() @> '{"told": true, "wants_walk": true, "walker": null}');
select pg_temp.fails('walking in: they can''t offer to themselves',
  format('select public.offer_to_walk_in(%L, true)', :'la_new'), 'they asked');
select pg_temp.as_user(pg_temp.la(4)::text);
select pg_temp.fails('walking in: only someone who''s going can offer',
  format('select public.offer_to_walk_in(%L, true)', :'la_new'), 'they asked');
select pg_temp.as_user(pg_temp.la(3)::text);
select pg_temp.chk('walking in: teammates see that it is open', pg_temp.la_hello() #>> '{newcomers,0,walk}' = 'open');
select public.offer_to_walk_in(:'la_new', true), public.offer_to_walk_in(:'la_new', true);
select pg_temp.chk('walking in: ...and that it is them', pg_temp.la_hello() #>> '{newcomers,0,walk}' = 'me');
select pg_temp.as_user(pg_temp.la(2)::text);
select pg_temp.fails('walking in: one person is enough',
  format('select public.offer_to_walk_in(%L, true)', :'la_new'), 'Someone else');
select pg_temp.as_user(pg_temp.la(1)::text);
select pg_temp.chk('walking in: the newcomer sees who', pg_temp.la_hello() ->> 'walker' = 'Look3 A.');
reset role;
select pg_temp.chk('walking in: the newcomer hears once, with no name in the message',
  pg_temp.mail(1, 'walk_in_with') like 'Someone will walk in with you / Meet them in the lobby%'
  and pg_temp.mail(1, 'walk_in_with') not like '%Look3%' and pg_temp.mail(1, 'walk_in_with') not like '% || %');
update public.signups set status = 'cancelled', cancelled_at = now()
  where practice_id = pg_temp.lap(1) and user_id = pg_temp.la(3);
select pg_temp.chk('walking in: when that teammate gives up their spot, it opens again and the newcomer hears',
  (select walker is null and wants_walk from public.first_practice_news where signup_id = :'la_new')
  and pg_temp.mail(1, 'walk_in_with') like '%can''t make it%');
set role authenticated;
select pg_temp.as_user(pg_temp.la(2)::text);
select public.offer_to_walk_in(:'la_new', true), public.offer_to_walk_in(:'la_new', false);
select pg_temp.chk('walking in: a teammate can take it back', pg_temp.la_hello() #>> '{newcomers,0,walk}' = 'open');
select pg_temp.as_user(pg_temp.la(1)::text);
select public.ask_to_walk_in(:'la_new', false);
select public.ask_to_walk_in(:'la_new', true);
select pg_temp.as_user(pg_temp.la(2)::text);
select public.offer_to_walk_in(:'la_new', true);
select pg_temp.as_user(pg_temp.la(1)::text);
select public.ask_to_walk_in(:'la_new', false);
select pg_temp.chk('walking in: the newcomer can stop asking, and people still know it is their first practice',
  pg_temp.la_hello() @> '{"told": true, "wants_walk": false}');
reset role;
select pg_temp.chk('walking in: whoever offered hears that they don''t have to wait in the lobby, with no name',
  pg_temp.mail(2, 'walk_in_with') like 'You don''t need to meet anyone%' and pg_temp.mail(2, 'walk_in_with')
    not like '%Look1%' and pg_temp.mail(2, 'walk_in_with') not like '% || %');
savepoint newcomer_out;
set role authenticated;
select public.ask_to_walk_in(:'la_new', true);
select pg_temp.as_user(pg_temp.la(2)::text);
select public.offer_to_walk_in(:'la_new', true);
reset role;
update public.signups set status = 'cancelled', cancelled_at = now() where id = :'la_new';
select pg_temp.chk('walking in: the same when the newcomer gives up their spot',
  (select walker is null and not wants_walk from public.first_practice_news where signup_id = :'la_new')
  and pg_temp.mail(2, 'walk_in_with') like '% || You don''t need to meet anyone%');
rollback to newcomer_out;

-- Who's going out, before you book.
insert into public.after_practice (practice_id, place, details, posted_by)
  values (pg_temp.lap(1), 'Lookout', 'Upstairs', pg_temp.la(2));
insert into public.after_practice_people (practice_id, user_id, plan_id)
  select practice_id, posted_by, id from public.after_practice where practice_id = pg_temp.lap(1);
update public.settings set features = coalesce(features, '{}') || '{"after_practice": true}', roster_names = 'going';
set role authenticated;
select pg_temp.as_user(pg_temp.la(4)::text);
select pg_temp.chk('after practice: before booking, the place and how many, with no names or details',
  public.after_practice_feed() -> pg_temp.lap(1)::text -> 0
    @> '{"place": "Lookout", "details": "", "count": 1, "names": null, "can_join": false}');
reset role;
update public.practices set eligibility = 'invite' where id = pg_temp.lap(1);
set role authenticated;
select pg_temp.chk('after practice: not for an invite-only practice', public.after_practice_feed() = '{}');
reset role;
update public.practices set starts_at = now() - interval '20 hours', ends_at = now() - interval '18 hours'
  where id = pg_temp.lap(1);
select public.prune_old_records();
select pg_temp.chk('going easy: deleted the day after', not exists (select 1 from public.going_easy));
rollback;
