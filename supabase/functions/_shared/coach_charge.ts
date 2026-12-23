// A coach charges a player's saved card for a spot the coach added them to after the session started.
// The database decides whether that is allowed and how much (owed_charge: owed, and the player has allowed coach
// charges); this only finds the card, charges it and records the payment with confirm_paid.
import type Stripe from "npm:stripe@17.7.0";
import { recordRefundFailed, refundFailed } from "./refund_core.ts";
import type { Rpc } from "./types.ts";

export interface ChargeDeps {
  stripe: Pick<Stripe, "paymentIntents" | "paymentMethods" | "customers" | "refunds">;
  rpc: Rpc;
}

export class ChargeProblem extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

type Terms = {
  problem?: string;
  user_id: string;
  amount: number;
  customer: string;
  email: string;
  label: string;
  name: string;
};
type Confirm = { ok: boolean; already?: boolean; reason?: string };
type Attempt = { id: string; card: string; idempotency_key: string; params: Stripe.PaymentIntentCreateParams };
type ChargeTerms = Partial<Terms> & {
  attempt?: Attempt;
  expired?: boolean;
  credit?: boolean;
  needs_card?: boolean;
  eligibility_problem?: string | null;
};

const PAY_LINK = "Send them the Pay link instead.";

export type ChargeResult = {
  ok: boolean;
  payment_intent: string;
  amount: number;
  already?: boolean;
  card?: string;
  credit?: boolean;
};

export async function chargeOwed(deps: ChargeDeps, signupId: string, actor: string): Promise<ChargeResult> {
  let t = await deps.rpc<ChargeTerms>("coach_charge_terms", { p_signup: signupId, p_actor: actor });
  checkProblem(t);
  if (!t.attempt) {
    // Recover charges made before attempts were persisted, before spending any credit.
    const recent = await deps.stripe.paymentIntents.list({
      customer: t.customer!,
      limit: 20,
      expand: ["data.latest_charge"],
    });
    const prior = recent.data.find((pi) => pi.metadata?.signup_id === signupId && pi.status === "succeeded");
    if (prior) {
      // Another coach may have reserved and charged while this list request was in flight.
      const current = await deps.rpc<ChargeTerms>("coach_charge_terms", { p_signup: signupId, p_actor: actor });
      if (current.problem === "Coaches only.") checkProblem(current);
      if (current.attempt && current.attempt.id === prior.metadata?.coach_attempt) {
        return {
          ...(await record(deps, signupId, prior, current.attempt.id)),
          amount: prior.amount,
          already: true,
          card: current.attempt.card,
        };
      }
      return { ...(await record(deps, signupId, prior)), amount: prior.amount, already: true };
    }

    t = await deps.rpc<ChargeTerms>("reserve_coach_charge", {
      p_signup: signupId,
      p_actor: actor,
      p_customer: t.customer ?? null,
      p_card_id: null,
      p_card: "",
    });
    checkProblem(t);
    if (t.credit) return { ok: true, payment_intent: "", amount: 0, credit: true };
    if (t.needs_card) {
      const card = await savedCard(deps, t.customer!);
      if (!card) throw new ChargeProblem(`They have no saved card yet. ${PAY_LINK}`);
      t = await deps.rpc<ChargeTerms>("reserve_coach_charge", {
        p_signup: signupId,
        p_actor: actor,
        p_customer: t.customer ?? null,
        p_card_id: card.id,
        p_card: `${card.card?.brand ?? "card"} ${card.card?.last4 ?? ""}`.trim(),
      });
      checkProblem(t);
      if (t.credit) return { ok: true, payment_intent: "", amount: 0, credit: true };
    }
  }
  const attempt = t.attempt!;
  // A replay can be the first call reaching Stripe, so re-check consent and the debt immediately before sending it.
  const current = await deps.rpc<ChargeTerms>("coach_charge_terms", { p_signup: signupId, p_actor: actor });
  if (current.problem === "Coaches only.") checkProblem(current);
  if (current.attempt?.id !== attempt.id || current.eligibility_problem || current.expired) {
    return await recoverAttempt(deps, signupId, attempt);
  }
  const params = attempt.params;

  let pi: Stripe.PaymentIntent;
  try {
    pi = await deps.stripe.paymentIntents.create(params, { idempotencyKey: attempt.idempotency_key });
  } catch (e) {
    const err = e as { type?: string; code?: string; message?: string; payment_intent?: Stripe.PaymentIntent };
    if (err.type === "StripeCardError" && err.payment_intent) {
      pi = err.payment_intent;
    } else if (err.type === "StripeCardError") {
      await deps.rpc("close_coach_charge", { p_attempt: attempt.id, p_state: "failed" });
      const why = err.code === "authentication_required"
        ? "Their bank wants them to confirm this payment themselves."
        : `The card was declined${err.message ? ` (${err.message.replace(/\.$/, "")})` : ""}.`;
      throw new ChargeProblem(`${why} ${PAY_LINK}`, 402);
    } else {
      throw e;
    }
  }
  if (pi.status === "processing") {
    pi = await deps.stripe.paymentIntents.retrieve(pi.id, { expand: ["latest_charge"] });
  }
  if (pi.status !== "succeeded") {
    if (pi.status === "canceled") {
      await deps.rpc("close_coach_charge", { p_attempt: attempt.id, p_state: "failed" });
    } else if (
      pi.status === "requires_action" || pi.status === "requires_payment_method" ||
      pi.status === "requires_confirmation"
    ) {
      let current: Stripe.PaymentIntent;
      try {
        current = await deps.stripe.paymentIntents.cancel(pi.id);
      } catch (e) {
        // A cancellation can succeed at Stripe even when its response was lost.
        current = await deps.stripe.paymentIntents.retrieve(pi.id, { expand: ["latest_charge"] }).catch(() => {
          throw e;
        });
      }
      if (current.status === "succeeded") {
        return { ...(await record(deps, signupId, current, attempt.id)), amount: current.amount, card: attempt.card };
      }
      if (current.status !== "canceled") {
        throw new ChargeProblem("This charge is still being processed. Try again later.");
      }
      await deps.rpc("close_coach_charge", { p_attempt: attempt.id, p_state: "failed" });
    } else {
      throw new ChargeProblem("This charge is still being processed. Try again later.");
    }
    throw new ChargeProblem(`Their bank wants them to confirm this payment themselves. ${PAY_LINK}`, 402);
  }
  return { ...(await record(deps, signupId, pi, attempt.id)), amount: pi.amount, card: attempt.card };
}

function checkProblem(t: ChargeTerms) {
  if (t.problem) throw new ChargeProblem(t.problem, t.problem === "Coaches only." ? 403 : 409);
}

async function recoverAttempt(deps: ChargeDeps, signupId: string, attempt: Attempt): Promise<ChargeResult> {
  // Search can lag behind Stripe writes. No result (or an inconclusive result) never proves no charge was made.
  const found = await deps.stripe.paymentIntents.search({
    query: `metadata['coach_attempt']:'${attempt.id}'`,
    limit: 2,
    expand: ["data.latest_charge"],
  });
  if (!found.has_more && found.data.length === 1) {
    const pi = found.data[0];
    const customer = typeof pi.customer === "string" ? pi.customer : pi.customer?.id;
    const method = typeof pi.payment_method === "string" ? pi.payment_method : pi.payment_method?.id;
    const metadata = typeof attempt.params.metadata === "object" ? attempt.params.metadata : undefined;
    const matches = pi.metadata?.coach_attempt === attempt.id &&
      pi.metadata?.signup_id === signupId && pi.metadata?.user_id === metadata?.user_id &&
      customer === attempt.params.customer && method === attempt.params.payment_method &&
      pi.amount === attempt.params.amount && pi.currency === "usd";
    if (matches && pi.status === "succeeded" && pi.amount_received === pi.amount) {
      return {
        ...(await record(deps, signupId, pi, attempt.id)),
        amount: pi.amount,
        already: true,
        card: attempt.card,
      };
    }
    if (matches && pi.status === "canceled" && pi.amount_received === 0) {
      await deps.rpc("close_coach_charge", { p_attempt: attempt.id, p_state: "failed" });
      throw new ChargeProblem(`The previous charge was canceled. ${PAY_LINK}`, 402);
    }
  }
  throw new ChargeProblem(
    "This charge needs checking in Stripe before retrying or sending a Pay link. Do not charge again yet.",
  );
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

async function record(deps: ChargeDeps, signupId: string, pi: Stripe.PaymentIntent, attemptId?: string) {
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const amount = pi.amount_received || pi.amount;
  const res = attemptId
    ? await deps.rpc<Confirm>("finish_coach_charge", {
      p_attempt: attemptId,
      p_intent: pi.id,
      p_amount: amount,
      p_receipt: charge?.receipt_url ?? null,
    })
    : await deps.rpc<Confirm>("confirm_paid", {
      p_signup: signupId,
      p_intent: pi.id,
      p_session: null,
      p_amount: amount,
      p_receipt: charge?.receipt_url ?? null,
    });
  if (res.ok) return { ok: true, payment_intent: pi.id };
  // Settled some other way meanwhile (marked paid, waived, removed): give the money back.
  const refunds = await deps.stripe.refunds.create({ payment_intent: pi.id, metadata: { signup_id: signupId } }, {
    idempotencyKey: `refund-${pi.id}`,
  }).then((refund) => [refund]).catch(async (e: unknown) => {
    if ((e as { code?: string }).code !== "charge_already_refunded") throw e;
    const page = await deps.stripe.refunds.list({ payment_intent: pi.id, limit: 100 });
    const existing = page.data.filter((r) => r.status !== "failed" && r.status !== "canceled");
    if (page.has_more || existing.length !== 1 || existing[0].amount !== amount) throw e;
    return existing;
  });
  let refund = refunds[0];
  if (attemptId) {
    await deps.rpc("save_coach_charge_refund", {
      p_attempt: attemptId,
      p_refund: refund.id,
      p_status: refund.status,
    });
  }
  if (refund.status !== "succeeded" && !refundFailed(refund)) {
    refund = await deps.stripe.refunds.retrieve(refund.id);
    if (attemptId) {
      await deps.rpc("save_coach_charge_refund", {
        p_attempt: attemptId,
        p_refund: refund.id,
        p_status: refund.status,
      });
    }
  }
  if (refundFailed(refund)) {
    await recordRefundFailed(deps.rpc, refund);
    throw new ChargeProblem(
      "That spot was already settled, but the refund failed. Contact the club before retrying.",
      409,
    );
  }
  if (refund.status !== "succeeded") {
    throw new ChargeProblem(
      "That spot was already settled, but Stripe is still processing the refund. Contact the club before retrying.",
      409,
    );
  }
  await deps.rpc("record_refund_for_intent", { p_intent: pi.id, p_refund: refund.id, p_amount: refund.amount });
  if (attemptId) {
    await deps.rpc("save_coach_charge_refund", {
      p_attempt: attemptId,
      p_refund: refund.id,
      p_status: refund.status,
    });
  }
  throw new ChargeProblem("That spot was already settled, so the charge was refunded straight away.", 409);
}
