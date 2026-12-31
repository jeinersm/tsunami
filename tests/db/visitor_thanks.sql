-- ---- Thanking visitors after a practice (20270106233000) ----
\i supabase/migrations/20270106233000_visitor_thanks.sql
begin;
\set VT_COACH 'd7000000-0000-0000-0000-000000000001'
\set VT_PLAYER 'd7000000-0000-0000-0000-000000000002'
\set VT_P 'd7000000-0000-0000-0000-000000000011'
\set VT_Q 'd7000000-0000-0000-0000-000000000012'
\set VT_T 'd7000000-0000-0000-0000-000000000021'
\set VT_OLD 'd7000000-0000-0000-0000-000000000022'
select pg_temp.acct(:'VT_COACH', 'Vi', 'Coach', date '1990-01-01');
select pg_temp.acct(:'VT_PLAYER', 'Val', 'Player', date '1990-01-01');
update public.profiles set role = 'coach' where id = :'VT_COACH';
insert into public.practices (id, title, starts_at, ends_at) values
  (:'VT_P', 'Thanks Pool', now() - interval '2 days', now() - interval '2 days' + interval '2 hours'),
  (:'VT_Q', 'Thanks Pool', now() + interval '2 days', now() + interval '2 days 2 hours');
insert into public.tournaments (id, name, starts_on, ends_on, pool_name) values
  (:'VT_T', 'Splish', current_date + 60, current_date + 62, 'Big Pool'),
  (:'VT_OLD', 'Past Cup', current_date - 60, current_date - 58, null);
insert into public.visitor_letters (practice_id, greeter, created_by) values (:'VT_P', 'Vi', :'VT_COACH')
  returning id as vt_letter \gset
set role authenticated;
select pg_temp.as_user(:'VT_PLAYER');
select pg_temp.fails('visitor thanks: players can''t send one',
  format('select public.staff_thank_visitors(%L, '''', null)', :'VT_P'), 'Coaches and admins only');
select pg_temp.as_user(:'VT_COACH');
select pg_temp.fails('visitor thanks: after the practice, not before',
  format('select public.staff_thank_visitors(%L, '''', null)', :'VT_Q'), 'after the practice');
select pg_temp.fails('visitor thanks: not to a tournament that is over',
  format('select public.staff_thank_visitors(%L, '''', %L)', :'VT_P', :'VT_OLD'), 'upcoming tournament');
select public.staff_thank_visitors(:'VT_P', ' Great game. ', :'VT_T') as vt_sent \gset
select pg_temp.chk('visitor thanks: it uses the link the visitors already have', :'vt_sent' = :'vt_letter');
select pg_temp.as_user(null);
reset role;
set role anon;
select pg_temp.chk('visitor thanks: the link now thanks them and invites them',
  public.visitor_letter(:'vt_letter') -> 'thanks' = jsonb_build_object('note', 'Great game.', 'tournament',
    jsonb_build_object('name', 'Splish', 'starts_on', current_date + 60, 'ends_on', current_date + 62,
      'pool_name', 'Big Pool')));
reset role;
delete from public.visitor_letters where practice_id = :'VT_P';
set role authenticated;
select pg_temp.as_user(:'VT_COACH');
select public.staff_thank_visitors(:'VT_P', '', null) as vt_new \gset
select pg_temp.chk('visitor thanks: without a letter it makes one',
  public.visitor_letter(:'vt_new') -> 'thanks' = '{"note": "", "tournament": null}');
reset role;
update public.practices set starts_at = now() - interval '32 days', ends_at = now() - interval '31 days'
  where id = :'VT_P';
select pg_temp.chk('visitor thanks: the link stops working after 30 days',
  public.visitor_letter(:'vt_new') is null);
rollback;
select pg_temp.fails('visitor thanks: signed out, nobody writes one',
  'select public.staff_thank_visitors(gen_random_uuid(), '''', null)', 'permission denied', 'anon');
