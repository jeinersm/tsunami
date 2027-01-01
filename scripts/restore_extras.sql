-- Run once after restoring a nightly backup into a new Supabase project (README.md, "Backups").
-- `supabase db dump` leaves out Supabase's own schemas, so what the app adds there is not in a backup:
--   * the three triggers on auth.users: profile creation, TeamUp history linking, and pending staff invites;
--   * the scheduled jobs (pg_cron), which must be registered again after restoring.
-- The functions they call are in the backup. Safe to run more than once.

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists zz_teamup_auto_link on auth.users;
create trigger zz_teamup_auto_link after insert or update of email, email_confirmed_at on auth.users
  for each row execute function teamup.on_auth_user();

do $$
begin
  if to_regprocedure('public.on_auth_user_staff_invite()') is not null then
    drop trigger if exists zzz_staff_invite on auth.users;
    create trigger zzz_staff_invite after insert or update of email, email_confirmed_at on auth.users
      for each row execute function public.on_auth_user_staff_invite();
  end if;
  if to_regprocedure('public.on_auth_user_board_invite()') is not null then
    drop trigger if exists zzzz_board_invite on auth.users;
    create trigger zzzz_board_invite after insert or update of email, email_confirmed_at on auth.users
      for each row execute function public.on_auth_user_board_invite();
  end if;
  if to_regprocedure('public.on_auth_user_approved()') is not null then
    drop trigger if exists zzzzz_approved_email on auth.users;
    create trigger zzzzz_approved_email after insert or update of email, email_confirmed_at on auth.users
      for each row execute function public.on_auth_user_approved();
  end if;
  -- Roles' settings aren't in a backup either. Without this one, accounts waiting for approval can read the API.
  if to_regprocedure('public.check_door()') is not null
      and exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.check_door';
    notify pgrst, 'reload config';
  end if;
end;
$$;

create extension if not exists pg_cron;
create extension if not exists pg_net;
-- Restore the schedules defined by the restored schema. An older backup may not
-- have the later workers yet. Scheduling by name also updates an existing job.
do $$
declare job record;
begin
  for job in select * from (values
    ('expire-holds', '* * * * *', 'public.expire_holds()', 'select public.expire_holds()'),
    ('practice-reminders', '*/5 * * * *', 'public.queue_practice_reminders()',
      'select public.queue_practice_reminders()'),
    ('first-practice-messages', '*/5 * * * *', 'public.queue_first_practice_messages()',
      'select public.queue_first_practice_messages()'),
    ('club-news', '*/5 * * * *', 'public.queue_club_news()', 'select public.queue_club_news()'),
    ('call-for-goalies', '*/15 * * * *', 'public.queue_goalie_calls()', 'select public.queue_goalie_calls()'),
    ('host-questions', '11 18 * * *', 'public.queue_host_questions()', 'select public.queue_host_questions()'),
    ('membership-reminders', '17 17 * * *', 'public.queue_membership_reminders()', 'select public.queue_membership_reminders()'),
    ('money-check', '23 11 * * *', 'public.request_money_check()', 'select public.request_money_check()'),
    ('push-alerts', '* * * * *', 'public.request_push_send()', 'select public.request_push_send()'),
    ('email-send', '* * * * *', 'public.request_email_send()', 'select public.request_email_send()'),
    ('old-records-retention', '47 11 * * *', 'public.prune_old_records()', 'select public.prune_old_records()'),
    ('refund-retry', '41 * * * *', 'public.request_refund_send()', 'select public.request_refund_send()'),
    ('tournament-payments', '7 17 * * *', 'public.run_tournament_payments()',
      'select public.run_tournament_payments()'),
    ('teamup-import-retention', '23 * * * *', 'public.prune_teamup_imports()', 'select public.prune_teamup_imports()'),
    ('teamup-import-publish', '* * * * *', 'public.process_teamup_import_queue()',
      'set statement_timeout = ''5min''; select public.process_teamup_import_queue()'),
    ('booking-checkout-retention', '17 * * * *', 'public.prune_booking_checkout_requests()',
      'select public.prune_booking_checkout_requests()'),
    ('app-errors-retention', '53 11 * * *', 'public.prune_app_errors()', 'select public.prune_app_errors()'),
    ('problem-cases', '*/5 * * * *', 'public.tell_new_cases()', 'select public.tell_new_cases()'),
    ('cases-to-claude', '*/5 * * * *', 'public.send_cases_to_claude()', 'select public.send_cases_to_claude()'),
    ('app-health', '*/5 * * * *', 'public.check_app_health()', 'select public.check_app_health()')
  ) as jobs(name,cadence,worker,command)
  loop
    if to_regprocedure(job.worker) is not null then
      perform cron.schedule(job.name,job.cadence,job.command);
    end if;
  end loop;
  if to_regprocedure('teamup.import_worker_healthy()') is not null then
    update teamup.import_worker_config set available=true, last_worker_run_at=clock_timestamp() where singleton;
  end if;
end;
$$;

-- Set project_url and per-worker cron tokens in Vault after verifying the restored target:
--   money_check_token, send_email_token, send_push_token, send_refunds_token
-- (send_* workers fall back to money_check_token only until their dedicated Vault secret is set).
