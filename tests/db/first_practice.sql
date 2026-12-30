-- Welcoming a new player for a week after their first practice (20261230020500), at fixed dates in 2027.
begin;
\set FP_N 5ea50000-0000-0000-0000-0000000000b1
\set FP_O 5ea50000-0000-0000-0000-0000000000b2
select pg_temp.acct(:'FP_N', 'Nia', 'New', date '1990-01-01');
select pg_temp.acct(:'FP_O', 'Olly', 'Other', date '1990-01-01');
create function pg_temp.went(p_user uuid, p_at timestamptz) returns void language sql as $f$
  with p as (insert into public.practices (title, starts_at, ends_at, fee_cents)
    values ('MLK Pool', p_at, p_at + interval '2 hours', 0) returning id)
  insert into public.signups (practice_id, user_id, role, status, paid_via)
    select id, p_user, 'field', 'confirmed', 'free' from p $f$;
create function pg_temp.first_at(p_user uuid, p_at timestamptz) returns boolean language sql as $f$
  select (public.season_for(p_user, p_at) ->> 'first')::boolean $f$;

select pg_temp.chk('first practice: nothing before it', not pg_temp.first_at(:'FP_N', '2027-02-02 12:00-08'));
select pg_temp.went(:'FP_N', '2027-02-02 19:00-08');
select pg_temp.chk('first practice: once it ends, for a week',
  not pg_temp.first_at(:'FP_N', '2027-02-02 20:00-08') and pg_temp.first_at(:'FP_N', '2027-02-02 21:30-08')
  and pg_temp.first_at(:'FP_N', '2027-02-09 18:00-08') and not pg_temp.first_at(:'FP_N', '2027-02-09 20:00-08'));
select pg_temp.went(:'FP_O', '2026-12-29 19:00-08');
select pg_temp.chk('first practice: not for someone who came before the club started counting new players',
  not pg_temp.first_at(:'FP_O', '2027-01-02 12:00-08'));

update public.profiles set new_player = false where id = :'FP_N';
select pg_temp.chk('first practice: not for someone an admin has marked as not new',
  not pg_temp.first_at(:'FP_N', '2027-02-03 12:00-08'));
update public.profiles set new_player = null where id = :'FP_N';
insert into public.memberships (user_id, source, status) values (:'FP_N', 'teamup', 'active');
select pg_temp.chk('first practice: not for a member brought over from TeamUp',
  not pg_temp.first_at(:'FP_N', '2027-02-03 12:00-08'));
update public.memberships set source = 'stripe' where user_id = :'FP_N';
select pg_temp.chk('first practice: a new player who bought a membership first still counts',
  pg_temp.first_at(:'FP_N', '2027-02-03 12:00-08'));

select pg_temp.went(:'FP_N', '2027-02-04 19:00-08');
select pg_temp.chk('first practice: gone after the second',
  pg_temp.first_at(:'FP_N', '2027-02-04 20:00-08') and not pg_temp.first_at(:'FP_N', '2027-02-04 21:30-08'));
update public.profiles set season_notes_off = true where id = :'FP_O';
select pg_temp.chk('first practice: nothing with season notes off',
  public.season_for(:'FP_O', '2027-01-02 12:00-08') = '{"on": false}');
rollback;
