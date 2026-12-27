// POST /functions/v1/charge-saved-card   body: {signup_id}   (coaches only)
// Charges what a player owes for a spot a coach added them to, to the card they saved, if they allowed coach charges.
import {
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
import { actorHash, createLogger, requestIdFrom } from "../_shared/log.ts";
import { chargeOwed, ChargeProblem } from "../_shared/coach_charge.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const started = Date.now();
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  // owed_charge checks the role; the two-step sign-in is only in the caller's token, so check it here
  // (017_security.sql).
  if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  const user = caller.user;
  const log = createLogger("charge-saved-card", {
    request_id: requestIdFrom(req),
    actor_hash: await actorHash(user.id),
  });
  const body = await req.json().catch(() => ({})) as { signup_id?: string };
  if (!body.signup_id) return fail("Send signup_id.");
  try {
    const res = await chargeOwed({ stripe, rpc }, body.signup_id, user.id);
    log.info("charge_saved_card", { duration_ms: Date.now() - started, outcome: "ok" });
    return json(res);
  } catch (e) {
    if (e instanceof ChargeProblem) {
      log.warn("charge_saved_card_refused", {
        duration_ms: Date.now() - started,
        outcome: "refused",
        details: { status: e.status },
      });
      return fail(e.message, e.status);
    }
    log.error("charge_saved_card_failed", { duration_ms: Date.now() - started, outcome: "error", error: e });
    return fail(
      "We couldn't confirm whether the charge went through. Try again to check, or review it in Stripe before sending a Pay link.",
      502,
    );
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
