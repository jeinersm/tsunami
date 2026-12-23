# 0001. Every booking, payment and refund rule lives in the database

**Decided:** December 2026, from the start.

**Decision.** Capacity, holds, the waitlist, membership limits, what is owed, refunds and who may do what are database
functions in `supabase/migrations/`. The site and the Edge Functions ask the database and do what it answers.

**Turned down.**
- Rules in the site: anyone can change what runs in their own browser, and two tabs would race each other.
- Rules in the Edge Functions: they run as separate requests, so two at once could both see a free spot. Stripe's
  messages, coach actions, scheduled jobs and players would each need their own copy of every rule.

**Why.** Only the database sees every change, in order, inside one transaction. A row lock on the practice
(`select ... for update` in `claim_spot`) means two players can never both take the last spot, whichever screen or
script they came from. The rules can be tested directly with SQL (`tests/db_test.sql`), including races.

**What it costs.** Rules are written in PL/pgSQL, which fewer people read fluently than TypeScript. A change is a new
migration that replaces the whole function, so the history is long; `supabase/schema.sql` holds the current version of
each function so it can be read in one place, and CI keeps it up to date.
