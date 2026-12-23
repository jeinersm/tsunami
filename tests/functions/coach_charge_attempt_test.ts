// Persistent saved-card attempts: use a real database and a fake Stripe.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { chargeOwed, ChargeProblem } from "../../supabase/functions/_shared/coach_charge.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import {
  checkoutSession,
  cryptoProvider,
  event,
  FakeStripe,
  freshDatabase,
  player,
  rpcFor,
  someoneWaits,
  type Sql,
  uniq,
  WEBHOOK_SECRET,
} from "./harness.ts";
import type { RpcCall } from "../../supabase/functions/_shared/types.ts";

const sql: Sql = await freshDatabase("tsunami_fn_charge_attempt");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const coach = await player(sql, "Attemptcoach");
const other = await player(sql, "Othercoach");
await sql`update public.profiles set role = 'admin' where id in (${coach}, ${other})`;
const [past] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, fee_cents)
  values ('Attempt pool', now() - interval '3 hours', now() - interval '1 hour', 28, 4, 1500) returning id`;

async function owing() {
  const id = await player(sql, "Attemptplayer");
  const customer = uniq("cus");
  await sql`update public.profiles set stripe_customer_id = ${customer}, card_charge_ok_at = now() where id = ${id}`;
  const signupId = await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: coach, aal: "aal2" })}, true)`;
    const [r] = await tx`select public.coach_add_player(${past.id}, ${id}, 'field') as r`;
    return (r.r as { signup_id: string }).signup_id;
  });
  return { id, customer, signupId };
}
// deno-lint-ignore no-explicit-any
const deps = (stripe: FakeStripe) => ({ stripe: stripe as any, rpc });

Deno.test("uncertain charge reuses saved parameters and original coach even if details change", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_original", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  let lost = true;
  const requests: string[] = [];
  s.paymentIntents.create = async (params, options) => {
    requests.push(JSON.stringify(params));
    const result = await create(params, options);
    if (lost) {
      lost = false;
      throw new Error("response lost");
    }
    return result;
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "response lost");
  await sql`update public.profiles set email = 'changed@example.test' where id = ${p.id}`;
  await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 400, 'added', 'test')`;
  s.cards.set(p.customer, [{ id: "pm_new", card: { brand: "amex", last4: "0005" } }]);
  const result = await chargeOwed(deps(s), p.signupId, other);
  assertEquals(result.card, "visa 4242");
  assertEquals(requests[0], requests[1]);
  assertEquals(s.intentKeys[0], s.intentKeys[1]);
  assertEquals(s.intentsMade.length, 1);
  const [a] = await sql`select * from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals([a.actor, a.state, a.idempotency_key], [coach, "completed", s.intentKeys[0]]);
  assertEquals((s.intentsMade[0].metadata as Record<string, string>).charged_by, undefined);
  const logs =
    await sql`select actor from public.activity_log where action = 'card_charged' and details->>'signup_id' = ${p.signupId}`;
  assertEquals(logs.map((l) => l.actor), [coach]);
});

Deno.test(
  "a player Pay link competing with a saved-card charge keeps one payment and refunds the other",
  opts,
  async () => {
    for (const playerFirst of [true, false]) {
      const stripe = new FakeStripe();
      const p = await owing();
      stripe.cards.set(p.customer, [{ id: "pm_competing", card: { brand: "visa", last4: "4242" } }]);
      const handler = makeWebhookHandler({
        stripe: stripe.asStripe(),
        rpc,
        webhookSecret: WEBHOOK_SECRET,
        cryptoProvider,
      });
      const playerIntent = uniq("pi");
      const playerPaid = async () => {
        const message = event("checkout.session.completed", checkoutSession(p.signupId, p.id, playerIntent));
        const reply = await handler(await stripe.signedRequest(message));
        assertEquals(reply.status, 200);
      };
      const create = stripe.paymentIntents.create;
      let coachIntent = "";
      stripe.paymentIntents.create = async (params, options) => {
        const pi = await create(params, options);
        assert(typeof pi.id === "string");
        coachIntent = pi.id;
        if (playerFirst) await playerPaid();
        return pi;
      };

      if (playerFirst) {
        await assertRejects(() => chargeOwed(deps(stripe), p.signupId, coach), ChargeProblem, "was refunded");
      } else {
        assert((await chargeOwed(deps(stripe), p.signupId, coach)).ok);
        await playerPaid();
      }
      const [signup] = await sql`select stripe_payment_intent, owed_since from public.signups where id=${p.signupId}`;
      const [balance] =
        await sql`select sum(amount_cents)::int as net from public.payments where signup_id=${p.signupId}`;
      assertEquals(signup.stripe_payment_intent, playerFirst ? playerIntent : coachIntent);
      assertEquals(signup.owed_since, null);
      assertEquals(balance.net, 1500);
      assertEquals(stripe.refundsMade.map((refund) => refund.params.payment_intent), [
        playerFirst ? coachIntent : playerIntent,
      ]);
    }
  },
);

Deno.test("a definitive decline permits a fresh attempt, an uncertain error does not", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_decline", card: { brand: "visa", last4: "0002" } }]);
  s.cardDeclines.add("pm_decline");
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem);
  s.cardDeclines.clear();
  await chargeOwed(deps(s), p.signupId, coach);
  assert(s.intentKeys[0] !== s.intentKeys[1]);
  const attempts =
    await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId} order by created_at`;
  assertEquals(attempts.map((a) => a.state), ["failed", "completed"]);
});

Deno.test("an old uncertain attempt is never resent after Stripe may forget its key", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_timeout", card: { brand: "visa", last4: "4242" } }]);
  s.paymentIntents.create = async () => {
    throw new Error("network timeout");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  await sql`update public.coach_charge_attempts set created_at = now() - interval '24 hours' where signup_id = ${p.signupId}`;
  const e = await assertRejects(() => chargeOwed(deps(s), p.signupId, other), ChargeProblem);
  assert(e.message.includes("checking in Stripe"));
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "pending");
});

Deno.test("an eligible retry replays the original request when the first never reached Stripe", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_retry", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  const requests: string[] = [], keys: (string | undefined)[] = [];
  s.paymentIntents.create = async (params, options) => {
    requests.push(JSON.stringify(params));
    keys.push(options?.idempotencyKey);
    if (requests.length === 1) throw new Error("network timeout before send");
    return await create(params, options);
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  const result = await chargeOwed(deps(s), p.signupId, other);
  assert(result.ok);
  assertEquals(requests.length, 2);
  assertEquals(requests[0], requests[1]);
  assertEquals(keys[0], keys[1]);
  assertEquals(s.intentsMade.length, 1);
});

Deno.test("revoking consent after an unanswered request never sends another create", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_revoke", card: { brand: "visa", last4: "4242" } }]);
  let calls = 0;
  s.paymentIntents.create = async () => {
    calls++;
    throw new Error("network timeout before send");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  await sql`update public.profiles set card_charge_ok_at = null where id = ${p.id}`;
  const terms = await rpc<{ eligibility_problem: string }>("coach_charge_terms", {
    p_signup: p.signupId,
    p_actor: other,
  });
  assert(terms.eligibility_problem.includes("not allowed"));
  await assertRejects(() => chargeOwed(deps(s), p.signupId, other), ChargeProblem, "checking in Stripe");
  assertEquals(calls, 1);
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "pending");
});

Deno.test("settling a spot after an unanswered request never sends another create", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_settled", card: { brand: "visa", last4: "4242" } }]);
  let calls = 0;
  s.paymentIntents.create = async () => {
    calls++;
    throw new Error("network timeout before send");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  await sql`update public.signups set paid_via = 'manual', owed_since = null where id = ${p.signupId}`;
  const terms = await rpc<{ eligibility_problem: string }>("coach_charge_terms", {
    p_signup: p.signupId,
    p_actor: coach,
  });
  assertEquals(terms.eligibility_problem, "Nothing is owed for that spot.");
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem, "checking in Stripe");
  assertEquals(calls, 1);
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "pending");
});

Deno.test("a charge made before consent was revoked is recovered without creating another", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_recover", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => {
    await create(params, options);
    throw new Error("response lost");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "response lost");
  await sql`update public.profiles set card_charge_ok_at = null where id = ${p.id}`;
  const result = await chargeOwed(deps(s), p.signupId, other);
  assert(result.already);
  assertEquals(s.intentKeys.length, 1);
  const [a] = await sql`select actor, state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals([a.actor, a.state], [coach, "completed"]);
  const logs =
    await sql`select actor from public.activity_log where action = 'card_charged' and details->>'signup_id' = ${p.signupId}`;
  assertEquals(logs.map((l) => l.actor), [coach]);
});

Deno.test("a matching canceled intent after revocation closes the attempt without another charge", opts, async () => {
  const stripe = new FakeStripe(), player = await owing();
  stripe.cards.set(player.customer, [{ id: "pm_recover_canceled", card: { brand: "visa", last4: "4242" } }]);
  const create = stripe.paymentIntents.create;
  stripe.paymentIntents.create = async (params, options) => {
    const intent = await create(params, options);
    Object.assign(intent, { status: "canceled", amount_received: 0 });
    throw new Error("response lost");
  };
  await assertRejects(() => chargeOwed(deps(stripe), player.signupId, coach), Error, "response lost");
  await sql`update public.profiles set card_charge_ok_at = null where id = ${player.id}`;
  await assertRejects(() => chargeOwed(deps(stripe), player.signupId, coach), ChargeProblem, "charge was canceled");
  const [attempt] = await sql`select state from public.coach_charge_attempts where signup_id = ${player.signupId}`;
  assertEquals([attempt.state, stripe.intentKeys.length], ["failed", 1]);
});

Deno.test("a recovered charge is refunded if the spot was settled meanwhile", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_recover_paid", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => {
    await create(params, options);
    throw new Error("response lost");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "response lost");
  await sql`update public.signups set paid_via = 'manual', owed_since = null where id = ${p.signupId}`;
  await assertRejects(() => chargeOwed(deps(s), p.signupId, other), ChargeProblem, "refunded");
  assertEquals(s.intentKeys.length, 1);
  assertEquals(s.refundsMade.length, 1);
});

Deno.test("a mismatched Stripe search result cannot resolve a pending attempt", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_mismatch", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => {
    await create(params, options);
    throw new Error("response lost");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "response lost");
  await sql`update public.profiles set card_charge_ok_at = null where id = ${p.id}`;
  const search = s.paymentIntents.search;
  s.paymentIntents.search = async (params) => {
    const result = await search(params);
    return { ...result, data: result.data.map((pi) => ({ ...pi, customer: "cus_other" })) };
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem, "checking in Stripe");
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "pending");
  assertEquals(s.intentKeys.length, 1);
});

Deno.test("revoked admin access cannot inspect or recover a pending attempt", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_admin", card: { brand: "visa", last4: "4242" } }]);
  s.paymentIntents.create = async () => {
    throw new Error("network timeout");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  let searches = 0;
  const search = s.paymentIntents.search;
  s.paymentIntents.search = async (params) => {
    searches++;
    return await search(params);
  };
  const error = await assertRejects(() => chargeOwed(deps(s), p.signupId, p.id), ChargeProblem);
  assertEquals(error.status, 403);
  assertEquals(searches, 0);
});

Deno.test("a changed amount or customer does not authorize replay", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_changed", card: { brand: "visa", last4: "4242" } }]);
  let calls = 0;
  s.paymentIntents.create = async () => {
    calls++;
    throw new Error("network timeout");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "network timeout");
  await sql`update public.signups set amount_cents = 1200 where id = ${p.signupId}`;
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem, "checking in Stripe");
  await sql`update public.signups set amount_cents = 1500 where id = ${p.signupId}`;
  await sql`update public.profiles set stripe_customer_id = 'cus_different' where id = ${p.id}`;
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem, "checking in Stripe");
  assertEquals(calls, 1);
});

Deno.test("a demoted admin cannot create or search after reservation", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_demoted", card: { brand: "visa", last4: "4242" } }]);
  let searches = 0;
  const search = s.paymentIntents.search;
  s.paymentIntents.search = async (params) => {
    searches++;
    return await search(params);
  };
  const demotedRpc: typeof rpc = async <T>(...call: RpcCall) => {
    const result = await rpc<T>(...call);
    const [name, args] = call as [string, Record<string, unknown>];
    if (name === "reserve_coach_charge" && args.p_card_id && (result as { attempt?: unknown }).attempt) {
      await sql`update public.profiles set role = 'player' where id = ${other}`;
    }
    return result;
  };
  try {
    const error = await assertRejects(
      () => chargeOwed({ ...deps(s), rpc: demotedRpc }, p.signupId, other),
      ChargeProblem,
    );
    assertEquals(error.status, 403);
    assertEquals([s.intentKeys.length, searches], [0, 0]);
  } finally {
    await sql`update public.profiles set role = 'admin' where id = ${other}`;
  }
});

Deno.test("consent revoked after reservation but before create prevents the create", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_race_revoke", card: { brand: "visa", last4: "4242" } }]);
  const revokedRpc: typeof rpc = async <T>(...call: RpcCall) => {
    const result = await rpc<T>(...call);
    const [name, args] = call as [string, Record<string, unknown>];
    if (name === "reserve_coach_charge" && args.p_card_id && (result as { attempt?: unknown }).attempt) {
      await sql`update public.profiles set card_charge_ok_at = null where id = ${p.id}`;
    }
    return result;
  };
  await assertRejects(
    () => chargeOwed({ ...deps(s), rpc: revokedRpc }, p.signupId, coach),
    ChargeProblem,
    "checking in Stripe",
  );
  assertEquals(s.intentKeys.length, 0);
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "pending");
});

Deno.test("parallel coaches use the first attempt even if the default card changes", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_first", card: { brand: "visa", last4: "4242" } }]);
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  s.beforeCharge = async () => {
    started();
    await gate;
  };
  const create = s.paymentIntents.create;
  const requests: string[] = [];
  s.paymentIntents.create = async (params, options) => {
    requests.push(JSON.stringify(params));
    return await create(params, options);
  };
  const first = chargeOwed(deps(s), p.signupId, coach);
  await ready;
  s.cards.set(p.customer, [{ id: "pm_second", card: { brand: "amex", last4: "0005" } }]);
  const second = chargeOwed(deps(s), p.signupId, other);
  for (let i = 0; i < 100 && requests.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  release();
  const [a, b] = await Promise.all([first, second]);
  assertEquals(requests.length, 2);
  assertEquals(requests[0], requests[1]);
  assertEquals(a.payment_intent, b.payment_intent);
  assertEquals(s.intentsMade.length, 1);
  const logs =
    await sql`select actor from public.activity_log where action = 'card_charged' and details->>'signup_id' = ${p.signupId}`;
  assertEquals(logs.map((l) => l.actor), [coach]);
});

Deno.test("a charge found by a concurrent list is recorded against its saved attempt", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_race", card: { brand: "visa", last4: "4242" } }]);
  const list = s.paymentIntents.list;
  let release!: () => void, started!: () => void, firstList = true;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  s.paymentIntents.list = async (params) => {
    if (firstList) {
      firstList = false;
      started();
      await gate;
    }
    return await list(params);
  };
  const first = chargeOwed(deps(s), p.signupId, coach);
  await ready;
  const interruptedRpc: typeof rpc = async (...call) => {
    if (call[0] === "finish_coach_charge") throw new Error("database response lost");
    return await rpc(...call);
  };
  await assertRejects(
    () => chargeOwed({ ...deps(s), rpc: interruptedRpc }, p.signupId, other),
    Error,
    "database response lost",
  );
  release();
  const result = await first;
  assert(result.already);
  const [a] = await sql`select actor, state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals([a.actor, a.state], [other, "completed"]);
  const logs =
    await sql`select actor from public.activity_log where action = 'card_charged' and details->>'signup_id' = ${p.signupId}`;
  assertEquals(logs.map((l) => l.actor), [other]);
});

Deno.test("a lost cancellation response is checked before allowing a new attempt", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_auth", card: { brand: "visa", last4: "3155" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => ({
    ...(await create(params, options)),
    status: "requires_action",
  });
  s.paymentIntents.cancel = async () => {
    throw new Error("cancel response lost");
  };
  const retrieve = s.paymentIntents.retrieve;
  s.paymentIntents.retrieve = async (id) => ({ ...(await retrieve(id)), status: "canceled" });
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), ChargeProblem);
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "failed");
  s.paymentIntents.create = create;
  await chargeOwed(deps(s), p.signupId, coach);
  assert(s.intentKeys[0] !== s.intentKeys[1]);
});

Deno.test("a charge that succeeds while cancellation fails is recorded, not retried", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_auth", card: { brand: "visa", last4: "3155" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => ({
    ...(await create(params, options)),
    status: "requires_action",
  });
  s.paymentIntents.cancel = async () => {
    throw new Error("already completed");
  };
  const retrieve = s.paymentIntents.retrieve;
  s.paymentIntents.retrieve = async (id) => ({ ...(await retrieve(id)), status: "succeeded" });
  const result = await chargeOwed(deps(s), p.signupId, coach);
  assert(result.ok);
  const [a] = await sql`select state from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(a.state, "completed");
  assertEquals(s.intentsMade.length, 1);
});

Deno.test("closing an account waits for uncertain charges and erases saved receipt emails", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_close", card: { brand: "visa", last4: "4242" } }]);
  const create = s.paymentIntents.create;
  s.paymentIntents.create = async (params, options) => {
    await create(params, options);
    throw new Error("response lost");
  };
  await assertRejects(() => chargeOwed(deps(s), p.signupId, coach), Error, "response lost");
  await assertRejects(
    async () => {
      await sql`update public.profiles set closed_at = now() where id = ${p.id}`;
    },
    Error,
    "unresolved card charge",
  );
  s.paymentIntents.create = create;
  await chargeOwed(deps(s), p.signupId, coach);
  const [before] = await sql`select params from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assert(before.params.receipt_email);
  await sql`update public.profiles set closed_at = now() where id = ${p.id}`;
  const [after] = await sql`select params from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  assertEquals(after.params.receipt_email, undefined);
});

Deno.test("account closure and a completion replay use the same lock order", opts, async () => {
  const s = new FakeStripe(), p = await owing();
  s.cards.set(p.customer, [{ id: "pm_lock", card: { brand: "visa", last4: "4242" } }]);
  const result = await chargeOwed(deps(s), p.signupId, coach);
  const [a] = await sql`select id from public.coach_charge_attempts where signup_id = ${p.signupId}`;
  let locked!: () => void, proceed!: () => void;
  const ready = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  const closing = sql.begin(async (tx) => {
    await tx`set local lock_timeout = '2s'`;
    await tx`select 1 from public.practices where id = ${past.id} for update`;
    locked();
    await gate;
    await tx`update public.profiles set closed_at = now() where id = ${p.id}`;
  });
  await ready;
  const replay = rpc("finish_coach_charge", {
    p_attempt: a.id,
    p_intent: result.payment_intent,
    p_amount: 1500,
    p_receipt: null,
  });
  try {
    await someoneWaits(sql);
  } finally {
    proceed();
  }
  await Promise.all([closing, replay]);
});
