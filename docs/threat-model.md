# Threat model

What is worth protecting, who might go after it, where the trust boundaries are, and how each risk is handled. Each
handled risk names a check that proves it, written as `file` › "check name"; `tests/functions/invariants_doc_test.ts`
fails if a named check no longer exists. Risks the club has chosen to accept say so.

## What is worth protecting

- **Money:** payments, refunds, account credit and session credit.
- **Member data:** names, emails, phone numbers, birthdays, emergency contacts, USA Water Polo numbers, attendance.
- **Coach and admin powers:** refunds, charging a saved card, marking paid, editing anyone's bookings and credit.
- **The club's email sender:** one Gmail account sends every sign-in, reset and member email
  ([decision 0005](decisions/0005-gmail-sender.md)).
- **Practice nights:** players need to book, pay and check in during the hour before a session.

## Who might go after it

- **A signed-out visitor**, or a bot, anywhere on the internet.
- **A signed-in player** who calls the API directly with their own sign-in, skipping the site. The site is not a
  trust boundary: anything it can call, a player can call with any arguments.
- **Someone with a coach's or an admin's password.**
- **Someone pretending to be Stripe**, sending forged payment messages to the webhook.
- **A compromised dependency** in CI or in the site's bundled library.
- **Mistakes:** ours, in a future change.

## Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted["Untrusted: the internet"]
    B[Browser or any client<br/>publishable key + sign-in]
    X[Anyone posting to the webhook]
  end
  subgraph Supabase
    API[API and Auth<br/>row level security, two-step for staff]
    DB[(Database<br/>functions decide every rule)]
    F[Edge Functions<br/>service role]
  end
  S[Stripe]
  G[Gmail]
  B -->|reads its own rows, calls listed functions| API --> DB
  B -->|signed-in calls| F
  X -->|must carry Stripe's signature| F
  F -->|service_role grants only| DB
  F <-->|secret key, idempotency keys| S
  F -->|app password| G
```

Every rule is decided inside the database, past the last boundary a player can reach. The Edge Functions hold the
service role and the Stripe and Gmail secrets; players never see those.

## Risks and how they are handled

| Risk | How it is handled | Proved by |
|---|---|---|
| A player calls the API to book past capacity, skip paying or change someone else's booking. | Bookings, payments and credit change only through database functions that check `auth.uid()` and the rules. | `tests/db_test.sql` › "rule: the only write policies are a player"; `tests/functions/booking_sequences_test.ts` › "1. Never more players than spots" |
| A new database function goes out callable by players without a check. | Every function players or visitors can call is listed with its check, and CI fails on an unlisted one. | `tests/callable_functions_test.sql` › "callable_functions.txt" |
| A player reads another member's details or credit. | Row level security on every reachable table; the roster shows first name and last initial. | `tests/db_test.sql` › "rule: every table visitors or players can reach has row level security on"; `tests/db_test.sql` › "a player still reads only their own credit" |
| Someone makes an account to find out who is on the team. | `practice_roster`, `tournament_rosters` and `club_events_feed` leave out names the club's "Who sees names" setting keeps from the caller, who gets counts instead. It starts with players who have been to a practice. Past rosters are closed to players. | `tests/db_test.sql` › "roster names: a new account sees only itself, with its true place in line"; `tests/db_test.sql` › "roster names: a practice that is over shows a player only their own name" |
| Someone makes an account to get around the rule for new accounts, or clears themselves. | `join_problem()` and `tournament_join_problem()` check the club's setting on every booking; only an admin with two-step sign-in can clear an account. | `tests/db_test.sql` › "new accounts: a player cannot clear themselves"; `tests/db_test.sql` › "new accounts: booking a Tuesday is refused by the database" |
| A signed-out visitor reads the roster. | Visitors can call six functions: one returns counts only, one the TeamUp address while practice signups are there, one a visitor's letter to whoever has its link, one what a coach has read (not who), one only adds an error report, and one only adds a request for help. The roster views refuse them. | `tests/db_test.sql` › "rule: signed-out visitors can run six functions"; `tests/db_test.sql` › "signed-out visitors cannot read the roster or the counts views" |
| Someone floods the error reports, or an error message carries a member's details. | The database sets separate 24-hour quotas for signed-in users (200 errors and 50 notes) and visitors (40 errors and 10 notes). It counts signed-in hits separately for alerts, limits text, strips personal details from errors, and stores no account identity. | `tests/db_test.sql` › "errors: an unauthenticated flood stops at 40 new ones in a day"; `tests/db_test.sql` › "errors: quoted text, emails, phone numbers, ids and keys are taken out" |
| Someone floods Get help, or reads what a player wrote there. | 20 requests a day from everyone signed out together and 10 from one player, then an email address instead. Alerts go out at most every 5 minutes, and say no names and nothing anyone wrote. Only an admin with two-step sign-in can read a case. | `tests/db_test.sql` › "help: twenty a day from people who are signed out"; `tests/db_test.sql` › "help: a player can''t read the cases"; `tests/db_test.sql` › "problem: ...that names nobody and repeats nothing they wrote" |
| A player's details reach Claude with a problem, or a player's message gives Claude orders. | Off by default, and needs an address and key in Vault; only Anthropic's address is accepted. The text leaves out the account, name and contact details, and admins can read exactly what was sent. Claude has no access to the database or Stripe, so it can only advise. Someone else's name or a health detail a player typed can still be in it ([claude-cases.md](claude-cases.md)). | `tests/db_test.sql` › "claude: no name, email, phone number, contact or account id"; `tests/db_test.sql` › "claude: ...or to any other company"; `tests/db_test.sql` › "claude: an admin sees the exact words and that it failed" |
| A player makes themselves a coach. | The role column isn't one a player can update. | `tests/db_test.sql` › "player cannot make themselves coach"; `tests/functions/claims_test.ts` › "a player is never an admin, with or without two-step sign-in" |
| Someone steals a coach's or admin's password. | Coach and admin powers need two-step sign-in in that session, checked in the database. | `tests/db_test.sql` › "an admin without two-step reads no one"; `tests/functions/claims_test.ts` › "a malformed token counts as no two-step sign-in" |
| Weak or leaked member passwords. | At least 10 characters with lowercase, uppercase and a number (Supabase enforces this too); leaked passwords refused ([0008](decisions/0008-leaked-password-check-in-site.md)). | `tests/functions/site_password_test.ts` › "a leaked password is refused, and only the first 5 characters of its hash leave the browser" |
| Someone forges a Stripe payment message. | The webhook checks Stripe's signature before anything else. | `tests/functions/webhook_test.ts` › "a forged or wrongly signed event is rejected and changes nothing" |
| A real Stripe message is replayed. | Each one is recorded once, by its id. | `tests/functions/webhook_test.ts` › "a retried webhook is idempotent" |
| Checkout sends the player back to someone else's site. | Return links are only ever the club's own site. | `tests/functions/return_url_test.ts` › "anything else falls back to SITE_URL" |
| A member's name or note carries script into a coach's screen. | The site sets text, never markup, everywhere. | `tests/functions/architecture_test.ts` › "rule: the site never turns a string into HTML or code" |
| An account nobody has approved reads the schedule or books. | `check_door()` runs before every API request and lets it reach only a short list; booking and paying check the door too. | `tests/db_test.sql` › "door: someone waiting can't read or book anything of the club's" |
| A full-rights function is tricked into using a planted object. | Every one pins its `search_path`. | `tests/db_test.sql` › "rule: every full-rights (security definer) function pins its search_path" |
| A future path lets a player empty a table. | Visitors and players hold no TRUNCATE (which skips row level security), TRIGGER or REFERENCES ([0010](decisions/0010-design-rules-as-tests.md)). | `tests/db_test.sql` › "rule: signed-out visitors and players hold no TRUNCATE, TRIGGER or REFERENCES on any table" |
| A Stripe key is committed to the public repository. | Keys live in Supabase secrets; CI scans for key-shaped strings. | `tests/functions/architecture_test.ts` › "rule: no Stripe secret, restricted or webhook key" |
| A CI action is swapped for a malicious version. | Every action is pinned to a commit, and Dependabot proposes updates. | `tests/check_actions_pinned.py` › "Every action is pinned to a commit SHA." |
| The database is lost or corrupted. | Nightly encrypted backups, and a restore rehearsed in CI on a synthetic copy ([backups.md](backups.md)). | `.github/workflows/backup-restore.yml` › "Rehearse with an encrypted synthetic fixture" |
| A bot floods sign-up or password-reset emails. | Accepted risk for now ([0009](decisions/0009-no-captcha-yet.md)): Supabase's per-address limits and the email rate limit cap it. Revisit if the logs show a burst. | — |
| Production is also where testers try things. | Accepted risk until staging takes the testers. Test data is cleared at go-live by `clear_test_mode_data`. | — |
| One person knows how it all works. | Accepted risk until a second maintainer sets up from the README alone. | — |
| Someone creates an account to read club plays before attending a practice. | `plays` and `practice_plays` have no direct read access; `my_plays`, `play_details` and `past_practice_plans` require a completed practice or staff two-step sign-in. | `tests/db_test.sql` › "plays: booked for a first practice, and been to a party, is not enough, and says nothing else"; `tests/db_test.sql` › "plays: nobody reads the table directly"; `tests/db_test.sql` › "plan: someone booked for their first practice sees the sets and focus, and no plays" |
| A player reads another player's skill statuses or private coach notes. | `player_skill_status` and `player_skill_notes` are deny-by-default; `my_skills` scopes to `auth.uid()` and coach RPCs require two-step sign-in. | `tests/db_test.sql` › "skills: another player sees none of player 1''s notes or statuses"; `tests/db_test.sql` › "skills: nobody reads player_skill_notes directly" |
| A player reads an unpublished tournament team, or changes someone else's spot. | `tournament_players` is deny-by-default; `tournament_calendar` and `tournament_rosters` leave teams out until published, `answer_tournament` acts on `auth.uid()`, and coach RPCs require two-step sign-in. | `tests/db_test.sql` › "teams: a player can''t read an unpublished team"; `tests/db_test.sql` › "rosters: players can''t give spots" |
| A player without a tournament spot is charged, or picks their own price. | `start_tournament_payment` sets the price and is callable only by the server; `reserve_booking_checkout` checks both again; losing a spot closes the Stripe page, and money that still arrives is refunded. | `tests/db_test.sql` › "tournament pay: the waitlist can''t pay"; `tests/db_test.sql` › "tournament pay: checkout refuses another price" |
| Someone gets hold of a player's private calendar link, or guesses one. | The key is 244 random bits. The link shows only what its owner signed up for, when and where, never other people, payments or notes. The owner can replace it or turn it off, and closing the account ends it. Supabase's request logs and the player's calendar company see the address, as with any calendar link. | `tests/db_test.sql` › "calendar link: a new link stops the old one, and nobody else''s"; `tests/db_test.sql` › "calendar link: no price, payment, note or person in it" |

## What this doesn't cover

- **Stripe, Supabase, Gmail, Cloudflare and GitHub themselves.** We rely on their security, and on two-step sign-in
  for the club's accounts on each.
- **A player's own device or email account.** If someone has a member's email, they can reset that member's password.
- **Denial of service** beyond what Supabase and Cloudflare absorb on their own.
