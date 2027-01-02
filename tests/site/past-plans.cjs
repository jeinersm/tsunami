// Past practice plans (#past-plans): players search the plans of practices that are over, open one, and follow its links.
// Who sees which plan is in tests/db/past_practice_plans.sql. Called by scenarios/training.cjs.
async function testPastPlans(
  { browser, base, page, done, ok, fixtures, practice },
) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const skill = (id, tier, title) => ({
    id,
    tier,
    category: "Legs",
    title,
    summary: "Stay high in the water.",
  });
  const skills = [
    skill("rec-eggbeater", "recreational", "Steady eggbeater"),
    skill("comp-6on5", "competitive", "6-on-5 plays"),
  ];
  const plays = [{
    id: "six",
    title: "6 on 5: 6 in",
    kind: "steps",
    formation: "6v5",
    body: {
      steps: [{ say: "Go", at: { 1: [10, 20], X1: [30, 40] }, ball: [12, 22] }],
    },
  }];
  const plan = (id, starts_at, rest) => ({
    id,
    title: "MLK Pool",
    name: "",
    kind: "practice",
    types: [],
    starts_at,
    sets: [],
    skills: [],
    plays: [],
    note: "",
    minutes: {},
    ...rest,
  });
  const over = {
    starts_at: "2026-06-16T02:45:00Z",
    ends_at: "2026-06-16T04:45:00Z",
    opens_at: "2026-06-09T02:45:00Z",
  };
  const player = (pastPlans) => {
    const f = fixtures({
      skills: { skills, statuses: {}, notes: {} },
      plays,
      plans: {},
      pastPlans,
    });
    f.tables.practices.push(
      practice("p-june", 0, over),
      practice("p-recent", -5),
    );
    return f;
  };
  const full = {
    allowed: true,
    skills,
    plays: plays.map(({ id, title }) => ({ id, title })),
    plans: [
      plan("p-july", "2026-07-08T02:45:00Z", {
        skills: ["rec-eggbeater"],
        sets: ["rec-warm-up"],
      }),
      plan("p-june", over.starts_at, {
        skills: ["comp-6on5"],
        sets: ["drill-monkey"],
        plays: ["six"],
        note: "Bring both caps.",
        minutes: { "drill-monkey": 25, six: 20 },
      }),
      plan("p-may", "2026-05-13T02:45:00Z", { note: "Scrimmage and stretch." }),
    ],
  };

  let t = await page(browser, base, player(full), "#training/water");
  await t.p.getByRole("link", { name: /^Past practice plans/ }).click();
  const list = t.p.locator("#past-plan-list"),
    links = list.locator("a.play-link");
  await links.first().waitFor();
  ok(
    await links.count() === 3 &&
      /Tue, Jul 7, 2026/.test(await flat(links.first())),
    "past plans: In the water in Training opens the list, the newest first, on the day in California",
  );
  const search = t.p.getByLabel("Search by word");
  await search.fill("6 ON 5 monk");
  ok(
    await links.count() === 1 &&
      /Focus: 6-on-5 plays Sets and drills: Monkey in the middle/.test(
        await flat(links),
      ),
    "past plans: every word has to be in the plan, however it is written",
  );
  await search.fill("june");
  ok(await links.count() === 1, "past plans: a month's name finds its plans");
  for (
    const [typed, day] of [
      ["man-up", "Jun 15"],
      ["keep away", "Jun 15"],
      ["kickouts", ""],
      ["treading", "Jul 7"],
      [
        "game",
        "May 12",
      ],
    ]
  ) {
    await search.fill(typed);
    ok(
      day
        ? await links.count() === 1 && (await flat(links)).includes(day) &&
          !/No exact match/.test(await flat(list))
        : await links.count() === 0,
      "past plans: other words for the same thing find it, and only those: " +
        typed,
    );
  }
  for (
    const [typed, day] of [["eggbeter", "Jul 7"], ["egbeater", "Jul 7"], [
      "mokney",
      "Jun 15",
    ]]
  ) {
    await search.fill(typed);
    ok(
      await links.count() === 1 && (await flat(links)).includes(day) &&
        await list.getByText("No exact match. Showing similar words: 1 plan")
          .isVisible(),
      "past plans: a typo finds the plan with the word that was meant: " +
        typed,
    );
  }
  const words = await t.p.evaluate(async () => {
    const { findByWords, nearly, searchWords } = await import(
      "/search-words.js?v=__BUILD__"
    );
    const near = [["pasing", "passing"], ["conterattack", "counterattack"], [
      "6v5",
      "6v6",
    ], ["press", "drive"]]
      .map(([a, b]) => nearly(a, b));
    const same = [
      ["fee", "The price of a practice"],
      ["passes", "Passing under pressure"],
      ["6v5", "6 on 5: 6 in"],
      ["man up", "5 on 6 defense"],
      ["man up", "Pick up a man"],
      ["drop in", "M drop"],
      ["keeper passing", "Goalie passes"],
      ["2m", "No shot until set touches it"],
      ["2 meters", "Hole set offense"],
      ["set", "Center forward"],
      ["center forward", "Short sprint set"],
      ["zone", "Drop-in price"],
      ["5v6", "Five-player defense basics"],
      ["kickouts", "Draw exclusions"],
      ["fast break", "Counter-attack build set"],
    ].map(([typed, text]) => {
      const { found, close } = findByWords(
        [{ words: searchWords(text) }],
        typed,
      );
      return found.length && !close;
    });
    return { near: near.join(), same: same.map(Boolean).join() };
  });
  ok(
    words.near === "true,true,false,false" && words.same ===
        "true,true,true,false,false,false,true,true,true,true,false,false,true,true,true",
    "search: numbers have to be exact, a phrase has to be together, and different words stay different " +
      JSON.stringify(words),
  );
  await search.fill("submarine");
  await list.getByText("No plans match your search.").waitFor();
  await list.getByRole("button", { name: "Clear search" }).click();
  ok(
    await links.count() === 3 && await search.inputValue() === "",
    "past plans: clearing the search shows them all",
  );
  const part = t.p.getByLabel("Skill, play or drill"),
    month = t.p.getByLabel("Month");
  ok(
    (await part.locator("option").allInnerTexts()).join() ===
      "Any,6-on-5 plays,Steady eggbeater,6 on 5: 6 in,Monkey in the middle,Pool warm-up & hip pivots",
    "past plans: the choices are what has been in a plan",
  );
  await part.selectOption({ label: "Steady eggbeater" });
  ok(
    await links.count() === 1 && /Jul 7/.test(await flat(links)),
    "past plans: a skill finds the plans that worked on it",
  );
  await month.selectOption({ label: "June 2026" });
  ok(
    await links.count() === 0,
    "past plans: a skill and a month have to match together",
  );
  await part.selectOption({ label: "Monkey in the middle" });
  await links.first().click();
  await t.p.locator("#past-sets").waitFor();
  const text = await flat(t.p.locator("#app"));
  ok(
    /Mon, Jun 15, 2026 · MLK Pool/.test(text) &&
      /Practice note\s*Bring both caps\./i.test(text) &&
      /Monkey in the middle 25 min/.test(text) &&
      /6 on 5: 6 in 20 min/.test(text),
    "past plans: a plan opens with its note, focus, drills, plays and minutes",
  );
  await done(t);
  t = await page(browser, base, player(full), "#past-plans/p-june");
  await t.p.getByRole("link", { name: "6 on 5: 6 in" }).click();
  await t.p.locator(".play h2", { hasText: "6 on 5: 6 in" }).waitFor();
  await t.p.goBack();
  await t.p.getByRole("link", {
    name: "Open in your skills checklist: 6-on-5 plays",
  }).click();
  await t.p.locator("#skill-comp-6on5").waitFor();
  ok(
    await t.p.getByRole("button", { name: "Competitive" }).getAttribute(
      "aria-pressed",
    ) === "true",
    "past plans: a play opens its diagram, and a skill opens its own part of the checklist",
  );
  await t.p.goto(base + "/#plan/p-june");
  await t.p.getByRole("link", {
    name: "Look for its plan in Past practice plans",
  }).click();
  await t.p.locator("#past-focus").waitFor();
  await t.p.goto(base + "/#plan/p-recent");
  await t.p.getByText("This practice is over.").waitFor();
  await t.p.getByRole("link", {
    name: "Look for its plan in Past practice plans",
  }).click();
  await t.p.getByText("There is no plan saved for that practice.").waitFor();
  ok(
    true,
    "past plans: an old link to a practice's plan leads here, also when there was none",
  );
  await t.p.getByRole("link", { name: "← Past practice plans" }).click();
  await t.p.locator("#past-plan-list a.play-link").first().waitFor();
  await done(t);

  t = await page(browser, base, player({ ...full, plans: [] }), "#past-plans");
  await t.p.getByText("No past plans yet.").waitFor();
  ok(
    !await t.p.getByLabel("Search by word").count(),
    "past plans: with none yet, the page says when they appear",
  );
  await done(t);

  t = await page(browser, base, player(undefined), "#past-plans");
  await t.p.getByText("Past practice plans open up after your first practice.")
    .waitFor();
  ok(
    true,
    "past plans: someone who hasn't been to a practice is told when they open",
  );
  await done(t);

  const off = player(full);
  off.tables.settings = off.tables.settings.map((row) => ({
    ...row,
    features: { practice_plans: false },
  }));
  t = await page(browser, base, off, "#past-plans");
  await t.p.getByText("Practice plans are turned off right now.").waitFor();
  ok(true, "past plans: turned off with practice plans");
  await done(t);
}
module.exports = { testPastPlans };
