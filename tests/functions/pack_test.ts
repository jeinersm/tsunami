// Buying the bootcamp pack (supabase/functions/_shared/pack.ts, 031_bootcamp_pack.sql), against a real local Postgres
// with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { packCheckout, packRefund } from "../../supabase/functions/_shared/pack.ts";
import { FakeStripe, freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_pack");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const base = "https://signup.example.test";

function deps(stripe: FakeStripe) {
  // deno-lint-ignore no-explicit-any
  return { rpc, stripe: stripe as any, customer: async () => "cus_pack" };
}
const who = async (first: string) => ({ id: await player(sql, first), email: `${first.toLowerCase()}@example.test` });

Deno.test("with no credit, the pack opens Checkout for its price; asking again reuses the same Checkout", opts, async () => {
  const stripe = new FakeStripe();
  await sql`update public.settings set pack_bootcamp = 'Spring 2027'`;
  const p = await who("Penny");
  const r = await packCheckout(deps(stripe), p, base);
  assert(r.url?.startsWith("https://checkout.stripe.com/"), JSON.stringify(r));
  assertEquals(stripe.sessionsMade.length, 1);
  const made = stripe.sessionsMade[0] as {
    mode: string; customer: string; metadata: Record<string, string>; payment_method_types: string[];
    line_items: { price_data: { unit_amount: number; product_data: { name: string } } }[]; success_url: string;
  };
  const [pp] = await sql`select id, stripe_session_id, amount_cents from public.pack_purchases where user_id = ${p.id}`;
  assertEquals([made.mode, made.customer, made.metadata.kind, made.metadata.purchase_id, made.metadata.user_id],
    ["payment", "cus_pack", "pack", pp.id, p.id]);
  assertEquals([made.line_items[0].price_data.unit_amount, made.payment_method_types], [6500, ["card"]]);
  assertEquals(made.line_items[0].price_data.product_data.name,
    "SF Tsunami bootcamp pack for Spring 2027: 4 sessions, never expires");
  assert(made.success_url.startsWith(base + "/"));
  assert(pp.stripe_session_id, "the session is kept on the purchase");
  const again = await packCheckout(deps(stripe), p, base);
  assertEquals([again.url, again.reused, stripe.sessionsMade.length], [r.url, true, 1]);
});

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
async function paidPack(first: string, opt: { credit?: number } = {}) {
  const p = await who(first);
  if (opt.credit) await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, ${opt.credit}, 'added', 'test')`;
  const [{ start_pack_purchase: started }] = await sql`select public.start_pack_purchase(${p.id})`;
  const intent = `pi_${first.toLowerCase()}`;
  if (started.status !== "paid") {
    await sql`select public.complete_pack_purchase(${started.id}, ${intent}, ${"cs_" + first}, ${started.amount_cents}, null)`;
  }
  const [pp] = await sql`select id, credit_id from public.pack_purchases where id = ${started.id}`;
  const [pr] = await sql`insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap)
    values ('bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours', 3000, 10, 0)
    returning id`;
  await sql`insert into public.signups (practice_id, user_id, role, status, paid_via, credit_id)
            values (${pr.id}, ${p.id}, 'field', 'confirmed', 'credit', ${pp.credit_id})`;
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

Deno.test("if recording fails after Stripe refunded, a retry gets that same refund back and finishes", opts, async () => {
  const stripe = new FakeStripe();
  const admin = await anAdmin("Abe");
  const k = await paidPack("Rory");
  stripe.amounts.set(k.intent, 6500);
  let failed = false;
  const flaky = (async (name: string, args: Record<string, unknown>) => {
    if (name === "record_pack_refund" && !failed) { failed = true; throw new Error("record_pack_refund: connection lost"); }
    return await rpc(name, args);
  }) as typeof rpc;
  // deno-lint-ignore no-explicit-any
  const d = { rpc: flaky, stripe: stripe as any };
  let err = "";
  await packRefund(d, { purchaseId: k.purchase, actor: admin }).catch((e: unknown) => { err = (e as Error).message; });
  assert(err.includes("connection lost"), err);
  // Stripe's refund notice reaches the webhook first and records the refund.
  assertEquals(stripe.refundsMade.length, 1);
  const re = await stripe.refunds.create({ payment_intent: k.intent, amount: 4875 }, { idempotencyKey: stripe.refundsMade[0].idempotencyKey });
  await sql`select public.record_refund_for_intent(${k.intent}, ${re.id}, 4875)`;
  const r = await packRefund(d, { purchaseId: k.purchase, actor: admin });
  assertEquals([r.card_cents, r.sessions], [4875, 3]);
  const keys = new Set(stripe.refundsMade.map((x) => x.idempotencyKey));
  assertEquals(keys.size, 1, "every attempt used the same key, so Stripe refunded once");
  const rows = await sql`select amount_cents from public.payments where kind = 'refund' and refund_for = ${k.intent}`;
  assertEquals(rows.map((x) => x.amount_cents), [-4875]);
});

Deno.test("a pack paid with account credit is refunded to account credit, with nothing sent to Stripe", opts, async () => {
  const stripe = new FakeStripe();
  const admin = await anAdmin("Al");
  const k = await paidPack("Cora", { credit: 6500 });
  // deno-lint-ignore no-explicit-any
  const r = await packRefund({ rpc, stripe: stripe as any }, { purchaseId: k.purchase, actor: admin });
  assertEquals([r.card_cents, r.credit_cents, r.sessions, stripe.refundsMade.length], [0, 4875, 3, 0]);
  const [{ account_balance: bal }] = await sql`select public.account_balance(${k.player.id})`;
  assertEquals(bal, 4875);
});

Deno.test({ name: "close database", ...opts, fn: async () => { await sql.end(); } });
