// The moving people in the training guides: no hand or elbow may flip over from one picture to the next. Still pictures
// don't show it, so this goes through every pose a sixtieth of a second at a time and measures how fast each one turns. For
// the referee it also measures how deep a hand or a forearm goes into the other arm or the body.
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const FAST = 1500; // degrees a second. A quick swimming stroke reaches 1400, and the flips started at 2000.
const site = join(__dirname, "../../site");

async function measure({ fast, scenes: water }) {
  const [body, players, people] = await Promise.all(
    ["exercise-figure", "exercise-players", "guide-people"].map((f) =>
      import(`/${f}.js?v=__BUILD__`)
    ),
  );
  const scenes = water ? await import("/rules-scenes.js?v=__BUILD__") : null;
  const { cross, dot, minus, mix, plus, size, times, unit } = body,
    each = 1000 / 60,
    found = [],
    through = [];
  const WHERE = ["right hand", "right elbow", "left hand", "left elbow"];
  const spots = (b) =>
    b.arms.flatMap((l, i) => {
      const { way, across } = players.palmOf(
        l,
        i,
        minus(b.arms[1 - i].to, l.to),
      );
      const line = unit(minus(l.to, l.from)),
        out = minus(l.mid, l.from),
        side = minus(out, times(line, dot(out, line)));
      // An arm that's nearly straight has no elbow to speak of.
      return [
        [way, across, cross(way, across)],
        size(side) > 2.5 ? [unit(side)] : null,
      ];
    });
  const watch = (name) => {
    let before = null, worst = [0], seen = 0;
    return {
      see(b) {
        const now = spots(b);
        now.forEach((axes, i) => {
          const old = before?.[i];
          if (!axes || !old) return;
          const same = axes.reduce((sum, v, n) => sum + dot(v, old[n]), 0),
            c = axes.length > 1 ? (same - 1) / 2 : same;
          const speed = Math.round(
            Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI / each *
              1000,
          );
          if (speed > worst[0]) {
            worst = [speed, WHERE[i], `${(seen * each / 1000).toFixed(2)}s`];
          }
        });
        before = now, seen++;
      },
      end: () => worst[0] > fast && found.push(`${name} ${worst.join(" ")}`),
    };
  };
  /** How deep a hand or a forearm is in the other arm or in the body. Each is a row of balls. A person is about 100 tall. */
  const deepest = (b, who) => {
    const away = players.outside(b, who), sleeve = who.covered ? 0.7 : 0;
    const hands = b.arms.map((l) =>
      [[2, 2.6], [5, 2.8], [8, 2]].map((
        [q, r],
      ) => [plus(l.to, times(unit(l.end), q)), r])
    );
    const arms = b.arms.map((l) =>
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map((
        q,
      ) => [mix(l.mid, l.to, q / 8), 3.3 - q * 0.09 + sleeve])
    );
    const high = b.arms.map((l) =>
      [3, 4, 5, 6, 7, 8].map((
        q,
      ) => [mix(l.from, l.mid, q / 8), 4.5 - q * 0.15 + sleeve])
    );
    const both = (x, y) =>
      Math.max(
        ...x.flatMap(([p, r]) => y.map(([q, s]) => r + s - size(minus(p, q)))),
      );
    const inBody = (x) => Math.max(...x.map(([p, r]) => size(away(p, r))));
    return Math.max(
      both(arms[0], arms[1]),
      both(hands[0], arms[1]),
      both(hands[1], arms[0]),
      both(hands[0], hands[1]),
      both([...hands[0], ...arms[0]], high[1]),
      both([...hands[1], ...arms[1]], high[0]),
      ...[...hands, ...arms.map((x) => x.slice(3))].map(inBody),
    );
  };
  const turns = (name, pose, states, [speed, who, most], long) => {
    const go = people.forTests.mover(pose(states[0], 0), speed, who, most),
      eye = watch(name);
    let t = 0;
    for (const state of states) {
      for (let k = 0; k < long / each; k++) {
        eye.see(go(pose(state, t += each), each));
      }
    }
    eye.end();
  };
  const { CAST } = players,
    { saving, showing, signalling, signals, PARTS, SIGNALS } = people.forTests;
  for (const zone of people.ZONES.keys()) {
    turns(
      `goalie ${zone}`,
      saving,
      [null, zone, null],
      [15, CAST.mint, 700],
      1000,
    );
  }
  PARTS.forEach((part, i) =>
    turns(`swimmer ${part}`, showing, [part, PARTS[(i + 1) % PARTS.length]], [
      9,
      CAST.rose,
    ], 1200)
  );
  for (const signal of SIGNALS) {
    turns(`referee ${signal}`, signalling, ["none", signal, "none"], [
      11,
      CAST.honey,
    ], 1500);
    const pose = signals("none"),
      go = people.forTests.mover(signalling("none", 0), 11, CAST.honey);
    let t = 0, worst = 0;
    for (
      const [state, long] of [["none", 500], [signal, 4700], ["none", 700]]
    ) {
      for (let k = 0; k < long / each; k++) {
        // With motion off, the page goes straight to each pose and never draws the way there.
        const ms = people.still() ? 0 : each;
        worst = Math.max(
          worst,
          deepest(go(pose(state, t += each, ms), ms), CAST.honey),
        );
      }
    }
    if (worst > 1.8) through.push(`${signal} ${worst.toFixed(1)}`);
  }
  for (const [name, moment] of Object.entries(scenes?.forTests.MOMENTS || {})) {
    const { WHITE, BLUE } = scenes.forTests,
      first = moment.at(0, 0),
      white = people.forTests.mover(first.white, 17, WHITE);
    const blue = people.forTests.mover(
      first.blue(white(first.white, 0)),
      17,
      BLUE,
    );
    const eyes = [watch(`white ${name}`), watch(`blue ${name}`)];
    for (let t = 0; t < 3300; t += each) {
      const now = moment.at(t / 1000, t), W = white(now.white, each);
      eyes[0].see(W), eyes[1].see(blue(now.blue(W), each));
    }
    eyes.forEach((eye) => eye.end());
  }
  // The swimmers in Swim sets go around in a loop, so each one is measured as it's drawn.
  const swimmers = await import("/swimmers.js?v=__BUILD__");
  for (const [move, pose] of Object.entries(swimmers.POSES)) {
    for (const name of ["rose", "honey"]) {
      const who = swimmers.swimmerOf(name),
        eye = watch(`swimming ${move} ${name}`);
      let worst = 0;
      for (let t = 0; t < 3000; t += each) {
        const b = people.bonesOf(pose(t), who);
        eye.see(b), worst = Math.max(worst, deepest(b, who));
      }
      eye.end();
      if (worst > 1.8) {
        through.push(`swimming ${move} ${name} ${worst.toFixed(1)}`);
      }
    }
  }
  return { found, through };
}

/** What turns too fast, in a page from harness.cjs. The poses aren't exported, so they're added to the files on the way in.
 * The names of the poses come from the code, so a new one is checked without anyone remembering to add it here. */
async function fastTurns(p) {
  const read = (file) =>
    existsSync(join(site, file)) ? readFileSync(join(site, file), "utf8") : "";
  const people = read("guide-people.js"), scenes = read("rules-scenes.js");
  const names = (word) => [
    ...new Set(
      [...people.matchAll(new RegExp(`\\b${word} === "([\\w-]+)"`, "g"))].map((
        m,
      ) => m[1]),
    ),
  ];
  const cases = [
    ...(people.split("function signalling(")[1] || "").matchAll(
      /^ +case "([\w-]+)":/gm,
    ),
  ].map((m) => m[1]);
  const lists = {
    PARTS: ["", ...names("part")],
    SIGNALS: [...new Set([...names("signal"), ...cases])],
  };
  const serve = (file, code, more) =>
    p.route(
      (url) => url.pathname === "/" + file,
      (r) =>
        r.fulfill({
          contentType: "text/javascript",
          body: `${code}\nexport const forTests = ${more};`,
        }),
    );
  await serve(
    "guide-people.js",
    people,
    `{ mover, saving, showing, signalling, signals, PARTS: ${
      JSON.stringify(lists.PARTS)
    }, SIGNALS: ${JSON.stringify(lists.SIGNALS)} }`,
  );
  if (scenes) {
    await serve("rules-scenes.js", scenes, "{ MOMENTS, WHITE, BLUE }");
  }
  await p.reload();
  return {
    ...await p.evaluate(measure, { fast: FAST, scenes: !!scenes }),
    ...lists,
  };
}
module.exports = { fastTurns };
