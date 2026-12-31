-- ---- The team WhatsApp link: only current members and admins can read it (20270106014000) ----
\i supabase/migrations/20270106014000_team_chat_link.sql
begin;
select gen_random_uuid() as tc_admin, gen_random_uuid() as tc_coach, gen_random_uuid() as tc_member,
  gen_random_uuid() as tc_dropin, gen_random_uuid() as tc_plan \gset
select pg_temp.acct(:'tc_admin', 'Chat', 'Admin', date '1990-01-01');
select pg_temp.acct(:'tc_coach', 'Chat', 'Coach', date '1990-01-01');
select pg_temp.acct(:'tc_member', 'Chat', 'Member', date '1990-01-01');
select pg_temp.acct(:'tc_dropin', 'Chat', 'Dropin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'tc_admin';
update public.profiles set role = 'coach' where id = :'tc_coach';
insert into public.plans (id, name, amount_cents, interval) values (:'tc_plan', 'Chat plan', 1000, 'month');
insert into public.memberships (user_id, plan_id, status, current_period_end) values
  (:'tc_member', :'tc_plan', 'active', now() + interval '20 days');

select pg_temp.as_user(:'tc_member');
set local role authenticated;
select pg_temp.chk('team chat: no link until an admin adds one', public.my_team_chat_link() is null);
select pg_temp.fails('team chat: a member cannot set the link',
  $$select public.coach_set_team_chat_link('https://chat.whatsapp.com/Fake123')$$, 'Admins only');
reset role;
select pg_temp.as_user(:'tc_coach');
set local role authenticated;
select pg_temp.fails('team chat: ...nor a coach',
  $$select public.coach_set_team_chat_link('https://chat.whatsapp.com/Fake123')$$, 'Admins only');
select pg_temp.fails('team chat: a coach cannot read it in Setup', 'select public.coach_team_chat_link()',
  'Admins only');
reset role;

select pg_temp.as_user(:'tc_admin');
set local role authenticated;
select pg_temp.fails('team chat: only a WhatsApp invite link is accepted',
  $$select public.coach_set_team_chat_link('https://example.com/chat.whatsapp.com/x')$$, 'WhatsApp invite link');
select pg_temp.fails('team chat: ...not a script',
  $$select public.coach_set_team_chat_link('javascript:alert(1)')$$, 'WhatsApp invite link');
select public.coach_set_team_chat_link(' https://chat.whatsapp.com/Fake123 ');
select public.coach_set_team_chat_link('https://chat.whatsapp.com/Fake123');
select pg_temp.chk('team chat: an admin reads it back in Setup',
  public.coach_team_chat_link() = 'https://chat.whatsapp.com/Fake123');
select pg_temp.chk('team chat: an admin without a membership gets no member invite',
  public.my_team_chat_link() is null);
reset role;
select pg_temp.chk('team chat: the log says who added it, once, without the link',
  (select array_agg(summary) = array['Added the team WhatsApp link'] from public.activity_log
    where actor = :'tc_admin' and action = 'settings')
  and not exists (select 1 from public.activity_log where summary || details::text like '%Fake123%'));

select pg_temp.as_user(:'tc_dropin');
set local role authenticated;
select pg_temp.chk('team chat: someone without a membership does not get the link', public.my_team_chat_link() is null);
select pg_temp.fails('team chat: ...or read the table', 'select * from public.team_chat', 'permission denied');
reset role;
select pg_temp.as_user(null);
select pg_temp.fails('team chat: a visitor cannot ask for it', 'select public.my_team_chat_link()',
  'permission denied', 'anon');
select pg_temp.fails('team chat: ...or read the table', 'select * from public.team_chat', 'permission denied', 'anon');

select pg_temp.as_user(:'tc_member');
select pg_temp.chk('team chat: a current member gets the link',
  public.my_team_chat_link() = 'https://chat.whatsapp.com/Fake123');
update public.memberships set status = 'incomplete' where user_id = :'tc_member';
select pg_temp.chk('team chat: not while the first payment is unfinished', public.my_team_chat_link() is null);
update public.memberships set status = 'canceled' where user_id = :'tc_member';
select pg_temp.chk('team chat: not after the membership ends', public.my_team_chat_link() is null);
update public.memberships set status = 'active', cancel_at_period_end = true,
  current_period_end = now() - interval '1 minute' where user_id = :'tc_member';
select pg_temp.chk('team chat: ...or once its last day has passed', public.my_team_chat_link() is null);
update public.memberships set cancel_at_period_end = false, current_period_end = now() + interval '20 days'
  where user_id = :'tc_member';
update public.profiles set tier_id = (select id from public.tiers where not can_sign_up limit 1)
  where id = :'tc_member';
select pg_temp.chk('team chat: a blocked member does not get the link',
  public.is_suspended(:'tc_member') and public.my_team_chat_link() is null);

select pg_temp.as_user(:'tc_admin');
select public.coach_set_team_chat_link('');
select pg_temp.chk('team chat: clearing the field removes the link',
  public.coach_team_chat_link() is null and not exists (select 1 from public.team_chat));
select pg_temp.as_user(null);
rollback;
