// What a brand-new account can book (20261229220000): what the player reads, the choice in Setup, and clearing someone on
// the Members tab. The rule itself is tested in tests/db_test.sql.
const { OTHER } = require("./fixtures.cjs");
const { openRow } = require("./harness.cjs");
const { ALEX } = require("./safety.cjs");
const { openSetup } = require("./harness.cjs");

async function testNewAccounts(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const held =
    "New accounts start with Saturday practices. Ask the board to clear yours for other days.";
  let t = await page(
    browser,
    base,
    fixtures({
      prices: { "p-open": { via: "stripe", amount: 1500, problem: held } },
    }),
    "#practices",
  );
  const card = t.p.locator("#p-p-open");
  await card.getByText(held).waitFor();
  ok(
    await card.getByRole("button", { name: /^(Field|Goalie)/ }).count() === 0,
    "new accounts: on a day they can't book yet, the card says why and what to do, with nothing to tap",
  );
  await done(t);

  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Players");
  const panel = t.p.locator("#new-accounts");
  await panel.getByLabel("Any practice").waitFor();
  ok(
    await panel.getByLabel("Any practice").isChecked(),
    "setup: new accounts start with any practice",
  );
  await panel.getByLabel("Saturdays only, until cleared").check();
  await panel.getByRole("button", { name: "Save new account setting" })
    .click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() =>
      window.__FIXTURES.tables.settings[0].new_account_booking
    ) === "saturdays",
    "setup: an admin limits new accounts to Saturdays",
  );
  await done(t);

  const fx = coachFixtures({
    members: [ALEX],
    toClear: [{
      user_id: OTHER,
      name: "Alex Park",
      joined: "2027-01-04",
      came: 1,
    }],
    memberStanding: {
      comp_reason: null,
      dropins: null,
      booking: { rule: "saturdays", why: null, set: null },
    },
  });
  fx.tables.settings[0].new_account_booking = "saturdays";
  t = await page(browser, base, fx, "#coach/members");
  const waiting = t.p.locator("#to-clear");
  await waiting.getByText("Joined Jan 4, 2027 · Came to 1 practice").waitFor();
  ok(
    true,
    "members: an admin sees who is waiting to be cleared and how often they came",
  );
  // The page is drawn again while the next answer is still on its way.
  const kept = await t.p.evaluate(async () => {
    window.__FIXTURES.holdRpc = "coach_accounts_to_clear";
    const old = document.getElementById("to-clear");
    document.dispatchEvent(new Event("visibilitychange"));
    while (old.isConnected) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r))
    );
    const shown = !!document.querySelector("#to-clear .li");
    window.__FIXTURES.holdRpc = null;
    return shown;
  });
  ok(
    kept,
    "members: drawing the page again keeps the accounts to clear, so nothing under them moves",
  );
  await waiting.getByRole("button", { name: "Clear Alex Park" }).click();
  await waiting.getByText("Nobody is waiting. New accounts show here.")
    .waitFor();
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Sign-up access");
  await t.p.getByText("Not cleared: Saturdays only.").waitFor();
  await t.p.getByLabel("Cleared to book any practice").selectOption("No");
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const cleared = (await t.p.evaluate(() => window.__FIXTURES.log)).filter((
    [k],
  ) => k === "cleared").map(([, a]) => a.p_cleared);
  ok(
    cleared.join() === "true,false",
    "members: an admin clears someone from the list, or holds them back on their page",
  );
  await done(t);
}

module.exports = { testNewAccounts };
