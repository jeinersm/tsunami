-- Video clips (D7, docs/gold-star-plan.md): external video links (e.g. YouTube) attached to a play or skill.
-- Nothing loads from the video site until a player taps the link. Tables stay locked behind security definer RPCs.

create table public.video_clips (
  id uuid primary key default gen_random_uuid(),
  target_kind text not null check (target_kind in ('play', 'skill')),
  target_id text not null check (length(target_id) between 1 and 80),
  title text not null check (length(title) between 1 and 120),
  url text not null check (url ~ '^https://[A-Za-z0-9.-]+' and length(url) <= 400),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.video_clips is
  'External video clip links attached to a play or skill. Opened only when a player taps the link.';
create index video_clips_target_idx on public.video_clips (target_kind, target_id, created_at);
create index video_clips_author_idx on public.video_clips (created_by);

alter table public.video_clips enable row level security;
revoke all on public.video_clips from anon, authenticated;

create function public.my_video_clips() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare can_plays boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  can_plays := public.can_see_plays();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'target_kind', v.target_kind,
      'target_id', v.target_id,
      'title', v.title,
      'url', v.url
    ) order by v.created_at, v.id)
    from public.video_clips v
    where v.target_kind = 'skill' or (
      v.target_kind = 'play' and can_plays and exists (
        select 1 from public.plays p where p.id::text = v.target_id and p.removed_at is null
      )
    )
  ), '[]'::jsonb);
end;
$$;
comment on function public.my_video_clips() is
  'Returns video clip links visible to the caller (skill clips for all members; play clips only if plays are open).';

create function public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  clean_title text := trim(coalesce(p_title, ''));
  clean_url text := trim(coalesce(p_url, ''));
  new_id uuid;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_kind is null or p_kind not in ('play', 'skill') then
    raise exception 'Clip must attach to a play or skill.';
  end if;
  if clean_title = '' or length(clean_title) > 120 then
    raise exception 'Enter a clip title (120 characters or fewer).';
  end if;
  if clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400 then
    raise exception 'Enter a valid https:// video link.';
  end if;
  if p_kind = 'play' then
    if p_target is null or p_target !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Play not found.';
    end if;
    if not exists (select 1 from public.plays where id = p_target::uuid and removed_at is null) then
      raise exception 'Play not found.';
    end if;
  elsif not exists (select 1 from public.skills where id = p_target) then
    raise exception 'Skill not found.';
  end if;
  insert into public.video_clips (target_kind, target_id, title, url, created_by)
  values (p_kind, p_target, clean_title, clean_url, auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'video_clip', null, null, 'Added video clip: ' || clean_title);
  return new_id;
end;
$$;
comment on function public.coach_save_video_clip(text, text, text, text) is
  'Coach-only: attaches an external https:// video clip link to a play or skill.';

create function public.coach_remove_video_clip(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare clip_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  delete from public.video_clips where id = p_id returning title into clip_title;
  if clip_title is null then raise exception 'Clip not found.'; end if;
  perform public.log_action(auth.uid(), 'video_clip', null, null, 'Removed video clip: ' || clip_title);
end;
$$;
comment on function public.coach_remove_video_clip(uuid) is
  'Coach-only: removes a video clip link.';

revoke execute on function public.my_video_clips(), public.coach_save_video_clip(text, text, text, text),
  public.coach_remove_video_clip(uuid) from public, anon;
grant execute on function public.my_video_clips(), public.coach_save_video_clip(text, text, text, text),
  public.coach_remove_video_clip(uuid) to authenticated;
