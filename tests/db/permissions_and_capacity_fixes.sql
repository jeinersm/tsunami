-- ---- 017: security hardening ------------------------------------------------
reset role;
-- New functions start closed, and players can run exactly the functions meant for them.
select pg_temp.chk('017/024/026/029/030/034: signed-in users can run exactly these TeamUp and app database functions',
  (select array_agg(p.proname::text order by p.proname collate "C") from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute'))
  = array[
    'accept_agreement', 'checkout_status', 'claim_held_spot', 'claim_spot', 'clear_my_discount_code',
      'coach_account_credit',
    'coach_activity', 'coach_add_player', 'coach_add_practices', 'coach_attendance_sessions', 'coach_attendance_slots',
    'coach_attendance_weeks', 'coach_birthdays', 'coach_cancel_staff_invite', 'coach_change_account_credit',
      'coach_credit_balances', 'coach_discount_codes',
    'coach_edit_agreement', 'coach_edit_practices', 'coach_end_pause', 'coach_failed_payments', 'coach_grant_credits',
    'coach_invite', 'coach_invite_staff', 'coach_mark_paid', 'coach_member_credits', 'coach_member_history',
      'coach_member_note',
    'coach_members', 'coach_money_checks', 'coach_money_lines', 'coach_money_report', 'coach_owed',
    'coach_pack_refund_quote', 'coach_pauses', 'coach_problems', 'coach_publish_agreement', 'coach_refund_as_credit',
    'coach_refund_pack_as_credit', 'coach_refunds_due', 'coach_renewals', 'coach_review_money_problem',
      'coach_revoke_credits', 'coach_save_discount_code',
    'coach_save_pause', 'coach_set_blocked', 'coach_set_complimentary', 'coach_set_no_show', 'coach_set_role',
    'coach_set_staff_note', 'coach_set_tier', 'coach_staff_invites', 'coach_teamup_duplicates', 'coach_teamup_history',
      'coach_teamup_import',
    'coach_teamup_import_begin', 'coach_teamup_import_chunk', 'coach_teamup_import_fail', 'coach_teamup_import_publish',
    'coach_teamup_link', 'coach_teamup_match_registrations', 'coach_teamup_merge', 'coach_teamup_not_same',
      'coach_teamup_people',
    'coach_teamup_set_email', 'coach_teamup_summary', 'coach_teamup_sync', 'coach_teamup_unlink', 'coach_usaw_warnings',
    'coach_waive_owed', 'confirm_my_profile', 'is_admin', 'is_coach', 'is_staff',
    'my_account_closing', 'my_account_credit', 'my_cancellation_quote', 'my_data', 'my_discount_code', 'my_history',
    'my_membership', 'my_membership_terms', 'my_owed', 'my_pack', 'my_price',
    'my_prices', 'my_teamup_history', 'public_schedule', 'remove_push_subscription', 'save_push_subscription',
    'self_check_in', 'set_card_charge_ok', 'set_my_discount_code', 'staff_check_in', 'staff_checkin_code',
    'staff_find_players', 'staff_roster', 'staff_set_teams', 'switch_role']);
select pg_temp.chk('017/029: signed-out visitors can run exactly one database function, the schedule with counts only',
  (select array_agg(p.proname::text) from pg_proc p where p.pronamespace = 'public'::regnamespace
    and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_schedule']);
create function public.zz_added_later() returns int language sql as $$ select 1 $$;
select pg_temp.chk('017: a function added by a later migration is closed to players and visitors until it is granted',
  not has_function_privilege('authenticated', 'public.zz_added_later()', 'execute')
  and not has_function_privilege('anon', 'public.zz_added_later()', 'execute'));
drop function public.zz_added_later();

-- Players may accept the current agreement, but cannot forge acceptance via the legacy profile timestamp.
insert into auth.users (id, email, raw_user_meta_data)
  values ('07000000-0000-0000-0000-0000000000f3', 'consent.test@x.com', '{"full_name":"Connie Test"}');
select pg_temp.chk('018: players cannot update the legacy consent timestamp directly',
  not has_column_privilege('authenticated', 'public.profiles', 'code_of_conduct_at', 'UPDATE'));
select pg_temp.as_user('07000000-0000-0000-0000-0000000000f3');
select pg_temp.fails('018: direct consent timestamp update is denied',
  'update public.profiles set code_of_conduct_at = now() where id = auth.uid()', 'permission denied');
set role authenticated;
select public.accept_agreement((select id from public.current_agreements where kind = 'code_of_conduct'));
reset role;
select pg_temp.chk('018: versioned acceptance remains available and records consent',
  exists (select 1 from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f3'
          and agreement_id = (select id from public.current_agreements where kind = 'code_of_conduct'))
  and (select code_of_conduct_at is not null from public.profiles where id = '07000000-0000-0000-0000-0000000000f3'));

-- Coaches need two-step sign-in (aal2).
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.chk('017: a coach signed in with only a password is not a coach yet', not public.is_coach());
set role authenticated;
select pg_temp.chk('...sees only their own profile, like a player', (select count(*) = 1 from public.profiles));
select pg_temp.chk('...and only their own signups', (select coalesce(bool_and(user_id = auth.uid()),
  true) from public.signups));
reset role;
select pg_temp.fails('...cannot run coach functions', 'select public.coach_set_no_show(gen_random_uuid(), true)',
  'Coaches and admins only');
select pg_temp.fails('...cannot make anyone a coach', 'select public.coach_set_role(''erin@x.com'', ''coach'')',
  'Admins only');
select pg_temp.fails('...cannot add practices',
  'insert into public.practices (title, starts_at, ends_at, opens_at, cancel_by) values (''x'', now(), now() +'
      ' interval ''1 hour'', now(), now())', 'row-level security');
select set_config('request.jwt.claims', jsonb_build_object('sub', 'd0000000-0000-0000-0000-00000000000d')::text, false);
select pg_temp.chk('017: a token without a two-step level does not count as a coach', not public.is_coach());
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d', 'aal2');
select pg_temp.chk('017: after two-step sign-in the coach is a coach again', public.is_coach());
set role authenticated;
select pg_temp.chk('...and sees every profile', (select count(*) > 1 from public.profiles));
reset role;

-- Making someone a coach needs a confirmed email; the only coach cannot be demoted.
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  values ('07000000-0000-0000-0000-0000000000f1', 'future.coach@x.com', '{"full_name":"Fay Future"}', null);
select pg_temp.fails('017: an account whose email is not confirmed cannot be made a coach',
  'select public.coach_set_role(''Future.Coach@x.com'', ''admin'')', 'No confirmed account');
select pg_temp.chk('...it stays a player',
  (select role = 'player' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));
update auth.users set email_confirmed_at = now() where id = '07000000-0000-0000-0000-0000000000f1';
set role authenticated;
select public.coach_set_role('Future.Coach@x.com', 'admin');
reset role;
select pg_temp.chk('...once the email is confirmed, an admin can promote it',
  (select role = 'admin' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));
create temp table coaches_before as select id from public.profiles where role = 'admin';
update public.profiles set role = 'player' where role = 'admin' and id <> 'd0000000-0000-0000-0000-00000000000d';
select pg_temp.fails('017/020: the only admin cannot be demoted',
  'select public.coach_set_role(''dave@x.com'', ''player'')', 'only admin');
select pg_temp.fails('...not even to coach', 'select public.coach_set_role(''dave@x.com'', ''coach'')', 'only admin');
update public.profiles set role = 'admin' where id in (select id from coaches_before);
set role authenticated;
select public.coach_set_role('future.coach@x.com', 'player');
reset role;
select pg_temp.chk('...with another admin around, an admin can be demoted',
  (select role = 'player' from public.profiles where id = '07000000-0000-0000-0000-0000000000f1'));

-- Payment and agreement records are kept.
select pg_temp.fails('017: an account with payments cannot be deleted',
  'delete from auth.users where id = ''a0000000-0000-0000-0000-00000000000a''', 'payment or agreement records',
    'postgres');
select pg_temp.fails('017: an account that accepted an agreement cannot be deleted either',
  'delete from auth.users where id = ' || quote_literal('07000000-0000-0000-0000-0000000000f1'),
    'payment or agreement records', 'postgres');
select pg_temp.chk('...both accounts and their records are still there',
  exists (select 1 from public.payments where user_id = 'a0000000-0000-0000-0000-00000000000a')
  and exists (select 1 from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f1'));
insert into auth.users (id, email) values ('07000000-0000-0000-0000-0000000000f2', 'never.used@x.com');
delete from public.agreement_acceptances where user_id = '07000000-0000-0000-0000-0000000000f2';
delete from auth.users where id = '07000000-0000-0000-0000-0000000000f2';
select pg_temp.chk('017: an account with no payments or agreements can still be deleted',
  not exists (select 1 from public.profiles where id = '07000000-0000-0000-0000-0000000000f2'));

-- A practice with TeamUp registrations cannot be deleted, and cancelling goes through Cancel (refunds).
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('07000000-0000-0000-0000-0000000000a1', 'MLK Pool', now() + interval '20 days', now() + interval '20 days 2 hours',
   now() + interval '13 days', now() + interval '19 days'),
 ('07000000-0000-0000-0000-0000000000a2', 'MLK Pool', now() + interval '21 days', now() + interval '21 days 2 hours',
   now() + interval '14 days', now() + interval '20 days');
insert into teamup.attendances (email, status, practice_id, role)
  values ('reg@example.com', 'registered', '07000000-0000-0000-0000-0000000000a2', 'field');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.fails('017: a practice someone registered for in TeamUp cannot be deleted',
  'delete from public.practices where id = ''07000000-0000-0000-0000-0000000000a2''', 'cannot be deleted');
set role authenticated;
delete from public.practices where id = '07000000-0000-0000-0000-0000000000a1';
reset role;
select pg_temp.chk('...a practice nobody joined can still be deleted',
  not exists (select 1 from public.practices where id = '07000000-0000-0000-0000-0000000000a1'));
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
 ('07000000-0000-0000-0000-0000000000a3', 'MLK Pool', now() + interval '22 days', now() + interval '22 days 2 hours',
   now() + interval '15 days', now() + interval '21 days');
select pg_temp.fails('017: a coach cannot cancel a practice straight through the API (that would skip refunds)',
  'update public.practices set cancelled = true where id = ''07000000-0000-0000-0000-0000000000a3''',
    'Use Cancel in Coach tools');
select public.cancel_practice_db('07000000-0000-0000-0000-0000000000a3', 'd0000000-0000-0000-0000-00000000000d');
select pg_temp.chk('...Cancel in Coach tools (cancel_practice_db) still cancels it',
  (select cancelled from public.practices where id = '07000000-0000-0000-0000-0000000000a3'));
set role authenticated;
update public.practices set cancelled = false where id = '07000000-0000-0000-0000-0000000000a3';
reset role;
select pg_temp.chk('...and a coach can still reopen it',
  (select not cancelled from public.practices where id = '07000000-0000-0000-0000-0000000000a3'));

-- Agreement links must be https://.
select id as ag from public.current_agreements where kind = 'usa_water_polo' \gset
select pg_temp.fails('017: an agreement link cannot be a javascript: address',
  'update public.agreements set url = ''javascript:alert(1)'' where id = ' || quote_literal(:'ag'), 'https://',
    'postgres');
select pg_temp.fails('...or a plain http:// address',
  'update public.agreements set url = ''http://example.org/rules'' where id = ' || quote_literal(:'ag'), 'https://',
    'postgres');
update public.agreements set url = '  https://example.org/rules  ' where id = :'ag';
select pg_temp.chk('...an https:// link is kept (trimmed)',
  (select url = 'https://example.org/rules' from public.agreements where id = :'ag'));
update public.agreements set url = '' where id = :'ag';
select pg_temp.chk('...and clearing the link stores no link',
  (select url is null from public.agreements where id = :'ag'));

-- ---- 019: the capacity fixes take effect in the functions that run ----------------------------------------------
-- (The behaviour is checked near the top: switching waitlist lists keeps the queue order, and a coach cannot mark a
-- waitlisted player paid on a full list. Taking turns can only be seen with two connections at once; these check that
-- the functions that hand out a membership practice take the turn first.)
select pg_temp.chk('019: signing up takes its turn per member and month before counting membership practices',
  position('public.lock_membership_bucket(' in pg_get_functiondef('public.claim_spot(uuid, text)'::regprocedure))
    between 1 and position('public.pricing_for(' in pg_get_functiondef('public.claim_spot(uuid, text)'::regprocedure)));
select pg_temp.chk('...and so does an automatic waitlist promotion',
  position('public.lock_membership_bucket(' in pg_get_functiondef('public.promote_waitlist(uuid)'::regprocedure))
    between 1 and position('public.pricing_for(' in pg_get_functiondef('public.promote_waitlist(uuid)'::regprocedure)));
select pg_temp.chk('...and players cannot call the turn-taking function directly',
  not has_function_privilege('authenticated', 'public.lock_membership_bucket(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.lock_membership_bucket(uuid, timestamptz)', 'execute'));
