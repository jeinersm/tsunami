// Live check of the attendance features (024 staff levels, 026 check-in and teams) and the held-spot rule (027), in
// Chromium against the REAL Supabase project, with the throwaway accounts from tests/live/accounts.py:
//   * Cora, a coach at the attendance-only level, opens check-in, moves people between teams, adds a walk-in who owes,
//     and ends a practice, marking a no-show.
//   * Pat checks in with the pool code and sees their team.
//   * Lee, the walk-in, owes $15: they can't sign up, and a held spot can't be paid for until the $15 is paid
//     (create-checkout refuses it with a 409, then opens Stripe Checkout in test mode once it's paid).
// It makes two short practices of its own, named tsunami-e2e-*, which accounts.py cleanup removes with the rest.
//
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup <ref> /tmp/live.json
//   SUPABASE_ACCESS_TOKEN=... SITE=https://app.tsunamipolo.org node tests/live/staff_live.cjs /tmp/live.json <ref>
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>
//
// Each screen is also checked for sideways scrolling at phone width, and with AXE=/path/to/axe.min.js scanned with
// axe-core (WCAG 2.1 A and AA): tests/site/smoke.cjs doesn't reach the check-in screens.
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
const [, P2] = live.practices;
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
const one = (q) => sql(q)[0];

function serve() {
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

const pages = [];
async function signIn(browser, base, who, name) {
  const ctx = await browser.newContext({
    timezoneId: "America/Los_Angeles",
    viewport: { width: 420, height: 900 },
    // The site's security policy only runs its own scripts; the accessibility checker is injected, so let it in (AXE runs only).
    ...(process.env.AXE ? { bypassCSP: true } : {}),
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  await p.goto(base + "/#sign-in");
  await p.getByRole("heading", { name: "Sign in" }).waitFor();
  await p.getByLabel("Email").fill(who.email);
  await p.getByLabel("Password").fill(who.password);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.locator(`#p-${P2}:not(#schedule *)`).waitFor({ timeout: 20000 }); // not the signed-out schedule's row
  await finishTwoStep(p, base, who); // staff only
  const t = { p, ctx, errors, name };
  pages.push(t);
  return t;
}
const toast = (p) => p.locator(".toast").last();
// Phone-width and accessibility checks on the screen as it is now.
const axeFound = new Map(), sideways = [], scanned = [];
async function scan(t, screen) {
  scanned.push(screen);
  const wide = await t.p.evaluate(() => {
    const w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= w + 1) return null;
    const el = [...document.querySelectorAll("body *")].find((e) =>
      e.getBoundingClientRect().right > w + 1 && !e.closest(".scrollx")
    );
    return el ? el.tagName.toLowerCase() + "." + [...el.classList].join(".") : "?";
  });
  if (wide) sideways.push(screen + ": " + wide);
  if (!process.env.AXE) return;
  await t.p.addScriptTag({ path: process.env.AXE });
  const found = await t.p.evaluate(async () =>
    (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })).violations
      .map((v) => ({
        id: v.id,
        help: v.help,
        nodes: v.nodes.map((n) =>
          n.target.join(" ") + " :: " + (n.failureSummary || "").replace(/\s+/g, " ").slice(0, 200)
        ),
      }))
  );
  for (const v of found) {
    const seen = axeFound.get(v.id) || { ...v, nodes: new Set(), screens: new Set() };
    seen.screens.add(screen);
    v.nodes.forEach((n) => seen.nodes.add(n));
    axeFound.set(v.id, seen);
  }
}
const go = async (t, base, hash, ready) => {
  await t.p.goto(base + "/" + hash);
  await t.p.reload();
  await ready.first().waitFor({ timeout: 20000 });
};
// Poll the database until it agrees (the check-in screen changes a row at once, then tells the database).
const until = async (p, fn) => {
  for (let i = 0; i < 30; i++) {
    if (fn()) return true;
    await p.waitForTimeout(500);
  }
  return false;
};
// What create-checkout answers for a signup, asked from the signed-in page as the app would.
const checkout = (t, signupId) =>
  t.p.evaluate(async (id) => {
    // The app keeps its client private (app.js is one closure); its session is in supabase-js's usual storage key.
    const cfg = window.TSUNAMI_CONFIG, ref = new URL(cfg.supabaseUrl).hostname.split(".")[0];
    const session = JSON.parse(localStorage.getItem("sb-" + ref + "-auth-token"));
    const r = await fetch(cfg.supabaseUrl + "/functions/v1/create-checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({ signup_id: id }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, signupId);

(async () => {
  const server = process.env.SITE ? null : await serve();
  const base = (process.env.SITE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const pat = live.player, lee = live.leaver, cora = live.staff;
  // Two sessions of our own: CHK starts in 20 minutes (check-in opens 30 minutes before), WRAP started an hour ago.
  const mk = (name, start, end) =>
    one(
      `insert into public.practices (name, title, address, starts_at, ends_at, opens_at, fee_cents, field_cap, goalie_cap, cancel_by, full_refund_by)
    values ('${name}', 'Martin Luther King Jr. Pool', '', now() + interval '${start}', now() + interval '${end}', now() - interval '2 hours', 1500, 20, 2,
            now() - interval '1 minute', now() - interval '1 minute') returning id`,
    ).id;
  const CHK = mk("tsunami-e2e-checkin", "20 minutes", "2 hours 20 minutes");
  const WRAP = mk("tsunami-e2e-wrap", "-1 hour", "1 hour");
  const signup = (pr, who) =>
    one(`insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents)
    values ('${pr}', '${who}', 'field', 'confirmed', 'manual', 1500) returning id`).id;
  const PAT_CHK = signup(CHK, pat.id), PAT_WRAP = signup(WRAP, pat.id);
  const row = (id) =>
    one(
      `select status, paid_via, owed_since is not null owes, checked_in_at is not null here, team, no_show from public.signups where id = '${id}'`,
    );
  const browser = await chromium.launch(launchOptions());
  try {
    // 1. A coach at the attendance level: two-step sign-in, the attendance page, no admin menu.
    const c = await signIn(browser, base, cora, "coach");
    ok(
      await c.p.getByText("Rosters, with no-show marking, are under each practice").isVisible(),
      "an attendance-level coach finishes two-step sign-in and gets the attendance page",
    );
    ok(
      !(await c.p.getByRole("navigation", { name: "Club tools" }).count()),
      "...with no admin menu (payments, members, settings)",
    );
    await go(c, base, "#practices", c.p.locator("#p-" + CHK));
    const card = c.p.locator("#p-" + CHK);
    ok(
      await card.getByRole("link", { name: "Open check-in" }).isVisible(),
      "the practice starting in 20 minutes shows Open check-in to the coach",
    );
    await card.getByRole("link", { name: "Open check-in" }).click();
    await c.p.getByRole("heading", { name: "Check-in" }).waitFor({ timeout: 20000 });
    await c.p.locator(".ci-code strong").waitFor({ timeout: 20000 });
    const code = (await c.p.locator(".ci-code strong").innerText()).trim();
    ok(/^\d{4}$/.test(code), "the check-in screen shows the 4-digit pool code");
    ok(
      (await c.p.locator(".ci-count").innerText()).replace(/\s+/g, " ").trim() === "0 of 1 here",
      "it counts 0 of 1 here",
    );
    ok(await c.p.getByRole("button", { name: "Check in Pat Test" }).isVisible(), "Pat is on the list, not checked in");
    await scan(c, "coach check-in");

    // 2. Pat checks in with the pool code: a wrong code is refused, the right one works.
    const pl = await signIn(browser, base, pat, "player");
    await go(pl, base, "#practices", pl.p.locator("#p-" + CHK));
    await pl.p.locator("#p-" + CHK).getByRole("button", { name: "I'm here" }).click();
    await scan(pl, "player pool-code dialog");
    await pl.p.locator("#sc_code").fill(code === "0000" ? "1111" : "0000");
    await pl.p.getByRole("dialog").getByRole("button", { name: "Check in" }).click();
    await toast(pl.p).getByText("That code isn't right. Ask the person checking people in for it.").waitFor({
      timeout: 20000,
    });
    ok(!row(PAT_CHK).here, "a wrong pool code is refused and doesn't check Pat in");
    await pl.p.locator("#p-" + CHK).getByRole("button", { name: "I'm here" }).click();
    await pl.p.locator("#sc_code").fill(code);
    await pl.p.getByRole("dialog").getByRole("button", { name: "Check in" }).click();
    await toast(pl.p).getByText("You're checked in. Have a good practice!").waitFor({ timeout: 20000 });
    ok(row(PAT_CHK).here, "the right pool code checks Pat in");
    await pl.p.locator("#p-" + CHK).getByText(/^Checked in /).waitFor({ timeout: 20000 });
    ok(true, "Pat's card says Checked in");

    // 3. The coach sees it, and can undo and redo it.
    await go(c, base, "#checkin/" + CHK, c.p.locator(".ci-count"));
    await c.p.locator(".ci-count").getByText("1", { exact: true }).waitFor({ timeout: 20000 });
    ok(
      (await c.p.locator(".ci-count").innerText()).replace(/\s+/g, " ").trim() === "1 of 1 here",
      "after a reload the coach sees 1 of 1 here",
    );
    await c.p.getByRole("button", { name: /^All \(/ }).click();
    await c.p.getByRole("button", { name: /^Pat Test:.*Here.*Tap to undo/ }).click();
    await c.p.getByRole("button", { name: "Check in Pat Test" }).waitFor({ timeout: 20000 });
    ok(await until(c.p, () => !row(PAT_CHK).here), "the coach can undo a check-in");
    await c.p.getByRole("button", { name: "Check in Pat Test" }).click();
    await c.p.getByRole("button", { name: /^Pat Test:.*Here.*Tap to undo/ }).waitFor({ timeout: 20000 });
    ok(await until(c.p, () => row(PAT_CHK).here), "...and check them in again");

    // 4. Teams: pick Pat, then a cap colour. Pat sees their team on their card.
    await c.p.getByRole("tab", { name: "Teams" }).click();
    await c.p.locator(`[data-player="${PAT_CHK}"]`).click();
    await c.p.getByRole("button", { name: "Move Pat Test to Blue" }).click();
    ok(await until(c.p, () => row(PAT_CHK).team === "blue"), "the coach moves Pat to the Blue team");
    await scan(c, "coach teams");
    await go(pl, base, "#practices", pl.p.locator("#p-" + CHK));
    await pl.p.locator("#p-" + CHK).getByText("Your team · Blue").waitFor({ timeout: 20000 });
    ok(true, "Pat's card shows Your team · Blue");
    await scan(pl, "player card with team");

    // 5. A walk-in: Lee has an account but didn't sign up. The coach adds them; they owe $15.
    await c.p.getByRole("tab", { name: "Check-in" }).click();
    await c.p.getByRole("button", { name: "Add walk-in" }).click();
    await c.p.locator("#wi_search").fill("Lee Te");
    await c.p.locator("#wi_results").getByRole("button", { name: /^Lee Test/ }).waitFor({ timeout: 20000 });
    await scan(c, "coach walk-in dialog");
    await c.p.locator("#wi_results").getByRole("button", { name: /^Lee Test/ }).click();
    await c.p.getByRole("button", { name: "Add and check in" }).click();
    await toast(c.p).getByText("Added Lee Test. They owe $15 and see a Pay button in the app. Checked in.").waitFor({
      timeout: 20000,
    });
    ok(true, "the coach adds Lee as a walk-in: they owe $15 and are checked in");
    const LEE_CHK = one(`select id from public.signups where practice_id = '${CHK}' and user_id = '${lee.id}'`).id;
    const r = row(LEE_CHK);
    ok(
      r.status === "confirmed" && r.owes && r.paid_via === null && r.here,
      "the database has Lee confirmed, owing, and checked in",
    );
    await go(c, base, "#checkin/" + CHK, c.p.locator(".ci-count"));
    await c.p.getByRole("button", { name: /^All \(/ }).click();
    const leeRow = c.p.locator(".ci-row", { has: c.p.getByText("Lee Test", { exact: true }) });
    ok(
      await leeRow.getByText("Owes $15").isVisible() && await leeRow.getByText("Walk-in", { exact: true }).isVisible(),
      "Lee's row shows Owes $15 and Walk-in",
    );

    // 6. Lee owes: no Reserve buttons, and a held spot can't be paid for until the $15 is paid (027).
    const le = await signIn(browser, base, lee, "walk-in");
    await go(le, base, "#practices", le.p.locator(".banner.owed"));
    ok(
      await le.p.locator(".banner.owed").getByText("You owe $15.").isVisible(),
      "Lee sees what they owe with a Pay button",
    );
    ok(!(await le.p.getByRole("button", { name: /^Reserve a / }).count()), "...and no Reserve buttons anywhere");
    const HELD =
      one(`insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at, promoted_at)
      values ('${P2}', '${lee.id}', 'field', 'pending', 1500, now() + interval '25 minutes', now()) returning id`).id;
    await go(le, base, "#practices", le.p.getByText(/Pay what you owe first, then pay for it\./));
    ok(
      await le.p.getByText("A spot opened. Pay what you owe first, then pay for it.").isVisible(),
      "a spot opened for Lee says to pay what they owe first",
    );
    await scan(le, "player who owes, with a held spot");
    let res = await checkout(le, HELD);
    ok(
      res.status === 409 && /^You owe \$15 for /.test(res.body.error || ""),
      `create-checkout refuses the held spot while Lee owes (${res.status}: ${res.body.error || ""})`,
    );
    res = await checkout(le, LEE_CHK);
    ok(
      res.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(res.body.url || ""),
      "...but opens Stripe Checkout for what they owe",
    );
    sql(`update public.signups set paid_via = 'manual', owed_since = null where id = '${LEE_CHK}'`); // as if a coach marked it paid
    res = await checkout(le, HELD);
    ok(
      res.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(res.body.url || ""),
      "once it's paid, the held spot opens Stripe Checkout",
    );

    // 7. End of a practice: the coach marks who didn't come as a no-show.
    await go(c, base, "#checkin/" + WRAP, c.p.getByRole("button", { name: "End practice" }));
    await c.p.getByRole("button", { name: "End practice" }).click();
    await c.p.getByRole("heading", { name: "Didn't check in" }).waitFor({ timeout: 20000 });
    await scan(c, "coach end of practice");
    await c.p.getByRole("button", { name: "Mark 1 no-show" }).click();
    await toast(c.p).getByText("Marked 1 no-show.").waitFor({ timeout: 20000 });
    ok(
      await until(c.p, () => row(PAT_WRAP).no_show === true),
      "ending a practice marks Pat, who didn't check in, as a no-show",
    );

    ok(
      !sideways.length,
      `none of the ${scanned.length} screens is wider than the phone` +
        (sideways.length ? ": " + sideways.join(" | ") : ""),
    );
    if (process.env.AXE) {
      ok(!axeFound.size, `axe-core: no WCAG 2.1 A or AA problems on the ${scanned.length} screens`);
      for (const v of axeFound.values()) {
        console.log(`  ${v.id}: ${v.help} (${[...v.screens].join(", ")})`);
        for (const n of [...v.nodes].slice(0, 6)) console.log("    " + n);
      }
    }
    for (const t of pages) {
      ok(
        t.errors.length === 0,
        `no console or page errors for the ${t.name}` + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
      );
    }
  } catch (e) {
    failures++;
    console.log("FAIL  " + e.message.split("\n")[0]);
    if (process.env.SHOTS) {
      for (const t of pages) {
        await t.p.screenshot({ path: path.join(process.env.SHOTS, `staff-${t.name}.png`), fullPage: true }).catch(
          () => {},
        );
      }
    }
  } finally {
    await browser.close();
    if (server) server.close();
  }
  console.log(failures ? `${failures} STAFF CHECK(S) FAILED` : "ALL STAFF CHECKS PASSED");
  process.exit(failures ? 1 : 0);
})();
