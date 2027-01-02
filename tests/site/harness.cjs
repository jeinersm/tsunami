// What every browser scenario shares: the web server for site/, a page with the fake supabase-js, ok() for a check, and
// done(), which ends a scenario and checks its last screen. Options are listed in smoke.cjs.
const { devices } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("node:zlib");
const { checkLayout, longAnswers, watchShifts } = require("./layout.cjs");
const { checkTaps } = require("./taps.cjs");
const { fixtures } = require("./fixtures.cjs");
const { FIXED_NOW, freezeClock, photograph, rememberDrawings, sameLuck, screenName } = require("./screens.cjs");

const ROOT = path.resolve(__dirname, "../..");
const SITE = process.env.SITE_DIR ? path.resolve(process.env.SITE_DIR) : path.join(ROOT, "site"); // SITE_DIR: measure another copy
const SCREENS = process.env.SCREENS;
if (SCREENS) freezeClock();
// The version checks (scenarios/new-versions.cjs) need the browser's own clock and resource list, so those pages get no pictures.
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

// Whether something is on the page, once it has had time to appear. isVisible() alone answers at once, which is too
// soon when the page is still drawing. False after five seconds, so the check fails with its own label.
const shows = (locator) => locator.waitFor({ timeout: 5000 }).then(() => true, () => false);

// ---- static server for site/ ----
const compressed = new Map();
function serve(directory = SITE, port = 0) {
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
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

// Opens one of Club's pages the way an admin does: Club, its group, then the row.
const CLUB = {
  Practices: ["practices", "practices"],
  Members: ["people", "members"],
  "USA Water Polo": ["people", "usawp"],
  TeamUp: ["people", "teamup"],
  Payments: ["money", "payments"],
};
async function openCoach(p, section) {
  await p.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Club" }).click();
  const [group, tab] = CLUB[section] || [];
  if (!group) {
    return void await p.evaluate(
      (hash) => location.hash = hash,
      "#coach/" + section.toLowerCase(),
    );
  }
  await p.locator(`#app a[href="#coach/in-${group}"]`).first().click();
  await p.locator(`#app a[href="#coach/${tab}"]`).first().click();
}
async function openSetup(p, section) {
  await p.getByRole("group", { name: "Setup sections" }).getByRole("button", { name: section, exact: true }).click();
}
async function openReport(p, name) {
  const reports = p.getByRole("group", { name: "Report" });
  await reports.getByText(/^Report: /).click();
  await reports.getByRole("button", { name: new RegExp("^" + name + " ") }).click();
}

// Whether a check comes true within ten seconds. A message shows before the page behind it is drawn again, and an answer
// can take a while, so a check of what is on the page right after either goes through this: ok(await becomes(...), "...").
async function becomes(check) {
  for (const end = performance.now() + 10000; performance.now() < end;) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !!await check();
}

// Opens a row of one player's page (Members), such as "Credits".
async function openRow(p, name) {
  await p.getByRole("dialog").locator(".fold > summary", { has: p.getByText(name, { exact: true }) }).click();
}

// ---- browser ----
function openEverything() {
  const seen = new WeakSet();
  const open = () => {
    const rows = "#app [data-k=later], #app details#first-run:not([open]), #app .account-rows > details:not([open])";
    for (const el of document.querySelectorAll(rows)) {
      if (seen.has(el) || !el.isConnected) continue;
      seen.add(el);
      if (el.localName === "details") el.open = true;
      else el.click();
    }
  };
  new MutationObserver(open).observe(document, {
    childList: true,
    subtree: true,
  });
}
// Goes to a practice's own page.
async function see(p, id) {
  await p.evaluate((to) => location.hash = to, "#practice-" + id);
  await p.locator(".practice-page#p-" + id).waitFor();
}
// A phone that keeps someone's sign-in, before the server has confirmed it: what Supabase leaves in storage.
const keepSignIn = (p) => p.addInitScript(() => localStorage.setItem("sb-test-auth-token", '{"refresh_token":"t"}'));
async function page(browser, base, fx, hash = "", query = "", before = null) {
  // Only a few pages open without signing in, so a scenario that doesn't say who is looking gets a player. Nobody signed in
  // is session: null.
  if (!("session" in fx)) fx = { ...fixtures(), ...fx };
  const ctx = await browser.newContext({
    ...(process.env.DEVICE ? devices[process.env.DEVICE] : { viewport: { width: 420, height: 900 } }),
    colorScheme: process.env.DARK ? "dark" : "light",
    // The phone runs are of someone who turned motion off, so every screen is checked with it and without it.
    // The pictures are too, or a drawing that moves would be caught at another moment each time.
    reducedMotion: process.env.DEVICE || photographing ? "reduce" : "no-preference",
    timezoneId: "America/New_York",
    permissions: ["clipboard-read", "clipboard-write"],
    // The page's security policy only runs its own scripts; the accessibility checker is injected, so let it in (AXE
    // runs only).
    ...(process.env.AXE ? { bypassCSP: true } : {}),
  });
  if (photographing) await ctx.clock.setFixedTime(FIXED_NOW);
  const p = await ctx.newPage();
  if (photographing) {
    await p.addInitScript(sameLuck);
    await p.addInitScript(rememberDrawings);
  }
  if (process.env.LAYOUT) {
    await p.addInitScript(watchShifts);
    await p.addInitScript(longAnswers);
  }
  // Practices are rows and the Account page is a list until tapped. Most scenarios are about what's inside, so this taps
  // each one as it appears. A scenario about the rows themselves passes { asRows: true } in its fixtures.
  if (!fx?.asRows) await p.addInitScript(openEverything);
  const errors = [], mine = [];
  // The wait is out here, not in the page, so a page with a stopped clock still gets its answers.
  const slow = Number(process.env.SLOW);
  if (slow) {
    await p.exposeFunction("__lag", () => new Promise((resolve) => setTimeout(resolve, slow)));
  }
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
async function done(t, { picture = true } = {}) {
  const name = screenName(firstCheck);
  if (stopped.has(t.p)) await t.p.clock.resume(); // the checks below wait for the page to draw
  if (await t.p.evaluate(() => !!window.__setupErrorSeen).catch(() => false)) {
    setupSeen.add(t.p.url().replace(/^https?:\/\/[^/]+/, ""));
  }
  if (!t.p.url().includes("stripe.test")) {
    const wide = await widerThanScreen(t.p);
    if (wide) sideways.add(wide);
    if (process.env.DEVICE) {
      const moving = await t.p.evaluate(() =>
        document.getAnimations().map((a) => a.effect.target?.className || a.effect.target?.id || "?")
      );
      if (moving.length) moved.set(name, moving.join(", "));
    }
  }
  if (process.env.SHOTS && !t.p.url().includes("stripe.test")) {
    await t.p.screenshot({
      path: path.join(process.env.SHOTS, `${++shot}.png`),
      fullPage: true,
    });
  }
  if (process.env.AXE && !t.p.url().includes("stripe.test")) {
    await t.p.addScriptTag({ path: process.env.AXE });
    // End fades and slides first, or the scan reads half-faded colors. Endless ones, like the loading bars, go on.
    await t.p.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish();
      }
    });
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
  }
  firstCheck = "";
  if (process.env.LAYOUT && !t.p.url().includes("stripe.test")) {
    await checkLayout(t.p, name);
  }
  if (picture && photographing && !t.p.url().includes("stripe.test")) {
    await photograph(t.p, SCREENS, name);
  }
  await t.ctx.close();
}

// Stops a clock that clock.install() started. It runs at the normal speed until then, so on a slow computer a ball lands or
// a second passes between two steps of a test. From here on only the test moves it, until done().
const stopped = new WeakSet();
async function stopClock(p) {
  await p.clock.pauseAt(await p.evaluate(() => Date.now()) + 1000);
  stopped.add(p);
}

// Whether pages get pictures, from here on.
const photographPages = (on) => {
  photographing = on;
};
// The next check names the next screen, when a scenario ends without done().
const newScreen = () => {
  firstCheck = "";
};
const failureCount = () => failures;
const refreshVisible = (p) =>
  p.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
module.exports = {
  keepSignIn,
  axeFound,
  badText,
  becomes,
  calls,
  crowded,
  done,
  failureCount,
  moved,
  newScreen,
  ok,
  openCoach,
  openReport,
  openRow,
  openSetup,
  page,
  see,
  photographPages,
  refreshVisible,
  ROOT,
  SCREENS,
  serve,
  setupSeen,
  shows,
  sideways,
  SITE,
  stopClock,
  widerThanScreen,
};
