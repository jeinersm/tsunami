-- Teammates send a newcomer their blessing, which is what a group of narwhals is called. Someone coming to their first
-- practice can let the others with a spot know, and each of them can send theirs once. The newcomer sees how many did
-- and never who. Nobody is told unless the newcomer says so, and only people who can see names on that roster see it.
-- Both tables are cleared a week after the practice. Also: everyone going, for the avatars in the pool on a practice
-- card, and birthday hats that teammates can see.
create table public.first_practice_news (
  signup_id uuid primary key references public.signups (id) on delete cascade,
  told_at timestamptz not null default now()
);
comment on table public.first_practice_news is
  'Newcomers who asked for the others going to know that a practice is their first. Kept until a week after it.';
create table public.first_practice_blessings (
  signup_id uuid not null references public.first_practice_news (signup_id) on delete cascade,
  from_user uuid not null references public.profiles (id) on delete cascade,
  blessed_at timestamptz not null default now(),
  primary key (signup_id, from_user)
);
create index first_practice_blessings_from_user_idx on public.first_practice_blessings (from_user);
comment on table public.first_practice_blessings is
  'Who sent a newcomer their blessing. The newcomer is told the number and never who. Kept for a week after it.';
alter table public.first_practice_news enable row level security;
alter table public.first_practice_blessings enable row level security;
revoke all on public.first_practice_news, public.first_practice_blessings from public, anon, authenticated;

-- What the person signed in sees about first practices on each card where they have a spot: a newcomer, whether the
-- others know and how many sent their blessing; everyone else, the newcomers who told them.
create function public.first_practice_hellos(p_practices uuid[]) returns table (practice_id uuid, hello jsonb)
language sql stable security definer set search_path = '' as $$
  with mine as materialized (
    select s.id, s.practice_id from public.signups s join public.practices p on p.id = s.practice_id
    where s.user_id = auth.uid() and s.status = 'confirmed' and s.practice_id = any (p_practices)
      and not p.cancelled and p.kind <> 'event' and p.ends_at > now()
  ), newcomer as materialized (
    select exists (select 1 from mine) and public.new_to_practice(auth.uid()) as yes
  )
  select m.practice_id, jsonb_build_object('signup', m.id,
    'told', exists (select 1 from public.first_practice_news n where n.signup_id = m.id),
    'blessings', (select count(*) from public.first_practice_blessings w where w.signup_id = m.id))
  from mine m where (select yes from newcomer)
  union all
  select m.practice_id, jsonb_build_object('newcomers', jsonb_agg(jsonb_build_object('signup', s.id,
    'name', coalesce(nullif(btrim(f.first_name), ''), 'Player'),
    'sent', exists (select 1 from public.first_practice_blessings w where w.signup_id = s.id
      and w.from_user = auth.uid()))
    order by n.told_at, s.id))
  from mine m
  join public.signups s on s.practice_id = m.practice_id and s.status = 'confirmed' and s.user_id <> auth.uid()
  join public.first_practice_news n on n.signup_id = s.id
  join public.profiles f on f.id = s.user_id and f.closed_at is null
  where not (select yes from newcomer) and public.roster_access() <> 'own'
  group by m.practice_id
$$;
revoke all on function public.first_practice_hellos(uuid[]) from public, anon;
grant execute on function public.first_practice_hellos(uuid[]) to authenticated, service_role;

create function public.tell_first_practice(p_signup uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  if not p_on then
    delete from public.first_practice_news n using public.signups s
      where n.signup_id = p_signup and s.id = n.signup_id and s.user_id = auth.uid();
    return;
  end if;
  insert into public.first_practice_news (signup_id)
    select s.id from public.signups s join public.practices p on p.id = s.practice_id
    where s.id = p_signup and s.user_id = auth.uid() and s.status = 'confirmed' and not p.cancelled
      and p.kind <> 'event' and p.ends_at > now() and public.new_to_practice(auth.uid())
      and not public.is_suspended(auth.uid())
    on conflict (signup_id) do update set told_at = public.first_practice_news.told_at;
  if not found then raise exception 'This is only for your first practice, once you have a spot.'; end if;
end;
$$;
revoke all on function public.tell_first_practice(uuid, boolean) from public, anon;
grant execute on function public.tell_first_practice(uuid, boolean) to authenticated, service_role;

create function public.bless_newcomer(p_signup uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  insert into public.first_practice_blessings (signup_id, from_user)
    select n.signup_id, auth.uid()
    from public.first_practice_news n
    join public.signups s on s.id = n.signup_id and s.status = 'confirmed' and s.user_id <> auth.uid()
    join public.practices p on p.id = s.practice_id and not p.cancelled and p.ends_at > now()
    where n.signup_id = p_signup and public.roster_access() <> 'own'
      and exists (select 1 from public.signups me where me.practice_id = s.practice_id
        and me.user_id = auth.uid() and me.status = 'confirmed')
    on conflict (signup_id, from_user) do update set blessed_at = public.first_practice_blessings.blessed_at;
  if not found then raise exception 'You can send your blessing when you are both going.'; end if;
end;
$$;
revoke all on function public.bless_newcomer(uuid) from public, anon;
grant execute on function public.bless_newcomer(uuid) to authenticated, service_role;

-- The card names everyone in the pool, so their avatars can float in it, and carries the hellos above. The names follow
-- the roster's own rules.
drop function public.practice_card_summaries(uuid[]);
create function public.practice_card_summaries(p_practices uuid[])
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
    coalesce(p.people,'[]'::jsonb),w.place,d.lead_name,d.deck_notes,d.focus,n.hello
  from public.practice_signup_counts c
  left join previews p on p.practice_id=c.practice_id
  left join my_place w on w.practice_id=c.practice_id
  left join public.practice_deck_info(p_practices) d on d.practice_id=c.practice_id
  left join public.first_practice_hellos(p_practices) n on n.practice_id=c.practice_id
  where c.practice_id=any(p_practices)
  order by c.practice_id;
$$;
revoke all on function public.practice_card_summaries(uuid[]) from public, anon;
grant execute on function public.practice_card_summaries(uuid[]) to authenticated, service_role;

do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  ending text := $x$  return gone;$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.first_practice_news n
    using public.signups s, public.practices p
    where s.id = n.signup_id and p.id = s.practice_id and p.ends_at < now() - interval '7 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('first_practice_news', n);
$x$ || ending);
end $do$;

-- In a player's birthday week, the people who can see their name see a party hat on their avatar (James, Dec 31 2026).
-- It gives no date and no age, and a player can turn it off. The column has no grants, so only player_pictures says.
alter table public.profiles add column birthday_hat_off boolean not null default false;
comment on column public.profiles.birthday_hat_off is
  'The player doesn''t want a party hat on their avatar in their birthday week.';

-- The birthday and the six days before it, as in daysToMyBirthday (site/app-state.js). A February 29 birthday is
-- February 28 in other years.
create function public.in_birthday_week(p_born date, p_today date) returns boolean
language sql immutable set search_path = '' as $$
  select exists (select 1 from generate_series(0, 6) d(n), lateral (select p_today + d.n as day) x
    where to_char(x.day, 'MMDD') = to_char(p_born, 'MMDD')
      or (to_char(p_born, 'MMDD') = '0229' and to_char(x.day, 'MMDD') = '0228' and to_char(x.day + 1, 'MMDD') = '0301'))
$$;
revoke all on function public.in_birthday_week(date, date) from public, anon, authenticated;

drop function public.player_pictures(uuid[]);
create function public.player_pictures(p_users uuid[])
returns table (user_id uuid, avatar text, thumb text, photo_at timestamptz, birthday_hat boolean, hat_off boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := auth.uid(); access text; board boolean;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if cardinality(p_users) > 500 then raise exception 'Ask for up to 500 people at a time.'; end if;
  access := public.roster_access();
  board := public.can_see_board();
  return query
    select x.id, x.avatar, case when x.named or b.show_photo then translate(encode(f.thumb, 'base64'), E'\n', '') end,
      case when x.named or b.show_photo then f.photo_at end, x.hat, case when x.id = me then x.birthday_hat_off end
    from (select p.id, p.avatar, p.birthday_hat_off,
        not p.birthday_hat_off and p.birthday is not null
          and public.in_birthday_week(p.birthday, public.pacific_today()) as hat,
        (p.id = me or access = 'staff'
        or p.id in (select r.user_id from public.practice_roster r where r.user_id = any(p_users))
        or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
          where tp.user_id = p.id and tp.status = 'spot' and t.ends_on >= public.pacific_today()
            and (access = 'all' or (access = 'going' and exists (select 1 from public.tournament_players mine
              where mine.tournament_id = t.id and mine.user_id = me and mine.status = 'spot'))))) as named
      from public.profiles p where p.id = any(p_users) and p.closed_at is null) x
    left join public.board_members b on b.user_id = x.id and board
    left join public.profile_photos f on f.user_id = x.id
    where x.id = me or (x.named and (x.avatar is not null or f.thumb is not null or x.hat))
      or (b.user_id is not null and (x.avatar is not null or (b.show_photo and f.thumb is not null) or x.hat));
end;
$$;
revoke all on function public.player_pictures(uuid[]) from public, anon;
grant execute on function public.player_pictures(uuid[]) to authenticated, service_role;

create function public.set_my_birthday_hat(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update public.profiles set birthday_hat_off = not p_on where id = auth.uid() and closed_at is null;
end;
$$;
revoke all on function public.set_my_birthday_hat(boolean) from public, anon;
grant execute on function public.set_my_birthday_hat(boolean) to authenticated, service_role;

-- Closing an account puts the choice back, with the reminder and news settings.
create or replace function public.clear_closed_reminder() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.practice_reminder_hours := null;
  new.news_about := '{}';
  new.birthday_hat_off := false;
  return new;
end;
$$;
