// Finds a hand, an elbow or a knee that spins around in the middle of a slow move, in the drawings on Train at home. Every
// picture of it can look right and the movement still looks wrong, so this measures how fast it turns. Runs in the page, for
// home-training.cjs.
async function spins() {
  const [art, body, players] = await Promise.all(
    ["exercise-art", "exercise-figure", "exercise-players"].map((f) =>
      import(`/${f}.js?v=__BUILD__`)
    ),
  );
  const { cross, dot, minus, size, times, unit } = body,
    { max, min } = Math,
    DEG = 180 / Math.PI,
    FRAME = 1000 / 60;
  const turn = (cos) => Math.acos(max(-1, min(1, cos))) * DEG;
  const found = [];
  for (const id of Object.keys(art.ART)) {
    const loop = art.loopOf(id), worst = {};
    const at = (time) => {
      const { b } = art.scene(loop, time, 0, 1), spots = {};
      b.arms.forEach((l, s) => {
        const { way, across } = players.palmOf(l, s);
        spots["RL"[s] + " hand"] = [way, across, cross(way, across)];
      });
      for (const [what, limbs] of [["elbow", b.arms], ["knee", b.legs]]) {
        limbs.forEach((l, s) => {
          const line = unit(minus(l.to, l.from)),
            out = minus(l.mid, l.from),
            side = minus(out, times(line, dot(out, line)));
          // A nearly straight arm or leg can turn without anyone seeing it.
          spots["RL"[s] + " " + what] = size(side) > 2.5 ? [unit(side)] : null;
        });
      }
      return spots;
    };
    let before = at(0);
    for (let time = FRAME; time <= loop.total; time += FRAME) {
      const after = at(time), ms = loop.moment(time).next.ms;
      for (const what in after) {
        const p = before[what], q = after[what];
        if (!p || !q) continue;
        const cos = p.length > 1
          ? (dot(p[0], q[0]) + dot(p[1], q[1]) + dot(p[2], q[2]) - 1) / 2
          : dot(p[0], q[0]);
        const speed = turn(cos) / FRAME * 1000;
        // A throw or a jump turns fast, and so does a short move. Half a turn, spread over a whole move, is at most 270.
        if (speed > 300 && speed * ms / 1000 > 650) {
          worst[what] = max(worst[what] || 0, speed);
        }
      }
      before = after;
    }
    for (const what in worst) {
      found.push(`${id}: ${what} ${worst[what].toFixed(0)}`);
    }
  }
  return found;
}
module.exports = { spins };
