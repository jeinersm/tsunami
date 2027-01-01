-- A copy of TeamUp's practices and signups, brought up to date every 2 minutes (James, Jan 1). It only reads there.
-- The teamup-copy Edge Function asks TeamUp for its practices and attendances, from two weeks ago to two months ahead,
-- and hands them to teamup_copy_apply(), which stores them where the uploaded reports go. So what works from
-- an upload works from this: rosters, counts, check-in, teams and history. It starts off; an admin turns it on in
-- Setup.
-- While it works, an uploaded attendances report only fills in what is outside the copied dates.
create table teamup.copy (
  singleton boolean primary key default true check (singleton),
  on_at timestamptz,
  on_by uuid references public.profiles(id) on delete set null,
  tried_at timestamptz,
  worked_at timestamptz,
  failure text,
  covers_from timestamptz,
  covers_to timestamptz,
  practices integer not null default 0,
  signups integer not null default 0,
  no_email integer not null default 0
);
create index copy_on_by_idx on teamup.copy (on_by);
insert into teamup.copy default values;
comment on table teamup.copy is 'Whether The Pod copies from TeamUp, when it last worked, and the dates it covers.';

create table teamup.events (
  id bigint primary key,
  class_type text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  venue text,
  cancelled boolean not null default false,
  max_spots integer,
  taken integer not null default 0,
  waiting integer not null default 0,
  url text,
  role text not null check (role in ('field', 'goalie')),
  practice_id uuid references public.practices(id) on delete set null,
  cancelled_here_at timestamptz
);
create index events_practice_idx on teamup.events (practice_id);
create index events_starts_idx on teamup.events (starts_at);
comment on table teamup.events is
  'TeamUp''s practices, copied. A practice here can have two: one for field players, one for goalies.';

alter table teamup.attendances
  add column teamup_id bigint unique,
  add column event_id bigint,
  add column registered_at timestamptz;
comment on column teamup.attendances.teamup_id is
  'TeamUp''s own number for it. Null when it came from an uploaded report.';
comment on column teamup.attendances.registered_at is
  'When the copy saw this signup appear. Null when it was there before the copy began.';
create index attendances_event_idx on teamup.attendances (event_id) where event_id is not null;
create table teamup.waits (
  event_id bigint not null references teamup.events(id) on delete cascade,
  email text not null,
  place integer,
  primary key (event_id, email)
);
create index waits_email_idx on teamup.waits (email);
comment on table teamup.waits is 'Who is on TeamUp''s waitlists for what is coming up, copied.';
alter table teamup.customers
  add column teamup_id bigint,
  add column copy_changed_at timestamptz;
create index customers_teamup_id_idx on teamup.customers (teamup_id) where teamup_id is not null;
create index customers_copy_changed_idx on teamup.customers (copy_changed_at) where copy_changed_at is not null;
alter table teamup.copy enable row level security;
alter table teamup.events enable row level security;
alter table teamup.waits enable row level security;
revoke all on teamup.copy, teamup.events, teamup.waits from public, anon, authenticated;

-- Whether the copy is on and up to date, so its rows can be trusted over an uploaded report.
create function teamup.copying() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select on_at is not null and worked_at > now() - interval '30 minutes' from teamup.copy), false);
$$;

-- An uploaded report leaves the copied dates alone: its rows there are older than the copy's.
create function teamup.skip_copied() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.teamup_id is null and teamup.copying() and exists (
    select 1 from teamup.copy c where new.starts_at >= c.covers_from and new.starts_at <= c.covers_to) then
    return null;
  end if;
  return new;
end;
$$;
create trigger copied_skip before insert on teamup.attendances
  for each row execute function teamup.skip_copied();

-- The practice here that a TeamUp one is: the same kind, on the same day, within an hour and a half. The same rule as
-- teamup.match_registrations, for one class.
create function teamup.practice_for(p_class text, p_starts timestamptz) returns uuid
language sql stable security definer set search_path = '' as $$
  with k as (select case when p_class ilike '%bootcamp%' then 'bootcamp' when p_class ilike '%olympic%' then
    'olympic_club' else 'practice' end as kind)
  select coalesce(
    (select pr.id from k, teamup.practice_times was join public.practices pr on pr.id = was.practice_id
     where was.starts_at = p_starts and not pr.cancelled and pr.kind::text = k.kind
     order by abs(extract(epoch from pr.starts_at - p_starts)), pr.id limit 1),
    (select pr.id from k, public.practices pr
     where pr.starts_at between p_starts - interval '90 minutes' and p_starts + interval '90 minutes'
       and not pr.cancelled and pr.kind::text = k.kind
       and (pr.starts_at at time zone 'America/Los_Angeles')::date
         = (p_starts at time zone 'America/Los_Angeles')::date
     order by abs(extract(epoch from pr.starts_at - p_starts)), pr.id limit 1));
$$;
-- Called by the Edge Function before it asks TeamUp for anything. Null when the copy is off or one just began.
create function public.teamup_copy_begin() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c teamup.copy;
begin
  update teamup.copy set tried_at = clock_timestamp()
    where on_at is not null and (tried_at is null or tried_at < clock_timestamp() - interval '45 seconds')
    returning * into c;
  if c.singleton is null then return null; end if;
  return jsonb_build_object('from', date_trunc('hour', now() - interval '14 days'),
                            'to', date_trunc('hour', now() + interval '60 days'));
end;
$$;

create function public.teamup_copy_failed(p_why text) returns void
language sql security definer set search_path = '' as $$
  update teamup.copy set failure = left(coalesce(p_why, 'Something went wrong.'), 300) where true;
$$;

-- Everything TeamUp has between the two times. It is stored whole or not at all.
create function public.teamup_copy_apply(
  p_from timestamptz, p_to timestamptz, p_events jsonb, p_attendances jsonb
) returns jsonb
language plpgsql security definer set search_path to 'public', 'teamup' set lock_timeout to '5s' as $$
declare first_time boolean; gone int; known int; r record; em text; held int := 0; changed text[] := '{}'; more text[];
  p uuid; done int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  if not exists (select 1 from teamup.copy where on_at is not null) then return null; end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_attendances) is distinct from 'array' then
    raise exception 'TeamUp''s answer could not be read.';
  end if;
  select covers_from is null into first_time from teamup.copy;

  create temp table if not exists copied_events (id bigint primary key, class_type text, starts_at timestamptz,
    ends_at timestamptz, venue text, cancelled boolean, max_spots int, taken int, waiting int, url text)
    on commit drop;
  create temp table if not exists copied_attendances (id bigint primary key, event bigint, customer bigint, email text,
    name text, status text, membership text, source text, place int) on commit drop;
  truncate pg_temp.copied_events, pg_temp.copied_attendances;
  insert into pg_temp.copied_events select e.* from jsonb_to_recordset(p_events) as e(id bigint, class_type text,
    starts_at timestamptz, ends_at timestamptz, venue text, cancelled boolean, max_spots int, taken int, waiting int,
    url text);
  insert into pg_temp.copied_attendances select a.* from jsonb_to_recordset(p_attendances) as a(id bigint, event bigint,
    customer bigint, email text, name text, status text, membership text, source text, place int);

  -- An answer with much of it missing would cancel people's spots here, so it is refused and asked for again.
  if exists (select 1 from pg_temp.copied_attendances a
             where not exists (select 1 from pg_temp.copied_events e where e.id = a.event)) then
    raise exception 'TeamUp listed a signup for a practice it did not list.';
  end if;
  delete from pg_temp.copied_attendances a using pg_temp.copied_events e
    where e.id = a.event and e.cancelled and a.status in ('registered', 'waitlisted');
  select count(*), count(*) filter (where not exists (
        select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id)
      and not exists (select 1 from pg_temp.copied_events e where e.id = a.event_id and e.cancelled))
    into known, gone
    from teamup.attendances a
    where a.teamup_id is not null and a.status = 'registered' and a.starts_at > now() and a.starts_at <= p_to;
  if (known > 0 and not exists (select 1 from pg_temp.copied_events)) or (gone >= 10 and gone * 2 > known) then
    raise exception 'TeamUp left out % of % upcoming signups, so nothing was changed.', gone, known;
  end if;

  insert into teamup.events as t (id, class_type, starts_at, ends_at, venue, cancelled, max_spots, taken, waiting, url,
      role)
    select e.id, coalesce(e.class_type, ''), e.starts_at, e.ends_at, e.venue, coalesce(e.cancelled, false),
      nullif(e.max_spots, 0), coalesce(e.taken, 0), coalesce(e.waiting, 0),
      case when e.url ~ '^https://([a-z0-9-]+\.)*goteamup\.com/[^[:space:]]*$' then e.url end,
      case when e.class_type ilike '%goalie%' then 'goalie' else 'field' end
    from pg_temp.copied_events e
  on conflict (id) do update set class_type = excluded.class_type, starts_at = excluded.starts_at,
    ends_at = excluded.ends_at, venue = excluded.venue, cancelled = excluded.cancelled, max_spots = excluded.max_spots,
    taken = excluded.taken, waiting = excluded.waiting, url = excluded.url, role = excluded.role,
    cancelled_here_at = case when excluded.cancelled then t.cancelled_here_at end;
  delete from teamup.events e where e.starts_at between p_from and p_to
    and not exists (select 1 from pg_temp.copied_events n where n.id = e.id);

  -- A practice TeamUp canceled is canceled here too, once. If someone booked it here, an admin does it, so that their
  -- payment goes back (coach_teamup_copy lists it). Done before the matching below, which skips canceled practices.
  for p in
    select e.practice_id from teamup.events e join public.practices pr on pr.id = e.practice_id
    where not pr.cancelled and pr.starts_at > now()
    group by e.practice_id having bool_and(e.cancelled) and bool_and(e.cancelled_here_at is null)
  loop
    continue when exists (select 1 from public.signups s where s.practice_id = p and not s.from_teamup
      and s.status in ('pending', 'confirmed', 'waitlist'));
    perform practice_scheduling.cancel_practice_impl(p, null);
    update teamup.events set cancelled_here_at = now() where practice_id = p;
  end loop;
  update teamup.events e set practice_id = x.found
    from (select id, teamup.practice_for(class_type, starts_at) as found from teamup.events
          where starts_at between p_from and p_to) x
    where x.id = e.id and e.practice_id is distinct from x.found and (not e.cancelled or e.practice_id is null);

  -- Signups: only the ones that changed are written.
  for r in
    select n.*, e.starts_at, e.class_type, e.venue, a.id as had, a.status as was
    from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
    left join teamup.attendances a on a.teamup_id = n.id
    where n.status <> 'waitlisted' and (a.id is null or (a.status, a.event_id, a.starts_at, a.membership, a.class_type)
        is distinct from (n.status, n.event, e.starts_at, n.membership, e.class_type))
    order by n.id
  loop
    em := teamup.norm_email(r.email);
    if em is null then
      select c.email into em from teamup.customers c where c.teamup_id = r.customer and c.email is not null limit 1;
    else
      perform teamup.upsert_customer(jsonb_build_object('Email', em, 'Customer', coalesce(r.name, '')), 'attendances');
      em := teamup.resolve_email(em);
      update teamup.customers set teamup_id = r.customer where email = em and teamup_id is null;
    end if;
    if em is null then held := held + 1; continue; end if;
    if r.had is null then
      insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, membership, booking_source,
          status, teamup_id, event_id, registered_at)
        values (em, r.name, r.starts_at, r.class_type, r.venue, r.membership, r.source, r.status, r.id, r.event,
          case when r.status = 'registered' and not first_time then now() end);
    else
      update teamup.attendances set status = r.status, event_id = r.event, starts_at = r.starts_at,
        class_type = r.class_type, venue = r.venue, membership = r.membership,
        registered_at = case when r.status = 'registered' and r.was <> 'registered' then now() else registered_at end
        where id = r.had;
    end if;
    changed := changed || em;
  end loop;
  -- What TeamUp no longer has, and the report rows these dates now replace.
  with d as (
    delete from teamup.attendances a where a.starts_at between p_from and p_to
      and (a.teamup_id is null or not exists (select 1 from pg_temp.copied_attendances n
        where n.id = a.teamup_id and n.status <> 'waitlisted'))
    returning a.email
  ) select changed || coalesce(array_agg(email), '{}') into changed from d;
  delete from teamup.waits where true;
  insert into teamup.waits (event_id, email, place)
    select distinct on (n.event, x.email) n.event, x.email, n.place from pg_temp.copied_attendances n
    cross join lateral (select coalesce(teamup.resolve_email(n.email),
      (select c.email from teamup.customers c where c.teamup_id = n.customer limit 1)) as email) x
    where n.status = 'waitlisted' and x.email is not null and not teamup.is_closed(x.email)
    order by n.event, x.email, n.place;
  with m as (
    update teamup.attendances a set practice_id = e.practice_id, role = e.role from teamup.events e
    where e.id = a.event_id and (a.practice_id, a.role) is distinct from (e.practice_id, e.role)
    returning a.email
  ) select array_agg(email) into more from m;
  changed := changed || coalesce(more, '{}');

  update teamup.copy set worked_at = clock_timestamp(), failure = null,
    covers_from = least(covers_from, p_from), covers_to = p_to, no_email = held,
    practices = (select count(distinct (starts_at, teamup.class_kind(class_type))) from teamup.events
                 where not cancelled and starts_at > now()),
    signups = (select count(*) from teamup.attendances
               where teamup_id is not null and status = 'registered' and starts_at > now())
    where true;

  -- Their own spots here follow. A first copy can touch everyone, so it is done a few dozen at a time.
  update teamup.customers set copy_changed_at = now() where email = any (changed) and linked_user is not null;
  for r in select id, linked_user from teamup.customers where copy_changed_at is not null and linked_user is not null
      order by copy_changed_at, id limit 60 loop
    perform teamup.apply(r.id, r.linked_user);
    update teamup.customers set copy_changed_at = null where id = r.id;
    done := done + 1;
  end loop;
  return jsonb_build_object('changed', cardinality(changed), 'brought_up_to_date', done, 'no_email', held);
end;
$$;

-- The job. It runs every 2 minutes and does nothing while the copy is off.
create function public.request_teamup_copy() returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from teamup.copy where on_at is not null) then return null; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/teamup-copy',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('teamup-copy', '*/2 * * * *', 'select public.request_teamup_copy()');
  end if;
end;
$$;

-- Setup's panel: how the copy is doing, and where the two schedules differ.
create function public.coach_teamup_copy() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c teamup.copy;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into c from teamup.copy;
  return jsonb_build_object('on', c.on_at is not null, 'worked_at', c.worked_at, 'failure', c.failure,
    'working', teamup.copying(), 'practices', c.practices, 'signups', c.signups, 'no_email', c.no_email,
    'missing', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at) from (
      select e.starts_at, max(e.venue) as venue, max(teamup.session_name(e.class_type)) as name,
        bool_and(teamup.class_kind(e.class_type) in ('practice', 'olympic_club')) as can_add
      from teamup.events e where c.on_at is not null and not e.cancelled and e.starts_at > now()
        and e.practice_id is null and teamup.class_kind(e.class_type) <> 'event'
      group by e.starts_at, teamup.class_kind(e.class_type)) x), '[]'::jsonb),
    'cancel', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at)
        order by pr.starts_at)
      from public.practices pr where c.on_at is not null and not pr.cancelled and pr.starts_at > now()
        and exists (select 1 from teamup.events e where e.practice_id = pr.id and e.cancelled_here_at is null)
        and not exists (select 1 from teamup.events e where e.practice_id = pr.id and not e.cancelled)), '[]'::jsonb),
    'moved', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at,
        'teamup_starts_at', e.starts_at) order by pr.starts_at)
      from public.practices pr join lateral (select min(x.starts_at) as starts_at from teamup.events x
        where x.practice_id = pr.id and not x.cancelled) e on e.starts_at <> pr.starts_at
      where c.on_at is not null and not pr.cancelled and pr.starts_at > now()), '[]'::jsonb));
end;
$$;

create function public.coach_set_teamup_copy(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update teamup.copy set on_at = case when p_on then coalesce(on_at, now()) end, on_by = (select auth.uid()),
    tried_at = null, failure = null, covers_from = case when p_on then covers_from end
    where (on_at is not null) is distinct from p_on;
  if not p_on then delete from teamup.waits where true; end if;
end;
$$;

-- Adds the practices TeamUp has and The Pod doesn't, with TeamUp's times and limits, and the usual settings otherwise.
-- Bootcamps and events need a price, so an admin adds those on the Practices page.
create function public.coach_add_teamup_practices() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v public.venues; st public.settings; n int := 0;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not teamup.copying() then
    raise exception 'The copy from TeamUp isn''t up to date. Try again in a few minutes.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  select * into st from public.settings where id = 1;
  for r in
    select e.starts_at, max(e.ends_at) as ends_at, max(e.venue) as venue, teamup.class_kind(e.class_type) as kind,
      max(e.max_spots) filter (where e.role = 'field') as field,
      max(e.max_spots) filter (where e.role = 'goalie') as goalie
    from teamup.events e
    where not e.cancelled and e.starts_at > now() and e.practice_id is null
      and teamup.class_kind(e.class_type) in ('practice', 'olympic_club')
      and teamup.practice_for(e.class_type, e.starts_at) is null
    group by e.starts_at, teamup.class_kind(e.class_type) order by e.starts_at
  loop
    select * into v from public.venues x where lower(btrim(x.name)) = lower(btrim(r.venue))
      order by x.sort, x.id limit 1;
    insert into public.practices (kind, title, address, starts_at, ends_at, field_cap, goalie_cap)
      values (r.kind, coalesce(v.name, nullif(btrim(r.venue), ''), 'Practice'), coalesce(v.address, ''), r.starts_at,
        r.ends_at, coalesce(r.field, st.field_cap), coalesce(r.goalie, st.goalie_cap));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- What a practice's card shows while signups are in TeamUp: the page for that very practice, whether it's full, and the
-- player's own place on TeamUp's waitlist. Nothing while the copy is off or behind.
create function public.teamup_practices() returns table(
  practice_id uuid, role text, url text, is_full boolean, waiting integer, my_place integer, on_waitlist boolean
) language sql stable security definer set search_path = '' as $$
  select e.practice_id, e.role, e.url, coalesce(e.taken >= e.max_spots, false), e.waiting, w.place,
    w.event_id is not null
  from teamup.events e
  left join lateral (select x.event_id, x.place from teamup.waits x
    join teamup.customers c on c.email = x.email and c.linked_user = (select auth.uid())
    where x.event_id = e.id limit 1) w on true
  where (select auth.uid()) is not null and teamup.copying() and not e.cancelled and e.practice_id is not null
    and e.ends_at > now()
  order by e.starts_at, e.role, e.id;
$$;

create or replace function pg_temp.edit(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare source text := pg_get_functiondef(p_function);
begin
  if (length(source) - length(replace(source, p_old, ''))) <> length(p_old) then
    raise exception 'Expected one place to edit in %: %', p_function, p_old;
  end if;
  execute replace(source, p_old, p_new);
end;
$$;
do $do$
begin
  -- An uploaded report replaces everything, as before, unless the copy is up to date.
  perform pg_temp.edit('public.coach_teamup_import(text, jsonb, boolean, text)',
    E'      when ''attendances'' then delete from teamup.attendances where true;\n',
    E'      when ''attendances'' then\n'
      || E'        delete from teamup.attendances where teamup_id is null or not teamup.copying();\n'
      || E'        update teamup.copy set covers_from = null where not teamup.copying();\n');
  -- A practice from a TeamUp pack that was used here stays used (issue 432). TeamUp doesn't know about it, so what
  -- TeamUp says is left is what was there before the ones used here.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'greatest((cr ->> ''count'')::int + used_here, used_here, 1)', E'greatest((cr ->> ''count'')::int, used_here, 1)');
  -- Someone who canceled and then signed up again in TeamUp gets their spot back here.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'where s2.practice_id = a.practice_id and s2.user_id = p_user);',
    E'where s2.practice_id = a.practice_id and s2.user_id = p_user\n'
      || E'      and (s2.status <> ''cancelled'' or a.registered_at is null or s2.cancelled_at >= a.registered_at));');
  -- Closing an account takes the person off the copied waitlists too.
  perform pg_temp.edit('public.close_account(uuid)',
    E'      delete from teamup.attendances where email = c.email;\n',
    E'      delete from teamup.attendances where email = c.email;\n'
      || E'      delete from teamup.waits where email = c.email;\n');
  -- Admins hear about it when the copy stops working, the way they do about emails.
  perform pg_temp.edit('public.app_problems()',
    E'    (''money_late'', not exists (',
    E'    (''teamup'', exists (\n'
      || E'      select 1 from teamup.copy where on_at is not null\n'
      || E'        and greatest(on_at, worked_at) < now() - interval ''30 minutes'')),\n'
      || E'    (''money_late'', not exists (');
  perform pg_temp.edit('public.check_app_health()', E'''money_late'', ''space'']',
    E'''money_late'', ''space'', ''teamup'']');
  perform pg_temp.edit('public.check_app_health()', E'      when ''space'' then ''The database',
    E'      when ''teamup'' then ''Practices and signups have stopped copying from TeamUp. See Club tools, Setup.''\n'
      || E'      when ''space'' then ''The database');
  perform pg_temp.edit('public.check_app_health()', E' when ''space'' then ''database space''',
    E' when ''teamup'' then ''the copy from TeamUp''\n      when ''space'' then ''database space''');
  -- A late cancel in TeamUp is one here, and the player canceled it, not Tsunami.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'cancel_reason = ''coach'',\n        hold_expires_at = null\n',
    E'hold_expires_at = null,\n'
      || E'        cancel_reason = case when teamup.copying() then ''self'' else ''coach'' end,\n'
      || E'        late_cancel = teamup.copying() and exists (select 1 from teamup.attendances x\n'
      || E'          where x.email = c.email and x.practice_id = s.practice_id and x.status = ''late cancelled'')\n');
end;
$do$;

revoke all on function teamup.copying(), teamup.skip_copied(), teamup.practice_for(text, timestamptz),
  public.teamup_copy_begin(), public.teamup_copy_failed(text),
  public.teamup_copy_apply(timestamptz, timestamptz, jsonb, jsonb), public.request_teamup_copy(),
  public.coach_teamup_copy(), public.coach_set_teamup_copy(boolean), public.coach_add_teamup_practices(),
  public.teamup_practices() from public, anon, authenticated;
grant execute on function public.teamup_copy_begin(), public.teamup_copy_failed(text),
  public.teamup_copy_apply(timestamptz, timestamptz, jsonb, jsonb), public.request_teamup_copy() to service_role;
grant execute on function public.coach_teamup_copy(), public.coach_set_teamup_copy(boolean),
  public.coach_add_teamup_practices(), public.teamup_practices() to authenticated, service_role;
