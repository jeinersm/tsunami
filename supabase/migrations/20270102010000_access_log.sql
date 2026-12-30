-- The activity log also says who opened a money report and who took members' details out of the app.
--
-- Changes and refunds were logged already (013). Reading was not. Every admin can open every report, so that any
-- officer can fill in for another; this log is what keeps that accountable. It blocks nobody.
--   * Opening the Money or Treasurer report is logged here, in the database, when the figures are read.
--   * Saving a file of members' details, or copying their emails, is logged by the button (staff_log_export).
-- Lines hold what was opened and for which dates, never the figures or the details themselves. They are kept for two
-- years, like the rest of the log.

-- The page reads a report again whenever it refreshes, so the same report counts once every 30 minutes.
create function public.log_report_opened(p_report text, p_from date, p_to date) returns void
language plpgsql security definer set search_path = '' as $$
declare line text := 'Opened the ' || p_report || ' report'
  || case when p_from is not null and p_to is not null
    then ', ' || to_char(p_from, 'Mon FMDD, YYYY') || ' to ' || to_char(p_to, 'Mon FMDD, YYYY') else '' end;
begin
  if auth.uid() is null or exists (select 1 from public.activity_log a
      where a.at > now() - interval '30 minutes' and a.actor = auth.uid()
        and a.action = 'report_opened' and a.summary = line) then
    return;
  end if;
  perform public.log_action(auth.uid(), 'report_opened', null, null, line);
end;
$$;
revoke all on function public.log_report_opened(text, date, date) from public, anon, authenticated;

-- The reports keep their figures under a private name. The one a page calls logs the visit, then reads them.
alter function public.admin_treasurer_summary(date, date) rename to treasurer_summary;
revoke all on function public.treasurer_summary(date, date) from public, anon, authenticated;
create function public.admin_treasurer_summary(p_start date, p_end date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  result := public.treasurer_summary(p_start, p_end);
  perform public.log_report_opened('Treasurer', p_start, p_end);
  return result;
end;
$$;
revoke all on function public.admin_treasurer_summary(date, date) from public, anon;
grant execute on function public.admin_treasurer_summary(date, date) to authenticated;

alter function public.coach_money_report(date, date) rename to money_report;
revoke all on function public.money_report(date, date) from public, anon, authenticated;
create function public.coach_money_report(p_from date, p_to date)
returns table(month date, category text, payments integer, gross_cents integer, refunds_cents integer,
  fees_cents integer, net_cents integer, fees_unknown integer)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Coaches only.'; end if;
  perform public.log_report_opened('Money', p_from, p_to);
  return query select * from public.money_report(p_from, p_to);
end;
$$;
revoke all on function public.coach_money_report(date, date) from public, anon;
grant execute on function public.coach_money_report(date, date) to authenticated;

-- The buttons that save members' details call this first, and save nothing if it fails. A coach can save a practice's
-- roster; the rest is for admins.
create function public.staff_log_export(p_what text, p_practice uuid default null, p_from date default null,
  p_to date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare line text; session text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_what in ('roster', 'roster_emails') then
    session := public.session_label(p_practice);
    if session is null then raise exception 'That practice is gone. Reload the page.'; end if;
    line := case p_what when 'roster' then 'Downloaded the roster of ' else 'Copied player emails for ' end || session;
  else
    if not public.is_admin() then raise exception 'Admins only.'; end if;
    line := case p_what
      when 'payments' then 'Downloaded every payment'
      when 'volunteers' then 'Downloaded the volunteer record'
      when 'member_register' then 'Downloaded the member register'
      when 'renewal_handoff' then 'Downloaded the TeamUp renewal handoff'
      when 'member_emails' then 'Copied member emails from the Members page' end;
    if line is null then raise exception 'Unknown download.'; end if;
    if p_from is not null and p_to is not null then
      line := line || ', ' || to_char(p_from, 'Mon FMDD, YYYY') || ' to ' || to_char(p_to, 'Mon FMDD, YYYY');
    end if;
  end if;
  perform public.log_action(auth.uid(), 'details_exported', null,
    case when session is not null then p_practice end, line);
end;
$$;
revoke all on function public.staff_log_export(text, uuid, date, date) from public, anon;
grant execute on function public.staff_log_export(text, uuid, date, date) to authenticated;

-- Reports, Activity can show only the sensitive lines: reports opened, details taken out, and refunds.
drop function public.coach_activity(uuid, bigint, integer);
create function public.coach_activity(p_user uuid default null, p_before bigint default null, p_limit integer
  default 200, p_sensitive boolean default false)
returns table(id bigint, at timestamptz, actor_name text, action text, subject_user uuid, subject_name text,
  practice_id uuid, summary text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
    select a.id, a.at, a.actor_name, a.action, a.subject_user, a.subject_name, a.practice_id, a.summary
    from public.activity_log a
    where (p_user is null or a.subject_user = p_user) and (p_before is null or a.id < p_before)
      and (not coalesce(p_sensitive, false)
        or a.action in ('report_opened', 'details_exported', 'refund', 'pack_refund')
        -- A refund as account credit, and a player taken off a practice with money back.
        or (a.action = 'account_credit' and a.summary like 'Refunded %')
        or (a.action = 'player_removed' and a.summary ~ '\([1-9]\d*% refund\)$'))
    order by a.id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;
revoke all on function public.coach_activity(uuid, bigint, integer, boolean) from public, anon;
grant execute on function public.coach_activity(uuid, bigint, integer, boolean) to authenticated;
