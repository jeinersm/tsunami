-- Skills checklist (D4, docs/gold-star-plan.md): three visible tiers (Recreational Fundamentals, Intermediate,
-- Competitive) plus an optional Goalie track, player self-check statuses, and private coach notes per player/skill.
-- Tables are not directly readable or writable from the browser; every call goes through security definer functions
-- that enforce privacy (only the player and coaches with two-step sign-in can read a player's notes).

create table public.skills (
  id text primary key check (id ~ '^[a-z0-9-]+$' and length(id) between 2 and 60),
  tier text not null check (tier in ('recreational', 'intermediate', 'competitive', 'goalie')),
  category text not null check (length(category) between 1 and 60),
  title text not null check (length(title) between 1 and 120),
  summary text not null check (length(summary) between 1 and 300),
  sort int not null
);
comment on table public.skills is
  'Club water polo skill progression across Recreational Fundamentals, Intermediate, Competitive, and Goalie tracks.';

create table public.player_skill_status (
  user_id uuid not null references public.profiles(id) on delete cascade,
  skill_id text not null references public.skills(id) on delete cascade,
  status text not null check (status in ('not_yet', 'working', 'comfortable')),
  updated_at timestamptz not null default now(),
  primary key (user_id, skill_id)
);
comment on table public.player_skill_status is
  'A player''s self-check status for each skill. '
  'Read and updated only via my_skills, set_my_skill_status, and coach_player_skills.';

create table public.player_skill_notes (
  player_id uuid not null references public.profiles(id) on delete cascade,
  skill_id text not null references public.skills(id) on delete cascade,
  note text not null check (length(note) between 1 and 600),
  author_id uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (player_id, skill_id)
);
comment on table public.player_skill_notes is
  'Private coach notes per player and skill. Readable only by that player and staff via security definer functions.';
create index player_skill_status_skill_idx on public.player_skill_status (skill_id);
create index player_skill_notes_skill_idx on public.player_skill_notes (skill_id);
create index player_skill_notes_author_idx on public.player_skill_notes (author_id);

alter table public.skills enable row level security;
alter table public.player_skill_status enable row level security;
alter table public.player_skill_notes enable row level security;

revoke all on public.skills, public.player_skill_status, public.player_skill_notes from anon, authenticated;

-- Seed skills across Recreational Fundamentals, Intermediate, Competitive, and Goalie.
insert into public.skills (id, tier, category, title, summary, sort) values
  -- Recreational Fundamentals
  ('rec-eggbeater', 'recreational', 'Legs & movement', 'Steady eggbeater & hip pivots',
    'Hold a steady eggbeater without bobbing and pivot cleanly from back to stomach.', 10),
  ('rec-ball-handling', 'recreational', 'Ball control', 'One-hand ball pickup & control',
    'Pick up the ball underneath or on top with one hand without pushing it underwater.', 20),
  ('rec-passing', 'recreational', 'Passing', 'Basic dry & wet passing',
    'Deliver catchable dry passes to the hand and wet passes to open water under light pressure.', 30),
  ('rec-shooting', 'recreational', 'Shooting', 'Balanced perimeter shooting',
    'Load hips up on eggbeater and shoot with follow-through from outside 5 m.', 40),
  ('rec-defense', 'recreational', 'Defense', 'Press without fouling & passing lanes',
    'Stay between your check and the cage with hips up, reading passing lanes without grabbing.', 50),
  ('rec-rules', 'recreational', 'Game IQ', '2 m box, 5 m line & US positions',
    'Know the 2 m goal-mouth box rule, 5 m direct shot rule, and standard US 6-on-6 / 6-on-5 spots.', 60),

  -- Intermediate
  ('int-dribbling', 'intermediate', 'Legs & movement', 'Head-up dribbling & quick pivots',
    'Dribble with eyes up to scan the pool and snap into eggbeater or change direction cleanly.', 110),
  ('int-pressure-pass', 'intermediate', 'Passing', 'Accurate wet/dry passing under press',
    'Protect the ball with your hip and release crisp passes while tightly guarded.', 120),
  ('int-drives', 'intermediate', 'Offense', 'Drive-and-fill timing & basic picks',
    'Read when to drive ball-side, fill the vacated perimeter spot, and set legal picks.', 130),
  ('int-fakes', 'intermediate', 'Shooting', 'Shot fakes, lobs & skip reads',
    'Use controlled pump fakes to move the goalie or blocker and recognize open lob or skip angles.', 140),
  ('int-drop-manup', 'intermediate', 'Team systems', 'Help-side drop & 6-on-5 4-2 spacing',
    'Know when to drop toward hole set from the weak side and hold crisp 4-2 spacing on man-up.', 150),
  ('int-counter-d', 'intermediate', 'Transition', 'Sprint-back counter defense',
    'React immediately on turnovers to pick up the most dangerous attacker swimming down pool.', 160),

  -- Competitive
  ('comp-release', 'competitive', 'Offense', 'Pressure pass release & turning defenders',
    'Step out cleanly from tight press and turn hips-down defenders into inside water.', 210),
  ('comp-set-od', 'competitive', 'Center play', 'Hole set offense & fronting vs. drop D',
    'Hold deep position, draw exclusions or seal for wet entry, '
    'and transition smoothly between fronting and behind.', 220),
  ('comp-6on5', 'competitive', 'Team systems', '6-on-5 plays (6 in / 1 in & quick reads)',
    'Execute 6 in / 1 in timing, read middle-defender commitment, and finish quick-release or cross-post shots.', 230),
  ('comp-6on6', 'competitive', 'Team systems', '6-on-6 systems (M Zone, 2/4 Drop, 1-2 iso)',
    'Communicate and execute team zone/drop rotations on defense and clear-out iso spacing on offense.', 240),
  ('comp-counter-iq', 'competitive', 'Transition', 'Early wing-out, 2v1 / 3v2 / 4v3 & clock IQ',
    'Anticipate turnovers to release early, convert odd-man counters, and manage the shot clock.', 250),
  ('comp-field-block', 'competitive', 'Defense', 'Coordinated field blocking & goalie comms',
    'Take away the agreed near/far corner with a high field block so the goalie owns the other side.', 260),

  -- Goalie
  ('goalie-base', 'goalie', 'Goalie', 'High base position & ready stance',
    'Maintain a balanced, forward-leaning eggbeater stance with hands active at the surface.', 310),
  ('goalie-angles', 'goalie', 'Goalie', 'Arc movement & cutting down angles',
    'Move laterally along the goal arc on passes and square up to each shooter before the shot.', 320),
  ('goalie-lunges', 'goalie', 'Goalie', 'Explosive corner lunges & rebounds',
    'Drive hips out for high and low corner blocks while controlling rebounds out of the slot.', 330),
  ('goalie-outlets', 'goalie', 'Goalie', 'Accurate outlet passes & defense calls',
    'Launch dry counter outlets to releasing wings and direct the team''s zone/drop and shot clock.', 340)
on conflict (id) do nothing;

-- Read the signed-in player's own skills checklist, statuses, and private coach notes.
create function public.my_skills() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'skills', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'tier', s.tier, 'category', s.category, 'title', s.title, 'summary', s.summary
      ) order by s.sort), '[]'::jsonb) from public.skills s),
    'statuses', (select coalesce(jsonb_object_agg(st.skill_id, st.status), '{}'::jsonb)
      from public.player_skill_status st where st.user_id = auth.uid()),
    'notes', (select coalesce(jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )), '{}'::jsonb) from public.player_skill_notes n where n.player_id = auth.uid())
  );
end;
$$;

-- Update the signed-in player's self-check status for one skill.
create function public.set_my_skill_status(p_skill text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_status is null or p_status not in ('not_yet', 'working', 'comfortable') then
    raise exception 'Choose Not yet, Working on it, or Comfortable.';
  end if;
  if not exists (select 1 from public.skills where id = p_skill) then
    raise exception 'Skill not found.';
  end if;
  insert into public.player_skill_status (user_id, skill_id, status, updated_at)
  values (auth.uid(), p_skill, p_status, now())
  on conflict (user_id, skill_id) do update
    set status = excluded.status, updated_at = now();
end;
$$;

-- Coach view of one player's statuses and private notes (requires two-step sign-in via is_staff()).
create function public.coach_player_skills(p_player uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_player) then
    raise exception 'Player not found.';
  end if;
  return jsonb_build_object(
    'player_id', p_player,
    'skills', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'tier', s.tier, 'category', s.category, 'title', s.title, 'summary', s.summary
      ) order by s.sort), '[]'::jsonb) from public.skills s),
    'statuses', (select coalesce(jsonb_object_agg(st.skill_id, st.status), '{}'::jsonb)
      from public.player_skill_status st where st.user_id = p_player),
    'notes', (select coalesce(jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )), '{}'::jsonb) from public.player_skill_notes n where n.player_id = p_player)
  );
end;
$$;

-- Coach sets or clears (empty string) a private note on one player's skill.
create function public.coach_set_skill_note(p_player uuid, p_skill text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare cleaned text := trim(coalesce(p_note, ''));
declare skill_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_player) then
    raise exception 'Player not found.';
  end if;
  select title into skill_title from public.skills where id = p_skill;
  if skill_title is null then raise exception 'Skill not found.'; end if;
  if cleaned = '' then
    delete from public.player_skill_notes where player_id = p_player and skill_id = p_skill;
    perform public.log_action(auth.uid(), 'skill_note', p_player, null, 'Cleared coach note on ' || skill_title);
    return;
  end if;
  if length(cleaned) > 600 then
    raise exception 'Keep coach notes to 600 characters or fewer.';
  end if;
  insert into public.player_skill_notes (player_id, skill_id, note, author_id, updated_at)
  values (p_player, p_skill, cleaned, auth.uid(), now())
  on conflict (player_id, skill_id) do update
    set note = excluded.note, author_id = excluded.author_id, updated_at = now();
  perform public.log_action(auth.uid(), 'skill_note', p_player, null, 'Updated coach note on ' || skill_title);
end;
$$;

revoke execute on function public.my_skills(), public.set_my_skill_status(text, text),
  public.coach_player_skills(uuid), public.coach_set_skill_note(uuid, text, text) from public, anon;
grant execute on function public.my_skills(), public.set_my_skill_status(text, text),
  public.coach_player_skills(uuid), public.coach_set_skill_note(uuid, text, text) to authenticated;

-- F16/F17: scrub skills statuses and coach notes when a profile is closed (close_account sets closed_at).
create function public.forget_closed_skills() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.player_skill_status where user_id = new.id;
  delete from public.player_skill_notes where player_id = new.id;
  update public.player_skill_notes set author_id = null where author_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_skills() from public;
grant all on function public.forget_closed_skills() to service_role;

create trigger profiles_closed_skills
  before update of closed_at on public.profiles
  for each row when (old.closed_at is null and new.closed_at is not null)
  execute function public.forget_closed_skills();

-- Include skills self-checks and player-visible skill notes in my_data() export, preserving the 'about' notice.
create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = public, usawp as $$
declare base jsonb := public.my_data_before_credit();
begin
  base := base || jsonb_build_object('about', (base ->> 'about') || ' It leaves out coaches'' notes on your profile '
    || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
    || 'To ask about those, email secretary@tsunamipolo.org.');
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number,
                                                                           'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb),
                   'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                                 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                                 where x.user_id = auth.uid() and b.kind = 'usa_water_polo' and x.on_trial is not null
                                 order by b.version desc limit 1)))
              || jsonb_build_object('skills', jsonb_build_object(
                   'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
                     from public.player_skill_status st where st.user_id = auth.uid()), '{}'::jsonb),
                   'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
                     'note', n.note, 'updated_at', n.updated_at
                   )) from public.player_skill_notes n where n.player_id = auth.uid()), '{}'::jsonb)));
end;
$$;
