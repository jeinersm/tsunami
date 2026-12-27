async function testTournaments({ browser, base, page, fixtures, ok, done }) {
  const march = {
    id: "bay-open",
    name: "Bay Open",
    starts_on: "2027-03-20",
    ends_on: "2027-03-21",
    is_big: true,
    golden_gate_from: "2027-03-15",
  };

  // On the Pacific DST side of the boundary, midnight is 07:00 UTC.
  const theme = (t) => t.p.locator("html").evaluate((el) => el.classList.contains("gate"));
  const at = (time) => (p) => p.clock.setFixedTime(new Date(time));
  const member = await page(
    browser,
    base,
    fixtures({ tournaments: [march] }),
    "#tournaments",
    "",
    at("2027-03-15T07:00:00Z"),
  );
  await member.p.getByRole("heading", { name: "Bay Open" }).waitFor();
  ok(
    await theme(member) && await member.p.locator(".brand small").textContent() === "Tournament week" &&
      await member.p.getByRole("button", { name: /edit|pay|reply/i }).count() === 0,
    "tournaments: name and dates are visible to a signed-in player on Golden Gate Monday",
  );
  await done(member);

  for (
    const [instant, active, description] of [
      ["2027-03-15T06:59:59Z", false, "one second before Pacific Monday"],
      ["2027-03-22T06:59:59Z", true, "the final second of the Pacific tournament day"],
      ["2027-03-22T07:00:00Z", false, "midnight after the tournament ends"],
    ]
  ) {
    const t = await page(browser, base, fixtures({ tournaments: [march] }), "#tournaments", "", at(instant));
    await t.p.getByRole("heading", { name: "Bay Open" }).waitFor();
    ok(await theme(t) === active, "tournaments: Golden Gate state at " + description);
    await done(t);
  }

  const staff = fixtures({ staff: true });
  staff.tables.profiles[0].role = "coach";
  const coach = await page(browser, base, staff, "#tournaments", "", at("2027-03-15T07:00:00Z"));
  await coach.p.getByRole("button", { name: "Add tournament" }).click();
  await coach.p.getByLabel("Tournament name").fill("Spring Invitational");
  await coach.p.getByLabel("Start date").fill("2027-03-20");
  await coach.p.getByLabel("End date").fill("2027-03-21");
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.getByRole("heading", { name: "Spring Invitational" }).waitFor();
  ok(!await theme(coach), "tournaments: a basic calendar entry can be saved without price or deadlines");
  await coach.p.getByRole("button", { name: "Edit Spring Invitational" }).click();
  await coach.p.getByLabel("Big tournament").check();
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.locator("html.gate").waitFor({ state: "attached" });
  ok(
    coach.calls.some((call) => call.name === "coach_save_tournament" && call.values.p_is_big === true),
    "tournaments: marking an existing entry big turns on Golden Gate mode",
  );
  await done(coach);

  const guest = await page(browser, base, fixtures({ session: null, tournaments: [march] }), "#tournaments");
  await guest.p.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  ok(
    !guest.calls.some((call) => call.name === "tournament_calendar"),
    "tournaments: visitors see sign-in and never call the member calendar",
  );
  await done(guest);
}

module.exports = { testTournaments };
