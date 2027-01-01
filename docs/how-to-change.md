# How to change things

Steps for the changes people make most, with the files each one touches. If you haven't merged anything here yet, do
[your first change](maintainer-guide.md#make-your-first-change) first.

| To change | Go to |
|---|---|
| Something an admin can already set | [Look in Setup first](#look-in-setup-first) |
| Words on a screen | [Words](#words) |
| A rule, such as who can book or what is refunded | [A database rule](#a-database-rule) |
| What is stored | [A table or column](#a-table-or-column) |
| What the site can ask the database | [A function the site calls](#a-function-the-site-calls) |
| Something the club can turn on or off | [A feature switch](#a-feature-switch) |
| A screen | [A new file in the site](#a-new-file-in-the-site) |
| An email or a phone alert | [An email or phone alert](#an-email-or-phone-alert) |
| Something that runs by itself | [A scheduled job](#a-scheduled-job) |
| Something that talks to Stripe | [An Edge Function](#an-edge-function) |

If a check fails and you don't know why, see [When a check fails](testing.md#when-a-check-fails).

## Look in Setup first

Prices, pools, refund hours, how early signups open, membership plans, discount codes, agreements and the feature switches
are settings, not code. An admin changes them in Club tools, Setup, and they apply right away. Setup has a search box.
[coach-tools.md](coach-tools.md) describes each one.

## Words

1. Read ["Words" in the design system](design-system.md#words).
2. Find the text with `grep -rn "some of the words" site supabase/schema.sql`.
3. **If it is in `site/`,** change it there. Then run `python3 scripts/list_messages.py`, which updates
   [messages.md](messages.md), and `grep` for the old words in `tests/`.
4. **If it is in `supabase/schema.sql`,** it is an error message or email inside a database function. Change it with
   [a new migration](#a-database-rule). Don't edit `schema.sql`.

## A database rule

Every rule about booking, waitlists, refunds and memberships is a database function
([why](decisions/0001-rules-in-the-database.md)). Changing a rule means replacing the whole function in a new migration.

1. **Find it.** `grep -n "CREATE FUNCTION public.claim_spot" supabase/schema.sql`. Always start from `schema.sql`. The
   same function is often in several migrations, and only the last one is what runs now.
2. **Name the migration.** `supabase/migrations/YYYYMMDDHHMMSS_what_it_does.sql`. The number must be higher than the newest
   file in that folder and higher than any in an open pull request. Production refuses a lower one. Some numbers there are
   dates in the future, so go by the newest file and not by today's date.
3. **Write it.** Start with a comment that says what changes for players and why. Copy the function from `schema.sql`, write
   `create or replace function`, and change only what you need. Keep `security definer set search_path = ''`, or
   whatever the function already has. Keep lines to 120 characters.
4. **Load it in the tests.** Add it to the end of the list in `tests/db/bootstrap.sql`, right after the migration before yours.
   `python3 tests/check_migrations.py` fails until the order is right, and says what is missing.
5. **Test it.** Add checks in `tests/db/`, in the file for that area or a new one that `tests/db_test.sql` includes. A
   check is `select pg_temp.chk('what should be true', <true or false>);`. See `tests/db/award_jar.sql` for a short example
   that makes its own players. Run your check without your change too, and make sure it fails.
6. **Refresh the generated files** with `scripts/schema_snapshot.sh` (Postgres 17). Commit `supabase/schema.sql`,
   `docs/data-model.md` and `supabase/functions/_shared/db_types.ts`. Read the diff of `schema.sql`: it should show only
   your change. If it undoes something else, you started from an old version of the function.
7. **Write the rule down** in [business-rules.md](business-rules.md).
8. **Say so in the pull request:** merging it changes the live database.

Things that have caused real bugs:

- **`is_coach()` means admin.** Use `is_staff()` for coaches and admins. See the [glossary](glossary.md#the-club).
- **Counting spots.** Use `spots_taken()` or `practice_counts`. Counting rows in `signups` misses held spots and people who
  came over from TeamUp.
- **Dates.** The database runs in UTC, where it is already tomorrow by 4 or 5 PM in California. Write
  `(now() at time zone 'America/Los_Angeles')::date`, never `current_date`.
- **Two people at once.** Anything that takes a spot or spends a credit locks the practice or the player first. Copy how
  `claim_spot` does it, and run `python3 tests/rush/rush_test.py`.

## A table or column

Do everything under [A database rule](#a-database-rule), and also:

1. **Close it.** `alter table ... enable row level security;` and
   `revoke all on public.your_table from public, anon, authenticated;`. Then give access through functions, or a read
   policy if a player should read their own rows.
2. **Index every foreign key,** so deletes and joins stay fast.
3. **If it holds something about a player,** think through each of these:
   - Closing an account: should `close_account` remove it?
   - Downloading your data: should `my_data` include it?
   - Keeping it: should `prune_old_records` delete it after a while?
   - A changed name: don't copy a name into the table. Store the player's id. `tests/name_change_test.sql` fails until its
     test player has used your feature, and the top of that file says what to add.
   - The privacy policy, `PRIVACY_POLICY_DRAFT.md`: does it still say everything that is stored?

## A function the site calls

1. Check who is calling on the first line of the function: `is_staff()`, `is_admin()`, or `auth.uid()` for a player's own rows.
2. End the migration with who may call it:

   ```sql
   revoke all on function public.your_function(uuid, text) from public, anon;
   grant execute on function public.your_function(uuid, text) to authenticated;
   ```

3. Add its line to `tests/callable_functions.txt`. If you leave it out, `tests/callable_functions_test.sql` fails and prints
   the line it expects.
4. Call it from the site with `rpc("your_function", { p_name: value })`. If the call changes something, wrap it in
   `act(() => rpc(...), "Saved.")`, which shows that it is working, then the message, or the error beside the button.
   From a window, pass `{ close }` too: it closes once the save works, so a failed one keeps what was typed.
5. Give the fake database in `tests/site/fake-supabase.js` an answer for it, so the browser tests can use the screen.

## A feature switch

New parts of the app usually start turned off, so the club can decide when to use them. The name goes in three places,
and a test fails unless they agree:

1. The database: a migration that replaces `feature_defaults()` with your key added.
2. The site: `FEATURE_DEFAULTS` in `site/app-state.js`, with the same value.
3. The Features panel: `FEATURES` in `site/coach-features.js`, with a name and an `about` that says what it does. The
   `about` has to read the same whether the switch is on or off.

Then use it. In the site, `featureOn("your_key")`. In the database, check it in the function too, because hiding a button
doesn't stop someone from calling the function. Test the screen with the switch on and with it off.

## A new file in the site

The site has no build step: a browser loads the files as they are. Put a new screen in its own file, loaded only when
someone opens it, so the first screen stays fast.

1. Begin the file with `// @ts-check` and a comment that says what it does. Those comments are the
   [code map](code-map.md).
2. Import with `?v=__BUILD__` on the end, as the other files do. Publishing replaces it with the version.
3. Load it when it is needed: `import("./your-file.js?v=__BUILD__").then(...)`. In `site/app.js`, look at how
   `#award-jar` is loaded.
4. List it in `scripts/stamp-site.cjs`, both what it imports and which file loads it. The browser tests fail if you don't.
5. Build elements with `h("div", { class: "card" }, ...)`. Never put text into the page as HTML: `h` keeps a name someone
   typed from running as code.
6. Follow [design-system.md](design-system.md). The app at `#styleguide` shows every part you can use.
7. If it is a page, or a part of one, that someone would look for, add it to `site/search-index.js` with the words they
   might type.
8. Add a test: a function in `tests/site/`, called from the file for that area in `tests/site/scenarios/`.

**There is a size limit.** The booking screen and Club tools each have a limit on files, kilobytes and time, in `BUDGETS`
in `tests/site/scenarios/speed.cjs`. Club tools is close to its limit. If you go over, load the new part later instead of
raising the number.

## An email or phone alert

Emails are written in the database, in the function that causes them. Look at `queue_email(...)` in `supabase/schema.sql`
for examples.

1. Call `queue_email(player, kind, subject, body, practice)` in the function that makes the change. The email goes out
   only if the change is saved.
2. To send a phone alert as well, add the kind to the `email_outbox_push` trigger.
3. Test that the row is in `email_outbox` with the right words, and that it isn't added twice.
4. Think about the time. Emails go out within a minute, day or night, unless your function waits.

The sign-up and password emails are different. Supabase sends those, and the templates are in its dashboard under
Authentication, Emails.

## A scheduled job

1. In a migration, call `cron.schedule('job-name', '17 11 * * *', 'select public.your_job()')` inside the
   `if exists (select 1 from pg_extension where extname = 'pg_cron')` check that other migrations use. Times are in UTC.
2. Add the same job to `scripts/restore_extras.sql`. The nightly drift check compares the live app with that list, and a
   restored backup gets its jobs from it.
3. Make it safe to run twice, because it sometimes will.

## An Edge Function

Edge Functions carry facts between Stripe and the database. They don't decide anything: an amount or a yes comes from a
database function.

1. Put the logic in `supabase/functions/_shared/` or a `handler.ts`, with Stripe passed in, so that a test can give it a
   fake Stripe. Keep `index.ts` short.
2. A new function needs an entry in `supabase/config.toml`. Use `verify_jwt = true` unless something without a sign-in has
   to call it. It also needs a place in the lists in `tests/functions/endpoints_test.ts` of who may call what.
3. Give Stripe an idempotency key for anything that moves money, and write the intent to the database before calling
   Stripe. Look at `refunds.ts`.
4. Test the bad cases: Stripe doesn't answer, answers twice, or answers late.
5. Run `deno task check` and `deno task test:functions`.
6. If it needs a new secret, add it to the test site and the live app before you merge, and to
   [Keys and what uses them](deployment.md#keys-and-what-uses-them).

A change to what the app does with Stripe also needs a try on the test site with a test card, because the tests use a
stand-in for Stripe.
