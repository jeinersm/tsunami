// The roster, and USA Water Polo status for players and coaches.
// Called by smoke.cjs.
const { done, ok, openCoach, openRow, page, widerThanScreen, see } = require("../harness.cjs");
const { fixtures, OTHER, signup } = require("../fixtures.cjs");
const { checkinFx, coachFixtures, coachOnly, member } = require("../staff-fixtures.cjs");

async function testUsaWaterPoloStatus({ browser, base }) {
  let t;
  const warning =
    "Your USA Water Polo membership expires before this practice. Renew it before then so you're covered.";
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
  t = await page(browser, base, rfx, "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Club tools",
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
  await t.p.setViewportSize({ width: 320, height: 640 });
  ok(
    !(await widerThanScreen(t.p)),
    "booking screen: the pointer fits a 320-pixel phone",
  );
  await see(t.p, "p-open");
  ok(
    await t.p.locator("#p-p-open").getByRole("button", { name: "Sign up for a field spot" }).isEnabled(),
    "booking screen: the pointer never blocks signing up",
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
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").getByText(statusWarning).waitFor();
  ok(
    !(await t.p.locator("#p-p-open").getByText("Update your expiration date")
      .count()),
    "practice card: the status warning has no expiry-date link",
  );
  ok(
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Sign up for a field spot",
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
    "#practice-p-open",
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
  t = await page(browser, base, sfx, "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Club tools",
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
  t = await page(browser, base, unpaidFx, "#practice-p-done");
  await t.p.locator("#p-p-done").getByRole("button", {
    name: "Roster and attendance",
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
  t = await page(browser, base, sfx, "#coach/practices");
  await openCoach(t.p, "Members");
  await t.p.locator("#memberlist").getByText("Blair Chen").waitFor();
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "USA Water Polo and agreements");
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
  await openRow(t.p, "USA Water Polo and agreements");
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
  await openRow(t.p, "USA Water Polo and agreements");
  ok(
    (await t.p.getByRole("dialog").innerText()).includes(
      "USA Water Polo: three memberships, waiting for the player to choose",
    ),
    "Members: a question with three memberships says three on the member page",
  );
  await t.p.keyboard.press("Escape");
  await t.p.getByRole("button", { name: "All", exact: true }).click();
  await t.p.locator("#memberlist").getByText("Blair Chen").click();
  await openRow(t.p, "USA Water Polo and agreements");
  ok(
    !(await t.p.getByRole("dialog").innerText()).includes(
      "waiting for the player to choose",
    ),
    "Members: no question line for a player with nothing to choose",
  );
  await done(t);
}
module.exports = { testUsaWaterPoloStatus };
