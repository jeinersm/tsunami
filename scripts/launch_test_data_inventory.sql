-- Counts for the test-to-live data review on a database with the release migrations.
-- Stripe object prefixes do not identify their mode. Verify mode in Stripe before
-- deciding which application payments belong in the final cleanup.
-- The final cleanup is public.clear_test_mode_data() (20261221130000): it keeps TeamUp carry-overs only, so
-- Complimentary bookings made while testing are cleared with the rest.
with automated_accounts as (
  select id from auth.users
  where lower(email) ~ '^tsunami-e2e-(player|coach|leaver|staff)-[0-9a-f]{6}@example[.]com$'
), protected_signups as (
  select id from public.signups
  where from_teamup
), protected_memberships as (
  select user_id from public.memberships where source not in ('stripe','once')
), inventory as (
  select * from (values
    ('review', 'Script-created fixture accounts', (select count(*) from automated_accounts)),
    ('review', 'Fixture-account signups outside TeamUp', (
      select count(*) from public.signups s join automated_accounts a on a.id=s.user_id
      where not exists (select 1 from protected_signups p where p.id=s.id))),
    ('review', 'Payments and reversals to reconcile in Stripe', (select count(*) from public.payments)),
    ('review', 'Stripe or one-time membership rows', (
      select count(*) from public.memberships where source in ('stripe','once'))),
    ('review', 'Account-credit ledger entries to reconcile', (select count(*) from public.account_credit)),
    ('review', 'Open booking checkout reservations', (
      select count(*) from public.booking_checkout_reservations where params is not null)),
    ('review', 'Pending coach charges', (
      select count(*) from public.coach_charge_attempts where state='pending')),
    ('review', 'Outstanding cancellation refund obligations', (select count(*) from public.refunds_due())),
    ('review', 'Profiles with a Stripe customer reference', (
      select count(*) from public.profiles where stripe_customer_id is not null)),
    ('preserve', 'Other player and staff accounts', (
      select count(*) from auth.users u where not exists (select 1 from automated_accounts a where a.id=u.id))),
    ('preserve', 'TeamUp signups carried over', (select count(*) from protected_signups)),
    ('preserve', 'Carried-over or staff-granted membership rows', (select count(*) from protected_memberships)),
    ('preserve', 'TeamUp or staff-granted credits', (
      select count(*) from public.credits where source in ('teamup','coach')))
  ) as rows(disposition, item, row_count)
)
select disposition,item,row_count from inventory order by disposition,item;
