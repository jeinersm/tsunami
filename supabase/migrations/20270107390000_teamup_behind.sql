-- Signing up and canceling in The Pod with TeamUp behind it (James, Jan 1). TeamUp still has every spot, membership,
-- pack and payment. The Pod asks TeamUp for the spot, and shows one only once TeamUp has said yes. People without a
-- membership or pack in TeamUp, and anyone joining a waitlist, go to TeamUp's own page. It starts off, and can be
-- turned on for a few named players before everyone.
alter table public.settings add column teamup_behind boolean not null default false;
comment on column public.settings.teamup_behind is
  'While practice signups are in TeamUp: whether players sign up in the app, which books in TeamUp for them.';
alter table public.teamup_exceptions add column behind boolean not null default false;
comment on column public.teamup_exceptions.behind is
  'True: signs up in the app with TeamUp behind it. False: signs up and pays in the app, and TeamUp isn''t told.';

create or replace function public.guard_teamup_signups() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.teamup_signups_at, new.teamup_signups_by, new.teamup_url, new.teamup_behind)
       is distinct from (old.teamup_signups_at, old.teamup_signups_by, old.teamup_url, old.teamup_behind)
     and (select auth.uid()) is not null
     and coalesce(current_setting('tsunami.teamup_switch', true), '') <> 'on' then
    raise exception 'Use "Practice signups in TeamUp" in Club tools, Setup.';
  end if;
  return new;
end;
$$;

-- How this player signs up: 'here' (only in the app), 'behind' (in the app, which books in TeamUp) or 'teamup'.
create function public.teamup_mode(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when st.teamup_signups_at is null then 'here'
    else coalesce((select case when e.behind then 'behind' else 'here' end
        from public.teamup_exceptions e where e.user_id = p_user),
      case when st.teamup_behind and p_user is not null then 'behind' else 'teamup' end) end
  from public.settings st where st.id = 1;
$$;
-- TeamUp's page stays the answer for someone TeamUp is behind: nothing is bought or booked here alone.
create or replace function public.teamup_url_for(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select st.teamup_url from public.settings st where st.id = 1 and public.teamup_mode(p_user) <> 'here';
$$;
create function public.my_teamup_mode() returns text
language sql stable security definer set search_path = '' as $$
  select public.teamup_mode((select auth.uid()));
$$;

-- What the app is asking TeamUp, or has asked. One at a time for each player and practice.
-- read_from: when the last copy that worked began reading, so what TeamUp did before then is in it.
alter table teamup.copy add column read_from timestamptz;
create table teamup.asks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  practice_id uuid not null references public.practices(id) on delete cascade,
  event_id bigint not null,
  customer bigint not null,
  wants text not null check (wants in ('in', 'out')),
  attendance bigint,
  answer text check (answer in ('done', 'no', 'unsure')),
  why text,
  told_at timestamptz,
  asked_at timestamptz not null default clock_timestamp(),
  answered_at timestamptz
);
create unique index asks_one_open_idx on teamup.asks (user_id, practice_id) where answer is null;
create index asks_practice_idx on teamup.asks (practice_id);
create index asks_answered_idx on teamup.asks (answered_at) where answer = 'done';
comment on table teamup.asks is
  'Spots the app asked TeamUp to give or take back. Kept 30 days, to look into a problem.';
alter table teamup.asks enable row level security;
revoke all on teamup.asks from public, anon, authenticated;

comment on column teamup.asks.told_at is 'When admins were alerted that TeamUp refused it.';
-- Looking at a deadline costs TeamUp requests, and the copy needs them too.
create table teamup.looks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  what text not null check (what in ('look', 'in', 'out')),
  since timestamptz not null default now(),
  times int not null default 1,
  primary key (user_id, what)
);
comment on table teamup.looks is
  'How often a player asked TeamUp for something in the last minute. Looking never uses up the tries to cancel.';
alter table teamup.looks enable row level security;
revoke all on teamup.looks from public, anon, authenticated;

create function teamup.look(p_user uuid, p_what text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into teamup.looks as l (user_id, what) values (p_user, p_what) on conflict (user_id, what) do update set
    times = case when l.since < now() - interval '1 minute' then 1 else l.times + 1 end,
    since = case when l.since < now() - interval '1 minute' then now() else l.since end;
  if (select times from teamup.looks where user_id = p_user and what = p_what) > 10 then
    raise exception 'That''s a lot of tries in a row. Give it a minute, then try again.';
  end if;
end;
$$;

create function teamup.new_ask(p_user uuid, p_practice uuid, p_event bigint, p_customer bigint, p_wants text,
  p_attendance bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  perform teamup.look(p_user, p_wants);
  -- One that never heard back (the function stopped) lets go after a minute and a half.
  update teamup.asks set answer = 'unsure', answered_at = asked_at + interval '90 seconds'
    where user_id = p_user and practice_id = p_practice and answer is null
      and asked_at < clock_timestamp() - interval '90 seconds';
  delete from teamup.asks where asked_at < now() - interval '30 days';
  insert into teamup.asks (user_id, practice_id, event_id, customer, wants, attendance)
    values (p_user, p_practice, p_event, p_customer, p_wants, p_attendance)
    on conflict (user_id, practice_id) where answer is null do nothing returning id into made;
  if made is null then raise exception 'We''re still waiting for TeamUp about this one. Give it a minute.'; end if;
  return made;
end;
$$;

-- Before TeamUp is asked for a spot: everything the app checks. Returns what to ask for, or where to send them and why.
create function public.teamup_signup_start(p_user uuid, p_practice uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pr public.practices; e teamup.events; c teamup.customers; why text; cap int; asking int; numbers bigint[];
  page text;
begin
  perform public.refuse_if_bookings_paused();
  if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  if public.teamup_mode(p_user) <> 'behind' then
    raise exception 'Refresh the page. How you sign up has changed.';
  end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
  if pr.starts_at <= now() then raise exception 'This has already started.'; end if;
  -- One at a time for each player, so a limit on practices can't be passed by asking for two at once.
  perform pg_advisory_xact_lock(hashtextextended('tsunami.dropins:' || p_user, 0));
  if exists (select 1 from teamup.asks k where k.user_id = p_user and k.practice_id <> p_practice and k.wants = 'in'
      and k.answer is null and k.asked_at > clock_timestamp() - interval '90 seconds') then
    raise exception 'We''re still waiting for TeamUp about another practice. Give it a minute.';
  end if;
  why := public.join_problem(p_user, p_practice);
  if why is not null then raise exception '%', why; end if;
  if exists (select 1 from public.signups where practice_id = p_practice and user_id = p_user
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this.';
  end if;
  select * into e from teamup.events x where x.practice_id = p_practice and x.role = p_role and not x.cancelled
    and x.off_since is null order by x.starts_at, x.id limit 1;
  page := coalesce(e.url, public.teamup_url_for(p_user));
  if teamup.class_off(p_practice, p_role) then
    raise exception 'TeamUp canceled this class, so nobody can sign up for it here. Ask the board if it''s still on.';
  end if;
  if e.id is null or not teamup.copying() then
    return jsonb_build_object('go', page, 'why', 'not_ready');
  end if;
  -- They'd be booked at TeamUp's time, which isn't the one they see here. Goalies can start a little later.
  if (p_role = 'field' and e.starts_at <> pr.starts_at)
     or e.starts_at not between pr.starts_at - interval '90 minutes' and pr.starts_at + interval '90 minutes' then
    return jsonb_build_object('go', page, 'why', 'moved');
  end if;
  -- After a try without a clear answer, TeamUp may still be working on it. A copy that began later shows what it did.
  -- One that never heard back counts as unclear from a minute and a half after it was asked. Nothing is written about
  -- it here, because raising would undo that.
  if exists (select 1 from teamup.asks k, teamup.copy s where k.user_id = p_user and k.practice_id = p_practice
      and (k.answer = 'unsure' or (k.answer is null and k.asked_at < clock_timestamp() - interval '90 seconds'))
      and coalesce(k.answered_at, k.asked_at + interval '90 seconds') >= coalesce(s.read_from, '-infinity')) then
    raise exception 'We''re still checking with TeamUp if your last try worked. Come back in a few minutes.';
  end if;
  -- TeamUp lets the app overfill a practice, so a spot someone else is being given right now counts as taken. The
  -- practice is locked above, so two people can't both be asked about the last one.
  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  select count(*) into asking from teamup.asks k where k.event_id = e.id and k.wants = 'in' and k.answer is null
    and k.user_id <> p_user and k.asked_at > clock_timestamp() - interval '90 seconds';
  if e.taken + asking >= coalesce(e.max_spots, 2147483647) then
    return jsonb_build_object('go', page, 'why', 'full');
  elsif public.spots_taken(p_practice, p_role) + asking >= cap then
    -- TeamUp doesn't know about the spots that are only here, so its page would still take them.
    raise exception 'This one is full. Check back in case a spot opens.';
  end if;
  select * into c from teamup.customers x where x.linked_user = p_user
    order by x.teamup_id is null, x.id limit 1;
  numbers := array(select k.number from teamup.customer_numbers k where k.customer = c.id
    order by k.number is distinct from c.teamup_id, k.number);
  if cardinality(numbers) = 0 then
    return jsonb_build_object('go', page, 'why', 'unknown');
  end if;
  -- Someone with no account here and the same name in TeamUp may be them. Setup lists the two until an admin says.
  insert into teamup.dupe_hints (a, b, reason)
    select least(c.id, o.id), greatest(c.id, o.id), 'TeamUp has this name with another email address'
    from teamup.customers o where o.id <> c.id and o.linked_user is null and teamup.plain_name(o.name) <> ''
      and teamup.plain_name(o.name) in (teamup.plain_name(c.name), teamup.plain_name(teamup.account_name(p_user)))
      and exists (select 1 from teamup.customer_numbers k where k.customer = o.id)
    on conflict (a, b) do nothing;
  return jsonb_build_object('ask', teamup.new_ask(p_user, p_practice, e.id, numbers[1], 'in', null),
    'event', e.id, 'customers', to_jsonb(numbers), 'url', page,
    -- Everything else TeamUp has for this practice: someone with the goalie spot there doesn't get a field one too.
    'others', to_jsonb(array(select x.id from teamup.events x where x.practice_id = p_practice and x.id <> e.id
      and not x.cancelled order by x.id)),
    -- Another record in TeamUp that may be theirs too, until an admin says which. One connected to someone else isn't.
    'maybe', to_jsonb(array(select k.number from teamup.dupe_hints h
      join teamup.customer_numbers k on k.customer = case when h.a = c.id then h.b else h.a end
      join teamup.customers o on o.id = k.customer and (o.linked_user is null or o.linked_user = p_user)
      where c.id in (h.a, h.b) and k.number <> all (numbers)
        and not exists (select 1 from teamup.not_same x where x.a = h.a and x.b = h.b) order by k.number)),
    'starts_at', e.starts_at, 'on', (e.starts_at at time zone 'America/Los_Angeles')::date);
end;
$$;

-- Before TeamUp is asked to take a spot back.
create function public.teamup_cancel_start(p_user uuid, p_signup uuid, p_look boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.signups; pr public.practices; a record;
begin
  select * into s from public.signups where id = p_signup and user_id = p_user;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status <> 'confirmed' then raise exception 'Already canceled.'; end if;
  if public.teamup_mode(p_user) <> 'behind' or not s.from_teamup then
    raise exception 'Refresh the page. How you cancel this has changed.';
  end if;
  if p_look then
    perform teamup.look(p_user, 'look');
  else
    -- The practice comes before the request about it, as when TeamUp's answer is saved.
    perform 1 from public.practices where id = s.practice_id for update;
  end if;
  select * into pr from public.practices where id = s.practice_id;
  if pr.starts_at <= now() then raise exception 'This has already started.'; end if;
  -- Whose it is there is read from TeamUp itself. The number here only goes with the request.
  select x.teamup_id, x.event_id, e.url,
      (select n.number from teamup.customer_numbers n where n.customer = c.id
        order by n.number is distinct from c.teamup_id, n.number limit 1) as customer into a
    from teamup.attendances x join teamup.customers c on c.filed_as = x.email and c.linked_user = p_user
    join teamup.events e on e.id = x.event_id
    where x.practice_id = s.practice_id and x.status = 'registered' and x.teamup_id is not null
    -- A class TeamUp made again can leave them in the old one too. Theirs is the one that's on.
    order by e.cancelled or e.off_since is not null, x.role = s.role desc, x.id limit 1;
  if a.teamup_id is null or a.customer is null or not teamup.copying() then
    return jsonb_build_object('go', coalesce(a.url, public.teamup_url_for(p_user)), 'why', 'not_ready');
  end if;
  return jsonb_build_object('event', a.event_id, 'attendance', a.teamup_id,
    'url', coalesce(a.url, public.teamup_url_for(p_user)))
    || case when p_look then '{}' else jsonb_build_object('ask',
      teamup.new_ask(p_user, s.practice_id, a.event_id, a.customer, 'out', a.teamup_id)) end;
end;
$$;

-- TeamUp's answer. Only 'done' changes anything here: TeamUp gave the spot, or took it back. Anything unclear is left
-- to the next copy, which reads what TeamUp really has.
create function public.teamup_ask_answered(
  p_ask uuid, p_answer text, p_attendance bigint default null, p_late boolean default false,
  p_membership text default null, p_why text default null, p_tell boolean default false
) returns uuid
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare k teamup.asks; e teamup.events; c teamup.customers; had boolean; spot uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));   -- one at a time with the copy
  select * into k from teamup.asks where id = p_ask;
  if not found then raise exception 'That request is gone.'; end if;
  -- This can change any practice they have a spot at, so those come first, in the order every booking uses.
  perform public.lock_waitlists(array(select pr.id from public.practices pr where not pr.cancelled
    and pr.ends_at > now() and (pr.id = k.practice_id
      or pr.id in (select s.practice_id from public.signups s where s.user_id = k.user_id)
      or pr.id in (select x.practice_id from teamup.attendances x join teamup.customers y on y.filed_as = x.email
        where y.linked_user = k.user_id)) order by pr.id for update));
  select * into k from teamup.asks where id = p_ask for update;
  if k.answer = 'done' then
    return (select s.id from public.signups s where s.practice_id = k.practice_id and s.user_id = k.user_id
      and s.status = 'confirmed');
  end if;
  -- They signed up again after asking for this cancel. TeamUp can use the same number, so this isn't about that spot.
  if p_answer = 'done' and k.wants = 'out' and exists (select 1 from teamup.asks n where n.attendance = k.attendance
      and n.wants = 'in' and n.answer = 'done' and n.asked_at > k.asked_at) then
    update teamup.asks set answer = 'no', answered_at = clock_timestamp(), why = 'older' where id = k.id;
    return (select s.id from public.signups s where s.practice_id = k.practice_id and s.user_id = k.user_id
      and s.status = 'confirmed');
  end if;
  update teamup.asks set answer = p_answer, answered_at = clock_timestamp(),
    attendance = coalesce(p_attendance, attendance), why = left(p_why, 40) where id = k.id returning * into k;
  -- The copy can read with a key that isn't allowed to change anything, so only this shows that it can't.
  if p_tell and not exists (select 1 from teamup.asks where told_at > now() - interval '1 hour') then
    update teamup.asks set told_at = now() where id = k.id;
    perform public.tell_admins('TeamUp refused a ' || case k.wants when 'in' then 'signup' else 'cancel' end
      || ' from the app', 'The player was sent to TeamUp''s page. Look in Club tools, Setup, '
      || 'Practice signups in TeamUp.', true);
  end if;
  if p_answer <> 'done' then return null; end if;
  if k.attendance is null then raise exception 'TeamUp''s answer could not be read.'; end if;
  perform public.set_actor(k.user_id);
  select x.* into c from teamup.customers x where x.linked_user = k.user_id
    order by exists (select 1 from teamup.customer_numbers n where n.customer = x.id and n.number = k.customer) desc,
      x.id limit 1;
  if c.id is null then raise exception 'That TeamUp account is no longer connected.'; end if;
  if k.wants = 'in' then
    select * into e from teamup.events where id = k.event_id;
    had := exists (select 1 from teamup.attendances where teamup_id = k.attendance and status = 'registered');
    insert into teamup.attendances as t (email, customer_name, starts_at, class_type, venue, booking_method, membership,
        booking_source, status, role, practice_id, teamup_id, event_id, registered_at)
      values (c.filed_as, c.name, e.starts_at, e.class_type, e.venue,
        case when p_membership is not null then 'Membership' end, p_membership, 'The Pod', 'registered', e.role,
        k.practice_id, k.attendance, k.event_id, clock_timestamp())
      -- Signed up again just now, so a spot they or an admin gave up here earlier comes back.
      on conflict (teamup_id) do update set status = 'registered', registered_at = excluded.registered_at,
        email = excluded.email, customer_name = excluded.customer_name, event_id = excluded.event_id,
        starts_at = excluded.starts_at, class_type = excluded.class_type, venue = excluded.venue,
        role = excluded.role, practice_id = excluded.practice_id, missing_since = null, held = null, held_at = null,
        missing_ok = false;
    if not had then update teamup.events set taken = taken + 1 where id = k.event_id; end if;
  else
    if p_late then
      update teamup.attendances set status = 'late cancelled', missing_since = null, held = null, held_at = null,
        missing_ok = false where teamup_id = k.attendance;
    else delete from teamup.attendances where teamup_id = k.attendance; end if;
    update teamup.events set taken = greatest(taken - 1, 0) where id = k.event_id;
  end if;
  -- Theirs to cancel, and late or not, even if the copy was turned off meanwhile.
  perform set_config('teamup.by_player', case k.wants when 'out' then 'on' else '' end, true);
  perform teamup.apply_spots(c.id, k.user_id);
  perform set_config('teamup.by_player', '', true);
  select s.id into spot from public.signups s where s.practice_id = k.practice_id and s.user_id = k.user_id
    and s.status = 'confirmed';
  -- TeamUp has it and the app doesn't, such as when the practice was canceled here meanwhile. Setup lists it.
  if k.wants = 'in' and spot is null then update teamup.asks set why = 'not_here' where id = k.id; end if;
  return spot;
end;
$$;

-- Setup: everyone, or named players, sign up in the app with TeamUp behind it.
create function public.coach_set_teamup_behind(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  if p_on and not teamup.copying() then
    raise exception 'Start the copy from TeamUp first, and wait until it has worked.';
  end if;
  perform set_config('tsunami.teamup_switch', 'on', true);
  update public.settings set teamup_behind = p_on where id = 1 and teamup_behind <> p_on;
  if found then
    perform public.log_action((select auth.uid()), 'teamup_signups', null, null,
      case when p_on then 'Everyone signs up in the app, which books in TeamUp'
        else 'Everyone signs up on TeamUp''s page again' end);
  end if;
  perform set_config('tsunami.teamup_switch', '', true);
end;
$$;
drop function public.coach_set_teamup_exception(uuid, boolean);
create function public.coach_set_teamup_exception(p_user uuid, p_here boolean, p_behind boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare places uuid[];
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_here is null or p_behind is null then raise exception 'Choose on or off.'; end if;
  if p_here and p_behind then
    if not teamup.copying() then
      raise exception 'Start the copy from TeamUp first, and wait until it has worked.';
    end if;
    if not exists (select 1 from teamup.customers c join teamup.customer_numbers n on n.customer = c.id
        where c.linked_user = p_user) then
      raise exception 'Nobody in TeamUp is connected to this account yet. Connect them on the TeamUp page first.';
    end if;
  end if;
  -- Practices come before the profile, as everywhere else that changes signups.
  if p_here and not p_behind then
    places := array(select p.id from public.practices p where not p.cancelled and p.starts_at > now()
      and p.id in (select s.practice_id from public.signups s where s.user_id = p_user
        and s.status = 'waitlist') order by p.id for update);
    perform public.lock_waitlists(places);
  end if;
  if p_here then
    perform 1 from public.profiles where id = p_user and closed_at is null for key share;
    if not found then raise exception 'No account for that player.'; end if;
    insert into public.teamup_exceptions as e (user_id, added_by, behind)
      values (p_user, (select auth.uid()), p_behind)
      on conflict (user_id) do update set behind = excluded.behind, added_by = excluded.added_by
        where e.behind <> excluded.behind;
  else
    delete from public.teamup_exceptions where user_id = p_user;
  end if;
  if found then
    perform public.log_action((select auth.uid()), 'teamup_signups', p_user, null,
      case when not p_here then 'Signs up where everyone else does'
        when p_behind then 'Signs up in the app, which books in TeamUp'
        else 'Signs up here while practices are in TeamUp' end);
    -- Someone who signs up here again is next for spots that opened while they couldn't take one.
    if p_here and not p_behind then
      perform public.promote_waitlist(w) from unnest(places) w;
    end if;
  end if;
end;
$$;

create or replace function pg_temp.edit(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare source text := pg_get_functiondef(p_function);
begin
  if (length(source) - length(replace(source, p_old, ''))) <> length(p_old) then
    raise exception 'Expected this once in %: %', p_function, p_old;
  end if;
  execute replace(source, p_old, p_new);
end;
$$;
do $do$
begin
  -- Two people who share an address, each with their own account, don't hold spots for each other.
  perform pg_temp.edit('teamup.stands_for(uuid, uuid)', 'join teamup.customers c on c.id = o',
    'join teamup.customers c on c.id = o
      and not exists (select 1 from teamup.customers me where me.id = p_customer and me.linked_user <> c.linked_user)');
  -- The app's own rules (profile, agreements, when signups open) still say why someone can't sign up.
  perform pg_temp.edit('public.join_problem(uuid, uuid)',
    'if public.teamup_url_for(p_user) is not null then return',
    'if public.teamup_mode(p_user) = ''teamup'' then return');
  perform pg_temp.edit('public.coach_teamup_signups()',
    'jsonb_build_object(''id'', f.id,', 'jsonb_build_object(''id'', f.id, ''behind'', e.behind,');
  -- Messages send someone TeamUp is behind to the app to cancel.
  perform pg_temp.edit('public.queue_first_practice_messages()', 'public.teamup_cancel_url(r.id)',
    'case when public.teamup_mode(r.user_id) <> ''behind'' then public.teamup_cancel_url(r.id) end');
  perform pg_temp.edit('public.queue_practice_reminders()',
    'case when public.teamup_cancel_url(r.id) is not null then ''Cancel it in TeamUp, where you signed up.''',
    'case when public.teamup_cancel_url(r.id) is not null and public.teamup_mode(r.user_id) = ''behind'''
      || E'\n             then ''Cancel your spot so someone else can play.''\n'
      || E'           when public.teamup_cancel_url(r.id) is not null\n'
      || '             then ''Cancel it in TeamUp, where you signed up.''');
  -- People who sign up here with TeamUp behind them can be asked and invited here.
  perform pg_temp.edit('public.queue_goalie_calls()', 'public.teamup_url_for(f.id) is null',
    'public.teamup_mode(f.id) <> ''teamup''');
  perform pg_temp.edit('public.coach_invite(uuid, text)', 'public.teamup_url_for(p.id) is not null',
    'public.teamup_mode(p.id) = ''teamup''');
  perform pg_temp.edit('public.coach_invite_new_player(uuid, uuid)',
    '''Sign up here: '' || public.teamup_url_for(p_user)',
    '''Sign up here: '' || case when public.teamup_mode(p_user) = ''teamup''
          then public.teamup_url_for(p_user) end');
  -- Signups back here means back here: TeamUp isn't behind them again the next time.
  perform pg_temp.edit('public.coach_set_teamup_signups(boolean, text)',
    'set teamup_signups_at = null, teamup_signups_by = null where',
    'set teamup_signups_at = null, teamup_signups_by = null, teamup_behind = false where');
  -- For Setup: spots TeamUp has too, and practices whose limits differ while some sign up here.
  perform pg_temp.edit('public.coach_teamup_signups()', '|| jsonb_build_object(''here'',',
    '|| jsonb_build_object(''there'', (select count(*) from public.signups s join public.practices p
        on p.id = s.practice_id where not p.cancelled and p.starts_at > now() and s.from_teamup
          and s.status = ''confirmed''))
    || jsonb_build_object(''here'',');
  perform pg_temp.edit('public.coach_teamup_copy()', '''waits_hidden'', c.on_at is not null',
    '''limits'', coalesce((select jsonb_agg(jsonb_build_object(''id'', pr.id, ''title'', pr.title,
        ''starts_at'', pr.starts_at, ''role'', e.role, ''here'', v.cap, ''there'', e.max_spots)
        order by pr.starts_at, e.role)
      from public.practices pr join teamup.events e on e.practice_id = pr.id and not e.cancelled
        and e.off_since is null
      cross join lateral (select case e.role when ''goalie'' then pr.goalie_cap else pr.field_cap end as cap) v
      where c.on_at is not null and not pr.cancelled and pr.starts_at > now() and e.max_spots <> v.cap
        and exists (select 1 from public.settings st where st.teamup_signups_at is not null and (st.teamup_behind
          or exists (select 1 from public.teamup_exceptions x where x.behind)))), ''[]''::jsonb),
    ''waits_hidden'', c.on_at is not null');
  -- A copy that began before TeamUp answered doesn't undo the answer. The next one settles it. TeamUp can use a
  -- signup's number again, so only the newest answer about one counts.
  perform pg_temp.edit('teamup.copy_save(timestamptz, timestamptz, boolean)',
    E'  insert into teamup.events as t (id, class_type,',
    E'  delete from pg_temp.copied_attendances n\n    using (select distinct on (k.attendance) k.attendance, k.wants\n'
      || E'      from teamup.asks k where k.answer = ''done'' and\n'
      || E'        k.answered_at >= cp.tried_at - interval ''2 minutes''\n'
      || E'      order by k.attendance, k.answered_at desc) k\n'
      || E'    where k.attendance = n.id and case k.wants when ''out'' then n.status = ''registered''\n'
      || E'      else n.status not in (''registered'', ''attended'', ''waitlisted'') end;\n\n'
      || E'  insert into teamup.events as t (id, class_type,');
  perform pg_temp.edit('teamup.copy_save(timestamptz, timestamptz, boolean)',
    E'  delete from pg_temp.missing m\n    where exists (',
    E'  delete from pg_temp.missing m\n'
      || E'    where exists (select 1 from teamup.asks k join teamup.attendances a on a.teamup_id = k.attendance\n'
      || E'      where a.id = m.id and k.wants = ''in'' and k.answer = ''done''\n'
      || E'        and k.answered_at >= cp.tried_at - interval ''2 minutes'')\n    or exists (');
  perform pg_temp.edit('teamup.apply_spots(uuid, uuid)', 'when teamup.copying() then ''self''',
    'when teamup.copying() or current_setting(''teamup.by_player'', true) = ''on'' then ''self''');
  perform pg_temp.edit('teamup.apply_spots(uuid, uuid)', 'late_cancel = teamup.copying() and exists',
    'late_cancel = (teamup.copying() or coalesce(current_setting(''teamup.by_player'', true), '''') = ''on'')
          and exists');
  perform pg_temp.edit('public.join_problem(uuid, uuid)', 'To book more, buy a membership on your Account page.''',
    'To book more, buy a membership ''
        || case when public.teamup_mode(p_user) = ''behind'' then ''in TeamUp.'' else ''on your Account page.'' end');
  -- For Setup: what TeamUp never clearly answered or turned down in the last day. Full and "pay there" aren't problems.
  perform pg_temp.edit('public.coach_teamup_signups()', '|| jsonb_build_object(''there'',',
    '|| jsonb_build_object(''asks'', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), ''[]'') from (
      select btrim(f.first_name || '' '' || f.last_name) as name, k.practice_id as id, pr.title, pr.starts_at, k.wants,
        k.asked_at as at, coalesce(k.why, ''unsure'') as why
      from teamup.asks k join public.profiles f on f.id = k.user_id join public.practices pr on pr.id = k.practice_id
      where k.asked_at > now() - interval ''24 hours'' and (k.answer = ''unsure''
        or (k.answer is null and k.asked_at < clock_timestamp() - interval ''90 seconds'')
        or (k.answer = ''no'' and (k.why in (''refused'', ''not_ready'', ''still_there'', ''busy'', ''other_account'')
          -- While only named players try it, also when TeamUp isn''t taking signups.
          or (k.why = ''closed'' and not (select st.teamup_behind from public.settings st where st.id = 1))))
        or (k.answer = ''done'' and k.why = ''not_here'' and exists (select 1 from teamup.attendances a
            where a.teamup_id = k.attendance and a.status = ''registered'')
          and not exists (select 1 from public.signups s where s.practice_id = k.practice_id
            and s.user_id = k.user_id and s.status = ''confirmed'')))
      order by k.asked_at desc limit 20) x))
    || jsonb_build_object(''copying'', teamup.copying())
    || jsonb_build_object(''there'',');
  perform pg_temp.edit('teamup.copy_save(timestamptz, timestamptz, boolean)',
    'update teamup.copy set worked_at = clock_timestamp(), ended_at',
    'update teamup.copy set read_from = tried_at, worked_at = clock_timestamp(), ended_at');
end;
$do$;

revoke all on function public.teamup_mode(uuid), public.my_teamup_mode(),
  teamup.look(uuid, text), teamup.new_ask(uuid, uuid, bigint, bigint, text, bigint),
  public.teamup_signup_start(uuid, uuid, text),
  public.teamup_cancel_start(uuid, uuid, boolean),
  public.teamup_ask_answered(uuid, text, bigint, boolean, text, text, boolean),
  public.coach_set_teamup_behind(boolean), public.coach_set_teamup_exception(uuid, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.teamup_mode(uuid), public.my_teamup_mode(),
  public.teamup_signup_start(uuid, uuid, text), public.teamup_cancel_start(uuid, uuid, boolean),
  public.teamup_ask_answered(uuid, text, bigint, boolean, text, text, boolean), public.coach_set_teamup_behind(boolean),
  public.coach_set_teamup_exception(uuid, boolean, boolean) to service_role;
grant execute on function public.my_teamup_mode(), public.coach_set_teamup_behind(boolean),
  public.coach_set_teamup_exception(uuid, boolean, boolean) to authenticated;
