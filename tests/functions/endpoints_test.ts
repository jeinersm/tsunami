// Every Edge Function as it is deployed: who may call it, and that a request reaches the right rule and comes back with
// an answer the site can show. What the rules decide is tested with the code they live in. Run: deno task test:functions
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import webpush from "npm:web-push@3.6.7";
import { bootcamp, checkoutSession, claim, event, player, practice, signup, uniq } from "./harness.ts";
import { CRON_TOKEN, liveFunctions, mailServer, SITE } from "./live_functions.ts";

const vapid = webpush.generateVAPIDKeys();
const post = mailServer("right-password");
const live = await liveFunctions("tsunami_fn_endpoints", {
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: String(post.port),
  SMTP_USER: "club@example.test",
  SMTP_PASSWORD: "right-password",
  EMAIL_FROM_NAME: "TEST SF Tsunami",
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: "mailto:club@example.test",
});
const { sql, stripe, call, signIn } = live;
const opts = { sanitizeResources: false, sanitizeOps: false };
// Quiet hours off, so the refund cutoffs do not depend on the time of day the tests run.
await sql`update public.settings set quiet_start = null, quiet_end = null`;

const adminId = await player(sql, "Admin");
await sql`update public.profiles set role = 'admin' where id = ${adminId}`;
const admin = signIn(adminId, true);
const adminPasswordOnly = signIn(adminId);

// A player with a held spot, two days from now unless a practice is given.
async function holding(name: string, practiceId?: string) {
  const id = await player(sql, name);
  const at = practiceId ?? await practice(sql);
  return { id, token: signIn(id), practice: at, signup: (await claim(sql, id, at)).id };
}
// The same, paid: Stripe's message goes through the real webhook function.
async function paid(name: string, practiceId?: string) {
  const p = await holding(name, practiceId);
  const intent = uniq("pi");
  const answer = await live.stripeSends(event("checkout.session.completed", checkoutSession(p.signup, p.id, intent)));
  assertEquals(answer.status, 200);
  assertEquals((await signup(sql, p.signup)).status, "confirmed");
  return { ...p, intent };
}

// ---- Who may call each one ----
const ADMINS_ONLY = [
  "cancel-practice",
  "charge-saved-card",
  "discount-sync",
  "money-check",
  "pause-membership",
  "reconcile-pack-checkout",
  "refund-payment",
  "send-email",
  "send-push",
  "send-refunds",
];
const SIGNED_IN = [
  "billing-portal",
  "cancel-signup",
  "close-account",
  "create-checkout",
  "sync-customer",
  "teamup-signup",
];
const SIGNED_BY_STRIPE = ["stripe-webhook"];
const BY_PRIVATE_LINK = ["calendar"];
const BY_SCHEDULE = ["teamup-copy"];

Deno.test("every Edge Function is on one of the lists of who may call it", opts, () => {
  assertEquals(
    [...ADMINS_ONLY, ...SIGNED_IN, ...SIGNED_BY_STRIPE, ...BY_PRIVATE_LINK, ...BY_SCHEDULE].sort(),
    live.names,
  );
});

Deno.test("nobody gets in without a sign-in the Auth server accepts", opts, async () => {
  const forged = signIn(adminId, true).replace(/\.[^.]*$/, ".forged");
  for (const name of [...ADMINS_ONLY, ...SIGNED_IN]) {
    assertEquals((await call(name)).status, 401, `${name}, signed out`);
    assertEquals((await call(name, {}, { token: forged })).status, 401, `${name}, forged token`);
  }
});

Deno.test("the admin functions refuse players, coaches, and an admin without two-step sign-in", opts, async () => {
  const coach = await player(sql, "Coach");
  await sql`update public.profiles set role = 'coach' where id = ${coach}`;
  const others = [signIn(await player(sql, "Nosy"), true), signIn(coach, true)];
  for (const name of ADMINS_ONLY) {
    for (const token of others) {
      const r = await call(name, {}, { token });
      assertEquals([r.status, r.body.error], [403, "Admins only."], name);
    }
    const r = await call(name, {}, { token: adminPasswordOnly });
    assertEquals(r.status, 403, name);
    assertStringIncludes(String(r.body.error), "two-step sign-in", name);
  }
});

Deno.test("browsers may ask first (CORS), and anything but POST is refused", opts, async () => {
  for (const name of [...ADMINS_ONLY, ...SIGNED_IN]) {
    assertEquals((await call(name, {}, { method: "OPTIONS" })).status, 200, name);
    assertEquals((await call(name, {}, { method: "GET" })).status, 405, name);
  }
});

Deno.test("the scheduled jobs get in with their token, and not with a wrong one", opts, async () => {
  for (
    const [name, header] of [
      ["money-check", "x-money-check-token"],
      ["send-email", "x-cron-token"],
      ["send-push", "x-cron-token"],
      ["send-refunds", "x-cron-token"],
      ["teamup-copy", "x-cron-token"],
    ]
  ) {
    const right = await call(name, {}, { headers: { [header]: CRON_TOKEN } });
    assertEquals(right.status, 200, `${name}: ${JSON.stringify(right.body)}`);
    for (const wrong of ["", "short", CRON_TOKEN.replace(/.$/, "X")]) {
      assertEquals((await call(name, {}, { headers: { [header]: wrong } })).status, 401, `${name}, "${wrong}"`);
    }
  }
});

Deno.test("the copy from TeamUp runs on its schedule only, not for a signed-in admin", opts, async () => {
  assertEquals((await call("teamup-copy")).status, 401);
  assertEquals((await call("teamup-copy", {}, { token: admin })).status, 401);
});

Deno.test("the webhook refuses a message Stripe didn't sign", opts, async () => {
  const p = await holding("Forged");
  const done = event("checkout.session.completed", checkoutSession(p.signup, p.id, uniq("pi")));
  assertEquals((await live.stripeSends(done, "whsec_someone_else")).status, 400);
  assertEquals((await signup(sql, p.signup)).status, "pending");
});

// ---- Paying ----
Deno.test(
  "a player pays for their held spot at the price the database set, and comes back to the site",
  opts,
  async () => {
    const p = await holding("Payer");
    const r = await call("create-checkout", { signup_id: p.signup }, { token: p.token });
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertStringIncludes(String(r.body.url), "https://checkout.stripe.com/");
    const made = stripe.sessionsMade.at(-1) as {
      customer: string;
      success_url: string;
      metadata: Record<string, string>;
      line_items: { price_data: { unit_amount: number; product_data: { name: string } } }[];
    };
    assertEquals([made.line_items[0].price_data.unit_amount, made.metadata.signup_id], [1500, p.signup]);
    assertStringIncludes(made.line_items[0].price_data.product_data.name, "at MLK Pool");
    assertEquals(made.success_url, `${SITE}/?paid={CHECKOUT_SESSION_ID}`);
    const [saved] = await sql`select stripe_customer_id from public.profiles where id = ${p.id}`;
    assertEquals(saved.stripe_customer_id, made.customer, "the new Stripe customer is kept on the profile");
    const again = await call("create-checkout", { signup_id: p.signup }, { token: p.token });
    assertEquals([again.body.url, again.body.reused], [r.body.url, true], "a second tap opens the same page");
  },
);

Deno.test("a player can't pay for someone else's spot, an expired hold or a spot already paid", opts, async () => {
  const p = await holding("Owner");
  const pay = (token: string, signup_id: string) => call("create-checkout", { signup_id }, { token });
  assertEquals((await pay(signIn(await player(sql, "Other")), p.signup)).status, 404);
  await sql`update public.signups set hold_expires_at = now() - interval '1 minute' where id = ${p.signup}`;
  const late = await pay(p.token, p.signup);
  assertEquals([late.status, late.body.error], [409, "Your hold on this spot expired. Tap the practice again."]);
  const done = await paid("Done");
  assertEquals((await pay(done.token, done.signup)).body.error, "This spot is not waiting for payment.");
  assertEquals((await call("create-checkout", {}, { token: p.token })).status, 400);
});

Deno.test("account credit that covers a spot pays for it without Checkout", opts, async () => {
  const p = await holding("Credit");
  await sql`insert into public.account_credit (user_id, cents, reason, note) values (${p.id}, 2000, 'added', 'test')`;
  const before = stripe.sessionsMade.length;
  const r = await call("create-checkout", { signup_id: p.signup }, { token: p.token });
  assertEquals([r.status, r.body], [200, { paid: true, credit_cents: 1500 }]);
  assertEquals([(await signup(sql, p.signup)).status, stripe.sessionsMade.length], ["confirmed", before]);
});

Deno.test(
  "memberships: a monthly one renews, an annual one is a single payment, a coach's one isn't sold",
  opts,
  async () => {
    const plan = async (name: string, billing: string, days: number | null) =>
      (await sql`insert into public.plans (name, amount_cents, interval, interval_count, billing, duration_days)
               values (${name}, 6000, ${billing === "once" ? "year" : "month"}, 1, ${billing}, ${days})
               returning id`)[0].id as string;
    const buy = async (plan_id: string) =>
      await call("create-checkout", { plan_id }, { token: signIn(await player(sql, "Buyer")) });
    const monthly = await buy(await plan("Monthly", "subscription", null));
    assertEquals(monthly.status, 200, JSON.stringify(monthly.body));
    // deno-lint-ignore no-explicit-any
    const sub = stripe.sessionsMade.at(-1) as any;
    assertEquals([sub.mode, sub.line_items[0].price_data.recurring], ["subscription", {
      interval: "month",
      interval_count: 1,
    }]);
    const annual = await buy(await plan("Annual", "once", 365));
    assertEquals(annual.status, 200, JSON.stringify(annual.body));
    // deno-lint-ignore no-explicit-any
    const once = stripe.sessionsMade.at(-1) as any;
    assertEquals([once.mode, once.metadata.kind, once.line_items[0].price_data.recurring], [
      "payment",
      "membership_once",
      undefined,
    ]);
    assertEquals((await buy(await plan("Honorary", "coach", null))).status, 404);
  },
);

Deno.test("the bootcamp pack opens Checkout", opts, async () => {
  await bootcamp(sql);
  const r = await call("create-checkout", { pack: true }, { token: signIn(await player(sql, "Packer")) });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertStringIncludes(String(r.body.url), "https://checkout.stripe.com/");
});

Deno.test("while bookings are paused, nobody can start paying", opts, async () => {
  const p = await holding("Paused");
  const pause = (at: Date | null) =>
    sql.begin(async (tx) => {
      await tx`select set_config('tsunami.pause_switch', 'on', true)`;
      await tx`update public.settings set bookings_paused_at = ${at} where id = 1`;
    });
  await pause(new Date());
  const r = await call("create-checkout", { signup_id: p.signup }, { token: p.token });
  await pause(null);
  assertEquals(r.status, 409);
  assertStringIncludes(String(r.body.error), "paused");
});

// ---- Cancelling and refunds ----
Deno.test("a player cancels in time and gets the money back; nobody else can cancel for them", opts, async () => {
  const p = await paid("Canceller");
  const body = { signup_id: p.signup };
  assertEquals((await call("cancel-signup", body, { token: signIn(await player(sql, "Rival")) })).status, 403);
  assertEquals((await call("cancel-signup", body, { token: adminPasswordOnly })).status, 403);
  assertEquals(stripe.refundedSoFar(p.intent), 0);
  const r = await call("cancel-signup", body, { token: p.token });
  assertEquals([r.status, r.body.refunded, r.body.refunded_cents], [200, true, 1500], JSON.stringify(r.body));
  assertEquals([(await signup(sql, p.signup)).status, stripe.refundedSoFar(p.intent)], ["cancelled", 1500]);
  assertEquals((await call("cancel-signup", {}, { token: p.token })).status, 400);
  assertEquals((await call("cancel-signup", { signup_id: crypto.randomUUID() }, { token: p.token })).status, 404);
});

Deno.test("if Stripe is down, the spot is still cancelled and the hourly job sends the refund", opts, async () => {
  const p = await paid("Unlucky");
  stripe.failRefunds = 1;
  const r = await call("cancel-signup", { signup_id: p.signup }, { token: p.token });
  assertEquals([r.status, r.body.refunded, r.body.refunded_cents], [200, false, 0]);
  assertStringIncludes(String(r.body.message), "tried again every hour");
  await sql`update public.signups set cancelled_at = now() - interval '1 hour' where id = ${p.signup}`;
  await call("send-refunds", {}, { headers: { "x-cron-token": CRON_TOKEN } });
  assertEquals(stripe.refundedSoFar(p.intent), 1500);
});

Deno.test("cancelling a held spot closes its Stripe page, unless the payment just went through", opts, async () => {
  const open = async (name: string) => {
    const p = await holding(name);
    await call("create-checkout", { signup_id: p.signup }, { token: p.token });
    const session = await stripe.checkout.sessions.retrieve((await signup(sql, p.signup)).stripe_session_id);
    return { ...p, session };
  };
  const a = await open("Closer");
  assertEquals((await call("cancel-signup", { signup_id: a.signup }, { token: a.token })).status, 200);
  assertEquals([a.session.status, (await signup(sql, a.signup)).status], ["expired", "cancelled"]);
  const b = await open("Racer");
  b.session.status = "complete";
  const r = await call("cancel-signup", { signup_id: b.signup }, { token: b.token });
  assertEquals(r.status, 409);
  assertStringIncludes(String(r.body.error), "just went through");
  assertEquals((await signup(sql, b.signup)).status, "pending", "the payment is still on its way");
});

Deno.test("an admin cancels a practice, and everyone who paid is refunded", opts, async () => {
  const at = await practice(sql);
  const a = await paid("Ann", at), b = await paid("Bob", at);
  const r = await call("cancel-practice", { practice_id: at }, { token: admin });
  assertEquals([r.status, r.body], [200, { ok: true, refunded: 2, pending: 0, failed: [] }]);
  assertEquals([stripe.refundedSoFar(a.intent), stripe.refundedSoFar(b.intent)], [1500, 1500]);
  assertEquals((await call("cancel-practice", {}, { token: admin })).status, 400);
  assertEquals((await call("cancel-practice", { practice_id: crypto.randomUUID() }, { token: admin })).status, 400);
});

Deno.test("an admin refunds part of a payment once, never more than was paid", opts, async () => {
  const p = await paid("Partial");
  const [{ id }] = await sql`select id from public.payments where stripe_id = ${p.intent}`;
  const refund = (amount_cents: number, request_id = crypto.randomUUID() as string) =>
    call("refund-payment", { payment_id: id, amount_cents, request_id }, { token: admin });
  const request = crypto.randomUUID();
  assertEquals((await refund(500, request)).status, 200);
  await refund(500, request);
  assertEquals(stripe.refundedSoFar(p.intent), 500, "the same request again refunds nothing more");
  assertEquals((await refund(1500)).status, 400);
  assertEquals((await refund(500, "x")).status, 400);
  assertEquals((await refund(1.5)).status, 400);
  stripe.failRefunds = 1;
  const down = await refund(200);
  assertEquals(down.status, 502);
  assertStringIncludes(String(down.body.error), "did not go through");
  assertEquals((await call("refund-payment", { pack_purchase_id: "x" }, { token: admin })).status, 400);
  const noPack = await call("refund-payment", { pack_purchase_id: crypto.randomUUID() }, { token: admin });
  assertEquals(noPack.status, 400);
});

// ---- The rest ----
Deno.test(
  "billing opens for someone who has paid before, and explains itself to someone who hasn't",
  opts,
  async () => {
    const id = await player(sql, "Biller"), token = signIn(id);
    const none = await call("billing-portal", {}, { token });
    assertEquals(none.status, 400);
    assertStringIncludes(String(none.body.error), "no billing account yet");
    await sql`update public.profiles set stripe_customer_id = 'cus_biller' where id = ${id}`;
    assertEquals((await call("billing-portal", {}, { token })).body.url, "https://billing.stripe.com/p/session/test");
    assertEquals(live.portals, [{ customer: "cus_biller", return_url: `${SITE}/#account` }]);
  },
);

Deno.test("a player's new name goes to their Stripe customer, and to nobody else's", opts, async () => {
  const id = await player(sql, "Renamed"), token = signIn(id);
  assertEquals((await call("sync-customer", {}, { token })).status, 200, "nothing to change before they pay");
  assertEquals(live.renamed, []);
  await sql`update public.profiles set stripe_customer_id = 'cus_renamed', first_name = 'Sam', last_name = 'New'
    where id = ${id}`;
  // Whose name it is comes from the sign-in, whatever the request says.
  assertEquals((await call("sync-customer", { customer: "cus_other", name: "X" }, { token })).body, { ok: true });
  assertEquals(live.renamed, [{ id: "cus_renamed", name: "Sam New" }]);
});

Deno.test(
  "closing an account needs nothing booked, then removes the Stripe customer and the sign-in",
  opts,
  async () => {
    const busy = await paid("Busy");
    assertEquals((await call("close-account", {}, { token: busy.token })).status, 409);
    const id = await player(sql, "Leaver");
    await sql`update public.profiles set stripe_customer_id = 'cus_leaver' where id = ${id}`;
    const r = await call("close-account", {}, { token: signIn(id) });
    assertEquals([r.status, r.body], [200, { already: false }]);
    assertEquals([stripe.deletedCustomers, live.softDeleted], [["cus_leaver"], [id]]);
  },
);

Deno.test("the other admin tools answer with what happened, or why not", opts, async () => {
  const member = await player(sql, "Member");
  assertEquals((await call("pause-membership", { user_id: member }, { token: admin })).body, { moved_days: 0 });
  assertEquals((await call("pause-membership", {}, { token: admin })).status, 400);
  assertEquals((await call("pause-membership", { user_id: member }, { token: signIn(member) })).body, {
    moved_days: 0,
  });
  assertEquals((await call("pause-membership", { user_id: admin }, { token: signIn(member) })).status, 403);
  assertEquals((await call("discount-sync", {}, { token: admin })).body, {
    ok: true,
    ended: 0,
    resumed: 0,
    failed: [],
  });
  assertEquals((await call("money-check", { days: 500 }, { token: admin })).status, 200);
  assertEquals((await call("charge-saved-card", {}, { token: admin })).status, 400);
  const spot = await paid("Settled");
  const nothing = await call("charge-saved-card", { signup_id: spot.signup }, { token: admin });
  assertEquals(nothing.body.error, "Nothing is owed for that spot.");
  assertEquals((await call("reconcile-pack-checkout", { purchase_id: "x" }, { token: admin })).status, 400);
  const half = { purchase_id: crypto.randomUUID(), stripe_case: "case_123456" };
  assertEquals((await call("reconcile-pack-checkout", half, { token: admin })).status, 400);
});

Deno.test(
  "bank payout sync is read-only, two-step admin-only, and stores only daily USD bank totals",
  opts,
  async () => {
    const { stripe: client } = await import("../../supabase/functions/_shared/lib.ts");
    const original = client.payouts;
    const sent: unknown[] = [];
    const stamp = Date.parse("2025-01-03T00:00:00Z") / 1000;
    Object.assign(client, {
      payouts: {
        list(query: unknown) {
          sent.push(query);
          return [
            { type: "bank_account", currency: "usd", arrival_date: stamp, amount: 7500 },
            { type: "bank_account", currency: "usd", arrival_date: stamp, amount: 2500 },
            { type: "card", currency: "usd", arrival_date: stamp, amount: 500 },
            { type: "bank_account", currency: "cad", arrival_date: stamp, amount: 2000 },
          ];
        },
      },
    });
    try {
      const args = { payout_from: "2025-01-02", payout_to: "2025-01-04" };
      assertEquals((await call("money-check", args, { token: adminPasswordOnly })).status, 403);
      assertEquals((await call("money-check", args, { headers: { "x-cron-token": CRON_TOKEN } })).status, 403);
      assertEquals((await call("money-check", { ...args, payout_to: "2025-02-30" }, { token: admin })).status, 400);
      assertEquals((await call("money-check", { ...args, payout_to: "2027-01-04" }, { token: admin })).status, 400);
      assertEquals((await call("money-check", args, { token: admin })).status, 200);
      assertEquals(sent.length, 1);
      const rows = await sql`select day::text, cents::integer from public.treasurer_payout_days order by day`;
      assertEquals(rows.map((row) => [row.day, row.cents]), [
        ["2025-01-02", 0],
        ["2025-01-03", 10000],
        ["2025-01-04", 0],
      ]);
      Object.assign(client, {
        payouts: {
          list: () => {
            throw new Error("Offline");
          },
        },
      });
      assertEquals((await call("money-check", args, { token: admin })).status, 502);
    } finally {
      Object.assign(client, { payouts: original });
    }
  },
);

Deno.test("queued emails leave from the club's address, under its name", opts, async () => {
  await sql`delete from public.email_outbox`;
  post.mail.length = 0;
  const id = await player(sql, "Reader");
  await sql`select public.queue_email(${id}, 'promoted', 'A spot opened', 'Claim it within 2 hours.')`;
  const r = await call("send-email", {}, { headers: { "x-cron-token": CRON_TOKEN } });
  assertEquals([r.status, r.body.sent], [200, 1], JSON.stringify(r.body));
  assertEquals(post.mail.length, 1);
  assertStringIncludes(post.mail[0], "From: TEST SF Tsunami <club@example.test>");
  assertStringIncludes(post.mail[0], "Subject: A spot opened");
});

Deno.test("a phone alert is encrypted for the phone, and a phone that is gone is forgotten", opts, async () => {
  const id = await player(sql, "Phone");
  const url = (bytes: ArrayBuffer | Uint8Array) =>
    btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replaceAll("+", "-").replaceAll("/", "_")
      .replace(/=+$/, "");
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const key = url(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = url(crypto.getRandomValues(new Uint8Array(16)));
  await sql`delete from public.push_outbox`;
  await sql`insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
            values (${id}, 'https://push.example.test/phone', ${key}, ${auth})`;
  const alert = async (status: number) => {
    live.pushAnswers(status);
    await sql`select public.queue_push(${id}, 'promoted', 'A spot opened', 'Claim it within 2 hours.', '/')`;
    return (await call("send-push", {}, { headers: { "x-cron-token": CRON_TOKEN } })).body;
  };
  assertEquals(await alert(201), { alerts: 1, sent: 1, failed: 0, gone: 0 });
  const sent = live.outside.at(-1)!;
  assertEquals([sent.url, sent.headers.get("Content-Encoding")], ["https://push.example.test/phone", "aes128gcm"]);
  assert(sent.headers.get("Authorization")?.startsWith("vapid "));
  assertEquals((await alert(410)).gone, 1);
  assertEquals((await sql`select 1 from public.push_subscriptions where user_id = ${id}`).length, 0);
});

Deno.test("a live Stripe key is refused until live payments are deliberately allowed", opts, async () => {
  const load = async (key: string, allow: string, copy: string) => {
    Deno.env.set("STRIPE_SECRET_KEY", key);
    Deno.env.set("STRIPE_ALLOW_LIVE", allow);
    const { stripeNotReady } = await import(`../../supabase/functions/_shared/lib.ts?${copy}`);
    return stripeNotReady()?.status ?? "ready";
  };
  const liveKey = ["sk", "live", "fake"].join("_");
  assertEquals(await load(liveKey, "", "live"), 503);
  assertEquals(await load(liveKey, "yes", "live-yes"), 503);
  assertEquals(await load(liveKey, "true", "live-allowed"), "ready");
  assertEquals(await load("", "", "none"), 503);
  Deno.env.set("STRIPE_SECRET_KEY", "sk_test_fake_key");
  Deno.env.delete("STRIPE_ALLOW_LIVE");
});

// ---- The private calendar link ----
Deno.test("calendar: a private link follows its owner's bookings until it is replaced", opts, async () => {
  const swimmer = await paid("Calla"), other = await paid("Otto");
  const make = (id: string) =>
    sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${id}, true)`;
      const [row] = await tx`select public.make_my_calendar_link(false) as link`;
      return row.link.token as string;
    });
  const read = (path: string, method = "GET") =>
    live.send("calendar", new Request(`http://supabase.test/functions/v1/calendar${path}`, { method }));

  const key = await make(swimmer.id);
  const first = await read(`/${key}.ics`);
  const text = String(first.body.text);
  assertEquals(first.status, 200);
  assertStringIncludes(text, `UID:${swimmer.signup}@`);
  assert(!text.includes(other.signup));

  await sql`update public.practices set cancelled = true where id = ${swimmer.practice}`;
  assert(!String((await read(`/${key}.ics`)).body.text).includes("BEGIN:VEVENT"));

  const next = await make(swimmer.id);
  assertEquals((await read(`/${key}.ics`)).status, 404);
  assertEquals((await read(`/${next}.ics`)).status, 200);

  // The check before each publish reads a 404 without a key as "not deployed".
  assertEquals((await read("")).status, 400);
  for (const wrong of ["/x.ics", `/${"0".repeat(64)}.ics`, `/${next}`, `/${next.toUpperCase()}Z.ics`]) {
    assertEquals((await read(wrong)).status, 404, wrong);
  }
  assertEquals((await read(`/${next}.ics`, "HEAD")).status, 200);
  assertEquals((await read(`/${next}.ics`, "POST")).status, 405);
});

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    post.close();
    await sql.end();
  },
});
