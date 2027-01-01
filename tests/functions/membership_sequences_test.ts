// Generated membership histories: random but repeatable runs of everything that can happen to a membership, checked
// against Stripe after everything has arrived. Players open Checkout for Monthly, Quarterly and Annual, pay, pay by
// bank transfer that fails, cancel, resume, and fail to renew; an admin refunds; someone changes a subscription in the
// Stripe dashboard; Stripe's messages come late, twice and in any order. The database, the webhook and the Checkout code
// are the real ones; only Stripe is faked. Run: deno task test:functions
import { recurringCheckout } from "../../supabase/functions/_shared/membership_checkout.ts";
import { coachRefund } from "../../supabase/functions/_shared/refund_core.ts";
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

// MEMBER_SEED=17 replays one run; MEMBER_RUNS=500 searches wider than CI does. MEMBER_FROM=1001 starts at another seed,
// in its own database, so several can search at the same time.
const FROM = Number(Deno.env.get("MEMBER_FROM") ?? 1);
const SEEDS = Deno.env.get("MEMBER_SEED")
  ? [Number(Deno.env.get("MEMBER_SEED"))]
  : Array.from({ length: Number(Deno.env.get("MEMBER_RUNS") ?? 60) }, (_, i) => i + FROM);
const sql: Sql = await freshDatabase(`tsunami_fn_member_sequences${FROM}`);
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const STEPS = 60;
const DAY = 86400;
const PLANS = [
  { name: "Monthly", cents: 6000, months: 1, billing: "subscription" },
  { name: "Quarterly", cents: 16500, months: 3, billing: "subscription" },
  { name: "Annual", cents: 60000, months: 12, billing: "once" },
] as const;

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 5; i++) next();
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] };
}
const reached = new Map<string, number>();
const count = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);
const MUST_REACH = [
  "bought Monthly",
  "bought Quarterly",
  "bought Annual",
  "bought to follow the current one",
  "bank payment failed",
  "set to end",
  "turned back on",
  "ended in Stripe at once",
  "renewed",
  "renewal failed",
  "failed renewal paid later",
  "failed renewal given up",
  "admin refund",
  "two that renew",
];

type Sub = {
  id: string;
  object: "subscription";
  customer: string;
  status: string;
  current_period_end: number;
  cancel_at_period_end: boolean;
  cancel_at: null;
  trial_end: number | null;
  metadata: Record<string, string>;
  items: { data: { current_period_end: number }[] };
};
type Invoice = { id: string; intent: string; sub: Sub; cents: number; paid: boolean; attempts: number; start: number };

async function run(seed: number): Promise<string[]> {
  const rnd = random(seed);
  const stripe = new FakeStripe();
  const handle = makeWebhookHandler({
    stripe: stripe.asStripe(),
    rpc,
    webhookSecret: WEBHOOK_SECRET,
    cryptoProvider,
    logSink: () => {},
  });
  const log: string[] = [], problems: string[] = [];
  const fail = (rule: string) => problems.push(`seed ${seed}: ${rule}\n  steps: ${log.join(" → ")}`);
  const people: string[] = [];
  for (const name of ["Ana", "Ben", "Cal"]) people.push(await player(sql, name));
  const admin = await player(sql, "Admin");
  await sql`update public.profiles set role = 'admin' where id = ${admin}`;
  const plans: { id: string; cents: number; months: number; billing: string; name: string }[] = [];
  for (const p of PLANS) {
    const [row] =
      await sql`insert into public.plans (name, amount_cents, interval, interval_count, billing, duration_days)
      values (${p.name}, ${p.cents}, 'month', ${p.months}, ${p.billing}, ${
        p.billing === "once" ? 365 : null
      }) returning id`;
    plans.push({ ...p, id: row.id as string });
  }
  const nameOf = (who: string) => ["Ana", "Ben", "Cal"][people.indexOf(who)];
  const now = () => Math.floor(Date.now() / 1000);

  // Stripe's side.
  const subs: Sub[] = [], invoices: Invoice[] = [];
  const once: { intent: string; who: string; cents: number; ended?: boolean }[] = [];
  const dashboard = new Set<string>(); // players whose subscriptions someone changed in Stripe itself
  const snapshot = (o: Record<string, unknown>) => structuredClone(o);
  let waiting: Record<string, unknown>[] = []; // messages that haven't arrived
  const say = (type: string, object: Record<string, unknown>) => waiting.push(event(type, snapshot(object)));
  const arrive = async (all = false) => {
    const left: Record<string, unknown>[] = [];
    const order = waiting.map((e) => ({ e, at: rnd.next() })).sort((a, b) => a.at - b.at).map((x) => x.e);
    for (const e of order) {
      if (!all && rnd.next() < 0.25) {
        left.push(e);
        continue;
      }
      const res = await handle(await stripe.signedRequest(e));
      await res.text();
      if (res.status !== 200) left.push(e);
      else if (rnd.next() < 0.15) await (await handle(await stripe.signedRequest(e))).text();
    }
    waiting = left;
  };
  const setEnd = (s: Sub, end: number) => {
    s.current_period_end = end;
    s.items.data[0].current_period_end = end;
  };
  const invoiceObject = (i: Invoice, reason: string) => ({
    id: i.id,
    object: "invoice",
    customer: i.sub.customer,
    subscription: i.sub.id,
    subscription_details: { metadata: i.sub.metadata },
    billing_reason: reason,
    amount_paid: i.paid ? i.cents : 0,
    amount_due: i.cents,
    attempt_count: i.attempts,
    next_payment_attempt: i.paid ? null : now() + 3 * DAY,
    payment_intent: i.intent,
    lines: {
      data: [{ amount: i.cents, description: "Membership", period: { start: i.start, end: i.start + 30 * DAY } }],
    },
  });
  const bill = (s: Sub, paid: boolean, reason: string, start: number) => {
    const cents = plans.find((p) => p.id === s.metadata.plan_id)!.cents;
    const i: Invoice = { id: uniq("in"), intent: uniq("pi"), sub: s, cents, paid, attempts: 1, start };
    invoices.push(i);
    stripe.amounts.set(i.intent, cents);
    stripe.invoiceIntents.set(i.id, i.intent);
    say(paid ? "invoice.paid" : "invoice.payment_failed", invoiceObject(i, reason));
    return i;
  };
  const live = (s: Sub) => ["active", "trialing", "past_due"].includes(s.status);
  const subsOf = (who: string) => subs.filter((s) => s.customer === `cus_${who}`);

  // What create-checkout does for a membership.
  const open = new Map<string, { who: string; plan: typeof plans[number]; params: Record<string, unknown> }>();
  const shop = async (who: string, plan: typeof plans[number]) => {
    const terms = await rpc<Record<string, unknown>>("membership_purchase_terms", { p_user: who, p_plan: plan.id });
    if (terms.problem) return { problem: String(terms.problem) };
    const starts = terms.starts_at ? Math.floor(Date.parse(String(terms.starts_at)) / 1000) : null;
    const metadata = {
      user_id: who,
      plan_id: plan.id,
      kind: plan.billing === "once" ? "membership_once" : "membership",
    };
    const params = {
      mode: plan.billing === "once" ? "payment" as const : "subscription" as const,
      customer: `cus_${who}`,
      metadata,
      line_items: [{ quantity: 1, price_data: { currency: "usd", product: "prod", unit_amount: plan.cents } }],
      success_url: "https://signup.example.test/?member={CHECKOUT_SESSION_ID}#account",
      ...(plan.billing === "once" ? {} : {
        subscription_data: {
          metadata: { ...metadata, checkout_trial_end: String(starts ?? 0) },
          ...(starts ? { trial_end: starts } : {}),
        },
      }),
    };
    // deno-lint-ignore no-explicit-any
    const r = await recurringCheckout({ rpc, sessions: stripe.checkout.sessions as any }, {
      userId: who,
      planId: plan.id,
      terms,
      // deno-lint-ignore no-explicit-any
      params: params as any,
    });
    if (r.url) {
      // A Checkout that was already open can come back.
      const id = r.url.split("/").at(-1)!;
      const attempt = (await stripe.checkout.sessions.retrieve(id)).metadata as Record<string, string>;
      const made = stripe.sessionsMade.find((x) =>
        (x.metadata as Record<string, string>).membership_checkout_id === attempt.membership_checkout_id
      )!;
      open.set(id, { who, plan: plans.find((p) => p.id === attempt.plan_id)!, params: made });
    }
    return r;
  };

  const actions: Record<string, (who: string) => Promise<string | void>> = {
    shop: async (who) => {
      const plan = rnd.pick(plans);
      const r = await shop(who, plan);
      return `${plan.name} ${r.problem ?? "open"}`;
    },
    pay: async (who) => {
      for (const [id, o] of open) {
        if (o.who !== who) continue;
        const session = await stripe.checkout.sessions.retrieve(id);
        open.delete(id);
        if (session.status !== "open") return "closed";
        session.status = "complete";
        session.url = null;
        const meta = session.metadata as Record<string, string>;
        count(`bought ${o.plan.name}`);
        const bankFails = rnd.next() < 0.15;
        if (o.plan.billing === "once") {
          const intent = uniq("pi");
          stripe.amounts.set(intent, o.plan.cents);
          const done = { ...session, mode: "payment", payment_intent: intent, client_reference_id: who };
          if (bankFails) {
            count("bank payment failed");
            say("checkout.session.completed", { ...done, payment_status: "unpaid" });
            say("checkout.session.async_payment_failed", { ...done, payment_status: "unpaid" });
            return "Annual, and the bank refused";
          }
          once.push({ intent, who, cents: o.plan.cents });
          say("checkout.session.completed", { ...done, payment_status: "paid" });
          return `Annual ${intent}`;
        }
        const data = o.params.subscription_data as { trial_end?: number; metadata: Record<string, string> };
        const start = data.trial_end ?? now();
        const end = data.trial_end ?? now() + 30 * DAY * o.plan.months;
        const s: Sub = {
          id: uniq("sub"),
          object: "subscription",
          customer: `cus_${who}`,
          status: data.trial_end ? "trialing" : bankFails ? "past_due" : "active",
          current_period_end: end,
          cancel_at_period_end: false,
          cancel_at: null,
          trial_end: data.trial_end ?? null,
          metadata: { ...data.metadata, ...meta },
          items: { data: [{ current_period_end: end }] },
        };
        subs.push(s);
        stripe.subs.set(s.id, s);
        say("customer.subscription.created", s);
        say("checkout.session.completed", {
          ...session,
          mode: "subscription",
          payment_status: "paid",
          subscription: s.id,
        });
        if (data.trial_end) count("bought to follow the current one");
        else {
          if (bankFails) count("bank payment failed");
          bill(s, !bankFails, "subscription_create", start);
        }
        return `${o.plan.name} ${s.id} ${s.status}`;
      }
      return "nothing open";
    },
    cancel: async (who) => {
      const s = subsOf(who).find((s) => live(s) && !s.cancel_at_period_end);
      if (!s) return "nothing renews";
      s.cancel_at_period_end = true;
      say("customer.subscription.updated", s);
      count("set to end");
      return s.id;
    },
    resume: async (who) => {
      const ending = subsOf(who).filter((s) => live(s) && s.cancel_at_period_end);
      if (!ending.length) return "nothing ends";
      const s = rnd.pick(ending);
      if (subsOf(who).some((o) => o !== s && live(o) && !o.cancel_at_period_end)) count("two that renew");
      dashboard.add(who);
      s.cancel_at_period_end = false;
      say("customer.subscription.updated", s);
      count("turned back on");
      return s.id;
    },
    endNow: async (who) => {
      const s = subsOf(who).filter(live);
      if (!s.length) return "nothing to end";
      const x = rnd.pick(s);
      x.status = "canceled";
      say("customer.subscription.deleted", x);
      count("ended in Stripe at once");
      return x.id;
    },
    renew: async (who) => {
      const due = subsOf(who).filter((s) => ["active", "trialing"].includes(s.status) && !s.cancel_at_period_end);
      if (!due.length) return "nothing renews";
      const s = rnd.pick(due);
      const start = s.current_period_end;
      const months = plans.find((p) => p.id === s.metadata.plan_id)!.months;
      setEnd(s, start + 30 * DAY * months);
      const ok = rnd.next() < 0.65;
      s.status = ok ? "active" : "past_due";
      bill(s, ok, "subscription_cycle", start);
      say("customer.subscription.updated", s);
      count(ok ? "renewed" : "renewal failed");
      return `${s.id} ${s.status}`;
    },
    retry: async (who) => {
      const i = invoices.find((i) => !i.paid && i.sub.status === "past_due" && i.sub.customer === `cus_${who}`);
      if (!i) return "nothing failed";
      i.attempts++;
      const roll = rnd.next();
      if (roll < 0.5) {
        i.paid = true;
        i.sub.status = "active";
        say("invoice.paid", invoiceObject(i, "subscription_cycle"));
        count("failed renewal paid later");
      } else if (roll < 0.75) say("invoice.payment_failed", invoiceObject(i, "subscription_cycle"));
      else {
        i.sub.status = "canceled";
        say("customer.subscription.deleted", i.sub);
        count("failed renewal given up");
        return `${i.sub.id} given up`;
      }
      say("customer.subscription.updated", i.sub);
      return `${i.sub.id} ${i.sub.status}`;
    },
    refund: async (who) => {
      const pays = await sql`select id, stripe_id from public.payments where user_id = ${who} and kind = 'membership'`;
      if (!pays.length) return "nothing paid";
      const p = rnd.pick(pays);
      try {
        await coachRefund({ stripe: stripe as never, rpc }, {
          paymentId: p.id,
          amount: rnd.pick([1000, 6000]),
          requestId: crypto.randomUUID(),
          actor: admin,
        });
        count("admin refund");
      } catch (e) {
        if (!/left to refund/.test((e as Error).message)) fail(`unexpected refund error: ${(e as Error).message}`);
        return "nothing left";
      }
    },
    arrive: () => arrive(),
  };
  const weighted = ["shop", "shop", "shop", "pay", "pay", "pay", "pay", "cancel", "cancel", "resume", "endNow", "renew"]
    .concat(["renew", "retry", "retry", "refund", "arrive", "arrive", "arrive", "arrive", "arrive"]);

  for (let i = 0; i < STEPS && !problems.length; i++) {
    const name = rnd.pick(weighted), who = rnd.pick(people);
    const note = await actions[name](who);
    log.push(`${name}(${nameOf(who)}${note ? `: ${note}` : ""})`);
    if (rnd.next() < 0.3) await arrive();
  }
  for (let i = 0; i < 6 && waiting.length; i++) await arrive(true);
  if (waiting.length) fail(`Stripe's ${waiting.map((e) => e.type).join(", ")} still fail`);
  if (problems.length) return problems;

  for (const who of people) {
    const at = nameOf(who);
    const [m] =
      await sql`select stripe_subscription_id as sub, status, current_period_end as ends, cancel_at_period_end as ending,
      source, public.member_covers(${who}, now()) as covered from public.memberships where user_id = ${who}`;
    const extra =
      (await sql`select stripe_subscription_id as id from public.extra_subscriptions where user_id = ${who}`)
        .map((r) => r.id as string);
    const mine = subsOf(who), alive = mine.filter(live), renewing = alive.filter((s) => !s.cancel_at_period_end);
    // 1. The app never sells two memberships that renew. Only a change in Stripe itself can make two.
    if (renewing.length > 1 && !dashboard.has(who)) fail(`${at} has ${renewing.length} memberships that renew`);
    // 2. Whatever still charges them is the membership the app shows, or an admin is told about it.
    for (const s of renewing) {
      if (m?.sub !== s.id && !extra.includes(s.id)) {
        fail(`${at}'s ${s.id} (${s.status}) still renews in Stripe and the app shows ${m?.sub} (${m?.status})`);
      }
    }
    for (const id of extra) {
      if (!renewing.some((s) => s.id === id)) fail(`admins are told about ${id}, which doesn't renew`);
    }
    // 3. The membership the app shows is as Stripe has it.
    const shown = mine.find((s) => s.id === m?.sub);
    if (
      shown && (m.status !== shown.status || m.ending !== shown.cancel_at_period_end ||
        Math.floor(Number(m.ends) / 1000) !== shown.current_period_end) &&
      shown.status !== "canceled"
    ) {
      fail(`${at}'s ${shown.id} is ${shown.status} in Stripe and ${m.status} in the app`);
    }
    // 4. Anyone with a membership in Stripe that is paid up is covered here, and nobody else is.
    const paidAnnual = once.filter((o) => o.who === who && stripe.refundedSoFar(o.intent) < o.cents);
    const good = alive.filter((s) => s.status !== "past_due" && s.current_period_end > now());
    if (good.length && !m?.covered) fail(`${at} has ${good[0].id} (${good[0].status}) in Stripe but isn't covered`);
    if (paidAnnual.length && !m?.covered && !alive.length) fail(`${at} paid for Annual and isn't covered`);
    if (!alive.length && !paidAnnual.length && !once.some((o) => o.who === who) && m?.covered) {
      fail(`${at} is covered by nothing (${m.source}, ${m.status})`);
    }
    // 5. Every payment is in the books once, for what Stripe took and gave back.
    for (const i of invoices.filter((i) => i.sub.customer === `cus_${who}`)) {
      const rows = await sql`select amount_cents from public.payments where stripe_id = ${i.id}`;
      if (rows.length !== (i.paid ? 1 : 0) || (i.paid && rows[0].amount_cents !== i.cents)) {
        fail(`invoice ${i.id} (${i.paid ? "paid" : "not paid"}) is in the books ${rows.length} times`);
      }
      const [b] = await sql`select public.refunded_so_far(${i.id}) as back`;
      if (Number(b.back) !== stripe.refundedSoFar(i.intent)) fail(`invoice ${i.id}: refunds differ from Stripe's`);
      // 6. A failed payment is open only while Stripe is still trying.
      const [f] = await sql`select status from public.payment_failures where stripe_invoice_id = ${i.id}`;
      if (f && i.paid && f.status !== "paid") fail(`invoice ${i.id} was paid and is listed as ${f.status}`);
      if (!i.paid && i.sub.status === "past_due" && f?.status !== "retrying") {
        fail(`invoice ${i.id} failed and is listed as ${f?.status}`);
      }
      if (!i.paid && i.sub.status === "canceled" && f?.status === "retrying") {
        fail(`invoice ${i.id} belongs to ${i.sub.id}, which is over, and is still listed as retrying`);
      }
    }
    for (const o of once.filter((o) => o.who === who)) {
      const [row] = await sql`select amount_cents, public.refunded_so_far(${o.intent}) as back from public.payments
                              where stripe_id = ${o.intent}`;
      const back = stripe.refundedSoFar(o.intent);
      if (!row && back !== o.cents) fail(`annual payment ${o.intent} bought nothing and ${back} of it went back`);
      if (row && Number(row.back) !== back) fail(`annual payment ${o.intent}: refunds differ from Stripe's`);
      if (!row && back === o.cents) count("annual payment refused and returned");
    }
    // 7. Nobody is stuck: whoever the app says can buy a membership gets a Checkout.
    const r = await shop(who, plans[0]);
    if (r.problem && /finished|closing|changed/.test(r.problem)) fail(`${at} can't buy a membership: ${r.problem}`);
  }
  return problems;
}

Deno.test("generated membership histories end as Stripe has them", opts, async () => {
  const problems: string[] = [];
  for (const seed of SEEDS) problems.push(...await run(seed));
  if (problems.length) throw new Error(`${problems.length} rule(s) broken:\n${problems.join("\n")}`);
  const missed = MUST_REACH.filter((what) => !reached.get(what));
  if (SEEDS.length > 1 && missed.length) throw new Error(`The runs never reached: ${missed.join(", ")}`);
  console.log(`reached: ${JSON.stringify(Object.fromEntries(reached))}`);
});

Deno.test({ name: "close database", ...opts, fn: () => sql.end() });
