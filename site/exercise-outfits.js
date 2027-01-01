// @ts-check
// What three of the swimmers on Train at home wear: a headscarf, and two drag queens' wigs, makeup and outfits.
// exercise-players.js puts them on.
import {
  above,
  blend,
  cross,
  curve,
  dot,
  INK,
  minus,
  mix,
  out,
  plus,
  smooth,
  times,
  unit,
} from "./exercise-figure.js?v=__BUILD__";
const { sin, cos, min, max, abs, sqrt, hypot, exp, PI } = Math;

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Frame} Frame */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** @typedef {(s: number, q: number, grow?: number) => V} Skin */
/** Colors for a drag look. under is white below the eyes, and dots are on the cheeks, both for the elf.
 * @typedef {{ lid: string, crease: string, brow: string, lips: string, blush: string, iris: string, nails: string, under?: string,
 *   dots?: string }} Drag */

// ---- The headscarf -------------------------------------------------------------------------------------------------

/** A headscarf: close to the head, with a clean oval around the face, a bun under it, and folds down into the top.
 * @param {Maker} m @param {V} c the middle of the head @param {Frame} o @param {number} R @param {Bones} b @param {string} color */
export function headscarf(m, c, o, R, b, color) {
  const ahead = unit([1, -0.1, 0]), high = unit(cross([0, 0, 1], ahead));
  // The rows run back from the edge of the oval, so the edge is smooth.
  const spot = (/** @type {number} */ r, /** @type {number} */ a) => {
    const turn = a * 2 * PI, x = sin(turn), z = cos(turn);
    const open = 0.86 / hypot(x / (x > 0 ? 0.92 : 1.04), z / 1.02), p = open + (PI - open) * r;
    const v = plus(times(ahead, cos(p)), times(plus(times(high, x), [0, 0, z]), sin(p)));
    const folds = 0.012 * sin(p * 9 + x * 3) * smooth(0, 0.2, r) * smooth(0.3, -0.6, v[1]);
    const k = 1.02 + 0.055 * smooth(0, 0.06, r) + 0.05 * smooth(0.1, -0.8, v[0]) * smooth(-0.9, 0, v[1]) + folds;
    return above(plus(c, times(out(o, v), R * (r === 0 ? 0.97 : k))), 0.3);
  };
  const lift = (/** @type {V} */ q, /** @type {number} */ far) => plus(q, times(unit(minus(q, c)), far));
  m.sheet(spot, 40, 72, color);
  m.tube(
    Array.from({ length: 49 }, (_, n) => ({
      at: lift(spot(0.035, n / 48), 0.1),
      a: 0.5,
      color: blend(color, "#ffffff", 0.3),
    })),
    { sides: 7, line: 0.16 },
  );
  for (const z of [0, 1]) {
    for (
      const [a0, a1, r0, r1] of [[0.6, 0.53, 0.07, 0.62], [0.64, 0.6, 0.1, 0.5], [0.545, 0.475, 0.12, 0.5]]
    ) {
      m.tube(
        [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => {
          const a = a0 + (a1 - a0) * t + 0.012 * sin(t * PI);
          return {
            at: lift(spot(r0 + (r1 - r0) * t, z ? a : 1.5 - a), 0.02),
            a: 0.05 + 0.2 * sin(t * PI),
            color: blend(color, INK, 0.3),
          };
        }),
        { sides: 5, line: 0, fine: 3 },
      );
    }
  }
  const bun = plus(c, out(o, [-R * 0.78, R * 0.34, 0]));
  m.egg(above(bun, R * 0.5), o, [R * 0.5, R * 0.48, R * 0.52], color, undefined, 24);
  // Around the neck and into the top.
  const { f, u, r: side } = b.chest, low = plus(b.neck, plus(times(u, -5.6), times(f, 0.4)));
  const top = plus(c, plus(times(o.u, -R * 0.52), times(o.f, 0.6)));
  m.sheet(
    (t, a) => {
      const turn = -a * 2 * PI, x = cos(turn), y = sin(turn);
      const wide = curve([[0, 9.4], [0.35, 7.4], [0.7, 7.6], [1, 8.6]], t),
        deep = curve([[0, 7.6], [0.35, 6.6], [0.7, 7.2], [1, 8.6]], t);
      const fold = 1 + 0.035 * sin(t * 19 + 2.4 * y + 1.2 * x);
      const way = unit(mix(f, o.f, t)), over = unit(mix(side, o.r, t));
      return above(
        plus(mix(low, top, t), plus(times(way, x * deep * fold), times(over, y * wide * fold))),
        0.3,
      );
    },
    30,
    44,
    color,
  );
}

/** Where the folds are, worked out in the first picture. @type {Record<string, { thin?: Float32Array }>} */
const FOLDS = { set: {}, pigtails: {}, top: {}, belt: {} };

// ---- The wig -------------------------------------------------------------------------------------------------------

/** How each wig is made: the opening for the face, how big the hair is in each direction.
 * @typedef {{ edge: (x: number, z: number) => number, body: (v: V) => number, rows: number, cols: number, dark: string, light?: string, swing: number }} Style */
const nape = (/** @type {number} */ x) => 1.08 + 1.03 * smooth(0.15, 1, -x);
/** @type {Record<string, Style>} */
const STYLES = {
  // Teased up high, for big rolled curls.
  set: {
    edge: (x, z) => x > 0 ? 1 / hypot(x / 1.06, z / 1.04) : nape(x),
    body: (v) => 1.12 + 0.26 * max(0, v[1]) ** 1.3 + 0.16 * abs(v[2]) - 0.08 * smooth(-0.3, -1, v[1]),
    rows: 40,
    cols: 64,
    dark: "#8a4d1f",
    swing: 0.3,
  },
  // Close to the head, with a part, up into two bunches.
  pigtails: {
    edge: (x, z) => 1 / hypot(x / (1.02 + 1.08 * smooth(0, -0.5, x)), z / (1.02 + 0.5 * smooth(0.06, -0.5, x))),
    body: (v) => 1.08 - 0.05 * exp(-((v[2] / 0.07) ** 2)) * smooth(-0.9, 0.3, v[1]) + 0.05 * max(0, v[1]) * abs(v[2]),
    rows: 48,
    cols: 96,
    dark: "#a8742f",
    swing: 0,
  },
};
/** How far out a wig is in each direction. It's worked out once. @type {Record<string, { v: V, far: number }[]>} */
const made = {};
/** @param {string} name */
function wigOf(name) {
  if (made[name]) return made[name];
  const { edge, body, rows, cols } = STYLES[name];
  const ahead = unit([1, 0.04, 0]), high = unit(cross([0, 0, 1], ahead));
  const spots = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j < cols; j++) {
      const r = i / rows, turn = j / cols * 2 * PI, x = sin(turn), z = cos(turn), open = edge(x, z);
      const p = open + (PI - open) * r ** 1.15;
      const v = plus(times(ahead, cos(p)), times(plus(times(high, x), [0, 0, z]), sin(p)));
      spots.push({ v, far: r === 0 ? 0.95 : 0.98 + (body(v) - 0.98) * smooth(-0.03, 0.14, p - open) });
    }
  }
  return made[name] = spots;
}

/** One lock of hair: points it goes through, next to the size of the head, its half width and half thickness, and a shade. With a
 * roll, its end winds up into a curl.
 * @typedef {{ way: number[][], wide: number, thick: number, shade: number, roll?: [number, number],
 *   only?: number }} Lock */
/** The locks of each wig, on one side. They're the same on the other, except for the ones that are only on one. @type {Record<string, Lock[]>} */
const LOCKS = {
  set: [
    // Two big sweeps from a part on one side, over the sweatband.
    {
      way: [[0.74, 0.74, -0.26], [1, 1.02, -0.1], [0.98, 1.12, 0.3], [0.78, 0.92, 0.84], [0.56, 0.44, 1.26]],
      wide: 0.34,
      thick: 0.17,
      shade: 2,
      roll: [0.28, 1],
      only: 1,
    },
    {
      way: [[0.74, 0.74, -0.26], [0.94, 0.98, -0.5], [0.76, 0.84, -0.92], [0.56, 0.42, -1.26]].map((
        [f, u, z],
      ) => [f, u, -z]),
      wide: 0.32,
      thick: 0.17,
      shade: 2,
      roll: [0.28, 1],
      only: -1,
    },
    // The crown, teased up.
    {
      way: [[0.5, 1, -0.26], [0.72, 1.42, -0.1], [0.62, 1.56, 0.4], [0.36, 1.24, 1.06], [0.16, 0.66, 1.48]],
      wide: 0.4,
      thick: 0.2,
      shade: 1,
      roll: [0.32, 1],
      only: 1,
    },
    {
      way: [[0.5, 1, 0.26], [0.68, 1.38, 0.48], [0.5, 1.34, 0.9], [0.28, 0.98, 1.28], [0.16, 0.62, 1.48]],
      wide: 0.38,
      thick: 0.2,
      shade: 1,
      roll: [0.32, 1],
      only: -1,
    },
    {
      way: [[0.12, 1.16, -0.2], [0.2, 1.76, -0.06], [0, 1.76, 0.5], [-0.3, 1.24, 1.12], [-0.4, 0.66, 1.42]],
      wide: 0.44,
      thick: 0.22,
      shade: 2,
      roll: [0.32, 1],
      only: 1,
    },
    {
      way: [[0.12, 1.16, 0.2], [0.16, 1.72, 0.42], [-0.08, 1.58, 0.94], [-0.34, 1.06, 1.26], [-0.42, 0.62, 1.42]],
      wide: 0.42,
      thick: 0.22,
      shade: 2,
      roll: [0.32, 1],
      only: -1,
    },
    {
      way: [[-0.3, 1.14, 0.02], [-0.5, 1.72, 0.24], [-1, 1.38, 0.6], [-1.16, 0.7, 0.8]],
      wide: 0.46,
      thick: 0.22,
      shade: 1,
      roll: [0.32, 1],
    },
    {
      way: [[-0.7, 0.9, 0.02], [-1.16, 1, 0.16], [-1.4, 0.46, 0.3]],
      wide: 0.42,
      thick: 0.22,
      shade: 0,
      roll: [0.3, 1],
    },
    // Rolled curls down to the shoulders.
    {
      way: [[0.5, 0.2, 0.94], [0.56, 0.04, 1.16], [0.46, -0.24, 1.28]],
      wide: 0.3,
      thick: 0.18,
      shade: 1,
      roll: [0.29, 1],
    },
    {
      way: [[0.24, -0.3, 1], [0.32, -0.58, 1.1], [0.3, -0.84, 1.1]],
      wide: 0.28,
      thick: 0.17,
      shade: 2,
      roll: [0.26, 1],
    },
    {
      way: [[-0.1, 0.3, 1.1], [-0.1, 0, 1.36], [-0.14, -0.3, 1.44]],
      wide: 0.32,
      thick: 0.19,
      shade: 0,
      roll: [0.3, 1],
    },
    {
      way: [[-0.5, 0, 0.9], [-0.6, -0.3, 1.16], [-0.56, -0.66, 1.2]],
      wide: 0.3,
      thick: 0.19,
      shade: 1,
      roll: [0.28, 1],
    },
    {
      way: [[-0.9, 0.4, 0.5], [-1.26, 0.1, 0.6], [-1.3, -0.3, 0.62]],
      wide: 0.34,
      thick: 0.2,
      shade: 2,
      roll: [0.28, 1],
    },
  ],
  pigtails: [
    // One full bunch, two more strands on it, and a loose one in front of each ear.
    {
      way: [
        [-0.3, 1.06, 0.66],
        [-0.46, 1.5, 1],
        [-0.62, 1.56, 1.5],
        [-0.76, 1, 1.9],
        [-0.8, 0.24, 1.94],
        [-0.74, -0.42, 1.76],
        [-0.64, -0.92, 1.8],
        [-0.56, -1.2, 2.1],
      ],
      wide: 0.46,
      thick: 0.33,
      shade: 2,
    },
    {
      way: [
        [-0.18, 1.1, 0.7],
        [-0.24, 1.46, 1.08],
        [-0.38, 1.32, 1.56],
        [-0.5, 0.8, 1.76],
        [-0.52, 0.16, 1.72],
        [-0.46, -0.36, 1.54],
        [-0.36, -0.76, 1.56],
        [-0.28, -0.98, 1.76],
      ],
      wide: 0.26,
      thick: 0.2,
      shade: 1,
    },
    {
      way: [[-0.5, 1, 0.66], [-0.76, 1.34, 1.06], [-0.96, 1.16, 1.5], [-1.08, 0.5, 1.66], [-1.06, -0.2, 1.54], [
        -0.98,
        -0.76,
        1.58,
      ], [-0.9, -1.1, 1.84]],
      wide: 0.3,
      thick: 0.24,
      shade: 0,
    },
    {
      way: [[0.62, 0.52, 0.8], [0.6, 0.26, 0.98], [0.56, -0.12, 1.02], [0.52, -0.46, 0.94], [0.58, -0.7, 0.98]],
      wide: 0.13,
      thick: 0.08,
      shade: 2,
    },
  ],
};
/** More points between these, on a smooth curve through them. @param {V[]} list @param {number} many @returns {V[]} */
function smoother(list, many) {
  /** @type {V[]} */ const out = [];
  for (let i = 0; i < list.length - 1; i++) {
    const [p, q, s, t] = [list[max(0, i - 1)], list[i], list[i + 1], list[min(list.length - 1, i + 2)]];
    for (let j = 0; j < many; j++) {
      const x = j / many, a = x * x, b = a * x;
      out.push(
        /** @type {V} */ ([0, 1, 2].map((d) =>
          0.5 *
          (2 * q[d] + (s[d] - p[d]) * x + (2 * p[d] - 5 * q[d] + 4 * s[d] - t[d]) * a +
            (3 * q[d] - p[d] - 3 * s[d] + t[d]) * b)
        )),
      );
    }
  }
  return [...out, list[list.length - 1]];
}
/** A wig, out to the sides and down to the shoulders. @param {Maker} m @param {V} c @param {Frame} o @param {number} R
 * @param {string} color @param {V} sway @param {string} name @param {(p: V, r: number) => V} past moves a point out of an arm
 * @param {(side: number) => number} raised how far up the arm on that side is, from 0 to 1 */
export function wig(m, c, o, R, color, sway, name, past, raised) {
  const { rows, cols, dark, light = "#fff6d2", swing } = STYLES[name], spots = wigOf(name);
  const at = (/** @type {number} */ r, /** @type {number} */ a) =>
    spots[Math.round(r * rows) * cols + Math.round(a * cols) % cols];
  m.sheet(
    (r, a) => {
      const { v, far } = at(r, a);
      return above(plus(plus(c, times(out(o, v), R * far)), times(sway, swing * max(0, -v[1]) * r)), 0.3);
    },
    rows,
    cols,
    blend(color, dark, name === "pigtails" ? 0.1 : 0.34),
    { folds: 9, line: 1.15, once: FOLDS[name], print: { kind: "hair", round: 20, long: 3 } },
  );
  for (const { path, faces, wide, thick, shade, roll, rolled } of strandsOf(name)) {
    const fill = blend(color, shade === 2 ? light : dark, [0.2, 0.06, 0.26][shade]), last = path.length - 1;
    // A curl swings as one piece, so it never unrolls.
    const set = path.map((p, i) =>
      above(
        plus(
          plus(c, times(out(o, p), R)),
          times(sway, 0.55 * min(1, i / rolled) * max(0, 0.7 - path[min(i, rolled)][1])),
        ),
        0.4,
      )
    );
    if (roll) {
      // With an arm up, the curls on that shoulder fall behind it, and the hair above them follows.
      const [f, u, r] = path[rolled], low = smooth(-0.35, -0.6, u) * R, t = low && raised(r);
      if (t) {
        const move = plus(times(o.f, t * (-0.4 * f - 0.63) * low), times(o.u, (0.1 * t + 0.3 * sin(t * PI)) * low));
        set.forEach((p, i) => set[i] = plus(p, times(move, smooth(0, rolled, i))));
      }
    } else set.forEach((p, i) => set[i] = i > 9 ? past(p, R * thick) : p);
    m.tube(
      set.map((at, i) => {
        const t = i / last, into = max(0, (i - rolled) / (last - rolled || 1));
        const full = roll
          ? min(1, 0.6 + 4 * i / rolled) * (1 - 0.42 * smooth(rolled - 9, rolled + 2, i)) * (1 - 0.3 * into)
          : min(1, 0.5 + t * 2.4) * (1 - 0.9 * t ** 3.4);
        return {
          at,
          a: R * thick * (roll ? 1 - 0.25 * into : full ** 0.6),
          b: R * wide * full,
          n: out(o, faces[i]),
          color: fill,
          bare: into > 0.5,
        };
      }),
      {
        sides: 16,
        ref: out(o, faces[0]),
        line: 0.62,
        print: { kind: "hair", round: 10, long: 9 },
      },
    );
  }
}

/** The locks of a wig where they lie on the head, on both sides. They're the same in every picture.
 * @typedef {{ path: V[], faces: V[], wide: number, thick: number, shade: number, roll: number, rolled: number }} Strand
 * @type {Map<string, Strand[]>} */
const strands = new Map();
/** @param {keyof typeof LOCKS} name @returns {Strand[]} */
function strandsOf(name) {
  const had = strands.get(name);
  if (had) return had;
  /** @type {Strand[]} */ const list = [];
  for (const { way, wide, thick, shade, roll, only } of LOCKS[name]) {
    for (const z of only ? [only] : [1, -1]) {
      const points = way.map(([f, u, r]) => /** @type {V} */ ([f, u, r * z])), end = points[points.length - 1];
      const path = smoother(points, 7), rolled = path.length - 1;
      // The flat side faces away from the head.
      const faces = path.map((p) => unit([p[0], p[1] * 0.8 + 0.1, p[2]]));
      if (roll) {
        // It winds up around a point beside its end.
        const go = unit(minus(end, path[path.length - 2])), turns = 24;
        let face = unit(plus(unit(end), [0.45, 0, 0]));
        face = unit(minus(face, times(go, dot(face, go))));
        const side = times(cross(face, go), z * roll[1]), hub = plus(end, times(side, roll[0]));
        for (let i = 1; i <= turns; i++) {
          const turn = i / turns * 2.9 * PI, far = roll[0] * (1 - 0.86 * i / turns);
          path.push(
            plus(
              hub,
              plus(plus(times(side, -cos(turn) * far), times(go, sin(turn) * far)), times(face, 0.18 * i / turns)),
            ),
          );
          faces.push(face);
        }
      }
      list.push({ path, faces, wide, thick, shade, roll: roll ? roll[0] : 0, rolled });
    }
  }
  strands.set(name, list);
  return list;
}

/** An elf's long ears, with silver studs. @param {Maker} m @param {V} c @param {Frame} o @param {number} R @param {string} skin
 * @param {string} inner */
export function elfEars(m, c, o, R, skin, inner) {
  const at = (/** @type {number[]} */ v) => plus(c, times(out(o, v), R));
  for (const z of [1, -1]) {
    const ref = unit(out(o, [1, 0.1, z * 0.5]));
    const ear = (/** @type {number[][]} */ list, /** @type {string} */ color, /** @type {number | undefined} */ line) =>
      m.tube(list.map(([f, u, r, a, b]) => ({ at: at([f, u, r * z]), a: a * R, b: b * R, color })), {
        sides: 14,
        fine: 5,
        ref,
        line,
      });
    ear(
      [
        [-0.02, -0.14, 0.88, 0.1, 0.2],
        [-0.06, -0.08, 1.12, 0.1, 0.27],
        [-0.14, 0.08, 1.46, 0.09, 0.24],
        [-0.24, 0.3, 1.86, 0.06, 0.12],
        [-0.3, 0.46, 2.12, 0.03, 0.02],
      ],
      skin,
      undefined,
    );
    ear(
      [
        [0.08, -0.1, 1.04, 0.02, 0.1],
        [0.05, -0.02, 1.26, 0.03, 0.14],
        [-0.03, 0.12, 1.52, 0.03, 0.11],
        [-0.14, 0.28, 1.8, 0.02, 0.03],
      ],
      inner,
      0,
    );
    for (const [f, u, r] of [[-0.06, 0.33, 1.5], [-0.11, 0.36, 1.66]]) {
      m.egg(at([f, u, r * z]), o, [R * 0.07, R * 0.07, R * 0.07], "#e6ebf5", 0.35, 10);
    }
  }
}
/** Fluffy pompoms where the bunches start. @param {Maker} m @param {V} c @param {Frame} o @param {number} R @param {string} color */
export function bobbles(m, c, o, R, color) {
  for (const z of [1, -1]) {
    const at = plus(c, times(out(o, [-0.2, 1.14, z * 0.72]), R));
    m.sheet(
      (r, a) => {
        const p = r * PI, q = -a * 2 * PI, x = sin(p) * cos(q), y = -cos(p), w = sin(p) * sin(q);
        const fluff = sin(9 * x + 2 * w) * sin(9 * y + 1.5 * x) * sin(9 * w + 2 * y);
        return plus(at, times(out(o, [x, y, w]), R * (0.35 + 0.05 * fluff)));
      },
      22,
      34,
      (r, a) => {
        const p = r * PI, q = a * 2 * PI;
        return blend(
          color,
          "#ffffff",
          0.5 + 0.5 * sin(11 * sin(p) * cos(q)) * sin(11 * cos(p)) * sin(11 * sin(p) * sin(q)),
        );
      },
    );
  }
}

// ---- Makeup --------------------------------------------------------------------------------------------------------

/** A face in drag: lids, winged liner, lashes, high brows, blush, a grin and a beauty mark.
 * @param {Maker} m @param {V} c @param {Frame} o @param {number} R @param {Drag} look @param {number} blink @param {string} skin */
export function makeup(m, c, o, R, look, blink, skin) {
  const X = 0.37, Y = -0.03, W = 0.175, H = 0.235, shut = blink > 0.5;
  /** A point on the face: across and up, next to the size of the head. @param {number} x @param {number} y @param {number} [k] @returns {V} */
  const on = (x, y, k = 1) => plus(c, times(out(o, unit([sqrt(max(0.02, 1 - x * x - y * y)), y, x])), R * k));
  const lie = (/** @type {number} */ x, /** @type {number} */ y, lean = 0) => {
    const f = unit(minus(on(x, y), c)), side = unit(cross(f, o.u)), up = cross(side, f);
    return {
      f,
      u: plus(times(up, cos(lean)), times(side, sin(lean))),
      r: plus(times(side, cos(lean)), times(up, -sin(lean))),
    };
  };
  const line = (/** @type {number[][]} */ list, /** @type {string} */ color, k = 1) =>
    m.tube(list.map(([x, y, a, q = k]) => ({ at: on(x, y, q), a, color })), { sides: 7, line: 0, fine: 3 });
  /** Blush that fades into the skin: across and up, its size, how much it leans. */
  const rouge = (
    /** @type {number} */ x,
    /** @type {number} */ y,
    /** @type {number} */ wide,
    /** @type {number} */ tall,
    lean = 0,
  ) =>
    m.sheet(
      (r, a) => {
        const q = a * 2 * PI, p = cos(q) * wide * r, t = sin(q) * tall * r;
        return on(x + p * cos(lean) - t * sin(lean), y + p * sin(lean) + t * cos(lean), 1.004 - 0.006 * r);
      },
      8,
      28,
      (r, _) => blend(look.blush, skin, smooth(0.15, 1, r)),
      { line: 0 },
    );
  // An elf blushes across the nose.
  if (look.under) rouge(0, -0.2, 0.74, 0.17);
  for (const z of [1, -1]) {
    // Swept up toward the temple.
    if (!look.under) rouge(z * 0.63, -0.2, 0.25, 0.145, z * 0.5);
    const q = lie(z * X, Y), mid = on(z * X, Y, 0.975), x = (/** @type {number} */ t) => z * (X + t * W * 1.22 + 0.01);
    if (!shut) {
      m.egg(mid, q, [0.85, H * R, W * R], INK, 0, 24);
      m.egg(plus(mid, plus(times(q.f, 0.2), times(q.u, -0.25))), q, [0.8, H * R * 0.8, W * R * 0.8], look.iris, 0, 22);
      m.egg(plus(mid, plus(times(q.f, 0.42), times(q.u, 0.1))), q, [0.72, H * R * 0.58, W * R * 0.56], INK, 0, 20);
      for (const [up, over, big] of [[-0.02, -0.045, 0.82], [-0.14, 0.055, 0.4]]) {
        const p = plus(mid, plus(times(q.f, 1), plus(times(q.u, up * R), times(q.r, over * R))));
        m.egg(p, q, [0.35, big, big], "#ffffff", 0, 12);
      }
    }
    // Where the eye ends below.
    const low = (/** @type {number} */ t) => Y - H * sqrt(max(0, 1 - t * t * 0.72)) * (shut ? 0.4 : 1);
    if (look.under) {
      // White below the eye, widest at the outside.
      m.sheet(
        (a, b) => {
          const t = -z * (2 * b - 1) * 1.08 + 0.12, y = low(max(-1, min(1, t)));
          return on(x(t), y + 0.03 - (1 - a) * (0.03 + 0.085 * max(0, 1 - ((t - 0.22) / 1) ** 2)), 1.008);
        },
        4,
        20,
        look.under,
        { loop: false, line: 0 },
      );
    }
    for (const t of look.under ? [-0.2, 0.25, 0.68] : [0.3, 0.7]) {
      line([[x(t), low(t) - 0.01, 0.2, 1.022], [x(t) + z * 0.045 * (t + 0.5), low(t) - 0.085, 0.05, 1.03]], INK);
    }
    for (const [a, b] of look.dots ? [[0.52, -0.3], [0.64, -0.24], [0.62, -0.37]] : []) {
      m.egg(on(z * a, b, 1.0), lie(z * a, b), [0.35, 0.34, 0.34], look.dots || "", 0, 10);
    }
    // The lid covers the top of the eye, and the color goes on up to the crease.
    const lash = (/** @type {number} */ t) =>
      Y + (shut ? -0.1 : 0.05) + 0.072 * (1 - t * t) * (shut ? -0.4 : 1) + 0.03 * t;
    const crease = (/** @type {number} */ t) =>
      Y + 0.055 + 0.3 * max(0, 1 - abs(t - 0.14) ** 2.4 / 1.25) ** 0.7 + 0.075 * t;
    m.sheet(
      (a, b) => {
        const t = -z * (2 * b - 1), y = lash(t);
        return on(x(t), y + (max(y + 0.004, crease(t)) - y) * a, 1.062 - 0.05 * a ** 1.5 - 0.02 * t * t);
      },
      9,
      22,
      (a) => a > 0.66 ? look.crease : look.lid,
      { loop: false, line: 0 },
    );
    const top = (/** @type {number} */ t) => lash(t) + (crease(t) - lash(t)) * 0.66;
    line(
      [[-0.8, 0.05], [-0.4, 0.2], [0, 0.24], [0.4, 0.24], [0.75, 0.18], [1, 0.05]].map((
        [t, a],
      ) => [x(t), top(t), a, 1.049]),
      "#ffffff",
    );
    line([
      [x(-1), lash(-1), 0.14, 1.045],
      [x(-0.5), lash(-0.5), 0.34, 1.07],
      [x(0), lash(0), 0.46, 1.078],
      [x(0.6), lash(0.6), 0.52, 1.07],
      [x(1), lash(1), 0.48, 1.055],
      [x(1.55), lash(1) + 0.08, 0.28, 1.03],
      [x(1.95), lash(1) + 0.16, 0.05, 1.015],
    ], INK);
    for (const [t, dx, dy] of [[0.05, 0.03, 0.165], [0.42, 0.08, 0.175], [0.78, 0.13, 0.155]]) {
      line([
        [x(t), lash(t), 0.36, 1.075],
        [x(t) + z * dx * 0.4, lash(t) + dy * 0.62, 0.28, 1.1],
        [x(t) + z * dx, lash(t) + dy, 0.05, 1.11],
      ], INK);
    }
    line(
      [
        [z * (X - 0.18), Y + 0.46, 0.26],
        [z * (X - 0.04), Y + 0.52, 0.42],
        [z * (X + 0.1), Y + 0.535, 0.4],
        [z * (X + 0.24), Y + 0.465, 0.26],
        [z * (X + 0.32), Y + 0.36, 0.06],
      ],
      look.brow,
      1.012,
    );
  }
  // A grin with lipstick around it.
  const low = -0.43,
    wide = look.under ? 0.26 : 0.31,
    plump = look.under ? 0.88 : 1,
    row = Array.from({ length: 21 }, (_, i) => i / 10 - 1);
  const lid = (/** @type {number} */ t) => low + 0.045 + 0.075 * t * t,
    jaw = (/** @type {number} */ t) => low + 0.115 - 0.31 * max(0, 1 - t ** 2) ** 0.62;
  /** @param {number} from @param {number} to @param {string} color @param {number} k */
  const fill = (from, to, color, k) =>
    m.sheet(
      (a, b) => {
        const t = 1 - 2 * b, y = jaw(t);
        return on(t * wide, y + (lid(t) - y) * (from + (to - from) * a), k);
      },
      4,
      20,
      color,
      { loop: false, line: 0 },
    );
  fill(0, 1, "#6d1630", 1.006), fill(0.04, 0.4, "#ef7d86", 1.01), fill(0.6, 1, "#ffffff", 1.014);
  const lip = (/** @type {(t: number) => number[]} */ shape) =>
    m.tube(
      row.map((t) => {
        const [y, a] = shape(t);
        return { at: on(t * wide * 1.03, y, 1.012), a, color: look.lips };
      }),
      { sides: 9, line: 0.1 },
    );
  lip((t) => [
    lid(t) + 0.02 - 0.022 * exp(-((t / 0.17) ** 2)),
    (0.2 + 0.42 * (1 - t ** 4) + 0.1 * exp(-(((abs(t) - 0.28) / 0.2) ** 2))) * plump,
  ]);
  lip((t) => [jaw(t) - 0.012, (0.2 + 0.58 * (1 - t ** 2)) * plump]);
  line(
    [[-0.05, 0.05], [0, 0.16], [0.05, 0.05]].map(([t, a]) => [t, jaw(t / wide) - 0.006, a, 1.07]),
    blend(look.lips, "#ffffff", 0.7),
  );
  if (!look.under) m.egg(on(0.46, -0.4), lie(0.46, -0.4), [0.4, 0.42, 0.42], INK, 0, 10);
}

// ---- The leotard ---------------------------------------------------------------------------------------------------

/** How far a breastplate stands out at a height and an angle around the trunk: two round halves. @param {number} s @param {number} x */
export function breastplate(s, x) {
  const half = (/** @type {number} */ z) => {
    const far = ((x - z * 0.47) / 0.56) ** 2 + ((s - 0.67) / (s < 0.67 ? 0.165 : 0.25)) ** 2, t = max(0, 1 - far);
    return t * t / (t + 0.1) * (1.1 + 0.6 * far);
  };
  return (half(1) ** 6 + half(-1) ** 6) ** (1 / 6);
}

const front = (/** @type {number} */ q) => sin(q * 2 * PI);
/** Where something in one piece starts and ends at each angle around the trunk.
 * @typedef {{ legs: (q: number) => number, neck: (q: number) => number }} Cut */
/** high and back are how far up the legs are cut in front and behind, chest and spine how low the neck is.
 * @param {number} high @param {number} back @param {number} chest @param {number} spine @returns {Cut} */
const cut = (high, back, chest, spine) => ({
  legs: (q) =>
    -0.19 +
    (front(q) > 0 ? high * min(1, 1.06 * abs(cos(q * 2 * PI))) ** 0.9 : back * smooth(0.94, 0.05, -front(q))),
  neck: (q) => 1.045 - (front(q) > 0 ? chest : spine) * smooth(0.35, 0.9, abs(front(q))),
});
// The leotard is high on the legs and low at the neck. A water polo suit is higher in front, so nobody can grab it.
const LEOTARD = cut(0.42, 0.4, 0.25, 0.3);
export const SUIT = cut(0.3, 0.27, 0.13, 0.3), BRIEFS = cut(0.15, 0.12, 0, 0);
/** True where it covers the skin. @param {number} s @param {number} q @param {Cut} [on] */
export const covered = (s, q, on = LEOTARD) => s > on.legs(q) + 0.03 && s < on.neck(q) - 0.03;

/** A leotard with piping and a wide belt, or a swimsuit with just the piping. @param {Maker} m @param {Skin} skin
 * @param {string} color @param {string} trim @param {Cut} [suit] */
export function leotard(m, skin, color, trim, suit) {
  const { legs, neck } = suit || LEOTARD;
  /** A point this far out from the skin. @param {number} s @param {number} q @param {number} far */
  const off = (s, q, far) => {
    const along = minus(skin(s, q + 0.004), skin(s, q - 0.004)), up = minus(skin(s + 0.006, q), skin(s - 0.006, q));
    const way = unit(cross(along, up)), p = skin(s, q);
    return plus(p, times(way, dot(way, minus(p, skin(s, q, -1))) < 0 ? -far : far));
  };
  const wear = (
    /** @type {typeof legs} */ from,
    /** @type {typeof legs} */ to,
    /** @type {number} */ far,
    /** @type {string} */ fill,
    /** @type {number} */ rows,
    /** @type {{ thin?: Float32Array }} */ once,
  ) => {
    const cols = 60;
    /** @type {V[]} */ const on = [];
    for (let i = 0; i <= rows; i++) {
      const t = i === 0 || i === rows ? i / rows : (i - 1) / (rows - 2);
      for (let j = 0; j < cols; j++) {
        const low = from(j / cols);
        on.push(skin(low + (to(j / cols) - low) * t, j / cols));
      }
    }
    const get = (/** @type {number} */ i, /** @type {number} */ j) =>
      on[max(0, min(rows, i)) * cols + (j + cols) % cols];
    m.sheet(
      (r, q) => {
        const i = Math.round(r * rows), j = Math.round(q * cols);
        const way = unit(cross(minus(get(i, j + 1), get(i, j - 1)), minus(get(i + 1, j), get(i - 1, j))));
        return plus(get(i, j), times(way, r === 0 || r === 1 ? -0.6 : far));
      },
      rows,
      cols,
      fill,
      suit
        ? { hem: true }
        : { folds: 30, once, hem: true, print: { kind: "glitter", round: 60, long: rows > 9 ? 34 : 4 } },
    );
  };
  const pipe = (/** @type {typeof legs} */ at, /** @type {number} */ a, /** @type {string} */ fill) =>
    m.tube(Array.from({ length: 73 }, (_, i) => ({ at: off(at(i / 72), i / 72, 0.5), a, color: fill })), {
      sides: 8,
      line: 0.14,
    });
  wear(legs, neck, 0.55, color, suit ? 40 : 72, FOLDS.top);
  pipe(neck, suit ? 0.5 : 0.62, trim), pipe(legs, suit ? 0.5 : 0.62, trim);
  if (suit) return;
  wear(() => 0.295, () => 0.385, 1.05, trim, 7, FOLDS.belt);
}
