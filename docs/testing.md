# Testing

Every test suite, how to run it, and what it covers. The short version is in [README.md](../README.md#testing). Moved
from README.md on Dec 22, 2026.

The local suites use Postgres 17, Deno 2 and Node with Playwright.
[GitHub Actions](../.github/workflows/tests.yml) runs them with disposable Postgres and fake Stripe.
Automatic Pages publishes start when site files change. Both automatic and manual deploys wait for the same test workflow.
Both also stop unless production already has every migration and Edge Function in the commit (`scripts/check_live_backend.py`, read-only, using the backup's `SUPABASE_DB_URL` secret, which must reach the same project the site calls in `site/config.js`, or nothing is checked). The function check sends a GET with the site's public anon JWT; a 401 stops the publish because it may come from the gateway rather than the function. It cannot tell whether a
deployed function has the latest code, so the [deploy workflow](deployment.md#deploying-migrations-and-functions) redeploys changed
functions and then starts the publish.

## When a check fails

Run `deno task preflight` first. It finds most of these in about 10 seconds. On GitHub, open the failed job and read the
first error, because later ones often follow from it.

| What failed | What it usually means | What to do |
|---|---|---|
| `deno fmt --check` | Spacing | Run `deno fmt` and commit |
| `check_migrations.py` | A new migration isn't loaded by the tests, or is out of order | Add it after the migration before it. The message shows where |
| `check_sql_lines.py` | A line of SQL over 120 characters | Break the line. Two strings on two lines join by themselves |
| `check_sql_habits.py` | A pattern that has caused a real bug | The message says what to use instead |
| `list_messages.py --check` | A message on screen changed | Run `python3 scripts/list_messages.py` and commit |
| "schema.sql is out of date" | The generated files don't match the migrations | Run `scripts/schema_snapshot.sh` with Postgres 17 and commit all three files. With Postgres 16 this always fails |
| `callable_functions_test.sql` | A new function that players can call isn't on the list | Copy the line it prints into `tests/callable_functions.txt`, once you have checked that the function checks who is calling |
| `name_change_test.sql` | A new table holds something about players | The top of that file says what to add |
| "rule: ..." in the Edge Functions check | One of [the architecture rules](architecture.md#rules-the-tests-enforce) | That table says why the rule is there |
| "must be in the lists of files to stamp" or "Add ... to what ... loads" | A new site file isn't in `scripts/stamp-site.cjs` | Add it there |
| "every table, column, filter, ... exists", from the browser tests | The site asks for a table, column or function that doesn't exist | Fix the name, or add the migration |
| A speed budget | A screen loads too much | Load the new part when it is opened. See `BUDGETS` in `tests/site/scenarios/speed.cjs` |
| Layout checks | Something moves by itself, or doesn't fit a small phone or large text | Run `LAYOUT=1 ONLY=<scenario> node tests/site/smoke.cjs`. A wrong scenario name runs nothing and still passes |
| Screens says a picture changed | Nothing is broken | Look at the pictures. Merge if every change is meant |
| Clock | A rule or test gives a different answer near midnight or a month's end | Look for `current_date`, or a test that assumes today's date |
| It passes on your computer and fails on GitHub | Often a wider font there, or a date | Read the failed job's log. For layout, try the font "DejaVu Sans" |
| It fails once and passes when run again | A flaky test | Open an issue with the link to the run, so that it gets fixed |

## After adding a migration

After adding a migration, run `python3 tests/check_migrations.py` to verify that the SQL test includes it in order,
then `scripts/schema_snapshot.sh` to regenerate `supabase/schema.sql` (the whole database as it stands after every
migration: one current definition of each table, function, policy and grant) and `docs/data-model.md` (a diagram of the
tables and their foreign keys). It also writes `supabase/functions/_shared/db_types.ts`, the name and arguments of every
database function the Edge Functions may call, so a wrong name or argument fails `deno task check`. Commit all three;
CI fails if they are out of date. The migrations stay the source of truth;
read the snapshot, or its diff in a pull request, to see what actually runs.
Follow the [maintenance and CI checklist](maintenance-and-ci-checklist.md) for the frontend rollout.

`tests/callable_functions.txt` lists every database function that players or signed-out visitors can call, and the check
each one makes (`admin`, `coach`, `own`, `public` with a reason, or `delegates:` to the function that checks). After
`tests/db_test.sql`, `tests/callable_functions_test.sql` compares it with the database: a new callable function without a
line, or a function whose check no longer appears in its body, fails CI and prints the line it expects.

`tests/name_change_test.sql` runs after those two. With every feature on, one player uses all of them and then changes
their name, and the test looks for the old name in every column and in everything the app can read. It fails when
something keeps a copy of a name, and also when a new table points at players and the test player has no row in it. The
top of the file says what to do, and lists what keeps the old name on purpose.

`tests/test_schema_drift.py` tests the nightly comparison of production with the migrations
([deployment.md](deployment.md#nightly-drift-check)). It needs the same local Postgres as `tests/db_test.sql`:
`python3 -m unittest discover -s tests -p test_schema_drift.py`.

`tests/test_alerts.py` tests the check from GitHub that opens an issue when something stops working
([deployment.md](deployment.md#alerts)), and also needs the local Postgres. The database's own 5-minute check is tested at
the end of `tests/db_test.sql`, with stand-ins for the answers from the site and the functions.

Every GitHub Action in `.github/workflows` is pinned to a full commit SHA with its version in a comment
(`actions/checkout@<sha> # v5`), so a moved tag can't change what CI runs; `python3 tests/check_actions_pinned.py`
checks this in CI. Dependabot (`.github/dependabot.yml`) opens a weekly pull request for action and Playwright updates.

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/name_change_test.sql
```

Ends with `ALL DB TESTS PASSED` (run it with `-v ON_ERROR_STOP=1`). Uses `tests/auth_stub.sql` in place of Supabase's
auth schema. The driver includes files by area from `tests/db/`. Run them through the driver because they share a
connection and some checks run at an earlier migration boundary. Add new migrations and checks in the next appropriate
area at the end of the driver. The migration inventory, schema snapshot and rush tests read the same migration
includes through `tests/db_test_sources.py`.

```bash
deno task check
```

Type-checks the Edge Functions and their tests.

```bash
deno task lint
```

Lints the site, the Edge Functions and the tests (CI runs it too). Settings are in `deno.json`: the bundled Supabase SDK
is skipped, and three rules are off because they do not fit this code: `no-window` and `no-window-prefix` (the site runs
in browsers, where `window` is normal) and `no-import-prefix` (each Edge Function imports its packages by `npm:` or
`jsr:` URL, as Supabase deploys them one at a time).

```bash
deno fmt --check
```

Checks formatting (CI runs it too); `deno fmt` fixes it. Settings are in `deno.json`: 120 columns, over the site, the
Edge Functions, the tests and the scripts. The bundled SDK and the generated `db_types.ts` are skipped, and SQL isn't
formatted. Text players read stays one unbroken string, even past 120 characters, so it can be searched for.

`python3 scripts/list_messages.py --check` holds the site's messages to the list in `docs/messages.md`.

`python3 tests/check_sql_lines.py` holds SQL to the same 120 characters: every migration newer than
`LAST_EXEMPT` in that file (older ones are applied history and are never edited), and the SQL suite in
`tests/db_test.sql` and `tests/db/`. Postgres joins string literals that are separated by a line
break, so a long message can be split across lines without changing it.

```bash
deno task test:functions
```

Tests against a real local Postgres with all migrations cover the webhook, refunds, coach charges to a saved card, the
money check, closing an account, and where Stripe sends payers back and how the functions read a coach's two-step sign-in
from the token. Only Stripe's API is faked, and
webhook signatures are made and verified with Stripe's own library. Connects to
`postgres://postgres:postgres@127.0.0.1:5432` unless `TEST_DATABASE_URL` is set, and creates scratch databases
`tsunami_fn_test` and `tsunami_fn_refunds`.

`endpoints_test.ts` runs each deployed function itself, with its sign-in checks: who may call it, and that a request
reaches the right rule. A new function needs a place on its lists of who may call what.

```bash
deno task test:functions --coverage=/tmp/cov
deno coverage --lcov /tmp/cov | python3 tests/check_function_coverage.py
```

Shows how much of each function the tests run. CI fails below the floors set in that file, or for a function no test
loads.

The [practice checkout and refund transitions](payment-state-transitions.md) document the lifecycle invariants and
the generated event-ordering and credit-conservation cases covered by the refund tests.
The [practice booking transitions](booking-state-transitions.md) list the booking states, the rules that hold
after every step, and the generated booking sequences that check them (`SEQUENCE_SEED=n` replays one run). In every
fourth run some of the database's answers to Stripe's messages are lost (`SEQUENCE_FAULTS=0.06` does it in every run).
`membership_sequences_test.ts` does the same for memberships: renewals, declines, plan changes and refunds in any order.
`registration_sequences_test.ts` follows people from a new account to paying, with lost database answers in a third of
the runs, and `tournament_sequences_test.ts` does tournament spots and refunds.
The Database job also checks the [bounded TLA+ booking model](formal/README.md) for every ordering
of the modeled practice and Checkout operations.

```bash
npm ci --prefix tests/site
(cd tests/site && npx playwright install chromium)
node tests/site/smoke.cjs
```

The scenarios are in `tests/site/scenarios/`, one file per area of the app; `smoke.cjs` runs them in order, and
`harness.cjs` has what they share. A new one goes in the file for its area.

Drives the site in Chromium with a recording fake of supabase-js, then checks every table, column, filter, database
function and argument the site uses against the real schema. Uses `PGHOST`/`PGUSER`/`PGPASSWORD` (defaults
127.0.0.1 / postgres / postgres). Every screen is checked for sideways scrolling. Options:
`DEVICE="iPhone 13"` (or any Playwright device, such as `"Pixel 7"` or `"iPhone SE"`) runs it as that phone; `DARK=1`
in dark mode; `AXE=tests/site/node_modules/axe-core/axe.min.js` (installed by the browser test setup) also runs axe-core's WCAG 2.1 A and AA
checks on every screen; `SITE_TEST_DB=name` picks the scratch database, for runs side by side; `ONLY=booking,payments`
runs just those scenarios; `JOBS=4` runs everything with the scenarios in four parts side by side, as GitHub Actions
does, and the speed budgets alone after them; `SHOTS=/some/dir` saves screenshots. GitHub Actions runs the phone and axe-core checks together in the Browser on phone workflow.

**Screenshot comparison.** On every pull request, the [Screens workflow](../.github/workflows/screens.yml) runs the
browser suite twice, on `main` and on the pull request, and photographs the last screen of every scenario on a phone, a
tablet and a desktop, in light and dark. It also photographs the page scrolled down, with the account
menu closed and open. The date is fixed (`FIXED_NOW` in `tests/site/screens.cjs`), so a picture
changes only when the site or a scenario does. A changed picture doesn't fail the check. A comment on the pull request
shows the before and the after with the change outlined, each change once however many screens it is on
(`tests/site/screen-changes.cjs`). A test that only has a new name isn't listed. In a picture of a whole page the header
and the menu bar are at its top and bottom, not where the page is scrolled to; with a dialog open, the picture is of the
screen, from the top of the dialog and without the page behind it. The pictures use the app's own fonts
(`tests/site/fonts`), which the other browser tests don't load. Both sides are photographed by the pull request's `screens.cjs`. **Look at the pictures before merging:
nothing else stops a change nobody meant.** The comment also links to every changed screen, and to a `screen-changes`
report with every size, light and dark (open its `index.html`). The comment's pictures are in the repo under
`refs/screens/pr-<number>`, which isn't a branch, so clones don't fetch them. The check does fail if a scenario breaks.

Five machines share the scenarios (`tests/site/parts.cjs` splits them), and each photographs both `main` and the pull
request. A new scenario needs a line in that file, with about how many seconds it takes. Each job's log lists the real
times (`TIME`). When one machine takes much longer than the others, correct the seconds, or split its longest scenario.
When nothing in `site/` changed, the pull request's suite photographs both sides, so every picture should match.

Never wait for something that is on screen for only a moment, such as one second of a countdown: GitHub's machines are
slow enough to miss it. Stop the page's clock and move it forward instead, as the deck timer test does
(`tests/site/coaching.cjs`).

A message such as "Saved." shows before the page behind it is drawn again, and a page can be drawn once before its settings
arrive. Check what is on the page with `ok(await becomes(...), "...")`, which waits up to ten seconds for it to come true.
`SLOW=250 ONLY=<scenario> node tests/site/smoke.cjs` makes every answer take 250 ms, which shows the checks that forget to.

To compare locally:

```bash
git worktree add /tmp/main origin/main
SCREENS=/tmp/before SITE_DIR=/tmp/main/site SITE_TEST_DB=before node tests/site/smoke.cjs
SCREENS=/tmp/after SITE_TEST_DB=after node tests/site/smoke.cjs
node tests/site/screens.cjs compare /tmp/before /tmp/after /tmp/report/all
node tests/site/screens.cjs combine /tmp/report # the comment; its pictures are in /tmp/report/comment
```

Two runs of the same code give the same pictures: the clock stands still, Reduce Motion is on, and what a page picks at
random comes out the same.

Not pictured: toasts (they leave on a timer), the picture and line while a page loads (they change by themselves),
screens a scenario only passes through (unless it calls `photograph`, as the profile form does for steps 2 and 3), the
new-version notice, and the club's web fonts, which the tests don't download.

**Colors** (`tests/site/palette.cjs`, part of the browser suite): every color is a name from the top of `styles.css`,
the listed pairs of text and background have 4.5:1 contrast in light and dark, and no blue is in everyday use. A new pair
of colors needs a line there. The suite also fails on a screen with two main buttons.
The same file checks the sizes: every text size, padding, margin, gap and corner in `styles.css` is one of the named
steps, and no inline style could be a class. The rules are in [design-system.md](design-system.md).

**Tap sizes** (`tests/site/taps.cjs`, part of the browser suite): at the end of every scenario, everything you can tap is
at least 44 by 44 pixels (24 in the team picker). Links inside a sentence are left out.

**Real iPhone Safari** (`tests/site/safari.cjs`, the iPhone Safari workflow): creating an account, booking and paying,
Back from Stripe, claiming a waitlist spot, canceling, the keyboard and touch scrolling, in Mobile Safari on the newest
iPhone simulator. It uses the browser suite's fake database and a stand-in for Stripe. Pictures of each journey are
attached to the run. Appium does the tapping. On a Mac with Xcode, do what the workflow's steps do: start an iPhone, run
`npm ci` in `tests/site/iphone`, then `node tests/site/safari.cjs`. Without a Mac, `DRIVER=chromedriver` runs the same
journeys in Chromium. It runs after each merge that touches the site and every night, not on pull requests. For a change
Safari might treat differently, start it on the branch first (Actions, iPhone Safari, Run workflow). That run links to
each Mac attempt and its pictures. Safari tries Intel first, then an Apple-chip Mac if Intel could not finish. A failed
test fails the result. If GitHub cannot assign either Mac, the result says "Not tested."

**Errors from phones** (`tests/site/app-errors.cjs`, part of the browser suite): `site/errors.js` sends an error in the
app's own code once, without the player's sign-in, and ignores lost connections and browser extensions. Only a published
(stamped) copy sends them. To see it for real, open the live site, run
`setTimeout(() => import("/view-helpers.js").then((m) => m.F(NaN, {})))` in the browser's console, and look at Coach
tools, Reports, Problems.

**No connection.** The browser suite cuts the connection while the app is open, and stops the server before opening a
published copy, to check `site/sw.js`, `site/offline.html` and `site/saved-schedule.js`. Local copies never install
`sw.js` by themselves; only a published (stamped) copy does.

```bash
LAYOUT=1 node tests/site/smoke.cjs
```

**Layout checks** (`tests/site/layout.cjs`), at the end of every scenario, also run by the Screens workflow, in four parts side by side:

- Nothing moves by itself: anything the browser reports moving up or down by more than 2 pixels, without a tap just
  before, fails. So does anything on screen that moves when the page fetches and redraws with no news.
- Every screen holds up with very long names, emails, places and notes, on a 320-pixel phone and with every font half
  as big again. Text off the screen, cut off or out of its box, controls on top of each other, or an empty screen fail.
- A chart's labels stay inside the chart and off each other.

Movement that is meant is listed with its reason in `MEANT`.

```bash
node tests/site/header_fit.cjs
```

Checks the header at nine widths from 320px phones to desktop, in light and dark mode: the team name is never cut off
(on a phone it wraps to "Tsunami / Water Polo") and the page never scrolls sideways.

```bash
python3 -m pip install -r tests/rush/requirements.txt
python3 tests/rush/rush_test.py
```

Rush test: dozens of players tap at the same instant against a local database. It checks a practice never holds more
people than it has spots, the waitlist keeps the order people tapped, and nobody gets a deadlock. In its longest part,
20 people book, pay, cancel and change limits at random for 12 seconds (`RUSH_SEED=n` picks other choices). Never point
it at the real project. Set Postgres `max_connections` above 100 to cover the largest scenario and its coordinator.

```bash
python3 tests/access/access_test.py
```

Access test: a visitor, a player and an admin without two-step sign-in try every table, view and function with someone
else's ids. It fails if a private detail comes back or someone else's row changes. The top of the file says what to do
then.

**Times of day.** The database runs in UTC, so from 4 or 5 PM Pacific its date is already tomorrow, and on a month's
last evening its month is already the next one. Two kinds of check cover this:

- `tests/db_test.sql` checks the rules that take a date (a member's monthly count, pauses, discount codes, credit and
  USA Water Polo expiry, session labels) at 8 PM on January 31 and the evening before, where the UTC date is already
  the next day. They pass or fail the same at any hour.
- The [Clock workflow](../.github/workflows/clock.yml) runs the database, Edge Function and concurrency suites, plus
  `tests/clock/now_checks.sql` for rules that read the current time, with the clock moved to seven moments: a
  month's last and first minutes, 4:30 PM (UTC already tomorrow), the start and end of overnight quiet hours, and
  both daylight saving changes. `tests/clock/run_at.sh` needs Linux and libfaketime, so it runs in CI: on pull
  requests that touch `supabase/` or `tests/`, weekly, and on demand.

**Post-deploy check against the real project** (needs a Supabase personal access token; creates four throwaway
`tsunami-e2e-*@example.com` accounts, a player, an admin ("coach" in the file), a coach at the attendance-only level
("staff") and a "leaver" who closes their account (the payment check uses
the leaver as a second player who pays), plus a
`tsunami-e2e-event`; reserves and gives up real spots, then deletes them). Run cleanup and setup again before each
live check: each leaves memberships and signups behind, and the payment check refuses to start on a used player.

Setup gives the test admin and coach an authenticator and writes their secrets to the JSON file (mode 600), so the tests can type
the coach's code (`tests/live/totp.cjs`).

Setup also picks the two practices the checks sign up for: the next two open ones starting more than 26 hours from now,
because the payment check expects a full refund when it cancels. If there aren't two (the evening before a practice,
or a holiday week), it copies the next real practice's pool, price, caps, refund rules and time of day onto later days
when that pool is free at that time, named `tsunami-e2e-copy-*`, which cleanup removes.

```bash
export SUPABASE_ACCESS_TOKEN=sbp_...
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
node tests/live/site_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

Both live checks take `SITE=https://app.tsunamipolo.org` to test the hosted site instead of a local copy, and
`STEPS=I,J` runs only some of the payment steps.

**Real Stripe test-mode payments against the real project** (needs the Stripe test keys set on the project and network
access to Stripe's checkout and billing pages; it serves the site on `http://localhost:8080`, and Stripe returns there). It pays on Stripe's hosted
Checkout with test cards, lets Stripe deliver the webhooks, and checks the database after each step. It refuses to pay
unless the Checkout session is a test-mode one. It adds practices named `tsunami-e2e-*`, which cleanup deletes.

```bash
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
node tests/live/stripe_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

If a run stops before its last step, the test player may still have a test membership: run
`node tests/live/stripe_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc cancel-membership` before cleanup.

**Staff levels, check-in and teams on the real project** (024–027). `roles_live.py` signs in as each level through
Supabase's own API and checks what it can read and call: visitors nothing; a player only their own rows; a coach
(attendance level) rosters with medical notes and emergency contacts, check-in and teams, but no payments, refunds,
settings or other people's rows; an admin also sees payments, but only after the authenticator code. `staff_live.cjs` drives
the hosted site in Chromium: the coach opens check-in, the player checks in with the pool code, the coach moves them
to a team, adds a walk-in who then owes $15, and ends a practice marking a no-show. The walk-in can't sign up, and
`create-checkout` refuses a held spot while they owe (027), then opens Stripe Checkout once it's paid. Both make their
own `tsunami-e2e-*` practices and probe rows; cleanup removes what's left.

```bash
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
python3 tests/live/roles_live.py /tmp/live.json vpmfdpfyziyjyicebbcc
SITE=https://app.tsunamipolo.org node tests/live/staff_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

During rollout of the staged TeamUp importer, pause coach imports from the database migration until the new site
is published. The database revokes the legacy import function when the staged publisher takes over.

**TeamUp import at real volumes** (made-up people at TeamUp's real row counts, all `@example.invalid`): times each
500-row upload and the scheduled atomic publication. Use a disposable staging project with empty TeamUp tables and a coach fixture created there. The script checks, imports, and cleans up against that same project.

```bash
python3 tests/live/accounts.py setup-teamup <staging-ref> /tmp/staging-live.json
python3 tests/live/teamup_volume.py /tmp/staging-live.json <staging-ref> \
  --confirm-disposable-project <staging-ref>
```

`scripts/supabase_sql.py <ref> file.sql` (or `-c "sql"`) runs SQL on the project through the Management API.
`scripts/backup.sh` makes an encrypted backup (see Backups); it was tested by restoring a backup of the local test
database into an empty one: every table's row count, every function, policy and trigger matched.

**A problem only someone else can see:** ask them to open the site with `?debug=1` (for example
`https://app.tsunamipolo.org/?debug=1`), do what goes wrong, press **Copy log** in the yellow panel and paste it.
`site/debug.js` records their browser and window size, each tap, each scroll or focus change the app's code asks for
(with where in the code), and any jump in the scroll position they didn't make themselves, with its likely cause.
It records no names or contact details, and keeps the log in the tab until it is closed.
