// @ts-check
// The drawings on Train at home: a player in still pictures of an exercise, and the same player moving when someone asks
// to see it. exercise-moves.js says how each exercise goes, exercise-figure.js works out where the body is, and
// exercise-players.js draws the player on it.
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { ART, drawingOf } from "./exercise-levels.js?v=__BUILD__";
import {
  blend,
  BODY,
  camera,
  cross,
  dot,
  frame,
  into,
  minus,
  mix,
  out,
  plus,
  size,
  skeleton,
  solveLimb,
  times,
  trunk,
  unit,
} from "./exercise-figure.js?v=__BUILD__";
import {
  BALL,
  CAST,
  fist,
  grasp,
  headAt,
  heldFrame,
  palmOf,
  player,
  PROGRESS,
  RAINBOW,
  SOCKS,
  tidy,
} from "./exercise-players.js?v=__BUILD__";
import { bandsOf, drawBands, handleOf, TOWEL, wallOf } from "./exercise-bands.js?v=__BUILD__";
import { maker, show } from "./exercise-mesh.js?v=__BUILD__";

/** @typedef {import("./exercise-mesh.js").Maker} Maker */
/** @typedef {import("./exercise-figure.js").Camera} Camera */

export { ART };
/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Bones} Bones */
/** @typedef {import("./exercise-players.js").Player} Player */
const { min, max, abs } = Math, RAD = Math.PI / 180;

// The sweatbands and shoes are the pride colors, one for each kind of exercise, with the trans flag's pink and blue for
// the last two.
const COLORS = {
  warm: "#e54a44",
  legs: "#f28a37",
  push: "#f0cb4b",
  pull: "#5aae6e",
  core: "#438bc9",
  power: "#8d61bd",
  ball: "#f5a9b8",
  mobility: "#2fb0a4",
  stretch: "#5bcefa",
};
const BELL = "#4a3f6b",
  WOOD = "#c79a6b",
  WALL = "#d5e6de",
  FRAME = "#b9cfc5",
  SHADE = "#bcd2c8";
/** Each exercise always has the same player. */
const playerOf = (/** @type {string} */ id) => {
  const { who, socks } = ART[id];
  return socks ? { ...CAST[who], socks: SOCKS[socks] } : CAST[who];
};
const colorOf = (/** @type {string} */ id) => COLORS[EXERCISES[id.split("-")[0]].group];

// ---- From poses to a moment ----------------------------------------------------------------------------------------

/** @param {any} v @returns {any[]} right and left; one pose for both is mirrored */
const both = (v) => Array.isArray(v) ? v : [v, v];
/** Where an ankle is when the ball of the foot is on the floor. @param {number[]} on x, z, height @param {number} yaw @param {number} lift */
function ankleOf([x, z, y], yaw, lift) {
  const [a, b] = [yaw * RAD, lift * RAD];
  /** @type {V} */ const toe = [Math.cos(b) * Math.cos(a), -Math.sin(b), Math.cos(b) * Math.sin(a)];
  /** @type {V} */ const up = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
  return { to: plus([x, y, z], plus(times(toe, -6.4), times(up, 2.5))), end: toe };
}
/** The forearm or shin as its own frame: along it, then the way the elbow or knee points, then across.
 * @param {"arms" | "legs"} kind @param {V} from @param {V} to @param {V} way @returns {V[]} */
function lowerOf(kind, from, to, way) {
  const [one, two] = kind === "arms" ? [BODY.upper, BODY.fore] : [BODY.thigh, BODY.shin];
  const [mid, tip] = solveLimb(from, to, one, two, way), along = unit(minus(tip, mid)), line = unit(minus(tip, from));
  const bend = unit(minus(way, times(line, dot(way, line))));
  const front = minus(times(bend, dot(along, line)), times(line, dot(along, bend)));
  return [along, front, cross(along, front)];
}
/** A pose with every point worked out twice: where it is in the room, and where it is from the shoulder or hip, so it can
 * move either way. @param {any} k @param {Player} who */
function solve(k, who) {
  const base = {
    p: k.p,
    root: [0, 0, 0, 0].map((_, i) => (k.r || [])[i] || 0),
    chest: k.c || [0, 0, 0],
    head: [0, 1, 2, 3].map((i) => (k.hd || [])[i] || 0),
    arch: k.arch || 0,
    shrug: k.sh || [0, 0],
  };
  const t = trunk({ ...base, arms: [], legs: [] }, who);
  const limb = (v, i, from, o, long) => {
    const side = i ? -1 : 1, flip = (q) => [q[0], q[1], q[2] * side];
    const out3 = {
      grip: v.grip || 0,
      hop: v.hop || 0,
      set: !!v.set,
      flat: v.flat ? 1 : 0,
      palm: v.palm && flip(v.palm),
      way: v.way ? flip(v.way) : long ? [1, 0.05, 0.12 * side] : [-1, -0.2, 0.35 * side],
    };
    /** @type {any} */ let to, end = null, on = null, fixed = true;
    if (v.on) {
      const lift = v.lift || 0, yaw = (v.yaw ?? 8) * side;
      const heel = lift < 0 ? 8.5 * Math.sin(-lift * RAD) : 0;
      on = {
        ball: [v.on[0] + 6.4 * Math.cos(yaw * RAD), v.on[1] * side + 6.4 * Math.sin(yaw * RAD), 2 + heel + (v.up || 0)],
        yaw,
        lift,
      };
      ({ to, end } = ankleOf(on.ball, yaw, lift));
    } else if (v.at) {
      to = [v.at[0], v.at[1], v.at[2] * side];
      if (v.end) end = unit([v.end[0], v.end[1], v.end[2] * side]);
    } else {
      fixed = false;
      to = plus(from, out(o, flip(v.from)));
      if (v.end) end = unit(out(o, flip(v.end)));
    }
    const way = out(o, out3.way);
    if (long && !end) {
      const shin = unit(minus(to, solveLimb(from, to, BODY.thigh, BODY.shin, way)[0])), flex = (v.flex ?? 85) * RAD;
      const ahead = unit(minus(way, times(shin, dot(way, shin))));
      end = plus(times(shin, Math.cos(flex)), times(ahead, Math.sin(flex)));
    }
    // The fingers go on from the forearm when nothing else is asked for.
    const straight = end || unit(minus(to, solveLimb(from, to, BODY.upper, BODY.fore, way)[0]));
    // A knee goes the way the toes point.
    if (on && !v.way) out3.way = into(o, plus(end, [0, 0.12, 0]));
    const near = into(o, minus(to, from));
    // How the wrist or ankle is bent.
    const bent = lowerOf(long ? "legs" : "arms", from, to, out(o, out3.way)).map((axis) => dot(straight, axis));
    return { ...out3, to, end, straight, bent, on, fixed, near };
  };
  return {
    ...base,
    ms: k.ms || 700,
    hold: k.hold || 0,
    hop: k.hop || 0,
    bow: k.bow || [0, 0, 0],
    x: k.x || 0,
    arms: both(k.arms).map((v, i) => limb(v, i, t.shoulders[i], t.chest, false)),
    legs: both(k.legs).map((v, i) => limb(v, i, t.hips[i], t.pelvis, true)),
    ball: k.ball,
    push: k.push,
    turns: k.turns,
  };
}

/** A value part of the way from one pose to the next. It slows to a stop at a pose that holds, and flows through one that
 * doesn't. */
const flow = (a, b, ma, mb, u, ms) => {
  const v = u * u, w = v * u;
  return (2 * w - 3 * v + 1) * a + (w - 2 * v + u) * ms * ma + (3 * v - 2 * w) * b + (w - v) * ms * mb;
};

// ---- Turning at an even speed --------------------------------------------------------------------------------------
// Where an elbow points, or a thumb, is worked out from where the arm is. Near some places a small move of the arm would
// turn it all the way around, and a hand flipped over in a blink. So the whole turn from one pose to the next is measured
// first, and then shared out evenly over the move.

const STEPS = 32;
/** The part of a direction that goes across a line. @param {V} v @param {V} line */
const across = (v, line) => unit(minus(v, times(line, dot(v, line))));
/** How something turns around a line while the line moves: where it would point at each step if it never turned, and how
 * far it turns in all. @param {V[]} lines @param {V[]} sides */
function turnOf(lines, sides) {
  const refs = [across(sides[0], lines[0])];
  let all = 0;
  for (let k = 1; k < lines.length; k++) {
    const line = lines[k], ref = across(refs[k - 1], line), side = minus(sides[k], times(line, dot(sides[k], line)));
    refs.push(ref);
    // Along the line, it points nowhere.
    if (size(side) < 0.08 && k < lines.length - 1) continue;
    const a = Math.atan2(dot(cross(ref, side), line), dot(ref, side)) - all;
    all += Math.atan2(Math.sin(a), Math.cos(a));
  }
  // Never the long way around.
  return { refs, all: abs(all) > 3.5 ? all - Math.sign(all) * 2 * Math.PI : all };
}
/** Where it points part of the way. @param {V[]} refs @param {V} line @param {number} u @param {number} turn @returns {V} */
function turnedTo(refs, line, u, turn) {
  const k = min(STEPS - 1, Math.floor(u * STEPS)), ref = across(mix(refs[k], refs[k + 1], u * STEPS - k), line);
  return plus(times(ref, Math.cos(turn)), times(cross(line, ref), Math.sin(turn)));
}

/** An exercise as a loop. @param {string} id */
export function loopOf(id) {
  const art = ART[id], who = playerOf(id);
  const keys = art.poses.map((k) => solve(k, who)), count = keys.length;
  const next = (i) => keys[(i + 1) % count], before = (i) => keys[(i + count - 1) % count];
  // When each pose is reached. The first is at 0.
  const reached = [0];
  for (let i = 1; i < count; i++) reached.push(reached[i - 1] + keys[i - 1].hold + keys[i].ms);
  const total = reached[count - 1] + keys[count - 1].hold + keys[0].ms;
  const slope = (i, get) => {
    const k = keys[i];
    if (k.hold || count < 3) return null;
    const a = get(before(i)), b = get(next(i)), ms = k.ms + next(i).ms;
    if (!a || !b) return null;
    return b.map((x, j) => (x - a[j]) / ms);
  };
  /** Where the loop is at a time: between which poses, and how far. @param {number} time */
  const place = (time) => {
    const t = ((time % total) + total) % total;
    let i = count - 1;
    while (i && reached[i] > t) i--;
    const a = keys[i], b = next(i), j = (i + 1) % count, ms = b.ms;
    const u = count < 2 ? 0 : max(0, min(1, (t - reached[i] - a.hold) / ms));
    const go = (get) => {
      const p = get(a), q = get(b), ma = slope(i, get), mb = slope(j, get);
      return p.map((x, d) => flow(x, q[d], ma ? ma[d] : 0, mb ? mb[d] : 0, u, ms));
    };
    return { t, a, b, i, j, u, arc: 4 * u * (1 - u), ease: u * u * (3 - 2 * u), go };
  };
  // An arm that never holds on to anything can swing a little.
  const free = [0, 1].map((s) => keys.every((k) => !k.arms[s].fixed && !k.ball));
  /** @param {number} time @param {number} [air] a little movement for breathing @param {number} [loose] 1 when it plays: the
   * chest, the head and free hands follow the hips a moment later and settle, the way people move
   * @param {number} [even] what turns at an even speed: 0 is nothing, 1 is elbows and knees, 2 is hands too */
  function moment(time, air = 0, loose = 0, even = 2) {
    const now = place(time), { t, a, b, j, u, arc, ease, go } = now;
    /** Late by a moment, and a little past the end before it settles. @param {(s: any) => number[]} get @param {number} late @param {number} over */
    const after = (get, late, over) => {
      if (!loose) return get(now);
      const one = get(place(time - late)), two = get(place(time - late * 3));
      return one.map((x, d) => x + (x - two[d]) * over);
    };
    const base = {
      p: go((k) => k.p),
      root: go((k) => k.root),
      chest: after((s) => s.go((k) => k.chest), 35, 0.12),
      head: after((s) => s.go((k) => k.head), 80, 0.2),
      arch: go((k) => [k.arch])[0],
      shrug: go((k) => k.shrug),
    };
    base.p = plus(base.p, times(b.bow, 4 * ease * (1 - ease)));
    base.p[1] += b.hop * arc;
    base.shrug = [base.shrug[0], base.shrug[1] + air * 0.35];
    base.head = [base.head[0] + air * 0.8, ...base.head.slice(1)];
    const frames = trunk({ ...base, arms: [], legs: [] }, who);
    /** Swung from the shoulder or hip, so a hand goes around in a curve, not through the body. */
    const swing = (kind, s) => ({ a, b, ease: e, go }) => {
      const p = a[kind][s], q = b[kind][s];
      const [m, n] = [unit(p.near), unit(q.near)], angle = Math.acos(max(-1, min(1, dot(m, n))));
      const long = go((k) => [size(k[kind][s].near)])[0];
      const dir = angle > 1.6
        ? unit(plus(times(m, Math.sin((1 - e) * angle)), times(n, Math.sin(e * angle))))
        : unit(go((k) => unit(k[kind][s].near)));
      return times(dir, long);
    };
    const limb = (kind, s) => {
      const p = a[kind][s], q = b[kind][s], from = kind === "arms" ? frames.shoulders[s] : frames.hips[s];
      const o = kind === "arms" ? frames.chest : frames.pelvis, get = (what) => (k) => k[kind][s][what];
      let way = out(o, go(get("way")));
      const hold = p.fixed && q.fixed;
      /** Turns the elbow or knee, once the wrist or ankle has its place. */
      const settle = () => {
        if (even && u > 0) way = out(o, steady(now, kind + s, into(o, unit(minus(to, from)))));
      };
      /** Between two poses a wrist or ankle bends from one to the other, by way of straight, so it never turns further than a
       * body can. @param {number[]} bent */
      const turned = (bent) => {
        const [along, front, side] = lowerOf(kind, from, to, way);
        return unit(plus(times(along, bent[0] + arc * 0.2), plus(times(front, bent[1]), times(side, bent[2]))));
      };
      /** @type {any} */ let to, end = null;
      if (p.on && q.on) {
        const [yaw, lift] = go((k) => k[kind][s].on ? [k[kind][s].on.yaw, k[kind][s].on.lift] : [p.on.yaw, p.on.lift]);
        const still = p.on.ball.every((x, d) => abs(x - q.on.ball[d]) < 0.01);
        const ball = still ? p.on.ball : p.on.ball.map((x, d) => x + (q.on.ball[d] - x) * ease);
        ({ to, end } = ankleOf([ball[0], ball[1], ball[2] + q.hop * arc], yaw, lift));
        settle();
      } else if (hold) {
        const still = size(minus(p.to, q.to)) < 0.01;
        to = still ? p.to : go(get("to"));
        to = [to[0], to[1] + q.hop * arc, to[2]];
        settle();
        if (p.end || q.end) end = unit(go(get("straight")));
      } else if (kind === "arms" && free[s]) {
        to = plus(from, out(o, after(swing(kind, s), 45, 0.14)));
        settle();
        if (p.end || q.end) end = turned(after((x) => x.go(get("bent")), 70, 0.2));
      } else {
        to = plus(from, out(o, swing(kind, s)(now)));
        settle();
        if (p.end || q.end) end = turned(go(get("bent")));
      }
      return {
        to,
        way,
        end: end || undefined,
        grip: p.grip + (q.grip - p.grip) * ease,
        fixed: hold,
        set: p.set || q.set,
        flat: p.flat + (q.flat - p.flat) * ease,
        palm: (p.palm || q.palm) && {
          way: p.palm && q.palm ? go(get("palm")) : p.palm || q.palm,
          much: (p.palm ? 1 - ease : 0) + (q.palm ? ease : 0),
        },
      };
    };
    const ball = Array.isArray(a.ball) && Array.isArray(b.ball)
      ? go((k) => Array.isArray(k.ball) ? k.ball : a.ball)
      : null;
    const arms = [limb("arms", 0), limb("arms", 1)];
    if (even > 1) {
      const bones = skeleton({ ...base, arms, legs: [] }, who).arms;
      arms.forEach((l, s) => {
        const line = unit(bones[s].end);
        l.thumb = u > 0 ? steady(now, "thumb" + s, line) : across(thumbsAt(now.i)[s], line);
      });
    }
    return {
      ...base,
      ball,
      arms,
      legs: [limb("legs", 0), limb("legs", 1)],
      from: a,
      next: b,
      // The pose it's in, or on its way to.
      goal: u > 0 ? j : now.i,
      u,
      arc,
      t,
      x: go((k) => [k.x])[0],
    };
  }
  /** Where both thumbs point at a moment, from where the hands are. */
  const thumbs = (m) => {
    const b = skeleton(m, who), apart = minus(b.arms[1].to, b.arms[0].to);
    const way = size(apart) > 1 ? unit(apart) : times(b.chest.r, -1);
    return b.arms.map((l, s) => ({ line: unit(l.end), side: palmOf(l, s, times(way, s ? -1 : 1)).across }));
  };
  const thumbsIn = [];
  const thumbsAt = (i) => thumbsIn[i] ||= thumbs(moment(reached[i], 0, 0, 1)).map((l) => l.side);
  /** Each turn between a pose and the next: what turns, and how. @type {Record<string, { refs: V[], all: number }>[][]} */
  const turns = [[], []];
  const turnAfter = (i, what) => {
    const hand = what.startsWith("thumb"), done = turns[hand ? 1 : 0];
    if (done[i]) return done[i][what];
    // All the arms and legs, or both hands, in one go. A hand's turn goes by its elbow's, so that comes first.
    const names = hand ? ["thumb0", "thumb1"] : ["arms0", "arms1", "legs0", "legs1"],
      lines = names.map(() => []),
      sides = names.map(() => []);
    for (let k = 0; k <= STEPS; k++) {
      const m = moment(reached[i] + keys[i].hold + next(i).ms * k / STEPS, 0, 0, hand ? 1 : 0);
      const t = hand ? null : trunk(m, who);
      const now = t
        ? names.map((name) => {
          const s = +name.slice(-1),
            kind = name.slice(0, -1),
            [o, from] = kind === "arms" ? [t.chest, t.shoulders[s]] : [t.pelvis, t.hips[s]];
          return { line: into(o, unit(minus(m[kind][s].to, from))), side: into(o, m[kind][s].way) };
        })
        : thumbs(m);
      now.forEach(({ line, side }, n) => (lines[n].push(line), sides[n].push(side)));
    }
    done[i] = Object.fromEntries(names.map((name, n) => [name, turnOf(lines[n], sides[n])]));
    return done[i][what];
  };
  /** Where an elbow, a knee or a thumb points between two poses. @param {any} now @param {string} what @param {V} line */
  const steady = ({ i, j, u, b }, what, line) => {
    const { refs, all } = turnAfter(i, what);
    const speed = (k) =>
      keys[k].hold || count < 3
        ? 0
        : (turnAfter((k + count - 1) % count, what).all + turnAfter(k, what).all) / (keys[k].ms + next(k).ms);
    return turnedTo(refs, line, u, flow(0, all, speed(i), speed(j), u, b.ms));
  };
  const bonesAt = (k) => skeleton(moment(reached[keys.indexOf(k)]), who);
  return { art, who, keys, total, reached, moment, bonesAt };
}

// ---- The picture ---------------------------------------------------------------------------------------------------

/** Named spots on the player, for bands, dumbbells and arrows. */
function spotOf(b, name, ball) {
  if (Array.isArray(name)) return name;
  const i = name[0] === "L" ? 1 : 0;
  if (name === "ball") return ball;
  if (name === "hips") return b.at[0].at;
  if (name === "chest") return b.at[7].at;
  if (name === "head") return b.head;
  if (name.endsWith("-foot")) return plus(b.legs[i].to, [1, -3.6, 0]);
  if (name.endsWith("-knee")) return b.legs[i].mid;
  if (name.endsWith("-elbow")) return b.arms[i].mid;
  if (name.endsWith("-sole")) {
    const l = b.legs[i],
      toe = unit(l.end),
      shin = minus(l.mid, l.to),
      up = unit(minus(shin, times(toe, dot(shin, toe))));
    return plus(l.to, plus(times(toe, 6), times(up, -5.6)));
  }
  return fist(b.arms[i], i);
}
/** How fast something falls, in the drawings' own size. */
const FALL = 400;
/** Where the ball is and which way it's turned: in a hand, in both hands, or on its way between two places. In the air it
 * goes in a curve, from where the hands were when they let go to where they are when they catch it.
 * @param {any} loop @param {any} m @param {any} b @param {number} [air] @param {number} [loose] @returns {{ at: V, o: any } | null} */
function ballAt(loop, m, b, air = 0, loose = 0) {
  const { keys, reached, total, who } = loop, count = keys.length, { from, next } = m;
  if (!from.ball) return null;
  const held = (/** @type {any} */ what, /** @type {any} */ bones) => {
    const [r, l] = bones.arms;
    if (what === "R") return { at: grasp(r, 0), o: heldFrame(r, 0) };
    if (what === "L") return { at: grasp(l, 1), o: heldFrame(l, 1) };
    if (what === "knees") return { at: mix(bones.legs[0].mid, bones.legs[1].mid, 0.5), o: null };
    // Against two open palms.
    if (what === "palms") return { at: plus(mix(r.to, l.to, 0.5), [BALL + 2, 5, 0]), o: null };
    if (what !== "both") return { at: what, o: null };
    // Two palms that face each other cancel out, so the ball is turned by the line from hand to hand.
    return { at: mix(grasp(r, 0), grasp(l, 1), 0.5), o: ringed(minus(l.to, r.to)) };
  };
  if (from.ball !== "air" && typeof from.ball === "string" && (m.u === 0 || from.ball === next.ball)) {
    return held(from.ball, b);
  }
  const i = keys.indexOf(from), at = (/** @type {number} */ j) => (j + count) % count;
  let one = i, two = i + 1;
  while (keys[at(one)].ball === "air") one--;
  while (keys[at(two)].ball === "air") two++;
  const start = reached[at(one)] + keys[at(one)].hold - (one < 0 ? total : 0),
    end = reached[at(two)] + (two >= count ? total : 0);
  const spot = (/** @type {number} */ j, /** @type {number} */ time) => {
    const what = keys[at(j)].ball;
    return typeof what === "string"
      ? held(what, tidy(skeleton(loop.moment(time, air, loose), who), who))
      : held(what, b);
  };
  const p = spot(one, start), q = spot(two, end), u = max(0, min(1, (m.t - start) / (end - start)));
  const up = FALL * ((end - start) / 1000) ** 2 / 2 * u * (1 - u),
    o = p.o || q.o,
    turn = (keys[at(two)].turns || 0) * 360 * u;
  // The seams are rings, the same from both ends, so the line through them takes the short way around.
  const still = p.o && q.o ? ringed(mix(p.o.u, times(q.o.u, dot(p.o.u, q.o.u) < 0 ? -1 : 1), u)) : o;
  return { at: plus(mix(p.at, q.at, u), [0, up, 0]), o: still && rolled(still, turn) };
}
/** A frame from two directions that are almost square. @param {V} f @param {V} u */
function square(f, u) {
  const one = unit(f), two = unit(minus(u, times(one, dot(u, one))));
  return { f: one, u: two, r: cross(one, two) };
}
/** A ball whose seams go around a line. @param {V} line */
const ringed = (line) => {
  const o = square(line, abs(unit(line)[1]) < 0.8 ? [0, 1, 0] : [1, 0, 0]);
  return { f: o.u, u: o.f, r: times(o.r, -1) };
};
/** Turned around the line from left to right, as a thrown ball spins. @param {{ f: V, u: V, r: V }} o @param {number} turn */
function rolled(o, turn) {
  const a = turn * RAD,
    spin = (
      /** @type {V} */ v,
    ) => /** @type {V} */ ([v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]]);
  return { f: spin(o.f), u: spin(o.u), r: spin(o.r) };
}

/** How far something loose, such as hair or a tail, is left behind as the player moves. */
function swayOf(loop, time, b) {
  const then = skeleton(loop.moment(time - 110), loop.who);
  const drag = times(plus(minus(then.head, b.head), minus(then.at[0].at, b.at[0].at)), 0.8), far = size(drag);
  return far > 9 ? times(drag, 9 / far) : drag;
}

/** The shadow on a wall of whatever is close to it, so it's clear what touches. d is 0 for a wall ahead or behind and 2 for one
 * at the side. @param {Maker} m @param {number} d @param {number} wall @param {Bones} b @param {V} [ball] */
function touches(m, d, wall, b, ball) {
  /** @type {[V, number][]} */
  const near = [...b.arms, ...b.legs].map((l) => [plus(l.to, times(l.end, 5)), 4]);
  for (const { at } of b.at) near.push([at, 9]);
  near.push([b.head, 11]);
  if (ball) near.push([ball, BALL]);
  for (const [at, big] of near) {
    const r = (big + 2.5) * min(1, 1.3 - (abs(wall - at[d]) - big) / 7);
    if (r < 1.5) continue;
    m.flat(
      Array.from({ length: 20 }, (_, i) => {
        const a = i * Math.PI / 10, across = Math.cos(a) * r, y = max(5, at[1] - 2.5 + Math.sin(a) * r);
        return /** @type {V} */ (d ? [at[0] + across, y, wall] : [wall, y, at[2] + across]);
      }),
      d ? [0, 0, 1] : [1, 0, 0],
      SHADE,
    );
  }
}
/** The mat and the walls, which are behind everything. @param {Maker} m @param {Bones} bones @param {V} [ball] */
function backdrop(m, art, reach, bones, ball) {
  if (art.wall !== undefined) {
    const at = art.wall;
    // The end near the viewer shows how thick it is, so it's clear where a hand or a foot meets it.
    const slab = (/** @type {number} */ out, /** @type {number} */ high, /** @type {string} */ color) =>
      m.box([at - (at > 0 ? out : 5), -0.5, -90], [at + (at > 0 ? 5 : out), high, art.edge ?? 21], color, 0.3);
    slab(0, 200, WALL), slab(0.7, 5, FRAME);
    if (art.shut) wallOf(m, art);
    touches(m, 0, at, bones, ball);
  }
  if (art.handle) wallOf(m, art);
  if (art.side !== undefined) {
    const at = art.side;
    m.flat([[-120, 0, at], [120, 0, at], [120, 190, at], [-120, 190, at]], [0, 0, 1], WALL);
    touches(m, 2, at, bones, ball);
    m.flat([[-120, 0, at], [120, 0, at], [120, 5, at], [-120, 5, at]], [0, 0, 1], FRAME);
  }
  if (art.bare) return;
  const { x, z, across } = reach, [a, b] = across ? [21, 56] : [58, 21];
  // Round corners.
  const sheet = (grow, y, color) => {
    const c = 5 + min(0, grow), list = [];
    for (let i = 0; i < 24; i++) {
      const q = (Math.floor(i / 6) + (i % 6) / 5) * Math.PI / 2, s = Math.floor(i / 6);
      const [i1, j1] = [s === 0 || s === 3 ? 1 : -1, s < 2 ? 1 : -1];
      list.push(
        /** @type {V} */ ([x + i1 * (a + grow - c) + Math.cos(q) * c, y, z + j1 * (b + grow - c) + Math.sin(q) * c]),
      );
    }
    m.flat(list, [0, 1, 0], color);
  };
  sheet(0, -1.5, "#4f9383"), sheet(0, -0.7, "#5fa593"), sheet(0, 0, "#86c5b3"), sheet(-3, 0, "#97d0bf");
  if (art.line) m.flat([[-20, 0, -1], [20, 0, -1], [20, 0, 1], [-20, 0, 1]], [0, 1, 0], "#ffffff");
}
/** The boxes that a chair is made of: its seat, its back and its legs. chair is how far along its front or back edge is,
 * where its back is, how high the seat is and how far out its middle is. The back is ahead (1), behind (-1), on the far
 * side (0) or on the near side (2). With null it's a stool. @param {[number, number | null, number, number?]} chair
 * @returns {{ low: V, high: V, soft: number }[]} */
export function chairOf([x, side, top, out = 0]) {
  const list = [], [near, far] = [out + 13, out - 13];
  const part = (/** @type {V} */ low, /** @type {V} */ high, soft = 1.2) => list.push({ low, high, soft });
  part([x, top - 4, far], [x + 26, top, near], 1.8);
  for (const q of [x + 1, x + 21.5]) {
    for (const r of [far + 1, near - 4]) part([q, 0, r], [q + 3.4, top - 2, r + 3.4]);
  }
  if (side === null) return list;
  if (side === 1 || side === -1) {
    const post = side > 0 ? x + 23 : x;
    for (const r of [far + 1, near - 4]) part([post, top - 2, r], [post + 3, top + 31, r + 3]);
    part([post, top + 18, far], [post + 3, top + 31, near], 1.5);
  } else {
    const post = side ? near - 3 : far;
    for (const q of [x + 1, x + 21.5]) part([q, top - 2, post], [q + 3, top + 31, post + 3]);
    part([x, top + 18, post], [x + 26, top + 31, post + 3], 1.5);
  }
  return list;
}
/** Furniture, pillows and rolled towels. @param {Maker} m */
function furniture(m, art) {
  if (art.chair) { for (const { low, high, soft } of chairOf(art.chair)) m.box(low, high, WOOD, soft); }
  if (art.counter) {
    // A kitchen counter: how far along its edge is, and how high.
    const [x, top] = art.counter;
    m.box([x + 3, 0, -34], [x + 26, top - 3, 34], "#f3ead9", 0.8);
    for (const z of [-17, 17]) {
      m.box([x + 2.2, 9, z - 15], [x + 3.4, top - 7, z + 15], "#e4d6bd", 0.6);
      m.tube([-5, 5].map((q) => ({ at: [x + 1.4, top - 12, z + q], a: 0.8, color: "#8d95ac" })), { sides: 8 });
    }
    m.box([x, top - 3.4, -36], [x + 28, top, 36], "#6b7a99", 1.2);
  }
  if (art.log) {
    // A rolled towel: how far along, how thick, how far out, half its length, and whether it lies along the mat.
    const [x, r, out = 0, half = 25, along = 0] = art.log;
    const at = (/** @type {number} */ q) => /** @type {V} */ (along ? [x + q, r, out] : [x, r, out + q]);
    m.tube([-half, half].map((q) => ({ at: at(q), a: r, color: TOWEL })), { sides: 18, round: [0.12, 0.12] });
    for (const q of [0.62, 0.3]) {
      m.tube([half + 0.2, half + 0.6].map((z) => ({ at: at(z), a: r * q, color: q > 0.5 ? "#dba52b" : TOWEL })), {
        round: [0, 0.1],
        line: 0.4,
      });
    }
  }
  // Pillows and folded towels: how far along, how far out, how long, how wide and how thick.
  for (const [x, z, long, wide, high, towel] of pillowsOf(art)) {
    m.box([x - long, 0, z - wide], [x + long, high * 2, z + wide], towel ? TOWEL : PILLOW, high);
  }
}
/** @returns {number[][]} */
const pillowsOf = ({ pillow }) => !pillow ? [] : Array.isArray(pillow[0]) ? pillow : [pillow];
const PILLOW = "#f4f6fd";
/** A towel with the Progress Pride flag, on a bar on the wall at the side. The arrow starts on the left for whoever is
 * watching. @param {Maker} m @param {number} x its middle @param {number} y its top @param {number} z the wall */
function towelOn(m, x, y, z) {
  const wide = 34, high = 23, band = 3.1, tip = 6.4;
  /** A place on it: how far from the left, and how far up. @returns {V} */
  const at = (/** @type {number} */ a, /** @type {number} */ b, near = 0) => [
    x + wide / 2 - a,
    y - high + b,
    z - 2.3 - near - (1 - b / high) * (0.5 + 0.55 * Math.sin(a * 0.62)),
  ];
  const arrow = (/** @type {number} */ k, /** @type {number} */ b) => max(0, tip + k * band - abs(b - high / 2));
  /** One color, from one edge to another. @param {(b: number) => number} from @param {(b: number) => number} to */
  const part = (from, to, low, top, color) =>
    m.sheet(
      (r, c) => {
        const b = low + (top - low) * r;
        return at(from(b) + (to(b) - from(b)) * c, b, 0.5);
      },
      12,
      12,
      color,
      { loop: false, line: 0 },
    );
  m.sheet((r, c) => at(wide * c, high * r), 12, 24, "#ffffff", { loop: false });
  PROGRESS.forEach((color, k) => part(k ? (b) => arrow(k - 1, b) : () => 0, (b) => arrow(k, b), 0, high, color));
  RAINBOW.forEach((color, k) => part((b) => arrow(4, b), () => wide, high * (5 - k) / 6, high * (6 - k) / 6, color));
  const rail = (/** @type {number} */ q) => /** @type {V} */ ([x + q, y, z - 2.6]);
  m.tube([-19.5, 19.5].map((q) => ({ at: rail(q), a: 1, color: "#aab2c6" })), { sides: 10 });
  for (const q of [-18, 18]) {
    m.tube([rail(q), /** @type {V} */ ([x + q, y, z - 0.2])].map((p) => ({ at: p, a: 0.9, color: "#8d95ac" })), {
      sides: 8,
    });
  }
}
/** A doorway, a post or a goal. They are too tall for a shadow. @param {Maker} m */
function frames(m, art) {
  if (art.towel) towelOn(m, art.towel[0], art.towel[1], art.side);
  if (art.door) {
    const [x, z, wide = 6] = art.door;
    for (const q of [z, z - 70]) m.box([x, 0, q], [x + wide, 150, q + wide], FRAME, 0.8);
    // The wall on the far side, so it reads as a doorway. On the near side it would hide the hand.
    m.box([x + wide * 0.2, 0, z - 160], [x + wide * 0.8, 150, z - 70], WALL, 0.3);
  }
  if (art.goal) {
    for (const q of [-54, 50]) m.box([-22, 0, q], [-18, 98, q + 4], "#ffffff", 1.4);
    m.box([-22, 94, -54], [-18, 98, 54], "#ffffff", 1.4);
  }
}

/** Where the camera stands, so the whole exercise fits. @type {Map<string, any>} */
const views = new Map();
function viewOf(id) {
  const known = views.get(id);
  if (known) return known;
  const loop = loopOf(id), { art, who, total } = loop, cam = camera(art.cam, 1, 0, 0);
  let [left, right, top, bottom] = [1e9, -1e9, 1e9, -1e9];
  const seen = (/** @type {V} */ p, r = 0) => {
    if (p[1] < (art.near || -99)) return;
    const [x, y] = cam.see(p);
    left = min(left, x - r);
    right = max(right, x + r);
    top = min(top, y - r);
    bottom = max(bottom, y + r);
  };
  const low = [1e9, -1e9, 1e9, -1e9];
  for (let i = 0; i < 24; i++) {
    const m = loop.moment(total * i / 24), b = skeleton(m, who), move = /** @type {V} */ ([-m.x, 0, 0]);
    seen(plus(headAt(b), move), who.kind === "axolotl" ? 21 : 17);
    if (who.kind === "narwhal") seen(plus(plus(headAt(b), out(b.skull, [15, 28, 0])), move), 3);
    for (const l of b.arms) seen(plus(plus(l.to, times(unit(l.end), 7)), move), 2), seen(plus(l.mid, move), 3);
    for (const l of b.legs) {
      const tip = plus(l.to, times(unit(l.end), 9));
      seen(plus(tip, move), 2), seen(plus(l.mid, move), 4), seen(plus(l.to, move), 4);
      for (const p of [l.to, l.mid]) {
        if (p[1] < 12) {
          low[0] = min(low[0], p[0]),
            low[1] = max(low[1], p[0]),
            low[2] = min(low[2], p[2]),
            low[3] = max(low[3], p[2]);
        }
      }
    }
    for (const l of b.arms) {
      if (l.to[1] < 12) {
        low[0] = min(low[0], l.to[0]),
          low[1] = max(low[1], l.to[0]),
          low[2] = min(low[2], l.to[2]),
          low[3] = max(low[3], l.to[2]);
      }
    }
    for (const q of b.at) seen(plus(q.at, move), 8);
    if (m.p[1] < 26) {
      low[0] = min(low[0], b.head[0], m.p[0]), low[1] = max(low[1], b.head[0], m.p[0]);
      low[2] = min(low[2], b.head[2] - 7, m.p[2] - 7), low[3] = max(low[3], b.head[2] + 7, m.p[2] + 7);
    }
    const ball = ballAt(loop, m, b);
    if (ball) seen(ball.at, 8);
    if (art.bells) { for (const a of b.arms) seen(a.to, 9); }
  }
  if (art.chair) {
    for (const { low, high } of chairOf(art.chair)) seen(low), seen(high), seen([low[0], low[1], high[2]]);
  }
  if (art.counter) seen([art.counter[0] + 16, 0, 20]), seen([art.counter[0] + 16, art.counter[1], 0]);
  if (art.wall) seen([art.wall + (art.wall > 0 ? 5 : -5), 30, 0]);
  if (art.goal) seen([-20, 98, 54], 3), seen([-20, 98, -54], 3);
  if (art.handle) seen([art.handle[0], 80, art.handle[1]], 6);
  if (art.shut) seen([art.wall, 124, 0], 1);
  if (art.door) seen([art.door[0], 40, art.door[1]], 8);
  const reach = { x: (low[0] + low[1]) / 2, z: (low[2] + low[3]) / 2, across: low[3] - low[2] > low[1] - low[0] + 8 };
  if (!art.bare && !art.near) {
    for (const i of [1, -1]) {
      for (const j of [1, -1]) {
        seen([reach.x + i * (reach.across ? 21 : 58), 0, reach.z + j * (reach.across ? 56 : 21)]);
      }
    }
  }
  if (art.near) seen([0, art.near, 0]);
  const scale = min(188 / (right - left), 144 / (bottom - top), art.near ? 2.2 : 1.5);
  // Someone standing has the floor near the bottom. Someone lying down is a little below the middle.
  const x = 100 - (left + right) / 2 * scale, tall = (bottom - top) * scale;
  // Up close, the picture ends at their hips.
  const y = art.near ? 162 - bottom * scale : 152 - bottom * scale - (144 - tall) * 0.4;
  const view = { loop, cam: camera(art.cam, scale, x, y), scale, x, y, reach };
  views.set(id, view);
  return view;
}

/** Eyes closed for a moment every few seconds. @param {number} time */
const blinkAt = (time) => (time + 900) % 3700 > 3580 ? 1 : 0;

/** Where a backpack is: hugged at the chest, or hanging from a hand. @param {any} art @param {Bones} b */
function packOf(art, b) {
  if (!art.bag) return null;
  const { f, u, r } = b.chest;
  if (art.bag === "front") return { at: plus(b.at[7].at, plus(times(f, 12.4), times(u, -5))), f, u, r };
  const i = art.bag === "L" ? 1 : 0, ahead = unit(/** @type {V} */ ([b.pelvis.f[0], 0, b.pelvis.f[2]]));
  const up = /** @type {V} */ ([0, 1, 0]), side = times(cross(ahead, up), i ? -1 : 1);
  return { at: plus(fist(b.arms[i], i), [0, -13.6, 0]), f: side, u: up, r: ahead };
}
/** A backpack full of books. @param {Maker} m @param {{ at: V, f: V, u: V, r: V }} pack */
function backpack(m, { at, f, u, r }) {
  const spot = (/** @type {number} */ a, /** @type {number} */ y, /** @type {number} */ z = 0) =>
    plus(at, plus(times(f, a), plus(times(u, y), times(r, z))));
  const part = (/** @type {number[][]} */ rows, /** @type {string} */ color, line = undefined) =>
    m.tube(rows.map(([a, y, wide, deep]) => ({ at: spot(a, y), n: r, a: wide, b: deep, color })), {
      fine: 3,
      round: [0.35, 0.35],
      line,
    });
  part([[0, -7.4, 7.2, 4.4], [0, -2, 7.6, 4.7], [0, 4, 7.2, 4.4], [0, 7.6, 5.6, 3.5]], PACK);
  part([[3.4, -6.6, 5.2, 2.3], [3.6, -3, 5.6, 2.6], [3.4, 0.6, 5.2, 2.3]], "#2b7f95");
  m.tube([-3.6, 3.6].map((z) => ({ at: spot(6.1, 0.2, z), a: 0.45, color: "#ffd23f" })), { sides: 8, line: 0.3 });
  m.tube(
    [[-2.6, 8.4], [-2.2, 10.8], [0, 12], [2.2, 10.8], [2.6, 8.4]].map(([z, y]) => ({
      at: spot(0, y, z),
      a: 0.9,
      color: "#2b7f95",
    })),
    { sides: 8, fine: 3 },
  );
}
const PACK = "#3f9fb8";

/** A full water bottle, held around its middle. @param {Maker} m @param {V} at @param {V} way */
function bottle(m, at, way) {
  const d = unit(way);
  m.tube(
    [[-7, 2.1, "#7cc7ee"], [4.6, 2.1, "#7cc7ee"], [6.4, 1.2, "#7cc7ee"], [6.5, 1.35, "#1f6fae"], [8, 1.35, "#1f6fae"]]
      .map(([q, a, color]) => ({ at: plus(at, times(d, +q)), a: +a, color: String(color) })),
    { sides: 14, round: [0.2, 0.2] },
  );
}
/** A dumbbell. way is the direction of its handle, which is longer when two hands hold it, and big is how heavy it looks.
 * @param {Maker} m @param {V} at @param {V} way @param {number} [more] @param {number} [big] */
function bell(m, at, way, more = 0, big = 1) {
  const d = unit(way), on = (/** @type {number} */ q) => plus(at, times(d, q));
  m.tube([-5 - more, 0, 5 + more].map((q) => ({ at: on(q), a: 1.15, color: "#c3cad6" })), { sides: 10 });
  for (const z of [1, -1]) {
    m.tube(
      [[3.9, 3.7], [4.3, 4.6], [7.3, 4.6], [7.8, 3.9], [7.85, 2.9], [8.3, 2.7]].map(([q, a]) => ({
        at: on((3.9 + (q - 3.9) * big + more) * z),
        a: a > 3 ? a * big : a,
        color: BELL,
      })),
      { sides: 18, round: [0.05, 0.15] },
    );
  }
}
/** The ball, with seams that show it spin. @param {Maker} m @param {V} at @param {any} turned */
export function ballOf(m, at, turned) {
  const r = BALL, o = turned || frame([0, 24, 30]);
  m.egg(at, o, [r, r, r], "#ffd23f", undefined, 24);
  for (const [h, w] of [[0, 1], [0.6, 0.8], [-0.6, 0.8]]) {
    const ring = Array.from({ length: 33 }, (_, i) => {
      const a = i / 16 * Math.PI;
      return {
        at: plus(at, times(plus(times(o.f, Math.cos(a) * w), plus(times(o.r, Math.sin(a) * w), times(o.u, h))), r)),
        a: 0.34,
        color: "#8a5a12",
      };
    });
    m.tube(ring, { sides: 5, line: 0 });
  }
}

/** Which end of a weight each thumb is at: the higher or front one, over the whole exercise. @param {any} loop @returns {number[]} */
function thumbsOf(loop) {
  return loop.thumbs ||= [0, 1].map((i) => {
    const [f, u, r, fixed] = loop.art.grip, way = [f, u, i && !fixed ? -r : r];
    const sum = loop.keys.reduce((all, k) => {
      const v = fixed ? way : out(loop.bonesAt(k).chest, way);
      return all + v[0] * 0.6 + v[1] * 0.7;
    }, 0);
    return sum < 0 ? -1 : 1;
  });
}

/** Everything in a moment of an exercise: the player's joints, and where the ball, the weights and the band are.
 * @param {ReturnType<typeof loopOf>} loop @param {number} time @param {number} [air] @param {number} [loose] */
export function scene(loop, time, air = 0, loose = 0) {
  const { art, who } = loop, m = loop.moment(time, air, loose), b = tidy(skeleton(m, who), who);
  const ball = ballAt(loop, m, b, air, loose);
  const bells = (art.bells || []).map((name) => {
    const i = name === "L" ? 1 : 0, [f, u, r, fixed] = art.grip;
    let way = unit(/** @type {V} */ (fixed ? [f, u, r] : out(b.chest, [f, u, i ? -r : r])));
    if (name !== "both") {
      // The handle goes across the hand.
      const end = unit(b.arms[i].end);
      way = unit(minus(way, times(end, dot(way, end))));
      b.arms[i].bar = times(way, thumbsOf(loop)[i]);
    } else if (r) way = unit(minus(b.arms[0].to, b.arms[1].to));
    return {
      name,
      way,
      more: name === "both" && r ? 3.6 : 0,
      at: name === "both" ? mix(spotOf(b, "R"), spotOf(b, "L"), 0.5) : spotOf(b, name),
    };
  });
  // A hand that holds a door frame wraps around it.
  if (art.door) { for (const l of b.arms) if (l.fixed && l.grip) l.bar = [0, 1, 0]; }
  const bands = bandsOf(art, b, who);
  return { m, b, ball, bells, bands, pack: packOf(art, b) };
}

/** How long each band is at its shortest. @param {any} loop @returns {number[]} */
function slackOf({ art, who, keys, bonesAt }) {
  const all = keys.map((k) => bandsOf(art, tidy(bonesAt(k), who), who).map((strip) => strip.free));
  return all[0].map((_, i) => min(...all.map((list) => list[i])));
}
const solid = maker();
/** Draws a moment of an exercise. @param {HTMLCanvasElement} page @param {string} id @param {number} time @param {number} [air] @param {number} [loose] */
export function drawing(page, id, time, air = 0, loose = 0) {
  const view = viewOf(id), { loop } = view, { art, who } = loop;
  const { m, b, ball, bells, bands, pack } = scene(loop, time, air, loose);
  b.sway = swayOf(loop, time, b);
  const cam = art.travel
    ? camera(art.cam, view.scale, view.x - m.x * view.cam.right[0] * view.scale, view.y)
    : view.cam;
  solid.clear();
  backdrop(solid, art, view.reach, b, ball?.at);
  const back = solid.used;
  if (bands.length) drawBands(solid, art, bands, loop.slack ||= slackOf(loop)), handleOf(solid, art);
  frames(solid, art);
  const plain = solid.used;
  furniture(solid, art);
  player(solid, cam, b, who, colorOf(id), { blink: blinkAt(time), time }, ball?.at);
  if (ball) ballOf(solid, ball.at, ball.o);
  for (const { at, way, more } of bells) {
    if (art.bottles) bottle(solid, at, way);
    else bell(solid, at, way, more, art.big);
  }
  if (pack) backpack(solid, pack);
  if (art.cushion) {
    // A pillow between the knees.
    const [r, l] = b.legs, at = (/** @type {number} */ q) => mix(mix(r.mid, l.mid, 0.5), mix(r.to, l.to, 0.5), q);
    const up = unit(minus(r.mid, l.mid));
    solid.tube([-0.12, 0.2, 0.6].map((q) => ({ at: at(q), n: up, a: 3, b: 7, color: PILLOW })), {
      fine: 2,
      round: [0.5, 0.5],
    });
  }
  if (art.roll) {
    // A rolled towel between the elbow and the ribs.
    const a = b.arms[0], o = b.chest, at = plus(a.mid, plus(times(o.r, -4.2), times(o.u, 2.6)));
    solid.tube([-5, 0, 5].map((q) => ({ at: plus(at, times(o.f, q)), a: 2.7, color: "#f4f6fd" })), {
      round: [0.4, 0.4],
    });
  }
  show(page, solid, cam, back, plain, blend(colorOf(id), "#ffffff", 0.7), [
    art.wall < 0 ? art.wall : -999,
    art.wall > 0 ? art.wall : 999,
    -999,
    art.side ?? 999,
  ]);
  return { cam, bones: b, ball, push: m.from.push && m.u === 0 ? m.from.push : null };
}
/** Short lines around a hand that pushes on something. @param {Camera} cam @param {V} push @param {number} time
 * @param {number} [much] how many lines */
function pushing(cam, push, time, much = 3) {
  const [x, y, , k] = cam.see(push), r = (9 + (time / 60 % 5) * 0.8) * k;
  const at = (/** @type {number} */ a, /** @type {number} */ q) => `${x + Math.cos(a) * q} ${y + Math.sin(a) * q}`;
  return Array.from({ length: much }, (_, q) => (-120 + (q - (much - 1) / 2) * 30) * RAD).map((a) =>
    `M${at(a, r)}L${at(a, r + 5 * k)}`
  ).join("");
}

/** The way a part of the body moved to get to a pose, as a line with an arrowhead. */
function arrow(id, start, end, name, cam) {
  const { loop } = viewOf(id), line = [], steps = 24;
  for (let i = 0; i <= steps; i++) {
    const m = loop.moment(start + (end - start) * i / steps), b = skeleton(m, loop.who);
    const spot = spotOf(b, name, ballAt(loop, m, b)?.at);
    const [x, y] = cam.see(plus(spot, [-m.x, 0, 0]));
    const last = line[line.length - 1];
    if (!last || Math.hypot(x - last[0], y - last[1]) > 1.5) line.push([x, y]);
  }
  const long = line.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);
  if (line.length < 3 || long < 9) return [];
  const tip = line[line.length - 1], before = line[max(0, line.length - 4)];
  const a = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
  const wing = (turn) => `${tip[0] - 8 * Math.cos(a + turn)} ${tip[1] - 8 * Math.sin(a + turn)}`;
  const d = "M" + line.map((p) => p.map((v) => Math.round(v * 10) / 10).join(" ")).join("L") +
    `M${wing(0.6)}L${tip[0]} ${tip[1]}L${wing(-0.6)}`;
  return [svg("path", { class: "ex-arrow back", d }), svg("path", { class: "ex-arrow", d })];
}

/** Somewhere to draw: a canvas for the player, and lines over it. */
const easel = () =>
  h("div", { class: "ex-art", "aria-hidden": "true" }, h("canvas", {}), svg("svg", { viewBox: "0 0 200 160" }));
/** As many dots as the screen has, up to a point. @param {HTMLElement} page @returns {HTMLCanvasElement} */
function sized(page) {
  const canvas = /** @type {HTMLCanvasElement} */ (page.firstElementChild);
  const wide = Math.round(min(1200, (page.clientWidth || 320) * min(3, devicePixelRatio || 1))),
    high = Math.round(wide * 0.8);
  if (canvas.width !== wide || canvas.height !== high) canvas.width = wide, canvas.height = high;
  return canvas;
}

/** Which of the words go with each pose while the player moves. Nothing when it all goes too fast to read. @param {any} loop
 * @returns {number[] | null} */
function cuesOf({ art, total }) {
  const count = art.poses.length, still = art.still || art.poses.map((_, i) => i);
  const cues = art.cue || art.poses.map((_, i) => Math.max(0, still.findIndex((s) => s >= i)));
  const changes = cues.filter((c, i) => c !== cues[(i + 1) % count]).length;
  return changes && total / changes > 700 ? cues : null;
}

/** Pictures are drawn when they are about to be seen and wiped when they're gone, because a page can have fifty of them.
 * @type {WeakMap<Element, () => void>} */
const waiting = new WeakMap();
const watcher = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) {
    if (isIntersecting) waiting.get(target)?.();
    else {
      const canvas = /** @type {HTMLCanvasElement} */ (target.firstElementChild);
      canvas.width = canvas.height = 0;
    }
  }
}, { rootMargin: "400px" });

const stillOnly = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The drawing of an exercise. @param {string} id a drawing's name, which version() in home-gear.js gives @param {string} name @param {{ moving?: boolean }} [opts] */
export function exerciseArt(id, name, { moving = false } = {}) {
  const art = ART[id];
  if (!art) return null;
  const shown = art.still || art.poses.map((_, i) => i);
  let timer = 0;
  const frames = h("div", { class: "ex-frames" });
  const button = h("button", {
    class: "btn sm",
    "aria-label": "See it move: " + name,
    onclick: () => (timer ? stop() : play()),
  });

  /** One of the still pictures. @param {HTMLElement} page @param {number} at */
  function draw(page, at) {
    const { loop, cam: all } = viewOf(id), { reached } = loop, i = shown[at];
    const { cam, push } = drawing(sized(page), id, reached[i]);
    const follow = Array.isArray(art.arrow) ? art.arrow[at] : art.arrow;
    const lines = push ? [svg("path", { class: "ex-push", d: pushing(cam, push, 0, art.much) })] : [];
    if (at && follow) {
      lines.push(...arrow(id, reached[art.since?.[at] ?? shown[at - 1]], reached[i], follow, art.travel ? all : cam));
    }
    fill(/** @type {Element} */ (page.lastElementChild), ...lines);
  }
  function stop() {
    cancelAnimationFrame(timer);
    timer = 0;
    button.textContent = "See it move";
    button.setAttribute("aria-label", "See it move: " + name);
    frames.classList.remove("one");
    fill(
      frames,
      shown.map((_, at) => {
        const page = easel();
        waiting.set(page, () => draw(page, at));
        watcher.observe(page);
        return h(
          "figure",
          {},
          page,
          h("figcaption", { text: shown.length > 1 ? at + 1 + ". " + art.says[at] : art.says[at] }),
        );
      }),
    );
  }
  function play() {
    const stage = easel(),
      over = svg("path", { class: "ex-push" }),
      started = performance.now(),
      { loop } = viewOf(id),
      cues = cuesOf(loop);
    // The words stay under the picture, and the ones for this moment stand out.
    const lines = art.says.map((text) => h("li", { text }));
    button.textContent = "Stop";
    button.setAttribute("aria-label", "Stop: " + name);
    frames.classList.add("one");
    add(/** @type {Element} */ (stage.lastElementChild), over);
    fill(frames, h("figure", {}, stage, h("ol", { class: "ex-says" }, lines)));
    let next = 0;
    const tick = (now) => {
      // It starts just before it is put on the page, so give it a moment.
      if (!stage.isConnected && now - started > 500) return void (timer = 0);
      timer = requestAnimationFrame(tick);
      // Off the screen it rests, and a slow phone gets time for everything else.
      const box = stage.getBoundingClientRect();
      if (now < next || box.bottom < 0 || box.top > innerHeight) return;
      const before = performance.now();
      const past = max(0, now - started);
      const { cam, push } = drawing(sized(stage), id, past, Math.sin(past / 520), 1);
      over.setAttribute("d", push ? pushing(cam, push, past, art.much) : "");
      const said = cues && cues[loop.moment(past).goal];
      lines.forEach((line, i) => line.classList.toggle("on", i === said));
      const took = performance.now() - before;
      next = took > 12 ? now + took * 2 : 0;
    };
    timer = requestAnimationFrame(tick);
  }
  if (moving && !stillOnly()) play();
  else stop();
  return h("div", { class: "ex" }, frames, stillOnly() ? null : button);
}

/** The drawing of an exercise, in the version someone chose: Easier, Standard or Harder.
 * @param {ReturnType<typeof import("./home-gear.js").version>} x @param {string} level @param {{ moving?: boolean }} [how] */
export const pictureOf = (x, level, how) => exerciseArt(drawingOf(x, level), x.name, how);
