-- 030: combining TeamUp records that belong to one person.
--
-- James (Dec 16): people who appear on more than one TeamUp row are combined, sessions, payments and memberships
-- together, but only after he confirms each pair. Nothing here combines records on its own:
--   * coach_teamup_duplicates() lists likely pairs with the evidence for and against (same name, phone or birthday;
--     the emails file pointing at someone who already has that email);
--   * a coach presses Merge (coach_teamup_merge) or "Not the same person" (coach_teamup_not_same);
--   * connecting a second TeamUp record to an account that already has one says they are the same person, so the two
--     are combined (the site asks first).
-- A merge is remembered. The other record's email and no-email fingerprint become aliases of the combined record, so:
--   * the next TeamUp upload adds that person's rows to the combined record instead of bringing the second one back;
--   * signing up with either email connects the whole history;
--   * closing the account keeps every one of those emails and fingerprints out of later uploads.
-- Changes from 006: the emails file no longer combines records by itself. A name whose email already belongs to another
-- TeamUp person is listed for review instead, and a coach typing an email that another TeamUp person has is told to
-- merge them.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists teamup.aliases (
  key text primary key,                         -- 'email:<lower-case email>' or 'fp:<name|birthday|phone>'
  customer uuid not null references teamup.customers (id) on delete cascade,
  added_at timestamptz not null default now(),
  added_by uuid references public.profiles (id) on delete set null
);
create index if not exists tu_aliases_customer on teamup.aliases (customer);
create index if not exists tu_aliases_added_by on teamup.aliases (added_by);

-- Pairs a coach said are two different people: not suggested again.
create table if not exists teamup.not_same (
  a uuid not null references teamup.customers (id) on delete cascade,
  b uuid not null references teamup.customers (id) on delete cascade,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
create index if not exists tu_not_same_b on teamup.not_same (b);
create index if not exists tu_not_same_decided_by on teamup.not_same (decided_by);

-- Pairs an import pointed at (the emails file gave someone an email another TeamUp person already has).
create table if not exists teamup.dupe_hints (
  a uuid not null references teamup.customers (id) on delete cascade,
  b uuid not null references teamup.customers (id) on delete cascade,
  reason text not null,
  added_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
create index if not exists tu_dupe_hints_b on teamup.dupe_hints (b);

-- What the other record brought that the next Customer List upload would otherwise overwrite.
alter table teamup.customers add column if not exists merged_events_count int not null default 0;
alter table teamup.customers add column if not exists merged_last_seen timestamptz;

alter table teamup.aliases enable row level security;
alter table teamup.not_same enable row level security;
alter table teamup.dupe_hints enable row level security;
revoke all on teamup.aliases, teamup.not_same, teamup.dupe_hints from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Finding a person by any of their emails
-- ---------------------------------------------------------------------------

-- The TeamUp person with this email, as their own email or one remembered from a merge.
create or replace function teamup.find_customer(p_email text) returns uuid
language sql stable security definer set search_path = public, teamup as $$
  select coalesce((select id from teamup.customers where email = teamup.norm_email(p_email)),
                  (select customer from teamup.aliases where key = 'email:' || teamup.norm_email(p_email)));
$$;

-- The email that a TeamUp row with this email is filed under: the combined record's email after a merge.
create or replace function teamup.resolve_email(p_email text) returns text
language sql stable security definer set search_path = public, teamup as $$
  select coalesce((select c.email from teamup.aliases a join teamup.customers c on c.id = a.customer
                   where a.key = 'email:' || teamup.norm_email(p_email) and c.email is not null),
                  teamup.norm_email(p_email));
$$;

-- ---------------------------------------------------------------------------
-- Importing people: rows for a merged-away record fill gaps in the combined one
-- ---------------------------------------------------------------------------

create or replace function teamup.upsert_customer(j jsonb, p_src text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare
  em text := teamup.norm_email(j ->> 'Email');
  nm text := coalesce(teamup.f(j, 'Full Name', 'Customer', 'Customer Name'), '');
  dob date := teamup.day(teamup.f(j, 'Date of birth', 'Date of Birth'));
  ph text := teamup.f(j, 'Phone', 'Phone Number');
  lst boolean := p_src = 'customer_list';
  kid boolean := false; fp text; c teamup.customers;
  via_alias boolean := false;   -- this row belongs to a record that was merged into c
begin
  -- James: nobody on the team is under 18, so a TeamUp birthday that says so is wrong. Leave it out; the player
  -- enters their birthday when they confirm their details.
  if dob is not null and dob > (now() at time zone 'America/Los_Angeles')::date - interval '18 years' then
    dob := null; kid := true;
  end if;
  if em is null then
    if not lst or nm = '' then return null; end if;
    fp := teamup.norm_name(nm) || '|' || coalesce(dob::text, '') || '|' || coalesce(regexp_replace(ph, '\D', '', 'g'), '');
    select * into c from teamup.customers where fingerprint = fp;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'fp:' || fp;
      via_alias := c.id is not null;
    end if;
  else
    select * into c from teamup.customers where email = em;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'email:' || em;
      via_alias := c.id is not null;
    end if;
  end if;
  if c.id is null then
    insert into teamup.customers (email, fingerprint, name) values (em, fp, nm) returning * into c;
  end if;

  if via_alias then
    -- The combined record keeps its own values; the other record's row only fills what is missing. TeamUp's
    -- per-record totals (spend, counts, last booking) are left to the combined record's own row.
    update teamup.customers set
      other_names = case when nm <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                              and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                         then other_names || nm else other_names end,
      phone = coalesce(phone, ph),
      usaw_number = coalesce(usaw_number, teamup.f(j, 'USAWP #')),
      gender = case when lst then gender else coalesce(gender, teamup.f(j, 'Gender')) end,
      pronouns = coalesce(pronouns, teamup.f(j, 'Pronouns')),
      address_line1 = coalesce(address_line1, teamup.f(j, 'Address Line 1')),
      address_line2 = coalesce(address_line2, teamup.f(j, 'Address Line 2')),
      city = coalesce(city, teamup.f(j, 'City')),
      region = coalesce(region, teamup.f(j, 'Region')),
      postcode = coalesce(postcode, teamup.f(j, 'Postcode')),
      country = coalesce(country, teamup.f(j, 'Country')),
      marketing_preference = coalesce(marketing_preference, teamup.f(j, 'Marketing Preference')),
      birthday = coalesce(birthday, dob),
      birthday_left_out = (birthday_left_out or kid) and coalesce(birthday, dob) is null,
      emergency_name = coalesce(emergency_name, teamup.f(j, 'Emergency Contact Name')),
      emergency_relationship = coalesce(emergency_relationship, teamup.f(j, 'Emergency Contact Relationship')),
      emergency_phone = coalesce(emergency_phone, teamup.f(j, 'Emergency Contact Phone')),
      in_customer_list = in_customer_list or lst,
      updated_at = now()
    where id = c.id;
    return c.id;
  end if;

  update teamup.customers set
    name = case when name = '' then nm else name end,
    other_names = case when nm <> '' and name <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                            and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                       then other_names || nm else other_names end,
    phone = coalesce(ph, phone),
    usaw_number = coalesce(teamup.f(j, 'USAWP #'), usaw_number),
    -- The Customer List's Gender column is TeamUp's binary field: not kept. Gender comes from the other exports.
    gender = case when lst then gender else coalesce(teamup.f(j, 'Gender'), gender) end,
    pronouns = coalesce(teamup.f(j, 'Pronouns'), pronouns),
    address_line1 = coalesce(teamup.f(j, 'Address Line 1'), address_line1),
    address_line2 = coalesce(teamup.f(j, 'Address Line 2'), address_line2),
    city = coalesce(teamup.f(j, 'City'), city),
    region = coalesce(teamup.f(j, 'Region'), region),
    postcode = coalesce(teamup.f(j, 'Postcode'), postcode),
    country = coalesce(teamup.f(j, 'Country'), country),
    marketing_preference = coalesce(teamup.f(j, 'Marketing Preference'), marketing_preference),
    birthday = coalesce(dob, birthday),
    birthday_left_out = (birthday_left_out or kid) and coalesce(dob, birthday) is null,
    emergency_name = coalesce(teamup.f(j, 'Emergency Contact Name'), emergency_name),
    emergency_relationship = coalesce(teamup.f(j, 'Emergency Contact Relationship'), emergency_relationship),
    emergency_phone = coalesce(teamup.f(j, 'Emergency Contact Phone'), emergency_phone),
    sign_up_date = case when lst then coalesce(teamup.day(j ->> 'Sign Up Date'), sign_up_date) else sign_up_date end,
    registration_blocked = case when lst then teamup.yes(teamup.f(j, 'Registration Blocked', 'Has Registration Block')) else registration_blocked end,
    failed_payments = case when lst then teamup.yes(teamup.f(j, 'Failed Payments', 'Has Failed Payments')) else failed_payments end,
    active_memberships = case when lst then teamup.f(j, 'Active Customer Memberships', 'Memberships') else active_memberships end,
    total_spend_cents = case when lst then teamup.money(j ->> 'Total Spend') else total_spend_cents end,
    last_payment_cents = case when lst then teamup.money(j ->> 'Last Payment Amount') else last_payment_cents end,
    events_count = case when lst then nullif(regexp_replace(coalesce(teamup.f(j, '# Events with Registered or Attended Status', 'Total Registrations'), ''), '\D', '', 'g'), '')::int
                        else events_count end,
    next_registration = case when lst then teamup.ts(j ->> 'Next Registration - Starts At') else next_registration end,
    last_registration = case when lst then teamup.ts(j ->> 'Last Registration - Starts At') else last_registration end,
    notes = case when lst then teamup.clean_notes(teamup.f(j, 'Customer Issues', 'Issues')) else notes end,
    in_customer_list = in_customer_list or lst,
    updated_at = now()
  where id = c.id;
  return c.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Combining two records
-- ---------------------------------------------------------------------------

-- Combine p_drop into p_keep. Everything the other record had moves over: TeamUp sessions, payments, memberships and
-- account credits, what was already carried over to an account, and its connection to an account. The caller brings a
-- connected person up to date afterwards (teamup.apply). Coaches decide; this never runs on its own.
create or replace function teamup.merge(p_keep uuid, p_drop uuid) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare k teamup.customers; d teamup.customers; moved_fp text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then raise exception 'Choose two different TeamUp people.'; end if;
  -- Lock both in a fixed order so two merges at once cannot deadlock.
  perform 1 from teamup.customers where id in (p_keep, p_drop) order by id for update;
  select * into k from teamup.customers where id = p_keep;
  select * into d from teamup.customers where id = p_drop;
  if k.id is null or d.id is null then raise exception 'No such TeamUp person.'; end if;
  if k.linked_user is not null and d.linked_user is not null and k.linked_user <> d.linked_user then
    raise exception 'These two TeamUp records are connected to different accounts. Disconnect one first.';
  end if;

  -- The other record's TeamUp rows are filed under the combined record's email (if it has none, it takes theirs).
  if d.email is not null and k.email is not null then
    update teamup.attendances set email = k.email where email = d.email;
    update teamup.invoices set email = k.email where email = d.email;
    update teamup.memberships set email = k.email where email = d.email;
    update teamup.account_credits set email = k.email where email = d.email;
  end if;
  update public.memberships set teamup_customer = k.id where teamup_customer = d.id;
  update public.credits set teamup_customer = k.id where teamup_customer = d.id;
  update teamup.aliases set customer = k.id where customer = d.id;
  -- Review notes about the other record: suggestions it was part of are worked out again from the combined record.
  delete from teamup.dupe_hints where d.id in (a, b);
  delete from teamup.not_same where d.id in (a, b);
  delete from teamup.customers where id = d.id;    -- its email and fingerprint are unique: free them first

  -- Remember the other record, so later uploads add to this one and either email connects it. A record with an email
  -- is found by its email; a no-email fingerprint is kept only as an alias, so that person's no-email Customer List
  -- row fills gaps instead of overwriting the row TeamUp has under the email.
  moved_fp := case when k.email is null and d.email is not null then k.fingerprint end;
  insert into teamup.aliases (key, customer, added_by)
  select x, k.id, auth.uid()
  from unnest(array[case when d.email is not null and k.email is not null then 'email:' || d.email end,
                    'fp:' || d.fingerprint, 'fp:' || moved_fp]) x
  where x is not null
  on conflict (key) do update set customer = excluded.customer;

  update teamup.customers set
    email = coalesce(email, d.email),
    fingerprint = case when moved_fp is not null then null else fingerprint end,
    name = case when name = '' then d.name else name end,
    other_names = (
      select coalesce(array_agg(x order by o), '{}')
      from (select distinct on (teamup.norm_name(x)) x, o
            from unnest(k.other_names || array[d.name] || d.other_names) with ordinality u(x, o)
            where teamup.norm_name(x) <> '' and teamup.norm_name(x) <> teamup.norm_name(case when k.name = '' then d.name else k.name end)
            order by teamup.norm_name(x), o) s),
    phone = coalesce(phone, d.phone), usaw_number = coalesce(usaw_number, d.usaw_number),
    gender = coalesce(gender, d.gender), pronouns = coalesce(pronouns, d.pronouns),
    address_line1 = coalesce(address_line1, d.address_line1), address_line2 = coalesce(address_line2, d.address_line2),
    city = coalesce(city, d.city), region = coalesce(region, d.region), postcode = coalesce(postcode, d.postcode),
    country = coalesce(country, d.country), marketing_preference = coalesce(marketing_preference, d.marketing_preference),
    birthday = coalesce(birthday, d.birthday),
    birthday_left_out = (birthday_left_out or d.birthday_left_out) and coalesce(birthday, d.birthday) is null,
    emergency_name = coalesce(emergency_name, d.emergency_name),
    emergency_relationship = coalesce(emergency_relationship, d.emergency_relationship),
    emergency_phone = coalesce(emergency_phone, d.emergency_phone),
    sign_up_date = least(sign_up_date, d.sign_up_date),
    registration_blocked = case when registration_blocked or d.registration_blocked then true
                                else coalesce(registration_blocked, d.registration_blocked) end,
    failed_payments = case when failed_payments or d.failed_payments then true else coalesce(failed_payments, d.failed_payments) end,
    active_memberships = nullif(concat_ws(', ', active_memberships, d.active_memberships), ''),
    merged_events_count = merged_events_count + coalesce(d.events_count, 0) + d.merged_events_count,
    merged_last_seen = greatest(merged_last_seen, d.last_registration, d.merged_last_seen),
    notes = nullif(concat_ws('; ', notes, case when d.notes is distinct from notes then d.notes end), ''),
    in_customer_list = in_customer_list or d.in_customer_list,
    linked_user = coalesce(linked_user, d.linked_user),
    linked_at = coalesce(linked_at, d.linked_at), linked_by = coalesce(linked_by, d.linked_by),
    no_auto_link = no_auto_link or d.no_auto_link,
    updated_at = now()
  where id = k.id;

  perform public.log_action(public.current_actor(), 'teamup_merged', coalesce(k.linked_user, d.linked_user), null,
    'Combined two TeamUp records into one: ' || coalesce(nullif(k.name, ''), 'a TeamUp person')
    || case when teamup.norm_name(d.name) <> teamup.norm_name(k.name) and d.name <> '' then ' and ' || d.name else ' (twice)' end);
  return k.id;
end;
$$;

-- A TeamUp person is deleted only when their account is closed (a merge moves the aliases away first): keep every email
-- and fingerprint they were known by out of later uploads, not just the record's own.
create or replace function teamup.forget_aliases() returns trigger
language plpgsql security definer set search_path = teamup, public as $$
begin
  insert into teamup.closed_people (hash)
  select teamup.closed_hash(substr(key, strpos(key, ':') + 1)) from teamup.aliases where customer = old.id
  on conflict do nothing;
  return old;
end;
$$;
drop trigger if exists aa_forget_aliases on teamup.customers;
create trigger aa_forget_aliases before delete on teamup.customers for each row execute function teamup.forget_aliases();

-- Give a person without an email their email. An email another TeamUp person already has is refused: if they are the
-- same person, a coach merges them.
create or replace function teamup.set_email(p_customer uuid, p_email text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare em text := teamup.norm_email(p_email); c teamup.customers; o uuid;
begin
  if em is null or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not an email address.'; end if;
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.email = em then return c.id; end if;
  if c.email is not null then raise exception 'This person already has an email (%).', c.email; end if;
  o := teamup.find_customer(em);
  if o is not null and o <> c.id then
    raise exception 'Another TeamUp person (%) already has that email. If they are the same person, merge them instead.',
      coalesce(nullif((select name from teamup.customers where id = o), ''), 'no name');
  end if;
  update teamup.customers set email = em, updated_at = now() where id = c.id;
  return c.id;
end;
$$;

-- Connect a TeamUp person to an account. If the account already has a TeamUp record, the two are the same person:
-- they are combined, and the combined record is brought up to date.
create or replace function teamup.link(p_customer uuid, p_user uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; other uuid; before public.profiles; after public.profiles;
begin
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.linked_user is not null and c.linked_user <> p_user then
    raise exception 'This TeamUp record is already connected to another account.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such account.'; end if;
  select id into other from teamup.customers where linked_user = p_user and id <> c.id order by linked_at nulls last, id limit 1;
  if other is not null then
    perform teamup.merge(other, c.id);
    select * into c from teamup.customers where id = other for update;
  end if;
  update teamup.customers set linked_user = p_user, linked_at = coalesce(linked_at, now()), linked_by = p_by, no_auto_link = false
  where id = c.id;
  select * into before from public.profiles where id = p_user;
  update public.profiles p set
    first_name = case when p.first_name = '' then split_part(trim(c.name), ' ', 1) else p.first_name end,
    last_name = case when p.last_name = '' then regexp_replace(trim(c.name), '^\S+\s*', '') else p.last_name end,
    phone = coalesce(p.phone, c.phone), birthday = coalesce(p.birthday, c.birthday),
    gender = coalesce(p.gender, c.gender), pronouns = coalesce(p.pronouns, c.pronouns),
    address_line1 = coalesce(p.address_line1, c.address_line1), address_line2 = coalesce(p.address_line2, c.address_line2),
    city = coalesce(p.city, c.city), region = coalesce(p.region, c.region), postcode = coalesce(p.postcode, c.postcode),
    country = coalesce(p.country, c.country),
    emergency_name = coalesce(p.emergency_name, c.emergency_name),
    emergency_relationship = coalesce(p.emergency_relationship, c.emergency_relationship),
    emergency_phone = coalesce(p.emergency_phone, c.emergency_phone),
    usaw_number = coalesce(p.usaw_number, c.usaw_number),
    marketing_preference = coalesce(p.marketing_preference, c.marketing_preference)
  where p.id = p_user
  returning p.* into after;
  -- Anything filled in from TeamUp: the player confirms their details before signing up.
  if row(after.*) is distinct from row(before.*) then
    update public.profiles set profile_confirmed_at = null where id = p_user;
  end if;
  return teamup.apply(c.id, p_user);
end;
$$;

-- Connect every unconnected TeamUp person whose email (or an email remembered from a merge) matches a verified account,
-- unless a coach disconnected them. If two accounts match one combined record, the one with the record's own email
-- wins, then the older account.
create or replace function teamup.auto_link() returns int
language plpgsql security definer set search_path = public, teamup as $$
declare r record; n int := 0;
begin
  for r in
    with uu as materialized (
      select u.id, u.created_at, teamup.norm_email(u.email) as em, teamup.find_customer(u.email) as customer
      from auth.users u join public.profiles pf on pf.id = u.id
      where u.email_confirmed_at is not null
        and not exists (select 1 from teamup.customers x where x.linked_user = u.id))
    select uu.customer, uu.id as user_id from uu join teamup.customers c on c.id = uu.customer
    where c.linked_user is null and not c.no_auto_link
    order by coalesce(uu.em = c.email, false) desc, uu.created_at, uu.id
  loop
    continue when exists (select 1 from teamup.customers where id = r.customer and linked_user is not null)
               or exists (select 1 from teamup.customers where linked_user = r.user_id);
    perform teamup.link(r.customer, r.user_id, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- When an account's email is verified (or changed), connect its TeamUp history automatically. Never blocks sign-in.
create or replace function teamup.on_auth_user() returns trigger
language plpgsql security definer set search_path = public, teamup as $$
declare cid uuid;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then return null; end if;
  if exists (select 1 from teamup.customers where linked_user = new.id) then return null; end if;
  cid := teamup.find_customer(new.email);
  if cid is not null and exists (select 1 from teamup.customers where id = cid and linked_user is null and not no_auto_link)
     and exists (select 1 from public.profiles where id = new.id) then
    perform teamup.link(cid, new.id, null);
  end if;
  return null;
exception when others then
  raise warning 'TeamUp auto-connect skipped for %: %', new.id, sqlerrm;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Imports: rows for a merged-away email go to the combined record; the emails file no longer merges on its own
-- ---------------------------------------------------------------------------

create or replace function public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean default false,
  p_file text default null) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare r jsonb; need text[]; k text; n int := 0; em text; cands uuid[]; o uuid; matched int := 0;
  unmatched jsonb := '[]'; ambiguous jsonb := '[]'; review jsonb := '[]'; imp bigint;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  need := case p_kind
    when 'customer_list' then array['Full Name', 'Email']
    when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
    when 'attendances' then array['Email', 'Date', 'Time', 'Class Type', 'Status']
    when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
    when 'account_credits' then array['Email', 'Balance']
    when 'emails' then array['Name', 'Email'] end;
  if need is null then raise exception 'Unknown TeamUp file type: %', p_kind; end if;
  if jsonb_array_length(p_rows) > 0 then
    foreach k in array need loop
      if not (p_rows -> 0) ? k then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.', replace(p_kind, '_', ' '), k;
      end if;
    end loop;
  end if;
  if p_replace then
    case p_kind
      when 'memberships' then delete from teamup.memberships where true;
      when 'attendances' then delete from teamup.attendances where true;
      when 'invoices' then delete from teamup.invoices where true;
      when 'account_credits' then delete from teamup.account_credits where true;
      else null;
    end case;
    insert into teamup.imports (kind, file_name, imported_by) values (p_kind, p_file, auth.uid()) returning id into imp;
  else
    select id into imp from teamup.imports where kind = p_kind order by id desc limit 1;
    if imp is null then
      insert into teamup.imports (kind, file_name, imported_by) values (p_kind, p_file, auth.uid()) returning id into imp;
    end if;
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    em := teamup.norm_email(r ->> 'Email');
    if p_kind = 'emails' then
      continue when em is null or teamup.f(r, 'Name') is null;
      select array_agg(id) into cands from teamup.customers
      where email is null and (teamup.norm_name(name) = teamup.norm_name(r ->> 'Name')
                               or teamup.norm_name(r ->> 'Name') = any (array(select teamup.norm_name(x) from unnest(other_names) x)));
      o := teamup.find_customer(em);
      if coalesce(cardinality(cands), 0) = 1 and o is null then
        perform teamup.set_email(cands[1], em);
        matched := matched + 1;
      elsif coalesce(cardinality(cands), 0) = 1 then
        -- That email already belongs to another TeamUp person: probably the same person twice. A coach confirms first.
        insert into teamup.dupe_hints (a, b, reason)
        values (least(cands[1], o), greatest(cands[1], o), 'the emails file gives them the same email')
        on conflict (a, b) do update set reason = excluded.reason;
        review := review || jsonb_build_object('name', r ->> 'Name', 'email', em);
      elsif coalesce(cardinality(cands), 0) > 1 then
        ambiguous := ambiguous || jsonb_build_object('name', r ->> 'Name', 'email', em, 'people', cardinality(cands));
      elsif o is not null then
        matched := matched + 1;                                  -- already there with this email
      else
        unmatched := unmatched || jsonb_build_object('name', r ->> 'Name', 'email', em);
      end if;
      n := n + 1;
      continue;
    end if;
    if p_kind = 'customer_list' then
      perform teamup.upsert_customer(r, p_kind);
      n := n + 1;
      continue;
    end if;
    continue when em is null;
    perform teamup.upsert_customer(r, p_kind);
    em := teamup.resolve_email(em);
    case p_kind
      when 'memberships' then
        insert into teamup.memberships (email, customer_name, membership, type, status, start_date, renewal_date, expiration_date,
                                        processor, other_active)
        values (em, teamup.f(r, 'Customer'), coalesce(teamup.f(r, 'Membership'), ''), lower(teamup.f(r, 'Type')),
                lower(teamup.f(r, 'Status')), teamup.day(r ->> 'Start Date'), teamup.day(r ->> 'Renewal Date'),
                teamup.day(r ->> 'Expiration Date'), teamup.f(r, 'Processor'), teamup.f(r, 'Other Active Memberships'));
      when 'attendances' then
        insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, instructors, booking_method, membership,
                                        booking_source, status)
        values (em, teamup.f(r, 'Customer'), teamup.local_ts(r ->> 'Date', r ->> 'Time'), teamup.f(r, 'Class Type'),
                teamup.f(r, 'Venue'), teamup.f(r, 'Instructors'), teamup.f(r, 'Booking Method'), teamup.f(r, 'Membership'),
                teamup.f(r, 'Booking Source'), lower(teamup.f(r, 'Status')));
      when 'invoices' then
        insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, customer_membership,
                                     description, processor, discount_code, discount_cents, subtotal_cents, credit_cents,
                                     refunds_cents, refund_at)
        values (em, teamup.f(r, 'Customer'), lower(teamup.f(r, 'Status')), teamup.day(r ->> 'Invoice date'),
                teamup.money(r ->> 'Total'), teamup.ts(r ->> 'Payment date'), teamup.f(r, 'Customer Membership'),
                teamup.f(r, 'Description'), teamup.f(r, 'Processor'), teamup.f(r, 'Discount code'),
                teamup.money(teamup.f(r, 'Discounts', 'Discount')), teamup.money(r ->> 'Subtotal'), teamup.money(r ->> 'Credit'),
                teamup.money(r ->> 'Refunds'), teamup.ts(r ->> 'Refund Date'));
      when 'account_credits' then
        insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo)
        values (em, teamup.f(r, 'Customer'), teamup.f(r, 'Created'), teamup.money(r ->> 'Amount'), teamup.money(r ->> 'Balance'),
                teamup.f(r, 'Memo'));
    end case;
    n := n + 1;
  end loop;
  update teamup.imports set rows = rows + n, imported_at = now() where id = imp;
  return jsonb_build_object('kind', p_kind, 'rows', n, 'matched', matched, 'unmatched', unmatched, 'ambiguous', ambiguous,
                            'review', review);
end;
$$;

-- ---------------------------------------------------------------------------
-- Coach tools
-- ---------------------------------------------------------------------------

-- One side of a possible duplicate: enough for a coach to decide, nothing more.
create or replace function teamup.dupe_side(p_customer uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'email', c.email, 'other_names', to_jsonb(c.other_names),
    'also_emails', coalesce((select jsonb_agg(substr(a.key, 7) order by a.key) from teamup.aliases a
                             where a.customer = c.id and a.key like 'email:%'), '[]'::jsonb),
    'phone', c.phone, 'birthday', c.birthday, 'in_customer_list', c.in_customer_list,
    'sessions', greatest(coalesce(c.events_count, 0) + c.merged_events_count, coalesce(s.n, 0)),
    'first_session', s.first_at, 'last_session', greatest(c.last_registration, c.merged_last_seen, s.last_at),
    'active_memberships', coalesce((select jsonb_agg(distinct m.membership) from teamup.memberships m
                                    where m.email = c.email and m.status = 'active'), '[]'::jsonb),
    'linked', c.linked_user is not null,
    'linked_name', case when c.linked_user is not null then public.person_name(c.linked_user) end)
  from teamup.customers c
  left join lateral (select count(*) filter (where a.status in ('attended', 'registered') and a.starts_at < now())::int as n,
                            min(a.starts_at) as first_at, max(a.starts_at) filter (where a.starts_at < now()) as last_at
                     from teamup.attendances a where a.email = c.email) s on true
  where c.id = p_customer;
$$;

-- Likely pairs of TeamUp records for one person, with what matches and what differs. Suggested when two records share
-- a name (or another spelling), a phone number, a birthday with a first or last name, or an import pointed at them;
-- pairs a coach said are different people are left out. At most 300 pairs, strongest first. The candidate pairs come
-- from equality joins; what matches and differs is then read off the two records' own columns (no search per pair),
-- so this stays fast even when many people share a first name or a birthday.
create or replace function public.coach_teamup_duplicates()
returns table (a jsonb, b jsonb, matches text[], differences text[], can_merge boolean)
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  with people as materialized (
    select c.id, c.email, c.birthday, c.linked_user,
      array(select distinct teamup.norm_name(x) from unnest(array[c.name] || c.other_names) x where teamup.norm_name(x) <> '') as nms,
      case when length(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g')) >= 9
           then right(regexp_replace(c.phone, '\D', '', 'g'), 10) end as ph,
      split_part(teamup.norm_name(c.name), ' ', 1) as first_nm,
      regexp_replace(teamup.norm_name(c.name), '^.* ', '') as last_nm
    from teamup.customers c
  ), names as materialized (
    select p.id, x as nm from people p, unnest(p.nms) x
  ), pairs as (
    select least(x.id, y.id) as pa, greatest(x.id, y.id) as pb from names x join names y on y.nm = x.nm and y.id <> x.id
    union
    select least(x.id, y.id), greatest(x.id, y.id) from people x join people y on y.ph = x.ph and y.id <> x.id
    union
    select x.id, y.id from people x join people y
      on y.birthday = x.birthday and x.id < y.id and (y.first_nm = x.first_nm or y.last_nm = x.last_nm)
    union
    select h.a, h.b from teamup.dupe_hints h
  ), judged as (
    select p.pa, p.pb, ca.linked_user as la, cb.linked_user as lb,
      array_remove(array[
        case when ca.nms && cb.nms then 'same name' end,
        case when ca.ph = cb.ph then 'same phone number' end,
        case when ca.birthday = cb.birthday then 'same birthday' end,
        h.reason
      ], null) as m,
      array_remove(array[
        case when ca.birthday <> cb.birthday then 'different birthdays' end,
        case when ca.ph <> cb.ph then 'different phone numbers' end,
        case when ca.email is not null and cb.email is not null then 'two different emails' end,
        case when ca.linked_user is not null and cb.linked_user is not null and ca.linked_user <> cb.linked_user
             then 'connected to two different accounts' end
      ], null) as dif
    from pairs p
    join people ca on ca.id = p.pa
    join people cb on cb.id = p.pb
    left join teamup.dupe_hints h on h.a = p.pa and h.b = p.pb
    where not exists (select 1 from teamup.not_same ns where ns.a = p.pa and ns.b = p.pb)
  ), top as (
    select j.*, (select lower(name) from teamup.customers where id = j.pa) as sort_name from judged j
    order by cardinality(j.m) desc, cardinality(j.dif), sort_name, j.pa, j.pb
    limit 300
  )
  select teamup.dupe_side(t.pa), teamup.dupe_side(t.pb), t.m, t.dif, not (t.la is not null and t.lb is not null and t.la <> t.lb)
  from top t
  order by cardinality(t.m) desc, cardinality(t.dif), t.sort_name, t.pa, t.pb;
end;
$$;

-- Combine two TeamUp records a coach confirmed are one person. The record to keep is chosen for them: the one connected
-- to an account, then the one with an email, then the one with more sessions.
create or replace function public.coach_teamup_merge(p_a uuid, p_b uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare ca teamup.customers; cb teamup.customers; keep uuid; drop_id uuid; na int; nb int; kept teamup.customers; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into ca from teamup.customers where id = p_a;
  select * into cb from teamup.customers where id = p_b;
  if ca.id is null or cb.id is null then raise exception 'No such TeamUp person.'; end if;
  if ca.id = cb.id then raise exception 'Choose two different TeamUp people.'; end if;
  select count(*) into na from teamup.attendances where email = ca.email;
  select count(*) into nb from teamup.attendances where email = cb.email;
  keep := case
    when (ca.linked_user is not null) <> (cb.linked_user is not null) then case when ca.linked_user is not null then ca.id else cb.id end
    when (ca.email is not null) <> (cb.email is not null) then case when ca.email is not null then ca.id else cb.id end
    when na + coalesce(ca.events_count, 0) >= nb + coalesce(cb.events_count, 0) then ca.id
    else cb.id end;
  drop_id := case when keep = ca.id then cb.id else ca.id end;
  perform teamup.merge(keep, drop_id);
  select * into kept from teamup.customers where id = keep;
  if kept.linked_user is not null then
    res := teamup.apply(kept.id, kept.linked_user);
  end if;
  perform teamup.auto_link();     -- the other email may belong to a verified account
  select * into kept from teamup.customers where id = keep;
  return jsonb_build_object('kept', kept.id, 'name', kept.name, 'email', kept.email,
                            'connected', kept.linked_user is not null, 'applied', res);
end;
$$;

-- "Not the same person": stop suggesting this pair.
create or replace function public.coach_teamup_not_same(p_a uuid, p_b uuid) returns void
language plpgsql security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_a is null or p_b is null or p_a = p_b then raise exception 'Choose two different TeamUp people.'; end if;
  insert into teamup.not_same (a, b, decided_by) values (least(p_a, p_b), greatest(p_a, p_b), auth.uid())
  on conflict (a, b) do nothing;
end;
$$;

-- A coach giving someone an email by hand: the merged record is brought up to date if it is connected.
create or replace function public.coach_teamup_set_email(p_customer uuid, p_email text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare id uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  id := teamup.set_email(p_customer, p_email);
  perform teamup.auto_link();
  return id;
end;
$$;

-- Everyone imported, now with the other emails each is known by after a merge, and sessions that count both records.
drop function if exists public.coach_teamup_people();
create function public.coach_teamup_people()
returns table (id uuid, name text, email text, other_names text[], phone text, birthday date, birthday_left_out boolean,
  usaw_number text, odd_usaw boolean, notes text, in_customer_list boolean, events_count int, last_seen timestamptz,
  linked_user uuid, linked_name text, linked_email text, linked_at timestamptz, linked_by_coach boolean, no_auto_link boolean, applied jsonb,
  entitlements jsonb, flags text[], also_emails text[])
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.name, c.email, c.other_names, c.phone, c.birthday, c.birthday_left_out,
    c.usaw_number, coalesce(c.usaw_number, '') <> '' and c.usaw_number !~ '^\d{6,7}$', c.notes, c.in_customer_list,
    greatest(coalesce(c.events_count, 0) + c.merged_events_count,
             (select count(*)::int from teamup.attendances a where a.email = c.email and a.status in ('attended', 'registered'))),
    greatest(c.last_registration, c.merged_last_seen,
             (select max(a.starts_at) from teamup.attendances a where a.email = c.email and a.starts_at < now())),
    c.linked_user, trim(pf.first_name || ' ' || pf.last_name), pf.email, c.linked_at, c.linked_by is not null, c.no_auto_link, c.applied,
    teamup.entitlements(c.id),
    array_remove(array[
      case when c.email is null then 'no email' end,
      case when exists (select 1 from teamup.customers x where x.id <> c.id and teamup.norm_name(x.name) = teamup.norm_name(c.name)) then 'same name as someone else' end,
      case when cardinality(c.other_names) > 0 then 'more than one name' end,
      case when (select count(*) from teamup.memberships m where m.email = c.email and m.status = 'active'
                 and m.membership !~* '^\s*tsunami (member|waitlist)') > 1 then 'more than one active membership' end,
      case when c.birthday_left_out then 'birthday left out: TeamUp had them under 18' end,
      case when c.failed_payments then 'failed payments in TeamUp' end,
      case when c.registration_blocked then 'registration blocked in TeamUp' end,
      case when (select coalesce(sum(balance_cents), 0) from teamup.account_credits ac where ac.email = c.email) > 0 then 'account credit balance' end
    ], null),
    array(select substr(a.key, 7) from teamup.aliases a where a.customer = c.id and a.key like 'email:%' order by a.key)
  from teamup.customers c left join public.profiles pf on pf.id = c.linked_user
  order by lower(c.name), c.email nulls last;
end;
$$;

revoke execute on function public.coach_teamup_people(), public.coach_teamup_duplicates(),
  public.coach_teamup_merge(uuid, uuid), public.coach_teamup_not_same(uuid, uuid) from public, anon;
grant execute on function public.coach_teamup_people(), public.coach_teamup_duplicates(),
  public.coach_teamup_merge(uuid, uuid), public.coach_teamup_not_same(uuid, uuid) to authenticated;
