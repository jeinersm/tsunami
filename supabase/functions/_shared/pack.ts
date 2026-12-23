import {
  bookingCheckout,
  type BookingCheckoutSessions,
  createOrRecoverSession,
  findReservedSession,
  type Reservation,
} from "./booking_checkout.ts";
// Buying the bootcamp pack (031_bootcamp_pack.sql). The database decides whether they can buy it, holds the purchase
// while they pay, and puts their account credit toward it first; this only opens Stripe Checkout for what is left.
// The webhook completes it (complete_pack_purchase).
import type Stripe from "npm:stripe@17.7.0";
import { recordRefundFailed, refundFailed, refused } from "./refund_core.ts";
import type { Rpc } from "./types.ts";

const MIN_SESSION_SECONDS = 31 * 60; // Stripe's minimum is 30 minutes
const MAX_SESSION_SECONDS = 23 * 60 * 60; // Stripe's maximum is 24 hours

export interface PackDeps {
  rpc: Rpc;
  stripe: { checkout: { sessions: BookingCheckoutSessions } };
  customer: () => Promise<string>; // the player's Stripe customer (made on first use)
}

type Purchase = {
  problem: string | null;
  id: string;
  status: string;
  amount_cents: number;
  credit_cents: number;
  sessions: number;
  bootcamp: string;
  stripe_session_id: string | null;
  hold_expires_at: string | null;
  reconcile_checkout?: boolean;
};

export type PackResult = { problem?: string; paid?: boolean; credit_cents?: number; url?: string; reused?: boolean };

type PackCheckoutReconciliation = {
  problem: string | null;
  reservation_id: string | null;
  reservation_session_id: string | null;
  session_id: string | null;
  params: Reservation["params"];
  stripe_customer_id: string | null;
  created_at: string | null;
};

const PACK_CHECKOUT_REVIEW =
  "We could not confirm your previous bootcamp checkout. Contact the club before paying again.";

export async function reconcileExpiredPackCheckout(
  deps: Pick<PackDeps, "rpc" | "stripe">,
  purchaseId: string,
  review?: { actor: string; reservationId?: string; stripeCase?: string },
): Promise<{ problem: string } | null> {
  const state = await deps.rpc<PackCheckoutReconciliation>("pack_checkout_reconciliation", {
    p_purchase: purchaseId,
  });
  if (state.problem) return { problem: review ? state.problem : PACK_CHECKOUT_REVIEW };
  if (review?.stripeCase && review.reservationId !== state.reservation_id) {
    return { problem: "The checkout changed. Refresh the report before recording a resolution." };
  }

  let session: Stripe.Checkout.Session | null = null;
  const sessions = deps.stripe.checkout.sessions;
  if (state.session_id) {
    session = await sessions.retrieve(state.session_id);
  } else if (state.reservation_id && state.stripe_customer_id && state.created_at) {
    const reservation: Reservation = {
      id: state.reservation_id,
      session_id: state.reservation_session_id,
      params: state.params,
      stripe_customer_id: state.stripe_customer_id,
      created_at: state.created_at,
    };
    if (!review && reservation.params) {
      session = await createOrRecoverSession(sessions, reservation);
    } else {
      session = await findReservedSession(sessions, reservation);
    }
  }

  if (!session) {
    if (review?.stripeCase && state.reservation_id && state.stripe_customer_id && state.created_at) {
      const released = await deps.rpc<boolean>("release_uncreated_pack_checkout", {
        p_purchase: purchaseId,
        p_reservation: state.reservation_id,
        p_actor: review.actor,
        p_stripe_case: review.stripeCase,
      });
      if (released) return null;
      return { problem: "The checkout could not be released. Refresh the report and review its Stripe history." };
    }
    return {
      problem: review
        ? "Stripe returned no matching checkout. Keep the hold until Stripe confirms no session was created."
        : PACK_CHECKOUT_REVIEW,
    };
  }
  if (session.status === "complete" || session.payment_status === "paid") {
    return {
      problem: review
        ? "The checkout completed in Stripe. Check its payment and webhook delivery before resolving the hold."
        : "The previous bootcamp checkout completed. Wait for payment confirmation before trying again.",
    };
  }
  if (session.status === "open") {
    try {
      await sessions.expire(session.id);
    } catch (error) {
      session = await sessions.retrieve(session.id);
      if (session.status === "open") throw error;
    }
    session = await sessions.retrieve(session.id);
  }
  if (session.status !== "expired" || session.payment_status !== "unpaid") {
    return {
      problem: review
        ? "Stripe has not confirmed that the checkout expired unpaid. Check its payment in Stripe."
        : PACK_CHECKOUT_REVIEW,
    };
  }

  const released = await deps.rpc<boolean>("finish_expired_pack_checkout", {
    p_purchase: purchaseId,
    p_reservation: state.reservation_id,
    p_session: session.id,
  });
  if (!released) return { problem: "The previous bootcamp checkout changed while it was being confirmed. Try again." };
  return null;
}

export async function packCheckout(
  deps: PackDeps,
  user: { id: string; email: string },
  base: string,
): Promise<PackResult> {
  let p: Purchase | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    p = await deps.rpc<Purchase>("start_pack_purchase", { p_user: user.id });
    if (p.problem) return { problem: p.problem };
    if (p.status === "paid") return { paid: true, credit_cents: p.credit_cents };
    if (!p.reconcile_checkout) break;
    const reconciliation = await reconcileExpiredPackCheckout(deps, p.id);
    if (reconciliation) return reconciliation;
  }
  if (!p || p.reconcile_checkout) {
    return { problem: "The previous bootcamp checkout changed while it was being confirmed. Try again." };
  }
  const purchase = p;

  const now = Math.floor(Date.now() / 1000);
  const holdEnd = purchase.hold_expires_at ? Math.floor(new Date(purchase.hold_expires_at).getTime() / 1000) : now;
  const meta = { kind: "pack", purchase_id: purchase.id, user_id: user.id };
  const result = await bookingCheckout(deps, "pack", purchase.id, purchase.stripe_session_id, {
    mode: "payment",
    // Cards and Link only, like a practice: a bank debit takes days, longer than the purchase is held.
    payment_method_types: ["card"],
    customer: await deps.customer(),
    client_reference_id: p.id,
    metadata: meta,
    payment_intent_data: { metadata: meta, receipt_email: user.email },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: purchase.amount_cents,
        product_data: {
          name:
            `SF Tsunami bootcamp pack${
              purchase.bootcamp ? ` for ${purchase.bootcamp}` : ""
            }: ${purchase.sessions} sessions, never expires` +
            (purchase.credit_cents > 0
              ? ` ($${(purchase.credit_cents / 100).toFixed(2)} paid with account credit)`
              : ""),
        },
      },
    }],
    expires_at: Math.min(now + MAX_SESSION_SECONDS, Math.max(now + MIN_SESSION_SECONDS, holdEnd)),
    success_url: `${base}/?pack={CHECKOUT_SESSION_ID}#account`,
    cancel_url: `${base}/#account`,
  });
  if (!result.session) return { problem: result.problem };
  const session = result.session;
  return { url: session.url ?? undefined, reused: result.reused };
}

// An admin refunds a pack (refund-payment {pack_purchase_id}). The database works out the pro-rata share and reserves
// it (the sessions, the card part and the credit part) until the refund is recorded here or Stripe says it failed, so a
// retry at any time is the same refund. With no card part (paid with account credit), nothing goes to Stripe.
export type PackRefundResult = { already?: boolean; card_cents: number; credit_cents: number; sessions: number };
// Stripe has the refund but it is not through, or it failed: the message is for the admin.
export class PackRefundOpen extends Error {}

type PackRefundPlan = { card_cents: number; payment_intent: string | null; idempotency_key: string };

export async function packRefund(
  deps: { rpc: Rpc; stripe: { refunds: Pick<Stripe["refunds"], "create" | "list" | "retrieve"> } },
  args: { purchaseId: string; actor: string },
): Promise<PackRefundResult> {
  const { refunds } = deps.stripe;
  const plan = await deps.rpc<PackRefundPlan>("pack_refund_plan", { p_purchase: args.purchaseId, p_actor: args.actor });
  let refundId: string | null = null, card = 0;
  if (plan.card_cents > 0 && plan.payment_intent) {
    // Stripe forgets idempotency keys after a day, so its own list is what finds a refund whose reply was lost.
    let refund: Stripe.Refund | undefined;
    let cursor: string | undefined;
    do {
      const page = await refunds.list({ payment_intent: plan.payment_intent, limit: 100, starting_after: cursor });
      refund = page.data.find((item) => item.metadata?.pack_refund_key === plan.idempotency_key);
      cursor = page.has_more ? page.data.at(-1)?.id : undefined;
    } while (!refund && cursor);
    if (!refund) {
      try {
        refund = await refunds.create({
          payment_intent: plan.payment_intent,
          amount: plan.card_cents,
          metadata: { kind: "pack", pack_purchase_id: args.purchaseId, pack_refund_key: plan.idempotency_key },
        }, { idempotencyKey: plan.idempotency_key });
      } catch (e) {
        // Refused outright (say, too little in the Stripe balance), so no refund was made. Stripe repeats a saved
        // answer for a day: let the plan go, so the next try is a new request. Anything less certain keeps the plan.
        if (refused(e) && (e as { statusCode: number }).statusCode < 500) {
          await deps.rpc("release_failed_pack_refund", { p_purchase: args.purchaseId, p_key: plan.idempotency_key });
        }
        throw e;
      }
    }
    if (refund.status !== "succeeded") refund = await refunds.retrieve(refund.id);
    if (refundFailed(refund)) {
      // Recorded now, not when Stripe's event arrives: by then the pack may have been refunded again.
      await recordRefundFailed(deps.rpc, refund);
      throw new PackRefundOpen(
        "Stripe did not complete the card refund. Start a new refund from the member's credits.",
      );
    }
    if (refund.status !== "succeeded") {
      throw new PackRefundOpen("Stripe is still processing the card refund. Try again later.");
    }
    refundId = refund.id;
    card = refund.amount;
  }
  return await deps.rpc<PackRefundResult>("record_pack_refund", {
    p_purchase: args.purchaseId,
    p_actor: args.actor,
    p_refund: refundId,
    p_card: card,
  });
}
