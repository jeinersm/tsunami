// Tells Stripe which memberships bought with a discount code must stop renewing (the code ended) or may renew again
// (a coach brought the code back). The database decides (code_membership_action); this only passes it on.
import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

export type SubscriptionsLike = { subscriptions: Pick<Stripe["subscriptions"], "update"> };

// One subscription, after a webhook event: action is what membership_code_check returned.
export async function applyCodeAction(
  stripe: SubscriptionsLike,
  sub: { id: string; cancel_at_period_end?: boolean | null },
  action: string | null | undefined,
) {
  if (action === "end" && !sub.cancel_at_period_end) {
    await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
    return "ended";
  }
  if (action === "resume" && sub.cancel_at_period_end) {
    await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false });
    return "resumed";
  }
  return null;
}

// Every subscription, after a coach changes a code. One failure does not stop the rest.
export async function syncCodeSubscriptions(deps: { stripe: SubscriptionsLike; rpc: Rpc }) {
  const rows = (await deps.rpc<{ sub: string; action: string }[]>("discount_subscription_actions", {})) ?? [];
  const out = { ended: 0, resumed: 0, failed: [] as string[] };
  for (const r of rows) {
    try {
      await deps.stripe.subscriptions.update(r.sub, { cancel_at_period_end: r.action === "end" });
      if (r.action === "end") out.ended++;
      else out.resumed++;
    } catch (e) {
      if ((e as { code?: string }).code === "resource_missing") continue; // already gone from Stripe
      out.failed.push(r.sub);
    }
  }
  return out;
}
