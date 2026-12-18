// Account credit before a card (supabase/functions/_shared/account_credit.ts, 029_account_credit.sql), against a real
// local Postgres with all migrations. create-checkout and the coach card charge call this before asking Stripe for money.
// Run: deno task test:functions
import { assert, assertEquals } from "jsr:@std/assert@1";
import { applyAccountCredit } from "../../supabase/functions/_shared/account_credit.ts";
import { claim, freshDatabase, player, practice, rpcFor, type Sql, signup } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_credit");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const give = (user: string, cents: number) =>
  sql`insert into public.account_credit (user_id, cents, reason, note) values (${user}, ${cents}, 'added', 'test')`;

Deno.test("credit added after a hold lowers what Checkout charges, and covering it all pays for the spot", opts, async () => {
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
  assertEquals([done.status, done.paid_via, done.credit_cents, done.hold_expires_at], ["confirmed", "credit_account", 1500, null]);
  const [bal] = await sql`select public.account_balance(${p}) as b`;
  assertEquals(bal.b, 1000);
});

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
