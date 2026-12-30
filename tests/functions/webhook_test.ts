// Tests for supabase/functions/stripe-webhook against a real local Postgres with the real migrations.
// Run: deno task test:functions   (needs local Postgres; see README "Testing")
import { assert, assertEquals } from "jsr:@std/assert@1";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { syncCodeSubscriptions } from "../../supabase/functions/_shared/discounts.ts";
import {
  bootcamp,
  checkoutSession,
  claim,
  cryptoProvider,
  event,
  FakeStripe,
  freshDatabase,
  player,
  practice,
  rpcFor,
  signup,
  type Sql,
  uniq,
  WEBHOOK_SECRET,
} from "./harness.ts";

const sql: Sql = await freshDatabase();
const opts = { sanitizeResources: false, sanitizeOps: false };

function setup() {
  const stripe = new FakeStripe();
  const logs: string[] = [];
  const handle = makeWebhookHandler({
    stripe: stripe.asStripe(),
    rpc: rpcFor(sql),
    webhookSecret: WEBHOOK_SECRET,
    cryptoProvider,
    log: (m) => logs.push(m),
  });
  const send = async (e: Record<string, unknown>) => {
    const res = await handle(await stripe.signedRequest(e));
    return { status: res.status, body: await res.json() };
  };
  return { stripe, send, handle, logs };
}

const paymentsFor = (intent: string) =>
  sql`select kind, amount_cents, receipt_url from public.payments where stripe_id = ${intent}`;

Deno.test("payment confirms the held spot and saves the receipt", opts, async () => {
  const { stripe, send } = setup();
  const alice = await player(sql, "Alice");
  const p = await practice(sql);
  const s = await claim(sql, alice, p);
  assertEquals(s.status, "pending");
  assertEquals(s.amount_cents, 1500);

  const pi = uniq("pi");
  const res = await send(event("checkout.session.completed", checkoutSession(s.id, alice, pi)));
  assertEquals(res.status, 200);
  assertEquals(res.body.confirmed, s.id);

  const after = await signup(sql, s.id);
  assertEquals(after.status, "confirmed");
  assertEquals(after.paid_via, "stripe");
  assertEquals(after.stripe_payment_intent, pi);
  assertEquals(after.hold_expires_at, null);
  const pay = await paymentsFor(pi);
  assertEquals(pay.length, 1);
  assertEquals(pay[0].kind, "drop_in");
  assertEquals(pay[0].receipt_url, `https://pay.stripe.com/receipts/${pi}`);
  assertEquals(stripe.refundsMade.length, 0);
});

Deno.test(
  "an automatically refused practice payment waits for the provider refund and reports a later failure",
  opts,
  async () => {
    const { stripe, send } = setup();
    const user = await player(sql, "Practice refund status");
    const booking = await claim(sql, user, await practice(sql));
    await sql`update public.practices set cancelled = true where id = (select practice_id from public.signups where id = ${booking.id})`;
    const intent = uniq("pi");
    const session = checkoutSession(booking.id, user, intent);
    const create = stripe.refunds.create;
    stripe.refunds.create = async (...args) => {
      const refund = await create(...args);
      refund.status = "pending";
      return refund;
    };
    const status = async () => {
      const [row] = await sql.begin(async (tx) => {
        await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
        return await tx`select public.checkout_status('practice', ${session.id})->>'status' as status`;
      });
      return row.status;
    };
    const paid = await send(event("checkout.session.completed", session));
    assertEquals([paid.status, paid.body.refund_status, await status()], [200, "pending", "processing"]);
    assertEquals((await sql`select 1 from public.payments where refund_for = ${intent}`).length, 0);
    const [refund] = (await stripe.refunds.list({ payment_intent: intent })).data;
    refund.status = "succeeded";
    assertEquals((await send(event("refund.updated", refund))).status, 200);
    assertEquals(await status(), "refunded");
    assertEquals((await send(stripe.refundFails(intent))).status, 200);
    assertEquals(await status(), "refund_failed");
  },
);

Deno.test("a retried webhook is idempotent", opts, async () => {
  const { stripe, send } = setup();
  const bob = await player(sql, "Bob");
  const p = await practice(sql);
  const s = await claim(sql, bob, p);
  const pi = uniq("pi");
  const e = event("checkout.session.completed", checkoutSession(s.id, bob, pi));

  const first = await send(e);
  const again = await send(e); // Stripe redelivers the same event
  const dup = await send(event("checkout.session.completed", checkoutSession(s.id, bob, pi))); // or a new event, same payment
  assertEquals([first.status, again.status, dup.status], [200, 200, 200]);
  assertEquals(again.body.already, true);
  assertEquals(dup.body.already, true);
  assertEquals((await paymentsFor(pi)).length, 1);
  assertEquals((await signup(sql, s.id)).status, "confirmed");
  assertEquals(stripe.refundsMade.length, 0);
});

Deno.test("refund status webhooks settle or reopen a coach charge attempt", opts, async () => {
  const { send } = setup();
  const playerId = await player(sql, "Refund status");
  const p = await practice(sql);
  const s = await claim(sql, playerId, p);
  const attempt = crypto.randomUUID();
  const refund = uniq("re");
  const intent = uniq("pi");
  await sql`insert into public.coach_charge_attempts
    (id, signup_id, actor, idempotency_key, params, card, stripe_refund_id, stripe_refund_status)
    values (${attempt}, ${s.id}, ${playerId}, ${uniq("key")}, '{}', 'visa 4242', ${refund}, 'pending')`;

  const notice = (status: string) =>
    event("refund.updated", {
      id: refund,
      object: "refund",
      payment_intent: intent,
      amount: 1500,
      status,
      metadata: { signup_id: s.id },
    });
  await send(notice("succeeded"));
  let [row] = await sql`select state, stripe_refund_status from public.coach_charge_attempts where id = ${attempt}`;
  assertEquals([row.state, row.stripe_refund_status], ["completed", "succeeded"]);

  await send(notice("failed"));
  [row] = await sql`select state, stripe_refund_status from public.coach_charge_attempts where id = ${attempt}`;
  assertEquals([row.state, row.stripe_refund_status], ["pending", "failed"]);
});

Deno.test("a retried webhook after the player cancelled and was refunded does not re-book them", opts, async () => {
  const { send } = setup();
  const cara = await player(sql, "Cara");
  const p = await practice(sql);
  const s = await claim(sql, cara, p);
  const pi = uniq("pi");
  const e = event("checkout.session.completed", checkoutSession(s.id, cara, pi));
  await send(e);
  await sql`select public.cancel_signup_db(${s.id}, ${cara})`;
  await sql`select public.record_refund(${s.id}, ${uniq("re")}, 1500, true)`;

  const retry = await send(e);
  assertEquals(retry.status, 200);
  assertEquals(retry.body.already, true);
  const after = await signup(sql, s.id);
  assertEquals(after.status, "cancelled");
});

Deno.test("a late payment on a full practice is refunded automatically", opts, async () => {
  const { stripe, send } = setup();
  const [dana, eli] = [await player(sql, "Dana"), await player(sql, "Eli")];
  const p = await practice(sql, { fieldCap: 1 });
  const late = await claim(sql, dana, p);
  // Dana's hold runs out and the cron releases it; Eli takes the spot and pays.
  await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${late.id}`;
  await sql`select public.expire_holds()`;
  const eliSignup = await claim(sql, eli, p);
  await send(event("checkout.session.completed", checkoutSession(eliSignup.id, eli, uniq("pi"))));

  // Dana's payment finally arrives.
  const pi = uniq("pi");
  const res = await send(event("checkout.session.completed", checkoutSession(late.id, dana, pi)));
  assertEquals(res.status, 200);
  assertEquals(res.body.reason, "full");
  assertEquals(stripe.refundsMade.length, 1);
  assertEquals(stripe.refundsMade[0].params.payment_intent, pi);
  assertEquals(stripe.refundsMade[0].idempotencyKey, `refund-${pi}`);

  assertEquals((await signup(sql, late.id)).status, "cancelled");
  const [{ taken }] = await sql`select public.spots_taken(${p}, 'field') as taken`;
  assertEquals(taken, 1);
  const history =
    await sql`select kind, amount_cents from public.payments where user_id = ${dana} order by amount_cents desc`;
  assertEquals(history.map((h) => [h.kind, h.amount_cents]), [["drop_in", 1500], ["refund", -1500]]);

  // Stripe redelivers the event: no second refund, nothing re-booked.
  const retry = await send(event("checkout.session.completed", checkoutSession(late.id, dana, pi)));
  assertEquals(retry.status, 200);
  assertEquals((await sql`select count(*)::int as n from public.payments where user_id = ${dana}`)[0].n, 2);
  assertEquals((await signup(sql, late.id)).status, "cancelled");
});

Deno.test("a late payment is refunded even when the cron has not released the expired hold yet", opts, async () => {
  const { stripe, send } = setup();
  const [fay, gus] = [await player(sql, "Fay"), await player(sql, "Gus")];
  const p = await practice(sql, { fieldCap: 1 });
  const late = await claim(sql, fay, p);
  await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${late.id}`;
  const gusSignup = await claim(sql, gus, p); // the spot looks free to claim_spot, so Gus gets a hold
  assertEquals(gusSignup.status, "pending");

  const res = await send(event("checkout.session.completed", checkoutSession(late.id, fay, uniq("pi"))));
  assertEquals(res.body.reason, "full");
  assertEquals(stripe.refundsMade.length, 1);
  const [{ taken }] = await sql`select public.spots_taken(${p}, 'field') as taken`;
  assertEquals(taken, 1, "the 1-spot list must not be overbooked");
});

Deno.test("paying twice for one spot (two Checkout tabs) refunds the second payment", opts, async () => {
  const { stripe, send } = setup();
  const hal = await player(sql, "Hal");
  const s = await claim(sql, hal, await practice(sql));
  const [pi1, pi2] = [uniq("pi"), uniq("pi")];
  await send(event("checkout.session.completed", checkoutSession(s.id, hal, pi1)));
  const second = await send(event("checkout.session.completed", checkoutSession(s.id, hal, pi2)));
  assertEquals(second.body.reason, "duplicate");
  assertEquals(stripe.refundsMade.map((r) => r.params.payment_intent), [pi2]);
  const after = await signup(sql, s.id);
  assertEquals(after.stripe_payment_intent, pi1);
  assertEquals(after.refunded_at, null, "the payment that holds the spot is not marked refunded");
});

Deno.test(
  "if Stripe fails to refund, the webhook returns 500 so Stripe retries, and the retry refunds once",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [ida, jo] = [await player(sql, "Ida"), await player(sql, "Jo")];
    const p = await practice(sql, { fieldCap: 1 });
    const late = await claim(sql, ida, p);
    await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${late.id}`;
    await sql`select public.expire_holds()`;
    await claim(sql, jo, p);
    const pi = uniq("pi");
    const e = event("checkout.session.completed", checkoutSession(late.id, ida, pi));

    stripe.failRefunds = 1;
    const first = await send(e);
    assertEquals(first.status, 500);
    assertEquals(
      (await sql`select count(*)::int as n from public.payments where kind = 'refund' and user_id = ${ida}`)[0].n,
      0,
    );

    const retry = await send(e);
    assertEquals(retry.status, 200);
    assert(retry.body.refund, "refund id returned");
    const refunds = await sql`select amount_cents from public.payments where kind = 'refund' and user_id = ${ida}`;
    assertEquals(refunds.map((r) => r.amount_cents), [-1500]);
  },
);

Deno.test("a forged or wrongly signed event is rejected and changes nothing", opts, async () => {
  const { stripe, handle } = setup();
  const kim = await player(sql, "Kim");
  const s = await claim(sql, kim, await practice(sql));
  const e = event("checkout.session.completed", checkoutSession(s.id, kim, uniq("pi")));
  const forged = await handle(await stripe.signedRequest(e, "whsec_attacker"));
  assertEquals(forged.status, 400);
  const unsigned = await handle(new Request("http://x", { method: "POST", body: JSON.stringify(e) }));
  assertEquals(unsigned.status, 400);
  assertEquals((await signup(sql, s.id)).status, "pending");
});

Deno.test("checkout.session.expired is ignored (the database releases holds)", opts, async () => {
  const { send } = setup();
  const res = await send(
    event("checkout.session.expired", { id: uniq("cs"), object: "checkout.session", mode: "payment" }),
  );
  assertEquals(res.status, 200);
  assertEquals(res.body.ignored, "checkout.session.expired");
});

Deno.test("a new membership is saved from Stripe's current state and covers the player's held spot", opts, async () => {
  const { stripe, send } = setup();
  const [plan] =
    await sql`insert into public.plans (name, amount_cents, interval) values ('Monthly', 6000, 'month') returning id`;
  const lee = await player(sql, "Lee");
  const held = await claim(sql, lee, await practice(sql));
  assertEquals(held.status, "pending");

  const subId = uniq("sub");
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
  // Newer API versions put current_period_end on the item, not the subscription.
  const current = {
    id: subId,
    object: "subscription",
    status: "active",
    customer: "cus_lee",
    cancel_at_period_end: false,
    cancel_at: null,
    metadata: { user_id: lee, plan_id: plan.id },
    items: { data: [{ current_period_end: periodEnd }] },
  };
  stripe.subs.set(subId, current);
  // The event payload is stale ("incomplete"); the handler must use what Stripe says now.
  const res = await send(event("customer.subscription.created", { ...current, status: "incomplete" }));
  assertEquals(res.status, 200);

  const [m] = await sql`select status, plan_id, current_period_end from public.memberships where user_id = ${lee}`;
  assertEquals(m.status, "active");
  assertEquals(m.plan_id, plan.id);
  assertEquals(new Date(m.current_period_end).getTime(), periodEnd * 1000);
  const after = await signup(sql, held.id);
  assertEquals([after.status, after.paid_via], ["confirmed", "membership"]);

  // Cancelled in Stripe: the deleted event ends the membership.
  stripe.subs.set(subId, { ...current, status: "canceled" });
  await send(event("customer.subscription.deleted", { ...current, status: "canceled" }));
  const [ended] = await sql`select status from public.memberships where user_id = ${lee}`;
  assertEquals(ended.status, "canceled");
});

Deno.test("invoice.paid records the membership payment once, for old and new Stripe API shapes", opts, async () => {
  const { send } = setup();
  const mo = await player(sql, "Mo");
  const oldShape = {
    id: uniq("in"),
    object: "invoice",
    amount_paid: 6000,
    customer: "cus_mo",
    hosted_invoice_url: "https://invoice.stripe.com/i/1",
    subscription_details: { metadata: { user_id: mo } },
    lines: { data: [{ description: "1 × SF Tsunami Monthly membership" }] },
  };
  const e = event("invoice.paid", oldShape);
  await send(e);
  await send(e);
  const newShape = {
    id: uniq("in"),
    object: "invoice",
    amount_paid: 6000,
    customer: "cus_mo",
    hosted_invoice_url: "https://invoice.stripe.com/i/2",
    parent: { subscription_details: { metadata: { user_id: mo } } },
    lines: { data: [] },
  };
  await send(event("invoice.paid", newShape));
  await send(event("invoice.paid", { ...newShape, id: uniq("in"), amount_paid: 0 }));
  const rows =
    await sql`select kind, amount_cents, receipt_url from public.payments where user_id = ${mo} order by receipt_url`;
  assertEquals(rows.map((r) => [r.kind, r.amount_cents, r.receipt_url]), [
    ["membership", 6000, "https://invoice.stripe.com/i/1"],
    ["membership", 6000, "https://invoice.stripe.com/i/2"],
  ]);
});

Deno.test("invoice.paid saves the days the payment covers, and a later message leaves them alone", opts, async () => {
  const { send } = setup();
  const uid = await player(sql, "Covered");
  const at = (iso: string) => Date.parse(iso) / 1000;
  const line = (amount: number, from: string, to: string) => ({ amount, period: { start: at(from), end: at(to) } });
  const invoice = {
    id: uniq("in"),
    object: "invoice",
    amount_paid: 13500,
    customer: "cus_covered",
    payments: { data: [{ payment: { payment_intent: uniq("pi") } }] },
    parent: { subscription_details: { metadata: { user_id: uid } } },
    lines: {
      data: [
        line(-3000, "2026-12-16T20:00:00Z", "2027-12-31T20:00:00Z"), // unused time on the old plan, given back
        line(16500, "2026-12-16T20:00:00Z", "2027-03-16T19:00:00Z"),
      ],
    },
  };
  await send(event("invoice.paid", invoice));
  await send(event("invoice.paid", {
    ...invoice,
    lines: { data: [line(16500, "2028-01-01T20:00:00Z", "2028-04-01T20:00:00Z")] },
  }));
  const rows = await sql`select covers_from::text, covers_through::text from public.payments
    where stripe_id = ${invoice.id}`;
  assertEquals(rows.map((r) => [r.covers_from, r.covers_through]), [["2026-12-16", "2027-03-15"]]);
});

Deno.test(
  "a deferred membership Checkout follows its first paid invoice, even if a renewal arrives first",
  opts,
  async () => {
    const { send, stripe } = setup();
    const uid = await player(sql, "Deferred");
    const session = uniq("cs");
    const sub = uniq("sub");
    const trialEnd = Math.floor(Date.now() / 1000) + 7 * 86400;
    const meta = { user_id: uid, membership_checkout_id: "attempt_deferred", checkout_trial_end: String(trialEnd) };
    await sql`insert into public.membership_checkout_attempts(session_id,user_id,status,subscription_id)
    values (${session},${uid},'confirmed',${sub})`;
    const status = async () => {
      const [row] = await sql.begin(async (tx) => {
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true)`;
        return await tx`select public.checkout_status('membership', ${session})->>'status' as state`;
      });
      return row.state;
    };

    const firstIntent = uniq("pi");
    const renewalIntent = uniq("pi");
    const invoice = (intent: string, reason: string, amount: number, start: number) => ({
      id: uniq("in"),
      object: "invoice",
      amount_paid: amount,
      customer: "cus_deferred",
      billing_reason: reason,
      parent: { subscription_details: { subscription: sub, metadata: meta } },
      payments: { data: [{ payment: { payment_intent: intent } }] },
      lines: { data: [{ amount, period: { start } }] },
    });
    const refunded = async (intent: string, amount: number) => {
      stripe.dashboardRefund(intent, amount);
      const reply = await send(event("charge.refunded", {
        id: "ch_" + intent,
        object: "charge",
        payment_intent: intent,
        amount_refunded: amount,
      }));
      assertEquals(reply.status, 200);
    };

    const opening = invoice(uniq("pi"), "subscription_create", 0, trialEnd - 7 * 86400);
    const renewal = invoice(renewalIntent, "subscription_cycle", 6000, trialEnd + 31 * 86400);
    const first = invoice(firstIntent, "subscription_cycle", 6000, trialEnd);
    assertEquals((await send(event("invoice.paid", opening))).status, 200);
    await refunded(renewalIntent, 6000);
    assertEquals((await send(event("invoice.paid", renewal))).status, 200);
    const renewalRefunds = await sql`select amount_cents, refund_for from public.payments
    where refund_for = ${renewal.id} and kind = 'refund'`;
    const renewalRefundRows = renewalRefunds.map((row) => [row.amount_cents, row.refund_for]);
    const expectedRenewalRefundRows = [[-6000, renewal.id]];
    assertEquals(renewalRefundRows, expectedRenewalRefundRows);
    assertEquals(await status(), "confirmed");

    assertEquals((await send(event("invoice.paid", first))).status, 200);
    assertEquals((await send(event("invoice.paid", first))).status, 200);
    await refunded(firstIntent, 6000);
    assertEquals(await status(), "refunded");
    const linked = await sql`select stripe_id from public.payments where checkout_subscription_id=${sub}`;
    assertEquals(linked.map((row) => row.stripe_id), [first.id]);
  },
);

Deno.test(
  "refunds delivered before an initial membership invoice are reconciled after payment across pages",
  opts,
  async () => {
    const { stripe, send } = setup();
    const uid = await player(sql, "Refund before invoice");
    const intent = uniq("pi");
    const invoiceId = uniq("in");
    const sub = uniq("sub");
    const pageOne = [
      { id: "re_pending", amount: 100, payment_intent: intent, status: "pending" },
      { id: "re_paid_one", amount: 2500, payment_intent: intent, status: "succeeded" },
    ];
    const pageTwo = [
      { id: "re_canceled", amount: 50, payment_intent: intent, status: "canceled" },
      { id: "re_failed", amount: 200, payment_intent: intent, status: "failed" },
      { id: "re_paid_two", amount: 3500, payment_intent: intent, status: "succeeded" },
    ];
    const listCalls: { payment_intent?: string; limit?: number; starting_after?: string }[] = [];
    const refundApi = stripe.refunds as unknown as {
      list: (
        params: { payment_intent?: string; limit?: number; starting_after?: string },
      ) => Promise<{ data: typeof pageOne; has_more: boolean }>;
    };
    refundApi.list = async (params) => {
      listCalls.push(params);
      return listCalls.length % 2 === 1 ? { data: pageOne, has_more: true } : { data: pageTwo, has_more: false };
    };

    const charge = { id: `ch_${intent}`, object: "charge", payment_intent: intent, amount_refunded: 6000 };
    assertEquals((await send(event("charge.refunded", charge))).status, 200);
    assertEquals(
      (await sql`select count(*)::int as n from public.payments where kind = 'refund' and stripe_id in ('re_paid_one', 're_paid_two')`)[
        0
      ].n,
      0,
      "a refund before its invoice has no payment row to update yet",
    );

    const invoice = {
      id: invoiceId,
      object: "invoice",
      amount_paid: 6000,
      customer: "cus_refund_before_invoice",
      billing_reason: "subscription_create",
      parent: { subscription_details: { subscription: sub, metadata: { user_id: uid } } },
      lines: { data: [{ description: "Monthly membership" }] },
    };
    const invoiceRetrieveCalls: { id: string; expand?: string[] }[] = [];
    const invoiceApi = stripe.invoices as unknown as {
      retrieve: (id: string, params?: { expand?: string[] }) => Promise<Record<string, unknown>>;
    };
    invoiceApi.retrieve = async (id, params) => {
      invoiceRetrieveCalls.push({ id, expand: params?.expand });
      return { ...invoice, payments: { data: [{ payment: { payment_intent: intent } }] } };
    };
    assertEquals((await send(event("invoice.paid", invoice))).status, 200);

    assertEquals(invoiceRetrieveCalls, [{
      id: invoiceId,
      expand: ["payments.data.payment.payment_intent"],
    }]);
    assertEquals(listCalls.map((params) => [params.limit, params.starting_after ?? null]), [
      [100, null],
      [100, "re_paid_one"],
      [100, null],
      [100, "re_paid_one"],
    ]);
    const rows =
      await sql`select kind, amount_cents, stripe_id, refund_for, payment_intent, checkout_subscription_id from public.payments
    where payment_intent = ${intent} or refund_for = ${invoiceId} order by kind, stripe_id`;
    assertEquals(
      rows.filter((row) => row.kind === "membership").map((
        row,
      ) => [row.amount_cents, row.stripe_id, row.payment_intent, row.checkout_subscription_id]),
      [
        [6000, invoiceId, intent, sub],
      ],
    );
    assertEquals(
      rows.filter((row) => row.kind === "refund").map((row) => [row.amount_cents, row.stripe_id, row.refund_for]),
      [
        [-2500, "re_paid_one", invoiceId],
        [-3500, "re_paid_two", invoiceId],
      ],
    );
  },
);

Deno.test(
  "an initial paid invoice survives missing intent and Stripe retrieval failure, then reconciles on retry",
  opts,
  async () => {
    const { stripe, send } = setup();
    const uid = await player(sql, "Missing invoice intent");
    const invoiceId = uniq("in");
    const sub = uniq("sub");
    const intent = uniq("pi");
    const invoice = {
      id: invoiceId,
      object: "invoice",
      amount_paid: 6000,
      customer: "cus_missing_invoice_intent",
      billing_reason: "subscription_create",
      parent: { subscription_details: { subscription: sub, metadata: { user_id: uid } } },
      lines: { data: [{ description: "Monthly membership" }] },
    };
    const invoiceApi = stripe.invoices as unknown as {
      retrieve: (id: string, params?: { expand?: string[] }) => Promise<Record<string, unknown>>;
    };
    let outage = false;
    invoiceApi.retrieve = async () => {
      if (outage) throw new Error("Stripe is unavailable");
      return { ...invoice, payment_intent: null };
    };

    const invoiceEvent = event("invoice.paid", invoice);
    assertEquals((await send(invoiceEvent)).status, 500);
    let rows =
      await sql`select amount_cents, payment_intent, checkout_subscription_id from public.payments where stripe_id = ${invoiceId}`;
    assertEquals(rows.map((row) => [row.amount_cents, row.payment_intent, row.checkout_subscription_id]), [[
      6000,
      null,
      null,
    ]]);
    outage = true;
    assertEquals((await send(invoiceEvent)).status, 500);
    rows =
      await sql`select amount_cents, payment_intent, checkout_subscription_id from public.payments where stripe_id = ${invoiceId}`;
    assertEquals(rows.map((row) => [row.amount_cents, row.payment_intent, row.checkout_subscription_id]), [[
      6000,
      null,
      null,
    ]]);

    const refund = stripe.dashboardRefund(intent, 6000);
    invoiceApi.retrieve = async () => ({ ...invoice, payment_intent: intent });
    assertEquals((await send(invoiceEvent)).status, 200);
    rows =
      await sql`select amount_cents, payment_intent, checkout_subscription_id from public.payments where stripe_id = ${invoiceId}`;
    assertEquals(rows.map((row) => [row.amount_cents, row.payment_intent, row.checkout_subscription_id]), [[
      6000,
      intent,
      sub,
    ]]);
    const refunds = await sql`select amount_cents, refund_for from public.payments where stripe_id = ${refund.id}`;
    assertEquals(refunds.map((row) => [row.amount_cents, row.refund_for]), [[-6000, invoiceId]]);
  },
);

Deno.test("an initial invoice stays unlinked until refund reconciliation succeeds", opts, async () => {
  const { stripe, send } = setup();
  const uid = await player(sql, "Retry initial refund reconciliation");
  const intent = uniq("pi");
  const invoiceId = uniq("in");
  const sub = uniq("sub");
  const invoice = {
    id: invoiceId,
    object: "invoice",
    amount_paid: 6000,
    customer: "cus_retry_invoice_refund",
    billing_reason: "subscription_create",
    payment_intent: intent,
    parent: { subscription_details: { subscription: sub, metadata: { user_id: uid } } },
    lines: { data: [{ description: "Monthly membership" }] },
  };
  const refundApi = stripe.refunds as unknown as {
    list: (
      params: { payment_intent?: string; limit?: number; starting_after?: string },
    ) => Promise<{ data: unknown[]; has_more: boolean }>;
  };
  refundApi.list = async () => {
    throw new Error("Stripe refunds temporarily unavailable");
  };
  const invoiceEvent = event("invoice.paid", invoice);
  assertEquals((await send(invoiceEvent)).status, 500);
  let [payment] =
    await sql`select payment_intent, checkout_subscription_id from public.payments where stripe_id = ${invoiceId}`;
  assertEquals([payment.payment_intent, payment.checkout_subscription_id], [intent, null]);

  refundApi.list = async () => ({ data: [], has_more: false });
  assertEquals((await send(invoiceEvent)).status, 200);
  [payment] =
    await sql`select payment_intent, checkout_subscription_id from public.payments where stripe_id = ${invoiceId}`;
  assertEquals([payment.payment_intent, payment.checkout_subscription_id], [intent, sub]);
});

Deno.test("a refund made in the Stripe dashboard is recorded on the signup, once", opts, async () => {
  const { stripe, send } = setup();
  const ned = await player(sql, "Ned");
  const s = await claim(sql, ned, await practice(sql));
  const pi = uniq("pi");
  await send(event("checkout.session.completed", checkoutSession(s.id, ned, pi)));
  stripe.dashboardRefund(pi);
  const charge = { id: `ch_${pi}`, object: "charge", payment_intent: pi, amount_refunded: 1500 };
  await send(event("charge.refunded", charge));
  await send(event("charge.refunded", charge));
  const after = await signup(sql, s.id);
  assert(after.refunded_at, "signup marked refunded");
  assertEquals(after.refund_status, "refunded");
  const refunds = await sql`select amount_cents from public.payments where user_id = ${ned} and kind = 'refund'`;
  assertEquals(refunds.length, 1);
});

Deno.test(
  "the annual plan is one payment: a bank payment waits until it clears, then the membership starts, once",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [plan] = await sql`select id from public.plans where billing = 'once' and active limit 1`.then(async (r) =>
      r.length
        ? r
        : await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days) values ('Annual', 60000, 'year', 'once', 365) returning id`
    );
    const ana = await player(sql, "Ana");
    const pi = uniq("pi");
    stripe.amounts.set(pi, 60000);
    const session = {
      id: uniq("cs_test"),
      object: "checkout.session",
      mode: "payment",
      payment_status: "unpaid",
      status: "complete",
      client_reference_id: ana,
      metadata: { kind: "membership_once", user_id: ana, plan_id: plan.id },
      payment_intent: pi,
      amount_total: 60000,
      customer: "cus_ana",
    };
    const first = await send(event("checkout.session.completed", session));
    assertEquals(first.body.waiting, "unpaid");
    assertEquals((await sql`select 1 from public.memberships where user_id = ${ana}`).length, 0);

    const paid = event("checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" });
    const res = await send(paid);
    assertEquals(res.body.membership_once.ok, true);
    const [m] =
      await sql`select source, status, stripe_subscription_id, current_period_end from public.memberships where user_id = ${ana}`;
    assertEquals([m.source, m.status, m.stripe_subscription_id], ["once", "active", null]);
    const days = (new Date(m.current_period_end).getTime() - Date.now()) / 86400000;
    assert(days > 364.9 && days <= 365, `runs 365 days (got ${days})`);
    await send(paid);
    const pays = await sql`select kind, amount_cents from public.payments where stripe_id = ${pi}`;
    assertEquals(pays.map((r) => [r.kind, r.amount_cents]), [["membership", 60000]]);
    assertEquals(stripe.refundsMade.length, 0);
  },
);

Deno.test("an annual payment bought while covered starts when the current membership ends", opts, async () => {
  const { stripe, send } = setup();
  const [plan] = await sql`select id from public.plans where billing = 'once' and active limit 1`;
  const [monthly] = await sql`select id from public.plans where billing = 'subscription' limit 1`;
  const cy = await player(sql, "Cy");
  const [cur] =
    await sql`insert into public.memberships (user_id, plan_id, status, current_period_end, cancel_at_period_end, source)
    values (${cy}, ${monthly.id}, 'active', now() + interval '12 days', true, 'teamup') returning current_period_end`;
  const pi = uniq("pi");
  stripe.amounts.set(pi, 60000);
  await send(event("checkout.session.completed", {
    id: uniq("cs_test"),
    object: "checkout.session",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    client_reference_id: cy,
    metadata: { kind: "membership_once", user_id: cy, plan_id: plan.id },
    payment_intent: pi,
    amount_total: 60000,
    customer: "cus_cy",
  }));
  const [m] = await sql`select source, current_period_end from public.memberships where user_id = ${cy}`;
  assertEquals(m.source, "once");
  assertEquals(new Date(m.current_period_end).getTime(), new Date(cur.current_period_end).getTime() + 365 * 86400000);
});

Deno.test(
  "an annual payment that cannot be honoured (a subscription that renews by itself) is refunded automatically",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [plan] = await sql`select id from public.plans where billing = 'once' and active limit 1`;
    const [monthly] = await sql`select id from public.plans where billing = 'subscription' limit 1`;
    const dee = await player(sql, "Dee");
    await sql`insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end)
    values (${dee}, ${monthly.id}, ${uniq("sub")}, 'active', now() + interval '20 days', false)`;
    const pi = uniq("pi");
    stripe.amounts.set(pi, 60000);
    const e = event("checkout.session.completed", {
      id: uniq("cs_test"),
      object: "checkout.session",
      mode: "payment",
      payment_status: "paid",
      status: "complete",
      client_reference_id: dee,
      metadata: { kind: "membership_once", user_id: dee, plan_id: plan.id },
      payment_intent: pi,
      amount_total: 60000,
      customer: "cus_dee",
    });
    const res = await send(e);
    assertEquals([res.body.refunded, res.body.reason], [pi, "conflict"]);
    await sql`update public.memberships set status = 'canceled' where user_id = ${dee}`;
    const retry = await send(e);
    assertEquals([retry.body.refunded, retry.body.reason], [pi, "already_refused"]);
    assertEquals(stripe.refundsMade.length, 2); // the retry asks again with the same key...
    assertEquals(new Set(stripe.refundsMade.map((r) => r.idempotencyKey)).size, 1); // ...so Stripe refunds once
    const [m] = await sql`select source, status from public.memberships where user_id = ${dee}`;
    assertEquals([m.source, m.status], ["stripe", "canceled"]);
    assertEquals((await sql`select 1 from public.payments where stripe_id = ${pi}`).length, 0);
  },
);

Deno.test(
  "an annual payment after deletion reaches the Stripe refund instead of hitting a foreign key",
  opts,
  async () => {
    const { stripe, send } = setup();
    const uid = await player(sql, "Removed annual member");
    const [plan] = await sql`select id from public.plans where billing = 'once' and active limit 1`;
    await sql`delete from public.agreement_acceptances where user_id = ${uid}`;
    await sql`delete from auth.users where id = ${uid}`;
    const intent = uniq("pi");
    stripe.amounts.set(intent, 60000);
    const session = {
      ...checkoutSession(uid, uid, intent, 60000),
      metadata: { kind: "membership_once", user_id: uid, plan_id: plan.id },
    };
    for (let delivery = 0; delivery < 2; delivery++) {
      const reply = await send(event("checkout.session.completed", session));
      assertEquals([reply.status, reply.body.refunded, reply.body.reason], [200, intent, "unknown_user"]);
    }
    assertEquals((await stripe.refunds.list({ payment_intent: intent })).data.length, 1);
    assertEquals(
      (await sql`select 1 from public.membership_checkout_attempts where session_id = ${session.id}`).length,
      0,
    );
  },
);

Deno.test(
  "a failed renewal is recorded once and emails once; the retry that succeeds marks it paid",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [plan] =
      await sql`insert into public.plans (name, amount_cents, interval) values ('Monthly fail', 6000, 'month') returning id`;
    const kim = await player(sql, "Kim");
    const subId = uniq("sub");
    const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
    const sub = {
      id: subId,
      object: "subscription",
      status: "active",
      customer: "cus_kim",
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { user_id: kim, plan_id: plan.id },
      items: { data: [{ current_period_end: periodEnd }] },
    };
    stripe.subs.set(subId, sub);
    await send(event("customer.subscription.created", sub));

    // The renewal is declined. Old API shape (the webhook endpoint's 2020-08-27): subscription and payment_intent at
    // the top.
    const intent = uniq("pi");
    stripe.declines.set(intent, "Your card has insufficient funds.");
    const inv = {
      id: uniq("in"),
      object: "invoice",
      customer: "cus_kim",
      subscription: subId,
      payment_intent: intent,
      amount_due: 6000,
      attempt_count: 1,
      next_payment_attempt: Math.floor(Date.now() / 1000) + 3 * 86400,
      billing_reason: "subscription_cycle",
    };
    const failed = event("invoice.payment_failed", inv);
    assertEquals((await send(failed)).status, 200);
    assertEquals((await send(failed)).status, 200); // Stripe repeats the event
    stripe.subs.set(subId, { ...sub, status: "past_due" });
    await send(event("customer.subscription.updated", { ...sub, status: "past_due" }));

    const [f] =
      await sql`select status, attempts, amount_cents, plan_id, reason, next_attempt_at from public.payment_failures
                        where stripe_invoice_id = ${inv.id}`;
    assertEquals([f.status, f.attempts, f.amount_cents, f.plan_id, f.reason], [
      "retrying",
      1,
      6000,
      plan.id,
      "Your card has insufficient funds.",
    ]);
    assert(f.next_attempt_at > new Date());
    const emails =
      await sql`select subject from public.email_outbox where user_id = ${kim} and kind = 'payment_failed'`;
    assertEquals(emails.length, 1);
    const [m] = await sql`select status, past_due_since from public.memberships where user_id = ${kim}`;
    assertEquals(m.status, "past_due");
    assert(m.past_due_since, "remembers when it fell behind");
    const [covers] = await sql`select public.member_covers(${kim}, now() + interval '1 hour') as c`;
    assert(covers.c, "still covered on the first day");

    // Second attempt fails too: new API shape (subscription under parent, no payment intent at the top).
    await send(event("invoice.payment_failed", {
      id: inv.id,
      object: "invoice",
      customer: "cus_kim",
      amount_due: 6000,
      attempt_count: 2,
      next_payment_attempt: Math.floor(Date.now() / 1000) + 5 * 86400,
      parent: { subscription_details: { subscription: subId, metadata: { user_id: kim, plan_id: plan.id } } },
    }));
    const [f2] = await sql`select attempts, reason from public.payment_failures where stripe_invoice_id = ${inv.id}`;
    assertEquals([f2.attempts, f2.reason], [2, "Your card has insufficient funds."]);

    // The third attempt goes through.
    await send(
      event("invoice.paid", {
        ...inv,
        amount_paid: 6000,
        attempt_count: 3,
        hosted_invoice_url: "https://invoice.stripe.com/i/kim",
      }),
    );
    stripe.subs.set(subId, sub);
    await send(event("customer.subscription.updated", sub));
    const [f3] = await sql`select status from public.payment_failures where stripe_invoice_id = ${inv.id}`;
    assertEquals(f3.status, "paid");
    const [m2] = await sql`select status, past_due_since from public.memberships where user_id = ${kim}`;
    assertEquals([m2.status, m2.past_due_since], ["active", null]);
    const pays = await sql`select amount_cents from public.payments where user_id = ${kim} and kind = 'membership'`;
    assertEquals(pays.map((p) => p.amount_cents), [6000]);
  },
);

Deno.test("a failed payment's notice that arrives after the payment went through asks for nothing", opts, async () => {
  const { stripe, send } = setup();
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval) values ('Late notice', 6000, 'month')
    returning id`;
  const who = await player(sql, "Late notice");
  const intent = uniq("pi");
  stripe.declines.set(intent, "Your card was declined.");
  const inv = {
    id: uniq("in"),
    object: "invoice",
    customer: uniq("cus"),
    subscription: uniq("sub"),
    subscription_details: { metadata: { user_id: who, plan_id: plan.id } },
    payment_intent: intent,
    amount_due: 6000,
    billing_reason: "subscription_cycle",
  };
  assertEquals((await send(event("invoice.paid", { ...inv, amount_paid: 6000, attempt_count: 2 }))).status, 200);
  const late = event("invoice.payment_failed", {
    ...inv,
    attempt_count: 1,
    next_payment_attempt: Math.floor(Date.now() / 1000) + 3 * 86400,
  });
  for (let i = 0; i < 2; i++) assertEquals((await send(late)).status, 200);
  const failures = await sql`select status, next_attempt_at, emailed_at from public.payment_failures
    where stripe_invoice_id = ${inv.id}`;
  assertEquals([...failures], [{ status: "paid", next_attempt_at: null, emailed_at: null }]);
  assertEquals((await sql`select 1 from public.email_outbox where user_id = ${who}`).length, 0);
});

Deno.test(
  "when Stripe gives up on a failed renewal, the failure shows as given up and the membership ends",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [plan] =
      await sql`insert into public.plans (name, amount_cents, interval) values ('Quarterly fail', 16500, 'month') returning id`;
    const ash = await player(sql, "Ash");
    const subId = uniq("sub");
    const sub = {
      id: subId,
      object: "subscription",
      status: "past_due",
      customer: "cus_ash",
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { user_id: ash, plan_id: plan.id },
      current_period_end: Math.floor(Date.now() / 1000) + 80 * 86400,
    };
    stripe.subs.set(subId, sub);
    await send(event("customer.subscription.updated", sub));
    const inv = {
      id: uniq("in"),
      object: "invoice",
      customer: "cus_ash",
      subscription: subId,
      amount_due: 16500,
      attempt_count: 4,
      next_payment_attempt: null,
    };
    // Stripe can't find the payment intent: the failure is still recorded, without a reason.
    await send(event("invoice.payment_failed", { ...inv, payment_intent: "pi_missing" }));
    stripe.subs.set(subId, { ...sub, status: "canceled" });
    await send(event("customer.subscription.deleted", { ...sub, status: "canceled" }));
    const [f] =
      await sql`select status, reason, next_attempt_at from public.payment_failures where stripe_invoice_id = ${inv.id}`;
    assertEquals([f.status, f.reason, f.next_attempt_at], ["gave_up", null, null]);
    const [email] = await sql`select body from public.email_outbox where user_id = ${ash} and kind = 'payment_failed'`;
    assert(email.body.includes("will not try again"), "tells them to pay from Manage billing");
    const [covers] = await sql`select public.member_covers(${ash}, now() + interval '1 hour') as c`;
    assertEquals(covers.c, false);
  },
);

Deno.test("a failed one-off invoice (not a membership) is ignored", opts, async () => {
  const { send } = setup();
  const res = await send(
    event("invoice.payment_failed", { id: uniq("in"), object: "invoice", customer: "cus_x", amount_due: 100 }),
  );
  assertEquals(res.body.ignored, "not a membership invoice");
});

// ---- Discount codes -----------------------------------------------------------------------------------------------
const today = (days = 0) =>
  new Date(Date.now() + days * 86400e3).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
async function code(name: string, opts: { ends?: string | null; plans?: string[]; practices?: boolean } = {}) {
  const [c] =
    await sql`insert into public.discount_codes (code, percent_off, starts_on, ends_on, for_practices, plan_ids)
    values (${name}, 50, ${today(-1)}, ${opts.ends ?? null}, ${opts.practices ?? true}, ${
      opts.plans ?? []
    }) returning id`;
  return c.id as string;
}

Deno.test("a membership bought with a code that ends before its renewal is set not to renew, once", opts, async () => {
  const { stripe, send } = setup();
  const [plan] =
    await sql`insert into public.plans (name, amount_cents, interval) values ('Monthly code', 6000, 'month') returning id`;
  const codeId = await code(uniq("BRD").toUpperCase(), { ends: today(5), plans: [plan.id] });
  const pat = await player(sql, "Pat");
  const subId = uniq("sub");
  const sub = {
    id: subId,
    object: "subscription",
    status: "active",
    customer: "cus_pat",
    cancel_at_period_end: false,
    cancel_at: null,
    metadata: { user_id: pat, plan_id: plan.id, discount_code_id: codeId },
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
  };
  stripe.subs.set(subId, sub);
  const res = await send(event("customer.subscription.created", sub));
  assertEquals(res.body.code, "ended");
  assertEquals(stripe.subUpdates, [{ id: subId, params: { cancel_at_period_end: true } }]);
  // Stripe then sends the update (and may repeat events): nothing more is sent to Stripe.
  await send(event("customer.subscription.updated", { ...sub, cancel_at_period_end: true }));
  await send(event("customer.subscription.created", sub));
  assertEquals(stripe.subUpdates.length, 1);
  const [m] =
    await sql`select discount_code_id, cancel_at_period_end, code_ending_sub from public.memberships where user_id = ${pat}`;
  assertEquals([m.discount_code_id, m.cancel_at_period_end, m.code_ending_sub], [codeId, true, subId]);
  const uses = await sql`select amount_off_cents from public.discount_uses where ref = ${subId}`;
  assertEquals(uses.map((u) => u.amount_off_cents), [3000]);
});

Deno.test(
  "a membership whose code has no end renews by itself; a coach ending the code early stops it in Stripe",
  opts,
  async () => {
    const { stripe, send } = setup();
    const [plan] =
      await sql`insert into public.plans (name, amount_cents, interval) values ('Quarterly code', 16500, 'month') returning id`;
    const codeId = await code(uniq("HRD").toUpperCase(), { plans: [plan.id] });
    const sam = await player(sql, "Sam");
    const subId = uniq("sub");
    const sub = {
      id: subId,
      object: "subscription",
      status: "active",
      customer: "cus_sam",
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { user_id: sam, plan_id: plan.id, discount_code_id: codeId },
      current_period_end: Math.floor(Date.now() / 1000) + 80 * 86400,
    };
    stripe.subs.set(subId, sub);
    const res = await send(event("customer.subscription.created", sub));
    assertEquals(res.body.code, undefined);
    assertEquals(stripe.subUpdates.length, 0);

    // A coach turns the code off; Coach tools then run discount-sync.
    await sql`update public.discount_codes set active = false where id = ${codeId}`;
    const out = await syncCodeSubscriptions({ stripe: stripe.asStripe(), rpc: rpcFor(sql) });
    assertEquals(out.ended >= 1, true);
    assert(stripe.subUpdates.some((u) => u.id === subId && u.params.cancel_at_period_end === true));
    await send(event("customer.subscription.updated", stripe.subs.get(subId)!));
    const again = await syncCodeSubscriptions({ stripe: stripe.asStripe(), rpc: rpcFor(sql) });
    assert(!stripe.subUpdates.slice(1).some((u) => u.id === subId), "nothing more once Stripe has it ending");
    assertEquals(again.failed, []);

    // The coach turns it back on: it may renew again.
    await sql`update public.discount_codes set active = true where id = ${codeId}`;
    await syncCodeSubscriptions({ stripe: stripe.asStripe(), rpc: rpcFor(sql) });
    assert(stripe.subUpdates.some((u) => u.id === subId && u.params.cancel_at_period_end === false));
    await send(event("customer.subscription.updated", stripe.subs.get(subId)!));
    const [m] = await sql`select cancel_at_period_end, code_ending_sub from public.memberships where user_id = ${sam}`;
    assertEquals([m.cancel_at_period_end, m.code_ending_sub], [false, null]);
  },
);

Deno.test("an annual plan bought with a code records one use", opts, async () => {
  const { stripe, send } = setup();
  const [plan] =
    await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days) values ('Annual code', 60000, 'year', 'once', 365) returning id`;
  const codeId = await code(uniq("ANN").toUpperCase(), { plans: [plan.id] });
  const kai = await player(sql, "Kai");
  const intent = uniq("pi");
  stripe.amounts.set(intent, 30000);
  const session = {
    id: uniq("cs"),
    object: "checkout.session",
    mode: "payment",
    payment_status: "paid",
    payment_intent: intent,
    amount_total: 30000,
    customer: "cus_kai",
    metadata: { kind: "membership_once", user_id: kai, plan_id: plan.id, discount_code_id: codeId },
  };
  const e = event("checkout.session.completed", session);
  await send(e);
  await send(e);
  const uses = await sql`select amount_off_cents from public.discount_uses where ref = ${session.id}`;
  assertEquals(uses.map((u) => u.amount_off_cents), [30000]);
  const [pay] = await sql`select amount_cents from public.payments where stripe_id = ${intent}`;
  assertEquals(pay.amount_cents, 30000);
});

Deno.test(
  "a bootcamp pack paid through Checkout grants its sessions once; a second pack paid by mistake is refunded",
  opts,
  async () => {
    const { stripe, send } = setup();
    const bo = await player(sql, "Bo");
    await bootcamp(sql);
    const [{ r: start }] = await sql`select public.start_pack_purchase(${bo}) as r`;
    assertEquals(start.problem, null);
    const pi = uniq("pi_pack");
    stripe.amounts.set(pi, 6500);
    const session = {
      id: uniq("cs_test"),
      object: "checkout.session",
      mode: "payment",
      payment_status: "paid",
      status: "complete",
      client_reference_id: start.id,
      metadata: { kind: "pack", purchase_id: start.id, user_id: bo },
      payment_intent: pi,
      amount_total: 6500,
      customer: "cus_bo",
    };
    const res = await send(event("checkout.session.completed", session));
    assertEquals(res.body.pack.ok, true);
    await send(event("checkout.session.completed", session));
    const credits = await sql`select granted, kinds from public.credits where user_id = ${bo} and source = 'pack'`;
    assertEquals(credits.map((c) => [c.granted, c.kinds]), [[4, ["bootcamp"]]]);
    const pays = await sql`select kind, amount_cents from public.payments where stripe_id = ${pi}`;
    assertEquals(pays.map((r) => [r.kind, r.amount_cents]), [["pack", 6500]]);
    assertEquals(stripe.refundsMade.length, 0);

    // An old Checkout tab for a second pack, paid after the first: refused, and the money goes back.
    const [second] = await sql`insert into public.pack_purchases (user_id, price_cents, amount_cents, hold_expires_at)
    values (${bo}, 6500, 6500, now() + interval '30 minutes') returning id`;
    const pi2 = uniq("pi_pack");
    stripe.amounts.set(pi2, 6500);
    const secondSession = {
      ...session,
      id: uniq("cs_test"),
      client_reference_id: second.id,
      metadata: { kind: "pack", purchase_id: second.id, user_id: bo },
      payment_intent: pi2,
    };
    const res2 = await send(event("checkout.session.completed", secondSession));
    assertEquals(res2.body.refunded, pi2);
    assertEquals(stripe.refundsMade.map((r) => r.params.payment_intent), [pi2]);
    assertEquals((await sql`select 1 from public.credits where user_id = ${bo} and source = 'pack'`).length, 1);
    const [outcome] = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${bo}, true)`;
      return await tx`select public.checkout_status('pack', ${secondSession.id}) as status`;
    });
    assertEquals(outcome.status.status, "refunded");
    await sql`update public.pack_purchases set status = 'refunded' where id = ${start.id}`;
    const replay = await send(event("checkout.session.completed", secondSession));
    assertEquals(replay.body.refunded, pi2);
    assertEquals((await sql`select status from public.pack_purchases where id = ${second.id}`)[0].status, "cancelled");
  },
);

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
