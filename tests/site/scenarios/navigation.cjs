// The same way around on every page: the bar, the section it marks, one link back to it, and names that match
// (docs/design-system.md, "Navigation"). Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { checkinFx } = require("../staff-fixtures.cjs");

// The page, the section the bar marks, its link back, and its title. A section's own page has no link back.
const PAGES = [
  ["practices", "Practices", null, null],
  ["checkin/p-now", "Practices", "Practices", null],
  ["plan/p-now", "Practices", "Practices", "Practice plan"],
  ["hello", "Practices", "Practices", null],
  ["training", "Training", null, "Training The Swell"],
  ["training/water", "Training", "Training", "In the water"],
  ["training/land", "Training", "Training", "On land"],
  ["training/learn", "Training", "Training", "Learn the game"],
  ["training/position", "Training", "Training", "Your position"],
  ["plays", "Training", "Learn the game", "Plays & quizzes"],
  ["past-plans", "Training", "In the water", "Past practice plans"],
  ["skills", "Training", "Learn the game", "Skills checklist"],
  ["sets", "Training", "In the water", "Swim sets & drills"],
  ["san-diego", "Training", "In the water", "Swim to San Diego Pride"],
  ["at-home", "Training", "On land", "Train at home"],
  ["goalie", "Training", "Your position", "Goalie guide"],
  ["center-forward", "Training", "Your position", "Center forward guide"],
  ["center-forward/turn", "Training", "Center forward guide", "Turn"],
  ["center-defender", "Training", "Your position", "Center defender guide"],
  ["two-seconds", "Training", "Level up", "Two seconds"],
  ["level-up", "Training", "Training", "Level up"],
  ["level-up/play-it-live", "Training", "Level up", "Play it live"],
  ["level-up/beat-the-goalie", "Training", "Level up", "Beat the goalie"],
  ["level-up/watch", "Training", "Level up", "Watch one thing for me"],
  ["shooting", "Training", "Your position", "Shooting guide"],
  ["shooting/lob", "Training", "Shooting guide", "Lob"],
  ["wing", "Training", "Your position", "Wing guide"],
  ["flat", "Training", "Your position", "Flat guide"],
  ["point/back", "Training", "Point guide", "First one back"],
  ["watch", "Training", "Learn the game", "Watch a game like a player"],
  ["lessons", "Training", "Learn the game", "Game lessons"],
  ["lessons/score-desk", "Training", "Game lessons", "Keep score at the desk"],
  ["rules", "Training", "Learn the game", "Rules guide"],
  ["rules/scrimmage", "Training", "Rules guide", "Before you referee a scrimmage"],
  ["body-care", "Training", "On land", "Body care"],
  ["new-player", "Training", "Learn the game", "New player guide"],
  ["new-player/whistles", "Training", "New player guide", "Whistles"],
  ["tournaments", "Tournaments", null, "Tournaments High Tide"],
  ["team", "Team", null, "Team The Current"],
  ["events", "Team", "Team", "Team events"],
  ["news", "Team", "Team", "Team news"],
  ["past-news", "Team", "Team news", "Past team news"],
  ["superlatives", "Team", "Team", null],
  ["award-jar", "Team", "Team", "Award jar"],
  ["board", "Team", "Team", "Meet the board"],
  ["feedback", "Team", "Team", "Questions, comments and concerns"],
  ["safety", "Team", "Team", "Safety and conduct"],
  ["coach", "Club", null, "Club tools The Bridge"],
  ["coach/members", "Club", null, null],
  ["season-plan", "Club", "Club tools", null],
  ["account", null, null, "Account"],
  ["intro", null, null, "What you can do here"],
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

  await t.p.evaluate(() => location.hash = "intro");
  await t.p.locator("#intro-page").waitFor();
  const names = await bar.locator("a").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  const cards = await t.p.getByRole("navigation", { name: "What you can do here" }).locator("a").evaluateAll((links) =>
    links.map((a) => a.getAttribute("href"))
  );
  ok(
    cards.join() === names.join() && cards.length === 5,
    "navigation: What you can do here has the bar's sections, in the bar's order",
  );
  await done(t);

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
    "navigation: Training's five buttons fit on a phone screen, above the bar",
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
