-- Team news & club socials (D8, docs/gold-star-plan.md): coach-posted announcements that auto-expire after a date.
-- Tables stay locked behind security definer RPCs; authenticated members read active posts via team_news_feed().

create table public.team_news (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 600),
  link_url text check (link_url is null or (link_url ~ '^https://[A-Za-z0-9.-]+' and length(link_url) <= 400)),
  link_label text check (link_label is null or length(link_label) between 1 and 60),
  expires_on date not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.team_news is
  'Coach-posted club announcements that disappear automatically after expires_on.';
create index team_news_expires_idx on public.team_news (expires_on, created_at desc);
create index team_news_author_idx on public.team_news (created_by);

alter table public.team_news enable row level security;
revoke all on public.team_news from anon, authenticated;

create function public.team_news_feed() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'link_url', n.link_url,
      'link_label', n.link_label,
      'expires_on', n.expires_on,
      'created_at', n.created_at
    ) order by n.created_at desc, n.id desc)
    from public.team_news n
    where n.expires_on >= today
  ), '[]'::jsonb);
end;
$$;
comment on function public.team_news_feed() is
  'Returns non-expired club announcements for signed-in members.';

create function public.coach_post_team_news(
  p_title text,
  p_body text,
  p_expires_on date,
  p_link_url text default null,
  p_link_label text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  clean_title text := trim(coalesce(p_title, ''));
  clean_body text := trim(coalesce(p_body, ''));
  clean_url text := nullif(trim(coalesce(p_link_url, '')), '');
  clean_label text := nullif(trim(coalesce(p_link_label, '')), '');
  new_id uuid;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if clean_title = '' or length(clean_title) > 120 then
    raise exception 'Enter a headline (120 characters or fewer).';
  end if;
  if clean_body = '' or length(clean_body) > 600 then
    raise exception 'Enter announcement text (600 characters or fewer).';
  end if;
  if p_expires_on is null then
    raise exception 'Choose an expiry date.';
  end if;
  if p_expires_on < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Choose today or a future expiry date.';
  end if;
  if clean_url is not null and (clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400) then
    raise exception 'Enter a valid https:// link.';
  end if;
  if clean_label is not null and length(clean_label) > 60 then
    raise exception 'Keep link labels to 60 characters or fewer.';
  end if;
  insert into public.team_news (title, body, link_url, link_label, expires_on, created_by)
  values (clean_title, clean_body, clean_url, clean_label, p_expires_on, auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Posted team news: ' || clean_title);
  return new_id;
end;
$$;
comment on function public.coach_post_team_news(text, text, date, text, text) is
  'Coach-only: posts a club announcement that automatically expires after p_expires_on.';

create function public.coach_remove_team_news(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare post_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  delete from public.team_news where id = p_id returning title into post_title;
  if post_title is null then raise exception 'Announcement not found.'; end if;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Removed team news: ' || post_title);
end;
$$;
comment on function public.coach_remove_team_news(uuid) is
  'Coach-only: removes a club announcement early.';

revoke execute on function public.team_news_feed(),
  public.coach_post_team_news(text, text, date, text, text),
  public.coach_remove_team_news(uuid) from public, anon;
grant execute on function public.team_news_feed(),
  public.coach_post_team_news(text, text, date, text, text),
  public.coach_remove_team_news(uuid) to authenticated;
