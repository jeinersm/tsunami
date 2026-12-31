-- The award jar keeps past years' notes (James, Dec 30, 2026), and admins can look back at them. Until now the nightly
-- cleanup deleted a year's notes after January 31. Coaches still read a year's notes only while its jar is open.

-- The seasons whose notes the person signed in can read now: for admins this year's and every earlier one with notes,
-- and for coaches a season's while the jar is open.
create or replace function public.award_jar_seasons() returns setof integer
language sql stable security definer set search_path = '' as $$
  select y.season from (select extract(year from public.pacific_today())::integer - n as season
    from generate_series(0, 1) n) y
  cross join lateral public.award_jar_dates(y.season) d
  where public.is_staff() and now() >= d.opens and now() < d.ends
  union
  select extract(year from public.pacific_today())::integer where public.is_admin()
  union
  select n.season from public.award_notes n where public.is_admin()
$$;

-- "reading" is the season to pick awards for: the earliest one whose jar hasn't closed.
create or replace function public.award_jar_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); seasons integer[] := array(select public.award_jar_seasons() order by 1);
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('award_jar', 'Award jar notes');
  return jsonb_build_object('can_add', public.can_use_award_jar(),
    'season', extract(year from public.pacific_today())::integer,
    'reading', (select min(y) from unnest(seasons) y cross join lateral public.award_jar_dates(y) d
      where now() < d.ends),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'season', n.season, 'note', n.note,
        'title', n.title) order by n.created_at desc, n.id) from public.award_notes n
      where n.author = me), '[]'::jsonb),
    'seasons', (select jsonb_agg(jsonb_build_object('season', y, 'notes', coalesce((
        select jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'title', n.title) order by n.id)
        from public.award_notes n where n.season = y), '[]'::jsonb)) order by y desc) from unnest(seasons) y));
end;
$$;

-- Taken out of whatever the function holds now, so the rest of the cleanup stays as it is.
do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  cut text := $x$  delete from public.award_notes n
    where now() >= (select d.ends from public.award_jar_dates(n.season) d);
$x$;
begin
  if strpos(source, cut) = 0 then raise exception 'The award jar was not found in the nightly cleanup.'; end if;
  execute replace(source, cut, '');
end;
$do$;
