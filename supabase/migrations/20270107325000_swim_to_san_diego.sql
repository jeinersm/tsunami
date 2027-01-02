-- The swim to San Diego Pride (#san-diego). Everyone's yards move the narwhal down the coast, from January 1 until the
-- parade weekend in July. Yards from practice come from who came, so nobody writes anything down. Swims that people do
-- on their own are sent from "On your own" in Swim sets & drills. Only totals are shown, never who swam what.

create table public.own_swims (
  user_id uuid not null references public.profiles(id) on delete cascade,
  swum_on date not null,
  kind text not null check (length(kind) between 1 and 40),
  yards integer not null check (yards between 1 and 6000),
  created_at timestamptz not null default now(),
  primary key (user_id, swum_on, kind)
);
comment on table public.own_swims is
  'Swims a player did without the team, for the swim to San Diego. The same swim counts once a day. '
  'Written by add_own_swims, and read only as totals (san_diego_swim) and in the player''s own download.';
alter table public.own_swims enable row level security;
revoke all on table public.own_swims from public, anon, authenticated;
grant all on table public.own_swims to service_role;

-- How far the team has come. A practice counts as 700 yards a person: an estimate of the warm-up, the swim set and the
-- swimming in a scrimmage.
create function public.san_diego_swim() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); each constant integer := 700;
  starts constant timestamptz := timestamp '2027-01-01' at time zone 'America/Los_Angeles';
  ends constant timestamptz := timestamp '2027-07-19' at time zone 'America/Los_Angeles';
  came bigint; mine bigint; week bigint; own bigint; own_mine bigint; own_week bigint;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select coalesce(sum(s.came), 0), count(*) filter (where 'u:' || me = any (s.people)),
      coalesce(sum(s.came) filter (where s.starts_at > now() - interval '7 days'), 0)
    into came, mine, week
    from public.attendance_sessions(starts) s
    where s.starts_at >= starts and s.starts_at < ends and s.kind is distinct from 'event';
  select coalesce(sum(o.yards), 0), coalesce(sum(o.yards) filter (where o.user_id = me), 0),
      coalesce(sum(o.yards) filter (where o.swum_on > (now() at time zone 'America/Los_Angeles')::date - 7), 0)
    into own, own_mine, own_week
    from public.own_swims o;
  return jsonb_build_object('yards', came * each + own, 'week', week * each + own_week,
    'mine', mine * each + own_mine, 'practice', came * each, 'own', own, 'each', each);
end;
$$;

-- Swims from this person's own device, from the last 30 days. Sending one again changes nothing, so the page can send
-- all of them each time, and a swim written down with no signal counts later. Returns how far the team has come.
create function public.add_own_swims(p_swims jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if jsonb_typeof(p_swims) is distinct from 'array' or jsonb_array_length(p_swims) > 100 then
    raise exception 'Send up to 100 swims.';
  end if;
  if public.been_to_practice(me) then
    insert into public.own_swims (user_id, swum_on, kind, yards)
      select distinct on (x.swum_on, x.kind) me, x.swum_on, x.kind, x.yards
      from jsonb_to_recordset(p_swims) as x(swum_on date, kind text, yards integer)
      where x.swum_on between greatest(today - 30, date '2027-01-01') and least(today, date '2027-07-18')
        and length(x.kind) between 1 and 40 and x.yards between 1 and 6000
      order by x.swum_on, x.kind, x.yards
      on conflict do nothing;
    -- Nobody swims more than three of these in a day.
    delete from public.own_swims o where o.user_id = me and (o.swum_on, o.kind) in (
      select r.swum_on, r.kind from (select s.swum_on, s.kind, row_number() over (partition by s.swum_on
        order by s.created_at, s.kind) as n from public.own_swims s where s.user_id = me) r where r.n > 3);
  end if;
  return public.san_diego_swim();
end;
$$;
revoke all on function public.san_diego_swim(), public.add_own_swims(jsonb) from public, anon;
grant execute on function public.san_diego_swim(), public.add_own_swims(jsonb) to authenticated, service_role;

-- ---- Closing an account, "Download my data", and the nightly cleanup ----
create function public.forget_closed_own_swims() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.own_swims where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_own_swims() from public, anon, authenticated;
create trigger profiles_closed_own_swims before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_own_swims();

do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$'positions', public.my_positions(),$sql$;
  cleanup text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  last constant text := 'return gone;';
begin
  if strpos(source, part) = 0 then raise exception 'The positions in my_data were not found.'; end if;
  execute replace(source, part, part || $sql$
    'own_swims', coalesce((select jsonb_agg(jsonb_build_object('swum_on', o.swum_on, 'kind', o.kind, 'yards', o.yards)
        order by o.swum_on, o.kind) from public.own_swims o where o.user_id = me), '[]'::jsonb),$sql$);
  if strpos(cleanup, last) = 0 then raise exception 'The end of prune_old_records was not found.'; end if;
  execute replace(cleanup, last, $sql$delete from public.own_swims where swum_on < current_date - 365;
  get diagnostics n = row_count; gone := gone || jsonb_build_object('own_swims', n);
  return gone;$sql$);
end;
$do$;
