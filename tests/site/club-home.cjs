// Club's first page: what needs an admin comes first, each thing opens where it's dealt with, and the page never says
// "Nothing right now" about something it couldn't read.
async function testClubHome({ browser, base, page, done, ok, coachFixtures }) {
  const at = (/** @type {any} */ t) => t.p.evaluate(() => location.hash);
  let t = await page(
    browser,
    base,
    {
      ...coachFixtures(),
      cases: [
        { id: 1, kind: "help", message: "I can't sign in", last_at: "2026-12-30T00:00:00Z" },
        { id: 2, kind: "help", last_at: "2026-12-29T00:00:00Z", closed_at: "2026-12-30T00:00:00Z" },
      ],
    },
    "#coach",
  );
  const rows = t.p.locator('.row-links[aria-label="Needs you"] a');
  await rows.first().waitFor();
  const needs = (await rows.allInnerTexts()).join(" / ");
  ok(
    /1 player needs help/.test(needs) && /practices? needs? someone to lead/.test(needs) &&
      !/refund|payment/.test(needs),
    "Club: what needs someone comes first, and only what does (" + needs.replace(/\n/g, ": ") + ")",
  );
  await rows.filter({ hasText: "someone to lead" }).click();
  await t.p.getByRole("heading", { name: "Plan practices" }).waitFor();
  ok(await at(t) === "#coach/plan", "Club: practices without a lead open Plan practices");
  await t.p.goBack();
  await rows.filter({ hasText: "player needs help" }).click();
  await t.p.getByRole("heading", { name: "Player problems" }).first().waitFor();
  ok(await at(t) === "#coach/reports", "Club: a player who needs help opens that report");
  await done(t);

  t = await page(browser, base, { ...coachFixtures(), rpcErrors: { coach_refunds_due: "offline" } }, "#coach");
  const banner = t.p.locator(".banner", { hasText: "Couldn't check refunds." });
  await banner.waitFor();
  ok(!await t.p.getByText("Nothing right now.").count(), "Club: it says when it couldn't check refunds");
  await t.p.evaluate(() => window.__FIXTURES.rpcErrors = {});
  await banner.getByRole("button", { name: "Try again" }).click();
  await banner.waitFor({ state: "detached" });
  ok(true, "Club: trying again checks them");
  await done(t);
}
module.exports = { testClubHome };
