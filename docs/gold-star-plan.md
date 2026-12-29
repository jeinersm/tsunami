# Gold star plan

The gold-standard plan (James's launch checklist, which James keeps privately) decides whether SF Tsunami can launch. This
plan is the next step: what it takes for three demanding reviewers to each give the app an A or better. It is written on
December 22, 2026, against `main` at `42102c5`.

Nothing here blocks launch. Launch blockers stay in the gold-standard plan, and the people items there (second admin,
waitlist owner, club approvals) are not repeated here.

## Done and left

As of December 28, 2026. "Left" also covers items that are built but not yet proved the way their "Done when" asks.

| Phase | Done | Left |
|---|---|---|
| 1. Safety nets | All: F1 to F4 | |
| 2. Easy to read and review | All: F5 to F9, F19, F21 to F25 | |
| 3. Safe deploys | All: F10 and F11 | |
| 4. Someone notices | F12 and F13. F14 and F15 are built | F15: try it. F14: move the testers |
| 5. Data kept only as needed | F16 | F17: a lawyer's review, then publish the policy |
| 6. Proof and people | F18 | F20: a second maintainer |
| 7. Easy and a pleasure to use | F26 to F34, F36 to F48, James's five extra moments, and the recap's rank and match | Phone checks, F35 |
| 8. Tournaments | All: the saved top three cap numbers, T1 to T5 | |
| 9. Player development | D1 to D8, the coach review follow-ups | Use at practice, D9 |

**To build**

- [x] The season recap's rank and match (Phase 7).
- [x] Tournaments (Phase 8): T1 to T5 are built.
- [x] Player development (Phase 9): the coach review follow-ups and the on-deck practice-plan upgrades (#187, #193, #197,
  #199).
- [ ] D9, game stats. Last, and not a priority.

**To try or check**

- [x] F10: a real Edge Function change went through staging and production, with its migration (#190, Dec 28).
- [x] F11: a harmless change made on staging was reported (Dec 27).
- [x] F12: every failure the database watches for, faked on staging, sent its email within 15 minutes (Dec 27).
- [ ] F42: look at the installed app on a real iPhone and a real Android phone.
- [x] F44: open the calendar file on a real iPhone.

**Needs James or the club**

- [ ] F17: James sends the privacy policy to a lawyer after January 5, 2027, with the newest features added, then publishes
  it in Coach tools, Setup, Agreements.
- [ ] F14: say when the beta testers move to the test site, and when test data comes out of the live app.
- [ ] F20: name a second maintainer, who then sets up the repo and ships one change.
- [ ] F15: the second admin follows two pages of the runbook on staging.
- [ ] F35: five players and two coaches try the main tasks on their own phones.
- [x] Phase 8: confirm or correct the four guesses about tournaments.

**Club tools built outside these phases** (December 28): feature switches, club records, the safety page and aid note,
practice leads, club events and volunteer shifts, and membership pauses. [HANDOFF.md](../HANDOFF.md) lists them with
their pull requests.

What must happen before launch is separate: see "Left before launch" in [HANDOFF.md](../HANDOFF.md).

## Where it stood on December 22

The grades and reviews below are from before this work and have not been redone.

| Reviewer | Grade then | What it looks at |
|---|---|---|
| Senior staff engineer | B+ | Whether a team could run, change and ship this safely |
| Stanford CS professor | A− | Whether the design is correct, explained and provable |
| Security and reliability lead | B | Whether member data and money are safe, and whether anyone notices when something breaks |
| UI/UX and design systems lead (new, below) | B | Whether players and coaches can do their task fast on a phone, in one consistent design |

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

## The fourth review: UI/UX and design systems lead

The perspective of a product designer who has shipped consumer phone apps and run a design system: can a player book
and pay in under a minute on a phone at the pool, can a coach run a session one-handed, and do the screens read as one
system? Reviewed Dec 22 from the real screens: the browser suite run on an iPhone 13 with a screenshot at the end of
each of its scenarios (65 distinct screens), plus `site/styles.css` and the view code.

**What earns the B.**

- Phone first, and it shows: one column, big tap areas on the booking tiles and check-in, the header scrolls away on
  phones so it never covers a button, and nothing scrolls sideways (a test checks every screen).
- Accessibility is tested, not hoped for. axe-core finds no WCAG 2.1 A or AA problem on any screen, on an iPhone and in
  dark mode. Focus rings, reduced motion and colour contrast are handled, and the reasons are written next to the
  colours.
- Status is always visible and in words: "You're in", "Pay to confirm", "Waitlist #1", "Held until 11:13 PM", "Full
  refund until Wed, Dec 23 at 6:45 PM". A player rarely has to guess where they stand.
- Plain language throughout, with empty states that say what will appear ("Nothing waiting. Refunds that have not gone
  through show up here.").
- Colour, type and dark mode are tokens in one place, matched to tsunamipolo.org, and the roster shows first name and
  last initial only.

**What holds it back.**

1. **Errors float away.** A wrong password, a failed payment or a refused booking appears as a red toast in the middle
   of the screen, often four to eight lines long. It covers the card it is about and then disappears. Errors belong next
   to what caused them: under the field, on the card, or in a banner that stays until it is dealt with.
2. **The main button looks switched off.** Primary actions ("Sign in", "Create account", "Pay $15") are pale green with
   dark text, quieter than the white secondary buttons beside them. On a bright pool deck the one thing to tap should be
   the strongest thing on the screen.
3. **Banners pile up above the list.** The test-mode notice (gone at launch), then up to three action banners ("You owe
   $15", "A spot opened", "Finish paying") can push the first practice below the fold. There is no single "needs you"
   area that puts the most urgent thing first.
4. **Coach tools have two layers of tab grids.** Seven tabs wrap to two rows, and Reports adds five more in two rows,
   so a quarter of a phone screen is navigation before any content.
5. **Long explanations up front.** The waitlist rules, the pause switch and several reports open with a paragraph of
   five to nine lines. They are clear, but they sit between the person and the thing they came to do.
6. **No scale behind the tokens.** The stylesheet uses 19 font sizes, 16 corner radii and 57 different paddings, and 19
   elements are styled inline in the code. Nothing documents the components (button, chip, card, banner, sheet,
   field), so new screens drift: the coach's account credit form uses unstyled browser fields.
7. **Small tap targets.** Small buttons are about 37 px tall and chips about 27 px, under the 44-point size phones are
   designed around. Nothing tests target size.
8. **First-run gates arrive one at a time.** Profile, code of conduct, waiver, USA Water Polo and agreements each appear
   as a separate banner when they block something. A new player can't see how many steps are left.
9. **A visible bug.** The coach's member panel prints "null" and "nullnull" where an optional line is missing (the DOM's
   `replaceChildren` writes `null` as text, unlike the app's `h()`), so a coach sees it for most members.
10. **Not yet tested with players.** The beta testers use it, but no one has watched five players try the main tasks
    and timed them.

## Every finding

What is still open is under [Done and left](#done-and-left).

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
| F26 | The coach's member panel prints "null" where an optional line is missing | UX | 7 |
| F27 | Errors appear as long floating toasts instead of next to their cause | UX | 7 |
| F28 | The primary button is the palest on the screen | UX | 7 |
| F29 | Action banners stack and push the practice list down | UX | 7 |
| F30 | Coach tools open with two layers of wrapping tab grids | UX | 7 |
| F31 | No type, spacing or radius scale; no documented components | UX | 7 |
| F32 | Small buttons and chips under the 44-point tap size; untested | UX | 7 |
| F33 | First-run requirements arrive one banner at a time | UX | 7 |
| F34 | Long explanations sit before the main content | UX | 7 |
| F35 | Never tested with players watching | UX | 7 |
| F36 | No screenshot comparison: a layout change can ship unseen | UX | 7 |
| F37 | Nothing measures content moving during loads and redraws (the lost-place bug) | UX | 7 |
| F38 | Screens untested with long names, large text, narrow phones, slow or no network | UX | 7 |
| F39 | Tests run only in Chrome; iPhone Safari's quirks are untested | UX | 7 |
| F40 | A script error on a player's phone leaves no trace | UX | 7 |
| F41 | The app uses the old green, not the club's 2026 colours | UX | 7 |
| F42 | Added to a home screen, it still feels like a website | UX | 7 |
| F43 | Screen changes jump; loading shows spinners | UX | 7 |
| F44 | Booking ends without a moment, a calendar entry or directions | UX | 7 |
| F45 | Claiming a waitlist spot feels like a form, not good news | UX | 7 |
| F46 | Regulars rebook the same practice from scratch every week | UX | 7 |
| F47 | Nothing marks a player's milestones or season | UX | 7 |
| F48 | Empty states and errors read like a system, not a teammate | UX | 7 |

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
  - **Built Dec 22:** `deno fmt` at 120 columns over the site, the Edge Functions, the tests and the scripts, and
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
  - It runs against staging first, then waits in a GitHub `prod` environment that needs your approval before
    touching production.
  - The site publish already waits for production, so it follows on its own.
  - This ends the manual "fix the version number" step.
  - *Done when:* a pull request with a migration and a function change reaches production through the pipeline only,
    and the publish pre-check passes.
  - **Built Dec 23, done Dec 28:** `deploy.yml` does all of this, staging included since Dec 24. #190 changed three
    functions and the database, and reached staging, then production, through it, and the site published after. James
    chose that nothing waits for a second approval: his OK to merge is the go-ahead.
- **F11, a nightly drift check.**
  - Each night, production is compared with a database built from the migrations. Any difference opens a GitHub issue.
  - *Done when:* a deliberate harmless change made on staging, the only place it is tried, is reported the next morning.
  - **Done Dec 27:** `drift.yml` runs `scripts/schema_drift.py`. It reads the database's own catalogs
    instead of comparing dumps with `supabase/schema.sql`, because a dump's text changes with the Postgres version
    (production runs 17, the snapshot 16). Its tests make each kind of change by hand on a local copy. Its first
    comparison found two tables whose row security was on in production but not in the migrations;
    `20261224000000` records it. Started by hand with **staging** checked, it named both changes planted there in an
    issue. The try also found that this check and `alerts.yml` couldn't find their own open issues again, so they would
    never have closed one, and `alerts.yml` would have opened another at every run. Both now ask GitHub's API directly.

## Phase 4: Someone notices

- **F12, alerts.** All of this runs on free tools: scheduled GitHub workflows, our own phone alerts and email.
  - A scheduled check every 15 minutes covers four things: the site loads, the Edge Functions answer, the email outbox
    has no messages stuck over 30 minutes, and the nightly money check found no mismatch. Phase 3's drift check, and the
    backup-freshness and money-check workflows, also open a GitHub issue when they fail.
  - Alerts reach admins by phone alert and email, not only GitHub.
  - *Done when:* each failure, faked on staging, reaches an admin within 15 minutes.
  - **Done Dec 27:** GitHub's nightly runs here start 5 to 9 hours late, so the main check runs in the
    database every 5 minutes (`check_app_health`), with a burst of phone errors (F40) as a fifth thing to watch.
    `alerts.yml` watches from outside for what the database can't report. Each failure is faked in the tests. On
    staging, all seven (site, functions, emails, errors, money, a late money check and space) sent their emails. Phone
    alerts are off there, and `alerts.yml` only watches production, so those two were tried only in tests. If
    Supabase itself is down, the alert depends on GitHub's late schedule: a free outside monitor would close that gap.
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
  - **Built Dec 24:** the numbers are in `docs/runbook.md`. The database warns at 80% all the time, not monthly. Function
    calls and data sent out have no check of ours: Supabase emails first. Measuring found `pg_cron`'s log growing about
    0.9 MB a day with nothing trimming it; it is now kept 14 days. The restore every 90 days is
    started by hand (Actions, Backup restore rehearsal); nothing reminds anyone yet.
- **F14, separate test environment.**
  - Beta testers and payment rehearsals move to staging, which is already set up.
  - The pilot accounts and test payments come out of production with `clear_test_mode_data` at go-live.
  - *Done when:* production holds only real members, and the run sheet points testers at staging.
  - **Started Dec 24:** `staging.yml` keeps a marked test site and its project up to date
    ([deployment.md](deployment.md#staging)). It has its own Stripe sandbox, and a sign-up and a test payment
    worked there (Dec 24). Left: moving the testers.
- **F15, runbook, `docs/runbook.md`.** One page per bad day: site down, payments failing, emails in spam or not sending,
  a member double-charged, a bad deploy (roll back, or pause bookings), a lost admin phone.
  - *Done when:* the second admin follows two of the pages on staging without help.
  - **Written Dec 24, not tried:** it waits for the second admin.

## Phase 5: Data kept only as long as needed

- **F16, retention.**
  - A migration sets limits and a nightly prune: sent emails and phone alerts after 90 days, discount-code tries after
    30 days, activity log after 2 years.
  - Payments and refunds are kept 7 years, for the club's tax records.
  - *Done when:* database tests show the prune removes only rows past their limit, and the privacy policy states each
    limit.
  - **Built Dec 23**, with the limits as proposed (James, Dec 23): `prune_old_records()`, nightly. Emails and alerts
    that never went out go after 90 days too. Payments are never deleted automatically; the oldest reach 7 years in
    2033 at the earliest. Attendance and inactive members' profiles have none (James, Dec 24).
- **F17, privacy policy.** You approve `PRIVACY_POLICY_DRAFT.md` with the limits above, and it is published in Coach
  Setup.
  - *Done when:* players see it at sign-up, and a member's data download matches what it promises.
  - **Rewritten Dec 24** with James's answers and checked against the code, and approved by James. Left: a
    lawyer's review, then publishing it. The app refuses birthdays under 18 (`20261224180000_adults_only.sql`).
    Attendance, inactive members' profiles and the club Gmail's copies have no limit: James doesn't plan to delete them.

## Phase 6: Proof and people

- **F18, coverage.**
  - `deno test --coverage` runs for the Edge Functions, and CI reports it.
  - A floor is set at today's number, so coverage can rise but not fall.
  - *Done when:* CI fails if function coverage drops below the floor.
  - **Built Dec 24:** measuring showed that no test ran any function's own `index.ts`, where the sign-in checks are.
    `tests/functions/endpoints_test.ts` now calls all 15 as deployed. The floors, 90% of lines and 83% of branches, are in
    `tests/check_function_coverage.py`, which also fails for a function no test loads.
- **F20, a second maintainer.**
  - Someone other than you sets up the repo from the README alone and runs every test suite.
  - They then ship one small change through the Phase 3 pipeline.
  - *Done when:* both happen in under an hour, with the README fixed wherever they got stuck.

## Phase 7: Easy to use, and a pleasure to use

Order: F26 first; then the safety nets (F36 to F40), so every later visual change is checked; then the identity and
foundations (F41 to F43, with F27 to F34 built on them); then the moments (F44 to F48); F35 last, on the finished app.

### Fixes

- **F26, fix the "null" text.** One helper that skips empty children, used everywhere the code fills an element.
  - *Done when:* the browser suite fails on any screen whose text contains "null", "undefined" or "NaN", and passes.
    Built in #83: `fill()` and `add()`, a design rule test, and a guard watching every screen the suite draws.
- **F27, errors where they happen.** Form errors under the field, tied to it for screen readers (`aria-describedby`)
  and kept until fixed; errors about a practice on its card; toasts only for short confirmations ("Saved").
  - *Done when:* no error toast is longer than one line, and every form error is announced and stays visible.
  - Built: `site/problems.js`. There are no error toasts any more. A dialog that closes before its work fails hands the
    error to the card or panel it was opened from.
- **F28, one clear primary button per screen.** A solid, high-contrast primary style (the deep club teal with white
  text, 5.8:1; see F41), with secondary and quiet styles beneath it.
  - *Done when:* each screen has at most one primary button, and the colour check covers all three styles.
    Built: `tests/site/smoke.cjs` fails on a screen with two, and `tests/site/palette.cjs` checks the styles.
- **F29, one "needs you" area.** Action banners merge into one list at the top, most urgent first (pay before a hold
  runs out, then owed, then profile), each with one button. The practice list starts on the first screen.
  - *Done when:* with three things owed, the first practice still shows without scrolling on an iPhone SE.
  - Built: `needsYou()` in `site/practices-view.js`. With more than three things, two show and a button opens the rest.
    Notices with nothing to do (bookings paused, payment being confirmed) stay outside it. "Give it up" is on the
    practice card only. The test-version notice takes some of the first screen until real payments start.
- **F30, simpler coach navigation.** Group the seven sections into four (Today, People, Money, Setup) with the rest
  one tap down, and Reports as a list rather than a second tab grid.
  - *Done when:* coach navigation takes one row on a 375-pixel-wide phone.
  - Built: `coachNav()` in `site/staff-view.js`. Today opens the practices and Setup opens setup. People (Members, USA
    Water Polo, TeamUp) and Money (Payments, Reports) open a short list. Addresses such as `#coach/members` are the same.
- **F31, a design system you can see.**
  - A type scale (6 sizes), a spacing scale (8 steps) and 4 radii as tokens; every size in `styles.css` uses one.
  - The inline styles move into classes.
  - A `docs/design-system.md` page, plus a hidden `#styleguide` screen showing every component in light and dark.
  - *Done when:* a test fails on a font size, padding or radius in `styles.css` that isn't a token, and on any inline
    style outside the few that must be computed.
  - Built: the steps, `#styleguide` and `docs/design-system.md`. `tests/site/palette.cjs` is the test. The debug log
    (`?debug=1`) keeps its own styles, because it has to work when the app's don't.
- **F32, thumb-sized targets.** Every button, chip that acts, and link in a list is at least 44 by 44 points (24 at the
  very least, WCAG 2.2's floor, for dense coach tables).
  - *Done when:* the browser suite measures every tappable element on every screen and fails under the limit.
  - Built: `tests/site/taps.cjs`. Only the team picker, with 2 to 4 teams side by side, uses the 24-point floor.
- **F33, a first-run checklist.** One card for a new player: "Before your first practice: 2 of 4 done", with each step
  linked. Banners for those steps stop once the card shows.
  - *Done when:* a new player sees every remaining step on one screen.
  - Built: `setupSteps()` and `firstRun()` in `site/practices-view.js`. Each step opens its own section of the Account
    page. Someone already set up who has a new version to agree to gets one "needs you" row instead.
- **F34, shorter explanations.** Each long paragraph becomes one line plus "How this works", opened on tap.
  - *Done when:* no explanation before a screen's main content runs longer than two lines on a phone.
  - Built: `explain()` in `site/view-helpers.js`. The layout checks (`tests/site/layout.cjs`) measure every section.
- **F35, test with players.** Five players and two coaches, on their own phones, each try: sign up, book and pay, join
  a waitlist and claim the spot, cancel, and (coaches) run check-in and a refund. Time each task and note where they
  stop. Repeat after Phase 7.
  - *Done when:* every task succeeds for at least four of five people, booking and paying takes under a minute, and
    the findings are written up in `docs/usability-test.md`.

### No weird UI

- **F36, screenshot comparison.** Every screen the browser suite reaches is photographed on a phone, a tablet and a
  desktop, in light and dark, and compared with the approved picture; CI shows any change beside the original.
  - *Done when:* a one-pixel change to a button's padding fails CI with the before and after pictures attached, and
    approving a new picture is one command.
    Built as a comparison with `main` on every pull request, so no pictures are kept in the repo
    (`tests/site/screens.cjs`, `docs/testing.md`).
- **F37, nothing moves while you read.** The suite records layout shift (the browser's own measure) during every load
  and redraw, and the position of what was on screen before and after.
  - *Done when:* any redraw that moves visible content more than 2 pixels fails, on every screen, not only the two
    cases found on Dec 22 (a banner above, and a reload).
    Built in `tests/site/layout.cjs`, for up and down movement.
- **F38, stress screens.** The same screens with very long names, emoji and accents, the phone's largest text size, a
  320-pixel-wide screen, a slow network and no network.
  - *Done when:* none shows text running off the screen or cut off mid-word, overlapping controls, or a blank screen;
    offline shows a clear "You're offline" with the last loaded practices.
    Built: long names, large text and 320 pixels in `tests/site/layout.cjs`; slow fonts and no network in
    `tests/site/smoke.cjs`. The phone keeps the practice schedule only, with no names (`site/saved-schedule.js`).
- **F39, real iPhone Safari.** The main journeys also run in Mobile Safari in the iOS Simulator: the keyboard over a
  field, the notch and home bar, bouncy scrolling, Back from Stripe.
  - *Done when:* sign up, book and pay, claim a waitlist spot and cancel pass in Mobile Safari before each release.
    Built in `tests/site/safari.cjs`, run by the iPhone Safari workflow after each merge that touches the site and
    every night. GitHub runs short of Macs too often for it to hold up pull requests; run it by hand for a risky one.
- **F40, errors from real phones.** A script error on a player's phone is recorded (message, screen, version; no
  personal data) in a database table on the Free plan, and a "Report a problem" link sends the page's debug log.
  - *Done when:* a deliberate error on staging appears in the coach view within a minute, and the Phase 4 alerts warn
    on a burst of them.
    Built (`site/errors.js`, `app_errors`). The burst warning is one of the Phase 4 alerts (F12). The note
    sends the screens and buttons that led up to it, never names or typed text. Until staging exists it is tested
    locally (`tests/site/app-errors.cjs`).

### A real visual identity

- **F41, the club's 2026 colours and logo.** From the 2026 branding deck (slides 123 to 127), chosen to stand out
  among IGLA teams and to sit beside goalie-cap red.
  - **Teal leads:** Light Teal `#6aaa92` and Dark Teal `#548972` are the club's colours now, and the app wears them:
    the header, the wave, the main button, links and highlights. They replace the old green tokens.
  - **Blue remembers:** Dark Blue `#09477b` and Light Blue `#2398ba` are the earlier colours, kept as a small nod to
    the club's history and used sparingly: the wave "T" logo's past, a season recap or a milestone,
    never for everyday controls.
  - **Black and International Orange** (the Golden Gate Bridge's colour, `#c0362c`) are the club's alternates: black
    for bold surfaces such as the sign-in hero or a recap card, with Light Teal on it (7.8:1); orange for small,
    special highlights such as the "You're in" moment or a milestone. Orange passes on cream (5.3:1) and with white
    text (5.5:1), but not as text on black or dark mode (3.3 to 3.8:1). It sits close to the error red and to
    goalie-cap red, so errors get their own clearly different red and an icon, never colour alone.
  - **Contrast:** both teals are too light for small text on cream (2.6 and 3.9:1), and white text on Dark Teal is
    4.0:1, just under the 4.5:1 that body text needs. So small text, links and the main button use a deeper shade of
    Dark Teal, `#436e5b` (5.6:1 on cream, 5.8:1 with white text), and the brand teals fill large shapes, the wave and
    accents. Dark text on Light Teal (7.0:1) works for chips and tags. In dark mode, Light Teal carries text and
    accents on the dark background (6.7:1).
  - The wave "T" logo stays as the app's mark.
  - **Block letters for big moments.** The block-letter style from the deck (heavy letters, open kerning, slightly
    imperfect spacing; slides 15 and 16) becomes the app's display lettering wherever a moment deserves a shout: the
    "You're in" card, a waitlist win, milestones and the season recap. No anniversary branding: the club is in its
    26th season, and the deck's "25th" lockup is not used. The style stays out of navigation, forms and body text, so
    it keeps its punch; any web font standing in for it is open-licensed.
  - Original work for SF Tsunami only; nothing from other clubs.
  - *Done when:* every colour in `styles.css` is a token from this palette or a checked shade of it, blue appears only
    in the heritage places listed, the contrast test covers every text and button style in both modes, and James
    approves screenshots of the main screens.
    Built in `site/styles.css`, checked by `tests/site/palette.cjs`. Block letters and International Orange come with the
    moments that use them (F44, F45, F47).
- **F42, feels like an app.** Added to a home screen it opens full screen, with the new colours in the status bar, a
  splash screen and an icon that fits iPhone and Android masks.
  On an iPhone, "Install Tsunami" shows a picture of Safari's Share button and an arrow to where it sits, in place of
  today's text-only steps. That place differs by iOS version, on iPad, and in other browsers or inside apps such as
  Instagram, so the arrow appears only where it is sure to be right. Android keeps Chrome's own install box.
  - *Done when:* installed on an iPhone and an Android phone, it opens without browser bars and looks right in light
    and dark.
  - Built: `site/install-help.js` (the steps), `scripts/startup_images.py` (what an iPhone shows while the app opens) and
    the manifest. The arrow appears only in Safari before iOS 26, upright, with its bar showing. Since iOS 26, Share is
    behind a menu, so the steps picture both places it can be: a page icon left of the address (seen on a real iPhone)
    or ⋯ right of it. Add to Home Screen can be behind View More. Still to do: look at it installed on a real iPhone and
    Android.
- **F43, motion that explains.** Screen changes slide or fade (the View Transitions API, where supported), loading shows
  grey shapes of the content instead of spinners, and a tapped button responds at once. Nothing moves for people who
  turn on Reduce Motion.
  - *Done when:* no spinner remains on the player screens, and the suite checks the reduced-motion version of each
    screen too.
  - Built: `loading()` in `site/view-helpers.js` and `comeIn()` in `site/app.js`. A plain fade does the screen changes, not
    the View Transitions API, which holds up taps while it runs. The phone runs of the suite have Reduce Motion on.

### Moments that delight

- **F44, "You're in."** After booking: a short wave animation, then Add to calendar (an `.ics` file with the pool's
  address) and Directions.
  - *Done when:* the calendar file opens in Apple and Google Calendar with the right Pacific time, and the animation is
    skipped under Reduce Motion.
  - Built: `justInBlock()` in `site/practices-view.js`, on the practice's own card, so there is nothing to close. It goes
    when they leave the page. Directions is on every spot. Still to do: open the calendar file on a real iPhone.
- **F45, the waitlist win.** When a spot opens and the player claims it, it reads as good news: what they got, and how
  long they have to pay.
  - *Done when:* a claimed spot shows its own celebratory card with the hold's end time.
  - Built: "It's your turn!" with the hold's end while it's theirs to claim, then "You got the spot!".
- **F46, one-tap rebook.** For regulars: "Same as last Tuesday? Field, MLK Pool" on the next open practice.
  - *Done when:* a player who booked the same weekday three weeks running books the next one in one tap and a confirm.
  - Built: `rebook()` in `site/practices-view.js`, from the three weeks of practices already on the page. It offers the
    next open one at last week's place, in last week's role, if it has room and they haven't booked or cancelled it.
- **F47, milestones and a season recap.** Quiet notes such as "Your 10th practice this season", and an end-of-season
  card (practices, favourite pool, longest streak) that's easy to share. Players can turn them off.
  - *Done when:* milestones come from the attendance the database already keeps, and the recap image holds no one
    else's data.
  - Built: `my_season()` counts from attendance here and in TeamUp (`20261225040000_season.sql`): one quiet line on
    Practices for a week at 5, 10, 25, 50, 75, 100, 150 and 200 practices, and from December 15 to the end of January a
    recap (practices, favorite pool, most weeks in a row) as a picture to share (`site/season.js`), drawn on the phone
    with no names. A season is a calendar year. A switch on Account turns both off.
- **F48, words like a teammate.** Every empty state, error and confirmation rewritten in the club's voice: short,
  warm, and always saying what to do next.
  - *Done when:* every message in the site sits in one reviewed list, and none ends without a next step.
  - Built: `docs/messages.md` lists every message, kept current by `scripts/list_messages.py` in CI, which also refuses
    stiff wording such as "cannot". The stiff ones and the dead ends were rewritten. The database's own messages are not
    in the list and are unchanged.

Also picked by James, Dec 23, to build after F48:

- **Golden Gate mode.** The app turns International Orange on Olympic Club days. Big tournament weeks follow with T2.
  - Built: `goldenGate()` in `site/app.js` and `.gate` in `site/styles.css`, all day in San Francisco time, for everyone signed
    in who can see the session. The header says "Olympic Club day". The main button is the club's black, and links are a
    burnt orange, so neither looks like an error. `tests/site/palette.cjs` checks its contrast too.
- **"We have a game."** When enough people have signed up for a full scrimmage, everyone going sees it.
  - Built: `gameOn()` in `site/practices-view.js`, at 15 people in any mix (James): six in the field and one in goal a
    side, and a rotating referee. Practices only, not events or bootcamps.
- **Goalie love.** A special thank-you when a goalie signs up, since practice depends on them.
  - Built: a line of thanks in "You're in!" (`justInBlock()`).
- **Welcome back.** A warm note for someone returning after a long break, with no guilt about the gap.
  - Built: `my_season()` says when the last practice, here or in TeamUp, was over 60 days ago
    (`20261225160000_welcome_back.sql`). "You're in!" says it when they book, then a quiet line until they've been.
- **The hidden wave.** Pull down to refresh, and a small tsunami rolls through. Skipped under Reduce Motion.
  - Built: `site/pull.js`, loaded only by the app opened from the Home Screen, since a browser tab has its own pull to
    refresh. With Reduce Motion on, it says "Refreshing…" instead.

Later still (James, Dec 25), added to the season recap:

- **Your rank.** "5th most practices this season", shown to that player alone.
- **Your match.** The player whose attendance looked most like theirs: most likely to come on the same days, a similar
  count, the same busy months. It can name them without asking first, since players all know each other (James, Dec 25).
  Claude's proposals: leave out anyone who turned the recap off, and keep names out of the shared picture. The switch
  on Account says "Only I see them", so its wording changes with this.

Left out: Apple and Google Wallet passes, because Apple charges $99 a year, against the savings goal.

## Phase 8: Tournaments

James approved starting with the tournament calendar and Golden Gate weeks, which are live. Coaches can still add a
tournament as a general event. This phase gives tournaments their own calendar, rosters, payments and cap numbers.

Decided by James, Dec 23:

- Players answer In, Maybe or Out. Spots are first come, first served, and a coach can change the roster by hand.
- With more than one team, coaches choose who goes on which team.
- Players pay once they have a spot, by a date the coach sets.
- Cap numbers are for tournaments only. Field players wear 2 to 15; goalies wear 1, 1A or 13. T5 has the clash order.

What a player sees:

> **Spring Tournament** · Sat, Apr 17 to Sun, Apr 18
> Are you in? **In · Maybe · Out** (answer by Mar 20)
>
> With a spot: You have a spot on the roster. Pay $60 by Apr 1.
>
> Once paid, and teams and caps are set: You're in. Team A, **Cap 7**

### What to build

- **T1, the calendar.** A season list of tournaments, open to members months ahead. A coach can add one with only a name
  and dates, and fill in the pool, price and deadlines later.
  - *Done when:* a tournament with only a name and dates shows to members and can't be answered or paid for until its
    deadlines are set.
  - [x] Merged in PR 144.
- **T2, Golden Gate weeks.** A coach ticks "Big tournament", and the app wears the Golden Gate look from that Monday
  until the tournament ends. The look itself, and Olympic Club days, belong to Phase 7 and don't wait for this.
  - *Done when:* the look turns on and off by itself at the right Pacific times.
  - [x] Merged in PR 144.
- **T3, rosters.** Players answer In, Maybe or Out by a deadline. Spots go in the order players said In, with separate
  field and goalie limits, and everyone after that is on a waitlist in the same order. Maybe doesn't hold a spot. A coach
  can change the roster by hand, as on any signup list; nothing more is built for that.
  - With one team, the roster is the team. With more, a coach sorts the roster into teams, and players see them only once
    the coach publishes them.
  - *Done when:* database tests show that spots follow the order of the Ins unless a coach changed the roster, and
    that a player can't read an unpublished team or be on two teams.
  - [x] Built (migration `20261228120000_tournament_rosters.sql`). Players can answer once a tournament has a reply date
    and both spot limits.
- **T4, payment.** A player with a spot pays by a date the coach sets. That is new: a booking today holds an
  unpaid spot for 35 minutes, not days. When a player drops out or doesn't pay in time, the coach is told, and the spot
  goes to the next person on the waitlist unless the coach chooses someone else.
  - *Done when:* a player without a spot can't be charged, and a missed deadline shows up for the coach.
  - [x] Built (migration `20261228150000_tournament_payments.sql`). Players can pay once a tournament has a price, a
    pay-by date and a refund date.
- **T5, cap numbers.** Players' saved top three choices come before this phase. Once the roster and any teams are set,
  a coach taps "Suggest cap numbers", changes anything, and saves; each team has its own set.
  - Clashes, in the order James set: the higher choice, then whoever said In first, then whoever attended the most
    practices in the previous 6 months, then whoever saved the number earliest.
  - Everyone who says In within 7 days of the tournament being announced ties for first. The 7 days is a setting, and it
    affects cap numbers only, never who gets a spot. A tournament counts as announced when players can first
    answer In, not when a coach adds only its name and dates, and the app records that time.
  - Anyone who misses all three gets a free number and is marked for the coach, who has the final say.
  - The player's cap shows on their confirmation once the coach saves it.
  - *Done when:* no number appears twice on a team, every number is allowed for that player's position, and no cap
    number appears on any other kind of session.
  - [x] Built (migration `20261228180000_tournament_caps.sql`).

### Confirmed by James (Dec 26, 2026)

How the club runs tournaments, for T4.

1. Players each pay a set price to the club, and the club pays the tournament's entry fee.
2. Memberships and Complimentary don't cover tournaments, the same as events now.
3. Players who drop out get a full refund until a date the coach sets. After that, they get one only if someone on the
   waitlist takes the spot.
4. Travel, hotels, game schedules and scores stay out of the first version (travel is not the team's job; optional player travel-info collection to ease planning can come after v1).

## Phase 9: Player development

A later feature, like Phase 8: nothing here counts toward the grades. James asked for it on December 25: the app should do
more than sign-ups. D1's design is in [the plays spec](superpowers/specs/2026-12-25-plays-design.md), and what is done and
left on it is in [the plays status note](superpowers/plans/2026-12-25-plays.md).

Decided by James, Dec 25:

- Plays are for anyone who has been to a practice, TeamUp history included. Coaches always see them.
- All of D1 to D9 are wanted. Game stats come last and are not a priority.
- In our games, wings may go inside 2 m if they stay outside the box in front of the goal.
- The skills checklist goes by tier: more fundamentals for rec players, more advanced skills for competitive players.
  Every player can see all of it.
- Build order confirmed: plays and coaching tools first (priority plays, D2 play editor, D3 position quizzes), then D4 to D8 (D9 game stats last).
- Use standard US numbering for both 6-on-5 and 6-on-6, with each formation keeping its own numbering (6-on-6: 1 Left wing, 2 Left flat, 3 Point, 4 Right flat, 5 Right wing, 6 Hole set).
- Preferred play names: "6 on 5: 6 in" (and mirrored "6 on 5: 1 in") and "1-2 (set clear-out) iso".

**This repo is public.** The club's plays go in the database through the app. James approved keeping the starter plays and
Batches 1–2 here as well, in [tsunami-plays.json](plays/tsunami-plays.json) and [tsunami-plays-batches-1-2.json](plays/tsunami-plays-batches-1-2.json). Ask James before adding any other play.

### What to build

The order of D2 to D8 is Claude's suggestion, and so is every "Done when".

- **D1, plays and Plan for tonight.** Step through a play or follow one spot, and see the plays a coach put on a practice.
  Merged in PR 124.
  - *Done when:* the club's first two plays are added in the app, and a coach has put one on a practice.
- **D2, play editor.** A coach draws or changes a play on a phone, instead of adding a file.
  - *Done when:* a coach who has never seen the file format adds a play alone.
- **D3, position quizzes.** "The ball is at 6. Where does X2 go?" Made from the plays already in the app.
  - *Done when:* a new play gets its quiz with no extra work from the coach.
- **D4, skills checklist.** By tier, as decided above, with private notes from a coach. Write "Competitive" in full,
  because "Comp" already means Complimentary in the app.
  - *Done when:* database tests show that only the player and coaches can read a player's notes.
- **D5, new player path.** Rules, positions and basic terms, in short pages.
  - *Done when:* someone new can say what 6-on-5, set and the 2 m line mean before their first practice.
- **D6, swim sets and dryland.** Sets a player can open at the pool, by level.
  - *Done when:* a set reads at arm's length on a phone and stays open with no signal.
- **On-deck workflow: done.** Coaches put sets, drills, focus skills and plays in **Plan for tonight**, and check-in shows
  the mix for planning balanced scrimmage teams. Personal skill notes stay on the private skills screen.
- **D7, video clips.** A link, such as YouTube, beside the play or skill it shows, so hosting stays free.
  - *Done when:* a coach can add and remove a link, and nothing loads from the video site until a player taps it.
  - [x] Implementation and local verification. Practice rehearsal is pending deployment.
- **D8, team news.** Announcements and the club's socials.
  - *Done when:* a coach posts one and it goes away by itself after a date.
  - [x] Implementation and local verification. Practice rehearsal is pending deployment.
- **D9, game stats.** From games, not scrimmages. Fits best after tournaments (Phase 8), which would hold the games.

### Coach review follow-ups

Tactical, rules, and coaching-workflow improvements identified in the water polo coach review (December 26, 2026).

**Playbook & rules fixes: done.** The plays have goalie calls, handedness notes and exclusion-clock cues. The new player
guide follows the [2026 USA Water Polo rules](https://s3.us-east-2.amazonaws.com/sidearm.nextgen.sites/usawaterpolo.org/documents/2026/1/5/LevonUSAWPRulesEdit2026.pdf)
with the [2027 changes](https://docs.google.com/document/d/1pfug3GizogfFGPbVllXqmtjW5nsH2FGsRfGk0pGuYyQ/edit), effective
January 1, 2027: 30-second possession, a 20-second reset that events can choose to use, dribbling as a way to take a free
throw, a live ball off the end line, minor misconduct exclusions, direct shots from outside 6 m, and a goal area that
reaches 2 m past each post. Swim sets work in yards or meters, with a ball set, a goalie set and hip mobility added.

**Skills progression: done.** Six more skills: restarting with a free throw, catching and passing while treading, five-player
defense, field blocking, drawing exclusions legally, and the 6-on-5 clock and re-entry.

**Mirroring and demo playbook: done.** Mirroring swaps places, arrows, cap numbers, sides and hands in the words, and
leaves phrases like "right now" alone. A mirrored play shows a cue for left- and right-handers, and a play can be tagged
for a left-hander on the right wing (`lefty_wing`). [demo-playbook.json](plays/demo-playbook.json) has six plays written
for this repo, not the club's own. A 6-on-5 shows five defenders, so it has no `X6`.

**Deck timer, pool lengths and goalie sets: done.** The swim sets page has a deck timer, a 25 yd, 25 m or 30 m choice, and
three more goalie sets. A coach who knows goalkeeping should read those three before relying on them.

**Check-in with no signal: done.** Taps wait on the coach's device and send themselves (`site/checkin-queue.js`).

**On-deck coaching workflow**

- **Unified "Plan for tonight": done.** One page for each practice (`site/practice-plan.js`, `practice_plans`) with a note, up
  to 3 focus skills, sets and drills, plays and the deck timer. After practice, players rate themselves on the focus
  skills. The checklist also has five new skills, which a coach should read. Practice leads, a monthly focus and saved
  templates come with the club tools.
- **Roster mix on check-in: done.** Check-in shows how many of each cohort and position are here. It uses the cohorts
  coaches already set, not the skills checklist, which is each player's own view of themselves. Auto-balance spreads sets,
  hole defenders and left-handers.

### Priority play outlines (Batch 1, coach review)

Each play uses the app's existing `steps` or `ball` model so coaches can approve the wording first and enter them directly into the app later. Remember across all plays: wings may go inside 2 m if they stay outside the box in front of the goal.

- **`6 on 5: 6 in` (`steps`, plus mirrored `6 on 5: 1 in`)**:
  - Set in 4-2 with 6 on the wing. 6 steps hard into the pocket (staying outside the box) to force the middle collapse; adjacent post clears up to the elbow, opposite post slides across to the strong post, tops shift toward the ball, weak wing curls up.
  - Three reads: (1) quick shot to the high post if middle commits to 6; (2) skip pass across to the sliding post for a tip-in; (3) kick-out up top for a catch-and-shoot if the middle collapses completely. Mirror L/R for `6 on 5: 1 in`.
- **`1-2 (set clear-out) iso` (`steps`, 6-on-6)**:
  - Standard US 6-on-6 umbrella (`1–2` left/strong side, `3` point, `4–5` right side, `6` hole set).
  - Set (`6`) swims out toward the `4–5` side, pulling the hole D out of the middle while `4` and `5` hold spacing.
  - `1` or `2` drives hard ballside into the empty lane with hips up and inside hand ready for a dry pass; remaining perimeter player fills behind. Hit the driver inside or swing back up top to reset.
- **`M Zone` (`ball`, 6-on-6 defense)**:
  - `X6` plays behind set by default; `X3` (point defender) drops permanently in front of set to form the M double-team while `X2` and `X4` hold the gaps.
  - Ball at `1` (left wing): `X1` pressures lightly with hands up to deny wet entry; `X6` shifts ball-side; `X3` holds front double-team; `X2` drops into the `1–2` lane; `X4`/`X5` sag toward middle.
  - Ball at `2` (left flat): `X2` challenges from the shooter's strong side with a live shot-blocking arm; `X1` watches the wing drive; `X4` holds the `3–4` gap; `X5` tracks weak-side backdoor.
  - Ball at `3` (point): strong-side gap defender (`X4` or `X2`) challenges while `X3` stays dropped in front of set; `X1`/`X5` tuck slightly to jump skips. Ball at `4` and `5` mirror `2` and `1`.
- **`2/4 Drop` (`ball`, 6-on-6 defense)**:
  - `X6` plays behind set by default; press wings and point while the weak-side flat (`X2` or `X4`) drops in front of set.
  - Ball at `1` or `3`: `X4` drops deep in front of set's strong shoulder, hands high. Ball at `5`: `X2` drops deep while `X4` tightens up on `4`.
  - Ball at `2` or `4`: the defender on the ball steps up immediately to press and block; the opposite flat drops into set. Cue: call *"I got drop!"* and close out fast when the ball swings.
- **`Wing Out & Counter-Attack 3v2` (`steps`)**:
  - Early wing-out before the shot lands: `1` and `5` break wide to the sidelines with heads up; goalie outlets safely to a wide wing.
  - Fill all three lanes hard (two wide wings ~5–6 m outside the posts, middle driving toward 5 m).
  - Read the two defenders: if one steps to middle, hit the open wing to slide inside; if they stay wide, middle fakes and slides across cage for the 1v0. If the advantage dies, pull back to 4 m and set up 6-on-6.
### Priority play outlines (Batch 2, coach review)

Next wave of plays after Batch 1, using standard US numbering (6-on-6: `1` LW, `2` LF, `3` Point, `4` RF, `5` RW, `6` Hole set; 6-on-5: separate 4-2) and the 2 m box rule for wings.

- **`6 on 5: Fast Snap (3-3 -> 4-2)` (`steps`)**:
  - Trigger: exclusion of the hole D. Ball goes immediately to a safe perimeter hand.
  - One-mover transition rule: **Point (`3`) drives straight down to the right post**, Hole Set (`6`) slides to the left post, and Flats (`2`, `4`) adjust into the top spots of the 4-2 box. Wings hold wide outside the 2 m box.
  - Drill pairing: Red Cap Game (one player wears a red cap and always plays offense so both sides rep instant transitions into 4-2).
- **`6 on 5: 2-Post Pop-Out` (`steps`)**:
  - Set in 4-2 with the ball on a wing. Opposite post pops out toward 4–5 m on the ball side to create a clean dry pass lane.
  - Read: if the back-line defender follows the pop-out, hit the weak-side post for a tip-in; if they stay pinned low, the popping post catches and shoots immediately.
- **`6 on 5: 3-3 Man-Up` (`steps`) & `4-1 Man-Down` (`ball`)**:
  - `3-3 Man-Up`: three attackers along the 2 m line (two wings outside the box + one center post) and three shooters along the 5–6 m arc. Stretches a tight 3-2 box and opens outside catch-and-shoot lanes; include a step showing the shift from 4-2 into 3-3.
  - `4-1 Man-Down`: four perimeter/lane defenders form a tight shell around one deep post defender (`X2`) to choke inside passes against a 3-3; ball-side top defender steps out to shot-block while the opposite three pinch passing lanes.
- **`6 on 6: 2-1 Pick Play` (`steps`)**:
  - Standard US 6-on-6 umbrella, ball at `3` (Point) or `4` (Right flat).
  - Left flat (`2`) swims down to set a legal screen on `X1` (or `1` screens for `2` curling up), freeing the strong-side right-handed shooter at `2` or opening a clean ballside drive into the vacated lane.
  - Read: hit the shooter coming off the pick if defenders get caught; if defenders switch cleanly, hit the screener rolling inside.
- **`6 on 6: Driving Through a Stuck Set` (`steps`)**:
  - Trigger: hole set (`6`) is fronted or locked up by a strong hole D with no clean entry lane.
  - `2` or `3` drives hard *through* the middle toward the cage, clearing the defender out; original set (`6`) releases out to the perimeter while a fresh attacker posts up on the ball-side shoulder of the open lane.
- **`6 on 6: 4-5 Drop` (`ball`)**:
  - `X6` plays behind set by default; strong side (`X1`, `X2`, `X3`) presses tight with hips up while the weak-side right flat/wing (`X4` or `X5`) drops deep in front of set to double-team.
  - Ball at `1`, `2`, or `3`: `X4` drops in front of set's shoulder; `X5` cheats high into the `4–5` gap to discourage cross-pool skips. Ball swings to `4` or `5`: `X4`/`X5` close out immediately to shot-block while `X2` stunts from the weak side.

### Curated video clip map (for D7, coach review)

All links stay click-to-load (nothing fetched from YouTube until tapped) and need a coach's OK before players see them. Note: Shaquatics Water Polo and David Farkas are the same channel (`@Shaquatics`).

| Play or skill | Video | Source |
| --- | --- | --- |
| M Zone (attacking & reading) | [Chalk Talk: Attacking an M-Zone](https://www.youtube.com/watch?v=-QeSIEvByP0) | KAP7 / CWPA |
| Press, Zone & Drops overview | [The Ultimate Guide To Water Polo Defense](https://www.youtube.com/watch?v=wW3NXsYWaVo) | Shaquatics (David Farkas) |
| Defense 101 (Press, Zone, Drops) | [Water Polo Defense 101: Press, Zone, and Drops Explained](https://www.youtube.com/watch?v=MnCnE7U5ChE) | Smarter Polo / Shaquatics |
| Shot blocking (6-on-5 & perimeter) | [Shot Blocking Tips](https://www.youtube.com/watch?v=bLtNH46R6_A) | KAP7 / CWPA |
| 1-2 Iso & Ballside Drives | [Ball Side Drive Technique](https://www.youtube.com/watch?v=tZ4Ah4enKsI) | KAP7 / CWPA |
| Pressure pass release | [Chop Stroke Release](https://www.youtube.com/watch?v=vPunQYcer10) | Shaquatics (David Farkas) |
| Counter-attack 2v1 | [2 on 1 Counter-Attack: Rotations and Fundamentals](https://www.youtube.com/watch?v=BLWSmBKeGbI) | Shaquatics (David Farkas) |
| Counter-attack 3v2 | [3 on 2 Counter-Attack Rotations](https://www.youtube.com/watch?v=KSCFsLq9xBQ) | Shaquatics (David Farkas) |
| Counter-attack 1v0 finish | [One on Goalie](https://www.youtube.com/watch?v=OCyp5F3uiAI) | KAP7 / CWPA |
| Goalie fundamentals (D4/D5) | [Priorities For Training A Beginner Goalie](https://www.youtube.com/watch?v=IY3U0pT6haQ) & [Base Position For Beginners](https://www.youtube.com/watch?v=vIaUfYYKr1s) | Joey Frantz |
| Goalie passing & outlets | [Goalie Passing Technique](https://www.youtube.com/watch?v=iy-M5JTOcrc) | KAP7 / CWPA |
| Goalie advanced movement | [Sacrifice The Distance of Your Steps (Advanced)](https://www.youtube.com/watch?v=HEHg98DJyGA) | Joey Frantz |

### Detailed specs (D2 to D8)

- **D2 — Play editor for coaches**:
  - Start flow: pick `steps` or `ball`, pick a formation template with standard US numbering (`6-on-5 4-2`, `6-on-6 Umbrella`, `Transition 3v2/2v1`), or duplicate an existing play. Metadata: title, category tag, Draft/Published toggle.
  - Mobile pool canvas: drag caps (`1–6`, `X1–X6`, `G`) and ball (`[x, y]`), two-tap arrow tool (`line`), shooter highlight toggle, faint dashed 2 m box overlay with a non-blocking hint if a wing stops inside the box, and a toggle between cap numbers and US position labels.
  - Step strip: bottom pills with `+ Step (copies previous)`, Duplicate, Reorder, Delete, and one-tap **Mirror L/R** (flips coordinates/arrows and offers to swap *Left*/*Right* text). Per-step inputs: short `say` caption, spot `name` (`ball` only), and a moved-caps `jobs` accordion with one-tap chips (*Hold*, *Curl up*, *Clear out*, *Shot block*, *Passing lane*, *Drop to set*).
  - Preview & safety: live player preview + D3 quiz preview, plain-English validation, coach-only edit/publish (existing two-step sign-in), keep JSON import available. Maps cleanly to existing schema with optional `formation` and `status`.
- **D3 — Position quizzes**:
  - **Quiz me** button on every published play runs a 5-question round with **My spot** or **All spots** filter and a visible `6-on-5` / `6-on-6` formation badge.
  - `ball` plays auto-generate job-lookup questions (distractors pulled from the same cap at other ball spots first, then other caps at that spot) plus reverse *"Who blocks the shot?"* prompts.
  - `steps` plays auto-generate next-job multiple-choice prompts plus an optional spatial *"Tap where you go"* mode (arrows/shooter hidden until answered; generous ~10–12% tap tolerance).
  - Guardrails: hide quiz if fewer than 3 distinct Q&A pairs exist, normalize text to prevent duplicate options, de-prioritize `"Hold"`, cap single-spot rounds at unique prompts. Show instant pool-diagram reveal and keep progress private per player (no leaderboard).
- **D4 — Skills checklist**:
  - Three visible tiers (**Recreational Fundamentals**, **Intermediate**, and **Competitive**, always spelled out in full) so every player can browse the full progression. Self-check statuses (`Not yet`, `Working on it`, `Comfortable`) plus private coach notes per `(player_id, skill_id)` enforced by database RLS and verified in `tests/db_test.sql`.
  - Seed categories — **Recreational Fundamentals**: water comfort/eggbeater/hip pivots, ball handling & basic pressure passing, basic dry/wet shooting, press without fouling & passing lanes, 2 m box / 5 m / US position rules. **Intermediate**: head-up dribbling & quick hip-pivot transitions, accurate wet/dry passing under light press, drive-and-fill timing & basic picks, perimeter shot-fakes & lob/skip reads, help-side drop awareness & basic 6-on-5 spacing (`4-2` roles), transition sprint back on defense. **Competitive**: pressure pass release & turning hips-down defenders, set O/D & fronting vs. drop leverage, 6-on-5 & 6-on-6 systems (`6 in`/`1 in`, `M Zone`, `2/4 Drop`, `1-2 iso`), early wing-out & 2v1/3v2/4v3/shot-clock IQ, optional goalie sub-group.
- **D5 — New player path**:
  - 5 short swipeable cards readable in under 5 minutes before practice #1: (1) What to expect at first practice, (2) Pool lines & the 2 m box rule diagram, (3) US 6-on-6 and 6-on-5 position numbers, (4) Plain-English glossary (set, hole D, 6-on-5, press vs. drop, counter, ordinary vs. exclusion foul), (5) Common whistles & hand signals with links to CWPA referee videos.
- **D6 — Swim sets and dryland**:
  - High-contrast, arm's-length phone cards cached to stay open offline at the pool. Seed with pool warm-ups/hip-pivot sets, leg sets, dryland circuits (AMRAP body-weight & core circuits), and a reusable drill bank for *Plan for tonight* (3s passing, monkey in the middle, UCLA triangle, 2-line shots with blockers, post-to-post at 5 m, 1v0/2v1/3v2 with chaser, Follow the Whistle).
- **D7 — Video clips**:
  - Lightweight `(play_id or skill_id, label, url)` links with click-to-load thumbnails so zero third-party requests fire until tapped.
- **D8 — Team news**:
  - Coach-posted cards (title, body, optional link, `expires_at` date) that hide automatically after expiry, alongside club social links.

### Where to find ideas

These belong to their authors. Link to them, or write our own version: don't copy their text, pictures or animations into
the app. Anything taken from them needs a coach's OK before players see it.

Read on December 25:

| Source | Good for |
|---|---|
| [Five Player Defense, part 2](http://www.waterpoloplanet.com/HTML_Monte_pages/mn07_Five_Player_Defense2.html), Monte Nitzkowski | D1, D3: each back-line defender's three moves |
| [Water Polo Tactics](https://www.waterpoloplanet.com/water-polo-tactics/), Terry Schroeder | D1, D4: 6-on-5 and 5-man fundamentals, post play, shot blocking, using the clock |
| [Game strategy](https://waterpoloauthority.com/game-strategy/), Water Polo Authority | D1: animated plays, including 6 in, 1 in, 2 post pop out, 3-3 man up, 4-1 man down, M zone, split defense |
| [Practice drills](https://waterpoloauthority.com/practice-drills/), Water Polo Authority | D1's plan for tonight, D4: animated passing, shooting and man-up drills |
| [Water Polo for Players and Teachers of Aquatics](https://collegiatewaterpolo.org/wp-content/uploads/2023/05/Snyder-water-polo-book.pdf), Pete Snyder (148 pages, only parts read) | D4: skills in teaching order. D5: rules and referee signals. D6: swim and eggbeater drills, stretching, strength. 6-on-5 is chapter 8 |
| [TISCA High School Coaching Manual](https://www.txwaterpolo.com/wp-content/uploads/2019/09/TISCA-Water-Polo-High-School-Coaching-Manual.pdf) (28 pages, only parts read) | D4, D6: conditioning, passing, shooting and goalie drills, and timed practice plans |
| [Rule changes since 2023](https://waterpoloauthority.com/are-the-latest-rule-changes-helping-the-game/), Water Polo Authority | D5: the box in front of the goal that replaced the full-width 2 m rule |
| [Water Polo NSW Pre-Season Swim Sets](https://www.waterpolonsw.org.au/news/pre-season-swim-set-training) | D6: 5 polo-specific swim/eggbeater sessions scalable for masters Rec vs. Competitive lanes |
| [Conditioning Players, Monte Nitzkowski](http://www.waterpoloplanet.com/html_monte_pages2mn10_learning_the_basics1-html/) | D6: short explosive polo quickness sets (High Elbows, Bursts of 4/2, In-and-Out, Follow the Flag) |
| [Water Polo Planet Drill Library (Bill Anttila)](http://www.waterpoloplanet.com/polo_articles.html) | D1 Plan for tonight, D4, D6: 11-category drill catalog (passing, spinning, breaking, goalie, offense patterns) |
| [Simple 6 on 5 & Red Cap Game](http://www.waterpoloplanet.com/HTML_guest_pages/46_guest_water_polo_6_on_5.html) | D1, D4: one-mover 3-3 to 4-2 transition rule and Red Cap practice drill |
| [USA Water Polo Professional Development & Digital Coaching Manual](https://usawaterpolo.org/sports/2018/12/19/professional-development-education.aspx) | D4, D5, D6: coach education resources (check with club coach login) |

Found but not opened yet, so check them first:

- [USA Water Polo's coaching manual](https://usawaterpolo.org/sports/2018/11/28/resources-coaching-manual-html.aspx) and its
  [coach education page](https://usawaterpolo.org/sports/2018/12/19/professional-development-education.aspx). Some of it may
  need a membership.
- Checked above: YouTube channels for D7 (KAP7 International, Shaquatics Water Polo / David Farkas, and Joey Frantz for goalies) and masters swim set sources.
- More places to look: our own coaches' whiteboards and practice plans, other masters clubs' sites, and clips of our own
  games. 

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
- Five players and two coaches have done the main tasks on their own phones, and booking and paying takes under a
  minute.
- Every screen is checked against approved screenshots, for layout shift, under stress and in iPhone Safari, and the
  app wears the club's 2026 colours.

## Decisions for you

1. **Pipeline access (F10):** done Dec 23. James made the Supabase access token. His OK to merge is the go-ahead to
   deploy, with no second approval.
2. **Retention limits (F16):** done Dec 23. James accepted the limits above.
3. **Second maintainer (F20):** who.
4. **Required password characters (F2):** done Dec 22. James set Supabase's password requirements to lowercase,
   uppercase letters and digits.
5. **Tournaments (Phase 8):** done Dec 26. James confirmed the four guesses listed there.
6. **Player development (Phase 9):** done. D2 to D8 are merged.

Decided: stay on the Supabase Free plan (F13), because Pro would cut the app's savings by about a quarter.

## Order and size

Suggested order: Phase 1, then Phase 2, then 3 and 4 together, then 5 and 6. Phase 7 can run alongside any of them,
since it touches only the site; F26 first, because coaches see it now. Phase 8 comes later, when James says so.
Phase 9 has James's go-ahead. D1 to D8 are merged.

| Phase | Pull requests | Needs you |
|---|---|---|
| 1 | 4 | Password-characters toggle |
| 2 | 5, including one formatting-only | Review the doc cuts |
| 3 | 2 | Nothing more: access token set up Dec 23 |
| 4 | 3 | Second admin for the runbook test |
| 5 | 2 | Retention limits; privacy policy approval |
| 6 | 3 | A second maintainer |
| 7 | about 20 | Approve the new colours on screenshots; five players and two coaches for the usability test |
| 8 | about 3: T1 and T2, T3 and T4, T5 | A go-ahead for T3 to T5 |
| 9 | D1 is PR 124; about one each for D2 to D9 | Try D1 to D8 at practice |

Phases 1 and 2 need almost nothing from you and can start right away.
