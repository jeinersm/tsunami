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
  ended_at timestamptz,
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
  matched_at timestamptz,
  cancelled_here_at timestamptz
);
create index events_practice_idx on teamup.events (practice_id);
create index events_starts_idx on teamup.events (starts_at);
comment on column teamup.events.matched_at is
  'When the practice started in TeamUp as it was matched to ours. If TeamUp moves it, it is still that practice.';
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

-- Whether the copy is on and up to date, so its rows can be trusted over an uploaded report. One from before it was
-- last turned on doesn't count.
create function teamup.copying() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select worked_at >= on_at and worked_at > now() - interval '30 minutes' from teamup.copy), false);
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
-- teamup.match_registrations, for one class, except that something TeamUp doesn't call a practice, bootcamp or Olympic
-- Club isn't one here either. p_cancelled looks for one that was canceled here.
create function teamup.practice_for(p_class text, p_starts timestamptz, p_cancelled boolean default false) returns uuid
language sql stable security definer set search_path = '' as $$
  with k as (select teamup.class_kind(p_class) as kind where teamup.class_kind(p_class) <> 'event')
  select coalesce(
    (select pr.id from k, teamup.practice_times was join public.practices pr on pr.id = was.practice_id
     where was.starts_at = p_starts and pr.cancelled = p_cancelled and pr.kind::text = k.kind
     order by abs(extract(epoch from pr.starts_at - p_starts)), pr.id limit 1),
    (select pr.id from k, public.practices pr
     where pr.starts_at between p_starts - interval '90 minutes' and p_starts + interval '90 minutes'
       and pr.cancelled = p_cancelled and pr.kind::text = k.kind
       and (pr.starts_at at time zone 'America/Los_Angeles')::date
         = (p_starts at time zone 'America/Los_Angeles')::date
     order by abs(extract(epoch from pr.starts_at - p_starts)), pr.id limit 1));
$$;
-- What TeamUp has coming up and The Pod doesn't, one row per practice. TeamUp lists goalies as a class of their own,
-- which can start a little later, so it goes with the field players' class. One canceled here isn't missing.
create function teamup.missing_sessions() returns table(
  starts_at timestamptz, ends_at timestamptz, venue text, kind text, name text, field integer, goalie integer
) language sql stable security definer set search_path = '' as $$
  with e as (
    select v.*, teamup.class_kind(v.class_type) as kind from teamup.events v
    where not v.cancelled and v.starts_at > now() and v.practice_id is null
      and teamup.class_kind(v.class_type) <> 'event'
      and teamup.practice_for(v.class_type, v.starts_at) is null
      and teamup.practice_for(v.class_type, v.starts_at, true) is null
  ), s as (
    select e.*, coalesce((select f.starts_at from e f
      where e.role = 'goalie' and f.role = 'field' and f.kind = e.kind
        and f.starts_at between e.starts_at - interval '90 minutes' and e.starts_at + interval '90 minutes'
        and (f.starts_at at time zone 'America/Los_Angeles')::date
          = (e.starts_at at time zone 'America/Los_Angeles')::date
      order by abs(extract(epoch from f.starts_at - e.starts_at)), f.starts_at limit 1), e.starts_at) as session
    from e
  )
  select s.session, max(s.ends_at), max(s.venue), s.kind,
    teamup.session_name(coalesce(max(s.class_type) filter (where s.role = 'field'), max(s.class_type))),
    (max(s.max_spots) filter (where s.role = 'field'))::int, (max(s.max_spots) filter (where s.role = 'goalie'))::int
  from s group by s.session, s.kind;
$$;

-- Called by the Edge Function before it asks TeamUp for anything. Null when the copy is off, one just began, or one is
-- still going; one that hasn't ended after 5 minutes never will. What began last is the only one that counts.
create function public.teamup_copy_begin() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c teamup.copy;
begin
  update teamup.copy set tried_at = clock_timestamp()
    where on_at is not null and (tried_at is null or (tried_at < clock_timestamp() - interval '45 seconds'
      and (ended_at >= tried_at or tried_at < clock_timestamp() - interval '5 minutes')))
    returning * into c;
  if c.singleton is null then return null; end if;
  return jsonb_build_object('run', c.tried_at, 'from', date_trunc('hour', now() - interval '14 days'),
                            'to', date_trunc('hour', now() + interval '60 days'));
end;
$$;

create function public.teamup_copy_failed(p_run text, p_why text) returns void
language sql security definer set search_path = '' as $$
  update teamup.copy set failure = left(coalesce(p_why, 'Something went wrong.'), 300), ended_at = clock_timestamp()
    where tried_at = p_run::timestamptz;
$$;

-- Before anyone's TeamUp record is locked or changed by something that then changes their spots: every practice still
-- to come, in the order every booking uses, and their waitlists. So the copy, someone connecting their account and
-- people booking never wait for each other.
create function teamup.lock_practices() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_waitlists(array(
    select id from public.practices where not cancelled and ends_at > now() order by id for update));
end;
$$;
revoke all on function teamup.lock_practices() from public, anon, authenticated;

-- Everything TeamUp has between the two times. It is stored whole or not at all, and not when a newer copy has begun or
-- the copy was turned off since it was asked for.
create function public.teamup_copy_apply(
  p_run text, p_from timestamptz, p_to timestamptz, p_events jsonb, p_attendances jsonb
) returns jsonb
language plpgsql security definer set search_path to 'public', 'teamup' set lock_timeout to '5s' as $$
declare first_time boolean; gone int; known int; told int; listed int; r record; em text;
  held int := 0; changed text[] := '{}'; more text[]; p uuid; done int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  if not exists (select 1 from teamup.copy where on_at is not null and tried_at = p_run::timestamptz) then
    return null;
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_attendances) is distinct from 'array' then
    raise exception 'TeamUp''s answer could not be read.';
  end if;
  select covers_from is null into first_time from teamup.copy;

  create temp table if not exists copied_events (id bigint primary key, class_type text, starts_at timestamptz,
    ends_at timestamptz, venue text, cancelled boolean, max_spots int, taken int, waiting int, url text)
    on commit drop;
  create temp table if not exists copied_attendances (id bigint primary key, event bigint, customer bigint, email text,
    name text, status text, membership text, source text, place int, who text) on commit drop;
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
  -- TeamUp counts each practice's signups too. The two lists are read moments apart, so they can differ a little.
  select coalesce(sum(e.taken), 0), coalesce(sum((select count(*) from pg_temp.copied_attendances a
      where a.event = e.id and a.status in ('registered', 'attended'))), 0)
    into told, listed from pg_temp.copied_events e where not coalesce(e.cancelled, false) and e.starts_at > now();
  if listed * 2 < told then
    raise exception 'TeamUp counts % upcoming signups but listed only %, so nothing was changed.', told, listed;
  end if;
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

  -- Spots change below at any practice still to come, and their waitlists move up.
  perform teamup.lock_practices();

  -- A practice TeamUp canceled is canceled here too, once. If someone booked it here, an admin does it, so that their
  -- payment goes back (coach_teamup_copy lists it). Done before the matching below, which skips canceled practices.
  for p in
    select e.practice_id from teamup.events e join public.practices pr on pr.id = e.practice_id
    where not pr.cancelled and pr.starts_at > now()
    group by e.practice_id having bool_and(e.cancelled) and bool_and(e.cancelled_here_at is null)
  loop
    perform public.lock_to_settle(null, p);   -- so nobody books it here between this check and canceling it
    continue when exists (select 1 from public.signups s where s.practice_id = p and not s.from_teamup
      and s.status in ('pending', 'confirmed', 'waitlist'));
    perform practice_scheduling.cancel_practice_impl(p, null);
    update teamup.events set cancelled_here_at = now() where practice_id = p;
  end loop;
  -- A match stays when either side moves the practice (Setup shows the two times). One canceled here stays matched to
  -- what was canceled, so it isn't added again, unless another one took its place.
  update teamup.events e set practice_id = x.practice, matched_at = e.starts_at
    from (select v.id, case when not pr.cancelled and (f.active is null or v.starts_at <> v.matched_at) then pr.id
            else coalesce(f.active, teamup.practice_for(v.class_type, v.starts_at, true)) end as practice
          from teamup.events v left join public.practices pr on pr.id = v.practice_id
          cross join lateral (select teamup.practice_for(v.class_type, v.starts_at) as active) f
          where v.starts_at between p_from and p_to) x
    where x.id = e.id and e.practice_id is distinct from x.practice and (not e.cancelled or e.practice_id is null);

  -- Who each row is. TeamUp's own number for a person comes first, so a new email address there is still them.
  for r in
    select distinct on (n.customer) n.customer, n.name, teamup.norm_email(n.email) as email
    from pg_temp.copied_attendances n
    where n.customer is not null and teamup.norm_email(n.email) is not null
      and not exists (select 1 from teamup.customers c where c.teamup_id = n.customer
        or (c.teamup_id is not null and c.email = teamup.resolve_email(n.email)))
    order by n.customer, n.id
  loop
    perform teamup.upsert_customer(jsonb_build_object('Email', r.email, 'Customer', coalesce(r.name, '')),
      'attendances');
    update teamup.customers set teamup_id = r.customer
      where email = teamup.resolve_email(r.email) and teamup_id is null;
  end loop;
  update pg_temp.copied_attendances n set who = coalesce(
    (select c.email from teamup.customers c where c.teamup_id = n.customer and c.email is not null
      order by c.id limit 1),
    teamup.resolve_email(n.email)) where true;

  -- Signups: only the ones that changed are written.
  for r in
    select n.*, e.starts_at, e.class_type, e.venue, a.id as had, a.status as was, a.email as was_email
    from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
    left join teamup.attendances a on a.teamup_id = n.id
    where n.status <> 'waitlisted' and (a.id is null or (a.status, a.event_id, a.starts_at, a.membership, a.class_type)
        is distinct from (n.status, n.event, e.starts_at, n.membership, e.class_type) or a.email <> n.who)
    order by n.id
  loop
    em := coalesce(r.who, r.was_email);
    if em is null then held := held + 1; continue; end if;
    if r.had is null then
      insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership,
          booking_source, status, teamup_id, event_id, registered_at)
        values (em, r.name, r.starts_at, r.class_type, r.venue,
          case when r.membership is not null then 'Membership' end, r.membership, r.source, r.status, r.id, r.event,
          case when r.status = 'registered' and not first_time then now() end);
    else
      update teamup.attendances set status = r.status, event_id = r.event, starts_at = r.starts_at,
        class_type = r.class_type, venue = r.venue, membership = r.membership,
        booking_method = case when r.membership is not null then 'Membership' end, email = em,
        customer_name = case when r.was_email <> em then r.name else customer_name end,
        registered_at = case when r.status = 'registered' and (r.was <> 'registered' or r.was_email <> em) then now()
          else registered_at end
        where id = r.had;
    end if;
    changed := changed || em || r.was_email;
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
    select distinct on (n.event, n.who) n.event, n.who, n.place from pg_temp.copied_attendances n
    where n.status = 'waitlisted' and n.who is not null and not teamup.is_closed(n.who)
    order by n.event, n.who, n.place;
  with m as (
    update teamup.attendances a set practice_id = e.practice, role = e.role
    from (select v.id, v.role, pr.id as practice from teamup.events v
          left join public.practices pr on pr.id = v.practice_id and not pr.cancelled) e
    where e.id = a.event_id and (a.practice_id, a.role) is distinct from (e.practice, e.role)
    returning a.email
  ) select array_agg(email) into more from m;
  changed := changed || coalesce(more, '{}');

  update teamup.copy set worked_at = clock_timestamp(), ended_at = clock_timestamp(), failure = null,
    covers_from = p_from, covers_to = p_to, no_email = held,
    practices = (select count(distinct (starts_at, teamup.class_kind(class_type))) from teamup.events
                 where not cancelled and starts_at > now() and role = 'field'),
    signups = (select count(*) from teamup.attendances
               where teamup_id is not null and status = 'registered' and starts_at > now())
    where true;

  -- Someone TeamUp mentions for the first time can already have an account here, with the same confirmed email.
  perform teamup.auto_link();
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
    'missing', coalesce((select jsonb_agg(jsonb_build_object('starts_at', m.starts_at, 'venue', m.venue, 'name', m.name,
        'can_add', m.kind in ('practice', 'olympic_club')) order by m.starts_at)
      from teamup.missing_sessions() m where c.on_at is not null), '[]'::jsonb),
    'still_on', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at)
        order by pr.starts_at)
      from public.practices pr where c.on_at is not null and pr.cancelled and pr.starts_at > now()
        and exists (select 1 from teamup.events e where e.practice_id = pr.id and not e.cancelled)), '[]'::jsonb),
    'cancel', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at)
        order by pr.starts_at)
      from public.practices pr where c.on_at is not null and not pr.cancelled and pr.starts_at > now()
        and exists (select 1 from teamup.events e where e.practice_id = pr.id and e.cancelled_here_at is null)
        and not exists (select 1 from teamup.events e where e.practice_id = pr.id and not e.cancelled)), '[]'::jsonb),
    'moved', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at,
        'teamup_starts_at', e.starts_at) order by pr.starts_at)
      from public.practices pr join lateral (select x.starts_at from teamup.events x
        where x.practice_id = pr.id and not x.cancelled order by x.role, x.starts_at, x.id limit 1) e
        on e.starts_at <> pr.starts_at
      where c.on_at is not null and not pr.cancelled and pr.starts_at > now()), '[]'::jsonb));
end;
$$;

create function public.coach_set_teamup_copy(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update teamup.copy set on_at = case when p_on then clock_timestamp() end, on_by = (select auth.uid()),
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
    select * from teamup.missing_sessions() m where m.kind in ('practice', 'olympic_club') order by m.starts_at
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

-- What a practice's card shows while signups are in TeamUp: the page for that very practice, TeamUp's limit, and the
-- player's own place on TeamUp's waitlist. Nothing while the copy is off or behind.
create function public.teamup_practices() returns table(
  practice_id uuid, role text, url text, is_full boolean, waiting integer, my_place integer, on_waitlist boolean,
  spots integer, taken integer
) language sql stable security definer set search_path = '' as $$
  select e.practice_id, e.role, e.url, coalesce(e.taken >= e.max_spots, false), e.waiting, w.place,
    w.event_id is not null, e.max_spots, e.taken
  from teamup.events e
  left join lateral (select x.event_id, x.place from teamup.waits x
    join teamup.customers c on c.email = x.email and c.linked_user = (select auth.uid())
    where x.event_id = e.id limit 1) w on true
  where (select auth.uid()) is not null and teamup.copying() and not e.cancelled and e.practice_id is not null
    and e.ends_at > now()
  order by e.starts_at, e.role, e.id;
$$;

-- Whether their latest spot from TeamUp at this practice was canceled in time, so TeamUp's use of a pack or membership
-- isn't counted. Someone who signed up again after canceling has used it.
create or replace function teamup.cancelled_here(p_practice uuid, p_user uuid) returns boolean
language sql stable security definer set search_path to 'public', 'teamup' as $$
  select coalesce((select s.status = 'cancelled' and not s.late_cancel from public.signups s
    where s.practice_id = p_practice and s.user_id = p_user and s.from_teamup
    order by s.created_at desc, s.status = 'cancelled', s.late_cancel desc, s.id limit 1), false);
$$;
-- Whether they used this TeamUp pack for this practice here, which credits_left already takes off.
create function teamup.used_here(p_practice uuid, p_user uuid, p_pack text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.signups s join public.credits k on k.id = s.credit_id
    where s.practice_id = p_practice and s.user_id = p_user and k.teamup_pack = p_pack
      and (s.status in ('pending', 'confirmed') or (s.status = 'cancelled'
        and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0)));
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
  -- These lock someone's TeamUp record and then change their spots.
  perform pg_temp.edit('teamup.link(uuid, uuid, uuid)',
    E'begin\n  select * into c from teamup.customers', E'begin\n  perform teamup.lock_practices();\n'
      || '  select * into c from teamup.customers');
  perform pg_temp.edit('public.coach_teamup_merge(uuid, uuid)', '  perform teamup.merge(keep, drop_id);',
    E'  perform teamup.lock_practices();\n  perform teamup.merge(keep, drop_id);');
  perform pg_temp.edit('public.coach_teamup_set_email(uuid, text)', '  id := teamup.set_email(',
    E'  perform teamup.lock_practices();\n  id := teamup.set_email(');
  perform pg_temp.edit('public.coach_teamup_sync()', '  matched := teamup.match_registrations();',
    E'  perform teamup.lock_practices();\n  matched := teamup.match_registrations();');
  -- An uploaded report replaces everything, as before, unless the copy is up to date.
  perform pg_temp.edit('public.coach_teamup_import(text, jsonb, boolean, text)',
    E'      when ''attendances'' then delete from teamup.attendances where true;\n',
    E'      when ''attendances'' then\n'
      || E'        delete from teamup.attendances a where a.teamup_id is null or not teamup.copying() or not exists (\n'
      || E'          select 1 from teamup.copy k where a.starts_at between k.covers_from and k.covers_to);\n'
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
  -- A late cancel in TeamUp is one here. The player canceled it, unless TeamUp canceled the whole practice.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'cancel_reason = ''coach'',\n        hold_expires_at = null\n',
    E'hold_expires_at = null,\n'
      || E'        cancel_reason = case when not teamup.copying() then ''coach''\n'
      || E'          when exists (select 1 from teamup.events v where v.practice_id = s.practice_id)\n'
      || E'            and not exists (select 1 from teamup.events v where v.practice_id = s.practice_id\n'
      || E'              and not v.cancelled) then ''practice_cancelled'' else ''self'' end,\n'
      || E'        late_cancel = teamup.copying() and exists (select 1 from teamup.attendances x\n'
      || E'          where x.email = c.email and x.practice_id = s.practice_id and x.status = ''late cancelled'')\n');
  -- Someone checked in before the start still has their spot.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'x.email = c.email and x.status = ''registered'' and pr.starts_at > now()',
    E'x.email = c.email and x.status in (''registered'', ''attended'') and pr.starts_at > now()');
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'                      and x.status = ''registered'')\n  loop\n',
    E'                      and x.status in (''registered'', ''attended''))\n  loop\n');
  perform pg_temp.edit('teamup.reserved(uuid, text)', E'a.status = ''registered''',
    E'a.status in (''registered'', ''attended'')');
  -- Changing from field to goalie in TeamUp, or back, changes it here.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'  loop\n    continue when exists (select 1 from public.signups s2',
    E'  loop\n'
      || E'    update public.signups s2 set role = a.role\n'
      || E'      where s2.practice_id = a.practice_id and s2.user_id = p_user and s2.from_teamup\n'
      || E'        and s2.paid_via = ''teamup'' and s2.status = ''confirmed'' and s2.role <> a.role\n'
      || E'        and not exists (select 1 from teamup.attendances x where x.email = c.email and x.role = s2.role\n'
      || E'          and x.practice_id = a.practice_id and x.status in (''registered'', ''attended''));\n'
      || E'    if found then perform public.promote_waitlist(a.practice_id); end if;\n'
      || E'    continue when exists (select 1 from public.signups s2');
  -- What TeamUp says afterward about who came counts here, unless someone checked them in or confirmed who came here.
  perform pg_temp.edit('teamup.apply(uuid, uuid)',
    E'  e := e || jsonb_build_object(''signups_made''',
    E'  if teamup.copying() then\n'
      || E'    for s in\n'
      || E'      select s2.id, s2.no_show, x.status as said from public.signups s2\n'
      || E'      join public.practices pr on pr.id = s2.practice_id and not pr.cancelled\n'
      || E'      join lateral (select y.status from teamup.attendances y where y.email = c.email\n'
      || E'        and y.practice_id = pr.id and y.teamup_id is not null\n'
      || E'        order by y.status = ''late cancelled'', y.teamup_id desc limit 1) x on true\n'
      || E'      where s2.user_id = p_user and s2.from_teamup and s2.paid_via = ''teamup''\n'
      || E'        and s2.status = ''confirmed''\n'
      || E'        and s2.checked_in_at is null\n'
      || E'        and pr.starts_at between (select covers_from from teamup.copy) and now()\n'
      || E'        and not exists (select 1 from public.attendance_checks k where k.practice_id = pr.id)\n'
      || E'    loop\n'
      || E'      if s.said = ''late cancelled'' then\n'
      || E'        update public.signups set status = ''cancelled'', cancelled_at = now(), cancel_reason = ''self'',\n'
      || E'          late_cancel = true, no_show = false where id = s.id;\n'
      || E'      elsif s.no_show <> (s.said = ''no show'') then\n'
      || E'        update public.signups set no_show = not s.no_show where id = s.id;\n'
      || E'      end if;\n'
      || E'    end loop;\n'
      || E'  end if;\n\n'
      || E'  e := e || jsonb_build_object(''signups_made''');
  -- A practice booked here with a TeamUp pack, and in TeamUp with the same pack, is one use of it.
  perform pg_temp.edit('teamup.entitlements(uuid)',
    E'date >= since)\n        and not teamup.cancelled_here(a.practice_id, c.linked_user);',
    E'date >= since)\n        and not teamup.cancelled_here(a.practice_id, c.linked_user)\n'
      || E'        and not teamup.used_here(a.practice_id, c.linked_user, m.membership);');
  perform pg_temp.edit('teamup.entitlements(uuid)',
    E'date < since\n          and not teamup.cancelled_here(a.practice_id, c.linked_user);',
    E'date < since\n          and not teamup.cancelled_here(a.practice_id, c.linked_user)\n'
      || E'          and not teamup.used_here(a.practice_id, c.linked_user, m.membership);');
end;
$do$;

revoke all on function teamup.copying(), teamup.skip_copied(), teamup.practice_for(text, timestamptz, boolean),
  teamup.missing_sessions(), teamup.used_here(uuid, uuid, text),
  public.teamup_copy_begin(), public.teamup_copy_failed(text, text),
  public.teamup_copy_apply(text, timestamptz, timestamptz, jsonb, jsonb), public.request_teamup_copy(),
  public.coach_teamup_copy(), public.coach_set_teamup_copy(boolean), public.coach_add_teamup_practices(),
  public.teamup_practices() from public, anon, authenticated;
grant execute on function public.teamup_copy_begin(), public.teamup_copy_failed(text, text),
  public.teamup_copy_apply(text, timestamptz, timestamptz, jsonb, jsonb), public.request_teamup_copy()
  to service_role;
grant execute on function public.coach_teamup_copy(), public.coach_set_teamup_copy(boolean),
  public.coach_add_teamup_practices(), public.teamup_practices() to authenticated, service_role;
