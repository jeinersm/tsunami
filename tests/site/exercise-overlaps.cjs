// Finds hands, legs, balls, weights and furniture that go through each other in the drawings on Train at home. Runs in the
// page, for home-training.cjs. Every part of the body is a row of balls, about as thick as it's drawn, and two parts overlap
// by as much as their balls do. A person is about 100 tall. Returns one line for each pair that overlaps by more than most.
// A band is thin, so it counts as going through something sooner.
async function overlaps(most) {
  const [art, body, players] = await Promise.all(
    ["exercise-art", "exercise-figure", "exercise-players"].map((f) =>
      import(`/${f}.js?v=__BUILD__`)
    ),
  );
  const { plus, minus, times, dot, size, unit, mix } = body,
    { min, max, hypot } = Math;
  /** A width between the nearest rows of a list. */
  const between = (rows, at, column = 1) => {
    let i = 0;
    while (i < rows.length - 2 && rows[i + 1][0] < at) i++;
    const [p, q] = [rows[i], rows[i + 1]];
    return p[column] +
      (q[column] - p[column]) * max(0, min(1, (at - p[0]) / (q[0] - p[0])));
  };
  // How thick an arm and a leg are, from the shoulder or hip (0) to the elbow or knee (1) and the wrist or ankle (2).
  const LEG = [
    [0, 6.9],
    [0.3, 6.7],
    [0.6, 5.7],
    [0.85, 4.8],
    [1.12, 4.4],
    [1.36, 4.9],
    [1.6, 4.2],
    [2, 3.2],
  ];
  const ARM = [[0, 4.5], [0.22, 4.6], [0.5, 3.8], [0.8, 3.15], [1.22, 3.35], [
    1.5,
    3,
  ], [2, 2.25]];
  // The trunk from the hips (0) to the shoulders (1): half its width, half its depth and how far forward its middle is.
  const TRUNK = [[-0.2, 3.4, 3.4, -0.8], [-0.06, 8.8, 6.8, -1], [
    0.18,
    9.1,
    6.4,
    -0.3,
  ], [0.34, 7.9, 5.6, 0.4]]
    .concat([[0.48, 7.9, 5.6, 0.6], [0.78, 10.1, 6.6, 0.2], [
      0.9,
      9.6,
      5.7,
      -0.4,
    ], [1.05, 4.3, 3.9, -0.5]]);

  const partsOf = (b, who) => {
    const g = 0.5 + 0.5 * (who.limb || 1),
      parts = { head: [[players.headAt(b), 11.2]] };
    const row = (from, to, widths, base, until, more = 0) =>
      Array.from({ length: 9 }, (_, j) => {
        const q = until * j / 8;
        return [mix(from, to, q), between(widths, base + q) * g + more];
      });
    ["R", "L"].forEach((n, i) => {
      const a = b.arms[i],
        l = b.legs[i],
        way = unit(a.end),
        toe = unit(l.end),
        shin = minus(l.mid, l.to);
      parts[n + " upper arm"] = row(a.from, a.mid, ARM, 0, 1).slice(3);
      parts[n + " forearm"] = row(a.mid, a.to, ARM, 1, 1);
      parts[n + " hand"] = a.grip
        ? [[plus(a.to, times(way, 2.5)), 3]]
        : [[2, 2.4], [5, 1.9], [8, 1.4]].map((
          [q, r],
        ) => [plus(a.to, times(way, q)), r]);
      parts[n + " thigh"] = row(l.from, l.mid, LEG, 0, 1, 0.4);
      parts[n + " shin"] = row(l.mid, l.to, LEG, 1, 1);
      const up = unit(minus(shin, times(toe, dot(shin, toe))));
      parts[n + " foot"] = [[-2, 0, 3.1], [2, -0.4, 3.3], [6.4, -1.3, 3]]
        .map((
          [x, y, r],
        ) => [plus(l.to, plus(times(toe, x), times(up, y))), r * g]);
    });
    return parts;
  };
  /** How deep a ball is in the trunk. */
  const inTrunk = (b, who, p, r) => {
    const { wide = 1, hips = 1, deep = 1 } = who;
    let near = 1e9, at = 0, middle = p, o = b.at[0].o;
    for (let j = 0; j < b.at.length - 1; j++) {
      const from = b.at[j].at, line = minus(b.at[j + 1].at, from);
      const t = min(
          1,
          max(j ? 0 : -1, dot(minus(p, from), line) / dot(line, line)),
        ),
        q = plus(from, times(line, t));
      const d = size(minus(p, q));
      if (d < near) {
        [near, at, middle, o] = [d, (j + t) / (b.at.length - 1), q, b.at[j].o];
      }
    }
    if (at < -0.18) return -9;
    const v = minus(p, plus(middle, times(o.f, between(TRUNK, at, 3)))),
      f = dot(v, o.f),
      z = dot(v, o.r);
    const w = between(TRUNK, at) *
      (hips + (wide - hips) * min(1, max(0, (at - 0.3) / 0.4)));
    const flat = hypot(f, z),
      edge = flat / (hypot(f / (between(TRUNK, at, 2) * deep), z / w) || 1e-6);
    return edge - flat + r - max(0, Math.abs(dot(v, o.u)) - 1);
  };
  const inBox = ([low, high], p, r) => {
    const q = [0, 1, 2].map((i) => max(low[i] - p[i], p[i] - high[i])),
      away = hypot(...q.map((x) => max(0, x)));
    return r - (away > 0 ? away : max(...q));
  };
  /** The furniture and walls, as boxes. */
  const roomOf = ({ chair, counter, door, wall, side }) => {
    const list = [["floor", [[-999, -99, -999], [999, 0, 999]]]];
    if (chair) {
      for (const { low, high } of art.chairOf(chair)) {
        list.push(["chair", [low, high]]);
      }
    }
    if (counter) {
      list.push(["counter", [[counter[0], 0, -36], [
        counter[0] + 28,
        counter[1],
        36,
      ]]]);
    }
    if (door) {
      const [x, z, wide = 6] = door;
      for (const q of [z, z - 70]) {
        list.push(["door", [[x, 0, q], [x + wide, 150, q + wide]]]);
      }
      list.push(["wall", [[x, 0, z - 160], [x + wide, 150, z - 70]]]);
    }
    if (wall !== undefined) {
      list.push([
        "wall",
        wall > 0
          ? [[wall, -9, -99], [wall + 99, 199, 99]]
          : [[wall - 99, -9, -99], [wall, 199, 99]],
      ]);
    }
    if (side !== undefined) {
      list.push(["wall", [[-120, -9, side], [120, 199, side + 99]]]);
    }
    return list;
  };

  const found = [];
  for (const id of Object.keys(art.ART)) {
    const loop = art.loopOf(id),
      { art: move, who } = loop,
      room = roomOf(move),
      worst = {};
    for (let i = 0; i < 24; i++) {
      const { b, ball, bells, bands, pack } = art.scene(
          loop,
          loop.total * i / 24,
          0,
          1,
        ),
        parts = partsOf(b, who),
        names = Object.keys(parts);
      const note = (pair, deep) => worst[pair] = max(worst[pair] || 0, deep);
      const touch = (name, list, others) => {
        for (const other of others) {
          for (const [p, r] of list) {
            for (const [q, s] of parts[other]) {
              note(name + " / " + other, r + s - size(minus(p, q)));
            }
          }
        }
      };
      names.forEach((x, k) => {
        // Parts that are joined, and thighs side by side at the hips, always touch.
        const joined = (y) =>
          x[0] === y[0] && /arm|hand/.test(x) === /arm|hand/.test(y) ||
          /thigh/.test(x) && /thigh/.test(y);
        touch(x, parts[x], names.slice(k + 1).filter((y) => !joined(y)));
        for (const [p, r] of parts[x]) {
          for (const [name, box] of room) {
            note(x + " / " + name, inBox(box, p, r));
          }
        }
        if (/hand|forearm|shin|foot/.test(x)) {
          for (const [p, r] of parts[x]) {
            note(x + " / trunk", inTrunk(b, who, p, r));
          }
        }
      });
      const things = bells.map(({ name, at, way, more }) => [
        name + " weight",
        [-6 - more, -3, 0, 3, 6 + more].map((
          q,
        ) => [plus(at, times(way, q)), Math.abs(q) > 5 ? 4.4 : 1.2]),
        name === "both" ? /hand|forearm/ : new RegExp(name + " hand"),
      ]);
      if (ball) things.push(["ball", [[ball.at, players.BALL]], /hand/]);
      if (pack) {
        const spots = [-5, 0, 5].flatMap((y) => [-2.5, 2.5].map((z) => [y, z]));
        const list = spots.map((
          [y, z],
        ) => [plus(pack.at, plus(times(pack.u, y), times(pack.r, z))), 4.6]);
        things.push(["backpack", list, /hand|forearm/]);
      }
      for (const [name, list, held] of things) {
        touch(name, list, names.filter((x) => !held.test(x)));
        for (const [p, r] of list) {
          note(name + " / trunk", inTrunk(b, who, p, r));
          for (const [other, box] of room) {
            note(name + " / " + other, inBox(box, p, r));
          }
        }
      }
      for (const { list } of bands) {
        // Not the few points at each end, where it's held or stood on.
        const free = list.slice(3, -3).map(({ at }) => [at, 2]);
        touch("band", free, names.filter((x) => !/hand|foot/.test(x)));
        for (const [p, r] of free) note("band / trunk", inTrunk(b, who, p, r));
      }
    }
    for (const [pair, deep] of Object.entries(worst)) {
      if (deep > most) found.push(`${id}: ${pair} ${deep.toFixed(1)}`);
    }
  }
  return found;
}

// Finds a hand, a foot, a ball, a weight or a band that is suddenly somewhere else. Runs in the page, for home-training.cjs.
// Where something moves far between two pictures, it looks at shorter and shorter times. A fast move gets smaller. A jump
// doesn't.
async function jumps() {
  const [art, players] = await Promise.all(
    ["exercise-art", "exercise-players"].map((f) =>
      import(`/${f}.js?v=__BUILD__`)
    ),
  );
  const { hypot, max } = Math, found = [];
  const past = (p, q, far) => p.map((x, i) => x + q[i] * far);
  for (const id of Object.keys(art.ART)) {
    const loop = art.loopOf(id), bad = {};
    const at = (time) => {
      const { b, ball, bells, bands } = art.scene(loop, time, 0, 1),
        spots = { head: past(b.head, b.skull.f, 8) };
      ["R", "L"].forEach((n, i) => {
        for (const [name, l] of [["arm", b.arms[i]], ["leg", b.legs[i]]]) {
          spots[`${n} ${name}`] = l.mid,
            spots[`${n} end of ${name}`] = past(
              l.to,
              l.end,
              6 / hypot(...l.end),
            );
        }
      });
      // A hand also turns.
      b.arms.forEach((a, i) =>
        spots["RL"[i] + " thumb"] = past(a.to, players.palmOf(a, i).across, 5)
      );
      if (ball) spots.ball = ball.at;
      for (const { name, at, way } of bells) {
        spots[name + " weight"] = past(at, way, 5);
      }
      bands.forEach(({ list }, k) => {
        for (const q of [0, 0.25, 0.5, 0.75, 1]) {
          const { at, n, cord = 0 } = list[Math.round(q * (list.length - 1))];
          spots[`band ${k} at ${q}`] = past(at, n, 1.5 * (1 - cord));
        }
      });
      return spots;
    };
    const far = (p, q, name) => hypot(...p[name].map((x, i) => x - q[name][i]));
    let before = at(0);
    for (let time = 0; time < loop.total; time += 40) {
      const after = at(time + 40);
      for (const name in after) {
        if (far(before, after, name) < 1.5) continue;
        let from = time, to = time + 40, p = before, q = after;
        for (let i = 0; i < 6; i++) {
          const half = (from + to) / 2, m = at(half);
          if (far(p, m, name) > far(m, q, name)) to = half, q = m;
          else from = half, p = m;
        }
        const step = far(p, q, name);
        if (step > 0.9) bad[name] = max(bad[name] || 0, step);
      }
      before = after;
    }
    for (const [name, step] of Object.entries(bad)) {
      found.push(`${id}: ${name} ${step.toFixed(1)}`);
    }
  }
  return found;
}
module.exports = { overlaps, jumps };
