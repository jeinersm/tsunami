# Maintainer guide

Start here if you are new to this code, or are taking over from someone. It takes you from a fresh computer to a change
that is live, then lists the jobs that keep the app running. You need to know some JavaScript or SQL. You don't need to
know Supabase or Stripe.

This page is public, so it doesn't say who holds which account. The current maintainer has that list.

1. [Know what you are looking after](#know-what-you-are-looking-after)
2. [Set up your computer](#set-up-your-computer)
3. [Look at the app without touching the live one](#look-at-the-app-without-touching-the-live-one)
4. [Make your first change](#make-your-first-change)
5. [How a change reaches players](#how-a-change-reaches-players)
6. [Your first two weeks](#your-first-two-weeks)
7. [Jobs that keep the app running](#jobs-that-keep-the-app-running)
8. [Before you can cover for someone](#before-you-can-cover-for-someone)

## Know what you are looking after

SF Tsunami is an LGBTQ+ water polo team. The app is where players book practices and pay, and where coaches and the board
run the club. Read [the first part of business-rules.md](business-rules.md#booking-waitlist-and-refunds-in-brief) for
what it does, and the [glossary](glossary.md) for the club's words.

Three things need more care than the rest:

- **Who can see whom.** Some players aren't out at work or at home. A name, a pronoun or a practice shown to the wrong
  person can do real harm. Before you show anything about a player in a new place, check who can open that place.
- **Money.** A wrong charge or a missing refund costs a teammate. Every payment rule is in the database and has a test.
- **The live database.** It can't be rolled back. A bad screen is fixed in minutes, but a bad migration needs another
  migration.

If you aren't sure whether a change needs a decision from the club, it does when it changes a price, a refund, who can
book, what is stored about players, or who can see it. Ask before you build it.

## Set up your computer

These steps were followed from an empty folder on December 31, 2026, on Linux, except the Docker and macOS commands. If a
step fails for you, fix this page in your first pull request.

You need Git, [Deno 2](https://deno.com), Node 22 or newer, Python 3.12 or newer, and **Postgres 17**. Older Postgres
versions run most tests, but `scripts/schema_snapshot.sh` gives a different result and its check fails.

1. **Postgres.** With Docker, this starts the same one GitHub uses:

   ```bash
   docker run -d --name tsunami-db -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=postgres \
     postgres:17-bookworm -c max_connections=160
   ```

   You also need its command line tools, `psql`, `createdb` and `pg_dump`, version 17 or newer. On a Mac,
   `brew install postgresql@17` has them. Homebrew prints the line that puts them on your path.

2. **Tell the tools where it is.** Run this in each new terminal, or add it to your shell's settings:

   ```bash
   export PGHOST=127.0.0.1 PGUSER=postgres PGPASSWORD=postgres
   ```

3. **The code and the browser tests:**

   ```bash
   git clone https://github.com/tsunamipolo/tsunami && cd tsunami
   npm ci --prefix tests/site
   (cd tests/site && npx playwright install chromium)
   ```

4. **Check that it all works:**

   ```bash
   deno task preflight                                            # quick checks, about 10 seconds
   createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   # ends with ALL DB TESTS PASSED
   ONLY=booking node tests/site/smoke.cjs                         # ends with ALL SITE CHECKS PASSED
   deno task test:functions                                       # about a minute
   scripts/schema_snapshot.sh --check                             # prints nothing when all is well
   ```

None of these need an account or a password, and none of them can reach the live app. To run `tests/db_test.sql` again,
run `dropdb t1` first.

## Look at the app without touching the live one

**Opening `site/` on your computer connects to the live app.** `site/config.js` names the live database. If you sign in
and book there, you have booked a real spot. Use one of these instead:

- **The test site:** <https://staging.sf-tsunami-signup.pages.dev>. It has its own database and made-up players. It shows
  what is on `main`. Sign up with your own email, and ask an admin there to make you an admin.
- **Your own changes, with the test site's data.** This copies the site, points the copy at the test database, and serves
  it. Every page says "Test site" at the top. Run it again after each change:

  ```bash
  rm -rf /tmp/tsunami-test && mkdir /tmp/tsunami-test && cp -r site scripts /tmp/tsunami-test/
  (cd /tmp/tsunami-test && python3 scripts/staging_site.py && cd site && python3 -m http.server 8080)
  ```

  Then open <http://localhost:8080>. Don't run `staging_site.py` in your real checkout, because it changes the files there.
  The test database only has the migrations that are on `main`, so a screen that needs a new one won't work here yet.
- **One screen, with made-up data and no server.** `SHOTS=/tmp/shots ONLY=booking node tests/site/smoke.cjs` saves a
  picture at the end of every test in that group. Make the folder first. The groups are listed in `tests/site/parts.cjs`.

To pay on the test site, use card 4242 4242 4242 4242 with any future date and any three digits. No money moves.

## Make your first change

Do something small, such as a message that could be clearer. The aim is to learn the path, so take it to the end yourself.

1. Make a branch: `git switch -c clearer-message`.
2. Find the text. `grep -rn "part of the message" site supabase/schema.sql` shows the file. Read "Words" in
   [design-system.md](design-system.md#words) before you change it.
3. Change it. A message in `site/` is ordinary code. A message in the database needs a migration, so pick one from `site/`
   this time.
4. Run `python3 scripts/list_messages.py`. It updates [messages.md](messages.md), and the checks fail without it.
5. Run `grep -rn "part of the old message" tests`. If a test looks for the old text, change it there too.
6. Run `deno fmt`, `deno task preflight`, and the browser tests for that screen.
7. Commit, push and open a pull request. Fill in the checklist.
8. Wait for the checks. The Screens check leaves a comment with a before and after picture of everything that changed. Look
   at each one.
9. Merge with **Squash and merge**. Then open **Actions** and watch "Deploy site to Cloudflare Pages" finish.
10. Open <https://app.tsunamipolo.org> and look at your change.

[How to change things](how-to-change.md) has the steps for bigger changes: a new rule, a new table, a feature switch, an
email or a screen. [Code map](code-map.md) says which file does what.

Issues labeled [good first issue](https://github.com/tsunamipolo/tsunami/labels/good%20first%20issue) are a good second change.

## How a change reaches players

**Merging to `main` puts the change live. Nobody approves anything after that.** The order is:

1. The tests run on `main`.
2. If the merge has a migration or an Edge Function, the test site gets it first. If that fails, the live app is left alone.
3. The live database gets the migration, then the changed Edge Functions are deployed.
4. The site is published.

A change to `site/` alone goes from step 1 to step 4. Details and what to do when a step fails are in
[deployment.md](deployment.md#deploying-migrations-and-functions).

What GitHub enforces on `main`:

- **Database**, **Edge Functions**, **Browser** and **Concurrency** must pass. The other checks don't block a merge, so read
  them yourself.
- The branch must be up to date with `main`. After someone else merges, bring `main` into yours and let the checks run again.
- `main` can't be deleted or force-pushed.

A repository administrator can skip these rules. Don't, unless the app is down and the fix is waiting on a broken check.

**Never do these by hand:** apply a migration to the live database, change its tables or functions in the Supabase dashboard,
or edit a migration that has been merged. The next deploy stops when the live database and `main` disagree, and
[the nightly drift check](deployment.md#nightly-drift-check) reports it.

**When two pull requests have migrations,** merge them in the order of the numbers in their file names. Production refuses a
migration with a lower number than the last one it has.

If a merge goes wrong, follow [A bad update](runbook.md#a-bad-update).

## Your first two weeks

| When | Read | Then try |
|---|---|---|
| Day 1 | This page | Set up your computer and merge one small change |
| Day 2 | [architecture.md](architecture.md) | Follow one booking on the test site, from tapping Field to the row in `signups` |
| Day 3 | [business-rules.md](business-rules.md), the first two sections | Cancel that booking and find the refund in Coach tools |
| Day 4 | [coach-tools.md](coach-tools.md) | Open every Coach tools screen on the test site |
| Day 5 | [code-map.md](code-map.md) and [how-to-change.md](how-to-change.md) | Fix a small bug, with a test that fails without your fix |
| Week 2 | [runbook.md](runbook.md), [backups.md](backups.md) and [threat-model.md](threat-model.md) | Work through the list at the end of this page |

Read [decisions/](decisions/) when you wonder why something was built the way it is, and look things up in
[testing.md](testing.md), [invariants.md](invariants.md) and [flows.md](flows.md) when you need them. You can skip
[history.md](history.md) and [verification.md](verification.md): they record what was done in December 2026.

## Jobs that keep the app running

Most of this comes to you as a GitHub issue or an email. The rest needs someone to remember it.

| How often | What | How |
|---|---|---|
| When it arrives | An issue called "Something in the app needs a look", or an email that a workflow failed | [runbook.md](runbook.md) |
| Weekly | Update pull requests from Dependabot | Merge when the checks pass. For Playwright, look at the Screens comment too |
| Weekly | Coach tools, Reports, Problems | Look for refunds that failed, payment differences, and errors from phones |
| Monthly | Usage in Supabase | Compare it with [the Free plan's limits](runbook.md#free-plan-limits) |
| Every three months | An issue reminds you to rehearse a restore | [backups.md](backups.md): Actions, Backup restore rehearsal |
| Every year | Replace the Supabase tokens `SUPABASE_ACCESS_TOKEN` and `STAGING_ACCESS_TOKEN` | [Keys and what uses them](deployment.md#keys-and-what-uses-them) |
| Every year | The board's checklist | [board-continuity.md](board-continuity.md) |
| After 60 days with no commits | GitHub turns off scheduled workflows, backups included | Actions, open each one, Enable workflow |

## Before you can cover for someone

You can look after the app alone once you have done each of these yourself. Do them on the test site where you can, with
the other maintainer watching the first time.

- [ ] Merge a change to the site and see it live.
- [ ] Merge a change with a migration and follow the Deploy to production run to the end.
- [ ] Turn on **Pause bookings and payments** on the test site, try to book, and turn it off.
- [ ] Refund a test payment from Coach tools, and find the refund in Stripe.
- [ ] Find where Cloudflare rolls back a deployment, without pressing it.
- [ ] Run **Backup restore rehearsal** and read its summary.
- [ ] Decrypt last night's backup on your own computer. This proves you can reach the passphrase. Delete the files after.
- [ ] Find the logs of an Edge Function in Supabase.
- [ ] Sign in to every service in [board-continuity.md](board-continuity.md) with your own account, not someone else's.
- [ ] Read last month's closed issues and say what you would have done.
