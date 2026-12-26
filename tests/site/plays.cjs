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

  // D6: Swim sets & dryland — Recreational Fundamentals, Intermediate, Competitive, Dryland, Drill bank + Arm's-length mode.
  t = await page(browser, base, {}, "#sets");
  const sets = t.p.locator("#swim-sets");
  await sets.waitFor();
  ok(
    /Pool warm-up & hip pivots/.test(await sets.innerText()) &&
      await sets.getByRole("button", { name: "Intermediate" }).isVisible() &&
      await sets.getByRole("button", { name: "Competitive" }).isVisible(),
    "swim-sets: opens on Recreational Fundamentals without requiring sign-in",
  );
  await sets.getByRole("button", { name: "Competitive" }).click();
  ok(/Explosive polo quickness/.test(await sets.innerText()), "swim-sets: switches to Competitive sets");
  await sets.getByRole("button", { name: "Dryland" }).click();
  ok(/12-minute pool-deck AMRAP/.test(await sets.innerText()), "swim-sets: shows Dryland circuits");
  await sets.getByRole("button", { name: "Arm's-length text" }).click();
  ok(
    await sets.evaluate((el) => el.classList.contains("deck-big")),
    "swim-sets: Arm's-length text toggles larger high-contrast deck mode",
  );
  await done(t);

  // D6 offline: opening offline.html#sets auto-opens swim sets and offers a back-to-schedule button.
  const off = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await off.goto(base + "/offline.html#sets");
  await off.locator("#swim-sets").waitFor();
  ok(
    /Pool warm-up & hip pivots/.test(await off.locator("#swim-sets").innerText()) &&
      await off.getByRole("button", { name: "← Back to schedule" }).isVisible(),
    "swim-sets: offline page auto-opens #sets with a back-to-schedule button",
  );
  await off.getByRole("button", { name: "← Back to schedule" }).click();
  ok(
    await off.getByRole("button", { name: "Open swim sets & dryland" }).isVisible(),
    "swim-sets: offline back button returns to the saved schedule view",
  );
  await off.close();
}
module.exports = { testPlays };
