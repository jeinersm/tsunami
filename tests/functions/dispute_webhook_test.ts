import { assertEquals } from "jsr:@std/assert@1";
import type Stripe from "npm:stripe@17.7.0";
import {
  type Deps,
  handleEvent,
  makeWebhookHandler,
  type StripeLike,
} from "../../supabase/functions/stripe-webhook/handler.ts";

function makeStubStripe(event?: Stripe.Event): StripeLike {
  return {
    webhooks: {
      constructEventAsync: () => {
        if (!event) return Promise.reject(new Error("bad signature"));
        return Promise.resolve(event);
      },
    } as unknown as StripeLike["webhooks"],
    paymentIntents: {} as StripeLike["paymentIntents"],
    refunds: {} as StripeLike["refunds"],
    subscriptions: {
      retrieve: () => Promise.reject(new Error("no such subscription")),
    } as unknown as StripeLike["subscriptions"],
    invoices: {} as StripeLike["invoices"],
  };
}

Deno.test("handleEvent logs charge.dispute.created to admin audit log with evidence due date", async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const logCalls: Array<{ msg: string; extra: unknown }> = [];
  const deps: Deps = {
    stripe: makeStubStripe(),
    webhookSecret: "whsec_test",
    rpc: ((fn: string, args?: Record<string, unknown>) => {
      rpcCalls.push({ fn, args: args ?? {} });
      return Promise.resolve(null);
    }) as Deps["rpc"],
    log: (msg, extra) => logCalls.push({ msg, extra }),
  };

  const event = {
    id: "evt_dispute_created_1",
    type: "charge.dispute.created",
    data: {
      object: {
        id: "dp_123456",
        charge: "ch_123456",
        payment_intent: "pi_123456",
        amount: 2500,
        currency: "usd",
        reason: "fraudulent",
        status: "needs_response",
        evidence_details: { due_by: 1798761600 }, // 2027-01-01T00:00:00.000Z
      },
    },
  } as unknown as Stripe.Event;

  const res = await handleEvent(event, deps);
  assertEquals(res, { dispute: "dp_123456", status: "needs_response", action: "stripe_dispute_created" });
  assertEquals(rpcCalls.length, 1);
  assertEquals(rpcCalls[0].fn, "log_stripe_dispute");
  assertEquals(rpcCalls[0].args.p_dispute_id, "dp_123456");
  assertEquals(rpcCalls[0].args.p_action, "stripe_dispute_created");
  assertEquals(
    rpcCalls[0].args.p_summary,
    "Stripe dispute opened (dp_123456): $25.00 USD — fraudulent (evidence due 2026-12-31)",
  );
  assertEquals((rpcCalls[0].args.p_details as Record<string, unknown>).payment_intent, "pi_123456");
  assertEquals(logCalls.length, 1);
});

Deno.test("handleEvent logs charge.dispute.closed with final dispute status", async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const deps: Deps = {
    stripe: makeStubStripe(),
    webhookSecret: "whsec_test",
    rpc: ((fn: string, args?: Record<string, unknown>) => {
      rpcCalls.push({ fn, args: args ?? {} });
      return Promise.resolve(null);
    }) as Deps["rpc"],
  };

  const event = {
    id: "evt_dispute_closed_1",
    type: "charge.dispute.closed",
    data: {
      object: {
        id: "dp_999",
        charge: { id: "ch_999" },
        payment_intent: { id: "pi_999" },
        amount: 12000,
        currency: "usd",
        reason: "general",
        status: "won",
        evidence_details: {},
      },
    },
  } as unknown as Stripe.Event;

  const res = await handleEvent(event, deps);
  assertEquals(res, { dispute: "dp_999", status: "won", action: "stripe_dispute_closed" });
  assertEquals(rpcCalls.length, 1);
  assertEquals(rpcCalls[0].args.p_action, "stripe_dispute_closed");
  assertEquals(rpcCalls[0].args.p_summary, "Stripe dispute closed (dp_999): $120.00 USD — won");
});

Deno.test("makeWebhookHandler emits structured JSON log with stripe_event_id and duration_ms", async () => {
  const captured: Array<Record<string, unknown>> = [];
  const event = {
    id: "evt_webhook_log_1",
    type: "charge.dispute.closed",
    data: {
      object: {
        id: "dp_777",
        charge: "ch_777",
        payment_intent: "pi_777",
        amount: 1500,
        currency: "usd",
        reason: "duplicate",
        status: "lost",
        evidence_details: {},
      },
    },
  } as unknown as Stripe.Event;

  const handler = makeWebhookHandler({
    stripe: makeStubStripe(event),
    webhookSecret: "whsec_test",
    rpc: (() => Promise.resolve(null)) as Deps["rpc"],
    logSink: (line) => captured.push(JSON.parse(line)),
  });

  const resp = await handler(
    new Request("https://example.com/stripe-webhook", {
      method: "POST",
      headers: { "Stripe-Signature": "t=1,v1=sig", "x-request-id": "req-hook-42" },
      body: "{}",
    }),
  );

  assertEquals(resp.status, 200);
  assertEquals(captured.length, 1);
  assertEquals(captured[0].fn, "stripe-webhook");
  assertEquals(captured[0].request_id, "req-hook-42");
  assertEquals(captured[0].stripe_event_id, "evt_webhook_log_1");
  assertEquals(captured[0].event, "charge.dispute.closed");
  assertEquals(captured[0].outcome, "ok");
  assertEquals(typeof captured[0].duration_ms, "number");
});

Deno.test("invoice.payment_failed retrieves payment intent via expand on Stripe 2025-03-31 invoices", async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  let retrievedId = "";
  let retrievedExpand: string[] | undefined;
  const stripe = {
    ...makeStubStripe(),
    invoices: {
      retrieve: (id: string, opts?: { expand?: string[] }) => {
        retrievedId = id;
        retrievedExpand = opts?.expand;
        return Promise.resolve({
          id,
          payments: { data: [{ payment: { payment_intent: "pi_2025_failed" } }] },
        });
      },
    } as unknown as StripeLike["invoices"],
    paymentIntents: {
      retrieve: (id: string) =>
        Promise.resolve({
          id,
          last_payment_error: { message: "Your card has insufficient funds." },
        }),
    } as unknown as StripeLike["paymentIntents"],
  };
  const deps: Deps = {
    stripe,
    webhookSecret: "whsec_test",
    rpc: ((fn: string, args?: Record<string, unknown>) => {
      rpcCalls.push({ fn, args: args ?? {} });
      return Promise.resolve({ ok: true });
    }) as Deps["rpc"],
  };

  const event = {
    id: "evt_inv_failed_2025",
    type: "invoice.payment_failed",
    data: {
      object: {
        id: "in_2025_1",
        customer: "cus_1",
        amount_due: 6000,
        attempt_count: 1,
        parent: { subscription_details: { subscription: "sub_1", metadata: { user_id: "u_1", plan_id: "p_1" } } },
      },
    },
  } as unknown as Stripe.Event;

  await handleEvent(event, deps);
  assertEquals(retrievedId, "in_2025_1");
  assertEquals(retrievedExpand, ["payments.data.payment.payment_intent"]);
  assertEquals(rpcCalls.length, 1);
  assertEquals(rpcCalls[0].fn, "record_payment_failed");
  assertEquals(rpcCalls[0].args.p_reason, "Your card has insufficient funds.");
});
