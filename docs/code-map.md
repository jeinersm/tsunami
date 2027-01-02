# Code map

Which file does what. For how the pieces work together, read [architecture.md](architecture.md) first.

Nearly every file starts with a comment that says what it does. When this page and a comment disagree, trust the comment.
To read them all:

```bash
for f in site/*.js; do echo "== $f"; grep -m3 '^// [^@]' "$f"; done
head -n 4 supabase/functions/*/index.ts
```

## The site (`site/`)

Start with these five. Everything else is a screen, or a part of one.

| File | What it does |
|---|---|
| `app.js` | Starts the app, reads the address (`#practices`, `#coach/setup`), loads the data for that screen and draws it |
| `app-state.js` | What every screen shares: who is signed in (`S.me`), what they may do (`isStaff()`, `isAdmin()`), dialogs and messages |
| `view-helpers.js` | `h()`, which makes every element, and the ways to write dates and money |
| `supabase-client.js` | The connection: `rpc()` calls a database function and `fn()` calls an Edge Function |
| `styles.css` | Every color, size and part. The top of the file explains the names |

| Area | Files |
|---|---|
| Signing in, and what the app is for | `sign-in-view.js`, `password.js` |
| Booking | `practices-view.js` (Schedule), `practice-card.js` (a practice's page, and its row on Schedule), `booking.js` (what a tap does), `just-booked.js` (the one question after booking), `teamup-booking.js` (booking in TeamUp from here), `going-easy.js` (what a player is skipping tonight), `blessing.js` (teammates sending a newcomer their blessing, and what the word means), `first-spot.js`, `boarding-pass.js`, `teamup-signups.js` (what shows while practice signups are in TeamUp, and its panel in Setup) |
| The player's account | `account.js`, `account-details.js`, `account-membership.js`, `positions.js`, `waiver.js`, `usawp-trial.js` (which USA Water Polo membership someone needs, and who can use the free trial), `calendar-link.js`, `history-view.js`, `lifecycle.js` (pauses and coming back) |
| New players and visitors | `new-player.js` (the guide), `new-player-words.js` (its word cards and whistles), `new-players.js` (the waitlist), `hello.js`, `visitor-letter.js` |
| Training | `training.js`, `today-card.js`, `plays.js`, `play-about.js` (why a play works), `play-editor.js`, `play-mirror.js`, `play-quiz.js`, `play-suggestions.js` (plays that players send in), `video-clips.js`, `skills.js`, `skill-offers.js` (who can help with a skill at a practice), `past-plans.js`, `search-words.js` (searching by word, also for past news), `swim-sets.js` (and `team-sets.js`, the swims for a whole practice, with their clock in `team-swims.js`, `solo-swims.js` with its swims in `solo-sets.js`, `set-maker.js` (make your own swim set), `photo-finish.js` (the race with head starts), `san-diego.js` (the swim to San Diego Pride), `own-swims.js` (sends swims logged on your own to it), `set-ideas.js`, for swimming on your own, the swimmers in `swimmers.js` and how it looks in `swim-sets.css`), `skill-guide.js` (how to do each skill), `goalie-guide.js` (and `goalie-more.js`, for experienced goalies, and `goalie-practice.js`, 30 minutes of training and two tests), `center-guide.js` (center forward and center defender, with their drawings in `guide-center.js`, and the part for drivers in `center-driver.js`), `outside-guide.js` (shooting, and the wing, flat and point guides), `watch-game.js` (full games to watch, with what to look for), `pool-above.js` (one moment of a play from above), `two-seconds.js` (the game, with its plays in `two-seconds-plays.js`), `level-up.js` (a play you swim in, `live.js`, with the game in `live-engine.js`, its defenses in `live-defenses.js`, its challenges in `live-challenges.js` and the pool in `live-pool.js`, a shooting game in `beat-goalie.js`, four pool tests in `pool-tests.js`, a plan in `six-weeks.js`, what match studies counted in `match-numbers.js`, and a weekly challenge and asking a teammate to watch in `level-up-team.js`), `field-sources.js` (what these rest on), `my-position.js` (your position, in Training), `throwing-hand.js` (the hand you throw with, for two games), `body-care.js` (and `body-comeback.js`, for injuries, throwing and the shoulder check), `rules-guide.js` (with `rules-scenes.js` for the players in the water, `rules-map.js` for the pool from above, `signal-pool.js` for the pool under a referee, `rules-words.js` for what it says and `rules-deck.js` for the page kept offline), `sources.js` (where the advice comes from), `guide-sources.js` (the books behind the guides, lessons and skills), `game-lessons.js` and `new-player.js` (which share `guide-parts.js`, and the characters in `guide-people.js`), `whistle-sound.js` (the referee's whistle, made from the recording in `sounds/`), `lessons.js` (what the lessons say), `score-desk.js`, `next-plan.js`, `narwhal-lane.js`, and for Train at home, the files that start with `exercise-` and `home-` |
| Club life | `team.js` (the Team page), `events-view.js`, `tournaments.js`, `tournament-extras.js`, `team-news.js`, `past-news.js`, `look-back.js` (an old newsletter picture on Team news), `club-news.js` (alerts about tournaments, events and schedule changes), `team-chat.js`, `board.js` (Meet the board), `avatar.js` (draws the avatars) and `my-picture.js` (choosing a picture or photo, with `pictures.css`), `superlatives.js`, `award-jar.js`, `after-practice.js`, `season.js` (the season recap), `seasonal.js` (holiday looks), `volunteers.js` |
| Search | `search.js` (the page, and going to what someone tapped), `search-index.js` (what it can find: add new pages here), `search-words.js` (typos and words for the same thing, for every search box) |
| Safety and feedback | `safety.js`, `feedback.js`, `get-help.js`, `player-problems.js` |
| On the pool deck | `coach-checkin.js`, `checkin-queue.js` (taps saved when there is no signal), `deck-sheet.js`, `deck-timer.js`, `team-builder.js` (the Teams page, with `teams.css`), `team-plan.js` (who goes on which team), `team-names.js`, `referees.js`, `walk-in.js` |
| Planning practices | `practice-scheduling.js`, `practice-plan.js`, `pdc-practices.js` (the PDC's chalk talks, drills, scrimmage rules and plans to copy), `plan-message.js` (a plan as a WhatsApp message), `season-plan.js`, `pool-closure-dialog.js` |
| Club tools | `club-home.js` (Club's first page, its four groups and Plan practices), `staff-view.js` (who gets in, and two-step sign-in), then one file for each screen: `coach-practices.js`, `coach-members.js` (with `coach-new-players.js`), `coach-payments.js`, `coach-reports.js`, `coach-setup.js`, `coach-club.js`, `coach-teamup.js`, `coach-usawp.js` |
| Reports | `treasurer-reports.js`, `practice-costs.js`, `board-summary.js`, `off-stripe.js`, `checkin-radar.js` |
| Settings | `coach-setup.js` with `coach-setup-plans.js`, `coach-setup-club.js`, `coach-cohorts.js`, `coach-features.js` |
| Shared parts | `new-version.js` (notices a newer version, or an old copy of the page), `coach-shared.js` (what several Club tools screens use), `pool-svg.js` (the pool diagrams), `csv.js` (reading uploaded files), `coach-reads.js` ("Checked by Tsunami" marks), `install-help.js`, `pull.js` (pull to refresh), `styleguide.js` |
| No connection | `sw.js`, `offline.html`, `offline-page.js`, `saved-schedule.js` |
| When something breaks | `problems.js` (errors on the screen), `errors.js` (errors sent to the club), `debug.js` (the log you get with `?debug=1`) |
| Types | `types.js` and `browser-globals.d.ts`. They are only for the type check |

`config.js` says which database and Stripe mode the site uses. `vendor/` has the one library the site needs, the Supabase
SDK, at a fixed version.

## The database (`supabase/`)

| Where | What it is |
|---|---|
| `schema.sql` | The whole database as it is now. Read this to learn what a function does today. Generated, so never edit it |
| `migrations/` | The changes that built it, in order. Never edit one that has been merged |
| `seed.sql` | The first prices, pools and practices for a new project |
| `config.toml` | Which Edge Functions need a sign-in |
| `templates/` | The password email |

The main tables are `profiles` (people), `practices`, `signups` (who is on which practice), `payments`, `memberships`,
`credits` and `settings` (one row). [data-model.md](data-model.md) has a diagram of them all. The `teamup` and `usawp`
schemas hold imported records.

To find a function in `schema.sql`, search for `CREATE FUNCTION public.` and the start of its name:

| Name starts with | What it is |
|---|---|
| `my_` | Something for the signed-in player |
| `coach_`, `admin_`, `staff_` | Staff tools. Most of the `coach_` ones are for admins only ([why](glossary.md#the-club)) |
| `queue_`, `request_`, `prune_` | Run by a schedule |
| `guard_` | A trigger that refuses a change nobody should make |

## Edge Functions (`supabase/functions/`)

| Function | What it does | Who calls it |
|---|---|---|
| `create-checkout` | Opens Stripe's payment page for a practice, membership, pack or tournament | A player |
| `stripe-webhook` | Records what Stripe says happened. The logic is in `handler.ts` | Stripe |
| `cancel-signup` | Cancels a spot and sends the refund | A player or an admin |
| `cancel-practice` | Cancels a practice and refunds everyone | An admin |
| `refund-payment` | Refunds some or all of a payment | An admin |
| `charge-saved-card` | Charges a card a player saved, if they allowed it | An admin |
| `billing-portal` | Opens Stripe's page for changing or ending a membership | A player |
| `pause-membership` | Moves a paused membership's billing in Stripe | An admin or the member |
| `discount-sync` | Copies a discount code to Stripe | An admin |
| `reconcile-pack-checkout` | Settles a bootcamp payment that expired partway | An admin |
| `close-account` | Closes the player's own account | A player |
| `sync-customer` | Sends a changed name to Stripe | A player |
| `calendar` | Answers the private calendar link | A calendar app |
| `send-email`, `send-push`, `send-refunds` | Send what is waiting | A schedule, or an admin |
| `teamup-signup` | Signs a player up in TeamUp, or cancels, when they do it here | A signed-in player |
| `teamup-copy` | Copies practices and signups from TeamUp, and changes nothing there | A schedule, every 2 minutes while it's on |
| `money-check` | Compares the app's payments with Stripe's | A schedule, or an admin |

`_shared/` has what they have in common. `lib.ts` connects to Stripe and the database, `claims.ts` reads the two-step
sign-in, and `refunds.ts` sends refunds without sending one twice.

## Tests (`tests/`)

| Where | What it tests |
|---|---|
| `db_test.sql` and `db/` | Every database rule |
| `functions/` | Edge Functions with a real database and a fake Stripe, and [the architecture rules](architecture.md#rules-the-tests-enforce) |
| `site/` | The site in a browser. `scenarios/` has one file per area |
| `rush/` | Many players tapping at once |
| `access/` | Nobody can read or change someone else's data |
| `clock/` | The rules at awkward moments, such as the end of a month |
| `live/` | Checks against a real project, run by hand |

## Workflows (`.github/workflows/`)

| Workflow | When it runs | What it does |
|---|---|---|
| Tests | Every pull request and merge | The four checks a merge needs |
| Screens | Every pull request | Pictures of what changed, and layout checks |
| Preview | Pull requests that change `site/` | Publishes that version of the site at its own address |
| Browser on phone | Every pull request and merge | The browser tests as an iPhone and a Pixel, with accessibility checks |
| Clock | Pull requests that touch the database or its tests, and weekly | The tests at awkward times |
| Tested | Used by the ones below | Waits for the merge's tests |
| Deploy to production | A merge that changes the database or an Edge Function | Test site, live database, functions, then the site |
| Deploy site to Cloudflare Pages | A merge that changes `site/` | Publishes the site |
| Staging | Before each deploy, and when `site/` changes | Updates the test site |
| iPhone Safari | After a merge that changes the site, and nightly | The main journeys in real Safari |
| Alerts | Every 15 minutes or so | Opens an issue when the app is down |
| Nightly database backup, Backup freshness | Nightly | Makes a backup, and checks there is a recent one |
| Database drift check | Nightly | Compares the live database with `main` |
| Staging Canary | Nightly | Checks the test site |
| Backup restore rehearsal | By hand | Restores a backup into a throwaway database |
| Restore drill reminder | Every three months | Opens an issue as a reminder |

## Scripts (`scripts/`)

| Script | What it is for |
|---|---|
| `preflight.sh` | The quick checks (`deno task preflight`) |
| `schema_snapshot.sh` | Updates `schema.sql` and the data model after a migration |
| `combine_migrations.py` | Turns all the migrations into one file. Read [Combining the migrations](deployment.md#combining-the-migrations) first |
| `list_messages.py` | Updates [messages.md](messages.md) after a wording change |
| `merge_check.sh` | Says whether branches will conflict, without changing anything (`deno task merge-check`) |
| `stamp-site.cjs` | Writes the version into the site when it is published |
| `staging_site.py` | Points a copy of the site at the test database |
| `backup.sh`, `restore_extras.sql` | [Backups](backups.md) |
| `check_live_backend.py`, `schema_drift.py`, `check_alerts.py` | Used by the workflows above |
| `safari_ci.py` | Starts the iPhone Safari tests and reports what they found |
| `supabase_sql.py` | Runs SQL on a project. Take care: it can reach the live one |
