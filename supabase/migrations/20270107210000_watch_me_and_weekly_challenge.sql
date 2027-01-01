-- Two things in Level up (#level-up), beside the games and plans that need no database:
-- - A player asks a teammate going to the same practice to watch one thing, and reads what they saw afterward.
-- - Ten plays from Two seconds, the same for everyone each week. A name is on the list only when its player chose that.

-- ---- Watch one thing for me ----
create table public.watch_requests (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  watcher_id uuid not null references public.profiles(id) on delete cascade,
  topic text not null check (length(topic) between 1 and 80),
  note text not null default '' check (length(note) <= 140),
  status text not null default 'asked' check (status in ('asked', 'watching', 'not_now', 'told')),
  saw text not null default '' check (length(saw) <= 500),
  created_at timestamptz not null default now(),
  told_at timestamptz,
  unique (practice_id, user_id),
  check (user_id <> watcher_id),
  check ((status = 'told') = (told_at is not null))
);
comment on table public.watch_requests is
  'What a player asked one teammate to watch at a practice, and what they saw. '
  'Only the two of them can read it (my_watches).';
create index watch_requests_user on public.watch_requests (user_id);
create index watch_requests_watcher on public.watch_requests (watcher_id);
alter table public.watch_requests enable row level security;
revoke all on table public.watch_requests from public, anon, authenticated;
grant all on table public.watch_requests to service_role;

-- A name the way a roster shows it. Nobody outside the database can call this.
create function public.short_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(p.first_name || case when p.last_name <> ''
    then ' ' || left(p.last_name, 1) || '.' else ''
    end), ''), 'Player') from public.profiles p where p.id = p_user;
$$;

-- Asks somebody whose name the player can see on that practice's roster. Asking again replaces the last one there.
create function public.ask_to_watch(p_practice uuid, p_watcher uuid, p_topic text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); what text := btrim(coalesce(p_topic, '')); words text := btrim(coalesce(p_note, ''));
  starts timestamptz; before text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if length(what) not between 1 and 80 then raise exception 'Choose what they should watch.'; end if;
  if length(words) > 140 then raise exception 'Keep the note to 140 characters.'; end if;
  select p.starts_at into starts from public.practices p where p.id = p_practice and p.kind <> 'event'
    and not p.cancelled and p.ends_at > now();
  if starts is null then raise exception 'That practice is over or was canceled.'; end if;
  if not exists (select 1 from public.signups s where s.practice_id = p_practice and s.user_id = me
      and s.status = 'confirmed') then
    raise exception 'Book a spot in that practice first.';
  end if;
  if p_watcher is null or p_watcher = me or not exists (select 1 from public.practice_roster r
      where r.practice_id = p_practice and r.user_id = p_watcher and r.status = 'confirmed') then
    raise exception 'Choose someone who is going to that practice.';
  end if;
  -- One at a time for each practice, so two people asking at once can't get past the limit.
  perform pg_advisory_xact_lock(hashtextextended('tsunami.watch_requests:' || p_practice, 0));
  select w.status into before from public.watch_requests w where w.practice_id = p_practice and w.user_id = me;
  if before in ('watching', 'told') then
    raise exception 'Someone is already watching for you at that practice.';
  end if;
  if (select count(*) from public.watch_requests w where w.practice_id = p_practice and w.watcher_id = p_watcher
      and w.user_id <> me and w.status <> 'not_now') >= 2 then
    raise exception 'They''re already watching two people at that practice. Ask someone else.';
  end if;
  delete from public.watch_requests w where w.practice_id = p_practice and w.user_id = me;
  insert into public.watch_requests (practice_id, user_id, watcher_id, topic, note)
    values (p_practice, me, p_watcher, what, words);
  perform public.queue_push(p_watcher, 'watch_request', public.short_name(me) || ' asked you to watch one thing', what,
    '/#level-up/watch');
  perform public.queue_email(p_watcher, 'watch_request', public.short_name(me) || ' asked you to watch one thing',
    public.short_name(me) || ' would like you to watch one thing at practice on '
      || to_char(starts at time zone 'America/Los_Angeles', 'FMDay, FMMonth FMDD') || ': ' || what || E'.\n\n'
      || case when words <> '' then 'They wrote: ' || words || E'\n\n' else '' end
      || E'Say yes, or not this time:\n' || (select st.site_url from public.settings st where st.id = 1)
      || '/#level-up/watch', p_practice);
end;
$$;

-- The player takes it back, as long as nobody has written what they saw.
create function public.stop_asking(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  delete from public.watch_requests where id = p_id and user_id = auth.uid() and status <> 'told';
  if not found then raise exception 'They''ve already told you what they saw. Reload the page.'; end if;
end;
$$;

create function public.answer_watch(p_id uuid, p_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); w public.watch_requests;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_yes is null then raise exception 'Say yes or not this time.'; end if;
  update public.watch_requests set status = case when p_yes then 'watching' else 'not_now' end
    where id = p_id and watcher_id = me and status <> 'told' returning * into w;
  if w.id is null then raise exception 'They took this back. Reload the page.'; end if;
  if p_yes then
    perform public.queue_push(w.user_id, 'watch_answer', public.short_name(me) || ' will watch for you', w.topic,
      '/#level-up/watch');
  end if;
end;
$$;

-- What they saw, from when practice starts until two weeks later.
create function public.tell_watched(p_id uuid, p_saw text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); words text := btrim(coalesce(p_saw, '')); w public.watch_requests;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if length(words) not between 1 and 500 then raise exception 'Write what you saw, in up to 500 characters.'; end if;
  select r.* into w from public.watch_requests r where r.id = p_id and r.watcher_id = me for update;
  if w.id is null then raise exception 'They took this back. Reload the page.'; end if;
  if w.status <> 'watching' then raise exception 'You''ve already answered this one. Reload the page.'; end if;
  if not exists (select 1 from public.practices p where p.id = w.practice_id and p.starts_at <= now()) then
    raise exception 'You can write this once practice starts.';
  end if;
  update public.watch_requests set status = 'told', saw = words, told_at = now() where id = p_id;
  perform public.queue_push(w.user_id, 'watch_answer', public.short_name(me) || ' wrote what they saw', w.topic,
    '/#level-up/watch');
  perform public.queue_email(w.user_id, 'watch_answer', public.short_name(me) || ' wrote what they saw',
    'You asked them to watch: ' || w.topic || E'.\n\nRead it here:\n'
      || (select st.site_url from public.settings st where st.id = 1) || '/#level-up/watch',
    w.practice_id);
end;
$$;

-- Everything the page needs: the practices I can ask at and who is going, what I asked, and what I'm watching.
create function public.my_watches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'practices', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'starts_at', p.starts_at, 'going',
        (select coalesce(jsonb_agg(jsonb_build_object('id', r.user_id, 'name', r.display_name, 'pronouns', r.pronouns)
            order by r.display_name, r.user_id), '[]'::jsonb)
          from public.practice_roster r where r.practice_id = p.id and r.status = 'confirmed' and r.user_id <> me))
        order by p.starts_at, p.id), '[]'::jsonb)
      from public.signups s join public.practices p on p.id = s.practice_id
      where s.user_id = me and s.status = 'confirmed' and p.kind <> 'event' and not p.cancelled and p.ends_at > now()),
    'asked', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'practice', w.practice_id,
        'starts_at', p.starts_at, 'name', public.short_name(w.watcher_id), 'topic', w.topic, 'note', w.note,
        'status', w.status, 'saw', w.saw) order by p.starts_at desc, w.id), '[]'::jsonb)
      from public.watch_requests w join public.practices p on p.id = w.practice_id
      where w.user_id = me and (w.status = 'told' or not p.cancelled)),
    'watching', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'starts_at', p.starts_at,
        'name', public.short_name(w.user_id), 'topic', w.topic, 'note', w.note, 'status', w.status, 'saw', w.saw,
        'started', p.starts_at <= now()) order by p.starts_at desc, w.id), '[]'::jsonb)
      from public.watch_requests w join public.practices p on p.id = w.practice_id
      where w.watcher_id = me and w.status <> 'not_now' and not p.cancelled));
end;
$$;

-- ---- The weekly challenge ----
create table public.challenge_scores (
  week date not null check (extract(isodow from week) = 1),
  user_id uuid not null references public.profiles(id) on delete cascade,
  score smallint not null check (score between 0 and 10),
  shown boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (week, user_id)
);
comment on table public.challenge_scores is
  'How many of the week''s ten plays a player got right the first time. '
  'The app counts them, so it''s for fun. Others see '
  'a score only when shown is true (challenge_board).';
create index challenge_scores_user on public.challenge_scores (user_id);
alter table public.challenge_scores enable row level security;
revoke all on table public.challenge_scores from public, anon, authenticated;
grant all on table public.challenge_scores to service_role;

-- The Monday the week started on, at the pool.
create function public.challenge_week() returns date
language sql stable set search_path = '' as $$
  select date_trunc('week', now() at time zone 'America/Los_Angeles')::date;
$$;

-- This week's list, the player's own score, and who was on top last week.
create function public.challenge_board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); this_week date := public.challenge_week();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'week', this_week,
    'can_play', public.been_to_practice(me),
    'mine', (select jsonb_build_object('score', c.score, 'shown', c.shown) from public.challenge_scores c
      where c.week = this_week and c.user_id = me),
    'shown_before', coalesce((select c.shown from public.challenge_scores c where c.user_id = me
      order by c.week desc limit 1), false),
    'players', (select count(*) from public.challenge_scores c where c.week = this_week),
    'list', case when public.been_to_practice(me) then (
      select coalesce(jsonb_agg(jsonb_build_object('name', public.short_name(c.user_id), 'score', c.score,
        'me', c.user_id = me) order by c.score desc, c.created_at, c.user_id), '[]'::jsonb)
      from public.challenge_scores c where c.week = this_week and c.shown) else '[]'::jsonb end,
    'last', case when public.been_to_practice(me) then (
      select coalesce(jsonb_agg(public.short_name(c.user_id) order by c.created_at, c.user_id), '[]'::jsonb)
      from public.challenge_scores c where c.week = this_week - 7 and c.shown and c.score = (select max(x.score)
        from public.challenge_scores x where x.week = this_week - 7 and x.shown)) else '[]'::jsonb end);
end;
$$;

-- The first score of the week counts. p_week is the week the ten plays were for, in case it changed while they played.
create function public.save_challenge(p_week date, p_score integer, p_shown boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.been_to_practice(me) then raise exception 'This opens after your first practice.'; end if;
  if p_week is distinct from public.challenge_week() then
    raise exception 'A new week has started. Reload the page for this week''s plays.';
  end if;
  if p_score is null or p_score not between 0 and 10 then raise exception 'The score must be from 0 to 10.'; end if;
  insert into public.challenge_scores (week, user_id, score, shown)
    values (p_week, me, p_score, coalesce(p_shown, false)) on conflict (week, user_id) do nothing;
  return public.challenge_board();
end;
$$;

create function public.show_challenge(p_shown boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.challenge_scores set shown = coalesce(p_shown, false)
    where user_id = auth.uid() and week = public.challenge_week();
  return public.challenge_board();
end;
$$;

revoke all on function public.short_name(uuid), public.challenge_week() from public, anon, authenticated;
revoke all on function public.ask_to_watch(uuid, uuid, text, text), public.stop_asking(uuid),
  public.answer_watch(uuid, boolean), public.tell_watched(uuid, text), public.my_watches(), public.challenge_board(),
  public.save_challenge(date, integer, boolean), public.show_challenge(boolean) from public, anon;
grant execute on function public.short_name(uuid), public.challenge_week() to service_role;
grant execute on function public.ask_to_watch(uuid, uuid, text, text), public.stop_asking(uuid),
  public.answer_watch(uuid, boolean), public.tell_watched(uuid, text), public.my_watches(), public.challenge_board(),
  public.save_challenge(date, integer, boolean), public.show_challenge(boolean) to authenticated, service_role;

-- ---- Closing an account ----
create function public.forget_closed_level_up() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.watch_requests where user_id = new.id or watcher_id = new.id;
  delete from public.challenge_scores where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_level_up() from public, anon, authenticated;
create trigger profiles_closed_level_up before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_level_up();

-- ---- "Download my data", and the nightly cleanup ----
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'positions', public.my_positions(),$sql$;
  cleanup text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  last constant text := 'return gone;';
begin
  if strpos(source, part) = 0 then raise exception 'The positions in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$
    'asked_to_watch', public.my_watches() -> 'asked',
    'watched_for_others', public.my_watches() -> 'watching',
    'weekly_challenges', coalesce((select jsonb_agg(jsonb_build_object('week', c.week, 'score', c.score,
        'on_the_list', c.shown) order by c.week)
      from public.challenge_scores c where c.user_id = me), '[]'::jsonb),$sql$);
  if strpos(cleanup, last) = 0 then raise exception 'The end of prune_old_records was not found.'; end if;
  execute replace(cleanup, last, $sql$delete from public.watch_requests w using public.practices p
    where p.id = w.practice_id and p.ends_at < now() - case when w.status = 'told' then interval '1 year'
      else interval '14 days' end;
  get diagnostics n = row_count; gone := gone || jsonb_build_object('watch_requests', n);
  delete from public.challenge_scores where week < current_date - 60;
  get diagnostics n = row_count; gone := gone || jsonb_build_object('challenge_scores', n);
  return gone;$sql$);
end;
$do$;
