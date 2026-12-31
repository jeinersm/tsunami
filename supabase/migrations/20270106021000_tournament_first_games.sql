-- The boarding pass (site/boarding-pass.js) shows a player their team, cap number and first game. The first two are
-- saved already. This keeps each team's first game, in the clock time of the place it is played: Montreal isn't on
-- Pacific time, and players read it off a clock at that pool.
create table public.tournament_first_games (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  team smallint not null check (team between 1 and 4),
  starts_at timestamp without time zone not null,
  place text not null default '' check (length(place) <= 120),
  primary key (tournament_id, team)
);
comment on table public.tournament_first_games is
  'When and where each Tsunami team plays first. starts_at is local time at the tournament. Read through '
  'tournament_first_games(), written through coach_save_first_games().';
alter table public.tournament_first_games enable row level security;
revoke all on public.tournament_first_games from public, anon, authenticated;

-- By tournament id, then team number. Coaches get every team's; a player gets the one for their own published team. A
-- game left outside the dates after a coach moved the tournament, or for a team it no longer has, isn't shown.
create function public.tournament_first_games() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare staff boolean := public.is_staff();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return coalesce((select jsonb_object_agg(x.id, x.games) from (
    select t.id, jsonb_object_agg(g.team, jsonb_build_object(
      'at', to_char(g.starts_at, 'YYYY-MM-DD"T"HH24:MI'), 'place', g.place)) as games
    from public.tournament_first_games g
    join public.tournaments t on t.id = g.tournament_id
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    where t.ends_on >= public.pacific_today() and g.team <= t.team_count
      and g.starts_at::date between t.starts_on and t.ends_on
      and (staff or g.team = public.tournament_published_team(t, me))
    group by t.id) x), '{}'::jsonb);
end;
$$;

-- Replaces them all. p_games is [{"team": 1, "at": "2027-07-29T09:40", "place": "Pool 2"}, ...].
create function public.coach_save_first_games(p_tournament uuid, p_games jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if jsonb_typeof(p_games) is distinct from 'array' or exists (select 1 from jsonb_array_elements(p_games) g
    where jsonb_typeof(g) <> 'object' or coalesce(g ->> 'team', '') !~ '^[1-4]$'
      or coalesce(g ->> 'at', '') !~ '^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$') then
    raise exception 'Enter a date and a time for each first game.';
  end if;
  if (select count(*) <> count(distinct g ->> 'team') or max((g ->> 'team')::int) > t.team_count
      from jsonb_array_elements(p_games) g) then
    raise exception 'The teams changed. Reload and try again.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_games) g
    where left(g ->> 'at', 10)::date not between t.starts_on and t.ends_on) then
    raise exception 'The first game has to be on one of the tournament''s days.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_games) g where length(btrim(coalesce(g ->> 'place', ''))) > 120) then
    raise exception 'Keep the place to 120 characters.';
  end if;
  delete from public.tournament_first_games where tournament_id = t.id;
  insert into public.tournament_first_games (tournament_id, team, starts_at, place)
    select t.id, (g ->> 'team')::smallint, (g ->> 'at')::timestamp, btrim(coalesce(g ->> 'place', ''))
    from jsonb_array_elements(p_games) g;
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved first games for ' || t.name);
end;
$$;
revoke all on function public.tournament_first_games() from public, anon;
revoke all on function public.coach_save_first_games(uuid, jsonb) from public, anon;
grant execute on function public.tournament_first_games() to authenticated;
grant execute on function public.coach_save_first_games(uuid, jsonb) to authenticated;
