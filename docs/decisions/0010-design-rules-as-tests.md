# 0010. Design rules are tests, and visitors and players get the least table rights

**Decided:** December 22, 2026 (gold star plan F21).

**Decision.** Each design rule in [architecture.md](../architecture.md#rules-the-tests-enforce) has a test that fails
CI when a change breaks it. Code rules are checked in `tests/functions/architecture_test.ts`, database rules in
`tests/db_test.sql`. Each check was run against a planted break before it was trusted.

With this, signed-out visitors and signed-in players lost TRUNCATE, TRIGGER and REFERENCES on every table
(`20261222100000_least_privilege_grants.sql`). Supabase's default grants had given them these on the 14 first tables.

**Turned down.**
- **Rules only in the docs, enforced by review.** With one maintainer, nobody else would catch a broken rule.
- **A general linter rule set** (for example, banning direct writes everywhere). The site does write the staff
  settings directly, behind coach-only policies, so the rules name exactly what is allowed instead.

**Why the grants mattered, though nothing could use them.** The site's API never sends TRUNCATE, so the grants
weren't reachable. But TRUNCATE skips row level security, so any future path that let a player run it (a new
function, an API change) would have emptied a table. Least privilege means a mistake elsewhere exposes less.

**Revisit when** a rule blocks a change that is right. Then change the rule, its test and this page together, rather
than adding an exception in the test alone.
