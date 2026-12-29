// Moves a paused member's next Stripe charge (030_membership_pause.sql). The database keeps the pauses and says how
// many days the renewal should have moved in total for the member's current subscription; the subscription's metadata
// says how many days it has moved already. The difference moves trial_end (no proration), and the new total is saved
// in the same update, so running this again changes nothing.
import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

export interface PauseDeps {
  stripe: Pick<Stripe, "subscriptions">;
  rpc: Rpc;
}

const DAY = 86400;
const KEY = "tsunami_pause_days";

// Stripe moved current_period_end from the subscription to its items in API version 2025-03-31.
function periodEnd(sub: Stripe.Subscription): number | null {
  const top = (sub as unknown as { current_period_end?: number }).current_period_end;
  const item = (sub.items?.data?.[0] as unknown as { current_period_end?: number } | undefined)?.current_period_end;
  return top ?? item ?? null;
}

export async function syncPauseShift(
  deps: PauseDeps,
  userId: string,
): Promise<{ moved_days: number; next_charge?: number }> {
  const t = await deps.rpc<{ subscription: string | null; days: number; rev?: string } | null>("pause_stripe_target", {
    p_user: userId,
  });
  if (!t || !t.subscription) return { moved_days: 0 };
  const sub = await deps.stripe.subscriptions.retrieve(t.subscription);
  const applied = Number(sub.metadata?.[KEY] ?? 0) || 0;
  const delta = t.days - applied;
  if (delta === 0) return { moved_days: 0 };
  const now = Math.floor(Date.now() / 1000);
  // The next charge is the end of a trial still running (an earlier pause), otherwise the end of the paid period.
  const base = sub.trial_end && sub.trial_end > now ? sub.trial_end : periodEnd(sub);
  if (!base) throw new Error(`Subscription ${sub.id} has no next charge date.`);
  const target = base + delta * DAY;
  await deps.stripe.subscriptions.update(sub.id, {
    trial_end: target > now + 60 ? target : "now",
    proration_behavior: "none",
    metadata: { [KEY]: String(t.days) },
  }, { idempotencyKey: `pause-${sub.id}-${applied}-${t.days}${t.rev ? `-${t.rev}` : ""}` });
  return { moved_days: delta, next_charge: target };
}
