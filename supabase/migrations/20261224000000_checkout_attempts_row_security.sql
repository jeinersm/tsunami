-- Row security on for the two tables of Checkout attempts, as it already is in production: Supabase's own setting there
-- turns it on for every new table in public, and these two migrations never said so. The nightly check that production
-- matches this repo (scripts/schema_drift.py) found the difference. No policies: anon and authenticated have no access
-- to either table, and the app reaches them through functions and the service role. Changes nothing in production.

alter table public.signup_checkout_attempts enable row level security;
alter table public.membership_checkout_attempts enable row level security;
