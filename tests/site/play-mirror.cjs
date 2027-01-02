// Mirroring a play (site/play-mirror.js): the words, the cap numbers and the handedness cue, then the button on a play.
// Also holds every play in docs/plays to what the pool drawing and the 2 m rule allow.
const clubPlays = [
  ...require("../../docs/plays/tsunami-plays.json").plays,
  ...require("../../docs/plays/tsunami-plays-batches-1-2.json").plays,
];
const demoPlays = require("../../docs/plays/demo-playbook.json").plays;

const asSaved = ({ steps, lefty_wing, about, ...play }, id) => ({
  id,
  formation: "6v6",
  ...play,
  body: {
    steps,
    ...(lefty_wing ? { lefty_wing } : {}),
    ...(about ? { about } : {}),
  },
});

// The goal area reaches 2 m past each post. An attacker may be inside 2 m only outside it.
const inGoalArea = ([x, y]) => x > 83 && x < 636 && y < 117;

function demoProblems(play) {
  const defense = play.formation === "6v5" ? 5 : 6;
  const caps = [1, 2, 3, 4, 5, 6].concat(
    [1, 2, 3, 4, 5, 6].slice(0, defense).map((n) => "X" + n),
    "G",
  ).map(String);
  return play.steps.flatMap((step, i) => {
    const where = play.title + ", step " + (i + 1) + ": ";
    const missing = caps.filter((cap) => cap !== "G" && !step.at[cap]);
    const extra = Object.keys(step.at).filter((cap) => !caps.includes(cap));
    const inBox = Object.entries(step.at).filter(([cap, pt]) =>
      /^\d$/.test(cap) && inGoalArea(pt)
    );
    const points = [
      ...Object.values(step.at),
      ...(step.ball ? [step.ball] : []),
      ...(step.line || []),
    ];
    const outside = points.filter(([x, y]) =>
      !(x >= 0 && x <= 720 && y >= 0 && y <= 415)
    );
    return [
      ...missing.map((cap) => where + cap + " is missing"),
      ...extra.map((cap) => where + cap + " shouldn't be there"),
      ...inBox.map(([cap]) => where + cap + " is in the goal area"),
      ...outside.map((pt) => where + pt + " is outside the pool"),
    ];
  });
}

// Everyone in the drawing has something to do at every step, and the play explains itself to both sides, with sources.
const unexplained = (play) => [
  ...play.steps.flatMap((step, i) =>
    Object.keys(step.at).filter((spot) => !step.jobs?.[spot]).map((spot) =>
      `${play.title}, step ${i + 1}: ${spot}`
    )
  ),
  ...["why", "hope", "stop"].filter((part) => !play.about?.[part]).map((part) =>
    play.title + ": " + part
  ),
  ...(play.about?.sources?.length ? [] : [play.title + ": sources"]),
];

async function testPlayMirror({ browser, base, page, done, ok, fixtures }) {
  const problems = demoPlays.flatMap(demoProblems);
  ok(
    demoPlays.length === 6 && !problems.length,
    "play mirror: every demo play has both full teams, and no attacker in the goal area" +
      problems.map((p) => "\n    " + p).join(""),
  );

  const gaps = clubPlays.flatMap(unexplained);
  ok(
    clubPlays.length === 15 && !gaps.length,
    "plays: every club play says what each spot does on both sides, why it works and how to stop it" +
      gaps.map((p) => "\n    " + p).join(""),
  );

  const wing = asSaved(demoPlays.find((p) => p.lefty_wing), "demo-wing");
  const sixIn = asSaved({
    ...clubPlays.find((p) => p.title === "6 on 5: 6 in"),
    formation: "6v5",
  }, "six-in");
  let t = await page(
    browser,
    base,
    fixtures({ plays: [wing, sixIn] }),
    "#plays/six-in",
  );
  await t.p.locator(".play").waitFor();

  const swapped = await t.p.evaluate(async (texts) => {
    const { swapSides } = await import("/play-mirror.js");
    return texts.map(swapSides);
  }, [
    "Shoot right now.",
    "10 seconds left, so take the right shot.",
    "Make the right read right away.",
    "Is anyone left?",
    "Go right back out.",
    "Drive left.",
    "Top right, then the left post.",
    "Hold high on the right to keep X4 out.",
    "Drives left of set.",
    "A right-handed finisher or a strong lefty.",
  ]);
  ok(
    swapped.slice(0, 5).join("|") ===
        "Shoot right now.|10 seconds left, so take the right shot.|Make the right read right away.|Is anyone left?|Go right back out." &&
      swapped.slice(5).join("|") ===
        "Drive right.|Top left, then the right post.|Hold high on the left to keep X4 out.|Drives right of set.|A left-handed finisher or a strong righty.",
    "play mirror: swaps sides and hands, and leaves right now, seconds left and the right shot alone " +
      swapped,
  );

  const all = [...clubPlays, ...demoPlays].map((p) => asSaved(p, p.title));
  const mirrored = await t.p.evaluate(async (plays) => {
    const { mirrorPlay } = await import("/play-mirror.js");
    return plays.map((p) => ({
      once: mirrorPlay(p).play,
      twice: mirrorPlay(mirrorPlay(p).play).play,
    }));
  }, all);
  const shape = (p) =>
    JSON.stringify(
      p.body.steps.map((
        s,
      ) => [Object.entries(s.at).sort(), s.ball, s.line, s.shooter]),
    );
  ok(
    mirrored.every(({ twice }, i) => shape(twice) === shape(all[i])),
    "play mirror: mirroring twice brings every play back to where it started",
  );
  const byTitle = (title) =>
    mirrored[all.findIndex((p) => p.title === title)].once;
  const six = byTitle("6 on 5: 6 in"),
    one = clubPlays.find((p) => p.title === "6 on 5: 1 in");
  ok(
    six.title === one.title &&
      six.body.steps.every((step, i) =>
        step.say === one.steps[i].say && step.shooter === one.steps[i].shooter
      ) &&
      ["why", "hope", "stop"].every((part) =>
        six.body.about[part] === one.about[part]
      ),
    "play mirror: 6 in, mirrored, says word for word what 1 in says, and why it works",
  );
  const threeThree = byTitle("6 on 5: 3-3 Man-Up").body.steps[0].at;
  ok(
    threeThree["1"][0] < 100 && threeThree["6"][0] > 620 &&
      threeThree["3"][0] === 360,
    "play mirror: a 3-3 keeps its own numbers, with 1 still on the left wing",
  );

  const mirror = t.p.getByRole("button", { name: "Mirror", exact: true }),
    cue = t.p.locator("#hand-cue");
  const status = t.p.locator(".play").getByRole("status");
  ok(
    await mirror.getAttribute("aria-pressed") === "false" && !await cue.count(),
    "play mirror: starts as drawn",
  );
  await t.p.getByRole("group", { name: "Follow my spot" }).getByRole("button", {
    name: "6",
    exact: true,
  }).click();
  await t.p.getByRole("button", { name: "Next" }).click();
  await mirror.click();
  ok(
    await mirror.getAttribute("aria-pressed") === "true" &&
      await t.p.evaluate(() => document.activeElement.textContent) ===
        "Mirror" &&
      await t.p.locator(".play h2").innerText() === "6 on 5: 1 in" &&
      /Step 2 of 5/.test(await status.innerText()) &&
      /You're 1: Attack the pocket/.test(await status.innerText()) &&
      /Mirrored\s*The shot now comes from|Mirrored\s*Shots come from/.test(
        await cue.innerText(),
      ),
    "play mirror: keeps the step, follows the same player under the new number, and shows the handedness cue",
  );
  await t.p.getByRole("button", { name: "Quiz me" }).click();
  ok(
    /Quiz: 6 on 5: 1 in/.test(await t.p.locator("#play-quiz").innerText()),
    "play mirror: Quiz me asks about the mirrored play",
  );
  await t.p.getByRole("button", { name: "← Back to play" }).click();
  await mirror.click();
  ok(
    !await cue.count() &&
      await t.p.locator(".play h2").innerText() === "6 on 5: 6 in" &&
      /You're 6/.test(await status.innerText()),
    "play mirror: a second tap goes back",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({ plays: [wing, sixIn] }),
    "#plays/demo-wing",
  );
  const tag = t.p.locator("#hand-cue");
  await tag.waitFor();
  const drawn = await tag.innerText();
  await t.p.getByRole("button", { name: "Mirror", exact: true }).click();
  ok(
    /Lefty wing\s*Put a left-hander at 5\./.test(drawn) &&
      /Mirrored\s*Put a right-hander at 1\./.test(await tag.innerText()),
    "play mirror: a lefty wing play says who goes on the wing, both ways",
  );
  await done(t);

  const fx = fixtures({ plays: [] });
  fx.tables.profiles[0].role = "admin";
  t = await page(browser, base, fx, "#plays");
  await t.p.getByLabel("Add plays from a file").setInputFiles({
    name: "demo-playbook.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ plays: demoPlays })),
  });
  await t.p.getByText("Saved 6 plays.").waitFor();
  const saves = t.calls.filter((c) => c.name === "coach_save_play").map((c) =>
    c.values
  );
  ok(
    saves.map((s) => s.p_formation).join() === "6v6,6v6,6v5,6v6,6v6,6v6" &&
      saves.map((s) => s.p_body.lefty_wing === true).join() ===
        "false,false,false,false,false,true",
    "play mirror: the demo playbook loads from its file, lefty wing tag included",
  );
  const edit = t.p.locator("#play-editor"), title = wing.title;
  await t.p.getByRole("button", { name: "Edit " + title }).click();
  await edit.waitFor();
  const lefty = edit.getByLabel("Best with a left-hander on the right wing");
  const warnY = await edit.locator(".editor-box-warn").getAttribute("y");
  const wasTagged = await lefty.isChecked() &&
    /Put a left-hander at 5\./.test(
      await edit.locator("#hand-cue").innerText(),
    );
  await edit.getByRole("button", { name: "Mirror L/R" }).click();
  ok(
    wasTagged && warnY === "61" && !await lefty.count() &&
      /Put a right-hander at 1\./.test(
        await edit.locator("#hand-cue").innerText(),
      ) &&
      await edit.getByLabel("Job for 5").inputValue() ===
        "Stay wide on the right wing.",
    "play mirror: the editor mirrors the lefty wing, its cue and the jobs, and marks the goal box at the top",
  );
  await edit.getByRole("button", { name: "Undo", exact: true }).click();
  await edit.getByLabel("What happens in this step").fill("Ball at 2.");
  await edit.getByRole("button", { name: "Save play" }).click();
  await t.p.getByText("Play saved.").waitFor();
  const kept = t.calls.filter((c) => c.name === "coach_save_play").pop().values;
  ok(
    kept.p_body.lefty_wing === true && kept.p_body.steps[0].at["2"][0] === 185,
    "play mirror: Undo takes the mirror back, and saving keeps the lefty wing tag",
  );
  await done(t);
}
module.exports = { testPlayMirror };
