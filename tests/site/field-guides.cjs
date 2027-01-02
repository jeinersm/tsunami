// The center forward and center defender guides (center-guide.js), Two seconds (two-seconds.js), and your position
// in Training (my-position.js).
async function testFieldGuides({ browser, base, page, done, ok, fixtures }) {
  const guide = (t, open) =>
    t.p.locator(`#guide[data-open="${open}"]`).waitFor();
  const go = async (t, hash) => {
    await t.p.evaluate((h) => location.hash = h, hash);
    await guide(t, hash.includes("/") ? hash : hash + "/");
  };

  // Pick a position, and Training's button opens its guide from then on.
  let t = await page(browser, base, {}, "#training");
  const hub = t.p.locator("#training-hub"),
    mine = t.p.locator("#my-position"),
    others = t.p.locator("#positions");
  await hub.getByRole("link", { name: "Your position" }).click();
  await mine.getByRole("button", { name: "Goalie" }).waitFor();
  ok(
    await others.getByRole("link").count() === 7,
    "Your position: every guide is there before you pick one",
  );
  await mine.getByRole("button", { name: "Center defender" }).click();
  ok(
    await mine.getByRole("link", { name: /Center defender guide/ })
      .isVisible() &&
      !await others.getByRole("link", { name: /Center defender/ }).count() &&
      await t.p.evaluate(() =>
        document.activeElement.textContent === "Change your position"
      ),
    "Your position: once you pick one, its guide opens the page",
  );
  await t.p.evaluate(() => location.hash = "#training");
  await t.p.reload();
  await hub.getByRole("link", { name: "Center defender guide Your position" })
    .click();
  await guide(t, "center-defender/");
  await t.p.getByRole("link", { name: "This is your position. Change it" })
    .click();
  await mine.getByRole("button", { name: "Goalie" }).click();
  ok(
    await mine.getByRole("link", { name: /Goalie guide/ }).isVisible(),
    "Training: your position is kept on this device, its button opens the guide, and the guide lets you change it",
  );
  await go(t, "center-defender");
  ok(
    !await t.p.getByRole("link", { name: /This is your position/ }).count(),
    "a guide for another position doesn't say it's yours",
  );
  await t.p.evaluate(() => location.hash = "#training/position");
  await mine.getByRole("button", { name: "Change your position" }).click();
  await mine.getByRole("button", { name: "Don't show a position" }).click();
  await t.p.evaluate(() => location.hash = "#training");
  const offAgain = hub.getByRole("link", {
    name: "Your position A guide for each one",
  });
  await offAgain.waitFor().catch(() => {});
  ok(
    await offAgain.isVisible(),
    "Training: you can take your position off again",
  );

  // Opened directly, with a sign-in that takes a moment: the page knows who it is for once the app does.
  const LATER = "Opens after your first practice";
  for (const [came, waits] of [[40, 0], [0, 2]]) {
    const hist = {
      sessions: [],
      payments: [],
      teamup_memberships: [],
      totals: { came },
    };
    const slow = await page(browser, base, {
      ...fixtures({ hist }),
      slowSession: 600,
    }, "#training/learn");
    const count = () =>
      slow.p.locator("#training-part").getByText(LATER).count();
    const wait = async (/** @type {number} */ n) => {
      for (let i = 0; i < 40 && (await count() !== n || i < 12); i++) {
        await slow.p.waitForTimeout(100);
      }
      return await count() === n;
    };
    ok(
      await wait(waits ? 1 : 0),
      `Learn the game: opened directly by someone with ${came} practices`,
    );
    await slow.p.evaluate(() => location.hash = "#training/position");
    await slow.p.getByRole("button", { name: "Wing", exact: true }).click();
    ok(
      await slow.p.getByText("Teach one thing").count() === (waits ? 0 : 1),
      `Your position: what someone with ${came} practices can share`,
    );
    if (!waits) {
      await slow.p.evaluate(() => location.hash = "#wing");
      await slow.p.reload();
      await slow.p.getByRole("link", {
        name: "This is your position. Change it",
      }).waitFor();
      await slow.p.evaluate(async () => {
        const { client } = await import("./supabase-client.js?v=__BUILD__");
        await client.auth.signOut();
        location.hash = "#training";
      });
      await slow.p.locator("#auth").waitFor();
      ok(
        !(await slow.p.locator("#training-hub, #guide").count()),
        "Training: your position isn't shown to the next person on this device",
      );
    }
    await done(slow);
  }

  // Every chapter of both guides, with Next.
  const guides = {
    "center-forward": 11,
    "center-defender": 10,
    shooting: 11,
    wing: 9,
    flat: 9,
    point: 9,
  };
  for (const [name, count] of Object.entries(guides)) {
    await go(t, name);
    const chapters = await t.p.locator("#guide .play-link").evaluateAll(
      (links, own) =>
        links.map((a) => a.hash).filter((x) => x.startsWith("#" + own + "/")),
      name,
    );
    const seen = new Set();
    let sourced = 0;
    await t.p.locator("#guide .play-link").first().click();
    for (const hash of chapters) {
      await guide(t, hash.slice(1));
      seen.add(await t.p.locator("#guide .page-title").innerText());
      if (
        await t.p.locator("#guide", { hasText: "Where this comes from" })
          .count()
      ) sourced++;
      const next = t.p.locator(".guide-step", { hasText: "Next" });
      if (await next.count()) await next.click();
    }
    ok(
      chapters.length === count && seen.size === count,
      name + " guide: Next goes through every chapter",
    );
    ok(
      sourced >= count - 2,
      name + " guide: the chapters say where they come from",
    );
  }

  // Which shot is open, for each hand.
  await go(t, "center-forward/shots");
  const shot = () =>
    t.p.locator("#guide [role=status] .guide-big").first().innerText();
  await t.p.getByRole("button", { name: "Left shoulder" }).click();
  const right = await shot();
  await t.p.getByRole("button", { name: "I throw left" }).click();
  await t.p.getByRole("button", { name: "Right shoulder" }).click();
  ok(
    right === await shot(),
    "center forward guide: for someone who throws left, the shoulders swap",
  );

  // The shooting guide says what's open from each spot.
  await go(t, "shooting/where");
  await t.p.getByRole("button", { name: "Right wing, 5" }).click();
  ok(
    (await t.p.locator("#guide [role=status]").innerText()).includes(
      "less of the goal",
    ) &&
      await t.p.evaluate(() =>
        document.activeElement.textContent === "Right wing, 5"
      ),
    "shooting guide: picking a spot says what's open from it, and keeps the keyboard's place",
  );

  // Watch a game: a quarter's question, and it's remembered.
  await go(t, "watch");
  await t.p.getByRole("button", { name: "The sweep is open" }).click();
  await t.p.locator(".guide-next").click();
  await t.p.getByRole("button", { name: "Without it" }).click();
  await t.p.getByRole("button", { name: "With the ball" }).click();
  ok(
    await t.p.getByRole("button", { name: "✓ Q1" }).count() === 1,
    "watch a game: a quarter you answered is marked as done",
  );

  // A harder swim for each position, and what they rest on.
  await t.p.evaluate(() => location.hash = "sets/solo");
  await t.p.locator("#swim-sets").waitFor();
  const swims = await t.p.locator("#swim-sets").innerText();
  ok(
    (swims.match(/Harder, for/g) || []).length === 5 &&
      swims.includes("Where this comes from"),
    "swim sets: there's a harder swim for each position, with its source",
  );
  // A hash that only changes the group redraws the page, so each one is waited for.
  const unsourced = [];
  for (
    const group of [
      "rec",
      "int",
      "comp",
      "goalie",
      "solo",
      "drills",
      "scrimmage",
    ]
  ) {
    await t.p.evaluate((g) => location.hash = "sets/" + g, group);
    await t.p.locator(`#swim-sets[data-open="${group}"]`).waitFor();
    if (
      await t.p.locator("#swim-sets #sources a[href^='https://']").count() < 2
    ) unsourced.push(group);
  }
  ok(
    !unsourced.length,
    "swim sets: every page of sets, drills and scrimmages says where it comes from " +
      unsourced,
  );
  await done(t);

  // Two seconds: ten plays, the time running out, and the best score kept.
  t = await page(
    browser,
    base,
    {},
    "#two-seconds",
    "",
    (p) => p.clock.install(),
  );
  await guide(t, "two-seconds/");
  const game = t.p.locator(".two-seconds"), says = game.locator(".two-says");
  await game.getByRole("button", { name: "Game speed" }).click();
  await game.getByRole("button", { name: "Start" }).click();
  await game.getByRole("button", { name: "Go", exact: true }).click();
  await t.p.clock.runFor(1000);
  await game.locator(".guide-answers button").first().waitFor();
  for (let i = 0; i < 4; i++) await t.p.clock.fastForward(1000);
  ok(
    /^(Too late|Time|Too slow)/.test(await says.innerText()) &&
      await game.locator(".guide-right").count() === 1,
    "Two seconds: when the time runs out, it shows the right answer",
  );
  await t.p.evaluate(() =>
    Promise.all(document.getAnimations().map((x) => x.finished))
  ); // the players stop swimming
  await done(t);

  t = await page(browser, base, {}, "#two-seconds/defender");
  await guide(t, "two-seconds/defender");
  const lengths = await t.p.evaluate(async () => {
    const { round } = await import("./two-seconds.js?v=__BUILD__");
    return ["all", "forward", "defender", "outside"].flatMap((who) =>
      Array.from(
        { length: 50 },
        () => new Set(round(who).map((x) => x.id)).size,
      )
    );
  });
  ok(
    lengths.every((n) => n === 10),
    "Two seconds: every round has ten different plays",
  );
  const sides = await t.p.evaluate(async () => {
    const [{ mirrored, round, shuffled, spotsOf }, { PLAYS }] = await Promise
      .all([
        import("./two-seconds.js?v=__BUILD__"),
        import("./two-seconds-plays.js?v=__BUILD__"),
      ]);
    const text = (x) => x.options[x.right][0], bad = [];
    for (const x of PLAYS) {
      if (text(shuffled(x)) !== text(x)) bad.push(x.id + " lost its answer");
      if (JSON.stringify(mirrored(mirrored(x))) !== JSON.stringify(x)) {
        bad.push(x.id + " doesn't mirror back");
      }
      // Mirrored, everybody stands where the other side's player stood.
      const a = Object.values(spotsOf(x).after).map(([x1, y]) => [720 - x1, y])
        .sort().join(" ");
      if (a !== Object.values(spotsOf(mirrored(x)).after).sort().join(" ")) {
        bad.push(x.id + " moved somebody");
      }
    }
    const wing = ["1", "5", "X1", "X5"],
      own = PLAYS.filter((x) =>
        x.who === "outside" && wing.includes(x.you)
      ).length;
    const got =
      round("outside", wing).filter((x) => wing.includes(x.you)).length;
    return { bad, wing: got >= Math.min(own, 5) };
  });
  ok(
    !sides.bad.length,
    "Two seconds: the left-handed plays are the same plays mirrored " +
      sides.bad.join(", "),
  );
  ok(sides.wing, "Two seconds: a position's own plays come first in its guide");
  const slow = t.p.locator(".two-seconds");
  await slow.getByRole("button", { name: "No clock" }).click();
  await slow.getByRole("button", { name: "Start" }).click();
  let explained = 0, right10 = 0;
  for (let i = 0; i < 10; i++) {
    await slow.getByRole("button", { name: "Go", exact: true }).click();
    await slow.locator(".guide-answers button").first().click();
    if ((await slow.locator(".two-says p").innerText()).length > 20) {
      explained++;
    }
    if (await slow.locator(".guide-wrong").count() === 0) right10++;
    await slow.locator("button", { hasText: /Next play|See how you did/ })
      .click();
  }
  ok(
    explained === 10 &&
      (await slow.locator("small").innerText()).toLowerCase() ===
        right10 + " of 10",
    "Two seconds: ten plays, each says why, and the end says how many were right",
  );
  await slow.getByRole("button", { name: "Change the speed" }).click();
  ok(
    (await slow.innerText()).includes(`Your best is ${right10} of 10.`),
    "Two seconds: your best score is kept on this device",
  );
  await done(t);
}
module.exports = { testFieldGuides };
