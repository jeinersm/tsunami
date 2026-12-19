// One Checkout at a time for a membership that renews (supabase/functions/_shared/membership_checkout.ts), against a real
// local Postgres with all migrations. Only Stripe is faked.
// Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { recurringCheckout } from "../../supabase/functions/_shared/membership_checkout.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { cryptoProvider, event, FakeStripe, freshDatabase, player, rpcFor, WEBHOOK_SECRET } from "./harness.ts";

const sql = await freshDatabase("tsunami_fn_recurring_checkout");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

async function fixture(name: string, months = 1, user?: string) {
  const userId = user ?? await player(sql, name);
  const amount = months === 1 ? 6000 : 16500;
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing)
    values (${name}, ${amount}, 'month', ${months}, 8, 'subscription') returning id`;
  const planId = plan.id as string;
  return {
    userId, planId,
    terms: await rpc("membership_purchase_terms", { p_user: userId, p_plan: planId }),
    params: {
      mode: "subscription" as const,
      customer: "cus_" + userId,
      metadata: { user_id: userId, plan_id: planId },
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: amount } }],
      success_url: "https://signup.example.test/?member=1#account",
    },
  };
}

const dependencies = (stripe: FakeStripe, call = rpc) => ({
  rpc: call,
  sessions: stripe.checkout.sessions as unknown as Parameters<typeof recurringCheckout>[0]["sessions"],
});

Deno.test("parallel requests for the same recurring plan create just one Stripe Checkout", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly double tap");
  const deps = dependencies(stripe);
  const results = await Promise.all([recurringCheckout(deps, args), recurringCheckout(deps, args)]);
  assert(results[0].url);
  assertEquals(results[1], results[0]);
  assertEquals(stripe.sessionsMade.length, 1);
});

Deno.test("a different plan waits for the old checkout to expire before a replacement can open", opts, async () => {
  const stripe = new FakeStripe();
  const first = await fixture("Monthly before switch");
  const other = await fixture("Quarterly after expiry", 3, first.userId);
  const deps = dependencies(stripe);
  const started = await recurringCheckout(deps, first);
  assert(started.url);
  const blocked = await recurringCheckout(deps, other);
  assert(blocked.problem?.includes("another plan"));
  assertEquals(stripe.sessionsMade.length, 1);
  const [attempt] = await sql`select stripe_session_id from public.recurring_checkouts where user_id = ${first.userId}`;
  await stripe.checkout.sessions.expire(attempt.stripe_session_id);
  const swapped = await recurringCheckout(deps, other);
  assert(swapped.url && swapped.url !== started.url);
  assertEquals(stripe.sessionsMade.length, 2);
});

Deno.test("a retry after losing the save reuses the same Stripe request even when the return URL changes", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly lost response");
  const failSave: typeof rpc = (name, params) =>
    name === "save_recurring_checkout" ? Promise.reject(new Error("lost database connection")) : rpc(name, params);
  await assertRejects(() => recurringCheckout(dependencies(stripe, failSave), args), Error, "lost database connection");
  const retry = await recurringCheckout(dependencies(stripe),
    { ...args, params: { ...args.params, success_url: "https://different.example.test/" } });
  assert(retry.url);
  assertEquals(stripe.sessionsMade.length, 1);
  assertEquals(stripe.sessionsMade[0].success_url, args.params.success_url);
});

Deno.test("without ACH the membership is sold by card, and a retry finds that Checkout even once ACH works", opts, async () => {
  const stripe = new FakeStripe();
  stripe.noAch = true;
  const args = await fixture("Monthly card fallback");
  const request: Parameters<typeof recurringCheckout>[1] = {
    ...args, params: { ...args.params, payment_method_types: ["us_bank_account", "card"] },
  };
  const failSave: typeof rpc = (name, values) =>
    name === "save_recurring_checkout" ? Promise.reject(new Error("lost session ID")) : rpc(name, values);

  await assertRejects(() => recurringCheckout(dependencies(stripe, failSave), request), Error, "lost session ID");
  stripe.noAch = false;
  assert((await recurringCheckout(dependencies(stripe), request)).url);
  assertEquals(stripe.sessionsMade.length, 1);
  assertEquals(stripe.sessionsMade[0].payment_method_types, ["card"]);
  // Stripe saved the refusal under the first key, so the card request needs its own.
  assertEquals(stripe.sessionKeys, [stripe.sessionKeys[0], stripe.sessionKeys[0] + "-card"]);
});

Deno.test("without ACH two taps at once still end at one card Checkout", opts, async () => {
  const stripe = new FakeStripe();
  stripe.noAch = true;
  const args = await fixture("Monthly card double tap");
  const request: Parameters<typeof recurringCheckout>[1] = {
    ...args, params: { ...args.params, payment_method_types: ["us_bank_account", "card"] },
  };
  const [a, b] = await Promise.all([1, 2].map(() => recurringCheckout(dependencies(stripe), request)));
  assert(a.url);
  assertEquals([b.url, stripe.sessionsMade.length], [a.url, 1]);
});

Deno.test("when Stripe refuses the request, the next tap starts a new one instead of repeating it", opts, async () => {
  const stripe = new FakeStripe();
  stripe.refuseSessions = 1;
  const args = await fixture("Monthly refused");
  await assertRejects(() => recurringCheckout(dependencies(stripe), args), Error, "trial_end");
  assertEquals((await sql`select 1 from public.recurring_checkouts where user_id = ${args.userId}`).length, 0);
  assert((await recurringCheckout(dependencies(stripe), args)).url);
});

Deno.test("an attempt from test mode does not block the player once the app is live", opts, async () => {
  const args = await fixture("Monthly went live");
  assert((await recurringCheckout(dependencies(new FakeStripe()), args)).url);
  await sql`update public.recurring_checkouts set expires_at = extract(epoch from now())::bigint - 1 where user_id = ${args.userId}`;
  const live = new FakeStripe();   // knows nothing about the first one
  assert((await recurringCheckout(dependencies(live), args)).url);
  assertEquals(live.sessionsMade.length, 1);
});

Deno.test("a completed checkout with a lost session ID is held until the subscription webhook records it", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly delayed webhook");
  const failSave: typeof rpc = (name, params) =>
    name === "save_recurring_checkout" ? Promise.reject(new Error("lost session ID")) : rpc(name, params);
  await assertRejects(() => recurringCheckout(dependencies(stripe, failSave), args), Error, "lost session ID");
  const made = stripe.sessionsMade[0];
  const page = await stripe.checkout.sessions.list({ customer: args.params.customer, created: { gte: 0 } });
  Object.assign(page.data[0], { status: "complete", url: null });
  await sql`update public.recurring_checkouts set expires_at = extract(epoch from now())::bigint - 1 where user_id = ${args.userId}`;
  const retry = await recurringCheckout(dependencies(stripe), args);
  assert(retry.problem?.includes("checkout finished"));
  assertEquals(stripe.sessionsMade.length, 1);

  const sub = {
    id: "sub_test_from_checkout", customer: args.params.customer, status: "active",
    metadata: (made.subscription_data as { metadata: Record<string, string> }).metadata,
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
  };
  stripe.subs.set(sub.id, sub);
  const handler = makeWebhookHandler({ stripe: stripe.asStripe(), rpc, webhookSecret: WEBHOOK_SECRET, cryptoProvider });
  const response = await handler(await stripe.signedRequest(event("customer.subscription.created", sub)));
  assertEquals(response.status, 200);
  const [saved] = await sql`select stripe_subscription_id from public.memberships where user_id = ${args.userId}`;
  assertEquals(saved.stripe_subscription_id, sub.id);
  assertEquals((await sql`select 1 from public.recurring_checkouts where user_id = ${args.userId}`).length, 0);
  const blocked = await recurringCheckout(dependencies(stripe), args);
  assert(blocked.problem?.includes("renews by itself"));
});

Deno.test("a second subscription is not used, and once it is cancelled in Stripe its Checkout no longer blocks the player", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly duplicate");
  assert((await recurringCheckout(dependencies(stripe), args)).url);
  // An older Checkout, from before attempts were reserved, is paid first.
  await rpc("apply_subscription", { p_user: args.userId, p_customer: null, p_plan: args.planId, p_sub: "sub_test_older", p_status: "active",
    p_period_end: new Date(Date.now() + 30 * 864e5).toISOString(), p_cancel_at_end: false });
  const sub: Record<string, unknown> = {
    id: "sub_test_second", customer: args.params.customer, status: "active",
    metadata: (stripe.sessionsMade[0].subscription_data as { metadata: Record<string, string> }).metadata,
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
  };
  stripe.subs.set("sub_test_second", sub);
  const said: string[] = [];
  const handler = makeWebhookHandler({ stripe: stripe.asStripe(), rpc, webhookSecret: WEBHOOK_SECRET, cryptoProvider, log: (m) => said.push(m) });
  const send = async (type: string) => assertEquals((await handler(await stripe.signedRequest(event(type, sub)))).status, 200);
  const reserved = async () => (await sql`select 1 from public.recurring_checkouts where user_id = ${args.userId}`).length;

  await send("customer.subscription.created");
  const [m] = await sql`select stripe_subscription_id from public.memberships where user_id = ${args.userId}`;
  assertEquals([m.stripe_subscription_id, await reserved()], ["sub_test_older", 1]);
  assert(said.some((x) => x.includes("sub_test_second") && x.includes("other_recurring_subscription")), said.join("; "));
  sub.status = "canceled";
  await send("customer.subscription.deleted");
  assertEquals(await reserved(), 0);
});

Deno.test({ name: "close database", ...opts, fn: () => sql.end() });
