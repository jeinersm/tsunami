-- Plays, and a practice's "Plan for tonight" (docs/superpowers/specs/2026-12-25-plays-design.md).
--  * plays holds each play as positions the site draws. The repo is public and plays are not, so none is added here:
--    coaches add them in the app.
--  * practice_plays is which plays a coach attached to a practice, in order.
--  * Who can see them (James, Dec 25): coaches, and players who have been to a practice, here or in TeamUp. An account
--    alone is not enough, because anyone can make one. Neither table can be read directly; the functions check.

create table public.plays (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 80),
  kind text not null check (kind in ('steps', 'ball')),
  body jsonb not null,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.plays is
  'Plays the site draws. Private to the club: read only through my_plays and play_details.';
create unique index plays_title on public.plays (lower(title)) where removed_at is null;

create table public.practice_plays (
  practice_id uuid not null references public.practices on delete cascade,
  play_id uuid not null references public.plays on delete cascade,
  sort int not null,
  primary key (practice_id, play_id)
);
comment on table public.practice_plays is 'The plays a coach attached to a practice: its Plan for tonight.';
create index practice_plays_play on public.practice_plays (play_id);

alter table public.plays enable row level security;
alter table public.practice_plays enable row level security;
revoke all on public.plays, public.practice_plays from anon, authenticated;

-- What counts as being there is what counts for season milestones (season_for).
create function public.been_to_practice(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from public.signups s join public.practices pr on pr.id = s.practice_id
             where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
               and pr.kind <> 'event' and pr.ends_at <= now()) then
    return true;
  end if;
  return exists (select 1 from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email)
      from teamup.customers c where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= now());
end;
$$;

create function public.can_see_plays() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (public.is_staff()
    or (coalesce((public.tier_of(auth.uid())).can_sign_up, true) and public.been_to_practice(auth.uid())));
$$;

-- {allowed, plays: [{id, title, kind, steps}], plans: {practice: [play, ...]}}, with plans for practices that haven't
-- been over for more than a day. Someone who can't see plays is told only that.
create function public.my_plays() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then
    return jsonb_build_object('allowed', false, 'plays', '[]'::jsonb, 'plans', '{}'::jsonb);
  end if;
  return jsonb_build_object('allowed', true,
    'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'kind', kind,
        'steps', jsonb_array_length(body -> 'steps')) order by lower(title)), '[]'::jsonb)
      from public.plays where removed_at is null),
    'plans', (select coalesce(jsonb_object_agg(practice_id, ids), '{}'::jsonb) from (
      select pp.practice_id, jsonb_agg(pp.play_id order by pp.sort) as ids
      from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        join public.practices pr on pr.id = pp.practice_id and pr.ends_at > now() - interval '1 day'
      group by pp.practice_id) x));
end;
$$;

create function public.play_details(p_play uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare found jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then raise exception 'Plays open up after your first practice.'; end if;
  select jsonb_build_object('id', id, 'title', title, 'kind', kind, 'body', body) into found
  from public.plays where id = p_play and removed_at is null;
  if found is null then raise exception 'That play isn''t here any more.'; end if;
  return found;
end;
$$;

-- Why a play can't be drawn, or null. The site trusts what passes.
create function public.play_problem(p_body jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare step jsonb; n int := 0; part record; point jsonb;
  spot constant text := '^(X?[1-6]|G)$';
begin
  if jsonb_typeof(p_body) is distinct from 'object' or jsonb_typeof(p_body -> 'steps') is distinct from 'array' then
    return 'This isn''t a play file.';
  end if;
  if length(p_body::text) > 60000 then return 'This play is too big.'; end if;
  if jsonb_array_length(p_body -> 'steps') not between 1 and 40 then return 'A play needs 1 to 40 steps.'; end if;
  for step in select jsonb_array_elements(p_body -> 'steps') loop
    n := n + 1;
    if jsonb_typeof(step) <> 'object' or jsonb_typeof(step -> 'at') is distinct from 'object'
      or step -> 'at' = '{}' then
      return format('Step %s has no players.', n);
    end if;
    for part in select key, value from jsonb_each(step) loop
      if part.key in ('say', 'name', 'shooter') then
        if jsonb_typeof(part.value) <> 'string' or length(part.value #>> '{}') > 300 then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key = 'line' then
        if jsonb_typeof(part.value) <> 'array' or jsonb_array_length(part.value) not between 2 and 6 then
          return format('Step %s has an arrow that can''t be drawn.', n);
        end if;
      elsif part.key in ('at', 'jobs') then
        if jsonb_typeof(part.value) <> 'object'
          or exists (select 1 from jsonb_object_keys(part.value) k where k !~ spot) then
          return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
        end if;
        if part.key = 'jobs' and exists (select 1 from jsonb_each(part.value) j
          where jsonb_typeof(j.value) <> 'string' or length(j.value #>> '{}') > 300) then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key <> 'ball' then
        return format('Step %s has something this app doesn''t know: %s.', n, left(part.key, 20));
      end if;
    end loop;
    if step ? 'shooter' and step ->> 'shooter' !~ spot then
      return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
    end if;
    for point in select value from jsonb_each(step -> 'at')
      union all select step -> 'ball' where step ? 'ball'
      union all select jsonb_array_elements(step -> 'line') where step ? 'line'
    loop
      if jsonb_typeof(point) <> 'array' or jsonb_array_length(point) <> 2 or jsonb_typeof(point -> 0) <> 'number'
        or jsonb_typeof(point -> 1) <> 'number' then
        return format('Step %s has a position that isn''t two numbers.', n);
      end if;
      if (point ->> 0)::numeric not between 0 and 720 or (point ->> 1)::numeric not between 0 and 415 then
        return format('Step %s puts something outside the pool.', n);
      end if;
    end loop;
  end loop;
  return null;
end;
$$;

-- Adds a play, or replaces the one with the same name, which keeps it attached to its practices.
create function public.coach_save_play(p_title text, p_kind text, p_body jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare name text := trim(coalesce(p_title, '')); why text; saved uuid; replaced boolean;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if length(name) not between 1 and 80 then raise exception 'Give the play a name of up to 80 letters.'; end if;
  if p_kind is null or p_kind not in ('steps', 'ball') then raise exception 'This isn''t a play file.'; end if;
  why := public.play_problem(p_body);
  if why is not null then raise exception '%', why; end if;
  insert into public.plays as p (title, kind, body) values (name, p_kind, p_body)
  on conflict (lower(title)) where removed_at is null
    do update set title = excluded.title, kind = excluded.kind, body = excluded.body, updated_at = now()
  returning p.id, p.xmax <> 0 into saved, replaced;
  perform public.log_action(auth.uid(), 'play_save', null, null,
    case when replaced then 'Replaced the play ' else 'Added the play ' end || name);
  return saved;
end;
$$;

create function public.coach_remove_play(p_play uuid) returns void
language plpgsql security definer set search_path = public as $$
declare name text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  update public.plays set removed_at = now() where id = p_play and removed_at is null returning title into name;
  if name is null then return; end if;
  delete from public.practice_plays where play_id = p_play;
  perform public.log_action(auth.uid(), 'play_remove', null, null, 'Removed the play ' || name);
end;
$$;

-- The whole plan for a practice, in order. An empty list clears it.
create function public.coach_set_plan(p_practice uuid, p_plays uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare names text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform 1 from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if cardinality(p_plays) > 10 then raise exception 'Choose up to 10 plays.'; end if;
  if exists (select 1 from unnest(p_plays) x where not exists
    (select 1 from public.plays where id = x and removed_at is null)) then
    raise exception 'One of those plays was removed. Reload and choose again.';
  end if;
  delete from public.practice_plays where practice_id = p_practice;
  insert into public.practice_plays (practice_id, play_id, sort)
    select p_practice, x, min(n) from unnest(p_plays) with ordinality as l(x, n) group by x;
  select string_agg(p.title, ', ' order by pp.sort) into names
  from public.practice_plays pp join public.plays p on p.id = pp.play_id where pp.practice_id = p_practice;
  perform public.log_action(auth.uid(), 'plan', null, p_practice,
    case when names is null then 'Cleared the plan' else 'Set the plan: ' || names end);
end;
$$;

revoke execute on function public.been_to_practice(uuid), public.can_see_plays(), public.play_problem(jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function public.my_plays(), public.play_details(uuid), public.coach_save_play(text, text, jsonb),
  public.coach_remove_play(uuid), public.coach_set_plan(uuid, uuid[]) from public, anon;
grant execute on function public.my_plays(), public.play_details(uuid), public.coach_save_play(text, text, jsonb),
  public.coach_remove_play(uuid), public.coach_set_plan(uuid, uuid[]) to authenticated;
