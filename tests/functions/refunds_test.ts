// Tests for the refund paths (supabase/functions/_shared/refund_core.ts and the webhook's membership refunds)
// against a real local Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  coachRefund,
  CoachRefundConflict,
  refundSignupWith,
  sendOwedRefunds,
} from "../../supabase/functions/_shared/refund_core.ts";
import type { Rpc } from "../../supabase/functions/_shared/types.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import {
  checkoutSession,
  claim,
  cryptoProvider,
  event,
  FakeStripe,
  freshDatabase,
  player,
  rpcFor,
  seededShuffle,
  type Sql,
  uniq,
  WEBHOOK_SECRET,
} from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_refunds");
// The refund-window rules coaches can choose (James's own settings are 2 hours, no late refund). Quiet hours off so the
// cutoffs do not depend on the time of day the tests run.
await sql`update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, quiet_start = null, quiet_end = null`;
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

function setup() {
  const stripe = new FakeStripe();
  const handle = makeWebhookHandler({ stripe: stripe.asStripe(), rpc, webhookSecret: WEBHOOK_SECRET, cryptoProvider });
  const send = async (e: Record<string, unknown>) => (await handle(await stripe.signedRequest(e))).status;
  // deno-lint-ignore no-explicit-any
  const deps = { stripe: stripe as any, rpc };
  return { stripe, send, deps };
}

async function practiceIn(hours: number) {
  const [p] = await sql`insert into public.practices (title, starts_at, ends_at, opens_at)
    values ('MLK Pool', now() + make_interval(hours => ${hours}), now() + make_interval(hours => ${
    hours + 2
  }), now() - interval '1 hour')
    returning id`;
  return p.id as string;
}
async function coach() {
  const id = await player(sql, "Coach");
  await sql`update public.profiles set role = 'admin' where id = ${id}`;
  return id;
}
async function paidSpot(send: (e: Record<string, unknown>) => Promise<number>, hours: number, practiceId?: string) {
  const who = await player(sql, "Pat");
  const s = await claim(sql, who, practiceId ?? await practiceIn(hours));
  const pi = uniq("pi");
  assertEquals(await send(event("checkout.session.completed", checkoutSession(s.id, who, pi))), 200);
  return { who, signup: s.id, pi };
}
const listed = async (stripeId: string) =>
  (await sql`select status, refunded_cents from public.payment_list where stripe_id = ${stripeId}`)[0];

type RefundAction = "record-success" | "failure-event" | "duplicate-failure-event" | "retry";

function permutations<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  const visit = (prefix: T[], remaining: T[]) => {
    if (remaining.length === 0) {
      result.push(prefix);
      return;
    }
    for (let i = 0; i < remaining.length; i++) {
      visit([...prefix, remaining[i]], [...remaining.slice(0, i), ...remaining.slice(i + 1)]);
    }
  };
  visit([], [...items]);
  return result;
}

Deno.test("cancelling 10 hours before refunds 50% in Stripe and records it", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 10);
  const owed = await rpc<{ refund: boolean; amount: number; payment_intent: string }>("cancel_signup_db", {
    p_signup: signup,
    p_actor: who,
    p_force_refund: false,
  });
  assert(owed.refund);
  assertEquals(await refundSignupWith(deps, signup), { ok: true });
  assertEquals(stripe.refundsMade.map((r) => r.params.amount), [750]);
  assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
});

Deno.test("cancelling 2 days before refunds in full; cancelling 2 hours before refunds nothing", opts, async () => {
  const { stripe, send, deps } = setup();
  const early = await paidSpot(send, 48);
  const owedEarly = await rpc<{ amount: number; payment_intent: string }>("cancel_signup_db", {
    p_signup: early.signup,
    p_actor: early.who,
    p_force_refund: false,
  });
  await refundSignupWith(deps, early.signup);
  const late = await paidSpot(send, 2);
  const owedLate = await rpc<{ refund: boolean; amount: number }>("cancel_signup_db", {
    p_signup: late.signup,
    p_actor: late.who,
    p_force_refund: false,
  });
  assertEquals([owedEarly.amount, owedLate.refund, owedLate.amount], [1500, false, 0]);
  assertEquals(stripe.refundsMade.map((r) => r.params.amount), [1500]);
  assertEquals((await listed(early.pi)).status, "refunded");
  assertEquals((await listed(late.pi)).status, "paid");
});

Deno.test("a coach refunds part of a payment, a retried click refunds once, then the rest", opts, async () => {
  const { stripe, send, deps } = setup();
  const { pi } = await paidSpot(send, 72);
  const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
  const boss = await coach();
  const first = await coachRefund(deps, { paymentId: pay.id, amount: 500, requestId: "req-aaaaaaaa", actor: boss });
  const again = await coachRefund(deps, { paymentId: pay.id, amount: 500, requestId: "req-aaaaaaaa", actor: boss })
    .catch((e) => e);
  assertEquals(first.amount, 500);
  assertEquals(first.remaining, 1000);
  // The retry either returns the same refund or is refused as more than is left; either way only one $5 refund exists.
  if (!(again instanceof Error)) assertEquals(again.refund, first.refund);
  assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 500 });
  await coachRefund(deps, { paymentId: pay.id, amount: 1000, requestId: "req-bbbbbbbb", actor: boss });
  assertEquals(await listed(pi), { status: "refunded", refunded_cents: 1500 });
  await assertRejects(
    () => coachRefund(deps, { paymentId: pay.id, amount: 1, requestId: "req-cccccccc", actor: boss }),
    Error,
    "left to refund",
  );
  assertEquals(stripe.refundsMade.filter((r) => r.idempotencyKey?.startsWith("coach-refund-")).length, 2);
  // The activity log has one line per refund, by this coach, however many times the first click was sent.
  const log =
    await sql`select actor, summary from public.activity_log where action = 'refund' and details ->> 'payment_id' = ${pay.id}
                        order by id`;
  assertEquals(log.map((l) => [l.actor, l.summary.split(" to ")[0]]), [[boss, "Refunded $5 of $15"], [
    boss,
    "Refunded $10 of $15",
  ]]);
});

Deno.test("a player cannot use coach refunds", opts, async () => {
  const { send, deps } = setup();
  const { who, pi } = await paidSpot(send, 72);
  const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
  await assertRejects(
    () => coachRefund(deps, { paymentId: pay.id, amount: 100, requestId: "req-dddddddd", actor: who }),
    Error,
    "Admins only",
  );
});

Deno.test(
  "membership invoices keep their payment intent, so refunds of them are found and recorded",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const mo = await player(sql, "Mo");
    const boss = await coach();
    // New: invoice.paid carries the payment intent; a dashboard refund of it is recorded against the invoice.
    const inv = {
      id: uniq("in"),
      object: "invoice",
      amount_paid: 6000,
      customer: "cus_mo",
      payment_intent: "pi_inv_new",
      subscription_details: { metadata: { user_id: mo } },
      lines: { data: [] },
    };
    await send(event("invoice.paid", inv));
    stripe.amounts.set("pi_inv_new", 6000);
    stripe.dashboardRefund("pi_inv_new", 2000);
    await send(event("charge.refunded", { id: "ch_inv", object: "charge", payment_intent: "pi_inv_new" }));
    assertEquals(await listed(inv.id), { status: "partly_refunded", refunded_cents: 2000 });
    // Older invoice saved without its payment intent: the coach refund asks Stripe for it.
    const old = {
      id: uniq("in"),
      object: "invoice",
      amount_paid: 6000,
      customer: "cus_mo",
      subscription_details: { metadata: { user_id: mo } },
      lines: { data: [] },
    };
    await send(event("invoice.paid", old));
    stripe.invoiceIntents.set(old.id, "pi_inv_old");
    stripe.amounts.set("pi_inv_old", 6000);
    const [pay] = await sql`select id from public.payments where stripe_id = ${old.id}`;
    const r = await coachRefund(deps, { paymentId: pay.id, amount: 6000, requestId: "req-eeeeeeee", actor: boss });
    assertEquals(stripe.refundsMade.at(-1)?.params.payment_intent, "pi_inv_old");
    assertEquals([r.amount, (await listed(old.id)).status], [6000, "refunded"]);
  },
);

// ---- refunds that were interrupted -------------------------------------------------------------------------------
// Cancelling commits in the database first and refunds in Stripe second, so a crash, a timeout or a lost reply can fall
// between the two. What is owed is saved with the cancellation; sendOwedRefunds (the hourly retry) finishes it.
const cancel = (signup: string, who: string) =>
  rpc<{ refund: boolean; amount: number }>("cancel_signup_db", {
    p_signup: signup,
    p_actor: who,
    p_force_refund: false,
  });
// The database stops answering one function, as if the connection dropped at that point.
const without = (fn: string): Rpc => (...call) =>
  call[0] === fn ? Promise.reject(new Error("connection lost")) : rpc(...call);

Deno.test("a refund that never reached Stripe is sent by the retry, once", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 48);
  assertEquals((await cancel(signup, who)).amount, 1500); // ...and the function dies here
  assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
  assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 0 });
  assertEquals(stripe.refundsMade.map((r) => r.params.amount), [1500]);
  assertEquals(await listed(pi), { status: "refunded", refunded_cents: 1500 });
});

Deno.test(
  "cancelling a practice that stops after the first refund still refunds everyone, once each",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const id = await practiceIn(72);
    const spots = [await paidSpot(send, 72, id), await paidSpot(send, 72, id), await paidSpot(send, 72, id)];
    const res = await rpc<{ refunds: { signup_id: string }[] }>("cancel_practice_db", {
      p_practice: id,
      p_actor: await coach(),
    });
    assertEquals(res.refunds.length, 3);
    await refundSignupWith(deps, res.refunds[0].signup_id); // ...and the function dies here
    assertEquals(await sendOwedRefunds(deps, 50), { done: 2, failed: 0 });
    assertEquals(spots.map((s) => stripe.refundedSoFar(s.pi)), [1500, 1500, 1500]);
    for (const s of spots) assertEquals((await listed(s.pi)).status, "refunded");
  },
);

Deno.test("a pending partial cancellation refund survives retries and settles exactly once", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 10);
  await cancel(signup, who);
  const create = stripe.refunds.create;
  stripe.refunds.create = async (params, options) =>
    Object.assign(await create(params, options), { status: "pending" });
  assertEquals(await refundSignupWith(deps, signup), { ok: true, pending: true });
  const [refund] = (await stripe.refunds.list({ payment_intent: pi })).data;
  const state = async () =>
    (await sql`select status, refund_status, refunded_at is not null as posted
    from public.signups where id = ${signup}`)[0];
  assertEquals(await state(), { status: "cancelled", refund_status: "pending", posted: false });
  assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 });
  const [payment] = await sql`select id from public.payments where stripe_id = ${pi}`;
  const admin = await coach();
  await assertRejects(
    () =>
      coachRefund(deps, {
        paymentId: payment.id,
        amount: 750,
        requestId: "pending-cancellation",
        actor: admin,
      }),
    Error,
    "Stripe is still processing the cancellation refund",
  );
  const [history] = await sql`select public.history_for(${who}) as history`;
  assertEquals(history.history.sessions[0].refund_status, "pending");
  stripe.forgetKeys();
  assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 0, pending: 1 });
  assertEquals(stripe.refundsMade.length, 1);

  const oldPending = event("refund.updated", { ...refund, object: "refund" });
  refund.status = "succeeded";
  const success = event("refund.updated", { ...refund, object: "refund" });
  for (const notice of [success, oldPending, success]) assertEquals(await send(notice), 200);
  assertEquals(await state(), { status: "cancelled", refund_status: "refunded", posted: true });
  assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
  assertEquals(Array.from(await sql`select stripe_id, amount_cents from public.payments where refund_for = ${pi}`), [
    { stripe_id: refund.id, amount_cents: -750 },
  ]);
  assertEquals(await rpc("refunds_due", { p_signup: signup }), []);
  assertEquals(stripe.refundsMade.length, 1);
});

Deno.test("a cancellation refund that fails before settlement never posts money or retries", opts, async () => {
  for (const failureFirst of [false, true]) {
    const { stripe, send, deps } = setup();
    const { who, signup, pi } = await paidSpot(send, 10);
    await cancel(signup, who);
    const create = stripe.refunds.create;
    stripe.refunds.create = async (params, options) => {
      const refund = await create(params, options);
      refund.status = "pending";
      if (!failureFirst) return refund;
      assertEquals(await send(stripe.refundFails(pi)), 200);
      return { ...refund, status: "pending" };
    };
    assertEquals(
      await refundSignupWith(deps, signup),
      failureFirst ? { ok: false, needsReview: true } : { ok: true, pending: true },
    );
    const failed = stripe.refundFails(pi);
    for (let i = 0; i < 2; i++) assertEquals(await send(failed), 200);
    const [refund] = (await stripe.refunds.list({ payment_intent: pi })).data;
    assertEquals(await send(event("refund.updated", { ...refund, status: "succeeded" })), 200);
    // The app's own "it went through" can arrive after Stripe's "it failed" too.
    await rpc("record_refund", { p_signup: signup, p_refund: refund.id, p_amount: refund.amount, p_ok: true });
    const [state] = await sql`select status, refund_status, refunded_at from public.signups where id = ${signup}`;
    assertEquals(state, { status: "cancelled", refund_status: "failed", refunded_at: null });
    assertEquals((await sql`select count(*)::int as n from public.payments where refund_for = ${pi}`)[0].n, 0);
    assertEquals(
      (await sql`select count(*)::int as n from public.refund_failures where refund_id = ${refund.id}`)[0].n,
      1,
    );
    assertEquals(await rpc("refunds_due", { p_signup: signup }), []);
    assertEquals(stripe.refundsMade.length, 1);

    // It isn't sent again, so an admin has to be told, until the player has the money.
    const [message] = await problem(refund.id);
    assert(message?.includes("did not get a $7.50 refund"), `listed for admins: ${message}`);
    stripe.refunds.create = create;
    const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
    await coachRefund(deps, { paymentId: pay.id, amount: 750, requestId: crypto.randomUUID(), actor: await coach() });
    assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
    assertEquals(await problem(refund.id), []);
  }
});

Deno.test("an admin's refund that fails before settlement is listed for admins", opts, async () => {
  const { stripe, send, deps } = setup();
  const { pi } = await paidSpot(send, 48);
  const create = stripe.refunds.create;
  stripe.refunds.create = async (params, options) => {
    const refund = await create(params, options);
    refund.status = "pending";
    return refund;
  };
  const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
  const sent = await coachRefund(deps, {
    paymentId: pay.id,
    amount: 500,
    requestId: crypto.randomUUID(),
    actor: await coach(),
  });
  assertEquals(sent.pending, true);
  assertEquals(await send(stripe.refundFails(pi)), 200);
  assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 });
  const [message] = await problem(sent.refund);
  assert(message?.includes("did not get a $5 refund"), `listed for admins: ${message}`);
});

Deno.test(
  "a refund Stripe made but the app never recorded is recorded by the retry, not made again",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const { who, signup, pi } = await paidSpot(send, 10); // 50% back, so a second refund would fit
    await cancel(signup, who);
    assertEquals((await refundSignupWith({ ...deps, rpc: without("record_refund") }, signup)).ok, false);
    stripe.forgetKeys(); // the retry comes after Stripe has dropped the key
    assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
    assertEquals(stripe.refundedSoFar(pi), 750);
    assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
    assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 0 });
  },
);

Deno.test("a refund an admin already made by hand in Stripe is not sent again", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 10);
  await cancel(signup, who);
  stripe.dashboardRefund(pi, 750); // the webhook about it has not arrived yet
  await sendOwedRefunds(deps, 50);
  assertEquals(stripe.refundedSoFar(pi), 750);
  assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
});

Deno.test("a refund Stripe reports as failed doesn't count as sent", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 10);
  await cancel(signup, who);
  stripe.dashboardRefund(pi, 750).status = "failed";
  assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
  assertEquals(stripe.refundsMade.map((r) => r.params.amount), [750]);
  assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
});

Deno.test("money given back before the cancellation is not given back twice", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 48);
  const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
  await coachRefund(deps, { paymentId: pay.id, amount: 500, requestId: "req-ffffffff", actor: await coach() });
  assertEquals((await cancel(signup, who)).amount, 1000);
  assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
  assertEquals(stripe.refundedSoFar(pi), 1500);
});

Deno.test("a refund Stripe refuses stays owed, and one failure doesn't hold up the others", opts, async () => {
  const { stripe, send, deps } = setup();
  const a = await paidSpot(send, 48), b = await paidSpot(send, 48);
  await cancel(a.signup, a.who);
  await cancel(b.signup, b.who);
  stripe.failRefunds = 1;
  assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 1 });
  assertEquals(
    (await sql`select count(*)::int as n from public.signups where id in (${a.signup}, ${b.signup}) and refund_status = 'failed'`)[
      0
    ].n,
    1,
  );
  assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
  assertEquals([stripe.refundedSoFar(a.pi), stripe.refundedSoFar(b.pi)], [1500, 1500]);
});

Deno.test(
  "after Stripe answers with an error, the next retry is a new attempt, not the saved error",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const { who, signup, pi } = await paidSpot(send, 10);
    await cancel(signup, who);
    stripe.refuseRefunds = 1;
    assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 1 });
    assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
    assertEquals(stripe.refundedSoFar(pi), 750);
  },
);

Deno.test(
  "with no answer from Stripe, the next retry repeats the same request, in case the first one went through",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const { who, signup } = await paidSpot(send, 10);
    await cancel(signup, who);
    stripe.failRefunds = 1;
    await sendOwedRefunds(deps, 50);
    assertEquals(await sendOwedRefunds(deps, 50), { done: 1, failed: 0 });
    assertEquals(new Set(stripe.refundsMade.map((r) => r.idempotencyKey)).size, 1);
  },
);

Deno.test(
  "a refused payment whose refund wasn't recorded settles when Stripe sends the event again",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const who = await player(sql, "Lee");
    const s = await claim(sql, who, await practiceIn(48));
    await sql`update public.practices set cancelled = true where id = (select practice_id from public.signups where id = ${s.id})`;
    const pi = uniq("pi"), e = event("checkout.session.completed", checkoutSession(s.id, who, pi));
    const deliver = async (r: Rpc) =>
      (await makeWebhookHandler({ stripe: stripe.asStripe(), rpc: r, webhookSecret: WEBHOOK_SECRET, cryptoProvider })(
        await stripe.signedRequest(e),
      )).status;
    assertEquals(await deliver(without("record_refund_for_intent")), 500);
    assertEquals(await deliver(rpc), 200);
    assertEquals(stripe.refundedSoFar(pi), 1500);
    assertEquals(await listed(pi), { status: "refunded", refunded_cents: 1500 });
  },
);

// ---- refunds Stripe accepted that fail later ---------------------------------------------------------------------
// As a coach with two-step sign-in. One transaction, so the sign-in and the query share a connection: the pool has
// several, and a setting made on one is not seen by a query sent on another.
const problem = async (refund: string) => {
  const admin = await coach();
  const [{ coach_problems: all }] = await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, aal: "aal2" })}, true),
      set_config('request.jwt.claim.sub', ${admin}, true)`;
    return await tx`select public.coach_problems()`;
  });
  return (all as { stripe_id?: string; message: string }[]).filter((x) => x.stripe_id === refund).map((x) => x.message);
};
const refundId = async (stripe: FakeStripe, pi: string) =>
  (await stripe.refunds.list({ payment_intent: pi })).data.at(-1)!.id;

Deno.test(
  "a cancellation's refund that fails days later is undone once and shown to coaches, not sent to the card again",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const { who, signup, pi } = await paidSpot(send, 10);
    await cancel(signup, who);
    await sendOwedRefunds(deps, 50);
    assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });

    const failed = stripe.refundFails(pi);
    assertEquals(await send(failed), 200);
    assertEquals(await send(failed), 200); // Stripe repeats it
    assertEquals(await send(event("refund.updated", failed.data.object)), 200); // ...and reports it as an update too
    assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 });
    const lines = await sql`select amount_cents from public.payments where refund_for = ${pi} order by receipt_no`;
    assertEquals(lines.map((x) => x.amount_cents), [-750, 750]);
    const [message] = await problem(await refundId(stripe, pi));
    assert(
      message.includes("did not get a $7.50 refund") && message.includes("the card has expired or was canceled"),
      message,
    );
    stripe.forgetKeys();
    assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 0 });
    assertEquals(stripe.refundsMade.length, 1);

    // The admin tries the card again from Payments.
    const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
    await coachRefund(deps, { paymentId: pay.id, amount: 750, requestId: crypto.randomUUID(), actor: await coach() });
    assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 750 });
    assertEquals(await problem(failed.data.object.id as string), []);
  },
);

Deno.test("generated refund event orderings converge after duplicate late-failure delivery", opts, async () => {
  const seed = 0x5453554e;
  const sequences = seededShuffle(
    permutations<RefundAction>([
      "record-success",
      "failure-event",
      "duplicate-failure-event",
      "retry",
    ]).filter((sequence) => {
      const firstDelivery = sequence.indexOf("failure-event");
      return firstDelivery < sequence.indexOf("duplicate-failure-event") && firstDelivery < sequence.indexOf("retry");
    }),
    seed,
  );
  assertEquals(sequences.length, 8, `seed ${seed}; distinct retry-after-failure sequences`);

  for (const sequence of sequences) {
    const trace = `seed ${seed}; ${sequence.join(" -> ")}`;
    const { stripe, send, deps } = setup();
    const { who, signup, pi } = await paidSpot(send, 10);
    assertEquals((await cancel(signup, who)).amount, 750);
    const refund = stripe.dashboardRefund(pi, 750);
    let failureEvent: ReturnType<FakeStripe["refundFails"]> | undefined;

    for (const action of sequence) {
      if (action === "record-success") {
        await rpc("record_refund", {
          p_signup: signup,
          p_refund: refund.id,
          p_amount: refund.amount,
          p_ok: true,
        });
      } else if (action === "failure-event" || action === "duplicate-failure-event") {
        failureEvent ??= stripe.refundFails(pi);
        assertEquals(await send(failureEvent), 200, trace);
      } else {
        assertEquals(await sendOwedRefunds(deps, 50), { done: 0, failed: 0 }, trace);
      }
    }

    const [state] =
      await sql`select status, refunded_at, refund_id, refund_status from public.signups where id = ${signup}`;
    assertEquals(state, { status: "cancelled", refunded_at: null, refund_id: null, refund_status: "failed" }, trace);
    const ledger = await sql`select stripe_id, amount_cents from public.payments
      where refund_for = ${pi} order by amount_cents, stripe_id`;
    assertEquals(ledger.map((line) => [line.stripe_id, line.amount_cents]), [
      [refund.id, -750],
      [`${refund.id}-failed`, 750],
    ], trace);
    assertEquals(
      (await sql`select count(*)::int as n from public.refund_failures where refund_id = ${refund.id}`)[0].n,
      1,
      trace,
    );
    assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 }, trace);
    assertEquals(await rpc<{ signup_id: string }[]>("refunds_due", { p_signup: signup }), [], trace);
    assertEquals(stripe.refundedSoFar(pi), 0, trace);
    assertEquals(stripe.refundsMade.length, 0, trace);
  }
});

Deno.test("a refund cancelled in the Stripe dashboard is undone the same way", opts, async () => {
  const { stripe, send } = setup();
  const { pi } = await paidSpot(send, 72);
  stripe.dashboardRefund(pi, 1500);
  await send(event("charge.refunded", { id: "ch_x", object: "charge", payment_intent: pi }));
  assertEquals((await listed(pi)).status, "refunded");
  assertEquals(await send(stripe.refundFails(pi, "merchant_request", "canceled")), 200);
  assertEquals((await listed(pi)).status, "paid");
  const [message] = await problem(await refundId(stripe, pi));
  assert(message.includes("it was canceled in Stripe"), message);
});

Deno.test("the updates Stripe sends about refunds that are fine change nothing", opts, async () => {
  const { stripe, send } = setup();
  const { pi } = await paidSpot(send, 72);
  const r = stripe.dashboardRefund(pi, 1500);
  await send(event("charge.refunded", { id: "ch_y", object: "charge", payment_intent: pi }));
  for (const status of ["pending", "succeeded"]) {
    assertEquals(await send(event("refund.updated", { object: "refund", ...r, status })), 200);
  }
  assertEquals(await listed(pi), { status: "refunded", refunded_cents: 1500 });
  assertEquals(await problem(r.id), []);
});

Deno.test("a failed refund of a payment the app never took is accepted and changes nothing", opts, async () => {
  const { stripe, send } = setup();
  const before = (await sql`select count(*)::int as n from public.payments`)[0].n;
  const r = stripe.dashboardRefund("pi_teamup_sale", 4500);
  assertEquals(await send(stripe.refundFails("pi_teamup_sale")), 200);
  assertEquals((await sql`select count(*)::int as n from public.payments`)[0].n, before);
  assertEquals(await problem(r.id), []);
});

Deno.test("a membership refund that fails can be refunded again", opts, async () => {
  const { stripe, send, deps } = setup();
  const mo = await player(sql, "Moe"), boss = await coach(), pi = uniq("pi_inv");
  const inv = {
    id: uniq("in"),
    object: "invoice",
    amount_paid: 6000,
    customer: "cus_moe",
    payment_intent: pi,
    subscription_details: { metadata: { user_id: mo } },
    lines: { data: [] },
  };
  await send(event("invoice.paid", inv));
  stripe.amounts.set(pi, 6000);
  const [pay] = await sql`select id from public.payments where stripe_id = ${inv.id}`;
  await coachRefund(deps, { paymentId: pay.id, amount: 6000, requestId: crypto.randomUUID(), actor: boss });
  assertEquals((await listed(inv.id)).status, "refunded");
  assertEquals(await send(stripe.refundFails(pi, "lost_or_stolen_card")), 200);
  assertEquals(await listed(inv.id), { status: "paid", refunded_cents: 0 });
  const again = await coachRefund(deps, {
    paymentId: pay.id,
    amount: 6000,
    requestId: crypto.randomUUID(),
    actor: boss,
  });
  assertEquals([again.amount, (await listed(inv.id)).status], [6000, "refunded"]);
});

Deno.test(
  "when a payment the app turned down can't be returned, coaches are told, though the app never recorded it",
  opts,
  async () => {
    const { stripe, send } = setup();
    const pi = uniq("pi_annual");
    stripe.amounts.set(pi, 40000);
    // No such plan, so the app turns the payment down and sends the money back.
    await send(
      event("checkout.session.completed", {
        id: uniq("cs"),
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        amount_total: 40000,
        customer: "cus_x",
        payment_intent: pi,
        metadata: { kind: "membership_once", user_id: await player(sql, "Ann") },
      }),
    );
    assertEquals(stripe.refundedSoFar(pi), 40000);
    assertEquals(await send(stripe.refundFails(pi, "declined")), 200);
    const [message] = await problem(await refundId(stripe, pi));
    assert(message.startsWith("A $400 refund did not go through"), message);
  },
);

Deno.test(
  "coachRefund returns pending without posting settled ledger row and blocks concurrent over-refund with 409 conflict",
  opts,
  async () => {
    const { stripe, send, deps } = setup();
    const { pi } = await paidSpot(send, 72);
    const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
    const boss = await coach();
    stripe.nextRefundStatus = "pending";
    const pending = await coachRefund(deps, {
      paymentId: pay.id,
      amount: 1000,
      requestId: "req-pending1",
      actor: boss,
    });
    assertEquals(pending.pending, true);
    assertEquals(pending.amount, 1000);
    assertEquals(pending.remaining, 500);
    assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 });
    await assertRejects(
      () => coachRefund(deps, { paymentId: pay.id, amount: 600, requestId: "req-pending2", actor: boss }),
      CoachRefundConflict,
      "already in progress",
    );
    // A synchronous Stripe failure releases the reservation immediately without writing a settled ledger row.
    stripe.nextRefundStatus = "failed";
    await assertRejects(
      () => coachRefund(deps, { paymentId: pay.id, amount: 500, requestId: "req-failed01", actor: boss }),
      Error,
      "No money was sent back",
    );
    assertEquals(await listed(pi), { status: "paid", refunded_cents: 0 });
  },
);

Deno.test("a refund whose answer was lost doesn't block the next one for good", opts, async () => {
  const boss = await coach();
  for (const reached of [false, true]) {
    const { stripe, send, deps } = setup();
    const { pi } = await paidSpot(send, 72);
    const [pay] = await sql`select id from public.payments where stripe_id = ${pi}`;
    const ask = (amount: number, requestId: string) =>
      coachRefund(deps, { paymentId: pay.id, amount, requestId, actor: boss });
    const first = uniq("req-lost").replaceAll("_", "-");
    // Either Stripe never got the request, or it made the refund and only the answer was lost.
    if (reached) await stripe.refunds.create({ payment_intent: pi, amount: 1000, metadata: { request_id: first } });
    stripe.failRefunds = 1;
    if (reached) {
      await rpc("coach_refund_reserve", { p_payment: pay.id, p_actor: boss, p_amount: 1000, p_request_id: first });
    } else await assertRejects(() => ask(1000, first), Error, "unreachable");
    stripe.failRefunds = 0;
    // Another browser, straight away: the first could still be on its way.
    await assertRejects(() => ask(1000, "req-next-1"), CoachRefundConflict, "already in progress");
    await sql`update public.coach_refund_attempts set updated_at = now() - interval '11 minutes' where request_id = ${first}`;
    if (reached) {
      await assertRejects(() => ask(1000, `req-after-${pay.id}`.slice(0, 60)), Error, "Only $5.00");
    } else assertEquals((await ask(1000, `req-after-${pay.id}`.slice(0, 60))).amount, 1000);
    assertEquals(stripe.refundedSoFar(pi), 1000, "one refund, whichever it was");
    assertEquals(await listed(pi), { status: "partly_refunded", refunded_cents: 1000 });
  }
});

Deno.test("a disputed payment isn't refunded as well", opts, async () => {
  const { stripe, send, deps } = setup();
  const { who, signup, pi } = await paidSpot(send, 72);
  const dispute = (type: "created" | "closed", status: string) =>
    send(event(`charge.dispute.${type}`, {
      id: `dp_${pi}`,
      object: "dispute",
      payment_intent: pi,
      amount: 1500,
      currency: "usd",
      reason: "general",
      status,
      evidence_details: {},
    }));
  stripe.disputed.add(pi);
  assertEquals(await dispute("created", "needs_response"), 200);
  await rpc("cancel_signup_db", { p_signup: signup, p_actor: who, p_force_refund: false });
  assertEquals(await refundSignupWith(deps, signup), { ok: false, disputed: true });
  await sendOwedRefunds(deps, 50);
  assertEquals(stripe.refundsMade.length, 0, "Stripe isn't asked every hour");
  // The club wins, so it still owes the refund for the canceled spot.
  stripe.disputed.delete(pi);
  assertEquals(await dispute("closed", "won"), 200);
  assertEquals(await refundSignupWith(deps, signup), { ok: true });
  assertEquals(stripe.refundedSoFar(pi), 1500);
});

Deno.test("a late payment that was disputed doesn't fail Stripe's message again and again", opts, async () => {
  const { stripe, send } = setup();
  const { signup } = await paidSpot(send, 72);
  const second = uniq("pi");
  stripe.disputed.add(second);
  const [s] = await sql`select user_id from public.signups where id = ${signup}`;
  assertEquals(await send(event("checkout.session.completed", checkoutSession(signup, s.user_id, second))), 200);
});

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
