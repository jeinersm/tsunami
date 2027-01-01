# 0007. Stay on the Supabase Free plan

**Decided:** December 22, 2026, by James.

**Decision.** Production stays on Supabase Free. No feature that needs Pro.

**Turned down.** Supabase Pro, about $25 a month. It would add daily backups, no pausing, the leaked-password check,
and more room.

**Why.** The app exists to save the club money by replacing TeamUp. Pro would cut those savings by about a quarter.

**What it costs, and how each gap is covered.**
- Backups: our own nightly backup to GitHub, a restore rehearsal, and (Phase 4) an alert if a backup is stale.
- Pausing after a quiet week: Supabase says a few requests a day are enough, and doesn't say whether the database's own
  jobs count. So the Alerts workflow also asks the database something as a visitor does. Supabase emails a warning about a week
  before, and Alerts reports a paused project.
- Leaked passwords: checked in the site instead ([0008](0008-leaked-password-check-in-site.md)).
- Limits: admins are alerted at 80% of the database size, and the app stops at 400 of Gmail's 500 emails a day.
  Function calls and data sent out are far from their limits, and Supabase emails before acting on those.
  [The runbook](../runbook.md#free-plan-limits) has the numbers.
