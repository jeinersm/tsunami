// The goalie guide and body care (goalie-guide.js, body-care.js): every chapter opens, the tools and the game work with a
// keyboard, the timers run, and the Player Development Committee can mark a chapter as checked.
const { fastTurns } = require("./guide-turns.cjs");
const { stopClock } = require("./harness.cjs");

async function testGuides({ browser, base, page, done, ok, coachOnly }) {
  const guide = (t, open) => t.p.locator(`#guide[data-open="${open}"]`).waitFor();
  const go = async (t, hash) => {
    await t.p.evaluate((h) => location.hash = h, hash);
    await guide(t, hash.includes("/") ? hash : hash + "/");
  };

  // Signed out, from Training, through every chapter with Next.
  let t = await page(browser, base, {}, "#training/position");
  await t.p.locator("#training-part").getByRole("link", { name: /Goalie guide/ }).click();
  await guide(t, "goalie/");
  const chapters = await t.p.locator("#guide .play-link").evaluateAll((links) => links.map((a) => a.hash));
  await t.p.locator("#guide .play-link").first().click();
  const seen = [];
  for (const hash of chapters) {
    await guide(t, hash.slice(1));
    seen.push(await t.p.locator("#guide .page-title").innerText());
    const next = t.p.locator(".guide-step", { hasText: "Next" });
    if (await next.count()) await next.click();
  }
  ok(chapters.length === 15 && new Set(seen).size === 15, "goalie guide: Next goes through all fifteen chapters");
  ok(
    await t.p.evaluate(() => document.activeElement.matches("#guide .page-title") && scrollY === 0),
    "goalie guide: a new chapter starts at the top, and the keyboard's place is its title",
  );

  await go(t, "goalie/stand");
  const says = () => t.p.locator(".guide-says").innerText();
  const share = async () => Number(/(\d+)%/.exec(await says())?.[1] || 100);
  await t.p.getByRole("button", { name: "Ball at 1" }).click();
  const moving = await share();
  ok((await says()).includes("near post"), "goalie guide: with the ball on the wing, it says to stay by the near post");
  await t.p.getByRole("button", { name: "Stay in the middle" }).click();
  ok(moving > await share(), "goalie guide: moving with the ball covers more of the goal than staying in the middle");
  const before = await says(), box = await t.p.locator(".guide-drag").boundingBox();
  await t.p.mouse.move(box.x + 60, box.y + 120);
  await t.p.mouse.down();
  await t.p.mouse.move(box.x + box.width / 2, box.y + box.height - 20, { steps: 3 });
  await t.p.mouse.up();
  ok(await says() !== before, "goalie guide: dragging the ball changes how much is covered");

  await go(t, "goalie/five-six");
  const ball = () => t.p.locator(".guide-drag > g").last().getAttribute("transform");
  const started = await ball();
  await t.p.getByRole("button", { name: "Pass it" }).click();
  await t.p.waitForFunction(
    (was) => [...document.querySelectorAll(".guide-drag > g")].at(-1).getAttribute("transform") !== was,
    started,
  );
  ok(true, "goalie guide: with a player down, the ball goes around and the goalie moves with it");

  await go(t, "goalie/shout");
  const quiz = t.p.locator(".guide-quiz");
  await quiz.getByRole("button", { name: "Somebody get that" }).click();
  ok(
    (await quiz.getByRole("status").innerText()).startsWith("Not that one.") &&
      await quiz.locator(".guide-right").innerText() === '✓ "Four\'s open! Go, Dana!"',
    "goalie guide: a wrong answer shows the right one and says why",
  );
  for (const answer of ["Drop!", "Go! Left!", "The left"]) {
    await quiz.locator(".guide-next").click();
    await quiz.getByRole("button", { name: answer }).click();
  }
  await quiz.locator(".guide-next").click();
  ok(await quiz.locator("h3").innerText() === "3 of 4", "goalie guide: the quiz ends with how many were right");
  await done(t);

  // The game on a clock the test moves: every shot goes high left.
  t = await page(browser, base, {}, "#goalie/ten", "", async (p) => {
    await p.clock.install();
    await p.addInitScript(() => Math.random = () => 0);
  });
  await guide(t, "goalie/ten");
  await stopClock(t.p);
  const play = async (saves) => {
    for (let shot = 1; shot <= 10; shot++) {
      await t.p.clock.fastForward(60);
      if (shot <= saves) {
        await t.p.getByRole("button", { name: "High left" }).focus();
        await t.p.keyboard.press("Enter");
      }
      // The ball gets there, then the next shot. Jumping there draws only a few pictures of the goalie.
      await t.p.clock.fastForward(2200);
      await t.p.clock.fastForward(1600);
    }
  };
  await t.p.getByRole("button", { name: "Start", exact: true }).click();
  await play(3);
  const end = t.p.locator(".home-cheer");
  ok(
    (await end.innerText()).includes("Everyone's invited") && !await end.locator(".home-drops").count(),
    "goalie guide: three saves out of ten end the game with a joke title and no confetti",
  );
  await end.getByRole("button", { name: "I need an excuse" }).click();
  ok(await end.getByRole("status").innerText() !== "", "goalie guide: it has an excuse ready");
  await t.p.getByRole("button", { name: "Ten more" }).click();
  await play(10);
  ok(
    (await end.innerText()).includes("boa and tiara and cape") && await end.locator(".home-drops").count() === 1,
    "goalie guide: ten saves win everything the goalie can wear",
  );
  // The boa is the only pink thing on the goalie.
  const pink = () =>
    t.p.locator("#guide .guide-stage canvas").evaluate((c) => {
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      let many = 0;
      for (let i = 0; i < data.length; i += 4) many += data[i] > 210 && data[i + 1] < 150 && data[i + 2] > 140;
      return many;
    });
  for (let i = 0; i < 8; i++) await t.p.clock.fastForward(100); // back to the middle of the goal
  const cape = await pink();
  // On a slow phone the goalie waits between drawings, but what someone taps still shows right away.
  await t.p.evaluate(() => {
    const real = performance.now.bind(performance);
    let more = 0;
    performance.now = () => real() + (more += 60);
  });
  await t.p.clock.fastForward(100);
  await t.p.getByRole("button", { name: "Tiara" }).click();
  await t.p.clock.fastForward(100);
  ok(cape > 5 * await pink(), "goalie guide: what the goalie wears is drawn, and changes");
  ok(
    await t.p.evaluate(() => localStorage.getItem("tsunami.goalie")) === '{"best":10,"wear":"tiara"}',
    "goalie guide: the best score and the outfit are kept on this device",
  );

  await go(t, "goalie/warm-up");
  await t.p.getByRole("button", { name: "Start the warm-up" }).click();
  const now = t.p.locator("#home-class");
  // The class waits for someone who is away for over 3 seconds, so this goes in small jumps.
  for (let i = 0; i < 30; i++) await t.p.clock.fastForward(2800);
  ok((await now.locator("h3").innerText()) === "Post to post", "goalie guide: the warm-up moves on by itself");
  await now.getByRole("button", { name: "Pause" }).click();
  const paused = await now.getByRole("timer").innerText();
  await t.p.clock.fastForward(20000);
  ok(await now.getByRole("timer").innerText() === paused, "goalie guide: a paused warm-up waits");
  await now.getByRole("button", { name: "Leave" }).click();
  ok(
    !(await now.count()) && await t.p.evaluate(() => document.activeElement.textContent === "Start the warm-up"),
    "goalie guide: leaving the warm-up goes back to its button",
  );
  await t.p.getByRole("button", { name: "Start the warm-up" }).click();
  for (let i = 0; i < 18; i++) await now.getByRole("button", { name: "Skip" }).click();
  ok(
    await t.p.locator("#goalie-warm-up").getByRole("heading", { name: "You're warm." }).isVisible() &&
      !(await now.count()),
    "goalie guide: the warm-up says when it's over",
  );

  await go(t, "goalie/practice");
  const half = t.p.locator("#goalie-practice"), spent = [];
  for (const who of ["Just me", "Another goalie", "Two shooters"]) {
    await half.getByRole("button", { name: who }).click();
    const minutes = await half.locator("h4 small").allInnerTexts();
    spent.push(minutes.reduce((sum, m) => sum + parseInt(m), 0));
  }
  ok(spent.join() === "30,30,30", "goalie guide: each goalie practice adds up to 30 minutes " + spent);

  await go(t, "goalie/test");
  const corners = t.p.locator("#goalie-test-corners"), passes = t.p.locator("#goalie-test-passes");
  await corners.getByRole("button", { name: "Start the clock" }).click();
  await t.p.clock.fastForward(21000);
  await corners.getByRole("button", { name: "Stop" }).click();
  const timed = parseFloat(await corners.getByLabel("Your time, in seconds").inputValue());
  await corners.getByRole("button", { name: "Save" }).click();
  await corners.getByText(/^Your best: /).waitFor();
  ok(timed >= 21 && timed < 30, "goalie guide: the clock fills in the time for ten corners " + timed);
  const score = async (on, hit) => {
    await passes.getByLabel("Landed on the board").fill(on);
    await passes.getByLabel("Only hit it").fill(hit);
    await passes.getByRole("button", { name: "Save" }).click();
  };
  await score("15", "6");
  ok(await passes.getByRole("alert").isVisible(), "goalie guide: more than 20 passes isn't saved");
  await score("5", "6");
  await score("4", "2");
  await go(t, "goalie/practice");
  await go(t, "goalie/test");
  ok(
    await passes.getByText("Your best: 21 of 60 points").isVisible() && await passes.locator("li b").count() === 2,
    "goalie guide: passes are scored, and the results are still there later",
  );
  await passes.getByRole("button", { name: /^Delete .*21 of 60/ }).click();
  ok(
    await passes.getByText("Your best: 14 of 60 points").isVisible(),
    "goalie guide: deleting a result changes the best one",
  );
  // Another tab saves a time while this one is open: saving here keeps both.
  await t.p.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("goalie-tests"));
    const all = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify([...all, { id: "corners", day: "2027-01-01", score: 19.5 }]));
  });
  await score("3", "1");
  await go(t, "goalie/practice");
  await go(t, "goalie/test");
  ok(
    await corners.getByText("Your best: 19.5 seconds").isVisible() && await passes.locator("li b").count() === 2,
    "goalie guide: saving keeps what another tab saved",
  );
  await passes.getByRole("button", { name: /^Delete .*10 of 60/ }).click();
  // A browser with no room left: nothing says Saved or goes away, and what was typed stays.
  await t.p.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await score("6", "1");
  ok(
    await passes.getByText("write it down: 19 of 60 points").isVisible() &&
      await passes.getByLabel("Landed on the board").inputValue() === "6" &&
      await passes.locator("li b").count() === 1 && !await passes.getByText("Saved:").isVisible(),
    "goalie guide: a result the browser can't keep isn't called saved",
  );
  await passes.getByRole("button", { name: /^Delete / }).click();
  ok(
    await passes.getByText("Nothing changed.").isVisible() && await passes.locator("li b").count() === 1,
    "goalie guide: a result the browser can't delete stays in the list",
  );
  await done(t);

  t = await page(browser, base, {}, "#body-care/head");
  await guide(t, "body-care/head");
  const body = t.p.locator("#body-parts");
  ok(
    (await body.innerText()).includes("Call 911"),
    "body care: a link to the head opens there, with when to call 911",
  );
  const parts = body.getByRole("group", { name: "Part of the body" }).getByRole("button");
  const doctor = [];
  for (let i = 0; i < await parts.count(); i++) {
    await parts.nth(i).click();
    doctor.push(await body.locator(".msg.warn").innerText());
  }
  ok(
    doctor.length === 8 && new Set(doctor).size === 8 && doctor.every((d) => d.startsWith("See a doctor")),
    "body care: every part of the body says when to see a doctor",
  );
  await body.locator(".guide-spot").nth(2).click({ force: true }); // the swimmer never holds quite still
  ok(await body.locator(".guide-big").innerText() === "Ears", "body care: tapping the swimmer picks that part");
  for (const chapter of ["looks", "back", "comeback", "throwing"]) await go(t, "body-care/" + chapter);
  await t.p.getByRole("slider").fill("100");
  ok(
    /about 120 is a small step up.*More than 160 is a big jump/s.test(await t.p.locator("#guide").innerText()),
    "body care: the throwing chapter works out a small step up and a big jump",
  );
  await t.p.locator("#sources summary").click();
  ok(
    await t.p.locator("#sources a[href^='https://']").count() === 6 &&
      await t.p.locator("#sources").getByText("We read it").count() === 0,
    "body care: a chapter lists where its advice comes from, without the day we read it",
  );
  await go(t, "body-care/shoulder-check");
  const check = t.p.locator("#shoulder-check"), title = () => check.locator("h3").innerText();
  for (const say of ["Same as usual", "Same as usual", "It hurts", "Tighter or weaker"]) {
    await check.getByRole("button", { name: say }).click();
  }
  ok(await title() === "Don't throw tonight.", "body care: one move that hurts means no throwing tonight");
  await check.getByRole("button", { name: "Check again" }).click();
  for (let i = 0; i < 4; i++) await check.getByRole("button", { name: "Same as usual" }).click();
  ok(await title() === "Go play.", "body care: four moves that feel the same as usual means go play");
  await go(t, "body-care/day");
  await t.p.getByRole("button", { name: "After", exact: true }).click();
  const stretches = await t.p.locator("#guide .home-pick").evaluateAll((links) => links.map((a) => a.hash));
  await t.p.locator("#guide .home-pick").first().click();
  await t.p.locator('#at-home[data-open="wring"]').getByRole("button", { name: "Start stretching" }).waitFor();
  ok(
    stretches.join() === "#at-home/wring,#at-home/loose",
    "body care: the stretches after practice are the ones in Train at home, and open there",
  );
  await go(t, "body-care");
  ok(
    await t.p.getByRole("link", { name: /For trans and nonbinary players/ }).getAttribute("href") === "#at-home/trans",
    "body care: a row leads to the part of Train at home for trans and nonbinary players",
  );
  await done(t);

  // Hands and elbows that flip over in a blink. Still pictures can't show it.
  t = await page(browser, base, {}, "#goalie");
  const turns = await fastTurns(t.p);
  ok(
    !turns.found.length && turns.PARTS.length > 7 && turns.SIGNALS.length > 4,
    `guides: no hand or elbow flips over between poses${turns.found.length ? ": " + turns.found.join(", ") : ""}`,
  );
  ok(
    !turns.through.length,
    `guides: the referee's arms don't go through each other${
      turns.through.length ? ": " + turns.through.join(", ") : ""
    }`,
  );
  await done(t);

  // The mark the committee gives a chapter.
  t = await page(browser, base, { ...coachOnly(), canMark: true }, "#goalie/first");
  await guide(t, "goalie/first");
  await t.p.getByRole("button", { name: "Mark as checked: Goalie guide: First time in goal" }).click();
  await t.p.locator("#guide .coach-read", { hasText: "✓ Checked by Tsunami" }).waitFor();
  ok(true, "goalie guide: the Player Development Committee can mark a chapter as checked");
  await done(t);
}
module.exports = { testGuides };
