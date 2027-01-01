// Shared helpers for the Edge Functions.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

// Stripe key from `supabase secrets set STRIPE_SECRET_KEY=sk_test_...`. Without a usable key the functions still
// load (so CORS and sign-in checks work and the site gets a clear message) and every Stripe path answers 503.
// A live key is refused until STRIPE_ALLOW_LIVE=true is set, so live charges need a deliberate switch.
const stripeKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
export const stripeProblem: string | null = !stripeKey
  ? "STRIPE_SECRET_KEY is not set."
  : /^(sk|rk)_live_/.test(stripeKey) && Deno.env.get("STRIPE_ALLOW_LIVE") !== "true"
  ? "STRIPE_SECRET_KEY is a live key but STRIPE_ALLOW_LIVE is not true."
  : null;

// The Stripe API version every call uses, named here so a stripe-node upgrade can't change it quietly. Moving to
// 2026-09-30 (Endive) or later is its own change: Checkout Sessions there refuse payment_method_types (create-checkout,
// pack.ts and membership_checkout.ts use it) and take allowed_payment_method_types instead, which older versions don't
// have. Webhook events arrive in the endpoint's own version (the test endpoint is 2020-08-27); handler.ts reads both
// the old and the 2025-03-31 shapes of subscriptions and invoices, and refetches refunds rather than trusting the
// event.
export const STRIPE_API_VERSION = "2025-02-24.acacia" as const;

// With a problem, the client gets a dummy test key, so nothing can reach a live account by accident.
export const stripe = new Stripe(stripeProblem ? "sk_test_not_configured" : stripeKey, {
  apiVersion: STRIPE_API_VERSION,
  httpClient: Stripe.createFetchHttpClient(),
});

// Call first in any handler that needs Stripe; returns the 503 to send, or null when Stripe is ready.
export function stripeNotReady(): Response | null {
  if (!stripeProblem) return null;
  console.error(`Stripe is not ready: ${stripeProblem}`);
  return fail("Online payment is not set up yet. Contact the board.", 503);
}

// Service-role client: bypasses row-level security. Never expose this key to the browser.
export const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

export const SITE_URL = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");

// Base address for Stripe success, cancel and portal return links: see return_url.ts.
export const returnUrlFor = (req: Request) => returnBase(req.headers.get("Origin"), SITE_URL);

import { staffStatus } from "./claims.ts";
import { fail } from "./http.ts";
import { returnBase } from "./return_url.ts";
import type { Rpc, RpcCall } from "./types.ts";
export { TWO_STEP_NEEDED } from "./claims.ts";
export { cors, corsFor, fail, json, preflight, sameToken, withCors } from "./http.ts";

// Who is calling? Reads the signed-in user's JWT from the request.
export async function userFromRequest(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

// The caller and whether they may use admin powers right now (role admin and two-step sign-in; see claims.ts).
export async function callerFromRequest(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token); // the Auth server checks the token before we read it
  if (error || !data.user) return null;
  const profile = await profileOf(data.user.id);
  return { user: data.user, profile, ...staffStatus(profile?.role, token) };
}

export async function profileOf(userId: string) {
  const { data } = await admin.from("profiles").select("*").eq("id", userId).single();
  return data as
    | {
      id: string;
      email: string;
      first_name: string;
      last_name: string;
      role: "player" | "coach" | "admin";
      stripe_customer_id: string | null;
    }
    | null;
}

export const customerName = (profile: { first_name: string; last_name: string }) =>
  `${profile.first_name} ${profile.last_name}`.trim() || undefined;

// Whether Stripe still has this customer. Someone can delete one in Stripe, and then every payment with it fails. If
// Stripe doesn't answer, the payment itself will say so.
async function customerExists(id: string) {
  try {
    return !(await stripe.customers.retrieve(id)).deleted;
  } catch (e) {
    return (e as { code?: string }).code !== "resource_missing";
  }
}

// One Stripe customer per player, created the first time they pay, and again if it was deleted in Stripe.
export async function ensureCustomer(profile: NonNullable<Awaited<ReturnType<typeof profileOf>>>) {
  const gone = profile.stripe_customer_id;
  if (gone && await customerExists(gone)) return gone;
  // The keyed request holds only the player's id, so it never changes: a retry after a lost reply or a failed save gets
  // the same customer back, even if they changed their name or email meanwhile (Stripe refuses a key reused with other
  // details). Their details are set separately, before the customer is saved. v2: the earlier key also sent the
  // details.
  const customer = await stripe.customers.create({ metadata: { user_id: profile.id } }, {
    idempotencyKey: `tsunami-customer-v2-${profile.id}${gone ? `-after-${gone}` : ""}`,
  });
  await stripe.customers.update(customer.id, {
    email: profile.email,
    name: customerName(profile),
  });
  const mine = admin.from("profiles").update({ stripe_customer_id: customer.id }).eq("id", profile.id);
  const { data, error } = await (gone ? mine.eq("stripe_customer_id", gone) : mine.is("stripe_customer_id", null))
    .select("stripe_customer_id").maybeSingle();
  if (error) throw error;
  const saved = data?.stripe_customer_id ?? (await profileOf(profile.id))?.stripe_customer_id;
  if (!saved) throw new Error("Could not save the Stripe customer.");
  return saved;
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function pacificDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  });
}

// Call a database function with the service role. Throws on error so the caller returns a 500.
export const rpc: Rpc = (async (...[fn, args]: RpcCall) => {
  const { data, error } = await admin.rpc(fn, args);
  // Keeps Postgres's error code: P0001 is a rule the database raised on purpose, with a message for the player.
  if (error) throw Object.assign(new Error(`${fn}: ${error.message}`), { code: error.code });
  return data;
}) as Rpc;
