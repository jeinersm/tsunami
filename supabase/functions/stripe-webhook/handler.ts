// Stripe webhook logic, kept apart from index.ts so tests can run it with a mocked Stripe and a real database.
// Every rule (who gets the spot, what is refunded, what a membership covers) is decided by database functions;
// this file only moves facts between Stripe and those functions.
import type Stripe from "npm:stripe@17.7.0";
import { fail, json } from "../_shared/http.ts";
import { idOf, type Rpc } from "../_shared/types.ts";
import { applyCodeAction } from "../_shared/discounts.ts";
import { createLogger, type LogSink, requestIdFrom } from "../_shared/log.ts";
import { recordRefundFailed, refundFailed } from "../_shared/refund_core.ts";
import { refundTournamentPayment } from "../_shared/tournament.ts";

export type { Rpc };
export type StripeLike = Pick<Stripe, "webhooks" | "paymentIntents" | "refunds" | "subscriptions" | "invoices">;
export interface Deps {
  stripe: StripeLike;
  rpc: Rpc;
  webhookSecret: string;
  cryptoProvider?: Stripe.CryptoProvider;
  log?: (msg: string, extra?: unknown) => void;
  logSink?: LogSink;
}

type ConfirmResult = { ok: boolean; already?: boolean; reason?: string };

export function makeWebhookHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    const started = Date.now();
    const slog = createLogger("stripe-webhook", { request_id: requestIdFrom(req) }, deps.logSink);
    if (req.method !== "POST") return fail("Use POST.", 405);
    const signature = req.headers.get("Stripe-Signature");
    if (!signature) return fail("Missing Stripe-Signature.", 400);
    const body = await req.text();
    let event: Stripe.Event;
    try {
      event = await deps.stripe.webhooks.constructEventAsync(
        body,
        signature,
        deps.webhookSecret,
        undefined,
        deps.cryptoProvider,
      );
    } catch (_e) {
      slog.warn("signature_invalid", { duration_ms: Date.now() - started, outcome: "bad_signature" });
      return fail("Bad signature.", 400);
    }
    try {
      const result = await handleEvent(event, deps);
      slog.info(event.type, { stripe_event_id: event.id, duration_ms: Date.now() - started, outcome: "ok" });
      return json({ received: true, ...result });
    } catch (e) {
      // A 500 makes Stripe retry the event later; every step below is safe to repeat.
      slog.error(event.type, {
        stripe_event_id: event.id,
        duration_ms: Date.now() - started,
        outcome: "error",
        error: e,
      });
      deps.log?.(`stripe-webhook ${event.type} ${event.id} failed`, e instanceof Error ? e.message : e);
      return fail("Webhook handling failed; Stripe will retry.", 500);
    }
  };
}

export async function handleEvent(event: Stripe.Event, deps: Deps): Promise<Record<string, unknown>> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      try {
        return await checkoutCompleted(event.data.object as Stripe.Checkout.Session, deps);
      } catch (e) {
        // A payment the app can't use, which the player has disputed: their bank decides, so trying again is no use.
        // If the club wins, Problems in Club tools lists it.
        if ((e as { code?: string }).code !== "charge_disputed") throw e;
        return { disputed: idOf((event.data.object as Stripe.Checkout.Session).payment_intent) };
      }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.metadata?.kind !== "membership_once") return { ignored: "not an annual membership" };
      await saveMembershipAttempt(session, deps);
      await deps.rpc("finish_membership_checkout_attempt", { p_session: session.id, p_status: "failed" });
      if (session.metadata.user_id && session.metadata.membership_checkout_id) {
        await deps.rpc("finish_recurring_checkout", {
          p_user: session.metadata.user_id,
          p_attempt: session.metadata.membership_checkout_id,
        });
      }
      return { failed: session.id };
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return await subscriptionChanged(event.data.object as Stripe.Subscription, deps);
    case "invoice.paid":
      return await invoicePaid(event.data.object as Stripe.Invoice, deps);
    case "invoice.payment_failed":
      return await invoiceFailed(event.data.object as Stripe.Invoice, deps);
    case "charge.refunded":
      return await chargeRefunded(event.data.object as Stripe.Charge, deps);
    case "refund.failed":
    case "refund.updated":
      return await refundChanged(event.data.object as Stripe.Refund, deps);
    case "charge.dispute.created":
    case "charge.dispute.closed":
      return await disputeChanged(event.type, event.data.object as Stripe.Dispute, deps);
    default:
      // checkout.session.expired is ignored on purpose: holds expire in the database and the cron releases them.
      return { ignored: event.type };
  }
}

async function checkoutCompleted(session: Stripe.Checkout.Session, deps: Deps) {
  if (session.mode !== "payment") return { ignored: "not a one-time payment" };
  if (session.metadata?.kind === "membership_once") return await membershipOnce(session, deps);
  if (session.metadata?.kind === "pack") return await packPaid(session, deps);
  if (session.metadata?.kind === "tournament") return await tournamentPaid(session, deps);
  const signupId = session.metadata?.signup_id ?? session.client_reference_id;
  const intent = idOf(session.payment_intent);
  if (!signupId || !intent) return { ignored: "no signup or payment intent" };
  if (session.payment_status !== "paid") return { waiting: session.payment_status };

  const pi = await deps.stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge"] });
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const amount = session.amount_total ?? pi.amount_received ?? pi.amount;

  const res = await deps.rpc<ConfirmResult>("confirm_paid", {
    p_signup: signupId,
    p_intent: intent,
    p_session: session.id,
    p_amount: amount,
    p_receipt: charge?.receipt_url ?? null,
  });
  await deps.rpc("save_signup_checkout", { p_signup: signupId, p_session: session.id, p_intent: intent });
  if (res.ok) return { confirmed: signupId, already: !!res.already };

  // The database refused the payment (spot gone, practice closed, already paid): give the money back.
  const refund = await refundIntent(intent, deps, { signup_id: signupId });
  await deps.rpc("record_signup_checkout_refund", {
    p_session: session.id,
    p_refund: refund.id,
    p_state: refund.status,
  });
  if (refund.status === "succeeded") {
    await deps.rpc("record_refund_for_intent", { p_intent: intent, p_refund: refund.id, p_amount: refund.amount });
    return { refunded: intent, reason: res.reason, refund: refund.id };
  }
  return { refund: refund.id, refund_status: refund.status, reason: res.reason };
}

// The annual plan: a single payment. A bank (ACH) payment completes Checkout unpaid and arrives later as
// checkout.session.async_payment_succeeded. The database decides when it starts (now, or when the current membership
// ends); if it cannot be honoured (for example a subscription that renews by itself), the money goes back.
async function membershipOnce(session: Stripe.Checkout.Session, deps: Deps) {
  await saveMembershipAttempt(session, deps);
  const intent = idOf(session.payment_intent);
  if (!intent) return { ignored: "no payment intent" };
  if (session.payment_status !== "paid") return { waiting: session.payment_status };
  const pi = await deps.stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge"] });
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const res = await deps.rpc<ConfirmResult & { starts?: string; ends?: string }>("record_membership_once", {
    p_user: session.metadata?.user_id || null,
    p_customer: idOf(session.customer),
    p_plan: session.metadata?.plan_id || null,
    p_session: session.id,
    p_intent: intent,
    p_amount: session.amount_total ?? pi.amount_received ?? pi.amount,
    p_receipt: charge?.receipt_url ?? null,
  });
  if (res.ok) {
    // Bought with a discount code: one use, once.
    const code = session.metadata?.discount_code_id;
    if (code) {
      await deps.rpc("record_discount_use", {
        p_user: session.metadata?.user_id || null,
        p_customer: idOf(session.customer),
        p_code: code,
        p_ref: session.id,
        p_plan: session.metadata?.plan_id || null,
      });
    }
    await deps.rpc("finish_membership_checkout_attempt", { p_session: session.id, p_status: "confirmed" });
    if (session.metadata?.user_id && session.metadata.membership_checkout_id) {
      await deps.rpc("finish_recurring_checkout", {
        p_user: session.metadata.user_id,
        p_attempt: session.metadata.membership_checkout_id,
      });
    }
    return { membership_once: res };
  }
  const refund = await refundIntent(intent, deps, { kind: "membership_once" });
  await deps.rpc("record_membership_checkout_refund", {
    p_session: session.id,
    p_refund: refund.id,
    p_state: refund.status,
  });
  if (session.metadata?.user_id && session.metadata.membership_checkout_id) {
    await deps.rpc("finish_recurring_checkout", {
      p_user: session.metadata.user_id,
      p_attempt: session.metadata.membership_checkout_id,
    });
  }
  deps.log?.(`one-time membership ${intent} refunded: ${res.reason}`);
  return { refunded: intent, reason: res.reason, refund: refund.id };
}

async function saveMembershipAttempt(session: Stripe.Checkout.Session, deps: Deps) {
  const meta = session.metadata;
  if (!meta?.user_id || !meta.plan_id) return;
  if (meta.membership_checkout_id) {
    await deps.rpc("save_recurring_checkout", {
      p_user: meta.user_id,
      p_attempt: meta.membership_checkout_id,
      p_session: session.id,
    });
  }
  await deps.rpc("save_membership_checkout_attempt", {
    p_user: meta.user_id,
    p_plan: meta.plan_id,
    p_session: session.id,
  });
}

// The bootcamp pack (031_bootcamp_pack.sql). The database grants its sessions once; if it can't be honoured (they
// already have a pack, say from an old Checkout tab), the money goes back.
async function packPaid(session: Stripe.Checkout.Session, deps: Deps) {
  const intent = idOf(session.payment_intent);
  const purchase = session.metadata?.purchase_id ?? session.client_reference_id;
  if (!intent || !purchase) return { ignored: "no purchase or payment intent" };
  if (session.payment_status !== "paid") return { waiting: session.payment_status };
  const pi = await deps.stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge"] });
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const res = await deps.rpc<{ ok: boolean; already?: boolean; reason?: string }>("complete_pack_purchase", {
    p_purchase: purchase,
    p_intent: intent,
    p_session: session.id,
    p_amount: session.amount_total ?? pi.amount_received ?? pi.amount,
    p_receipt: charge?.receipt_url ?? null,
  });
  if (res.ok) return { pack: res };
  const refund = await refundIntent(intent, deps, { kind: "pack" });
  await deps.rpc("record_rejected_pack_checkout", {
    p_purchase: purchase,
    p_intent: intent,
    p_refund: refund.id,
    p_state: refund.status,
  });
  deps.log?.(`bootcamp pack ${intent} refunded: ${res.reason}`);
  return { refunded: intent, reason: res.reason, refund: refund.id };
}

// A tournament spot (20261228150000_tournament_payments.sql). If they lost the spot or had already paid, the database
// marks the whole payment as owed back. A refund that can't be sent now is tried again every hour.
async function tournamentPaid(session: Stripe.Checkout.Session, deps: Deps) {
  const intent = idOf(session.payment_intent);
  const payment = session.metadata?.tournament_payment_id ?? session.client_reference_id;
  if (!intent || !payment) return { ignored: "no tournament payment or payment intent" };
  if (session.payment_status !== "paid") return { waiting: session.payment_status };
  const pi = await deps.stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge"] });
  const charge = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const res = await deps.rpc<{ payment: string; refund: boolean; already: boolean }>("complete_tournament_payment", {
    p_payment: payment,
    p_intent: intent,
    p_session: session.id,
    p_amount: session.amount_total ?? pi.amount_received ?? pi.amount,
    p_receipt: charge?.receipt_url ?? null,
  });
  if (!res.refund) return { tournament: res };
  const refund = await refundTournamentPayment(deps, res.payment).catch((e) => {
    deps.log?.(`tournament refund ${intent} not sent yet`, e instanceof Error ? e.message : e);
    return "failed";
  });
  return { tournament: res, refund };
}

// Idempotent: the same key always returns the same refund, and an already refunded charge is not an error. Stripe
// refuses a key reused with different details, so metadata must not change between deliveries of one event (the reason
// for refusing does, so it stays out).
async function refundIntent(
  intent: string,
  deps: Deps,
  metadata: Record<string, string>,
): Promise<{ id: string; amount: number; status: string }> {
  try {
    const r = await deps.stripe.refunds.create({ payment_intent: intent, metadata }, {
      idempotencyKey: `refund-${intent}`,
    });
    return { id: r.id, amount: r.amount, status: r.status ?? "pending" };
  } catch (e) {
    if ((e as { code?: string }).code !== "charge_already_refunded") throw e;
    const list = await deps.stripe.refunds.list({ payment_intent: intent, limit: 10 });
    const r = list.data.find((x) => x.status !== "failed" && x.status !== "canceled");
    if (!r) throw e;
    return { id: r.id, amount: r.amount, status: r.status ?? "pending" };
  }
}

// Stripe moved current_period_end from the subscription to its items in API version 2025-03-31.
function periodEnd(sub: Stripe.Subscription): number | null {
  const top = (sub as unknown as { current_period_end?: number }).current_period_end;
  const item = (sub.items?.data?.[0] as unknown as { current_period_end?: number } | undefined)?.current_period_end;
  return top ?? item ?? null;
}

async function subscriptionChanged(eventSub: Stripe.Subscription, deps: Deps) {
  // Events can arrive out of order, so act on the subscription as it is now, not as the event describes it.
  let sub = eventSub;
  try {
    sub = await deps.stripe.subscriptions.retrieve(eventSub.id);
  } catch (e) {
    if ((e as { code?: string }).code !== "resource_missing") throw e;
  }
  const end = periodEnd(sub);
  const res = await deps.rpc<{ ok: boolean; reason?: string; user_id?: string; active?: boolean }>(
    "apply_subscription",
    {
      p_user: sub.metadata?.user_id || null,
      p_customer: idOf(sub.customer),
      p_plan: sub.metadata?.plan_id || null,
      p_sub: sub.id,
      p_status: sub.status,
      p_period_end: end ? new Date(end * 1000).toISOString() : null,
      p_cancel_at_end: !!(sub.cancel_at_period_end || sub.cancel_at),
    },
  );
  if (!res.ok) deps.log?.(`subscription ${sub.id} not applied: ${res.reason}`);
  // Saved, or over without being used: the Checkout it came from is done, so they may open another one later.
  const checkout = sub.metadata?.membership_checkout_id;
  if (checkout && res.ok && res.active && res.user_id) {
    await deps.rpc("link_subscription_checkout", { p_user: res.user_id, p_attempt: checkout, p_sub: sub.id });
  }
  // "superseded": it was bought, and then set to end before this message came.
  if (
    checkout &&
    ((res.ok && res.active) || res.reason === "superseded" || sub.status === "canceled" ||
      sub.status === "incomplete_expired")
  ) {
    await deps.rpc("finish_recurring_checkout", { p_user: res.user_id ?? sub.metadata.user_id, p_attempt: checkout });
  }
  // A discount code: the database counts the use, and says whether the subscription must stop renewing because the code
  // will not be live on the renewal date (or may renew again because a coach brought the code back).
  const code = await deps.rpc<{ action: string | null }>("membership_code_check", {
    p_sub: sub.id,
    p_code: sub.metadata?.discount_code_id || null,
  });
  const told = await applyCodeAction(deps.stripe, sub, code?.action);
  return { membership: res, ...(told ? { code: told } : {}) };
}

// The subscription's metadata moved under invoice.parent in API version 2025-03-31.
function invoiceUser(inv: Stripe.Invoice): string | null {
  const x = inv as unknown as {
    subscription_details?: { metadata?: Record<string, string> };
    parent?: { subscription_details?: { metadata?: Record<string, string> } };
  };
  return x.subscription_details?.metadata?.user_id ?? x.parent?.subscription_details?.metadata?.user_id ?? null;
}

// The payment intent that paid the invoice, so a refund of it can be matched later. It moved under
// invoice.payments in API version 2025-03-31.
function invoiceIntent(inv: Stripe.Invoice): string | null {
  const x = inv as unknown as {
    payment_intent?: string | { id: string } | null;
    payments?: { data?: { payment?: { payment_intent?: string | { id: string } } }[] };
  };
  return idOf(x.payment_intent) ?? idOf(x.payments?.data?.[0]?.payment?.payment_intent) ?? null;
}

// The time the invoice paid for: its paid line that runs longest. A change of plan adds credit lines, which don't count.
function invoicePeriod(inv: Stripe.Invoice): { start: string; end: string } | null {
  const paid = (inv.lines?.data ?? []).filter((l) => l.amount > 0 && l.period?.start && l.period.end > l.period.start);
  if (!paid.length) return null;
  const { start, end } = paid.reduce((a, b) => (b.period.end > a.period.end ? b : a)).period;
  return { start: new Date(start * 1000).toISOString(), end: new Date(end * 1000).toISOString() };
}

async function invoiceIntentOrRetrieve(inv: Stripe.Invoice, deps: Deps): Promise<string | null> {
  const fromEvent = invoiceIntent(inv);
  if (fromEvent) return fromEvent;
  const retrieved = await deps.stripe.invoices.retrieve(inv.id, {
    expand: ["payments.data.payment.payment_intent"],
  });
  return invoiceIntent(retrieved);
}

async function invoicePaid(inv: Stripe.Invoice, deps: Deps) {
  if (!inv.amount_paid || inv.amount_paid <= 0) return { ignored: "nothing paid" };
  const eventIntent = invoiceIntent(inv);
  const period = invoicePeriod(inv);
  const invoiceArgs = {
    p_user: invoiceUser(inv),
    p_customer: idOf(inv.customer),
    p_invoice: inv.id,
    p_amount: inv.amount_paid,
    p_receipt: inv.hosted_invoice_url ?? null,
    p_description: inv.lines?.data?.[0]?.description ?? "Membership",
    p_period_start: period?.start ?? null,
    p_period_end: period?.end ?? null,
  };
  const res = await deps.rpc<{ ok: boolean }>("record_membership_invoice", {
    ...invoiceArgs,
    p_intent: eventIntent,
  });
  const { sub, meta } = invoiceSubscription(inv);
  // A deferred Checkout creates a zero-dollar opening invoice. Its first charge
  // covers the period starting at the original trial end, even if delivery is late.
  let initial = inv.billing_reason === "subscription_create";
  if (sub && inv.billing_reason === "subscription_cycle" && meta?.membership_checkout_id) {
    const trialEnd = meta.checkout_trial_end
      ? Number(meta.checkout_trial_end)
      : (await deps.stripe.subscriptions.retrieve(sub)).trial_end;
    initial = Boolean(trialEnd && inv.lines?.data.some((line) => line.amount > 0 && line.period?.start === trialEnd));
  }
  if (res.ok) {
    const intent = eventIntent ?? await invoiceIntentOrRetrieve(inv, deps);
    if (!intent && initial) throw new Error(`Paid initial invoice ${inv.id} has no payment intent to reconcile.`);
    if (intent && !eventIntent) await deps.rpc("record_membership_invoice", { ...invoiceArgs, p_intent: intent });
    if (intent) await recordSucceededRefunds(intent, deps);
    if (initial && sub) await deps.rpc("link_checkout_invoice", { p_invoice: inv.id, p_subscription: sub });
  }
  return { invoice: res };
}

// The subscription an invoice is for, and its plan. Both moved under invoice.parent in API version 2025-03-31.
function invoiceSubscription(inv: Stripe.Invoice) {
  const x = inv as unknown as {
    subscription?: string | { id: string } | null;
    subscription_details?: { metadata?: Record<string, string> };
    parent?: { subscription_details?: { subscription?: string | { id: string }; metadata?: Record<string, string> } };
  };
  const meta = x.parent?.subscription_details?.metadata ?? x.subscription_details?.metadata;
  return {
    sub: idOf(x.subscription) ?? idOf(x.parent?.subscription_details?.subscription) ?? null,
    plan: meta?.plan_id ?? null,
    meta,
  };
}

// A membership renewal (or its retry) failed. Stripe sends this for every failed attempt; the database keeps one row
// per invoice, emails the member once, and decides what the membership still covers.
async function invoiceFailed(inv: Stripe.Invoice, deps: Deps) {
  const { sub, plan } = invoiceSubscription(inv);
  if (!sub) return { ignored: "not a membership invoice" };
  // Stripe's message can come after the subscription is over. Then it won't try again, and nobody has to follow up.
  const now = await deps.stripe.subscriptions.retrieve(sub).catch(() => null);
  if (now && ["canceled", "incomplete_expired"].includes(now.status)) return { ignored: "the subscription is over" };
  let reason: string | null = null;
  try {
    const intent = await invoiceIntentOrRetrieve(inv, deps);
    if (intent) {
      const pi = await deps.stripe.paymentIntents.retrieve(intent) as unknown as {
        last_payment_error?: { message?: string; decline_code?: string; code?: string } | null;
      };
      const err = pi.last_payment_error;
      reason = err?.message ?? err?.decline_code ?? err?.code ?? null;
    }
  } catch (_e) {
    // The reason is only shown to coaches; the failure is recorded without it.
  }
  const res = await deps.rpc("record_payment_failed", {
    p_user: invoiceUser(inv),
    p_customer: idOf(inv.customer),
    p_invoice: inv.id,
    p_sub: sub,
    p_plan: plan,
    p_amount: inv.amount_due ?? 0,
    p_attempts: inv.attempt_count ?? 1,
    p_next_attempt: inv.next_payment_attempt ? new Date(inv.next_payment_attempt * 1000).toISOString() : null,
    p_reason: reason,
  });
  return { failed_invoice: res };
}

// Stripe's list endpoint is paginated. Only completed refunds belong in the payment ledger.
async function recordSucceededRefunds(intent: string, deps: Deps) {
  let n = 0;
  let startingAfter: string | undefined;
  const cursors = new Set<string>();
  while (true) {
    const page = await deps.stripe.refunds.list({
      payment_intent: intent,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const refund of page.data) {
      if (refund.status !== "succeeded") continue;
      await deps.rpc("record_refund_for_intent", {
        p_intent: intent,
        p_refund: refund.id,
        p_amount: refund.amount,
        ...(refund.metadata?.request_id ? { p_request_id: refund.metadata.request_id } : {}),
      });
      if (
        refund.metadata?.signup_id || refund.metadata?.kind === "membership_once" || refund.metadata?.kind === "pack"
      ) {
        await deps.rpc("update_checkout_refund_state", { p_refund: refund.id, p_state: refund.status });
      }
      await deps.rpc("update_coach_charge_refund_status", { p_refund: refund.id, p_status: refund.status });
      n++;
    }
    if (!page.has_more) break;
    const next = page.data.at(-1)?.id;
    if (!next || cursors.has(next)) throw new Error("Stripe returned an invalid refund pagination cursor.");
    cursors.add(next);
    startingAfter = next;
  }
  return { refunds_recorded: n };
}

// Covers refunds made in the Stripe dashboard. Refunds this app made are already recorded, and recording twice is a
// no-op.
async function chargeRefunded(charge: Stripe.Charge, deps: Deps) {
  const intent = idOf(charge.payment_intent);
  if (!intent) return { ignored: "no payment intent" };
  return await recordSucceededRefunds(intent, deps);
}

// Stripe can take back a refund it accepted, days later: the card is gone, or someone cancelled it in the dashboard.
// Track auto-refunds through their final state, and record failed refunds in the payment ledger.
async function refundChanged(refund: Stripe.Refund, deps: Deps) {
  const kind = refund.metadata?.kind;
  if ((kind === "membership_once" || kind === "pack" || refund.metadata?.signup_id) && refund.status) {
    await deps.rpc("update_checkout_refund_state", { p_refund: refund.id, p_state: refund.status });
  }
  if (refund.status === "succeeded" && idOf(refund.payment_intent)) {
    await deps.rpc("record_refund_for_intent", {
      p_intent: idOf(refund.payment_intent),
      p_refund: refund.id,
      p_amount: refund.amount,
      ...(refund.metadata?.request_id ? { p_request_id: refund.metadata.request_id } : {}),
    });
  }
  if (refundFailed(refund)) {
    const result = await recordRefundFailed(deps.rpc, refund);
    await deps.rpc("update_coach_charge_refund_status", { p_refund: refund.id, p_status: refund.status });
    return { refund_failed: result };
  }
  if (refund.status) {
    await deps.rpc("update_coach_charge_refund_status", { p_refund: refund.id, p_status: refund.status });
  }
  return { ignored: `refund ${refund.status}` };
}
// Record Stripe charge disputes (chargebacks) in the admin audit log so coaches and the treasurer see
// them immediately with the dispute ID, amount, reason, status, and evidence deadline.
async function disputeChanged(
  eventType: "charge.dispute.created" | "charge.dispute.closed",
  dispute: Stripe.Dispute,
  deps: Deps,
) {
  const action = eventType === "charge.dispute.created" ? "stripe_dispute_created" : "stripe_dispute_closed";
  const amount = `$${(dispute.amount / 100).toFixed(2)} ${(dispute.currency ?? "usd").toUpperCase()}`;
  const dueBy = dispute.evidence_details?.due_by
    ? new Date(dispute.evidence_details.due_by * 1000).toISOString()
    : null;
  const dueDay = dispute.evidence_details?.due_by
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(
      new Date(dispute.evidence_details.due_by * 1000),
    )
    : null;
  const chargeId = idOf(dispute.charge);
  const paymentIntent = idOf(dispute.payment_intent);
  const summary = eventType === "charge.dispute.created"
    ? `Stripe dispute opened (${dispute.id}): ${amount} — ${dispute.reason}${dueDay ? ` (evidence due ${dueDay})` : ""}`
    : `Stripe dispute closed (${dispute.id}): ${amount} — ${dispute.status}`;
  const details = {
    dispute_id: dispute.id,
    charge_id: chargeId,
    payment_intent: paymentIntent,
    amount_cents: dispute.amount,
    currency: dispute.currency,
    reason: dispute.reason,
    status: dispute.status,
    evidence_due_by: dueBy,
  };
  await deps.rpc("log_stripe_dispute", {
    p_action: action,
    p_dispute_id: dispute.id,
    p_summary: summary,
    p_details: details,
  });
  deps.log?.(summary, details);
  return { dispute: dispute.id, status: dispute.status, action };
}
