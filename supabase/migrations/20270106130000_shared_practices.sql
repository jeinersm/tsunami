-- The number of practices two teammates have been to together, at the 10th, the 25th and every 50th. Off until each of
-- them turns it on, and only those two see it. The column has no grants, so nobody can look up who turned it on.
alter table public.profiles add column shared_practices_on boolean not null default false;
comment on column public.profiles.shared_practices_on is
  'The player has asked to see milestones shared with a teammate, and to be named to that teammate.';

create function public.shared_practices_for(p_user uuid, p_now timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  with players as materialized (
    select p.id from public.profiles p
    where p.shared_practices_on and not p.season_notes_off and p.closed_at is null and not public.is_suspended(p.id)
  ), went as (
    -- One row per player and practice. A TeamUp booking for a practice in the app has the same key as a booking there.
    select s.user_id, s.practice_id::text as practice, pr.starts_at
    from players
    join public.signups s on s.user_id = players.id
    join public.practices pr on pr.id = s.practice_id
    where s.status = 'confirmed' and not s.no_show and not pr.cancelled and pr.kind <> 'event' and pr.ends_at <= p_now
    union
    select c.linked_user, coalesce(a.practice_id::text, concat_ws(' ', extract(epoch from a.starts_at), a.venue)),
      a.starts_at
    from players
    join teamup.customers c on c.linked_user = players.id
    join teamup.attendances a on a.email = c.email
    where teamup.session_status(a.status, a.starts_at) = 'came' and a.starts_at <= p_now
      -- A booking carried over into the app counts there, where a coach may have marked it a no-show.
      and not exists (select 1 from public.signups carried where carried.user_id = c.linked_user
        and carried.practice_id = a.practice_id and carried.from_teamup)
  ), shared as (
    select theirs.user_id, count(distinct theirs.practice)::int as practices, max(theirs.starts_at) as last_at
    from went mine
    join went theirs on theirs.practice = mine.practice and theirs.user_id <> mine.user_id
    where mine.user_id = p_user
    group by theirs.user_id
  )
  select jsonb_build_object('name', trim(coalesce(pf.first_name, '')
      || coalesce(' ' || left(nullif(trim(pf.last_name), ''), 1) || '.', '')),
    'practices', shared.practices)
  from shared join public.profiles pf on pf.id = shared.user_id
  where (shared.practices in (10, 25) or shared.practices % 50 = 0) and shared.last_at > p_now - interval '7 days'
  order by shared.practices desc, shared.last_at desc, shared.user_id
  limit 1;
$$;
revoke all on function public.shared_practices_for(uuid, timestamptz) from public, anon, authenticated;

create function public.set_my_shared_practices(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update public.profiles set shared_practices_on = p_on
    where id = auth.uid() and closed_at is null and (not p_on or not season_notes_off);
  if not found then raise exception 'Turn on milestones first.'; end if;
end;
$$;
revoke all on function public.set_my_shared_practices(boolean) from public, anon;
grant execute on function public.set_my_shared_practices(boolean) to authenticated, service_role;

create or replace function public.my_season() returns jsonb
language plpgsql stable security definer set search_path = 'public' as $$
declare season jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  season := public.season_for(auth.uid(), now());
  if (season ->> 'on')::boolean then
    season := season || jsonb_build_object('shared', public.shared_practices_for(auth.uid(), now()),
      'shared_on', (select p.shared_practices_on from public.profiles p where p.id = auth.uid()));
  end if;
  if not public.is_staff() and ((select roster_names from public.settings) = 'numbers'
    or public.is_suspended(auth.uid())) then
    return season #- '{recap,match}' #- '{shared}';
  end if;
  return season;
end;
$$;

-- close_account() changes in place, and the migration stops if the text it replaces isn't there once.
do $$
declare source text := pg_get_functiondef('public.close_account(uuid)'::regprocedure);
  original text := 'season_match_on = false,';
begin
  if length(source) - length(replace(source, original, '')) <> length(original) then
    raise exception 'Expected this once in close_account: %', original;
  end if;
  execute replace(source, original, original || ' shared_practices_on = false,');
end;
$$;
