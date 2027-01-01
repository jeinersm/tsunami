import { bookingCheckout } from "../_shared/booking_checkout.ts";
// POST /functions/v1/create-checkout   body: {signup_id} for a practice, {plan_id} for a membership, {pack: true} for
// the bootcamp pack, or {tournament_id}. Returns {url}, or {paid: true} when account credit covered a practice or the pack. The
// database already decided the price and held the spot (claim_spot / promote_waitlist); this only opens Stripe
// Checkout.
import type Stripe from "npm:stripe@17.7.0";
import {
  admin,
  ensureCustomer,
  fail,
  json,
  pacificDate,
  preflight,
  profileOf,
  returnUrlFor,
  rpc,
  SITE_URL,
  stripe,
  stripeNotReady,
  userFromRequest,
  withCors,
} from "../_shared/lib.ts";
import { applyAccountCredit } from "../_shared/account_credit.ts";
import { checkoutRefusal } from "../_shared/bookings_pause.ts";
import { oneTimeCheckout, recurringCheckout } from "../_shared/membership_checkout.ts";
import { actorHash, createLogger, requestIdFrom } from "../_shared/log.ts";
import { packCheckout } from "../_shared/pack.ts";
import { tournamentCheckout } from "../_shared/tournament.ts";

const MIN_SESSION_SECONDS = 31 * 60; // Stripe's minimum is 30 minutes
const MAX_SESSION_SECONDS = 23 * 60 * 60; // Stripe's maximum is 24 hours

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const started = Date.now();
  if (!SITE_URL) return fail("SITE_URL is not set on the server.", 500);
  const notReady = stripeNotReady();
  if (notReady) return notReady;

  const user = await userFromRequest(req);
  if (!user) return fail("Sign in first.", 401);
  const profile = await profileOf(user.id);
  if (!profile) return fail("No profile for this account.", 400);
  const log = createLogger("create-checkout", {
    request_id: requestIdFrom(req),
    actor_hash: await actorHash(user.id),
  });
  const body = await req.json().catch(() => ({})) as {
    signup_id?: string;
    plan_id?: string;
    pack?: boolean;
    tournament_id?: string;
  };
  const kind = body.signup_id
    ? "practice"
    : body.plan_id
    ? "membership"
    : body.pack
    ? "pack"
    : body.tournament_id
    ? "tournament"
    : "unknown";

  try {
    // An admin paused bookings and payments, or sent practice signups to TeamUp (Club tools, Setup).
    const refused = await checkoutRefusal(rpc, kind, user.id, body.signup_id ?? null);
    if (refused) return fail(refused, 409);
    const base = returnUrlFor(req);
    let res: Response;
    if (body.signup_id) res = await practiceCheckout(body.signup_id, profile, base);
    else if (body.plan_id) res = await membershipCheckout(body.plan_id, profile, base);
    else if (body.pack) {
      const r = await packCheckout({ rpc, stripe, customer: () => ensureCustomer(profile) }, profile, base);
      res = r.problem ? fail(r.problem, 409) : json(r);
    } else if (body.tournament_id) {
      const customer = () => ensureCustomer(profile);
      const r = await tournamentCheckout({ rpc, stripe, customer }, profile, body.tournament_id, base);
      res = r.problem ? fail(r.problem, 409) : json(r);
    } else {
      return fail("Send signup_id, plan_id, pack or tournament_id.");
    }
    log.info(`checkout_${kind}`, {
      duration_ms: Date.now() - started,
      outcome: res.ok ? "ok" : "rejected",
      details: { status: res.status },
    });
    return res;
  } catch (e) {
    log.error(`checkout_${kind}_failed`, { duration_ms: Date.now() - started, outcome: "error", error: e });
    return fail("Could not start checkout. Try again.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));

type Profile = NonNullable<Awaited<ReturnType<typeof profileOf>>>;

async function practiceCheckout(signupId: string, profile: Profile, base: string) {
  const { data: s } = await admin.from("signups")
    .select(
      "id, user_id, status, paid_via, owed_since, amount_cents, hold_expires_at, stripe_session_id, practices(title, name, kind, starts_at), discount_codes(code, percent_off)",
    )
    .eq("id", signupId).maybeSingle();
  if (!s || s.user_id !== profile.id) return fail("Signup not found.", 404);
  // Owed: a coach added them after the session started. It stays payable until it is paid or a coach settles it.
  const owed = s.status === "confirmed" && !!s.owed_since && !s.paid_via;
  if (s.status !== "pending" && !owed) return fail("This spot is not waiting for payment.", 409);
  const holdEnd = owed
    ? Date.now() + MAX_SESSION_SECONDS * 1000
    : s.hold_expires_at
    ? new Date(s.hold_expires_at).getTime()
    : 0;
  if (holdEnd <= Date.now()) return fail("Your hold on this spot expired. Tap the practice again.", 409);

  // Account credit first (029). Credit that covers the rest pays for the spot here, with no Checkout; any Checkout
  // already open for it is closed so it cannot be paid as well.
  const credit = await applyAccountCredit(rpc, s.id);
  if (credit.problem) return fail(credit.problem, 409);
  if (credit.paid) {
    if (s.stripe_session_id) {
      try {
        await stripe.checkout.sessions.expire(s.stripe_session_id);
      } catch (_e) { /* already closed */ }
    }
    return json({ paid: true, credit_cents: credit.credit_cents });
  }
  if (!credit.checkout_in_flight) s.amount_cents = credit.amount_cents;
  if (!(s.amount_cents > 0)) return fail("Nothing to pay for this spot.", 409);
  // The database decides whether a held spot can be paid for now (027: not while the player owes for a session).
  const problem = await rpc("pay_problem", { p_signup: s.id });
  if (problem) return fail(problem, 409);

  const practice = (Array.isArray(s.practices) ? s.practices[0] : s.practices) as
    | { title: string; name: string; kind: string; starts_at: string }
    | null;
  const code = (Array.isArray(s.discount_codes) ? s.discount_codes[0] : s.discount_codes) as
    | { code: string; percent_off: number }
    | null;
  const now = Math.floor(Date.now() / 1000);
  // Keep the session open as long as the hold (promotions hold 2 hours), within Stripe's limits.
  const expiresAt = Math.min(
    now + MAX_SESSION_SECONDS,
    Math.max(now + MIN_SESSION_SECONDS, Math.floor(holdEnd / 1000)),
  );
  const customer = await ensureCustomer(profile);
  const meta = { signup_id: s.id, user_id: profile.id };
  // Save the card for coach charges only if the player has allowed that on their Account page.
  const saveCard = await rpc("saves_card", { p_user: profile.id }).catch((e) => {
    console.error("saves_card lookup failed", e);
    return false;
  });

  const result = await bookingCheckout({ stripe, rpc }, "practice", s.id, s.stripe_session_id, {
    mode: "payment",
    // Cards (with Apple Pay and Google Pay) and Link, but no ACH bank debit, Cash App, Klarna or similar. A spot is
    // held for minutes, and a bank debit takes days to clear, so it could pay for a spot released long before the money
    // arrived. Link stays on (James, Dec 15): Stripe confirmed that Link's bank payments (Instant Bank Payments)
    // confirm at once and settle like cards, so they fit the hold.
    payment_method_types: ["card"],
    customer,
    client_reference_id: s.id,
    metadata: meta,
    payment_intent_data: {
      metadata: meta,
      receipt_email: profile.email,
      ...(saveCard ? { setup_future_usage: "off_session" as const } : {}),
    },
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
    success_url: `${base}/?paid={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/?checkout=cancelled`,
  });

  if (!result.session) return fail(result.problem || "Checkout could not open.", 409);
  return json({ url: result.session.url, reused: result.reused });
}

async function membershipCheckout(planId: string, profile: Profile, base: string) {
  const { data: plan } = await admin.from("plans").select("*").eq("id", planId).eq("active", true).neq(
    "billing",
    "coach",
  )
    .maybeSingle();
  if (!plan) return fail("That membership is not available.", 404);
  // The database decides whether they can buy it, and when it starts (now, or when their current membership ends).
  const { data: terms, error } = await admin.rpc("membership_purchase_terms", { p_user: profile.id, p_plan: plan.id });
  if (error) throw error;
  const t = (terms ?? {}) as {
    problem?: string | null;
    starts_at?: string | null;
    amount_cents?: number;
    code?: string;
    code_id?: string;
    percent_off?: number;
  };
  if (t.problem) return fail(t.problem, 409, { portal: /Manage billing/.test(t.problem) });
  const startsAt = t.starts_at ? new Date(t.starts_at) : null;
  const from = startsAt && startsAt.getTime() > Date.now() ? pacificDate(startsAt.toISOString()) : null;
  const customer = await ensureCustomer(profile);
  // A discount code makes the price lower (for a subscription, every renewal) while the code is live (009).
  const amount = t.code_id && t.amount_cents != null ? t.amount_cents : plan.amount_cents;
  const codeText = t.code_id ? ` (code ${t.code}, ${t.percent_off}% off)` : "";
  const meta: Record<string, string> = {
    user_id: profile.id,
    plan_id: plan.id,
    ...(t.code_id ? { discount_code_id: t.code_id } : {}),
  };
  const common = {
    customer,
    client_reference_id: profile.id,
    success_url: `${base}/?member={CHECKOUT_SESSION_ID}#account`,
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
          product_data: {
            name: `SF Tsunami ${plan.name} membership (${plan.duration_days} days${
              from ? `, from ${from}` : ""
            })${codeText}`,
          },
        },
      }],
      custom_text: {
        submit: {
          message: (from ? `Your current membership covers you until ${from}, and this one starts then. ` : "") +
            "Bank payments take up to 4 business days to clear. Your membership starts once they do.",
        },
      },
    };
  } else {
    // Monthly and Quarterly renew by themselves. Bought while another membership still covers them, nothing is charged
    // until it ends (a Stripe trial; Stripe needs it to end at least 2 days from now).
    const trialEnd = from && startsAt
      ? Math.max(Math.floor(startsAt.getTime() / 1000), Math.floor(Date.now() / 1000) + 2 * 86400 + 600)
      : null;
    const subscriptionMeta = { ...meta, checkout_trial_end: String(trialEnd ?? 0) };
    params = {
      ...common,
      mode: "subscription",
      metadata: meta,
      subscription_data: { metadata: subscriptionMeta, ...(trialEnd ? { trial_end: trialEnd } : {}) },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: amount,
          recurring: { interval: plan.interval as "month" | "year", interval_count: plan.interval_count },
          product_data: { name: `SF Tsunami ${plan.name} membership${codeText}` },
        },
      }],
      ...(from
        ? {
          custom_text: {
            submit: {
              message:
                `Nothing is charged today. Your current membership covers you until ${from}. This one starts then, and that's when you're first charged.`,
            },
          },
        }
        : {}),
    };
  }

  const { sessions } = stripe.checkout;
  const result = plan.billing === "once"
    ? await oneTimeCheckout({ rpc, sessions }, { userId: profile.id, planId: plan.id, terms: t, params })
    : await recurringCheckout({ rpc, sessions }, { userId: profile.id, planId: plan.id, terms: t, params });
  return result.problem ? fail(result.problem, 409) : json(result);
}
