// The way in to each part of the app: practices as rows, a new player's first screen, Team, Training's groups, the
// Account page's list, and the row that opens Club tools. The other scenarios open the rows by themselves (harness.cjs).
const { done, ok, page } = require("../harness.cjs");
const { fixtures, ME } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testLookAndFlow({ browser, base }) {
  // A practice is one row, which opens its page; the way back is to the same place in the list.
  let t = await page(browser, base, fixtures({ asRows: true }), "#practices");
  let row = t.p.locator("#p-p-open");
  await row.waitFor();
  ok(
    await row.getByText("Sign up", { exact: true }).isVisible() &&
      !await row.getByRole("button", { name: /Sign up for a field spot/ }).count(),
    "rows: a practice shows as one row with Sign up on it",
  );
  await t.p.setViewportSize({ width: 390, height: 420 });
  const last = t.p.locator("#p-p-free a");
  await last.scrollIntoViewIfNeeded();
  const before = await t.p.evaluate(() => scrollY);
  await last.focus();
  await t.p.keyboard.press("Enter");
  await t.p.locator(".practice-page#p-p-free").waitFor();
  ok(
    await t.p.getByRole("button", { name: /Sign up for a field spot/ }).isVisible() &&
      await t.p.evaluate(() => scrollY) < 50,
    "rows: opening one shows its page, from the top",
  );
  await t.p.getByRole("link", { name: "← Schedule" }).click();
  await row.waitFor();
  await t.p.waitForTimeout(200);
  const after = await t.p.evaluate(() => scrollY);
  ok(
    before > 50 && Math.abs(after - before) < 40,
    `rows: going back returns to the same place in the list (${before}, ${after})`,
  );
  await done(t);

  // The next practice someone signed up for stays a card, with the rest a tap away.
  const booked = fixtures({ asRows: true });
  booked.tables.signups = [{
    id: "s-next",
    practice_id: "p-open",
    user_id: booked.signInAs,
    role: "field",
    status: "confirmed",
    paid_via: "membership",
    created_at: new Date(Date.now() - 864e5).toISOString(),
  }];
  t = await page(browser, base, booked, "#practices");
  const next = t.p.locator("#p-p-open.next-card");
  await next.waitFor();
  ok(
    await t.p.getByText("Your next practice").isVisible() &&
      await t.p.locator("#p-p-open").count() === 1,
    "rows: the next practice they signed up for is a card of its own, and isn't listed twice",
  );
  await next.getByRole("link", { name: /^See everything/ }).click();
  row = t.p.locator("#p-p-open");
  await row.getByRole("button", { name: "Cancel spot" }).waitFor();
  ok(true, "rows: See everything opens its page, where they can cancel");
  await done(t);

  // Someone who has never booked sees practices first, then what they need to do.
  t = await page(
    browser,
    base,
    fixtures({
      asRows: true,
      tables: {
        profiles: [{
          ...fixtures().tables.profiles.find((x) => x.id === ME),
          profile_confirmed_at: null,
        }],
      },
    }),
  );
  await t.p.locator("#first-welcome").waitFor();
  ok(
    await t.p.evaluate(() => {
      const top = (sel) => document.querySelector(sel).getBoundingClientRect().top;
      const first = document.querySelector("#app article").getBoundingClientRect().bottom;
      return first < Math.min(innerHeight, top(".primary-nav") || innerHeight) &&
        !document.querySelector("#first-run").open;
    }),
    "new player: the first practices are on the first screen, under one closed line of things to do",
  );
  await t.p.getByRole("link", { name: /^New player guide/ })
    .click();
  await t.p.locator('#guide[data-open="new-player/"]').waitFor();
  await done(t);

  // Team gathers what was in the account menu.
  const team = fixtures({
    asRows: true,
    teamNews: [{
      id: "n1",
      title: "Rank your caps",
      body: "Soon.",
      expires_on: "2099-01-01",
    }],
  });
  t = await page(browser, base, team, "#practices");
  await t.p.locator(".primary-nav").getByRole("link", { name: "Team" }).click();
  await t.p.getByRole("heading", { name: /^Team/ }).waitFor();
  await t.p.getByRole("link", { name: /^Team news/ }).click();
  await t.p.locator("#team-news").waitFor();
  ok(
    await t.p.locator(".primary-nav a[aria-current=page]").innerText() ===
      "Team",
    "team: a page opened from Team keeps Team marked in the bar",
  );
  await t.p.getByRole("link", { name: "← Team" }).click();
  await t.p.getByRole("heading", { name: /^Team/ }).waitFor();
  ok(true, "team: and goes back to it");
  await done(t);

  // Four sections fit on the smallest phone for an admin.
  t = await page(browser, base, coachFixtures(), "#coach/members");
  await t.p.setViewportSize({ width: 320, height: 640 });
  await t.p.getByRole("link", { name: "← People" }).waitFor();
  ok(
    await t.p.locator(".primary-nav a").evaluateAll((links) =>
      links.length === 4 && new Set(links.map((a) => a.getBoundingClientRect().top)).size === 1 &&
      links.every((a) => a.scrollWidth <= a.clientWidth + 1)
    ),
    "bar: all four sections fit on one line at 320 pixels",
  );
  await t.p.getByRole("link", { name: "← People" }).click();
  await t.p.getByRole("link", { name: /^USA Water Polo/ }).waitFor();
  ok(
    true,
    "club: a page's link back goes to its group",
  );
  await done(t);

  // The Account page is a list. A row opens in place, and a link to a section opens its row.
  t = await page(browser, base, fixtures({ asRows: true }), "#account");
  const membership = t.p.locator("#membership");
  await membership.waitFor({ state: "attached" });
  ok(!await membership.isVisible(), "account: sections start closed");
  await t.p.locator("summary", { hasText: "membership" }).first().click();
  ok(await membership.isVisible(), "account: a tap opens the section in place");
  await done(t);
  t = await page(browser, base, fixtures({ asRows: true }), "#account/membership");
  await t.p.locator("#membership").waitFor();
  ok(true, "account: a message's link to a section opens it");
  await t.p.evaluate(() => location.hash = "#account/reminders");
  await t.p.locator("#reminders").waitFor();
  ok(true, "account: so does a second link while the page is open");
  await done(t);
}
module.exports = { testLookAndFlow };
