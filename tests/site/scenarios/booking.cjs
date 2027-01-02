// Booking a spot: checkout, credit, packs, phone alerts, membership, and the extras on a card and after booking.
// Called by smoke.cjs.
const { becomes, done, ok, page, refreshVisible, see } = require("../harness.cjs");
const { fixtures, practice, signup } = require("../fixtures.cjs");
const { testPoolFills } = require("../pool-fills.cjs");
const { testBlessing } = require("../blessing.cjs");

async function testBooking({ browser, base }) {
  let t;
  // 2. Tap Field: spot is held and the player goes straight to Stripe Checkout.
  t = await page(browser, base, fixtures(), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Sign up for a field spot",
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
  await t.p.locator("#p-p-open").waitFor();
  await t.p.waitForTimeout(500);
  ok(
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Sign up for a field spot",
    }).isEnabled() &&
      !(await t.p.getByText(/Couldn't load everything/).count()),
    "Back from Stripe Checkout gives a working page: buttons enabled and no error",
  );
  await done(t);

  // Stripe took over 4 seconds to answer a first-time customer, with nothing on screen (found on staging, Dec 24).
  t = await page(browser, base, { ...fixtures(), checkoutWaits: true }, "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", { name: "Sign up for a field spot" }).click();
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
    await t.p.getByText("Were you there? You can still sign up").isVisible() &&
      await t.p.locator("#p-p-yday").getByText("Sign up", { exact: true })
        .isVisible(),
    "028: a session that ended yesterday can still be signed up for",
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
    !(await t.p.locator("#p-p-old").count()),
    "028: a session more than 3 days old is only under Past",
  );
  await see(t.p, "p-old");
  ok(
    !(await t.p.getByRole("button", { name: /^Sign up for a/ })
      .count()),
    "028: a session more than 3 days old cannot be booked",
  );
  await see(t.p, "p-yday");
  ok(
    await t.p.getByText(/Went to this\? Sign up until/).isVisible(),
    "028: its page says until when",
  );
  await t.p.locator("#p-p-yday").getByRole("button", {
    name: "Sign up for a field spot",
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
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").waitFor();
  ok(
    await t.p.locator("#p-p-open").getByText("Covered by your credit").first()
      .isVisible(),
    "029: the tile says account credit covers the price",
  );
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Sign up for a field spot",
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
    "#practice-p-open",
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
    await t.p.getByText(/Your bootcamp pack is ready. Go sign up for a session/).waitFor();
    ok(
      !/pack=cs_test_pack/.test(t.p.url()),
      "031: back from Checkout, the page confirms the exact purchase and tidies the address",
    );
    await done(t);
  }

  // 2e. 033: notifications. The browser's push support is stubbed: Playwright's Chromium has no push service.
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
          requestPermission: async () => (window.Notification.permission = window.__answer || "granted"),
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
    // The words name what the reader is holding, so they differ when these run as a phone (DEVICE).
    const [device, steps] = /iPhone/.test(process.env.DEVICE || "")
      ? ["iPhone", "Open the Settings app, tap Notifications, then The Pod (it may still say Tsunami)"]
      : process.env.DEVICE
      ? ["phone", "Tap the icon left of the web address"]
      : ["computer", "Click the icon left of the web address"];
    const offer = await t.p.locator("#phone-alerts").innerText();
    ok(
      !(await t.p.locator("#push_on").isChecked()) &&
        /Notifications\s[\s\S]*pop up on your screen. They don't use your phone number/.test(offer) &&
        offer.includes("on this " + device + " when a spot opens for you"),
      "033: the Account page offers notifications, off at first, and says they aren't texts",
    );
    await t.p.locator("#phone-alerts").getByRole("button", { name: "How notifications work" }).click();
    const help = await t.p.getByRole("dialog").innerText();
    ok(
      /They aren't texts/.test(help) && /nothing to download from an app store/.test(help) &&
        /On an iPhone or iPad\s+Add the app to your Home Screen first/.test(help),
      "how notifications work: not texts, nothing to download, and what an iPhone needs",
    );
    await t.p.getByRole("button", { name: "Close", exact: true }).click();
    for (const id of ["#reminders", "#club-news"]) {
      ok(
        await t.p.locator(id).getByRole("button", { name: "How notifications work" }).isVisible(),
        "how notifications work: the link is in " + id + " too",
      );
    }
    await t.p.evaluate(() => (window.__answer = "default"));
    await t.p.locator("#push_on").click();
    await t.p.getByText("Check the box again, then choose Allow").waitFor();
    ok(
      !/are blocked/.test(await t.p.locator("#phone-alerts").innerText()) &&
        !(await t.p.locator("#push_on").isChecked()),
      "033: closing the browser's question without an answer says to try again and leaves the box unchecked",
    );
    await t.p.evaluate(() => (window.__answer = "denied"));
    await t.p.locator("#push_on").click();
    await t.p.getByText("The steps to allow them are under the checkbox.").waitFor();
    await t.p.locator("#phone-alerts").getByText("Then check the box again").waitFor();
    const blocked = await t.p.locator("#phone-alerts").innerText();
    ok(
      blocked.includes("blocked on this " + device + ". " + steps) && /Then check the box again/.test(blocked),
      "033: when the browser blocks them, it gives the steps to allow them",
    );
    await t.p.evaluate(() => (window.__answer = "granted"));
    await t.p.locator("#push_on").check();
    await t.p.getByText("Notifications are on for this " + device + ".").waitFor();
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
    await t.p.getByText("Notifications are off for this " + device + ".").waitFor();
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
      /Add the app to your Home Screen first[\s\S]*nothing to download/.test(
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
      "033: no notifications section until the club sets up its keys",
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
    "#practice-p-member",
  );
  await t.p.locator("#p-p-member").getByText("Membership · 5 left this month")
    .first().waitFor();
  await t.p.locator("#p-p-member").getByRole("button", {
    name: "Sign up for a goalie spot",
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
    "#practice-p-member",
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
    "#practice-p-free",
  );
  await t.p.locator("#p-p-free").getByRole("button", {
    name: "Sign up for a field spot",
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
  const still = await t.p.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  ok(await rolls() === !still, "its wave rolls in, and not with Reduce Motion on");
  await t.p.waitForTimeout(1500);
  await refreshVisible(t.p);
  ok(
    await becomes(async () => await justIn.isVisible() && !await rolls()),
    "a later redraw keeps the news without rolling the wave again",
  );
  await t.p.evaluate(() => {
    location.hash = "#account";
  });
  await t.p.getByRole("heading", { name: "Your details" }).waitFor();
  await see(t.p, "p-free");
  await t.p.locator("#p-p-free .cal").waitFor();
  ok(!await justIn.count(), "coming back to the practice shows its ordinary page");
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
  const offered = t.p.locator('.need.again[data-k^="again:"]');
  await offered.waitFor();
  ok(
    /^Same as last \w+day\? Field at Martin Luther King Jr\. Pool, \w{3}, \w{3} \d+ at 6:45 PM\.Sign up$/
      .test(await offered.textContent()),
    "a regular is offered the same practice as last week",
  );
  await done(t);
  t = await page(browser, base, regular([1, 2, 3]));
  const bookAgain = t.p.locator('.need.again[data-k^="again:"]').getByRole("button", { name: /^Sign up/ });
  await bookAgain.click();
  const sure = t.p.getByRole("dialog", { name: /^Sign up for \w+day\?$/ });
  ok(/\$15 · pay now\./.test(await sure.textContent()), "it says what it costs before booking");
  await sure.getByRole("button", { name: "Not now" }).click();
  ok(!t.calls.some((c) => c.name === "claim_spot"), "Not now books nothing");
  await bookAgain.click();
  await sure.getByRole("button", { name: "Sign up" }).click();
  await t.p.waitForURL(/checkout\.stripe\.test/);
  ok(
    t.calls.some((c) => c.name === "claim_spot" && c.values.p_practice === "p-member" && c.values.p_role === "field"),
    "one tap and a confirm book it, through claim_spot like any other",
  );
  await done(t);
  // With TeamUp behind it, TeamUp books it and has the price. Someone who signs up in TeamUp itself isn't asked here.
  for (const mode of ["behind", "teamup"]) {
    const fx = regular([1, 2, 3]), TEAMUP = "https://goteamup.com/p/1-tsunami";
    Object.assign(fx.tables.settings[0], { teamup_signups_at: new Date().toISOString(), teamup_url: TEAMUP });
    fx.teamupMode = mode;
    fx.teamupCopied = [{ practice_id: "p-member", role: "field", url: TEAMUP + "/e/1", spots: 20, taken: 3 }];
    fx.functions = { "teamup-signup": { go: TEAMUP + "/e/1", why: "pay" } };
    t = await page(browser, base, fx);
    await t.p.locator("#p-p-member").waitFor();
    const again = t.p.locator('.need.again[data-k^="again:"]');
    if (mode === "teamup") {
      ok(!await again.count(), "signups in TeamUp: booking again isn't offered here");
      await done(t);
      continue;
    }
    await again.getByRole("button", { name: /^Sign up/ }).click();
    const asked = t.p.getByRole("dialog", { name: /^Sign up for \w+day\?$/ });
    const price = /\$/.test(await asked.textContent());
    await asked.getByRole("button", { name: "Sign up" }).click();
    await t.p.getByRole("dialog").getByText("Pay for this one in TeamUp").waitFor();
    ok(
      !price && !t.calls.some((c) => c.name === "claim_spot") &&
        t.calls.some((c) => c.name === "teamup-signup" && c.body.practice_id === "p-member"),
      "TeamUp behind: booking again asks TeamUp, and shows no price",
    );
    await done(t);
  }
  // Straight after a practice, next week's at the same time and pool is offered without the three weeks.
  const justWent = (hoursAgo, last = {}, prices = {}) => {
    const F = regular([1]), next = F.tables.practices.find((p) => p.id === "p-member");
    const start = Date.parse(next.starts_at),
      end = Date.parse(next.ends_at),
      shift = Date.now() - hoursAgo * 36e5 - end;
    const at = (ms) => new Date(ms).toISOString();
    Object.assign(next, { starts_at: at(start + shift + 7 * 864e5), ends_at: at(end + shift + 7 * 864e5) });
    if (next.opens_at) next.opens_at = at(start + shift);
    Object.assign(F.tables.practices.find((p) => p.id === "p-week1"), {
      starts_at: at(start + shift),
      ends_at: at(end + shift),
      ...last,
    });
    Object.assign(F.prices, prices);
    return F;
  };
  t = await page(browser, base, justWent(1, {}, { "p-member": { via: "membership", unlimited: true } }));
  const nextWeek = t.p.locator('.need.again[data-k^="again:"]');
  await nextWeek.waitFor();
  ok(/^Same time next \w+day\?/.test(await nextWeek.textContent()), "after practice, next week's is offered");
  await nextWeek.getByRole("button", { name: /^Sign up/ }).click();
  ok(!await t.p.getByRole("dialog", { name: /^Sign up for / }).count(), "with nothing to pay, one tap books it");
  await t.p.waitForTimeout(300);
  ok(t.calls.some((c) => c.name === "claim_spot" && c.values.p_practice === "p-member"), "...through claim_spot");
  await done(t);
  for (
    const [why, data] of [
      ["two days after practice", justWent(48)],
      ["when next week's is at another pool", justWent(1, { title: "Another Pool" })],
    ]
  ) {
    t = await page(browser, base, data, "#practice-p-free");
    await t.p.locator("#p-p-free").waitFor();
    ok(!await t.p.locator('.need.again[data-k^="again:"]').count(), "next week's isn't offered " + why);
    await done(t);
  }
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
    t = await page(browser, base, data, "#practice-p-member");
    await t.p.locator("#p-p-member").waitFor();
    ok(!await t.p.locator('.need.again[data-k^="again:"]').count(), "no rebooking offer " + why);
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
    await quiet.count() === 1 &&
      await quiet.textContent() === "Your 10th practice this season. Your towel hasn't been dry in weeks.",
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
  // The poster for every 100 practices.
  const hundred = {
    practices: 100,
    first_on: "2024-03-04",
    since: false,
    hours: 175,
    about: false,
    pool: "Martin Luther King Jr. Pool",
  };
  t = await page(browser, base, seasonOf({ hundred }));
  await t.p.getByText("You've reached 100 practices. There's a poster for that.").waitFor();
  await t.p.getByRole("button", { name: "See poster" }).click();
  const poster = t.p.getByRole("dialog", { name: "Your 100 practices" });
  await poster.getByRole("img").waitFor();
  ok(
    await poster.getByRole("img").getAttribute("aria-label") ===
      "100 practices. First practice: March 4, 2024. Hours in the water: 175. " +
        "Favorite pool: Martin Luther King Jr. Pool. Jamie R.",
    "100 practices: the poster has the player's own numbers and name",
  );
  const saved = t.p.waitForEvent("download");
  await poster.getByRole("button", { name: "Save image" }).click();
  ok((await saved).suggestedFilename() === "tsunami-100-practices.png", "100 practices: the poster can be saved");
  await poster.getByRole("button", { name: "Close" }).click();
  ok(!await t.p.locator(".need.again").count(), "100 practices: once opened, the line leaves Practices");
  await done(t);
  t = await page(
    browser,
    base,
    seasonOf({
      hundred: { ...hundred, practices: 300, first_on: "2021-10-25", since: true, about: true, hours: 1510 },
    }),
    "#account",
  );
  await t.p.locator("#season").getByRole("button", { name: "See your poster" }).click();
  ok(
    await t.p.getByRole("dialog", { name: "Your 300 practices" }).getByRole("img").getAttribute("aria-label") ===
      "300 practices since October 2021. Hours in the water: About 1,510. " +
        "Favorite pool: Martin Luther King Jr. Pool. Jamie R.",
    "100 practices: from Account, and since when for someone who was here when the records start",
  );
  await done(t);
  t = await page(browser, base, seasonOf({ recap: { ...recap, practices: 1, ready: false } }), "#account");
  const matching = t.p.locator("#season_match_on");
  ok(await matching.isChecked(), "practice matching starts on by default (opt-out)");
  await matching.uncheck();
  await t.p.waitForFunction(() =>
    window.__CALLS.some((c) => c.name === "set_my_season_match" && c.values.p_on === false)
  );
  await t.p.locator("#app:not(.busy)").waitFor(); // a tap while something saves does nothing
  await t.p.locator("#season_on").click();
  await t.p.waitForFunction(() => !document.querySelector("#season_on").checked);
  ok(
    await becomes(async () =>
      t.calls.some((c) => c.name === "set_my_season_notes" && c.values.p_on === false) &&
      await t.p.locator("#season button").count() === 0
    ),
    "milestones and the recap can be turned off on Account",
  );
  await done(t);
  for (
    const [why, over] of [["before December 15", { ready: false }], ["after two practices", {
      practices: 2,
      ready: true,
    }]]
  ) {
    t = await page(browser, base, seasonOf({ recap: { ...recap, ...over } }), "#practice-p-member");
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
  t = await page(browser, base, signedUp(14, 1), "#practice-p-member");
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
    t = await page(browser, base, data, "#practice-p-member");
    await t.p.locator("#p-p-member .spot").waitFor();
    ok(!await t.p.locator(".game").count(), "no game is promised " + why);
    await done(t);
  }
  await testPoolFills({ browser, base });
  await testBlessing({ browser, base });
  t = await page(
    browser,
    base,
    fixtures({
      prices: { "p-free": { via: "free", amount: 0 } },
      claims: {
        goalie: going(null, { id: "s-goal", role: "goalie", paid_via: "free", amount_cents: 0 }),
      },
    }),
    "#practice-p-free",
  );
  await t.p.locator("#p-p-free").getByRole("button", { name: "Sign up for a goalie spot" }).click();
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
    "#practice-p-free",
  );
  await t.p.locator("#p-p-free").waitFor();
  ok(
    !await t.p.getByText("Welcome back!").count(),
    "someone who has been away sees nothing about it until they book",
  );
  await t.p.locator("#p-p-free").getByRole("button", { name: "Sign up for a field spot" }).click();
  const hello = "Welcome back! Look who it is.";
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
}
module.exports = { testBooking };
