-- Wave 2 PR 2: explicit formation on public.plays and in-place rename via p_id in coach_save_play.
-- Keeps practice_plays attachments intact when a coach renames a play.

alter table public.plays
  add column formation text not null default '6v6'
  check (formation in ('6v5', '6v6', 'transition'));

update public.plays set formation = case
  when lower(title) ~ '6[\s-]*on[\s-]*5|6v5|man[\s-]*(up|down)' then '6v5'
  when lower(title) ~ 'transition|counter|3[\s-]*on[\s-]*2|3v2|fast\s*break' then 'transition'
  else '6v6'
end;

create or replace function public.my_plays() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then
    return jsonb_build_object('allowed', false, 'plays', '[]'::jsonb, 'plans', '{}'::jsonb);
  end if;
  return jsonb_build_object('allowed', true,
    'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'kind', kind,
        'formation', formation, 'steps', jsonb_array_length(body -> 'steps')) order by lower(title)), '[]'::jsonb)
      from public.plays where removed_at is null),
    'plans', (select coalesce(jsonb_object_agg(practice_id, ids), '{}'::jsonb) from (
      select pp.practice_id, jsonb_agg(pp.play_id order by pp.sort) as ids
      from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        join public.practices pr on pr.id = pp.practice_id and pr.ends_at > now() - interval '1 day'
      group by pp.practice_id) x));
end;
$$;

create or replace function public.play_details(p_play uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare found jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then raise exception 'Plays open up after your first practice.'; end if;
  select jsonb_build_object('id', id, 'title', title, 'kind', kind, 'formation', formation, 'body', body) into found
  from public.plays where id = p_play and removed_at is null;
  if found is null then raise exception 'That play isn''t here any more.'; end if;
  return found;
end;
$$;

drop function public.coach_save_play(text, text, jsonb);

-- Updates and renames keep practice-plan links. File imports and older clients can still replace by title.
-- The editor refuses a duplicate when creating a new play.
create function public.coach_save_play(
  p_title text,
  p_kind text,
  p_body jsonb,
  p_formation text default '6v6',
  p_id uuid default null,
  p_allow_replace boolean default true
) returns uuid
language plpgsql security definer set search_path = public as $$
declare name text := trim(coalesce(p_title, '')); why text; saved uuid; replaced boolean := false;
  old_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if length(name) not between 1 and 80 then raise exception 'Give the play a name of up to 80 letters.'; end if;
  if p_kind is null or p_kind not in ('steps', 'ball') then raise exception 'This isn''t a play file.'; end if;
  if p_formation is null or p_formation not in ('6v5', '6v6', 'transition') then
    raise exception 'Formation must be 6v5, 6v6, or transition.';
  end if;
  why := public.play_problem(p_body);
  if why is not null then raise exception '%', why; end if;
  if p_id is not null then
    select title into old_title from public.plays where id = p_id and removed_at is null for update;
    if old_title is null then raise exception 'That play isn''t here any more.'; end if;
    if exists (select 1 from public.plays where lower(title) = lower(name) and removed_at is null and id <> p_id) then
      raise exception 'Another play already has that name.';
    end if;
    update public.plays
      set title = name, kind = p_kind, formation = p_formation, body = p_body, updated_at = now()
      where id = p_id
      returning id into saved;
    replaced := true;
  else
    insert into public.plays as p (title, kind, formation, body) values (name, p_kind, p_formation, p_body)
    on conflict (lower(title)) where removed_at is null
      do update set title = excluded.title, kind = excluded.kind, formation = excluded.formation,
        body = excluded.body, updated_at = now()
      where p_allow_replace
    returning p.id, p.xmax <> 0 into saved, replaced;
    if not found then raise exception 'Another play already has that name.'; end if;
  end if;
  perform public.log_action(auth.uid(), 'play_save', null, null,
    case
      when old_title is not null and lower(old_title) <> lower(name) then
        'Renamed the play ' || old_title || ' to ' || name
      when replaced then 'Replaced the play ' || name
      else 'Added the play ' || name
    end);
  return saved;
end;
$$;

revoke execute on function public.coach_save_play(text, text, jsonb, text, uuid, boolean) from public, anon;
grant execute on function public.coach_save_play(text, text, jsonb, text, uuid, boolean) to authenticated;
