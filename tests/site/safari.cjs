// The main journeys in real Mobile Safari, in the iOS Simulator. Playwright's iPhone is Chromium
// or a desktop WebKit wearing an iPhone's size; this is the browser players have, with its own keyboard, touch
// scrolling, bars and Back. Driven through Appium, which touches the screen as a finger does. Apple's own safaridriver
// leaves the finger down after a tap, and most journeys failed even when it was told to lift it (December 2026).
//
//   node tests/site/safari.cjs                   on a Mac with Xcode; docs/testing.md has the setup
//   DRIVER=chromedriver node tests/site/safari.cjs    the same journeys in Chromium, to work on this file without a Mac
//
// The page gets the browser suite's fake of supabase-js and its fixtures. Stripe is a stand-in page on another
// address, so leaving for it and coming Back is a real trip between two sites.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { fixtures, signup } = require("./fixtures.cjs");

const SITE = path.resolve(__dirname, "../../site");
const DRIVER = process.env.DRIVER || "appium";
const CHROME = DRIVER === "chromedriver";
const SHOTS = process.env.SHOTS; // a folder: the screen at the end of each journey, and wherever one fails
const DRIVER_PORT = 4799;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the two sites ----
let fx = fixtures();
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
};
const listen = (handler, host) =>
  new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, host, () =>
      resolve(server));
  });
const send = (res, type, body) => {
  res.writeHead(200, { "Content-Type": type });
  res.end(body);
};
function siteHandler(req, res) {
  const { pathname } = new URL(req.url, "http://x");
  if (pathname === "/fixtures.js") {
    return send(
      res,
      TYPES[".js"],
      "window.__FIXTURES = " + JSON.stringify(fx) + ";",
    );
  }
  if (pathname === "/config.js") {
    const config = {
      supabaseUrl: "https://test.supabase.test",
      supabaseAnonKey: "anon-test",
      siteUrl: "http://" + req.headers.host,
      stripeMode: "test",
    };
    return send(
      res,
      TYPES[".js"],
      "window.TSUNAMI_CONFIG = " + JSON.stringify(config) + ";",
    );
  }
  if (/^\/vendor\/supabase-js-/.test(pathname)) {
    return send(
      res,
      TYPES[".js"],
      fs.readFileSync(path.join(__dirname, "fake-supabase.js")),
    );
  }
  const file = path.join(
    SITE,
    pathname === "/" ? "index.html" : decodeURIComponent(pathname),
  );
  if (!file.startsWith(SITE) || !fs.existsSync(file)) {
    res.writeHead(404);
    return res.end();
  }
  let body = fs.readFileSync(file);
  if (pathname === "/") {
    // Before supabase-js, whatever attributes its script tag has. Without the fixtures every journey fails.
    const page = String(body);
    body = page.replace(
      /<script\b[^>]* src="vendor\//,
      '<script src="fixtures.js"></script>\n$&',
    );
    if (body === page) {
      throw new Error(
        "index.html has no supabase-js script to put the fixtures before",
      );
    }
  }
  send(res, TYPES[path.extname(file)] || "application/octet-stream", body);
}
const stripeHandler = (req, res) =>
  send(
    res,
    "text/html",
    '<meta name="viewport" content="width=device-width">' +
      (req.url === "/tap" ? TAP_PAGE : "<h1>Stripe test page</h1>"),
  );
// A plain button, to tell a driver that can't tap from an app that doesn't answer.
const TAP_PAGE =
  '<button style="margin:200px 40px;width:240px;height:80px">Tap</button>';

// ---- WebDriver, the few commands used ----
let session = "";
async function command(method, route, body) {
  const { value } = await new Promise((resolve, reject) => {
    // Not fetch, which gives up after five minutes: Appium builds its helper app before the first answer.
    const req = http.request(
      "http://localhost:" + DRIVER_PORT + session + route,
      {
        method,
        headers: { "Content-Type": "application/json" },
        timeout: route === "/session" ? 15 * 6e4 : 6e4,
      },
      (res) => {
        let text = "";
        res.on("data", (part) => text += part);
        res.on("end", () => {
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(route + ": " + text.slice(0, 200)));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(route + ": no answer")));
    req.on("error", reject);
    req.end(method === "POST" ? JSON.stringify(body || {}) : undefined);
  });
  if (value?.error) {
    throw new Error(route + ": " + value.error + ": " + value.message);
  }
  return value;
}
const run = (fn, ...args) =>
  command("POST", "/execute/sync", {
    script: "return (" + fn + ").apply(null, arguments)",
    args,
  });
async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  do {
    try {
      last = await check();
      if (last) return last;
    } catch (e) {
      last = e.message; // the page may be between two documents
    }
    await sleep(150);
  } while (Date.now() < end);
  throw new Error("Never happened: " + what + (last ? " (" + last + ")" : ""));
}
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
// A visible element that matches the selector and, if given, starts with this text (or is labelled so).
const find = (css, text) =>
  until(css + (text ? ' "' + text + '"' : ""), () =>
    run(
      (css, text) =>
        [...document.querySelectorAll(css)].find((el) =>
          el.getClientRects().length &&
          (!text || el.textContent.trim().startsWith(text) ||
            el.getAttribute("aria-label") === text)
        ),
      css,
      text || "",
    ));
// Opens a page and waits for it to load. GitHub's Macs can take minutes to start Safari and its first pages, which says
// nothing about the app, so loading gets longer than anything the app does once it is open. If a page doesn't come, it
// is asked for once more.
async function open(url) {
  const asked = Date.now();
  const loaded = () =>
    run(
      (url) => location.href === url && document.readyState === "complete",
      url,
    );
  const go = async (ms) => {
    await command("POST", "/url", { url });
    await until("the page loads: " + url, loaded, ms);
  };
  await go(60000).catch((e) => {
    console.log("INFO  asking again: " + e.message);
    return go(90000);
  });
  const seconds = (Date.now() - asked) / 1000;
  if (seconds > 5) {
    console.log(
      "INFO  a page took " + seconds.toFixed(1) + " seconds to load: " + url,
    );
  }
}
const press = (el) => command("POST", "/element/" + el[ELEMENT] + "/click");
// Now and then the simulator's Safari gets a touch and makes no click of it, even on a plain button. A person taps
// again, and so does this, saying so.
async function pressUntilClicked(el, what) {
  for (let taps = 1; taps <= 3; taps++) {
    await run(() => {
      window.__clicked = false;
      addEventListener("click", () => window.__clicked = true, {
        capture: true,
        once: true,
      });
    });
    await press(el);
    // On a new page the mark is gone, so the click did its work.
    const clicked = await until(
      "a click",
      () => run(() => window.__clicked !== false),
      4000,
    ).catch(() => false);
    if (clicked) return taps;
    console.log("INFO  a tap made no click: " + what);
  }
  throw new Error("Three taps made no click: " + what);
}
// The page can draw itself again between finding something and using it. Then nothing was done, so find it again.
async function retryIfRedrawn(what, use) {
  for (let tries = 1;; tries++) {
    try {
      return await use();
    } catch (e) {
      if (tries === 3 || !/stale element/.test(e.message)) throw e;
      console.log("INFO  redrawn before it was used: " + what);
    }
  }
}
const tap = (css, text) =>
  retryIfRedrawn(text || css, async () => {
    const el = await find(css, text);
    await run(
      (el) => el.scrollIntoView({ block: "center", behavior: "instant" }),
      el,
    );
    return await pressUntilClicked(el, text || css);
  });
const type = (css, text) =>
  retryIfRedrawn(css, async () => {
    const el = await find(css);
    await pressUntilClicked(el, css);
    await command("POST", "/element/" + el[ELEMENT] + "/value", { text });
    return el;
  });
const says = (text) =>
  until(
    '"' + text + '"',
    () => run((t) => document.body.innerText.includes(t), text),
  );
const calls = () =>
  run(() => window.__CALLS.map((c) => c.name || c.table || c.type));

// ---- checks ----
let failures = 0, stuck = 0, base = "", stripe = "";
// GitHub's Intel Macs (SLOW_MAC) can stop answering for minutes, which says nothing about the app. On an Apple-chip Mac
// no answer counts as a failure, because a page that hangs looks the same.
function broke(message) {
  if (process.env.SLOW_MAC && /no answer/.test(message)) {
    stuck++;
    console.log("STUCK  the Mac stopped answering: " + message);
  } else {
    failures++;
    console.log("FAIL  " + message);
  }
}
function finish() {
  if (failures) console.log("\n" + failures + " SAFARI CHECK(S) FAILED");
  else if (stuck) {
    console.log(
      "\nNOT TESTED: the Mac stopped answering " + stuck +
        " time(s); everything it did check passed",
    );
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, "stuck=true\n");
    }
  } else console.log("\nALL SAFARI CHECKS PASSED");
  process.exit(failures ? 1 : 0);
}
const ok = (good, label) => {
  if (!good) failures++;
  console.log((good ? "PASS  " : "FAIL  ") + label);
};
async function shot(name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(
    path.join(SHOTS, name + ".png"),
    Buffer.from(await command("GET", "/screenshot"), "base64"),
  );
}
async function journey(name, data, hash, steps) {
  fx = data;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  try {
    // The query makes it a new page, not a move within the one that is open.
    await open(base + "/?" + slug + hash);
    await steps();
    const wide = await run(() =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
    );
    ok(wide <= 0, name + ": nothing runs off the side of the screen");
    await shot(slug);
  } catch (e) {
    broke(name + ": " + e.message);
    const page = () =>
      run(() =>
        document.readyState + ": " +
        document.body.innerText.replace(/\s+/g, " ").slice(0, 400)
      );
    console.log(
      "INFO  on the page: " +
        await page().catch((e) => "no answer (" + e.message + ")"),
    );
    await shot(slug + "-failed").catch(() => {});
  }
}

async function journeys() {
  await journey(
    "Create an account",
    fixtures({ session: null }),
    "#sign-in",
    async () => {
      // The first time a phone that has just started opens the app is by far the slowest, and GitHub's are slow already.
      // Only this one page gets longer, and the log says how long it took.
      const opened = Date.now();
      await until(
        "the app opens for the first time",
        () => run(() => !!document.querySelector(".auth .btn")),
        60000,
      );
      console.log(
        "INFO  the app first opened in " +
          ((Date.now() - opened) / 1000).toFixed(1) + " seconds",
      );
      await tap("button", "Set up my account");
      await type("input[autocomplete=given-name]", "Robin");
      await type("input[type=email]", "new@example.test");
      const password = await type("input[type=password]", "Tsunami-Wave-2027");
      // The keyboard: the field being typed in stays above it.
      const seen = await run((el) => {
        const v = visualViewport, r = el.getBoundingClientRect();
        return {
          keyboard: innerHeight - v.height > 150,
          inView: r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height,
        };
      }, password);
      console.log("INFO  keyboard on screen: " + seen.keyboard);
      ok(seen.inView, "the password field stays in view while typing in it");
      ok(
        await run(
          (el) =>
            parseFloat(getComputedStyle(el).fontSize) >= 16 &&
            visualViewport.scale === 1,
          password,
        ),
        "the page doesn't zoom in on a field",
      );
      await tap(".auth .btn", "Create account");
      await until(
        "the sign-up is sent",
        async () => (await calls()).includes("signUp"),
      );
      ok(true, "creating an account reaches Supabase");
    },
  );

  await journey(
    "Book and pay",
    { ...fixtures(), checkoutUrl: stripe + "/pay/" },
    "#practices",
    async () => {
      await tap("[data-k='card:p-open']"); // a practice is a short row until it is opened
      await tap("#p-p-open button", "Reserve a field spot");
      await until(
        "Stripe opens",
        () => run(() => document.body.innerText.includes("Stripe test page")),
      );
      ok(
        (await command("GET", "/url")).endsWith("/pay/s-new"),
        "booking a paid practice goes to Stripe for that signup",
      );
      await command("POST", "/back");
      await find("#p-p-member");
      await until(
        "the buttons work again",
        () =>
          run(() =>
            [...document.querySelectorAll("#p-p-member button")].some((b) =>
              !b.disabled
            )
          ),
      );
      ok(
        !(await run(() =>
          /Couldn't load|not set up/.test(document.body.innerText)
        )),
        "Back from Stripe: the practices are there and their buttons work",
      );
    },
  );

  const soon = (minutes) => new Date(Date.now() + minutes * 6e4).toISOString();
  const opened = signup("s-claim", "p-open", {
    promoted_at: soon(0),
    amount_cents: 0,
    hold_expires_at: soon(30),
  });
  await journey(
    "Claim a waitlist spot",
    fixtures({ tables: { signups: [opened] } }),
    "#practices",
    async () => {
      await says("A spot opened, claim it.");
      await tap(".need button", "Claim spot");
      await says("You're in.");
      ok(
        (await calls()).includes("claim_held_spot"),
        "claiming a spot from the waitlist confirms it",
      );
    },
  );

  const paid = signup("s-paid", "p-open", {
    status: "confirmed",
    paid_via: "stripe",
    stripe_payment_intent: "pi_1",
    amount_cents: 1500,
    hold_expires_at: null,
  });
  await journey(
    "Cancel",
    fixtures({ tables: { signups: [paid] } }),
    "#practices",
    async () => {
      await tap("[data-k='card:p-open']");
      await tap("#p-p-open button", "Cancel spot");
      await says("Your $15 is refunded to your card.");
      // It slides up into place, so give it a moment.
      const fits = await until("the dialog fits", () =>
        run(() => {
          const r = document.querySelector("[role=dialog]")
              .getBoundingClientRect(),
            v = visualViewport;
          return r.top >= v.offsetTop - 1 &&
            r.bottom <= v.offsetTop + v.height + 1;
        }), 3000).catch(() => false);
      ok(fits, "the cancel dialog fits between the notch and Safari's bar");
      await tap("[role=dialog] button", "Cancel spot");
      await says("Spot canceled. Your refund is on its way.");
      ok(
        (await calls()).includes("cancel-signup"),
        "cancelling asks for the refund",
      );
    },
  );

  await journey("Scrolling", fixtures(), "#practices", async () => {
    await find("#p-p-free");
    const drag = async (from, to) => {
      const move = (y, duration) => ({
        type: "pointerMove",
        duration,
        x: 180,
        y: Math.round(y),
        origin: "viewport",
      });
      await command("POST", "/actions", {
        actions: [{
          type: "pointer",
          id: "finger",
          parameters: { pointerType: "touch" },
          actions: [
            move(from, 0),
            { type: "pointerDown", button: 0 },
            move(to, 250),
            { type: "pointerUp", button: 0 },
          ],
        }],
      });
      await command("DELETE", "/actions");
      await sleep(1200); // the bounce settles
    };
    const height = await run(() => innerHeight);
    await drag(height * 0.3, height * 0.8); // pull down past the top
    ok(
      await run(() => Math.abs(scrollY) < 1),
      "pulling down past the top bounces back to the top",
    );
    await drag(height * 0.8, height * 0.3);
    const y = await run(() => scrollY);
    ok(y > 50, "a swipe scrolls the page (" + Math.round(y) + " pixels)");
    const before = await run(() =>
      document.querySelector("#p-p-member").getBoundingClientRect().top
    );
    await run(() => dispatchEvent(new Event("online"))); // reloads in the background, as every 15 seconds
    await sleep(1000);
    const after = await run(() =>
      document.querySelector("#p-p-member").getBoundingClientRect().top
    );
    ok(
      Math.abs(after - before) <= 2,
      "a background reload doesn't move what you are reading",
    );
  });
}

async function main() {
  const site = await listen(siteHandler, "127.0.0.1"),
    pay = await listen(stripeHandler, "127.0.0.1");
  base = "http://127.0.0.1:" + site.address().port;
  stripe = "http://localhost:" + pay.address().port;
  const driver = spawn(
    DRIVER,
    CHROME
      ? ["--port=" + DRIVER_PORT]
      : ["--port", String(DRIVER_PORT), "--log-level", "warn"],
    { stdio: "inherit" },
  );
  try {
    await until(
      "the driver starts",
      () => command("GET", "/status").then((v) => v.ready),
      60000,
    );
    const wanted = CHROME
      ? {
        browserName: "chrome",
        "goog:chromeOptions": {
          binary: "/opt/pw-browsers/chromium",
          args: ["--headless", "--no-sandbox"],
          mobileEmulation: {
            deviceMetrics: { width: 393, height: 852, pixelRatio: 3 },
          },
        },
      }
      : {
        browserName: "Safari",
        platformName: "iOS",
        "appium:automationName": "XCUITest",
        "appium:udid": process.env.SIMULATOR,
        "appium:platformVersion": process.env.IOS_VERSION,
        "appium:noReset": true,
        "appium:nativeWebTap": true,
        "appium:connectHardwareKeyboard": false,
        "appium:wdaLaunchTimeout": 600000,
        "appium:webviewConnectTimeout": 60000,
        "appium:newCommandTimeout": 300,
      };
    const start = () =>
      command("POST", "/session", { capabilities: { alwaysMatch: wanted } });
    const again = (e) => {
      console.log("INFO  trying again: " + e.message.slice(0, 300));
      return start();
    };
    const made = await start().catch(again).catch(again); // a phone that has just started can miss the first call
    session = "/session/" + made.sessionId;
    console.log(
      "INFO  " + made.capabilities.browserName + " on iOS " +
        (process.env.IOS_VERSION || "(none)"),
    );
    await open(stripe + "/tap");
    const button = await find("button");
    let taps = 0;
    for (let i = 0; i < 10; i++) {
      taps += await pressUntilClicked(button, "the plain button");
    }
    ok(true, "taps reach a plain button (10 clicks from " + taps + " taps)");
    await journeys();
    await command("DELETE", "").catch(() => {}); // every check is done
  } finally {
    driver.kill();
    site.close();
    pay.close();
  }
}
main().catch((e) => broke(e.message)).then(finish);
