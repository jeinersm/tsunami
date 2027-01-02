-- Fixes to the copy from TeamUp before anyone starts it (issue 483). It asks for a trial first, which changes nothing
-- and says what it would do. An answer that would take away many spots waits for a second one like it, or for an admin.
-- A spot the copy canceled comes back when TeamUp lists it again. People who share an email address in TeamUp, or have
-- none, stay separate people. The copy changes signups only, never memberships, packs or who may sign up.
-- Where a list can't settle something, nothing changes and Setup asks an admin: many spots or practices gone at once, a
-- practice that empties, and two records that may be one person. What already happened is never taken away.
create or replace function pg_temp.edit(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $edit$
declare source text := pg_get_functiondef(p_function);
begin
  if (length(source) - length(replace(source, p_old, ''))) <> length(p_old) then
    raise exception 'Expected this once in %: %', p_function, p_old;
  end if;
  execute replace(source, p_old, p_new);
end $edit$;

alter table teamup.copy
  add column trial_at timestamptz, add column trial jsonb, add column trial_done_at timestamptz,
  add column refused jsonb, add column doubt text[] not null default '{}',
  add column accepted text[] not null default '{}', add column accepted_at timestamptz,
  add column short_ok bigint[] not null default '{}', add column quiet boolean not null default false;
alter table teamup.attendances add column kept_at timestamptz;
comment on column teamup.attendances.kept_at is
  'A past signup that TeamUp''s list no longer has. It stays, and Setup lists it.';
comment on column teamup.copy.trial_at is
  'An admin asked what a copy would do. The next answer is only counted, never saved.';
comment on column teamup.copy.trial is
  'What the last trial found. People are ids, so a closed account leaves nothing here.';
comment on column teamup.copy.refused is 'Why the last answer wasn''t saved, when an admin can accept it.';
comment on column teamup.copy.doubt is
  'What the last refused answer would have taken away, hashed. The same few signups again are believed.';
comment on column teamup.copy.accepted is 'The ones an admin accepted, for the next hour.';
comment on column teamup.copy.short_ok is
  'The classes an admin accepted with fewer signups listed than TeamUp counts.';
comment on column teamup.copy.quiet is
  'Since copying was started, until everyone is up to date: nobody is offered a spot that opened weeks ago.';

alter table teamup.events add column cancelled_since timestamptz;
comment on column teamup.events.cancelled_since is
  'When the copy first saw it canceled. It counts once a second copy agrees.';

-- Every number TeamUp has for a person: someone can be there twice, and an admin can combine two.
create table teamup.customer_numbers (
  number bigint primary key,
  customer uuid not null references teamup.customers(id) on delete cascade
);
create index customer_numbers_customer_idx on teamup.customer_numbers (customer);
insert into teamup.customer_numbers (number, customer)
  select distinct on (teamup_id) teamup_id, id from teamup.customers where teamup_id is not null order by teamup_id, id;
-- What a person's signups are filed under: their email, or TeamUp's number when they have none of their own.
alter table teamup.customers add column filed_as text
  generated always as (coalesce(email, 'teamup:' || teamup_id::text)) stored;
create index customers_filed_as_idx on teamup.customers (filed_as);

-- Spots TeamUp canceled, by a copy or a report. Anyone else's cancellation of a TeamUp spot is meant to last.
create table teamup.cancelled_spots (
  signup_id uuid primary key references public.signups(id) on delete cascade,
  at timestamptz not null default now()
);
insert into teamup.cancelled_spots (signup_id)
  select s.id from public.signups s join public.practices pr on pr.id = s.practice_id
  join teamup.customers c on c.linked_user = s.user_id
  where s.from_teamup and s.status = 'cancelled' and s.cancel_reason = 'coach' and pr.starts_at > now()
    and not exists (select 1 from teamup.attendances a where a.email = c.email and a.practice_id = s.practice_id
      and a.status in ('registered', 'attended'))
  on conflict do nothing;
-- The places the copy took away in the last day, so a list that loses a few at a time still gets an admin's attention.
create table teamup.lost_spots (key text primary key, starts_at timestamptz not null, at timestamptz not null);
alter table teamup.lost_spots enable row level security;
revoke all on teamup.lost_spots from public, anon, authenticated;
alter table teamup.customer_numbers enable row level security;
alter table teamup.cancelled_spots enable row level security;
revoke all on teamup.customer_numbers, teamup.cancelled_spots from public, anon, authenticated;

-- Whether they, or an admin, canceled their TeamUp spot here after this signup was made.
create function teamup.gave_up(p_user uuid, p_practice uuid, p_registered timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.signups s
    where s.user_id = p_user and s.practice_id = p_practice and s.from_teamup and s.status = 'cancelled'
      and s.cancel_reason is distinct from 'practice_cancelled'
      and not exists (select 1 from teamup.cancelled_spots k where k.signup_id = s.id)
      and (p_registered is null or s.cancelled_at >= p_registered));
$$;

-- Two records by one name, or one address, where only one is in TeamUp's list: an admin says whether they're one
-- person ("TeamUp records that may be the same person"). Until then the other one keeps its spots.
create function teamup.unsure(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from teamup.customer_numbers n where n.customer = p_customer)
    and exists (select 1 from teamup.dupe_hints h
      join teamup.customer_numbers n on n.customer = case when h.a = p_customer then h.b else h.a end
      where p_customer in (h.a, h.b)
        and not exists (select 1 from teamup.not_same x where x.a = h.a and x.b = h.b));
$$;
-- Whoever signs in with an address two people there share could be either of them, so an admin connects the account.
create function teamup.shares_address(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.dupe_hints h where p_customer in (h.a, h.b)
    and h.reason = 'they use the same email address in TeamUp');
$$;
-- Whether TeamUp canceled the class these players, or these goalies, signed up for.
create function teamup.class_off(p_practice uuid, p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.events e where e.practice_id = p_practice and e.role = p_role and e.cancelled)
    and not exists (select 1 from teamup.events e where e.practice_id = p_practice and e.role = p_role
      and not e.cancelled);
$$;
-- How long a canceled class waits, in case it is being replaced. Close to the start, a second copy is enough.
create function teamup.cancel_wait(p_starts timestamptz) returns interval
language sql stable set search_path = '' as $$
  select case when p_starts < now() + interval '3 hours' then interval '0' else interval '20 minutes' end;
$$;
create function teamup.same_name(p_customer uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.customers c, unnest(c.other_names || c.name) o
    where c.id = p_customer and teamup.norm_name(p_name) <> '' and teamup.norm_name(o) = teamup.norm_name(p_name));
$$;
select pg_temp.edit('teamup.auto_link()', 'and not c.no_auto_link',
  'and not c.no_auto_link and not teamup.shares_address(c.id)');
select pg_temp.edit('teamup.on_auth_user()', 'and not no_auto_link)',
  'and not no_auto_link) and not teamup.shares_address(cid)');
select pg_temp.edit('teamup.cancelled_here(uuid,uuid)', 's.status = ''cancelled'' and not s.late_cancel from',
  's.status = ''cancelled'' and not s.late_cancel
      and not exists (select 1 from teamup.cancelled_spots k where k.signup_id = s.id) from');

-- Everyone TeamUp has who isn't counted by a spot here.
create or replace function teamup.reserved(p_practice uuid, p_role text) returns integer
language sql stable security definer set search_path to 'public', 'teamup' as $$
  select count(*)::int from teamup.attendances a left join teamup.customers c on c.filed_as = a.email
  where a.practice_id = p_practice and a.role = p_role and a.status in ('registered', 'attended')
    and not exists (select 1 from public.signups s where s.user_id = c.linked_user and s.practice_id = a.practice_id
      and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
    and not teamup.gave_up(c.linked_user, a.practice_id, a.registered_at);
$$;

-- The practice here for one of TeamUp's: the nearest within 90 minutes that no other class there already has.
create function teamup.free_practice(p_event bigint) returns uuid
language sql stable security definer set search_path = '' as $$
  select pr.id from teamup.events v
  join public.practices pr on not pr.cancelled and pr.kind <> 'event'
    and pr.kind::text = teamup.class_kind(v.class_type)
  cross join lateral (select exists (select 1 from teamup.practice_times was
    where was.practice_id = pr.id and was.starts_at = v.starts_at) as same) was
  where v.id = p_event and (was.same or (
      pr.starts_at between v.starts_at - interval '90 minutes' and v.starts_at + interval '90 minutes'
      and (pr.starts_at at time zone 'America/Los_Angeles')::date
        = (v.starts_at at time zone 'America/Los_Angeles')::date))
    and not exists (select 1 from teamup.events o where o.practice_id = pr.id and o.id <> v.id and o.role = v.role
      and not o.cancelled)
  order by was.same desc, abs(extract(epoch from pr.starts_at - v.starts_at)), pr.id limit 1;
$$;

select pg_temp.edit('teamup.missing_sessions()',
  'and teamup.practice_for(v.class_type, v.starts_at) is null', 'and teamup.free_practice(v.id) is null');

-- A report's rows are matched by their time and name. The copy matches its own by TeamUp's number for the class.
select pg_temp.edit('teamup.match_registrations()', 'from teamup.attendances a where a.starts_at is not null',
  'from teamup.attendances a where a.starts_at is not null and a.event_id is null');
select pg_temp.edit('teamup.match_registrations()', 'where a.starts_at = f.starts_at and f.kind',
  'where a.event_id is null and a.starts_at = f.starts_at and f.kind');
select pg_temp.edit('teamup.drop_bad_emails()', $q$delete from teamup.attendances where email !~ '^[^@\s]+@$q$,
  $q$delete from teamup.attendances where email !~ '^teamup:' and email !~ '^[^@\s]+@$q$);

-- Combining two records keeps both numbers, and files everything under what the combined one goes by.
select pg_temp.edit('teamup.merge(uuid,uuid)', 'delete from teamup.customers where id = d.id;',
  'update teamup.customer_numbers set customer = k.id where customer = d.id;
  delete from teamup.customers where id = d.id;');
select pg_temp.edit('teamup.merge(uuid,uuid)', 'email = coalesce(email, d.email),',
  'email = coalesce(email, d.email), teamup_id = coalesce(teamup_id, d.teamup_id),');
select pg_temp.edit('teamup.merge(uuid,uuid)',
  '  -- The combined record is linked to an account, so it holds no question',
  '  update teamup.attendances a set email = c.filed_as from teamup.customers c
    where c.id = k.id and a.email in (k.filed_as, d.filed_as) and a.email <> c.filed_as;
  delete from teamup.waits w using teamup.waits o, teamup.customers c where c.id = k.id and o.event_id = w.event_id
    and w.email in (k.filed_as, d.filed_as) and o.email in (k.filed_as, d.filed_as) and w.email <> o.email
    and w.email <> c.filed_as and (o.email = c.filed_as or o.email < w.email);
  update teamup.waits w set email = c.filed_as from teamup.customers c
    where c.id = k.id and w.email in (k.filed_as, d.filed_as) and w.email <> c.filed_as;

  -- The combined record is linked to an account, so it holds no question');

-- Someone who had no address is filed under TeamUp's number until they have one.
select pg_temp.edit('teamup.set_email(uuid,text)',
  'update teamup.customers set email = em, updated_at = now() where id = c.id;',
  'update teamup.customers set email = em, updated_at = now() where id = c.id;
  update teamup.attendances set email = em where email = c.filed_as;
  update teamup.waits set email = em where email = c.filed_as;');

-- Everything that reads a person's practices by their address finds the ones filed under a number too.
do $filed$
declare f record; def text; new text; n int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname in ('public', 'teamup') and p.prokind = 'f'
      and (p.prosrc like '%teamup.attendances%' or p.prosrc like '%history_parts(%')
  loop
    def := pg_get_functiondef(f.oid);
    new := replace(replace(replace(replace(replace(replace(def, 'c.email = a.email', 'c.filed_as = a.email'),
      'a.email = c.email', 'a.email = c.filed_as'), 'lower(c.email) = lower(a.email)', 'c.filed_as = a.email'),
      'array_agg(c.email)', 'array_agg(c.filed_as)'),
      'case when c.email is null then ''{}''::text[] else array[c.email] end', 'array[c.filed_as]'),
      'a.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)',
      'a.email in (select c.filed_as from teamup.customers c where c.linked_user = p_user)');
    if position('array_agg(c.filed_as)' in new) > 0 then
      new := replace(new, 'and c.email is not null), ''{}'')', 'and c.filed_as is not null), ''{}'')');
    end if;
    if f.proname = 'coach_teamup_merge' then
      new := replace(replace(new, 'email = ca.email', 'email = ca.filed_as'),
        'email = cb.email', 'email = cb.filed_as');
    end if;
    continue when new = def;
    execute new;
    n := n + 1;
  end loop;
  if n < 18 then raise exception 'Expected at least 18 of these, found %', n; end if;
end $filed$;

-- A report never files a copied practice again by its address, which two people can share. Past ones stay, and the
-- report adds only the people the copy didn't have.
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)',
  'where a.teamup_id is null or not teamup.copying() or not exists (
          select 1 from teamup.copy k where a.starts_at between k.covers_from and k.covers_to);',
  'where a.teamup_id is null or a.starts_at > now() and (not teamup.copying() or not exists (
          select 1 from teamup.copy k where a.starts_at between k.covers_from and k.covers_to));');
select pg_temp.edit('teamup.skip_copied()', '  return new;',
  '  if new.teamup_id is null and new.starts_at <= now() and exists (select 1 from teamup.attendances o
    where o.starts_at = new.starts_at and o.teamup_id is not null and (o.email = new.email
      or teamup.norm_name(o.customer_name) = teamup.norm_name(new.customer_name) and new.customer_name <> '''')) then
    return null;
  end if;
  return new;');

create function teamup.addresses(p_customer uuid, p_more text) returns setof text
language sql stable security definer set search_path = '' as $$
  select teamup.norm_email(c.email) from teamup.customers c where c.id = p_customer and c.email is not null
  union select substr(a.key, 7) from teamup.aliases a where a.customer = p_customer and a.key like 'email:%'
  union select teamup.norm_email(p_more) where teamup.norm_email(p_more) is not null;
$$;
do $close$
declare fn regprocedure; def text;
begin
  select p.oid into strict fn from pg_proc p where p.prosrc like '%delete from teamup.waits where email = c.email;%';
  def := pg_get_functiondef(fn);
  def := replace(def, 'if c.email is not null then
      delete from teamup.attendances where email = c.email;
      delete from teamup.waits where email = c.email;',
    'delete from teamup.attendances where email = c.filed_as;
    delete from teamup.waits where email = c.filed_as;
    if c.email is not null then');
  -- An address can be someone else's later, so their names and TeamUp's numbers for them are remembered too.
  def := replace(def, '    delete from teamup.attendances where email = c.filed_as;',
    '    insert into teamup.closed_people (hash)
    select teamup.closed_hash(h) from (
      select ''teamup:'' || n.number as h from teamup.customer_numbers n where n.customer = c.id
      union select ''names|'' || e.em from teamup.addresses(c.id, pf.email) e(em)
      union select ''name|'' || teamup.norm_name(n) || ''|'' || e.em from teamup.addresses(c.id, pf.email) e(em),
        unnest(c.other_names || array[c.name, pf.first_name || '' '' || pf.last_name]) n) x
    on conflict do nothing;
    delete from teamup.attendances where email = c.filed_as;');
  if def not like '%waits where email = c.filed_as%' or def not like '%teamup.addresses(c.id%' then
    raise exception 'closing an account reads differently now';
  end if;
  execute def;
end $close$;

select pg_temp.edit('public.teamup_practices()', 'c.email = x.email', 'c.filed_as = x.email');
-- While the copy runs, TeamUp would still hold a spot that was only canceled here.
select pg_temp.edit('public.teamup_cancel_url(uuid)', 'st.teamup_signups_at is not null',
  '(st.teamup_signups_at is not null or teamup.copying())');
select pg_temp.edit('public.practice_to_push()', 'If you paid for it, that comes back in full.',
  'If you paid for it in this app, that comes back in full.');

-- One person's spots here follow what TeamUp has. Part of teamup.apply, and all the copy does.
create function teamup.apply_spots(p_customer uuid, p_user uuid, out made int, out gone int)
language plpgsql security definer set search_path to 'public', 'teamup' as $$
declare c teamup.customers; a record; s record; spot uuid;
  -- A first copy frees and fills spots that changed weeks ago, so nobody hears about it.
  quiet boolean := coalesce(current_setting('teamup.quiet', true), '') = 'on';
begin
  made := 0; gone := 0;
  select * into c from teamup.customers where id = p_customer;
  -- Future registrations become signups here (they already held the spot). Paid or covered in TeamUp.
  for a in
    select distinct on (x.practice_id) x.*, pr.kind
        from teamup.attendances x join public.practices pr on pr.id = x.practice_id
    where x.email = c.filed_as and x.status in ('registered', 'attended') and pr.starts_at > now() and not pr.cancelled
    order by x.practice_id, x.id
  loop
    update public.signups s2 set role = a.role
      where s2.practice_id = a.practice_id and s2.user_id = p_user and s2.from_teamup
        and s2.paid_via = 'teamup' and s2.status = 'confirmed' and s2.role <> a.role
        and not exists (select 1 from teamup.attendances x where x.email = c.filed_as and x.role = s2.role
          and x.practice_id = a.practice_id and x.status in ('registered', 'attended'));
    if found and not quiet then perform public.promote_waitlist(a.practice_id); end if;
    continue when teamup.gave_up(p_user, a.practice_id, a.registered_at);
    -- On the waitlist here, or holding a spot they never paid for: the one in TeamUp takes its place.
    update public.signups s2 set status = 'confirmed', role = a.role, paid_via = 'teamup', amount_cents = 0,
        from_teamup = true, hold_expires_at = null, promoted_at = null
      where s2.practice_id = a.practice_id and s2.user_id = p_user and s2.status = 'waitlist';
    if found then made := made + 1; end if;
    update public.signups s2 set status = 'cancelled', cancelled_at = now(), hold_expires_at = null,
        cancel_reason = 'withdrew'
      where s2.practice_id = a.practice_id and s2.user_id = p_user and s2.status = 'pending'
        and not coalesce(s2.hold_expires_at > now(), false);
    continue when exists (select 1 from public.signups s2 where s2.practice_id = a.practice_id and s2.user_id = p_user
      and s2.status <> 'cancelled');
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, from_teamup)
    values (a.practice_id, p_user, a.role, 'confirmed', 'teamup', 0, true);
    made := made + 1;
  end loop;
  -- Registrations cancelled in TeamUp since the last import: cancel their signups here and offer the spot.
  for s in
    select s2.id, s2.practice_id, teamup.copying() and teamup.class_off(s2.practice_id, s2.role) as off,
      pr.cancelled as all_off
    from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where not teamup.unsure(c.id) and s2.user_id = p_user
        and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed'
        and pr.starts_at > now()
      and not exists (select 1 from teamup.attendances x where x.email = c.filed_as and x.practice_id = s2.practice_id
                      and x.status in ('registered', 'attended'))
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null,
        cancel_reason = case when not teamup.copying() then 'coach'
          when s.off then 'practice_cancelled' else 'self' end,
        late_cancel = teamup.copying() and exists (select 1 from teamup.attendances x
          where x.email = c.filed_as and x.practice_id = s.practice_id and x.status = 'late cancelled')
    where id = s.id;
    insert into teamup.cancelled_spots (signup_id) values (s.id) on conflict (signup_id) do nothing;
    -- The rest of the practice is still on, so nothing else tells them.
    if s.off and not s.all_off and not quiet then
      perform practice_scheduling.queue_practice_push(p_user, 'practice_cancelled',
        'Canceled: ' || public.session_label(s.practice_id),
        'TeamUp canceled the class you signed up for, so you don''t have a spot anymore.',
        '/#practice-' || s.practice_id, s.practice_id);
    end if;
    if not quiet then perform public.promote_waitlist(s.practice_id); end if;
    gone := gone + 1;
  end loop;

  if teamup.copying() then
    for s in
      select s2.id, s2.no_show, x.status as said from public.signups s2
      join public.practices pr on pr.id = s2.practice_id and not pr.cancelled
      join lateral (select y.status from teamup.attendances y where y.email = c.filed_as
        and y.practice_id = pr.id and y.teamup_id is not null
        order by y.status = 'late cancelled', y.teamup_id desc limit 1) x on true
      where s2.user_id = p_user and s2.from_teamup and s2.paid_via = 'teamup'
        and s2.status = 'confirmed'
        and s2.checked_in_at is null
        and pr.starts_at between (select covers_from from teamup.copy) and now()
        and not exists (select 1 from public.attendance_checks k where k.practice_id = pr.id)
    loop
      if s.said = 'late cancelled' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'self',
          late_cancel = true, no_show = false where id = s.id;
        insert into teamup.cancelled_spots (signup_id) values (s.id) on conflict (signup_id) do nothing;
      elsif s.no_show <> (s.said = 'no show') then
        update public.signups set no_show = not s.no_show where id = s.id;
      end if;
    end loop;
  end if;
end;
$$;

do $apply$
declare def text := pg_get_functiondef('teamup.apply(uuid,uuid)'::regprocedure); a int; b int;
begin
  a := strpos(def, '  -- Future registrations become signups here');
  b := strpos(def, '  e := e || jsonb_build_object(''signups_made'', n,');
  if a = 0 or b < a then raise exception 'teamup.apply reads differently now'; end if;
  def := left(def, a - 1) || '  select x.made, x.gone into n, gone from teamup.apply_spots(c.id, p_user) x;' || chr(10)
    || substr(def, b);
  def := replace(def, 'a record; s record; n int', 'n int');
  execute def;
end $apply$;

-- Saves one answer, whole. Called only by teamup_copy_apply, which has loaded it into copied_events and
-- copied_attendances, and which undoes everything here when this raises: TU001 ends a trial, TU002 refuses an answer.
create function teamup.copy_save(p_from timestamptz, p_to timestamptz, p_trial boolean) returns jsonb
language plpgsql security definer set search_path to 'public', 'teamup' as $_$
declare cp teamup.copy; began timestamptz := clock_timestamp(); first_time boolean; r record; p uuid; cid uuid; em text;
  told int; listed int; short bigint[]; lost text[]; fresh text[]; before text[]; total int; n_email int;
  n_all int; changed text[] := '{}'; more text[]; done int := 0; saw jsonb; off uuid[] := '{}'; off_keys text[];
  big boolean; empty boolean; ok text[]; came uuid[] := '{}'; quiet_now boolean; why text;
begin
  select * into cp from teamup.copy;
  first_time := cp.covers_from is null;
  ok := case when cp.accepted_at > clock_timestamp() - interval '1 hour' then cp.accepted else '{}' end;
  -- People are their record here rather than their address, which can change below.
  create temp table if not exists had_signups (id bigint, who text, customer uuid, starts_at timestamptz,
    practice uuid, role text, title text) on commit drop;
  create temp table if not exists had_spots (id uuid, who text, customer uuid, starts_at timestamptz, practice uuid,
    role text, filed_as text, waiting boolean) on commit drop;
  create temp table if not exists lost_now (key text primary key, customer uuid, practice uuid, starts_at timestamptz,
    title text) on commit drop;
  truncate pg_temp.had_signups, pg_temp.had_spots, pg_temp.lost_now;
  insert into pg_temp.had_signups
    select a.id, coalesce(c.id::text, a.email), c.id, a.starts_at, pr.id, a.role, a.class_type
    from teamup.attendances a left join teamup.customers c on c.filed_as = a.email
    left join public.practices pr on pr.id = a.practice_id and not pr.cancelled
    where a.status in ('registered', 'attended') and a.starts_at > now() and a.starts_at <= p_to;
  insert into pg_temp.had_spots
    select s.id, c.id::text, c.id, pr.starts_at, pr.id, s.role, c.filed_as, c.copy_changed_at is not null
    from public.signups s join public.practices pr on pr.id = s.practice_id
    join teamup.customers c on c.linked_user = s.user_id
    where s.from_teamup and s.paid_via = 'teamup' and s.status = 'confirmed' and not pr.cancelled
      and pr.starts_at > now() and pr.starts_at <= p_to;
  total := (select count(distinct (h.who, coalesce(h.practice::text, h.starts_at::text))) from (
    select who, practice, starts_at from pg_temp.had_signups
    union all select who, practice, starts_at from pg_temp.had_spots) h);

  -- What can't be a whole answer. Accepting one of these wouldn't help, so it is only asked for again.
  if exists (select 1 from pg_temp.copied_attendances a
             where not exists (select 1 from pg_temp.copied_events e where e.id = a.event)) then
    raise exception 'TeamUp listed a signup for a practice it did not list.';
  end if;
  if not exists (select 1 from pg_temp.copied_events e where teamup.class_kind(e.class_type) <> 'event')
     and (total > 0 or exists (select 1 from pg_temp.had_spots)
       or exists (select 1 from public.practices pr where not pr.cancelled and pr.kind <> 'event'
         and pr.starts_at > now() and pr.starts_at <= p_to)) then
    raise exception 'TeamUp listed no practices, so nothing was changed.';
  end if;
  select count(*) filter (where teamup.norm_email(a.email) is null), count(*) into n_email, n_all
    from pg_temp.copied_attendances a;
  if n_all >= 4 and n_email * 2 > n_all then
    raise exception 'TeamUp left out the email address of % of % people, so nothing was changed.', n_email, n_all;
  end if;
  -- TeamUp counts each practice's signups too. The two lists are read moments apart, so they can differ a little.
  select coalesce(sum(x.taken), 0), coalesce(sum(x.here), 0),
      coalesce(array_agg(x.id order by x.id) filter (where x.taken - x.here >= 3 and x.here * 2 < x.taken
        and x.starts_at > now()), '{}')
    into told, listed, short
    from (select e.id, e.starts_at, coalesce(e.taken, 0) as taken, (select count(*) from pg_temp.copied_attendances a
            where a.event = e.id and a.status in ('registered', 'attended')) as here
          from pg_temp.copied_events e where not e.cancelled) x;

  -- A class newly canceled there stays as it was for a while. Often it's replaced by another one.
  update pg_temp.copied_events n set held = true, cancelled = false from teamup.events t
    where t.id = n.id and n.cancelled and not t.cancelled and t.practice_id is not null and t.starts_at > now()
      and not p_trial and coalesce(t.cancelled_since, began) >= began - teamup.cancel_wait(t.starts_at);
  delete from pg_temp.copied_attendances a using pg_temp.copied_events e
    where e.id = a.event and (e.held or (e.cancelled and a.status in ('registered', 'waitlisted')));

  insert into teamup.events as t (id, class_type, starts_at, ends_at, venue, cancelled, max_spots, taken, waiting, url,
      role, cancelled_since)
    select e.id, coalesce(e.class_type, ''), e.starts_at, e.ends_at, e.venue, e.cancelled,
      nullif(e.max_spots, 0), coalesce(e.taken, 0), coalesce(e.waiting, 0),
      case when e.url ~ '^https://([a-z0-9-]+\.)*goteamup\.com/[^[:space:]]*$' then e.url end,
      case when e.class_type ilike '%goalie%' then 'goalie' else 'field' end,
      case when e.cancelled or e.held then began end
    from pg_temp.copied_events e
  on conflict (id) do update set class_type = excluded.class_type, starts_at = excluded.starts_at,
    ends_at = excluded.ends_at, venue = excluded.venue, cancelled = excluded.cancelled, max_spots = excluded.max_spots,
    taken = excluded.taken, waiting = excluded.waiting, url = excluded.url, role = excluded.role,
    cancelled_since = case when excluded.cancelled_since is not null
      then coalesce(t.cancelled_since, excluded.cancelled_since) end,
    cancelled_here_at = case when excluded.cancelled then t.cancelled_here_at end;
  delete from teamup.events e where e.starts_at between p_from and p_to
    and not exists (select 1 from pg_temp.copied_events n where n.id = e.id);

  -- Spots change below at any practice still to come, and their waitlists move up.
  perform teamup.lock_practices();

  -- Which practice here each class is. One class there for field players, and one for goalies, to a practice; the
  -- nearest wins and Setup lists the other. A match stays when either side moves the practice.
  -- One canceled here stays matched to what was canceled, so it isn't added again, unless another one took its place.
  update teamup.events e set practice_id = null
    from (select v.id, row_number() over (partition by v.practice_id, v.role
            order by abs(extract(epoch from v.starts_at - pr.starts_at)), v.id) as place
          from teamup.events v join public.practices pr on pr.id = v.practice_id where not v.cancelled) x
    where x.id = e.id and x.place > 1;
  for r in
    select v.id, v.class_type, v.starts_at, v.matched_at, v.cancelled, v.practice_id,
      pr.id is not null and not pr.cancelled as stands
    from teamup.events v left join public.practices pr on pr.id = v.practice_id
    where v.starts_at between p_from and p_to and (not v.cancelled or v.practice_id is null)
      and teamup.class_kind(v.class_type) <> 'event'
    order by v.cancelled, (pr.id is not null and not pr.cancelled) desc,
      (select min(abs(extract(epoch from q.starts_at - v.starts_at))) from public.practices q
        where not q.cancelled and q.kind::text = teamup.class_kind(v.class_type)) nulls last, v.starts_at, v.id
  loop
    if r.stands and r.starts_at <> r.matched_at then continue; end if;
    p := coalesce(teamup.free_practice(r.id), case when r.stands then r.practice_id
      else teamup.practice_for(r.class_type, r.starts_at, true) end);
    update teamup.events set practice_id = p, matched_at = starts_at where id = r.id and practice_id is distinct from p;
  end loop;
  update teamup.events set practice_id = null where practice_id is not null and teamup.class_kind(class_type) = 'event';

  -- A practice TeamUp canceled is canceled here too, once it has waited and no other class there took its place. If
  -- someone booked it here, an admin does it, so that their payment goes back (coach_teamup_copy lists it).
  for p in
    select e.practice_id from teamup.events e join public.practices pr on pr.id = e.practice_id
    where not pr.cancelled and pr.starts_at > now()
    group by e.practice_id having bool_and(e.cancelled) and bool_and(e.cancelled_here_at is null)
      and (p_trial or max(e.cancelled_since) < began - teamup.cancel_wait(min(pr.starts_at)))
  loop
    perform public.lock_to_settle(null, p);   -- so nobody books it here between this check and canceling it
    continue when exists (select 1 from public.signups s where s.practice_id = p and not s.from_teamup
      and s.status in ('pending', 'confirmed', 'waitlist'));
    off := off || p;
    perform practice_scheduling.cancel_practice_impl(p, null);
    update teamup.events set cancelled_here_at = now() where practice_id = p;
  end loop;

  -- Who each row is. TeamUp's own number for a person comes first, so a new email address there is still them. Two
  -- people there can share an address: it goes to the one whose name the record has, and anyone else gets a record of
  -- their own, which an admin can combine.
  for r in
    select x.* from (
      select distinct on (n.customer) n.customer, n.name, teamup.norm_email(n.email) as email
      from pg_temp.copied_attendances n where n.customer is not null
        and not exists (select 1 from teamup.customer_numbers k where k.number = n.customer)
      order by n.customer, n.id) x
    order by teamup.same_name(teamup.find_customer(x.email), x.name) desc, x.customer
  loop
    cid := null; p := null;
    continue when teamup.is_closed(null, 'teamup:' || r.customer);
    if r.email is not null and teamup.is_closed(r.email) then
      -- Theirs, unless it's someone else's by now. An account closed before names were remembered is taken as theirs.
      if not teamup.is_closed(null, 'names|' || r.email)
          or teamup.is_closed(null, 'name|' || teamup.norm_name(r.name) || '|' || r.email) then
        insert into teamup.closed_people (hash) values (teamup.closed_hash('teamup:' || r.customer))
          on conflict do nothing;
        continue;
      end if;
    elsif r.email is not null then
      cid := teamup.find_customer(r.email);
      if cid is null then
        cid := teamup.upsert_customer(jsonb_build_object('Email', r.email, 'Customer', coalesce(r.name, '')),
          'attendances');
      elsif not teamup.same_name(cid, r.name) and (
          exists (select 1 from teamup.customer_numbers k where k.customer = cid)
          or teamup.norm_name(r.name) <> '' and exists (select 1 from teamup.customers c
            where c.id = cid and teamup.norm_name(c.name) <> '')) then
        p := cid; cid := null;
      end if;
    else
      cid := teamup.no_email_owner(r.name);
      if exists (select 1 from teamup.customer_numbers k where k.customer = cid) then cid := null; end if;
    end if;
    if cid is null then
      insert into teamup.customers (fingerprint, name, teamup_id)
        values ('teamup:' || r.customer, coalesce(r.name, ''), r.customer)
        on conflict (fingerprint) do update set name = excluded.name returning id into cid;
      continue when cid is null;   -- they closed their account
    end if;
    insert into teamup.customer_numbers (number, customer) values (r.customer, cid);
    update teamup.customers set teamup_id = r.customer where id = cid and teamup_id is null;
    came := came || cid;
    if p is not null then
      insert into teamup.dupe_hints (a, b, reason)
        values (least(p, cid), greatest(p, cid), 'they use the same email address in TeamUp')
        on conflict (a, b) do update set reason = excluded.reason;
    end if;
  end loop;
  -- New in TeamUp's list, with the name of exactly one person who isn't in it: probably them with another address.
  insert into teamup.dupe_hints (a, b, reason)
    select least(x.id, x.other), greatest(x.id, x.other), 'TeamUp has this name with another email address'
    from (select c.id, min(o.id::text)::uuid as other from teamup.customers c
      join teamup.customers o on o.id <> c.id and teamup.norm_name(c.name) <> '' and teamup.same_name(o.id, c.name)
        and not exists (select 1 from teamup.customer_numbers k where k.customer = o.id)
      where c.id = any (came) group by c.id having count(*) = 1) x
    on conflict (a, b) do nothing;
  -- A new address in TeamUp is theirs too, so the account with it connects and a later report finds them.
  insert into teamup.aliases (key, customer)
    select distinct on (n.email) 'email:' || teamup.norm_email(n.email), c.id from pg_temp.copied_attendances n
    join teamup.customer_numbers k on k.number = n.customer join teamup.customers c on c.id = k.customer
    where c.email is not null and teamup.norm_email(n.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      and not teamup.is_closed(n.email) and teamup.find_customer(n.email) is null
    order by n.email, c.id on conflict (key) do nothing;
  -- Someone who had no address in TeamUp and has one now, unless it is another person's.
  for r in
    select distinct on (c.id) c.id, teamup.norm_email(n.email) as email from pg_temp.copied_attendances n
    join teamup.customer_numbers k on k.number = n.customer join teamup.customers c on c.id = k.customer
    where c.email is null and teamup.norm_email(n.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      and not teamup.is_closed(n.email) and teamup.find_customer(n.email) is null
    order by c.id, n.id
  loop
    if teamup.find_customer(r.email) is null then perform teamup.set_email(r.id, r.email); end if;
  end loop;
  update pg_temp.copied_attendances n set who = coalesce(
    (select c.filed_as from teamup.customer_numbers k join teamup.customers c on c.id = k.customer
      where k.number = n.customer),
    case when n.customer is null then teamup.resolve_email(n.email) end,
    'teamup:' || coalesce(n.customer::text, 'signup:' || n.id)) where true;

  -- Signups: only the ones that changed are written.
  for r in
    select n.*, e.starts_at, e.class_type, e.venue, a.id as had, a.status as was, a.email as was_email
    from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
    left join teamup.attendances a on a.teamup_id = n.id
    where n.status <> 'waitlisted' and (a.id is null or (a.status, a.event_id, a.starts_at, a.membership, a.class_type)
        is distinct from (n.status, n.event, e.starts_at, n.membership, e.class_type) or a.email <> n.who)
    order by n.id
  loop
    em := r.who;
    if r.had is null then
      insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership,
          booking_source, status, teamup_id, event_id, registered_at, here_at, here_by)
        select em, r.name, r.starts_at, r.class_type, r.venue,
          case when r.membership is not null then 'Membership' end, r.membership, r.source, r.status, r.id, r.event,
          -- New since the last copy, and not one a report had already.
          case when r.status = 'registered' and not first_time and not exists (select 1 from teamup.attendances o
            where o.email = em and o.starts_at = r.starts_at and o.teamup_id is null
              and o.status = 'registered') then now() end, h.here_at, h.here_by
        from (select 1) one left join lateral (select o.here_at, o.here_by from teamup.attendances o
          where o.email = em and o.starts_at = r.starts_at and o.here_at is not null limit 1) h on true;
    else
      update teamup.attendances set status = r.status, event_id = r.event, starts_at = r.starts_at,
        class_type = r.class_type, venue = r.venue, membership = r.membership,
        booking_method = case when r.membership is not null then 'Membership' end, email = em,
        customer_name = case when r.was_email <> em then r.name else customer_name end, kept_at = null,
        registered_at = case when r.status = 'registered' and (r.was <> 'registered' or r.was_email <> em) then now()
          else registered_at end
        where id = r.had;
    end if;
    changed := changed || em || r.was_email;
  end loop;
  -- What TeamUp no longer has, and the report rows these dates now replace. What already happened stays, unless the
  -- same person's copied signup for it takes its place.
  with d as (
    delete from teamup.attendances a where a.starts_at between p_from and p_to
      and not exists (select 1 from pg_temp.copied_events e where e.id = a.event_id and e.held)
      and (a.teamup_id is null or not exists (select 1 from pg_temp.copied_attendances n
        where n.id = a.teamup_id and n.status <> 'waitlisted'))
      and (a.starts_at > now() or exists (select 1 from pg_temp.copied_attendances n
        join teamup.events e on e.id = n.event where n.who = a.email and n.status <> 'waitlisted'
          and (e.starts_at = a.starts_at or e.practice_id = a.practice_id)))
    returning a.email
  ) select changed || coalesce(array_agg(email), '{}') into changed from d;
  update teamup.attendances a set kept_at = coalesce(a.kept_at, now()) where a.starts_at between p_from and now()
    and a.kept_at is null and not exists (select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id);
  update teamup.attendances a set kept_at = null where a.kept_at is not null
    and exists (select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id);
  delete from teamup.waits where true;
  insert into teamup.waits (event_id, email, place)
    select distinct on (n.event, n.who) n.event, n.who, n.place from pg_temp.copied_attendances n
    where n.status = 'waitlisted' and not teamup.is_closed(n.who)
    order by n.event, n.who, n.place;
  with m as (
    update teamup.attendances a set practice_id = e.practice, role = e.role
    from (select v.id, v.role, pr.id as practice from teamup.events v
          left join public.practices pr on pr.id = v.practice_id and not pr.cancelled) e
    where e.id = a.event_id and (a.practice_id, a.role) is distinct from (e.practice, e.role)
    returning a.email
  ) select array_agg(email) into more from m;
  changed := changed || coalesce(more, '{}');

  -- Who would lose a place they had, apart from at a class TeamUp canceled, or after a late cancel there. A signup only
  -- counts as kept if it still has its practice. Ones an earlier copy settled, still waiting for their turn below, and
  -- ones an admin is asked about, aren't lost.
  update pg_temp.had_signups h set who = c.id::text, customer = c.id from teamup.customers c
    where h.customer is null and c.filed_as = h.who;
  insert into pg_temp.lost_now
    select distinct on (x.key) x.key, x.customer, x.practice, x.starts_at, x.title from (
      select md5(h.who || '|' || coalesce(h.practice::text, extract(epoch from h.starts_at)::text)) as key, h.customer,
        h.practice, h.starts_at, h.title
      from pg_temp.had_signups h where not teamup.class_off(h.practice, h.role) and not exists (
        select 1 from teamup.attendances a left join teamup.customers c on c.filed_as = a.email
        where (a.id = h.id or coalesce(c.id::text, a.email) = h.who
            and (a.starts_at = h.starts_at or a.practice_id = h.practice))
          and a.status in ('registered', 'attended', 'late cancelled')
          and (h.practice is null or a.practice_id is not null))
      union all
      select md5(h.who || '|' || h.practice), h.customer, h.practice, h.starts_at, null
      from pg_temp.had_spots h where not h.waiting and not teamup.class_off(h.practice, h.role) and not exists (
        select 1 from teamup.attendances a where a.email = (select c.filed_as from teamup.customers c
            where c.id = h.customer) and a.practice_id = h.practice
          and a.status in ('registered', 'attended', 'late cancelled'))) x
    where x.customer is null or not teamup.unsure(x.customer)
    order by x.key, x.title nulls last;
  lost := array(select key from pg_temp.lost_now order by key);
  fresh := array(select unnest(lost) except select unnest(ok));
  -- With the ones from the last day that are still gone, so a list that shrinks slowly is noticed too.
  before := array(select l.key from teamup.lost_spots l where l.at > began - interval '24 hours'
    and l.starts_at > now() and l.key <> all (fresh) and not exists (select 1 from teamup.attendances a
      left join teamup.customers c on c.filed_as = a.email where a.starts_at > now()
        and a.status in ('registered', 'attended', 'late cancelled') and l.key = md5(coalesce(c.id::text, a.email)
          || '|' || coalesce(a.practice_id::text, extract(epoch from a.starts_at)::text))));
  empty := exists (select 1 from pg_temp.had_signups h where h.practice is not null group by h.practice
    having count(distinct h.who) >= 3 and not exists (select 1 from teamup.attendances a
        where a.practice_id = h.practice and a.status in ('registered', 'attended'))
      and exists (select 1 from pg_temp.lost_now l where l.practice = h.practice and l.key = any (fresh)));
  big := cardinality(fresh) > 0 and (empty or cardinality(fresh) + cardinality(before) >= 10
    and (cardinality(fresh) + cardinality(before)) * 5 > total + cardinality(before));
  off_keys := array(select md5('off|' || o) from unnest(off) o order by 1);
  short := case when p_trial then short else array(select unnest(short) except select unnest(cp.short_ok)) end;
  n_all := case when off_keys <@ ok then 0 else cardinality(off) + (select count(distinct e.practice_id)
    from teamup.events e where e.cancelled_here_at > began - interval '24 hours' and e.practice_id <> all (off)) end;
  saw := jsonb_build_object('lost', cardinality(lost), 'total', total,
    'big', big or cardinality(short) > 0 or n_all > 2,
    'short', cardinality(short), 'short_ids', to_jsonb(short), 'told', told, 'listed', listed,
    'key', md5(array_to_string(lost || off_keys, ',') || '|' || array_to_string(short, ',')),
    'gone', coalesce((select jsonb_agg(jsonb_build_object('customer', l.customer, 'practice', l.practice,
        'starts_at', l.starts_at, 'title', l.title)) from pg_temp.lost_now l), '[]'::jsonb),
    'off', coalesce((select jsonb_agg(jsonb_build_object('practice', x.practice, 'role', x.role, 'people', x.people))
      from (select h.practice, case when h.practice = any (off) then null else h.role end as role,
          count(distinct h.who) as people
        from (select practice, role, who from pg_temp.had_signups
          union select practice, role, who from pg_temp.had_spots
          union select o, 'field', null from unnest(off) o) h
        where h.practice = any (off) or teamup.class_off(h.practice, h.role) group by 1, 2) x), '[]'::jsonb),
    'renamed', coalesce((select jsonb_agg(distinct e.class_type) from teamup.attendances a
      join teamup.events e on e.id = a.event_id join pg_temp.had_signups h on h.id = a.id
      where h.practice is not null and teamup.class_kind(e.class_type) = 'event'), '[]'::jsonb));
  if not p_trial then
    why := case
      when cardinality(short) > 0 then
        format('TeamUp counts %s signups but listed only %s, so nothing was changed.', told, listed)
      when n_all > 2 and cardinality(off) > 0 then
        format('TeamUp canceled %s practices in a day, so nothing was changed.', n_all)
      when big and jsonb_array_length(saw -> 'renamed') > 0 then
        'TeamUp has classes whose names don''t say practice anymore, so nothing was changed.'
      when big and empty then format(
        'TeamUp left out %s of %s upcoming signups and a whole practice, so nothing was changed.', cardinality(lost),
        total)
      when big and cardinality(before) > 0
          and (cardinality(fresh) < 10 or cardinality(fresh) * 5 <= total) then format(
        'TeamUp left out %s of %s upcoming signups in a day, so nothing was changed.',
        cardinality(fresh) + cardinality(before), total + cardinality(before))
      when big then
        format('TeamUp left out %s of %s upcoming signups, so nothing was changed.', cardinality(lost), total)
      when cardinality(fresh) >= 3 and not fresh <@ cp.doubt then
        format('TeamUp left out %s of %s upcoming signups, so it''s being asked again.', cardinality(lost), total) end;
    if why is not null then
      raise exception using errcode = 'TU002', message = why, detail = saw || jsonb_build_object(
        'admin', big or cardinality(short) > 0 or n_all > 2, 'doubt', to_jsonb(lost || off_keys));
    end if;
    delete from teamup.lost_spots where at < began - interval '24 hours';
    insert into teamup.lost_spots (key, starts_at, at) select key, starts_at, began from pg_temp.lost_now
      where key = any (fresh) on conflict (key) do update set at = excluded.at;
  end if;

  update teamup.copy set worked_at = clock_timestamp(), ended_at = clock_timestamp(), failure = null,
    on_at = coalesce(on_at, began), covers_from = p_from, covers_to = p_to, refused = null, doubt = '{}',
    short_ok = array(select e.id from teamup.events e where e.id = any (short_ok) and e.starts_at > now()),
    no_email = (select count(distinct c.id) from teamup.customers c join teamup.attendances a on a.email = c.filed_as
      where c.email is null and a.starts_at > now() and a.status = 'registered'),
    practices = (select count(distinct (starts_at, teamup.class_kind(class_type))) from teamup.events
                 where not cancelled and starts_at > now() and role = 'field'
                   and teamup.class_kind(class_type) <> 'event'),
    signups = (select count(*) from teamup.attendances
               where teamup_id is not null and status = 'registered' and starts_at > now())
    where true;

  quiet_now := cp.quiet or first_time;
  perform set_config('teamup.quiet', case when quiet_now then 'on' else '' end, true);
  -- Someone TeamUp mentions for the first time can already have an account here, with the same confirmed email.
  perform teamup.auto_link();
  -- Their own spots here follow: everyone whose signups changed, and anyone whose spots don't match them for another
  -- reason, such as an unpaid hold that has run out. A first copy can touch everyone, so a few dozen go at once.
  update teamup.customers c set copy_changed_at = now() where c.linked_user is not null and c.copy_changed_at is null
    and (c.filed_as = any (changed)
      or exists (select 1 from teamup.attendances a join public.practices pr on pr.id = a.practice_id
        where a.email = c.filed_as and a.status in ('registered', 'attended') and pr.starts_at > now()
          and not pr.cancelled
          and not exists (select 1 from public.signups s where s.user_id = c.linked_user and s.practice_id = pr.id
            and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
          and not teamup.gave_up(c.linked_user, pr.id, a.registered_at))
      or exists (select 1 from public.signups s join public.practices pr on pr.id = s.practice_id
        where s.user_id = c.linked_user and s.from_teamup and s.paid_via = 'teamup' and s.status = 'confirmed'
          and not teamup.unsure(c.id) and not pr.cancelled
          and pr.starts_at > now() and not exists (select 1 from teamup.attendances a where a.email = c.filed_as
            and a.practice_id = pr.id and a.status in ('registered', 'attended'))));
  for r in select id, linked_user from teamup.customers where copy_changed_at is not null and linked_user is not null
      order by copy_changed_at, id limit case when p_trial then null else 60 end loop
    perform teamup.apply_spots(r.id, r.linked_user);
    update teamup.customers set copy_changed_at = null where id = r.id;
    done := done + 1;
  end loop;
  perform set_config('teamup.quiet', '', true);
  -- Everyone is up to date: spots that opened meanwhile go to whoever is waiting for them now.
  if quiet_now and not p_trial and not exists (select 1 from teamup.customers
      where copy_changed_at is not null and linked_user is not null) then
    update teamup.copy set quiet = false where true;
    for p in select pr.id from public.practices pr where not pr.cancelled and pr.starts_at > now()
        and exists (select 1 from public.signups w where w.practice_id = pr.id and w.status = 'waitlist') order by pr.id
    loop
      perform public.promote_waitlist(p);
    end loop;
  end if;

  if p_trial then
    saw := saw || jsonb_build_object(
      'practices', (select practices from teamup.copy), 'signups', (select signups from teamup.copy),
      'waiting', (select count(*) from teamup.waits),
      'add', (select count(*) from public.signups s join public.practices pr on pr.id = s.practice_id
        where s.from_teamup and s.paid_via = 'teamup' and s.status = 'confirmed' and not pr.cancelled
          and pr.starts_at > now() and pr.starts_at <= p_to
          and not exists (select 1 from pg_temp.had_spots h where h.id = s.id)),
      -- Canceled here, and still signed up there: they don't get the spot back by themselves.
      'gave_up', coalesce((select jsonb_agg(distinct jsonb_build_object('customer', c.id, 'practice', a.practice_id))
        from teamup.attendances a join teamup.customers c on c.filed_as = a.email
        join public.practices pr on pr.id = a.practice_id and not pr.cancelled
        where a.status in ('registered', 'attended') and pr.starts_at > now()
          and teamup.gave_up(c.linked_user, a.practice_id, a.registered_at)
          and not exists (select 1 from public.signups s where s.user_id = c.linked_user
            and s.practice_id = a.practice_id and s.status = 'confirmed')), '[]'::jsonb),
      'missing', (select count(*) from teamup.missing_sessions()),
      'other', coalesce((select jsonb_agg(x.class_type order by x.class_type) from (select distinct class_type
        from teamup.events where not cancelled and teamup.class_kind(class_type) = 'event'
          and starts_at between p_from and p_to) x), '[]'::jsonb),
      'no_email', (select no_email from teamup.copy),
      'same', (select count(*) from teamup.customers c where teamup.unsure(c.id)),
      'shared', (select count(*) from teamup.customers c where c.email is not null and c.linked_user is null
        and teamup.shares_address(c.id)));
    raise exception using errcode = 'TU001', message = 'trial', detail = jsonb_build_object('found', saw,
      'lost', to_jsonb(lost || off_keys));
  end if;
  return jsonb_build_object('changed', cardinality(changed), 'brought_up_to_date', done,
    'no_email', (select no_email from teamup.copy));
end;
$_$;

create or replace function public.teamup_copy_apply(
  p_run text, p_from timestamptz, p_to timestamptz, p_events jsonb, p_attendances jsonb
) returns jsonb language plpgsql security definer set search_path to 'public', 'teamup' set lock_timeout to '5s' as $$
declare cp teamup.copy; about jsonb; why text; ids text[];
begin
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  -- Held to the end, so stopping it waits for what is being saved.
  select * into cp from teamup.copy for update;
  if (cp.on_at is null and cp.trial_at is null) or cp.tried_at is distinct from p_run::timestamptz then
    return null;
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_attendances) is distinct from 'array' then
    raise exception 'TeamUp''s answer could not be read.';
  end if;
  create temp table if not exists copied_events (id bigint primary key, class_type text, starts_at timestamptz,
    ends_at timestamptz, venue text, cancelled boolean, max_spots int, taken int, waiting int, url text,
    held boolean not null default false) on commit drop;
  create temp table if not exists copied_attendances (id bigint primary key, event bigint, customer bigint, email text,
    name text, status text, membership text, source text, place int, who text) on commit drop;
  truncate pg_temp.copied_events, pg_temp.copied_attendances;
  insert into pg_temp.copied_events select e.id, e.class_type, e.starts_at, e.ends_at, e.venue,
      coalesce(e.cancelled, false), e.max_spots, e.taken, e.waiting, e.url
    from jsonb_to_recordset(p_events) as e(id bigint, class_type text, starts_at timestamptz, ends_at timestamptz,
      venue text, cancelled boolean, max_spots int, taken int, waiting int, url text);
  insert into pg_temp.copied_attendances select a.* from jsonb_to_recordset(p_attendances) as a(id bigint, event bigint,
    customer bigint, email text, name text, status text, membership text, source text, place int);

  begin
    return teamup.copy_save(p_from, p_to, cp.on_at is null);
  exception
    when sqlstate 'TU001' then
      get stacked diagnostics why = pg_exception_detail;
      about := why::jsonb;
      update teamup.copy set trial_at = null, trial = about -> 'found', trial_done_at = clock_timestamp(),
        ended_at = clock_timestamp(), failure = null,
        doubt = array(select jsonb_array_elements_text(about -> 'lost')) where true;
      return jsonb_build_object('trial', true);
    when sqlstate 'TU002' then
      get stacked diagnostics why = pg_exception_detail;
      about := why::jsonb;
      ids := array(select jsonb_array_elements_text(coalesce(about -> 'doubt', '[]')));
      update teamup.copy set failure = sqlerrm, ended_at = clock_timestamp(), doubt = ids,
        refused = case when (about ->> 'admin')::boolean then about - 'doubt' end where true;
      -- When a class was first seen canceled is remembered, or the next answer would start the wait over.
      update teamup.events t set cancelled_since = case when n.cancelled then coalesce(t.cancelled_since, now()) end
        from pg_temp.copied_events n where n.id = t.id and not t.cancelled
          and n.cancelled is distinct from (t.cancelled_since is not null);
      return jsonb_build_object('refused', sqlerrm);
  end;
end;
$$;

create or replace function public.teamup_copy_begin() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c teamup.copy; since timestamptz;
begin
  update teamup.copy set tried_at = clock_timestamp()
    where (on_at is not null or trial_at is not null)
      and (tried_at is null or (tried_at < clock_timestamp() - interval '45 seconds'
      and (ended_at >= tried_at or tried_at < clock_timestamp() - interval '5 minutes')))
    returning * into c;
  if c.singleton is null then return null; end if;
  -- Two weeks back, or to where the last copy left off or the last report's practices ended, when that's longer ago.
  since := coalesce(case when c.covers_from is not null then c.worked_at end,
    (select least(max(i.imported_at), (select max(a.starts_at) from teamup.attendances a
      where a.teamup_id is null and a.starts_at <= now() and a.status in ('attended', 'no show')))
      from teamup.imports i where i.kind = 'attendances')) - interval '1 day';
  return jsonb_build_object('run', c.tried_at,
    'from', date_trunc('hour', greatest(least(now() - interval '14 days', since), now() - interval '120 days')),
    'to', date_trunc('hour', now() + interval '60 days'));
end;
$$;

create or replace function public.teamup_copy_failed(p_run text, p_why text) returns void
language sql security definer set search_path = '' as $$
  update teamup.copy set failure = left(coalesce(p_why, 'Something went wrong.'), 300), ended_at = clock_timestamp(),
    trial_at = null, refused = null
    where tried_at = p_run::timestamptz;
$$;

select pg_temp.edit('public.request_teamup_copy()', 'from teamup.copy where on_at is not null',
  'from teamup.copy where on_at is not null or trial_at is not null');

-- TeamUp's address can be saved while people still sign up here: canceling a copied spot needs it.
create function public.coach_set_teamup_address(p_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if url is null or url !~ '^https://[^[:space:]]+$' or char_length(url) > 300 then
    raise exception 'Copy the whole TeamUp address. It starts with https://.';
  end if;
  perform set_config('tsunami.teamup_switch', 'on', true);
  update public.settings set teamup_url = url where id = 1;
  perform set_config('tsunami.teamup_switch', '', true);
  perform public.log_action((select auth.uid()), 'teamup_signups', null, null, 'Changed the TeamUp address: ' || url);
end;
$$;

-- An admin asks what a copy would do. The answer shows in Setup within 2 minutes.
create function public.coach_try_teamup_copy() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if (select teamup_url from public.settings where id = 1) is null then
    raise exception 'Save Tsunami''s page in TeamUp first, so people can cancel there.';
  end if;
  update teamup.copy set trial_at = clock_timestamp(), trial = null, trial_done_at = null, tried_at = null,
    failure = null, refused = null where on_at is null;
  if not found then raise exception 'It''s already copying. Stop it to check first.'; end if;
end;
$$;

-- An admin agrees with an answer that was refused, the one on their screen: practices really were removed in TeamUp,
-- or it counts differently.
create function public.coach_accept_teamup_copy(p_seen text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update teamup.copy set accepted = doubt, accepted_at = clock_timestamp(), tried_at = null, failure = null,
    short_ok = short_ok || array(select jsonb_array_elements_text(refused -> 'short_ids')::bigint), refused = null
    where on_at is not null and refused ->> 'key' = p_seen;
  if not found then raise exception 'TeamUp''s list changed since you opened this. Look at it again first.'; end if;
  delete from teamup.lost_spots where true;
end;
$$;

drop function public.coach_set_teamup_copy(boolean);
create function public.coach_set_teamup_copy(p_on boolean, p_seen text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c teamup.copy;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  select * into c from teamup.copy for update;
  if p_on and c.on_at is null then
    if (select teamup_url from public.settings where id = 1) is null then
      raise exception 'Save Tsunami''s page in TeamUp first, so people can cancel there.';
    end if;
    if c.trial is null or c.trial_done_at < clock_timestamp() - interval '1 day' then
      raise exception 'Check what it would change first.';
    end if;
    if c.trial ->> 'key' is distinct from p_seen then
      raise exception 'There''s a newer check than the one you opened. Look at it again first.';
    end if;
  end if;
  -- Starting accepts what the check showed, and only that.
  update teamup.copy set on_at = case when p_on then clock_timestamp() end, on_by = (select auth.uid()),
    tried_at = null, failure = null, refused = null, trial_at = null, quiet = p_on,
    accepted = case when p_on then doubt else '{}' end, accepted_at = case when p_on then clock_timestamp() end,
    short_ok = case when p_on then array(select jsonb_array_elements_text(trial -> 'short_ids')::bigint) else '{}' end,
    trial = null, trial_done_at = null, doubt = '{}'
    where (on_at is not null) is distinct from p_on;
  delete from teamup.lost_spots where true;
  if not p_on then delete from teamup.waits where true; end if;
end;
$$;

-- What a check or a refused answer holds are ids, so a closed account leaves no name behind. Here they get names.
create function teamup.with_names(p_found jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_found is not null then p_found - 'short_ids' || jsonb_build_object(
    'off', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at,
        'role', x ->> 'role', 'people', x -> 'people') order by pr.starts_at, x ->> 'role')
      from jsonb_array_elements(p_found -> 'off') x join public.practices pr on pr.id = (x ->> 'practice')::uuid),
      '[]'::jsonb)) || (select jsonb_object_agg(k.list, coalesce((
        select jsonb_agg(y.line order by y.at, y.line ->> 'name') from (
          select coalesce(pr.starts_at, (x ->> 'starts_at')::timestamptz) as at, jsonb_build_object(
            'name', coalesce(nullif(btrim(case when c.linked_user is not null then public.person_name(c.linked_user)
              end), ''), nullif(btrim(c.name), ''), 'Someone with no name in TeamUp'),
            'id', pr.id, 'title', coalesce(pr.title, x ->> 'title'),
            'starts_at', coalesce(pr.starts_at, (x ->> 'starts_at')::timestamptz)) as line
          from jsonb_array_elements(p_found -> k.list) x
          left join teamup.customers c on c.id = (x ->> 'customer')::uuid
          left join public.practices pr on pr.id = (x ->> 'practice')::uuid
          where x ->> 'customer' is null or c.id is not null) y), '[]'::jsonb))
      from (values ('gone'), ('gave_up')) k(list)) end;
$$;

select pg_temp.edit('public.coach_teamup_copy()', '''no_email'', c.no_email,', '''no_email'', c.no_email,
    ''address'', (select teamup_url is not null from public.settings where id = 1),
    ''checking'', coalesce(c.trial_at > now() - interval ''10 minutes'', false),
    ''stuck'', coalesce(c.trial_at <= now() - interval ''10 minutes'', false),
    ''refused'', teamup.with_names(c.refused),
    ''trial'', case when c.on_at is null and c.trial_done_at > now() - interval ''1 day'' then
      teamup.with_names(c.trial) || jsonb_build_object(''at'', c.trial_done_at) end,
    ''alone'', coalesce((select jsonb_agg(k.name order by k.name) from (select distinct k.id,
        coalesce(nullif(btrim(k.name), ''''), ''Someone with no name in TeamUp'') as name
      from teamup.customers k join teamup.attendances a on a.email = k.filed_as
      where c.on_at is not null and k.email is null and a.starts_at > now() and a.status = ''registered'') k),
      ''[]''::jsonb),
    ''shared'', coalesce((select jsonb_agg(jsonb_build_object(''name'', k.name, ''email'', k.email) order by k.name)
      from teamup.customers k where c.on_at is not null and k.email is not null and k.linked_user is null
        and teamup.shares_address(k.id)), ''[]''::jsonb),
    ''same'', coalesce((select jsonb_agg(jsonb_build_object(''name'', k.name, ''email'', k.email) order by k.name)
      from teamup.customers k where c.on_at is not null and teamup.unsure(k.id)), ''[]''::jsonb),
    ''kept'', coalesce((select jsonb_agg(jsonb_build_object(''name'', k.name, ''starts_at'', k.starts_at)
        order by k.starts_at desc, k.name)
      from (select coalesce(nullif(btrim(a.customer_name), ''''), ''Someone with no name in TeamUp'') as name,
          a.starts_at
        from teamup.attendances a where c.on_at is not null and a.kept_at is not null
        order by a.starts_at desc, a.id limit 200) k), ''[]''::jsonb),
    ''other'', coalesce((select jsonb_agg(k.class_type order by k.class_type) from (select distinct e.class_type
      from teamup.events e where c.on_at is not null and not e.cancelled and e.starts_at > now()
        and teamup.class_kind(e.class_type) = ''event'') k), ''[]''::jsonb),
    ''waits_hidden'', c.on_at is not null and not exists (select 1 from teamup.waits)
      and exists (select 1 from teamup.events e where e.waiting > 0 and not e.cancelled and e.starts_at > now()),');

revoke all on function teamup.gave_up(uuid, uuid, timestamptz), teamup.free_practice(bigint), teamup.unsure(uuid),
  teamup.shares_address(uuid), teamup.class_off(uuid, text), teamup.cancel_wait(timestamptz),
  teamup.same_name(uuid, text), teamup.addresses(uuid, text), teamup.with_names(jsonb),
  teamup.apply_spots(uuid, uuid), teamup.copy_save(timestamptz, timestamptz, boolean),
  public.coach_set_teamup_address(text), public.coach_try_teamup_copy(), public.coach_accept_teamup_copy(text),
  public.coach_set_teamup_copy(boolean, text) from public, anon, authenticated;
grant execute on function public.coach_set_teamup_address(text), public.coach_try_teamup_copy(),
  public.coach_accept_teamup_copy(text), public.coach_set_teamup_copy(boolean, text) to authenticated, service_role;
