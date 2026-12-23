// Buying the bootcamp pack (supabase/functions/_shared/pack.ts, 031_bootcamp_pack.sql), against a real local Postgres
// with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  packCheckout,
  packRefund,
  PackRefundOpen,
  reconcileExpiredPackCheckout,
} from "../../supabase/functions/_shared/pack.ts";
import { coachRefund, recordRefundFailed } from "../../supabase/functions/_shared/refund_core.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import {
  bootcamp,
  checkoutSession,
  claim,
  cryptoProvider,
  event,
  FakeStripe,
  freshDatabase,
  openTransaction,
  player,
  rpcFor,
  seededShuffle,
  someoneWaits,
  type Sql,
  uniq,
  WEBHOOK_SECRET,
} from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_pack");
await bootcamp(sql);
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const base = "https://signup.example.test";

function deps(stripe: FakeStripe) {
  // deno-lint-ignore no-explicit-any
  return { rpc, stripe: stripe as any, customer: async () => "cus_pack" };
}
const who = async (first: string) => ({ id: await player(sql, first), email: `${first.toLowerCase()}@example.test` });

Deno.test(
  "with no credit, the pack opens Checkout for its price; asking again reuses the same Checkout",
  opts,
  async () => {
    const stripe = new FakeStripe();
    await sql`update public.settings set pack_bootcamp = 'Spring 2027'`;
    const p = await who("Penny");
    const r = await packCheckout(deps(stripe), p, base);
    assert(r.url?.startsWith("https://checkout.stripe.com/"), JSON.stringify(r));
    assertEquals(stripe.sessionsMade.length, 1);
    const made = stripe.sessionsMade[0] as {
      mode: string;
      customer: string;
      metadata: Record<string, string>;
      payment_method_types: string[];
      line_items: { price_data: { unit_amount: number; product_data: { name: string } } }[];
      success_url: string;
    };
    const [pp] =
      await sql`select id, stripe_session_id, amount_cents from public.pack_purchases where user_id = ${p.id}`;
    assertEquals([made.mode, made.customer, made.metadata.kind, made.metadata.purchase_id, made.metadata.user_id], [
      "payment",
      "cus_pack",
      "pack",
      pp.id,
      p.id,
    ]);
    assertEquals([made.line_items[0].price_data.unit_amount, made.payment_method_types], [6500, ["card"]]);
    assertEquals(
      made.line_items[0].price_data.product_data.name,
      "SF Tsunami bootcamp pack for Spring 2027: 4 sessions, never expires",
    );
    assertEquals(made.success_url, base + "/?pack={CHECKOUT_SESSION_ID}#account");
    assert(pp.stripe_session_id, "the session is kept on the purchase");
    const again = await packCheckout(deps(stripe), p, base);
    assertEquals([again.url, again.reused, stripe.sessionsMade.length], [r.url, true, 1]);
  },
);

Deno.test(
  "two pack checkout requests share one Stripe session and a completed session blocks another",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await who("TwoTabs");
    const [a, b] = await Promise.all([packCheckout(deps(stripe), p, base), packCheckout(deps(stripe), p, base)]);
    assert(a.url);
    assertEquals(b.url, a.url);
    assertEquals(stripe.sessionsMade.length, 1);
    const [purchase] = await sql`select stripe_session_id from public.pack_purchases where user_id = ${p.id}`;
    const session = await stripe.checkout.sessions.retrieve(purchase.stripe_session_id);
    session.status = "complete";
    const retry = await packCheckout(deps(stripe), p, base);
    assert(retry.problem?.includes("already completed"));
    assertEquals(stripe.sessionsMade.length, 1);
  },
);

Deno.test(
  "an expired pack hold expires its old Checkout before returning credit or opening a replacement",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await who("Pack Reconcile Expired");
    await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 2000, 'added', 'test')`;
    const first = await packCheckout(deps(stripe), p, base);
    assert(first.url);
    const [old] = await sql`select id, stripe_session_id from public.pack_purchases where user_id=${p.id}`;
    const oldSession = await stripe.checkout.sessions.retrieve(old.stripe_session_id);
    await sql`update public.pack_purchases set hold_expires_at=now()-interval '1 minute' where id=${old.id}`;
    await sql`select public.expire_holds()`;
    const waiting = await sql`select status, credit_cents from public.pack_purchases where id=${old.id}`;
    assertEquals(
      [waiting[0].status, waiting[0].credit_cents],
      ["pending", 2000],
      "the expiry job must not release credit while Checkout is unresolved",
    );
    const [reservedBalance] = await sql`select public.account_balance(${p.id}) as balance`;
    assertEquals(reservedBalance.balance, 0);

    const replacement = await packCheckout(deps(stripe), p, base);
    assert(replacement.url);
    assertEquals(oldSession.status, "expired");
    assertEquals(stripe.sessionsMade.length, 2);
    const purchases =
      await sql`select status, credit_cents, stripe_session_id, checkout_reconciled_at from public.pack_purchases
                              where user_id=${p.id} order by created_at`;
    assertEquals(purchases.map((row) => [row.status, row.credit_cents]), [["cancelled", 0], ["pending", 2000]]);
    assertEquals(
      [purchases[0].stripe_session_id, Boolean(purchases[0].checkout_reconciled_at)],
      [oldSession.id, true],
      "the expired Checkout remains linked for audit",
    );
    const [replacementBalance] = await sql`select public.account_balance(${p.id}) as balance`;
    assertEquals(replacementBalance.balance, 0, "credit is returned then reserved exactly once by the replacement");
  },
);

Deno.test("a completed expired pack Checkout remains unresolved until its payment is recorded", opts, async () => {
  const stripe = new FakeStripe();
  const p = await who("Pack Reconcile Paid");
  const first = await packCheckout(deps(stripe), p, base);
  assert(first.url);
  const [purchase] = await sql`select id, stripe_session_id from public.pack_purchases where user_id=${p.id}`;
  const completed = await stripe.checkout.sessions.retrieve(purchase.stripe_session_id);
  completed.status = "complete";
  completed.payment_status = "paid";
  await sql`update public.pack_purchases set hold_expires_at=now()-interval '1 minute' where id=${purchase.id}`;
  await sql`select public.expire_holds()`;

  const result = await packCheckout(deps(stripe), p, base);
  assert(result.problem?.includes("completed"));
  assertEquals(stripe.sessionsMade.length, 1);
  const rows = await sql`select status, stripe_session_id from public.pack_purchases where user_id=${p.id}`;
  assertEquals([rows[0].status, rows[0].stripe_session_id], ["pending", purchase.stripe_session_id]);
});

Deno.test(
  "a Stripe validation rejection and empty session search do not prove an expired pack Checkout was never created",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await who("Pack Reconcile Uncertain");
    const [{ start_pack_purchase: started }] = await sql`select public.start_pack_purchase(${p.id})`;
    const [reservation] = await sql`
    select public.reserve_booking_checkout('pack', ${started.id},
      '{"customer":"cus_pack","line_items":[{"price_data":{"unit_amount":6500}}]}') as value`;
    const reservationId = reservation.value.id;
    await sql`update public.pack_purchases set hold_expires_at=now()-interval '1 minute' where id=${started.id}`;
    stripe.checkout.sessions.create = async () => {
      throw Object.assign(new Error("Expiry is no longer valid"), {
        type: "StripeInvalidRequestError",
        statusCode: 400,
        param: "expires_at",
      });
    };

    const result = await packCheckout(deps(stripe), p, base);
    assert(result.problem?.includes("Contact the club before paying again"));
    const [row] = await sql`select status from public.pack_purchases where id=${started.id}`;
    const [saved] =
      await sql`select id from public.booking_checkout_reservations where kind='pack' and booking_id=${started.id}`;
    assertEquals([row.status, saved.id, stripe.sessionsMade.length], ["pending", reservationId, 0]);
    const [purchaseCount] = await sql`select count(*)::int as count from public.pack_purchases where user_id=${p.id}`;
    assertEquals(purchaseCount.count, 1);

    const admin = await who("Pack Review Admin");
    await sql`update public.profiles set role='admin' where id=${admin.id}`;
    await sql`update public.booking_checkout_reservations set created_at=now()-interval '26 hours', params=null where id=${reservationId}`;
    const review = { actor: admin.id, reservationId, stripeCase: "case_123456" };
    const absent = await reconcileExpiredPackCheckout(deps(stripe), started.id, { actor: admin.id });
    assert(absent?.problem.includes("Keep the hold"));

    const list = stripe.checkout.sessions.list;
    stripe.checkout.sessions.list = async () => {
      throw new Error("Stripe unavailable");
    };
    await assertRejects(
      () => reconcileExpiredPackCheckout(deps(stripe), started.id, review),
      Error,
      "Stripe unavailable",
    );
    const [pending] = await sql`select status from public.pack_purchases where id=${started.id}`;
    assertEquals(pending.status, "pending");

    stripe.checkout.sessions.list = list;
    const resolved = await reconcileExpiredPackCheckout(deps(stripe), started.id, review);
    assertEquals(resolved, null);
    const [audit] =
      await sql`select details from public.activity_log where actor=${admin.id} and action='pack_checkout_reconciled'`;
    assertEquals(audit.details.stripe_case, review.stripeCase);

    const intent = "pi_pack_review_late";
    stripe.amounts.set(intent, 6500);
    const session = {
      ...checkoutSession(started.id, p.id, intent, 6500),
      metadata: { kind: "pack", purchase_id: started.id, user_id: p.id },
    };
    const handle = makeWebhookHandler({
      stripe: stripe.asStripe(),
      rpc,
      webhookSecret: WEBHOOK_SECRET,
      cryptoProvider,
    });
    for (let delivery = 0; delivery < 2; delivery++) {
      const paid = event("checkout.session.completed", session);
      assertEquals((await handle(await stripe.signedRequest(paid))).status, 200);
    }
    const refunds = await stripe.refunds.list({ payment_intent: intent });
    assertEquals(refunds.data.length, 1);
    const [rejected] =
      await sql`select refund_state from public.rejected_pack_checkouts where payment_intent=${intent}`;
    assertEquals(rejected.refund_state, "succeeded");
    const [original] = await sql`select status, credit_id from public.pack_purchases where id=${started.id}`;
    assertEquals([original.status, original.credit_id], ["cancelled", null]);
  },
);

Deno.test(
  "an original in-flight Checkout creation survives hold expiry and is expired before a replacement",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await who("Pack Reconcile In Flight");
    let markEntered!: () => void;
    let releaseCreate!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const create = stripe.checkout.sessions.create;
    let calls = 0;
    stripe.checkout.sessions.create = async (params, options) => {
      calls++;
      if (calls === 1) {
        markEntered();
        await gate;
      }
      return await create(params, options);
    };

    const originalRequest = packCheckout(deps(stripe), p, base);
    await entered;
    const [old] = await sql`select id from public.pack_purchases where user_id=${p.id}`;
    await sql`update public.pack_purchases set hold_expires_at=now()-interval '1 minute' where id=${old.id}`;
    await sql`select public.expire_holds()`;
    const afterCron = await sql`select status from public.pack_purchases where id=${old.id}`;
    assertEquals(afterCron[0].status, "pending");

    const replacement = await packCheckout(deps(stripe), p, base);
    assert(replacement.url);
    releaseCreate();
    const original = await originalRequest;
    assert(original.problem);
    assertEquals(stripe.sessionsMade.length, 2);
    const sessions = await stripe.checkout.sessions.list({ customer: "cus_pack" });
    const oldSession = sessions.data.find((session) =>
      (session.metadata as { purchase_id?: string }).purchase_id === old.id
    );
    assertEquals(oldSession?.status, "expired");
    const rows = await sql`select status from public.pack_purchases where user_id=${p.id} order by created_at`;
    assertEquals(rows.map((row) => row.status), ["cancelled", "pending"]);
  },
);

Deno.test("a rejected Checkout request can recover at the updated price", opts, async () => {
  const stripe = new FakeStripe();
  const p = await who("Checkout Reprice");
  const create = stripe.checkout.sessions.create;
  let firstKey: string | undefined;
  stripe.checkout.sessions.create = async (params, options) => {
    firstKey ??= options?.idempotencyKey;
    if (options?.idempotencyKey === firstKey) {
      throw Object.assign(new Error("Expiry is too close"), {
        type: "StripeInvalidRequestError",
        statusCode: 400,
        param: "expires_at",
      });
    }
    return await create(params, options);
  };
  // Lose the provider response on the first call, before Stripe can open a session.
  const rejected = stripe.checkout.sessions.create;
  stripe.checkout.sessions.create = (_, options) => {
    firstKey = options?.idempotencyKey;
    return Promise.reject(new Error("Connection lost"));
  };
  await assertRejects(() => packCheckout(deps(stripe), p, base), Error, "Connection lost");
  stripe.checkout.sessions.create = rejected;
  await sql`update public.pack_purchases set price_cents=4500,amount_cents=4500 where user_id=${p.id}`;
  assert((await packCheckout(deps(stripe), p, base)).url);
  const made = stripe.sessionsMade[0] as { line_items: { price_data: { unit_amount: number } }[] };
  assertEquals([stripe.sessionsMade.length, made.line_items[0].price_data.unit_amount], [1, 4500]);
  const [saved] = await sql`select params,session_id from public.booking_checkout_reservations where user_id=${p.id}`;
  assertEquals(saved.params, null);
  assert(saved.session_id);
});

Deno.test(
  "an aged Checkout with an unknown response finds its completed session without creating another",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const p = await who("Checkout Reconcile");
    const original = deps(stripe);
    const lostSave: typeof rpc = (...call) =>
      call[0] === "save_booking_checkout"
        ? Promise.reject(new Error("Connection lost after Stripe accepted Checkout"))
        : rpc(...call);
    await assertRejects(() => packCheckout({ ...original, rpc: lostSave }, p, base), Error, "Connection lost");
    const [session] = (await stripe.checkout.sessions.list({ customer: "cus_pack" })).data;
    session.status = "complete";
    stripe.forgetKeys();
    await sql`update public.booking_checkout_reservations set created_at=now() - interval '25 hours' where user_id=${p.id}`;
    await sql`select public.prune_booking_checkout_requests()`;
    const retry = await packCheckout(original, p, base);
    assert(retry.problem?.includes("already completed"));
    assertEquals(stripe.sessionsMade.length, 1);
    const [saved] = await sql`select session_id from public.booking_checkout_reservations where user_id=${p.id}`;
    assertEquals(saved.session_id, session.id);
  },
);

Deno.test("account credit that covers the pack buys it with no Checkout", opts, async () => {
  const stripe = new FakeStripe();
  const p = await who("Carl");
  await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 6500, 'added', 'test')`;
  const r = await packCheckout(deps(stripe), p, base);
  assertEquals([r.paid, r.url, stripe.sessionsMade.length], [true, undefined, 0]);
  const [c] = await sql`select granted, kinds from public.credits where user_id = ${p.id} and source = 'pack'`;
  assertEquals([c.granted, c.kinds], [4, ["bootcamp"]]);
});

Deno.test("partial credit lowers the Checkout amount", opts, async () => {
  const stripe = new FakeStripe();
  const p = await who("Pat");
  await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 2000, 'added', 'test')`;
  await packCheckout(deps(stripe), p, base);
  const made = stripe.sessionsMade[0] as { line_items: { price_data: { unit_amount: number } }[] };
  assertEquals(made.line_items[0].price_data.unit_amount, 4500);
});

Deno.test("someone who already has this bootcamp's pack is told why, and no Checkout opens", opts, async () => {
  const stripe = new FakeStripe();
  await sql`update public.settings set pack_bootcamp = 'Spring 2027'`;
  const p = await who("Hank");
  await sql`insert into public.pack_purchases (user_id, bootcamp, price_cents, amount_cents, status, paid_at)
            values (${p.id}, 'Spring 2027', 6500, 6500, 'paid', now())`;
  const r = await packCheckout(deps(stripe), p, base);
  assertEquals(r.problem, "You already have the pack for Spring 2027. It is one per person per bootcamp.");
  assertEquals(stripe.sessionsMade.length, 0);
});

// A paid pack with one of its 4 sessions booked, bought by card (or all with account credit when credit is given).
async function paidPack(first: string, opt: { credit?: number; sessionsUsed?: number } = {}) {
  const p = await who(first);
  if (opt.credit) {
    await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, ${opt.credit}, 'added', 'test')`;
  }
  const [{ start_pack_purchase: started }] = await sql`select public.start_pack_purchase(${p.id})`;
  assertEquals(started.problem, null);
  const intent = `pi_${first.toLowerCase()}`;
  if (started.status !== "paid") {
    await sql`select public.complete_pack_purchase(${started.id}, ${intent}, ${
      "cs_" + first
    }, ${started.amount_cents}, null)`;
  }
  const [pp] = await sql`select id, credit_id from public.pack_purchases where id = ${started.id}`;
  for (let i = 0; i < (opt.sessionsUsed ?? 1); i++) {
    const practiceId = await bootcamp(sql);
    await sql`insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
              values (${practiceId}, ${p.id}, 'field', 'confirmed', 'credit', ${pp.credit_id})`;
  }
  return { player: p, purchase: pp.id as string, credit: pp.credit_id as string, intent };
}
async function anAdmin(first: string) {
  const id = await player(sql, first);
  await sql`update public.profiles set role = 'admin' where id = ${id}`;
  return id;
}

Deno.test("refunding a pack sends the unused share to the card and takes those sessions back", opts, async () => {
  const stripe = new FakeStripe();
  const admin = await anAdmin("Ada");
  const k = await paidPack("Rita");
  stripe.amounts.set(k.intent, 6500);
  // deno-lint-ignore no-explicit-any
  const r = await packRefund({ rpc, stripe: stripe as any }, { purchaseId: k.purchase, actor: admin });
  assertEquals([r.card_cents, r.credit_cents, r.sessions], [4875, 0, 3]);
  assertEquals(stripe.refundsMade.length, 1);
  const made = stripe.refundsMade[0];
  assertEquals([made.params.payment_intent, made.params.amount], [k.intent, 4875]);
  assert(made.idempotencyKey?.startsWith(`pack-refund-${k.purchase}-`), made.idempotencyKey);
  const [c] = await sql`select granted from public.credits where id = ${k.credit}`;
  const [pp] = await sql`select status from public.pack_purchases where id = ${k.purchase}`;
  assertEquals([c.granted, pp.status], [1, "refunded"]);
});

Deno.test(
  "if recording fails after Stripe refunded, a retry gets that same refund back and finishes",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Abe");
    const k = await paidPack("Rory");
    stripe.amounts.set(k.intent, 6500);
    let failed = false;
    const flaky: typeof rpc = async (...call) => {
      if (call[0] === "record_pack_refund" && !failed) {
        failed = true;
        throw new Error("record_pack_refund: connection lost");
      }
      return await rpc(...call);
    };
    // deno-lint-ignore no-explicit-any
    const d = { rpc: flaky, stripe: stripe as any };
    let err = "";
    await packRefund(d, { purchaseId: k.purchase, actor: admin }).catch((e: unknown) => {
      err = (e as Error).message;
    });
    assert(err.includes("connection lost"), err);
    // Stripe's refund notice reaches the webhook first and records the refund.
    assertEquals(stripe.refundsMade.length, 1);
    const [re] = (await stripe.refunds.list({ payment_intent: k.intent })).data;
    await sql`select public.record_refund_for_intent(${k.intent}, ${re.id}, 4875)`;
    const r = await packRefund(d, { purchaseId: k.purchase, actor: admin });
    assertEquals([r.card_cents, r.sessions], [4875, 3]);
    const keys = new Set(stripe.refundsMade.map((x) => x.idempotencyKey));
    assertEquals(keys.size, 1, "every attempt used the same key, so Stripe refunded once");
    const rows = await sql`select amount_cents from public.payments where kind = 'refund' and refund_for = ${k.intent}`;
    assertEquals(rows.map((x) => x.amount_cents), [-4875]);
  },
);

Deno.test(
  "a pack paid with account credit is refunded to account credit, with nothing sent to Stripe",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Al");
    const k = await paidPack("Cora", { credit: 6500 });
    // deno-lint-ignore no-explicit-any
    const r = await packRefund({ rpc, stripe: stripe as any }, { purchaseId: k.purchase, actor: admin });
    assertEquals([r.card_cents, r.credit_cents, r.sessions, stripe.refundsMade.length], [0, 4875, 3, 0]);
    const [{ account_balance: bal }] = await sql`select public.account_balance(${k.player.id})`;
    assertEquals(bal, 4875);
  },
);

const planOf = async (id: string) =>
  (await sql`select status, refund_plan_sessions as held from public.pack_purchases where id = ${id}`)[0] as {
    status: string;
    held: number | null;
  };

Deno.test(
  "a pending card refund keeps its reservation and a later retry records it without another Stripe refund",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Ami");
    const pack = await paidPack("Fin");
    stripe.amounts.set(pack.intent, 6500);
    const create = stripe.refunds.create;
    stripe.refunds.create = async (params, options) =>
      Object.assign(await create(params, options), { status: "pending" });

    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      PackRefundOpen,
      "still processing",
    );
    assertEquals(await planOf(pack.purchase), { status: "paid", held: 3 });
    const [refund] = (await stripe.refunds.list({ payment_intent: pack.intent })).data;
    refund.status = "succeeded";
    const completed = await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    assertEquals([completed.card_cents, completed.sessions, stripe.refundsMade.length], [4875, 3, 1]);
  },
);

Deno.test(
  "a card refund that fails after Stripe's notice was recorded lets the sessions go, and a new one gives the full share",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Ada");
    const pack = await paidPack("Fay");
    stripe.amounts.set(pack.intent, 6500);
    const create = stripe.refunds.create;
    stripe.refunds.create = async (params, options) =>
      Object.assign(await create(params, options), { status: "pending" });
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      PackRefundOpen,
      "still processing",
    );
    const [refund] = (await stripe.refunds.list({ payment_intent: pack.intent })).data;
    await sql`select public.record_refund_for_intent(${pack.intent}, ${refund.id}, 4875)`;

    refund.status = "failed";
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      PackRefundOpen,
      "did not complete",
    );
    assertEquals(await planOf(pack.purchase), { status: "paid", held: null });
    stripe.refunds.create = create;
    const again = await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    assertEquals([again.card_cents, again.sessions, stripe.refundsMade.length], [4875, 3, 2]);
    const rows =
      await sql`select amount_cents from public.payments where kind = 'refund' and refund_for = ${pack.intent} order by receipt_no`;
    assertEquals(rows.map((x) => x.amount_cents), [-4875, 4875, -4875]);
    // Stripe's event about the first refund comes only now. Nothing is owed any more, so it must not look as if it
    // were.
    await recordRefundFailed(rpc, refund as never);
    assertEquals(await owedFor(pack.purchase), 0);
  },
);

Deno.test("generated pack refund sequences conserve mixed payment and session credits", opts, async () => {
  const seed = 0x5041434b;
  const scenarios: {
    credit: number;
    sessionsUsed: number;
    failureFirst: boolean;
    successNoticeFirst: boolean;
  }[] = [];
  for (const credit of [0, 1, 2000, 2001]) {
    for (const sessionsUsed of [1, 2, 3]) {
      for (const failureFirst of [true, false]) {
        for (const successNoticeFirst of [true, false]) {
          scenarios.push({ credit, sessionsUsed, failureFirst, successNoticeFirst });
        }
      }
    }
  }
  assertEquals(scenarios.length, 48, `seed ${seed}; generated pack refund cases`);

  for (const scenario of seededShuffle(scenarios, seed)) {
    const trace = `seed ${seed}; ${JSON.stringify(scenario)}`;
    const stripe = new FakeStripe();
    const admin = await anAdmin("Pack Sequence Admin");
    const first = [
      "PackSequence",
      scenario.credit,
      scenario.sessionsUsed,
      scenario.failureFirst ? "F" : "R",
      scenario.successNoticeFirst ? "S" : "N",
    ].join("");
    const pack = await paidPack(first, scenario);
    const [payment] =
      await sql`select amount_cents, credit_cents from public.pack_purchases where id = ${pack.purchase}`;
    const cardPaid = payment.amount_cents as number;
    const creditPaid = payment.credit_cents as number;
    const unused = 4 - scenario.sessionsUsed;
    const expectedCredit = Math.round(creditPaid * unused / 4);
    const expectedCard = Math.round((cardPaid + creditPaid) * unused / 4) - expectedCredit;
    assertEquals(cardPaid + creditPaid, 6500, trace);
    stripe.amounts.set(pack.intent, cardPaid);

    const create = stripe.refunds.create;
    stripe.refunds.create = async (params, options) =>
      Object.assign(await create(params, options), { status: "pending" });
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      PackRefundOpen,
      "still processing",
    );
    const [firstRefund] = (await stripe.refunds.list({ payment_intent: pack.intent })).data;
    firstRefund.status = "failed";
    const firstFailure = stripe.refundFails(pack.intent);
    stripe.refunds.create = create;

    const handle = makeWebhookHandler({
      stripe: stripe.asStripe(),
      rpc,
      webhookSecret: WEBHOOK_SECRET,
      cryptoProvider,
    });
    const send = async (e: Record<string, unknown>) => (await handle(await stripe.signedRequest(e))).status;
    if (scenario.failureFirst) {
      assertEquals(await send(firstFailure), 200, trace);
    } else {
      await assertRejects(
        () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
        PackRefundOpen,
        "did not complete",
      );
      assertEquals(await send(firstFailure), 200, trace);
    }

    const completed = await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    assertEquals(
      [completed.card_cents, completed.credit_cents, completed.sessions],
      [expectedCard, expectedCredit, unused],
      trace,
    );
    const newSuccess = event("charge.refunded", {
      id: uniq("ch_pack_sequence"),
      object: "charge",
      payment_intent: pack.intent,
    });
    const replayFailure = () => send(firstFailure);
    const replaySuccess = () => send(newSuccess);
    const notices = scenario.successNoticeFirst
      ? [replaySuccess, replayFailure, replaySuccess, replayFailure]
      : [replayFailure, replaySuccess, replayFailure, replaySuccess];
    for (const notice of notices) assertEquals(await notice(), 200, trace);

    const [purchase] = await sql`select status, refunded_sessions, refund_cents, refund_credit_cents
      from public.pack_purchases where id = ${pack.purchase}`;
    assertEquals(
      [purchase.status, purchase.refunded_sessions, purchase.refund_cents, purchase.refund_credit_cents],
      ["refunded", unused, expectedCard, expectedCredit],
      trace,
    );
    const [credit] = await sql`select granted from public.credits where id = ${pack.credit}`;
    const [used] = await sql`select count(*)::int as n from public.signups where credit_id = ${pack.credit}`;
    assertEquals([credit.granted, used.n], [scenario.sessionsUsed, scenario.sessionsUsed], trace);
    assertEquals(
      (await sql`select public.account_balance(${pack.player.id}) as balance`)[0].balance,
      expectedCredit,
      trace,
    );
    assertEquals(stripe.refundedSoFar(pack.intent), expectedCard, trace);
    assertEquals(stripe.refundsMade.length, 2, trace);
    const [ledger] = await sql`select count(*)::int as count, sum(amount_cents)::int as net from public.payments
      where kind = 'refund' and refund_for = ${pack.intent}`;
    assertEquals([ledger.count, ledger.net], [3, -expectedCard], trace);
    assertEquals(
      (await sql`select count(*)::int as n from public.refund_failures
      where payment_intent = ${pack.intent}`)[0].n,
      1,
      trace,
    );
    assertEquals(expectedCard + expectedCredit + 6500 * scenario.sessionsUsed / 4, 6500, trace);
  }
});

// What an admin may still give back for a pack whose card refund failed.
const owedFor = async (purchase: string) =>
  (await sql`select public.refund_failed_left(p.id) as n from public.payments p join public.pack_purchases pp on pp.payment_intent = p.stripe_id
             where pp.id = ${purchase}`)[0].n as number;

Deno.test(
  "a finished pack refund that fails later leaves its card share to give back, and only once",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Ash");
    const pack = await paidPack("Lena");
    stripe.amounts.set(pack.intent, 6500);
    await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    const handle = makeWebhookHandler({
      stripe: stripe.asStripe(),
      rpc,
      webhookSecret: WEBHOOK_SECRET,
      cryptoProvider,
    });
    const failed = stripe.refundFails(pack.intent);
    assertEquals((await handle(await stripe.signedRequest(failed))).status, 200);
    assertEquals((await handle(await stripe.signedRequest(failed))).status, 200);
    assertEquals([(await planOf(pack.purchase)).status, await owedFor(pack.purchase)], ["refunded", 4875]);
    // Refunding the pack again is refused (its sessions are gone), so the admin refunds the amount.
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      Error,
      "already refunded",
    );
    const [pay] = await sql`select id from public.payments where stripe_id = ${pack.intent}`;
    const again = await coachRefund(deps(stripe), {
      paymentId: pay.id,
      amount: 4875,
      requestId: "req-pack-again",
      actor: admin,
    });
    assertEquals([again.amount, await owedFor(pack.purchase)], [4875, 0]);
    await assertRejects(
      () => coachRefund(deps(stripe), { paymentId: pay.id, amount: 100, requestId: "req-pack-more", actor: admin }),
      Error,
      "its own Refund",
    );
  },
);

Deno.test(
  "when Stripe refuses the refund the next try is a new request, since Stripe would repeat the refusal",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Ava");
    const pack = await paidPack("Rue");
    stripe.amounts.set(pack.intent, 6500);
    stripe.refuseRefunds = 1;
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      Error,
      "Insufficient funds",
    );
    assertEquals(await planOf(pack.purchase), { status: "paid", held: null });
    const r = await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    assertEquals([r.card_cents, r.sessions, new Set(stripe.refundsMade.map((x) => x.idempotencyKey)).size], [
      4875,
      3,
      2,
    ]);
  },
);

Deno.test(
  "with no answer from Stripe the reservation stays, and a retry days later still refunds once",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const admin = await anAdmin("Amy");
    const pack = await paidPack("Lou");
    stripe.amounts.set(pack.intent, 6500);
    // Stripe makes the refund, but its reply never arrives.
    const create = stripe.refunds.create;
    stripe.refunds.create = async (params, options) => {
      await create(params, options);
      throw Object.assign(new Error("connection reset"), { type: "StripeConnectionError" });
    };
    await assertRejects(
      () => packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin }),
      Error,
      "connection reset",
    );
    assertEquals(await planOf(pack.purchase), { status: "paid", held: 3 });
    stripe.refunds.create = create;
    stripe.forgetKeys();
    const r = await packRefund(deps(stripe), { purchaseId: pack.purchase, actor: admin });
    assertEquals([r.card_cents, r.sessions, stripe.refundedSoFar(pack.intent)], [4875, 3, 4875]);
  },
);

Deno.test("a refund waits for a booking in progress, and leaves the session it uses", opts, async () => {
  const admin = await anAdmin("Ana");
  const pack = await paidPack("Wes");
  const camp = await bootcamp(sql);
  const finish = await openTransaction(sql, async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${pack.player.id}, true)`;
    await tx`select public.claim_spot(${camp}, 'field')`;
  });
  const plan = rpc<{ unused: number; card_cents: number }>("pack_refund_plan", {
    p_purchase: pack.purchase,
    p_actor: admin,
  });
  await someoneWaits(sql).finally(finish);
  const { unused, card_cents } = await plan;
  assertEquals([unused, card_cents], [2, 3250]);
});

Deno.test(
  "a booking that picked the pack just before its refund is turned away, not given a refunded session",
  opts,
  async () => {
    const admin = await anAdmin("Ash");
    const pack = await paidPack("Zed");
    const camp = await bootcamp(sql);
    const finish = await openTransaction(sql, (tx) => tx`select public.pack_refund_plan(${pack.purchase}, ${admin})`);
    const booking = claim(sql, pack.player.id, camp).then(() => "booked", (e: Error) => e.message);
    await someoneWaits(sql).finally(finish);
    assertEquals(await booking, "These bootcamp credits are no longer available. Please try booking again.");
    assertEquals((await claim(sql, pack.player.id, camp)).status, "pending", "the next try is a normal unpaid hold");
  },
);

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
