// What opens without signing in (OPEN_TO in app-state.js), and where signing in goes. Called by smoke.cjs.
const { done, keepSignIn, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");

const CLOSED = [
  "practice-p-open",
  "training",
  "training/learn",
  "plays",
  "skills",
  "sets",
  "at-home",
  "at-home/bunny",
  "goalie",
  "body-care",
  "lessons",
  "lessons/score-desk",
  "rules",
  "level-up",
  "two-seconds",
  "watch",
  "plan/p-open",
  "past-plans",
  "season-plan",
  "news",
  "past-news",
  "tournaments",
  "events",
  "team",
  "board",
  "superlatives",
  "award-jar",
  "feedback",
  "hello",
  "intro",
  "search",
  "account",
  "coach",
  "checkin/p-open",
  "styleguide",
  "new-player-words",
];

async function testBehindSignIn({ browser, base }) {
  const visitor = () => fixtures({ session: null });
  const go = (t, hash) => t.p.evaluate((h) => location.hash = h, hash);
  const wanted = (t) =>
    t.p.evaluate(() =>
      JSON.parse(localStorage.getItem("tsunami.wanted") || "{}").hash
    );

  let t = await page(browser, base, visitor(), "#sign-in");
  await t.p.locator("#auth").waitFor();
  const open = [];
  for (const hash of CLOSED) {
    await go(t, hash);
    await t.p.waitForTimeout(60); // a page that got past this would draw once its file arrives
    if (
      await t.p.locator("#app > *").count() !==
        await t.p.locator("#app > :is(.banner, .panel, a.link)").count()
    ) {
      open.push(hash);
    } else if (!await t.p.locator("#auth").isVisible()) open.push(hash);
  }
  ok(
    !open.length,
    "behind sign-in: every page asks a visitor to sign in " + open.join(" "),
  );
  ok(
    !t.calls.some((c) => !["auth", "client"].includes(c.type)),
    "behind sign-in: and asks the database for nothing",
  );
  await go(t, "rules/scrimmage");
  await t.p.getByText("Sign in to open this page.").waitFor();
  await t.p.getByLabel("Email").fill("me@example.test");
  await t.p.getByLabel("Password").fill("secret123");
  await t.p.getByRole("button", { name: "Sign in", exact: true }).click();
  await t.p.getByRole("heading", { name: "Before you referee a scrimmage" })
    .waitFor();
  ok(
    await wanted(t) === undefined,
    "behind sign-in: signing in opens the page the link was for",
  );
  await done(t);

  // A new account: the link in the confirmation email opens the app at its front door, already signed in.
  const front = async (hash, at) => {
    t = await page(
      browser,
      base,
      fixtures(),
      "",
      "",
      (p) =>
        p.addInitScript(([hash, at]) => {
          if (!sessionStorage.seeded) {
            localStorage.setItem(
              "tsunami.wanted",
              JSON.stringify({ hash, at: Date.now() - at }),
            );
          }
          sessionStorage.seeded = 1;
        }, [hash, at]),
    );
  };
  t = await page(browser, base, visitor(), "#goalie/first");
  await t.p.locator("#auth").waitFor();
  const kept = await wanted(t);
  await go(t, "new-player");
  await t.p.locator("#guide").waitFor();
  const still = await wanted(t);
  await go(t, "practices");
  await t.p.locator("#welcome").waitFor();
  ok(
    kept === "#goalie/first" && still === kept && await wanted(t) === undefined,
    "behind sign-in: the page asked for is kept until someone goes back to the first page",
  );
  await done(t);
  await front("#goalie/first", 60_000);
  await t.p.locator('#guide[data-open="goalie/first"]').waitFor();
  ok(
    await wanted(t) === undefined,
    "behind sign-in: coming back from the confirmation email opens the page asked for",
  );
  await done(t);
  await front("#goalie/first", 25 * 36e5);
  await t.p.locator("#p-p-open").waitFor();
  ok(await wanted(t) === undefined, "behind sign-in: but not a day later");
  await done(t);

  // Back from the sign-in form means they no longer want that page.
  t = await page(browser, base, visitor(), "#rules/scrimmage");
  await t.p.locator("#auth").waitFor();
  const asked = await wanted(t);
  await t.p.getByRole("link", { name: "← Back" }).click();
  await t.p.locator("#welcome").waitFor();
  ok(
    asked === "#rules/scrimmage" && await wanted(t) === undefined,
    "behind sign-in: Back forgets the page asked for",
  );
  await done(t);

  // The email opened a second tab, and the first one, signed in by it too, took the page before this one could.
  const secondTab = async (hours) => {
    t = await page(
      browser,
      base,
      visitor(),
      "#sign-in",
      "",
      (p) =>
        p.addInitScript(() =>
          localStorage.setItem(
            "tsunami.wanted",
            JSON.stringify({ hash: "#goalie/first", at: Date.now() }),
          )
        ),
    );
    await t.p.locator("#auth").waitFor();
    await t.p.evaluate((later) => {
      localStorage.removeItem("tsunami.wanted");
      const now = Date.now;
      Date.now = () => now() + later;
    }, hours * 36e5);
    await t.p.getByLabel("Email").fill("me@example.test");
    await t.p.getByLabel("Password").fill("secret123");
    await t.p.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await secondTab(25);
  await t.p.locator(".primary-nav").waitFor();
  await t.p.waitForTimeout(200);
  ok(
    await t.p.evaluate(() => location.hash) !== "#goalie/first",
    "behind sign-in: a tab left open for more than a day forgets the page asked for",
  );
  await done(t);
  await secondTab(0);
  ok(
    await t.p.locator('#guide[data-open="goalie/first"]').waitFor().then(() =>
      true
    ),
    "behind sign-in: a second tab still opens the page asked for",
  );
  await done(t);

  // Signing out while a page is on its way, and what was on screen for someone signed in.
  const signOut = (t) =>
    t.p.evaluate(async () => {
      const { client } = await import("./supabase-client.js?v=__BUILD__");
      await client.auth.signOut();
    });
  const fx = fixtures();
  fx.tables.club_alerts = [{
    id: "a1",
    title: "MLK is closed",
    pivot_note: "We swim at CCSF",
    pin_until: new Date(Date.now() + 36e5).toISOString(),
  }];
  t = await page(browser, base, fx, "#safety");
  await t.p.getByText("We swim at CCSF").waitFor();
  await signOut(t);
  await t.p.getByRole("link", { name: "← Back" }).waitFor();
  ok(
    !await t.p.getByText("We swim at CCSF").count(),
    "behind sign-in: a pool closure goes when someone signs out",
  );
  await done(t);
  for (
    const [hash, file, drew] of [["training", "home-training.css", ".doors"], [
      "styleguide",
      "styleguide.js",
      ".guide",
    ]]
  ) {
    let release;
    const held = new Promise((r) => release = r);
    t = await page(
      browser,
      base,
      fixtures(),
      "#practices",
      "",
      (p) =>
        p.route("**/" + file + "*", async (route) => {
          await held;
          await route.continue();
        }),
    );
    await t.p.locator("#p-p-open").waitFor();
    const asked = t.p.waitForRequest((r) => r.url().includes("/" + file));
    await go(t, hash);
    await asked;
    await signOut(t);
    await t.p.locator("#auth").waitFor();
    const came = t.p.waitForResponse((r) => r.url().includes("/" + file));
    release();
    await came;
    await t.p.waitForTimeout(300);
    ok(
      await t.p.locator("#auth").isVisible() &&
        !await t.p.locator("#app " + drew).count(),
      "behind sign-in: " + hash + " doesn't open after signing out",
    );
    await done(t);
  }

  // What stays open.
  t = await page(browser, base, visitor(), "#at-home/trans");
  await t.p.getByRole("heading", { name: "For trans and nonbinary players" })
    .waitFor();
  ok(
    await t.p.getByText("Only swim in a binder made for swimming")
      .isVisible() &&
      !(await t.p.getByText("12 weeks").count()) &&
      !(await t.p.locator("#at-home, .primary-nav").count()) &&
      !t.calls.some((c) => !["auth", "client"].includes(c.type)),
    "behind sign-in: the section for trans and nonbinary players opens on its own, without the program",
  );
  await t.p.getByRole("link", { name: "← New player guide" }).click();
  await t.p.locator('#guide[data-open="new-player/"]').waitFor();
  ok(
    await t.p.getByRole("link", { name: "← Back" }).isVisible() &&
      await t.p.getByRole("link", { name: /^Game lessons \(sign in first\)/ })
        .isVisible(),
    "behind sign-in: the new player guide says what needs signing in",
  );
  const quiet = [];
  for (const chapter of ["bring", "night", "whistles", "wonder"]) {
    await go(t, "new-player/" + chapter);
    await t.p.locator(`#guide[data-open="new-player/${chapter}"]`).waitFor();
    quiet.push(
      ...await t.p.locator("#guide a[href^='#']").evaluateAll((all) =>
        all.filter((a) =>
          !/^#(new-player|safety|at-home\/trans)/.test(a.hash) &&
          !/sign in/i.test(a.textContent) &&
          a.hash !== "#im-new"
        )
          .map((a) => a.hash)
      ),
    );
  }
  ok(
    !quiet.length,
    "behind sign-in: ...on every link in its chapters that does " +
      quiet.join(" "),
  );
  await done(t);

  // With no connection, the page saved on the phone opens training only where someone has signed in.
  const off = await browser.newPage();
  await off.goto(base + "/offline.html#sets");
  await off.getByText("Once you've signed in here").waitFor();
  ok(
    !await off.locator("button", { hasText: /^Open/ }).count(),
    "behind sign-in: with no signal, a visitor gets no training",
  );
  await off.evaluate(() => localStorage.setItem("sb-test-auth-token", ""));
  await off.reload();
  ok(
    await off.getByText("Once you've signed in here").waitFor().then(() =>
      true
    ),
    "behind sign-in: ...nor with an empty sign-in left on the phone",
  );
  await off.goto("about:blank");
  await off.goto(base + "/offline.html#at-home/trans");
  await off.getByText("Only swim in a binder made for swimming").waitFor();
  ok(
    !await off.getByText("12 weeks").count() &&
      !await off.locator("#app a[href^='#']").count(),
    "behind sign-in: ...but the section for trans and nonbinary players opens",
  );
  await off.goto("about:blank");
  await keepSignIn(off);
  await off.goto(base + "/offline.html#sets");
  ok(
    await off.locator("#swim-sets").waitFor().then(() => true),
    "behind sign-in: ...and a player does",
  );
  await off.evaluate(() => localStorage.setItem("tsunami.waiting", "me"));
  await off.reload();
  await off.getByText("Once your account is approved").waitFor();
  ok(
    !await off.locator("button", { hasText: /^Open/ }).count(),
    "behind sign-in: ...but not someone waiting for approval",
  );
  await off.close();
}
module.exports = { testBehindSignIn };
