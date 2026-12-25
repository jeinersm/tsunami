-- Milestones and a season recap (docs/gold-star-plan.md, F47), from the attendance the database already keeps, here
-- and in TeamUp.
--  * A season is a calendar year, Pacific time. In January the recap is still last year's.
--  * What counts: a session the player had a confirmed spot in and wasn't marked a no-show for, once it has ended.
--    Events don't count; practices, Olympic Club sessions and bootcamps do.
--  * my_season() returns only the caller's own numbers, and nothing but the switch when they turned these off.
--  * my_data() includes the switch already, because it copies the whole profile.

alter table public.profiles add column season_notes_off boolean not null default false;
comment on column public.profiles.season_notes_off is
  'True when the player turned off milestones and the season recap. Set by set_my_season_notes.';

create function public.set_my_season_notes(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update public.profiles set season_notes_off = not p_on where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Account not found.'; end if;
end;
$$;

-- {on, milestone, recap}. milestone: the count this season when the latest practice reached a round number, for a week
-- or until the next practice. recap: season, practices, pool and pool_practices (the pool they went to most), streak
-- (weeks in a row, Monday to Sunday, with a practice), and ready (true from December 15 to the end of January).
-- p_now is a parameter so the tests can try every part of a year.
create function public.season_for(p_user uuid, p_now timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (p_now at time zone 'America/Los_Angeles')::date;
  this_year int := extract(year from today); recap_year int; mine jsonb; milestone int; recap jsonb;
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

  return jsonb_build_object('on', true, 'milestone', milestone, 'recap', recap);
end;
$$;

create function public.my_season() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.season_for(auth.uid(), now());
end;
$$;

revoke execute on function public.season_for(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke execute on function public.set_my_season_notes(boolean), public.my_season() from public, anon;
grant execute on function public.set_my_season_notes(boolean), public.my_season() to authenticated;
