-- ---- A free practice for people coming back (20270104020000) ----
\i supabase/migrations/20270104020000_free_practice_back.sql
begin;
\set FB_P 'fb000000-0000-0000-0000-000000000001'
\set FB_TU 'fb000000-0000-0000-0000-000000000002'
\set FB_NEW 'fb000000-0000-0000-0000-000000000003'
\set FB_ADMIN 'fb000000-0000-0000-0000-000000000004'
\set FB_OLD 'fb000000-0000-0000-0000-000000000011'
\set FB_NEXT 'fb000000-0000-0000-0000-000000000012'
select pg_temp.acct(:'FB_P', 'Bea', 'Back', date '1990-01-01');
select pg_temp.acct(:'FB_TU', 'Tam', 'Teamup', date '1990-01-01');
select pg_temp.acct(:'FB_NEW', 'Nia', 'New', date '1990-01-01');
select pg_temp.acct(:'FB_ADMIN', 'Abe', 'Admin', date '1990-01-01');
update public.profiles set usaw_number = '1234567' where id = :'FB_P';
insert into public.agreement_acceptances (user_id, agreement_id)
  select :'FB_P', id from public.current_agreements on conflict do nothing;
update public.profiles set role = 'admin' where id = :'FB_ADMIN';
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  (:'FB_OLD', 'Back Pool', now() - interval '5 months', now() - interval '5 months' + interval '1 hour', 1500),
  (:'FB_NEXT', 'Back Pool', now() + interval '2 days', now() + interval '50 hours', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via) values
  (:'FB_OLD', :'FB_P', 'field', 'confirmed', 'manual');
insert into teamup.customers (email, name, linked_user) values ('tam-fb@x.com', 'Tam Teamup', :'FB_TU');
insert into teamup.attendances (email, status, starts_at) values
  ('tam-fb@x.com', 'Attended', now() - interval '2 years'), ('tam-fb@x.com', 'No Show', now() - interval '1 month');
create function pg_temp.waiting(p_user uuid) returns boolean language sql as $$
  select public.comeback_last_on(p_user) is not null $$;

select pg_temp.chk('free practice back: off to begin with, for one person once, after six months',
  not public.feature_enabled('comeback_practice') and not pg_temp.waiting(:'FB_TU')
  and (select (comeback_months, comeback_min_practices, comeback_repeat) = (6, 1, 'once') from public.settings));
set role authenticated;
select pg_temp.as_user(:'FB_TU');
select pg_temp.fails('free practice back: nobody can take one while it is off',
  'select public.claim_comeback_practice()', 'off');
select pg_temp.as_user(:'FB_ADMIN');
select public.coach_set_features('{"comeback_practice": true}');
reset role;
select pg_temp.chk('free practice back: TeamUp history counts, a no-show does not, and five months is too soon',
  pg_temp.waiting(:'FB_TU') and not pg_temp.waiting(:'FB_P'));
select pg_temp.chk('free practice back: someone who has never come has nothing to come back to',
  not pg_temp.waiting(:'FB_NEW'));

set role authenticated;
select pg_temp.as_user(:'FB_ADMIN');
update public.settings set comeback_months = 4;
reset role;
select pg_temp.chk('free practice back: an admin sets how long away counts, and the log says so',
  pg_temp.waiting(:'FB_P') and exists (select 1 from public.activity_log where actor = :'FB_ADMIN'
    and summary = 'Changed settings: free practice back, months away 6 → 4'));
update public.settings set comeback_min_practices = 2;
select pg_temp.chk('free practice back: ...and how many practices they had been to', not pg_temp.waiting(:'FB_P'));
update public.settings set comeback_min_practices = 1;
insert into public.memberships (user_id, plan_id, status, source)
  select :'FB_P', id, 'active', 'coach' from public.plans limit 1;
select pg_temp.chk('free practice back: not for someone whose membership covers practices',
  not pg_temp.waiting(:'FB_P'));
delete from public.memberships where user_id = :'FB_P';
update public.profiles set tier_id = (select id from public.tiers where not can_sign_up limit 1) where id = :'FB_P';
select pg_temp.chk('free practice back: not for a blocked player', not pg_temp.waiting(:'FB_P'));
update public.profiles set tier_id = null where id = :'FB_P';

set role authenticated;
select pg_temp.as_user(:'FB_NEW');
select pg_temp.fails('free practice back: the database refuses someone who does not qualify',
  'select public.claim_comeback_practice()', 'no free practice waiting');
select pg_temp.fails('free practice back: the list of who had one is private',
  'select * from public.comeback_practices', 'permission denied');
select pg_temp.fails('free practice back: a player cannot see the totals', 'select public.coach_comeback_summary()',
  'Admins only');
select pg_temp.as_user(:'FB_P');
select pg_temp.chk('free practice back: the card says when they last came', public.my_comeback_practice()
  = ((now() - interval '5 months') at time zone 'America/Los_Angeles')::date);
select public.claim_comeback_practice();
select pg_temp.chk('free practice back: their next practice is covered by a credit that never expires',
  public.my_price(:'FB_NEXT') ->> 'via' = 'credit'
  and (select expires_on is null and granted = 1 and kinds = '{practice}' from public.credits where user_id = :'FB_P'));
select pg_temp.fails('free practice back: a second tap gives nothing', 'select public.claim_comeback_practice()',
  'no free practice waiting');
select (public.claim_spot(:'FB_NEXT', 'field')).id as fb_spot \gset
select pg_temp.chk('free practice back: booking uses it', (select status = 'confirmed' and paid_via = 'credit'
  from public.signups where id = :'fb_spot'));
reset role;
select public.cancel_signup_db(:'fb_spot', :'FB_P', true);
select pg_temp.as_user(:'FB_P');
select pg_temp.chk('free practice back: canceling in time gives it back',
  public.my_price(:'FB_NEXT') ->> 'via' = 'credit');

-- They used it, came once, and have now been away again.
insert into public.practices (id, title, starts_at, ends_at, fee_cents) values
  ('fb000000-0000-0000-0000-000000000013', 'Back Pool', now() - interval '130 days',
    now() - interval '130 days' + interval '1 hour', 1500);
insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
  select 'fb000000-0000-0000-0000-000000000013', :'FB_P', 'field', 'confirmed', 'credit', credit_id
  from public.comeback_practices where user_id = :'FB_P';
update public.comeback_practices set granted_at = now() - interval '140 days' where user_id = :'FB_P';
select pg_temp.chk('free practice back: once per person means once', not pg_temp.waiting(:'FB_P'));
update public.settings set comeback_repeat = 'each_break';
select pg_temp.chk('free practice back: an admin can allow one after each long break', pg_temp.waiting(:'FB_P'));
update public.comeback_practices set granted_at = now() - interval '1 day' where user_id = :'FB_P';
select pg_temp.chk('free practice back: ...but not two for the same break', not pg_temp.waiting(:'FB_P'));

set role authenticated;
select pg_temp.as_user(:'FB_ADMIN');
select pg_temp.chk('free practice back: an admin sees how many were given and used, and what they were worth',
  public.coach_comeback_summary() = '{"given": 1, "used": 1, "value_cents": 1500}');
select pg_temp.chk('free practice back: the Treasurer report counts it under Promotion', exists (
  select 1 from public.admin_grants_by_reason((now() - interval '150 days')::date, now()::date)
  where reason = 'promo' and source = 'credits' and value_cents >= 1500));
select pg_temp.fails('free practice back: at least a month away',
  'update public.settings set comeback_months = 0', 'settings_comeback_months_check');
reset role;
select pg_temp.as_user(null);
rollback;
