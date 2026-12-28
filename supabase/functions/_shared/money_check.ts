// The nightly money check: read recent charges from Stripe, and the updates Stripe could not deliver to the webhook,
// and let the database compare them with the payments it recorded (record_money_check in 014_money_check.sql).
import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

export type MoneyDeps = {
  stripe: {
    charges: Pick<Stripe["charges"], "list">;
    events: Pick<Stripe["events"], "list">;
    refunds: Pick<Stripe["refunds"], "list">;
  };
  rpc: Rpc;
};
export type MoneyResult = {
  id: number;
  checked: number;
  other_apps: number;
  fees_updated: number;
  problems: { kind: string; message: string }[];
};

// The updates the webhook listens for. Undelivered events of other types are not this app's concern.
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "refund.failed",
  "refund.updated",
  "charge.dispute.created",
  "charge.dispute.closed",
];

const idOf = (x: unknown): string | null =>
  typeof x === "string" ? x : x && typeof x === "object" && "id" in x ? String((x as { id: string }).id) : null;

// Stripe's charge total can include pending or failed refunds. Compare only settled refunds to the ledger.
async function refundedOf(stripe: MoneyDeps["stripe"], c: Stripe.Charge): Promise<number> {
  if (!c.amount_refunded || c.application) return c.amount_refunded; // another app's charge is not compared
  let sum = 0, after: string | undefined;
  for (;;) {
    const page = await stripe.refunds.list({ charge: c.id, limit: 100, starting_after: after });
    for (const r of page.data) if (r.status === "succeeded") sum += r.amount;
    if (!page.has_more || !page.data.length) return sum;
    after = page.data[page.data.length - 1].id;
  }
}

export async function moneyCheck(deps: MoneyDeps, days: number, ranBy: string | null): Promise<MoneyResult> {
  const now = Math.floor(Date.now() / 1000);
  const since = now - days * 86_400;
  // Charges from a day before the window, so a payment the webhook recorded late still finds its charge.
  const charges: Stripe.Charge[] = [];
  for (let after: string | undefined, guard = 0; guard < 50; guard++) {
    const page = await deps.stripe.charges.list({
      created: { gte: since - 86_400 },
      limit: 100,
      starting_after: after,
      expand: ["data.balance_transaction"],
    });
    charges.push(...page.data);
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1].id;
  }
  const undelivered: { id: string; type: string; created: number }[] = [];
  for (let after: string | undefined, guard = 0; guard < 20; guard++) {
    const page = await deps.stripe.events.list({
      delivery_success: false,
      created: { gte: since },
      limit: 100,
      starting_after: after,
    });
    undelivered.push(
      ...page.data.filter((e) => WEBHOOK_EVENTS.includes(e.type)).map((e) => ({
        id: e.id,
        type: e.type,
        created: e.created,
      })),
    );
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1].id;
  }
  const slim = [];
  for (const c of charges.filter((c) => c.status === "succeeded")) {
    const bt = c.balance_transaction && typeof c.balance_transaction === "object"
      ? c.balance_transaction as Stripe.BalanceTransaction
      : null;
    slim.push({
      id: c.id,
      payment_intent: idOf(c.payment_intent),
      invoice: idOf((c as unknown as { invoice?: unknown }).invoice),
      amount: c.amount,
      refunded: await refundedOf(deps.stripe, c),
      fee: bt ? bt.fee : null,
      created: c.created,
      application: idOf(c.application),
      email: c.billing_details?.email ?? c.receipt_email ?? null,
      description: c.description ?? null,
    });
  }
  return await deps.rpc<MoneyResult>("record_money_check", {
    p_since: new Date(since * 1000).toISOString(),
    p_days: days,
    p_charges: slim,
    p_undelivered: undelivered,
    p_ran_by: ranBy,
  });
}
