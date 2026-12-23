// Tests for a coach charging a player's saved card (supabase/functions/_shared/coach_charge.ts) against a real local
// Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { chargeOwed, ChargeProblem } from "../../supabase/functions/_shared/coach_charge.ts";
import { FakeStripe, freshDatabase, player, rpcFor, type Sql, uniq } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_charge");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

const coach = await player(sql, "Coach");
await sql`update public.profiles set role = 'admin' where id = ${coach}`;
const [past] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values ('MLK Pool', now() - interval '3 hours', now() - interval '1 hour', 28, 4, 1500) returning id`;

// A player a coach added after the session: they owe $15. allowed: they turned on coach charges.
async function owing(name: string, allowed = true) {
  const id = await player(sql, name);
  const customer = uniq("cus");
  await sql`update public.profiles set stripe_customer_id = ${customer},
              card_charge_ok_at = ${allowed ? new Date() : null} where id = ${id}`;
  const signupId = await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${coach}, true)`;
    // Coaches act with two-step sign-in done (aal2), which is_coach() requires (017_security.sql).
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: coach, aal: "aal2" })}, true)`;
    const [r] = await tx`select public.coach_add_player(${past.id}, ${id}, 'field') as r`;
    return (r.r as { signup_id: string }).signup_id;
  });
  return { id, customer, signupId };
}
const row = async (id: string) => (await sql`select * from public.signups where id = ${id}`)[0];
// deno-lint-ignore no-explicit-any
const depsOf = (stripe: FakeStripe) => ({ stripe: stripe as any, rpc });

Deno.test("a player who has not allowed coach charges is not charged", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Nocharge", false);
  stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(e.message.startsWith("They have not allowed coaches"));
  assertEquals(stripe.intentsMade.length, 0);
  assert((await row(p.signupId)).owed_since);
});

Deno.test("no saved card: send the Pay link", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Nocard");
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(e.message.includes("no saved card"));
  assertEquals(stripe.intentsMade.length, 0);
});

Deno.test("only coaches can charge", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Selfcharge");
  stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, p.id), ChargeProblem);
  assertEquals(e.status, 403);
  assertEquals(stripe.intentsMade.length, 0);
});

Deno.test("the default card is charged off-session and the spot is paid", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Charged");
  stripe.cards.set(p.customer, [{ id: "pm_new", card: { brand: "visa", last4: "4242" } }, {
    id: "pm_old",
    card: { brand: "amex", last4: "0005" },
  }]);
  stripe.defaults.set(p.customer, "pm_old");
  const r = await chargeOwed(depsOf(stripe), p.signupId, coach);
  assertEquals(r.card, "amex 0005");
  assertEquals(stripe.intentsMade.length, 1);
  const pi = stripe.intentsMade[0];
  assertEquals([pi.payment_method, pi.amount, pi.off_session], ["pm_old", 1500, true]);
  assertEquals((pi.metadata as Record<string, string>).signup_id, p.signupId);
  const s = await row(p.signupId);
  assertEquals([s.paid_via, s.owed_since, s.stripe_payment_intent], ["stripe", null, pi.id]);
  const [pay] = await sql`select * from public.payments where stripe_id = ${pi.id as string}`;
  assertEquals([pay.amount_cents, pay.signup_id], [1500, p.signupId]);
  const log =
    await sql`select actor, summary from public.activity_log where action = 'card_charged' and details ->> 'signup_id' = ${p.signupId}`;
  assertEquals(log.length, 1);
  assertEquals(log[0].actor, coach);
  assert(/^Charged .+'s saved card amex 0005 \$15 for /.test(log[0].summary), log[0].summary);
  // Clicking again: nothing is owed any more, and nothing more is charged.
  const again = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assertEquals(again.message, "Nothing is owed for that spot.");
  assertEquals(stripe.intentsMade.length, 1);
});

Deno.test("with no default, the newest card is used", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Newest");
  stripe.cards.set(p.customer, [{ id: "pm_newest", card: { brand: "visa", last4: "4242" } }, {
    id: "pm_older",
    card: { brand: "visa", last4: "1881" },
  }]);
  await chargeOwed(depsOf(stripe), p.signupId, coach);
  assertEquals(stripe.intentsMade[0].payment_method, "pm_newest");
});

Deno.test(
  "charged but not recorded (a timeout): the next click records that payment instead of charging again",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await owing("Timeout");
    stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
    await stripe.paymentIntents.create({
      amount: 1500,
      customer: p.customer,
      payment_method: "pm_1",
      off_session: true,
      metadata: { signup_id: p.signupId },
    });
    const r = await chargeOwed(depsOf(stripe), p.signupId, coach);
    assert(r.already);
    assertEquals(stripe.intentsMade.length, 1);
    assertEquals((await row(p.signupId)).paid_via, "stripe");
  },
);

Deno.test("a declined card leaves the spot owed, with a message for the coach", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Declined");
  stripe.cards.set(p.customer, [{ id: "pm_bad", card: { brand: "visa", last4: "0002" } }]);
  stripe.cardDeclines.add("pm_bad");
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assertEquals(e.status, 402);
  assert(
    e.message.startsWith("The card was declined") && e.message.endsWith("Send them the Pay link instead."),
    e.message,
  );
  const s = await row(p.signupId);
  assert(s.owed_since && s.paid_via === null);
});

Deno.test("a bank that wants the player to confirm: no charge, send the Pay link", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Auth");
  stripe.cards.set(p.customer, [{ id: "pm_3ds", card: { brand: "visa", last4: "3155" } }]);
  stripe.cardNeedsAuth.add("pm_3ds");
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(e.message.startsWith("Their bank wants them to confirm"));
  assert((await row(p.signupId)).owed_since);
});

Deno.test("parallel coach charges use one fixed idempotency key and create one PaymentIntent", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Parallel charge");
  stripe.cards.set(p.customer, [{ id: "pm_parallel", card: { brand: "visa", last4: "4242" } }]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  stripe.beforeCharge = () => gate;

  const calls = Promise.all([
    chargeOwed(depsOf(stripe), p.signupId, coach),
    chargeOwed(depsOf(stripe), p.signupId, coach),
  ]);
  for (let i = 0; i < 500 && stripe.intentKeys.length < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const overlapped = stripe.intentKeys.length === 2;
  release();
  const [a, b] = await calls;
  assert(overlapped, "The second create call did not reach Stripe while the first was pending.");
  assertEquals(a.payment_intent, b.payment_intent);
  assertEquals(stripe.intentsMade.length, 1);
  assertEquals(stripe.intentKeys.length, 2);
  assertEquals(stripe.intentKeys[0], stripe.intentKeys[1]);
  assert(stripe.intentKeys[0]?.startsWith(`coach-charge-${p.signupId}-pm_parallel-1500`));
});

Deno.test("settled another way while the card was being charged: the charge is refunded", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Race");
  stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
  stripe.beforeCharge = async () => {
    await sql`update public.signups set paid_via = 'manual', owed_since = null where id = ${p.signupId}`;
  };
  const e = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(e.message.includes("refunded"));
  assertEquals(stripe.refundsMade.length, 1);
  const pi = stripe.intentsMade[0].id as string;
  assertEquals(stripe.refundsMade[0].params.payment_intent, pi);
  const [refund] = await sql`select * from public.payments where kind = 'refund' and refund_for = ${pi}`;
  assertEquals(refund.amount_cents, -1500);
  assertEquals((await row(p.signupId)).paid_via, "manual");
});

Deno.test("a coach charge stays unresolved until Stripe confirms its refund succeeded", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Pending refund");
  stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
  stripe.beforeCharge = async () => {
    await sql`update public.signups set paid_via = 'manual', owed_since = null where id = ${p.signupId}`;
  };
  const create = stripe.refunds.create;
  stripe.refunds.create = async (params, options) =>
    Object.assign(await create(params, options), { status: "pending" });

  const pending = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(pending.message.includes("still processing") && pending.message.includes("Contact the club"), pending.message);
  const [attempt] = await sql`select id, state, stripe_refund_id, stripe_refund_status from public.coach_charge_attempts
                              where signup_id = ${p.signupId}`;
  assertEquals([attempt.state, attempt.stripe_refund_id, attempt.stripe_refund_status], [
    "pending",
    (await stripe.refunds.list({ payment_intent: stripe.intentsMade[0].id as string })).data[0].id,
    "pending",
  ]);
  const close = await assertRejects(() => sql`update public.profiles set closed_at = now() where id = ${p.id}`, Error);
  assert(close.message.includes("An unresolved card charge must be checked"), close.message);

  const [refund] = (await stripe.refunds.list({ payment_intent: stripe.intentsMade[0].id as string })).data;
  refund.status = "succeeded";
  stripe.refunds.create = create;
  const settled = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(settled.message.includes("refunded straight away"), settled.message);
  const [completed] =
    await sql`select state, stripe_refund_status from public.coach_charge_attempts where id = ${attempt.id}`;
  assertEquals([completed.state, completed.stripe_refund_status], ["completed", "succeeded"]);
  assertEquals(stripe.refundsMade.length, 2, "the retry reuses the same Stripe refund request");
});

Deno.test("a failed coach-charge refund remains unresolved and is reported as failed", opts, async () => {
  const stripe = new FakeStripe();
  const p = await owing("Failed refund");
  stripe.cards.set(p.customer, [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }]);
  stripe.beforeCharge = async () => {
    await sql`update public.signups set paid_via = 'manual', owed_since = null where id = ${p.signupId}`;
  };
  const create = stripe.refunds.create;
  stripe.refunds.create = async (params, options) => Object.assign(await create(params, options), { status: "failed" });

  const failure = await assertRejects(() => chargeOwed(depsOf(stripe), p.signupId, coach), ChargeProblem);
  assert(failure.message.includes("refund failed") && failure.message.includes("Contact the club"), failure.message);
  const [attempt] = await sql`select state, stripe_refund_id, stripe_refund_status from public.coach_charge_attempts
                              where signup_id = ${p.signupId}`;
  assertEquals([attempt.state, attempt.stripe_refund_status], ["pending", "failed"]);
  assert(attempt.stripe_refund_id);
});

Deno.test(
  "account credit goes first: the card is charged only the rest, and nothing when credit covers it",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await owing("Credit");
    stripe.cards.set(p.customer, [{ id: "pm_c", card: { brand: "visa", last4: "4242" } }]);
    await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 400, 'added', 'test')`;
    const r = await chargeOwed(depsOf(stripe), p.signupId, coach);
    assertEquals([r.amount, stripe.intentsMade[0].amount], [1100, 1100]);
    const s = await row(p.signupId);
    assertEquals([s.paid_via, s.amount_cents, s.credit_cents, s.owed_since], ["stripe", 1100, 400, null]);

    const q = await owing("Covered");
    await sql`insert into public.account_credit (user_id, cents, reason, note) values (${q.id}, 1500, 'added', 'test')`;
    const covered = await chargeOwed(depsOf(stripe), q.signupId, coach);
    assertEquals([covered.ok, covered.amount, covered.credit], [true, 0, true]);
    assertEquals(stripe.intentsMade.length, 1);
    const t = await row(q.signupId);
    assertEquals([t.paid_via, t.credit_cents, t.owed_since], ["credit_account", 1500, null]);
  },
);
