\i supabase/migrations/20270106234000_coach_reads.sql

begin;
select gen_random_uuid() as cr_coach, gen_random_uuid() as cr_player \gset
select pg_temp.acct(:'cr_coach', 'Rio', 'Reader', date '1990-01-01');
select pg_temp.acct(:'cr_player', 'Pip', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'cr_coach';
set local role authenticated;
select pg_temp.as_user(:'cr_coach');
select public.coach_set_read('set:drill-monkey', 'Monkey in the middle', 'abc123');
select public.coach_set_read('set:drill-monkey', 'Monkey in the middle', 'def456');
select public.coach_set_read('class:bunny', 'Bunny Slope', 'aaaa1');
select pg_temp.chk('coach reads: a coach marks what they read, and reading it again keeps the newest text',
  public.coach_read_marks() = '{"can_mark": true, "reads": {"set:drill-monkey": "def456", "class:bunny": "aaaa1"}}');
select public.coach_set_read('class:bunny', 'Bunny Slope', null);
select pg_temp.chk('coach reads: a mark can be taken away',
  public.coach_read_marks() -> 'reads' = '{"set:drill-monkey": "def456"}');
select pg_temp.fails('coach reads: only what the site has',
  $$select public.coach_set_read('trans:advice', 'Advice', 'abc123')$$, 'Couldn''t save that');
select pg_temp.fails('coach reads: a fingerprint is short',
  $$select public.coach_set_read('set:drill-monkey', 'Monkey', repeat('a', 21))$$, 'Couldn''t save that');
select public.coach_save_season_month((now() at time zone 'America/Los_Angeles')::date,
  '{"focus": "Counterattack", "skills": ["int-counter-d"], "note": "Only for coaches."}');

select pg_temp.as_user(:'cr_player');
select pg_temp.chk('coach reads: a player sees the marks and can''t change them',
  public.coach_read_marks() = '{"can_mark": false, "reads": {"set:drill-monkey": "def456"}}');
select pg_temp.fails('coach reads: ...or add one',
  $$select public.coach_set_read('set:drill-3s', '3s', 'abc123')$$, 'Coaches only');
select pg_temp.chk('month focus: a player gets the month''s focus and skills, without the coaches'' note',
  public.month_focus() = jsonb_build_object(
    'month', date_trunc('month', now() at time zone 'America/Los_Angeles')::date,
    'focus', 'Counterattack', 'skills', '["int-counter-d"]'::jsonb));
reset role;
delete from public.monthly_focus;
delete from public.season_months;
set local role authenticated;
select pg_temp.chk('month focus: a month with no plan is empty',
  (select m -> 'focus' = '""' and m -> 'skills' = '[]' from public.month_focus() m));
reset role;
select pg_temp.chk('coach reads: the activity log says who marked it',
  (select count(*) = 4 from public.activity_log where action = 'coach_read' and actor = :'cr_coach'));
rollback;
