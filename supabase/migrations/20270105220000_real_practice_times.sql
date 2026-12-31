-- How long each part of a practice plan really took. A coach marks it once the practice has started, and a copy of the
-- plan starts from those times (coach_other_plans).
alter table public.practice_plans add column took jsonb not null default '{}'
  constraint practice_plans_took_check check (jsonb_typeof(took) = 'object');
comment on column public.practice_plans.took is
  'Minutes each part really took, by set or drill id or play id. 0 means it was skipped. Empty until a coach marks it.';

-- A practice's plan with both times, for the coach who marks them. my_plays leaves a plan out a day after practice, and
-- players don't see what was skipped.
create function public.coach_plan_times(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then return null; end if;
  return (select jsonb_build_object('sets', to_jsonb(coalesce(pl.sets, '{}')),
      'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by pp.sort),
          '[]'::jsonb)
        from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        where pp.practice_id = pr.id),
      'minutes', coalesce(pl.minutes, '{}'::jsonb), 'took', coalesce(pl.took, '{}'::jsonb))
    from public.practices pr left join public.practice_plans pl on pl.practice_id = pr.id
    where pr.id = p_practice);
end;
$$;
revoke all on function public.coach_plan_times(uuid) from public, anon;
grant execute on function public.coach_plan_times(uuid) to authenticated;

create function public.coach_save_plan_times(p_practice uuid, p_took jsonb) returns void
language plpgsql security definer set search_path = '' as $_$
declare pr public.practices; kept jsonb; skipped integer;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then
    raise exception 'Practice plans are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if jsonb_typeof(p_took) is distinct from 'object' then
    raise exception 'Couldn''t read those times. Reload and try again.';
  end if;
  if exists (select 1 from jsonb_each(p_took) e where jsonb_typeof(e.value) <> 'number'
      or e.value::text !~ '^[0-9]{1,3}$' or e.value::text::int > 180) then
    raise exception 'Each part can take up to 180 minutes.';
  end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This practice was canceled.'; end if;
  if pr.starts_at > now() then raise exception 'You can mark the times once practice starts.'; end if;

  -- Only what is in the plan.
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'), count(*) filter (where e.value = '0') into kept, skipped
  from jsonb_each(p_took) e
  where exists (select 1 from public.practice_plans pl where pl.practice_id = p_practice and e.key = any (pl.sets))
    or exists (select 1 from public.practice_plays pp where pp.practice_id = p_practice and pp.play_id::text = e.key);
  if kept = '{}' then raise exception 'Mark at least one part of the plan.'; end if;
  insert into public.practice_plans (practice_id, took) values (p_practice, kept)
    on conflict (practice_id) do update set took = excluded.took, updated_at = now();
  perform public.log_action(auth.uid(), 'plan', null, p_practice, 'Marked how long the plan took: '
    || (select sum(e.value::int) from jsonb_each_text(kept) e) || ' minutes'
    || case when skipped > 0 then ', ' || skipped || ' skipped' else '' end);
end;
$_$;
revoke all on function public.coach_save_plan_times(uuid, jsonb) from public, anon;
grant execute on function public.coach_save_plan_times(uuid, jsonb) to authenticated;

-- As in 20270106010000, but each part that was run has the time it took. A part that was skipped keeps the time it was
-- planned for, and is listed in "skipped".
create or replace function public.coach_other_plans(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'name', x.name, 'kind', x.kind,
      'starts_at', x.starts_at, 'sets', to_jsonb(x.sets), 'skills', to_jsonb(x.skills), 'note', x.note,
      'minutes', x.minutes || (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
        from jsonb_each(x.took) e where e.value <> '0'),
      'timed', x.took <> '{}',
      'skipped', (select coalesce(jsonb_agg(e.key order by e.key), '[]'::jsonb)
        from jsonb_each(x.took) e where e.value = '0'),
      'plays', x.plays) order by x.starts_at desc, x.id), '[]'::jsonb)
    from (
      select pr.id, pr.title, pr.name, pr.kind, pr.starts_at, coalesce(pl.sets, '{}') as sets,
        coalesce(pl.skills, '{}') as skills, coalesce(pl.note, '') as note,
        coalesce(pl.minutes, '{}'::jsonb) as minutes, coalesce(pl.took, '{}'::jsonb) as took,
        coalesce(a.plays, '[]'::jsonb) as plays
      from public.practices pr
      left join public.practice_plans pl on pl.practice_id = pr.id
      left join lateral (select jsonb_agg(pp.play_id order by pp.sort) as plays
        from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        where pp.practice_id = pr.id) a on true
      where pr.id is distinct from p_practice and (pl.practice_id is not null or a.plays is not null)
      order by pr.starts_at desc, pr.id limit 30) x);
end;
$$;
