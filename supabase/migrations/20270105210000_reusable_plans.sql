-- Practice plans coaches can reuse: a time for each part of a plan, and the plans of other practices to copy from. The
-- club's starter plans are in the site (site/practice-plan.js), like the sets and drills they are made of.
alter table public.practice_plans add column minutes jsonb not null default '{}'
  constraint practice_plans_minutes_check check (jsonb_typeof(minutes) = 'object');
comment on column public.practice_plans.minutes is
  'Minutes for each part of the plan, by set or drill id or play id. A part with no time isn''t in it.';

-- As in 20261229140000, and it takes "minutes" too.
create or replace function public.coach_save_plan(p_practice uuid, p_plan jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare cur public.practice_plans; play_ids uuid[]; summary text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then
    raise exception 'Practice plans are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' or exists (
    select 1 from jsonb_each(p_plan) e
    where jsonb_typeof(e.value) is distinct from
      case when e.key = 'note' then 'string' when e.key = 'minutes' then 'object'
        when e.key in ('plays', 'sets', 'skills') then 'array' end) then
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
  -- How long each set, drill or play gets. Whatever left the plan loses its time.
  if p_plan ? 'minutes' then
    if exists (select 1 from jsonb_each(p_plan -> 'minutes') e
      where jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-9]{1,3}$' or e.value::text::int not between 1
        and 180) then
      raise exception 'Each part can take 1 to 180 minutes.';
    end if;
    cur.minutes := p_plan -> 'minutes';
  end if;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into cur.minutes
  from jsonb_each(coalesce(cur.minutes, '{}')) e
  where e.key = any (cur.sets)
    or exists (select 1 from public.practice_plays pp where pp.practice_id = p_practice and pp.play_id::text = e.key);
  cur.note := btrim(coalesce(p_plan ->> 'note', cur.note, ''));
  if length(cur.note) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if cur.sets = '{}' and cur.skills = '{}' and cur.note = '' and cur.minutes = '{}' then
    delete from public.practice_plans where practice_id = p_practice;
  else
    insert into public.practice_plans (practice_id, sets, skills, note, minutes)
      values (p_practice, cur.sets, cur.skills, cur.note, cur.minutes)
      on conflict (practice_id) do update
        set sets = excluded.sets, skills = excluded.skills, note = excluded.note,
          minutes = excluded.minutes, updated_at = now();
  end if;

  select concat_ws(', ',
    (select string_agg(p.title, ', ' order by pp.sort) from public.practice_plays pp
       join public.plays p on p.id = pp.play_id where pp.practice_id = p_practice),
    case cardinality(cur.sets) when 0 then null when 1 then '1 set or drill'
      else cardinality(cur.sets) || ' sets and drills' end,
    (select 'focus on ' || string_agg(sk.title, ', ' order by array_position(cur.skills, sk.id))
       from public.skills sk where sk.id = any (cur.skills)),
    case when cur.note <> '' then 'a note' end,
    case when cur.minutes <> '{}' then (select sum(e.value::int) from jsonb_each_text(cur.minutes) e)
      || ' minutes planned' end) into summary;
  perform public.log_action(auth.uid(), 'plan', null, p_practice,
    case when summary = '' then 'Cleared the plan' else 'Set the plan: ' || summary end);
end;
$_$;

-- As in 20261229140000, with each plan's minutes. Someone who can't see the plays doesn't get their times, or a plan
-- that is only plays.
create or replace function public.my_plays() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare on_ boolean := public.feature_enabled('practice_plans'); allowed boolean; sessions jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  allowed := public.can_see_plays();
  select coalesce(jsonb_object_agg(pl.practice_id, jsonb_build_object(
      'sets', to_jsonb(pl.sets), 'note', pl.note,
      'minutes', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(pl.minutes) e
          where allowed or e.key = any (pl.sets)),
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
  where on_ and (pl.sets <> '{}' or pl.skills <> '{}' or pl.note <> ''
    or allowed and exists (select 1 from public.practice_plays pp
      join public.plays p on p.id = pp.play_id and p.removed_at is null where pp.practice_id = pr.id));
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

-- The latest plans of other practices, for a coach to copy into p_practice. A plan made only of plays counts, and
-- so does the plan of a practice that was canceled. Plays removed since are left out.
create function public.coach_other_plans(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'name', x.name, 'kind', x.kind,
      'starts_at', x.starts_at, 'sets', to_jsonb(x.sets), 'skills', to_jsonb(x.skills), 'note', x.note,
      'minutes', x.minutes, 'plays', x.plays) order by x.starts_at desc, x.id), '[]'::jsonb)
    from (
      select pr.id, pr.title, pr.name, pr.kind, pr.starts_at, coalesce(pl.sets, '{}') as sets,
        coalesce(pl.skills, '{}') as skills, coalesce(pl.note, '') as note,
        coalesce(pl.minutes, '{}'::jsonb) as minutes, coalesce(a.plays, '[]'::jsonb) as plays
      from public.practices pr
      left join public.practice_plans pl on pl.practice_id = pr.id
      left join lateral (select jsonb_agg(pp.play_id order by pp.sort) as plays
        from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        where pp.practice_id = pr.id) a on true
      where pr.id is distinct from p_practice and (pl.practice_id is not null or a.plays is not null)
      order by pr.starts_at desc, pr.id limit 30) x);
end;
$$;
revoke all on function public.coach_other_plans(uuid) from public, anon;
grant execute on function public.coach_other_plans(uuid) to authenticated;
