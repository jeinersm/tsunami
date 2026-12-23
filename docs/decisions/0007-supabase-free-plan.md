# 0007. Stay on the Supabase Free plan

**Decided:** December 22, 2026, by James.

**Decision.** Production stays on Supabase Free. No feature that needs Pro.

**Turned down.** Supabase Pro, about $25 a month. It would add daily backups, no pausing, the leaked-password check,
and more room.

**Why.** The app exists to save the club money by replacing TeamUp. Pro would cut those savings by about a quarter.

**What it costs, and how each gap is covered.**
- Backups: our own nightly backup to GitHub, a restore rehearsal, and (Phase 4) an alert if a backup is stale.
- Pausing after a quiet week: the every-minute jobs keep the database busy; Phase 4 adds a site check that alerts if
  it pauses anyway.
- Leaked passwords: checked in the site instead ([0008](0008-leaked-password-check-in-site.md)).
- Limits (database size, function calls, email): a monthly check in Phase 4 warns at 80%.
