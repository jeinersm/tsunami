# USA Water Polo import: design

Date: 2026-12-21. Asked for by James.

## Intent

Many players have no USA Water Polo member number or expiry date on file, and some have no pronouns or birthday. The
club can download a "membership status" export from USA Water Polo with these details for everyone who has ever been
on the club's roster. James wants a Coach tools import that fills the missing details from that export, and that can
be run again each month to keep expiry dates current. Uncertain matches are checked by hand by whoever runs the
import, in the app. Afterwards James will use it on the export already downloaded.

Why: the app warns a player when their USA Water Polo membership expires before a practice, and a player can't book
until their profile is complete (member number and expiry are required). Today most records are blank, so this
warning can't work and players have to fill in the details by hand.

## Goals

- In Coach tools, upload the USA Water Polo export and see what it would change before anything changes.
- Fill in member number, expiry date, pronouns and birthday where they are missing, for player accounts and for
  people from the TeamUp import who don't have an account yet.
- Keep expiry dates current: each import moves an expiry date later when USA Water Polo shows a renewal.
- Let the person running the import confirm or reject each uncertain match, see both sides' details next to each
  other, and have those answers remembered, so next month only people new to the export need checking.
- Be safe to run monthly: running the same export again changes nothing.

## Non-goals

- **Gender is never filled from the export.** USA Water Polo may only offer Male/Female, and James doesn't want to
  offend anyone who was made to choose one. The export's gender column is ignored (not even stored).
- No emails or messages to players about the import.
- No changes to the booking rules. The expiry warning stays a warning, never a block (it gains a status case, below).
- No automatic download from USA Water Polo; someone downloads the CSV and uploads it.
- No reporting beyond the import preview's list of people needing action. Anything more could come later from the
  stored roster.

## Anti-goals (failure even if it works)

- Overwriting something a player entered themselves with older or different data, apart from the cases listed under
  Fill rules.
- Applying a match the database isn't sure of without a person confirming it.
- Asking the same question again every month.
- Making every player re-confirm their profile each month because their expiry date moved.

## Constraints

- All matching and fill rules live in the database (CLAUDE.md), as Postgres functions called from the site. The
  browser only parses the CSV and shows what the database returns. Extend `tests/db_test.sql`.
- Only admins (`is_coach()`, which means admin since 024) can run it.
- Player data stays in the Supabase database, never in the repo, fixtures or logs. Tests use made-up people.
- Changes go through `activity_log` like other coach actions.
- The site's existing CSV parser in `site/coach-teamup.js` (`parseCsv`) handles quoted fields; reuse it (move it to
  `view-helpers.js` or a small shared module).

## The export

Columns, as downloaded (`membership_status-<timestamp>.csv`): First Name, Last Name, Date of Birth (MM/DD/YYYY),
Gender, Gender Pronouns, Individual Membership Status, Individual Membership Exp Date (MM/DD/YYYY), Individual
Membership Memb. No., Individual Membership Membership Type, Individual Membership Primary Club.

The 2026-12-21 export has 550 rows. Status is mostly Lapsed (436), then Current (67), Action Required (22), blank (22),
Invalid (2), Unpaid (1). About 24 rows have no member number and no expiry. Pronouns appear on 21 rows, in USA Water
Polo's long form ("He/him/his/himself", "She/her/hers/herself", "They/them/theirs/themselves",
"Ze/Hir/Zir/Hirs/Zirs/Hirself/Zirself"). A few people appear twice with two different member numbers.

Refuse a file that lacks First Name, Last Name, Date of Birth, the member number or the expiry column, and say which
column is missing. Ignore extra columns. Ignore the Gender column entirely.

## Who it matches against

- **Player accounts** (`public.profiles`): first_name, last_name, birthday, usaw_number, usaw_expires, pronouns.
- **TeamUp people without an account** (`teamup.customers` with `linked_user` null): name, other_names, birthday,
  usaw_number, pronouns. A TeamUp person who is linked to an account is matched as that account, never separately.

When a TeamUp person later signs up and gets linked, `teamup.link` already copies empty profile fields from the TeamUp
record. Add `usaw_expires` to `teamup.customers` and to that copy (taking the later of the two dates), so an expiry
filled now isn't lost at sign-up.

Today: 3 player accounts and about 470 TeamUp people.

## Matching

Names compare with `teamup.norm_name` (lower case, spaces collapsed), including TeamUp `other_names`. For each export
person (after duplicates are folded, see below), find candidates in this order and stop at the first rule that finds
exactly one:

| Rule | Result |
|------|--------|
| A remembered confirmation for this member number | Sure: apply |
| Same member number on the record | Sure: apply |
| Same full name and same birthday | Sure: apply, unless the record has a different valid member number (then review) |
| Same last name and birthday, different first name | Review ("first name differs") |
| Same full name, the record has no birthday | Review ("name only") |
| Same full name, different birthday | Review ("birthday differs") |
| More than one candidate under a rule | Review, listing every candidate |
| No candidate | No match: stored, nothing applied |

A remembered rejection (this member number is not that person) removes that candidate before the rules run.

Dry run against the 2026-12-21 export, TeamUp records only: 14 by member number, 150 by name and birthday, 22 first
name differs, 67 name only, 10 birthday differs, 287 no match.

**Duplicates in the export:** rows with the same normalized name and birthday, but different member numbers, are one
person. Keep the row with the latest expiry, and remember the other numbers as theirs (so a record holding the older
number still matches).

**A person's numbers:** an export person has one or more member numbers (their own, plus any folded in from
duplicates). Remembered answers are keyed on the record (account or TeamUp person) and that set of numbers: a
confirmation made through any of the numbers counts for all of them, and for a number the person gets later if a
future export folds it in.

**Rows with no member number** (about 24 today): skipped entirely, shown only as a count ("No member number: 24").
They have no expiry and can't be remembered, so matching them would only bring back the same cards each month.

**One record matched by two export people:** treat both as review, so the admin picks.

## Fill rules

For a sure or confirmed match, on the account (or the TeamUp record if there's no account):

- **Member number:** fill if empty or not 6 or 7 digits. If the record holds one of the person's other numbers (a
  folded duplicate), replace it with the kept row's number. If the record has a valid number that isn't one of the
  person's:
  - before anyone has confirmed the match, the match goes to review, and confirming it there replaces the number;
  - after a confirmation (the player typed a different number since), leave the number and the expiry alone, and list
    the person under "Nothing to change (number differs)" in the preview, with no card. This avoids asking again
    each month.
- **Expiry date:** fill if empty; replace if the export's date is later. Never move it earlier (the player may have
  renewed after the export was downloaded).
- **Birthday:** fill if empty. Never overwrite.
- **Pronouns:** fill if empty, mapped to the app's options: he/him, she/her, they/them, ze/zir. Leave anything else
  alone.
- **Membership status:** always set from the export (Current, Lapsed, Action Required, Unpaid, Invalid, or blank),
  with the date of the import it came from. Every status fills the expiry date the same way; status doesn't limit
  what gets filled (James, 2026-12-21).
- **Gender:** never touched.

## Prompting players whose membership needs action

James wants players whose status is **Action Required, Unpaid or Invalid** told to sort it out. Lapsed is already
covered by the expiry warning; Current and blank say nothing.

- **Account page:** a notice at the top, for example: "USA Water Polo shows your membership as Action Required (as of
  Dec 21, 2026). Sign in at USA Water Polo to finish it so you're covered at practice."
- **Booking:** the same sentence as a warning on the practice, like the expiry warning (never a block). Coaches see
  it in the same places they see the expiry warning today (`coach_usaw_warnings`).
- **When it goes away:** at the next import that shows another status, or when the player changes their member
  number (the status belonged to the old number, so it's cleared).
- **Coaches:** the status and its date show next to the member number in Members, and the import preview lists
  everyone with one of these statuses.

**Profile confirmation:** the app asks players to confirm details filled in from TeamUp before they next book
(`profile_confirmed_at = null`). The import never resets it, because USA Water Polo's details are the player's own and
otherwise every monthly expiry update would block bookings. (Our call; see "Calls made".)

## Remembered answers

- **Confirmed:** member number belongs to this account or TeamUp person. Next month it matches as "remembered
  confirmation". When a TeamUp person later links to an account, the confirmation carries to the account.
- **Rejected:** member number is not this account or TeamUp person. That pairing is never offered again.
- An admin can undo either answer from the import screen. Undoing doesn't change data already filled in.
- Closed accounts are never matched (closing an account blanks these fields; the import must not fill them back).
- Closing an account deletes the remembered answers for that account (James, 2026-12-21). The stored roster rows stay:
  they mirror the roster USA Water Polo sends the club each month. Add this to `close_account`; the answers also
  appear in that player's "Download my data" (`my_data`) while the account is open.

## The TeamUp import

When a TeamUp re-import updates an existing person, TeamUp's value currently wins for member number and pronouns
(`031_teamup_new_exports.sql`). Change it to keep a valid member number already on the record and keep pronouns
already on the record, so a later TeamUp upload can't put an older number back over one from USA Water Polo. This is
our call: it's harmless whether or not TeamUp is imported again.

## The stored roster

Keep the latest row for each member number (name, birthday, status, expiry, membership type, pronouns, first and
last seen import), never gender. Each import adds or updates rows; rows absent from a later export stay (an export
may be partial). A player who creates an account later is picked up by the next import.

## The flow in Coach tools

A new **USA Water Polo** tab (beside TeamUp; same tab pattern in `site/app.js` `COACH_TABS`):

```
USA Water Polo
Last import: Dec 21, 2026 by James · 550 rows · 164 filled · 99 checked

[ Choose the export (CSV) ]

Preview of membership_status-2026-12-21.csv
  Will fill in (164)            ▸ list: who, and what changes (number / expiry / pronouns / birthday)
  Needs your check (99)         ▸ one card each, below
  Nothing to change (0)
  No match (287)                ▸ list, collapsed

  Card: "First name differs"
    USA Water Polo: Chris Example · born Jul 8, 1992 · #123456 · expires Jan 24, 2027
    TeamUp: Christopher Example · born Jul 8, 1992 · no number
    Would fill: number, expiry
    ( Same person )  ( Not the same )  ( Decide later )

[ Apply ]   Applies "Will fill in" plus every card marked "Same person".
```

- Uploading stages the import; nothing changes until Apply.
- Answers on cards are saved as they're clicked, so closing the page doesn't lose them. "Decide later" leaves the
  card for the next import.
- Apply writes everything in one transaction and shows a summary. A staged import is applied at most once.
- A staged import older than a day, or one superseded by a newer upload, can't be applied (the data may have
  changed); upload again.

## Approaches considered

1. **Coach tools upload, matching in the database** (chosen by James). Admins run it themselves monthly; rules live
   in SQL as the project requires; follows the TeamUp import's pattern.
2. A script someone technical runs monthly. Quicker to build, but needs that person every month and the review
   happens outside the app.
3. An import step that emails coaches a review list. An extra step and email for review that already happens in
   Coach tools.

## Calls made (not discussed with James)

- Pronouns are filled when missing: players choose them in USA Water Polo, unlike gender. (Told James; no objection
  so far.)
- Birthday is filled when missing (mentioned to James in the dry run; no objection).
- The import never resets profile confirmation.
- A record's different valid member number sends the match to review instead of overwriting.
- Roster rows are kept, never deleted, and store no gender.
- Staged imports expire after a day.
- Remembered answers cover all of a person's member numbers; a confirmed person whose player has typed a different
  number since is left alone, not asked again.
- Export rows with no member number are skipped.
- Closed accounts are never matched.
- The TeamUp re-import no longer overwrites a valid member number or pronouns already on a record.

## What's left to the builder

- Table and function names; whether staging reuses a run/chunk shape like `teamup.import_runs` (550 rows fit in one
  call, so chunking isn't needed).
- The exact card layout and copy, in the existing Coach tools style.
- Tests: `tests/db_test.sql` for every matching rule, fill rule, remembered answer, duplicate folding, idempotent
  re-import and the link carry-over; `tests/site/smoke.cjs` for the tab, preview, cards and Apply.
