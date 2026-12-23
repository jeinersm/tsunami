# 0003. Stripe Checkout, not our own payment form

**Decided:** December 2026.

**Decision.** Every payment happens on a Stripe-hosted Checkout page; changes to a saved card or a subscription happen
in Stripe's billing portal. The app never sees a card or bank number.

**Turned down.**
- Stripe Elements (a card form inside our page): more code, and our page would carry card data, which brings PCI work.
- Keeping TeamUp's payments: the point of the project is to stop paying for TeamUp.

**Why.** Checkout handles cards, Apple Pay, Google Pay, Link and US bank accounts (ACH), receipts and 3-D Secure with
no work from us. The club stays at the lightest PCI level.

**What it costs.**
- The player leaves the site to pay. The return page is never trusted as proof of payment: the app waits for Stripe's
  signed webhook ([0004](0004-each-stripe-message-once.md)).
- A spot is held for 35 minutes while the player is on Stripe's page, and a payment that arrives after the hold ended
  for a spot that is gone is refunded in full automatically.
