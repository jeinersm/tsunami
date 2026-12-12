// POST /functions/v1/refund-payment   body: {payment_id, amount_cents, request_id}   (coaches only)
// Refunds some or all of a payment from Coach tools, Payments. coach_refund_plan checks the amount against what is left.
import { fail, json, preflight, profileOf, rpc, stripe, stripeNotReady, userFromRequest } from "../_shared/lib.ts";
import { coachRefund } from "../_shared/refund_core.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const profile = await profileOf(user.id);
  if (profile?.role !== "coach") return fail("Coaches only.", 403);
  const body = await req.json().catch(() => ({})) as { payment_id?: string; amount_cents?: number; request_id?: string };
  if (!body.payment_id || !Number.isInteger(body.amount_cents) || !/^[A-Za-z0-9-]{8,64}$/.test(body.request_id ?? "")) {
    return fail("Send payment_id, amount_cents and request_id.");
  }
  try {
    const r = await coachRefund({ stripe, rpc }, {
      paymentId: body.payment_id, amount: body.amount_cents!, requestId: body.request_id!, actor: user.id,
    });
    return json({ ok: true, ...r });
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (msg.startsWith("coach_refund_plan: ")) return fail(msg.slice("coach_refund_plan: ".length), 400);
    console.error("refund-payment failed", e);
    const stripeMsg = (e as { type?: string }).type?.startsWith("Stripe") ? ` Stripe said: ${msg}` : "";
    return fail(`The refund did not go through.${stripeMsg}`, 502);
  }
});
