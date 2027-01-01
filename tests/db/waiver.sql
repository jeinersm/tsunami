-- The waiver (20270107190000): nothing until an admin publishes it, then required, signed with a typed name.
\set WA 'fb190000-0000-0000-0000-000000000001'
\set WN 'fb190000-0000-0000-0000-000000000002'
\set WC 'fb190000-0000-0000-0000-000000000003'
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  (:'WA', 'wa@x.com', '{"full_name":"Wade Admin"}'), (:'WN', 'wn@x.com', '{"full_name":"Wren Newell"}'),
  (:'WC', 'wc@x.com', '{"full_name":"Wes Committee"}');
update public.profiles set role = 'admin' where id = :'WA';
update public.profiles set role = 'coach' where id = :'WC';
insert into public.agreement_acceptances (user_id, agreement_id)
  select u, a.id from public.current_agreements a, unnest(array[:'WA', :'WN', :'WC']::uuid[]) u on conflict do nothing;
select pg_temp.chk('waiver: nobody is asked for it until one is published',
  public.missing_agreement(:'WN') is null and not 'waiver' = any (public.water_needs(:'WN', public.pacific_today())));

select pg_temp.as_user(:'WC');
select pg_temp.fails('waiver: the PDC can''t publish it',
  'select public.coach_publish_agreement(''waiver'', '''', ''Text'', null, array[''I agree''])', 'Coaches only');
select pg_temp.as_user(:'WA');
select pg_temp.fails('waiver: a link isn''t enough, because its page can change',
  'select public.coach_publish_agreement(''waiver'', '''', '''', ''https://example.org/w'', array[''I agree''])',
  'full text');
select pg_temp.fails('waiver: it needs statements to check',
  'select public.coach_publish_agreement(''waiver'', '''', ''Text'', null)', 'full text');
select id as w1 from public.coach_publish_agreement('waiver', '', 'The whole text.', null,
  array['I know the risks.', 'I give up my right to sue.']) \gset
select pg_temp.fails('waiver: the words people sign can''t be edited',
  'select public.coach_edit_agreement(' || quote_literal(:'w1') || ', ''Waiver'', ''Other text'', null)',
  'can''t be edited');

select pg_temp.chk('waiver: once published, players need it before they book or join a tournament',
  public.missing_agreement(:'WN') = 'waiver'
  and public.tournament_join_problem(:'WN') = 'Sign the waiver on your Account page first.');
select pg_temp.chk('waiver: a new player needs it before they get in the water',
  'waiver' = any (public.water_needs(:'WN', public.pacific_today()))
  and public.water_needs_text(array['waiver'], 'your') = 'the waiver');

select pg_temp.as_user(:'WN');
select pg_temp.fails('waiver: agreeing without a name isn''t signing',
  'select public.accept_agreement(' || quote_literal(:'w1') || ', array[1, 2])', 'type your name');
select pg_temp.fails('waiver: every statement has to be checked',
  'select public.sign_waiver(' || quote_literal(:'w1') || ', array[1], ''Wren'')', 'Check each statement');
select pg_temp.fails('waiver: the name can''t be blank',
  'select public.sign_waiver(' || quote_literal(:'w1') || ', array[1, 2], ''  '')', 'Type your name');
select public.sign_waiver(:'w1', array[1, 2], '  Wrenna   Divine ');
select pg_temp.chk('waiver: signed with the name they go by, and nothing else holds them up',
  public.missing_agreement(:'WN') is null
  and (select signed_name = 'Wrenna Divine' from public.waiver_signatures where user_id = :'WN')
  and not 'waiver' = any (public.water_needs(:'WN', public.pacific_today())));
select public.sign_waiver(:'w1', array[1, 2], 'Someone Else');
select pg_temp.chk('waiver: signing twice changes nothing and sends one copy, with the text and what they checked',
  (select signed_name = 'Wrenna Divine' from public.waiver_signatures where user_id = :'WN')
  and (select count(*) = 1 and bool_and(body like 'You signed this as Wrenna Divine on %The whole text.%'
    || '- I know the risks.%- I give up my right to sue.') from public.email_outbox
    where user_id = :'WN' and kind = 'waiver_copy'));
select pg_temp.chk('waiver: their data download says what they signed as',
  public.my_data() -> 'agreements_accepted' @> '[{"signed_as": "Wrenna Divine"}]');

set local role authenticated;
select pg_temp.chk('waiver: a player reads their own signature', (select count(*) = 1 from public.waiver_signatures));
select pg_temp.as_user(:'WC');
select pg_temp.chk('waiver: the PDC can''t read signatures', (select count(*) = 0 from public.waiver_signatures));
select pg_temp.as_user(:'WA');
select pg_temp.chk('waiver: an admin can', (select count(*) = 1 from public.waiver_signatures));
reset role;

select id as w2 from public.coach_publish_agreement('waiver', 'Waiver', 'New text.', null, array['I agree.']) \gset
select pg_temp.chk('waiver: a new version asks for a new signature, and the old one stays',
  public.missing_agreement(:'WN') = 'waiver'
  and (select count(*) = 1 from public.waiver_signatures where user_id = :'WN')
  and (select body = 'The whole text.' from public.agreements where id = :'w1'));
select pg_temp.as_user(:'WN');
select pg_temp.fails('waiver: the old version can''t be signed any more',
  'select public.sign_waiver(' || quote_literal(:'w1') || ', array[1, 2], ''Wren'')', 'not the current version');

select pg_temp.chk('waiver: closing an account says the signature is kept',
  public.my_account_closing() -> 'warnings' 
    ? 'You signed the waiver, so the club keeps the name you signed with for 3 years.');
select public.close_account(:'WN');
select pg_temp.fails('waiver: a closed account can''t sign',
  'select public.sign_waiver(' || quote_literal(:'w2') || ', array[1], ''Wren'')', 'closed');
update public.profiles set closed_at = now() - interval '3 years' + interval '1 day' where id = :'WN';
select public.prune_old_records();
select pg_temp.chk('waiver: the signature stays for 3 years after an account closes',
  (select count(*) = 1 from public.waiver_signatures where user_id = :'WN'));
update public.profiles set closed_at = now() - interval '3 years 1 day' where id = :'WN';
select public.prune_old_records();
select pg_temp.chk('waiver: ...and is deleted after that',
  (select count(*) = 0 from public.waiver_signatures where user_id = :'WN'));
rollback;
