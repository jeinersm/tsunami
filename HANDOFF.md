# SF Tsunami practice signup: handoff

Goal: replace TeamUp for SF Tsunami Water Polo with a Fog-style app (https://fogwaterpolo.com/app): players click a
practice, pay through Stripe, and it confirms automatically. Owner: James (a player, not a TeamUp admin).

Stack decision: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a **static site** (plain HTML/JS
with supabase-js). Fog uses Supabase too, so this mirrors it.

This file is the current status and what is left. Read it first, then:

- [README.md](README.md): setup and running the tests.
- [docs/architecture.md](docs/architecture.md): how the pieces fit and where each kind of rule lives.
- [docs/business-rules.md](docs/business-rules.md): James's decisions and the rules the database encodes.
- [docs/decisions/](docs/decisions/): why it is built this way.
- [docs/history.md](docs/history.md): every migration in one line and the full status log to Dec 22, 2026 (what each
  change did, the hosted rehearsals, the TeamUp import and duplicate review, hosting and DNS).
- [docs/gold-star-plan.md](docs/gold-star-plan.md): the findings, what is done and what is left.

## Pick up here (December 26, 2026)

For any agent or person taking over. **Phase 9 Wave 1 (D1–D6) is 100% merged into `main`** (`1887a7d`):
- `#124` (D1 plays & practice plan), `#126` (`fd6fc93`, Phase 9 docs + 13 plays JSON), `#127` (`1a79c4c`, D2 play editor), `#128` (`4f90a21`, D3 position quizzes), `#129` (`2fc64ba`, D5 new player guide), `#130` (`5e8261f`, D6 swim sets & dryland), `#131` (`1887a7d`, D4 skills checklist with migration `20261226000000_skills_checklist.sql`, 16/16 green).

### Wave 2 merge order

1. [PR #132](https://github.com/jeinersm/tsunami/pull/132) was squash-merged as `7fa0d7d` with James's approval.
   It shares the pool drawing code across the training screens and has zero database migrations.
2. Review drafts and get James's approval for each merge. Rebase or retarget the dependent draft after each parent merges.
   - [#133](https://github.com/jeinersm/tsunami/pull/133) is based on `main` and adds explicit play formations and
     in-place rename. **Migration `20261226010000_plays_formation_and_rename.sql`.**
   - [#134](https://github.com/jeinersm/tsunami/pull/134) stacks on #133 and adds full-play mirroring, quiz preview,
     and reverse ball-play quiz prompts. [#135](https://github.com/jeinersm/tsunami/pull/135) stacks on #134 and
     adds the Training hub. Both have zero migrations in their own diffs.
   - [#136](https://github.com/jeinersm/tsunami/pull/136) adds private season rank and a separate practice-match
     opt-in. **Migration `20261226020000_season_rank_match.sql`.** Refresh its schema snapshot against `main`
     after #133 and merge only after the formation migration is applied.
   - [#137](https://github.com/jeinersm/tsunami/pull/137) adds typed RPC returns. [#138](https://github.com/jeinersm/tsunami/pull/138)
     records the Phase 9 invariants and adds the quarterly restore rehearsal reminder.
     [#139](https://github.com/jeinersm/tsunami/pull/139) updates this handoff. All three have zero migrations.
3. **Ops Run 8** follows Wave 2. Set up the external uptime monitor, run the F12 alert drills on staging, and rehearse
   a refund that fails before settlement and a renewal event that arrives before the first-charge event. Use Stripe test mode.

4. **Queued after Wave 2:**
   - **D7 (`feat/video-clips`) & D8 (`feat/team-news`):** Patches are built; bump their migration timestamps strictly above `20261226020000` before applying, then run `scripts/schema_snapshot.sh`.
   - **Coaching corrections:** `fix/coach-reviewed-training` has the corrected playbook, guide, and deck sets.
     `fix/coach-reviewed-skills` adds the skills progression and stays after the two Wave 2 migrations.
     If we merge the skills update first, give D7 and D8 timestamps newer than that migration as well.
   - **PR #122 checklist:** The app domain is live. A real sign-in and Stripe test payment at the new address remain.
   - **Load club plays in the app:** Plays in the menu → "Add plays from a file" → [tsunami-plays.json](docs/plays/tsunami-plays.json) and [tsunami-plays-batches-1-2.json](docs/plays/tsunami-plays-batches-1-2.json).
   - **Tournaments (Phase 8):** Only after James confirms the four open guesses.

**How James works**

- James approves every merge, usually from a phone. Say plainly what changes, show a before and after picture, and ask
  once. Merging to `main` publishes the live site by itself and applies any migration to the live database, so say so
  when there is one.
- Keep each pull request small, and update "Done and left" in the plan in the same pull request.
- Keep pull requests that have migrations in timestamp order: a deploy refuses one older than the latest applied.

## Working rules

- All signup, capacity, waitlist, membership and refund rules live in the database. Do not re-implement them in the
  browser or the Edge Functions: change the SQL with a new migration and extend `tests/db_test.sql`.
- Never edit a migration that has been applied. Commit 166672a changed `001_schema.sql` after it was applied, so its
  fixes never reached the database (019 re-applies them).
- Run `tests/db_test.sql` with `-v ON_ERROR_STOP=1` after any schema change, so a broken line stops the run.
- A new function players or visitors can call needs a line in `tests/callable_functions.txt`.
- After a migration, run `scripts/schema_snapshot.sh` and commit what it changes.
- Never commit Stripe or Supabase service keys, member data, emails or Stripe ids: the repo is public.
- Stripe stays in test mode until James says otherwise.
- Do not copy Fog Water Polo's logo or branding. This is SF Tsunami.
- Applying a migration to production, deploying functions, DNS and merging each need James's OK. Migrations and
  functions go out through `deploy.yml` straight after a merge, once the tests pass: his OK to merge is the OK to
  deploy, so say when a pull request has a migration ([docs/deployment.md](docs/deployment.md)). Never change production's database by
  hand: `drift.yml` compares it with the migrations every night and opens an issue if they differ.

## Status (Dec 26, 2026)

**Production** (project `vpmfdpfyziyjyicebbcc`, Free plan) matches `main` (`1887a7d`):
- All migrations through `20261226000000_skills_checklist.sql` (including `20261225220000_plays.sql` and `20261226000000_skills_checklist.sql`) are merged on `main`.
- All 15 Edge Functions are deployed from `main`, so the pinned Stripe API version (`2025-02-24.acacia`) is live.
- The site at https://app.tsunamipolo.org (Cloudflare Pages) serves `main`: the `?v=` on its
  scripts is the start of the commit it was built from. It publishes from `main` only
  after the tests pass and production has every migration and function.

**The test site** is https://staging.sf-tsunami-signup.pages.dev, with its own Supabase project and Stripe sandbox. It
updates itself after every merge, before production does ([docs/deployment.md](docs/deployment.md)).

**Stripe** is in test mode. The test webhook endpoint has all 11 events. Beta testers have used the site since Dec 18;
they were told test bookings and payments are cleared before launch, while their accounts stay.

**Hosted rehearsals passed** on the live site with Stripe test mode (details in [docs/history.md](docs/history.md)):
- Paying, cancelling, coach refunds, waitlist claims, late payments refunded automatically, events, discount codes,
  coach charges to a saved card, memberships by card and bank (Dec 13 to 15, `tests/live/stripe_live.cjs`).
- Monthly bought during another membership, its first charge, a coach refund, and its renewal, with a Stripe test clock
  (Dec 21).
- Annual by bank payment, failing and succeeding (Dec 21). The failure now tells the player by email, phone alert and
  a banner.
- A cancellation refund that is pending at Stripe and then succeeds (Dec 22, test card 4000 0000 0000 7726).
- Password reset by emailed code (Dec 21).

**Not rehearsed with Stripe itself**, accepted as covered by local tests unless James decides otherwise: a refund that
fails before it settles (Stripe has no test card for it; Stripe confirmed a simulated event is the documented way),
and a renewal message arriving before the first-charge message.

**Email.** Sign-up and reset emails and the player emails (waitlist spots, Pay links, reminders, failed payments)
go through the club's Gmail account; the outbox sender has run for real. They land in spam: see Left before launch.
DNS has SPF and DMARC; DKIM waits for a key.

**Security settings** (Dec 22): passwords need 10 characters with a lowercase letter, an uppercase letter and a digit
(Supabase and the site), and the site refuses leaked passwords. Coach tools need two-step sign-in. No captcha until the
sign-in logs show a need ([docs/decisions/0009-no-captcha-yet.md](docs/decisions/0009-no-captcha-yet.md)).

**Quality work.** What is done and what is left is at the top of the
[gold star plan](docs/gold-star-plan.md#done-and-left).

## Left before launch

Each needs James, or something only James can do. In rough order:

1. **TeamUp's next charge is Dec 29.** Decide whether TeamUp keeps billing through the switch-over or those renewals
   stop first. Coach tools, TeamUp, "Download renewal handoff (CSV)" lists each member's next charge and billing owner.
2. **Email out of spam.** Choose a tsunamipolo.org mailbox in Google Workspace and generate its DKIM key in Google
   Admin (Apps, Google Workspace, Gmail, Authenticate email); publish it at `google._domainkey`, then move the Supabase
   SMTP settings and the `SMTP_USER` / `SMTP_PASSWORD` secrets to that mailbox. Also check Supabase's email rate limit
   (Authentication, Rate Limits) is about 30 an hour.
3. **Nightly backups: done.** They have run every night since December 23 ([docs/backups.md](docs/backups.md)). On the
   Free plan these are the only backups.
4. **Rehearsals only James can do:** the pause switch (Coach tools, Setup: pause with a note, check the banner,
   resume) and a phone alert arriving on a real iPhone.
5. **People:** a second admin with their own two-step sign-in, and a waitlist duty owner with a backup. Each does a
   short rehearsal (a test refund, an account recovery).
6. **Recovery targets:** accept the longest the site may be down after a failure and how much recent data may be lost.
7. **Club approvals:** the privacy policy (approved by James; publish `PRIVACY_POLICY_DRAFT.md` in Coach tools, Setup,
   Agreements), the liability waiver (`docs/waiver-draft.md`, legal review), and the pool schedule, dates, capacities
   and cancellation terms, including the Olympic Club schedule.
8. **Private records:** keep the DNS backup (`/Users/jamesmeiners/Documents/Codex/2026-12-13/i-x20/work/
   tsunamipolo-dns-backup-2026-12-13.txt`, mode 600, never commit) and do one Google Workspace send and receive check.
9. **Switch-over day** (James runs it): pilot with the beta testers, set the freeze and decision times, then follow
   [docs/cutover-run-sheet-template.md](docs/cutover-run-sheet-template.md), copied to private storage: pause bookings,
   the final TeamUp upload, reconcile, open Tsunami, announce
   ([docs/member-announcement-draft.md](docs/member-announcement-draft.md)), and the WordPress menu link.
10. **Stripe live mode**, only when James says so: run `select public.clear_test_mode_data();` (preview) and then with
    `'CLEAR TEST-MODE DATA'`, then set the live keys, a live webhook endpoint with the same 11 events,
    `STRIPE_ALLOW_LIVE=true` and `stripeMode: "live"` ([docs/deployment.md](docs/deployment.md), step 7).

**Stripe API version.** Pinned in `_shared/lib.ts` as `STRIPE_API_VERSION` (2025-02-24.acacia, stripe-node 17.7.0);
a function test checks every request names it. Stripe's 2026-09-30 version removes `payment_method_types` from
Checkout Sessions (used by `create-checkout`, `pack.ts` and `membership_checkout.ts`) and adds
`allowed_payment_method_types`, so the two change together in one upgrade. Webhook events come in the endpoint's own
version (the test endpoint is 2020-08-27); `handler.ts` reads that and the 2025-03-31 shapes.

## Open questions for James

- **Privacy policy**: `PRIVACY_POLICY_DRAFT.md` is approved by James (Dec 24) and matches the app. What's left is
  publishing it. Accepting it stays optional. Secretary contact: `secretary@tsunamipolo.org`.
- **Tiers**: Drop In, Member, Comp and Blocked exist. Add others (for example Student or Coach) once you decide.
- **Going live with Stripe**: when, and who sets the live keys. Test mode is connected and tested.
- **Google sign-in**: keep it off or add it (needs a Google OAuth client).
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).

Answered, kept for the record: attendance, inactive members' profiles and the club Gmail's copies are never deleted, and
players under 18 can't have accounts (James, Dec 24); payment methods (practices and events take cards and Link; memberships take ACH and
cards; decided Dec 12, Link allowed again Dec 15); the email sender (the club's Gmail account, Dec 21; group messages
still use Google Groups); the TeamUp migration (imported Dec 16 from James's exports, kept out of this repo; players
connect their history by email, and duplicates were reviewed with James); staying on the Supabase Free plan (Dec 22);
no captcha for launch (Dec 22).
