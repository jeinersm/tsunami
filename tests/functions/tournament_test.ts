// Paying for a tournament spot (supabase/functions/_shared/tournament.ts, 20261228150000_tournament_payments.sql),
// against a real local Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { settleTournaments, tournamentCheckout } from "../../supabase/functions/_shared/tournament.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import {
  cryptoProvider,
  event,
  FakeStripe,
  freshDatabase,
  player,
  rpcFor,
  type Sql,
  uniq,
  WEBHOOK_SECRET,
} from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_tournament");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const base = "https://signup.example.test";

async function tournament() {
  const [t] = await sql`insert into public.tournaments
      (name, starts_on, ends_on, price_cents, response_due_on, payment_due_on, refund_until, field_cap, goalie_cap)
    select 'Bay Open', d + 30, d + 31, 6000, d + 5, d + 10, d + 15, 1, 0 from (select public.pacific_today() as d) x
    returning id`;
  return t.id as string;
}
const answer = (id: string, user: string, what: string) =>
  sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;
    await tx`select public.answer_tournament(${id}, ${what}, ${what === "in" ? "field" : null})`;
  });
const checkout = (stripe: FakeStripe, user: string, id: string) =>
  tournamentCheckout(
    // deno-lint-ignore no-explicit-any
    { rpc, stripe: stripe as any, customer: async () => "cus_tournament" },
    { id: user, email: "player@example.test" },
    id,
    base,
  );
async function pay(stripe: FakeStripe, user: string) {
  const [tp] = await sql`select id, stripe_session_id, amount_cents from public.tournament_payments
    where user_id = ${user} order by created_at desc limit 1`;
  const intent = uniq("pi_tournament");
  stripe.amounts.set(intent, tp.amount_cents);
  const paid = event("checkout.session.completed", {
    id: tp.stripe_session_id,
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    client_reference_id: tp.id,
    metadata: { kind: "tournament", tournament_payment_id: tp.id, user_id: user },
    payment_intent: intent,
    amount_total: tp.amount_cents,
    customer: "cus_tournament",
  });
  const handle = makeWebhookHandler({
    stripe: stripe.asStripe(),
    rpc,
    webhookSecret: WEBHOOK_SECRET,
    cryptoProvider,
  });
  // Stripe can deliver an event twice.
  for (let i = 0; i < 2; i++) assertEquals((await handle(await stripe.signedRequest(paid))).status, 200);
  return intent;
}
// deno-lint-ignore no-explicit-any
const settle = (stripe: FakeStripe) => settleTournaments({ rpc, stripe: stripe as any }, 50);
const ledger = async (user: string) =>
  (await sql`select amount_cents from public.payments where user_id = ${user} order by receipt_no`)
    .map((x) => x.amount_cents);

Deno.test(
  "a player with a spot pays the set price once, and one without a spot never reaches Stripe",
  opts,
  async () => {
    const stripe = new FakeStripe(), id = await tournament();
    const [ana, bo] = [await player(sql, "Ana"), await player(sql, "Bo")];
    await answer(id, ana, "in");
    await answer(id, bo, "in"); // waitlist
    assertEquals((await checkout(stripe, bo, id)).problem, "You need a spot on the roster to pay.");
    assertEquals(stripe.sessionsMade.length, 0);

    const opened = await checkout(stripe, ana, id);
    assert(opened.url?.startsWith("https://checkout.stripe.com/"), JSON.stringify(opened));
    // deno-lint-ignore no-explicit-any
    const made = stripe.sessionsMade[0] as any;
    assertEquals(
      [made.line_items[0].price_data.unit_amount, made.payment_method_types, made.metadata.kind, made.success_url],
      [6000, ["card"], "tournament", `${base}/?tournament=${id}#tournaments`],
    );
    assertEquals((await checkout(stripe, ana, id)).reused, true);
    assertEquals(stripe.sessionsMade.length, 1);

    await pay(stripe, ana);
    assertEquals(await ledger(ana), [6000]);
    assertEquals((await checkout(stripe, ana, id)).problem, "You already paid for this tournament.");
    assertEquals(stripe.refundsMade.length, 0);
  },
);

Deno.test("a price change replaces the open Stripe page", opts, async () => {
  const stripe = new FakeStripe(), id = await tournament(), ana = await player(sql, "Ana");
  await answer(id, ana, "in");
  const first = await checkout(stripe, ana, id);
  await sql`update public.tournaments set price_cents = 7500 where id = ${id}`;
  const second = await checkout(stripe, ana, id);
  assert(second.url && second.url !== first.url, JSON.stringify(second));
  const [tp] = await sql`select stripe_session_id from public.tournament_payments where user_id = ${ana}`;
  assertEquals((await stripe.checkout.sessions.retrieve(tp.stripe_session_id)).amount_total, 7500);
});

Deno.test("losing the spot closes the Stripe page, and a payment that got through goes back", opts, async () => {
  const stripe = new FakeStripe(), id = await tournament(), ana = await player(sql, "Ana");
  await answer(id, ana, "in");
  await checkout(stripe, ana, id);
  await answer(id, ana, "out");
  assertEquals((await settle(stripe)).closed, 1);
  const [tp] = await sql`select stripe_session_id from public.tournament_payments where user_id = ${ana}`;
  assertEquals((await stripe.checkout.sessions.retrieve(tp.stripe_session_id)).status, "expired");
  assertEquals((await settle(stripe)).closed, 0);

  await pay(stripe, ana);
  assertEquals(await ledger(ana), [6000, -6000]);
  assertEquals(stripe.refundsMade.length, 1);
});

Deno.test(
  "dropping out by the refund date sends one full refund, through lost replies and refusals",
  opts,
  async () => {
    const stripe = new FakeStripe(), id = await tournament(), ana = await player(sql, "Ana");
    await answer(id, ana, "in");
    await checkout(stripe, ana, id);
    await pay(stripe, ana);
    await answer(id, ana, "out");
    stripe.failRefunds = 1;
    assertEquals((await settle(stripe)).failed, 1);
    stripe.refuseRefunds = 1;
    assertEquals((await settle(stripe)).failed, 1);
    assertEquals((await settle(stripe)).refunded, 1);
    assertEquals(await settle(stripe), { refunded: 0, pending: 0, failed: 0, closed: 0 });
    assertEquals(await ledger(ana), [6000, -6000]);
  },
);

Deno.test(
  "a refund Stripe is still processing is not sent again, and one that fails goes to the coaches",
  opts,
  async () => {
    const stripe = new FakeStripe(), id = await tournament(), ana = await player(sql, "Ana");
    await answer(id, ana, "in");
    await checkout(stripe, ana, id);
    await pay(stripe, ana);
    await answer(id, ana, "out");
    stripe.nextRefundStatus = "pending";
    assertEquals((await settle(stripe)).pending, 1);
    assertEquals((await settle(stripe)).pending, 1);
    assertEquals(stripe.refundsMade.length, 1);

    const bo = await player(sql, "Bo");
    await answer(id, bo, "in");
    await checkout(stripe, bo, id);
    await pay(stripe, bo);
    await answer(id, bo, "out");
    stripe.nextRefundStatus = "failed";
    await settle(stripe);
    await settle(stripe);
    assertEquals(stripe.refundsMade.length, 2);
    const [f] =
      await sql`select f.back_cents from public.refund_failures f join public.payments p on p.id = f.payment_id
    where p.user_id = ${bo}`;
    assertEquals(f.back_cents, 6000);
  },
);
