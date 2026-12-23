// Opening Stripe Checkout for a membership. One that renews gets one Checkout per player at a time: the database keeps
// the attempt (recurring_checkouts in 20261219021304_recurring_checkout_and_pack_refunds.sql) with the request sent to
// Stripe, so a second tap, another tab or a retry after a lost reply finds the same Checkout instead of opening
// another. Choosing another plan, or the same one at a new price, closes the open Checkout first, so only one can be
// paid.
import type Stripe from "npm:stripe@17.7.0";
import { refused } from "./refund_core.ts";
import type { Rpc } from "./types.ts";

type Checkout = Pick<Stripe["checkout"]["sessions"], "create" | "retrieve" | "list" | "expire">;
type Result = { url?: string; problem?: string };

const FINISHED = "Your membership checkout finished. Check your Account page while we confirm it.";

async function createMembershipSession(
  sessions: Checkout,
  params: Stripe.Checkout.SessionCreateParams,
  key?: string,
): Promise<Stripe.Checkout.Session> {
  try {
    return await sessions.create(params, key ? { idempotencyKey: key } : undefined);
  } catch (e) {
    // An account without ACH activated (for example a new live account) refuses us_bank_account: sell by card instead
    // of failing the purchase.
    const err = e as { type?: string; param?: string; message?: string };
    if (
      err.type !== "StripeInvalidRequestError" ||
      !(err.param?.startsWith("payment_method_types") || err.message?.includes("payment_method_types"))
    ) throw e;
    console.warn("ACH not available on this Stripe account; membership Checkout falls back to cards");
    // Stripe saves the refusal under the key and rejects the key with different details, so cards need their own. Every
    // attempt gets the same saved refusal, so they all end up at the same card Checkout.
    return await sessions.create(
      { ...params, payment_method_types: ["card"] },
      key ? { idempotencyKey: key + "-card" } : undefined,
    );
  }
}

// Only Stripe knows whether a Checkout was paid a moment ago. One that was can't be closed, and comes back as complete.
async function closeSession(sessions: Checkout, id: string): Promise<Stripe.Checkout.Session> {
  try {
    return await sessions.expire(id);
  } catch (e) {
    const session = await sessions.retrieve(id);
    if (session.status === "open") throw e;
    return session;
  }
}

// Closes the membership Checkouts a player still has open, except the attempt to keep. The ones for practices and packs
// have no plan_id and stay open. False when one was just paid, so they must not be sold another.
async function closeOthers(sessions: Checkout, customer: string | undefined, keep?: string): Promise<boolean> {
  let cursor: string | undefined;
  do {
    const page = await sessions.list({ customer, status: "open", limit: 100, starting_after: cursor });
    for (const { id, metadata } of page.data) {
      if (!metadata?.plan_id || (keep && metadata.membership_checkout_id === keep)) continue;
      if ((await closeSession(sessions, id)).status === "complete") return false;
    }
    cursor = page.has_more ? page.data.at(-1)?.id : undefined;
  } while (cursor);
  return true;
}

type Attempt = {
  id: string;
  current: boolean; // still the plan, price and start date they chose
  created_at: number;
  expires_at: number;
  stripe_session_id: string | null;
  params: Stripe.Checkout.SessionCreateParams;
};

async function findSession(sessions: Checkout, attempt: Attempt): Promise<Stripe.Checkout.Session | null> {
  // If the previous request lost its Stripe response, recover the session before trying to create one.
  let cursor: string | undefined;
  do {
    const page = await sessions.list({
      customer: attempt.params.customer,
      created: { gte: attempt.created_at - 60 },
      limit: 100,
      starting_after: cursor,
    });
    const match = page.data.find((session) => session.metadata?.membership_checkout_id === attempt.id);
    if (match) return match;
    cursor = page.has_more ? page.data.at(-1)?.id : undefined;
  } while (cursor);
  return null;
}

export async function recurringCheckout(
  deps: { rpc: Rpc; sessions: Checkout },
  args: { userId: string; planId: string; terms: unknown; params: Stripe.Checkout.SessionCreateParams },
): Promise<Result> {
  const { rpc, sessions } = deps;
  let replace: string | null = null;
  for (let i = 0; i < 2; i++) {
    const attempt: Attempt | { problem: string } = await rpc("reserve_recurring_checkout", {
      p_user: args.userId,
      p_plan: args.planId,
      p_terms: args.terms,
      p_params: args.params,
      p_replace: replace,
    });
    if ("problem" in attempt) return attempt;
    // Another tab chose something else while we replaced the old attempt: leave the Checkout it just opened.
    if (i > 0 && !attempt.current) break;

    const now = Math.floor(Date.now() / 1000);
    let session: Stripe.Checkout.Session | null = null;
    if (attempt.stripe_session_id) {
      // Unknown to Stripe (an attempt made in test mode, after the switch to live): the same as having none.
      session = await sessions.retrieve(attempt.stripe_session_id).catch((e) => {
        if ((e as { code?: string }).code !== "resource_missing") throw e;
        return null;
      });
    } else {
      session = await findSession(sessions, attempt);
    }
    // One they no longer want is made too: another tab may be making it right now, and the same key gets the same
    // Checkout, so it can be closed below.
    if (!session && attempt.expires_at - now >= 31 * 60) {
      const { params } = attempt;
      if (!params.success_url) throw new Error("Membership checkout requires a success URL");
      if (!await closeOthers(sessions, params.customer, attempt.id)) return { problem: FINISHED };
      const metadata = { ...params.metadata, membership_checkout_id: attempt.id };
      session = await createMembershipSession(sessions, {
        ...params,
        success_url: params.success_url.replace("?member={CHECKOUT_SESSION_ID}", `?member=${attempt.id}`),
        metadata,
        ...(params.mode === "subscription"
          ? {
            subscription_data: {
              ...params.subscription_data,
              metadata: { ...params.subscription_data?.metadata, ...metadata },
            },
          }
          : { payment_intent_data: { ...params.payment_intent_data, metadata } }),
        expires_at: attempt.expires_at,
      }, "membership-checkout-" + attempt.id).catch(async (e) => {
        // Refused outright: Stripe repeats that answer to the same request, so let the next tap start a new one.
        if (refused(e) && e.statusCode < 500) {
          await rpc("finish_recurring_checkout", { p_user: args.userId, p_attempt: attempt.id });
        }
        throw e;
      });
      if (!await rpc<boolean>("checkout_attempt_current", { p_user: args.userId, p_attempt: attempt.id })) {
        if (session.status === "open") session = await closeSession(sessions, session.id);
        return { problem: session.status === "complete" ? FINISHED : "Your checkout changed. Try again." };
      }
    }

    if (session?.status === "open" && !attempt.current) session = await closeSession(sessions, session.id);

    // Check the Stripe state before releasing a reservation. A completed session can outlive its
    // original expiry if the webhook has not reached us yet.
    if (session?.status === "expired" || (!session && attempt.expires_at <= now)) {
      replace = attempt.id;
      continue;
    }
    if (session?.status === "complete") {
      await rpc("save_recurring_checkout", { p_user: args.userId, p_attempt: attempt.id, p_session: session.id });
      return { problem: FINISHED };
    }
    if (!session?.url) return { problem: "Your last checkout is closing. Try again shortly." };
    await rpc("save_recurring_checkout", { p_user: args.userId, p_attempt: attempt.id, p_session: session.id });
    // Every Checkout this app saves names its plan; one without would have been dropped from the call and failed.
    const plan = attempt.params.metadata?.plan_id;
    if (typeof plan !== "string") throw new Error("A saved membership Checkout has no plan.");
    await rpc("save_membership_checkout_attempt", { p_user: args.userId, p_plan: plan, p_session: session.id });
    return { url: session.url };
  }

  return { problem: "Your checkout changed. Try again." };
}

export const oneTimeCheckout = recurringCheckout;
