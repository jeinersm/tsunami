-- The hundredth practice cap: who is asked, who coaches see, and the switch (20270106030000).
\i supabase/migrations/20270106030000_hundredth_practice_cap.sql
begin;
\set HC_ADMIN f7100000-0000-0000-0000-000000000001
\set HC_COACH f7100000-0000-0000-0000-000000000002
\set HC_A f7100000-0000-0000-0000-000000000003
\set HC_B f7100000-0000-0000-0000-000000000004
\set HC_OLD f7100000-0000-0000-0000-000000000005
\set HC_NEXT f7100000-0000-0000-0000-000000000011
\set HC_LATER f7100000-0000-0000-0000-000000000012
select pg_temp.acct(:'HC_ADMIN', 'Ada', 'Admin', date '1990-01-01');
select pg_temp.acct(:'HC_COACH', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'HC_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'HC_B', 'Blair', 'Baker', date '1990-01-01');
select pg_temp.acct(:'HC_OLD', 'Olive', 'Old', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'HC_ADMIN';
update public.profiles set role = 'coach' where id = :'HC_COACH';
-- Alex: 97 in TeamUp and 2 here, so 99. A no-show there and one here don't count. Blair: 95. Olive passed 100 long ago.
insert into teamup.customers (name, email, fingerprint, linked_user) values
  ('Alex Able', 'hc-a@x.com', 'hc-a', :'HC_A'), ('Blair Baker', 'hc-b@x.com', 'hc-b', :'HC_B'),
  ('Olive Old', 'hc-o@x.com', 'hc-o', :'HC_OLD');
insert into teamup.attendances (email, starts_at, status, venue)
  select e, now() - interval '100 days' - n * interval '1 day', 'Attended', 'MLK Pool'
  from (values ('hc-a@x.com', 97), ('hc-b@x.com', 95), ('hc-o@x.com', 130)) p(e, times)
  cross join lateral generate_series(1, times) n;
insert into teamup.attendances (email, starts_at, status, venue)
  values ('hc-a@x.com', now() - interval '90 days', 'No Show', 'MLK Pool');
create function pg_temp.hc_went(p_user uuid, p_at timestamptz, p_no_show boolean default false) returns void
  language sql as $f$
  with p as (insert into public.practices (title, starts_at, ends_at, fee_cents)
    values ('MLK Pool', p_at, p_at + interval '2 hours', 0) returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via, no_show)
    select id, p_user, 'field', 'confirmed', 'free', p_no_show from p $f$;
select pg_temp.hc_went(:'HC_A', now() - interval '9 days'), pg_temp.hc_went(:'HC_A', now() - interval '7 days'),
  pg_temp.hc_went(:'HC_A', now() - interval '5 days', true);
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'HC_NEXT', 'MLK Pool', now() - interval '30 minutes', now() + interval '90 minutes', 0),
  (:'HC_LATER', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', 0);
insert into public.signups (practice_id, user_id, role, status, paid_via)
  select p, u, 'field', 'confirmed', 'free' from unnest(array[:'HC_NEXT', :'HC_LATER']::uuid[]) p
  cross join unnest(array[:'HC_A', :'HC_B', :'HC_OLD']::uuid[]) u;

select pg_temp.chk('hundredth: the switch starts off', not public.feature_enabled('hundredth_cap'));
select pg_temp.as_user(:'HC_A');
select pg_temp.fails('hundredth: refused while it is off', 'select public.my_hundredth_cap()', 'caps are off');
select pg_temp.as_user(:'HC_ADMIN');
select public.coach_set_features('{"hundredth_cap": true}');

select pg_temp.as_user(:'HC_A');
select pg_temp.chk('hundredth: TeamUp counts, no-shows do not, and a player close to 100 is asked',
  public.my_hundredth_cap() = '{"open": true, "ask": true, "answer": null, "practices": 99}');
select pg_temp.fails('hundredth: only the three answers', $$select public.set_my_hundredth_cap('loud')$$, 'one of the');
select public.set_my_hundredth_cap('quiet');
select pg_temp.chk('hundredth: asked once, and the answer stays open to change',
  public.my_hundredth_cap() @> '{"open": true, "ask": false, "answer": "quiet"}');
select pg_temp.chk('hundredth: the answer is in the data download',
  public.my_club_records() @> '[{"record": "Hundredth practice cap", "answer": "quiet"}]');
select pg_temp.fails('hundredth: players cannot see the list', 'select * from public.staff_hundredth_caps()',
  'Coaches and admins only');
select pg_temp.fails('hundredth: players cannot read the answers', 'select * from public.hundredth_caps',
  'permission denied');
select pg_temp.as_user(:'HC_OLD');
select pg_temp.chk('hundredth: someone past 100 long ago is not asked', public.my_hundredth_cap() = '{"open": false}');
select pg_temp.fails('hundredth: and has nothing to answer', $$select public.set_my_hundredth_cap('fuss')$$,
  'no cap to choose');

select pg_temp.as_user(:'HC_COACH');
select pg_temp.chk('hundredth: a coach sees who is close, with the answer and the practice that is the 100th',
  (select jsonb_agg(jsonb_build_array(name, practices, answer, next_at is not null))
   from public.staff_hundredth_caps())
  = '[["Alex Able", 99, "quiet", true], ["Blair Baker", 95, null, false]]');
select pg_temp.chk('hundredth: at practice, only the player whose 100th it is',
  (select array_agg(user_id) from public.staff_hundredth_caps(:'HC_NEXT')) = array[:'HC_A'::uuid]);
select pg_temp.as_user(:'HC_A');
select public.set_my_season_notes(false);
select pg_temp.as_user(:'HC_COACH');
select pg_temp.chk('hundredth: opting out after answering removes the player from both staff lists',
  not exists (select 1 from public.staff_hundredth_caps() where user_id = :'HC_A')
  and not exists (select 1 from public.staff_hundredth_caps(:'HC_NEXT') where user_id = :'HC_A'));
select pg_temp.fails('hundredth: a coach cannot mark an opted-out player from an old list',
  format('select public.staff_give_hundredth_cap(%L, true)', :'HC_A'), 'turned milestones off');
select pg_temp.as_user(:'HC_A');
select public.set_my_season_notes(true);
select pg_temp.as_user(:'HC_COACH');
select pg_temp.chk('hundredth: turning milestones back on restores the saved choice',
  (select answer from public.staff_hundredth_caps(:'HC_NEXT') where user_id = :'HC_A') = 'quiet');
select pg_temp.fails('hundredth: no cap before the 100th practice',
  format('select public.staff_give_hundredth_cap(%L, true)', :'HC_B'), 'reached 100');
select public.staff_give_hundredth_cap(:'HC_A', true);
select pg_temp.chk('hundredth: once given, the player leaves the list at practice',
  not exists (select 1 from public.staff_hundredth_caps(:'HC_NEXT')));
select pg_temp.as_user(:'HC_A');
select pg_temp.chk('hundredth: and there is nothing left to choose',
  not (public.my_hundredth_cap() ->> 'open')::boolean);
select pg_temp.as_user(:'HC_COACH');
select public.staff_give_hundredth_cap(:'HC_A', false);
select pg_temp.chk('hundredth: a mistaken tap can be taken back, and the answer is kept',
  (select answer from public.staff_hundredth_caps(:'HC_NEXT')) = 'quiet');
select pg_temp.as_user(:'HC_A');
select public.set_my_hundredth_cap('none');
select pg_temp.as_user(:'HC_COACH');
select pg_temp.chk('hundredth: coaches do not see someone who said no cap',
  not exists (select 1 from public.staff_hundredth_caps() where user_id = :'HC_A'));
select pg_temp.fails('hundredth: and cannot mark a cap as given to them',
  format('select public.staff_give_hundredth_cap(%L, true)', :'HC_A'), 'asked not to');
select pg_temp.as_user(:'HC_B');
select public.set_my_season_notes(false);
select pg_temp.chk('hundredth: someone who turned milestones off is not asked',
  public.my_hundredth_cap() @> '{"open": true, "ask": false}');
select pg_temp.as_user(:'HC_COACH');
select pg_temp.chk('hundredth: or listed', not exists (select 1 from public.staff_hundredth_caps()));
reset role;
update public.profiles set closed_at = now() where id = :'HC_A';
select pg_temp.chk('hundredth: closing an account deletes the answer',
  not exists (select 1 from public.hundredth_caps where user_id = :'HC_A'));
select pg_temp.as_user(null);
rollback;
