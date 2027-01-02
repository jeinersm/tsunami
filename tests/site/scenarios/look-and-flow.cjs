// The way in to each part of the app: practices as rows, a new player's first screen, Team, Training's groups, the
// Account page's list, and the row that opens Club tools. The other scenarios open the rows by themselves (harness.cjs).
const { done, ok, page } = require("../harness.cjs");
const { fixtures, ME } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testLookAndFlow({ browser, base }) {
  // A practice is a row until it's tapped, and closes again.
  let t = await page(browser, base, fixtures({ asRows: true }));
  let row = t.p.locator("#p-p-open");
  await row.waitFor();
  ok(
    await row.getByText("Book", { exact: true }).isVisible() &&
      !await row.getByRole("button", { name: /Reserve a field spot/ }).count(),
    "rows: a practice shows as one row with Book on it",
  );
  await row.locator("> button").focus();
  await t.p.keyboard.press("Enter");
  await row.getByRole("button", { name: /Reserve a field spot/ }).waitFor();
  ok(
    await t.p.evaluate(() => document.activeElement.getAttribute("aria-expanded") === "true"),
    "rows: opening one shows the full card, and the keyboard stays on the button that closes it",
  );
  await t.p.keyboard.press("Enter");
  await row.getByText("Book", { exact: true }).waitFor();
  ok(true, "rows: the same button closes it");
  await done(t);

  // The next practice someone booked stays a card, with the rest a tap away.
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
  t = await page(browser, base, booked);
  const next = t.p.locator("#p-p-open.next-card");
  await next.waitFor();
  ok(
    await t.p.getByText("Your next practice").isVisible(),
    "rows: the next practice they booked is a card of its own",
  );
  await next.getByRole("button", { name: /^See everything/ }).click();
  row = t.p.locator("#p-p-open");
  await row.getByRole("button", { name: "Cancel spot" }).waitFor();
  ok(true, "rows: See everything opens the full card, where they can cancel");
  await done(t);

  // A link to a practice opens its card.
  t = await page(browser, base, fixtures({ asRows: true }), "#practice-p-open");
  row = t.p.locator("#p-p-open");
  await row.getByRole("button", { name: /Reserve a field spot/ }).waitFor();
  ok(true, "rows: a link to a practice opens its full card");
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
        top("#app article") < top("#first-run");
    }) && await t.p.locator("#app article").count() <= 3,
    "new player: the first practices are near the top, above the checklist",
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

  // Five sections fit on the smallest phone for an admin.
  t = await page(browser, base, coachFixtures(), "#coach/members");
  await t.p.setViewportSize({ width: 320, height: 640 });
  const pick = t.p.getByRole("navigation", { name: "Club tools" });
  await pick.waitFor();
  ok(
    await t.p.locator(".primary-nav a").evaluateAll((links) =>
      links.length === 5 && new Set(links.map((a) => a.getBoundingClientRect().top)).size === 1 &&
      links.every((a) => a.scrollWidth <= a.clientWidth + 1)
    ),
    "bar: all five sections fit on one line at 320 pixels",
  );
  ok(
    !await pick.getByRole("link", { name: "Payments" }).isVisible(),
    "club tools: inner screens start with one row",
  );
  await pick.locator("summary").click();
  await pick.getByRole("link", { name: "Payments", exact: true }).click();
  await pick.getByText("Club tools: Payments").waitFor();
  ok(
    true,
    "club tools: the row opens the list of sections and names the one that's open",
  );
  await done(t);

  // The Account page is a list. A row opens in place, and a link to a section opens its row.
  t = await page(browser, base, fixtures({ asRows: true }), "#account");
  const membership = t.p.locator("#membership");
  await membership.waitFor({ state: "attached" });
  ok(!await membership.isVisible(), "account: sections start closed");
  await t.p.locator("summary", { hasText: "Membership" }).first().click();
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
