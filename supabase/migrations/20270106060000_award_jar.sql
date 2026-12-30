-- The award jar: all year, players write down things that deserve an award. Admins can read the notes at any time and
-- coaches in December and January, without the writer's name, to pick the titles for season superlatives. After January
-- the notes are deleted. Off until an admin turns it on in Setup, Features.

create table public.award_notes (
  id uuid primary key default gen_random_uuid(),
  season integer not null check (season between 2026 and 2100),
  author uuid not null references public.profiles(id) on delete cascade,
  note text not null check (length(btrim(note)) between 1 and 280),
  title text check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null default now()
);
create index award_notes_author on public.award_notes (author);
create index award_notes_season on public.award_notes (season);
alter table public.award_notes enable row level security;
revoke all on public.award_notes from public, anon, authenticated;
grant all on public.award_notes to service_role;
comment on table public.award_notes is 'The award jar. Only functions use it, and none of them says who wrote a note.';

-- Added to whatever the function holds now, so switches added by other migrations stay.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure); ending text := $x$}'::jsonb$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "award_jar": false' || ending);
end;
$do$;

-- When coaches can read a season's notes: December 1 through January 31, Pacific time.
create function public.award_jar_dates(p_season integer) returns table (opens timestamptz, ends timestamptz)
language sql stable set search_path = '' as $$
  select make_date(p_season, 12, 1)::timestamp at time zone 'America/Los_Angeles',
    make_date(p_season + 1, 2, 1)::timestamp at time zone 'America/Los_Angeles'
$$;

-- The seasons whose notes the person signed in can read now: for admins this year's at any time, and for coaches and
-- admins a season's while the jar is open. In January that gives admins two.
create function public.award_jar_seasons() returns setof integer
language sql stable security definer set search_path = '' as $$
  select y.season from (select extract(year from public.pacific_today())::integer - n as season, n
    from generate_series(0, 1) n) y
  cross join lateral public.award_jar_dates(y.season) d
  where (y.n = 0 and public.is_admin()) or (public.is_staff() and now() >= d.opens and now() < d.ends)
$$;

-- Whether the person signed in may add a note: coaches, and players who have been to a practice and aren't blocked.
create function public.can_use_award_jar() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() or (not public.is_suspended(auth.uid()) and public.been_to_practice(auth.uid()))
$$;

-- A player's own notes, and for admins and coaches everyone's from the seasons they can read. Those come in no
-- particular order and with no date, which could give away who wrote them. "reading" is the season to pick awards for.
create function public.award_jar_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); seasons integer[] := array(select public.award_jar_seasons() order by 1);
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('award_jar', 'Award jar notes');
  return jsonb_build_object('reading', seasons[1], 'can_add', public.can_use_award_jar(),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'title', n.title)
        order by n.created_at desc, n.id) from public.award_notes n
      where n.author = me), '[]'::jsonb),
    'seasons', (select jsonb_agg(jsonb_build_object('season', y, 'notes', coalesce((
        select jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'title', n.title) order by n.id)
        from public.award_notes n where n.season = y), '[]'::jsonb)) order by y) from unnest(seasons) y));
end;
$$;

create function public.add_award_note(p_note text, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); this_season integer := extract(year from public.pacific_today());
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('award_jar', 'Award jar notes');
  if not public.can_use_award_jar() then raise exception 'This opens after your first practice.'; end if;
  if btrim(coalesce(p_note, '')) = '' then raise exception 'Write what happened.'; end if;
  if length(btrim(p_note)) > 280 then raise exception 'Keep the note to 280 characters.'; end if;
  if length(btrim(p_title)) > 60 then raise exception 'Keep the award name to 60 characters.'; end if;
  perform 1 from public.profiles where id = me for update; -- one at a time, so the limit holds
  if (select count(*) from public.award_notes n where n.author = me and n.season = this_season) >= 30 then
    raise exception 'You have 30 notes in the jar, which is the most for one year. Remove one to add another.';
  end if;
  insert into public.award_notes (season, author, note, title)
    values (this_season, me, btrim(p_note), nullif(btrim(p_title), ''));
end;
$$;

-- Your own note at any time, or for admins and coaches any note they can read.
create function public.remove_award_note(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  delete from public.award_notes n where n.id = p_id
    and (n.author = auth.uid() or n.season in (select public.award_jar_seasons()));
  if not found then raise exception 'That note is gone. Reload the page.'; end if;
end;
$$;

revoke all on function public.award_jar_dates(integer), public.award_jar_seasons(), public.can_use_award_jar(),
  public.award_jar_feed(), public.add_award_note(text, text), public.remove_award_note(uuid)
  from public, anon, authenticated;
grant execute on function public.award_jar_feed(), public.add_award_note(text, text), public.remove_award_note(uuid)
  to authenticated;
grant execute on function public.award_jar_dates(integer), public.award_jar_seasons(), public.can_use_award_jar(),
  public.award_jar_feed(), public.add_award_note(text, text), public.remove_award_note(uuid) to service_role;

create function public.forget_closed_award_notes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.award_notes where author = new.id;
  return new;
end;
$$;
create trigger forget_closed_award_notes after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_award_notes();
revoke all on function public.forget_closed_award_notes() from public, anon, authenticated;

-- The nightly cleanup deletes a season's notes after January 31.
do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure); ending text := '  return gone;';
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.award_notes n
    where now() >= (select d.ends from public.award_jar_dates(n.season) d);
$x$ || ending);
end;
$do$;

-- "Download my data": the notes the player wrote. A note someone else wrote about them can't be found by name.
do $do$
declare source text := pg_get_functiondef('public.my_club_records()'::regprocedure);
  start text := $x$order by x.title, x.at), '[]'::jsonb) from ($x$;
begin
  if strpos(source, start) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, start, start || $x$
    select 'Award jar' as title, n.created_at as at, jsonb_build_object('record', 'Award jar', 'season', n.season,
      'note', n.note, 'award', n.title) as record
    from public.award_notes n where n.author = auth.uid()
    union all$x$);
end;
$do$;
