// "On your own" in Swim sets & drills: a missed practice, six weeks of extra, every swim, and Tsunami Swim's practices.
const { done, ok, page } = require("./harness.cjs");

exports.testSoloSwims = async ({ browser, base }) => {
  // A Saturday, at 8 AM in San Francisco.
  let t = await page(browser, base, {}, "#sets/solo", "", (p) => p.clock.install({ time: "2027-01-09T16:00:00Z" }));
  const solo = t.p.locator(".solo-swims"), card = solo.locator("[data-swim=missed]");
  await card.waitFor();
  const name = await card.locator("h3").innerText(), steps = await card.locator(".set-steps").innerText();
  ok(
    /29 min|30 min/.test(await card.innerText()) && /eggbeater/.test(steps),
    "on your own: a missed practice has one swim",
  );
  await solo.getByRole("button", { name: "40 min" }).click();
  ok(
    await card.locator("h3").innerText() === name && /2 × 100/.test(await card.innerText()),
    "on your own: more time makes the same swim longer",
  );
  await t.p.getByRole("button", { name: "30 m", exact: true }).click();
  ok(/2 × 120 on 3:20/.test(await card.innerText()), "on your own: it matches the pool length");
  await t.p.getByRole("button", { name: "25 yd" }).click();

  await card.getByRole("button", { name: /without the timer/ }).click();
  await solo.getByText("Logged. Good work.").waitFor();
  const logged = () => t.p.evaluate(() => JSON.parse(localStorage.getItem("tsunami.home_program")).log);
  ok((await logged())[0].title === name, "on your own: a swim without the timer goes in the Train at home log");
  await solo.getByRole("button", { name: "Undo" }).click();
  ok(!(await logged()).length && !await solo.locator("#solo-count").count(), "on your own: ...and can be taken back");

  const them = solo.locator("#tsunami-swim");
  ok(/Today, 9 AM at King Pool/.test(await them.innerText()), "on your own: it shows Tsunami Swim's next practice");
  ok(
    /san-francisco-tsunami-aquatics$/.test(
      await them.getByRole("link", { name: "Sign up on Mindbody" }).getAttribute("href"),
    ),
    "on your own: the sign-up button opens their page on Mindbody",
  );
  const first = them.locator('[data-join="first"]'), member = them.locator('[data-join="member"]');
  ok(
    !(await first.locator("ol").isVisible()) && !(await member.locator("ol").isVisible()),
    "on your own: joining steps start closed",
  );
  await first.locator("summary").click();
  ok(
    (await first.locator("li").count()) === 7 && /not a phone/.test(await first.innerText()) &&
      !(await member.locator("ol").isVisible()),
    "on your own: a first visit shows its seven steps",
  );
  await member.locator("summary").click();
  ok(/\$17\.50[\s\S]*\$70/.test(await member.locator("ol").innerText()), "on your own: joining shows both prices");
  await them.getByRole("button", { name: "I swam with them today" }).click();
  await them.getByText("Logged. Good work.").waitFor();
  ok((await logged())[0].minutes === 60, "on your own: a practice with Tsunami Swim counts too");

  await solo.getByRole("button", { name: "Want extra" }).click();
  const sprint = solo.locator("[data-swim=sprint]");
  ok(
    await solo.getByText("Week 1 of 6").isVisible() &&
      await solo.getByRole("link", { name: "Open the test" }).isVisible(),
    "extra: six weeks start with a test",
  );
  await sprint.getByRole("button", { name: "Start Quick Change" }).click();
  const clock = t.p.getByRole("dialog", { name: "Quick Change" });
  await clock.waitFor();
  await clock.getByRole("button", { name: "Skip" }).click();
  ok(/8 easy lengths/.test(await clock.innerText()), "extra: the timer starts with the easy lengths");
  await clock.evaluate((el) => {
    const skip = [...el.querySelectorAll("button")].find((b) => b.textContent === "Skip");
    while (el.isConnected) skip.click();
  });
  await sprint.getByText("Done this week").waitFor();
  await sprint.getByRole("button", { name: /without the timer/ }).click();
  await solo.getByRole("button", { name: "Undo" }).click();
  ok(
    await sprint.getByText("Done this week").isVisible(),
    "extra: taking back a second time through leaves the first one done",
  );
  await solo.getByRole("button", { name: "Go to week 2" }).click();
  ok(
    await solo.getByText("Week 2 of 6").isVisible() && !await sprint.getByText("Done this week").count() &&
      /6 × 25 on 1:00/.test(await sprint.innerText()),
    "extra: the next week is a little harder, and hasn't been done",
  );
  await t.p.evaluate(() => localStorage.setItem("tsunami.position", "goalie"));
  await t.p.reload();
  await t.p.evaluate(() => location.hash = "sets/solo-extra");
  await solo.getByText("legs first", { exact: false }).waitFor();
  ok(
    await solo.getByText("Week 2 of 6").isVisible(),
    "extra: it remembers the week, and adds a swim for your position",
  );
  for (const week of [3, 4, 5, 6]) await solo.getByRole("button", { name: "Go to week " + week }).click();
  await solo.getByRole("button", { name: "Start again at week 1" }).click();
  const fresh = await t.p.evaluate(() => JSON.parse(localStorage.getItem("tsunami.home_program")).swims);
  ok(
    fresh.week === 0 && !fresh.done.length && fresh.again > 0,
    "extra: after six weeks you can start again, with nothing done",
  );
  await done(t);

  t = await page(browser, base, {}, "#sets/solo-sprint");
  await t.p.locator("#solo-sprint").waitFor();
  ok(
    await t.p.locator("#solo-sprint").getByText("Sprint & recover").isVisible(),
    "on your own: a link can open one of the swims",
  );
  const wrong = await t.p.evaluate(async () => {
    const s = await import("/solo-sets.js?v=__BUILD__"), { swimMinutes } = await import("/team-sets.js?v=__BUILD__");
    const off = [];
    for (const day of ["2027-01-04", "2027-01-11", "2027-01-18"]) {
      for (const n of s.MISSED_MINUTES) {
        const took = swimMinutes(s.onClock(s.missedSwim(n, day), 1));
        if (Math.abs(took - n) > 3) off.push(`${day} ${n}: ${took}`);
      }
    }
    return off;
  });
  ok(!wrong.length, "on your own: each swim takes about as long as it says " + wrong);
  await done(t);
};
