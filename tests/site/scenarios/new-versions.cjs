// A newer published version of the app.
// Called by smoke.cjs.
const fs = require("fs");
const path = require("path");
const os = require("node:os");
const { execFileSync } = require("child_process");
const { done, keepSignIn, ok, openCoach, page, photographPages, ROOT, SCREENS, serve, SITE } = require(
  "../harness.cjs",
);
const { fixtures } = require("../fixtures.cjs");
const { coachFixtures, members } = require("../staff-fixtures.cjs");
const { testSentErrors } = require("../app-errors.cjs");

async function testNewVersions({ browser }) {
  let t;
  photographPages(false);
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
      "coach-practices.js",
      "coach-shared.js",
      "practice-scheduling.js",
    ];
    // Loaded only when a coach opens the TeamUp or USA Water Polo tab, or uploads a CSV.
    const SETUP_MODULES = [
      "coach-setup.js",
      "coach-setup-club.js",
      "coach-setup-plans.js",
      "coach-cohorts.js",
      "coach-features.js",
    ];
    const TAB_MODULES = ["coach-teamup.js", "coach-usawp.js", "csv.js"];
    // Waits, because the Club tools' code can still be loading after the page a coach opened has drawn.
    const hasVersion = (
      p,
      build,
      modules = [...PLAYER_MODULES, ...COACH_MODULES],
    ) =>
      p.waitForFunction(
        ([v, list]) => {
          const resources = performance.getEntriesByType("resource").map((
            { name },
          ) => new URL(name));
          return list.every((file) =>
            resources.some((url) => url.pathname === "/" + file && url.searchParams.get("v") === v)
          );
        },
        [build, modules],
        { timeout: 10000 },
      ).then(() => true, () => false);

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
        [...COACH_MODULES, ...TAB_MODULES, "coach-members.js", "coach-payments.js", "coach-reports.js"],
      ),
      "...and none of the Club tools' code",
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
    await keepSignIn(t.p);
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
    await t.p.goto("about:blank");
    await t.p.goto(stampedBase + "/#lessons/score-desk");
    await t.p.locator("#score-sheet").getByRole("button", { name: "Next" }).click();
    ok(
      await t.p.evaluate(() => getComputedStyle(document.querySelector(".score-table")).borderCollapse === "collapse"),
      "how to keep score at the desk opens with no connection too",
    );
    await t.p.goto("about:blank");
    await t.p.goto(stampedBase + "/#account");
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
    t = await page(browser, stampedBase, fixtures(), "#practice-p-open", "", async (p) => {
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

    // A phone that kept an old copy of index.html gets today's files at the old addresses. The page loads itself again,
    // once, and if that brings back the old copy too, it asks.
    const html = fs.readFileSync(path.join(stampedSite, "index.html"), "utf8").replaceAll(
      "?v=" + first,
      "?v=" + "0".repeat(12),
    );
    for (
      const [stays, name] of [[1, "is replaced by itself"], [9, "that keeps coming back is reloaded once, then asks"]]
    ) {
      let served = 0;
      t = await page(
        browser,
        stampedBase,
        fixtures(),
        "#account",
        "",
        (p) =>
          p.route(
            (url) => url.pathname === "/",
            (r) => ++served > stays ? r.continue() : r.fulfill({ status: 200, contentType: "text/html", body: html }),
          ),
      );
      await t.p.waitForFunction(
        (v) =>
          document.querySelector('script[src*="app.js"]').src.endsWith(v) &&
          performance.getEntriesByType("resource").some((r) => /version\.txt/.test(r.name)),
        stays === 1 ? first : "0".repeat(12),
      );
      if (stays > 1) await t.p.locator("#update").getByRole("button", { name: "Reload" }).waitFor();
      await t.p.waitForTimeout(500);
      ok(served === 2 && await t.p.locator("#update").isVisible() === stays > 1, "an old copy of the page " + name);
      await done(t);
    }

    // Someone in the middle of a workout or a swim, which open in a dialog of their own, isn't interrupted.
    let opened = 0;
    t = await page(browser, stampedBase, fixtures(), "#account", "", async (p) => {
      await p.route((url) => url.pathname === "/", (r) => {
        opened++;
        return r.fulfill({ status: 200, contentType: "text/html", body: html });
      });
      await p.addInitScript(() =>
        addEventListener("DOMContentLoaded", () => {
          const d = document.body.appendChild(document.createElement("dialog"));
          d.showModal();
        })
      );
    });
    await t.p.locator("#update").getByText("A new version of the app is available.").waitFor({ state: "attached" });
    ok(opened === 1, "an old copy of the page doesn't reload during a workout; it asks");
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
      await t.p.getByRole("group", { name: "Report" }).getByText("Report: Problems").isVisible() &&
        await hasVersion(t.p, next, ["coach-reports.js"]),
      "the stamped release can open the extracted Reports workflow",
    );
    await openCoach(t.p, "Setup");
    await t.p.getByRole("heading", { name: "Prices and rules" }).waitFor();
    ok(
      await t.p.locator("#c_drop_in").isVisible() && await hasVersion(t.p, next, SETUP_MODULES),
      "the stamped release can open the extracted Setup workflow",
    );
    await done(t);
  } finally {
    if (stampedServer) {
      await new Promise((resolve) => stampedServer.close(resolve));
    }
    fs.rmSync(stampedSite, { recursive: true, force: true });
  }
  photographPages(!!SCREENS);
}
module.exports = { testNewVersions };
