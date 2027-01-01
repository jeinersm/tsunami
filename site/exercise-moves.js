// @ts-check
// How the player moves in each exercise on Train at home. exercise-art.js plays these and exercise-figure.js draws the
// player, who is about 100 tall and faces x. y is up from the floor, and z is to their right.
//
// A pose:
//   p     the middle of the hips
//   r     how the hips are turned: lean forward, tip to the right, turn to the right, roll (degrees)
//   c     how far the chest is turned from the hips, and hd the head from the chest, the same way
//   arch  rounds the back, sh moves the shoulders forward and up
//   arms  right and left, or one for both sides. from: from the shoulder, forward, up and out. at: a spot in the room.
//         way is where the elbow points, end where the fingers point. set keeps the arm exactly there,
//         flat lays the palm on what is under it, and palm says which way it faces in the room
//   legs  the same, or on: feet on the floor, how far forward and out. yaw turns the toes out and lift raises the heel
//   ms    how long it takes to get to this pose, and hold how long to stay. A pose with no hold is passed through
//   hop   how high something rises on its way here, and bow how far the hips swing out of a straight line
// says is what's written under the pictures, one for each pose in still, or for every pose. While the player moves, cue
// says which of them goes with each pose, when that isn't clear from still. arrow follows a part of the body from one
// picture to the next, or from the pose in since.

/** @typedef {Record<string, any>} Pose */
/** @typedef {{ cam: number[], says: string[], still?: number[], arrow?: string | string[], poses: Pose[], [more: string]: any }} Move */

// ---- Hands and feet that many exercises share ----------------------------------------------------------------------
export const HANG = { from: [2, -32, 3], way: [-1, 0, 0.5] };
export const HIPS = { from: [2, -21, 6.5], way: [-0.6, 0, 1], end: [0.5, -0.5, -0.7] };
export const GUARD = { from: [13, 1, -7], way: [0, -1, 0.5], end: [0.2, 1, 0.1] };
/** The same, lower, for a body that leans over: the hands stay under the chin. */
export const CHEST = { from: [13, -8, -6.4], way: [-0.3, -1, 0.7], end: [0.8, 0.6, 0.1] };
export const FEET = { on: [0, 6] };
/** A pose for the other side. @param {Pose} k @returns {Pose} */
export const mirror = (k) => {
  const swap = (/** @type {any} */ v) => Array.isArray(v) ? [v[1], v[0]] : v;
  const turn = (/** @type {number[] | undefined} */ v) => v && [v[0], -(v[1] || 0), -(v[2] || 0), -(v[3] || 0)];
  return {
    ...k,
    p: [k.p[0], k.p[1], -k.p[2]],
    r: turn(k.r),
    c: turn(k.c)?.slice(0, 3),
    hd: turn(k.hd)?.slice(0, 3),
    arms: swap(k.arms),
    legs: swap(k.legs),
  };
};
export const STAND = { p: [0, 53, 0], arms: HANG, legs: FEET };

// ---- On the floor --------------------------------------------------------------------------------------------------
/** Hips and lean for a straight body from the ankles to the shoulders. @param {number} x @param {number} low @param {number} high */
export const straight = (x, low, high) => {
  const long = 74.6, up = (high - low) / long, along = Math.sqrt(1 - up * up);
  return { p: [x + 49.2 * along, low + 49.2 * up, 0], r: [90 - Math.asin(up) * 180 / Math.PI] };
};
export const TOES = { on: [-48, 5], lift: 74, yaw: 0, way: [1, 0, 0.05] };
export const PALMS = { at: [28, 2.2, 13], end: [1, 0, 0.08], way: [-0.5, -1, 0.8] };
export const PLANK = { ...straight(-41, 8.4, 34), hd: [-14, 0, 0], arms: PALMS, legs: TOES };
export const LOW = { ...straight(-41, 8.4, 11.5), hd: [-26, 0, 0], arms: PALMS, legs: TOES };
export const KNEES = { at: [-46, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.1, 0.12] };
export const FOURS = { p: [-22, 28.6, 0], r: [80], hd: [-14, 0, 0], arms: { ...PALMS, at: [4, 2.2, 10] }, legs: KNEES };
// On the back, with the head to the left.
export const SIDES = { from: [-3.4, -32, 6], way: [0.2, 0, 1] };
export const BENT = { on: [19, 6], way: [1, 0.2, 0.05] };
export const BACK = { p: [0, 7.4, 0], r: [-90], hd: [6, 0, 0], arms: SIDES, legs: BENT };
export const BRIDGE = {
  p: [-3.4, 20, 0],
  r: [-119],
  c: [26, 0, 0],
  hd: [12, 0, 0],
  arms: { at: [3, 2.6, 15], way: [0.1, 0, 1], end: [1, 0, 0] },
  legs: BENT,
};
// Face down, with the head to the right.
const FLAT = { from: [-1, -48.6, 1], flex: 24, way: [1, 0, 0] };
export const PRONE = { p: [-4, 7.2, 0], r: [90], c: [-7, 0, 0], hd: [-6, 0, 0], legs: FLAT };
// On one knee, with the right foot in front.
export const HALF = [{ on: [24, 7], yaw: 4 }, { at: [-24, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.6, 0] }];
export const HALFKNEEL = { p: [0, 28.8, 0], arms: HIPS, legs: HALF };
// On the left side, facing the camera, with the head to the right.
export const SIDE = { r: [0, -90, 90] };

export const LEG = { from: [24, -23, 1.5], way: [1, 0.5, 0.1], flex: 80 };
export const SQUAT = [{ on: [0, 8.5], yaw: 16, way: [1, 0, 0.32] }, { on: [0, 8.5], yaw: 16, way: [1, 0, 0.32] }];

export const PRESS = [
  {
    ...STAND,
    ms: 1300,
    hold: 450,
    arms: { from: [7, 3, 7], way: [0.3, -1, 0.24], end: [0, 1, 0], grip: 1 },
    legs: { on: [0, 9] },
  },
  {
    ...STAND,
    ms: 900,
    hold: 500,
    arms: { from: [2, 32.4, 1.5], way: [0.7, 0, 0.3], end: [0, 1, 0], grip: 1 },
    legs: { on: [0, 9] },
  },
];
export const MARCHER = {
  ...STAND,
  p: [0, 53, 0],
  r: [0],
  c: [2, 0, 0],
  ms: 460,
  hold: 90,
  arms: [{ from: [-9, -29, 4], way: [-1, 0.2, 0.3] }, { from: [8, 31, 6], way: [0.8, -0.2, 0.5] }],
  legs: [LEG, FEET],
};

/** One foot sweeping around, eight poses for a circle. The left foot is half a circle behind. */
export const EGG = Array.from({ length: 8 }, (_, i) => {
  /** @param {number} turn @param {number} side */
  const foot = (turn, side) => {
    const a = (i + turn) / 8 * 2 * Math.PI;
    return {
      at: [17 + 9 * Math.cos(a), 12.5 + 3.5 * Math.sin(a), side * (24 - 12 * Math.sin(a))],
      way: [0.75, 0.55, 0.85],
      end: [0.9, 0.15 - 0.4 * Math.sin(a), side * (0.45 + 0.35 * Math.cos(a))],
    };
  };
  const left = foot(4, 1), sway = Math.sin(i / 8 * 2 * Math.PI);
  return {
    p: [0, 33, 0],
    r: [6, sway * 2, 0],
    c: [2, -sway * 2, 0],
    ms: 135,
    arms: [3, -3].map((q) => ({
      from: [15, -17.5, 6 + q * sway],
      way: [-0.4, -0.6, 1],
      end: [0.85, -0.2, -0.35],
      flat: 1,
    })),
    legs: [foot(0, 1), left],
  };
});

/** Running on the spot, or with the hands down: one knee and then the other. */
export const RUN = [
  {
    p: [0, 53.5, 0],
    r: [5],
    c: [2, 0, 8],
    ms: 150,
    arms: [{ from: [-3, -20, 5], way: [-1, -0.1, 0.3] }, { from: [14, -3, -2], way: [-0.3, -1, 0.4] }],
    legs: [{ from: [21, -24, 0.5], way: [1, 0.5, 0], flex: 75 }, { on: [-3, 4], lift: 24, yaw: 2 }],
  },
  {
    p: [0, 56, 0],
    r: [5],
    c: [2, 0, 0],
    ms: 150,
    arms: [{ from: [3, -16, 4], way: [-1, -0.3, 0.4] }, { from: [5, -14, 3], way: [-1, -0.6, 0.4] }],
    legs: [{ from: [9, -42, 0], way: [1, 0.3, 0], flex: 60 }, { from: [-7, -40, 0], way: [1, 0.2, 0], flex: 45 }],
  },
];
/** A jog, with the knees halfway to the hips. */
const JOG = [
  { ...RUN[0], legs: [{ from: [17, -33, 0.5], way: [1, 0.4, 0], flex: 70 }, RUN[0].legs[1]] },
  { ...RUN[1], p: [0, 55, 0] },
];
export const CLIMB = [
  {
    ...straight(-41, 8.4, 34),
    p: [6, 30, 0],
    r: [80],
    hd: [-24, 0, 0],
    ms: 175,
    arms: PALMS,
    legs: [{ from: [19, -6, -2], way: [0.4, 1, -0.1], flex: 60 }, { on: [-46, 5], lift: 74, yaw: 0 }],
  },
  {
    ...straight(-41, 8.4, 34),
    p: [5, 32, 0],
    r: [83],
    hd: [-26, 0, 0],
    ms: 175,
    arms: PALMS,
    legs: [{ at: [-15, 12.6, 5], way: [0.7, -0.4, 0], end: [0.1, -1, 0] }, {
      at: [-20, 11.4, 5],
      way: [0.7, -0.4, 0],
      end: [0, -1, 0],
    }],
  },
];

export const step = (
  /** @type {number} */ r,
  /** @type {number} */ l,
) => [{ on: [r, 6], lift: -14, way: [1, 0.4, 0.05], hop: 2 }, { on: [l, 6], lift: -14, way: [1, 0.4, 0.05], hop: 2 }];
export const WALKOUT = { ...BRIDGE, ms: 380, p: [-3.4, 18, 0], r: [-115], c: [22, 0, 0] };
/** Down to the floor and back up. The room moves along with the player, so the last pose leads into the first. */
export const inch = (/** @type {number} */ x, /** @type {Pose} */ k) => ({ ...k, x });
export const palm = (/** @type {number} */ x, hop = 2) => ({
  at: [x, 2.2, 12.5],
  end: [1, 0, 0],
  way: [-0.6, -0.8, 0.8],
  hop,
});
export const toe = (/** @type {number} */ x, lift = 60, hop = 2.5) => ({ on: [x, 5], lift, yaw: 0, hop });

export const KNEEL = { p: [0, 28.8, 0], legs: { at: [-24, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.6, 0] } };
export const HINGED = { p: [-12, 45.5, 0], r: [62], hd: [-22, 0, 0], legs: { on: [0, 6.5], way: [1, 0, 0.1] } };
/** Arms hanging straight down when the chest leans this far. @param {number} lean @param {number} out */
export const hanging = (lean, out) => ({
  from: [32 * Math.sin(lean * Math.PI / 180), -32 * Math.cos(lean * Math.PI / 180), out],
  way: [-0.6, -0.6, 0.6],
  grip: 1,
});
// One hand on the chair, a flat back, and the elbow goes up past the ribs.
export const ROW = {
  p: [-12, 45, 0],
  r: [70],
  hd: [-26, 0, 0],
  legs: [{ on: [-30, 8], lift: 14 }, { on: [3, 8] }],
};
export const REST = { at: [27, 29.4, 9], end: [1, -0.1, 0], way: [-1, 0.1, 0.3] };
export const ROWS = [
  { ...ROW, ms: 1300, hold: 350, arms: [{ at: [13, 23, 15.5], way: [-1, 0.5, 0.3], end: [0, -1, 0], grip: 1 }, REST] },
  {
    ...ROW,
    c: [0, 0, 8],
    ms: 800,
    hold: 450,
    arms: [{ at: [-5, 43, 16], way: [-0.6, 1, 0.3], end: [0, -1, 0], grip: 1 }, REST],
  },
];
export const GOBLET = { from: [12.5, -7, -6.4], way: [0, -1, 0.35], end: [0.5, 1, -0.3] };
export const LUNGE = {
  p: [-9, 32, 16],
  r: [34, 4, 0],
  hd: [-22, 0, 0],
  ms: 1000,
  hold: 350,
  legs: [{ on: [0, 28], yaw: 12, way: [1, 0, 0.35], hop: 3 }, { on: [0, 27], yaw: 6 }],
};
export const LUNGER = {
  ...STAND,
  p: [0, 53, -20],
  ms: 750,
  hold: 450,
  legs: [{ on: [0, -14], hop: 3 }, { on: [0, 27], yaw: 6 }],
};
export const HINGE = [
  { ...STAND, p: [0, 52.6, 2], ms: 1100, hold: 450, legs: [{ on: [0, 4], yaw: 2 }, { on: [-9, 5], lift: 34, yaw: 2 }] },
  {
    p: [-8, 50.6, 2],
    r: [76],
    hd: [-16, 0, 0],
    ms: 1400,
    hold: 450,
    arms: { ...hanging(76, 0), grip: 0 },
    legs: [{ on: [0, 4], yaw: 2, way: [1, 0, 0] }, { from: [-3, -48.2, 0], flex: 80, way: [1, 0, 0] }],
  },
];
export const SPLIT = [
  {
    p: [-3, 46.6, 0],
    ms: 900,
    hold: 400,
    arms: HIPS,
    legs: [{ on: [21, 7], yaw: 4 }, { on: [-34, 6], lift: 52, yaw: 0 }],
  },
  {
    p: [-3, 28.4, 0],
    ms: 1200,
    hold: 350,
    arms: HIPS,
    legs: [{ on: [21, 7], yaw: 4 }, { on: [-34, 6], lift: 66, yaw: 0, way: [1, -0.5, 0] }],
  },
];
const goblet = (/** @type {Pose} */ k) => ({ ...k, arms: GOBLET });
export const SKATE = {
  p: [-4, 39, 27],
  r: [30, -4, -6],
  c: [4, 0, -14],
  hd: [-20, 0, 12],
  ms: 280,
  hold: 520,
  arms: [{ from: [-12, -22, 10], way: [-1, 0, 0.5] }, { from: [22, -16, -4], way: [-0.2, -1, 0.5] }],
  legs: [{ on: [0, 27], yaw: 6, way: [1, 0, 0.1] }, { at: [-24, 12, -14], end: [0.4, -0.9, 0], way: [1, -0.3, -0.1] }],
};
export const SKIP = {
  p: [0, 52, 0],
  r: [14],
  ms: 240,
  hop: 3,
  arms: { from: [6, -26, 14], way: [-1, 0, 0.8] },
  legs: [{ from: [4, -40, 7], way: [1, 0, 0.2], flex: 50 }, { from: [4, -40, 7], way: [1, 0, 0.2], flex: 50 }],
};
export const HOP = {
  p: [-9, 40, 17],
  r: [26],
  hd: [-14, 0, 0],
  c: [0, -4, 0],
  ms: 210,
  arms: { from: [13, -12, 8], way: [-0.6, -0.8, 1] },
  legs: [{ on: [0, 22], yaw: 2 }, { on: [0, -12.5], yaw: 2 }],
};
export const HOPPING = {
  p: [-2, 55, 0],
  r: [12],
  ms: 210,
  arms: { from: [13, -6, 10], way: [-0.6, -0.8, 1] },
  legs: { from: [2, -38, 0], way: [1, 0, 0], flex: 45 },
};
export const READY = {
  p: [-6, 36, 0],
  r: [22],
  hd: [-12, 0, 0],
  ms: 520,
  hold: 420,
  arms: { from: [17, 0, 6], way: [-0.2, -1, 0.7], end: [0.3, 1, 0] },
  legs: { on: [0, 19], yaw: 24, way: [1, 0, 0.6] },
};
export const CORNER = {
  p: [-3, 38, 20],
  r: [8, 16, 0],
  c: [-4, 8, 0],
  hd: [-10, 0, 10],
  ms: 330,
  hold: 420,
  arms: [{ from: [9, 27, 14], way: [0, -0.4, 1], end: [0.2, 1, 0.3] }, {
    from: [25, -2, -17],
    way: [0.2, -1, 0.5],
    end: [0.5, 0.75, -0.7],
  }],
  legs: [{ on: [0, 34], yaw: 24, way: [1, 0, 0.5], hop: 4 }, { on: [0, 19], yaw: 10, lift: 38 }],
};

/** @type {Record<string, Move>} */
export const MOVES = {
  march: {
    who: "deep",
    cam: [34, 9],
    says: ["Stand tall", "Knee up, reach up"],
    cue: [0, 1, 0, 1],
    arrow: "R-knee",
    poses: [{ ...STAND, ms: 420 }, MARCHER, { ...STAND, ms: 420 }, mirror(MARCHER)],
    still: [0, 1],
  },
  hipSwitch: {
    who: "honey",
    cam: [66, 16],
    says: ["Knees to one side", "Roll to the other side"],
    still: [0, 2],
    arrow: "R-knee",
    poses: (() => {
      const hands = { at: [-17.5, 2.4, 13], end: [-0.8, -0.2, 0.7], way: [-1, 0, 0.4] };
      const side = {
        p: [0, 8, 1],
        r: [-16, 2, 10],
        c: [6, 0, 0],
        ms: 900,
        hold: 500,
        arms: hands,
        legs: [{ on: [26, 17], yaw: 34, way: [0.2, 0.35, 1] }, { on: [26, 17], yaw: -26, way: [0.2, 0.35, -1] }],
      };
      const up = {
        p: [0, 8, 0],
        r: [-18],
        c: [8, 0, 0],
        ms: 900,
        arms: hands,
        legs: { on: [26, 17], yaw: 8, way: [0.4, 1, 0.1] },
      };
      return [side, up, mirror(side), { ...up }];
    })(),
  },
  inchworm: {
    who: "umber",
    cam: [16, 10],
    says: ["Hands to the floor", "Walk your hands out", "Walk your feet in"],
    still: [1, 5, 8],
    arrow: ["", "R", "R-foot"],
    cue: [0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 2],
    bare: true,
    poses: [
      inch(0, { ...STAND, ms: 800, hold: 300, legs: { on: [0, 5], yaw: 0 } }),
      inch(4, {
        p: [-8, 52.2, 0],
        r: [109],
        c: [36, 0, 0],
        arch: 3,
        hd: [-6, 0, 0],
        ms: 900,
        arms: palm(14, 0),
        legs: { on: [0, 5], yaw: 0 },
      }),
      inch(12, { p: [6, 51, 0], r: [128], c: [4, 0, 0], ms: 300, arms: [palm(36), palm(14)], legs: toe(0, 16) }),
      inch(20, { p: [22, 50, 0], r: [126], ms: 300, arms: [palm(37), palm(54)], legs: toe(0, 34) }),
      inch(28, { p: [39, 42.2, 0], r: [112], hd: [-10, 0, 0], ms: 300, arms: [palm(72), palm(57)], legs: toe(0, 56) }),
      inch(36, {
        ...straight(7, 8.4, 34),
        hd: [-14, 0, 0],
        ms: 320,
        hold: 450,
        arms: [palm(76), palm(76)],
        legs: toe(0, 74),
      }),
      inch(43, {
        p: [49.5, 32.5, 0],
        r: [93],
        hd: [-10, 0, 0],
        ms: 300,
        arms: palm(76, 0),
        legs: [toe(12, 62), toe(0, 74)],
      }),
      inch(48, { p: [54, 42, 0], r: [108], ms: 280, arms: palm(76, 0), legs: [toe(13, 58), toe(28, 50)] }),
      inch(54, {
        p: [58, 48.5, 0],
        r: [121],
        c: [4, 0, 0],
        ms: 280,
        arms: palm(76, 0),
        legs: [toe(42, 36), toe(29, 46)],
      }),
      inch(60, {
        p: [57, 51, 0],
        r: [121],
        c: [5, 0, 0],
        ms: 280,
        arms: palm(76, 0),
        legs: [toe(43, 30), toe(56, 14)],
      }),
      inch(64, {
        p: [54, 52.2, 0],
        r: [109],
        c: [36, 0, 0],
        arch: 3,
        ms: 300,
        arms: palm(76, 0),
        legs: [toe(62, 0), toe(62, 0)],
      }),
    ],
    travel: 62,
  },
  wallSlide: {
    who: "sky",
    socks: "intersex",
    cam: [4, 9],
    says: ["Forearms on the wall", "Slide up"],
    arrow: "R",
    wall: 20,
    poses: [
      {
        ...STAND,
        ms: 1100,
        hold: 350,
        arms: { at: [17, 92, 11], way: [1, -1, 0.1], end: [0.1, 1, 0], palm: [1, 0, -0.5] },
      },
      {
        ...STAND,
        c: [-2, 0, 0],
        ms: 1100,
        hold: 450,
        arms: { at: [17, 104, 18], way: [0.8, -1, 0.5], end: [0.1, 1, 0.2], palm: [1, 0, -0.5] },
      },
    ],
  },
  pullApart: {
    who: "sealion",
    cam: [60, 9],
    says: ["Arms out in front", "Pull to your chest"],
    arrow: "R",
    band: [["R", "L"]],
    poses: [
      { ...STAND, ms: 1300, hold: 300, arms: { from: [31.5, 0, -3], way: [0, -1, 0.4], end: [0.4, 1, 0], grip: 1 } },
      {
        ...STAND,
        c: [-5, 0, 0],
        ms: 750,
        hold: 550,
        arms: { from: [4, 0, 32], way: [-0.2, -1, 0], end: [0.2, 1, 0.3], grip: 1 },
      },
    ],
  },
  plusPushUp: {
    who: "otter",
    cam: [20, 11],
    says: ["Let your chest sink", "Push the floor away"],
    arrow: "chest",
    poses: [
      {
        ...FOURS,
        r: [87],
        arch: -1.8,
        sh: [-3.8, 0],
        ms: 1000,
        hold: 450,
      },
      {
        ...FOURS,
        r: [66],
        c: [12, 0, 0],
        hd: [10, 0, 0],
        arch: 3.4,
        sh: [3.6, 0],
        ms: 900,
        hold: 600,
      },
    ],
  },
  openBook: {
    who: "mint",
    cam: [12, 27],
    says: ["Arms together", "Open the top arm"],
    pillow: [36, 0, 11, 11, 2.6],
    arrow: "R",
    still: [0, 2],
    poses: (() => {
      const legs = [{ from: [23, -20, -1.6], way: [1, 1, 0.1], flex: 70 }, {
        from: [23, -20, 0],
        way: [1, 1, 0],
        flex: 70,
      }];
      const low = { from: [32, 0, -0.5], way: [0, -1, 0] };
      return [
        {
          ...SIDE,
          p: [-6, 13, 0],
          hd: [0, 6, 0],
          ms: 800,
          hold: 350,
          arms: [{ from: [31, 0, -13], way: [0, -1, 0] }, low],
          legs,
        },
        {
          ...SIDE,
          p: [-6, 13, 0],
          c: [0, 0, 20],
          hd: [0, 6, 14],
          ms: 800,
          arms: [{ from: [10, 0, 31], way: [0, -1, 0] }, { from: [31, 0, 7], way: [0, -1, 0] }],
          legs,
        },
        {
          ...SIDE,
          p: [-6, 13, 0],
          c: [0, 0, 62],
          hd: [0, 6, 26],
          ms: 800,
          hold: 700,
          arms: [{ from: [-7, 3, 31], way: [0, -1, 0] }, { from: [18, 0, 26], way: [0, -1, 0] }],
          legs,
        },
        {
          ...SIDE,
          p: [-6, 13, 0],
          c: [0, 0, 20],
          hd: [0, 6, 14],
          ms: 800,
          arms: [{ from: [10, 0, 31], way: [0, -1, 0] }, { from: [31, 0, 7], way: [0, -1, 0] }],
          legs,
        },
      ];
    })(),
  },
  squat: {
    who: "narwhal",
    cam: [40, 10],
    says: ["Stand tall", "Sit back, heels down"],
    arrow: "hips",
    poses: [
      { ...STAND, ms: 850, hold: 400, legs: SQUAT },
      {
        p: [-16, 28.6, 0],
        r: [40],
        hd: [-26, 0, 0],
        ms: 1250,
        hold: 300,
        arms: { from: [20, 23, -3], way: [0, -0.5, 1], end: [0.6, 0.8, 0] },
        legs: SQUAT,
      },
    ],
  },
  splitSquat: {
    who: "deep",
    socks: "bear",
    cam: [28, 9],
    says: ["Long step", "Lower straight down"],
    arrow: "hips",
    poses: SPLIT,
  },
  lateralLunge: {
    who: "umber",
    socks: "genderqueer",
    cam: [74, 10],
    says: ["Stand tall", "Sit back to one side"],
    arrow: "hips",
    poses: [LUNGER, { ...LUNGE, arms: CHEST }],
  },
  hinge: {
    who: "umber",
    cam: [24, 9],
    says: ["Balance on one leg", "Hips back, back flat"],
    arrow: "L-foot",
    poses: HINGE,
  },
  bridge: {
    who: "axolotl",
    socks: "agender",
    cam: [24, 14],
    says: ["Knees bent, feet flat", "Lift your hips"],
    arrow: "hips",
    poses: [{ ...BACK, arms: BRIDGE.arms, ms: 1100, hold: 350 }, { ...BRIDGE, ms: 800, hold: 900 }],
  },
  hamWalkout: {
    who: "sky",
    socks: "intersex",
    cam: [20, 14],
    says: ["Hips up, feet close", "Walk your heels out"],
    arrow: "R-foot",
    still: [0, 4],
    poses: [
      { ...WALKOUT, hold: 450, legs: step(19, 19) },
      { ...WALKOUT, p: [-3.4, 17.4, 0], legs: step(30, 19) },
      { ...WALKOUT, p: [-3.4, 16.4, 0], r: [-112], c: [19, 0, 0], legs: step(30, 30) },
      { ...WALKOUT, p: [-3.4, 15, 0], r: [-109], c: [16, 0, 0], legs: step(40, 30) },
      { ...WALKOUT, p: [-3.4, 14, 0], r: [-106], c: [13, 0, 0], hold: 350, legs: step(40, 40) },
      { ...WALKOUT, p: [-3.4, 15, 0], r: [-109], c: [16, 0, 0], legs: step(30, 40) },
      { ...WALKOUT, p: [-3.4, 16.4, 0], r: [-112], c: [19, 0, 0], legs: step(30, 30) },
      { ...WALKOUT, p: [-3.4, 17.4, 0], legs: step(19, 30) },
    ],
  },
  adductor: {
    who: "deep",
    cam: [10, 12],
    says: ["Top knee on the chair", "Press down, hips up"],
    arrow: "hips",
    chair: [-49, 0, 24],
    under: true,
    poses: (() => {
      const arms = (
        /** @type {number} */ z,
      ) => [{ from: [3, -21, 4], way: [-0.6, 0, 1], end: [0.6, -0.5, -0.6] }, {
        at: [25, 2.6, -z],
        way: [0, 0, 1],
        end: [0, 0, -1],
      }];
      const top = { at: [-48, 29.4, 1], end: [-0.5, 0.1, 1], way: [1, 0, 1.4] };
      const low = { at: [-33, 4.6, -23], end: [-0.3, -0.1, -1], way: [1, 0.6, 0] };
      return [
        {
          r: [0, -73, 90],
          c: [0, 27, 0],
          hd: [0, 12, 0],
          p: [-2, 13, 0],
          ms: 1300,
          hold: 400,
          arms: arms(14),
          legs: [top, low],
        },
        {
          r: [0, -86, 90],
          c: [0, 0, 0],
          hd: [0, 12, 0],
          p: [0, 25.4, 0],
          ms: 1000,
          hold: 800,
          arms: arms(14),
          legs: [top, low],
        },
      ];
    })(),
  },
  seatedEgg: {
    who: "honey",
    cam: [62, 14],
    says: ["One foot sweeps in", "Then the other"],
    still: [2, 6],
    arrow: "L-foot",
    chair: [-21, -1, 26],
    poses: EGG,
  },
  wideHold: {
    who: "shark",
    cam: [70, 9],
    says: ["Feet wide", "Sink and hold, hands up"],
    arrow: "hips",
    poses: [
      { p: [0, 49.6, 0], ms: 1000, hold: 400, arms: HANG, legs: { on: [0, 22], yaw: 38 } },
      {
        p: [-7, 29.6, 0],
        r: [16],
        hd: [-8, 0, 0],
        ms: 1200,
        hold: 1900,
        arms: { from: [17, 5, 9], way: [-0.2, -1, 0.7], end: [0.3, 1, 0] },
        legs: { on: [0, 22], yaw: 38, way: [1, 0, 0.9] },
      },
    ],
  },
  pushUp: {
    who: "honey",
    cam: [26, 12],
    says: ["Straight line", "Lower your chest"],
    arrow: "chest",
    poses: [{ ...PLANK, ms: 800, hold: 350 }, { ...LOW, ms: 1200, hold: 250 }],
  },
  press: {
    who: "honey",
    cam: [64, 8],
    says: ["Stand on the band, hands at your shoulders", "Press straight up"],
    arrow: "R",
    band: [["R", "R-foot", "L-foot", "L"]],
    sag: [0.3, 0, 1],
    poses: PRESS,
  },
  row: {
    who: "rose",
    cam: [26, 10],
    says: ["Stand on the band", "Pull to your hip"],
    arrow: "R",
    chair: [23, 1, 26],
    band: [["R", "L-foot"]],
    under: 1,
    poses: ROWS,
  },
  rotation: {
    who: "axolotl",
    cam: [78, 12],
    says: ["Elbow at your side", "Turn your forearm out"],
    arrow: "R",
    band: [["R", "handle"]],
    roll: true,
    handle: [12, -62],
    poses: [
      { ...STAND, ms: 1700, hold: 300, arms: [{ from: [10.5, -17.4, -11], way: [-0.5, -1, 0.3], grip: 1 }, HANG] },
      { ...STAND, ms: 900, hold: 450, arms: [{ from: [7, -17.4, 13.6], way: [-0.5, -1, 0.1], grip: 1 }, HANG] },
    ],
  },
  ytw: {
    who: "rose",
    cam: [28, 34],
    says: ["Y", "T", "W"],
    pillow: [41, 0, 9, 8, 1.3],
    poses: [
      { ...PRONE, c: [-13, 0, 0], ms: 700, hold: 700, arms: { from: [-1, 28, 16], way: [-0.6, -0.4, 1] } },
      { ...PRONE, c: [-13, 0, 0], ms: 700, hold: 700, arms: { from: [-3, 1, 32.4], way: [-1, -0.3, 0] } },
      { ...PRONE, c: [-13, 0, 0], ms: 700, hold: 700, arms: { from: [-2, 7, 17], way: [-0.2, -1, 0.7] } },
      { ...PRONE, c: [-13, 0, 0], ms: 700, arms: { from: [-3, 1, 32.4], way: [-1, -0.3, 0] } },
    ],
    still: [0, 1, 2],
  },
  swimPull: {
    who: "mint",
    cam: [-14, 9],
    says: ["Arms straight out", "Pull down to your thighs"],
    arrow: "R",
    wall: 62,
    band: [["R", "R-top"], ["L", "L-top"]],
    shut: true,
    poses: [
      {
        ...STAND,
        p: [-14, 52.6, 0],
        r: [8],
        legs: { on: [-9, 6] },
        ms: 1500,
        hold: 300,
        arms: { from: [32, 5, -1], way: [0, -1, 0.5], grip: 1 },
      },
      {
        ...STAND,
        p: [-15, 52.4, 0],
        r: [12],
        legs: { on: [-9, 6] },
        ms: 850,
        hold: 450,
        arms: { from: [5, -32, 2], way: [-1, 0, 0.5], grip: 1 },
      },
    ],
  },
  deadBug: {
    who: "otter",
    socks: "gay",
    cam: [22, 15],
    says: ["Arms and knees up", "Opposite arm and leg out"],
    cue: [0, 1, 0, 1],
    arrow: "R-foot",
    still: [0, 1],
    poses: (() => {
      const up = { from: [32.4, 0, 0], way: [0, -1, 0.5] }, bent = { from: [24, -24, 1], way: [1, 0.6, 0], flex: 85 };
      const base = { ...BACK, ms: 750, hold: 300, arms: up, legs: bent };
      const reach = {
        ...BACK,
        ms: 950,
        hold: 350,
        arms: [up, { from: [5, 32, 2], way: [0, 0, 1] }],
        legs: [{ from: [6, -48, 1], way: [1, 0, 0], flex: 70 }, bent],
      };
      return [base, reach, { ...base }, mirror(reach)];
    })(),
  },
  sidePlank: {
    who: "sky",
    socks: "intersex",
    cam: [10, 11],
    says: ["Elbow under shoulder", "Lift into a straight line"],
    arrow: "hips",
    poses: (() => {
      const elbow = { at: [24, 2.6, -14], way: [0, 0, 1], end: [0, 0, -1] };
      const legs = [{ at: [-47, 11.6, 0], end: [0, 0.2, 1], way: [1, 0, 0] }, {
        at: [-47, 4.4, 0],
        end: [0, 0.2, -1],
        way: [1, 0, 0],
      }];
      return [
        {
          r: [0, -76, 90],
          c: [0, 30, 0],
          hd: [0, 14, 0],
          p: [-1, 11, 0],
          ms: 1100,
          hold: 350,
          arms: [HIPS, elbow],
          legs,
        },
        {
          r: [0, -72, 90],
          hd: [0, 4, 0],
          p: [0.4, 22.4, 0],
          ms: 900,
          hold: 1500,
          arms: [{ from: [0, 10, 31], way: [0, -1, 0] }, elbow],
          legs,
        },
      ];
    })(),
  },
  bearTaps: {
    who: "sealion",
    cam: [34, 13],
    says: ["Knees an inch up", "Tap the opposite shoulder"],
    cue: [0, 1, 0, 1],
    arrow: "R",
    still: [0, 1],
    poses: (() => {
      const hands = { ...PALMS, at: [4, 2.2, 10] }, legs = { on: [-51, 6], lift: 72, yaw: 0, way: [1, 0, 0] };
      const base = { p: [-23, 33.2, 0], r: [86], hd: [-18, 0, 0], ms: 340, hold: 160, arms: hands, legs };
      const tap = {
        ...base,
        p: [-23, 33.2, -1.5],
        ms: 360,
        hold: 200,
        arms: [{ from: [15, 3, -15.5], way: [0.6, -1, 0.6], end: [-0.6, 0.3, -1] }, hands],
      };
      return [base, tap, { ...base }, mirror(tap)];
    })(),
  },
  hollow: {
    who: "deep",
    cam: [20, 13],
    says: ["Lie flat", "Shoulders and legs up"],
    arrow: "R-foot",
    poses: [
      { ...BACK, ms: 1000, hold: 400, arms: SIDES, legs: { from: [2, -48.8, 2], way: [1, 0, 0], flex: 62 } },
      {
        ...BACK,
        c: [34, 0, 0],
        hd: [10, 0, 0],
        ms: 1000,
        hold: 1700,
        arms: { from: [9, -31, 4], way: [0, 0, 1] },
        legs: { from: [17, -45.8, 1.6], way: [1, 0, 0], flex: 35 },
      },
    ],
  },
  chop: {
    who: "umber",
    cam: [62, 11],
    says: ["Hands toward the door", "Turn away from it"],
    arrow: "R",
    band: [["L", "handle"]],
    handle: [12, -62],
    poses: [
      {
        ...HALFKNEEL,
        r: [0, 0, -14],
        c: [4, 0, -42],
        hd: [0, 0, 14],
        ms: 1200,
        hold: 300,
        arms: [{ from: [29, -5, -6.6], way: [0, -1, 0.5], grip: 1 }, {
          from: [27, -5, -6.4],
          way: [0, -1, 0.5],
          grip: 1,
        }],
      },
      {
        ...HALFKNEEL,
        r: [0, 0, 12],
        c: [2, 0, 44],
        hd: [0, 0, -12],
        ms: 650,
        hold: 500,
        arms: [{ from: [29, -3, -6.6], way: [0, -1, 0.5], grip: 1 }, {
          from: [27, -3, -6.4],
          way: [0, -1, 0.5],
          grip: 1,
        }],
      },
    ],
  },
  squatJump: {
    who: "mint",
    cam: [32, 9],
    says: ["Dip quickly", "Jump, then land softly"],
    cue: [0, 0, 1, 1, 1, 1],
    still: [1, 3],
    arrow: "hips",
    poses: [
      { ...STAND, ms: 420, hold: 420, legs: { on: [0, 7], yaw: 10 } },
      {
        p: [-13, 35, 0],
        r: [42],
        hd: [-24, 0, 0],
        ms: 380,
        arms: { from: [-16, -26, 6], way: [-1, 0, 0.5] },
        legs: { on: [0, 7], yaw: 10, way: [1, 0, 0.2] },
      },
      {
        p: [2, 57, 0],
        r: [2],
        ms: 260,
        arms: { from: [22, 20, 3], way: [0, -1, 0.6] },
        legs: { on: [0, 7], yaw: 6, lift: 48 },
      },
      {
        p: [3, 73, 0],
        r: [0],
        hd: [-8, 0, 0],
        ms: 230,
        arms: { from: [5, 32, 5], way: [0.4, 0, 1] },
        legs: { from: [-2, -48, 1], way: [1, 0, 0], flex: 28 },
      },
      {
        p: [2, 54, 0],
        r: [4],
        ms: 220,
        arms: { from: [22, 16, 6], way: [0, -1, 0.7] },
        legs: { on: [0, 7], yaw: 8, lift: 34 },
      },
      {
        p: [-10, 40, 0],
        r: [32],
        hd: [-18, 0, 0],
        ms: 200,
        hold: 140,
        arms: { from: [20, -18, 4], way: [-0.6, -1, 0.6] },
        legs: { on: [0, 7], yaw: 10, way: [1, 0, 0.2] },
      },
    ],
  },
  skater: {
    who: "narwhal",
    cam: [70, 10],
    says: ["Land on one leg", "Jump to the other"],
    still: [0, 2],
    arrow: "hips",
    poses: [SKATE, SKIP, mirror(SKATE), mirror(SKIP)],
  },
  fastPushUp: {
    who: "rose",
    cam: [26, 12],
    says: ["Lower slowly", "Push up fast"],
    cue: [1, 0],
    arrow: "chest",
    still: [1, 0],
    poses: [{ ...PLANK, ms: 260, hold: 450 }, { ...LOW, ms: 1200 }],
  },
  sprawl: {
    who: "sealion",
    cam: [24, 11],
    says: ["Start face down", "Hands and feet under you", "Up with high hands"],
    cue: [0, 1, 1, 1, 2, 2, 2, 0, 0, 0],
    still: [0, 3, 4],
    arrow: "hips",
    poses: (() => {
      const hands = { at: [24, 2.4, 14], end: [1, 0, 0], way: [-0.6, -1, 0.8] },
        high = { from: [9, 31, 5], way: [0.2, -0.3, 1], end: [0.2, 1, 0] };
      const run = {
        p: [0, 54, 0],
        r: [4],
        ms: 210,
        arms: high,
        legs: [{ from: [21, -23, 1], way: [1, 0.5, 0], flex: 75 }, { on: [-3, 5], lift: 26, yaw: 2 }],
      };
      return [
        {
          ...straight(-46, 6, 9),
          hd: [-14, 0, 0],
          ms: 500,
          hold: 450,
          arms: hands,
          legs: { on: [-53, 6], lift: 66, yaw: 0, way: [0.6, 0.8, 0.1] },
        },
        {
          ...straight(-44, 9, 33),
          hd: [-14, 0, 0],
          ms: 280,
          arms: hands,
          legs: { on: [-51, 6], lift: 74, yaw: 0, way: [0.6, 0.8, 0.1] },
        },
        // One foot and then the other.
        {
          p: [-16, 34, 0],
          r: [88],
          c: [6, 0, 0],
          hd: [-28, 0, 0],
          ms: 270,
          arms: hands,
          legs: [{ on: [-2, 17], lift: 34, yaw: 24, way: [0.2, 1, 0.8], hop: 4 }, {
            on: [-51, 6],
            lift: 74,
            yaw: 0,
            way: [0.6, 0.4, 0.1],
          }],
        },
        {
          p: [-19, 33, 0],
          r: [92],
          c: [10, 0, 0],
          hd: [-34, 0, 0],
          ms: 260,
          arms: hands,
          legs: { on: [-2, 17], lift: 34, yaw: 24, way: [0.2, 1, 0.8], hop: 4 },
        },
        { ...run, ms: 310 },
        mirror(run),
        { ...run },
        // Both feet down, before the hands.
        {
          p: [-5, 48, 0],
          r: [22],
          hd: [-12, 0, 0],
          ms: 260,
          arms: { from: [22, 0, 4], way: [-0.4, -1, 0.7] },
          legs: { on: [-2, 13], yaw: 14, way: [1, 0, 0.3], hop: 3 },
        },
        {
          p: [-19, 33, 0],
          r: [92],
          c: [10, 0, 0],
          hd: [-34, 0, 0],
          ms: 380,
          arms: hands,
          legs: { on: [-2, 17], lift: 34, yaw: 24, way: [0.2, 1, 0.8] },
        },
        {
          ...straight(-44, 9, 33),
          hd: [-14, 0, 0],
          ms: 320,
          arms: hands,
          legs: { on: [-51, 6], lift: 74, yaw: 0, way: [0.6, 0.8, 0.1], hop: 7 },
        },
      ];
    })(),
  },
  intervals: {
    who: "rose",
    cam: [24, 12],
    says: ["Mountain climbers: one knee in", "Switch, fast"],
    still: [0, 2],
    arrow: "L-knee",
    poses: [CLIMB[0], CLIMB[1], mirror(CLIMB[0]), mirror(CLIMB[1])],
  },
  wallSit: {
    who: "honey",
    cam: [40, 9],
    says: ["Back on the wall", "Slide down and hold"],
    arrow: "hips",
    wall: -9,
    poses: [
      {
        p: [0, 47, 0],
        ms: 1100,
        hold: 350,
        arms: { from: [-3, -31, 7], way: [-0.6, 0, 1] },
        legs: { on: [22, 7], yaw: 4 },
      },
      {
        p: [0, 29, 0],
        ms: 1300,
        hold: 2000,
        arms: { from: [-3, -31, 7], way: [-0.6, 0, 1] },
        legs: { on: [22, 7], yaw: 4, way: [1, 0.3, 0.1] },
      },
    ],
  },
  tuck: {
    who: "shark",
    socks: "aro",
    cam: [34, 9],
    says: ["Knees bent, fists forward", "Sink into a tuck"],
    arrow: "hips",
    poses: [
      {
        p: [-9, 43, 0],
        r: [30],
        hd: [-22, 0, 0],
        ms: 900,
        hold: 350,
        arms: { from: [20, -14, 3], way: [-0.5, -1, 0.6], grip: 1 },
        legs: { on: [0, 8], yaw: 2 },
      },
      {
        p: [-19, 31, 0],
        r: [57],
        hd: [-40, 0, 0],
        ms: 1000,
        hold: 900,
        arms: { from: [16, 14, -5], way: [0.6, -1, 0.4], grip: 1 },
        legs: { on: [0, 8], yaw: 2 },
      },
    ],
  },
  balance: {
    who: "otter",
    cam: [40, 11],
    says: ["Stand on one leg", "Reach to the front", "Reach to the side"],
    arrow: "L-foot",
    still: [0, 1, 3],
    since: [0, 0, 2],
    cue: [0, 1, 0, 2],
    poses: [
      {
        ...STAND,
        p: [0, 52, 3],
        ms: 900,
        hold: 350,
        arms: { from: [8, -26, 14], way: [-0.6, -0.4, 1] },
        legs: [{ on: [0, 4], yaw: 2 }, { from: [15, -40, 0], way: [1, 0.3, 0], flex: 85 }],
      },
      {
        p: [-14, 35, 3],
        r: [34],
        hd: [-20, 0, 0],
        ms: 1000,
        hold: 300,
        arms: { from: [28, 12, 2], way: [0, -1, 0.6] },
        legs: [{ on: [0, 4], yaw: 2 }, { at: [27, 6.8, 3], end: [0.9, 0.35, 0], way: [1, 0.3, 0] }],
      },
      {
        ...STAND,
        p: [0, 52, 3],
        ms: 900,
        hold: 200,
        arms: { from: [8, -26, 14], way: [-0.6, -0.4, 1] },
        legs: [{ on: [0, 4], yaw: 2 }, { from: [12, -42, 3], way: [1, 0.3, 0], flex: 85 }],
      },
      {
        p: [-13, 35, 5],
        r: [36, 0, 0],
        hd: [-20, 0, 0],
        ms: 1000,
        hold: 300,
        arms: { from: [28, 8, 2], way: [0, -1, 0.6] },
        legs: [{ on: [0, 4], yaw: 2 }, { at: [0, 6, 36], end: [1, -0.1, 0], way: [1, 0.1, 0.2] }],
      },
    ],
  },
  run: {
    who: "umber",
    socks: "genderqueer",
    cam: [30, 9],
    says: ["Quick knee", "Switch"],
    still: [0, 2],
    arrow: "L-knee",
    poses: [JOG[0], JOG[1], mirror(JOG[0]), mirror(JOG[1])],
  },
  jacks: {
    who: "axolotl",
    socks: "agender",
    cam: [72, 8],
    says: ["Feet together", "Jump wide, arms up"],
    still: [0, 2],
    arrow: "R",
    poses: [
      { ...STAND, p: [-1, 51, 0], r: [3], ms: 200, legs: { on: [0, 6], yaw: 6, lift: 8 } },
      {
        p: [0, 58, 0],
        ms: 200,
        arms: { from: [2, 2, 32], way: [-0.3, -1, 0] },
        legs: { from: [2, -47, 9], way: [1, 0, 0.2], flex: 45 },
      },
      {
        p: [-1, 47.6, 0],
        r: [3],
        ms: 200,
        arms: { from: [4, 30, 11], way: [-0.2, 0, 1] },
        legs: { on: [0, 24], yaw: 16, lift: 8 },
      },
      {
        p: [0, 58, 0],
        ms: 200,
        arms: { from: [2, 2, 32], way: [-0.3, -1, 0] },
        legs: { from: [2, -47, 9], way: [1, 0, 0.2], flex: 45 },
      },
    ],
  },
  climbers: {
    who: "sky",
    cam: [24, 12],
    says: ["One knee in", "Switch"],
    still: [0, 2],
    arrow: "L-knee",
    poses: [CLIMB[0], CLIMB[1], mirror(CLIMB[0]), mirror(CLIMB[1])],
  },
  sideHops: {
    who: "sky",
    socks: "intersex",
    cam: [72, 12],
    says: ["Land soft", "Hop across"],
    still: [0, 2],
    arrow: "hips",
    line: true,
    poses: [HOP, HOPPING, mirror(HOP), mirror(HOPPING)],
  },
  ballFingers: {
    who: "otter",
    socks: "gay",
    cam: [36, 9],
    says: ["Palm down, let go, catch", "Roll under and lift"],
    still: [0, 6],
    arrow: "ball",
    since: [0, 4],
    cue: [0, 0, 0, 1, 1, 1, 1, 1, 1, 0],
    poses: (() => {
      const pose = (
        /** @type {number[]} */ at,
        /** @type {number[]} */ end,
        /** @type {number[]} */ palm,
        /** @type {number} */ ms,
        hold = 0,
        /** @type {any} */ more = {},
      ) => ({
        ...STAND,
        ms,
        hold,
        ball: "R",
        ...more,
        arms: [{ at, way: more.way || [-0.3, -1, 0.5], end, palm }, HANG],
      });
      // The hand goes around the side of the ball to get under it, and lifts it past the shoulder.
      const side = pose([25, 68, 26], [1, 0, -0.1], [0, 0.1, -1], 260);
      const under = pose([24, 60, 18], [1, 0.1, 0], [0, 1, 0], 260, 120);
      const by = pose([11, 82, 38], [0.35, 0.1, 1], [0, 1, 0], 420, 0, { way: [-0.4, -1, 0.9] });
      return [
        pose([25, 80, 18], [1, 0, 0], [0, -1, 0], 420, 420),
        pose([24, 84, 18], [1, 0.3, 0], [0.2, -1, 0], 130, 0, { ball: "air" }),
        pose([25, 66, 18], [1, -0.1, 0], [0, -1, 0], 140, 260),
        { ...side, ms: 280 },
        under,
        by,
        pose([3, 108, 25], [-0.55, 0.25, 0.8], [0.1, 1, 0], 460, 620, { way: [0.2, -0.4, 1], hd: [-12, 0, -8] }),
        by,
        { ...under, hold: 0, ms: 420 },
        side,
      ];
    })(),
  },
  ballBack: {
    who: "narwhal",
    cam: [-24, 15],
    says: ["Elbow on the floor", "Flick it straight up"],
    still: [0, 3],
    arrow: "ball",
    poses: (() => {
      // The palm is under the ball with the fingers back, and they flick up as it goes.
      const pose = (
        /** @type {number[]} */ wrist,
        /** @type {number[]} */ end,
        /** @type {number[]} */ palm,
        /** @type {any} */ ball,
        /** @type {number} */ ms,
        hold = 0,
        turns = 0,
      ) => ({
        ...BACK,
        ms,
        hold,
        turns,
        arms: [{ at: [...wrist, 25], way: [0.3, -1, 0.5], end, palm }, SIDES],
        ball,
      });
      return [
        pose([-17, 18.4], [-0.86, 0.5, 0], [0.5, 0.86, 0], "R", 200, 460),
        pose([-16, 19.4], [-0.35, 0.94, 0], [0.94, 0.35, 0], [-16.6, 36, 25], 100),
        pose([-15, 19.4], [0.72, 0.7, 0], [0.7, -0.72, 0], "air", 120, 160),
        pose([-16, 19.4], [-0.1, 1, 0], [1, 0.1, 0], "air", 300),
        pose([-16.6, 19.2], [-0.8, 0.6, 0], [0.6, 0.8, 0], "air", 300),
        pose([-16.8, 19.6], [-0.86, 0.5, 0], [0.5, 0.86, 0], "R", 200, 0, -2),
        pose([-18, 16.6], [-0.9, 0.44, 0], [0.44, 0.9, 0], "R", 130),
      ];
    })(),
  },
  ballWall: {
    who: "mint",
    cam: [-13, 10],
    says: ["Elbow high, ball back", "Turn and throw"],
    cue: [0, 1, 1, 1, 1, 0, 0],
    still: [0, 2],
    arrow: "ball",
    wall: 80,
    poses: (() => {
      const legs = [{ on: [-34, 9], yaw: 34, lift: 8 }, { on: [-4, 8], yaw: 0 }];
      const back = {
        p: [-20, 48.6, 0],
        r: [0, 0, 24],
        c: [-3, -4, 24],
        hd: [0, 0, -44],
        legs,
        ball: "R",
      };
      const go = {
        p: [-15, 48, 0],
        r: [10, 0, -6],
        c: [8, -4, -20],
        hd: [-10, 0, 22],
        legs: [{ on: [-34, 9], yaw: 14, lift: 44 }, { on: [-4, 8], yaw: 0 }],
      };
      const ready = { p: [-18, 48.4, 0], r: [5, 0, 8], c: [2, -4, 2], hd: [-4, 0, -8], legs };
      const point = { from: [26, -3, 5], way: [0, -1, 0.6] }, tucked = { from: [11, -17, 0], way: [-1, -0.5, 0.7] };
      const arm = (
        /** @type {number[]} */ from,
        /** @type {number[]} */ way,
        /** @type {number[]} */ end,
        /** @type {number[]} */ palm,
      ) => ({ from, way, end, palm });
      return [
        {
          ...back,
          ms: 380,
          hold: 460,
          arms: [arm([-11, 13, 17], [-0.4, -0.2, 1], [-0.5, 0.85, 0.2], [0.85, 0.5, 0]), point],
        },
        // The elbow leads and the ball is left behind.
        {
          ...go,
          p: [-17, 48.4, 0],
          r: [6, 0, 0],
          c: [2, -4, 0],
          hd: [-4, 0, 4],
          ms: 160,
          arms: [arm([2, 20, 20], [0.4, -0.3, 1], [-0.45, 0.9, 0], [0.9, 0.45, 0]), {
            from: [18, -12, 6],
            way: [-0.5, -1, 0.6],
          }],
          ball: "R",
        },
        {
          ...go,
          ms: 100,
          ball: "R",
          arms: [arm([20, 23, 8], [0, -0.5, 1], [0.35, 0.94, 0], [0.94, -0.35, 0]), tucked],
        },
        {
          ...go,
          ms: 150,
          ball: "air",
          arms: [arm([29, 6, 0], [0, -0.5, 1], [0.8, -0.6, 0], [-0.6, -0.8, 0]), tucked],
        },
        {
          ...go,
          p: [-16, 48.2, 0],
          ms: 70,
          ball: [72, 97, 9],
          turns: -1,
          arms: [arm([28, 4, 0], [0, -0.6, 1], [0.8, -0.5, 0], [-0.5, -0.8, 0]), tucked],
        },
        // One hand goes out to meet it, and moves back with it.
        {
          ...ready,
          ms: 430,
          ball: "R",
          turns: -1,
          arms: [arm([22, 15, 12], [0, -0.8, 1], [0, 1, 0.1], [1, 0, 0]), { from: [20, -4, 4], way: [0, -1, 0.6] }],
        },
        {
          ...ready,
          p: [-19, 48.4, 0],
          r: [2, 0, 16],
          c: [0, -4, 14],
          hd: [-2, 0, -24],
          ms: 260,
          ball: "R",
          arms: [arm([5, 25, 17], [0, -0.7, 1], [-0.35, 0.94, 0.1], [0.94, 0.35, 0]), {
            from: [24, -4, 5],
            way: [0, -1, 0.6],
          }],
        },
      ];
    })(),
  },
  ballFakes: {
    who: "deep",
    cam: [20, 15],
    says: ["Ball back, elbow high", "Start to throw, then stop"],
    cue: [0, 1, 0, 1],
    still: [0, 1],
    arrow: "ball",
    poses: (() => {
      const back = {
        ...KNEEL,
        r: [-2, 0, 14],
        c: [-3, 0, 26],
        hd: [2, 0, -36],
        ms: 300,
        ball: "R",
        arms: [
          { from: [-10, 13, 17], way: [-0.4, -0.2, 1], end: [-0.5, 0.85, 0.2], palm: [0.85, 0.5, 0] },
          { from: [26, -3, 4], way: [0, -1, 0.6] },
        ],
      };
      // The shoulders turn and the arm starts to come through, and the hand stays behind the ball.
      const fake = {
        ...KNEEL,
        p: [3, 28.6, 0],
        r: [7, 0, -6],
        c: [7, 0, -8],
        hd: [-8, 0, 12],
        ms: 190,
        hold: 200,
        ball: "R",
        arms: [
          { from: [20, 22, 10], way: [0.3, -0.6, 1], end: [-0.05, 1, 0], palm: [1, 0.05, 0] },
          { from: [15, -15, 3], way: [-0.8, -0.8, 0.7] },
        ],
      };
      return [{ ...back, hold: 820 }, fake, { ...back, hold: 130 }, { ...fake, hold: 240 }];
    })(),
  },
  hipFlexor: {
    who: "mint",
    cam: [28, 9],
    says: ["Kneel on one knee", "Hips forward, reach up"],
    arrow: "hips",
    poses: [
      { ...HALFKNEEL, ms: 1200, hold: 450 },
      {
        p: [11, 25.6, 0],
        r: [-6],
        c: [-6, 3, 0],
        ms: 1400,
        hold: 1500,
        arms: [HIPS, { from: [-1, 32.4, 1], way: [0.4, 0, 1] }],
        legs: HALF,
      },
    ],
  },
  rockBack: {
    who: "honey",
    cam: [50, 20],
    says: ["One leg out to the side", "Rock your hips back"],
    arrow: "hips",
    poses: [
      {
        ...FOURS,
        ms: 1200,
        bow: [-0.7, 1.9, 0],
        hold: 350,
        legs: [{ on: [-22, 47], yaw: 0, way: [1, 0.2, 0] }, KNEES],
      },
      {
        ...FOURS,
        p: [-38, 23, 0],
        r: [86],
        hd: [-20, 0, 0],
        ms: 1300,
        bow: [-0.7, 1.9, 0],
        hold: 700,
        legs: [{ on: [-22, 47], yaw: 0, way: [1, 0.2, 0] }, KNEES],
      },
    ],
  },
  cornerReach: {
    who: "umber",
    cam: [74, 8],
    says: ["Ready position", "Lunge and reach to the corner"],
    cue: [0, 1, 0, 1],
    still: [0, 1],
    arrow: "R",
    goal: true,
    poses: [READY, CORNER, { ...READY }, mirror(CORNER)],
  },
  wallBlock: {
    who: "shark",
    cam: [-12, 10],
    says: ["Push the ball at the wall", "Stop it with both palms"],
    still: [1, 4],
    arrow: "ball",
    since: [0, 2],
    cue: [0, 0, 1, 1, 1, 1, 0],
    wall: 80,
    poses: (() => {
      const legs = [{ on: [-14, 10], yaw: 8 }, { on: [-30, 9], yaw: 10, lift: 16 }],
        low = { p: [-26, 38, 0], r: [24], hd: [-14, 0, 0], legs };
      const hold = (/** @type {number} */ x, /** @type {number} */ y) => ({
        from: [x, y, -4.4],
        way: [-0.3, -1, 0.7],
        end: [0.55, 0.8, 0.1],
        palm: [0.55, -0.1, -1],
      });
      const stop = (/** @type {number} */ x, /** @type {number} */ y) => ({
        from: [x, y, -6],
        way: [-0.3, -1, 0.7],
        end: [0, 1, 0.12],
        palm: [1, 0.05, -0.1],
      });
      const scoop = (/** @type {number} */ x, /** @type {number} */ y) => ({
        from: [x, y, -7],
        way: [-0.6, -1, 0.7],
        end: [1, 0.1, -0.2],
        palm: [0, 1, -0.5],
      });
      return [
        { ...low, ms: 380, hold: 300, arms: hold(14, -6), ball: "both" },
        { ...low, p: [-23, 39, 0], ms: 150, arms: hold(27, 8), ball: "both" },
        { ...low, p: [-24, 39, 0], ms: 150, arms: stop(26, 12), ball: [72, 88, 0], turns: 0.5 },
        { ...low, ms: 330, arms: stop(24, 12), ball: "air" },
        { ...low, ms: 60, hold: 90, arms: stop(23, 12), ball: "palms" },
        { ...low, p: [-26, 36.6, 0], r: [28], hd: [-10, 0, 0], ms: 250, arms: scoop(22, -14), ball: "both" },
        { ...low, p: [-26, 36, 0], r: [28], hd: [-10, 0, 0], ms: 110, arms: scoop(21, -17), ball: "both" },
      ];
    })(),
  },
  "rotation-dumbbells": {
    who: "deep",
    socks: "bear",
    cam: [14, 16],
    says: ["Lie on your side, weight at your belly", "Lift it toward the ceiling"],
    arrow: "R",
    roll: true,
    pillow: [42, 1, 13, 13, 2.6],
    bells: ["R"],
    grip: [1, 0, 0, 1],
    poses: (() => {
      const legs = [{ from: [14, -44, -1.6], way: [1, 0.3, 0.1], flex: 70 }, {
        from: [14, -44, 1],
        way: [1, 0.3, 0],
        flex: 70,
      }];
      const base = { ...SIDE, p: [-4, 13, 0], hd: [0, -10, 0], legs };
      const under = { from: [22, 14, -4.5], way: [0.6, -1, 0], end: [0.2, 1, 0] };
      return [
        { ...base, ms: 1700, hold: 300, arms: [{ from: [14.6, -17, -4], way: [-0.4, -1, 0.4], grip: 1 }, under] },
        { ...base, ms: 1000, hold: 450, arms: [{ from: [9.6, -17, 11.4], way: [-0.6, -1, 0.1], grip: 1 }, under] },
      ];
    })(),
  },
  "swimPull-body": {
    who: "sealion",
    cam: [28, 34],
    says: ["Face down, arms overhead", "Sweep down to your hips"],
    pillow: [41, 0, 9, 8, 1.3],
    still: [0, 2],
    arrow: "R",
    poses: [
      { ...PRONE, c: [-11, 0, 0], ms: 750, hold: 300, arms: { from: [0, 32, 5], way: [-0.8, 0, 1] } },
      { ...PRONE, c: [-13, 0, 0], ms: 650, arms: { from: [-2, 2, 31.6], way: [-1, -0.2, 0] } },
      { ...PRONE, c: [-13, 0, 0], ms: 650, hold: 400, arms: { from: [-3, -31.6, 6], way: [-1, 0, 0.6] } },
      { ...PRONE, c: [-13, 0, 0], ms: 750, arms: { from: [-2, 2, 31.6], way: [-1, -0.2, 0] } },
    ],
  },
  "chop-body": {
    who: "mint",
    cam: [22, 11],
    says: ["Start in a plank", "Turn, and reach to the ceiling"],
    cue: [0, 1, 0, 1],
    still: [0, 1],
    arrow: "R",
    poses: (() => {
      // The hips rise and move over the hand that stays down, so that arm is straight.
      const TILTED = straight(-42.3, 7, 41.4);
      TILTED.p[2] = 0;
      const base = { ...PLANK, ms: 900, hold: 350, legs: [{ ...TOES }, { ...TOES }] };
      const open = {
        ...PLANK,
        ...TILTED,
        r: [TILTED.r[0], 0, 0, 80],
        hd: [0, 0, 6],
        ms: 1000,
        hold: 600,
        arms: [{ from: [0, 6, 32], way: [0, -1, 0] }, { ...PALMS, at: [28, 2.2, -13] }],
        legs: [{ at: [-45.4, 12.6, -1], end: [0.2, -0.2, 1], way: [1, 0, 0] }, {
          at: [-39.8, 4.6, 0],
          end: [0.2, -0.1, -1],
          way: [1, 0, 0],
        }],
      };
      return [base, open, { ...base }, mirror(open)];
    })(),
  },
  crossBody: {
    who: "rose",
    cam: [66, 8],
    near: 40,
    says: ["Arm out in front", "Hold it across you"],
    arrow: "R",
    poses: [
      { ...STAND, ms: 900, hold: 350, arms: [{ from: [23, -3, 22], way: [0, -1, 0.3] }, HANG] },
      {
        ...STAND,
        c: [0, 0, 3],
        hd: [0, 0, 8],
        ms: 1100,
        hold: 1700,
        arms: [{ from: [13, 0, -28], way: [0.6, -0.8, 0.2] }, {
          from: [16, -4, -9],
          way: [0.4, -1, 0.5],
          end: [0.1, 1, 0],
        }],
      },
    ],
  },
  doorway: {
    who: "sky",
    socks: "genderqueer",
    cam: [58, 9],
    says: ["Forearm on the frame", "Step through"],
    arrow: "L-foot",
    door: [14, 28],
    poses: (() => {
      const frame = { at: [13, 88, 24], way: [0.2, -1, 0.5], end: [0.1, 1, 0], palm: [1, 0, 0] };
      return [
        { ...STAND, p: [2, 53, 0], ms: 1100, hold: 400, arms: [frame, HIPS], legs: [{ on: [2, 7] }, { on: [2, 6] }] },
        {
          p: [13, 50.6, -2],
          c: [-2, 0, -12],
          hd: [0, 0, -12],
          ms: 1200,
          hold: 1500,
          arms: [frame, HIPS],
          legs: [{ on: [2, 7], lift: 22 }, { on: [27, 6], hop: 5 }],
        },
      ];
    })(),
  },
  neckSide: {
    who: "honey",
    cam: [80, 6],
    near: 44,
    says: ["Look ahead, shoulders down", "Ear toward your shoulder"],
    still: [0, 1],
    cue: [0, 1, 0, 1],
    arrow: "head",
    poses: (() => {
      const over = {
        ...STAND,
        c: [0, 2, 0],
        hd: [2, 32, 0],
        sh: [0, -1],
        ms: 1200,
        hold: 1800,
        arms: [HANG, { from: [2, -32.4, 5], way: [-1, 0, 0.5] }],
      };
      return [{ ...STAND, ms: 1100, hold: 300 }, over, { ...STAND, ms: 1100, hold: 300 }, mirror(over)];
    })(),
  },
  backReach: {
    who: "deep",
    socks: "bear",
    cam: [-58, 9],
    near: 40,
    says: ["Reach one arm up", "Bend it down your back"],
    arrow: "R",
    poses: [
      { ...STAND, ms: 1100, hold: 450, arms: [{ from: [0, 32.4, 3], way: [-0.2, 0, 1] }, HIPS] },
      {
        ...STAND,
        c: [-3, 0, 0],
        ms: 1100,
        hold: 1700,
        arms: [{ from: [-13, 7.5, -3], way: [0.2, 1, 0.55], end: [0, -1, -0.35] }, HIPS],
      },
    ],
  },
  sideReach: {
    who: "otter",
    socks: "gay",
    cam: [82, 7],
    says: ["One hand on your hip", "Reach up and over"],
    still: [0, 1],
    cue: [0, 1, 0, 1],
    arrow: "R",
    poses: (() => {
      const legs = { on: [0, 11], yaw: 10 }, up = { ...STAND, p: [0, 52.2, 0], ms: 1200, hold: 300, legs };
      const lean = {
        ...up,
        p: [0, 52, 2.4],
        r: [0, -5, 0],
        c: [0, -34, 0],
        hd: [0, -4, 0],
        hold: 1700,
        arms: [{ from: [0, 30.4, 12.4], way: [0.3, 0.2, 1] }, HIPS],
      };
      return [{ ...up, arms: HIPS }, lean, { ...up, arms: HIPS }, mirror(lean)];
    })(),
  },
  wrists: {
    who: "umber",
    cam: [44, 9],
    near: 44,
    says: ["Fingers up, pull back", "Fingers down, press in"],
    arrow: "R",
    still: [0, 2],
    cue: [0, 0, 1, 1],
    poses: (() => {
      const arm = { from: [27, -9, -6], way: [-0.2, -1, 0.6] };
      // The other hand lets go while the wrist turns over.
      const turn = {
        ...STAND,
        ms: 480,
        arms: [{ ...arm, end: [1, 0, 0] }, { from: [24, -9, 0], way: [-0.2, -1, 0.7], end: [0.6, 0.2, -0.6] }],
      };
      return [
        {
          ...STAND,
          ms: 480,
          hold: 1500,
          arms: [{ ...arm, end: [0.08, 1, 0] }, {
            from: [30.9, 1.1, -12.6],
            way: [-0.2, -1, 0.7],
            end: [0.35, 0.35, -1],
          }],
        },
        turn,
        {
          ...STAND,
          ms: 480,
          hold: 1500,
          arms: [{ ...arm, end: [0.22, -1, 0] }, {
            from: [27.2, -15.5, -11],
            way: [-0.2, -1, 0.7],
            end: [0.35, 0, -1],
          }],
        },
        turn,
      ];
    })(),
  },
  standQuad: {
    who: "sky",
    socks: "genderqueer",
    cam: [4, 8],
    says: ["One hand on the wall", "Hold your foot behind you"],
    arrow: "R-foot",
    wall: 25,
    poses: (() => {
      const wall = { at: [22, 76, 10], way: [-0.2, -1, 0.4], end: [0.1, 1, 0], palm: [1, 0, 0] };
      return [
        { ...STAND, ms: 1200, hold: 450, arms: [HANG, wall] },
        {
          ...STAND,
          p: [0.6, 53, 0],
          c: [2, 0, 0],
          ms: 1300,
          hold: 1700,
          arms: [{ at: [-17, 52, 12], way: [-1, 0.2, 0.4], end: [-0.1, -1, -0.12] }, wall],
          legs: [{ from: [-16, -9, 1.5], way: [0.5, -1, 0], end: [-0.93, 0.35, 0] }, { on: [0, 5] }],
        },
      ];
    })(),
  },
  calfWall: {
    who: "sealion",
    cam: [4, 9],
    says: ["Hands on the wall", "Step back, heel down"],
    arrow: "R-foot",
    wall: 27,
    poses: [
      {
        ...STAND,
        p: [0, 53, 0],
        ms: 1200,
        hold: 450,
        arms: { at: [24, 70, 10], way: [-0.2, -1, 0.5], end: [0.1, 1, 0], palm: [1, 0, 0] },
        legs: { on: [1, 5.5], yaw: 0 },
      },
      {
        p: [-5, 48.4, 0],
        r: [16],
        hd: [-9, 0, 0],
        ms: 1300,
        hold: 1700,
        arms: { at: [24, 66, 10], way: [-0.2, -1, 0.5], end: [0.1, 1, 0], palm: [1, 0, 0] },
        legs: [{ on: [-26, 5.5], yaw: 0, hop: 3 }, { on: [4, 5.5], yaw: 0, way: [1, 0, 0.1] }],
      },
    ],
  },
  seatFour: {
    who: "honey",
    cam: [58, 14],
    says: ["Ankle on your other knee", "Lean forward, long back"],
    arrow: "chest",
    chair: [-21, -1, 26],
    poses: (() => {
      const legs = [
        { at: [21.5, 42, -9], way: [0.25, 0.1, 1], end: [0.35, 0.3, -1] },
        { on: [24, 6], yaw: 6, way: [1, 0.4, 0] },
      ];
      const hands = [{ at: [14, 50, 18], way: [-0.5, 0, 1], end: [0.7, -0.45, 0.2] }, {
        at: [18, 48, 6],
        way: [-0.4, -0.2, 1],
        end: [0.7, -0.3, -0.5],
      }];
      const sit = { p: [0, 33, 0], legs };
      return [
        {
          ...sit,
          ms: 1200,
          hold: 500,
          arms: hands,
        },
        {
          ...sit,
          r: [16],
          c: [10, 0, 0],
          hd: [-10, 0, 0],
          ms: 1300,
          hold: 1700,
          arms: hands,
        },
      ];
    })(),
  },
  seatHam: {
    who: "deep",
    cam: [30, 11],
    says: ["One leg out, toes up", "Lean from your hips"],
    arrow: "chest",
    chair: [-25, -1, 26],
    poses: (() => {
      const legs = [{ on: [39.5, 7], yaw: 3, lift: -34, way: [0.3, 1, 0] }, { on: [21, 7], yaw: 8, way: [1, 0.4, 0] }];
      const sit = { p: [0, 33, 0], legs };
      return [
        { ...sit, ms: 1200, hold: 450, arms: { from: [15, -22, 1], way: [-0.6, -0.3, 1] } },
        {
          ...sit,
          r: [30],
          c: [6, 0, 0],
          hd: [-14, 0, 0],
          ms: 1300,
          hold: 1700,
          arms: { from: [20, -10, 0], way: [-0.6, -0.5, 1] },
        },
      ];
    })(),
  },
  butterfly: {
    who: "mint",
    cam: [66, 15],
    says: ["Soles together, sit tall", "Let your knees drop"],
    arrow: "R-knee",
    poses: (() => {
      const foot = (/** @type {number[]} */ way) => ({ at: [23, 5, 4.9], way, end: [0.85, 0.1, -0.12] });
      const hold = { at: [21, 14.5, 5.5], way: [-0.3, 0.4, 1], end: [0.6, -0.7, -0.4], grip: 1 };
      return [
        {
          p: [0, 7.6, 0],
          r: [5],
          c: [3, 0, 0],
          ms: 1200,
          hold: 450,
          arms: { ...hold, way: [-0.8, 0.9, 1] },
          legs: foot([0.1, 0.8, 1]),
        },
        {
          p: [0, 7.6, 0],
          r: [12],
          c: [8, 0, 0],
          hd: [-8, 0, 0],
          ms: 1400,
          hold: 1700,
          arms: hold,
          legs: foot([0.2, 0.34, 1]),
        },
      ];
    })(),
  },
  figureFour: {
    who: "axolotl",
    cam: [-20, 20],
    says: ["Ankle on your other knee", "Pull your leg toward you"],
    arrow: "L-knee",
    poses: (() => {
      const cross = (/** @type {number[]} */ from) => ({ from, way: [0.35, 0.1, 1], end: [0.5, -0.1, -1] });
      return [
        {
          ...BACK,
          ms: 1200,
          hold: 500,
          arms: [{ at: [-12.5, 24, 14.5], way: [-0.4, -0.6, 1], end: [0.25, 0.95, 0.1] }, {
            at: [-11, 17, 14.5],
            way: [-0.3, 0.2, 1],
            end: [0.9, 0.1, -0.4],
          }],
          legs: [cross([22.3, 1, -14.4]), BENT],
        },
        {
          ...BACK,
          c: [6, 0, 0],
          hd: [8, 0, 0],
          ms: 1300,
          hold: 1700,
          arms: [{ at: [-20.5, 31, 16], way: [-0.4, -0.3, 1], end: [0.95, -0.05, 0.05] }, {
            at: [-4, 22, 14.5],
            way: [-0.3, 0, 1],
            end: [0.9, 0.1, -0.4],
          }],
          legs: [cross([16, 20, -14.4]), { from: [23, -10, 0], way: [0.3, 1, 0], flex: 70 }],
        },
      ];
    })(),
  },
  threadNeedle: {
    who: "sky",
    cam: [20, 16],
    says: ["Hands and knees", "Slide one arm under you"],
    arrow: "L",
    poses: [
      { ...FOURS, ms: 1200, hold: 450 },
      {
        ...FOURS,
        p: [-25, 28.4, 0],
        r: [104],
        c: [18, 0, 46],
        hd: [4, 0, 8],
        ms: 1400,
        hold: 1700,
        arms: [{ at: [17, 2.2, 21], end: [1, 0, 0.1], way: [-0.4, 1, 0.8] }, {
          at: [-3.6, 3.2, -28],
          end: [0.1, 0, -1],
          way: [0.6, 0.2, 0],
        }],
      },
    ],
  },
  catCow: {
    who: "sealion",
    cam: [16, 10],
    says: ["Round your back up", "Let your belly sink"],
    arrow: "chest",
    poses: [
      { ...FOURS, r: [66], c: [34, 0, 0], arch: 7.5, hd: [30, 0, 0], ms: 1500, hold: 700 },
      { ...FOURS, r: [92], c: [-16, 0, 0], arch: -3.4, hd: [-30, 0, 0], ms: 1500, hold: 700 },
    ],
  },
  sphinx: {
    who: "otter",
    cam: [24, 13],
    says: ["Elbows under your shoulders", "Lift your chest"],
    arrow: "chest",
    poses: [
      {
        ...PRONE,
        legs: { at: [-52, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.2, 0] },
        ms: 1300,
        hold: 500,
        c: [-10, 0, 0],
        arms: { at: [44, 2.6, 11], way: [-0.8, -0.4, 0.8], end: [1, 0, 0] },
      },
      {
        ...PRONE,
        legs: { at: [-52, 4.4, 6], end: [-0.93, -0.36, 0], way: [1, -0.2, 0] },
        r: [82],
        c: [-40, 0, 0],
        hd: [-4, 0, 0],
        ms: 1300,
        hold: 1700,
        arms: { at: [35, 2.6, 11], way: [-0.8, -0.8, 0.4], end: [1, 0, 0] },
      },
    ],
  },
  lyingTwist: {
    who: "umber",
    cam: [40, 30],
    says: ["Arms wide, knees bent", "Drop your knees to one side"],
    still: [0, 1],
    cue: [0, 1, 0, 1],
    arrow: "L-knee",
    poses: (() => {
      const wide = { at: [-28, 2.8, 41], way: [0, 1, 0.1], end: [0.1, 0, 1] };
      const up = { ...BACK, ms: 1300, hold: 300, arms: wide };
      const drop = {
        ...BACK,
        p: [0, 12, 0],
        r: [-90, 0, 0, 84],
        c: [0, 0, -74],
        hd: [4, 0, -34],
        ms: 1500,
        hold: 1700,
        arms: wide,
        legs: { from: [22, -21, 0], way: [1, 1, 0], flex: 70 },
      };
      return [up, drop, { ...up }, mirror(drop)];
    })(),
  },
  hamStrap: {
    who: "narwhal",
    cam: [20, 13],
    says: ["Towel around your foot", "Straighten your leg up"],
    arrow: "R-foot",
    strap: [["R", "R-sole", "L"]],
    sag: [0, 0, 1],
    poses: (() => {
      const hands = (/** @type {number} */ f, /** @type {number} */ u) =>
        [4, -11].map((side) => ({ from: [f, u, side], way: [-0.8, -0.2, 1], end: [0.6, -0.5, 0], grip: 1 }));
      return [
        {
          ...BACK,
          ms: 1200,
          hold: 450,
          arms: hands(19, -17),
          legs: [{ from: [31, -13, -1], way: [0.5, 1, 0], end: [0.9, 0.4, 0] }, BENT],
        },
        {
          ...BACK,
          ms: 1300,
          hold: 1700,
          arms: hands(24, -12),
          legs: [{ from: [47, -10, -1], way: [0.2, 1, 0], end: [0.1, 1, 0] }, BENT],
        },
      ];
    })(),
  },
  latReach: {
    who: "rose",
    cam: [20, 11],
    says: ["Hands on the chair", "Let your chest sink"],
    arrow: "chest",
    chair: [35, 1, 26],
    poses: (() => {
      const hands = { at: [37, 28.4, 13], end: [1, 0, 0], way: [0, -0.2, 1] };
      return [
        { ...FOURS, p: [-20, 28.8, 0], r: [70], c: [4, 0, 0], hd: [-6, 0, 0], ms: 1300, hold: 500, arms: hands },
        {
          ...FOURS,
          p: [-21.4, 28.5, 0],
          r: [90],
          c: [6, 0, 0],
          hd: [2, 0, 0],
          ms: 1400,
          hold: 1700,
          arms: hands,
        },
      ];
    })(),
  },
  frog: {
    who: "mint",
    cam: [100, 30],
    says: ["Knees wide, feet out", "Rock your hips back"],
    arrow: "hips",
    poses: (() => {
      const legs = { at: [-41, 4.6, 27], way: [1, -0.4, 0.9], end: [-0.3, -0.2, 1] };
      const arms = { ...PALMS, at: [12, 2.2, 10] };
      return [
        { ...FOURS, p: [-18, 24, 0], r: [82], ms: 1500, hold: 450, arms, legs },
        { ...FOURS, p: [-31, 20, 0], r: [82], hd: [-18, 0, 0], ms: 1500, hold: 900, arms, legs },
      ];
    })(),
  },
  happyBaby: {
    who: "axolotl",
    cam: [62, 38],
    says: ["Knees toward your armpits", "Hold your feet and pull"],
    arrow: "R-knee",
    still: [0, 1],
    cue: [0, 1, 1, 1],
    poses: (() => {
      const pose = (/** @type {number} */ f, /** @type {number} */ out, tip = 0) => ({
        ...BACK,
        p: [0, 8.4, 0],
        r: [-90, 0, 0, tip],
        ms: 900,
        hold: 500,
        legs: { from: [f, 13, out], way: [-0.6, 1, 1], end: [0.25, 1, 0.1] },
        arms: { from: [f - 3, -10, out + 1], way: [-0.2, 0.6, 1], end: [0.8, 0, -0.5], grip: 1 },
      });
      return [
        {
          ...BACK,
          ms: 1300,
          hold: 450,
          legs: { from: [21, 9, 12], way: [0.2, 1, 0.9], flex: 60 },
          arms: { from: [22, -13, 15], way: [-0.2, 0.4, 1], end: [0.6, -0.4, -0.6] },
        },
        { ...pose(27, 18.6), ms: 1300, hold: 900 },
        pose(27, 18.6, 9),
        pose(27, 18.6, -9),
      ];
    })(),
  },
  legsUp: {
    who: "narwhal",
    cam: [5, 12],
    says: ["Knees bent by the wall", "Rest your legs up it"],
    arrow: "R-foot",
    wall: 12.5,
    poses: (() => {
      const arms = { from: [-3.4, -22, 24], way: [0, 0.1, 1], end: [0.3, -0.7, 0.7] };
      return [
        { ...BACK, ms: 1500, hold: 500, arms, legs: { from: [30, -8.6, 1], way: [0.6, 1, 0.1], end: [1, -0.1, 0] } },
        {
          ...BACK,
          ms: 1600,
          hold: 2600,
          arms,
          legs: { from: [47.8, -8.6, 1.5], way: [0, 1, 0.2], end: [0.7, 0.8, 0.2] },
        },
      ];
    })(),
  },
  child: {
    who: "deep",
    cam: [30, 16],
    says: ["Hands and knees", "Sit back and reach", "Walk your hands to each side"],
    arrow: ["", "hips", "R"],
    still: [0, 1, 2],
    cue: [0, 1, 2, 2],
    poses: (() => {
      const reach = (/** @type {number} */ z) => ({
        p: [-44, 15, 0],
        r: [88],
        c: [12, 0, -z * 0.7],
        hd: [2, 0, 0],
        ms: 1100,
        hold: 900,
        legs: KNEES,
        bow: z ? undefined : [-2.2, 3.4, 0],
        arms: [{ at: [z ? 9 : 12, 2.4, 18 + z], way: [-0.4, -0.4, 1], end: [1, 0, 0], hop: z ? 2 : 0 }, {
          at: [z ? 9 : 12, 2.4, -18 + z],
          way: [-0.4, -0.4, -1],
          end: [1, 0, 0],
          hop: z ? 2 : 0,
        }].map((a, i) => i ? { ...a, at: [a.at[0], a.at[1], -a.at[2]], way: [-0.4, -0.4, 1] } : a),
      });
      return [{ ...FOURS, ms: 1100, hold: 350, bow: [-2.2, 3.4, 0] }, reach(0), reach(-10), reach(10)];
    })(),
  },
  // ---- Mobility: moving the whole time ----
  armCircles: {
    who: "shark",
    socks: "aro",
    cam: [34, 8],
    says: ["Reach forward and up", "Circle back and down"],
    still: [1, 3],
    cue: [0, 0, 1, 1],
    arrow: "R",
    since: [0, 2],
    poses: [
      { ...STAND, ms: 520, arms: { from: [4, -32, 5], way: [-1, 0, 0.5] } },
      { ...STAND, c: [1, 0, 0], ms: 520, arms: { from: [32, 1, 2], way: [0, -1, 0.4] } },
      { ...STAND, c: [-3, 0, 0], hd: [-3, 0, 0], ms: 520, arms: { from: [1, 32.2, 5], way: [0.4, 0, 1] } },
      { ...STAND, c: [-5, 0, 0], ms: 520, arms: { from: [-12, 2, 29.6], way: [-0.6, -1, 0.2] } },
    ],
  },
  twists: {
    who: "otter",
    cam: [74, 8],
    says: ["Feet wide, arms loose", "Turn side to side"],
    still: [0, 1],
    cue: [0, 1, 0, 1],
    arrow: "R",
    poses: (() => {
      const legs = [{ on: [0, 14], yaw: 14 }, { on: [0, 14], yaw: 10, lift: 22 }];
      const turn = {
        p: [0, 50.6, 2.4],
        r: [2, 0, 20],
        c: [2, 0, 40],
        hd: [0, 0, 8],
        ms: 760,
        hold: 90,
        arms: [{ from: [-13, -20, 18], way: [-0.6, -0.6, 1] }, {
          from: [22, -14, -12],
          way: [-0.2, -1, 0.7],
          end: [0.6, -0.2, -1],
        }],
        legs,
      };
      const mid = {
        p: [0, 50.2, 0],
        r: [2],
        ms: 760,
        arms: { from: [15, -16, 18], way: [-0.6, -0.8, 0.8] },
        legs: { on: [0, 14], yaw: 12 },
      };
      return [mid, turn, { ...mid }, mirror(turn)];
    })(),
  },
  rollDown: {
    who: "honey",
    cam: [22, 9],
    says: ["Reach up tall", "Fold down and hang", "Roll up slowly"],
    still: [0, 1, 2],
    arrow: ["", "head", "head"],
    poses: [
      { ...STAND, c: [-4, 0, 0], hd: [-6, 0, 0], ms: 900, hold: 500, arms: { from: [1, 32.2, 4], way: [0.4, 0, 1] } },
      {
        p: [-10.5, 49.2, 0],
        r: [88],
        c: [42, 0, 0],
        arch: 3,
        hd: [22, 0, 0],
        ms: 1500,
        hold: 1300,
        arms: { from: [21, 23.5, 0], way: [-0.2, -0.4, 1] },
        legs: { on: [0, 6.5] },
      },
      {
        p: [-5, 51, 0],
        r: [40],
        c: [42, 0, 0],
        arch: 4,
        hd: [34, 0, 0],
        ms: 1300,
        arms: { from: [31, -5, 1], way: [-0.4, -0.6, 0.8] },
        legs: { on: [0, 6.5] },
      },
    ],
  },
  legSwing: {
    who: "sky",
    cam: [160, 8],
    says: ["Hand on the wall, swing forward", "Let it swing back"],
    arrow: "L-foot",
    side: 25,
    poses: (() => {
      const hand = { at: [17, 70, 21.6], way: [-0.6, -0.8, 0.3], end: [0.3, 1, 0], palm: [0, 0, 1] },
        stand = { on: [0, 7], yaw: 4 };
      const pose = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ lean) => ({
        p: [0, 53, 3],
        r: [-lean * 0.7],
        c: [lean * 1.1, 0, 0],
        ms: 640,
        hold: 40,
        arms: [hand, HIPS],
        legs: [stand, { from: [x, y, 0.6], way: [1, -0.1, 0.1], flex: 72 }],
      });
      return [pose(30, -35, 7), pose(-23, -39, -9)];
    })(),
  },
  hipCircle: {
    who: "mint",
    cam: [38, 16],
    says: ["Lift your knee out to the side", "Circle it back and down"],
    still: [2, 3],
    cue: [0, 0, 0, 1],
    since: [0, 2],
    arrow: "R-knee",
    poses: [
      { ...FOURS, ms: 620, hold: 260 },
      { ...FOURS, p: [-22, 28.8, -1.6], ms: 620, legs: [{ at: [-26, 13, 21], way: [0.4, 0.9, 0.7] }, KNEES] },
      { ...FOURS, p: [-22, 29, -2.6], c: [0, 0, 4], ms: 620, legs: [{ at: [-43, 25, 27], way: [0.1, 0.5, 1] }, KNEES] },
      {
        ...FOURS,
        p: [-22, 29, -1.8],
        c: [-4, 0, 0],
        ms: 620,
        legs: [{ at: [-61, 33, 13], way: [1, -0.3, 0.3], flex: 60 }, KNEES],
      },
    ],
  },
  lungeReach: {
    who: "umber",
    cam: [22, 12],
    says: ["Long lunge, hands inside your foot", "Reach that arm to the ceiling"],
    arrow: "R",
    poses: (() => {
      const legs = [{ on: [9, 25], yaw: 12, way: [-0.6, 0.8, 0.7] }, {
        on: [-67, 6],
        yaw: 0,
        lift: 60,
        way: [1, 0, 0.05],
      }];
      const base = { p: [-14, 22, 0], r: [62], hd: [-16, 0, 0], legs };
      const down = { ...PALMS, at: [19, 2.2, 11] };
      return [
        { ...base, ms: 1000, hold: 450, arms: [{ ...down, at: [22, 2.2, 5], way: [-0.4, -1, 0] }, down] },
        {
          ...base,
          c: [-10, 0, 50],
          hd: [-4, 0, 34],
          ms: 1200,
          hold: 900,
          arms: [{ from: [-20.8, 0, 24.8], way: [0, -1, 0] }, down],
        },
      ];
    })(),
  },
  ankleRock: {
    who: "axolotl",
    socks: "agender",
    cam: [4, 9],
    says: ["Toes a few inches from the wall", "Knee to the wall, heel down"],
    arrow: "R-knee",
    wall: 37,
    poses: (() => {
      const hands = { at: [34, 52, 11], way: [-0.2, -1, 0.5], end: [0.1, 1, 0], palm: [1, 0, 0] };
      return [
        { ...HALFKNEEL, ms: 900, hold: 300, arms: hands },
        { ...HALFKNEEL, p: [7.6, 26.4, 0], ms: 900, hold: 550, arms: { ...hands, way: [-0.6, -1, 0.6] } },
      ];
    })(),
  },
  ankleCircles: {
    who: "narwhal",
    cam: [40, 10],
    says: ["Lift one foot", "Circle it slowly, both ways"],
    still: [0, 2],
    cue: [0, 0, 1, 1],
    chair: [-25, -1, 26],
    poses: (() => {
      const pose = (/** @type {number[]} */ end) => ({
        p: [0, 33, 0],
        ms: 560,
        arms: { at: [-6, 27.6, 14.6], way: [-1, 0, 0.6], end: [0.8, -0.5, 0.2] },
        legs: [{ at: [41, 17, 9], way: [0.3, 1, 0], end }, { on: [21, 7], yaw: 8, way: [1, 0.4, 0] }],
      });
      return [pose([0.3, 0.95, 0]), pose([0.62, 0.34, 0.72]), pose([0.94, -0.34, 0]), pose([0.62, 0.34, -0.72])];
    })(),
  },
  pedalDog: {
    who: "rose",
    cam: [22, 10],
    says: ["Hips high, one heel down", "Bend that knee, press the other heel"],
    arrow: "R-knee",
    poses: (() => {
      const pose = {
        p: [-8, 50, 0],
        r: [139],
        hd: [4, 0, 0],
        ms: 620,
        hold: 480,
        arms: { at: [28.8, 2.2, 13], end: [1, 0, 0.05], way: [-0.7, -0.4, 0.8] },
        legs: [{ on: [-27, 6], yaw: 0 }, { on: [-27, 6], yaw: 0, lift: 42 }],
      };
      return [pose, mirror(pose)];
    })(),
  },
  passOver: {
    who: "deep",
    progress: true,
    cam: [54, 8],
    says: ["Hold a towel, hands wide", "Lift it over your head", "Down behind you"],
    still: [0, 1, 2],
    cue: [0, 1, 2, 1],
    arrow: ["", "R", "R"],
    strap: [["R", "L"]],
    sag: [1, 0, 0],
    poses: [
      { ...STAND, ms: 1100, hold: 350, arms: { from: [15, -23, 17], way: [-0.6, 0, 1], grip: 1 } },
      { ...STAND, c: [-3, 0, 0], ms: 1100, hold: 120, arms: { from: [2, 29.6, 12.6], way: [0.2, 0, 1], grip: 1 } },
      {
        ...STAND,
        c: [2, 0, 0],
        hd: [2, 0, 0],
        ms: 1200,
        hold: 350,
        arms: { from: [-19, -19, 17.6], way: [-0.3, 0, 1], grip: 1 },
      },
      { ...STAND, c: [-3, 0, 0], ms: 1200, hold: 120, arms: { from: [2, 29.6, 12.6], way: [0.2, 0, 1], grip: 1 } },
    ],
  },
  foursTurn: {
    who: "sealion",
    cam: [30, 14],
    says: ["Hand behind your head, elbow down", "Point that elbow at the ceiling"],
    arrow: "R-elbow",
    poses: (() => {
      const flat = { ...PALMS, at: [4, 2.2, 10] };
      const hand = (/** @type {number[]} */ way) => ({ from: [-9.5, 14.5, -5], way, end: [-0.1, 0.35, -1] });
      return [
        { ...FOURS, c: [2, 0, -28], hd: [-4, 0, -6], ms: 1100, hold: 400, arms: [hand([0.8, 0, 1]), flat] },
        { ...FOURS, c: [-16, 0, 44], hd: [0, 0, 20], ms: 1200, hold: 700, arms: [hand([-0.5, 0, 1]), flat] },
      ];
    })(),
  },
  // ---- More stretches to hold ----
  chinTuck: {
    who: "sky",
    cam: [18, 6],
    near: 44,
    says: ["Look straight ahead", "Slide your head straight back"],
    arrow: "head",
    poses: [
      { ...STAND, c: [3, 0, 0], hd: [-3, 0, 0, 5], ms: 900, hold: 500 },
      { ...STAND, c: [-2, 0, 0], hd: [5, 0, 0, -3.4], ms: 900, hold: 1500 },
    ],
  },
  streamline: {
    who: "shark",
    cam: [72, 7],
    says: ["Hands stacked over your head", "Reach tall, arms by your ears"],
    arrow: "R",
    poses: (() => {
      const arm = (/** @type {number} */ y) =>
        [0, 1].map((i) => ({ from: [i ? -10.4 : -7.2, y, -9], way: [-0.6, 0, 1], end: [-0.1, 1, -0.1] }));
      return [
        { ...STAND, ms: 1200, hold: 450, hd: [8, 0, 0, 4], arms: arm(23) },
        {
          ...STAND,
          p: [0.6, 55.4, 0],
          c: [-1, 0, 0],
          hd: [12, 0, 0, 5],
          ms: 1200,
          hold: 1700,
          arms: arm(28),
          legs: { on: [0, 6], lift: 26 },
          sh: [0, 1.6],
        },
      ];
    })(),
  },
  deepSquat: {
    who: "honey",
    cam: [48, 10],
    says: ["Feet wide, toes out", "Sit low, elbows press your knees"],
    arrow: "hips",
    poses: (() => {
      const legs = { on: [0, 14], yaw: 28, way: [1, 0, 0.75] };
      return [
        {
          ...STAND,
          p: [0, 51.4, 0],
          ms: 1300,
          hold: 400,
          arms: { from: [14, -3.4, -8.2], way: [0, -0.8, 1.2], end: [0.3, 1, -0.1] },
          legs,
        },
        {
          p: [-11, 17.6, 0],
          r: [30],
          hd: [-20, 0, 0],
          ms: 1500,
          hold: 1900,
          arms: { from: [14, -3.4, -8.2], way: [0, -0.8, 1.2], end: [0.3, 1, -0.1] },
          legs,
        },
      ];
    })(),
  },
  pigeon: {
    who: "otter",
    cam: [50, 18],
    says: ["Hands and knees", "One shin in front, sit tall"],
    arrow: "hips",
    still: [0, 2],
    cue: [0, 1, 1, 0],
    poses: (() => {
      const legs = [{ at: [-6, 4.8, -9], way: [0.6, 1, 1], end: [0.35, -0.1, -1] }, {
        at: [-76, 4.4, 6],
        way: [1, -0.1, 0.05],
        end: [-0.93, -0.36, 0],
      }];
      const arms = { ...PALMS, at: [9, 2.4, 13] };
      // The knee comes through under the chest, and the other leg slides back.
      const step = {
        p: [-25, 24, 0],
        r: [68],
        c: [-2, 0, 0],
        hd: [-16, 0, 0],
        ms: 900,
        arms,
        legs: [{ at: [-19, 8, -3], way: [1, 0.5, 0.8], end: [0, -0.2, -1] }, { ...legs[1], at: [-62, 4.4, 6] }],
      };
      return [
        { ...FOURS, ms: 900, hold: 350, arms },
        step,
        {
          p: [-29, 12.4, 0],
          r: [50],
          c: [-6, 0, 0],
          hd: [-20, 0, 0],
          ms: 1000,
          hold: 1900,
          arms,
          legs,
        },
        { ...step },
      ];
    })(),
  },
  straddle: {
    who: "umber",
    cam: [62, 18],
    says: ["Legs wide, toes up", "Walk your hands forward"],
    arrow: "chest",
    poses: (() => {
      const legs = { at: [33, 4.8, 40], way: [0.2, 1, 0.1], end: [0.12, 1, 0.1] };
      return [
        { p: [0, 7.6, 0], r: [2], ms: 1300, hold: 450, arms: { from: [17, -24, 0], way: [-0.6, -0.3, 1] }, legs },
        {
          p: [0, 7.8, 0],
          r: [36],
          c: [8, 0, 0],
          hd: [-14, 0, 0],
          ms: 1400,
          hold: 1800,
          arms: { at: [36, 2.4, 11], way: [-0.5, -0.3, 1], end: [1, 0, 0] },
          legs,
        },
      ];
    })(),
  },
  heelSit: {
    who: "mint",
    cam: [20, 10],
    says: ["Kneel, tops of your feet down", "Sit back on your heels"],
    arrow: "hips",
    poses: [
      { ...KNEEL, ms: 1200, hold: 450, arms: HANG },
      {
        ...KNEEL,
        p: [-20, 15.6, 0],
        r: [2],
        ms: 1300,
        hold: 1800,
        arms: { at: [-10, 16.4, 7], way: [-1, 0.1, 0.7], end: [0.86, -0.5, 0], flat: 1 },
        legs: { ...KNEEL.legs, way: [1, 0, 0.05] },
      },
    ],
  },
  chestOpen: {
    who: "narwhal",
    cam: [20, 14],
    says: ["Rolled towel under your upper back", "Reach your arms overhead"],
    arrow: "R",
    log: [-22, 3.4],
    poses: [
      {
        ...BACK,
        r: [-70],
        c: [-21, 0, 0],
        hd: [2, 0, 0],
        ms: 1300,
        hold: 500,
        arms: { from: [31.5, 3, -4], way: [0, -0.4, 1] },
      },
      {
        ...BACK,
        r: [-70],
        c: [-25, 0, 0],
        hd: [2, 0, 0],
        ms: 1500,
        hold: 1900,
        arms: { at: [-57, 2.4, 15], way: [0.5, 0, 1] },
      },
    ],
  },
  puppy: {
    who: "deep",
    socks: "bear",
    cam: [24, 13],
    says: ["Hands and knees", "Walk your hands out, chest down"],
    arrow: "chest",
    poses: [
      { ...FOURS, ms: 1200, hold: 400 },
      {
        ...FOURS,
        p: [-20, 28.4, 0],
        r: [113],
        c: [4, 0, 0],
        hd: [-4, 0, 0],
        ms: 1500,
        hold: 1900,
        arms: { at: [32.6, 2.4, 13], way: [-0.6, 0, 1], end: [1, 0, 0] },
      },
    ],
  },
  "pullApart-body": {
    who: "narwhal",
    cam: [60, 9],
    says: ["Arms out in front", "Open wide and squeeze"],
    arrow: "R",
    poses: [
      { ...STAND, ms: 1200, hold: 300, arms: { from: [32, 0, -4], way: [0, -1, 0.4] } },
      { ...STAND, c: [-6, 0, 0], ms: 900, hold: 1300, arms: { from: [-2, 1, 32], way: [-0.2, -1, 0] } },
    ],
  },
  "press-body": {
    who: "rose",
    cam: [16, 10],
    says: ["Hips high, arms straight", "Lower the top of your head"],
    arrow: "head",
    poses: (() => {
      const hands = { at: [26, 2.2, 13], end: [1, 0, -0.1], way: [-0.7, -0.4, 0.8] },
        legs = { on: [-13, 6], lift: 26, yaw: 0 };
      return [
        { p: [-1, 54.4, 0], r: [152], hd: [4, 0, 0], ms: 850, hold: 350, arms: hands, legs },
        { p: [11, 52.6, 0], r: [168], hd: [-6, 0, 0], ms: 1200, hold: 250, arms: hands, legs: { ...legs, lift: 34 } },
      ];
    })(),
  },
  "row-body": {
    who: "shark",
    cam: [-26, 9],
    says: ["Lean back, arm straight", "Pull your chest in"],
    arrow: "chest",
    door: [20.2, 8.2, 2.6],
    poses: [
      {
        p: [-8.8, 51.2, 0],
        r: [-16.5],
        hd: [10, 0, 0],
        ms: 1500,
        hold: 300,
        arms: [{ at: [17.5, 67, 10.6], way: [-0.2, -1, 0.4], end: [1, 0, 0], grip: 1 }, HIPS],
        legs: { on: [7, 6], yaw: 4 },
      },
      {
        p: [1, 52.6, 0],
        r: [-4],
        c: [-3, 0, 6],
        ms: 850,
        hold: 500,
        arms: [{ at: [17.5, 67, 10.6], way: [-1, -0.8, 0.4], end: [1, 0, 0], grip: 1 }, HIPS],
        legs: { on: [7, 6], yaw: 4 },
      },
    ],
  },
  "rotation-body": {
    who: "axolotl",
    cam: [122, 10],
    says: ["Back of your hand on the wall", "Press and hold"],
    side: 27,
    still: [0, 1],
    poses: [
      { ...STAND, ms: 500, hold: 700, arms: [{ from: [10, -17.4, 11], way: [-0.5, -1, 0.1] }, HIPS] },
      {
        ...STAND,
        c: [0, 0, 5],
        r: [0, 1.6, 0],
        ms: 500,
        hold: 1700,
        push: [11, 62, 27],
        arms: [{ from: [9.6, -17.4, 12.4], way: [-0.5, -1, 0.1], grip: 1 }, HIPS],
      },
    ],
  },
  "pullApart-dumbbells": {
    who: "rose",
    cam: [52, 10],
    says: ["Lean forward, arms hanging", "Lift out to the sides"],
    arrow: "R",
    bells: ["R", "L"],
    grip: [0, 1, 0],
    poses: [
      { ...HINGED, ms: 1500, hold: 300, arms: hanging(62, 9) },
      { ...HINGED, c: [-4, 0, 0], ms: 900, hold: 450, arms: { from: [5, 2, 31], way: [-1, -0.3, 0.2], grip: 1 } },
    ],
  },
  "squat-dumbbells": {
    who: "sealion",
    cam: [40, 10],
    says: ["Weight at your chest", "Sit back, heels down"],
    arrow: "hips",
    bells: ["both"],
    grip: [0, 1, 0],
    poses: [
      { ...STAND, ms: 850, hold: 400, arms: GOBLET, legs: { ...SQUAT[0], on: [0, 11], yaw: 24, way: [1, 0, 0.55] } },
      {
        p: [-14, 28.6, 0],
        r: [30],
        hd: [-22, 0, 0],
        ms: 1250,
        hold: 300,
        arms: { ...GOBLET, from: [15, 2, -6.4], way: [0.1, -1, 0.15] },
        legs: { ...SQUAT[0], on: [0, 11], yaw: 24, way: [1, 0, 0.55] },
      },
    ],
  },
  "splitSquat-dumbbells": {
    who: "narwhal",
    cam: [28, 9],
    says: ["Long step, arms by your sides", "Lower straight down"],
    arrow: "hips",
    bells: ["R", "L"],
    grip: [1, 0, 0],
    poses: SPLIT.map((k) => ({ ...k, arms: { ...HANG, from: [1, -32, 4], grip: 1 } })),
  },
  "lateralLunge-dumbbells": {
    who: "axolotl",
    cam: [74, 10],
    says: ["Weight at your chest", "Sit back to one side"],
    arrow: "hips",
    bells: ["both"],
    grip: [0, 1, 0],
    poses: [goblet(LUNGER), goblet({ ...LUNGE, r: [28, 4, 0] })],
  },
  "hinge-dumbbells": {
    who: "shark",
    socks: "aro",
    cam: [24, 9],
    says: ["Balance on one leg", "Hips back, back flat"],
    arrow: "R-foot",
    bells: ["R"],
    grip: [1, 0, 0],
    poses: HINGE.map((k, i) => ({
      ...mirror(k),
      arms: i ? [hanging(76, 6), { ...HIPS }] : [{ ...HANG, from: [2, -31.6, 6.5], grip: 1 }, HIPS],
    })),
  },
  "bridge-dumbbells": {
    who: "umber",
    cam: [24, 14],
    says: ["Weight on your hips", "Lift your hips"],
    arrow: "hips",
    bells: ["both"],
    grip: [0, 0, 1, 1],
    poses: [
      {
        ...BACK,
        ms: 1100,
        hold: 350,
        arms: { at: [-5, 22, 7.6], way: [-1, -0.2, 0.8], end: [0.6, 0, -0.8], grip: 1 },
      },
      {
        ...BRIDGE,
        ms: 800,
        hold: 900,
        arms: { at: [-3, 34.6, 7.6], way: [-1, -0.2, 0.8], end: [0.6, 0, -0.8], grip: 1 },
      },
    ],
  },
  "pushUp-dumbbells": {
    who: "deep",
    cam: [28, 15],
    says: ["Elbows on the floor", "Press straight up"],
    arrow: "R",
    bells: ["R", "L"],
    grip: [0, 0, 1],
    poses: [
      { ...BACK, ms: 1300, hold: 350, arms: { from: [12.6, -8, 13], way: [-1, -0.4, 0.6], grip: 1 } },
      { ...BACK, ms: 850, hold: 400, arms: { from: [32.4, 0, -1], way: [0, -0.6, 1], grip: 1 } },
    ],
  },
  "press-dumbbells": {
    who: "otter",
    cam: [64, 8],
    says: ["At your shoulders", "Press straight up"],
    arrow: "R",
    bells: ["R", "L"],
    grip: [0, 0, 1],
    poses: [
      { ...PRESS[0], arms: { from: [5, 3, 10.5], way: [0.1, -1, 0.3], end: [0, 1, 0], grip: 1 } },
      { ...PRESS[1], bow: [0, 0, 0], arms: { from: [2, 31.6, 5], way: [0.3, 0, 1], end: [0, 1, 0], grip: 1 } },
    ],
  },
  "row-dumbbells": {
    who: "sky",
    cam: [26, 10],
    says: ["Let it hang", "Pull to your hip"],
    arrow: "R",
    chair: [23, 1, 26],
    bells: ["R"],
    grip: [1, 0, 0, 1],
    poses: ROWS,
  },
  "swimPull-dumbbells": {
    who: "mint",
    cam: [28, 10],
    says: ["Lean forward, arms hanging", "Sweep straight arms back"],
    arrow: "R",
    bells: ["R", "L"],
    grip: [1, 0, 0],
    poses: [
      { ...HINGED, ms: 1400, hold: 300, arms: hanging(62, 6) },
      { ...HINGED, ms: 900, hold: 550, arms: { from: [-5, -31, 8], way: [-1, 0, 0.5], grip: 1 } },
    ],
  },
  "chop-dumbbells": {
    who: "sealion",
    cam: [86, 9],
    says: ["Weight by your hip", "Lift it across you"],
    arrow: "R",
    bells: ["both"],
    grip: [0, 0, 1, 1],
    poses: [
      {
        ...HALFKNEEL,
        r: [4, 0, -8],
        c: [16, 0, -30],
        hd: [0, 0, 6],
        ms: 1400,
        hold: 300,
        arms: [{ at: [17, 40, -10.4], way: [-0.2, -1, 0.6], grip: 1 }, {
          at: [15, 40, 18],
          way: [-0.6, -0.4, 0.8],
          grip: 1,
        }],
      },
      {
        ...HALFKNEEL,
        r: [-2, 0, 8],
        c: [-4, 0, 42],
        hd: [-12, 0, -8],
        ms: 850,
        hold: 450,
        arms: [{ at: [10.4, 72, 26], way: [0, -1, 0.6], grip: 1 }, { at: [14, 72, -19.6], way: [0, -1, 0.4], grip: 1 }],
      },
    ],
  },
};
