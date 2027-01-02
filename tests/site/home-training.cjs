// Train at home (#at-home): the 12-week program, the guided workout, the drawings and the log. Called by
// scenarios/training.cjs.
const { keepSignIn } = require("./harness.cjs");
const { joints } = require("./exercise-joints.cjs");
const { jumps, overlaps } = require("./exercise-overlaps.cjs");
const { spins } = require("./exercise-turns.cjs");

async function testHomeTraining({ browser, base, page, done, ok, fixtures }) {
  let t = await page(browser, base, {}, "#at-home");
  const home = t.p.locator("#at-home");
  await home.waitFor();
  const press = (name) =>
    home.getByRole("button", { name, exact: true }).first().click();
  const saved = () =>
    t.p.evaluate(() =>
      JSON.parse(localStorage.getItem("tsunami.home_program"))
    );

  // The content fits together: every exercise in the program is written, drawn and used.
  const gaps = await t.p.evaluate(async () => {
    const [x, art, w, c, pics, m, d, g, levels, src] = await Promise.all(
      [
        "home-exercises",
        "exercise-art",
        "home-workout",
        "home-classes",
        "home-posters",
        "home-music",
        "home-today",
        "home-gear",
        "exercise-levels",
        "home-sources",
      ]
        .map((f) => import(`/${f}.js?v=__BUILD__`)),
    );
    const bad = [], used = new Set();
    for (let week = 1; week <= 12; week++) {
      for (const day of ["a", "b", "c"]) {
        for (const goalie of [false, true]) {
          for (
            const [short, ball] of [[false, true], [true, true], [false, false]]
          ) {
            const plan = x.session(week, day, { short, ball, goalie });
            for (const item of plan.parts.flatMap((p) => p.items)) {
              used.add(item.id);
              if (!x.EXERCISES[item.id]) bad.push("no exercise " + item.id);
            }
            if (
              !ball &&
              plan.parts.some((p) =>
                p.items.some((i) => x.EXERCISES[i.id].kit?.startsWith("Ball"))
              )
            ) {
              bad.push("needs a ball: week " + week + day);
            }
            const list = w.steps(plan);
            if (list[0].kind !== "work" || list.at(-1).kind !== "work") {
              bad.push("starts or ends on a rest");
            }
            if (
              list.some((s) => /second|minute/.test(s.amount) && !s.seconds)
            ) bad.push("no clock: " + week + day);
            if (!(plan.minutes >= 10 && plan.minutes <= 60)) {
              bad.push(week + day + " takes " + plan.minutes);
            }
          }
        }
      }
    }
    // More than 3 sets adds little (the American College of Sports Medicine, 2026).
    if (x.WEEKS.some((week) => week.sets > 3)) bad.push("more than 3 sets");
    // Every source says what it backs and when somebody read it, and is on a page. Every class has some.
    const shown = (/** @type {Element} */ fold) =>
      [...fold.querySelectorAll("a")].map((a) => a.href);
    const listed = new Set([
      ...shown(src.programSources()),
      ...shown(src.classesSources()),
    ]);
    for (const [id, s] of Object.entries(src.SOURCES)) {
      if (!/^https:/.test(s.link || "") || !listed.has(s.link)) {
        bad.push("source not on a page: " + id);
      }
      if (!/\.$/.test(s.backs) || !/^202\d-\d\d-\d\d$/.test(s.read)) {
        bad.push("source not finished: " + id);
      }
    }
    for (const cls of c.CLASSES) {
      if (shown(src.classSources(cls)).length < 2) {
        bad.push("no sources: " + cls.name);
      }
    }
    // Every class runs on the clock from start to finish, and its drawings need nothing the program doesn't explain.
    for (const cls of c.CLASSES) {
      const beats = c.timeline(cls), minutes = c.classMinutes(cls);
      for (const b of beats) used.add(b.id);
      for (const b of cls.blocks) {
        for (const id of b.stations) {
          if (!x.EXERCISES[id]) bad.push("no exercise " + id);
        }
      }
      if (beats[0].kind !== "ready" || beats.at(-1).kind !== "work") {
        bad.push(cls.name + " starts or ends wrong");
      }
      if (beats.some((b) => !(b.seconds >= 10))) {
        bad.push(cls.name + " has no time for something");
      }
      if (!(minutes >= (cls.stretch ? 5 : 10) && minutes <= 45)) {
        bad.push(cls.name + " takes " + minutes);
      }
      if (!pics.poster(cls.id).children.length) {
        bad.push(cls.name + " has no poster");
      }
      if (m.MUSIC[cls.id]?.map((p) => p.app).join() !== "Spotify,Apple Music") {
        bad.push(cls.name + " has no music");
      }
      const counted = beats.filter((b) => b.count);
      if (
        counted.length !== (cls.count ? 1 : 0) ||
        counted.some((b) => b.kind !== "work" || b.id !== cls.count.id)
      ) {
        bad.push(cls.name + " has no round to count");
      }
      if (
        cls.easy &&
        beats.some((b) =>
          ["run", "jacks", "climbers", "sideHops", "skater", "sprawl"].includes(
            b.id,
          )
        )
      ) {
        bad.push(cls.name + " says no jumping");
      }
      // A stretch is held long enough to do something, and on both sides.
      if (
        cls.stretch && beats.some((b) => b.kind === "work" && b.seconds < 30)
      ) {
        bad.push(cls.name + " rushes a stretch");
      }
      const both = beats.filter((b) =>
        b.kind === "work" && b.id === "hipFlexor"
      );
      if (cls.stretch && both.some((b) => b.seconds < 60)) {
        bad.push(cls.name + " has no time for the second side");
      }
    }
    // The ski plan: Bunny Slope first, never two days in a row, nothing hard in the last two days.
    const plan = c.skiPlan("2027-01-01", "2027-01-12", 0).map((p) =>
      p.on.slice(8) + p.id
    ).join(" ");
    if (plan !== "01bunny 03chair 05powder 07moguls 09powder 11apres") {
      bad.push("ski plan: " + plan);
    }
    if (
      c.skiPlan("2027-01-01", "2027-01-02", 0).map((p) => p.id).join() !==
        "apres"
    ) bad.push("ski plan too close");
    if (c.skiPlan("2027-01-03", "2027-01-02", 0).length) {
      bad.push("ski plan after the trip");
    }
    // The team's trip is everyone's, except for someone with their own dates or who isn't going, and it ends.
    const trip = (now, own) => c.nextTrip(now, own)?.start || "";
    const { start, end } = c.TEAM_TRIP;
    if (
      trip(end, "") !== start || trip("2027-03-15", "") ||
      trip("2027-01-01", "none")
    ) bad.push("team ski trip");
    if (trip("2027-01-20", "2027-01-12") !== "2027-01-12") {
      bad.push("their own ski trip");
    }
    if (trip("2027-01-22", "2027-01-12") !== start) {
      bad.push("the team trip after their own");
    }
    // Everyone's class each week gets harder, and stops when people's own plans start.
    const together = [
      "2027-01-08",
      "2027-01-18",
      "2027-01-31",
      "2027-02-01",
      "2027-02-13",
      "2027-02-14",
    ]
      .map((on) => d.teamClass(on, start)?.id || "").join(" ");
    if (together !== "bunny chair powder moguls diamond ") {
      bad.push("the class everyone does: " + together);
    }
    // What the card on Training says, from the practice someone booked down to something for a first day.
    const says = (now, log = [], pool = {}, trip = "none") =>
      d.pickToday(now, { log, trip }, { pool, program: true });
    const at = {
      id: "p",
      name: "Practice",
      start: Date.parse("2027-02-20T02:45:00Z"),
      place: "MLK",
    };
    const hard = { on: "2027-02-18", class: "dark", title: "After Dark" };
    const week1 = { on: "2027-02-10", week: 1, day: "a", title: "Legs & hips" };
    const cases = [
      [
        "practice",
        says("2027-02-19", [hard], { ahead: at, today: true }).title,
        "Practice at 6:45 PM",
      ],
      [
        "a warm-up before practice",
        says("2027-02-19", [], { ahead: at, today: true }).also?.to,
        "#at-home/snap",
      ],
      [
        "no warm-up for an event",
        says("2027-02-19", [], { ahead: { ...at, event: true } }).also,
        undefined,
      ],
      ["after practice", says("2027-02-19", [], { today: true }).cls, "loose"],
      ["already trained", says("2027-02-18", [hard]).cls, "loose"],
      [
        "already stretched",
        says("2027-02-18", [hard, { ...hard, class: "loose" }]).cls,
        "lights",
      ],
      [
        "done for today",
        says("2027-02-18", [{ ...hard, class: "lights" }]).why,
        "Done for today. See you tomorrow.",
      ],
      [
        "the day after practice",
        says("2027-02-19", [], { yesterday: true }).cls,
        "season",
      ],
      [
        "another day after practice",
        says("2027-02-20", [], { yesterday: true }).cls,
        "cold",
      ],
      ["the ski plan", says("2027-02-20", [], {}, "").cls, "bunny"],
      [
        "a rest day in the ski plan",
        says("2027-02-21", [], {}, "").cls,
        "apres",
      ],
      ["on the ski trip", says("2027-03-12", [], {}, "").cls, "apres"],
      ["everyone's ski class", says("2027-01-20", [], {}, "").cls, "chair"],
      ["the next workout", says("2027-02-19", [week1]).to, "#at-home/1-b"],
      [
        "a program left long ago",
        says("2027-04-19", [week1]).cls === undefined,
        false,
      ],
      ["a first day", says("2027-02-19").cls, "tea"],
    ];
    for (const [name, got, want] of cases) {
      if (got !== want) bad.push("today, " + name + ": " + got);
    }
    // On Training, nothing else says these are for home, so each one does, except at the pool and on the trip itself.
    for (
      const [name, pick] of [
        ["already trained", says("2027-02-18", [hard])],
        ["the ski plan", says("2027-02-20", [], {}, "")],
        ["everyone's ski class", says("2027-01-20", [], {}, "")],
        ["the next workout", says("2027-02-19", [week1])],
        ["a first day", says("2027-02-19")],
      ]
    ) {
      if (!pick.lead.startsWith("Train at home: ")) {
        bad.push("doesn't say it's for home, " + name + ": " + pick.lead);
      }
    }
    // With no trip, a hard class, and an easy one the day after a hard session.
    const pick = (log) => c.classById(c.classForToday("2027-01-05", log).id);
    if (pick([]).easy || pick([{ on: "2027-01-04", class: "tea" }]).easy) {
      bad.push("today's class is too easy");
    }
    if (
      !pick([{ on: "2027-01-04", class: "dark" }]).easy ||
      !pick([{ on: "2027-01-04", day: "a" }]).easy
    ) {
      bad.push("today's class is too hard");
    }
    const week = (goalie) =>
      [5, 6, 7, 8].map((d) => c.classForToday("2027-01-0" + d, [], goalie).id)
        .sort().join();
    if (
      week(true) !== "counter,dark,goalie,stage" ||
      week(false) !== "counter,dark,eggs,stage"
    ) {
      bad.push("goalies don't get their own class: " + week(true));
    }
    if (c.skiPlan("2027-01-01", "2027-06-01", 0).length !== 13) {
      bad.push("ski plan too long");
    }
    for (const [id, e] of Object.entries(x.EXERCISES)) {
      if (!used.has(id)) bad.push(id + " is in no session");
      if (!art.ART[id]) bad.push(id + " has no drawing");
      if (Object.keys(e.levels).join() !== "Easier,Standard,Harder") {
        bad.push(id + " needs three versions");
      }
      if (!x.GROUPS[e.group]) bad.push(id + " is in no group");
    }
    // Each version has its own drawings and words, and asks only for what someone who picked it has.
    const drawn = new Set(Object.keys(x.EXERCISES)), names = new Set();
    const lacks = {
      bands: /dumbbell/i,
      body: /\bbands?\b|backpack|bottle|dumbbell/i,
      dumbbells: /\bbands?\b|backpack|bottle/i,
    };
    for (const [gear, words] of Object.entries(lacks)) {
      for (const id of Object.keys(x.EXERCISES)) {
        const e = g.version(id, gear);
        // Easier, Standard and Harder don't look the same.
        const three = Object.keys(e.levels).map((level) =>
          levels.drawingOf(e, level)
        );
        if (new Set(three).size !== 3) {
          bad.push(gear + " " + id + " looks the same in two versions");
        }
        for (const name of three) {
          drawn.add(name);
          if (!art.ART[name]) bad.push(gear + " " + id + " has no drawing");
        }
        if (
          words.test(
            JSON.stringify([
              e.name,
              e.kit,
              e.how,
              e.levels,
              e.feel,
              e.avoid,
              e.note,
            ]),
          )
        ) {
          bad.push(gear + " " + id + " needs something else");
        }
        if (Object.keys(e.levels).join() !== "Easier,Standard,Harder") {
          bad.push(gear + " " + id + " needs three versions");
        }
        // Someone who has never done it can follow it: steps, where they'll feel it and a mistake to look out for.
        if (
          e.how.length < 2 ||
          [...e.how, e.feel, e.avoid].some((text) =>
            !/^[A-Z].+[.!]$/s.test(text || "")
          )
        ) {
          bad.push(gear + " " + id + " doesn't say how to do it");
        }
        if (e.art !== id && names.has(e.name)) {
          bad.push("two are called " + e.name);
        }
        names.add(e.name);
      }
    }
    for (const id of Object.keys(art.ART)) {
      if (!drawn.has(id)) bad.push("nothing uses the drawing " + id);
    }
    if (Object.keys(g.SWAPS).join() !== Object.keys(lacks).join()) {
      bad.push("a version nobody checked");
    }
    // Classes count push-ups, so they stay push-ups there.
    if (g.version("pushUp", "dumbbells").name !== "Floor press") {
      bad.push("no floor press");
    }
    if (g.version("pushUp", "dumbbells", true).name !== "Push-up") {
      bad.push("a class lost its push-ups");
    }
    // Nobody warms up, cools down or stretches with a weight.
    for (const cls of c.CLASSES) {
      for (const b of cls.blocks.filter((b) => b.together || cls.stretch)) {
        for (const id of b.stations) {
          if (/dumbbell/i.test(g.inClass(id, "dumbbells", cls, b).kit)) {
            bad.push(cls.name + " warms up with " + id);
          }
        }
      }
    }
    const needs = g.kitList(
      Object.keys(x.EXERCISES).map((id) => g.version(id, "body")),
    ).sort().join();
    if (needs !== "ball,chair,counter,doorway,outside wall,pillow,towel,wall") {
      bad.push("body weight needs " + needs);
    }
    return bad;
  });
  ok(
    !gaps.length,
    "at home: every exercise is written, drawn, in a session and timed" +
      (gaps.length ? ": " + gaps : ""),
  );

  // The player's hands and feet reach where they're put, nothing goes through the floor, and nothing jumps, also from the
  // end of a drawing back to its start.
  const slips = await t.p.evaluate(async () => {
    const [art, body] = await Promise.all(
      ["exercise-art", "exercise-figure"].map((f) =>
        import(`/${f}.js?v=__BUILD__`)
      ),
    );
    const bad = new Set(), far = (a, b) => body.size(body.minus(a, b));
    for (const [id, move] of Object.entries(art.ART)) {
      const shown = (move.still || move.poses).length;
      if (move.says.length !== shown || move.says.some((s) => !s)) {
        bad.add(id + " needs words for each picture");
      }
      if (
        move.cue &&
        (move.cue.length !== move.poses.length ||
          move.cue.some((c) => !move.says[c]))
      ) {
        bad.add(id + " has the wrong words while it moves");
      }
      const loop = art.loopOf(id);
      let last = null;
      for (let time = 0; time <= loop.total; time += 20) {
        const want = loop.moment(time), got = body.skeleton(want, loop.who);
        const joints = [got.head, got.at[0].at];
        for (const kind of ["arms", "legs"]) {
          got[kind].forEach((l, i) => {
            const name = id + " " + kind + i;
            if (far(l.to, want[kind][i].to) > 2.6) {
              bad.add(name + " can't reach");
            }
            if (l.mid[1] < (kind === "legs" ? 3.2 : 1.8) || l.to[1] < 1.6) {
              bad.add(name + " goes into the floor");
            }
            joints.push(l.mid, l.to);
          });
        }
        if (got.head[1] < 6.5) bad.add(id + " head goes into the floor");
        // The room moves along with someone who travels.
        const spots = joints.map((p) => [p[0] - want.x, p[1], p[2]]);
        if (last && spots.some((p, i) => far(p, last[i]) > 14)) {
          bad.add(id + " jumps at " + time);
        }
        last = spots;
      }
    }
    return [...bad];
  });
  ok(
    !slips.length,
    "at home: every drawing moves smoothly, on the floor" +
      (slips.length ? ": " + slips : ""),
  );
  const through = await t.p.evaluate(overlaps, 3);
  ok(
    !through.length,
    "at home: nothing in the drawings goes through anything else" +
      (through.length ? ": " + through : ""),
  );
  const sudden = await t.p.evaluate(jumps);
  ok(
    !sudden.length,
    "at home: no hand, elbow, knee, ball or band jumps" +
      (sudden.length ? ": " + sudden : ""),
  );
  const spun = await t.p.evaluate(spins);
  ok(
    !spun.length,
    "at home: no hand, elbow or knee spins around in the middle of a move" +
      (spun.length ? ": " + spun : ""),
  );
  const bent = await t.p.evaluate(joints);
  ok(
    !bent.length,
    "at home: every joint bends the way a body does, and no hand hides a face" +
      (bent.length ? ": " + bent : ""),
  );
  // Big hair, long ears and long nails fit in the picture. The shapes are measured, which is quicker than painting them.
  const outside = await t.p.evaluate(async () => {
    const [art, mesh, players] = await Promise.all(
      ["exercise-art", "exercise-mesh", "exercise-players"].map((f) =>
        import(`/${f}.js?v=__BUILD__`)
      ),
    );
    const bad = [], m = mesh.maker(), step = m.data.length / 60000;
    for (const id of Object.keys(art.ART)) {
      const { loop, cam } = art.viewOf(id);
      if (!loop.who.wig) continue;
      for (const share of [0, 0.2, 0.4, 0.6, 0.8]) {
        const { m: pose, b, ball } = art.scene(loop, loop.total * share);
        m.clear();
        players.player(
          m,
          cam,
          b,
          loop.who,
          "#2c3870",
          { blink: 0, time: 0 },
          ball?.at,
        );
        const shift = loop.art.travel ? pose.x : 0;
        let out = 0;
        for (let v = 0; v < m.count; v += 3) {
          const [x, y] = cam.see([
            m.data[v * step] - shift,
            m.data[v * step + 1],
            m.data[v * step + 2],
          ]);
          out = Math.max(out, 1 - x, x - 199, 1 - y);
        }
        if (out > 0) {
          bad.push(`${id} by ${out.toFixed(1)}`);
          break;
        }
      }
    }
    return bad;
  });
  ok(
    !outside.length,
    "at home: big hair and long nails aren't cut off at the edge" +
      (outside.length ? ": " + outside : ""),
  );

  ok(
    await home.getByRole("heading", { name: "Next: week 1, Legs & hips" })
      .isVisible() &&
      await home.locator("summary", { hasText: /^Week \d+/ }).count() === 12 &&
      await home.getByRole("img", { name: "0 of 36 sessions done" })
        .isVisible(),
    "at home: opens on week 1, with 12 weeks and none done",
  );
  const trans = home.locator("#home-trans");
  const closed = !await trans.getByText("Binding:").isVisible();
  await trans.locator("summary").click();
  ok(
    closed && await trans.getByText("Binding:").isVisible() &&
      await saved() === null,
    "at home: the trans and nonbinary section stays closed until tapped, and opening it saves nothing",
  );
  ok(
    await trans.getByRole("link", { name: "UW Medicine, May 2025" })
          .getAttribute("target") === "_blank" &&
      await home.locator("#sources").count() === 1 &&
      await home.locator("#sources a").count() > 30 &&
      !await home.locator("#sources a").first().isVisible(),
    "at home: advice says where it comes from, with every source in a closed list at the bottom",
  );
  await press("Open session");
  ok(
    await home.locator(".ex").count() === 17 &&
      await home.locator("summary", { hasText: "Inner thigh lift" })
        .isVisible() &&
      /2 × 10/.test(await home.innerText()),
    "at home: a session shows its warm-up, main work, ball work and cool-down, each with a drawing",
  );
  await press("Easier");
  ok(
    /Sit all the way onto a chair/.test(await home.innerText()) &&
      (await saved()).level === "Easier",
    "at home: choosing Easier changes every exercise, and is remembered",
  );
  const squat = home.locator(".home-part .fold", {
    has: t.p.locator("summary", { hasText: /^Squat/ }),
  });
  await squat.locator("summary").click();
  if (await squat.getByRole("button", { name: "See it move: Squat" }).count()) {
    await squat.getByRole("button", { name: "See it move: Squat" }).click();
    const drawing = () =>
      squat.locator("canvas").first().evaluate((c) => c.toDataURL());
    const before = await drawing();
    await t.p.waitForTimeout(900);
    ok(await drawing() !== before, "at home: See it move plays the drawing");
    await squat.getByRole("button", { name: "Stop: Squat" }).click();
    ok(
      await squat.locator("figure").count() === 2,
      "at home: Stop goes back to the two positions",
    );
  } else {ok(
      await squat.locator("figure").count() === 2,
      "at home: with motion off, the drawings stay still",
    );}

  // Short on time, then the guided workout.
  await press("Short on time");
  ok(
    await home.locator(".ex").count() === 8,
    "at home: the short version has fewer exercises",
  );
  await press("Start workout");
  const run = home.locator("#home-workout");
  await run.waitFor();
  ok(
    await run.getByRole("heading", { name: "March and reach" }).isVisible() &&
      await run.getByRole("button", { name: "Start 2:00" }).isVisible(),
    "at home: the guided workout starts with a timed warm-up",
  );
  await run.getByRole("button", { name: "Start 2:00" }).click();
  ok(
    await run.getByText("Get into position.").isVisible() &&
      await run.getByText("Don't start yet.").isVisible() &&
      await run.getByRole("button", { name: "Pause" }).isVisible(),
    "at home: a timed exercise gives a moment to get ready",
  );
  await run.getByRole("button", { name: "Pause" }).click();
  for (let i = 0; i < 3; i++) {
    await run.getByRole("button", { name: "Skip", exact: true }).click();
  }
  ok(
    await run.getByRole("img", { name: "Set 1 of 2" }).isVisible() &&
      await run.getByRole("heading", { name: "Squat", exact: true })
        .isVisible(),
    "at home: after the warm-up comes the first set of the main work",
  );
  await run.getByLabel("Reps or weight").fill("10, with 15 lb");
  await run.getByRole("button", { name: "Set done" }).click();
  ok(
    await run.getByText("Rest", { exact: true }).isVisible() &&
      await run.getByText("Up next. Just watch for now.").isVisible() &&
      await run.getByRole("img", { name: "Set 2 of 2" }).isVisible(),
    "at home: finishing a set starts a rest and shows what's next",
  );
  // Leaving halfway keeps the place, even after the app closes.
  await run.getByRole("button", { name: "Leave" }).click();
  await t.p.reload();
  await home.waitFor();
  ok(
    await home.getByRole("heading", { name: "Pick up where you left off" })
      .isVisible(),
    "at home: a workout left halfway can be picked up later",
  );
  await press("Carry on");
  for (let i = 0; i < 40 && await run.count(); i++) {
    const skip = run.getByRole("button", { name: /^Skip/ });
    await skip.click();
  }
  await home.getByRole("heading", { name: "That's a wrap" }).waitFor();
  await press("Too easy");
  await home.getByLabel("Note to yourself").fill("Did it in the kitchen");
  await press("Save to my log");
  ok(
    await home.locator("#home-cheer").getByText("First one done.")
      .isVisible() &&
      await home.locator("#home-cheer").getByText("Feet wet").isVisible() &&
      await home.getByRole("img", { name: "1 of 36 sessions done" })
        .isVisible() &&
      await home.getByRole("heading", {
        name: "Next: week 1, Shoulders & core",
      }).isVisible(),
    "at home: saving a workout cheers, gives a first badge and moves to the next session",
  );
  await press("Progress");
  ok(
    /Squat: 10, with 15 lb/.test(await home.innerText()) &&
      /Did it in the kitchen/.test(await home.innerText()) &&
      await home.getByRole("img", {
        name: "You trained on 1 day in the last 12 weeks",
      }).isVisible(),
    "at home: Progress shows the workout, what was lifted, the note and the calendar",
  );
  await home.locator("summary", { hasText: "Log something else" }).click();
  await home.getByLabel("What you did").selectOption("Dance floor");
  await press("Add to my log");
  await press("Progress");
  ok(
    await home.locator(".home-log li").count() === 2 &&
      /Dance floor/.test(await home.innerText()),
    "at home: anything else can be logged too",
  );
  await home.locator("#home-numbers summary").click();
  const pushUps = home.getByRole("group", { name: "Push-ups (reps)" });
  await pushUps.getByLabel("Week 1", { exact: true }).fill("8");
  await pushUps.getByLabel("Week 12").fill("15");
  ok(
    await pushUps.getByText("Up 7. Look at you.").isVisible(),
    "at home: the tests compare week 1 with week 12",
  );
  await done(t);

  // What someone has and how they play changes the program; two sessions that felt too easy suggest a harder version.
  t = await page(
    browser,
    base,
    {},
    "#at-home",
    "",
    (p) =>
      p.addInitScript(() => {
        if (localStorage.getItem("tsunami.home_program")) return;
        const log = ["a", "b", "c"].map((day, i) => ({
          id: "x" + i,
          on: "2026-12-0" + (i + 1),
          title: "Session",
          minutes: 40,
          week: 1,
          day,
          level: "Standard",
          feel: "easy",
        }));
        localStorage.setItem("tsunami.home_program", JSON.stringify({ log }));
      }),
  );
  await t.p.locator("#at-home").waitFor();
  const mine = t.p.locator("#at-home");
  await mine.getByRole("button", { name: "Switch to Harder" }).click();
  ok(
    await t.p.evaluate(() =>
          JSON.parse(localStorage.getItem("tsunami.home_program")).level
        ) === "Harder" &&
      !await mine.getByRole("button", { name: /^Switch to/ }).count(),
    "at home: two sessions that felt too easy suggest a harder version",
  );
  await mine.locator("#home-setup summary").click();
  await mine.getByRole("button", { name: "Goalie" }).click();
  await mine.getByRole("button", { name: "Body weight" }).click();
  await mine.locator("details[open] .home-session", { hasText: "Whole body" })
    .click();
  ok(
    await mine.locator("summary", { hasText: "Wall blocks" }).isVisible() &&
      await mine.locator("summary", { hasText: "Lying arm sweeps" })
        .isVisible(),
    "at home: goalies get blocks, and someone with no equipment gets exercises without any",
  );
  await done(t);

  // Dumbbells change the exercises, and the log remembers which version it was.
  t = await page(
    browser,
    base,
    {},
    "#at-home/1-a",
    "",
    (p) =>
      p.addInitScript(() => {
        if (localStorage.getItem("tsunami.home_program")) return;
        const squats = (id, on, gear, squat) => ({
          id,
          on,
          gear,
          title: "Legs & hips",
          minutes: 30,
          sets: { squat },
        });
        const log = [
          squats("d", "2026-12-01", "dumbbells", "10 with 20 lb"),
          squats("b", "2026-12-03", undefined, "10 slow"),
        ];
        localStorage.setItem(
          "tsunami.home_program",
          JSON.stringify({ band: false, log }),
        );
      }),
  );
  const iron = t.p.locator("#at-home"),
    gear = iron.getByRole("group", { name: "What you have" });
  await gear.waitFor();
  const before = await gear.getByRole("button", { name: "Body weight" })
    .getAttribute("aria-pressed");
  await gear.getByRole("button", { name: "Dumbbells" }).click();
  ok(
    before === "true" &&
      await iron.locator("summary", { hasText: "Goblet squat" }).isVisible() &&
      !await iron.locator("summary", { hasText: /^Squat/ }).count() &&
      await iron.getByText("What helps: wall, dumbbells, chair").isVisible() &&
      await t.p.evaluate(() => document.activeElement?.textContent) ===
        "Dumbbells",
    "at home: choosing Dumbbells changes the exercises, and someone who said they had no band starts on Body weight",
  );
  await iron.getByRole("button", { name: "Start workout" }).click();
  for (let i = 0; i < 4; i++) {
    await iron.getByRole("button", { name: "Skip", exact: true }).click();
  }
  const lifted = iron.getByText("Last time: 10 with 20 lb");
  for (let i = 0; i < 6 && !await lifted.count(); i++) {
    await iron.getByRole("button", { name: /^Skip/ }).click();
  }
  ok(
    await iron.getByRole("heading", { name: "Goblet squat" }).isVisible() &&
      await lifted.isVisible(),
    "at home: the workout shows what you lifted last time with the same equipment",
  );
  await iron.getByRole("button", { name: "Leave" }).click();
  await iron.getByRole("button", { name: "Progress" }).click();
  ok(
    await iron.getByText("Goblet squat: 10 with 20 lb").isVisible() &&
      await iron.getByText("Squat: 10 slow", { exact: true }).isVisible() &&
      await iron.locator(".home-log small", { hasText: "Dumbbells" })
          .count() === 1,
    "at home: the log names each exercise as it was done",
  );
  await t.p.evaluate(() => location.hash = "#at-home/stage");
  await iron.getByRole("heading", { name: "Main Stage" }).waitFor();
  ok(
    await iron.locator("summary", { hasText: "Dumbbell row" }).isVisible() &&
      await iron.locator("summary", { hasText: "Push-up" }).isVisible(),
    "at home: classes use the same equipment, and keep push-ups",
  );
  await done(t);

  // The card at the top of Training. With nothing booked it's something to do at home, and the link opens it.
  const onThe = (day) => (p) =>
    p.clock.install({ time: new Date(day + "T20:00:00Z") });
  const fresh = fixtures({
    practices: [],
    counts: [],
    signups: [],
    hist: { totals: { came: 0 } },
  });
  t = await page(browser, base, fresh, "#training", "", onThe("2027-01-20"));
  await t.p.locator("#training-today").getByRole("link", {
    name: "Open the new player guide",
  }).waitFor();
  ok(
    true,
    "training: someone who hasn't been to a practice sees the new player guide first",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures(),
    "#training",
    "",
    onThe("2027-01-20"),
  );
  const card = t.p.locator("#training-today");
  await card.getByRole("heading", { name: "First Chair" }).waitFor();
  ok(
    await card.getByText("Train at home: this week's ski class").isVisible() &&
      await card.getByText("A home workout to get ready for the ski trip.")
        .isVisible(),
    "training: today's card says it's a home workout",
  );
  await card.getByRole("link", { name: "Open the home workout" }).click();
  await t.p.locator("#at-home").getByRole("heading", { name: "First Chair" })
    .waitFor();
  ok(
    await t.p.locator("#at-home .home-music").isVisible(),
    "training: today's card opens the class it names",
  );
  await t.p.evaluate(() => location.hash = "#at-home/2-b");
  await t.p.locator("#at-home").getByRole("heading", {
    name: "Week 2: Shoulders & core",
  }).waitFor();
  await t.p.evaluate(() => location.hash = "#at-home");
  await t.p.locator("#at-home").getByRole("button", {
    name: "Program",
    exact: true,
  }).waitFor();
  ok(
    true,
    "at home: a link can open one workout, and the plain address opens the program",
  );
  // Body care links to the section for trans and nonbinary players, and the Goalie guide to the goalie class.
  await t.p.evaluate(() => location.hash = "#at-home/trans");
  const section = t.p.locator("#home-trans");
  await section.getByText("Binding:").waitFor();
  ok(
    await section.locator("summary").evaluate((el) => {
      const { top } = el.getBoundingClientRect();
      return document.activeElement === el && top >= 0 && top < innerHeight / 2;
    }),
    "at home: a link opens the section for trans and nonbinary players, and goes to it",
  );
  await t.p.evaluate(() => location.hash = "#at-home/goalie");
  await t.p.locator("#at-home").getByRole("heading", { name: "Show Stopper" })
    .waitFor();
  ok(
    await t.p.locator("#at-home summary", { hasText: "Corner reaches" })
      .isVisible(),
    "at home: a link opens the goalie class",
  );
  await done(t);
  // Someone with a practice today is told about it, also when Training is the first page they open.
  const booked = fixtures(),
    tonight = booked.tables.practices.find((p) => p.id === "p-open");
  Object.assign(tonight, {
    starts_at: "2027-01-21T02:45:00Z",
    ends_at: "2027-01-21T04:30:00Z",
  });
  booked.tables.signups = [{
    id: "s-today",
    practice_id: "p-open",
    user_id: booked.signInAs,
    role: "field",
    status: "confirmed",
    created_at: "2027-01-10T00:00:00Z",
  }];
  t = await page(browser, base, booked, "#training", "", onThe("2027-01-20"));
  const theirs = t.p.locator("#training-today");
  await theirs.getByRole("heading", { name: "Practice at 6:45 PM" }).waitFor();
  ok(
    await theirs.getByRole("link", { name: "See your practice" }).getAttribute(
      "href",
    ) === "#practice-p-open",
    "training: today's card says when someone's practice is",
  );
  await done(t);

  // An event may be a party, so the card doesn't call it a workout, and a party yesterday isn't training.
  Object.assign(tonight, { kind: "event", name: "Beta Test" });
  t = await page(browser, base, booked, "#training", "", onThe("2027-01-20"));
  await t.p.locator("#training-today").getByRole("heading", {
    name: "Beta Test at 6:45 PM",
  }).waitFor();
  ok(
    !await t.p.locator("#training-today").getByText("your workout").count(),
    "training: today's card doesn't call an event a workout",
  );
  await done(t);
  t = await page(browser, base, booked, "#training", "", onThe("2027-01-21"));
  await t.p.waitForFunction(() =>
    window.__CALLS.some((c) => c.table === "signups")
  );
  await t.p.waitForTimeout(300); // the card draws again once the answer is in
  ok(
    await t.p.locator("#training-today").getByRole("heading", {
      name: "First Chair",
    }).isVisible(),
    "training: an event yesterday doesn't count as practice",
  );
  await done(t);

  // The beeps have to be heard over a song. One that fades from its first moment measures about 0.08 here.
  t = await page(
    browser,
    base,
    {},
    "#at-home/bunny",
    "",
    (p) =>
      p.addInitScript(() => {
        Object.assign(window, { played: 0, opened: 0 });
        const { start } = OscillatorNode.prototype, Real = window.AudioContext;
        OscillatorNode.prototype.start = function (...when) {
          if (
            this.context instanceof Real && this.context.state === "running"
          ) window.played++;
          return start.apply(this, when);
        };
        window.AudioContext = class extends Real {
          constructor() {
            super();
            window.opened++;
          }
        };
        // As on an iPhone, which is the only kind of phone that mutes these in silent mode.
        Object.defineProperty(navigator, "audioSession", {
          value: { type: "auto" },
        });
        Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
      }),
  );
  const loud = await t.p.evaluate(async () => {
    const { tone } = await import("/home-workout.js?v=__BUILD__");
    const level = async (soft) => {
      const audio = new OfflineAudioContext(1, 44100 * 0.15, 44100);
      tone(audio, 880, 0.15, soft);
      const heard = (await audio.startRendering()).getChannelData(0);
      return Math.sqrt(heard.reduce((sum, v) => sum + v * v, 0) / heard.length);
    };
    return [await level(false), await level(true)];
  });
  ok(
    loud[0] > 0.35 && loud[1] > 0.15 && loud[1] < loud[0],
    "at home: a beep is loud enough to hear over a song",
    loud,
  );
  const phone = t.p.locator("#at-home");
  await phone.getByRole("button", { name: "Hear the beeps" }).click();
  await t.p.waitForFunction(() => window.played >= 2);
  ok(
    await t.p.evaluate(() => navigator.audioSession.type) === "ambient" &&
      await phone.getByText("Silent mode mutes the beeps.").isVisible(),
    "at home: someone can hear the beeps before a class, and they never stop a song",
  );
  await phone.getByRole("button", { name: "In silent mode too" }).click();
  await phone.getByText("they stop music playing on this device").waitFor();
  await t.p.evaluate(() => window.played = 0);
  await phone.getByRole("button", { name: "Start class" }).click();
  await t.p.waitForFunction(() => window.played === 1);
  ok(
    await t.p.evaluate(() =>
      navigator.audioSession.type === "playback" &&
      JSON.parse(localStorage.getItem("tsunami.home_program")).silent
    ),
    "at home: a class beeps as it starts, in silent mode too for someone who chose that",
  );
  const opened = await t.p.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange")); // back from the music app
    return window.opened;
  });
  await t.p.locator("#home-class").getByRole("button", { name: "Pause" })
    .click();
  ok(
    await t.p.evaluate(() => window.opened) > opened,
    "at home: the first tap after someone was in their music app turns the sound on again",
  );
  await done(t);

  // A class runs by itself: the clock moves on, the screen says what's next, and it goes in the log.
  t = await page(
    browser,
    base,
    {},
    "#at-home",
    "",
    (p) => p.clock.install({ time: new Date("2027-01-01T20:00:00Z") }),
  );
  const gym = t.p.locator("#at-home"), room = t.p.locator("#home-class");
  await gym.waitFor();
  const tap = (where, name) =>
    where.getByRole("button", { name, exact: true }).first().click();
  await tap(gym, "Classes");
  ok(
    await gym.getByRole("heading", { name: "69 days until the ski trip" })
      .isVisible() &&
      await gym.getByText(
        "Until your own plan starts Sun, Feb 14, everyone does the same class each week.",
      )
        .isVisible() &&
      !await gym.locator("#home-today").getByText("ski plan").count(),
    "at home: everyone gets a countdown to the team's ski trip",
  );
  await tap(gym, "I'm not going");
  const stay = await gym.getByRole("heading", { name: "Going skiing?" })
    .isVisible();
  await tap(gym, "Use the team trip, March 11 to 14");
  ok(
    stay &&
      await gym.getByRole("heading", { name: "69 days until the ski trip" })
        .isVisible(),
    "at home: someone who isn't going can turn the countdown off and on",
  );
  await gym.getByLabel("First day of skiing").fill("2027-01-12");
  await gym.getByLabel("First day of skiing").dispatchEvent("change");
  ok(
    await gym.getByRole("heading", { name: "11 days until you ski" })
      .isVisible() &&
      await gym.locator("#home-trip .home-pick").first().innerText().then((s) =>
        /Fri, Jan 1\s+Bunny Slope/.test(s)
      ) &&
      await gym.locator("#home-today").getByText("From your ski plan.")
        .isVisible() &&
      await gym.getByText("Then 3 more before you go.").isVisible(),
    "at home: the day of a ski trip turns into a plan",
  );
  await tap(gym, "Open Bunny Slope");
  // The clock here runs far ahead, and drawing every moment of it would take minutes. See it move is tested above.
  await t.p.emulateMedia({ reducedMotion: "reduce" });
  await tap(gym, "Start class");
  await room.waitFor();
  ok(
    await room.getByText("First up, march and reach. Welcome to Bunny Slope.")
      .isVisible() &&
      await room.getAttribute("data-beat") === "ready",
    "at home: a class opens on the whole screen and says what's first",
  );
  await t.p.clock.runFor(10_500);
  ok(
    await room.getAttribute("data-beat") === "work" &&
      await room.getByText("Warm-up, 1 of 3").isVisible(),
    "at home: the class starts by itself",
  );
  await t.p.clock.runFor(41_000);
  ok(
    await room.getAttribute("data-beat") === "rest" &&
      await room.getByText("Next, inchworm.").isVisible(),
    "at home: after the work comes a rest that names the next exercise",
  );
  await t.p.clock.runFor(10_000 + 22_000);
  ok(
    !/^(Go|Next)/.test(await room.getByRole("status").innerText()),
    "at home: the screen says something halfway through",
  );
  const captions = () => room.locator(".ex-frames").first().innerText();
  const standard = await captions();
  await tap(room, "Harder");
  ok(
    await captions() !== standard,
    "at home: a harder version has its own drawing in a class",
  );
  ok(
    await room.getByRole("button", { name: "Harder" }).getAttribute(
          "aria-pressed",
        ) === "true" &&
      await t.p.evaluate(() =>
          JSON.parse(localStorage.getItem("tsunami.home_program")).level
        ) === "Harder",
    "at home: you can switch versions in the middle of a class",
  );
  // The page Safari leaves on an iPhone Duo (webkit.org, "WebKit Features for Safari 27.1"): closed, closed on its side,
  // open, open on its side, and one of two windows side by side.
  const size = t.p.viewportSize(), cut = [];
  for (
    const [width, height] of [[382, 580], [594, 368], [669, 867], [951, 585], [
      385,
      571,
    ]]
  ) {
    await t.p.setViewportSize({ width, height });
    cut.push(
      ...await room.evaluate((el, at) => {
        const box = (e) => e.getBoundingClientRect(),
          foot = box(el.querySelector(".home-acts")).top;
        const clock = el.querySelector(".home-clock"),
          was = clock.textContent,
          found = [];
        // What it says halfway is picked at random, so this uses words as long as the longest.
        const says = el.querySelector(".home-says"), said = says.textContent;
        says.textContent =
          "Keep breathing, keep going, and keep that back flat, captain.";
        for (
          const e of [
            clock,
            says,
            ...el.querySelectorAll(".home-side .seg button"),
          ]
        ) {
          if (box(e).bottom > foot + 1) {
            found.push(at + ": " + e.textContent + " is under the buttons");
          }
        }
        says.textContent = said;
        clock.textContent = "2:00";
        if (clock.scrollWidth > clock.clientWidth) {
          found.push(at + ": 2:00 is wider than its half");
        }
        clock.textContent = was;
        return found;
      }, width + "x" + height),
    );
  }
  await t.p.setViewportSize(size);
  ok(
    !cut.length,
    "at home: a class fits an iPhone Duo, closed, open and on its side " +
      cut.join("; "),
  );
  await tap(room, "Pause");
  const stopped = await room.getByRole("timer").innerText();
  await t.p.clock.runFor(30_000);
  ok(
    await room.getByRole("timer").innerText() === stopped,
    "at home: Pause stops the class",
  );
  await tap(room, "Carry on");
  let counts = 0;
  const skipAll = async () => {
    for (let i = 0; i < 80 && await room.count(); i++) {
      if (await room.getByText("Go, and count your reps.").count()) counts++;
      await tap(room, "Skip");
    }
    await gym.getByRole("heading", { name: "That's a wrap" }).waitFor();
  };
  await skipAll();
  ok(counts === 1, "at home: a class asks you to count your reps in one round");
  await gym.getByLabel("How many squats did you count?").fill("14");
  await tap(gym, "Save to my log");
  const kept = await t.p.evaluate(() =>
    JSON.parse(localStorage.getItem("tsunami.home_program"))
  );
  ok(
    kept.log.length === 1 && kept.log[0].class === "bunny" &&
      kept.log[0].count === 14 && !kept.log[0].week &&
      await gym.locator("#home-cheer").isVisible() &&
      await gym.locator("#home-trip .home-pick").first().innerText().then((s) =>
        /Sun, Jan 3\s+First Chair/.test(s)
      ) &&
      await gym.getByRole("img", { name: "1 of 6 ski classes done" })
        .isVisible() &&
      await gym.locator("#home-today").getByText("You did Bunny Slope today.")
        .isVisible(),
    "at home: a finished class is logged, gets a flag on the map, and the ski plan moves on",
  );
  await gym.locator(".home-pick", { hasText: "Bunny Slope" }).last().click();
  await gym.getByText("14 squats in the last round").waitFor();
  const songs = await gym.locator(".home-music a").evaluateAll((all) =>
    all.map((a) => a.href)
  );
  ok(
    songs.length === 2 &&
      songs[0].startsWith("https://open.spotify.com/playlist/") &&
      songs[1].startsWith("https://music.apple.com/us/playlist/"),
    "at home: each class opens a playlist in Spotify or Apple Music",
  );
  await tap(gym, "Start class");
  await skipAll();
  await gym.getByLabel("How many squats did you count? Your best is 14.").fill(
    "16",
  );
  await tap(gym, "Save to my log");
  await gym.getByText("New best: 16 squats.").waitFor();
  ok(
    await gym.getByText("Outdid yourself").isVisible(),
    "at home: beating your own score earns a badge",
  );
  await gym.locator(".home-pick", { hasText: "Main Stage" }).click();
  await tap(gym, "With friends");
  await tap(gym, "Start class");
  for (let i = 0; i < 7; i++) await tap(room, "Skip");
  ok(
    await room.locator(".home-stations > li").count() === 3 &&
      await room.getByText("Opening number, round 1 of 3").isVisible(),
    "at home: with friends, every station shows at once",
  );
  await t.p.keyboard.press("Escape");
  ok(!await room.count(), "at home: Escape leaves the class");

  // Another page can run its own steps on the same clock, such as the Goalie guide's warm-up in the water.
  await t.p.evaluate(async () => {
    const { runClass } = await import("/home-class.js?v=__BUILD__");
    const picture = (text) => (moving) => {
      const p = document.createElement("p");
      p.textContent = text + (moving ? " moving" : " still");
      return p;
    };
    const root = runClass({
      cls: {
        name: "Pool warm-up",
        light: "blue",
        blocks: [{
          title: "In the water",
          stations: ["legs", "squat"],
          work: 30,
          rest: 10,
          rounds: 1,
          together: true,
        }],
        own: {
          legs: {
            name: "Easy legs",
            words: "Nothing fancy yet.",
            seconds: 60,
            picture: picture("A goal"),
          },
        },
      },
      onDone: (minutes) => {
        document.body.dataset.warm = String(minutes);
        root.remove();
      },
      onStop: () => root.remove(),
    });
    document.getElementById("at-home").append(root);
  });
  await room.waitFor();
  const first = await room.innerText();
  await t.p.clock.runFor(10_500);
  ok(
    /First up, easy legs\.\s+Welcome to Pool warm-up\./.test(first) &&
      /A goal moving\s+Nothing fancy yet\./.test(first) &&
      !await room.getByRole("button", { name: "Harder" }).count() &&
      await room.getByRole("timer").innerText() === "1:00",
    "at home: a class can have stations with their own picture, words and time",
  );
  await tap(room, "Pause");
  ok(
    await room.getByText("A goal still").isVisible(),
    "at home: Pause stops a station's own picture too",
  );
  await tap(room, "Skip");
  await tap(room, "Skip");
  ok(
    await room.getByRole("heading", { name: "Squat", exact: true })
      .isVisible() &&
      await room.getByRole("timer").innerText() === "30",
    "at home: exercises and other stations can be in the same class",
  );
  await tap(room, "Skip");
  ok(
    !await room.count() &&
      await t.p.evaluate(() => document.body.dataset.warm) === "2" &&
      await t.p.evaluate(() =>
          JSON.parse(localStorage.getItem("tsunami.home_program")).log.length
        ) === 2,
    "at home: a class from another page ends there, and isn't logged",
  );
  await done(t);

  // After a practice, the Practices page offers a short stretch for the pool deck, then a longer one for home.
  const swam = fixtures(),
    over = swam.tables.practices.find((p) => p.id === "p-open");
  Object.assign(over, {
    starts_at: "2027-01-21T02:45:00Z",
    ends_at: "2027-01-21T04:30:00Z",
  });
  swam.tables.signups = [{
    id: "s-over",
    practice_id: "p-open",
    user_id: swam.signInAs,
    role: "field",
    status: "confirmed",
    created_at: "2027-01-10T00:00:00Z",
  }];
  const at = (time) => (p) => p.clock.install({ time: new Date(time) });
  t = await page(
    browser,
    base,
    swam,
    "#practices",
    "",
    at("2027-01-21T04:35:00Z"),
  );
  const row = () => t.p.locator(".need", { hasText: "Open the stretch" });
  await row().waitFor();
  const lengths = await t.p.evaluate(async () => {
    const { classById, classMinutes } = await import(
      "/home-classes.js?v=__BUILD__"
    );
    return ["wring", "loose"].map((id) =>
      classById(id).name + " takes " + classMinutes(classById(id)) + " minutes"
    );
  });
  ok(
    (await row().innerText()).includes(lengths[0] + " on the pool deck"),
    "after practice: a stretch for the pool deck",
  );
  await row().getByRole("link", { name: "Open the stretch" }).click();
  const stretch = t.p.locator("#at-home"), hold = t.p.locator("#home-class");
  await stretch.getByRole("heading", { name: "Wring Out" }).waitFor();
  await t.p.emulateMedia({ reducedMotion: "reduce" });
  await stretch.getByRole("button", { name: "Start stretching" }).click();
  await hold.waitFor();
  await t.p.clock.runFor(10_500);
  ok(
    await hold.getAttribute("data-beat") === "work",
    "after practice: the stretches run by themselves, like a class",
  );
  await t.p.keyboard.press("Escape");
  await t.p.evaluate(() => location.hash = "#practices");
  await t.p.getByText("Upcoming practices").first().waitFor();
  ok(
    !await row().count(),
    "after practice: the stretch isn't suggested again once it's been opened",
  );
  await done(t);
  t = await page(
    browser,
    base,
    swam,
    "#practices",
    "",
    at("2027-01-21T06:00:00Z"),
  );
  await row().waitFor();
  ok(
    (await row().innerText()).includes(lengths[1] + " at home"),
    "after practice: later, a longer stretch for home",
  );
  await done(t);

  t = await page(browser, base, {}, "#at-home");
  await t.p.locator("#at-home").getByRole("button", { name: "Classes" })
    .click();
  ok(
    await t.p.locator("#home-stretch .home-pick").count() === 9,
    "at home: the stretches have a section of their own",
  );
  await t.p.locator("#at-home").getByRole("button", { name: "Exercises" })
    .click();
  await t.p.locator("#at-home summary", { hasText: "Seated eggbeater" })
    .click();
  ok(
    await t.p.locator("#at-home details[open] .ex-art").first().isVisible(),
    "at home: every exercise can be looked up",
  );
  const looked = t.p.locator("#at-home details[open]").first(), drawings = [];
  for (const level of ["Easier", "Standard", "Harder"]) {
    await looked.getByRole("button", { name: level, exact: true }).click();
    drawings.push(await looked.locator("figcaption").first().innerText());
  }
  ok(
    new Set(drawings).size === 3 &&
      await looked.getByRole("button", { name: "Harder" }).getAttribute(
          "aria-pressed",
        ) === "true",
    "at home: the three versions of an exercise can be compared",
  );
  await done(t);

  // The next person on a shared phone doesn't see the log, and its owner gets it back.
  t = await page(browser, base, fixtures(), "#account");
  const log = (id, on) => ({
    id,
    on,
    title: "Tea Dance",
    minutes: 21,
    note: id,
  });
  const onPhone = () =>
    t.p.evaluate(() => localStorage.getItem("tsunami.home_program"));
  const me = await t.p.evaluate(() => window.__FIXTURES.session.user.id);
  // One is already put away for them: they signed out before, and haven't opened the program since signing in.
  await t.p.evaluate(([id, first, e]) => {
    const live = {
      week: 1,
      day: "a",
      short: false,
      step: 2,
      started: 5,
      sets: {},
    };
    localStorage.setItem(
      "tsunami.home_program:" + id,
      JSON.stringify({ log: [first], numbers: { push0: "12" } }),
    );
    localStorage.setItem(
      "tsunami.home_program",
      JSON.stringify({ log: [e], numbers: { plank0: "40" }, live }),
    );
  }, [me, log("first", "2026-11-01"), log("me", "2026-12-01")]);
  await t.p.getByRole("button", { name: "Sign out", exact: true }).click();
  await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
  ok(await onPhone() === null, "at home: signing out puts the log away");
  const back = await t.p.evaluate(async ([id, e]) => {
    localStorage.setItem("tsunami.home_program", JSON.stringify({ log: [e] })); // added while signed out
    const { read, putAway } = await import("/home-log.js?v=__BUILD__");
    const other = read("someone-else").log.map((x) => x.id).join();
    const mine = read(id);
    return [
      other,
      mine.log.map((x) => x.id).join(),
      putAway(id),
      JSON.stringify(mine.numbers) + mine.live?.step + mine.round,
    ];
  }, [me, log("later", "2026-12-02")]);
  ok(
    back[0] === "later" && back[1] === "first,me,later" && back[2] === null,
    "at home: signing in again brings the log back, and nobody else gets it",
  );
  ok(
    /"push0":"12"/.test(back[3]) && /"plank0":"40"/.test(back[3]) &&
      back[3].endsWith("}21"),
    "at home: test numbers and a workout left halfway come back too",
  );
  await done(t);

  // After all 12 weeks they can go again, with their log and badges kept.
  t = await page(browser, base, {}, "#at-home", "", async (p) => {
    await p.addInitScript(() => {
      const log = [];
      for (let week = 1; week <= 12; week++) {
        for (const day of ["a", "b", "c"]) {
          log.push({
            id: week + day,
            on: "2026-12-01",
            title: "x",
            minutes: 30,
            week,
            day,
          });
        }
      }
      if (!localStorage.getItem("tsunami.home_program")) {
        localStorage.setItem("tsunami.home_program", JSON.stringify({ log }));
      }
    });
  });
  const again = t.p.locator("#at-home");
  await again.getByRole("heading", { name: "You finished all 12 weeks" })
    .waitFor();
  await again.getByRole("button", { name: "Start the 12 weeks again" }).click();
  await again.getByRole("heading", { name: "Next: week 1, Legs & hips" })
    .waitFor();
  const round2 = await t.p.evaluate(async () => {
    const { read, addEntry, badges, doneCount } = await import(
      "/home-log.js?v=__BUILD__"
    );
    const saved = read(),
      got = (d) => badges(d).filter((b) => b.got).map((b) => b.id).join();
    const before = got(saved);
    addEntry(saved, {
      on: "2026-12-30",
      title: "x",
      minutes: 30,
      week: 1,
      day: "a",
    });
    return [
      saved.log.length,
      doneCount(saved),
      /all/.test(before) && /base/.test(got(saved)),
    ].join();
  });
  ok(
    await again.getByText("Round 2: 0 of 36 sessions done").isVisible() &&
      round2 === "37,1,true",
    "at home: someone who finished can start the 12 weeks again and keep their log and badges",
  );
  await done(t);

  // With no signal, from the page the app shows then.
  const off = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await keepSignIn(off);
  await off.goto(base + "/offline.html#at-home");
  await off.locator("#at-home").waitFor();
  ok(
    await off.getByRole("heading", { name: "Next: week 1, Legs & hips" })
      .isVisible() &&
      await off.getByRole("button", { name: "← Back to schedule" }).isVisible(),
    "at home: opens with no signal",
  );
  await off.close();
}
module.exports = { testHomeTraining };
