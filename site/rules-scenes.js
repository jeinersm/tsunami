// @ts-check
// Two players in the water, seen from the side, for the rules guide (rules-guide.js). They act out one moment, such as a grab
// or a splash, and the picture can go underwater to show what the referee can't see. They're the same team as in the other
// guides (guide-people.js), in swimsuits and caps: White has the ball, and Blue defends.
import { ballOf } from "./exercise-art.js?v=__BUILD__";
import { blend, camera, frame, mix, out, plus, times } from "./exercise-figure.js?v=__BUILD__";
import { show } from "./exercise-mesh.js?v=__BUILD__";
import { CAST, headAt, player } from "./exercise-players.js?v=__BUILD__";
import { bonesOf, EVERYWHERE, solid, springy, stage, still, WATER } from "./guide-people.js?v=__BUILD__";

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-players.js").Player} Player */
/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** @typedef {import("./guide-people.js").Pose} Pose */
/** What happens at a moment. white and blue are poses, and blue can depend on where White is. ball is where the ball is, given
 * White's right hand.
 * @typedef {{ white: Pose, blue: (white: Bones) => Pose, ball: (hand: V) => V }} Moment */

const { sin, cos, min, max, abs, PI } = Math;
/** From 0 to 1, gently, between two times. @param {number} t @param {number} from @param {number} to */
const between = (t, from, to) => {
  const q = min(1, max(0, (t - from) / (to - from)));
  return q * q * (3 - 2 * q);
};
/** Part of the way from one place to another. @param {number[]} a @param {number[]} b @param {number} q @returns {V} */
const part = (a, b, q) => mix(/** @type {V} */ (a), /** @type {V} */ (b), q);
/** A throw: from one place to another, higher in the middle. @param {number[]} a @param {number[]} b @param {number} q
 * @param {number} high @returns {V} */
const thrown = (a, b, q, high) => plus(part(a, b, min(1, max(0, q))), [0, sin(min(1, max(0, q)) * PI) * high, 0]);

const WHITE = /** @type {Player} */ ({
  ...CAST.rose,
  hair: "buzz",
  color: "#f4f6f8",
  wet: true,
  pants: "#17898b",
  trim: "#ffffff",
});
const BLUE = /** @type {Player} */ ({
  ...CAST.umber,
  hair: "buzz",
  color: "#2f5fa8",
  wet: true,
  pants: "#2f5fa8",
  trim: "#ffffff",
  shirt: "#2f5fa8",
});
/** How high the hips are while treading water, and the bottom at the shallow end. */
const HIPS = WATER - 24, FLOOR = HIPS - 40;

/** Someone treading water and facing right. Everything about them can be changed. @param {number} x @param {number} time
 * @param {{ up?: number, tilt?: number, lean?: number, arms?: (number[][] | null)[], more?: Partial<Pose> }} [how]
 * @returns {Pose} */
function treading(x, time, { up = 0, tilt = 0, lean = 12, arms = [], more = {} } = {}) {
  const bob = sin(time / 420 + x) * 0.9, kick = time / 250;
  const y = HIPS + bob + up;
  return {
    p: [x, y, 0],
    root: [lean - tilt, 0, 0, 0],
    chest: [6, 0, 0],
    head: [-lean - 4, -10, 0, 0],
    arch: [0],
    shrug: [0, 0],
    arms: [1, -1].map((s, i) =>
      arms[i] || [
        [x + 13, WATER + 1 + bob, s * (22 + sin(time / 420 + i) * 2)],
        [-0.3, -0.7, s],
        [0.7, 0.2, s * 0.6],
        [0, -1, 0],
      ]
    ),
    legs: [0, 1].map((i) => {
      const s = i ? -1 : 1, turn = kick + i * PI;
      return [
        [x - 7 + cos(turn) * 6 + tilt * 0.55, y - 35 + abs(tilt) * 0.12, s * (14 + sin(turn) * 5)],
        [1, 0.1, s * 0.7],
        [0.7, -0.5, s * 0.5],
      ];
    }),
    ...more,
  };
}
/** The same pose facing left. x is what they turn around. @param {Pose} pose @param {number} x @returns {Pose} */
function facingLeft(pose, x) {
  const at = (/** @type {number[]} */ [a, b, c]) => [2 * x - a, b, -c],
    way = (/** @type {number[]} */ [a, b, c]) => [-a, b, -c];
  const turned = (/** @type {number[][]} */ [to, ...ways]) => [at(to), ...ways.map(way)];
  const [lean, tip, turn, rest] = pose.root;
  return {
    ...pose,
    p: at(pose.p),
    root: [lean, tip, turn + 180, rest],
    arms: pose.arms.map(turned),
    legs: pose.legs.map(turned),
  };
}
/** An arm: where the hand is, the way the elbow points, the way the fingers point, and the way the palm faces. */
const OPEN_UP = [[-0.5, -0.7, 1], [0.25, 1, 0], [0.5, 0.2, 0]];
const floating = (
  /** @type {number} */ x,
  /** @type {number} */ t,
) => /** @type {V} */ ([x, WATER + 3.4 + sin(t * 3), 6]);

/** The grab, three ways. White is reaching for the ball, or has it in hand, or has it pushed under.
 * far is a reach for a pass that goes over everyone, and behind is a shot stopped from the back.
 * @param {"reach" | "hold" | "under" | "far" | "behind"} what @returns {(t: number, time: number) => Moment} */
const grabbing = (what) => (t, time) => {
  const kind = what === "far" ? "reach" : what === "behind" ? "hold" : what, shot = what === "behind" ? 1 : 0;
  const bob = sin(time / 420) * 0.9, bob2 = sin(time / 420 + 2) * 0.9;
  const grab = kind === "reach"
    ? between(t, 1.35, 1.75)
    : kind === "hold"
    ? between(t, 1.95, 2.3)
    : between(t, 1.9, 2.2);
  const pull = kind === "reach" ? between(t, 1.6, 2.5) : kind === "hold" ? between(t, 2.25, 3) : 0;
  const push = kind === "under" ? between(t, 2.15, 2.75) : 0, lift = kind === "reach" ? 0 : between(t, 1.4, 1.85);
  const want = between(t, 0.7, 1.15), back = pull * 15, tilt = pull * 30;
  let hand = part([15 + want * 14, WATER + 3 + want, 9], shot ? [9, WATER + 31, 13] : [24, WATER + 27, 9], lift);
  if (kind === "reach") hand = plus(hand, [-pull * 6, pull * 13, pull * 4]);
  hand = plus(hand, [-back * (shot ? 1.2 : kind === "hold" ? 0.8 : 0.4) + push * 5, -push * 52 - shot * pull * 9, 0]);
  const white = treading(2 - back, time, {
    up: pull * 1.5,
    tilt,
    arms: [
      [hand, [-0.5, -0.7, 1], lift > 0.5 && !push ? [0.25, 1, 0] : [1, 0.1 - push, 0], [0.5, lift > 0.5 ? 0.2 : -1, 0]],
      [[13 - back * 0.5, WATER + 1 + bob + pull * 16, -21], [-0.3, -0.7, -1], [0.7, 0.2 + pull, -0.6], [0, -1, 0]],
    ],
    more: {
      chest: [6 - pull * 12 + push * 14, push * 8, 0],
      head: [-16 - pull * 6, -10, 0, 0],
      shrug: [lift * 1.5 + pull * 2, pull * 2],
    },
  });
  return {
    white,
    // A hand over White's shoulder and the other arm around the waist.
    blue: (b) => {
      const front = plus(b.shoulders[0], out(b.chest, [6.5, -3, -1])),
        waist = plus(b.hips[1], out(b.pelvis, [9, 9, 5]));
      const wrist = shot ? plus(mix(b.arms[0].mid, b.arms[0].to, 0.7), [-4, 0, 2]) : plus(hand, [-6, 3, 3]);
      const near = part([-7, WATER + 3 + bob2, 11], kind === "under" || shot ? wrist : front, grab);
      return treading(-30 - back * 0.9 + grab * 5, time, {
        up: 1.5 + grab * 4,
        lean: 13 + push * 10,
        tilt: pull * 14,
        arms: [
          [near, [-0.5, 0.6, 1], grab > 0.5 ? [0.7, -0.7, -0.2] : [1, 0.2, 0], [0.4, -0.7, -0.4]],
          [part([-9, WATER + 1, -13], waist, grab), [-0.3, -0.3, -1], [0.6, 0.1, 0.8], [-1, 0, 0]],
        ],
        more: { chest: [8 - pull * 6 + push * 8, 0, 0], head: [-15, -20, 0, 0], shrug: [grab * 2, 0] },
      });
    },
    ball: (held) => {
      const land = [41, WATER + 4, 6];
      if (what === "far") return /** @type {V} */ ([150 - t * 130, 150 + sin(t * 1.4) * 14, -20]);
      if (kind === "reach") {
        return t < 1.05 ? thrown([150, 128, 6], land, t / 1.05, 26) : floating(41 + between(t, 1.7, 3.6) * 7, t);
      }
      if (t < 1.05) return thrown([150, 128, 6], land, t / 1.05, 26);
      if (t < 1.5) return /** @type {V} */ (land);
      const inHand = plus(held, [4, t > 1.6 && t < 2.2 ? 7 : 5, 0]);
      if (kind === "hold" && t > 2.75) return thrown(inHand, [52, WATER + 3.4, 12], (t - 2.75) / 0.75, 12); // fair
      return inHand;
    },
  };
};

/** Blue shoves White, who doesn't have the ball. @param {number} t @param {number} time @returns {Moment} */
function pushing(t, time) {
  const set = between(t, 0.9, 1.3), shove = between(t, 1.45, 1.85), back = between(t, 2.1, 2.8);
  const x = 2 + shove * 15;
  return {
    white: treading(x, time, {
      lean: 12 + shove * 22 - back * 14,
      arms: [
        [[x + 14 + shove * 6, WATER + 3 + shove * 8 - back * 8, 15], ...[[-0.5, -0.7, 1], [1, 0.4, 0.2], [0.3, -1, 0]]],
        [[x + 11 + shove * 6, WATER + 2 + shove * 10 - back * 9, -19], ...[[-0.3, -0.7, -1], [0.8, 0.5, -0.5], [
          0,
          -1,
          0,
        ]]],
      ],
      more: { head: [-14 - shove * 12, -10, 0, 0] },
    }),
    blue: (b) => {
      const spot = plus(b.chest.f && b.shoulders[0], out(b.chest, [-7.5, -7, -4]));
      const rest = [-8, WATER + 4, 10], away = [-2, WATER + 9, 9];
      const near = back ? part(spot, away, back) : part(rest, spot, set);
      return treading(-29 + set * 2 + shove * 6 - back * 3, time, {
        up: 1.5,
        lean: 13 + shove * 6,
        arms: [[near, [-0.4, -0.5, 1], [0.7, 0.8 - back * 0.5, 0], [1, 0, 0]], null],
        more: { head: [-15, -14, 0, 0] },
      });
    },
    ball: () =>
      t < 1.05 ? thrown([150, 128, 6], [54, WATER + 4, 6], t / 1.05, 26) : floating(54 + between(t, 1.6, 3.6) * 7, t),
  };
}

/** White catches the ball with both hands. @param {number} t @param {number} time @returns {Moment} */
function twoHands(t, time) {
  const rise = between(t, 0.35, 0.95), lower = between(t, 1.5, 2.3);
  const mid = part([24, WATER + 30, 0], [23, WATER + 14, 0], lower);
  /** @param {number} s */
  const arm = (s) => [
    part([15, WATER + 4, s * 14], plus(mid, [-3, -2, s * 7.2]), rise),
    [-0.4, -0.6, s],
    [0.35, 1, -s * 0.15],
    [0.2, 0.1, -s],
  ];
  return {
    white: treading(-2, time, {
      up: rise * 9 - lower * 6,
      arms: [arm(1), arm(-1)],
      more: { shrug: [rise * 1.6, rise * 1.6] },
    }),
    blue: () => facingLeft(treading(54, time, { up: 1, arms: [null, null], more: { head: [-18, 8, 0, 0] } }), 54),
    ball: () => t < 0.95 ? thrown([170, 150, 0], mid, t / 0.95, 18) : mid,
  };
}

/** Blue splashes White in the face. @param {number} t @param {number} time @returns {Moment} */
function splashing(t, time) {
  const lift = between(t, 0.5, 1),
    wind = between(t, 0.8, 1.15),
    sweep = between(t, 1.2, 1.5),
    flinch = between(t, 1.5, 1.75);
  const x = -14, hand = part([x + 14, WATER + 4, 10], [x + 15 - flinch * 7, WATER + 27 - flinch * 5, 11], lift);
  // Blue's hand goes along the water, from beside them to right in front of White.
  const scoop = part(part([14, WATER + 2, 12], [2, WATER + 3, 26], wind), [31, WATER + 7, 3], sweep);
  return {
    white: treading(x, time, {
      tilt: flinch * 13,
      arms: [[hand, ...OPEN_UP], [[x + 14, WATER + 3 + flinch * 17, -13], [-0.3, -0.8, -1], [0.3, 0.6 + flinch, 0.3], [
        1,
        0,
        0,
      ]]],
      more: { head: [-14 - flinch * 12, -10 - flinch * 24, 0, 0], shrug: [lift * 1.5, 0] },
    }),
    blue: () =>
      facingLeft(
        treading(50, time, {
          up: 2,
          lean: 14 + sweep * 6,
          arms: [
            null,
            [[50 + scoop[0], scoop[1], -scoop[2]], [-0.3, 0.2, -1], [1, 0, 0.5], [0.8, 0.5, 0.3]],
          ],
          more: { head: [-16, 6, 0, 0] },
        }),
        50,
      ),
    ball: (held) => t < 0.5 ? floating(x + 19, t) : plus(held, [4, 5, 0]),
  };
}

/** White passes and Blue blocks: with both hands, or with one and too close, at a free throw. @param {number} hands
 * @returns {(t: number, time: number) => Moment} */
const blocking = (hands) => (t, time) => {
  const close = hands === 1 ? 9 : 0;
  const lift = between(t, 0.3, 0.8),
    wind = between(t, 0.8, 1.2),
    go = between(t, 1.25, 1.5),
    up = between(t, 0.95, 1.35);
  const down = between(t, 2.2, 2.9), x = -20;
  const hand = part(
    part([x + 14, WATER + 4, 10], [x + 8 - wind * 9, WATER + 29, 14], lift),
    [x + 24, WATER + 24, 8],
    go,
  );
  const high = up * (1 - down), hit = [27 - close, WATER + 34, hands === 1 ? 5 : 0];
  return {
    white: treading(x, time, {
      up: lift * 4 + go * 3 - down * 7,
      tilt: wind * 9 - go * 22 + down * 13,
      arms: [[go && down ? part(hand, [x + 14, WATER + 3, 12], down) : hand, ...OPEN_UP], null],
      more: { shrug: [lift * 1.5, 0], head: [-14, -8, 0, 0] },
    }),
    blue: () =>
      facingLeft(
        treading(46 - close, time, {
          up: high * 10,
          lean: 10,
          arms: [1, -1].map((s) => [
            part([59 - close, WATER + 2, s * 20], [61 - close, WATER + 32, s * 6.4], hands === 1 && s === 1 ? 0 : high),
            [-0.3, -0.5, s],
            part([0.7, 0.2, s * 0.6], [0.1, 1, -s * 0.08], hands === 1 && s === 1 ? 0 : high),
            part([0, -1, 0], [1, 0, 0], hands === 1 && s === 1 ? 0 : high),
          ]),
          more: { shrug: [high * 2.4, high * 2.4], head: [-14, 6, 0, 0] },
        }),
        46 - close,
      ),
    ball: (held) => {
      if (t < 0.3) return floating(x + 19, t);
      if (t < 1.42) return plus(held, [2, 6, 0]);
      if (t < 1.62) return part([x + 28, WATER + 31, 6], hit, (t - 1.42) / 0.2);
      return t < 2.4 ? thrown(hit, [4, WATER + 3.4, 16], (t - 1.62) / 0.78, 16) : floating(4, t);
    },
  };
};

/** White takes a free throw: up out of the water, dropped where everyone can see it, then away. Blue backs off.
 * @param {number} t @param {number} time @returns {Moment} */
function freeThrow(t, time) {
  const lift = between(t, 0.5, 1.1), drop = between(t, 1.5, 1.75), swim = between(t, 2.1, 3.4), x = -6 + swim * 16;
  const hand = part(part([x + 16, WATER + 4, 9], [x + 18, WATER + 25, 9], lift), [x + 17, WATER + 20, 10], drop);
  const stroke = swim ? [x + 20 + cos(t * 7) * 9, WATER + 5 + max(0, sin(t * 7)) * 13, 13] : hand;
  return {
    white: treading(x, time, {
      lean: 12 + swim * 26,
      arms: [
        [part(hand, stroke, min(1, swim * 3)), [-0.5, 0.2 - lift, 1], [0.8, 1 - drop, 0], [0.4, drop - 0.6, 0]],
        swim
          ? [[x + 16 - cos(t * 7) * 9, WATER + 3 - sin(t * 7) * 6, -15], [-0.3, 0.2, -1], [1, 0, 0], [0, -1, 0]]
          : null,
      ],
      more: { head: [-16 - swim * 16, -10, 0, 0] },
    }),
    blue: () => {
      const away = between(t, 0.3, 1.6);
      return treading(-34 - away * 14, time, {
        up: 1,
        tilt: 6 * away,
        arms: [1, -1].map((s) => [
          [-22 - away * 13, WATER + 6 + away * 12, s * 17],
          [-0.3, -0.8, s],
          [0.2, 1, s * 0.1],
          [1, 0, 0],
        ]),
      });
    },
    ball: (held) => {
      if (t < 0.5) return floating(13, t);
      const top = plus(held, [4, 6, 0]);
      if (t < 1.5) return top;
      return t < 1.8
        ? part([16, WATER + 30, 10], [17, WATER + 3.4, 8], ((t - 1.5) / 0.3) ** 2)
        : floating(17 + swim * 17, t);
    },
  };
}

/** White holds on to the wall while catching a pass. @param {number} t @param {number} time @returns {Moment} */
function onTheWall(t, time) {
  const rise = between(t, 0.5, 1), x = -24, catchAt = [x + 20, WATER + 30, 10], bob = sin(time / 420) * 0.5;
  return {
    white: treading(x, time, {
      up: 3 + rise * 7,
      lean: 4,
      arms: [
        [part([x + 14, WATER + 6, 14], plus(/** @type {V} */ (catchAt), [-4, -5, 0]), rise), ...OPEN_UP],
        [[-46, WATER + 9.5 + bob * 0, -13], [-0.2, 0.6, -1], [-1, -0.1, 0], [0, -1, 0]],
      ],
      more: { shrug: [rise * 2, 0], head: [-10, -6, 0, 0] },
    }),
    blue: () => facingLeft(treading(44, time, { up: 1, more: { head: [-16, 6, 0, 0] } }), 44),
    ball: (held) => t < 1 ? thrown([170, 140, 10], catchAt, t, 22) : plus(held, [4, 5, 0]),
  };
}

/** White stands on the bottom to reach a high pass. @param {number} t @param {number} time @returns {Moment} */
function standingUp(t, time) {
  const down = between(t, 0.1, 0.5), rise = between(t, 0.6, 1), x = -8, tall = 53.4;
  const y = FLOOR + tall - 4 - (1 - rise) * down * 9, catchAt = [x + 15, WATER + 40, 10];
  const pose = treading(x, time, {
    lean: 5,
    arms: [
      [part([x + 14, WATER + 5, 15], plus(/** @type {V} */ (catchAt), [-4, -5, 0]), rise), ...OPEN_UP],
      null,
    ],
    more: { shrug: [rise * 2, 0], head: [-14, -8, 0, 0] },
  });
  return {
    white: {
      ...pose,
      p: part(pose.p, [x, y, 0], down),
      legs: pose.legs.map((leg, i) => {
        const s = i ? -1 : 1;
        return [
          part(leg[0], [x - 2, FLOOR + 4.5, s * 9], down),
          part(leg[1], [1, 0.05, s * 0.2], down),
          part(leg[2], [1, 0, s * 0.2], down),
        ];
      }),
    },
    blue: () => facingLeft(treading(46, time, { up: 1, more: { head: [-24, 6, 0, 0] } }), 46),
    ball: (held) => t < 1 ? thrown([170, 150, 10], catchAt, t, 22) : plus(held, [4, 5, 0]),
  };
}

/** Someone swimming to the right, flat in the water. @param {number} x where their hips are @param {number} time
 * @param {{ up?: number, lean?: number }} [how] @returns {Pose} */
function swimming(x, time, { up = 0, lean = 66 } = {}) {
  const stroke = time / 300, y = WATER - 9 + up + sin(time / 420 + x) * 0.8;
  return {
    p: [x, y, 0],
    root: [lean, sin(stroke) * 9, 0, 0],
    chest: [2, sin(stroke) * 8, 0],
    head: [-lean + 6, -12, 0, 0],
    arch: [0],
    shrug: [0, 0],
    arms: [0, 1].map((i) => {
      const s = i ? -1 : 1, a = stroke + i * PI;
      return [
        [x + 34 + cos(a) * 21, y + 6 + sin(a) * 19, s * (15 - max(0, sin(a)) * 3)],
        [-0.3, 0.7, s],
        [0.8, -0.35, 0],
        [0.2, -1, 0],
      ];
    }),
    legs: [0, 1].map((i) => {
      const s = i ? -1 : 1, kick = sin(time / 130 + i * PI) * 5;
      return [[x - 47, y - 9 + kick, s * 7], [0.2, -1, s * 0.2], [-1, -0.25, s * 0.1]];
    }),
  };
}
/** Blue swims up over White's back. @param {number} t @param {number} time @returns {Moment} */
function swimmingOver(t, time) {
  const climb = between(t, 0.9, 2), down = between(t, 1.3, 2.2), x = 0;
  const flat = swimming(x, time, { up: -down * 15, lean: 64 + down * 6 });
  return {
    white: { ...flat, head: [flat.head[0] + down * 22, -12, 0, 0] },
    blue: () => {
      const over = swimming(-46 + climb * 34, time + 500, { up: climb * 13 - down * 2, lean: 66 - climb * 8 });
      // A hand on White's shoulder on the way up.
      const hand = [x + 27, WATER + 5 - down * 11, 12];
      return { ...over, arms: [[part(over.arms[0][0], hand, climb), ...over.arms[0].slice(1)], over.arms[1]] };
    },
    ball: () => floating(120, t),
  };
}
/** Blue pushes White down by the shoulder. @param {number} t @param {number} time @returns {Moment} */
function sinkingDown(t, time) {
  const set = between(t, 0.7, 1.1), sink = between(t, 1.2, 1.9), x = 4, call = between(t, 0.2, 0.6);
  return {
    white: treading(x, time, {
      up: -sink * 25,
      lean: 12 + sink * 10,
      arms: [
        [part([x + 13, WATER + 2, 20], [x + 15, WATER + 33 - sink * 16, 12], call), ...OPEN_UP],
        [[x + 12, WATER + 1 + sink * 12, -22], [-0.3, -0.7, -1], [0.6, 0.4, -0.6], [0, -1, 0]],
      ],
      more: { head: [-14 - sink * 16, -10, 0, 0], shrug: [call * 2, sink * 3] },
    }),
    blue: (b) => {
      const at = (/** @type {number} */ i, /** @type {number} */ s) => plus(b.shoulders[i], [-2, 6.5, s]);
      return treading(-25 + sink * 3, time, {
        up: 3 + sink * 11,
        lean: 14 + sink * 12,
        arms: [
          [part([-8, WATER + 6, 12], at(0, 1), set), [-0.4, 0.7, 1], [0.9, -0.4, 0], [0.2, -1, 0]],
          [part([-8, WATER + 4, -14], at(1, -1), set), [-0.4, 0.7, -1], [0.9, -0.4, 0], [0.2, -1, 0]],
        ],
        more: { head: [-10, -14, 0, 0] },
      });
    },
    ball: () => t < 2.6 ? thrown([150, 150, 0], [60, WATER + 3.4, -8], t / 2.6, 30) : floating(60, t),
  };
}
/** White pretends. Blue's hands are up the whole time. @param {number} t @param {number} time @returns {Moment} */
function diving(t, time) {
  const go = between(t, 1, 1.5), sink = between(t, 1.6, 2.6), x = -6;
  return {
    white: treading(x - go * 11, time, {
      up: go * 10 - sink * 24,
      tilt: go * 40,
      arms: [1, -1].map((s) => [
        part([x + 13, WATER + 2, s * 21], [x - 12, WATER + 45 - sink * 24, s * 25], go),
        [-0.4, -0.5, s],
        part([0.7, 0.2, s * 0.6], [-0.3, 1, s * 0.5], go),
        part([0, -1, 0], [1, 0.2, 0], go),
      ]),
      more: { head: [-14 - go * 22, -10 + go * 14, 0, 0], shrug: [go * 2, go * 2] },
    }),
    blue: () =>
      facingLeft(
        treading(48, time, {
          up: 3,
          lean: 8,
          arms: [1, -1].map((s) => [
            [60, WATER + 21 + sin(time / 420) * 0.8, s * 22],
            [-0.2, -0.8, s],
            [0.15, 1, s * 0.15],
            [1, 0, 0],
          ]),
          more: { head: [-14, 6, 0, 0] },
        }),
        48,
      ),
    ball: () => floating(120, t),
  };
}

/** Every moment, with what else is in the picture: when the water flies, and the wall or the bottom of the pool. */
const MOMENTS = {
  reach: { at: grabbing("reach"), lands: 1.02 },
  hold: { at: grabbing("hold"), lands: 1.02 },
  under: { at: grabbing("under"), lands: 1.02 },
  push: { at: pushing, lands: 1.02, where: [54, 0, 6] },
  two: { at: twoHands },
  splash: { at: splashing, spray: 1.3 },
  block: { at: blocking(2) },
  crowd: { at: blocking(1) },
  far: { at: grabbing("far") },
  behind: { at: grabbing("behind"), lands: 1.02 },
  over: { at: swimmingOver },
  sink: { at: sinkingDown },
  flop: { at: diving },
  free: { at: freeThrow, lands: 1.8, where: [17, 0, 8] },
  wall: { at: onTheWall, wall: true },
  stand: { at: standingUp, floor: true },
};
/** @typedef {keyof typeof MOMENTS} Scene */

/** One moment, played once. @param {Scene} kind @param {() => void} [onEnd] */
export function waterScene(kind, onEnd = () => {}) {
  const moment = /** @type {{ at: (t: number, time: number) => Moment, lands?: number, where?: number[], spray?: number,
    wall?: boolean, floor?: boolean }} */
    (MOMENTS[kind]);
  let cam = camera([24, 5], 1.55, 96, 210);
  const sun = blend("#f0cb4b", "#ffffff", 0.62), first = moment.at(0, 0);
  const white = springy(first.white, 17), blue = springy(first.blue(bonesOf(first.white, WHITE)), 17);
  let from = -1, speed = 1, t = 0, low = 0, under = false, ended = false;
  /** A sheet of water that faces the viewer. @param {number} d how near @param {number} drop @param {string} color
   * @param {number} time */
  const water = (d, drop, color, time) => {
    const top = Array.from({ length: 27 }, (_, i) => {
      const s = -118 + i * 9,
        y = WATER - drop + sin(s * 0.11 + time / 700 + d) * 1.5 + sin(s * 0.05 - time / 1100) * 1.1;
      return plus(plus(times(cam.to, d), times([cam.right[0], 0, cam.right[2]], s)), [0, y - cam.to[1] * d, 0]);
    });
    top.slice(1).forEach((b, i) =>
      solid.flat([[top[i][0], -60, top[i][2]], [b[0], -60, b[2]], b, top[i]], cam.to, color)
    );
    return top;
  };
  const edge = (/** @type {V[]} */ top) =>
    solid.tube(top.map((at) => ({ at, a: 0.7, color: "#eafafa" })), { sides: 5, line: 0 });
  const it = {
    ...stage((page, time, ms) => {
      if (from < 0) from = time;
      t = still() ? 4 : t + ms / 1000 * speed;
      low += ((under ? 1 : 0) - low) * min(1, ms / 260 || 1);
      cam = camera([24, 5], 1.55 - low * 0.12, 96, 210 - low * 66);
      const now = moment.at(t, time),
        W = bonesOf(white.go(now.white, ms), WHITE),
        B = bonesOf(blue.go(now.blue(W), ms), BLUE);
      solid.clear();
      water(-40, 0, blend("#a5dde0", "#d3eef0", low), time);
      if (moment.wall) poolWall();
      if (moment.floor) {
        solid.flat([[-150, FLOOR, 50], [150, FLOOR, 50], [150, FLOOR, -90], [-150, FLOOR, -90]], [0, 1, 0], "#e6dfc8");
      }
      const back = solid.used;
      player(solid, cam, W, WHITE, "#ffffff", { blink: time % 3900 > 3780 ? 1 : 0, time });
      capOf(W, "#f4f6f8", "#c9d2da");
      player(solid, cam, B, BLUE, "#2f5fa8", { blink: (time + 1300) % 3700 > 3580 ? 1 : 0, time });
      capOf(B, "#2f5fa8", "#1f447e");
      ballOf(solid, now.ball(W.arms[0].to), frame([t < 1.05 ? t * 500 : 20, 24, 30]));
      if (moment.lands) drops(/** @type {V} */ (moment.where || [41, 0, 6]), (t - moment.lands) / 0.62);
      if (moment.spray) spray(plus(B.arms[1].to, [-4, 1, 0]), headAt(W), (t - moment.spray) / 0.75);
      if (low < 0.98) {
        edge(water(58, 4 + low * 110, "#7cc9cf", time * 1.1));
        edge(water(68, 18 + low * 110, "#56b2bd", time * 1.25 + 900));
      }
      show(page, solid, cam, back, solid.used, sun, EVERYWHERE);
      it.corners = solid.count;
      if (t > 3.6 && !ended) {
        ended = true;
        onEnd();
      }
    }),
    corners: 0,
    /** From the start again. @param {number} [fast] 1 is real time */
    play(fast = 1) {
      speed = fast, t = 0, ended = false;
      it.hurry(true);
    },
    /** @param {boolean} yes under the water */
    look(yes) {
      under = yes;
      it.wake();
    },
  };
  return it;
}

/** The end of the pool and the deck behind it. */
function poolWall() {
  const x = -48, top = WATER + 8;
  solid.flat([[x, -60, 60], [x, -60, -60], [x, top, -60], [x, top, 60]], [1, 0, 0], "#f3f7f7");
  solid.flat([[x, top, 60], [x, top, -60], [x - 80, top, -60], [x - 80, top, 60]], [0, 1, 0], "#dfe9e8");
  solid.flat([[x, top - 7, 60], [x, top - 7, -60], [x, top - 3, -60], [x, top - 3, 60]], [1, 0, 0], "#2f5fa8");
}
/** Ear guards. @param {Bones} b @param {string} color @param {string} dark */
function capOf(b, color, dark) {
  const c = headAt(b), o = b.skull, R = 11.2;
  for (const z of [1, -1]) {
    solid.egg(plus(c, out(o, [-0.4, -1.6, z * R * 0.97])), o, [3.9, 4.4, 1.7], color, undefined, 14);
    solid.egg(plus(c, out(o, [-0.4, -1.6, z * (R * 0.97 + 1.3)])), o, [2, 2.3, 0.8], dark, 0, 10);
  }
}
const UPRIGHT = { f: /** @type {V} */ ([1, 0, 0]), u: /** @type {V} */ ([0, 1, 0]), r: /** @type {V} */ ([0, 0, 1]) };
const drop = (/** @type {V} */ at, /** @type {number} */ r) =>
  solid.egg(at, UPRIGHT, [r, r * 1.3, r], "#eafafa", 0.4, 7);
/** What the ball throws up when it lands. @param {V} at @param {number} q from 0 to 1 */
function drops(at, q) {
  if (q < 0 || q > 1) return;
  for (let i = 0; i < 8; i++) {
    const a = i * 0.8, far = (3 + i % 3 * 3) * (0.4 + q);
    drop(
      [at[0] + cos(a) * far * 1.6, WATER + q * (1 - q) * (60 + i % 4 * 18), at[2] + sin(a) * 4],
      1.8 * (1 - q) + 0.2,
    );
  }
}
/** Water thrown from a hand at a face. @param {V} from @param {V} to @param {number} q from 0 to 1 */
function spray(from, to, q) {
  if (q < 0 || q > 1) return;
  for (let i = 0; i < 22; i++) {
    const go = q * 1.7 - i % 11 * 0.07;
    if (go < 0 || go > 1.15) continue;
    const wide = (i * 37 % 11 - 5) * 1.5 * go, high = (i * 53 % 9 - 3) * 1.9 * go;
    drop(plus(mix(from, plus(to, [8, 0, 0]), go), [0, sin(min(1, go) * PI) * 7 + high, wide]), 1.2 + i % 3 * 0.6);
  }
}
