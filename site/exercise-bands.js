// @ts-check
// Elastic bands and towels for the drawings on Train at home: pulled tight, around the body and never through it, with
// something at each end, such as a hand, a shoe or a door. exercise-art.js adds them to the picture.
import { blend, cross, dot, minus, mix, out, plus, size, times, unit } from "./exercise-figure.js?v=__BUILD__";
import { fist, outside, PROGRESS, RAINBOW, smooth } from "./exercise-players.js?v=__BUILD__";

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-players.js").Player} Player */
/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** A place on a band: where it is, which way its flat side is wide, and how much it is twisted into a cord, from 0 to 1.
 * @typedef {{ at: V, n: V, cord?: number }} Spot */
/** @typedef {{ list: Spot[], long: number, free: number, hands: { i: number, core: V, way: V, end: V }[], tails: Spot[][] }} Strip */

const { min, max, abs, sqrt } = Math;
/** A band's color, and its color when it is stretched. A light one is yellow and a heavy one is purple.
 * @param {{ pull?: number }} art @returns {[string, string]} */
const colorsOf = ({ pull = 0 }) => pull < 0 ? ["#f2b01e", "#ffdf80"] : pull ? ["#6b3fb5", "#ab8ee6"] : [BAND, PALE];
const BAND = "#e0218a", PALE = "#ff86c4";
export const TOWEL = "#f6c945";
/** The colors of the Progress Pride flag, for a towel. */
const FLAG = [...PROGRESS, ...RAINBOW];
/** How tall a door is next to a player who is 100. */
const DOOR = 121;

/** The shortest way between two places that stays outside the body, starting on the side it bows to. It is worked out for a
 * few points first, then for more. @param {V} p @param {V} q @param {V} bow @param {(p: V, r: number) => V} away @param {number} thick
 * @returns {V[]} */
function taut(p, q, bow, away, thick) {
  /** @type {V[]} */ let line = [p, q];
  for (const [many, rounds] of [[4, 6], [8, 7], [16, 6]]) {
    const step = (line.length - 1) / many, old = line;
    line = Array.from({ length: many + 1 }, (_, i) => {
      const x = i * step, j = min(old.length - 2, Math.floor(x)), t = i / many;
      const at = mix(old[j], old[j + 1], x - j);
      return old.length === 2 ? plus(at, times(bow, 4 * t * (1 - t))) : at;
    });
    for (let round = 0; round < rounds; round++) {
      for (let i = 1; i < many; i++) {
        const at = mix(line[i - 1], line[i + 1], 0.5), more = away(at, thick);
        line[i] = [at[0] + more[0], max(0.6, at[1] + more[1]), at[2] + more[2]];
      }
    }
  }
  return line;
}

/** What holds a band: a hand, the floor under a shoe, the sole of a foot, a door handle, or the top of a door.
 * @param {Bones} b @param {string} name @param {any} art @param {V} side the way a band goes when it would run along the arm
 * @param {V} next where it goes from here @returns {{ spots: Spot[], tail?: Spot[], hand?: Strip["hands"][0] }} */
function holdOf(b, name, art, side, next) {
  const i = name[0] === "L" ? 1 : 0, own = i ? -1 : 1;
  if (name === "R" || name === "L") {
    const l = b.arms[i], way = unit(l.end), core = plus(fist(l, i), times(way, -1.3)), pull = unit(minus(next, core));
    // Around the hand, and off it on the side that is pulled.
    const e = unit(
      plus(minus(pull, times(way, dot(pull, way))), times(minus(side, times(way, dot(side, way))), 0.45)),
    );
    // It lies flat on the hand, so it turns when it is pulled back along the arm.
    const back = dot(pull, way) ** 2, n = unit(plus(times(way, 1 - back), times(cross(e, way), back)));
    const end = plus(core, times(e, 3.9)), down = plus(core, times(e, -3.6));
    const tail = [0, 1, 2, 3].map((q) => ({
      at: plus(down, plus(times(e, -1.3 * sqrt(q)), [0, -1.9 * q, 0])),
      n: way,
    }));
    return { spots: [{ at: end, n }], tail, hand: { i, core, way, end } };
  }
  if (name.endsWith("-foot")) {
    // Under the arch. It goes in on the side the band comes from.
    const l = b.legs[i], toe = unit([l.end[0], 0, l.end[2]]), across = /** @type {V} */ ([-toe[2], 0, toe[0]]);
    const arch = plus(/** @type {V} */ ([l.to[0], 0.6, l.to[2]]), times(toe, 2.4));
    const from = (art.under || own) * 5;
    const at = (/** @type {number} */ z, y = 0) => ({ at: plus(plus(arch, times(across, z)), [0, y, 0]), n: toe });
    return {
      spots: [at(from), at(from * 0.6), at(-from * 0.6), at(-from)],
      tail: [1, 1.5, 2, 2.4].map((q) => at(-from * q)),
    };
  }
  if (name.endsWith("-sole")) {
    const l = b.legs[i],
      toe = unit(l.end),
      shin = minus(l.mid, l.to),
      up = unit(minus(shin, times(toe, dot(shin, toe))));
    const across = cross(toe, up), ball = plus(l.to, plus(times(toe, 5.4), times(up, -5.3)));
    const at = (/** @type {number} */ z, /** @type {number} */ y) => ({
      at: plus(ball, plus(times(across, z), times(up, y))),
      n: toe,
    });
    return { spots: [at(5, 2.2), at(4.2, 0.2), at(0, -0.1), at(-4.2, 0.2), at(-5, 2.2)] };
  }
  if (name === "handle") {
    const [x, z] = art.handle;
    return { spots: [{ at: [x, HANDLE, z + 5.2], n: [0, 1, 0] }] };
  }
  // Over the top of a closed door, with the knot on the other side.
  const x = art.wall - 0.7;
  return { spots: [{ at: [x, DOOR - 4, own * 2], n: [0, 0, 1] }, { at: [x, DOOR + 0.2, own * 1.6], n: [0, 0, 1] }] };
}
/** How high the door handle is. */
const HANDLE = 61;

/** Every band in a picture. @param {any} art @param {Bones} b @param {Player} who @returns {Strip[]} */
export function bandsOf(art, b, who) {
  const all = art.band || art.strap;
  if (!all) return [];
  const away = outside(b, who, true), thick = art.strap ? 1.1 : 1, [f, u, r] = art.sag || [1, 0, 0.4];
  const rough = (/** @type {string} */ name) =>
    name === "R" || name === "L"
      ? fist(b.arms[name === "L" ? 1 : 0], name === "L" ? 1 : 0)
      : holdOf(b, name, art, [0, 0, 1], [0, 0, 0]).spots[0].at;
  return all.map((/** @type {string[]} */ chain) => {
    /** @type {Strip} */ const strip = { list: [], long: 0, free: 0, hands: [], tails: [] };
    const sides = chain.map((name) => out(b.pelvis, [f, u, name[0] === "L" ? -r : r]));
    const holds = chain.map((name, j) => holdOf(b, name, art, sides[j], rough(chain[j ? j - 1 : 1])));
    holds.forEach(({ spots, tail, hand }, j) => {
      // A foot in the middle of a band is stood on from the outside in, then from the inside out.
      const turned = j && chain[j].endsWith("-foot") && j > chain.findIndex((name) => name.endsWith("-foot"))
        ? [...spots].reverse()
        : spots;
      if (j) {
        const from = strip.list[strip.list.length - 1],
          to = turned[0],
          bow = times(mix(sides[j - 1], sides[j], 0.5), 5);
        // It turns the short way round. With a quarter turn between its ends there is no short way, so it twists into a cord.
        const turn = dot(from.n, to.n),
          flip = turn < 0 ? -1 : 1,
          twist = smooth(0.5, 0.06, abs(turn)),
          line = taut(from.at, to.at, bow, away, thick);
        line.slice(1, -1).forEach((at, k) => {
          const t = (k + 1) / (line.length - 1);
          strip.list.push({
            at,
            n: unit(mix(from.n, times(to.n, flip), t)),
            cord: twist * smooth(0, 0.2, t) * smooth(1, 0.8, t),
          });
        });
        for (let k = 1; k < line.length; k++) strip.free += size(minus(line[k], line[k - 1]));
      }
      strip.list.push(...turned);
      if (hand) strip.hands.push(hand);
      if (tail && (j === 0 || j === chain.length - 1)) {
        strip.tails.push(tail.map(({ at, n }) => {
          const p = plus(at, hand ? away(at, 0.7) : [0, 0, 0]);
          return { at: [p[0], max(0.6, p[1]), p[2]], n };
        }));
      }
    });
    return strip;
  });
}

/** Adds the bands to the picture. rest is how long each one is when it is slack: a stretched band is thinner and paler.
 * @param {Maker} m @param {any} art @param {Strip[]} strips @param {number[]} rest */
export function drawBands(m, art, strips, rest) {
  strips.forEach((strip, k) => {
    const pull = min(1, max(0, strip.free / rest[k] - 1)), towel = !!art.strap;
    const color = towel ? TOWEL : blend(...colorsOf(art), pull * 0.55),
      wide = towel ? 2.9 : (1.85 - 0.6 * pull) * (1 + (art.pull || 0) * 0.3),
      flat = towel ? 0.8 : 0.62;
    const last = strip.list.length - 1;
    // The Progress Pride towel has all eleven colors, from one end to the other.
    const hue = (/** @type {number} */ i) => art.progress ? FLAG[min(10, Math.floor(i / last * 11))] : color;
    // It is gathered where a hand holds it.
    const held = (/** @type {number} */ i) => {
      const near = min(
        strip.hands.length && strip.hands[0].end === strip.list[0].at ? i : 99,
        strip.hands.some((h) => h.end === strip.list[last].at) ? last - i : 99,
      );
      return min(1, (towel ? 0.5 : 0.72) + near * 0.1);
    };
    const near = (/** @type {V} */ p) => {
      const [one, two] = [0, last].map((i) => size(minus(p, strip.list[i].at)));
      return hue(one < two ? 0 : last);
    };
    const round = sqrt(wide * flat) * 1.1;
    m.tube(
      strip.list.map(({ at, n, cord = 0 }, i) => {
        const a = wide * held(i);
        return { at, n, a: a + (round - a) * cord, b: flat + (round - flat) * cord, color: hue(i) };
      }),
      {
        sides: 12,
        fine: 2,
        round: [0.3, 0.3],
      },
    );
    for (const tail of strip.tails) {
      m.tube(tail.map(({ at, n }, i) => ({ at, n, a: wide * (0.7 + i * 0.09), b: flat, color: near(at) })), {
        sides: 10,
        fine: 2,
        round: [0.2, 0.2],
      });
    }
    for (const { core, way, end } of strip.hands) {
      // Once around the hand.
      const one = unit(minus(end, core)), two = cross(way, one);
      m.tube(
        Array.from({ length: 19 }, (_, i) => {
          const a = i / 18 * 2 * Math.PI;
          return {
            at: plus(core, plus(times(one, Math.cos(a) * 4), times(two, Math.sin(a) * 4))),
            n: way,
            a: wide * 0.72,
            b: 0.55,
            color: near(core),
          };
        }),
        { sides: 10, round: [0, 0] },
      );
    }
  });
}

/** A closed door in a wall: ahead of the player, or to their left when there is a handle to tie a band to.
 * @param {Maker} m @param {any} art */
export function wallOf(m, art) {
  const [mid, wall] = art.handle ? [art.handle[0] - 20, art.handle[1]] : [0, art.wall];
  const panel = (
    /** @type {number} */ from,
    /** @type {number} */ to,
    /** @type {number} */ low,
    /** @type {number} */ high,
    /** @type {string} */ color,
  ) =>
    m.flat(
      [[from, low], [to, low], [to, high], [from, high]].map((
        [q, y],
      ) => /** @type {V} */ (art.handle ? [mid + q, y, wall] : [wall, y, q])),
      art.handle ? [0, 0, 1] : [-1, 0, 0],
      color,
    );
  if (art.handle) panel(-90, 62, 0, 190, "#d5e6de"), panel(-90, 62, 0, 5, "#b9cfc5");
  panel(-30, 30, 0, DOOR + 5, "#b9cfc5"), panel(-25.6, 25.6, 0, DOOR + 0.7, "#8a6a45");
  panel(-24.8, 24.8, 0, DOOR, "#e6cba4");
  for (const [low, high] of [[9, 52], [68, DOOR - 9]]) {
    for (const q of [-11.5, 11.5]) panel(q - 8, q + 8, low, high, "#d9b98c");
  }
}
/** The door handle, and the knot in the band around it. @param {Maker} m @param {any} art */
export function handleOf(m, art) {
  if (!art.handle) return;
  const [x, z] = art.handle, metal = "#8d95ac";
  const at = (
    /** @type {number} */ a,
    /** @type {number} */ y,
    /** @type {number} */ q,
  ) => /** @type {V} */ ([x + a, HANDLE + y, z + q]);
  m.tube([{ at: at(0, 0, 0), a: 2.7, color: metal }, { at: at(0, 0, 0.9), a: 2.7, color: metal }], {
    round: [0.2, 0.2],
  });
  m.tube([{ at: at(0, 0, 0), a: 1.1, color: metal }, { at: at(0, 0, 5.4), a: 1.1, color: metal }], { round: [0, 0.6] });
  m.tube([{ at: at(0.6, 0, 5.2), a: 1.3, color: metal }, { at: at(-10, 0, 5.2), a: 1.15, color: metal }]);
  m.egg(at(0, 0, 5.4), { f: [1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] }, [2.5, 2.7, 2.3], colorsOf(art)[0]);
  for (const q of [-1, 1]) {
    m.tube(
      [[0, 0], [q * 1.6, -3], [q * 2.6, -6.4]].map(([a, y]) => ({
        at: at(a, y, 6.6),
        n: [1, 0, 0],
        a: 1.2,
        b: 0.5,
        color: colorsOf(art)[0],
      })),
      { sides: 8, fine: 2, round: [0.2, 0.2] },
    );
  }
}
