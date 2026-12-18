// Buying the bootcamp pack (031_bootcamp_pack.sql). The database decides whether they can buy it, holds the purchase
// while they pay, and puts their account credit toward it first; this only opens Stripe Checkout for what is left.
// The webhook completes it (complete_pack_purchase).
import type Stripe from "npm:stripe@17.7.0";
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
    success_url: `${base}/?pack=paid#account`,
    cancel_url: `${base}/#account`,
  });
  await deps.rpc("pack_checkout_opened", { p_purchase: p.id, p_session: session.id });
  return { url: session.url ?? undefined };
}

// An admin refunds a pack (refund-payment {pack_purchase_id}). The database works out the pro-rata share and keeps the
// plan, with its Stripe idempotency key, for an hour, so a retry after a failure sends Stripe the same refund and gets
// the same one back. With no card part (paid with account credit), nothing goes to Stripe.
export type PackRefundResult = { already?: boolean; card_cents: number; credit_cents: number; sessions: number };
export async function packRefund(
  deps: { rpc: Rpc; stripe: { refunds: Pick<Stripe["refunds"], "create"> } },
  args: { purchaseId: string; actor: string },
): Promise<PackRefundResult> {
  const plan = await deps.rpc<{ card_cents: number; payment_intent: string | null; idempotency_key: string }>(
    "pack_refund_plan", { p_purchase: args.purchaseId, p_actor: args.actor });
  let refundId: string | null = null, card = 0;
  if (plan.card_cents > 0 && plan.payment_intent) {
    const refund = await deps.stripe.refunds.create(
      {
        payment_intent: plan.payment_intent, amount: plan.card_cents,
        metadata: { kind: "pack", pack_purchase_id: args.purchaseId, refunded_by: args.actor },
      },
      { idempotencyKey: plan.idempotency_key },
    );
    refundId = refund.id;
    card = refund.amount;
  }
  return await deps.rpc<PackRefundResult>("record_pack_refund",
    { p_purchase: args.purchaseId, p_actor: args.actor, p_refund: refundId, p_card: card });
}
