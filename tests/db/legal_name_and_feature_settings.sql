-- A legal name is private, can match the USA Water Polo CSV, and is erased on account closure.
begin;
\set LEGAL_PLAYER 3ba60000-0000-0000-0000-000000000001
\set LEGAL_ADMIN 3ba60000-0000-0000-0000-000000000002
select pg_temp.acct(:'LEGAL_PLAYER', 'Chosen', 'Roster', date '1994-02-01', '9283747');
select pg_temp.acct(:'LEGAL_ADMIN', 'Legal', 'Admin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'LEGAL_ADMIN';
select pg_temp.as_user(:'LEGAL_PLAYER');
select public.confirm_my_profile('{"legal_name": "  Legal Example  "}');
select pg_temp.chk('legal name is trimmed, optional, and included in the owner profile and export',
  public.my_profile() ->> 'legal_name' = 'Legal Example'
  and public.my_data() #>> '{profile,legal_name}' = 'Legal Example');
select pg_temp.fails('legal name is limited to 120 characters',
  $$select public.confirm_my_profile(jsonb_build_object('legal_name', repeat('a', 121)))$$, '120 characters');
select pg_temp.fails('the roster table cannot expose the legal name to an authenticated reader',
  'select legal_name from public.profiles', 'permission denied');
select pg_temp.fails('the roster table cannot expose the legal name to a visitor',
  'select legal_name from public.profiles', 'permission denied', 'anon');
select pg_temp.fails('an ordinary member cannot read the private staff directory',
  'select legal_name from public.coach_members()', 'Coaches only');

select pg_temp.as_user(:'LEGAL_ADMIN');
select pg_temp.chk('the admin membership directory reads the legal name while keeping the chosen name',
  (select legal_name = 'Legal Example' and first_name = 'Chosen' from public.coach_members()
    where id = :'LEGAL_PLAYER'));
update public.profiles set usaw_number = null where id = :'LEGAL_PLAYER';
select (public.coach_usawp_stage('legal.csv', '[
  {"First Name":"Legal","Last Name":"Example","Date of Birth":"02/01/1994",
   "Individual Membership Memb No.":"9283746","Individual Membership Exp Date":"12/31/2039"}
]') #>> '{run,id}') as legal_run \gset
select pg_temp.chk('the import matches legal name with birthday, retaining the chosen name as the candidate label',
  public.coach_usawp_preview(:'legal_run') #>> '{fill,0,candidates,0,name}' = 'Chosen Roster'
  and public.coach_usawp_preview(:'legal_run') #>> '{fill,0,candidates,0,legal_name_match}' = 'true');
select public.coach_usawp_apply(:'legal_run');
select pg_temp.chk('the import leaves roster names alone',
  (select first_name = 'Chosen' and last_name = 'Roster' from public.profiles where id = :'LEGAL_PLAYER'));
select public.close_account(:'LEGAL_PLAYER');
select pg_temp.chk('close_account wipes the legal name',
  (select legal_name is null from public.profiles where id = :'LEGAL_PLAYER'));
rollback;

-- Feature switches (Wave 6, PR 17): admins only, known keys only, logged, and enforced where the feature is used.
begin;
\set FS_PLAYER f5170000-0000-0000-0000-000000000001
\set FS_ADMIN f5170000-0000-0000-0000-000000000002
\set FS_COACH f5170000-0000-0000-0000-000000000003
select pg_temp.acct(:'FS_PLAYER', 'Flag', 'Player', date '1994-02-01');
select pg_temp.acct(:'FS_ADMIN', 'Flag', 'Admin', date '1990-01-01');
select pg_temp.acct(:'FS_COACH', 'Flag', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'FS_ADMIN';
update public.profiles set role = 'coach' where id = :'FS_COACH';
insert into public.tiers (name) values ('Switch test');
select id as fs_tier from public.tiers where name = 'Switch test' \gset
insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents,
  eligibility, eligible_tiers)
values ('Pool', 'Old tier event', 'event', now() + interval '9 days', now() + interval '9 days 2 hours', now(),
  now() + interval '9 days', 0, 'tiers', array[:'fs_tier'::uuid]) returning id as fs_old \gset
insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents)
values ('Pool', 'Open event', 'event', now() + interval '10 days', now() + interval '10 days 2 hours', now(),
  now() + interval '10 days', 0) returning id as fs_open \gset

update public.settings set features = default;
select set_config('tsunami.feature_switch', '', false);
select pg_temp.chk('features: nothing is stored to begin with, and player tiers start off',
  (select features = '{}'::jsonb from public.settings) and not public.feature_enabled('tiers'));
select pg_temp.fails('features: an unknown key is an error, not off', 'select public.feature_enabled(''teirs'')',
  'Unknown feature: teirs', 'postgres');
select pg_temp.fails('features: ...and so is no key', 'select public.feature_enabled(null)', 'Unknown feature',
  'postgres');
select pg_temp.fails('features: visitors cannot change them', 'select public.coach_set_features(''{"tiers": true}'')',
  'permission denied', 'anon');
select pg_temp.as_user(:'FS_PLAYER');
select pg_temp.fails('features: players cannot change them', 'select public.coach_set_features(''{"tiers": true}'')',
  'Admins only');
select pg_temp.as_user(:'FS_COACH');
select pg_temp.fails('features: coaches who are not admins cannot either',
  'select public.coach_set_features(''{"tiers": true}'')', 'Admins only');

select pg_temp.as_user(:'FS_ADMIN');
select pg_temp.fails('features: an unknown key is refused', 'select public.coach_set_features(''{"nope": true}'')',
  'Unknown feature: nope');
select pg_temp.fails('features: a value that is not on or off is refused',
  'select public.coach_set_features(''{"tiers": "yes"}'')', 'either on or off');
select pg_temp.fails('features: ...null included', 'select public.coach_set_features(''{"tiers": null}'')',
  'either on or off');
select pg_temp.fails('features: a list is refused', 'select public.coach_set_features(''["tiers"]'')',
  'Choose a feature');
select pg_temp.fails('features: an admin cannot write the column directly',
  'update public.settings set features = ''{"tiers": true}'' where id = 1', 'Use Features in Club tools');
set role authenticated;
update public.settings set drop_in_cents = drop_in_cents where id = 1;
reset role;

-- Off: no new tier changes, and what was set earlier still works.
select pg_temp.fails('tiers off: a player cannot be put on a tier',
  format('select public.coach_set_tier(%L, %L, null, %L)', :'FS_PLAYER', :'fs_tier', ''), 'Player tiers are off');
select pg_temp.fails('tiers off: no new tier', 'insert into public.tiers (name) values (''Late'')',
  'Player tiers are off');
select pg_temp.fails('tiers off: no tier edits',
  format('update public.tiers set sort = 9 where id = %L', :'fs_tier'), 'Player tiers are off');
select pg_temp.fails('tiers off: no tier deleted', format('delete from public.tiers where id = %L', :'fs_tier'),
  'Player tiers are off');
select pg_temp.fails('tiers off: an open event cannot be limited to tiers',
  format('update public.practices set eligibility = %L, eligible_tiers = array[%L::uuid] where id = %L',
    'tiers', :'fs_tier', :'fs_open'), 'Player tiers are off');
select pg_temp.fails('tiers off: no new event for tiers', format(
  'insert into public.practices (title, name, kind, starts_at, ends_at, opens_at, cancel_by, fee_cents, '
  'eligibility, eligible_tiers) values (''Pool'', ''New'', ''event'', now() + interval ''9 days'', '
  'now() + interval ''10 days'', now(), now(), 0, ''tiers'', array[%L::uuid])', :'fs_tier'), 'Player tiers are off');
set role authenticated;
update public.practices set eligibility = 'tiers', note = 'Bring caps' where id = :'fs_old';
reset role;
select pg_temp.chk('tiers off: an event limited earlier can still be edited, and stays limited',
  (select note = 'Bring caps' and eligibility = 'tiers' and eligible_tiers = array[:'fs_tier'::uuid]
     from public.practices where id = :'fs_old'));
select public.coach_set_blocked(:'FS_PLAYER', true, 'Test');
select pg_temp.chk('tiers off: blocking a player still works', not (public.tier_of(:'FS_PLAYER')).can_sign_up);
select public.coach_set_blocked(:'FS_PLAYER', false, '');

-- On, then off again.
select pg_temp.chk('features: an admin turns one on and gets every switch back',
  public.coach_set_features('{"tiers": true}') = public.feature_defaults() || '{"tiers": true}');
select pg_temp.chk('features: it is on, and logged', public.feature_enabled('tiers')
  and exists (select 1 from public.activity_log where action = 'feature' and actor = :'FS_ADMIN'::uuid
    and summary = 'Turned on tiers'));
select public.coach_set_features('{"tiers": true}');
select pg_temp.chk('features: turning on what is already on is not logged again',
  (select count(*) = 1 from public.activity_log where action = 'feature' and actor = :'FS_ADMIN'::uuid));
select pg_temp.fails('features: the guard is back after a change',
  'update public.settings set features = ''{}'' where id = 1', 'Use Features in Club tools');
select public.coach_set_tier(:'FS_PLAYER', :'fs_tier', null, '');
set role authenticated;
insert into public.tiers (name) values ('While on');
update public.practices set eligibility = 'tiers', eligible_tiers = array[:'fs_tier'::uuid] where id = :'fs_open';
reset role;
select public.coach_set_features('{"tiers": false}');
select pg_temp.chk('features: turning it off keeps the tiers, who is on them and the events they limit',
  not public.feature_enabled('tiers') and exists (select 1 from public.tiers where name = 'While on')
  and (public.tier_of(:'FS_PLAYER')).name = 'Switch test'
  and (select eligibility = 'tiers' from public.practices where id = :'fs_open')
  and exists (select 1 from public.activity_log where summary = 'Turned off tiers' and actor = :'FS_ADMIN'::uuid));
rollback;

-- Safety and money (Wave 6, PR 18): the new-player drop-in limit, setup, the optional pledge and reasons for aid.
begin;
\set SM_NEW f5180000-0000-0000-0000-000000000001
\set SM_OLD f5180000-0000-0000-0000-000000000002
\set SM_TU f5180000-0000-0000-0000-000000000003
\set SM_ADMIN f5180000-0000-0000-0000-000000000004
\set SM_COACH f5180000-0000-0000-0000-000000000005
select pg_temp.acct(:'SM_NEW', 'Nova', 'New', date '1994-02-01');
select pg_temp.acct(:'SM_OLD', 'Otto', 'Old', date '1994-02-01');
select pg_temp.acct(:'SM_TU', 'Tully', 'Teamup', date '1994-02-01');
select pg_temp.acct(:'SM_ADMIN', 'Safety', 'Admin', date '1990-01-01');
select pg_temp.acct(:'SM_COACH', 'Safety', 'Coach', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'SM_ADMIN';
update public.profiles set role = 'coach' where id = :'SM_COACH';
update public.profiles set phone = '4155550100', usaw_number = '1234567', usaw_expires = '2099-01-01', gender = 'x',
  emergency_name = 'E', emergency_relationship = 'Friend', emergency_phone = '4155550101', address_line1 = '1 A St',
  city = 'SF', region = 'CA', postcode = '94110', country = 'United States', profile_confirmed_at = now()
  where id::text like 'f5180000%';
insert into public.agreement_acceptances (user_id, agreement_id)
  select p.id, a.id from public.profiles p cross join public.current_agreements a where p.id::text like 'f5180000%'
  on conflict do nothing;
insert into teamup.customers (name, email, fingerprint, linked_user)
  values ('Tully Teamup', 'tully-sm@example.com', 'tully-sm', :'SM_TU'),
    ('Otto Old', 'otto-sm@example.com', 'otto-sm', :'SM_OLD');
insert into teamup.attendances (email, starts_at, class_type, status)
  values ('otto-sm@example.com', '2026-06-02 18:45-07', 'Practice', 'attended');
create temp table sm_practice as
  with added as (
    insert into public.practices (title, kind, name, starts_at, ends_at, opens_at, cancel_by, fee_cents, field_cap)
    select 'Limit pool', case when n = 6 then 'olympic_club' else 'practice' end, '',
      now() + make_interval(days => n + 1), now() + make_interval(days => n + 1, hours => 2), now() - interval '1 day',
      now() + make_interval(days => n + 1), 1500, case when n = 3 then 0 else 10 end
    from generate_series(1, 6) n returning id, starts_at)
  select id, row_number() over (order by starts_at)::int as n from added;
grant select on sm_practice to authenticated;
create function pg_temp.sm(p_n int) returns uuid language sql as $$ select id from sm_practice where n = p_n $$;
grant execute on function pg_temp.sm(int) to authenticated;
select pg_temp.chk('new players: no TeamUp account, or a TeamUp account and no practice yet',
  public.dropin_exempt(:'SM_NEW') is null and public.dropin_exempt(:'SM_TU') is null);
select pg_temp.chk('new players: a TeamUp player who came before the start day is not one',
  public.dropin_exempt(:'SM_OLD') = 'returning');
savepoint sm_start;
insert into teamup.attendances (email, starts_at, class_type, status) values
  ('tully-sm@example.com', '2026-11-03 18:45-08', 'Practice', 'no show'),
  ('tully-sm@example.com', '2026-12-01 23:30-08', 'Practice', 'attended');
update public.settings set new_player_from = '2026-12-02' where id = 1;
select pg_temp.chk('new players: a no-show is not a first practice, and days are San Francisco days',
  public.first_practice_at(:'SM_TU') = '2026-12-01 23:30-08' and public.dropin_exempt(:'SM_TU') = 'returning');
update public.settings set new_player_from = '2026-06-02' where id = 1;
select pg_temp.chk('new players: a first practice on the start day makes someone new',
  public.dropin_exempt(:'SM_OLD') is null);
rollback to savepoint sm_start;

-- Off, as it starts: no limit, and no exceptions to manage.
select pg_temp.chk('drop-in limit: off to begin with, and the two notes on',
  not public.feature_enabled('new_player_dropin_cap')
  and public.feature_enabled('incident_reporting') and public.feature_enabled('financial_aid_signpost'));
select pg_temp.as_user(:'SM_ADMIN');
select public.coach_set_new_player(:'SM_NEW', true);
select pg_temp.chk('new players: an admin can decide while the limit is off',
  public.coach_member_standing(:'SM_NEW') -> 'dropins'
    = '{"on": false, "used": 0, "limit": 3, "exempt": null, "set": true}');
select public.coach_set_new_player(:'SM_NEW', null);
select pg_temp.as_user(:'SM_NEW');
select public.claim_spot(pg_temp.sm(1), 'field');
select pg_temp.chk('drop-in limit: off, prices say nothing about it',
  public.my_price(pg_temp.sm(2)) -> 'dropins' = 'null'::jsonb);
select pg_temp.as_user(:'SM_ADMIN');
select public.coach_set_features('{"new_player_dropin_cap": true}');

-- On: a held spot and a waitlist place both count.
select pg_temp.as_user(:'SM_NEW');
select public.claim_spot(pg_temp.sm(2), 'field');
select pg_temp.chk('drop-in limit: the price says how many are used',
  public.my_price(pg_temp.sm(4)) -> 'dropins' = '{"used": 2, "limit": 3}');
select public.claim_spot(pg_temp.sm(3), 'field');
select pg_temp.chk('drop-in limit: the third is on a waitlist',
  (select status = 'waitlist' from public.signups where user_id = :'SM_NEW' and practice_id = pg_temp.sm(3)));
select pg_temp.fails('drop-in limit: a fourth is refused', 'select public.claim_spot(pg_temp.sm(4), ''field'')',
  'New players can book 3 drop-in practices');
select pg_temp.chk('drop-in limit: the practice card says why',
  public.my_price(pg_temp.sm(4)) ->> 'problem' like 'New players can book 3 drop-in practices%Account page.');
select pg_temp.chk('drop-in limit: Olympic Club is not a drop-in practice',
  public.my_price(pg_temp.sm(6)) ->> 'problem' is null and public.my_price(pg_temp.sm(6)) -> 'dropins' = 'null');
select public.cancel_signup_db((select id from public.signups where user_id = :'SM_NEW'
  and practice_id = pg_temp.sm(3)), :'SM_NEW');
select pg_temp.chk('drop-in limit: leaving a waitlist gives that one back',
  public.my_price(pg_temp.sm(4)) ->> 'problem' is null);
select public.claim_spot(pg_temp.sm(4), 'field');
update public.signups set hold_expires_at = now() - interval '1 minute'
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a hold that ran out no longer counts', public.dropins_used(:'SM_NEW') = 2);
update public.signups set status = 'confirmed', hold_expires_at = null, paid_via = 'stripe'
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a paid one counts', public.dropins_used(:'SM_NEW') = 3);
update public.signups set paid_via = 'free' where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: one a coach made free does not', public.dropins_used(:'SM_NEW') = 2);
update public.signups set paid_via = null, owed_since = now()
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);
select pg_temp.chk('drop-in limit: a walk-in who still owes counts', public.dropins_used(:'SM_NEW') = 3);
update public.signups set paid_via = 'stripe', owed_since = null
  where user_id = :'SM_NEW' and practice_id = pg_temp.sm(4);

-- Ways past it: an invite for one practice, a credit, a membership, or an admin.
insert into public.invites (practice_id, user_id) values (pg_temp.sm(5), :'SM_NEW');
select pg_temp.chk('drop-in limit: an invite gets past it for that practice',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null and public.join_problem(:'SM_NEW', pg_temp.sm(3)) is not null);
delete from public.invites where user_id = :'SM_NEW';
insert into public.credits (user_id, kinds, granted) values (:'SM_NEW', '{practice}', 1);
select pg_temp.chk('drop-in limit: a credit is not a drop-in', public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
delete from public.credits where user_id = :'SM_NEW';
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'SM_NEW', 'membership', 'Monthly', 6000, 'pi_sm_member');
select pg_temp.chk('drop-in limit: someone who has paid for a membership is past it',
  public.dropin_exempt(:'SM_NEW') = 'member' and public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
update public.payments set user_id = :'SM_OLD' where stripe_id = 'pi_sm_member';
select pg_temp.chk('drop-in limit: staff have none, and without a membership a new player has it again',
  public.dropin_exempt(:'SM_COACH') = 'staff' and public.dropin_exempt(:'SM_NEW') is null);
select pg_temp.as_user(:'SM_NEW');
select pg_temp.fails('new players: a player cannot decide it',
  format('select public.coach_set_new_player(%L, false)', :'SM_NEW'), 'Admins only');
select pg_temp.fails('drop-in limit: ...or write the column',
  'update public.profiles set new_player = false', 'permission denied');
select pg_temp.fails('safety: a player cannot read where a member stands',
  format('select public.coach_member_standing(%L)', :'SM_NEW'), 'Admins only');
select pg_temp.as_user(:'SM_COACH');
select pg_temp.fails('new players: a coach who is not an admin cannot decide it',
  format('select public.coach_set_new_player(%L, false)', :'SM_NEW'), 'Admins only');
select pg_temp.as_user(:'SM_ADMIN');
select pg_temp.chk('safety: an admin sees where a new player stands',
  public.coach_member_standing(:'SM_NEW') -> 'dropins'
    = '{"on": true, "used": 3, "limit": 3, "exempt": null, "set": null}');
select public.coach_set_new_player(:'SM_NEW', false);
select pg_temp.chk('new players: an admin says someone is not one, and that is logged',
  public.dropin_exempt(:'SM_NEW') = 'lifted');
select pg_temp.chk('new players: ...so they can book past the limit',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null and exists (select 1 from public.activity_log
    where action = 'new_player' and actor = :'SM_ADMIN' and subject_user = :'SM_NEW'));
select public.coach_set_new_player(:'SM_OLD', true);
select pg_temp.chk('new players: an admin can also say a returning player is new',
  public.dropin_exempt(:'SM_OLD') is null);
select public.coach_set_new_player(:'SM_OLD', null);
select public.coach_set_new_player(:'SM_NEW', null);
select pg_temp.chk('new players: automatic again, as before',
  public.dropin_exempt(:'SM_NEW') is null and public.dropin_exempt(:'SM_OLD') is not null);
select pg_temp.fails('drop-in limit: an unknown player is refused',
  'select public.coach_set_new_player(gen_random_uuid(), true)', 'No such player');

-- Setup: https links and plain addresses only, and every change is logged.
select set_config('app.actor', '', true);   -- left by cancel_signup_db above
set role authenticated;
update public.settings set incident_report_url = 'https://forms.example.com/report',
  financial_aid_email = 'aid@example.com', new_player_dropins = 4 where id = 1;
reset role;
select pg_temp.chk('safety: changing the report form, aid address or limit is logged',
  (select summary like '%financial aid email%incident report form%new-player drop-in limit 3 → 4'
    from public.activity_log where actor = :'SM_ADMIN' and action = 'settings' order by id desc limit 1));
select pg_temp.chk('drop-in limit: a higher limit counts at once',
  public.join_problem(:'SM_NEW', pg_temp.sm(5)) is null);
select pg_temp.fails('safety: the report form must be an https link',
  'update public.settings set incident_report_url = ''javascript:alert(1)'' where id = 1', 'incident_report_url_check');
select pg_temp.fails('safety: the aid address must be an email address',
  'update public.settings set financial_aid_email = ''a@b.co?cc=x@y.co'' where id = 1', 'financial_aid_email_check');

-- The pledge is optional.
select public.coach_publish_agreement('team_culture_pledge', '', 'Look out for each other.', null);
select pg_temp.chk('safety: the culture pledge is published and nobody needs it to sign up',
  (select title = 'Team culture pledge' from public.current_agreements where kind = 'team_culture_pledge')
  and public.missing_agreement(:'SM_NEW') is null);

-- Reasons, and the treasurer's report by reason.
select public.coach_set_complimentary(:'SM_OLD', true, 'Fall term', 'scholarship');
select pg_temp.chk('grants: Complimentary keeps its reason',
  public.coach_member_standing(:'SM_OLD') ->> 'comp_reason' = 'scholarship');
select public.coach_set_complimentary(:'SM_OLD', true, 'Spring term');
select pg_temp.chk('grants: editing the note without a reason keeps the reason',
  public.coach_member_standing(:'SM_OLD') ->> 'comp_reason' = 'scholarship');
select pg_temp.fails('grants: an unknown reason is refused',
  format('select public.coach_set_complimentary(%L, true, null, %L)', :'SM_OLD', 'friend'), 'grant_reason_check');
select (public.coach_grant_credits(:'SM_TU', '{practice}', 1, null, '', 'coach')).id as sm_credit \gset
select public.coach_save_discount_code(null, 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}', true,
  '', 'board_50') as sm_code \gset
select public.coach_save_discount_code(:'sm_code', 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}',
  true, 'Edited');
select pg_temp.chk('grants: editing a code from an older page keeps its reason',
  (select grant_reason = 'board_50' and note = 'Edited' from public.coach_discount_codes() where id = :'sm_code'));
select public.coach_save_discount_code(:'sm_code', 'BOARDSM', 50, public.pacific_today() - 30, null, null, true, '{}',
  true, '', '');
select pg_temp.chk('grants: a reason can be cleared',
  (select grant_reason is null from public.discount_codes where id = :'sm_code'));
update public.discount_codes set grant_reason = 'board_50' where id = :'sm_code';
insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by, fee_cents)
  values ('Limit pool', '2001-03-06 19:00-08', '2001-03-06 21:00-08', '2001-03-01', '2001-03-06', 1500)
  returning id as sm_past \gset
insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, discount_code_id)
values (:'sm_past', :'SM_OLD', 'field', 'confirmed', 'comp', 0, null, null),
  (:'sm_past', :'SM_TU', 'field', 'confirmed', 'credit', 0, :'sm_credit', null),
  (:'sm_past', :'SM_NEW', 'field', 'confirmed', 'stripe', 750, null, :'sm_code');
insert into public.discount_uses (code_id, user_id, ref, amount_off_cents, created_at)
  values (:'sm_code', :'SM_NEW', 'sm-use', 3000, '2001-03-31 23:30-08');
select pg_temp.chk('grants: the report adds up each kind of aid by reason',
  (select jsonb_agg(to_jsonb(g)) from public.admin_grants_by_reason('2001-03-01', '2001-03-31') g) = '[
    {"reason": "scholarship", "source": "complimentary", "players": 1, "uses": 1, "value_cents": 1500},
    {"reason": "board_50", "source": "membership_discounts", "players": 1, "uses": 1, "value_cents": 3000},
    {"reason": "board_50", "source": "practice_discounts", "players": 1, "uses": 1, "value_cents": 750},
    {"reason": "coach", "source": "credits", "players": 1, "uses": 1, "value_cents": 1500}]'::jsonb);
select pg_temp.as_user(:'SM_COACH');
select pg_temp.fails('grants: only admins read the report',
  'select * from public.admin_grants_by_reason(''2001-03-01'', ''2001-03-31'')', 'Admins only');
rollback;
