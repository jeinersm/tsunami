// Generated booking sequences: random but repeatable runs of everything that can happen to one practice, checked
// against the rules in docs/booking-state-transitions.md after every step, and against Stripe once the run settles.
// Players claim, open Checkout, pay (late, twice, or after cancelling), get the same Stripe event again, cancel or are
// cancelled by a coach, let holds lapse; the hold worker and refund worker run; coaches move the limits; Stripe drops
// refund requests. The database and webhook are the real ones; only Stripe is faked.
// Run: deno task test:functions
import { refundSignupWith, sendOwedRefunds } from "../../supabase/functions/_shared/refund_core.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { checkoutSession, claim, cryptoProvider, event, FakeStripe, freshDatabase, player, rpcFor, type Sql, uniq, WEBHOOK_SECRET } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_sequences");
// A full refund for cancelling well ahead (the practice is two days away), and quiet hours off so nothing depends on
// the time of day the tests run.
await sql`update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, quiet_start = null, quiet_end = null`;
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

const PRICE = 1500;
const STEPS = 80;
// SEQUENCE_SEED=17 replays one run; SEQUENCE_RUNS=500 searches wider than CI does.
const SEEDS = Deno.env.get("SEQUENCE_SEED") ? [Number(Deno.env.get("SEQUENCE_SEED"))]
  : Array.from({ length: Number(Deno.env.get("SEQUENCE_RUNS") ?? 40) }, (_, i) => i + 1);
const ROLES = ["field", "goalie"] as const;
type Role = typeof ROLES[number];

// The messages a step may legitimately be refused with. Anything else is a failure.
const EXPECTED_REFUSALS = [
  "You are already signed up for this.",
  "Field limit is below the number of booked or held spots.",
  "Goalie limit is below the number of booked or held spots.",
];

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] };
}

// What the runs reached, so a change to the generator that stops it reaching a state fails instead of passing quietly.
const reached = new Map<string, number>();
const count = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);
const MUST_REACH = ["joined the waitlist", "promoted from the waitlist", "paid and confirmed", "payment refused and returned",
  "paid after the hold lapsed", "same Stripe event again", "cancelled with a refund owed", "refund retried after Stripe dropped it",
  "limit change refused", "webhook delivery failed"];

function trackRefundRetries(stripe: FakeStripe) {
  const dropped = new Set<string>();
  let retried = false;
  const create = stripe.refunds.create;
  stripe.refunds.create = async (params, opts) => {
    try {
      const refund = await create(params, opts);
      if (opts?.idempotencyKey && dropped.has(opts.idempotencyKey)) retried = true;
      return refund;
    } catch (e) {
      if (opts?.idempotencyKey && (e as { type?: string })?.type === "StripeConnectionError") dropped.add(opts.idempotencyKey);
      throw e;
    }
  };
  return () => retried;
}

type Session = { signup: string; intent: string; event?: Record<string, unknown> };
// joined: the database's own microsecond timestamp as sortable text (a JavaScript Date keeps only milliseconds, so two
// players who joined in the same millisecond would look tied and be ordered differently from the waitlist).
type Row = { id: string; user_id: string; role: Role; status: string; hold_expires_at: Date | null; joined: string;
             stripe_payment_intent: string | null; paid_via: string | null };

async function run(seed: number) {
  const rnd = random(seed);
  const stripe = new FakeStripe();
  const refundRetried = trackRefundRetries(stripe);
  const answers: string[] = [];   // what the webhook said when it did not accept a delivery
  const handle = makeWebhookHandler({ stripe: stripe.asStripe(), rpc, webhookSecret: WEBHOOK_SECRET, cryptoProvider,
    log: (what: string, why: unknown) => answers.push(`${what.replace(/ evt_\S+/, "")}: ${why}`) });
  const send = async (e: Record<string, unknown>) => {
    const res = await handle(await stripe.signedRequest(e));
    if (res.status !== 200) answers.push(`${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.status;
  };
  // deno-lint-ignore no-explicit-any
  const deps = { stripe: stripe as any, rpc };

  const [pr] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at)
    values ('MLK Pool', now() + interval '2 days', now() + interval '2 days 2 hours', 2, 1, now() - interval '1 hour') returning id`;
  const practiceId = pr.id as string;
  const coach = await player(sql, "Coach");
  await sql`update public.profiles set role = 'admin' where id = ${coach}`;
  const players: string[] = [];
  for (const name of ["Ana", "Ben", "Cal", "Dee", "Eli"]) players.push(await player(sql, name));

  const sessions = new Map<string, Session[]>(players.map((p) => [p, []]));
  const paid: Session[] = [];            // every Checkout Stripe took money for
  const stalled: Session[] = [];         // webhook deliveries that failed, which Stripe sends again
  const log: string[] = [];
  const problems: string[] = [];
  const fail = (rule: string) => problems.push(`seed ${seed}, step ${log.length}: ${rule}\n  steps: ${log.join(" → ")}` +
    (answers.length ? `\n  webhook answers: ${[...new Set(answers)].join(" | ")}` : ""));

  const rows = async () => (await sql`select id, user_id, role, status, hold_expires_at,
      to_char(created_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS') as joined, stripe_payment_intent, paid_via
      from public.signups where practice_id = ${practiceId} order by created_at, id`) as unknown as Row[];
  const active = (all: Row[], who: string) => all.find((r) => r.user_id === who && ["pending", "confirmed", "waitlist"].includes(r.status));
  const live = (r: Row) => r.status === "confirmed" || (r.status === "pending" && r.hold_expires_at !== null && r.hold_expires_at > new Date());
  const lapsed = (r: Row) => r.status === "pending" && r.hold_expires_at !== null && r.hold_expires_at <= new Date();
  const refused = (e: unknown) => {
    const message = (e as Error).message;
    if (message.includes("limit is below")) count("limit change refused");
    if (!EXPECTED_REFUSALS.includes(message)) fail(`unexpected error: ${message}`);
  };
  const deliver = async (s: Session) => {
    const status = await send(s.event!);
    if (status !== 200) count("webhook delivery failed");
    if (status !== 200 && !stalled.includes(s)) stalled.push(s);
    if (status === 200 && stalled.includes(s)) stalled.splice(stalled.indexOf(s), 1);
    return status;
  };

  const actions: Record<string, (who: string) => Promise<string | void>> = {
    claim: async (who) => {
      const role = rnd.pick(ROLES);
      try {
        const s = await claim(sql, who, practiceId, role);
        if (s.status === "waitlist") count("joined the waitlist");
      } catch (e) {
        refused(e);
      }
      return role;
    },
    openCheckout: async (who) => {
      const mine = active(await rows(), who);
      if (mine?.status !== "pending") return "nothing to pay";
      sessions.get(who)!.push({ signup: mine.id, intent: uniq("pi") });
    },
    pay: async (who) => {
      const open = sessions.get(who)!.filter((s) => !s.event);
      if (!open.length) return "no Checkout open";
      const s = rnd.pick(open);
      s.event = event("checkout.session.completed", checkoutSession(s.signup, who, s.intent, PRICE));
      paid.push(s);
      const [was] = await sql`select status, hold_expires_at <= now() as lapsed from public.signups where id = ${s.signup}`;
      const status = await deliver(s);
      const [now] = await sql`select status, stripe_payment_intent from public.signups where id = ${s.signup}`;
      if (now.status === "confirmed" && now.stripe_payment_intent === s.intent) {
        count("paid and confirmed");
        if (was.status !== "pending" || was.lapsed) count("paid after the hold lapsed");
      } else if (stripe.refundedSoFar(s.intent) === PRICE) count("payment refused and returned");
      return `${status} ${s.intent}`;
    },
    redeliver: async (who) => {
      const done = sessions.get(who)!.filter((s) => s.event);
      if (!done.length) return "nothing sent";
      count("same Stripe event again");
      const s = rnd.pick(done);
      return `${await deliver(s)} ${s.intent}`;
    },
    cancel: async (who) => {
      const mine = active(await rows(), who);
      if (!mine) return "nothing to cancel";
      const byCoach = rnd.next() < 0.3;
      const out = await rpc<{ refund: boolean }>("cancel_signup_db", { p_signup: mine.id, p_actor: byCoach ? coach : who, p_force_refund: false });
      if (out.refund) count("cancelled with a refund owed");
      // The cancel-signup function sends the refund straight after; sometimes it stops first and the worker must.
      if (rnd.next() < 0.6) await refundSignupWith(deps, mine.id);
      return `${byCoach ? "by coach" : "self"} ${mine.status} ${mine.stripe_payment_intent ?? ""}`.trim();
    },
    letHoldLapse: async (who) => {
      const mine = active(await rows(), who);
      if (mine?.status !== "pending") return "no hold";
      await sql`update public.signups set hold_expires_at = now() - interval '1 second' where id = ${mine.id}`;
    },
    worker: async () => {
      await rpc("expire_holds", {});
      await sendOwedRefunds(deps, 50);
      for (const s of [...stalled]) await deliver(s);
    },
    moveLimit: async () => {
      const role = rnd.pick(ROLES);
      const column = role === "field" ? "field_cap" : "goalie_cap";
      const delta = rnd.next() < 0.5 ? -1 : 1;
      try {
        await sql.unsafe(`update public.practices set ${column} = greatest(${column} + $1, 0) where id = $2`, [delta, practiceId]);
      } catch (e) {
        refused(e);
      }
      return `${role} ${delta > 0 ? "+1" : "-1"}`;
    },
    stripeDropsARefund: async () => {
      stripe.failRefunds = 1;
    },
  };
  const weighted = ["claim", "claim", "claim", "openCheckout", "openCheckout", "openCheckout", "pay", "pay", "pay", "pay",
                    "redeliver", "cancel", "cancel", "letHoldLapse", "worker", "worker", "moveLimit", "stripeDropsARefund"];

  for (let step = 0; step < STEPS && !problems.length; step++) {
    const name = rnd.pick(weighted);
    const who = rnd.pick(players);
    const before = await rows();
    const [caps] = await sql`select field_cap, goalie_cap from public.practices where id = ${practiceId}`;
    const note = await actions[name](who);
    log.push(`${name}(${players.indexOf(who)}${note ? `: ${note}` : ""})`);
    await checkAfterStep(before, await rows(), name, who, caps);
  }
  if (!problems.length) await settle();
  return problems;

  async function checkAfterStep(before: Row[], after: Row[], name: string, who: string, capsBefore: Record<string, number>) {
    const [caps] = await sql`select field_cap, goalie_cap from public.practices where id = ${practiceId}`;
    for (const role of ROLES) {
      const cap = role === "field" ? caps.field_cap : caps.goalie_cap;
      const mine = after.filter((r) => r.role === role);
      // 1. Never more players than spots: confirmed plus live holds stay within the limit.
      const taken = mine.filter(live).length;
      if (taken > cap) fail(`${role}: ${taken} confirmed or held, limit ${cap}`);
      // 2. Nobody waits for a free spot once the hold worker has run.
      const waiting = mine.filter((r) => r.status === "waitlist");
      if (waiting.length && taken < cap && !mine.some(lapsed)) {
        fail(`${role}: ${waiting.length} waiting while ${cap - taken} of ${cap} spots are free`);
      }
      // 3. The waitlist moves in order: whoever leaves it for a spot is the longest-waiting who didn't cancel.
      const queue = before.filter((r) => r.role === role && r.status === "waitlist");
      const promoted = queue.filter((q) => ["pending", "confirmed"].includes(after.find((r) => r.id === q.id)!.status));
      for (let i = 0; i < promoted.length; i++) count("promoted from the waitlist");
      const stillQueued = queue.filter((q) => after.find((r) => r.id === q.id)!.status === "waitlist");
      for (const p of promoted) {
        const skipped = stillQueued.find((q) => q.joined < p.joined || (q.joined === p.joined && q.id < p.id));
        if (skipped) fail(`${role}: player ${players.indexOf(p.user_id)} was given a spot ahead of player ${players.indexOf(skipped.user_id)}, who waited longer`);
      }
      // 4. A new claim doesn't take a spot past people already waiting for one: it gets a spot only once everyone who
      //    was waiting has one.
      if (name === "claim" && stillQueued.length) {
        const fresh = after.find((r) => !before.some((b) => b.id === r.id) && r.user_id === who && r.role === role);
        if (fresh && fresh.status !== "waitlist") {
          fail(`${role}: player ${players.indexOf(who)} claimed a spot while ${stillQueued.length} still waited for one`);
        }
      }
      const capBefore = role === "field" ? capsBefore.field_cap : capsBefore.goalie_cap;
      if (cap < capBefore && taken > cap) fail(`${role}: limit lowered below the spots taken`);
    }
    // 5. One booking per player, and one Stripe payment per paid booking.
    for (const p of players) {
      const n = after.filter((r) => r.user_id === p && ["pending", "confirmed", "waitlist"].includes(r.status)).length;
      if (n > 1) fail(`player ${players.indexOf(p)} has ${n} active bookings`);
    }
    const intents = after.filter((r) => r.stripe_payment_intent).map((r) => r.stripe_payment_intent);
    if (new Set(intents).size !== intents.length) fail("one Stripe payment is attached to two bookings");
    for (const r of after.filter((r) => r.status === "confirmed" && r.paid_via === "stripe")) {
      const [p] = await sql`select count(*)::int as n from public.payments where stripe_id = ${r.stripe_payment_intent} and signup_id = ${r.id}`;
      if (p.n !== 1) fail(`confirmed booking ${r.id} has ${p.n} payment records for its Stripe payment`);
    }
  }

  // Let everything finish: Stripe answers again, deliveries are retried, the workers run until nothing is owed. Then
  // every payment Stripe took is either kept for exactly one confirmed booking or returned in full.
  async function settle() {
    stripe.failRefunds = 0;
    for (let i = 0; i < 5; i++) {
      for (const s of [...stalled]) await deliver(s);
      await rpc("expire_holds", {});
      await sendOwedRefunds(deps, 50);
    }
    if (refundRetried()) count("refund retried after Stripe dropped it");
    for (const s of stalled) fail(`Stripe's delivery of ${s.intent} still fails after the run settled`);
    const [owed] = await sql`select count(*)::int as n from public.refunds_due() d join public.signups s on s.id = d.signup_id
                             where s.practice_id = ${practiceId}`;
    if (owed.n) fail(`${owed.n} refunds are still owed after the run settled`);
    const after = await rows();
    for (const s of paid) {
      const kept = PRICE - stripe.refundedSoFar(s.intent);
      const booked = after.some((r) => r.status === "confirmed" && r.stripe_payment_intent === s.intent);
      if (kept !== (booked ? PRICE : 0)) {
        fail(`payment ${s.intent}: the club kept ${kept} cents but it ${booked ? "pays for a confirmed booking" : "pays for nothing"}`);
      }
      const [ledger] = await sql`select public.refunded_so_far(${s.intent}) as back`;
      if (Number(ledger.back) !== stripe.refundedSoFar(s.intent)) {
        fail(`payment ${s.intent}: the database records ${ledger.back} cents returned, Stripe ${stripe.refundedSoFar(s.intent)}`);
      }
    }
    for (const p of players) {
      const kept = paid.filter((s) => after.find((r) => r.id === s.signup)?.user_id === p)
        .reduce((a, s) => a + PRICE - stripe.refundedSoFar(s.intent), 0);
      const confirmed = after.filter((r) => r.user_id === p && r.status === "confirmed" && r.paid_via === "stripe").length;
      if (kept !== confirmed * PRICE) fail(`player ${players.indexOf(p)} paid ${kept} cents net for ${confirmed} confirmed booking(s)`);
    }
  }
}

Deno.test("refund retry tracking requires a dropped request followed by success with the same key", async () => {
  const stripe = new FakeStripe();
  const retried = trackRefundRetries(stripe);
  const params = { payment_intent: "pi_tracking" };
  const opts = { idempotencyKey: "refund-tracking" };
  await stripe.refunds.create(params, opts);
  await stripe.refunds.create(params, opts);
  if (retried()) throw new Error("repeated successful requests are not a retry after a drop");

  stripe.failRefunds = 1;
  try {
    await stripe.refunds.create({ payment_intent: "pi_dropped" }, { idempotencyKey: "refund-dropped" });
    throw new Error("expected Stripe to drop the refund");
  } catch (e) {
    if ((e as { type?: string }).type !== "StripeConnectionError") throw e;
  }
  await stripe.refunds.create({ payment_intent: "pi_other" }, { idempotencyKey: "refund-other" });
  if (retried()) throw new Error("a successful request with a different key is not a retry");
  await stripe.refunds.create({ payment_intent: "pi_dropped" }, { idempotencyKey: "refund-dropped" });
  if (!retried()) throw new Error("the dropped refund succeeded on retry with the same key");
});

Deno.test("generated booking sequences keep the spot, waitlist and payment rules", opts, async () => {
  const problems: string[] = [];
  // The refund code logs each Stripe outage the runs cause on purpose; keep the test output to what matters.
  const logError = console.error;
  console.error = (...args: unknown[]) => String(args[0]).startsWith("refund for signup") || logError(...args);
  try {
    for (const seed of SEEDS) problems.push(...await run(seed));
  } finally {
    console.error = logError;
  }
  if (problems.length) throw new Error(`${problems.length} rule(s) broken:\n${problems.join("\n")}`);
  if (SEEDS.length > 1) {
    const missed = MUST_REACH.filter((what) => !reached.get(what));
    if (missed.length) throw new Error(`The runs never reached: ${missed.join(", ")}. Reached: ${JSON.stringify(Object.fromEntries(reached))}`);
  }
  console.log(`reached: ${JSON.stringify(Object.fromEntries(reached))}`);
});
