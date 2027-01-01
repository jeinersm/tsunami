// @ts-check
// The people in the training guides: the goalie in goal and the swimmer in Body care. They are the same cartoon team as in
// Train at home (exercise-players.js), drawn the same way (exercise-mesh.js). Here they move to wherever they're needed,
// where an exercise goes around in a loop.
import { ballOf } from "./exercise-art.js?v=__BUILD__";
import {
  blend,
  camera,
  cross,
  dot,
  frame,
  minus,
  mix,
  out,
  plus,
  size,
  skeleton,
  times,
  unit,
} from "./exercise-figure.js?v=__BUILD__";
import { maker, show } from "./exercise-mesh.js?v=__BUILD__";
import { CAST, headAt, palmOf, player, smooth, swimmerOf, tidy } from "./exercise-players.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { add, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-players.js").Player} Player */
/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** Where everything on the body should be. Everything in it is a number or a list, so one can turn into another.
 * @typedef {{ p: number[], root: number[], turn?: number, chest: number[], head: number[], arch: number[], shrug: number[],
 *   arms: number[][][], legs: number[][][] }} Pose arms are wrist, elbow, fingers and palm, and legs ankle, knee and toes */

const { sin, cos, min, max, abs, PI } = Math;
export const EVERYWHERE = [-999, 999, -999, 999];
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- Moving ----------------------------------------------------------------------------------------------------------

/** Something that goes to a pose like a spring does: quickly, a little too far, then back.
 * @param {Pose} first @param {number} speed */
export function springy(first, speed) {
  /** @type {any} */ let now = first, going = null;
  const step = (/** @type {any} */ x, /** @type {any} */ to, /** @type {any} */ v, /** @type {number} */ s) => {
    if (typeof x === "number") {
      const pull = (to - x) * speed * speed - 1.5 * speed * v;
      return [x + (v + pull * s) * s, v + pull * s];
    }
    const keys = Object.keys(x), a = /** @type {any} */ (Array.isArray(x) ? [] : {}), b = Array.isArray(x) ? [] : {};
    for (const k of keys) [a[k], b[k]] = step(x[k], to[k], v ? v[k] : 0, s);
    return [a, b];
  };
  return {
    /** @param {Pose} to @param {number} ms @returns {Pose} */
    go(to, ms) {
      if (!ms) return now = to, going = null, now;
      for (let left = min(ms, 100) / 1000; left > 0; left -= 0.012) {
        [now, going] = step(now, to, going, min(left, 0.012));
      }
      return now;
    },
  };
}
/** A hand bends back no farther than a wrist goes. @param {Bones} b */
function easyWrists(b) {
  for (const l of b.arms) {
    const fore = unit(minus(l.to, l.mid)), end = unit(l.end), along = dot(fore, end), most = -0.2;
    if (along >= most) continue;
    const side = unit(minus(end, times(fore, along)));
    l.end = plus(times(fore, most), times(side, Math.sqrt(1 - most * most)));
  }
  return b;
}
/** @param {Pose} k @param {Player} who */
export function bonesOf(k, who) {
  const a = (k.turn || 0) * PI / 180, c = cos(a), d = sin(a);
  const v = (/** @type {number[]} */ x) => /** @type {V} */ ([x[0] * c - x[2] * d, x[1], x[0] * d + x[2] * c]);
  return easyWrists(tidy(
    skeleton({
      p: v(k.p),
      root: k.turn ? [k.root[0], k.root[1], k.root[2] + k.turn, k.root[3]] : k.root,
      chest: k.chest,
      head: k.head,
      arch: k.arch[0],
      shrug: k.shrug,
      arms: k.arms.map(([to, way, end, palm, fold]) => ({
        fold,
        to: v(to),
        way: v(way),
        end: unit(v(end)),
        palm: { way: v(palm), much: 1 },
      })),
      legs: k.legs.map(([to, way, end]) => ({ to: v(to), way: v(way), end: unit(v(end)) })),
    }, who),
    who,
  ));
}

/** v turned around an axis. @param {V} v @param {V} axis @param {number} a @returns {V} */
const turned = (v, axis, a) =>
  plus(plus(times(v, cos(a)), times(cross(axis, v), sin(a))), times(axis, dot(axis, v) * (1 - cos(a))));

/** A body that goes to each pose like a spring does. On the way, no hand or elbow turns faster than someone watching can follow:
 * left alone, some of them flip over from one picture to the next.
 * @param {Pose} first @param {number} speed @param {Player} who @param {number} [most] how fast, in degrees a second */
export function mover(first, speed, who, most = 450) {
  const spring = springy(first, speed);
  let faced = first.turn || 0;
  /** @type {{ line: V, side: V | null, hand: V[] }[]} */ const last = [];
  return (/** @type {Pose} */ to, /** @type {number} */ ms) => {
    const now = spring.go(to, ms), b = bonesOf(now, who), around = (faced - (now.turn || 0)) * PI / 180;
    faced = now.turn || 0;
    const step = (/** @type {number} */ a) => min(a * (1 - Math.exp(-ms / 45)), most * ms / 1000 * PI / 180);
    const wrists = b.arms.map((l) => l.to);
    b.arms.forEach((l, i) => {
      const was = ms ? last[i] : null;
      if (was && around) { // the whole body is turning around, and that isn't the arm's own turn
        const spin = (/** @type {V} */ x) => turned(x, [0, 1, 0], around);
        was.line = spin(was.line), was.side &&= spin(was.side), was.hand = was.hand.map(spin);
      }
      // A hand that passes close to its shoulder would swing the arm around in a blink, so the arm takes its time.
      const there = unit(minus(l.to, l.from)), ahead = was ? Math.acos(max(-1, min(1, dot(was.line, there)))) : 0;
      const late = ahead - 2 * most * ms / 1000 * PI / 180, back = was ? cross(there, was.line) : there;
      if (late > 0 && size(back) > 0.0001) {
        const hold = (/** @type {V} */ x) => turned(x, unit(back), late);
        l.to = plus(l.from, hold(minus(l.to, l.from)));
        l.mid = plus(l.from, hold(minus(l.mid, l.from)));
        l.end = hold(l.end);
      }
      const line = unit(minus(l.to, l.from)), reach = minus(l.mid, l.from);
      const middle = times(line, dot(reach, line)), out = minus(reach, middle), far = size(out);
      let side = far > 0.01 ? unit(out) : null;
      if (was?.side && side) {
        // The elbow comes along with the arm first. Only what's left is a turn of its own.
        const over = cross(was.line, line), bend = size(over);
        const old = bend > 0.0001 ? turned(was.side, unit(over), Math.asin(min(1, bend))) : was.side;
        const a = Math.atan2(dot(cross(old, side), line), dot(old, side));
        side = turned(old, line, Math.sign(a) * step(abs(a)));
        l.mid = plus(l.from, plus(middle, times(side, far)));
      }
      const { way, across } = palmOf(l, i, minus(wrists[1 - i], l.to));
      let hand = [way, across, cross(way, across)];
      if (was) {
        const a = Math.acos(max(-1, min(1, (was.hand.reduce((sum, v, n) => sum + dot(v, hand[n]), 0) - 1) / 2)));
        // Which way around. For half a turn either way will do, so it goes around whatever both hands share.
        const sum = was.hand.map((v, n) => cross(v, hand[n])).reduce(plus),
          half = was.hand.map((v, n) => plus(v, hand[n]));
        const axis = size(sum) > 0.05 ? unit(sum) : unit(half.reduce((x, y) => size(y) > size(x) ? y : x));
        if (a > 0.001) hand = was.hand.map((v) => unit(turned(v, axis, step(a))));
        l.end = hand[0];
        l.bar = hand[1]; // where the thumb points, exactly
        l.palm = undefined;
      }
      last[i] = { line, side, hand };
    });
    return b;
  };
}

/** A picture that moves while it can be seen: a canvas, and lines or buttons over it. With motion turned off it holds still,
 * and is drawn again when something changes. paint gets the canvas, the time, and how long it has been since the last one.
 * @param {(page: HTMLCanvasElement, time: number, ms: number) => void} paint */
export function stage(paint) {
  const page = /** @type {HTMLCanvasElement} */ (h("canvas", { "aria-hidden": "true" }));
  const over = svg("svg", { viewBox: "0 0 200 160" }), root = h("div", { class: "ex-art guide-stage" }, page, over);
  let timer = 0, last = 0, next = 0, busy = false, drawing = false;
  /** @param {number} time @param {number} ms */
  const draw = (time, ms) => {
    const wide = Math.round(min(1200, (root.clientWidth || 320) * min(3, devicePixelRatio || 1)));
    if (page.width !== wide) page.width = wide, page.height = Math.round(wide * 0.8);
    drawing = true;
    paint(page, time, still() ? 0 : ms);
    drawing = false;
  };
  const tick = (/** @type {number} */ now) => {
    timer = 0;
    if (!root.isConnected) return;
    const box = root.getBoundingClientRect();
    if (!box.width) return; // in a part that's closed
    if (still() && !busy) return draw(0, 0);
    timer = requestAnimationFrame(tick);
    if (now < next || !busy && (box.bottom < 0 || box.top > innerHeight)) return;
    const before = performance.now();
    draw(now, last ? now - last : 16);
    last = now;
    const took = performance.now() - before;
    next = took > 12 && !busy ? now + took * 2 : 0; // a slow phone gets time for everything else
  };
  const wake = () => {
    if (drawing) return;
    next = 0; // something changed, so a slow phone draws it right away too
    timer ||= requestAnimationFrame(tick);
  };
  // It starts once it's on the page.
  new ResizeObserver(wake).observe(root);
  return {
    root,
    over,
    /** Draws again soon. */ wake,
    /** Something happens that has to be seen, such as a shot in a game. @param {boolean} yes */
    hurry(yes) {
      busy = yes;
      wake();
    },
  };
}
export const solid = maker();

// ---- The goal --------------------------------------------------------------------------------------------------------

// The picture is 200 wide and 160 high. The water is 100 up from the bottom of the pool.
export const WATER = 100;
const SCALE = 1.15, LOW = 187, RED = "#d8392f", GOLD = "#f6c945", PINK = "#f07ab0";
const PRIDE = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
/** A place in the picture as a place in the pool. near is how far in front of the goalie it is.
 * @param {number[]} spot @param {number} [near] @returns {V} */
function poolAt([x, y], near = 0) {
  const k = SCALE * 620 / (620 - near);
  return [near, 40 + (LOW - y) / k, (100 - x) / k];
}
/** The parts of the goal a shot can go to, in the picture. */
export const ZONES = [
  { at: [46, 62], name: "High left" },
  { at: [100, 54], name: "Lob" },
  { at: [154, 62], name: "High right" },
  { at: [44, 106], name: "Low left" },
  { at: [100, 98], name: "Middle" },
  { at: [156, 106], name: "Low right" },
];
/** Right beside the goalie, under their arms. They're places 6 and 7, after the ones in ZONES. */
export const BESIDE = [{ at: [77, 103], name: "Close, on the left" }, { at: [123, 103], name: "Close, on the right" }];
/** A place by its number, or a place in the picture as it is. @param {number | number[]} zone @returns {number[]} */
const zoneAt = (zone) => Array.isArray(zone) ? zone : (ZONES[zone] || BESIDE[zone - ZONES.length]).at;

/** The goalie with their hands on the surface, or reaching for a part of the goal. @param {number | number[] | null} zone
 * @param {number} time @returns {Pose} */
function saving(zone, time) {
  const bob = sin(time / 420) * 0.9, kick = time / 260;
  const T = zone === null ? null : poolAt(zoneAt(zone), 9);
  const side = T && abs(T[2]) > 12 ? Math.sign(T[2]) : 0, high = T ? max(0, T[1] - WATER) : 0, lift = high > 25;
  const z = T && side ? T[2] * (lift ? 0.34 : 0.12) : 0;
  const y = WATER - 24 + bob + (T ? lift ? high * (side ? 0.36 : 0.44) : side ? 15 : 6 : 0);
  /** @param {number} i right (0) or left */
  const arm = (i) => {
    const s = i ? -1 : 1;
    if (!T || side && side !== s) {
      const wide = T ? 30 : 25 + sin(time / 420 + i) * 1.6;
      return [[9, WATER + 4 + bob, z + s * wide], [-0.4, -0.6, s], [0.5, 0.35, s * 0.8], [0.9, -0.3, 0]];
    }
    // The hand stops short of the ball, which sits against its palm.
    if (side) {
      return [[1, T[1] - (lift ? 7 : 3), T[2] - s * (lift ? 3 : 6.5)], [-0.5, -0.4, s], [
        0.1,
        lift ? 1 : 0.5,
        s * (lift ? 0.4 : 1),
      ], [1, 0, 0]];
    }
    return [[2, T[1] - 6, s * 5.5], [-0.3, -0.6, s], [0.12, 1, -s * 0.1], [1, 0, 0]];
  };
  /** @param {number} i */
  const leg = (i) => {
    const s = i ? -1 : 1, push = side && side !== s ? 1 : 0, turn = kick + i * PI;
    return [
      [cos(turn) * 5 - 16, y - 34 - push * 8, z + s * (15 + sin(turn) * 5 + push * 10)],
      [0.3, -0.1, s],
      [0.8, -0.5, s * 0.4],
    ];
  };
  return {
    p: [-9, y, z],
    root: [T ? 4 : 13, side * (lift ? 24 : 32), 0, 0],
    chest: [T ? 0 : 6, side * (lift ? 12 : 14), 0],
    head: [T ? lift ? -16 : -4 : -17, -side * (lift ? 22 : 34), 0, 0],
    arch: [0],
    shrug: [0, lift ? 2 : 0],
    arms: [arm(0), arm(1)],
    legs: [leg(0), leg(1)],
  };
}

/** What a goalie gives away before the shot (beat-goalie.js). side is 1 when they're over to the left of the picture, and -1 to
 * the right.
 * @typedef {"light" | "deep" | "close" | "wide" | "splash" | "up" | "post" | "jump" | "sink"} Tell
 * @param {Tell} kind @param {number} side @param {number} time @returns {Pose} */
function telling(kind, side, time) {
  const body = saving(null, time), bob = sin(time / 420) * 0.9;
  /** How far over, how high their body is, how high the hands are over the water, how far apart, and how far in front. */
  const [over, lift, hands, apart, front] = {
    light: [0, 0, 4, 25, 9],
    deep: [0, -9, -26, 30, 4],
    close: [0, 7, 3, 7, 17],
    wide: [0, 0, 5, 47, 4],
    splash: [0, 2, 3, 15, 19],
    up: [side * 12, 11, 49, 15, 6],
    post: [side * 44, 0, 5, 22, 9],
    jump: [0, 25, 61, 17, 4],
    sink: [0, -7, 9, 24, 13],
  }[kind];
  const raised = hands > 30;
  /** @param {any[]} limb moved across with the body */
  const across = ([at, ...rest], up = 0) => [[at[0], at[1] + up, at[2] + over], ...rest];
  const arms = [1, -1].map((s, i) => {
    const beat = kind === "splash" ? sin(time / 55 + i * PI) * 4 : bob;
    return [
      [front, WATER + hands + beat, over + s * apart],
      raised ? [-0.3, -0.5, s] : [-0.4, -0.6, s],
      raised ? [0.15, 1, s * 0.15] : [0.5, 0.35, kind === "close" ? 0 : s * 0.8],
      raised ? [1, 0, 0] : [0.9, -0.3, 0],
    ];
  });
  return {
    ...body,
    p: [body.p[0], body.p[1] + lift, over],
    root: [raised ? 3 : kind === "deep" ? 20 : 13, 0, 0, 0],
    arms: /** @type {any} */ (arms),
    legs: /** @type {any} */ (body.legs.map((l) => across(l, lift))),
  };
}

/** A cap with ear guards, and what the goalie won. @param {Maker} m @param {Bones} b @param {string} wear @param {number} time */
function dress(m, b, wear, time) {
  const c = headAt(b), o = b.skull, R = 11.2, at = (/** @type {number[]} */ v) => plus(c, out(o, v));
  for (const z of [1, -1]) {
    m.egg(at([-0.4, -1.6, z * R * 0.97]), o, [3.9, 4.4, 1.7], RED, undefined, 18);
    m.egg(at([-0.4, -1.6, z * (R * 0.97 + 1.3)]), o, [2, 2.3, 0.8], "#ffffff", 0, 14);
    m.tube(
      [[0.4, -5, 10], [1.6, -8.6, 7.4], [2.2, -10.7, 3.6], [2.4, -11.4, 0]].map(([f, u, r]) => ({
        at: at([f, u, r * z]),
        a: 0.5,
        color: "#ffffff",
      })),
      { sides: 7, fine: 4, line: 0.4 },
    );
  }
  if (wear === "tiara" || wear === "cape") {
    const ring = (/** @type {number} */ q, /** @type {number} */ up, /** @type {number} */ wide) =>
      at([sin(q) * wide * 0.86 + 1.6, up, cos(q) * wide]);
    m.tube(
      Array.from(
        { length: 13 },
        (_, i) => ({ at: ring(i / 12 * PI, 7.4 + sin(i / 12 * PI) * 0.8, 9.2), a: 0.8, color: GOLD }),
      ),
      { sides: 8 },
    );
    for (const [i, tall] of [[2, 4], [4, 6.2], [6, 9], [8, 6.2], [10, 4]]) {
      const q = i / 12 * PI, low = ring(q, 8.2, 9.2), top = plus(ring(q, 8.2 + tall, 9.6), [0, 0, 0]);
      m.tube([{ at: low, a: 1.9, b: 0.7, color: GOLD }, { at: mix(low, top, 0.6), a: 1.1, b: 0.6, color: GOLD }, {
        at: top,
        a: 0.35,
        color: GOLD,
      }], { sides: 10, ref: [0, 0, 1] });
      m.egg(plus(top, [0, 0.5, 0]), o, [1.1, 1.1, 1.1], i === 6 ? PINK : "#ffffff", 0.4, 10);
    }
  }
  if (wear === "boa" || wear === "cape") {
    // Feathers around the neck, with both ends down the front.
    const n = b.neck, turn = b.chest, many = 10;
    /** @type {[number, number, number][]} */ const row = [];
    for (let i = -many; i <= many; i++) {
      const q = max(-1, min(1, i / 7)) * PI * 0.86, hang = max(0, abs(i) - 7);
      row.push([cos(q + PI) * 7 + min(hang, 1) * 1.4, -3 - hang * 4.4, sin(q) * 10.5 + Math.sign(i) * hang * 0.5]);
    }
    row.forEach(([f, u, r], i) => {
      const p = plus(n, out(turn, [f, u, r]));
      m.egg(p, turn, [3.3, 3.3, 3.3], PINK, undefined, 12);
      for (let j = 0; j < 8; j++) {
        const a = j * PI / 4 + i, sway = sin(time / 300 + i + j) * 0.3;
        m.egg(
          plus(p, out(turn, [j % 2 ? 2 : 0.8, sin(a) * 3.1 + sway, cos(a) * 3.1])),
          turn,
          [1.7, 1.7, 1.7],
          j % 2 ? "#ffb9d8" : PINK,
          0.45,
          8,
        );
      }
    });
  }
  if (wear === "cape") {
    const o2 = b.chest, top = mix(b.shoulders[0], b.shoulders[1], 0.5);
    PRIDE.forEach((color, i) => {
      const across = (i - 2.5) / 2.5;
      m.tube(
        [0, 0.3, 0.65, 1].map((q) => ({
          at: plus(
            top,
            out(o2, [-6 - q * 7 + sin(time / 330 + q * 3 + i * 0.5) * 1.6 * q, 1 - q * 32, across * (8 + q * 17)]),
          ),
          a: 2.1 + q * 3.4,
          b: 0.6,
          color,
        })),
        { ref: [0, 0, 1], fine: 4, sides: 10, round: [0.3, 0.3] },
      );
    });
  }
}

/** The goal and the net. @param {Maker} m */
function goal(m) {
  const x = -12, [left, right, top] = [84, -84, WATER + 66];
  const line = (/** @type {V} */ a, /** @type {V} */ b) =>
    m.tube([a, mix(a, b, 0.5), b].map((at) => ({ at, a: 0.3, color: "#a9cdd2" })), {
      sides: 5,
      line: 0,
      round: [0, 0],
    });
  for (let i = 1; i < 14; i++) line([x - 26, WATER - 4, left - i * 12], [x - 14, top - 2, left - i * 12]);
  for (let i = 0; i < 6; i++) line([x - 26 + i * 2, WATER + i * 12, left], [x - 26 + i * 2, WATER + i * 12, right]);
  for (const z of [left, right]) m.box([x - 2, WATER - 20, z - 2.4], [x + 3, top + 2.4, z + 2.4], "#ffffff", 1.6);
  m.box([x - 2, top - 2.4, right - 2.4], [x + 3, top + 2.4, left + 2.4], "#ffffff", 1.6);
}
/** The top of the water is waves, one row behind another. @param {Maker} m @param {number} x @param {number} low
 * @param {string} color @param {number} time */
function waves(m, x, low, color, time) {
  const top = Array.from({ length: 41 }, (_, i) => {
    const z = 110 - i * 5.5;
    return /** @type {V} */ ([
      x,
      WATER - low + sin(z * 0.11 + time / 700 + x) * 1.7 + sin(z * 0.05 - time / 1100) * 1.2,
      z,
    ]);
  });
  for (let i = 0; i < 40; i++) {
    const [a, b] = [top[i], top[i + 1]];
    m.flat([[x, 0, a[2]], [x, 0, b[2]], b, a], [1, 0, 0], color);
  }
  m.tube(top.map((at) => ({ at, a: 0.75, color: "#eafafa" })), { sides: 6, line: 0 });
}
/** Drops where the ball lands. @param {Maker} m @param {V} at @param {number} t from 0 to 1 */
function splash(m, at, t) {
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7, far = (3 + i % 3 * 3) * (0.4 + t), r = 1.9 * (1 - t) + 0.2;
    m.egg(
      [at[0] + sin(a) * 4, WATER + t * (1 - t) * (60 + i % 4 * 18), at[2] + cos(a) * far * 1.6],
      { f: [1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] },
      [r, r * 1.3, r],
      "#eafafa",
      0.4,
      8,
    );
  }
}

/** The goalie in goal, seen by the shooter. onDraw runs before each picture. It gets the time and can move the ball.
 * size is less than 1 to stand further back, with room around the goal. Places are still given as if it were 1.
 * @param {{ wear?: string, size?: number, onDraw?: (time: number, goal: any) => void }} [how] */
export function goalkeeper({ wear = "cap", size = 1, onDraw = () => {} } = {}) {
  // Under the cap it's the swimmer from Train at home. The cap follows the hairline.
  const who = { ...swimmerOf("mint"), goggles: false, hair: "buzz", color: RED },
    cam = camera([90, 0], SCALE * size, 100, LOW);
  const move = mover(saving(null, 0), 15, who, 700), sun = blend("#f0cb4b", "#ffffff", 0.62);
  /** @type {{ at: V, spin: number } | null} */ let ball = null;
  /** @type {{ at: V, from: number } | null} */ let wet = null;
  /** @type {number | number[] | null} */ let zone = null;
  /** @type {[Tell, number] | null} */ let tell = null;
  const it = {
    ...stage((page, time, ms) => {
      onDraw(time, it);
      const b = move(tell && zone === null ? telling(...tell, time) : saving(zone, time), ms);
      solid.clear();
      goal(solid);
      player(solid, cam, b, who, RED, { blink: (time + 900) % 3700 > 3580 ? 1 : 0, time });
      dress(solid, b, wear, time);
      waves(solid, 13, 0, "#7cc9cf", time);
      waves(solid, 30, 9, "#56b2bd", time * 1.2 + 900);
      waves(solid, 46, 21, "#3997a6", time * 1.4 + 400);
      if (ball) ballOf(solid, ball.at, frame([ball.spin, 24, 30]));
      if (tell?.[0] === "splash" && zone === null) {
        for (const s of [1, -1]) {
          splash(solid, [20, WATER, s * 15], still() ? 0.4 : (time / 420 + (s > 0 ? 0.5 : 0)) % 1);
        }
      }
      if (wet) {
        const t = (time - wet.from) / 620;
        if (t < 1) splash(solid, wet.at, t);
        else wet = null;
      }
      show(page, solid, cam, 0, solid.used, sun, EVERYWHERE);
    }),
    /** Lines or buttons for over the picture, moved to fit its size. @param {any[]} kids */
    fit: (...kids) =>
      svg("g", { transform: `translate(${100 * (1 - size)} ${LOW * (1 - size)}) scale(${size})` }, kids),
    /** Where someone clicked, as a place. @param {MouseEvent} e @returns {number[]} */
    clicked(e) {
      const box = it.over.getBoundingClientRect();
      const x = 200 * (e.clientX - box.left) / box.width, y = 160 * (e.clientY - box.top) / box.height;
      return [100 + (x - 100) / size, LOW + (y - LOW) / size];
    },
    /** Goes for a part of the goal, or back to ready. @param {number | number[] | null} to */
    reach(to) {
      zone = to;
      it.wake();
    },
    /** Shows what they give away, or nothing. @param {Tell | null} kind @param {number} [side] */
    tell(kind, side = 1) {
      tell = kind && [kind, side];
      it.wake();
    },
    /** @param {number[] | null} spot where in the picture @param {number} [near] @param {number} [spin] */
    ball(spot, near = 0, spin = 0) {
      ball = spot && { at: poolAt(spot, near), spin };
      it.wake();
    },
    /** @param {number[]} spot @param {number} near @param {number} time */
    splash(spot, near, time) {
      wet = { at: poolAt(spot, near), from: time };
    },
    /** @param {string} what */
    dress(what) {
      wear = what;
      it.wake();
    },
  };
  return it;
}

/** Where a shot is on its way to a part of the goal. t goes from 0 to 1, and past 1 it's after the goalie touched it or didn't.
 * @param {number | number[]} zone @param {number} from where it starts, across the picture @param {number} t
 * @param {boolean} skip @param {boolean | "missed"} saved "missed" is over or wide, so there's no net to stop it @returns {[number[], number, number]} where, how near, and its spin */
export function shotAt(zone, from, t, skip, saved) {
  const [x, y] = zoneAt(zone), start = 172, wet = 124, u = min(1, t);
  const near = 240 - (240 - 17) * u, across = from + (x - from) * u, spin = t * 700;
  if (t <= 1) {
    const flat = start + (y - start) * u - sin(u * PI) * (zone === 1 ? 34 : 5);
    const low = u < 0.68 ? start + (wet - start) * u / 0.68 : wet + (y - wet) * (u - 0.68) / 0.32;
    return [[across, skip ? low : flat], near, spin];
  }
  const v = t - 1;
  // Off the hands and into the water, or into the net and down.
  if (saved === "missed") return [[x + (x - 100) * v * 0.2, y + v * v * 110], 17 - v * 220, spin];
  return saved
    ? [[x + (x - 100) * v * 0.3, y - v * 26 + v * v * 210], 17 + v * 60, spin]
    : [[x, y + v * v * 150], max(-24, 17 - v * 160), 700 + v * 200];
}

/** The goalie saving shots to some parts of the goal, one after another. @param {number[]} zones
 * @param {{ skip?: boolean, wear?: string }} [how] */
export function savesDemo(zones, { skip = false, wear = "cap" } = {}) {
  const LONG = 3000;
  let landed = -1;
  const it = goalkeeper({
    wear,
    onDraw(time, goal) {
      const turn = Math.floor(time / LONG), zone = zones[turn % zones.length];
      if (still()) {
        goal.reach(zones[0]);
        return goal.ball(...shotAt(zones[0], 100, 1, skip, true));
      }
      const t = (time % LONG) / 1300 - 0.25, from = 60 + turn * 53 % 80;
      goal.reach(t > (zone === 1 ? 0.62 : 0.55) && t < 1.45 ? zone : null);
      if (t < 0 || t > 1.8) return goal.ball(null);
      const now = shotAt(zone, from, t, skip, true);
      if (now[0][1] > 124 && t > 1) {
        if (landed !== turn) goal.splash(now[0], now[1], time), landed = turn;
        return goal.ball(null);
      }
      goal.ball(...now);
    },
  });
  return it;
}

// ---- The swimmer in Body care ----------------------------------------------------------------------------------------

/** Each part of the body has something to show. @param {string} part @param {number} time @returns {Pose} */
function showing(part, time) {
  const slow = sin(time / 700), breath = sin(time / 900), t = time / 420;
  /** @param {(s: number, i: number) => number[][]} arm @param {(s: number, i: number) => number[][] | null} [leg] @param {Partial<Pose>} [more]
   * @returns {Pose} */
  const pose = (arm, leg = () => null, more = {}) => ({
    p: [0, 53.4, 0],
    root: [0, 0, 0, 0],
    turn: 0,
    chest: [0, 0, 0],
    head: [breath, slow * 2, 0, 0],
    arch: [0],
    shrug: [0, breath * 0.4],
    arms: [arm(1, 0), arm(-1, 1)],
    legs: [1, -1].map((s, i) => leg(s, i) || [[-2, 4.5, s * 8.4], [1, 0.05, s * 0.2], [1, 0, s * 0.22]]),
    ...more,
  });
  const hang = (/** @type {number} */ s) => [[5, 53, s * 17], [-1, 0, s * 0.4], [0.2, -1, 0], [0, 0, -s]];
  if (part === "head") {
    return pose((s) => s > 0 ? [[1, 107, 9], [0, 0.1, 1], [0, 0.5, -1], [0, -1, -0.3]] : hang(s), undefined, {
      head: [6 + slow * 4, 4, 0, 0],
    });
  }
  if (part === "ears") {
    return pose(
      (s) => s > 0 ? [[7, 92, 17], [0.1, -0.7, 0.7], [-0.2, 1, -0.1], [0, 0.1, -1]] : hang(s),
      undefined,
      { chest: [4, 9 + slow, 0], head: [2, 14 + slow * 3, -14, 0] },
    );
  }
  if (part === "fingers") {
    return pose((s, i) => [
      [13, 92 + sin(t * 1.4 + i * 2) * 1.6, s * 24],
      [-0.5, -1, s * 0.5],
      [0, 1, s * (0.2 + sin(t * 2.4 + i) * 0.22)],
      [1, 0, 0],
    ]);
  }
  if (part === "elbows") {
    // One arm bends and straightens in front of them.
    const bend = (1 + sin(t * 0.9)) / 2;
    return pose((s) =>
      s > 0
        ? [mix([33, 84, 19], [15, 99, 17], bend), [-0.2, -1, 0.5], mix([1, 0, 0], [-0.1, 1, 0], bend), [0, 0, -1]]
        : hang(s)
    );
  }
  // The four moves in the shoulder check.
  if (part === "overhead") {
    return pose((s) => [[1, 121 + slow, s * 12], [0.3, 0, s], [0, 1, 0], [0, 0, -s]]);
  }
  if (part === "behindHead") {
    return pose((s) => [[-7, 97, s * 6], [-0.4 + slow * 0.1, 0.1, s], [0, 0.4, -s], [1, 0, 0]]);
  }
  if (part === "upBack") {
    return pose(
      (s) => s > 0 ? [[-9, 70 + slow * 2, 2], [-0.5, -0.5, 1], [0, 1, -0.3], [-1, 0, 0]] : hang(s),
      undefined,
      { turn: 150, head: [2, 0, 0, 0] }, // turned around, so their back shows
    );
  }
  if (part === "pressOut") {
    return pose((s) => [[19, 69, s * (17 + max(0, slow) * 4)], [-0.3, -1, s * 0.1], [1, 0, s * 0.2], [0, 0, -s]]);
  }
  if (part === "back") {
    return pose((s) => [[-8.6, 63, s * 9.6], [-1, 0.1, s * 1.1], [0.1, -0.4, -s], [1, 0, 0]], undefined, {
      chest: [-13 + slow * 3, 0, 0],
      head: [-8 + slow * 3, 0, 0, 0],
      p: [3, 53.2, 0],
    });
  }
  if (part === "hips") {
    const go = sin(time / 480) * 4.2;
    return pose((s) => [[3, 62, s * 14 + go], [-0.7, 0.2, s * 1.2], [0.7, -0.6, -s * 0.5], [0, 0, -s]], undefined, {
      p: [0, 52.6, go],
      root: [0, -go * 1.6, 0, 0],
      chest: [0, go * 2, 0],
      head: [breath, go * 1.2, 0, 0],
    });
  }
  if (part === "knees") {
    // One leg of an eggbeater kick, in the air.
    return pose(
      (s) => [[8, 73 + slow, s * 30], [-0.8, -0.6, s * 0.6], [0.4, 0, s], [0, -1, 0]],
      (s) => s > 0 ? [[12 + cos(t * 1.5) * 7, 27, 17 + sin(t * 1.5) * 8], [1, 0.35, 0.5], [1, -0.25, 0.5]] : null,
      { p: [0, 53, -5], root: [0, -5, 0, 0], chest: [0, 7, 0] },
    );
  }
  // Big arm circles.
  return pose((s) => [
    [6 + cos(t) * 11, 83 + sin(t) * 13, s * 38],
    [-0.4, -0.8, s * 0.2],
    [cos(t) * 0.35, sin(t) * 0.35, s],
    [0, -1, 0],
  ]);
}

/** The swimmer in Body care, and a function to call with the part to show. @param {string} first
 * @param {(places: Record<string, number[] | null>) => void} onMove gets where each part is in the picture */
export function bodySwimmer(first, onMove) {
  const who = swimmerOf("rose"), cam = camera([66, 7], 1.14, 100, 106), move = mover(showing(first, 0), 9, who);
  let part = first, /** @type {V | null} */ before = null;
  /** The mat they stand on. @param {number} grow @param {number} y @param {string} color */
  const mat = (grow, y, color) =>
    solid.flat(
      Array.from({ length: 40 }, (_, i) => {
        const a = i / 20 * PI;
        return /** @type {V} */ ([cos(a) * (28 + grow), y, sin(a) * (40 + grow)]);
      }),
      [0, 1, 0],
      color,
    );
  const it = {
    ...stage((page, time, ms) => {
      const b = move(showing(part, time), ms), head = headAt(b);
      if (before && ms) {
        const drag = times(minus(before, head), 60 / ms), far = size(drag);
        b.sway = far > 9 ? times(drag, 9 / far) : drag;
      }
      before = head;
      solid.clear();
      mat(0, -1.5, "#4f9383"), mat(0, -0.7, "#5fa593"), mat(0, 0, "#86c5b3"), mat(-3, 0, "#97d0bf");
      const back = solid.used;
      player(solid, cam, b, who, "#5bcefa", { blink: (time + 900) % 3700 > 3580 ? 1 : 0, time });
      show(page, solid, cam, back, back, blend("#5bcefa", "#ffffff", 0.7), EVERYWHERE);
      const spot = (/** @type {V} */ v) => cam.see(v).slice(0, 2), hand = b.arms[1];
      onMove({
        shoulders: spot(b.shoulders[0]),
        head: spot(plus(head, times(b.skull.u, 10.5))),
        ears: spot(plus(head, times(cam.right, -11.6))),
        fingers: part === "back" ? null : spot(plus(hand.to, times(hand.end, 8))), // behind them
        elbows: part === "elbows" ? spot(b.arms[0].mid) : spot(b.arms[1].mid),
        back: spot(plus(b.at[3].at, times(cam.right, 8.4))),
        hips: spot(plus(b.hips[0], times(b.pelvis.f, 6))),
        knees: spot(plus(b.legs[0].mid, times(b.pelvis.f, 4))),
      });
    }),
    /** @param {string} to */
    show(to) {
      part = to;
      it.wake();
    },
  };
  return it;
}

// ---- The people in the new player guide ------------------------------------------------------------------------------

/** Someone standing, with their arms as asked. at is how far to the side they stand.
 * @param {(s: number, i: number) => number[][] | null} arm @param {number} time @param {number} at @param {Partial<Pose>} [more]
 * @returns {Pose} */
function standing(arm, time, at = 0, more = {}) {
  const breath = sin(time / 900 + at),
    side = (/** @type {number[][]} */ [[x, y, z], ...rest]) => [[x, y, z + at], ...rest];
  const hand = (/** @type {number[][]} */ [to, way, end, palm, fold = []]) =>
    side([to, way, end, palm, [0, 1, 2, 3, 4].map((f) => fold[f] || 0)]);
  return {
    p: [0, 53.4, at],
    root: [0, 0, 0, 0],
    chest: [0, 0, 0],
    head: [breath, sin(time / 1300 + at) * 3, 0, 0],
    arch: [0],
    shrug: [0, breath * 0.4],
    arms: [1, -1].map((s, i) => hand(arm(s, i) || [[5, 53, s * 17], [-1, 0, s * 0.4], [0.2, -1, 0], [0, 0, -s]])),
    legs: [1, -1].map((s) => side([[-2, 4.5, s * 8.4], [1, 0.05, s * 0.2], [1, 0, s * 0.22]])),
    ...more,
  };
}

/** Back and forth: 0, 1 and 0 again. With motion turned off, it stays at the end. @param {number} time @param {number} long */
const swing = (time, long) => still() ? 1 : 0.5 - 0.5 * cos(time / long * 2 * PI);
const FIST = [1, 1, 1, 1];
/** Signals that follow a kickout. */
const AFTER_KICKOUT = ["minor", "misconduct", "brutality"];

/** The same with the other arm. @param {Pose} pose @returns {Pose} */
const mirrored = (pose) => {
  const other = (/** @type {number[][]} */ [fold, ...rest]) => [...rest.map(([x, y, z]) => [x, y, -z]), fold];
  const [right, left] = pose.arms.map((arm) => other([arm[4], ...arm.slice(0, 4)]));
  return { ...pose, arms: [left, right] };
};

/** What the referee's arms do, over and over. One that ends in -white is for a player on White, whose own goal is the other way. They're the drawings in Appendix B of USA Water Polo's rules.
 * @param {string} signal @param {number} time @returns {Pose} */
function signalling(signal, time) {
  if (signal.endsWith("-white")) return mirrored(signalling(signal.slice(0, -6), time));
  const beat = sin(time / 260), go = still() ? 1 : min(1, max(0, (time % 2600) / 700 - 0.5));
  const round = time % 4200;
  // Hands that go around each other or cross start apart and end apart, so neither arm goes through the other or the body.
  const apart = still() ? 0 : 1 - smooth(1500, 1800, round) + smooth(3650, 3850, round);
  if (AFTER_KICKOUT.includes(signal) && !still() && round < 1300) signal = "exclusion";
  /** One arm does something, and the other hangs. @param {number[][]} arm */
  const one = (...arm) => standing((s) => s > 0 ? arm : null, time);
  /** Both do the same, each on its own side. @param {(s: number) => number[][]} arm */
  const two = (arm) => standing(arm, time);
  /** One foot moves. @param {number[]} foot @param {number[]} toes */
  const step = (foot, toes) => {
    const at = standing(() => null, time);
    return { ...at, legs: [[foot, [1, 0.2, 0.2], toes], at.legs[1]] };
  };
  const turn = still() ? 0 : time / 1000 * 2 * PI;
  switch (signal) {
    case "none":
      return standing(() => null, time);
    case "start": { // Fig. A, straight up and then down to level
      const down = still() ? 0 : max(0, min(1, (time % 2600) / 260 - 4.6));
      return one([5 + down * 20, 119 - down * 32, 22 + down * 6], [-0.4, -0.3, 1], [down, 1 - down, 0.06], [
        1 - down,
        -down,
        0,
      ], [0, 0, 0, 0, 0.45]);
    }
    case "neutral": // Fig. C, at the place first and then both thumbs
      if (!still() && time % 3600 < 1300) return one([23, 73 + beat, 6], [-0.4, -1, 0.3], [1, -0.35, 0], [0, -1, 0]);
      return two((s) => [[21, 76 + beat, s * 15], [-0.4, -0.9, s], [1, 0.1, -s * 0.3], [0.2, 0, -s], [1, 1, 1, 0]]);
    case "exclusion": // Fig. D, at the player and then out to the side
      return one(mix([24, 74, 6], [5, 88, 43], go), [-0.4, -1, 0.3], mix([1, -0.3, 0], [0.1, 0.1, 1], go), [0, -1, 0]);
    case "both": // Fig. E
      return two((s) => [
        mix([24, 74, s * 9], [5, 88, s * 43], go),
        [-0.4, -1, s * 0.3],
        mix([1, -0.3, 0], [0.1, 0.1, s], go),
        [0, -1, 0],
      ]);
    case "minor": // One hand rolls, which is new for 2027
      return one([20 + cos(turn) * 6, 75 + sin(turn) * 6, 4], [-0.4, -0.8, 1], [0.1, 0, -1], [-1, 0, 0]);
    case "misconduct": // Fig. F, the hands go around each other
      return two((s) => [
        [20 + s * cos(turn) * 6, 75 + s * sin(turn) * 6, s * (4 + apart * 9)],
        [-0.4, -0.8, s],
        [0.1, 0, -s],
        [-1, 0, 0],
      ]);
    case "brutality": { // Fig. G, crossed arms
      const q = swing(time, 1500) * 0.35;
      return two((s) => [
        mix([16 + s * 5.7, 77.9 - s * 0.9, -s * (3.6 - q)], [25, 75, s * 13], apart), // the right arm is in front
        mix([0.7, -0.95, s * 0.1], [-0.3, -1, s], apart),
        mix([0.4, 0.8, -s * 0.25], [0, 0.8, 0], apart),
        [1, 0, 0],
        FIST,
      ]);
    }
    case "penalty": // Fig. H, the hand wide open
      return one([5, 119 + beat, 22], [-0.4, -0.3, 1], [0, 1, 0.06], [1, 0, 0], [0, 0, 0, 0, 1]);
    case "two": // Fig. T
      return one([5, 119 + beat, 22], [-0.4, -0.3, 1], [0, 1, 0.06], [1, 0, 0], [1, 0, 0, 1]);
    case "goal": // Fig. I, to the middle of the pool. White scored on the left, so it's out past the picture's right
      return mirrored(one([25, 84 + beat, 34], [-0.4, -1, 0.3], [0.7, 0, 0.7], [0, -1, 0]));
    case "timeout":
      return standing(
        (s) =>
          s > 0
            ? [[19, 77, 9], [-0.3, -0.7, 1], [0, 0, -1], [0, -1, 0]]
            : [[19, 64 + beat * 0.6, -1], [-0.3, -0.8, -1], [0, 1, 0], [0, 0, 1]],
        time,
      );
    case "holding": // Fig. J, one hand around the other wrist
      return standing(
        (s) =>
          s > 0
            ? [[21, 74 + beat * 0.6, 3], [-0.4, -0.7, 1], [0.2, 1, -0.35], [1, 0, 0]]
            : [[20, 66 + beat * 0.6, -3], [-0.3, -0.7, -1], [0.3, 0.1, 1], [0.3, 0, -1], [0.7, 0.7, 0.7, 0.5]],
        time,
      );
    case "sinking": { // Fig. K, both hands push down
      const q = swing(time, 1300);
      return two((s) => [[23, 82 - q * 24, s * 13], [-0.6, 0.3, s], [1, 0, 0], [0, -1, 0]]);
    }
    case "pullback": { // Fig. L, both hands pull in to the chest
      const q = swing(time, 1100);
      return two((s) => [[28 - q * 14, 75 - q * 2, s * 12], [-0.4, -0.9, s * 0.8], [0.1, 1, 0], [-1, 0, 0]]);
    }
    case "kicking": { // Fig. M
      const q = swing(time, 1100);
      return step([-4 + q * 32, 5 + q * 17, 9], [1, 0.1 + q * 0.7, 0.1]);
    }
    case "striking": { // Fig. N, a closed fist from level
      const q = swing(time, 1000);
      return one([12 + q * 19, 80, 14 - q * 3], [-0.7, 0.1, 1], [1, 0, 0], [0, -1, 0], FIST);
    }
    case "pushing": { // Fig. O, a push away from the chest
      const q = swing(time, 1200);
      return one([12 + q * 18, 77, 13], [-0.6, -0.4, 1], [0.15, 1, 0], [1, 0, 0]);
    }
    case "impeding": { // Fig. P, one level hand over the other
      const q = swing(time, 1500);
      return standing(
        (s) =>
          s > 0
            ? [[21, 79, 17 - q * 17], [-0.4, -0.3, 1], [0.3, 0, -1], [0, -1, 0]]
            : [[20, 71, -7], [-0.4, -0.4, -1], [0.3, 0, 1], [0, -1, 0]],
        time,
      );
    }
    case "under": { // Fig. Q, one hand pushes down
      const q = swing(time, 1300);
      return one([23, 82 - q * 24, 15], [-0.6, 0.3, 1], [1, 0, 0.1], [0, -1, 0]);
    }
    case "standing": { // Fig. R, one foot up and down
      const q = swing(time, 1300);
      return step([2 + q * 5, 4.5 + q * 17, 9], [1, 0.05 - q * 0.2, 0.2]);
    }
    case "delay": { // Fig. S, a palm turned up, once or twice
      const q = swing(time, 1100);
      return one([23, 62 + q * 16, 18], [-0.6, -0.8, 0.8], [1, 0.1, 0.2], [0, 1, 0]);
    }
    case "clock": // Fig. U, circles
      return one([20, 80 + sin(turn) * 9, 22 + cos(turn) * 9], [-0.4, -0.8, 1], [0.2, 1, 0], [1, 0, 0]);
  }
  // A foul: one arm the way the ball goes next, the other to where it happened. A turnover is the same, the other way.
  const way = signal === "turnover" ? -1 : 1;
  const turned = (/** @type {number[][]} */ arm) => arm.map(([x, y, z]) => [x, y, z * way]);
  return standing(
    (s) =>
      turned(
        s === way
          ? [[5, 88 + beat, 43], [-0.4, -1, 0.3], [0.1, 0.05, 1], [0, -1, 0]]
          : [[17, 62, -30], [-0.4, 0.2, -1], [0.5, -0.8, -0.5], [0, 0, 1]],
      ),
    time,
  );
}

/** Every signal in turn, for one referee. Crossed arms come apart before the next signal starts.
 * @param {string} first @returns {(signal: string, time: number, ms: number) => Pose} */
function signals(first) {
  let shown = first, crossed = 0;
  return (signal, time, ms) => {
    if (signal !== shown && shown === "brutality") crossed = 260;
    shown = signal;
    crossed = ms ? max(0, crossed - ms) : 0;
    return crossed ? signalling("brutality", 4100) : signalling(signal, time);
  };
}

/** A stage with people standing on the pool deck. @param {string} glow the circle behind them
 * @param {(ms: number) => number} closer from 0, everyone from head to toe, to 1, only from the waist up
 * @param {(cam: import("./exercise-figure.js").Camera, time: number, ms: number) => void} people puts them in the picture */
function deck(glow, closer, people) {
  return stage((page, time, ms) => {
    const k = closer(ms), cam = camera([84, 5], 1.12 + k * 0.58, 100, 106 + k * 54);
    solid.clear();
    for (
      const [y, grow, color] of /** @type {[number, number, string][]} */ ([[-1.5, 4, "#4f9383"], [-0.5, 0, "#86c5b3"]])
    ) {
      solid.flat(
        Array.from({ length: 40 }, (_, i) => {
          const a = i / 20 * PI;
          return /** @type {V} */ ([cos(a) * (26 + grow), y, sin(a) * (62 + grow)]);
        }),
        [0, 1, 0],
        color,
      );
    }
    const back = solid.used;
    people(cam, time, ms);
    show(page, solid, cam, back, back, blend(glow, "#ffffff", 0.7), EVERYWHERE);
  });
}
const blinking = (/** @type {number} */ time, /** @type {number} */ from) => ({
  blink: (time + from) % 3700 > 3580 ? 1 : 0,
  time,
});

const ORANGE = "#f4682e", SIGN = "#1d2b36";
/** What each hand points at: the right (0) or left one, what it says, its color, and -1 or 1 for a sign that points to a side of
 * the picture. @param {string} signal @param {Bones} b @returns {[number, string, string, number][]} */
function pointing(signal, b) {
  const wide = (/** @type {number} */ i) => abs(b.arms[i].to[2] - b.arms[i].from[2]) > 17;
  const out = (
    /** @type {number} */ i,
  ) => /** @type {[number, string, string, number]} */ (wide(i)
    ? [i, "Out", ORANGE, i ? 1 : -1]
    : [i, "Player", GOLD, 0]);
  switch (signal) {
    case "foul":
      return [[0, "Attack", ORANGE, -1], [1, "Ball", GOLD, 0]];
    case "turnover":
      return [[1, "Attack", ORANGE, 1], [0, "Ball", GOLD, 0]];
    case "exclusion":
      return [out(0)];
    case "exclusion-white":
      return [out(1)];
    case "both":
      return [out(0), out(1)];
    case "goal":
      return [[1, "Middle", ORANGE, 1]];
    case "neutral":
      return b.arms[0].to[0] > 19 && b.arms[1].to[1] < 62 ? [[0, "Here", GOLD, 0]] : [];
  }
  return [];
}
/** Signs that follow the referee's hands. @param {SVGElement} over */
function signs(over) {
  const two = [0, 1].map(() => {
    const board = svg("path", { stroke: SIGN, "stroke-width": 1.2, "stroke-linejoin": "round" }),
      text = svg("text", {});
    const root = svg("g", { class: "guide-sign" }, board, text);
    add(over, root);
    return { root, board, text };
  });
  return (
    /** @type {import("./exercise-figure.js").Camera} */ cam,
    /** @type {Bones} */ b,
    /** @type {string} */ signal,
  ) => {
    const all = pointing(signal, b);
    for (const [i, { root, board, text }] of two.entries()) {
      const sign = all.find(([hand]) => hand === i);
      root.classList.toggle("showing", !!sign);
      if (!sign) continue;
      const [, words, color, way] = sign, wide = words.length * 2.6 + 6, l = b.arms[i];
      const [x, y] = cam.see(plus(l.to, times(unit(l.end), 5)));
      const at = [min(197 - wide, max(3 + wide, x)), min(150, max(10, way ? y - 15 : y + 17))];
      root.setAttribute("transform", `translate(${at[0].toFixed(1)} ${at[1].toFixed(1)})`);
      if (text.textContent === words) continue;
      text.textContent = words;
      text.setAttribute("x", way * -1.5 + "");
      board.setAttribute("fill", color);
      board.setAttribute(
        "d",
        way
          ? `M${-way * wide} -7.5H${way * (wide - 7)}L${way * wide} 0L${way * (wide - 7)} 7.5H${-way * wide}z`
          : `M${-wide} -7.5H${wide}V7.5H${-wide}z`,
      );
    }
  };
}

/** The referee, and a function to call with the name of another signal. With signs, each hand says what it points at. near comes closer, except when a foot
 * does the signal. @param {string} first @param {boolean} [near] @param {boolean} [signed] */
export function referee(first, near = false, signed = false) {
  const who = { ...CAST.honey, shirt: "#ffffff", pants: "#ffffff", trim: "#2c3870", socks: ["#ffffff"] };
  const move = mover(signalling(first, 0), 11, who), pose = signals(first);
  let signal = first;
  const close = () => near && signal !== "kicking" && signal !== "standing" ? 1 : 0;
  let k = close();
  const closer = (/** @type {number} */ ms) => k = ms ? k + (close() - k) * (1 - Math.exp(-ms / 90)) : close();
  const it = {
    ...deck("#f0cb4b", closer, (cam, time, ms) => {
      const b = move(pose(signal, time, ms), ms), c = headAt(b), o = b.skull;
      label(cam, b, signed ? signal : "");
      player(solid, cam, b, who, "#2c3870", blinking(time, 900));
      // The whistle, in their mouth the whole time.
      const at = (/** @type {number[]} */ v) => plus(c, out(o, v));
      solid.egg(at([12.6, -4.6, 0]), o, [2.6, 1.7, 1.5], GOLD, undefined, 14);
      solid.egg(at([14.2, -5.4, 0]), o, [1.7, 1.7, 1.4], GOLD, undefined, 14);
    }),
    /** @param {string} to @param {boolean} [labels] */
    show(to, labels = signed) {
      signal = to;
      signed = labels;
      it.wake();
    },
  };
  const label = signs(it.over);
  return it;
}

/** Two of the team saying hello. A third wouldn't fit in one picture: exercise-mesh.js holds 60,000 corners. */
export function welcome() {
  const team = /** @type {[Player, string, number, number][]} */ ([
    [swimmerOf("umber"), "#f0cb4b", 25, 1],
    [swimmerOf("deep"), "#f4682e", -25, -1],
  ]);
  return deck("#f07ab0", () => 0, (cam, time) => {
    team.forEach(([who, color, at, side], n) => {
      const wave = sin(time / 190 + n * 1.4) * 0.35;
      const pose = standing(
        (s) => s === side ? [[8, 101, s * 25 + wave * 7], [-0.4, -1, s], [0, 1, wave], [1, 0, 0]] : null,
        time,
        at,
        { p: [0, 53.4 + abs(sin(time / 380 + n)) * 0.8, at] },
      );
      player(solid, cam, bonesOf(pose, who), who, color, blinking(time, n * 1100));
    });
  });
}
