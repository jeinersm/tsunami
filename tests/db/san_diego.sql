-- ---- The swim to San Diego Pride (20270107325000) ----
-- The journey has fixed dates, so this test only uses practices and swims from today, and checks what they add.
begin;
\set SD_A f9c00000-0000-0000-0000-000000000001
\set SD_B f9c00000-0000-0000-0000-000000000002
\set SD_NEW f9c00000-0000-0000-0000-000000000003
select pg_temp.acct(:'SD_A', 'Sal', 'Swims', date '1990-01-01');
select pg_temp.acct(:'SD_B', 'Bea', 'Buoy', date '1990-01-01');
select pg_temp.acct(:'SD_NEW', 'Nia', 'Notyet', date '1990-01-01');
-- Whether today is part of the journey. It is over in July 2027, and the checks below still hold then.
select (now() at time zone 'America/Los_Angeles')::date between date '2027-01-01' and date '2027-07-18' as on_now \gset
set role authenticated;
select pg_temp.as_user(:'SD_A');
select (public.san_diego_swim() ->> 'yards')::bigint as before \gset
reset role;
insert into public.practices (id, title, starts_at, ends_at, fee_cents, kind, name, cancelled) values
  ('f9c00000-0000-0000-0000-000000000011', 'Coast Pool',
    now() - interval '20 minutes', now() - interval '1 minute', 0, 'practice', '', false),
  ('f9c00000-0000-0000-0000-000000000012', 'Coast Pool',
    now() - interval '2 minutes', now() - interval '1 minute', 0, 'event', 'Party', false),
  ('f9c00000-0000-0000-0000-000000000013', 'Coast Pool',
    now() - interval '3 minutes', now() - interval '1 minute', 0, 'practice', '', true);
insert into public.signups (practice_id, user_id, role, status, paid_via, no_show)
  select p::uuid, u::uuid, 'field', 'confirmed', 'free', gone from (values
    ('f9c00000-0000-0000-0000-000000000011', :'SD_A', false), ('f9c00000-0000-0000-0000-000000000011', :'SD_B', false),
    ('f9c00000-0000-0000-0000-000000000011', :'SD_NEW', true), ('f9c00000-0000-0000-0000-000000000012', :'SD_A', false),
    ('f9c00000-0000-0000-0000-000000000013', :'SD_A', false)) x(p, u, gone);

set role authenticated;
select pg_temp.as_user(:'SD_A');
select pg_temp.chk('san diego: everyone who came to practice adds 700 yards, and nobody else does',
  not :'on_now'::boolean or (public.san_diego_swim() ->> 'yards')::bigint - :before = 1400);
select pg_temp.chk('san diego: a player sees their own share',
  not :'on_now'::boolean or public.san_diego_swim() ->> 'mine' = '700');
select (now() at time zone 'America/Los_Angeles')::date as today \gset
select pg_temp.chk('san diego: a swim on your own adds its yards, once a day',
  not :'on_now'::boolean or (public.add_own_swims(jsonb_build_array(
    jsonb_build_object('swum_on', :'today', 'kind', 'solo-easy', 'yards', 800),
    jsonb_build_object('swum_on', :'today', 'kind', 'solo-easy', 'yards', 800))) ->> 'own')::bigint
    = (public.add_own_swims(jsonb_build_array(
    jsonb_build_object('swum_on', :'today', 'kind', 'solo-easy', 'yards', 800))) ->> 'own')::bigint);
select pg_temp.chk('san diego: their share counts it',
  not :'on_now'::boolean or public.san_diego_swim() ->> 'mine' = '1500');
select pg_temp.chk('san diego: too long, too old and still to come are left out',
  public.add_own_swims(jsonb_build_array(
    jsonb_build_object('swum_on', :'today', 'kind', 'long', 'yards', 60000),
    jsonb_build_object('swum_on', :'today'::date - 60, 'kind', 'old', 'yards', 800),
    jsonb_build_object('swum_on', :'today'::date + 2, 'kind', 'soon', 'yards', 800))) = public.san_diego_swim());
select public.add_own_swims((select jsonb_agg(jsonb_build_object('swum_on', :'today', 'kind', 'k' || n, 'yards', 100))
  from generate_series(1, 9) n)) is not null as sent \gset
reset role;
select pg_temp.chk('san diego: three swims a day at most',
  (select count(*) from public.own_swims where user_id = :'SD_A') <= 3);
set role authenticated;
select pg_temp.fails('san diego: it takes a list', 'select public.add_own_swims(''{}'')', 'up to 100');
select pg_temp.chk('san diego: the download has their own swims',
  not :'on_now'::boolean or jsonb_array_length(public.my_data() -> 'own_swims') = 3);
select pg_temp.as_user(:'SD_NEW');
select public.add_own_swims(jsonb_build_array(
  jsonb_build_object('swum_on', :'today', 'kind', 'solo-easy', 'yards', 800))) is not null as sent \gset
reset role;
select pg_temp.chk('san diego: swims count once someone has been to a practice',
  not exists (select 1 from public.own_swims where user_id = :'SD_NEW'));
select pg_temp.chk('san diego: nobody can read or write the swims themselves',
  not has_table_privilege('authenticated', 'public.own_swims', 'select')
  and not has_table_privilege('authenticated', 'public.own_swims', 'insert')
  and not has_function_privilege('anon', 'public.san_diego_swim()', 'execute'));
insert into public.own_swims values (:'SD_B', current_date - 400, 'old', 500);
select pg_temp.chk('san diego: the nightly cleanup clears swims after a year',
  public.prune_old_records() @> '{"own_swims": 1}');
update public.profiles set closed_at = now() where id = :'SD_A';
select pg_temp.chk('san diego: closing an account takes its swims',
  not exists (select 1 from public.own_swims where user_id = :'SD_A'));
rollback;
