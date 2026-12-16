-- 032: a TeamUp "email" that is not an email address counts as no email.
--
-- TeamUp's Invoices export has rows whose Email is the word "none", for different people. The import took "none" as
-- an email and made one TeamUp person out of all of them. Now such a value is blanked before the row is read, so the
-- row follows the no-email path (031): it goes to the one no-email person with that name, or is left out and counted.
-- The records and rows already filed under a value like that are removed.

create or replace function teamup.normalize_row(p_kind text, r jsonb) returns jsonb
language plpgsql immutable set search_path = teamup, public as $$
declare a text[]; k text; pairs text[][] := array[
    array['Customer Name', 'Customer'], array['Customer Email', 'Email'], array['Membership Name', 'Membership'],
    array['Offering Type Name', 'Class Type'], array['Venue Name', 'Venue'], array['Payment Processor', 'Processor'],
    array['Other Active', 'Other Active Memberships']];
begin
  if jsonb_typeof(r) is distinct from 'object' then return r; end if;
  -- "none", "n/a", "-": not an email address, so no email.
  foreach k in array array['Email', 'Customer Email'] loop
    if nullif(trim(coalesce(r ->> k, '')), '') is not null and trim(r ->> k) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      r := jsonb_set(r, array[k], '""');
    end if;
  end loop;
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
revoke all on function teamup.normalize_row(text, jsonb) from public, anon, authenticated;

-- Remove TeamUp people (not connected to an account) and rows filed under something that is not an email address.
create or replace function teamup.drop_bad_emails() returns int
language plpgsql security definer set search_path = teamup, public as $$
declare n int;
begin
  delete from teamup.attendances where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.invoices where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.memberships where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.account_credits where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.customers where email is not null and email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and linked_user is null;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function teamup.drop_bad_emails() from public, anon, authenticated;

select teamup.drop_bad_emails();
