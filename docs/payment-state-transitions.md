# Practice checkout and refund transitions

This note describes the practice drop-in card path. Booking states, the waitlist and limits are in
[booking-state-transitions.md](booking-state-transitions.md). The database is
authoritative for booking and refund state; Stripe is authoritative for whether
money moved. The Edge Functions reconcile those records and may be retried.

## Status diagrams

The other records with a status, drawn from the database functions that move them.
`tests/functions/state_diagrams_test.ts` checks that each diagram's states are exactly what the database allows, so
neither can change without the other. The booking diagram, which the generated sequences also check move by move,
is in [booking-state-transitions.md](booking-state-transitions.md#diagram).

**A membership bought with one payment (Annual)**, `membership_checkout_attempts.status`:

<!-- states: public.membership_checkout_attempts.status -->
```mermaid
stateDiagram-v2
  [*] --> processing: Checkout opened
  [*] --> confirmed: a subscription's Checkout recorded after it started
  processing --> confirmed: paid, membership recorded
  processing --> failed: bank payment failed, or the Checkout was given up
  failed --> confirmed: the bank payment cleared after all
  processing --> refunded: a refused payment's refund succeeded
  refunded --> failed: that refund failed later
```

**A bootcamp pack**, `pack_purchases.status`:

<!-- states: public.pack_purchases.status -->
```mermaid
stateDiagram-v2
  [*] --> pending: start_pack_purchase holds it
  pending --> paid: pack_paid, by card or account credit
  pending --> cancelled: the hold lapsed, the Checkout was released, or a pack is already owned
  cancelled --> paid: a late payment is honoured
  paid --> refunded: pack_refund_finish
```

**A failed membership renewal**, `payment_failures.status`:

<!-- states: public.payment_failures.status -->
```mermaid
stateDiagram-v2
  [*] --> retrying: Stripe reports a failed renewal
  [*] --> paid: the notice arrives after the payment went through
  retrying --> paid: a retry succeeds
  retrying --> gave_up: Stripe gives up and the membership ends
```

**A coach charging a saved card**, `coach_charge_attempts.state`:

<!-- states: public.coach_charge_attempts.state -->
```mermaid
stateDiagram-v2
  [*] --> pending: reserve_coach_charge
  pending --> completed: the payment is recorded, or a refund of it succeeds
  pending --> failed: Stripe refused the charge
  completed --> pending: that refund failed or was cancelled
```

## Booking and payment

1. `claim_spot` creates a pending signup and a time-limited hold.
2. A paid Checkout webhook calls `confirm_paid`. If accepted, the signup is
   confirmed and one payment is recorded against its Stripe PaymentIntent.
   Replaying the same payment is a no-op. An expired hold alone does not cause
   a refusal: if the signup role still has a free spot, the late payment may
   confirm it, unless the player has booked this practice again since. If the
   spot is no longer available, the practice is closed, or the booking was
   withdrawn or cancelled, the database refuses the payment and the webhook
   returns the money.
3. Cancellation commits in the database first. For a refundable card payment, it
   saves the amount owed on the cancelled signup. This remains owed if the
   function stops before it reaches Stripe.
4. The refund worker checks Stripe for refunds already made, then sends only the
   remaining amount. If Stripe's response is lost, a retry reconciles against
   Stripe before creating another refund. A definitive refusal is a new attempt;
   an unanswered request is repeated with the same idempotency key.

## Refund outcomes

| Transition                                                        | Database and player-visible result                                                                                                                                                       |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Refund is still pending                                           | A rejected Checkout stays processing. A cancelled signup shows a pending refund in its history. Neither path posts returned money yet. The cancellation worker reconciles the existing Stripe refund before sending anything else. |
| Refund succeeds                                                   | Record one refund ledger entry and reduce the signup's outstanding refund amount. Repeated delivery or retry must not add another entry.                                                 |
| An accepted refund later fails or is cancelled                    | Record the failure once. If a refund was already posted, add a reversing entry dated at failure time. A cancellation refund that never settled has no ledger entry. The player is directed to the club and staff can see the problem. |
| Failed refund is redelivered or its success response arrives late | Keep the failed outcome and the existing ledger. The cancellation worker leaves the failed refund for staff to resolve. |

Cancellation refunds and rejected-Checkout refunds are separate paths. A
cancellation saves the remaining card amount owed on the signup and the refund
worker retries that obligation. A Checkout refused by `confirm_paid` immediately
attempts to return the full PaymentIntent; this is a rejected-payment refund,
not new cancellation refund debt. Its outcome is tied to the Checkout session,
and a pending or terminal refund event converges to that session's visible
outcome.

## Invariants

- One Stripe PaymentIntent confirms at most one signup payment; a rejected or
  duplicate payment is returned rather than attached to another booking.
- A cancellation and its refund obligation are committed together. Retries may
  complete the refund, but cannot create a second net refund.
- A refund is identified by its Stripe refund ID. Its ledger entry and any
  failure reversal are each recorded at most once.
- A failed or cancelled refund is excluded from returned-money totals and from
  automatic retries. Its failure remains visible until staff resolves it.
- Stripe events can be duplicated or arrive before the function that initiated
  the refund records its response. Either ordering must converge to the same
  payment ledger and visible outcome.

The function tests exercise the real migrations and database with Stripe faked.
The generated late-refund sequences in `tests/functions/refunds_test.ts` cover
both orderings of the app's success record and Stripe's failure event, duplicate
failure delivery, and the automatic retry check.

## Bootcamp pack refunds and credits

A pack refund reserves its unused sessions and the pro-rata card and credit
shares before contacting Stripe. A pending refund keeps that reservation. A
definitive failure releases it so a new attempt can be made. Once a refund is
recorded, unused pack sessions are removed, the unused credit share returns to
the player's account balance, and the card share is recorded against the
original PaymentIntent.

If an earlier refund's failure notice arrives after a replacement has succeeded,
it must not release or reapply the pack's sessions or credit. The pack remains
refunded and no additional card amount is owed for that recovered failure. If
the completed replacement itself later fails, the returned amount needs staff
recovery.

The generated pack scenarios in `tests/functions/pack_test.ts` vary the
account-credit contribution, sessions already used, and ordering of failure
recovery and duplicate Stripe notices. They check that the returned card and
credit shares conserve the pack value, used sessions remain used, and replayed
events do not change balances or ledger totals. These local simulations
complement, but do not replace, the hosted Stripe test-mode rehearsal.


**A coach refunding a card payment**, `coach_refund_attempts.status`

<!-- states: public.coach_refund_attempts.status -->
```mermaid
stateDiagram-v2
  [*] --> reserved: authorize and reserve the amount
  reserved --> pending: Stripe accepts the request
  reserved --> succeeded: Stripe settles the refund
  reserved --> failed: Stripe refuses or fails the refund
  pending --> succeeded: Stripe settles the refund
  pending --> failed: Stripe fails the refund
  succeeded --> failed: Stripe reverses the refund
```
