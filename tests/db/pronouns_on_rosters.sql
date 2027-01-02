-- Pronouns on rosters (20270105010000): only when the player turns it on, and only where their name shows.
begin;
\set PN_A 'f7000000-0000-0000-0000-000000000001'
\set PN_B 'f7000000-0000-0000-0000-000000000002'
\set PN_P 'f7000000-0000-0000-0000-000000000011'
\set PN_EVENT 'f7000000-0000-0000-0000-000000000012'
insert into auth.users (id, email, raw_user_meta_data) values (:'PN_A', 'pn_a@x.com', '{"full_name":"Pat Player"}'),
  (:'PN_B', 'pn_b@x.com', '{"full_name":"Bo Buddy"}');
insert into public.practices (id, title, starts_at, ends_at)
  values (:'PN_P', 'Pronoun Pool', now() + interval '3 days', now() + interval '74 hours');
insert into public.practices (id, title, starts_at, ends_at, kind, fee_cents)
  values (:'PN_EVENT', 'Roster test event', now() + interval '4 days', now() + interval '98 hours', 'event', 0);
insert into public.signups (practice_id, user_id, role, status)
  values (:'PN_P', :'PN_A', 'field', 'confirmed'), (:'PN_EVENT', :'PN_A', 'field', 'confirmed');
update public.settings set roster_names = 'signed_in';
select pg_temp.chk('pronouns: nobody shows them until they choose to',
  not exists (select 1 from public.profiles where pronouns_shown));
create function pg_temp.pron() returns text language sql as $f$
  select pronouns from public.practice_roster where practice_id = 'f7000000-0000-0000-0000-000000000011' $f$;
grant execute on function pg_temp.pron() to authenticated;

set role authenticated;
select pg_temp.as_user(:'PN_A');
select pg_temp.fails('pronouns: nothing to show without any', 'select public.set_pronouns_shown(true)',
  'Add your pronouns');
update public.profiles set pronouns = 'they/them' where id = :'PN_A';
set role authenticated;
select pg_temp.as_user(:'PN_B');
select pg_temp.chk('pronouns: hidden from teammates by default', pg_temp.pron() is null);
select pg_temp.as_user(:'PN_A');
select pg_temp.fails('pronouns: nobody reads the choice from the table', 'select pronouns_shown from public.profiles',
  'permission denied');
select pg_temp.fails('pronouns: nobody can write it past the function',
  'update public.profiles set pronouns_shown = true', 'permission denied');
set role authenticated;
select public.set_pronouns_shown(true);
select pg_temp.chk('pronouns: the player reads their choice on their own profile',
  (public.my_profile() -> 'pronouns_shown')::boolean);
select pg_temp.as_user(:'PN_B');
select pg_temp.chk('pronouns: teammates see them once turned on', pg_temp.pron() = 'they/them');
select pg_temp.chk('pronouns: the visible event roster does not include practice pronouns',
  (select display_name = 'Pat P.' and pronouns is null
    from public.practice_roster where practice_id = :'PN_EVENT' and user_id = :'PN_A'));
select pg_temp.chk('pronouns: the profile itself stays private',
  not exists (select 1 from public.profiles where id = :'PN_A'));
reset role;
update public.settings set roster_names = 'numbers';
set role authenticated;
select pg_temp.chk('pronouns: hidden wherever the player''s name is',
  not exists (select 1 from public.practice_roster where practice_id = :'PN_P'));
reset role;
update public.settings set roster_names = 'signed_in';
update public.profiles set pronouns = 'she/her' where id = :'PN_A';
set role authenticated;
select pg_temp.chk('pronouns: a change shows on the roster', pg_temp.pron() = 'she/her');
reset role;
update public.profiles set pronouns = 'Prefer not to answer' where id = :'PN_A';
set role authenticated;
select pg_temp.chk('pronouns: "Prefer not to answer" is never shown', pg_temp.pron() is null);
reset role;
update public.profiles set pronouns = 'she/her' where id = :'PN_A';
select pg_temp.chk('pronouns: switching to "Prefer not to answer" turns off roster sharing',
  (select not pronouns_shown from public.profiles where id = :'PN_A'));
set role authenticated;
select pg_temp.as_user(:'PN_A');
select public.set_pronouns_shown(true);
select public.set_pronouns_shown(false);
select pg_temp.as_user(:'PN_B');
select pg_temp.chk('pronouns: turning it off hides them', pg_temp.pron() is null);
select pg_temp.as_user(:'PN_A');
select public.set_pronouns_shown(true);
reset role;
update public.profiles set pronouns = null where id = :'PN_A';
update public.profiles set pronouns = 'he/him' where id = :'PN_A';
select pg_temp.chk('pronouns: emptied ones need a new choice before they show',
  (select not pronouns_shown from public.profiles where id = :'PN_A'));
rollback;
