-- Problems players run into (20270107150000): who can ask for help, what opens and closes a case, who is told, and who
-- can read it.
begin;
select gen_random_uuid() as pp_admin, gen_random_uuid() as pp_bea, gen_random_uuid() as pp_coach,
  gen_random_uuid() as pp_pat, gen_random_uuid() as pp_ollie, gen_random_uuid() as pp_practice \gset
update public.profiles set role = 'player' where role = 'admin';
select pg_temp.acct(:'pp_admin', 'Ann', 'Admin', date '1990-01-01');
select pg_temp.acct(:'pp_bea', 'Bea', 'Board', date '1990-01-01');
select pg_temp.acct(:'pp_coach', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'pp_pat', 'Pat', 'Player', date '1990-01-01');
select pg_temp.acct(:'pp_ollie', 'Ollie', 'Other', date '1990-01-01');
update public.profiles set role = 'admin' where id in (:'pp_admin', :'pp_bea');
update public.profiles set role = 'coach' where id = :'pp_coach';
insert into public.practices (id, title, starts_at, ends_at)
  values (:'pp_practice', 'Problem pool', now() + interval '3 days', now() + interval '74 hours');
delete from public.problem_cases;
delete from public.email_outbox;
delete from public.push_outbox;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'pp_admin', 'https://push.example/pp', 'k', 'a');
create function pg_temp.pp_ask(p_message text, p_happened text default '', p_contact text default '',
  p_practice uuid default null) returns bigint language sql as $$
  select public.ask_for_help(p_message, p_happened, p_contact, p_practice, '#practices', 'abc1234', 'iPhone iOS 26',
    'tapped Reserve, pat@home.example') $$;
grant execute on function pg_temp.pp_ask(text, text, text, uuid) to anon, authenticated;

-- ---- Asking for help ----
select pg_temp.as_user(:'pp_pat');
set local role authenticated;
select pg_temp.pp_ask('I can''t book', 'This practice is full.', 'ignored@x.example', :'pp_practice') as pp_case \gset
select pg_temp.chk('help: stuck again on the same thing is the same case',
  pg_temp.pp_ask('Still stuck', 'This practice is full.', '', :'pp_practice') = :pp_case);
select pg_temp.chk('help: another problem is another case', pg_temp.pp_ask('Where do I pay?') <> :pp_case);
select pg_temp.fails('help: nothing to say is refused', $$select pg_temp.pp_ask(' ')$$, 'Say what you need');
select pg_temp.fails('help: a player can''t read the cases', 'select * from public.admin_problem_cases()',
  'Admins only');
select pg_temp.fails('help: ...or the table', 'select * from public.problem_cases', 'permission denied');
select pg_temp.fails('help: ...or close one', format('select public.admin_update_case(%s, ''close'')', :pp_case),
  'Admins only');
select pg_temp.fails('help: ...or read why people were stopped', 'select * from public.admin_refusals(30)',
  'Admins only');
select pg_temp.chk('help: someone''s own data has what they asked', (select jsonb_array_length(x) = 2
  and x -> 1 ->> 'message' = E'I can''t book\nStill stuck' from (select public.my_data() -> 'problems_and_help') d(x)));
reset role;
select pg_temp.chk('help: the case has who, which practice and how often, and the steps without an email address',
  (select user_id = :'pp_pat' and practice_id = :'pp_practice' and times = 2 and contact = ''
     and details not like '%@%' from public.problem_cases where id = :pp_case));
select pg_temp.as_user(:'pp_ollie');
set local role authenticated;
select pg_temp.chk('help: two people with the same problem are two cases',
  pg_temp.pp_ask('Me too', 'This practice is full.', '', :'pp_practice') <> :pp_case);
select pg_temp.chk('help: ten a day for one person, then no more', (select count(x) = 9 and count(*) = 11
  from (select pg_temp.pp_ask('Question ' || n) as x from generate_series(1, 11) n) q));
reset role;
delete from public.problem_cases where message like 'Question %';
select pg_temp.as_user('');
select pg_temp.fails('help: signed out, they have to say how to reach them',
  $$select pg_temp.pp_ask('I can''t sign in')$$,
  'email or phone', 'anon');
set local role anon;
select pg_temp.chk('help: ...and then it is a case',
  pg_temp.pp_ask('I can''t sign in', '', '415-555-0100') is not null);
reset role;
select pg_temp.chk('help: twenty a day from people who are signed out', (select count(x) = 19 and count(*) = 21
  from (select pg_temp.pp_ask('Spam ' || n, '', 'a@b.example') as x from generate_series(1, 21) n) q));
delete from public.problem_cases where message like 'Spam %';

-- ---- Payments ----
select public.record_payment_failed(:'pp_pat', null, 'in_pp', 'sub_pp', null, 7500, 1, now() + interval '3 days',
  'Your card was declined.');
select public.record_payment_failed(:'pp_pat', null, 'in_pp', 'sub_pp', null, 7500, 2, now() + interval '5 days',
  'Your card was declined.');
select pg_temp.chk('problem: a declined renewal is one case, however often Stripe tries', (select count(*) = 1
  and min(what_happened) = 'A $75 payment for their membership didn''t go through: Your card was declined.'
  from public.problem_cases where kind = 'renewal' and user_id = :'pp_pat' and closed_at is null));
insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
  values (:'pp_ollie', 'drop_in', 'Problem pool', 1500, 'pi_pp');
select public.record_refund_failed('re_pp', 'pi_pp', 1500, 'expired_or_canceled_card', '{}');
select public.record_refund_failed('re_pp', 'pi_pp', 1500, 'expired_or_canceled_card', '{}');
select pg_temp.chk('problem: a refund the bank sent back is one case, with why', (select count(*) = 1
  and min(what_happened) = 'A $15 refund came back (Problem pool): the card has expired or was canceled.'
  from public.problem_cases where kind = 'refund' and user_id = :'pp_ollie'));

-- ---- "Report a problem" ----
select public.report_app_error('note', 'The pay button does nothing', '', '#account', 'abc1234', 'Pixel', '');
select public.report_app_error('error', 'TypeError: x', 'app.js:1:1', '#account', 'abc1234', 'Pixel', '');
select pg_temp.chk('problem: a report is a case without a name, and an app error isn''t a case', (select count(*) = 1
  and bool_and(user_id is null and message = 'The pay button does nothing')
  from public.problem_cases where kind = 'note'));

-- ---- Who is told ----
select pg_temp.chk('problem: nobody is told until the next round', not exists (
  select 1 from public.email_outbox where kind = 'app_alert'));
select public.tell_new_cases() as pp_told \gset
select pg_temp.chk('problem: each admin gets one email for everything new', (select count(*) = 2
  and bool_and(user_id in (:'pp_admin', :'pp_bea') and subject = 'The Pod: ' || :pp_told || ' new player problems'
    and body like '%asked for help.%' and body like '%payment was declined.%' and body like '%sent back by the bank.%'
    and body like '%reported a problem%' and body like '%/#coach/reports')
  from public.email_outbox where kind = 'app_alert'));
select pg_temp.chk('problem: ...that names nobody and repeats nothing they wrote', not exists (
  select 1 from public.email_outbox where kind = 'app_alert'
    and (body || subject) ~ 'Pat|Ollie|stuck|book|sign in|75'));
select pg_temp.chk('problem: phones are told from 8 AM to 10 PM, and not at night', (select count(*) =
    (extract(hour from now() at time zone 'America/Los_Angeles') between 8 and 21)::int
  from public.push_outbox where kind = 'app_alert' and url = '/#coach/reports'));
select pg_temp.chk('problem: nobody is told twice', public.tell_new_cases() = 0);

-- ---- Dealing with one ----
select pg_temp.as_user(:'pp_coach');
select pg_temp.fails('problem: a helper can''t read them', 'select * from public.admin_problem_cases()', 'Admins only');
select pg_temp.as_user(:'pp_admin', 'aal1');
select pg_temp.fails('problem: ...or an admin without the second step', 'select * from public.admin_problem_cases()',
  'Admins only');
select pg_temp.as_user(:'pp_admin');
set local role authenticated;
select pg_temp.chk('problem: an admin sees who it is and what happened', (select c.name = 'Pat Player'
  and c.practice like '%Problem pool%' and c.what_happened = 'This practice is full.' and c.email <> ''
  and c.handled_by_name is null and not c.mine from public.admin_problem_cases() c where c.id = :pp_case));
select pg_temp.chk('problem: the banner in Club tools counts people waiting', (select (x ->> 'count')::int = 4
  and x ->> 'level' = 'bad' from jsonb_array_elements(public.coach_problems()) x where x ->> 'kind' = 'help_waiting'));
select public.admin_update_case(:pp_case, 'take');
select pg_temp.chk('problem: taking it puts the admin''s name on it', (select c.mine and c.handled_by_name = 'Ann Admin'
  from public.admin_problem_cases() c where c.id = :pp_case));
select public.admin_update_case(:pp_case, 'close', ' Opened a spot ');
select pg_temp.chk('problem: a closed one keeps who and what', (select c.closed_by_name = 'Ann Admin'
  and c.outcome = 'Opened a spot' from public.admin_problem_cases() c where c.id = :pp_case));
select public.admin_update_case(:pp_case, 'reopen');
select public.admin_update_case(:pp_case, 'leave');
select pg_temp.chk('problem: and it can go back to waiting', (select c.closed_at is null and c.outcome = ''
  and c.handled_by_name is null from public.admin_problem_cases() c where c.id = :pp_case));
select pg_temp.fails('problem: an unknown step is refused',
  format('select public.admin_update_case(%s, ''refund'')', :pp_case), 'Unknown step');
select public.coach_review_money_problem('re_pp', 'Paid in cash');
reset role;
select pg_temp.chk('problem: marking a returned refund reviewed closes its case', (select outcome = 'Paid in cash'
  and closed_by = :'pp_admin' from public.problem_cases where source_key = 'refund:re_pp'));
select public.record_membership_invoice(:'pp_pat', null, 'in_pp', 7500, null, 'Monthly', 'pi_in_pp');
select pg_temp.chk('problem: a renewal that goes through later closes its case by itself',
  (select closed_at is not null and closed_by is null and outcome = 'The payment went through.'
   from public.problem_cases where source_key = 'renewal:in_pp'));

-- ---- Why people were stopped ----
select pg_temp.as_user(:'pp_pat');
set local role authenticated;
select public.count_refusal('This practice is full.') from generate_series(1, 3);
select public.count_refusal('pat@home.example owes "Problem pool"');
reset role;
select pg_temp.as_user(:'pp_admin');
set local role authenticated;
select pg_temp.chk('refusals: counted together, most often first, without anything personal',
  (select array_agg(r.message || ' ' || r.times) = array['This practice is full. 3', '<email> owes "…" 1']
   from public.admin_refusals(30) r));
reset role;
select pg_temp.chk('refusals: the table has no column for a person', not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'refusals' and column_name not in ('day', 'message', 'times')));

-- ---- How long it is kept ----
update public.problem_cases set closed_at = now() - interval '91 days' where id = :pp_case;
update public.problem_cases set last_at = now() - interval '91 days' where kind = 'note';
select public.prune_old_records();
select pg_temp.chk('problem: a case goes 90 days after it is closed, and a report 90 days after it was sent',
  not exists (select 1 from public.problem_cases where id = :pp_case or kind = 'note')
  and exists (select 1 from public.problem_cases where user_id = :'pp_pat'));
select public.close_account(:'pp_pat');
select pg_temp.chk('problem: closing an account deletes the person''s cases',
  not exists (select 1 from public.problem_cases where user_id = :'pp_pat'));
rollback;
