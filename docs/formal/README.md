# Formal booking model

`booking_concurrency.tla` models one practice and one signup role. TLC explores the orders in which claims,
cancellations, hold deadlines, the hold worker and Stripe deliveries can occur around the practice lock. The
checked configuration gives three players one place and up to two attempts per player, including a covered
player who can be promoted directly. Each attempt has its own signup row and Checkout decision.

The model checks capacity, one active signup per player, waitlist order and priority, and stable payment
decisions. It distinguishes a hold that has just lapsed from one the database has already expired. This lets
TLC check both a delivery that first processes the lapsed hold and a delivery that follows the worker or a new
claim. Closing the practice or canceling an attempt prevents an open Checkout from reviving it.

The model treats each database transaction on the practice as atomic. Clock rules (including the last 30 minutes, when an
open spot goes to the first to claim it), ineligible waitlist entries, credit and refund amounts, and lock ordering across practices are covered by the
[SQL and concurrency tests](../testing.md) and the [generated booking sequences](../booking-state-transitions.md#tests).

## Run the model

The Database job runs this model using the pinned [TLA+ tools release](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4).
To run it locally with that release's `tla2tools.jar` and Java, run from the repository root:

```bash
java -Xmx512m -XX:+UseParallelGC -jar /path/to/tla2tools.jar -workers 2 \
  -metadir "$(mktemp -d)" docs/formal/booking_concurrency.tla
```

TLC reads `booking_concurrency.cfg` next to the model and exits with a counterexample if a property fails.
A closed practice can finish with no further moves, so the configuration allows terminal states.
