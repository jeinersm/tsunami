// POST /functions/v1/cancel-practice   body: {practice_id}   (coaches only)
// cancel_practice_db cancels the practice and every signup, and returns the Stripe payments to refund. If this stops
// partway, send-refunds finishes the rest within the hour.
import { callerFromRequest, fail, json, preflight, rpc, TWO_STEP_NEEDED, withCors } from "../_shared/lib.ts";
import { refundSignup } from "../_shared/refunds.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  // A coach, signed in with two-step verification in this session (see _shared/claims.ts).
  if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  const user = caller.user;
  const body = await req.json().catch(() => ({})) as { practice_id?: string };
  if (!body.practice_id) return fail("Send practice_id.");

  let res: { refunds: { signup_id: string }[] };
  try {
    res = await rpc("cancel_practice_db", { p_practice: body.practice_id, p_actor: user.id });
  } catch (e) {
    return fail((e as Error).message.replace(/^cancel_practice_db: /, ""), 400);
  }

  const failed: string[] = [];
  let pending = 0;
  for (const r of res.refunds) {
    const outcome = await refundSignup(r.signup_id);
    if (outcome.pending) pending++;
    else if (!outcome.ok) failed.push(r.signup_id);
  }
  return json({ ok: true, refunded: res.refunds.length - failed.length - pending, pending, failed });
}

Deno.serve(async (req) => withCors(req, await handle(req)));
