// POST /functions/v1/discount-sync   (coaches only)
// Coach tools call this after saving a discount code. Codes are saved by the database (coach_save_discount_code);
// this then tells Stripe about memberships that must stop renewing because their code ended, or may renew again.
import { fail, json, preflight, profileOf, rpc, stripe, stripeNotReady, userFromRequest } from "../_shared/lib.ts";
import { syncCodeSubscriptions } from "../_shared/discounts.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const profile = await profileOf(user.id);
  if (profile?.role !== "coach") return fail("Coaches only.", 403);
  try {
    const r = await syncCodeSubscriptions({ stripe, rpc });
    if (r.failed.length) return fail(`Stripe did not take ${r.failed.length} change(s). Save the code again to retry.`, 502, r);
    return json({ ok: true, ...r });
  } catch (e) {
    console.error("discount-sync failed", e);
    return fail("Could not update memberships in Stripe. Save the code again to retry.", 502);
  }
});
