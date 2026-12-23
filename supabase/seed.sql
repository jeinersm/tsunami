-- SF Tsunami: launch settings, pools, memberships and the next 12 weeks of practices.
-- Run once after both migrations (SQL editor, or `psql "$DATABASE_URL" -f supabase/seed.sql`).
-- Safe to run again: it updates settings and only adds pools, plans and practices that are missing.
--
-- Sources: James, Dec 2026 (prices slide, 8 practices a month, 2-week signup window, addresses,
-- Saturdays at CCSF are intermittent); TeamUp schedule in docs/business-rules.md.
-- Free cancellation until 2 hours before practice and signups 7 days ahead (TeamUp's rules, James, Dec 12).

begin;

-- Prices in cents. Drop-in $15. Signups open 7 days (168 hours) before each practice.
update public.settings set
  drop_in_cents   = 1500,
  opens_hours     = 168,     -- signups open 7 days before (TeamUp's rule, James Dec 12)
  cancel_hours    = 2,       -- cancelling 2 hours or more before: full refund; later: late cancel, no refund
  full_refund_hours = 2,
  late_refund_pct = 0,
  promo_hold_minutes = 30,   -- the next person on the waitlist has 30 minutes (8 PM - 9 AM do not count) to claim
  auto_promote_hours = 3,
  field_cap       = 28,      -- TeamUp "Water Polo Practice": 28 spots
  goalie_cap      = 4,       -- TeamUp "Goalie - Water Polo Practice": 4 spots
  default_title   = 'Martin Luther King Jr. Pool',
  default_address = '5701 3rd St, San Francisco, CA 94124'
where id = 1;

insert into public.venues (name, address, sort)
select v.name, v.address, v.sort
from (values
  ('Martin Luther King Jr. Pool', '5701 3rd St, San Francisco, CA 94124', 1),
  ('CCSF',                        '50 Frida Kahlo Way, San Francisco, CA 94112', 2)
) as v(name, address, sort)
where not exists (select 1 from public.venues x where x.name = v.name);

-- Memberships: each covers 8 practices per calendar month while active.
insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing, duration_days, sort)
select p.name, p.amount_cents, p.interval, p.interval_count, 8, p.billing, p.days, p.sort
from (values
  ('Monthly',    6000, 'month', 1, 'subscription', null::int, 1),
  ('Quarterly', 16500, 'month', 3, 'subscription', null, 2),
  ('Annual',    60000, 'year',  1, 'once', 365, 3)      -- one payment for 365 days (no Stripe Billing fee)
) as p(name, amount_cents, interval, interval_count, billing, days, sort)
where not exists (select 1 from public.plans x where x.name = p.name);

-- Tuesday and Thursday 6:45-8:30 PM at MLK Jr. Pool for the next 12 weeks, in Pacific time.
-- opens_at and cancel_by are left out so they come from the settings above.
-- Saturdays at CCSF are intermittent, so coaches add them one at a time (CCSF is in the pool list).
insert into public.practices (title, address, starts_at, ends_at, field_cap, goalie_cap, note)
select 'Martin Luther King Jr. Pool', '5701 3rd St, San Francisco, CA 94124',
       (d + time '18:45') at time zone 'America/Los_Angeles',
       (d + time '20:30') at time zone 'America/Los_Angeles',
       28, 4, ''
from generate_series((now() at time zone 'America/Los_Angeles')::date,
                     (now() at time zone 'America/Los_Angeles')::date + 83, interval '1 day') as g(day)
cross join lateral (select g.day::date as d) x
where extract(isodow from d) in (2, 4)
  and (d + time '18:45') at time zone 'America/Los_Angeles' > now()
  and not exists (
    select 1 from public.practices pr
    where pr.starts_at = (d + time '18:45') at time zone 'America/Los_Angeles' and pr.title = 'Martin Luther King Jr. Pool'
  );

commit;
