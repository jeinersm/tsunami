-- How long old records are kept (James, Dec 23 2026; gold star plan F16). A nightly job deletes what is past its limit:
--  * emails and phone alerts, sent or not: 90 days after they were written. One that never went out is given up on
--    within 2 days (email_give_up_old, push_batch), so nothing deleted here could still be sent.
--  * tries of a discount code: 30 days. The limit on tries only looks back an hour.
--  * the coaches' activity log: 2 years.
-- Payments and refunds are kept at least 7 years for the club's tax records, so nothing deletes them. Signups and
-- attendance have no limit yet. The limits are also in the privacy policy (PRIVACY_POLICY_DRAFT.md): change both.

create function public.prune_old_records() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare n bigint; gone jsonb := '{}'::jsonb;
begin
  delete from public.email_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('emails', n);
  delete from public.push_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('phone_alerts', n);
  delete from public.discount_code_tries where tried_at < now() - interval '30 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('discount_code_tries', n);
  delete from public.activity_log where at < now() - interval '2 years';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('activity_log', n);
  return gone;
end;
$$;

-- Only the scheduled job runs it.
revoke all on function public.prune_old_records() from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 3:47 AM Pacific in winter, after the nightly backup is due
    perform cron.schedule('old-records-retention', '47 11 * * *', 'select public.prune_old_records()');
  end if;
end;
$$;
