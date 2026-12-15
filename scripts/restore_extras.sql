-- Run once after restoring a nightly backup into a new Supabase project (README.md, "Backups").
-- `supabase db dump` leaves out Supabase's own schemas, so two things the app adds there are not in a backup:
--   * the two triggers on auth.users: one makes a profile for each new account, one links their TeamUp history;
--   * the scheduled jobs (pg_cron): hold expiry, membership reminders and the nightly money check.
-- The functions they call are in the backup. Safe to run more than once.

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists zz_teamup_auto_link on auth.users;
create trigger zz_teamup_auto_link after insert or update of email, email_confirmed_at on auth.users
  for each row execute function teamup.on_auth_user();

create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobname) from cron.job where jobname in ('expire-holds', 'membership-reminders', 'money-check');
select cron.schedule('expire-holds', '*/5 * * * *', 'select public.expire_holds()');
select cron.schedule('membership-reminders', '17 17 * * *', 'select public.queue_membership_reminders()');
select cron.schedule('money-check', '23 11 * * *', 'select public.request_money_check()');   -- 3:23 AM Pacific (PST)

-- Still to do by hand (README.md, "Backups"): add the two Vault secrets the money check uses (project_url and
-- money_check_token); they are not stored in backups.
