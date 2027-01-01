// @ts-check
// The team from Train at home swimming, for the swims at practice (team-swims.js). They're drawn the same way as the people in
// the training guides (guide-people.js), seen from the side of the pool, with the part under the water showing through.
import { ballOf } from "./exercise-art.js?v=__BUILD__";
import { camera, frame } from "./exercise-figure.js?v=__BUILD__";
import { show } from "./exercise-mesh.js?v=__BUILD__";
import { CAST, player } from "./exercise-players.js?v=__BUILD__";
import { bonesOf, EVERYWHERE, solid, stage, still, WATER } from "./guide-people.js?v=__BUILD__";

/** @typedef {import("./guide-people.js").Pose} Pose */
/** @typedef {"sprint" | "easy" | "flat" | "high" | "low" | "jump" | "back"} Move */
/** @typedef {{ who: string, move: Move, ball?: boolean }} Swimmer */

const { sin, cos, PI } = Math;

/** One stroke of head-up freestyle, as places the hand goes through. Each is the hand (forward, up and out from the shoulder),
 * which way the elbow points, and which way the fingers point. The palm faces down in front, and back while it pulls. */
const STROKE = [
  [40, 2, 6, 0, 0.7, 1, 1, -0.1],
  [30, -14, 8, 0.2, 0.5, 1, 0.5, -1],
  [8, -27, 8, 0.2, 0.2, 1, 0.1, -1],
  [-17, -17, 14, -0.3, 0.6, 1, -0.6, -1],
  [-15, 3, 21, -0.2, 1, 0.6, -0.5, -0.9],
  [8, 12, 22, 0, 1, 0.5, 0.6, -0.9],
  [30, 11, 12, 0, 1, 0.7, 0.9, -0.5],
];
/** Where a loop of places is at q, smoothly. @param {number[][]} keys @param {number} q */
function around(keys, q) {
  const n = keys.length, x = (((q % 1) + 1) % 1) * n, i = Math.floor(x), f = x - i;
  const [a, b, c, d] = [-1, 0, 1, 2].map((k) => keys[(i + k + n) % n]);
  return b.map((_, j) =>
    b[j] + 0.5 * f * (c[j] - a[j] + f * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + f * (3 * (b[j] - c[j]) + d[j] - a[j])))
  );
}
/** Someone with a hand at their side has the other one in front. @param {0 | 1} i right (0) or left */
const side = (i) => i ? -1 : 1;
const BOTH = /** @type {(0 | 1)[]} */ ([0, 1]);

/** What the body does at each moment of a move. @type {Record<Move, (time: number) => Pose>} */
export const POSES = {
  /** All out, with their head up. */
  sprint(time) {
    const q = time / 900, roll = sin(q * 2 * PI) * 13, y = WATER - 9 + sin(q * 4 * PI) * 0.8;
    return {
      p: [-16, y - 3, 0],
      root: [77, 0, 0, roll * 0.5],
      chest: [-20, 0, roll * 0.4],
      head: [-52, 0, -roll * 0.6, 0],
      arch: [-6],
      shrug: [0, 3],
      arms: BOTH.map((i) => {
        const s = side(i), k = around(STROKE, q + i / 2);
        return [[19 + k[0], y + 8 + k[1], s * (k[2] + 6)], [k[3], k[4], s * k[5]], [k[6], k[7], 0], [k[7], -k[6], 0]];
      }),
      legs: BOTH.map((i) => {
        const s = side(i), kick = sin(q * 6 * PI + i * PI);
        return [[-64, y - 7 + kick * 8, s * 6], [0, -1, s * 0.2], [-1, -0.25 - kick * 0.3, 0]];
      }),
    };
  },
  /** The same stroke, taken slowly. */
  easy: (time) => POSES.sprint(time * 0.5),
  /** Waiting to go: flat on the surface, away from the wall. */
  flat(time) {
    const y = WATER - 9 + sin(time / 500) * 0.8, k = time / 520;
    return {
      p: [-14, y - 5, 0],
      root: [68, 0, 0, 0],
      chest: [-16, 0, 0],
      head: [-44, 0, 0, 0],
      arch: [-4],
      shrug: [0, 2],
      arms: BOTH.map((i) => {
        const s = side(i);
        return [[38 + sin(k) * 3, y - 5, s * (19 + cos(k) * 6)], [0, 0.2, s], [1, 0, -s * 0.3], [
          0,
          -1,
          s * cos(k) * 0.4,
        ]];
      }),
      legs: BOTH.map((i) => {
        const s = side(i), a = k * 1.3 + i * PI;
        return [[-38 + cos(a) * 7, y - 24 + sin(a) * 4, s * 16], [0.7, -0.3, s], [-0.3, -0.6, s]];
      }),
    };
  },
  /** Eggbeater with both hands out of the water. */
  high: (time) => treading(time, [1, 1]),
  /** Eggbeater with their hands on the surface. */
  low: (time) => treading(time, [0, 0]),
  /** Jumping out of eggbeater, with one hand reaching up. */
  jump(time) {
    const t = time % 2600 / 2600,
      up = t < 0.14 ? sin(t / 0.14 * PI / 2) : t < 0.5 ? cos((t - 0.14) / 0.36 * PI / 2) : 0;
    return treading(time, [up, 0], up * 17 - (t > 0.75 ? sin((t - 0.75) * 4 * PI) * 4 : 0));
  },
  /** On their back, kicking, with their hands by their hips. */
  back(time) {
    const q = time / 900, y = WATER - 9 + sin(q * 2 * PI) * 0.7;
    return {
      p: [14, y - 4, 0],
      turn: 180,
      root: [-80, 0, 0, 0],
      chest: [6, 0, 0],
      head: [16, 0, 0, 0],
      arch: [2],
      shrug: [0, 0],
      arms: BOTH.map((i) => {
        const s = side(i), k = time / 330 + i;
        return [[10 + sin(k) * 2, y - 5, s * (24 + cos(k) * 3)], [0, -0.5, s], [1, 0, s * 0.15], [0, -1, 0]];
      }),
      legs: BOTH.map((i) => {
        const s = side(i), kick = sin(q * 6 * PI + i * PI);
        return [[62, y - 6 + kick * 7, s * 6], [0, 1, s * 0.2], [1, 0.3 - kick * 0.3, 0]];
      }),
    };
  },
};
/** @param {number} time @param {number[]} hands how far up each hand is, from the surface (0) to all the way up (1)
 * @param {number} [lift] how far out of the water they are @returns {Pose} */
function treading(time, hands, lift = 0) {
  const high = Math.max(...hands), bob = sin(time / 380) * 1.2, k = time / 190, y = WATER - 24 + high * 7 + bob + lift;
  /** @param {number[]} a @param {number[]} b @param {number} q */
  const part = (a, b, q) => a.map((v, n) => v + (b[n] - v) * q);
  return {
    p: [-4, y, 0],
    root: [8, 0, 0, 0],
    chest: [-3, 0, 0],
    head: [-2, 0, 0, 0],
    arch: [0],
    shrug: [0, high * 4],
    arms: BOTH.map((i) => {
      const s = side(i), wave = sin(time / 400);
      const low = [[14, WATER - 1 + bob + lift * 0.4, s * (25 + wave * 4)], [-0.3, -0.7, s], [0.8, 0.1, s * 0.5], [
        0,
        -1,
        0,
      ]];
      const top = [[9 + sin(time / 300) * 2, WATER + 43 + bob + lift, s * 21], [0.1, -0.5, s], [0.15, 1, 0], [1, 0, 0]];
      // On the way up, the hand goes around the face.
      const arc = sin(hands[i] * PI), way = low.map((v, n) => part(v, top[n], hands[i]));
      way[0] = [way[0][0] + arc * 12, way[0][1], way[0][2] + s * arc * 10];
      return way;
    }),
    legs: BOTH.map((i) => {
      const s = side(i), a = k + i * PI;
      return [[6 + cos(a) * 8, y - 31 + sin(a) * 3, s * (17 - sin(a) * 7)], [0.9, 0.3, s], [0.8, -0.4, s * 0.5]];
    }),
  };
}

/** Ready for the pool: no socks, warmers or tights. @param {string} name */
export const swimmerOf = (name) => {
  const who = CAST[name];
  return { ...who, wet: true, covered: who.covered, tights: false, warmers: undefined, shoes: who.skin };
};

/** The same pose somewhere else along the pool. Someone who's turned around has their own forward the other way.
 * @param {Pose} pose @param {number} x @returns {Pose} */
function moved(pose, x) {
  const by = pose.turn ? -x : x,
    limb = (/** @type {number[][]} */ [at, ...rest]) => [[at[0] + by, at[1], at[2]], ...rest];
  return { ...pose, p: [pose.p[0] + by, pose.p[1], pose.p[2]], arms: pose.arms.map(limb), legs: pose.legs.map(limb) };
}

/** One or two people in the water. Two are one behind the other, and there's room for no more: see docs/architecture.md on
 * exercise-mesh.js. @param {Swimmer[]} people the one in front first @param {boolean} [moving] */
export function inWater(people, moving = true) {
  const pair = people.length > 1, zoom = pair ? 0.66 : 1.02, top = pair ? 84 : 76;
  const cam = camera([24, 7], zoom, 96, top - 4 + 60 * zoom);
  const cast = people.map((p, i) => ({ ...p, body: swimmerOf(p.who), x: pair ? (i ? -74 : 70) : 0 }));
  let held = "";
  const picture = stage((page, now) => {
    const calm = !moving || still(), time = calm ? 300 : now, key = calm ? page.width + "" : "";
    if (calm && held === key) return;
    held = key;
    solid.clear();
    const far = -60, wide = 460;
    solid.flat(
      [[-wide, -140, far], [wide, -140, far], [wide, WATER + 3, far], [-wide, WATER + 3, far]],
      [0, 0, 1],
      "#8fd3d8",
    );
    const back = solid.used;
    for (const [i, { body, move, ball, x }] of cast.entries()) {
      const at = time + i * 430, bones = bonesOf(moved(POSES[move](at), x), body);
      player(solid, cam, bones, body, "#f28a37", { blink: (at + 900) % 3700 > 3580 ? 1 : 0, time: at });
      if (ball) {
        ballOf(
          solid,
          move === "sprint"
            ? [72 + x + sin(at / 300) * 2, WATER + 2 + sin(at / 260), 2]
            : [12, WATER + 58 + sin(at / 380) * 1.2, 0],
          frame([move === "sprint" ? at / 9 : 0, 20, 0]),
        );
      }
    }
    show(page, solid, cam, back, back, "#fff4cf", EVERYWHERE);
    water(page, time, top);
    if (!calm) {
      people.forEach((p, i) =>
        p.move === "sprint" && spray(page, time + i * 200, top, pair ? (i ? 52 : 142) : 96, zoom)
      );
    }
  });
  picture.root.classList.add("swim-stage");
  return picture.root;
}
/** The water in front: see-through, with a line of foam. @param {HTMLCanvasElement} page @param {number} time @param {number} top */
function water(page, time, top) {
  const ink = /** @type {CanvasRenderingContext2D} */ (page.getContext("2d")), s = page.width / 200;
  const line = new Path2D(), under = new Path2D();
  under.moveTo(0, page.height);
  for (let x = 0; x <= 200; x += 4) {
    const y = (top + sin(x * 0.07 + time / 420) * 1.3 + sin(x * 0.031 - time / 700) * 1.1) * s;
    under.lineTo(x * s, y);
    x ? line.lineTo(x * s, y) : line.moveTo(0, y);
  }
  under.lineTo(page.width, page.height);
  const deep = ink.createLinearGradient(0, top * s, 0, 160 * s);
  deep.addColorStop(0, "rgb(64 170 184/.42)");
  deep.addColorStop(1, "rgb(18 92 116/.75)");
  ink.fillStyle = deep;
  ink.fill(under);
  ink.strokeStyle = "#fff";
  ink.lineWidth = 2.2 * s;
  ink.stroke(line);
}
/** Drops where the arms go in and the feet kick. @param {HTMLCanvasElement} page @param {number} time @param {number} top
 * @param {number} middle @param {number} zoom */
function spray(page, time, top, middle, zoom) {
  const ink = /** @type {CanvasRenderingContext2D} */ (page.getContext("2d")), s = page.width / 200;
  ink.fillStyle = "rgb(255 255 255/.9)";
  for (let i = 0; i < 16; i++) {
    const a = (time / 520 + i * 0.37) % 1, x = (i % 2 ? -66 : 62) + ((i * 29) % 17 - 8) - a * 14;
    const up = 4 * a * (1 - a) * (8 + i % 5 * 3);
    ink.beginPath();
    ink.arc((middle + x * zoom) * s, (top - up * zoom) * s, (2.6 * (1 - a) + 0.4) * zoom * s, 0, 7);
    ink.fill();
  }
}
