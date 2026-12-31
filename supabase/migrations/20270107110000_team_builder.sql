-- The team builder (James, Dec 31). Players say which positions they play and whether they'd look after a new player,
-- and whoever makes teams gets what Auto-balance needs: who offered, and who has been on the same team lately.
alter table public.player_cohorts
  add column plays_goal boolean not null default false,
  add column welcomes_new boolean not null default false;
comment on table public.player_cohorts is
  'What balances teams: the practice cohort (set by admins), positions (set by the player or staff), and whether the '
  'player is happy to play goal or to be paired with someone at their first practice (set by the player).';

-- A player's own answers. The cohort is left out: players don't see any of the levels.
create function public.my_positions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return (select jsonb_build_object('set', coalesce(bool_or(c.plays_set), false),
      'hole_d', coalesce(bool_or(c.plays_hole_d), false), 'lefty', coalesce(bool_or(c.lefty), false),
      'goal', coalesce(bool_or(c.plays_goal), false), 'welcome', coalesce(bool_or(c.welcomes_new), false))
    from public.player_cohorts c where c.user_id = auth.uid());
end;
$$;

create function public.save_my_positions(p_set boolean, p_hole_d boolean, p_lefty boolean, p_goal boolean,
  p_welcome boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  perform 1 from public.profiles where id = auth.uid() and closed_at is null for share;
  if not found then raise exception 'Account not found.'; end if;
  insert into public.player_cohorts (user_id, plays_set, plays_hole_d, lefty, plays_goal, welcomes_new)
    values (auth.uid(), coalesce(p_set, false), coalesce(p_hole_d, false), coalesce(p_lefty, false),
      coalesce(p_goal, false), coalesce(p_welcome, false))
    on conflict (user_id) do update set plays_set = excluded.plays_set, plays_hole_d = excluded.plays_hole_d,
      lefty = excluded.lefty, plays_goal = excluded.plays_goal, welcomes_new = excluded.welcomes_new;
end;
$$;

-- For the Teams page of one practice: who with a spot is happy to play goal or offered to look after a new player, and
-- each pair who shared a team in the 60 days before it, with how many times. A pair is the two account IDs in order.
create function public.staff_team_hints(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  select * into pr from public.practices where id = p_practice;
  if not found then raise exception 'Practice not found.'; end if;
  return (
    with going as (
      select s.user_id from public.signups s where s.practice_id = pr.id and s.status = 'confirmed'
    ), past as (
      select s.practice_id, s.team, s.user_id
      from public.signups s join going g on g.user_id = s.user_id join public.practices x on x.id = s.practice_id
      where s.team is not null and s.status = 'confirmed' and not s.no_show and not x.cancelled
        and x.starts_at < pr.starts_at and x.starts_at > pr.starts_at - interval '60 days'
    ), met as (
      select a.user_id as one, b.user_id as two, count(*) as times
      from past a join past b on b.practice_id = a.practice_id and b.team = a.team and b.user_id > a.user_id
      group by 1, 2
    )
    select jsonb_build_object(
      'goal', coalesce((select jsonb_agg(c.user_id order by c.user_id)
        from public.player_cohorts c join going g using (user_id) where c.plays_goal), '[]'::jsonb),
      'welcome', coalesce((select jsonb_agg(c.user_id order by c.user_id)
        from public.player_cohorts c join going g using (user_id) where c.welcomes_new), '[]'::jsonb),
      'met', coalesce((select jsonb_agg(jsonb_build_array(m.one, m.two, m.times) order by m.one, m.two)
        from met m), '[]'::jsonb))
  );
end;
$$;
revoke all on function public.my_positions(), public.save_my_positions(boolean, boolean, boolean, boolean, boolean),
  public.staff_team_hints(uuid) from public, anon;
grant execute on function public.my_positions(), public.save_my_positions(boolean, boolean, boolean, boolean, boolean),
  public.staff_team_hints(uuid) to authenticated;

-- "Download my data" gains the player's answers.
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'club_records', public.my_club_records(),$sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The club records in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$
    'positions', public.my_positions(),$sql$);
end;
$do$;
