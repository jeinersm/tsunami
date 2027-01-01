// @ts-check
// The team in the drawings on Train at home: cartoon swimmers and sea creatures. exercise-figure.js has their joints,
// exercise-mesh.js the solid shapes, and exercise-art.js puts them on the page.
import {
  above,
  blend,
  BODY,
  cross,
  curve,
  dot,
  frame,
  INK,
  minus,
  mix,
  out,
  plus,
  size,
  smooth,
  solveLimb,
  times,
  unit,
} from "./exercise-figure.js?v=__BUILD__";
import {
  bobbles,
  breastplate,
  BRIEFS,
  covered,
  elfEars,
  headscarf,
  leotard,
  makeup,
  SUIT,
  wig,
} from "./exercise-outfits.js?v=__BUILD__";
export { smooth };
const { sin, cos, min, max, abs, sqrt, atan2, hypot, exp, PI } = Math, RAD = PI / 180;

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Frame} Frame */
/** @typedef {import("./exercise-figure.js").Camera} Camera */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** @typedef {import("./exercise-mesh.js").Ring} Ring */

// Socks and trims in the colors of pride flags.
export const RAINBOW = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
// What comes before the rainbow in the Progress Pride flag, from the left.
export const PROGRESS = ["#ffffff", "#ffafc8", "#74d7ee", "#613915", "#2a2a2e"];
const TRANS = ["#5bcefa", "#f5a9b8", "#ffffff", "#f5a9b8", "#5bcefa"];
const LESBIAN = ["#d8512a", "#f3a164", "#ffffff", "#d568a5", "#a3266b"];
const BI = ["#d6217a", "#d6217a", "#9b5aa5", "#2a53b0", "#2a53b0"];
const NONBINARY = ["#fbe64d", "#ffffff", "#9b5fd0", "#3a3a3a"];
const GAY = ["#078d70", "#98e8c1", "#ffffff", "#7bade2", "#3d1a78"];
const ACE = ["#2a2a2e", "#a4a4a4", "#ffffff", "#810081"];
const GENDERFLUID = ["#fe76a2", "#ffffff", "#bf12d7", "#2a2a2e", "#303cbe"];
/** Pairs for some exercises: everyone here owns more than one. @type {Record<string, string[]>} */
export const SOCKS = {
  gay: GAY,
  genderqueer: ["#b57edc", "#ffffff", "#4a8123"],
  bear: ["#623804", "#d56300", "#fedd63", "#fee6b8", "#ffffff", "#777777", "#2a2a2e"],
  aro: ["#3ba740", "#a8d47a", "#ffffff", "#ababab", "#2a2a2e"],
  agender: ["#2a2a2e", "#bababa", "#ffffff", "#baf484", "#ffffff", "#bababa", "#2a2a2e"],
  // A ring on yellow, so a band goes around the sock.
  intersex: ["#ffd800", "#ffd800", "#7902aa", "#ffd800", "#ffd800"],
};
const PAN = ["#ff3f93", "#ffd83d", "#33b4f5"];
const WHITE = ["#ffffff"];
const TEAL = "#17898b", NAVY = "#2c3870", ORANGE = "#f4682e", CREAM = "#fff6e4", LILAC = "#7d67c4", SUN = "#f6c945";

/** Skin, hair, build and clothes are mixed on purpose, so nobody has to look one way to be on the team. wide and hips are
 * the shoulders and hips, deep is the trunk from front to back, limb is how thick the arms and legs are. top is clothes:
 * tee, tank, crop, leotard or none. pads are on the hips and thighs, under tights. wig is how far big hair reaches from the
 * middle of the head, so the picture has room for it.
 * @typedef {{ kind: string, skin: string, pale?: string, spot?: string, hair?: string, color?: string, top: string, wet?: boolean,
 *   suit?: "one-piece" | "briefs" | "jammers" | "leotard" | "long", goggles?: boolean,
 *   shirt: string, pants: string, trim: string, socks: string[], smile?: string, glasses?: boolean,
 *   beard?: boolean, scars?: boolean, wide?: number, hips?: number, deep?: number, limb?: number, waist?: number,
 *   bust?: number, belly?: number, scarf?: string, covered?: boolean, pads?: number, wig?: number,
 *   tights?: boolean, warmers?: string[], print?: ["leopard" | "zebra", string, string], shoes?: string, elf?: string,
 *   drag?: import("./exercise-outfits.js").Drag }} Player */
/** @type {Record<string, Player>} */
export const CAST = {
  mint: {
    kind: "swimmer",
    skin: "#8fd0b8",
    hair: "tail",
    color: "#d6457f",
    top: "crop",
    shirt: ORANGE,
    pants: NAVY,
    trim: ORANGE,
    socks: WHITE,
    waist: 0.94,
    bust: 1.2,
  },
  narwhal: {
    kind: "narwhal",
    skin: "#6fb39b",
    pale: "#f6fbf8",
    spot: "#4f8f79",
    top: "none",
    shirt: ORANGE,
    pants: ORANGE,
    trim: CREAM,
    socks: RAINBOW,
    belly: 2.4,
    deep: 1.1,
    waist: 1.08,
  },
  umber: {
    kind: "swimmer",
    skin: "#7a4a31",
    hair: "curls",
    color: "#2a1c1c",
    top: "tank",
    shirt: SUN,
    pants: TEAL,
    trim: CREAM,
    socks: ACE,
    hips: 1.08,
    bust: 1.4,
    limb: 1.06,
    smile: "grin",
  },
  otter: {
    kind: "otter",
    skin: "#a8714a",
    pale: "#f3dfc2",
    top: "none",
    shirt: TEAL,
    pants: TEAL,
    trim: CREAM,
    socks: BI,
    belly: 1.4,
    waist: 1.06,
  },
  rose: {
    kind: "swimmer",
    skin: "#f3c9ab",
    hair: "short",
    color: "#c9572b",
    top: "none",
    shirt: NAVY,
    pants: LILAC,
    trim: SUN,
    socks: TRANS,
    wide: 1.06,
    scars: true,
    limb: 1.04,
  },
  shark: {
    kind: "shark",
    skin: "#8ba7c9",
    pale: "#f4f8fc",
    spot: "#5b769c",
    top: "none",
    shirt: NAVY,
    pants: NAVY,
    trim: SUN,
    socks: PAN,
    deep: 1.05,
    wide: 1.06,
  },
  honey: {
    kind: "swimmer",
    skin: "#7c4a32",
    hair: "bun",
    color: "#4a2c1d",
    scarf: "#c2447c",
    covered: true,
    top: "tee",
    shirt: TEAL,
    pants: NAVY,
    trim: CREAM,
    socks: LESBIAN,
    hips: 1.12,
    deep: 1.12,
    limb: 1.14,
    belly: 1.8,
    bust: 1.6,
    glasses: true,
    smile: "grin",
  },
  queen: {
    kind: "swimmer",
    skin: "#f2bd98",
    hair: "set",
    wig: 24,
    color: "#f4c566",
    top: "leotard",
    shirt: "#ff5aa5",
    pants: "#b790f2",
    trim: "#ffc53d",
    socks: RAINBOW,
    tights: true,
    warmers: ["#c9ef4a", "#c9ef4a", "#c9ef4a", "#c9ef4a"],
    print: ["leopard", "#47227e", "#f27fc6"],
    shoes: "#f0b93c",
    waist: 0.72,
    hips: 1.14,
    pads: 2.8,
    bust: 4,
    drag: {
      lid: "#6fb7ff",
      crease: "#ffa9d4",
      brow: "#8a5426",
      lips: "#ea2b8a",
      blush: "#ff6f91",
      iris: "#35b8ae",
      nails: "#ea2b8a",
    },
  },
  elf: {
    kind: "swimmer",
    skin: "#b9d9f2",
    hair: "pigtails",
    wig: 25,
    color: "#f7dc92",
    top: "crop",
    shirt: "#e0353f",
    pants: "#ffffff",
    trim: "#ffd23f",
    socks: WHITE,
    tights: true,
    warmers: ["#ffd23f", "#e0353f", "#ffd23f", "#e0353f"],
    print: ["zebra", "#2a2a3a", "#2a2a3a"],
    shoes: "#e0353f",
    waist: 0.76,
    hips: 1.04,
    pads: 1.3,
    bust: 2.4,
    elf: "#7fb4ec",
    drag: {
      lid: "#ffffff",
      crease: "#9a86e8",
      brow: "#5b6fb5",
      lips: "#8a2fa6",
      blush: "#c48fe6",
      iris: "#5aa9ff",
      nails: "#e0353f",
      under: "#ffffff",
      dots: "#ffffff",
    },
  },
  axolotl: {
    kind: "axolotl",
    skin: "#f7a893",
    pale: "#ffd9cd",
    spot: "#e2587c",
    top: "none",
    shirt: LILAC,
    pants: LILAC,
    trim: SUN,
    socks: NONBINARY,
    belly: 1.6,
    waist: 1.05,
    smile: "grin",
  },
  deep: {
    kind: "swimmer",
    skin: "#a56b45",
    hair: "buzz",
    color: "#2b1a17",
    top: "tank",
    shirt: ORANGE,
    pants: TEAL,
    trim: CREAM,
    socks: GAY,
    wide: 1.12,
    deep: 1.1,
    limb: 1.14,
    belly: 1,
    beard: true,
  },
  sealion: {
    kind: "sealion",
    skin: "#a596d8",
    pale: "#e6dffa",
    top: "none",
    shirt: SUN,
    pants: SUN,
    trim: NAVY,
    socks: WHITE,
    belly: 2,
    deep: 1.08,
    waist: 1.08,
  },
  sky: {
    kind: "swimmer",
    skin: "#9cc4ee",
    hair: "bob",
    color: "#3c3f87",
    top: "tank",
    shirt: CREAM,
    pants: ORANGE,
    trim: TEAL,
    socks: GENDERFLUID,
    wide: 0.96,
  },
};

// What each swimmer wears in the pool. honey's suit has long sleeves and legs, and the sea creatures keep their shorts.
/** @type {Record<string, Partial<Player>>} */
const SWIMSUITS = {
  mint: { suit: "one-piece", trim: NAVY },
  umber: { suit: "one-piece" },
  rose: { suit: "briefs" },
  deep: { suit: "briefs", top: "none", pants: ORANGE },
  honey: { suit: "long" },
  sky: { suit: "jammers" },
  queen: { suit: "leotard", print: undefined },
  elf: { suit: "briefs", pants: "#e0353f", print: undefined },
};
/** Someone from the team ready for the pool: barefoot and in a swimsuit. @param {string} name @returns {Player} */
export const swimmerOf = (name) => ({
  ...CAST[name],
  wet: true,
  goggles: true,
  tights: false,
  warmers: undefined,
  ...SWIMSUITS[name],
});

const R = 11.2;
/** Where the middle of the head is. It's bigger than a real one, so it sits higher, and it rests on the floor.
 * @param {Bones} b @returns {V} */
export function headAt(b) {
  const c = plus(b.neck, plus(times(b.skull.u, R * 0.88), times(b.skull.f, 1.2)));
  return [c[0], max(c[1], R + 0.4), c[2]];
}

// ---- Parts ---------------------------------------------------------------------------------------------------------

const LEG = [
  [-0.1, 6.4],
  [0, 6.9],
  [0.3, 6.7],
  [0.6, 5.7],
  [0.85, 4.8],
  [1, 4.7],
  [1.12, 4.4],
  [1.36, 4.9],
  [1.6, 4.2],
  [
    1.85,
    3.3,
  ],
  [2, 3.2],
];
const ARM = [[0, 4.5], [0.22, 4.6], [0.5, 3.8], [0.8, 3.15], [1, 3.1], [1.22, 3.35], [1.5, 3], [1.8, 2.35], [2, 2.25]];
/** An arm or a leg, with what's on it. @param {Maker} m @param {Bones["legs"][0]} l @param {Player} who @param {boolean} leg
 * @param {string} color @param {V} inward @param {V} ref @param {number} i right (0) or left @param {V} [ball] */
function limb(m, l, who, leg, color, inward, ref, i, ball) {
  const g = 0.5 + 0.5 * (who.limb || 1), table = leg ? LEG : ARM;
  const near = 0.3, into = minus(l.mid, l.from), past = minus(l.to, l.mid);
  // A light bend is a curve. A deep one is a corner, because the skin would fold into itself.
  const soft = smooth(0.25, 0.7, dot(unit(into), unit(past)));
  /** The middle of it, from the shoulder or hip (0) past the elbow or knee (1) to the wrist or ankle (2). */
  const on = (/** @type {number} */ q) => {
    const corner = q <= 1 ? mix(l.from, l.mid, q) : mix(l.mid, l.to, q - 1);
    if (!soft || abs(q - 1) >= near) return corner;
    const t = (q - 1 + near) / near / 2, a = t * t, b = a * t, k = 2 * near;
    const p = plus(l.mid, times(into, -near)), r = plus(l.mid, times(past, near));
    const bow = plus(
      plus(times(p, 2 * b - 3 * a + 1), times(r, 3 * a - 2 * b)),
      plus(times(into, k * (b - 2 * a + t)), times(past, k * (b - a))),
    );
    return mix(corner, bow, soft);
  };
  // The calf sits behind the shin.
  const back = leg ? times(unit(minus(mix(l.from, l.to, 0.5), l.mid)), 1.1) : /** @type {V} */ ([0, 0, 0]);
  // Pads sit on the outside of the thigh.
  const pad = (/** @type {number} */ q) => leg && who.pads ? 1.45 * who.pads * exp(-(((q - 0.36) / 0.32) ** 2)) : 0;
  const at = (/** @type {number} */ q) => {
    const p = leg && q > 1 ? plus(on(q), times(back, sin(PI * min(1, (q - 1) / 0.8)))) : on(q), more = pad(q);
    return more ? plus(p, times(ref, (i ? -0.4 : 0.4) * more)) : p;
  };
  // Long sleeves and leggings are the arm and the leg in another color, down to under the wristband and the sock.
  const long = leg ? (who.covered || who.tights) && 1.56 : who.covered && 1.76;
  const fill = (/** @type {number} */ q) => long && q < long ? leg ? who.pants : who.shirt : who.skin;
  // Bare thighs are a little slimmer, so there's a clean line between them.
  const slim = leg && who.wet && !long ? 0.09 : 0;
  const thick = (/** @type {number} */ q) =>
    curve(table, q) * g * (1 - slim * exp(-(((q - 0.4) / 0.26) ** 2))) + 0.6 * pad(q) +
    (who.covered ? 0.5 * smooth(1.8, 1.7, q) : 0);
  // From front to back. Flatter at the hip under a leotard, so its edge stays in view.
  const high = leg && (who.top === "leotard" || who.suit === "one-piece" || who.suit === "briefs");
  const deep = (/** @type {number} */ q) =>
    high ? curve(table, q) * g * (1 - 0.3 * smooth(0.34, 0, q)) + 0.3 * pad(q) : thick(q);
  // Two halves with a ball where they meet, so it folds cleanly however far it bends.
  const half = (/** @type {number} */ from) =>
    Array.from(
      { length: 15 },
      (_, i) => {
        const q = from + i / 14;
        return { at: at(q), a: thick(q), b: deep(q), color: fill(q) };
      },
    );
  const print = leg ? printOf(who, 0, false) : undefined;
  const thigh = half(0), from = 3 + i * 9;
  // The round ends stay under the cloth, so the print never shows twice. A bent knee has the print of the shin.
  m.tube(thigh, { ref, sides: 24, print: print && { ...print, from }, tuck: [0, print ? 0.1 : 0] });
  m.tube(half(1), {
    ref,
    sides: 24,
    round: [1, 0.5],
    tuck: [print ? 0.14 * soft - 0.04 : 0, 0],
    // It goes on from where the other half ends, so they match at the knee.
    print: print && {
      ...print,
      from: from +
        thigh.reduce((sum, ring, i) => sum + (i ? size(minus(ring.at, thigh[i - 1].at)) : 0), 0) / print.long,
    },
  });
  /** Cloth around it: a little wider, with an edge. @param {number} from @param {number} to @param {number} loose @param {number} flare
   * @param {string} fill @param {string} [trim] */
  const cloth = (from, to, loose, flare, fill, trim) => {
    /** @type {Ring[]} */ const rings = [], steps = to > 1 ? 26 : 7, edge = to - (leg ? 0.075 : 0.1);
    for (let i = 0; i <= steps; i++) {
      const q = from + (edge - from) * i / steps;
      rings.push({ at: at(q), a: thick(q) + loose + flare * (i / steps) ** 2, color: fill });
    }
    const wide = thick(to) + loose + flare;
    rings.push({ at: at(edge + 0.01), a: wide + 0.12, color: trim || fill }, {
      at: at(to),
      a: wide + 0.16,
      color: trim || fill,
    });
    rings.push({ at: at(to + 0.012), a: wide - 0.6, color: trim || fill }, {
      at: at(to + 0.013),
      a: thick(to) - 0.6,
      color: trim || fill,
    });
    m.tube(rings, { ref, sides: 28, round: [1, 0.05] });
  };
  /** A sock or a wristband. @param {number} from @param {number} to @param {number} puff @param {string[]} colors
   * @param {number} [under] how much of it a shoe covers, so the last color shows too */
  const wrap = (from, to, puff, colors, under = 0) => {
    /** @type {Ring[]} */ const rings = [], many = colors.length, fine = max(1, Math.round(5 / many));
    rings.push({ at: at(from - 0.012), a: thick(from) - 0.4, color: colors[0] }, {
      at: at(from),
      a: thick(from) + puff * 0.75,
      color: colors[0],
    });
    for (let c = 0; c < many; c++) {
      for (let i = 0; i < fine; i++) {
        const q = from + 0.02 + (to - under - from - 0.04) * (c + i / fine) / many;
        rings.push({ at: at(q), a: thick(q) + puff, color: colors[c] });
      }
    }
    const end = colors[many - 1];
    rings.push({ at: at(to - 0.02), a: thick(to - 0.02) + puff, color: end });
    rings.push({ at: at(to), a: thick(to) + puff * 0.75, color: end }, {
      at: at(to + 0.012),
      a: thick(to) - 0.4,
      color: end,
    });
    m.tube(rings, { ref, sides: 26, round: [0.05, 0.05] });
  };
  /** A slouchy leg warmer: a roll for each color. @param {number} from @param {number} to @param {string[]} colors */
  const warmer = (from, to, colors) => {
    /** @type {Ring[]} */ const rings = [{ at: at(from - 0.01), a: thick(from) - 0.4, color: colors[0] }],
      many = colors.length;
    for (let c = 0; c < many; c++) {
      for (const [t, puff] of [[0.06, 0.85], [0.25, 1.45], [0.5, 1.7], [0.75, 1.45], [0.94, 0.85]]) {
        const q = from + (to - from) * (c + t) / many;
        rings.push({ at: at(q), a: max(thick(q), 3.5 * g) + puff, color: colors[c] });
      }
    }
    rings.push({ at: at(to + 0.01), a: thick(to) - 0.4, color: colors[many - 1] });
    m.tube(rings, { ref, sides: 40, round: [0.05, 0.05], print: { kind: "knit", round: 20, long: 9 } });
  };
  if (leg) {
    if (who.wet) {
      if (!who.suit) cloth(-0.02, 0.36, 0.5, 0.15, who.pants, who.trim);
      if (who.suit === "jammers") cloth(-0.02, 0.8, 0.4, 0.05, who.pants, who.trim);
      shoe(m, l, who.skin, 1.02 * g, true);
    } else {
      if (!long) cloth(-0.02, 0.54, 0.9, 0.5, who.pants, who.trim);
      if (who.warmers) warmer(1.2, 1.95, who.warmers);
      else wrap(1.48, 1.97, 0.4, who.socks, 0.05);
      shoe(m, l, who.shoes || color, 1.1 * g);
    }
  } else {
    if (who.top === "tee" && !long) cloth(-0.02, 0.56, 0.75, 0.5, who.shirt, who.trim);
    if (!who.wet) wrap(1.68, 1.9, 0.75, [color, "#ffffff", color]);
    hand(m, l, who.skin, 1.08 * g, inward, i, ball, who.drag?.nails);
  }
}

/** Sneakers with a white sole and toe. The toes bend when the heel is up and they are on the floor.
 * @param {Maker} m @param {Bones["legs"][0]} l @param {string} color @param {number} g */
function shoe(m, l, color, g, bare = false) {
  const toe = unit(l.end), shin = minus(l.mid, l.to), up = unit(minus(shin, times(toe, dot(shin, toe))));
  const ball = plus(l.to, plus(times(toe, 6.4), times(up, -2.5))), side = cross(toe, up);
  // On the ball of the foot, the toes bend to stay flat on the floor. With the top of the foot on the floor, they don't.
  const lift = max(0, atan2(-toe[1], up[1])), most = 1.35;
  const bend = smooth(6.4, 4.6, ball[1]) * (lift < most ? lift : most * smooth(2.3, most, lift));
  const ahead = plus(times(toe, cos(bend)), times(up, sin(bend)));
  const over = plus(times(up, cos(bend)), times(toe, -sin(bend)));
  // From the heel to the toes: how far along, then the way up there. The ball of the foot is where it bends.
  const path = (/** @type {number} */ x) => {
    const past = max(0, x - 6.4), t = smooth(3.4, 7.6, x);
    return { at: plus(plus(ball, times(toe, min(x, 6.4) - 6.4)), times(ahead, past)), up: unit(mix(up, over, t)) };
  };
  const HALF = [[-4.6, 2.3], [-3, 3], [0, 3.1], [3, 3.35], [6.4, 4], [9.4, 3.7], [11.6, 2.2]];
  const TALL = [[-4.6, 6.6], [-2, 7.6], [1.4, 7.4], [4, 5.6], [6.4, 4.5], [9.4, 3.7], [11.6, 2.4]];
  const from = -4.6 * g, to = 11.4 * g;
  /** @param {number} low @param {number} grow @param {(x: number) => number} high @param {string | ((r: number, c: number) => string)} fill */
  const slab = (low, grow, high, fill) =>
    m.sheet(
      (r, c) => {
        const t = r, x = from + (to - from) * t, { at, up: u } = path(x), a = -c * 2 * PI;
        const end = sqrt(max(0, 1 - abs(2 * t - 1) ** 7)), half = (curve(HALF, x / g) * g + grow) * max(end, 0.02);
        const top = high(x / g) * g, middle = (top + low) / 2, tall = (top - low) / 2 * max(end, 0.02);
        const px = Math.sign(cos(a)) * abs(cos(a)) ** 0.8,
          py = Math.sign(sin(a)) * abs(sin(a)) ** (sin(a) < 0 ? 0.55 : 0.85);
        return plus(at, plus(times(side, px * half), times(u, middle - 2 * g + py * tall)));
      },
      16,
      16,
      fill,
    );
  if (bare) return slab(0.6, -0.5, (x) => curve(TALL, x) * 0.8, () => color); // in the pool, a bare foot
  slab(0.9, 0, (x) => curve(TALL, x), (r) => r > 0.8 ? "#ffffff" : color);
  slab(0, 0.45, () => 2, () => "#ffffff");
  // Laces.
  for (const x of [2.6, 4.3]) {
    const { at, up: u } = path(x * g), high = (curve(TALL, x) - 1.9) * g;
    const row = [-1, -0.5, 0, 0.5, 1].map((q) => ({
      at: plus(at, plus(times(side, q * 2 * g), times(u, high - q * q * 0.6 * g))),
      a: 0.42 * g,
      color: "#ffffff",
    }));
    m.tube(row, { sides: 6, line: 0 });
  }
}

/** How big the ball is. */
export const BALL = 7.3;
/** Where the hand points, across the palm toward the thumb, and out of the back of the hand toward the palm.
 * An arm that hangs has its thumb in front. Wherever the arm goes from there, the hand turns along with it, a little at a
 * time and never all at once.
 * @param {Bones["arms"][0]} l @param {number} i right (0) or left @param {V} [inward] the way to the other hand */
export function palmOf(l, i, inward = [0, 0, i ? 1 : -1]) {
  const way = unit(l.end), across = (/** @type {V} */ v) => unit(minus(v, times(way, dot(v, way))));
  const turned = (/** @type {V} */ from, /** @type {V} */ to, /** @type {number} */ much) => {
    const a = Math.atan2(dot(cross(from, to), way), dot(from, to)) * much;
    return plus(times(from, cos(a)), times(cross(way, from), sin(a)));
  };
  /** @type {V} */ let thumb = AHEAD;
  if (l.bar) thumb = across(l.bar);
  else if (l.thumb) thumb = across(l.thumb);
  else {
    thumb = across(minus(AHEAD, times(plus(LOW, way), dot(AHEAD, way) / max(0.02, 1 + dot(LOW, way)))));
    // On the floor the palm is down, and the thumbs point at each other.
    const flat = max(l.flat, smooth(9, 6, l.to[1]) * smooth(0.6, 0.4, abs(way[1])));
    if (flat) thumb = turned(thumb, across(inward), flat);
  }
  if (l.palm && (l.bar || !l.thumb)) {
    thumb = turned(thumb, times(cross(across(l.palm.way), way), i ? 1 : -1), l.palm.much);
  }
  return { way, across: thumb, thin: times(cross(way, thumb), i ? 1 : -1) };
}
/** An arm that points ahead and down, and its thumb. @type {V} */
const LOW = [0.65, -0.76, 0], /** @type {V} */ AHEAD = [0.76, 0.65, 0];
/** The middle of a closed hand, where what it holds goes through. @param {Bones["arms"][0]} l @param {number} i @returns {V} */
export function fist(l, i) {
  const { way, thin } = palmOf(l, i);
  return plus(l.to, plus(times(way, 4), times(thin, 1.1)));
}
/** The middle of a ball in a hand, against the palm. @param {Bones["arms"][0]} l @param {number} i @returns {V} */
export function grasp(l, i) {
  const { way, thin } = palmOf(l, i);
  return plus(l.to, plus(times(way, 5), times(thin, BALL + 1.5)));
}
/** Which way a ball in a hand is turned. @param {Bones["arms"][0]} l @param {number} i */
export function heldFrame(l, i) {
  const { way, across, thin } = palmOf(l, i);
  return { f: way, u: thin, r: times(across, i ? -1 : 1) };
}
/** A cartoon hand: three fingers and a thumb, or closed around something. With a ball against it, the fingers spread over
 * the ball. fold closes the three fingers and the thumb one by one, and a fifth number opens them wide. inward is the way to the other hand.
 * @param {Maker} m @param {Bones["arms"][0]} l @param {string} skin @param {number} g @param {V} inward @param {number} i @param {V} [ball] */
function hand(m, l, skin, g, inward, i, ball, nails = "") {
  const { way, across, thin } = palmOf(l, i, inward);
  const at = (/** @type {number} */ a, /** @type {number} */ c, d = 0) =>
    plus(l.to, plus(plus(times(way, a * g), times(across, c * g)), times(thin, d * g)));
  /** @param {[V, number, number?][]} list @param {number} [sides] */
  const run = (list, sides = 12) =>
    m.tube(list.map(([p, a, b = a]) => ({ at: above(p, b * g - 0.1), a: a * g, b: b * g, color: skin })), {
      ref: across,
      sides,
    });
  const palm = at(3.2, 0), gap = ball ? minus(palm, ball) : /** @type {V} */ ([99, 0, 0]);
  const near = ball ? smooth(5.5, 2.2, size(gap) - BALL) : 0, from = unit(gap);
  /** A place on the ball: this far around from the palm, in a direction. @param {V} dir @param {number} turn @param {number} thick @returns {V} */
  const over = (dir, turn, thick) => {
    const side = unit(minus(dir, times(from, dot(dir, from)))), a = turn * RAD;
    return plus(/** @type {V} */ (ball), times(plus(times(from, cos(a)), times(side, sin(a))), BALL + thick * g));
  };
  /** @param {V} open @param {V} dir @param {number} turn @param {number} thick @returns {V} */
  const wrap = (open, dir, turn, thick) => near ? mix(open, over(dir, turn, thick), near) : open;
  const lie = (/** @type {number} */ a) => wrap(at(a, 0), way, (a - 3.2) * 8, 1.9);
  // An open hand and a closed one have the same parts, so one can turn into the other.
  /** @param {[V, number, number?][]} open @param {[V, number, number?][]} shut @param {number} [sides] @param {number} [k] */
  const either = (open, shut, sides, k = l.grip) => {
    const go = (/** @type {number} */ x, /** @type {number} */ y) => x + (y - x) * k;
    if (k === 0 || k === 1) return run(k ? shut : open, sides);
    run(
      open.map(([p, a, b = a], j) => [mix(p, shut[j][0], k), go(a, shut[j][1]), go(b, shut[j][2] ?? shut[j][1])]),
      sides,
    );
  };
  either([[at(-0.6, 0), 2.3, 2.3], [at(1, 0), 2.6, 2.1], [lie(3), 3.3, 1.9], [lie(4.4), 3.2, 1.7]], [
    [at(-0.6, 0), 2.3, 2.3],
    [at(1.2, 0), 2.9, 2.3],
    [at(3.4, 0), 3.5, 2.5],
    [at(4.6, 0), 3.3, 2.3],
  ], 18);
  // With the others closed, a finger or thumb held up is straighter and longer, so it's easy to count.
  const count = l.fold ? max(...l.fold) : 0;
  for (const [f, [c, reach]] of [[-2.05, 7.7], [0, 8.6], [2.05, 7.9]].entries()) {
    const long = reach * (1 + count * 0.45), dir = plus(way, times(across, c * 0.24)), z = c * 1.07;
    const joint = (/** @type {number} */ q) => 3.6 + (long - 3.6) * q;
    either(
      [
        [wrap(at(3.6, c * 0.95), plus(way, times(across, c * 0.9)), 14 + abs(c) * 3, 1.3), 1.45],
        [wrap(at(joint(0.4), c * (1.04 + count * 0.2)), plus(way, times(across, c * 0.5)), 32, 1.25), 1.42],
        [wrap(at(joint(0.72), c * (1.09 + count * 0.5)), plus(way, times(across, c * 0.34)), 49, 1.15), 1.36],
        [wrap(at(long, c * (1.14 + count * 0.8)), dir, 10 + long * 7, 1.1), 1.25],
      ],
      [[at(4.4, z, -1.2), 1.4], [at(6.4, z, 0.2), 1.45], [at(5.9, z, 2.4), 1.4], [at(4, z, 3), 1.25]],
      undefined,
      l.fold?.[f],
    );
    if (nails && l.grip < 0.5) {
      const tip = wrap(at(long, c * 1.14), dir, 10 + long * 7, 1.1);
      const way2 = unit(minus(tip, wrap(at(joint(0.72), c * 1.09), dir, 49, 1.15))), k = (1 - 2 * l.grip) * g;
      m.tube(
        [[-0.2, 1.06, 0.98], [1.4, 1.02, 0.66], [2.9, 0.78, 0.46], [3.9, 0.3, 0.26]].map(([q, a, b]) => ({
          at: above(plus(tip, times(way2, q * k)), b * g),
          a: a * g,
          b: b * g,
          color: nails,
        })),
        { ref: across, sides: 10, line: 0.4 },
      );
    }
  }
  const thumb = plus(times(across, 1), times(way, 0.35));
  either(
    [
      [wrap(at(1.6, 1.6), plus(across, times(way, -0.6)), 18, 1.4), 1.6],
      [wrap(at(3 - count * 0.6, 3.5 + count * 1.7), thumb, 36, 1.2), 1.4],
      [wrap(at(4.8 - count * 2.2, 4.7 + count * 4.2), thumb, 60, 1.1), 1.2],
    ],
    [[at(1.4, 2, 1), 1.5], [at(3, 3, 2.8), 1.35], [at(4.6, 1.4, 4), 1.2]],
    undefined,
    l.fold?.[3],
  );
}

// ---- The trunk -----------------------------------------------------------------------------------------------------

// How wide and deep the trunk is, and how far forward its middle is, from the hips (0) to the neck (1).
const TORSO = [
  [-0.2, 3.4, 3.4, -0.8],
  [-0.15, 6.6, 5.6, -0.9],
  [-0.06, 8.8, 6.8, -1],
  [0.05, 9.6, 7.1, -0.9],
  [0.18, 9.1, 6.4, -0.3],
  [0.34, 7.9, 5.6, 0.4],
  [0.48, 7.9, 5.6, 0.6],
  [0.62, 9, 6.3, 0.6],
  [0.78, 10.1, 6.6, 0.2],
  [0.9, 9.6, 5.7, -0.4],
  [0.985, 6.6, 4.5, -0.6],
  [1.05, 4.3, 3.9, -0.5],
  [1.2, 3.8, 3.7, 0],
  [1.36, 3.8, 3.7, 0.6],
];
/** The skin of the trunk: a function that gives the point at a height and an angle, from the right side (0) to the front (a
 * quarter). @param {Bones} b @param {Player} who */
function skinOf(b, who) {
  const { wide = 1, hips = 1, deep = 1, waist = 1, bust = 0, belly = 0, pads = 0 } = who;
  return (/** @type {number} */ s, /** @type {number} */ q, grow = 0) => {
    const upper = min(1, max(0, (s - 0.3) / 0.4)),
      mid = max(0, 1 - abs(s - 0.42) / 0.3),
      body = 1 - smooth(0.96, 1.06, s);
    const w = curve(TORSO, s) *
      (1 + ((hips + (wide - hips) * upper) * (1 + (waist - 1) * mid) * (1 + (deep - 1) * 0.6) - 1) * body);
    const d = curve(TORSO, s, 2) * (1 + (deep - 1) * body), f = curve(TORSO, s, 3);
    const a = q * 2 * PI, x = cos(a), y = sin(a);
    // Pads, on the hips and at the back.
    const side = pads * 1.15 * exp(-(((s - 0.02) / 0.17) ** 2)) * body;
    let swell = y < 0 ? pads * 1.1 * exp(-(((s - 0.02) / 0.22) ** 2)) * body * y : 0;
    if (y > 0) {
      swell = belly * 1.25 * max(0, 1 - ((s - 0.32) / 0.34) ** 2) * y;
      if (who.drag) swell += bust * 1.7 * breastplate(s, x) * min(1, y * 2);
      else if (bust) {
        const up = exp(-(((s - 0.69) / 0.1) ** 2));
        swell += bust * 1.35 * up * (exp(-(((x - 0.5) / 0.34) ** 2)) + exp(-(((x + 0.5) / 0.34) ** 2))) * min(1, y * 2);
      }
    }
    const spot = min(1, max(0, s)) * 8, j = min(7, Math.floor(spot)), g = spot - j, p = b.at[j], r = b.at[j + 1];
    const o = { f: unit(mix(p.o.f, r.o.f, g)), u: unit(mix(p.o.u, r.o.u, g)), r: unit(mix(p.o.r, r.o.r, g)) };
    const past = s < 0 ? s : s > 1 ? s - 1 : 0,
      c = plus(mix(p.at, r.at, g), plus(times(o.u, past * 28), times(o.f, f)));
    return plus(c, plus(times(o.r, x * (w + grow + side)), times(o.f, y * (d + grow) + swell)));
  };
}
/** The print on someone's tights. @param {Player} who @param {number} tall how long the cloth is @param {boolean} trunk
 * @returns {import("./exercise-mesh.js").Print | undefined} */
function printOf(who, tall, trunk) {
  if (!who.print) return undefined;
  const long = who.print[0] === "leopard" ? 7 : 6.4;
  return { kind: who.print[0], round: trunk && who.print[0] === "leopard" ? 10 : 5, long: trunk ? tall / long : long };
}
/** @param {Maker} m @param {Bones} b @param {Player} who */
function trunkOf(m, b, who) {
  const skin = skinOf(b, who), low = -0.2, high = 1.36;
  const suit = who.suit === "one-piece" ? SUIT : undefined;
  if (suit || who.top === "leotard") {
    // Under it the skin stays back, so it never shows through.
    for (
      const [from, to, rows, fill, print]
        of /** @type {const} */ ([[low, 0.33, 16, who.wet ? who.skin : who.pants, !who.wet], [
          0.32,
          high,
          32,
          who.skin,
        ]])
    ) {
      const at = (/** @type {number} */ r) => from + (to - from) * r;
      m.sheet((r, c) => skin(at(r), c, covered(at(r), c, suit) ? -1.2 : 0), rows, 48, fill, {
        print: print && printOf(who, (to - from) * 28, true),
      });
    }
    return leotard(m, skin, who.shirt, who.trim, suit);
  }
  m.sheet((r, c) => skin(low + (high - low) * r, c), 40, 40, who.skin);
  /** Something that lies on the skin, from one height to another at each angle. @param {(c: number) => number} from
   * @param {(c: number) => number} to @param {number} grow @param {string | ((r: number, c: number) => string)} fill @param {number} [rows] @param {number} [line] @param {import("./exercise-mesh.js").Print} [print] */
  const wear = (from, to, grow, fill, rows = 16, line = undefined, print = undefined) =>
    m.sheet(
      (r, c) => {
        const edge = r === 0 || r === 1 ? -0.5 : 0, q = r === 0 ? 0 : r === 1 ? 1 : (r * rows - 1) / (rows - 2);
        return skin(from(c) + (to(c) - from(c)) * q, c, edge || grow);
      },
      rows,
      42,
      fill,
      { line, print },
    );
  // How far around to the front (1) or the back (-1) an angle is.
  const front = (/** @type {number} */ c) => sin(c * 2 * PI);
  if (who.top !== "none") {
    const crop = who.top === "crop", neck = who.top === "tee" ? 0.045 : 0.13;
    const collar = (/** @type {number} */ c) =>
      1.045 - neck * smooth(0.45, 1, abs(front(c))) * (front(c) > 0 ? 1.15 : 0.6);
    const hem = crop ? () => 0.52 : who.covered ? () => 0.02 : () => 0.1;
    wear(
      hem,
      collar,
      0.55,
      (r) => r > 0.93 || crop && r < 0.12 ? who.trim : who.shirt,
      20,
      undefined,
      who.drag && { kind: "glitter", round: 60, long: 16 },
    );
  } else if (who.pale) {
    const color = who.pale;
    m.sheet(
      (r, c) => {
        const t = 2 * r - 1, open = 0.17 * sqrt(max(0, 1 - t * t)) + 0.0005, q = 2 * c - 1;
        return skin(0.55 + t * 0.37, 0.25 + q * open, 0.42 - 0.9 * max(abs(q), abs(t)) ** 6);
      },
      14,
      12,
      color,
      { loop: false, line: 0 },
    );
  }
  if (who.scars) {
    for (const z of [1, -1]) {
      const row = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
        at: skin(0.615 - 0.03 * sin(t * PI) + 0.012 * t, 0.25 - z * (0.03 + t * 0.085), 0.02),
        a: 0.42,
        color: blend(who.skin, "#c2506a", 0.62),
      }));
      m.tube(row, { sides: 6, line: 0 });
    }
  }
  if (who.scarf) {
    // The scarf comes down over the top of the chest.
    wear(
      (c) => 0.93 - 0.16 * max(0, front(c)) ** 2 - 0.05 * max(0, -front(c)) ** 2,
      () => 1.1,
      1.15,
      who.scarf,
    );
  }
  if (who.covered) return wear(() => -0.19, () => 0.12, 0.4, who.pants, 8);
  if (who.tights) {
    wear(() => -0.19, () => 0.24, 0.35, who.pants, 14, undefined, printOf(who, 12, true));
    return wear(() => 0.2, () => 0.29, 0.75, who.trim, 6);
  }
  if (who.suit === "briefs") {
    wear(BRIEFS.legs, () => 0.2, 0.5, who.pants, 12);
    return wear(() => 0.17, () => 0.23, 0.8, who.trim, 6);
  }
  // Shorts, with a waistband.
  wear(() => -0.19, () => 0.19, 0.75, who.pants, 10);
  wear(() => 0.15, () => 0.235, 1, who.trim, 6);
}

// ---- The head ------------------------------------------------------------------------------------------------------

/** The head turned partway to whoever is watching, the way a cartoon does, so there is a face to see.
 * @param {Frame} o @param {Camera} cam @returns {Frame} */
function turned(o, cam) {
  const x = dot(cam.to, o.f), z = dot(cam.to, o.r), much = 0.62 - 0.3 * max(0, -o.f[1]);
  const turn = much * sin(atan2(z, x)) * min(1, hypot(x, z) * 1.5);
  return {
    f: plus(times(o.f, cos(turn)), times(o.r, sin(turn))),
    u: o.u,
    r: minus(times(o.r, cos(turn)), times(o.f, sin(turn))),
  };
}
/** Places spread evenly over a ball, for curls. */
const DOTS = Array.from({ length: 46 }, (_, i) => {
  const y = 1 - (i + 0.5) / 23, r = sqrt(1 - y * y), a = i * 2.39996;
  return /** @type {V} */ ([cos(a) * r, y, sin(a) * r]);
});
/** How far out hair goes in a direction, next to the size of the head. Less than 1 is under the skin.
 * @type {Record<string, (v: V) => number>} */
const HAIR = {
  tail: ([f, u, z]) => 0.9 + 0.17 * smooth(-0.02, 0.1, -0.76 * f + 0.65 * u + 0.05 * abs(z)),
  bun: ([f, u, z]) => 0.9 + 0.17 * smooth(-0.02, 0.1, -0.76 * f + 0.65 * u + 0.05 * abs(z)),
  buzz: ([f, u]) => 0.94 + 0.085 * smooth(0.02, 0.09, -0.62 * f + 0.78 * u),
  bob: ([f, u, z]) => {
    const back = smooth(0.42, 0.1, f - 0.5 * max(0, u)) * smooth(-0.86, -0.62, u);
    return 0.9 + 0.16 * smooth(-0.02, 0.1, -0.5 * f + 0.86 * u) +
      (0.17 + 0.16 * smooth(0.3, -0.7, u)) * back * (1 - 0.35 * smooth(0.5, 1, u)) + 0.0 * z;
  },
  short: ([f, u, z]) => {
    const on = smooth(0.02, 0.14, -0.66 * f + 0.76 * u), tuft = max(0, u) ** 2 * (0.75 + 0.25 * cos(9 * z + 3 * f));
    return 0.9 + 0.16 * on + 0.27 * on * tuft * (0.6 + 0.75 * smooth(-0.6, 0.7, f));
  },
  curls: (v) => {
    const on = smooth(-0.04, 0.16, -0.62 * v[0] + 0.72 * v[1] + 0.12 * abs(v[2]) + 0.12);
    const curl = max(...DOTS.map((p) => dot(p, v)));
    return 0.88 + on * (0.3 + 0.2 * smooth(0.9, 1, curl));
  },
};

/** Something on a round head, by direction. @param {V} c @param {Frame} o @param {number} r */
const onto = (c, o, r) => (/** @type {number[]} */ v, q = 1) =>
  plus(c, times(out(o, unit(/** @type {V} */ (v))), r * q));

/** A sweatband around the head. far is how far out it is in a direction.
 * @param {Maker} m @param {V} c @param {Frame} o @param {(v: V) => number} far @param {string} color @param {number} [tilt] @param {number} [mid] */
function sweatband(m, c, o, far, color, tilt = -13, mid = 0.4) {
  const t = frame([tilt, 0, 0], o),
    high = [-0.2, -0.17, -0.1, -0.045, 0.045, 0.1, 0.17, 0.2],
    out1 = [-0.6, 0.75, 1.05, 1.1, 1.1, 1.05, 0.75, -0.6];
  m.sheet(
    (r, a) => {
      const i = Math.round(r * 7), h = mid + high[i], q = sqrt(1 - h * h), turn = -a * 2 * PI;
      const way = plus(plus(times(t.f, cos(turn) * q), times(t.r, sin(turn) * q)), times(t.u, h));
      const flat = plus(
        plus(times(t.f, cos(turn) * sqrt(1 - mid * mid)), times(t.r, sin(turn) * sqrt(1 - mid * mid))),
        times(t.u, mid),
      );
      const local = /** @type {V} */ ([dot(flat, o.f), dot(flat, o.u), dot(flat, o.r)]);
      return plus(c, times(way, far(local) + out1[i]));
    },
    7,
    64,
    (r) => r > 0.4 && r < 0.6 ? "#ffffff" : color,
  );
}

/** Swim goggles pushed up on the forehead, where the sweatband would be. They take the same things as sweatband.
 * @type {typeof sweatband} */
function goggles(m, c, o, far, color, tilt = -13, mid = 0.4) {
  const t = frame([tilt, 0, 0], o), dark = blend(color, INK, 0.3);
  /** A place on the head: how far around from the front, how high and how far out. @param {number} turn @param {number} h @param {number} out1 @returns {V} */
  const on = (turn, h, out1) => {
    const flat = (/** @type {number} */ q) =>
      plus(plus(times(t.f, cos(turn) * sqrt(1 - q * q)), times(t.r, sin(turn) * sqrt(1 - q * q))), times(t.u, q));
    const way = flat(mid), local = /** @type {V} */ ([dot(way, o.f), dot(way, o.u), dot(way, o.r)]);
    return plus(c, times(flat(h), far(local) + out1));
  };
  m.sheet(
    (r, a) =>
      on(
        -a * 2 * PI,
        mid + [-0.1, -0.085, 0, 0.085, 0.1][Math.round(r * 4)],
        [-0.6, 0.5, 0.75, 0.5, -0.6][Math.round(r * 4)],
      ),
    4,
    64,
    dark,
  );
  for (const z of [1, -1]) {
    const turn = z * 0.44, at = on(turn, mid, 0.9), f = unit(minus(on(turn, mid, 2), at));
    const r = unit(cross(f, t.u)), q = { f, u: cross(r, f), r };
    const shape = (/** @type {number} */ grow, /** @type {number} */ ahead) => (/** @type {number} */ a) =>
      plus(plus(at, times(f, ahead)), plus(times(r, cos(a) * (3.9 + grow)), times(q.u, sin(a) * (2.75 + grow))));
    const ring = shape(0, 0.5);
    m.egg(plus(at, times(f, 0.2)), q, [1.1, 2.9, 4.05], "#8fdcec", 0, 20);
    m.tube(Array.from({ length: 29 }, (_, i) => ({ at: ring(i / 14 * PI), a: 0.85, color })), { sides: 8, line: 0.35 });
    m.egg(plus(plus(at, times(f, 1.05)), plus(times(q.u, 1), times(r, -1.1))), q, [0.35, 0.55, 1], "#ffffff", 0, 8);
  }
}

/** Eyes, brows, cheeks and a mouth. up and apart say where the eyes are, and low where the mouth is.
 * @param {Maker} m @param {V} c @param {Frame} o @param {number} r
 * @param {{ eye?: number, up?: number, apart?: number, low?: number, wide?: number, cheeks?: string, brow?: string, smile?: string, blink?: number }} opts */
function face(m, c, o, r, opts) {
  const {
    eye = 2.05,
    up = -0.05,
    apart = 0.4,
    low = -0.4,
    wide = 0.22,
    cheeks = "",
    brow = "",
    smile = "smile",
    blink = 0,
  } = opts;
  const on = onto(c, o, r);
  /** A frame that lies on the face. @param {number[]} v @returns {Frame} */
  const lie = (v) => {
    const f = out(o, unit(/** @type {V} */ (v))), side = unit(cross(f, o.u));
    return { f, u: cross(side, f), r: side };
  };
  const stroke = (/** @type {number[][]} */ list, /** @type {number} */ a, color = INK, lift = 1) =>
    m.tube(list.map((v) => ({ at: on(v, lift), a, color })), { sides: 7, line: 0 });
  for (const z of [1, -1]) {
    if (cheeks) {
      const v = [0.8, low * 0.6, z * (apart + 0.3)], q = lie(v);
      m.egg(on(v, 0.965), q, [0.85, 1.25, 1.9], cheeks, 0);
    }
    const v = [0.92, up, z * apart], q = lie(v);
    if (brow) {
      stroke(
        [-1, -0.4, 0.3, 1].map((t) => [0.92, up + 0.235 + 0.035 * (1 - t * t), z * (apart + 0.02 + t * 0.12)]),
        0.5,
        brow,
        1.005,
      );
    }
    if (blink > 0.5) {
      stroke([-1, -0.5, 0, 0.5, 1].map((t) => [0.92, up - 0.09 * (1 - t * t) + 0.02, z * apart + t * 0.14]), 0.55);
      continue;
    }
    m.egg(on(v, 0.975), q, [0.85, eye * 1.34, eye], INK, 0, 16);
    const spot = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ s) =>
      m.egg(
        plus(on(v, 0.975), plus(times(q.f, 0.72), plus(times(q.u, a), times(q.r, b)))),
        q,
        [0.35, s, s],
        "#ffffff",
        0,
        10,
      );
    spot(eye * 0.5, eye * -0.26, eye * 0.42), spot(eye * -0.56, eye * 0.3, eye * 0.2);
  }
  if (smile === "smile") {
    stroke([-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map((t) => [0.93, low - 0.12 * (1 - t * t), t * wide]), 0.56);
  }
  if (smile === "grin") {
    const lip = (/** @type {number} */ t) => low + 0.06 - 0.04 * (1 - t * t),
      jaw = (/** @type {number} */ t) => low + 0.06 - 0.36 * sqrt(max(0, 1 - t ** 4));
    /** @param {number} from @param {number} to @param {string} color @param {number} lift */
    const fill = (from, to, color, lift) =>
      m.sheet(
        (a, b) => {
          const t = 1 - 2 * b, x = lip(t), y = jaw(t);
          return on([0.93, y + (x - y) * (from + (to - from) * a), t * wide * 1.15], lift);
        },
        4,
        14,
        color,
        { loop: false, line: 0 },
      );
    fill(0, 1, "#7d1f35", 1.01), fill(0.05, 0.42, "#ef7d86", 1.016), fill(0.72, 1, "#ffffff", 1.02);
    const edge = Array.from({ length: 13 }, (_, i) => 1 - i / 6);
    stroke(
      [
        ...edge.map((t) => [0.93, lip(t), t * wide * 1.15]),
        ...edge.reverse().map((t) => [0.93, jaw(t), t * wide * 1.15]),
      ],
      0.42,
      INK,
      1.01,
    );
  }
}

/** Moves a point of the hair out of an arm. @param {Bones} b @returns {(p: V, r: number) => V} r is how thick the hair is there */
const pastArms = (b) => (p, r) => {
  for (const { from, mid, to } of b.arms) {
    for (const [s, e] of [[from, mid], [mid, to]]) {
      const along = minus(e, s), t = max(0, min(1, dot(minus(p, s), along) / dot(along, along)));
      const away = minus(p, plus(s, times(along, t))), far = size(away), need = r + 3.1;
      if (far < need && far > 0.01) p = plus(p, times(away, need / far - 1));
    }
  }
  return p;
};

/** The whole head. @param {Maker} m @param {Camera} cam @param {Bones} b @param {Player} who @param {string} color
 * @param {{ blink: number, time: number }} life */
function headOf(m, cam, b, who, color, life) {
  const o = turned(b.skull, cam), c = headAt(b), sway = b.sway || /** @type {V} */ ([0, 0, 0]);
  const at = (/** @type {number[]} */ v) => plus(c, out(o, v)),
    skin = who.skin,
    pale = who.pale || "#ffffff",
    blink = life.blink,
    band = who.goggles ? goggles : sweatband;
  const lock = (/** @type {[V, number, number?][]} */ list, /** @type {string} */ fill, sides = 12) =>
    m.tube(list.map(([p, a, z = a]) => ({ at: above(p, a), a, b: z, color: fill })), { sides, ref: o.r, fine: 4 });

  if (who.kind === "swimmer") {
    const hair = who.color || INK,
      shape = HAIR[who.hair || "buzz"],
      hidden = who.scarf || who.drag || who.hair === "bob" || who.hair === "curls";
    m.egg(c, o, [R, R * 0.98, R], skin, undefined, 48);
    const big = who.hair === "curls", rows = big ? 40 : 48, cols = big ? 64 : 72;
    // Tighter where the sweatband is.
    const t = frame([-13, 0, 0]), notch = (/** @type {V} */ v) => exp(-(((dot(v, t.u) - 0.4) / 0.2) ** 2));
    const far = (/** @type {V} */ v) => {
      if (who.scarf) return R * 1.05;
      if (who.drag) return R;
      const k = shape(v), tight = 1.035;
      return R * (k > tight ? k + (tight - k) * 0.92 * notch(v) : k);
    };
    if (who.scarf) headscarf(m, c, o, R, b, who.scarf);
    else if (who.drag) {
      wig(m, c, o, R, hair, sway, who.hair, pastArms(b), (side) => {
        const arm = b.arms.find((l) => dot(minus(l.from, c), o.r) * side > 0) || b.arms[0];
        return smooth(0, 0.4, dot(unit(minus(arm.mid, arm.from)), o.u));
      });
      if (who.elf) elfEars(m, c, o, R, skin, who.elf);
      if (who.hair === "pigtails") bobbles(m, c, o, R, "#4f8df0");
    } else {m.sheet(
        (r, a) => {
          // The rows run along the hairline, so its edge is smooth.
          const p = r * PI, q = -a * 2 * PI, x = sin(p) * cos(q), y = -cos(p);
          const v = /** @type {V} */ ([0.76 * x - 0.65 * y, 0.65 * x + 0.76 * y, sin(p) * sin(q)]);
          const d = far(v), low = hidden ? smooth(0, -0.7, v[1]) * 0.35 : 0;
          return above(plus(plus(c, times(out(o, v), d)), times(sway, low)), 0.3);
        },
        rows,
        cols,
        hair,
      );}
    if (who.hair === "tail") {
      const root = at([-R * 0.8, R * 0.78, 0]), past = plus(root, times(out(o, [-0.8, 0.42, 0]), 5.4));
      // It hangs down, and lies along the floor when there's no room.
      const side = minus(past, c), lie = unit([side[0], 0, side[2]]), high = max(0, past[1] - 4);
      const drop = (/** @type {number} */ long, /** @type {number} */ q, /** @type {number} */ f) => {
        const down = min(long, high), rest = long - down;
        return plus(
          plus(plus(past, times(o.f, f * down / (long || 1))), times(lie, rest)),
          plus([0, -down, 0], times(sway, q)),
        );
      };
      lock([[root, 2.6], [plus(root, times(minus(past, root), 0.42)), 2.5]], who.trim);
      lock([[root, 1.6], [mix(root, past, 0.6), 2.5], [drop(0.4, 0.3, 0), 4], [drop(5.6, 0.6, -0.6), 4.5], [
        drop(11.6, 0.95, 0),
        3.8,
      ], [
        drop(17, 1.25, 1.6),
        2,
      ], [drop(19.4, 1.4, 2.8), 0.7]], hair);
    }
    if (who.hair === "bun" && !who.scarf) {
      const knot = at([-R * 0.62, R * 1.12, 0]);
      m.egg(knot, o, [R * 0.5, R * 0.44, R * 0.5], hair, undefined, 18);
      lock([[at([-R * 0.5, R * 0.8, 0]), 3.6], [at([-R * 0.54, R * 0.9, 0]), 3.7]], who.trim);
    }
    if (who.beard) {
      m.sheet(
        (r, a) => {
          const p = r * PI, q = -a * 2 * PI, v = /** @type {V} */ ([sin(p) * cos(q), -cos(p), sin(p) * sin(q)]);
          const mouth = hypot((v[1] + 0.42) / 0.2, v[2] / 0.36),
            jaw = -v[1] - 0.12 - 0.42 * max(0, v[0]) * (1 - abs(v[2]));
          const on = smooth(-0.02, 0.09, jaw) * smooth(-0.3, -0.05, v[0]) * smooth(0.95, 1.2, v[0] > 0 ? mouth : 2);
          return above(plus(c, times(out(o, v), R * (0.93 + 0.13 * on))), 0.3);
        },
        56,
        112,
        hair,
      );
    }
    if (!hidden) {
      for (const z of [1, -1]) {
        const ear = at([-0.6, -2, z * R * 0.99]), q = frame([0, z * 16, z * 18], o);
        m.egg(ear, q, [2, 2.8, 1.5], skin),
          m.egg(
            plus(ear, plus(times(q.r, z * 0.9), times(q.f, 0.3))),
            q,
            [1.1, 1.7, 0.9],
            blend(skin, "#b0405a", 0.34),
            0,
          );
      }
    }
    m.egg(
      at([R * 0.99, -1.9, 0]),
      o,
      [1.35, 1.15, 1.5],
      who.drag ? blend(skin, who.drag.blush, 0.3) : blend(skin, "#2b2a72", 0.12),
      0,
      16,
    );
    band(m, c, o, (v) => max(R, far(v)), color, -13, who.scarf ? 0.52 : who.drag ? 0.57 : 0.4);
    if (who.drag) return makeup(m, c, o, R, who.drag, blink, skin);
    face(m, c, o, R, {
      blink,
      smile: who.beard ? "grin" : who.smile,
      cheeks: blend(skin, "#e2506a", 0.36),
      brow: blend(hair, skin, 0.12),
      low: -0.46,
      up: -0.1,
    });
    if (who.glasses) {
      const rim = "#f4719f", on = onto(c, o, R);
      for (const z of [1, -1]) {
        const v = [0.93, -0.06, z * 0.38],
          f = out(o, unit(/** @type {V} */ (v))),
          side = unit(cross(f, o.u)),
          up = cross(side, f),
          mid = on(v, 1.1);
        // The rims bend with the face, so nothing sticks out from the side.
        const loop = Array.from({ length: 25 }, (_, i) => ({
          at: plus(
            c,
            times(
              unit(minus(plus(mid, plus(times(side, cos(i / 12 * PI) * 3.3), times(up, sin(i / 12 * PI) * 3.15))), c)),
              R * 1.1,
            ),
          ),
          a: 0.5,
          color: rim,
        }));
        m.tube(loop, { sides: 6, line: 0.2 });
        if (who.scarf) continue; // they go under it
        m.tube(
          [[0.72, -0.05, z * 0.72], [0.35, -0.05, z * 0.98], [-0.06, -0.08, z * 1.03]].map((p) => ({
            at: at(p.map((x) => x * R * 1.03)),
            a: 0.45,
            color: rim,
          })),
          { sides: 6, line: 0.2 },
        );
      }
      m.tube([-1, 0, 1].map((t) => ({ at: at([R * 1.1, -0.2 - abs(t) * 0.3, t * 1.1]), a: 0.45, color: rim })), {
        sides: 6,
        line: 0.2,
      });
    }
  }

  if (who.kind === "narwhal") {
    m.egg(c, o, [R * 1.05, R, R * 1.03], skin, undefined, 48);
    m.egg(at([4.4, -5.4, 0]), o, [7.4, 5.6, 8.9], pale, undefined, 20);
    for (
      const [f, u, z, r] of [
        [-4, 9, 4, 1.7],
        [-7, 6.6, 5.5, 1.2],
        [-8.6, 7, 0, 1.6],
        [-4, 9, -4, 1.7],
        [-7, 6.6, -5.5, 1.2],
        [-10, 2, 3, 1.3],
        [-10, 2, -3, 1.3],
      ]
    ) {
      const v = unit([f / 1.05, u, z / 1.03]);
      m.egg(
        plus(c, out(o, [v[0] * R * 1.02, v[1] * R * 0.965, v[2] * R])),
        frame([0, 0, 0], {
          f: out(o, v),
          u: unit(cross(out(o, [0.1, 0.2, 1]), out(o, v))),
          r: unit(cross(out(o, v), unit(cross(out(o, [0.1, 0.2, 1]), out(o, v))))),
        }),
        [0.6, r, r],
        who.spot || skin,
        0,
        12,
      );
    }
    // The horn, with a groove that winds around it.
    const root = at([6.4, 8.2, 0]),
      tip = at([16.4, 27.6, 0]),
      long = unit(minus(tip, root)),
      side = o.r,
      over = cross(side, long);
    m.sheet(
      (r, a) => {
        const q = -a * 2 * PI,
          wind = cos(q - r * 26),
          w = (3 * (1 - r) ** 0.9 + 0.25) * (1 + 0.1 * wind) * (r === 0 || r === 1 ? 0.01 : 1);
        return plus(mix(root, tip, r), plus(times(side, cos(q) * w), times(over, sin(q) * w)));
      },
      30,
      14,
      (r, a) => cos(a * 2 * PI + r * 26) < -0.55 ? "#dba23c" : "#fbe3a0",
    );
    band(m, c, o, () => R * 1.035, color);
    face(m, c, o, R * 1.03, {
      eye: 2.2,
      up: -0.08,
      apart: 0.5,
      low: -0.36,
      wide: 0.24,
      cheeks: "#ff9d86",
      blink,
      smile: "none",
    });
    face(m, at([4.4, -5.4, 0]), o, 7.4, { apart: 9, low: 0.12, wide: 0.34, blink: 2, smile: who.smile || "smile" });
  }

  if (who.kind === "otter" || who.kind === "sealion") {
    const otter = who.kind === "otter";
    m.egg(c, o, otter ? [R, R * 0.96, R * 1.07] : [R, R * 0.97, R], skin, undefined, 48);
    for (const z of [1, -1]) {
      if (otter) {
        const q = frame([0, z * 30, z * 20], o);
        m.egg(at([-2.4, 8.8, z * 8.4]), q, [2.2, 3.4, 3.2], skin),
          m.egg(at([-0.9, 9.2, z * 8.8]), q, [1.2, 2.1, 1.9], blend(skin, "#5a2a22", 0.5), 0);
      } else {lock(
          [[at([-1, 1.6, z * 10]), 1.5], [at([-2.6, -0.6, z * 11.6]), 1.7], [at([-4, -3.4, z * 11.8]), 1]],
          skin,
          9,
        );}
    }
    const nose = otter ? [12.6, -1.4, 0] : [14.4, -1.6, 0];
    if (otter) { for (const z of [1, -1]) m.egg(at([8.4, -4.2, z * 2.9]), o, [5, 4.1, 4.3], pale, undefined, 16); }
    else {
      m.egg(at([6.6, -2.4, 0]), o, [6.8, 5.6, 7], skin, undefined, 18);
      for (const z of [1, -1]) m.egg(at([10.4, -3.8, z * 2.3]), o, [4.2, 3.4, 3.5], pale, undefined, 16);
    }
    m.egg(
      at(otter ? [7.4, -7, 0] : [9, -6.4, 0]),
      o,
      otter ? [4.4, 2.8, 3.6] : [4, 2.4, 3],
      otter ? pale : skin,
      undefined,
      14,
    );
    m.egg(at(nose), o, [1.7, 1.5, 2.5], INK, 0, 14),
      m.egg(at([nose[0] + 1.1, nose[1] + 0.85, -0.6]), o, [0.6, 0.4, 0.8], "#ffffff", 0, 8);
    for (const z of [1, -1]) {
      for (const q of [0, 1, 2]) {
        const x = otter ? 9.4 : 11, y = (otter ? -3.6 : -3.4) - q * 1.2, w = otter ? 6.6 : 5.2;
        m.tube(
          [[x, y, z * w], [x - 0.8, y + 0.5 - q * 0.5, z * (w + 3.6)], [x - 2.4, y + 0.6 - q * 1.3, z * (w + 7)]].map((
            p,
            i,
          ) => ({ at: at(p), a: 0.28 - i * 0.07, color: INK })),
          { sides: 5, line: 0 },
        );
      }
    }
    band(m, c, o, (v) => R * (otter ? 1 + 0.06 * v[2] * v[2] : 1), color);
    face(m, c, o, R * 1.02, { eye: 2.15, up: 0.04, apart: otter ? 0.46 : 0.52, blink, smile: "none" });
  }

  if (who.kind === "shark") {
    // One smooth head: a ball that runs out to a snout, with a mouth that turns up at its ends.
    const smile = (/** @type {number} */ t) => 0.4 + 0.05 * t * t;
    const head = (/** @type {number} */ r, /** @type {number} */ a, grow = 0) => {
      const p = r * PI, q = -a * 2 * PI, f = sin(p) * cos(q), u = -cos(p), z = sin(p) * sin(q), ahead = max(0, f);
      const long = R * (f > 0 ? 1 + 0.72 * ahead * ahead : 0.98), slim = 1 - 0.2 * ahead * ahead;
      return at([f * (long + grow), u * (R * 0.97 * slim + grow) + 0.4 - 1.2 * ahead * ahead, z * (R * slim + grow)]);
    };
    m.sheet((r, a) => head(r, a), 36, 52, skin);
    m.sheet(
      (r, c) => {
        // The pale underside, up to the mouth.
        const t = min(c, 1 - c) / 0.17, top = t < 1 ? smile(t) : 0.45 - 0.13 * smooth(1, 1.7, t);
        return head(r * top, c, r > 0.99 ? -0.6 : 0.35);
      },
      12,
      32,
      pale,
      { line: 0 },
    );
    const mouth = (/** @type {number} */ t, grow = 0.5, dip = 0) => head(smile(t) - dip, 1 - t * 0.17, grow);
    const row = Array.from({ length: 15 }, (_, i) => i / 7 - 1);
    m.tube(row.map((t) => ({ at: mouth(t), a: 0.55, color: INK })), { sides: 7, line: 0 });
    for (let i = 1; i < 14; i++) {
      const t = row[i];
      m.tube([{ at: mouth(t, 0.35, 0.006), a: 0.85, b: 0.4, color: "#ffffff" }, {
        at: mouth(t, 0.5, 0.05),
        a: 0.14,
        b: 0.14,
        color: "#ffffff",
      }], { sides: 6, line: 0, ref: o.r });
    }
    for (const z of [1, -1]) {
      for (const q of [0, 1, 2]) {
        m.tube(
          [0, 0.5, 1].map((t) => ({
            at: at([
              -2.6 - q * 2.1 - sin(t * PI) * 0.6,
              1.4 - t * 5.6,
              z * (R * 0.985 - q * q * 0.32 - abs(t - 0.4) * 1.1),
            ]),
            a: 0.46,
            color: blend(skin, "#24305e", 0.6),
          })),
          { sides: 6, line: 0 },
        );
      }
      const eye = [9.6, 2.9, z * 7.4],
        f = unit(out(o, [0.5, 0.32, z * 0.8])),
        side = unit(cross(f, o.u)),
        q = { f, u: cross(side, f), r: side };
      if (blink > 0.5) {
        m.tube(
          [-1, 0, 1].map((t) => ({
            at: plus(at(eye), plus(times(side, t * 2), times(q.u, t * t * 0.7 - 0.4))),
            a: 0.55,
            color: INK,
          })),
          { sides: 6, line: 0 },
        );
      } else {
        m.egg(at(eye), q, [0.9, 2.5, 1.85], INK, 0, 16);
        m.egg(
          plus(at(eye), plus(times(f, 0.75), plus(times(q.u, 0.95), times(side, -0.45)))),
          q,
          [0.35, 0.8, 0.8],
          "#ffffff",
          0,
          10,
        );
        m.egg(
          plus(at(eye), plus(times(f, 0.75), plus(times(q.u, -1), times(side, 0.5)))),
          q,
          [0.35, 0.38, 0.38],
          "#ffffff",
          0,
          8,
        );
      }
      for (const [x, y, w, r] of [[-7, 7.6, 3.6, 1.5], [-9.6, 3.6, 4, 1.2]]) {
        const v = unit([x, y, z * w]), n1 = out(o, v), s = unit(cross(n1, o.u));
        m.egg(
          at([v[0] * R * 0.95, v[1] * R * 0.93 + 0.4, v[2] * R * 0.95]),
          { f: n1, u: cross(s, n1), r: s },
          [0.6, r, r],
          who.spot || skin,
          0,
          12,
        );
      }
    }
    band(m, at([-0.6, 0.6, 0]), o, (v) => R * (1 + 0.3 * max(0, v[0]) ** 3), color, -22, 0.46);
  }

  if (who.kind === "axolotl") {
    const pink = who.spot || "#e2587c";
    m.egg(c, o, [R, R * 0.88, R * 1.17], skin, undefined, 48);
    for (const z of [1, -1]) {
      for (const q of [0, 1, 2]) {
        const root = at([-2.6, [6, 0.6, -4.2][q], z * [9, 11.4, 10.2][q]]), wave = 0.12 * sin(life.time / 260 + q);
        const dir = out(o, unit([-0.18, [0.9, 0.3, -0.3][q] + wave, z * 0.75])), lift = out(o, [0, 0.6, 0]);
        const spine = (/** @type {number} */ t) =>
          above(plus(plus(root, times(dir, 12.5 * t)), plus(times(lift, 3 * t * t), times(sway, 0.5 * t))), 1.8);
        const up = unit(cross(dir, o.f));
        for (const t of [0.3, 0.5, 0.7, 0.88]) {
          for (const s of [1, -1]) {
            const p = spine(t), long = 4.2 - t * 1.8;
            m.tube([{ at: p, a: 0.8, color: pink }, {
              at: plus(p, plus(times(up, s * long * 0.6), times(dir, 0.9))),
              a: 0.95,
              color: pink,
            }, { at: plus(p, plus(times(up, s * long), times(dir, 2.1))), a: 0.6, color: pink }], { sides: 7 });
          }
        }
        m.tube([0, 0.35, 0.7, 1].map((t) => ({ at: spine(t), a: 1.9 - 0.7 * t, color: pink })), { sides: 9 });
      }
    }
    band(m, plus(c, times(o.u, -1)), o, (v) => R * (1 + 0.15 * v[2] * v[2]), color, -12);
    face(m, c, { f: o.f, u: times(o.u, 0.9), r: times(o.r, 1.13) }, R * 0.99, {
      eye: 2.1,
      up: -0.04,
      apart: 0.54,
      low: -0.26,
      wide: 0.3,
      cheeks: blend(skin, pink, 0.6),
      blink,
      smile: who.smile,
    });
  }
}

/** A sea creature's tail and fins. @param {Maker} m @param {Bones} b @param {Player} who */
function tailOf(m, b, who) {
  const o = b.pelvis, sway = b.sway || /** @type {V} */ ([0, 0, 0]), skin = who.skin, spot = who.spot || skin;
  // Lying on it, there is nothing to see. Face down, it lies along the legs.
  const seen = 1 - smooth(0.2, 0.6, o.f[1]) * smooth(34, 20, b.at[0].at[1]);
  if (seen < 0.05) return;
  const hang = max(0, -o.f[1]) * 7;
  const at = (/** @type {number} */ f, /** @type {number} */ u, r = 0, q = 0) =>
    above(plus(plus(plus(b.at[0].at, out(o, [f * seen, u * seen, r * seen])), times(sway, q)), [0, -hang * q, 0]), 1.6);
  /** A fin: a flat tube along points, wide and thin. @param {[V, number][]} list @param {V} ref @param {string} fill */
  const fin = (list, ref, fill) =>
    m.tube(list.map(([p, a]) => ({ at: p, a: a * seen, b: min(1.1, a) * seen, color: fill })), {
      ref,
      sides: 12,
      fine: 3,
    });
  if (who.kind === "otter") {
    // Standing, it curls out to one side and up. Face down, it lies along the legs.
    const up = smooth(0.35, 0.8, o.u[1]), side = 1 - smooth(0.3, 0.8, abs(o.r[1]));
    const lie = [[-3, 1, 0], [-7, -3, 0], [-10, -9, 0], [-11.4, -16, 0], [-12, -22, 0], [-12.8, -26.5, 0]];
    const curl = [[-3, 1, 0], [-8, -3, -2.5], [-12, -6, -7], [-14.6, -5.6, -12.4], [-15.6, -1.4, -16.4], [
      -15.4,
      3.6,
      -18,
    ]];
    const fat = [4.6, 4.6, 4.3, 3.7, 2.8, 1.4], swing = [0, 0.2, 0.4, 0.7, 1, 1.2];
    m.tube(
      lie.map(([f, u, r], i) => {
        const [F, U, Z] = curl[i], k = up * side;
        return [at(f + (F - f) * k, u + (U - u) * k, r + (Z - r) * k, swing[i]), fat[i]];
      }).map(([p, a]) => ({
        at: /** @type {V} */ (p),
        a: /** @type {number} */ (a) * seen,
        color: blend(skin, "#3a2418", 0.16),
      })),
      { fine: 3 },
    );
  }
  const stem = [[at(-3, 1), 4.6], [at(-7, -1.6, 0, 0.2), 3.7], [at(-10.4, -4.4, 0, 0.4), 2.7], [
    at(-13.4, -7.2, 0, 0.6),
    1.9,
  ]];
  if (who.kind === "shark") {
    m.tube(stem.map(([p, a]) => ({ at: /** @type {V} */ (p), a: /** @type {number} */ (a) * seen, color: skin })), {
      fine: 3,
    });
  }
  if (who.kind === "shark") {
    const up = unit(plus(times(o.f, 0.75), times(o.u, 0.4)));
    fin(
      [[at(-13, -7, 0, 0.6), 1.6], [at(-16, -3, 0, 0.7), 2.9], [at(-19.4, 2, 0, 0.9), 2], [at(-22, 6.4, 0, 1.1), 0.6]],
      up,
      skin,
    );
    fin([[at(-13, -7, 0, 0.6), 1.5], [at(-15.4, -10.6, 0, 0.7), 2.3], [at(-17.6, -14.8, 0, 1), 0.6]], up, skin);
    const top = b.at[5],
      back = (/** @type {number} */ f, /** @type {number} */ u) => above(plus(top.at, out(top.o, [f, u, 0])), 1.2);
    fin([[back(-3.4, 0), 6.4], [back(-7, -0.6), 5.4], [back(-10.6, -2), 3.6], [back(-14, -4.4), 1]], top.o.u, skin);
  }
  if (who.kind === "axolotl") {
    const spine = [[at(-3, 1), 4.2], [at(-8, -1.4, 0, 0.3), 3], [at(-13, -4.4, 0, 0.7), 1.9], [
      at(-19, -8, 0, 1.2),
      0.8,
    ]];
    m.tube(spine.map(([p, a]) => ({ at: /** @type {V} */ (p), a: /** @type {number} */ (a) * seen, color: skin })), {
      fine: 3,
    });
    fin(
      [[at(-3, 2), 5], [at(-8, -1, 0, 0.3), 6.2], [at(-13, -4, 0, 0.7), 5.6], [at(-18, -7.4, 0, 1.1), 3.6], [
        at(-21, -9.4, 0, 1.3),
        1,
      ]],
      unit(plus(times(o.f, 0.5), times(o.u, 0.9))),
      spot,
    );
  }
}

/** Finds the way out of the body. @param {Bones} b @param {Player} who @returns {(p: V, r: number) => V} */
export function outside(b, who, arms = false) {
  const { wide = 1, hips = 1, deep = 1, belly = 0 } = who, head = headAt(b), g = 0.5 + 0.5 * (who.limb || 1);
  const spine = Array.from({ length: 8 }, (_, j) => {
    const from = b.at[j].at, line = minus(b.at[j + 1].at, from);
    return { from, line, long: dot(line, line), o: b.at[j].o };
  });
  /** How far a ball has to move to be outside. @param {V} p @param {number} r @returns {V} */
  return (p, r) => {
    /** @type {V} */ let move = [0, 0, 0];
    // The trunk is a stack of ovals. In the fold of a bent one, a few are about as near, and each has its say.
    let best = Infinity, all = 0;
    const near = spine.map(({ from, line, long, o }, j) => {
      const t = min(j === 7 ? 1.4 : 1, max(j ? 0 : -1, dot(minus(p, from), line) / long)),
        v = minus(p, plus(from, times(line, t))),
        d = size(v);
      best = min(best, d);
      return { d, v, o, s: (j + t) / 8 };
    });
    for (const { d: far, v, o, s } of near) {
      const say = max(0, 1 - (far - best) / 4) ** 2;
      if (!say) continue;
      const upper = min(1, max(0, (s - 0.3) / 0.4)), w = curve(TORSO, s) * (hips + (wide - hips) * upper) + 0.6 + r;
      const d = curve(TORSO, s, 2) * deep + (s < 0.6 ? belly * 0.6 * smooth(0.6, 0.5, s) : 0) + 0.6 + r;
      const e = hypot(dot(v, o.f) / d, dot(v, o.u) / (r + 3), dot(v, o.r) / w);
      all += say;
      if (e < 1) move = plus(move, times(v, (1 / max(e, 0.2) - 1) * say));
    }
    move = times(move, 1 / all);
    for (const l of arms ? [...b.legs, ...b.arms] : b.legs) {
      const arm = l === b.arms[0] || l === b.arms[1];
      for (
        const [from, to, r0, r1] of /** @type {[V, V, number, number][]} */ (arm
          ? [[mix(l.from, l.mid, 0.2), l.mid, 4.6, 3.3], [l.mid, l.to, 3.3, 2.9]]
          : [[l.from, l.mid, 7.9, 5.6], [l.mid, l.to, 4.8, 3.8]])
      ) {
        const line = minus(to, from),
          t = min(1, max(0, dot(minus(p, from), line) / dot(line, line))),
          gap = minus(p, plus(from, times(line, t)));
        const far = size(gap), need = (r0 + (r1 - r0) * t) * g + r;
        if (far < need) {
          move = plus(move, times(gap, need / max(far, 1) - 1));
        }
      }
    }
    const gap = minus(p, head), far = size(gap), need = R + 0.8 + r;
    if (far < need) move = plus(move, times(gap, need / max(far, 1) - 1));
    return move;
  };
}
/** Moves the arms out of the body: a hand rests on a hip or a leg and an elbow goes around the ribs, instead of through them.
 * A hand that's on the floor or holds on to something stays there, and set leaves the whole arm alone. @param {Bones} b @param {Player} who */
export function tidy(b, who) {
  const away = outside(b, who), g = 0.5 + 0.5 * (who.limb || 1);
  for (const a of b.arms) {
    if (a.set) continue;
    for (let turn = 0; turn < 3; turn++) {
      let to = a.to;
      if (!a.fixed) {
        to = plus(to, times(away(plus(to, times(unit(a.end), 3.4)), 2.2 * g), 0.9));
        to = plus(to, times(away(plus(to, times(unit(a.end), 7)), 1.2 * g), 0.7));
      }
      const low = away(mix(a.mid, a.to, 0.5), 2.9 * g),
        elbow = away(a.mid, 3 * g),
        high = away(mix(a.from, a.mid, 0.72), 3.3 * g);
      // An arm that's nearly straight has no elbow to move out of the way. Turning it would only make it twitch.
      const line = unit(minus(a.to, a.from)), bend = minus(a.mid, a.from);
      const bent = size(minus(bend, times(line, dot(bend, line))));
      const push = times(plus(plus(elbow, times(low, 0.8)), times(high, 1.2)), smooth(1.5, 7, bent));
      if (!a.fixed) to = plus(to, times(low, 0.5));
      if (!size(push) && !size(minus(to, a.to))) break;
      // The elbow goes from where it would be to where it's pushed, so a light push is a small move.
      const [elbowNow] = solveLimb(a.from, to, BODY.upper, BODY.fore, a.way, 2.4);
      a.way = minus(plus(elbowNow, push), mix(a.from, to, 0.5));
      [a.mid, a.to] = solveLimb(a.from, to, BODY.upper, BODY.fore, a.way, 2.4);
    }
  }
  return b;
}

/** The whole player. color is for the sweatbands and shoes. @param {Maker} m @param {Camera} cam @param {Bones} b
 * @param {Player} who @param {string} color @param {{ blink: number, time: number }} [life] @param {V} [ball] */
export function player(m, cam, b, who, color, life = { blink: 0, time: 0 }, ball = undefined) {
  if (who.print) m.inks = [who.print[1], who.print[2]];
  trunkOf(m, b, who), tailOf(m, b, who), headOf(m, cam, b, who, color, life);
  const across = minus(b.arms[1].to, b.arms[0].to), way = size(across) > 1 ? unit(across) : times(b.chest.r, -1);
  for (const i of [0, 1]) {
    limb(m, b.legs[i], who, true, color, b.pelvis.r, b.pelvis.r, i);
    limb(m, b.arms[i], who, false, color, times(way, i ? -1 : 1), b.chest.r, i, ball);
  }
}
