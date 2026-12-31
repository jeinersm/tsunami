-- The invite link to the team's WhatsApp group. Members get it after they pay and on their Account page.
--
-- Anyone who has the link can ask to join the group, so it isn't in settings, which every account can read. Only two
-- functions read this table, and both check who is asking: my_team_chat_link() for members and coach_team_chat_link()
-- for admins.
create table public.team_chat (
  id integer primary key default 1 constraint team_chat_one_row check (id = 1),
  invite_url text not null constraint team_chat_invite_url_check
    check (invite_url ~ '^https://chat\.whatsapp\.com/[^[:space:]]+$' and char_length(invite_url) <= 300)
);
comment on table public.team_chat is
  'The team WhatsApp invite link, or no row. Read it only through my_team_chat_link() and coach_team_chat_link().';
alter table public.team_chat enable row level security;
revoke all on table public.team_chat from public, anon, authenticated;

-- Null for everyone but a current member who isn't blocked. A paused membership still counts.
create function public.my_team_chat_link() returns text
language sql stable security definer set search_path = '' as $$
  select t.invite_url from public.team_chat t
  where t.id = 1 and public.member_covers(auth.uid(), now()) and not public.is_suspended(auth.uid())
$$;
revoke all on function public.my_team_chat_link() from public, anon;
grant execute on function public.my_team_chat_link() to authenticated;

create function public.coach_team_chat_link() returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (select t.invite_url from public.team_chat t where t.id = 1);
end;
$$;
revoke all on function public.coach_team_chat_link() from public, anon;
grant execute on function public.coach_team_chat_link() to authenticated;

-- Blank removes the link. The activity log says who changed it, without the link itself.
create function public.coach_set_team_chat_link(p_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare url text := nullif(btrim(p_url), ''); before text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if url !~ '^https://chat\.whatsapp\.com/[^[:space:]]+$' or char_length(url) > 300 then
    raise exception 'Use a WhatsApp invite link. It starts with https://chat.whatsapp.com/.';
  end if;
  select t.invite_url into before from public.team_chat t where t.id = 1 for update;
  if url is not distinct from before then return; end if;
  if url is null then
    delete from public.team_chat where id = 1;
  else
    insert into public.team_chat (id, invite_url) values (1, url)
      on conflict (id) do update set invite_url = excluded.invite_url;
  end if;
  perform public.log_action(auth.uid(), 'settings', null, null,
    case when url is null then 'Removed' when before is null then 'Added' else 'Changed' end
      || ' the team WhatsApp link');
end;
$$;
revoke all on function public.coach_set_team_chat_link(text) from public, anon;
grant execute on function public.coach_set_team_chat_link(text) to authenticated;
