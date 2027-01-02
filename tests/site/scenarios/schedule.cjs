// Signed out and signed in: the schedule, and the practice list.
// Called by smoke.cjs.
const crypto = require("crypto");
const { becomes, done, ok, page, see } = require("../harness.cjs");
const { fixtures, ME, OTHER } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testSchedule({ browser, base }) {
  let t;
  // 1. Signed out: sign-in screen, then email sign-in shows practices in Pacific time.
  t = await page(browser, base, fixtures({ session: null }));
  await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
  const welcomeText = await t.p.locator("#welcome").innerText();
  const welcomeAboveAuth = await t.p.evaluate(() => {
    const w = document.getElementById("welcome"), a = document.getElementById("auth");
    return Boolean(w && a && w.getBoundingClientRect().bottom <= a.getBoundingClientRect().top);
  });
  ok(
    welcomeAboveAuth &&
      /LGBTQ\+ water polo team.*Trans and nonbinary players belong here.*allies are welcome\. The Pod is our app, where we sign up/i
        .test(welcomeText),
    "sign-in screen says who the team is and what the app is for, above the form",
  );
  // At iPhone 13 size (390x844), the Sign in heading stays on the first screen.
  const prevVp = t.p.viewportSize();
  await t.p.setViewportSize({ width: 390, height: 844 });
  const signInOnFirstScreen = await t.p.locator("#auth h2").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  });
  ok(signInOnFirstScreen, "at iPhone 13 size, the Sign in heading is on the first screen");
  await t.p.setViewportSize(prevVp);
  const goals = t.p.locator("#what-you-can-do");
  ok(
    await goals.locator(".li").count() === 3 &&
      /You don't have to download anything/.test(await goals.innerText()) &&
      await goals.locator('a[href="#new-player"]').isVisible() && await goals.locator("a").count() === 1,
    "sign-in screen lists three things to do here, says there's nothing to download, and links to the first practice",
  );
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
  ok(
    !(await t.p.locator("#visiting-dropin").evaluate((el) => el.open)) &&
      !(await t.p.getByRole("heading", { name: "Coming up" }).count()) &&
      !t.calls.some((c) => !["auth", "client"].includes(c.type)),
    "sign-in screen has the visiting player panel, closed, and no practices: it asks the database for nothing",
  );
  await t.p.locator("#visiting-dropin summary").click();
  const visitingText = await t.p.locator("#visiting-dropin").innerText();
  ok(
    /Visiting from another IGLA water polo club\?/.test(visitingText) &&
      /free 14-day USA Water Polo trial/.test(visitingText) &&
      /at least two days before your first practice/.test(visitingText) &&
      await t.p.locator('#visiting-dropin a[href="#new-player"]').isVisible(),
    "opening the visiting player panel explains drop-in, the two-day USA Water Polo trial, and links to #new-player",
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
      /choose "Create an account" first\. Otherwise, use "Forgot password\?"/,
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
    await t.p.locator("#p-p-open").getByText("$15").first()
      .isVisible(),
    "a row shows the database's price before tapping",
  );
  ok(
    await t.p.locator("#p-p-later").getByText(/^Opens in/).isVisible(),
    "practice outside the 2-week window shows when sign-up opens",
  );
  ok(
    !(await t.p.locator("#app .tile").count()) && await t.p.locator("#p-p-open").getByText("Sign up", { exact: true })
      .isVisible() &&
      await t.p.locator("#p-p-open a").getAttribute("href") ===
        "#practice-p-open",
    "each practice is one row, which opens its page",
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
        /If you already have an account, you won't get this email/.test(await sent.innerText()) &&
        await again.isDisabled() && !(await t.p.getByRole("button", { name: "Create account", exact: true }).count()),
      "sign-up: the form gives way to where the email went, what to do if it's missing, and no second try for a minute",
    );
    await t.p.clock.fastForward(61000);
    await again.click();
    await t.p.getByText("Sent again. Open the newest email.").waitFor();
    ok(
      await becomes(async () =>
        await again.isDisabled() &&
        (await t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "resend"))).map((c) => c.for + c.email)
            .join() === "signuppat@example.test"
      ),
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
    await t.p.getByRole("heading", { name: "Sign-in", exact: true }).waitFor();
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
    t = await page(browser, base, fixtures({ slowReads: 700 }), "#practice-p-open", "", async (p) => {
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
    const pool = t.p.locator("#app .loads");
    const breathing = () => shapes.evaluate((el) => el.getAnimations().length), still = motion === "reduce";
    await shapes.waitFor();
    ok(
      await shapes.locator("i").count() === 2 && /Loading the schedule/.test(await pool.locator(".sr").textContent()) &&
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

  // 1b4. The season is the slowest thing the practice page asks for. The player's spots and prices don't wait for it. Under
  // the pool, the line changes, and a redraw keeps the same pool. The practices saved on this phone show meanwhile.
  t = await page(
    browser,
    base,
    fixtures({ holdRpc: "my_season" }),
    "#practice-p-open",
    "",
    (p) =>
      p.addInitScript(() => {
        const start = Date.now() + 864e5;
        localStorage.setItem(
          "tsunami.schedule",
          JSON.stringify({
            at: Date.now(),
            list: [{ id: "p-open", start, end: start + 72e5, title: "Saved practice", address: "", cancelled: false }],
          }),
        );
      }),
  );
  const pool = t.p.locator("#app > .loads");
  await t.p.locator("#preview-schedule").getByText("Saved practice").waitFor();
  ok(
    await pool.locator("img").isVisible() && await pool.locator(".loading").isHidden(),
    "while the practices load, the ones saved on this phone show under the pool in place of grey shapes",
  );
  const asked = () =>
    ["my_prices", "practice_card_summaries"].every((name) => t.calls.some((c) => c.name === name)) &&
    t.calls.some((c) => c.table === "signups");
  for (let i = 0; i < 40 && !asked(); i++) await t.p.waitForTimeout(50);
  ok(
    asked() && await pool.count() === 1,
    "a player's spots and prices are asked for without waiting for the season",
  );
  const first = await pool.locator("p").textContent();
  await pool.evaluate((el) => el.dataset.same = "yes");
  await t.p.evaluate(() => dispatchEvent(new Event("hashchange")));
  await t.p.waitForFunction((was) => document.querySelector("#app > .loads p")?.textContent !== was, first);
  ok(
    await pool.getAttribute("data-same") === "yes",
    "the line under the pool changes, and drawing the page again keeps the same pool",
  );
  await t.p.evaluate(() => window.__releaseRpc("my_season"));
  await t.p.locator("#p-p-open").waitFor();
  ok(!await pool.count(), "the pool goes once the practices are here");
  await done(t);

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
            display_name: "TeamUp booking",
            place: null,
            created_at: new Date().toISOString(),
          },
          {
            practice_id: "p-member",
            user_id: null,
            role: "goalie",
            status: "confirmed",
            display_name: "TeamUp booking",
            place: null,
            created_at: new Date().toISOString(),
          },
        ],
      },
    }),
  );
  await see(t.p, "p-open");
  const unlinked = t.p.locator("#p-p-open .roster").getByText("TeamUp booking").first();
  await unlinked.waitFor().catch(() => {});
  ok(
    await unlinked.isVisible() &&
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
    "#practice-p-open",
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
  t = await page(browser, base, pausedFx, "#practice-p-open");
  await t.p.locator("#paused-banner").getByText(
    "Bookings and payments are paused. We're moving from TeamUp. Back by 9 PM.",
  ).waitFor();
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Sign up for a field spot",
  }).click();
  await t.p.locator(".fault").getByText(/Bookings and payments are paused/)
    .waitFor();
  ok(
    !t.calls.some((c) => (c.type === "rpc" && c.name === "claim_spot") || c.type === "function"),
    "paused: players see the admin's note, and tapping Field claims nothing and opens no Checkout",
  );
  await done(t);

  // 20270107260000: while practice signups are in TeamUp, every practice and the Membership section open TeamUp.
  const TEAMUP = "https://goteamup.com/p/4721647-sf-tsunami-water-polo";
  const inTeamup = (signupsHere = []) => {
    const fx = fixtures();
    Object.assign(fx.tables.settings[0], { teamup_signups_at: new Date().toISOString(), teamup_url: TEAMUP });
    const spot = (practice, status, more) => ({
      id: "s-" + practice,
      practice_id: practice,
      user_id: ME,
      role: "field",
      status,
      created_at: new Date().toISOString(),
      amount_cents: 0,
      ...more,
    });
    fx.tables.signups = [
      spot("p-member", "confirmed", { paid_via: "teamup", from_teamup: true }),
      spot("p-free", "waitlist"),
    ];
    fx.signupsHere = signupsHere;
    return fx;
  };
  // On the list nothing offers to sign up or pay here: not a spot held before the change, nor a practice just over.
  const held = inTeamup(), DAY = 864e5;
  held.tables.practices = [...held.tables.practices, {
    ...held.tables.practices.find((p) => p.id === "p-open"),
    id: "p-over",
    starts_at: new Date(Date.now() - DAY).toISOString(),
    ends_at: new Date(Date.now() - DAY + 72e5).toISOString(),
    opens_at: new Date(Date.now() - 9 * DAY).toISOString(),
  }];
  held.tables.signups = [{
    ...held.tables.signups[0],
    id: "s-held",
    practice_id: "p-open",
    status: "pending",
    paid_via: "stripe",
    from_teamup: false,
    hold_expires_at: new Date(Date.now() + 36e5).toISOString(),
  }];
  t = await page(browser, base, held, "#practices");
  await t.p.locator("#p-p-open").waitFor();
  const heldRow = await t.p.locator("#p-p-open").innerText();
  await t.p.getByRole("button", { name: "Past", exact: true }).click();
  await t.p.locator("#p-p-over").waitFor();
  const overRow = await t.p.locator("#p-p-over").innerText();
  ok(
    !/\bPay\b|Claim/.test(heldRow) && !/Sign up$/m.test(overRow),
    "signups in TeamUp: no row on Schedule says to sign up or pay here (" + heldRow + " / " + overRow + ")",
  );
  await done(t);
  t = await page(browser, base, inTeamup(), "#practice-p-open");
  const openCard = t.p.locator("#p-p-open");
  const toTeamup = openCard.getByRole("link", { name: /^Sign up in TeamUp/ });
  await toTeamup.waitFor();
  ok(
    await toTeamup.getAttribute("href") === TEAMUP && await toTeamup.getAttribute("target") === "_blank" &&
      await openCard.getByRole("button", { name: /^Sign up for a/ }).count() === 0 &&
      await openCard.getByText(/\d going|needs goalies|\$15/).count() === 0,
    "signups in TeamUp: a practice opens TeamUp, with no spots to tap and no count that leaves people out",
  );
  await see(t.p, "p-member");
  ok(
    await t.p.locator("#p-p-member").getByRole("link", { name: /^Cancel in TeamUp/ }).getAttribute("href") === TEAMUP &&
      await t.p.locator("#p-p-member").getByRole("button", { name: "Cancel spot" }).count() === 0,
    "signups in TeamUp: a spot from TeamUp is canceled there",
  );
  await see(t.p, "p-free");
  ok(
    await t.p.locator("#p-p-free").getByText("It isn't moving right now.").isVisible() &&
      await t.p.locator("#p-p-free").getByRole("button", { name: "Leave waitlist" }).isVisible(),
    "signups in TeamUp: someone on a waitlist reads that it stopped, and can leave it",
  );
  await t.p.evaluate(() => location.hash = "#account");
  await t.p.locator("#teamup-plans").waitFor();
  ok(
    await t.p.locator("#membership").getByRole("button", { name: /^(Join|Renew)/ }).count() === 0 &&
      await t.p.locator("#my-code").count() === 0,
    "signups in TeamUp: the Membership section opens TeamUp and sells nothing here",
  );
  await done(t);

  // 20270107270000: while TeamUp is copied, the counts are real, and each practice opens its own page there.
  const copied = inTeamup();
  const there = (practice_id, role, more) => ({
    practice_id,
    role,
    url: TEAMUP + "/" + practice_id + "-" + role,
    is_full: false,
    waiting: 0,
    my_place: null,
    on_waitlist: false,
    ...more,
  });
  copied.tables.signups = copied.tables.signups.filter((s) => s.practice_id !== "p-free");
  copied.teamupCopied = [
    there("p-open", "field", { is_full: true, waiting: 2, spots: 20, taken: 20 }),
    there("p-open", "goalie"),
    there("p-member", "field"),
    there("p-free", "field", { is_full: true, waiting: 4, my_place: 3, on_waitlist: true }),
  ];
  t = await page(browser, base, copied, "#practice-p-open");
  const copiedCard = t.p.locator("#p-p-open");
  const fieldLink = copiedCard.getByRole("link", { name: /^Join the waitlist in TeamUp/ });
  await fieldLink.waitFor();
  ok(
    await fieldLink.getAttribute("href") === TEAMUP + "/p-open-field" &&
      await copiedCard.getByRole("link", { name: /^Goalie spot/ }).getAttribute("href") === TEAMUP + "/p-open-goalie" &&
      await copiedCard.locator(".tiles").getByText("20/20").isVisible() &&
      await copiedCard.locator(".tiles").getByText("2 waiting").isVisible() &&
      await copiedCard.getByText("Signups are in TeamUp").count() === 0 &&
      await copiedCard.getByRole("button", { name: /^Sign up for a|Join the/ }).count() === 0,
    "copied from TeamUp: a practice shows its counts with TeamUp's limits and waitlist, and opens its own page in TeamUp for field and goalie",
  );
  await see(t.p, "p-free");
  ok(
    await t.p.getByText("You're number 3 on TeamUp's waitlist").isVisible(),
    "copied from TeamUp: a player sees their place on TeamUp's waitlist",
  );
  await see(t.p, "p-member");
  ok(
    await t.p.locator("#p-p-member").getByRole("link", {
          name: /^Cancel in TeamUp/,
        }).getAttribute("href") ===
        TEAMUP + "/p-member-field" &&
      await t.p.getByRole("button", { name: /^Switch to/ }).count() === 0,
    "copied from TeamUp: a player cancels on that practice's page",
  );
  await done(t);

  // 20270107390000: with TeamUp behind it, they tap a spot here, and it's theirs once TeamUp says yes.
  const behind = (answer) => {
    const fx = inTeamup();
    fx.tables.signups = fx.tables.signups.filter((s) => s.practice_id === "p-member");
    fx.teamupMode = "behind";
    fx.teamupCopied = [
      there("p-open", "field"),
      there("p-open", "goalie", { is_full: true }),
      there("p-member", "field"),
    ];
    fx.functions = { "teamup-signup": answer };
    return fx;
  };
  t = await page(browser, base, behind({ go: TEAMUP + "/p-open-field", why: "pay" }), "#practice-p-open");
  const tapSpot = t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a field spot/ });
  await tapSpot.click();
  await t.p.getByRole("dialog").getByText("Pay for this one in TeamUp").waitFor();
  ok(
    await t.p.getByRole("dialog").getByRole("button", { name: "Open TeamUp" }).isVisible() &&
      await t.p.getByText("You're in.").count() === 0 &&
      t.calls.some((c) => c.name === "teamup-signup" && c.body.practice_id === "p-open" && c.body.role === "field"),
    "TeamUp behind: someone with nothing that covers it is sent to pay in TeamUp, and isn't told they're in",
  );
  await done(t);
  t = await page(browser, base, behind({ ok: true, signup_id: "s-new" }), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a field spot/ }).click();
  await t.p.getByText("You're in.", { exact: true }).first().waitFor();
  ok(!t.calls.some((c) => c.name === "claim_spot"), "TeamUp behind: a yes from TeamUp says they're in");
  await done(t);

  // No clear answer: the page says so, and doesn't offer another try until it has caught up.
  t = await page(browser, base, behind({ go: TEAMUP, why: "unsure" }), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a field spot/ }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Not now" }).click();
  await t.p.locator("#p-p-open").getByText(/may or may not be saved/).waitFor();
  ok(
    await t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a/ }).count() === 0 &&
      await t.p.locator("#p-p-open").getByRole("link", { name: /^Open TeamUp/ }).isVisible(),
    "TeamUp behind: after no clear answer, the page says so and opens TeamUp",
  );
  await done(t);

  // The phone never hears back, or the server breaks: it may have gone through, so the page says that too.
  for (const [lost, what] of [[true, "no answer at all"], [false, "an error from the server"]]) {
    t = await page(browser, base, behind({ ok: true, signup_id: "s-new" }), "#practice-p-open");
    await t.p.evaluate((gone) => {
      const answer = gone ? { lost: true } : { status: 500, body: { error: "Something went wrong.", unsure: true } };
      window.__FIXTURES.functions["teamup-signup"] = answer;
    }, lost);
    await t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a field spot/ }).click();
    await t.p.locator("#p-p-open").getByText(/may or may not be saved/).waitFor();
    ok(
      await t.p.locator("#p-p-open").getByRole("button", { name: /^Sign up for a/ }).count() === 0,
      "TeamUp behind: after " + what + ", the page doesn't offer the spot again",
    );
    await t.p.evaluate(() => location.hash = "#practices");
    await t.p.locator("#p-p-open").getByText("Checking", { exact: true }).waitFor();
    ok(
      await t.p.locator("#p-p-open").getByText("Sign up", { exact: true }).count() === 0,
      "TeamUp behind: ...and Schedule says it's checking",
    );
    await done(t);
  }

  // What stops them says why, and has a way on: a position TeamUp has no class for, a waitlist, a pause, missing prices.
  const shown = async (change) => {
    const fx = behind({ ok: true, signup_id: "s-new" });
    change(fx);
    const at = await page(browser, base, fx, "#practice-p-open"), card = at.p.locator("#p-p-open");
    await card.locator(".pill").waitFor();
    const found = {
      text: await card.innerText(),
      first: await card.getByRole("button", { name: "Hold your first spot" }).count(),
      taps: await card.getByRole("button", { name: /^Sign up for a/ }).count(),
      links: await card.getByRole("link", { name: /TeamUp|waitlist/ }).count(),
    };
    await done(at);
    return found;
  };
  const noGoalie = await shown((fx) => fx.teamupCopied = [there("p-open", "field", { spots: 20, taken: 3 })]);
  const waiting = await shown((fx) =>
    fx.teamupCopied = [there("p-open", "field", { spots: 20, taken: 19, waiting: 3 }), there("p-open", "goalie")]
  );
  const paused = await shown((fx) => fx.tables.settings[0].bookings_paused_at = new Date().toISOString());
  const newcomer = await shown((fx) => {
    fx.prices = {
      ...fx.prices,
      "p-open": {
        via: "stripe",
        amount: 1500,
        problem: "Add your name, phone number and an emergency contact to hold your first spot.",
      },
    };
  });
  const newcomerFull = await shown((fx) => {
    fx.prices = {
      ...fx.prices,
      "p-open": { via: "stripe", amount: 1500, problem: "Add your name to hold your first spot." },
    };
    fx.teamupCopied = [there("p-open", "field", { is_full: true })];
  });
  ok(newcomerFull.first === 0, "TeamUp behind: a full practice doesn't offer a new player the form");
  ok(
    noGoalie.taps === 1 && !/Goalies/.test(noGoalie.text),
    "TeamUp behind: no goalie spot is offered or counted when TeamUp has no goalie class",
  );
  ok(
    waiting.taps === 1 && waiting.links === 1 && /3 waiting/.test(waiting.text),
    "TeamUp behind: an open spot with people waiting in TeamUp goes to them " + JSON.stringify(waiting),
  );
  ok(
    paused.taps === 0 && paused.links > 0 && /paused/.test(paused.text),
    "TeamUp behind: a pause offers no spot to tap " + JSON.stringify(paused),
  );
  ok(
    newcomer.taps === 0 && newcomer.first === 1,
    "TeamUp behind: a new player can fill in what holds their first spot " + JSON.stringify(newcomer),
  );
  t = await page(browser, base, behind({ ok: true, signup_id: "s-p-member", late: true }), "#practice-p-member");
  await t.p.locator("#p-p-member").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByRole("dialog").getByText(/counts this as a late cancel/).waitFor();
  await t.p.getByRole("dialog").getByText(/contact the board about a refund/).waitFor();
  const looked = t.calls.filter((c) => c.name === "teamup-signup");
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByText("Spot canceled.").waitFor();
  const gone = t.calls.filter((c) => c.name === "teamup-signup");
  ok(
    looked.length === 1 && looked[0].body.look === true && gone.length === 2 && !gone[1].body.look &&
      gone[1].body.late === true &&
      !t.calls.some((c) => c.name === "cancel-signup"),
    "TeamUp behind: canceling says it's late before they decide, then cancels in TeamUp",
  );
  await t.p.evaluate(() => window.__FIXTURES.functions["teamup-signup"].unsaved = true);
  await t.p.locator("#p-p-member").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByText("Canceled in TeamUp. This page catches up in a few minutes.").waitFor();
  ok(true, "TeamUp behind: canceled there but not saved here says so");
  await done(t);

  // No clear answer to a cancel, and a second try while that is still open: the page keeps saying so.
  t = await page(browser, base, behind({ ok: true, signup_id: "s-p-member", late: false }), "#practice-p-member");
  for (
    const answer of [
      { status: 500, body: { error: "Something went wrong.", unsure: true } },
      { status: 400, body: { error: "We're still waiting for TeamUp about this one. Give it a minute." } },
    ]
  ) {
    await t.p.evaluate(() =>
      window.__FIXTURES.functions["teamup-signup"] = { ok: true, signup_id: "s-p-member", late: false }
    );
    await t.p.locator("#p-p-member").getByRole("button", { name: "Cancel spot" }).click();
    await t.p.getByRole("dialog").getByText(/This isn't a late cancel/).waitFor();
    await t.p.evaluate((x) => window.__FIXTURES.functions["teamup-signup"] = x, answer);
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
    await t.p.getByText(answer.body.error).waitFor();
  }
  await t.p.evaluate(() => location.hash = "#practices");
  await t.p.evaluate(() => location.hash = "#practice-p-member");
  await t.p.locator("#p-p-member").getByText(/TeamUp didn't answer when you canceled/).waitFor();
  ok(true, "TeamUp behind: after an unclear cancel, a second try that has to wait doesn't hide that");
  await done(t);

  // It turned late while they were deciding, so they're asked once more.
  t = await page(browser, base, behind({ ok: true, signup_id: "s-p-member", late: false }), "#practice-p-member");
  await t.p.locator("#p-p-member").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByRole("dialog").getByText(/This isn't a late cancel/).waitFor();
  await t.p.evaluate(() =>
    window.__FIXTURES.functions["teamup-signup"] = { ok: true, signup_id: "s-p-member", late: true, stopped: true }
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByRole("dialog").getByText("It's a late cancel now").waitFor();
  ok(
    await t.p.getByText("Spot canceled.").count() === 0,
    "TeamUp behind: a cancel that turned late isn't made until they agree to it",
  );
  await done(t);

  // Every practice says why nothing can be tapped, and has a way on.
  const stuck = behind({ ok: true, signup_id: "s-new" });
  stuck.teamupCopied = [
    there("p-open", "field", { spots: 20, taken: 3 }),
    there("p-open", "goalie", { spots: 2, taken: 0 }),
    there("p-member", "field"),
  ];
  Object.assign(stuck.tables.practices.find((x) => x.id === "p-open"), { field_cap: 3, goalie_cap: 0 });
  t = await page(browser, base, stuck, "#practice-p-open");
  const fullCard = t.p.locator("#p-p-open"), lostCard = t.p.locator("#p-p-free");
  await fullCard.getByText("This one is full. Check back in case a spot opens.").waitFor();
  ok(
    await fullCard.getByRole("button", { name: /^Sign up for a/ }).count() === 0 &&
      await fullCard.getByRole("link", { name: /TeamUp|waitlist/ }).count() === 0,
    "TeamUp behind: full only here doesn't send them to TeamUp",
  );
  await see(t.p, "p-free");
  ok(
    await lostCard.getByText(/We can't find this one in TeamUp/).isVisible() &&
      await lostCard.getByRole("link", { name: /^Open TeamUp/ }).getAttribute("href") === TEAMUP,
    "TeamUp behind: one TeamUp's list leaves out opens its page",
  );
  await t.p.evaluate(() => location.hash = "#practices");
  await t.p.locator("#p-p-open").getByText("Full", { exact: true }).waitFor();
  ok(
    await t.p.locator("#p-p-open").getByText("Waitlist").count() === 0,
    "TeamUp behind: Schedule offers no waitlist for one that's full only here",
  );
  await done(t);

  t = await page(browser, base, inTeamup([ME]), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", { name: "Sign up for a field spot" }).waitFor();
  await see(t.p, "p-member");
  ok(
    await t.p.getByText("Sign up in TeamUp").count() === 0 &&
      await t.p.locator("#p-p-member").getByRole("link", { name: /^Cancel in TeamUp/ }).isVisible(),
    "signups in TeamUp: a player an admin named books here, and still cancels a TeamUp spot in TeamUp",
  );
  await done(t);

  const at = (iso) => (p) => p.clock.setFixedTime(new Date(iso));
  const accent = (p) =>
    p.locator("header.top").evaluate((header) => {
      const style = getComputedStyle(header);
      return {
        image: style.backgroundImage,
        size: style.backgroundSize,
        background: style.backgroundColor,
        title: getComputedStyle(header.querySelector(".brand")).color,
      };
    });
  let ordinary;
  for (
    const [time, june, name] of [
      ["2027-06-01T06:59:59Z", false, "Pride accent starts at midnight Pacific"],
      ["2027-06-01T07:00:00Z", true, "Pride accent is a thin stripe on Practices in June"],
      ["2027-07-01T06:59:59Z", true, "Pride accent stays through June 30 Pacific time"],
      ["2027-07-01T07:00:00Z", false, "Pride accent ends at midnight Pacific on July 1"],
    ]
  ) {
    t = await page(browser, base, fixtures(), "#practices", "", at(time));
    await t.p.getByRole("group", { name: "Show" }).waitFor();
    const header = await accent(t.p);
    ordinary ??= header;
    ok(
      june
        ? header.image.includes("linear-gradient") && header.size === "100% 2px" &&
          header.background === ordinary.background && header.title === ordinary.title
        : header.image === "none",
      name,
    );
    await done(t);
  }

  t = await page(browser, base, coachFixtures(), "#training", "", at("2027-06-15T18:00:00Z"));
  await t.p.locator("#training-hub").waitFor();
  ok((await accent(t.p)).image.includes("linear-gradient"), "Pride accent also shows on Training in June");
  await done(t);
  for (
    const [hash, ready] of [
      ["#coach/payments", ".page-title"],
      ["#coach/reports", ".page-title"],
      ["#account", "#your-data"],
      ["#safety", "#safety"],
    ]
  ) {
    t = await page(browser, base, coachFixtures(), hash, "", at("2027-06-15T18:00:00Z"));
    await t.p.locator(ready).waitFor();
    ok((await accent(t.p)).image === "none", "Pride accent is absent on " + hash + " in June");
    await done(t);
  }
}
module.exports = { testSchedule };
