# Switch-over run sheet (template)

Copy this to the club's restricted storage before filling it in. **Never commit a filled-in copy**: it holds member
names, exports and charges. The steps follow the gold-standard plan ("Can we switch from TeamUp?"). Every time is
Pacific. For each step record who did it, when, the result, and where the evidence is.

## People

| Role | Name | Phone | Backup |
| --- | --- | --- | --- |
| Decision (go/no-go) | James | | |
| Release operator (publishes, flips settings) | | | |
| Second admin (checks data and staff workflow) | | | |
| TeamUp billing operator (stops renewals) | | | |
| Member questions inbox | | | |
| Waitlist duty (time-sensitive claims) | | | |

## Times (Pacific)

| Moment | Planned | Actual |
| --- | --- | --- |
| Last TeamUp export before the freeze | | |
| TeamUp freeze: no new bookings or membership changes | | |
| Final TeamUp exports | | |
| Import published in Tsunami | | |
| **Decision deadline** (past it, the answer is no-go) | | |
| Tsunami opens | | |
| Member announcement sent | | |

## Before the freeze

- [ ] Operators and times above are filled in and everyone has confirmed.
- [ ] The controls for pausing and resuming bookings and payments are written down and rehearsed for both systems:
  TeamUp (booking and billing settings, direct booking links) and Tsunami (see "Pausing Tsunami" below).
- [ ] **Renewal handoff.** Coach tools → TeamUp → Download renewal handoff (CSV), from the latest exports. Every row
  has a billing owner. Each "needs attention" row has a person and a fix: no account yet, last payment failed, or a
  possible double charge. Save the file here, not in the repo.
- [ ] **Member pilot.** Returning members sign in on their own phones with their TeamUp email and check their
  membership, pack or credit, and a booking. One renews near their cover end and the first charge lands on the
  expected date. The second admin runs check-in and a test-mode refund.
- [ ] **Email.** A sign-up email, a reset code and an outbox email (for example a waitlist spot) reach a member inbox,
  not Spam.
- [ ] **Announcement.** `docs/member-announcement-draft.md` is filled in and pilot members followed it.
- [ ] **Stripe.** Still test mode. `select public.clear_test_mode_data();` preview reviewed (docs/deployment.md, Remaining setup,
  step 7).

## Freeze and import

- [ ] Tsunami paused (Coach tools → Setup → Pause bookings and payments, with a note). Actual time: ____
- [ ] TeamUp stops new bookings and membership changes. Actual time: ____
- [ ] Each TeamUp renewal is stopped per the handoff without cutting short paid cover. Count stopped: ____ of ____
- [ ] Open items listed with an owner: bookings in flight, waitlist claims, pending charges and refunds.
- [ ] Final exports saved (Customer List, Customer Memberships, All Attendances, Invoices, Account Credits), with file
  name, report time and row count:

| Report | File | Report time | Rows |
| --- | --- | --- | --- |
| Customer List | | | |
| Customer Memberships | | | |
| All Attendances | | | |
| Invoices | | | |
| Account Credits | | | |

- [ ] Uploaded in Coach tools → TeamUp, import finished, the row counts match the table above.
- [ ] **Reconciliation** (second admin, independently):

| Check | Expected | Found | OK |
| --- | --- | --- | --- |
| Members with a carried-over membership | | | |
| Complimentary members | | | |
| Unused pack sessions (total) | | | |
| Account credit (total) | | | |
| Future bookings matched to sessions | | | |
| Future bookings with no matching session | 0 | | |
| Renewal handoff rows needing attention | 0, or each has an owner | | |

- [ ] **Member-by-member checks** (second admin). Keep a private list of every difference, its owner and how it was
  settled:

| Check | What must match | OK |
| --- | --- | --- |
| Memberships | Member, plan, status, coverage dates, next charge and billing owner match the handoff. Complimentary memberships are still in place | |
| Packs | Sessions left, the practice types they cover and expiration dates | |
| Account credit | Each member's balance. Every difference has an explanation | |
| Future bookings | Person, pool, Pacific start time and role | |
| Open spots | Spots left at each upcoming practice | |
| Waitlists | Order and open claims, handled the way the club agreed | |
| Members matching more than one TeamUp record | Identity confirmed before anything is moved. Unresolved ones have an owner and a plan for the member | |

- [ ] After the import is published, repeat both sets of checks against what Tsunami shows. TeamUp stays frozen and
  Tsunami stays paused until the decision below.

## Decision

Any of these means no-go: a missing sign-off, a failed import, a missing booking, an unexplained balance, a renewal
both systems would charge, an unresolved record match that affects a booking, balance or charge coming up, or an
unfinished item above.

At the decision deadline James records one of:

- [ ] **Go.** Time: ____. Then, in order:
  1. `select public.clear_test_mode_data('CLEAR TEST-MODE DATA');`
  2. Stripe live keys and webhook secret in Supabase secrets, `STRIPE_ALLOW_LIVE=true`, live webhook endpoint with the
     same events as the test one (including `checkout.session.async_payment_failed`). Only with James's separate OK.
  3. Open Tsunami: Coach tools → Setup → Resume bookings and payments. A signed-in player books, staff see the
     booking on the roster.
  4. Send the member announcement.
  5. Second admin checks the first practice roster. The billing operator reconciles the first live charges against
     the handoff.
- [ ] **No-go.** Time: ____. Tsunami stays paused and Stripe stays in test mode. Restore TeamUp booking and the agreed
  renewal settings, check every upcoming charge has one owner, hold or correct the announcement, and schedule a new
  attempt with fresh exports.

## Pausing Tsunami

An admin (two-step sign-in) uses **Coach tools → Setup → Pause bookings and payments**, with an optional note players
see. It is logged in the activity log with who and when.

- **Stops:** players booking, joining or claiming from a waitlist, switching role, paying for a spot (card or account
  credit), and buying a membership or pack. Players see a red banner with the note.
- **Keeps running:** the Stripe webhook (payments already made are recorded), refunds owed, the money check, emails
  and alerts, cancelling, check-in, and coaches' own actions (coach adds near the start, coach charges, refunds).
- **Nobody loses a spot:** while paused the waitlist is not moved up and held spots are not released. On resume, every
  hold that was live when the pause began gets back the time it lost (unless a coach filled its spot meanwhile), then
  each upcoming practice's waitlist is moved up.
- **Rehearse it** before the freeze on production in test mode: pause, check a player sees the banner and cannot
  book, resume, check they can. Record who did it and when here.

## Problems after opening

1. **James decides** whether to stop new activity in Tsunami.
2. **The release operator pauses** bookings and payments (see "Pausing Tsunami"). Leave the Stripe webhook on, so payments
   already made are still recorded.
3. **The release operator saves the records** of the affected bookings and payments to the club's restricted storage.
4. **The billing operator and second admin reconcile** everything since opening: bookings, credit, payments, refunds and
   unfinished checkouts.
5. **James decides whether to return to TeamUp**, once every booking and payment since opening is accounted for and each
   renewal has one confirmed owner, TeamUp or Tsunami. Then follow the no-go steps above.

Record each problem here:

| Time | What happened | Who | Decision | Records saved |
| --- | --- | --- | --- | --- |
| | | | | |
