// Real Stripe test-mode payments against the REAL Supabase project: pays on Stripe's hosted Checkout with Stripe's
// test cards, lets Stripe deliver the webhooks, and checks the database after each step. Nothing here is faked.
//
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup <ref> /tmp/live.json
//   SUPABASE_ACCESS_TOKEN=... node tests/live/stripe_live.cjs /tmp/live.json <ref>
//   (after an interrupted run) SUPABASE_ACCESS_TOKEN=... node tests/live/stripe_live.cjs /tmp/live.json <ref> cancel-membership
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>
//
// Needs: STRIPE_SECRET_KEY (sk_test_...) and STRIPE_WEBHOOK_SECRET set on the project, and network access to Stripe's
// checkout and billing pages. It serves the site on http://localhost:8080; Checkout and the billing portal send the
// player back there (the functions return payers to a local copy whatever SITE_URL is). It creates test practices named tsunami-e2e-* (cleanup deletes them) and a test-mode subscription, which it
// cancels in the billing portal. SHOTS=/dir saves a screenshot when a step fails.
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { finishTwoStep } = require("./totp.cjs");

const ROOT = path.resolve(__dirname, "../..");
const SITE = path.join(ROOT, "site");
const live = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const REF = process.argv[3];
// SITE=https://app.tsunamipolo.org tests the hosted site (Stripe returns payers to SITE_URL); otherwise site/ is
// served on localhost.
const BASE = (process.env.SITE || "http://localhost:8080").replace(/\/$/, "");
const [P1, P2] = live.practices;
const PLAYER = live.player.id, COACH = live.coach.id, FRESH = live.leaver.id;
let failures = 0;
const ok = (cond, label) => {
  if (cond) console.log("PASS  " + label);
  else {
    failures++;
    console.log("FAIL  " + label);
  }
};
const sql = (q) =>
  JSON.parse(execFileSync("python3", [path.join(ROOT, "scripts/supabase_sql.py"), REF, "-c", q], { encoding: "utf8" }))
    .rows;
const one = (q) => sql(q)[0] || {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(label, fn, ms = 60000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = fn();
    if (last) return last;
    await sleep(2500);
  }
  throw new Error("timed out waiting for " + label);
}

function serve() {
  if (process.env.SITE) return Promise.resolve({ close() {} });
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const file = path.join(SITE, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!file.startsWith(SITE) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(8080, "127.0.0.1", () => r(server)));
}
function launchOptions() {
  const p = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!p) return {};
  const u = new URL(p);
  return {
    proxy: {
      server: `${u.protocol}//${u.host}`,
      username: decodeURIComponent(u.username) || undefined,
      password: decodeURIComponent(u.password) || undefined,
      bypass: "127.0.0.1,localhost",
    },
  };
}

let browser;
async function signIn(who) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1000 } });
  const p = await ctx.newPage();
  // Browser errors and the app's messages, printed when a step fails (no names or emails: the app's own wording).
  p.seen = [];
  p.on("pageerror", (e) => p.seen.push("page error: " + e.message.split("\n")[0]));
  p.on("console", (m) => {
    if (m.type() === "error" && new URL(p.url()).origin === BASE) p.seen.push("console: " + m.text().slice(0, 200));
  });
  await p.goto(BASE + "/#sign-in");
  await p.getByRole("heading", { name: "Sign in" }).waitFor();
  await p.getByLabel("Email").fill(who.email);
  await p.getByLabel("Password").fill(who.password);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.locator(`#p-${P1}:not(#schedule *)`).waitFor({ timeout: 30000 }); // not the signed-out schedule's row
  await finishTwoStep(p, BASE, who); // coaches only
  return p;
}
const toast = (p, text) => p.locator(".toast").filter({ hasText: text }).first().waitFor({ timeout: 60000 });

// Stripe's hosted Checkout draws its form inside a js.stripe.com frame ("elements-inner"). Older layouts put the
// fields in the page itself; both are handled.
const checkoutForm = (p) => p.frameLocator('iframe[src*="elements-inner"]').first();
// Pay on Stripe's hosted Checkout with a test card. Returns once the payment was submitted.
async function payOnCheckout(p, card = "4242424242424242") {
  await p.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 });
  if (!/cs_test_/.test(p.url())) throw new Error("Checkout is not in test mode: refusing to pay");
  await p.waitForLoadState("domcontentloaded");
  const inPage = await p.locator("#cardNumber").count().catch(() => 0);
  const f = inPage ? null : checkoutForm(p);
  const q = (frameSel, pageSel) => (f ? f.locator(frameSel) : p.locator(pageSel));
  const number = q("#payment-numberInput", "#cardNumber");
  // Cards-only Checkout shows the card fields straight away; with several methods, "Card" must be picked first.
  const cardChoice = f
    ? f.getByRole("button", { name: /^Card/ }).first()
    : p.getByRole("radio", { name: /^Card/ }).first();
  await number.or(cardChoice).first().waitFor({ timeout: 30000 });
  if (!(await number.isVisible().catch(() => false))) await cardChoice.click();
  await number.waitFor({ state: "visible", timeout: 20000 });
  await number.fill(card);
  await q("#payment-expiryInput", "#cardExpiry").fill("12 / 34");
  await q("#payment-cvcInput", "#cardCvc").fill("123");
  for (
    const [fs, ps, v] of [["#payment-nameInput", "#billingName", "Pat Test"], [
      "#payment-postalCodeInput",
      "#billingPostalCode",
      "94124",
    ]]
  ) {
    const el = q(fs, ps);
    if (await el.isVisible().catch(() => false)) await el.fill(v);
  }
  // Do not save the test card to Stripe Link (that would ask for a phone number).
  const link = q("#payment-linkOptInInput", "#enableStripePass");
  if (await link.isVisible().catch(() => false) && await link.isChecked().catch(() => false)) await link.uncheck();
  await (f
    ? f.locator('[data-testid="payment-form-submit-button"]')
    : p.locator('[data-testid="hosted-payment-submit-button"]')).click();
}
// Pay on Checkout by ACH bank debit with Stripe's test bank: "Test (Non-OAuth)", account "Success" (••••6789).
// Stripe's bank-connection screens run in a "linked-accounts-inner" frame; the optional "Save with Link" is skipped.
async function payByBankOnCheckout(p) {
  await p.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 });
  if (!/cs_test_/.test(p.url())) throw new Error("Checkout is not in test mode: refusing to pay");
  const f = checkoutForm(p);
  const bank = f.getByRole("button", { name: /^US bank account/ }).first();
  await bank.waitFor({ timeout: 30000 });
  await bank.click();
  await f.getByLabel("Full name").first().fill("Pat Test");
  await f.getByText("Test (Non-OAuth)", { exact: true }).first().click();
  const fc = p.frameLocator('iframe[src*="linked-accounts-inner"]').first();
  for (const name of [/^Agree and continue$/i, /^Connect account$/i, /^Finish without saving$/i, /^Continue to /i]) {
    if (/Connect account/.test(name.source)) {
      await fc.getByText("Select account").first().waitFor({ timeout: 30000 });
      const success = fc.getByText(/^Success$/).first();
      if (
        !(await fc.getByRole("radio", { checked: true }).count()) &&
        !(await fc.getByRole("checkbox", { checked: true }).count())
      ) await success.click();
    }
    const b = fc.getByRole("button", { name }).first();
    await b.waitFor({ timeout: 30000 });
    await b.click();
  }
  // Wait until the linked account shows in the form and the bank window has closed, or the click is lost.
  await f.getByText(/•••• 6789/).first().waitFor({ timeout: 30000 });
  await p.locator('iframe[src*="linked-accounts-inner"]').waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
  await sleep(1500);
  await f.locator('[data-testid="payment-form-submit-button"]').click();
}
// Text Stripe shows on Checkout (in the page or inside its form frame).
async function checkoutSays(p, re, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (const loc of [p.getByText(re), checkoutForm(p).getByText(re)]) {
      if (await loc.first().isVisible().catch(() => false)) return true;
    }
    await sleep(1000);
  }
  throw new Error("Checkout never said " + re);
}
// Cancel the membership in Stripe's billing portal. The portal lists plans first; the cancel link is on the plan's page,
// and Stripe asks to confirm.
async function cancelInPortal(p) {
  await p.goto(BASE + "/#account");
  await p.getByRole("button", { name: "Manage billing" }).first().click();
  await p.waitForURL(/billing\.stripe\.com/, { timeout: 45000 });
  if (!/test_/.test(p.url())) throw new Error("billing portal is not in test mode: refusing to cancel");
  const cancel = p.getByRole("link", { name: /Cancel (subscription|plan)/i }).or(
    p.getByRole("button", { name: /Cancel (subscription|plan)/i }),
  );
  const plan = p.getByRole("link", { name: /membership/i }).first();
  await cancel.first().or(plan).waitFor({ timeout: 30000 });
  if (!(await cancel.first().isVisible().catch(() => false))) await plan.click();
  await cancel.first().click();
  const confirm = p.getByRole("button", { name: /Cancel (subscription|plan)/i }).last();
  await confirm.waitFor({ timeout: 20000 });
  await confirm.click();
}
const backOnSite = (p) => p.waitForURL((u) => u.origin === BASE, { timeout: 90000 });

const lastSignup = (practice, user = PLAYER) =>
  one(
    `select id, status, paid_via, stripe_payment_intent as pi, refunded_at is not null as refunded, refund_pct, late_cancel, cancel_reason from public.signups where user_id = '${user}' and practice_id = '${practice}' order by created_at desc limit 1`,
  );
const payment = (pi) =>
  one(
    `select receipt_no, amount_cents, refunded_cents, status, (select receipt_url is not null from public.payments x where x.stripe_id = '${pi}') as has_receipt from public.payment_list where stripe_id = '${pi}'`,
  );
const refundRows = (pi) =>
  sql(
    `select stripe_id, amount_cents from public.payments where kind = 'refund' and refund_for = '${pi}' order by created_at`,
  );

function testPractice(name, startsIn, extra = {}) {
  const cols = { field_cap: 28, goalie_cap: 4, fee_cents: 1500, kind: "practice", refund_policy: "standard", ...extra };
  return one(
    `insert into public.practices (name, title, address, starts_at, ends_at, opens_at, fee_cents, field_cap, goalie_cap, cancel_by, full_refund_by, late_refund_pct, kind, refund_policy)
    values ('${name}', 'Test pool (${name})', '', now() + interval '${startsIn}', now() + interval '${startsIn}' + interval '2 hours', now() - interval '1 hour', ${cols.fee_cents},
            ${cols.field_cap}, ${cols.goalie_cap}, now() + interval '${startsIn}' - interval '3 hours', now() + interval '${startsIn}' - interval '24 hours', 50,
            '${cols.kind}', '${cols.refund_policy}') returning id`,
  ).id;
}
// The payment choices Checkout shows (radios in the page, or buttons inside its form frame, depending on the layout).
const METHODS = ["Card", "Bank", "US bank account", "Cash App Pay", "Klarna", "Amazon Pay", "Affirm", "Afterpay"];
async function checkoutMethods(p) {
  await p.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 });
  const end = Date.now() + 30000;
  let seen = [];
  while (Date.now() < end) {
    seen = [];
    for (const m of METHODS) {
      const name = new RegExp("^" + m + "\\b");
      for (const root of [p, checkoutForm(p)]) {
        for (const role of ["radio", "button"]) {
          if (await root.getByRole(role, { name }).count().catch(() => 0)) { if (!seen.includes(m)) seen.push(m); }
        }
      }
    }
    const cardFields = await checkoutForm(p).locator("#payment-numberInput").isVisible().catch(() => false) ||
      await p.locator("#cardNumber").isVisible().catch(() => false);
    if (seen.includes("Card") || cardFields) return seen.length ? seen : ["Card"];
    await sleep(1000);
  }
  return seen;
}
// Practice and event Checkout: cards (Apple Pay and Google Pay ride on cards) and Link, whose "Bank" option is Instant
// Bank Payments and confirms at once (Stripe, Dec 14; James kept Link on, Dec 15). Nothing that takes days to clear.
const DELAYED_OR_EXTRA = ["US bank account", "Cash App Pay", "Klarna", "Amazon Pay", "Affirm", "Afterpay"];

let shot = 0;
async function step(name, p, fn) {
  if (process.env.STEPS && !process.env.STEPS.split(",").includes(name.split(".")[0])) return;
  console.log("--- " + name);
  try {
    await fn();
  } catch (e) {
    failures++;
    console.log("FAIL  " + name + ": " + e.message.split("\n")[0]);
    if (p) {
      const toasts = await p.locator(".toast").allInnerTexts().catch(() => []);
      if (toasts.length) console.log("      on screen: " + toasts.join(" | "));
      for (const x of (p.seen || []).splice(0)) console.log("      " + x);
    }
    if (process.env.SHOTS && p) {
      await p.screenshot({ path: path.join(process.env.SHOTS, `fail-${++shot}.png`) }).catch(() => {});
    }
  }
}

(async () => {
  if (process.argv[4] !== "cancel-membership") {
    // Every step expects a player who has to pay. Other live checks leave memberships and signups behind.
    const used = one(
      `select (select count(*) from public.memberships where user_id in ('${PLAYER}', '${FRESH}'))::int m, (select count(*) from public.signups where user_id in ('${PLAYER}', '${FRESH}'))::int s`,
    );
    if (used.m || used.s) {
      console.error(
        `The test players already have ${used.m} membership(s) and ${used.s} signup(s). Run tests/live/accounts.py cleanup, then setup, first.`,
      );
      process.exit(2);
    }
  }
  const server = await serve();
  browser = await chromium.launch(launchOptions());
  if (process.argv[4] === "cancel-membership") {
    // Clean up after an interrupted run: cancel the test player's membership in the portal.
    try {
      await cancelInPortal(await signIn(live.player));
      const r = await until("the cancellation webhook", () => {
        const m = one(`select status, cancel_at_period_end from public.memberships where user_id = '${PLAYER}'`);
        return m.cancel_at_period_end || m.status === "canceled" ? m : null;
      });
      console.log("membership:", r.status, r.cancel_at_period_end ? "(ends at period end)" : "");
    } finally {
      await browser.close();
      server.close();
    }
    return;
  }
  const SOON = testPractice("tsunami-e2e-soon", "10 hours");
  const FULL = testPractice("tsunami-e2e-full", "5 days", { field_cap: 1 });
  const LATE = testPractice("tsunami-e2e-late", "6 days", { field_cap: 1 });
  const EVENT = testPractice("tsunami-e2e-event-paid", "8 days", { kind: "event", fee_cents: 2500 });
  const NOREF = testPractice("tsunami-e2e-event-norefund", "9 days", {
    kind: "event",
    fee_cents: 2500,
    refund_policy: "none",
  });
  let pl, coach;
  try {
    pl = await signIn(live.player);
    coach = await signIn(live.coach);
    let pi1, pi2;

    await step("A. pay $15 for a practice with a test card", pl, async () => {
      await pl.locator("#p-" + P1).getByRole("button", { name: "Reserve a field spot" }).click();
      const methods = await checkoutMethods(pl);
      console.log("      Checkout offers: " + methods.join(", "));
      ok(
        methods.includes("Card") && !methods.some((m) => DELAYED_OR_EXTRA.includes(m)),
        "practice Checkout offers cards and Link: no ACH bank debit, Cash App, Klarna or Amazon Pay",
      );
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(pl, "You're in! See you at the pool.");
      const s = lastSignup(P1);
      pi1 = s.pi;
      ok(
        s.status === "confirmed" && s.paid_via === "stripe" && /^pi_/.test(s.pi || ""),
        "Stripe's webhook confirmed the spot as paid by card",
      );
      const pay = payment(pi1);
      ok(
        pay.amount_cents === 1500 && pay.receipt_no >= 1001 && pay.has_receipt && pay.status === "paid",
        "payment recorded: $15, receipt number, Stripe receipt link",
      );
    });

    await step("B. cancel more than 24 hours before: full refund", pl, async () => {
      await pl.reload();
      await pl.locator("#p-" + P1).getByRole("button", { name: "Cancel spot" }).click();
      ok(
        await pl.getByRole("dialog").getByText("Your $15 is refunded to your card.").isVisible(),
        "dialog promises a full refund",
      );
      await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
      await toast(pl, "$15 is on its way back to your card.");
      const s = lastSignup(P1);
      ok(
        s.status === "cancelled" && s.refund_pct === 100 && s.refunded && !s.late_cancel,
        "signup cancelled with a 100% refund, not late",
      );
      await until("the refund webhook", () => refundRows(pi1).length >= 1);
      await sleep(8000); // let charge.refunded arrive too: it must not record the refund twice
      const rows = refundRows(pi1);
      ok(
        rows.length === 1 && rows[0].amount_cents === -1500 && payment(pi1).status === "refunded",
        "Stripe refunded $15, recorded once, payment shows Refunded",
      );
    });

    await step("C. cancel 10 hours before: 50% back", pl, async () => {
      await pl.reload();
      await pl.locator("#p-" + SOON).getByRole("button", { name: "Reserve a field spot" }).click();
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(pl, "You're in! See you at the pool.");
      const pi = lastSignup(SOON).pi;
      await pl.locator("#p-" + SOON).getByRole("button", { name: "Cancel spot" }).click();
      ok(
        await pl.getByRole("dialog").getByText(/You get 50% back \(\$7\.50\)/).isVisible(),
        "dialog says 50% back ($7.50)",
      );
      await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
      await toast(pl, "$7.50 is on its way back to your card.");
      const s = lastSignup(SOON);
      ok(
        s.status === "cancelled" && s.refund_pct === 50 && s.late_cancel,
        "signup cancelled at 50%, counted as a late cancel",
      );
      await until("the refund record", () => refundRows(pi).length >= 1);
      await sleep(8000);
      const rows = refundRows(pi), pay = payment(pi);
      ok(
        rows.length === 1 && rows[0].amount_cents === -750 && pay.status === "partly_refunded" &&
          pay.refunded_cents === 750,
        "Stripe refunded $7.50; payment shows Partly refunded",
      );
    });

    await step("D. coach refunds $5, then the player cancels in time and gets the $10 left", pl, async () => {
      await pl.reload();
      await pl.locator("#p-" + P2).getByRole("button", { name: "Reserve a field spot" }).click();
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(pl, "You're in! See you at the pool.");
      pi2 = lastSignup(P2).pi;
      const no = payment(pi2).receipt_no;
      await coach.goto(BASE + "/#coach/payments");
      const row = coach.locator("#paylist .li").filter({ hasText: "#" + no + " " });
      await row.waitFor({ timeout: 30000 });
      await row.getByRole("button", { name: "Refund" }).click();
      await coach.locator("#r_amount").fill("5");
      await coach.getByRole("dialog").getByRole("button", { name: "Refund", exact: true }).click();
      await toast(coach, "Refunded $5.");
      const s = lastSignup(P2);
      ok(
        refundRows(pi2).length === 1 && payment(pi2).status === "partly_refunded" && s.status === "confirmed" &&
          !s.refunded,
        "coach refunded $5 in Stripe; the spot stays and is not marked refunded",
      );
      await pl.reload();
      await pl.locator("#p-" + P2).getByRole("button", { name: "Cancel spot" }).click();
      await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
      await toast(pl, "$10 is on its way back to your card.");
      await until("the second refund", () => refundRows(pi2).length >= 2);
      await sleep(8000);
      const rows = refundRows(pi2), pay = payment(pi2);
      ok(
        rows.length === 2 && rows.reduce((a, r) => a + r.amount_cents, 0) === -1500 && pay.status === "refunded" &&
          lastSignup(P2).refunded,
        "the player got the $10 left; $15 refunded in all, recorded once each",
      );
    });

    await step("E. a declined card books nothing", pl, async () => {
      await pl.goto(BASE + "/");
      await pl.locator("#p-" + P1).getByRole("button", { name: "Reserve a field spot" }).click();
      await payOnCheckout(pl, "4000000000000002");
      await checkoutSays(pl, /declined/i);
      const s = lastSignup(P1);
      ok(s.status === "pending" && !s.pi, "Stripe declined the card; the spot is only held, with no payment");
      await pl.goto(BASE + "/");
      await pl.locator("#p-" + P1).getByRole("button", { name: "Give up spot" }).click();
      await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
      await toast(pl, "Spot cancelled.");
      ok(lastSignup(P1).status === "cancelled", "the held spot is given up");
    });

    await step("F. waitlist: a spot opens, the player pays to claim it", pl, async () => {
      sql(
        `insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values ('${FULL}', '${COACH}', 'field', 'confirmed', 'manual', 0)`,
      );
      await pl.goto(BASE + "/");
      await pl.locator("#p-" + FULL).getByRole("button", { name: "Join the field waitlist" }).click();
      await toast(pl, "You're on the field waitlist");
      ok(lastSignup(FULL).status === "waitlist", "the player is on the waitlist");
      sql(`update public.practices set field_cap = 2 where id = '${FULL}'`);
      const s = lastSignup(FULL);
      ok(s.status === "pending", "raising the cap moved the player up to a held spot");
      await pl.reload();
      await pl.getByText("A spot opened, pay to claim it.").waitFor({ timeout: 30000 });
      await pl.locator(".banner").filter({ hasText: "A spot opened" }).getByRole("button", { name: "Pay $15" }).click();
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(pl, "You're in! See you at the pool.");
      const after = lastSignup(FULL);
      ok(
        after.status === "confirmed" && after.paid_via === "stripe",
        "paying from the banner confirmed the promoted spot",
      );
    });

    await step("G. coach cancels a practice: everyone who paid is refunded", coach, async () => {
      const pi = lastSignup(FULL).pi;
      await coach.goto(BASE + "/#practices");
      const card = coach.locator("#p-" + FULL);
      await card.getByRole("button", { name: "Club tools ⌄" }).click();
      await card.getByRole("button", { name: "Cancel practice" }).click();
      await coach.getByRole("dialog").getByRole("button", { name: "Cancel practice" }).click();
      await toast(coach, "Cancelled.");
      const s = lastSignup(FULL);
      ok(
        s.status === "cancelled" && s.cancel_reason === "practice_cancelled" && s.refund_pct === 100,
        "the player's spot is cancelled by the practice cancellation",
      );
      await until("the practice refund", () => refundRows(pi).length >= 1);
      ok(
        refundRows(pi)[0].amount_cents === -1500 && payment(pi).status === "refunded",
        "Stripe refunded the player's $15 in full",
      );
    });

    await step("H. a payment that arrives after the spot is gone is refunded automatically", pl, async () => {
      await pl.goto(BASE + "/");
      await pl.locator("#p-" + LATE).getByRole("button", { name: "Reserve a field spot" }).click();
      await pl.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 });
      const held = lastSignup(LATE);
      sql(`update public.signups set hold_expires_at = now() - interval '1 minute' where id = '${held.id}'`);
      sql("select public.expire_holds()");
      sql(
        `insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values ('${LATE}', '${COACH}', 'field', 'confirmed', 'manual', 0)`,
      );
      ok(lastSignup(LATE).status === "cancelled", "the unpaid hold expired and someone else took the only spot");
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(
        pl,
        "That spot was gone by the time your payment arrived, so we refunded you in full. Pick another practice, or join the waitlist.",
      );
      const paid = await until(
        "the late payment",
        () =>
          one(`select stripe_id from public.payments where signup_id = '${held.id}' and kind = 'drop_in'`).stripe_id,
      );
      ok(lastSignup(LATE).status === "cancelled", "the late payment did not take the spot");
      await until("the automatic refund", () => refundRows(paid).length >= 1);
      ok(
        refundRows(paid).length === 1 && refundRows(paid)[0].amount_cents === -1500,
        "Stripe refunded the late payment in full, automatically, once",
      );
      ok(
        one(`select count(*)::int as n from public.signups where practice_id = '${LATE}' and status = 'confirmed'`)
          .n === 1,
        "the practice is not overbooked",
      );
    });

    await step(
      "I. membership: pay by ACH bank debit, practices are covered, cancel in the billing portal",
      pl,
      async () => {
        await pl.goto(BASE + "/#account");
        await pl.locator("#membership").getByRole("button", { name: "Join" }).first().click();
        const methods = await checkoutMethods(pl);
        ok(
          methods.includes("US bank account") && methods.includes("Card"),
          "membership Checkout offers ACH bank debit and cards",
        );
        await payByBankOnCheckout(pl);
        await backOnSite(pl);
        await toast(pl, "Your membership is on. Welcome! Go book a practice.");
        const m = await until("the membership", () => {
          const r = one(
            `select m.status, pl.name, m.stripe_subscription_id from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = '${PLAYER}'`,
          );
          return r.status === "active" ? r : null;
        });
        ok(
          m.name === "Monthly" && /^sub_/.test(m.stripe_subscription_id),
          "Monthly membership paid by ACH is active from Stripe's subscription",
        );
        // A bank debit is "processing" before the invoice is paid: Stripe test mode took 68 seconds on Dec 15.
        const inv = await until("the membership invoice", () =>
          one(
              `select amount_cents, receipt_no from public.payments where user_id = '${PLAYER}' and kind = 'membership'`,
            ).amount_cents
            ? one(
              `select amount_cents, receipt_no from public.payments where user_id = '${PLAYER}' and kind = 'membership'`,
            )
            : null, 180000);
        ok(
          inv.amount_cents === 6000 && inv.receipt_no >= 1001,
          "the $60 membership payment is recorded with a receipt number",
        );
        await pl.goto(BASE + "/");
        await pl.locator("#p-" + P2).getByRole("button", { name: "Reserve a goalie spot" }).click();
        await toast(pl, "You're in. Covered by your membership.");
        ok(lastSignup(P2).paid_via === "membership", "a practice is covered by the membership with no payment");
        await cancelInPortal(pl);
        ok(true, "Manage billing opens Stripe's billing portal and the plan can be cancelled there");
        const after = await until("the cancellation webhook", () => {
          const r = one(`select status, cancel_at_period_end from public.memberships where user_id = '${PLAYER}'`);
          return r.cancel_at_period_end || r.status === "canceled" ? r : null;
        });
        ok(
          after.cancel_at_period_end || after.status === "canceled",
          "cancelling in the portal reached the database (" +
            (after.status === "canceled" ? "canceled now" : "ends at period end") + ")",
        );
      },
    );

    await step(
      "J. a member pays for an event (memberships cover practices, not events); full refund in time",
      pl,
      async () => {
        ok(
          one(`select status from public.memberships where user_id = '${PLAYER}'`).status === "active",
          "the player still has an active membership (it ends at period end)",
        );
        await pl.goto(BASE + "/");
        await pl.locator("#p-" + EVENT).getByRole("button", { name: "Reserve a field spot" }).click();
        const methods = await checkoutMethods(pl);
        ok(
          methods.includes("Card") && !methods.some((m) => DELAYED_OR_EXTRA.includes(m)),
          "the membership did not cover the event: the player is sent to Checkout (cards)",
        );
        ok(await checkoutSays(pl, /SF Tsunami event: tsunami-e2e-event-paid/), "Checkout names the event");
        await payOnCheckout(pl);
        await backOnSite(pl);
        await toast(pl, "You're in! See you at the pool.");
        const s = lastSignup(EVENT);
        ok(
          s.status === "confirmed" && s.paid_via === "stripe" && payment(s.pi).amount_cents === 2500,
          "the event is paid by card: $25",
        );
        await pl.reload();
        await pl.locator("#p-" + EVENT).getByRole("button", { name: "Cancel spot" }).click();
        ok(
          await pl.getByRole("dialog").getByText("Your $25 is refunded to your card.").isVisible(),
          "dialog promises the usual full refund",
        );
        await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
        await toast(pl, "$25 is on its way back to your card.");
        await until("the event refund", () => refundRows(s.pi).length >= 1);
        ok(
          refundRows(s.pi).length === 1 && refundRows(s.pi)[0].amount_cents === -2500 &&
            payment(s.pi).status === "refunded",
          "Stripe refunded the $25 event payment, once",
        );
      },
    );

    await step("K. a No refunds event: cancelling frees the spot but refunds nothing", pl, async () => {
      await pl.goto(BASE + "/");
      const card = pl.locator("#p-" + NOREF);
      ok(
        await card.getByText("No refunds", { exact: true }).first().waitFor({ timeout: 20000 }).then(
          () => true,
          () => false,
        ),
        "the event card says No refunds",
      );
      await card.getByRole("button", { name: "Reserve a field spot" }).click();
      await payOnCheckout(pl);
      await backOnSite(pl);
      await toast(pl, "You're in! See you at the pool.");
      const s = lastSignup(NOREF);
      ok(s.status === "confirmed" && payment(s.pi).amount_cents === 2500, "the No refunds event is paid: $25");
      await pl.reload();
      await pl.locator("#p-" + NOREF).getByRole("button", { name: "Cancel spot" }).click();
      ok(
        await pl.getByRole("dialog").getByText(/has no refunds, so your payment is not refunded/).isVisible(),
        "dialog says there is no refund",
      );
      await pl.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
      await toast(pl, "Spot cancelled.");
      const after = lastSignup(NOREF);
      await sleep(15000); // give a wrong refund time to show up
      ok(
        after.status === "cancelled" && !after.refunded && (after.refund_pct || 0) === 0,
        "the spot is freed with no refund",
      );
      ok(
        refundRows(s.pi).length === 0 && payment(s.pi).status === "paid",
        "nothing was refunded in Stripe; the payment still shows Paid",
      );
    });

    await step("L. annual plan: one card payment, starting when the current membership ends", pl, async () => {
      const before = one(`select current_period_end as e, status from public.memberships where user_id = '${PLAYER}'`);
      const startRef = before.status === "active" && before.e && Date.parse(before.e) > Date.now()
        ? Date.parse(before.e)
        : Date.now();
      await pl.goto(BASE + "/#account");
      const annual = pl.locator("#membership .plan").filter({ hasText: /Annual/i });
      await annual.waitFor({ timeout: 20000 });
      ok(
        /one payment · 365 days/i.test(await annual.innerText()),
        "the annual plan is sold as one payment for 365 days",
      );
      await annual.getByRole("button", { name: /Renew|Join/ }).click();
      await checkoutMethods(pl);
      ok(await checkoutSays(pl, /365 days/), "Checkout names the annual plan's 365 days");
      await payOnCheckout(pl);
      await backOnSite(pl);
      const m = await until("the annual membership", () => {
        const r = one(
          `select pl.name, m.source, m.status, m.current_period_end as e, m.stripe_subscription_id as sub from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = '${PLAYER}'`,
        );
        return r.name === "Annual" ? r : null;
      });
      const days = (Date.parse(m.e) - startRef) / 864e5;
      ok(
        m.source === "once" && m.status === "active" && !m.sub && Math.abs(days - 365) < 0.05,
        `annual recorded as one payment, ending 365 days after ${
          startRef > Date.now() + 864e5 ? "the old membership ends" : "today"
        } (${days.toFixed(2)} days)`,
      );
      const pay = one(
        `select amount_cents, description from public.payments where user_id = '${PLAYER}' and kind = 'membership' and amount_cents = 60000`,
      );
      ok(
        pay.amount_cents === 60000 && /Annual membership, .+ to .+/.test(pay.description || ""),
        "the $600 payment is recorded with its dates: " + (pay.description || "none"),
      );
    });

    // M and N need a player who pays: by now Pat has bought memberships (I and L), so they use the second test account,
    // Lee. N runs first because M ends with Lee buying a membership.
    const p2 = await signIn(live.leaver);
    await step(
      "N. after a session: a coach adds the player and charges their saved card; another spot is paid from the Pay link",
      p2,
      async () => {
        // The player accepts the payment agreement, then pays for a practice: Checkout saves the card for later.
        await p2.goto(BASE + "/#account");
        await p2.locator("#agreements").waitFor();
        const agree = p2.getByRole("button", { name: "I agree: Payment agreement" });
        if (await agree.count()) {
          await p2.getByLabel(/^I'll sign up and pay/).check();
          await agree.click();
          await toast(p2, "Thanks, saved.");
        }
        ok(
          !!one(`select card_charge_ok_at from public.profiles where id = '${FRESH}'`).card_charge_ok_at,
          "the player accepted the payment agreement",
        );
        const SAVEP = testPractice("tsunami-e2e-savecard", "4 days");
        await p2.goto(BASE + "/");
        await p2.locator("#p-" + SAVEP).getByRole("button", { name: "Reserve a field spot" }).click();
        await payOnCheckout(p2);
        await backOnSite(p2);
        await toast(p2, "You're in! See you at the pool.");
        ok(lastSignup(SAVEP, FRESH).status === "confirmed", "paid for a practice by card (saving the card)");
        // A session that already happened: the coach adds the player and charges the saved card.
        const PAST1 = testPractice("tsunami-e2e-after1", "-3 hours");
        const PAST2 = testPractice("tsunami-e2e-after2", "-2 hours");
        const addTo = async (practice, how) => {
          await coach.goto(BASE + "/");
          const card = coach.locator("#p-" + practice);
          await card.waitFor({ timeout: 30000 });
          await card.getByRole("button", { name: "Club tools ⌄" }).click();
          await card.getByRole("button", { name: "Add player" }).click();
          await coach.locator("#ap_search").fill("Lee Te");
          await coach.locator("#ap_results").getByRole("button", { name: /Lee Test/ }).first().click();
          await coach.getByRole("dialog").getByText(how).click();
          await coach.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
        };
        await addTo(PAST1, "Charge their saved card now");
        await toast(coach, "Added Lee Test and charged $15 to their visa 4242.");
        const s1 = one(
          `select s.id, s.paid_via, s.owed_since, s.added_by, s.stripe_payment_intent as pi from public.signups s where s.user_id = '${FRESH}' and s.practice_id = '${PAST1}'`,
        );
        ok(
          s1.paid_via === "stripe" && s1.owed_since === null && s1.added_by === COACH && /^pi_/.test(s1.pi || ""),
          "the spot is paid by the off-session charge, and shows who added it",
        );
        ok(
          payment(s1.pi).amount_cents === 1500 && payment(s1.pi).has_receipt,
          "the $15 charge is in Payments with a Stripe receipt",
        );
        // The second one they owe: the player opens the Pay link and pays on Checkout.
        await addTo(PAST2, "They owe it: they get a Pay link in the app");
        await toast(coach, "Added Lee Test. They owe $15");
        const s2 = one(
          `select id, owed_since from public.signups where user_id = '${FRESH}' and practice_id = '${PAST2}'`,
        );
        ok(!!s2.owed_since, "the second spot is owed");
        ok(
          !!one(
            `select id from public.email_outbox where user_id = '${FRESH}' and kind = 'owed' and body like '%/?pay=${s2.id}%'`,
          ).id,
          "an email with the Pay link is queued for the player",
        );
        // 022: while they owe, they cannot sign up for another practice.
        const TABP = testPractice("tsunami-e2e-tab", "5 days");
        await p2.goto(BASE + "/");
        const tabCard = p2.locator("#p-" + TABP);
        await tabCard.getByText(/You owe \$15 for .*Pay it, then you can sign up\./).waitFor({ timeout: 30000 });
        ok(
          !(await tabCard.getByRole("button", { name: /Reserve a (field|goalie) spot/ }).count()) &&
            await tabCard.getByRole("button", { name: "Pay $15" }).isVisible(),
          "while they owe, a practice says so with a Pay button, and Field and Goalies can't be tapped",
        );
        await p2.goto(BASE + "/?pay=" + s2.id);
        ok(await checkoutSays(p2, /\$15\.00/), "the Pay link opens Checkout for $15");
        await payOnCheckout(p2);
        await backOnSite(p2);
        await toast(p2, "Got it, thank you! That one's paid.");
        const paid2 = await until("the owed payment", () => {
          const r = one(
            `select paid_via, owed_since, stripe_payment_intent as pi from public.signups where id = '${s2.id}'`,
          );
          return r.paid_via === "stripe" ? r : null;
        });
        ok(
          paid2.owed_since === null && payment(paid2.pi).amount_cents === 1500,
          "paid after the session ended: nothing owed, and the payment is recorded",
        );
        await p2.goto(BASE + "/");
        await p2.locator("#p-" + TABP).getByRole("button", { name: "Reserve a field spot" }).waitFor({
          timeout: 30000,
        });
        ok(true, "once it's paid, they can sign up again");
      },
    );
    await step(
      "M. discount code: a coach makes it, the player adds it, a drop-in and a membership are half price; turning it off stops the renewal",
      p2,
      async () => {
        const CODEP = testPractice("tsunami-e2e-code", "3 days");
        const name = "E2E-" + Math.random().toString(36).slice(2, 8).toUpperCase();
        await coach.goto(BASE + "/#coach/setup");
        await coach.locator("#codes").getByRole("button", { name: "New code" }).click();
        await coach.locator("#cd_code").fill(name);
        await coach.locator("#cd_pct").fill("50");
        await coach.getByRole("dialog").getByText("Monthly membership").click();
        await coach.getByRole("button", { name: "Save code" }).click();
        await toast(coach, "Saved " + name + ".");
        await coach.locator("#codes").getByText(name + " · 50% off").waitFor({ timeout: 20000 });
        ok(true, "the coach made " + name + " (50% off drop-ins and Monthly) in Club tools");
        await p2.goto(BASE + "/#account");
        await p2.getByText("Have a discount code?").click();
        await p2.locator("#code_input").fill(name.toLowerCase());
        await p2.locator("#my-code").getByRole("button", { name: "Add" }).click();
        await toast(p2, "Code " + name + " added");
        const monthly = p2.locator("#membership .plan").filter({ hasText: "Monthly" });
        await monthly.getByText(/With your code/).waitFor({ timeout: 20000 }).catch(() => {});
        ok(
          /\$30/.test(await monthly.innerText()) && /With your code/.test(await monthly.innerText()),
          "the Monthly plan now shows $30 with the code",
        );
        await p2.goto(BASE + "/");
        const card = p2.locator("#p-" + CODEP);
        await card.waitFor({ timeout: 20000 });
        ok(/\$7\.50 with/.test(await card.innerText()), "the practice shows $7.50 with the code");
        await card.getByRole("button", { name: "Reserve a field spot" }).click();
        ok(await checkoutSays(p2, new RegExp("code " + name + ", 50% off")), "Checkout names the code");
        ok(await checkoutSays(p2, /\$7\.50/), "Checkout charges $7.50");
        await payOnCheckout(p2);
        await backOnSite(p2);
        await toast(p2, "You're in! See you at the pool.");
        const s = lastSignup(CODEP, FRESH);
        const code = one(`select id from public.discount_codes where code = '${name}'`);
        ok(
          s.status === "confirmed" && payment(s.pi).amount_cents === 750 &&
            one(`select discount_code_id from public.signups where id = '${s.id}'`).discount_code_id === code.id,
          "paid $7.50; the spot remembers the code",
        );
        await p2.goto(BASE + "/#account");
        await p2.locator("#membership .plan").filter({ hasText: "Monthly" }).getByRole("button", { name: /Join|Renew/ })
          .click();
        ok(await checkoutSays(p2, /\$30\.00/), "membership Checkout charges $30.00");
        await payOnCheckout(p2);
        await backOnSite(p2);
        const m = await until("the discounted membership", () => {
          const r = one(
            `select m.status, m.stripe_subscription_id as sub, m.discount_code_id as code from public.memberships m where m.user_id = '${FRESH}'`,
          );
          return r.status === "active" && r.code ? r : null;
        });
        ok(m.code === code.id && /^sub_/.test(m.sub), "the Monthly membership is active and remembers the code");
        const inv = await until("the membership invoice", () =>
          one(
              `select amount_cents from public.payments where user_id = '${FRESH}' and kind = 'membership' order by created_at desc limit 1`,
            ).amount_cents
            ? one(
              `select amount_cents from public.payments where user_id = '${FRESH}' and kind = 'membership' order by created_at desc limit 1`,
            )
            : null);
        ok(inv.amount_cents === 3000, "Stripe charged $30 for the membership");
        const uses = one(
          `select uses, drop_in_uses, membership_uses from public.discount_codes c, lateral (select public.code_uses(c.id) as uses,
        (select count(*) from public.signups s where s.discount_code_id = c.id and s.status = 'confirmed')::int as drop_in_uses,
        (select count(*) from public.discount_uses u where u.code_id = c.id)::int as membership_uses) x where c.code = '${name}'`,
        );
        ok(
          uses.uses === 2 && uses.drop_in_uses === 1 && uses.membership_uses === 1,
          "the code counts 2 uses: 1 drop-in, 1 membership",
        );
        // Reload Setup so it reads the usage from the player's completed payments.
        // Turning off the code must stop the membership from renewing at the end of its paid period.
        await coach.reload();
        await coach.locator("#codes .li").filter({ hasText: name }).getByRole("button", { name: "Edit" }).click();
        ok(await coach.locator("#cd_pct").isDisabled(), "the used code's discount is fixed");
        await coach.locator("#cd_active").uncheck();
        await coach.getByRole("button", { name: "Save code" }).click();
        await toast(coach, "1 membership bought with it will end at the end of the paid period");
        const after = await until("Stripe ending the subscription", () => {
          const r = one(
            `select cancel_at_period_end, code_ending_sub, status from public.memberships where user_id = '${FRESH}'`,
          );
          return r.cancel_at_period_end ? r : null;
        });
        ok(
          after.cancel_at_period_end && after.code_ending_sub === m.sub && after.status === "active",
          "Stripe set the subscription to end at the period end; it still covers until then",
        );
      },
    );
  } finally {
    await browser.close();
    server.close();
  }
  console.log(failures ? `${failures} STRIPE CHECK(S) FAILED` : "ALL STRIPE CHECKS PASSED");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
