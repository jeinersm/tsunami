-- Early interest in a tournament: players can say Maybe as soon as it's on the calendar. Three mixed divisions
-- (Competitive, Intermediate and Rec), a question about a possible game for women, trans and nonbinary players, and one
-- about team housing. Neither answer changes a division or a roster spot. How far away a tournament is decides whether
-- players are asked about rides (near), rides and housing (drive) or housing (far).
alter table public.tournament_extras
  add column wtnb_game boolean not null default false,
  add column trip text constraint tournament_extras_trip_check check (trip in ('near', 'drive', 'far')),
  drop constraint tournament_extras_divisions_check,
  add constraint tournament_extras_divisions_check
    check (divisions <@ array['competitive', 'intermediate', 'rec', 'wtnb']);
update public.tournament_extras set trip = 'drive' where travel;
alter table public.tournament_player_extras
  add column wtnb_game boolean not null default false,
  add column team_housing text
    constraint tournament_player_extras_team_housing_check check (team_housing in ('yes', 'maybe', 'no')),
  drop constraint tournament_player_extras_division_check,
  add constraint tournament_player_extras_division_check
    check (division in ('competitive', 'intermediate', 'rec', 'wtnb'));

-- Leaving the new choices out, as a page opened before this change does, keeps them as they were.
drop function public.coach_save_tournament_extras(uuid, text[], boolean, integer, boolean, text);
create function public.coach_save_tournament_extras(p_tournament uuid, p_divisions text[], p_silver boolean,
  p_shifts integer, p_travel boolean, p_note text, p_wtnb_game boolean default null,
  p_trip text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform public.require_feature('tournaments_igla', 'Tournament extras');
  if not exists (select 1 from public.tournaments where id = p_tournament) then
    raise exception 'Tournament not found.';
  end if;
  if coalesce(p_shifts, 0) not between 0 and 10 then raise exception 'Use 0 to 10 volunteer shifts.'; end if;
  if not coalesce(p_divisions, '{}') <@ array['competitive', 'intermediate', 'rec', 'wtnb'] then
    raise exception 'Choose divisions from the list.';
  end if;
  if p_trip not in ('near', 'drive', 'far') then raise exception 'Choose how far away it is.'; end if;
  if char_length(trim(coalesce(p_note, ''))) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  insert into public.tournament_extras as x
      (tournament_id, divisions, silver_needed, volunteer_shifts, travel, note, wtnb_game, trip)
    values (p_tournament, coalesce(p_divisions, '{}'), coalesce(p_silver, false), coalesce(p_shifts, 0),
      coalesce(p_travel, false), trim(coalesce(p_note, '')), coalesce(p_wtnb_game, false),
      case when p_travel then coalesce(p_trip, 'drive') end)
    on conflict (tournament_id) do update set divisions = excluded.divisions, silver_needed = excluded.silver_needed,
      volunteer_shifts = excluded.volunteer_shifts, travel = excluded.travel, note = excluded.note,
      wtnb_game = coalesce(p_wtnb_game, x.wtnb_game),
      trip = case when p_travel then coalesce(p_trip, x.trip, 'drive') end;
  update public.tournament_player_extras set division = null
    where tournament_id = p_tournament and division is not null and division <> all (coalesce(p_divisions, '{}'));
  if p_wtnb_game = false then
    update public.tournament_player_extras set wtnb_game = false where tournament_id = p_tournament and wtnb_game;
  end if;
end;
$$;
revoke all on function public.coach_save_tournament_extras(uuid, text[], boolean, integer, boolean, text, boolean,
  text)
  from public, anon;
grant execute on function public.coach_save_tournament_extras(uuid, text[], boolean, integer, boolean, text, boolean,
  text)
  to authenticated;

-- For the two new answers, null keeps what is saved and an empty team housing answer clears it.
drop function public.save_my_tournament_extras(uuid, text, text, text);
create function public.save_my_tournament_extras(p_tournament uuid, p_division text, p_ride text, p_housing text,
  p_wtnb_game boolean default null, p_team_housing text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); x public.tournament_extras;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('tournaments_igla', 'Tournament extras');
  -- Held until commit, so a coach can't take a question away while it's being answered.
  select e.* into x from public.tournament_extras e join public.tournaments t on t.id = e.tournament_id
    where e.tournament_id = p_tournament and t.ends_on >= (now() at time zone 'America/Los_Angeles')::date
    for share of e;
  if not found then raise exception 'Tournament not found.'; end if;
  if not exists (select 1 from public.tournament_players
                 where tournament_id = p_tournament and user_id = me and answer <> 'out') then
    raise exception 'Answer In or Maybe first.';
  end if;
  if p_division is not null and p_division <> all (x.divisions) then
    raise exception 'Choose a division from the list.';
  end if;
  if (p_ride is not null and p_ride not in ('need', 'offer'))
     or (p_housing is not null and p_housing not in ('need', 'offer'))
     or (p_team_housing is not null and p_team_housing not in ('', 'yes', 'maybe', 'no')) then
    raise exception 'Choose from the list.';
  end if;
  insert into public.tournament_player_extras as o
      (tournament_id, user_id, division, ride, housing, wtnb_game, team_housing)
    values (p_tournament, me, p_division, case when x.trip in ('near', 'drive') then p_ride end,
      case when x.trip in ('drive', 'far') then p_housing end,
      x.wtnb_game and coalesce(p_wtnb_game, false),
      case when x.trip in ('drive', 'far') then nullif(p_team_housing, '') end)
    on conflict (tournament_id, user_id) do update set division = excluded.division, ride = excluded.ride,
      housing = excluded.housing, wtnb_game = x.wtnb_game and coalesce(p_wtnb_game, o.wtnb_game),
      team_housing = case when x.trip is null or x.trip = 'near' then null
        when p_team_housing is null then o.team_housing
        else nullif(p_team_housing, '') end;
end;
$$;
revoke all on function public.save_my_tournament_extras(uuid, text, text, text, boolean, text) from public, anon;
grant execute on function public.save_my_tournament_extras(uuid, text, text, text, boolean, text) to authenticated;

create or replace function public.tournament_extras_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); staff boolean := public.is_staff();
begin
  if me is null then raise exception 'Sign in to see tournaments.'; end if;
  if not public.feature_enabled('tournaments_igla') then return null; end if;
  return coalesce((select jsonb_object_agg(x.tournament_id, jsonb_build_object('divisions', x.divisions,
      'silver_needed', x.silver_needed, 'volunteer_shifts', x.volunteer_shifts, 'travel', x.travel, 'note', x.note,
      'wtnb_game', x.wtnb_game, 'trip', x.trip,
      'mine', jsonb_build_object('division', e.division, 'ride', e.ride, 'housing', e.housing,
        'team_housing', e.team_housing, 'wtnb_game', coalesce(e.wtnb_game, false),
        'registered', e.registered_at is not null,
        'silver', case when x.silver_needed then public.usawp_silver(me) end,
        'shifts', case when x.volunteer_shifts > 0 then public.volunteer_shifts_this_year(me) end),
      'players', case when staff then coalesce((select jsonb_agg(jsonb_build_object('user_id', tp.user_id,
          'name', public.person_name(tp.user_id), 'answer', tp.answer, 'status', tp.status, 'division', o.division,
          'ride', o.ride, 'housing', o.housing, 'team_housing', o.team_housing,
          'wtnb_game', coalesce(o.wtnb_game, false), 'registered', o.registered_at is not null,
          'silver', case when x.silver_needed then public.usawp_silver(tp.user_id) end,
          'shifts', case when x.volunteer_shifts > 0 then public.volunteer_shifts_this_year(tp.user_id) end)
          order by public.person_name(tp.user_id))
        from public.tournament_players tp left join public.tournament_player_extras o
          on o.tournament_id = tp.tournament_id and o.user_id = tp.user_id
        where tp.tournament_id = x.tournament_id and tp.answer <> 'out'), '[]') end))
    from public.tournament_extras x join public.tournaments t on t.id = x.tournament_id
    left join public.tournament_player_extras e on e.tournament_id = x.tournament_id and e.user_id = me
    where t.ends_on >= (now() at time zone 'America/Los_Angeles')::date), '{}');
end;
$$;

-- The player's own data gains the two answers. Everything else in it stays as it is.
do $do$
declare source text := pg_get_functiondef('public.my_club_records()'::regprocedure);
  found constant text := $sql$'housing', o.housing,$sql$;
begin
  if strpos(source, found) = 0 then raise exception 'The tournament choices in the data export were not found.'; end if;
  execute replace(source, found, found || $sql$ 'team_housing', o.team_housing, 'wtnb_game', o.wtnb_game,$sql$);
end;
$do$;

-- Maybe is open before the reply date and both limits are set, so coaches can see who is interested. In still waits.
do $do$
declare source text := pg_get_functiondef('public.answer_tournament(uuid, text, text)'::regprocedure);
  found constant text := $sql$if p_answer <> 'out' and not public.tournament_answers_open(t) then$sql$;
begin
  if strpos(source, found) = 0 then raise exception 'The reply date check was not found.'; end if;
  execute replace(source, found, $sql$if p_answer <> 'out' and not public.tournament_answers_open(t)
     and not (p_answer = 'maybe' and (t.response_due_on is null
       or (t.field_cap is null and t.response_due_on >= public.pacific_today()))) then$sql$);
end;
$do$;
