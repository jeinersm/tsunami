// POST /functions/v1/stripe-webhook  (verify_jwt = false in supabase/config.toml; Stripe signs the request instead)
// Stripe events: checkout.session.completed, customer.subscription.created|updated|deleted, invoice.paid,
// charge.refunded, refund.failed, refund.updated.
import Stripe from "npm:stripe@17.7.0";
import { fail, rpc, stripe, stripeProblem } from "../_shared/lib.ts";
import { makeWebhookHandler } from "./handler.ts";

const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
const problem = !webhookSecret ? "STRIPE_WEBHOOK_SECRET is not set." : stripeProblem;

// Until both secrets are set, answer 500: Stripe keeps retrying for up to 3 days, so no event is lost.
Deno.serve(
  problem
    ? () => {
      console.error(`stripe-webhook is not ready: ${problem}`);
      return fail("Webhook is not configured.", 500);
    }
    : makeWebhookHandler({
      stripe,
      rpc,
      webhookSecret,
      cryptoProvider: Stripe.createSubtleCryptoProvider(),
      log: (msg, extra) => console.error(msg, extra ?? ""),
    }),
);
