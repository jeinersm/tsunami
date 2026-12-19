// Refund logic with Stripe and the database passed in, so tests can run it with a fake Stripe and a real database.
// The database decides what is owed (refunds_due, coach_refund_plan); this only carries it out and records it.
import type Stripe from "npm:stripe@17.7.0";
import { idOf, type Rpc } from "./types.ts";

export interface RefundDeps {
  stripe: Pick<Stripe, "refunds" | "invoices">;
  rpc: Rpc;
}

interface RefundDue {
  signup_id: string;
  payment_intent: string;
  amount_cents: number;
  tries: number;
}

// Stripe answered, and that answer is final for this request. Not so for no answer at all, or for "this request is
// already running": the refund may still be on its way, so the next attempt must repeat the same request.
export const refused = (e: unknown) => {
  const { type, statusCode } = e as { type?: string; statusCode?: number };
  return !!statusCode && statusCode !== 409 && statusCode !== 429 && type !== "StripeIdempotencyError";
};

// Stripe accepted this refund and has taken it back since: it failed, or someone cancelled it in the dashboard.
export const refundFailed = (r: Pick<Stripe.Refund, "status">) => r.status === "failed" || r.status === "canceled";

// The database undoes the refund once, however often it is told, and lists it for the coaches
// (20261219024344_late_refund_failures.sql). known is false when the payment was not taken by this app.
export const recordRefundFailed = (rpc: Rpc, r: Stripe.Refund) =>
  rpc<{ known: boolean; already?: boolean }>("record_refund_failed", {
    p_refund: r.id, p_intent: idOf(r.payment_intent), p_amount: r.amount,
    p_reason: r.failure_reason ?? r.status, p_meta: r.metadata ?? {},
  });

// Sends what a cancelled signup is still owed, if anything. Safe to repeat at any time, after any interruption:
// refunds_due (20261219011538_refunds_owed.sql) says what is left, and anything Stripe already sent is recorded first.
export async function refundSignupWith(deps: RefundDeps, signupId: string): Promise<{ ok: boolean }> {
  const due = async () => (await deps.rpc<RefundDue[]>("refunds_due", { p_signup: signupId }))[0];
  let attempt: number | null = null;   // set once the refund is being asked for
  try {
    const owed = await due();
    if (!owed) return { ok: true };
    // A refund whose reply was lost, or one made by hand in Stripe, may not be recorded here yet. Stripe forgets
    // idempotency keys after a day, so its own list is what stops a second refund.
    const { data: inStripe } = await deps.stripe.refunds.list({ payment_intent: owed.payment_intent, limit: 100 });
    for (const r of inStripe.filter((r) => r.status !== "failed" && r.status !== "canceled")) {
      await deps.rpc("record_refund_for_intent", { p_intent: owed.payment_intent, p_refund: r.id, p_amount: r.amount });
    }
    const left = await due();
    if (!left) return { ok: true };
    // Two attempts at the same moment see the same list and tries, so they share a key and Stripe makes one refund.
    attempt = left.tries;
    const refund = await deps.stripe.refunds.create(
      { payment_intent: left.payment_intent, amount: left.amount_cents, metadata: { signup_id: signupId } },
      { idempotencyKey: `refund-${signupId}-${inStripe.length}-${attempt}` },
    );
    await deps.rpc("record_refund", { p_signup: signupId, p_refund: refund.id, p_amount: refund.amount, p_ok: true });
    return { ok: true };
  } catch (e) {
    console.error(`refund for signup ${signupId} failed`, e);
    await (attempt !== null && refused(e)
      ? deps.rpc("record_refund_refused", { p_signup: signupId, p_try: attempt })
      : deps.rpc("record_refund", { p_signup: signupId, p_refund: null, p_amount: 0, p_ok: false })).catch(() => {});
    return { ok: false };
  }
}

// Every refund still owed, up to `limit` a run (send-refunds: hourly, or an admin's click).
export async function sendOwedRefunds(deps: RefundDeps, limit: number): Promise<{ done: number; failed: number }> {
  const out = { done: 0, failed: 0 };
  for (const r of (await deps.rpc<RefundDue[]>("refunds_due", {})).slice(0, limit)) {
    if ((await refundSignupWith(deps, r.signup_id)).ok) out.done++;
    else out.failed++;
  }
  return out;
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
