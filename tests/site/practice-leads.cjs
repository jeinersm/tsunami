// Practice leads, monthly focus, pool notes, the check-in radar and referee levels (Wave 6, PR 20).
const { becomes } = require("./harness.cjs");
async function testPracticeLeads({ browser, base, page, done, ok, fixtures, coachFixtures, coachOnly, checkinFx }) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const info = {
    "p-open": { lead_name: "Cody C.", deck_notes: "Meet in the lobby at 6:45.", focus: "Counterattack" },
  };
  const card = (t) => t.p.locator("#p-p-open");
  let t = await page(browser, base, fixtures({ deckInfo: info }), "#practice-p-open");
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
  t = await page(browser, base, going, "#practice-p-open");
  await card(t).waitFor();
  text = await flat(card(t));
  ok(
    /At the pool Meet in the lobby at 6:45\. [A-Z][a-z]+ focus Counterattack/.test(text),
    "practice leads: a player with a spot sees the pool notes and the month's focus",
  );
  await done(t);
  t = await page(browser, base, coachFixtures({ deckInfo: info }), "#practice-p-open");
  await card(t).getByText("Meet in the lobby at 6:45.").waitFor();
  ok(
    await card(t).getByText("Meet in the lobby at 6:45.").count() === 1,
    "practice leads: whoever runs practice sees the pool notes without having a spot",
  );
  await done(t);
  const neighborly = "Please tighten the lane lines after practice.";
  for (const booked of [true, false]) {
    const fx = booked ? structuredClone(going) : fixtures();
    delete fx.deckInfo;
    fx.tables.practices.find((p) => p.id === "p-open").neighbor_note = neighborly;
    t = await page(browser, base, fx, "#practice-p-open");
    await card(t).locator(".spot").waitFor();
    ok(
      (await flat(card(t))).includes("Good neighbors " + neighborly) === booked,
      "good-neighbor note: " + (booked ? "on the card of a player with a spot" : "not before someone has a spot"),
    );
    await done(t);
  }

  t = await page(browser, base, coachFixtures({ radar: [] }), "#coach/practices");
  const box = t.p.getByRole("dialog");
  await t.p.getByRole("button", { name: /^Edit / }).first().click();
  const lead = box.getByLabel("Led by (optional)");
  await lead.locator("option").nth(1).waitFor({ state: "attached" });
  const chosen = await lead.locator("option").nth(1).getAttribute("value");
  await lead.selectOption(chosen);
  await box.getByRole("button", { name: "Save changes" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  // "Saved." shows before the list is read again, so a form opened right then still has the old lead.
  const kept = await becomes(async () => {
    await t.p.getByRole("button", { name: /^Edit / }).first().click();
    await lead.locator("option").nth(1).waitFor({ state: "attached" });
    if (await lead.inputValue() === chosen) return true;
    await t.p.keyboard.press("Escape");
    await box.waitFor({ state: "hidden" });
  });
  ok(
    t.calls.filter((c) => c.kind === "update" && c.table === "practices").at(-1)?.row.includes("lead_user_id") &&
      kept,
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
    answer: null,
    wants_socials: null,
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
  await quiet.getByRole("button", { name: "Email: Remy Regular" }).click();
  const write = t.p.getByRole("dialog");
  const mails = await write.locator("a.pick").evaluateAll((links) => links.map((a) => decodeURIComponent(a.href)));
  ok(
    mails.length === 3 &&
      mails.every((m) => /^mailto:r-1@example\.test\?subject=Hi from SF Tsunami&body=Hi Remy,/.test(m)) &&
      mails.every((m) => /\/#hello/.test(m) && !/\b(miss|gone|away|long|while|back)\b/i.test(m)),
    "check-in radar: three first lines to choose from, none about how long they've been away, each with the answer link",
  );
  await write.locator("a.pick").first().evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
  await write.locator("a.pick").first().click();
  await t.p.getByText("Remy Regular is marked as contacted.").waitFor();
  await quiet.getByText("Regulars already contacted (1)").click();
  ok(
    /Contacted by Cody Coach on Dec 20, 2026/.test(await flat(quiet)),
    "check-in radar: the others see who wrote to someone and when",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.radar.find((r) => r.user_id === "r-1").answer = "injured";
    window.__FIXTURES.radar.find((r) => r.user_id === "r-1").wants_socials = true;
  });
  await quiet.getByRole("button", { name: "Mark contacted: Nico Newcomer" }).click();
  await t.p.getByText("Nico Newcomer is marked as contacted.").waitFor();
  ok(
    /Answered: Injured, but misses the team · Would like to come to socials/.test(await quiet.innerText()),
    "check-in radar: coaches see what the player answered, and that they'd like to come to socials",
  );
  await quiet.getByText("Newcomers already contacted (1)").click();
  await quiet.getByRole("button", { name: "Undo contacted: Nico Newcomer" }).click();
  await quiet.getByRole("button", { name: "Mark contacted: Nico Newcomer" }).waitFor();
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

  t = await page(browser, base, fixtures({ checkIn: { from: "Cody C.", answer: null } }), "#hello");
  const hello = t.p.locator("#hello");
  await hello.getByRole("heading", { name: "Cody C. says hi" }).waitFor();
  await hello.getByRole("button", { name: "Injured, but I miss you all" }).click();
  await hello.getByText("Heal up, and come say hi anytime.").waitFor();
  ok(
    t.calls.some((c) => c.name === "answer_check_in" && c.values.p_answer === "injured") &&
      /The Player Development Committee \(PDC\) and app admins can see your answer/.test(await hello.innerText()),
    "check-in answers: one tap answers, and the page says who can see it",
  );
  await hello.getByText("Would you like to come to socials while you heal?").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  await hello.getByRole("button", { name: "Yes, count me in" }).click();
  await hello.getByText("We'd love to see you out of the water too.").waitFor();
  ok(
    t.calls.some((c) => c.name === "answer_socials" && c.values.p_yes),
    "check-in answers: injured players can say yes to socials",
  );
  await t.p.locator("#app:not(.busy)").waitFor();
  await hello.getByRole("button", { name: "See you soon" }).click();
  await hello.getByText("Great. See you in the water.").waitFor();
  ok(!await t.p.locator("#hello-socials").count(), "check-in answers: only injured players are asked about socials");
  await done(t);
  t = await page(browser, base, fixtures(), "#hello");
  await t.p.getByText("There's no message to answer right now.").waitFor();
  ok(
    await t.p.locator("#hello").getByRole("link", { name: "See practices" }).isVisible(),
    "check-in answers: no message",
  );
  await done(t);

  const letterId = "11111111-2222-3333-4444-555555555555";
  const letter = {
    practice_id: "p-open",
    title: "Balboa Pool",
    address: "51 Havelock St, San Francisco",
    starts_at: "2027-01-09T17:00:00Z",
    ends_at: "2027-01-09T19:00:00Z",
    fee_cents: 1500,
    cancelled: false,
    greeter: "Vi, in the red cap",
    note: "Ring the bell.",
  };
  t = await page(browser, base, fixtures({ session: null, letter }), "#visit/" + letterId);
  const visit = t.p.locator("#visit");
  await visit.getByRole("heading", { name: "Come play with SF Tsunami" }).waitFor();
  const says = await flat(visit);
  ok(
    /When: Saturday, January 9, 9:00 AM to 11:00 AM/.test(says) && /Where: Balboa Pool, 51 Havelock St/.test(says) &&
      /Price: \$15, paid online/.test(says) && /Who will meet you: Vi, in the red cap/.test(says) &&
      /Ring the bell\./.test(says) &&
      await visit.getByRole("link", { name: "Sign in and book" }).getAttribute("href") === "#practice-p-open",
    "visitor letter: signed out, it shows when, where, the price, who will meet them and how to book",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({ session: null, letter: { ...letter, cancelled: true } }),
    "#visit/" + letterId,
  );
  await t.p.getByText("This practice is canceled.").waitFor();
  ok(!await t.p.getByRole("link", { name: "Sign in and book" }).count(), "visitor letter: a canceled practice says so");
  await done(t);
  t = await page(browser, base, fixtures({ session: null }), "#visit/" + letterId);
  await t.p.getByRole("heading", { name: "This link has expired" }).waitFor();
  ok(true, "visitor letter: an old link says it has expired");
  await done(t);
  t = await page(browser, base, coachFixtures(), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", { name: "Club tools" }).click();
  await t.p.getByRole("button", { name: "Visitor letter" }).first().click();
  const form = t.p.getByRole("dialog");
  await form.getByLabel("Who will meet them").fill("Vi");
  await form.getByRole("button", { name: "Copy the link" }).click();
  await t.p.waitForFunction((id) =>
    document.body.innerText.includes("Link copied") ||
    [...document.querySelectorAll("textarea")].some((x) => x.value.includes("/#visit/" + id)), letterId);
  ok(
    t.calls.some((c) => c.name === "staff_write_visitor_letter" && c.values.p_greeter === "Vi"),
    "visitor letter: staff say who will meet them and copy the link",
  );
  await done(t);
  const thanks = {
    note: "Great game.",
    tournament: { name: "Splish", starts_on: "2027-02-13", ends_on: "2027-02-14", pool_name: "Big Pool" },
  };
  t = await page(browser, base, fixtures({ session: null, letter: { ...letter, thanks } }), "#visit/" + letterId);
  await t.p.getByRole("heading", { name: "Thanks for playing with us" }).waitFor();
  ok(
    /Great game\. Bring your team to Splish ?Feb 13, 2027 to Feb 14, 2027 at Big Pool\./.test(
      await flat(t.p.locator("#visit")),
    ) && !await t.p.getByRole("link", { name: "Sign in and book" }).count(),
    "visitor thanks: the link thanks them and invites their team to the tournament",
  );
  await done(t);

  t = await page(browser, base, fixtures(), "#account");
  const choice = t.p.locator("#check-ins").getByLabel("Please don't contact me if I stop coming");
  await choice.check();
  await t.p.getByText("We won't reach out if you stop coming.").waitFor();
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
