# What has been verified, and what has not

Moved from README.md on Dec 22, 2026. Later hosted rehearsals (Dec 21: Monthly renewal, Annual bank payment; Dec 22:
pending refund) are in [history.md](history.md) and [gold-star-plan.md](gold-star-plan.md).

Verified locally (Postgres 16, Deno 2.9, Chromium):
- All database rules: checks in `tests/db_test.sql` (Dec 15), including TeamUp's rules, the TeamUp import, the
  combined practice and payment history (here and in TeamUp; players see only their own), failed
  renewals, discount codes, coach add and charge after a session, the activity log, the money check, downloading and
  closing an account, the treasurer's report and attendance trends, security (two-step coaches, kept records, and
  consent recorded only through the versioned acceptance flow), tiers,
  comp and blocked players, early access,
  invites, events, the three refund windows, price lock, agreements and versions, receipts and payment statuses,
  coach refunds and member stats. Four rules were broken on purpose and the tests caught each one.
- Players acting at the same moment (`tests/rush/rush_test.py`, 63 checks): includes one player opening several
  membership Checkouts at once, a pack refund racing bookings with the same credits, a refund failing while it is still
  being recorded or while its pack is refunded again, and Stripe's "subscription created" and "updated" arriving
  together for a new member, and the same annual payment delivered twice at once (028; both failed before it).
- The site with a fake database (`tests/site/smoke.cjs`, 520 checks, also as an iPhone and in dark mode; an axe-core
  finding now fails the run instead of only being printed),
  including slow page reloads (as on a phone) for the bugs found in the Dec 15 audit: a Confirm or I agree button that
  stayed greyed out after a failed save, "This site is not set up yet" flashing on every page load, and a new player's
  card naming only the code of conduct. Each of these checks fails on the code before the fix. Also the Dec 16 changes:
  the public schedule for signed-out visitors (counts, no names), one-line rows for practices that haven't opened,
  the details summary on the Account page, "paying" and "waiting" counts in the coaches' list, and the waitlist wording.
- The webhook logic against the real database (Stripe faked): payment confirms a spot; a retried webhook changes nothing;
  a late payment on a full practice is refunded automatically (with and without the cron having run); a second
  payment for one spot is refunded; a failed refund returns 500 so Stripe retries; forged signatures are rejected;
  memberships, membership invoices and dashboard refunds are recorded; a cancel in the late window refunds 50%; a
  coach's partial refund can be retried without refunding twice and cannot refund more than was paid; a refund
  interrupted before Stripe, after Stripe or partway through a cancelled practice is finished once by the retry; a refund
  that fails after Stripe accepted it is undone once, however often Stripe says so, and is not sent again by itself. Not
  seen with Stripe itself yet: the rollout steps in docs/history.md end with a test card that does this.
- All functions type-check; 130 function tests pass (Dec 18), including one membership Checkout per player (double taps,
  switching plans, a changed price, no bank debit, a refused request, a second subscription), a pack refund that is pending, failed (at once or days later), refused or unanswered, a coach charging a saved card (declined, needs the
  player's bank, already charged before a timeout, settled meanwhile and refunded), the money check and closing an
  account, pausing a membership, buying the bootcamp pack and sending phone alerts. The site's flows in a browser (520 checks), and that every call it makes matches the schema and is allowed
  for signed-in users. Also run as an iPhone 13, a Pixel 7 and an iPhone SE, and in dark mode, with axe-core's WCAG 2.1
  A and AA checks on every screen (no problems) and no screen wider than the phone. Opening a roster or Coach tools
  keeps the page where it was, and the 15-second refresh keeps open sections, table scrolling and focus.
- Speed and size budgets (`tests/site/smoke.cjs`, scenario 39), on a mid-range phone on slow 4G: the booking screen
  shows within 2.4 s and loads at most 10 of the site's files and 130 KB gzipped, none of them coach tools' code;
  coach tools show within 3.5 s, with at most 18 files and 185 KB. Measured Dec 21: 1.9 s, 10 files and 113 KB for
  booking; 3.0 s, 18 files and 164 KB for coach tools. Sizes include supabase-js (48 KB); times use the test's
  stand-in for it.
- Rush test (`tests/rush/rush_test.py`): dozens of players tapping at the same instant never overbook a practice, the
  waitlist keeps tap order, and nobody gets a deadlock.

Verified on the real project (`tests/live/site_live.cjs`, 44 checks, passed on the hosted site Dec 14; test accounts
and event deleted afterwards). Since Dec 13 it also covers: Download my data (the file holds the player's own profile,
signups and TeamUp history, and no Stripe IDs), Coach tools Reports (the nightly money check's history, "Run the check
now", the money report and CSV, 26 weeks of attendance, the activity log), and a player closing their account (the
profile is blanked, the sign-in is removed and can't be used again). Also:
- Email sign-in; the live schedule, $15 price and MLK address; tapping Field holds the spot in the database and reaches
  the payment step; giving up a hold through `cancel-signup`; a membership confirms a goalie spot with no payment and
  shows "1 of 8 practices used"; cancelling it; row-level security (a player sees only their own signups and profile);
  agreements recorded with their version; the coach's Practices, Members (with live counts), Payments and Setup tabs;
  a coach sets a player to Comp and that player is then confirmed for free; a coach adds an invite-only $85 event and
  a player is told it is invite only. Signed-in users can call only the player and coach database functions (each
  coach function checks the caller is a coach); visitors who are not signed in can call none. Also: every function answers CORS preflight, rejects calls without a signed-in user, and the
  webhook refuses unsigned requests. The `expire-holds` cron job runs every 5 minutes and succeeds.
- The TeamUp import at TeamUp's real volumes (`tests/live/teamup_volume.py`, Dec 14, made-up people): 479 customers,
  261 memberships, 11,980 attendances, 5,136 invoices, 61 credits and 40 emails in 39 requests. The slowest took 3.2
  seconds against Supabase's 8-second limit; Finish import took 1.4 seconds.

Verified with real Stripe test-mode payments on the real project (`tests/live/stripe_live.cjs`, Dec 14 2026, 63 checks
in one run, all passed, with the site served locally so Stripe sends payers back to it; test accounts and practices
deleted afterwards, then the nightly money check, run by hand, found the 79 test charges of the last 3 days all
matched). Rerun Dec 15 against https://signup.tsunamipolo.org after PR #6 (023–026) was deployed: 57 checks passed in
the full run; steps I and L failed only because Stripe's test bank debit took 68 seconds to clear against a 60-second
wait (the app recorded it 2 seconds after Stripe), and both passed (10 checks) once the wait was 3 minutes. The live
site check (`tests/live/site_live.cjs`) passed 44 of 44 the same day. The test admin is now `admin` (024). After 027
(Dec 15, on the hosted site): the full payment run passed 65 of 65 in one run, the site check 44 of 44, the permission
check (`tests/live/roles_live.py`) passed, and the check-in check (`tests/live/staff_live.cjs`) passed 29 of 29 with
axe-core finding no WCAG 2.1 A or AA problems on its 7 screens (after fixing the four it found: team and check-in button
names, the owed Pay button's contrast, and one initials colour). Stripe's hosted Checkout, Stripe's own webhook delivery
(the endpoint is on Stripe API version 2020-08-27) and the deployed functions, with nothing faked:
- Paying $15 confirms the spot; the payment shows a receipt number and Stripe's receipt link.
- Cancelling more than 24 hours before refunds $15 in Stripe, recorded once (the `charge.refunded` webhook does not
  record it again). Cancelling 10 hours before refunds $7.50, counts as a late cancel, and shows Partly refunded.
- A coach refunds $5 from Coach tools, Payments: the spot stays. The player then cancels in time and gets the $10 left,
  not $15. (This run found the bug fixed in `004_refund_left.sql`.)
- A declined card (`4000 0000 0000 0002`) books nothing; the held spot can be given up.
- Waitlist: when a spot opens, the "A spot opened" banner's Pay button takes the player through Checkout and confirms.
- A coach cancels a practice; the player's $15 is refunded in full.
- An unpaid hold expires, someone else takes the only spot, then the old Checkout tab is paid: the player is told,
  the spot is not taken, the practice is not overbooked, and Stripe refunds the payment automatically, once.
- Buying a Monthly membership through Checkout by ACH bank debit (Stripe's test bank) makes it active, records the $60
  invoice with a receipt number, and covers a practice with no payment; Manage billing opens Stripe's billing portal, where cancelling reaches the
  database (the portal is set to cancel at the end of the period).
- A member signs up for a $25 event: the membership does not cover it, so they pay in Checkout, which names the event.
  Cancelling in time refunds the $25. A "No refunds" event shows the tag, the cancel dialog says there is no refund,
  and cancelling frees the spot with nothing refunded in Stripe.
- A coach makes a discount code, a second player adds it, a drop-in and a Monthly membership are half price in Stripe,
  and turning the code off sets the subscription to end. That player turns on Coach charges and pays once (Checkout
  saves the card for off-session use); a coach adds them to a session that already started and charges the saved card
  off-session; a second added session is paid from the Pay link after it ended.
- Practice and event Checkout offers cards (Apple Pay and Google Pay ride on cards) and Link, and no ACH bank debit,
  Cash App Pay, Klarna or Amazon Pay. Link was hidden from Dec 13 to Dec 15; Stripe confirmed that Link's bank option
  (Instant Bank Payments) confirms at once and settles like a card, so it cannot outlast a held spot, and James turned
  Link back on (Dec 15). Membership Checkout offers ACH bank debit and cards; if a Stripe
  account has no ACH, it falls back to cards instead of failing.

Not run yet:
- Real ACH timing: Stripe's test bank settles at once, but a live ACH payment takes about 4 business days and can fail
  later (a failed ACH payment costs $4). Failed ACH and card renewals are not tested yet (see the failed-renewals plan).
- Apple Pay and Google Pay, receipt emails (Stripe does not email receipts in test mode), and membership renewals.
- Failed renewals and a declined or bank-confirmed coach charge with real Stripe: tested with Stripe faked only.
- Emails to players: `send-email` sends the outbox (promotions, owed payments, membership reminders, failed payments,
  codes ending) once its SMTP secrets are set; tested with the mail server faked. Confirm one real email after the
  secrets are set.
- Google sign-in, and confirmation and password-reset emails.
