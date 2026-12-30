-- After practice: coaches and players with a spot can each suggest a place, and tap "I'm in" on the one they want.
-- Only they see it. Off until an admin turns it on in Setup, Features.

create table public.after_practice (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices(id) on delete cascade,
  place text not null check (length(btrim(place)) between 1 and 80),
  details text not null default '' check (length(details) <= 200),
  posted_by uuid not null references public.profiles(id) on delete cascade,
  posted_at timestamptz not null default clock_timestamp(),
  unique (id, practice_id),
  unique (practice_id, posted_by)
);
create unique index after_practice_place on public.after_practice (practice_id, lower(place));
create index after_practice_posted_by on public.after_practice (posted_by);
-- Nobody can be in two places, so there is one row for each person at a practice.
create table public.after_practice_people (
  practice_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (practice_id, user_id),
  foreign key (plan_id, practice_id) references public.after_practice(id, practice_id) on delete cascade
);
create index after_practice_people_plan on public.after_practice_people (plan_id, practice_id);
create index after_practice_people_user on public.after_practice_people (user_id);
alter table public.after_practice enable row level security;
alter table public.after_practice_people enable row level security;
revoke all on public.after_practice, public.after_practice_people from public, anon, authenticated;
grant all on public.after_practice, public.after_practice_people to service_role;
comment on table public.after_practice is 'Where people are going after a practice. Only functions use it.';
comment on table public.after_practice_people is 'Who tapped "I''m in" for after a practice. Only functions use it.';

-- Added to whatever the function holds now, so switches added by other migrations stay.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure); ending text := $x$}'::jsonb$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "after_practice": false' || ending);
end;
$do$;

-- Someone with a spot at the practice, or a coach. Up to 4 hours after it ends, and never for a canceled one.
create function public.sees_after_practice(p_practice uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.practices pr
    where pr.id = p_practice and not pr.cancelled and pr.kind <> 'event' and pr.ends_at > now() - interval '4 hours'
      and (public.is_staff() or (not public.is_suspended(p_user) and exists (
        select 1 from public.signups s
        where s.practice_id = pr.id and s.user_id = p_user and s.status = 'confirmed' and not s.no_show))))
$$;

-- Each practice's places, in the order they were suggested.
create function public.after_practice_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); access text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('after_practice', 'Plans for after practice');
  access := public.roster_access();
  return coalesce((
    select jsonb_object_agg(x.practice_id, x.plans) from (
      select a.practice_id, jsonb_agg(jsonb_build_object(
        'id', a.id, 'place', a.place, 'details', a.details, 'mine', a.posted_by = me,
        'can_edit', public.is_staff() or a.posted_by = me,
        'in', exists (select 1 from public.after_practice_people w where w.plan_id = a.id and w.user_id = me),
        'count', (select count(*) from public.after_practice_people w where w.plan_id = a.id),
        -- The club's setting for names on rosters decides here too.
        'names', case when access in ('staff', 'all', 'going') then (
          select coalesce(jsonb_agg(btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1)
            || '.' else '' end) order by w.joined_at, w.user_id), '[]'::jsonb)
          from public.after_practice_people w join public.profiles p on p.id = w.user_id
          where w.plan_id = a.id) end) order by a.posted_at, a.id) as plans
      from public.after_practice a where public.sees_after_practice(a.practice_id, me)
      group by a.practice_id) x), '{}'::jsonb);
end;
$$;

-- Suggests a place, or with p_plan changes one. Whoever suggests a place is in, and no longer in anywhere else.
create function public.save_after_practice(p_practice uuid, p_plan uuid, p_place text, p_details text default '')
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); place_ text := btrim(coalesce(p_place, '')); details_ text; plan uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('after_practice', 'Plans for after practice');
  if not public.sees_after_practice(p_practice, me) then
    raise exception 'Only coaches and players with a spot can suggest a place.';
  end if;
  details_ := btrim(coalesce(p_details, ''));
  if place_ = '' then raise exception 'Say where to go.'; end if;
  if length(place_) > 80 then raise exception 'Keep the place to 80 characters.'; end if;
  if length(details_) > 200 then raise exception 'Keep the details to 200 characters.'; end if;
  -- One at a time for each practice, so the checks below hold.
  perform pg_advisory_xact_lock(hashtextextended('after_practice:' || p_practice, 0));
  if exists (select 1 from public.after_practice a where a.practice_id = p_practice
             and lower(a.place) = lower(place_) and a.id is distinct from p_plan) then
    raise exception 'That place is already on the list. Tap I''m in on it.';
  end if;
  if p_plan is not null then
    update public.after_practice a set place = place_, details = details_
      where a.id = p_plan and a.practice_id = p_practice and (public.is_staff() or a.posted_by = me);
    if not found then raise exception 'That place is gone, or someone else suggested it. Reload the page.'; end if;
    return;
  end if;
  if exists (select 1 from public.after_practice a where a.practice_id = p_practice and a.posted_by = me) then
    raise exception 'You already suggested a place. Change that one instead.';
  end if;
  if (select count(*) from public.after_practice a where a.practice_id = p_practice) >= 6 then
    raise exception 'There are already 6 places. Pick one of those.';
  end if;
  insert into public.after_practice (practice_id, place, details, posted_by)
    values (p_practice, place_, details_, me) returning id into plan;
  insert into public.after_practice_people (practice_id, user_id, plan_id) values (p_practice, me, plan)
    on conflict (practice_id, user_id) do update set plan_id = excluded.plan_id, joined_at = clock_timestamp();
end;
$$;

create function public.remove_after_practice(p_plan uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.after_practice a where a.id = p_plan and (public.is_staff() or a.posted_by = auth.uid());
  if not found and exists (select 1 from public.after_practice a where a.id = p_plan) then
    raise exception 'Only a coach or whoever suggested it can remove this.';
  end if;
end;
$$;

-- "I'm in" on one place takes the person off any other.
create function public.join_after_practice(p_plan uuid, p_in boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); practice uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not coalesce(p_in, false) then
    delete from public.after_practice_people w where w.plan_id = p_plan and w.user_id = me;
    return;
  end if;
  perform public.require_feature('after_practice', 'Plans for after practice');
  select a.practice_id into practice from public.after_practice a where a.id = p_plan for key share;
  if not found or not public.sees_after_practice(practice, me) then
    raise exception 'That place is gone. Reload the page.';
  end if;
  insert into public.after_practice_people (practice_id, user_id, plan_id) values (practice, me, p_plan)
    on conflict (practice_id, user_id) do update set plan_id = excluded.plan_id, joined_at = clock_timestamp()
    where public.after_practice_people.plan_id <> excluded.plan_id;
end;
$$;

revoke all on function public.sees_after_practice(uuid, uuid) from public, anon, authenticated;
revoke all on function public.after_practice_feed(), public.save_after_practice(uuid, uuid, text, text),
  public.remove_after_practice(uuid), public.join_after_practice(uuid, boolean) from public, anon;
grant execute on function public.after_practice_feed(), public.save_after_practice(uuid, uuid, text, text),
  public.remove_after_practice(uuid), public.join_after_practice(uuid, boolean) to authenticated;
grant execute on function public.sees_after_practice(uuid, uuid), public.after_practice_feed(),
  public.save_after_practice(uuid, uuid, text, text), public.remove_after_practice(uuid),
  public.join_after_practice(uuid, boolean) to service_role;

-- Giving up the spot, or being marked a no-show, takes someone off the list, and their place if nobody else is in.
create function public.leave_after_practice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.after_practice_people where practice_id = new.practice_id and user_id = new.user_id;
  delete from public.after_practice a where a.practice_id = new.practice_id and a.posted_by = new.user_id
    and not exists (select 1 from public.after_practice_people w where w.plan_id = a.id);
  return new;
end;
$$;
create trigger leave_after_practice after update of status, no_show on public.signups
  for each row when (new.status = 'cancelled' or new.no_show) execute function public.leave_after_practice();

create function public.forget_closed_after_practice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.after_practice where posted_by = new.id;
  delete from public.after_practice_people where user_id = new.id;
  return new;
end;
$$;
create trigger forget_closed_after_practice after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_after_practice();
revoke all on function public.leave_after_practice(), public.forget_closed_after_practice()
  from public, anon, authenticated;

-- The nightly cleanup deletes them a week after the practice, and "Download my data" includes them until then.
do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  ending text := $x$  return gone;$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.after_practice a using public.practices pr
    where pr.id = a.practice_id and pr.ends_at < now() - interval '7 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('after_practice', n);
$x$ || ending);
  source := pg_get_functiondef('public.my_club_records()'::regprocedure);
  ending := $x$order by x.title, x.at), '[]'::jsonb) from ($x$;
  if strpos(source, ending) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, ending, ending || $x$
    select 'After practice' as title, pr.starts_at as at, jsonb_build_object('record', 'After practice',
      'practice', pr.title, 'starts_at', pr.starts_at, 'place', a.place, 'posted', a.posted_by = auth.uid(),
      'details', case when a.posted_by = auth.uid() then a.details end, 'in', exists (
        select 1 from public.after_practice_people w where w.plan_id = a.id and w.user_id = auth.uid())) as record
    from public.after_practice a join public.practices pr on pr.id = a.practice_id
    where a.posted_by = auth.uid() or exists (select 1 from public.after_practice_people w
      where w.plan_id = a.id and w.user_id = auth.uid())
    union all$x$);
end;
$do$;
