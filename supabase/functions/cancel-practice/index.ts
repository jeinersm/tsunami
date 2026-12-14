// POST /functions/v1/cancel-practice   body: {practice_id}   (coaches only)
// cancel_practice_db cancels the practice and every signup, and returns the Stripe payments to refund.
import { callerFromRequest, fail, json, preflight, rpc, TWO_STEP_NEEDED } from "../_shared/lib.ts";
import { refundSignup } from "../_shared/refunds.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  // A coach, signed in with two-step verification in this session (see _shared/claims.ts).
  if (!caller.isCoach) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Coaches only.", 403);
  const user = caller.user;
  const body = await req.json().catch(() => ({})) as { practice_id?: string };
  if (!body.practice_id) return fail("Send practice_id.");

  let res: { refunds: { signup_id: string; payment_intent: string; amount: number }[] };
  try {
    res = await rpc("cancel_practice_db", { p_practice: body.practice_id, p_actor: user.id });
  } catch (e) {
    return fail((e as Error).message.replace(/^cancel_practice_db: /, ""), 400);
  }

  const failed: string[] = [];
  for (const r of res.refunds) {
    const outcome = await refundSignup(r.signup_id, r.payment_intent, r.amount);
    if (!outcome.ok) failed.push(r.signup_id);
  }
  return json({ ok: true, refunded: res.refunds.length - failed.length, failed });
});
