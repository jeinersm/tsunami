// POST /functions/v1/cancel-signup   body: {signup_id, force_refund?}
// A player cancels their own spot or leaves a waitlist; a coach removes someone (force_refund refunds a late cancel).
// cancel_signup_db decides whether a refund is owed; this function only carries it out in Stripe.
import { admin, fail, json, preflight, rpc, stripe, stripeNotReady, userFromRequest } from "../_shared/lib.ts";
import { refundSignup } from "../_shared/refunds.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const body = await req.json().catch(() => ({})) as { signup_id?: string; force_refund?: boolean };
  if (!body.signup_id) return fail("Send signup_id.");

  // If the player is still on the Stripe page for this hold, close it so it cannot be paid after cancelling.
  const { data: s } = await admin.from("signups").select("status, stripe_session_id").eq("id", body.signup_id).maybeSingle();
  if (s?.status === "pending" && s.stripe_session_id) {
    const notReady = stripeNotReady();
    if (notReady) return notReady;
    try {
      await stripe.checkout.sessions.expire(s.stripe_session_id);
    } catch (_e) {
      const cs = await stripe.checkout.sessions.retrieve(s.stripe_session_id).catch(() => null);
      if (cs?.status === "complete") {
        return fail("Your payment just went through. Refresh the page, then cancel again to get a refund.", 409);
      }
    }
  }

  let res: { refund: boolean; payment_intent: string | null; amount: number; pct: number | null; late: boolean; user_id: string };
  try {
    res = await rpc("cancel_signup_db", { p_signup: body.signup_id, p_actor: user.id, p_force_refund: !!body.force_refund });
  } catch (e) {
    return fail((e as Error).message.replace(/^cancel_signup_db: /, ""), 400);
  }
  if (!res.refund || !res.payment_intent) return json({ ok: true, refunded: false, late: res.late, pct: res.pct });

  // amount is what the database says is owed: all of it, or the late-cancel share.
  const outcome = await refundSignup(body.signup_id, res.payment_intent, res.amount);
  return json({
    ok: true, late: res.late, refunded: outcome.ok, refunded_cents: outcome.ok ? res.amount : 0, pct: res.pct,
    message: outcome.ok ? undefined : "Your spot is cancelled, but the refund did not go through. A coach will refund you by hand.",
  });
});
