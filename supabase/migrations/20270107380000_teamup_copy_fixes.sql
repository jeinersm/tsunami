-- Fixes to the copy from TeamUp before anyone starts it (issue 483). Four rules, without exceptions:
-- 1. TeamUp's number for someone is a person. Only an admin puts two numbers on one record. An account connects by
--    itself only when the address TeamUp has now is the confirmed one and the name fits.
-- 2. What an answer adds is saved at once. What it takes away, one signup or a whole class, stays until a second answer
--    agrees. One that looks wrong stays until an admin agrees, and the rest of the answer is saved.
-- 3. Nobody is offered a spot in a class TeamUp canceled, or one that is only being asked about.
-- 4. Setup lists everyone who is left out, and why.
-- Before it starts, an admin checks what it would do, which changes nothing. What already happened is never taken away.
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
  add column ok_classes bigint[] not null default '{}', add column left_out jsonb not null default '[]',
  add column stay_out int not null default 0,
  add column told_at timestamptz, add column quiet boolean not null default false;
comment on column teamup.copy.trial_at is
  'An admin asked what a copy would do. The next answer is only counted, never saved.';
comment on column teamup.copy.trial is
  'What the last trial found. People are ids, so a closed account leaves nothing here.';
comment on column teamup.copy.ok_classes is 'The classes an admin agreed are off.';
comment on column teamup.copy.stay_out is
  'How many people who closed their account here are signed up in TeamUp. They stay out.';
comment on column teamup.copy.left_out is
  'People in the last answer whose address is a closed account''s. Each answer replaces it.';
comment on column teamup.copy.told_at is 'When admins last heard that something waits for them.';
comment on column teamup.copy.quiet is
  'Since copying was started, until everyone is up to date: nobody is offered a spot that opened weeks ago.';

alter table teamup.attendances add column kept_at timestamptz, add column missing_since timestamptz,
  add column held text, add column held_at timestamptz, add column missing_ok boolean not null default false;
comment on column teamup.attendances.kept_at is
  'A past signup that TeamUp''s list no longer has. It stays, and Setup lists it.';
comment on column teamup.attendances.missing_since is
  'When TeamUp''s list first left out this upcoming signup. It still counts until a second answer agrees.';
comment on column teamup.attendances.held is 'Why it waits for an admin: empty, short or many.';
comment on column teamup.attendances.missing_ok is 'An admin agreed that it goes.';

alter table teamup.events add column off_since timestamptz, add column off_why text, add column held_at timestamptz;
comment on column teamup.events.off_since is
  'When the copy first saw it canceled, gone, or no longer called a practice. cancelled is set once that''s settled.';
comment on column teamup.events.held_at is 'Since when it waits for an admin.';

-- TeamUp's number for each person, with the name and address it has now. An admin can put two on one record.
create table teamup.customer_numbers (
  number bigint primary key,
  customer uuid not null references teamup.customers(id) on delete cascade,
  name text,
  email text
);
create index customer_numbers_customer_idx on teamup.customer_numbers (customer);
create index customer_numbers_email_idx on teamup.customer_numbers (email);
insert into teamup.customer_numbers (number, customer, name, email)
  select distinct on (teamup_id) teamup_id, id, name, email from teamup.customers where teamup_id is not null
  order by teamup_id, id;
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
-- Signups the last day's answers took away without an admin, so a list that loses a few at a time is noticed too.
create table teamup.lost_spots (key text primary key, starts_at timestamptz not null, at timestamptz not null);
alter table teamup.lost_spots enable row level security;
alter table teamup.customer_numbers enable row level security;
alter table teamup.cancelled_spots enable row level security;
revoke all on teamup.lost_spots, teamup.customer_numbers, teamup.cancelled_spots from public, anon, authenticated;

-- Names as people type them: José is Jose, and Lee-Kim is Lee Kim.
create function teamup.plain_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(normalize(coalesce(p_name, ''), nfd),
    '[\u0300-\u036f\s.,"''`´\u2018\u2019\u201c\u201d\u02bc\u2010-\u2015-]', '', 'g'));
$$;
create function teamup.account_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select btrim(pf.first_name || ' ' || pf.last_name) from public.profiles pf where pf.id = p_user;
$$;
-- Whether this is the record's own name, or the one on its account. A report can put two people's names on one record;
-- then it's the account's.
create function teamup.name_fits(p_customer uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select teamup.plain_name(p_name) <> '' and exists (select 1 from teamup.customers c,
      lateral (select coalesce(teamup.plain_name(teamup.account_name(c.linked_user)), '') as account) x
    where c.id = p_customer and (teamup.plain_name(p_name) = x.account or (teamup.plain_name(p_name)
      = teamup.plain_name(c.name) and not (x.account <> teamup.plain_name(c.name)
        and x.account = any (array(select teamup.plain_name(o) from unnest(c.other_names) o))))));
$$;
create function teamup.shown_name(p_customer uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(teamup.account_name(c.linked_user), ''), nullif(btrim(c.name), ''),
    'Someone with no name in TeamUp') from teamup.customers c where c.id = p_customer;
$$;

-- Records TeamUp's list doesn't have that may be someone in it: an admin hasn't said yet whether they're one person.
create function teamup.maybe_same(p_customer uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select o.id from teamup.dupe_hints h
  cross join lateral (select case when h.a = p_customer then h.b else h.a end as id) o
  where p_customer in (h.a, h.b)
    and not exists (select 1 from teamup.not_same x where x.a = h.a and x.b = h.b)
    and exists (select 1 from teamup.customer_numbers n where n.customer = p_customer)
      <> exists (select 1 from teamup.customer_numbers n where n.customer = o.id);
$$;
-- Until then both keep the spot, and it counts once: whether the other record already stands for this one here.
create function teamup.stands_for(p_customer uuid, p_practice uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.maybe_same(p_customer) o join teamup.customers c on c.id = o
    where exists (select 1 from public.signups s where s.user_id = c.linked_user and s.practice_id = p_practice
        and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
      or (not exists (select 1 from teamup.customer_numbers n where n.customer = p_customer)
        and exists (select 1 from teamup.attendances a where a.email = c.filed_as and a.practice_id = p_practice
          and a.status in ('registered', 'attended'))));
$$;

-- The one record an account gets by itself. Anything less sure is an admin's to connect, and Setup lists it. A record
-- the copy never had is connected by its address alone while the copy is off, as it always was.
create function teamup.to_connect(p_user uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  with u as (select teamup.norm_email(x.email) as email, teamup.plain_name(teamup.account_name(x.id)) as name
    from auth.users x where x.id = p_user and x.email_confirmed_at is not null)
  select c.id from u join teamup.customers c on c.linked_user is null and not c.no_auto_link
  where (c.id = teamup.find_customer(u.email) and not exists (select 1 from teamup.copy where on_at is not null)
      and not exists (select 1 from teamup.customer_numbers n where n.customer = c.id))
    or (u.name <> '' and teamup.plain_name(c.name) = u.name and (
      c.id in (select n.customer from teamup.customer_numbers n where n.email = u.email)
      or (c.id = teamup.find_customer(u.email)
        and not exists (select 1 from teamup.customer_numbers n where n.customer = c.id)
        and not exists (select 1 from teamup.maybe_same(c.id)))))
  order by (u.name <> '' and teamup.plain_name(c.name) = u.name) desc, c.email is not distinct from u.email desc, c.id
  limit 1;
$$;
create or replace function teamup.auto_link() returns integer
language plpgsql security definer set search_path to 'public', 'teamup' as $$
declare r record; n int := 0; cid uuid;
begin
  for r in
    select u.id from auth.users u join public.profiles pf on pf.id = u.id
    where u.email_confirmed_at is not null and not exists (select 1 from teamup.customers x where x.linked_user = u.id)
      and (exists (select 1 from teamup.customer_numbers k where k.email = teamup.norm_email(u.email))
        or teamup.find_customer(u.email) is not null)
    order by u.created_at, u.id
  loop
    cid := teamup.to_connect(r.id);
    continue when cid is null;
    perform teamup.link(cid, r.id, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;
select pg_temp.edit('teamup.on_auth_user()', 'cid := teamup.find_customer(new.email);',
  'cid := teamup.to_connect(new.id);');

-- Whether TeamUp has a class that is on for a practice's players, or its goalies.
create function teamup.class_on(p_practice uuid, p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.events e where e.practice_id = p_practice and e.role = p_role
    and not e.cancelled and e.off_since is null);
$$;
-- Whether TeamUp canceled the class they sign up for. A practice reopened here is on, and so is everything once the
-- copy stops.
create function teamup.class_off(p_practice uuid, p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.copy where on_at is not null)
    and exists (select 1 from teamup.events e where e.practice_id = p_practice and e.role = p_role
      and (e.cancelled or e.off_since is not null) and e.cancelled_here_at is null)
    and not teamup.class_on(p_practice, p_role);
$$;
-- So nobody new gets a spot in one: not from the waitlist, by booking, or by switching.
select pg_temp.edit('public.promote_waitlist(uuid)', 'foreach r in array array[''field'', ''goalie''] loop',
  'foreach r in array array[''field'', ''goalie''] loop
    continue when teamup.class_off(p_practice, r);');
select pg_temp.edit('public.confirm_paid(uuid,text,text,integer,text)',
  'if public.spots_taken(pr.id, s.role) >= cap then reason := ''full''; end if;',
  'if public.spots_taken(pr.id, s.role) >= cap or teamup.class_off(pr.id, s.role) then reason := ''full''; end if;');
select pg_temp.edit('public.queue_goalie_calls()', 'and public.spots_taken(p.id, ''goalie'') < least(2, p.goalie_cap)',
  'and public.spots_taken(p.id, ''goalie'') < least(2, p.goalie_cap) and not teamup.class_off(p.id, ''goalie'')');
create function teamup.refuse_class_off() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if teamup.class_off(new.practice_id, new.role) then
    raise exception 'TeamUp canceled this class, so nobody can sign up for it here. Ask the board if it''s still on.';
  end if;
  return new;
end;
$$;
create trigger signups_class_off_new before insert on public.signups for each row
  when (not new.from_teamup and new.status in ('pending', 'confirmed')) execute function teamup.refuse_class_off();
create trigger signups_class_off before update of status, role on public.signups for each row
  when (not new.from_teamup and new.status in ('pending', 'confirmed')
    and (old.status not in ('pending', 'confirmed') or new.role <> old.role))
  execute function teamup.refuse_class_off();

-- A practice canceled here settles its canceled class at once, so reopening it lasts, also between two copies.
-- (The copy itself writes when it canceled one.)
create function teamup.settle_class() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update teamup.events set cancelled_here_at = '-infinity' where practice_id = new.id and cancelled_here_at is null
    and (cancelled or off_since is not null);
  return null;
end;
$$;
create trigger practices_settle_class after update of cancelled on public.practices for each row
  when (new.cancelled and not old.cancelled) execute function teamup.settle_class();

-- How long a canceled class waits, in case it is being replaced. Close to the start, a second answer is enough.
create function teamup.cancel_wait(p_starts timestamptz) returns interval
language sql stable set search_path = '' as $$
  select case when p_starts < now() + interval '3 hours' then interval '0' else interval '20 minutes' end;
$$;

-- Whether they, or an admin, canceled their TeamUp spot here after this signup was made.
create function teamup.gave_up(p_user uuid, p_practice uuid, p_registered timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.signups s
    where s.user_id = p_user and s.practice_id = p_practice and s.from_teamup and s.status = 'cancelled'
      and s.cancel_reason is distinct from 'practice_cancelled'
      and not exists (select 1 from teamup.cancelled_spots k where k.signup_id = s.id)
      and (p_registered is null or s.cancelled_at >= p_registered));
$$;
select pg_temp.edit('teamup.cancelled_here(uuid,uuid)', 's.status = ''cancelled'' and not s.late_cancel from',
  's.status = ''cancelled'' and not s.late_cancel
      and not exists (select 1 from teamup.cancelled_spots k where k.signup_id = s.id) from');

-- Everyone TeamUp has who isn't counted by a spot here.
create or replace function teamup.reserved(p_practice uuid, p_role text) returns integer
language sql stable security definer set search_path to 'public', 'teamup' as $$
  -- A report files two people with one address as one, so until the copy knows them apart, each row is a person.
  select count(distinct (a.email, case when not teamup.copying() then a.id end))::int
  from teamup.attendances a left join teamup.customers c on c.filed_as = a.email
  where a.practice_id = p_practice and a.role = p_role and a.status in ('registered', 'attended')
    and not exists (select 1 from public.signups s where s.user_id = c.linked_user and s.practice_id = a.practice_id
      and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
    and not teamup.gave_up(c.linked_user, a.practice_id, a.registered_at)
    and not teamup.stands_for(c.id, a.practice_id);
$$;
select pg_temp.edit('public.staff_teamup_roster(uuid)', 'and s.status in (''pending'', ''confirmed''))',
  'and s.status in (''pending'', ''confirmed''))
      and not coalesce(teamup.stands_for(c.id, a.practice_id), false)');

-- The practice here for one of TeamUp's: the nearest within 90 minutes that no other class there already has. One that
-- is going doesn't count, since this may be what replaces it.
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
      and not o.cancelled and o.off_since is null)
  order by was.same desc, abs(extract(epoch from pr.starts_at - v.starts_at)), pr.id limit 1;
$$;
-- Which practice here each class is: one class there for field players, and one for goalies, to a practice. The nearest
-- wins, one that is on goes before one that isn't, and Setup lists the others. A match stays when either side moves.
-- One canceled here stays matched to what was canceled, so it isn't added again.
create function teamup.match_classes(p_from timestamptz, p_to timestamptz) returns void
language plpgsql security definer set search_path to 'public', 'teamup' as $$
declare r record; p uuid;
begin
  for r in
    select v.id, v.class_type, v.starts_at, v.practice_id
    from teamup.events v left join public.practices pr on pr.id = v.practice_id
    where v.starts_at between p_from and p_to and not v.cancelled and (pr.id is null or pr.cancelled)
      and teamup.class_kind(v.class_type) <> 'event'
    order by v.off_since is not null,
      (select min(abs(extract(epoch from q.starts_at - v.starts_at))) from public.practices q
        where not q.cancelled and q.kind::text = teamup.class_kind(v.class_type)) nulls last, v.starts_at, v.id
  loop
    p := coalesce(teamup.free_practice(r.id), teamup.practice_for(r.class_type, r.starts_at, true));
    update teamup.events set practice_id = p, matched_at = starts_at where id = r.id and practice_id is distinct from p;
  end loop;
  update teamup.events set practice_id = null where practice_id is not null and teamup.class_kind(class_type) = 'event';
end;
$$;

select pg_temp.edit('teamup.missing_sessions()', 'and teamup.practice_for(v.class_type, v.starts_at) is null',
  'and v.off_since is null and teamup.free_practice(v.id) is null');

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
  update teamup.memberships a set email = c.filed_as from teamup.customers c
    where c.id = k.id and a.email in (k.filed_as, d.filed_as) and a.email <> c.filed_as;
  update teamup.invoices a set email = c.filed_as from teamup.customers c
    where c.id = k.id and a.email in (k.filed_as, d.filed_as) and a.email <> c.filed_as;
  update teamup.account_credits a set email = c.filed_as from teamup.customers c
    where c.id = k.id and a.email in (k.filed_as, d.filed_as) and a.email <> c.filed_as;
  delete from teamup.waits w using teamup.waits o, teamup.customers c where c.id = k.id and o.event_id = w.event_id
    and w.email in (k.filed_as, d.filed_as) and o.email in (k.filed_as, d.filed_as) and w.email <> o.email
    and w.email <> c.filed_as and (o.email = c.filed_as or o.email < w.email);
  update teamup.waits w set email = c.filed_as from teamup.customers c
    where c.id = k.id and w.email in (k.filed_as, d.filed_as) and w.email <> c.filed_as;

  -- The combined record is linked to an account, so it holds no question');

-- Someone who had no address is filed under TeamUp's number until they have one. Never one of a closed account: what
-- arrives for it is dropped.
select pg_temp.edit('teamup.set_email(uuid,text)',
  'if c.email is not null then raise exception ''This person already has',
  'if teamup.is_closed(em) then
    raise exception ''Someone who closed their account had that address. Use another one.'';
  end if;
  if c.email is not null then raise exception ''This person already has');
select pg_temp.edit('teamup.set_email(uuid,text)',
  'update teamup.customers set email = em, updated_at = now() where id = c.id;',
  'update teamup.customers set email = em, updated_at = now() where id = c.id;
  update teamup.attendances set email = em where email = c.filed_as;
  update teamup.memberships set email = em where email = c.filed_as;
  update teamup.invoices set email = em where email = c.filed_as;
  update teamup.account_credits set email = em where email = c.filed_as;
  update teamup.waits set email = em where email = c.filed_as;');
-- The log says that two were combined, without a name either one may have left behind.
select pg_temp.edit('teamup.merge(uuid,uuid)',
  '''Combined two TeamUp records into one: '' || coalesce(nullif(k.name, ''''), ''a TeamUp person'')
    || case when teamup.norm_name(d.name) <> teamup.norm_name(k.name) and d.name <> '''''
  || ' then '' and '' || d.name else '' (twice)'' end);',
  '''Combined two TeamUp records into one.'', jsonb_build_object(''record'', k.id));');
-- Everything that reads what a person has in TeamUp by their address finds what is filed under a number too.
do $filed$
declare f record; def text; new text; n int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname in ('public', 'teamup') and p.prokind = 'f'
      and p.proname not in ('merge', 'set_email', 'close_account')
      and (p.prosrc ~ 'teamup\.(attendances|memberships|invoices|account_credits)' or p.prosrc like '%history_parts(%')
  loop
    def := pg_get_functiondef(f.oid);
    new := replace(replace(replace(replace(replace(replace(def, 'c.email = a.email', 'c.filed_as = a.email'),
      'a.email = c.email', 'a.email = c.filed_as'), 'lower(c.email) = lower(a.email)', 'c.filed_as = a.email'),
      'array_agg(c.email)', 'array_agg(c.filed_as)'),
      'case when c.email is null then ''{}''::text[] else array[c.email] end', 'array[c.filed_as]'),
      'a.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)',
      'a.email in (select c.filed_as from teamup.customers c where c.linked_user = p_user)');
    new := regexp_replace(new, '(\m(?:(?:m|t|x|i|i2|ac)\.)?email) = (cu?)\.email\M', '\1 = \2.filed_as', 'g');
    new := replace(new,
      'ac.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)',
      'ac.email in (select c.filed_as from teamup.customers c where c.linked_user = p_user)');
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
  if n < 22 then raise exception 'Expected at least 22 of these, found %', n; end if;
end $filed$;

-- A report changes nothing on the dates the copy covers. Before those, copied practices stay, and the report adds only
-- the people the copy didn't have.
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)',
  'where a.teamup_id is null or not teamup.copying() or not exists (
          select 1 from teamup.copy k where a.starts_at between k.covers_from and k.covers_to);',
  'where (a.teamup_id is null or a.starts_at > now()) and (not teamup.copying() or not exists (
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
  union select n.email from teamup.customer_numbers n where n.customer = p_customer and n.email is not null
  union select teamup.norm_email(p_more) where teamup.norm_email(p_more) is not null;
$$;
-- Records that are also theirs when they close their account, though nobody connected them: with their name, at their
-- address. Anyone else there stays, and so does one an admin disconnected, or with their name at another address.
create function teamup.also_theirs(p_user uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with own as (select c.id from teamup.customers c where c.linked_user = p_user),
  at as (select teamup.norm_email(pf.email) as email from public.profiles pf where pf.id = p_user
    union select teamup.addresses(o.id, null) from own o)
  select c.id from teamup.customers c where c.linked_user is null and not c.no_auto_link
    and exists (select 1 from teamup.addresses(c.id, null) a(email) join at on at.email = a.email)
    and (teamup.plain_name(c.name) = teamup.plain_name(teamup.account_name(p_user))
      or exists (select 1 from own o where teamup.name_fits(o.id, c.name)));
$$;
-- One an admin disconnected stays too, but with this person's name at their address it isn't somebody else's either.
create function teamup.disconnected_theirs(p_user uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from teamup.customers c where c.linked_user is null and c.no_auto_link
    and teamup.plain_name(c.name) <> '' and teamup.plain_name(c.name) = teamup.plain_name(teamup.account_name(p_user))
    and exists (select 1 from public.profiles pf where pf.id = p_user
      and teamup.norm_email(pf.email) in (select teamup.addresses(c.id, null)));
$$;
alter table teamup.customers add column asked_at timestamptz;
comment on column teamup.customers.asked_at is
  'Since when Setup asks an admin whether this is someone who closed their account. It has their address, '
  'and another name.';
do $close$
declare fn regprocedure := 'public.close_account(uuid)'; def text;
begin
  def := pg_get_functiondef(fn);
  def := replace(def, 'if c.email is not null then
      delete from teamup.attendances where email = c.email;
      delete from teamup.waits where email = c.email;',
    'delete from teamup.attendances where email = c.filed_as;
    delete from teamup.waits where email = c.filed_as;
    if c.filed_as is not null then');
  def := replace(def, 'where email = c.email;', 'where email = c.filed_as;');
  def := replace(def, '    delete from teamup.customers where id = c.id;',
    '    delete from teamup.memberships where email in (select ''held:'' || a from teamup.addresses(c.id, pf.email) a);
    delete from teamup.customers where id = c.id;');
  def := replace(def, 'for c in select * from teamup.customers where linked_user = p_user loop',
    'for c in select * from teamup.customers where linked_user = p_user
      or id in (select teamup.also_theirs(p_user)) loop');
  def := replace(def, 'from teamup.customers tc where tc.linked_user = p_user)))',
    'from teamup.customers tc where tc.linked_user = p_user or tc.id in (select teamup.also_theirs(p_user)))))');
  -- TeamUp's numbers for them are remembered, and their own names at each address: someone else can have it later.
  def := replace(def, '    delete from teamup.attendances where email = c.filed_as;',
    '    insert into teamup.closed_people (hash)
    select teamup.closed_hash(h) from (
      select ''teamup:'' || n.number as h from teamup.customer_numbers n where n.customer = c.id
      union select ''name|'' || teamup.plain_name(n) || ''|'' || e.em from teamup.addresses(c.id, pf.email) e(em),
        unnest(array[case when teamup.name_fits(c.id, c.name) then c.name end,
          pf.first_name || '' '' || pf.last_name]) n
        where teamup.plain_name(n) <> '''') x
    on conflict do nothing;
    update public.activity_log set summary = ''Combined two TeamUp records into one.''
      where action = ''teamup_merged'' and (subject_user = p_user or exists (
        select 1 from unnest(c.other_names || c.name) n where btrim(n) <> '''' and position(n in summary) > 0));
    delete from teamup.attendances where email = c.filed_as;');
  def := replace(def, '  for c in select * from teamup.customers where linked_user = p_user',
    '  mine := array(select teamup.disconnected_theirs(p_user));
  for c in select * from teamup.customers where linked_user = p_user');
  -- Their own name at their address, also when TeamUp had nothing of theirs yet, and a record an admin disconnected:
  -- TeamUp's number for it isn't copied anymore. What else has the address and another name, an admin is asked about.
  def := replace(def,
    '  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))',
    '  there := there || teamup.norm_email(pf.email);
  insert into teamup.closed_people (hash)
  select teamup.closed_hash(h) from (
    select ''name|'' || teamup.plain_name(pf.first_name || '' '' || pf.last_name) || ''|'' || a as h
      from (select unnest(there) union select teamup.addresses(m, null) from unnest(mine) m) x(a)
      where a is not null and teamup.plain_name(pf.first_name || '' '' || pf.last_name) <> ''''
    union select ''teamup:'' || n.number from teamup.customer_numbers n where n.customer = any (mine)) y
  on conflict do nothing;
  delete from teamup.attendances a using teamup.customers o where o.id = any (mine) and a.email = o.filed_as
    and a.teamup_id is not null;
  delete from teamup.customer_numbers where customer = any (mine);
  update teamup.customers o set asked_at = now() where o.linked_user is null and not o.id = any (mine)
    and exists (select 1 from teamup.addresses(o.id, null) a where a = any (there));
  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))');
  -- An address somebody else's record has too isn't closed, or everything of theirs would be dropped from then on.
  def := replace(def,
    '  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))',
    '  delete from teamup.closed_people where hash in (select teamup.closed_hash(a) from unnest(there) a
    where exists (select 1 from teamup.customers o where o.email = a and not o.id = any (mine))
      or exists (select 1 from teamup.customer_numbers o where o.email = a));
  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))');
  def := replace(def, 'where teamup.closed_hash(teamup.norm_email(pf.email)) is not null on conflict do nothing;',
    'where teamup.closed_hash(teamup.norm_email(pf.email)) is not null
    and not exists (select 1 from teamup.customers o where o.email = teamup.norm_email(pf.email)
      and not o.id = any (mine))
    and not exists (select 1 from teamup.customer_numbers o where o.email = teamup.norm_email(pf.email))
  on conflict do nothing;');
  def := replace(def, '    delete from teamup.attendances where email = c.filed_as;',
    '    there := there || array(select teamup.addresses(c.id, null));
    delete from teamup.attendances where email = c.filed_as;');
  def := replace(def, 'pf public.profiles; chk jsonb;',
    'pf public.profiles; there text[] := ''{}''; mine uuid[]; chk jsonb;');
  if def not like '%waits where email = c.filed_as%' or def not like '%teamup.addresses(c.id%'
      or def not like '%      or id in (select teamup.also_theirs%'
      or def not like '%or tc.id in (select teamup.also%' or def not like '%there text[]%'
      or def not like '%  mine := array(%'
      or def not like '%set asked_at = now()%'
      or def not like '%from unnest(there)%' or def not like '%o.email = teamup.norm_email(pf.email)%'
      or def not like '%''held:''%' or def like '%where email = c.email;%' or def not like '%if c.filed_as is not%' then
    raise exception 'closing an account reads differently now';
  end if;
  execute def;
end $close$;

-- Whose row in a report this is. An address leads to its one record, whatever name the row has now. With more people
-- there, it's the one with that name, and nobody's when none has it, or one would get another's membership.
create function teamup.report_owner(p_email text, p_name text, out customer uuid, out email text, out filed_as text,
  out nobody boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare em text := teamup.norm_email(p_email); cid uuid := teamup.find_customer(p_email); there uuid[]; r record;
begin
  there := array(select cid where cid is not null
    union select k.customer from teamup.customer_numbers k where k.email = em);
  select c.id, c.email, c.filed_as into r from teamup.customers c
    where c.id = any (there) and (cardinality(there) = 1 or teamup.name_fits(c.id, p_name)
      or exists (select 1 from teamup.customer_numbers k where k.customer = c.id
        and teamup.plain_name(k.name) = teamup.plain_name(p_name)))
    order by c.id is not distinct from cid desc, c.id limit 1;
  -- The record an import finds by the address itself needs nothing more.
  if r.id <> cid or cid is null then
    customer := r.id; email := r.email; filed_as := r.filed_as;
  end if;
  nobody := (r.id is null and cardinality(there) > 0)
    or teamup.is_closed(null, 'name|' || teamup.plain_name(p_name) || '|' || em);
end;
$$;
-- Whether the last report has a membership or pack that may be this person's, and waits for an admin: on a record that
-- may be them, or on their address with a name nobody there has. Until that is settled, nothing of theirs ends.
create function teamup.unsure(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from teamup.memberships m where m.status = 'active' and (
    m.email in (select c.filed_as from teamup.maybe_same(p_customer) o join teamup.customers c on c.id = o)
    or m.email in (select 'held:' || a from teamup.addresses(p_customer, null) a)));
$$;
select pg_temp.edit('teamup.apply(uuid,uuid)',
  'elsif ours.source = ''teamup'' and ours.teamup_customer = c.id and ours.status = ''active'' then',
  'elsif ours.source = ''teamup'' and ours.teamup_customer = c.id and ours.status = ''active''
      and not teamup.unsure(c.id) then');
select pg_temp.edit('teamup.apply(uuid,uuid)', 'and not (teamup_pack = any (packs)) loop',
  'and not (teamup_pack = any (packs)) and not teamup.unsure(c.id) loop');
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)', 'imp bigint; held int := 0;',
  'imp bigint; held int := 0;
  own record; others int := 0;');
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)',
  '    if p_kind = ''customer_list'' then
      perform teamup.upsert_customer(r, p_kind);',
  '    if em is not null then
      select * into own from teamup.report_owner(em, teamup.f(r, ''Full Name'', ''Customer'', ''Customer Name''));
      if own.nobody then
        others := others + 1;
        continue when p_kind <> ''memberships''
          or teamup.is_closed(null, ''name|'' || teamup.plain_name(teamup.f(r, ''Customer'')) || ''|'' || em);
        em := ''held:'' || em;
        r := jsonb_set(r, ''{Email}'', ''""'');
      end if;
      -- Their name and number came with the copy.
      continue when own.email is null and own.customer is not null and p_kind = ''customer_list'';
      if own.customer is not null then
        em := own.filed_as;
        r := jsonb_set(r, ''{Email}'', to_jsonb(coalesce(own.email, '''')));
      end if;
    end if;
    if p_kind = ''customer_list'' then
      perform teamup.upsert_customer(r, p_kind);');
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)',
  'continue when em is null or teamup.f(r, ''Name'') is null;',
  'continue when em is null or teamup.f(r, ''Name'') is null or teamup.is_closed(em);');
-- Which dates are the copy's is only known once it has worked.
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)', '  if p_replace then',
  '  if p_kind = ''attendances'' and not teamup.copying()
      and exists (select 1 from teamup.copy where on_at is not null) then
    raise exception
      ''The copy from TeamUp is on but not working right now. Wait until it is, or stop it, then upload this again.'';
  end if;
  if p_replace then');
select pg_temp.edit('public.coach_teamup_import(text,jsonb,boolean,text)', '''no_email_left_out'', held);',
  '''no_email_left_out'', held, ''other_people'', others);');
select pg_temp.edit('teamup.publish_import(uuid)', 'matched int; held int;', 'matched int; held int; others int;');
select pg_temp.edit('teamup.publish_import(uuid)', 'matched := 0; held := 0;', 'matched := 0; held := 0; others := 0;');
select pg_temp.edit('teamup.publish_import(uuid)', '        unmatched := unmatched ||',
  '        others := others + coalesce((chunk_result ->> ''other_people'')::int, 0);
        unmatched := unmatched ||');
select pg_temp.edit('teamup.publish_import(uuid)', '''held'', held,', '''held'', held, ''other_people'', others,');

select pg_temp.edit('public.teamup_practices()', 'c.email = x.email', 'c.filed_as = x.email');
-- Once the copy is on, TeamUp would still hold a spot that was only canceled here, also while the copy has trouble.
select pg_temp.edit('public.teamup_cancel_url(uuid)', 'st.teamup_signups_at is not null',
  '(st.teamup_signups_at is not null or exists (select 1 from teamup.copy k where k.on_at is not null))');
select pg_temp.edit('public.practice_to_push()', 'If you paid for it, that comes back in full.',
  'If you paid for it in this app, that comes back in full.');
select pg_temp.edit('public.my_data()', '''teamup_history'', public.my_teamup_history(),',
  '''teamup_history'', public.my_teamup_history(),
    ''teamup_waitlists'', coalesce((
      select jsonb_agg(jsonb_build_object(''class'', e.class_type, ''starts_at'', e.starts_at, ''place'', w.place)
             order by e.starts_at, e.id)
      from teamup.waits w join teamup.events e on e.id = w.event_id join teamup.customers c on c.filed_as = w.email
      where c.linked_user = me), ''[]''::jsonb),');

-- One person's spots here follow what TeamUp has. Part of teamup.apply, and all the copy does.
create function teamup.apply_spots(p_customer uuid, p_user uuid, out made int, out gone int)
language plpgsql security definer set search_path to 'public', 'teamup' as $$
declare c teamup.customers; a record; s record;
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
    select s2.id, s2.practice_id, exists (select 1 from teamup.attendances x where x.email = c.filed_as
        and x.practice_id = s2.practice_id and x.status = 'class canceled') as off
    from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where not teamup.stands_for(c.id, s2.practice_id) and s2.user_id = p_user
        and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed'
        and pr.starts_at > now() and not pr.cancelled
      and not exists (select 1 from teamup.attendances x where x.email = c.filed_as and x.practice_id = s2.practice_id
                      and x.status in ('registered', 'attended'))
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null,
        cancel_reason = case when s.off then 'practice_cancelled'
          when teamup.copying() then 'self' else 'coach' end,
        late_cancel = teamup.copying() and exists (select 1 from teamup.attendances x
          where x.email = c.filed_as and x.practice_id = s.practice_id and x.status = 'late cancelled')
    where id = s.id;
    insert into teamup.cancelled_spots (signup_id) values (s.id) on conflict (signup_id) do nothing;
    -- The rest of the practice is still on, so nothing else tells them. Also on a first copy: it's news.
    if s.off then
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

-- Two records an admin is asked about, when TeamUp's list has at least one of them.
create function teamup.undecided() returns table (a uuid, b uuid, reason text)
language sql stable security definer set search_path = '' as $$
  select h.a, h.b, h.reason from teamup.dupe_hints h
  where not exists (select 1 from teamup.not_same x where x.a = h.a and x.b = h.b)
    and exists (select 1 from teamup.customer_numbers n where n.customer in (h.a, h.b));
$$;
-- Records with the address of an account they weren't connected to: the name, or TeamUp's address now, is another.
create function teamup.by_hand() returns table (customer uuid, account uuid)
language sql stable security definer set search_path = '' as $$
  select c.id, u.id from auth.users u join public.profiles pf on pf.id = u.id and pf.closed_at is null
  join teamup.customers c on c.linked_user is null and not c.no_auto_link and (c.email = teamup.norm_email(u.email)
    or c.id in (select n.customer from teamup.customer_numbers n where n.email = teamup.norm_email(u.email)))
  where u.email_confirmed_at is not null and not exists (select 1 from teamup.customers o where o.linked_user = u.id)
    and teamup.to_connect(u.id) is null;
$$;


-- Saves one answer. Called only by teamup_copy_apply, which has loaded it into copied_events and copied_attendances. A
-- trial does everything at once, ends with TU001, and is undone.
create function teamup.copy_save(p_from timestamptz, p_to timestamptz, p_trial boolean) returns jsonb
language plpgsql security definer set search_path to 'public', 'teamup' as $_$
declare cp teamup.copy; began timestamptz := clock_timestamp(); first_time boolean; r record; p uuid; cid uuid;
  n_email int; n_all int; total int; recent int; changed text[] := '{}'; more text[]; done int := 0; saw jsonb;
  going bigint[]; came uuid[] := '{}'; quiet_now boolean; closed jsonb := '[]'; asks boolean;
  out_now int := 0; lost boolean; off_there boolean;
begin
  select * into cp from teamup.copy;
  update teamup.copy set on_at = coalesce(on_at, began) where true;
  first_time := cp.covers_from is null;
  -- What can't be a whole answer.
  if not exists (select 1 from pg_temp.copied_events e where teamup.class_kind(e.class_type) <> 'event')
     and (exists (select 1 from teamup.attendances a where a.status in ('registered', 'attended')
         and a.starts_at > now() and a.starts_at <= p_to)
       or exists (select 1 from public.practices pr where not pr.cancelled and pr.kind <> 'event'
         and pr.starts_at > now() and pr.starts_at <= p_to)) then
    raise exception 'TeamUp listed no practices, so nothing was changed.';
  end if;
  select count(*) filter (where teamup.norm_email(a.email) is null), count(*) into n_email, n_all
    from pg_temp.copied_attendances a;
  if n_all >= 4 and n_email * 2 > n_all then
    raise exception 'TeamUp left out the email address of % of % people, so nothing was changed.', n_email, n_all;
  end if;
  update pg_temp.copied_events e set listed = (select count(*) from pg_temp.copied_attendances a
    where a.event = e.id and a.status in ('registered', 'attended')) where true;
  create temp table if not exists had_spots (id uuid, customer uuid, practice uuid) on commit drop;
  create temp table if not exists missing (id bigint primary key, who text, practice uuid, event bigint, said text,
    since timestamptz, ok boolean, why text) on commit drop;
  create temp table if not exists last_minute (practice uuid, role text, taken int, off boolean) on commit drop;
  truncate pg_temp.had_spots, pg_temp.missing, pg_temp.last_minute;
  insert into pg_temp.last_minute
    select pr.id, x.role, public.spots_taken(pr.id, x.role), teamup.class_off(pr.id, x.role)
    from public.practices pr, (values ('field'), ('goalie')) x(role)
    where not pr.cancelled and public.first_to_claim(pr.starts_at);
  insert into pg_temp.had_spots select s.id, c.id, pr.id from public.signups s
    join public.practices pr on pr.id = s.practice_id join teamup.customers c on c.linked_user = s.user_id
    where s.from_teamup and s.paid_via = 'teamup' and s.status = 'confirmed' and not pr.cancelled
      and pr.starts_at > now() and pr.starts_at <= p_to;
  select count(*) into total from teamup.attendances a where a.status in ('registered', 'attended')
    and a.practice_id is not null and a.starts_at > now() and a.starts_at <= p_to;

  -- Spots change below at any practice still to come, and their waitlists move up.
  perform teamup.lock_practices();

  -- ---- Classes ----
  -- One that is newly canceled, or isn't called a practice anymore, stays as it was until that is settled below.
  update pg_temp.copied_events n set off = case
      when n.cancelled and t.cancelled is not true then 'cancelled'
      when not n.cancelled and not t.cancelled and t.practice_id is not null
        and teamup.class_kind(t.class_type) <> 'event' and teamup.class_kind(n.class_type) = 'event' then 'renamed' end
    from pg_temp.copied_events m left join teamup.events t on t.id = m.id
    where m.id = n.id and coalesce(t.starts_at, n.starts_at) > now();
  -- On again there. If another class has its practice by now, that one keeps it.
  update teamup.events t set practice_id = null from pg_temp.copied_events n
    where n.id = t.id and (t.cancelled or t.off_since is not null) and not n.cancelled and n.off is null
      and exists (select 1 from teamup.events o where o.practice_id = t.practice_id and o.role = t.role
        and o.id <> t.id and not o.cancelled
        and o.off_since is null);
  insert into teamup.events as t (id, class_type, starts_at, ends_at, venue, cancelled, max_spots, taken, waiting, url,
      role, off_since, off_why)
    select e.id, coalesce(e.class_type, ''), e.starts_at, e.ends_at, e.venue, e.cancelled and e.off is null,
      nullif(e.max_spots, 0), coalesce(e.taken, 0), coalesce(e.waiting, 0),
      case when e.url ~ '^https://([a-z0-9-]+\.)*goteamup\.com/[^[:space:]]*$' then e.url end,
      case when e.class_type ilike '%goalie%' then 'goalie' else 'field' end,
      case when e.off is not null then began end, e.off
    from pg_temp.copied_events e
  on conflict (id) do update set
    class_type = case when excluded.off_why is null then excluded.class_type else t.class_type end,
    role = case when excluded.off_why is null then excluded.role else t.role end,
    starts_at = case when excluded.off_why is null then excluded.starts_at else t.starts_at end,
    ends_at = case when excluded.off_why is null then excluded.ends_at else t.ends_at end,
    venue = excluded.venue, cancelled = excluded.cancelled, max_spots = excluded.max_spots, taken = excluded.taken,
    waiting = excluded.waiting, url = excluded.url,
    off_since = case when excluded.off_why is not null then coalesce(t.off_since, excluded.off_since) end,
    off_why = excluded.off_why,
    held_at = case when excluded.off_why is not null or excluded.cancelled then t.held_at end,
    cancelled_here_at = case when excluded.cancelled or excluded.off_why is not null then t.cancelled_here_at end;
  -- Gone from the list: one that is a practice here is asked about, and a settled one stays while Setup lists it.
  update teamup.events e set off_since = coalesce(e.off_since, began), off_why = 'gone'
    where e.starts_at > now() and e.starts_at <= p_to and e.practice_id is not null and not e.cancelled
      and not exists (select 1 from pg_temp.copied_events n where n.id = e.id);
  delete from teamup.events e where e.starts_at between p_from and p_to
    and not (e.starts_at > now() and e.practice_id is not null)
    and not exists (select 1 from pg_temp.copied_events n where n.id = e.id);

  perform teamup.match_classes(p_from, p_to);
  update teamup.events e set cancelled = true, off_since = null, off_why = null, held_at = null,
      cancelled_here_at = coalesce(e.cancelled_here_at, '-infinity')   -- here first, so reopening it here lasts
    where e.off_since is not null and (e.cancelled_here_at is not null
      or not exists (select 1 from public.practices pr where pr.id = e.practice_id and not pr.cancelled));

  -- Which ones are settled: canceled or replaced for long enough, or an admin agreed. More than two practices a day,
  -- and one that TeamUp doesn't call canceled and nothing replaced, wait for an admin. The others don't wait for them.
  -- Ones an admin agreed to or canceled here first have '-infinity' and don't count as today's.
  going := array(select e.id from teamup.events e where e.off_since is not null
    and (p_trial or e.id = any (cp.ok_classes)
      or ((e.off_why = 'cancelled' or teamup.class_on(e.practice_id, e.role))
        and e.off_since < began - teamup.cancel_wait(e.starts_at))));
  select count(distinct e.practice_id) into n_all from teamup.events e where not e.id = any (cp.ok_classes)
    and ((e.id = any (going) and not teamup.class_on(e.practice_id, e.role))
      or e.cancelled_here_at > began - interval '24 hours');
  asks := n_all > 2 or exists (select 1 from teamup.events e
    where e.off_since is not null and e.off_why <> 'cancelled' and not teamup.class_on(e.practice_id, e.role));
  if not p_trial then
    update teamup.events e set held_at = case when not teamup.class_on(e.practice_id, e.role)
          and (e.off_why <> 'cancelled' or (e.id = any (going) and n_all > 2)) then coalesce(e.held_at, began) end
      where e.off_since is not null and not e.id = any (cp.ok_classes);
    going := array(select e.id from teamup.events e where e.id = any (going)
      and (e.held_at is null or e.id = any (cp.ok_classes)));
  end if;
  update teamup.events set cancelled = true, off_since = null, off_why = null, held_at = null where id = any (going);
  -- Who was signed up for one is remembered, so they hear that it's off rather than that they left.
  with gone as (
    update teamup.attendances a set status = 'class canceled', missing_since = null, held = null, held_at = null,
      missing_ok = false
    from teamup.events e where e.id = any (going) and a.status in ('registered', 'attended') and a.starts_at > now()
      and (a.event_id = e.id or (a.event_id is null and a.practice_id = e.practice_id and a.role = e.role
        and not exists (select 1 from teamup.events o where o.practice_id = e.practice_id and o.role = e.role
          and not o.cancelled)))
    returning a.email
  ) select changed || coalesce(array_agg(email), '{}') into changed from gone;
  -- One that took a canceled one's place has its practice now.
  perform teamup.match_classes(p_from, p_to);
  saw := jsonb_build_object('off', coalesce((select jsonb_agg(to_jsonb(x)) from (
    select e.practice_id as practice, case when exists (select 1 from teamup.events o
        where o.practice_id = e.practice_id and not o.cancelled) then e.role end as role,
      count(distinct a.email) as people
    from teamup.events e left join teamup.attendances a on a.practice_id = e.practice_id and a.role = e.role
      and a.status = 'class canceled'
    where e.id = any (going) and teamup.class_off(e.practice_id, e.role) group by 1, 2) x), '[]'::jsonb));
  -- With no class left, the practice is canceled here too, and its players are told. If someone booked it here, an
  -- admin does it, so that their payment goes back (coach_teamup_copy lists it).
  for p in
    select e.practice_id from teamup.events e join public.practices pr on pr.id = e.practice_id
    where not pr.cancelled and pr.starts_at > now()
    group by e.practice_id having bool_and(e.cancelled) and bool_and(e.cancelled_here_at is null) order by 1
  loop
    perform public.lock_to_settle(null, p);   -- so nobody books it here between this check and canceling it
    continue when exists (select 1 from public.signups s where s.practice_id = p and not s.from_teamup
      and s.status in ('pending', 'confirmed'));
    perform practice_scheduling.cancel_practice_impl(p, null);
    update teamup.events set cancelled_here_at = case when id = any (cp.ok_classes) then '-infinity' else began end
      where practice_id = p;
  end loop;
  -- Off there and still on here: Setup lists it, and admins hear when it comes onto that list.
  update teamup.events e set held_at = case when x.listed then coalesce(e.held_at, began) end
    from (select v.id, v.starts_at > now() and teamup.class_off(v.practice_id, v.role) and exists (
        select 1 from public.practices pr where pr.id = v.practice_id and not pr.cancelled) as listed
      from teamup.events v where v.cancelled) x
    where x.id = e.id and x.listed <> (e.held_at is not null);

  -- ---- People ----
  delete from pg_temp.copied_attendances a
    where not exists (select 1 from pg_temp.copied_events e where e.id = a.event);
  update teamup.customer_numbers k set name = n.name, email = n.email from (
      select distinct on (a.customer) a.customer, a.name, teamup.norm_email(a.email) as email
      from pg_temp.copied_attendances a where a.customer is not null order by a.customer, a.id) n
    where n.customer = k.number and (k.name, k.email) is distinct from (n.name, n.email);
  -- A new number takes the record with its address only when the name fits and no other number has it. Everyone else
  -- gets a record of their own, and an admin can merge two.
  for r in
    select x.*, c.id as at_address, teamup.name_fits(c.id, x.name) as fits,
      exists (select 1 from teamup.customer_numbers k where k.customer = c.id) as numbered
    from (select distinct on (n.customer) n.customer, n.name, teamup.norm_email(n.email) as email
        from pg_temp.copied_attendances n where n.customer is not null
          and not exists (select 1 from teamup.customer_numbers k where k.number = n.customer)
        order by n.customer, n.id) x
      left join teamup.customers c on c.id = case when x.email is null then teamup.no_email_owner(x.name)
        else teamup.find_customer(x.email) end
    order by teamup.plain_name(x.name) = teamup.plain_name(teamup.account_name(c.linked_user)) desc nulls last,
      x.customer
  loop
    if teamup.is_closed(null, 'teamup:' || r.customer)
        or teamup.is_closed(null, 'name|' || teamup.plain_name(r.name) || '|' || r.email) then
      if exists (select 1 from auth.users u join public.profiles pf on pf.id = u.id and pf.closed_at is null
          where u.email_confirmed_at is not null and teamup.norm_email(u.email) = r.email
            and teamup.plain_name(teamup.account_name(u.id)) = teamup.plain_name(r.name)) then
        -- They have an account again.
        delete from teamup.closed_people where hash in (teamup.closed_hash('teamup:' || r.customer),
          teamup.closed_hash('name|' || teamup.plain_name(r.name) || '|' || r.email), teamup.closed_hash(r.email));
      else
        insert into teamup.closed_people (hash) values (teamup.closed_hash('teamup:' || r.customer))
          on conflict do nothing;
        if exists (select 1 from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
            where n.customer = r.customer and n.status in ('registered', 'attended') and e.starts_at > now()) then
          out_now := out_now + 1;
        end if;
        continue;
      end if;
    elsif r.email is not null and teamup.is_closed(r.email) then
      -- Somebody else by now, or an account closed before names were remembered: an admin knows.
      closed := closed || jsonb_build_object('number', r.customer, 'name', r.name);
      continue;
    end if;
    cid := null;
    if r.at_address is null and r.email is not null then
      cid := teamup.upsert_customer(jsonb_build_object('Email', r.email, 'Customer', coalesce(r.name, '')),
        'attendances');
    elsif r.fits and not exists (select 1 from teamup.customer_numbers k where k.customer = r.at_address) then
      cid := r.at_address;
    end if;
    if cid is null or exists (select 1 from teamup.customer_numbers k where k.customer = cid) then
      insert into teamup.customers (fingerprint, name, teamup_id)
        values ('teamup:' || r.customer, coalesce(r.name, ''), r.customer)
        on conflict (fingerprint) do update set name = excluded.name returning id into cid;
    end if;
    insert into teamup.customer_numbers (number, customer, name, email) values (r.customer, cid, r.name, r.email);
    update teamup.customers set teamup_id = r.customer where id = cid and teamup_id is null;
    came := came || cid;
    if r.at_address <> cid then
      -- A report put both under one address: what this person did before is theirs.
      update teamup.customers c set other_names = array(select o from unnest(c.other_names) o
          where teamup.plain_name(o) <> teamup.plain_name(r.name))
        where c.id = r.at_address and teamup.plain_name(r.name) <> '';
      update teamup.attendances a set email = 'teamup:' || r.customer from teamup.customers c
        where c.id = r.at_address and a.email = c.filed_as and a.teamup_id is null and a.starts_at <= now()
          and teamup.plain_name(a.customer_name) = teamup.plain_name(r.name) and teamup.plain_name(r.name) <> ''
          and not teamup.name_fits(c.id, r.name);
      if not exists (select 1 from teamup.customer_numbers k where k.customer = r.at_address and k.number <> r.customer)
          or exists (select 1 from teamup.customer_numbers k where k.customer = r.at_address and k.email = r.email) then
        insert into teamup.dupe_hints (a, b, reason) values (least(r.at_address, cid), greatest(r.at_address, cid),
          case when r.email is null then 'TeamUp has this name twice'
            else 'they use the same email address in TeamUp' end)
          on conflict (a, b) do update set reason = excluded.reason;
      end if;
    end if;
  end loop;
  -- New in TeamUp's list, with the name of exactly one person who isn't in it: maybe them with another address.
  insert into teamup.dupe_hints (a, b, reason)
    select least(x.id, x.other), greatest(x.id, x.other), 'TeamUp has this name with another email address'
    from (select c.id, min(o.id::text)::uuid as other from teamup.customers c
      join teamup.customers o on o.id <> c.id and teamup.name_fits(o.id, c.name)
        and not exists (select 1 from teamup.customer_numbers k where k.customer = o.id)
      where c.id = any (came) group by c.id having count(*) = 1) x
    on conflict (a, b) do nothing;
  -- The name TeamUp has now, and the address of someone who had none, unless it is another person's.
  update teamup.customers c set name = k.name from teamup.customer_numbers k
    where k.number = c.teamup_id and k.customer = c.id and btrim(k.name) <> '' and c.name <> k.name;
  for r in
    select distinct on (c.id) c.id, k.email from teamup.customer_numbers k join teamup.customers c on c.id = k.customer
    where c.email is null and k.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and not teamup.is_closed(k.email)
      and teamup.find_customer(k.email) is null and not exists (select 1 from teamup.customer_numbers o
        where o.email = k.email and o.customer <> c.id)
    order by c.id, k.number
  loop
    perform teamup.set_email(r.id, r.email);
  end loop;
  delete from pg_temp.copied_attendances a using jsonb_array_elements(closed) x
    where a.customer = (x ->> 'number')::bigint;
  update pg_temp.copied_attendances n set who = coalesce(
    (select c.filed_as from teamup.customer_numbers k join teamup.customers c on c.id = k.customer
      where k.number = n.customer),
    case when n.customer is null then teamup.resolve_email(n.email) end,
    'teamup:' || coalesce(n.customer::text, 'signup:' || n.id)) where true;

  -- ---- Signups ----
  -- Ones for a class that's off, or being asked about, stay as they are. Only the ones that changed are written, and
  -- one that would take away a spot waits below.
  delete from pg_temp.copied_attendances a using teamup.events e
    where e.id = a.event and (e.off_since is not null or (e.cancelled and a.status in ('registered', 'waitlisted')));
  for r in
    select n.*, e.starts_at, e.class_type, e.venue, a.id as had, a.status as was, a.email as was_email
    from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
    left join teamup.attendances a on a.teamup_id = n.id
    where n.status <> 'waitlisted' and (a.id is null or (a.status, a.event_id, a.starts_at, a.membership, a.class_type)
        is distinct from (n.status, n.event, e.starts_at, n.membership, e.class_type) or a.email <> n.who)
      and not (e.starts_at > now() and coalesce(a.status in ('registered', 'attended'), false)
        and n.status not in ('registered', 'attended'))
    order by n.id
  loop
    if r.had is null then
      insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, membership,
          booking_source, status, teamup_id, event_id, registered_at, here_at, here_by)
        select r.who, r.name, r.starts_at, r.class_type, r.venue,
          case when r.membership is not null then 'Membership' end, r.membership, r.source, r.status, r.id, r.event,
          -- New since the last copy, and not one a report had already.
          case when r.status = 'registered' and not first_time and not exists (select 1 from teamup.attendances o
            where o.email = r.who and o.starts_at = r.starts_at and o.teamup_id is null
              and o.status = 'registered') then now() end, h.here_at, h.here_by
        from (select 1) one left join lateral (select o.here_at, o.here_by from teamup.attendances o
          where o.email = r.who and o.starts_at = r.starts_at and o.here_at is not null limit 1) h on true;
    else
      update teamup.attendances set status = r.status, event_id = r.event, starts_at = r.starts_at,
        class_type = r.class_type, venue = r.venue, membership = r.membership,
        booking_method = case when r.membership is not null then 'Membership' end, email = r.who,
        customer_name = case when r.was_email <> r.who then r.name else customer_name end, kept_at = null,
        registered_at = case when r.status = 'registered' and (r.was <> 'registered' or r.was_email <> r.who) then now()
          else registered_at end
        where id = r.had;
    end if;
    changed := changed || r.who || r.was_email;
  end loop;
  with m as (
    update teamup.attendances a set practice_id = e.practice, role = e.role
    from (select v.id, v.role, pr.id as practice from teamup.events v
          left join public.practices pr on pr.id = v.practice_id and not pr.cancelled) e
    where e.id = a.event_id and (a.practice_id, a.role) is distinct from (e.practice, e.role)
    returning a.email
  ) select array_agg(email) into more from m;
  changed := changed || coalesce(more, '{}');

  -- What already happened stays, unless the same person's copied signup for it takes its place.
  delete from teamup.attendances a where a.starts_at between p_from and now()
    and not exists (select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id and n.status <> 'waitlisted')
    and exists (select 1 from pg_temp.copied_attendances n join teamup.events e on e.id = n.event
      where n.who = a.email and n.status <> 'waitlisted'
        and (e.starts_at = a.starts_at or e.practice_id = a.practice_id));
  update teamup.attendances a set kept_at = coalesce(a.kept_at, now()) where a.starts_at between p_from and now()
    and a.kept_at is null and a.status <> 'class canceled'
    and not exists (select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id);
  update teamup.attendances a set kept_at = null where a.kept_at is not null
    and exists (select 1 from pg_temp.copied_attendances n where n.id = a.teamup_id);

  -- Upcoming ones the answer doesn't have. One the same person's other signup replaces goes at once: they lose nothing.
  insert into pg_temp.missing (id, who, practice, event, said, since, ok)
    select a.id, a.email, a.practice_id, coalesce(a.event_id, (select e.id from teamup.events e
        where e.practice_id = a.practice_id and e.role = a.role and not e.cancelled order by e.id limit 1)),
      n.status, a.missing_since, a.missing_ok
    from teamup.attendances a left join pg_temp.copied_attendances n on n.id = a.teamup_id and n.status <> 'waitlisted'
    where a.status in ('registered', 'attended') and a.starts_at > now() and a.starts_at <= p_to
      and coalesce(n.status not in ('registered', 'attended'), true);
  with d as (
    delete from teamup.attendances a using pg_temp.missing m where m.id = a.id and exists (
      select 1 from teamup.attendances b join pg_temp.copied_attendances n on n.id = b.teamup_id
      where b.email = a.email and b.id <> a.id and n.status in ('registered', 'attended')
        and case when a.practice_id is null then b.starts_at = a.starts_at else b.practice_id = a.practice_id end)
    returning a.id, a.email
  ), x as (delete from pg_temp.missing m using d where d.id = m.id)
  select changed || coalesce(array_agg(email), '{}') into changed from d;
  -- A class being asked about keeps everyone, and so does someone who may be in the list under another number.
  delete from pg_temp.missing m
    where exists (select 1 from teamup.events e where e.id = m.event and e.off_since is not null)
    or exists (select 1 from teamup.attendances a join teamup.customers c on c.filed_as = a.email
      where a.id = m.id and a.teamup_id is null and teamup.stands_for(c.id, a.practice_id));
  update teamup.attendances a set missing_since = null, held = null, held_at = null, missing_ok = false
    where (a.missing_since is not null or a.missing_ok)
      and not exists (select 1 from pg_temp.missing m where m.id = a.id);
  update teamup.attendances a set missing_since = began from pg_temp.missing m where m.id = a.id and m.since is null
    and not m.ok;
  delete from teamup.lost_spots l where l.at < began - interval '24 hours' or l.starts_at <= now()
    or exists (select 1 from teamup.attendances a where a.starts_at = l.starts_at
      and a.status in ('registered', 'attended') and md5(a.email || '|' || extract(epoch from a.starts_at)) = l.key);
  select count(*) into recent from teamup.lost_spots;
  -- A second answer agrees. What an admin is asked first: a practice that empties, a class with fewer people listed
  -- than TeamUp counts, and ten or more in a day when that's over a fifth of everyone.
  delete from pg_temp.missing m where m.since is null and not m.ok and not p_trial;
  update pg_temp.missing m set why = case
      when (select count(distinct a.email) from teamup.attendances a where a.practice_id = m.practice
          and a.status in ('registered', 'attended')) >= 3
        and not exists (select 1 from teamup.attendances a where a.practice_id = m.practice
          and a.status in ('registered', 'attended') and not exists (select 1 from pg_temp.missing o where o.id = a.id))
        then 'empty'
      when exists (select 1 from pg_temp.copied_events e where e.id = m.event and e.taken > e.listed) then 'short'
      when x.n + recent >= 10 and (x.n + recent) * 5 > total + recent then 'many' end
    from (select count(*) as n from pg_temp.missing o where o.practice is not null and o.said is null and not o.ok) x
    where m.practice is not null and m.said is null and not m.ok;
  saw := saw || jsonb_build_object('total', total,
    'big', asks or exists (select 1 from pg_temp.missing where why is not null),
    'rows', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from pg_temp.missing m),
    'classes', to_jsonb(array(select x from unnest(going) x order by x)),
    'gone', coalesce((select jsonb_agg(distinct jsonb_build_object('customer', c.id, 'practice', m.practice,
        'why', m.why))
      from pg_temp.missing m left join teamup.customers c on c.filed_as = m.who where m.practice is not null),
      '[]'::jsonb));
  if not p_trial then
    update teamup.attendances a set held = m.why, held_at = case when m.why is not null
      then coalesce(a.held_at, began) end from pg_temp.missing m where m.id = a.id;
    delete from pg_temp.missing where why is not null;
  end if;
  insert into teamup.lost_spots (key, starts_at, at)
    select distinct md5(a.email || '|' || extract(epoch from a.starts_at)), a.starts_at, began
    from pg_temp.missing m join teamup.attendances a on a.id = m.id
    where m.practice is not null and m.said is null and not m.ok on conflict (key) do update set at = excluded.at;
  update teamup.attendances a set status = m.said, missing_since = null from pg_temp.missing m
    where m.id = a.id and m.said is not null;
  delete from teamup.attendances a using pg_temp.missing m where m.id = a.id and m.said is null;
  select changed || coalesce(array_agg(who), '{}') into changed from pg_temp.missing;

  delete from teamup.waits where true;
  insert into teamup.waits (event_id, email, place)
    select distinct on (n.event, n.who) n.event, n.who, n.place from pg_temp.copied_attendances n
    where n.status = 'waitlisted' and not teamup.is_closed(n.who)
    order by n.event, n.who, n.place;

  update teamup.copy set worked_at = clock_timestamp(), ended_at = clock_timestamp(), failure = null,
    on_at = coalesce(on_at, began), covers_from = p_from, covers_to = p_to, left_out = closed,
    stay_out = out_now,
    -- An admin's OK is for a class that is off now, not for the next time.
    ok_classes = array(select e.id from teamup.events e where e.id = any (ok_classes) and e.off_since is not null),
    no_email = (select count(distinct c.id) from teamup.customers c join teamup.attendances a on a.email = c.filed_as
      where c.email is null and a.starts_at > now() and a.status = 'registered'),
    practices = (select count(distinct (starts_at, teamup.class_kind(class_type))) from teamup.events
                 where not cancelled and starts_at > now() and role = 'field'
                   and teamup.class_kind(class_type) <> 'event'),
    signups = (select count(*) from teamup.attendances
               where teamup_id is not null and status = 'registered' and starts_at > now())
    where true;
  -- Something new waits for an admin: they hear at once, and then at most once an hour.
  if not p_trial and coalesce(cp.told_at < began - interval '1 hour', true) then
    lost := exists (select 1 from teamup.attendances where held_at > coalesce(cp.told_at, '-infinity'))
      or exists (select 1 from teamup.events where held_at > coalesce(cp.told_at, '-infinity') and not cancelled);
    off_there := exists (select 1 from teamup.events where held_at > coalesce(cp.told_at, '-infinity') and cancelled);
    if lost or off_there then
      perform public.tell_admins('The copy from TeamUp needs a look', concat_ws(' ',
        case when lost then 'TeamUp''s list leaves out more than usual. Nobody lost a spot.' end,
        case when off_there then 'TeamUp canceled a class at a practice that is still on here.' end,
        'Look in Club tools, Setup, Copy from TeamUp.'), true);
      update teamup.copy set told_at = began where true;
    end if;
  end if;

  quiet_now := cp.quiet or first_time;
  perform set_config('teamup.quiet', case when quiet_now then 'on' else '' end, true);
  -- Someone TeamUp mentions for the first time can already have an account here.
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
          and not pr.cancelled and pr.starts_at > now() and not teamup.stands_for(c.id, pr.id)
          and not exists (select 1 from teamup.attendances a where a.email = c.filed_as
            and a.practice_id = pr.id and a.status in ('registered', 'attended'))));
  for r in select id, linked_user from teamup.customers where copy_changed_at is not null and linked_user is not null
      order by copy_changed_at, id limit case when p_trial then null else 60 end loop
    perform teamup.apply_spots(r.id, r.linked_user);
    update teamup.customers set copy_changed_at = null where id = r.id;
    done := done + 1;
  end loop;
  perform set_config('teamup.quiet', '', true);
  -- Once everyone is up to date, spots that opened go to whoever is waiting for them, also when the one who left has no
  -- account here.
  if quiet_now and not exists (select 1 from teamup.customers
      where copy_changed_at is not null and linked_user is not null) then
    update teamup.copy set quiet = false where true;
    quiet_now := false;
    truncate pg_temp.last_minute;   -- nobody heard yet
  end if;
  if not quiet_now and not p_trial then
    -- Full again, so the next spot that opens is a new one, also for someone told a moment ago.
    update public.signups w set open_told_at = null from public.practices pr
      where pr.id = w.practice_id and w.status = 'waitlist' and w.open_told_at is not null
        and not pr.cancelled and public.first_to_claim(pr.starts_at)
        and public.spots_taken(pr.id, w.role) >= case w.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    -- In the last minutes everyone waiting is told, so only when this answer opened a spot.
    for p in select pr.id from public.practices pr where not pr.cancelled and pr.starts_at > now()
        and (not public.first_to_claim(pr.starts_at)
          or not exists (select 1 from pg_temp.last_minute l where l.practice = pr.id)
          or exists (select 1 from pg_temp.last_minute l where l.practice = pr.id
            and not teamup.class_off(pr.id, l.role) and (l.off or public.spots_taken(pr.id, l.role) < l.taken)))
        and exists (select 1 from public.signups w where w.practice_id = pr.id and w.status = 'waitlist') order by pr.id
    loop
      perform public.promote_waitlist(p);
    end loop;
  end if;

  if p_trial then
    -- Anyone here whose spot went, also when no signup of theirs did.
    saw := saw || jsonb_build_object('gone', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
      select jsonb_array_elements(saw -> 'gone') as x
      union select jsonb_build_object('customer', h.customer, 'practice', h.practice, 'why', null)
        from pg_temp.had_spots h join public.signups s on s.id = h.id and s.status = 'cancelled'
        where s.cancel_reason is distinct from 'practice_cancelled' and not exists (
          select 1 from jsonb_array_elements(saw -> 'gone') g where g ->> 'customer' = h.customer::text
            and g ->> 'practice' = h.practice::text)) y));
    saw := saw || jsonb_build_object('lost', jsonb_array_length(saw -> 'gone'),
      'key', md5((saw -> 'rows')::text || (saw -> 'classes')::text || (saw -> 'gone')::text),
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
      'left_out', jsonb_array_length(closed), 'stay_out', out_now,
      'same', (select count(*) from teamup.undecided()),
      'by_hand', (select count(*) from teamup.by_hand()));
    raise exception using errcode = 'TU001', message = 'trial', detail = saw;
  end if;
  return jsonb_build_object('changed', cardinality(changed), 'brought_up_to_date', done,
    'no_email', (select no_email from teamup.copy));
end;
$_$;


create or replace function public.teamup_copy_apply(
  p_run text, p_from timestamptz, p_to timestamptz, p_events jsonb, p_attendances jsonb
) returns jsonb language plpgsql security definer set search_path to 'public', 'teamup' set lock_timeout to '5s' as $$
declare cp teamup.copy; why text;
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
    off text, listed int not null default 0) on commit drop;
  create temp table if not exists copied_attendances (id bigint primary key, event bigint, customer bigint, email text,
    name text, status text, membership text, source text, place int, who text) on commit drop;
  truncate pg_temp.copied_events, pg_temp.copied_attendances;
  insert into pg_temp.copied_events select e.id, e.class_type, e.starts_at, e.ends_at, e.venue,
      coalesce(e.cancelled, false), e.max_spots, e.taken, e.waiting, e.url
    from jsonb_to_recordset(p_events) as e(id bigint, class_type text, starts_at timestamptz, ends_at timestamptz,
      venue text, cancelled boolean, max_spots int, taken int, waiting int, url text);
  insert into pg_temp.copied_attendances select a.* from jsonb_to_recordset(p_attendances) as a(id bigint, event bigint,
    customer bigint, email text, name text, status text, membership text, source text, place int);

  return teamup.copy_save(p_from, p_to, cp.on_at is null);
exception when sqlstate 'TU001' then
  get stacked diagnostics why = pg_exception_detail;
  update teamup.copy set trial_at = null, trial = why::jsonb, trial_done_at = clock_timestamp(),
    ended_at = clock_timestamp(), failure = null where true;
  return jsonb_build_object('trial', true);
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
    trial_at = null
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
    failure = null where on_at is null;
  if not found then raise exception 'It''s already copying. Stop it to check first.'; end if;
end;
$$;


-- What waits for an admin: signups that would go, and classes that are off. Its key is what was on their screen.
create function teamup.held() returns jsonb
language sql stable security definer set search_path = '' as $$
  with a as (select x.* from teamup.attendances x
    where x.held is not null and not x.missing_ok and x.starts_at > now()),
  e as (select x.* from teamup.events x where x.held_at is not null and not x.cancelled
    and x.starts_at > now()
    and not exists (select 1 from teamup.copy k where x.id = any (k.ok_classes)))
  select case when exists (select 1 from a) or exists (select 1 from e) then jsonb_build_object(
    'key', md5(coalesce((select string_agg(a.id::text, ',' order by a.id) from a), '') || '|'
      || coalesce((select string_agg(e.id::text, ',' order by e.id) from e), '')),
    'gone', coalesce((select jsonb_agg(distinct jsonb_build_object('customer', c.id, 'practice', a.practice_id,
      'why', a.held)) from a left join teamup.customers c on c.filed_as = a.email), '[]'::jsonb),
    'off', coalesce((select jsonb_agg(jsonb_build_object('practice', e.practice_id, 'role', case when exists (
        select 1 from teamup.events o where o.practice_id = e.practice_id and not o.cancelled and o.held_at is null)
        then e.role end, 'why', e.off_why, 'people', (select count(distinct x.email) from teamup.attendances x
          where x.practice_id = e.practice_id and x.role = e.role and x.status in ('registered', 'attended')))) from e),
      '[]'::jsonb)) end;
$$;
create function public.coach_accept_teamup_copy(p_seen text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  perform 1 from teamup.copy where on_at is not null for update;
  if not found or teamup.held() ->> 'key' is distinct from p_seen then
    raise exception 'TeamUp''s list changed since you opened this. Look at it again first.';
  end if;
  update teamup.copy set tried_at = null, ok_classes = ok_classes || array(
    select id from teamup.events where held_at is not null and not cancelled and starts_at > now()) where true;
  delete from teamup.lost_spots where true;   -- those are agreed to too
  update teamup.attendances set missing_ok = true where held is not null and starts_at > now();
end;
$$;
-- Someone in TeamUp whose address is a closed account's: an admin says whether it's the same person, who stays out.
create function public.coach_teamup_left_out(p_number bigint, p_add boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare who text; cid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_add is null then raise exception 'Choose whether to add them.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  select coalesce(x ->> 'name', '') into who from teamup.copy k, jsonb_array_elements(k.left_out) x
    where (x ->> 'number')::bigint = p_number for update of k;
  if not found then raise exception 'They aren''t on this list anymore. Reload the page.'; end if;
  if p_add then
    insert into teamup.customers (fingerprint, name, teamup_id) values ('teamup:' || p_number, who, p_number)
      returning id into cid;
    insert into teamup.customer_numbers (number, customer, name) values (p_number, cid, who);
  else
    insert into teamup.closed_people (hash) values (teamup.closed_hash('teamup:' || p_number)) on conflict do nothing;
  end if;
  update teamup.copy k set tried_at = null, left_out = coalesce((select jsonb_agg(x)
    from jsonb_array_elements(k.left_out) x where (x ->> 'number')::bigint <> p_number), '[]') where true;
end;
$$;

-- Setup asks about these. Someone with an open account at one of the addresses isn't one of them: they're connected by
-- hand, or already stay out.
create function teamup.to_ask() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from teamup.customers c where c.asked_at is not null and c.linked_user is null
    and not exists (select 1 from auth.users u join public.profiles pf on pf.id = u.id and pf.closed_at is null
      where u.email_confirmed_at is not null
        and teamup.norm_email(u.email) in (select teamup.addresses(c.id, null)));
$$;


-- Someone who closed their account had this record's address, and it has another name. If it's them, it goes, and they
-- stay out; if it isn't, it stays.
create function public.coach_teamup_asked(p_customer uuid, p_same boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c teamup.customers; there text[]; open_at uuid[]; p uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_same is null then raise exception 'Choose whether it''s the same person.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  perform teamup.lock_practices();
  select * into c from teamup.customers where id = p_customer for update;
  if c.id is null or c.id not in (select teamup.to_ask()) then
    raise exception 'They aren''t on this list anymore. Reload the page.';
  end if;
  if not p_same then
    update teamup.customers set asked_at = null where id = c.id;
    perform public.log_action((select auth.uid()), 'teamup_asked', null, null,
      'Kept a TeamUp record: it isn''t the person who closed their account.');
    return;
  end if;
  there := array(select teamup.addresses(c.id, null));
  -- Only the name Setup asked about stays out. Another one on the record can be somebody else, so an admin is asked
  -- when TeamUp has them (coach_teamup_left_out).
  insert into teamup.closed_people (hash)
    select teamup.closed_hash(h) from (select 'teamup:' || n.number as h from teamup.customer_numbers n
        where n.customer = c.id and (n.number = c.teamup_id or teamup.plain_name(n.name) = teamup.plain_name(c.name))
      union select 'name|' || teamup.plain_name(c.name) || '|' || a from unnest(there) a
        where teamup.plain_name(c.name) <> ''
      union select c.fingerprint where c.fingerprint is not null
      union select a from unnest(there) a where not exists (select 1 from teamup.customers o
          where o.id <> c.id and a in (select teamup.addresses(o.id, null)))) y
    on conflict do nothing;
  open_at := array(select distinct a.practice_id from teamup.attendances a where a.email = c.filed_as
    and a.practice_id is not null and a.starts_at > now() and a.status in ('registered', 'attended') order by 1);
  delete from usawp.run_people rp where exists (select 1 from jsonb_array_elements(coalesce(rp.candidates, '[]')) e
    where e ->> 'kind' = 'teamup' and e ->> 'id' = c.id::text);
  update public.activity_log set subject_name = 'Closed account',
      summary = case when subject_name <> '' then replace(summary, subject_name, 'Closed account') else summary end
    where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo')
      and details ->> 'kind' = 'teamup' and details ->> 'record' = c.id::text;
  update public.activity_log set summary = 'Combined two TeamUp records into one.'
    where action = 'teamup_merged' and exists (select 1 from unnest(c.other_names || c.name) x
      where btrim(x) <> '' and position(x in summary) > 0);
  if c.filed_as is not null then
    delete from teamup.attendances where email = c.filed_as;
    delete from teamup.waits where email = c.filed_as;
    delete from teamup.invoices where email = c.filed_as;
    delete from teamup.memberships where email = c.filed_as;
    delete from teamup.account_credits where email = c.filed_as;
  end if;
  delete from teamup.memberships m where m.email in (select 'held:' || a from unnest(there) a)
    and teamup.plain_name(m.customer_name) in (select teamup.plain_name(x) from unnest(c.other_names || c.name) x);
  delete from teamup.customers where id = c.id;
  perform public.log_action((select auth.uid()), 'teamup_asked', null, null,
    'Deleted a TeamUp record of someone who closed their account.');
  foreach p in array open_at loop perform public.promote_waitlist(p); end loop;
end;
$$;

drop function public.coach_set_teamup_copy(boolean);
create function public.coach_set_teamup_copy(p_on boolean, p_seen text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c teamup.copy; ok bigint[];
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
  if (c.on_at is not null) = p_on then return; end if;
  -- Nothing from before counts as a first answer. Starting accepts what the check showed, and only that.
  ok := case when p_on then array(select jsonb_array_elements_text(c.trial -> 'rows')::bigint) else '{}' end;
  update teamup.attendances set missing_since = null, held = null, held_at = null, missing_ok = id = any (ok)
    where missing_since is not null or missing_ok or id = any (ok);
  update teamup.events set off_since = null, off_why = null, held_at = null where off_since is not null;
  update teamup.copy set on_at = case when p_on then clock_timestamp() end, on_by = (select auth.uid()),
    tried_at = null, failure = null, trial_at = null, quiet = p_on, left_out = '[]', stay_out = 0, told_at = null,
    ok_classes = case when p_on then array(select jsonb_array_elements_text(c.trial -> 'classes')::bigint)
      else '{}' end, trial = null, trial_done_at = null where true;
  delete from teamup.lost_spots where true;
  if not p_on then delete from teamup.waits where true; end if;
end;
$$;

-- What a check or a question holds are ids, so a closed account leaves no name behind. Here they get names.
create function teamup.with_names(p_found jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_found is not null then p_found - 'rows' - 'classes' || jsonb_build_object(
    'off', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at,
        'role', x ->> 'role', 'people', x -> 'people', 'why', x ->> 'why') order by pr.starts_at, x ->> 'role')
      from jsonb_array_elements(p_found -> 'off') x join public.practices pr on pr.id = (x ->> 'practice')::uuid),
      '[]'::jsonb)) || (select jsonb_object_agg(k.list, coalesce((
        select jsonb_agg(jsonb_build_object('name', coalesce(teamup.shown_name((x ->> 'customer')::uuid),
            'Someone with no name in TeamUp'), 'id', pr.id, 'title', pr.title, 'starts_at', pr.starts_at,
            'why', x ->> 'why') order by pr.starts_at, teamup.shown_name((x ->> 'customer')::uuid))
          from jsonb_array_elements(p_found -> k.list) x join public.practices pr on pr.id = (x ->> 'practice')::uuid
          where x ->> 'customer' is null
            or exists (select 1 from teamup.customers c where c.id = (x ->> 'customer')::uuid)), '[]'::jsonb))
      from (values ('gone'), ('gave_up')) k(list)) end;
$$;

select pg_temp.edit('public.coach_teamup_copy()', '''no_email'', c.no_email,', '''no_email'', c.no_email,
    ''address'', (select teamup_url is not null from public.settings where id = 1),
    ''checking'', coalesce(c.trial_at > now() - interval ''10 minutes'', false),
    ''stuck'', coalesce(c.trial_at <= now() - interval ''10 minutes'', false),
    ''held'', case when c.on_at is not null then teamup.with_names(teamup.held()) end,
    ''trial'', case when c.on_at is null and c.trial_done_at > now() - interval ''1 day'' then
      teamup.with_names(c.trial) || jsonb_build_object(''at'', c.trial_done_at) end,
    ''left_out'', c.left_out, ''stay_out'', c.stay_out,
    ''asked'', coalesce((select jsonb_agg(jsonb_build_object(''id'', k.id, ''name'', teamup.shown_name(k.id),
        ''also'', to_jsonb(array(select o from unnest(k.other_names) o
          where teamup.plain_name(o) not in ('''', teamup.plain_name(k.name)))))
        order by teamup.shown_name(k.id), k.id)
      from teamup.customers k where k.id in (select teamup.to_ask())), ''[]''::jsonb),
    ''same'', coalesce((select jsonb_agg(jsonb_build_object(''a'', teamup.shown_name(d.a), ''b'',
        teamup.shown_name(d.b), ''why'', d.reason) order by teamup.shown_name(d.a), d.a, d.b)
      from teamup.undecided() d where c.on_at is not null),
      ''[]''::jsonb),
    ''by_hand'', coalesce((select jsonb_agg(jsonb_build_object(''name'', teamup.shown_name(d.customer), ''account'',
        public.person_name(d.account)) order by teamup.shown_name(d.customer), d.account)
      from teamup.by_hand() d), ''[]''::jsonb),
    ''alone'', coalesce((select jsonb_agg(teamup.shown_name(k.id) order by teamup.shown_name(k.id))
      from teamup.customers k where c.on_at is not null and k.email is null and k.linked_user is null
        and exists (select 1 from teamup.attendances a where a.email = k.filed_as and a.starts_at > now()
          and a.status = ''registered'')
        and not exists (select 1 from teamup.undecided() d where k.id in (d.a, d.b))), ''[]''::jsonb),
    ''kept'', coalesce((select jsonb_agg(jsonb_build_object(''name'', k.name, ''starts_at'', k.starts_at)
        order by k.starts_at desc, k.name)
      from (select coalesce(teamup.shown_name(x.id), nullif(btrim(a.customer_name), ''''),
          ''Someone with no name in TeamUp'') as name, a.starts_at
        from teamup.attendances a left join teamup.customers x on x.filed_as = a.email
        where c.on_at is not null and a.kept_at is not null
        order by a.starts_at desc, a.id limit 200) k), ''[]''::jsonb),
    ''other'', coalesce((select jsonb_agg(k.class_type order by k.class_type) from (select distinct e.class_type
      from teamup.events e where c.on_at is not null and not e.cancelled and e.starts_at > now()
        and teamup.class_kind(e.class_type) = ''event'') k), ''[]''::jsonb),
    ''waits_hidden'', c.on_at is not null and not exists (select 1 from teamup.waits)
      and exists (select 1 from teamup.events e where e.waiting > 0 and not e.cancelled and e.starts_at > now()),');
-- A practice shows as canceled in TeamUp when one of its classes is, and says which.
select pg_temp.edit('public.coach_teamup_copy()',
  '''cancel'', coalesce((select jsonb_agg(jsonb_build_object(''id'', pr.id, ',
  '''cancel'', coalesce((select jsonb_agg(jsonb_build_object(''role'', (select min(e.role) from teamup.events e
          where e.practice_id = pr.id and e.cancelled and teamup.class_off(pr.id, e.role)
            and exists (select 1 from teamup.events o where o.practice_id = pr.id and not o.cancelled)),
          ''id'', pr.id, ');
select pg_temp.edit('public.coach_teamup_copy()',
  'and exists (select 1 from teamup.events e where e.practice_id = pr.id and e.cancelled_here_at is null)
        and not exists (select 1 from teamup.events e where e.practice_id = pr.id and not e.cancelled)',
  'and exists (select 1 from teamup.events e where e.practice_id = pr.id and e.cancelled
          and teamup.class_off(pr.id, e.role))');

revoke all on function teamup.gave_up(uuid, uuid, timestamptz), teamup.free_practice(bigint),
  teamup.class_off(uuid, text), teamup.cancel_wait(timestamptz), teamup.plain_name(text), teamup.account_name(uuid),
  teamup.name_fits(uuid, text), teamup.shown_name(uuid), teamup.maybe_same(uuid), teamup.stands_for(uuid, uuid),
  teamup.to_connect(uuid), teamup.refuse_class_off(), teamup.addresses(uuid, text), teamup.also_theirs(uuid),
  teamup.report_owner(text, text), teamup.unsure(uuid), teamup.class_on(uuid, text), teamup.undecided(),
  teamup.by_hand(), teamup.to_ask(), teamup.held(), teamup.with_names(jsonb),
  teamup.disconnected_theirs(uuid), teamup.settle_class(),
  public.coach_teamup_asked(uuid, boolean),
  teamup.match_classes(timestamptz, timestamptz), teamup.apply_spots(uuid, uuid),
  teamup.copy_save(timestamptz, timestamptz, boolean), public.coach_set_teamup_address(text),
  public.coach_try_teamup_copy(), public.coach_accept_teamup_copy(text), public.coach_teamup_left_out(bigint, boolean),
  public.coach_set_teamup_copy(boolean, text) from public, anon, authenticated;
grant execute on function public.coach_set_teamup_address(text), public.coach_try_teamup_copy(),
  public.coach_accept_teamup_copy(text), public.coach_teamup_left_out(bigint, boolean),
  public.coach_teamup_asked(uuid, boolean), public.coach_set_teamup_copy(boolean, text)
  to authenticated, service_role;
