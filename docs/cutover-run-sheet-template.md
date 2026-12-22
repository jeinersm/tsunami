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
- [ ] **Stripe.** Still test mode. `select public.clear_test_mode_data();` preview reviewed (README, Remaining setup,
  step 7).

## Freeze and import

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

## Decision

At the decision deadline James records one of:

- [ ] **Go.** Time: ____. Then, in order:
  1. `select public.clear_test_mode_data('CLEAR TEST-MODE DATA');`
  2. Stripe live keys and webhook secret in Supabase secrets, `STRIPE_ALLOW_LIVE=true`, live webhook endpoint with the
     same events as the test one (including `checkout.session.async_payment_failed`). Only with James's separate OK.
  3. Open Tsunami. A signed-in player books, staff see the booking on the roster.
  4. Send the member announcement.
  5. Second admin checks the first practice roster. The billing operator reconciles the first live charges against
     the handoff.
- [ ] **No-go.** Time: ____. Tsunami stays closed and Stripe stays in test mode. Restore TeamUp booking and the agreed
  renewal settings, check every upcoming charge has one owner, hold or correct the announcement, and schedule a new
  attempt with fresh exports.

## Pausing Tsunami

Write down here, and rehearse, how to stop new bookings and payments while keeping Stripe's events flowing (the
webhook must stay on so payments already made are recorded). Today there is no single switch: [fill in once built].

## Problems after opening

| Time | What happened | Who | Decision | Records saved |
| --- | --- | --- | --- | --- |
| | | | | |
