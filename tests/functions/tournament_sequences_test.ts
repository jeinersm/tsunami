// Random tournament histories against a real local Postgres with all migrations. Only Stripe is faked.
// Players answer, drop out, change position, pay and dispute; coaches change limits, dates, prices, teams and the cost
// per team, give and take spots, mark people paid and refund; days pass; Stripe's messages arrive late, twice or never
// at first. After every step the roster rules must hold, and at the end every payment is either kept for a spot (or for
// one nobody has taken yet) or back with the player, to the cent.
// A failure prints its seed and steps. Repeat it with SEQUENCE_FROM=<seed> SEQUENCE_RUNS=1, or run more: SEQUENCE_RUNS=500.
// Run: deno task test:functions
import { settleTournaments, tournamentCheckout } from "../../supabase/functions/_shared/tournament.ts";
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

const FROM = Number(Deno.env.get("SEQUENCE_FROM") ?? 1);
const RUNS = Number(Deno.env.get("SEQUENCE_RUNS") ?? 30);
const STEPS = Number(Deno.env.get("SEQUENCE_STEPS") ?? 70);
const sql: Sql = await freshDatabase(`tsunami_fn_tournaments${Deno.env.get("SEQUENCE_FROM") ?? ""}`);
const rpc = rpcFor(sql);
const ROLES = ["field", "goalie"] as const;

// What the app may answer to a step that isn't allowed right now.
const EXPECTED = [
  /isn't taking (answers|payments) yet/,
  /The reply date has passed/,
  /You answered In as a/,
  /has no (field|goalie) spots/,
  /has started/,
  /You need a spot on the roster to pay/,
  /already paid/,
  /team assignment needs to be published/,
  /no longer on this list/,
  /need a spot on the roster first/,
  /has no price/,
  /They paid by card/,
  /Players have already (paid|answered)/,
  /Enter the cost per team first/,
  /Add a player to the roster first/,
  /at least 3 days to pay/,
  /Set the pay-by date first/,
  /Put every player on a team first/,
  /Set two or more teams first/,
  /The roster changed/,
  /Set a pay-by date that hasn't passed/,
  /date before the start date/,
  /only for tournaments the club enters as a team/,
  /already completed\. Wait for payment/,
  /disputed|charged back/,
  /They disputed this payment/,
  /left to refund|already been refunded|already in progress|Stripe is unreachable|Insufficient funds/,
];

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] };
}
const reached = new Map<string, number>();
const count = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);

type Pay = { intent: string; amount: number; who: string; tp: string; event: Record<string, unknown> };
type Roster = { user_id: string; role: string | null; status: string | null };
type Row = {
  id: string;
  user_id: string;
  status: string;
  method: string;
  role: string;
  amount_cents: number;
  payment_intent: string | null;
};

async function run(seed: number): Promise<string[]> {
  const rnd = random(seed);
  const stripe = new FakeStripe();
  const problems: string[] = [];
  const log: string[] = [];
  const answers: string[] = [];
  const fail = (rule: string) =>
    problems.push(
      `seed ${seed}, step ${log.length}: ${rule}\n  steps: ${log.join(" → ")}` +
        (answers.length ? `\n  webhook: ${[...new Set(answers)].slice(0, 6).join(" | ")}` : ""),
    );
  const faults = random(seed + 7919);
  let lossRate = seed % 3 ? 0 : 0.05;
  const shakyRpc = (async (fn: string, args: Record<string, unknown>) => {
    const lost = lossRate > 0 && faults.next() < lossRate;
    if (lost && faults.next() < 0.5) throw new Error(`lost before ${fn}`);
    // deno-lint-ignore no-explicit-any
    const out = await (rpc as any)(fn, args);
    if (lost) throw new Error(`lost after ${fn}`);
    return out;
  }) as typeof rpc;
  const handle = makeWebhookHandler({
    stripe: stripe.asStripe(),
    rpc: shakyRpc,
    webhookSecret: WEBHOOK_SECRET,
    cryptoProvider,
    log: (what: string, why: unknown) => answers.push(`${what}: ${why}`),
  });
  const stalled: Record<string, unknown>[] = [];
  const deliver = async (e: Record<string, unknown>) => {
    const res = await handle(await stripe.signedRequest(e));
    if (res.status !== 200) {
      answers.push(`${res.status} ${await res.text()}`);
      count("message refused");
      if (!stalled.includes(e)) stalled.push(e);
    } else if (stalled.includes(e)) stalled.splice(stalled.indexOf(e), 1);
    return res.status;
  };

  const coach = await player(sql, "Coach");
  await sql`update public.profiles set role = 'admin' where id = ${coach}`;
  const players: string[] = [];
  for (const n of ["Ana", "Ben", "Cal", "Dee", "Eli", "Fay", "Gus"]) players.push(await player(sql, n));
  const name = (id: string) => `p${players.indexOf(id)}`;
  const as = async <T>(who: string, q: (tx: Sql) => Promise<T>, staff = false): Promise<T> =>
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${
        JSON.stringify({ sub: who, role: "authenticated", ...(staff ? { aal: "aal2" } : {}) })
      }, true)`;
      return await q(tx as unknown as Sql);
    }) as T;
  const byCoach = <T>(q: (tx: Sql) => Promise<T>) => as(coach, q, true);

  const day = async (n: number) => (await sql`select (public.pacific_today() + ${n}::int)::text as d`)[0].d as string;
  // The plan for this tournament, which a coach's edits change. Dates are days from today.
  const kind = rnd.pick(["price", "price", "share", "individual"]);
  const plan = {
    start: 20,
    reply: 4,
    pay: 8,
    refund: 9 as number | null,
    price: 6000,
    fee: kind === "share" ? 50000 : null as number | null,
    teams: rnd.pick([1, 2]),
    individual: kind === "individual",
    field: 2,
    goalie: 1,
  };
  let id: string | null = null;
  const save = async () => {
    const d = (n: number | null) => n === null ? Promise.resolve(null) : day(n);
    const [starts, reply, pay, refund] = [
      await d(plan.start),
      await d(plan.reply),
      await d(plan.pay),
      await d(plan.refund),
    ];
    const [end] = await sql`select (${starts}::date + 1)::text as d`;
    const r = await byCoach((tx) =>
      tx`select public.coach_save_tournament(p_name => 'Bay Open', p_starts_on => ${starts}::date,
        p_ends_on => ${end.d}::date, p_id => ${id}::uuid, p_price_cents => ${plan.fee ? null : plan.price}::int,
        p_response_due_on => ${reply}::date, p_payment_due_on => ${pay}::date, p_field_cap => ${plan.field},
        p_goalie_cap => ${plan.goalie}, p_team_count => ${plan.teams}, p_refund_until => ${refund}::date,
        p_individual_entry => ${plan.individual}, p_team_fee_cents => ${plan.fee ?? 0}::int) as id`
    );
    id = r[0].id as string;
  };
  await save();

  const pays: Pay[] = [];
  const pages = new Map<string, { who: string; tp: string }>(); // open Stripe pages by session
  const disputes = new Map<string, { id: string; status: "open" | "won" | "lost"; amount: number }>();
  const mustReturn = new Set<string>(); // payments of players who left while the refund date allowed it
  const failedRefund = new Set<string>();
  const asCredit = new Map<string, number>();
  const roster = async () =>
    (await sql`select user_id, role, status from public.tournament_players where tournament_id = ${id}
               order by said_in_at, user_id`) as unknown as Roster[];
  const payments = async () =>
    (await sql`select id, user_id, status, method, role, amount_cents, payment_intent
               from public.tournament_payments where tournament_id = ${id}`) as unknown as Row[];
  const settle = (limit = 50, calls: typeof rpc = rpc) =>
    // deno-lint-ignore no-explicit-any
    settleTournaments({ rpc: calls, stripe: stripe as any }, limit);

  const actions: Record<string, () => Promise<string | void>> = {
    answer: async () => {
      const who = rnd.pick(players), role = rnd.pick(["field", "field", "goalie"]);
      const what = rnd.pick(["in", "in", "in", "out", "maybe"]);
      const r = await as(
        who,
        (tx) => tx`select public.answer_tournament(${id}, ${what}, ${what === "in" ? role : null}) as r`,
      );
      return `${name(who)} ${what} ${what === "in" ? role : ""} ${r[0].r.status ?? ""}`;
    },
    openPage: async () => {
      const with_spot = (await roster()).filter((r) => r.status === "spot");
      const who = with_spot.length && rnd.next() < 0.9 ? rnd.pick(with_spot).user_id : rnd.pick(players);
      const out = await tournamentCheckout(
        // deno-lint-ignore no-explicit-any
        { rpc: shakyRpc, stripe: stripe as any, customer: async () => `cus_${who.slice(0, 8)}` },
        { id: who, email: "player@example.test" },
        id!,
        "https://signup.example.test",
      );
      if (out.problem) throw new Error(out.problem);
      const session = out.url!.split("/").pop()!;
      const [tp] = await sql`select id from public.tournament_payments where stripe_session_id = ${session}`;
      if (!tp) {
        fail(`the page ${session} isn't saved on any payment`);
        return;
      }
      pages.set(session, { who, tp: tp.id });
      return name(who);
    },
    pay: async () => {
      const open: string[] = [];
      for (const s of pages.keys()) if ((await stripe.checkout.sessions.retrieve(s)).status === "open") open.push(s);
      if (!open.length) return "no page";
      const s = rnd.pick(open), { who, tp } = pages.get(s)!;
      const session = await stripe.checkout.sessions.retrieve(s);
      session.status = "complete";
      session.payment_status = "paid";
      const intent = uniq("pi"), amount = session.amount_total as number;
      stripe.amounts.set(intent, amount);
      const e = event("checkout.session.completed", {
        ...session,
        mode: "payment",
        client_reference_id: tp,
        metadata: { kind: "tournament", tournament_payment_id: tp, user_id: who },
        payment_intent: intent,
      });
      pays.push({ intent, amount, who, tp, event: e });
      count("paid");
      if (rnd.next() < 0.2) {
        stalled.push(e);
        return `${name(who)} ${amount}, message late`;
      }
      return `${name(who)} ${amount} ${await deliver(e)}`;
    },
    messages: async () => {
      if (stalled.length) return String(await deliver(rnd.pick(stalled)));
      if (!pays.length) return "none";
      return `again ${await deliver(rnd.pick(pays).event)}`;
    },
    worker: async () => {
      const r = rnd.next();
      if (r < 0.15) stripe.failRefunds = 1;
      else if (r < 0.25) stripe.refuseRefunds = 1;
      else if (r < 0.3) stripe.nextRefundStatus = "failed";
      const before = stripe.refundsMade.length;
      let out;
      try {
        out = await settle(50, shakyRpc);
      } catch (e) {
        if (!/^lost/.test((e as Error).message)) throw e;
        return (e as Error).message;
      } finally {
        stripe.failRefunds = stripe.refuseRefunds = 0;
        if (stripe.nextRefundStatus === null && r >= 0.25 && r < 0.3) {
          failedRefund.add(stripe.refundsMade[before].params.payment_intent as string);
          count("refund failed");
        }
        stripe.nextRefundStatus = null;
      }
      return JSON.stringify(out);
    },
    days: async () => {
      const n = rnd.pick([1, 1, 2, 3]);
      await sql`update public.tournaments set starts_on = starts_on - ${n}::int, ends_on = ends_on - ${n}::int,
        response_due_on = response_due_on - ${n}::int, payment_due_on = payment_due_on - ${n}::int,
        refund_until = refund_until - ${n}::int, teams_published_at = teams_published_at - make_interval(days => ${n}),
        announced_at = announced_at - make_interval(days => ${n}) where id = ${id}`;
      await sql`alter table public.tournament_players disable trigger user`;
      await sql`update public.tournament_players set spot_at = spot_at - make_interval(days => ${n}),
        said_in_at = said_in_at - make_interval(days => ${n}),
        payment_hold_released_at = payment_hold_released_at - make_interval(days => ${n}) where tournament_id = ${id}`;
      await sql`alter table public.tournament_players enable trigger user`;
      plan.start -= n;
      plan.reply -= n;
      plan.pay -= n;
      if (plan.refund !== null) plan.refund -= n;
      const changed = await sql`select public.run_tournament_payments() as n`;
      if (changed[0].n) count("the morning run changed something");
      return `+${n}, start in ${plan.start}, ${changed[0].n} changed`;
    },
    edit: async () => {
      const was = { ...plan };
      const what = rnd.pick(["price", "caps", "caps", "dates", "fee", "teams", "individual"]);
      if (what === "price") plan.price = rnd.pick([4000, 6000, 7500]);
      if (what === "caps") [plan.field, plan.goalie] = [rnd.pick([1, 2, 3, 4]), rnd.pick([0, 1, 2])];
      if (what === "dates") {
        plan.pay = rnd.pick([1, 3, 5]);
        plan.refund = rnd.pick([-1, 0, 2, 6]);
        plan.reply = rnd.pick([-1, 1, 3]);
      }
      if (what === "fee" && plan.fee) plan.fee = rnd.pick([50000, 40000]);
      if (what === "teams") plan.teams = rnd.pick([1, 2]);
      if (what === "individual" && !plan.fee) plan.individual = !plan.individual;
      try {
        await save();
      } catch (e) {
        Object.assign(plan, was);
        throw e;
      }
      return `${what} ${JSON.stringify(plan)}`;
    },
    share: async () => {
      if (!plan.fee) return "no cost per team";
      const n = (await roster()).filter((r) => r.status === "spot").length;
      const cents = n ? Math.ceil((plan.fee * plan.teams) / n) : 0;
      await byCoach((tx) => tx`select public.coach_set_tournament_share(${id}, ${cents})`);
      count("share set");
      return String(cents);
    },
    teams: async () => {
      const spots = (await roster()).filter((r) => r.status === "spot");
      if (plan.teams > 1) {
        const teams = Object.fromEntries(spots.map((r) => [r.user_id, rnd.pick([1, 2])]));
        await byCoach((tx) => tx`select public.coach_set_tournament_teams(${id}, ${tx.json(teams)})`);
      }
      const show = rnd.next() < 0.85;
      await byCoach((tx) => tx`select public.coach_publish_tournament_teams(${id}, ${show})`);
      return show ? "published" : "hidden";
    },
    give: async () => {
      const who = rnd.pick(players), role = rnd.pick(ROLES);
      await byCoach((tx) => tx`select public.coach_give_tournament_spot(${id}, ${who}, ${role})`);
      return `${name(who)} ${role}`;
    },
    remove: async () => {
      const who = rnd.pick(players);
      await byCoach((tx) => tx`select public.coach_remove_tournament_player(${id}, ${who})`);
      return name(who);
    },
    markPaid: async () => {
      const who = rnd.pick(players), yes = rnd.next() < 0.7;
      await byCoach((tx) => tx`select public.coach_mark_tournament_paid(${id}, ${who}, ${yes})`);
      count(yes ? "marked paid" : "unmarked");
      return `${name(who)} ${yes}`;
    },
    refund: async () => {
      if (!pays.length) return "no payment";
      const p = rnd.pick(pays);
      const [row] = await sql`select id from public.payments where stripe_id = ${p.intent} and kind <> 'refund'`;
      if (!row) return "not recorded";
      const left = p.amount - stripe.refundedSoFar(p.intent) - (asCredit.get(p.intent) ?? 0);
      const amount = rnd.pick([1000, left, left]);
      if (amount <= 0) return "nothing left";
      if (rnd.next() < 0.3) {
        await byCoach((tx) => tx`select public.coach_refund_as_credit(${row.id}, ${amount}, null)`);
        asCredit.set(p.intent, (asCredit.get(p.intent) ?? 0) + amount);
        count("returned as credit");
        return `${amount} of ${name(p.who)}'s as credit`;
      }
      // deno-lint-ignore no-explicit-any
      await coachRefund({ stripe: stripe as any, rpc }, {
        paymentId: row.id,
        amount,
        requestId: crypto.randomUUID(),
        actor: coach,
      });
      count("admin refund");
      return `${amount} of ${name(p.who)}'s ${p.intent}`;
    },
    dispute: async () => {
      const open = [...disputes].find(([, d]) => d.status === "open");
      let intent: string;
      if (open) {
        intent = open[0];
        open[1].status = rnd.pick(["won", "lost"]);
        if (open[1].status === "won") stripe.disputed.delete(intent);
      } else {
        const free = pays.filter((p) => !disputes.has(p.intent) && stripe.refundedSoFar(p.intent) < p.amount);
        if (!free.length) return "nothing";
        intent = rnd.pick(free).intent;
        const p = pays.find((p) => p.intent === intent)!;
        disputes.set(intent, { id: uniq("dp"), status: "open", amount: p.amount - stripe.refundedSoFar(intent) });
        stripe.disputed.add(intent);
      }
      const d = disputes.get(intent)!;
      count(`dispute ${d.status}`);
      const e = event(d.status === "open" ? "charge.dispute.created" : "charge.dispute.closed", {
        id: d.id,
        object: "dispute",
        charge: `ch_${intent}`,
        payment_intent: intent,
        amount: d.amount,
        currency: "usd",
        reason: "general",
        status: d.status === "open" ? "needs_response" : d.status,
        evidence_details: { due_by: Math.floor(Date.now() / 1000) + 7 * 86400 },
      });
      if (rnd.next() < 0.3) {
        stalled.push(e);
        return `${d.status} ${intent}, message late`;
      }
      return `${d.status} ${intent} ${await deliver(e)}`;
    },
    close: async () => {
      if (rnd.next() < 0.8) return "not now";
      const who = rnd.pick(players);
      await sql`update public.profiles set closed_at = now() where id = ${who}`;
      await sql`update public.profiles set closed_at = null where id = ${who}`;
      count("account closed");
      return name(who);
    },
  };

  const weights: [string, number][] = [
    ["answer", 9],
    ["openPage", 8],
    ["pay", 7],
    ["messages", 3],
    ["worker", 4],
    [
      "days",
      2,
    ],
    ["edit", 3],
    ["share", 3],
    ["teams", 3],
    ["give", 2],
    ["remove", 2],
    ["markPaid", 1],
    ["refund", 2],
    [
      "dispute",
      1,
    ],
    ["close", 1],
  ];
  const bag = weights.flatMap(([a, n]) => Array(n).fill(a) as string[]);

  const mail =
    async () => (await sql`select user_id, subject, body from public.email_outbox where user_id = any(${players})
      order by id`);
  const check = async (before: Roster[], paidBefore: Row[], sentBefore: number) => {
    const now = await roster(), rows = await payments();
    if (plan.start > 0) {
      for (const role of ROLES) {
        const spots = now.filter((r) => r.role === role && r.status === "spot").length;
        const waiting = now.filter((r) => r.role === role && r.status === "waitlist").length;
        const cap = plan[role];
        if (waiting && spots < cap) fail(`${waiting} wait for a ${role} spot while ${spots} of ${cap} are taken`);
      }
    }
    for (const who of players) {
      const has = now.find((r) => r.user_id === who)?.status === "spot";
      const had = before.find((r) => r.user_id === who)?.status === "spot";
      const mine = rows.filter((r) => r.user_id === who);
      const kept = mine.filter((r) => ["paid", "dropped"].includes(r.status));
      if (kept.length > 1) fail(`${name(who)} has ${kept.length} payments kept at once`);
      if (!has && mine.some((r) => r.status === "paid")) {
        fail(`${name(who)} has no spot, but their payment counts as paid`);
      }
      if (has && mine.some((r) => r.status === "dropped")) {
        fail(`${name(who)} has a spot, and their money waits for someone to take it`);
      }
      if (had && !has) {
        const was = paidBefore.find((r) => r.user_id === who && r.status === "paid" && r.method === "card");
        const inTime = plan.fee === null && (plan.refund === null || plan.refund >= 0);
        if (was?.payment_intent && inTime) mustReturn.add(was.payment_intent);
        if (was && inTime) count("left in time after paying");
        if (was && !inTime) count("left too late after paying");
      }
    }
    const sent = (await mail()).slice(sentBefore).map((m) => `${name(m.user_id)} "${m.subject}": ${m.body}`);
    const twice = sent.find((m, i) => sent.indexOf(m) !== i);
    if (twice) fail(`the same email twice in one step: ${twice.slice(0, 160)}`);
  };

  for (let i = 0; i < STEPS && !problems.length; i++) {
    const what = rnd.pick(bag);
    const before = await roster(), paidBefore = await payments(), sent = (await mail()).length;
    try {
      log.push(`${what}(${await actions[what]() ?? ""})`);
    } catch (e) {
      const why = (e as Error).message;
      log.push(`${what}: ${why}`);
      if (/^lost/.test(why)) continue;
      if (!EXPECTED.some((x) => x.test(why))) fail(`unexpected error: ${why}`);
    }
    await check(before, paidBefore, sent);
  }

  // Everything settles: disputes end, late messages arrive, and the hourly run finishes its work.
  lossRate = 0;
  for (const [, d] of disputes) if (d.status === "open") await actions.dispute();
  for (let i = 0; i < 6 && stalled.length; i++) for (const e of [...stalled]) await deliver(e);
  if (stalled.length) fail(`${stalled.length} of Stripe's messages never get through`);
  let last = await settle();
  for (let i = 0; i < 3; i++) last = await settle();
  if (last.failed || last.refunded) fail(`the hourly run never finishes: ${JSON.stringify(last)}`);
  const rows = await payments(), now = await roster();
  for (const s of pages.keys()) {
    const tp = rows.find((r) => r.id === pages.get(s)!.tp);
    const open = (await stripe.checkout.sessions.retrieve(s)).status === "open";
    const [holds] =
      await sql`select 1 from public.tournament_payments where stripe_session_id = ${s} and status = 'open'`;
    if (open && !holds) {
      fail(`${name(pages.get(s)!.who)}'s payment page is still open for a payment that is ${tp?.status}`);
    }
  }
  for (const p of pays) {
    const row = rows.find((r) => r.payment_intent === p.intent);
    if (!row) {
      fail(`${name(p.who)}'s payment ${p.intent} isn't on the tournament`);
      continue;
    }
    const [book] = await sql`select coalesce(sum(amount_cents) filter (where kind <> 'refund'), 0)::int as paid,
      -coalesce(sum(amount_cents) filter (where kind = 'refund'), 0)::int as back
      from public.payments where payment_intent = ${p.intent} or refund_for = ${p.intent}`;
    const back = stripe.refundedSoFar(p.intent), credit = asCredit.get(p.intent) ?? 0;
    const lost = disputes.get(p.intent)?.status === "lost";
    const at = `${name(p.who)}'s ${p.amount} (${p.intent}, ${row.status})`;
    if (book.paid !== p.amount) fail(`${at}: the books say ${book.paid} was paid`);
    if (!lost && book.back !== back) fail(`${at}: the books say ${book.back} went back, Stripe ${back}`);
    if (back + credit > p.amount) fail(`${at}: ${back} refunded and ${credit} given as credit`);
    if (lost || failedRefund.has(p.intent)) continue;
    const left = p.amount - back - credit;
    if ((row.status === "refund" || row.status === "closed") && left) fail(`${at}: ${left} never went back`);
    if (mustReturn.has(p.intent) && left) fail(`${at}: they left in time and ${left} never went back`);
    if (row.status === "paid" && !left) fail(`${at}: it still counts as paid with nothing left of it`);
  }
  for (const r of now.filter((r) => r.status === "spot")) {
    const paid = rows.filter((x) => x.user_id === r.user_id && x.status === "paid");
    if (paid.length > 1) fail(`${name(r.user_id)} paid twice`);
  }
  // Money is only kept from someone without a spot while nobody has taken it.
  await sql`delete from public.tournaments where id = ${id}`.catch(() => {});
  return problems;
}

Deno.test("generated tournament histories keep the roster and payment rules", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async () => {
  const problems: string[] = [];
  const quiet = console.error;
  console.error = (...a: unknown[]) => /tournament (payment|checkout)/.test(String(a[0])) || quiet(...a);
  try {
    for (let seed = FROM; seed < FROM + RUNS; seed++) {
      const found = await run(seed);
      problems.push(...found);
      if (found.length && RUNS > 30) console.log(found[0]);
    }
  } finally {
    console.error = quiet;
  }
  console.log(`reached: ${JSON.stringify(Object.fromEntries(reached))}`);
  if (problems.length) throw new Error(`${problems.length} rule(s) broken:\n${problems.slice(0, 12).join("\n")}`);
});
