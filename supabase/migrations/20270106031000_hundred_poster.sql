-- A poster for every 100 practices (100, 200, 300), for anyone who has reached one. my_season gives its numbers: the
-- latest full hundred, the hours in the water and the pool they went to most, counted over exactly those practices.

create function public.hundred_for(p_user uuid, p_now timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  with went as (
    select pr.starts_at as at, pr.ends_at - pr.starts_at as lasted, nullif(btrim(pr.title), '') as pool
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
    union all
    select (x ->> 'starts_at')::timestamptz, null, nullif(btrim(x ->> 'venue'), '')
    from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
      where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= p_now
  ), numbered as (
    select w.*, row_number() over (order by w.at) as n, count(*) over () as total from went w
  ), counted as (
    select * from numbered where n <= total - total % 100
  ), usual as (
    -- TeamUp's history has no end times, so those practices count as the usual length, and the hours say "about".
    select percentile_cont(0.5) within group (order by extract(epoch from pr.ends_at - pr.starts_at)) as seconds
    from public.practices pr
    where pr.kind <> 'event' and not pr.cancelled and exists (select 1 from counted c where c.lasted is null)
  )
  select jsonb_build_object('practices', count(*),
    'first_on', (min(c.at) at time zone 'America/Los_Angeles')::date,
    -- TeamUp's records start partway through the club's life. For someone already coming in their first year, the first
    -- practice on record may not be their first.
    'since', coalesce(min(c.at) < (select min(a.starts_at) from teamup.attendances a) + interval '1 year', false),
    'hours', round(sum(coalesce(extract(epoch from c.lasted), (select u.seconds from usual u))) / 3600),
    'about', bool_or(c.lasted is null),
    'pool', (select k.pool from counted k where k.pool is not null
      group by k.pool order by count(*) desc, max(k.at) desc limit 1))
  from counted c having count(*) > 0
$$;
revoke all on function public.hundred_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.hundred_for(uuid, timestamptz) to service_role;

-- Added to whatever my_season holds now, and only for someone who has milestones on.
do $do$
declare source text := pg_get_functiondef('public.my_season()'::regprocedure);
  part text := $x$  if (season ->> 'on')::boolean then
$x$;
begin
  if strpos(source, part) = 0 then raise exception 'The season numbers were not found.'; end if;
  execute replace(source, part, part
    || $x$    season := season || jsonb_build_object('hundred', public.hundred_for(auth.uid(), now()));
$x$);
end;
$do$;
