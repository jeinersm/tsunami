// Tournament payments (20261228150000_tournament_payments.sql). The database decides who can pay, how much, and what
// goes back; this opens Stripe Checkout, sends the refunds, and closes Stripe pages for spots that are gone.
// The webhook records the payment (complete_tournament_payment).
import type Stripe from "npm:stripe@17.7.0";
import { bookingCheckout, type BookingCheckoutSessions } from "./booking_checkout.ts";
import { recordRefundFailed, refundFailed, refused } from "./refund_core.ts";
import type { Rpc } from "./types.ts";

// Stripe's minimum is 30 minutes. Short, because the spot can go to someone else while the page is open.
const SESSION_SECONDS = 31 * 60;

type Start = {
  problem: string | null;
  id: string;
  amount_cents: number;
  name: string;
  stripe_session_id: string | null;
};

export async function tournamentCheckout(
  deps: { rpc: Rpc; stripe: { checkout: { sessions: BookingCheckoutSessions } }; customer: () => Promise<string> },
  user: { id: string; email: string },
  tournamentId: string,
  base: string,
): Promise<{ problem?: string; url?: string; reused?: boolean }> {
  const start = await deps.rpc<Start>("start_tournament_payment", { p_user: user.id, p_tournament: tournamentId });
  if (start.problem) return { problem: start.problem };
  const meta = { kind: "tournament", tournament_payment_id: start.id, user_id: user.id };
  const result = await bookingCheckout(deps, "tournament", start.id, start.stripe_session_id, {
    mode: "payment",
    // Cards and Link only, like a practice: a bank debit takes days, and the spot has a pay-by date.
    payment_method_types: ["card"],
    customer: await deps.customer(),
    client_reference_id: start.id,
    metadata: meta,
    payment_intent_data: { metadata: meta, receipt_email: user.email },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: start.amount_cents,
        product_data: { name: `SF Tsunami tournament: ${start.name}` },
      },
    }],
    expires_at: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    success_url: `${base}/?tournament=${tournamentId}#tournaments`,
    cancel_url: `${base}/#tournaments`,
  });
  if (!result.session) return { problem: result.problem };
  return { url: result.session.url ?? undefined, reused: result.reused };
}

type RefundDue = { payment_id: string; payment_intent: string; amount_cents: number; tries: number };
export interface TournamentDeps {
  rpc: Rpc;
  stripe: { refunds: Pick<Stripe["refunds"], "create" | "list"> };
}

// Sends what one payment is still owed. Safe to repeat at any time: Stripe's own list of refunds is read first, so a
// refund whose reply was lost, or one made in the dashboard, is recorded and never sent twice.
export async function refundTournamentPayment(deps: TournamentDeps, paymentId: string): Promise<"done" | "pending"> {
  const { refunds } = deps.stripe;
  const due = async () => (await deps.rpc<RefundDue[]>("tournament_refunds_due", { p_payment: paymentId }))[0];
  const owed = await due();
  if (!owed) return "done";
  const record = (refund: Stripe.Refund) =>
    deps.rpc("record_refund_for_intent", {
      p_intent: owed.payment_intent,
      p_refund: refund.id,
      p_amount: refund.amount,
      ...(refund.metadata?.request_id ? { p_request_id: refund.metadata.request_id } : {}),
    });
  const { data: inStripe, has_more } = await refunds.list({ payment_intent: owed.payment_intent, limit: 100 });
  if (has_more) throw new Error("Too many existing Stripe refunds to safely retry automatically.");
  for (const refund of inStripe) {
    if (refund.status === "succeeded") await record(refund);
    // One of ours that failed is listed for the coaches, who decide how to pay it back.
    else if (refundFailed(refund) && refund.metadata?.tournament_payment_id === paymentId) {
      await recordRefundFailed(deps.rpc, refund);
    }
  }
  const left = await due();
  if (!left) return "done";
  if (inStripe.some((refund) => refund.status !== "succeeded" && !refundFailed(refund))) return "pending";
  let refund: Stripe.Refund;
  try {
    refund = await refunds.create({
      payment_intent: left.payment_intent,
      amount: left.amount_cents,
      metadata: { kind: "tournament", tournament_payment_id: paymentId },
    }, { idempotencyKey: `refund-tournament-${paymentId}-${inStripe.length}-${left.tries}` });
  } catch (e) {
    // Stripe repeats a refusal for a day under the same key, so the next try needs a new one.
    if (refused(e)) await deps.rpc("tournament_refund_refused", { p_payment: paymentId, p_try: left.tries });
    throw e;
  }
  if (refundFailed(refund)) {
    await recordRefundFailed(deps.rpc, refund);
    return "done";
  }
  if (refund.status !== "succeeded") return "pending";
  await record(refund);
  return "done";
}

// Hourly, and right after a spot changes hands (send-refunds).
export async function settleTournaments(
  deps: TournamentDeps & { stripe: { checkout: { sessions: Pick<BookingCheckoutSessions, "retrieve" | "expire"> } } },
  limit: number,
): Promise<{ refunded: number; pending: number; failed: number; closed: number }> {
  const out = { refunded: 0, pending: 0, failed: 0, closed: 0 };
  const open = await deps.rpc<{ payment_id: string; session_id: string }[]>("tournament_checkouts_to_close", {});
  for (const { payment_id, session_id } of open.slice(0, limit)) {
    try {
      const session = await deps.stripe.checkout.sessions.retrieve(session_id);
      if (session.status === "open") await deps.stripe.checkout.sessions.expire(session_id);
      // A completed one was paid: the webhook records it and sends the money back.
      await deps.rpc("tournament_checkout_closed", { p_payment: payment_id });
      out.closed++;
    } catch (e) {
      console.error(`closing tournament checkout ${payment_id} failed`, e);
      out.failed++;
    }
  }
  const owed = await deps.rpc<RefundDue[]>("tournament_refunds_due", {});
  for (const { payment_id } of owed.slice(0, limit)) {
    try {
      out[await refundTournamentPayment(deps, payment_id) === "done" ? "refunded" : "pending"]++;
    } catch (e) {
      console.error(`refund for tournament payment ${payment_id} failed`, e);
      out.failed++;
    }
  }
  return out;
}
