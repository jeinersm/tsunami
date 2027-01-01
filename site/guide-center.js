// @ts-check
// The pictures in the center forward and center defender guides. centerShot is the two of them in front of the goal, drawn
// like the goalie in guide-people.js: the shot is seen from the side of the pool. The goal is behind them, to the left.
import { ballOf } from "./exercise-art.js?v=__BUILD__";
import { blend, camera, frame, mix, plus, times } from "./exercise-figure.js?v=__BUILD__";
import { show } from "./exercise-mesh.js?v=__BUILD__";
import { player, smooth, swimmerOf } from "./exercise-players.js?v=__BUILD__";
import { bonesOf, solid, springy, stage, still } from "./guide-people.js?v=__BUILD__";
import { ballNode, svg } from "./pool-svg.js?v=__BUILD__";

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./guide-people.js").Pose} Pose */

const { sin, cos, max, abs, PI } = Math;
const WATER = 100, EVERYWHERE = [-999, 999, -999, 999];
const FORWARD = { ...swimmerOf("rose"), goggles: false, hair: "buzz", color: "#f4f6f8" },
  DEFENDER = { ...swimmerOf("deep"), goggles: false, hair: "buzz", color: "#2f5fa8" };

/** Which way to look at each shot, and how long one takes. */
const SHOTS = {
  sweep: { from: [58, 9], x: 92, long: 4400 },
  backhand: { from: [36, 9], x: 104, long: 4400 },
  layout: { from: [14, 9], x: 96, long: 4600 },
};

/** Both of them t seconds in. The goal is toward -x, so the center forward faces +x with their back to it.
 * @param {keyof typeof SHOTS} kind @param {number} t @param {number} time @returns {{ forward: Pose, defender: Pose, ball: V }} */
function posesAt(kind, t, time) {
  const bob = sin(time / 420) * 0.8, kick = time / 230, y = WATER - 25;
  const back = 1 - smooth(3.3, 4, t); // everything goes back to the start
  const take = smooth(0.7, 1.1, t) * back, step = smooth(1.05, 1.5, t) * back, go = smooth(1.5, 1.95, t) * back;
  const gone = t > 1.82 && t < 3.6;
  const legs = (/** @type {number} */ x, /** @type {number} */ z, /** @type {number} */ up) =>
    [0, 1].map((i) => {
      const s = i ? -1 : 1, a = kick + i * PI;
      return [[x - 4 + cos(a) * 6 + up * 30, y - 34 + up * 26, z + s * (13 + sin(a) * 5)], [1, 0.1, s * 0.7], [
        0.7,
        -0.5,
        s * 0.5,
      ]];
    });
  /** @type {V} */ const float = kind === "sweep" ? [30, WATER + 3 + bob, 7] : [29, WATER + 3 + bob, 14];
  /** @type {V} */ let hand = float;
  /** @type {Pose} */ let forward;
  const seal = kind === "backhand" ? [-9, WATER + 2, -15] : [-9, WATER + 2, 15];
  if (kind === "layout") {
    // Back flat on the water, the ball up over the head, then to the goal.
    const lie = step * (1 - smooth(2.3, 3, t));
    hand = mix(mix(float, [26, WATER + 24, 12], take), mix([34, WATER + 40, 12], [0, WATER + 30, 10], go), step);
    forward = {
      p: [4 + lie * 42, y + bob + lie * 13, 0],
      root: [10 - lie * 66, 0, 0, 0],
      chest: [6 - lie * 12, 0, 0],
      head: [-12 + lie * 22, 0, -14 * (1 - lie), 0],
      arch: [0],
      shrug: [take * 2, 0],
      arms: [
        [hand, [-0.4, 0.2, 1], [0.2 - go, 1 - go * 0.6, 0], [-1, 0.3, 0]],
        [mix([8, WATER + 1, -20], [34, WATER - 2, -30], lie), [-0.4, -0.6, -1], [0.6, 0, -0.8], [0, -1, 0]],
      ],
      legs: legs(4 + lie * 56, 0, lie * 0.8),
    };
  } else {
    // The sweep turns to their left, the backhand to their right. The arm stays straight and low all the way around.
    const s = kind === "sweep" ? -1 : 1, turn = s * (step * 34 + go * 46);
    const a = kind === "sweep" ? 0.35 - step * 0.1 - go * 2.1 : 0.25 + go * 1.9, far = 30;
    const px = 2 + step * 8, pz = s * step * 5;
    const round = /** @type {V} */ ([px + cos(a) * far, WATER + 6 + go * 4, pz + sin(a) * far]);
    hand = mix(mix(float, [27, WATER + 6, 10], take), round, step);
    const free = kind === "sweep"
      ? mix(mix([13, WATER + 1, -20], [16, WATER + 1, -20], step), [2, WATER + 2, -30], go)
      : mix(/** @type {V} */ (seal), [16, WATER + 1, -20], step);
    forward = {
      p: [px, y + bob + step * 5, pz],
      root: [10, 0, turn * 0.5, 0],
      chest: [6, 0, turn * 0.6],
      head: [-10, 0, s * (10 + go * 26), 0],
      arch: [0],
      shrug: [take * 2, 0],
      arms: [
        [
          hand,
          [-0.3, -0.7, 0.8],
          [cos(a), 0.1, sin(a)],
          kind === "sweep" ? [sin(a), 0, -cos(a)] : [-sin(a), 0, cos(a)],
        ],
        [free, [-0.4, -0.7, -1], [0.7, 0, -0.6], [0, -1, 0]],
      ],
      legs: legs(px, pz, 0),
    };
  }
  // The defender leans on one shoulder. On the sweep that's the right one, on the backhand the left.
  const side = kind === "sweep" ? 1 : kind === "backhand" ? -1 : 0.25, late = smooth(1.5, 1.9, t) * back;
  const dx = -25 + (kind === "layout" ? -step * 5 : 2), dz = side * 11;
  const front = [dx + 22, WATER + 3 + late * 24, dz - side * 2];
  const defender = {
    p: [dx, y + 1 + sin(time / 420 + 2) * 0.8 + late * 2, dz],
    root: [14, 0, 0, 0],
    chest: [8, 0, 0],
    head: [-12, 0, -side * 8, 0],
    arch: [0],
    shrug: [late * 2, late * 2],
    arms: [
      [[front[0], front[1], dz + 13], [-0.4, -0.7, 1], [0.8, 0.5, 0], [0.4, -0.9, 0]],
      [[front[0], front[1] - late * 12, dz - 13], [-0.4, -0.7, -1], [0.8, 0.5, 0], [0.4, -0.9, 0]],
    ],
    legs: legs(dx, dz, 0),
  };
  /** @type {V} */ let ball = plus(hand, take > 0.5 ? [3, 3, kind === "sweep" ? -2 : 1] : [2, 1, 0]);
  if (gone) {
    const f = (t - 1.82) / 0.62,
      from = kind === "sweep" ? [4, WATER + 12, -34] : kind === "backhand" ? [4, WATER + 12, 36] : [2, WATER + 34, 11];
    ball = /** @type {V} */ ([
      from[0] - f * 150,
      from[1] + sin(max(0, f) * 2) * 6,
      from[2] + (kind === "sweep" ? 1 : -0.2) * f * 6,
    ]);
  }
  return { forward, defender, ball };
}

/** A shot from in front of the goal, over and over: sweep, backhand or layout. @param {string} name @param {number} [hold] stays
 * at this many seconds in */
export function centerShot(name, hold) {
  const kind = /** @type {keyof typeof SHOTS} */ (name), { from, x, long } = SHOTS[kind];
  const cam = camera(/** @type {[number, number]} */ (from), 1.5, x, 205), sun = blend("#f0cb4b", "#ffffff", 0.62);
  const first = posesAt(kind, 0, 0), a = springy(first.forward, 22), d = springy(first.defender, 15);
  /** Water that faces whoever is looking. @param {number} near @param {number} low @param {string} color @param {number} time */
  const water = (near, low, color, time) => {
    const top = Array.from({ length: 27 }, (_, i) => {
      const s = -118 + i * 9, high = WATER - low + sin(s * 0.11 + time / 700 + near) * 1.5 - cam.to[1] * near;
      return /** @type {V} */ (plus(plus(times(cam.to, near), times(cam.right, s)), [0, high, 0]));
    });
    for (let i = 0; i < 26; i++) {
      const [l, r] = [top[i], top[i + 1]];
      solid.flat([[l[0], -60, l[2]], [r[0], -60, r[2]], r, l], cam.to, color);
    }
    return top;
  };
  return stage((page, time, ms) => {
    // Held still, it shows the moment the ball leaves.
    const t = hold ?? (still() ? 1.8 : (time % long) / 1000), now = posesAt(kind, t, time);
    solid.clear();
    water(-46, 0, "#a5dde0", time);
    const back = solid.used;
    player(solid, cam, bonesOf(d.go(now.defender, hold == null ? ms : 0), DEFENDER), DEFENDER, "#2f5fa8", {
      blink: (time + 1300) % 3700 > 3580 ? 1 : 0,
      time,
    });
    player(solid, cam, bonesOf(a.go(now.forward, hold == null ? ms : 0), FORWARD), FORWARD, "#ffffff", {
      blink: time % 3900 > 3780 ? 1 : 0,
      time,
    });
    if (abs(now.ball[0]) < 130) ballOf(solid, now.ball, frame([t > 1.8 ? t * 700 : 20, 24, 30]));
    for (
      const [near, low, color] of /** @type {[number, number, string][]} */ ([[40, 5, "#7cc9cf"], [50, 19, "#56b2bd"]])
    ) {
      const top = water(near, low, color, time * 1.1 + near * 20);
      solid.tube(top.map((at) => ({ at, a: 0.7, color: "#eafafa" })), { sides: 5, line: 0 });
    }
    show(page, solid, cam, back, solid.used, sun, EVERYWHERE);
  }).root;
}

// ---- From above -------------------------------------------------------------------------------------------------------

/** Someone in the water from above. at is where, and turn is how far to their own right they've turned from facing away from
 * the goal. Arms and legs are places to go through, from the shoulder or hip, right one first. To their right is toward -x.
 * @typedef {{ at: number[], turn?: number, arms: number[][][], legs: number[][][] }} Swimmer */

/** @param {Swimmer} s @param {typeof FORWARD | typeof DEFENDER} who */
function fromAbove({ at, turn = 0, arms, legs }, who) {
  const line = (/** @type {number[][]} */ points, /** @type {number} */ width, /** @type {string} */ stroke) =>
    svg("polyline", { points: points.join(" "), class: "above-water", stroke, "stroke-width": width });
  const limb = (/** @type {number[][]} */ points, /** @type {number} */ width) => [
    line(points, width + 4, "#1f2745"),
    line(points, width, who.skin),
  ];
  return svg(
    "g",
    { transform: `translate(${at}) rotate(${turn})` },
    // Legs are under the water.
    svg(
      "g",
      { opacity: 0.42 },
      legs.map((leg, i) => limb([[i ? 10 : -10, -4], ...leg], 15)),
      svg("ellipse", { cx: 0, cy: -6, rx: 21, ry: 14, fill: who.pants, stroke: "#1f2745", "stroke-width": 2 }),
    ),
    arms.map((arm, i) => limb([[i ? 27 : -27, 0], ...arm], 13)),
    svg("rect", {
      x: -35,
      y: -13,
      width: 70,
      height: 26,
      rx: 13,
      fill: who.skin,
      stroke: "#1f2745",
      "stroke-width": 2,
    }),
    // The cap, with an ear on each side and a nose the way they face.
    svg("circle", { cx: 0, cy: 21, r: 4, fill: who.skin, stroke: "#1f2745", "stroke-width": 2 }),
    [-19, 19].map((cx) => svg("circle", { cx, cy: 3, r: 6, fill: who.color, stroke: "#1f2745", "stroke-width": 2 })),
    svg("circle", { cx: 0, cy: 2, r: 19, fill: who.color, stroke: "#1f2745", "stroke-width": 2 }),
  );
}

const LEAN = [[-46, -4], [-36, 18]], LEAN2 = [[46, -4], [36, 18]]; // arms bent, hands in front
const KICK = [[-24, 6], [-20, 24]], KICK2 = [[24, 6], [20, 24]];
/** What each picture shows. ball is where it is, and shot the way it goes. more is a second defender.
 * @type {Record<string, { forward: Swimmer, defender: Swimmer, more?: Swimmer, ball?: number[], shot?: string, label: string }>} */
const ABOVE = {
  right: {
    label: "The defender is on center forward's right shoulder. The way to the right corner is open.",
    forward: {
      at: [204, 176],
      turn: 34,
      arms: [[[-44, -12], [-34, -30]], [[52, 10], [40, 34]]],
      legs: [[[-22, 2], [-20, 14]], [[24, 14], [30, 40]]],
    },
    defender: { at: [158, 122], turn: -8, arms: [LEAN, [[42, 12], [34, 30]]], legs: [KICK, KICK2] },
    ball: [214, 232],
    shot: "M226 224C262 196 268 130 262 50",
  },
  left: {
    label: "The defender is on center forward's left shoulder. The way to the left corner is open.",
    forward: {
      at: [196, 176],
      turn: -34,
      arms: [[[-52, 10], [-40, 34]], [[44, -12], [34, -30]]],
      legs: [[[-24, 14], [-30, 40]], [[22, 2], [20, 14]]],
    },
    defender: { at: [242, 122], turn: 8, arms: [[[-42, 12], [-34, 30]], LEAN2], legs: [KICK, KICK2] },
    ball: [186, 232],
    shot: "M174 224C138 196 132 130 138 50",
  },
  middle: {
    label: "The defender is tight behind center forward, in the middle. Center forward turns past them.",
    forward: {
      at: [200, 180],
      arms: [[[-46, 14], [-22, 40]], [[42, -8], [36, -28]]],
      legs: [[[-24, 14], [-30, 40]], [[22, 2], [20, 14]]],
    },
    defender: { at: [203, 124], arms: [[[-44, 14], [-34, 34]], [[44, 14], [34, 34]]], legs: [KICK, KICK2] },
    ball: [184, 234],
    shot: "M172 226C118 210 112 150 140 96",
  },
  front: {
    label: "The defender is in front of center forward, between them and the ball. Center forward holds one side.",
    forward: {
      at: [216, 142],
      turn: 24,
      arms: [[[-46, 6], [-36, 26]], [[56, 6], [74, 24]]],
      legs: [[[-22, 2], [-20, 14]], [[24, 14], [30, 40]]],
    },
    defender: { at: [168, 194], turn: 20, arms: [LEAN, [[42, 12], [34, 30]]], legs: [KICK, KICK2] },
    ball: [368, 156],
    shot: "M350 158C330 160 318 162 300 162",
  },
  drop: {
    label: "One defender is behind center forward and another has dropped in front.",
    forward: { at: [200, 158], arms: [LEAN, LEAN2], legs: [KICK, KICK2] },
    defender: { at: [203, 102], arms: [LEAN, LEAN2], legs: [KICK, KICK2] },
    more: { at: [214, 224], turn: 170, arms: [LEAN, LEAN2], legs: [KICK, KICK2] },
    ball: [166, 200],
    shot: "M154 210C126 232 92 252 56 268",
  },
  // Turning for a kickout, with the defender on the left shoulder.
  hold: {
    label: "Center forward's left arm holds the defender off, and the ball is in front of the right hand.",
    forward: {
      at: [196, 176],
      turn: -34,
      arms: [[[-52, 10], [-40, 34]], [[44, -12], [34, -30]]],
      legs: [[[-24, 14], [-30, 40]], [[22, 2], [20, 14]]],
    },
    defender: { at: [242, 122], turn: 8, arms: [[[-42, 12], [-34, 30]], LEAN2], legs: [KICK, KICK2] },
    ball: [186, 232],
  },
  quarter: {
    label: "Center forward has turned a quarter of the way to the goal, with the ball ahead and the defender behind.",
    forward: {
      at: [178, 150],
      turn: 96,
      arms: [[[-40, 18], [-24, 42]], [[44, -10], [36, -28]]],
      legs: [[[-20, -12], [-24, -26]], [[24, 14], [28, 34]]],
    },
    defender: { at: [236, 130], turn: 40, arms: [[[-42, 12], [-34, 30]], LEAN2], legs: [KICK, KICK2] },
    ball: [122, 124],
    shot: "M206 226C150 220 128 186 124 146",
  },
  "let-go": {
    label: "Center forward has let the ball go, and the defender is still holding on.",
    forward: {
      at: [178, 150],
      turn: 96,
      arms: [[[-42, 10], [-52, 24]], [[42, 10], [52, 24]]],
      legs: [[[-20, -12], [-24, -26]], [[24, 14], [28, 34]]],
    },
    defender: { at: [226, 140], turn: 70, arms: [[[-34, 22], [-22, 46]], [[34, 22], [22, 46]]], legs: [KICK, KICK2] },
    ball: [104, 122],
  },
  // Getting around a defender who is in front.
  "one-way": {
    label: "Center forward swims a stroke or two to one side, and the defender goes with them.",
    forward: {
      at: [196, 146],
      turn: 58,
      arms: [[[-40, 22], [-30, 48]], [[40, 0], [44, -20]]],
      legs: [[[-14, -26], [-12, -46]], [[14, -26], [14, -46]]],
    },
    defender: { at: [168, 206], turn: 64, arms: [[[-40, 20], [-30, 44]], LEAN2], legs: [KICK, KICK2] },
    shot: "M176 140C158 136 146 134 126 134",
  },
  "other-way": {
    label: "Center forward changes direction, and the defender is still going the first way.",
    forward: {
      at: [206, 158],
      turn: -30,
      arms: [[[-46, 10], [-40, 32]], [[48, -8], [50, -34]]],
      legs: [[[-22, 6], [-16, 20]], [[22, 6], [16, 20]]],
    },
    defender: { at: [146, 190], turn: 74, arms: [[[-40, 20], [-30, 44]], LEAN2], legs: [KICK, KICK2] },
    shot: "M226 146C262 146 284 166 288 196",
  },
  // The center defender's side of it.
  pinned: {
    label: "The defender is stuck on the outside of center forward, who has the whole goal to shoot at.",
    forward: {
      at: [250, 172],
      turn: -34,
      arms: [[[-52, 10], [-40, 34]], [[44, -12], [34, -30]]],
      legs: [[[-24, 14], [-30, 40]], [[22, 2], [20, 14]]],
    },
    defender: { at: [298, 120], turn: 8, arms: [[[-42, 12], [-34, 30]], LEAN2], legs: [KICK, KICK2] },
    ball: [238, 228],
    shot: "M226 220C186 190 160 130 150 50",
  },
  "short-side": {
    label: "The defender is on the middle side of center forward, who only has the near post to shoot at.",
    forward: {
      at: [262, 172],
      turn: 34,
      arms: [[[-44, -12], [-34, -30]], [[52, 10], [40, 34]]],
      legs: [[[-22, 2], [-20, 14]], [[24, 14], [30, 40]]],
    },
    defender: { at: [216, 120], turn: -8, arms: [LEAN, [[42, 12], [34, 30]]], legs: [KICK, KICK2] },
    ball: [272, 228],
    shot: "M286 220C316 190 300 120 280 50",
  },
  "ball-side": {
    label: "The defender is between the ball and center forward, with their hips up behind them.",
    forward: { at: [226, 142], arms: [LEAN, LEAN2], legs: [KICK, KICK2] },
    defender: {
      at: [160, 178],
      turn: 62,
      arms: [[[-38, 22], [-28, 48]], [[40, -8], [44, -30]]],
      legs: [[[-12, -28], [-16, -50]], [[12, -28], [18, -50]]],
    },
    ball: [36, 236],
    shot: "M54 230C76 222 92 214 106 208",
  },
};
/** Center forward and their defender from above, with the goal at the top. @param {string} id */
export function above(id) {
  const { forward, defender, more, ball, shot, label } = ABOVE[id];
  const [x, y] = ball || [0, 0], end = (shot || "").match(/[\d.]+/g)?.map(Number).slice(-4) || [];
  const turn = Math.atan2(end[3] - end[1], end[2] - end[0]) * 180 / PI;
  return svg(
    "svg",
    { viewBox: "0 0 400 310", class: "guide-scene", role: "img", "aria-label": label },
    svg("rect", { width: 400, height: 310, fill: "#d9efec" }),
    svg("path", { d: "M0 128H400", stroke: "#4c6358", "stroke-width": 1.5, "stroke-dasharray": "9 7", opacity: 0.5 }),
    svg("path", { d: "M112 40v-24h176v24", fill: "none", stroke: "#4c6358", "stroke-width": 5 }),
    svg("text", { x: 362, y: 114, fill: "#4c6358", class: "above-mark" }, "2 m"),
    fromAbove(defender, DEFENDER),
    more ? fromAbove(more, DEFENDER) : null,
    fromAbove(forward, FORWARD),
    shot && svg("path", {
      d: shot,
      fill: "none",
      stroke: "#d6457f",
      "stroke-width": 4,
      "stroke-dasharray": "2 8",
      "stroke-linecap": "round",
    }),
    shot &&
      svg("path", { d: "M0 0l-14-8v16z", fill: "#d6457f", transform: `translate(${end.slice(2)}) rotate(${turn})` }),
    ball && svg("g", { transform: `translate(${x} ${y})` }, ballNode({ r: 11, className: "" })),
  );
}
