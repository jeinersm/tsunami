// One Checkout at a time for a membership that renews (supabase/functions/_shared/membership_checkout.ts), against a
// real local Postgres with all migrations. Only Stripe is faked. Run: deno task test:functions
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { oneTimeCheckout, recurringCheckout } from "../../supabase/functions/_shared/membership_checkout.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { cryptoProvider, event, FakeStripe, freshDatabase, player, rpcFor, WEBHOOK_SECRET } from "./harness.ts";

const sql = await freshDatabase("tsunami_fn_recurring_checkout");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

async function fixture(name: string, months = 1, user?: string) {
  const userId = user ?? await player(sql, name);
  const amount = months === 1 ? 6000 : 16500;
  const [plan] =
    await sql`insert into public.plans (name, amount_cents, interval, interval_count, practices_per_month, billing)
    values (${name}, ${amount}, 'month', ${months}, 8, 'subscription') returning id`;
  const planId = plan.id as string;
  return {
    userId,
    planId,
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

Deno.test("recurring Checkout preserves the original trial-end metadata", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly trial metadata");
  const trialEnd = String(Math.floor(Date.now() / 1000) + 7 * 86400);
  const result = await recurringCheckout(dependencies(stripe), {
    ...args,
    params: { ...args.params, subscription_data: { metadata: { checkout_trial_end: trialEnd } } },
  });
  assert(result.url);
  const subscription = stripe.sessionsMade[0].subscription_data as { metadata: Record<string, string> };
  assertEquals(subscription.metadata.checkout_trial_end, trialEnd);
  assertEquals(subscription.metadata.user_id, args.userId);
  assert(subscription.metadata.membership_checkout_id);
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

// What the player could still pay: the plan of every Checkout left open.
async function openPlans(stripe: FakeStripe, customer: string) {
  const { data } = await stripe.checkout.sessions.list({ customer, status: "open" });
  return data.map((s) => (s.metadata as { plan_id?: string }).plan_id);
}

// The same request as fixture(), for a plan paid once (Annual).
async function once(args: Awaited<ReturnType<typeof fixture>>, planId: string) {
  return {
    userId: args.userId,
    planId,
    terms: await rpc("membership_purchase_terms", { p_user: args.userId, p_plan: planId }),
    params: {
      ...args.params,
      mode: "payment" as const,
      metadata: { user_id: args.userId, plan_id: planId, kind: "membership_once" },
    },
  };
}

Deno.test("choosing another plan closes the open Checkout and opens one for the new plan", opts, async () => {
  const stripe = new FakeStripe();
  const first = await fixture("Monthly before switch");
  const other = await fixture("Quarterly after switch", 3, first.userId);
  const started = await recurringCheckout(dependencies(stripe), first);
  const switched = await recurringCheckout(dependencies(stripe), other);
  assert(switched.url && switched.url !== started.url, switched.problem);
  assertEquals(await openPlans(stripe, first.params.customer), [other.planId]);
  assertEquals(
    (await recurringCheckout(dependencies(stripe), other)).url,
    switched.url,
    "a second tap finds the new one",
  );
});

Deno.test(
  "a price or discount that changed closes the open Checkout and opens one at the new price",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const args = await fixture("Monthly new price");
    assert((await recurringCheckout(dependencies(stripe), args)).url);
    await sql`update public.plans set amount_cents = 4500 where id = ${args.planId}`;
    const now = {
      ...args,
      terms: await rpc("membership_purchase_terms", { p_user: args.userId, p_plan: args.planId }),
      params: { ...args.params, line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: 4500 } }] },
    };
    assert((await recurringCheckout(dependencies(stripe), now)).url);
    const { data } = await stripe.checkout.sessions.list({ customer: args.params.customer, status: "open" });
    assertEquals(data.map((s) => s.amount_total), [4500]);
  },
);

Deno.test("a Checkout paid just as they choose another plan is not replaced by a second one", opts, async () => {
  const stripe = new FakeStripe();
  const first = await fixture("Monthly paid meanwhile");
  const other = await fixture("Quarterly not needed", 3, first.userId);
  assert((await recurringCheckout(dependencies(stripe), first)).url);
  const retrieve = stripe.checkout.sessions.retrieve;
  stripe.checkout.sessions.retrieve = async (id) => {
    stripe.checkout.sessions.retrieve = retrieve;
    const seen = { ...await retrieve(id) };
    Object.assign(await retrieve(id), { status: "complete", url: null });
    return seen;
  };
  const r = await recurringCheckout(dependencies(stripe), other);
  assert(r.problem?.includes("checkout finished"), r.problem ?? r.url);
  assertEquals(stripe.sessionsMade.length, 1);
});

Deno.test("when two tabs switch at once, the Checkout one of them just opened stays open", opts, async () => {
  const stripe = new FakeStripe();
  const first = await fixture("Monthly two tabs");
  const second = await fixture("Quarterly two tabs", 3, first.userId);
  const third = await fixture("Half-year two tabs", 6, first.userId);
  assert((await recurringCheckout(dependencies(stripe), first)).url);
  let winner: { url?: string } = {};
  const beaten: typeof rpc = async (...call) => {
    const [name, params] = call as [string, Record<string, unknown>];
    if (name === "reserve_recurring_checkout" && params.p_replace) {
      winner = await recurringCheckout(dependencies(stripe), third);
    }
    return await rpc(...call);
  };
  const loser = await recurringCheckout(dependencies(stripe, beaten), second);
  assert(winner.url);
  assert(loser.problem?.includes("Try again"), loser.url);
  assertEquals(await openPlans(stripe, first.params.customer), [third.planId]);
});

Deno.test("switching while the first Checkout is still being made leaves only the new one open", opts, async () => {
  const stripe = new FakeStripe();
  const first = await fixture("Monthly in flight");
  const other = await fixture("Quarterly meanwhile", 3, first.userId);
  const deps = dependencies(stripe);
  const slow = {
    ...deps,
    sessions: {
      ...deps.sessions,
      create: async (...request: unknown[]) => {
        assert((await recurringCheckout(dependencies(stripe), other)).url);
        return await (stripe.checkout.sessions.create as (...r: unknown[]) => unknown)(...request);
      },
    },
  } as typeof deps;
  await recurringCheckout(slow, first);
  assertEquals(await openPlans(stripe, first.params.customer), [other.planId]);
});

Deno.test("a second tap never closes the Checkout the first tap is just opening", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly overlapping taps");
  const list = stripe.checkout.sessions.list;
  let first: { url?: string } = {};
  // The second tap looks for a Checkout and finds none; then the first tap opens it.
  stripe.checkout.sessions.list = async (params) => {
    stripe.checkout.sessions.list = list;
    const none = await list(params);
    first = await recurringCheckout(dependencies(stripe), args);
    return none;
  };
  const second = await recurringCheckout(dependencies(stripe), args);
  assert(first.url);
  assertEquals(second.url, first.url);
  assertEquals(await openPlans(stripe, args.params.customer), [args.planId]);
});

Deno.test(
  "choosing the annual plan closes an open Checkout for one that renews, and the other way round",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const monthly = await fixture("Monthly or annual");
    const [annualPlan] = await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days)
    values ('Annual or monthly', 60000, 'year', 'once', 365) returning id`;
    const annual = annualPlan.id as string;
    const { customer } = monthly.params;
    // A practice Checkout is not a membership, so it stays.
    await stripe.checkout.sessions.create({
      customer,
      metadata: { signup_id: "s" },
      line_items: [{ price_data: { unit_amount: 1500 } }],
    });
    assert((await recurringCheckout(dependencies(stripe), monthly)).url);
    assert((await oneTimeCheckout(dependencies(stripe), await once(monthly, annual))).url);
    assertEquals(await openPlans(stripe, customer), [undefined, annual]);
    assert((await recurringCheckout(dependencies(stripe), monthly)).url);
    assertEquals(await openPlans(stripe, customer), [undefined, monthly.planId]);
  },
);

Deno.test("the annual plan is not offered while a membership Checkout was just paid", opts, async () => {
  const stripe = new FakeStripe();
  const monthly = await fixture("Monthly paid before annual");
  assert((await recurringCheckout(dependencies(stripe), monthly)).url);
  const expire = stripe.checkout.sessions.expire;
  stripe.checkout.sessions.expire = async (id) => {
    Object.assign(await stripe.checkout.sessions.retrieve(id), { status: "complete", url: null });
    return await expire(id);
  };
  const [annualPlan] = await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days)
    values ('Annual after paid monthly', 60000, 'year', 'once', 365) returning id`;
  const r = await oneTimeCheckout(dependencies(stripe), await once(monthly, annualPlan.id));
  assert(r.problem?.includes("checkout finished"), r.url);
  assertEquals(stripe.sessionsMade.length, 1);
});

Deno.test("parallel annual requests reserve and reuse one Checkout", opts, async () => {
  const stripe = new FakeStripe();
  const monthly = await fixture("Annual parallel buyer");
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days)
    values ('Annual parallel', 60000, 'year', 'once', 365) returning id`;
  const args = await once(monthly, plan.id);
  const [a, b] = await Promise.all([
    oneTimeCheckout(dependencies(stripe), args),
    oneTimeCheckout(dependencies(stripe), args),
  ]);
  assert(a.url);
  assertEquals(b.url, a.url);
  assertEquals(stripe.sessionsMade.length, 1);
});

Deno.test("a failed asynchronous annual payment releases its attempt and reports failure", opts, async () => {
  const stripe = new FakeStripe();
  const monthly = await fixture("Annual async buyer");
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, billing, duration_days)
    values ('Annual async', 60000, 'year', 'once', 365) returning id`;
  const args = await once(monthly, plan.id);
  assert((await oneTimeCheckout(dependencies(stripe), args)).url);
  const made = stripe.sessionsMade[0];
  const session = (await stripe.checkout.sessions.list({ customer: args.params.customer })).data[0];
  const handler = makeWebhookHandler({ stripe: stripe.asStripe(), rpc, webhookSecret: WEBHOOK_SECRET, cryptoProvider });
  const res = await handler(
    await stripe.signedRequest(event("checkout.session.async_payment_failed", {
      ...session,
      mode: "payment",
      metadata: made.metadata,
    })),
  );
  assertEquals(res.status, 200);
  const [attempt] = await sql`select status from public.membership_checkout_attempts where session_id = ${session
    .id as string}`;
  assertEquals(attempt.status, "failed");
  assertEquals((await sql`select 1 from public.recurring_checkouts where user_id = ${monthly.userId}`).length, 0);
  // The player left Checkout days ago believing they had paid: they are emailed once, even if Stripe repeats the news.
  await handler(
    await stripe.signedRequest(event("checkout.session.async_payment_failed", {
      ...session,
      mode: "payment",
      metadata: made.metadata,
    })),
  );
  const emails =
    await sql`select body from public.email_outbox where user_id = ${monthly.userId} and kind = 'payment_failed'`;
  assertEquals(emails.length, 1);
  assert((emails[0].body as string).includes("Annual async membership"), emails[0].body as string);
});

Deno.test(
  "a retry after losing the save reuses the same Stripe request even when the return URL changes",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const args = await fixture("Monthly lost response");
    const failSave: typeof rpc = (...call) =>
      call[0] === "save_recurring_checkout" ? Promise.reject(new Error("lost database connection")) : rpc(...call);
    await assertRejects(
      () => recurringCheckout(dependencies(stripe, failSave), args),
      Error,
      "lost database connection",
    );
    const retry = await recurringCheckout(dependencies(stripe), {
      ...args,
      params: { ...args.params, success_url: "https://different.example.test/" },
    });
    assert(retry.url);
    assertEquals(stripe.sessionsMade.length, 1);
    assertEquals(stripe.sessionsMade[0].success_url, args.params.success_url);
  },
);

Deno.test("a new membership Checkout link contains the exact reserved attempt", opts, async () => {
  const stripe = new FakeStripe();
  const args = await fixture("Monthly return URL");
  const url = "https://signup.example.test/?member={CHECKOUT_SESSION_ID}#account";
  assert(
    (await recurringCheckout(dependencies(stripe), {
      ...args,
      params: { ...args.params, success_url: url },
    })).url,
  );
  const [attempt] = await sql`select id from public.recurring_checkouts where user_id = ${args.userId}`;
  assertEquals(stripe.sessionsMade[0].success_url, url.replace("{CHECKOUT_SESSION_ID}", attempt.id));
});

Deno.test(
  "without ACH the membership is sold by card, and a retry finds that Checkout even once ACH works",
  opts,
  async () => {
    const stripe = new FakeStripe();
    stripe.noAch = true;
    const args = await fixture("Monthly card fallback");
    const request: Parameters<typeof recurringCheckout>[1] = {
      ...args,
      params: { ...args.params, payment_method_types: ["us_bank_account", "card"] },
    };
    const failSave: typeof rpc = (...call) =>
      call[0] === "save_recurring_checkout" ? Promise.reject(new Error("lost session ID")) : rpc(...call);

    await assertRejects(() => recurringCheckout(dependencies(stripe, failSave), request), Error, "lost session ID");
    stripe.noAch = false;
    assert((await recurringCheckout(dependencies(stripe), request)).url);
    assertEquals(stripe.sessionsMade.length, 1);
    assertEquals(stripe.sessionsMade[0].payment_method_types, ["card"]);
    // Stripe saved the refusal under the first key, so the card request needs its own.
    assertEquals(stripe.sessionKeys, [stripe.sessionKeys[0], stripe.sessionKeys[0] + "-card"]);
  },
);

Deno.test("without ACH two taps at once still end at one card Checkout", opts, async () => {
  const stripe = new FakeStripe();
  stripe.noAch = true;
  const args = await fixture("Monthly card double tap");
  const request: Parameters<typeof recurringCheckout>[1] = {
    ...args,
    params: { ...args.params, payment_method_types: ["us_bank_account", "card"] },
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
  const live = new FakeStripe(); // knows nothing about the first one
  assert((await recurringCheckout(dependencies(live), args)).url);
  assertEquals(live.sessionsMade.length, 1);
});

Deno.test(
  "a completed checkout with a lost session ID is held until the subscription webhook records it",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const args = await fixture("Monthly delayed webhook");
    const failSave: typeof rpc = (...call) =>
      call[0] === "save_recurring_checkout" ? Promise.reject(new Error("lost session ID")) : rpc(...call);
    await assertRejects(() => recurringCheckout(dependencies(stripe, failSave), args), Error, "lost session ID");
    const made = stripe.sessionsMade[0];
    const page = await stripe.checkout.sessions.list({ customer: args.params.customer, created: { gte: 0 } });
    Object.assign(page.data[0], { status: "complete", url: null });
    await sql`update public.recurring_checkouts set expires_at = extract(epoch from now())::bigint - 1 where user_id = ${args.userId}`;
    const retry = await recurringCheckout(dependencies(stripe), args);
    assert(retry.problem?.includes("checkout finished"));
    assertEquals(stripe.sessionsMade.length, 1);

    const sub = {
      id: "sub_test_from_checkout",
      customer: args.params.customer,
      status: "active",
      metadata: (made.subscription_data as { metadata: Record<string, string> }).metadata,
      current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
    };
    await sql`delete from public.membership_checkout_attempts where user_id = ${args.userId}`;
    stripe.subs.set(sub.id, sub);
    const handler = makeWebhookHandler({
      stripe: stripe.asStripe(),
      rpc,
      webhookSecret: WEBHOOK_SECRET,
      cryptoProvider,
    });
    const response = await handler(await stripe.signedRequest(event("customer.subscription.created", sub)));
    assertEquals(response.status, 200);
    const [saved] = await sql`select stripe_subscription_id from public.memberships where user_id = ${args.userId}`;
    assertEquals(saved.stripe_subscription_id, sub.id);
    assertEquals((await sql`select 1 from public.recurring_checkouts where user_id = ${args.userId}`).length, 0);
    const [legacy] = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${args.userId}, true)`;
      return await tx`select public.checkout_status('membership', ${
        (made.metadata as { membership_checkout_id: string }).membership_checkout_id
      }) as status`;
    });
    assertEquals(legacy.status.status, "confirmed");
    const blocked = await recurringCheckout(dependencies(stripe), args);
    assert(blocked.problem?.includes("renews by itself"));
  },
);

Deno.test(
  "a second subscription is not used, and once it is cancelled in Stripe its Checkout no longer blocks the player",
  opts,
  async () => {
    const stripe = new FakeStripe();
    const args = await fixture("Monthly duplicate");
    assert((await recurringCheckout(dependencies(stripe), args)).url);
    // An older Checkout, from before attempts were reserved, is paid first.
    await rpc("apply_subscription", {
      p_user: args.userId,
      p_customer: null,
      p_plan: args.planId,
      p_sub: "sub_test_older",
      p_status: "active",
      p_period_end: new Date(Date.now() + 30 * 864e5).toISOString(),
      p_cancel_at_end: false,
    });
    await sql`update public.memberships set checkout_attempt_id = 'original-checkout' where user_id = ${args.userId}`;
    const sub: Record<string, unknown> = {
      id: "sub_test_second",
      customer: args.params.customer,
      status: "active",
      metadata: (stripe.sessionsMade[0].subscription_data as { metadata: Record<string, string> }).metadata,
      current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
    };
    stripe.subs.set("sub_test_second", sub);
    const said: string[] = [];
    const handler = makeWebhookHandler({
      stripe: stripe.asStripe(),
      rpc,
      webhookSecret: WEBHOOK_SECRET,
      cryptoProvider,
      log: (m) => said.push(m),
    });
    const send = async (type: string) =>
      assertEquals((await handler(await stripe.signedRequest(event(type, sub)))).status, 200);
    const reserved = async () =>
      (await sql`select 1 from public.recurring_checkouts where user_id = ${args.userId}`).length;

    await send("customer.subscription.created");
    const [m] = await sql`select stripe_subscription_id from public.memberships where user_id = ${args.userId}`;
    assertEquals([m.stripe_subscription_id, await reserved()], ["sub_test_older", 1]);
    assert(
      said.some((x) => x.includes("sub_test_second") && x.includes("other_recurring_subscription")),
      said.join("; "),
    );
    sub.status = "canceled";
    await send("customer.subscription.deleted");
    assertEquals(await reserved(), 0);
    const [after] = await sql`select checkout_attempt_id from public.memberships where user_id = ${args.userId}`;
    assertEquals(after.checkout_attempt_id, "original-checkout");
  },
);

Deno.test({ name: "close database", ...opts, fn: () => sql.end() });
