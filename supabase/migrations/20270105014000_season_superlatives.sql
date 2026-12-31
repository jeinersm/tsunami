-- Season superlatives: at the end of a season the team votes for awards such as Best Speedo. Only players who say yes
-- can be voted for, and nobody can read who voted for whom. Off until an admin turns it on in Setup, Features.

create table public.superlative_seasons (
  season integer primary key check (season between 2026 and 2100),
  closes_at timestamptz not null,
  opened_by uuid references public.profiles(id) on delete set null,
  opened_at timestamptz not null default now(),
  shared_at timestamptz
);
create index superlative_seasons_opened_by on public.superlative_seasons (opened_by);
create table public.superlative_awards (
  id uuid primary key default gen_random_uuid(),
  season integer not null references public.superlative_seasons(season) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 60),
  sort integer not null,
  unique (id, season)
);
create index superlative_awards_season on public.superlative_awards (season, sort);
create table public.superlative_players (
  season integer not null references public.superlative_seasons(season) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (season, user_id)
);
create index superlative_players_user on public.superlative_players (user_id);
-- Someone who leaves the running takes the votes for them, and any award, with them.
create table public.superlative_votes (
  award_id uuid not null,
  season integer not null,
  voter uuid not null references public.profiles(id) on delete cascade,
  choice uuid not null,
  primary key (award_id, voter),
  check (voter <> choice),
  foreign key (award_id, season) references public.superlative_awards(id, season) on delete cascade,
  foreign key (season, choice) references public.superlative_players(season, user_id) on delete cascade
);
create index superlative_votes_voter on public.superlative_votes (voter);
create index superlative_votes_choice on public.superlative_votes (season, choice);
create table public.superlative_winners (
  award_id uuid not null,
  season integer not null,
  user_id uuid not null,
  primary key (award_id, user_id),
  foreign key (award_id, season) references public.superlative_awards(id, season) on delete cascade,
  foreign key (season, user_id) references public.superlative_players(season, user_id) on delete cascade
);
create index superlative_winners_user on public.superlative_winners (season, user_id);

do $do$
declare t text;
begin
  foreach t in array array['seasons', 'awards', 'players', 'votes', 'winners'] loop
    execute format('alter table public.superlative_%s enable row level security', t);
    execute format('revoke all on public.superlative_%s from public, anon, authenticated', t);
    execute format('grant all on public.superlative_%s to service_role', t);
    execute format('comment on table public.superlative_%s is %L', t,
      'Season superlatives. Only functions use it.');
  end loop;
end;
$do$;

-- Added to whatever the function holds now, so switches added by other migrations stay.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure); ending text := $x$}'::jsonb$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "superlatives": false' || ending);
end;
$do$;

-- Who has each award by the votes: at least 2, and a tie gives it to everyone in it.
create function public.superlative_leaders(p_season integer)
returns table (award_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select x.award_id, x.choice from (
    select v.award_id, v.choice, count(*) as n, rank() over (partition by v.award_id order by count(*) desc) as place
    from public.superlative_votes v join public.profiles p on p.id = v.choice and p.closed_at is null
    where v.season = p_season group by v.award_id, v.choice) x
  where x.place = 1 and x.n >= 2
$$;

create function public.superlative_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.' else '' end)
  from public.profiles p where p.id = p_user
$$;

create function public.can_vote_superlatives(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_suspended(p_user) and public.been_to_practice(p_user)
$$;

-- The newest vote. Names go only to players who have been to a practice, and to coaches. Coaches see who is ahead once
-- voting ends, never the counts.
create function public.superlatives_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.superlative_seasons; staff boolean := public.is_staff();
  votes boolean; phase text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  votes := public.can_vote_superlatives(me);
  select * into s from public.superlative_seasons order by season desc limit 1;
  if not found or not (votes or staff) then return jsonb_build_object('phase', 'none', 'can_vote', votes); end if;
  phase := case when s.shared_at is not null then 'shared' when s.closes_at > now() then 'open' else 'closed' end;
  return jsonb_build_object('phase', phase, 'season', s.season, 'closes_at', s.closes_at, 'shared_at', s.shared_at,
    'can_vote', votes,
    'in', exists (select 1 from public.superlative_players p where p.season = s.season and p.user_id = me),
    'players', case when phase = 'open' then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.user_id, 'name', public.superlative_name(p.user_id))
        order by public.superlative_name(p.user_id), p.user_id)
      from public.superlative_players p where p.season = s.season and p.user_id <> me), '[]'::jsonb) end,
    'voters', case when staff and phase <> 'shared' then
      (select count(distinct v.voter) from public.superlative_votes v where v.season = s.season) end,
    'awards', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title,
        'my_vote', (select v.choice from public.superlative_votes v where v.award_id = a.id and v.voter = me),
        'winners', case
          when phase = 'shared' then (
            select coalesce(jsonb_agg(public.superlative_name(w.user_id) order by public.superlative_name(w.user_id)),
              '[]'::jsonb) from public.superlative_winners w where w.award_id = a.id)
          when phase = 'closed' and staff then (
            select coalesce(jsonb_agg(public.superlative_name(l.user_id) order by public.superlative_name(l.user_id)),
              '[]'::jsonb) from public.superlative_leaders(s.season) l where l.award_id = a.id) end)
        order by a.sort), '[]'::jsonb)
      from public.superlative_awards a where a.season = s.season));
end;
$$;

-- "Teammates can vote for me", on or off. Off also takes back an award already shared.
create function public.set_superlatives_running(p_in boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.superlative_seasons;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into s from public.superlative_seasons order by season desc limit 1 for share;
  if not found then raise exception 'There is no vote right now.'; end if;
  if not coalesce(p_in, false) then
    delete from public.superlative_players where season = s.season and user_id = me;
    return;
  end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  if s.shared_at is not null or s.closes_at <= now() then raise exception 'Voting has ended.'; end if;
  if not public.can_vote_superlatives(me) then raise exception 'This opens after your first practice.'; end if;
  insert into public.superlative_players (season, user_id) values (s.season, me) on conflict do nothing;
end;
$$;

-- One vote for each award, which can change until voting ends. Null takes it back.
create function public.vote_superlative(p_award uuid, p_choice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.superlative_seasons;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  select x.* into s from public.superlative_seasons x join public.superlative_awards a on a.season = x.season
    where a.id = p_award for share of x;
  if not found then raise exception 'That award is gone. Reload the page.'; end if;
  if s.shared_at is not null or s.closes_at <= now() then raise exception 'Voting has ended.'; end if;
  if not public.can_vote_superlatives(me) then raise exception 'This opens after your first practice.'; end if;
  if p_choice is null then
    delete from public.superlative_votes where award_id = p_award and voter = me;
    return;
  end if;
  if p_choice = me then raise exception 'You can''t vote for yourself.'; end if;
  perform 1 from public.superlative_players p where p.season = s.season and p.user_id = p_choice for key share;
  if not found then raise exception 'They''re no longer taking part. Pick someone else.'; end if;
  insert into public.superlative_votes (award_id, season, voter, choice) values (p_award, s.season, me, p_choice)
    on conflict (award_id, voter) do update set choice = excluded.choice;
end;
$$;

-- Opens the vote for this season (in January, the one that just ended), or changes it. The awards can change until the
-- first vote; the last day can change until the results are shared.
create function public.staff_save_superlatives(p_last_day date, p_titles text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date; s public.superlative_seasons; titles text[];
  this_season integer := extract(year from today) - case when extract(month from today) = 1 then 1 else 0 end;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  if p_last_day is null or p_last_day < today or p_last_day > today + 60 then
    raise exception 'Pick a last day in the next 60 days.';
  end if;
  select array_agg(btrim(t) order by n) into titles from unnest(p_titles) with ordinality x(t, n) where btrim(t) <> '';
  if coalesce(cardinality(titles), 0) not between 1 and 12 then raise exception 'Add between 1 and 12 awards.'; end if;
  if exists (select 1 from unnest(titles) t where length(t) > 60) then
    raise exception 'Keep each award to 60 characters.';
  end if;
  insert into public.superlative_seasons (season, closes_at, opened_by) values (this_season, now(), auth.uid())
    on conflict (season) do nothing;
  select * into s from public.superlative_seasons where season = this_season for update;
  if s.shared_at is not null then raise exception 'The results for % are already shared.', this_season; end if;
  update public.superlative_seasons set closes_at = (p_last_day + 1)::timestamp at time zone 'America/Los_Angeles'
    where season = this_season;
  if titles is distinct from (select array_agg(a.title order by a.sort) from public.superlative_awards a
                              where a.season = this_season) then
    if exists (select 1 from public.superlative_votes v where v.season = this_season) then
      raise exception 'People have voted, so the awards can''t change. You can still change the last day.';
    end if;
    delete from public.superlative_awards where season = this_season;
    insert into public.superlative_awards (season, title, sort)
      select this_season, t, n from unnest(titles) with ordinality x(t, n);
  end if;
end;
$$;

create function public.staff_end_superlatives() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  update public.superlative_seasons set closes_at = now() where shared_at is null and closes_at > now();
end;
$$;

-- Shows the winners of the chosen awards to everyone who can vote, and deletes the votes. The other awards go.
create function public.staff_share_superlatives(p_awards uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.superlative_seasons;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  select * into s from public.superlative_seasons order by season desc limit 1 for update;
  if not found or s.shared_at is not null then raise exception 'There is nothing to share.'; end if;
  if s.closes_at > now() then raise exception 'Voting is still open.'; end if;
  insert into public.superlative_winners (award_id, season, user_id)
    select l.award_id, s.season, l.user_id from public.superlative_leaders(s.season) l
    where l.award_id = any (p_awards);
  if not found then raise exception 'Pick at least one award with a winner.'; end if;
  delete from public.superlative_votes where season = s.season;
  delete from public.superlative_awards a where a.season = s.season
    and not exists (select 1 from public.superlative_winners w where w.award_id = a.id);
  update public.superlative_seasons set shared_at = now() where season = s.season;
end;
$$;

-- Deletes the newest vote with its awards, votes and results.
create function public.staff_remove_superlatives() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  delete from public.superlative_seasons where season = (select max(season) from public.superlative_seasons);
end;
$$;

revoke all on function public.superlative_leaders(integer), public.superlative_name(uuid),
  public.can_vote_superlatives(uuid) from public, anon, authenticated;
revoke all on function public.superlatives_feed(), public.set_superlatives_running(boolean),
  public.vote_superlative(uuid, uuid), public.staff_save_superlatives(date, text[]), public.staff_end_superlatives(),
  public.staff_share_superlatives(uuid[]), public.staff_remove_superlatives() from public, anon;
grant execute on function public.superlatives_feed(), public.set_superlatives_running(boolean),
  public.vote_superlative(uuid, uuid), public.staff_save_superlatives(date, text[]), public.staff_end_superlatives(),
  public.staff_share_superlatives(uuid[]), public.staff_remove_superlatives() to authenticated;
grant execute on function public.superlative_leaders(integer), public.superlative_name(uuid),
  public.can_vote_superlatives(uuid), public.superlatives_feed(), public.set_superlatives_running(boolean),
  public.vote_superlative(uuid, uuid), public.staff_save_superlatives(date, text[]), public.staff_end_superlatives(),
  public.staff_share_superlatives(uuid[]), public.staff_remove_superlatives() to service_role;

create function public.forget_closed_superlatives() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.superlative_votes where voter = new.id;
  delete from public.superlative_players where user_id = new.id;
  return new;
end;
$$;
create trigger forget_closed_superlatives after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_superlatives();
revoke all on function public.forget_closed_superlatives() from public, anon, authenticated;

-- "Download my data": taking part, awards won and the player's own votes. Not who voted for them.
do $do$
declare source text := pg_get_functiondef('public.my_club_records()'::regprocedure);
  start text := $x$order by x.title, x.at), '[]'::jsonb) from ($x$;
begin
  if strpos(source, start) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, start, start || $x$
    select 'Season superlatives' as title, q.opened_at as at, jsonb_build_object('record', 'Season superlatives',
      'season', q.season, 'taking_part', exists (select 1 from public.superlative_players p
        where p.season = q.season and p.user_id = auth.uid()),
      'awards', coalesce((select jsonb_agg(a.title order by a.sort) from public.superlative_winners w
        join public.superlative_awards a on a.id = w.award_id
        where w.season = q.season and w.user_id = auth.uid() and q.shared_at is not null), '[]'::jsonb),
      'votes', coalesce((select jsonb_agg(jsonb_build_object('award', a.title,
          'for', public.superlative_name(v.choice)) order by a.sort)
        from public.superlative_votes v join public.superlative_awards a on a.id = v.award_id
        where v.season = q.season and v.voter = auth.uid()), '[]'::jsonb)) as record
    from public.superlative_seasons q
    where exists (select 1 from public.superlative_players p where p.season = q.season and p.user_id = auth.uid())
      or exists (select 1 from public.superlative_votes v where v.season = q.season and v.voter = auth.uid())
    union all$x$);
end;
$do$;
