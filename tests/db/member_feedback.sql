\i supabase/migrations/20270106080000_member_feedback.sql

begin;
select gen_random_uuid() as fb_ann, gen_random_uuid() as fb_bea, gen_random_uuid() as fb_coach,
  gen_random_uuid() as fb_player, gen_random_uuid() as fb_other \gset
-- Only these two admins, so the test knows who reads.
update public.profiles set role = 'player' where role = 'admin';
select pg_temp.acct(:'fb_ann', 'Ann', 'Admin', date '1990-01-01');
select pg_temp.acct(:'fb_bea', 'Bea', 'Board', date '1990-01-01');
select pg_temp.acct(:'fb_coach', 'Cody', 'Coach', date '1990-01-01');
select pg_temp.acct(:'fb_player', 'Pat', 'Player', date '1990-01-01');
select pg_temp.acct(:'fb_other', 'Ollie', 'Other', date '1990-01-01');
update public.profiles set role = 'admin' where id in (:'fb_ann', :'fb_bea');
update public.profiles set role = 'coach' where id = :'fb_coach';
select count(*) as fb_mail from public.email_outbox \gset

select gen_random_uuid() as fb_practice \gset
insert into public.practices (id, title, starts_at, ends_at)
  values (:'fb_practice', 'Feedback pool', now() - interval '3 days', now() - interval '70 hours');
insert into public.signups (practice_id, user_id, role, status)
  values (:'fb_practice', :'fb_player', 'field', 'confirmed');
update public.settings set roster_names = 'numbers' where id = 1;
select pg_temp.chk('feedback: the form starts off', not public.feature_enabled('member_feedback'));
select pg_temp.as_user(:'fb_ann');
select public.coach_set_features('{"member_feedback": true}');
select count(*) as fb_log from public.activity_log \gset
select pg_temp.as_user(:'fb_player');
set local role authenticated;
select pg_temp.chk('feedback: someone who has been sees who reads it, whatever rosters show',
  (select array_agg(name) = array['Ann A.', 'Bea B.'] from public.feedback_readers()));
select public.send_feedback('question', '  Can we get new balls?  ', false, '{}', public.feedback_pass());
select public.send_feedback('comment', 'Loved the bootcamp', true);
select public.send_feedback('concern', 'About Bea', false, array[:'fb_bea'::uuid, :'fb_bea'::uuid],
  public.feedback_pass());
select pg_temp.fails('feedback: an empty message is refused', $$select public.send_feedback('question', ' ', false)$$,
  'Write your message first');
select pg_temp.fails('feedback: so is an unknown kind', $$select public.send_feedback('rant', 'x', false)$$, 'Choose');
select pg_temp.fails('feedback: ...and no kind', $$select public.send_feedback(null, 'x', false)$$, 'Choose');
select pg_temp.fails('feedback: ...and one over the limit',
  $$select public.send_feedback('comment', repeat('x', 4001), false)$$, '4,000');
select pg_temp.fails('feedback: someone has to be able to read it',
  format('select public.send_feedback(''concern'', ''x'', false, array[%L, %L]::uuid[])', :'fb_ann', :'fb_bea'),
  'at least one board member');
select pg_temp.fails('feedback: only board members can be kept out',
  format('select public.send_feedback(''concern'', ''x'', false, array[%L]::uuid[])', :'fb_other'), 'has changed');
select pg_temp.fails('feedback: nobody reads the table directly', 'select * from public.member_feedback',
  'permission denied');
select pg_temp.fails('feedback: a player can''t read the list', 'select * from public.admin_feedback()', 'Admins only');
select pg_temp.fails('feedback: ...or mark one done',
  'select public.admin_set_feedback_done(gen_random_uuid(), true)', 'Admins only');
select pg_temp.chk('feedback: someone''s own data has what they sent with their name, and nothing sent without it',
  (select jsonb_agg(x ->> 'message') = '["Loved the bootcamp"]' from
    jsonb_array_elements(public.my_data() -> 'questions_and_concerns') x));
reset role;
select pg_temp.chk('feedback: without a name, no column of the row points to the sender',
  (select count(*) = 2 and bool_and(author is null and to_jsonb(f)::text not like '%' || :'fb_player' || '%'
     and sent_on = public.pacific_today()) from public.member_feedback f where kind <> 'comment'));
select pg_temp.chk('feedback: there is no time of day, only the day', not exists (
  select 1 from information_schema.columns where table_schema = 'public' and table_name = 'member_feedback'
    and column_name <> 'done_at' and data_type like 'timestamp%'));

select pg_temp.as_user(:'fb_coach');
set local role authenticated;
select pg_temp.fails('feedback: a coach who isn''t an admin can''t read it', 'select * from public.admin_feedback()',
  'Admins only');
reset role;

select id as fb_about_bea from public.member_feedback where kind = 'concern' \gset
select pg_temp.as_user(:'fb_bea');
set local role authenticated;
select pg_temp.chk('feedback: the admin it was kept from gets the others and not that one',
  (select array_agg(kind order by kind) = array['comment', 'question'] from public.admin_feedback()));
select pg_temp.fails('feedback: ...and can''t mark it done, or learn that it exists',
  format('select public.admin_set_feedback_done(%L, true)', :'fb_about_bea'), 'is gone');
select pg_temp.fails('feedback: ...the answer is the same for one that never existed',
  'select public.admin_set_feedback_done(gen_random_uuid(), true)', 'is gone');
reset role;
select pg_temp.as_user(:'fb_ann');
set local role authenticated;
select pg_temp.chk('feedback: another admin reads it, and sees who it was kept from',
  (select body = 'About Bea' and name is null and email is null and kept_from_names = array['Bea Board']
   from public.admin_feedback() where kind = 'concern'));
select pg_temp.chk('feedback: a name comes with an email to reply to, and text is trimmed',
  (select bool_or(kind = 'comment' and name = 'Pat Player' and email is not null)
     and bool_or(kind = 'question' and body = 'Can we get new balls?') from public.admin_feedback()));
select public.admin_set_feedback_done(:'fb_about_bea', true);
select pg_temp.chk('feedback: done ones go last, with who marked them',
  (select (array_agg(kind))[3] = 'concern'
    and (array_agg(done_by_name))[3] = 'Ann Admin' from public.admin_feedback()));
reset role;
select pg_temp.chk('feedback: nothing goes in the activity log or an email, where the wrong person could see it',
  (select count(*) = :fb_log from public.activity_log) and (select count(*) = :fb_mail from public.email_outbox));

-- An admin without two-step sign-in is refused like anyone else.
select pg_temp.as_user(:'fb_ann', 'aal1');
set local role authenticated;
select pg_temp.fails('feedback: an admin needs two-step sign-in', 'select * from public.admin_feedback()',
  'Admins only');
reset role;

-- Two years after it was marked done.
update public.member_feedback set done_at = now() - interval '2 years 1 hour' where kind = 'concern';
update public.member_feedback set sent_on = sent_on - 1000 where kind = 'question';
select pg_temp.chk('feedback: one marked done two years ago is deleted',
  (public.prune_old_records() ->> 'member_feedback')::int = 1);
select pg_temp.chk('feedback: ...and an old one nobody has marked done stays',
  (select array_agg(kind order by kind) = array['comment', 'question'] from public.member_feedback));

-- Limits
insert into public.member_feedback (kind, body, author) select 'comment', 'x', :'fb_player' from generate_series(1, 9);
select pg_temp.as_user(:'fb_player');
set local role authenticated;
select pg_temp.fails('feedback: ten a day with a name',
  $$select public.send_feedback('comment', 'x', true)$$, '10 mess');
select public.feedback_pass() as fb_pass \gset
select public.send_feedback('comment', 'once', false, '{}', :'fb_pass');
select pg_temp.fails('feedback: a pass works once',
  format('select public.send_feedback(''comment'', ''x'', false, ''{}'', %L)', :'fb_pass'), 'open too long');
select pg_temp.fails('feedback: ...and nothing goes without a name or a pass',
  $$select public.send_feedback('comment', 'x', false)$$, 'open too long');
select count(public.feedback_pass()) from generate_series(1, 17) \g /dev/null
select pg_temp.fails('feedback: one account opens the form 20 times a day',
  'select public.feedback_pass()', '20 times');
reset role;
select pg_temp.as_user(:'fb_other');
set local role authenticated;
select pg_temp.chk('feedback: someone who hasn''t been to a practice gets no board names',
  not exists (select 1 from public.feedback_readers()));
select public.send_feedback('comment', 'still works', false, '{}', public.feedback_pass());
select pg_temp.fails('feedback: nobody reads the passes', 'select * from public.feedback_passes', 'permission denied');
select pg_temp.fails('feedback: ...or who opened the form', 'select * from public.feedback_openings',
  'permission denied');
reset role;
select pg_temp.chk('feedback: another member can still send after someone reaches the limit',
  exists (select 1 from public.member_feedback where body = 'still works' and author is null));
select pg_temp.chk('feedback: a pass has nothing but its number and its day',
  (select array_agg(column_name::text order by column_name) = array['given_on', 'id'] from information_schema.columns
   where table_schema = 'public' and table_name = 'feedback_passes'));
update public.feedback_openings set opened_on = opened_on - 1;
update public.feedback_passes set given_on = given_on - 2;
select public.prune_old_records() is not null as pruned \gset
select pg_temp.chk('feedback: who opened the form is gone the next day, and old passes with it',
  not exists (select 1 from public.feedback_openings) and not exists (select 1 from public.feedback_passes));
reset role;

select pg_temp.as_user(:'fb_ann');
select public.coach_set_features('{"member_feedback": false}');
select pg_temp.as_user(:'fb_other');
set local role authenticated;
select pg_temp.fails('feedback: turned off, the form is closed', $$select public.send_feedback('comment', 'x', true)$$,
  'turned off');
reset role;

update public.profiles set closed_at = now() where id = :'fb_player';
select pg_temp.chk('feedback: closing an account takes the name off what they sent',
  not exists (select 1 from public.member_feedback where author = :'fb_player')
  and exists (select 1 from public.member_feedback where body = 'Loved the bootcamp'));
select pg_temp.as_user(null);
rollback;
