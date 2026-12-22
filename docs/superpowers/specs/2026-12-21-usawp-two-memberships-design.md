# USA Water Polo: one person with two memberships

## Why

USA Water Polo sometimes keeps two memberships for one person. Usually an old one has a birthday a day or two off and
lapsed years ago. The first real export had 5 such people. Each showed up as two review cards ("Someone else in this file
matches the same person"), and James had to sort them out by hand, and would again every month. The player knows which
membership is theirs, so the import should combine the two and ask the player once.

## What James approved

- Two rows in the export that land on the same record, with the same name and birthdays a few days apart, count as one
  person with two memberships, not as two cards.
- Until the player answers, Apply fills in the newer membership's member number, expiry and status. It leaves the
  birthday alone when the two memberships disagree on it.
- The player is asked "USA Water Polo has two memberships for you: which is yours?", with each membership's number,
  birthday and expiry. The question shows on their Account page and is pointed to from the booking screen. It never
  blocks booking. Their answer sets the member number and the birthday, and later imports remember it.
- The question tells them they can ask USA Water Polo to combine the two memberships.
- Coaches see "Waiting for the player to choose" in Members until the player answers.

## Goals, non-goals, anti-goals

- Goal: each month's preview shows one card per duplicated person, and after the player's answer the duplicate stops
  coming back.
- Non-goal: merging duplicates inside the app (two TeamUp records, or a TeamUp record and an account). Combine and the
  sign-up link already do that.
- Non-goal: a coach answering on the player's behalf. Coaches still have "Same person" and "Not the same" on cards.
- Anti-goal: combining two different people. Same-named people with birthdays far apart, or rows with no birthday, stay
  two cards. (One pair in the first export, Kaitlyn and Katie with the same last name and birthday, looked like twins but
  is one person; James chose to combine that shape too, because the player's answer corrects a wrong combine.)
- Anti-goal: blocking a player from booking because USA Water Polo has a duplicate.

## The rule for "the same person"

Two people in one upload are one person with two memberships when all of these hold:

- each has exactly one candidate, and it is the same record; either none of them is matched by a remembered answer
  (rule 1), or all of them are (a coach confirmed a combined card, so both numbers are remembered);
- both have a birthday, and either
  - their full names are the same after the import's usual name normalising and the birthdays are at most 7 days apart,
    or
  - their last names are the same after normalising and the birthdays are exactly the same (a nickname such as Katie
    for Kaitlyn), or
  - their last names are the same, their first names start with the same letter (similar names), and the birthdays are
    at most 7 days apart.

The kept membership is the one with the latest expiry among the people who fold together (no expiry last, then the
earlier row in the file); someone else on the same record, who passes the rule with none of them, is never the kept
one. Its numbers come first, then the others' numbers. More than two memberships fold the same way. A row in the group
that fails the rule against the kept one stays a card of its own, as today.

The folded person's outcome is worked out as one person, by the best match any of its memberships has to the record
(any membership's number, or any membership's name and birthday). A sure match fills in. A name-only match is still a
review card, now one card showing both memberships.

## What changes where

All rules stay in the database (new migration), per CLAUDE.md.

- `usawp.run_people`: a new outcome `folded` for the memberships folded into another person, `folded_into` (the kept
  person), and `memberships` on the kept person (each membership's number, birthday, expiry, status and type, newest
  first). Folded people keep their candidates, so closing an account still clears them from a staged upload.
- Preview: folded people are not listed on their own. They are shown inside the kept person's card, and counted.
- Apply, for a kept person with two or more memberships:
  - fills in as today from the newest membership;
  - leaves the birthday alone when the memberships' birthdays differ;
  - saves the memberships on the record as the open question (`usaw_choice` on `profiles` and on `teamup.customers`).
  The roster keeps every membership under its own number, as today.
- The player's answer, through a new function only they can call for their own account:
  - sets their member number, expiry and status from the membership they picked, and their birthday from it when it has
    one;
  - remembers "same" for the picked number and "not the same" for the others, so the next import doesn't fold them;
  - clears the question and writes a log line.
- The question goes when:
  - the player types a different member number themselves (they have chosen);
  - their account closes.
  It moves with the record when a TeamUp person signs up (the sign-up link) and when two TeamUp records are combined.
  A linked TeamUp record never keeps a question, since the player only sees the account's: signing up and combining
  move it to the account (which has no question, and holds one of its numbers or none) or drop it, and Apply puts none
  on a TeamUp record linked since the upload. The next import asks on the account if the two memberships are still
  there and Apply reaches the account (one holding a different valid number only after a coach confirms its card).
- `coach_members` reports whether a player has an open question, and how many memberships it offers
  (`usaw_choice_count`). Members gets a filter, "USAWP: player to choose", and a line on the player's page.
- With three or more memberships, the player's card, the booking-screen pointer, the preview card and the member page
  give the count as a word ("three memberships"); with two they read as approved.

## Calls left to the builder

- Exact wording of the player's card, the booking-screen pointer and the preview card, in the app's existing voice.
- Whether the open question is a jsonb column or separate columns, as long as the player can read their own and cannot
  write it directly.
