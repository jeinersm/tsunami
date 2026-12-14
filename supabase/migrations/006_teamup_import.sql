-- 006: Moving over from TeamUp.
--
-- Coaches upload TeamUp's CSV exports in Coach tools at switch-over (Customer List, Customer Memberships, All
-- Attendances, Invoices, Account Credits, and an optional two-column Name,Email file for people TeamUp has no email
-- for). Columns are found by their header names; extra columns are ignored. Everything lands in the `teamup` schema,
-- which the API does not expose: coaches reach it through the coach_teamup_* functions, and a player sees only the
-- history connected to their own account.
--
--   People         One TeamUp person per email (lower-cased and trimmed). Customer List rows without an email are
--                  kept as unclaimed people a coach can give an email to; nobody is ever matched by name alone.
--   Connecting     Automatic (James): an account whose verified email matches a TeamUp person is connected when the
--                  email is verified, or after the next import if the account came first. Blank profile fields are
--                  pre-filled from TeamUp and the player confirms their details before signing up. Coaches can connect
--                  or disconnect by hand; a coach's disconnect is never undone automatically.
--   Re-imports     Coaches can upload new exports as often as they like before switch-over. Each upload replaces the
--                  earlier one of that report; "Finish import" (coach_teamup_sync) then matches registrations, connects
--                  new accounts and brings everyone connected up to date with the latest exports.
--   Carried over   Active Monthly and Quarterly memberships until the day before their next TeamUp billing date after
--                  the import (TeamUp bills each cycle from the start date); the Annual membership through its
--                  expiration date; Complimentary as the Complimentary plan; class packs as credits for that kind of
--                  session (pack size minus every TeamUp booking made with it); and future registrations as signups
--                  marked as paid in TeamUp (they use no credit or membership practice here: TeamUp already counted them). A recurring membership whose
--                  last payment failed is not carried over. "Tsunami Member" and "Tsunami Waitlist" are TeamUp tags,
--                  shown to coaches only. Account credit balances are shown to coaches, who can turn them into credits.
--   Spots          A future TeamUp registration on a matching practice holds its spot until that person connects
--                  (it then becomes their signup) or the practice happens.
--   Not imported   TeamUp's CRM status, Account Claimed, families (empty), any COVID / vaccination notes, TeamUp's
--                  binary "Gender (binary)" field, and birthdays that would make someone under 18 (James: wrong data).

create schema if not exists teamup;
revoke all on schema teamup from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists teamup.customers (
  id uuid primary key default gen_random_uuid(),
  email text unique check (email = lower(trim(email)) and email <> ''),
  fingerprint text unique,                      -- Customer List rows without an email: name|birthday|phone
  name text not null default '',
  other_names text[] not null default '{}',     -- other spellings seen with the same email
  phone text, usaw_number text, gender text, pronouns text,
  address_line1 text, address_line2 text, city text, region text, postcode text, country text,
  marketing_preference text, birthday date,
  birthday_left_out boolean not null default false, -- TeamUp's birthday made them under 18: treated as wrong, not copied
  emergency_name text, emergency_relationship text, emergency_phone text,
  sign_up_date date, registration_blocked boolean, failed_payments boolean, active_memberships text,
  total_spend_cents int, last_payment_cents int, events_count int,
  next_registration timestamptz, last_registration timestamptz,
  notes text,                                   -- TeamUp "Customer Issues", without health notes
  in_customer_list boolean not null default false,
  linked_user uuid references public.profiles (id) on delete set null,
  linked_at timestamptz,
  linked_by uuid references public.profiles (id) on delete set null,
  no_auto_link boolean not null default false,  -- a coach disconnected them: never connect again automatically
  applied_at timestamptz,                       -- when what they were owed was carried over
  applied jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists customers_linked_idx on teamup.customers (linked_user) where linked_user is not null;

create table if not exists teamup.memberships (
  id bigint generated always as identity primary key,
  email text not null, customer_name text, membership text not null, type text, status text,
  start_date date, renewal_date date, expiration_date date, processor text, other_active text
);
create index if not exists tu_memberships_email on teamup.memberships (email);

create table if not exists teamup.attendances (
  id bigint generated always as identity primary key,
  email text not null, customer_name text, starts_at timestamptz, class_type text, venue text, instructors text,
  booking_method text, membership text, booking_source text, status text,
  practice_id uuid references public.practices (id) on delete set null,   -- future registrations: the matching session
  role text check (role in ('field', 'goalie'))
);
create index if not exists tu_attendances_email on teamup.attendances (email, starts_at);
create index if not exists tu_attendances_practice on teamup.attendances (practice_id, role) where practice_id is not null;

create table if not exists teamup.invoices (
  id bigint generated always as identity primary key,
  email text not null, customer_name text, status text, invoice_date date, total_cents int, payment_at timestamptz,
  customer_membership text, description text, processor text, discount_code text, discount_cents int,
  subtotal_cents int, credit_cents int, refunds_cents int, refund_at timestamptz
);
create index if not exists tu_invoices_email on teamup.invoices (email);

create table if not exists teamup.account_credits (
  id bigint generated always as identity primary key,
  email text not null, customer_name text, created text, amount_cents int, balance_cents int, memo text
);
create index if not exists tu_credits_email on teamup.account_credits (email);

create table if not exists teamup.imports (
  id bigint generated always as identity primary key,
  kind text not null, file_name text, rows int not null default 0,
  imported_by uuid references public.profiles (id) on delete set null,
  imported_at timestamptz not null default now()
);

revoke all on all tables in schema teamup from public, anon, authenticated;

-- What came over from TeamUp, so disconnecting can take back what was not used.
alter table public.memberships add column if not exists teamup_customer uuid references teamup.customers (id) on delete set null;
alter table public.credits add column if not exists teamup_customer uuid references teamup.customers (id) on delete set null;
alter table public.credits add column if not exists teamup_pack text;     -- the TeamUp pack it came from
alter table public.signups add column if not exists from_teamup boolean not null default false;
-- 'teamup': a carried-over TeamUp registration, paid or covered in TeamUp (nothing to charge or refund here).
alter table public.signups drop constraint if exists signups_paid_via_check;
alter table public.signups add constraint signups_paid_via_check
  check (paid_via in ('membership', 'stripe', 'manual', 'free', 'comp', 'credit', 'teamup'));

-- ---------------------------------------------------------------------------
-- Reading TeamUp's values
-- ---------------------------------------------------------------------------

create or replace function teamup.f(j jsonb, variadic keys text[]) returns text
language sql immutable as $$
  select nullif(trim(j ->> k), '') from unnest(keys) with ordinality as u(k, n)
  where nullif(trim(j ->> k), '') is not null order by n limit 1;
$$;

create or replace function teamup.norm_email(t text) returns text
language sql immutable as $$ select nullif(lower(trim(coalesce(t, ''))), '') $$;

create or replace function teamup.norm_name(t text) returns text
language sql immutable as $$ select lower(regexp_replace(trim(coalesce(t, '')), '\s+', ' ', 'g')) $$;

create or replace function teamup.yes(t text) returns boolean
language sql immutable as $$ select lower(trim(coalesce(t, ''))) in ('yes', 'y', 'true', '1') $$;

create or replace function teamup.day(t text) returns date
language plpgsql immutable as $$
begin
  if t is null or t !~ '^\s*\d{4}-\d{2}-\d{2}' then return null; end if;
  return left(trim(t), 10)::date;
exception when others then return null;
end;
$$;

create or replace function teamup.ts(t text) returns timestamptz
language plpgsql stable as $$
begin
  if nullif(trim(coalesce(t, '')), '') is null then return null; end if;
  return trim(t)::timestamptz;
exception when others then return null;
end;
$$;

-- "$52.50" -> 5250
create or replace function teamup.money(t text) returns int
language plpgsql immutable as $$
begin
  return round(nullif(regexp_replace(coalesce(t, ''), '[^0-9.-]', '', 'g'), '')::numeric * 100)::int;
exception when others then return null;
end;
$$;

-- Date "2026-12-15" and time "6:45 p.m." / "7 p.m." / "18:45", in Pacific time.
create or replace function teamup.local_ts(p_date text, p_time text) returns timestamptz
language plpgsql stable as $$
declare d date := teamup.day(p_date); m text[]; h int;
begin
  if d is null then return null; end if;
  m := regexp_match(lower(coalesce(p_time, '')), '^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?\s*$');
  if m is not null then
    h := m[1]::int % 12 + case when m[3] = 'p' then 12 else 0 end;
    return (d + make_time(h, coalesce(m[2], '0')::int, 0)) at time zone 'America/Los_Angeles';
  end if;
  m := regexp_match(coalesce(p_time, ''), '^\s*(\d{1,2}):(\d{2})');
  if m is not null then return (d + make_time(m[1]::int, m[2]::int, 0)) at time zone 'America/Los_Angeles'; end if;
  return null;
exception when others then return null;
end;
$$;

-- TeamUp "Customer Issues" without anything about COVID, vaccines or boosters (retired waivers; health data).
create or replace function teamup.clean_notes(t text) returns text
language sql immutable as $$
  select nullif(string_agg(trim(x), '; '), '')
  from regexp_split_to_table(coalesce(t, ''), '\s*[\r\n;,]+\s*') as x
  where trim(x) <> '' and trim(x) !~* '(covid|vaccin|vax|booster|dose|moderna|pfizer|janssen|novavax|immuni[sz]|jab|shot)';
$$;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

-- Add or update a TeamUp person from any export row; non-empty values win. Returns their id (null: skipped).
create or replace function teamup.upsert_customer(j jsonb, p_src text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare
  em text := teamup.norm_email(j ->> 'Email');
  nm text := coalesce(teamup.f(j, 'Full Name', 'Customer', 'Customer Name'), '');
  dob date := teamup.day(teamup.f(j, 'Date of birth', 'Date of Birth'));
  ph text := teamup.f(j, 'Phone', 'Phone Number');
  lst boolean := p_src = 'customer_list';
  kid boolean := false; fp text; c teamup.customers;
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
  else
    select * into c from teamup.customers where email = em;
  end if;
  if c.id is null then
    insert into teamup.customers (email, fingerprint, name) values (em, fp, nm) returning * into c;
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

-- Give a person without an email their email. If another TeamUp person already has it, the two are merged.
create or replace function teamup.set_email(p_customer uuid, p_email text) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare em text := teamup.norm_email(p_email); c teamup.customers; o teamup.customers;
begin
  if em is null or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not an email address.'; end if;
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.email = em then return c.id; end if;
  if c.email is not null then raise exception 'This person already has an email (%).', c.email; end if;
  select * into o from teamup.customers where email = em for update;
  if not found then
    update teamup.customers set email = em, updated_at = now() where id = c.id;
    return c.id;
  end if;
  if c.linked_user is not null and o.linked_user is not null and c.linked_user <> o.linked_user then
    raise exception 'Both TeamUp records are connected to different accounts. Disconnect one first.';
  end if;
  -- Move what points at the record without an email, remove it (its fingerprint is unique), then fill the gaps.
  update public.memberships set teamup_customer = o.id where teamup_customer = c.id;
  update public.credits set teamup_customer = o.id where teamup_customer = c.id;
  delete from teamup.customers where id = c.id;
  update teamup.customers set
    other_names = case when teamup.norm_name(c.name) <> teamup.norm_name(o.name) and c.name <> '' then other_names || c.name else other_names end,
    phone = coalesce(phone, c.phone), usaw_number = coalesce(usaw_number, c.usaw_number),
    gender = coalesce(gender, c.gender), pronouns = coalesce(pronouns, c.pronouns),
    address_line1 = coalesce(address_line1, c.address_line1), address_line2 = coalesce(address_line2, c.address_line2),
    city = coalesce(city, c.city), region = coalesce(region, c.region), postcode = coalesce(postcode, c.postcode),
    country = coalesce(country, c.country), marketing_preference = coalesce(marketing_preference, c.marketing_preference),
    birthday = coalesce(birthday, c.birthday),
    birthday_left_out = (birthday_left_out or c.birthday_left_out) and coalesce(birthday, c.birthday) is null,
    emergency_name = coalesce(emergency_name, c.emergency_name), emergency_relationship = coalesce(emergency_relationship, c.emergency_relationship),
    emergency_phone = coalesce(emergency_phone, c.emergency_phone), sign_up_date = coalesce(sign_up_date, c.sign_up_date),
    registration_blocked = coalesce(registration_blocked, c.registration_blocked), failed_payments = coalesce(failed_payments, c.failed_payments),
    active_memberships = coalesce(active_memberships, c.active_memberships), total_spend_cents = coalesce(total_spend_cents, c.total_spend_cents),
    last_payment_cents = coalesce(last_payment_cents, c.last_payment_cents), events_count = coalesce(events_count, c.events_count),
    next_registration = coalesce(next_registration, c.next_registration), last_registration = coalesce(last_registration, c.last_registration),
    notes = nullif(concat_ws('; ', notes, c.notes), ''), in_customer_list = in_customer_list or c.in_customer_list,
    fingerprint = coalesce(fingerprint, c.fingerprint), linked_user = coalesce(linked_user, c.linked_user),
    linked_at = coalesce(linked_at, c.linked_at), linked_by = coalesce(linked_by, c.linked_by),
    no_auto_link = no_auto_link or c.no_auto_link,
    applied_at = coalesce(applied_at, c.applied_at), applied = coalesce(applied, c.applied), updated_at = now()
  where id = o.id;
  return o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Future registrations hold their spots
-- ---------------------------------------------------------------------------

-- Match TeamUp bookings to sessions here: same Pacific day, start within 90 minutes, same kind. Every row is matched
-- (past ones too) so a booking stays tied to its signup here after the next re-import.
create or replace function teamup.match_registrations() returns int
language plpgsql security definer set search_path = public, teamup as $$
declare n int;
begin
  update teamup.attendances a set
    role = case when a.class_type ilike '%goalie%' then 'goalie' else 'field' end,
    practice_id = (select pr.id from public.practices pr
                   where not pr.cancelled
                     and pr.kind = case when a.class_type ilike '%bootcamp%' then 'bootcamp'
                                        when a.class_type ilike '%olympic%' then 'olympic_club' else 'practice' end
                     and (pr.starts_at at time zone 'America/Los_Angeles')::date = (a.starts_at at time zone 'America/Los_Angeles')::date
                     and abs(extract(epoch from pr.starts_at - a.starts_at)) <= 5400
                   order by abs(extract(epoch from pr.starts_at - a.starts_at)), pr.id limit 1)
  where a.starts_at is not null;
  select count(*) into n from teamup.attendances where status = 'registered' and starts_at > now() and practice_id is not null;
  return n;
end;
$$;

-- A TeamUp booking whose signup here was cancelled in time no longer counts (the credit or practice comes back).
create or replace function teamup.cancelled_here(p_practice uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public, teamup as $$
  select p_practice is not null and p_user is not null and exists (
    select 1 from public.signups s where s.practice_id = p_practice and s.user_id = p_user and s.from_teamup
      and s.status = 'cancelled' and not s.late_cancel);
$$;

-- Practices used this month: membership signups here, plus (James) the connected member's TeamUp bookings this month
-- that their Monthly, Quarterly or Annual membership paid for, late cancels and no-shows included. A TeamUp booking that
-- became a signup here (paid_via 'teamup') is counted once, as the TeamUp booking, until it is cancelled here in time.
create or replace function public.membership_used(p_user uuid, p_start timestamptz) returns int
language sql stable security definer set search_path = public, teamup as $$
  select (select count(*)::int
          from public.signups s join public.practices pr on pr.id = s.practice_id
          where s.user_id = p_user and pr.kind = 'practice' and s.paid_via = 'membership'
            and (s.status in ('pending', 'confirmed')
                 or (s.status = 'cancelled' and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0))
            and date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')
                = date_trunc('month', p_start at time zone 'America/Los_Angeles'))
       + (select count(*)::int
          from teamup.attendances a join teamup.customers c on c.email = a.email
          where c.linked_user = p_user
            and lower(coalesce(a.booking_method, '')) = 'membership' and a.membership ~* '(monthly|quarterly|annual)'
            and coalesce(a.class_type, '') !~* '(bootcamp|olympic)'
            and a.status in ('attended', 'registered', 'late cancelled', 'no show')
            and date_trunc('month', a.starts_at at time zone 'America/Los_Angeles')
                = date_trunc('month', p_start at time zone 'America/Los_Angeles')
            and not teamup.cancelled_here(a.practice_id, p_user));
$$;

-- Spots held by TeamUp registrations whose person has not connected and signed up here yet.
create or replace function teamup.reserved(p_practice uuid, p_role text) returns int
language sql stable security definer set search_path = public, teamup as $$
  select count(*)::int from teamup.attendances a
  where a.practice_id = p_practice and a.role = p_role and a.status = 'registered'
    and not exists (select 1 from teamup.customers c join public.signups s on s.user_id = c.linked_user
                    where c.email = a.email and s.practice_id = a.practice_id);
$$;

create or replace function public.spots_taken(p_practice uuid, p_role text) returns int
language sql stable security definer set search_path = public as $$
  select (select count(*)::int from public.signups
          where practice_id = p_practice and role = p_role
            and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now())))
       + teamup.reserved(p_practice, p_role);
$$;

create or replace view public.practice_roster as
select s.practice_id, s.user_id, s.role, s.status::text as status,
  coalesce(nullif(trim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.' else '' end), ''), 'Player') as display_name,
  case when s.status = 'waitlist'
       then row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id) end as place,
  s.created_at
from public.signups s join public.profiles p on p.id = s.user_id
where s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now())
union all
select a.practice_id, null::uuid, a.role, 'confirmed',
  coalesce(nullif(trim(split_part(trim(c.name), ' ', 1) || coalesce(' ' || left(nullif(regexp_replace(trim(c.name), '^\S+\s*', ''), ''), 1) || '.', '')), ''), 'Player')
    || ' (TeamUp)',
  null::bigint, a.starts_at
from teamup.attendances a join teamup.customers c on c.email = a.email
where a.practice_id is not null and a.status = 'registered'
  and not exists (select 1 from public.signups s2 where s2.user_id = c.linked_user and s2.practice_id = a.practice_id);

create or replace view public.practice_signup_counts as
select pr.id as practice_id,
  count(*) filter (where s.role = 'field'  and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
    + teamup.reserved(pr.id, 'field') as field_taken,
  count(*) filter (where s.role = 'goalie' and (s.status = 'confirmed' or (s.status = 'pending' and s.hold_expires_at > now())))
    + teamup.reserved(pr.id, 'goalie') as goalie_taken,
  count(*) filter (where s.role = 'field'  and s.status = 'waitlist') as field_waitlist,
  count(*) filter (where s.role = 'goalie' and s.status = 'waitlist') as goalie_waitlist
from public.practices pr left join public.signups s on s.practice_id = pr.id
group by pr.id;

-- ---------------------------------------------------------------------------
-- What carries over
-- ---------------------------------------------------------------------------

-- What this TeamUp person is owed as of the Customer Memberships import (or today):
-- {membership: {membership, plan_id, plan, ends, complimentary} | null, credits: [...], notes: [...], skipped: [...],
--  credit_balance_cents, blocked}.
create or replace function teamup.entitlements(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
declare
  tz constant text := 'America/Los_Angeles';
  c teamup.customers; ref date; ref_ts timestamptz; m record; best jsonb; cand jsonb;
  credits jsonb := '[]'; notes jsonb := '[]'; skipped jsonb := '[]';
  pl public.plans; ends timestamptz; k int; i int; nxt date; size int; uses int; last_inv text;
begin
  select * into c from teamup.customers where id = p_customer;
  if not found then return null; end if;
  select max(imported_at) into ref_ts from teamup.imports where kind = 'memberships';
  ref_ts := coalesce(ref_ts, now());
  ref := (ref_ts at time zone tz)::date;
  for m in select * from teamup.memberships where email = c.email and status = 'active' order by start_date nulls last, id loop
    if m.membership ~* '^\s*tsunami (member|waitlist)' then
      notes := notes || to_jsonb(m.membership || ' (TeamUp tag, not carried over)');
      continue;
    end if;
    if m.type = 'pack' or m.membership ~* '\d+\s*-?\s*pack' then
      size := (regexp_match(m.membership, '(\d+)\s*-?\s*[Pp]ack'))[1]::int;
      if size is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'pack size unknown');
        continue;
      end if;
      select count(*) into uses from teamup.attendances a
      where a.email = c.email and a.membership = m.membership
        and a.status in ('attended', 'registered', 'late cancelled', 'no show')
        and not teamup.cancelled_here(a.practice_id, c.linked_user);
      if size - uses > 0 then
        credits := credits || jsonb_build_object('membership', m.membership, 'size', size, 'used', uses, 'count', size - uses,
                     'kinds', case when m.membership ilike '%bootcamp%' then '["bootcamp"]'::jsonb
                                   when m.membership ilike '%olympic%' then '["olympic_club"]'::jsonb else '["practice"]'::jsonb end,
                     'expires_on', m.expiration_date);
      else
        notes := notes || to_jsonb(m.membership || ': all ' || size || ' used');
      end if;
      continue;
    end if;

    select lower(i2.status) into last_inv from teamup.invoices i2
    where i2.email = c.email and (i2.customer_membership = m.membership or i2.description ilike '%' || m.membership || '%')
    order by coalesce(i2.payment_at, i2.invoice_date::timestamptz) desc nulls last, i2.id desc limit 1;
    if last_inv = 'failed' and m.membership !~* 'complimentary' then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'its last payment failed');
      continue;
    end if;

    pl := null; ends := null;
    if m.membership ~* 'complimentary' then
      select * into pl from public.plans where billing = 'coach' order by sort limit 1;
      ends := case when m.expiration_date is not null then (m.expiration_date + 1)::timestamp at time zone tz end;
    elsif m.membership ~* 'annual' then
      select * into pl from public.plans where billing = 'once' and active order by sort limit 1;
      if m.expiration_date is null and m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start or expiration date');
        continue;
      end if;
      ends := (coalesce(m.expiration_date, m.start_date + 364) + 1)::timestamp at time zone tz;
    elsif m.membership ~* '(monthly|quarterly)' then
      k := case when m.membership ~* 'quarterly' then 3 else 1 end;
      select * into pl from public.plans where billing = 'subscription' and interval = 'month' and interval_count = k and active
        order by sort limit 1;
      if m.expiration_date is not null then
        ends := (m.expiration_date + 1)::timestamp at time zone tz;
      elsif m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start date');
        continue;
      else
        i := 0; nxt := m.start_date;
        while nxt <= ref loop
          i := i + 1;
          nxt := (m.start_date + make_interval(months => i * k))::date;
        end loop;
        ends := nxt::timestamp at time zone tz;            -- covered through the day before the next billing date
      end if;
    else
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'not a membership the new app has');
      continue;
    end if;
    if pl.id is null then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no matching plan in the new app');
      continue;
    end if;
    cand := jsonb_build_object('membership', m.membership, 'plan_id', pl.id, 'plan', pl.name, 'ends', ends,
                               'complimentary', pl.billing = 'coach');
    if best is null
       or ((cand ->> 'complimentary')::boolean and not (best ->> 'complimentary')::boolean)
       or (not (best ->> 'complimentary')::boolean and not (cand ->> 'complimentary')::boolean
           and (cand ->> 'ends')::timestamptz > (best ->> 'ends')::timestamptz) then
      if best is not null then notes := notes || to_jsonb('Also had ' || (best ->> 'membership')); end if;
      best := cand;
    else
      notes := notes || to_jsonb('Also had ' || m.membership);
    end if;
  end loop;
  if best is not null and best ->> 'ends' is not null and (best ->> 'ends')::timestamptz <= now() then
    notes := notes || to_jsonb((best ->> 'membership') || ' has already ended');
    best := null;
  end if;
  return jsonb_build_object('membership', best, 'credits', credits, 'notes', notes, 'skipped', skipped,
    'credit_balance_cents', (select coalesce(sum(balance_cents), 0)::int from teamup.account_credits where email = c.email),
    'blocked', coalesce(c.registration_blocked, false),
    'registrations', (select count(*)::int from teamup.attendances a join public.practices pr on pr.id = a.practice_id
                      where a.email = c.email and a.status = 'registered' and pr.starts_at > now() and not pr.cancelled));
end;
$$;

-- Bring a connected person up to date with the latest exports. Safe to run after every import: the membership and
-- credits that came from TeamUp follow the exports, new future registrations become signups, and signups whose TeamUp
-- registration has gone (cancelled in TeamUp) are cancelled here.
create or replace function teamup.apply(p_customer uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; e jsonb; mem jsonb; cr jsonb; a record; s record; n int := 0; gone int := 0; blocked uuid;
  ours public.memberships; packs text[] := '{}'; used_here int; cid uuid;
begin
  select * into c from teamup.customers where id = p_customer for update;
  e := teamup.entitlements(c.id);
  mem := e -> 'membership';

  -- Membership
  select * into ours from public.memberships where user_id = p_user for update;
  if jsonb_typeof(mem) = 'object' then
    if ours.user_id is not null and not (ours.source = 'teamup' and ours.teamup_customer = c.id)
       and public.member_covers(p_user, now()) then
      e := e || jsonb_build_object('membership_not_applied', 'They already had a membership here; nothing was changed.');
    else
      insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                      source, note, teamup_customer, updated_at)
      values (p_user, (mem ->> 'plan_id')::uuid, null, 'active', (mem ->> 'ends')::timestamptz, mem ->> 'ends' is not null,
              'teamup', 'Carried over from TeamUp: ' || (mem ->> 'membership'), c.id, now())
      on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
        current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        source = 'teamup', note = excluded.note, teamup_customer = c.id,
        reminded_at = case when public.memberships.current_period_end is distinct from excluded.current_period_end
                           then null else public.memberships.reminded_at end,
        updated_at = now();
    end if;
  elsif ours.source = 'teamup' and ours.teamup_customer = c.id and ours.status = 'active' then
    -- The latest exports no longer show an active membership: it ended in TeamUp.
    update public.memberships set status = 'canceled', current_period_end = least(coalesce(current_period_end, now()), now()),
      updated_at = now() where user_id = p_user;
  end if;

  -- Credits: one row per TeamUp pack, granted = what TeamUp says is left (uses here are subtracted by credits_left).
  for cr in select * from jsonb_array_elements(e -> 'credits') loop
    packs := packs || (cr ->> 'membership');
    select id into cid from public.credits where teamup_customer = c.id and teamup_pack = cr ->> 'membership' and user_id = p_user;
    if cid is null then
      insert into public.credits (user_id, kinds, granted, expires_on, note, source, teamup_customer, teamup_pack)
      values (p_user, array(select jsonb_array_elements_text(cr -> 'kinds')), (cr ->> 'count')::int, (cr ->> 'expires_on')::date,
              'TeamUp ' || (cr ->> 'membership'), 'teamup', c.id, cr ->> 'membership');
    else
      used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
      update public.credits set granted = greatest((cr ->> 'count')::int + used_here, used_here, 1),
        expires_on = (cr ->> 'expires_on')::date where id = cid;
    end if;
  end loop;
  for cid in select id from public.credits where teamup_customer = c.id and user_id = p_user and not (teamup_pack = any (packs)) loop
    used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
    if used_here = 0 then delete from public.credits where id = cid;
    else update public.credits set granted = used_here where id = cid; end if;
  end loop;

  if coalesce(c.registration_blocked, false) and (select tier_id from public.profiles where id = p_user) is null then
    select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
    update public.profiles set tier_id = blocked, tier_until = null, tier_note = 'Registration blocked in TeamUp' where id = p_user;
  end if;

  -- Future registrations become signups here (they already held the spot). Paid or covered in TeamUp.
  for a in
    select distinct on (x.practice_id) x.*, pr.kind from teamup.attendances x join public.practices pr on pr.id = x.practice_id
    where x.email = c.email and x.status = 'registered' and pr.starts_at > now() and not pr.cancelled
    order by x.practice_id, x.id
  loop
    continue when exists (select 1 from public.signups s2 where s2.practice_id = a.practice_id and s2.user_id = p_user);
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, from_teamup)
    values (a.practice_id, p_user, a.role, 'confirmed', 'teamup', 0, true);
    n := n + 1;
  end loop;
  -- Registrations cancelled in TeamUp since the last import: cancel their signups here and offer the spot.
  for s in
    select s2.id, s2.practice_id from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where s2.user_id = p_user and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed' and pr.starts_at > now()
      and not exists (select 1 from teamup.attendances x where x.email = c.email and x.practice_id = s2.practice_id
                      and x.status = 'registered')
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach', hold_expires_at = null
    where id = s.id;
    perform public.promote_waitlist(s.practice_id);
    gone := gone + 1;
  end loop;

  e := e || jsonb_build_object('signups_made', n, 'signups_cancelled', gone);
  update teamup.customers set applied_at = now(), applied = e where id = c.id;
  return e;
end;
$$;

-- Connect a TeamUp person to an account: pre-fill blank profile fields, ask the player to confirm their details,
-- and carry over what they are owed.
create or replace function teamup.link(p_customer uuid, p_user uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; before public.profiles; after public.profiles;
begin
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.linked_user is not null and c.linked_user <> p_user then
    raise exception 'This TeamUp record is already connected to another account.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such account.'; end if;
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

-- ---------------------------------------------------------------------------
-- Coach tools
-- ---------------------------------------------------------------------------

-- Import one chunk of an export. p_rows: [{header: value}]. p_replace: first chunk of a new upload (replaces the earlier
-- upload of that report; people are updated, never deleted). Returns {kind, rows, ...}.
create or replace function public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean default false,
  p_file text default null) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare r jsonb; need text[]; k text; n int := 0; em text; cands uuid[]; matched int := 0;
  unmatched jsonb := '[]'; ambiguous jsonb := '[]'; imp bigint;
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
      if coalesce(cardinality(cands), 0) = 1 then
        perform teamup.set_email(cands[1], em);
        matched := matched + 1;
      elsif coalesce(cardinality(cands), 0) > 1 then
        ambiguous := ambiguous || jsonb_build_object('name', r ->> 'Name', 'email', em, 'people', cardinality(cands));
      elsif exists (select 1 from teamup.customers where email = em) then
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
  return jsonb_build_object('kind', p_kind, 'rows', n, 'matched', matched, 'unmatched', unmatched, 'ambiguous', ambiguous);
end;
$$;

-- Connect every unconnected TeamUp person whose email matches a verified account (unless a coach disconnected them).
create or replace function teamup.auto_link() returns int
language plpgsql security definer set search_path = public, teamup as $$
declare r record; n int := 0;
begin
  for r in
    select c.id as customer, u.id as user_id from teamup.customers c
    join auth.users u on teamup.norm_email(u.email) = c.email and u.email_confirmed_at is not null
    join public.profiles pf on pf.id = u.id
    where c.linked_user is null and not c.no_auto_link
      and not exists (select 1 from teamup.customers x where x.linked_user = u.id)
  loop
    perform teamup.link(r.customer, r.user_id, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- "Finish import": run once after uploading files. Matches bookings to sessions, connects new accounts, and brings
-- everyone connected up to date with the latest exports.
create or replace function public.coach_teamup_sync() returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare matched int; linked int; c record; n int := 0;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  matched := teamup.match_registrations();
  linked := teamup.auto_link();
  for c in select id, linked_user from teamup.customers where linked_user is not null loop
    perform teamup.apply(c.id, c.linked_user);
    n := n + 1;
  end loop;
  return jsonb_build_object('registrations_matched', matched, 'newly_connected', linked, 'brought_up_to_date', n);
end;
$$;

-- When an account's email is verified (or changed), connect its TeamUp history automatically. Never blocks sign-in.
create or replace function teamup.on_auth_user() returns trigger
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then return null; end if;
  if exists (select 1 from teamup.customers where linked_user = new.id) then return null; end if;
  select * into c from teamup.customers where email = teamup.norm_email(new.email) and linked_user is null and not no_auto_link;
  if found and exists (select 1 from public.profiles where id = new.id) then
    perform teamup.link(c.id, new.id, null);
  end if;
  return null;
exception when others then
  raise warning 'TeamUp auto-connect skipped for %: %', new.id, sqlerrm;
  return null;
end;
$$;
drop trigger if exists zz_teamup_auto_link on auth.users;
create trigger zz_teamup_auto_link after insert or update of email, email_confirmed_at on auth.users
  for each row execute function teamup.on_auth_user();

-- Everyone imported, with what carries over and what a coach should look at.
create or replace function public.coach_teamup_people()
returns table (id uuid, name text, email text, other_names text[], phone text, birthday date, birthday_left_out boolean,
  usaw_number text, odd_usaw boolean, notes text, in_customer_list boolean, events_count int, last_seen timestamptz,
  linked_user uuid, linked_name text, linked_email text, linked_at timestamptz, linked_by_coach boolean, no_auto_link boolean, applied jsonb,
  entitlements jsonb, flags text[])
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.name, c.email, c.other_names, c.phone, c.birthday, c.birthday_left_out,
    c.usaw_number, coalesce(c.usaw_number, '') <> '' and c.usaw_number !~ '^\d{6,7}$', c.notes, c.in_customer_list,
    coalesce(c.events_count, (select count(*)::int from teamup.attendances a where a.email = c.email and a.status in ('attended', 'registered'))),
    coalesce(c.last_registration, (select max(a.starts_at) from teamup.attendances a where a.email = c.email and a.starts_at < now())),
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
    ], null)
  from teamup.customers c left join public.profiles pf on pf.id = c.linked_user
  order by lower(c.name), c.email nulls last;
end;
$$;

create or replace function public.coach_teamup_summary() returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return jsonb_build_object(
    'imports', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'file', file_name, 'rows', rows, 'at', imported_at) order by kind)
                         from (select distinct on (kind) * from teamup.imports order by kind, id desc) x), '[]'::jsonb),
    'people', (select count(*) from teamup.customers),
    'without_email', (select count(*) from teamup.customers where email is null),
    'connected', (select count(*) from teamup.customers where linked_user is not null),
    'future_registrations', (select count(*) from teamup.attendances where status = 'registered' and starts_at > now()),
    'unmatched_registrations', coalesce((select jsonb_agg(jsonb_build_object('name', customer_name, 'email', email, 'starts_at', starts_at,
                                                                            'class_type', class_type, 'venue', venue) order by starts_at)
                                         from teamup.attendances where status = 'registered' and starts_at > now() and practice_id is null),
                                        '[]'::jsonb));
end;
$$;

-- One TeamUp person's history (coach view).
create or replace function teamup.history(p_customer uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  select jsonb_build_object(
    'attendances', coalesce((select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'class_type', a.class_type, 'venue', a.venue,
                                                                 'status', a.status, 'booking_method', a.booking_method, 'membership', a.membership)
                                              order by a.starts_at desc)
                             from teamup.attendances a where a.email = c.email), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('date', coalesce(i.payment_at::date, i.invoice_date), 'description', i.description,
                                                              'total_cents', i.total_cents, 'refunds_cents', i.refunds_cents, 'status', i.status,
                                                              'discount_code', i.discount_code)
                                           order by coalesce(i.payment_at::date, i.invoice_date) desc)
                          from teamup.invoices i where i.email = c.email), '[]'::jsonb),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type, 'status', m.status,
                                                                 'start_date', m.start_date, 'expiration_date', m.expiration_date)
                                              order by m.start_date desc nulls last)
                             from teamup.memberships m where m.email = c.email), '[]'::jsonb))
  from teamup.customers c where c.id = p_customer;
$$;

create or replace function public.coach_teamup_history(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return teamup.history(p_customer) || jsonb_build_object(
    'account_credits', coalesce((select jsonb_agg(jsonb_build_object('created', created, 'amount_cents', amount_cents,
                                                                     'balance_cents', balance_cents, 'memo', memo))
                                 from teamup.account_credits ac join teamup.customers c on c.email = ac.email where c.id = p_customer), '[]'::jsonb));
end;
$$;

create or replace function public.coach_teamup_link(p_customer uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return teamup.link(p_customer, p_user, auth.uid());
end;
$$;

-- Disconnect (and stop automatic connecting for this person), taking back what came over and was not used: the carried-over membership, unused credits, and future
-- signups made from TeamUp registrations (those registrations hold their spots again).
create or replace function public.coach_teamup_unlink(p_customer uuid) returns void
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; cr record;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from teamup.customers where id = p_customer for update;
  if c.linked_user is null then raise exception 'This TeamUp person is not connected to an account.'; end if;
  update public.memberships set status = 'canceled', current_period_end = now(), updated_at = now()
  where user_id = c.linked_user and source = 'teamup' and teamup_customer = c.id and status = 'active';
  for cr in select id from public.credits where teamup_customer = c.id loop
    if not exists (select 1 from public.signups where credit_id = cr.id) then
      delete from public.credits where id = cr.id;
    elsif public.credits_left(cr.id) > 0 and (select granted from public.credits where id = cr.id) - public.credits_left(cr.id) > 0 then
      update public.credits set granted = granted - public.credits_left(cr.id), note = note || ' (rest taken back)' where id = cr.id;
    end if;
  end loop;
  update public.signups s set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach', hold_expires_at = null
  from public.practices pr
  where pr.id = s.practice_id and s.user_id = c.linked_user and s.from_teamup and s.status = 'confirmed' and pr.starts_at > now();
  delete from public.signups s using public.practices pr
  where pr.id = s.practice_id and s.user_id = c.linked_user and s.from_teamup and s.status = 'cancelled' and pr.starts_at > now()
    and s.cancel_reason = 'coach' and not exists (select 1 from public.payments p where p.signup_id = s.id);
  update teamup.customers set linked_user = null, linked_at = null, linked_by = null, applied_at = null, applied = null,
    no_auto_link = true
  where id = c.id;
end;
$$;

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

-- After adding practices that TeamUp people were registered for: match the registrations again.
create or replace function public.coach_teamup_match_registrations() returns int
language plpgsql security definer set search_path = public, teamup as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return teamup.match_registrations();
end;
$$;

-- ---------------------------------------------------------------------------
-- Players
-- ---------------------------------------------------------------------------

-- Your own TeamUp history (every TeamUp record connected to your account).
create or replace function public.my_teamup_history() returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  select coalesce(jsonb_agg(teamup.history(c.id) || jsonb_build_object('name', c.name, 'email', c.email) order by c.linked_at), '[]'::jsonb)
  from teamup.customers c where c.linked_user = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema teamup from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on function public.coach_teamup_import(text, jsonb, boolean, text), public.coach_teamup_people(),
  public.coach_teamup_summary(), public.coach_teamup_history(uuid), public.coach_teamup_link(uuid, uuid),
  public.coach_teamup_unlink(uuid), public.coach_teamup_set_email(uuid, text), public.coach_teamup_match_registrations(),
  public.coach_teamup_sync(), public.my_teamup_history()
  to authenticated;
