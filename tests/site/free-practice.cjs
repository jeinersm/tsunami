// A free practice for people coming back (20270104020000): the card, and who qualifies, in Setup. The rules are tested in
// tests/db/free_practice_back.sql.
const { openSetup } = require("./harness.cjs");

async function testFreePractice(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  let t = await page(browser, base, fixtures({ comeback: "2026-03-14" }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#free-practice").count()) &&
      !t.calls.some((c) => c.name === "my_comeback_practice"),
    "free practice back: no card and no extra request while it is off",
  );
  await done(t);

  const fx = fixtures({ comeback: "2026-03-14" });
  fx.tables.settings[0].features = { comeback_practice: true };
  t = await page(browser, base, fx);
  const card = t.p.locator("#free-practice");
  await card.getByText("You last came on March 14, 2026.").waitFor();
  await card.getByRole("button", { name: "Add my free practice" }).click();
  await t.p.getByText("Added. It covers the next practice you sign up for.")
    .waitFor();
  await card.waitFor({ state: "detached" });
  ok(
    t.calls.filter((c) => c.name === "claim_comeback_practice").length === 1 &&
      !t.calls.some((c) =>
        ["my_welcome_back", "my_new_player_waitlist"].includes(c.name)
      ),
    "free practice back: a player adds it with one tap, and the card goes away",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({ comebackTotals: { given: 4, used: 3, value_cents: 4500 } }),
    "#coach/setup",
  );
  await openSetup(t.p, "Players");
  const panel = t.p.locator("#comeback-setup");
  await panel.getByText(
    "4 free practices given so far, 3 used ($45 at drop-in prices).",
  ).waitFor();
  ok(
    await panel.getByText(/^Off\. Turn it on under Features/).isVisible() &&
      await panel.locator("#c_comeback_months").inputValue() === "6",
    "setup: the free practice starts off, at six months, with what it has cost so far",
  );
  await panel.locator("#c_comeback_repeat").selectOption("each_break");
  await panel.locator("#c_comeback_months").fill("0");
  await panel.getByRole("button", { name: "Save who qualifies" }).click();
  await panel.getByText("Enter 1 to 60 months.").waitFor();
  await panel.locator("#c_comeback_months").fill("9");
  await panel.locator("#c_comeback_before").fill("3");
  await panel.getByRole("button", { name: "Save who qualifies" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const saved = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
  ok(
    saved.comeback_months === 9 && saved.comeback_min_practices === 3 &&
      saved.comeback_repeat === "each_break",
    "setup: an admin sets who qualifies, and a mistake doesn't lose the rest",
  );
  await done(t);
}

module.exports = { testFreePractice };
