// What each screen loads and when, lost connections, adding the app to a home screen, Golden Gate mode, the old
// address and pull to refresh.
// Called by smoke.cjs.
const fs = require("fs");
const path = require("path");
const { done, keepSignIn, ok, page, refreshVisible, SITE } = require(
  "../harness.cjs",
);
const { fixtures, OTHER, practice } = require("../fixtures.cjs");

async function testLoadingAndInstall({ browser, base }) {
  let t;
  // Screen data is loaded on demand. Keep the checks in the real browser and record the Supabase call shapes.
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
      const fx = fixtures({
        season: {
          on: true,
          milestone: null,
          recap: { season: 2026, practices: 9 },
        },
      });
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
        dashboardOnly(idle) && idle.some((c) =>
          c.name === "practice_card_summaries"
        ) &&
          ![...initial, ...idle].some((c) => c.table === "practice_roster"),
        role +
          " Practices uses summaries and skips full rosters while all are closed",
      );
      if (role === "admin") {
        await dashboard.p.locator("#p-p-open").getByRole("button", {
          name: /Club tools/,
        }).click();
        await dashboard.p.locator("#p-p-open").getByRole("button", {
          name: "Edit",
          exact: true,
        }).waitFor();
        const opened = await dashboard.p.evaluate(() =>
          window.__CALLS.filter((c) => c.name === "staff_roster")
        );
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
          !account.some((c) =>
            c.table === "practice_roster" || c.name === "staff_roster"
          ),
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
        window.__FIXTURES.rpcErrors = {
          my_membership: "TypeError: Failed to fetch",
        };
        dispatchEvent(new Event("offline"));
      });
    await lose();
    await dropped.p.locator("#offline").waitFor();
    ok(
      /This is what loaded at \d+:\d\d [AP]M/.test(
        await dropped.p.locator("#offline").innerText(),
      ) &&
        await dropped.p.locator("#p-p-open").isVisible() &&
        !(await dropped.p.getByText(/Couldn't load|Failed to fetch/).count()),
      "losing the connection keeps the practices on screen and says when they loaded",
    );
    await dropped.p.evaluate(() => {
      location.hash = "account";
    });
    await dropped.p.locator("#offline").getByText("Check your connection")
      .waitFor();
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

    // Nobody signed in, with a schedule someone left here. Then a phone that keeps a sign-in the server can't confirm.
    const noSignal = (p) =>
      p.addInitScript(() => {
        Object.defineProperty(navigator, "onLine", { value: false });
        const start = Date.now() + 864e5;
        const list = [{
          id: "x",
          start,
          end: start + 36e5,
          title: "Saved pool",
          address: "",
        }];
        localStorage.setItem(
          "tsunami.schedule",
          JSON.stringify({ at: Date.now(), list }),
        );
      });
    const signedOut = await page(
      browser,
      base,
      fixtures({ session: null }),
      "#sign-in",
      "",
      noSignal,
    );
    await signedOut.p.locator("#offline").waitFor();
    ok(
      await signedOut.p.getByRole("button", { name: "Sign in", exact: true })
        .isVisible() &&
        !(await signedOut.p.locator("#saved-schedule").count()),
      "signed out with no connection: it says so above the sign-in box, and shows no practices",
    );
    await done(signedOut);
    const kept = await page(
      browser,
      base,
      fixtures({ session: null }),
      "#practices",
      "",
      async (p) => {
        await keepSignIn(p);
        await noSignal(p);
      },
    );
    await kept.p.locator("#saved-schedule").getByText("Saved pool").waitFor();
    await kept.p.evaluate(() => location.hash = "#sets");
    await kept.p.locator("#swim-sets").waitFor();
    ok(
      true,
      "no connection, with a sign-in kept on the phone: the saved practices and the swim sets still open",
    );
    await done(kept);

    const delayed = await page(
      browser,
      base,
      fixtures({ holdRpc: "my_history" }),
      "#account",
    );
    await delayed.p.waitForFunction(() =>
      window.__heldRpcs.my_history?.length === 1
    );
    await refreshVisible(delayed.p);
    await refreshVisible(delayed.p);
    ok(
      await delayed.p.evaluate(() =>
        window.__CALLS.filter((c) => c.name === "my_history").length === 1
      ),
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
    await switched.p.waitForFunction(() =>
      window.__heldRpcs.my_history?.length === 1
    );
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
    manifest.display === "standalone" &&
      manifest.icons.some((i) =>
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
    pictures.length ===
        fs.readdirSync(path.join(SITE, "icons/startup")).length &&
      pictures.every(([, file, w, h, width, height, scale]) => {
        const png = fs.readFileSync(path.join(SITE, file)); // a PNG's own size is at bytes 16 and 20
        return +w === width * scale && +h === height * scale &&
          png.readUInt32BE(16) === +w &&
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
  t = await page(
    browser,
    base,
    fixtures({ session: null }),
    "#sign-in",
    "",
    iosInstall(false),
  );
  const install = t.p.getByRole("button", { name: "Install The Pod" });
  await install.click();
  const installHelp = t.p.getByRole("dialog", { name: "Install The Pod" });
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
    t = await page(
      browser,
      base,
      fixtures({ session: null }),
      "#sign-in",
      "",
      iosInstall(false, IOS[agent]),
    );
    await t.p.getByRole("button", { name: "Install The Pod" }).click();
    const steps = t.p.getByRole("dialog", { name: "Install The Pod" });
    await steps.waitFor();
    installSteps[agent] = await steps.innerText();
    if (agent === "safari18") {
      const arrow = steps.locator(".share-arrow svg");
      const { x, y, width, height } = await arrow.boundingBox(),
        size = t.p.viewportSize();
      ok(
        Math.abs(x + width / 2 - size.width / 2) < 2 &&
          size.height - y - height < 40,
        "iPhone before iOS 26: an arrow at the foot of the screen points at Safari's Share button",
      );
      await t.p.setViewportSize({ width: 844, height: 390 });
      ok(
        !await arrow.isVisible(),
        "on its side, where Safari's Share is at the top, there is no arrow",
      );
      await t.p.setViewportSize(size);
    } else {ok(
        !await steps.locator(".share-arrow").count(),
        "no arrow where Share could be elsewhere: " + agent,
      );}
    await done(t);
  }
  ok(
    /at the top of Safari/.test(installSteps.ipad) &&
      [installSteps.chrome, installSteps.instagram].every((text) =>
        /Copy the link, then open it in Safari/.test(text) &&
        !/Add to Home Screen/.test(text)
      ),
    "install steps fit an iPad, and other browsers and apps are sent to Safari",
  );

  t = await page(browser, base, fixtures(), "", "", iosInstall(true));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !await t.p.getByRole("button", { name: "Install The Pod" }).count(),
    "the installed home-screen app hides the install button",
  );
  await done(t);

  // Golden Gate mode: International Orange all day on Olympic Club days, in San Francisco time.
  {
    const wears = (p) =>
      p.evaluate(() => ({
        orange: getComputedStyle(document.querySelector("header.top"))
              .backgroundColor === "rgb(192, 54, 44)" ||
          getComputedStyle(document.querySelector("header.top"))
              .backgroundColor === "rgb(156, 43, 34)",
        words: document.querySelector(".brand small").textContent,
        bar: document.querySelector('meta[name="theme-color"]').content,
      }));
    const clubNight = (over) => {
      const fx = fixtures();
      const today = new Date();
      // Started a minute ago, or just now in the first minute after midnight, when a minute ago was yesterday.
      const pacific = (at) =>
        new Date(at).toLocaleDateString("en-US", {
          timeZone: "America/Los_Angeles",
        });
      const minuteAgo = today.getTime() - 60e3;
      const started = pacific(minuteAgo) === pacific(today)
        ? minuteAgo
        : today.getTime();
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
      look.orange && look.words === "Olympic Club day" &&
        look.bar === "#c0362c",
      "on an Olympic Club day the app wears International Orange and says why",
    );
    await t.p.goto(base + "/#account");
    await t.p.locator("#your-data").waitFor();
    ok(
      (await wears(t.p)).orange,
      "Golden Gate mode lasts from screen to screen",
    );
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
      ok(
        !look.orange && look.words === "Team app" && look.bar === "#436e5b",
        "the usual colours on " + why,
      );
      await done(t);
    }
  }

  // The move to a new address (movedFrom in site/config.js): here base is the old one.
  const oldAddress = (standalone) => async (p) => {
    await iosInstall(standalone)(p);
    await p.route(
      "https://new.test/**",
      (r) => r.fulfill({ contentType: "text/html", body: "New address" }),
    );
    await p.route(
      /\/config\.js(\?|$)/,
      (r) =>
        r.fulfill({
          contentType: "text/javascript",
          body: fs.readFileSync(path.join(SITE, "config.js"), "utf8")
            .replace(/siteUrl: \[.*/, 'siteUrl: "https://new.test",')
            .replace(/movedFrom: ".*"/, "movedFrom: location.origin")
            .replace(
              /supabaseUrl: ".*"/,
              'supabaseUrl: "https://test.supabase.test"',
            ),
        }),
    );
  };
  t = await page(
    browser,
    base,
    fixtures(),
    "#practice-p-open",
    "?pay=s1",
    oldAddress(false),
  );
  await t.p.waitForURL("https://new.test/**");
  const landed = t.p.url();
  await t.ctx.close(); // not done(t): the stand-in for the new address isn't one of the app's screens
  t = await page(browser, base, fixtures(), "", "", oldAddress(true));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    t.p.url().startsWith(base) &&
      await t.p.getByText(/new address: new\.test/).isVisible() &&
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
              touches: type === "touchend" ? [] : [
                new Touch({ identifier: 1, target, clientX: x, clientY: y }),
              ],
            }),
          );
        send("touchstart", [180, 200]);
        for (const at of moves) send("touchmove", at);
        const open = document.querySelector(".tide")?.style.getPropertyValue(
          "--open",
        );
        send("touchend", moves.at(-1));
        return open;
      }, moves);
    const loads = (p) =>
      p.evaluate(() =>
        window.__CALLS.filter((c) => c.name === "my_prices").length
      );
    t = await page(browser, base, fixtures(), "", "", iosInstall(false));
    await t.p.locator("#p-p-open").waitFor();
    await pull(t.p, [180, 300], [180, 400]);
    ok(
      !await t.p.locator(".tide i").count(),
      "a browser tab keeps its own pull to refresh",
    );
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
      small === "40" && sideways === "0" && !Number(midPage) &&
        await loads(t.p) === loaded &&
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
      return !tide.matches(".rolling") && tide.offsetHeight === 0 &&
        !tide.innerText;
    });
    ok(
      opened === "96" && said === "Freshening up…",
      "pulling down in the installed app rolls the wave, says it is refreshing, loads again and closes",
    );
    await t.p.emulateMedia({ reducedMotion: "reduce" });
    loaded = await loads(t.p);
    await pull(t.p, [180, 300], [180, 400]);
    ok(
      !await t.p.locator(".tide i").isVisible() &&
        await t.p.locator(".tide [role=status]").evaluate((el) =>
            getComputedStyle(el).opacity
          ) === "1",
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
    await t.p.evaluate(() =>
      new Promise((done) => setTimeout(done, 100)).then(() =>
        window.__shifts?.splice(0)
      )
    );
    await done(t);
  }

  t = await page(
    browser,
    base,
    fixtures(),
    "",
    "",
    (p) =>
      p.addInitScript(() => {
        Object.defineProperty(navigator, "userAgent", { value: "Android" });
      }),
  );
  const androidInstall = t.p.getByRole("button", { name: "Install The Pod" });
  await androidInstall.click();
  await t.p.getByRole("dialog", { name: "Install The Pod" }).waitFor();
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
    t.calls.filter((call) => call.type === "install").map((call) =>
      call.outcome
    ).join(",") === "dismissed,accepted",
    "the Android install button launches the browser prompt and hides after acceptance",
  );
  await done(t);
}
module.exports = { testLoadingAndInstall };
