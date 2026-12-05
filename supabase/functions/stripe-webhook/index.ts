// POST /functions/v1/stripe-webhook  (verify_jwt = false in supabase/config.toml; Stripe signs the request instead)
// Stripe events: checkout.session.completed, customer.subscription.created|updated|deleted, invoice.paid, charge.refunded.
import Stripe from "npm:stripe@17.7.0";
import { rpc, stripe } from "../_shared/lib.ts";
import { makeWebhookHandler } from "./handler.ts";

const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
if (!webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is not set. Run: supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...");

Deno.serve(makeWebhookHandler({
  stripe,
  rpc,
  webhookSecret,
  cryptoProvider: Stripe.createSubtleCryptoProvider(),
  log: (msg, extra) => console.error(msg, extra ?? ""),
}));
