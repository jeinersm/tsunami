// Generated booking sequences: random but repeatable runs of everything that can happen to two practices, checked
// against the rules in docs/booking-state-transitions.md after every step, and against Stripe once the run settles.
// Drop-in players, members with a monthly limit, and players with session credits or account credit claim, open
// Checkout, pay (late, twice, or after cancelling), get the same Stripe event again, cancel or are cancelled by a coach,
// let holds lapse; the hold worker and refund worker run; coaches move the limits, grant credit and cancel a practice;
// Stripe drops refund requests. One practice is two days away (full refunds), the other inside the late-cancellation
// window (half back for a card). The database and webhook are the real ones; only Stripe is faked.
// Run: deno task test:functions
import { applyAccountCredit } from "../../supabase/functions/_shared/account_credit.ts";
import { refundSignupWith, sendOwedRefunds } from "../../supabase/functions/_shared/refund_core.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { checkoutSession, claim, cryptoProvider, event, FakeStripe, freshDatabase, player, rpcFor, type Sql, uniq, WEBHOOK_SECRET } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_sequences");
// Cancelling more than 24 hours ahead refunds in full; from then until 3 hours before, a card payment gets half back.
// Quiet hours off so nothing depends on the time of day the tests run.
await sql`update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, quiet_start = null, quiet_end = null`;
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

const PRICE = 1500;            // settings.drop_in_cents, set by freshDatabase
const MEMBER_LIMIT = 1;         // covered practices a month on the members' plan, so the limit is reached
const STEPS = 120;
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
  "This has been cancelled.",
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
  "limit change refused", "webhook delivery failed", "member booked within their limit", "member past their limit",
  "session credit used", "account credit paid part", "account credit paid all", "late cancellation, part refunded",
  "practice cancelled with bookings"];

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

type Session = { signup: string; intent: string; amount: number; event?: Record<string, unknown> };
// joined: the database's own microsecond timestamp as sortable text (a JavaScript Date keeps only milliseconds, so two
// players who joined in the same millisecond would look tied and be ordered differently from the waitlist).
type Row = { id: string; practice_id: string; user_id: string; role: Role; status: string; hold_expires_at: Date | null;
             joined: string; stripe_payment_intent: string | null; paid_via: string | null; amount_cents: number;
             credit_cents: number; refund_pct: number | null; cancel_reason: string | null };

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

  const practiceIds: string[] = [];
  for (const hours of [48, 10]) {
    const [pr] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at)
      values ('MLK Pool', now() + make_interval(hours => ${hours}), now() + make_interval(hours => ${hours + 2}), 2, 1,
              now() - interval '1 hour') returning id`;
    practiceIds.push(pr.id as string);
  }
  const label = (practiceId: string) => "AB"[practiceIds.indexOf(practiceId)];
  const coach = await player(sql, "Coach");
  await sql`update public.profiles set role = 'admin' where id = ${coach}`;
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, practices_per_month)
    values (${uniq("Monthly")}, 9000, 'month', ${MEMBER_LIMIT}) returning id`;
  const players: string[] = [];
  for (const name of ["Ana", "Ben", "Cal", "Dee", "Eli", "Fay"]) players.push(await player(sql, name));
  // 0 and 4 pay by card; 1 has $5 of account credit and 5 has $15; 2 and 5 are members; 3 has one session credit.
  const members = [players[2], players[5]];
  for (const m of members) {
    await sql`insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end)
              values (${m}, ${plan.id}, ${uniq("sub")}, 'active', now() + interval '20 days')`;
  }
  const grantCredit = (who: string, cents: number) =>
    sql`insert into public.account_credit (user_id, cents, reason, note) values (${who}, ${cents}, 'added', 'Generated test')`;
  const grantSessionCredit = (who: string) =>
    sql`insert into public.credits (user_id, kinds, granted, source, note) values (${who}, '{practice}', 1, 'coach', 'Generated test')`;
  await grantCredit(players[1], 500);
  await grantCredit(players[5], 1500);
  await grantSessionCredit(players[3]);
  const granted = new Map<string, number>([[players[1], 500], [players[5], 1500]]);

  const sessions = new Map<string, Session[]>(players.map((p) => [p, []]));
  const paid: Session[] = [];            // every Checkout Stripe took money for
  const stalled: Session[] = [];         // webhook deliveries that failed, which Stripe sends again
  const log: string[] = [];
  const problems: string[] = [];
  const fail = (rule: string) => problems.push(`seed ${seed}, step ${log.length}: ${rule}\n  steps: ${log.join(" → ")}` +
    (answers.length ? `\n  webhook answers: ${[...new Set(answers)].join(" | ")}` : ""));

  const rows = async () => (await sql`select id, practice_id, user_id, role, status, hold_expires_at,
      to_char(created_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS') as joined, stripe_payment_intent, paid_via,
      amount_cents, credit_cents, refund_pct, cancel_reason
      from public.signups where practice_id = any(${practiceIds}) order by created_at, id`) as unknown as Row[];
  const active = (all: Row[], who: string, where: string) =>
    all.find((r) => r.user_id === who && r.practice_id === where && ["pending", "confirmed", "waitlist"].includes(r.status));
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

  const actions: Record<string, (who: string, where: string) => Promise<string | void>> = {
    claim: async (who, where) => {
      const role = rnd.pick(ROLES);
      try {
        const s = await claim(sql, who, where, role) as unknown as Row;
        if (s.status === "waitlist") count("joined the waitlist");
        if (s.paid_via === "membership") count("member booked within their limit");
        if (members.includes(who) && s.status === "pending" && !s.paid_via) count("member past their limit");
        if (s.paid_via === "credit") count("session credit used");
        if (s.paid_via === "credit_account") count("account credit paid all");
        else if (s.credit_cents > 0) count("account credit paid part");
        return `${role} ${s.status}${s.paid_via ? ` ${s.paid_via}` : ""}${s.credit_cents ? ` credit ${s.credit_cents}` : ""}`;
      } catch (e) {
        refused(e);
      }
      return role;
    },
    openCheckout: async (who, where) => {
      const mine = active(await rows(), who, where);
      if (mine?.status !== "pending") return "nothing to pay";
      // As create-checkout does: account credit granted since the claim goes first, then Checkout charges the rest.
      const credit = await applyAccountCredit(rpc, mine.id);
      if (credit.paid) {
        count("account credit paid all");
        return "credit paid it";
      }
      const amount = credit.checkout_in_flight ? mine.amount_cents : credit.amount_cents;
      if (!(amount > 0)) return "nothing to pay";
      sessions.get(who)!.push({ signup: mine.id, intent: uniq("pi"), amount });
      return String(amount);
    },
    pay: async (who) => {
      const open = sessions.get(who)!.filter((s) => !s.event);
      if (!open.length) return "no Checkout open";
      const s = rnd.pick(open);
      s.event = event("checkout.session.completed", checkoutSession(s.signup, who, s.intent, s.amount));
      stripe.amounts.set(s.intent, s.amount);
      paid.push(s);
      const [was] = await sql`select status, hold_expires_at <= now() as lapsed from public.signups where id = ${s.signup}`;
      const status = await deliver(s);
      const [now] = await sql`select status, stripe_payment_intent from public.signups where id = ${s.signup}`;
      if (now.status === "confirmed" && now.stripe_payment_intent === s.intent) {
        count("paid and confirmed");
        if (was.status !== "pending" || was.lapsed) count("paid after the hold lapsed");
      } else if (stripe.refundedSoFar(s.intent) === s.amount) count("payment refused and returned");
      return `${status} ${s.intent}`;
    },
    redeliver: async (who) => {
      const done = sessions.get(who)!.filter((s) => s.event);
      if (!done.length) return "nothing sent";
      count("same Stripe event again");
      const s = rnd.pick(done);
      return `${await deliver(s)} ${s.intent}`;
    },
    cancel: async (who, where) => {
      const mine = active(await rows(), who, where);
      if (!mine) return "nothing to cancel";
      const byCoach = rnd.next() < 0.3;
      const out = await rpc<{ refund: boolean; pct: number | null }>("cancel_signup_db",
        { p_signup: mine.id, p_actor: byCoach ? coach : who, p_force_refund: false });
      if (out.refund) count("cancelled with a refund owed");
      if (out.pct !== null && out.pct > 0 && out.pct < 100) count("late cancellation, part refunded");
      // The cancel-signup function sends the refund straight after; sometimes it stops first and the worker must.
      if (rnd.next() < 0.6) await refundSignupWith(deps, mine.id);
      return `${byCoach ? "by coach" : "self"} ${mine.status} ${mine.stripe_payment_intent ?? ""}`.trim();
    },
    letHoldLapse: async (who, where) => {
      const mine = active(await rows(), who, where);
      if (mine?.status !== "pending") return "no hold";
      await sql`update public.signups set hold_expires_at = now() - interval '1 second' where id = ${mine.id}`;
    },
    worker: async () => {
      await rpc("expire_holds", {});
      await sendOwedRefunds(deps, 50);
      for (const s of [...stalled]) await deliver(s);
    },
    moveLimit: async (_who, where) => {
      const role = rnd.pick(ROLES);
      const column = role === "field" ? "field_cap" : "goalie_cap";
      const delta = rnd.next() < 0.5 ? -1 : 1;
      try {
        await sql.unsafe(`update public.practices set ${column} = greatest(${column} + $1, 0) where id = $2`, [delta, where]);
      } catch (e) {
        refused(e);
      }
      return `${role} ${delta > 0 ? "+1" : "-1"}`;
    },
    stripeDropsARefund: async () => {
      stripe.failRefunds = 1;
    },
    grantCredit: async (who) => {
      const cents = rnd.pick([500, 1500]);
      await grantCredit(who, cents);
      granted.set(who, (granted.get(who) ?? 0) + cents);
      return String(cents);
    },
    grantSessionCredit: async (who) => {
      await grantSessionCredit(who);
    },
    // A coach cancels the whole practice (the cancel-practice function), sending its card refunds at once or not.
    cancelPractice: async (_who, where) => {
      const [p] = await sql`select cancelled from public.practices where id = ${where}`;
      if (p.cancelled) return "already cancelled";
      const booked = (await rows()).filter((r) => r.practice_id === where && ["pending", "confirmed", "waitlist"].includes(r.status));
      const out = await rpc<{ refunds: { signup_id: string }[] }>("cancel_practice_db", { p_practice: where, p_actor: coach });
      if (booked.length) count("practice cancelled with bookings");
      if (rnd.next() < 0.6) for (const r of out.refunds) await refundSignupWith(deps, r.signup_id);
      return `${booked.length} booked`;
    },
  };
  // Card payments stay the most common step: most of the money rules are about them. Credit is granted now and then.
  const weighted = ["claim", "claim", "claim", "claim", "openCheckout", "openCheckout", "openCheckout", "openCheckout", "pay",
                    "pay", "pay", "pay", "pay", "redeliver", "cancel", "cancel", "cancel", "letHoldLapse", "letHoldLapse",
                    "worker", "worker", "moveLimit", "stripeDropsARefund"];

  for (let step = 0; step < STEPS && !problems.length; step++) {
    // A practice is cancelled about once in three runs, late enough that it usually has bookings.
    const roll = rnd.next();
    const name = step > 40 && roll < 0.006 ? "cancelPractice" : roll < 0.03 ? "grantCredit" : roll < 0.05 ? "grantSessionCredit"
      : rnd.pick(weighted);
    const who = rnd.pick(players);
    const where = rnd.pick(practiceIds);
    const before = await rows();
    const note = await actions[name](who, where);
    log.push(`${name}(${players.indexOf(who)}@${label(where)}${note ? `: ${note}` : ""})`);
    await checkAfterStep(before, await rows(), name, who, where);
  }
  if (!problems.length) await settle();
  return problems;

  async function checkAfterStep(allBefore: Row[], allAfter: Row[], name: string, who: string, where: string) {
    for (const practiceId of practiceIds) {
      const before = allBefore.filter((r) => r.practice_id === practiceId);
      const after = allAfter.filter((r) => r.practice_id === practiceId);
      const at = `practice ${label(practiceId)}`;
      const [caps] = await sql`select field_cap, goalie_cap, cancelled from public.practices where id = ${practiceId}`;
      await checkPractice(before, after, caps, at, name === "claim" && where === practiceId ? who : null);
    }
    await checkMoney(allAfter);
  }

  async function checkPractice(before: Row[], after: Row[], caps: Record<string, number | boolean>, at: string, claimer: string | null) {
    for (const role of ROLES) {
      const cap = (role === "field" ? caps.field_cap : caps.goalie_cap) as number;
      const mine = after.filter((r) => r.role === role);
      // 1. Never more players than spots: confirmed plus live holds stay within the limit.
      const taken = mine.filter(live).length;
      if (taken > cap) fail(`${at} ${role}: ${taken} confirmed or held, limit ${cap}`);
      // 2. Nobody waits for a free spot once the hold worker has run.
      const waiting = mine.filter((r) => r.status === "waitlist");
      if (waiting.length && taken < cap && !mine.some(lapsed) && !caps.cancelled) {
        fail(`${at} ${role}: ${waiting.length} waiting while ${cap - taken} of ${cap} spots are free`);
      }
      // 3. The waitlist moves in order: whoever leaves it for a spot is the longest-waiting who didn't cancel.
      const queue = before.filter((r) => r.role === role && r.status === "waitlist");
      const promoted = queue.filter((q) => ["pending", "confirmed"].includes(after.find((r) => r.id === q.id)!.status));
      for (let i = 0; i < promoted.length; i++) count("promoted from the waitlist");
      const stillQueued = queue.filter((q) => after.find((r) => r.id === q.id)!.status === "waitlist");
      for (const p of promoted) {
        const skipped = stillQueued.find((q) => q.joined < p.joined || (q.joined === p.joined && q.id < p.id));
        if (skipped) fail(`${at} ${role}: player ${players.indexOf(p.user_id)} was given a spot ahead of player ${players.indexOf(skipped.user_id)}, who waited longer`);
      }
      // 4. A new claim doesn't take a spot past people already waiting for one: it gets a spot only once everyone who
      //    was waiting has one.
      if (claimer && stillQueued.length) {
        const fresh = after.find((r) => !before.some((b) => b.id === r.id) && r.user_id === claimer && r.role === role);
        if (fresh && fresh.status !== "waitlist") {
          fail(`${at} ${role}: player ${players.indexOf(claimer)} claimed a spot while ${stillQueued.length} still waited for one`);
        }
      }
    }
    // 5. One booking per player per practice.
    for (const p of players) {
      const n = after.filter((r) => r.user_id === p && ["pending", "confirmed", "waitlist"].includes(r.status)).length;
      if (n > 1) fail(`${at}: player ${players.indexOf(p)} has ${n} active bookings`);
    }
  }

  async function checkMoney(after: Row[]) {
    // 6. One Stripe payment per paid booking, with one payment record.
    const intents = after.filter((r) => r.stripe_payment_intent).map((r) => r.stripe_payment_intent);
    if (new Set(intents).size !== intents.length) fail("one Stripe payment is attached to two bookings");
    for (const r of after.filter((r) => r.status === "confirmed" && r.paid_via === "stripe")) {
      const [p] = await sql`select count(*)::int as n from public.payments where stripe_id = ${r.stripe_payment_intent} and signup_id = ${r.id}`;
      if (p.n !== 1) fail(`confirmed booking ${r.id} has ${p.n} payment records for its Stripe payment`);
    }
    // 7. Every confirmed booking is paid in full: a membership or session credit covers all of it, otherwise card and
    //    account credit together make up the price.
    for (const r of after.filter((r) => r.status === "confirmed")) {
      const paidFor = ["membership", "credit", "comp", "free"].includes(r.paid_via ?? "") ? PRICE : r.amount_cents + r.credit_cents;
      if (paidFor !== PRICE) {
        fail(`player ${players.indexOf(r.user_id)}'s confirmed booking at practice ${label(r.practice_id)} is paid ${paidFor} of ${PRICE} cents (${r.paid_via}: card ${r.amount_cents}, credit ${r.credit_cents})`);
      }
    }
    // 8. A paid booking that is cancelled gets the published share back: all of it when the club cancels or the player
    //    cancels more than a day ahead (practice A); inside the day (practice B), a member or session credit gets the
    //    session back, and card or account credit gets half.
    for (const r of after.filter((r) => r.status === "cancelled" && ["stripe", "membership", "credit", "credit_account"].includes(r.paid_via ?? ""))) {
      const byClub = r.cancel_reason === "coach" || r.cancel_reason === "practice_cancelled";
      const should = byClub || label(r.practice_id) === "A" || ["membership", "credit"].includes(r.paid_via!) ? 100 : 50;
      if (r.refund_pct !== should) {
        fail(`player ${players.indexOf(r.user_id)}'s ${r.paid_via} booking at practice ${label(r.practice_id)}, cancelled (${r.cancel_reason}), has refund ${r.refund_pct}%, should be ${should}%`);
      }
    }
    for (const p of players) {
      const mine = after.filter((r) => r.user_id === p);
      // 9. A member uses no more covered practices in a month than their plan allows.
      if (members.includes(p)) {
        const months = await sql`select public.membership_used(${p}, min(starts_at)) as n from public.practices
          where id = any(${practiceIds}) group by date_trunc('month', starts_at at time zone 'America/Los_Angeles')`;
        for (const u of months) {
          if (u.n > MEMBER_LIMIT) fail(`member ${players.indexOf(p)} has used ${u.n} covered practices this month, limit ${MEMBER_LIMIT}`);
        }
      }
      // 10. Session credits and account balances never go below zero.
      const [c] = await sql`select coalesce(min(public.credits_left(id)), 0) as least, public.account_balance(${p}) as balance
                            from public.credits where user_id = ${p}`;
      if (c.least < 0) fail(`player ${players.indexOf(p)} has used more session credits than granted (${c.least} left)`);
      if (c.balance < 0) fail(`player ${players.indexOf(p)} has a negative account balance (${c.balance})`);
      // 11. The account-credit ledger agrees with the bookings: what was granted and is no longer in the balance is on
      //    bookings, less what cancellations gave back as a refund.
      const [l] = await sql`select coalesce(sum(cents) filter (where reason = 'refund'), 0)::int as refunded
                            from public.account_credit where user_id = ${p} and signup_id is not null`;
      const onBookings = mine.reduce((a, r) => a + r.credit_cents, 0) - l.refunded;
      const spent = (granted.get(p) ?? 0) - Number(c.balance);
      if (spent !== onBookings) {
        fail(`player ${players.indexOf(p)}: ${spent} cents of account credit are gone from the balance, but ${onBookings} are on bookings`);
      }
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
                             where s.practice_id = any(${practiceIds})`;
    if (owed.n) fail(`${owed.n} refunds are still owed after the run settled`);
    const after = await rows();
    await checkMoney(after);
    // 12. Every card payment keeps exactly its booking's share: all of it for a confirmed booking, what the
    //     cancellation didn't refund for a cancelled one, and nothing if it pays for no booking.
    for (const s of paid) {
      const kept = s.amount - stripe.refundedSoFar(s.intent);
      const booking = after.find((r) => r.stripe_payment_intent === s.intent);
      const should = !booking ? 0 : booking.status === "confirmed" ? s.amount
        : s.amount - Math.floor((s.amount * (booking.refund_pct ?? 0)) / 100);
      if (kept !== should) {
        const what = !booking ? "pays for no booking" : `pays for a ${booking.status} booking (refund ${booking.refund_pct ?? 0}%)`;
        fail(`payment ${s.intent}: the club kept ${kept} of ${s.amount} cents and it ${what}, so it should keep ${should}`);
      }
      const [ledger] = await sql`select public.refunded_so_far(${s.intent}) as back`;
      if (Number(ledger.back) !== stripe.refundedSoFar(s.intent)) {
        fail(`payment ${s.intent}: the database records ${ledger.back} cents returned, Stripe ${stripe.refundedSoFar(s.intent)}`);
      }
    }
    // 13. A cancelled booking gives back its refund share of the account credit on it, once.
    for (const r of after.filter((r) => r.status === "cancelled" && r.credit_cents > 0)) {
      const [back] = await sql`select coalesce(sum(cents), 0)::int as n from public.account_credit
                               where signup_id = ${r.id} and reason = 'refund'`;
      const should = Math.floor((r.credit_cents * (r.refund_pct ?? 0)) / 100);
      if (back.n !== should) {
        fail(`player ${players.indexOf(r.user_id)}'s cancelled booking had ${r.credit_cents} cents of credit on it and got ${back.n} back, should be ${should} (refund ${r.refund_pct ?? 0}%)`);
      }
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
