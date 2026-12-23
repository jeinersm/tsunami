# 0002. Changes go through database functions with full rights, not row policies

**Decided:** December 2026.

**Decision.** Players and coaches read through row-level security policies, but almost every change goes through a
`security definer` function that runs with the table owner's rights and checks the caller itself (`auth.uid()`,
`is_coach()`, `is_admin()`). New functions start closed: `execute` is revoked from everyone and granted on purpose.

**Turned down.** Letting the site insert and update tables directly under row policies. A policy can say "your own
row", but not "only if a spot is free, you owe nothing, signups are open and the pause switch is off". Those checks
need several tables at once, under a lock.

**Why.** One function per action keeps each rule and its permission check in one place, and lets the database refuse
with a clear message.

**What it costs.** A function with full rights that forgets its check would expose data. Two guards:
- `tests/callable_functions.txt` lists every function players or visitors can call and the check each makes
  (`own row`, `coach`, `admin`, `public`). `tests/callable_functions_test.sql` fails if a callable function is missing
  from the list, or its check is not in its body.
- Supabase's advisor flags two read-only views that run with full rights (`practice_roster`,
  `practice_signup_counts`); see [0006](0006-accepted-advisor-warnings.md).
