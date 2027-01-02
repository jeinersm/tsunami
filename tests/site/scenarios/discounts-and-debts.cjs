// Discount codes, adding someone after a session, and paying what is owed.
// Called by smoke.cjs.
const { becomes, done, ok, openSetup, page, see } = require("../harness.cjs");
const { fixtures, HOUR, ME, OTHER, PAYMENT, practice, signup } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testDiscountsAndDebts({ browser, base }) {
  let t;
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
    "#practice-p-open",
  );
  ok(
    await becomes(async () =>
      await t.p.locator("#p-p-open").getByText("$7.50 with BOARD · pay now")
        .first().isVisible()
    ),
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
  await openSetup(t.p, "Memberships");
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
    await see(tp, "p-past");
    await tp.locator("#p-p-past").getByRole("button", {
      name: "Club tools",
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
  t = await page(browser, base, pastCoach(), "#practice-p-open");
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
    "Club tools scopes medical details to the opened roster and searches for walk-ins separately",
  );
  await done(t);
  t = await page(browser, base, pastCoach({}, false), "#practice-p-past");
  await t.p.locator("#p-p-past").getByRole("button", {
    name: "Club tools",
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
      await t.p.getByText("(they haven't agreed to card charges yet)").isVisible(),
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
    "#practice-p-past",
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
    "#practice-p-past",
  );
  await t.p.locator("#p-p-past").getByRole("button", {
    name: "Club tools",
  }).click();
  const orow = t.p.locator("#p-p-past .mrow").filter({
    hasText: "Alex Park",
  });
  ok(
    await becomes(async () =>
      await orow.locator(".chip").getByText("Owes $15").isVisible() &&
      await orow.getByRole("button", { name: "Charge card" }).isVisible() &&
      await orow.getByRole("button", { name: "Mark paid" }).count() === 1 &&
      await orow.getByRole("button", { name: "Remove" }).isVisible()
    ),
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
  // The card for a practice someone was added to and hasn't paid for.
  const added = fixtures({ owed: [{ signup_id: "s-added", amount: 1500, label: "MLK Pool" }] });
  added.tables.practices.push(
    practice("p-added", 0, {
      starts_at: new Date(Date.now() - HOUR / 2).toISOString(),
      ends_at: new Date(Date.now() + HOUR).toISOString(),
    }),
  );
  added.tables.signups.push(
    signup("s-added", "p-added", {
      status: "confirmed",
      hold_expires_at: null,
      paid_via: null,
      amount_cents: 1500,
      owed_since: new Date(Date.now() - HOUR / 4).toISOString(),
    }),
  );
  t = await page(browser, base, added, "#practice-p-added");
  const addedCard = t.p.locator("#p-p-added");
  await addedCard.getByText("You owe $15").waitFor();
  ok(
    await addedCard.getByRole("button", { name: "Pay $15" }).isVisible() &&
      await addedCard.getByText("Free practice").count() === 0 &&
      await addedCard.getByRole("button", { name: "Cancel spot" }).count() === 0,
    "a practice someone owes for says so on its card, with Pay and no Cancel spot",
  );
  await done(t);

  t = await page(browser, base, fixtures({ owed: OWED }));
  await t.p.locator(".need.owed").getByText("You owe $15.").waitFor();
  ok(
    /You were added to Martin Luther King Jr\. Pool, Friday Dec 11\./.test(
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
    "#practices",
  );
  const oc = t.p.locator("#p-p-open");
  await t.p.locator(".need.owed").waitFor();
  ok(
    /You were added to Martin Luther King Jr\. Pool, Friday Dec 11\. Pay it to sign up for more\./
      .test(
        await t.p.locator(".need.owed").innerText(),
      ),
    "the owed banner says paying lets them sign up again",
  );
  await see(t.p, "p-open");
  await oc.getByText(OWES).waitFor();
  ok(
    !(await oc.getByRole("button", { name: /Sign up for a (field|goalie) spot/ })
      .count()),
    "someone who owes can't tap Field or Goalies, and the practice says why",
  );
  await see(t.p, "p-member");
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
  await see(t.p, "p-open");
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
    "#practice-p-open",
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
    const seen = await t.p.locator("#app article.row-card").first().evaluate((el) => {
      document.querySelector("#test-notice")?.remove();
      const { bottom } = el.getBoundingClientRect();
      return {
        name: Math.round(el.querySelector("b").getBoundingClientRect().top),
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
    "#practices",
  );
  const hb = t.p.locator(".need.held");
  await hb.getByText(
    "A spot opened. Pay what you owe first, then pay for it.",
  ).waitFor();
  await see(t.p, "p-open");
  const hcard = await t.p.locator("#p-p-open").innerText();
  ok(
    /Pay what you owe first/.test(hcard) &&
      /Pay what you owe, then pay for it before then\./.test(hcard),
    "a spot held for someone who owes says to pay what they owe first",
  );
  ok(
    !(await t.p.locator("#p-p-open").getByRole("button", {
      name: "Claim spot",
    }).count()),
    "...with no Claim spot or code button",
  );
  await t.p.getByRole("link", { name: "← Schedule" }).click();
  await hb.waitFor();
  ok(
    !(await hb.getByRole("button", { name: /Claim spot|Have a code\?/ }).count()),
    "...on the schedule too",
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
  // The payment agreement: asked before the next booking, never a charge without it, and it can be taken back.
  const joining = fixtures();
  joining.tables.current_agreements.splice(1, 0, PAYMENT);
  t = await page(browser, base, joining, "#practices");
  await t.p.getByText("Agree to the Payment agreement").first().waitFor();
  ok(true, "payment agreement: a player who hasn't agreed is asked on Practices");
  await t.p.evaluate(() => (location.hash = "#account"));
  const agreements = t.p.locator("#agreements"), cc = t.p.locator("#card-charges");
  const agree = agreements.getByRole("button", { name: "I agree: Payment agreement" });
  await agree.waitFor();
  ok(
    await agree.isDisabled() && !(await cc.count()) &&
      /If I come without signing up, Tsunami can charge what I owe to my saved card\./.test(
        await agreements.innerText(),
      ),
    "payment agreement: the words are on the page, and nothing is agreed until the box is checked",
  );
  await agreements.getByLabel(/^I'll sign up and pay/).check();
  await agree.click();
  await cc.getByText(/you agreed that if you come to a practice or event without signing up/).waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.checked)).join() === "1",
    "payment agreement: once agreed, the Account page says so with the date",
  );
  await cc.getByRole("button", { name: "Take back my agreement" }).click();
  await t.p.getByRole("button", { name: "Take it back" }).click();
  await agree.waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "card_ok" && a.p_ok === false) &&
      !(await cc.count()),
    "payment agreement: a player can take it back, and is asked to agree again",
  );
  await done(t);
  // Current players can choose for now, so nothing on Practices asks them.
  const current = fixtures({ paymentRequired: false });
  current.tables.current_agreements.splice(1, 0, PAYMENT);
  t = await page(browser, base, current, "#account");
  await t.p.locator("#agreements").getByText("Payment agreement (optional) · version 1").waitFor();
  await t.p.evaluate(() => (location.hash = "#practices"));
  await t.p.locator(".practice, .card").first().waitFor();
  ok(
    !(await t.p.getByText("Agree to the Payment agreement").count()),
    "payment agreement: optional for a current player, and Practices doesn't ask for it",
  );
  await done(t);
  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Players");
  await t.p.locator("#s_pay_from").fill("2027-06-01");
  await t.p.getByRole("button", { name: "Save payment agreement day" }).click();
  await t.p.getByText("Saved.").first().waitFor();
  ok(
    await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].payment_agreement_all_from) === "2027-06-01",
    "payment agreement: an admin sets the day current players must accept it",
  );
  await done(t);
}
module.exports = { testDiscountsAndDebts };
