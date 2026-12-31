// Downloading your data and closing the account, keyboard use, keeping your place on the page, and the debug log.
// Called by smoke.cjs.
const fs = require("fs");
const { done, ok, page, refreshVisible, SCREENS } = require("../harness.cjs");
const { fixtures, ME, practice, signup } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { photograph } = require("../screens.cjs");

async function testClosingAndKeyboard({ browser, base }) {
  let t;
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
  // Workouts from Train at home, put away the last time they signed out on this device.
  await t.p.evaluate(
    (me) => localStorage.setItem("tsunami.home_program:" + me, '{"log":[]}'),
    ME,
  );
  await closeBtn.click();
  await t.p.getByRole("heading", { name: "Your account is closed" }).waitFor();
  ok(
    await t.p.evaluate(() =>
      Object.keys(localStorage).every((k) =>
        !k.startsWith("tsunami.home_program")
      )
    ),
    "closing an account clears its at-home workouts from the device",
  );
  const goodbye = t.p.locator("#closed-goodbye");
  ok(
    t.calls.some((c) => c.type === "function" && c.name === "close-account") &&
      await t.p.getByRole("heading", { name: "Sign in" }).isVisible() &&
      await goodbye.getByRole("heading", { name: "What was removed" })
        .isVisible() &&
      await goodbye.getByRole("heading", { name: "What the club keeps" })
        .isVisible() &&
      await goodbye.getByText(/Payment, refund, and account credit records/)
        .isVisible() &&
      await goodbye.getByText(/Tournament spots and payments/).isVisible() &&
      await goodbye.getByText(
        /USA Water Polo membership list, which includes your name, birthday and member number/,
      )
        .isVisible() &&
      await goodbye.getByText(/Your saved card, any renewing membership/)
        .isVisible(),
    "closing calls close-account, signs out, and shows the goodbye summary of what was removed and kept",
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
  await t.p.getByRole("heading", { name: "Your account is closed" }).waitFor();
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
  await t.p.getByRole("heading", { name: "Your account is closed" }).waitFor();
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
    t.calls.some((c) =>
      c.type === "auth" && c.name === "signOut" && c.scope === "global"
    ),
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
  const dataTop = await yourData.evaluate((el) =>
    el.getBoundingClientRect().top
  );
  await t.p.evaluate(() =>
    Object.assign(window.__FIXTURES.tables.profiles[0], {
      usaw_status: "Action Required",
      usaw_status_as_of: "2026-12-15",
    })
  );
  await refreshVisible(t.p);
  await t.p.locator("#usaw-status").waitFor({ state: "attached" });
  const dataTopAfter = await yourData.evaluate((el) =>
    el.getBoundingClientRect().top
  );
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
  const laterTopAfter = await again.evaluate((el) =>
    el.getBoundingClientRect().top
  );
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
    await t.p.evaluate(() =>
      /Hide roster/.test(document.activeElement.textContent)
    ),
    "...and focus stays on its button",
  );
  await card.getByRole("button", { name: "Coach tools" }).click();
  await card.getByRole("button", { name: "Close coach tools" }).waitFor();
  ok(
    Math.abs(
          (await card.evaluate((el) => el.getBoundingClientRect().top)) -
            top0,
        ) < 2 &&
      await t.p.evaluate(() =>
        /Close coach tools/.test(document.activeElement.textContent)
      ) &&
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
      !await t.p.evaluate(() =>
        performance.getEntriesByType("resource").some((r) =>
          /debug\.js/.test(r.name)
        )
      ),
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
  await t.p.waitForFunction(() =>
    window.__CALLS.some((c) => c.table === "practice_roster")
  );
  ok(
    t.calls.some((c) =>
      c.table === "practice_roster" && c.filters.includes("practice_id")
    ),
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
    await secondDue.evaluate((el) =>
      el === window.__paymentAction && el === document.activeElement
    ),
    "removing a payment banner keeps focus on the same remaining signup",
  );
  await t.p.evaluate(() => window.__FIXTURES.owed.pop());
  await refreshVisible(t.p);
  await secondDue.waitFor({ state: "detached" });
  ok(
    await t.p.getByRole("tab", { name: "All" }).evaluate((el) =>
      el === document.activeElement
    ),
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
      await t.p.getByRole("tab", { name: "All" }).getAttribute(
          "aria-selected",
        ) === "false" &&
      await mineTab.evaluate((el) => el === document.activeElement),
    "the arrow keys move between the Practices tabs, and the one left says it isn't selected",
  );
  await t.p.keyboard.press("ArrowLeft");
  const menuButton = t.p.locator(".mebtn"), menu = t.p.locator("#account-menu");
  await menuButton.focus();
  await t.p.keyboard.press("Enter");
  ok(
    await menu.isVisible() &&
      await menuButton.getAttribute("aria-expanded") === "true",
    "the account menu opens from the keyboard and says it is open",
  );
  const inBar = await t.p.locator(".primary-nav a").evaluateAll((links) =>
    links.map((a) => a.getAttribute("href"))
  );
  const inMenu = await menu.locator("a").evaluateAll((links) =>
    links.map((a) => a.getAttribute("href"))
  );
  ok(
    inBar.length >= 3 && inMenu.includes("#account") &&
      !inMenu.some((href) => inBar.includes(href)),
    "the account menu leaves out the pages that are already in the bar",
  );
  await t.p.keyboard.press("Escape");
  ok(
    !await menu.isVisible() &&
      await menuButton.getAttribute("aria-expanded") === "false" &&
      await menuButton.evaluate((el) => el === document.activeElement),
    "Escape closes the account menu and goes back to its button",
  );
  if (SCREENS) {
    await photograph(t.p, SCREENS, "header-scrolled", { scrolled: 300 });
    await menuButton.click();
    await photograph(t.p, SCREENS, "header-scrolled-menu-open", {
      scrolled: 300,
    });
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
  ok(
    await on("membership"),
    "a jump button on the Account page moves focus to its section",
  );
  await done(t);

  // 35. ?debug=1: a diagnostic log for problems seen in someone's own browser. It records taps and scrolls, and a
  //     roster tap mid-page logs no jump.
  t = await page(browser, base, coachFixtures(), "#practices", "?debug=1");
  await t.p.locator("#debug-panel").waitFor();
  const dcard = t.p.locator("#p-p-free");
  await dcard.scrollIntoViewIfNeeded();
  await t.p.evaluate(() => window.scrollBy(0, 150));
  await t.p.waitForTimeout(300);
  const linesBefore =
    (await t.p.locator("#debug-panel").innerText()).split("\n").length;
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
    !await t.p.evaluate(() =>
      performance.getEntriesByType("resource").some((r) =>
        /version\.txt/.test(r.name)
      )
    ),
    "an unstamped copy never asks which version is published",
  );
  await done(t);
}
module.exports = { testClosingAndKeyboard };
