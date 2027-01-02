// Test harness for the Edge Functions: a fresh local Postgres database with the real migrations, and a fake Stripe.
// Only Stripe's network calls are faked. Webhook signatures are made and checked with Stripe's own library.
import postgres from "npm:postgres@3.4.5";
import Stripe from "npm:stripe@17.7.0";
import type { Rpc, StripeLike } from "../../supabase/functions/stripe-webhook/handler.ts";

const BASE_URL = Deno.env.get("TEST_DATABASE_URL") ?? "postgres://postgres:postgres@127.0.0.1:5432/postgres";
const DB_NAME = "tsunami_fn_test";
export const WEBHOOK_SECRET = "whsec_test_only_not_a_real_secret";
export const cryptoProvider = Stripe.createSubtleCryptoProvider();

const root = new URL("../../", import.meta.url);
const read = (path: string) => Deno.readTextFile(new URL(path, root));

export type Sql = ReturnType<typeof postgres>;

export async function freshDatabase(name = DB_NAME): Promise<Sql> {
  const admin = postgres(BASE_URL, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const sql = postgres(BASE_URL.replace(/\/[^/]*$/, `/${name}`), { onnotice: () => {}, max: 4 });
  const migrations: string[] = [];
  for await (const e of Deno.readDir(new URL("supabase/migrations/", root))) {
    if (e.name.endsWith(".sql")) migrations.push(e.name);
  }
  for (const f of ["tests/auth_stub.sql", ...migrations.sort().map((m) => `supabase/migrations/${m}`)]) {
    await sql.unsafe(await read(f)).simple();
  }
  await sql`update public.settings set drop_in_cents = 1500`;
  return sql;
}

// Same call shape as supabase-js admin.rpc in production: named arguments, throws on error. A function that returns a
// table comes back as a list of rows, as it does from supabase-js.
export function rpcFor(sql: Sql): Rpc {
  const returnsSet = new Map<string, boolean>();
  return async <T>(fn: string, args: Record<string, unknown>) => {
    if (!/^[a-z_]+$/.test(fn)) throw new Error("bad function name");
    if (!returnsSet.has(fn)) {
      const [p] =
        await sql`select bool_or(p.proretset) as s from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and p.proname = ${fn}`;
      returnsSet.set(fn, !!p?.s);
    }
    const keys = Object.keys(args);
    const named = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
    const values = keys.map((k) => args[k] as never);
    if (returnsSet.get(fn)) {
      const rows = await sql.unsafe(`select * from public.${fn}(${named})`, values);
      return Array.from(rows) as T;
    }
    const rows = await sql.unsafe(`select public.${fn}(${named}) as r`, values);
    return rows[0]?.r as T;
  };
}

let n = 0;
export const uuid = () => crypto.randomUUID();
export const uniq = (p: string) => `${p}_${Date.now().toString(36)}${(n++).toString(36)}`;

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const shuffled = [...items];
  let state = seed >>> 0;
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export async function player(sql: Sql, first: string) {
  const id = uuid();
  await sql`insert into auth.users (id, email, raw_user_meta_data)
            values (${id}, ${`${first.toLowerCase()}.${id.slice(0, 6)}@example.test`}, ${
    sql.json({ full_name: `${first} Test` })
  })`;
  // A complete, confirmed profile and the agreements accepted, as a real player has before signing up.
  await sql`update public.profiles set code_of_conduct_at = now(), last_name = 'Test', phone = '4155550100',
              birthday = '1990-01-01', gender = 'Prefer not to answer', pronouns = 'they/them', address_line1 = '1 Test St',
              city = 'San Francisco', region = 'CA', postcode = '94124', country = 'United States', emergency_name = 'Pat Test',
              emergency_relationship = 'Friend', emergency_phone = '4155550101', marketing_preference = 'No',
              usaw_number = '123456', usaw_expires = '2099-12-31', profile_confirmed_at = now()
            where id = ${id}`;
  await sql`insert into public.agreement_acceptances (user_id, agreement_id)
            select ${id}, id from public.current_agreements on conflict do nothing`;
  return id;
}

export async function practice(sql: Sql, opts: { fieldCap?: number; goalieCap?: number; inDays?: number } = {}) {
  const [p] = await sql`
    insert into public.practices (title, starts_at, ends_at, field_cap, goalie_cap, opens_at)
    values ('MLK Pool', now() + make_interval(days => ${opts.inDays ?? 2}), now() + make_interval(days => ${
    opts.inDays ?? 2
  }, hours => 2),
            ${opts.fieldCap ?? 28}, ${opts.goalieCap ?? 4}, now() - interval '1 hour')
    returning id`;
  return p.id as string;
}

export async function bootcamp(sql: Sql) {
  const [p] = await sql`
    insert into public.practices (kind, name, title, starts_at, ends_at, fee_cents, field_cap, goalie_cap)
    values ('bootcamp', 'Spring bootcamp', 'MLK Pool', now() + interval '5 days', now() + interval '5 days 2 hours', 3000, 10, 0)
    returning id`;
  return p.id as string;
}

// claim_spot exactly as the browser calls it, as that user.
export async function claim(sql: Sql, userId: string, practiceId: string, role: "field" | "goalie" = "field") {
  return await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    const [s] = await tx`select * from public.claim_spot(${practiceId}, ${role})`;
    return s as { id: string; status: string; amount_cents: number };
  });
}

export async function signup(sql: Sql, id: string) {
  const [s] = await sql`select * from public.signups where id = ${id}`;
  return s;
}

// Resolves once another connection is waiting for a lock, so a race is tested at the moment it matters.
export async function someoneWaits(sql: Sql) {
  for (let i = 0; i < 200; i++) {
    const [r] =
      await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
    if (r.n > 0) return;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error("Nothing waited for a lock.");
}
// Runs `work` in a transaction that stays open until `finish` is called.
export async function openTransaction(sql: Sql, work: (tx: Sql) => Promise<unknown>) {
  let finish!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => finish = r), started = new Promise<void>((r) => ready = r);
  const done = sql.begin(async (tx) => {
    await work(tx as unknown as Sql);
    ready();
    await gate;
  });
  await Promise.race([started, done]);
  return async () => {
    finish();
    await done;
  };
}

// ---- Fake Stripe -------------------------------------------------------------

type Refund = { id: string; amount: number; payment_intent: string; status: string; metadata?: Record<string, string> };

export class FakeStripe {
  private real = new Stripe("sk_test_fake_key_for_signing_only", { httpClient: Stripe.createFetchHttpClient() });
  webhooks = this.real.webhooks;
  refundsMade: { params: Record<string, unknown>; idempotencyKey?: string }[] = [];
  private refundByKey = new Map<string, { refund: Refund; params: string }>();
  private refundList: Refund[] = [];
  amounts = new Map<string, number>();
  subs = new Map<string, Record<string, unknown>>();
  failRefunds = 0; // the next refunds get no answer from Stripe
  disputed = new Set<string>(); // payments a bank is looking at, or took back: Stripe refuses to refund them
  refuseRefunds = 0; // the next refunds are answered with an error
  nextRefundStatus: string | null = null; // override status on the next created refund (e.g. "pending", "failed")
  private refusedKeys = new Set<string>();

  // Why a payment intent's last attempt failed (a declined renewal), keyed by payment intent.
  declines = new Map<string, string>();
  // Off-session charges (a coach charging a saved card): cards per customer, the customer's default, card ids that
  // decline or need the player to authenticate, and a hook that runs just before a charge succeeds.
  cards = new Map<string, { id: string; card: { brand: string; last4: string } }[]>();
  defaults = new Map<string, string>();
  cardDeclines = new Set<string>();
  cardNeedsAuth = new Set<string>();
  beforeCharge: (() => Promise<void>) | null = null;
  intentsMade: Record<string, unknown>[] = [];
  intentKeys: (string | undefined)[] = [];
  private intentByKey = new Map<string, Record<string, unknown>>();
  private intentInFlight = new Map<string, Promise<Record<string, unknown>>>();
  cancelled: string[] = [];
  paymentMethods = {
    list: async (params: { customer: string; type: string }) => ({
      object: "list",
      data: this.cards.get(params.customer) ?? [],
      has_more: false,
    }),
  };
  deletedCustomers: string[] = [];
  failCustomerDelete = 0;
  customers = {
    retrieve: async (id: string) => ({
      id,
      object: "customer",
      invoice_settings: { default_payment_method: this.defaults.get(id) ?? null },
    }),
    del: async (id: string) => {
      if (this.failCustomerDelete > 0) {
        this.failCustomerDelete--;
        throw Object.assign(new Error("Stripe is having a moment."), { type: "StripeAPIError" });
      }
      if (this.deletedCustomers.includes(id)) {
        throw Object.assign(new Error(`No such customer: '${id}'`), {
          type: "StripeInvalidRequestError",
          code: "resource_missing",
        });
      }
      this.deletedCustomers.push(id);
      return { id, object: "customer", deleted: true };
    },
  };
  paymentIntents = {
    list: async (params: { customer: string }) => ({
      object: "list",
      data: this.intentsMade.filter((pi) => pi.customer === params.customer).reverse(),
      has_more: false,
    }),
    search: async (params: { query: string }) => {
      const attempt = params.query.match(/^metadata\['coach_attempt'\]:'([^']+)'$/)?.[1];
      return {
        object: "search_result",
        has_more: false,
        data: this.intentsMade.filter((pi) => (pi.metadata as Record<string, string>)?.coach_attempt === attempt),
      };
    },
    create: async (params: Record<string, unknown>, opts?: { idempotencyKey?: string }) => {
      const key = opts?.idempotencyKey ?? uniq("nokey");
      this.intentKeys.push(key);
      const existing = this.intentByKey.get(key);
      if (existing) return existing;
      const inFlight = this.intentInFlight.get(key);
      if (inFlight) return await inFlight;
      const charge = (async () => {
        const pm = params.payment_method as string;
        if (this.cardDeclines.has(pm)) {
          throw Object.assign(new Error("Your card was declined."), { type: "StripeCardError", code: "card_declined" });
        }
        if (this.cardNeedsAuth.has(pm)) {
          throw Object.assign(new Error("This payment requires authentication."), {
            type: "StripeCardError",
            code: "authentication_required",
          });
        }
        if ((params.amount as number) < 50) {
          throw Object.assign(new Error("Amount must be at least $0.50 usd"), {
            type: "StripeInvalidRequestError",
            code: "amount_too_small",
            statusCode: 400,
          });
        }
        if (this.beforeCharge) await this.beforeCharge();
        const id = uniq("pi_coach");
        const amount = params.amount as number;
        this.amounts.set(id, amount);
        const pi = {
          id,
          object: "payment_intent",
          status: "succeeded",
          amount,
          amount_received: amount,
          currency: params.currency ?? "usd",
          customer: params.customer,
          payment_method: pm,
          metadata: params.metadata ?? {},
          off_session: params.off_session,
          latest_charge: { id: `ch_${id}`, object: "charge", receipt_url: `https://pay.stripe.com/receipts/${id}` },
        };
        this.intentByKey.set(key, pi);
        this.intentsMade.push(pi);
        return pi;
      })();
      this.intentInFlight.set(key, charge);
      try {
        return await charge;
      } finally {
        this.intentInFlight.delete(key);
      }
    },
    cancel: async (id: string) => {
      this.cancelled.push(id);
      return { id, status: "canceled" };
    },
    retrieve: async (id: string) => {
      if (id.startsWith("pi_missing")) {
        throw Object.assign(new Error("No such payment_intent"), { code: "resource_missing" });
      }
      return {
        id,
        object: "payment_intent",
        amount: this.amounts.get(id) ?? 1500,
        amount_received: this.amounts.get(id) ?? 1500,
        latest_charge: { id: `ch_${id}`, object: "charge", receipt_url: `https://pay.stripe.com/receipts/${id}` },
        last_payment_error: this.declines.has(id) ? { message: this.declines.get(id), code: "card_declined" } : null,
      };
    },
  };

  // The money check reads recent charges and undelivered events.
  chargeList: Record<string, unknown>[] = [];
  eventList: Record<string, unknown>[] = [];
  charges = {
    list: async (params: { created: { gte: number } }) => ({
      object: "list",
      data: this.chargeList.filter((c) => (c.created as number) >= params.created.gte),
      has_more: false,
    }),
  };
  events = {
    list: async (params: { created: { gte: number }; delivery_success?: boolean }) => ({
      object: "list",
      has_more: false,
      data: this.eventList.filter((e) =>
        (e.created as number) >= params.created.gte && (params.delivery_success !== false || e.undelivered)
      ),
    }),
  };

  invoiceIntents = new Map<string, string>();
  invoices = {
    retrieve: async (id: string) => ({ id, object: "invoice", payment_intent: this.invoiceIntents.get(id) ?? null }),
  };

  // Like Stripe: a refund defaults to what is left of the payment, and refunding more than is left is an error.
  // One that failed or was cancelled no longer counts.
  refundedSoFar = (intent: string) =>
    this.refundList.filter((r) => r.payment_intent === intent && r.status !== "failed" && r.status !== "canceled")
      .reduce((a, r) => a + r.amount, 0);

  refunds = {
    create: async (
      params: { payment_intent: string; amount?: number; metadata?: Record<string, string> },
      opts?: { idempotencyKey?: string },
    ) => {
      this.refundsMade.push({ params, idempotencyKey: opts?.idempotencyKey });
      if (this.failRefunds > 0) {
        this.failRefunds--;
        throw Object.assign(new Error("Stripe is unreachable"), { type: "StripeConnectionError" });
      }
      const key = opts?.idempotencyKey ?? uniq("nokey");
      // Like Stripe: an error it answered with is saved, and the same key gets it again.
      if (this.refuseRefunds > 0) {
        this.refuseRefunds--;
        this.refusedKeys.add(key);
      }
      if (this.refusedKeys.has(key)) {
        throw Object.assign(new Error("Insufficient funds in your Stripe balance to refund this amount."), {
          type: "StripeInvalidRequestError",
          statusCode: 400,
        });
      }
      const existing = this.refundByKey.get(key);
      // Like Stripe: the same key returns the first answer, but only for the same request.
      if (existing && existing.params !== JSON.stringify(params)) {
        throw Object.assign(
          new Error(
            "Keys for idempotent requests can only be used with the same parameters they were first used with.",
          ),
          { type: "StripeIdempotencyError" },
        );
      }
      if (existing) return existing.refund;
      if (this.disputed.has(params.payment_intent)) {
        throw Object.assign(new Error("The charge has been charged back; cannot issue a refund."), {
          type: "StripeInvalidRequestError",
          code: "charge_disputed",
          statusCode: 400,
        });
      }
      const left = (this.amounts.get(params.payment_intent) ?? 1500) - this.refundedSoFar(params.payment_intent);
      if (left <= 0) {
        throw Object.assign(new Error("Charge has already been refunded."), { code: "charge_already_refunded" });
      }
      const amount = params.amount ?? left;
      if (amount > left) {
        throw Object.assign(new Error(`Refund amount is greater than unrefunded amount on charge`), {
          type: "StripeInvalidRequestError",
        });
      }
      const r: Refund = {
        id: uniq("re"),
        amount,
        payment_intent: params.payment_intent,
        status: this.nextRefundStatus ?? "succeeded",
        metadata: params.metadata,
      };
      this.nextRefundStatus = null;
      this.refundByKey.set(key, { refund: r, params: JSON.stringify(params) });
      this.refundList.push(r);
      return r;
    },
    list: async (params: { payment_intent?: string; charge?: string }) => {
      const intent = params.payment_intent ?? this.chargeList.find((c) => c.id === params.charge)?.payment_intent;
      return { object: "list", data: this.refundList.filter((r) => r.payment_intent === intent), has_more: false };
    },
    retrieve: async (id: string) => this.refundList.find((r) => r.id === id),
  };

  // Stripe Checkout: sessions made (their params), and their state.
  sessionsMade: Record<string, unknown>[] = [];
  noAch = false; // this Stripe account can't take bank (ACH) payments
  refuseSessions = 0; // the next Checkouts are answered with an error
  sessionKeys: (string | undefined)[] = [];
  private sessionById = new Map<string, Record<string, unknown>>();
  private sessionByKey = new Map<string, { params: string; session?: Record<string, unknown>; error?: Error }>();
  checkout = {
    sessions: {
      // Like Stripe: the same key gets the first answer again, an error included, but only for the same request.
      create: async (params: Record<string, unknown>, opts?: { idempotencyKey?: string }) => {
        const key = opts?.idempotencyKey;
        this.sessionKeys.push(key);
        const before = key ? this.sessionByKey.get(key) : undefined;
        if (before && before.params !== JSON.stringify(params)) {
          throw Object.assign(
            new Error(
              "Keys for idempotent requests can only be used with the same parameters they were first used with.",
            ),
            { type: "StripeIdempotencyError", statusCode: 400 },
          );
        }
        if (before?.error) throw before.error;
        if (before?.session) return before.session;
        const refuse = (message: string, param?: string) => {
          const error = Object.assign(new Error(message), {
            type: "StripeInvalidRequestError",
            statusCode: 400,
            param,
          });
          if (key) this.sessionByKey.set(key, { params: JSON.stringify(params), error });
          return error;
        };
        const asked = (params.line_items ?? []) as { quantity?: number; price_data?: { unit_amount?: number } }[];
        const due = asked.reduce((sum, i) => sum + (i.quantity ?? 1) * (i.price_data?.unit_amount ?? 0), 0);
        if (params.mode === "payment" && asked.some((i) => i.price_data) && due < 50) {
          throw refuse("The Checkout Session's total amount due must add up to at least $0.50 USD");
        }
        const wait = params.expires_at ? (params.expires_at as number) - Date.now() / 1000 : null;
        if (wait !== null && (wait < 30 * 60 || wait > 24 * 60 * 60)) {
          throw refuse("The `expires_at` timestamp must be between 30 minutes and 24 hours from now.", "expires_at");
        }
        if (this.noAch && (params.payment_method_types as string[] | undefined)?.includes("us_bank_account")) {
          throw refuse("The payment method type provided: us_bank_account is invalid.", "payment_method_types");
        }
        if (this.refuseSessions > 0) {
          this.refuseSessions--;
          throw refuse("The trial_end date has to be at least 2 days in the future.");
        }
        const id = uniq("cs_test");
        const items = params.line_items as { price_data: { unit_amount: number } }[];
        const s = {
          id,
          object: "checkout.session",
          status: "open",
          payment_status: "unpaid",
          url: `https://checkout.stripe.com/c/pay/${id}`,
          amount_total: items.reduce((a, i) => a + i.price_data.unit_amount, 0),
          metadata: params.metadata ?? {},
          customer: params.customer,
          created: Math.floor(Date.now() / 1000),
        };
        this.sessionsMade.push(params);
        this.sessionById.set(id, s);
        if (key) this.sessionByKey.set(key, { params: JSON.stringify(params), session: s });
        return s;
      },
      list: async (params: { customer: string; created?: { gte: number }; status?: string }) => ({
        object: "list",
        has_more: false,
        data: [...this.sessionById.values()].filter((s) =>
          s.customer === params.customer &&
          Number(s.created) >= (params.created?.gte ?? 0) && (!params.status || s.status === params.status)
        ),
      }),
      retrieve: async (id: string) => {
        const s = this.sessionById.get(id);
        if (!s) throw Object.assign(new Error("No such checkout session"), { code: "resource_missing" });
        return s;
      },
      expire: async (id: string) => {
        const s = this.sessionById.get(id);
        if (!s) throw Object.assign(new Error("No such checkout session"), { code: "resource_missing" });
        if (s.status !== "open") {
          throw Object.assign(
            new Error(
              `Only Checkout Sessions with a status in ["open"] can be expired. This Checkout Session has a status of ${s.status}.`,
            ),
            { type: "StripeInvalidRequestError", statusCode: 400 },
          );
        }
        Object.assign(s, { status: "expired", url: null });
        return s;
      },
    },
  };

  subUpdates: { id: string; params: Record<string, unknown> }[] = [];
  subscriptions = {
    retrieve: async (id: string) => {
      const s = this.subs.get(id);
      if (!s) throw Object.assign(new Error("No such subscription"), { code: "resource_missing" });
      return s;
    },
    update: async (id: string, params: Record<string, unknown>) => {
      const s = this.subs.get(id);
      if (!s) throw Object.assign(new Error("No such subscription"), { code: "resource_missing" });
      this.subUpdates.push({ id, params });
      Object.assign(s, params);
      return s;
    },
  };

  // Stripe drops idempotency keys once they are at least 24 hours old.
  forgetKeys() {
    this.refundByKey.clear();
    this.sessionByKey.clear();
    this.refusedKeys.clear();
  }

  // A refund made in the Stripe dashboard, outside the app.
  dashboardRefund(intent: string, amount = 1500) {
    const r: Refund = { id: uniq("re_dash"), amount, payment_intent: intent, status: "succeeded" };
    this.refundList.push(r);
    return r;
  }

  // Stripe accepted this payment's latest refund, and it fails later (or someone cancels it): the event Stripe sends.
  refundFails(intent: string, reason = "expired_or_canceled_card", status = "failed") {
    const r = this.refundList.findLast((x) => x.payment_intent === intent)!;
    Object.assign(r, { status, failure_reason: reason, failure_balance_transaction: uniq("txn") });
    return event(status === "failed" ? "refund.failed" : "refund.updated", { object: "refund", ...r });
  }

  asStripe() {
    return this as unknown as StripeLike;
  }

  async signedRequest(event: Record<string, unknown>, secret = WEBHOOK_SECRET) {
    const payload = JSON.stringify(event);
    const header = await this.real.webhooks.generateTestHeaderStringAsync({ payload, secret, cryptoProvider });
    return new Request("http://localhost/functions/v1/stripe-webhook", {
      method: "POST",
      body: payload,
      headers: { "Stripe-Signature": header, "Content-Type": "application/json" },
    });
  }
}

export function event(type: string, object: Record<string, unknown>, id = uniq("evt")) {
  return {
    id,
    object: "event",
    type,
    api_version: "2025-02-24.acacia",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object },
  };
}

export function checkoutSession(signupId: string, userId: string, intent: string, amount = 1500) {
  return {
    id: uniq("cs_test"),
    object: "checkout.session",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    client_reference_id: signupId,
    metadata: { signup_id: signupId, user_id: userId },
    payment_intent: intent,
    amount_total: amount,
    customer: "cus_test",
  };
}
