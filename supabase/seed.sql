-- SF Tsunami: launch settings, pools, memberships and the next 12 weeks of practices.
-- Run once after both migrations (SQL editor, or `psql "$DATABASE_URL" -f supabase/seed.sql`).
-- Safe to run again: it updates settings and only adds pools, plans and practices that are missing.
--
-- Sources: James, Dec 2026 (prices slide, 8 practices a month, 2-week signup window, addresses,
-- Saturdays at CCSF are intermittent); TeamUp schedule in HANDOFF.md.
-- Still to confirm: the free-cancellation cutoff (24 hours before is a guess based on Fog).

begin;

-- Prices in cents. Drop-in $15. Signups open 2 weeks (336 hours) before each practice.
update public.settings set
  drop_in_cents   = 1500,
  opens_hours     = 336,
  cancel_hours    = 24,      -- NOT CONFIRMED: free cancellation until 24 hours before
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
insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, sort)
select p.name, p.amount_cents, p.interval, p.interval_count, 8, p.sort
from (values
  ('Monthly',    6000, 'month', 1, 1),
  ('Quarterly', 16500, 'month', 3, 2),
  ('Annual',    60000, 'year',  1, 3)
) as p(name, amount_cents, interval, interval_count, sort)
where not exists (select 1 from public.plans x where x.name = p.name);

-- Tuesday and Thursday 6:45-8:30 PM at MLK Jr. Pool for the next 12 weeks, in Pacific time.
-- opens_at and cancel_by are left out so they come from the settings above.
-- Saturdays at CCSF are intermittent, so coaches add them one at a time (CCSF is in the pool list).
insert into public.practices (title, address, starts_at, ends_at, field_cap, goalie_cap, note)
select 'Martin Luther King Jr. Pool', '5701 3rd St, San Francisco, CA 94124',
       (d + time '18:45') at time zone 'America/Los_Angeles',
       (d + time '20:30') at time zone 'America/Los_Angeles',
       28, 4, 'Goalies start at 7:00 PM.'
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
