// POST /functions/v1/cancel-signup   body: {signup_id, force_refund?}
// A player cancels their own spot or leaves a waitlist; a coach removes someone (force_refund refunds a late cancel).
// cancel_signup_db decides whether a refund is owed; this function only carries it out in Stripe.
import {
  admin,
  callerFromRequest,
  fail,
  json,
  preflight,
  rpc,
  stripe,
  stripeNotReady,
  TWO_STEP_NEEDED,
  withCors,
} from "../_shared/lib.ts";
import { refundSignup } from "../_shared/refunds.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  const body = await req.json().catch(() => ({})) as {
    signup_id?: string;
    force_refund?: boolean;
    quote?: Record<string, unknown>;
  };
  if (!body.signup_id) return fail("Send signup_id.");

  // Only the player who holds the signup, or a coach signed in with two-step verification, may change it. Checked
  // first, so nobody can close another player's open Stripe page by sending their signup id.
  const { data: s } = await admin.from("signups").select("user_id, status, stripe_session_id").eq("id", body.signup_id)
    .maybeSingle();
  if (!s) return fail("Signup not found.", 404);
  if (s.user_id !== caller.user.id && !caller.isAdmin) {
    return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Not allowed.", 403);
  }
  const forceRefund = caller.isAdmin && !!body.force_refund;
  const quote = s.user_id === caller.user.id && !forceRefund ? body.quote ?? null : null;
  const cancellation = {
    p_signup: body.signup_id,
    p_actor: caller.user.id,
    p_quote: quote,
    p_session: s.stripe_session_id,
    p_status: s.status,
  };
  const changed = "The cancellation details changed. Review the new quote and try again.";
  // If the player is still on the Stripe page for this hold, close it so it cannot be paid after cancelling.
  if (s.status === "pending" && s.stripe_session_id) {
    if (!await rpc("signup_cancellation_matches", cancellation)) return fail(changed, 409);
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

  let res: {
    refund: boolean;
    payment_intent: string | null;
    amount: number;
    pct: number | null;
    late: boolean;
    user_id: string;
  };
  try {
    res = await rpc("cancel_signup_after_checkout_check", { ...cancellation, p_force_refund: forceRefund });
  } catch (e) {
    return fail((e as Error).message.replace(/^cancel_signup_(?:db|with_quote): /, ""), 400);
  }
  if (!res.refund || !res.payment_intent) return json({ ok: true, refunded: false, late: res.late, pct: res.pct });

  // amount is what the database says is owed: all of it, or the late-cancel share. If this stops here, send-refunds
  // finishes it within the hour.
  const outcome = await refundSignup(body.signup_id);
  if (outcome.pending) {
    return json({
      ok: true,
      late: res.late,
      refunded: false,
      refunded_cents: 0,
      refund_pending: true,
      pct: res.pct,
      message: "Your spot is canceled. Stripe is still processing your refund.",
    });
  }
  if (outcome.disputed) {
    return json({
      ok: true,
      late: res.late,
      refunded: false,
      refunded_cents: 0,
      pct: res.pct,
      message:
        "Your spot is canceled. You disputed this payment with your bank, so your bank decides whether you get the money back.",
    });
  }
  if (outcome.needsReview) {
    return json({
      ok: true,
      late: res.late,
      refunded: false,
      refunded_cents: 0,
      pct: res.pct,
      message: "Your spot is canceled, but the refund failed. Contact the club for help.",
    });
  }
  return json({
    ok: true,
    late: res.late,
    refunded: outcome.ok,
    refunded_cents: outcome.ok ? res.amount : 0,
    pct: res.pct,
    message: outcome.ok
      ? undefined
      : "Your spot is canceled, but the refund hasn't gone through yet. It'll be tried again every hour, and the board can see it.",
  });
}

Deno.serve(async (req) => withCors(req, await handle(req)));
