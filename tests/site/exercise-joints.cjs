// Finds bodies that bend in ways a body can't, in the drawings on Train at home: a knee that folds forward, a foot that points
// backward, a wrist turned too far. Also a face that hands hide, and a ball that isn't round. Runs in the page, for
// home-training.cjs. The limits leave room for the deepest stretches here, and stop well short of a joint that goes the wrong
// way. Elbows are left out: which way one bends depends on how the whole arm turns, and this can't tell.
async function joints() {
  const [art, body, players] = await Promise.all(
    ["exercise-art", "exercise-figure", "exercise-players"].map((f) =>
      import(`/${f}.js?v=__BUILD__`)
    ),
  );
  const { camera, cross, dot, into, minus, plus, size, times, unit } = body,
    { abs, max, min } = Math,
    DEG = 180 / Math.PI;
  const clamp = (x) => max(-1, min(1, x)),
    tilt = (x) => Math.asin(clamp(x)) * DEG;
  const angle = (a, b) => Math.acos(clamp(dot(a, b))) * DEG;
  /** v without the part along n. */
  const flat = (v, n) => minus(v, times(n, dot(v, n)));
  const around = (from, to, axis) =>
    Math.atan2(dot(cross(from, to), axis), dot(from, to)) * DEG;
  /** v turned the way that takes a straight to b. */
  const carried = (v, a, b) => {
    const s = plus(a, b), k = dot(v, s) / max(0.05, 1 + dot(a, b));
    return minus(v, minus(times(s, k), times(b, 2 * dot(v, a))));
  };
  const found = [], TIMES = 24;
  for (const id of Object.keys(art.ART)) {
    const loop = art.loopOf(id), cam = camera(loop.art.cam), worst = {};
    let hidden = 0;
    for (let i = 0; i < TIMES; i++) {
      const { b, ball, bells } = art.scene(loop, loop.total * i / TIMES, 0, 1);
      const note = (what, by, most) => {
        if (by > most) worst[what] = max(worst[what] || 0, by);
      };
      b.legs.forEach((l, s) => {
        const n = "RL"[s],
          thigh = unit(minus(l.mid, l.from)),
          shin = unit(minus(l.to, l.mid)),
          toe = unit(l.end);
        const t = into(b.pelvis, thigh),
          out = t[2] * (s ? -1 : 1),
          bend = angle(thigh, shin);
        note(n + " thigh back", tilt(-t[0]), 46);
        note(n + " thigh across", tilt(-out), 42);
        note(n + " thigh out", tilt(out), 88);
        note(n + " knee folded", bend, 160);
        const front = carried(b.pelvis.f, times(b.pelvis.u, -1), thigh),
          foot = flat(toe, shin);
        // Which way the knee points, next to the hips, and the toes next to the knee. With the thigh pulled up to the chest there's
        // no telling.
        if (bend > 18) {
          if (t[1] < 0.3) {
            note(
              n + " knee turned",
              abs(around(front, flat(times(shin, -1), thigh), thigh)),
              130,
            );
          }
          if (size(foot) > 0.6) {
            note(
              n + " foot turned",
              angle(unit(foot), unit(flat(thigh, shin))),
              80,
            );
          }
        } else if (size(foot) > 0.6) {
          note(
            n + " foot turned",
            angle(unit(foot), unit(flat(front, shin))),
            80,
          );
        }
        note(n + " toes up", angle(toe, shin), 138);
      });
      b.arms.forEach((l, s) => {
        const n = "RL"[s],
          upper = unit(minus(l.mid, l.from)),
          fore = unit(minus(l.to, l.mid)),
          end = unit(l.end);
        const u = into(b.chest, upper),
          { across, thin } = players.palmOf(
            l,
            s,
            minus(b.arms[1 - s].to, l.to),
          );
        note(n + " arm back", tilt(-u[0]), 68);
        note(n + " arm across", tilt(u[2] * (s ? 1 : -1)), 60);
        note(n + " elbow folded", angle(upper, fore), 156);
        note(n + " wrist bent", angle(fore, end), 108);
        note(n + " wrist sideways", abs(tilt(dot(fore, across))), 82);
        note(n + " wrist curled", tilt(-dot(fore, thin)), 85);
      });
      note("neck bent", angle(b.skull.u, b.chest.u), 64);
      note(
        "neck turned",
        abs(around(flat(b.chest.f, b.skull.u), b.skull.f, b.skull.u)),
        82,
      );
      if (ball?.o) {
        note("ball flat", 1 - min(size(ball.o.u), size(ball.o.r)), 0.01);
      }

      // Whether two of the eyes and the mouth are behind a hand, a forearm, the ball or a weight.
      const { f, u, r } = b.skull, head = players.headAt(b);
      if (dot(f, cam.to) < 0.12) continue;
      const over = b.arms.flatMap((l) => [
        ...[0, 3.5, 7].map((q) => [plus(l.to, times(unit(l.end), q)), 2.6]),
        ...[0.2, 0.5, 0.8].map((
          q,
        ) => [plus(times(l.mid, 1 - q), times(l.to, q)), 2.6]),
      ]);
      if (ball) over.push([ball.at, players.BALL]);
      for (const { at, way } of bells) {
        for (const q of [-5, 0, 5]) over.push([plus(at, times(way, q)), 3.4]);
      }
      const covered = [[9.5, 2, 3.6], [9.5, 2, -3.6], [10.5, -4, 0]].filter(
        ([x, y, z]) => {
          const spot = plus(
            head,
            plus(times(f, x), plus(times(u, y), times(r, z))),
          );
          return over.some(([p, wide]) => {
            const v = minus(p, spot), near = dot(v, cam.to);
            return near > 1 && size(minus(v, times(cam.to, near))) < wide;
          });
        },
      );
      if (covered.length > 1) hidden++;
    }
    for (const [what, by] of Object.entries(worst)) {
      found.push(
        `${id}: ${what} ${
          what === "ball flat" ? by.toFixed(2) : by.toFixed(0)
        }`,
      );
    }
    // In passing is fine.
    if (hidden > TIMES / 4) found.push(`${id}: face hidden`);
  }
  return found;
}
module.exports = { joints };
