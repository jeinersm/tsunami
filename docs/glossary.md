# Glossary

Words you will meet in the app and the code, and where to look for more. When a word differs between the screen and the
code, both are given.

## The club

| Word | What it means |
|---|---|
| Admin | A person who can do everything in Club tools, including money. `role = 'admin'`, checked by `is_admin()` |
| PDC, PDC member | The Player Development Committee, the people who help with practices. The board runs the club; the PDC has no say over money or accounts. In the app, a PDC member can see rosters, check people in, make teams, plan practices and run tournaments, but not see payments or change settings. `role = 'coach'` |
| Staff | PDC members and admins together, checked by `is_staff()` |
| **"Coach" in the code** | Tsunami has no coaches, and no screen uses the word for a person. In the code it often means admin. There was only one staff role at first, called coach. So `is_coach()` is true **only for admins**, and many functions named `coach_...` are for admins. Use `is_staff()` when PDC members should be let in, and read a function's check, not its name |
| Two-step | The code from an authenticator app. PDC members and admins need it every time they sign in. The code calls it `aal2` |
| Bootcamp | A series of practices with its own price, often sold as a pack |
| Olympic Club | Practices at the Olympic Club's pool. No paid membership covers them |
| Event | Something with a spot and a price that isn't a practice. Not the same as a **club event** (a social, trip or fundraiser), which people say they are going to |
| Cohort | A group of players who train together. The database calls them A, B and C |
| Tier | A label an admin gives players to decide who can sign up, or sign up early. It never changes a price |
| Cap number | The number on a player's cap at a tournament. Players rank three favorites |
| IGLA | The LGBTQ+ aquatics association whose championship the team plays in |
| WTNB | Women, trans and nonbinary: a tournament division |
| USAWP, USAW | USA Water Polo, the national governing body. Players need a membership number, and coaches import the club's list from it |
| TeamUp | The booking service the club used before. Its history was imported, and lives in the `teamup` part of the database |

## Booking

| Word | What it means |
|---|---|
| Practice | One session on the calendar, a row in `practices`. Events, bootcamps and Olympic Club days are rows there too. `kind` says which |
| Signup | One person's place on one practice, in any state. A row in `signups` |
| Hold, `pending` | A spot kept for 35 minutes while someone pays |
| `confirmed` | The spot is theirs |
| `waitlist` | They are in line for a spot |
| `cancelled` | They, a coach or an unpaid hold gave the spot up. The database spells it with two L's. The screen says "canceled" |
| Offer, promotion | A free spot given to the next person in line, for a limited time |
| Quiet hours | 8 PM to 9 AM. Offers and cancellation deadlines stop counting |
| Late cancel | Canceling less than 2 hours before. There is no refund, and it uses up one of a member's practices |
| Owes, owed | A confirmed spot nobody has paid for yet, usually because a coach added the person at the pool. `owed_since` |
| Walk-in | Someone a coach adds after the practice has started |
| First spot | A new player's first booking, which needs only a name, a phone number and an emergency contact |

## Money

| Word | What it means |
|---|---|
| Drop-in | Paying for one practice |
| Membership | Monthly, quarterly or annual. Covers 8 practices a month |
| Plan | What a membership costs and covers, a row in `plans`. Not the same as a **practice plan**, which is what a coach wrote for a practice |
| Complimentary | A free membership that only an admin can give |
| Pack | Bootcamp sessions bought together |
| Credit | Prepaid practices, such as the ones in a pack. A row in `credits` |
| Account credit | Money on a player's account, in dollars. Rows in `account_credit` |
| Outside payment | Money the club took by Zeffy, Venmo, PayPal, cash or check, typed in by an admin. The code calls it "off Stripe" |
| Checkout | Stripe's own payment page. Card numbers never reach this app |
| Webhook | The message Stripe sends when something happened to a payment |
| Money check | The nightly comparison of the app's payments with Stripe's |
| Test mode | Stripe's practice mode, where no money moves |

## The code

| Word | What it means |
|---|---|
| Migration | A numbered SQL file that changes the database. Each one runs once and is never edited afterward |
| Snapshot | `supabase/schema.sql`: the whole database as it is after every migration. Read this one, and change it only by adding a migration |
| RPC | Calling a database function from the site: `rpc("claim_spot", ...)` |
| Row level security, policy | Postgres's own rule about which rows a person can read |
| `security definer` | A database function that runs with full rights, so it has to check who is calling |
| Edge Function | A small program Supabase runs for us, in `supabase/functions/`. The app uses them to talk to Stripe, email and phones |
| Outbox | A table of messages waiting to go out. The database adds a row, and a job sends it a minute later |
| Feature switch | A setting that turns a part of the app on or off for everyone, in Club tools, Setup, Features |
| Stamping | Writing the version into every file name when the site is published, so phones don't mix old and new files |
| Staging | The test copy of the app, with its own database |
| Drift | A difference between the live database and what `main` says it should be |
| Scenario | A group of browser tests, one file in `tests/site/scenarios/` |
