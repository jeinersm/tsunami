# 0004. Each Stripe message is recorded once

**Decided:** December 2026.

**Decision.** Stripe may send the same message more than once, late, or out of order, and a request to Stripe can be
lost after Stripe acted on it. So:
- `payments.stripe_id` is unique, and every insert is `on conflict (stripe_id) do nothing`: a repeated charge or refund
  message finds its row and changes nothing.
- Memberships are unique on `stripe_subscription_id`; a per-member lock stops "subscription created" and "updated"
  arriving together from adding two.
- Every request to Stripe that creates something carries an idempotency key (for example `refund-<payment intent>`),
  so a retry returns the first result instead of acting twice.
- A refund is owed in the database before it is sent (`signups.refund_owed_cents`). The hourly `refund-retry` job
  checks what Stripe already refunded and sends only the rest.

**Turned down.** A table of processed Stripe event ids. It would catch an exact repeat, but not the same fact arriving
in two different events (a refund reported by both `charge.refunded` and `refund.updated`), which the unique Stripe
ids do catch.

**Why.** Money must never be recorded twice or refunded twice, whatever Stripe or the network does.

**What it costs.** Receipt numbers can skip: a repeated message uses up a number before the conflict is found. Numbers
never repeat. Seen in the hosted renewal rehearsal (Dec 21): receipts went from 1509 to 1512.
