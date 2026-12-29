# How a booking, a refund and a membership flow

Step by step, each message between the player's browser, the database, the Edge Functions and Stripe, and what
happens when a message is lost, late or sent twice. The happy path is the diagram; each way it can go wrong is a row
underneath, naming the code that handles it and a check that proves it. `tests/functions/invariants_doc_test.ts`
fails if a named check no longer exists.

The rule behind every row: the database decides and records, and every step can be repeated safely. Stripe messages
are recorded once by their id, refunds go out with an idempotency key, and the database keeps what is owed until
Stripe confirms it ([decision 0004](decisions/0004-each-stripe-message-once.md)).

## Booking a paid spot

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant DB as Database
  participant F as Edge Functions
  participant S as Stripe
  B->>DB: claim_spot (locks the practice)
  DB-->>B: pending, held for a few minutes
  B->>F: create-checkout
  F->>DB: reserve_booking_checkout (spends account credit first)
  F->>S: create a Checkout session (idempotency key)
  S-->>B: Checkout page
  B->>S: pays
  S->>F: checkout.session.completed (signed)
  F->>DB: confirm_paid
  DB-->>F: confirmed, payment recorded once
  F-->>S: 200
  B->>DB: refresh
  DB-->>B: You're in
```

| What goes wrong | What happens, and the code that handles it | Proved by |
|---|---|---|
| Two people tap the last spot at once. | `claim_spot` locks the practice row; one gets the spot, the other the waitlist. | `tests/rush/rush_test.py` › "exactly 13 got a spot" |
| The hold lapses before they pay, and the spot is still free. | `confirm_paid` honours the late payment. | `tests/functions/booking_sequences_test.ts` › "paid after the hold lapsed" |
| The hold lapses and the practice is now full. | `confirm_paid` refuses; the webhook refunds the whole payment. | `tests/functions/webhook_test.ts` › "a late payment on a full practice is refunded automatically" |
| They pay in two tabs. | The second payment is refused as a duplicate and refunded. | `tests/functions/webhook_test.ts` › "paying twice for one spot (two Checkout tabs) refunds the second payment" |
| Stripe sends the same event again. | `confirm_paid` sees the same payment and changes nothing. | `tests/functions/webhook_test.ts` › "a retried webhook is idempotent" |
| The refund of a refused payment fails at Stripe. | The webhook answers 500, so Stripe sends the event again and the retry refunds once. | `tests/functions/webhook_test.ts` › "if Stripe fails to refund, the webhook returns 500 so Stripe retries, and the retry refunds once" |
| Someone forges a Stripe event. | The webhook checks Stripe's signature and rejects it. | `tests/functions/webhook_test.ts` › "a forged or wrongly signed event is rejected and changes nothing" |
| The browser never gets an answer. | The page says it couldn't confirm, and reloads to show the truth. | `tests/site/scenarios/waitlist-and-cancel.cjs` › "a lost answer from a function says it may have gone through" |

## Canceling and getting a refund

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant F as Edge Functions
  participant DB as Database
  participant S as Stripe
  B->>F: cancel-signup
  F->>DB: cancel_signup_db
  DB-->>F: cancelled, refund owed saved in the same step
  F->>S: refund (idempotency key refund-<payment>)
  S-->>F: refund pending or succeeded
  F->>DB: record_refund
  DB-->>F: refund recorded once, nothing owed
  F-->>B: Your spot is cancelled
  S->>F: refund.updated / charge.refunded (later)
  F->>DB: record_refund (same refund id: no change)
```

| What goes wrong | What happens, and the code that handles it | Proved by |
|---|---|---|
| The function stops before it reaches Stripe. | The refund owed is already saved; the refund worker sends it. | `tests/functions/refunds_test.ts` › "a refund that never reached Stripe is sent by the retry, once" |
| Stripe makes the refund but the answer is lost. | The retry asks Stripe first and records the refund instead of making another. | `tests/functions/refunds_test.ts` › "a refund Stripe made but the app never recorded is recorded by the retry, not made again" |
| No answer at all from Stripe. | The retry repeats the request with the same key, in case the first went through. | `tests/functions/refunds_test.ts` › "with no answer from Stripe, the next retry repeats the same request" |
| The refund stays pending, then succeeds. | Nothing counts as returned until it succeeds; then it is recorded once. | `tests/functions/refunds_test.ts` › "a pending partial cancellation refund survives retries and settles exactly once" |
| The refund fails before it settles. | `record_refund_failed`: no money is posted, it isn't retried, and coaches see it. | `tests/functions/refunds_test.ts` › "a cancellation refund that fails before settlement never posts money or retries" |
| A refund that succeeded fails days later. | It is undone once and shown to coaches, not sent to the card again. | `tests/functions/refunds_test.ts` › "fails days later is undone once and shown to coaches" |
| Stripe's events arrive twice or out of order. | Every ordering ends with the same ledger. | `tests/functions/refunds_test.ts` › "generated refund event orderings converge after duplicate late-failure delivery" |

## A membership

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant F as Edge Functions
  participant DB as Database
  participant S as Stripe
  B->>F: create-checkout (a plan)
  F->>DB: reserve the Checkout (one per player at a time)
  F->>S: subscription or one-payment Checkout
  B->>S: pays (card, or bank for Annual)
  S->>F: checkout.session.completed
  S->>F: customer.subscription.created / invoice.paid
  F->>DB: apply_subscription, record_membership_invoice
  DB-->>F: membership active, payment recorded once
  Note over S,DB: every month or year
  S->>F: invoice.paid (renewal)
  F->>DB: record_membership_invoice (covered until the new period end)
```

| What goes wrong | What happens, and the code that handles it | Proved by |
|---|---|---|
| A renewal notice arrives before the first charge's. | The membership follows its first paid invoice whatever the order. | `tests/functions/webhook_test.ts` › "a deferred membership Checkout follows its first paid invoice, even if a renewal arrives first" |
| A renewal payment fails. | `payment_failures` records it once (retrying) and the member is emailed once. | `tests/functions/webhook_test.ts` › "a failed renewal is recorded once and emails once" |
| A failed payment's notice arrives after the payment went through. | It is kept as history, already resolved, with no email. | `tests/functions/webhook_test.ts` › "a failed payment's notice that arrives after the payment went through asks for nothing" |
| Stripe gives up retrying. | The failure shows as given up and the membership ends. | `tests/functions/webhook_test.ts` › "when Stripe gives up on a failed renewal, the failure shows as given up and the membership ends" |
| An Annual bank payment fails days later. | The attempt is marked failed; the player gets a banner, an email and an alert. | `tests/functions/membership_checkout_test.ts` › "a failed asynchronous annual payment releases its attempt and reports failure" |
| An Annual bank payment is still clearing. | The membership starts only when it clears, once. | `tests/functions/webhook_test.ts` › "a bank payment waits until it clears, then the membership starts, once" |
| The function loses its save and is called again. | The retry reuses the same Stripe request instead of opening a second Checkout. | `tests/functions/membership_checkout_test.ts` › "a retry after losing the save reuses the same Stripe request" |
