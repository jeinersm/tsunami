// Buying the bootcamp pack (031_bootcamp_pack.sql). The database decides whether they can buy it, holds the purchase
// while they pay, and puts their account credit toward it first; this only opens Stripe Checkout for what is left.
// The webhook completes it (complete_pack_purchase).
import type Stripe from "npm:stripe@17.7.0";
import { recordRefundFailed, refundFailed, refused } from "./refund_core.ts";
import type { Rpc } from "./types.ts";

const MIN_SESSION_SECONDS = 31 * 60;       // Stripe's minimum is 30 minutes
const MAX_SESSION_SECONDS = 23 * 60 * 60;  // Stripe's maximum is 24 hours

export interface PackDeps {
  rpc: Rpc;
  stripe: { checkout: { sessions: Pick<Stripe["checkout"]["sessions"], "create" | "retrieve" | "expire"> } };
  customer: () => Promise<string>;         // the player's Stripe customer (made on first use)
}

type Purchase = {
  problem: string | null; id: string; status: string; amount_cents: number; credit_cents: number; sessions: number;
  bootcamp: string;
  stripe_session_id: string | null; hold_expires_at: string | null;
};

export type PackResult = { problem?: string; paid?: boolean; credit_cents?: number; url?: string; reused?: boolean };

export async function packCheckout(deps: PackDeps, user: { id: string; email: string }, base: string): Promise<PackResult> {
  const p = await deps.rpc<Purchase>("start_pack_purchase", { p_user: user.id });
  if (p.problem) return { problem: p.problem };
  if (p.status === "paid") return { paid: true, credit_cents: p.credit_cents };

  // One Checkout per purchase, so two taps cannot take two payments. A price that changed since (credit used) closes it.
  if (p.stripe_session_id) {
    try {
      const open = await deps.stripe.checkout.sessions.retrieve(p.stripe_session_id);
      if (open.status === "open" && open.url && open.amount_total === p.amount_cents) return { url: open.url, reused: true };
      if (open.status === "open") await deps.stripe.checkout.sessions.expire(open.id);
    } catch (_e) { /* expired or unknown: make a new one */ }
  }

  const now = Math.floor(Date.now() / 1000);
  const holdEnd = p.hold_expires_at ? Math.floor(new Date(p.hold_expires_at).getTime() / 1000) : now;
  const meta = { kind: "pack", purchase_id: p.id, user_id: user.id };
  const session = await deps.stripe.checkout.sessions.create({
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
        unit_amount: p.amount_cents,
        product_data: {
          name: `SF Tsunami bootcamp pack${p.bootcamp ? ` for ${p.bootcamp}` : ""}: ${p.sessions} sessions, never expires` +
            (p.credit_cents > 0 ? ` ($${(p.credit_cents / 100).toFixed(2)} paid with account credit)` : ""),
        },
      },
    }],
    expires_at: Math.min(now + MAX_SESSION_SECONDS, Math.max(now + MIN_SESSION_SECONDS, holdEnd)),
    success_url: `${base}/?pack=${p.id}#account`,
    cancel_url: `${base}/#account`,
  });
  await deps.rpc("pack_checkout_opened", { p_purchase: p.id, p_session: session.id });
  return { url: session.url ?? undefined };
}

// An admin refunds a pack (refund-payment {pack_purchase_id}). The database works out the pro-rata share and reserves it
// (the sessions, the card part and the credit part) until the refund is recorded here or Stripe says it failed, so a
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
          payment_intent: plan.payment_intent, amount: plan.card_cents,
          metadata: { kind: "pack", pack_purchase_id: args.purchaseId, pack_refund_key: plan.idempotency_key },
        }, { idempotencyKey: plan.idempotency_key });
      } catch (e) {
        // Refused outright (say, too little in the Stripe balance), so no refund was made. Stripe repeats a saved answer
        // for a day: let the plan go, so the next try is a new request. Anything less certain keeps the plan.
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
      throw new PackRefundOpen("Stripe did not complete the card refund. Start a new refund from the member's credits.");
    }
    if (refund.status !== "succeeded") throw new PackRefundOpen("Stripe is still processing the card refund. Try again later.");
    refundId = refund.id;
    card = refund.amount;
  }
  return await deps.rpc<PackRefundResult>("record_pack_refund",
    { p_purchase: args.purchaseId, p_actor: args.actor, p_refund: refundId, p_card: card });
}
