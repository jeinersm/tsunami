// The rules guide (rules-guide.js): every play has an answer, a reason and a rule number, the plays and the signals work with a
// keyboard, and the page to read before refereeing opens with no signal.
const { keepSignIn } = require("./harness.cjs");
const fs = require("fs");
const path = require("path");

/** rules-words.js without the browser, so every play can be read. */
const words = () =>
  import(
    "data:text/javascript," +
      encodeURIComponent(fs.readFileSync(path.join(__dirname, "../../site/rules-words.js"), "utf8"))
  );

async function testRules({ browser, base, page, done, ok }) {
  const { LEVELS, CALLS, GRABS, SIGNAL_PARTS, CHANGES, DIFFERENCES, ASKED } = await words();
  const plays = LEVELS.flatMap((l) => l.plays.map((p) => ({ ...p, level: l.id })));
  const signals = SIGNAL_PARTS.flatMap((x) => x.signals.map((s) => s.key));
  const wrong = plays.filter((p) =>
    !p.why || !/^(WP|Appendix [AB],) ?\d/.test(p.rule) || !(p.answers ? p.answers[p.right] : CALLS[p.right]) ||
    !(p.scene || p.pool) ||
    p.signals.some((s) => s !== "none" && !signals.includes(s.split(":")[0]))
  ).map((p) => p.id);
  ok(
    !wrong.length && plays.length === 45,
    `rules: 45 plays each have an answer, a reason, a rule and a signal ${wrong}`,
  );
  // White has the ball in every play, so a foul by Blue points one way and a foul by White the other.
  const shown = { blue: "foul", white: "turnover", out: "exclusion", pen: "penalty" };
  const other = plays.filter((p) => shown[p.right] && !p.signals.some((s) => s.split(":")[0] === shown[p.right]));
  ok(!other.length, `rules: the referee's signal is the one for the call ${other.map((p) => p.id)}`);
  ok(new Set(plays.map((p) => p.level + p.id)).size === plays.length, "rules: no two plays share an address");
  ok(
    Object.values(GRABS).every((g) => CALLS[g.call] && g.rule) && ASKED.every((q) => q.a && q.rule) &&
      DIFFERENCES.every((d) =>
        d.rows.every((r) =>
          /World Aquatics/.test(r.rule) && (/USA Water Polo/.test(r.rule) || r.usa === "The event decides")
        )
      ),
    "rules: every answer and every difference abroad says which rule it comes from",
  );
  ok(
    CHANGES.every((c) => !c.play || plays.some((p) => c.play === p.level + "/" + p.id)),
    "rules: every 2027 change leads to a play that exists",
  );

  // From Training, through every chapter with Next.
  let t = await page(browser, base, {}, "#training/learn");
  const guide = (open) => t.p.locator(`#guide[data-open="rules/${open}"]`).waitFor();
  const go = async (hash) => {
    await t.p.evaluate((h) => location.hash = h, "rules/" + hash);
    await guide(hash.split("/")[0]);
  };
  await t.p.locator("#training-part").getByRole("link", { name: /Rules guide/ }).click();
  await guide("");
  const chapters = await t.p.locator("#guide .play-link").evaluateAll((links) => links.map((a) => a.hash));
  await t.p.locator("#guide .play-link").first().click();
  const seen = [], broken = [];
  for (const hash of chapters) {
    await guide(hash.split("/")[1]);
    if ((await t.p.locator("#guide").innerText()).includes("[object")) broken.push(hash);
    seen.push(await t.p.locator("#guide .page-title").innerText());
    const next = t.p.locator(".guide-step", { hasText: "Next" });
    if (await next.count()) await next.click();
  }
  ok(
    chapters.length === 11 && new Set(seen).size === 11 && !broken.length,
    `rules: Next goes through all eleven chapters, and each one is drawn in full${broken.length ? ": " + broken : ""}`,
  );

  // The same grab, with three things to change.
  await go("decide");
  const call = () => t.p.locator(".rules-call").innerText();
  ok(await call() === "No foul", "rules: grabbing someone who holds the ball outside 6 meters is no foul");
  const pick = (name) => t.p.locator("#what-if").getByRole("button", { name, exact: true }).click();
  await pick("Just about to");
  ok(await call() === "Kickout", "rules: before they have it, the same grab is a kickout");
  await pick("Inside 6 m");
  ok(await call() === "Penalty shot", "rules: inside 6 meters, facing the goal, it's a penalty shot");
  ok(
    await t.p.evaluate(() => document.activeElement.textContent === "Inside 6 m"),
    "rules: the keyboard's place stays on the answer that was changed",
  );
  await pick("Back to it");
  ok(await call() === "Kickout", "rules: with their back to the goal, it's a kickout again");

  // A play: a wrong answer, then a right one, then the end of the level.
  const first = LEVELS[0].plays[0], quiz = t.p.locator(".guide-quiz");
  const answer = (p) => p.answers ? p.answers[p.right] : CALLS[p.right].name;
  const miss = (p) => (p.answers || Object.values(CALLS).map((c) => c.name)).find((x) => x !== answer(p));
  await go(LEVELS[0].id);
  await quiz.getByRole("button", { name: miss(first), exact: true }).click();
  ok(
    await quiz.locator(".guide-ask").innerText() === "Not that one." &&
      await quiz.locator(".guide-right").innerText() === "✓ " + answer(first) &&
      (await quiz.getByRole("status").innerText()).includes(first.rule),
    "rules: a wrong call shows the right one, why, and the rule",
  );
  ok(
    await t.p.evaluate(() => document.activeElement.matches(".guide-ask")),
    "rules: after a call, the keyboard's place is the result",
  );
  for (const p of LEVELS[0].plays.slice(1)) {
    await quiz.locator(".guide-next").click();
    await quiz.getByRole("button", { name: answer(p), exact: true }).click();
  }
  await quiz.locator(".guide-next").click();
  ok(await quiz.locator("h3").innerText() === "8 of 9", "rules: the level ends with how many were called right");
  ok(
    await t.p.evaluate(() => JSON.parse(localStorage.getItem("tsunami.rules")).length) === 8,
    "rules: only the plays called right are saved",
  );
  await t.p.evaluate(() => location.hash = "rules");
  await guide("");
  ok(await t.p.getByText("8 of 45 plays called right on this device.").isVisible(), "rules: the cover counts them");
  const notChecked = "No referee has checked this guide yet";
  ok(
    await t.p.locator("#guide .msg").innerText().then((x) => x.startsWith(notChecked)),
    "rules: the cover says no referee has checked it",
  );

  await go(`${plays[20].level}/${plays[20].id}`);
  ok(await quiz.locator(".guide-ask").innerText() === plays[20].title, "rules: a play has its own address");
  ok(
    await t.p.locator("#guide .muted", { hasText: notChecked }).isVisible(),
    "rules: a page opened by itself says so too",
  );

  // On a foul the lower arm reaches to the right, and on a turnover to the left. The ball has to be on that side of the
  // referee, all the way from the goal line to the middle.
  const astray = await t.p.evaluate(async () => {
    const { afterPlay } = await import("/signal-pool.js?v=__BUILD__");
    return [["foul", [2, 3, 5, 9, 12]], ["turnover", [0.6, 2, 5, 9, 12]]].flatMap(([signal, all]) =>
      all.filter((meters) => {
        const pool = afterPlay(signal, [0, meters]),
          ball = pool.querySelector("circle[r='12']").getAttribute("cx"),
          referee = pool.querySelector(".signal-who").getAttribute("x");
        return ball - referee > 0 !== (signal === "foul");
      }).map((meters) => `${signal} at ${meters} m`)
    );
  });
  ok(!astray.length, `rules: the lower arm points toward the ball, however close to the goal it is ${astray}`);
  await go("signals");
  await t.p.getByRole("button", { name: "Penalty shot", exact: true }).click();
  ok(
    await t.p.locator("#guide .panel h3").first().innerText() === "Penalty shot",
    "rules: picking a signal says what it means",
  );
  await t.p.getByRole("button", { name: "Guess the call" }).click();
  await quiz.locator(".guide-answers .btn").first().click();
  ok(await quiz.locator(".guide-right").count() === 1, "rules: guessing a signal shows the right one");

  await go("abroad");
  await t.p.locator("summary", { hasText: "Masters tournaments" }).click();
  ok(await t.p.getByText("Halftime").last().isVisible(), "rules: each group of differences opens");
  await t.p.locator("summary", { hasText: "Where this comes from" }).click();
  const links = await t.p.locator("#sources a").evaluateAll((all) =>
    all.map((a) => [a.protocol, a.rel, a.target].join(" "))
  );
  ok(
    links.length >= 3 && links.every((l) => l === "https: noopener noreferrer _blank"),
    "rules: the sources are links to the rulebooks",
  );
  await done(t);

  // Before a scrimmage, with no signal.
  const off = await browser.newPage();
  await keepSignIn(off);
  await off.goto(base + "/offline.html#rules/scrimmage");
  await off.getByRole("heading", { name: "Before you referee a scrimmage" }).waitFor();
  ok(await off.getByText(notChecked).count() === 1, "rules: the page with no signal says so once");
  await off.getByRole("button", { name: "← Back to schedule" }).click();
  ok(
    await off.getByRole("button", { name: "Open Before you referee a scrimmage" }).isVisible(),
    "rules: the page to read before a scrimmage opens with no signal, and goes back to the schedule",
  );
  await off.close();

  // With Reduce Motion on, the play is a still picture of the moment that matters.
  t = await page(browser, base, {}, "#rules");
  await t.p.emulateMedia({ reducedMotion: "reduce" });
  await t.p.evaluate((id) => location.hash = "rules/" + id, LEVELS[0].id);
  await t.p.locator(".guide-quiz").waitFor();
  ok(
    await t.p.getByRole("button", { name: "Slow" }).count() === 0,
    "rules: with motion off, nothing offers to slow it down",
  );
  // Long enough for it to be drawn, then again for it to move if it's going to.
  const drawn = () => t.p.locator(".guide-stage canvas").first().evaluate((c) => c.toDataURL());
  await t.p.waitForTimeout(500);
  const before = await drawn();
  await t.p.waitForTimeout(500);
  ok(before === await drawn(), "rules: with motion off, the picture holds still");
  await done(t);
}
module.exports = { testRules };
