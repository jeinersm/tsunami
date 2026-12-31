-- News a player asks for: tournaments, club events, and practices that differ from the usual schedule. All off to start
-- with. Anyone who said they're interested in a tournament also hears when its spots open.
alter table public.profiles add column news_about text[] not null default '{}'
  constraint profiles_news_about_check check (news_about <@ array['tournaments', 'events', 'schedule']);
comment on column public.profiles.news_about is 'What the player asked to hear about: tournaments, events, schedule.';

create function public.set_my_news(p_topic text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_topic is null or p_topic not in ('tournaments', 'events', 'schedule') then
    raise exception 'Choose one of the kinds of news listed.';
  end if;
  update public.profiles set news_about = case when p_on then array_remove(news_about, p_topic) || p_topic
    else array_remove(news_about, p_topic) end
  where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Sign in first.'; end if;
end;
$$;
revoke all on function public.set_my_news(text, boolean) from public, anon;
grant execute on function public.set_my_news(text, boolean) to authenticated;

create or replace function public.clear_closed_reminder() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.practice_reminder_hours := null;
  new.news_about := '{}';
  return new;
end;
$$;

-- What changed, until it is sent. The message is written from the tournament, event or practice as it is by then.
create table public.club_news (
  id bigint generated always as identity primary key,
  what text not null check (what in ('added', 'open', 'canceled', 'moved')),
  tournament_id uuid references public.tournaments (id) on delete cascade,
  event_id uuid references public.club_events (id) on delete cascade,
  practice_id uuid references public.practices (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  check (num_nonnulls(tournament_id, event_id, practice_id) = 1)
);
comment on table public.club_news is 'Changes waiting to be told to players who asked for that kind of news.';
create index club_news_waiting_idx on public.club_news (created_at) where sent_at is null;
create index club_news_tournament_idx on public.club_news (tournament_id);
create index club_news_event_idx on public.club_news (event_id);
create index club_news_practice_idx on public.club_news (practice_id);
alter table public.club_news enable row level security;
revoke all on table public.club_news from public, anon, authenticated;

create function public.note_tournament_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.club_news (what, tournament_id) values ('added', new.id);
  elsif old.announced_at is null and new.announced_at is not null then
    insert into public.club_news (what, tournament_id) values ('open', new.id);
  end if;
  return null;
end;
$$;
create function public.note_event_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.club_news (what, event_id) values ('added', new.id);
  return null;
end;
$$;
create function public.note_practice_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.club_news (what, practice_id) values ('added', new.id);
  elsif new.cancelled and not old.cancelled then
    insert into public.club_news (what, practice_id) values ('canceled', new.id);
  elsif not new.cancelled and (new.starts_at <> old.starts_at or new.title <> old.title) then
    insert into public.club_news (what, practice_id) values ('moved', new.id);
  end if;
  return null;
end;
$$;
revoke all on function public.note_tournament_news(), public.note_event_news(), public.note_practice_news()
  from public, anon, authenticated;
create trigger club_news_insert after insert on public.tournaments
  for each row execute function public.note_tournament_news();
create trigger club_news_open after update of announced_at on public.tournaments
  for each row execute function public.note_tournament_news();
create trigger club_news_insert after insert on public.club_events
  for each row execute function public.note_event_news();
create trigger club_news_insert after insert on public.practices
  for each row execute function public.note_practice_news();
create trigger club_news_change after update of cancelled, starts_at, title on public.practices
  for each row execute function public.note_practice_news();

-- A practice is part of the usual schedule when the same pool has one at the same time a week before or after it.
create function public.usual_practice(p_practice uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.kind in ('practice', 'olympic_club') and exists (
    select 1 from public.practices o
    where o.id <> p.id and o.title = p.title and o.kind = p.kind
      and o.starts_at at time zone 'America/Los_Angeles' in (
        p.starts_at at time zone 'America/Los_Angeles' - interval '7 days',
        p.starts_at at time zone 'America/Los_Angeles' + interval '7 days'))
  from public.practices p where p.id = p_practice
$$;
revoke all on function public.usual_practice(uuid) from public, anon, authenticated;

-- Runs every five minutes. It waits until nothing has changed for 15 minutes, for an hour at most, so one sitting
-- becomes one message, and it only sends between 9 AM and 9 PM Pacific.
create function public.queue_club_news() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; url text; batch bigint[];
  pacific timestamp := now() at time zone 'America/Los_Angeles';
  br constant text := chr(10) || chr(10);
begin
  delete from public.club_news where created_at < now() - interval '30 days';
  if pacific::time not between time '09:00' and time '21:00' then return 0; end if;
  select array_agg(x.id) into batch from (
    select id from public.club_news where sent_at is null order by id for update skip locked) x;
  if batch is null or exists (
    select 1 from public.club_news where id = any (batch)
    having max(created_at) > now() - interval '15 minutes' and min(created_at) > now() - interval '1 hour') then
    return 0;
  end if;
  update public.club_news set sent_at = now() where id = any (batch);
  select st.site_url into url from public.settings st where st.id = 1;
  for r in
    with waiting as (
      select w.tournament_id, w.event_id, w.practice_id, min(w.created_at) as since, bool_or(w.what = 'open') as opened,
        bool_or(w.what = 'added') as added, bool_or(w.what = 'canceled') as canceled
      from public.club_news w where w.id = any (batch) group by 1, 2, 3
    ), items as (
      select 'tournaments' as topic, w.tournament_id as id, w.opened, w.since,
        case when w.opened then 'Tournament spots are open: ' else 'New tournament: ' end || t.name as headline,
        to_char(t.starts_on, 'FMMon FMDD')
          || case when t.ends_on > t.starts_on then ' to ' || to_char(t.ends_on, 'FMMon FMDD') else '' end || '. '
          || case when w.opened then 'Answer In by ' || to_char(t.response_due_on, 'FMMon FMDD') || ' to get a spot.'
               else 'Tell us if you''re interested.' end as says,
        '/#tournaments' as link, t.starts_on::timestamp as day
      from waiting w join public.tournaments t on t.id = w.tournament_id
      where t.starts_on > pacific::date and (not w.opened or public.tournament_answers_open(t))
      union all
      select 'events', w.event_id, false, w.since, 'New event: ' || e.title,
        to_char(e.starts_at at time zone 'America/Los_Angeles', 'FMDay, FMMon FMDD "at" FMHH12:MI AM')
          || coalesce(', ' || nullif(e.place, ''), '') || '.',
        '/#events', e.starts_at at time zone 'America/Los_Angeles'
      from waiting w join public.club_events e on e.id = w.event_id
      where e.cancelled_at is null and e.starts_at > now() and public.feature_enabled('club_events')
      union all
      select 'schedule', w.practice_id, false, w.since,
        case when p.cancelled then 'Canceled: ' when w.added then 'Added to the schedule: ' else 'Changed: ' end
          || public.session_label(p.id),
        case when p.cancelled then 'This one isn''t happening.'
          when w.added then 'It isn''t part of the usual week.' else 'The time or the pool is different now.' end,
        case when p.cancelled then '/#practices' else '/#practice-' || p.id end,
        p.starts_at at time zone 'America/Los_Angeles'
      from waiting w join public.practices p on p.id = w.practice_id
      where p.starts_at > now() and p.eligibility <> 'invite'
        -- Added and canceled in one sitting is no news, and neither is another week of the usual schedule.
        and not (w.added and (p.cancelled or public.usual_practice(p.id)))
        and (p.cancelled or not w.canceled)
    )
    select f.id as user_id, count(*)::int as things, min(i.headline) as headline, min(i.says) as says,
      min(i.link) as link,
      string_agg(i.headline || chr(10) || i.says || chr(10) || url || i.link, br
        order by i.day, i.headline) as everything,
      left(string_agg(i.headline, '. ' order by i.day, i.headline), 240) as short,
      bool_or(i.topic = any (f.news_about)) as asked
    from items i join public.profiles f on f.closed_at is null and (i.topic = any (f.news_about)
      or (i.opened and exists (select 1 from public.tournament_players tp
        where tp.tournament_id = i.id and tp.user_id = f.id and tp.answer = 'maybe')))
    left join lateral public.tier_of(f.id, now()) tier on true
    where coalesce(tier.can_sign_up, true)
      and not (i.topic = 'tournaments' and i.opened and exists (select 1 from public.tournament_players tp
        where tp.tournament_id = i.id and tp.user_id = f.id and tp.answer <> 'maybe'))
      and not (i.topic = 'schedule' and (
        -- Players with a place there have their own message about it.
        exists (select 1 from public.signups s where s.practice_id = i.id and s.user_id = f.id
          and (s.status in ('pending', 'confirmed', 'waitlist') or s.cancelled_at >= i.since - interval '1 minute'))
        or exists (select 1 from public.practices p where p.id = i.id and p.eligibility = 'tiers'
          and (tier.id is null or tier.id <> all (p.eligible_tiers)))
        or coalesce(public.cohort_limit(f.id, i.id) = 'only', false)))
    group by f.id
  loop
    if exists (select 1 from public.push_subscriptions where user_id = r.user_id) then
      perform public.queue_push(r.user_id, 'club_news',
        case when r.things = 1 then r.headline else r.things || ' updates from Tsunami' end,
        case when r.things = 1 then r.says else r.short end,
        case when r.things = 1 then r.link else '/#practices' end);
    else
      perform public.queue_email(r.user_id, 'club_news',
        case when r.things = 1 then r.headline else r.things || ' updates from Tsunami' end,
        r.everything || br || case
          when r.asked then 'You asked to hear about this. To change what we send, go to Club news on your '
            || 'Account page: ' || url || '/#account'
          else 'You said you were interested. If you can''t make it, change your answer to Out.' end);
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_club_news() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('club-news', '*/5 * * * *', 'select public.queue_club_news()');
  end if;
end;
$$;
