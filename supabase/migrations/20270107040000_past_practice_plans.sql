-- Past practice plans (James, Dec 31 2026): players can search the plans of practices that are over, so someone who
-- joins in July can read what the team worked on in June. my_plays still leaves a plan out a day after its practice.
--
-- For whoever can see plays (can_see_plays): players who have been to a practice, coaches and admins. Someone with only
-- an account can't, because anyone can make one. Only what players were already shown on the practice itself: not the
-- pool's notes, who led it, who came or how long each part took. Not a canceled practice, and nothing before a practice
-- ends. A plan keeps only the ids of its skills, sets and plays, so the page shows each one as it is now.
create function public.past_practice_plans() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then return '{"allowed": false, "plans": [], "skills": [], "plays": []}'; end if;
  return jsonb_build_object('allowed', true,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'name', x.name, 'kind', x.kind,
        'types', to_jsonb(x.types), 'starts_at', x.starts_at, 'sets', to_jsonb(x.sets), 'skills', to_jsonb(x.skills),
        'note', x.note, 'plays', x.plays,
        'minutes', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(x.minutes) e
          where e.key = any (x.sets) or x.plays ? e.key)) order by x.starts_at desc, x.id), '[]'::jsonb)
      from (
        select pr.id, pr.title, pr.name, pr.kind, pr.types, pr.starts_at, coalesce(pl.sets, '{}') as sets,
          coalesce(pl.skills, '{}') as skills, coalesce(pl.note, '') as note,
          coalesce(pl.minutes, '{}'::jsonb) as minutes, coalesce(a.plays, '[]'::jsonb) as plays
        from public.practices pr
        left join public.practice_plans pl on pl.practice_id = pr.id
        left join lateral (select jsonb_agg(pp.play_id order by pp.sort) as plays
          from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
          where pp.practice_id = pr.id) a on true
        where public.feature_enabled('practice_plans') and pr.ends_at <= now() and not pr.cancelled
          and (pl.sets <> '{}' or pl.skills <> '{}' or pl.note <> '' or a.plays is not null)) x),
    'skills', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'category', category,
        'summary', summary) order by lower(title)), '[]'::jsonb) from public.skills),
    'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title)
        order by lower(title)), '[]'::jsonb) from public.plays where removed_at is null));
end;
$$;
revoke all on function public.past_practice_plans() from public, anon;
grant execute on function public.past_practice_plans() to authenticated;
