# Practice booking transitions

How a practice booking (a row in `signups`) moves between states, what may move it, and the rules that hold
whatever order things happen in. The database decides every move; the Edge Functions and the site only ask.
Refunds after a cancellation are described in [payment-state-transitions.md](payment-state-transitions.md).

## States

| State | Meaning | Counts against the limit |
| --- | --- | --- |
| `pending` | A spot held for the player until `hold_expires_at`, waiting for payment or a claim | Only while the hold is live |
| `confirmed` | Booked: paid, covered by a membership or credit, or marked paid | Yes |
| `waitlist` | Waiting for a spot in this role, in the order they joined (`created_at`, then `id`) | No |
| `cancelled` | Ended; `cancel_reason` says why: `self`, `withdrew`, `coach`, `expired`, `practice_cancelled`, `blocked` | No |

A player has at most one booking per practice that is `pending`, `confirmed` or `waitlist` (`signups_one_active`).

## Diagram

Every status change a booking can make. This diagram is checked against the code: the generated booking sequences
(below) fail if a booking changes status in a way not drawn here, or if, over CI's 40 runs, a drawn move never
happens. `tests/functions/state_diagrams_test.ts` checks that its states are exactly the database's.

<!-- states: public.signups.status -->
```mermaid
stateDiagram-v2
  [*] --> pending: claim_spot, a spot is free and something is owed
  [*] --> confirmed: claim_spot, nothing to pay
  [*] --> waitlist: claim_spot, the role is full
  waitlist --> pending: promote_waitlist
  waitlist --> confirmed: promote_waitlist, nothing to pay
  waitlist --> pending: claim_open_spot, first to claim
  waitlist --> confirmed: claim_open_spot, nothing to pay
  pending --> confirmed: paid by Checkout or account credit, or claimed
  pending --> cancelled: hold lapses, or cancelled
  waitlist --> cancelled: cancelled
  confirmed --> cancelled: cancelled, or the practice is
  cancelled --> confirmed: a late payment for a lapsed hold when its role has no waitlist
```

## Moves

| From | To | What moves it |
| --- | --- | --- |
| — | `pending` / `confirmed` | `claim_spot` when a spot in the role is free (confirmed when nothing is owed) |
| — | `waitlist` | `claim_spot` when the role is full |
| `waitlist` | `pending` / `confirmed` | `promote_waitlist`, earliest first, skipping anyone who owes for a session |
| `waitlist` | `pending` / `confirmed` | `claim_open_spot`, by whoever claims first, only in the last `open_claim_minutes` before the start |
| `pending` | `confirmed` | `confirm_paid` (Stripe Checkout), `claim_held_spot` (nothing to pay), account credit |
| `pending` | `cancelled` (`expired`) | The hold worker (`expire_holds`), the next `claim_spot` at that practice, or a late payment in `confirm_paid` |
| `cancelled` (`expired`) | `confirmed` | A late payment for that hold, if a spot is still free, its role has no waitlist, and the player has not booked again |
| any active | `cancelled` | `cancel_signup_db` (player or coach; a player can't cancel a spot they owe for), canceling the practice |

Whenever a spot frees (a cancellation, an expired hold, a raised limit), `promote_waitlist` runs for that practice.

For a late payment, `confirm_paid` releases the expired hold and offers the spot to the role's waitlist under the
practice lock. It can reclaim a free spot only if that role had no one waiting, or if spots are
already first to claim.

A payment `confirm_paid` cannot honour is recorded and returned by the webhook. The reasons include `duplicate`
(already booked), `closed`, `full` (capacity or waitlist priority), `cancelled` (the booking was withdrawn or canceled)
and `rebooked` (the hold lapsed and the player has booked this practice again).

## Rules

These hold after every step:

1. Confirmed bookings plus live holds never exceed the role's limit, and a limit can't be lowered below them.
2. Once lapsed holds are cleared, nobody waits for a role that has a free spot.
3. The waitlist moves in order: whoever is given a spot is the longest-waiting player who hasn't canceled.
4. A new claim gets a spot only when everyone already waiting for that role has one.

   Rules 2 to 4 stop applying in the last `open_claim_minutes` (30) before the start, when an open spot goes to the first
   to claim it. `tests/db/practice_types_reminders_and_waitlist.sql` covers that stretch.

5. One active booking per player per practice, one Stripe payment per paid booking, and one payment record for it.
6. Every confirmed booking is paid in full, and only once: a membership, session credit or pack session covers it
   with nothing else on it; otherwise card and account credit together make up the price, less any discount code.
   The one exception is a Checkout opened before the price changed (see the open questions below).
7. A paid booking that is canceled gets the published share back: all of it when the club cancels or the player
   cancels before the practice's full-refund deadline; until its cancellation deadline, a member or session credit
   gets the session back, and card or account credit gets the practice's late-refund percentage; after it, nothing.
   When a coach moves a practice, both deadlines move with it.
8. A membership books a practice only on a day the player is a member and not paused, and within the plan's monthly
   limit.
9. A discount code is never used more times than it allows.
10. Session credits and account balances never go below zero, and the account-credit ledger agrees with the bookings
    and packs: whatever has left a player's balance is on their bookings and packs, less what cancellations and pack
    refunds gave back.

And once Stripe and the workers have caught up:

11. Every booking payment keeps exactly its booking's share: all of it for a confirmed booking, what the cancellation
    didn't refund for a canceled one, and nothing for a payment that pays for no booking. The database's record of
    money returned matches Stripe's.
12. Every pack payment keeps the pack's price less its refund, or nothing if it bought no pack.
13. A pack refund returns the unused sessions' share of everything paid for it, card and credit, and takes those
    sessions away.
14. A canceled booking gives back its refund share of the account credit on it, once.

## Tests

`tests/functions/booking_sequences_test.ts` generates repeatable random sequences against two small practices and a
bootcamp (two field spots and one goalie spot each): one practice two days away, one inside the late-cancellation
window, and the bootcamp five days away. Six players book all three: two pay by card, two are members with a
one-practice monthly limit, one has a session credit, and two have account credit (one member has both). The steps
are: claims; Checkout opened (spending any account credit first, as `create-checkout` does) and paid (including
late, twice, or after canceling); the same Stripe event delivered again; cancellations by the player or a coach
(with the refund sent at once or left for the worker); lapsed holds; the hold and refund workers; limits moved up and
down; a practice's start moved a few hours or into the next month; account and session credit granted; a discount
code (20% off, one use) entered and removed; bootcamp packs bought (by card or account credit), paid late, booked and
refunded; memberships paused, unpaused, started and ended through Stripe's subscription events; a whole practice
canceled; and Stripe dropping a refund request. It checks rules 1–10 after every step and all of them once the run
settles. It also fails if the runs stop reaching key states, such as a waitlist promotion, a member past their limit,
a pack refunded after some sessions were used, a claim while paused, or a code that is used up.

To check the checks, bugs were planted one at a time: members getting one practice past their limit, a lapsed hold
keeping the account credit it gave back, a practice cancellation ignoring bookings paid with account credit (as an
older version did), late cancellations refunding cards in full, a pack refund that keeps the refunded sessions, a
pause that doesn't stop membership bookings, an ended membership that still covers, a discount code past its use
limit, a practice move that leaves its deadlines behind, and the two problems below before their fix. CI's 40
sequences catch each one.

On Dec 22 three more were planted, for the promises in [invariants.md](invariants.md) not yet tried this way. Live
holds no longer counting against the limit broke 37 rules across the runs. A waitlist that promotes the newest first
broke 7. Taking out the check that refuses a second payment for a booking that is already confirmed was caught once,
by seed 37: a payment the club kept that pays for no booking. That one is rare in the runs, so it also has its own
example test (`webhook_test.ts`, two Checkout tabs).

CI runs 40 sequences. `SEQUENCE_SEED=n` replays one, and `SEQUENCE_RUNS=2000` searches wider. A failure names its
seed and every step that led to it. The concurrency suite (`tests/rush/rush_test.py`) covers the same rules when
players act at the same instant.

The sequences found three problems, fixed in `20261221070000_late_payment_for_cancelled_booking.sql` and
`20261221071000_claim_respects_waitlist.sql`:

- **A late payment after booking again.** If a player's hold lapsed, they booked again, and then they paid the old
  Checkout, the webhook failed on every retry and the money was never returned.
- **A second payment after canceling.** A second Checkout paid after the player canceled brought the booking back
  and dropped the refund still owed on the first payment.
- **A lapsed hold before the hold worker ran.** A claim canceled the claimer's own lapsed hold without moving the
  waitlist, which could leave people waiting with a spot free. A new claim in that gap could also take the spot
  ahead of them.

Members, packs, pauses, discount codes and practice moves found two more, fixed in
`20261221090000_credit_on_covered_holds_and_discounts.sql`:

- **Account credit on a hold that a new membership covers.** A player put account credit toward a hold, then became
  a member. The hold was confirmed as covered by the membership, but the credit stayed on it and never came back.
- **A discount paid with account credit.** When account credit paid part or all of a discounted booking, the booking
  dropped the code. The player still got the discount, but the use wasn't counted, so a code with a use limit could
  be used past it.

Two choices James confirmed on 2026-12-21 (the sequences allow these on purpose):

- **A Checkout opened before the price changed is honoured at the price it showed.** If a player opens Checkout,
  then enters or removes a discount code, or the account credit on their hold goes back when it lapses and is spent
  elsewhere, and they then pay the Checkout they opened first, the payment is accepted. The club keeps a little more
  or a little less than the booking's price now, rather than refusing and refunding the payment.
- **Moving a booked practice into another month keeps its membership bookings.** Membership bookings count toward
  the month the practice is in, so a coach who moves one into the next month can take a member past that month's
  limit. The limit is checked when the booking is made.
