# Contributing to SF Tsunami Practice Signup

Thank you for your interest in contributing. This repository powers the practice signup, membership, and payment app for SF Tsunami Water Polo.

## Before you start

Read these short docs first so your change fits the existing architecture:

- [docs/maintainer-guide.md](docs/maintainer-guide.md): setting up your computer, and your first change from start to finish
- [docs/how-to-change.md](docs/how-to-change.md): the steps for common changes, and [docs/code-map.md](docs/code-map.md): which file does what
- [docs/architecture.md](docs/architecture.md) — how the static site, Edge Functions, and Postgres database fit together
- [docs/business-rules.md](docs/business-rules.md) — signup, waitlist, membership, and refund rules
- [docs/testing.md](docs/testing.md) — local test suites and CI checks

For larger changes, open an issue first to align on scope before writing code.

## Core conventions

- **Database is the source of truth:** All signup, capacity, waitlist, membership, and refund rules live in Postgres (`supabase/migrations/`). Do not duplicate those rules in the browser or Edge Functions.
- **Zero-build frontend:** `site/` is plain JavaScript, HTML, and CSS with no bundler or framework.
- **No secrets in git:** Never commit Stripe keys, Supabase service-role keys, or member exports.
- **US English copy:** Keep UI text, error messages, and notifications in plain US English.
- **Words people read:** Before writing or changing any, read "Words" in [the design system](docs/design-system.md#words).

## Running checks locally

The local test suites use Postgres 17, Deno 2, Python 3, and Node with Playwright (no live Supabase or Stripe account required):

```bash
# Fast static checks (formatting, lint, type-check, migration order, pinned actions, SQL line lengths, palette)
deno task preflight

# Database rules and callable-function checks
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/name_change_test.sql

# Edge Function tests
deno task test:functions

# Browser smoke suite
node tests/site/smoke.cjs
```

### Additional steps for specific changes

- **Database migrations:** Keep migration timestamps strictly monotonic, keep new SQL lines to 120 characters, run `scripts/schema_snapshot.sh`, and commit the updated `supabase/schema.sql`, `docs/data-model.md`, and `supabase/functions/_shared/db_types.ts`.
- **New callable database functions:** Add a corresponding entry to `tests/callable_functions.txt`.
- **UI changes:** The `Screens` CI workflow shows what changed on screen in a comment on the pull request. Check that each change is meant before merging.

## Submitting a pull request

1. Branch off `main` and keep pull requests focused on one change.
2. Run `deno fmt` and `deno task preflight` before pushing.
3. Fill out the pull request checklist and wait for CI checks to pass. [When a check fails](docs/testing.md#when-a-check-fails) says what each one usually means.
4. Merging puts the change live. See [How a change reaches players](docs/maintainer-guide.md#how-a-change-reaches-players).

## Community

- All participation is covered by our [Code of Conduct](CODE_OF_CONDUCT.md).
- To report a security issue, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
