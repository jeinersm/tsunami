// Account credit before a card (supabase/functions/_shared/account_credit.ts, 029_account_credit.sql), against a real
// local Postgres with all migrations. create-checkout and the coach card charge call this before asking Stripe for
// money. Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { applyAccountCredit } from "../../supabase/functions/_shared/account_credit.ts";
import { claim, freshDatabase, player, practice, rpcFor, signup, type Sql } from "./harness.ts";
import type Stripe from "npm:stripe@17.7.0";

const sql: Sql = await freshDatabase("tsunami_fn_credit");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const give = (user: string, cents: number) =>
  sql`insert into public.account_credit (user_id, cents, reason, note) values (${user}, ${cents}, 'added', 'test')`;

Deno.test(
  "credit added after a hold lowers what Checkout charges, and covering it all pays for the spot",
  opts,
  async () => {
    const p = await player(sql, "Hana");
    const s = await claim(sql, p, await practice(sql));
    assertEquals([s.status, s.amount_cents], ["pending", 1500]);

    await give(p, 500);
    const first = await applyAccountCredit(rpc, s.id);
    assertEquals([first.paid, first.amount_cents, first.used], [false, 1000, 500]);
    const mid = await signup(sql, s.id);
    assertEquals([mid.status, mid.amount_cents, mid.credit_cents], ["pending", 1000, 500]);

    await give(p, 2000);
    const second = await applyAccountCredit(rpc, s.id);
    assertEquals([second.paid, second.amount_cents, second.used], [true, 0, 1000]);
    const done = await signup(sql, s.id);
    assertEquals([done.status, done.paid_via, done.credit_cents, done.hold_expires_at], [
      "confirmed",
      "credit_account",
      1500,
      null,
    ]);
    const [bal] = await sql`select public.account_balance(${p}) as b`;
    assertEquals(bal.b, 1000);
  },
);

Deno.test("no credit: nothing changes and Checkout asks for the full price", opts, async () => {
  const p = await player(sql, "Ivo");
  const s = await claim(sql, p, await practice(sql));
  const r = await applyAccountCredit(rpc, s.id);
  assertEquals([r.paid, r.amount_cents, r.used], [false, 1500, 0]);
});

Deno.test("an expired hold is left alone", opts, async () => {
  const p = await player(sql, "Juno");
  const s = await claim(sql, p, await practice(sql));
  await give(p, 1500);
  await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${s.id}`;
  const r = await applyAccountCredit(rpc, s.id);
  assert(!r.paid);
  assertEquals((await signup(sql, s.id)).credit_cents, 0);
});

Deno.test("repeat Checkout cannot spend new credit after reserving a Stripe session", opts, async () => {
  const p = await player(sql, "Reserved");
  const s = await claim(sql, p, await practice(sql));
  await give(p, 500);
  const first = await applyAccountCredit(rpc, s.id);
  assertEquals([first.amount_cents, first.credit_cents], [1000, 500]);
  const params = {
    customer: "cus_reserved",
    line_items: [{ price_data: { unit_amount: first.amount_cents } }],
  } as unknown as Stripe.Checkout.SessionCreateParams;
  await rpc("reserve_booking_checkout", { p_kind: "practice", p_booking: s.id, p_params: params });

  await give(p, 1000);
  const repeat = await applyAccountCredit(rpc, s.id);
  assertEquals([repeat.checkout_in_flight, repeat.used, repeat.amount_cents, repeat.credit_cents], [
    true,
    0,
    1000,
    500,
  ]);
  const [balance] = await sql`select public.account_balance(${p}) as cents`;
  assertEquals(balance.cents, 1000);
  assertEquals((await signup(sql, s.id)).status, "pending");
});

Deno.test("practice reservation rejects a paid signup and stale checkout amount", opts, async () => {
  const p = await player(sql, "Reservation terms");
  const s = await claim(sql, p, await practice(sql));
  await give(p, 1500);
  const paid = await applyAccountCredit(rpc, s.id);
  assert(paid.paid);
  const stale = await rpc<{ problem: string }>("reserve_booking_checkout", {
    p_kind: "practice",
    p_booking: s.id,
    p_params: {
      customer: "cus_paid",
      line_items: [{ price_data: { unit_amount: 1500 } }],
    },
  });
  assertEquals(stale.problem, "This spot is no longer waiting for payment.");

  const held = await claim(sql, p, await practice(sql));
  const changed = await rpc<{ problem: string }>("reserve_booking_checkout", {
    p_kind: "practice",
    p_booking: held.id,
    p_params: {
      customer: "cus_stale",
      line_items: [{ price_data: { unit_amount: 1 } }],
    },
  });
  assertEquals(changed.problem, "Your payment details changed. Try checkout again.");
  assertEquals(
    (await sql`select count(*)::int as n from public.booking_checkout_reservations where booking_id=${held.id}`)[0].n,
    0,
  );
});

Deno.test("credit that almost covers a spot leaves what Stripe will charge", opts, async () => {
  const p = await player(sql, "Small Change");
  const s = await claim(sql, p, await practice(sql));
  await give(p, 1475);
  const r = await applyAccountCredit(rpc, s.id);
  assertEquals([r.paid, r.amount_cents, r.used], [false, 50, 1450]);
});
