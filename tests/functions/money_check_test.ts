// Tests for the nightly money check (supabase/functions/_shared/money_check.ts and record_money_check in
// 014_money_check.sql) against a real local Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { moneyCheck } from "../../supabase/functions/_shared/money_check.ts";
import { FakeStripe, freshDatabase, player, rpcFor, type Sql, uniq } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_money");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const now = () => Math.floor(Date.now() / 1000);

const coach = await player(sql, "Coach");
await sql`update public.profiles set role = 'admin' where id = ${coach}`;
const payer = await player(sql, "Payer");

// A payment the app recorded an hour ago, and the matching charge in Stripe.
async function recorded(amount = 1500, minutesAgo = 60) {
  const pi = uniq("pi_money");
  await sql`insert into public.payments (user_id, kind, description, amount_cents, stripe_id, created_at)
            values (${payer}, 'drop_in', 'Practice Mon Dec 14 at MLK Pool', ${amount}, ${pi}, now() - make_interval(mins => ${minutesAgo}))`;
  return pi;
}
const charge = (pi: string | null, amount: number, extra: Record<string, unknown> = {}) => ({
  id: uniq("ch"),
  object: "charge",
  status: "succeeded",
  payment_intent: pi,
  amount,
  amount_refunded: 0,
  created: now() - 3600,
  balance_transaction: { id: uniq("txn"), object: "balance_transaction", fee: Math.round(amount * 0.029) + 30 },
  billing_details: { email: "someone@example.test" },
  description: "SF Tsunami practice",
  application: null,
  ...extra,
});
// deno-lint-ignore no-explicit-any
const check = (stripe: FakeStripe, by: string | null = null) => moneyCheck({ stripe: stripe as any, rpc }, 3, by);
const kinds = (r: { problems: { kind: string }[] }) => r.problems.map((p) => p.kind).sort();
const asCoach = <T>(f: (tx: Sql) => Promise<T>) =>
  sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${coach}, true)`;
    // Coaches act with two-step sign-in done (aal2), which is_coach() requires (017_security.sql).
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: coach, aal: "aal2" })}, true)`;
    return await f(tx as unknown as Sql);
  });

Deno.test("matching payments: no problems, and Stripe's fee is saved for the treasurer", opts, async () => {
  const stripe = new FakeStripe();
  const pi = await recorded(1500);
  stripe.chargeList.push(charge(pi, 1500));
  const r = await check(stripe);
  assertEquals(kinds(r), []);
  assertEquals(r.fees_updated, 1);
  const [p] = await sql`select fee_cents from public.payments where stripe_id = ${pi}`;
  assertEquals(p.fee_cents, 74);
  await sql`delete from public.payments where stripe_id = ${pi}`;
});

Deno.test(
  "a charge the app never recorded, and a recorded payment Stripe doesn't have, are both reported",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const lost = uniq("pi_lost");
    stripe.chargeList.push(charge(lost, 2000));
    const ghost = await recorded(1500, 120);
    const r = await check(stripe, coach);
    assertEquals(kinds(r), ["missing_in_app", "missing_in_stripe"]);
    const msg = r.problems.map((p) => p.message).join(" | ");
    assert(msg.includes("Stripe took $20 from someone@example.test"), msg);
    assert(msg.includes("The app recorded $15 from Payer Test"), msg);
    // A coach looks into both and marks them; the next check is clean, and coach_problems no longer lists them.
    await asCoach((tx) => tx`select public.coach_review_money_problem(${lost}, 'Test charge from before the switch')`);
    await asCoach((tx) => tx`select public.coach_review_money_problem(${ghost}, 'Paid by check, recorded by hand')`);
    assertEquals(kinds(await check(stripe)), []);
    const problems = await asCoach(async (tx) =>
      (await tx`select public.coach_problems() as p`)[0].p as { kind: string }[]
    );
    assert(!problems.some((p) => p.kind.startsWith("missing_")), JSON.stringify(problems));
    await sql`delete from public.payments where stripe_id = ${ghost}`;
  },
);

Deno.test("a different amount, or a refund the app didn't record, is reported", opts, async () => {
  const stripe = new FakeStripe();
  const a = await recorded(1500);
  const b = await recorded(1500);
  stripe.chargeList.push(charge(a, 1200), charge(b, 1500, { amount_refunded: 1500 }));
  stripe.dashboardRefund(b);
  const r = await check(stripe);
  assertEquals(kinds(r), ["amount_differs", "refund_differs"]);
  // Once the app has the refund, that one goes away.
  await sql`insert into public.payments (user_id, kind, description, amount_cents, stripe_id, refund_for)
            values (${payer}, 'refund', 'Refund', -1500, ${uniq("re")}, ${b})`;
  assertEquals(kinds(await check(stripe)), ["amount_differs"]);
  await sql`delete from public.payments where stripe_id in (${a}, ${b}) or refund_for = ${b}`;
});

Deno.test("a pending Stripe refund is not counted as returned during reconciliation", opts, async () => {
  const stripe = new FakeStripe();
  const pi = await recorded(1500);
  stripe.chargeList.push(charge(pi, 1500, { amount_refunded: 1500 }));
  const refund = stripe.dashboardRefund(pi);
  refund.status = "pending";
  assertEquals(kinds(await check(stripe)), []);
  refund.status = "succeeded";
  assertEquals(kinds(await check(stripe)), ["refund_differs"]);
  await sql`delete from public.payments where stripe_id = ${pi}`;
});

// Stripe doesn't say whether a charge's amount_refunded drops when a refund fails later, so both must give the same
// answer.
for (const total of ["keeps", "drops"]) {
  Deno.test(
    `a refund that failed or was cancelled later is not counted, if the charge ${total} it in its total`,
    opts,
    async () => {
      const stripe = new FakeStripe();
      const [failed, cancelled, again] = [await recorded(), await recorded(), await recorded()];
      const refunded = (cents: number) => ({ amount_refunded: total === "keeps" ? cents : 0 });
      stripe.chargeList.push(
        charge(failed, 1500, refunded(1500)),
        charge(cancelled, 1500, refunded(1500)),
        charge(again, 1500, { amount_refunded: total === "keeps" ? 2000 : 500 }),
      );
      for (const pi of [failed, cancelled, again]) stripe.dashboardRefund(pi);
      stripe.refundFails(failed);
      stripe.refundFails(cancelled, "", "canceled");
      stripe.refundFails(again);
      const second = stripe.dashboardRefund(again, 500); // an admin refunded part of it again, and that one went through
      const line = (pi: string, cents: number, id: string) =>
        sql`insert into public.payments (user_id, kind, description, amount_cents, stripe_id, refund_for)
          values (${payer}, 'refund', 'Refund', ${cents}, ${id}, ${pi})`;
      await line(again, -500, second.id);
      assertEquals(kinds(await check(stripe)), []);

      // The app missed the failure and still says the player has the money: that is a real difference.
      const missed = uniq("re");
      await line(failed, -1500, missed);
      const r = await check(stripe);
      assertEquals(kinds(r), ["refund_differs"]);
      assert(
        /^Stripe has refunded \$0 of .* but the app shows \$15 refunded/.test(r.problems[0].message),
        r.problems[0].message,
      );
      await sql`delete from public.payments where stripe_id in ${sql([failed, cancelled, again])} or refund_for in ${
        sql([failed, again])
      }`;
    },
  );
}

Deno.test("charges made through another app (TeamUp) are counted, not compared", opts, async () => {
  const stripe = new FakeStripe();
  stripe.chargeList.push(charge(uniq("pi_teamup"), 4500, { application: "ca_teamup" }));
  const r = await check(stripe);
  assertEquals([r.other_apps, r.checked, kinds(r)], [1, 0, []]);
});

Deno.test("updates Stripe could not deliver to the webhook are reported; other event types are not", opts, async () => {
  const stripe = new FakeStripe();
  stripe.eventList.push(
    { id: uniq("evt"), type: "checkout.session.completed", created: now() - 600, undelivered: true },
    { id: uniq("evt"), type: "invoice.paid", created: now() - 600, undelivered: true },
    { id: uniq("evt"), type: "refund.failed", created: now() - 600, undelivered: true },
    { id: uniq("evt"), type: "refund.updated", created: now() - 600, undelivered: true },
    { id: uniq("evt"), type: "customer.created", created: now() - 600, undelivered: true },
    { id: uniq("evt"), type: "charge.refunded", created: now() - 600, undelivered: false },
  );
  const r = await check(stripe);
  assertEquals(kinds(r), ["undelivered"]);
  assert(
    /could not deliver 4 updates to the app \(checkout.session.completed, invoice.paid, refund.failed, refund.updated\)/
      .test(r.problems[0].message),
    r.problems[0].message,
  );
});

Deno.test("money check follows every Stripe page for charges, refunds and undelivered events", async () => {
  const paymentIntents = [uniq("pi_page"), uniq("pi_page")];
  const allCharges = [charge(paymentIntents[0], 1500), charge(paymentIntents[1], 2000)];
  const allEvents = [
    { id: uniq("evt_page"), type: "checkout.session.completed", created: now() - 600 },
    { id: uniq("evt_page"), type: "invoice.paid", created: now() - 300 },
  ];
  const chargeCursors: (string | undefined)[] = [];
  const eventCursors: (string | undefined)[] = [];
  Object.assign(allCharges[1], { amount_refunded: 2000 });
  const allRefunds = [{ id: uniq("re_page"), amount: 700, status: "succeeded" }, {
    id: uniq("re_page"),
    amount: 1300,
    status: "succeeded",
  }];
  const refundCalls: (string | undefined)[][] = [];
  const stripe = {
    refunds: {
      list: async ({ charge, starting_after }: { charge?: string; starting_after?: string }) => {
        refundCalls.push([charge, starting_after]);
        const index = starting_after ? allRefunds.findIndex((r) => r.id === starting_after) + 1 : 0;
        return { data: allRefunds.slice(index, index + 1), has_more: index + 1 < allRefunds.length };
      },
    },
    charges: {
      list: async ({ starting_after }: { starting_after?: string }) => {
        chargeCursors.push(starting_after);
        const index = starting_after ? allCharges.findIndex((c) => c.id === starting_after) + 1 : 0;
        return { data: allCharges.slice(index, index + 1), has_more: index + 1 < allCharges.length };
      },
    },
    events: {
      list: async ({ starting_after }: { starting_after?: string }) => {
        eventCursors.push(starting_after);
        const index = starting_after ? allEvents.findIndex((e) => e.id === starting_after) + 1 : 0;
        return {
          data: allEvents.slice(index, index + 1).map((e) => ({ ...e, undelivered: true })),
          has_more: index + 1 < allEvents.length,
        };
      },
    },
  };
  let recorded: Record<string, unknown> = {};
  await moneyCheck(
    {
      // deno-lint-ignore no-explicit-any
      stripe: stripe as any,
      rpc: async <T>(_fn: string, args: Record<string, unknown>) => {
        recorded = args;
        return {} as T;
      },
    },
    3,
    null,
  );

  assertEquals(chargeCursors, [undefined, allCharges[0].id]);
  assertEquals(eventCursors, [undefined, allEvents[0].id]);
  // Only the charge with something refunded is looked up.
  assertEquals(refundCalls, [[allCharges[1].id, undefined], [allCharges[1].id, allRefunds[0].id]]);
  assertEquals((recorded.p_charges as { refunded: number }[]).map((c) => c.refunded), [0, 2000]);
  assertEquals((recorded.p_charges as { payment_intent: string }[]).map((c) => c.payment_intent), paymentIntents);
  assertEquals((recorded.p_undelivered as { id: string }[]).map((e) => e.id), allEvents.map((e) => e.id));
});

Deno.test(
  "coach_problems lists the latest check, stuck holds and waiting emails; players can't read it",
  opts,
  async () => {
    const stripe = new FakeStripe();
    stripe.chargeList.push(charge(uniq("pi_unknown"), 1500));
    await check(stripe);
    const [pr] = await sql`insert into public.practices (title, starts_at, ends_at, fee_cents)
                         values ('MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 1500) returning id`;
    await sql`insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
            values (${pr.id}, ${payer}, 'field', 'pending', 1500, now() - interval '1 hour')`;
    await sql`insert into public.email_outbox (user_id, to_email, kind, subject, body, created_at)
            values (${payer}, 'p@example.test', 'promoted', 'A spot opened', 'Claim it', now() - interval '2 hours')`;
    const problems = await asCoach(async (tx) =>
      (await tx`select public.coach_problems() as p`)[0].p as { kind: string; level: string }[]
    );
    const got = problems.map((p) => `${p.level}:${p.kind}`);
    for (const want of ["bad:missing_in_app", "bad:stuck_holds", "warn:emails_waiting"]) {
      assert(
        got.includes(want),
        got.join(", "),
      );
    }
    const refused = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${payer}, true)`;
      await tx`select public.coach_problems()`;
      return "allowed";
    }).catch((e) => String(e.message));
    assertEquals(refused, "Coaches only.");
  },
);

Deno.test("close database", opts, async () => {
  await sql.end();
});
