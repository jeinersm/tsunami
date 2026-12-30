-- my_season() also says when someone has just been to their 10th, 25th, 50th practice ever, and every 50th
-- after that ("lifetime"), next to the season's own milestones (James, Dec 29 2026). The rest is as in 20261230020500.
create or replace function public.season_for(p_user uuid, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare today date := (p_now at time zone 'America/Los_Angeles')::date;
  this_year int := extract(year from today); recap_year int; mine jsonb; milestone int; recap jsonb; back boolean;
  my_rank int; my_match jsonb; match_on boolean;
  first boolean; lifetime int;
begin
  select p.season_match_on into match_on
    from public.profiles p where p.id = p_user and p.closed_at is null and not p.season_notes_off;
  if not found then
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

  -- Every practice they have been to, TeamUp history included. Only the exact count shows, so someone who passed a
  -- number before this existed, or whose TeamUp history is linked later, waits for the next one.
  select case when count(*) > 0 and (count(*) in (10, 25) or count(*) % 50 = 0)
    and max((x ->> 'at')::timestamptz) > p_now - interval '7 days' then count(*) end into lifetime
  from jsonb_array_elements(mine) x;

  select coalesce(max((x ->> 'at')::timestamptz) < p_now - interval '60 days', false) into back
  from jsonb_array_elements(mine) x;

  -- The week after someone's first practice ever. Coaches, people an admin has marked as not new and members brought
  -- over from TeamUp have been before, whatever their history here says, and so had anyone who came before the club
  -- started counting new players (settings.new_player_from).
  select count(*) = 1 and max((x ->> 'at')::timestamptz) > p_now - interval '7 days'
      and max((x ->> 'day')::date) >= (select st.new_player_from from public.settings st where st.id = 1)
      and coalesce(public.dropin_exempt(p_user), '') not in ('staff', 'lifted')
      and not exists (select 1 from public.memberships m where m.user_id = p_user and m.source = 'teamup')
    into first
  from jsonb_array_elements(mine) x;

  -- All club attendances in recap_year for active (non-closed) profiles, used for private rank and opted-in match.
  with all_went as (
    select s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
    from public.signups s
    join public.practices pr on pr.id = s.practice_id
    join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
    where s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
      and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    union all
    select c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
    from teamup.attendances a
    join teamup.customers c on lower(c.email) = lower(a.email) and c.linked_user is not null
    join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
    where a.status = 'Attended' and a.starts_at <= p_now
      and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
  ), totals as (
    select user_id, count(*) as n from all_went group by user_id
  ), ranked as (
    select user_id, dense_rank() over (order by n desc) as rk from totals
  )
  select rk into my_rank from ranked where user_id = p_user;

  if match_on then
    with my_days as (
      select distinct (x ->> 'day')::date as day
      from jsonb_array_elements(mine) x
      where extract(year from (x ->> 'day')::date) = recap_year
    ), other_days as (
      select distinct s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
      from public.signups s
      join public.practices pr on pr.id = s.practice_id
      join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where s.user_id <> p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= p_now
        and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
      union
      select distinct c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
      from teamup.attendances a
      join teamup.customers c on lower(c.email) = lower(a.email)
        and c.linked_user is not null and c.linked_user <> p_user
      join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where a.status = 'Attended' and a.starts_at <= p_now
        and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    ), shared as (
      select o.user_id, count(*) as shared_days, max(o.day) as last_day
      from other_days o join my_days m on m.day = o.day
      group by o.user_id
      having count(*) >= 2
      order by count(*) desc, max(o.day) desc, o.user_id asc
      limit 1
    )
    select jsonb_build_object(
      'name', trim(coalesce(pf.first_name, '') || case when nullif(trim(pf.last_name), '') is not null
        then ' ' || left(trim(pf.last_name), 1) || '.' else '' end),
      'shared_days', s.shared_days
    ) into my_match
    from shared s join public.profiles pf on pf.id = s.user_id;
  end if;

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
    'rank', my_rank,
    'match', my_match,
    'ready', today >= make_date(recap_year, 12, 15)) into recap
  from days having count(*) > 0;

  return jsonb_build_object('on', true, 'milestone', milestone, 'recap', recap, 'back', back, 'match_on', match_on,
    'first', coalesce(first, false), 'lifetime', lifetime);
end;
$$;
