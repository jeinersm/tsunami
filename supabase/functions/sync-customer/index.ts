// POST /functions/v1/sync-customer   Gives Stripe the signed-in player's current name, for later receipts and invoices.
// The Account page calls it after saving their details. Someone who has never paid has no Stripe customer to change.
import {
  customerName,
  fail,
  json,
  preflight,
  profileOf,
  stripe,
  stripeNotReady,
  userFromRequest,
  withCors,
} from "../_shared/lib.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const profile = await profileOf(user.id);
  if (!profile?.stripe_customer_id) return json({ ok: true });
  try {
    await stripe.customers.update(profile.stripe_customer_id, { name: customerName(profile) });
    return json({ ok: true });
  } catch (e) {
    console.error("sync-customer failed", e);
    return fail("Could not update your name at Stripe.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
