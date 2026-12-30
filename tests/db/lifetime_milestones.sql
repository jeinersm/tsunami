-- Lifetime milestones (20261231131000), at fixed dates in 2027.
begin;
\set LM_P f7000000-0000-0000-0000-000000000001
select pg_temp.acct(:'LM_P', 'Lia', 'Life', date '1990-01-01');
create function pg_temp.went(p_user uuid, p_at timestamptz) returns void language sql as $f$
  with p as (insert into public.practices (title, starts_at, ends_at, fee_cents)
    values ('MLK Pool', p_at, p_at + interval '2 hours', 0) returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    select id, p_user, 'field', 'confirmed', 'free' from p $f$;
select pg_temp.went(:'LM_P', timestamptz '2026-10-01 19:00-07' + n * interval '1 day') from generate_series(1, 6) n;
select pg_temp.went(:'LM_P', timestamptz '2027-02-01 19:00-08' + n * interval '1 day') from generate_series(1, 3) n;
select pg_temp.chk('lifetime: nothing at 9',
  (public.season_for(:'LM_P', '2027-02-05 12:00-08') -> 'lifetime') = 'null');
select pg_temp.went(:'LM_P', '2027-02-08 19:00-08');
select pg_temp.chk('lifetime: the 10th counts earlier seasons, and is not a season milestone',
  public.season_for(:'LM_P', '2027-02-09 12:00-08') @> '{"lifetime": 10, "milestone": null}');
select pg_temp.chk('lifetime: for a week',
  (public.season_for(:'LM_P', '2027-02-15 20:00-08') -> 'lifetime') = 'null');
select pg_temp.went(:'LM_P', '2027-02-10 19:00-08');
select pg_temp.chk('lifetime: someone already past a number waits for the next one, and the season has its own',
  public.season_for(:'LM_P', '2027-02-11 12:00-08') @> '{"lifetime": null, "milestone": 5}');
insert into teamup.customers (name, email, fingerprint, linked_user) values ('Lia Life', 'lm@x.com', 'lm-1', :'LM_P');
insert into teamup.attendances (email, starts_at, status, venue)
  select 'lm@x.com', timestamptz '2025-03-01 19:00-08' + n * interval '1 day', 'Attended', 'MLK Pool'
  from generate_series(1, 14) n;
select pg_temp.chk('lifetime: TeamUp history counts',
  public.season_for(:'LM_P', '2027-02-11 12:00-08') @> '{"lifetime": 25}');
insert into teamup.attendances (email, starts_at, status, venue)
  select 'lm@x.com', timestamptz '2024-01-01 19:00-08' + n * interval '1 day', 'Attended', 'MLK Pool'
  from generate_series(1, 325) n;
select pg_temp.chk('lifetime: every 50th, with no end',
  public.season_for(:'LM_P', '2027-02-11 12:00-08') @> '{"lifetime": 350}');
rollback;
