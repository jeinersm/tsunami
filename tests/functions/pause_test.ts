// Moving a paused member's Stripe renewal (supabase/functions/_shared/pause.ts, 030_membership_pause.sql), against a
// real local Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assertEquals } from "jsr:@std/assert@1";
import { syncPauseShift } from "../../supabase/functions/_shared/pause.ts";
import { FakeStripe, freshDatabase, player, rpcFor, type Sql, uniq } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_pause");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const DAY = 86400;

const admin = await player(sql, "Admin");
await sql`update public.profiles set role = 'admin' where id = ${admin}`;
const [plan] = await sql`insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month)
  values ('Monthly', 6000, 'month', 1, 8) returning id`;

// As the admin, signed in with two-step (is_admin() needs aal2, 017_security.sql).
async function asAdmin<T>(q: (tx: Sql) => Promise<T>): Promise<T> {
  return await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, aal: "aal2" })}, true)`;
    return await q(tx as unknown as Sql);
  }) as T;
}
const pacificDay = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(
    new Date(Date.now() + days * DAY * 1000),
  );

async function member(stripe: FakeStripe) {
  const id = await player(sql, "Member");
  const sub = uniq("sub");
  const end = Math.floor(Date.now() / 1000) + 20 * DAY;
  stripe.subs.set(sub, { id: sub, status: "active", current_period_end: end, trial_end: null, metadata: {} });
  await sql`insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, source)
            values (${id}, ${plan.id}, ${sub}, 'active', to_timestamp(${end}), 'stripe')`;
  return { id, sub, end };
}

Deno.test("a 7-day pause moves the next charge 7 days later; running it again moves nothing", opts, async () => {
  const stripe = new FakeStripe();
  const m = await member(stripe);
  await asAdmin((tx) =>
    tx`select public.coach_save_pause(${m.id}, ${pacificDay(3)}::date, ${pacificDay(9)}::date, 'Travel')`
  );
  // deno-lint-ignore no-explicit-any
  const deps = { stripe: stripe as any, rpc };
  const r = await syncPauseShift(deps, m.id);
  assertEquals(r.moved_days, 7);
  assertEquals(stripe.subUpdates.length, 1);
  const p = stripe.subUpdates[0].params as {
    trial_end: number;
    proration_behavior: string;
    metadata: Record<string, string>;
  };
  assertEquals([p.trial_end, p.proration_behavior, p.metadata.tsunami_pause_days], [m.end + 7 * DAY, "none", "7"]);
  assertEquals((await syncPauseShift(deps, m.id)).moved_days, 0);
  assertEquals(stripe.subUpdates.length, 1);
});

Deno.test("removing a pause that has not started moves the charge back", opts, async () => {
  const stripe = new FakeStripe();
  const m = await member(stripe);
  // deno-lint-ignore no-explicit-any
  const deps = { stripe: stripe as any, rpc };
  const [saved] = await asAdmin((tx) =>
    tx`select public.coach_save_pause(${m.id}, ${pacificDay(2)}::date, ${pacificDay(15)}::date, 'Injury') as r`
  );
  await syncPauseShift(deps, m.id);
  assertEquals(stripe.subs.get(m.sub)!.trial_end, m.end + 14 * DAY);
  await asAdmin((tx) => tx`select public.coach_end_pause(${(saved.r as { id: string }).id}::uuid)`);
  const r = await syncPauseShift(deps, m.id);
  assertEquals(r.moved_days, -14);
  assertEquals(stripe.subs.get(m.sub)!.trial_end, m.end);
  assertEquals((stripe.subs.get(m.sub)!.metadata as Record<string, string>).tsunami_pause_days, "0");
});

Deno.test("a membership not billed by Stripe has nothing to move here", opts, async () => {
  const stripe = new FakeStripe();
  const id = await player(sql, "Annual");
  await sql`insert into public.memberships (user_id, plan_id, status, current_period_end, source, cancel_at_period_end)
            values (${id}, ${plan.id}, 'active', now() + interval '200 days', 'once', true)`;
  // deno-lint-ignore no-explicit-any
  const r = await syncPauseShift({ stripe: stripe as any, rpc }, id);
  assertEquals([r.moved_days, stripe.subUpdates.length], [0, 0]);
});

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
