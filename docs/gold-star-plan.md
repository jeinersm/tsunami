# Gold star plan

The gold-standard plan (James's launch checklist, `docs/gold-standard-plan.md` in the main folder) decides whether SF Tsunami can launch. This plan is the
next step: what it takes for three demanding reviewers to each give the app an A or better. It is written on
December 22, 2026, against `main` at `42102c5`.

Nothing here blocks launch. Launch blockers stay in the gold-standard plan, and the people items there (second admin,
waitlist owner, club approvals) are not repeated here.

## Where it stands

| Reviewer | Grade now | What it looks at |
|---|---|---|
| Senior staff engineer | B+ | Whether a team could run, change and ship this safely |
| Stanford CS professor | A− | Whether the design is correct, explained and provable |
| Security and reliability lead (new, below) | B | Whether member data and money are safe, and whether anyone notices when something breaks |

Done since the first two grades: a generated schema snapshot (`supabase/schema.sql`) and data-model diagram, lint in CI,
a pause switch, and every hosted payment rehearsal that Stripe can act out.

## The third review: security and reliability lead

The perspective of someone who has run payments systems that hold personal data, asked "what happens on the worst day?"

**What earns the B.**

- Rules live in the database, so nothing can bypass them. 30 tables are deny-by-default: no policy at all, reachable
  only through checked functions.
- Every coach power needs two-step sign-in. The site sends a strict Content-Security-Policy and refuses framing.
- Stripe messages are signature-checked and recorded once. Live keys are refused without an explicit switch.
- `main` needs the four main test suites to pass. Backups run nightly, and a restore has been practised.
- Players can download their data and close their account.

**What holds it back.**

1. **A large door, checked by hand.** 109 functions run with full database rights and can be called by any signed-in
   player; one more can be called by signed-out visitors. Each one checks who is calling, and the tests cover the
   important ones, but nothing stops a future function from shipping without that check.
2. **No one is told when something breaks.** If the site goes down, emails stop sending, the nightly money check finds a
   mismatch or the backup goes stale, the evidence sits in a log or a GitHub email. Nobody is paged.
3. **Supply chain.** GitHub Actions are pinned by tag (`@v4`), not by exact version, and nothing proposes security
   updates for them or for the Deno and npm packages.
4. **Leaked passwords allowed.** Passwords must be 10 characters, but nothing stops a member from choosing one that
   has already leaked in another site's breach. Supabase's own check for this needs the Pro plan, and the club stays on
   Free.
5. **Data kept forever.** Only TeamUp imports are pruned. The activity log, email outbox, phone-alert queue and
   discount-code tries grow without limit, and the privacy policy can't yet say how long anything is kept.
6. **Production is the test bed.** Test players, test payments and the beta testers all use the live database.
7. **One person holds it all.** One maintainer knows how it works, can deploy it and has the keys.

## Every open finding

| # | Finding | From | Phase |
|---|---|---|---|
| F1 | Database functions can ship without a caller check (109 + 1 callable) | Security | 1 |
| F2 | Leaked passwords accepted (Supabase's check is Pro-only) | Security | 1 |
| F3 | Actions pinned by tag; no automatic security updates | Security | 1 |
| F4 | 4 foreign keys without an index; 1 table with two overlapping read policies | Supabase advisor | 1 |
| F5 | `app.js` is 1,823 lines; 114 lines over 160 characters (longest 430); five other files have 38–62 each | Staff | 2 |
| F6 | No formatter in CI | Staff | 2 |
| F7 | No one-page explanation of how the pieces fit | Professor | 2 |
| F8 | Handover docs too long: README 636 lines, HANDOFF 612 | Professor | 2 |
| F9 | Key decisions are buried in comments, not recorded with their reasons | Professor | 2 |
| F10 | Deploys are by hand: migrations through a connector plus a version fix, functions from a laptop | Staff | 3 |
| F11 | Nothing checks that production's database still matches the repo | Staff | 3 |
| F12 | No alerts for site down, email failing, money mismatch or stale backup | Security | 4 |
| F13 | Free plan (staying): the project can pause after a quiet week, and only our own backups exist | Staff | 4 |
| F14 | Production doubles as the test environment | Staff, Security | 4 |
| F15 | No runbook for "when X breaks" | Security | 4 |
| F16 | No retention limits beyond TeamUp imports | Security | 5 |
| F17 | Privacy policy not yet approved or published | Security | 5 |
| F18 | Function-level code coverage isn't measured | Professor | 6 |
| F19 | The correctness properties are spread across test files, not listed in one place | Professor | 2 (moved up) |
| F20 | One maintainer | Staff, Security | 6 |
| F21 | The architecture's rules are written down but nothing enforces them | Staff | 2 |
| F22 | Booking and payment state diagrams can drift from the statuses the database actually uses | Professor | 2 |
| F23 | No step-by-step picture of booking, payment and refund, including lost and repeated messages | Professor | 2 |
| F24 | No threat model tying risks to their defences and tests | Security | 2 |
| F25 | Edge Functions call the database untyped: a renamed field breaks production, not the build | Staff | 2 |

Accepted as they are, with the reason recorded in Phase 2's decision log:

- **The two flagged views** (`practice_roster`, `practice_signup_counts`) read with full rights by design. Signed-out
  visitors can't read them, and a test keeps it that way.
- **`pg_net` sits in the public schema** because Supabase installed it there, and moving it would break its scheduled
  calls.
- **25 "unused" indexes** are each on a foreign key and will be used once real members arrive.

## Phase 1: Safety nets

Small and low risk. Each item is its own pull request.

- **F1, every callable function is on a reviewed list.** A new database test reads the catalog and lists every function
  that signed-in players or signed-out visitors can call. It compares that list with `tests/callable_functions.txt`, where
  each line names the function and the check it makes: `own row`, `coach`, `admin` or `public`. A function that is
  missing, or listed but no longer callable, fails the test.
  - *Done when:* the test passes on `main`, and adding a throwaway callable function without a list entry makes it fail.
- **F2, leaked passwords refused, on the Free plan.** Supabase's own check needs Pro, so the site does it itself:
  - When a member sets or changes a password, the site checks it against the HaveIBeenPwned Pwned Passwords list. It
    sends only the first 5 characters of the password's SHA-1 hash, never the password, and refuses a match with "That
    password has appeared in a data breach. Choose another."
  - `api.pwnedpasswords.com` is added to the site's Content-Security-Policy. If the list can't be reached, the password
    is accepted, so sign-up never breaks.
  - The 10-character minimum stays. Supabase's free "required characters" setting is also on: lowercase, uppercase
    letters and digits (James turned it on Dec 22), and the site asks for the same.
  - This check lives in the site, so a determined person calling Supabase directly could skip it. The decision log
    records that as accepted, since the minimum length is still enforced by Supabase.
  - *Done when:* browser tests show a known-leaked password refused on sign-up, password change and reset, an unknown
    one accepted, and an unreachable list not blocking anyone.
- **F3, pinned actions and automatic updates.**
  - Every `uses:` points at a full commit SHA, with the version in a comment.
  - `.github/dependabot.yml` proposes weekly updates for GitHub Actions and the npm packages in `tests/site`.
  - A CI step fails if any `uses:` line isn't a 40-character SHA.
  - *Done when:* that step passes and Dependabot has opened its first pull request.
- **F4, indexes.** One migration adds the four missing foreign-key indexes and merges `account_credit`'s two read
  policies into one, with tests.
  - *Done when:* the performance advisor lists no unindexed foreign keys and no overlapping policies.

## Phase 2: Easy to read and review

- **F6, formatter.**
  - `deno fmt` with `lineWidth: 120`, run once over the site, functions and tests in a single formatting-only pull
    request, at a quiet time.
  - `deno fmt --check` goes in CI.
  - Formatting commits go in `.git-blame-ignore-revs`, so `git blame` skips them.
  - *Done when:* CI checks formatting, and no line of code or comment in `site/` or `supabase/functions/` is over 120
    characters. Text players read stays one unbroken string, so it can be searched for.
  - **Built Dec 23:** `deno fmt` at 120 columns over the site, the Edge Functions, the tests and the scripts, and
    `deno fmt --check` in CI. Lines over 160 characters in the site went from 464 to 31, every one a message players
    read. 61 long comments were rewrapped by hand and 4 end-of-line comments moved above their code. SQL isn't
    formatted (`deno fmt` doesn't read it), and the migrations stay as written.
- **F5, split `app.js`.** Split by what each part does: booking and the practice list, checkout return, account,
  rendering helpers and routing. Each becomes its own module, as the coach screens already are.
  - Behaviour must not change. All 703 browser checks pass before and after, with no test edits beyond imports.
  - *Done when:* no file in `site/` (outside `vendor/`) is over 700 lines.
  - Measured before formatting: the largest was 599. Formatting (F6) puts one statement per line, so the same files now
    run 900–1,400 lines with no change in code; from here, a file's compressed size is the measure (largest 14.5 KB).
- **F7, `docs/architecture.md`, at most 150 lines.**
  - The one diagram: browser → Supabase (database rules, Edge Functions) → Stripe, plus email and phone alerts.
  - Where each kind of rule lives, and how a booking and a payment move through the system.
  - Links to the state-transition docs and the data model.
  - *Done when:* a reader new to the code can say where to change a refund rule without searching.
- **F9, decision log, `docs/decisions/`.** One short page per decision: what we chose, what we rejected and why. Covers:
  - Rules in the database.
  - Functions with full rights instead of row policies.
  - Stripe Checkout instead of building our own payment form.
  - Recording each Stripe message once.
  - Gmail as the email sender.
  - The accepted advisor warnings above.
  - *Done when:* each accepted item and each big design choice has a page.
- **F8, shorter handover.** README becomes setup and running the tests, at most 300 lines. HANDOFF becomes status and
  open items, at most 200 lines. The business rules move to `docs/business-rules.md`, and history moves to the
  decision log.
  - *Done when:* those line limits hold, and nothing in the old docs is lost. Before anything is cut, a checklist maps
    every old section to its new home.

- **F21, architecture rules enforced by tests.** Each rule in `docs/architecture.md` names the test that enforces it.
  CI fails when one is broken. At least:
  - The site never writes to a table directly; every change goes through a database function.
  - Every database function that runs with full rights pins its `search_path`.
  - Edge Functions never insert or update money tables themselves; they call a database function.
  - *Done when:* each rule has a test, and breaking each rule on purpose makes its test fail.
  - **Built Dec 22.** Eleven rules are in `docs/architecture.md` ("Rules the tests enforce"), checked by
    `tests/functions/architecture_test.ts` and the "architecture rules" in `tests/db_test.sql`; each failed on a
    planted break. The first rule was narrowed to what is true: the site writes only the staff settings Coach tools
    edit, behind coach-only policies. Writing the rules turned up one real gap, now closed: visitors and players
    held TRUNCATE, TRIGGER and REFERENCES on 14 tables ([decision 0010](decisions/0010-design-rules-as-tests.md)).
- **F19, `docs/invariants.md` (moved up from Phase 6).** Each promise the system makes, listed with the tests that
  prove it. For example: never over capacity, one net payment per booking, credit always adds up, waitlist order
  kept, a refund never more than paid.
  - *Done when:* every line names at least one test, and a planted bug for each of the top five is caught.
  - **Built Dec 22.** 19 promises, 35 named checks; `tests/functions/invariants_doc_test.ts` fails if a named check
    disappears. Planted bugs caught for capacity, waitlist order, a second payment, refund share and credit (the
    last two from earlier runs), recorded in `docs/booking-state-transitions.md`.
- **F22, state diagrams checked against the code.** The booking and payment state docs get diagrams, and a test
  compares each diagram's states with the statuses the database allows.
  - *Done when:* adding a status to the database without the diagram, or the other way round, fails CI.
  - **Built Dec 22, and further than planned.** Seven diagrams, one per status column; a test fails if a status
    column has no diagram, so it found the two upload statuses missing. The booking diagram is also checked move by
    move: the generated sequences fail on any status change it doesn't draw, and on any drawn move CI's 40 runs never
    make.
- **F23, step-by-step diagrams.** Booking, payment and refund, each message between browser, database, Edge Function and
  Stripe, including what happens when a message is lost or arrives twice.
  - *Done when:* each failure branch in the diagrams names the code and the test that handle it.
  - **Built Dec 22:** `docs/flows.md`, three sequence diagrams with 21 failure cases, each naming the code and a check;
    `invariants_doc_test.ts` fails if a named check disappears (it caught one I had put in the wrong file).
- **F24, threat model, `docs/threat-model.md`.** What is worth protecting (money, member data, coach powers), who might
  attack it, the trust boundaries, and each risk's defence.
  - *Done when:* every risk names its defence and a test or an accepted decision page.
  - **Built Dec 22:** 19 risks, 16 handled with a named check and 3 accepted with their reason; a test fails if a
    risk has neither. Writing it added one more enforced rule: the site never turns a string into HTML or code.
- **F25, types generated from the database.** The database's tables and functions as TypeScript types, used by the
  Edge Functions' database calls; CI checks the types are current.
  - *Done when:* renaming a function argument in a migration without updating its caller fails CI.
  - **Built Dec 22:** `scripts/db_types.ts` writes the 308 database functions the Edge Functions may call, with their
    arguments, from `schema.sql`; every `rpc` call is checked against them. A misspelled argument and an unknown
    function name both failed `deno task check`. Turning it on found two calls that could send an argument as
    `undefined`, which supabase-js drops, so the call would have failed: a coach charge with no customer and a
    membership Checkout with no plan. Both are fixed. It doesn't type what a function returns yet.

## Phase 3: Safe, repeatable deploys

- **F10, a deploy pipeline with your approval.**
  - A `deploy.yml` workflow runs when `main` changes, or by hand.
  - It applies new migrations with `supabase db push` and deploys only the functions that changed.
  - It runs against staging first, then waits in a GitHub `production` environment that needs your approval before
    touching production.
  - The site publish already waits for production, so it follows on its own.
  - This ends the manual "fix the version number" step.
  - *Done when:* a pull request with a migration and a function change reaches production through the pipeline only,
    and the publish pre-check passes.
- **F11, a nightly drift check.**
  - Each night, production's schema is dumped with the same settings as `scripts/schema_snapshot.sh` and compared with
    `supabase/schema.sql`.
  - Any difference opens a GitHub issue.
  - *Done when:* a deliberate harmless change made on staging, the only place it is tried, is reported the next morning.

## Phase 4: Someone notices

- **F12, alerts.** All of this runs on free tools: scheduled GitHub workflows, our own phone alerts and email.
  - A scheduled check every 15 minutes covers four things: the site loads, the Edge Functions answer, the email outbox
    has no messages stuck over 30 minutes, and the nightly money check found no mismatch. Phase 3's drift check, and the
    backup-freshness and money-check workflows, also open a GitHub issue when they fail.
  - Alerts reach admins by phone alert and email, not only GitHub.
  - *Done when:* each failure, faked on staging, reaches an admin within 15 minutes.
- **F13, staying on Free, safely.** Decided: the club stays on the Free plan. The app exists to save the club money,
  and Supabase Pro would cut those savings by about a quarter. That means:
  - **Pausing:** Supabase pauses Free projects after about a week of low activity. Before launch, check with Supabase's
    docs or support whether the every-minute email and alert jobs already count as activity. If not, a scheduled GitHub
    workflow makes a real read every day. Either way, the 15-minute site check below alerts if the project pauses.
  - **Backups:** our nightly backups are the only ones, so the backup-freshness alert and a restore practised every
    90 days are required, not optional.
  - **Limits:** a written note of the Free limits that matter here: database size, Edge Function calls, emails. The
    monthly check below warns at 80% of each.
  - *Done when:* the decision log records Free with these safeguards, the pause question is answered, and the limits
    check runs.
- **F14, separate test environment.**
  - Beta testers and payment rehearsals move to staging, which is already set up.
  - The pilot accounts and test payments come out of production with `clear_test_mode_data` at go-live.
  - *Done when:* production holds only real members, and the run sheet points testers at staging.
- **F15, runbook, `docs/runbook.md`.** One page per bad day: site down, payments failing, emails in spam or not sending,
  a member double-charged, a bad deploy (roll back, or pause bookings), a lost admin phone.
  - *Done when:* the second admin follows two of the pages on staging without help.

## Phase 5: Data kept only as long as needed

- **F16, retention.**
  - A migration sets limits and a nightly prune: sent emails and phone alerts after 90 days, discount-code tries after
    30 days, activity log after 2 years.
  - Payments and refunds are kept 7 years, for the club's tax records.
  - *Done when:* database tests show the prune removes only rows past their limit, and the privacy policy states each
    limit.
- **F17, privacy policy.** You approve `PRIVACY_POLICY_DRAFT.md` with the limits above, and it is published in Coach
  Setup.
  - *Done when:* players see it at sign-up, and a member's data download matches what it promises.

## Phase 6: Proof and people

- **F18, coverage.**
  - `deno test --coverage` runs for the Edge Functions, and CI reports it.
  - A floor is set at today's number, so coverage can rise but not fall.
  - *Done when:* CI fails if function coverage drops below the floor.
- **F20, a second maintainer.**
  - Someone other than you sets up the repo from the README alone and runs every test suite.
  - They then ship one small change through the Phase 3 pipeline.
  - *Done when:* both happen in under an hour, with the README fixed wherever they got stuck.

## What gold star means

Each reviewer gives an A or better when all of this is true:

- Every finding above is closed, or recorded in the decision log with its reason.
- CI checks format, lint, types, the schema snapshot, the callable-function list and pinned actions, and keeps coverage
  above its floor.
- Production changes only through the approved pipeline, and the nightly drift check is clean.
- A site outage, stuck email, money mismatch or stale backup reaches an admin within 15 minutes.
- A restore has been practised in the last 90 days.
- No site file is over 700 lines, and README, HANDOFF and the architecture page stay within their limits.
- A second person has set it up and shipped a change.

## Decisions for you

1. **Pipeline access (F10):** create a Supabase access token for a GitHub `production` environment, with you as the
   required approver.
2. **Retention limits (F16):** accept the limits proposed above, or change them.
3. **Second maintainer (F20):** who.
4. **Required password characters (F2):** done Dec 22. James set Supabase's password requirements to lowercase,
   uppercase letters and digits.

Decided: stay on the Supabase Free plan (F13), because Pro would cut the app's savings by about a quarter.

## Order and size

Suggested order: Phase 1, then Phase 2, then 3 and 4 together, then 5 and 6.

| Phase | Pull requests | Needs you |
|---|---|---|
| 1 | 4 | Password-characters toggle |
| 2 | 5, including one formatting-only | Review the doc cuts |
| 3 | 2 | Access token, approval setup |
| 4 | 3 | Second admin for the runbook test |
| 5 | 2 | Retention limits; privacy policy approval |
| 6 | 3 | A second maintainer |

Phases 1 and 2 need almost nothing from you and can start right away.
