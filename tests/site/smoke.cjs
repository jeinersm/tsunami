// Browser smoke test for site/: drives the real page in Chromium with a recording fake of supabase-js
// (tests/site/fake-supabase.js), then checks every table, column, filter, database function and argument
// the page used against the real schema (all migrations applied to a scratch local Postgres database).
//
// Run from the repo root:  node tests/site/smoke.cjs     (needs Playwright with Chromium, and local Postgres)
//
// Optional, for phones and accessibility:
//   DEVICE="iPhone 13" or DEVICE="Pixel 7"   run every scenario on that phone (screen size, touch, user agent)
//   DARK=1                                   in dark mode
//   AXE=/path/to/axe.min.js                  also scan every screen with axe-core (WCAG 2.1 A and AA) and list what
// fails   SHOTS=/some/folder                       save a screenshot at the end of each scenario
//   SCREENS=/some/folder                     photograph every scenario's last screen at a fixed date, on three screen
//                                            sizes in light and dark, for tests/site/screens.cjs to compare
//   LAYOUT=1                                 also check that nothing moves by itself and that every screen holds up with
//                                            very long names, a 320-pixel phone and large text (layout.cjs)
const { chromium, devices } = require("playwright");
const { testAppErrors, testSentErrors } = require("./app-errors.cjs");
const { testCapNumbers } = require("./cap-numbers.cjs");
const { testClubRecords } = require("./club-records.cjs");
const { testCoaching } = require("./coaching.cjs");
const { testPracticeLeads } = require("./practice-leads.cjs");
const { testClubEvents } = require("./club-events.cjs");
const { testLifecycle } = require("./lifecycle.cjs");
const { testPlayMirror } = require("./play-mirror.cjs");
const { testPlan } = require("./plan.cjs");
const { testPlays } = require("./plays.cjs");
const { testTournaments } = require("./tournaments.cjs");
const { testSafety } = require("./safety.cjs");
const { testPasswordRecovery } = require("./password-recovery.cjs");
const { checkLayout, layoutProblems, longAnswers, watchShifts } = require("./layout.cjs");
const { paletteChecks } = require("./palette.cjs");
const { checkTaps, smallTaps } = require("./taps.cjs");
const { FIXED_NOW, freezeClock, photograph, screenName } = require("./screens.cjs");
const {
  DETAILS,
  fixtures,
  HOUR,
  ME,
  OTHER,
  pacificIso,
  PACK_QUOTE,
  practice,
  signup,
  USAW,
  USAW2,
} = require("./fixtures.cjs");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("node:os");
const zlib = require("node:zlib");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const SITE = process.env.SITE_DIR ? path.resolve(process.env.SITE_DIR) : path.join(ROOT, "site"); // SITE_DIR: measure another copy
const PG = {
  PGOPTIONS: "-c client_min_messages=warning",
  PGHOST: process.env.PGHOST || "127.0.0.1",
  PGUSER: process.env.PGUSER || "postgres",
  PGPASSWORD: process.env.PGPASSWORD || "postgres",
};
const DB = process.env.SITE_TEST_DB || "tsunami_site_test";
const SCREENS = process.env.SCREENS;
if (SCREENS) freezeClock();
// The version checks (scenario 36) need the browser's own clock and resource list, so those pages get no pictures.
let photographing = !!SCREENS;
let failures = 0, firstCheck = "";
const ok = (cond, label) => {
  firstCheck ||= label;
  if (cond) console.log("PASS  " + label);
  else {
    failures++;
    console.log("FAIL  " + label);
  }
};

// ---- static server for site/ ----
const compressed = new Map();
function serve(directory = SITE, port = 0) {
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    // As Cloudflare Pages does with .html addresses. The offline page has to work from a redirected answer.
    if (u.pathname === "/offline.html") {
      res.writeHead(308, { Location: "/offline" });
      res.end();
      return;
    }
    const named = { "/": "index.html", "/offline": "offline.html" }[u.pathname];
    const file = path.join(directory, named || decodeURIComponent(u.pathname));
    if (!file.startsWith(directory) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    // Sent compressed, as Cloudflare Pages sends the live site (Brotli), so the speed budgets measure what a phone
    // downloads. Compressed once per file and kept, so compressing doesn't count against the page's time.
    const type = types[path.extname(file)];
    if (type && /\bbr\b/.test(req.headers["accept-encoding"] || "")) {
      const stat = fs.statSync(file), key = file + ":" + stat.mtimeMs;
      if (!compressed.has(key)) {
        compressed.set(key, zlib.brotliCompressSync(fs.readFileSync(file)));
      }
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Encoding": "br",
        Vary: "Accept-Encoding",
      });
      res.end(compressed.get(key));
      return;
    }
    res.writeHead(200, { "Content-Type": type || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r(server)));
}

// Coach tools' navigation: four groups, two of them with a list of sections. And the list of reports.
async function openCoach(p, section) {
  const nav = p.getByRole("navigation", { name: "Coach tools" });
  const group = {
    Members: "People",
    "USA Water Polo": "People",
    TeamUp: "People",
    Payments: "Money",
    Reports: "Money",
  };
  if (group[section]) await nav.getByText(group[section], { exact: true }).click();
  await nav.getByRole("link", { name: section === "Practices" ? "Today" : section, exact: true }).click();
}
async function openReport(p, name) {
  const reports = p.getByRole("group", { name: "Report" });
  await reports.getByText(/^Report: /).click();
  await reports.getByRole("button", { name: new RegExp("^" + name + " ") }).click();
}

// ---- browser ----
async function page(browser, base, fx, hash = "", query = "", before = null) {
  const ctx = await browser.newContext({
    ...(process.env.DEVICE ? devices[process.env.DEVICE] : { viewport: { width: 420, height: 900 } }),
    colorScheme: process.env.DARK ? "dark" : "light",
    // The phone runs are of someone who turned motion off, so every screen is checked with it and without it.
    reducedMotion: process.env.DEVICE ? "reduce" : "no-preference",
    timezoneId: "America/New_York",
    permissions: ["clipboard-read", "clipboard-write"],
    // The page's security policy only runs its own scripts; the accessibility checker is injected, so let it in (AXE
    // runs only).
    ...(process.env.AXE ? { bypassCSP: true } : {}),
  });
  if (photographing) await ctx.clock.setFixedTime(FIXED_NOW);
  const p = await ctx.newPage();
  if (process.env.LAYOUT) {
    await p.addInitScript(watchShifts);
    await p.addInitScript(longAnswers);
  }
  const errors = [], mine = [];
  await p.exposeFunction("__record", (c) => {
    mine.push(c);
    calls.push(c);
  });
  p.on("pageerror", (e) => errors.push(e.message));
  // Words that only reach a screen by mistake: a missing value written out as text. Watched for the whole scenario,
  // not only at the end, so a toast that comes and goes is caught too.
  await p.exposeFunction("__badText", (where) => badText.add(where));
  await p.addInitScript(() => {
    // "1969": a missing date read as 0 (ms() turns no date into 0) shows as Dec 31, 1969 in Pacific time.
    const BAD = /(^|[^\w-])(null|undefined|NaN)+(?![\w-])|\[object \w+\]|Invalid Date|\b1969\b/;
    const ATTRS = ["placeholder", "aria-label", "title", "alt", "value"];
    const report = (text, el) => {
      const m = BAD.exec(text);
      if (!m) return;
      const at = el && el.closest ? el.closest("[id]") : null;
      window.__badText(
        (location.hash || "#") + " " + (at ? "#" + at.id + " " : "") +
          JSON.stringify(text.trim().slice(0, 80)),
      );
    };
    // Code is not screen text: the accessibility scanner the phone runs add is a <script> full of "null".
    const hidden = (el) => !el || el.closest("script, style, noscript, template, #debug-panel");
    const scan = (node) => {
      if (node.nodeType === 3) {
        return hidden(node.parentElement) ? undefined : report(node.nodeValue || "", node.parentElement);
      }
      if (node.nodeType !== 1 || hidden(node)) return;
      for (const a of ATTRS) {
        if (node.hasAttribute(a)) report(node.getAttribute(a), node);
      }
      for (const c of node.childNodes) scan(c);
    };
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") scan(m.target);
        else if (m.type === "attributes") {
          report(m.target.getAttribute(m.attributeName) || "", m.target);
        } else m.addedNodes.forEach(scan);
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.route(
    /fonts\.(googleapis|gstatic)\.com/,
    (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await p.route(
    "**/vendor/supabase-js-*.js",
    (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body: fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8"),
      }),
  );
  await p.route(
    /\/config\.js(\?|$)/,
    (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body:
          `window.TSUNAMI_CONFIG={supabaseUrl:"https://test.supabase.test",supabaseAnonKey:"anon-test",siteUrl:"${base}",google:true,stripeMode:"test",vapidPublicKey:${
            JSON.stringify((fx && fx.vapid) || "")
          }};`,
      }),
  );
  await p.route(
    /(checkout|billing)\.stripe\.test/,
    (r) =>
      r.fulfill({
        contentType: "text/html",
        body: "<title>Stripe test page</title>Stripe",
      }),
  );
  // The leaked-password list (site/password.js): fx.pwned lists passwords that have leaked; fx.pwnedDown makes it
  // unreachable. Every request is kept in pwnedAsked, so a check can see exactly what left the browser.
  const pwnedAsked = [];
  await p.route(/api\.pwnedpasswords\.com/, (r) => {
    pwnedAsked.push({
      url: r.request().url(),
      padding: r.request().headers()["add-padding"],
    });
    if (fx.pwnedDown) return r.abort();
    const prefix = r.request().url().slice(-5);
    const lines = (fx.pwned || []).map((pw) => crypto.createHash("sha1").update(pw).digest("hex").toUpperCase())
      .filter((h) => h.startsWith(prefix)).map((h) => h.slice(5) + ":42");
    return r.fulfill({
      contentType: "text/plain",
      headers: { "access-control-allow-origin": "*" },
      body: lines.join("\r\n"),
    });
  });
  await p.addInitScript((f) => {
    window.__FIXTURES = f;
  }, fx);
  // Watch everything drawn while the page loads: the "not set up" error must never appear on a configured site, even
  // for a moment (it used to show on every visit until the sign-in was known).
  await p.addInitScript(() => {
    new MutationObserver(() => {
      if (
        document.body &&
        /This site isn't set up yet/.test(document.body.textContent)
      ) {
        window.__setupErrorSeen = true;
      }
    })
      .observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
  });
  if (before) await before(p);
  await p.goto(base + "/" + query + hash);
  return { p, ctx, errors, calls: mine, pwnedAsked };
}
const calls = [];
let shot = 0;
// Speed and size budgets (scenario 39). Each screen is loaded fresh three times as on a mid-range phone on a weak
// mobile connection; the middle time until it shows must stay under its budget. The site's own files it loads must stay
// under the file count and size, measured gzipped from the files on disk (the real supabase-js and config, not the
// test's stand-ins). Measured Dec 21, locally and in CI to within 50 ms: the booking screen 10 files, 113 KB, about 1.9
// s (coach tools' code loads only for coaches); coach tools 18 files, 164 KB, about 3.0 s. Both sizes include
// supabase-js 2.104.1 (48 KB; #51 raised it from 29 KB). The times use the test's stand-in for supabase-js, so a bigger library
// shows in the size budget only. Raise a budget only on purpose, and say why in the commit.
// Dec 22: app.js was split into app.js, app-state.js, practices-view.js and staff-view.js, so both
// screens load 3 more files: 13 for booking (120 KB, about 2.0 s) and 21 for coach tools (174 KB, about 3.1 s). The
// file counts went up by 3; the size and time budgets are unchanged.
// Dec 22: the test server now sends files Brotli-compressed, as Cloudflare Pages sends the live site; until then it
// sent them uncompressed, so the times counted bytes no phone downloads. Formatting the code made
// the files 19% bigger raw but 7% compressed, and the compressed times didn't change: booking about 1.22 s, coach tools
// about 1.74 s, before and after. The time budgets came down to keep the same margin: 2.4 s to 1.5 s, and 3.5 s to
// 2.1 s. The size budgets are unchanged.
// Dec 23: one more file on both, saved-schedule.js (the last practices, shown with no connection). 1.4 KB
// took coach tools just past 185 KB, so that budget is now 190.
// Dec 23: and errors.js (2 KB), which has to load by itself, first, to catch what breaks in the others (F40). With the
// "Report a problem" note, booking went just past 130 KB and coach tools to 190, so those budgets are now 133 and 193.
// Dec 24: one more file on both, problems.js (2.5 KB: errors beside their cause), which every screen
// needs. Booking went just past 133 KB, so that budget is now 135; the times didn't change.
// Also Dec 24: the "needs you" area and first-run checklist (F29, F33) took coach tools just past 193 KB, now 195.
// Also Dec 24: coach navigation as four groups (F30). Its styles are in the one stylesheet everyone loads, so booking
// went just past 135 KB, now 137, and coach tools to 197. The
// "Check your email" screen and the words shown while checkout opens took it to 138.
// Also Dec 24: grey shapes while loading, and motion (F43): one more KB each, now 139 and 199.
// And "You're in!" (F44): booking just past 139, now 140.
// Dec 25: "Same as last Tuesday?" (F46), just past both: 141 and 200.
// Dec 25: milestones and the season recap (F47), whose picture loads only when opened: 142 and 201.
// Also Dec 25: enough for a full scrimmage, and thanks to goalies. Coach tools went just past 201, now 202.
// Dec 25: config.js sends browsers on from the old address. With the hidden wave below,
// that and the notice in an app installed from there took coach tools just past 202, now 203.
// Also Dec 25: the hidden wave. Its code loads only in the installed app, but its styles took booking just past 142, now 143.
// Also Dec 25: Golden Gate mode, colours and all, took both just past: 144 and 204.
// And plays: their code loads only when opened, but the plan on a card and the styles took both just past: 146 and 206.
// Sun high-contrast pool-deck mode tokens and theme helpers took coach tools just past 206, now 207.
// Dec 28: the Features panel in Setup (0.6 KB) took coach tools just past 210, now 212.
// Big tournament weeks add the Pacific-date check to the shared shell. Booking now uses 147 KB of budget.
// Primary nav strip and account jump-pills add ~0.5 KB gzipped to the shared shell. Coach tools now uses 207 KB.
// Dec 28: the link and loader for Club records, and the switch for pinned team news, took booking just past 150, now 151.
// Their screens load only when opened.
// Also Dec 28: the TeamUp import (9 KB) now loads when its tab opens, which makes room in coach tools for check-in taps
// that wait for a signal. The deck timer's styles took booking just past 150, now 151.
// And the safety page's link, the financial aid note and the drop-in count (0.7 KB) took booking just past 151, now 152.
// Also Dec 28: index.html now preloads what app.js imports. Booking went from 1.52 s to 1.10 s and coach tools from 2.06 s
// to 1.61 s on one machine, so the time budgets came down from 1.5 s and 2.1 s to 1.3 s and 1.8 s.
// The forms to invite or add a player (1.6 KB) now load when tapped, which makes room for the practice plan on a card.
// Dec 29: account.js became three files and coach-setup.js three, with the same code in smaller files. That is 2 more
// files on booking and 4 on coach tools. Smaller files compress a little less well: booking 152 to 154 KB, coach tools
// 211 to 215. Their budgets go up by 2 and 4 KB.
// Also Dec 29: sign-in-view.js, booking.js and practice-card.js came out of app.js and practices-view.js: 3 more files on
// both and 3 KB, within the budgets because account.js now loads later. Each extra file adds about 25 ms here (this
// server speaks HTTP/1.1, 6 requests at a time), so split the first screen's files sparingly. Coach tools no longer
// loads account-membership.js for two small helpers, which are in view-helpers.js now.
const BUDGETS = [
  {
    name: "Booking screen",
    hash: "#practices",
    ready: "#p-p-open",
    files: 18,
    // The Wave 8 shared-shell additions take the booking screen just over 147 KiB. The screen reader names and
    // keyboard handling of Wave 4 PR 14 (0.7 KB), on top of the safety page, take it just past 152.
    kb: 155,
    ms: 1300,
    playerOnly: true,
  },
  {
    name: "Coach tools",
    hash: "#coach",
    ready: "nav[aria-label='Coach tools']",
    coach: true,
    files: 28,
    kb: 216,
    ms: 1800,
  },
];
const axeFound = new Map(), sideways = new Set(), crowded = new Map(), moved = new Map(), badText = new Set();
const setupSeen = new Set();
// Nothing on the page should be wider than the screen, so nobody has to scroll sideways on a phone. Null if it fits,
// else the page and the first element that sticks out.
const widerThanScreen = (p) =>
  p.evaluate(() => {
    const w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= w + 1) return null;
    const el = [...document.querySelectorAll("body *")].find((e) =>
      e.getBoundingClientRect().right > w + 1 && !e.closest(".scrollx")
    );
    return location.hash + " " + (el
      ? el.tagName.toLowerCase() + "." + [...el.classList].join(".") + ' "' +
        (el.textContent || "").trim().slice(0, 40) + '"'
      : "");
  });
async function done(t) {
  const name = screenName(firstCheck);
  if (await t.p.evaluate(() => !!window.__setupErrorSeen).catch(() => false)) {
    setupSeen.add(t.p.url().replace(/^https?:\/\/[^/]+/, ""));
  }
  if (!t.p.url().includes("stripe.test")) {
    const wide = await widerThanScreen(t.p);
    if (wide) sideways.add(wide);
  }
  if (process.env.SHOTS && !t.p.url().includes("stripe.test")) {
    await t.p.screenshot({
      path: path.join(process.env.SHOTS, `${++shot}.png`),
      fullPage: true,
    });
  }
  if (process.env.AXE && !t.p.url().includes("stripe.test")) {
    await t.p.addScriptTag({ path: process.env.AXE });
    const found = await t.p.evaluate(async () =>
      (await window.axe.run(document, {
        runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      })).violations
        .map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.map((n) =>
            n.target.join(" ") + "  ::  " +
            (n.failureSummary || "").replace(/\s+/g, " ").slice(0, 220)
          ),
        }))
    );
    for (const v of found) {
      const seen = axeFound.get(v.id) || { ...v, nodes: new Set(), screens: 0 };
      seen.screens++;
      v.nodes.forEach((n) => seen.nodes.add(n));
      axeFound.set(v.id, seen);
    }
  }
  ok(
    t.errors.length === 0,
    "no console or page errors" +
      (t.errors.length ? ": " + t.errors.join(" | ") : ""),
  );
  // One main button to a screen. An open dialog is a screen of its own.
  if (!t.p.url().includes("stripe.test")) {
    const main = await t.p.evaluate(() => {
      const dialog = document.querySelector("#modal"), app = document.querySelector("#app");
      return [...(dialog?.childElementCount ? dialog : app)?.querySelectorAll(".btn.primary:not(.guide *)") || []]
        .filter((el) => el.getClientRects().length).map((el) => el.textContent.trim());
    });
    if (main.length > 1) crowded.set(main.join(" | "), name);
    await checkTaps(t.p, name);
    if (process.env.DEVICE) {
      const moving = await t.p.evaluate(() =>
        document.getAnimations().map((a) => a.effect.target?.className || a.effect.target?.id || "?")
      );
      if (moving.length) moved.set(name, moving.join(", "));
    }
  }
  firstCheck = "";
  if (process.env.LAYOUT && !t.p.url().includes("stripe.test")) await checkLayout(t.p, name);
  if (photographing && !t.p.url().includes("stripe.test")) {
    await photograph(t.p, SCREENS, name);
  }
  await t.ctx.close();
}

(async () => {
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  // Redrawing only the changed part of a screen can leave a few pixels one shade off, so pictures redraw it whole.
  const browser = await chromium.launch({ args: SCREENS ? ["--disable-partial-raster"] : [] });
  for (const [good, label] of paletteChecks(SITE)) ok(good, label);
  try {
    const backend = fs.readFileSync(path.join(SITE, "config.js"), "utf8").match(
      /supabaseUrl:\s*"(https:\/\/[^"]+)"/,
    )[1];
    await testPasswordRecovery(browser, base, new URL(backend).origin);
    ok(
      true,
      "the bundled SDK saves a new password after a PKCE reset and after entering a reset code in another browser, and refuses a leaked one",
    );

    // Screen data is loaded on demand. Keep the checks in the real browser and record the Supabase call shapes.
    const refreshVisible = (p) =>
      p.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    const dashboardOnly = (calls) =>
      !calls.some((c) =>
        c.name === "my_history" || c.name === "my_teamup_history" ||
        c.name === "my_membership_terms" || c.name === "staff_roster" ||
        c.table === "payment_list" ||
        c.table === "payments" || c.table === "plans" ||
        (c.table === "profiles" && c.cols !== "*")
      );
    {
      for (const role of ["player", "admin"]) {
        const fx = fixtures();
        fx.tables.profiles[0].role = role;
        const dashboard = await page(browser, base, fx, "#practices");
        await dashboard.p.locator("#p-p-open").waitFor();
        const initial = await dashboard.p.evaluate(() => window.__CALLS);
        ok(
          dashboardOnly(initial),
          role +
            " Practices defers account history, payment lists and staff data",
        );
        await refreshVisible(dashboard.p);
        await dashboard.p.waitForFunction(
          (n) => window.__CALLS.filter((c) => c.name === "my_prices").length > n,
          initial.filter((c) => c.name === "my_prices").length,
        );
        const idle = await dashboard.p.evaluate(
          (n) => window.__CALLS.slice(n),
          initial.length,
        );
        ok(
          dashboardOnly(idle) && idle.some((c) => c.name === "practice_card_summaries") &&
            ![...initial, ...idle].some((c) => c.table === "practice_roster"),
          role +
            " Practices uses summaries and skips full rosters while all are closed",
        );
        if (role === "admin") {
          await dashboard.p.locator("#p-p-open").getByRole("button", {
            name: /Coach tools/,
          }).click();
          await dashboard.p.locator("#p-p-open").getByRole("button", {
            name: "Edit",
            exact: true,
          }).waitFor();
          const opened = await dashboard.p.evaluate(() => window.__CALLS.filter((c) => c.name === "staff_roster"));
          ok(
            opened.length === 1 &&
              opened[0].values.p_practices.join() === "p-open",
            "staff data loads only for the opened practice tools",
          );
        }
        const from = await dashboard.p.evaluate(() => window.__CALLS.length);
        await dashboard.p.evaluate(() => {
          location.hash = "account";
        });
        await dashboard.p.locator("#your-data").waitFor();
        const account = await dashboard.p.evaluate(
          (n) => window.__CALLS.slice(n),
          from,
        );
        ok(
          account.some((c) => c.name === "my_history") &&
            !account.some((c) => c.table === "practice_roster" || c.name === "staff_roster"),
          role +
            " Account loads history on entry without practice or staff rosters",
        );
        await done(dashboard);
      }

      const broken = await page(
        browser,
        base,
        fixtures({ readErrors: { plans: "Plans temporarily unavailable" } }),
        "#account",
      );
      await broken.p.getByText(
        /Couldn't load this page.*Plans temporarily unavailable/,
      ).waitFor();
      await broken.p.evaluate(() => {
        location.hash = "practices";
      });
      await broken.p.locator("#p-p-open").waitFor();
      ok(
        !(await broken.p.getByText(/Couldn't load this page/).count()),
        "an Account error leaves Practices usable",
      );
      await done(broken);

      // F38: the connection drops while the app is open, and comes back.
      const dropped = await page(browser, base, fixtures(), "#practices");
      await dropped.p.locator("#p-p-open").waitFor();
      const lose = () =>
        dropped.p.evaluate(() => {
          window.__FIXTURES.rpcErrors = { my_membership: "TypeError: Failed to fetch" };
          dispatchEvent(new Event("offline"));
        });
      await lose();
      await dropped.p.locator("#offline").waitFor();
      ok(
        /This is what loaded at \d+:\d\d [AP]M/.test(await dropped.p.locator("#offline").innerText()) &&
          await dropped.p.locator("#p-p-open").isVisible() &&
          !(await dropped.p.getByText(/Couldn't load|Failed to fetch/).count()),
        "losing the connection keeps the practices on screen and says when they loaded",
      );
      await dropped.p.evaluate(() => {
        location.hash = "account";
      });
      await dropped.p.locator("#offline").getByText("Check your connection").waitFor();
      await dropped.p.evaluate(() => {
        location.hash = "practices";
      });
      await dropped.p.locator("#saved-schedule article").first().waitFor();
      ok(
        await dropped.p.locator("#offline").isVisible(),
        "a page that can't load says there is no connection, and Practices shows the saved schedule",
      );
      await dropped.p.evaluate(() => {
        delete window.__FIXTURES.rpcErrors;
        dispatchEvent(new Event("online"));
      });
      await dropped.p.locator("#p-p-open").waitFor();
      ok(
        !(await dropped.p.locator("#offline, #saved-schedule").count()),
        "...and the full page comes back by itself with the connection",
      );
      await done(dropped);

      const signedOut = await page(
        browser,
        base,
        { ...fixtures(), session: null, rpcErrors: { public_schedule: "TypeError: Load failed" } },
        "#practices",
      );
      await signedOut.p.locator("#offline").waitFor();
      ok(
        await signedOut.p.getByRole("button", { name: "Sign in", exact: true }).isVisible() &&
          !(await signedOut.p.locator("#saved-schedule").count()),
        "signed out with no connection and nothing saved: it says so above the sign-in box",
      );
      await done(signedOut);

      const delayed = await page(
        browser,
        base,
        fixtures({ holdRpc: "my_history" }),
        "#account",
      );
      await delayed.p.waitForFunction(() => window.__heldRpcs.my_history?.length === 1);
      await refreshVisible(delayed.p);
      await refreshVisible(delayed.p);
      ok(
        await delayed.p.evaluate(() => window.__CALLS.filter((c) => c.name === "my_history").length === 1),
        "matching Account refreshes share the same request",
      );
      await delayed.p.evaluate(() => {
        location.hash = "practices";
      });
      await delayed.p.locator("#p-p-open").waitFor();
      await delayed.p.evaluate(() => window.__releaseRpc("my_history"));
      ok(
        await delayed.p.locator("#p-p-open").isVisible() &&
          !(await delayed.p.locator("#your-data").count()),
        "an Account response that arrives after navigation stays off the Practices screen",
      );
      await done(delayed);

      const history = (name) => ({
        sessions: [{
          source: "teamup",
          starts_at: "2026-11-20T02:45:00Z",
          what: name,
          venue: "MLK Pool",
          role: "field",
          status: "came",
        }],
        payments: [],
        totals: { came: 1 },
      });
      const fx = fixtures({ hist: history("First account fixture") });
      fx.tables.profiles.push({
        ...fx.tables.profiles[0],
        id: OTHER,
        first_name: "Blair",
        email: "other@example.test",
      });
      const switched = await page(browser, base, fx, "#account");
      await switched.p.getByText("First account fixture", { exact: true })
        .waitFor();
      const sessions = switched.p.getByRole("group", {
        name: "Filter sessions",
      });
      await sessions.getByRole("button", { name: "No-shows" }).click();
      await switched.p.evaluate(() => {
        window.__FIXTURES.holdRpc = "my_history";
      });
      await refreshVisible(switched.p);
      await switched.p.waitForFunction(() => window.__heldRpcs.my_history?.length === 1);
      await switched.p.getByRole("button", { name: "Sign out" }).click();
      await switched.p.getByRole("heading", { name: "Sign in" }).waitFor();
      await switched.p.evaluate(({ uid, hist }) => {
        Object.assign(window.__FIXTURES, {
          holdRpc: null,
          signInAs: uid,
          hist,
        });
      }, { uid: OTHER, hist: history("Second account fixture") });
      await switched.p.getByLabel("Email").fill("other@example.test");
      await switched.p.getByLabel("Password", { exact: true }).fill(
        "fixture-password",
      );
      await switched.p.getByRole("button", { name: "Sign in", exact: true })
        .click();
      await switched.p.getByText("Second account fixture", { exact: true })
        .waitFor();
      ok(
        await sessions.getByRole("button", { name: "All", exact: true })
          .getAttribute("aria-pressed") === "true",
        "the next sign-in starts with its own default Account history filters",
      );
      await switched.p.evaluate(() => window.__releaseRpc("my_history"));
      ok(
        await switched.p.getByText("Second account fixture", { exact: true })
          .isVisible() &&
          !(await switched.p.getByText("First account fixture", { exact: true })
            .count()),
        "a response from a signed-out account cannot overwrite the next account's history",
      );
      await done(switched);
    }

    // 0. The page can be added to a phone's home screen: a manifest with icons, and an Apple touch icon.
    const manifest = JSON.parse(
      fs.readFileSync(path.join(SITE, "manifest.webmanifest"), "utf8"),
    );
    const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
    ok(
      manifest.display === "standalone" && manifest.icons.some((i) =>
        i.sizes === "512x512" && i.purpose === "maskable"
      ) &&
        manifest.icons.every((i) => fs.existsSync(path.join(SITE, i.src))) &&
        /<link rel="manifest" href="manifest.webmanifest">/.test(html) &&
        /<link rel="apple-touch-icon" href="icons\/icon-180.png">/.test(html) &&
        fs.existsSync(path.join(SITE, "icons/icon-180.png")),
      "home-screen icon: manifest, icons and Apple touch icon are in place",
    );

    // While the installed app opens, iOS shows a picture of exactly the phone's size.
    const pictures = [...html.matchAll(
      /apple-touch-startup-image" href="(icons\/startup\/(\d+)x(\d+)\.png)" media="\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\)"/g,
    )];
    ok(
      pictures.length === fs.readdirSync(path.join(SITE, "icons/startup")).length &&
        pictures.every(([, file, w, h, width, height, scale]) => {
          const png = fs.readFileSync(path.join(SITE, file)); // a PNG's own size is at bytes 16 and 20
          return +w === width * scale && +h === height * scale && png.readUInt32BE(16) === +w &&
            png.readUInt32BE(20) === +h;
        }),
      "home-screen app: each opening picture is the size its phone needs",
    );

    const IOS = {
      safari18:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      safari26:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      ipad:
        "Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      chrome:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1",
      instagram:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22F76 Instagram 390.0.0.28.85",
    };
    const iosInstall = (standalone, agent = IOS.safari26) => (p) =>
      p.addInitScript(([standalone, agent]) => {
        Object.defineProperty(navigator, "userAgent", { value: agent });
        Object.defineProperty(navigator, "standalone", { value: standalone });
      }, [standalone, agent]);
    let t = await page(
      browser,
      base,
      fixtures({ session: null }),
      "",
      "",
      iosInstall(false),
    );
    const install = t.p.getByRole("button", { name: "Install Tsunami" });
    await install.click();
    const installHelp = t.p.getByRole("dialog", { name: "Install Tsunami" });
    await installHelp.waitFor();
    ok(
      /left of the address, or.*right of it.*Share.*Add to Home Screen.*View More.*Open as Web App/s
        .test(await installHelp.innerText()) &&
        await installHelp.locator(".safari-bar .here").count() === 2 &&
        await installHelp.locator(".safari-bar .here").first().isVisible() &&
        !(await installHelp.locator(".share-arrow").count()),
      "iPhone install instructions are available before sign-in, with both places Share hides since iOS 26",
    );
    await t.p.keyboard.press("Escape");
    ok(
      !await installHelp.isVisible() &&
        await install.evaluate((button) => button === document.activeElement),
      "closing install instructions returns focus to the button",
    );
    await done(t);

    // An arrow at the Share button only where it is sure to be right: Safari before iOS 26, upright, with its bar showing.
    const installSteps = {};
    for (const agent of ["safari18", "ipad", "chrome", "instagram"]) {
      t = await page(browser, base, fixtures({ session: null }), "", "", iosInstall(false, IOS[agent]));
      await t.p.getByRole("button", { name: "Install Tsunami" }).click();
      const steps = t.p.getByRole("dialog", { name: "Install Tsunami" });
      await steps.waitFor();
      installSteps[agent] = await steps.innerText();
      if (agent === "safari18") {
        const arrow = steps.locator(".share-arrow svg");
        const { x, y, width, height } = await arrow.boundingBox(), size = t.p.viewportSize();
        ok(
          Math.abs(x + width / 2 - size.width / 2) < 2 && size.height - y - height < 40,
          "iPhone before iOS 26: an arrow at the foot of the screen points at Safari's Share button",
        );
        await t.p.setViewportSize({ width: 844, height: 390 });
        ok(!await arrow.isVisible(), "on its side, where Safari's Share is at the top, there is no arrow");
        await t.p.setViewportSize(size);
      } else ok(!await steps.locator(".share-arrow").count(), "no arrow where Share could be elsewhere: " + agent);
      await done(t);
    }
    ok(
      /at the top of Safari/.test(installSteps.ipad) &&
        [installSteps.chrome, installSteps.instagram].every((text) =>
          /Copy the link, then open it in Safari/.test(text) && !/Add to Home Screen/.test(text)
        ),
      "install steps fit an iPad, and other browsers and apps are sent to Safari",
    );

    t = await page(browser, base, fixtures(), "", "", iosInstall(true));
    await t.p.locator("#p-p-open").waitFor();
    ok(
      !await t.p.getByRole("button", { name: "Install Tsunami" }).count(),
      "the installed home-screen app hides the install button",
    );
    await done(t);

    // Golden Gate mode: International Orange all day on Olympic Club days, in San Francisco time.
    {
      const wears = (p) =>
        p.evaluate(() => ({
          orange: getComputedStyle(document.querySelector("header.top")).backgroundColor === "rgb(192, 54, 44)" ||
            getComputedStyle(document.querySelector("header.top")).backgroundColor === "rgb(156, 43, 34)",
          words: document.querySelector(".brand small").textContent,
          bar: document.querySelector('meta[name="theme-color"]').content,
        }));
      const clubNight = (over) => {
        const fx = fixtures();
        const today = new Date();
        // Started a minute ago, or just now in the first minute after midnight, when a minute ago was yesterday.
        const pacific = (at) => new Date(at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" });
        const minuteAgo = today.getTime() - 60e3;
        const started = pacific(minuteAgo) === pacific(today) ? minuteAgo : today.getTime();
        fx.tables.practices.push(practice("p-club", 0, {
          kind: "olympic_club",
          title: "The Olympic Club",
          starts_at: new Date(started).toISOString(),
          ends_at: new Date(today.getTime() + 36e5).toISOString(),
          field_cap: 14,
          goalie_cap: 0,
          ...over,
        }));
        return fx;
      };
      t = await page(browser, base, clubNight(), "#practices");
      await t.p.locator("#p-p-open").waitFor();
      let look = await wears(t.p);
      ok(
        look.orange && look.words === "Olympic Club day" && look.bar === "#c0362c",
        "on an Olympic Club day the app wears International Orange and says why",
      );
      await t.p.goto(base + "/#account");
      await t.p.locator("#your-data").waitFor();
      ok((await wears(t.p)).orange, "Golden Gate mode lasts from screen to screen");
      await done(t);

      for (
        const [why, over] of [
          ["a cancelled Olympic Club session", { cancelled: true }],
          ["an ordinary practice", { kind: "practice" }],
          ["the day before Olympic Club", {
            starts_at: new Date(Date.now() + 864e5).toISOString(),
            ends_at: new Date(Date.now() + 864e5 + 36e5).toISOString(),
          }],
        ]
      ) {
        t = await page(browser, base, clubNight(over), "#practices");
        await t.p.locator("#p-p-open").waitFor();
        look = await wears(t.p);
        ok(!look.orange && look.words === "Practice signup" && look.bar === "#436e5b", "the usual colours on " + why);
        await done(t);
      }
    }

    // The move to a new address (movedFrom in site/config.js): here base is the old one.
    const oldAddress = (standalone) => async (p) => {
      await iosInstall(standalone)(p);
      await p.route("https://new.test/**", (r) => r.fulfill({ contentType: "text/html", body: "New address" }));
      await p.route(
        /\/config\.js(\?|$)/,
        (r) =>
          r.fulfill({
            contentType: "text/javascript",
            body: fs.readFileSync(path.join(SITE, "config.js"), "utf8")
              .replace(/siteUrl: \[.*/, 'siteUrl: "https://new.test",')
              .replace(/movedFrom: ".*"/, "movedFrom: location.origin")
              .replace(/supabaseUrl: ".*"/, 'supabaseUrl: "https://test.supabase.test"'),
          }),
      );
    };
    t = await page(browser, base, fixtures(), "#practice-p-open", "?pay=s1", oldAddress(false));
    await t.p.waitForURL("https://new.test/**");
    const landed = t.p.url();
    await t.ctx.close(); // not done(t): the stand-in for the new address isn't one of the app's screens
    t = await page(browser, base, fixtures(), "", "", oldAddress(true));
    await t.p.locator("#p-p-open").waitFor();
    ok(
      t.p.url().startsWith(base) && await t.p.getByText(/new address: new\.test/).isVisible() &&
        await t.p.getByRole("button", { name: "Copy link" }).isVisible(),
      "an app installed from the old address still opens, and says where to install the new one",
    );
    ok(
      landed === "https://new.test/?pay=s1#practice-p-open",
      "a browser on the old address goes to the same page on the new one",
    );
    await done(t);
    {
      // The hidden wave: only the installed app has its own pull to refresh, since a browser tab already has one.
      const pull = (p, ...moves) =>
        p.evaluate((moves) => {
          const target = document.querySelector("#p-p-open");
          const send = (type, [x, y]) =>
            target.dispatchEvent(
              new TouchEvent(type, {
                bubbles: true,
                touches: type === "touchend" ? [] : [new Touch({ identifier: 1, target, clientX: x, clientY: y })],
              }),
            );
          send("touchstart", [180, 200]);
          for (const at of moves) send("touchmove", at);
          const open = document.querySelector(".tide")?.style.getPropertyValue("--open");
          send("touchend", moves.at(-1));
          return open;
        }, moves);
      const loads = (p) => p.evaluate(() => window.__CALLS.filter((c) => c.name === "my_prices").length);
      t = await page(browser, base, fixtures(), "", "", iosInstall(false));
      await t.p.locator("#p-p-open").waitFor();
      await pull(t.p, [180, 300], [180, 400]);
      ok(!await t.p.locator(".tide i").count(), "a browser tab keeps its own pull to refresh");
      await done(t);

      t = await page(browser, base, fixtures(), "", "", iosInstall(true));
      await t.p.locator("#p-p-open").waitFor();
      await t.p.locator(".tide i").waitFor({ state: "attached" });
      let loaded = await loads(t.p);
      const small = await pull(t.p, [180, 240], [180, 280]);
      const sideways = await pull(t.p, [300, 240], [180, 400]);
      await t.p.evaluate(() => {
        document.body.style.minHeight = "3000px";
        scrollTo(0, 200);
      });
      const midPage = await pull(t.p, [180, 300], [180, 400]);
      await t.p.evaluate(() => {
        scrollTo(0, 0);
        document.body.style.minHeight = "";
      });
      ok(
        small === "40" && sideways === "0" && !Number(midPage) && await loads(t.p) === loaded &&
          !await t.p.locator(".tide.rolling").count(),
        "a short pull, a sideways swipe and a pull from the middle of the page refresh nothing",
      );
      const opened = await pull(t.p, [180, 300], [180, 400]);
      await t.p.locator(".tide.rolling").waitFor();
      const said = await t.p.locator(".tide [role=status]").innerText();
      await t.p.waitForFunction(
        (n) => window.__CALLS.filter((c) => c.name === "my_prices").length > n,
        loaded,
      );
      await t.p.waitForFunction(() => {
        const tide = document.querySelector(".tide");
        return !tide.matches(".rolling") && tide.offsetHeight === 0 && !tide.innerText;
      });
      ok(
        opened === "96" && said === "Refreshing…",
        "pulling down in the installed app rolls the wave, says it is refreshing, loads again and closes",
      );
      await t.p.emulateMedia({ reducedMotion: "reduce" });
      loaded = await loads(t.p);
      await pull(t.p, [180, 300], [180, 400]);
      ok(
        !await t.p.locator(".tide i").isVisible() &&
          await t.p.locator(".tide [role=status]").evaluate((el) => getComputedStyle(el).opacity) === "1",
        "with Reduce Motion on, pulling down shows words and no wave",
      );
      await t.p.waitForFunction(
        (n) => window.__CALLS.filter((c) => c.name === "my_prices").length > n,
        loaded,
      );
      await t.p.waitForFunction(() => {
        const tide = document.querySelector(".tide");
        return !tide.matches(".rolling") && tide.offsetHeight === 0;
      });
      // The pulls above opened the page on purpose; checkLayout is for what moves by itself.
      await t.p.evaluate(() => new Promise((done) => setTimeout(done, 100)).then(() => window.__shifts?.splice(0)));
      await done(t);
    }

    t = await page(browser, base, fixtures(), "", "", (p) =>
      p.addInitScript(() => {
        Object.defineProperty(navigator, "userAgent", { value: "Android" });
      }));
    const androidInstall = t.p.getByRole("button", { name: "Install Tsunami" });
    await androidInstall.click();
    await t.p.getByRole("dialog", { name: "Install Tsunami" }).waitFor();
    ok(
      await t.p.getByRole("dialog").getByText(
        /Chrome.+Install and create shortcut/,
      ).isVisible(),
      "Android shows browser menu instructions before a native prompt is available",
    );
    await t.p.getByRole("button", { name: "Close", exact: true }).click();
    for (const outcome of ["dismissed", "accepted"]) {
      await t.p.evaluate((outcome) => {
        const event = new Event("beforeinstallprompt", { cancelable: true });
        event.prompt = async () => {
          await window.__record({ type: "install", outcome });
          return { outcome };
        };
        window.dispatchEvent(event);
      }, outcome);
      await androidInstall.click();
    }
    await androidInstall.waitFor({ state: "hidden" });
    ok(
      t.calls.filter((call) => call.type === "install").map((call) => call.outcome).join(",") === "dismissed,accepted",
      "the Android install button launches the browser prompt and hides after acceptance",
    );
    await done(t);

    // 1. Signed out: sign-in screen, then email sign-in shows practices in Pacific time.
    // public_schedule's fields: no coach note, cancel deadline or created time.
    const pubRow = (id, days, extra) => {
      const {
        cancel_by: _cancelBy,
        note: _note,
        created_at: _createdAt,
        ...p
      } = practice(id, days);
      return {
        ...p,
        kind: "practice",
        name: null,
        fee_cents: 1500,
        field_taken: 0,
        goalie_taken: 0,
        waiting: 0,
        ...extra,
      };
    };
    t = await page(
      browser,
      base,
      fixtures({
        session: null,
        publicSchedule: [
          pubRow("pub-open", 2, {
            field_taken: 27,
            goalie_taken: 1,
            waiting: 0,
          }),
          pubRow("pub-full", 3, {
            field_cap: 13,
            goalie_cap: 0,
            field_taken: 13,
            waiting: 2,
            kind: "olympic_club",
            name: "Olympic Club",
            fee_cents: 2000,
          }),
          pubRow("pub-later", 20),
          pubRow("pub-off", 9, { cancelled: true }),
        ],
      }),
    );
    await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
    ok(
      await t.p.getByRole("button", { name: "Continue with Google" })
        .isVisible(),
      "sign-in screen offers Google and email",
    );
    ok(
      /Test version: no real money is taken\. .*card 4242 4242 4242 4242/.test(
        await t.p.locator("#test-notice").innerText(),
      ),
      "in Stripe test mode every page says so and gives testers the test card",
    );
    // Before signing in: the next four weeks, how full each is, the price and when signups open, and never who.
    await t.p.getByRole("heading", { name: "Coming up" }).waitFor();
    const sched = (id) => t.p.locator("#schedule #p-" + id).innerText().then((x) => x.replace(/\s+/g, " "));
    ok(
      /27\/28 field · 1\/4 goalies/.test(await sched("pub-open")) &&
        /\$15 drop-in/.test(await sched("pub-open")) &&
        /Open/.test(await sched("pub-open")),
      "signed out: a practice shows field and goalie spots taken, the drop-in price and Open: " +
        await sched("pub-open"),
    );
    ok(
      /Olympic Club/.test(await sched("pub-full")) &&
        /13\/13 spots taken · 2 waiting/.test(await sched("pub-full")) &&
        /Full/.test(await sched("pub-full")),
      "signed out: a full Olympic Club session shows Full and how many wait: " +
        await sched("pub-full"),
    );
    ok(
      /Opens in/.test(await sched("pub-later")) &&
        (await sched("pub-off")).split("Canceled").length === 2,
      "signed out: later practices say when signups open; a cancelled one says so, once",
    );
    // On a phone the badge sits under the text (it squeezed the address onto five lines); on a computer, to its right.
    const geo = () =>
      t.p.locator("#schedule #p-pub-open").evaluate((el) => {
        const c = el.querySelector(".chip").getBoundingClientRect(),
          t3 = el.querySelector("h3").getBoundingClientRect();
        return { below: c.top >= t3.bottom, right: c.left >= t3.right };
      });
    const vp = t.p.viewportSize();
    ok(
      (await geo()).below,
      "signed out: on a phone the badge is under the text",
    );
    await t.p.setViewportSize({ width: 1100, height: 900 });
    ok(
      (await geo()).right,
      "signed out: on a computer the badge is to the right of the text",
    );
    await t.p.setViewportSize(vp);
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log.filter(([k]) => k === "public_schedule").length)) >= 1 &&
        !(await t.p.getByText("Alex P.").count()),
      "signed out: the schedule comes from public_schedule, with no names",
    );
    await t.p.getByLabel("Email").fill("me@example.test");
    await t.p.evaluate(() => {
      window.__FIXTURES.wrongPassword = "my-teamup-pw";
    });
    await t.p.getByLabel("Password").fill("my-teamup-pw");
    await t.p.getByRole("button", { name: "Sign in", exact: true }).click();
    await t.p.getByText(
      /Incorrect email or password\. If you're coming from TeamUp/,
    ).waitFor();
    ok(
      await t.p.getByText(
        /choose "Create an account" first — otherwise use "Forgot password\?"/,
      )
        .isVisible() &&
        await t.p.getByRole("heading", { name: "Sign in" }).isVisible(),
      "a wrong password tells newcomers to create an account, since TeamUp passwords don't carry over",
    );
    await t.p.getByLabel("Password").fill("secret123");
    await t.p.getByRole("button", { name: "Sign in", exact: true }).click();
    await t.p.locator("#p-p-open").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("6:45–8:30 PM").isVisible(),
      "times shown in Pacific even for a viewer in New York",
    );
    ok(
      await t.p.locator("#p-p-open").getByText("$15 · pay now").first()
        .isVisible(),
      "tile shows the database's price before tapping",
    );
    ok(
      await t.p.locator("#p-p-later").getByText(/Signups open/).isVisible(),
      "practice outside the 2-week window shows when signups open",
    );
    ok(
      await t.p.locator("#p-p-later.short").count() === 1 &&
        !(await t.p.locator("#p-p-later .tile").count()) &&
        !(await t.p.locator("#p-p-open.short").count()),
      "a practice that hasn't opened is one short row; an open one is a full card",
    );
    await done(t);

    // 1b2. New passwords: at least 10 characters, a lowercase and an uppercase letter and a number,
    // and not on the leaked list. Only 5 characters of the password's hash leave the browser; if the list is down, the
    // password is allowed.
    {
      const LEAKED = "That password has appeared in a data breach. Choose another.";
      const signUps = (pg) => pg.evaluate(() => window.__CALLS.filter((c) => c.name === "signUp").length);
      const tryPassword = async (pg, pw) => {
        await pg.getByLabel("Password", { exact: true }).fill(pw);
        await pg.getByRole("button", { name: "Create account", exact: true })
          .click();
      };
      t = await page(
        browser,
        base,
        fixtures({ session: null, pwned: ["Password1234"] }),
      );
      await t.p.getByRole("button", { name: "Create an account" }).click();
      await t.p.getByLabel("First name").fill("Pat");
      await t.p.getByLabel("Email").fill("pat@example.test");
      await tryPassword(t.p, "short1");
      await t.p.locator(".fault").getByText(
        "Use a password of at least 10 characters.",
      ).waitFor();
      for (const pw of ["no-numbers-here", "lowercase-only-7"]) {
        await tryPassword(t.p, pw);
        await t.p.locator(".fault").getByText(
          "Use at least one lowercase letter, one uppercase letter and one number.",
        ).waitFor();
      }
      ok(
        t.pwnedAsked.length === 0 && await signUps(t.p) === 0,
        "sign-up: a short password, or one without a lowercase and an uppercase letter and a number, is refused before anything is sent",
      );
      await tryPassword(t.p, "Password1234");
      await t.p.locator(".fault").getByText(LEAKED).waitFor();
      const hash = crypto.createHash("sha1").update("Password1234").digest(
        "hex",
      ).toUpperCase();
      ok(
        await signUps(t.p) === 0 && t.pwnedAsked.length === 1 &&
          t.pwnedAsked[0].url ===
            "https://api.pwnedpasswords.com/range/" + hash.slice(0, 5) &&
          t.pwnedAsked[0].padding === "true",
        "sign-up: a leaked password is refused, and only the first 5 characters of its hash were sent, padded",
      );
      await tryPassword(t.p, "Tsunami-river-7-otter");
      await t.p.getByRole("heading", { name: "Check your email" }).waitFor();
      ok(
        await signUps(t.p) === 1,
        "sign-up: a password that is long enough, mixed and not leaked creates the account",
      );
      await done(t);

      // The form used to stay up with only a short message, so people pressed "Create account" again and were told to
      // wait a minute (found on staging, Dec 24).
      t = await page(browser, base, fixtures({ session: null }), "", "", (p) => p.clock.install());
      await t.p.getByRole("button", { name: "Create an account" }).click();
      await t.p.getByLabel("First name").fill("Pat");
      await t.p.getByLabel("Email").fill("pat@example.test");
      await tryPassword(t.p, "Tsunami-river-7-otter");
      const sent = t.p.locator("#check-email"), again = sent.getByRole("button", { name: "Send it again" });
      await sent.waitFor();
      ok(
        /pat@example\.test/.test(await sent.innerText()) && /spam/.test(await sent.innerText()) &&
          /If you already have an account, we won't send a confirmation email/.test(await sent.innerText()) &&
          await again.isDisabled() && !(await t.p.getByRole("button", { name: "Create account", exact: true }).count()),
        "sign-up: the form gives way to where the email went, what to do if it's missing, and no second try for a minute",
      );
      await t.p.clock.fastForward(61000);
      await again.click();
      await t.p.getByText("Sent again. Open the newest email.").waitFor();
      ok(
        await again.isDisabled() &&
          (await t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "resend"))).map((c) => c.for + c.email)
              .join() === "signuppat@example.test",
        "sign-up: after a minute the email can be sent again, once a minute",
      );
      await t.p.evaluate(() => window.__FIXTURES.resendTooSoon = true);
      await t.p.clock.fastForward(61000);
      await again.click();
      await t.p.locator(".fault").getByText(/An email went out less than a minute ago/).waitFor();
      await sent.getByRole("button", { name: "Use a different email" }).click();
      ok(
        await t.p.getByLabel("Email").inputValue() === "pat@example.test" &&
          await t.p.getByRole("button", { name: "Create account", exact: true }).isVisible(),
        "sign-up: a mistyped address can be fixed, with the rest of the form still filled in",
      );
      await done(t);

      t = await page(
        browser,
        base,
        fixtures({ session: null, pwnedDown: true }),
      );
      await t.p.getByRole("button", { name: "Create an account" }).click();
      await t.p.getByLabel("First name").fill("Pat");
      await t.p.getByLabel("Email").fill("pat@example.test");
      await tryPassword(t.p, "Password1234");
      await t.p.getByRole("heading", { name: "Check your email" }).waitFor();
      ok(
        await signUps(t.p) === 1,
        "sign-up: if the leaked-password list can't be reached, the password is allowed",
      );
      // The browser logs the refused request to the list; that one error is this check's point, not a fault.
      for (let i = t.errors.length - 1; i >= 0; i--) {
        if (/net::ERR_FAILED/.test(t.errors[i])) t.errors.splice(i, 1);
      }
      await done(t);

      t = await page(
        browser,
        base,
        fixtures({ pwned: ["Password1234"] }),
        "#account",
      );
      const updates = () => t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "updateUser").length);
      await t.p.getByRole("heading", { name: "Sign-in" }).waitFor();
      await t.p.getByLabel("New password", { exact: true }).fill(
        "Password1234",
      );
      await t.p.getByRole("button", { name: "Change password" }).click();
      await t.p.locator(".fault").getByText(LEAKED).waitFor();
      ok(
        await updates() === 0,
        "Account: changing to a leaked password is refused",
      );
      await t.p.getByLabel("New password", { exact: true }).fill(
        "Tsunami-river-7-otter",
      );
      await t.p.getByRole("button", { name: "Change password" }).click();
      await t.p.waitForFunction(() => window.__CALLS.some((c) => c.name === "updateUser"));
      ok(await updates() === 1, "Account: a good new password is saved");
      await done(t);
    }

    // 1b3. While the practices load, grey shapes of them show, with the words for screen readers. Then the screen fades
    // in, but not when the same screen is drawn again, and never with Reduce Motion on.
    for (const motion of ["no-preference", "reduce"]) {
      t = await page(browser, base, fixtures({ slowReads: 700 }), "", "", async (p) => {
        await p.emulateMedia({ reducedMotion: motion });
        await p.addInitScript(() => {
          window.__moves = 0;
          const animate = Element.prototype.animate;
          Element.prototype.animate = function (...args) {
            if (this.id === "app") window.__moves++;
            return animate.apply(this, args);
          };
        });
      });
      const shapes = t.p.locator("#app .loading"), moves = () => t.p.evaluate(() => window.__moves);
      const breathing = () => shapes.evaluate((el) => el.getAnimations().length), still = motion === "reduce";
      await shapes.waitFor();
      ok(
        await shapes.locator("i").count() === 3 && /Loading practices/.test(await shapes.textContent()) &&
          (await breathing() > 0) === !still,
        "grey shapes stand in for the practices while they load" + (still ? ", still with Reduce Motion on" : ""),
      );
      await t.p.locator("#p-p-open").waitFor();
      ok(
        !await shapes.count() && await moves() === (still ? 0 : 1),
        still ? "with Reduce Motion on, the practices just appear" : "the practices fade in",
      );
      await t.p.evaluate(() => {
        location.hash = "#account";
      });
      await t.p.getByRole("heading", { name: "Your details" }).waitFor();
      const after = await moves();
      ok(still ? after === 0 : after === 2, still ? "changing screen moves nothing" : "a new screen fades in too");
      await t.p.evaluate(() => dispatchEvent(new Event("online")));
      await t.p.waitForFunction(() => !window.__SLOW_READS);
      await t.p.waitForTimeout(300);
      ok(await moves() === after, "loading the same screen again moves nothing" + (still ? " (Reduce Motion)" : ""));
      await done(t);
    }

    // 1c. A TeamUp booking carried onto a session here has no account in the app yet (user_id is null in
    // practice_roster). It still shows in "who's going" with its initials, and the page draws (Dec 16: one such
    // booking on a past practice left every signed-in player on "Loading practices…").
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          practice_roster: [
            {
              practice_id: "p-open",
              user_id: OTHER,
              role: "field",
              status: "confirmed",
              display_name: "Alex P.",
              place: null,
              created_at: new Date().toISOString(),
            },
            {
              practice_id: "p-open",
              user_id: null,
              role: "field",
              status: "confirmed",
              display_name: "Sam K. (TeamUp)",
              place: null,
              created_at: new Date().toISOString(),
            },
            {
              practice_id: "p-member",
              user_id: null,
              role: "goalie",
              status: "confirmed",
              display_name: "Robin T. (TeamUp)",
              place: null,
              created_at: new Date().toISOString(),
            },
          ],
        },
      }),
    );
    await t.p.locator("#p-p-open").waitFor({ timeout: 5000 }).catch(() => {});
    ok(
      await t.p.locator("#p-p-open .av").count() === 2 &&
        await t.p.locator("#p-p-member .av").count() === 1 &&
        !(await t.p.getByText("Loading practices").count()),
      "TeamUp bookings with no account yet show in who's going, and the schedule still draws",
    );
    await done(t);

    // Aggregate counts can include bookings not present in the roster rows returned for this screen.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          practice_roster: [{
            practice_id: "p-open",
            user_id: OTHER,
            role: "field",
            status: "confirmed",
            display_name: "Alex P.",
            place: null,
            created_at: new Date().toISOString(),
          }],
          practice_signup_counts: [{
            practice_id: "p-open",
            field_taken: 3,
            goalie_taken: 1,
            field_waitlist: 2,
            goalie_waitlist: 0,
          }],
        },
      }),
    );
    const aggregateCard = t.p.locator("#p-p-open");
    await aggregateCard.getByText("4 going").waitFor();
    ok(
      await aggregateCard.getByText("3/28", { exact: true }).isVisible() &&
        await aggregateCard.locator(".av").count() === 1,
      "aggregate occupancy drives total and availability while roster rows still supply names",
    );
    await done(t);

    // 20261222070000: while an admin has paused bookings and payments, players see why, and booking asks nothing.
    const pausedFx = fixtures();
    Object.assign(pausedFx.tables.settings[0], {
      bookings_paused_at: new Date().toISOString(),
      bookings_paused_note: "We're moving from TeamUp. Back by 9 PM.",
    });
    t = await page(browser, base, pausedFx);
    await t.p.locator("#paused-banner").getByText(
      "Bookings and payments are paused. We're moving from TeamUp. Back by 9 PM.",
    ).waitFor();
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.locator(".fault").getByText(/Bookings and payments are paused/)
      .waitFor();
    ok(
      !t.calls.some((c) => (c.type === "rpc" && c.name === "claim_spot") || c.type === "function"),
      "paused: players see the admin's note, and tapping Field claims nothing and opens no Checkout",
    );
    await done(t);

    // 2. Tap Field: spot is held and the player goes straight to Stripe Checkout.
    t = await page(browser, base, fixtures());
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-new/);
    const order = t.calls.filter((c) => (c.type === "rpc" && c.name === "claim_spot") || c.type === "function").map((
      c,
    ) => c.name);
    ok(
      order.join(",") === "claim_spot,create-checkout",
      "tapping Field calls claim_spot, then create-checkout, then redirects to Stripe Checkout",
    );
    // Pressing Back on Stripe's page: the practices page works again (no stuck buttons, no error banner).
    await t.p.goBack();
    await t.p.locator("#p-p-member").waitFor();
    await t.p.waitForTimeout(500);
    ok(
      await t.p.locator("#p-p-member").getByRole("button", {
        name: "Reserve a field spot",
      }).isEnabled() &&
        !(await t.p.getByText(/Couldn't load everything/).count()),
      "Back from Stripe Checkout gives a working page: buttons enabled and no error",
    );
    await done(t);

    // Stripe took over 4 seconds to answer a first-time customer, with nothing on screen (found on staging, Dec 24).
    t = await page(browser, base, { ...fixtures(), checkoutWaits: true });
    await t.p.locator("#p-p-open").getByRole("button", { name: "Reserve a field spot" }).click();
    const doing = t.p.locator("#toast .working");
    await doing.getByText("Opening secure checkout…").waitFor();
    await t.p.waitForTimeout(4500); // longer than other messages stay
    ok(await doing.isVisible(), "from the tap until Stripe's page opens, the screen says that checkout is opening");
    await t.p.evaluate(() => window.__stripeAnswers());
    await t.p.waitForURL(/checkout\.stripe\.test/);
    await done(t);

    // 2b. 028: a session that ended within 3 days can still be booked (and paid for) by someone who went.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          practices: [
            practice("p-open", 2),
            practice("p-yday", -1),
            practice("p-old", -5),
          ],
        },
      }),
    );
    await t.p.locator("#p-p-open").waitFor();
    ok(
      await t.p.getByText("Book a session you went to").isVisible() &&
        await t.p.locator("#p-p-yday").getByText(/Went to this\? Book it until/)
          .isVisible(),
      "028: a session that ended yesterday is offered under Book a session you went to",
    );
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "my_prices" &&
        c.values.p_practices.includes("p-yday") &&
        !c.values.p_practices.includes("p-old")
      ),
      "028: it is priced like any other; one past the 3 days is not",
    );
    ok(
      !(await t.p.locator("#p-p-old").getByRole("button", { name: /Reserve a/ })
        .count()),
      "028: a session more than 3 days old cannot be booked",
    );
    await t.p.locator("#p-p-yday").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-new/);
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "claim_spot" &&
        c.values.p_practice === "p-yday"
      ),
      "028: booking it claims a spot and goes to Checkout",
    );
    await done(t);

    // 2c. 029: account credit. The price line says what comes from credit; credit that covers the rest pays at once.
    const credit = {
      balance: 2000,
      teamup_cents: 700,
      entries: [
        {
          id: 2,
          cents: 1300,
          reason: "added",
          note: "Makeup for the cancelled clinic",
          created_at: "2026-12-10T18:00:00Z",
        },
        {
          id: 1,
          cents: -500,
          reason: "used",
          note: "Practice Tue Dec 8",
          created_at: "2026-12-08T18:00:00Z",
        },
      ],
    };
    t = await page(
      browser,
      base,
      fixtures({
        credit,
        prices: { "p-open": { via: "stripe", amount: 1500, credit: 1500 } },
        functions: { "create-checkout": { paid: true, credit_cents: 1500 } },
      }),
    );
    await t.p.locator("#p-p-open").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("Covered by your credit").first()
        .isVisible(),
      "029: the tile says account credit covers the price",
    );
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.getByText("Paid from your account credit. You're in.").waitFor();
    ok(
      !/checkout\.stripe\.test/.test(t.p.url()),
      "029: credit that covers it pays without opening Checkout",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        credit: { ...credit, balance: 500 },
        prices: { "p-open": { via: "stripe", amount: 1500, credit: 500 } },
      }),
    );
    await t.p.locator("#p-p-open").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("$10 + $5 credit").first()
        .isVisible(),
      "029: partial credit shows what the card pays and what credit pays",
    );
    await done(t);
    t = await page(browser, base, fixtures({ credit }), "#account");
    await t.p.locator("#account-credit").waitFor();
    const ac = await t.p.locator("#account-credit").innerText();
    ok(
      /\$20 to spend/.test(ac) && /Makeup for the cancelled clinic/.test(ac) &&
        /\+\$13\b/.test(ac) &&
        /−\$5\b/.test(ac) && /\$7 carried over from TeamUp/.test(ac),
      "029: the Account page shows the credit balance, what came from TeamUp, and its history",
    );
    await done(t);
    t = await page(browser, base, fixtures(), "#account");
    await t.p.locator("#your-data").waitFor();
    ok(
      !(await t.p.locator("#account-credit").count()),
      "029: no credit, no credit panel",
    );
    await done(t);

    // 2d. 031: the bootcamp pack on the Account page, while it is on sale and they have not had one.
    {
      const pack = {
        price_cents: 6500,
        sessions: 4,
        on_sale: true,
        bootcamp: "Spring 2027",
        problem: null,
        paid_at: null,
      };
      t = await page(browser, base, fixtures({ pack }), "#account");
      await t.p.locator("#bootcamp-pack").waitFor();
      ok(
        /Spring 2027 bootcamp pack/.test(
          await t.p.locator("#bootcamp-pack h2").innerText(),
        ) &&
          /4 bootcamp sessions for \$65\. They never expire\.\s+One pack per person per bootcamp\./
            .test(
              await t.p.locator("#bootcamp-pack").innerText(),
            ),
        "031: the Account page offers the pack for the bootcamp on sale",
      );
      await t.p.locator("#bootcamp-pack").getByRole("button", {
        name: "Buy the pack",
      }).click();
      await t.p.waitForURL(/checkout\.stripe\.test\/pay\/pack/);
      ok(
        t.calls.some((c) =>
          c.type === "function" && c.name === "create-checkout" &&
          c.body.pack === true
        ),
        "031: buying it opens Checkout for the pack",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({
          pack,
          credit: { balance: 7000, teamup_cents: 0, entries: [] },
          functions: { "create-checkout": { paid: true, credit_cents: 6500 } },
        }),
        "#account",
      );
      await t.p.locator("#bootcamp-pack").waitFor();
      ok(
        /Your account credit pays first/.test(
          await t.p.locator("#bootcamp-pack").innerText(),
        ),
        "031: the card says account credit pays first",
      );
      await t.p.locator("#bootcamp-pack").getByRole("button", {
        name: "Buy the pack",
      }).click();
      await t.p.getByText(
        "Paid from your account credit. Your 4 bootcamp sessions are on your account.",
      ).waitFor();
      ok(
        !/checkout\.stripe\.test/.test(t.p.url()),
        "031: credit that covers the pack buys it without Checkout",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({
          pack: {
            ...pack,
            problem: "You already have the pack for Spring 2027. It is one per person per bootcamp.",
            paid_at: "2026-12-01T18:00:00Z",
          },
        }),
        "#account",
      );
      await t.p.locator("#membership").waitFor();
      ok(
        !(await t.p.locator("#bootcamp-pack").count()),
        "031: no pack card once they have this bootcamp's pack",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({
          pack: {
            ...pack,
            on_sale: false,
            bootcamp_scheduled: false,
            problem: "The bootcamp pack goes on sale when a bootcamp is scheduled.",
          },
        }),
        "#account",
      );
      await t.p.locator("#membership").waitFor();
      ok(
        !(await t.p.locator("#bootcamp-pack").count()),
        "pack: no pack card while no bootcamp is on the schedule",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({
          pack,
          checkoutStatuses: { "pack:cs_test_pack": { status: "confirmed" } },
        }),
        "#account",
        "?pack=cs_test_pack",
      );
      await t.p.getByText(/Your bootcamp pack is ready. Go book a session/).waitFor();
      ok(
        !/pack=cs_test_pack/.test(t.p.url()),
        "031: back from Checkout, the page confirms the exact purchase and tidies the address",
      );
      await done(t);
    }

    // 2e. 033: phone alerts. The browser's push support is stubbed: Playwright's Chromium has no push service.
    {
      const stubPush = (ua) => async (p) =>
        p.addInitScript((ua) => {
          const saved = { sub: null };
          window.__push = saved;
          if (ua) {
            Object.defineProperty(navigator, "userAgent", { get: () => ua });
            delete window.PushManager;
            return;
          }
          window.PushManager = function () {};
          window.Notification = {
            permission: "default",
            requestPermission: async () => (window.Notification.permission = "granted"),
          };
          let activate;
          const ready = new Promise((resolve) => {
            activate = resolve;
          });
          const pushManager = {
            getSubscription: async () => saved.sub,
            subscribe: async (o) => {
              if (!saved.active) throw new Error("No active service worker");
              return (saved.sub = {
                endpoint: "https://fcm.googleapis.com/fcm/send/test-device",
                key: o.applicationServerKey,
                toJSON() {
                  return {
                    endpoint: this.endpoint,
                    keys: { p256dh: "p256-test", auth: "auth-test" },
                  };
                },
                unsubscribe: async () => {
                  saved.sub = null;
                  return true;
                },
              });
            },
          };
          const reg = { pushManager };
          Object.defineProperty(navigator, "serviceWorker", {
            configurable: true,
            value: {
              register: async (u) => {
                saved.registered = u;
                setTimeout(() => {
                  saved.active = true;
                  activate(reg);
                }, 25);
                return reg;
              },
              getRegistration: async () => reg,
              ready,
            },
          });
        }, ua);
      t = await page(
        browser,
        base,
        fixtures({ vapid: "BPAJtestkey" }),
        "#account",
        "",
        stubPush(null),
      );
      await t.p.locator("#phone-alerts").waitFor();
      ok(
        !(await t.p.locator("#push_on").isChecked()) &&
          /a spot opens for you/.test(
            await t.p.locator("#phone-alerts").innerText(),
          ),
        "033: the Account page offers phone alerts, off at first",
      );
      await t.p.locator("#push_on").check();
      await t.p.getByText("Alerts are on for this device.").waitFor();
      ok(
        t.calls.some((c) =>
          c.type === "rpc" && c.name === "save_push_subscription" &&
          c.values.p_endpoint ===
            "https://fcm.googleapis.com/fcm/send/test-device" &&
          c.values.p_p256dh === "p256-test" && c.values.p_auth === "auth-test"
        ) && (await t.p.evaluate(() => window.__push.registered)) === "sw.js",
        "033: turning alerts on waits for the service worker to activate and saves this device",
      );
      await t.p.locator("#push_on").uncheck();
      await t.p.getByText("Alerts are off for this device.").waitFor();
      ok(
        t.calls.some((c) =>
          c.type === "rpc" && c.name === "remove_push_subscription" &&
          c.values.p_endpoint ===
            "https://fcm.googleapis.com/fcm/send/test-device"
        ) &&
          (await t.p.evaluate(() => window.__push.sub)) === null,
        "033: turning them off forgets this device",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({ vapid: "BPAJtestkey" }),
        "#account",
        "",
        stubPush(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
        ),
      );
      await t.p.locator("#phone-alerts").waitFor();
      ok(
        /add this site to your Home Screen/.test(
          await t.p.locator("#phone-alerts").innerText(),
        ) &&
          !(await t.p.locator("#push_on").count()),
        "033: on iPhone in Safari, it explains adding the site to the Home Screen first",
      );
      await done(t);
      t = await page(browser, base, fixtures({}), "#account");
      await t.p.locator("#membership").waitFor();
      ok(
        !(await t.p.locator("#phone-alerts").count()),
        "033: no alerts section until the club sets up its alert keys",
      );
      await done(t);
    }

    // 3. Membership covers it: confirmed with no checkout.
    t = await page(
      browser,
      base,
      fixtures({
        prices: {
          "p-member": { via: "membership", amount: 0, used: 3, allowance: 8 },
        },
        membership: {
          active: true,
          allowance: 8,
          used: 3,
          plan: "Monthly",
          status: "active",
          renews: new Date(Date.now() + 20 * 864e5).toISOString(),
          ends: false,
        },
      }),
    );
    await t.p.locator("#p-p-member").getByText("Membership · 5 left this month")
      .first().waitFor();
    await t.p.locator("#p-p-member").getByRole("button", {
      name: "Reserve a goalie spot",
    }).click();
    await t.p.getByText("You're in. Covered by your membership.").waitFor();
    ok(
      !(await t.p.evaluate(() => window.__CALLS.some((c) => c.name === "create-checkout"))),
      "membership signup confirms without Stripe",
    );
    await done(t);
    // 3b. All 8 used this month: the drop-in price, and the card says why (or it looks like the membership stopped).
    t = await page(
      browser,
      base,
      fixtures({
        prices: {
          "p-member": { via: "stripe", amount: 1500, used: 8, allowance: 8 },
        },
        membership: {
          active: true,
          allowance: 8,
          used: 8,
          plan: "Monthly",
          status: "active",
          renews: new Date(Date.now() + 20 * 864e5).toISOString(),
          ends: false,
        },
      }),
    );
    await t.p.locator("#p-p-member").getByText("$15 · all 8 used").first()
      .waitFor();
    ok(
      /practices for [A-Z][a-z]+ are used up/.test(
        await t.p.locator("#p-p-member").innerText(),
      ),
      "a member who used all 8 is told why they pay the drop-in price",
    );
    await done(t);

    // 4. $0 practice: confirmed with no checkout.
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-free": { via: "free", amount: 0 } },
        claims: {
          field: signup("s-free", null, {
            status: "confirmed",
            paid_via: "free",
            amount_cents: 0,
            hold_expires_at: null,
          }),
        },
      }),
    );
    await t.p.locator("#p-p-free").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.getByText("You're in.", { exact: true }).waitFor();
    ok(
      !(await t.p.evaluate(() => window.__CALLS.some((c) => c.name === "create-checkout"))),
      "free practice confirms without Stripe",
    );
    // "You're in!" on the card, with the ways to the calendar and the pool, until they leave the page (F44).
    const justIn = t.p.locator("#p-p-free .just-in");
    ok(
      /You're in!.*Field at .+, \w+day at \d+:\d\d [AP]M\./.test(await justIn.textContent()) &&
        await justIn.getByRole("link", { name: "Google Calendar" }).isVisible() &&
        !await t.p.locator("#p-p-free .cal").count(),
      'booking shows "You\'re in!" on the card, with Add to calendar',
    );
    ok(!await justIn.getByText("goalie").count(), "a field player isn't thanked for playing goalie");
    const [calendarFile] = await Promise.all([
      t.p.waitForEvent("download"),
      justIn.getByRole("button", { name: "Add to calendar" }).click(),
    ]);
    ok(/^sf-tsunami-.+\.ics$/.test(calendarFile.suggestedFilename()), "its Add to calendar gives the calendar file");
    const rolls = () =>
      justIn.evaluate((el) => [el, ...el.children].some((e) => getComputedStyle(e).animationName !== "none"));
    ok(await rolls() === !process.env.DEVICE, "its wave rolls in, and not with Reduce Motion on");
    await t.p.waitForTimeout(1500);
    await refreshVisible(t.p);
    ok(await justIn.isVisible() && !await rolls(), "a later redraw keeps the news without rolling the wave again");
    await t.p.evaluate(() => {
      location.hash = "#account";
    });
    await t.p.getByRole("heading", { name: "Your details" }).waitFor();
    await t.p.evaluate(() => {
      location.hash = "#practices";
    });
    await t.p.locator("#p-p-free .cal").waitFor();
    ok(!await justIn.count(), "coming back to the practices shows the ordinary card");
    await done(t);

    // 4b. "Same as last Tuesday?" (F46): three weeks running on one weekday, and the next is a tap and a confirm.
    const regular = (weeks, over = {}, mine = []) => {
      const base = fixtures(), next = base.tables.practices.find((p) => p.id === "p-member");
      const back = (iso, n) => new Date(Date.parse(iso) - n * 7 * 864e5).toISOString();
      const before = weeks.map((n) => ({
        ...next,
        id: "p-week" + n,
        starts_at: back(next.starts_at, n),
        ends_at: back(next.ends_at, n),
      }));
      const went = { status: "confirmed", paid_via: "stripe", hold_expires_at: null };
      return fixtures({
        tables: {
          practices: [...before, ...base.tables.practices],
          signups: [...weeks.map((n) => signup("s-week" + n, "p-week" + n, went)), ...mine],
        },
        ...over,
      });
    };
    t = await page(browser, base, regular([1, 2, 3]));
    const offered = t.p.locator(".need.again");
    await offered.waitFor();
    ok(
      /^Same as last \w+day\? Field at Martin Luther King Jr\. Pool, \w{3}, \w{3} \d+ at 6:45 PM\.Book it$/
        .test(await offered.textContent()),
      "a regular is offered the same practice as last week",
    );
    await done(t);
    t = await page(browser, base, regular([1, 2, 3]));
    const bookAgain = t.p.locator(".need.again").getByRole("button", { name: /^Book it/ });
    await bookAgain.click();
    const sure = t.p.getByRole("dialog", { name: /^Book \w+day\?$/ });
    ok(/\$15 · pay now\./.test(await sure.textContent()), "it says what it costs before booking");
    await sure.getByRole("button", { name: "Not now" }).click();
    ok(!t.calls.some((c) => c.name === "claim_spot"), "Not now books nothing");
    await bookAgain.click();
    await sure.getByRole("button", { name: "Book it" }).click();
    await t.p.waitForURL(/checkout\.stripe\.test/);
    ok(
      t.calls.some((c) => c.name === "claim_spot" && c.values.p_practice === "p-member" && c.values.p_role === "field"),
      "one tap and a confirm book it, through claim_spot like any other",
    );
    await done(t);
    for (
      const [why, data] of [
        ["after only two weeks", regular([1, 2])],
        ["after a week off", regular([1, 3])],
        [
          "for one they cancelled",
          regular([1, 2, 3], {}, [signup("s-off", "p-member", { status: "cancelled", hold_expires_at: null })]),
        ],
        ["for one they can't book", regular([1, 2, 3], { prices: { "p-member": { via: "blocked", problem: "No." } } })],
      ]
    ) {
      t = await page(browser, base, data);
      await t.p.locator("#p-p-member").waitFor();
      ok(!await t.p.locator(".need.again").count(), "no rebooking offer " + why);
      await done(t);
    }

    const quietLine = (x) => x.p.locator(".need.again");
    // 4c. Milestones and the season recap (F47): one quiet line, a picture with the player's own numbers, and a switch.
    const recap = { season: 2026, practices: 42, pool: "Martin Luther King Jr. Pool", pool_practices: 30, streak: 9 };
    const seasonOf = (over) => fixtures({ season: { on: true, milestone: null, recap: null, ...over } });
    t = await page(browser, base, seasonOf({ milestone: 10, recap: { ...recap, ready: true } }));
    const quiet = t.p.locator(".need.again");
    await quiet.waitFor();
    ok(
      await quiet.count() === 1 && await quiet.textContent() === "Your 10th practice this season. Nice work.",
      "a milestone is one quiet line, and the recap waits its turn",
    );
    await done(t);
    t = await page(browser, base, seasonOf({ recap: { ...recap, ready: true } }));
    await t.p.getByRole("button", { name: "See your 2026 season" }).click();
    const season = t.p.getByRole("dialog", { name: "Your 2026 season" });
    const picture = season.getByRole("img");
    await picture.waitFor();
    ok(
      await picture.getAttribute("aria-label") ===
        "My 2026 season: 42 (practices), Martin Luther King Jr. Pool (favorite pool, 30 times), " +
          "9 weeks in a row (longest streak)",
      "the season recap says what is in the picture, and names nobody",
    );
    const kept = t.p.waitForEvent("download");
    await season.getByRole("button", { name: "Save image" }).click();
    ok((await kept).suggestedFilename() === "tsunami-2026.png", "the picture can be saved where it can't be shared");
    await t.p.evaluate(() => {
      navigator.canShare = () => true;
      navigator.share = (what) => (window.__shared = what.files.map((f) => f.type + " " + f.name), Promise.resolve());
    });
    await season.getByRole("button", { name: "Close" }).click();
    ok(!await t.p.locator(".need.again").count(), "once opened, the recap leaves Practices");
    await t.p.evaluate(() => {
      location.hash = "account";
    });
    await t.p.locator("#season").getByRole("button", { name: "See your season" }).click();
    await season.getByRole("button", { name: "Share image" }).click();
    ok(
      await t.p.evaluate(() => window.__shared.join()) === "image/png tsunami-2026.png",
      "...stays on Account, and opens the phone's share sheet",
    );
    await done(t);
    t = await page(browser, base, seasonOf({ recap: { ...recap, practices: 1, ready: false } }), "#account");
    const matching = t.p.locator("#season_match_on");
    ok(await matching.isChecked(), "practice matching starts on by default (opt-out)");
    await matching.uncheck();
    await t.p.waitForFunction(() =>
      window.__CALLS.some((c) => c.name === "set_my_season_match" && c.values.p_on === false)
    );
    await t.p.locator("#season_on").click();
    await t.p.waitForFunction(() => !document.querySelector("#season_on").checked);
    ok(
      t.calls.some((c) => c.name === "set_my_season_notes" && c.values.p_on === false) &&
        await t.p.locator("#season button").count() === 0,
      "milestones and the recap can be turned off on Account",
    );
    await done(t);
    for (
      const [why, over] of [["before December 15", { ready: false }], ["after two practices", {
        practices: 2,
        ready: true,
      }]]
    ) {
      t = await page(browser, base, seasonOf({ recap: { ...recap, ...over } }));
      await t.p.locator("#p-p-member").waitFor();
      ok(!await t.p.locator(".need.again").count(), "no season recap on Practices " + why);
      await done(t);
    }

    // 4d. "We have a game" and goalie love: 15 signed up in any mix, for people going to a practice only.
    const going = (id, extra) => signup("s-game", id, { status: "confirmed", hold_expires_at: null, ...extra });
    const signedUp = (field, goalies, mine = [going("p-member")], over = {}) => {
      const f = fixtures();
      Object.assign(f.tables.practices.find((x) => x.id === "p-member"), over);
      f.tables.signups = mine;
      f.tables.practice_signup_counts = [
        { practice_id: "p-member", field_taken: field, goalie_taken: goalies, field_waitlist: 0, goalie_waitlist: 0 },
      ];
      return f;
    };
    t = await page(browser, base, signedUp(14, 1));
    const game = t.p.locator("#p-p-member .game");
    await game.waitFor();
    ok(
      await game.textContent() === "We have enough for a full scrimmage15 signed up so far.",
      "15 signed up, with one goalie: everyone going sees there are enough for a full scrimmage",
    );
    await done(t);
    for (
      const [why, data] of [
        ["with 14 signed up", signedUp(12, 2)],
        ["to someone who isn't going", signedUp(12, 3, [])],
        ["at a bootcamp", signedUp(12, 3, undefined, { kind: "bootcamp" })],
        ["at an event", signedUp(12, 3, undefined, { kind: "event" })],
      ]
    ) {
      t = await page(browser, base, data);
      await t.p.locator("#p-p-member .spot").waitFor();
      ok(!await t.p.locator(".game").count(), "no game is promised " + why);
      await done(t);
    }
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-free": { via: "free", amount: 0 } },
        claims: {
          goalie: going(null, { id: "s-goal", role: "goalie", paid_via: "free", amount_cents: 0 }),
        },
      }),
    );
    await t.p.locator("#p-p-free").getByRole("button", { name: "Reserve a goalie spot" }).click();
    ok(
      await t.p.locator("#p-p-free .just-in").getByText("Thank you for playing goalie. We can't play without you.")
        .waitFor().then(() => true),
      "a goalie who signs up gets a thank-you of their own",
    );
    await done(t);

    // 4e. Welcome back: booking again after a long break, then a quiet line until they've been.
    const away = (over) =>
      fixtures({ season: { on: true, milestone: null, recap: { ...recap, ready: true }, back: true }, ...over });
    t = await page(
      browser,
      base,
      away({
        prices: { "p-free": { via: "free", amount: 0 } },
        claims: { field: going(null, { id: "s-back", paid_via: "free", amount_cents: 0 }) },
      }),
    );
    await t.p.locator("#p-p-free").waitFor();
    ok(
      !await t.p.getByText("Welcome back!").count(),
      "someone who has been away sees nothing about it until they book",
    );
    await t.p.locator("#p-p-free").getByRole("button", { name: "Reserve a field spot" }).click();
    const hello = "Welcome back! It's good to have you in the water again.";
    await t.p.locator("#p-p-free .just-in").getByText(hello).waitFor();
    ok(await t.p.getByText("Welcome back!").count() === 1, "booking again after a break says welcome back, once");
    await done(t);
    const returning = away();
    returning.tables.signups = [going("p-member")];
    t = await page(browser, base, returning);
    await quietLine(t).waitFor();
    ok(
      await quietLine(t).count() === 1 && await quietLine(t).textContent() === hello,
      "until they've been, one quiet line says it, and the recap waits its turn",
    );
    await done(t);

    // 5. Full list: joining the waitlist; database errors are shown as written.
    t = await page(
      browser,
      base,
      fixtures({
        claims: {
          field: signup("s-w", null, {
            status: "waitlist",
            hold_expires_at: null,
            amount_cents: 0,
          }),
          goalie: {
            error: "Accept the code of conduct on your Account page first.",
          },
        },
      }),
    );
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    await t.p.getByText(/You're on the field waitlist/).waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText(
        "You are #1 on the field waitlist",
      ).isVisible(),
      "waitlist place shown on the card",
    );
    ok(
      /your membership, Complimentary or a credit covers it/.test(
        await t.p.locator("#p-p-open").innerText(),
      ),
      "the waitlist rules name Complimentary",
    );
    await t.p.locator("#p-p-member").getByRole("button", {
      name: "Reserve a goalie spot",
    }).click();
    await t.p.locator(".fault").getByText(
      "Accept the code of conduct on your Account page first.",
    ).waitFor();
    ok(true, "database error messages are shown to the player as written");
    // F27: the error is on that practice's card, survives a redraw, and goes when dismissed.
    const refused = t.p.locator("#p-p-member .fault");
    ok(
      await refused.count() === 1 && await t.p.locator(".fault").count() === 1,
      "a refused booking says so on its card",
    );
    const callsBefore = await t.p.evaluate(() => window.__CALLS.length);
    await t.p.evaluate(() => dispatchEvent(new Event("online")));
    await t.p.waitForFunction((n) => window.__CALLS.length > n, callsBefore);
    await t.p.waitForTimeout(400);
    ok(await refused.isVisible(), "an error on a card is still there after the page loads again");
    await refused.getByRole("button", { name: "Dismiss" }).click();
    ok(await t.p.locator(".fault").count() === 0, "an error on a card can be dismissed");
    await done(t);

    // F27: sign-in errors sit under the field, and the next try clears them.
    t = await page(browser, base, fixtures({ session: null }));
    const signIn = t.p.getByRole("button", { name: "Sign in", exact: true });
    const describedBy = (label) =>
      t.p.getByLabel(label, { exact: true }).evaluate((el) => {
        const text = document.getElementById(el.getAttribute("aria-describedby"));
        return el.getAttribute("aria-invalid") === "true" && text?.classList.contains("fault") ? text.innerText : "";
      });
    await signIn.click();
    await t.p.locator(".fault").waitFor();
    await t.p.waitForTimeout(400);
    ok(/Enter your email/.test(await describedBy("Email")), "sign-in: a missing email is said under Email, and stays");
    await t.p.getByLabel("Email", { exact: true }).fill("pat@example.test");
    await signIn.click();
    await t.p.waitForTimeout(400);
    ok(
      /Enter your password/.test(await describedBy("Password")) && await describedBy("Email") === "" &&
        await t.p.locator(".fault").count() === 1,
      "sign-in: the next try moves the error to the field that is still missing",
    );
    // In a dialog: under the field, tied to it, and the cursor goes there.
    await t.p.getByRole("button", { name: "Report a problem" }).click();
    await t.p.getByRole("button", { name: "Send", exact: true }).click();
    const box = t.p.locator("#modal textarea");
    ok(
      await box.getAttribute("aria-invalid") === "true" &&
        await box.evaluate((el) =>
          document.activeElement === el &&
          document.getElementById(el.getAttribute("aria-describedby")).matches('.fault[role="alert"]') &&
          el.closest("label").nextElementSibling.matches(".fault")
        ),
      "an error in a dialog is under its field, announced, and tied to it",
    );
    await t.p.getByRole("button", { name: "Cancel", exact: true }).click();
    await done(t);

    // 6. Waitlist promotion: "A spot opened, pay to claim it" banner with Pay.
    const promoted = () =>
      fixtures({
        tables: {
          signups: [
            signup("s-promo", "p-open", {
              promoted_at: new Date().toISOString(),
              hold_expires_at: new Date(Date.now() + 2 * HOUR).toISOString(),
            }),
          ],
        },
      });
    t = await page(
      browser,
      base,
      promoted(),
    );
    await t.p.getByText("A spot opened, pay to claim it.").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("A spot opened for you")
        .isVisible(),
      "card also shows the opened spot",
    );
    // The waitlist win reads as good news, with how long they have (F45).
    const offer = t.p.locator("#p-p-open .pay");
    ok(
      /It's your turn!.*Your field spot is held until .+\. Pay before then to keep it\./.test(
        await offer.textContent(),
      ) &&
        await offer.locator(".wave").count() === 1,
      "an opened spot says it's their turn, and until when it's held",
    );
    await done(t);
    t = await page(browser, base, promoted());
    await t.p.locator(".need").getByRole("button", { name: "Pay $15" })
      .click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-promo/);
    ok(true, "Pay on the banner opens Checkout for the promoted signup");
    await done(t);

    // 7. Back from Stripe: "Confirming payment…" until the webhook has confirmed it.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          signups: [
            signup("s-pay", "p-open", { stripe_session_id: "cs-delayed" }),
          ],
        },
        holdRpc: "checkout_status",
        flip: {
          table: "signups",
          id: "s-pay",
          checkout: "cs-delayed",
          afterReads: 2,
          set: {
            status: "confirmed",
            paid_via: "stripe",
            stripe_payment_intent: "pi_1",
            hold_expires_at: null,
          },
        },
      }),
      "",
      "?paid=cs-delayed",
    );
    await t.p.getByText("Confirming payment…").waitFor();
    await t.p.locator("#p-p-open").getByText(
      "Waiting for Stripe to confirm this spot’s payment.",
    ).waitFor();
    ok(
      !(await t.p.getByRole("button", { name: "Pay $15", exact: true })
        .count()),
      "the payment banner and practice card offer no second Pay action while Stripe confirmation is delayed",
    );
    ok(
      /Confirming…/.test(await t.p.locator("#p-p-open .head .chip").textContent()),
      "the practice doesn't ask them to pay again either",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = null;
      window.__releaseRpc("checkout_status");
    });
    await t.p.getByText("You're in! See you at the pool.").waitFor({
      timeout: 15000,
    });
    ok(
      !t.p.url().includes("paid="),
      "removes ?paid from the address after confirming",
    );
    ok(
      await t.p.locator("#p-p-open .just-in").getByRole("heading", { name: "You're in!" }).waitFor().then(() => true),
      'back from Stripe, the practice says "You\'re in!"',
    );
    await done(t);

    for (
      const [status, message] of [
        [
          "failed",
          "Your membership payment didn't go through. Try again from your Account page.",
        ],
        [
          "refunded",
          "We refunded your membership payment. Your Account page has the details.",
        ],
      ]
    ) {
      t = await page(
        browser,
        base,
        fixtures({
          checkoutStatuses: { [`membership:cs-${status}`]: { status } },
        }),
        "",
        `?member=cs-${status}`,
      );
      await t.p.getByText(message).waitFor();
      ok(
        !t.p.url().includes("member="),
        `terminal membership Checkout status (${status}) is reported instead of left pending`,
      );
      await done(t);
    }

    const activeMembership = {
      ...fixtures().membership,
      active: true,
      plan: "Monthly",
      status: "active",
    };
    t = await page(
      browser,
      base,
      fixtures({
        membership: activeMembership,
        checkoutStatuses: {
          "membership:cs_test_refund_failed": { status: "refund_failed" },
        },
      }),
      "#account",
      "?member=cs_test_refund_failed",
    );
    await t.p.getByText(
      "We took your payment but the refund didn't go through. Email secretary@tsunamipolo.org before you pay again.",
    )
      .waitFor();
    ok(
      !t.p.url().includes("member=") &&
        !(await t.p.getByText("Your membership is on. Welcome! Go book a practice.").count()),
      "the returned membership checkout's refund failure takes precedence over an older active membership",
    );
    await done(t);
    for (const marker of ["member=1", "pack=paid"]) {
      t = await page(
        browser,
        base,
        fixtures({ membership: activeMembership }),
        "#account",
        "?" + marker,
      );
      await t.p.getByText(
        "That link is too old to confirm a payment. Your Account page shows what you've paid.",
      )
        .waitFor();
      ok(
        !t.p.url().includes(marker) &&
          !t.calls.some((c) => c.name === "checkout_status"),
        "the legacy " + marker +
          " return is cleared without confirming an unrelated purchase",
      );
      await done(t);
    }
    const confirmingDebt = {
      signup_id: "old-owed",
      stripe_session_id: "cs_test_owed_delay",
      amount: 1500,
      label: "an earlier practice",
    };
    t = await page(
      browser,
      base,
      fixtures({
        owed: [confirmingDebt],
        holdRpc: "checkout_status",
        checkoutStatuses: {
          "practice:cs_test_owed_delay": { status: "confirmed", owed: true },
        },
        tables: { signups: [signup("s-held-with-debt", "p-open")] },
      }),
      "",
      "?paid=cs_test_owed_delay",
    );
    await t.p.getByText("Confirming payment…").waitFor();
    ok(
      !(await t.p.getByRole("button", { name: "Pay $15", exact: true })
        .count()),
      "an owed Checkout outside the current practice list hides the Pay action while confirming",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = null;
      window.__releaseRpc("checkout_status");
    });
    await t.p.getByText("Got it, thank you! That one's paid.").waitFor();
    await done(t);

    // 8. Membership panel: plans for sale, then an active membership with its allowance.
    t = await page(browser, base, fixtures(), "#account");
    await t.p.locator("#membership").getByText("Quarterly").waitFor();
    const panel = await t.p.locator("#membership").innerText();
    ok(
      /Monthly[\s\S]*\$60[\s\S]*Quarterly[\s\S]*\$165[\s\S]*Annual[\s\S]*\$600/i
        .test(panel),
      "annual, quarterly and monthly plans listed with prices",
    );
    ok(
      /8 practices a month/.test(panel) &&
        /Annual[\s\S]*one payment · 365 days/i.test(panel),
      "panel says 8 practices a month; the annual plan is one payment" +
        (process.env.DEBUG ? JSON.stringify(panel) : ""),
    );
    ok(!/Complimentary/.test(panel), "the Complimentary plan is not for sale");
    await t.p.locator("#membership").getByRole("button", { name: "Join" }).nth(
      1,
    ).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/plan-q/);
    ok(true, "Join opens membership Checkout for that plan");
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        membership: {
          active: true,
          allowance: 8,
          used: 3,
          plan: "Quarterly",
          billing: "subscription",
          source: "stripe",
          stripe: true,
          status: "active",
          renews: "2027-03-01T00:00:00Z",
          ends: false,
          credits: [],
        },
      }),
      "#account",
    );
    await t.p.getByText("3 of 8 practices used this month").waitFor();
    ok(
      await t.p.getByRole("button", { name: "Manage billing" }).isVisible(),
      "active member sees allowance and Manage billing",
    );
    ok(
      !(await t.p.locator("#membership").getByRole("button", { name: "Renew" })
        .count()),
      "a self-renewing membership offers no Renew",
    );
    ok(
      !(await t.p.getByLabel("Phone", { exact: true }).count()) &&
        /USA Water Polo/.test(await t.p.locator("#details").innerText()),
      "confirmed details show as a short summary, not the whole form",
    );
    await t.p.locator("#details").getByRole("button", {
      name: "Edit my details",
    }).click();
    await t.p.getByLabel("Phone", { exact: true }).fill("415-555-0100");
    await t.p.getByRole("button", { name: "Save and confirm" }).click();
    await t.p.getByText("Thanks, you're all set. Go pick a practice.").waitFor();
    await t.p.locator("#details").getByRole("button", {
      name: "Edit my details",
    }).waitFor();
    ok(true, "after saving, the details go back to the summary");
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "confirm_my_profile") &&
        (await t.p.evaluate(() => window.__FIXTURES.saved.phone)) ===
          "415-555-0100",
      "details save through confirm_my_profile",
    );
    await done(t);

    // 9. Cancel a paid spot in time: the Edge Function refunds; the page says so.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          signups: [
            signup("s-paid", "p-open", {
              status: "confirmed",
              paid_via: "stripe",
              stripe_payment_intent: "pi_9",
              hold_expires_at: null,
            }),
          ],
        },
      }),
    );
    // Add to calendar: an .ics file for Apple and Outlook, and a Google Calendar link, both in UTC.
    const icsDl = t.p.waitForEvent("download");
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Apple or Outlook",
    }).click();
    const icsFile = await icsDl;
    const ics = fs.readFileSync(await icsFile.path(), "utf8");
    const startUtc = new Date(pacificIso(2, 18, 45)).toISOString().replace(
      /[-:]/g,
      "",
    ).replace(/\.\d{3}/, "");
    const lines = ics.split("\r\n");
    ok(
      ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") &&
        ics.endsWith("END:VCALENDAR\r\n") && lines.every((l) => Buffer.byteLength(l) <= 75) &&
        ics.includes("DTSTART:" + startUtc) &&
        ics.includes("UID:s-paid@127.0.0.1") &&
        ics.replace(/\r\n /g, "").includes(
          "LOCATION:Martin Luther King Jr. Pool\\, 5701 3rd St\\, San Francisco\\, CA 94124",
        ) &&
        ics.replace(/\r\n /g, "").includes(
          "SUMMARY:SF Tsunami practice · Martin Luther King Jr. Pool",
        ) &&
        ics.replace(/\r\n /g, "").includes(
          "You're signed up as a field player. To cancel or switch\\, open http://127.0.0.1",
        ) &&
        /\.ics$/.test(icsFile.suggestedFilename()),
      "Add to calendar downloads a valid .ics event (UTC times, escaped text, folded lines) for the spot",
    );
    const gcal = new URL(
      await t.p.locator("#p-p-open").getByRole("link", { name: "Google" })
        .getAttribute("href"),
    );
    ok(
      gcal.host === "calendar.google.com" &&
        gcal.searchParams.get("dates").startsWith(startUtc + "/") &&
        gcal.searchParams.get("location").startsWith(
          "Martin Luther King Jr. Pool, 5701 3rd St",
        ),
      "...and a Google Calendar link for the same event",
    );
    const before = t.calls.filter((c) => c.type === "table" && c.table === "practices").length;
    await t.p.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await t.p.waitForTimeout(300);
    ok(
      t.calls.filter((c) => c.type === "table" && c.table === "practices")
        .length > before,
      "coming back to the page (e.g. from Stripe in the home-screen app) reloads it straight away",
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
      .click();
    ok(
      await t.p.getByText("Your $15 is refunded to your card.").isVisible(),
      "cancel dialog explains the refund before cancelling",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
      .click();
    await t.p.getByText("Spot canceled. Your refund is on its way.").waitFor();
    ok(
      t.calls.some((c) =>
        c.type === "function" && c.name === "cancel-signup" &&
        c.body.signup_id === "s-paid"
      ),
      "cancel goes through the cancel-signup Edge Function",
    );
    await done(t);

    t = await page(
      browser,
      base,
      fixtures({
        cancellationQuoteError: "offline",
        tables: {
          signups: [
            signup("s-quote-error", "p-open", {
              status: "confirmed",
              paid_via: "stripe",
              hold_expires_at: null,
            }),
          ],
        },
      }),
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
      .click();
    const unquoted = t.p.getByRole("dialog");
    await unquoted.getByText(/The refund amount is unavailable/).waitFor();
    ok(
      !t.calls.some((c) => c.type === "function" && c.name === "cancel-signup"),
      "a failed quote offers cancellation without promising a refund or cancelling before confirmation",
    );
    await unquoted.getByRole("button", { name: "Cancel spot" }).click();
    await t.p.getByText("Spot canceled. Your refund is on its way.").waitFor();
    ok(
      t.calls.some((c) =>
        c.type === "function" && c.name === "cancel-signup" &&
        c.body.signup_id === "s-quote-error" && !Object.hasOwn(c.body, "quote")
      ),
      "an explicitly confirmed unquoted cancellation delegates the refund calculation to the server",
    );
    await done(t);

    // An answer lost on the way back (the cancel may have gone through): say so plainly, and reload the page.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          signups: [
            signup("s-lost", "p-open", {
              status: "confirmed",
              paid_via: "stripe",
              hold_expires_at: null,
            }),
          ],
        },
        functions: { "cancel-signup": { lost: true } },
      }),
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
      .click();
    const lostSignups = t.calls.filter((c) => c.type === "table" && c.table === "signups").length;
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
      .click();
    await t.p.getByText(
      "We couldn't confirm that went through. The page has been refreshed, so check it before trying again.",
    ).waitFor();
    await t.p.waitForTimeout(300);
    ok(
      !(await t.p.getByText("Something went wrong. Try again.").count()) &&
        t.calls.filter((c) => c.type === "table" && c.table === "signups")
            .length > lostSignups,
      "a lost answer from a function says it may have gone through (not 'try again') and reloads the page",
    );
    await done(t);

    t = await page(
      browser,
      base,
      fixtures({
        rpcErrors: {
          my_owed: "offline",
          my_prices: "offline",
          practice_card_summaries: "offline",
        },
      }),
    );
    await t.p.getByText(
      "Couldn't load outstanding payments, prices, availability.",
    ).waitFor();
    const unavailableCard = t.p.locator("#p-p-open");
    ok(
      !await unavailableCard.getByRole("button", {
        name: /Reserve|Join the .* waitlist/,
      }).count() &&
        await unavailableCard.getByText("Count unavailable").isVisible(),
      "a partial booking load never presents roster fallbacks as availability or gives an unpriced booking action",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.rpcErrors = {};
      window.__FIXTURES.readErrors = {};
    });
    await t.p.getByRole("button", { name: "Reload booking details" }).click();
    await unavailableCard.getByRole("button", { name: "Reserve a field spot" })
      .waitFor();
    ok(
      !await t.p.getByText(
        "Couldn't load outstanding payments, prices, availability.",
      ).count(),
      "a successful retry restores availability, prices and booking actions",
    );
    await done(t);

    // 10. Coach tools: four tabs; the Practices tab adds a practice.
    const coachFixtures = (over = {}) => {
      const fx = fixtures(over);
      fx.tables.profiles[0].role = "admin";
      fx.tables.profiles.push({
        id: OTHER,
        email: "alex@example.test",
        first_name: "Alex",
        last_name: "Park",
        phone: "415-555-0199",
        usaw_number: "123456",
        usaw_expires: "2027-06-30",
        birthday: null,
        emergency_name: "Sam Park",
        emergency_relationship: "spouse",
        emergency_phone: "415-555-0111",
        code_of_conduct_at: null,
        role: "player",
        stripe_customer_id: null,
        created_at: "2026-02-01T00:00:00Z",
      });
      fx.tables.signups = [
        signup("s-c1", "p-open", {
          user_id: OTHER,
          status: "confirmed",
          paid_via: "stripe",
          stripe_payment_intent: "pi_x",
        }),
        signup("s-c2", "p-open", { user_id: "u-pay", status: "pending" }),
        signup("s-c3", "p-open", {
          user_id: "u-wait",
          status: "waitlist",
          hold_expires_at: null,
        }),
        ...(over.coachSignups || []),
      ];
      return fx;
    };
    const scheduled = [
      practice("p-open", 2),
      practice("p-past", -4),
      practice("p-cancelled-upcoming", 3, {
        title: "Holiday practice",
        cancelled: true,
      }),
      practice("p-cancelled-past", -1, { cancelled: true }),
    ];
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          practices: scheduled,
          signups: scheduled.map((p) =>
            signup("s-" + p.id, p.id, {
              status: "confirmed",
              paid_via: "membership",
            })
          ),
        },
      }),
    );
    await t.p.locator("#p-p-open").waitFor();
    for (const tab of ["All", "Mine"]) {
      await t.p.getByRole("tab", { name: tab, exact: true }).click();
      ok(
        await t.p.locator("#p-p-open").isVisible() &&
          await t.p.locator("#p-p-past").isVisible() &&
          !(await t.p.locator("#p-p-cancelled-upcoming, #p-p-cancelled-past")
            .count()),
        `the player's ${tab} tab shows scheduled practices and hides upcoming and past cancellations`,
      );
    }
    await done(t);

    t = await page(
      browser,
      base,
      coachFixtures({ tables: { practices: scheduled } }),
      "#coach",
    );
    const cancelledRow = t.p.locator(".li").filter({
      hasText: "Holiday practice",
    });
    await cancelledRow.waitFor();
    ok(
      await cancelledRow.getByText(/canceled/).isVisible(),
      "Coach tools still lists cancelled practices",
    );
    await cancelledRow.getByRole("link", { name: "Roster" }).click();
    const reopen = t.p.locator("#p-p-cancelled-upcoming").getByRole("button", {
      name: "Reopen",
    });
    await reopen.waitFor();
    await reopen.click();
    await t.p.getByText("Reopened. Signups stay canceled.").waitFor();
    ok(
      !(await t.p.evaluate(() =>
        window.__FIXTURES.tables.practices.find((p) => p.id === "p-cancelled-upcoming").cancelled
      )),
      "reopening a cancelled practice from its roster saves the change",
    );
    await done(t);

    // Refunds that have not gone through, from the database's own list (including ones for practices long past).
    t = await page(
      browser,
      base,
      coachFixtures({
        refundsDue: [{
          signup_id: "s-owed",
          player: "Alex Park",
          amount_cents: 1500,
          failed: true,
          payment_intent: "pi_owed",
          starts_at: "2026-10-06T01:45:00Z",
          title: "MLK Pool",
        }, {
          signup_id: "s-new",
          player: "Sam Lee",
          amount_cents: 750,
          failed: false,
          payment_intent: "pi_new",
          starts_at: "2026-10-06T01:45:00Z",
          title: "MLK Pool",
        }, {
          signup_id: "s-pending",
          player: "Blair Chen",
          amount_cents: 500,
          failed: false,
          pending: true,
          payment_intent: "pi_pending",
          starts_at: "2026-10-06T01:45:00Z",
          title: "MLK Pool",
        }],
        functions: { "send-refunds": { done: 1, failed: 1, pending: 1 } },
      }),
      "#coach/members",
    );
    await t.p.getByRole("heading", { name: "Members", exact: true }).waitFor();
    const refundReads = () => t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "coach_refunds_due").length);
    ok(
      await refundReads() === 0,
      "the Members tab does not request the Coach Practices refund queue",
    );
    await openCoach(t.p, "Practices");
    await t.p.getByRole("heading", { name: "Needs attention" }).waitFor();
    ok(
      await refundReads() === 1,
      "the Coach Practices tab requests its refund queue on entry",
    );
    const refundRow = t.p.locator(".li").filter({ hasText: "Alex Park" });
    await refundRow.waitFor({ timeout: 5000 }).catch(() => {});
    const refundRows = (await t.p.locator(".li").filter({ hasText: /Refund / }).allInnerTexts())
      .map((x) => x.replace(/\s+/g, " ")).join(" | ");
    ok(
      /Alex Park Refund failed · \$15 · Oct 5 MLK Pool/.test(refundRows) &&
        /Sam Lee Refund not sent yet · \$7\.50 · Oct 5 MLK Pool/.test(
          refundRows,
        ),
      "Needs attention lists each refund that has not gone through: " +
        refundRows,
    );
    ok(
      /Blair Chen Refund pending at Stripe · \$5 · Oct 5 MLK Pool/.test(
        refundRows,
      ),
      "Needs attention distinguishes a pending Stripe refund from a refund that has not been sent",
    );
    ok(
      await refundRow.getByRole("link", { name: "See in Stripe" }).getAttribute(
        "href",
      ) ===
        "https://dashboard.stripe.com/test/payments/pi_owed",
      "Coach Practices links the outstanding refund to the Stripe test dashboard",
    );
    const sendNow = t.p.getByRole("button", { name: "Send refunds now" });
    if (await sendNow.count()) await sendNow.click();
    const refundToast = t.p.getByText(
      "1 refund sent. 1 awaiting Stripe. 1 didn't go through; it will be tried again.",
    );
    await refundToast.waitFor({ timeout: 5000 }).catch(() => {});
    ok(
      t.calls.some((c) => c.type === "function" && c.name === "send-refunds") &&
        await refundToast.isVisible(),
      "an admin can send them again and sees pending refunds counted separately",
    );
    await done(t);

    const booked = coachFixtures();
    booked.tables.practices.find((p) => p.id === "p-open").fee_cents = 1700;
    t = await page(browser, base, booked, "#coach");
    await t.p.getByRole("heading", { name: "Needs attention" }).waitFor();
    const nav = t.p.getByRole("navigation", { name: "Coach tools" });
    await t.p.setViewportSize({ width: 375, height: 667 });
    ok(
      await nav.evaluate((el) =>
        el.children.length === 4 && el.offsetHeight < 60 &&
        new Set([...el.children].map((x) => Math.round(x.getBoundingClientRect().top))).size === 1
      ),
      "coach navigation is four groups in one row on a 375-pixel phone",
    );
    const sections = async (group) => {
      await nav.getByText(group, { exact: true }).click();
      return (await nav.locator("details[open] a").allInnerTexts()).join(", ");
    };
    ok(
      await sections("People") === "Members, USA Water Polo, TeamUp, Club records" &&
        await sections("Money") === "Payments, Reports",
      "a group's other sections open in a list, one list at a time",
    );
    await t.p.keyboard.press("Escape");
    ok(!(await nav.locator("details[open]").count()), "Escape closes the list");
    ok(
      await t.p.getByRole("heading", { name: "Practices and events" })
        .isVisible(),
      "Practices tab lists practices and events",
    );
    const openRow = (await t.p.locator(".li").filter({ hasText: "1 player" }).first()
      .innerText()).replace(/\s+/g, " ");
    ok(
      /1 player · 1 paying · 1 waiting/.test(openRow),
      "the coaches' list counts players, those paying and those waiting: " +
        openRow,
    );
    await t.p.getByRole("button", { name: "Add practice" }).click();
    await t.p.locator("#p_date").fill(
      new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10),
    );
    await t.p.getByRole("button", { name: "Add practice" }).last().click();
    await t.p.getByText("Practice added.").waitFor();
    let added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
    ok(
      added.kind === "practice" && added.fee_cents === 1500 &&
        added.late_refund_pct === 50 &&
        Date.parse(added.starts_at) - Date.parse(added.full_refund_by) ===
          24 * 36e5 &&
        Date.parse(added.starts_at) - Date.parse(added.cancel_by) === 3 * 36e5,
      "new practice gets the drop-in price, full refund until 24 h, 50% until 3 h",
    );
    ok(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .format(new Date(added.starts_at)) === "18:45",
      "the editor saves Pacific time even in a browser in another time zone",
    );
    await t.p.locator(".li").filter({
      hasText: "1 player · 1 paying · 1 waiting",
    }).getByRole("button", {
      name: "Edit",
    }).click();
    const editor = t.p.getByRole("dialog", { name: "Edit practice" });
    ok(
      await editor.getByLabel("Price ($, 0 = free)").isDisabled() &&
        await editor.getByLabel("Refund between those two (%)").isDisabled(),
      "the editor still locks price and refunds when bookings exist",
    );
    await editor.getByLabel("Coach note").fill("Use the side entrance");
    await editor.getByRole("button", { name: "Save changes" }).click();
    await t.p.getByText("Saved.", { exact: true }).waitFor();
    const edited = await t.p.evaluate(() => window.__FIXTURES.tables.practices.find((p) => p.id === "p-open"));
    ok(
      edited.note === "Use the side entrance" && edited.fee_cents === 1700,
      "a booked practice can save its note while preserving its price",
    );
    await done(t);

    const initial = practice("p-schedule", 12);
    const proposed = {
      title: initial.title,
      starts_at: initial.starts_at,
      ends_at: initial.ends_at,
      field_cap: 28,
      goalie_cap: 4,
      existing: false,
      problem: null,
    };
    const scheduleEdit = {
      rows: [{
        ...proposed,
        old_title: proposed.title,
        old_start: initial.starts_at,
        old_end: initial.ends_at,
        old_field_cap: 28,
        old_goalie_cap: 4,
        field_cap: 24,
        field_taken: 3,
        goalie_taken: 1,
      }],
      token: "edit-token",
      ready: true,
    };
    t = await page(
      browser,
      base,
      coachFixtures({
        scheduleEdit,
        scheduleAdd: { rows: [proposed], token: "add-token", ready: true },
      }),
      "#coach",
    );
    await t.p.getByRole("button", { name: "Bulk edit practices" }).click();
    let scheduler = t.p.getByRole("dialog", { name: "Bulk edit practices" });
    await scheduler.getByRole("checkbox", { name: "Thursday" }).check();
    await scheduler.getByLabel("Field spots").fill("24");
    await scheduler.getByRole("button", { name: "Preview" }).click();
    await scheduler.getByText("3 field / 1 goalie spots booked or held")
      .waitFor();
    ok(
      await scheduler.getByText("Existing bookings stay with their practices.")
        .isVisible(),
      "bulk preview shows the bookings affected",
    );
    await scheduler.getByLabel("Field spots").fill("25");
    ok(
      await scheduler.getByRole("button", { name: "Update 1 practice" })
        .count() === 0,
      "changing the form invalidates the preview",
    );
    await scheduler.getByLabel("Field spots").fill("24");
    await scheduler.getByRole("button", { name: "Preview" }).click();
    await scheduler.getByRole("button", { name: "Update 1 practice" }).click();
    await t.p.getByText("1 practice updated.").waitFor();
    ok(
      t.calls.some((c) =>
        c.name === "coach_edit_practices" &&
        c.values.p_token === "edit-token" &&
        c.values.p_weekdays[0] === 4 && c.values.p_field_cap === 24
      ),
      "bulk save sends the reviewed date filters and changes",
    );

    const scheduleToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      dateStyle: "short",
    })
      .format(new Date());
    const permitEnd = new Date(Date.now() + 35 * 864e5).toISOString().slice(
      0,
      10,
    );
    await t.p.getByRole("button", { name: "Add multiple practices" }).click();
    scheduler = t.p.getByRole("dialog", { name: "Add multiple practices" });
    await scheduler.getByLabel("Pool permit end date").fill(permitEnd);
    await scheduler.getByRole("checkbox", { name: "Tuesday" }).check();
    await scheduler.getByRole("checkbox", { name: "Thursday" }).check();
    await scheduler.getByRole("button", { name: "Preview" }).click();
    await scheduler.getByRole("button", { name: "Add 1 practice", exact: true })
      .click();
    await t.p.getByText("1 practice added.").waitFor();
    ok(
      t.calls.some((c) =>
        c.name === "coach_add_practices" && c.values.p_token === "add-token" &&
        c.values.p_from === scheduleToday && c.values.p_through === permitEnd &&
        c.values.p_weekdays.join() === "2,4" &&
        c.values.p_dates === null
      ),
      "weekly scheduling uses the selected weekdays and permit end date",
    );

    await t.p.getByRole("button", { name: "Add multiple practices" }).click();
    await scheduler.getByLabel("Choose dates").selectOption("calendar");
    await scheduler.getByRole("button", { name: "Next month" }).click();
    const saturday = scheduler.getByRole("button", { name: /^Saturday,/ })
      .first();
    await saturday.click();
    ok(
      await saturday.getAttribute("aria-pressed") === "true",
      "the calendar indicates which dates are selected",
    );
    await scheduler.getByRole("button", { name: "Next month" }).click();
    await scheduler.getByRole("button", { name: /^Monday,/ }).first().click();
    ok(
      await scheduler.getByText("2 dates selected").isVisible(),
      "calendar keeps selections across months and supports any weekday",
    );
    await scheduler.getByRole("button", { name: "Preview" }).click();
    await scheduler.getByRole("heading", { name: "1 practice to add" })
      .waitFor();
    ok(
      !await scheduler.getByLabel("Pool permit end date").isVisible(),
      "picked dates do not require a permit end date",
    );
    const calendarRequest = t.calls.find((c) => c.name === "coach_add_practices" && c.values.p_dates?.length === 2);
    ok(
      calendarRequest && calendarRequest.values.p_from === null &&
        calendarRequest.values.p_weekdays === null &&
        calendarRequest.values.p_dates.map((day) => new Date(day).getUTCDay())
            .join() === "6,1",
      "calendar preview sends the exact Saturday and Monday dates",
    );

    await scheduler.getByRole("button", { name: "Close" }).click();
    await t.p.getByRole("button", { name: "Add practice", exact: true })
      .click();
    const dstEditor = t.p.getByRole("dialog", { name: "Add practice" });
    await dstEditor.getByLabel("Date").fill("2027-11-07");
    await dstEditor.getByLabel("Start").fill("01:30");
    await dstEditor.getByLabel("End").fill("02:30");
    await dstEditor.getByRole("button", { name: "Add practice", exact: true })
      .click();
    await t.p.getByText("Practice added.").waitFor();
    const dstPractice = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
    ok(
      dstPractice.starts_at === "2027-11-07T09:30:00.000Z" &&
        dstPractice.ends_at === "2027-11-07T10:30:00.000Z",
      "ambiguous Pacific fall-back time uses standard time, matching PostgreSQL scheduling",
    );
    await done(t);

    // 10b. A coach (attendance only, migration 024): rosters with pool details and no-shows, the attendance report,
    // and none of the admin tools.
    const coachOnly = () => {
      const fx = fixtures({
        tables: { practices: [practice("p-open", 2), practice("p-done", -1)] },
      });
      fx.tables.profiles[0].role = "coach";
      const row = (id, practice_id, extra) => ({
        signup_id: id,
        practice_id,
        user_id: OTHER,
        first_name: "Alex",
        last_name: "Park",
        pronouns: "they/them",
        role: "field",
        status: "confirmed",
        place: null,
        paid_via: "membership",
        owes_cents: null,
        no_show: false,
        created_at: "2026-12-01T00:00:00Z",
        phone: "415-555-0199",
        emergency_name: "Sam Park",
        emergency_relationship: "spouse",
        emergency_phone: "415-555-0111",
        medical_notes: "Asthma: inhaler in bag",
        usaw_expires: "2027-06-30",
        warning: null,
        no_shows: 0,
        email: "alex@example.test",
        allergies: "Peanuts",
        staff_note: "Prefers goalie\nFrom TeamUp: Bad shoulder",
        ...extra,
      });
      fx.staffRoster = [row("r-1", "p-open"), row("r-2", "p-done")];
      return fx;
    };
    t = await page(browser, base, coachOnly(), "#practices");
    await t.p.locator("#p-p-done").getByRole("button", {
      name: "Roster and attendance ⌄",
    }).click();
    ok(
      await t.p.locator("#p-p-done").getByText(
        "Medical: Asthma: inhaler in bag",
      ).isVisible(),
      "coach: roster shows medical notes",
    );
    ok(
      await t.p.locator("#p-p-done").getByText(
        "Emergency: Sam Park (spouse) 415-555-0111",
        { exact: false },
      )
        .isVisible(),
      "coach: roster shows the emergency contact",
    );
    ok(
      !(await t.p.getByRole("button", { name: "Coach tools ⌄" }).count()),
      "coach: no admin Coach tools on practices",
    );
    const noShow = t.p.locator("#p-p-done").getByRole("button", {
      name: "No-show",
    });
    await noShow.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
      window.__attendanceAction = el;
      window.__attendanceRow = el.closest(".mrow");
      window.__attendanceTop = el.getBoundingClientRect().top;
    });
    await t.p.keyboard.press("Enter");
    const undo = t.p.locator("#p-p-done").getByRole("button", {
      name: "Undo no-show",
    });
    await undo.waitFor();
    ok(
      await undo.evaluate((el) =>
        el === window.__attendanceAction &&
        el.closest(".mrow") === window.__attendanceRow &&
        document.activeElement === el &&
        Math.abs(el.getBoundingClientRect().top - window.__attendanceTop) < 2
      ),
      "marking a no-show updates the original practice roster row and keeps the focused action in place",
    );
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "staff_roster") &&
        t.calls.some((c) => c.type === "rpc" && c.name === "coach_set_no_show"),
      "coach: roster comes from staff_roster, and No-show calls coach_set_no_show",
    );
    ok(
      !t.calls.some((c) =>
        c.type === "table" && c.table === "profiles" &&
        String(c.cols || "").includes("medical_notes")
      ),
      "coach: the page doesn't try to read everyone's profiles",
    );
    ok(
      await t.p.locator("#p-p-done").getByText("Allergies: Peanuts")
        .isVisible(),
      "027 coach: roster shows allergies apart from medical notes",
    );
    ok(
      await t.p.locator("#p-p-done").getByText("Staff note: Prefers goalie")
        .isVisible() &&
        await t.p.locator("#p-p-done").getByText("From TeamUp: Bad shoulder")
          .isVisible(),
      "027 coach: roster shows the staff note and TeamUp's notes",
    );
    {
      const [dl] = await Promise.all([
        t.p.waitForEvent("download"),
        t.p.locator("#p-p-done").getByRole("button", {
          name: "Download roster",
        }).click(),
      ]);
      const csv = require("fs").readFileSync(await dl.path(), "utf8").replace(
        /^\uFEFF/,
        "",
      );
      ok(
        /^sf-tsunami-roster-\d{4}-\d{2}-\d{2}\.csv$/.test(
          dl.suggestedFilename(),
        ) &&
          csv.split("\r\n")[0] ===
            "First name,Last name,Pronouns,Role,Status,Paid,Checked in,Team,Phone,Email,Allergies,Medical notes" &&
          csv.includes("alex@example.test") && csv.includes("Peanuts"),
        "027 coach: Download roster saves a CSV with the pool details and emails",
      );
      await t.p.evaluate(() => {
        window.__copied = null;
        navigator.clipboard.writeText = async (s) => {
          window.__copied = s;
        };
      });
      await t.p.locator("#p-p-done").getByRole("button", {
        name: "Copy emails",
      }).click();
      await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
      ok(
        await t.p.evaluate(() => window.__copied) === "alex@example.test",
        "027 coach: Copy emails copies the emails of people on the list",
      );
    }
    await done(t);
    t = await page(browser, base, coachOnly(), "#coach/members");
    await t.p.getByRole("heading", { name: "Attendance", exact: true }).first()
      .waitFor();
    ok(
      !(await t.p.getByRole("navigation", { name: "Coach tools" }).count()) &&
        !t.calls.some((c) => c.name === "coach_members"),
      "an attendance-only coach opening the Members URL gets attendance without requesting the directory",
    );
    await done(t);

    t = await page(browser, base, coachOnly(), "#coach/reports");
    await t.p.getByRole("heading", { name: "By time slot" }).waitFor();
    ok(
      !await t.p.getByRole("group", { name: "Report" }).count() &&
        t.calls.filter((c) => c.type === "rpc" && c.name.startsWith("coach_"))
            .map((c) => c.name).sort().join() ===
          "coach_attendance_sessions,coach_attendance_slots,coach_attendance_weeks,coach_checkin_radar",
      "an attendance-only coach opening Reports requests attendance without admin report data",
    );
    await done(t);

    // 10c. Check-in, teams, walk-ins and the end of practice (026), as an attendance-level coach. Each screen ends a
    // scenario, so phones, dark mode and axe-core cover it too. tests/live/staff_live.cjs does the same on the real
    // site.
    const at = (min) => new Date(Date.now() + min * 6e4).toISOString();
    const logOf = async (t, kind) =>
      ((await t.p.evaluate(() => window.__FIXTURES.log)) || []).filter(([k]) => k === kind).map(([, a]) => a);
    const checkinFx = (startMin) => {
      const fx = coachOnly(), [alex] = fx.staffRoster;
      fx.tables.practices.push(
        practice("p-now", 0, {
          starts_at: at(startMin),
          ends_at: at(startMin + 120),
          opens_at: at(-7 * 1440),
          cancel_by: at(startMin - 120),
          team_colors: ["blue", "white", "orange", "brown"],
        }),
      );
      const more = {
        practice_id: "p-now",
        checked_in_at: null,
        team: null,
        walk_in: false,
        cohort: null,
        birthday_days: null,
      };
      fx.staffRoster.push({ ...alex, ...more, signup_id: "r-now" }, {
        ...alex,
        ...more,
        signup_id: "r-goalie",
        user_id: "u-gale",
        first_name: "Gale",
        last_name: "Rivera",
        pronouns: null,
        role: "goalie",
        medical_notes: null,
      });
      fx.findPlayers = [{
        id: "u-lee",
        first_name: "Lee",
        last_name: "Walker",
        pronouns: "he/him",
      }];
      fx.addResult = {
        signup_id: "s-added",
        via: "owe",
        amount: 1500,
        name: "Lee Walker",
        card_ok: false,
      };
      return fx;
    };
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const playerCheckin = checkinFx(20);
    playerCheckin.tables.profiles[0].role = "player";
    t = await page(browser, base, playerCheckin, "#checkin/p-now");
    await t.p.getByText("Check-in is for coaches. Ask an admin if you need access.").waitFor();
    ok(
      !t.calls.some((c) => c.name === "staff_roster" || c.name === "staff_checkin_code"),
      "a player following a Coach Check-in link cannot load its roster or code",
    );
    await done(t);

    t = await page(browser, base, checkinFx(20), "#practices");
    await t.p.locator("#p-p-now").getByRole("link", { name: "Open check-in" })
      .click();
    await t.p.getByRole("heading", { name: "Check-in" }).waitFor();
    ok(
      (await t.p.locator(".ci-code strong").innerText()).trim() === "4821",
      "check-in: the coach sees the pool code for players",
    );
    ok(
      t.calls.filter((c) => c.name === "staff_roster").every((c) => c.values.p_practices.join() === "p-now") &&
        t.calls.some((c) => c.name === "staff_roster"),
      "Coach Check-in loads only the selected session's roster",
    );
    ok(
      norm(await t.p.locator(".ci-count").innerText()) === "0 of 2 here" &&
        /Field 0\/1/.test(await t.p.locator(".ci-sub").first().innerText()),
      "check-in: counts who's here, with field and goalies apart",
    );
    await t.p.getByRole("button", { name: /^All \(/ }).click();
    const alexCheckin = t.p.getByRole("button", { name: "Check in Alex Park" });
    await alexCheckin.evaluate((button) => {
      window.__checkinButton = button;
      window.__checkinRow = button.closest(".ci-row");
      window.__checkinCount = document.querySelector(".ci-count b");
    });
    await alexCheckin.click();
    await t.p.locator(".ci-count b").getByText("1", { exact: true }).waitFor();
    ok(
      await t.p.evaluate(() =>
        document.activeElement === window.__checkinButton &&
        window.__checkinButton.closest(".ci-row") === window.__checkinRow &&
        document.querySelector(".ci-count b") === window.__checkinCount
      ),
      "a check-in tap updates the same row and count while keeping its action focused",
    );
    ok(
      (await logOf(t, "check_in")).some((a) => a.p_signup === "r-now" && a.p_here === true),
      "check-in: Check in calls staff_check_in for that signup",
    );
    await t.p.getByRole("button", { name: /^All \(/ }).click();
    await t.p.getByRole("button", { name: /^Alex Park:.*Here.*Tap to undo/ })
      .click();
    await t.p.getByRole("button", { name: "Check in Alex Park" }).waitFor();
    ok(
      (await logOf(t, "check_in")).some((a) => a.p_signup === "r-now" && a.p_here === false),
      "check-in: tapping again undoes it",
    );
    await t.p.locator(".ci-name", { hasText: "Alex Park" }).click();
    ok(
      await t.p.getByText("Asthma: inhaler in bag").isVisible() &&
        await t.p.getByRole("link", { name: "415-555-0111" }).isVisible(),
      "check-in: a name opens the medical note and a tap-to-call emergency number",
    );
    await t.p.getByRole("button", { name: "Add walk-in" }).click();
    await t.p.locator("#wi_search").fill("Lee");
    await t.p.locator("#wi_results").getByRole("button", {
      name: /^Lee Walker/,
    }).click();
    ok(
      await t.p.getByText(
        "Otherwise they owe $15 and get a Pay link in the app.",
        { exact: false },
      ).isVisible(),
      "walk-in: a coach is told they'll owe $15 (no paid or free choice)",
    );
    await t.p.getByRole("button", { name: "Add and check in" }).click();
    await t.p.getByText(
      "Added Lee Walker. They owe $15 and see a Pay button in the app. Checked in.",
    ).waitFor();
    ok(
      (await logOf(t, "add_player")).some((a) =>
        a.p_practice === "p-now" && a.p_user === "u-lee" &&
        a.p_role === "field" && a.p_how === "owe"
      ) &&
        (await logOf(t, "check_in")).some((a) => a.p_signup === "s-added" && a.p_here === true),
      "walk-in: added as owing, then checked in",
    );
    await done(t);

    // The deck emergency sheet has medical notes, so a saved copy goes when the coach signs out.
    t = await page(browser, base, checkinFx(20), "#checkin/p-now");
    const savedSheets = () =>
      t.p.evaluate(() => Object.entries(localStorage).filter(([, v]) => v.includes("Asthma: inhaler in bag")).length);
    await t.p.getByRole("button", { name: "Emergency sheet" }).click();
    await t.p.getByRole("button", { name: "Save offline (2h)" }).click();
    await t.p.getByRole("button", { name: "Clear offline copy" }).waitFor();
    ok(
      await savedSheets() === 1 &&
        await t.p.locator(".deck-ice").getByRole("link", { name: "415-555-0111" }).first().isVisible(),
      "the emergency sheet opens with a tap-to-call number, and a coach can save it on this device",
    );
    await t.p.getByRole("button", { name: "Close", exact: true }).click();
    await t.p.locator(".mebtn").click();
    await t.p.getByRole("link", { name: "Account and receipts" }).click();
    await t.p.getByRole("button", { name: "Sign out", exact: true }).click();
    await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
    ok(await savedSheets() === 0, "...and signing out deletes it, with its medical notes");
    firstCheck = ""; // not done(t): the sign-in screen is photographed elsewhere
    await t.ctx.close();

    t = await page(browser, base, checkinFx(20), "#checkin/p-now");
    await t.p.getByRole("tab", { name: "Teams" }).click();
    const alexTeam = t.p.locator('[data-player="r-now"]');
    await alexTeam.evaluate((button) => {
      window.__teamNodes = { button, board: button.closest(".team-board") };
    });
    await alexTeam.press("Enter");
    await t.p.getByRole("button", { name: "Move Alex Park to Blue" }).press(
      "Enter",
    );
    await t.p.locator('[data-team="blue"] [data-player="r-now"]').waitFor();
    ok(
      (await logOf(t, "teams")).some((a) => a.p_teams?.["r-now"] === "blue") &&
        await t.p.evaluate(() =>
          document.activeElement === window.__teamNodes.button &&
          window.__teamNodes.board === document.querySelector(".team-board")
        ),
      "teams: a keyboard move reuses the player button and restores focus",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.staffRoster.find((row) => row.signup_id === "r-now")
        .team = "white";
    });
    await refreshVisible(t.p);
    await t.p.locator('[data-team="white"] [data-player="r-now"]').waitFor();
    const dropTarget = t.p.locator('[data-team="blue"] .team-band');
    await alexTeam.scrollIntoViewIfNeeded();
    const source = await alexTeam.boundingBox(),
      target = await dropTarget.boundingBox();
    await t.p.mouse.move(
      source.x + source.width / 2,
      source.y + source.height / 2,
    );
    await t.p.mouse.down();
    await t.p.mouse.move(
      target.x + target.width / 2,
      target.y + target.height / 2,
      { steps: 8 },
    );
    await t.p.locator(".team-ghost").waitFor();
    const readsDuringDrag = await t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "staff_roster").length);
    await refreshVisible(t.p);
    ok(
      await t.p.locator(".team-ghost").isVisible() &&
        await t.p.evaluate(
          (n) =>
            window.__CALLS.filter((c) => c.name === "staff_roster").length ===
              n,
          readsDuringDrag,
        ),
      "teams: refreshing during an active drag keeps pointer capture and defers the roster request",
    );
    // The previously empty Unassigned tray opens during a drag, shifting the drop targets.
    const drop = await dropTarget.boundingBox();
    await t.p.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, {
      steps: 4,
    });
    await t.p.mouse.up();
    await t.p.locator('[data-team="blue"] [data-player="r-now"]').waitFor();
    ok(
      (await logOf(t, "teams")).some((a) => a.p_teams?.["r-now"] === "blue" && a.p_expected?.["r-now"] === "white"),
      "teams: drag-and-drop still works on the refreshed board and saves against the latest assignment",
    );
    ok(
      await t.p.getByText("Goalies · Gale Rivera").isVisible(),
      "teams: goalies are listed apart, with no team",
    );
    await done(t);

    const manyTeams = checkinFx(20);
    const teamSeed = manyTeams.staffRoster.find((row) => row.signup_id === "r-now");
    manyTeams.staffRoster.push(...Array.from({ length: 26 }, (_, i) => ({
      ...teamSeed,
      signup_id: "team-refresh-" + i,
      user_id: "u-team-refresh-" + i,
      first_name: "Player " + String(i).padStart(2, "0"),
      last_name: "Fixture",
      team: "blue",
    })));
    t = await page(browser, base, manyTeams, "#checkin/p-now");
    await t.p.getByRole("tab", { name: "Teams" }).click();
    // Use a middle row so shortening the board does not clamp the page at its new bottom.
    await t.p.locator('[data-player="team-refresh-11"]').evaluate((button) => {
      button.scrollIntoView({ block: "center" });
      button.focus({ preventScroll: true });
      window.__boardRefresh = {
        button,
        y: scrollY,
        count: document.querySelector('[data-team="blue"] .team-band strong'),
      };
      window.__FIXTURES.staffRoster.find((row) => row.signup_id === "team-refresh-0").team = "white";
    });
    await refreshVisible(t.p);
    await t.p.locator('[data-team="white"] [data-player="team-refresh-0"]')
      .waitFor();
    ok(
      await t.p.evaluate(() => {
        const before = window.__boardRefresh;
        return before.y > 0 && Math.abs(scrollY - before.y) <= 1 &&
          document.activeElement === before.button &&
          before.count ===
            document.querySelector('[data-team="blue"] .team-band strong') &&
          before.count.textContent === "25";
      }),
      "teams: a background update keeps focus, scroll position, and the original count node",
    );
    await done(t);

    // Before check-in opens: the coach can pick teams but not check anyone in.
    const refreshCheckin = checkinFx(20);
    const firstCheckin = refreshCheckin.staffRoster.find((row) => row.signup_id === "r-now");
    refreshCheckin.staffRoster.push(...Array.from({ length: 24 }, (_, i) => ({
      ...firstCheckin,
      signup_id: "ci-refresh-" + i,
      user_id: "u-ci-refresh-" + i,
      first_name: "Player " + String(i).padStart(2, "0"),
      last_name: "Fixture",
    })));
    t = await page(browser, base, refreshCheckin, "#checkin/p-now");
    const focusedCheckin = t.p.getByRole("button", {
      name: "Check in Player 12 Fixture",
    });
    await focusedCheckin.waitFor();
    await focusedCheckin.evaluate((button) => {
      button.scrollIntoView({ block: "center" });
      button.focus({ preventScroll: true });
      window.__checkinRefresh = {
        button,
        row: button.closest(".ci-row"),
        y: scrollY,
        top: button.getBoundingClientRect().top,
      };
      window.__FIXTURES.staffRoster.find((row) => row.signup_id === "r-now")
        .checked_in_at = new Date().toISOString();
    });
    await refreshVisible(t.p);
    await t.p.locator(".ci-count b").getByText("1", { exact: true }).waitFor();
    ok(
      await t.p.evaluate(() => {
        const before = window.__checkinRefresh;
        return before.y > 0 && document.activeElement === before.button &&
          before.row.isConnected &&
          Math.abs(before.button.getBoundingClientRect().top - before.top) <= 1;
      }),
      "a background check-in update keeps the focused row at the same place on screen",
    );
    await done(t);

    t = await page(browser, base, checkinFx(90), "#checkin/p-now");
    await t.p.getByText(/^Check-in opens at /).waitFor();
    ok(
      await t.p.getByRole("button", { name: "Check in Alex Park" })
        .isDisabled() &&
        await t.p.getByRole("button", { name: "Add walk-in" }).isDisabled(),
      "check-in: closed until 30 minutes before, with the time it opens",
    );
    await done(t);

    // After the start: End practice lists who didn't check in, ticked as no-shows.
    t = await page(browser, base, checkinFx(-30), "#checkin/p-now");
    await t.p.getByRole("button", { name: "End practice" }).click();
    await t.p.getByRole("heading", { name: "Didn't check in" }).waitFor();
    ok(
      await t.p.getByRole("button", { name: "Mark 2 no-shows" }).isVisible(),
      "end of practice: everyone who didn't check in is ticked as a no-show",
    );
    const gale = t.p.getByRole("checkbox", { name: /Gale Rivera/ });
    await gale.evaluate((box) => {
      window.__wrapNodes = {
        box,
        row: box.closest("label"),
        save: document.querySelector("#ci-wrap-save"),
      };
    });
    await gale.uncheck();
    await t.p.getByRole("button", { name: "Mark 1 no-show" }).waitFor({
      timeout: 3000,
    });
    ok(
      await t.p.evaluate(() => {
        const { box, row, save } = window.__wrapNodes;
        return document.activeElement === box && !box.checked &&
          box.closest("label") === row &&
          save === document.querySelector("#ci-wrap-save");
      }),
      "unticking a no-show changes the count on the original button and keeps the original checkbox focused",
    );
    await done(t);

    const wrapRefresh = checkinFx(-30);
    const originalWrapRow = wrapRefresh.staffRoster.find((row) => row.signup_id === "r-now");
    wrapRefresh.staffRoster.push(...Array.from({ length: 24 }, (_, i) => ({
      ...originalWrapRow,
      signup_id: "wrap-refresh-" + i,
      user_id: "u-wrap-refresh-" + i,
      first_name: "Player " + String(i).padStart(2, "0"),
      last_name: "Fixture",
    })));
    t = await page(browser, base, wrapRefresh, "#checkin/p-now");
    await t.p.getByRole("button", { name: "End practice" }).click();
    const wrapBox = t.p.getByRole("checkbox", { name: /Player 12 Fixture/ });
    await wrapBox.uncheck();
    await wrapBox.evaluate((box) => {
      box.scrollIntoView({ block: "center" });
      box.focus({ preventScroll: true });
      const signup = window.__FIXTURES.staffRoster.find((row) => row.signup_id === "r-now");
      window.__wrapRefresh = {
        box,
        row: box.closest("label"),
        y: scrollY,
        top: box.getBoundingClientRect().top,
        stats: document.querySelector(".ci-stats"),
      };
      signup.checked_in_at = new Date().toISOString();
    });
    await refreshVisible(t.p);
    await t.p.getByRole("button", { name: "Mark 24 no-shows" }).waitFor();
    ok(
      await t.p.evaluate(() => {
        const before = window.__wrapRefresh;
        return before.y > 0 && before.box === document.activeElement &&
          !before.box.checked && before.row.isConnected &&
          before.stats === document.querySelector(".ci-stats") &&
          /1\s*checked in/.test(before.stats.innerText) &&
          Math.abs(before.box.getBoundingClientRect().top - before.top) <= 1;
      }),
      "end-of-practice refresh patches the totals and rows while preserving scroll, focus and unsaved choices",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.staffRoster.find((row) => row.signup_id === "wrap-refresh-12").checked_in_at = new Date()
        .toISOString();
    });
    await refreshVisible(t.p);
    const nextWrapBox = t.p.getByRole("checkbox", {
      name: /Player 13 Fixture/,
    });
    await wrapBox.waitFor({ state: "detached" });
    ok(
      await nextWrapBox.evaluate((box) => box === document.activeElement),
      "end-of-practice refresh moves focus to the next checkbox when the focused row disappears",
    );
    await done(t);

    t = await page(browser, base, checkinFx(-30), "#checkin/p-now");
    await t.p.getByRole("button", { name: "End practice" }).click();
    await t.p.getByRole("checkbox", { name: /Gale Rivera/ }).uncheck();
    await t.p.getByRole("button", { name: "Mark 1 no-show" }).click();
    await t.p.getByText("Marked 1 no-show.").waitFor();
    const ns = await logOf(t, "no_show");
    ok(
      ns.length === 1 && ns[0].p_signup === "r-now" && ns[0].p_value === true,
      "end of practice: only the ticked player is marked a no-show",
    );
    await done(t);

    // A player checks in with the pool code.
    const selfFx = () => {
      const fx = fixtures({
        tables: {
          practices: [
            practice("p-now", 0, {
              starts_at: at(20),
              ends_at: at(140),
              opens_at: at(-7 * 1440),
              cancel_by: at(-100),
              team_colors: ["blue", "white", "orange", "brown"],
            }),
          ],
        },
      });
      fx.tables.signups = [
        signup("s-now", "p-now", {
          status: "confirmed",
          paid_via: "stripe",
          hold_expires_at: null,
          team: "orange",
          checked_in_at: null,
        }),
      ];
      return fx;
    };
    t = await page(browser, base, selfFx(), "#practices");
    const nowCard = t.p.locator("#p-p-now");
    await nowCard.getByText("Your team · Orange").waitFor();
    ok(true, "player: their card shows their team colour");
    await nowCard.getByRole("button", { name: "I'm here" }).click();
    await t.p.locator("#sc_code").fill("4821");
    await t.p.getByRole("dialog").getByRole("button", { name: "Check in" })
      .click();
    await t.p.getByText("You're checked in. Have a good practice!").waitFor();
    ok(
      (await logOf(t, "self_check_in")).some((a) => a.p_practice === "p-now" && a.p_code === "4821"),
      "player: I'm here sends the pool code to self_check_in",
    );
    await done(t);

    // 11. Add an event: name, its own price, invite only, no refunds, over two days.
    t = await page(browser, base, coachFixtures(), "#coach");
    await t.p.getByRole("button", { name: "Add event or tournament" }).click();
    await t.p.locator("#p_name").fill("Mavericks Cup");
    await t.p.locator("#p_title").fill("Mavericks Aquatic Center");
    const evDay = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
      evEnd = new Date(Date.now() + 31 * 864e5).toISOString().slice(0, 10);
    await t.p.locator("#p_date").fill(evDay);
    await t.p.locator("#p_endDate").fill(evEnd);
    await t.p.getByRole("button", { name: "Add event" }).last().click();
    await t.p.getByText("Set a price (0 for free).").waitFor();
    ok(true, "an event needs a price");
    await t.p.locator("#p_fee").fill("85");
    await t.p.locator("#p_eligibility").selectOption("invite");
    await t.p.locator("#p_refunds").selectOption("none");
    await t.p.getByRole("button", { name: "Add event" }).last().click();
    await t.p.getByText("Event added.").waitFor();
    added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
    ok(
      added.kind === "event" && added.name === "Mavericks Cup" &&
        added.fee_cents === 8500 &&
        added.eligibility === "invite" && added.refund_policy === "none" &&
        added.opens_by_tier === false &&
        Date.parse(added.ends_at) - Date.parse(added.starts_at) > 864e5,
      "event saved with its price, invite only, no refunds, two days, open right away",
    );
    await done(t);

    await testCapNumbers({ browser, base, page, done, ok, fixtures, practice, OTHER });
    await testCoaching({ browser, base, page, done, ok, coachOnly, practice });
    await testPlan({ browser, base, page, done, ok, coachOnly, fixtures, practice });
    await testPlays({ browser, base, page, done, ok, fixtures, practice });
    await testPlayMirror({ browser, base, page, done, ok, fixtures });
    t = await page(browser, base, fixtures(), "#account");
    const playing = t.p.getByLabel("Playing status");
    await playing.selectOption("social_only");
    await t.p.getByText("Playing status saved.", { exact: true }).waitFor();
    await playing.selectOption("active");
    await t.p.waitForFunction(() =>
      window.__FIXTURES.tables.profiles.find((p) => p.id === window.__FIXTURES.signInAs).member_status === "active"
    );
    ok(
      t.calls.filter((c) => c.name === "set_my_member_status").map((c) => c.values.p_status).join(",") ===
        "social_only,active",
      "playing status: a player can go social-only and switch back to active",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        session: null,
        tables: {
          club_alerts: [{
            id: "closure",
            title: "Pool closed: MLK Jr. Pool",
            pivot_note: "Meet at Hi Tops at 7 PM.",
            pin_until: new Date(Date.now() + 2 * HOUR).toISOString(),
          }],
        },
      }),
    );
    const closure = t.p.locator("#app > .banner.bad[role=alert]");
    await closure.getByText("Pool closed: MLK Jr. Pool").waitFor();
    ok(
      await closure.getByText("Meet at Hi Tops at 7 PM.").isVisible() &&
        !(await closure.getByRole("button", { name: "Dismiss alert" }).count()),
      "pool closure: signed-out visitors see the pinned pivot note without staff controls",
    );
    await done(t);

    await testTournaments({ browser, base, page, done, ok, fixtures });
    await testClubRecords({ browser, base, page, done, ok, fixtures, coachFixtures });
    await testSafety({ browser, base, page, done, ok, fixtures, coachFixtures });
    await testPracticeLeads({ browser, base, page, done, ok, fixtures, coachFixtures, coachOnly, checkinFx });
    await testClubEvents({ browser, base, page, done, ok, fixtures, coachFixtures });
    await testLifecycle({ browser, base, page, done, ok, fixtures, coachFixtures });
    await testAppErrors({ browser, base, page, done, ok, fixtures, coachFixtures });

    // 12. Event card for a player: name, tags, dates, and the database's reason they cannot sign up.
    const ev = practice("p-event", 10, {
      kind: "event",
      name: "Mavericks Cup",
      title: "Mavericks Aquatic Center",
      fee_cents: 8500,
      goalie_cap: 0,
      eligibility: "tiers",
      eligible_tiers: ["t-member"],
      refund_policy: "none",
      opens_by_tier: false,
    });
    ev.ends_at = new Date(Date.parse(ev.ends_at) + 864e5).toISOString();
    t = await page(
      browser,
      base,
      fixtures({
        tables: { practices: [practice("p-open", 2), ev] },
        prices: {
          "p-event": {
            via: "stripe",
            amount: 8500,
            problem: "This is open to Member only.",
          },
        },
      }),
    );
    const evCard = t.p.locator("#p-p-event");
    await evCard.getByRole("heading", { name: "Mavericks Cup" }).waitFor();
    const evText = await evCard.innerText();
    ok(
      /Event/.test(evText) && /Member only/.test(evText) &&
        /No refunds/.test(evText) &&
        /Mavericks Aquatic Center/.test(evText),
      "event card shows its name, place and tags",
    );
    ok(
      / – /.test(await evCard.locator(".t").innerText()),
      "multi-day event shows start and end days",
    );
    ok(
      await evCard.getByText("This is open to Member only.").isVisible() &&
        !(await evCard.getByRole("button", { name: /Reserve/ }).count()),
      "player outside the tiers sees why and cannot tap",
    );
    ok(
      (await evCard.locator(".tile").count()) === 1,
      "event without goalie spots shows one tile",
    );
    await done(t);

    // 13. A new code of conduct version: banner, then I agree on Account.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          current_agreements: [{
            id: "ag-coc2",
            kind: "code_of_conduct",
            version: 2,
            title: "Team code of conduct",
            body: "Be kind.",
            url: null,
            published_at: "2026-12-10T00:00:00Z",
          }],
        },
      }),
    );
    await t.p.locator(".need").getByText("Agree to the Team code of conduct.").waitFor();
    ok(!(await t.p.locator("#first-run").count()), "a new version asks the player to agree again, with no checklist");
    await t.p.locator("#needs-you").getByRole("link", { name: /^Read/ }).click();
    await t.p.locator("#agreements").getByText(
      "Team code of conduct · version 2",
    ).waitFor();
    await t.p.locator("#agreements").getByRole("button", { name: "I agree" })
      .click();
    await t.p.locator("#agreements").getByText(/^Agreed /).waitFor();
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "accept_agreement"),
      "I agree records the version through accept_agreement",
    );
    await done(t);

    // 13b. A brand-new player: details not confirmed and an agreement to accept. The database names the first thing
    // missing; the card says to finish the account setup, rather than naming only one of the steps.
    const coc = "Accept the code of conduct on your Account page first.";
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-open": { via: "stripe", amount: 1500, problem: coc } },
        tables: {
          profiles: [{
            ...fixtures().tables.profiles.find((x) => x.id === ME),
            profile_confirmed_at: null,
          }],
          current_agreements: [{
            id: "ag-coc2",
            kind: "code_of_conduct",
            version: 2,
            title: "Team code of conduct",
            body: "Be kind.",
            url: null,
            published_at: "2026-12-10T00:00:00Z",
          }],
        },
      }),
    );
    const first = t.p.locator("#first-run");
    await first.getByText("Before your first practice: 1 of 3 done").waitFor();
    ok(
      (await first.locator("li").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()).join(" | ") ===
          "✓ Create your account (done) | Fill in and confirm your details Fill in | Agree to the Team code of conduct Read" &&
        !(await t.p.locator(".need").count()) &&
        await first.getByRole("link", { name: "Fill in: your details" }).evaluate((el) => el.matches(".primary")),
      "a new player sees every step on one card, the next one as the main button, and no rows repeating them",
    );
    const newCard = t.p.locator("#p-p-open");
    ok(
      await newCard.getByText(
        "Finish setting up your account on your Account page first (the steps are listed at the top).",
      ).isVisible() &&
        !(await newCard.getByText(coc).count()) &&
        await newCard.getByRole("link", { name: "Open Account" }).isVisible(),
      "a new player's card says to finish setting up the account, not just the code of conduct, with a link to Account",
    );
    await first.getByRole("link", { name: "Read: Team code of conduct" }).click();
    await t.p.locator("#agreements").waitFor();
    await t.p.waitForFunction(() => {
      const { top } = document.querySelector("#agreements").getBoundingClientRect();
      const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      return top >= document.querySelector("header.top").offsetHeight && (end || top < 120) && top < innerHeight;
    });
    ok(true, "a step opens the Account page at its own section, below the header");
    await done(t);
    // With only the code of conduct left, the card names it.
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-open": { via: "stripe", amount: 1500, problem: coc } },
        tables: {
          current_agreements: [{
            id: "ag-coc2",
            kind: "code_of_conduct",
            version: 2,
            title: "Team code of conduct",
            body: "Be kind.",
            url: null,
            published_at: "2026-12-10T00:00:00Z",
          }],
        },
      }),
    );
    await t.p.locator(".need").getByText("Agree to the Team code of conduct.").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText(coc).isVisible(),
      "with one step left, the card names it",
    );
    await done(t);

    // 14. Cancelling between 24 h and 3 h: the dialog says 50% back and the page reports the partial refund.
    const soon = practice("p-soon", 0);
    soon.starts_at = new Date(Date.now() + 10 * HOUR).toISOString();
    soon.ends_at = new Date(Date.now() + 12 * HOUR).toISOString();
    Object.assign(soon, {
      full_refund_by: new Date(Date.now() - 14 * HOUR).toISOString(),
      cancel_by: new Date(Date.now() + 7 * HOUR).toISOString(),
      late_refund_pct: 50,
      fee_cents: 1500,
    });
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          practices: [soon],
          signups: [
            signup("s-soon", "p-soon", {
              status: "confirmed",
              paid_via: "stripe",
              stripe_payment_intent: "pi_s",
              hold_expires_at: null,
            }),
          ],
        },
        functions: {
          "cancel-signup": {
            ok: true,
            refunded: true,
            pct: 50,
            refunded_cents: 750,
          },
        },
      }),
    );
    await t.p.locator("#p-p-soon").getByText(/50% back if you cancel before/)
      .waitFor();
    await t.p.locator("#p-p-soon").getByRole("button", { name: "Cancel spot" })
      .click();
    ok(
      await t.p.getByRole("dialog").getByText("You get 50% back ($7.50).", {
        exact: false,
      }).isVisible(),
      "cancel dialog in the late window offers 50%",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
      .click();
    await t.p.getByText(
      "Spot canceled. $7.50 is on its way back to your card.",
    ).waitFor();
    ok(true, "page reports the partial refund amount");
    await done(t);

    // 15. Per-practice coach tools: signups, Invite and Copy emails.
    t = await page(browser, base, coachFixtures(), "#practices");
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Coach tools ⌄",
    }).click();
    await t.p.locator("#p-p-open").getByText("Paid $15").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText(/Emergency: Sam Park \(spouse\)/)
        .isVisible(),
      "per-practice coach tools list signups with emergency contact",
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Copy emails" })
      .click();
    await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
    ok(
      (await t.p.evaluate(() => navigator.clipboard.readText())) ===
        "alex@example.test",
      "Copy emails puts the signed-up players' emails on the clipboard",
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Invite" })
      .click();
    await t.p.locator("#i_email").fill("alex@example.test");
    await t.p.getByRole("dialog").getByRole("button", { name: "Invite" })
      .click();
    await t.p.getByText(/Invited Alex Park/).waitFor();
    await t.p.locator("#p-p-open").getByText("Invited:").waitFor();
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_invite"),
      "Invite goes through coach_invite and the invite is listed",
    );
    await done(t);

    // 16. Members: search, filter, details, and setting a tier.
    const member = (id, first, last, extra) => ({
      id,
      email: first.toLowerCase() + "@example.test",
      first_name: first,
      last_name: last,
      role: "player",
      phone: null,
      usaw_number: null,
      usaw_expires: null,
      birthday: null,
      age_dec31: null,
      emergency_name: null,
      emergency_relationship: null,
      emergency_phone: null,
      created_at: "2026-03-01T00:00:00Z",
      tier_id: "t-drop",
      tier_name: "Drop In",
      tier_set: false,
      tier_until: null,
      tier_note: "",
      can_sign_up: true,
      membership_status: null,
      membership_plan: null,
      membership_renews: null,
      agreements_ok: true,
      sign_in: "email",
      practices: 0,
      cancels: 0,
      late_cancels: 0,
      no_shows: 0,
      last_practice: null,
      gender: null,
      pronouns: null,
      address_line1: null,
      address_line2: null,
      city: null,
      region: null,
      postcode: null,
      country: null,
      marketing_preference: null,
      medical_notes: null,
      profile_confirmed_at: "2026-12-02T00:00:00Z",
      membership_covers: false,
      membership_ends: false,
      membership_source: null,
      membership_note: null,
      complimentary: false,
      credits_left: 0,
      usaw_status: null,
      usaw_status_as_of: null,
      usaw_choice_pending: false,
      usaw_choice_count: null,
      ...extra,
    });
    const members = [
      member(OTHER, "Alex", "Park", {
        phone: "415-555-0199",
        usaw_number: "123456",
        usaw_expires: "2027-06-30",
        birthday: "1990-05-04",
        age_dec31: 36,
        emergency_name: "Sam Park",
        sign_in: "google",
        practices: 9,
        cancels: 2,
        late_cancels: 1,
        no_shows: 1,
        pronouns: "they/them",
        gender: "Non-binary, Genderqueer",
        address_line1: "1 Main St",
        city: "San Francisco",
        region: "CA",
        postcode: "94110",
        country: "United States",
        medical_notes: "Asthma: inhaler in bag",
        credits_left: 2,
      }),
      member("33333333-0000-0000-0000-000000000003", "Blair", "Chen", {
        agreements_ok: false,
        tier_id: "t-member",
        tier_name: "Member",
        membership_status: "active",
        membership_plan: "Monthly",
        membership_covers: true,
        membership_source: "teamup",
        membership_renews: "2027-01-19T08:00:00Z",
        membership_ends: true,
      }),
      member("44444444-0000-0000-0000-000000000004", "Casey", "Ng", {
        complimentary: true,
        membership_covers: true,
        membership_plan: "Complimentary",
        membership_status: "active",
        membership_source: "coach",
      }),
    ];
    const memberHist = {
      [OTHER]: {
        sessions: [
          {
            source: "app",
            starts_at: "2026-12-05T02:45:00Z",
            what: "Summer Social",
            venue: "Aquatic Park",
            role: "field",
            status: "came",
            paid_with: "stripe",
            amount_cents: 2500,
          },
          {
            source: "app",
            starts_at: "2026-11-28T02:45:00Z",
            what: "Practice",
            venue: "MLK Pool",
            role: "goalie",
            status: "no-show",
            paid_with: "membership",
            amount_cents: 0,
          },
          {
            source: "teamup",
            starts_at: "2025-06-01T02:45:00Z",
            what: "Water Polo Practice",
            venue: "CCSF",
            role: null,
            status: "came",
            paid_with: "Drop in",
            amount_cents: null,
          },
        ],
        payments: [
          {
            source: "app",
            at: "2026-12-01T00:00:00Z",
            description: "Summer Social",
            kind: "drop_in",
            amount_cents: 2500,
            refunded_cents: 0,
            status: "paid",
            receipt_url: "https://pay.stripe.com/receipts/x",
          },
          {
            source: "app",
            at: "2026-11-20T00:00:00Z",
            description: "Refund failed: Practice",
            kind: "refund",
            amount_cents: 750,
            refunded_cents: 0,
            status: "paid",
            receipt_url: null,
          },
          {
            source: "app",
            at: "2026-11-02T00:00:00Z",
            description: "Refund: Practice",
            kind: "refund",
            amount_cents: -750,
            refunded_cents: 0,
            status: "paid",
            receipt_url: null,
          },
          {
            source: "teamup",
            at: "2025-06-01T00:00:00Z",
            description: "Membership Purchase: Monthly Membership - Recurring",
            kind: "teamup",
            amount_cents: 3500,
            refunded_cents: 1500,
            status: "paid",
            receipt_url: null,
          },
        ],
        teamup_memberships: [{
          membership: "Monthly Membership - Recurring",
          type: "recurring plan",
          status: "cancelled",
          start_date: "2025-02-01",
          expiration_date: null,
        }],
        totals: {
          came: 2,
          booked: 0,
          cancelled: 0,
          late_cancels: 0,
          no_shows: 1,
          first_came: "2025-06-01T02:45:00Z",
          from_teamup: 1,
          paid_cents: 6000,
          refunded_cents: 1500,
        },
      },
    };
    t = await page(
      browser,
      base,
      coachFixtures({
        members,
        memberHist,
        memberNotes: {
          "22222222-0000-0000-0000-000000000002": {
            note: "Prefers goalie",
            teamup_note: "Bad shoulder",
            allergies: "Peanuts",
          },
        },
        memberCredit: {
          "22222222-0000-0000-0000-000000000002": {
            balance: 2000,
            teamup_cents: 0,
            entries: [{
              id: 1,
              cents: 2000,
              reason: "added",
              note: "Makeup for the cancelled clinic",
              created_at: "2026-12-10T18:00:00Z",
            }],
          },
        },
        memberCredits: [{
          id: "cr-1",
          kinds: ["bootcamp"],
          granted: 4,
          left_count: 2,
          expires_on: null,
          note: "TeamUp 4-Pack",
          source: "teamup",
          created_at: "2026-12-01T00:00:00Z",
        }, {
          id: "cr-pack",
          kinds: ["bootcamp"],
          granted: 4,
          left_count: 3,
          expires_on: null,
          note: "Bootcamp 4-pack: Spring 2027",
          source: "pack",
          created_at: "2026-12-05T00:00:00Z",
        }],
        packQuote: PACK_QUOTE,
      }),
      "#coach",
    );
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    ok(
      !t.calls.some((c) => c.name === "coach_members"),
      "Coach Practices defers the Members directory",
    );
    await openCoach(t.p, "Members");
    await t.p.locator("#memberlist").getByText("Alex Park").waitFor();
    const firstDirectoryRead = t.calls.filter((c) => c.name === "coach_members");
    ok(
      firstDirectoryRead.length === 1 &&
        firstDirectoryRead[0].values.p_days === 90,
      "entering Members requests the 90-day directory once",
    );
    ok(
      await t.p.locator("#memberlist").getByText(
        "9 practices · 2 cancels (1 late) · 1 no-show",
      ).isVisible(),
      "member list shows practices, cancels, late cancels and no-shows",
    );
    await t.p.locator("#m_search").fill("blair");
    ok(
      !(await t.p.locator("#memberlist").getByText("Alex Park").count()) &&
        (await t.p.locator("#memberlist").getByText("Blair Chen").isVisible()),
      "search filters as you type",
    );
    ok(
      await t.p.locator("#m_search").evaluate((el) => el === document.activeElement) &&
        t.calls.filter((c) => c.name === "coach_members").length ===
          firstDirectoryRead.length,
      "member search keeps focus and uses the loaded directory",
    );
    await t.p.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        window.__copied = text;
      };
    });
    await t.p.getByRole("button", { name: "Copy emails" }).click();
    await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
    ok(
      await t.p.evaluate(() => window.__copied) === "blair@example.test",
      "Copy emails uses the filtered directory",
    );
    await t.p.locator("#m_search").fill("");
    await t.p.getByRole("button", { name: "Pending", exact: true }).click();
    ok(
      (await t.p.locator("#memberlist").innerText()).includes("Blair Chen") &&
        !(await t.p.locator("#memberlist").innerText()).includes("Alex Park"),
      "Pending filter shows people who have not accepted the agreements",
    );
    await t.p.getByRole("button", { name: "All", exact: true }).click();
    await t.p.evaluate((id) => {
      window.__FIXTURES.tables.agreement_acceptances.push({
        user_id: id,
        agreement_id: "ag-usaw1",
        accepted_at: "2026-12-03T00:00:00Z",
        on_trial: false,
      });
    }, OTHER);
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await t.p.getByRole("dialog").getByText("Agreed as a member", {
      exact: true,
    }).waitFor();
    ok(
      true,
      "member details say how they agreed to the USA Water Polo agreement",
    );
    const det = await t.p.getByRole("dialog").innerText();
    ok(
      /123456 · expires 2027-06-30/.test(det) && /36 on Dec 31/.test(det) &&
        /Google/.test(det) && /Sam Park/.test(det),
      "member details show USAWP, age on Dec 31, sign-in and emergency contact",
    );
    ok(
      /they\/them/.test(det) && /Non-binary, Genderqueer/.test(det) &&
        /1 Main St, San Francisco, CA 94110/.test(det) &&
        /Asthma/.test(det),
      "coaches see pronouns, gender, address and medical notes",
    );
    ok(
      !(await t.p.locator("#t_tier").count()) &&
        !(await t.p.getByRole("dialog").getByText("Tier", { exact: true })
          .count()),
      "tiers are hidden while they are off",
    );
    await t.p.getByRole("dialog").locator("summary", {
      hasText: "Practice and payment history",
    }).click();
    await t.p.getByRole("dialog").getByText("Summer Social").first().waitFor();
    const mh = (await t.p.getByRole("dialog").locator(".mhist").innerText())
      .replace(/\s*\n\s*/g, "\n");
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_member_history") && /\nTeamUp\n/.test(mh) &&
        /\nNo-show\n/.test(mh) &&
        /\$60 paid · \$15 refunded \(here and in TeamUp\)/.test(mh) &&
        /Monthly Membership - Recurring/.test(mh),
      "coaches open a member's whole history: sessions, payments and TeamUp memberships, here and in TeamUp" +
        (process.env.DEBUG ? JSON.stringify(mh) : ""),
    );
    ok(
      /\nRefund failed: Practice\nNov \d+[^\n]*\n\$7\.50\nRefund failed\n/.test(
        mh,
      ) &&
        /\nRefund: Practice\nNov \d+[^\n]*\n−\$7\.50\nRefunded\n/.test(mh),
      "a refund that failed later is not shown as refunded: " +
        JSON.stringify(mh.slice(-420)),
    );
    await t.p.getByRole("dialog").locator(".mhist").getByRole("button", {
      name: "No-shows",
      exact: true,
    }).click();
    ok(
      (await t.p.getByRole("dialog").locator(".mhist .list").first().locator(
        ".li",
      ).count()) === 1,
      "...and can filter it, for example to no-shows",
    );
    await t.p.getByRole("dialog").getByText("2 of 4 left · bootcamps")
      .waitFor();
    ok(
      await t.p.getByRole("dialog").getByText(/TeamUp 4-Pack · from TeamUp/)
        .isVisible(),
      "credits listed with how many are left and where they came from",
    );
    await t.p.getByRole("dialog").locator("#sn_note").waitFor();
    ok(
      await t.p.locator("#sn_note").inputValue() === "Prefers goalie" &&
        await t.p.getByRole("dialog").getByText("From TeamUp: Bad shoulder")
          .isVisible() &&
        await t.p.getByRole("dialog").getByText("Peanuts").isVisible(),
      "027: admins see the staff note, TeamUp's notes and allergies on a member",
    );
    await t.p.locator("#sn_note").fill("Prefers goalie on Saturdays");
    await t.p.getByRole("dialog").getByRole("button", { name: "Save note" })
      .click();
    await t.p.getByText("Staff note saved.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "staff_note" && a.p_note === "Prefers goalie on Saturdays"
      ),
      "027: Save note calls coach_set_staff_note",
    );
    await t.p.getByRole("dialog").locator("#ac_amount").waitFor();
    ok(
      /Account credit\s*\$20/.test(
        await t.p.getByRole("dialog").locator("#member-credit").innerText(),
      ) &&
        await t.p.getByRole("dialog").getByText(
          "Makeup for the cancelled clinic",
        ).isVisible(),
      "029: admins see a member's credit and its history",
    );
    await t.p.locator("#ac_amount").fill("5");
    await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" })
      .click();
    await t.p.getByText("Add a note saying why.").waitFor();
    await t.p.locator("#ac_note").fill("Pool closed early");
    await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" })
      .click();
    await t.p.getByText("Their account credit is now $25.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "account_credit" && a.p_cents === 500 &&
        a.p_note === "Pool closed early"
      ),
      "029: Add credit calls coach_change_account_credit with the amount and note",
    );
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await t.p.locator("#ac_amount").fill("5");
    await t.p.locator("#ac_note").fill("Entered twice");
    await t.p.getByRole("dialog").getByRole("button", { name: "Remove credit" })
      .click();
    await t.p.getByText("Their account credit is now $15.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "account_credit" && a.p_cents === -500),
      "029: Remove credit takes it off",
    );
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await t.p.getByRole("dialog").locator("summary", {
      hasText: "Give credits",
    }).click();
    await t.p.locator("#cr_count").fill("3");
    await t.p.getByRole("dialog").getByRole("button", { name: "Give credits" })
      .click();
    await t.p.getByText("Credits given.").waitFor();
    let lg = await t.p.evaluate(() => window.__FIXTURES.log);
    ok(
      lg.some(([k, a]) =>
        k === "grant" && a.p_user === "22222222-0000-0000-0000-000000000002" &&
        a.p_count === 3 &&
        JSON.stringify(a.p_kinds) === '["practice"]'
      ),
      "coach gives practice credits",
    );
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await t.p.getByRole("button", { name: "Give Complimentary" }).click();
    await t.p.getByText("Complimentary given.").waitFor();
    lg = await t.p.evaluate(() => window.__FIXTURES.log);
    ok(
      lg.some(([k, a]) => k === "comp" && a.p_on === true),
      "coach gives Complimentary",
    );
    ok(
      await t.p.locator("#memberlist .li").filter({ hasText: "Casey Ng" })
        .getByText("Complimentary").isVisible() &&
        await t.p.locator("#memberlist .li").filter({ hasText: "Blair Chen" })
          .getByText("Monthly").isVisible(),
      "member list shows Complimentary and plan",
    );
    await t.p.getByRole("button", { name: "Complimentary", exact: true })
      .click();
    ok(
      (await t.p.locator("#memberlist .li").count()) === 1,
      "Complimentary filter",
    );
    await t.p.getByRole("button", { name: "All", exact: true }).click();
    await t.p.getByRole("button", { name: "Last 90 days" }).waitFor();
    await t.p.getByRole("button", { name: "All time" }).click();
    await t.p.locator("#memberlist").getByText("Alex Park").waitFor();
    const directoryReads = t.calls.filter((c) => c.name === "coach_members");
    ok(
      directoryReads.at(-1).values.p_days === null,
      "All time reloads the directory without a date cutoff",
    );
    // 031: a pack bought here is refunded pro-rata from the member's credits; a TeamUp pack can only be taken back.
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    const packRow = t.p.getByRole("dialog").locator(".li").filter({
      hasText: "3 of 4 left",
    });
    await packRow.waitFor();
    ok(
      await packRow.getByRole("button", { name: "Refund" }).isVisible() &&
        !(await packRow.getByRole("button", { name: "Take back" }).count()) &&
        await t.p.getByRole("dialog").locator(".li").filter({
          hasText: "2 of 4 left",
        }).getByRole("button", {
          name: "Take back",
        }).isVisible(),
      "031: a pack bought here has Refund; a TeamUp pack keeps Take back",
    );
    await packRow.getByRole("button", { name: "Refund" }).click();
    await t.p.getByRole("dialog").getByText(/3 of 4 sessions unused/).waitFor();
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "coach_pack_refund_quote" &&
        c.values.p_credit === "cr-pack"
      ),
      "031: the member's pack opens its pro-rata refund",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Close" })
      .click();
    await done(t);

    // 16c. 030: pausing a membership. Admins pause, remove or end a pause; Stripe's renewal moves through
    // pause-membership.
    {
      const BLAIR = "33333333-0000-0000-0000-000000000003";
      const day = (n) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" })
          .format(new Date(Date.now() + n * 864e5));
      t = await page(
        browser,
        base,
        coachFixtures({
          members,
          pauses: [{
            id: "pz-1",
            user_id: BLAIR,
            name: "Blair Chen",
            starts_on: day(20),
            ends_on: day(26),
            shift_days: 7,
            note: "Travel",
            stripe: true,
          }],
          functions: { "pause-membership": { moved_days: 7 } },
        }),
        "#coach/members",
      );
      await t.p.locator("#memberlist").getByText("Blair Chen").click();
      await t.p.locator("#member-pause").getByText("Travel").waitFor();
      ok(
        /7 days/.test(await t.p.locator("#member-pause").innerText()),
        "030: admins see a member's pauses",
      );
      await t.p.locator("#pz_start").fill(day(3));
      await t.p.locator("#pz_end").fill(day(9));
      await t.p.locator("#pz_note").fill("Injury");
      await t.p.getByRole("dialog").getByRole("button", {
        name: "Pause membership",
      }).click();
      await t.p.getByText(
        "Paused for 7 days. Their renewal moved 7 days later.",
      ).waitFor();
      const lg = await t.p.evaluate(() => window.__FIXTURES.log);
      ok(
        lg.some(([k, a]) =>
          k === "pause_save" && a.p_user === BLAIR && a.p_starts === day(3) &&
          a.p_ends === day(9) &&
          a.p_note === "Injury"
        ) &&
          t.calls.some((c) =>
            c.type === "function" && c.name === "pause-membership" &&
            c.body.user_id === BLAIR
          ),
        "030: Pause membership saves it, then moves the Stripe renewal",
      );
      await t.p.locator("#memberlist").getByText("Blair Chen").click();
      await t.p.locator("#member-pause").getByRole("button", { name: "Remove" })
        .click();
      await t.p.getByText("Pause removed.").waitFor();
      ok(
        (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "pause_end" && a.p_pause === "pz-1"),
        "030: Remove calls coach_end_pause",
      );
      await done(t);
      t = await page(
        browser,
        base,
        fixtures({
          membership: {
            active: true,
            allowance: 8,
            used: 1,
            plan: "Monthly",
            status: "active",
            stripe: true,
            renews: new Date(Date.now() + 27 * 864e5).toISOString(),
            ends: false,
            pause: { starts_on: day(3), ends_on: day(9), now: false },
          },
        }),
        "#account",
      );
      await t.p.locator("#membership").waitFor();
      ok(
        /Paused .+ to .+\. Practices on those days aren't covered, and your renewal moved 7 days later\./
          .test(
            await t.p.locator("#membership").innerText(),
          ),
        "030: the member sees their pause on the Account page",
      );
      await done(t);
    }

    // 17. Payments: status filter, search, and a partial refund through refund-payment.
    const pay = (id, no, extra) => ({
      id,
      receipt_no: no,
      created_at: new Date(Date.now() - no * 1000).toISOString(),
      kind: "signup",
      description: "Practice",
      amount_cents: 1500,
      stripe_id: "pi_" + no,
      receipt_url: "https://pay.stripe.test/r/" + no,
      user_id: OTHER,
      name: "Alex Park",
      email: "alex@example.test",
      practice_id: "p-open",
      practice_starts_at: practice("p-open", 2).starts_at,
      practice_title: "Martin Luther King Jr. Pool",
      refunded_cents: 0,
      status: "paid",
      ...extra,
    });
    const payments = [
      pay("pay1", 1001, { practice_starts_at: "2026-12-10T06:30:00Z" }),
      pay("pay2", 1002, {
        refunded_cents: 750,
        credit_refunded_cents: 250,
        status: "partly_refunded",
      }),
      pay("pay3", 1003, {
        kind: "membership",
        description: "Monthly membership",
        amount_cents: 6000,
        practice_id: null,
        practice_starts_at: null,
        practice_title: null,
        name: "Blair Chen",
        email: "blair@example.test",
      }),
    ];
    t = await page(
      browser,
      base,
      coachFixtures({
        tables: { payment_list: payments },
        functions: {
          "refund-payment": { refund: "re_1", amount: 750, remaining: 750 },
        },
      }),
      "#coach",
    );
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    ok(
      !t.calls.some((c) =>
        c.table === "payment_list" || c.name === "coach_failed_payments" ||
        c.name === "coach_owed"
      ),
      "Coach Practices defers all Payments reads",
    );
    await openCoach(t.p, "Payments");
    await t.p.locator("#paylist").getByText("#1001 · Alex Park · $15")
      .waitFor();
    const paymentReads = t.calls.filter((c) => c.table === "payment_list").length;
    ok(
      paymentReads === 1 &&
        t.calls.some((c) => c.name === "coach_failed_payments") &&
        t.calls.some((c) => c.name === "coach_owed"),
      "opening Payments loads the directory, failed renewals, and outstanding charges",
    );
    ok(
      /Collected\s*\$90[\s\S]*Refunded\s*\$7\.50[\s\S]*Net\s*\$82\.50/.test(
        await t.p.locator("#paylist .totals").innerText(),
      ),
      "totals add up collected, refunded and net",
    );
    await t.p.getByRole("button", { name: "Partially refunded" }).click();
    ok(
      (await t.p.locator("#paylist .li").count()) === 1 &&
        (await t.p.locator("#paylist .chip").getByText("Refunded $10")
          .isVisible()),
      "status filter shows partly refunded payments (card and credit refunds together)",
    );
    await t.p.getByRole("button", { name: "All", exact: true }).click();
    await t.p.locator("#pay_search").fill("#1003");
    ok(
      (await t.p.locator("#paylist .li").count()) === 1 &&
        (await t.p.locator("#paylist").getByText(/Membership/).isVisible()),
      "search by receipt number",
    );
    ok(
      await t.p.locator("#pay_search").evaluate((el) => el === document.activeElement) &&
        t.calls.filter((c) => c.table === "payment_list").length ===
          paymentReads,
      "payment search keeps focus and uses the loaded list",
    );
    await t.p.locator("#pay_search").fill("");
    await t.p.locator("#pay_date").fill("2026-12-09");
    ok(
      await t.p.locator("#paylist .li").count() === 1 &&
        await t.p.locator("#paylist").getByText("#1001 · Alex Park · $15")
          .isVisible(),
      "the practice date filter uses Pacific time",
    );
    await t.p.locator("#pay_date").fill("");
    await t.p.locator("#paylist .li").filter({ hasText: "#1001" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    await t.p.locator("#r_amount").fill("15.01");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Refund",
      exact: true,
    }).click();
    await t.p.getByText("Enter an amount up to $15.").waitFor();
    ok(
      !t.calls.some((c) => c.type === "function" && c.name === "refund-payment"),
      "the refund dialog rejects amounts above the remaining balance before making a request",
    );
    await t.p.locator("#r_amount").fill("7.50");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Refund",
      exact: true,
    }).click();
    await t.p.getByText("Refunded $7.50. Stripe emails the receipt.").waitFor();
    const rc = t.calls.find((c) => c.type === "function" && c.name === "refund-payment");
    ok(
      rc && rc.body.payment_id === "pay1" && rc.body.amount_cents === 750 &&
        /^[0-9a-f-]{36}$/.test(rc.body.request_id),
      "Refund calls refund-payment with the amount and a request id",
    );
    ok(
      !(await t.p.locator("#failed-payments").count()),
      "no failed-payments list when nothing failed",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1002" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    ok(
      (await t.p.locator("#r_amount").inputValue()) === "5",
      "029: what is left to refund counts card refunds and refunds as credit",
    );
    await t.p.locator("#r_note").fill("Pool closed early");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Refund as credit",
    }).click();
    await t.p.getByText("Refunded $5 as account credit.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "refund_as_credit" && a.p_payment === "pay2" &&
        a.p_cents === 500 && a.p_note === "Pool closed early"
      ),
      "029: Refund as credit calls coach_refund_as_credit, with nothing sent to Stripe",
    );
    await done(t);

    // 17c. 031: a pack payment is refunded pro-rata: the unused sessions' share, and those sessions come off.
    {
      const packPay = pay("pay-pack", 1010, {
        kind: "pack",
        description: "Bootcamp 4-pack: Spring 2027",
        amount_cents: 6500,
        practice_id: null,
        practice_starts_at: null,
        practice_title: null,
      });
      t = await page(
        browser,
        base,
        coachFixtures({
          tables: { payment_list: [packPay] },
          packQuote: PACK_QUOTE,
          functions: {
            "refund-payment": {
              ok: true,
              already: false,
              card_cents: 4875,
              credit_cents: 0,
              sessions: 3,
            },
          },
        }),
        "#coach/payments",
      );
      await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
        "button",
        { name: "Refund" },
      ).click();
      await t.p.getByRole("dialog").getByText(/3 of 4 sessions unused/)
        .waitFor();
      const dlg = await t.p.getByRole("dialog").innerText();
      ok(
        /Alex Park has 3 of 4 sessions unused/.test(dlg) &&
          /\$48\.75 back to their card/.test(dlg) &&
          !(await t.p.locator("#r_amount").count()),
        "031: a pack's refund is worked out for the admin (3 of 4 unused: $48.75), with no amount to type",
      );
      ok(
        t.calls.some((c) =>
          c.type === "rpc" && c.name === "coach_pack_refund_quote" &&
          c.values.p_payment === "pay-pack"
        ),
        "031: the payment finds its pack",
      );
      await t.p.getByRole("dialog").getByRole("button", {
        name: "Refund",
        exact: true,
      }).click();
      await t.p.getByText(
        "Refunded $48.75 to their card. 3 unused sessions taken back.",
      ).waitFor();
      const prc = t.calls.find((c) => c.type === "function" && c.name === "refund-payment");
      ok(
        prc && prc.body.pack_purchase_id === PACK_QUOTE.purchase_id &&
          prc.body.amount_cents === undefined,
        "031: Refund asks refund-payment to refund the pack, not an amount",
      );
      await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
        "button",
        { name: "Refund" },
      ).click();
      await t.p.getByRole("dialog").getByRole("button", {
        name: "Refund as credit",
      }).click();
      await t.p.getByText(
        "Refunded $48.75 as account credit. 3 unused sessions taken back.",
      ).waitFor();
      ok(
        (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
          k === "pack_refund_as_credit" && a.p_purchase === "pp-1"
        ),
        "031: Refund as credit calls coach_refund_pack_as_credit",
      );
      await done(t);
      t = await page(
        browser,
        base,
        coachFixtures({
          tables: { payment_list: [packPay] },
          packQuote: { ...PACK_QUOTE, pending: true },
          functions: {
            "refund-payment": {
              ok: true,
              card_cents: 4875,
              credit_cents: 0,
              sessions: 3,
            },
          },
        }),
        "#coach/payments",
      );
      await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
        "button",
        { name: "Refund" },
      ).click();
      const pending = t.p.getByRole("dialog");
      await pending.getByText(/card refund is in progress/).waitFor();
      ok(
        !await pending.getByRole("button", { name: "Refund as credit" })
          .count(),
        "pack refund: a pending card refund cannot switch to account credit",
      );
      await pending.getByRole("button", { name: "Retry refund" }).click();
      await t.p.getByText(
        "Refunded $48.75 to their card. 3 unused sessions taken back.",
      ).waitFor();
      ok(
        t.calls.some((c) =>
          c.type === "function" && c.name === "refund-payment" &&
          c.body.pack_purchase_id === PACK_QUOTE.purchase_id
        ),
        "pack refund: retrying a pending one asks for the same purchase",
      );
      await done(t);
      t = await page(
        browser,
        base,
        coachFixtures({
          tables: { payment_list: [packPay] },
          packQuote: {
            ...PACK_QUOTE,
            unused: 0,
            card_cents: 0,
            problem: "Every session of this pack is used or booked, so there is nothing to refund.",
          },
        }),
        "#coach/payments",
      );
      await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
        "button",
        { name: "Refund" },
      ).click();
      await t.p.getByRole("dialog").getByText(
        "Every session of this pack is used or booked, so there is nothing to refund.",
      ).waitFor();
      ok(
        !(await t.p.getByRole("dialog").getByRole("button", { name: /^Refund/ })
          .count()),
        "031: with nothing unused, the dialog says why and offers no refund",
      );
      await done(t);
      // Its card refund failed days later: the sessions are gone, so only the amount that came back can be refunded.
      t = await page(
        browser,
        base,
        coachFixtures({
          tables: { payment_list: [packPay] },
          packQuote: {
            ...PACK_QUOTE,
            unused: 0,
            card_cents: 0,
            problem: "This pack was already refunded.",
            failed_cents: 4875,
          },
          functions: {
            "refund-payment": { refund: "re_2", amount: 4875, remaining: 0 },
          },
        }),
        "#coach/payments",
      );
      await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
        "button",
        { name: "Refund" },
      ).click();
      const failedPack = t.p.getByRole("dialog");
      await failedPack.getByText(/The card refund for this pack failed/)
        .waitFor({ timeout: 5000 }).catch(() => {});
      ok(
        await failedPack.getByText(
              /The card refund for this pack failed, so \$48\.75 is still owed\. The sessions are already off their account\./,
            ).count() === 1 &&
          await t.p.locator("#r_amount").inputValue().catch(() => "") ===
            "48.75",
        "a refunded pack whose card refund failed offers that amount again",
      );
      if (await t.p.locator("#r_amount").count()) {
        await t.p.locator("#r_amount").fill("65");
        await failedPack.getByRole("button", { name: "Refund", exact: true })
          .click();
        await t.p.getByText("Enter an amount up to $48.75.").waitFor();
        await t.p.locator("#r_amount").fill("48.75");
        await failedPack.getByRole("button", { name: "Refund", exact: true })
          .click();
        await t.p.getByText("Refunded $48.75. Stripe emails the receipt.")
          .waitFor();
        const again = t.calls.filter((c) => c.type === "function" && c.name === "refund-payment");
        ok(
          again.length === 1 && again[0].body.payment_id === "pay-pack" &&
            again[0].body.amount_cents === 4875 &&
            again[0].body.pack_purchase_id === undefined,
          "...and no more than that, as an amount of the payment",
        );
      } else ok(false, "...and no more than that, as an amount of the payment");
      await done(t);
    }

    // 17b. More than 1,000 payments: the project returns 1,000 rows per request, so the list is read in pages.
    const many = Array.from(
      { length: 1500 },
      (_, i) => pay("pm" + (i + 1), i + 1),
    );
    t = await page(
      browser,
      base,
      coachFixtures({ tables: { payment_list: many } }),
      "#coach/payments",
    );
    await t.p.locator("#paylist .totals").waitFor();
    ok(
      /Collected\s*\$22,500/.test(
        await t.p.locator("#paylist .totals").innerText(),
      ),
      "Payments totals count all 1,500 payments, not just the first 1,000",
    );
    await t.p.locator("#pay_search").fill("1499");
    ok(
      await t.p.locator("#paylist").getByText("#1499 · Alex Park · $15")
        .isVisible(),
      "the oldest payments can still be found and refunded",
    );
    await done(t);

    // 27. Failed membership renewals: coaches see each one and where Stripe is with it; players are told to fix it.
    const day = 864e5,
      iso = (d) => new Date(Date.now() + d * day).toISOString();
    const failedPayments = [
      {
        id: 1,
        user_id: OTHER,
        name: "Alex Park",
        email: "alex@example.test",
        plan: "Monthly",
        amount_cents: 6000,
        first_failed_at: iso(-2),
        last_failed_at: iso(-1),
        attempts: 2,
        next_attempt_at: iso(3),
        reason: "Your card was declined.",
        status: "retrying",
        resolved_at: null,
        covered_until: iso(-1),
      },
      {
        id: 2,
        user_id: OTHER,
        name: "Blair Chen",
        email: "blair@example.test",
        plan: "Quarterly",
        amount_cents: 16500,
        first_failed_at: iso(-20),
        last_failed_at: iso(-10),
        attempts: 4,
        next_attempt_at: null,
        reason: null,
        status: "gave_up",
        resolved_at: iso(-10),
        covered_until: null,
      },
      {
        id: 3,
        user_id: OTHER,
        name: "Casey Diaz",
        email: "casey@example.test",
        plan: "Monthly",
        amount_cents: 6000,
        first_failed_at: iso(-30),
        last_failed_at: iso(-30),
        attempts: 1,
        next_attempt_at: null,
        reason: null,
        status: "paid",
        resolved_at: iso(-28),
        covered_until: null,
      },
    ];
    t = await page(
      browser,
      base,
      coachFixtures({ failedPayments, tables: { payment_list: payments } }),
      "#coach/payments",
    );
    await t.p.locator("#failed-payments").getByText("Alex Park · Monthly · $60")
      .waitFor();
    const fp = await t.p.locator("#failed-payments").innerText();
    ok(
      /1 membership still being retried/.test(fp) &&
        /Failed .*2 attempts.*not covering practices.*Your card was declined/i
          .test(fp) &&
        /Retrying · next try/.test(fp),
      "a renewal Stripe is still retrying: attempts, reason, next try, and that it no longer covers practices",
    );
    ok(
      /Retries ended .* membership ended/.test(fp) &&
        /Casey Diaz[\s\S]*Paid /.test(fp),
      "given up and paid in the end are shown too",
    );
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_failed_payments"),
      "the list comes from coach_failed_payments",
    );
    await done(t);
    const pastDue = {
      active: true,
      allowance: 8,
      used: 1,
      plan: "Monthly",
      billing: "subscription",
      source: "stripe",
      stripe: true,
      status: "past_due",
      renews: iso(20),
      ends: false,
      covered_until: iso(0.5),
      credits: [],
    };
    t = await page(
      browser,
      base,
      fixtures({ membership: pastDue }),
      "#practices",
    );
    const warn = t.p.locator(".need.bad").filter({
      hasText: "Your membership payment didn't go through",
    });
    await warn.waitFor();
    ok(
      /covers practices until/.test(await warn.innerText()) &&
        await warn.getByRole("link", { name: "Fix it" }).isVisible(),
      "practices page: payment failed, covered until when, and where to fix it",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({ membership: pastDue }),
      "#account",
    );
    await t.p.locator("#membership").waitFor();
    ok(
      await t.p.locator("#membership").getByText(
        /Your last payment didn't go through\. Stripe will try again/,
      )
        .isVisible() &&
        await t.p.locator("#membership").getByRole("button", {
          name: "Manage billing",
        }).isVisible(),
      "Account page: still covered for now, with Manage billing to update the card",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        membership: {
          ...pastDue,
          active: false,
          allowance: 0,
          covered_until: iso(-0.5),
        },
      }),
      "#account",
    );
    await t.p.locator("#membership").waitFor();
    ok(
      await t.p.locator("#membership").getByText(
        /isn't covering practices right now/,
      ).isVisible(),
      "after the day of cover, the Account page says it is not covering practices",
    );
    await done(t);
    // An Annual bought by bank whose payment failed days later (my_membership.bank_failed): the player has left
    // Checkout long ago, so both pages say so until they buy again.
    const bankFailed = { plan: "Annual", at: iso(-1) };
    const carryOver = {
      active: true,
      allowance: 8,
      used: 0,
      plan: "Monthly",
      billing: "once",
      source: "teamup",
      stripe: false,
      status: "active",
      renews: iso(30),
      ends: true,
      credits: [],
      bank_failed: bankFailed,
    };
    t = await page(
      browser,
      base,
      fixtures({ membership: carryOver }),
      "#practices",
    );
    const bankWarn = t.p.locator(".need.bad").filter({
      hasText: "bank payment for your Annual membership didn't go through",
    });
    await bankWarn.waitFor();
    ok(
      /hasn't started/.test(await bankWarn.innerText()) &&
        await bankWarn.getByRole("link", { name: "Buy again" }).isVisible(),
      "practices page: the Annual bank payment failed, the membership hasn't started, and where to buy it again",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({ membership: carryOver }),
      "#account",
    );
    await t.p.locator("#membership").waitFor();
    ok(
      await t.p.locator("#membership").getByText(
        /bank payment for your Annual membership didn't go through.*card or another bank account/,
      ).isVisible(),
      "Account page, still covered: the failed bank payment, and to buy again by card or another bank account",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        membership: {
          active: false,
          allowance: 0,
          used: 0,
          credits: [],
          bank_failed: bankFailed,
        },
      }),
      "#account",
    );
    await t.p.locator("#membership").waitFor();
    ok(
      await t.p.locator("#membership").getByText(
        /bank payment for your Annual membership didn't go through/,
      )
        .isVisible(),
      "Account page, no membership: the failed bank payment is shown too",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({ membership: { ...carryOver, bank_failed: null } }),
      "#practices",
    );
    await t.p.locator("main").waitFor();
    ok(
      !(await t.p.getByText(/bank payment for your .* didn't go through/)
        .count()),
      "no failed bank payment: no notice",
    );
    await done(t);

    // 18. Setup: rules with who changed them last, tiers, agreements, memberships, pools, coaches.
    const setupFixtures = coachFixtures();
    setupFixtures.tables.settings[0].updated_by = OTHER;
    t = await page(browser, base, setupFixtures, "#coach");
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    ok(
      !t.calls.some((c) => c.name === "coach_staff_invites" || c.name === "coach_discount_codes"),
      "Coach Practices defers Setup-only requests",
    );
    await openCoach(t.p, "Setup");
    await t.p.getByRole("heading", { name: "Prices and rules" }).waitFor();
    ok(
      t.calls.some((c) => c.name === "coach_staff_invites") &&
        t.calls.some((c) => c.name === "coach_discount_codes"),
      "opening Setup loads the staff invitations and discount codes",
    );
    // 20261222070000: the pause switch asks first, saves the note, and says what resuming did.
    const pauseBox = t.p.locator("#pause");
    await pauseBox.getByLabel("Note players see (optional)").fill(
      "Back by 9 PM.",
    );
    await pauseBox.getByRole("button", { name: "Pause bookings and payments" })
      .click();
    await t.p.getByRole("button", { name: "Pause", exact: true }).click();
    await pauseBox.getByText(/^Paused since /).waitFor();
    await t.p.getByRole("button", { name: "Resume bookings and payments" })
      .click();
    await t.p.getByText("Resumed. 2 held spots got back the time lost.")
      .waitFor();
    // The page reads its settings again after the message shows.
    await pauseBox.getByRole("button", { name: "Pause bookings and payments" }).waitFor();
    const pauseLog = (await t.p.evaluate(() => window.__FIXTURES.log || []))
      .filter((x) => x[0] === "bookings_paused")
      .map((x) => x[1]);
    ok(
      pauseLog.length === 2 && pauseLog[0].p_paused === true &&
        pauseLog[0].p_note === "Back by 9 PM." &&
        pauseLog[1].p_paused === false,
      "setup: an admin pauses bookings with a note after confirming, then resumes them",
    );
    for (const name of ["Agreements", "Memberships", "Pools", "Coaches"]) {
      ok(
        await t.p.getByRole("heading", { name, exact: true }).isVisible(),
        "setup: " + name,
      );
    }
    ok(
      !(await t.p.getByRole("heading", { name: "Tiers", exact: true }).count()),
      "setup: tiers hidden while they are off",
    );
    // Feature switches: off by default, turned on by the club's admins, and the screens follow without a reload.
    const featuresBox = t.p.locator("#features");
    ok(
      /Player tiers/.test(await featuresBox.innerText()) &&
        await featuresBox.locator(".li", { hasText: "Player tiers" }).getByText("Off", { exact: true }).isVisible(),
      "setup: Features lists player tiers, off to begin with",
    );
    await featuresBox.getByRole("button", { name: "Turn on player tiers" }).click();
    await t.p.getByRole("heading", { name: "Tiers", exact: true }).waitFor();
    await t.p.getByRole("button", { name: "Add tier" }).click();
    const tierForm = await t.p.getByRole("dialog").innerText();
    ok(
      /Can sign up/.test(tierForm) && !/price|included/i.test(tierForm),
      "setup: a tier has no price or included practices, which the database refuses",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await openCoach(t.p, "Members");
    await t.p.getByRole("button", { name: "Drop In", exact: true }).first().waitFor();
    await openCoach(t.p, "Setup");
    await featuresBox.getByRole("button", { name: "Turn off player tiers" }).click();
    await featuresBox.getByRole("button", { name: "Turn on player tiers" }).waitFor();
    const featureLog = (await t.p.evaluate(() => window.__FIXTURES.log || [])).filter((x) => x[0] === "features");
    ok(
      JSON.stringify(featureLog.map((x) => x[1].p_features)) === '[{"tiers":true},{"tiers":false}]' &&
        !(await t.p.getByRole("heading", { name: "Tiers", exact: true }).count()),
      "setup: turning player tiers off hides them again",
    );
    // Complimentary is given on the Members tab and never sold: no price, no "null practices", and no Edit that can't
    // save.
    const plansBox = t.p.locator("section").filter({
      has: t.p.getByRole("heading", { name: "Memberships", exact: true }),
    });
    const compRow = plansBox.locator(".li").filter({
      hasText: "Complimentary",
    });
    const compText = await compRow.innerText();
    ok(
      /never for sale/.test(compText) &&
        !/null/.test(await plansBox.innerText()) &&
        !(await compRow.getByRole("button", { name: "Edit" }).count()),
      'setup lists Complimentary as given by a coach, with no Edit and no "null practices": ' +
        compText.replace(/\s+/g, " "),
    );
    ok(
      await t.p.getByText(/Last changed .* by Alex Park/).isVisible(),
      "settings show the last editor even after they leave staff",
    );
    ok(
      (await t.p.locator("#c_full_refund_hours").inputValue()) === "24" &&
        (await t.p.locator("#c_cancel_hours").inputValue()) === "3" &&
        (await t.p.locator("#c_late_refund_pct").inputValue()) === "50",
      "refund rules: full until 24 h, 50% until 3 h",
    );
    await t.p.locator("#c_late_refund_pct").fill("40");
    await t.p.locator("#c_full_refund_hours").fill("2");
    await t.p.getByRole("button", { name: "Save", exact: true }).click();
    await t.p.getByText("Full refunds must end before (or when) refunds end.")
      .waitFor();
    ok(
      (await t.p.locator("#c_late_refund_pct").inputValue()) === "40" &&
        !t.calls.some((c) => c.type === "table" && c.table === "settings" && c.kind === "update"),
      "a rejected Setup save preserves the draft and sends no update",
    );
    await t.p.locator("#c_full_refund_hours").fill("24");
    ok(
      (await t.p.locator("#c_late_booking_hours").inputValue()) === "72",
      "028: setup shows how long after the start people can still book (72 hours)",
    );
    await t.p.locator("#c_late_booking_hours").fill("48");
    await t.p.locator("#c_cap_tie_days").fill("10");
    ok(
      (await t.p.locator("#c_pack_price").inputValue()) === "65" &&
        (await t.p.locator("#c_pack_sessions").inputValue()) === "4" &&
        await t.p.locator("#c_pack_on_sale").isChecked(),
      "031: setup shows the bootcamp pack's price, sessions and that it is on sale",
    );
    ok(
      (await t.p.locator("#c_pack_bootcamp").inputValue()) === "",
      "031: setup has a name for the bootcamp the pack is sold for",
    );
    ok(
      /Players only see the pack while a bootcamp is on the schedule/.test(
        await t.p.locator("#pack-schedule-note").innerText(),
      ),
      "pack: setup says players only see the pack while a bootcamp is scheduled",
    );
    await t.p.locator("#c_pack_price").fill("70");
    await t.p.locator("#c_pack_bootcamp").fill("  Spring 2027 ");
    await t.p.locator("#c_pack_on_sale").uncheck();
    await t.p.getByRole("button", { name: "Save", exact: true }).click();
    await t.p.getByText("Saved.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].late_booking_hours)) === 48,
      "028: admins change the late-booking window",
    );
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].cap_tie_days)) === 10,
      "tournaments: admins change how many days tie for first in a cap number clash",
    );
    ok(
      await t.p.evaluate(() => {
        const st = window.__FIXTURES.tables.settings[0];
        return st.pack_price_cents === 7000 && st.pack_sessions === 4 &&
          st.pack_on_sale === false;
      }),
      "031: admins change the pack price and take it off sale",
    );
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].pack_bootcamp)) === "Spring 2027",
      "031: admins name the next bootcamp, so everyone may buy its pack",
    );
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].late_refund_pct)) === 40,
      "coach changes the late refund percentage",
    );
    const st2 = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
    ok(
      st2.promo_hold_minutes === 30 && st2.olympic_club_cents === 2000 &&
        st2.auto_promote_hours === 3 &&
        st2.quiet_start === "20:00" && st2.quiet_end === "09:00",
      "saving keeps the Olympic Club price, automatic promotion and quiet hours",
    );
    await t.p.locator("section").filter({ hasText: "Agreements" }).locator(".li").filter({ hasText: "Privacy policy" })
      .getByRole("button", { name: "Publish" }).click();
    await t.p.locator("#ag_url").fill("https://tsunamipolo.org/privacy");
    await t.p.getByRole("dialog").getByRole("button", { name: "Publish" })
      .click();
    await t.p.getByText(/Published\. Players see it on their Account page/).waitFor();
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_publish_agreement"),
      "coach publishes a privacy policy",
    );
    // The USA Water Polo agreement is two statements to tick and no text: a new version keeps them unless the coach
    // edits them.
    const agreementRow = t.p.locator("section").filter({
      hasText: "Agreements",
    }).locator(".li").filter({
      hasText: "USA Water Polo",
    });
    ok(
      !(await agreementRow.getByText(/no text yet/).count()),
      "agreements: one made of statements is not flagged as having no text",
    );
    await agreementRow.getByRole("button", { name: "New version" }).click();
    ok(
      (await t.p.locator("#ag_statements").inputValue()) ===
        USAW.statements.join("\n"),
      "agreements: a new version starts from the current statements, one per line",
    );
    ok(
      await t.p.getByLabel("Statements for members, one per line")
        .isVisible() &&
        (await t.p.locator("#ag_trial_statements").inputValue()) === "" &&
        await t.p.locator("#ag_ask_again").isChecked(),
      "agreements: the USA Water Polo agreement also has a box for players on a trial, and asks everyone again by default",
    );
    await t.p.locator("#ag_statements").fill(
      USAW.statements[0] + "\n\n  " + USAW.statements[1] + " Changed.  \n",
    );
    await t.p.locator("#ag_trial_statements").fill(
      "Trial one.\n  Trial two. \n\n",
    );
    await t.p.locator("#ag_ask_again").uncheck();
    await t.p.getByRole("dialog").getByRole("button", { name: "Publish" })
      .click();
    await t.p.getByText(
      /Published\. Earlier agreements still count; new players agree to this version\./,
    ).waitFor();
    const pubUsaw = t.calls.filter((c) =>
      c.type === "rpc" && c.name === "coach_publish_agreement" &&
      c.values.p_kind === "usa_water_polo"
    ).pop();
    ok(
      pubUsaw &&
        JSON.stringify(pubUsaw.values.p_statements) ===
          JSON.stringify([
            USAW.statements[0],
            USAW.statements[1] + " Changed.",
          ]),
      "agreements: publishing a new USA Water Polo version sends its statements, one per non-empty line, trimmed",
    );
    ok(
      JSON.stringify(pubUsaw.values.p_trial_statements) ===
          JSON.stringify(["Trial one.", "Trial two."]) &&
        pubUsaw.values.p_ask_again === false,
      "agreements: ...and the trial statements, and whether to ask everyone again",
    );
    const priv = t.calls.find((c) =>
      c.type === "rpc" && c.name === "coach_publish_agreement" &&
      c.values.p_kind === "privacy"
    );
    ok(
      priv && Array.isArray(priv.values.p_statements) &&
        priv.values.p_statements.length === 0 &&
        JSON.stringify(priv.values.p_trial_statements) === "[]" &&
        priv.values.p_ask_again === true,
      "agreements: an agreement with no statements publishes none, and a first version has nobody to ask again",
    );
    await agreementRow.getByRole("button", { name: "Fix text" }).click();
    const fixDialog = t.p.getByRole("dialog");
    ok(
      await fixDialog.getByText(USAW.statements[0], { exact: true })
        .isVisible() &&
        await fixDialog.getByText(
          "To change the statements, publish a new version.",
          { exact: true },
        ).isVisible() &&
        !(await t.p.locator("#ag_statements").count()),
      "agreements: Fix text shows the statements but changes them only through a new version",
    );
    await fixDialog.getByRole("button", { name: "Close" }).click();
    // Staff added by email before they have an account: waits until they sign up and confirm that email.
    const coachesBox = t.p.locator("section").filter({
      has: t.p.getByRole("heading", { name: "Coaches", exact: true }),
    });
    await coachesBox.getByRole("button", { name: "Add staff by email" })
      .click();
    await t.p.getByRole("dialog").getByLabel("Email").fill("not an email");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Add",
      exact: true,
    }).click();
    await t.p.getByText("Enter an email address.").waitFor();
    ok(
      !t.calls.some((c) => c.type === "rpc" && c.name === "coach_invite_staff"),
      "adding staff by email needs an email address before anything is saved",
    );
    await t.p.getByRole("dialog").getByLabel("Email").fill(
      " New.Admin@Example.com ",
    );
    await t.p.getByRole("dialog").getByLabel("Access").selectOption("admin");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Add",
      exact: true,
    }).click();
    await t.p.getByText(
      "Added. new.admin@example.com becomes an admin after signing up and confirming that email.",
    )
      .waitFor();
    const inv = t.calls.find((c) => c.type === "rpc" && c.name === "coach_invite_staff");
    ok(
      inv && inv.values.p_email === "new.admin@example.com" &&
        inv.values.p_role === "admin",
      "an admin adds staff by email: the email in lower case and the level go to the database",
    );
    const waitRow = coachesBox.locator(".li").filter({
      hasText: "new.admin@example.com",
    });
    await waitRow.waitFor();
    ok(
      await coachesBox.getByRole("heading", { name: "Waiting to sign up" })
        .isVisible() &&
        /Admin once they sign up and confirm this email · added by Jamie Rivera/
          .test(await waitRow.innerText()),
      "the Coaches panel lists who is waiting to sign up, with their level and who added them",
    );
    await coachesBox.getByRole("button", {
      name: "Cancel staff access waiting for new.admin@example.com",
    }).click();
    await t.p.getByText("Canceled.").waitFor();
    await waitRow.waitFor({ state: "detached" });
    ok(
      !(await coachesBox.getByRole("heading", { name: "Waiting to sign up" })
        .count()),
      "an admin cancels staff access that is waiting, and the list empties",
    );
    await done(t);

    // 19. Brought over from TeamUp, not confirmed yet: banner, prefilled details, inclusive gender and pronouns, TeamUp
    // history.
    const prefilled = {
      ...DETAILS,
      gender: "Woman",
      pronouns: "",
      usaw_expires: null,
      profile_confirmed_at: null,
    };
    const teamup = [{
      name: "Jamie Rivera",
      attendances: [
        {
          starts_at: "2026-11-20T02:45:00Z",
          class_type: "Water Polo Practice",
          venue: "MLK Pool",
          status: "attended",
        },
        {
          starts_at: "2026-11-13T02:45:00Z",
          class_type: "Water Polo Practice",
          venue: "MLK Pool",
          status: "late cancelled",
        },
        {
          starts_at: "2025-03-01T02:45:00Z",
          class_type: "Water Polo Practice",
          venue: "MLK Pool",
          status: "registered",
        },
      ],
      invoices: [{
        date: "2026-11-01",
        description: "Membership Purchase: Monthly Membership - Recurring",
        total_cents: 4500,
        refunds_cents: 0,
        status: "Paid",
      }],
      memberships: [],
    }];
    // The same TeamUp records as my_history returns them, after one practice in this app.
    const tuMember = "Membership: Monthly Membership - Recurring";
    const hist = {
      sessions: [
        {
          source: "app",
          starts_at: "2026-12-02T02:45:00Z",
          what: "Practice",
          venue: "MLK Pool",
          role: "field",
          status: "came",
          paid_with: "stripe",
          amount_cents: 1500,
        },
        {
          source: "teamup",
          starts_at: "2026-11-20T02:45:00Z",
          what: "Water Polo Practice",
          venue: "MLK Pool",
          role: null,
          status: "came",
          paid_with: tuMember,
          amount_cents: null,
        },
        {
          source: "teamup",
          starts_at: "2026-11-13T02:45:00Z",
          what: "Water Polo Practice",
          venue: "MLK Pool",
          role: null,
          status: "late cancel",
          paid_with: tuMember,
          amount_cents: null,
        },
        {
          source: "teamup",
          starts_at: "2025-03-01T02:45:00Z",
          what: "Water Polo Practice",
          venue: "MLK Pool",
          role: null,
          status: "came",
          paid_with: "Drop in",
          amount_cents: null,
        },
      ],
      payments: [{
        source: "teamup",
        at: "2026-11-01T00:00:00Z",
        description: "Membership Purchase: Monthly Membership - Recurring",
        kind: "teamup",
        amount_cents: 4500,
        refunded_cents: 0,
        status: "paid",
        receipt_url: null,
      }],
      teamup_memberships: [{
        membership: "Monthly Membership - Recurring",
        type: "recurring plan",
        status: "cancelled",
        start_date: "2025-02-01",
        expiration_date: null,
      }],
      totals: {
        came: 3,
        booked: 0,
        cancelled: 1,
        late_cancels: 1,
        no_shows: 0,
        first_came: "2025-03-01T02:45:00Z",
        last_came: "2026-12-02T02:45:00Z",
        from_teamup: 3,
        paid_cents: 4500,
        refunded_cents: 0,
      },
    };
    t = await page(
      browser,
      base,
      fixtures({
        teamup,
        hist,
        tables: {
          profiles: [{
            id: ME,
            email: "me@example.test",
            ...prefilled,
            role: "player",
            stripe_customer_id: null,
            created_at: "2026-01-01T00:00:00Z",
          }],
        },
      }),
    );
    await t.p.locator("#first-run").getByText("Check the details we brought over from TeamUp").waitFor();
    ok(
      !(await t.p.getByText(/Connect your TeamUp/i).count()),
      "TeamUp history is connected without asking",
    );
    await t.p.getByRole("link", { name: "Check: your details" }).click();
    await t.p.locator("#details").getByText(/We brought these over from TeamUp/)
      .waitFor();
    ok(
      (await t.p.getByLabel("Street address").inputValue()) === "1 Main St" &&
        (await t.p.locator("#a_gender input[value=Woman]").isChecked()),
      "details are prefilled from TeamUp",
    );
    const gchoices = await t.p.locator("#a_gender .choice").allInnerTexts();
    ok(
      [
        "Woman",
        "Man",
        "Non-binary",
        "Genderqueer",
        "Two-Spirit",
        "Trans",
        "Questioning",
        "Prefer not to answer",
      ].every(
        (x) => gchoices.includes(x),
      ),
      "gender offers many identities and Prefer not to answer",
    );
    const pchoices = await t.p.locator("#a_pronouns .choice").allInnerTexts();
    ok(
      [
        "she/her",
        "he/him",
        "they/them",
        "she/they",
        "they/she",
        "he/they",
        "they/he",
        "Any pronouns",
        "Use my name",
        "Prefer not to answer",
      ].every((x) => pchoices.includes(x)),
      "pronouns offer mixed sets, any, use my name and Prefer not to answer",
    );
    await t.p.locator("#a_gender").getByText("Genderqueer", { exact: true })
      .click();
    await t.p.locator("#a_gender").getByLabel("Or in your own words").fill(
      "butch",
    );
    await t.p.locator("#a_pronouns").getByText("they/them", { exact: true })
      .click();
    await t.p.locator("#a_pronouns").getByText("Prefer not to answer", {
      exact: true,
    }).click();
    ok(
      !(await t.p.locator("#a_pronouns input[value='they/them']").isChecked()),
      "Prefer not to answer clears the other choices",
    );
    await t.p.getByLabel("Legal / USA Water Polo name (optional)").fill("  Private Example  ");
    // A first try with a field missing: the database says what's missing. They fix it and tap Confirm again, without
    // leaving the field first. The button must answer that first tap (it used to stay off until the box lost focus).
    // Reloads take 1.5 s here, as on a phone, so they type while the page is still reloading.
    await t.p.evaluate(() => {
      window.__FIXTURES.slowReads = 1500;
    });
    await t.p.getByRole("button", { name: "Confirm my details" }).click();
    await t.p.getByText(
      "Please fill in: USA Water Polo membership expiration date.",
    ).waitFor();
    await t.p.locator("#a_usaw_expires").fill("2027-08-31");
    const tapped = await t.p.getByRole("button", { name: "Confirm my details" })
      .click({ timeout: 3000 }).then(
        () => true,
        () => false,
      );
    ok(
      tapped,
      "after a failed confirm, the button works on the first tap while the player is still in the field they fixed",
    );
    if (!tapped) {
      await t.p.locator("#a_usaw_expires").blur();
      await t.p.getByRole("button", { name: "Confirm my details" }).click();
    }
    await t.p.getByText("Thanks, you're all set. Go pick a practice.").waitFor();
    await t.p.evaluate(() => {
      window.__FIXTURES.slowReads = 0;
    });
    const saved = await t.p.evaluate(() => window.__FIXTURES.saved);
    ok(
      saved.gender === "Woman, Genderqueer, butch" &&
        saved.pronouns === "Prefer not to answer" &&
        saved.usaw_expires === "2027-08-31" && saved.legal_name === "Private Example",
      "several genders, own words and Prefer not to answer are saved: " +
        saved.gender + " / " + saved.pronouns,
    );
    ok(
      !("marketing_preference" in saved) &&
        !(await t.p.getByText(/team news by email/i).count()),
      "the details form no longer asks about team news by email",
    );
    const tp = (await t.p.locator("#history").innerText()).replace(
      /\s*\n\s*/g,
      "\n",
    );
    ok(
      await t.p.locator("#history .chip", { hasText: /^Attended$/ }).count() ===
          3 &&
        !(await t.p.locator("#history .chip", { hasText: /^came$/ }).count()),
      "each session they attended says Attended, not the database's code",
    );
    ok(
      /Practice history/.test(tp) && /here and in TeamUp/.test(tp) &&
        /\n3\nAttended\n/.test(tp) &&
        /Feb 2025\nSince/.test(tp) && /\nTeamUp\n/.test(tp) &&
        /\nLate cancel\n/.test(tp),
      "practice history shows sessions here and in TeamUp together, with how many they attended and since when" +
        (process.env.DEBUG ? JSON.stringify(tp) : ""),
    );
    const pp = await t.p.locator("section.panel").filter({
      has: t.p.getByRole("heading", { name: "Payment history" }),
    })
      .innerText();
    ok(
      /\$45/.test(pp) && /TeamUp/.test(pp) && /in TeamUp/.test(pp),
      "payment history includes TeamUp payments, marked TeamUp",
    );
    await done(t);

    // 20. The USA Water Polo agreement: both statements must be ticked before I agree.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          agreement_acceptances: [{
            user_id: ME,
            agreement_id: "ag-coc1",
            accepted_at: "2026-12-02T00:00:00Z",
          }],
        },
      }),
      "#account",
    );
    const usaw = t.p.locator("#agreements .li").filter({
      hasText: "USA Water Polo membership",
    });
    await usaw.waitFor();
    ok(
      await usaw.getByText(
        "I have an active USA Water Polo membership or trial.",
      ).isVisible() &&
        await usaw.getByText(/register for the trial at least two days before/)
          .isVisible(),
      "both USA Water Polo statements are shown word for word",
    );
    const agreeBtn = usaw.getByRole("button", { name: "I agree" });
    ok(
      await agreeBtn.isDisabled(),
      "I agree is off until the statements are ticked",
    );
    await usaw.getByText("I have an active USA Water Polo membership or trial.")
      .click();
    ok(await agreeBtn.isDisabled(), "one statement is not enough");
    await usaw.getByText(/register for the trial at least two days before/)
      .click();
    await agreeBtn.click();
    await usaw.getByText(/^Agreed /).waitFor();
    ok(
      JSON.stringify(await t.p.evaluate(() => window.__FIXTURES.checked)) ===
        "[1,2]",
      "accept_agreement gets both statement numbers",
    );
    await done(t);

    // 20b. A new player agrees to both in one go, on a slow phone network: the code of conduct shows "Agreed" straight
    // away, and the USA Water Polo boxes and button work while the page is still reloading (the row used to keep a
    // greyed-out "I agree" while they were ticking, so it looked like the first agreement hadn't saved).
    t = await page(
      browser,
      base,
      fixtures({ tables: { agreement_acceptances: [] } }),
      "#account",
    );
    const cocRow = t.p.locator("#agreements .li").filter({
      hasText: "Team code of conduct",
    });
    const usawRow = t.p.locator("#agreements .li").filter({
      hasText: "USA Water Polo membership",
    });
    await usawRow.waitFor();
    await t.p.evaluate(() => {
      window.__FIXTURES.slowReads = 3000;
    });
    await cocRow.getByRole("button", { name: "I agree" }).click();
    await t.p.getByText("Thanks, saved.").waitFor();
    await usawRow.getByText(
      "I have an active USA Water Polo membership or trial.",
    ).click();
    const agreedNow = await cocRow.getByText(/^Agreed /).waitFor({
      timeout: 1500,
    }).then(() => true, () => false);
    ok(
      agreedNow,
      "the code of conduct shows Agreed straight away, even while the page reloads and the player is ticking the next one",
    );
    await usawRow.getByText(/register for the trial at least two days before/)
      .click();
    const tappedU = await usawRow.getByRole("button", { name: "I agree" })
      .click({ timeout: 3000 }).then(
        () => true,
        () => false,
      );
    ok(
      tappedU,
      "...and the USA Water Polo I agree works on the first tap once both are ticked",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.slowReads = 0;
    });
    await done(t);

    // 20c. Version 2 of the USA Water Polo agreement: the player says whether they have a membership or a trial and
    // ticks only that choice's statements.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          current_agreements: [fixtures().tables.current_agreements[0], USAW2],
          agreements: [USAW],
          agreement_acceptances: [{
            user_id: ME,
            agreement_id: "ag-coc1",
            accepted_at: "2026-12-02T00:00:00Z",
          }],
        },
      }),
      "#account",
    );
    const usaw2 = t.p.locator("#agreements .li").filter({
      hasText: "USA Water Polo membership",
    });
    await usaw2.waitFor();
    const agree2 = usaw2.getByRole("button", { name: "I agree" });
    ok(
      await usaw2.getByText("Which describes you?").isVisible() &&
        !(await usaw2.locator("input[type=checkbox]").count()) &&
        await agree2.isDisabled(),
      "trial choice: the player chooses first, and nothing can be ticked or agreed before that",
    );
    await usaw2.getByLabel("I have a USA Water Polo membership").check();
    ok(
      await usaw2.getByText("I have an active USA Water Polo membership.", {
        exact: true,
      }).isVisible() &&
        !(await usaw2.getByText(/two days before/).count()) &&
        await agree2.isDisabled(),
      "trial choice: a member sees only their one statement, still to tick",
    );
    await usaw2.getByText("I have an active USA Water Polo membership.", {
      exact: true,
    }).click();
    ok(
      !(await agree2.isDisabled()),
      "trial choice: ticking it unlocks I agree",
    );
    await usaw2.getByLabel("I'm using a USA Water Polo trial").check();
    ok(
      await usaw2.getByText(
        "I have registered, or will register, for a USA Water Polo trial membership.",
        {
          exact: true,
        },
      ).isVisible() &&
        await usaw2.getByText(USAW.statements[1], { exact: true })
          .isVisible() &&
        !(await usaw2.getByText("I have an active USA Water Polo membership.", {
          exact: true,
        }).count()) &&
        await agree2.isDisabled(),
      "trial choice: switching to a trial shows the two trial statements, word for word, none ticked yet",
    );
    await usaw2.getByText(
      "I have registered, or will register, for a USA Water Polo trial membership.",
      {
        exact: true,
      },
    ).click();
    ok(
      await agree2.isDisabled(),
      "trial choice: one trial statement is not enough",
    );
    await usaw2.getByText(USAW.statements[1], { exact: true }).click();
    await agree2.click();
    await usaw2.getByText(/^Agreed /).waitFor();
    const acc2 = t.calls.filter((c) => c.type === "rpc" && c.name === "accept_agreement").pop();
    ok(
      acc2 && acc2.values.p_on_trial === true &&
        JSON.stringify(acc2.values.p_checked) === "[1,2]" &&
        acc2.values.p_agreement === "ag-usaw2",
      "trial choice: agreeing sends the choice and both trial statement numbers",
    );
    ok(
      await usaw2.getByText("I'm using a USA Water Polo trial", { exact: true })
        .isVisible() &&
        !(await usaw2.getByRole("radio").count()),
      "trial choice: once agreed, the row says which they chose",
    );
    await done(t);

    // 20d. A player who agreed to version 1 is not asked again when version 2 keeps earlier agreements.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          current_agreements: [fixtures().tables.current_agreements[0], USAW2],
          agreements: [USAW],
        },
      }),
      "#account",
    );
    const usaw2b = t.p.locator("#agreements .li").filter({
      hasText: "USA Water Polo membership",
    });
    await usaw2b.waitFor();
    ok(
      await usaw2b.getByText(/^Agreed Dec [12], 2026 · version 1$/)
        .isVisible() &&
        !(await usaw2b.getByRole("button", { name: "I agree" }).count()) &&
        !(await usaw2b.getByText("Which describes you?").count()),
      "trial choice: an earlier agreement that still counts shows as agreed, with its version, and asks nothing",
    );
    ok(
      !t.calls.some((c) => c.type === "rpc" && c.name === "accept_agreement"),
      "trial choice: nothing is agreed for them",
    );
    await done(t);

    // 21. A spot opened and the membership covers it: Claim spot, no payment.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          signups: [
            signup("s-claim", "p-open", {
              promoted_at: new Date().toISOString(),
              amount_cents: 0,
              hold_expires_at: new Date(Date.now() + 30 * 6e4).toISOString(),
            }),
          ],
        },
      }),
    );
    await t.p.getByText("A spot opened, claim it.").waitFor();
    ok(
      !(await t.p.locator(".need").getByRole("button", { name: /Pay/ })
        .count()),
      "a covered spot asks to claim, not pay",
    );
    ok(
      /Claim it before then to keep it\. That's (29|30) minutes from now\./.test(
        await t.p.locator("#p-p-open .pay").textContent(),
      ),
      "a short hold says how many minutes are left",
    );
    await t.p.locator(".need").getByRole("button", { name: "Claim spot" })
      .click();
    await t.p.getByText("You're in.", { exact: true }).waitFor();
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "claim_held_spot"),
      "Claim spot goes through claim_held_spot",
    );
    await t.p.locator("#p-p-open .just-in").getByRole("heading", { name: "You got the spot!" }).waitFor();
    ok(
      await t.p.locator("#p-p-open").evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        return top >= 0 && top < innerHeight / 2;
      }),
      'claiming from the top of the page brings the practice into view, with "You got the spot!"',
    );
    const way = await t.p.locator("#p-p-open").getByRole("link", { name: "Directions" }).getAttribute("href");
    ok(
      /^https:\/\/(maps\.apple\.com\/\?daddr=|www\.google\.com\/maps\/dir\/\?api=1&destination=)\S+$/.test(way),
      "Directions opens the phone's maps at the pool's address",
    );
    await done(t);

    // 22. USA Water Polo expiry before the practice: a warning, and signing up still works.
    const warning =
      "Your USA Water Polo membership expires before this practice. Renew it before then so you're covered.";
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-open": { via: "stripe", amount: 1500, warning } },
      }),
    );
    await t.p.locator("#p-p-open").getByText(warning).waitFor();
    ok(
      await t.p.locator("#p-p-open").getByRole("button", {
        name: "Reserve a field spot",
      }).isEnabled(),
      "the USA Water Polo warning never blocks signing up",
    );
    await done(t);

    // 23. A membership carried over from TeamUp: renew now, starting when it ends; credits listed.
    t = await page(
      browser,
      base,
      fixtures({
        membership: {
          active: true,
          allowance: 8,
          used: 2,
          plan: "Monthly",
          billing: "subscription",
          source: "teamup",
          stripe: false,
          status: "active",
          renews: "2027-01-19T08:00:00Z",
          ends: true,
          credits: [{
            id: "c1",
            kinds: ["bootcamp"],
            left: 2,
            granted: 4,
            expires_on: null,
            note: "TeamUp 4-Pack",
          }],
        },
        terms: {
          "plan-m": { starts_at: "2027-01-19T08:00:00Z" },
          "plan-q": { starts_at: "2027-01-19T08:00:00Z" },
          "plan-a": { starts_at: "2027-01-19T08:00:00Z" },
        },
      }),
      "#account",
    );
    await t.p.locator("#membership").getByText(/Carried over from TeamUp/)
      .waitFor();
    ok(
      (await t.p.locator("#membership").getByRole("button", { name: "Renew" })
            .count()) === 3 &&
        await t.p.locator("#membership").getByText(
          /Starts Jan 19(, 2027)?, when your current membership ends/,
        ).first()
          .isVisible(),
      "renewing starts when the TeamUp membership ends" +
        (process.env.DEBUG ? JSON.stringify(await t.p.locator("#membership").innerText()) : ""),
    );
    ok(
      await t.p.locator("#membership").getByText("2 credits for bootcamps")
        .isVisible(),
      "bootcamp credits are listed as bootcamp-only",
    );
    await done(t);

    // 24. Olympic Club: one list of 13 spots at $20. Bootcamps need a price.
    t = await page(browser, base, coachFixtures(), "#coach");
    await t.p.getByRole("button", { name: "Add Olympic Club" }).click();
    ok(
      (await t.p.locator("#p_fc").inputValue()) === "13" &&
        !(await t.p.locator("#p_gc").count()) &&
        (await t.p.locator("#p_fee").inputValue()) === "20",
      "Olympic Club form: 13 spots, no goalie list, $20",
    );
    await t.p.locator("#p_title").fill("The Olympic Club");
    await t.p.locator("#p_date").fill(
      new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10),
    );
    await t.p.getByRole("button", { name: "Add session" }).click();
    await t.p.getByText("Olympic Club session added.").waitFor();
    added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
    ok(
      added.kind === "olympic_club" && added.field_cap === 13 &&
        added.goalie_cap === 0 && added.fee_cents === 2000,
      "Olympic Club session saved with 13 spots and $20",
    );
    await t.p.getByRole("button", { name: "Add bootcamp" }).click();
    await t.p.locator("#p_name").fill("Beginner Bootcamp");
    await t.p.locator("#p_date").fill(
      new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10),
    );
    await t.p.getByRole("button", { name: "Add bootcamp" }).last().click();
    await t.p.getByText("Set a price (0 for free).").waitFor();
    await t.p.locator("#p_fee").fill("20");
    await t.p.getByRole("button", { name: "Add bootcamp" }).last().click();
    await t.p.getByText("Bootcamp added.").waitFor();
    added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
    ok(
      added.kind === "bootcamp" && added.name === "Beginner Bootcamp" &&
        added.fee_cents === 2000,
      "a bootcamp needs a price and is saved with its name",
    );
    await done(t);

    // 25. Roster: how each spot was paid, pronouns, medical notes, and the USA Water Polo warning for coaches.
    const rfx = coachFixtures({
      usawWarnings: [{
        signup_id: "s-c1",
        practice_id: "p-open",
        user_id: OTHER,
        warning: "Your USA Water Polo membership expires before this practice.",
      }],
      coachSignups: [
        signup("s-c2", "p-open", {
          user_id: OTHER,
          status: "confirmed",
          paid_via: "teamup",
          amount_cents: 0,
        }),
      ],
    });
    Object.assign(rfx.tables.profiles.find((x) => x.id === OTHER), {
      pronouns: "they/them",
      medical_notes: "Asthma",
      usaw_expires: "2026-12-14",
    });
    t = await page(browser, base, rfx, "#practices");
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Coach tools ⌄",
    }).click();
    await t.p.locator("#p-p-open").getByText("Booked in TeamUp").waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("Alex P. (they/them)").first()
        .isVisible() ||
        await t.p.locator("#p-p-open").getByText(/\(they\/them\)/).first()
          .isVisible(),
      "roster shows pronouns to coaches",
    );
    ok(
      await t.p.locator("#p-p-open").getByText(
        /USA Water Polo expires 2026-12-14, before this practice\. Follow up/,
      )
        .first().isVisible(),
      "coaches see the USA Water Polo warning on the signup",
    );
    ok(
      await t.p.locator("#p-p-open").getByText("Medical: Asthma").first()
        .isVisible(),
      "coaches see medical notes on the roster",
    );
    await done(t);

    // 25b. USA Water Polo status from the monthly export: a notice for the player, status lines for coaches, never a
    // block.
    const withStatus = (fx, status) => {
      Object.assign(fx.tables.profiles[0], {
        usaw_status: status,
        usaw_status_as_of: "2026-12-15",
      });
      return fx;
    };
    const usawNotice =
      "USA Water Polo shows your membership as Action Required (as of Dec 15, 2026). Sign in at USA Water Polo to finish it so you're covered at practice.";
    t = await page(
      browser,
      base,
      withStatus(fixtures(), "Action Required"),
      "#account",
    );
    await t.p.getByText(usawNotice).waitFor();
    ok(
      await t.p.locator("#usaw-status").isVisible(),
      "account: a status that needs action shows the USA Water Polo notice, word for word",
    );
    await done(t);
    t = await page(browser, base, withStatus(fixtures(), "Lapsed"), "#account");
    await t.p.locator("#details").waitFor();
    ok(
      !(await t.p.locator("#usaw-status").count()) &&
        !(await t.p.getByText("shows your membership as").count()),
      "account: a status that is not Action Required, Unpaid or Invalid shows no notice",
    );
    await done(t);
    // 25c. Two USA Water Polo memberships: the player is asked which is theirs (Account page), pointed there from the
    // booking screen, never blocked.
    const choice = [{
      number: "900111",
      birthday: "1990-03-04",
      expires: "2027-08-31",
      status: "Active",
      membership_type: "Adult",
    }, {
      number: "800222",
      birthday: "1990-03-05",
      expires: "2026-06-30",
      status: "Lapsed",
      membership_type: "Adult",
    }];
    const withChoice = (fx) => {
      fx.tables.profiles[0].usaw_choice = choice;
      return fx;
    };
    const choiceText = "USA Water Polo has two memberships for you. Which one is yours?";
    const pointerText = "USA Water Polo has two memberships for you. Which one is yours? Choose";
    t = await page(browser, base, withChoice(fixtures()), "#practices");
    await t.p.locator("#p-p-open").waitFor();
    const pointer = t.p.locator(".need").filter({
      hasText: "USA Water Polo has two memberships for you",
    });
    ok(
      (await pointer.innerText()).replace(/\s+/g, " ").trim() === pointerText,
      "booking screen: the pointer reads word for word",
    );
    ok(
      await pointer.getByRole("link", { name: /^Choose/ }).getAttribute(
        "href",
      ) === "#account",
      "booking screen: the pointer links to the Account page",
    );
    ok(
      await t.p.locator("#p-p-open").getByRole("button", {
        name: "Reserve a field spot",
      }).isEnabled(),
      "booking screen: the pointer never blocks booking",
    );
    await t.p.setViewportSize({ width: 320, height: 640 });
    ok(
      !(await widerThanScreen(t.p)),
      "booking screen: the pointer fits a 320-pixel phone",
    );
    await done(t);
    // three memberships: the count as a word (two reads exactly as above)
    const choice3 = [...choice, {
      number: "700333",
      birthday: "1990-03-06",
      expires: "2025-06-30",
      status: "Lapsed",
      membership_type: "Adult",
    }];
    const withChoice3 = (fx) => {
      fx.tables.profiles[0].usaw_choice = choice3;
      return fx;
    };
    t = await page(browser, base, withChoice3(fixtures()), "#practices");
    await t.p.locator("#p-p-open").waitFor();
    const pointer3 = t.p.locator('.need[data-k="usawchoice"]');
    ok(
      (await pointer3.innerText()).replace(/\s+/g, " ").trim() ===
        "USA Water Polo has three memberships for you. Which one is yours? Choose",
      "booking screen: with three memberships the pointer says three, word for word",
    );
    ok(
      await pointer3.getByRole("link", { name: /^Choose/ }).getAttribute(
        "href",
      ) === "#account",
      "booking screen: the three-membership pointer links to the Account page",
    );
    await done(t);
    t = await page(browser, base, withChoice3(fixtures()), "#account");
    const qcard3 = t.p.locator("#usaw-choice");
    await qcard3.waitFor();
    ok(
      await qcard3.getByText(
        "USA Water Polo has three memberships for you. Which one is yours?",
        { exact: true },
      )
        .isVisible() &&
        await qcard3.getByRole("button", { name: "This one is mine" })
            .count() === 3,
      "account: with three memberships the card says three, word for word, with a button for each",
    );
    ok(
      await qcard3.getByText(
        "If they're all yours, you can ask USA Water Polo to combine them.",
        { exact: true },
      )
        .isVisible() &&
        !(await qcard3.getByText("If both are yours", { exact: false })
          .count()),
      "account: with three memberships the footnote says all, not both",
    );
    await done(t);
    t = await page(browser, base, fixtures(), "#practices");
    await t.p.locator("#p-p-open").waitFor();
    ok(
      !(await t.p.getByText("USA Water Polo has two memberships for you")
        .count()),
      "booking screen: no question, no pointer",
    );
    await done(t);
    t = await page(browser, base, fixtures(), "#account");
    await t.p.locator("#details").waitFor();
    ok(
      !(await t.p.locator("#usaw-choice").count()),
      "account: no question, no card",
    );
    await done(t);
    t = await page(browser, base, withChoice(fixtures()), "#account");
    const qcard = t.p.locator("#usaw-choice");
    await qcard.waitFor();
    ok(
      await qcard.getByText("USA Water Polo", { exact: true }).first()
        .isVisible() &&
        await qcard.getByText(choiceText, { exact: true }).isVisible(),
      "account: the card shows its title and text word for word",
    );
    ok(
      await qcard.getByText(
        "If both are yours, you can ask USA Water Polo to combine them.",
        { exact: true },
      )
        .isVisible(),
      "account: the card shows its footnote word for word",
    );
    ok(
      await qcard.getByRole("button", { name: "This one is mine" }).count() ===
        2,
      "account: one This one is mine button per membership",
    );
    const rows = (await qcard.locator(".li").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
    ok(
      rows.length === 2 && rows[0].includes("900111") &&
        rows[0].includes("Mar 4, 1990") &&
        rows[0].includes("Aug 31, 2027") &&
        rows[1].includes("800222") && rows[1].includes("Mar 5, 1990") &&
        rows[1].includes("Jun 30, 2026"),
      "account: each membership shows its number, birthday and expiry: " +
        rows.join(" | "),
    );
    const names = await qcard.getByRole("button", { name: "This one is mine" })
      .evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
    ok(
      names.length === 2 && names[0] !== names[1] &&
        names[0].includes("900111") && names[1].includes("800222"),
      "account: the two buttons have different accessible names, each with its number: " +
        names.join(" | "),
    );
    await t.p.setViewportSize({ width: 320, height: 640 });
    ok(
      !(await widerThanScreen(t.p)),
      "account: the question card fits a 320-pixel phone",
    );
    await qcard.locator(".li").nth(1).getByRole("button", {
      name: "This one is mine",
    }).click();
    await t.p.getByText("Thanks. Your USA Water Polo membership is saved.")
      .waitFor();
    await t.p.locator("#usaw-choice").waitFor({ state: "detached" });
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "choose_usawp_membership" &&
        c.values.p_number === "800222"
      ),
      "account: tapping a membership sends its number to choose_usawp_membership",
    );
    ok(
      !(await t.p.locator("#usaw-choice").count()),
      "account: the card is gone after choosing",
    );
    const usawLine = await t.p.locator("#details .kv").filter({
      hasText: "USA Water Polo",
    }).locator("b").innerText();
    ok(
      /^800222 · (until|expired) Jun 30, 2026$/.test(usawLine),
      "account: the details show the chosen number and its expiry: " + usawLine,
    );
    await done(t);
    // the two errors choose_usawp_membership gives a signed-in player show beside the choice
    for (
      const [mine, error] of [[
        [{ number: "111111" }],
        "That membership is not one of yours.",
      ], [
        null,
        "There is nothing to choose.",
      ]]
    ) {
      t = await page(browser, base, withChoice(fixtures()), "#account");
      await t.p.locator("#usaw-choice").waitFor();
      // the question changed since the page loaded (a fresh import, or the player chose in another tab)
      await t.p.evaluate((q) => {
        window.__FIXTURES.tables.profiles[0].usaw_choice = q;
      }, mine);
      await t.p.locator("#usaw-choice .li").nth(1).getByRole("button", {
        name: "This one is mine",
      }).click();
      const refusal = t.p.locator(".fault").getByText(error, {
        exact: true,
      });
      await refusal.waitFor({ timeout: 5000 }).catch(() => {});
      ok(
        await refusal.isVisible(),
        "account: choosing shows the error " + error,
      );
      await done(t);
    }
    const statusWarning =
      "USA Water Polo shows your membership as Unpaid (as of Dec 15, 2026). Sign in at USA Water Polo to finish it so you're covered at practice.";
    t = await page(
      browser,
      base,
      withStatus(
        fixtures({
          prices: {
            "p-open": { via: "stripe", amount: 1500, warning: statusWarning },
          },
        }),
        "Unpaid",
      ),
    );
    await t.p.locator("#p-p-open").getByText(statusWarning).waitFor();
    ok(
      !(await t.p.locator("#p-p-open").getByText("Update your expiration date")
        .count()),
      "practice card: the status warning has no expiry-date link",
    );
    ok(
      await t.p.locator("#p-p-open").getByRole("button", {
        name: "Reserve a field spot",
      }).isEnabled(),
      "practice card: the status warning never blocks signing up",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        prices: { "p-open": { via: "stripe", amount: 1500, warning } },
      }),
    );
    await t.p.locator("#p-p-open").getByText("Update your expiration date")
      .waitFor();
    await done(t);
    const sfx = coachFixtures({
      usawWarnings: [{
        signup_id: "s-c1",
        practice_id: "p-open",
        user_id: OTHER,
        warning: statusWarning,
      }],
      members: [
        member(OTHER, "Alex", "Park", {
          usaw_number: "123456",
          usaw_expires: "2027-06-30",
          usaw_status: "Action Required",
          usaw_status_as_of: "2026-12-15",
        }),
        member("33333333-0000-0000-0000-000000000003", "Blair", "Chen", {
          usaw_number: "654321",
          usaw_expires: "2027-06-30",
          usaw_status: "Active",
          usaw_status_as_of: "2026-12-15",
        }),
        member("55555555-0000-0000-0000-000000000005", "Dana", "Wu", {
          usaw_number: "777001",
          usaw_expires: "2027-06-30",
          usaw_choice_pending: true,
          usaw_choice_count: 2,
        }),
        member("66666666-0000-0000-0000-000000000006", "Eli", "Fox", {
          usaw_number: "777101",
          usaw_expires: "2027-06-30",
          usaw_choice_pending: true,
          usaw_choice_count: 3,
        }),
      ],
    });
    Object.assign(sfx.tables.profiles.find((x) => x.id === OTHER), {
      usaw_status: "Unpaid",
      usaw_status_as_of: "2026-12-15",
    });
    t = await page(browser, base, sfx, "#practices");
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Coach tools ⌄",
    }).click();
    await t.p.locator("#p-p-open").getByText(
      "USA Water Polo: Unpaid. Follow up with them.",
    ).first().waitFor();
    ok(
      !(await t.p.locator("#p-p-open").getByText(/USA Water Polo expires/)
        .count()),
      "coach roster: the status line replaces the expiry text",
    );
    await done(t);
    const unpaidFx = coachOnly();
    for (const r of unpaidFx.staffRoster) {
      Object.assign(r, {
        usaw_status: "Unpaid",
        usaw_status_as_of: "2026-12-15",
        warning: null,
      });
    }
    t = await page(browser, base, unpaidFx, "#practices");
    await t.p.locator("#p-p-done").getByRole("button", {
      name: "Roster and attendance ⌄",
    }).click();
    await t.p.locator("#p-p-done").getByText(
      "USA Water Polo: Unpaid. Follow up with them.",
    ).waitFor();
    ok(
      true,
      "coach (not admin) roster: the status line shows from the roster's usaw_status",
    );
    await done(t);
    const ciUnpaid = checkinFx(20);
    Object.assign(ciUnpaid.staffRoster.find((r) => r.signup_id === "r-now"), {
      usaw_status: "Unpaid",
      usaw_status_as_of: "2026-12-15",
      warning: null,
    });
    t = await page(browser, base, ciUnpaid, "#checkin/p-now");
    const ciRow = t.p.locator('[data-k="ci:r-now"]');
    await ciRow.waitFor();
    ok(
      await ciRow.locator(".chip.warn", { hasText: "USA Water Polo" })
        .isVisible(),
      "check-in: a status that needs action shows the chip even with no expiry warning",
    );
    await ciRow.locator(".ci-name").click();
    await ciRow.getByText("USA Water Polo: Unpaid. Follow up with them.")
      .waitFor();
    ok(
      !(await ciRow.getByText(/USA Water Polo expires/).count()),
      "check-in: the expanded row shows the status line, not the expiry text",
    );
    await done(t);
    t = await page(browser, base, sfx, "#coach");
    await openCoach(t.p, "Members");
    await t.p.locator("#memberlist").getByText("Blair Chen").waitFor();
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    const sdet = await t.p.getByRole("dialog").innerText();
    ok(
      /123456 · expires 2027-06-30 · Action Required \(as of Dec 15, 2026\)/
        .test(sdet),
      "Members: the status and its date follow the number",
    );
    await t.p.keyboard.press("Escape");
    await t.p.getByRole("button", { name: "USAWP needs action", exact: true })
      .click();
    const expiredList = await t.p.locator("#memberlist").innerText();
    ok(
      expiredList.includes("Alex Park") && !expiredList.includes("Blair Chen"),
      "Members: the USAWP needs action filter also finds a status that needs action",
    );
    await t.p.getByRole("button", {
      name: "USAWP: player to choose",
      exact: true,
    }).click();
    const chooseList = await t.p.locator("#memberlist").innerText();
    ok(
      chooseList.includes("Dana Wu") && !chooseList.includes("Alex Park") &&
        !chooseList.includes("Blair Chen"),
      "Members: the USAWP: player to choose filter lists only players with a question waiting",
    );
    await t.p.locator("#memberlist").getByText("Dana Wu").click();
    ok(
      (await t.p.getByRole("dialog").innerText()).includes(
        "USA Water Polo: two memberships, waiting for the player to choose",
      ),
      "Members: a player with a question waiting shows it on the member page",
    );
    ok(
      await t.p.getByRole("dialog").locator(".kv > span").getByText(
        "USA Water Polo",
        { exact: true },
      ).count() === 1,
      "Members: the question is a line under the USA Water Polo row, not a second USA Water Polo row",
    );
    await t.p.keyboard.press("Escape");
    await t.p.locator("#memberlist").getByText("Eli Fox").click();
    ok(
      (await t.p.getByRole("dialog").innerText()).includes(
        "USA Water Polo: three memberships, waiting for the player to choose",
      ),
      "Members: a question with three memberships says three on the member page",
    );
    await t.p.keyboard.press("Escape");
    await t.p.getByRole("button", { name: "All", exact: true }).click();
    await t.p.locator("#memberlist").getByText("Blair Chen").click();
    ok(
      !(await t.p.getByRole("dialog").innerText()).includes(
        "waiting for the player to choose",
      ),
      "Members: no question line for a player with nothing to choose",
    );
    await done(t);

    // 26. TeamUp upload: files read in the browser, imported in order and in chunks, then Finish import.
    const BOM = "﻿";
    const custCsv = BOM +
      'Full Name,Email,Gender,Phone Number,Customer Issues,Gender\r\n"Rivera, Jamie",Jamie@Example.test ,Woman,4155550100,"line one\nline two",Male\r\nNo Email Person,,,,,\r\n';
    // TeamUp's Dec 2026 layout for Customer Memberships ("Customer Name", "Customer Email", "Membership Name").
    const memCsv = BOM +
      "Customer Name,Customer Email,Other Active,Membership Name,Type,Status,Payment Processor,Purchase Date,Start Date,Expiration Date\r\n" +
      "Jamie Rivera,jamie@example.test,,Monthly Membership - Recurring,recurring,active,Stripe,2026-11-20,2026-11-20,\r\n";
    const attRows = Array.from(
      { length: 1201 },
      (_, i) =>
        `Pat Doe,pat@example.test,2026-11-${
          String(1 + (i % 28)).padStart(2, "0")
        },6:45 p.m.,Water Polo Practice,MLK Pool,"Coach A, Coach B",Drop in,,Attended`,
    );
    const attCsv = BOM +
      "Customer,Email,Date,Time,Class Type,Venue,Instructors,Booking Method,Membership,Status\n" +
      attRows.join("\n") + "\n";
    const emailsCsv = "Name,Email\nNo Email Person,nep@example.test\n";
    const tuPeople = [
      {
        id: "tu1",
        name: "Jamie Rivera",
        email: "jamie@example.test",
        other_names: [],
        phone: "4155550100",
        birthday: null,
        birthday_left_out: false,
        usaw_number: null,
        odd_usaw: false,
        notes: null,
        in_customer_list: true,
        events_count: 40,
        last_seen: "2026-11-20T02:45:00Z",
        linked_user: ME,
        linked_name: "Jamie Rivera",
        linked_email: "me@example.test",
        linked_at: "2026-12-01T00:00:00Z",
        linked_by_coach: false,
        no_auto_link: false,
        applied: {},
        entitlements: {
          membership: {
            plan: "Monthly",
            ends: "2027-01-19T08:00:00Z",
            complimentary: false,
          },
          credits: [],
          notes: [],
          skipped: [],
          credit_balance_cents: 0,
        },
        flags: [],
      },
      {
        id: "tu2",
        name: "No Email Person",
        email: null,
        other_names: [],
        phone: null,
        birthday: null,
        birthday_left_out: true,
        usaw_number: "12",
        odd_usaw: true,
        notes: null,
        in_customer_list: true,
        events_count: 3,
        last_seen: null,
        linked_user: null,
        linked_name: null,
        linked_email: null,
        linked_at: null,
        linked_by_coach: false,
        no_auto_link: false,
        applied: null,
        entitlements: {
          membership: null,
          credits: [{ count: 2, kinds: ["bootcamp"] }],
          notes: [],
          skipped: [],
          credit_balance_cents: 0,
        },
        flags: ["no email", "birthday left out: TeamUp had them under 18"],
      },
    ];
    // A long-time TeamUp regular with no account here yet: 70 sessions, all of them shown in the TeamUp tab (021).
    const tuSessions = Array.from(
      { length: 70 },
      (_, i) => ({
        source: "teamup",
        starts_at: new Date(Date.UTC(2026, 10, 20, 2, 45) - i * 7 * 864e5)
          .toISOString(),
        what: "Water Polo Practice",
        venue: "MLK Pool",
        role: null,
        status: i === 2 ? "no-show" : "came",
        paid_with: "Drop in",
        amount_cents: null,
      }),
    );
    const tuHist = {
      attendances: [],
      invoices: [],
      memberships: [],
      sessions: tuSessions,
      teamup_memberships: [],
      account_credits: [],
      payments: [{
        source: "teamup",
        at: "2026-11-01T00:00:00Z",
        description: "Class Registration: Water Polo Practice",
        kind: "teamup",
        amount_cents: 1500,
        refunded_cents: 0,
        status: "paid",
        receipt_url: null,
      }],
      totals: {
        came: 69,
        no_shows: 1,
        late_cancels: 0,
        first_came: tuSessions[69].starts_at,
        from_teamup: 70,
        paid_cents: 1500,
        refunded_cents: 0,
      },
    };
    // 030: possible duplicates, merged only when a coach presses Merge.
    const side = (id, name, email, sessions, extra) => ({
      id,
      name,
      email,
      other_names: [],
      also_emails: [],
      phone: "4155550100",
      birthday: null,
      in_customer_list: true,
      sessions,
      first_session: "2024-01-10T02:45:00Z",
      last_session: "2026-11-20T02:45:00Z",
      active_memberships: [],
      linked: false,
      linked_name: null,
      ...extra,
    });
    tuPeople.push({
      ...tuPeople[0],
      id: "tu3",
      name: "Jamie R. Rivera",
      email: "jamie.r@example.test",
      linked_user: null,
      linked_name: null,
      linked_email: null,
      events_count: 4,
      flags: [],
      also_emails: [],
    });
    const tuDupes = [
      {
        a: side("tu1", "Jamie Rivera", "jamie@example.test", 40, {
          linked: true,
          linked_name: "Jamie Rivera",
          active_memberships: ["Monthly Membership - Recurring"],
        }),
        b: side("tu3", "Jamie R. Rivera", "jamie.r@example.test", 4),
        matches: ["same name", "same phone number"],
        differences: ["two different emails"],
        can_merge: true,
      },
      {
        a: side("tu4", "Sam Same", "sam1@example.test", 2),
        b: side("tu5", "Sam Same", "sam2@example.test", 9),
        matches: ["same name"],
        differences: ["different birthdays", "two different emails"],
        can_merge: true,
      },
      {
        a: side("tu6", "Dana Diff", "dana1@example.test", 1, {
          linked: true,
          linked_name: "Dana One",
        }),
        b: side("tu7", "Dana Diff", "dana2@example.test", 1, {
          linked: true,
          linked_name: "Dana Two",
        }),
        matches: ["same name"],
        differences: [
          "two different emails",
          "connected to two different accounts",
        ],
        can_merge: false,
      },
    ];
    t = await page(
      browser,
      base,
      coachFixtures({
        tuPeople,
        tuHist,
        tuDupes,
        tuSummary: {
          imports: [{
            kind: "customer_list",
            file: "customer_list.csv",
            rows: 2,
            at: "2026-12-12T18:00:00Z",
          }],
          people: 2,
          connected: 1,
          without_email: 1,
          future_registrations: 10,
          unmatched_registrations: [{
            name: "Pat Doe",
            email: "pat@example.test",
            starts_at: "2026-12-20T02:45:00Z",
            class_type: "Water Polo Practice",
            venue: "MLK Pool",
          }],
        },
      }),
      "#coach/teamup",
    );
    await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor();
    ok(
      await t.p.getByText(
        /1 future TeamUp booking with no matching session here/,
      ).isVisible(),
      "lists future TeamUp bookings with no session here",
    );
    ok(
      !t.calls.some((c) => c.name === "coach_members" || c.name === "coach_teamup_history"),
      "the TeamUp overview defers the member directory and individual history",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = "coach_members";
    });
    await t.p.locator("#tulist").getByText("No Email Person").click();
    await t.p.waitForFunction(() => window.__heldRpcs.coach_members?.length === 1);
    await openCoach(t.p, "Practices");
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = null;
      window.__releaseRpc("coach_members");
    });
    ok(
      !(await t.p.getByRole("dialog").count()),
      "a delayed TeamUp lookup cannot reopen the person dialog after navigation",
    );
    await openCoach(t.p, "TeamUp");
    await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor();
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "customer_list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
      {
        name: "unrecognized.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Not a TeamUp export\n"),
      },
    ]);
    await t.p.getByText(
      "unrecognized.csv doesn't look like a TeamUp export. Nothing was imported.",
    ).waitFor();
    ok(
      !t.calls.some((c) => c.name === "coach_teamup_import" || c.name === "coach_teamup_sync"),
      "a batch with an unrecognized file is rejected before importing any file",
    );
    await t.p.locator("#app:not(.busy) #tu_files").waitFor();
    await t.p.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = function () {
        if (this.name !== "slow_customer_list.csv") return read.call(this);
        return new Promise((resolve) => {
          window.__resumeTeamUpRead = () => resolve(read.call(this));
        });
      };
    });
    const beforeOverlap = t.calls.filter((c) => c.name === "coach_teamup_import_begin").length;
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "slow_customer_list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
    ]);
    await t.p.waitForFunction(() => window.__resumeTeamUpRead);
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "second_customer_list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
    ]);
    await t.p.evaluate(() => window.__resumeTeamUpRead());
    await t.p.getByRole("dialog").getByText(/Customer List/).waitFor();
    ok(
      t.calls.filter((c) => c.name === "coach_teamup_import_begin").length ===
        beforeOverlap + 1,
      "a second file selection cannot start another import while the first file read is pending",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Keep" }).click();
    await t.p.locator("#app:not(.busy) #tu_files").waitFor();
    const beginBeforePreflight = t.calls.filter((c) => c.name === "coach_teamup_import_begin").length;
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "customer_list_a.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
      {
        name: "customer_list_b.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
    ]);
    await t.p.getByText(
      "Choose only one Customer List report at a time. Nothing was imported.",
    ).waitFor();
    await t.p.locator("#app:not(.busy) #tu_files").setInputFiles([
      {
        name: "broken.csv",
        mimeType: "text/csv",
        buffer: Buffer.from('Full Name,Email\n"Broken,b@example.test'),
      },
    ]);
    await t.p.getByText(
      "The CSV ends inside a quoted field. Nothing was imported.",
    ).waitFor();
    ok(
      t.calls.filter((c) => c.name === "coach_teamup_import_begin").length ===
        beginBeforePreflight,
      "duplicate reports and malformed CSV are rejected before creating a staged run",
    );
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "empty_credits.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Balance,Email\n"),
      },
    ]);
    await t.p.getByRole("dialog").waitFor();
    await t.p.evaluate(() => {
      window.__FIXTURES.teamupPublishError = {
        code: "P0001",
        message: "A staged report is missing a chunk.",
      };
      window.__FIXTURES.teamupStatusError = {
        message: "Network request failed.",
      };
    });
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Publish reports",
    }).click();
    await t.p.locator(".fault").getByText("A staged report is missing a chunk.")
      .waitFor();
    ok(
      true,
      "a rejected publication shows the database error even when its status lookup fails",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.teamupPublishError = null;
      window.__FIXTURES.teamupStatusError = null;
    });
    const chunksBeforeEmpty = t.calls.filter((c) => c.name === "coach_teamup_import_chunk").length;
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "empty_credits.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Balance,Email\n"),
      },
    ]);
    const beforePublish = t.calls.filter((c) => c.name === "coach_teamup_import_publish").length;
    await t.p.getByRole("dialog").getByText(
      /An empty replacement report will clear/,
    ).waitFor();
    ok(
      t.calls.filter((c) => c.name === "coach_teamup_import_publish").length ===
        beforePublish,
      "empty files wait for explicit approval",
    );
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Publish reports",
    }).click();
    await t.p.getByText("Account Credits: 0 rows").waitFor();
    const emptyManifest = await t.p.evaluate(() => window.__FIXTURES.teamupManifest[0]);
    ok(
      emptyManifest.row_count === 0 && emptyManifest.chunk_count === 0 &&
        emptyManifest.columns.join(",") === "Balance,Email" &&
        t.calls.filter((c) => c.name === "coach_teamup_import_chunk").length ===
          chunksBeforeEmpty,
      "header-only reports send their headers for server validation and publish without fake chunks",
    );
    const importsBeforeBatch = await t.p.evaluate(() => (window.__FIXTURES.imports || []).length);
    await t.p.locator("#tu_files").setInputFiles([
      {
        name: "attendances.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(attCsv),
      },
      {
        name: "missing_emails.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(emailsCsv),
      },
      {
        name: "customer_list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(custCsv),
      },
      {
        name: "customer_memberships.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(memCsv),
      },
    ]);
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Publish reports",
    }).click();
    await t.p.getByText(/All Attendances: 1,201 rows/).waitFor({
      timeout: 20000,
    });
    const imps = await t.p.evaluate(
      (start) => window.__FIXTURES.imports.slice(start),
      importsBeforeBatch,
    );
    ok(
      imps.map((i) => i.kind).join(",") ===
        "customer_list,emails,memberships,attendances,attendances,attendances",
      "files are imported Customer List first, then the emails file (so sessions without an email land under it), then the rest: " +
        imps.map((i) => i.kind).join(","),
    );
    const m0 = imps.find((i) => i.kind === "memberships").first;
    ok(
      m0["Customer Email"] === "jamie@example.test" &&
        m0["Membership Name"] === "Monthly Membership - Recurring",
      "TeamUp's newer Customer Memberships layout is recognised and sent as it is",
    );
    ok(
      imps.filter((i) => i.kind === "attendances").map((i) => i.n + ":" + i.replace).join(",") ===
        "500:true,500:false,201:false",
      "1,201 rows go in chunks of 500, replacing only on the first",
    );
    const c0 = imps[0].first;
    ok(
      c0["Gender"] === "Woman" && c0["Gender (2)"] === "Male",
      'a repeated column name keeps its first column (the Customer List\'s gender), the second becomes "Gender (2)"',
    );
    ok(
      c0["Full Name"] === "Rivera, Jamie" &&
        c0["Email"] === "Jamie@Example.test " &&
        c0["Customer Issues"] === "line one\nline two" &&
        !Object.keys(c0).some((k) => k.startsWith("﻿")),
      "CSV parsing: byte-order mark, quoted commas and line breaks",
    );
    ok(
      imps.find((i) => i.kind === "attendances").first.Instructors ===
        "Coach A, Coach B",
      "quoted commas inside a row",
    );
    ok(
      await t.p.getByText(
        /All Attendances: 1,201 rows · 2 rows for people with no email left out: give them an email below, then upload All Attendances again/,
      ).isVisible(),
      "sessions left out for people with no email are counted, with what to do",
    );
    ok(
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import_publish") &&
        t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import_status") &&
        !t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import") &&
        await t.p.getByText(
          /3 future bookings matched to sessions · 2 accounts newly connected/,
        ).isVisible(),
      "the staged upload queues an atomic publication, polls its status, and never calls the old import RPC",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.teamupWorkerStalled = true;
    });
    await t.p.getByRole("button", { name: "Check import status" }).click();
    await t.p.locator("#tu_status").getByText(
      /The TeamUp publication worker is stalled/,
    ).waitFor();
    ok(
      true,
      "the TeamUp status check distinguishes a stalled worker from a healthy queued run",
    );
    ok(
      await t.p.getByText(/Emails that didn't match anyone/).isVisible() &&
        await t.p.getByText("All Attendances: 1,201 rows").isVisible(),
      "emails that matched nobody are listed; counts read 1,201",
    );
    ok(
      await t.p.getByText(
        /1 already used by another TeamUp person \(see Possible duplicates\)/,
      ).isVisible(),
      "an email another TeamUp person already has is sent to Possible duplicates, not merged",
    );
    ok(
      !(await t.p.locator("#tulist").innerText()).includes("null"),
      "no stray text under the people list",
    );
    await t.p.locator("#tulist").getByText("No Email Person").waitFor();
    ok(
      !(await t.p.locator("#tulist").getByText("Jamie Rivera").count()),
      "Needs a look shows only people with flags",
    );
    await t.p.locator("#tulist").getByText("No Email Person").click();
    ok(
      await t.p.getByRole("dialog").getByText(
        /Left out \(TeamUp had them under 18\)/,
      ).isVisible() &&
        await t.p.getByRole("dialog").getByText(/2 credits for bootcamps/)
          .isVisible(),
      "person details: birthday left out, bootcamp credits carried over",
    );
    await t.p.getByRole("dialog").locator("summary", {
      hasText: "TeamUp history",
    }).click();
    const tuBox = t.p.getByRole("dialog").locator(".mhist");
    await tuBox.getByRole("button", { name: "Show more (45 more)" }).waitFor();
    ok(
      (await tuBox.locator(".list").first().locator(".li").count()) === 25 &&
        /69\s*Attended/.test(await tuBox.innerText()),
      "a TeamUp person's history opens with the 25 most recent of all 70 sessions and their totals",
    );
    await tuBox.getByRole("button", { name: "Show more (45 more)" }).click();
    ok(
      (await tuBox.locator(".list").first().locator(".li").count()) === 70 &&
        t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_history"),
      "...and Show more shows every one: no limit per person",
    );
    await t.p.locator("#tu_email").fill("nep@example.test");
    await t.p.getByRole("button", { name: "Save email" }).click();
    await t.p.getByText("Email saved.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "set_email" && a.p_customer === "tu2" &&
        a.p_email === "nep@example.test"
      ),
      "coach gives a TeamUp person an email",
    );
    await t.p.getByRole("button", { name: "Everyone" }).click();
    await t.p.locator("#tulist").getByText("Jamie Rivera").click();
    await t.p.getByRole("dialog").getByText(/Monthly until Jan 19, 2027/)
      .waitFor();
    await t.p.getByRole("dialog").getByRole("button", { name: "Disconnect" })
      .click();
    await t.p.getByRole("dialog").filter({ hasText: "taken back" }).getByRole(
      "button",
      { name: "Disconnect" },
    ).click();
    await t.p.getByText("Disconnected.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "unlink" && a.p_customer === "tu1"),
      "coach disconnects a TeamUp person",
    );
    const dupes = t.p.locator("#tu_dupes");
    await dupes.getByRole("heading", { name: "Possible duplicates" }).waitFor();
    await dupes.getByText("How this works").click();
    // How it was opened survives a redraw, like every other part of the screen.
    await t.p.evaluate(() => window.dispatchEvent(new Event("hashchange")));
    const dtxt = await dupes.innerText();
    ok(
      /Nothing is merged until you press Merge/.test(dtxt) &&
        /same phone number/.test(dtxt) &&
        /two different emails/.test(dtxt) &&
        /40 sessions · Jan 9, 2024 to Nov 19, 2026/.test(dtxt) &&
        /Active in TeamUp: Monthly Membership - Recurring/.test(dtxt) &&
        /Connected to Jamie Rivera/.test(dtxt),
      "possible duplicates show both records side by side with what matches and what differs" +
        (process.env.DEBUG ? JSON.stringify(dtxt) : ""),
    );
    ok(
      (await dupes.locator(".li.dupe").nth(2).getByRole("button", {
            name: "Merge",
          }).count()) === 0 &&
        /Connected to two different accounts\. Disconnect one first\./.test(
          await dupes.locator(".li.dupe").nth(2).innerText(),
        ),
      "a pair connected to two different accounts can't be merged from here",
    );
    await dupes.locator(".li.dupe").first().getByRole("button", {
      name: "Merge",
    }).click();
    await t.p.getByRole("dialog").getByText(
      /Jamie Rivera \(jamie@example\.test\) and Jamie R\. Rivera \(jamie\.r@example\.test\) become one record/,
    ).waitFor();
    ok(
      !(await t.p.evaluate(() => (window.__FIXTURES.log || []).some(([k]) => k === "merge"))),
      "nothing is merged before the coach confirms",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Merge" })
      .click();
    await t.p.getByText(
      "Merged into one record: Jamie Rivera (jamie@example.test).",
    ).waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "merge" && a.p_a === "tu1" && a.p_b === "tu3"
      ),
      "Merge merges that pair after the coach confirms",
    );
    await t.p.locator("#tu_dupes .li.dupe").nth(1).getByRole("button", {
      name: "Not the same person",
    }).click();
    await t.p.getByText("Noted. They won't be suggested again.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "not_same" && a.p_a === "tu4" && a.p_b === "tu5"
      ),
      "Not the same person is remembered for that pair",
    );
    await t.p.locator("#tulist").getByText("No Email Person").click();
    await t.p.getByRole("dialog").locator("summary", {
      hasText: "Same person as another TeamUp record?",
    }).click();
    await t.p.locator("#tu_merge_with").fill(
      "Jamie R. Rivera (jamie.r@example.test)",
    );
    await t.p.getByRole("dialog").getByRole("button", { name: "Merge…" })
      .click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Merge" })
      .click();
    await t.p.getByText(/Merged into one record/).waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "merge" && a.p_a === "tu2" && a.p_b === "tu3"
      ),
      "a coach can merge a person with any other TeamUp record from their details",
    );
    await openCoach(t.p, "Practices");
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    await openCoach(t.p, "TeamUp");
    await t.p.locator("#tu_status").getByText(
      /The TeamUp publication worker is stalled/,
    ).waitFor();
    ok(
      true,
      "reopening TeamUp automatically shows the saved run’s stalled status",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.tuHandoff = [
        {
          needs_attention: false,
          name: "Rae Connected",
          email: "rae@example.test",
          teamup_membership: "Tsunami Monthly",
          teamup_type: "recurring",
          teamup_next_charge: "2027-01-12",
          covered_until: "2027-01-11",
          connected: true,
          tsunami_plan: "Monthly",
          tsunami_status: "active",
          tsunami_until: "2027-01-11",
          tsunami_renews: false,
          billing_owner: "Tsunami, when they renew here",
          action:
            "Stop the TeamUp renewal before Jan 12, 2027. Covered here until Jan 11, 2027; they buy their next membership here.",
        },
        {
          needs_attention: true,
          name: "Lou Loose",
          email: "lou@example.test",
          teamup_membership: "Tsunami Quarterly",
          teamup_type: "recurring",
          teamup_next_charge: "2027-03-12",
          covered_until: "2027-03-11",
          connected: false,
          tsunami_plan: null,
          tsunami_status: null,
          tsunami_until: null,
          tsunami_renews: false,
          billing_owner: "Tsunami, once they sign up",
          action:
            "Stop the TeamUp renewal before Mar 12, 2027. No account here yet: they need one, and a membership here, before cover ends Mar 11, 2027.",
        },
      ];
    });
    const [handoff] = await Promise.all([
      t.p.waitForEvent("download"),
      t.p.locator("#tu_handoff").getByRole("button", {
        name: "Download renewal handoff (CSV)",
      }).click(),
    ]);
    const handoffLines = fs.readFileSync(await handoff.path(), "utf8").replace(
      /^\uFEFF/,
      "",
    ).trim().split("\r\n");
    ok(
      /^sf-tsunami-renewal-handoff-\d{4}-\d{2}-\d{2}\.csv$/.test(
        handoff.suggestedFilename(),
      ) &&
        handoffLines.length === 3 &&
        handoffLines[0].startsWith(
          "Needs attention,Name,Email,TeamUp membership,TeamUp next charge",
        ) &&
        handoffLines[1].startsWith(
          "Yes,Lou Loose,lou@example.test,Tsunami Quarterly,2027-03-12,2027-03-11,No,",
        ) &&
        handoffLines[2].startsWith(",Rae Connected,") &&
        handoffLines[2].includes(
          '"Stop the TeamUp renewal before Jan 12, 2027.',
        ),
      "the renewal handoff downloads every TeamUp member, the ones needing attention first, with what to do",
    );
    await t.p.getByText(
      "2 members in the renewal handoff, 1 needing attention.",
    ).waitFor();
    ok(true, "...and says how many need attention");
    await done(t);

    // 26b. USA Water Polo import: the export is read in the browser and staged; the database matches and says what
    //      would change; uncertain matches are answered card by card (answers kept); Apply shows what it did.
    const uwPerson = (person, first, last, extra) => ({
      person,
      numbers: [],
      first_name: first,
      last_name: last,
      birthday: null,
      status: "Current",
      expires: null,
      membership_type: "Athlete",
      pronouns: null,
      outcome: "fill",
      reason: "number",
      candidates: [],
      answer: null,
      conflict: false,
      memberships: null,
      folded_into: null,
      ...extra,
    });
    const uwCand = (kind, id, name, extra) => ({
      kind,
      id,
      name,
      birthday: null,
      usaw_number: null,
      usaw_expires: null,
      usaw_status: null,
      would_fill: [],
      answer: null,
      ...extra,
    });
    const uwFill = [
      uwPerson(1, "Alex", "Park", {
        numbers: ["123456"],
        expires: "2027-06-30",
        birthday: "1988-03-04",
        candidates: [
          uwCand("account", OTHER, "Alex Park", {
            usaw_number: "123456",
            usaw_expires: "2026-06-30",
            would_fill: ["usaw_expires", "birthday", "usaw_status"],
          }),
        ],
      }),
      uwPerson(2, "Robin", "Lake", {
        numbers: ["234567"],
        status: "Action Required",
        expires: "2027-02-01",
        reason: "name_birthday",
        birthday: "1990-05-06",
        candidates: [
          uwCand("teamup", "tu-robin", "Robin Lake", {
            birthday: "1990-05-06",
            would_fill: ["usaw_number", "usaw_expires", "usaw_status"],
          }),
        ],
      }),
    ];
    const uwReview = [
      uwPerson(3, "Chris", "Example", {
        numbers: ["1234567"],
        birthday: "1992-07-08",
        expires: "2027-01-24",
        outcome: "review",
        reason: "first_name_differs",
        candidates: [
          uwCand("teamup", "tu-chris", "Christopher Example", {
            birthday: "1992-07-08",
            would_fill: ["usaw_number", "usaw_expires", "usaw_status"],
          }),
        ],
      }),
    ];
    const uwNone = [
      uwPerson(4, "Nobody", "Known", {
        numbers: ["999999"],
        outcome: "none",
        reason: null,
        status: "Lapsed",
      }),
    ];
    const uwPreview = {
      run: {
        id: "uw-run-1",
        file_name: "membership_status-2026-12-21.csv",
        export_date: "2026-12-21",
        status: "staged",
        staged_at: "2026-12-21T18:00:00Z",
      },
      counts: {
        people: 5,
        fill: 2,
        review: 1,
        no_change: 0,
        none: 1,
        no_number: 1,
        no_name: 1,
        needs_action: 1,
        conflicts: 0,
        bad_dates: 1,
        folded: 0,
        two_memberships: 0,
      },
      fill: uwFill,
      review: uwReview,
      no_change: [],
      none: uwNone,
      needs_action: [uwFill[1]],
      conflicts: [],
    };
    const uwHead =
      "First Name,Last Name,Date of Birth,Gender,Gender Pronouns,Individual Membership Status,Individual Membership Exp Date," +
      "Individual Membership Memb No.,Individual Membership Membership Type,Individual Membership Primary Club";
    const uwCsv = uwHead + "\n" + [
      "Alex,Park,03/04/1988,Male,,Current,06/30/2027,123456,Athlete,SF Tsunami",
      "Robin,Lake,05/06/1990,Female,She/her/hers/herself,Action Required,02/01/2027,234567,Athlete,SF Tsunami",
      "Chris,Example,07/08/1992,Male,,Current,01/24/2027,1234567,Athlete,SF Tsunami",
      'Nobody,Known,13/45/1990,Female,,Lapsed,01/01/2026,999999,Athlete,"SF Tsunami, Inc"',
      "No,Number,01/01/1980,,,,,,,",
    ].join("\n") + "\n";
    t = await page(
      browser,
      base,
      coachFixtures({
        usawp: {
          preview: uwPreview,
          last: {
            id: "uw-run-0",
            file_name: "membership_status-2026-11-20.csv",
            export_date: "2026-11-20",
            applied_at: "2026-11-20T19:00:00Z",
            applied_by: "James M.",
            summary: {
              rows: 540,
              people: 530,
              no_number: 20,
              filled: 160,
              confirmed: 97,
              skipped_review: 2,
              conflicts: 0,
            },
          },
          answers: [{
            id: "ans-1",
            kind: "teamup",
            record_id: "tu-sam",
            name: "Sam Same",
            member_number: "345678",
            answer: "not_same",
            answered_by: "James M.",
            answered_at: "2026-11-20T18:50:00Z",
          }],
          applyResult: {
            filled: 3,
            by_field: {
              usaw_number: 2,
              usaw_expires: 3,
              birthday: 1,
              pronouns: 0,
              usaw_status: 3,
            },
            confirmed: 1,
            skipped_review: 0,
            conflicts: 0,
            asked: 0,
          },
        },
      }),
      "#coach",
    );
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    await openCoach(t.p, "USA Water Polo");
    await t.p.getByRole("heading", { name: "USA Water Polo memberships" })
      .waitFor();
    ok(
      /Last import: Nov 20, 2026 by James M\. · 540 rows · 160 filled in · 97 confirmed on cards/
        .test(
          await t.p.locator("#uw_last").innerText(),
        ),
      "the USA Water Polo tab says when the last import ran, who ran it and what it did",
    );
    ok(
      !t.calls.some((c) => c.name === "coach_usawp_preview"),
      "with no upload in progress, no preview is asked for",
    );
    await t.p.locator("#uw_file").setInputFiles([{
      name: "missing.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "First Name,Last Name,Date of Birth,Individual Membership Exp Date\nAna,Fold,03/04/1995,12/31/2027\n",
      ),
    }]);
    await t.p.getByText(
      'The file is missing the "Individual Membership Memb No." column.',
    ).first().waitFor();
    ok(
      !(await t.p.locator("#uw_preview").count()),
      "a file missing the member number column shows the database's error and no preview",
    );
    await t.p.locator("#app:not(.busy) #uw_file").setInputFiles([{
      name: "membership_status-2026-12-21.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(uwCsv),
    }]);
    const uwBox = t.p.locator("#uw_preview");
    await uwBox.getByText("Needs your check (1)").waitFor();
    const staged = t.calls.filter((c) => c.name === "coach_usawp_stage").pop().values;
    const sentKeys = Object.keys(staged.p_rows[0]);
    ok(
      staged.p_file === "membership_status-2026-12-21.csv" &&
        staged.p_rows.length === 5 &&
        sentKeys.join(",") ===
          uwHead.split(",").filter((k) => k !== "Gender").join(",") &&
        staged.p_rows[3]["Individual Membership Primary Club"] ===
          "SF Tsunami, Inc" &&
        staged.p_rows[3]["Date of Birth"] === "13/45/1990",
      "choosing the export stages every row as it is, keyed by the CSV's headers, with the Gender column left in the browser: " +
        sentKeys.join(","),
    );
    const uwText = await uwBox.innerText();
    ok(
      /Will fill in \(2\)/.test(uwText) &&
        /Needs your check \(1\)/.test(uwText) &&
        /No match \(1\)/.test(uwText) &&
        /Nothing to change \(0\)/.test(uwText),
      "the preview shows Will fill in (2), Needs your check (1), Nothing to change (0) and No match (1)",
    );
    ok(
      /No member number \(skipped\): 1/.test(uwText) &&
        /No name \(skipped\): 1/.test(uwText) &&
        /1 person has a date that couldn't be read/.test(uwText) &&
        /Membership needs action \(1\)/.test(uwText),
      "the preview counts rows with no member number, rows with no name, dates it couldn't read, and memberships that need action",
    );
    ok(
      /Nothing changes until you press Apply/.test(uwText) &&
        !/gender/i.test(uwText),
      "nothing changes before Apply, and gender is never shown",
    );
    // The preview with every list open and its cards, on a small phone: nothing scrolls sideways.
    await uwBox.evaluate((box) =>
      box.querySelectorAll("details").forEach((d) => {
        d.open = true;
      })
    );
    const uwViewport = t.p.viewportSize();
    await t.p.setViewportSize({ width: 320, height: 640 });
    const uwWide = await widerThanScreen(t.p);
    await t.p.setViewportSize(uwViewport);
    ok(
      !uwWide,
      "the preview, with its lists open and a review card, fits a 320-pixel phone" +
        (uwWide ? ": " + uwWide : ""),
    );
    const uwCard = uwBox.locator(".uw-card").first();
    const cardText = await uwCard.innerText();
    ok(
      /First name differs/.test(cardText) &&
        /USA Water Polo: Chris Example · born Jul 8, 1992 · #1234567 · expires Jan 24, 2027/
          .test(cardText) &&
        /TeamUp: Christopher Example · born Jul 8, 1992 · no number/.test(
          cardText,
        ) &&
        /Would fill in: number, expiration, membership status/.test(cardText),
      "a card shows both sides next to each other and what would be filled in",
    );
    ok(
      await uwCard.getByRole("button", { name: "Same person" }).getAttribute(
            "aria-pressed",
          ) === "false" &&
        /Not answered yet/.test(cardText),
      "an unanswered card has no answer selected",
    );
    await uwCard.getByRole("button", { name: "Same person" }).click();
    await uwCard.locator("button[aria-pressed=true]", {
      hasText: "Same person",
    }).waitFor();
    const said = t.calls.filter((c) => c.name === "coach_usawp_answer").pop().values;
    ok(
      said.p_run === "uw-run-1" && said.p_person === 3 &&
        said.p_kind === "teamup" && said.p_id === "tu-chris" &&
        said.p_answer === "same",
      "Same person saves the answer for that candidate straight away and the card shows it selected",
    );
    await openCoach(t.p, "Practices");
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    await openCoach(t.p, "USA Water Polo");
    await t.p.locator("#uw_preview .uw-card button[aria-pressed=true]", {
      hasText: "Same person",
    }).waitFor();
    ok(
      t.calls.some((c) => c.name === "coach_usawp_preview" && c.values.p_run === "uw-run-1"),
      "coming back to the tab reads the preview again, with the saved answer",
    );
    await t.p.reload();
    await t.p.locator("#uw_preview").getByText("Needs your check (1)")
      .waitFor();
    ok(true, "after a reload the upload's preview is still there");
    await t.p.locator("summary", { hasText: "Remembered answers (1)" }).click();
    ok(
      /Sam Same · TeamUp · #345678 · Not the same · James M\., Nov 20, 2026/
        .test(
          await t.p.locator("#uw_answers").innerText(),
        ),
      "remembered answers are listed",
    );
    await t.p.locator("#uw_answers").getByRole("button", { name: "Undo" })
      .click();
    await t.p.getByText("Forgotten. Details already filled in stay.").waitFor();
    ok(
      t.calls.some((c) => c.name === "coach_usawp_undo" && c.values.p_answer === "ans-1"),
      "Undo forgets a remembered answer",
    );
    const uwRunKey = "tsunami-usawp-run:" + ME;
    const uwApply = async () => {
      await t.p.locator("#app:not(.busy) #uw_preview").getByRole("button", {
        name: "Apply",
      }).click();
      await t.p.getByRole("dialog").getByRole("button", { name: "Apply" })
        .click();
    };
    // A day-old upload is still staged: the refusal shows and the preview stays.
    await t.p.evaluate(() => {
      window.__FIXTURES.usawp.refuse = {
        message: "Upload the export again: this one is more than a day old.",
      };
    });
    await uwApply();
    await t.p.locator("#uw_error").getByText(
      "Upload the export again: this one is more than a day old.",
    ).waitFor();
    ok(
      await t.p.locator("#uw_preview").getByText("Needs your check (1)")
        .isVisible(),
      "an Apply refused for a day-old upload shows why, and the preview stays",
    );
    // Someone uploaded a newer export meanwhile: the run is superseded, so its preview goes, but the reason stays on
    // screen.
    await t.p.evaluate(() => {
      window.__FIXTURES.usawp.refuse = {
        message: "Upload the export again: a newer one was uploaded since.",
        status: "superseded",
      };
    });
    await uwApply();
    await t.p.locator("#uw_note").waitFor();
    ok(
      await t.p.locator("#uw_error").getByText(
        "Upload the export again: a newer one was uploaded since.",
      )
        .isVisible() &&
        /can't be applied anymore/.test(
          await t.p.locator("#uw_note").innerText(),
        ) &&
        !(await t.p.locator("#uw_preview").count()) &&
        await t.p.evaluate(
          (key) => localStorage.getItem(key) === null,
          uwRunKey,
        ),
      "an Apply refused because a newer upload replaced this one keeps the database's reason and says to upload again; the run is forgotten",
    );
    await t.p.locator("#uw_file").setInputFiles([{
      name: "membership_status-2026-12-21.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(uwCsv),
    }]);
    await t.p.locator("#uw_preview").getByText("Needs your check (1)")
      .waitFor();
    ok(
      !(await t.p.locator("#uw_error, #uw_note").count()),
      "uploading again clears the old refusal",
    );
    // A card answer refused because the run was applied elsewhere: the reason stays and the preview goes.
    await t.p.evaluate(() => {
      window.__FIXTURES.usawp.refuse = {
        message: "This import can no longer be changed: upload the export again.",
        status: "applied",
      };
    });
    await t.p.locator("#app:not(.busy) #uw_preview .uw-card").getByRole(
      "button",
      { name: "Not the same" },
    ).click();
    await t.p.locator("#uw_note").waitFor();
    ok(
      await t.p.locator("#uw_error").getByText(
        "This import can no longer be changed: upload the export again.",
      )
        .isVisible() &&
        !(await t.p.locator("#uw_preview").count()),
      "a card answer refused because the upload was applied elsewhere keeps the reason on screen",
    );
    await t.p.locator("#app:not(.busy) #uw_file").setInputFiles([{
      name: "membership_status-2026-12-21.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(uwCsv),
    }]);
    await t.p.locator("#uw_preview").getByText("Needs your check (1)")
      .waitFor();
    await uwApply();
    await t.p.locator("#uw_result").waitFor();
    ok(await t.p.locator(".fault").count() === 0, "an error whose place is gone doesn't stay beside a later success");
    const uwResult = await t.p.locator("#uw_result").innerText();
    ok(
      t.calls.some((c) => c.name === "coach_usawp_apply" && c.values.p_run === "uw-run-1") &&
        /Filled in details for 3 people: 2 member numbers, 3 expiration dates, 1 birthday, 3 membership statuses/
          .test(
            uwResult,
          ) &&
        /1 card confirmed/.test(uwResult) &&
        !(await t.p.locator("#uw_preview").count()) &&
        await t.p.evaluate(
          (key) => localStorage.getItem(key) === null,
          uwRunKey,
        ) &&
        !(await t.p.locator("#uw_note").count()),
      "Apply applies the staged import and shows what it did; the preview is gone: " +
        uwResult.replace(/\s+/g, " "),
    );
    await done(t);
    // A card with two possible matches: Same person is asked per candidate; Not the same answers for both. An upload
    // this browser started earlier opens with its preview.
    const uwSeveral = uwPerson(5, "Sam", "Same", {
      numbers: ["345678"],
      birthday: "1985-01-02",
      outcome: "review",
      reason: "several",
      conflict: true,
      candidates: [
        uwCand("account", OTHER, "Sam Same", {
          birthday: "1985-01-02",
          would_fill: ["usaw_number"],
        }),
        uwCand("teamup", "tu-sam", "Sam Same", {
          birthday: "1985-01-02",
          usaw_number: "345678",
          would_fill: ["usaw_status"],
        }),
      ],
    });
    t = await page(
      browser,
      base,
      coachFixtures({
        usawp: {
          answers: [],
          preview: {
            ...uwPreview,
            run: { ...uwPreview.run, id: "uw-run-2" },
            counts: {
              ...uwPreview.counts,
              review: 1,
              bad_dates: 0,
              conflicts: 1,
            },
            review: [uwSeveral],
            conflicts: [uwSeveral],
          },
        },
      }),
      "#coach/usawp",
      "",
      (p) =>
        p.addInitScript(
          (key) => localStorage.setItem(key, "uw-run-2"),
          "tsunami-usawp-run:" + ME,
        ),
    );
    const several = t.p.locator("#uw_preview .uw-card").first();
    await several.getByText("More than one possible match").waitFor();
    ok(
      await several.getByRole("button", {
        name: "Same person as Sam Same (Account)",
      }).isVisible() &&
        /Account: Sam Same/.test(await several.innerText()) &&
        /TeamUp: Sam Same · born Jan 2, 1985 · #345678/.test(
          await several.innerText(),
        ),
      "a card with two possible matches lists both, each with its own Same person",
    );
    ok(
      /point at the same player or share a member number, so neither is filled\. Fix the record manually, or leave them for the next import\./
        .test(await several.innerText()) &&
        /Skipped at Apply: 1 person in a clash with another row in the file \(the same player, or a shared member number\)\./
          .test(await t.p.locator("#uw_preview").innerText()),
      "a card in a clash says neither row is filled and what to do; the preview counts it",
    );
    await several.getByRole("button", {
      name: "Same person as Sam Same (TeamUp)",
    }).click();
    await several.locator("button[aria-pressed=true]").first().waitFor();
    const perCand = t.calls.filter((c) => c.name === "coach_usawp_answer").map((
      c,
    ) => c.values);
    ok(
      perCand.length === 1 && perCand[0].p_kind === "teamup" &&
        perCand[0].p_id === "tu-sam" &&
        perCand[0].p_person === 5 && perCand[0].p_run === "uw-run-2",
      "Same person on one candidate answers for that candidate only",
    );
    await t.p.locator("#app:not(.busy) #uw_preview .uw-card").getByRole(
      "button",
      { name: "Not the same" },
    ).click();
    await t.p.locator("#uw_preview .uw-card button[aria-pressed=true]", {
      hasText: "Not the same",
    }).waitFor();
    const rejected = t.calls.filter((c) => c.name === "coach_usawp_answer")
      .slice(1).map((c) => c.values.p_kind + ":" + c.values.p_answer);
    ok(
      rejected.join(",") === "account:not_same,teamup:not_same",
      "Not the same answers for every candidate on the card: " +
        rejected.join(","),
    );
    await done(t);
    // A person USA Water Polo keeps twice is one card: the kept membership's numbers, birthdays and expiries, and the
    // note.
    const twoMem = [{
      number: "400200",
      birthday: "1995-04-10",
      expires: "2027-08-01",
      status: "Current",
      membership_type: "Athlete",
    }, {
      number: "400100",
      birthday: "1995-04-12",
      expires: "2026-08-01",
      status: "Expired",
      membership_type: "Athlete",
    }];
    const uwTwoFill = uwPerson(6, "Kaitlyn", "Reed", {
      numbers: ["400200"],
      birthday: "1995-04-10",
      expires: "2027-08-01",
      memberships: twoMem,
      candidates: [
        uwCand("account", OTHER, "Kaitlyn Reed", {
          birthday: "1995-04-10",
          would_fill: ["usaw_number", "usaw_expires"],
        }),
      ],
    });
    const uwTwoReview = uwPerson(7, "Morgan", "Vale", {
      numbers: ["500200"],
      birthday: "1991-01-02",
      expires: "2027-09-01",
      outcome: "review",
      reason: "name_only",
      memberships: [{
        number: "500200",
        birthday: "1991-01-02",
        expires: "2027-09-01",
        status: "Current",
        membership_type: "Athlete",
      }, {
        number: "500100",
        birthday: "1991-01-05",
        expires: "2026-09-01",
        status: "Expired",
        membership_type: "Athlete",
      }],
      candidates: [
        uwCand("teamup", "tu-morgan", "Morgan Vale", {
          would_fill: ["usaw_number"],
        }),
      ],
    });
    // nothing else to fill in, but Apply still asks this player which membership is theirs
    const uwTwoSame = uwPerson(8, "Jordan", "Pell", {
      numbers: ["600200"],
      birthday: "1993-03-03",
      expires: "2027-10-01",
      outcome: "no_change",
      memberships: [{
        number: "600200",
        birthday: "1993-03-03",
        expires: "2027-10-01",
        status: "Current",
        membership_type: "Athlete",
      }, {
        number: "600100",
        birthday: "1993-03-05",
        expires: "2025-10-01",
        status: "Expired",
        membership_type: "Athlete",
      }],
      candidates: [
        uwCand("account", OTHER, "Jordan Pell", {
          usaw_number: "600200",
          usaw_expires: "2027-10-01",
        }),
      ],
    });
    t = await page(
      browser,
      base,
      coachFixtures({
        usawp: {
          answers: [],
          preview: {
            ...uwPreview,
            run: { ...uwPreview.run, id: "uw-run-3" },
            counts: {
              ...uwPreview.counts,
              people: 5,
              fill: 1,
              review: 1,
              no_change: 1,
              none: 0,
              needs_action: 0,
              no_number: 0,
              no_name: 0,
              bad_dates: 0,
              folded: 2,
              two_memberships: 3,
            },
            fill: [uwTwoFill],
            review: [uwTwoReview],
            no_change: [uwTwoSame],
            none: [],
            needs_action: [],
            conflicts: [],
          },
          applyResult: {
            filled: 1,
            by_field: { usaw_number: 1 },
            confirmed: 0,
            skipped_review: 0,
            conflicts: 0,
            asked: 2,
          },
        },
      }),
      "#coach/usawp",
      "",
      (p) =>
        p.addInitScript(
          (key) => localStorage.setItem(key, "uw-run-3"),
          "tsunami-usawp-run:" + ME,
        ),
    );
    const twoBox = t.p.locator("#uw_preview");
    await twoBox.getByText("Needs your check (1)").waitFor();
    await twoBox.evaluate((box) =>
      box.querySelectorAll("details").forEach((d) => {
        d.open = true;
      })
    );
    const twoText = await twoBox.innerText();
    ok(
      (twoText.match(/Two USA Water Polo memberships/g) || []).length === 3 &&
        /#400200 · born Apr 10, 1995 · expires Aug 1, 2027/.test(twoText) &&
        /#400100 · born Apr 12, 1995 · expires Aug 1, 2026/.test(twoText) &&
        /#500200 · born Jan 2, 1991 · expires Sep 1, 2027/.test(twoText) &&
        /#500100 · born Jan 5, 1991 · expires Sep 1, 2026/.test(twoText) &&
        (twoText.match(
            /Apply fills in the newer one and asks the player which is theirs\./g,
          ) || []).length === 3,
      "a kept person shows Two USA Water Polo memberships with each number, birthday and expiry and the note, in the fill list and on the review card",
    );
    const sameGroup = await twoBox.locator("details").filter({
      hasText: "Nothing to change (1)",
    }).innerText();
    ok(
      /Two USA Water Polo memberships/.test(sameGroup) &&
        /#600200 · born Mar 3, 1993 · expires Oct 1, 2027/.test(sameGroup) &&
        /#600100 · born Mar 5, 1993 · expires Oct 1, 2025/.test(sameGroup) &&
        /Apply fills in the newer one and asks the player which is theirs\./
          .test(sameGroup),
      "Nothing to change also shows a kept person's memberships (Apply still asks that player): " +
        sameGroup.replace(/\s+/g, " ").slice(0, 300),
    );
    ok(
      await twoBox.locator(".uw-card").getByText(
        "Two USA Water Polo memberships",
      ).isVisible(),
      "the review card carries the two-memberships block",
    );
    // A folded person is never listed: the database leaves them out of every list (usawp2 checks), and this fixture has
    // none.
    ok(
      /3 people with two USA Water Polo memberships/.test(twoText),
      "the counts say how many people have two memberships: " +
        twoText.replace(/\s+/g, " ").slice(-300),
    );
    const twoViewport = t.p.viewportSize();
    await t.p.setViewportSize({ width: 320, height: 640 });
    const twoWide = await widerThanScreen(t.p);
    await t.p.setViewportSize(twoViewport);
    ok(
      !twoWide,
      "the two-memberships card fits a 320-pixel phone" +
        (twoWide ? ": " + twoWide : ""),
    );
    await twoBox.getByRole("button", { name: "Apply", exact: true }).click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Apply" })
      .click();
    await t.p.locator("#uw_result").waitFor();
    ok(
      /asked 2 players to choose their membership/.test(
        await t.p.locator("#uw_result").innerText(),
      ),
      "Apply says how many players were asked to choose",
    );
    await done(t);
    // three memberships for one person: the heading says three, and the counts say more than one
    const uwThreeFill = uwPerson(9, "Rowan", "Tate", {
      numbers: ["410300", "410200", "410100"],
      birthday: "1996-05-10",
      expires: "2027-08-01",
      memberships: [{
        number: "410300",
        birthday: "1996-05-10",
        expires: "2027-08-01",
        status: "Current",
        membership_type: "Athlete",
      }, {
        number: "410200",
        birthday: "1996-05-11",
        expires: "2025-08-01",
        status: "Expired",
        membership_type: "Athlete",
      }, {
        number: "410100",
        birthday: "1996-05-12",
        expires: "2023-08-01",
        status: "Expired",
        membership_type: "Athlete",
      }],
      candidates: [
        uwCand("account", OTHER, "Rowan Tate", { would_fill: ["usaw_number"] }),
      ],
    });
    t = await page(
      browser,
      base,
      coachFixtures({
        usawp: {
          answers: [],
          preview: {
            ...uwPreview,
            run: { ...uwPreview.run, id: "uw-run-4" },
            counts: {
              ...uwPreview.counts,
              people: 5,
              fill: 1,
              review: 1,
              no_change: 0,
              none: 0,
              needs_action: 0,
              no_number: 0,
              no_name: 0,
              bad_dates: 0,
              folded: 3,
              two_memberships: 2,
            },
            fill: [uwThreeFill],
            review: [uwTwoReview],
            no_change: [],
            none: [],
            needs_action: [],
            conflicts: [],
          },
        },
      }),
      "#coach/usawp",
      "",
      (p) =>
        p.addInitScript(
          (key) => localStorage.setItem(key, "uw-run-4"),
          "tsunami-usawp-run:" + ME,
        ),
    );
    const threeBox = t.p.locator("#uw_preview");
    await threeBox.getByText("Needs your check (1)").waitFor();
    await threeBox.evaluate((box) =>
      box.querySelectorAll("details").forEach((d) => {
        d.open = true;
      })
    );
    const threeText = await threeBox.innerText();
    ok(
      (threeText.match(/Three USA Water Polo memberships/g) || []).length ===
          1 &&
        /#410100 · born May 12, 1996 · expires Aug 1, 2023/.test(threeText) &&
        (threeText.match(/Two USA Water Polo memberships/g) || []).length === 1,
      "a kept person with three memberships shows Three USA Water Polo memberships, and one with two still shows Two",
    );
    ok(
      /2 people with more than one USA Water Polo membership, shown as one\./
        .test(threeText) &&
        !/with two USA Water Polo memberships/.test(threeText),
      "the counts say more than one when someone has three memberships: " +
        threeText.replace(/\s+/g, " ").slice(-300),
    );
    await done(t);
    // An upload this browser remembers but the database no longer has is forgotten, with a note; a network failure
    // reading its preview keeps it for the next try.
    t = await page(
      browser,
      base,
      coachFixtures({
        usawp: { answers: [], preview: uwPreview },
        rpcErrors: { coach_usawp_preview: "Failed to fetch" },
      }),
      "#coach/usawp",
      "",
      (p) =>
        p.addInitScript((key) => {
          if (!sessionStorage.getItem("seeded")) {
            sessionStorage.setItem("seeded", "1");
            localStorage.setItem(key, "uw-run-gone");
          }
        }, uwRunKey),
    );
    await t.p.getByText(
      "Couldn't load the preview of your upload. Reload the page to try again.",
    ).waitFor();
    ok(
      await t.p.evaluate(
        (key) => localStorage.getItem(key) === "uw-run-gone",
        uwRunKey,
      ) &&
        !(await t.p.locator("#uw_note").count()),
      "when the preview can't be read over the network, the upload is kept for the next try",
    );
    await t.p.evaluate(() => {
      window.__FIXTURES.rpcErrors = {};
    });
    await openCoach(t.p, "Practices");
    await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
    await openCoach(t.p, "USA Water Polo");
    await t.p.locator("#uw_note").waitFor();
    ok(
      await t.p.evaluate(
        (key) => localStorage.getItem(key) === null,
        uwRunKey,
      ) &&
        !(await t.p.locator("#uw_preview").count()) &&
        t.calls.some((c) => c.name === "coach_usawp_preview" && c.values.p_run === "uw-run-gone"),
      "an upload the database reports as not found is forgotten, with a note to upload again",
    );
    await done(t);

    // 28. Discount codes: players add one (no list of codes anywhere), prices show it; coaches make and change codes.
    const BOARD = {
      code: "BOARD",
      percent_off: 50,
      starts_on: "2026-12-01",
      ends_on: "2027-06-30",
      for_practices: true,
      plans: ["Monthly"],
      live: true,
      used_up: false,
      ended: false,
    };
    t = await page(
      browser,
      base,
      fixtures({ codeResults: { BOARD: { ok: true, code: BOARD } } }),
      "#account",
    );
    await t.p.getByText("Have a discount code?").click();
    await t.p.locator("#code_input").fill("nope");
    await t.p.locator("#my-code").getByRole("button", { name: "Add" }).click();
    await t.p.getByText("That code isn't valid.").waitFor();
    ok(
      await t.p.locator("#code_input").isVisible(),
      "a wrong code is turned down, and the box stays open to try again",
    );
    await t.p.locator("#code_input").fill(" board ");
    await t.p.locator("#my-code").getByRole("button", { name: "Add" }).click();
    await t.p.getByText(
      "Code BOARD added: 50% off drop-in practices and Monthly membership.",
    ).waitFor();
    await t.p.locator("#my-code").getByText("Discount code BOARD").waitFor();
    ok(
      /Until Jun 30, 2027/.test(await t.p.locator("#my-code").innerText()),
      "the code is saved: what it is for and until when",
    );
    await t.p.locator("#my-code").getByRole("button", { name: "Remove" })
      .click();
    await t.p.getByText("Code removed. You can add another any time.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k]) => k === "clear_code"),
      "a player can remove their code",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        myCode: BOARD,
        terms: {
          "plan-m": {
            amount_cents: 3000,
            full_cents: 6000,
            code: "BOARD",
            code_id: "c1",
            percent_off: 50,
          },
        },
        prices: {
          "p-open": {
            via: "stripe",
            amount: 750,
            full_amount: 1500,
            code: "BOARD",
            percent_off: 50,
          },
        },
      }),
      "#account",
    );
    const mplan = t.p.locator("#membership .plan").filter({
      hasText: "Monthly",
    });
    ok(
      /\$30/.test(await mplan.innerText()) &&
        /With your code BOARD \(50% off \$60\), on every renewal while the code lasts/
          .test(await mplan.innerText()),
      "a plan the code is for shows the discounted price",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        myCode: BOARD,
        prices: {
          "p-open": {
            via: "stripe",
            amount: 750,
            full_amount: 1500,
            code: "BOARD",
            percent_off: 50,
          },
        },
      }),
    );
    ok(
      await t.p.locator("#p-p-open").getByText("$7.50 with BOARD · pay now")
        .first().isVisible(),
      "a drop-in practice shows the price with the code",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        tables: { signups: [signup("s-held", "p-open")] },
      }),
    );
    await t.p.getByRole("button", { name: "Pay $15" }).first().waitFor();
    ok(
      await t.p.getByText(/have a (discount )?code/i).count() === 0,
      "a spot held for payment doesn't ask for a code: codes are saved on the Account page",
    );
    await done(t);
    const codes = [
      {
        id: "c1",
        code: "BOARD",
        percent_off: 50,
        starts_on: "2026-12-01",
        ends_on: null,
        max_uses: 10,
        for_practices: true,
        plan_ids: ["plan-m"],
        plan_names: ["Monthly"],
        active: true,
        note: "Board members",
        uses: 3,
        drop_in_uses: 2,
        membership_uses: 1,
        saved_by: 4,
        memberships_on_it: 1,
        status: "live",
        updated_at: "2026-12-10T00:00:00Z",
        updated_by_name: "Dee Coach",
      },
    ];
    t = await page(
      browser,
      base,
      coachFixtures({
        codes,
        functions: {
          "discount-sync": { ok: true, ended: 1, resumed: 0, failed: [] },
        },
      }),
      "#coach/setup",
    );
    const cp = t.p.locator("#codes");
    await cp.getByText("BOARD · 50% off").waitFor();
    ok(
      /Drop-in practices, Monthly · Dec 1, 2026, no end date/.test(
        await cp.innerText(),
      ) &&
        /Used 3 of 10 \(2 drop-ins, 1 membership\) · 4 players added it · 1 membership renewing with it · Board members/
          .test(await cp.innerText()) &&
        await cp.locator(".chip").getByText("Live").isVisible(),
      "coaches see each code: what it is for, dates, uses and who has it",
    );
    await cp.getByRole("button", { name: "Edit" }).click();
    ok(
      await t.p.locator("#cd_code").isDisabled() &&
        await t.p.locator("#cd_pct").isDisabled() &&
        await t.p.getByText(/People have used this code/).isVisible(),
      "a used code's name and discount are fixed",
    );
    await t.p.locator("#cd_ends").fill("2027-01-31");
    await t.p.getByRole("button", { name: "Save code" }).click();
    await t.p.getByText(
      /Saved BOARD\. 1 membership bought with it will end at the end of the paid period/,
    ).waitFor();
    const savedCode = (await t.p.evaluate(() => window.__FIXTURES.log)).filter(([k]) => k === "save_code").pop()[1];
    ok(
      savedCode.p_id === "c1" && savedCode.p_ends === "2027-01-31" &&
        savedCode.p_percent === 50 &&
        savedCode.p_max_uses === 10 && savedCode.p_plans.join() === "plan-m" &&
        t.calls.some((c) => c.type === "function" && c.name === "discount-sync"),
      "saving ends memberships in Stripe through discount-sync",
    );
    await cp.getByRole("button", { name: "New code" }).click();
    await t.p.locator("#cd_code").fill("spring");
    await t.p.locator("#cd_pct").fill("20");
    await t.p.locator("#cd_max").fill("");
    await t.p.getByRole("button", { name: "Save code" }).click();
    await t.p.getByText(/Saved SPRING\./).waitFor();
    const made = (await t.p.evaluate(() => window.__FIXTURES.log)).filter(([k]) => k === "save_code").pop()[1];
    ok(
      made.p_id === null && made.p_code === "spring" && made.p_percent === 20 &&
        made.p_max_uses === null &&
        made.p_practices === true && /^\d{4}-\d{2}-\d{2}$/.test(made.p_starts),
      "a new code: drop-ins by default, starting today, no limit",
    );
    await done(t);

    // 29. After a session: a coach adds someone who came without signing up, and collects what they owe.
    const PAST = practice("p-past", -1);
    const owedSignup = signup("s-owed", "p-past", {
      user_id: OTHER,
      status: "confirmed",
      paid_via: null,
      amount_cents: 1500,
      hold_expires_at: null,
      owed_since: new Date(Date.now() - HOUR).toISOString(),
      added_by: ME,
    });
    const pastCoach = (over = {}, card = false) => {
      const fx = coachFixtures(over);
      fx.tables.practices = [...fx.tables.practices, PAST];
      if (card) fx.tables.profiles[1].card_charge_ok_at = "2026-12-01T00:00:00Z";
      return fx;
    };
    const addVia = async (tp, how) => {
      await tp.locator("#p-p-past").getByRole("button", {
        name: "Coach tools ⌄",
      }).click();
      await tp.locator("#p-p-past").getByRole("button", { name: "Add player" })
        .click();
      await tp.locator("#ap_search").fill("ale");
      await tp.locator("#ap_results").getByRole("button", { name: /Alex Park/ })
        .click();
      if (how) await tp.getByRole("dialog").getByText(how).click();
      await tp.getByRole("dialog").getByRole("button", {
        name: "Add",
        exact: true,
      }).click();
    };
    t = await page(browser, base, pastCoach(), "#practices");
    ok(
      !(await t.p.locator("#p-p-open").getByRole("button", {
        name: "Add player",
      }).count()),
      "no Add player before a session starts (Invite is for that)",
    );
    await addVia(t.p);
    await t.p.getByText(
      "Added Alex Park. They owe $15 and see a Pay button in the app.",
      { exact: false },
    ).waitFor();
    let addArgs = (await t.p.evaluate(() => window.__FIXTURES.log)).filter(([k]) => k === "add_player").pop()[1];
    ok(
      addArgs.p_practice === "p-past" && addArgs.p_user === OTHER &&
        addArgs.p_role === "field" &&
        addArgs.p_how === "owe",
      "a coach adds someone to a past session; by default they owe it",
    );
    ok(
      t.calls.some((c) =>
        c.name === "coach_find_walk_in_players" &&
        c.values.p_practice === "p-past"
      ) &&
        t.calls.filter((c) => c.table === "profiles" && c.cols?.includes("medical_notes")).every((c) =>
          c.filters.includes("id")
        ),
      "Coach tools scopes medical details to the opened roster and searches for walk-ins separately",
    );
    await done(t);
    t = await page(browser, base, pastCoach({}, false), "#practices");
    await t.p.locator("#p-p-past").getByRole("button", {
      name: "Coach tools ⌄",
    }).click();
    await t.p.locator("#p-p-past").getByRole("button", { name: "Add player" })
      .click();
    await t.p.locator("#ap_search").fill("ale");
    await t.p.locator("#ap_results").getByRole("button", { name: /Alex Park/ })
      .click();
    ok(
      await t.p.getByRole("dialog").getByRole("radio", {
        name: "Charge their saved card now",
      }).isDisabled() &&
        await t.p.getByText("(they haven't allowed coach charges)").isVisible(),
      "no saved-card charge for a player who has not allowed it",
    );
    await t.p.getByRole("dialog").getByText(
      "They paid another way (cash, Venmo)",
    ).click();
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Add",
      exact: true,
    }).click();
    await t.p.getByText(/Added Alex Park/).waitFor();
    addArgs = (await t.p.evaluate(() => window.__FIXTURES.log)).filter(([k]) => k === "add_player").pop()[1];
    ok(addArgs.p_how === "manual", "...or paid another way");
    await done(t);
    t = await page(
      browser,
      base,
      pastCoach({
        functions: {
          "charge-saved-card": { ok: true, amount: 1500, card: "visa 4242" },
        },
      }, true),
      "#practices",
    );
    await addVia(t.p, "Charge their saved card now");
    await t.p.getByText("Added Alex Park and charged $15 to their visa 4242.")
      .waitFor();
    addArgs = (await t.p.evaluate(() => window.__FIXTURES.log)).filter(([k]) => k === "add_player").pop()[1];
    ok(
      addArgs.p_how === "owe" &&
        t.calls.some((c) =>
          c.type === "function" && c.name === "charge-saved-card" &&
          c.body.signup_id === "s-added"
        ),
      "charging the saved card: added as owed, then charged through charge-saved-card",
    );
    await done(t);
    t = await page(
      browser,
      base,
      pastCoach({
        functions: {
          "charge-saved-card": {
            status: 402,
            body: {
              error: "The card was declined. Send them the Pay link instead.",
            },
          },
        },
      }, true),
      "#practices",
    );
    await addVia(t.p, "Charge their saved card now");
    await t.p.locator(".fault").getByText(
      /Added Alex Park\. The card did not go through: The card was declined\. Send them the Pay link instead\. They owe \$15\./,
    ).waitFor();
    ok(
      await t.p.locator("#p-p-past .fault").count() === 1,
      "a declined card: still added, and the coach is told on that practice that they owe it",
    );
    await done(t);
    t = await page(
      browser,
      base,
      pastCoach({ coachSignups: [owedSignup] }, true),
      "#practices",
    );
    await t.p.locator("#p-p-past").getByRole("button", {
      name: "Coach tools ⌄",
    }).click();
    const orow = t.p.locator("#p-p-past .mrow").filter({
      hasText: "Alex Park",
    });
    ok(
      await orow.locator(".chip").getByText("Owes $15").isVisible() &&
        await orow.getByRole("button", { name: "Charge card" }).isVisible() &&
        await orow.getByRole("button", { name: "Mark paid" }).count() === 1 &&
        await orow.getByRole("button", { name: "Remove" }).isVisible(),
      "the roster shows who owes, with Charge card, Mark paid and Remove",
    );
    await orow.getByRole("button", { name: "Copy Pay link" }).click();
    await t.p.getByText("Pay link copied. Send it to Alex Park.").waitFor();
    ok(
      (await t.p.evaluate(() => navigator.clipboard.readText())) ===
        base + "/?pay=s-owed",
      "Copy Pay link copies the player's link",
    );
    await orow.getByRole("button", { name: "Waive" }).click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Waive" })
      .click();
    await t.p.getByText("Waived.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "waive" && a.p_signup === "s-owed"),
      "a coach can waive what is owed",
    );
    await done(t);
    t = await page(
      browser,
      base,
      pastCoach({
        coachOwed: [{
          signup_id: "s-owed",
          user_id: OTHER,
          name: "Alex Park",
          email: "alex@example.test",
          practice_id: "p-past",
          label: "Martin Luther King Jr. Pool, Friday Dec 11",
          starts_at: PAST.starts_at,
          amount_cents: 1500,
          owed_since: new Date().toISOString(),
          added_by_name: "Jamie Rivera",
          card_ok: false,
        }],
      }),
      "#coach/payments",
    );
    const ow = t.p.locator("#owed");
    await ow.getByText("Alex Park · $15").waitFor();
    ok(
      !/can't sign up for more/.test(await ow.innerText()),
      "F34: the longer explanation stays closed until it is tapped",
    );
    await ow.getByText("How this works").click();
    ok(
      /1 player owes \$15\./.test(
        await ow.innerText(),
      ) &&
        /added by Jamie Rivera/.test(await ow.innerText()) &&
        !(await ow.getByRole("button", { name: "Charge card" }).count()) &&
        await ow.getByRole("button", { name: "Copy Pay link" }).isVisible() &&
        /can't sign up for more until it's paid or waived/.test(
          await ow.innerText(),
        ),
      "Payments lists everyone who still owes, and that they can't sign up until it's settled",
    );
    await done(t);
    const OWED = [{
      signup_id: "s-ow",
      practice_id: "p-past",
      label: "Martin Luther King Jr. Pool, Friday Dec 11",
      amount: 1500,
    }];
    t = await page(browser, base, fixtures({ owed: OWED }));
    await t.p.locator(".need.owed").getByText("You owe $15.").waitFor();
    ok(
      /A coach added you to Martin Luther King Jr\. Pool, Friday Dec 11\./.test(
        await t.p.locator(".need.owed").innerText(),
      ),
      "a player sees what they owe",
    );
    await t.p.locator(".need.owed").getByRole("button", { name: "Pay $15" })
      .click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-ow/);
    ok(true, "Pay opens Stripe Checkout for what they owe");
    await done(t);
    // 022: owing blocks new signups until it is paid.
    const OWES = "You owe $15 for Martin Luther King Jr. Pool, Friday Dec 11. Pay it, then you can sign up.";
    t = await page(
      browser,
      base,
      fixtures({
        owed: OWED,
        prices: { "p-open": { via: "stripe", amount: 1500, problem: OWES } },
        tables: {
          ...fixtures().tables,
          signups: [
            signup("s-wl", "p-member", {
              status: "waitlist",
              hold_expires_at: null,
              amount_cents: 0,
            }),
          ],
        },
      }),
    );
    const oc = t.p.locator("#p-p-open");
    await oc.getByText(OWES).waitFor();
    ok(
      /A coach added you to Martin Luther King Jr\. Pool, Friday Dec 11\. Pay it to sign up for more\./
        .test(
          await t.p.locator(".need.owed").innerText(),
        ),
      "the owed banner says paying lets them sign up again",
    );
    ok(
      !(await oc.getByRole("button", { name: /Reserve a (field|goalie) spot/ })
        .count()),
      "someone who owes can't tap Field or Goalies, and the practice says why",
    );
    ok(
      /open spots go to the next person\. Pay what you owe to keep your turn\./
        .test(
          await t.p.locator("#p-p-member").innerText(),
        ) &&
        await t.p.locator("#p-p-member").getByRole("button", {
          name: "Pay $15",
        }).isVisible(),
      "on a waitlist, they're told open spots go to the next person while they owe",
    );
    await oc.getByRole("button", { name: "Pay $15" }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-ow/);
    ok(true, "Pay on the practice opens Checkout for what they owe");
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        owed: [...OWED, {
          signup_id: "s-ow2",
          practice_id: "p-past",
          label: "Martin Luther King Jr. Pool, Saturday Dec 12",
          amount: 1500,
        }],
        prices: {
          "p-open": {
            via: "stripe",
            amount: 1500,
            problem: "You owe $30 for 2 sessions. Pay them, then you can sign up.",
          },
        },
      }),
    );
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "See what you owe",
    }).click();
    await t.p.waitForFunction(() => document.activeElement && !!document.activeElement.closest(".need.owed"));
    ok(
      (await t.p.locator(".need.owed").count()) === 2,
      "with two sessions owed, See what you owe goes to the list at the top",
    );
    await done(t);
    // Three things owed on an iPhone SE (what Safari shows of it), and the practices still start on
    // the first screen. With more, the rest open on a tap.
    const owedMany = (n) =>
      Array.from({ length: n }, (_, i) => ({
        signup_id: "s-many" + i,
        practice_id: "p-past",
        label: "Martin Luther King Jr. Pool, Friday Dec " + (4 + i),
        amount: 1500,
      }));
    for (const n of [3, 5]) {
      t = await page(browser, base, fixtures({ owed: owedMany(n) }));
      await t.p.setViewportSize({ width: 375, height: 667 });
      await t.p.locator(".need.owed").first().waitFor();
      // Measured as on the live site once it takes real money: without the test-version notice.
      const seen = await t.p.locator("article.card .head").first().evaluate((el) => {
        document.querySelector("#test-notice")?.remove();
        const { bottom } = el.getBoundingClientRect();
        return {
          name: Math.round(el.querySelector("h3").getBoundingClientRect().top),
          bottom: Math.round(bottom),
          y: scrollY,
        };
      });
      ok(
        seen.y === 0 && seen.name <= 525 && seen.bottom <= 647,
        n + " things owed on an iPhone SE: the first practice shows without scrolling, its name in Safari and its " +
          `whole heading in the Home Screen app (${seen.name} and ${seen.bottom} px)`,
      );
      ok(
        (await t.p.locator(".need").count()) === (n > 3 ? 2 : 3),
        n > 3 ? "with more than three, two show and a button opens the rest" : "all three show",
      );
      if (n > 3) {
        await t.p.getByRole("button", { name: "Show 3 more" }).click();
        ok(
          (await t.p.locator(".need").count()) === 5 &&
            await t.p.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded") === "true",
          "the rest of the list opens on a tap",
        );
      }
      await done(t);
    }
    // 027: a spot held for someone who owes: they pay what they owe first, then claim or pay for the spot.
    const heldEnd = new Date(Date.now() + 25 * 6e4).toISOString();
    t = await page(
      browser,
      base,
      fixtures({
        owed: OWED,
        tables: {
          signups: [
            signup("s-hold", "p-open", {
              promoted_at: new Date().toISOString(),
              hold_expires_at: heldEnd,
            }),
          ],
        },
      }),
    );
    const hb = t.p.locator(".need.held");
    await hb.getByText(
      "A spot opened. Pay what you owe first, then pay for it.",
    ).waitFor();
    const hcard = await t.p.locator("#p-p-open").innerText();
    ok(
      /Pay what you owe first/.test(hcard) &&
        /Pay what you owe, then pay for it before then\./.test(hcard),
      "a spot held for someone who owes says to pay what they owe first",
    );
    ok(
      !(await hb.getByRole("button", { name: /Claim spot|Have a code\?/ })
        .count()) &&
        !(await t.p.locator("#p-p-open").getByRole("button", {
          name: "Claim spot",
        }).count()),
      "...with no Claim spot or code button",
    );
    await hb.getByRole("button", { name: "Pay $15" }).click();
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-ow/);
    ok(
      true,
      "...and its Pay button opens Checkout for what they owe, not for the held spot",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        owed: OWED,
        tables: {
          signups: [
            signup("s-hold2", "p-open", {
              promoted_at: new Date().toISOString(),
              amount_cents: 0,
              hold_expires_at: heldEnd,
            }),
          ],
        },
      }),
    );
    await t.p.locator(".need.held").getByText(
      "A spot opened. Pay what you owe first, then claim it.",
    )
      .waitFor();
    ok(
      !(await t.p.getByRole("button", { name: "Claim spot" }).count()),
      "a covered spot held for someone who owes can't be claimed until they pay",
    );
    await done(t);
    t = await page(browser, base, fixtures({ owed: OWED }), "", "?pay=s-ow");
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-ow/);
    ok(true, "the Pay link goes straight to Checkout once signed in");
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        owed: [],
        tables: {
          practices: [...fixtures().tables.practices, PAST],
          signups: [{
            ...owedSignup,
            user_id: ME,
            paid_via: "stripe",
            owed_since: null,
            stripe_payment_intent: "pi_ow",
          }],
          payments: [{
            id: "pay-ow",
            user_id: ME,
            signup_id: "s-owed",
            kind: "drop_in",
            description: "Practice",
            amount_cents: 1500,
            stripe_id: "pi_ow",
            created_at: new Date().toISOString(),
          }],
        },
      }),
      "",
      "?paid=s-owed",
    );
    await t.p.getByText("Got it, thank you! That one's paid.").waitFor();
    ok(
      true,
      "back from paying what they owed (Stripe confirmed it first): payment received",
    );
    await done(t);
    t = await page(browser, base, fixtures({ owed: [] }), "", "?pay=s-gone");
    await t.p.getByText(
      "Nothing to pay here. It's already paid, or the link was for another account.",
    ).waitFor();
    ok(
      !t.p.url().includes("pay="),
      "a Pay link for something already paid says so, and is cleared from the address bar",
    );
    await done(t);
    t = await page(browser, base, fixtures(), "#account");
    const cc = t.p.locator("#card-charges");
    ok(
      /Off\. If a coach adds you, you pay from the app instead\./.test(
        await cc.innerText(),
      ) &&
        !(await cc.locator("#card_ok").isChecked()),
      "coach charges are off until the player turns them on",
    );
    await cc.locator("#card_ok").check();
    await t.p.getByText("Coaches can charge your saved card now.").waitFor();
    await cc.getByText(/On since/).waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "card_ok" && a.p_ok === true) &&
        /On since/.test(await cc.innerText()),
      "a player allows coach charges on their Account page",
    );
    await done(t);

    // Reports: problems (with a banner on the other coach tabs), money, attendance, and what coaches changed.
    const problem = {
      level: "bad",
      kind: "missing_in_app",
      stripe_id: "pi_lost",
      message: "Stripe took $20 from someone@example.test on Dec 10, but the app has no record of it.",
    };
    const returnedRefund = {
      level: "bad",
      kind: "refund_returned",
      stripe_id: "re_returned",
      payment_intent: "pi_returned",
      message:
        'Alex Park did not get a $7.50 refund for "Practice Tue Dec 2": the card has expired or was canceled. It is not sent again by itself. Refund it from Payments, as account credit or to the card again.',
    };
    t = await page(
      browser,
      base,
      coachFixtures({
        problems: [problem, returnedRefund, {
          level: "warn",
          kind: "emails_waiting",
          message: "3 emails are waiting to be sent.",
        }],
        moneyChecks: [{
          id: 1,
          ran_at: "2026-12-12T11:23:00Z",
          ran_by_name: "nightly",
          days: 3,
          charges_checked: 14,
          other_apps: 2,
          fees_updated: 12,
          problems: 1,
        }],
        functions: {
          "money-check": {
            id: 2,
            checked: 31,
            other_apps: 2,
            fees_updated: 3,
            problems: [],
          },
        },
      }),
      "#coach",
    );
    await t.p.getByText("2 problems need a look.").waitFor();
    await t.p.getByRole("link", { name: "Open Reports" }).click();
    await t.p.getByRole("heading", { name: "Problems" }).waitFor();
    ok(
      await t.p.getByText(/Stripe took \$20 from someone@example.test/)
        .isVisible() &&
        await t.p.getByText("3 emails are waiting to be sent.").isVisible() &&
        !(await t.p.getByText("2 problems need a look.").count()),
      "Reports lists the problems (and the banner is not repeated there)",
    );
    ok(
      (await t.p.locator(".problem").filter({ hasText: "Stripe took $20" })
        .getByRole("link", {
          name: "Open in Stripe",
        }).getAttribute("href")) ===
        "https://dashboard.stripe.com/test/payments/pi_lost",
      "a money problem links to the payment in Stripe (test mode)",
    );
    ok(
      await t.p.getByText(
        "Nightly · 14 charges over 3 days · 2 from other apps, like TeamUp",
      ).isVisible(),
      "the last money checks are listed",
    );
    const returned = t.p.locator(".problem").filter({
      hasText: "Alex Park did not get a $7.50 refund",
    });
    ok(
      await returned.getByRole("link", { name: "Open in Stripe" }).getAttribute(
            "href",
          ) ===
          "https://dashboard.stripe.com/test/payments/pi_returned" &&
        await returned.getByRole("button", { name: "Mark reviewed" })
          .isVisible(),
      "a refund that failed later links to its payment in Stripe, and can be marked as looked at",
    );
    await t.p.locator(".problem").filter({ hasText: "Stripe took $20" })
      .getByRole("button", {
        name: "Mark reviewed",
      }).click();
    await t.p.locator("#review_note").fill("Charge from before the switch");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Mark reviewed",
    }).click();
    await t.p.getByText("Marked. It won't be listed again.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "review" && a.p_stripe_id === "pi_lost" &&
        a.p_note === "Charge from before the switch"
      ) &&
        !(await t.p.getByText(/Stripe took \$20/).count()),
      "a coach marks a money problem as looked at, with a note",
    );
    await t.p.getByRole("button", { name: "Run the check now (last 30 days)" })
      .click();
    await t.p.getByText("Checked 31 charges: everything matches. Saved 3 fees.")
      .waitFor();
    ok(
      t.calls.some((c) => c.type === "function" && c.name === "money-check" && c.body.days === 30),
      "a coach can run the money check now",
    );
    await done(t);

    const hold = {
      id: "pack-hold",
      name: "Alex Park",
      bootcamp: "Winter",
      credit_cents: 2000,
      held_since: "2026-12-12T11:23:00Z",
      reservation_id: "pack-reservation",
      stripe_customer_id: "cus_pack",
      can_record_absence: true,
    };
    t = await page(
      browser,
      base,
      coachFixtures({ packCheckoutHolds: [hold] }),
      "#coach/reports",
    );
    await t.p.getByRole("button", { name: "Review checkout" }).click();
    const holdReview = t.p.getByRole("dialog", {
      name: "Review bootcamp checkout",
    });
    const confirmHold = holdReview.getByRole("button", {
      name: "Record confirmation and release",
    });
    ok(
      await confirmHold.isDisabled() &&
        (await holdReview.getByRole("link", { name: "Open customer in Stripe" })
          .getAttribute("href")).endsWith(
            "/test/customers/cus_pack",
          ),
      "pack recovery gives staff the Stripe customer and requires a support case before release by confirmation",
    );
    await holdReview.getByLabel("Stripe support case ID").fill("case_123456");
    await confirmHold.click();
    await t.p.getByText("Checkout hold released. The player can try again.")
      .waitFor();
    ok(
      t.calls.some((c) =>
        c.type === "function" && c.name === "reconcile-pack-checkout" &&
        c.body.purchase_id === hold.id &&
        c.body.reservation_id === hold.reservation_id &&
        c.body.stripe_case === "case_123456"
      ),
      "pack recovery sends the case and the reviewed reservation snapshot",
    );
    await done(t);

    const moneyReport = [
      {
        month: "2026-10-01",
        category: "Practices",
        payments: 0,
        gross_cents: 0,
        refunds_cents: -750,
        fees_cents: 0,
        net_cents: 750,
        fees_unknown: 0,
      },
      {
        month: "2026-11-01",
        category: "Practices",
        payments: 20,
        gross_cents: 30000,
        refunds_cents: 2250,
        fees_cents: 1480,
        net_cents: 26270,
        fees_unknown: 0,
      },
      {
        month: "2026-12-01",
        category: "Practices",
        payments: 10,
        gross_cents: 15000,
        refunds_cents: 750,
        fees_cents: 740,
        net_cents: 13510,
        fees_unknown: 0,
      },
      {
        month: "2026-12-01",
        category: "Memberships",
        payments: 2,
        gross_cents: 9000,
        refunds_cents: 0,
        fees_cents: 322,
        net_cents: 8678,
        fees_unknown: 1,
      },
      {
        month: "2026-12-01",
        category: "Paid to a coach",
        payments: 1,
        gross_cents: 1500,
        refunds_cents: 0,
        fees_cents: 0,
        net_cents: 1500,
        fees_unknown: 0,
      },
    ];
    const moneyLines = [{
      paid_at: "2026-12-02T18:00:00Z",
      month: "2026-12-01",
      receipt_no: 41,
      name: '=Alex, "Al" Park',
      category: "Practices",
      kind: "drop_in",
      description: "Practice Tue Dec 2",
      amount_cents: 1500,
      fee_cents: 74,
      stripe_id: "pi_1",
    }, {
      paid_at: "2026-12-03T18:00:00Z",
      month: "2026-12-01",
      receipt_no: 42,
      name: "Blair Chen",
      category: "Practices",
      kind: "refund",
      description: "Refund: Practice Tue Dec 2",
      amount_cents: -750,
      fee_cents: null,
      stripe_id: "re_1",
    }];
    t = await page(
      browser,
      base,
      coachFixtures({ moneyReport, moneyLines }),
      "#coach/reports",
    );
    await openReport(t.p, "Money");
    await t.p.getByRole("heading", { name: "December 2026" }).waitFor();
    const stat = await t.p.locator(".stat.four").innerText();
    ok(
      /\$540\s+Paid in the app/.test(stat) && /\$22.50\s+Refunded/.test(stat) &&
        /\$25.42\s+Stripe fees/.test(stat) &&
        /\$492.08\s+Net/.test(stat),
      "money totals for the period: paid, refunded, Stripe fees and net (coach-collected money kept apart)",
    );
    ok(
      await t.p.getByText(
        "Plus $15 that coaches marked as paid to them (cash, Venmo), not through the app.",
      )
        .isVisible(),
      "money paid to a coach is shown separately",
    );
    ok(
      await t.p.getByText(
        /1 payment doesn't have Stripe's fee yet, so the fees shown are a little low/,
      ).isVisible(),
      "says when some Stripe fees are not known yet",
    );
    const oct = await t.p.locator("section", {
      has: t.p.getByRole("heading", { name: "October 2026" }),
    }).innerText();
    ok(
      /0 payments · \$0 paid · \$7\.50 back from failed refunds[\s\S]*\$7\.50/
        .test(oct),
      "a month where an earlier refund failed says the money came back: " +
        JSON.stringify(oct),
    );
    const dec = t.p.locator("section", {
      has: t.p.getByRole("heading", { name: "December 2026" }),
    });
    ok(
      /Memberships[\s\S]*2 payments · \$90 paid · \$3.22 fees[\s\S]*\$86.78/
        .test(await dec.innerText()) &&
        /Net through the app\s+\$221.88/.test(await dec.innerText()),
      "each month lists what the money paid for, newest month first, with its net",
    );
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "money_report" && /^\d{4}-01-01$/.test(a.p_from)
      ),
      "This year runs from January 1",
    );
    const csvDl = t.p.waitForEvent("download");
    await t.p.getByRole("button", { name: "Every payment (CSV)" }).click();
    const csv = fs.readFileSync(await (await csvDl).path(), "utf8");
    ok(
      csv.startsWith(
        "﻿Date,Receipt,Name,What for,Type,Description,Amount,Stripe fee,Stripe id\r\n",
      ) &&
        csv.includes(
          '2026-12-02,41,"\'=Alex, ""Al"" Park",Practices,Payment,Practice Tue Dec 2,15.00,0.74,pi_1',
        ) &&
        csv.includes(
          "2026-12-03,42,Blair Chen,Practices,Refund,Refund: Practice Tue Dec 2,-7.50,,re_1",
        ),
      "the payment spreadsheet is valid CSV, refunds are negative, and a name cannot run as a formula",
    );
    const bigLines = Array.from(
      { length: 1234 },
      (_, i) => ({
        ...moneyLines[0],
        receipt_no: 100 + i,
        name: "Player " + i,
        stripe_id: "pi_m" + i,
      }),
    );
    await t.p.evaluate((x) => {
      window.__FIXTURES.moneyLines = x;
    }, bigLines);
    const bigDl = t.p.waitForEvent("download");
    await t.p.getByRole("button", { name: "Every payment (CSV)" }).click();
    ok(
      fs.readFileSync(await (await bigDl).path(), "utf8").trim().split("\r\n")
        .length === 1235,
      "the payment spreadsheet has every payment when there are more than 1,000",
    );
    await t.p.getByRole("button", { name: "Last year" }).click();
    await t.p.getByRole("heading", { name: "December 2026" }).waitFor();
    const [, lastYear] = (await t.p.evaluate(() => window.__FIXTURES.log))
      .filter(([k]) => k === "money_report").at(-1);
    ok(
      lastYear.p_to.endsWith("-12-31"),
      "switching to last year reloads the report for that year",
    );
    const [monthly] = await Promise.all([
      t.p.waitForEvent("download"),
      t.p.getByRole("button", { name: "Monthly totals (CSV)" }).click(),
    ]);
    ok(
      monthly.suggestedFilename() ===
          "sf-tsunami-money-by-month-" + lastYear.p_from + "-to-" +
            lastYear.p_to + ".csv" &&
        fs.readFileSync(await monthly.path(), "utf8").includes(
          "2026-12,Memberships,2,90.00,0.00,3.22,86.78",
        ),
      "the monthly CSV uses the selected report range and exports the same amounts",
    );
    await done(t);

    const weeksFx = [];
    for (let i = 0; i < 26; i++) {
      const d = new Date(Date.UTC(2026, 5, 15) + i * 7 * 864e5).toISOString()
        .slice(0, 10);
      // One row per week (034): TeamUp's history, then the app.
      weeksFx.push(
        i < 20
          ? {
            week: d,
            source: "teamup",
            sessions: 3,
            attended: 30 + i,
            no_shows: 1,
            late_cancels: 0,
            players: 25,
            spots: null,
            attended_of_spots: null,
            waitlisted: null,
          }
          : {
            week: d,
            source: "app",
            sessions: 3,
            attended: 36,
            no_shows: 2,
            late_cancels: 1,
            players: 30,
            spots: 39,
            attended_of_spots: 36,
            waitlisted: 4,
          },
      );
    }
    const sessFx = [
      {
        starts_at: "2026-12-02T02:45:00Z",
        kind: "practice",
        place: "MLK Pool",
        source: "app",
        came: 20,
        goalies: 2,
        no_shows: 1,
        late_cancels: 0,
        waitlisted: 3,
        spots: 22,
      },
      {
        starts_at: "2026-06-20T17:00:00Z",
        kind: "practice",
        place: "CCSF",
        source: "teamup",
        came: 15,
        goalies: 3,
        no_shows: 0,
        late_cancels: 1,
        waitlisted: null,
        spots: null,
      },
    ];
    t = await page(
      browser,
      base,
      coachFixtures({
        attWeeks: weeksFx,
        attSessions: sessFx,
        attSlots: [
          {
            kind: "practice",
            weekday: 6,
            day_name: "Saturday",
            start_time: "10:00 AM",
            place: "CCSF",
            sessions: 4,
            avg_attended: 17.4,
            avg_spots: null,
            fill_pct: null,
            avg_waitlisted: null,
            no_shows: 0,
            late_cancels: 1,
          },
          {
            kind: "practice",
            weekday: 2,
            day_name: "Tuesday",
            start_time: "6:45 PM",
            place: "MLK Pool",
            sessions: 12,
            avg_attended: 12.4,
            avg_spots: 13,
            fill_pct: 95,
            avg_waitlisted: 2.5,
            no_shows: 3,
            late_cancels: 1,
          },
        ],
      }),
      "#coach/reports",
    );
    await openReport(t.p, "Attendance");
    await t.p.getByRole("heading", { name: "By time slot" }).waitFor();
    ok(
      await t.p.locator(".chart .col").count() === 26 &&
        /36\s+Attended per week/.test(
          await t.p.locator(".stat").first().innerText(),
        ) &&
        /12\.0\s+Average per session/.test(
          await t.p.locator(".stat").first().innerText(),
        ) &&
        /92%\s+Of spots filled/.test(
          await t.p.locator(".stat").first().innerText(),
        ),
      "attendance shows 26 weekly columns and the last 4 weeks' averages",
    );
    await t.p.locator(".chart .col").nth(3).hover();
    ok(
      (await t.p.locator(".chart .tip").innerText()) ===
        "Week of Jul 6: 33 players over 3 sessions (TeamUp)",
      "hovering a week says how many attended and where the numbers come from",
    );
    await t.p.locator(".chart .col").nth(3).focus();
    ok(
      await t.p.locator(".chart .tip").isVisible(),
      "...and so does moving to it with the keyboard",
    );
    ok(
      await t.p.getByText(
        "12 sessions · 12.4 attended on average, of 13 spots · 2.5 left waiting · 3 no-shows",
      )
        .isVisible() && await t.p.getByText("95% full").isVisible(),
      "each time slot shows how full it runs",
    );
    ok(
      await t.p.getByText("4 sessions · 17.4 attended on average", {
        exact: true,
      }).isVisible() &&
        !(await t.p.getByText(/null/).count()),
      "a time slot from TeamUp's history, which has no spots, says how many attended without a fill rate",
    );
    await t.p.locator("summary", { hasText: "Session by session (2)" }).click();
    const sesRows = await t.p.locator("details", {
      hasText: "Session by session",
    }).locator("tbody tr").allInnerTexts();
    ok(
      sesRows.length === 2 &&
        /MLK Pool\s+20\s+2\s+1\s+0\s+22\s+the app/.test(sesRows[0]) &&
        /CCSF\s+15\s+3\s+0\s+1\s+—\s+TeamUp/.test(sesRows[1]),
      "every session is listed, newest first, with goalies counted among those who attended",
    );
    await t.p.locator("summary", { hasText: "Week by week" }).click();
    const weekBox = t.p.locator("details", { hasText: "Week by week" });
    ok(
      await weekBox.locator("tbody tr").count() === 26,
      "the chart's numbers are also in a table",
    );
    // The page redraws every 15 seconds; that must not close what a coach opened, scroll the table back, or lose focus.
    await weekBox.locator(".scrollx").evaluate((el) => {
      el.scrollLeft = 30;
    });
    await t.p.locator("summary", { hasText: "Week by week" }).focus();
    const nCalls = t.calls.length;
    await t.p.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await t.p.waitForTimeout(400);
    ok(
      t.calls.length > nCalls &&
        await t.p.locator("details", { hasText: "Week by week" }).evaluate((
          el,
        ) => el.open) &&
        (await weekBox.locator(".scrollx").evaluate((el) => el.scrollLeft)) ===
          30 &&
        await t.p.evaluate(() => /Week by week/.test(document.activeElement.textContent)),
      "the 15-second refresh keeps an open section open, a wide table where it was scrolled, and keyboard focus where it was",
    );
    await done(t);

    // 032: the Members report: renewals coming up, birthdays (no year), account credit, and pauses.
    t = await page(
      browser,
      base,
      coachFixtures({
        renewals: [{
          user_id: OTHER,
          name: "Alex Park",
          plan: "Monthly",
          amount_cents: 5400,
          renews_on: "2026-12-20",
          ends: false,
          source: "stripe",
        }, {
          user_id: "33333333-0000-0000-0000-000000000003",
          name: "Blair Chen",
          plan: "Annual",
          amount_cents: null,
          renews_on: "2026-12-28",
          ends: true,
          source: "once",
        }],
        birthdays: [{
          user_id: OTHER,
          name: "Alex Park",
          month_day: "Dec 15",
          days: 0,
        }, {
          user_id: "33333333-0000-0000-0000-000000000003",
          name: "Blair Chen",
          month_day: "Dec 19",
          days: 4,
        }],
        balances: [{ user_id: OTHER, name: "Alex Park", balance_cents: 1250 }],
        pauses: [{
          id: "pz-1",
          user_id: OTHER,
          name: "Alex Park",
          starts_on: "2026-12-20",
          ends_on: "2026-12-26",
          shift_days: 7,
          note: "Travel",
          stripe: true,
        }],
      }),
      "#coach/reports",
    );
    await openReport(t.p, "Members");
    await t.p.getByRole("heading", { name: "Renewals coming up" }).waitFor();
    const memRep = await t.p.locator("main").innerText();
    ok(
      /Alex Park[\s\S]*Monthly · renews Sun Dec 20 · \$54/.test(memRep) &&
        /Blair Chen[\s\S]*Annual · ends Mon Dec 28/.test(memRep),
      "032: renewals show what each will charge, and which end instead",
    );
    ok(
      /Alex Park[\s\S]*Today[\s\S]*Blair Chen[\s\S]*Dec 19 · in 4 days/.test(
        memRep,
      ) && !/19[89]\d/.test(memRep),
      "032: birthdays show the day, not the year",
    );
    ok(
      /Account credit[\s\S]*Alex Park[\s\S]*\$12\.50/.test(memRep) &&
        /Total \$12\.50/.test(memRep),
      "032: credit balances and their total",
    );
    ok(
      /Pauses[\s\S]*Alex Park[\s\S]*Sun Dec 20 – Sat Dec 26 · 7 days/.test(
        memRep,
      ),
      "032: pauses on now or coming up",
    );
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "coach_renewals" &&
        c.values.p_days === 30
      ) &&
        t.calls.some((c) =>
          c.type === "rpc" && c.name === "coach_birthdays" &&
          c.values.p_days === 14
        ),
      "032: renewals look 30 days ahead, birthdays 14",
    );
    await done(t);

    const acts = [
      {
        id: 9,
        at: "2026-12-12T20:00:00Z",
        actor_name: "Jamie Rivera",
        action: "blocked",
        subject_user: OTHER,
        subject_name: "Alex Park",
        practice_id: null,
        summary: "Blocked Alex Park: Missed payments",
      },
      {
        id: 8,
        at: "2026-12-11T20:00:00Z",
        actor_name: "Jamie Rivera",
        action: "settings",
        subject_user: null,
        subject_name: "",
        practice_id: null,
        summary: "Changed settings: cancel cut-off (hours before) 2 → 3",
      },
    ];
    const olderActivity = Array.from(
      { length: 99 },
      (_, i) => ({ ...acts[1], id: 7 - i, summary: "Older staff change " + i }),
    );
    t = await page(
      browser,
      base,
      coachFixtures({
        activity: [...acts, ...olderActivity],
        members: [member(OTHER, "Alex", "Park", {})],
      }),
      "#coach/members",
    );
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await t.p.getByRole("link", { name: "What coaches changed for Alex" })
      .click();
    await t.p.getByRole("heading", { name: "What coaches changed" }).waitFor();
    await t.p.getByText("Only changes for Alex Park.").waitFor();
    ok(
      await t.p.getByText("Blocked Alex Park: Missed payments").isVisible() &&
        !(await t.p.getByText(/Changed settings/).count()),
      "a member's details link to what coaches changed for them",
    );
    await t.p.getByRole("button", { name: "Show everyone" }).click();
    await t.p.getByText("Changed settings: cancel cut-off (hours before) 2 → 3")
      .waitFor();
    ok(true, "...and Show everyone lists all changes, newest first");
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = "coach_activity";
    });
    await t.p.getByRole("button", { name: "Show older" }).click();
    await t.p.waitForFunction(() => window.__heldRpcs.coach_activity?.length === 1);
    await t.p.evaluate(() => {
      window.__FIXTURES.holdRpc = null;
    });
    await t.p.getByRole("button", { name: "Only Alex" }).click();
    await t.p.getByText("Only changes for Alex Park.").waitFor();
    await t.p.evaluate(async () => {
      window.__releaseRpc("coach_activity");
      await new Promise(requestAnimationFrame);
    });
    ok(
      await t.p.getByText("Blocked Alex Park: Missed payments").isVisible() &&
        !(await t.p.getByText(/Older staff change/).count()),
      "a delayed older activity page cannot overwrite the newly selected member's activity",
    );
    await done(t);

    t = await page(
      browser,
      base,
      coachFixtures({
        treasurerSummary: {
          gross_cents: 21000,
          refunds_cents: 3000,
          manual_cents: 1000,
          recorded_stripe_fees_cents: 600,
          estimated_missing_fees_cents: 0,
          charges_without_fee: 0,
          net_app_cents: 17400,
          bank_payout_cents: 15800,
          payouts_live: false,
          complimentary_players: 2,
          complimentary_visits: 3,
          complimentary_value_cents: 4500,
        },
        treasurerDeferred: [{ plan: "Annual", memberships: 1, estimated_memberships: 0, deferred_cents: 24822 }],
        treasurerGrants: [
          { reason: "scholarship", source: "complimentary", players: 2, uses: 3, value_cents: 4500 },
          { reason: null, source: "practice_discounts", players: 1, uses: 1, value_cents: 750 },
        ],
        treasurerPools: [{
          pool: "Jean E. Brink Pool",
          practices_held: 2,
          checkins: 23,
          average_attendance: 11.5,
          revenue_cents: 17300,
        }],
      }),
      "#coach/reports",
    );
    await openReport(t.p, "Treasurer");
    await t.p.getByRole("heading", { name: "Treasurer (501c3)", exact: true }).waitFor();
    ok(
      await t.p.getByRole("row", { name: /^Stripe account bank payouts .*\$158$/ }).isVisible() &&
        await t.p.getByRole("table", { name: "Pool permit ROI" }).getByText("Jean E. Brink Pool").isVisible(),
      "treasurer: the report shows separate bank payouts and indoor pool totals",
    );
    ok(
      await t.p.getByRole("row", { name: "Financial aid: Complimentary practices 2 3 $45" }).isVisible() &&
        await t.p.getByRole("row", { name: /^No reason set: Drop-in discounts 1 1 \$7\.50$/ }).isVisible(),
      "treasurer: aid and discounts are listed by reason",
    );
    const boardCsv = t.p.waitForEvent("download");
    await t.p.getByRole("button", { name: "Download CSV", exact: true }).click();
    ok((await boardCsv).suggestedFilename().startsWith("tsunami-treasurer-"), "treasurer: downloads the board CSV");
    await done(t);

    // Your data: download it, and close the account (blocked first, then with warnings and a typed confirmation).
    t = await page(
      browser,
      base,
      fixtures({
        closing: {
          closed: false,
          warnings: [],
          blockers: [
            "You're signed up for 1 upcoming session. Cancel it first, so any refund comes back to you.",
          ],
        },
      }),
      "#account",
    );
    const dl = t.p.waitForEvent("download");
    await t.p.locator("#your-data").getByRole("button", {
      name: "Download my data",
    }).click();
    const file = await dl;
    const body = JSON.parse(fs.readFileSync(await file.path(), "utf8"));
    ok(
      file.suggestedFilename() ===
          "sf-tsunami-my-data-" +
            new Intl.DateTimeFormat("en-CA", {
              timeZone: "America/Los_Angeles",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).format(new Date()) + ".json" &&
        body.profile && body.profile.id === ME,
      "Download my data saves a JSON file of everything held about the player",
    );
    await t.p.locator("#your-data").getByRole("button", {
      name: "Close my account…",
    }).click();
    await t.p.getByRole("heading", { name: "Before you close your account" })
      .waitFor();
    ok(
      await t.p.getByText("Cancel it first, so any refund comes back to you.")
        .isVisible(),
      "closing an account with an upcoming signup says what to do first",
    );
    await t.p.getByRole("button", { name: "OK" }).click();
    ok(
      !t.calls.some((c) => c.type === "function" && c.name === "close-account"),
      "...and does not close it",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        closing: {
          closed: false,
          blockers: [],
          warnings: [
            "Your Monthly membership ends now (it would have run through Jan 4, 2027), with no refund for the time left. It won't renew.",
          ],
        },
      }),
      "#account",
    );
    await t.p.locator("#your-data").getByRole("button", {
      name: "Close my account…",
    }).click();
    await t.p.getByRole("heading", { name: "Close your account?" }).waitFor();
    ok(
      await t.p.getByText(/Monthly membership ends now/).isVisible(),
      "the close dialog lists what the player loses",
    );
    const closeBtn = t.p.getByRole("button", {
      name: "Close my account",
      exact: true,
    });
    ok(
      await closeBtn.isDisabled(),
      "...and the button stays off until they type CLOSE",
    );
    await t.p.locator("#close_confirm").fill("close");
    await closeBtn.click();
    await t.p.getByText(
      "Your account is closed. Thanks for playing with SF Tsunami.",
    ).waitFor();
    ok(
      t.calls.some((c) => c.type === "function" && c.name === "close-account") &&
        await t.p.getByRole("heading", { name: "Sign in" }).isVisible(),
      "closing calls close-account, signs out and says the account is closed",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          profiles: [{
            ...fixtures().tables.profiles.find((x) => x.id === ME),
            closed_at: new Date().toISOString(),
            first_name: "Closed account",
            last_name: "",
          }],
        },
      }),
    );
    await t.p.getByRole("heading", { name: "Your account is closing" })
      .waitFor();
    await t.p.getByRole("button", { name: "Finish closing" }).click();
    await t.p.getByText(
      "Your account is closed. Thanks for playing with SF Tsunami.",
    ).waitFor();
    ok(
      true,
      "a closing that stopped partway shows one button that finishes it",
    );
    await done(t);
    // The real bug on the live site: the server had already ended the session, supabase-js kept it, and the page
    // stayed on "Your account is closing".
    t = await page(
      browser,
      base,
      fixtures({
        signOutMissing: true,
        tables: {
          profiles: [{
            ...fixtures().tables.profiles.find((x) => x.id === ME),
            closed_at: new Date().toISOString(),
            first_name: "Closed account",
            last_name: "",
          }],
        },
      }),
    );
    await t.p.getByRole("button", { name: "Finish closing" }).click();
    await t.p.getByText(
      "Your account is closed. Thanks for playing with SF Tsunami.",
    ).waitFor();
    ok(
      await t.p.getByRole("heading", { name: "Sign in" }).isVisible() &&
        !await t.p.getByRole("heading", { name: "Your account is closing" })
          .isVisible(),
      "finishing a close signs out even when the server has already ended the session",
    );
    await done(t);
    t = await page(browser, base, fixtures({ signOutMissing: true }));
    await t.p.locator(".mebtn").click();
    await t.p.getByRole("link", { name: "Account and receipts" }).click();
    await t.p.getByRole("button", { name: "Sign out", exact: true }).click();
    await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
    ok(
      t.calls.some((c) => c.type === "auth" && c.name === "signOut" && c.scope === "global"),
      "Sign out ends the player's sessions everywhere...",
    );
    ok(
      t.calls.some((c) => c.type === "auth" && c.name === "_removeSession"),
      "...and still signs out here when the server had already ended this one",
    );
    await done(t);

    // 33. Keyboard only: Tab reaches a spot and Enter takes it; dialogs keep focus inside, Escape backs out
    //     without doing anything, and focus returns to the button that opened the dialog.
    t = await page(
      browser,
      base,
      fixtures({
        tables: {
          signups: [
            signup("s-paid", "p-open", {
              status: "confirmed",
              paid_via: "stripe",
              stripe_payment_intent: "pi_9",
              hold_expires_at: null,
            }),
          ],
        },
      }),
    );
    await t.p.locator("#p-p-open").waitFor();
    const focusedName = () =>
      t.p.evaluate(() => {
        const a = document.activeElement;
        return a
          ? (a.getAttribute("aria-label") || a.textContent || "").replace(
            /\s+/g,
            " ",
          ).trim()
          : "";
      });
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await t.p.keyboard.press("Tab");
      reached = /^Cancel spot$/.test(await focusedName());
    }
    ok(reached, "Tab alone reaches the Cancel spot button");
    await t.p.keyboard.press("Enter");
    const dlg = t.p.getByRole("dialog");
    await dlg.waitFor();
    ok(
      await dlg.getAttribute("aria-labelledby") &&
        (await t.p.getByRole("dialog", { name: /Cancel/ }).count()) === 1,
      "the dialog is named by its title",
    );
    let inside = true;
    for (let i = 0; i < 6; i++) {
      await t.p.keyboard.press("Tab");
      inside = inside &&
        await t.p.evaluate(() => !!document.activeElement.closest(".sheet"));
    }
    await t.p.keyboard.press("Shift+Tab");
    inside = inside &&
      await t.p.evaluate(() => !!document.activeElement.closest(".sheet"));
    ok(inside, "Tab and Shift+Tab stay inside the open dialog");
    await t.p.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });
    ok(
      !t.calls.some((c) => c.type === "function" && c.name === "cancel-signup") &&
        /^Cancel spot$/.test(await focusedName()),
      "Escape closes the dialog without cancelling, and focus goes back to Cancel spot",
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
      .click();
    await t.p.locator(".back").click({ position: { x: 5, y: 5 } });
    await dlg.waitFor({ state: "detached" });
    ok(
      !t.calls.some((c) => c.type === "function" && c.name === "cancel-signup"),
      "tapping outside the dialog backs out too",
    );
    await done(t);
    t = await page(browser, base, fixtures());
    await t.p.locator("#p-p-open").waitFor();
    reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await t.p.keyboard.press("Tab");
      reached = /^Reserve a field spot: /.test(await focusedName());
    }
    ok(
      reached,
      "Tab alone reaches a spot; its name says what it does, then what's on it",
    );
    await t.p.keyboard.press("Enter");
    await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-new/);
    ok(true, "Enter on the spot holds it and goes to Stripe Checkout");
    await done(t);

    // 34a. Losing your place (James, Dec 22). A full redraw kept the same distance from the top, so a banner that
    //      appeared above pushed what you were reading down the screen; now the part you were looking at stays put.
    t = await page(browser, base, fixtures(), "#account");
    const yourData = t.p.locator("#your-data");
    await yourData.waitFor();
    await yourData.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const dataTop = await yourData.evaluate((el) => el.getBoundingClientRect().top);
    await t.p.evaluate(() =>
      Object.assign(window.__FIXTURES.tables.profiles[0], {
        usaw_status: "Action Required",
        usaw_status_as_of: "2026-12-15",
      })
    );
    await refreshVisible(t.p);
    await t.p.locator("#usaw-status").waitFor({ state: "attached" });
    const dataTopAfter = await yourData.evaluate((el) => el.getBoundingClientRect().top);
    ok(
      await t.p.evaluate(() => scrollY > 0) &&
        Math.abs(dataTopAfter - dataTop) < 2,
      "a redraw that adds a banner above keeps the section you were reading where it was on screen" +
        ` (moved ${Math.round(dataTopAfter - dataTop)} px)`,
    );
    await done(t);

    // 34b. Reloading the page (the phone discarding the app in the background, or Back from Stripe Checkout) comes
    //      back to the same place on the same screen, once the practices have loaded. Reads are slow, as on a phone, so
    //      the page is still short when the browser would put the scroll back on its own.
    const slowFx = fixtures();
    slowFx.slowReads = 800;
    t = await page(browser, base, slowFx, "#practices");
    const later = t.p.locator("article.card").last();
    await later.waitFor();
    await later.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await t.p.evaluate(() => window.scrollBy(0, -40));
    const laterId = await later.getAttribute("id");
    const laterTop = await later.evaluate((el) => el.getBoundingClientRect().top);
    await t.p.reload();
    const again = t.p.locator("#" + laterId);
    await again.waitFor();
    await t.p.waitForTimeout(300);
    const laterTopAfter = await again.evaluate((el) => el.getBoundingClientRect().top);
    ok(
      laterTop > 0 && await t.p.evaluate(() => scrollY > 0) &&
        Math.abs(laterTopAfter - laterTop) < 2,
      "reloading comes back to the same practice at the same place on screen" +
        ` (moved ${Math.round(laterTopAfter - laterTop)} px)`,
    );
    await done(t);

    // 34. Opening a practice's roster or coach tools keeps the page where it is (it used to jump to the top),
    //     and keeps focus on the button; going to another page starts at the top.
    t = await page(browser, base, coachFixtures(), "#practices");
    const card = t.p.locator("#p-p-free");
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    await t.p.evaluate(() => window.scrollBy(0, 150));
    const y0 = await t.p.evaluate(() => scrollY);
    const top0 = await card.evaluate((el) => el.getBoundingClientRect().top);
    await card.getByRole("button", { name: "See roster" }).click();
    await card.getByRole("button", { name: "Hide roster" }).waitFor();
    ok(
      y0 > 300 &&
        Math.abs(
            (await card.evaluate((el) => el.getBoundingClientRect().top)) -
              top0,
          ) < 2,
      "See roster keeps the practice where it was on screen",
    );
    ok(
      await t.p.evaluate(() => /Hide roster/.test(document.activeElement.textContent)),
      "...and focus stays on its button",
    );
    await card.getByRole("button", { name: "Coach tools" }).click();
    await card.getByRole("button", { name: "Close coach tools" }).waitFor();
    ok(
      Math.abs(
            (await card.evaluate((el) => el.getBoundingClientRect().top)) -
              top0,
          ) < 2 &&
        await t.p.evaluate(() => /Close coach tools/.test(document.activeElement.textContent)) &&
        (await card.getByRole("button", { name: "Close coach tools" })
            .getAttribute("aria-expanded")) === "true",
      "Coach tools on a practice opens in place too",
    );
    await t.p.evaluate(() => {
      location.hash = "#account";
    });
    await t.p.getByRole("heading", { name: "Your data" }).waitFor();
    ok(
      await t.p.evaluate(() => scrollY) === 0,
      "going to another page starts at the top",
    );
    ok(
      !await t.p.locator("#debug-panel").count() &&
        !await t.p.evaluate(() => performance.getEntriesByType("resource").some((r) => /debug\.js/.test(r.name))),
      "the debug log is not loaded on a normal visit",
    );
    await done(t);
    // The public practice roster keeps player rows when the list changes order.
    const rosterFixture = fixtures();
    const [firstRosterRow] = rosterFixture.tables.practice_roster;
    rosterFixture.tables.practice_roster.push(
      {
        ...firstRosterRow,
        user_id: "roster-player",
        display_name: "Blair C.",
        status: "waitlist",
        place: 1,
      },
      { ...firstRosterRow, user_id: null, display_name: "Casey N. (TeamUp)" },
    );
    t = await page(browser, base, rosterFixture, "#practices");
    const publicRoster = t.p.locator("#p-p-open .roster");
    const rosterToggle = t.p.locator("#p-p-open").getByRole("button", {
      name: "See roster",
    });
    await rosterToggle.click();
    await t.p.waitForFunction(() => window.__CALLS.some((c) => c.table === "practice_roster"));
    ok(
      t.calls.some((c) => c.table === "practice_roster" && c.filters.includes("practice_id")),
      "an expanded roster fetches only practice-filtered detail",
    );
    const blairRow = publicRoster.locator(".r").filter({ hasText: "Blair C." });
    await blairRow.evaluate((el) => {
      window.__blairRosterRow = el;
      window.__teamupRosterRow = el.previousElementSibling;
    });
    await t.p.evaluate(() => {
      const rows = window.__FIXTURES.tables.practice_roster;
      rows.shift();
      Object.assign(rows[0], { status: "pending", place: null });
    });
    await refreshVisible(t.p);
    await blairRow.getByText("Field · paying", { exact: true }).waitFor();
    ok(
      await blairRow.evaluate((el) =>
        el === window.__blairRosterRow &&
        el.nextElementSibling === window.__teamupRosterRow &&
        el.parentElement.firstElementChild === el
      ) &&
        await t.p.locator("#p-p-open").getByRole("button", {
          name: "Hide roster",
        }).evaluate((el) => el === document.activeElement),
      "a reordered player roster keeps the same signup and TeamUp rows and keeps focus on the expanded roster",
    );
    await done(t);

    // 34b. The background refresh keeps the actual card and action nodes when counts and countdowns change.
    const clock = Date.now();
    const opening = practice("clock", 1, {
      opens_at: new Date(clock + 155000).toISOString(),
    });
    const practiceUpdates = fixtures();
    practiceUpdates.tables.practices.unshift(opening);
    practiceUpdates.tables.practices.find((p) => p.id === "p-open").field_cap = 2;
    t = await page(
      browser,
      base,
      practiceUpdates,
      "#practices",
      "",
      (p) => p.clock.setFixedTime(new Date(clock)),
    );
    const changing = t.p.locator("#p-p-open");
    const countdown = t.p.locator("#p-clock .chip");
    await t.p.getByText("Opens in 2m", { exact: true }).waitFor();
    const field = changing.getByRole("button", {
      name: /Reserve a field spot/,
    });
    await field.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
      window.__practiceAction = el;
      window.__practiceCard = el.closest("article");
      window.__practiceTop = el.getBoundingClientRect().top;
      window.__practiceY = scrollY;
      window.__practiceCountdown = document.querySelector("#p-clock .chip");
      window.__practiceOpening = document.querySelector("#p-clock");
    });
    await t.p.clock.setFixedTime(new Date(clock + 75000));
    await t.p.evaluate(() => {
      const roster = window.__FIXTURES.tables.practice_roster;
      roster.push({
        ...roster[0],
        user_id: "live-field",
        display_name: "New P.",
        created_at: new Date().toISOString(),
      });
      roster.push({
        ...roster[0],
        user_id: "live-wait",
        display_name: "Waiting P.",
        status: "waitlist",
        place: 1,
      });
    });
    await refreshVisible(t.p);
    const waitlist = changing.getByRole("button", {
      name: /Join the field waitlist/,
    });
    await waitlist.getByText("2/2", { exact: true }).waitFor();
    await t.p.getByText("Opens in 1m", { exact: true }).waitFor();
    ok(
      (await waitlist.innerText()).includes("1 waiting") &&
        (await changing.getByText("2 going").count()) === 1,
      "a Practices refresh updates availability, waitlist and roster counts together",
    );
    ok(
      await waitlist.evaluate((el) =>
        el === window.__practiceAction &&
        el.closest("article") === window.__practiceCard &&
        document.activeElement === el && window.__practiceY > 0 &&
        Math.abs(scrollY - window.__practiceY) < 2
      ),
      "spot counts change in the original focused action without moving the page",
    );
    ok(
      await countdown.evaluate((el) => el === window.__practiceCountdown),
      "the countdown changes on its original chip",
    );

    await t.p.clock.setFixedTime(new Date(clock + 156000));
    await refreshVisible(t.p);
    const newlyOpen = t.p.locator("#p-clock").getByRole("button", {
      name: /Reserve a field spot/,
    });
    await newlyOpen.waitFor();
    ok(
      await newlyOpen.evaluate((el) =>
        el.closest("article") === window.__practiceOpening &&
        window.__practiceCountdown.textContent === "Open"
      ),
      "crossing signup time expands the same card and enables its booking action",
    );
    ok(
      await waitlist.evaluate((el) =>
        el === window.__practiceAction && document.activeElement === el &&
        Math.abs(el.getBoundingClientRect().top - window.__practiceTop) < 2
      ),
      "expanding an earlier card keeps the current keyboard action at the same place on screen",
    );
    await done(t);

    // Identically labeled payment actions still belong to specific signups when an earlier banner goes away.
    const due = [{
      signup_id: "s-first-due",
      practice_id: "p-open",
      label: "the first session",
      amount: 1500,
    }, {
      signup_id: "s-second-due",
      practice_id: "p-member",
      label: "the second session",
      amount: 1500,
    }];
    t = await page(browser, base, fixtures({ owed: due }), "#practices");
    const secondDue = t.p.locator(".need.owed").filter({
      hasText: "the second session",
    }).getByRole("button", {
      name: "Pay $15",
    });
    await secondDue.evaluate((el) => {
      el.focus();
      window.__paymentAction = el;
    });
    await t.p.evaluate(() => window.__FIXTURES.owed.shift());
    await refreshVisible(t.p);
    await t.p.locator(".need.owed").filter({ hasText: "the first session" })
      .waitFor({ state: "detached" });
    ok(
      await secondDue.evaluate((el) => el === window.__paymentAction && el === document.activeElement),
      "removing a payment banner keeps focus on the same remaining signup",
    );
    await t.p.evaluate(() => window.__FIXTURES.owed.pop());
    await refreshVisible(t.p);
    await secondDue.waitFor({ state: "detached" });
    ok(
      await t.p.getByRole("tab", { name: "All" }).evaluate((el) => el === document.activeElement),
      "when its signup disappears, a focused payment action returns focus to the Practices tab",
    );
    await done(t);

    // 34c. The account menu, opened part of the way down the page, where a tablet or desktop's header stays at the top.
    t = await page(browser, base, fixtures(), "#practices");
    await t.p.locator("#p-p-open").waitFor();
    const mineTab = t.p.getByRole("tab", { name: "Mine" });
    await t.p.getByRole("tab", { name: "All" }).focus();
    await t.p.keyboard.press("ArrowRight");
    ok(
      await mineTab.getAttribute("aria-selected") === "true" &&
        await t.p.getByRole("tab", { name: "All" }).getAttribute("aria-selected") === "false" &&
        await mineTab.evaluate((el) => el === document.activeElement),
      "the arrow keys move between the Practices tabs, and the one left says it isn't selected",
    );
    await t.p.keyboard.press("ArrowLeft");
    const menuButton = t.p.locator(".mebtn"), menu = t.p.locator("#account-menu");
    await menuButton.focus();
    await t.p.keyboard.press("Enter");
    ok(
      await menu.isVisible() && await menuButton.getAttribute("aria-expanded") === "true",
      "the account menu opens from the keyboard and says it is open",
    );
    await t.p.keyboard.press("Escape");
    ok(
      !await menu.isVisible() && await menuButton.getAttribute("aria-expanded") === "false" &&
        await menuButton.evaluate((el) => el === document.activeElement),
      "Escape closes the account menu and goes back to its button",
    );
    if (SCREENS) {
      await photograph(t.p, SCREENS, "header-scrolled", { scrolled: 300 });
      await menuButton.click();
      await photograph(t.p, SCREENS, "header-scrolled-menu-open", { scrolled: 300 });
    }
    await done(t);

    // 34d. A tap that swaps part of the Account page moves the keyboard to what it opened.
    t = await page(browser, base, fixtures(), "#account");
    const editDetails = t.p.getByRole("button", { name: "Edit my details" });
    const on = (id) => t.p.evaluate((id) => document.activeElement.id === id, id);
    await editDetails.click();
    const opened = await on("details");
    await t.p.locator("#details").getByRole("button", { name: "Cancel" }).click();
    ok(
      opened && await on("edit-details"),
      "editing your details moves focus to them, and Cancel moves it back to the button",
    );
    await t.p.getByRole("button", { name: "Membership", exact: true }).click();
    ok(await on("membership"), "a jump button on the Account page moves focus to its section");
    await done(t);

    // 35. ?debug=1: a diagnostic log for problems seen in someone's own browser. It records taps and scrolls, and a
    //     roster tap mid-page logs no jump.
    t = await page(browser, base, coachFixtures(), "#practices", "?debug=1");
    await t.p.locator("#debug-panel").waitFor();
    const dcard = t.p.locator("#p-p-free");
    await dcard.scrollIntoViewIfNeeded();
    await t.p.evaluate(() => window.scrollBy(0, 150));
    await t.p.waitForTimeout(300);
    const linesBefore = (await t.p.locator("#debug-panel").innerText()).split("\n").length;
    await dcard.getByRole("button", { name: "See roster" }).click();
    await dcard.getByRole("button", { name: "Hide roster" }).waitFor();
    await t.p.waitForTimeout(400);
    const dlog = await t.p.locator("#debug-panel").innerText();
    ok(
      /page loaded: \/\?debug=1#practices/.test(dlog) &&
        /tap: button\.link \[roster:p-free\] "See roster/.test(dlog) &&
        /code: scrollTo\(0, \d+\) {2}from (render|backTo)/.test(dlog),
      "?debug=1 shows a log of the page loading, the tap, and the redraw keeping the scroll position",
    );
    ok(
      !/JUMP/.test(dlog.split("\n").slice(linesBefore).join("\n")),
      "...and no jump after the roster tap",
    );
    await t.p.evaluate(() => window.scrollTo(0, 0));
    await t.p.waitForTimeout(400);
    ok(
      /JUMP \d+ → 0 \(up \d+px\): right after code: scrollTo\(0, 0\)/.test(
        await t.p.locator("#debug-panel").innerText(),
      ),
      "a jump is logged with what caused it",
    );
    // 36. A newer published version: the app offers a reload. Unstamped copies (local, tests) never check.
    ok(
      !await t.p.evaluate(() => performance.getEntriesByType("resource").some((r) => /version\.txt/.test(r.name))),
      "an unstamped copy never asks which version is published",
    );
    await done(t);
    photographing = false;
    const stampedSite = fs.mkdtempSync(
      path.join(os.tmpdir(), "tsunami-stamped-site-"),
    );
    let stampedServer;
    try {
      const copySite = () => fs.cpSync(SITE, stampedSite, { recursive: true });
      copySite();
      const stamp = (build) =>
        execFileSync(process.execPath, [
          path.join(ROOT, "scripts/stamp-site.cjs"),
          stampedSite,
          build,
        ]);
      const first = "aaaaaaaaaaaa", next = "bbbbbbbbbbbb";
      stamp(first);
      stampedServer = await serve(stampedSite);
      const stampedBase = "http://127.0.0.1:" + stampedServer.address().port;
      const PLAYER_MODULES = [
        "app.js",
        "app-state.js",
        "booking.js",
        "practice-card.js",
        "practices-view.js",
        "sign-in-view.js",
        "staff-view.js",
        "supabase-client.js",
        "view-helpers.js",
      ];
      const COACH_MODULES = [
        "coach-checkin.js",
        "coach-members.js",
        "coach-payments.js",
        "coach-practices.js",
        "coach-reports.js",
        "coach-setup.js",
        "coach-setup-club.js",
        "coach-setup-plans.js",
        "practice-scheduling.js",
      ];
      // Loaded only when a coach opens the TeamUp or USA Water Polo tab, or uploads a CSV.
      const TAB_MODULES = ["coach-teamup.js", "coach-usawp.js", "csv.js"];
      const hasVersion = (
        p,
        build,
        modules = [...PLAYER_MODULES, ...COACH_MODULES],
      ) =>
        p.evaluate(([v, list]) => {
          const resources = performance.getEntriesByType("resource").map((
            { name },
          ) => new URL(name));
          return list.every((file) =>
            resources.some((url) => url.pathname === "/" + file && url.searchParams.get("v") === v)
          );
        }, [build, modules]);

      t = await page(browser, stampedBase, fixtures(), "#practices");
      await t.p.locator("article.card").first().waitFor();
      ok(
        await hasVersion(t.p, first, PLAYER_MODULES),
        "the Pages stamp loads the app and a player's modules at the same version",
      );
      ok(
        !await t.p.evaluate(
          (list) =>
            performance.getEntriesByType("resource").some(({ name }) => list.includes(new URL(name).pathname.slice(1))),
          [...COACH_MODULES, ...TAB_MODULES],
        ),
        "...and none of the coach tools' code",
      );
      // F38: the offline page. Stop the server, as when a phone loses its connection, and open the app again.
      await t.p.evaluate(async () => {
        await navigator.serviceWorker.ready;
        while (!navigator.serviceWorker.controller) await new Promise((resolve) => setTimeout(resolve, 50));
      });
      ok(
        (await t.p.evaluate(() => caches.keys())).join() === "offline-" + first,
        "the published app keeps only this version's offline page on the phone",
      );
      const port = stampedServer.address().port;
      stampedServer.closeAllConnections();
      await new Promise((resolve) => stampedServer.close(resolve));
      stampedServer = null;
      const errorsBefore = t.errors.length;
      await t.p.goto("about:blank");
      await t.p.goto(stampedBase + "/#account");
      await t.p.locator("#offline").waitFor();
      ok(
        /We can't reach the server\. This is what loaded at \d+:\d\d [AP]M/.test(
          await t.p.locator("#offline").innerText(),
        ) && await t.p.locator("#saved-schedule article").count() > 0,
        "opening the app with no connection says so and shows the practices last loaded, with when they loaded",
      );
      ok(
        !/Alex|Jamie|Rivera|Park\b(?! St)/.test(await t.p.evaluate(() => localStorage.getItem("tsunami.schedule"))) &&
          await t.p.evaluate(() =>
            JSON.parse(localStorage.getItem("tsunami.schedule")).list.every((x) =>
              Object.keys(x).join() === "id,start,end,title,address,cancelled"
            )
          ),
        "...and the saved schedule holds no names, notes or payments",
      );
      ok(
        await t.p.evaluate(() =>
          getComputedStyle(document.querySelector("#offline")).borderRadius === "12px" &&
          document.querySelector(".brand img").naturalWidth > 0
        ),
        "...with its styles and logo",
      );
      stampedServer = await serve(stampedSite, port);
      await t.p.getByRole("button", { name: "Try again" }).click();
      await t.p.getByRole("heading", { name: "Payment history" }).waitFor();
      ok(true, "Try again opens the page that was asked for once the connection is back");
      t.errors.length = errorsBefore; // the browser logs each request that got no answer
      const clients = await t.p.evaluate(() => window.__CALLS.filter((c) => c.type === "client"));
      ok(
        clients.length === 1 && clients[0].opts.auth.flowType === "pkce" &&
          clients[0].opts.auth.persistSession &&
          clients[0].opts.auth.autoRefreshToken &&
          clients[0].opts.auth.detectSessionInUrl,
        "the browser module initializes one Supabase client with the existing auth options",
      );
      await t.p.waitForFunction(() =>
        performance.getEntriesByType("resource").some((r) => /version\.txt\?t=/.test(r.name))
      );
      ok(
        await t.p.locator("#update").isHidden(),
        "a stamped copy says nothing when the published version matches",
      );
      await done(t);

      await testSentErrors({ browser, base: stampedBase, page, done, ok, fixtures, build: first });

      // F38: a font server that takes 3 seconds to answer doesn't leave the screen blank until then.
      t = await page(browser, stampedBase, fixtures(), "#practices", "", async (p) => {
        await p.route(/fonts\.googleapis\.com/, async (r) => {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          await r.fulfill({ status: 200, contentType: "text/css", body: "" });
        });
      });
      await t.p.locator("#p-p-open").waitFor();
      const firstPaint = await t.p.evaluate(() =>
        performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? Infinity
      );
      ok(firstPaint < 2500, "slow fonts don't hold up the first draw (" + Math.round(firstPaint) + " ms)");
      await done(t);

      fs.writeFileSync(path.join(stampedSite, "version.txt"), next + "\n");
      t = await page(
        browser,
        stampedBase,
        coachFixtures({ members }),
        "#account",
      );
      await t.p.getByRole("heading", { name: "Payment history" }).waitFor();
      const bar = t.p.locator("#update");
      await bar.getByText("A new version of the app is available.").waitFor();
      ok(
        await bar.getAttribute("role") === "status" &&
          await bar.getByRole("button", { name: "Reload" }).isVisible(),
        "a newer published version shows the notice with a Reload button",
      );

      copySite();
      stamp(next);
      await Promise.all([
        t.p.waitForEvent("load"),
        bar.getByRole("button", { name: "Reload" }).click(),
      ]);
      await t.p.getByRole("heading", { name: "Payment history" }).waitFor();
      ok(
        await hasVersion(t.p, next),
        "Reload keeps Account open and loads the new version of every module",
      );
      await t.p.evaluate(() => {
        location.hash = "coach/members";
      });
      await t.p.locator("#memberlist").getByText("Alex Park").waitFor();
      ok(
        await t.p.getByRole("heading", { name: "Members", exact: true })
          .isVisible(),
        "the stamped release can open the extracted Members workflow",
      );
      await openCoach(t.p, "TeamUp");
      await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor();
      ok(
        await t.p.locator("#tu_files").isVisible(),
        "the stamped release can open the extracted TeamUp workflow",
      );
      await openCoach(t.p, "USA Water Polo");
      await t.p.getByRole("heading", { name: "USA Water Polo memberships" })
        .waitFor();
      ok(
        await t.p.locator("#uw_file").isVisible() &&
          await hasVersion(t.p, next, TAB_MODULES),
        "the stamped release opens the USA Water Polo tab, loading its code and the CSV reader at the new version",
      );
      await openCoach(t.p, "Reports");
      await t.p.getByRole("heading", { name: "Money check" }).waitFor();
      ok(
        await t.p.getByRole("group", { name: "Report" }).getByText("Report: Problems").isVisible(),
        "the stamped release can open the extracted Reports workflow",
      );
      await openCoach(t.p, "Setup");
      await t.p.getByRole("heading", { name: "Prices and rules" }).waitFor();
      ok(
        await t.p.locator("#c_drop_in").isVisible(),
        "the stamped release can open the extracted Setup workflow",
      );
      await done(t);
    } finally {
      if (stampedServer) {
        await new Promise((resolve) => stampedServer.close(resolve));
      }
      fs.rmSync(stampedSite, { recursive: true, force: true });
    }
    photographing = !!SCREENS;

    // 34b. The style guide: every part in light and in dark, whichever the phone is set to, and nobody has to sign in.
    t = await page(browser, base, {}, "#styleguide");
    await t.p.locator(".guide-side").first().waitFor();
    const guide = await t.p.evaluate(() =>
      [...document.querySelectorAll(".guide-side")].map((el) => getComputedStyle(el).backgroundColor)
    );
    ok(
      guide.join(" ") === "rgb(255, 250, 242) rgb(16, 24, 20)",
      "style guide: every part is shown in light and in dark",
    );
    await done(t);

    // 35. Two-step sign-in: a coach signed in with only a password sets up an authenticator app before coach tools
    // open.
    t = await page(browser, base, {
      ...coachFixtures(),
      aal: "aal1",
      factors: [],
    }, "#practices");
    ok(
      await t.p.getByText(
        /Coach tools are locked until you finish two-step sign-in/,
      ).isVisible(),
      "coach without two-step sign-in sees a locked banner",
    );
    ok(
      !t.calls.some((c) => c.type === "table" && c.table === "profiles" && c.cols !== "*"),
      "coach without two-step sign-in does not load other players' profiles",
    );
    await t.p.goto(base + "/#coach");
    await t.p.getByRole("heading", { name: "Set up two-step sign-in" })
      .waitFor();
    ok(
      !(await t.p.getByRole("navigation", { name: "Coach tools" }).isVisible()),
      "coach tools stay hidden until two-step sign-in",
    );
    await t.p.getByRole("button", { name: "Set it up" }).click();
    await t.p.getByAltText("QR code for your authenticator app").waitFor();
    await t.p.getByLabel("6-digit code").fill("000000");
    await t.p.getByRole("button", { name: "Turn on" }).click();
    await t.p.getByText(/That code didn't work/).waitFor();
    ok(true, "a wrong code is refused with a plain message");
    await t.p.getByLabel("6-digit code").fill("123 456");
    await t.p.getByRole("button", { name: "Turn on" }).click();
    await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
    ok(
      t.calls.some((c) => c.type === "auth" && c.name === "mfa.enroll") &&
        t.calls.some((c) => c.type === "auth" && c.name === "mfa.challengeAndVerify"),
      "set-up enrolls an authenticator app and verifies its code, then coach tools open",
    );
    await done(t);

    // 36. Next sign-in: a coach who has set it up enters the code to open coach tools.
    t = await page(browser, base, {
      ...coachFixtures(),
      aal: "aal1",
      factors: [{
        id: "f1",
        factor_type: "totp",
        status: "verified",
        friendly_name: "phone",
      }],
    }, "#coach");
    await t.p.getByRole("button", { name: "Open coach tools" }).waitFor();
    ok(
      !t.calls.some((c) => c.type === "auth" && c.name === "mfa.enroll"),
      "a coach with an authenticator app is asked for the code, not to set up again",
    );
    await t.p.getByLabel("6-digit code").fill("123456");
    await t.p.getByRole("button", { name: "Open coach tools" }).click();
    await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
    ok(true, "the code opens coach tools");
    await done(t);

    // 38. A long history: the 25 most recent sessions first, Show more for the rest, and filters.
    const longHist = Array.from(
      { length: 60 },
      (_, i) => ({
        source: i < 30 ? "app" : "teamup",
        starts_at: new Date(Date.UTC(2026, 10, 30, 2, 45) - i * 7 * 864e5)
          .toISOString(),
        what: i < 30 ? "Practice" : "Water Polo Practice",
        venue: "MLK Pool",
        role: "field",
        status: i === 5 ? "no-show" : i === 7 ? "late cancel" : i === 40 ? "cancelled" : "came",
        paid_with: i < 30 ? "membership" : "Drop in",
        amount_cents: 0,
      }),
    );
    longHist[7].refund_status = "pending";
    t = await page(
      browser,
      base,
      fixtures({
        hist: {
          sessions: longHist,
          payments: [],
          teamup_memberships: [],
          totals: {
            came: 57,
            late_cancels: 1,
            no_shows: 1,
            cancelled: 2,
            first_came: longHist[59].starts_at,
            from_teamup: 30,
            paid_cents: 0,
            refunded_cents: 0,
          },
        },
      }),
      "#account",
    );
    const hp = t.p.locator("#history");
    await hp.getByText("Practice history").waitFor();
    ok(
      (await hp.locator(".li").count()) === 25,
      "a long history shows the 25 most recent sessions first",
    );
    await hp.getByRole("button", { name: "Show more (35 more)" }).click();
    ok(
      (await hp.locator(".li").count()) === 60 &&
        !(await hp.getByRole("button", { name: /Show more/ }).count()),
      "...and Show more shows the rest",
    );
    await hp.getByRole("button", { name: "No-shows", exact: true }).click();
    ok(
      (await hp.locator(".li").count()) === 1 &&
        await hp.getByText("No-show", { exact: true }).isVisible(),
      "filtering to no-shows shows only no-shows",
    );
    await hp.getByRole("button", { name: "Cancels", exact: true }).click();
    ok(
      (await hp.locator(".li").count()) === 2,
      "...and Cancels shows cancels and late cancels",
    );
    ok(
      await hp.getByText("Refund pending", { exact: true }).isVisible(),
      "practice history shows a pending refund on the cancelled booking",
    );
    ok(
      await hp.getByRole("button", { name: "Cancels", exact: true })
        .getAttribute("aria-pressed") === "true",
      "...with the chosen filter marked as pressed",
    );
    await done(t);

    // 37. The internet address changes between asking for the code check and sending it (a VPN, iCloud Private Relay):
    // the app asks again with the same code, and if it keeps happening says so plainly.
    t = await page(browser, base, {
      ...coachFixtures(),
      aal: "aal1",
      ipMismatch: 1,
      factors: [{
        id: "f1",
        factor_type: "totp",
        status: "verified",
        friendly_name: "phone",
      }],
    }, "#coach");
    await t.p.getByLabel("6-digit code").fill("123456");
    await t.p.getByRole("button", { name: "Open coach tools" }).click();
    await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
    ok(
      t.calls.filter((c) => c.type === "auth" && c.name === "mfa.challengeAndVerify").length === 2,
      "an address change during the code check is retried once, and coach tools open",
    );
    await done(t);
    t = await page(browser, base, {
      ...coachFixtures(),
      aal: "aal1",
      ipMismatch: 99,
      factors: [{
        id: "f1",
        factor_type: "totp",
        status: "verified",
        friendly_name: "phone",
      }],
    }, "#coach");
    await t.p.getByLabel("6-digit code").fill("123456");
    await t.p.getByRole("button", { name: "Open coach tools" }).click();
    await t.p.getByText(/Your internet address kept changing/).waitFor();
    ok(
      !(await t.p.getByText(/IP addresses mismatch/).isVisible()) &&
        t.calls.filter((c) => c.type === "auth" && c.name === "mfa.challengeAndVerify").length === 3,
      "if the address keeps changing, the app stops after 3 tries with a plain message, not Supabase's",
    );
    await done(t);

    // 39. Speed and size budgets for the booking screen and coach tools (see BUDGETS above).
    // Not while photographing, which shares the machine between two runs, nor in the layout checks: the Browser job does it.
    for (const screen of SCREENS || process.env.LAYOUT ? [] : BUDGETS) {
      const runs = [];
      for (let i = 0; i < 3; i++) {
        const t = await page(
          browser,
          base,
          screen.coach ? coachFixtures() : fixtures(),
          screen.hash,
          "",
          async (p) => {
            // A mid-range phone on a weak mobile connection: Chromium's 4x slower CPU, and Lighthouse's slow 4G
            // (150 ms round trips, 1.6 Mbps down).
            const cdp = await p.context().newCDPSession(p);
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
            await cdp.send("Network.enable");
            await cdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 150,
              downloadThroughput: 1.6e6 / 8,
              uploadThroughput: 750e3 / 8,
            });
            await p.addInitScript((sel) => {
              new MutationObserver((_, o) => {
                if (document.querySelector(sel)) {
                  window.__shownAt = performance.now();
                  o.disconnect();
                }
              })
                .observe(document, { childList: true, subtree: true });
            }, screen.ready);
          },
        );
        await t.p.locator(screen.ready).first().waitFor();
        const files = await t.p.evaluate(
          () => [
            location.pathname,
            ...performance.getEntriesByType("resource").map((r) => new URL(r.name))
              .filter((u) => u.origin === location.origin).map((u) => u.pathname),
          ],
        );
        const own = [
          ...new Set(files.map((f) => (f === "/" ? "/index.html" : f))),
        ].filter((f) => fs.existsSync(path.join(SITE, f)));
        runs.push({
          ms: await t.p.evaluate(() => window.__shownAt),
          files: own,
          kb: own.reduce((a, f) => a + zlib.gzipSync(fs.readFileSync(path.join(SITE, f))).length, 0) /
            1024,
        });
        await t.ctx.close();
      }
      const ms = runs.map((r) => r.ms).sort((a, b) => a - b)[1],
        { files, kb } = runs[0];
      console.log(
        `BUDGET  ${screen.name}: ${files.length} files, ${kb.toFixed(0)} KB gzipped, shown in ${ms.toFixed(0)} ms (${
          runs.map((r) => r.ms.toFixed(0)).join(", ")
        }): ${files.join(" ")}`,
      );
      if (screen.playerOnly) {
        const staff = files.filter((f) => /^\/(coach-|practice-scheduling)/.test(f));
        ok(
          !staff.length,
          `${screen.name} loads none of the coach tools' code` +
            (staff.length ? `: ${staff.join(" ")}` : ""),
        );
      }
      ok(
        files.length <= screen.files,
        `${screen.name} loads at most ${screen.files} of the site's files (${files.length})`,
      );
      ok(
        kb <= screen.kb,
        `${screen.name} loads at most ${screen.kb} KB gzipped (${kb.toFixed(0)})`,
      );
      ok(
        ms <= screen.ms,
        `${screen.name} shows within ${screen.ms / 1000} s on a slow phone and connection (${ms.toFixed(0)} ms)`,
      );
    }
  } finally {
    await browser.close();
    server.close();
  }

  // ---- check every recorded call against the real schema ----
  const psql = (args, input) =>
    execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-qAt", ...args], {
      env: { ...process.env, ...PG },
      cwd: ROOT,
      input,
      encoding: "utf8",
    });
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);
  psql(["-d", "postgres", "-c", `create database ${DB}`]);
  const migrations = fs.readdirSync(path.join(ROOT, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql")).sort()
    .map((f) => "supabase/migrations/" + f);
  for (const f of ["tests/auth_stub.sql", ...migrations]) {
    psql(["-d", DB, "-f", f]);
  }
  const cols = new Set(
    psql([
      "-d",
      DB,
      "-c",
      "select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'",
    ]).trim().split("\n"),
  );
  const tables = new Set([...cols].map((c) => c.split(".")[0]));
  const fns = {};
  for (
    const line of psql([
      "-d",
      DB,
      "-c",
      "select p.proname || ':' || coalesce(array_to_string(p.proargnames, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'",
    ]).trim().split("\n")
  ) {
    const [name, args] = line.split(":");
    fns[name] = new Set(args ? args.split(",") : []);
  }
  const granted = new Set(
    psql([
      "-d",
      DB,
      "-c",
      "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')",
    ]).trim().split("\n"),
  );
  // What each function returns: its output fields when it returns rows (returns table (...), out arguments, setof a
  // table or view, a table's row type or a composite type), else just the type (jsonb, a scalar, void), which can't be
  // checked.
  const returns = {};
  for (
    const line of psql([
      "-d",
      DB,
      "-c",
      `select p.proname || '|' || format_type(p.prorettype, null) || '|' || coalesce(
      (select string_agg(a.attname, ',' order by a.attnum) from pg_type t join pg_attribute a on a.attrelid = t.typrelid
        where t.oid = p.prorettype and t.typrelid <> 0 and a.attnum > 0 and not a.attisdropped),
      (select string_agg(u.n, ',' order by u.i) from unnest(p.proargnames, p.proargmodes) with ordinality u(n, m, i)
        where p.prorettype = 'record'::regtype and u.m in ('t', 'o')), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace`,
    ]).trim().split("\n")
  ) {
    const [name, type, fields] = line.split("|");
    const r = (returns[name] ||= { types: new Set(), fields: new Set() });
    r.types.add(type);
    for (const f of fields ? fields.split(",") : []) r.fields.add(f);
  }
  // Drift guard: the browser's list of statuses that need action must be the list usaw_warning uses.
  {
    const body = psql([
      "-d",
      DB,
      "-c",
      "select prosrc from pg_proc where proname = 'usaw_warning' and pronamespace = 'public'::regnamespace",
    ]);
    const inDb = [
      ...body.match(/usaw_status\s+in\s*\(([^)]*)\)/)[1].matchAll(/'([^']+)'/g),
    ].map((x) => x[1]).sort()
      .join("|");
    const helper = fs.readFileSync(path.join(SITE, "view-helpers.js"), "utf8").match(
      /usawPrompting = [^\n]*/,
    )[0];
    const inSite = [...helper.matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort()
      .join("|");
    ok(
      inDb && inDb === inSite,
      `site's prompting USA Water Polo statuses match usaw_warning (${inSite} / ${inDb})`,
    );
  }
  const edge = new Set(
    fs.readdirSync(path.join(ROOT, "supabase/functions")).filter((d) => !d.startsWith("_")),
  );
  const called = new Set(
    calls.filter((c) => c.type === "rpc").map((c) => c.name),
  );
  // Scan browser scripts too, so we check calls on paths the scenarios above did not click through.
  const src = fs.readdirSync(SITE).filter((file) => file.endsWith(".js"))
    .map((file) => fs.readFileSync(path.join(SITE, file), "utf8")).join("\n");
  for (const m of src.matchAll(/\brpc\("(\w+)"(?:,\s*\{([^}]*)\})?/g)) {
    calls.push({
      type: "rpc",
      name: m[1],
      args: m[2] ? [...m[2].matchAll(/(p_\w+)\s*:/g)].map((x) => x[1]) : [],
    });
  }
  for (const m of src.matchAll(/\bfn\("([\w-]+)"/g)) {
    calls.push({ type: "function", name: m[1] });
  }
  for (const m of src.matchAll(/sb\.from\("(\w+)"\)/g)) {
    calls.push({ type: "table", table: m[1], cols: "*", filters: [], row: [] });
  }
  const problems = new Set();
  const seen = { tables: new Set(), rpcs: new Set(), functions: new Set() };
  for (const c of calls) {
    if (c.type === "table") {
      seen.tables.add(c.table);
      if (!tables.has(c.table)) {
        problems.add("unknown table " + c.table);
        continue;
      }
      const used = [
        ...(c.cols === "*" ? [] : c.cols.split(",").map((x) => x.trim())),
        ...c.filters,
        ...c.row,
      ];
      for (const col of used) {
        if (!cols.has(c.table + "." + col)) {
          problems.add(`unknown column ${c.table}.${col}`);
        }
      }
    } else if (c.type === "rpc") {
      seen.rpcs.add(c.name);
      if (!fns[c.name]) problems.add("unknown database function " + c.name);
      else {for (const a of c.args) {
          if (!fns[c.name].has(a)) {
            problems.add(`${c.name} has no argument ${a}`);
          }
        }}
      if (!granted.has(c.name)) problems.add(`browser may not call ${c.name}`);
    } else if (c.type === "function") {
      seen.functions.add(c.name);
      if (!edge.has(c.name)) problems.add("unknown Edge Function " + c.name);
    }
  }
  // Shapes: every field the fake returned must be one the real function returns, and every field the real function
  // returns must come back from the fake at least once, so the site is tested against the shape it really gets.
  const answered = {};
  for (const c of calls) {
    if (c.type === "rpc_result") {
      const rows = (Array.isArray(c.data) ? c.data : [c.data]).filter((x) =>
        x && typeof x === "object" && !Array.isArray(x)
      );
      (answered[c.rpc] ||= []).push(...rows);
    }
  }
  const unchecked = [];
  for (const name of [...called].sort()) {
    const real = returns[name];
    if (!real) continue;
    if (!real.fields.size) {
      unchecked.push(name + " (" + [...real.types].join("/") + ")");
      continue;
    }
    const rows = answered[name] || [];
    const keys = new Set(rows.flatMap((x) => Object.keys(x)));
    for (const k of keys) {
      if (!real.fields.has(k)) problems.add(`${name} returns no field ${k}`);
    }
    for (const f of real.fields) {
      if (!keys.has(f)) problems.add(`${name} fake never returns ${f}`);
    }
  }
  console.log(
    `INFO  rpc results not shape-checked, as they are not rows: ${unchecked.join(", ")}`,
  );
  console.log(
    "Checked against the schema: tables " + [...seen.tables].sort().join(", ") +
      "; rpc " +
      [...seen.rpcs].sort().join(", ") + "; functions " +
      [...seen.functions].sort().join(", "),
  );
  ok(
    problems.size === 0,
    "every table, column, filter, database function and argument the site used exists, and the fake returns the fields each function really returns" +
      (problems.size ? ": " + [...problems].join("; ") : ""),
  );
  psql(["-d", "postgres", "-c", `drop database if exists ${DB} with (force)`]);
  ok(
    setupSeen.size === 0,
    'a configured site never shows "This site isn\'t set up yet", not even while it starts' +
      (setupSeen.size ? ": " + [...setupSeen].join("; ") : ""),
  );
  ok(
    sideways.size === 0,
    "no screen is wider than the phone, so nothing scrolls sideways" +
      (sideways.size ? ": " + [...sideways].join("; ") : ""),
  );
  ok(
    crowded.size === 0,
    "every screen has one main button at most" +
      (crowded.size ? ": " + [...crowded].map(([main, name]) => name + " (" + main + ")").join("; ") : ""),
  );
  ok(
    smallTaps.size === 0,
    "everything you tap is at least 44 by 44 pixels (24 in the team picker)" +
      (smallTaps.size ? ":\n  " + [...smallTaps.values()].join("\n  ") : ""),
  );
  if (process.env.DEVICE) {
    ok(
      !moved.size,
      "nothing moves on any screen with Reduce Motion on" +
        [...moved].map(([at, what]) => `\n      ${at}: ${what}`).join(""),
    );
  }
  ok(
    badText.size === 0,
    'no screen ever shows "null", "undefined", "NaN", "[object ...]", "Invalid Date" or a 1969 date' +
      (badText.size ? ": " + [...badText].join("; ") : ""),
  );
  if (process.env.LAYOUT) {
    for (const [problem, seen] of layoutProblems) {
      console.log(`LAYOUT  ${problem} (${seen.size}: ${[...seen].slice(0, 2).join(", ")})`);
    }
    ok(layoutProblems.size === 0, "nothing moves by itself, and every screen holds up with long names and large text");
  }

  if (process.env.AXE) {
    console.log(
      axeFound.size
        ? "\nAccessibility problems found by axe-core:"
        : "\naxe-core: no WCAG 2.1 A or AA problems on any screen.",
    );
    for (const v of axeFound.values()) {
      console.log(
        `AXE  ${v.impact}  ${v.id}: ${v.help} (on ${v.screens} screen${v.screens === 1 ? "" : "s"})`,
      );
      [...v.nodes].slice(0, 6).forEach((n) => console.log("       " + n));
    }
    // A finding fails the run, so a new problem can't slip through as a line in the log.
    ok(
      axeFound.size === 0,
      "axe-core finds no WCAG 2.1 A or AA problems on any screen" +
        (axeFound.size ? ": " + [...axeFound.keys()].join(", ") : ""),
    );
  }
  console.log(
    failures ? `\n${failures} SITE CHECK(S) FAILED` : "\nALL SITE CHECKS PASSED",
  );
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
