-- Hotfix: close_account() wipes allergies, cap_numbers, season flags, and push queues, and fails if a new
-- non-structural column is added to public.profiles without being handled in close_account().
begin;
\set CA_P 92aa0000-0000-0000-0000-0000000000a1
select pg_temp.acct(:'CA_P', 'Close', 'Test', date '1990-01-01');
update public.profiles
  set allergies = 'Peanuts',
      medical_notes = 'Asthma',
      cap_numbers = array['7', '12'],
      cap_numbers_added = '{"7":"2026-12-01","12":"2026-12-01"}'::jsonb,
      season_notes_off = true,
      season_match_on = true,
      abc_cert_expires = '2099-01-01'
  where id = :'CA_P';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CA_P', 'https://push.example.test/close-account', 'k', 'a');
insert into public.push_outbox (user_id, kind, title, body)
  values (:'CA_P', 'test', 'Hello', 'World');

select public.close_account(:'CA_P');

select pg_temp.chk('close_account: allergies, cap_numbers, season flags, and push queues are wiped',
  (select allergies is null and medical_notes is null and cap_numbers is null and cap_numbers_added is null
          and not season_notes_off and not season_match_on and abc_cert_expires is null
     from public.profiles where id = :'CA_P')
  and not exists (select 1 from public.push_subscriptions where user_id = :'CA_P')
  and not exists (select 1 from public.push_outbox where user_id = :'CA_P'));

-- Guard against future profile columns silently leaking PII after account closure.
select pg_temp.chk('close_account: every non-structural profiles column is explicitly handled',
  not exists (
    select 1
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'profiles'
      and c.column_name not in ('id', 'role', 'created_at', 'closed_at', 'stripe_customer_id',
                                'code_of_conduct_at', 'profile_confirmed_at', 'first_spot_at',
                                -- Admins' yes or no on what a new account may do; forget_closed_events() clears the
                                -- certificate, in an update of its own.
                                'new_player', 'cleared', 'approved_for', 'abc_cert_expires',
                                -- Turned off by hide_emptied_pronouns() when the pronouns are wiped.
                                'pronouns_shown')
      and position(c.column_name in pg_get_functiondef('public.close_account(uuid)'::regprocedure)) = 0
      and not exists (
        select 1 from pg_trigger t
        where t.tgrelid = 'public.profiles'::regclass and not t.tgisinternal and t.tgenabled in ('O', 'A')
          and pg_get_triggerdef(t.oid) like '% BEFORE UPDATE OF closed_at ON %'
          and pg_get_functiondef(t.tgfoid) ~ ('\mnew\.' || c.column_name || '\M\s*:=')
      )
  ));
rollback;

