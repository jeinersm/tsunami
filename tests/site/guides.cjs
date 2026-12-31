// The goalie guide and body care (goalie-guide.js, body-care.js): every chapter opens, the tools and the game work with a
// keyboard, the timers run, and the Player Development Committee can mark a chapter as checked.
async function testGuides({ browser, base, page, done, ok, coachOnly }) {
  const guide = (t, open) => t.p.locator(`#guide[data-open="${open}"]`).waitFor();
  const go = async (t, hash) => {
    await t.p.evaluate((h) => location.hash = h, hash);
    await guide(t, hash.includes("/") ? hash : hash + "/");
  };

  // Signed out, from Training, through every chapter with Next.
  let t = await page(browser, base, {}, "#training");
  await t.p.locator("#training-hub").getByRole("link", { name: /Goalie guide/ }).click();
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
  ok(chapters.length === 8 && new Set(seen).size === 8, "goalie guide: Next goes through all eight chapters");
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
  const play = async (saves) => {
    for (let shot = 1; shot <= 10; shot++) {
      await t.p.clock.runFor(60);
      if (shot <= saves) {
        await t.p.getByRole("button", { name: "High left" }).focus();
        await t.p.keyboard.press("Enter");
      }
      await t.p.clock.runFor(3600);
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
  const drawn = await t.p.locator("#guide .guide-glide").evaluate((
    g,
  ) => [g.textContent, g.querySelectorAll("*").length]);
  await t.p.getByRole("button", { name: "Tiara" }).click();
  ok(
    drawn[0] === "1" && drawn[1] > await t.p.locator("#guide .guide-glide *").count(),
    "goalie guide: what the goalie wears is drawn, and changes",
  );
  ok(
    await t.p.evaluate(() => localStorage.getItem("tsunami.goalie")) === '{"best":10,"wear":"tiara"}',
    "goalie guide: the best score and the outfit are kept on this device",
  );

  await go(t, "goalie/warm-up");
  await t.p.getByRole("button", { name: "Start the warm-up" }).click();
  const now = t.p.locator(".home-now");
  await t.p.clock.runFor(61000);
  ok((await now.locator("h3").innerText()) === "Post to post", "goalie guide: the warm-up moves on by itself");
  await now.getByRole("button", { name: "Pause" }).click();
  const paused = await now.getByRole("timer").innerText();
  await t.p.clock.runFor(20000);
  ok(await now.getByRole("timer").innerText() === paused, "goalie guide: a paused warm-up waits");
  for (let i = 0; i < 8; i++) await now.getByRole("button", { name: "Skip" }).click();
  ok((await now.innerText()).includes("Done!"), "goalie guide: the warm-up says when it's over");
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
    doctor.length === 7 && new Set(doctor).size === 7 && doctor.every((d) => d.startsWith("See a doctor")),
    "body care: every part of the body says when to see a doctor",
  );
  await body.locator(".guide-spot").nth(2).click();
  ok(await body.locator(".guide-big").innerText() === "Ears", "body care: tapping the swimmer picks that part");
  for (const chapter of ["looks", "back", "day"]) await go(t, "body-care/" + chapter);
  await t.p.getByRole("button", { name: "After", exact: true }).click();
  ok(
    await t.p.getByRole("button", { name: "Start the 8-minute stretch" }).isVisible(),
    "body care: after practice has a stretch with a timer",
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
