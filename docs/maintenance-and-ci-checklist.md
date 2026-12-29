# SF Tsunami maintenance and CI checklist

## CI

- [x] Pin test dependencies and run Database, Edge Functions, Browser, and Concurrency in GitHub Actions.
- [x] Check that the test schema includes every migration in order.
- [x] Verify an intentional SQL failure turns the Database check red, then remove the probe.
- [x] Require all four checks for normal merges to `main`.
- [x] Run the same four checks before automatic or manual Pages publishes. [Passing CI rollout](https://github.com/jeinersm/tsunami/actions/runs/50247969670)
- [x] Stop Pages publishes when production is missing a migration or Edge Function from the commit (`scripts/check_live_backend.py`). `deploy.yml` redeploys changed functions.
- [x] Run the browser smoke suite with iPhone 13 emulation and axe-core in a separate CI workflow. Playwright and axe-core are pinned in the browser test lockfile.
- [x] Run the phone matrix on iPhone 13 and Pixel 7 with WCAG 2.2 AA tags (`browser-phone.yml`).
- [ ] Check the installed app on a real iPhone and a real Android phone. See "Left before launch" in [HANDOFF.md](../HANDOFF.md).
- [x] Verify end-to-end checkout and refunds in Stripe test mode. On 2026-12-19, the run from [`main` at `5880c1f`](https://github.com/jeinersm/tsunami/commit/5880c1f9cc84bb5a9aafa690265047da9e8a697a) verified hosted checkout, payment receipts, full and partial refunds, coach and automatic refunds, and cancellation for a no-refund event. Repeat these checks before each payment release.

## Frontend

- [x] Record baseline request counts for player and admin sessions using synthetic schedule and history fixtures.
- [x] Load data for the current screen. Keep the public schedule, practice availability, account data, coach tabs, and staff check-in separate.
- [x] Keep practice counts and waitlists current. Refresh affected data after saves and use focused lookups while confirming a payment.
- [x] Coalesce matching refreshes and discard stale responses after navigation or sign-out. Cover loading, retries, focus, and scrolling in Chromium.
- [x] Compare the request footprint against the baseline.
- [x] Review and publish the screen loading changes. [Pages run for PR #8](https://github.com/jeinersm/tsunami/actions/runs/50250490631)
- [x] Extract the Supabase client and request helpers into a native JavaScript module. Cover module imports in the browser harness and Pages version stamping.
- [x] Extract practice scheduling, including single edits, recurring and calendar previews, and cancellation controls.
- [x] Extract Account into its own module. Keep data loading on entry and share history rendering with Coach tools.
- [x] Extract Coach tools one workflow at a time.
  - [x] Extract the Coach Practices overview, including booking counts, refunds needing attention, and roster links.
  - [x] Extract Members, including the directory, member details, and member actions.
  - [x] Extract Payments, including failed renewals, outstanding charges, and refund dialogs.
  - [x] Extract TeamUp, including CSV imports, account linking, and duplicate review.
  - [x] Extract Reports, including attendance, member summaries, activity, reconciliation, and money exports.
  - [x] Extract Setup, including pricing and rules, agreements, memberships, pools, discount codes, and staff invitations.
  - [x] Extract Coach Check-in, including team assignments, walk-ins, and end-of-practice attendance.
- [x] Update frequently changing counts, timers, and rows in place while preserving keyboard focus and scroll position.
  - [x] Refresh Practices countdowns and spot counts in place. Keep the focused action and scroll position as availability changes.
  - [x] Update practice roster rows in place and keep the attendance action focused when a no-show is marked.
  - [x] Update live Coach Check-in rows and attendance counts in place during refreshes and check-in taps, preserving focus and scroll.
  - [x] Update end-of-practice no-show rows and counts in place, preserving checkbox focus, scroll, and unsaved selections.
  - [x] Update the Coach Check-in team board in place, preserving pointer drag-and-drop, keyboard focus, and scroll.

### First frontend slice measurements

Recorded in local Chromium with a fake Supabase client, 180 historical sessions, 70 payments, and a populated schedule and staff directory. Bytes are uncompressed fixture JSON, so they measure payload shape rather than production transfer speed.

| Screen | Requests before → after | Payload before → after |
| --- | ---: | ---: |
| Player Practices, initial or idle refresh | 21 → 12 | 56.0 → 20.4 kB |
| Admin Practices, initial or idle refresh | 27 → 12 | 180.2 → 20.4 kB |
| Account, first visit from Practices | 0 → 11 | 0 → 37.9 kB |
| Admin Coach payments, first visit | 4 → 6 | <0.1 → 0.8 kB |

Account history is fetched on entry. Practice returns from Stripe look up the relevant signup and payment instead of loading Account history.

Keep signup, capacity, membership, and refund rules in SQL. Use Stripe test mode for payment verification.
