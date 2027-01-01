-- Two ways for experienced players to give something back (James, Dec 31): send the Player Development Committee a play
-- they drew, and offer to help with one skill at a practice they have a spot in.

-- ---- Suggest a play ----
create table public.play_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(title) between 1 and 80),
  kind text not null check (kind in ('steps', 'ball')),
  formation text not null check (formation in ('6v5', '6v6', 'transition')),
  body jsonb not null,
  note text not null default '' check (length(note) <= 500),
  show_name boolean not null default true,
  status text not null default 'waiting' check (status in ('waiting', 'added', 'not_now')),
  answer text not null default '' check (length(answer) <= 500),
  play_id uuid references public.plays(id) on delete set null,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid references public.profiles(id) on delete set null,
  check ((status = 'waiting') = (answered_at is null))
);
comment on table public.play_suggestions is
  'Plays players drew and sent in. Read only by the player who sent one and by staff, through my_play_suggestions and '
  'coach_play_suggestions.';
create index play_suggestions_user on public.play_suggestions (user_id);
create index play_suggestions_play on public.play_suggestions (play_id);
create index play_suggestions_answered_by on public.play_suggestions (answered_by);
create index play_suggestions_waiting on public.play_suggestions (created_at) where status = 'waiting';
alter table public.play_suggestions enable row level security;
revoke all on table public.play_suggestions from public, anon, authenticated;
grant all on table public.play_suggestions to service_role;

alter table public.plays add column suggested_by uuid references public.profiles(id) on delete set null;
create index plays_suggested_by on public.plays (suggested_by);
comment on column public.plays.suggested_by is 'Who suggested the play, if they said their name can be shown with it.';

-- A new suggestion, or a change to one that is still waiting.
create function public.suggest_play(p_title text, p_kind text, p_body jsonb, p_formation text, p_note text,
  p_show_name boolean, p_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); name text := btrim(coalesce(p_title, '')); words text := btrim(coalesce(p_note, ''));
  why text; saved uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then raise exception 'Plays open up after your first practice.'; end if;
  if length(name) not between 1 and 80 then raise exception 'Give the play a name of up to 80 letters.'; end if;
  if p_kind is null or p_kind not in ('steps', 'ball') then raise exception 'This isn''t a play file.'; end if;
  if p_formation is null or p_formation not in ('6v5', '6v6', 'transition') then
    raise exception 'Formation must be 6v5, 6v6, or transition.';
  end if;
  if length(words) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  why := public.play_problem(p_body);
  if why is not null then raise exception '%', why; end if;
  if p_id is not null then
    update public.play_suggestions set title = name, kind = p_kind, formation = p_formation, body = p_body,
        note = words, show_name = coalesce(p_show_name, true)
      where id = p_id and user_id = me and status = 'waiting' returning id into saved;
    if saved is null then raise exception 'This play has already been answered. Reload the page.'; end if;
    return saved;
  end if;
  -- One at a time for each player, so two taps can't get past the limit.
  perform pg_advisory_xact_lock(hashtextextended('tsunami.play_suggestions:' || me, 0));
  if (select count(*) from public.play_suggestions where user_id = me and status = 'waiting') >= 5 then
    raise exception 'You have 5 plays waiting for an answer. Take one back to send another.';
  end if;
  insert into public.play_suggestions (user_id, title, kind, formation, body, note, show_name)
    values (me, name, p_kind, p_formation, p_body, words, coalesce(p_show_name, true)) returning id into saved;
  perform public.queue_push(p.id, 'play_suggestion', 'A player suggested a play', name, '/#plays')
    from public.profiles p where p.role in ('admin', 'coach') and p.closed_at is null and p.id <> me;
  return saved;
end;
$$;

create function public.my_play_suggestions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'kind', s.kind,
      'formation', s.formation, 'body', s.body, 'note', s.note, 'show_name', s.show_name, 'status', s.status,
      'answer', s.answer, 'play_id', p.id, 'sent_at', s.created_at) order by s.created_at desc, s.id), '[]'::jsonb)
    from public.play_suggestions s left join public.plays p on p.id = s.play_id and p.removed_at is null
    where s.user_id = auth.uid());
end;
$$;

create function public.withdraw_play_suggestion(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  delete from public.play_suggestions where id = p_id and user_id = auth.uid() and status = 'waiting';
  if not found then raise exception 'This play has already been answered. Reload the page.'; end if;
end;
$$;

create function public.coach_play_suggestions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'kind', s.kind,
      'formation', s.formation, 'body', s.body, 'note', s.note, 'show_name', s.show_name,
      'name', public.person_name(s.user_id), 'sent_at', s.created_at) order by s.created_at, s.id), '[]'::jsonb)
    from public.play_suggestions s where s.status = 'waiting');
end;
$$;

-- Adds the play for everyone, or says not now. The player gets an email either way.
create function public.coach_answer_play(p_id uuid, p_add boolean, p_title text, p_answer text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.play_suggestions; name text := btrim(coalesce(p_title, '')); saved uuid;
  words text := btrim(coalesce(p_answer, ''));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_add is null then raise exception 'Choose whether to add the play.'; end if;
  if length(words) > 500 then raise exception 'Keep the answer to 500 characters.'; end if;
  select * into s from public.play_suggestions where id = p_id for update;
  if not found then raise exception 'The player took this play back. Reload the page.'; end if;
  if s.status <> 'waiting' then raise exception 'Someone has already answered this. Reload the page.'; end if;
  if p_add then
    if length(name) not between 1 and 80 then raise exception 'Give the play a name of up to 80 letters.'; end if;
    insert into public.plays (title, kind, formation, body, suggested_by)
      values (name, s.kind, s.formation, s.body, case when s.show_name then s.user_id end)
      on conflict (lower(title)) where removed_at is null do nothing
      returning id into saved;
    if saved is null then raise exception 'Another play already has that name.'; end if;
  elsif words = '' then
    raise exception 'Tell the player why, in a sentence or two.';
  end if;
  update public.play_suggestions set status = case when p_add then 'added' else 'not_now' end, answer = words,
      play_id = saved, answered_at = now(), answered_by = auth.uid()
    where id = s.id;
  perform public.log_action(auth.uid(), 'play_answer', s.user_id, null,
    case when p_add then 'Added the suggested play ' || name else 'Answered the suggested play ' || s.title end);
  perform public.queue_email(s.user_id, 'play_answer',
    case when p_add then 'Your play is in the playbook' else 'About the play you suggested' end,
    case when p_add then 'The Player Development Committee (PDC) added your play, ' || name || '. Everyone who can see '
        || 'plays can open it now.'
      else 'Thanks for sending ' || s.title || '. The Player Development Committee (PDC) isn''t adding it right now.'
      end || case when words <> '' then E'\n\nThey wrote: ' || words else '' end
      || E'\n\nYou can see it, and draw another, on the Plays page: '
      || (select st.site_url from public.settings st where st.id = 1) || '/#plays');
  return saved;
end;
$$;

-- A play says who suggested it, by first name and last initial, as rosters do.
create or replace function public.play_details(p_play uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare found jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then raise exception 'Plays open up after your first practice.'; end if;
  select jsonb_build_object('id', p.id, 'title', p.title, 'kind', p.kind, 'formation', p.formation, 'body', p.body)
    || case when w.first_name <> '' then jsonb_build_object('suggested_by',
         btrim(w.first_name || coalesce(' ' || left(nullif(w.last_name, ''), 1) || '.', ''))) else '{}'::jsonb end
    into found
  from public.plays p left join public.profiles w on w.id = p.suggested_by and w.closed_at is null
  where p.id = p_play and p.removed_at is null;
  if found is null then raise exception 'That play isn''t here any more.'; end if;
  return found;
end;
$$;

-- ---- Teach one thing ----
create table public.skill_offers (
  practice_id uuid not null references public.practices(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  skill_id text not null references public.skills(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (practice_id, user_id)
);
comment on table public.skill_offers is
  'The one skill a player offered to help with at a practice. Read through skill_helpers, which leaves out anyone who '
  'no longer has a spot or no longer marks the skill Comfortable.';
create index skill_offers_user on public.skill_offers (user_id);
create index skill_offers_skill on public.skill_offers (skill_id);
alter table public.skill_offers enable row level security;
revoke all on table public.skill_offers from public, anon, authenticated;
grant all on table public.skill_offers to service_role;

-- Offers to help with a skill at a practice, in place of any other offer there. No skill takes the offer back.
create function public.offer_skill(p_practice uuid, p_skill text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_skill is null then
    delete from public.skill_offers where practice_id = p_practice and user_id = me;
    return;
  end if;
  if not exists (select 1 from public.practices p where p.id = p_practice and p.kind <> 'event' and not p.cancelled
      and p.ends_at > now()) then
    raise exception 'That practice is over or was canceled.';
  end if;
  if not exists (select 1 from public.signups s where s.practice_id = p_practice and s.user_id = me
      and s.status = 'confirmed') then
    raise exception 'Book a spot in that practice first.';
  end if;
  if not public.been_to_practice(me) then raise exception 'You can offer this after your first practice.'; end if;
  if not exists (select 1 from public.player_skill_status st where st.user_id = me and st.skill_id = p_skill
      and st.status = 'comfortable') then
    raise exception 'Mark this skill Comfortable first.';
  end if;
  insert into public.skill_offers (practice_id, user_id, skill_id) values (p_practice, me, p_skill)
    on conflict (practice_id, user_id) do update set skill_id = excluded.skill_id, created_at = now();
end;
$$;

-- Who offered to help with what, at practices that aren't over. A name shows only to someone who can see it on that
-- practice's roster. Anyone else signed in learns that there is somebody, and when.
create function public.skill_helpers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return (
    with offers as (
      select o.practice_id, o.user_id, o.skill_id, k.title, p.starts_at
      from public.skill_offers o
      join public.practices p on p.id = o.practice_id and p.ends_at > now() and not p.cancelled
      join public.signups s on s.practice_id = o.practice_id and s.user_id = o.user_id and s.status = 'confirmed'
      join public.skills k on k.id = o.skill_id
      join public.player_skill_status st on st.user_id = o.user_id and st.skill_id = o.skill_id
        and st.status = 'comfortable'
    )
    select jsonb_build_object(
      'can_offer', public.been_to_practice(me),
      'mine', (select coalesce(jsonb_object_agg(o.practice_id, o.skill_id), '{}'::jsonb) from offers o
        where o.user_id = me),
      'practices', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'starts_at', p.starts_at)
          order by p.starts_at, p.id), '[]'::jsonb)
        from public.signups s join public.practices p on p.id = s.practice_id
        where s.user_id = me and s.status = 'confirmed' and p.kind <> 'event' and not p.cancelled
          and p.ends_at > now()),
      'helpers', (select coalesce(jsonb_agg(jsonb_build_object('practice', o.practice_id, 'starts_at', o.starts_at,
          'skill', o.skill_id, 'title', o.title, 'name', r.display_name, 'pronouns', r.pronouns)
          order by o.starts_at, r.display_name, o.skill_id), '[]'::jsonb)
        from offers o left join public.practice_roster r on r.practice_id = o.practice_id and r.user_id = o.user_id
        where o.user_id <> me)));
end;
$$;

revoke all on function public.suggest_play(text, text, jsonb, text, text, boolean, uuid), public.my_play_suggestions(),
  public.withdraw_play_suggestion(uuid), public.coach_play_suggestions(),
  public.coach_answer_play(uuid, boolean, text, text), public.offer_skill(uuid, text), public.skill_helpers()
  from public, anon;
grant execute on function public.suggest_play(text, text, jsonb, text, text, boolean, uuid),
  public.my_play_suggestions(), public.withdraw_play_suggestion(uuid), public.coach_play_suggestions(),
  public.coach_answer_play(uuid, boolean, text, text), public.offer_skill(uuid, text), public.skill_helpers()
  to authenticated, service_role;

-- ---- Closing an account ----
create function public.forget_closed_player_help() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.play_suggestions where user_id = new.id;
  delete from public.skill_offers where user_id = new.id;
  update public.plays set suggested_by = null where suggested_by = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_player_help() from public, anon, authenticated;
create trigger profiles_closed_player_help before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_player_help();

-- ---- "Download my data", and the nightly cleanup ----
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'positions', public.my_positions(),$sql$;
  cleanup text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  last constant text := 'return gone;';
begin
  if strpos(source, part) = 0 then raise exception 'The positions in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$
    'suggested_plays', public.my_play_suggestions(),
    'skills_offered', coalesce((select jsonb_agg(jsonb_build_object('practice_starts_at', pr.starts_at,
        'skill', sk.title) order by pr.starts_at)
      from public.skill_offers o join public.practices pr on pr.id = o.practice_id
      join public.skills sk on sk.id = o.skill_id where o.user_id = me), '[]'::jsonb),$sql$);
  if strpos(cleanup, last) = 0 then raise exception 'The end of prune_old_records was not found.'; end if;
  execute replace(cleanup, last, $sql$delete from public.skill_offers o using public.practices p
    where p.id = o.practice_id and p.ends_at < now() - interval '7 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('skill_offers', n);
  delete from public.play_suggestions where answered_at < now() - interval '1 year';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('play_suggestions', n);
  return gone;$sql$);
end;
$do$;
