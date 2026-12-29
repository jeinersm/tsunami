## Summary

<!-- Describe what this PR changes and why. -->

## Checklist

- [ ] `deno task preflight` passes locally
- [ ] Tests added or updated for behavior changes (`tests/db_test.sql`, `tests/functions/`, or `tests/site/`)
- [ ] If migrations were added: ran `scripts/schema_snapshot.sh` and committed `supabase/schema.sql`, `docs/data-model.md`, and `supabase/functions/_shared/db_types.ts`
- [ ] If a new callable database function was added: updated `tests/callable_functions.txt`
- [ ] If UI appearance changed intentionally: approved screenshots with `node tests/site/screens.cjs approve <hash>`
- [ ] No secrets, keys, or private member data committed
