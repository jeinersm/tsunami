-- Teammates sending a newcomer their blessing (20270107100000).
begin;
update public.settings set roster_names = 'been';
\set FW_NEW 'f7000000-0000-0000-0000-000000000001'
\set FW_REG 'f7000000-0000-0000-0000-000000000002'
\set FW_PAL 'f7000000-0000-0000-0000-000000000003'
\set FW_NEXT 'f7000000-0000-0000-0000-000000000011'
\set FW_PAST 'f7000000-0000-0000-0000-000000000012'
insert into auth.users (id, email, raw_user_meta_data) values (:'FW_NEW', 'wn@x.com', '{"full_name":"Wren New"}'),
  (:'FW_REG', 'wr@x.com', '{"full_name":"Rae Regular"}'), (:'FW_PAL', 'wp@x.com', '{"full_name":"Pim Pal"}');
insert into public.practices (id, title, starts_at, ends_at) values
  (:'FW_NEXT', 'Wave Pool', now() + interval '3 days', now() + interval '74 hours'),
  (:'FW_PAST', 'Wave Pool', now() - interval '3 days', now() - interval '70 hours');
insert into public.signups (practice_id, user_id, role, status) values
  (:'FW_PAST', :'FW_REG', 'field', 'confirmed'), (:'FW_PAST', :'FW_PAL', 'field', 'confirmed'),
  (:'FW_NEXT', :'FW_NEW', 'field', 'confirmed'), (:'FW_NEXT', :'FW_REG', 'field', 'confirmed');
select id as fw_spot from public.signups where practice_id = :'FW_NEXT' and user_id = :'FW_NEW' \gset
select id as fw_reg from public.signups where practice_id = :'FW_NEXT' and user_id = :'FW_REG' \gset
create function pg_temp.hello() returns jsonb language sql as $$
  select hello from public.practice_card_summaries(array['f7000000-0000-0000-0000-000000000011'::uuid]) $$;
create function pg_temp.says(p_do text) returns text language plpgsql as $$
begin execute p_do; return 'ok'; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.hello(), pg_temp.says(text) to authenticated;
set role authenticated;

select pg_temp.as_user(:'FW_REG');
select pg_temp.chk('blessing: nobody is told it is someone''s first practice until they say so',
  pg_temp.hello() is null);
select pg_temp.chk('blessing: ...and nobody can send theirs',
  pg_temp.says(format('select public.bless_newcomer(%L)', :'fw_spot')) like 'You can send%');
select pg_temp.chk('blessing: only a newcomer can tell people it is their first',
  pg_temp.says(format('select public.tell_first_practice(%L, true)', :'fw_reg')) like 'This is only for%'
  and pg_temp.says(format('select public.tell_first_practice(%L, true)', :'fw_spot')) like 'This is only for%');

select pg_temp.as_user(:'FW_NEW');
select pg_temp.chk('blessing: a newcomer with a spot is asked',
  pg_temp.hello() = jsonb_build_object('signup', :'fw_spot', 'told', false, 'blessings', 0,
    'wants_walk', false, 'walker', null));
select public.tell_first_practice(:'fw_spot', true), public.tell_first_practice(:'fw_spot', true);
select pg_temp.chk('blessing: ...and then the others know', (pg_temp.hello() ->> 'told')::boolean);
select pg_temp.chk('blessing: nobody sends one to themselves',
  pg_temp.says(format('select public.bless_newcomer(%L)', :'fw_spot')) like 'You can send%');

select pg_temp.as_user(:'FW_PAL');
select pg_temp.chk('blessing: someone who is not going isn''t told and can''t send one', pg_temp.hello() is null
  and pg_temp.says(format('select public.bless_newcomer(%L)', :'fw_spot')) like 'You can send%');

select pg_temp.as_user(:'FW_REG');
select pg_temp.chk('blessing: someone going sees the newcomer''s first name',
  pg_temp.hello() = jsonb_build_object('newcomers', jsonb_build_array(
    jsonb_build_object('signup', :'fw_spot', 'name', 'Wren', 'sent', false, 'walk', null))));
select public.bless_newcomer(:'fw_spot'), public.bless_newcomer(:'fw_spot');
select pg_temp.chk('blessing: ...and that they sent theirs', (pg_temp.hello() #>> '{newcomers,0,sent}')::boolean);
select pg_temp.chk('blessing: the tables can''t be read',
  pg_temp.says('select 1 from public.first_practice_blessings') like 'permission denied%'
  and pg_temp.says('select 1 from public.first_practice_news') like 'permission denied%');

select pg_temp.as_user(:'FW_NEW');
select pg_temp.chk('blessing: two taps are one blessing, and the newcomer sees the number and not who',
  pg_temp.hello() = jsonb_build_object('signup', :'fw_spot', 'told', true, 'blessings', 1,
    'wants_walk', false, 'walker', null));

reset role;
update public.settings set roster_names = 'numbers';
set role authenticated;
select pg_temp.as_user(:'FW_REG');
select pg_temp.chk('blessing: with names hidden from players, nobody is named', pg_temp.hello() is null
  and pg_temp.says(format('select public.bless_newcomer(%L)', :'fw_spot')) like 'You can send%');
reset role;
update public.settings set roster_names = 'been';
set role authenticated;

select pg_temp.as_user(:'FW_NEW');
select public.tell_first_practice(:'fw_spot', false);
select pg_temp.chk('blessing: a newcomer can take it back, and the blessings go too',
  pg_temp.hello() = jsonb_build_object('signup', :'fw_spot', 'told', false, 'blessings', 0,
    'wants_walk', false, 'walker', null));
select public.tell_first_practice(:'fw_spot', true);

reset role;
select pg_temp.as_user(null);
insert into auth.users (id, email, raw_user_meta_data)
  select ('f7000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'w' || n || '@x.com',
    '{"full_name":"Extra Player"}' from generate_series(1, 4) n;
insert into public.signups (practice_id, user_id, role, status)
  select :'FW_NEXT', ('f7000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'field', 'confirmed'
  from generate_series(1, 4) n;
select pg_temp.chk('blessing: the card names more than three people, so the pool can show them',
  (select jsonb_array_length(preview) from public.practice_card_summaries(array[:'FW_NEXT'::uuid])) = 6);
update public.signups set status = 'cancelled' where id = :'fw_spot';
set role authenticated;
select pg_temp.as_user(:'FW_REG');
select pg_temp.chk('blessing: a newcomer who cancels is no longer announced', pg_temp.hello() is null);
reset role;
select pg_temp.as_user(null);
update public.practices set starts_at = now() - interval '9 days', ends_at = now() - interval '8 days'
  where id = :'FW_NEXT';
select public.prune_old_records();
select pg_temp.chk('blessing: cleared a week after the practice',
  not exists (select 1 from public.first_practice_news));
rollback;
