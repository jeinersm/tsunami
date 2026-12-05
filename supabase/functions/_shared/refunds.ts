// Refund a confirmed practice payment and record the outcome on the signup.
// The idempotency key makes a retry (double click, function restart) return the same refund instead of a second one.
import { rpc, stripe } from "./lib.ts";

export async function refundSignup(signupId: string, paymentIntent: string, amount: number): Promise<{ ok: boolean }> {
  try {
    const refund = await stripe.refunds.create(
      { payment_intent: paymentIntent, metadata: { signup_id: signupId } },
      { idempotencyKey: `refund-${signupId}` },
    );
    await rpc("record_refund", { p_signup: signupId, p_refund: refund.id, p_amount: refund.amount, p_ok: true });
    return { ok: true };
  } catch (e) {
    console.error(`refund for signup ${signupId} failed`, e);
    await rpc("record_refund", { p_signup: signupId, p_refund: null, p_amount: amount, p_ok: false }).catch(() => {});
    return { ok: false };
  }
}
