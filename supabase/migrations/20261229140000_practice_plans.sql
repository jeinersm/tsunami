-- Plan for tonight (Wave 5 PR 16): one plan for each practice, with swim sets and drills, the skills in focus, a note
-- and the plays. The sets and drills are pages of the site (site/swim-sets.js) so they open with no signal, and a
-- plan names them by id. Plays stay in practice_plays. Players read a plan through my_plays().
create table public.practice_plans (
  practice_id uuid primary key references public.practices(id) on delete cascade,
  sets text[] not null default '{}' check (cardinality(sets) <= 8),
  skills text[] not null default '{}' check (cardinality(skills) <= 3),
  note text not null default '' check (length(note) <= 500),
  updated_at timestamptz not null default now()
);
comment on table public.practice_plans is
  'What a coach planned for a practice besides its plays: swim sets and drills, skills in focus and a note. '
  'Read through my_plays, written through coach_save_plan.';
alter table public.practice_plans enable row level security;
revoke all on public.practice_plans from public, anon, authenticated;

-- The switch for all of it, plays on a practice included. Starts on.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false,
    "attrition_radar": true, "referee_program": false, "practice_plans": true}'::jsonb
$$;

-- Saves the parts of the plan it is given ("plays", "sets", "skills", "note") and leaves the others.
create function public.coach_save_plan(p_practice uuid, p_plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare cur public.practice_plans; play_ids uuid[]; summary text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then
    raise exception 'Practice plans are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' or exists (
    select 1 from jsonb_each(p_plan) e
    where jsonb_typeof(e.value) is distinct from
      case when e.key = 'note' then 'string' when e.key in ('plays', 'sets', 'skills') then 'array' end) then
    raise exception 'Couldn''t read that plan. Reload and try again.';
  end if;
  perform 1 from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;

  if p_plan ? 'plays' then
    select coalesce(array_agg(x::uuid order by n), '{}') into play_ids
    from jsonb_array_elements_text(p_plan -> 'plays') with ordinality as l(x, n);
    if cardinality(play_ids) > 10 then raise exception 'Choose up to 10 plays.'; end if;
    if exists (select 1 from unnest(play_ids) x where not exists
      (select 1 from public.plays where id = x and removed_at is null)) then
      raise exception 'One of those plays was removed. Reload and choose again.';
    end if;
    delete from public.practice_plays where practice_id = p_practice;
    insert into public.practice_plays (practice_id, play_id, sort)
      select p_practice, x, min(n) from unnest(play_ids) with ordinality as l(x, n) group by x;
  end if;

  select * into cur from public.practice_plans where practice_id = p_practice;
  cur.sets := coalesce(cur.sets, '{}');
  cur.skills := coalesce(cur.skills, '{}');
  if p_plan ? 'sets' then
    select coalesce(array_agg(x order by n), '{}') into cur.sets
    from (select x, min(n) as n from jsonb_array_elements_text(p_plan -> 'sets') with ordinality as l(x, n)
          group by x) l;
    if cardinality(cur.sets) > 8 then raise exception 'Choose up to 8 sets and drills.'; end if;
    if exists (select 1 from unnest(cur.sets) x where x is null or x !~ '^[a-z0-9-]{2,60}$') then
      raise exception 'Couldn''t read that plan. Reload and try again.';
    end if;
  end if;
  if p_plan ? 'skills' then
    select coalesce(array_agg(x order by n), '{}') into cur.skills
    from (select x, min(n) as n from jsonb_array_elements_text(p_plan -> 'skills') with ordinality as l(x, n)
          group by x) l;
    if cardinality(cur.skills) > 3 then raise exception 'Choose up to 3 skills to focus on.'; end if;
    if exists (select 1 from unnest(cur.skills) x where not exists (select 1 from public.skills where id = x)) then
      raise exception 'Skill not found.';
    end if;
  end if;
  cur.note := btrim(coalesce(p_plan ->> 'note', cur.note, ''));
  if length(cur.note) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if cur.sets = '{}' and cur.skills = '{}' and cur.note = '' then
    delete from public.practice_plans where practice_id = p_practice;
  else
    insert into public.practice_plans (practice_id, sets, skills, note)
      values (p_practice, cur.sets, cur.skills, cur.note)
      on conflict (practice_id) do update
        set sets = excluded.sets, skills = excluded.skills, note = excluded.note, updated_at = now();
  end if;

  select concat_ws(', ',
    (select string_agg(p.title, ', ' order by pp.sort) from public.practice_plays pp
       join public.plays p on p.id = pp.play_id where pp.practice_id = p_practice),
    case cardinality(cur.sets) when 0 then null when 1 then '1 set or drill'
      else cardinality(cur.sets) || ' sets and drills' end,
    (select 'focus on ' || string_agg(sk.title, ', ' order by array_position(cur.skills, sk.id))
       from public.skills sk where sk.id = any (cur.skills)),
    case when cur.note <> '' then 'a note' end) into summary;
  perform public.log_action(auth.uid(), 'plan', null, p_practice,
    case when summary = '' then 'Cleared the plan' else 'Set the plan: ' || summary end);
end;
$$;
revoke all on function public.coach_save_plan(uuid, jsonb) from public, anon;
grant execute on function public.coach_save_plan(uuid, jsonb) to authenticated;

-- For pages opened before this change: plays only, and the rest of the plan stays.
create or replace function public.coach_set_plan(p_practice uuid, p_plays uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform public.coach_save_plan(p_practice, jsonb_build_object('plays', coalesce(to_jsonb(p_plays), '[]')));
end;
$$;

-- "sessions" is the rest of each plan, by practice, for anyone signed in: the sets and the skills checklist are open to
-- everyone. Plays still wait for a first practice. "check" asks a player who was there to rate the focus skills they
-- haven't rated since it started.
create or replace function public.my_plays() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare on_ boolean := public.feature_enabled('practice_plans'); allowed boolean; sessions jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  allowed := public.can_see_plays();
  select coalesce(jsonb_object_agg(pl.practice_id, jsonb_build_object(
      'sets', to_jsonb(pl.sets), 'note', pl.note,
      'skills', (select coalesce(jsonb_agg(jsonb_build_object('id', sk.id, 'title', sk.title, 'summary', sk.summary,
            'status', st.status) order by array_position(pl.skills, sk.id)), '[]'::jsonb)
          from public.skills sk
          left join public.player_skill_status st on st.skill_id = sk.id and st.user_id = auth.uid()
          where sk.id = any (pl.skills)),
      'check', pr.ends_at <= now()
        and exists (select 1 from public.signups s where s.practice_id = pr.id and s.user_id = auth.uid()
                    and s.status = 'confirmed' and not s.no_show)
        and exists (select 1 from unnest(pl.skills) x where not exists (select 1 from public.player_skill_status st
                    where st.user_id = auth.uid() and st.skill_id = x and st.updated_at >= pr.starts_at)))),
    '{}'::jsonb) into sessions
  from public.practice_plans pl
  join public.practices pr on pr.id = pl.practice_id and pr.ends_at > now() - interval '1 day' and not pr.cancelled
  where on_;
  if not allowed then
    return jsonb_build_object('allowed', false, 'plays', '[]'::jsonb, 'plans', '{}'::jsonb, 'sessions', sessions);
  end if;
  return jsonb_build_object('allowed', true,
    'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'kind', kind,
        'formation', formation, 'steps', jsonb_array_length(body -> 'steps')) order by lower(title)), '[]'::jsonb)
      from public.plays where removed_at is null),
    'plans', (select coalesce(jsonb_object_agg(practice_id, ids), '{}'::jsonb) from (
      select pp.practice_id, jsonb_agg(pp.play_id order by pp.sort) as ids
      from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        join public.practices pr on pr.id = pp.practice_id and pr.ends_at > now() - interval '1 day'
      where on_
      group by pp.practice_id) x),
    'sessions', sessions);
end;
$$;

-- More of the checklist: the off hand, legs under contact, a sprint to time yourself on, and helping at the desk.
insert into public.skills (id, tier, category, title, summary, sort) values
  ('rec-desk', 'recreational', 'Game IQ', 'Help at the desk & read the referee',
    'Run the clock or the scoresheet for a scrimmage, '
    'and name the signals for ordinary, exclusion and penalty fouls.', 65),
  ('int-contact-legs', 'intermediate', 'Legs & movement', 'Hands-up eggbeater under contact',
    'Hold your spot with both hands out of the water while a defender leans on you.', 113),
  ('int-sprint', 'intermediate', 'Legs & movement', 'Head-up sprint, one length',
    'Sprint one length head-up without your hips dropping, and time it now and then to see your own progress.', 116),
  ('int-off-hand', 'intermediate', 'Passing', 'Off-hand catch & pass',
    'Catch and pass with your other hand on the perimeter without turning your body to your strong side.', 125),
  ('comp-off-hand-shot', 'competitive', 'Shooting', 'Off-hand finish close to goal',
    'Catch and finish with your other hand from the post or on a drive, before the defender recovers.', 217);
