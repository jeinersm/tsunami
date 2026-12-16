// Buying the bootcamp pack (supabase/functions/_shared/pack.ts, 031_bootcamp_pack.sql), against a real local Postgres
// with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { packCheckout } from "../../supabase/functions/_shared/pack.ts";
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

Deno.test({ name: "close database", ...opts, fn: async () => { await sql.end(); } });
