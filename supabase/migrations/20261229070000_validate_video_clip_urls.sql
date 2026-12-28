-- Keep video destinations as plain HTTPS links. A legacy invalid row stays available for staff to remove.
create function public.valid_video_clip_url(p_url text) returns boolean
language sql immutable strict set search_path = '' as $$
  select length(p_url) <= 400
    and p_url ~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?([/?#].*)?$'
    and p_url !~ U&'[[:space:][:cntrl:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]'
    and strpos(p_url, chr(92)) = 0;
$$;
revoke all on function public.valid_video_clip_url(text) from public, anon, authenticated;

-- The constraint protects new writes without failing an upgrade that has an older malformed clip.
alter table public.video_clips add constraint video_clips_url_format_check
  check (public.valid_video_clip_url(url)) not valid;

create or replace function public.my_video_clips() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  can_plays boolean;
  staff boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  can_plays := public.can_see_plays();
  staff := public.is_staff();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'target_kind', v.target_kind,
      'target_id', v.target_id,
      'title', v.title,
      'url', case when link.valid then v.url end
    ) order by v.created_at, v.id)
    from public.video_clips v
    cross join lateral (select public.valid_video_clip_url(v.url) as valid) link
    where (link.valid or staff) and (
      v.target_kind = 'skill' or (
        v.target_kind = 'play' and can_plays and exists (
          select 1 from public.plays p where p.id::text = v.target_id and p.removed_at is null
        )
      )
    )
  ), '[]'::jsonb);
end;
$$;

create or replace function public.coach_save_video_clip(
  p_kind text, p_target text, p_title text, p_url text
) returns uuid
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
  if not public.valid_video_clip_url(clean_url) then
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
