// POST /functions/v1/create-checkout   body: {signup_id} for a practice, or {plan_id} for a membership. Returns {url}.
// The database already decided the price and held the spot (claim_spot / promote_waitlist); this only opens Stripe Checkout.
import type Stripe from "npm:stripe@17.7.0";
import { admin, ensureCustomer, fail, json, pacificDate, preflight, profileOf, returnUrlFor, rpc, SITE_URL, stripe, stripeNotReady, userFromRequest } from "../_shared/lib.ts";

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
    .select("id, user_id, status, paid_via, owed_since, amount_cents, hold_expires_at, stripe_session_id, practices(title, name, kind, starts_at), discount_codes(code, percent_off)")
    .eq("id", signupId).maybeSingle();
  if (!s || s.user_id !== profile.id) return fail("Signup not found.", 404);
  // Owed: a coach added them after the session started. It stays payable until it is paid or a coach settles it.
  const owed = s.status === "confirmed" && !!s.owed_since && !s.paid_via;
  if (s.status !== "pending" && !owed) return fail("This spot is not waiting for payment.", 409);
  const holdEnd = owed ? Date.now() + MAX_SESSION_SECONDS * 1000 : s.hold_expires_at ? new Date(s.hold_expires_at).getTime() : 0;
  if (holdEnd <= Date.now()) return fail("Your hold on this spot expired. Tap the practice again.", 409);
  if (!(s.amount_cents > 0)) return fail("Nothing to pay for this spot.", 409);

  // One Checkout per hold: reuse an open session so two tabs cannot take two payments. If the price changed since
  // (the player added or removed a discount code), close the old one so it cannot be paid at the old price.
  if (s.stripe_session_id) {
    try {
      const open = await stripe.checkout.sessions.retrieve(s.stripe_session_id);
      if (open.status === "open" && open.url && open.amount_total === s.amount_cents) return json({ url: open.url, reused: true });
      if (open.status === "open") await stripe.checkout.sessions.expire(open.id);
    } catch (_e) { /* expired or unknown: make a new one */ }
  }

  const practice = (Array.isArray(s.practices) ? s.practices[0] : s.practices) as
    | { title: string; name: string; kind: string; starts_at: string }
    | null;
  const code = (Array.isArray(s.discount_codes) ? s.discount_codes[0] : s.discount_codes) as
    | { code: string; percent_off: number }
    | null;
  const now = Math.floor(Date.now() / 1000);
  // Keep the session open as long as the hold (promotions hold 2 hours), within Stripe's limits.
  const expiresAt = Math.min(now + MAX_SESSION_SECONDS, Math.max(now + MIN_SESSION_SECONDS, Math.floor(holdEnd / 1000)));
  const customer = await ensureCustomer(profile);
  const meta = { signup_id: s.id, user_id: profile.id };
  // Save the card for coach charges only if the player has allowed that on their Account page.
  const saveCard = await rpc<boolean>("saves_card", { p_user: profile.id }).catch(() => false);

  const session = await createSession({
    mode: "payment",
    // Cards only (Apple Pay and Google Pay ride on cards). A spot is held for minutes, and bank debits take days to
    // clear, so a delayed method could pay for a spot that was released long before the money arrived.
    payment_method_types: ["card"],
    customer,
    client_reference_id: s.id,
    metadata: meta,
    payment_intent_data: { metadata: meta, receipt_email: profile.email, ...(saveCard ? { setup_future_usage: "off_session" as const } : {}) },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: s.amount_cents,
        product_data: {
          name: (!practice
            ? "SF Tsunami practice"
            : practice.kind === "event"
            ? `SF Tsunami event: ${practice.name || practice.title}, ${pacificDate(practice.starts_at)}`
            : `SF Tsunami practice, ${pacificDate(practice.starts_at)} at ${practice.title}`) +
            (code ? ` (code ${code.code}, ${code.percent_off}% off)` : ""),
        },
      },
    }],
    expires_at: expiresAt,
    success_url: `${base}/?paid=${s.id}`,
    cancel_url: `${base}/?checkout=cancelled`,
  }, HIDE_LINK);

  await admin.from("signups").update({ stripe_session_id: session.id }).eq("id", s.id).in("status", ["pending", "confirmed"]);
  return json({ url: session.url });
}

// Practice and event Checkout: hide Link, so it is cards only (James, Dec 13). Limiting payment_method_types to card
// does not hide Link on its own; wallet_options.link.display "never" is Stripe's per-session way to do it (Stripe
// confirmed this, Dec 14). Stripe also says Link's Instant Bank Payments confirm at once and settle like cards, so this
// is about keeping one way to pay, not about the spot's hold. Optional: if Stripe does not accept the setting, the
// session is made without it.
const HIDE_LINK = { wallet_options: { link: { display: "never" } } };

function isRefusedParam(e: unknown, param: string) {
  const err = e as { type?: string; param?: string; message?: string };
  return err?.type === "StripeInvalidRequestError" &&
    ((err.param ?? "").startsWith(param) || (err.message ?? "").includes(param));
}

async function createSession(params: Stripe.Checkout.SessionCreateParams, optional: Record<string, unknown>) {
  try {
    return await stripe.checkout.sessions.create({ ...params, ...optional } as Stripe.Checkout.SessionCreateParams);
  } catch (e) {
    const key = Object.keys(optional).find((k) => isRefusedParam(e, k));
    if (!key) throw e;
    console.warn(`Stripe refused ${key}; creating Checkout without it`);
    return await stripe.checkout.sessions.create(params);
  }
}

async function membershipCheckout(planId: string, profile: Profile, base: string) {
  const { data: plan } = await admin.from("plans").select("*").eq("id", planId).eq("active", true).neq("billing", "coach")
    .maybeSingle();
  if (!plan) return fail("That membership is not available.", 404);
  // The database decides whether they can buy it, and when it starts (now, or when their current membership ends).
  const { data: terms, error } = await admin.rpc("membership_purchase_terms", { p_user: profile.id, p_plan: plan.id });
  if (error) throw error;
  const t = (terms ?? {}) as {
    problem?: string | null; starts_at?: string | null;
    amount_cents?: number; code?: string; code_id?: string; percent_off?: number;
  };
  if (t.problem) return fail(t.problem, 409, { portal: /Manage billing/.test(t.problem) });
  const startsAt = t.starts_at ? new Date(t.starts_at) : null;
  const from = startsAt && startsAt.getTime() > Date.now() ? pacificDate(startsAt.toISOString()) : null;
  const customer = await ensureCustomer(profile);
  // A discount code makes the price lower (for a subscription, every renewal) while the code is live (009).
  const amount = t.code_id && t.amount_cents ? t.amount_cents : plan.amount_cents;
  const codeText = t.code_id ? ` (code ${t.code}, ${t.percent_off}% off)` : "";
  const meta: Record<string, string> = { user_id: profile.id, plan_id: plan.id, ...(t.code_id ? { discount_code_id: t.code_id } : {}) };
  const common = {
    customer,
    client_reference_id: profile.id,
    success_url: `${base}/?member=1#account`,
    cancel_url: `${base}/#account`,
    // ACH bank debit first: about 0.8% (capped at $5) instead of 2.9% + 30 cents for a card. A membership does not
    // hold a spot, so a few days to clear is fine. Cards stay available.
    payment_method_types: ["us_bank_account", "card"] as Stripe.Checkout.SessionCreateParams.PaymentMethodType[],
  };

  let params: Stripe.Checkout.SessionCreateParams;
  if (plan.billing === "once") {
    // The annual plan: one payment, no subscription (no Stripe Billing fee).
    const onceMeta = { ...meta, kind: "membership_once" };
    params = {
      ...common,
      mode: "payment",
      metadata: onceMeta,
      payment_intent_data: { metadata: onceMeta, receipt_email: profile.email },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amount,
          product_data: { name: `SF Tsunami ${plan.name} membership (${plan.duration_days} days${from ? `, from ${from}` : ""})${codeText}` },
        },
      }],
      custom_text: {
        submit: {
          message: (from ? `Your current membership covers you until ${from}; this one starts then. ` : "") +
            "Bank payments take up to 4 business days to clear; the membership starts once it has.",
        },
      },
    };
  } else {
    // Monthly and Quarterly renew by themselves. Bought while another membership still covers them, nothing is charged
    // until it ends (a Stripe trial; Stripe needs it to end at least 2 days from now).
    const trialEnd = from && startsAt ? Math.max(Math.floor(startsAt.getTime() / 1000), Math.floor(Date.now() / 1000) + 2 * 86400 + 600) : null;
    params = {
      ...common,
      mode: "subscription",
      metadata: meta,
      subscription_data: { metadata: meta, ...(trialEnd ? { trial_end: trialEnd } : {}) },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amount,
          recurring: { interval: plan.interval as "month" | "year", interval_count: plan.interval_count },
          product_data: { name: `SF Tsunami ${plan.name} membership${codeText}` },
        },
      }],
      ...(from ? { custom_text: { submit: { message: `Nothing is charged today. Your current membership covers you until ${from}; this one starts and is first charged then.` } } } : {}),
    };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(params);
  } catch (e) {
    // An account without ACH activated (for example a new live account) refuses us_bank_account: sell by card instead
    // of failing the purchase.
    if (!isRefusedParam(e, "payment_method_types")) throw e;
    console.warn("ACH not available on this Stripe account; membership Checkout falls back to cards");
    session = await stripe.checkout.sessions.create({ ...params, payment_method_types: ["card"] });
  }
  return json({ url: session.url });
}
