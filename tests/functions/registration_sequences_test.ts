// Random histories of signing up and paying, through the Edge Functions as they are deployed and the database functions
// the site calls. New players make an account, hold a first spot and finish their details; players and members book,
// wait, claim offered spots, change position, pay, cancel and close their account; admins add people at the door, mark
// them paid, charge saved cards, give and take back credits, make people Complimentary, block them, refund, and cancel
// practices; time passes; Stripe's messages come late or twice. After every step the books must balance: each booking is
// paid, covered, owed or free, and every cent of account credit and card money is where it should be.
// A failure prints its seed and steps. Repeat it with SEQUENCE_FROM=<seed> SEQUENCE_RUNS=1, or run more: SEQUENCE_RUNS=500.
// Run: deno task test:functions
import { event, player, type Sql, uniq } from "./harness.ts";
import { type Answer, CRON_TOKEN, liveFunctions } from "./live_functions.ts";

const FROM = Number(Deno.env.get("SEQUENCE_FROM") ?? 1);
const RUNS = Number(Deno.env.get("SEQUENCE_RUNS") ?? 25);
const STEPS = Number(Deno.env.get("SEQUENCE_STEPS") ?? 90);
const live = await liveFunctions(`tsunami_fn_registration${Deno.env.get("SEQUENCE_FROM") ?? ""}`);
const { sql, stripe, call, signIn } = live;
await sql`update public.settings set cancel_hours = 3, full_refund_hours = 24, late_refund_pct = 50, quiet_start = null,
          quiet_end = null`;
const ROLES = ["field", "field", "goalie"] as const;

// What the app may answer to a step that isn't allowed right now.
const EXPECTED = [
  /already signed up/,
  /You owe \$/,
  /has started and is full|has already ended|closed \d+ days? after it started|This has been canceled|This was canceled/,
  /cannot sign up right now/,
  /New players can book/,
  /on your Account page/i,
  /Add your name, phone number/,
  /(Accept|Agree to|Sign|Please fill in|Finish|Add) /,
  /no longer held for you|Your hold on this spot expired|not waiting for payment/,
  /no longer on this waitlist|still go to the next person|claimed that spot first/,
  /list is full|cannot be changed|no goalie spots/,
  /Already canceled|you can't cancel it/,
  /Check-in (has not opened|opens 30|closed a day)|already on the list|They are not on the list/,
  /can't get in the water yet/,
  /account is blocked/,
  /Nothing is owed|have no saved card|not allowed Tsunami to charge|was declined|already settled/,
  /They have a paid membership until|not on Complimentary/,
  /You're signed up for|Close|Pay it first|answered In/,
  /left to refund|already been refunded|already in progress|still processing|disputed/,
  /No account for that player|That account is closed|Sign in first|closed/,
  /already completed|Payment terms changed/,
  /Signups have not opened/,
  /was just used or taken back/,
  /Your payment just went through/,
  /No such credits/,
];
const LOST =
  /connection lost|The refund did not go through|tried again|went wrong|try again|Try again|couldn't|Couldn't|^50\d$/;
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] };
}
const reached = new Map<string, number>();
const count = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);

type Row = {
  id: string;
  practice_id: string;
  user_id: string;
  role: string;
  status: string;
  paid_via: string | null;
  amount_cents: number | null;
  credit_cents: number;
  credit_id: string | null;
  owed: boolean;
  held: boolean;
  refund_pct: number | null;
  stripe_payment_intent: string | null;
  checked_in_at: Date | null;
};
type Pay = { intent: string; amount: number; who: string; signup: string; event?: Record<string, unknown> };

async function run(seed: number): Promise<string[]> {
  const rnd = random(seed);
  const problems: string[] = [], log: string[] = [];
  const fail = (rule: string) =>
    problems.push(`seed ${seed}, step ${log.length}: ${rule}\n  steps: ${log.join(" → ")}`);

  const as = async <T>(who: string, q: (tx: Sql) => Promise<T>, staff = false): Promise<T> =>
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${
        JSON.stringify({ sub: who, role: "authenticated", ...(staff ? { aal: "aal2" } : {}) })
      }, true)`;
      return await q(tx as unknown as Sql);
    }) as T;
  const admin = await player(sql, "Admin");
  await sql`update public.profiles set role = 'admin' where id = ${admin}`;
  const adminToken = signIn(admin, true);
  const byAdmin = <T>(q: (tx: Sql) => Promise<T>) => as(admin, q, true);
  const ok = (r: Answer) => {
    if (r.status >= 400) throw new Error(String(r.body.error ?? r.status));
    return r.body;
  };

  // In every third history, one database call in 30 is lost on the way there or on the way back.
  let lossy = seed % 3 === 2;
  const faults = random(seed + 7919);
  let charging: number | null = null; // how many cards had been charged when this one started
  live.loseAnswers(() => {
    // Much more often right after a card was charged, which is when it matters most.
    const odds = charging !== null && stripe.intentsMade.length > charging ? 1 / 2 : 1 / 30;
    if (!lossy || faults.next() >= odds) return;
    count("database answer lost");
    return faults.next() < 0.5 ? "before" : "after";
  });

  const players: string[] = [];
  const names = new Map<string, string>();
  const join = (id: string, name: string) => (players.push(id), names.set(id, name));
  for (const n of ["Ana", "Ben", "Cal", "Dee"]) join(await player(sql, n), n);
  // Someone who has only made an account.
  const fresh = async (name: string) => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, raw_user_meta_data)
              values (${id}, ${`${name.toLowerCase()}.${id.slice(0, 6)}@example.test`}, ${sql.json({})})`;
    join(id, name);
  };
  await fresh("New");
  await fresh("Nia");
  const name = (id: string) => names.get(id) ?? "?";

  const practices: string[] = [];
  for (const hours of [-1, 0.3, 2.5, 10, 60]) {
    const [p] = await sql`insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at)
      values (${uniq("Pool")}, now() + ${hours}::float8 * interval '1 hour', now() + ${
      hours + 2
    }::float8 * interval '1 hour', ${rnd.pick([1, 2])}, 1,
              now() - interval '9 days') returning id`;
    practices.push(p.id as string);
  }
  const label = (p: string) => "ABCDE"[practices.indexOf(p)];
  const [plan] = await sql`insert into public.plans (name, amount_cents, interval, practices_per_month)
    values (${uniq("Monthly")}, 9000, 'month', 2) returning id`;
  const [code] = await sql`insert into public.discount_codes (code, percent_off, max_uses, for_practices)
    values (${"REG" + uniq("").replace(/[^a-z0-9]/gi, "").toUpperCase()}, 20, 2, true) returning code`;

  const rows = async () =>
    (await sql`select id, practice_id, user_id, role, status, paid_via, amount_cents, credit_cents, credit_id,
      owed_since is not null and paid_via is null as owed, status = 'pending' and hold_expires_at > now() as held,
      refund_pct, stripe_payment_intent, checked_in_at from public.signups
      where practice_id = any(${practices}) order by created_at, id`) as unknown as Row[];
  const active = (r: Row) => ["pending", "confirmed", "waitlist"].includes(r.status);
  const some = async (test: (r: Row) => boolean) => {
    // Someone who closed their account can't do anything more, even with a few minutes left on a hold.
    const found = (await rows()).filter((r) => players.includes(r.user_id) && test(r));
    return found.length ? rnd.pick(found) : null;
  };
  const at = (r: Row) => `${name(r.user_id)}@${label(r.practice_id)}`;

  const subs = new Map<string, string>();
  const pages = new Map<string, Pay>(); // Stripe pages by session
  const pays: Pay[] = []; // what Stripe took money for
  const stalled: Record<string, unknown>[] = [];
  const deliver = async (e: Record<string, unknown>) => {
    const r = await live.stripeSends(e);
    if (lossy && r.status >= 500) { // Stripe keeps trying
      if (!stalled.includes(e)) stalled.push(e);
      return r.status;
    }
    if (r.status !== 200) fail(`Stripe's message was refused: ${r.status} ${JSON.stringify(r.body)}`);
    if (stalled.includes(e)) stalled.splice(stalled.indexOf(e), 1);
    return r.status;
  };
  const subscription = async (who: string, status: "active" | "canceled") => {
    const id = status === "active" ? uniq("sub") : subs.get(who)!;
    const sub = {
      id,
      object: "subscription",
      status,
      customer: `cus_sub_${who.slice(0, 8)}`,
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { user_id: who, plan_id: plan.id },
      items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 20 * 86400 }] },
    };
    stripe.subs.set(id, sub);
    if (status === "active") subs.set(who, id);
    else subs.delete(who);
    await deliver(event(status === "active" ? "customer.subscription.created" : "customer.subscription.deleted", sub));
  };

  const openPage = async (r: Row) => {
    const out = ok(await call("create-checkout", { signup_id: r.id }, { token: signIn(r.user_id) }));
    if (out.paid) {
      count("credit paid it at Checkout");
      return "credit paid it";
    }
    const session = String(out.url).split("/").pop()!;
    const s = await stripe.checkout.sessions.retrieve(session);
    pages.set(session, { intent: uniq("pi"), amount: s.amount_total as number, who: r.user_id, signup: r.id });
    return `page for ${s.amount_total}`;
  };

  const actions: Record<string, () => Promise<string | void>> = {
    claim: async () => {
      const who = rnd.pick(players), where = rnd.pick(practices), role = rnd.pick(ROLES);
      const [s] = await as(who, (tx) => tx`select * from public.claim_spot(${where}, ${role})`);
      count(`claimed: ${s.status} ${s.paid_via ?? ""}`.trim());
      const next = s.status === "pending" && rnd.next() < 0.7
        ? `, ${await openPage((await rows()).find((r) => r.id === s.id)!)}`
        : "";
      return `${name(who)}@${label(where)} ${role} ${s.status} ${s.paid_via ?? ""}${next}`;
    },
    openPage: async () => {
      const r = await some((r) => (r.held && !!r.amount_cents) || (r.status === "confirmed" && r.owed));
      return r ? `${at(r)} ${await openPage(r)}` : "nobody to pay";
    },
    pay: async () => {
      const open: string[] = [];
      for (const s of pages.keys()) if ((await stripe.checkout.sessions.retrieve(s)).status === "open") open.push(s);
      if (!open.length) return "no page";
      const id = rnd.pick(open), p = pages.get(id)!;
      const session = await stripe.checkout.sessions.retrieve(id);
      session.status = "complete";
      session.payment_status = "paid";
      stripe.amounts.set(p.intent, p.amount);
      p.event = event("checkout.session.completed", {
        ...session,
        mode: "payment",
        client_reference_id: p.signup,
        metadata: { signup_id: p.signup, user_id: p.who },
        payment_intent: p.intent,
      });
      pays.push(p);
      count("paid by card");
      if (rnd.next() < 0.2) {
        stalled.push(p.event);
        return `${name(p.who)} ${p.amount}, message late`;
      }
      return `${name(p.who)} ${p.amount} ${await deliver(p.event)}`;
    },
    messages: async () => {
      if (stalled.length) return String(await deliver(rnd.pick(stalled)));
      return pays.length ? `again ${await deliver(rnd.pick(pays).event!)}` : "none";
    },
    claimHeld: async () => {
      const r = await some((r) => r.held);
      if (!r) return "no held spot";
      // The site offers Claim for a spot that costs nothing, and Pay for the rest.
      const [price] = await sql`select public.pricing_for(${r.user_id}, ${r.practice_id}) as p`;
      const [owes] = await sql`select public.owed_problem(${r.user_id}) as p`;
      if (price.p.via === "stripe") {
        const out = await openPage(r);
        count("held spot paid for");
        return `${at(r)} ${out}`;
      }
      try {
        await as(r.user_id, (tx) => tx`select public.claim_held_spot(${r.id})`);
        count("held spot claimed free");
      } catch (e) {
        if (!owes.p && price.p.via !== "blocked") {
          fail(`${at(r)} can't claim the spot held for them: ${(e as Error).message}`);
        }
        throw e;
      }
      return at(r);
    },
    claimOpen: async () => {
      const r = await some((r) => r.status === "waitlist");
      if (!r) return "nobody waits";
      await as(r.user_id, (tx) => tx`select public.claim_open_spot(${r.id})`);
      count("open spot claimed from the waitlist");
      return at(r);
    },
    switchRole: async () => {
      const r = await some(active);
      if (!r) return "nobody";
      await as(r.user_id, (tx) => tx`select public.switch_role(${r.id})`);
      return at(r);
    },
    cancel: async () => {
      const r = await some(active);
      if (!r) return "nobody";
      const staff = rnd.next() < 0.3;
      const out = ok(
        await call("cancel-signup", { signup_id: r.id }, { token: staff ? adminToken : signIn(r.user_id) }),
      );
      count(`canceled ${r.status}`);
      return `${at(r)} ${staff ? "by admin" : ""} ${JSON.stringify(out)}`;
    },
    atTheDoor: async () => {
      const who = rnd.pick(players), where = rnd.pick(practices.slice(0, 2)), role = rnd.pick(ROLES);
      const how = rnd.pick(["owe", "owe", "manual", "waive"]);
      const [r] = await byAdmin((tx) => tx`select public.coach_add_player(${where}, ${who}, ${role}, ${how}) as r`);
      count(`added at the door: ${r.r.via}`);
      return `${name(who)}@${label(where)} ${how} ${r.r.via} ${r.r.amount}`;
    },
    settle: async () => {
      const r = await some((r) => r.owed || r.held || (r.status === "waitlist" && rnd.next() < 0.3));
      if (!r) return "nobody owes";
      const how = rnd.pick(["paid", "waive", "card"]);
      if (how === "paid") await byAdmin((tx) => tx`select public.coach_mark_paid(${r.id})`);
      if (how === "waive") await byAdmin((tx) => tx`select public.coach_waive_owed(${r.id})`);
      if (how === "card") {
        if (rnd.next() < 0.8) {
          const [p] = await sql`update public.profiles set card_charge_ok_at = coalesce(card_charge_ok_at, now()),
            stripe_customer_id = coalesce(stripe_customer_id, ${uniq("cus")}) where id = ${r.user_id}
            returning stripe_customer_id`;
          stripe.cards.set(p.stripe_customer_id, [{ id: `pm_${r.user_id}`, card: { brand: "visa", last4: "4242" } }]);
        }
        const before = charging = stripe.intentsMade.length;
        try {
          const out = ok(await call("charge-saved-card", { signup_id: r.id }, { token: adminToken }));
          return `${at(r)} card ${JSON.stringify(out)}`;
        } finally {
          charging = null;
          // The card was charged, even when the function's own answer was lost.
          for (const made of stripe.intentsMade.slice(before)) {
            const sent = event("payment_intent.succeeded", { id: made.id, object: "payment_intent" });
            pays.push({
              intent: String(made.id),
              amount: Number(made.amount),
              who: r.user_id,
              signup: r.id,
              event: sent,
            });
            count("saved card charged");
          }
        }
      }
      count(`settled: ${how}`);
      return `${at(r)} ${how}`;
    },
    checkIn: async () => {
      const r = await some((r) => r.status === "confirmed");
      if (!r) return "nobody";
      const here = rnd.next() < 0.85;
      await byAdmin((tx) => tx`select public.staff_check_in(${r.id}, ${here})`);
      if (!here && rnd.next() < 0.5) await byAdmin((tx) => tx`select public.coach_set_no_show(${r.id}, true)`);
      count(here ? "checked in" : "check-in taken back");
      return `${at(r)} ${here}`;
    },
    giveCredit: async () => {
      const who = rnd.pick(players);
      if (rnd.next() < 0.5) {
        await byAdmin((tx) => tx`select public.coach_grant_credits(${who}, '{practice}', 1, null, 'test')`);
        return `${name(who)} a free practice`;
      }
      const cents = rnd.pick([500, 1200, 1475, 2000]);
      await sql`insert into public.account_credit (user_id, cents, reason, note) values (${who}, ${cents}, 'added', 't')`;
      return `${name(who)} ${cents} cents`;
    },
    takeCredit: async () => {
      const mine = await sql`select id, user_id from public.credits where user_id = any(${players})`;
      if (!mine.length) return "none";
      const c = rnd.pick(mine);
      await byAdmin((tx) => tx`select public.coach_revoke_credits(${c.id})`);
      count("free practice taken back");
      return name(c.user_id);
    },
    complimentary: async () => {
      const who = rnd.pick(players), on = rnd.next() < 0.5;
      await byAdmin((tx) => tx`select public.coach_set_complimentary(${who}, ${on}, 'test')`);
      count(`Complimentary ${on ? "on" : "off"}`);
      return `${name(who)} ${on}`;
    },
    membership: async () => {
      const who = rnd.pick(players);
      if (
        !subs.has(who) &&
        (await sql`select 1 from public.memberships where user_id = ${who} and status = 'active'`).length
      ) {
        return "has one";
      }
      await subscription(who, subs.has(who) ? "canceled" : "active");
      count(subs.has(who) ? "membership started" : "membership ended");
      return `${name(who)} ${subs.has(who)}`;
    },
    block: async () => {
      const who = rnd.pick(players);
      const [t] = await sql`select tier_id is not null as blocked from public.profiles where id = ${who}`;
      const on = !t.blocked && rnd.next() < 0.4;
      await byAdmin((tx) => tx`select public.coach_set_blocked(${who}, ${on}, 'test')`);
      if (on) count("blocked");
      return `${name(who)} ${on}`;
    },
    register: async () => {
      const who = rnd.pick(players);
      const step = rnd.pick(["first", "first", "details", "agree", "agree", "card", "code"]);
      if (step === "first") {
        await as(who, (tx) =>
          tx`select public.save_first_spot(${
            tx.json({
              first_name: name(who),
              last_name: "Test",
              phone: "4155550100",
              emergency_name: "Pat Test",
              emergency_phone: "4155550101",
            })
          })`);
        count("first spot details saved");
      }
      if (step === "details") {
        await sql`update public.profiles set first_name = ${name(who)}, last_name = 'Test', phone = '4155550100',
          birthday = '1990-01-01', gender = 'Prefer not to answer', pronouns = 'they/them', address_line1 = '1 Test St',
          city = 'San Francisco', region = 'CA', postcode = '94124', country = 'United States',
          emergency_name = 'Pat Test', emergency_relationship = 'Friend', emergency_phone = '4155550101',
          marketing_preference = 'No', usaw_number = '123456', usaw_expires = '2099-12-31', profile_confirmed_at = now()
          where id = ${who} and closed_at is null`;
      }
      if (step === "agree") {
        for (const a of await sql`select id, kind, statements from public.current_agreements`) {
          await as(
            who,
            (tx) =>
              tx`select public.accept_agreement(${a.id}, ${(a.statements ?? []).map((_: string, i: number) => i + 1)},
              ${a.kind === "usa_water_polo" ? false : null})`,
          );
        }
      }
      if (step === "card") await as(who, (tx) => tx`select public.set_card_charge_ok(false)`);
      if (step === "code") await as(who, (tx) => tx`select public.set_my_discount_code(${code.code})`);
      return `${name(who)} ${step}`;
    },
    workers: async () => {
      if (rnd.next() < 0.5) {
        const held =
          await sql`select id from public.signups where status = 'pending' and practice_id = any(${practices})
                               order by created_at, id`;
        const over = held.filter(() => rnd.next() < 0.5).map((r) => r.id);
        await sql`update public.signups set hold_expires_at = now() - interval '1 second' where id = any(${over})`;
      }
      await sql`select public.expire_holds()`;
      ok(await call("send-refunds", {}, { headers: { "x-cron-token": CRON_TOKEN } }));
    },
    hours: async () => {
      const h = rnd.pick([0.5, 1, 3, 8]);
      await sql`update public.practices set starts_at = starts_at - ${h}::float8 * interval '1 hour',
        ends_at = ends_at - ${h}::float8 * interval '1 hour' where id = any(${practices})`;
      await sql`update public.practices set opens_at = now() - interval '9 days' where id = any(${practices})`;
      await sql`select public.expire_holds()`;
      return `+${h}h`;
    },
    refund: async () => {
      const p = pays.length ? rnd.pick(pays) : null;
      if (!p) return "no payment";
      const [row] = await sql`select id from public.payments where stripe_id = ${p.intent} and kind <> 'refund'`;
      if (!row) return "not recorded";
      const amount = rnd.pick([500, p.amount]);
      ok(
        await call("refund-payment", { payment_id: row.id, amount_cents: amount, request_id: crypto.randomUUID() }, {
          token: adminToken,
        }),
      );
      count("refunded by an admin");
      return `${amount} to ${name(p.who)}`;
    },
    cancelPractice: async () => {
      if (rnd.next() < 0.7) return "not now";
      const where = rnd.pick(practices);
      ok(await call("cancel-practice", { practice_id: where }, { token: adminToken }));
      count("practice canceled");
      return label(where);
    },
    closeAccount: async () => {
      if (rnd.next() < 0.6) return "not now";
      const who = rnd.pick(players);
      ok(await call("close-account", { confirm: "close" }, { token: signIn(who) }));
      count("account closed");
      players.splice(players.indexOf(who), 1);
      const again = `Ret${players.length}${log.length}`;
      await fresh(again);
      return `${name(who)}, and ${again} joins`;
    },
  };
  const weights: Record<string, number> = {
    claim: 14,
    openPage: 5,
    pay: 9,
    messages: 3,
    claimHeld: 6,
    claimOpen: 4,
    switchRole: 2,
    cancel: 7,
    atTheDoor: 6,
    settle: 6,
    checkIn: 4,
    giveCredit: 5,
    takeCredit: 2,
    complimentary: 2,
    membership: 3,
    block: 2,
    register: 9,
    workers: 4,
    hours: 2,
    refund: 2,
    cancelPractice: 1,
    closeAccount: 2,
  };
  const bag = Object.entries(weights).flatMap(([a, n]) => Array(n).fill(a) as string[]);

  const check = async () => {
    const all = await rows();
    for (const r of all) {
      const free = ["membership", "credit", "comp", "free"].includes(r.paid_via ?? "");
      if (r.status === "confirmed" && !r.paid_via && !r.owed) fail(`${at(r)} is in, and is neither paid for nor owing`);
      if (active(r) && free && ((r.amount_cents ?? 0) > 0 || r.credit_cents > 0)) {
        fail(
          `${at(r)} is covered by ${r.paid_via}, and still costs ${r.amount_cents} plus ${r.credit_cents} of credit`,
        );
      }
      if (r.status === "waitlist" && r.credit_cents) fail(`${at(r)} waits with ${r.credit_cents} of credit tied up`);
      if (active(r) && r.paid_via === "credit" && !r.credit_id) fail(`${at(r)} used a free practice that isn't named`);
      const [used] =
        await sql`select -coalesce(sum(cents), 0)::int as n from public.account_credit where signup_id = ${r.id}
                               and payment_id is null`;
      const should = r.status === "cancelled"
        ? r.credit_cents - Math.floor((r.credit_cents * (r.refund_pct ?? 0)) / 100)
        : r.credit_cents;
      if (used.n !== should) fail(`${at(r)} (${r.status}) has ${should} of credit on it, and the books say ${used.n}`);
    }
    for (const who of players) {
      const mine = all.filter((r) => r.user_id === who && active(r));
      if (new Set(mine.map((r) => r.practice_id)).size !== mine.length) fail(`${name(who)} is twice on one list`);
      // Not account_balance(), which never goes below zero.
      const [b] = await sql`select (public.teamup_credit_cents(${who}) + coalesce(sum(cents), 0))::int as n
                            from public.account_credit where user_id = ${who}`;
      if (b.n < 0) fail(`${name(who)} has ${b.n} cents of credit`);
    }
    for (
      const c
        of await sql`select id, user_id, public.credits_left(id) as n from public.credits where user_id = any(${players})`
    ) {
      if (c.n < 0) fail(`${name(c.user_id)} used a free practice ${-c.n} more times than they had`);
    }
    const lists =
      await sql`select w.id, pr.id as practice, w.user_id, w.role from public.signups w join public.practices pr on pr.id = w.practice_id
      where w.status = 'waitlist' and pr.id = any(${practices}) and not pr.cancelled and pr.starts_at > now() + interval '31 minutes'
        and not public.owes(w.user_id) and coalesce((public.tier_of(w.user_id, pr.starts_at)).can_sign_up, true)
        and public.spots_taken(pr.id, w.role) < case w.role when 'goalie' then pr.goalie_cap else pr.field_cap end`;
    for (const w of lists) fail(`${name(w.user_id)}@${label(w.practice)} waits for a ${w.role} spot that is free`);
  };

  for (let i = 0; i < STEPS && !problems.length; i++) {
    const what = rnd.pick(bag);
    try {
      log.push(`${what}(${await actions[what]() ?? ""})`);
    } catch (e) {
      const why = (e as Error).message;
      log.push(`${what}: ${why}`);
      if (!EXPECTED.some((x) => x.test(why)) && !(lossy && LOST.test(why))) fail(`unexpected error: ${why}`);
    }
    await check();
  }
  if (problems.length) return problems;

  // Everything settles: late messages arrive and the workers finish. Then Stripe and the books must agree.
  lossy = false;
  for (const e of [...stalled]) await deliver(e);
  // A card charge whose answer was lost stays pending, and charging again finds it at Stripe instead of repeating it.
  const made = stripe.intentsMade.length;
  for (const a of await sql`select signup_id from public.coach_charge_attempts where state = 'pending'`) {
    const lost = pays.filter((p) => p.signup === a.signup_id && p.intent.startsWith("pi_coach"));
    if (!lost.length) continue;
    count("lost card charge found again");
    const r = await call("charge-saved-card", { signup_id: a.signup_id }, { token: adminToken });
    // If the spot was settled another way meanwhile, the money goes straight back.
    if (r.status >= 400 && !/already settled, so the charge was refunded/.test(String(r.body.error))) {
      fail(`a card charge with a lost answer can't be recorded: ${JSON.stringify(r.body)}`);
    }
  }
  if (stripe.intentsMade.length !== made) fail("charging again charged the card twice");
  // Stripe reports every refund, which is how one whose answer was lost gets into the books.
  for (const p of pays) {
    if (stripe.refundedSoFar(p.intent)) {
      await deliver(event("charge.refunded", { id: `ch_${p.intent}`, object: "charge", payment_intent: p.intent }));
    }
  }
  for (let i = 0; i < 3; i++) {
    await sql`select public.expire_holds()`;
    ok(await call("send-refunds", {}, { headers: { "x-cron-token": CRON_TOKEN } }));
  }
  log.push("settled");
  await check();
  const all = await rows();
  for (const p of pays) {
    const r = all.find((r) => r.stripe_payment_intent === p.intent);
    const back = stripe.refundedSoFar(p.intent), what = `${name(p.who)}'s ${p.amount} (${p.intent})`;
    const [book] = await sql`select coalesce(sum(amount_cents) filter (where kind <> 'refund'), 0)::int as paid,
      -coalesce(sum(amount_cents) filter (where kind = 'refund'), 0)::int as back
      from public.payments where stripe_id = ${p.intent} or refund_for = ${p.intent}`;
    if (book.paid !== p.amount || book.back !== back) {
      fail(`${what}: the books say ${book.paid} paid and ${book.back} back, Stripe says ${p.amount} and ${back}`);
    }
    if (!r && back !== p.amount) fail(`${what} paid for nothing and only ${back} went back`);
    if (r?.status === "cancelled" && back < Math.floor((p.amount * (r.refund_pct ?? 0)) / 100)) {
      fail(`${what}: canceled with ${r.refund_pct}% back, and only ${back} went back`);
    }
  }
  await sql`update public.practices set cancelled = true where id = any(${practices})`;
  return problems;
}

Deno.test("generated histories of signing up and paying keep the books", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async () => {
  const problems: string[] = [];
  const say = { log: console.log, error: console.error };
  console.log = console.error = () => {}; // the functions' own log lines
  try {
    for (let seed = FROM; seed < FROM + RUNS; seed++) {
      const found = await run(seed);
      problems.push(...found);
      if (found.length && RUNS > 25) say.log(found[0]);
    }
  } finally {
    Object.assign(console, say);
  }
  console.log(`reached: ${JSON.stringify(Object.fromEntries(reached))}`);
  if (problems.length) throw new Error(`${problems.length} rule(s) broken:\n${problems.slice(0, 12).join("\n")}`);
});
