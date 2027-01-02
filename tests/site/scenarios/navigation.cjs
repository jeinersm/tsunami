// The same way around on every page: the bar, the section it marks, one link back to it, and names that match
// (docs/design-system.md, "Navigation"). Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { checkinFx } = require("../staff-fixtures.cjs");

// The page, the section the bar marks, its link back, and its title. A section's own page has no link back.
const PAGES = [
  ["practices", "Schedule", null, "Schedule Home Pool"],
  ["practice-p-now", "Schedule", "Schedule", "Martin Luther King Jr. Pool"],
  ["checkin/p-now", "Schedule", "Practice", null],
  ["plan/p-now", "Schedule", "Schedule", "Martin Luther King Jr. Pool"],
  ["hello", "Schedule", "Schedule", null],
  ["tournaments", "Schedule", null, "Schedule Home Pool"],
  ["tournaments/new", "Schedule", "Schedule", "Add tournament"],
  ["events", "Schedule", null, "Schedule Home Pool"],
  ["events/new", "Schedule", "Schedule", "Add event"],
  ["training", "Training", null, "Training The Swell"],
  ["training/work", "Training", "Training", "Work out"],
  ["training/land", "Training", "Training", "Work out"],
  ["training/learn", "Training", "Training", "Learn"],
  ["training/play", "Training", "Training", "Play"],
  ["training/position", "Training", "Training", "Your position"],
  ["plays", "Training", "Learn", "Plays & quizzes"],
  ["past-plans", "Training", "Learn", "Past practice plans"],
  ["skills", "Training", "Learn", "Skills checklist"],
  ["sets", "Training", "Work out", "Swim sets & drills"],
  ["at-home", "Training", "Work out", "Train at home"],
  ["san-diego", "Training", "Work out", "Swim to San Diego Pride"],
  ["goalie", "Training", "Your position", "Goalie guide"],
  ["center-forward", "Training", "Your position", "Center forward guide"],
  ["center-forward/turn", "Training", "Center forward guide", "Turn"],
  ["center-defender", "Training", "Your position", "Center defender guide"],
  ["two-seconds", "Training", "Play", "Two seconds"],
  ["level-up", "Training", "Training", "Play"],
  ["level-up/play-it-live", "Training", "Play", "Play it live"],
  ["level-up/beat-the-goalie", "Training", "Play", "Beat the goalie"],
  ["level-up/weekly", "Training", "Two seconds", "Weekly challenge"],
  ["level-up/watch", "Training", "Learn", "Watch one thing for me"],
  ["level-up/test", "Training", "Work out", "Test yourself"],
  ["shooting", "Training", "Learn", "Shooting guide"],
  ["shooting/lob", "Training", "Shooting guide", "Lob"],
  ["wing", "Training", "Your position", "Wing guide"],
  ["flat", "Training", "Your position", "Flat guide"],
  ["point/back", "Training", "Point guide", "First one back"],
  ["watch", "Training", "Learn", "Watch a game like a player"],
  ["lessons", "Training", "Play", "Game lessons"],
  ["lessons/score-desk", "Training", "Game lessons", "Keep score at the desk"],
  ["rules", "Training", "Learn", "Rules guide"],
  ["rules/scrimmage", "Training", "Rules guide", "Before you referee a scrimmage"],
  ["body-care", "Training", "Work out", "Body care"],
  ["new-player", "Training", "Learn", "New player guide"],
  ["new-player/whistles", "Training", "New player guide", "Whistles"],
  ["team", "Team", null, "Team The Current"],
  ["news", "Team", "Team", "Team news"],
  ["past-news", "Team", "Team news", "Past team news"],
  ["superlatives", "Team", "Team", null],
  ["award-jar", "Team", "Team", "Award jar"],
  ["board", "Team", "Team", "Meet the board"],
  ["feedback", "Team", "Team", "Questions, comments and concerns"],
  ["safety", "Team", "Team", "Safety and conduct"],
  ["coach", "Club", null, "Club The Bridge"],
  ["coach/in-practices", "Club", "Club", "Practices"],
  ["coach/in-people", "Club", "Club", "People"],
  ["coach/in-money", "Club", "Club", "Money"],
  ["coach/in-setup", "Club", "Club", "Setup"],
  ["coach/plan", "Club", "Practices", "Plan practices"],
  ["coach/practices", "Club", "Practices", "Practices and refunds"],
  ["coach/members", "Club", "People", "Members"],
  ["coach/usawp", "Club", "People", "USA Water Polo"],
  ["coach/teamup", "Club", "People", "TeamUp"],
  ["coach/payments", "Club", "Money", "Payments"],
  ["coach/setup", "Club", "Setup", "Setup"],
  ["coach/reports", "Club", "Club", "Reports"],
  ["season-plan", "Club", "Plan practices", null],
  ["account", null, null, "Account"],
  ["account/break", null, "Account", "Take a break"],
  ["intro", "Schedule", null, "Schedule Home Pool"],
];
const flat = (text) => text.replace(/\s+/g, " ").trim();

async function testNavigation({ browser, base }) {
  const fx = checkinFx(30);
  fx.tables.profiles[0].role = "admin";
  fx.tables.settings[0].features = Object.fromEntries(
    [
      "club_events",
      "board_page",
      "superlatives",
      "award_jar",
      "member_feedback",
      "incident_reporting",
      "practice_plans",
    ]
      .map((key) => [key, true]),
  );
  fx.asRows = true;
  fx.clubEvents = [];
  const t = await page(browser, base, fx, "#practices");
  const bar = t.p.locator("#app .primary-nav");
  await bar.waitFor();
  const wrong = [];
  for (const [hash, section, back, title] of PAGES) {
    await t.p.evaluate((to) => location.hash = to, hash);
    const seen = async () => ({
      section: await bar.locator("[aria-current]").allInnerTexts(),
      back: (await t.p.locator("#app a.link").allInnerTexts()).map(flat).filter((x) => x.startsWith("←")),
      titles: (await t.p.locator("#app .page-title").allInnerTexts()).map((x) => flat(x).toLowerCase()),
      bars: await bar.count(),
    });
    const right = (s) =>
      s.bars === 1 && s.section.join() === (section || "") && s.back.join() === (back ? "← " + back : "") &&
      (!title || s.titles.join() === title.toLowerCase());
    let s = await seen();
    for (let tries = 0; !right(s) && tries < 30; tries++) {
      await t.p.waitForTimeout(100);
      s = await seen();
    }
    if (!right(s)) wrong.push(hash + " " + JSON.stringify(s));
  }
  ok(
    !wrong.length,
    "navigation: every page has the bar, its own section marked, and one link back to it" +
      (wrong.length ? ":\n  " + wrong.join("\n  ") : ""),
  );

  await done(t);

  // From a tournament, the link back returns to the same place on Schedule.
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const many = fixtures({
    tournaments: Array.from({ length: 14 }, (_, i) => ({
      id: "cup-" + i,
      name: "Cup " + i,
      starts_on: day(20 + i * 7),
      ends_on: day(21 + i * 7),
      is_big: false,
      golden_gate_from: null,
    })),
  });
  const l = await page(browser, base, many, "#practices");
  const cup = l.p.locator("a[href='#tournaments/cup-9']");
  await cup.waitFor();
  await cup.evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 300));
  const top = async () => Math.round((await cup.boundingBox()).y), was = await top();
  await cup.click();
  await l.p.getByRole("heading", { name: "Cup 9" }).waitFor();
  await l.p.getByRole("link", { name: "← Schedule" }).click();
  await cup.waitFor();
  await l.p.waitForTimeout(400);
  const now = await top();
  ok(
    Math.abs(now - was) < 5,
    "navigation: back from a tournament, Schedule is where it was (" + was + ", " + now + ")",
  );
  await done(l);
  // Leaving a tournament before its payment confirms keeps its address, which the link to all tournaments ignores.
  many.tournaments[3] = {
    ...many.tournaments[3],
    my_status: "spot",
    my_payment: "due",
    my_payment_cents: 5000,
    my_pay_by: day(15),
  };
  const q = await page(browser, base, many, "#tournaments", "?tournament=cup-3");
  await q.p.getByRole("heading", { name: "Cup 3" }).waitFor();
  await q.p.getByRole("link", { name: "← Schedule" }).click();
  await q.p.locator("a[href='#tournaments/cup-9']").waitFor();
  await q.p.evaluate(() => location.hash = "#tournaments");
  await q.p.waitForFunction(() => location.hash !== "#tournaments");
  ok(
    await q.p.evaluate(() => location.hash) === "#practices",
    "navigation: after leaving a tournament, the link to all of them opens all of them",
  );
  await done(q);

  // A page still loading has the bar too, so it doesn't come and go between pages.
  const slow = checkinFx(30);
  slow.holdRpc = "team_news_feed";
  const w = await page(browser, base, slow, "#training");
  await w.p.locator("#training-hub").waitFor();
  await w.p.locator(".mebtn .tag.coach").waitFor(); // who is signed in: the bar waits for that on a page still loading
  await w.p.setViewportSize({ width: 390, height: 844 });
  ok(
    await w.p.evaluate(() =>
      document.querySelector("#training-hub a:last-child").getBoundingClientRect().bottom <=
        document.querySelector("#app .primary-nav").getBoundingClientRect().top
    ),
    "navigation: Training's buttons fit on a phone screen, above the bar",
  );
  await w.p.locator("#app .primary-nav").getByRole("link", { name: "Team" }).click();
  await w.p.getByText("Loading the team page…").waitFor();
  ok(
    await w.p.locator("#app .primary-nav [aria-current]").innerText() === "Team",
    "navigation: the bar stays while a page loads",
  );
  await done(w);
}

module.exports = { testNavigation, PAGES };
