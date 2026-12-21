# USA Water Polo Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Coach tools import that fills missing USA Water Polo details from the monthly membership-status export,
with by-hand review of uncertain matches, remembered answers, a per-player membership status, and prompts for
players whose membership needs action.

**Architecture:** One migration adds a `usawp` schema (roster, staged runs, staged people, remembered answers), status
columns, and `coach_usawp_*` functions that stage, match, record answers and apply. The browser only parses the CSV,
sends raw rows, and renders what the database returns. Lifecycle hooks (`teamup.link`, `close_account`, `my_data`,
the TeamUp re-import, profile number changes) and the status prompt (`usaw_warning`) change in the same migration.

**Tech Stack:** Postgres (Supabase) PL/pgSQL; plain ES modules in `site/`; tests in `tests/db_test.sql` (psql) and
`tests/site/smoke.cjs` (Playwright with `tests/site/fake-supabase.js`).

**Spec:** `docs/superpowers/specs/2026-12-21-usa-water-polo-import-design.md` (read it first; this plan only adds
names, signatures and tests).

## Global Constraints

- Matching, fill and status rules live only in SQL (CLAUDE.md). The browser never decides a match or a fill.
- Every `coach_usawp_*` function starts with `if not public.is_coach() then raise exception 'Coaches only.'; end if;`.
- Gender from the export is never read, stored or written.
- No real player data in the repo: tests use made-up people (`@x.com` emails, as elsewhere in `db_test.sql`).
- New migration file: `supabase/migrations/20261221120000_usawp_import.sql` (pick a later unused version if `main` has
  moved; check `select version from supabase_migrations.schema_migrations` on production first, as 20261221090000 was
  already taken once). Add its `\i` to `tests/db_test.sql` in directory order; `python3 tests/check_migrations.py`
  must pass.
- Copy fixed by the spec, verbatim: `USA Water Polo shows your membership as <Status> (as of <Mon D, YYYY>). Sign in
  at USA Water Polo to finish it so you're covered at practice.`
- Prompting statuses: exactly `Action Required`, `Unpaid`, `Invalid`.
- Pronoun map (export → app): `He/him/his/himself`→`he/him`, `She/her/hers/herself`→`she/her`,
  `They/them/theirs/themselves`→`they/them`, `Ze/Hir/Zir/Hirs/Zirs/Hirself/Zirself`→`ze/zir`; anything else is not
  filled.
- A staged run can be applied once, only within 1 day of staging, and only if no newer run was staged since.
- Run DB tests: `createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql` → ends `ALL DB TESTS PASSED`.
  Site tests: `cd tests/site && node smoke.cjs` → ends `ALL SITE CHECKS PASSED` (needs Postgres; set `PGHOST`/`PGPORT`
  for a non-default server).

## Review Focus

1. **The same export uploaded twice in a month** → the second Apply changes nothing and writes no activity-log rows.
   Test in Task 3.
2. **Excel-mangled export** (dates as `2027-01-24` or `1/24/2027`, member numbers with leading/trailing spaces, a
   trailing blank line) → parsed the same as the original. Test in Task 1.
3. **A player edits their member number between two imports** → their status is cleared, and the next import leaves
   their number, expiry and status alone if they were confirmed. Tests in Tasks 3 and 4.
4. **Two admins on the import screen, one uploads again while the other is answering cards** → the older run can't be
   applied; answers already given are still remembered. Test in Task 3.
5. **A TeamUp person matched this month signs up next month** → the account starts with the number, expiry, status
   and remembered answer, and isn't asked about again. Test in Task 4.

---

### Task 1: Schema, staging and duplicate folding

**Files:**
- Create: `supabase/migrations/20261221120000_usawp_import.sql`
- Modify: `tests/db_test.sql` (add `\i` and a `begin; … rollback;` block at the end)

**Interfaces:**
- Produces:
  - `public.profiles`: add `usaw_status text`, `usaw_status_as_of date` (not in the player's update grant).
  - `teamup.customers`: add `usaw_expires date`, `usaw_status text`, `usaw_status_as_of date`.
  - `usawp.roster(member_number text primary key, first_name, last_name, birthday date, status, expires date,
    membership_type, pronouns, first_seen_run uuid, last_seen_run uuid, updated_at timestamptz)`.
  - `usawp.runs(id uuid pk, staged_by uuid, file_name text, export_date date, staged_at timestamptz,
    status text check in ('staged','applied','superseded'), applied_at timestamptz, summary jsonb)`.
  - `usawp.run_people(run_id uuid, person int, numbers text[] /* kept number first */, first_name, last_name, birthday,
    status, expires, membership_type, pronouns, outcome text check in ('fill','review','none','no_change',
    'no_number'), reason text, candidates jsonb, primary key (run_id, person))`.
  - `usawp.answers(id uuid pk, profile_id uuid null references profiles on delete cascade, customer_id uuid null
    references teamup.customers on delete cascade, member_number text not null, answer text check in
    ('same','not_same'), answered_by uuid, answered_at timestamptz, check (num_nonnulls(profile_id, customer_id) = 1))`.
  - `public.coach_usawp_stage(p_file text, p_rows jsonb) returns jsonb` — `p_rows` is an array of objects keyed by
    the CSV's header names, values as strings. Returns `public.coach_usawp_preview(run_id)`.
  - `usawp.parse_date(t text) returns date` — accepts `MM/DD/YYYY`, `M/D/YYYY`, `YYYY-MM-DD`; blank → null.
- Revoke all on `usawp.*` tables from `public, anon, authenticated`; grant execute on `coach_usawp_*` to
  `authenticated` only.

- [ ] **Step 1: Write the failing tests** (as the admin, `pg_temp.as_user(:'D')`), with check names:
  - `usawp: staging refuses a file without the member number column` — `pg_temp.fails(…, 'Individual Membership Memb No.')`.
  - `usawp: staging is coaches only` — as a player, `pg_temp.fails(…, 'Coaches only.')`.
  - `usawp: rows with no member number are counted, not matched` — preview `counts.no_number = 1`.
  - `usawp: two rows for one person fold into one, keeping the later expiry` — same name+birthday, numbers `111111`
    (exp 2025-12-31) and `222222` (exp 2027-01-31): one `run_people` row, `numbers = '{222222,111111}'`,
    `expires = '2027-01-31'`.
  - `usawp: dates parse from MM/DD/YYYY, M/D/YYYY and YYYY-MM-DD` and `usawp: member numbers are trimmed`.
  - `usawp: gender is never stored` — no column named like `%gender%` in `usawp` tables.
  - `usawp: staging a new run supersedes the earlier staged one`.
- [ ] **Step 2: Run the DB tests; expect FAIL** on the first `usawp:` check (function does not exist).
- [ ] **Step 3: Implement the migration's schema, `usawp.parse_date`, and `coach_usawp_stage`** — validate required
  headers (`First Name`, `Last Name`, `Date of Birth`, `Individual Membership Memb No.`, `Individual Membership Exp
  Date`; name the missing one in the error), fold duplicates by `teamup.norm_name(first||' '||last)` + birthday, mark
  older staged runs `superseded`, leave `outcome` for Task 2 (stage sets `'none'` for now). The roster is written at
  Apply (Task 3), not here, so an upload that is never applied changes nothing. `export_date` = the staging date in America/Los_Angeles.
- [ ] **Step 4: Run the DB tests; expect PASS** through the new block.
- [ ] **Step 5: Commit** `git add supabase/migrations/20261221120000_usawp_import.sql tests/db_test.sql && git commit -m "USA Water Polo import: staging and roster"`

### Task 2: Matching

**Files:**
- Modify: `supabase/migrations/20261221120000_usawp_import.sql`, `tests/db_test.sql`

**Interfaces:**
- Consumes: Task 1 tables and `coach_usawp_stage`.
- Produces:
  - `usawp.match(p_run uuid) returns void` — fills `outcome`, `reason`, `candidates` on each `run_people` row; called
    at the end of `coach_usawp_stage`.
  - `candidates` is a JSON array of `{kind: 'account'|'teamup', id, name, birthday, usaw_number, usaw_expires,
    usaw_status, would_fill: [field names]}`.
  - `reason` is one of `remembered`, `number`, `name_birthday`, `first_name_differs`, `name_only`,
    `birthday_differs`, `number_differs`, `several`, `shared_record`.
  - `public.coach_usawp_preview(p_run uuid) returns jsonb` → `{run: {...}, counts: {fill, review, no_change, none,
    no_number, needs_action}, fill: [...], review: [...], none: [...], needs_action: [...]}`; each person carries
    its export fields, `numbers`, `reason`, `candidates`, and the latest answer given in this run, if any.

Records searched: accounts (`profiles` with `closed_at is null`), and TeamUp people with `linked_user is null`
(names include `other_names`). Rules in the spec's order. Remembered `not_same` answers remove a candidate first. A
"sure" match whose fields would all stay unchanged gets outcome `no_change`. A confirmed match where the record has a
valid number not among the person's numbers gets `no_change` with reason `number_differs` (no card).

- [ ] **Step 1: Write the failing tests**, one per row of the spec's matching table, each a made-up account or TeamUp
  person and one export row, checking `outcome`/`reason`:
  `usawp: same member number is sure` (fill/number), `usawp: same name and birthday is sure` (fill/name_birthday),
  `usawp: same name and birthday but another valid number needs a check` (review/number_differs),
  `usawp: different first name, same last name and birthday needs a check` (review/first_name_differs),
  `usawp: name only when the record has no birthday needs a check` (review/name_only),
  `usawp: same name, different birthday needs a check` (review/birthday_differs),
  `usawp: two candidates needs a check listing both` (review/several, `jsonb_array_length(candidates) = 2`),
  `usawp: one record wanted by two export people sends both to review` (review/shared_record),
  `usawp: a TeamUp person linked to an account matches as the account` (candidate kind `account`),
  `usawp: a closed account is never a candidate`, `usawp: no candidate means no match` (none),
  `usawp: an unchanged sure match is no_change`.
- [ ] **Step 2: Run; expect FAIL** on the first matching check.
- [ ] **Step 3: Implement `usawp.match` and `coach_usawp_preview`.** `needs_action` lists people whose status is one of
  the three prompting statuses and who have a sure or confirmed candidate.
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `"USA Water Polo import: matching and preview"`.

### Task 3: Answers, Apply and fill rules

**Files:**
- Modify: `supabase/migrations/20261221120000_usawp_import.sql`, `tests/db_test.sql`

**Interfaces:**
- Consumes: Task 2 preview shape.
- Produces:
  - `public.coach_usawp_answer(p_run uuid, p_person int, p_kind text, p_id uuid, p_answer text) returns jsonb` —
    `p_answer` in `same`, `not_same`, `later`. `same`/`not_same` write one `usawp.answers` row per number in the
    person's `numbers` (replacing earlier answers for that record and number); `later` deletes this run's answer.
    Returns the person's updated preview entry. Allowed on a staged run only.
  - `public.coach_usawp_undo(p_answer uuid) returns void` — deletes a remembered answer.
  - `public.coach_usawp_answers() returns jsonb` — remembered answers with record name, number, answer, who, when.
  - `public.coach_usawp_apply(p_run uuid) returns jsonb` → `{filled: int, by_field: {usaw_number, usaw_expires,
    birthday, pronouns, usaw_status}, skipped_review: int}`; sets the run `applied`.
  - `public.coach_usawp_last() returns jsonb` — the last applied run's file, who, when and summary (null if none).

Fill rules exactly as the spec's "Fill rules", applied to `fill` people and to `review` people answered `same` (to
the chosen candidate). Status and `usaw_status_as_of` = run `export_date`, always set. Never touch `gender` or
`profile_confirmed_at`. One `activity_log` row per changed record (action `usawp_fill`, summary listing the fields),
none when nothing changed. Refuse Apply with `Upload the export again: this one is more than a day old.` /
`Upload the export again: a newer one was uploaded since.` / `This import was already applied.`

- [ ] **Step 1: Write the failing tests:**
  - `usawp: apply fills an empty number, expiry, birthday and pronouns`.
  - `usawp: apply replaces a 1-digit number` (`'1'` → `'123456'`).
  - `usawp: apply replaces a folded older number with the kept one`.
  - `usawp: apply moves the expiry later, never earlier`.
  - `usawp: apply never overwrites a birthday or pronouns, never touches gender or profile confirmation`.
  - `usawp: apply sets the status and its date for every status, Lapsed included`.
  - `usawp: unmapped pronouns are not filled`.
  - `usawp: a review card answered same is applied to the chosen record; unanswered cards are not`.
  - `usawp: a not_same answer is remembered and the pair is never offered again` (stage a second run).
  - `usawp: a same answer is remembered and the next run matches as remembered`.
  - `usawp: a confirmed person whose player changed their number is left alone, with no card` (no_change/number_differs;
    number, expiry and status unchanged after Apply).
  - `usawp: applying the same export twice changes nothing and logs nothing` (Review Focus 1).
  - `usawp: a superseded or day-old run cannot be applied, but its answers are remembered` (Review Focus 4; set
    `staged_at = now() - interval '25 hours'` for the old case).
  - `usawp: a run applies only once`.
  - `usawp: apply writes the roster, including folded numbers; staging alone does not`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement the functions.** Apply also upserts `usawp.roster` for every number of every person in the
  run (folded numbers too), setting `last_seen_run`; rows absent from the run stay.
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `"USA Water Polo import: answers and apply"`.

### Task 4: Lifecycle hooks

**Files:**
- Modify: `supabase/migrations/20261221120000_usawp_import.sql` (re-create `teamup.link`, `public.close_account`,
  `public.my_data`, and the TeamUp re-import function that updates existing people, each copied from its latest
  definition with only the lines below changed), `tests/db_test.sql`

**Interfaces:**
- Consumes: Task 1 columns, Task 3 answers.
- Produces:
  - `teamup.link`: also `usaw_expires = greatest(p.usaw_expires, c.usaw_expires)`, and status/as-of from the customer
    when the profile's is null or older; moves the customer's `usawp.answers` to the profile (`profile_id = user,
    customer_id = null`).
  - `close_account`: `delete from usawp.answers where profile_id = p_user;` and clears `usaw_status`,
    `usaw_status_as_of`. Roster rows stay.
  - `my_data`: adds key `usa_water_polo` → `{status, status_as_of, answers: [{member_number, answer, answered_at}]}`.
  - Profiles trigger `usawp_clear_status` (before update): when `usaw_number` changes, set `usaw_status` and
    `usaw_status_as_of` to null.
  - TeamUp re-import: `usaw_number = case when usaw_number ~ '^\d{6,7}$' then usaw_number else coalesce(<TeamUp
    value>, usaw_number) end`; pronouns keep an existing non-empty value.

- [ ] **Step 1: Write the failing tests:**
  - `usawp: linking a matched TeamUp person carries expiry, status and answers to the account` (Review Focus 5: then
    stage again and check `reason = 'remembered'`).
  - `usawp: closing an account deletes its answers and keeps the roster`.
  - `usawp: Download my data includes USA Water Polo status and answers`.
  - `usawp: a player changing their member number clears their status` (Review Focus 3).
  - `usawp: a TeamUp re-import keeps a valid number and existing pronouns`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement the five changes.**
- [ ] **Step 4: Run; expect PASS.** Also run `tests/rush/rush_test.py` if `teamup.link` or `close_account` locks
  changed (they shouldn't).
- [ ] **Step 5: Commit** `"USA Water Polo import: sign-up, closing and re-import hooks"`.

### Task 5: Status prompts in the database

**Files:**
- Modify: `supabase/migrations/20261221120000_usawp_import.sql` (re-create `public.usaw_warning` from
  `20261221095000_usaw_warning_no_trial.sql` if that is on `main`, else from `005`; re-create `public.staff_roster`
  and the latest `public.coach_members` with `usaw_status`, `usaw_status_as_of` added — drop and recreate, keep
  grants), `tests/db_test.sql`

**Interfaces:**
- Produces: `usaw_warning(p_user, p_practice)` returns the status sentence (Global Constraints copy, date as
  `to_char(as_of, 'Mon FMDD, YYYY')`) when the profile's status is a prompting one, otherwise the existing expiry
  sentence. `staff_roster` and `coach_members` rows gain `usaw_status text, usaw_status_as_of date`.

- [ ] **Step 1: Write the failing tests:** `usawp: an Action Required player gets the status warning`,
  `usawp: Unpaid and Invalid warn too; Current, Lapsed and blank do not`, `usawp: the status warning never blocks
  booking` (`my_price(...)->>'problem' is null`), `usawp: coaches see the status in Members and the roster`.
- [ ] **Step 2: Run; expect FAIL.** **Step 3: Implement.** **Step 4: Run; expect PASS** (the existing expiry checks
  must still pass).
- [ ] **Step 5: Commit** `"USA Water Polo status warning"`.

### Task 6: Coach tools tab

**Files:**
- Create: `site/coach-usawp.js` (exports `readCoachUsawp()` and `createCoachUsawp(ctx)` with `.view(state)`, shaped
  like `site/coach-teamup.js`), `site/csv.js` (moved `parseCsv`, exported)
- Modify: `site/coach-teamup.js` (import `parseCsv` from `./csv.js?v=__BUILD__`), `site/app.js` (`COACH_TABS` gains
  `["usawp", "USA Water Polo"]` after TeamUp; `#coach/usawp` routing beside `teamup`), `tests/site/fake-supabase.js`
  (rpcs `coach_usawp_last`, `coach_usawp_stage`, `coach_usawp_answer`, `coach_usawp_apply`, `coach_usawp_answers`,
  `coach_usawp_undo` reading `F.usawp`), `tests/site/smoke.cjs`

**Interfaces:**
- Consumes: Tasks 2–3 function names, arguments and return shapes.
- Produces: the screen in the spec's "The flow in Coach tools" sketch. Cards show both sides (export vs each
  candidate) and three buttons `Same person` / `Not the same` / `Decide later`; with several candidates, `Same
  person` is per candidate. `Apply` shows the returned summary. A "Remembered answers" list with Undo.

- [ ] **Step 1: Write failing smoke scenarios:**
  - choosing a CSV calls `coach_usawp_stage` with `p_file` and `p_rows` whose keys are the CSV headers, and shows
    `Will fill in (2)`, `Needs your check (1)`, `No match (1)`;
  - `Same person` on a card calls `coach_usawp_answer` with `p_answer: "same"` and the candidate's `p_kind`/`p_id`;
  - `Apply` calls `coach_usawp_apply` and shows the summary;
  - an Apply error (`rpcErrors.coach_usawp_apply`) is shown and the preview stays;
  - a CSV missing the number column shows the database's error;
  - the tab fits a phone width (existing sideways check covers it once the tab renders).
- [ ] **Step 2: Run smoke; expect FAIL.** **Step 3: Implement.** **Step 4: Run smoke; expect PASS** (including the
  schema check that every rpc and argument exists and is granted).
- [ ] **Step 5: Commit** `"Coach tools: USA Water Polo import tab"`.

### Task 7: Player and coach displays

**Files:**
- Modify: `site/account.js` (notice at the top of the account view when `usaw_status` is a prompting one, text from
  Global Constraints; read `usaw_status, usaw_status_as_of` with the profile), `site/coach-members.js` (status and
  date after the number in the USA Water Polo line; the "USAWP expired" filter also matches prompting statuses),
  `site/app.js` (coach roster lines at ~931 and ~985: when `usaw_status` is prompting, show `USA Water Polo:
  <Status>. Follow up with them.` instead of the expiry text; add `usaw_status` to `ROSTER_PROFILE_COLUMNS`),
  `tests/site/smoke.cjs`
- The player booking warning already comes from `my_price.warning` (Task 5); no change at `app.js:563` beyond keeping
  the "Update your expiry date" link only for the expiry case.

- [ ] **Step 1: Write failing smoke scenarios:** account notice for `Action Required`, none for `Lapsed`; Members
  shows `Action Required` and the filter finds them; coach roster shows `USA Water Polo: Unpaid. Follow up with them.`;
  the practice card shows the status warning and booking still works.
- [ ] **Step 2: Run; expect FAIL.** **Step 3: Implement.** **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `"Show USA Water Polo status to players and coaches"`.

### Task 8: Ship and first import

- [ ] **Step 1:** Update `HANDOFF.md` (what was built; the monthly routine: download the export, upload in Coach
  tools → USA Water Polo, check cards, Apply).
- [ ] **Step 2:** Full verification: DB tests, `python3 tests/check_migrations.py`, smoke tests, rush tests, Deno
  function tests as in `.github/workflows/tests.yml`.
- [ ] **Step 3:** Push the branch and open a PR (ask James first).
- [ ] **Step 4:** With James's OK, apply the migration to production and record its version in
  `supabase_migrations.schema_migrations` (the site publish check requires it).
- [ ] **Step 5:** James runs the first import with the 2026-12-21 export in Coach tools and reviews the cards. Expect
  roughly: 164 to fill, 99 cards, 287 no match, 24 without a number (the dry run was TeamUp-only; accounts add a few).
