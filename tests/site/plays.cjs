const { keepSignIn } = require("./harness.cjs");
const starterPlays = require("../../docs/plays/tsunami-plays-batches-1-2.json");

// Plays: the plan on a practice, the Plays page, following a spot, and the coaches' tools. The plays here are made up:
// the club's never go in this repo. Who may see them, and what a play may hold, is in tests/db_test.sql ("plays:").
const steps = {
  id: "play-wheel",
  title: "Test wheel",
  kind: "steps",
  body: {
    steps: [
      {
        say: "1 has the ball.",
        at: { 1: [100, 315], 2: [500, 315] },
        ball: [126, 325],
        jobs: { 1: "Look for 2." },
      },
      {
        say: "Pass and shoot.",
        at: { 1: [100, 215], 2: [400, 215], X1: [300, 165] },
        ball: [126, 225],
        line: [[126, 225], [390, 235], [360, 45]],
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
        at: { 1: [120, 215], 6: [620, 215], X1: [160, 185] },
        jobs: { X1: "Wait." },
      },
      {
        name: "6",
        at: { 1: [120, 215], 6: [620, 215], X1: [320, 185] },
        ball: [594, 225],
        jobs: { X1: "Drop." },
      },
    ],
  },
};

const editorOf = (t) => t.p.locator("#play-editor");
async function testPlays(
  { browser, base, page, done, ok, fixtures, practice },
) {
  const plays = [steps, byBall];
  const mover = (p, spot) =>
    p.locator(".mover").filter({ hasText: new RegExp("^" + spot + "$") })
      .evaluate((g) => ({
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
    /Plays: Test press, Test wheel$/.test((await plan.innerText()).trim()) &&
      await t.p.locator(".plan-note").count() === 1,
    "plays: a practice's card lists its plan in order, and other practices show none",
  );
  const snap = starterPlays.plays.find((p) => p.title.includes("Fast Snap"));
  ok(
    snap?.steps.length === 3 &&
      snap.steps.every((step) => step.at["1"][0] < 100) &&
      snap.steps[2].at["3"][0] > 360 && snap.steps[2].at["6"][0] < 360,
    "plays: Fast Snap keeps cap 1 on the left and both posts on their respective sides",
  );
  await plan.click();
  await t.p.locator("#plan-plays").getByRole("link", { name: "Test wheel" })
    .click();
  const play = t.p.locator(".play"),
    button = (name) => play.getByRole("button", { name, exact: true });
  await play.waitFor();
  const status = play.getByRole("status");
  ok(
    /Step 1 of 2/.test(await status.innerText()) &&
      /1 has the ball\./.test(await status.innerText()) &&
      await button("Back").isDisabled() && (await mover(t.p, "X1")).gone,
    "plays: a play opens at its first step, with only the players in it",
  );
  await button("1").click();
  ok(
    /You're 1: Look for 2\./.test(await status.innerText()) &&
      (await mover(t.p, "2")).dim &&
      !(await mover(t.p, "1")).dim,
    "plays: Follow my spot says what it does and fades the others",
  );
  await button("Next").click();
  ok(
    /You're 1: follow the drawing\./.test(await status.innerText()) &&
      await button("Next").isDisabled() &&
      (await mover(t.p, "1")).at === "transform:translate(100px,215px)" &&
      !(await mover(t.p, "X1")).gone &&
      await play.locator("polyline").count() === 1 &&
      /Step 2 of 2\. Pass and shoot\./.test(
        await play.locator("svg").getAttribute("aria-label"),
      ),
    "plays: Next moves the players, draws the shot and tells screen readers",
  );
  await button("Play").click();
  ok(
    /Step 1 of 2/.test(await status.innerText()) &&
      await button("Pause").isVisible(),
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
  await t.p.getByRole("group", { name: "Follow my spot" }).getByRole("button", {
    name: "X1",
  }).click();
  ok(
    /You're X1: Drop\./.test(
      await t.p.locator(".play").getByRole("status").innerText(),
    ) &&
      (await mover(t.p, "X1")).at === "transform:translate(320px,185px)" &&
      await t.p.getByRole("group", { name: "Follow my spot" }).getByRole(
          "button",
        ).count() === 1,
    "plays: tapping who has the ball moves everyone, and only spots with a job can be followed",
  );
  await t.p.getByRole("link", { name: "← Plays" }).click();
  await t.p.locator(".play-list").waitFor();
  ok(
    await t.p.getByRole("link", { name: /Test wheel\s*2 steps/ }).isVisible() &&
      !await t.p.locator("#coach-plays").count(),
    "plays: a player sees the list and no Club tools",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({ plays, playsClosed: true }),
    "#plays/play-wheel",
  );
  await t.p.getByText("Plays open up after your first practice.").waitFor();
  ok(
    !t.calls.some((c) => c.name === "play_details") &&
      !await t.p.locator(".play").count(),
    "plays: someone new is told when plays open, and nothing about the play",
  );
  await done(t);

  const staff = (role, over) => {
    const fx = fixtures({
      tables: { practices: [practice("p-open", 2)] },
      plays: [steps],
      ...over,
    });
    fx.tables.profiles[0].role = role;
    return fx;
  };
  for (
    const [role, tools] of [["admin", /Club tools/], [
      "coach",
      /Roster and attendance/,
    ]]
  ) {
    t = await page(
      browser,
      base,
      staff(role, { plays, plans: { "p-open": ["play-wheel"] } }),
      "#practices",
    );
    await t.p.locator("#p-p-open").getByRole("button", { name: tools }).click();
    await t.p.getByRole("button", { name: "Plan", exact: true }).click();
    const dialog = t.p.getByRole("dialog", { name: "Plan" });
    ok(
      await dialog.getByRole("checkbox", { name: "Test wheel" }).isChecked() &&
        !await dialog.getByRole("checkbox", { name: "Test press" }).isChecked(),
      "plays: " + role + ": Plan opens with what the practice has",
    );
    await dialog.getByRole("checkbox", { name: "Test press" }).click();
    await dialog.getByRole("button", { name: "Save plan" }).click();
    await t.p.getByText("Plan saved.").waitFor();
    ok(
      t.calls.find((c) => c.name === "coach_save_plan").values.p_plan.plays
            .join() === "play-wheel,play-press" &&
        !await dialog.count(),
      "plays: " + role + ": ...and saves the plays in the order ticked",
    );
    await t.p.locator("#p-p-open .plan-note").getByText("Test press").waitFor();
    await done(t);
  }

  t = await page(browser, base, staff("admin", { plays: [] }), "#plays");
  const file = (name, text) => ({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  const input = t.p.getByLabel("Add plays from a file");
  await input.setInputFiles(file("a.json", "not a play"));
  await t.p.getByText("Couldn't read that file.").waitFor();
  const flat = (p) => ({ title: p.title, kind: p.kind, steps: p.body.steps });
  await input.setInputFiles(
    file("b.json", JSON.stringify({ plays: [flat(steps), flat(byBall)] })),
  );
  await t.p.getByText("Saved 2 plays.").waitFor();
  const listed = (n) =>
    t.p.waitForFunction(
      (n) => document.querySelectorAll(".play-link").length === n,
      n,
    );
  await listed(2); // the confirmation shows before the list has reloaded
  ok(
    t.calls.filter((c) => c.name === "coach_save_play")[1].values.p_body.steps
      .length === 2,
    "plays: a coach adds plays from a file, and one that can't be read says so",
  );
  await t.p.getByRole("button", { name: "Remove Test press" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await t.p.getByText("Play removed.").waitFor();
  await listed(1);
  ok(
    await t.p.getByRole("link", { name: /Test wheel/ }).isVisible(),
    "plays: ...and removes one",
  );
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
    notes: {
      "rec-eggbeater": {
        note: "Keep knees wide on pivots.",
        updated_at: "2026-12-25T18:00:00Z",
      },
    },
  };
  t = await page(browser, base, fixtures({ skills: skillFixture }), "#skills");
  const sk = t.p.locator("#skills-page");
  await sk.waitFor();
  ok(
    /Steady eggbeater/.test(await sk.innerText()) &&
      /Private note: Keep knees wide on pivots\./.test(await sk.innerText()) &&
      await sk.getByRole("button", { name: "Intermediate", exact: true })
        .isVisible() &&
      await sk.getByRole("button", { name: "Competitive", exact: true })
        .isVisible(),
    "skills: shows Recreational Fundamentals, private coach note, Intermediate, and Competitive tiers",
  );
  await sk.getByRole("button", { name: "Comfortable" }).click();
  await sk.getByText("1 of 1 comfortable").waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "set_my_skill_status" && c.values.p_status === "comfortable"
    ) &&
      /1 of 1 comfortable/.test(await sk.innerText()),
    "skills: player updates self-check status and sees updated progress count",
  );
  await sk.getByRole("button", { name: "Intermediate", exact: true }).click();
  ok(
    /Head-up dribbling/.test(await sk.innerText()),
    "skills: switches to Intermediate tier",
  );
  await sk.getByRole("button", { name: "Competitive", exact: true }).click();
  ok(
    /6-on-5 reads/.test(await sk.innerText()),
    "skills: switches to Competitive tier",
  );
  await done(t);
  t = await page(
    browser,
    base,
    staff("admin", {
      skills: skillFixture,
      staff: true,
      videoClips: [{
        id: "clip-egg",
        target_kind: "skill",
        target_id: "rec-eggbeater",
        title: "Eggbeater drill",
        url: "https://example.test/eggbeater",
      }],
      findPlayers: [{ id: "u-pat", first_name: "Pat", last_name: "One" }],
    }),
    "#skills",
  );
  const csk = t.p.locator("#skills-page");
  await csk.waitFor();
  await csk.getByLabel("Search for a player to write notes about").fill("Pat");
  await csk.getByRole("button", { name: "Find player" }).click();
  await csk.getByRole("button", { name: "Pat One" }).click();
  await csk.getByText("Reviewing Pat One").waitFor();
  await csk.getByLabel("Private note for Steady eggbeater").fill(
    "Higher hips on pivot.",
  );
  await csk.getByRole("button", { name: "Save note" }).click();
  await t.p.getByText("Private note saved.").waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "coach_set_skill_note" && c.values.p_player === "u-pat"
    ),
    "skills: coach searches a player and saves a private skill note",
  );
  const removeClip = csk.getByRole("button", {
    name: "Remove clip Eggbeater drill",
  });
  await removeClip.click();
  const clipDialog = t.p.getByRole("dialog", { name: "Remove video clip?" });
  await clipDialog.getByRole("button", { name: "Keep" }).click();
  ok(
    await removeClip.isVisible() &&
      !(t.calls.some((c) => c.name === "coach_remove_video_clip")),
    "video clips: keeping a clip leaves the link and skips the delete request",
  );
  await removeClip.click();
  await clipDialog.getByRole("button", { name: "Remove clip" }).click();
  await t.p.getByText("Video clip removed.", { exact: true }).waitFor();
  await removeClip.waitFor({ state: "hidden" });
  ok(
    t.calls.some((c) =>
      c.name === "coach_remove_video_clip" && c.values.p_id === "clip-egg"
    ) &&
      !(await csk.getByRole("link", { name: /Watch: Eggbeater drill/ })
        .count()),
    "video clips: confirming removal refreshes the matching skill links",
  );
  await done(t);

  // D6: Swim sets & drills: swims with a clock, swims on your own, drills, scrimmage rules and arm's-length mode.
  t = await page(browser, base, {}, "#sets");
  const sets = t.p.locator("#swim-sets");
  await sets.waitFor();
  ok(
    await sets.locator(".swim-card").count() === 9 &&
      /Lip Sprint for Your Life/.test(await sets.innerText()) &&
      await sets.getByRole("button", { name: "Goalie", exact: true })
        .isVisible(),
    "swim-sets: opens on the swims for a whole practice without requiring sign-in",
  );
  ok(
    (await sets.getByRole("group", { name: "Show" }).getByRole("button")
          .allInnerTexts()).join() ===
        "At practice,On your own,Drills,Scrimmages" &&
      !await sets.getByRole("button", { name: /Dryland|Competitive/ }).count(),
    "swim-sets: four parts, without the levels the swims replaced, and workouts on land are only in Train at home",
  );
  const written = sets.locator(".swim-written");
  ok(
    /20 sprints each, in pairs with one ball/.test(await written.innerText()),
    "swim-sets: a written set for whoever leads practice comes first",
  );
  const mixes = new Set();
  for (let i = 0; i < 3; i++) {
    const text = await written.innerText();
    if (/5 × .*the ball/.test(text) && /5 × .*no ball/.test(text)) {
      mixes.add(text);
    }
    await written.getByRole("button", { name: "Show different sprints" })
      .click();
  }
  ok(
    mixes.size === 3 && mixes.has(await written.innerText()),
    "swim-sets: there are three mixes of sprints, and each has some with a ball and some without",
  );
  await written.getByRole("button", { name: "Endurance" }).click();
  await written.getByRole("button", { name: "20 min" }).click();
  await written.getByRole("button", { name: "30 m", exact: true }).click();
  ok(
    /5 × 120 on 3:20/.test(await written.innerText()) &&
      /240 easy/.test(await written.innerText()),
    "swim-sets: the written set changes with the time, what to work on and the pool length",
  );
  await t.p.evaluate(() => {
    window.copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (text) => (window.copied = text, Promise.resolve()) },
    });
  });
  await written.getByRole("button", { name: "Copy the set" }).click();
  await written.getByText("Copied.", { exact: false }).waitFor();
  ok(
    /^Endurance set, 20 minutes\n• 240 easy\n• 5 × 120/.test(
      await t.p.evaluate(() => window.copied),
    ),
    "swim-sets: the written set copies as plain text",
  );
  await written.getByRole("button", { name: "25 yd" }).click();
  const sprint = sets.locator("#swim-sprint");
  await sprint.getByRole("button", { name: "10", exact: true }).click();
  ok(
    /5 min/.test(await sprint.innerText()),
    "swim-sets: fewer sprints take less time",
  );
  await sprint.locator("canvas").waitFor();
  await sprint.getByText("How it works").click();
  ok(
    await sprint.getByText(/Don't hold the wall or push off it/).isVisible() &&
      await sprint.getByText("Swim every other sprint", { exact: false })
        .isVisible(),
    "swim-sets: a swim says how it works, and how to make it easier",
  );
  await sprint.getByRole("button", { name: "Start Lip Sprint for Your Life" })
    .click();
  const swim = t.p.getByRole("dialog", { name: "Lip Sprint for Your Life" });
  await swim.waitFor();
  const call = swim.locator(".home-beat");
  ok(
    await call.innerText() === "Get ready",
    "swim timer: it starts with time to get ready",
  );
  await swim.getByRole("button", { name: "Skip" }).click();
  ok(
    await call.innerText() === "Group A" &&
      /Next, group B: straight/.test(await swim.innerText()) &&
      await swim.getAttribute("data-light") === "pink",
    "swim timer: group A goes, and it says that group B is next",
  );
  await swim.getByRole("button", { name: "Skip" }).click();
  ok(
    await call.innerText() === "Group B" &&
      await swim.getAttribute("data-light") === "blue",
    "swim timer: group B goes right after, in its own color",
  );
  for (let i = 0; i < 20; i++) {
    await swim.getByRole("button", { name: "Skip" }).click();
  }
  await swim.waitFor({ state: "detached" });
  ok(
    await sprint.getByText(/done in 5 minutes/).isVisible(),
    "swim timer: after ten sprints each, it ends and says so on the card",
  );
  const swims = await t.p.evaluate(async () => {
    const [{ TEAM_SWIMS, swimSeconds }, { timed }, { timeline }] = await Promise
      .all([
        import("/team-sets.js?v=__BUILD__"),
        import("/team-swims.js?v=__BUILD__"),
        import("/home-classes.js?v=__BUILD__"),
      ]);
    const wrong = [];
    for (const s of TEAM_SWIMS) {
      for (const n of s.sizes?.of || [1]) {
        const beats = timeline(timed(s, n)),
          all = beats.reduce((sum, b) => sum + b.seconds, 0);
        if (all !== swimSeconds(s, n)) {
          wrong.push(`${s.id} ${n}: ${all} seconds, not ${swimSeconds(s, n)}`);
        }
      }
      // USA Water Polo: 5 to 15 seconds of hard work, with as much rest for each person.
      for (const part of s.parts(s.sizes?.usual ?? 1)) {
        const hard = s.kind.startsWith("warm-up") ||
            ["cool-down", "endurance"].includes(s.kind) || s.id === "swim-relay"
          ? 0
          : part.work;
        const shares = part.turns.every((x) => s.turns[x].group) &&
          part.turns.length === 2;
        if (hard > 15 || hard && !shares && part.rest < hard) {
          wrong.push(`${s.id}: ${part.title} has too little rest`);
        }
      }
    }
    return wrong;
  });
  ok(
    !swims.length,
    "swims: the times add up, and everyone rests as long as they sprint" +
      swims.map((x) => "\n  " + x),
  );
  await sets.getByRole("button", { name: "On your own" }).click();
  ok(
    await sets.getByRole("link", { name: "Open Train at home" }).getAttribute(
          "href",
        ) === "#at-home" &&
      /match this pool length/.test(await sets.innerText()),
    "swim-sets: swimming on your own links to Train at home and says distances match the pool",
  );
  await sets.getByRole("button", { name: "Large text" }).click();
  ok(
    await sets.evaluate((el) => el.classList.contains("deck-big")),
    "swim-sets: Large text toggles larger high-contrast deck mode",
  );
  await sets.getByRole("button", { name: "At practice" }).click();
  ok(
    await sets.locator(".swim-card details:not([open])").count() === 0,
    "swim-sets: Large text opens how every swim works",
  );
  await done(t);

  // A link can open one part or one swim, and the page follows when the address changes.
  t = await page(browser, base, {}, "#sets/goalie");
  const linked = t.p.locator("#swim-sets");
  await linked.getByRole("heading", { name: "Goalie legs & corner lunges" })
    .waitFor();
  await t.p.evaluate(() => location.hash = "#sets/drills");
  await linked.getByRole("heading", { name: "Monkey in the middle" }).waitFor();
  await t.p.evaluate(() => location.hash = "#sets/dryland");
  await linked.getByRole("heading", { name: "Opening Number" }).waitFor();
  await t.p.evaluate(() => location.hash = "#sets/swim-chase");
  await linked.locator("#swim-chase details[open]").waitFor();
  ok(
    true,
    "swim-sets: a link opens one part or one swim, and one that isn't there opens the first",
  );
  await done(t);

  // D6 offline: opening offline.html#sets auto-opens swim sets and offers a back-to-schedule button.
  const off = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await keepSignIn(off);
  await off.goto(base + "/offline.html#sets");
  await off.locator("#swim-sets").waitFor();
  ok(
    /Opening Number/.test(await off.locator("#swim-sets").innerText()) &&
      await off.getByRole("button", { name: "← Back to schedule" }).isVisible(),
    "swim-sets: offline page auto-opens #sets with a back-to-schedule button",
  );
  await off.getByRole("button", { name: "Goalie", exact: true }).click();
  ok(
    await off.getByRole("heading", { name: "Goalie legs & corner lunges" })
      .isVisible(),
    "swim-sets: opens the goalie conditioning set offline",
  );
  await off.getByRole("button", { name: "← Back to schedule" }).click();
  ok(
    await off.getByRole("button", { name: "Open swim sets & drills" })
      .isVisible(),
    "swim-sets: offline back button returns to the saved schedule view",
  );
  await off.close();

  // D3: Position quizzes — multiple choice on both step and ball plays, plus Tap the pool mode.
  const quizSteps = {
    ...steps,
    id: "play-quiz-wheel",
    body: {
      steps: [
        steps.body.steps[0],
        { ...steps.body.steps[1], jobs: { 2: "Shoot.", X1: "Drop to set." } },
      ],
    },
  };
  const quizByBall = {
    ...byBall,
    id: "play-quiz-press",
    body: {
      steps: [
        ...byBall.body.steps,
        {
          name: "1",
          at: { 1: [120, 215], 6: [620, 215], X1: [160, 185] },
          ball: [146, 225],
          jobs: { X1: "Press." },
        },
      ],
    },
  };
  const quizPlays = [steps, byBall, quizSteps, quizByBall];
  t = await page(
    browser,
    base,
    fixtures({ plays: quizPlays }),
    "#plays/play-wheel",
  );
  await t.p.locator(".play").waitFor();
  ok(
    !await t.p.getByRole("button", { name: "Quiz me" }).count(),
    "plays: hides Quiz me when a play has fewer than 3 distinct spot jobs",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({ plays: quizPlays }),
    "#plays/play-quiz-wheel",
  );
  await t.p.locator(".play").waitFor();
  await t.p.getByRole("button", { name: "Quiz me" }).click();
  const quiz = t.p.locator("#play-quiz");
  await quiz.waitFor();
  ok(
    /Question 1 of 3/.test(await quiz.innerText()) &&
      await quiz.getByRole("button", { name: "Look for 2." }).isVisible() &&
      await quiz.getByRole("button", { name: "Shoot." }).isVisible(),
    "plays: Quiz me opens auto-generated multiple-choice questions for a step play",
  );
  await quiz.getByRole("button", { name: "Look for 2." }).click();
  ok(
    /Right!/.test(await quiz.getByRole("status").innerText()),
    "plays: answering a quiz question reveals immediate feedback",
  );
  await quiz.getByRole("button", { name: "Next question" }).click();
  await quiz.getByRole("button", { name: "Shoot." }).click();
  await quiz.getByRole("button", { name: "Next question" }).click();
  await quiz.getByRole("button", { name: "Drop to set." }).click();
  await quiz.getByRole("button", { name: "See score" }).click();
  ok(
    /You got 3 of 3 right on Test wheel\./.test(
      await quiz.getByRole("status").innerText(),
    ),
    "plays: finishing a quiz shows the local score",
  );
  await quiz.getByRole("button", { name: "Try again" }).click();
  await quiz.getByRole("button", { name: "Tap the pool" }).click();
  ok(
    /Tap where 1 moves next\./.test(await quiz.innerText()),
    "plays: Tap the pool switches to spatial movement questions",
  );
  await quiz.locator("svg.quiz-pool").scrollIntoViewIfNeeded();
  const poolBox = await quiz.locator("svg.quiz-pool").boundingBox();
  await t.p.mouse.click(
    poolBox.x + poolBox.width * (100 / 720),
    poolBox.y + poolBox.height * (215 / 415),
  );
  ok(
    /Right!/.test(await quiz.getByRole("status").innerText()),
    "plays: tapping the destination on the pool scores right",
  );
  await quiz.getByRole("button", { name: "← Back to play" }).click();
  await t.p.locator(".play").waitFor();
  ok(
    await t.p.locator(".play").isVisible(),
    "plays: Back to play returns to the diagram",
  );
  await done(t);

  // Both sides have jobs, so a wrong answer comes from the same side.
  const sides = {
    ...steps,
    id: "play-sides",
    body: {
      steps: [{
        at: {
          1: [100, 215],
          2: [300, 215],
          X1: [140, 185],
          X2: [320, 185],
          X3: [500, 185],
          X4: [600, 185],
        },
        jobs: {
          X1: "Press.",
          1: "Pass.",
          2: "Drive.",
          X2: "Drop.",
          X3: "Switch.",
          X4: "Block.",
        },
      }],
    },
  };
  t = await page(
    browser,
    base,
    fixtures({ plays: [sides] }),
    "#plays/play-sides",
  );
  await t.p.getByRole("button", { name: "Quiz me" }).click();
  const sided = t.p.locator("#play-quiz");
  await sided.getByRole("button", { name: "X1", exact: true }).click();
  ok(
    await sided.getByRole("button", { name: "Switch." }).isVisible() &&
      !await sided.getByRole("button", { name: "Pass." }).count(),
    "plays: a question about a defender offers other defenders' jobs, not the attackers'",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({ plays: quizPlays }),
    "#plays/play-quiz-press",
  );
  await t.p.locator(".play").waitFor();
  await t.p.getByRole("button", { name: "Quiz me" }).click();
  await t.p.locator("#play-quiz").waitFor();
  ok(
    /Ball is at/.test(await t.p.locator("#play-quiz").innerText()) &&
      !await t.p.locator("#play-quiz").getByRole("button", {
        name: "Tap the pool",
      }).count(),
    "plays: by-ball plays quiz by who has the ball without Tap the pool mode",
  );
  await done(t);
  // Why a play works: shown under it, mirrored with it, kept by the editor and by a play file.
  const about = {
    why: "2 gets the ball on the left post.\nX1 has two players to cover.",
    hope: "X1 stays with 1.",
    stop: "Take 2 early.\nCall the switch.",
    note: "The drawing is ours.",
    sources: [
      {
        name: "A book",
        by: "Someone",
        link: "https://example.org/book",
        backs: "The switch.",
        read: "2027-01-01",
      },
      {
        name: "A talk",
        by: "Someone else",
        backs: "The pass.",
        read: "2027-01-01",
      },
    ],
  };
  const explained = {
    ...steps,
    formation: "6v6",
    body: { steps: steps.body.steps, about },
  };
  t = await page(
    browser,
    base,
    fixtures({ plays: [explained] }),
    "#plays/play-wheel",
  );
  const reason = t.p.locator(".play-about");
  await reason.waitFor();
  ok(
    (await reason.locator("h3").allInnerTexts()).join("|") ===
        "Why it works|What we want them to do|If another team runs it on us" &&
      await reason.locator("h3 ~ p").count() === 2 &&
      await reason.locator("ul").last().locator("li").count() === 2,
    "plays: a play says why it works, what we want them to do and how to stop it",
  );
  await reason.getByText("Where this comes from").click();
  ok(
    await reason.getByRole("link", { name: /A book/ }).getAttribute("href") ===
        "https://example.org/book" &&
      await reason.getByText("The drawing is ours.").isVisible(),
    "plays: ...and where that comes from",
  );
  await t.p.getByRole("button", { name: "Mirror", exact: true }).click();
  ok(
    /4 gets the ball on the right post\.\s*X5 has two/.test(
      await reason.innerText(),
    ) &&
      /A book/.test(await reason.textContent()),
    "plays: Mirror turns the explanation around too",
  );
  await done(t);

  t = await page(
    browser,
    base,
    staff("admin", { plays: [explained] }),
    "#plays",
  );
  await t.p.getByRole("button", { name: "Edit Test wheel" }).click();
  const explain = t.p.locator("#play-editor");
  await explain.getByLabel("What we want them to do").fill(
    "  X1 follows 1 out.\n\nNobody talks. ",
  );
  await explain.getByRole("button", { name: "Remove A talk" }).click();
  await explain.getByRole("button", { name: "Mirror L/R" }).click();
  const turned = await explain.getByLabel("Why it works").inputValue();
  await explain.getByRole("button", { name: "Undo", exact: true }).click();
  await explain.getByRole("button", { name: "Save play" }).click();
  await t.p.getByText("Play saved.").waitFor();
  const keptAbout =
    t.calls.find((c) => c.name === "coach_save_play").values.p_body.about;
  ok(
    /^4 gets the ball on the right post/.test(turned) &&
      keptAbout.why === about.why && keptAbout.note === about.note &&
      keptAbout.hope === "X1 follows 1 out.\nNobody talks." &&
      keptAbout.sources.map((s) => s.name).join() === "A book",
    "plays: the editor changes the explanation, takes a source out, and Undo turns a mirrored one back",
  );
  await t.p.getByLabel("Add plays from a file").setInputFiles({
    name: "play.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        title: "From a file",
        kind: "steps",
        steps: steps.body.steps,
        about,
      }),
    ),
  });
  await t.p.getByText("Saved 1 play.").waitFor();
  ok(
    t.calls.filter((c) => c.name === "coach_save_play").pop().values.p_body
      .about.stop === about.stop,
    "plays: a play file brings its explanation along",
  );
  await done(t);

  // D2: coach play editor (create, template, + Step, Mirror L/R, quick job, preview, save, edit)
  t = await page(browser, base, staff("admin", { plays: [steps] }), "#plays");
  await t.p.getByRole("button", { name: "New play", exact: true }).click();
  const editor = t.p.locator("#play-editor");
  await editor.waitFor();
  const starterAtTop =
    await editor.locator('.editor-cap[data-spot="1"]').getAttribute("style") ===
      "transform:translate(55px,160px)" &&
    await editor.locator(".box-mark").getAttribute("d") ===
      "M83 117V61H636V117";
  await editor.getByLabel("Play name").fill("Test 6-in");
  await editor.getByRole("button", { name: "6-on-6 (Umbrella)" }).click();
  await editor.getByRole("button", { name: "+ Step" }).click();
  await editor.getByLabel("What happens in this step").fill("Drive left.");
  await editor.getByRole("button", { name: "Curl up." }).click();
  await editor.getByRole("button", { name: "Mirror L/R" }).click();
  ok(
    await editor.getByLabel("What happens in this step").inputValue() ===
        "Drive right." &&
      await editor.getByLabel("Job for 5").inputValue() === "Curl up.",
    "plays: editor adds steps and Mirror L/R flips left/right text and positions",
  );
  ok(
    starterAtTop,
    "plays: the 6-on-5 starter puts cap 1 on the left and marks the goal box at the top",
  );
  await editor.getByRole("button", { name: "Preview", exact: true }).click();
  await editor.locator(".play").waitFor();
  await editor.getByRole("button", { name: "Back to edit" }).click();
  await editor.getByRole("button", { name: "Preview quiz" }).click();
  await editor.locator("#play-quiz").waitFor();
  await editor.getByRole("button", { name: "Back to edit" }).click();
  await editor.getByRole("button", { name: "Save play" }).click();
  await t.p.getByText("Play saved.").waitFor();
  const savedCall = t.calls.find((c) => c.name === "coach_save_play");
  ok(
    savedCall && savedCall.values.p_title === "Test 6-in" &&
      savedCall.values.p_formation === "6v6" &&
      savedCall.values.p_allow_replace === false &&
      savedCall.values.p_body.steps.length === 2,
    "plays: a coach builds, previews, and saves a new play with formation in the editor",
  );
  await t.p.getByRole("button", { name: "Edit Test wheel" }).click();
  await editor.waitFor();
  await editor.getByLabel("Play name").fill("Test wheel v2");
  await editor.getByRole("button", { name: "6-on-5", exact: true }).click();
  await editor.getByRole("button", { name: "Save play" }).click();
  await t.p.getByText("Play saved.").waitFor();
  const renameCall = t.calls.filter((c) => c.name === "coach_save_play")[1];
  ok(
    renameCall && renameCall.values.p_id === "play-wheel" &&
      renameCall.values.p_title === "Test wheel v2" &&
      renameCall.values.p_formation === "6v5",
    "plays: ...and edits, renames by p_id, and updates formation on an existing play",
  );
  await done(t);

  // Undo takes back one thing at a time, starter layouts and drawn arrows included.
  t = await page(browser, base, staff("admin", { plays: [] }), "#plays");
  await t.p.getByRole("button", { name: "New play", exact: true }).click();
  const un = editorOf(t);
  await un.waitFor();
  const undoBtn = un.getByRole("button", { name: "Undo", exact: true });
  const pressed = () =>
    un.locator('button[aria-pressed="true"]').evaluateAll((all) =>
      all.map((b) => b.textContent).join()
    );
  const start = await pressed();
  // The phone's fixed bar can cover the pool, so bring it to the middle first.
  const centerPool = () =>
    un.locator(".editor-pool").evaluate((el) =>
      el.scrollIntoView({ block: "center" })
    );
  await centerPool();
  const spot3 = await un.locator('.editor-cap[data-spot="3"]').evaluate((g) => {
    const m = g.getScreenCTM();
    return [m.e, m.f];
  });
  await t.p.mouse.click(...spot3);
  ok(
    await un.locator(".editor-cap.selected").getAttribute("data-spot") ===
        "3" && await undoBtn.isDisabled(),
    "play editor: tapping a cap to pick it leaves nothing to undo",
  );
  await un.getByRole("button", { name: "6-on-6 (Umbrella)" }).click();
  const umbrella = await pressed();
  await undoBtn.click();
  ok(
    umbrella !== start && await pressed() === start,
    "play editor: Undo after a starter layout brings the old formation back too",
  );
  await un.getByRole("button", { name: "+ Step" }).click();
  await un.getByRole("button", { name: "Draw arrow" }).click();
  await centerPool();
  await un.locator(".editor-pool").click({ position: { x: 60, y: 90 } });
  await un.locator(".editor-pool").click({ position: { x: 120, y: 120 } });
  await un.getByRole("button", { name: "Done arrow" }).click();
  const drawn = await un.locator("polyline").count();
  await un.getByRole("button", { name: "Clear arrow" }).click();
  const gone = await un.locator("polyline").count();
  await undoBtn.click();
  const back = await un.locator("polyline").count();
  await undoBtn.click();
  ok(
    drawn > gone && back === drawn &&
      await un.locator("polyline").count() === gone &&
      await un.locator('[data-k="step:1"]').count() === 1,
    "play editor: Undo brings back a cleared arrow, and takes back a drawn one without the step before it",
  );
  await done(t);

  // Wave 4 PR 14: the editor by keyboard alone, and caps told apart by shape and ring as well as color.
  t = await page(browser, base, staff("admin", { plays: [] }), "#plays");
  await t.p.getByRole("button", { name: "New play", exact: true }).click();
  await editorOf(t).waitFor();
  const ed = editorOf(t), key = (k) => t.p.keyboard.press(k);
  const cap = (spot) => ed.locator('.editor-cap[data-spot="' + spot + '"]');
  const heard = () => ed.getByRole("status").first().innerText();
  const focused = () => t.p.evaluate(() => document.activeElement.dataset.k);
  const marks = (spot) =>
    cap(spot).locator(".cap-mark").evaluateAll((all) =>
      all.map((m) =>
        m.tagName + (m.getAttribute("stroke-dasharray") ? " dashed" : "")
      ).join()
    );
  ok(
    await marks("1") === "" && await marks("2") === "circle" &&
      await marks("X1") === "rect dashed" &&
      /Double ring: posts · Dashed square: defense/.test(await ed.innerText()),
    "caps: the posts have a double ring and defense a dashed square, and the key says so",
  );
  await cap("2").focus();
  ok(
    await ed.getByLabel("Job for 2").isVisible() &&
      await focused() === "pool:2" &&
      /^Player 2, center, between 2 m and 5 m \(243, 160\)$/.test(
        await cap("2").getAttribute("aria-label"),
      ),
    "keyboard play editor: moving to a cap picks it, names it and says where it is",
  );
  await key("ArrowRight");
  await key("Shift+ArrowUp");
  for (let i = 0; i < 4; i++) await key("Shift+ArrowUp");
  ok(
    await cap("2").getAttribute("style") ===
        "transform:translate(245px,110px)" &&
      await focused() === "pool:2" &&
      /^Player 2: center, inside 2 m \(245, 110\)\. Note: Player 2 is inside the 2m goal box/
        .test(await heard()) &&
      await ed.locator(".editor-hint", {
        hasText: "Player 2 is inside the 2m goal box",
      }).isVisible(),
    "keyboard play editor: arrow keys move a cap 2, Shift moves it 10, and going into the goal box is announced",
  );
  await ed.getByRole("button", { name: "Undo", exact: true }).focus();
  await key("Enter");
  ok(
    await cap("2").getAttribute("style") ===
        "transform:translate(243px,160px)" && await focused() === "step:0",
    "keyboard play editor: one Undo takes back the whole move, and focus stays in the editor",
  );
  await cap("1").focus();
  await key("Enter");
  ok(
    await focused() === "pool:aim" && /^Point 1: left/.test(await heard()),
    "keyboard play editor: Enter on a cap starts an arrow there and moves to aiming",
  );
  await key("Shift+ArrowRight");
  await key("Enter");
  await cap("3").focus();
  await key(" ");
  await key("Escape");
  ok(
    await focused() === "pool:1" &&
      await heard() === "Arrow finished with 3 points." &&
      await ed.locator("polyline").getAttribute("points") ===
        "55,160 65,160 479,160",
    "keyboard play editor: Enter adds a point where it aims or at another cap, and Escape goes back to the first cap",
  );
  await ed.getByRole("button", { name: "Clear arrow" }).click();
  await cap("4").focus();
  await key("Enter");
  await key("Escape");
  ok(
    await heard() === "No arrow drawn." &&
      !await ed.locator("polyline").count() &&
      !await ed.getByRole("button", { name: "Clear arrow" }).count(),
    "keyboard play editor: Escape after one point leaves no arrow",
  );
  await ed.getByRole("button", { name: "+ Step" }).focus();
  await key("Enter");
  ok(
    await t.p.evaluate(() => document.activeElement.textContent) === "+ Step",
    "keyboard play editor: a button keeps focus after the editor redraws",
  );
  await cap("5").focus(); // photographed with its ring showing
  await done(t);

  // Training for someone who hasn't been to a practice: five buttons, and a short page behind each.
  t = await page(browser, base, { hist: { totals: { came: 0 } } }, "#training");
  const hub = t.p.locator("#training-hub"),
    part = t.p.locator("#training-part");
  await hub.waitFor();
  const names = () => hub.locator("b").allInnerTexts();
  ok(
    (await names()).join() ===
      "Learn the game,In the water,On land,Your position,Level up",
    "training: someone new has five buttons, with Learn the game first",
  );
  for (
    const [button, pages] of [
      ["In the water", ["Swim sets & drills", "Past practice plans"]],
      ["On land", ["Train at home", "Body care"]],
      ["Learn the game", [
        "New player guide",
        "Skills checklist",
        "Game lessons",
        "Rules guide",
        "Plays & quizzes",
        "Watch a game like a player",
      ]],
    ]
  ) {
    await hub.getByRole("link", { name: button }).click();
    await t.p.getByRole("heading", { name: button, exact: true }).waitFor();
    ok(
      (await part.locator("b").allInnerTexts()).join() === pages.join(),
      "training: what is in " + button,
    );
    await t.p.getByRole("link", { name: "← Training" }).click();
    await hub.waitFor();
  }
  await done(t);
}
module.exports = { testPlays };
