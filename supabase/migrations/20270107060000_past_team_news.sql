-- Past team news (James, Dec 31 2026): players can look back at announcements after their last day. Until now an
-- announcement left the app for good on that day, although nothing deleted it.
--
-- The same people as team news: anyone signed in. Whoever posts one can choose to keep it out, and the PDC and admins
-- can hide one, show it again or remove it later. Announcements posted before this migration stay hidden, because
-- whoever wrote them expected them to disappear.
alter table public.team_news add column keep_after boolean not null default false;
alter table public.team_news alter column keep_after set default true;
comment on column public.team_news.keep_after is
  'Whether players can still find it in Past team news once expires_on is over.';
comment on table public.team_news is
  'Club announcements. After expires_on they leave Team news, and Past team news lists them.';

-- The monthly newsletters the board emailed are longer than an announcement and name many teammates. So only players
-- who have been to a practice see them, as with past practice plans (James, Dec 31 2026). Their text can have headings
-- (lines that start with # or ##) and lists (lines that start with -). They are added as content, not by a migration.
alter table public.team_news add column newsletter boolean not null default false;
alter table public.team_news drop constraint team_news_body_check;
alter table public.team_news add constraint team_news_body_check
  check (length(body) between 1 and case when newsletter then 20000 else 600 end);
comment on column public.team_news.newsletter is
  'A monthly newsletter, for players who have been to a practice. created_at is in its month.';

-- The pictures in a newsletter. A line of its text that is only !2 is where picture 2 goes. They are kept here, not in
-- a storage bucket: no address opens one, only news_picture() gives it out, to who can read that newsletter.
create table public.news_pictures (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.team_news(id) on delete cascade,
  place smallint not null constraint news_pictures_place_check check (place between 1 and 99),
  about text not null constraint news_pictures_about_check check (char_length(btrim(about)) between 1 and 300),
  width smallint not null constraint news_pictures_width_check check (width between 1 and 2000),
  height smallint not null constraint news_pictures_height_check check (height between 1 and 4000),
  picture bytea not null constraint news_pictures_picture_check
    check (octet_length(picture) <= 300000 and substring(picture from 1 for 3) = '\xffd8ff'::bytea),
  unique (news_id, place)
);
comment on table public.news_pictures is 'The pictures in a newsletter, as JPEGs without location data.';
comment on column public.news_pictures.about is 'What the picture shows, for people who can''t see it.';
alter table public.news_pictures enable row level security;
revoke all on public.news_pictures from public, anon, authenticated;
grant all on public.news_pictures to service_role;

drop function public.coach_post_team_news(text, text, date, text, text, date, boolean);
create function public.coach_post_team_news(
  p_title text,
  p_body text,
  p_expires_on date,
  p_link_url text default null,
  p_link_label text default null,
  p_starts_on date default null,
  p_pinned boolean default false,
  p_keep_after boolean default true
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
    raise exception 'Choose the last day to show it.';
  end if;
  if p_expires_on < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'The last day to show it can''t be in the past.';
  end if;
  if p_starts_on > p_expires_on then
    raise exception 'The first day has to be on or before the last day.';
  end if;
  if coalesce(p_pinned, false) and not public.feature_enabled('club_notices') then
    raise exception 'Pinned announcements are off. An admin can turn them on in Club tools, Setup, Features.';
  end if;
  if clean_url is not null and (clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400) then
    raise exception 'Enter a valid https:// link.';
  end if;
  if clean_label is not null and length(clean_label) > 60 then
    raise exception 'Keep link labels to 60 characters or fewer.';
  end if;
  insert into public.team_news (title, body, link_url, link_label, starts_on, expires_on, pinned, keep_after,
    created_by)
  values (clean_title, clean_body, clean_url, clean_label, p_starts_on, p_expires_on, coalesce(p_pinned, false),
    coalesce(p_keep_after, true), auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Posted team news: ' || clean_title);
  return new_id;
end;
$$;
comment on function public.coach_post_team_news(text, text, date, text, text, date, boolean, boolean) is
  'Staff only: posts an announcement shown through p_expires_on, and in Past team news after that if p_keep_after.';

create function public.past_team_news() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare staff boolean := public.is_staff(); member boolean := public.can_see_plays();
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'body', x.body, 'link_url', x.link_url,
      'link_label', x.link_label, 'posted_on', x.posted_on, 'hidden', not x.keep_after,
      'newsletter', x.newsletter, 'pictures', (
        select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'place', p.place, 'about', p.about,
          'width', p.width, 'height', p.height) order by p.place), '[]'::jsonb)
        from public.news_pictures p where p.news_id = x.id))
      order by x.posted_on desc, x.created_at desc, x.id desc)
    from (
      select n.*, greatest(n.starts_on, (n.created_at at time zone 'America/Los_Angeles')::date) as posted_on
      from public.team_news n
      where n.expires_on < public.pacific_today() and (n.keep_after or staff) and (member or not n.newsletter)) x
  ), '[]'::jsonb);
end;
$$;
comment on function public.past_team_news() is
  'Announcements whose last day is over, for anyone signed in, and newsletters for who has been to a practice.';

create function public.news_picture(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select translate(encode(p.picture, 'base64'), E'\n', '')
  from public.news_pictures p join public.team_news n on n.id = p.news_id
  where p.id = p_id and n.expires_on < public.pacific_today() and public.can_see_plays()
    and (n.keep_after or public.is_staff())
$$;
comment on function public.news_picture(uuid) is
  'One picture from a past newsletter, as base64, for the people who can read it. Nothing for anyone else.';

create function public.coach_remove_news_picture(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare post_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  delete from public.news_pictures p using public.team_news n where p.id = p_id and n.id = p.news_id
    returning n.title into post_title;
  if post_title is null then raise exception 'That picture is already gone.'; end if;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Removed a picture from past team news: '
    || post_title);
end;
$$;
comment on function public.coach_remove_news_picture(uuid) is
  'Staff only: deletes one picture from a newsletter, such as when someone in it asks.';

create function public.coach_keep_team_news(p_id uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare post_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  update public.team_news set keep_after = coalesce(p_keep, false) where id = p_id returning title into post_title;
  if post_title is null then raise exception 'Announcement not found.'; end if;
  perform public.log_action(auth.uid(), 'team_news', null, null,
    case when p_keep then 'Showed past team news to players: ' else 'Hid past team news from players: ' end
      || post_title);
end;
$$;
comment on function public.coach_keep_team_news(uuid, boolean) is
  'Staff only: hides an announcement from Past team news, or shows it there again.';

revoke all on function public.coach_post_team_news(text, text, date, text, text, date, boolean, boolean),
  public.past_team_news(), public.coach_keep_team_news(uuid, boolean), public.news_picture(uuid),
  public.coach_remove_news_picture(uuid) from public, anon;
grant execute on function public.coach_post_team_news(text, text, date, text, text, date, boolean, boolean),
  public.past_team_news(), public.coach_keep_team_news(uuid, boolean), public.news_picture(uuid),
  public.coach_remove_news_picture(uuid) to authenticated;
