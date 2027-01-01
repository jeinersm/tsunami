// @ts-check
// The easier and harder versions of the exercises on Train at home. exercise-moves.js has the standard ones, and this file
// has what's different: another way to stand, something to hold on to, less or more to do, or more time.
//
// "squat" has the changes for squat-easier and squat-harder, and "squat-body" for the body weight version when it isn't
// the same. A change is added to the standard version of the move, or is a function that gets it. pull makes a band
// lighter (-1) or heavier (1), and big makes a dumbbell smaller or bigger. bag is a backpack, in front or in a hand.
import {
  BACK,
  BENT,
  BRIDGE,
  CHEST,
  CLIMB,
  CORNER,
  EGG,
  FEET,
  FOURS,
  GOBLET,
  GUARD,
  HALF,
  HANG,
  hanging,
  HINGE,
  HINGED,
  HIPS,
  inch,
  KNEEL,
  KNEES,
  LUNGE,
  LUNGER,
  mirror,
  MOVES,
  palm,
  PALMS,
  PLANK,
  PRESS,
  READY,
  REST,
  ROW,
  ROWS,
  RUN,
  SIDE,
  SIDES,
  SKATE,
  SKIP,
  SPLIT,
  SQUAT,
  STAND,
  step,
  straight,
  toe,
  TOES,
  WALKOUT,
} from "./exercise-moves.js?v=__BUILD__";

/** @typedef {import("./exercise-moves.js").Pose} Pose */
/** @typedef {import("./exercise-moves.js").Move} Move */
/** @typedef {Record<string, any> | ((move: Move) => Record<string, any>)} Change */

// ---- Shared by many ------------------------------------------------------------------------------------------------
/** Every pose of a move with something changed: the first change in the first pose, and so on, over and over.
 * @param {Move} move @param {...Pose} changes */
const each = (move, ...changes) => move.poses.map((k, i) => ({ ...k, ...changes[i % changes.length] }));
/** A pose part of the way from one to another, for a smaller movement. @param {Pose} a @param {Pose} b @param {number} much
 * @returns {Pose} */
function part(a, b, much) {
  /** @param {any} x @param {any} y @returns {any} */
  const mix = (x, y) => {
    if (x === undefined || y === undefined) return x ?? y;
    if (typeof x === "number") return x + (y - x) * much;
    if (Array.isArray(x)) {
      return Array.from({ length: Math.max(x.length, y.length) }, (_, i) => mix(x[i] || 0, y[i] || 0));
    }
    return Object.fromEntries(Object.keys({ ...x, ...y }).map((name) => [name, mix(x[name], y[name])]));
  };
  const none = { r: [0, 0, 0], c: [0, 0, 0], hd: [0, 0, 0], sh: [0, 0], arch: 0 };
  const two = (/** @type {any} */ v) => Array.isArray(v) ? v : [v, v];
  const body = (/** @type {Pose} */ k) => ({ ...none, p: k.p, ...pick(k), arms: two(k.arms), legs: two(k.legs) });
  const pick = (/** @type {Pose} */ k) =>
    Object.fromEntries(Object.keys(none).filter((name) => k[name] !== undefined).map((name) => [name, k[name]]));
  const [x, y] = [body(a), body(b)];
  return {
    ...b,
    ...mix({ ...x, arms: 0, legs: 0 }, { ...y, arms: 0, legs: 0 }),
    arms: x.arms.map((v, i) => mix(v, y.arms[i])),
    legs: x.legs.map((v, i) => mix(v, y.legs[i])),
  };
}
/** A straight body that leans on something: at the top and at the bottom of a push-up. @param {number} x how far along the
 * hands are @param {number} y how high @param {Pose} [arms] */
function leaning(x, y, arms = {}) {
  /** The lean that puts the hands there, with this much between them and the shoulders. @param {number} reach */
  const at = (reach) => {
    let low = 0, high = 90;
    for (let i = 0; i < 30; i++) {
      const a = (low + high) / 2 * Math.PI / 180;
      if (9 + 74.6 * Math.sin(a) - reach * Math.cos(a) < y) low = (low + high) / 2;
      else high = (low + high) / 2;
    }
    return low * Math.PI / 180;
  };
  const a = at(31.5), ankle = x - 74.6 * Math.cos(a) - 31.5 * Math.sin(a);
  const body = (/** @type {number} */ lean, hd = -10) => ({
    ...straight(ankle, 9, 9 + 74.6 * Math.sin(lean)),
    hd: [hd, 0, 0],
    arms: { ...PALMS, at: [x, y, 12.5], ...arms },
    legs: { on: [ankle - 4, 5.5], lift: 48, yaw: 0, way: [1, 0, 0.05] },
  });
  return { ankle, high: body(a), low: body(at(10.5), -18) };
}
// A kitchen counter, and the seat of a chair with its back away from the player.
const COUNTER = [20, 52], ONCOUNTER = leaning(29, 54.2), SEAT = [22, 1, 26], ONSEAT = leaning(29, 28.2);
/** A chair behind the player to sit on, with the shins a little in front of it. */
const SITTING = [-42, -1, 26];
/** A backpack hugged at the chest. */
const HUG = [{ from: [18.5, -5.4, -7], way: [-0.5, -0.7, 1], end: [0.25, 0.25, -1] }, {
  from: [18.5, -12.4, -7],
  way: [-0.5, -0.7, 1],
  end: [0.25, 0.1, -1],
}];
/** Seated, with both feet on the floor. */
const SAT = { p: [0, 33, 0], legs: { on: [21, 8], yaw: 8, way: [1, 0.4, 0] } }, CHAIR = [-21, -1, 26];
/** A straight body from the knees to the shoulders. */
const KNEEPLANK = {
  ...PLANK,
  p: [8.4, 19.4, 0],
  r: [54.5],
  legs: { at: [-34, 12.5, 5], end: [-0.8, 0.6, 0], way: [1, -0.1, 0.02] },
};
/** Running on the spot with high knees. */
const HIGH = [
  {
    ...RUN[0],
    p: [0, 55, 0],
    r: [0],
    ms: 125,
    legs: [{ from: [23.5, -14, 0.5], way: [0.8, 1, 0], flex: 70 }, { on: [-3, 4], lift: 34, yaw: 2 }],
  },
  { ...RUN[1], p: [0, 59, 0], r: [0], ms: 125 },
];
const running = (/** @type {Pose[]} */ [a, b]) => [a, b, mirror(a), mirror(b)];
const MARCH = [
  {
    ...RUN[0],
    p: [0, 53, 0],
    r: [2],
    ms: 330,
    hold: 60,
    legs: [{ from: [21, -30, 1], way: [1, 0.5, 0], flex: 75 }, { on: [0, 6], yaw: 4 }],
  },
  { ...STAND, ms: 260, arms: { from: [4, -20, 4], way: [-1, -0.4, 0.4] } },
];

/** The wrist stretch with the arm somewhere else: where the wrist is, and the other hand with the fingers up and down.
 * @param {any} m @param {number[]} wrist @param {number[]} up @param {number[]} down @param {number[]} [low] */
const wristsAt = (m, wrist, up, down, low) =>
  m.poses.map((/** @type {any} */ k, /** @type {number} */ i) => ({
    ...k,
    arms: [
      { ...k.arms[0], from: wrist, end: low && i === 2 ? low : k.arms[0].end },
      { ...k.arms[1], from: i === 0 ? up : i === 2 ? down : [wrist[0] - 3, wrist[1], 0] },
    ],
  }));
/** @type {Record<string, { easier?: Change, harder?: Change }>} */
export const LEVELS = {
  // ---- Warm up ----
  march: {
    easier: {
      says: ["One hand on a chair", "Knee up, slowly"],
      chair: [-13, 2, 26, -36],
      arrow: "R-knee",
      poses: (() => {
        const rest = { at: [3, 58.6, 24.5], way: [-1, -0.2, 0.6], end: [1, -0.1, 0] };
        const low = { from: [19, -34, 1.5], way: [1, 0.5, 0.1], flex: 78 };
        const stand = { ...STAND, ms: 900, hold: 150, arms: [HANG, rest] };
        return [
          stand,
          {
            ...stand,
            ms: 1000,
            hold: 350,
            legs: [low, FEET],
            arms: [{ from: [-6, -31, 4], way: [-1, 0.2, 0.3] }, rest],
          },
          { ...stand },
          {
            ...stand,
            ms: 1000,
            hold: 350,
            legs: [FEET, low],
            arms: [{ from: [16, -26, 4], way: [-1, -0.4, 0.3] }, rest],
          },
        ];
      })(),
    },
    harder: {
      says: ["High knees", "Switch, fast"],
      still: [0, 2],
      cue: undefined,
      arrow: "L-knee",
      poses: running(HIGH),
    },
  },
  hipSwitch: {
    easier: (m) => ({
      says: ["Lean back on your hands", "Roll to the other side"],
      poses: m.poses.map((k) => ({
        ...k,
        r: [-32, ...k.r.slice(1)],
        c: [8, 0, 0],
        hd: [10, 0, 0],
        ms: 1200,
        arms: { at: [-31, 2.4, 14], end: [-0.9, -0.1, 0.5], way: [-1, 0.2, 0.4] },
      })),
    }),
    harder: (m) => ({
      says: ["Arms out in front", "Roll over, no hands"],
      poses: m.poses.map((k) => ({
        ...k,
        r: [-6, ...k.r.slice(1)],
        c: [4, 0, 0],
        arms: { from: [31, -1, 0], way: [0, 0.3, 1] },
      })),
    }),
  },
  inchworm: {
    easier: {
      says: ["Bend your knees, hands down", "Walk out halfway", "Walk your feet in"],
      still: [1, 4, 6],
      arrow: ["", "R", "R-foot"],
      cue: [0, 0, 1, 1, 1, 2, 2, 2],
      travel: 40,
      poses: [
        inch(0, { ...STAND, ms: 1000, hold: 300, legs: { on: [0, 5], yaw: 0 } }),
        inch(4, {
          p: [-8, 48.4, 0],
          r: [100],
          c: [33, 0, 0],
          arch: 3,
          hd: [-6, 0, 0],
          ms: 1100,
          arms: palm(14, 0),
          legs: { on: [0, 5], yaw: 0 },
        }),
        inch(12, { p: [2, 45, 0], r: [115], c: [10, 0, 0], ms: 420, arms: [palm(36), palm(17)], legs: toe(0, 16) }),
        inch(20, { p: [16, 44.6, 0], r: [124], c: [4, 0, 0], ms: 420, arms: [palm(37), palm(54)], legs: toe(0, 32) }),
        inch(24, { p: [18, 45, 0], r: [121], c: [4, 0, 0], ms: 420, hold: 500, arms: palm(54), legs: toe(0, 36) }),
        inch(31, {
          p: [24, 46, 0],
          r: [118],
          c: [6, 0, 0],
          ms: 420,
          arms: palm(54, 0),
          legs: [toe(21, 24), toe(0, 44)],
        }),
        inch(37, {
          p: [28, 47.4, 0],
          r: [108],
          c: [22, 0, 0],
          ms: 420,
          arms: palm(54, 0),
          legs: [toe(22, 26), toe(40, 8)],
        }),
        inch(44, {
          p: [32, 48.4, 0],
          r: [100],
          c: [33, 0, 0],
          arch: 3,
          ms: 420,
          arms: palm(54, 0),
          legs: toe(40, 0),
        }),
      ],
    },
    harder: (m) => {
      const plank = { ...m.poses[5], hold: 0 };
      const low = {
        ...plank,
        ...straight(7, 8.4, 12),
        hd: [-24, 0, 0],
        ms: 900,
        hold: 150,
        arms: palm(76, 0),
        legs: toe(0, 74, 0),
      };
      return {
        says: ["Hands to the floor", "Walk your hands out", "One push-up", "Walk your feet in"],
        still: [1, 5, 6, 10],
        arrow: ["", "R", "chest", "R-foot"],
        cue: [0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 3, 3, 3],
        poses: [
          ...m.poses.slice(0, 5),
          { ...plank, hold: 200 },
          low,
          { ...plank, ms: 600, hold: 150, arms: palm(76, 0), legs: toe(0, 74, 0) },
          ...m.poses.slice(6),
        ],
      };
    },
  },
  wallSlide: {
    easier: (m) => ({
      says: ["Forearms on the wall", "Slide partway up"],
      poses: [m.poses[0], part(m.poses[0], m.poses[1], 0.5)],
    }),
    harder: (m) => ({
      says: ["Forearms on the wall", "Slide up", "Hands off for 2 seconds"],
      arrow: "R",
      poses: [m.poses[0], { ...m.poses[1], hold: 200 }, {
        ...m.poses[1],
        c: [-6, 0, 0],
        ms: 500,
        hold: 2000,
        arms: { at: [8, 103, 19], way: [0.6, -1, 0.7], end: [0, 1, 0.2] },
      }],
    }),
  },
  pullApart: {
    easier: (m) => ({
      says: ["Hands wide on a light band", "Pull to your chest"],
      pull: -1,
      poses: each(m, { arms: { from: [28.5, 0, 9], way: [0, -1, 0.5], end: [0.5, 1, 0], grip: 1 } }, {
        arms: { from: [9, 0, 30], way: [-0.2, -1, 0], end: [0.2, 1, 0.3], grip: 1 },
      }),
    }),
    harder: (m) => ({
      says: ["Hands close together", "Pull to your chest and pause"],
      pull: 1,
      poses: each(m, { arms: { from: [31.6, 0, -6.2], way: [0, -1, 0.4], end: [0.4, 1, 0], grip: 1 } }, { hold: 1600 }),
    }),
  },
  plusPushUp: {
    easier: {
      says: ["Hands on the wall, chest sinks in", "Push the wall away"],
      wall: 28,
      cam: [4, 9],
      poses: (() => {
        const base = {
          hd: [-4, 0, 0],
          arms: { at: [25, 72, 12], way: [-0.2, -1, 0.5], end: [0.1, 1, 0], palm: [1, 0, 0] },
          legs: { on: [-25, 6], lift: 10, yaw: 2 },
        };
        return [
          { ...base, p: [-10, 51.6, 0], r: [15], arch: -1.8, sh: [-3.6, 0], ms: 1000, hold: 450 },
          { ...base, p: [-12, 51.6, 0], r: [10], c: [10, 0, 0], arch: 3.2, sh: [3.4, 0], ms: 900, hold: 600 },
        ];
      })(),
    },
    harder: {
      says: ["In a plank, let your chest sink", "Push the floor away"],
      poses: [
        { ...PLANK, ...straight(-41, 8.4, 31.6), arch: -1.8, sh: [-3.4, 0], ms: 1000, hold: 450 },
        {
          ...PLANK,
          ...straight(-41, 8.4, 34.6),
          c: [9, 0, 0],
          hd: [2, 0, 0],
          arch: 3.4,
          sh: [3.4, 0],
          ms: 900,
          hold: 600,
        },
      ],
    },
  },
  openBook: {
    easier: (m) => ({
      says: ["A pillow between your knees", "Open halfway"],
      cushion: true,
      still: [0, 1],
      poses: [m.poses[0], { ...part(m.poses[1], m.poses[2], 0.45), ms: 1200, hold: 700 }].map((k) => ({
        ...k,
        legs: [{ from: [23, -20, 5.4], way: [1, 1, 0.1], flex: 70 }, { from: [23, -20, 0], way: [1, 1, 0], flex: 70 }],
      })),
    }),
    harder: (m) => ({
      says: ["Arms together", "Open, and hold for 3 breaths"],
      poses: each(m, {}, {}, { c: [0, 0, 70], hd: [0, 6, 32], hold: 3600 }, {}),
    }),
  },

  // ---- Legs ----
  squat: {
    easier: {
      says: ["Chair behind you", "Sit all the way down"],
      still: [0, 2],
      cue: [0, 1, 1, 0],
      chair: SITTING,
      poses: (() => {
        const arms = { from: [24, 14, -3], way: [0, -0.5, 1], end: [0.8, 0.6, 0] };
        const lean = { p: [-16, 38, 0], r: [38], hd: [-24, 0, 0], arms, legs: SQUAT };
        return [
          { ...STAND, ms: 700, hold: 500, legs: SQUAT },
          { ...lean, ms: 900 },
          { ...lean, p: [-22, 33, 0], r: [14], hd: [-8, 0, 0], ms: 500, hold: 600 },
          { ...lean, ms: 500 },
        ];
      })(),
    },
    harder: (m) => ({
      says: ["Hug a backpack", "3 seconds down, then pause"],
      bag: "front",
      poses: each(m, { arms: HUG }, { arms: HUG, p: [-15, 28.6, 0], r: [32], hd: [-20, 0, 0], ms: 3000, hold: 1000 }),
    }),
  },
  "squat-body": {
    harder: (m) => {
      const [top, low] = m.poses;
      return {
        says: ["Stand tall", "3 seconds down", "Come halfway up", "Down again, then stand"],
        still: [0, 1, 2, 3],
        poses: [top, { ...low, ms: 3000, hold: 150 }, { ...part(top, low, 0.5), ms: 700, hold: 150 }, {
          ...low,
          ms: 800,
          hold: 200,
        }],
      };
    },
  },
  "squat-dumbbells": {
    easier: (m) => {
      const [top, low] = m.poses, lean = { ...low, p: [-15, 38, 0] };
      return {
        says: ["Light weight, chair behind you", "Sit all the way down"],
        still: [0, 2],
        cue: [0, 1, 1, 0],
        chair: SITTING,
        big: 0.72,
        poses: [
          { ...top, ms: 700, hold: 500 },
          { ...lean, ms: 900, hold: 0 },
          { ...low, p: [-22, 33, 0], r: [10], hd: [-6, 0, 0], ms: 500, hold: 600 },
          { ...lean, ms: 500, hold: 0 },
        ],
      };
    },
    harder: (m) => ({
      says: ["Heavier weight at your chest", "3 seconds down, then pause"],
      big: 1.3,
      poses: each(m, {}, { ms: 3000, hold: 1000 }),
    }),
  },
  splitSquat: {
    easier: {
      says: ["One hand on a wall", "Go halfway down"],
      cam: [152, 9],
      side: 25,
      poses: [SPLIT[0], part(SPLIT[0], SPLIT[1], 0.5)].map((k) => ({
        ...k,
        p: [k.p[0], k.p[1], -1],
        arms: [{ at: [6, 66, 21.6], way: [-0.7, -0.9, -0.2], end: [0.3, 1, 0], palm: [0, 0, 1] }, HIPS],
      })),
    },
    harder: {
      says: ["Back foot on a chair", "Lower straight down"],
      chair: [-68, -1, 26],
      poses: (() => {
        const legs = [{ on: [20, 7], yaw: 4 }, { at: [-44, 31.4, 5], end: [-0.96, -0.2, 0], way: [1, -0.6, 0.05] }];
        return [
          { p: [-1, 47.4, 0], r: [6], ms: 1000, hold: 400, arms: HIPS, legs },
          { p: [-5, 29.6, 0], r: [14], hd: [-10, 0, 0], ms: 1300, hold: 350, arms: HIPS, legs },
        ];
      })(),
    },
  },
  lateralLunge: {
    easier: {
      says: ["Feet wide, weight on one leg", "Shift to the other, no steps"],
      still: [0, 2],
      ...(() => {
        const legs = { on: [0, 28], yaw: 10, way: [1, 0, 0.35] };
        const side = { ...LUNGE, p: [-8, 36.5, 15], r: [28, 3, 0], hold: 300, legs, arms: CHEST };
        const mid = { p: [-3, 46, 0], r: [12], hd: [-8, 0, 0], ms: 900, legs, arms: CHEST };
        return { poses: [side, mid, mirror(side), { ...mid }] };
      })(),
    },
    harder: (m) => ({ says: ["Hug a backpack", "Sit back to one side"], bag: "front", poses: each(m, { arms: HUG }) }),
  },
  "lateralLunge-body": {
    harder: {
      says: ["Sit back to one side", "Push off, land on one leg"],
      poses: [{ ...LUNGE, ms: 800, arms: CHEST }, {
        ...LUNGER,
        p: [-1, 52, -25],
        r: [4],
        ms: 480,
        hold: 900,
        arms: CHEST,
        legs: [{ from: [23, -20, 1], way: [1, 0.6, 0.1], flex: 75 }, { on: [0, 27], yaw: 6 }],
      }],
    },
  },
  "lateralLunge-dumbbells": {
    easier: () => ({ ...LEVELS.lateralLunge.easier, bells: undefined }),
    harder: (m) => ({
      says: ["Heavier weight at your chest", "Sit back and pause"],
      big: 1.3,
      poses: each(m, {}, { hold: 1200 }),
    }),
  },
  hinge: {
    easier: {
      says: ["Back toes on the floor", "Hips back, back flat"],
      arrow: "hips",
      poses: (() => {
        const legs = [{ on: [4, 5], yaw: 2, way: [1, 0, 0.05] }, { on: [-16, 6], lift: 50, yaw: 2, way: [1, 0, 0] }];
        return [{ ...HINGE[0], p: [0, 52, 1], legs }, {
          ...HINGE[1],
          p: [-9, 48.4, 1],
          r: [62],
          arms: { ...hanging(62, 0), grip: 0 },
          legs,
        }];
      })(),
    },
    harder: {
      says: ["Backpack in one hand", "Hips back, back flat"],
      bag: "L",
      poses: [
        { ...HINGE[0], arms: [HIPS, { ...HANG, from: [2, -31.6, 9], grip: 1 }] },
        { ...HINGE[1], ms: 1800, arms: [HIPS, hanging(76, 2)] },
      ],
    },
  },
  "hinge-body": {
    harder: {
      says: ["Balance on one leg", "3 seconds down, arms in front"],
      poses: [HINGE[0], { ...HINGE[1], ms: 3000, arms: { from: [7, 29, 12], way: [-0.4, 0, 1] } }],
    },
  },
  "hinge-dumbbells": {
    easier: (m) => {
      const legs = [{ on: [-16, 6], lift: 50, yaw: 2, way: [1, 0, 0] }, { on: [4, 5], yaw: 2, way: [1, 0, 0.05] }];
      return {
        says: ["Light weight, back toes down", "Hips back, back flat"],
        arrow: "hips",
        big: 0.72,
        poses: each(m, { p: [0, 52, -1], legs }, { p: [-9, 48.4, -1], r: [62], arms: [hanging(62, 4), HIPS], legs }),
      };
    },
    harder: (m) => ({
      says: ["Heavier weight", "3 seconds down"],
      big: 1.3,
      poses: each(m, {}, { ms: 3000 }),
    }),
  },
  bridge: {
    easier: (m) => ({
      says: ["Knees bent, feet flat", "Lift partway"],
      poses: [m.poses[0], { ...part({ ...BACK, arms: BRIDGE.arms }, BRIDGE, 0.55), ms: 900, hold: 500 }],
    }),
    harder: {
      says: ["One leg straight", "Lift your hips"],
      poses: [
        {
          ...BACK,
          arms: BRIDGE.arms,
          ms: 1100,
          hold: 350,
          legs: [{ from: [20, -43.6, 1], way: [1, 0, 0], flex: 60 }, BENT],
        },
        { ...BRIDGE, ms: 800, hold: 900, legs: [{ from: [3, -48.4, 1], way: [1, 0, 0], flex: 60 }, BENT] },
      ],
    },
  },
  "bridge-dumbbells": {
    easier: () => ({
      ...LEVELS.bridge.easier,
      who: "umber",
      bells: undefined,
      poses: [
        { ...BACK, arms: BRIDGE.arms, ms: 1100, hold: 350 },
        { ...part({ ...BACK, arms: BRIDGE.arms }, BRIDGE, 0.55), ms: 900, hold: 500 },
      ],
      says: ["No weight", "Lift partway"],
    }),
    harder: { says: ["Heavier weight on your hips", "Lift your hips"], big: 1.3 },
  },
  hamWalkout: {
    easier: {
      says: ["Rest your hips", "Hips up, two steps out"],
      still: [0, 3],
      cue: [0, 1, 1, 1, 1, 1],
      poses: [
        { ...BACK, arms: BRIDGE.arms, ms: 700, hold: 700, legs: step(19, 19) },
        { ...WALKOUT, ms: 700, hold: 200, legs: step(19, 19) },
        { ...WALKOUT, p: [-3.4, 17.4, 0], ms: 500, legs: step(30, 19) },
        { ...WALKOUT, p: [-3.4, 16.4, 0], r: [-112], c: [19, 0, 0], ms: 500, hold: 300, legs: step(30, 30) },
        { ...WALKOUT, p: [-3.4, 17.4, 0], ms: 500, legs: step(19, 30) },
        { ...WALKOUT, ms: 500, hold: 200, legs: step(19, 19) },
      ],
    },
    harder: {
      says: ["Hips up, heels close", "Slide both heels out"],
      still: [0, 1],
      poses: (() => {
        const heels = (/** @type {number} */ x) => ({ on: [x, 6], lift: -34, way: [1, 0.4, 0.05] });
        return [
          { ...WALKOUT, ms: 1300, hold: 300, legs: heels(16) },
          { ...WALKOUT, p: [-3.4, 13, 0], r: [-104], c: [11, 0, 0], ms: 2200, hold: 200, legs: heels(38) },
        ];
      })(),
    },
  },
  adductor: {
    easier: {
      says: ["A ball between your knees", "Squeeze for 3 seconds"],
      cam: [52, 16],
      chair: undefined,
      under: undefined,
      arrow: undefined,
      still: [0, 1],
      poses: (() => {
        const knees = (/** @type {number} */ out) => ({ on: [19, 8], yaw: 4, way: [1, 0.2, out] });
        const base = { ...BACK, ball: "knees", legs: knees(0.3) };
        return [{ ...base, ms: 500, hold: 700 }, { ...base, ms: 500, hold: 3000, legs: knees(0.26) }];
      })(),
    },
    harder: (m) => {
      const top = { at: [-49, 29.6, 1], end: [-0.5, 0.1, 1], way: [1, 0, 1.4] };
      const low = (/** @type {number} */ y) => ({ at: [-47.4, y, 0], end: [0, 0.2, -1], way: [1, 0, 0] });
      return {
        says: ["Only your ankle on the chair", "Hips up, bottom leg up too"],
        arrow: "L-foot",
        chair: [-68, 0, 24],
        poses: each(m, { legs: [top, low(4.8)] }, { legs: [top, low(15.4)], hold: 1000 }),
      };
    },
  },
  seatedEgg: {
    easier: {
      says: ["Hold the seat", "Circle one leg at a time"],
      still: [2, 6],
      arrow: "R-foot",
      poses: EGG.map((k) => ({
        ...k,
        ms: 190,
        r: [4],
        c: [2, 0, 0],
        arms: { at: [-6, 27.6, 14.6], way: [-1, 0, 0.6], end: [0.8, -0.5, 0.2] },
        legs: [k.legs[0], { on: [21, 7], yaw: 8, way: [1, 0.4, 0] }],
      })),
    },
    harder: {
      says: ["Arms straight up", "Keep both feet circling"],
      poses: EGG.map((k) => ({ ...k, c: [-2, 0, 0], arms: { from: [2, 32.2, 3], way: [0.4, 0, 1] } })),
    },
  },
  wideHold: {
    easier: {
      says: ["Back on a wall, feet wide", "Slide down a little and hold"],
      wall: -9,
      poses: [
        { p: [0, 46.6, 0], ms: 1000, hold: 400, arms: HIPS, legs: { on: [14, 20], yaw: 34, way: [1, 0.2, 0.7] } },
        { p: [0, 37, 0], ms: 1200, hold: 1900, arms: HIPS, legs: { on: [14, 20], yaw: 34, way: [1, 0.2, 0.7] } },
      ],
    },
    harder: (m) => ({ says: ["Hug a backpack", "Sink and hold"], bag: "front", poses: each(m, { arms: HUG }) }),
  },
  "wideHold-body": {
    harder: (m) => {
      const [top, low] = m.poses,
        up = { ...low, p: [-6.4, 32.4, 0], ms: 380, hold: 60 },
        down = { ...low, ms: 380, hold: 60 };
      return {
        says: ["Sink low", "Pulse up and down an inch"],
        still: [1, 2],
        cue: [0, 0, 1, 1, 1, 1, 1],
        poses: [top, { ...low, hold: 500 }, up, down, { ...up }, { ...down }, { ...up }],
      };
    },
  },
  "wideHold-dumbbells": {
    harder: (m) => ({
      says: ["Weight at your chest", "Sink and hold"],
      bells: ["both"],
      grip: [0, 1, 0],
      poses: each(m, { arms: GOBLET }),
    }),
  },
  wallSit: {
    easier: (m) => ({
      says: ["Back on the wall", "Stop higher up and hold"],
      poses: each(m, { legs: { on: [16, 7], yaw: 4 } }, {
        p: [0, 38, 0],
        legs: { on: [16, 7], yaw: 4, way: [1, 0.3, 0.1] },
      }),
    }),
    harder: (m) => {
      const low = m.poses[1], legs = low.legs, up = { ...legs, lift: 34 };
      const wait = { ...low, ms: 450, hold: 350 };
      return {
        says: ["Hold low", "Lift one heel at a time"],
        still: [0, 1],
        cue: [0, 1, 0, 1],
        arrow: "R-knee",
        poses: [wait, { ...wait, hold: 700, legs: [up, legs] }, { ...wait }, { ...wait, hold: 700, legs: [legs, up] }],
      };
    },
  },
  "wallSit-body": {
    harder: (m) => {
      const low = m.poses[1], legs = low.legs, up = { ...legs, up: 5 };
      const wait = { ...low, ms: 450, hold: 250 };
      return {
        says: ["Hold low", "Lift one foot for 5 seconds"],
        still: [0, 1],
        cue: [0, 1, 0, 1],
        arrow: "R-foot",
        poses: [wait, { ...wait, hold: 2400, legs: [up, legs] }, { ...wait }, {
          ...wait,
          hold: 2400,
          legs: [legs, up],
        }],
      };
    },
  },
  "wallSit-dumbbells": {
    harder: (m) => ({
      says: ["Weight at your chest", "Slide down and hold"],
      bells: ["both"],
      grip: [0, 1, 0],
      poses: each(m, { arms: GOBLET }),
    }),
  },
  tuck: {
    easier: (m) => ({
      says: ["Knees bent, fists forward", "Small bends, stay high"],
      poses: [m.poses[0], { ...part(m.poses[0], m.poses[1], 0.4), hold: 300 }],
    }),
    harder: (m) => {
      const low = { ...m.poses[1], ms: 800, hold: 350 };
      const over = {
        ...low,
        p: [-19, 31, 6.5],
        r: [57, 5, 0],
        c: [0, -5, 0],
        legs: [{ on: [0, 8], yaw: 2 }, { on: [0, 8], yaw: 2, lift: 16 }],
      };
      return { says: ["Stay low, weight on one foot", "Shift to the other"], poses: [over, mirror(over)] };
    },
  },
  balance: {
    easier: {
      says: ["Fingertip on a wall", "Small reach to the front", "Small reach to the side"],
      cam: [150, 10],
      side: 27,
      poses: (() => {
        const wall = { at: [9, 70, 20.4], way: [-0.7, -0.9, -0.2], end: [0.5, 0.6, 0.6], palm: [0.2, -0.6, 1] };
        const arms = [wall, HIPS], stand = { on: [0, 4], yaw: 2 };
        const up = {
          ...STAND,
          p: [0, 52, 3],
          ms: 900,
          hold: 350,
          arms,
          legs: [stand, { from: [14, -42, 0], way: [1, 0.3, 0], flex: 85 }],
        };
        return [
          up,
          {
            ...up,
            p: [-6, 46.6, 3],
            r: [14],
            hd: [-8, 0, 0],
            hold: 300,
            legs: [stand, { at: [22, 6.8, 3], end: [0.9, 0.35, 0], way: [1, 0.3, 0] }],
          },
          { ...up, hold: 200 },
          {
            ...up,
            p: [-5, 46.6, 4],
            r: [14],
            hd: [-8, 0, 0],
            hold: 300,
            legs: [stand, { at: [0, 6, 24], end: [1, -0.1, 0], way: [1, 0.1, 0.2] }],
          },
        ];
      })(),
    },
    harder: (m) => ({
      says: ["Stand on one leg", "Reach low, foot off the floor", "Reach to the side"],
      poses: each(
        m,
        {},
        {
          p: [-15, 33, 3],
          r: [38],
          hold: 700,
          legs: [{ on: [0, 4], yaw: 2 }, { at: [31, 15, 9], end: [0.8, 0.6, 0], way: [1, 0.3, 0] }],
        },
        {},
        {
          p: [-15, 33, 5],
          r: [40],
          hold: 700,
          legs: [{ on: [0, 4], yaw: 2 }, { at: [-1, 14, 41], end: [1, 0, 0], way: [1, 0.2, 0.2] }],
        },
      ),
    }),
  },

  // ---- Push and pull ----
  pushUp: {
    easier: {
      says: ["Hands on a counter", "Lower your chest to it"],
      counter: [24.5, 52],
      poses: [{ ...ONCOUNTER.high, ms: 800, hold: 350 }, { ...ONCOUNTER.low, ms: 1200, hold: 250 }],
    },
    harder: {
      says: ["Feet on a chair", "3 seconds down, then pause"],
      chair: [-66, -1, 26],
      poses: (() => {
        const legs = { on: [-48, 5], up: 26, lift: 74, yaw: 0, way: [1, 0, 0.05] },
          arms = { ...PALMS, at: [33, 2.2, 13] };
        return [
          { ...straight(-41, 34.4, 34), hd: [-14, 0, 0], arms, legs, ms: 800, hold: 350 },
          { ...straight(-41, 34.4, 11.5), hd: [-22, 0, 0], arms, legs, ms: 3000, hold: 700 },
        ];
      })(),
    },
  },
  "pushUp-dumbbells": {
    easier: {
      says: ["One weight, both hands", "Press straight up"],
      bells: ["both"],
      grip: [0, 0, 1, 1],
      poses: [
        { ...BACK, ms: 1300, hold: 350, arms: { from: [13, -8, -3], way: [-1, -0.3, 1], grip: 1 } },
        { ...BACK, ms: 850, hold: 400, arms: { from: [31.6, 0, -4.4], way: [0, -0.6, 1], grip: 1 } },
      ],
    },
    harder: (m) => ({
      says: ["3 seconds down, then pause", "Press straight up"],
      big: 1.25,
      poses: each(m, { ms: 3000, hold: 900 }, {}),
    }),
  },
  press: {
    easier: {
      says: ["One foot on a light band", "Press straight up"],
      pull: -1,
      band: [["R", "R-foot", "L"]],
      poses: PRESS.map((k) => ({ ...k, legs: [{ on: [4, 5], yaw: 4 }, { on: [-15, 8], lift: 34 }] })),
    },
    harder: {
      says: ["Feet wider on a heavy band, 3 seconds down", "Press straight up"],
      pull: 1,
      poses: PRESS.map((k, i) => ({ ...k, p: [0, 51, 0], ms: i ? k.ms : 3000, legs: { on: [0, 17], yaw: 10 } })),
    },
  },
  "press-body": {
    easier: {
      says: ["Hands on a counter, hips back", "Bring your head toward it"],
      arrow: "hips",
      cam: [18, 10],
      counter: [24, 52],
      poses: (() => {
        const arms = { at: [31, 54.2, 13], end: [1, 0, 0], way: [-0.4, -0.7, 0.8] };
        const legs = { on: [-28, 6], yaw: 0, way: [1, 0, 0.05] };
        return [
          { p: [-27, 53.4, 0], r: [84], hd: [-4, 0, 0], ms: 900, hold: 350, arms, legs },
          { p: [-13, 52.4, 0], r: [72], hd: [-8, 0, 0], ms: 1300, hold: 250, arms, legs: { ...legs, lift: 34 } },
        ];
      })(),
    },
    harder: (m) => {
      const [top, low] = m.poses, legs = { ...top.legs, on: [-6, 6] };
      return {
        says: ["Feet closer to your hands", "3 seconds down"],
        poses: [{ ...top, p: [4.4, 55, 0], r: [158], legs }, {
          ...low,
          p: [13, 53, 0],
          r: [168],
          ms: 3000,
          legs: { ...legs, lift: 38 },
        }],
      };
    },
  },
  "press-dumbbells": {
    easier: (m) => ({
      says: ["Sit down, light weights", "Press straight up"],
      chair: CHAIR,
      big: 0.72,
      poses: m.poses.map((k) => ({ ...k, ...SAT })),
    }),
    harder: (m) => ({
      says: ["Heavier weights, 3 seconds down", "Press straight up"],
      big: 1.3,
      poses: each(m, { ms: 3000 }, {}),
    }),
  },
  row: {
    easier: {
      says: ["Hold a light band near its end", "Pull to your hip"],
      pull: -1,
      poses: each(MOVES.row, { p: [-11, 45.6, 0], r: [64] }).map((k, i) => ({
        ...k,
        arms: [{ ...k.arms[0], at: i ? [-7, 48, 16] : [11, 32, 15.5] }, REST],
      })),
    },
    harder: {
      says: ["A backpack full of books", "Pull to your hip and pause"],
      band: undefined,
      bag: "R",
      poses: ROWS.map((k, i) => ({
        ...k,
        hold: i ? 2000 : 350,
        arms: [{ ...k.arms[0], at: i ? [-3, 46, 21] : [13, 27.6, 20] }, REST],
      })),
    },
  },
  "row-body": {
    easier: (m) => ({
      says: ["Lean back a little", "Pull your chest in"],
      poses: each(m, { p: [-2.6, 52.8, 0], r: [-7.6], hd: [5, 0, 0] }, {}),
    }),
    harder: (m) => {
      const legs = { on: [10.6, 6], yaw: 4 };
      return {
        says: ["Lean far back", "Pull in and pause for 2 seconds"],
        poses: each(m, { p: [-7.6, 50, 0], r: [-21], hd: [14, 0, 0], legs }, { p: [2.4, 52.4, 0], legs, hold: 2000 }),
      };
    },
  },
  "row-dumbbells": {
    easier: { says: ["Light weight, let it hang", "Pull to your hip"], big: 0.72 },
    harder: {
      says: ["Heavier weight, let it hang", "Pull to your hip and pause"],
      big: 1.3,
      poses: each(MOVES["row-dumbbells"], {}, { hold: 2000 }),
    },
  },
  rotation: {
    easier: { says: ["No band, elbow at your side", "Turn your forearm out"], band: undefined, handle: undefined },
    harder: {
      says: ["Elbow at shoulder height", "Turn your hand up"],
      cam: [150, 12],
      roll: undefined,
      poses: (() => {
        const base = { p: [12, 53, 0], r: [0, 0, -90], legs: [{ on: [18, 0], yaw: -90 }, { on: [6, 0], yaw: 90 }] };
        const elbow = (/** @type {number[]} */ from) => [{ from, way: [0, -0.1, 1], grip: 1 }, HIPS];
        return [
          { ...base, ms: 1700, hold: 300, arms: elbow([15.4, 0, 17]) },
          { ...base, ms: 1000, hold: 450, arms: elbow([1, 15.4, 17]) },
        ];
      })(),
    },
  },
  "rotation-body": {
    easier: { says: ["Back of your hand on the wall", "Press lightly for 5 seconds"], much: 1 },
    harder: (m) => ({
      says: ["Farther away, forearm turned out", "Press hard for 8 seconds"],
      side: 31,
      much: 5,
      poses: each(m, { arms: [{ from: [6, -17.4, 14.6], way: [-0.5, -1, 0.1] }, HIPS] }, {
        hold: 2600,
        push: [7, 62, 31],
        arms: [{ from: [5.4, -17.4, 15.8], way: [-0.5, -1, 0.1], grip: 1 }, HIPS],
      }),
    }),
  },
  "rotation-dumbbells": {
    easier: (m) => ({
      says: ["No weight, hand at your belly", "Lift it toward the ceiling"],
      bells: undefined,
      poses: m.poses.map((k) => ({ ...k, arms: [{ ...k.arms[0], grip: 0.4 }, k.arms[1]] })),
    }),
    harder: (m) => ({
      says: ["Lie on your side, weight at your belly", "Lift it and pause for 2 seconds"],
      poses: each(m, {}, { hold: 2000 }),
    }),
  },
  ytw: {
    easier: (m) => ({
      says: ["Standing: Y", "T", "W"],
      cam: [48, 14],
      pillow: undefined,
      poses: m.poses.map((k) => ({ ...HINGED, ms: k.ms, hold: k.hold, arms: k.arms })),
    }),
    harder: (m) => ({
      says: ["With water bottles: Y", "T", "W"],
      bells: ["R", "L"],
      bottles: true,
      grip: [1, 0, 0],
      poses: m.poses.map((k) => ({ ...k, arms: { ...k.arms, grip: 1, from: [1, ...k.arms.from.slice(1)] } })),
    }),
  },
  "ytw-body": {
    harder: (m) => ({
      says: ["Y for 4 seconds", "T for 4 seconds", "W for 4 seconds"],
      poses: each(m, { hold: 2600 }, { hold: 2600 }, { hold: 2600 }, {}),
    }),
  },
  "ytw-dumbbells": {
    harder: (m) => ({
      says: ["With light weights: Y", "T", "W"],
      bells: ["R", "L"],
      big: 0.62,
      grip: [1, 0, 0],
      poses: m.poses.map((k) => ({ ...k, arms: { ...k.arms, grip: 1, from: [2, ...k.arms.from.slice(1)] } })),
    }),
  },
  swimPull: {
    easier: (m) => ({
      says: ["Closer to the door, light band", "Pull down to your thighs"],
      pull: -1,
      poses: m.poses.map((k) => ({ ...k, p: [k.p[0] + 22, k.p[1], 0], legs: { on: [13, 6] } })),
    }),
    harder: (m) => ({
      says: ["One arm straight out", "Pull down, hips still"],
      band: [["R", "R-top"]],
      poses: m.poses.map((k) => ({ ...k, arms: [k.arms, HIPS] })),
    }),
  },
  "swimPull-body": {
    easier: (m) => {
      const rest = [
        { ...m.poses[0], c: [-3, 0, 0], hold: 700, arms: { from: [6, 31, 6], way: [-0.8, 0, 1] } },
        m.poses[1],
        {
          ...m.poses[2],
          c: [-3, 0, 0],
          hold: 700,
          arms: { from: [4, -31, 7], way: [-1, 0, 0.6] },
        },
        m.poses[3],
      ];
      return { says: ["Arms resting on the floor", "Lift, sweep down and rest"], poses: rest };
    },
    harder: (m) => ({
      says: ["Chest up a little, arms overhead", "3 seconds down to your hips"],
      poses: each(m, { c: [-22, 0, 0], ms: 1400 }, { c: [-24, 0, 0], ms: 1400 }).map((k) => ({ ...k, hd: [2, 0, 0] })),
    }),
  },
  "swimPull-dumbbells": {
    easier: {
      says: ["Other hand on a chair", "Sweep one straight arm back"],
      chair: SEAT,
      bells: ["R"],
      big: 0.8,
      poses: [
        { ...ROW, ms: 1400, hold: 300, arms: [hanging(70, 7), REST] },
        { ...ROW, ms: 900, hold: 550, arms: [{ from: [-4, -31, 9], way: [-1, 0, 0.5], grip: 1 }, REST] },
      ],
    },
    harder: (m) => ({
      says: ["Lean forward, arms hanging", "Sweep back, pause for 3 seconds"],
      poses: each(m, {}, { hold: 3000 }),
    }),
  },

  // ---- Core ----
  deadBug: {
    easier: (m) => {
      const base = m.poses[0], up = base.legs, tap = { on: [23, 6], way: [1, 0.3, 0.05] };
      const down = { ...base, ms: 900, hold: 300, legs: [tap, up] };
      return { says: ["Arms and knees up", "Tap one heel at a time"], poses: [base, down, { ...base }, mirror(down)] };
    },
    harder: (m) => {
      const base = m.poses[0],
        reach = m.poses[1],
        hand = { at: [-19, 27.5, -4], way: [-0.4, -0.2, 1], end: [0.35, 0.94, 0], palm: [1, -0.2, 0] };
      const ball = [-10, 33.5, -5.4];
      const both = (/** @type {Pose} */ k) => ({
        ...k,
        ball,
        arms: [hand, k.arms[1] || k.arms],
      });
      return {
        says: ["Press a ball on one knee", "The other arm and leg go out"],
        still: [0, 1],
        cue: undefined,
        poses: [both({ ...base, arms: [base.arms, base.arms] }), both({ ...reach, hold: 700 })],
      };
    },
  },
  sidePlank: {
    easier: (m) => {
      const legs = [
        { at: [-20, 16.4, -22], end: [-0.1, 0, -1], way: [1.2, -1, 0.3] },
        { at: [-24, 4.6, 22], end: [-0.1, 0, 1], way: [1.2, -1, 0.4] },
      ];
      return {
        says: ["Knees bent, elbow down", "Lift your hips, knees stay"],
        cam: [14, 16],
        poses: each(m, { p: [0, 10.8, 0], legs }, { p: [1.4, 19.6, 0], r: [0, -70, 90], legs }),
      };
    },
    harder: (m) => {
      const [low, high] = m.poses,
        up = {
          ...high,
          ms: 800,
          hold: 1500,
          legs: [{ at: [-42, 33, 2], end: [0.1, 0.2, 1], way: [1, 0, 0] }, high.legs[1]],
        };
      return {
        says: ["Elbow under shoulder", "Lift into a straight line", "Lift your top leg and hold"],
        arrow: ["", "hips", "R-foot"],
        poses: [low, { ...high, hold: 500 }, up],
      };
    },
  },
  bearTaps: {
    easier: (m) => {
      const base = { ...FOURS, ms: 420, hold: 220 };
      const tap = { ...base, p: [-22, 28.6, -1.5], hold: 260, arms: [m.poses[1].arms[0], FOURS.arms] };
      return {
        says: ["Knees on the floor", "Tap the opposite shoulder"],
        poses: [base, tap, { ...base }, mirror(tap)],
      };
    },
    harder: (m) => {
      const legs = { on: [-48, 12], lift: 74, yaw: 0, way: [1, 0, 0.05] };
      const base = { ...PLANK, ms: 340, hold: 160, legs };
      const tap = { ...base, p: [PLANK.p[0], PLANK.p[1], -1.5], ms: 360, hold: 240, arms: [m.poses[1].arms[0], PALMS] };
      return {
        says: ["In a plank, feet wide", "Tap the opposite shoulder"],
        poses: [base, tap, { ...base }, mirror(tap)],
      };
    },
  },
  hollow: {
    easier: (m) => ({
      says: ["Knees bent", "Shoulders and feet up"],
      poses: each(m, { legs: BENT }, { legs: { from: [22, -27, 1], way: [1, 0.6, 0], flex: 70 } }),
    }),
    harder: (m) => {
      const up = { ...m.poses[1], c: [30, 0, 0], arms: { from: [2, 32, 4], way: [0.2, 0, 1] } };
      const rock = (/** @type {number} */ lean, /** @type {number} */ x) => ({
        ...up,
        p: [x, 7.8, 0],
        r: [lean],
        ms: 520,
        hold: 0,
      });
      return {
        says: ["Lie flat, arms overhead", "Shoulders and legs up", "Rock gently"],
        still: [0, 1, 2],
        cue: [0, 1, 2, 2, 2, 2],
        arrow: ["", "R-foot", "R-foot"],
        poses: [
          { ...m.poses[0], arms: { from: [-1, 32.2, 4], way: [0.2, 0, 1] } },
          { ...up, hold: 500 },
          rock(-98, 1.4),
          rock(-84, -1.4),
          rock(-98, 1.4),
          rock(-84, -1.4),
        ],
      };
    },
  },
  chop: {
    easier: (m) => ({
      says: ["Hands close to your chest", "Turn away from the door"],
      pull: -1,
      poses: each(
        m,
        {
          arms: [{ from: [16, -7, -6.4], way: [-0.2, -1, 0.9], grip: 1 }, {
            from: [14.4, -7, -6.4],
            way: [-0.2, -1, 0.9],
            grip: 1,
          }],
        },
        {
          arms: [{ from: [16, -5, -6.4], way: [-0.2, -1, 0.9], grip: 1 }, {
            from: [14.4, -5, -6.4],
            way: [-0.2, -1, 0.9],
            grip: 1,
          }],
        },
      ),
    }),
    harder: (m) => ({
      says: ["3 seconds back to the door", "Turn as fast as you can"],
      pull: 1,
      poses: each(m, { ms: 3000 }, { ms: 300 }),
    }),
  },
  "chop-body": {
    easier: () => {
      const base = { ...KNEEPLANK, ms: 1000, hold: 350, legs: [KNEEPLANK.legs, KNEEPLANK.legs] };
      const open = {
        ...base,
        p: [7.2, 20.4, -3],
        r: [44, 0, 0, 44],
        c: [0, 0, 32],
        hd: [0, 0, 12],
        hold: 600,
        // The knees stay down while the hips roll.
        legs: [{ ...KNEEPLANK.legs, way: [0.77, -0.1, -0.6] }, { ...KNEEPLANK.legs, way: [0.77, -0.1, 0.6] }],
        arms: [{ from: [0, 6, 32], way: [0, -1, 0] }, { ...PALMS, at: [28, 2.2, -11] }],
      };
      return {
        says: ["Knees on the floor", "Turn, and reach to the ceiling"],
        poses: [base, open, { ...base }, mirror(open)],
      };
    },
    harder: (m) => {
      const [base, open] = m.poses,
        up = {
          ...open,
          hold: 2000,
          legs: [{ at: [-51, 37.4, -2], end: [0.2, -0.1, 1], way: [1, 0, 0] }, open.legs[1]],
        };
      return {
        says: ["Start in a plank", "Turn, lift your top leg, hold 2 seconds"],
        poses: [base, up, { ...base }, mirror(up)],
      };
    },
  },
  "chop-dumbbells": {
    easier: (m) => ({
      says: ["Light weight by your hip", "Lift it to chest height"],
      big: 0.72,
      poses: [m.poses[0], {
        ...m.poses[1],
        c: [0, 0, 26],
        hd: [-4, 0, -6],
        arms: [{ at: [18, 54, 20], way: [-0.2, -1, 0.6], grip: 1 }, {
          at: [21, 54, -7],
          way: [-0.2, -1, 0.4],
          grip: 1,
        }],
      }],
    }),
    harder: (m) => ({
      says: ["3 seconds down to your hip", "Lift it fast"],
      big: 1.25,
      poses: each(m, { ms: 3000 }, { ms: 420 }),
    }),
  },

  // ---- Power ----
  squatJump: {
    easier: {
      says: ["Sit on a chair", "Stand up as fast as you can"],
      still: [0, 1],
      cue: [0, 1, 1],
      chair: SITTING,
      poses: (() => {
        const legs = { on: [0, 7], yaw: 10, way: [1, 0, 0.2] };
        return [
          {
            p: [-22, 33, 0],
            r: [26],
            hd: [-14, 0, 0],
            ms: 700,
            hold: 700,
            arms: { from: [6, -29, 6], way: [-1, 0, 0.5] },
            legs,
          },
          {
            ...STAND,
            p: [2, 55, 0],
            ms: 420,
            hold: 400,
            arms: { from: [22, 20, 3], way: [0, -1, 0.6] },
            legs: { ...legs, lift: 26 },
          },
          { p: [-16, 38, 0], r: [38], hd: [-20, 0, 0], ms: 900, arms: { from: [14, -24, 6], way: [-1, 0, 0.5] }, legs },
        ];
      })(),
    },
    harder: (m) => {
      const ball = "both",
        low = { from: [16, -9, -1.4], way: [-0.5, -0.8, 0.8], end: [0.8, 0.6, 0.05], palm: [0, 0, -1] };
      const high = { from: [9, 28, -1.4], way: [0.3, -0.5, 1], end: [0.2, 1, 0.05], palm: [0, 0, -1] };
      const mid = { from: [22, 10, -1.4], way: [-0.2, -1, 0.8], end: [0.6, 0.8, 0.05], palm: [0, 0, -1] };
      return {
        says: ["Dip with a ball in both hands", "Jump and block"],
        poses: m.poses.map((k, i) => ({ ...k, ball, arms: [low, low, mid, high, mid, low][i] })),
      };
    },
  },
  skater: {
    easier: {
      says: ["Balance on one leg", "Big, quick step to the other"],
      poses: (() => {
        const side = { ...SKATE, ms: 420, hold: 700 };
        const wide = {
          p: [-3, 44, 0],
          r: [20],
          hd: [-12, 0, 0],
          ms: 380,
          arms: { from: [6, -26, 14], way: [-1, 0, 0.8] },
          legs: { on: [0, 27], yaw: 6 },
        };
        return [side, wide, mirror(side), { ...wide }];
      })(),
    },
    harder: {
      says: ["Land farther out", "Straight back the other way"],
      poses: (() => {
        const side = {
          ...SKATE,
          p: [-5, 37, 37],
          r: [34, -6, -6],
          ms: 250,
          hold: 60,
          legs: [{ ...SKATE.legs[0], on: [0, 38] }, SKATE.legs[1]],
        };
        const air = { ...SKIP, p: [0, 58, 0], ms: 290, hop: 5 };
        return [side, air, mirror(side), mirror(air)];
      })(),
    },
  },
  fastPushUp: {
    easier: {
      says: ["Lower slowly to a counter", "Push up fast"],
      counter: [24.5, 52],
      poses: [{ ...ONCOUNTER.high, ms: 280, hold: 450 }, { ...ONCOUNTER.low, ms: 1200 }],
    },
    harder: {
      says: ["Lower slowly", "Push so hard your hands lift"],
      cue: [1, 0, 1],
      still: [1, 2],
      since: undefined,
      poses: [
        { ...PLANK, ms: 200, hold: 450 },
        { ...PLANK, ...straight(-41, 8.4, 11.5), hd: [-26, 0, 0], ms: 1200 },
        {
          ...straight(-41, 8.4, 42),
          hd: [-14, 0, 0],
          ms: 300,
          arms: { at: [27, 11.4, 13], end: [0.9, -0.5, 0.05], way: [-0.5, -1, 0.8] },
          legs: TOES,
        },
      ],
    },
  },
  sprawl: {
    easier: {
      says: ["Hands on a chair", "Step back into a plank", "Step in and stand up"],
      still: [1, 3, 6],
      cue: [2, 0, 1, 1, 2, 2, 2],
      arrow: ["", "R-foot", "hips"],
      chair: SEAT,
      poses: (() => {
        const arms = { ...PALMS, at: [29, 28.2, 10.5] }, back = ONSEAT.ankle - 4;
        const near = { on: [2, 6], yaw: 2, lift: 26, hop: 4 },
          far = { on: [back, 6], lift: 48, yaw: 0, way: [1, 0, 0.05], hop: 4 };
        const fold = { p: [-13, 40, 0], r: [76], hd: [-20, 0, 0], arms, legs: near };
        const plank = { ...ONSEAT.high, arms };
        const split = { p: [-13, 39.6, 0], r: [66], hd: [-14, 0, 0], arms };
        return [
          { ...STAND, ms: 700, hold: 350, legs: { on: [2, 6] } },
          { ...fold, ms: 700, hold: 150 },
          { ...split, ms: 480, legs: [far, near] },
          { ...plank, ms: 480, hold: 450, legs: far },
          { ...split, ms: 480, legs: [near, far] },
          { ...fold, ms: 480, hold: 100 },
          { ...STAND, ms: 700, hold: 200, arms: GUARD, legs: { on: [2, 6] } },
        ];
      })(),
    },
    harder: (m) => {
      const [down, plank, , tucked] = m.poses, back = m.poses.slice(8);
      return {
        says: ["Start face down", "Jump your feet in", "Finish with a jump"],
        still: [0, 2, 4],
        cue: [0, 1, 1, 2, 2, 2, 0, 0],
        arrow: ["", "R-foot", "hips"],
        poses: [
          down,
          plank,
          { ...tucked, hop: 0, ms: 300, legs: { ...tucked.legs, hop: 9 } },
          {
            p: [0, 57, 0],
            r: [2],
            ms: 330,
            arms: { from: [18, 24, 3], way: [0, -1, 0.6] },
            legs: { on: [-2, 10], lift: 50, yaw: 8 },
          },
          {
            p: [1, 74, 0],
            hd: [-8, 0, 0],
            ms: 240,
            arms: { from: [5, 32, 5], way: [0.4, 0, 1] },
            legs: { from: [-2, -48, 2], way: [1, 0, 0], flex: 28 },
          },
          {
            p: [-6, 45, 0],
            r: [26],
            hd: [-14, 0, 0],
            ms: 260,
            hold: 120,
            arms: { from: [20, -12, 4], way: [-0.6, -1, 0.6] },
            legs: { on: [-2, 13], yaw: 14, way: [1, 0, 0.3] },
          },
          ...back,
        ],
      };
    },
  },
  intervals: {
    easier: { says: ["March fast", "Switch"], cam: [30, 9], poses: running(MARCH), still: [0, 2], arrow: "L-knee" },
    harder: { says: ["High knees, close to all out", "Switch"], cam: [30, 9], poses: running(HIGH) },
  },
  run: {
    easier: { says: ["March fast, no jump", "Switch"], poses: running(MARCH) },
    harder: { says: ["Knee to hip height, fast", "Switch"], poses: running(HIGH) },
  },
  jacks: {
    easier: {
      says: ["Feet together", "Step out to one side", "Then the other side"],
      still: [0, 1, 3],
      cue: [0, 1, 0, 2],
      arrow: ["", "R", "L"],
      since: [0, 0, 2],
      poses: (() => {
        const mid = { ...STAND, ms: 330, hold: 60, legs: { on: [0, 6], yaw: 6, hop: 2 } };
        const out = {
          p: [0, 51.6, 4],
          ms: 360,
          hold: 90,
          arms: [{ from: [3, 29, 13], way: [-0.2, 0, 1] }, HANG],
          legs: [{ on: [0, 21], yaw: 14, hop: 3 }, { on: [0, 6], yaw: 6 }],
        };
        return [mid, out, { ...mid }, mirror(out)];
      })(),
    },
    harder: (m) => ({
      says: ["Feet together", "Jump wide into a squat"],
      poses: each(m, {}, {}, {
        p: [-10, 35, 0],
        r: [26],
        hd: [-18, 0, 0],
        ms: 260,
        hold: 90,
        arms: { from: [7, 30, 11], way: [-0.2, 0, 1] },
        legs: { on: [0, 24], yaw: 24, way: [1, 0, 0.7] },
      }, {}),
    }),
  },
  climbers: {
    easier: {
      says: ["Hands on a chair, step one foot in", "Step back, then the other"],
      still: [1, 3],
      cue: [1, 0, 1, 0],
      arrow: "L-foot",
      since: [0, 2],
      chair: SEAT,
      poses: (() => {
        const back = ONSEAT.ankle - 4, far = { on: [back, 5.5], lift: 48, yaw: 0, way: [1, 0, 0.05], hop: 3 };
        const base = { ...ONSEAT.high, legs: far, ms: 560, hold: 160 };
        const one = {
          ...base,
          p: [ONSEAT.high.p[0] - 1, ONSEAT.high.p[1] + 1, 0],
          hold: 260,
          legs: [{ on: [-8, 5.5], lift: 30, yaw: 0, way: [1, 0.2, 0.05], hop: 4 }, far],
        };
        return [base, one, { ...base }, mirror(one)];
      })(),
    },
    harder: { says: ["Fast, hips still", "Switch"], poses: running(CLIMB.map((k) => ({ ...k, ms: 115 }))) },
  },
  sideHops: {
    easier: (m) => {
      /** @type {Pose} */
      const side = { ...m.poses[0], p: [-6, 45, 17], r: [18], ms: 260, hold: 40 };
      const over = {
        ...side,
        p: [-6, 44, 0],
        c: [0, 0, 0],
        ms: 240,
        hold: 0,
        legs: [{ on: [0, 21], yaw: 2, hop: 4 }, { on: [0, 21], yaw: 2, hop: 4 }],
      };
      return {
        says: ["Both feet on one side", "Step over, no jump"],
        poses: [
          { ...side, legs: side.legs.map((l) => ({ ...l, hop: 4 })) },
          over,
          mirror({ ...side, legs: side.legs.map((l) => ({ ...l, hop: 4 })) }),
          { ...over },
        ],
      };
    },
    harder: (m) => {
      const [side, air] = m.poses,
        one = { ...side, ms: 200 },
        two = { ...air, p: [-2, 65, 0], ms: 240, legs: { from: [6, -36, 0], way: [1, 0.2, 0], flex: 45 } };
      return {
        says: ["Land soft", "Over a rolled towel, straight back"],
        line: undefined,
        log: [0, 4, 0, 24, 1],
        poses: [one, two, mirror(one), mirror(two)],
      };
    },
  },

  // ---- Versions with other equipment ----
  "pullApart-body": {
    easier: (m) => ({
      says: ["Hands a little lower", "Open wide and squeeze"],
      poses: [
        { ...m.poses[0], arms: { from: [28, -14, -4], way: [0, -1, 0.4] } },
        { ...m.poses[1], arms: { from: [-1, -13, 29], way: [-0.2, -1, 0] } },
      ],
    }),
    harder: {
      says: ["Lean forward, flat back", "Lift wide and squeeze"],
      cam: [52, 10],
      poses: [
        { ...HINGED, ms: 1400, hold: 300, arms: { ...hanging(62, 0), grip: 0 } },
        { ...HINGED, c: [-4, 0, 0], ms: 1000, hold: 1300, arms: { from: [3, 2, 31.6], way: [-1, -0.3, 0.2] } },
      ],
    },
  },
  "pullApart-dumbbells": {
    easier: { says: ["No weights, lean forward", "Lift out to the sides"], bells: undefined },
    harder: (m) => ({
      says: ["Lean forward, arms hanging", "Lift, and wait 2 seconds"],
      poses: each(m, {}, { hold: 2000 }),
    }),
  },
  "splitSquat-dumbbells": {
    easier: () => ({ ...LEVELS.splitSquat.easier, bells: undefined }),
    harder: (m) => ({
      says: ["Heavier weights", "3 seconds down"],
      big: 1.3,
      poses: each(m, {}, { ms: 2700 }),
    }),
  },

  // ---- Ball ----
  ballFingers: {
    easier: {
      says: ["Hold it on your fingertips", "Pass it to the other hand"],
      cam: [62, 9],
      still: [0, 2],
      cue: [0, 1, 1, 1],
      since: undefined,
      poses: (() => {
        const hand = { at: [24, 62, 13], way: [-0.3, -1, 0.5], end: [1, 0.1, -0.2], palm: [0, 1, 0] };
        const rest = { ...STAND, ms: 380, hold: 620, arms: hand };
        const fly = { ...STAND, ms: 260, ball: "air", arms: { ...hand, at: [24, 64.6, 13] } };
        return [{ ...rest, ball: "R" }, fly, { ...rest, ball: "L" }, { ...fly }];
      })(),
    },
    harder: (m) => ({
      says: ["Kneel on a pillow, let go, catch", "Roll under and lift"],
      pillow: [-8, 0, 16, 14, 1.4],
      poses: m.poses.map((k) => ({
        ...k,
        p: [0, 31, 0],
        legs: { ...KNEEL.legs, at: [-24, 6.6, 6] },
        arms: [{ ...k.arms[0], at: [k.arms[0].at[0], k.arms[0].at[1] - 22, k.arms[0].at[2]] }, HANG],
      })),
    }),
  },
  ballBack: {
    easier: {
      says: ["Both hands on the ball", "A short throw, straight up"],
      cam: [-24, 15],
      still: [0, 3],
      poses: (() => {
        const hands = (/** @type {number} */ up, wide = -4.4) => ({
          from: [up, -3, wide],
          way: [-0.6, -0.8, 1],
          end: [0.85, 0.4, 0.1],
          palm: [0.1, -0.2, -1],
        });
        const pose = (/** @type {any} */ arms, /** @type {string} */ ball, /** @type {number} */ ms, hold = 0) => ({
          ...BACK,
          arms,
          ball,
          ms,
          hold,
        });
        return [
          pose(hands(13), "both", 320, 480),
          pose(hands(23), "both", 170),
          pose(hands(25, -1.6), "air", 90),
          pose(hands(23, -1), "air", 200),
          pose(hands(22, -2), "air", 200),
          pose(hands(21), "both", 90),
        ];
      })(),
    },
    harder: (m) => {
      const ready = m.poses[4].arms[0], palms = { ...ready };
      /** @param {Pose} k @param {number} i */
      const over = (k, i) => ({
        ...k,
        ball: i > 4 ? "L" : k.ball,
        arms: i > 4 ? [palms, k.arms[0]] : [k.arms[0], palms],
      });
      const one = m.poses.map(over);
      const back = one.map((k) => ({
        ...k,
        ball: k.ball === "R"
          ? "L"
          : k.ball === "L"
          ? "R"
          : Array.isArray(k.ball)
          ? [k.ball[0], k.ball[1], -k.ball[2]]
          : k.ball,
        arms: [k.arms[1], k.arms[0]],
      }));
      return {
        says: ["Throw with one hand", "Catch with the other"],
        still: [0, 5],
        cue: [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 1],
        poses: [...one, ...back],
      };
    },
  },
  ballWall: {
    easier: (m) => {
      const wall = m.poses[4], meet = m.poses[5];
      return {
        says: ["Stand closer, ball back", "Throw, and let it bounce once"],
        wall: 64,
        cue: [0, 1, 1, 1, 1, 1, 0, 0],
        poses: [
          ...m.poses.slice(0, 4),
          { ...wall, ball: [56, 78, 9] },
          { ...meet, ms: 400, ball: [27, 8.4, 11] },
          { ...meet, ms: 330 },
          m.poses[6],
        ],
      };
    },
    harder: (m) => ({
      says: ["Kneel, ball back", "Throw it again right away"],
      poses: m.poses.map((k) => ({
        ...k,
        p: [-17 + (k.p[0] + 18) * 0.4, 28.7, 0],
        hold: 0,
        ms: k.ms * (k.hold ? 0.8 : 1),
        ball: Array.isArray(k.ball) ? [72, 76, 9] : k.ball,
        legs: { ...KNEEL.legs, at: [-41, 4.4, 6] },
      })),
    }),
  },
  ballFakes: {
    easier: (m) => {
      const [back, fake] = m.poses;
      const hands = { from: [15, -9, -3], way: [-0.3, -1, 0.8], end: [0.8, 0.6, 0.05], palm: [0.2, 0, -1] };
      const rest = { ...KNEEL, r: [0], ms: 420, hold: 700, ball: "R", arms: [hands, hands] };
      return {
        says: ["Both hands on the ball", "Ball back, start to throw, stop"],
        cue: [0, 1, 1],
        still: [0, 2],
        poses: [rest, { ...back, ms: 420, hold: 260 }, { ...fake, ms: 220, hold: 320 }],
      };
    },
    harder: (m) => ({
      says: ["Sit low, ball back", "Start to throw, then stop"],
      poses: m.poses.map((k) => ({
        ...k,
        p: [-8 + k.p[0] * 0.6, 31, 0],
        r: [k.r[0] + 12, k.r[1], k.r[2]],
        hd: [k.hd[0] - 10, k.hd[1], k.hd[2]],
        legs: { on: [0, 22], yaw: 36, way: [1, 0, 0.9] },
      })),
    }),
  },
  cornerReach: {
    easier: () => {
      const side = {
        ...CORNER,
        p: [-4, 43, 9],
        r: [8, 4, 0],
        c: [-2, 4, 0],
        ms: 480,
        hold: 500,
        arms: [{ from: [10, 1, 28], way: [0, -1, 0.4], end: [0.2, 0.7, 0.8] }, READY.arms],
        legs: [{ on: [0, 24], yaw: 20, way: [1, 0, 0.5], hop: 3 }, { on: [0, 15], yaw: 14, lift: 14 }],
      };
      const ready = { ...READY, p: [-5, 43, 0], r: [16], ms: 600, legs: { ...READY.legs, on: [0, 15] } };
      return {
        says: ["Ready position", "Small step, reach at shoulder height"],
        poses: [ready, side, { ...ready }, mirror(side)],
      };
    },
    harder: () => {
      const low = {
        ...CORNER,
        p: [-6, 29, 22],
        r: [24, 14, 0],
        c: [0, 12, 0],
        hd: [-18, 0, 12],
        arms: [{ from: [14, -14, 25], way: [0, 0.2, 1], end: [0.3, -0.5, 1] }, {
          from: [20, -10, -13],
          way: [0, -1, 0.5],
          end: [0.6, 0.3, -0.7],
        }],
        legs: [{ on: [0, 38], yaw: 26, way: [1, 0, 0.6], hop: 4 }, { on: [0, 19], yaw: 10, lift: 34 }],
      };
      return {
        says: ["Someone calls a corner: high", "The next call: low"],
        still: [1, 3],
        cue: [0, 0, 1, 1],
        poses: [{ ...READY, hold: 260 }, { ...CORNER, ms: 280 }, { ...READY, hold: 260 }, mirror({ ...low, ms: 280 })],
      };
    },
  },
  wallBlock: {
    easier: (m) => ({
      says: ["Farther back, a gentle throw", "Stop it with both palms"],
      wall: 98,
      poses: m.poses.map((k) => ({
        ...k,
        ms: k.ms * 1.3,
        ball: Array.isArray(k.ball) ? [90, 86, 0] : k.ball,
      })),
    }),
    harder: (m) => {
      const ready = { from: [18, 4, 0], way: [-0.3, -1, 0.7], end: [0.1, 1, 0.1], palm: [1, 0, -0.1] };
      /** @type {Pose[]} */
      const one = m.poses.map((k, i) => {
        if (Array.isArray(k.ball)) return { ...k, ms: 130, ball: [60, 84, 0] };
        if (i === 3) return { ...k, ms: 280, arms: [{ ...k.arms, from: [25, 11, 0] }, ready] };
        if (i === 4) return { ...k, arms: [{ ...k.arms, from: [23, 11, 0] }, ready], ball: "R" };
        return { ...k };
      });
      return {
        says: ["Stand closer", "Stop it with one hand, then the other"],
        wall: 68,
        still: [1, 4],
        cue: [0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 0],
        poses: [...one, ...one.map((k) => ({ ...mirror(k), ball: k.ball === "R" ? "L" : k.ball }))],
      };
    },
  },

  // ---- Mobility ----
  armCircles: {
    easier: (m) => ({
      says: ["One arm, forward and up", "Circle back and down"],
      poses: m.poses.map((k) => ({ ...k, ms: 640, arms: [k.arms, HANG] })),
    }),
    harder: (m) => ({
      says: ["Slowly forward and up", "5 seconds for each circle"],
      poses: each(m, { ms: 1250 }),
    }),
  },
  twists: {
    easier: (m) => {
      const crossed = [{ from: [10, -7, -15], way: [0.4, -1, 0.8], end: [0.1, 0.4, -1] }, {
        from: [13, -11, -14],
        way: [0.4, -1, 0.8],
        end: [0.1, 0.4, -1],
      }];
      const [mid, turn] = m.poses.map((k) => ({ ...k, arms: crossed, ms: 900 }));
      const small = { ...turn, p: [0, 50.4, 1.2], r: [2, 0, 10], c: [2, 0, 20], hd: [0, 0, 4] };
      const other = { ...mirror(small), arms: crossed };
      return { says: ["Arms across your chest", "Small turns, side to side"], poses: [mid, small, { ...mid }, other] };
    },
    harder: (m) => {
      const [mid, turn] = m.poses.map((k) => ({ ...k, arms: { from: [-1, 1, 32], way: [-0.4, -1, 0] }, ms: 900 }));
      return { says: ["Arms out like a T", "Turn side to side"], poses: [mid, turn, { ...mid }, mirror(turn)] };
    },
  },
  rollDown: {
    easier: (m) => {
      const legs = { on: [0, 6.5] };
      const hands = (/** @type {number} */ x, /** @type {number} */ y) => ({
        at: [x, y, 8.5],
        way: [-1, 0.2, 0.6],
        end: [0.4, -0.9, -0.1],
      });
      return {
        says: ["Reach up tall", "Slide your hands down your legs", "Roll up slowly"],
        poses: [
          m.poses[0],
          { p: [-5, 51.4, 0], r: [34], c: [22, 0, 0], arch: 2, hd: [14, 0, 0], ms: 1000, arms: hands(7, 47), legs },
          {
            p: [-9.5, 49.6, 0],
            r: [66],
            c: [36, 0, 0],
            arch: 3,
            hd: [22, 0, 0],
            ms: 900,
            hold: 1300,
            arms: hands(8.6, 31),
            legs,
          },
          { p: [-4, 51.6, 0], r: [30], c: [36, 0, 0], arch: 4, hd: [30, 0, 0], ms: 1300, arms: hands(7, 48), legs },
        ],
        still: [0, 2, 3],
        cue: [0, 1, 1, 2],
      };
    },
    harder: (m) => ({
      says: ["Reach up tall", "Fold down with straighter legs", "Roll up slowly"],
      poses: [
        m.poses[0],
        {
          ...m.poses[1],
          p: [-8, 53, 0],
          r: [96],
          c: [44, 0, 0],
        },
        m.poses[2],
      ],
    }),
  },
  legSwing: {
    easier: (m) => {
      const leg = (/** @type {number} */ x, /** @type {number} */ y) => ({
        from: [x, y, 0.6],
        way: [1, -0.1, 0.1],
        flex: 76,
      });
      return {
        says: ["Hand on the wall, small swing", "Let it swing back"],
        poses: m.poses.map((k, i) => ({
          ...k,
          r: [i ? 2 : -2],
          c: [i ? -3 : 2, 0, 0],
          legs: [k.legs[0], i ? leg(-11, -44) : leg(16, -42.6)],
        })),
      };
    },
    harder: () => {
      const hands = { at: [24, 70, 11], way: [-0.3, -1, 0.6], end: [0.1, 1, 0], palm: [1, 0, 0] };
      const pose = (
        /** @type {number} */ x,
        /** @type {number} */ y,
        /** @type {number} */ out,
        /** @type {number} */ tip,
      ) => ({
        p: [0, 53, -3],
        r: [3, tip, 0],
        c: [0, -tip * 0.8, 0],
        ms: 680,
        hold: 40,
        arms: hands,
        legs: [{ from: [x, y, out], way: [1, 0, 0.1], flex: 76 }, { on: [0, 5], yaw: 0 }],
      });
      return {
        says: ["Face the wall, swing across", "Swing out to the side"],
        cam: [-66, 9],
        wall: 27,
        side: undefined,
        towel: undefined,
        arrow: "R-foot",
        poses: [pose(11, -39, -20, 3), pose(3, -38, 25, -5)],
      };
    },
  },
  hipCircle: {
    easier: (m) => {
      const legs = [[-44, 6.8, 6], [-31, 12, 14], [-43, 15, 19], [-53, 16, 11]];
      const rest = { ...KNEES, at: [-46, 6.8, 6] };
      return {
        says: ["A pillow under your knees", "Lift one just a few inches"],
        pillow: [-26, 0, 11, 17, 1.2],
        poses: m.poses.map((k, i) => ({
          ...k,
          p: [k.p[0], k.p[1] + 2.2, k.p[2]],
          ms: 700,
          legs: [i ? { ...k.legs[0], at: legs[i] } : rest, rest],
        })),
      };
    },
    harder: (m) => ({
      says: ["Out to the side, very slowly", "10 seconds for each circle"],
      poses: each(m, { ms: 2400 }),
    }),
  },
  lungeReach: {
    easier: (m) => ({
      says: ["Back knee on the floor", "Reach that arm to the ceiling"],
      poses: m.poses.map((k) => ({
        ...k,
        legs: [k.legs[0], { at: [-52, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.6, 0] }],
      })),
    }),
    harder: (m) => {
      const [down, up] = m.poses;
      return {
        says: ["Elbow toward the floor", "Reach that arm to the ceiling"],
        still: [1, 2],
        cue: [0, 0, 1],
        arrow: ["", "R"],
        poses: [
          { ...down, hold: 200 },
          {
            ...down,
            p: [-15, 19.6, 0],
            r: [82],
            c: [4, 0, -8],
            hd: [-14, 0, 0],
            hold: 700,
            arms: [{ at: [27, 3.4, 3], way: [-0.9, -0.5, 0.3], end: [1, 0, -0.1] }, down.arms[1]],
          },
          up,
        ],
      };
    },
  },
  ankleRock: {
    easier: (m) => ({
      says: ["Toes close to the wall", "Knee to the wall, heel down"],
      wall: 34.4,
      poses: m.poses.map((k, i) => ({
        ...k,
        p: i ? [5, 27.6, 0] : k.p,
        arms: { ...k.arms, at: [31.4, 52, 11] },
      })),
    }),
    harder: (m) => ({
      says: ["Toes farther from the wall", "Knee to the wall, heel down"],
      wall: 40.4,
      poses: m.poses.map((k, i) => ({
        ...k,
        p: i ? [11, 24.4, 0] : [2, 28.7, 0],
        r: [i ? 6 : 13],
        arms: { ...k.arms, at: [37.4, 50, 11], way: [-0.3, -1, 0.6] },
      })),
    }),
  },
  ankleCircles: {
    easier: (m) => ({
      says: ["Pull your toes back", "Point them away"],
      still: [0, 1],
      cue: [0, 1],
      poses: [{ ...m.poses[0], ms: 900, hold: 350 }, { ...m.poses[2], ms: 900, hold: 350 }],
    }),
    harder: (m) => {
      // The strokes of a Z, then back to the start of the next letter.
      const toes = [[0.35, 0.85, -0.45], [0.35, 0.85, 0.45], [0.86, -0.25, -0.45], [0.86, -0.25, 0.45], [0.7, 0.4, 0]];
      return {
        says: ["Lift one foot", "Write the alphabet with your toes"],
        still: [0, 3],
        cue: [0, 1, 1, 1, 1],
        poses: toes.map((end) => ({
          ...m.poses[0],
          ms: 420,
          hold: 60,
          legs: [{ ...m.poses[0].legs[0], end }, m.poses[0].legs[1]],
        })),
      };
    },
  },
  pedalDog: {
    easier: () => {
      const legs = [{ on: [-46, 6], yaw: 0 }, { on: [-46, 6], yaw: 0, lift: 36 }];
      const pose = {
        p: [-29.6, 49.4, 0],
        r: [116],
        hd: [2, 0, 0],
        ms: 620,
        hold: 480,
        arms: { at: [26, 28.2, 11], end: [1, 0, 0.05], way: [-0.6, -0.3, 0.8] },
        legs,
      };
      return {
        says: ["Hands on a chair, one heel down", "Bend that knee, press the other"],
        chair: SEAT,
        poses: [pose, mirror(pose)],
      };
    },
    harder: (m) => ({
      says: ["One heel down for 3 breaths", "Then press the other heel"],
      poses: each(m, { ms: 900, hold: 3000 }),
    }),
  },
  passOver: {
    easier: (m) => ({
      says: ["Hold a towel, hands wide", "Lift it straight up, then back down"],
      still: [0, 1],
      cue: [0, 1],
      arrow: ["", "R"],
      poses: [m.poses[0], { ...m.poses[1], hold: 500 }],
    }),
    harder: (m) => ({
      says: ["Hands closer together", "Lift it over your head", "Down behind you"],
      poses: m.poses.map((k, i) => ({
        ...k,
        arms: { ...k.arms, from: [[15, -25, 11.5], [2, 31.2, 7.4], [-18, -23, 12.6]][i % 2 ? 1 : i] },
      })),
    }),
  },
  foursTurn: {
    easier: (m) => ({
      says: ["Hand on your shoulder, elbow down", "Point that elbow at the ceiling"],
      poses: m.poses.map((k, i) => ({
        ...k,
        c: i ? [-14, 0, 34] : [2, 0, -20],
        arms: [{ from: [5, 5.6, 2], way: i ? [0.2, -0.3, 1] : [0.5, -0.3, 1], end: [-0.6, 0.5, -0.5] }, k.arms[1]],
      })),
    }),
    harder: (m) => ({
      says: ["Hips back on your heels", "Point that elbow at the ceiling"],
      poses: m.poses.map((k) => ({
        ...k,
        p: [-41, 17, 0],
        r: [76],
        arms: [k.arms[0], { ...PALMS, at: [-9, 2.2, 11], way: [-0.2, -0.3, 1] }],
      })),
    }),
  },

  // ---- Stretches ----
  hipFlexor: {
    easier: () => {
      const legs = [{ ...HALF[1], at: [-24, 6.8, 6] }, HALF[0]],
        hold = { at: [5, 28.6, 23], way: [-0.8, 0.2, 0.7], end: [1, -0.1, 0.2] };
      return {
        says: ["A pillow under your knee", "Hold a chair, hips forward"],
        pillow: [-3, 7, 11, 9, 1.4],
        chair: [-7, 0, 26, -32],
        poses: [
          { p: [0, 31.4, 0], ms: 1200, hold: 450, arms: [HIPS, hold], legs },
          { p: [8, 29, 0], r: [-4], c: [-3, 0, 0], ms: 1400, hold: 1500, arms: [HIPS, hold], legs },
        ],
      };
    },
    harder: (m) => {
      const reach = m.poses[1];
      return {
        says: ["Hips forward, reach up", "Lean away from your back leg"],
        cam: [62, 9],
        still: [1, 2],
        cue: [0, 0, 1],
        arrow: ["", "L"],
        poses: [
          m.poses[0],
          { ...reach, hold: 450 },
          { ...reach, c: [-4, 26, 0], hd: [0, 6, 0], arms: [HIPS, { from: [0, 31, 9], way: [0.4, 0, 1] }] },
        ],
      };
    },
  },
  rockBack: {
    easier: (m) => ({
      says: ["A pillow under your knee", "Rock back a little"],
      cam: [126, 24],
      pillow: [-26, 7, 10, 9, 1.2],
      poses: m.poses.map((k, i) => ({
        ...k,
        p: i ? [-29, 28, 0] : [-22, 30.6, 0],
        r: [i ? 83 : 80],
        ms: 1000,
        hold: 350,
        legs: [{ ...KNEES, at: [-46, 6.6, 6] }, k.legs[0]],
      })),
    }),
    harder: (m) => ({
      says: ["One leg out to the side", "Rock back and stay for 3 breaths"],
      poses: each(m, {}, { hold: 4200 }),
    }),
  },
  crossBody: {
    easier: (m) => ({
      says: ["Arm out, a little lower", "Hold it across you, gently"],
      poses: [
        { ...m.poses[0], arms: [{ from: [21, -14, 19], way: [0, -1, 0.3] }, HANG] },
        {
          ...m.poses[1],
          arms: [{ from: [14, -14, -25], way: [0.6, -0.9, 0.3] }, {
            from: [16, -17, -8],
            way: [0.4, -1, 0.6],
            end: [0.1, 1, 0],
          }],
        },
      ],
    }),
    harder: () => {
      const legs = [{ from: [23, -20, -1.6], way: [1, 1, 0.1], flex: 70 }, {
        from: [23, -20, 0],
        way: [1, 1, 0],
        flex: 70,
      }];
      const base = { ...SIDE, p: [-6, 13, 0], hd: [0, 6, 0], legs };
      return {
        says: ["Lie on that side, arm out", "Hold it across you"],
        cam: [12, 27],
        near: undefined,
        pillow: [36, 0, 11, 11, 2.6],
        arrow: "L",
        poses: [
          {
            ...base,
            ms: 1000,
            hold: 400,
            arms: [{ from: [21, -13, -5], way: [0.4, -1, 0.5], end: [0.5, 0.6, -0.5] }, {
              from: [32, 0, -0.5],
              way: [0, -1, 0],
            }],
          },
          {
            ...base,
            ms: 1200,
            hold: 1700,
            arms: [{ from: [20.6, -5, -7], way: [0.4, -1, 0.5], end: [0.1, 1, 0] }, {
              from: [17, 0, -25],
              way: [0.8, -0.6, 0.2],
            }],
          },
        ],
      };
    },
  },
  doorway: {
    easier: (m) => ({
      says: ["Forearm on the frame", "Take a small step"],
      poses: [
        m.poses[0],
        {
          ...m.poses[1],
          p: [6, 52.4, -1],
          c: [-1, 0, -5],
          hd: [0, 0, -6],
          legs: [{ on: [2, 7] }, { on: [15, 6], hop: 4 }],
        },
      ],
    }),
    harder: (m) => ({
      says: ["Step through", "Turn your chest away from your arm"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "chest"],
      poses: [m.poses[0], { ...m.poses[1], hold: 450 }, {
        ...m.poses[1],
        p: [12, 50.6, -3],
        r: [0, 0, -14],
        c: [-2, 0, -26],
        hd: [0, 0, -14],
      }],
    }),
  },
  neckSide: {
    easier: (m) => {
      const over = { ...m.poses[1], c: [0, 1, 0], hd: [1, 15, 0], sh: undefined, arms: HANG };
      return {
        says: ["Look ahead, shoulders down", "Only a little way over"],
        poses: [m.poses[0], over, m.poses[2], mirror(over)],
      };
    },
    harder: (m) => {
      const over = {
        ...m.poses[1],
        hd: [2, 19, 0],
        arms: [{ from: [6, 25, 0], way: [0.3, 0, 1], end: [0, -0.35, -1], palm: [0, -1, 0.3] }, m.poses[1].arms[1]],
      };
      return {
        says: ["Look ahead, shoulders down", "Rest a hand on your head"],
        poses: [m.poses[0], over, m.poses[2], mirror(over)],
      };
    },
  },
  backReach: {
    easier: (m) => ({
      says: ["Reach one arm up", "Rest your hand on your shoulder"],
      poses: [m.poses[0], {
        ...m.poses[1],
        c: [-1, 0, 0],
        arms: [{ from: [-7, 5, -1], way: [0.8, 0.7, 0.55], end: [-0.5, -0.8, -0.3] }, HIPS],
      }],
    }),
    harder: (m) => ({
      says: ["Hand down your back", "The other hand eases your elbow"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "L"],
      poses: [m.poses[0], { ...m.poses[1], hold: 400 }, {
        ...m.poses[1],
        arms: [m.poses[1].arms[0], {
          from: [9, 9, -19],
          way: [0.5, -1, 0.5],
          end: [-0.2, 0.5, -1],
          palm: [-1, 0, 0.2],
        }],
      }],
    }),
  },
  sideReach: {
    easier: () => {
      const up = { ...SAT, ms: 1200, hold: 300, arms: { from: [15, -21, 1], way: [-0.6, -0.3, 1] } };
      const lean = {
        ...up,
        c: [0, -30, 0],
        hd: [0, -4, 0],
        hold: 1700,
        arms: [{ from: [0, 30.4, 12.4], way: [0.3, 0.2, 1] }, {
          at: [-3, 27.8, 17],
          way: [-1, 0, 0.8],
          end: [0.6, -0.5, 0.4],
        }],
      };
      return {
        says: ["Sit tall on a chair", "Reach up and over"],
        cam: [70, 9],
        chair: CHAIR,
        poses: [up, lean, { ...up }, mirror(lean)],
      };
    },
    harder: (m) => {
      const up = { ...m.poses[0], ms: 700, legs: { on: [0, 7], yaw: 6 } }, lean = m.poses[1];
      const crossed = { ...lean, p: [0, 50.4, 3], legs: [{ on: [-13, -7], yaw: 4, hop: 2 }, { on: [4, 6], yaw: 4 }] };
      const step = {
        ...up,
        p: [-2, 51, 0],
        ms: 600,
        arms: [{ from: [4, -9, 30], way: [-0.5, -0.4, 1] }, m.poses[0].arms],
        legs: [{ on: [-15, 7], yaw: 4, lift: 20, hop: 3 }, { on: [4, 6], yaw: 4 }],
      };
      const one = [up, step, crossed, { ...step }];
      return {
        says: ["Stand tall", "Cross one foot behind, reach over"],
        still: [0, 2],
        cue: [0, 1, 1, 0, 0, 1, 1, 0],
        poses: [...one, ...one.map(mirror)],
      };
    },
  },
  wrists: {
    easier: (m) => ({
      says: ["Elbow bent, fingers up", "Elbow bent, fingers down"],
      poses: wristsAt(m, [20, -15, -6], [25.9, -5.7, -12.8], [23.5, -19.9, -12.4], [0.5, -1, 0]),
    }),
    harder: (m) => ({
      says: ["Elbow straight, fingers up", "Elbow straight, fingers down"],
      poses: wristsAt(m, [29, -13, -7], [31.3, -2, -10.8], [26.7, -17.3, -9.6]),
    }),
  },
  standQuad: {
    easier: () => {
      const under = { from: [22, 14, -4.5], way: [0.6, -1, 0], end: [0.2, 1, 0] };
      const base = { ...SIDE, p: [-4, 13, 0], hd: [0, -10, 0] };
      const low = { from: [12, -45, 1], way: [1, 0.3, 0], flex: 70 };
      return {
        says: ["Lie on your side", "Hold your top foot behind you"],
        cam: [16, 34],
        wall: undefined,
        pillow: [42, 1, 13, 13, 2.6],
        poses: [
          {
            ...base,
            ms: 1200,
            hold: 450,
            arms: [{ from: [3, -31, 4], way: [-1, 0, 0.4] }, under],
            legs: [{ from: [8, -46, -1.6], way: [1, 0.3, 0.1], flex: 70 }, low],
          },
          {
            ...base,
            ms: 1300,
            hold: 1700,
            arms: [{ from: [-17, -27, 1], way: [-1, 0.2, 0.4], end: [-0.1, -1, -0.12] }, under],
            legs: [{ from: [-15, -9, 0.5], way: [0.5, -1, 0], end: [-0.93, 0.35, 0] }, low],
          },
        ],
      };
    },
    harder: (m) => ({
      says: ["Hold your foot behind you", "Tuck your tailbone under"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "hips"],
      poses: [m.poses[0], { ...m.poses[1], hold: 400 }, {
        ...m.poses[1],
        p: [2.6, 53, 0],
        r: [-9],
        c: [9, 0, 0],
        arms: [{ ...m.poses[1].arms[0], at: [-17.4, 51, 12] }, m.poses[1].arms[1]],
      }],
    }),
  },
  calfWall: {
    easier: (m) => ({
      says: ["Hands on the wall", "A small step back, heel down"],
      poses: [m.poses[0], {
        ...m.poses[1],
        p: [-3, 50.6, 0],
        r: [11],
        hd: [-6, 0, 0],
        legs: [{ on: [-18, 5.5], yaw: 0, hop: 3 }, { on: [3, 5.5], yaw: 0, way: [1, 0, 0.1] }],
      }],
    }),
    harder: (m) => ({
      says: ["Back knee straight", "Then bend it, heel still down"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "R-knee"],
      poses: [m.poses[0], { ...m.poses[1], hold: 1200 }, {
        ...m.poses[1],
        p: [-10, 46.2, 0],
        r: [14],
        hold: 1400,
        legs: [{ on: [-26, 5.5], yaw: 0 }, { on: [4, 5.5], yaw: 0, way: [1, 0, 0.1] }],
      }],
    }),
  },
  seatFour: {
    easier: (m) => {
      const thighs = { from: [15, -21, 1], way: [-0.6, -0.3, 1] };
      const rest = { ...SAT, ms: 1000, arms: thighs };
      const lift = {
        ...rest,
        arms: [
          { at: [17, 58, 20], way: [-0.6, 0, 1], end: [0.8, 0.1, 0] },
          { at: [14, 54, 22], way: [-0.6, 0, 1], end: [0.8, 0.1, 0] },
        ],
        legs: [{ at: [29, 47, 7], way: [0.3, 0.4, 1], end: [0.6, 0.6, -0.4] }, SAT.legs],
      };
      return {
        says: ["Sit tall on a chair", "Ankle on your other knee"],
        still: [0, 2],
        cue: [0, 1, 1, 1],
        arrow: "R-foot",
        poses: [{ ...rest, hold: 700 }, lift, { ...m.poses[0], ms: 600, hold: 2000 }, { ...lift }],
      };
    },
    harder: (m) => ({
      says: ["Lean forward, long back", "Breathe out, a little farther"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "chest"],
      poses: [m.poses[0], { ...m.poses[1], hold: 700 }, { ...m.poses[1], r: [30], c: [12, 0, 0] }],
    }),
  },
  seatHam: {
    easier: (m) => ({
      says: ["One leg out, a little bent", "Lean from your hips"],
      poses: m.poses.map((k, i) => ({
        ...k,
        r: [i ? 24 : 0],
        legs: [{ on: [33, 7], yaw: 3, lift: -20, way: [0.3, 1, 0] }, k.legs[1]],
      })),
    }),
    harder: (m) => ({
      says: ["Lean from your hips", "Pull your toes toward you"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "R-foot"],
      poses: [
        { ...m.poses[0], legs: [{ ...m.poses[0].legs[0], lift: -20 }, m.poses[0].legs[1]] },
        { ...m.poses[1], hold: 500, legs: [{ ...m.poses[1].legs[0], lift: -20 }, m.poses[1].legs[1]] },
        { ...m.poses[1], ms: 800, r: [34], legs: [{ ...m.poses[1].legs[0], lift: -52 }, m.poses[1].legs[1]] },
      ],
    }),
  },
  butterfly: {
    easier: (m) => {
      const foot = (/** @type {number[]} */ way) => ({ at: [30, 5, 4.9], way, end: [0.85, 0.1, -0.12] });
      const hold = { ...m.poses[1].arms, at: [25, 14.4, 6.4] };
      return {
        says: ["Sit on a folded towel", "Feet farther away"],
        pillow: [-5, 0, 13, 16, 1.7, 1],
        poses: [
          { p: [0, 10.8, 0], r: [10], c: [6, 0, 0], ms: 1200, hold: 450, arms: hold, legs: foot([0.1, 1, 0.9]) },
          {
            p: [0, 10.8, 0],
            r: [14],
            c: [8, 0, 0],
            hd: [-8, 0, 0],
            ms: 1400,
            hold: 1700,
            arms: hold,
            legs: foot([0.2, 0.5, 1]),
          },
        ],
      };
    },
    harder: (m) => ({
      says: ["Soles together, sit tall", "Lean forward, long back"],
      arrow: "chest",
      poses: [{ ...m.poses[1], hold: 450 }, { ...m.poses[1], r: [34], c: [14, 0, 0], hd: [-10, 0, 0] }],
    }),
  },
  figureFour: {
    easier: (m) => {
      const crossed = { ...m.poses[0], arms: SIDES, hold: 1900, ms: 600 };
      const mid = { ...BACK, ms: 700, legs: [{ from: [34, -4, 2], way: [0.3, 1, 0.8], end: [0.9, 0.2, -0.3] }, BENT] };
      return {
        says: ["On your back, knees bent", "Ankle on your knee, foot stays down"],
        still: [0, 2],
        cue: [0, 1, 1, 1],
        arrow: "R-foot",
        poses: [{ ...BACK, ms: 700, hold: 600 }, mid, crossed, { ...mid }],
      };
    },
    harder: (m) => {
      const [a, b] = m.poses;
      return {
        says: ["Pull your leg toward you", "Elbow eases your knee away"],
        still: [1, 2],
        cue: [0, 0, 1],
        arrow: ["", "R-knee"],
        poses: [a, { ...b, hold: 500 }, {
          ...b,
          legs: [{ ...b.legs[0], from: [12.4, 22.6, -14.4], way: [0.6, -0.4, 1] }, b.legs[1]],
        }],
      };
    },
  },
  threadNeedle: {
    easier: (m) => ({
      says: ["Hands and knees", "Rest your head on a pillow"],
      pillow: [12, 2, 12, 15.6, 1.7],
      poses: [{ ...m.poses[0], arms: { ...m.poses[0].arms, at: [5, 5.6, 10] } }, m.poses[1]],
    }),
    harder: (m) => {
      const under = m.poses[1], arms = (/** @type {Pose} */ top) => [top, under.arms[1]];
      const side = { ...under, ms: 600, arms: arms({ at: [10, 22, 38], way: [-0.4, 1, 0.8] }) };
      return {
        says: ["Slide one arm under you", "Reach the other one up"],
        still: [1, 3],
        cue: [0, 0, 1, 1, 0],
        arrow: ["", "R"],
        poses: [
          m.poses[0],
          { ...under, hold: 450 },
          side,
          { ...under, ms: 900, arms: arms({ at: [2, 57, 16], way: [-0.6, 0.6, 0.9] }) },
          { ...side },
        ],
      };
    },
  },
  catCow: {
    easier: () => {
      const hands = { at: [19.4, 38.6, 9.4], way: [-1, 0.1, 0.7], end: [0.8, -0.6, 0] };
      return {
        says: ["Sit, and round your back", "Lift your chest"],
        cam: [22, 9],
        chair: CHAIR,
        poses: [
          { ...SAT, r: [-14], c: [38, 0, 0], arch: 6, hd: [26, 0, 0], ms: 1500, hold: 700, arms: hands },
          { ...SAT, r: [12], c: [-16, 0, 0], arch: -3, hd: [-20, 0, 0], ms: 1500, hold: 700, arms: hands },
        ],
      };
    },
    harder: (m) => ({
      says: ["Round up for a full breath", "Belly down for a full breath"],
      poses: each(m, { ms: 1800, hold: 2800 }),
    }),
  },
  sphinx: {
    easier: (m) => ({
      says: ["Elbows farther forward", "Lift your chest a little"],
      poses: [m.poses[0], {
        ...m.poses[1],
        r: [86],
        c: [-25, 0, 0],
        hd: [-6, 0, 0],
        arms: { ...m.poses[1].arms, at: [42, 2.6, 11], way: [-0.8, -0.6, 0.5] },
      }],
    }),
    harder: (m) => ({
      says: ["Lift your chest", "Pull it forward between your arms"],
      still: [1, 2],
      cue: [0, 0, 1],
      arrow: ["", "chest"],
      poses: [m.poses[0], { ...m.poses[1], hold: 500 }, {
        ...m.poses[1],
        p: [-1.4, 7.2, 0],
        r: [78],
        c: [-46, 0, 0],
        sh: [-2, 0],
      }],
    }),
  },
  lyingTwist: {
    easier: (m) => {
      const [up, drop] = m.poses;
      return {
        says: ["Arms wide, knees bent", "Knees down onto a pillow"],
        cue: [0, 1],
        pillow: [13, 27, 13, 11, 3],
        poses: [up, { ...drop, p: [0, 11.6, 0], r: [-90, 0, 0, 70], c: [0, 0, -62], hd: [4, 0, -24] }],
      };
    },
    harder: (m) => {
      const [up, drop] = m.poses;
      const far = { ...drop, legs: [drop.legs, { from: [43, -14, -2], way: [0, 1, 0.2], flex: 80 }] };
      return {
        says: ["Arms wide, knees bent", "Knees over, top leg straight"],
        cam: [52, 48],
        poses: [up, far, { ...up }, mirror(far)],
      };
    },
  },
  hamStrap: {
    easier: (m) => ({
      says: ["Towel around your foot", "Pull it closer, knee still bent"],
      poses: [{ ...m.poses[0], arms: [m.poses[0].arms[0], { ...m.poses[0].arms[1], way: [0.3, 0, 1] }] }, {
        ...m.poses[1],
        arms: [4, -11].map((side, i) => ({
          from: [22, -14, side],
          way: i ? [0.3, 0, 1] : [-0.8, -0.2, 1],
          end: [0.6, -0.5, 0],
          grip: 1,
        })),
        legs: [{ from: [39, -8, -1], way: [0.3, 1, 0], end: [0.4, 1, 0] }, BENT],
      }],
    }),
    harder: (m) => ({
      says: ["Towel around your foot", "One leg up, the other flat"],
      poses: m.poses.map((k) => ({ ...k, legs: [k.legs[0], { from: [-1.6, -48, 1], way: [1, 0, 0], flex: 88 }] })),
    }),
  },
  latReach: {
    easier: () => {
      const hands = { at: [24.6, 54.4, 12], end: [1, 0, 0], way: [0, -0.3, 1] };
      const legs = { on: [-39, 7], yaw: 2 };
      return {
        says: ["Hands on a counter", "Let your chest sink"],
        counter: COUNTER,
        chair: undefined,
        poses: [
          { p: [-29.4, 50.6, 0], r: [59], hd: [-8, 0, 0], ms: 1300, hold: 500, arms: hands, legs },
          { p: [-35.2, 50.4, 0], r: [88], c: [4, 0, 0], hd: [2, 0, 0], ms: 1400, hold: 1700, arms: hands, legs },
        ],
      };
    },
    harder: (m) => ({
      says: ["Hands on the chair, palms up", "Let your chest sink"],
      poses: m.poses.map((k) => ({ ...k, arms: { ...k.arms, palm: [0, 1, 0] } })),
    }),
  },
  frog: {
    easier: (m) => ({
      says: ["Knees closer, on a folded towel", "Rock your hips back"],
      pillow: [-22, 0, 9, 25, 0.9, 1],
      poses: m.poses.map((k, i) => ({
        ...k,
        p: [k.p[0], i ? 24 : 28.4, 0],
        legs: { ...k.legs, at: [-42, 6, 17], way: [1, -0.5, 0.45], end: [-0.7, -0.3, 0.6] },
      })),
    }),
    harder: (m) => {
      const arms = { at: [22, 2.6, 10], way: [-0.8, -0.7, 0.6], end: [1, 0, 0] };
      return {
        says: ["Down on your forearms", "Rock your hips back"],
        poses: m.poses.map((k, i) => ({
          ...k,
          r: [i ? 90 : 100],
          hd: [-14, 0, 0],
          arms: { ...arms, at: [i ? 15 : 22, 2.6, 10] },
        })),
      };
    },
  },
  happyBaby: {
    easier: () => {
      const pose = (tip = 0) => ({
        ...BACK,
        p: [0, 8.4, 0],
        r: [-90, 0, 0, tip],
        ms: 900,
        hold: 500,
        legs: { from: [29, 0, 17], way: [-0.2, 1, 0.8], flex: 60 },
        arms: { from: [13.6, -17.2, 4], way: [0.6, 0.6, -0.1], end: [-0.5, -0.3, 0.8], grip: 1 },
      });
      return {
        says: ["Hold the backs of your thighs", "Rock gently, side to side"],
        still: [0, 1],
        cue: [0, 1, 1],
        poses: [{ ...pose(), ms: 1200, hold: 900 }, pose(9), pose(-9)],
      };
    },
    harder: (m) => {
      const pose = (tip = 0) => ({
        ...m.poses[1],
        r: [-90, 0, 0, tip],
        ms: 900,
        hold: 500,
        legs: { from: [37, 14, 24], way: [-0.6, 1, 0.8], end: [0.5, 1, 0.1] },
        arms: { from: [22, -12, 15], way: [-0.2, 0.4, 1], end: [0.6, 0.2, -0.6], grip: 1 },
      });
      return {
        says: ["Knees toward your armpits", "Straighten your legs a little"],
        arrow: "L-foot",
        poses: [m.poses[1], { ...pose(), ms: 1300, hold: 900 }, pose(8), pose(-8)],
      };
    },
  },
  legsUp: {
    easier: (m) => ({
      says: ["Close to a chair, knees up", "Rest your calves on the seat"],
      wall: undefined,
      chair: [11, null, 26],
      arrow: "R-foot",
      poses: [
        {
          ...BACK,
          ms: 1400,
          hold: 500,
          arms: m.poses[0].arms,
          legs: { from: [37, -2, 1], way: [0.3, 1, 0.1], flex: 60 },
        },
        { ...m.poses[1], legs: { at: [31.4, 31, 7], way: [1, 0.7, 0.05], end: [0.3, 1, 0.1] } },
      ],
    }),
    harder: (m) => ({
      says: ["Legs up the wall", "Let them fall open"],
      cam: [150, 20],
      poses: [{ ...m.poses[1], hold: 600 }, {
        ...m.poses[1],
        ms: 1700,
        legs: { from: [40, -8.6, 26], way: [0, 1, 0.3], end: [0.8, 0.7, 0.3] },
      }],
    }),
  },
  child: {
    easier: () => {
      const hands = { at: [12.4, 28.4, 11], end: [1, 0, 0], way: [-0.2, -0.4, 1] };
      return {
        says: ["Kneel in front of a chair", "Sit back, arms on the seat"],
        chair: [9, 1, 26],
        still: [0, 1],
        cue: [0, 1],
        arrow: ["", "hips"],
        poses: [
          {
            ...KNEEL,
            p: [-22, 28.8, 0],
            r: [34],
            legs: { ...KNEEL.legs, at: [-46, 4.4, 6] },
            ms: 1200,
            hold: 450,
            arms: hands,
          },
          { p: [-40, 16, 0], r: [62], c: [6, 0, 0], hd: [6, 0, 0], ms: 1400, hold: 1800, arms: hands, legs: KNEES },
        ],
      };
    },
    harder: (m) => {
      const [up, back] = m.poses;
      /** The palms turn from down to up by way of the thumbs. @param {Pose} k @param {number[]} palm */
      const turned = (k, palm) => ({ ...k, arms: back.arms.map((a) => ({ ...a, at: [11.4, 2.4, 18], palm })) });
      const still = { ...back, ms: 350, bow: undefined };
      return {
        says: ["Sit back and reach", "Turn your palms up"],
        still: [1, 3],
        cue: [0, 0, 1, 1, 0],
        arrow: ["hips", ""],
        poses: [
          { ...up, arms: { ...up.arms, palm: [0, -1, 0] } },
          turned({ ...back, hold: 500 }, [0, -1, 0]),
          turned({ ...still, hold: 0 }, [0, 0, -1]),
          turned({ ...still, hold: 2000 }, [0, 1, 0]),
          turned({ ...still, hold: 80 }, [0, 0, -1]),
        ],
      };
    },
  },
  chinTuck: {
    easier: {
      says: ["Lie on your back", "Press your head into the floor"],
      cam: [14, 13],
      near: undefined,
      poses: [{ ...BACK, hd: [-7, 0, 0, 2.4], ms: 900, hold: 500 }, {
        ...BACK,
        hd: [10, 0, 0, -1.6],
        ms: 900,
        hold: 1500,
      }],
    },
    harder: (m) => ({
      says: ["Back against a wall", "Touch it with your head"],
      wall: -14,
      poses: m.poses.map((k, i) => ({ ...k, c: [i ? -1 : 0, 0, 0], hd: i ? [5, 0, 0, -2.4] : [-3, 0, 0, 4] })),
    }),
  },
  streamline: {
    easier: (m) => ({
      says: ["Hands apart over your head", "Reach tall"],
      poses: [
        { ...m.poses[0], hd: [0, 0, 0], arms: { from: [3, 25, 3], way: [0, 0, 1], end: [0, 1, 0] } },
        { ...m.poses[1], hd: [2, 0, 0], arms: { from: [1, 32.4, 2], way: [0.3, 0, 1], end: [0, 1, 0] } },
      ],
    }),
    harder: (m) => ({
      says: ["Back flat against a wall", "Reach tall, arms by your ears"],
      cam: [40, 8],
      wall: -14,
      poses: m.poses,
    }),
  },
  deepSquat: {
    easier: (m) => ({
      says: ["Feet wide, toes out", "Sit on a low stool"],
      chair: [-30, null, 13],
      poses: [m.poses[0], { ...m.poses[1], p: [-14, 20.4, 0], r: [22], hd: [-14, 0, 0] }],
    }),
    harder: (m) => {
      const arms = { from: [29, -6, -5], way: [0, 0.3, 1], end: [0.6, 0.5, -0.6] };
      const low = { ...m.poses[1], arms, hold: 300, ms: 1100 };
      const over = { ...low, p: [-9, 19, 6.4], r: [30, 5, 0], hold: 900 };
      return {
        says: ["Sit low", "Shift from foot to foot"],
        still: [0, 1],
        cue: [0, 1, 1, 1],
        poses: [low, over, { ...low, hold: 0 }, mirror(over)],
      };
    },
  },
  pigeon: {
    easier: (m) => ({
      says: ["Hands and knees", "One shin in front, hip on a pillow"],
      pillow: [-31, 7, 12, 9, 2.2],
      poses: m.poses.map((k, i) => i === 2 ? { ...k, p: [-29, 16, 0], r: [54] } : k),
    }),
    harder: (m) => ({
      says: ["One shin in front, sit tall", "Fold down, head on your arms"],
      still: [2, 3],
      cue: [0, 0, 0, 1, 1],
      arrow: ["", "chest"],
      poses: [m.poses[0], m.poses[1], { ...m.poses[2], hold: 500 }, {
        ...m.poses[2],
        p: [-30, 12, 0],
        r: [70],
        c: [8, 0, 0],
        hd: [4, 0, 0],
        hold: 1800,
        arms: { at: [23.4, 2.4, 11], way: [-0.6, -0.4, 1], end: [1, 0, -0.2] },
      }, m.poses[3]],
    }),
  },
  straddle: {
    easier: (m) => {
      const legs = { at: [32, 4.8, 33], way: [0.1, 1, 0.1], end: [0.12, 1, 0.1] };
      return {
        says: ["Sit on a folded towel, knees bent", "Walk your hands forward"],
        pillow: [-5, 0, 13, 16, 1.7, 1],
        poses: [{ ...m.poses[0], p: [0, 11, 0], arms: { from: [20, -25.5, -1], way: [-0.5, 0, 1] }, legs }, {
          ...m.poses[1],
          p: [0, 11, 0],
          r: [28],
          arms: { ...m.poses[1].arms, at: [31, 2.4, 10], way: [-0.3, 0.3, 1] },
          legs,
        }],
      };
    },
    harder: (m) => {
      const over = {
        ...m.poses[1],
        r: [33, 0, 26],
        c: [8, 0, 14],
        hd: [-12, 0, 0],
        arms: [{ ...m.poses[1].arms, at: [29, 2.4, 22], way: [-0.6, 0.4, 0.4] }, {
          ...m.poses[1].arms,
          at: [31, 2.4, -9],
        }],
      };
      return {
        says: ["Legs wide, hands forward", "Walk your hands to each foot"],
        still: [0, 1],
        cue: [0, 1, 0, 1],
        arrow: "R",
        poses: [{ ...m.poses[1], hold: 400 }, over, { ...m.poses[1], hold: 400 }, mirror(over)],
      };
    },
  },
  heelSit: {
    easier: (m) => {
      const legs = { ...KNEEL.legs, at: [-24, 8.6, 6], end: [-0.86, -0.5, 0], way: [1, -0.2, 0.05] };
      return {
        says: ["A rolled towel under your ankles", "Sit back on your heels"],
        log: [-27, 2.8],
        poses: [{ ...m.poses[0], legs }, {
          ...m.poses[1],
          p: [-20, 19.4, 0],
          arms: { ...m.poses[1].arms, at: [-9, 19.8, 7] },
          legs,
        }],
      };
    },
    harder: (m) => {
      const [up, sit] = m.poses;
      return {
        says: ["Sit back on your heels", "Lean back, lift your knees"],
        still: [1, 3],
        cue: [0, 0, 1, 1],
        arrow: ["", "R-knee"],
        poses: [
          up,
          { ...sit, hold: 500 },
          { ...sit, p: [-21, 15.8, 0], r: [-20], ms: 900, arms: { from: [-6, -27, 13], way: [-1, 0, 0.5] } },
          {
            ...sit,
            p: [-22, 16.6, 0],
            r: [-50],
            c: [10, 0, 0],
            hd: [22, 0, 0],
            arms: { at: [-51, 2.4, 13], way: [-1, 0.2, 0.4], end: [-0.9, 0, 0.4] },
            legs: { ...KNEEL.legs, way: [0.84, -0.4, 0.05] },
          },
        ],
      };
    },
  },
  chestOpen: {
    easier: (m) => ({
      says: ["A thinner towel under your back", "Rest your arms out to the sides"],
      cam: [30, 24],
      log: [-22, 2.2],
      poses: [{ ...m.poses[0], r: [-76], c: [-16, 0, 0] }, {
        ...m.poses[1],
        r: [-76],
        c: [-17, 0, 0],
        arms: { at: [-28, 2.8, 41], way: [0, 1, 0.1], end: [0.1, 0, 1] },
      }],
    }),
    harder: (m) => ({
      says: ["The towel an inch higher", "Reach your arms overhead"],
      log: [-26, 3.4],
      poses: [m.poses[0], { ...m.poses[1], c: [-28, 0, 0] }],
    }),
  },
  puppy: {
    easier: (m) => ({
      says: ["Hands and knees", "Forearms on pillows, chest down"],
      pillow: [[27, 17, 12, 8, 4.4], [27, -17, 12, 8, 4.4]],
      poses: [{ ...m.poses[0], arms: { ...m.poses[0].arms, at: [6, 2.2, 10] } }, {
        ...m.poses[1],
        r: [100],
        arms: { at: [33, 11.4, 16], way: [-0.6, 0, 1], end: [1, 0, 0] },
      }],
    }),
    harder: (m) => ({
      says: ["Elbows on pillows", "Chest down, hands point up"],
      pillow: [[21, 16, 7, 7, 1.8], [21, -16, 7, 7, 1.8]],
      poses: [
        { ...m.poses[0], r: [92], hold: 450, arms: { at: [28.6, 8.6, 13], way: [-0.8, -0.8, 0.6], end: [1, 0.2, 0] } },
        { ...m.poses[1], arms: { at: [17.6, 25, 12.6], way: [1, -0.7, 0.3], end: [-0.3, 1, 0] } },
      ],
    }),
  },
};

/** Every drawing: the standard ones, and the easier and harder ones as squat-easier and squat-harder. */
export const ART = { ...MOVES };
for (const [id, levels] of Object.entries(LEVELS)) {
  const move = MOVES[id] || MOVES[id.split("-")[0]];
  for (const [level, change] of Object.entries(levels)) {
    ART[id + "-" + level] = { ...move, ...(typeof change === "function" ? change(move) : change) };
  }
}

/** The drawing of an exercise for what someone has and the version they chose. gear is only in the name of one that's
 * done another way with it, so "squat-harder" is for everyone and "squat-body-harder" for body weight.
 * @param {{ id: string, gear: string, art: string }} x from version() in home-gear.js @param {string} level */
export function drawingOf({ id, gear, art }, level) {
  const end = "-" + level.toLowerCase();
  return [id + "-" + gear + end, id + end].find((name) => ART[name]) || art;
}
