# Architecture

How SF Tsunami's signup app fits together, where each kind of rule lives, and how a booking and a payment move through
it. For the tables see [data-model.md](data-model.md); for every state a booking or payment can be in see
[booking-state-transitions.md](booking-state-transitions.md) and
[payment-state-transitions.md](payment-state-transitions.md). Why it is built this way is in
[decisions/](decisions/).

## The pieces

```mermaid
flowchart LR
  P[Player or coach<br/>browser / installed app] -->|supabase-js: sign-in, RPC calls| DB
  P -->|fetch| EF
  subgraph Supabase [Supabase, Free plan]
    DB[(Postgres<br/>tables, row policies,<br/>every business rule)]
    EF[Edge Functions<br/>create-checkout, stripe-webhook,<br/>cancel-signup, refund-payment, ...]
    CRON[pg_cron jobs]
    AUTH[Auth<br/>email + password,<br/>coach two-step]
  end
  EF -->|Checkout, refunds, portal| ST[Stripe]
  ST -->|signed webhooks| EF
  EF -->|RPC with service role| DB
  CRON -->|pg_net| EF
  EF -->|SMTP| GM[Club Gmail]
  EF -->|Web Push| PH[Phones]
  AUTH -->|sign-up and reset codes| GM
  GH[GitHub Actions] -->|publish site/| CF[Cloudflare Pages<br/>app.tsunamipolo.org]
  CF --> P
```

| Piece | Where | Job |
|---|---|---|
| Site | `site/` | A static app (no build step) that calls database functions and Edge Functions. It shows what the database says and decides nothing that matters. |
| Database | `supabase/migrations/`, current state in `supabase/schema.sql` | Tables, row-level security and every business rule as a database function. |
| Edge Functions | `supabase/functions/` | Talk to Stripe, Gmail and phones. They pass facts to database functions and do what those functions answer. |
| Scheduled jobs | `pg_cron` in the database | Release unpaid holds, send email and phone alerts, retry refunds, send reminders, check money against Stripe nightly, and tell admins when something stops working. |
| Stripe | test mode until James says otherwise | Checkout pages, subscriptions, refunds, the billing portal. Stripe is the record of whether money moved. |
| CI | `.github/workflows/` | Tests on every pull request; publishes `site/` after a merge, only if production has every migration and function; takes migrations and functions to staging and then production after a merge (`deploy.yml`, `staging.yml`); opens an issue when the app is down, seen from outside (`alerts.yml`). |

## Where each kind of rule lives

| To change... | Change this | And this test |
|---|---|---|
| Who can book, capacity, holds, the waitlist, membership limits | A new migration replacing the function (`claim_spot`, `promote_waitlist`, ...) | `tests/db_test.sql` |
| Refund amounts and windows (2 hours, late cancels, events with no refunds) | The numbers: `settings` (`full_refund_hours`, ...) through Club tools → Setup. The rule: a new migration replacing `cancellation_quote_for` / `cancel_signup_db` | `tests/db_test.sql`, then the generated sequences in `tests/functions/booking_sequences_test.ts` |
| What a Stripe message does | The database function the webhook calls (`confirm_paid`, `apply_subscription`, `record_refund_failed`, ...) | `tests/db_test.sql` and `tests/functions/webhook_test.ts` |
| Which Stripe messages are handled, or what is sent to Stripe | `supabase/functions/stripe-webhook/handler.ts`, `create-checkout`, `_shared/` | `tests/functions/` |
| Who may call a function | Its `grant` in the migration, and its line in `tests/callable_functions.txt` | `tests/callable_functions_test.sql` |
| Wording, layout, screens | `site/` | `tests/site/smoke.cjs` |

The rule of thumb: if getting it wrong could cost someone a spot or money, it belongs in the database, where every screen,
script and Stripe message goes through the same check. Migrations are never edited once applied; a change is a new
migration, then `scripts/schema_snapshot.sh` refreshes `supabase/schema.sql` so the current rule can be read in one
place.

## How a booking moves

1. The player taps **Field** or **Goalies**. The site calls `claim_spot(practice, role)`.
2. The database checks everything at once, under a lock on the practice: signups open, not blocked, profile and
   agreements done, nothing owed, the pause switch off, a free spot. It answers one of:
   - `confirmed`: a membership, Complimentary tier, credit or $0 practice covers it. Done.
   - `pending`: the spot is held for 35 minutes and the player goes to Checkout (next section).
   - `waitlist`: their place in line.
3. When a spot opens, `promote_waitlist` either signs the next covered member up automatically (more than 3 hours
   before the start) or offers the spot to the next person for 30 minutes (15 in the last 3 hours), with an email and a
   phone alert. In the last 30 minutes it tells everyone waiting, and `claim_open_spot` gives it to the first to claim it.
4. `expire_holds` runs every minute and releases holds nobody paid for, which moves the waitlist again.
5. Canceling goes through the `cancel-signup` function. The database cancels and saves the refund owed in one step;
   then the function asks Stripe for it. If Stripe can't be reached, the hourly `refund-retry` job sends the rest, and
   never twice.

## How a payment moves

1. `create-checkout` asks the database what this checkout is for and how much (`reserve_booking_checkout` and its
   siblings for memberships, packs and tournaments), then opens a Stripe Checkout page with that amount and an idempotency key.
2. The player pays on Stripe's page and comes back to the site, which shows "confirming" until the database says
   otherwise. The return page is never trusted as proof of payment.
3. Stripe sends a signed message to `stripe-webhook`. It checks the signature, then calls the matching database
   function: `confirm_paid` for a practice, `apply_subscription` / `record_membership_once` for memberships,
   `record_refund` / `record_refund_failed` for refunds.
4. The database decides. A payment for a spot that is gone, a closed practice or a canceled booking is refused, and
   the webhook returns the money in full. Every payment row is unique on its Stripe id, so a repeated message changes
   nothing.
5. Each night `money-check` compares the day's payments and refunds with Stripe and lists any difference under
   Club tools → Reports → Problems.

## Email and phone alerts

Database functions never send anything themselves. They add a row to `email_outbox` (or the push queue) inside the
same transaction as the change, so a message goes out only if the change happened. Every minute, `email-send` and
`push-alerts` pick up waiting rows and send them through the club Gmail account and Web Push. The outbox drops anything
older than 2 days and sends at most 400 emails a day.

## Who can do what

- **Signed-out visitors** see the sign-in page, the new player guide, Safety, the section for trans and nonbinary players
  in Train at home, and a visitor's letter if they have its link. `OPEN_TO` in `site/app-state.js` is the one list of who
  can open what; every other page asks them to sign in, then opens. In the database they can read no table and call three
  functions: `report_app_error`, which only adds an error report, up to a daily limit, `ask_for_help`, which only adds a
  request for help, up to a daily limit, and `visitor_letter`, which returns one letter to whoever has its random link.
- **Players** read and change their own rows. Row policies limit reads; changes go through functions that check
  `auth.uid()`.
- **Coaches and admins** need two-step sign-in in every session; `is_coach()` and `is_admin()` check it in the
  database, not only in the page.
- **Edge Functions** use the service role, and only for calls the database has granted to `service_role`.

Every function players or visitors can call is listed, with the check it makes, in `tests/callable_functions.txt`.

## Promises and state diagrams

- [invariants.md](invariants.md): the promises the system keeps (never over capacity, a payment recorded once, a
  refund never more than paid, credit that adds up), each linked to the checks that prove it.
- [flows.md](flows.md): booking, refund and membership step by step, and what happens when a message is lost, late
  or sent twice, each case linked to the code and the check that handle it.
- [threat-model.md](threat-model.md): what is worth protecting, who might go after it, the trust boundaries, and how
  each risk is handled or why it is accepted.
- State diagrams: [bookings](booking-state-transitions.md#diagram), [payments, packs, renewals and coach
  charges](payment-state-transitions.md#status-diagrams), and [uploads](coach-tools.md#upload-statuses). Each
  diagram's states are checked against the database, and the booking diagram's moves against what the generated
  sequences actually do.

## Rules the tests enforce

Each rule below fails CI if a change breaks it. Each check was also run against a deliberate break, to show it
catches one.

| Rule | Why | Enforced by |
|---|---|---|
| The site writes tables directly only for the staff settings Club tools edit (invites, plans, cohorts, practices, settings, tiers, venues). Bookings, payments, credit and memberships go through database functions. | Rules live in the database ([0001](decisions/0001-rules-in-the-database.md), [0002](decisions/0002-functions-not-row-policies.md)). | `tests/functions/architecture_test.ts` |
| Edge Functions write one table directly: the Stripe customer id on a profile. Every money change is a database function. | Each Stripe message is recorded once, by the database ([0004](decisions/0004-each-stripe-message-once.md)). | `tests/functions/architecture_test.ts` |
| Table names in the site and functions are literals. | Otherwise the two rules above couldn't see a write. | `tests/functions/architecture_test.ts` |
| The site's modules import each other without a cycle. | Each screen's code can be read, and loaded, on its own. | `tests/functions/architecture_test.ts` |
| The feature switches are the same in the database, the site and the Features panel. | Every switch an admin sees does something, and the screens agree with the database. | `tests/functions/architecture_test.ts` |
| No Stripe secret, restricted or webhook key is in the code, tests, scripts or docs. | The repository is public. | `tests/functions/architecture_test.ts` |
| The only write policies are a player's own profile and the staff settings, and each staff one needs a coach or an admin. | Players change data only through functions that check `auth.uid()`. | `tests/db_test.sql`, architecture rules |
| Every table visitors or players can reach has row level security on. | A table without it would be readable by anyone signed in. | `tests/db_test.sql`, architecture rules |
| Every full-rights (`security definer`) function pins its `search_path`. | Otherwise an object planted in another schema could take the place of the one the function meant. | `tests/db_test.sql`, architecture rules |
| Visitors and players hold no TRUNCATE, TRIGGER or REFERENCES on any table, now or on new tables. | TRUNCATE isn't covered by row level security, and nobody needs these. | `tests/db_test.sql`, architecture rules |
| Every function players or visitors can call is listed, with the check it makes. | A new one can't go out unread. | `tests/callable_functions_test.sql` |
| Every foreign key has an index. | Deletes and joins on a busy night stay fast. | `tests/db_test.sql`, fkidx checks |
| Every status a record can have is drawn, and every booking status change is drawn and happens. | The diagrams are the behaviour, not a picture of it. | `tests/functions/state_diagrams_test.ts`, `booking_sequences_test.ts` |
| Every check that `invariants.md`, `flows.md` and `threat-model.md` cite still exists; every risk is proved or accepted. | Those pages can't point at a removed test. | `tests/functions/invariants_doc_test.ts` |
| The site never turns a string into HTML or code. | A name or note a member typed can't become script. | `tests/functions/architecture_test.ts` |
| Every database call from an Edge Function names a function that exists, with exactly its arguments. | Renaming a database function or argument breaks the build, not production. | `deno task check`, with `tests/functions/db_types_test.ts` keeping the types current |

## Running and testing

Setting up a computer and making a change are in the [maintainer guide](maintainer-guide.md), every test command is in
[testing.md](testing.md), and secrets are in [deployment.md](deployment.md#keys-and-what-uses-them).
