-- Past teams in Practice history (James, Jan 1): what your team was called and who was on it.
-- The name is saved with the team, because the lists in site/team-names.js can change later.
alter table public.signups add column team_name text;
comment on column public.signups.team_name is
  'What the team was called that day (site/team-names.js), saved with the team. Null without a team.';

-- Every way of leaving a team clears its name too.
create or replace function public.signups_goalie_no_team() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.role = 'goalie' or new.status <> 'confirmed' then new.team := null; end if;
  if new.team is null then new.team_name := null; end if;
  return new;
end;
$$;

-- staff_set_teams also takes what each cap color is called. Dropped first: with both versions, a call with two
-- arguments would match either.
drop function public.staff_set_teams(jsonb, jsonb);
create function public.staff_set_teams(p_teams jsonb, p_expected jsonb default null, p_names jsonb default null)
returns integer
language plpgsql security definer set search_path to 'public' as $$
declare k text; v text; n int := 0; s public.signups; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if jsonb_typeof(p_teams) is distinct from 'object' then raise exception 'Nothing to change.'; end if;
  -- Lock practices before signups, matching venue changes and cancellations.
  perform 1 from public.practices
    where id in (select practice_id from public.signups where id in
      (select key::uuid from jsonb_each(p_teams)))
    order by id for share;
  -- Order by key so two coaches can't deadlock.
  for k, v in select key, value #>> '{}' from jsonb_each(p_teams) order by key loop
    if v is not null and v not in ('black', 'blue', 'white', 'orange', 'brown', 'green') then
      raise exception 'Pick black, blue, white, orange, brown or green.';
    end if;
    select * into s from public.signups where id = k::uuid for update;
    if not found or s.status <> 'confirmed' then raise exception 'Only people on the list can be put on a team.'; end
      if;
    if p_expected is not null and (not (p_expected ? k) or s.team is distinct from (p_expected ->> k)) then
      raise exception 'Teams changed. Check the latest roster and try again.';
    end if;
    if s.role = 'goalie' and v is not null then raise exception 'Goalies don''t get a team.'; end if;
    select * into pr from public.practices where id = s.practice_id;
    if pr.cancelled or now() > public.checkin_closes(pr.ends_at) then raise exception 'This one is closed.'; end if;
    if v is not null and not (v = any(pr.team_colors)) then
      raise exception 'That cap color is unavailable at this pool.';
    end if;
    update public.signups set team = v, team_name = left(nullif(btrim(p_names ->> v), ''), 80) where id = s.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.staff_set_teams(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.staff_set_teams(jsonb, jsonb, jsonb) to authenticated, service_role;

-- The signed-in player's teams at practices that have started. Teammates read as they do on the roster, and "with" is
-- null for someone who may not see its names. No-shows and closed accounts are left out.
create function public.my_past_teams() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare me uuid := auth.uid(); hidden boolean := public.roster_access() = 'own';
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('starts_at', pr.starts_at, 'venue', pr.title, 'team', mine.team,
      'name', mine.team_name, 'with', case when not hidden then coalesce((
        select jsonb_agg(t.display_name order by t.display_name)
        from (select coalesce(nullif(trim(p.first_name
                || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.' else '' end), ''), 'Player')
                as display_name
              from public.signups s join public.profiles p on p.id = s.user_id
              where s.practice_id = mine.practice_id and s.team = mine.team and s.user_id <> me
                and s.status = 'confirmed' and not s.no_show and p.closed_at is null) t), '[]'::jsonb) end)
      order by pr.starts_at desc)
    from public.signups mine join public.practices pr on pr.id = mine.practice_id
    where mine.user_id = me and mine.team is not null and mine.status = 'confirmed' and not mine.no_show
      and not pr.cancelled and pr.starts_at <= now()), '[]'::jsonb);
end;
$$;
revoke all on function public.my_past_teams() from public, anon;
grant execute on function public.my_past_teams() to authenticated;

-- "Download my data" gains the player's own team at each practice.
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'no_show', s.no_show, $sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The signups in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$'team', s.team, 'team_name', s.team_name, $sql$);
end;
$do$;
