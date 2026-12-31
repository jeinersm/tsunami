-- Downloading a saved voting list goes in the activity log, like the other downloads of members' details
-- (staff_log_export). It has its own function so the line can name the meeting from the saved list itself.
create function public.coach_log_voting_list_download(p_id uuid) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare what text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select 'Downloaded the voting list for ' || l.meeting || ', ' || to_char(l.held_on, 'Mon FMDD, YYYY') into what
    from public.voting_lists l where l.id = p_id;
  if what is null then raise exception 'That voting list was removed. Reload the page.'; end if;
  perform public.log_action(auth.uid(), 'details_exported', null, null, what);
end;
$$;
revoke all on function public.coach_log_voting_list_download(uuid) from public, anon;
grant execute on function public.coach_log_voting_list_download(uuid) to authenticated, service_role;
