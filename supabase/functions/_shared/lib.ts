// Shared helpers for the Edge Functions.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

export const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  httpClient: Stripe.createFetchHttpClient(),
});

// Service-role client: bypasses row-level security. Never expose this key to the browser.
export const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

export const SITE_URL = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

export function fail(message: string, status = 400) {
  return json({ error: message }, status);
}

// Who is calling? Reads the signed-in user's JWT from the request.
export async function userFromRequest(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function profileOf(userId: string) {
  const { data } = await admin.from("profiles").select("*").eq("id", userId).single();
  return data as
    | { id: string; email: string; first_name: string; last_name: string; role: "player" | "coach"; stripe_customer_id: string | null }
    | null;
}

// One Stripe customer per player, created the first time they pay.
export async function ensureCustomer(profile: NonNullable<Awaited<ReturnType<typeof profileOf>>>) {
  if (profile.stripe_customer_id) return profile.stripe_customer_id;
  const customer = await stripe.customers.create({
    email: profile.email,
    name: `${profile.first_name} ${profile.last_name}`.trim() || undefined,
    metadata: { user_id: profile.id },
  });
  await admin.from("profiles").update({ stripe_customer_id: customer.id }).eq("id", profile.id);
  return customer.id;
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function pacificDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "America/Los_Angeles",
  });
}
