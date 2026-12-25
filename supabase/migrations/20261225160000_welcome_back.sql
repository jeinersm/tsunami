-- A warm welcome after a long break (docs/gold-star-plan.md, the extra moments James picked).
--  * season_for adds back: true when the player has been to a practice before, and the last was over 60 days ago, here
--    or in TeamUp. The site shows it once they have booked again. Sixty days is Claude's choice; James can change it.
--  * What counts as being there is what counts for milestones, and the switch on the Account page turns it off too.
--  * Otherwise the function is as in 20261225040000. Its grants stay as they are: only my_season calls it.

create or replace function public.season_for(p_user uuid, p_now timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (p_now at time zone 'America/Los_Angeles')::date;
  this_year int := extract(year from today); recap_year int; mine jsonb; milestone int; recap jsonb; back boolean;
begin
  if not coalesce((select not season_notes_off from public.profiles where id = p_user), false) then
    return jsonb_build_object('on', false);
  end if;
  recap_year := case when extract(month from today) = 1 then this_year - 1 else this_year end;

  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'day', (at at time zone 'America/Los_Angeles')::date,
    'pool', pool)), '[]'::jsonb) into mine
  from (
    select pr.starts_at as at, pr.title as pool
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
    union all
    select (x ->> 'starts_at')::timestamptz, x ->> 'venue'
    from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
      where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= p_now
  ) went;

  select case when count(*) in (5, 10, 25, 50, 75, 100, 150, 200) and max((x ->> 'at')::timestamptz)
    > p_now - interval '7 days' then count(*) end into milestone
  from jsonb_array_elements(mine) x where extract(year from (x ->> 'day')::date) = this_year;

  select coalesce(max((x ->> 'at')::timestamptz) < p_now - interval '60 days', false) into back
  from jsonb_array_elements(mine) x;

  with days as (
    select (x ->> 'day')::date as day, nullif(trim(x ->> 'pool'), '') as pool from jsonb_array_elements(mine) x
    where extract(year from (x ->> 'day')::date) = recap_year
  ), pools as (
    select pool, count(*) as n from days where pool is not null group by pool order by n desc, max(day) desc limit 1
  ), weeks as (
    select distinct date_trunc('week', day)::date as week from days
  ), runs as (
    select count(*) as n from (select week - 7 * (row_number() over (order by week))::int as run from weeks) w
    group by run
  )
  select jsonb_build_object('season', recap_year, 'practices', count(*),
    'pool', (select pool from pools), 'pool_practices', (select n from pools),
    'streak', (select max(n) from runs),
    'ready', today >= make_date(recap_year, 12, 15)) into recap
  from days having count(*) > 0;

  return jsonb_build_object('on', true, 'milestone', milestone, 'recap', recap, 'back', back);
end;
$$;
