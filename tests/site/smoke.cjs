// Browser smoke test for site/: drives the real page in Chromium with a recording fake of supabase-js
// (tests/site/fake-supabase.js), then checks every table, column, filter, database function and argument
// the page used against the real schema (both migrations applied to a scratch local Postgres database).
//
// Run from the repo root:  node tests/site/smoke.cjs     (needs Playwright with Chromium, and local Postgres)
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const SITE = path.join(ROOT, "site");
const PG = { PGOPTIONS: "-c client_min_messages=warning", PGHOST: process.env.PGHOST || "127.0.0.1", PGUSER: process.env.PGUSER || "postgres", PGPASSWORD: process.env.PGPASSWORD || "postgres" };
const DB = "tsunami_site_test";
let failures = 0;
const ok = (cond, label) => { if (cond) console.log("PASS  " + label); else { failures++; console.log("FAIL  " + label); } };

// ---- static server for site/ ----
function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const file = path.join(SITE, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!file.startsWith(SITE) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// ---- fixtures ----
const ME = "11111111-0000-0000-0000-000000000001";
const OTHER = "22222222-0000-0000-0000-000000000002";
const HOUR = 36e5;
function pacificIso(daysAhead, hh, mm) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + daysAhead * 864e5));
  for (const off of ["-08:00", "-07:00"]) {
    const t = new Date(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00${off}`);
    const back = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(t);
    if (back === `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`) return t.toISOString();
  }
  throw new Error("no offset");
}
function practice(id, days, extra = {}) {
  const start = pacificIso(days, 18, 45), end = pacificIso(days, 20, 30);
  return {
    id, title: "Martin Luther King Jr. Pool", address: "5701 3rd St, San Francisco, CA 94124", starts_at: start, ends_at: end,
    field_cap: 28, goalie_cap: 4, fee_cents: null, opens_at: new Date(Date.parse(start) - 14 * 24 * HOUR).toISOString(),
    cancel_by: new Date(Date.parse(start) - 24 * HOUR).toISOString(), note: "", cancelled: false, created_at: new Date().toISOString(), ...extra,
  };
}
const signup = (id, practice_id, extra) => ({
  id, practice_id, user_id: ME, role: "field", status: "pending", created_at: new Date().toISOString(),
  hold_expires_at: new Date(Date.now() + HOUR).toISOString(), paid_via: null, amount_cents: 1500, stripe_session_id: null,
  stripe_payment_intent: null, cancelled_at: null, late_cancel: false, refunded_at: null, refund_id: null, refund_status: null,
  no_show: false, promoted_at: null, ...extra,
});
const plans = [
  { id: "plan-m", name: "Monthly", amount_cents: 6000, interval: "month", interval_count: 1, practices_per_month: 8, active: true, sort: 1 },
  { id: "plan-q", name: "Quarterly", amount_cents: 16500, interval: "month", interval_count: 3, practices_per_month: 8, active: true, sort: 2 },
  { id: "plan-a", name: "Annual", amount_cents: 60000, interval: "year", interval_count: 1, practices_per_month: 8, active: true, sort: 3 },
];
function fixtures(over = {}) {
  const base = {
    session: { access_token: "t", user: { id: ME, email: "me@example.test" } },
    signInAs: ME,
    membership: { active: false, allowance: 0, used: 0, plan: null, status: null, renews: null, ends: null },
    prices: {},
    claims: {
      field: signup("s-new", null, { status: "pending" }),
      goalie: signup("s-goalie", null, { role: "goalie", status: "confirmed", paid_via: "membership", amount_cents: 0, hold_expires_at: null }),
    },
    tables: {
      profiles: [{ id: ME, email: "me@example.test", first_name: "Jamie", last_name: "Rivera", phone: null, usaw_number: null, usaw_expires: null, birthday: null,
        emergency_name: null, emergency_relationship: null, emergency_phone: null, code_of_conduct_at: "2026-01-01T00:00:00Z", role: "player", stripe_customer_id: null, created_at: "2026-01-01T00:00:00Z" }],
      settings: [{ id: 1, drop_in_cents: 1500, opens_hours: 336, cancel_hours: 24, hold_minutes: 35, promo_hold_minutes: 120, field_cap: 28, goalie_cap: 4, default_title: "Martin Luther King Jr. Pool", default_address: "5701 3rd St, San Francisco, CA 94124" }],
      practices: [practice("p-open", 2), practice("p-member", 4), practice("p-free", 6, { fee_cents: 0 }), practice("p-later", 20)],
      plans, venues: [{ id: "v1", name: "Martin Luther King Jr. Pool", address: "5701 3rd St, San Francisco, CA 94124", sort: 1 }],
      practice_roster: [{ practice_id: "p-open", user_id: OTHER, role: "field", status: "confirmed", display_name: "Alex P.", place: null, created_at: new Date().toISOString() }],
      signups: [], payments: [],
    },
  };
  return { ...base, ...over, tables: { ...base.tables, ...(over.tables || {}) } };
}

// ---- browser ----
async function page(browser, base, fx, hash = "", query = "") {
  const ctx = await browser.newContext({ timezoneId: "America/New_York", viewport: { width: 420, height: 900 } });
  const p = await ctx.newPage();
  const errors = [], mine = [];
  await p.exposeFunction("__record", (c) => { mine.push(c); calls.push(c); });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await p.route("**/vendor/supabase-js-*.js", (r) => r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8") }));
  await p.route("**/config.js", (r) => r.fulfill({ contentType: "text/javascript", body: `window.TSUNAMI_CONFIG={supabaseUrl:"https://test.supabase.test",supabaseAnonKey:"anon-test",siteUrl:"${base}",google:true,stripeMode:"test"};` }));
  await p.route(/(checkout|billing)\.stripe\.test/, (r) => r.fulfill({ contentType: "text/html", body: "<title>Stripe test page</title>Stripe" }));
  await p.addInitScript((f) => { window.__FIXTURES = f; }, fx);
  await p.goto(base + "/" + query + hash);
  return { p, ctx, errors, calls: mine };
}
const calls = [];
let shot = 0;
async function done(t) {
  if (process.env.SHOTS && !t.p.url().includes("stripe.test")) await t.p.screenshot({ path: path.join(process.env.SHOTS, `${++shot}.png`), fullPage: true });
  ok(t.errors.length === 0, "no console or page errors" + (t.errors.length ? ": " + t.errors.join(" | ") : ""));
  await t.ctx.close();
}

(async () => {
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  try {
    // 1. Signed out: sign-in screen, then email sign-in shows practices in Pacific time.
    let t = await page(browser, base, fixtures({ session: null }));
    await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
    ok(await t.p.getByRole("button", { name: "Continue with Google" }).isVisible(), "sign-in screen offers Google and email");
    await t.p.getByLabel("Email").fill("me@example.test");
    await t.p.getByLabel("Password").fill("secret123");
    await t.p.getByRole("button", { name: "Sign in", exact: true }).click();
    await t.p.locator("#p-p-open").waitFor();
    ok(await t.p.locator("#p-p-open").getByText("6:45–8:30 PM").isVisible(), "times shown in Pacific even for a viewer in New York");
    ok(await t.p.locator("#p-p-open").getByText("$15 · pay now").first().isVisible(), "tile shows the database's price before tapping");
    ok(await t.p.locator("#p-p-later").getByText(/Signups open/).isVisible(), "practice outside the 2-week window shows when signups open");
    await done(t);

    // 2. Tap Field: spot is held and the player goes straight to Stripe Checkout.
    t = await page(browser, base, fixtures());
    await t.p.locator("#p-p-open").getByRole("button", { name: "Reserve a field spot" }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-new/);
    const order = t.calls.filter((c) => (c.type === "rpc" && c.name === "claim_spot") || c.type === "function").map((c) => c.name);
    ok(order.join(",") === "claim_spot,create-checkout", "tapping Field calls claim_spot, then create-checkout, then redirects to Stripe Checkout");
    await done(t);

    // 3. Membership covers it: confirmed with no checkout.
    t = await page(browser, base, fixtures({
      prices: { "p-member": { via: "membership", amount: 0, used: 3, allowance: 8 } },
      membership: { active: true, allowance: 8, used: 3, plan: "Monthly", status: "active", renews: new Date(Date.now() + 20 * 864e5).toISOString(), ends: false },
    }));
    await t.p.locator("#p-p-member").getByText("Membership · 5 left this month").first().waitFor();
    await t.p.locator("#p-p-member").getByRole("button", { name: "Reserve a goalie spot" }).click();
    await t.p.getByText("You're in. Covered by your membership.").waitFor();
    ok(!(await t.p.evaluate(() => window.__CALLS.some((c) => c.name === "create-checkout"))), "membership signup confirms without Stripe");
    await done(t);

    // 4. $0 practice: confirmed with no checkout.
    t = await page(browser, base, fixtures({
      prices: { "p-free": { via: "free", amount: 0 } },
      claims: { field: signup("s-free", null, { status: "confirmed", paid_via: "free", amount_cents: 0, hold_expires_at: null }) },
    }));
    await t.p.locator("#p-p-free").getByRole("button", { name: "Reserve a field spot" }).click();
    await t.p.getByText("You're in.", { exact: true }).waitFor();
    ok(!(await t.p.evaluate(() => window.__CALLS.some((c) => c.name === "create-checkout"))), "free practice confirms without Stripe");
    await done(t);

    // 5. Full list: joining the waitlist; database errors are shown as written.
    t = await page(browser, base, fixtures({ claims: { field: signup("s-w", null, { status: "waitlist", hold_expires_at: null, amount_cents: 0 }), goalie: { error: "Accept the code of conduct on your Account page first." } } }));
    await t.p.locator("#p-p-open").getByRole("button", { name: "Reserve a field spot" }).click();
    await t.p.getByText(/You are on the field waitlist/).waitFor();
    ok(await t.p.locator("#p-p-open").getByText("You are #1 on the field waitlist").isVisible(), "waitlist place shown on the card");
    await t.p.locator("#p-p-member").getByRole("button", { name: "Reserve a goalie spot" }).click();
    await t.p.locator(".toast.err").getByText("Accept the code of conduct on your Account page first.").waitFor();
    ok(true, "database error messages are shown to the player as written");
    await done(t);

    // 6. Waitlist promotion: "A spot opened, pay to claim it" banner with Pay.
    t = await page(browser, base, fixtures({ tables: { signups: [signup("s-promo", "p-open", { promoted_at: new Date().toISOString(), hold_expires_at: new Date(Date.now() + 2 * HOUR).toISOString() })] } }));
    await t.p.getByText("A spot opened, pay to claim it.").waitFor();
    ok(await t.p.locator("#p-p-open").getByText("A spot opened for you").isVisible(), "card also shows the opened spot");
    await t.p.locator(".banner").getByRole("button", { name: "Pay $15" }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-promo/);
    ok(true, "Pay on the banner opens Checkout for the promoted signup");
    await done(t);

    // 7. Back from Stripe: "Confirming payment…" until the webhook has confirmed it.
    t = await page(browser, base, fixtures({
      tables: { signups: [signup("s-pay", "p-open")] },
      flip: { table: "signups", id: "s-pay", afterReads: 2, set: { status: "confirmed", paid_via: "stripe", stripe_payment_intent: "pi_1", hold_expires_at: null } },
    }), "", "?paid=s-pay");
    await t.p.getByText("Confirming payment…").waitFor();
    ok(true, "shows Confirming payment… on return from Stripe");
    await t.p.getByText("Payment confirmed. You're in!").waitFor({ timeout: 15000 });
    ok(!t.p.url().includes("paid="), "removes ?paid from the address after confirming");
    await done(t);

    // 8. Membership panel: plans for sale, then an active membership with its allowance.
    t = await page(browser, base, fixtures(), "#account");
    await t.p.locator("#membership").getByText("Quarterly").waitFor();
    const panel = await t.p.locator("#membership").innerText();
    ok(/Monthly[\s\S]*\$60[\s\S]*Quarterly[\s\S]*\$165[\s\S]*Annual[\s\S]*\$600/i.test(panel), "annual, quarterly and monthly plans listed with prices");
    ok(/covers 8 practices a month/.test(panel), "panel says 8 practices a month");
    await t.p.locator("#membership").getByRole("button", { name: "Join" }).nth(1).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/plan-q/);
    ok(true, "Join opens membership Checkout for that plan");
    await done(t);
    t = await page(browser, base, fixtures({ membership: { active: true, allowance: 8, used: 3, plan: "Quarterly", status: "active", renews: "2027-03-01T00:00:00Z", ends: false } }), "#account");
    await t.p.getByText("3 of 8 practices used this month").waitFor();
    ok(await t.p.getByRole("button", { name: "Manage billing" }).isVisible(), "active member sees allowance and Manage billing");
    await t.p.getByLabel("Phone", { exact: true }).fill("415-555-0100");
    await t.p.getByRole("button", { name: "Save profile" }).click();
    await t.p.getByText("Profile saved.").waitFor();
    ok(true, "profile saves");
    await done(t);

    // 9. Cancel a paid spot in time: the Edge Function refunds; the page says so.
    t = await page(browser, base, fixtures({ tables: { signups: [signup("s-paid", "p-open", { status: "confirmed", paid_via: "stripe", stripe_payment_intent: "pi_9", hold_expires_at: null })] } }));
    await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" }).click();
    ok(await t.p.getByText("Your $15 is refunded to your card.").isVisible(), "cancel dialog explains the refund before cancelling");
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
    await t.p.getByText("Spot cancelled. Your refund is on its way.").waitFor();
    ok(t.calls.some((c) => c.type === "function" && c.name === "cancel-signup" && c.body.signup_id === "s-paid"), "cancel goes through the cancel-signup Edge Function");
    await done(t);

    // 10. Coach tools render and the practice form adds a practice.
    const coachFx = fixtures();
    coachFx.tables.profiles[0].role = "coach";
    coachFx.tables.signups = [signup("s-c1", "p-open", { user_id: OTHER, status: "confirmed", paid_via: "stripe", stripe_payment_intent: "pi_x" })];
    t = await page(browser, base, coachFx, "#coach");
    await t.p.getByRole("heading", { name: "Needs attention" }).waitFor();
    for (const name of ["Practices", "Memberships", "Pools", "Prices and rules", "Coaches"]) ok(await t.p.getByRole("heading", { name }).isVisible(), "coach tools: " + name);
    await t.p.getByRole("button", { name: "Add practice" }).click();
    await t.p.locator("#p_date").fill(new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10));
    await t.p.getByRole("button", { name: "Add practice" }).last().click();
    await t.p.getByText("Practice added.").waitFor();
    ok(true, "coach can add a practice");
    await t.p.goto(base + "/#practices");
    await t.p.locator("#p-p-open").getByRole("button", { name: "Coach tools ⌄" }).click();
    await t.p.locator("#p-p-open").getByText("Paid $15").waitFor();
    ok(true, "per-practice coach tools list signups");
    await done(t);
  } finally {
    await browser.close();
    server.close();
  }

  // ---- check every recorded call against the real schema ----
  const psql = (args, input) => execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-qAt", ...args], { env: { ...process.env, ...PG }, cwd: ROOT, input, encoding: "utf8" });
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);
  psql(["-d", "postgres", "-c", `create database ${DB}`]);
  for (const f of ["tests/auth_stub.sql", "supabase/migrations/001_schema.sql", "supabase/migrations/002_payment_fixes.sql"]) psql(["-d", DB, "-f", f]);
  const cols = new Set(psql(["-d", DB, "-c", "select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'"]).trim().split("\n"));
  const tables = new Set([...cols].map((c) => c.split(".")[0]));
  const fns = {};
  for (const line of psql(["-d", DB, "-c", "select p.proname || ':' || coalesce(array_to_string(p.proargnames, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'"]).trim().split("\n")) {
    const [name, args] = line.split(":");
    fns[name] = new Set(args ? args.split(",") : []);
  }
  const granted = new Set(psql(["-d", DB, "-c", "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')"]).trim().split("\n"));
  const edge = new Set(fs.readdirSync(path.join(ROOT, "supabase/functions")).filter((d) => !d.startsWith("_")));
  // Also read app.js itself, so calls on paths the scenarios above did not click through are checked too.
  const src = fs.readFileSync(path.join(SITE, "app.js"), "utf8");
  for (const m of src.matchAll(/\brpc\("(\w+)"(?:,\s*\{([^}]*)\})?/g)) calls.push({ type: "rpc", name: m[1], args: m[2] ? [...m[2].matchAll(/(p_\w+)\s*:/g)].map((x) => x[1]) : [] });
  for (const m of src.matchAll(/\bfn\("([\w-]+)"/g)) calls.push({ type: "function", name: m[1] });
  for (const m of src.matchAll(/sb\.from\("(\w+)"\)/g)) calls.push({ type: "table", table: m[1], cols: "*", filters: [], row: [] });
  const problems = new Set();
  const seen = { tables: new Set(), rpcs: new Set(), functions: new Set() };
  for (const c of calls) {
    if (c.type === "table") {
      seen.tables.add(c.table);
      if (!tables.has(c.table)) { problems.add("unknown table " + c.table); continue; }
      const used = [...(c.cols === "*" ? [] : c.cols.split(",").map((x) => x.trim())), ...c.filters, ...c.row];
      for (const col of used) if (!cols.has(c.table + "." + col)) problems.add(`unknown column ${c.table}.${col}`);
    } else if (c.type === "rpc") {
      seen.rpcs.add(c.name);
      if (!fns[c.name]) problems.add("unknown database function " + c.name);
      else for (const a of c.args) if (!fns[c.name].has(a)) problems.add(`${c.name} has no argument ${a}`);
      if (!granted.has(c.name)) problems.add(`browser may not call ${c.name}`);
    } else if (c.type === "function") {
      seen.functions.add(c.name);
      if (!edge.has(c.name)) problems.add("unknown Edge Function " + c.name);
    }
  }
  console.log("Checked against the schema: tables " + [...seen.tables].sort().join(", ") + "; rpc " + [...seen.rpcs].sort().join(", ") + "; functions " + [...seen.functions].sort().join(", "));
  ok(problems.size === 0, "every table, column, filter, database function and argument the site used exists" + (problems.size ? ": " + [...problems].join("; ") : ""));
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);

  console.log(failures ? `\n${failures} SITE CHECK(S) FAILED` : "\nALL SITE CHECKS PASSED");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
