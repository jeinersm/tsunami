# Contributing to SF Tsunami Practice Signup

Thank you for your interest in contributing. This repository powers the practice signup, membership, and payment app for SF Tsunami Water Polo.

## Before you start

Read these short docs first so your change fits the existing architecture:

- [README.md](README.md) — project overview and setup
- [docs/architecture.md](docs/architecture.md) — how the static site, Edge Functions, and Postgres database fit together
- [docs/business-rules.md](docs/business-rules.md) — signup, waitlist, membership, and refund rules
- [docs/testing.md](docs/testing.md) — local test suites and CI checks
- [CLAUDE.md](CLAUDE.md) — repository rules, formatting conventions, and copy style

For larger changes, open an issue first to align on scope before writing code.

## Core conventions

- **Database is the source of truth:** All signup, capacity, waitlist, membership, and refund rules live in Postgres (`supabase/migrations/`). Do not duplicate those rules in the browser or Edge Functions.
- **Zero-build frontend:** `site/` is plain JavaScript, HTML, and CSS with no bundler or framework.
- **No secrets in git:** Never commit Stripe keys, Supabase service-role keys, or member exports.
- **US English copy:** Keep UI text, error messages, and notifications in plain US English (see `CLAUDE.md`).

## Running checks locally

The local test suites use Postgres, Deno 2, Python 3, and Node with Playwright (no live Supabase or Stripe account required):

```bash
# Fast static checks (formatting, lint, type-check, migration order, pinned actions, SQL line lengths, palette)
deno task preflight

# Database rules and callable-function checks
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql

# Edge Function tests
deno task test:functions

# Browser smoke suite
node tests/site/smoke.cjs
```

### Additional steps for specific changes

- **Database migrations:** Keep migration timestamps strictly monotonic, keep new SQL lines to 120 characters, run `scripts/schema_snapshot.sh`, and commit the updated `supabase/schema.sql`, `docs/data-model.md`, and `supabase/functions/_shared/db_types.ts`.
- **New callable database functions:** Add a corresponding entry to `tests/callable_functions.txt`.
- **Intentional UI changes:** If the `Screens` CI workflow reports expected visual diffs, approve the printed hash with `node tests/site/screens.cjs approve <hash>` and commit the approval file.

## Submitting a pull request

1. Branch off `main` and keep pull requests focused on one change.
2. Run `deno fmt` and `deno task preflight` before pushing.
3. Fill out the pull request checklist and wait for CI checks to pass.

## Community and licensing

- All participation is covered by our [Code of Conduct](CODE_OF_CONDUCT.md).
- To report a security issue, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
- By contributing, you agree that your contributions will be licensed under the [Apache License 2.0](LICENSE).
