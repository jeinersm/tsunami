// POST /functions/v1/create-checkout   body: {signup_id} for a practice, or {plan_id} for a membership. Returns {url}.
// The database already decided the price and held the spot (claim_spot / promote_waitlist); this only opens Stripe Checkout.
import type Stripe from "npm:stripe@17.7.0";
import { admin, ensureCustomer, fail, json, pacificDate, preflight, profileOf, returnUrlFor, SITE_URL, stripe, stripeNotReady, userFromRequest } from "../_shared/lib.ts";

const MIN_SESSION_SECONDS = 31 * 60;       // Stripe's minimum is 30 minutes
const MAX_SESSION_SECONDS = 23 * 60 * 60;  // Stripe's maximum is 24 hours

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (!SITE_URL) return fail("SITE_URL is not set on the server.", 500);
  const notReady = stripeNotReady();
  if (notReady) return notReady;

  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const profile = await profileOf(user.id);
  if (!profile) return fail("No profile for this account.", 400);
  const body = await req.json().catch(() => ({})) as { signup_id?: string; plan_id?: string };

  try {
    const base = returnUrlFor(req);
    if (body.signup_id) return await practiceCheckout(body.signup_id, profile, base);
    if (body.plan_id) return await membershipCheckout(body.plan_id, profile, base);
    return fail("Send signup_id or plan_id.");
  } catch (e) {
    console.error("create-checkout failed", e);
    return fail("Could not start checkout. Try again.", 502);
  }
});

type Profile = NonNullable<Awaited<ReturnType<typeof profileOf>>>;

async function practiceCheckout(signupId: string, profile: Profile, base: string) {
  const { data: s } = await admin.from("signups")
    .select("id, user_id, status, amount_cents, hold_expires_at, stripe_session_id, practices(title, name, kind, starts_at)")
    .eq("id", signupId).maybeSingle();
  if (!s || s.user_id !== profile.id) return fail("Signup not found.", 404);
  if (s.status !== "pending") return fail("This spot is not waiting for payment.", 409);
  const holdEnd = s.hold_expires_at ? new Date(s.hold_expires_at).getTime() : 0;
  if (holdEnd <= Date.now()) return fail("Your hold on this spot expired. Tap the practice again.", 409);
  if (!(s.amount_cents > 0)) return fail("Nothing to pay for this spot.", 409);

  // One Checkout per hold: reuse an open session so two tabs cannot take two payments.
  if (s.stripe_session_id) {
    try {
      const open = await stripe.checkout.sessions.retrieve(s.stripe_session_id);
      if (open.status === "open" && open.url) return json({ url: open.url, reused: true });
    } catch (_e) { /* expired or unknown: make a new one */ }
  }

  const practice = (Array.isArray(s.practices) ? s.practices[0] : s.practices) as
    | { title: string; name: string; kind: string; starts_at: string }
    | null;
  const now = Math.floor(Date.now() / 1000);
  // Keep the session open as long as the hold (promotions hold 2 hours), within Stripe's limits.
  const expiresAt = Math.min(now + MAX_SESSION_SECONDS, Math.max(now + MIN_SESSION_SECONDS, Math.floor(holdEnd / 1000)));
  const customer = await ensureCustomer(profile);
  const meta = { signup_id: s.id, user_id: profile.id };

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    // Cards only (Apple Pay and Google Pay ride on cards). A spot is held for minutes, and bank debits take days to
    // clear, so a delayed method could pay for a spot that was released long before the money arrived.
    payment_method_types: ["card"],
    customer,
    client_reference_id: s.id,
    metadata: meta,
    payment_intent_data: { metadata: meta, receipt_email: profile.email },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: s.amount_cents,
        product_data: {
          name: !practice
            ? "SF Tsunami practice"
            : practice.kind === "event"
            ? `SF Tsunami event: ${practice.name || practice.title}, ${pacificDate(practice.starts_at)}`
            : `SF Tsunami practice, ${pacificDate(practice.starts_at)} at ${practice.title}`,
        },
      },
    }],
    expires_at: expiresAt,
    success_url: `${base}/?paid=${s.id}`,
    cancel_url: `${base}/?checkout=cancelled`,
  });

  await admin.from("signups").update({ stripe_session_id: session.id }).eq("id", s.id).eq("status", "pending");
  return json({ url: session.url });
}

async function membershipCheckout(planId: string, profile: Profile, base: string) {
  const { data: plan } = await admin.from("plans").select("*").eq("id", planId).eq("active", true).maybeSingle();
  if (!plan) return fail("That membership is not available.", 404);
  const { data: m } = await admin.from("memberships").select("status").eq("user_id", profile.id).maybeSingle();
  if (m && ["active", "trialing", "past_due", "incomplete"].includes(m.status)) {
    return fail("You already have a membership. Change or cancel it from Manage billing on your Account page.", 409, { portal: true });
  }
  const customer = await ensureCustomer(profile);
  const meta = { user_id: profile.id, plan_id: plan.id };
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "subscription",
    customer,
    client_reference_id: profile.id,
    metadata: meta,
    subscription_data: { metadata: meta },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: plan.amount_cents,
        recurring: { interval: plan.interval as "month" | "year", interval_count: plan.interval_count },
        product_data: { name: `SF Tsunami ${plan.name} membership` },
      },
    }],
    success_url: `${base}/?member=1#account`,
    cancel_url: `${base}/#account`,
  };
  const session = await stripe.checkout.sessions.create(params);
  return json({ url: session.url });
}
