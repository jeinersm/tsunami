# USA Water Polo: One Person, Two Memberships — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The monthly USA Water Polo import combines two memberships that USA Water Polo keeps for one person into one card, fills in the newer one, and asks the player once which is theirs.

**Architecture:** One new SQL migration re-creates `usawp.match`, `usawp.people_live`, `coach_usawp_preview`, `coach_usawp_apply` and the lifecycle functions from `20261221120000_usawp_import.sql`, changing only what this feature needs. It also adds a `usaw_choice` column on `profiles` and `teamup.customers` and a player function `choose_usawp_membership`. The site shows the combined card in Coach tools → USA Water Polo, a question card on the player's Account page, a pointer on the booking screen, and a Members filter.

**Tech Stack:** Supabase Postgres (plpgsql), plain ES-module site in `site/`, tests in `tests/db_test.sql` (psql) and `tests/site/smoke.cjs` (Playwright with `tests/site/fake-supabase.js`).

**Spec:** `docs/superpowers/specs/2026-12-21-usawp-two-memberships-design.md`

## Global Constraints

- All rules live in SQL. The browser only shows what the database returns (CLAUDE.md).
- New migration file: `supabase/migrations/20261222040000_usawp_two_memberships.sql`. Include it in `tests/db_test.sql` with `\i` after `20261221130000_clear_test_mode_data.sql`, and keep `tests/check_migrations.py` passing.
- Each re-created function starts from its latest definition (in `20261221120000_usawp_import.sql` unless noted) and changes only the lines this plan names. Put a one-line comment above each saying what changed.
- "Same person" rule, exactly:
  - both people have exactly one candidate, the same record, and neither matched by rule 1 (remembered);
  - both birthdays are present, and either
    - `teamup.norm_name(first || ' ' || last)` is equal and `abs(a.birthday - b.birthday) <= 7`, or
    - `teamup.norm_name(last)` is equal and `a.birthday = b.birthday` (a nickname: Katie for Kaitlyn), or
    - `teamup.norm_name(last)` is equal, `left(teamup.norm_name(first), 1)` is equal, and `abs(a.birthday - b.birthday) <= 7` (similar names).
- The kept membership is the person with the latest `expires` (nulls last), then the lower `person` number.
- `folded` is a new `run_people.outcome`. New columns: `run_people.folded_into int`, `run_people.memberships jsonb`, `profiles.usaw_choice jsonb`, `teamup.customers.usaw_choice jsonb`.
- A `memberships` / `usaw_choice` entry is `{"number", "birthday", "expires", "status", "membership_type"}` (ISO dates, nulls allowed). Entries are ordered newest expiry first, kept membership first.
- `profiles.usaw_choice` stays out of the profiles update grant: a player reads it and never writes it directly.
- Gender is never read or stored. Real player data never goes in the repo.
- Player-facing copy, verbatim:
  - Account card title: `USA Water Polo`
  - Account card text: `USA Water Polo has two memberships for you. Which one is yours?`
  - Button on each membership: `This one is mine`
  - Account card footnote: `If both are yours, you can ask USA Water Polo to combine them.`
  - Booking-screen pointer: `USA Water Polo has two memberships for you. Choose yours on your` + link `Account page` + `.`
  - Toast after choosing: `Thanks. Your USA Water Polo membership is saved.`
- Coach copy, verbatim:
  - Members filter: `USAWP: player to choose`
  - Member page line: `USA Water Polo: two memberships, waiting for the player to choose`
  - Preview card heading for a kept person: `Two USA Water Polo memberships`
  - Preview note: `Apply fills in the newer one and asks the player which is theirs.`
- Budgets in smoke scenario 39 still hold: the booking screen loads ≤10 files and ≤130 KB, and loads no coach code.
- New pages fit a 320-pixel phone (the existing `widerThanScreen` check).

## Review Focus

1. **Nicknames:** same last name and birthday, different first names (Katie and Kaitlyn in the first real export) fold. Similar first names (same first letter) with birthdays up to 7 days apart fold too; first names with different first letters fold only on the exact same birthday. (Task 1 tests.)
2. **Same name, birthdays far apart** (more than 7 days, or one birthday missing): no fold. These stay `shared_record` cards. (Task 1 test.)
3. **After the player answers,** the next import must not fold again and must not overwrite their pick with the newer number. The remembered answers do this. (Task 3 test.)
4. **Choosing a number must not wipe the status:** `usawp_clear_status` would clear it. A player typing a number themselves clears the question. (Task 3 tests.)
5. **A TeamUp person with an open question who signs up** keeps the question on their account, and it does not reset their "details confirmed". (Task 3 test.)

---

### Task 1: Fold two memberships into one person when staging

**Files:**
- Create: `supabase/migrations/20261222040000_usawp_two_memberships.sql`
- Modify: `tests/db_test.sql` (the `\i` line, plus new `usawp2:` checks after it)

**Interfaces:**
- Produces:
  - `usawp.run_people.outcome` allows `'folded'`;
  - `run_people.folded_into int` and `run_people.memberships jsonb`;
  - `usawp.match(p_run uuid)` sets them;
  - `usawp.people_live` returns folded people with `targets = '[]'`, `needs_action = false`, `conflict = false`, and adds `memberships` and `folded_into` to `j`;
  - `coach_usawp_preview` adds `counts.folded` (folded people) and `counts.two_memberships` (kept people with `memberships`), and leaves folded people out of every list.

- [ ] **Step 1: Write the failing checks** in `tests/db_test.sql`, each staging a small export with `coach_usawp_stage` as the admin fixture against made-up TeamUp records. Name them `usawp2:`:
  - `usawp2: same name, birthdays 1 day apart, one record: one person, the other folded into it`
    - expect 1 kept person whose outcome is `fill`;
    - the newer number is `numbers[1]` and the older number is in `numbers`;
    - `memberships` has 2 entries, newest first;
    - the other row's outcome is `folded`, with `folded_into` set to the kept person.
  - `usawp2: a nickname (same last name and birthday, different first names) folds`
    - the kept person is the newer membership.
  - `usawp2: similar first names (same first letter, same last name) with birthdays 2 days apart fold`.
  - `usawp2: first names with different first letters and birthdays 1 day apart are not folded`
    - both rows stay `review` / `shared_record`.
  - `usawp2: same name, birthdays 30 days apart, are not folded` (`shared_record`, as before).
  - `usawp2: same name, one birthday missing, are not folded`.
  - `usawp2: a name-only match stays a review card, now one card showing both memberships`
    - the record has no birthday, so the outcome is `review` and the reason is `name_only`.
  - `usawp2: three memberships fold into the newest`.
  - `usawp2: the preview counts folded people and lists none of them`
    - `counts.folded = 1`, `counts.two_memberships = 1`;
    - no folded person appears in `fill`, `review`, `none` or `no_change`.

- [ ] **Step 2: Run them and see them fail**
  Run: `createdb … X && psql … -v ON_ERROR_STOP=1 -q X -f tests/db_test.sql` (commands in `HANDOFF.md`).
  Expected: fails at the first `usawp2:` check.

- [ ] **Step 3: Write the migration**
  - Alter the `run_people` outcome check and add the columns.
  - Re-create `usawp.match`. In its CTE, before `filled`, mark which people fold:
    - among people with `n = 1` and `rule <> 1`, group by candidate `(kind, id)`;
    - in each group, the kept person is the latest `pexp` (nulls last), then the lowest `person`;
    - another person folds when the Global Constraints rule holds against the kept person.
  - When counting `wanted_by` and `shared`, leave the folded people out. The kept person's outcome and reason are then worked out as if it were alone.
  - In `would_fill`, drop `birthday` when the folded memberships' birthdays are not all equal to the kept one's.
  - After the update, a second statement:
    - sets folded people to `outcome = 'folded'`, `reason = 'second_membership'`, `folded_into` = the kept person (keep their `candidates`);
    - appends their numbers to the kept person's `numbers`, without duplicates, the kept person's own numbers first;
    - fills the kept person's `memberships`.
  - Re-create `usawp.people_live` and `coach_usawp_preview` as described in the interfaces.

- [ ] **Step 4: Run `tests/db_test.sql`**
  Expected: `ALL DB TESTS PASSED`, and every earlier `usawp:` check still passes.

- [ ] **Step 5: Commit** (`git add` the migration and `tests/db_test.sql`): "USA Water Polo import: fold two memberships of one person into one card"

### Task 2: Apply fills the newer membership and saves the question

**Files:**
- Modify: `supabase/migrations/20261222040000_usawp_two_memberships.sql`, `tests/db_test.sql`

**Interfaces:**
- Consumes: Task 1's `memberships` and `folded` outcome.
- Produces:
  - `profiles.usaw_choice jsonb` and `teamup.customers.usaw_choice jsonb`;
  - `coach_usawp_apply` result gains `asked` (records given a question);
  - `coach_members` gains a final column `usaw_choice_pending boolean`. Drop and re-create it with its grants, as the earlier migration did.

- [ ] **Step 1: Write the failing checks** (`usawp2:`):
  - `usawp2: Apply fills the newer number, expiry and status, and asks the player`
    - on an account record: `usaw_number` is the newer number;
    - `usaw_choice` holds both memberships, newest first;
    - the result has `asked = 1`.
  - `usawp2: Apply leaves the birthday alone when the two memberships disagree`
    - the record had no birthday and still has none.
  - `usawp2: Apply on a TeamUp record saves the question there`.
  - `usawp2: the roster keeps each membership under its own number with its own birthday and expiry`.
  - `usawp2: a folded person's number is not a conflict`
    - `counts.conflicts = 0`.
  - `usawp2: coach_members reports a player waiting to choose`.
  - `usawp2: a player still cannot write usaw_choice`
    - a direct `update public.profiles set usaw_choice = …` as the player fails with permission denied.

- [ ] **Step 2: Run, see them fail.**

- [ ] **Step 3: Implement** in the migration:
  - Add the columns. Do not grant update on them.
  - Re-create `coach_usawp_apply`. Read each target's `memberships` from `run_people`.
    - When the memberships' birthdays are not all equal to the kept one's, use null in place of `t.pbd`.
    - After a record is written (or found already up to date), set its `usaw_choice` to `memberships` when it is not null, and count it in `asked`.
  - Re-create `coach_members` with the new column.

- [ ] **Step 4: Run `tests/db_test.sql`**, expecting `ALL DB TESTS PASSED`.

- [ ] **Step 5: Commit:** "USA Water Polo import: Apply fills the newer membership and asks the player"

### Task 3: The player's answer, and the question's lifecycle

**Files:**
- Modify: `supabase/migrations/20261222040000_usawp_two_memberships.sql`, `tests/db_test.sql`

**Interfaces:**
- Produces: `public.choose_usawp_membership(p_number text) returns public.profiles`.
  - Security definer, granted to authenticated and revoked from anon.
  - Works only on `auth.uid()`'s own profile.
  - Errors, verbatim:
    - `There is nothing to choose.` when `usaw_choice` is null;
    - `That membership is not one of yours.` when `p_number` is not in it.

- [ ] **Step 1: Write the failing checks** (`usawp2:`):
  - `usawp2: choosing sets the number, expiry, status and birthday from the picked membership and clears the question`.
  - `usawp2: choosing keeps the membership status`
    - `usaw_status` is not cleared by `usawp_clear_status`.
  - `usawp2: choosing remembers same for the pick and not the same for the others, answered by the player`.
  - `usawp2: the next import after a choice does not fold, and fills the picked membership`
    - include the case where the player picked the older number.
  - `usawp2: choosing a number that is not offered fails`
  - `usawp2: choosing with nothing to choose fails`
  - `usawp2: a player cannot choose for someone else` (the function only touches `auth.uid()`).
  - `usawp2: a player typing a different member number clears the question`.
  - `usawp2: a TeamUp person's question moves to their account when they sign up, without resetting confirmed details`
    - set `profile_confirmed_at` first, then link through `teamup.link`.
  - `usawp2: combining two TeamUp records keeps the question`.
  - `usawp2: closing the account clears the question`.
  - `usawp2: choosing writes a usawp_choice log line naming the player, without numbers`.
  - `usawp2: Download my data includes the open question`.
  - Add `choose_usawp_membership` to the existing grants check: authenticated yes, anon no.

- [ ] **Step 2: Run, see them fail.**

- [ ] **Step 3: Implement** in the migration:
  - `choose_usawp_membership`:
    - lock the profile row;
    - set `usaw_number`, `usaw_expires`, `usaw_status` and `birthday` (when the pick has one) from the picked entry, around `set_config('usawp.applying', 'on', true)` / `'off'`;
    - clear `usaw_choice`;
    - replace this profile's answers on all the offered numbers with `same` for the pick and `not_same` for the others (`answered_by = auth.uid()`);
    - log `usawp_choice` with `details` `{"record": profile id}`.
  - Re-create `usawp.clear_status`: when the number changes outside Apply, also clear `usaw_choice`.
  - Re-create `teamup.link`:
    - carry `c.usaw_choice` to the profile when the account has none and ends up with one of the offered numbers or no number;
    - add `usaw_choice` to the keys left out of the "details changed" comparison.
  - Re-create `teamup.merge`: `usaw_choice = coalesce(usaw_choice, d.usaw_choice)`.
  - Re-create `close_account`: add `usaw_choice = null`.
  - Re-create `my_data` only if `my_data_before_credit` doesn't already include the profile's new column. Check this first and note what you found in the report.

- [ ] **Step 4: Run `tests/db_test.sql`**, expecting `ALL DB TESTS PASSED`.

- [ ] **Step 5: Commit:** "USA Water Polo: the player picks their membership"

### Task 4: Coach screens

**Files:**
- Modify:
  - `site/coach-usawp.js` (kept person's card; counts line);
  - `site/coach-members.js` (filter and member-page line);
  - `tests/site/fake-supabase.js`;
  - `tests/site/smoke.cjs`.

**Interfaces:**
- Consumes: preview `j.memberships`, `counts.folded`, `counts.two_memberships`, apply `asked`, and `coach_members.usaw_choice_pending`.

- [ ] **Step 1: Write the failing smoke checks** next to the existing USA Water Polo coach checks.
  - Seed the fake preview with a kept person whose `memberships` has two entries.
  - Check:
    - the card shows the heading `Two USA Water Polo memberships`, each number with its birthday and expiry, and the preview note, word for word;
    - folded people are not listed;
    - the card fits a 320-pixel phone.
  - Members:
    - the `USAWP: player to choose` filter lists only players with `usaw_choice_pending`;
    - the member page shows `USA Water Polo: two memberships, waiting for the player to choose`.
  - Make the fake's rpcs return the new fields. The fake's columns are checked against the real schema, so keep them in step.

- [ ] **Step 2: Run smoke, see the new checks fail**
  Run: `cd tests/site && PGHOST=… node smoke.cjs`

- [ ] **Step 3: Implement** the card (inside the existing review and fill cards, below the export side) and the Members filter and line.

- [ ] **Step 4: Run smoke**, expecting `ALL SITE CHECKS PASSED`.

- [ ] **Step 5: Commit:** "Coach tools: one card for two USA Water Polo memberships; Members shows who has to choose"

### Task 5: The player's question, and docs

**Files:**
- Modify:
  - `site/account.js` (card next to `usawStatusNotice`, with `id: "usaw-choice"`);
  - `site/app.js` (booking-screen pointer, read from `S.me.usaw_choice`; not in `setupTodo`, because it never blocks);
  - `tests/site/fake-supabase.js` (`choose_usawp_membership`);
  - `tests/site/smoke.cjs`;
  - `HANDOFF.md` and `README.md` (USA Water Polo sections).

**Interfaces:**
- Consumes: `profiles.usaw_choice` (already in `S.me`, read with `select("*")`) and `choose_usawp_membership(p_number)`.

- [ ] **Step 1: Write the failing smoke checks** for a player whose fake profile has a two-entry `usaw_choice`:
  - the booking screen shows the pointer word for word, its link goes to `#account`, and booking still works;
  - the Account page card shows the text, one `This one is mine` per membership (with its number, birthday and expiry), and the footnote;
  - tapping one calls `choose_usawp_membership` with that number, shows the toast, and the card is gone afterwards;
  - a player with no `usaw_choice` sees neither the card nor the pointer;
  - both fit a 320-pixel phone;
  - scenario 39's budgets still hold.

- [ ] **Step 2: Run smoke, see them fail.**

- [ ] **Step 3: Implement** the card and the pointer, then update `HANDOFF.md` (rules, where they live, tests) and `README.md` (the Members filter and the player question).

- [ ] **Step 4: Run smoke and `tests/db_test.sql`**, expecting both to pass.

- [ ] **Step 5: Commit:** "USA Water Polo: players with two memberships choose theirs"
