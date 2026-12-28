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
import { reconcileExpiredPackCheckout } from "../_shared/pack.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STRIPE_CASE = /^[A-Za-z0-9_-]{6,100}$/;

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  const notReady = stripeNotReady();
  if (notReady) return notReady;

  const body = await req.json().catch(() => null);
  if (typeof body?.purchase_id !== "string" || !UUID.test(body.purchase_id)) {
    return fail("Send a valid pack purchase ID.");
  }
  if (
    body.stripe_case !== undefined && (
      typeof body.stripe_case !== "string" || !STRIPE_CASE.test(body.stripe_case) ||
      typeof body.reservation_id !== "string" || !UUID.test(body.reservation_id)
    )
  ) {
    return fail("Send the Stripe support case ID and the checkout reservation ID.");
  }
  try {
    const result = await reconcileExpiredPackCheckout({ rpc, stripe }, body.purchase_id, {
      actor: caller.user.id,
      reservationId: body.reservation_id,
      stripeCase: body.stripe_case,
    });
    return result ? fail(result.problem, 409) : json({ ok: true });
  } catch (e) {
    console.error("reconcile-pack-checkout failed", e instanceof Error ? e.name : "unknown");
    return fail("Could not verify the checkout in Stripe. The hold was kept. Try the check again.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
