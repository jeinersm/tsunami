-- The payment agreement (20270107010000): players agree when they join that Tsunami can charge their saved card for
-- what they come to without signing up. New bookings wait for it, and nobody is charged that way without it.
begin;
\set PY 7b000000-0000-0000-0000-0000000000a1
\set PX 7b000000-0000-0000-0000-0000000000a2
\set PN 7b000000-0000-0000-0000-0000000000b1
\set PM 7b000000-0000-0000-0000-0000000000b2
select pg_temp.acct(:'PY', 'Pay', 'Agreed', null);
select pg_temp.acct(:'PX', 'Pia', 'Admin', null);
update public.profiles set role = 'admin' where id = :'PX';
\set PT 7b000000-0000-0000-0000-0000000000a3
select pg_temp.acct(:'PT', 'Tia', 'Teamup', null);
select id as pay from public.current_agreements where kind = 'payment' \gset
select pg_temp.chk('payment agreement: the text names Tsunami, says how to take it back, and never says coach',
  (select statements[1] like '%Tsunami can charge what I owe to my saved card.%' and body like '%take this back%'
    and (statements::text || body) !~* 'coach' from public.agreements where id = :'pay'));
insert into public.practices (id, title, starts_at, ends_at, opens_at, cancel_by) values
  (:'PN', 'MLK Pool', now() + interval '3 days', now() + interval '3 days 2 hours', now() - interval '1 day',
    now() + interval '2 days'),
  (:'PM', 'MLK Pool', now() + interval '4 days', now() + interval '4 days 2 hours', now() - interval '1 day',
    now() + interval '3 days');
-- A player who has a spot and has to agree before the next one.
insert into public.signups (practice_id, user_id, role, status, paid_via)
  values (:'PN', :'PY', 'field', 'confirmed', 'free');
insert into public.agreement_acceptances (user_id, agreement_id) select :'PY', id from public.current_agreements
  on conflict do nothing;
delete from public.agreement_acceptances where user_id = :'PY' and agreement_id = :'pay';
select pg_temp.as_user(:'PY');
select pg_temp.chk('payment agreement: someone who hasn''t agreed is asked before a new booking',
  public.my_price(:'PM') ->> 'problem' = 'Agree to the payment agreement on your Account page first.');
select pg_temp.fails('payment agreement: ...and the booking itself waits for it',
  'select public.claim_spot(' || quote_literal(:'PM') || ', ''field'')', 'payment agreement');
select pg_temp.chk('payment agreement: ...so do tournaments',
  public.tournament_join_problem(:'PY') = 'Agree to the payment agreement on your Account page first.');
select pg_temp.chk('payment agreement: the spot they have stays, and check-in asks for nothing',
  exists (select 1 from public.signups where practice_id = :'PN' and user_id = :'PY' and status = 'confirmed')
  and not 'payment' = any (public.water_needs(:'PY', current_date)));
select pg_temp.chk('payment agreement: no card is saved for them', not public.saves_card(:'PY'));
select pg_temp.fails('payment agreement: the old checkbox can''t turn it on', 'select public.set_card_charge_ok(true)',
  'payment agreement');
select pg_temp.fails('payment agreement: the statement has to be checked',
  'select public.accept_agreement(' || quote_literal(:'pay') || ')', 'Tick each statement');
select public.accept_agreement(:'pay', array[1]);
select pg_temp.chk('payment agreement: agreeing keeps who, when and which version, and allows the charge',
  (select accepted_version = 1 and accepted_at is not null from public.agreement_status
    where user_id = :'PY' and agreement_id = :'pay')
  and public.saves_card(:'PY') and public.missing_agreement(:'PY') is null);
select public.set_card_charge_ok(false);
select pg_temp.chk('payment agreement: taking it back stops charges and asks again before the next booking',
  not public.saves_card(:'PY') and public.missing_agreement(:'PY') = 'payment');
select pg_temp.chk('payment agreement: ...and the activity log keeps the version they had agreed to',
  (select details -> 'agreed' -> 0 ->> 'version' = '1' and details -> 'agreed' -> 0 ->> 'accepted_at' is not null
    from public.activity_log where action = 'payment_agreement_withdrawn' and subject_user = :'PY'));
select public.set_card_charge_ok(false);
select pg_temp.chk('payment agreement: taking it back twice is logged once',
  (select count(*) = 1 from public.activity_log
    where action = 'payment_agreement_withdrawn' and subject_user = :'PY'));
-- Current players can choose, until the day set in Setup.
select pg_temp.chk('payment agreement: someone new has to agree', public.my_payment_agreement_required());
update public.profiles set created_at = (select min(published_at) - interval '1 day' from public.agreements
  where kind = 'payment') where id = :'PY';
select pg_temp.chk('payment agreement: someone who had an account before it can choose',
  not public.my_payment_agreement_required() and public.missing_agreement(:'PY') is null);
select pg_temp.chk('payment agreement: ...books without it, and no card is charged',
  coalesce(public.my_price(:'PM') ->> 'problem', '') !~ 'payment agreement' and not public.saves_card(:'PY')
  and coalesce(public.tournament_join_problem(:'PY'), '') !~ 'payment agreement');
delete from public.agreement_acceptances where user_id = :'PT' and agreement_id = :'pay';
select pg_temp.chk('payment agreement: a new account that isn''t connected to TeamUp has to agree',
  public.payment_agreement_required(:'PT'));
update public.profiles set new_player = false where id = :'PT';
select pg_temp.chk('payment agreement: ...unless an admin marked them as not a new player',
  not public.payment_agreement_required(:'PT'));
update public.profiles set new_player = null where id = :'PT';
insert into teamup.customers (email, name, linked_user) values ('tia-teamup@x.com', 'Tia Teamup', :'PT');
select pg_temp.chk('payment agreement: someone who came over from TeamUp can choose',
  not public.payment_agreement_required(:'PT'));
update public.profiles set card_charge_ok_at = '2026-12-20 12:00+00' where id = :'PY';
select pg_temp.chk('payment agreement: the setting it replaced still counts for someone who turned it on',
  public.saves_card(:'PY') and public.missing_agreement(:'PY') is null);
select public.set_card_charge_ok(false);
select pg_temp.chk('payment agreement: ...and can be taken back, which is logged with its date',
  not public.saves_card(:'PY') and exists (select 1 from public.activity_log
    where action = 'payment_agreement_withdrawn' and subject_user = :'PY'
      and details -> 'agreed' -> 0 ->> 'accepted_at' like '2026-12-20%'));
select pg_temp.as_user(:'PX');
update public.settings set payment_agreement_all_from = public.pacific_today() + 1 where id = 1;
select pg_temp.chk('payment agreement: nothing changes before the day set in Setup',
  public.missing_agreement(:'PY') is null and not public.payment_agreement_required(:'PT'));
update public.settings set payment_agreement_all_from = public.pacific_today() where id = 1;
select pg_temp.chk('payment agreement: from that day current players have to agree too, and the change is logged',
  public.missing_agreement(:'PY') = 'payment' and public.payment_agreement_required(:'PT')
  and exists (select 1 from public.activity_log where action = 'settings' and actor = :'PX'
    and summary like '%payment agreement%'));
select pg_temp.fails('payment agreement: the words people agreed to can''t be edited',
  'select public.coach_edit_agreement('
  || quote_literal(:'pay') || ', ''X'', ''Y'', null)', 'Publish a new version');
rollback;
