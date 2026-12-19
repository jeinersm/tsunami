// POST /functions/v1/send-refunds   (pg_cron through public.request_refund_send, with x-cron-token; or an admin)
// Sends the refunds that cancellations still owe (refunds_due in 20261219011538_refunds_owed.sql; see
// _shared/refund_core.ts). The cron token is the money check's (secret MONEY_CHECK_TOKEN, Vault money_check_token).
import { callerFromRequest, fail, json, preflight, stripeNotReady, TWO_STEP_NEEDED } from "../_shared/lib.ts";
import { sendRefunds } from "../_shared/refunds.ts";

const TOKEN = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";

function sameToken(given: string): boolean {
  if (!TOKEN || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < TOKEN.length; i++) diff |= TOKEN.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(req.headers.get("x-cron-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  }
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  try {
    return json(await sendRefunds(50));
  } catch (e) {
    console.error("send-refunds failed", e);
    return fail("Could not send the refunds. They will be tried again within the hour.", 502);
  }
});
