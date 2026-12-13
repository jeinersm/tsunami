// Tests for closing an account (supabase/functions/_shared/close_account.ts and close_account in 015_my_data.sql)
// against a real local Postgres with all migrations. Stripe and Supabase's sign-in service are faked.
// Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { closeAccount, CloseRefused } from "../../supabase/functions/_shared/close_account.ts";
import { claim, FakeStripe, freshDatabase, player, practice, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_close");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

function deps(stripe: FakeStripe, softDeleted: string[], failAuth = 0) {
  return {
    // deno-lint-ignore no-explicit-any
    stripe: stripe as any,
    rpc,
    softDeleteUser: async (id: string) => {
      if (failAuth-- > 0) throw new Error("auth service unavailable");
      softDeleted.push(id);
    },
  };
}

Deno.test("an upcoming signup stops the closing, with the reason the player can act on", opts, async () => {
  const stripe = new FakeStripe();
  const who = await player(sql, "Busy");
  const pr = await practice(sql);
  await claim(sql, who, pr);
  const gone: string[] = [];
  const e = await assertRejects(() => closeAccount(deps(stripe, gone), who), CloseRefused);
  assert(e.message.startsWith("You're signed up for 1 upcoming session."), e.message);
  assertEquals(gone, []);
  assertEquals(stripe.deletedCustomers, []);
  const [p] = await sql`select closed_at from public.profiles where id = ${who}`;
  assertEquals(p.closed_at, null);
});

Deno.test("closing deletes the Stripe customer, forgets its id and soft-deletes the sign-in", opts, async () => {
  const stripe = new FakeStripe();
  const who = await player(sql, "Leaving");
  await sql`update public.profiles set stripe_customer_id = 'cus_leaving' where id = ${who}`;
  await sql`insert into public.payments (user_id, kind, description, amount_cents, stripe_id)
            values (${who}, 'drop_in', 'Practice', 1500, 'pi_leaving')`;
  const gone: string[] = [];
  assertEquals(await closeAccount(deps(stripe, gone), who), { already: false });
  assertEquals(stripe.deletedCustomers, ["cus_leaving"]);
  assertEquals(gone, [who]);
  const [p] = await sql`select first_name, email, stripe_customer_id, closed_at from public.profiles where id = ${who}`;
  assertEquals([p.first_name, p.email, p.stripe_customer_id], ["Closed account", "", null]);
  assert(p.closed_at);
  const [pay] = await sql`select count(*)::int as n from public.payments where user_id = ${who}`;
  assertEquals(pay.n, 1, "the club keeps the payment record");
});

Deno.test("a closing that stopped partway finishes when the player tries again", opts, async () => {
  const stripe = new FakeStripe();
  const who = await player(sql, "Retry");
  await sql`update public.profiles set stripe_customer_id = 'cus_retry' where id = ${who}`;
  const gone: string[] = [];
  // Stripe fails the first time: the profile is already blanked, and keeps the Stripe id for the retry.
  stripe.failCustomerDelete = 1;
  await assertRejects(() => closeAccount(deps(stripe, gone), who));
  const [mid] = await sql`select closed_at, stripe_customer_id from public.profiles where id = ${who}`;
  assert(mid.closed_at);
  assertEquals(mid.stripe_customer_id, "cus_retry");
  // Then the sign-in service fails once: Stripe is done and not repeated.
  await assertRejects(() => closeAccount(deps(stripe, gone, 1), who));
  assertEquals(stripe.deletedCustomers, ["cus_retry"]);
  assertEquals(gone, []);
  // The third try finishes.
  assertEquals(await closeAccount(deps(stripe, gone), who), { already: true });
  assertEquals(stripe.deletedCustomers, ["cus_retry"]);
  assertEquals(gone, [who]);
});

Deno.test("a Stripe customer someone already deleted in the Stripe dashboard is not a problem", opts, async () => {
  const stripe = new FakeStripe();
  stripe.deletedCustomers.push("cus_gone_already");
  const who = await player(sql, "Gone");
  await sql`update public.profiles set stripe_customer_id = 'cus_gone_already' where id = ${who}`;
  const gone: string[] = [];
  await closeAccount(deps(stripe, gone), who);
  assertEquals(gone, [who]);
  const [p] = await sql`select stripe_customer_id from public.profiles where id = ${who}`;
  assertEquals(p.stripe_customer_id, null);
});

Deno.test("cleanup", opts, async () => {
  await sql.end();
});
