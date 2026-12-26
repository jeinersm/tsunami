// Plays: the plan on a practice, the Plays page, following a spot, and the coaches' tools. The plays here are made up:
// the club's never go in this repo. Who may see them, and what a play may hold, is in tests/db_test.sql ("plays:").
const steps = {
  id: "play-wheel",
  title: "Test wheel",
  kind: "steps",
  body: {
    steps: [
      { say: "1 has the ball.", at: { 1: [100, 100], 2: [500, 100] }, ball: [126, 90], jobs: { 1: "Look for 2." } },
      {
        say: "Pass and shoot.",
        at: { 1: [100, 200], 2: [400, 200], X1: [300, 250] },
        ball: [126, 190],
        line: [[126, 190], [390, 180], [360, 370]],
        shooter: "2",
        jobs: { 2: "Shoot." },
      },
    ],
  },
};
const byBall = {
  id: "play-press",
  title: "Test press",
  kind: "ball",
  body: {
    steps: [
      {
        name: "Set",
        say: "Everyone home.",
        at: { 1: [600, 200], 6: [100, 200], X1: [560, 230] },
        jobs: { X1: "Wait." },
      },
      { name: "6", at: { 1: [600, 200], 6: [100, 200], X1: [400, 230] }, ball: [126, 190], jobs: { X1: "Drop." } },
    ],
  },
};

async function testPlays({ browser, base, page, done, ok, fixtures, practice }) {
  const plays = [steps, byBall];
  const mover = (p, spot) =>
    p.locator(".mover").filter({ hasText: new RegExp("^" + spot + "$") }).evaluate((g) => ({
      at: g.getAttribute("style"),
      dim: g.classList.contains("dim"),
      gone: g.classList.contains("gone"),
    }));

  let t = await page(
    browser,
    base,
    fixtures({ plays, plans: { "p-open": ["play-press", "play-wheel"] } }),
    "#practices",
  );
  const plan = t.p.locator("#p-p-open .plan-note");
  await plan.waitFor();
  ok(
    (await plan.locator("a").allTextContents()).join() === "Test press,Test wheel" &&
      await t.p.locator(".plan-note").count() === 1,
    "plays: a practice's card lists its plan in order, and other practices show none",
  );
  await plan.getByRole("link", { name: "Test wheel" }).click();
  const play = t.p.locator(".play"), button = (name) => play.getByRole("button", { name, exact: true });
  await play.waitFor();
  const status = play.getByRole("status");
  ok(
    /Step 1 of 2/.test(await status.innerText()) && /1 has the ball\./.test(await status.innerText()) &&
      await button("Back").isDisabled() && (await mover(t.p, "X1")).gone,
    "plays: a play opens at its first step, with only the players in it",
  );
  await button("1").click();
  ok(
    /You're 1: Look for 2\./.test(await status.innerText()) && (await mover(t.p, "2")).dim &&
      !(await mover(t.p, "1")).dim,
    "plays: Follow my spot says what it does and fades the others",
  );
  await button("Next").click();
  ok(
    /You're 1: follow the drawing\./.test(await status.innerText()) && await button("Next").isDisabled() &&
      (await mover(t.p, "1")).at === "transform:translate(100px,200px)" && !(await mover(t.p, "X1")).gone &&
      await play.locator("polyline").count() === 1 &&
      /Step 2 of 2\. Pass and shoot\./.test(await play.locator("svg").getAttribute("aria-label")),
    "plays: Next moves the players, draws the shot and tells screen readers",
  );
  await button("Play").click();
  ok(
    /Step 1 of 2/.test(await status.innerText()) && await button("Pause").isVisible(),
    "plays: Play starts again from the top",
  );
  await status.getByText("Step 2 of 2").waitFor();
  ok(await button("Play").isVisible(), "plays: ...and stops at the end");
  await done(t);

  t = await page(browser, base, fixtures({ plays }), "#plays");
  await t.p.getByRole("link", { name: /Test press/ }).click();
  await t.p.locator(".play").waitFor();
  const ball = t.p.getByRole("group", { name: "Who has the ball?" });
  await ball.getByRole("button", { name: "6" }).click();
  await t.p.getByRole("group", { name: "Follow my spot" }).getByRole("button", { name: "X1" }).click();
  ok(
    /You're X1: Drop\./.test(await t.p.locator(".play").getByRole("status").innerText()) &&
      (await mover(t.p, "X1")).at === "transform:translate(400px,230px)" &&
      await t.p.getByRole("group", { name: "Follow my spot" }).getByRole("button").count() === 1,
    "plays: tapping who has the ball moves everyone, and only spots with a job can be followed",
  );
  await t.p.getByRole("link", { name: "← Plays" }).click();
  await t.p.locator(".play-list").waitFor();
  ok(
    await t.p.getByRole("link", { name: /Test wheel\s*2 steps/ }).isVisible() &&
      !await t.p.locator("#coach-plays").count(),
    "plays: a player sees the list and no coach tools",
  );
  await done(t);

  t = await page(browser, base, fixtures({ plays, playsClosed: true }), "#plays/play-wheel");
  await t.p.getByText("Plays open up after your first practice.").waitFor();
  ok(
    !t.calls.some((c) => c.name === "play_details") && !await t.p.locator(".play").count(),
    "plays: someone new is told when plays open, and nothing about the play",
  );
  await done(t);

  const staff = (role, over) => {
    const fx = fixtures({ tables: { practices: [practice("p-open", 2)] }, plays: [steps], ...over });
    fx.tables.profiles[0].role = role;
    return fx;
  };
  for (const [role, tools] of [["admin", /Coach tools/], ["coach", /Roster and attendance/]]) {
    t = await page(browser, base, staff(role, { plays, plans: { "p-open": ["play-wheel"] } }), "#practices");
    await t.p.locator("#p-p-open").getByRole("button", { name: tools }).click();
    await t.p.getByRole("button", { name: "Plan", exact: true }).click();
    const dialog = t.p.getByRole("dialog", { name: "Plan" });
    ok(
      await dialog.getByLabel("Test wheel").isChecked() && !await dialog.getByLabel("Test press").isChecked(),
      "plays: " + role + ": Plan opens with what the practice has",
    );
    await dialog.getByLabel("Test press").click();
    await dialog.getByRole("button", { name: "Save plan" }).click();
    await t.p.getByText("Plan saved.").waitFor();
    ok(
      t.calls.find((c) => c.name === "coach_set_plan").values.p_plays.join() === "play-wheel,play-press" &&
        !await dialog.count(),
      "plays: " + role + ": ...and saves the plays in the order ticked",
    );
    await t.p.locator("#p-p-open .plan-note").getByText("Test press").waitFor();
    await done(t);
  }

  t = await page(browser, base, staff("admin", { plays: [] }), "#plays");
  const file = (name, text) => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });
  const input = t.p.getByLabel("Add plays from a file");
  await input.setInputFiles(file("a.json", "not a play"));
  await t.p.getByText("Couldn't read that file.").waitFor();
  const flat = (p) => ({ title: p.title, kind: p.kind, steps: p.body.steps });
  await input.setInputFiles(file("b.json", JSON.stringify({ plays: [flat(steps), flat(byBall)] })));
  await t.p.getByText("Saved 2 plays.").waitFor();
  const listed = (n) => t.p.waitForFunction((n) => document.querySelectorAll(".play-link").length === n, n);
  await listed(2); // the confirmation shows before the list has reloaded
  ok(
    t.calls.filter((c) => c.name === "coach_save_play")[1].values.p_body.steps.length === 2,
    "plays: a coach adds plays from a file, and one that can't be read says so",
  );
  await t.p.getByRole("button", { name: "Remove Test press" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await t.p.getByText("Play removed.").waitFor();
  await listed(1);
  ok(await t.p.getByRole("link", { name: /Test wheel/ }).isVisible(), "plays: ...and removes one");
  await done(t);

  // D4: Skills checklist — 3 tiers (Recreational Fundamentals, Intermediate, Competitive) + Goalie, self-checks, private coach notes.
  const skillFixture = {
    skills: [
      {
        id: "rec-eggbeater",
        tier: "recreational",
        category: "Legs",
        title: "Steady eggbeater",
        summary: "Hold steady hips.",
      },
      {
        id: "int-dribbling",
        tier: "intermediate",
        category: "Legs",
        title: "Head-up dribbling",
        summary: "Scan while swimming.",
      },
      {
        id: "comp-6on5",
        tier: "competitive",
        category: "Systems",
        title: "6-on-5 reads",
        summary: "Read the middle defender.",
      },
    ],
    statuses: { "rec-eggbeater": "working" },
    notes: { "rec-eggbeater": { note: "Keep knees wide on pivots.", updated_at: "2026-12-25T18:00:00Z" } },
  };
  t = await page(browser, base, fixtures({ skills: skillFixture }), "#skills");
  const sk = t.p.locator("#skills-page");
  await sk.waitFor();
  ok(
    /Steady eggbeater/.test(await sk.innerText()) &&
      /Coach note \(private\): Keep knees wide on pivots\./.test(await sk.innerText()) &&
      await sk.getByRole("button", { name: "Intermediate" }).isVisible() &&
      await sk.getByRole("button", { name: "Competitive" }).isVisible(),
    "skills: shows Recreational Fundamentals, private coach note, Intermediate, and Competitive tiers",
  );
  await sk.getByRole("button", { name: "Comfortable" }).click();
  await sk.getByText("1 of 1 comfortable").waitFor();
  ok(
    t.calls.some((c) => c.name === "set_my_skill_status" && c.values.p_status === "comfortable") &&
      /1 of 1 comfortable/.test(await sk.innerText()),
    "skills: player updates self-check status and sees updated progress count",
  );
  await sk.getByRole("button", { name: "Intermediate" }).click();
  ok(/Head-up dribbling/.test(await sk.innerText()), "skills: switches to Intermediate tier");
  await sk.getByRole("button", { name: "Competitive" }).click();
  ok(/6-on-5 reads/.test(await sk.innerText()), "skills: switches to Competitive tier");
  await done(t);
  t = await page(
    browser,
    base,
    staff("admin", {
      skills: skillFixture,
      findPlayers: [{ id: "u-pat", first_name: "Pat", last_name: "One" }],
    }),
    "#skills",
  );
  const csk = t.p.locator("#skills-page");
  await csk.waitFor();
  await csk.getByLabel("Search player for coach notes").fill("Pat");
  await csk.getByRole("button", { name: "Find player" }).click();
  await csk.getByRole("button", { name: "Pat One" }).click();
  await csk.getByText("Reviewing Pat One").waitFor();
  await csk.getByLabel("Coach note for Steady eggbeater").fill("Higher hips on pivot.");
  await csk.getByRole("button", { name: "Save note" }).click();
  await t.p.getByText("Private coach note saved.").waitFor();
  ok(
    t.calls.some((c) => c.name === "coach_set_skill_note" && c.values.p_player === "u-pat"),
    "skills: coach searches a player and saves a private skill note",
  );
  await done(t);
}
module.exports = { testPlays };
