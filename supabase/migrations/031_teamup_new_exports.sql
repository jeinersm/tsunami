-- 031: TeamUp's newer report layouts, and Pacific times.
--
-- In December 2026 TeamUp's Customer Memberships and All Attendances downloads came with different column names
-- ("Customer Name", "Customer Email", "Membership Name", "Offering Type Name", "Venue Name", "Event Starts At",
-- "Payment Processor", "Other Active"). Both layouts are accepted: each row is mapped to the older names before it
-- is read, so later uploads in either layout land in the same place.
--
-- The Customer List has two "Gender" columns: the first is the person's gender, the second TeamUp's binary field.
-- The site keeps the first (a repeated column name gets " (2)"); here a binary value ("Male", "Female") is not
-- taken as a gender, and any other value is.
--
-- A session row with no email (TeamUp's people without one) goes to the one TeamUp person who came from a no-email
-- Customer List row with that name, under the email the emails file or a coach gave them. If they have no email yet,
-- the row is left out and counted, so the coach knows to upload All Attendances again after giving them one. The site
-- applies the emails file straight after the Customer List for this.
--
-- TeamUp writes payment and refund times without a time zone; they are Pacific time (payments made just after
-- midnight carry that day's invoice date). They were read as UTC, up to 8 hours off.

create or replace function teamup.ts(t text) returns timestamptz
language plpgsql stable set search_path = teamup, public as $$
begin
  if nullif(trim(coalesce(t, '')), '') is null then return null; end if;
  if trim(t) ~ '(Z|z|[+-]\d{2}(:?\d{2})?)$' then return trim(t)::timestamptz; end if;
  return trim(t)::timestamp at time zone 'America/Los_Angeles';
exception when others then return null;
end;
$$;

-- One TeamUp row with the newer column names mapped to the older ones. A value already under the older name wins.
create or replace function teamup.normalize_row(p_kind text, r jsonb) returns jsonb
language plpgsql immutable set search_path = teamup, public as $$
declare a text[]; pairs text[][] := array[
    array['Customer Name', 'Customer'], array['Customer Email', 'Email'], array['Membership Name', 'Membership'],
    array['Offering Type Name', 'Class Type'], array['Venue Name', 'Venue'], array['Payment Processor', 'Processor'],
    array['Other Active', 'Other Active Memberships']];
begin
  if jsonb_typeof(r) is distinct from 'object' then return r; end if;
  foreach a slice 1 in array pairs loop
    if r ? a[1] and teamup.f(r, a[2]) is null then
      r := jsonb_set(r, array[a[2]], to_jsonb(coalesce(r ->> a[1], '')));
    end if;
  end loop;
  if p_kind = 'customer_list' and coalesce(r ->> 'Gender', '') ~* '^\s*(male|female)\s*$' then
    r := r - 'Gender';
  end if;
  return r;
end;
$$;

-- The TeamUp person a row without an email belongs to: the only one with that name who came from a Customer List row
-- without an email (their record keeps that row's fingerprint, or holds it as an alias after a merge). Else null.
create or replace function teamup.no_email_owner(p_name text) returns uuid
language sql stable security definer set search_path = teamup, public as $$
  select case when count(*) = 1 then min(x.id::text)::uuid end
  from (select distinct c.id from teamup.customers c
        where teamup.norm_name(p_name) <> ''
          and (c.fingerprint is not null or exists (select 1 from teamup.aliases a where a.customer = c.id and a.key like 'fp:%'))
          and (teamup.norm_name(c.name) = teamup.norm_name(p_name)
               or teamup.norm_name(p_name) = any (array(select teamup.norm_name(x) from unnest(c.other_names) x)))) x;
$$;
revoke all on function teamup.no_email_owner(text) from public, anon, authenticated;

create or replace function public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean default false,
  p_file text default null) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare r jsonb; first jsonb; need text[]; k text; n int := 0; em text; cands uuid[]; o uuid; matched int := 0;
  unmatched jsonb := '[]'; ambiguous jsonb := '[]'; review jsonb := '[]'; imp bigint; held int := 0;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  need := case p_kind
    when 'customer_list' then array['Full Name', 'Email']
    when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
    when 'attendances' then array['Email', 'Class Type', 'Status']
    when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
    when 'account_credits' then array['Email', 'Balance']
    when 'emails' then array['Name', 'Email'] end;
  if need is null then raise exception 'Unknown TeamUp file type: %', p_kind; end if;
  if jsonb_array_length(p_rows) > 0 then
    first := teamup.normalize_row(p_kind, p_rows -> 0);
    foreach k in array need loop
      if not first ? k then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.', replace(p_kind, '_', ' '), k;
      end if;
    end loop;
    if p_kind = 'attendances' and not (first ? 'Event Starts At' or (first ? 'Date' and first ? 'Time')) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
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

  for r in select teamup.normalize_row(p_kind, value) from jsonb_array_elements(p_rows) loop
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
    if em is null then
      select c.email into em from teamup.customers c where c.id = teamup.no_email_owner(teamup.f(r, 'Customer'));
      if em is null then held := held + 1; continue; end if;
    else
      perform teamup.upsert_customer(r, p_kind);
    end if;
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
        values (em, teamup.f(r, 'Customer'),
                coalesce(teamup.ts(r ->> 'Event Starts At'), teamup.local_ts(r ->> 'Date', r ->> 'Time')),
                teamup.f(r, 'Class Type'), teamup.f(r, 'Venue'), rtrim(teamup.f(r, 'Instructors'), ', '),
                teamup.f(r, 'Booking Method'), teamup.f(r, 'Membership'), teamup.f(r, 'Booking Source'),
                lower(teamup.f(r, 'Status')));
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
                            'review', review, 'no_email_left_out', held);
end;
$$;
revoke all on function public.coach_teamup_import(text, jsonb, boolean, text) from public, anon;
grant execute on function public.coach_teamup_import(text, jsonb, boolean, text) to authenticated;
revoke all on function teamup.normalize_row(text, jsonb) from public, anon, authenticated;

-- The Customer List's gender now counts (see the note at the top); otherwise as in 030.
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
      gender = coalesce(gender, teamup.f(j, 'Gender')),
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
    -- The Customer List's first Gender column is the person's gender (teamup.normalize_row drops TeamUp's binary
    -- "Male"/"Female" field), so it counts like the other reports'.
    gender = coalesce(teamup.f(j, 'Gender'), gender),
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
