-- A poster for every 100 practices (20270106031000), at fixed dates in 2027.
\i supabase/migrations/20270106031000_hundred_poster.sql
begin;
\set HP_A f7400000-0000-0000-0000-000000000001
\set HP_B f7400000-0000-0000-0000-000000000002
select pg_temp.acct(:'HP_A', 'Alex', 'Able', date '1990-01-01');
select pg_temp.acct(:'HP_B', 'Blair', 'Baker', date '1990-01-01');
delete from teamup.attendances;
create function pg_temp.hp_went(p_user uuid, p_title text, p_at timestamptz) returns void language sql as $f$
  with p as (insert into public.practices (title, starts_at, ends_at, fee_cents)
    values (p_title, p_at, p_at + interval '2 hours', 0) returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    select id, p_user, 'field', 'confirmed', 'free' from p $f$;
select pg_temp.hp_went(:'HP_A', case when n <= 60 then 'MLK Pool' else 'Garfield Pool' end,
  timestamptz '2026-01-01 19:00-08' + n * interval '1 day') from generate_series(1, 99) n;
select pg_temp.chk('hundred: nothing at 99', public.hundred_for(:'HP_A', '2027-02-01 12:00-08') is null);
select pg_temp.hp_went(:'HP_A', 'Garfield Pool', timestamptz '2026-06-01 19:00-07' + n * interval '1 day')
  from generate_series(1, 81) n;
select pg_temp.chk('hundred: at 180 the poster is for 100, and counts only those',
  public.hundred_for(:'HP_A', '2027-02-01 12:00-08') = '{"practices": 100, "first_on": "2026-01-02", "since": false,
    "hours": 200, "about": false, "pool": "MLK Pool"}');
select pg_temp.hp_went(:'HP_A', 'Garfield Pool', timestamptz '2026-09-01 19:00-07' + n * interval '1 day')
  from generate_series(1, 20) n;
select pg_temp.chk('hundred: the next one is at 200',
  public.hundred_for(:'HP_A', '2027-02-01 12:00-08') @> '{"practices": 200, "hours": 400, "pool": "Garfield Pool"}');
insert into teamup.customers (name, email, fingerprint, linked_user)
  values ('Blair Baker', 'hp@x.com', 'hp-1', :'HP_B');
insert into teamup.attendances (email, starts_at, status, venue)
  select 'hp@x.com', timestamptz '2021-10-22 19:00-07' + n * interval '1 day', 'Attended', 'MLK Pool'
  from generate_series(0, 149) n;
select pg_temp.chk('hundred: TeamUp practices count, and the start of the records is not a first',
  public.hundred_for(:'HP_B', '2027-02-01 12:00-08')
    @> '{"practices": 100, "first_on": "2021-10-22", "since": true, "about": true, "pool": "MLK Pool"}'
  and (public.hundred_for(:'HP_B', '2027-02-01 12:00-08') ->> 'hours')::int between 50 and 400);
select pg_temp.as_user(:'HP_B');
select pg_temp.chk('hundred: my_season has it', public.my_season() @> '{"hundred": {"practices": 100}}');
select public.set_my_season_notes(false);
select pg_temp.chk('hundred: but not with milestones off', not public.my_season() ? 'hundred');
select pg_temp.as_user(null);
rollback;
