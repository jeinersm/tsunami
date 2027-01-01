-- Cases that go to Claude (20270107170000): off until turned on and set up, one case once, and nothing that says who.
begin;
select gen_random_uuid() as cc_admin, gen_random_uuid() as cc_pat, gen_random_uuid() as cc_practice \gset
select pg_temp.acct(:'cc_admin', 'Ann', 'Admin', date '1990-01-01');
select pg_temp.acct(:'cc_pat', 'Jo', 'O''Hara-Smith', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'cc_admin';
update public.profiles set drag_name = 'Anna Conda', phone = '415-555-0100' where id = :'cc_pat';
insert into public.practices (id, title, starts_at, ends_at)
  values (:'cc_practice', 'Case pool', now() + interval '3 days', now() + interval '74 hours');
delete from public.problem_cases;
create schema if not exists net;
create table net.cc_sent (id bigint generated always as identity, url text, headers jsonb, body jsonb);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint
  language sql as $$ insert into net.cc_sent (url, headers, body) values (url, headers, body) returning id $$;
create table if not exists net._http_response (id bigint, status_code int, created timestamptz default now());
delete from net._http_response;
insert into public.problem_cases (kind, user_id, practice_id, what_happened, message, contact, details) values
  ('help', :'cc_pat', :'cc_practice', 'This practice is full.',
   'I''m jo O''Hara-Smith (Anna Conda on deck), 415-555-0100, jo@home.example. Jobs are hard, Smith said.',
   'never@sent.example', 'tapped Reserve');
insert into public.problem_cases (kind, message, created_at) values ('note', 'An old one', now() - interval '2 days');

select pg_temp.chk('claude: nothing goes while the switch is off', public.send_cases_to_claude() = 0);
update public.settings set features = features || '{"cases_to_claude": true}' where id = 1;
delete from vault.decrypted_secrets where name like 'case_task%';
select pg_temp.chk('claude: ...or before the task is set up', public.send_cases_to_claude() = 0);
insert into vault.decrypted_secrets values ('case_task_url', 'https://elsewhere.example/fire'),
  ('case_task_token', 'task-key');
select pg_temp.chk('claude: ...or to any other company', public.send_cases_to_claude() = 0);
update vault.decrypted_secrets set decrypted_secret = 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire'
  where name = 'case_task_url';
select pg_temp.chk('claude: a new case goes, an old one doesn''t', public.send_cases_to_claude() = 1);
select pg_temp.chk('claude: a case goes once', public.send_cases_to_claude() = 0
  and (select count(*) = 1 from net.cc_sent));
select body ->> 'text' as cc_text from net.cc_sent \gset
select pg_temp.chk('claude: it has the error, the practice and the steps', :'cc_text' like '%This practice is full.%'
  and :'cc_text' like '%Case pool%' and :'cc_text' like '%tapped Reserve%');
select pg_temp.chk('claude: no name, email, phone number, contact or account id',
  :'cc_text' !~* '\m(jo|hara|smith|anna|conda)\M|@|555|sent\.example' and strpos(:'cc_text', :'cc_pat') = 0);
select pg_temp.chk('claude: words that only contain the name stay', :'cc_text' like '%Jobs are hard%');
select pg_temp.chk('claude: the key goes in the header only', (select headers ->> 'Authorization' = 'Bearer task-key'
  and body::text not like '%task-key%' from net.cc_sent));

-- Claude's side refuses one, and the list says so.
insert into net._http_response (id, status_code) select id, 401 from net.cc_sent;
select public.send_cases_to_claude();
select pg_temp.as_user(:'cc_pat');
set local role authenticated;
select pg_temp.fails('claude: a player can''t see what was sent', 'select * from public.admin_cases_sent()',
  'Admins only');
select pg_temp.fails('claude: ...or send one', 'select public.send_cases_to_claude()', 'permission denied');
reset role;
select pg_temp.as_user(:'cc_admin');
set local role authenticated;
select pg_temp.chk('claude: an admin sees the exact words and that it failed',
  (select failed and words = :'cc_text' from public.admin_cases_sent()));
reset role;

-- At most 20 a day, five at a time.
insert into public.problem_cases (kind, what_happened) select 'help', 'Number ' || n from generate_series(1, 30) n;
select pg_temp.chk('claude: five at a time', public.send_cases_to_claude() = 5);
select public.send_cases_to_claude(), public.send_cases_to_claude(), public.send_cases_to_claude();
select pg_temp.chk('claude: twenty a day, then no more', public.send_cases_to_claude() = 0
  and (select count(*) = 20 from public.problem_cases where claude_asked_at is not null));
rollback;
