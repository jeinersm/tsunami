// Refund logic with Stripe and the database passed in, so tests can run it with a fake Stripe and a real database.
// The database decides what is owed (cancel_signup_db, coach_refund_plan); this only carries it out and records it.
import type Stripe from "npm:stripe@17.7.0";
import { idOf, type Rpc } from "./types.ts";

export interface RefundDeps {
  stripe: Pick<Stripe, "refunds" | "invoices">;
  rpc: Rpc;
}

// Refund `amount` of a signup's payment (all of it, or the late-cancel share). The idempotency key makes a retry
// (double click, function restart) return the same refund instead of making a second one.
export async function refundSignupWith(deps: RefundDeps, signupId: string, paymentIntent: string, amount: number): Promise<{ ok: boolean }> {
  try {
    const refund = await deps.stripe.refunds.create(
      { payment_intent: paymentIntent, amount, metadata: { signup_id: signupId } },
      { idempotencyKey: `refund-${signupId}` },
    );
    await deps.rpc("record_refund", { p_signup: signupId, p_refund: refund.id, p_amount: refund.amount, p_ok: true });
    return { ok: true };
  } catch (e) {
    console.error(`refund for signup ${signupId} failed`, e);
    await deps.rpc("record_refund", { p_signup: signupId, p_refund: null, p_amount: amount, p_ok: false }).catch(() => {});
    return { ok: false };
  }
}

// A coach refunds some or all of any payment from the Payments screen. request_id comes from the browser, one per
// click, so a retried request returns the same refund.
export async function coachRefund(
  deps: RefundDeps,
  args: { paymentId: string; amount: number; requestId: string; actor: string },
): Promise<{ refund: string; amount: number; remaining: number }> {
  const plan = await deps.rpc<{ stripe_id: string; payment_intent: string | null; amount: number; remaining: number }>(
    "coach_refund_plan", { p_payment: args.paymentId, p_actor: args.actor, p_amount: args.amount });
  let intent = plan.payment_intent;
  if (!intent && plan.stripe_id.startsWith("in_")) {
    // Membership invoices recorded before payment intents were saved: ask Stripe which payment paid the invoice.
    const inv = await deps.stripe.invoices.retrieve(plan.stripe_id);
    intent = idOf((inv as unknown as { payment_intent?: string | { id: string } | null }).payment_intent);
  }
  if (!intent) throw new Error("This payment has nothing in Stripe to refund.");
  const refund = await deps.stripe.refunds.create(
    { payment_intent: intent, amount: plan.amount, metadata: { payment_id: args.paymentId, refunded_by: args.actor } },
    { idempotencyKey: `coach-refund-${args.requestId}` },
  );
  await deps.rpc("record_payment_refund", { p_payment: args.paymentId, p_refund: refund.id, p_amount: refund.amount });
  // Activity log for coaches (once per refund, even when the coach's click is retried).
  await deps.rpc("log_refund", { p_payment: args.paymentId, p_actor: args.actor, p_amount: refund.amount, p_refund: refund.id })
    .catch((e) => console.error("activity log skipped", e));
  return { refund: refund.id, amount: refund.amount, remaining: plan.remaining };
}
