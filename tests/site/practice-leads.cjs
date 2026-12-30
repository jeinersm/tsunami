// Practice leads, monthly focus, pool notes, the check-in radar and referee levels (Wave 6, PR 20).
async function testPracticeLeads({ browser, base, page, done, ok, fixtures, coachFixtures, coachOnly, checkinFx }) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const info = {
    "p-open": { lead_name: "Cody C.", deck_notes: "Meet in the lobby at 6:45.", focus: "Counterattack" },
  };
  const card = (t) => t.p.locator("#p-p-open");
  let t = await page(browser, base, fixtures({ deckInfo: info }), "#practices");
  await card(t).waitFor();
  let text = await flat(card(t));
  ok(
    text.includes("Led by Cody C.") && !text.includes("Meet in the lobby"),
    "practice leads: the card says who leads, and keeps the pool notes for players with a spot",
  );
  await done(t);
  const going = fixtures({ deckInfo: info });
  going.tables.signups.push({
    ...going.tables.signups[0],
    id: "s-lead",
    practice_id: "p-open",
    user_id: going.signInAs,
    role: "field",
    status: "confirmed",
    paid_via: "membership",
  });
  t = await page(browser, base, going, "#practices");
  await card(t).waitFor();
  text = await flat(card(t));
  ok(
    /At the pool Meet in the lobby at 6:45\. [A-Z][a-z]+ focus Counterattack/.test(text),
    "practice leads: a player with a spot sees the pool notes and the month's focus",
  );
  await done(t);
  const neighborly = "Lane lines come out at 6:45. Tighten them well after.";
  for (const booked of [true, false]) {
    const fx = booked ? structuredClone(going) : fixtures();
    delete fx.deckInfo;
    fx.tables.practices.find((p) => p.id === "p-open").neighbor_note = neighborly;
    t = await page(browser, base, fx, "#practices");
    await card(t).locator(".spot").waitFor();
    ok(
      (await flat(card(t))).includes("Good neighbors " + neighborly) === booked,
      "good-neighbor note: " + (booked ? "on the card of a player with a spot" : "not before someone has a spot"),
    );
    await done(t);
  }

  t = await page(browser, base, coachFixtures({ radar: [] }), "#coach/practices");
  await t.p.getByRole("button", { name: "Monthly focus" }).click();
  const box = t.p.getByRole("dialog");
  await box.getByLabel("What we're working on").fill("Goalie outlets");
  await box.getByRole("button", { name: "Save focus" }).click();
  await t.p.getByText("Monthly focus saved.").waitFor();
  const focus = t.calls.find((c) => c.name === "coach_set_monthly_focus").values;
  ok(/^\d{4}-\d\d-01$/.test(focus.p_month) && focus.p_focus === "Goalie outlets", "monthly focus: an admin sets it");
  await t.p.getByRole("button", { name: /^Edit / }).first().click();
  const lead = box.getByLabel("Led by (optional)");
  await lead.locator("option").nth(1).waitFor({ state: "attached" });
  const chosen = await lead.locator("option").nth(1).getAttribute("value");
  await lead.selectOption(chosen);
  await box.getByRole("button", { name: "Save changes" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  await t.p.getByRole("button", { name: /^Edit / }).first().click();
  await lead.locator("option").nth(1).waitFor({ state: "attached" });
  ok(
    t.calls.filter((c) => c.kind === "update" && c.table === "practices").at(-1)?.row.includes("lead_user_id") &&
      await lead.inputValue() === chosen,
    "practice leads: an admin picks who leads a practice",
  );
  await box.getByRole("button", { name: "Close" }).click();
  await done(t);

  const radar = [
    { user_id: "r-1", name: "Remy Regular", reason: "regular", last_on: "2026-11-20", times: 9 },
    { user_id: "r-2", name: "Nico Newcomer", reason: "newcomer", last_on: "2026-12-12", times: 1 },
  ];
  const coach = coachOnly();
  coach.radar = radar;
  t = await page(browser, base, coach, "#coach/reports");
  text = await flat(t.p.locator("#radar"));
  ok(
    /Regulars \(1\) Remy Regular Last came .*Nov 20.* · 9 practices in the 8 weeks before Newcomers \(1\) Nico Newcomer Came once, on .*Dec 12/
      .test(text),
    "check-in radar: a coach sees the regulars and newcomers who stopped coming",
  );
  await done(t);
  const off = coachOnly();
  off.tables.settings[0].features = { attrition_radar: false };
  t = await page(browser, base, off, "#coach/reports");
  await t.p.getByRole("heading", { name: "By time slot" }).waitFor();
  ok(
    !(await t.p.locator("#radar").count()),
    "check-in radar: hidden while the feature is off",
  );
  await done(t);

  const refs = checkinFx(20);
  t = await page(browser, base, refs, "#checkin/p-now");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  await t.p.locator(".team-summary").waitFor();
  ok(!(await t.p.locator("#referees").count()), "referee levels: hidden while the feature is off");
  await done(t);
  const fx = checkinFx(20);
  fx.tables.settings[0].features = { referee_program: true };
  fx.referees = [{ user_id: "u-gale", level: "mentor" }];
  t = await page(browser, base, fx, "#checkin/p-now");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  const panel = t.p.locator("#referees");
  await panel.getByLabel("Player").selectOption({ index: 1 });
  await panel.getByLabel("Referee level").selectOption("trainee");
  await panel.getByRole("button", { name: "Save level" }).click();
  await t.p.getByText("Referee level saved.").waitFor();
  await panel.getByText(/Pairs: .+ with Gale Rivera\./).waitFor();
  text = await flat(panel);
  ok(
    /Mentor refs Gale Rivera/.test(text) && /Pairs: .+ with Gale Rivera\./.test(text),
    "referee levels: someone learning is paired with a mentor",
  );
  await panel.getByLabel("Scrimmage minutes").fill("45");
  await panel.getByLabel("Teams").fill("3");
  ok(
    (await flat(panel)).includes("3 quarters of 15 minutes. Each team plays 2 of them."),
    "equal quarters: three teams share 45 minutes",
  );
  await done(t);
}

module.exports = { testPracticeLeads };
