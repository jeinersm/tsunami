// POST /functions/v1/billing-portal   Returns {url} for the Stripe Billing Portal, where members change or cancel.
import {
  ensureCustomer,
  fail,
  json,
  preflight,
  profileOf,
  returnUrlFor,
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
  if (!profile?.stripe_customer_id) {
    return fail("You have no billing account yet. It is created the first time you pay.", 400);
  }
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: await ensureCustomer(profile),
      return_url: `${returnUrlFor(req)}/#account`,
    });
    return json({ url: session.url });
  } catch (e) {
    console.error("billing-portal failed", e);
    return fail("Could not open billing. Check that the Stripe customer portal is turned on.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
