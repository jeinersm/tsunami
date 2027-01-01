// Generated booking sequences: random but repeatable runs of everything that can happen to two practices and a
// bootcamp, checked against the rules in docs/booking-state-transitions.md after every step, and against Stripe once
// the run settles. Drop-in players, members with a monthly limit, and players with session credits, account credit,
// discount codes or bootcamp packs claim, open Checkout, pay (late, twice, or after cancelling), get the same Stripe
// event again, cancel or are cancelled by a coach, let holds lapse; the hold worker and refund worker run; coaches move
// the limits and the start time, grant credit, pause memberships, refund packs and cancel a practice; memberships start
// and end; Stripe drops refund requests. One practice is two days away (full refunds), one inside the late-cancellation
// window (half back for a card), and the bootcamp five days away. The database and webhook are the real ones; only
// Stripe is faked. Run: deno task test:functions
import { applyAccountCredit } from "../../supabase/functions/_shared/account_credit.ts";
import { packCheckout, packRefund, PackRefundOpen } from "../../supabase/functions/_shared/pack.ts";
import { coachRefund, refundSignupWith, sendOwedRefunds } from "../../supabase/functions/_shared/refund_core.ts";
import { makeWebhookHandler } from "../../supabase/functions/stripe-webhook/handler.ts";
import { bookingDiagram } from "./diagrams.ts";
import {
  checkoutSession,
  claim,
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

const sql: Sql = await freshDatabase(`tsunami_fn_sequences${Deno.env.get("SEQUENCE_FROM") ?? ""}`);
// Cancelling more than 24 hours ahead refunds in full; from then until 3 hours before, a card payment gets half back.
// Quiet hours off so nothing depends on the time of day the tests run. The bootcamp pack is on sale for the bootcamp
// below (four sessions for $65).
await sql`update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, quiet_start = null,
          quiet_end = null, pack_bootcamp = 'Spring bootcamp', pack_on_sale = true, pack_sessions = 4, pack_price_cents = 6500`;
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

const DROP_IN = 1500; // settings.drop_in_cents, set by freshDatabase
const BOOTCAMP_FEE = 3000;
const PACK_SESSIONS = 4;
const MEMBER_LIMIT = 1; // covered practices a month on the members' plan, so the limit is reached
const CODE_PERCENT = 20;
const CODE_MAX_USES = 1; // so the limit is reached
const STEPS = 150;
const BASE = "https://signup.example.test";
// SEQUENCE_SEED=17 replays one run; SEQUENCE_RUNS=500 searches wider than CI does. SEQUENCE_FROM=1001 starts at another
// seed, in its own database, so several can search at the same time.
const SEEDS = Deno.env.get("SEQUENCE_SEED")
  ? [Number(Deno.env.get("SEQUENCE_SEED"))]
  : Array.from({ length: Number(Deno.env.get("SEQUENCE_RUNS") ?? 40) }, (_, i) =>
    i + Number(Deno.env.get("SEQUENCE_FROM") ?? 1));
// SEQUENCE_FAULTS=0.05: that share of the database calls Stripe's messages and the refund worker make are lost, half of
// them before anything happened and half after it was saved. Stripe and the worker try again.
const FAULTS = Deno.env.get("SEQUENCE_FAULTS");
const ROLES = ["field", "goalie"] as const;
type Role = typeof ROLES[number];
const PAID_VIA = ["stripe", "membership", "credit", "credit_account"];
const COVERED_VIA = ["membership", "credit", "comp", "free"];

// The messages a step may legitimately be refused with. Anything else is a failure.
const EXPECTED_REFUSALS = [
  "You are already signed up for this.",
  "Field limit is below the number of booked or held spots.",
  "Goalie limit is below the number of booked or held spots.",
  "This has been canceled.",
  "A practice at this pool already starts at that time.",
  "These bootcamp credits are no longer available. Please try booking again.",
  "That credit was just used or taken back. Please try booking again.",
  "They have no membership to pause.",
  "That overlaps a pause they already have.",
  "Every session of this pack is used or booked, so there is nothing to refund.",
  "They disputed this payment with their bank, so refunding it could pay them twice.",
];
const EXPECTED_PACK_PROBLEMS = [
  "one per person per bootcamp",
  "goes on sale when a bootcamp is scheduled",
  "changed while it was being confirmed",
  // They paid, and the message saying so was lost. Stripe sends it again.
  "That checkout already completed",
  "The previous bootcamp checkout completed",
];

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] };
}

// What the runs reached, so a change to the generator that stops it reaching a state fails instead of passing quietly.
const reached = new Map<string, number>();
const count = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);
// Every status change the runs make, as "from -> to" ("[*]" for a new booking). The test holds these to the diagram in
// docs/booking-state-transitions.md: each change must be drawn, and (over CI's 40 runs) each drawn move must happen.
const moves = new Map<string, number>();
function noteMoves(before: { id: string; status: string }[], after: { id: string; status: string }[]) {
  const was = new Map(before.map((r) => [r.id, r.status]));
  for (const r of after) {
    const move = `${was.get(r.id) ?? "[*]"} -> ${r.status}`;
    if (was.get(r.id) !== r.status) moves.set(move, (moves.get(move) ?? 0) + 1);
  }
}
const MUST_REACH = [
  "joined the waitlist",
  "promoted from the waitlist",
  "paid and confirmed",
  "payment refused and returned",
  "paid after the hold lapsed",
  "same Stripe event again",
  "cancelled with a refund owed",
  "refund retried after Stripe dropped it",
  "limit change refused",
  "webhook delivery failed",
  "member booked within their limit",
  "member past their limit",
  "session credit used",
  "account credit paid part",
  "account credit paid all",
  "late cancellation, part refunded",
  "practice cancelled with bookings",
  "pack bought by card",
  "pack bought with account credit",
  "booked with a pack session",
  "pack refunded",
  "pack refunded after sessions used",
  "membership paused",
  "claimed while paused",
  "pause ended",
  "membership started",
  "membership started with a hold open",
  "membership ended",
  "discount code entered",
  "discount applied",
  "discount code used up",
  "practice moved",
  "practice moved into another month",
  "payment disputed",
  "canceled while disputed",
  "dispute won",
  "dispute lost",
  "admin refunded part",
];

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
      if (opts?.idempotencyKey && (e as { type?: string })?.type === "StripeConnectionError") {
        dropped.add(opts.idempotencyKey);
      }
      throw e;
    }
  };
  return () => retried;
}

type Delivery = { intent: string; amount: number; event?: Record<string, unknown> };
// The booking's whole price (card and account credit) and the credit on it when its Checkout opened.
type Session = Delivery & { signup: string; priceAtOpen: number; creditAtOpen: number };
type PackPay = Delivery & { purchase: string; who: string };
// joined: the database's own microsecond timestamp as sortable text (a JavaScript Date keeps only milliseconds, so two
// players who joined in the same millisecond would look tied and be ordered differently from the waitlist).
type Row = {
  id: string;
  practice_id: string;
  user_id: string;
  role: Role;
  status: string;
  hold_expires_at: Date | null;
  joined: string;
  stripe_payment_intent: string | null;
  paid_via: string | null;
  amount_cents: number;
  credit_cents: number;
  refund_pct: number | null;
  cancel_reason: string | null;
  discount_code_id: string | null;
  credit_id: string | null;
};

// The price Postgres's public.discounted gives.
const discounted = (cents: number, pct: number) =>
  Math.max(Math.min(cents, 50), Math.round((cents * (100 - pct)) / 100));

async function run(seed: number) {
  const rnd = random(seed);
  const stripe = new FakeStripe();
  const refundRetried = trackRefundRetries(stripe);
  const answers: string[] = []; // what the webhook said when it did not accept a delivery
  const faults = random(seed + 7919);
  const lossRate = FAULTS === undefined ? (seed % 4 ? 0 : 0.05) : Number(FAULTS); // every fourth run loses some answers
  let faultRate = lossRate;
  const shakyRpc = (async (fn: string, args: Record<string, unknown>) => {
    const lost = faultRate > 0 && faults.next() < faultRate;
    if (lost && faults.next() < 0.5) throw new Error(`lost before ${fn}`);
    // deno-lint-ignore no-explicit-any
    const answer = await (rpc as any)(fn, args);
    if (lost) {
      count("database answer lost");
      throw new Error(`lost after ${fn}`);
    }
    return answer;
  }) as typeof rpc;
  const handle = makeWebhookHandler({
    stripe: stripe.asStripe(),
    rpc: shakyRpc,
    webhookSecret: WEBHOOK_SECRET,
    cryptoProvider,
    log: (what: string, why: unknown) => answers.push(`${what.replace(/ evt_\S+/, "")}: ${why}`),
  });
  const send = async (e: Record<string, unknown>) => {
    const res = await handle(await stripe.signedRequest(e));
    if (res.status !== 200) answers.push(`${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.status;
  };
  // deno-lint-ignore no-explicit-any
  const deps = { stripe: stripe as any, rpc };
  // deno-lint-ignore no-explicit-any
  const shakyDeps = { stripe: stripe as any, rpc: shakyRpc };
  const packDeps = { ...deps, customer: async () => "cus_pack" };

  // Practices A (two days away) and B (inside the late-cancellation window), and the bootcamp C.
  const practiceIds: string[] = [];
  for (const hours of [48, 10]) {
    const [pr] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at)
      values ('MLK Pool', now() + make_interval(hours => ${hours}), now() + make_interval(hours => ${hours + 2}), 2, 1,
              now() - interval '1 hour') returning id`;
    practiceIds.push(pr.id as string);
  }
  const [bc] =
    await sql`insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap, opens_at)
    values ('bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours',
            ${BOOTCAMP_FEE}, 2, 1, now() - interval '1 hour') returning id`;
  practiceIds.push(bc.id as string);
  const fee = (practiceId: string) => practiceId === bc.id ? BOOTCAMP_FEE : DROP_IN;
  const label = (practiceId: string) => "ABC"[practiceIds.indexOf(practiceId)];
  const nameOf = (p: string) => `player ${players.indexOf(p)}`;

  const coach = await player(sql, "Coach");
  await sql`update public.profiles set role = 'admin' where id = ${coach}`;
  // What a signed-in player or a coach with two-step sign-in runs through the API.
  const asUser = async <T>(who: string, q: (tx: Sql) => Promise<T>, aal2 = false): Promise<T> =>
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${
        JSON.stringify({ sub: who, ...(aal2 ? { aal: "aal2" } : {}) })
      }, true)`;
      return await q(tx as unknown as Sql);
    }) as T;

  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, practices_per_month)
    values (${uniq("Monthly")}, 9000, 'month', ${MEMBER_LIMIT}) returning id`;
  const [code] = await sql`insert into public.discount_codes (code, percent_off, max_uses, for_practices)
    values (${
    "SEQ" + uniq("").replace(/[^a-z0-9]/gi, "").toUpperCase()
  }, ${CODE_PERCENT}, ${CODE_MAX_USES}, true) returning id, code`;
  const players: string[] = [];
  for (const name of ["Ana", "Ben", "Cal", "Dee", "Eli", "Fay"]) players.push(await player(sql, name));

  // Memberships come from Stripe subscription events, as in production.
  const subs = new Map<string, string>();
  const subscription = async (who: string, status: "active" | "canceled") => {
    const id = status === "active" ? uniq("sub") : subs.get(who)!;
    const sub = {
      id,
      object: "subscription",
      status,
      customer: `cus_${players.indexOf(who)}`,
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { user_id: who, plan_id: plan.id },
      items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 20 * 86400 }] },
    };
    stripe.subs.set(id, sub);
    if (status === "active") subs.set(who, id);
    else subs.delete(who);
    const news = event(status === "active" ? "customer.subscription.created" : "customer.subscription.deleted", sub);
    let answer = await send(news);
    for (let again = 0; lossRate && answer !== 200 && again < 20; again++) answer = await send(news);
    if (answer !== 200) {
      fail(`Stripe's subscription ${status} event for player ${players.indexOf(who)} was refused (${answer})`);
    }
  };
  const grantCredit = (who: string, cents: number) =>
    sql`insert into public.account_credit (user_id, cents, reason, note) values (${who}, ${cents}, 'added', 'Generated test')`;
  const grantSessionCredit = (who: string) =>
    sql`insert into public.credits (user_id, kinds, granted, source, note) values (${who}, '{practice}', 1, 'coach', 'Generated test')`;

  const sessions = new Map<string, Session[]>(players.map((p) => [p, []]));
  const paid: Session[] = []; // every booking Checkout Stripe took money for
  const packPays: PackPay[] = []; // every pack Checkout Stripe took money for
  const openPacks: { purchase: string; session: string; amount: number; who: string }[] = [];
  const disputes = new Map<string, { id: string; amount: number; status: "open" | "won" | "lost" }>(); // by payment
  const adminRefunded = new Set<string>(); // payments an admin refunded part of by hand
  const stalled: Delivery[] = []; // webhook deliveries that failed, which Stripe sends again
  const expectedPct = new Map<string, number>(); // the refund share each paid booking was cancelled with
  const log: string[] = [];
  const problems: string[] = [];
  const fail = (rule: string) =>
    problems.push(
      `seed ${seed}, step ${log.length}: ${rule}\n  steps: ${log.join(" → ")}` +
        (answers.length ? `\n  webhook answers: ${[...new Set(answers)].join(" | ")}` : ""),
    );

  // 0 and 4 pay by card; 1 has $5 of account credit and 5 has $15; 2 and 5 are members; 3 has one session credit.
  await subscription(players[2], "active");
  await subscription(players[5], "active");
  await grantCredit(players[1], 500);
  await grantCredit(players[5], 1500);
  await grantSessionCredit(players[3]);
  const granted = new Map<string, number>([[players[1], 500], [players[5], 1500]]);

  const rows = async () =>
    (await sql`select id, practice_id, user_id, role, status, hold_expires_at,
      to_char(created_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS') as joined, stripe_payment_intent, paid_via,
      amount_cents, credit_cents, refund_pct, cancel_reason, discount_code_id, credit_id
      from public.signups where practice_id = any(${practiceIds}) order by created_at, id`) as unknown as Row[];
  const active = (all: Row[], who: string, where: string) =>
    all.find((r) =>
      r.user_id === who && r.practice_id === where && ["pending", "confirmed", "waitlist"].includes(r.status)
    );
  const live = (r: Row) =>
    r.status === "confirmed" ||
    (r.status === "pending" && r.hold_expires_at !== null && r.hold_expires_at > new Date());
  const lapsed = (r: Row) => r.status === "pending" && r.hold_expires_at !== null && r.hold_expires_at <= new Date();
  const refused = (e: unknown) => {
    const message = (e as Error).message;
    if (message.includes("limit is below")) count("limit change refused");
    if (!EXPECTED_REFUSALS.includes(message)) fail(`unexpected error: ${message}`);
  };
  const deliver = async (s: Delivery) => {
    const status = await send(s.event!);
    if (status !== 200) count("webhook delivery failed");
    if (status !== 200 && !stalled.includes(s)) stalled.push(s);
    if (status === 200 && stalled.includes(s)) stalled.splice(stalled.indexOf(s), 1);
    return status;
  };

  const actions: Record<string, (who: string, where: string) => Promise<string | void>> = {
    claim: async (who, where) => {
      const role = rnd.pick(ROLES);
      // Worked out from the records, not the database's own coverage function, so a fault there shows: the run's
      // memberships are active or ended (never past due or set to end later), and a pause covers whole Pacific days.
      const [m] =
        await sql`select exists (select 1 from public.memberships where user_id = ${who} and status in ('active', 'trialing')) as member,
          exists (select 1 from public.membership_pauses z where z.user_id = ${who} and z.removed_at is null
                  and (pr.starts_at at time zone 'America/Los_Angeles')::date between z.starts_on and z.ends_on) as paused,
          kind from public.practices pr where id = ${where}`;
      m.covers = m.member && !m.paused;
      try {
        const s = await claim(sql, who, where, role) as unknown as Row;
        if (s.status === "waitlist") count("joined the waitlist");
        if (s.paid_via === "membership") count("member booked within their limit");
        if (m.covers && m.kind === "practice" && s.status === "pending") count("member past their limit");
        if (m.paused && m.kind === "practice") count("claimed while paused");
        if (s.paid_via === "credit_account") count("account credit paid all");
        else if (s.credit_cents > 0) count("account credit paid part");
        if (s.discount_code_id) count("discount applied");
        if (s.paid_via === "credit") {
          const [k] = await sql`select source, exists (select 1 from public.pack_purchases where credit_id = c.id
                                  and status = 'paid' and refund_planned_at is not null) as refunding from public.credits c where id = ${s.credit_id}`;
          count(k.source === "pack" ? "booked with a pack session" : "session credit used");
          if (k.refunding) {
            fail(`player ${players.indexOf(who)} booked with a session of a pack that is being refunded`);
          }
        }
        // A membership books a practice only on a day the player is a member and not paused, and within the plan's
        // monthly limit. (Checked when booking: a coach who later moves a booked practice into another month can take a
        // member past the limit there.)
        if (s.paid_via === "membership") {
          const [u] =
            await sql`select public.membership_used(${who}, starts_at) as n from public.practices where id = ${where}`;
          if (u.n > MEMBER_LIMIT) {
            fail(`player ${players.indexOf(who)} has used ${u.n} covered practices in a month, limit ${MEMBER_LIMIT}`);
          }
        }
        if (s.paid_via === "membership" && !m.covers) {
          fail(
            `player ${players.indexOf(who)} booked practice ${label(where)} as a member while ${
              m.paused ? "paused" : "not a member"
            }`,
          );
        }
        return `${role} ${s.status}${s.paid_via ? ` ${s.paid_via}` : ""}${
          s.credit_cents ? ` credit ${s.credit_cents}` : ""
        }${s.discount_code_id ? " code" : ""}`;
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
      const credited = credit.checkout_in_flight ? mine.credit_cents : credit.credit_cents;
      sessions.get(who)!.push({
        signup: mine.id,
        intent: uniq("pi"),
        amount,
        priceAtOpen: amount + credited,
        creditAtOpen: credited,
      });
      return String(amount);
    },
    pay: async (who) => {
      const open = sessions.get(who)!.filter((s) => !s.event);
      if (!open.length) return "no Checkout open";
      const s = rnd.pick(open);
      s.event = event("checkout.session.completed", checkoutSession(s.signup, who, s.intent, s.amount));
      stripe.amounts.set(s.intent, s.amount);
      paid.push(s);
      const [was] =
        await sql`select status, hold_expires_at <= now() as lapsed from public.signups where id = ${s.signup}`;
      const status = await deliver(s);
      const [now] = await sql`select status, stripe_payment_intent from public.signups where id = ${s.signup}`;
      if (now.status === "confirmed" && now.stripe_payment_intent === s.intent) {
        count("paid and confirmed");
        if (was.status !== "pending" || was.lapsed) count("paid after the hold lapsed");
      } else if (stripe.refundedSoFar(s.intent) === s.amount) count("payment refused and returned");
      return `${status} ${s.intent}`;
    },
    redeliver: async (who) => {
      const done = [...sessions.get(who)!.filter((s) => s.event), ...packPays.filter((p) => p.who === who)];
      if (!done.length) return "nothing sent";
      count("same Stripe event again");
      const s = rnd.pick(done);
      return `${await deliver(s)} ${s.intent}`;
    },
    cancel: async (who, where) => {
      const mine = active(await rows(), who, where);
      if (!mine) return "nothing to cancel";
      const byCoach = rnd.next() < 0.3;
      // The published share, worked out here from the practice's own deadlines at the moment of cancelling.
      const [t] = await sql`select now() <= full_refund_by as full, now() <= cancel_by as in_time, late_refund_pct
                            from public.practices where id = ${where}`;
      if (mine.status === "confirmed" && PAID_VIA.includes(mine.paid_via ?? "")) {
        expectedPct.set(
          mine.id,
          byCoach || t.full
            ? 100
            : !t.in_time
            ? 0
            : ["membership", "credit"].includes(mine.paid_via!)
            ? 100
            : t.late_refund_pct,
        );
      }
      if (disputes.get(mine.stripe_payment_intent ?? "")?.status === "open") count("canceled while disputed");
      const out = await rpc<{ refund: boolean; pct: number | null }>("cancel_signup_db", {
        p_signup: mine.id,
        p_actor: byCoach ? coach : who,
        p_force_refund: false,
      });
      if (out.refund) count("cancelled with a refund owed");
      if (out.pct !== null && out.pct > 0 && out.pct < 100) count("late cancellation, part refunded");
      // The cancel-signup function sends the refund straight after; sometimes it stops first and the worker must.
      if (rnd.next() < 0.6) await refundSignupWith(deps, mine.id);
      return `${byCoach ? "by coach" : "self"} ${mine.status} ${mine.stripe_payment_intent ?? ""}`.trim();
    },
    letHoldLapse: async (who, where) => {
      if (rnd.next() < 0.2) {
        const lapsedPack = await sql`update public.pack_purchases set hold_expires_at = now() - interval '1 second'
                                     where user_id = ${who} and status = 'pending' returning id`;
        if (lapsedPack.length) return "pack hold";
      }
      const mine = active(await rows(), who, where);
      if (mine?.status !== "pending") return "no hold";
      await sql`update public.signups set hold_expires_at = now() - interval '1 second' where id = ${mine.id}`;
    },
    worker: async () => {
      await rpc("expire_holds", {});
      await sendOwedRefunds(shakyDeps, 50).catch((e) => {
        if (!String(e).includes("lost ")) throw e;
      });
      for (const s of [...stalled]) await deliver(s);
    },
    moveLimit: async (_who, where) => {
      const role = rnd.pick(ROLES);
      const column = role === "field" ? "field_cap" : "goalie_cap";
      const delta = rnd.next() < 0.5 ? -1 : 1;
      try {
        await sql.unsafe(`update public.practices set ${column} = greatest(${column} + $1, 0) where id = $2`, [
          delta,
          where,
        ]);
      } catch (e) {
        refused(e);
      }
      return `${role} ${delta > 0 ? "+1" : "-1"}`;
    },
    // A coach moves the start time: a few hours either way, or now and then into the next month.
    moveTime: async (_who, where) => {
      // A fifth of moves go to the second day of the next Pacific month, whatever the date the run starts on.
      const hours = rnd.next() < 0.2
        ? Number(
          (await sql`select ceil(extract(epoch from (date_trunc('month', starts_at at time zone 'America/Los_Angeles')
              + interval '1 month 1 day') at time zone 'America/Los_Angeles' - starts_at) / 3600)::int as h
              from public.practices where id = ${where}`)[0].h,
        )
        : rnd.pick([-12, -6, -3, 3, 6, 12, 24]);
      try {
        const moved = await sql`update public.practices set starts_at = starts_at + make_interval(hours => ${hours})
          where id = ${where} and starts_at + make_interval(hours => ${hours}) > now() + interval '4 hours'
          returning date_trunc('month', (starts_at - make_interval(hours => ${hours})) at time zone 'America/Los_Angeles')
                    <> date_trunc('month', starts_at at time zone 'America/Los_Angeles') as new_month`;
        if (!moved.length) return `${hours}h is too soon`;
        // Moving a practice moves when its sign-ups open too; the coach opens them again.
        await sql`update public.practices set opens_at = now() - interval '1 hour' where id = ${where}`;
        count("practice moved");
        // The deadlines move with it: full refunds until 24 hours before, cancelling until 3 hours before.
        const [d] =
          await sql`select starts_at - full_refund_by = interval '24 hours' as full, starts_at - cancel_by = interval '3 hours' as cancel
                              from public.practices where id = ${where}`;
        if (!d.full || !d.cancel) {
          fail(
            `practice ${label(where)} moved ${hours}h but its refund and cancellation deadlines did not move with it`,
          );
        }
        if (moved[0].new_month) count("practice moved into another month");
      } catch (e) {
        refused(e);
      }
      return `${hours > 0 ? "+" : ""}${hours}h`;
    },
    stripeDropsARefund: async () => {
      stripe.failRefunds = 1;
    },
    grantCredit: async (who) => {
      const cents = rnd.pick([500, 1500, 1500, 6500]);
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
      const booked = (await rows()).filter((r) =>
        r.practice_id === where && ["pending", "confirmed", "waitlist"].includes(r.status)
      );
      for (const r of booked) {
        if (r.status === "confirmed" && PAID_VIA.includes(r.paid_via ?? "")) expectedPct.set(r.id, 100);
      }
      const out = await rpc<{ refunds: { signup_id: string }[] }>("cancel_practice_db", {
        p_practice: where,
        p_actor: coach,
      });
      if (booked.length) count("practice cancelled with bookings");
      if (rnd.next() < 0.6) { for (const r of out.refunds) await refundSignupWith(deps, r.signup_id); }
      return `${booked.length} booked`;
    },
    // The bootcamp pack, as the pack-checkout function sells it: account credit first, Checkout for the rest.
    buyPack: async (who) => {
      const r = await packCheckout(packDeps, { id: who, email: `player${players.indexOf(who)}@example.test` }, BASE);
      if (r.problem) {
        if (!EXPECTED_PACK_PROBLEMS.some((p) => r.problem!.includes(p))) fail(`the pack was refused: ${r.problem}`);
        return r.problem;
      }
      if (r.paid) {
        count("pack bought with account credit");
        return "credit paid it";
      }
      const [pp] =
        await sql`select id, amount_cents, stripe_session_id from public.pack_purchases where user_id = ${who} and status = 'pending'`;
      if (!pp?.stripe_session_id) return "no Checkout";
      if (!openPacks.some((o) => o.purchase === pp.id && o.session === pp.stripe_session_id)) {
        openPacks.push({ purchase: pp.id, session: pp.stripe_session_id, amount: pp.amount_cents, who });
      }
      return `Checkout ${pp.amount_cents}`;
    },
    payPack: async (who) => {
      const mine = openPacks.filter((o) => o.who === who);
      if (!mine.length) return "no pack Checkout open";
      const o = rnd.pick(mine);
      openPacks.splice(openPacks.indexOf(o), 1);
      const session = await stripe.checkout.sessions.retrieve(o.session);
      if (session.status === "expired") return "Checkout expired"; // replaced by a newer one: Stripe takes no payment
      session.status = "complete";
      const intent = uniq("pi_pack");
      stripe.amounts.set(intent, o.amount);
      const pay: PackPay = {
        purchase: o.purchase,
        who,
        intent,
        amount: o.amount,
        event: event("checkout.session.completed", {
          id: o.session,
          object: "checkout.session",
          mode: "payment",
          payment_status: "paid",
          status: "complete",
          client_reference_id: o.purchase,
          metadata: { kind: "pack", purchase_id: o.purchase, user_id: who },
          payment_intent: intent,
          amount_total: o.amount,
          customer: "cus_pack",
        }),
      };
      packPays.push(pay);
      const status = await deliver(pay);
      const [pp] = await sql`select payment_intent from public.pack_purchases where id = ${o.purchase}`;
      if (pp.payment_intent === intent) count("pack bought by card");
      else if (stripe.refundedSoFar(intent) === o.amount) count("pack payment refused and returned");
      return `${status} ${intent}`;
    },
    // A coach refunds a pack (refund-payment {pack_purchase_id}): the unused share, and those sessions go.
    refundPack: async (who) => {
      const [pp] = await sql`select id from public.pack_purchases where user_id = ${who} and status = 'paid'`;
      if (!pp) return "no pack";
      try {
        const r = await packRefund(deps, { purchaseId: pp.id, actor: coach });
        count("pack refunded");
        if (r.sessions < PACK_SESSIONS) count("pack refunded after sessions used");
        return `${r.sessions} sessions: card ${r.card_cents}, credit ${r.credit_cents}`;
      } catch (e) {
        if (e instanceof PackRefundOpen) return e.message;
        if (/charged back/.test((e as Error).message)) return "disputed, and the app hasn't heard yet";
        if ((e as { type?: string }).type === "StripeConnectionError") return "Stripe dropped it";
        refused(e);
      }
    },
    // A coach pauses a member from today for a few days (coach_save_pause), or ends a pause.
    pause: async (who) => {
      const days = rnd.pick([1, 3, 6]);
      try {
        await asUser(
          coach,
          (tx) =>
            tx`select public.coach_save_pause(${who}, (now() at time zone 'America/Los_Angeles')::date,
          (now() at time zone 'America/Los_Angeles')::date + ${days}::int, 'Generated test')`,
          true,
        );
        count("membership paused");
        return `${days + 1} days`;
      } catch (e) {
        refused(e);
      }
    },
    endPause: async (who) => {
      const [pz] = await sql`select id from public.membership_pauses where user_id = ${who} and removed_at is null
                             and ends_on >= (now() at time zone 'America/Los_Angeles')::date`;
      if (!pz) return "no pause";
      await asUser(coach, (tx) => tx`select public.coach_end_pause(${pz.id})`, true);
      count("pause ended");
    },
    joinMembership: async (who) => {
      if (subs.has(who)) return "already subscribed";
      const holds = (await rows()).filter((r) => r.user_id === who && r.status === "pending" && live(r)).length;
      await subscription(who, "active");
      count("membership started");
      if (holds) count("membership started with a hold open");
    },
    endMembership: async (who) => {
      if (!subs.has(who)) return "no subscription";
      await subscription(who, "canceled");
      count("membership ended");
    },
    useCode: async (who) => {
      const [r] = await asUser(who, (tx) => tx`select public.set_my_discount_code(${code.code}) as r`);
      if (r.r.ok) count("discount code entered");
      else if (r.r.message === "That code has been used up.") count("discount code used up");
      else fail(`the discount code was refused: ${r.r.message}`);
      return r.r.ok ? "entered" : r.r.message;
    },
    dropCode: async (who) => {
      await asUser(who, (tx) => tx`select public.clear_my_discount_code()`);
    },
    // A player disputes a payment with their bank, which then decides. Stripe's message can come late or not at first.
    dispute: async () => {
      const mine = players.flatMap(paidBy).filter((s) =>
        !disputes.has(s.intent) && s.amount > stripe.refundedSoFar(s.intent)
      );
      if (!mine.length) return "nothing to dispute";
      const s = rnd.pick(mine);
      disputes.set(s.intent, { id: uniq("dp"), amount: s.amount - stripe.refundedSoFar(s.intent), status: "open" });
      stripe.disputed.add(s.intent);
      count("payment disputed");
      const news = await disputeNews(s.intent);
      // Often they cancel the spot too.
      const booking = (await rows()).find((r) => r.stripe_payment_intent === s.intent && r.status === "confirmed");
      const then = booking && rnd.next() < 0.5 ? `, ${await actions.cancel(booking.user_id, booking.practice_id)}` : "";
      return `${news} ${s.intent}${then}`;
    },
    decideDispute: async () => {
      const open = players.flatMap(paidBy).filter((s) => disputes.get(s.intent)?.status === "open");
      if (!open.length) return "no dispute";
      return await decide(rnd.pick(open).intent);
    },
    // An admin refunds part of a payment from Payments, or tries to.
    adminRefund: async () => {
      const mine = players.flatMap((p) => sessions.get(p)!).filter((s) => s.event);
      if (!mine.length) return "no payment";
      const s = rnd.pick(mine);
      const [pay] = await sql`select id from public.payments where stripe_id = ${s.intent} and kind <> 'refund'`;
      if (!pay) return "no record of it";
      const amount = rnd.pick([100, 500, 1500]);
      // Sometimes an earlier try that got no answer is long over.
      if (rnd.next() < 0.5) {
        await sql`update public.coach_refund_attempts set updated_at = now() - interval '11 minutes'
                  where payment_id = ${pay.id} and status = 'reserved'`;
      }
      try {
        await coachRefund(deps, { paymentId: pay.id, amount, requestId: crypto.randomUUID(), actor: coach });
        adminRefunded.add(s.intent);
        count("admin refunded part");
        return `${amount} of ${s.intent}`;
      } catch (e) {
        const message = (e as Error).message;
        if (
          !/left to refund|already been refunded|disputed|charged back|already in progress|Stripe is unreachable/.test(
            message,
          )
        ) {
          fail(`unexpected refund error: ${message}`);
        }
        return message;
      }
    },
  };
  const paidBy = (who: string): Delivery[] => [
    ...sessions.get(who)!.filter((s) => s.event),
    ...packPays.filter((p) => p.who === who),
  ];
  const disputeNews = async (intent: string, closed = false) => {
    const d = disputes.get(intent)!;
    const news: Delivery = {
      intent,
      amount: d.amount,
      event: event(closed ? "charge.dispute.closed" : "charge.dispute.created", {
        id: d.id,
        object: "dispute",
        charge: `ch_${intent}`,
        payment_intent: intent,
        amount: d.amount,
        currency: "usd",
        reason: "general",
        status: d.status === "open" ? "needs_response" : d.status,
        evidence_details: { due_by: Math.floor(Date.now() / 1000) + 7 * 86400 },
      }),
    };
    if (rnd.next() < 0.3) {
      stalled.push(news);
      return "late";
    }
    return await deliver(news);
  };
  const decide = async (intent: string) => {
    const d = disputes.get(intent)!;
    d.status = rnd.next() < 0.5 ? "won" : "lost";
    if (d.status === "won") stripe.disputed.delete(intent);
    count(`dispute ${d.status}`);
    return `${d.status} ${await disputeNews(intent, true)} ${intent}`;
  };
  // Card payments stay the most common step: most of the money rules are about them.
  const weighted = [
    "claim",
    "claim",
    "claim",
    "claim",
    "openCheckout",
    "openCheckout",
    "openCheckout",
    "openCheckout",
    "pay",
    "pay",
    "pay",
    "pay",
    "pay",
    "redeliver",
    "cancel",
    "cancel",
    "cancel",
    "letHoldLapse",
    "letHoldLapse",
    "worker",
    "worker",
    "moveLimit",
    "stripeDropsARefund",
  ];
  // Everything else now and then; a practice is cancelled only after step 40, so it usually has bookings.
  const rare: [string, number][] = [
    ["cancelPractice", 0.012],
    ["grantCredit", 0.02],
    ["grantSessionCredit", 0.015],
    ["buyPack", 0.03],
    ["payPack", 0.03],
    ["refundPack", 0.03],
    ["pause", 0.015],
    ["endPause", 0.015],
    ["joinMembership", 0.012],
    ["endMembership", 0.01],
    ["useCode", 0.02],
    ["dropCode", 0.008],
    ["moveTime", 0.02],
    ["dispute", 0.03],
    ["decideDispute", 0.03],
    ["adminRefund", 0.02],
  ];

  for (let step = 0; step < STEPS && !problems.length; step++) {
    let roll = rnd.next();
    let name = rnd.pick(weighted);
    for (const [rareName, chance] of rare) {
      if (roll < chance) {
        if (rareName !== "cancelPractice" || step > 40) name = rareName;
        break;
      }
      roll -= chance;
    }
    const who = rnd.pick(players);
    let where = rnd.pick(practiceIds);
    // Pack owners book the bootcamp more often, so their sessions get used and refunded.
    if (name === "claim" && rnd.next() < 0.5) {
      const [owns] =
        await sql`select exists (select 1 from public.pack_purchases where user_id = ${who} and status = 'paid') as yes`;
      if (owns.yes) where = bc.id as string;
    }
    const before = await rows();
    const note = await actions[name](who, where);
    log.push(`${name}(${players.indexOf(who)}@${label(where)}${note ? `: ${note}` : ""})`);
    await checkAfterStep(before, await rows(), name, who, where);
  }
  if (!problems.length) await settle();
  return problems;

  async function checkAfterStep(allBefore: Row[], allAfter: Row[], name: string, who: string, where: string) {
    noteMoves(allBefore, allAfter);
    for (const practiceId of practiceIds) {
      const before = allBefore.filter((r) => r.practice_id === practiceId);
      const after = allAfter.filter((r) => r.practice_id === practiceId);
      const at = `practice ${label(practiceId)}`;
      const [caps] = await sql`select field_cap, goalie_cap, cancelled from public.practices where id = ${practiceId}`;
      await checkPractice(before, after, caps, at, name === "claim" && where === practiceId ? who : null);
    }
    await checkMoney(allAfter);
  }

  async function checkPractice(
    before: Row[],
    after: Row[],
    caps: Record<string, number | boolean>,
    at: string,
    claimer: string | null,
  ) {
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
        if (skipped) {
          fail(
            `${at} ${role}: player ${players.indexOf(p.user_id)} was given a spot ahead of player ${
              players.indexOf(skipped.user_id)
            }, who waited longer`,
          );
        }
      }
      // 4. A new claim doesn't take a spot past people already waiting for one: it gets a spot only once everyone who
      //    was waiting has one.
      if (claimer && stillQueued.length) {
        const fresh = after.find((r) => !before.some((b) => b.id === r.id) && r.user_id === claimer && r.role === role);
        if (fresh && fresh.status !== "waitlist") {
          fail(
            `${at} ${role}: player ${
              players.indexOf(claimer)
            } claimed a spot while ${stillQueued.length} still waited for one`,
          );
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
      const [p] =
        await sql`select count(*)::int as n from public.payments where stripe_id = ${r.stripe_payment_intent} and signup_id = ${r.id}`;
      if (p.n !== 1) fail(`confirmed booking ${r.id} has ${p.n} payment records for its Stripe payment`);
    }
    // 7. Every confirmed booking is paid in full, and only once: a membership, session credit or pack covers all of it
    //    with nothing else on it; otherwise card and account credit together make up the price, less any discount code.
    for (const r of after.filter((r) => r.status === "confirmed")) {
      const at = `${nameOf(r.user_id)}'s confirmed booking at practice ${label(r.practice_id)}`;
      if (COVERED_VIA.includes(r.paid_via ?? "")) {
        if (r.amount_cents + r.credit_cents > 0) {
          fail(
            `${at} is covered by ${r.paid_via}, but also has card ${r.amount_cents} and account credit ${r.credit_cents} on it`,
          );
        }
        continue;
      }
      const price = r.discount_code_id ? discounted(fee(r.practice_id), CODE_PERCENT) : fee(r.practice_id);
      // A Checkout opened before the price changed (a discount code entered or dropped since) or before the account
      // credit on the hold went back and was spent elsewhere charges what it showed, and the payment is accepted.
      const checkout = paid.find((x) => x.intent === r.stripe_payment_intent);
      if (
        r.amount_cents + r.credit_cents !== price && checkout && r.amount_cents === checkout.amount &&
        (checkout.priceAtOpen !== price || checkout.creditAtOpen > r.credit_cents)
      ) {
        count("paid at an older price");
        continue;
      }
      if (r.amount_cents + r.credit_cents !== price) {
        fail(
          `${at} is paid ${
            r.amount_cents + r.credit_cents
          } of ${price} cents (${r.paid_via}: card ${r.amount_cents}, credit ${r.credit_cents})`,
        );
      }
    }
    // 8. A paid booking that is canceled gets the published share back: all of it when the club cancels or the player
    //    cancels before the full-refund deadline; until the cancellation deadline, a member or session credit gets the
    //    session back, and card or account credit gets the practice's late share; after it, nothing.
    for (const r of after.filter((r) => r.status === "cancelled" && PAID_VIA.includes(r.paid_via ?? ""))) {
      const should = expectedPct.get(r.id);
      if (should === undefined) {
        fail(
          `${nameOf(r.user_id)}'s ${r.paid_via} booking at practice ${
            label(r.practice_id)
          } was cancelled (${r.cancel_reason}) by something other than a cancellation`,
        );
      } else if (r.refund_pct !== should) {
        fail(
          `${nameOf(r.user_id)}'s ${r.paid_via} booking at practice ${
            label(r.practice_id)
          }, cancelled (${r.cancel_reason}), has refund ${r.refund_pct}%, should be ${should}%`,
        );
      }
    }
    // 9. A discount code is never used more times than it allows.
    const [uses] = await sql`select public.code_uses(${code.id}) as n`;
    if (uses.n > CODE_MAX_USES) fail(`the discount code has ${uses.n} uses, limit ${CODE_MAX_USES}`);
    for (const p of players) {
      const mine = after.filter((r) => r.user_id === p);
      // 10. Session credits and account balances never go below zero.
      const [c] =
        await sql`select coalesce(min(public.credits_left(id)), 0) as least, public.account_balance(${p}) as balance
                            from public.credits where user_id = ${p}`;
      if (c.least < 0) fail(`${nameOf(p)} has used more session credits than granted (${c.least} left)`);
      if (c.balance < 0) fail(`${nameOf(p)} has a negative account balance (${c.balance})`);
      // 11. The account-credit ledger agrees with the bookings and packs: what was granted and is no longer in the
      //     balance is on bookings and packs, less what cancellations and pack refunds gave back.
      const [l] = await sql`select coalesce(sum(cents) filter (where reason = 'refund'), 0)::int as refunded
                            from public.account_credit where user_id = ${p} and signup_id is not null`;
      const [k] = await sql`select coalesce(sum(credit_cents), 0)::int as on_packs,
                                   coalesce(sum(refund_credit_cents) filter (where status = 'refunded'), 0)::int as packs_back
                            from public.pack_purchases where user_id = ${p}`;
      const onBookings = mine.reduce((a, r) => a + r.credit_cents, 0) - l.refunded + k.on_packs - k.packs_back;
      const spent = (granted.get(p) ?? 0) - Number(c.balance);
      if (spent !== onBookings) {
        fail(
          `${
            nameOf(p)
          }: ${spent} cents of account credit are gone from the balance, but ${onBookings} are on bookings and packs`,
        );
      }
    }
  }

  // Let everything finish: Stripe answers again, deliveries and pack refunds are retried, the workers run until nothing
  // is owed. Then every payment Stripe took is kept for exactly what it paid for, and the rest returned.
  async function settle() {
    faultRate = 0;
    const unsettled = await rows();
    try {
      await settleSteps();
    } finally {
      noteMoves(unsettled, await rows());
    }
  }
  async function settleSteps() {
    stripe.failRefunds = 0;
    for (const [intent, d] of disputes) if (d.status === "open") log.push(`settle: ${await decide(intent)}`);
    for (let i = 0; i < 5; i++) {
      for (const s of [...stalled]) await deliver(s);
      await rpc("expire_holds", {});
      await sendOwedRefunds(deps, 50);
      const planned = await sql`select id from public.pack_purchases where user_id = any(${players}) and status = 'paid'
                                and refund_planned_at is not null`;
      for (const pp of planned) await packRefund(deps, { purchaseId: pp.id, actor: coach }).catch(() => {});
    }
    if (refundRetried()) count("refund retried after Stripe dropped it");
    for (const s of stalled) fail(`Stripe's delivery of ${s.intent} still fails after the run settled`);
    const [owed] =
      await sql`select count(*)::int as n from public.refunds_due() d join public.signups s on s.id = d.signup_id
                             where s.practice_id = any(${practiceIds})`;
    if (owed.n) fail(`${owed.n} refunds are still owed after the run settled`);
    const [stuck] = await sql`select count(*)::int as n from public.pack_purchases where user_id = any(${players})
                              and status = 'paid' and refund_planned_at is not null`;
    if (stuck.n) fail(`${stuck.n} pack refunds are still unfinished after the run settled`);
    const after = await rows();
    await checkMoney(after);
    const ledgerMatches = async (intent: string) => {
      const [ledger] = await sql`select public.refunded_so_far(${intent}) as back`;
      if (Number(ledger.back) !== stripe.refundedSoFar(intent) + takenBack(intent)) {
        fail(
          `payment ${intent}: the database records ${ledger.back} cents returned, Stripe ${
            stripe.refundedSoFar(intent)
          } and the bank ${takenBack(intent)}`,
        );
      }
    };
    const takenBack = (intent: string) => disputes.get(intent)?.status === "lost" ? disputes.get(intent)!.amount : 0;
    // 16. Nobody gets more back than they paid, by refund and through their bank together.
    for (const s of [...paid, ...packPays]) {
      const back = stripe.refundedSoFar(s.intent) + takenBack(s.intent);
      if (back > s.amount) fail(`payment ${s.intent}: ${back} of ${s.amount} cents went back`);
    }
    // 12. Every booking payment keeps exactly its booking's share: all of it for a confirmed booking, what the
    //     cancellation didn't refund for a cancelled one, and nothing if it pays for no booking.
    for (const s of paid) {
      const kept = s.amount - stripe.refundedSoFar(s.intent);
      const booking = after.find((r) => r.stripe_payment_intent === s.intent);
      // Disputed before the app could send it back, and won by the club: an admin is told to.
      if (!booking && disputes.get(s.intent)?.status === "won" && kept > 0) {
        const [told] = await sql`select 1 from public.dispute_problems() where payment_intent = ${s.intent}`;
        if (!told) fail(`payment ${s.intent} pays for no booking and no admin is told`);
        continue;
      }
      const should = !booking
        ? 0
        : booking.status === "confirmed"
        ? s.amount
        : s.amount - Math.floor((s.amount * (booking.refund_pct ?? 0)) / 100);
      const byHand = adminRefunded.has(s.intent); // then the club can keep less than its share, never more
      if (takenBack(s.intent) ? false : byHand ? kept > should : kept !== should) {
        const what = !booking
          ? "pays for no booking"
          : `pays for a ${booking.status} booking (refund ${booking.refund_pct ?? 0}%)`;
        fail(
          `payment ${s.intent}: the club kept ${kept} of ${s.amount} cents and it ${what}, so it should keep ${should}`,
        );
      }
      await ledgerMatches(s.intent);
    }
    // 13. Every pack payment keeps the price less the pack's refund, or nothing if it bought no pack.
    for (const s of packPays) {
      const kept = s.amount - stripe.refundedSoFar(s.intent);
      const [pp] = await sql`select refund_cents from public.pack_purchases where payment_intent = ${s.intent}`;
      const should = pp ? s.amount - (pp.refund_cents ?? 0) : 0;
      if (!takenBack(s.intent) && kept !== should) {
        fail(`pack payment ${s.intent}: the club kept ${kept} of ${s.amount} cents, should keep ${should}`);
      }
      await ledgerMatches(s.intent);
    }
    // 14. A pack refund returns the unused sessions' share of everything paid for it, and takes those sessions away.
    const packs =
      await sql`select p.*, c.granted from public.pack_purchases p left join public.credits c on c.id = p.credit_id
                            where p.user_id = any(${players}) and p.status in ('paid', 'refunded')`;
    for (const pp of packs) {
      const at = `${nameOf(pp.user_id)}'s pack`;
      if (pp.status === "paid" && pp.granted !== PACK_SESSIONS) {
        fail(`${at} gives ${pp.granted} sessions, not ${PACK_SESSIONS}`);
      }
      if (pp.status !== "refunded") continue;
      const share = Math.round(((pp.amount_cents + pp.credit_cents) * pp.refunded_sessions) / pp.sessions);
      if (pp.refund_cents + pp.refund_credit_cents !== share) {
        fail(
          `${at} was refunded ${pp.refund_cents} to the card and ${pp.refund_credit_cents} as credit for ${pp.refunded_sessions} unused sessions, should total ${share}`,
        );
      }
      const left = PACK_SESSIONS - pp.refunded_sessions;
      if (left > 0 && pp.granted !== left) {
        fail(`${at} kept ${pp.granted} sessions after refunding ${pp.refunded_sessions} of ${PACK_SESSIONS}`);
      }
    }
    // 15. A cancelled booking gives back its refund share of the account credit on it, once.
    for (const r of after.filter((r) => r.status === "cancelled" && r.credit_cents > 0)) {
      const [back] = await sql`select coalesce(sum(cents), 0)::int as n from public.account_credit
                               where signup_id = ${r.id} and reason = 'refund'`;
      const should = Math.floor((r.credit_cents * (r.refund_pct ?? 0)) / 100);
      if (back.n !== should) {
        fail(
          `${
            nameOf(r.user_id)
          }'s cancelled booking had ${r.credit_cents} cents of credit on it and got ${back.n} back, should be ${should} (refund ${
            r.refund_pct ?? 0
          }%)`,
        );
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
    for (const [i, seed] of SEEDS.entries()) {
      const found = await run(seed);
      problems.push(...found);
      // A wide search can run for an hour: say what it finds as it goes.
      if (found.length) console.log(found.join("\n"));
      if (SEEDS.length > 100 && i % 50 === 49) console.log(`${i + 1} of ${SEEDS.length} runs done`);
    }
  } finally {
    console.error = logError;
  }
  if (problems.length) throw new Error(`${problems.length} rule(s) broken:\n${problems.join("\n")}`);
  if (SEEDS.length > 1) {
    const missed = MUST_REACH.filter((what) => !reached.get(what));
    if (missed.length) {
      throw new Error(
        `The runs never reached: ${missed.join(", ")}. Reached: ${JSON.stringify(Object.fromEntries(reached))}`,
      );
    }
  }
  console.log(`reached: ${JSON.stringify(Object.fromEntries(reached))}`);
  console.log(`status changes: ${JSON.stringify(Object.fromEntries(moves))}`);
  // The booking diagram is the code's real behaviour: nothing undrawn happens, and nothing drawn is unreachable.
  const drawn = bookingDiagram().moves;
  const undrawn = [...moves.keys()].filter((m) => !drawn.has(m));
  if (undrawn.length) {
    throw new Error(`Status changes not in docs/booking-state-transitions.md's diagram: ${undrawn.join(", ")}`);
  }
  if (SEEDS.length > 1) {
    const unseen = [...drawn].filter((m) => !moves.has(m));
    if (unseen.length) throw new Error(`The diagram draws moves the runs never made: ${unseen.join(", ")}`);
  }
});
