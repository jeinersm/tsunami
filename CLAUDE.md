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

Copy and voice rules (for all UI text, emails, push alerts, and SQL error messages):
- Write in US English (`color`, `check`/`uncheck`, `expiration`, `manually`, `anymore`, `immediately`, `coverage`, `partially refunded`) — no Britishisms (`colour`, `tick`/`untick`, `expiry`, `by hand`, `any more`, `straight away`, `sort it out`, `paid cover`).
- Avoid AI-style antithesis and preemptive moralizing (`"Only X, never Y"`, `"Nothing changes until..."`, defending what the app does not do). State plainly what the feature or button does.
- Use standard, direct UI labels rather than overly quaint euphemisms or anthropomorphism (`"Needs review"` not `"Needs a look"`, `"Mark reviewed"` not `"Mark as looked at"`, `"Share image"` not `"Share picture"`, `"a payment fails"` not `"a payment needs you"`, `"Confirming your payment with Stripe"` not `"Stripe is telling us"`).
- Avoid rhetorical micro-questions (`"Need it?"`, `"New here? ... Already signed up? ..."`), redundant checkbox filler (`"Turn off to opt out."`), leaked implementation jargon (`"(auto-expiring)"`), and meta-labels (`"Plain-English glossary"`, `"Five quick cards"`).
- Keep water polo and training copy grounded in how coaches actually talk on deck — avoid generic AI sports crutches (`"deliver crisp passes"`, `"hold crisp spacing"`, `"communicate and execute"`, `"maintain a balanced..."`).
