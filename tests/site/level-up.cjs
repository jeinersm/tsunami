// Level up (level-up.js): the shooting game, six weeks to one goal, asking a teammate to watch, and the weekly challenge.
// Who may ask whom, and whose score shows, is in tests/db/level_up.sql.
async function testLevelUp({ browser, base, page, done, ok, fixtures }) {
  const open = (t, id) =>
    t.p.locator(`#guide[data-open="level-up/${id}"]`).waitFor();

  // Play it live: being shown how, a shot at a corner, and what it says afterward.
  let t = await page(browser, base, {}, "#level-up/play-it-live");
  await open(t, "play-it-live");
  const live = t.p.locator("#live"),
    press = (name) => live.getByRole("button", { name, exact: true }).click();
  await press("Show me how");
  await press("Next");
  await press("Swim there for me");
  await press("Shoot right");
  await press("Next");
  await press("Pass to 6");
  await press("First challenge");
  ok(
    await live.getByRole("heading", { name: "Get open" }).isVisible(),
    "play it live: being shown how goes step by step to the first challenge",
  );
  await press("All challenges");
  await live.getByRole("button", { name: /Lob from the wing/ }).click();
  await press("Start");
  ok(
    await live.getByRole("button", { name: "Lob", exact: true }).count() ===
        1 &&
      await live.getByRole("button", { name: /^To \d$/ }).count() === 5 &&
      await live.locator(".live-acts button").count() === 8,
    "play it live: a challenge shows passes, shots and only the extra move it's about",
  );
  const water = live.locator(".live-pool"), size = await water.boundingBox();
  await water.click({
    position: { x: size.width * 0.6, y: size.height * 0.08 },
  });
  await live.getByRole("button", { name: "Try again" }).waitFor();
  ok(
    await live.getByRole("heading", { level: 3 }).evaluate((e) =>
      e === document.activeElement
    ) &&
      await live.locator("li", { hasText: "A shot from there, at that corner" })
          .count() === 1,
    "play it live: a tap on one side of the goal shoots there, and afterward it says how good the shot was",
  );
  await live.getByText("Watch the whole play").click();
  await live.getByRole("slider", { name: "Replay" }).fill("0");
  await press("All challenges");
  await live.getByText("Change the setup").click();
  await press("Defense");
  await press("X2");
  await press("Play a whole play");
  ok(
    await live.locator(".live-acts button").count() === 2 &&
      await live.getByRole("button", { name: /^Foul/ }).isVisible() &&
      await live.getByRole("button", { name: "Steal", exact: true })
        .isVisible(),
    "play it live: on defense, you swim, foul and steal",
  );
  // A penalty shot, from both ends, and every move once "Extra moves" is on.
  const again = (side, more, defense) =>
    t.p.evaluate(([side, more, defense]) => {
      const kept = JSON.parse(localStorage.getItem("tsunami.live") || "{}");
      kept.set = { ...kept.set, side, more, defense, you: "2" };
      localStorage.setItem("tsunami.live", JSON.stringify(kept));
    }, [side, more, defense]).then(() => t.p.reload()).then(() =>
      open(t, "play-it-live")
    );
  await again("attack", "yes", "press");
  await press("Take a penalty shot");
  await press("Shoot left");
  await live.getByRole("heading", {
    level: 3,
    name: /^(You scored|The goalie saved it|Your shot went wide)/,
  })
    .waitFor();
  await press("Change the setup");
  await press("Stop a penalty shot");
  await press("Jump right");
  await live.getByRole("heading", {
    level: 3,
    name: /^(They scored|You saved it|The shot went wide)/,
  }).waitFor();
  ok(
    true,
    "play it live: you can take a penalty shot, and be the goalie for one",
  );
  await press("Change the setup");
  await press("Play a whole play");
  const names = async () =>
    (await live.locator(".live-acts button").allInnerTexts()).join();
  const press6 = await names();
  await again("attack", "yes", "counter");
  await press("Play a whole play");
  const four = await names();
  ok(
    ["Fake", "Lob", "Let it go", "Sprint", "Pick for me"].every((x) =>
      press6.includes(x)
    ) &&
      four.includes("Fake") && !four.includes("Pick") &&
      (four.match(/To \d/g) || []).length === 3,
    `play it live: extra moves show when you turn them on, and only where they make sense (${press6} / ${four})`,
  );
  // The game without the screen: nobody wins by doing nothing, and the calls follow the rules.
  const calls = await t.p.evaluate(async () => {
    const [{ newGame }, { CHALLENGES }, { DEFENSES }] = await Promise.all([
      import("./live-engine.js?v=__BUILD__"),
      import("./live-challenges.js?v=__BUILD__"),
      import("./live-defenses.js?v=__BUILD__"),
    ]);
    const idle = [];
    for (const c of CHALLENGES.filter((x) => !x.free)) {
      let won = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const { defense, you, by, clock, feed, slip, mover } = c, m = {};
        const g = newGame({
          defense,
          you,
          by,
          clock,
          feed,
          slip,
          mover,
          easy: true,
          seed: seed * 977,
        });
        let at = 0, over = "";
        while (!over) {
          if (g.ball.by) c.look?.(g, m);
          g.step();
          while (at < g.events.length && !over) {
            over = /^(done|lost)$/.exec(c.check(g, g.events[at++], m) || "")
              ?.[0];
          }
          over ||= /^(done|lost)$/.exec(c.check(g, null, m) || "")?.[0] ||
            (g.over ? "over" : "");
        }
        if (over === "done") won++;
      }
      if (won > 3) idle.push(c.id + " " + won);
    }
    // Penalty shots and steals reward watching, not tapping.
    const penalties = (you, act) => {
      let won = 0;
      for (let seed = 1; seed <= 200; seed++) {
        const g = newGame({
          defense: "press",
          you,
          penalty: true,
          seed: seed * 977,
        });
        while (!g.over) {
          act(g);
          g.step();
        }
        if ((g.over.kind === "goal") === (you === "2")) won++;
      }
      return won;
    };
    const blind = penalties("2", (g) => g.penalty("left"));
    const reading = penalties(
      "2",
      (g) => g.penalty(g.P.G.at[0] < 352 ? "right" : "left"),
    );
    const early = penalties("X2", (g) => g.penalty("left"));
    const waiting = penalties("X2", (g) => {
      if (g.pen?.tell && g.t - g.pen.whistle > 0.5) g.penalty(g.pen.way);
    });
    const mashing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((seed) => {
      const g = newGame({ defense: "press", you: "X2", seed: seed * 977 });
      while (!g.over) {
        g.want = g.rightSpot("X2");
        g.steal();
        g.step();
      }
      return g.over.kind === "stolen";
    }).length;
    const fouls = (ball, behind) => {
      const g = newGame({ defense: "press", you: "X2", by: ball, seed: 5 });
      g.P.X2.at = [g.P["2"].at[0] + 5, g.P["2"].at[1] + (behind ? 40 : -40)];
      g.foul();
      return g.over?.kind || g.events.find((e) => e.kind !== "sprint")?.kind;
    };
    return {
      idle,
      watching: [blind < reading, early < waiting, mashing < 5].every(Boolean),
      numbers: [blind, reading, early, waiting, mashing].join(),
      calls: [fouls("2", false), fouls("2", true), fouls("3", false)].join(),
      defenses: Object.values(DEFENSES).every((d) =>
        d.at.Set && Object.keys(d.at).length > 4
      ),
    };
  });
  ok(
    !calls.idle.length,
    "play it live: you can't finish a challenge by doing nothing " +
      calls.idle.join(", "),
  );
  ok(
    calls.watching,
    "play it live: watching first beats tapping fast " + calls.numbers,
  );
  ok(
    calls.calls === "foul,penalty,out" && calls.defenses,
    "play it live: fouling the ball is a free throw, from behind a penalty, and without the ball a kickout " +
      calls.calls,
  );
  await done(t);

  // Beat the goalie: the right answer for what the goalie shows, ten times.
  t = await page(browser, base, {}, "#level-up/beat-the-goalie");
  await open(t, "beat-the-goalie");
  const game = t.p.locator(".beat-goalie"),
    button = (name) => game.getByRole("button", { name, exact: true });
  await button("No clock").click();
  await button("Start").click();
  const shoot = (name) =>
    game.locator(`.guide-spot[aria-label="${name}"]`).press("Enter");
  await shoot("Low left");
  const first = await game.locator(".beat-says").innerText();
  ok(
    /^(Goal!|Saved\.)/.test(first) &&
      await game.locator(".beat-open").count() > 0 &&
      await t.p.evaluate(() =>
        document.activeElement.textContent === "Next shot"
      ),
    "beat the goalie: after a shot it says why, rings what was open, and moves on to the next one",
  );
  await button("Next shot").click();
  await button("Fake").click();
  ok(
    await button("Fake").isDisabled(),
    "beat the goalie: one fake for each shot",
  );
  // Every part of the picture takes the shot, not only the corners.
  const picture = game.locator(".beat-goal"), dead = [];
  for (let n = 2; n <= 10; n++) {
    const box = await picture.boundingBox(),
      x = 0.04 + 0.115 * (n - 2),
      y = [0.05, 0.5, 0.95][n % 3];
    await picture.click({ position: { x: box.width * x, y: box.height * y } });
    if (
      !/^(Goal!|Saved\.|Off the|Wide|Over)/.test(
        await game.locator(".beat-says").innerText(),
      )
    ) dead.push([x, y]);
    await button(n === 10 ? "See how you did" : "Next shot").click();
  }
  ok(
    !dead.length,
    "beat the goalie: a click anywhere in the picture takes the shot " +
      JSON.stringify(dead),
  );
  ok(
    /of 10/.test(await game.innerText()) &&
      await button("Practice those").isVisible(),
    "beat the goalie: at the end you can practice what got past you",
  );

  // Six weeks: the plan is kept, and the last week looks back at the first.
  await t.p.evaluate(() => location.hash = "#level-up/six-weeks");
  await open(t, "six-weeks");
  const plan = t.p.locator("#six-weeks");
  await plan.getByRole("button", { name: /Hold center forward/ }).click();
  await plan.getByRole("checkbox", { name: /Done: Swim/ }).check();
  await plan.getByRole("button", { name: "Not yet" }).click();
  await t.p.reload();
  await open(t, "six-weeks");
  ok(
    await plan.getByRole("checkbox", { name: /Done: Swim/ }).isChecked() &&
      await plan.getByRole("heading", { name: "Week 1: Win the spot" })
        .isVisible(),
    "six weeks: your week and what you ticked are still there after a reload",
  );
  // Two people on one device, and what the page shows once the first one is signed out from somewhere else.
  const shared = await page(browser, base, {
    ...fixtures(),
    watches: {
      practices: [],
      asked: [{
        id: "w",
        starts_at: "2026-12-20T03:00:00Z",
        name: "Ana B.",
        topic: "My hips",
        note: "",
        status: "told",
        saw: "They drop.",
      }],
      watching: [],
    },
  }, "#level-up/watch");
  await shared.p.getByText("They drop.").waitFor();
  await shared.p.evaluate(async () => {
    localStorage.setItem(
      "six-weeks",
      JSON.stringify({ goal: "center", week: 2, done: [], rates: {} }),
    );
    const { client } = await import("./supabase-client.js?v=__BUILD__");
    const { readPlan } = await import("./six-weeks.js?v=__BUILD__");
    window.__plans = [readPlan()?.week];
    await client.auth.signOut();
    window.__plans.push(readPlan()?.week ?? "none");
  });
  await shared.p.locator("#auth").waitFor();
  ok(
    !await shared.p.getByText("They drop.").count(),
    "level up: what a teammate wrote goes from the page when the session ends",
  );
  const plans = await shared.p.evaluate(() => window.__plans.join());
  ok(
    plans === "2,none",
    "six weeks: a plan belongs to who was signed in, not to the next person here: " +
      plans,
  );
  await done(shared);

  const shots = await t.p.evaluate(async () => {
    const { landing, READS } = await import("./beat-goalie.js?v=__BUILD__");
    const at = [[46, 62], [4, 80], [100, 42], [-15, 80], [100, 10], [20, 140], [
      14,
      54,
    ]].map((x) => landing(x));
    return {
      misses: at.map((x) => x.miss).join(),
      zones: [at[0].zone, at[5].zone, at[6].zone].join(),
      reads: READS.length,
    };
  });
  ok(
    shots.misses === ",post,bar,wide,over,," && shots.zones === "0,3,0" &&
      shots.reads === 7,
    "beat the goalie: you can hit the post or the bar, shoot wide, or go over " +
      JSON.stringify(shots),
  );
  const links = await t.p.evaluate(async () => {
    const [{ GOALS }, { GROUPS }, { classById }] = await Promise.all([
      import("./six-weeks.js?v=__BUILD__"),
      import("./swim-sets.js?v=__BUILD__"),
      import("./home-classes.js?v=__BUILD__"),
    ]);
    const swims = GROUPS.find((g) => g.id === "solo").sets.map((s) => s.title);
    const weeks = GOALS.flatMap((g) => g.weeks);
    return {
      six: GOALS.every((g) => g.weeks.length === 6),
      bad: weeks.filter((w) => !swims.includes(w.swim) || !classById(w.land))
        .map((w) => w.name),
      pages: [...new Set(weeks.map((w) => w.read[0]))],
    };
  });
  ok(
    links.six && !links.bad.length,
    "six weeks: every swim and class it names is one we have " +
      links.bad.join(),
  );
  const lost = [];
  for (const href of links.pages) {
    await t.p.evaluate((to) => location.hash = to, href);
    const [view, part = ""] = href.slice(1).split("/");
    await t.p.locator(`#guide[data-open="${view}/${part}"]`).waitFor();
    if (
      view !== "two-seconds" && part &&
      !await t.p.locator("#guide .guide-steps").count()
    ) lost.push(href);
  }
  ok(
    !lost.length,
    "six weeks: every page it sends you to is there " + lost.join(),
  );
  await t.p.evaluate(() => location.hash = "#level-up/six-weeks");
  await plan.getByRole("button", { name: "Week 6: Put it together" }).click();
  await plan.getByRole("button", { name: "Most of the time" }).click();
  ok(
    await plan.getByText(
      'In week 1 you said "not yet". Now you say "most of the time".',
    ).isVisible(),
    "six weeks: the last week compares your answers",
  );

  // Test yourself: the timer fills in the boxes, and the second result says if the change is real.
  await t.p.evaluate(() => location.hash = "#level-up/test");
  await open(t, "test");
  const tests = t.p.locator("#pool-tests");
  await tests.getByRole("button", { name: /^One sprint/ }).click();
  await tests.getByRole("button", { name: "Start try 1" }).click();
  await tests.getByText("Try 1 of 3").waitFor();
  await tests.getByRole("button", { name: "Stop" }).click();
  ok(
    /^\d+\.\d$/.test(
      await tests.getByLabel("Try 1, in seconds").inputValue(),
    ) &&
      await tests.getByText(/^Rest \d+$/).waitFor().then(() => true),
    "test yourself: the timer writes down the time, then counts your rest",
  );
  await tests.getByLabel("Try 1, in seconds").fill("2");
  await tests.getByRole("button", { name: "Save" }).click();
  ok(
    await tests.getByText("Each one should be a number from 7 to 90.")
      .isVisible(),
    "test yourself: it doesn't save a time nobody could swim",
  );
  for (
    const [time, says] of [["14.0", /^Do it again in about six weeks/], [
      "13.9",
      /about the same/,
    ], [
      "13",
      /6 percent faster/,
    ]]
  ) {
    await tests.getByLabel("Try 1, in seconds").fill(time);
    await tests.getByRole("button", { name: "Save" }).click();
    await tests.getByText(says).waitFor();
  }
  await t.p.reload();
  await open(t, "test");
  await tests.getByRole("button", {
    name: /^One sprint.*Last time: 13\.0 seconds/,
  }).click();
  await tests.getByText("Every result").click();
  await tests.getByRole("button", { name: /^Delete .*13\.0 seconds/ }).click();
  await tests.getByText("13.9 seconds.", { exact: true }).waitFor();
  ok(
    true,
    "test yourself: a small change isn't called real, results are kept, and you can delete one",
  );
  await tests.getByRole("button", { name: /The four tests/ }).click();
  await tests.getByRole("button", { name: /^Eight sprints/ }).click();
  for (let n = 1; n <= 8; n++) {
    await tests.getByLabel(`Sprint ${n}, in seconds`).fill(n === 1 ? "8" : "9");
  }
  await tests.getByRole("button", { name: "Save" }).click();
  ok(
    await tests.getByText("71.0 seconds for all eight.").isVisible() &&
      await tests.getByText("You slowed down by 11 percent.").isVisible(),
    "test yourself: eight sprints give a total and how much you slowed down",
  );

  // What the numbers say: guess all five, and the bars agree with the list under them.
  await t.p.evaluate(() => location.hash = "#level-up/numbers");
  await open(t, "numbers");
  const numbers = t.p.locator("#numbers");
  for (
    const pick of [
      "An extra player",
      "Right after a foul",
      "A kickout on the defense",
      "About half",
      "Counterattack",
    ]
  ) {
    await numbers.getByRole("button", { name: pick, exact: true }).click();
    await numbers.getByText("You got it.").waitFor();
    await numbers.getByRole("button", { name: /^(Next|See how you did)$/ })
      .click();
  }
  ok(
    await numbers.getByText("5 of 5").isVisible() &&
      await t.p.locator("#all-numbers section").count() === 5 &&
      await t.p.locator("#sources a[href]").count() === 3,
    "what the numbers say: you guess first, and all three studies are linked",
  );

  await done(t);

  // Asking a teammate, and watching for one.
  const at = "2099-06-15T01:45:00Z";
  const row = { starts_at: at, topic: "My legs", note: "", saw: "" };
  const fx = fixtures({
    watches: {
      practices: [{
        id: "p1",
        starts_at: at,
        going: [{ id: "u2", name: "Robin R.", pronouns: "They/Them" }, {
          id: "u3",
          name: "Sam S.",
          pronouns: null,
        }],
      }],
      asked: [],
      watching: [{
        ...row,
        id: "w1",
        name: "Alex A.",
        status: "asked",
        started: true,
      }],
    },
    challenge: {
      week: "2026-12-28",
      can_play: true,
      mine: null,
      shown_before: false,
      players: 1,
      list: [{ name: "Robin R.", score: 9, me: false }],
      last: ["Sam S."],
    },
  });
  t = await page(browser, base, fx, "#level-up/watch");
  const watch = t.p.locator("#watch-me");
  await watch.getByRole("button", { name: "Yes, I'll watch for Alex A." })
    .click();
  await watch.getByLabel("What you saw").fill("Great hips. Look up sooner.");
  await watch.getByRole("button", { name: "Send it to Alex A." }).click();
  ok(
    await watch.getByText("You wrote: Great hips. Look up sooner.").waitFor()
      .then(() => true),
    "watch me: you say yes, and write what you saw",
  );
  await watch.getByLabel("Who").selectOption({ label: "Robin R. (They/Them)" });
  await watch.getByLabel("What to watch").selectOption(
    "Whether I move after I pass",
  );
  await watch.getByLabel("Anything else (optional)").fill("Second half");
  await watch.getByRole("button", { name: "Ask them" }).click();
  await watch.getByText("Waiting for Robin R. to answer.").waitFor();
  await watch.getByRole("button", { name: "Take it back" }).click();
  await watch.getByText("Waiting for Robin R. to answer.").waitFor({
    state: "detached",
  });
  ok(
    true,
    "watch me: you ask one teammate about one thing, and can take it back",
  );

  // The weekly challenge: one try, and your name only if you say so.
  await t.p.evaluate(() => location.hash = "#level-up/weekly");
  const week = t.p.locator("#weekly");
  await week.getByText("Last week's best: Sam S.").waitFor();
  ok(
    !await week.getByLabel("Show my name and score to the team").isChecked(),
    "weekly challenge: your name stays off the list unless you choose to show it",
  );
  await week.getByRole("button", { name: "Start" }).click();
  for (let n = 1; n <= 10; n++) {
    await week.getByRole("button", { name: "Go", exact: true }).click();
    await week.locator(".guide-answers .btn:not([disabled])").first().click();
    await week.getByRole("button", {
      name: n === 10 ? "See how you did" : "Next play",
    }).click();
  }
  await week.getByText("Ten new plays on Monday.").waitFor();
  ok(
    !await week.getByRole("button", { name: "Start" }).count() &&
      await week.getByText("2 people have played this week.").isVisible() &&
      await week.locator(".week-list li").count() === 1,
    "weekly challenge: you play once, and it counts you without naming you",
  );
  await week.getByLabel("Show my name and score to the team").check();
  await week.locator(".week-list .me").waitFor();
  const same = await t.p.evaluate(async () => {
    const { weekPlays } = await import("./two-seconds.js?v=__BUILD__");
    const [a, b, c] = ["2026-12-28", "2026-12-28", "2027-01-04"].map((w) =>
      JSON.stringify(weekPlays(w))
    );
    return a === b && a !== c && weekPlays("2027-01-04").length === 10;
  });
  ok(
    same,
    "weekly challenge: everyone gets the same ten plays, and new ones the week after",
  );
  await done(t);
}
module.exports = { testLevelUp };
