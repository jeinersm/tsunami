# Formal Booking Concurrency Model

`booking_concurrency.tla` models Tsunami's practice booking state machine and waitlist-first `confirm_paid()` rule across concurrent `claim_spot`, `expire_holds`, `promote_waitlist`, and asynchronous Stripe webhook deliveries.

## Checking with TLC

With TLA+ tools installed locally (`tla2tools.jar`):

```bash
java -cp tla2tools.jar tlc2.TLC docs/formal/booking_concurrency.tla
```

Key invariants verified:
- `NoOverbook`: confirmed bookings plus live holds never exceed `Cap`.
- `NoLostWaitlistOrder`: every player in `waitOrder` remains in `waitlist` status in FIFO order.
- `LockOrderSafe`: lock acquisition respects the strict total order `practices -> signups -> advisory_buckets`.
