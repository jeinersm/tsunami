-- The hundredth practice: the club hands the player a cap at the pool. The player is asked first, in private, whether
-- they want it in front of everyone, quietly, or not at all. Off until an admin turns it on in Setup, Features.

create table public.hundredth_caps (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  fuss text check (fuss in ('fuss', 'quiet', 'none')),
  answered_at timestamptz,
  given_at timestamptz,
  given_by uuid references public.profiles(id) on delete set null,
  check (fuss is not null or given_at is not null)
);
create index hundredth_caps_given_by on public.hundredth_caps (given_by);
alter table public.hundredth_caps enable row level security;
revoke all on public.hundredth_caps from public, anon, authenticated;
grant all on public.hundredth_caps to service_role;
comment on table public.hundredth_caps is
  'How a player wants to get their cap for 100 practices, and whether they have it. Only functions use it.';

-- Added to whatever the function holds now, so switches added by other migrations stay.
do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure); ending text := $x$}'::jsonb$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "hundredth_cap": false' || ending);
end;
$do$;

-- Everyone who has been to at least p_least practices, counted as my_season does: ended, not a no-show, not an event,
-- TeamUp history included. With p_user, only that person.
create function public.practice_totals(p_least integer, p_user uuid default null)
returns table (user_id uuid, practices integer, hundredth_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with went as (
    select s.user_id, pr.starts_at
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where (p_user is null or s.user_id = p_user) and s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= now()
    union all
    select x.linked_user, a.starts_at
    from (select distinct c.linked_user, c.email from teamup.customers c
          where c.linked_user is not null and (p_user is null or c.linked_user = p_user)) x
    join teamup.attendances a on a.email = x.email
    where a.starts_at <= now() and teamup.session_status(a.status, a.starts_at) = 'came'
      and not exists (select 1 from public.signups s
                      where s.user_id = x.linked_user and s.practice_id = a.practice_id and s.from_teamup)
  ), numbered as (
    select w.user_id, w.starts_at, row_number() over (partition by w.user_id order by w.starts_at) as n from went w
  )
  select n.user_id, count(*)::int, max(n.starts_at) filter (where n.n = 100)
  from numbered n group by n.user_id having count(*) >= p_least
$$;

-- From the 90th practice until 60 days after the 100th. Someone who passed 100 long ago isn't asked.
create function public.my_hundredth_cap() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); t record; mine public.hundredth_caps; quiet boolean;
begin
  perform public.require_feature('hundredth_cap', 'Hundredth practice caps');
  select p.season_notes_off into quiet from public.profiles p where p.id = me and p.closed_at is null;
  if not found then raise exception 'Sign in first.'; end if;
  select * into t from public.practice_totals(90, me);
  if not found or t.hundredth_at <= now() - interval '60 days' then return jsonb_build_object('open', false); end if;
  select * into mine from public.hundredth_caps c where c.user_id = me;
  return jsonb_build_object('open', mine.given_at is null, 'practices', t.practices, 'answer', mine.fuss,
    'ask', mine.given_at is null and mine.fuss is null and not quiet);
end;
$$;

create function public.set_my_hundredth_cap(p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if p_answer is null or p_answer not in ('fuss', 'quiet', 'none') then
    raise exception 'Choose one of the answers.';
  end if;
  if not (public.my_hundredth_cap() ->> 'open')::boolean then
    raise exception 'There is no cap to choose about right now. Reload the page.';
  end if;
  insert into public.hundredth_caps (user_id, fuss, answered_at) values (me, p_answer, now())
    on conflict (user_id) do update set fuss = excluded.fuss, answered_at = excluded.answered_at;
end;
$$;

-- For coaches: who is close to 100 or just got there. With a practice, only who should get the cap there: the players
-- signed up for it whose 100th it is, or who reached 100 and are still waiting. Someone who said no cap is left out,
-- and so is anyone who has turned milestones off, even if they answered earlier.
create function public.staff_hundredth_caps(p_practice uuid default null)
returns table (user_id uuid, name text, practices integer, answer text, next_at timestamptz, next_title text,
  given_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('hundredth_cap', 'Hundredth practice caps');
  return query
  with near as (
    select t.user_id as person, t.practices as been, c.fuss, c.given_at as got
    from public.practice_totals(90) t
    join public.profiles p on p.id = t.user_id and p.closed_at is null
    left join public.hundredth_caps c on c.user_id = t.user_id
    where (t.hundredth_at is null or t.hundredth_at > now() - interval '60 days')
      and coalesce(c.fuss, '') <> 'none' and not p.season_notes_off
  ), booked as (
    select n.person, pr.id as practice, pr.starts_at, pr.title,
      row_number() over (partition by n.person order by pr.starts_at, pr.id) as place
    from near n join public.signups s on s.user_id = n.person and s.status = 'confirmed' and not s.no_show
    join public.practices pr on pr.id = s.practice_id and not pr.cancelled and pr.kind <> 'event' and pr.ends_at > now()
  )
  -- The practice that is their 100th, or for someone already there, the next one.
  select n.person, public.person_name(n.person), n.been, n.fuss, b.starts_at, b.title, n.got
  from near n left join booked b on b.person = n.person and b.place = greatest(100 - n.been, 1)
  where p_practice is null or (n.got is null and exists (
    select 1 from booked x where x.person = n.person and x.practice = p_practice and x.place >= 100 - n.been))
  order by n.got is not null, n.been desc, 2;
end;
$$;

create function public.staff_give_hundredth_cap(p_user uuid, p_given boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t record; milestones_off boolean;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('hundredth_cap', 'Hundredth practice caps');
  if not coalesce(p_given, false) then
    delete from public.hundredth_caps where user_id = p_user and fuss is null;
    update public.hundredth_caps set given_at = null, given_by = null where user_id = p_user;
    return;
  end if;
  select p.season_notes_off into milestones_off
    from public.profiles p where p.id = p_user and p.closed_at is null for update;
  if not found then raise exception 'That account is closed.'; end if;
  if milestones_off then raise exception 'They turned milestones off.'; end if;
  -- 99 counts: the cap is handed over at the 100th practice, before it ends.
  select * into t from public.practice_totals(99, p_user);
  if not found then raise exception 'They haven''t reached 100 practices yet.'; end if;
  if exists (select 1 from public.hundredth_caps c where c.user_id = p_user and c.fuss = 'none') then
    raise exception 'They asked not to get a cap.';
  end if;
  insert into public.hundredth_caps (user_id, given_at, given_by) values (p_user, now(), auth.uid())
    on conflict (user_id) do update set given_at = excluded.given_at, given_by = excluded.given_by
    where public.hundredth_caps.given_at is null;
end;
$$;

revoke all on function public.practice_totals(integer, uuid) from public, anon, authenticated;
revoke all on function public.my_hundredth_cap(), public.set_my_hundredth_cap(text),
  public.staff_hundredth_caps(uuid), public.staff_give_hundredth_cap(uuid, boolean) from public, anon;
grant execute on function public.my_hundredth_cap(), public.set_my_hundredth_cap(text),
  public.staff_hundredth_caps(uuid), public.staff_give_hundredth_cap(uuid, boolean) to authenticated;
grant execute on function public.practice_totals(integer, uuid), public.my_hundredth_cap(),
  public.set_my_hundredth_cap(text), public.staff_hundredth_caps(uuid),
  public.staff_give_hundredth_cap(uuid, boolean) to service_role;

-- "Download my data" includes the answer.
do $do$
declare source text := pg_get_functiondef('public.my_club_records()'::regprocedure);
  start text := $x$order by x.title, x.at), '[]'::jsonb) from ($x$;
begin
  if strpos(source, start) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, start, start || $x$
    select 'Hundredth practice cap' as title, coalesce(h.answered_at, h.given_at) as at, jsonb_build_object(
      'record', 'Hundredth practice cap', 'answer', h.fuss, 'given_at', h.given_at) as record
    from public.hundredth_caps h where h.user_id = auth.uid()
    union all$x$);
end;
$do$;

create function public.forget_closed_hundredth_cap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.hundredth_caps where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_hundredth_cap() from public, anon, authenticated;
create trigger forget_closed_hundredth_cap after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_hundredth_cap();
