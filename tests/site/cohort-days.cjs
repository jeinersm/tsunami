// Cohort days (20270104010000): what a player reads on the card, the choice in Setup, and marking practices. The rule
// itself is tested in tests/db/cohort_days.sql.
const { openSetup } = require("./harness.cjs");
const { practice } = require("./fixtures.cjs");

async function testCohortDays(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const HOUR = 36e5;
  const opens = new Date(Date.now() + 26 * HOUR).toISOString();
  const otters = () => practice("p-open", 4, { cohort: "C" });
  const player = (rule, price) => {
    const f = fixtures({
      tables: { practices: [otters()] },
      prices: { "p-open": { via: "stripe", amount: 1500, ...price } },
    });
    f.tables.settings[0].cohort_days = rule;
    return f;
  };
  const tags = (p) => p.locator("#p-p-open .tags .chip").allInnerTexts();

  let t = await page(browser, base, player("any", {}), "#practices");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: /Reserve a field spot/,
  }).waitFor();
  ok(
    (await tags(t.p)).join() === "Otters day",
    "cohort days, no limit: the card names the cohort and anyone can book",
  );
  await done(t);

  const only = "This practice is for Otters only. You're in Merthems.";
  t = await page(
    browser,
    base,
    player("only", { problem: only }),
    "#practices",
  );
  await t.p.locator("#p-p-open").getByText(only).waitFor();
  ok(
    (await tags(t.p)).join() === "Otters only" &&
      await t.p.locator("#p-p-open").getByRole("button", { name: /Reserve a/ })
          .count() === 0,
    "cohort days, only: the card says whose day it is, with nothing to tap",
  );
  await done(t);

  t = await page(
    browser,
    base,
    player("first", {
      problem: "Signups have not opened yet.",
      opens_at: opens,
    }),
    "#practices",
  );
  await t.p.locator("#p-p-open").getByText("Otters first").waitFor();
  ok(
    /Signups open to everyone /.test(
      await t.p.locator("#p-p-open").innerText(),
    ),
    "cohort days, first: everyone else sees when it opens to them",
  );
  await done(t);

  const { cancel_by: _by, note: _note, created_at: _at, ...pub } = otters();
  const row = {
    kind: "practice",
    name: null,
    fee_cents: 1500,
    field_taken: 3,
    goalie_taken: 1,
    waiting: 0,
    opens_at: opens,
    cohort_limit: "first",
  };
  t = await page(
    browser,
    base,
    fixtures({ session: null, publicSchedule: [{ ...pub, ...row }] }),
  );
  await t.p.locator("#schedule .card").waitFor();
  ok(
    /Otters first/.test(await t.p.locator("#schedule .card").innerText()),
    "cohort days: a visitor sees whose day it is",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({
      noCohort: { active: 31, names: ["Alex Park", "Blair Chen"] },
    }),
    "#coach/setup",
  );
  await openSetup(t.p, "Players");
  const panel = t.p.locator("#cohort-days");
  await panel.getByLabel(/^No limit/).waitFor();
  ok(
    await panel.getByLabel(/^No limit/).isChecked() &&
      !await panel.locator("#c_cohort_hours").isVisible(),
    "setup: cohort days start with no limit",
  );
  await panel.getByText(
    "2 of 31 active players have no cohort, so they can't sign up on a day for one cohort only.",
  )
    .waitFor();
  await panel.getByText("See who").click();
  ok(
    await panel.getByText("Alex Park, Blair Chen").isVisible(),
    "setup: an admin sees which active players have no cohort before limiting a day",
  );
  await panel.getByLabel("That cohort first, then everyone").check();
  await panel.locator("#c_cohort_hours").fill("");
  await panel.getByRole("button", { name: "Save cohort days" }).click();
  await panel.getByText("Enter 0 to 336 hours.").waitFor();
  await panel.locator("#c_cohort_hours").fill("72");
  await panel.getByRole("button", { name: "Save cohort days" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const saved = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
  ok(
    saved.cohort_days === "first" && saved.cohort_first_hours === 72,
    "setup: an admin lets a cohort sign up first, and says when everyone else can",
  );
  await panel.locator("#c_cohort").selectOption("Merthems");
  await panel.getByRole("button", { name: "Mark practices" }).click();
  await panel.getByText("Pick one or more weekdays.").waitFor();
  await panel.getByLabel("Tue").check();
  await panel.locator("#c_cohort_from").fill("2027-02-01");
  await panel.locator("#c_cohort_through").fill("2027-08-31");
  await panel.getByRole("button", { name: "Mark practices" }).click();
  await t.p.getByText(/^\d+ practices? changed\.$/).waitFor();
  const sent = t.calls.find((c) => c.name === "coach_set_cohort_days").values;
  ok(
    sent.p_cohort === "B" && sent.p_weekdays.join() === "2" &&
      sent.p_from === "2027-02-01" &&
      sent.p_through === "2027-08-31",
    "setup: an admin marks a season of Tuesdays for one cohort",
  );
  await done(t);
}

module.exports = { testCohortDays };
