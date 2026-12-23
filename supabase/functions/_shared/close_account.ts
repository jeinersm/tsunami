// Closing a player's account. The database blanks the profile and keeps the club's records (close_account in
// 015_my_data.sql); then the Stripe customer is deleted, which removes saved cards and stops any renewal; then the
// sign-in is soft-deleted, so the login row stays and nothing that references it cascades. Every step is safe to
// repeat, so a player whose closing stopped partway can press the button again.
import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

export type CloseDeps = {
  stripe: { customers: Pick<Stripe["customers"], "del"> };
  rpc: Rpc;
  softDeleteUser: (userId: string) => Promise<void>;
};

export class CloseRefused extends Error {}

export async function closeAccount(deps: CloseDeps, userId: string): Promise<{ already: boolean }> {
  let closed: { already: boolean; stripe_customer_id: string | null };
  try {
    closed = await deps.rpc("close_account", { p_user: userId });
  } catch (e) {
    // The database's own reason (an upcoming signup, money owed, a coach), which the player can act on.
    if ((e as { code?: string }).code === "P0001") {
      throw new CloseRefused(String((e as Error).message).replace(/^close_account:\s*/, ""));
    }
    throw e;
  }
  if (closed.stripe_customer_id) {
    try {
      await deps.stripe.customers.del(closed.stripe_customer_id);
    } catch (e) {
      if ((e as { code?: string }).code !== "resource_missing") throw e; // already deleted
    }
    await deps.rpc("close_account_stripe_done", { p_user: userId });
  }
  await deps.softDeleteUser(userId);
  return { already: closed.already };
}
