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
  const neighborly = "Please tighten the lane lines after practice.";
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

  const ago = (days) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(Date.now() - days * 864e5));
  const person = (user_id, name, reason, days) => ({
    user_id,
    name,
    reason,
    last_on: ago(days),
    times: reason === "regular" ? 9 : 1,
    email: user_id + "@example.test",
    contacted_on: null,
    contacted_by: null,
    no_contact: false,
  });
  const radar = [
    person("r-1", "Remy Regular", "regular", 40),
    person("r-3", "Lou Longago", "regular", 200),
    person("r-2", "Nico Newcomer", "newcomer", 18),
  ];
  const coach = coachOnly();
  coach.radar = radar;
  t = await page(browser, base, coach, "#coach/reports");
  const quiet = t.p.locator("#radar");
  text = await flat(quiet);
  ok(
    /Regulars \(2\) Remy Regular Last came .* · 9 practices in the 8 weeks before Email Mark contacted Don't contact Regulars away longer than two months \(1\) Newcomers \(1\) Nico Newcomer Came once, on /
      .test(text),
    "check-in radar: a coach sees who stopped coming, with people away longer folded away",
  );
  ok(
    await quiet.getByRole("link", { name: "Email: Remy Regular" }).getAttribute("href") === "mailto:r-1@example.test",
    "check-in radar: the coach writes the message in their own email",
  );
  await quiet.getByRole("button", { name: "Mark contacted: Remy Regular" }).click();
  await t.p.getByText("Remy Regular is marked as contacted.").waitFor();
  await quiet.getByText("Regulars already contacted (1)").click();
  ok(
    /Contacted by Cody Coach on Dec 20, 2026/.test(await flat(quiet)),
    "check-in radar: the others see who wrote to someone and when",
  );
  await quiet.getByRole("button", { name: "Undo contacted: Remy Regular" }).click();
  await quiet.getByRole("button", { name: "Mark contacted: Remy Regular" }).waitFor();
  await quiet.getByRole("button", { name: "Don't contact: Nico Newcomer" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Don't contact them" }).click();
  await quiet.getByText("Asked not to be contacted (1)").click();
  await quiet.getByRole("button", { name: "Undo: Nico Newcomer" }).waitFor();
  ok(
    /Newcomers \(0\) No one right now\./.test(await flat(quiet)),
    "check-in radar: someone who asked not to be contacted leaves the list",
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

  t = await page(browser, base, fixtures(), "#account");
  const choice = t.p.locator("#check-ins").getByLabel("Please don't contact me if I stop coming");
  await choice.check();
  await t.p.getByText("Coaches won't write to you if you stop coming.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  ok(
    await choice.isChecked() && t.calls.find((c) => c.name === "set_my_no_check_ins").values.p_no === true,
    "check-ins: a player says not to contact them on the Account page",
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
