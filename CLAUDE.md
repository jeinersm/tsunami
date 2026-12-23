# CLAUDE.md

Read `HANDOFF.md` first. It has the goal, the current status, the ordered list of what is left, and what to confirm with James. The business rules are in `docs/business-rules.md`, and how the pieces fit in `docs/architecture.md`.

Working rules for this repo:
- Never commit Stripe or Supabase service keys. Secrets go in `supabase secrets set`.
- All signup, capacity, waitlist, membership and refund rules live in the database (`supabase/migrations/001_schema.sql`). Do not re-implement them in the browser or the edge functions. Change the SQL and extend `tests/db_test.sql`.
- Run `tests/db_test.sql` after any schema change (see README.md, Testing).
- A new function that players or visitors can call needs a line in `tests/callable_functions.txt`, written after reading its body; `tests/callable_functions_test.sql` checks it.
- Run `deno fmt` before committing JavaScript or TypeScript; CI runs `deno fmt --check`. Leave text players read as one unbroken string.
- New migrations and `tests/db_test.sql` keep lines to 120 characters; split a long message into adjacent string literals on separate lines. `tests/check_sql_lines.py` checks it (applied migrations are exempt and never edited).
- After adding a migration, run `scripts/schema_snapshot.sh` and commit `supabase/schema.sql`, `docs/data-model.md` and `supabase/functions/_shared/db_types.ts` (CI checks they are current).
- Test Stripe only in test mode until James says otherwise.
- Do not copy Fog Water Polo's logo or branding. This is SF Tsunami.
