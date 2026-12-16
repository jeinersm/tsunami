// A coach charges a player's saved card for a spot the coach added them to after the session started.
// The database decides whether that is allowed and how much (owed_charge: owed, and the player has allowed coach
// charges); this only finds the card, charges it and records the payment with confirm_paid.
import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";
import { applyAccountCredit } from "./account_credit.ts";

export interface ChargeDeps {
  stripe: Pick<Stripe, "paymentIntents" | "paymentMethods" | "customers" | "refunds">;
  rpc: Rpc;
}

export class ChargeProblem extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

type Terms = { problem?: string; user_id: string; amount: number; customer: string; email: string; label: string; name: string };
type Confirm = { ok: boolean; already?: boolean; reason?: string };

const PAY_LINK = "Send them the Pay link instead.";

export type ChargeResult = { ok: boolean; payment_intent: string; amount: number; already?: boolean; card?: string; credit?: boolean };

export async function chargeOwed(deps: ChargeDeps, signupId: string, actor: string): Promise<ChargeResult> {
  const t = await deps.rpc<Terms>("owed_charge", { p_signup: signupId, p_actor: actor });
  if (t.problem) throw new ChargeProblem(t.problem, t.problem === "Coaches only." ? 403 : 409);

  // Charged already (the coach clicked again after a timeout)? Record that payment instead of charging twice.
  const recent = await deps.stripe.paymentIntents.list({ customer: t.customer, limit: 20, expand: ["data.latest_charge"] });
  const prior = recent.data.find((pi) => pi.metadata?.signup_id === signupId && pi.status === "succeeded");
  if (prior) return { ...(await record(deps, signupId, prior)), amount: prior.amount, already: true };

  // Account credit first (029), after the check above so a retried click never spends credit on a spot already paid.
  const credit = await applyAccountCredit(deps.rpc, signupId);
  if (credit.paid) return { ok: true, payment_intent: "", amount: 0, credit: true };
  t.amount = credit.amount_cents;

  const card = await savedCard(deps, t.customer);
  if (!card) throw new ChargeProblem(`They have no saved card yet. ${PAY_LINK}`);

  let pi: Stripe.PaymentIntent;
  try {
    pi = await deps.stripe.paymentIntents.create({
      amount: t.amount,
      currency: "usd",
      customer: t.customer,
      payment_method: card.id,
      payment_method_types: ["card"],
      off_session: true,
      confirm: true,
      description: `SF Tsunami: ${t.label} (added by a coach)`,
      receipt_email: t.email || undefined,
      metadata: { signup_id: signupId, user_id: t.user_id, charged_by: actor },
      expand: ["latest_charge"],
    }, { idempotencyKey: `coach-charge-${signupId}-${card.id}-${Math.floor(Date.now() / 60_000)}` });
  } catch (e) {
    const err = e as { type?: string; code?: string; message?: string };
    if (err.type === "StripeCardError" || err.code === "card_declined" || err.code === "authentication_required") {
      const why = err.code === "authentication_required"
        ? "Their bank wants them to confirm this payment themselves."
        : `The card was declined${err.message ? ` (${err.message.replace(/\.$/, "")})` : ""}.`;
      throw new ChargeProblem(`${why} ${PAY_LINK}`, 402);
    }
    throw e;
  }
  if (pi.status !== "succeeded") {
    await deps.stripe.paymentIntents.cancel(pi.id).catch(() => {});
    throw new ChargeProblem(`Their bank wants them to confirm this payment themselves. ${PAY_LINK}`, 402);
  }
  const done = { ...(await record(deps, signupId, pi)), amount: pi.amount, card: `${card.card?.brand ?? "card"} ${card.card?.last4 ?? ""}`.trim() };
  // Activity log for coaches. The charge has gone through; a logging problem must not make it look like it failed.
  await deps.rpc("log_owed_charge", { p_signup: signupId, p_actor: actor, p_amount: pi.amount, p_card: done.card })
    .catch((e) => console.error("activity log skipped", e));
  return done;
}

// The customer's default card if it is a card, otherwise their newest saved card.
async function savedCard(deps: ChargeDeps, customerId: string): Promise<Stripe.PaymentMethod | null> {
  const cards = (await deps.stripe.paymentMethods.list({ customer: customerId, type: "card", limit: 10 })).data;
  if (!cards.length) return null;
  const customer = await deps.stripe.customers.retrieve(customerId);
  const def = "deleted" in customer && customer.deleted ? null : customer.invoice_settings?.default_payment_method;
  const defId = typeof def === "string" ? def : def?.id;
  return cards.find((c) => c.id === defId) ?? cards[0];
}

async function record(deps: ChargeDeps, signupId: string, pi: Stripe.PaymentIntent) {
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const res = await deps.rpc<Confirm>("confirm_paid", {
    p_signup: signupId, p_intent: pi.id, p_session: null, p_amount: pi.amount_received || pi.amount,
    p_receipt: charge?.receipt_url ?? null,
  });
  if (res.ok) return { ok: true, payment_intent: pi.id };
  // Settled some other way meanwhile (marked paid, waived, removed): give the money back.
  const refund = await deps.stripe.refunds.create({ payment_intent: pi.id, metadata: { signup_id: signupId, reason: res.reason ?? "refused" } },
    { idempotencyKey: `refund-${pi.id}` });
  await deps.rpc("record_refund_for_intent", { p_intent: pi.id, p_refund: refund.id, p_amount: refund.amount });
  throw new ChargeProblem("That spot was already settled, so the charge was refunded straight away.", 409);
}
