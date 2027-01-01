-- Four small things from James's plan of Dec 31, 2026: goalies who ask hear when a practice needs one, a player can say
-- they're going easy, a newcomer can ask for someone to walk in with, and players can see where people are going after
-- practice before they book.

-- ---- A practice needs a goalie ----
alter table public.profiles drop constraint profiles_news_about_check;
alter table public.profiles add constraint profiles_news_about_check
  check (news_about <@ array['tournaments', 'events', 'schedule', 'goalies']);
comment on column public.profiles.news_about is
  'What the player asked to hear about: tournaments, events, schedule, goalies (a practice that needs one).';

create or replace function public.set_my_news(p_topic text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_topic is null or p_topic not in ('tournaments', 'events', 'schedule', 'goalies') then
    raise exception 'Choose one of the kinds of news listed.';
  end if;
  update public.profiles set news_about = case when p_on then array_remove(news_about, p_topic) || p_topic
    else array_remove(news_about, p_topic) end
  where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Sign in first.'; end if;
end;
$$;

create table public.goalie_calls (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  sent_at timestamptz not null default now()
);
comment on table public.goalie_calls is 'Practices that asked for a goalie. Each asks once.';
alter table public.goalie_calls enable row level security;
revoke all on public.goalie_calls from public, anon, authenticated;
grant all on public.goalie_calls to service_role;

-- From noon the day before until three hours before it starts, a practice with fewer than two goalies asks once. It
-- goes only to players who turned it on, can book that practice, and don't have a place there.
create function public.queue_goalie_calls() returns integer
language plpgsql security definer set search_path = '' as $$
declare pr record; r record; n int := 0; url text; title_ text; says text;
  pacific timestamp := now() at time zone 'America/Los_Angeles';
begin
  if pacific::time not between time '09:00' and time '21:00' then return 0; end if;
  select st.site_url into url from public.settings st where st.id = 1;
  for pr in
    select p.id, p.title, p.eligibility, p.eligible_tiers, p.goalie_cap, public.spots_taken(p.id, 'goalie') as goalies,
      p.starts_at at time zone 'America/Los_Angeles' as day
    from public.practices p
    where not p.cancelled and p.kind <> 'event' and p.eligibility <> 'invite' and p.goalie_cap > 0
      and p.starts_at between now() + interval '3 hours' and now() + interval '2 days'
      and pacific >= (p.starts_at at time zone 'America/Los_Angeles')::date - 1 + time '12:00'
      and public.spots_taken(p.id, 'goalie') < least(2, p.goalie_cap)
      and not exists (select 1 from public.goalie_calls c where c.practice_id = p.id)
    order by p.starts_at
    for update of p skip locked
  loop
    insert into public.goalie_calls (practice_id) values (pr.id) on conflict do nothing;
    title_ := to_char(pr.day, 'FMDay') || ' needs a goalie';
    says := pr.title || ' at ' || to_char(pr.day, 'FMHH12:MI AM') || '. '
      || case when pr.goalies = 0 then 'Nobody''s in goal yet.' else 'There''s one so far.' end;
    for r in
      select f.id from public.profiles f left join lateral public.tier_of(f.id, now()) tier on true
      where f.closed_at is null and 'goalies' = any (f.news_about) and coalesce(tier.can_sign_up, true)
        and not (pr.eligibility = 'tiers' and (tier.id is null or tier.id <> all (pr.eligible_tiers)))
        and coalesce(public.cohort_limit(f.id, pr.id) <> 'only', true)
        and not exists (select 1 from public.signups s where s.practice_id = pr.id and s.user_id = f.id
          and s.status in ('pending', 'confirmed', 'waitlist'))
    loop
      if exists (select 1 from public.push_subscriptions where user_id = r.id) then
        perform public.queue_push(r.id, 'goalie_call', title_, says, '/#practice-' || pr.id);
      else
        perform public.queue_email(r.id, 'goalie_call', title_, says || chr(10) || chr(10) || 'Book it: ' || url
          || '/#practice-' || pr.id || chr(10) || chr(10)
          || 'You asked to hear when a practice needs a goalie. To stop, go '
          || 'to Club news on your Account page: ' || url || '/#account', pr.id);
      end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_goalie_calls() from public, anon, authenticated;
grant execute on function public.queue_goalie_calls() to service_role;
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('call-for-goalies', '*/15 * * * *', 'select public.queue_goalie_calls()');
  end if;
end $do$;

-- ---- Going easy tonight ----
create table public.going_easy (
  signup_id uuid primary key references public.signups (id) on delete cascade,
  how text not null check (how in ('no_shooting', 'no_contact', 'legs_only')),
  said_at timestamptz not null default now()
);
comment on table public.going_easy is
  'What a player is skipping at one practice. Only they and staff see it. Deleted the day after. No reason is kept.';
alter table public.going_easy enable row level security;
revoke all on public.going_easy from public, anon, authenticated;
grant all on public.going_easy to service_role;

create function public.set_going_easy(p_signup uuid, p_how text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_how is null then
    delete from public.going_easy e using public.signups s
      where e.signup_id = p_signup and s.id = e.signup_id and s.user_id = auth.uid();
    return;
  end if;
  if p_how not in ('no_shooting', 'no_contact', 'legs_only') then raise exception 'Choose one of the answers.'; end if;
  insert into public.going_easy (signup_id, how)
    select s.id, p_how from public.signups s join public.practices p on p.id = s.practice_id
    where s.id = p_signup and s.user_id = auth.uid() and s.status = 'confirmed' and not p.cancelled
      and p.kind <> 'event' and p.ends_at > now()
    on conflict (signup_id) do update set how = excluded.how, said_at = now();
  if not found then raise exception 'You need a spot at this practice first.'; end if;
end;
$$;
create function public.my_going_easy(p_practices uuid[]) returns table (practice_id uuid, how text)
language sql stable security definer set search_path = '' as $$
  select s.practice_id, e.how from public.going_easy e join public.signups s on s.id = e.signup_id
  where s.user_id = auth.uid() and s.status = 'confirmed' and s.practice_id = any (p_practices)
$$;
create function public.staff_going_easy(p_practice uuid) returns table (signup_id uuid, how text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query select e.signup_id, e.how from public.going_easy e join public.signups s on s.id = e.signup_id
    where s.practice_id = p_practice and s.status = 'confirmed';
end;
$$;

-- ---- Someone to walk in with ----
alter table public.first_practice_news add column wants_walk boolean not null default false,
  add column walker uuid references public.profiles (id) on delete set null;
create index first_practice_news_walker_idx on public.first_practice_news (walker);
comment on column public.first_practice_news.wants_walk is 'The newcomer asked for someone to walk in with.';
comment on column public.first_practice_news.walker is
  'The teammate who offered. They have a spot at the same practice.';

-- No name in the message: a phone alert can show on a locked screen. The practice's card has it.
create function public.tell_about_walker(p_signup uuid, p_found boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare who uuid; practice uuid; url text; title_ text; says text;
begin
  select s.user_id, s.practice_id into who, practice from public.signups s where s.id = p_signup;
  select st.site_url into url from public.settings st where st.id = 1;
  title_ := case when p_found then 'Someone will walk in with you' else 'Your walk-in teammate can''t make it' end;
  says := case when p_found then 'Meet them in the lobby 15 minutes before practice. Their name is on your practice.'
    else 'Everyone else who''s going can still offer. We''ll tell you when someone does.' end;
  if exists (select 1 from public.push_subscriptions where user_id = who) then
    perform public.queue_push(who, 'walk_in_with', title_, says, '/#practice-' || practice);
  else
    perform public.queue_email(who, 'walk_in_with', title_,
      says || chr(10) || chr(10) || url || '/#practice-' || practice, practice);
  end if;
end;
$$;
revoke all on function public.tell_about_walker(uuid, boolean) from public, anon, authenticated;
grant execute on function public.tell_about_walker(uuid, boolean) to service_role;

create function public.ask_to_walk_in(p_signup uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_on is null then raise exception 'Choose on or off.'; end if;
  if p_on then perform public.tell_first_practice(p_signup, true); end if;
  update public.first_practice_news n set wants_walk = p_on, walker = case when p_on then n.walker end
    from public.signups s where n.signup_id = p_signup and s.id = n.signup_id and s.user_id = auth.uid();
end;
$$;

create function public.offer_to_walk_in(p_signup uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); news public.first_practice_news;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  select * into news from public.first_practice_news where signup_id = p_signup for update;
  if not p_on then
    if news.walker = me then
      update public.first_practice_news set walker = null where signup_id = p_signup;
      perform public.tell_about_walker(p_signup, false);
    end if;
    return;
  end if;
  if not coalesce(news.wants_walk, false) or public.roster_access() = 'own' or not exists (
    select 1 from public.signups s join public.practices p on p.id = s.practice_id
    join public.signups mine on mine.practice_id = s.practice_id and mine.user_id = me and mine.status = 'confirmed'
    where s.id = p_signup and s.status = 'confirmed' and s.user_id <> me and not p.cancelled
      and p.starts_at > now()) then
    raise exception 'You can offer when you are both going, and they asked.';
  end if;
  if news.walker = me then return; end if;
  if news.walker is not null then
    raise exception 'Someone else is already walking in with them. Thank you anyway.';
  end if;
  update public.first_practice_news set walker = me where signup_id = p_signup;
  perform public.tell_about_walker(p_signup, true);
end;
$$;

-- A teammate who gives up their spot can't walk in with anyone, so the newcomer hears and others can offer.
create function public.walker_left() returns trigger
language plpgsql security definer set search_path = '' as $$
declare left_out uuid;
begin
  for left_out in
    update public.first_practice_news n set walker = null
      from public.signups s where s.id = n.signup_id and s.practice_id = old.practice_id and n.walker = old.user_id
      returning n.signup_id
  loop
    if exists (select 1 from public.signups s join public.practices p on p.id = s.practice_id
      where s.id = left_out and s.status = 'confirmed' and not p.cancelled and p.starts_at > now()) then
      perform public.tell_about_walker(left_out, false);
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.walker_left() from public, anon, authenticated;
create trigger walker_left after update of status on public.signups for each row
  when (old.status = 'confirmed' and new.status <> 'confirmed') execute function public.walker_left();

create or replace function public.first_practice_hellos(p_practices uuid[])
returns table (practice_id uuid, hello jsonb)
language sql stable security definer set search_path = '' as $$
  with mine as materialized (
    select s.id, s.practice_id from public.signups s join public.practices p on p.id = s.practice_id
    where s.user_id = auth.uid() and s.status = 'confirmed' and s.practice_id = any (p_practices)
      and not p.cancelled and p.kind <> 'event' and p.ends_at > now()
  ), newcomer as materialized (
    select exists (select 1 from mine) and public.new_to_practice(auth.uid()) as yes
  )
  select m.practice_id, jsonb_build_object('signup', m.id, 'told', n.signup_id is not null,
    'blessings', (select count(*) from public.first_practice_blessings w where w.signup_id = m.id),
    'wants_walk', coalesce(n.wants_walk, false),
    'walker', (select coalesce(nullif(btrim(f.first_name), ''), 'A teammate')
      || case when f.last_name <> '' then ' ' || left(f.last_name, 1) || '.' else '' end
      from public.profiles f where f.id = n.walker))
  from mine m left join public.first_practice_news n on n.signup_id = m.id where (select yes from newcomer)
  union all
  select m.practice_id, jsonb_build_object('newcomers', jsonb_agg(jsonb_build_object('signup', s.id,
    'name', coalesce(nullif(btrim(f.first_name), ''), 'Player'),
    'sent', exists (select 1 from public.first_practice_blessings w where w.signup_id = s.id
      and w.from_user = auth.uid()),
    'walk', case when not n.wants_walk then null when n.walker is null then 'open'
      when n.walker = auth.uid() then 'me' else 'taken' end)
    order by n.told_at, s.id))
  from mine m
  join public.signups s on s.practice_id = m.practice_id and s.status = 'confirmed' and s.user_id <> auth.uid()
  join public.first_practice_news n on n.signup_id = s.id
  join public.profiles f on f.id = s.user_id and f.closed_at is null
  where not (select yes from newcomer) and public.roster_access() <> 'own'
  group by m.practice_id
$$;

-- The card's hello also carries what the player said about going easy.
create or replace function public.practice_card_summaries(p_practices uuid[])
returns table (practice_id uuid, field_taken bigint, goalie_taken bigint, field_waitlist bigint, goalie_waitlist bigint,
  preview jsonb, my_waitlist_place bigint, lead_name text, deck_notes text, focus text, hello jsonb)
language sql stable set search_path = '' as $$
  with listed as materialized (
    select r.* from public.practice_roster r where r.practice_id=any(p_practices)
  ), ordered as (
    select r.practice_id,r.user_id,r.display_name,
      row_number() over (partition by r.practice_id order by r.role,r.created_at,r.user_id,r.display_name) as position
    from listed r where r.status <> 'waitlist'
  ), previews as (
    select o.practice_id, jsonb_agg(jsonb_build_object('user_id',o.user_id,'display_name',o.display_name)
      order by o.position) as people
    from ordered o where o.position <= 40 group by o.practice_id
  ), my_place as (
    select r.practice_id, r.place from listed r where r.status='waitlist' and r.user_id=auth.uid()
  )
  select c.practice_id,c.field_taken,c.goalie_taken,c.field_waitlist,c.goalie_waitlist,
    coalesce(p.people,'[]'::jsonb),w.place,d.lead_name,d.deck_notes,d.focus,
    case when e.how is null then n.hello else coalesce(n.hello,'{}'::jsonb) || jsonb_build_object('easy',e.how) end
  from public.practice_signup_counts c
  left join previews p on p.practice_id=c.practice_id
  left join my_place w on w.practice_id=c.practice_id
  left join public.practice_deck_info(p_practices) d on d.practice_id=c.practice_id
  left join public.first_practice_hellos(p_practices) n on n.practice_id=c.practice_id
  left join public.my_going_easy(p_practices) e on e.practice_id=c.practice_id
  where c.practice_id=any(p_practices)
  order by c.practice_id;
$$;

do $do$
declare f regprocedure;
begin
  foreach f in array array['public.set_going_easy(uuid, text)', 'public.my_going_easy(uuid[])',
    'public.staff_going_easy(uuid)', 'public.ask_to_walk_in(uuid, boolean)',
    'public.offer_to_walk_in(uuid, boolean)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $do$;

-- ---- Who's going out, before you book ----
-- Someone who could book the practice sees each place and how many are going, until it starts. The details and joining
-- stay with players who have a spot, and names follow the club's setting for names on rosters.
create or replace function public.after_practice_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); access text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('after_practice', 'Plans for after practice');
  access := public.roster_access();
  return coalesce((
    select jsonb_object_agg(x.practice_id, x.plans) from (
      select a.practice_id, jsonb_agg(jsonb_build_object(
        'id', a.id, 'place', a.place, 'details', case when sees.all then a.details else '' end,
        'mine', a.posted_by = me, 'can_edit', public.is_staff() or (sees.all and a.posted_by = me),
        'can_join', sees.all,
        'in', exists (select 1 from public.after_practice_people w where w.plan_id = a.id and w.user_id = me),
        'count', (select count(*) from public.after_practice_people w where w.plan_id = a.id),
        -- The club's setting for names on rosters decides here too.
        'names', case when access in ('staff', 'all') or (access = 'going' and sees.all) then (
          select coalesce(jsonb_agg(btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1)
            || '.' else '' end) order by w.joined_at, w.user_id), '[]'::jsonb)
          from public.after_practice_people w join public.profiles p on p.id = w.user_id
          where w.plan_id = a.id) end) order by a.posted_at, a.id) as plans
      from public.after_practice a join public.practices pr on pr.id = a.practice_id
      cross join lateral (select public.sees_after_practice(a.practice_id, me) as all) sees
      where sees.all or (not pr.cancelled and pr.kind <> 'event' and pr.starts_at > now()
        and pr.eligibility = 'everyone' and not public.is_suspended(me))
      group by a.practice_id) x), '{}'::jsonb);
end;
$$;

do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  ending text := $x$  return gone;$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.going_easy e
    using public.signups s, public.practices p
    where s.id = e.signup_id and p.id = s.practice_id
      and (s.status <> 'confirmed' or p.cancelled or p.ends_at < now() - interval '12 hours');
  get diagnostics n = row_count; gone := gone || jsonb_build_object('going_easy', n);
$x$ || ending);
end $do$;
