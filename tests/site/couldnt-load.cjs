// What the app says when part of a page couldn't be read: never that there's nothing there, and a way to try again.
async function testCouldntLoad({ browser, base, page, done, ok, becomes, fixtures, coachFixtures }) {
  const works = (/** @type {any} */ t) => t.p.evaluate(() => window.__FIXTURES.rpcErrors = {});
  const fx = fixtures({ rpcErrors: { tournament_calendar: "offline", club_events_feed: "offline" } });
  fx.tables.settings = fx.tables.settings.map((/** @type {any} */ row) => ({
    ...row,
    features: { club_events: true },
  }));
  let t = await page(browser, base, { ...fx, clubEvents: [] }, "#tournaments");
  let banner = t.p.locator(".banner", { hasText: "Couldn't load tournaments, team events." });
  await banner.waitFor();
  ok(!await t.p.getByText("No upcoming tournaments.").count(), "Schedule doesn't say there are no tournaments");
  await works(t);
  await banner.getByRole("button", { name: "Reload details" }).click();
  await banner.waitFor({ state: "detached" });
  ok(await becomes(() => t.p.getByText("No upcoming tournaments.").count()), "once it's read, it says there are none");
  await done(t);

  t = await page(browser, base, { ...coachFixtures(), rpcErrors: { my_plays: "offline" } }, "#practice-p-open");
  banner = t.p.locator("#practice-plan .banner", { hasText: "Couldn't load the plan." });
  await banner.waitFor();
  ok(
    !await t.p.getByRole("button", { name: "Make a plan" }).count() &&
      !await t.p.getByText("The PDC hasn't shared one yet.").count(),
    "a plan that couldn't be read isn't a practice without one, and nobody is asked to make it again",
  );
  await works(t);
  await banner.getByRole("button", { name: "Try again" }).click();
  await t.p.getByRole("button", { name: "Make a plan" }).waitFor();
  await done(t);

  t = await page(browser, base, { ...coachFixtures(), rpcErrors: { coach_season_plan: "offline" } }, "#coach/plan");
  banner = t.p.locator(".banner", { hasText: "Couldn't check this month's focus." });
  await banner.waitFor();
  ok(
    !await t.p.getByText("Not chosen yet").count(),
    "Plan practices: a focus that couldn't be read isn't 'Not chosen'",
  );
  await works(t);
  await banner.getByRole("button", { name: "Try again" }).click();
  await banner.waitFor({ state: "detached" });
  await done(t);
}
module.exports = { testCouldntLoad };
