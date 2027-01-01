// @ts-check
// The game behind Play it live (live.js), with nothing about the screen in it, so it can also run thousands of plays in a test.
// Distances are in the units of the app's pool drawing (720 by 415). About 55 of them are a meter up and down the pool.
import { DEFENSES } from "./live-defenses.js?v=__BUILD__";

const GOAL = [360, 58], CORNER = { left: [282, 50], right: [438, 50] }, STEP = 1 / 30;
const FAST = 92, WITH_BALL = 74, DEFENDER = 88, GOALIE = 78, PASS = 430, LOB = 250, SHOT = 820, REACH = 19;
/**
 * A counterattack: four come in on three, and two more defenders are a few seconds behind. The attackers swim for the
 * lanes, one wide on each side and two behind. From Guy Baker's article on the counterattack (field-sources.js).
 */
const COUNTER = {
  on: "4v3",
  at: {
    Set: {
      1: [150, 345],
      2: [285, 388],
      4: [440, 388],
      5: [570, 345],
      X1: [245, 235],
      X2: [360, 165],
      X3: [475, 235],
      X4: [230, 470],
      X5: [490, 470],
      G: [360, 49],
    },
  },
};
const LANES = { 1: [205, 165], 2: [290, 280], 4: [430, 280], 5: [515, 165] }, HELP = 4.5;
/** Where a penalty shot is taken from, and where everybody else waits: outside 6 meters and 3 meters away. Rule 24.2. */
const SPOT = [360, 342];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
/** How far p is from the line a to b, and how far along it. */
export function toLine(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], n = dx * dx + dy * dy || 1;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n, 0, 1);
  return [dist(p, [a[0] + dx * t, a[1] + dy * t]), t];
}

/** @param {{ defense: string, you: string, hand?: string, seed?: number, by?: string, clock?: number, slip?: boolean, mover?: string, easy?: boolean, feed?: string, lefties?: boolean, shots?: boolean, penalty?: boolean }} how */
export function newGame(
  {
    defense,
    you,
    hand = "right",
    seed = Math.random() * 1e9,
    by,
    clock,
    slip = false,
    mover,
    easy = false,
    feed,
    lefties = false,
    shots = false,
    penalty = false,
  },
) {
  let r = seed >>> 0;
  const rnd = () => {
    r = (r + 0x6d2b79f5) | 0;
    let t = Math.imul(r ^ (r >>> 15), 1 | r);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let D = defense === "counter" ? COUNTER : DEFENSES[defense], on = D.on;
  const spots = (d) => Object.fromEntries(Object.entries(d.at.Set).filter(([s]) => +s));
  let base = spots(D);
  // Who stands where. It changes when a kickout turns six on six into six on five.
  let role = {};
  const P = {};
  for (const s of Object.keys(base)) P[s] = { s, at: [...base[s]], v: [0, 0], to: [...base[s]], cap: FAST };
  for (const [s, xy] of Object.entries(D.at.Set)) {
    if (s[0] === "X") P[s] = { s, at: [...xy], v: [0, 0], to: [...xy], cap: DEFENDER };
  }
  P.G = { s: "G", at: [360, 49], v: [0, 0], to: [360, 49], cap: GOALIE };
  const attackers = Object.keys(base);
  let defenders = Object.keys(P).filter((s) => s[0] === "X" && P[s].at[1] < 415);
  // The two who are still swimming back.
  const late = Object.keys(P).filter((s) => P[s].at[1] > 415);
  const as = (s) => role[s] || s, home = (a) => base[as(a)];
  const g = {
    P,
    attackers,
    out: null,
    free: null,
    noShot: null,
    loose: 0,
    rough: 0,
    you,
    hand,
    t: 0,
    clock: clock || (on === "6v5" ? 20 : on === "4v3" ? 12 : 30),
    over: null,
    log: [],
    events: [],
    ball: { at: [0, 0], by: by || (on === "6v5" ? "4" : on === "4v3" ? "2" : "3"), fly: null },
    hold: 0,
    wait: 0.9,
    want: null,
    drive: null,
    /** A teammate coming to set a pick for you. */ picker: null,
    /** Your last fake. */ faked: null,
    /** A penalty shot being taken. */ pen: null,
    lefties: [],
  };
  if (you === g.ball.by) g.wait = 99;
  // Left-handers mostly play on the right side, where their shooting arm is toward the middle.
  if (lefties) g.lefties = attackers.filter((s) => s !== you && rnd() < (P[s].at[0] > 400 ? 0.4 : 0.07));
  const throws = (s) => s === you ? hand : g.lefties.includes(s) ? "left" : "right";
  g.throws = throws;
  const holdAt = (s) => [P[s].at[0] + (throws(s) === "left" ? -20 : 20), P[s].at[1] - 20];
  const past = [];
  const side = (s) => s[0] === "X";
  const near = (xy, list, skip) => {
    let best = null, d = 1e9;
    for (const s of list) {
      if (s !== skip) {
        const n = dist(P[s].at, xy);
        if (n < d) {
          d = n;
          best = s;
        }
      }
    }
    return [best, d];
  };

  /** About how often a shot from here at one corner would go in. These odds are the game's own. */
  g.corner = (s, to, at = P[s].at) => {
    const d = dist(at, GOAL), flat = clamp((at[1] - 45) / d, 0, 1), post = CORNER[to], way = Math.sign(post[0] - 360);
    let c = clamp(0.95 - d / 520 - Math.max(0, d - 270) / 600, 0.04, 0.72) * (0.35 + 0.65 * flat);
    let blocks = 1;
    for (const x of defenders) {
      if (freed(x)) continue;
      const [off, along] = toLine(P[x].at, at, post), away = dist(P[x].at, at);
      // Your own arm only blocks when you've put it up. Anybody's arm is on the way down just after a fake.
      const arm = x === you ? g.armUp() ? 0.25 : 0.75 : s === you && g.biting() ? 0.75 : 0.45;
      if (off < 27 && along > 0.03 && away < 120) blocks *= arm;
      else if (away < 46) blocks *= 0.68;
    }
    // The closer the goalie is to that corner, the less of it is open.
    c *= blocks * clamp(0.46 + Math.abs(P.G.at[0] - post[0]) / 155, 0.45, 1.15);
    // A goalie who's still moving across leaves that side open.
    c += clamp((goalieSpot(at) - P.G.at[0]) * way / 60, 0, 1) * 0.22 * blocks;
    const bad = throws(s) === "right" ? at[0] > 470 : at[0] < 250;
    if (bad) c *= 0.72;
    // In front of the goal you catch it with your back turned, and turning takes a moment. So does the help getting there.
    if (d < 190 && Math.abs(at[0] - 360) < 130 && near(at, defenders)[1] < 75) {
      c *= g.ball.by === s ? clamp(0.45 + g.hold / 1.5 * 0.55, 0.45, 1) : 0.62;
    }
    // Somebody leaning on you takes some of what's left.
    if (d < 190 && Math.abs(at[0] - 360) < 130 && near(at, defenders)[1] < 47) c *= 0.68;
    return clamp(c, 0.02, 0.9);
  };
  /** The better of the two corners from here. */
  g.better = (s, at = P[s].at) => g.corner(s, "left", at) > g.corner(s, "right", at) ? "left" : "right";
  g.chance = (s, at = P[s].at) => Math.max(g.corner(s, "left", at), g.corner(s, "right", at));
  /** How far the goalie has come over to the side you're on, from 0 to 1. */
  g.lean = (at) => clamp((P.G.at[0] - 360) * Math.sign(at[0] - 360) / 75, 0, 1);
  /** A lob goes over a goalie who has come all the way to your side. Before that, a straight shot is better. */
  g.lobChance = (s, at = P[s].at) => {
    const wide = Math.abs(at[0] - 360), d = dist(at, GOAL);
    if (d < 110) return 0.05;
    return clamp(0.03 + wide / 300 * 0.25 * g.lean(at) ** 2 - Math.max(0, d - 300) / 900, 0.03, 0.3) *
      (near(at, defenders)[1] < 46 ? 0.7 : 1);
  };
  /** The moment after a fake that worked, while the goalie and the blocker are coming back down. */
  g.biting = () => !!g.faked?.bit && g.t - g.faked.t > 0.15 && g.t - g.faked.t < 1.1;
  /** Look like you're about to shoot. The goalie goes for it less often each time. */
  g.fake = () => {
    if (!g.ball.by || g.ball.by !== you || g.over || g.loose || g.pen || g.faked && g.t - g.faked.t < 1.2) return false;
    const n = g.fakes = (g.fakes || 0) + 1, to = g.better(you), bit = rnd() < [0.8, 0.45, 0.2][Math.min(2, n - 1)];
    g.faked = { t: g.t, side: to, bit };
    g.events.push({ t: g.t, kind: "fake", from: you, side: to, bit });
    return true;
  };
  /** A burst of speed, and then a rest. Out of slow swimming it catches the defender flat. @param {string} [s] */
  g.sprint = (s = you) => {
    const q = P[s];
    if (!q || g.over || g.pen || g.t < (q.rested || 0)) return false;
    const slow = (q.pace || 0) < 42, x = P["X" + s];
    q.fast = g.t + (slow ? 1.7 : 1.3);
    q.rested = q.fast + 4;
    if (slow && !side(s) && x && dist(x.at, q.at) < 110) x.flat = g.t + 0.5;
    g.events.push({ t: g.t, kind: "sprint", from: s, slow });
    return true;
  };
  /** From 0 to 1, how rested you are. */
  g.rest = () => clamp(1 - ((P[you].rested || 0) - g.t) / 4, 0, 1);
  /** Ask the nearest teammate to set a pick on your defender. */
  g.canPick = () =>
    !side(you) && on === "6v6" && you !== "6" && !!g.ball.by && g.ball.by !== you && !g.picker && !g.over && !g.pen;
  g.pick = () => {
    if (!g.canPick()) return false;
    const [who] = near(P[you].at, attackers.filter((a) => a !== you && a !== g.ball.by && a !== "6"));
    if (!who) return false;
    g.picker = { who, x: "X" + you, set: 0, until: g.t + 5 };
    if (g.drive?.who === who) g.drive = null;
    g.events.push({ t: g.t, kind: "call", to: who });
    return true;
  };
  const goalieSpot = (at) => 360 + clamp((at[0] - 360) * 0.3, -75, 75);

  /** Catching it close to the goal with a defender on you, which is harder when they're on the side the ball comes from. */
  const fight = (from, to) => {
    const [x, d] = near(to, defenders);
    if (to[1] > 260 || d > 64) return 1;
    return dist(P[x].at, from) < dist(to, from) - 12 ? 0.5 : 0.84;
  };
  /** After a foul, the one who fouled has to back away and can't block the free throw. @param {string} x */
  const freed = (x) => g.free && g.free.x === x;
  const canShoot = (s) => g.noShot !== s;
  /** How likely a pass from one to another gets there. */
  g.passOdds = (a, b, lob = false) => {
    const from = P[a].at, to = P[b].at, far = dist(from, to);
    // A lob goes over everybody on the way, but it's slow, so whoever is near where it lands has time.
    if (lob) return clamp(0.9 - far / 2600, 0.5, 0.9) * (near(to, defenders)[1] < 75 ? 0.72 : 1);
    let ok = clamp(1.03 - far / 2200, 0.6, 0.98);
    for (const x of defenders) {
      if (freed(x)) continue;
      const [off, along] = toLine(P[x].at, from, to);
      if (along < 0.28 || along > 0.93) continue;
      const reach = REACH + along * far / PASS * 30; // how far they can get while it's in the air
      if (off < reach) ok *= off < REACH ? 0.58 : 0.58 + (off - REACH) / (reach - REACH) * 0.4;
    }
    return ok * fight(from, to);
  };
  /** What having the ball there is worth. In front of the goal it's at least what a kickout brings. */
  const inFront = (at) => on === "6v6" && at[1] < 235 && Math.abs(at[0] - 360) < 150;
  const worthAt = (x, less) => Math.max(clamp(g.chance(x) - less, 0.02, 0.9), inFront(P[x].at) ? 0.33 : 0);
  /** What a player with the ball could do now, best first. */
  g.choices = (s) =>
    [
      ...(canShoot(s)
        ? [{ to: "shoot", side: g.better(s), worth: g.chance(s), odds: 1 }, {
          to: "shoot",
          side: P[s].at[0] < 360 ? "right" : "left",
          lob: true,
          worth: g.lobChance(s),
          odds: 1,
        }]
        : []),
      ...(inFront(P[s].at) && near(P[s].at, defenders)[1] < 50 && g.hold > 1.1 && !g.loose && g.turned()
        ? [{ to: "let go", worth: 0.33, odds: 1 }]
        : []),
      ...attackers.filter((x) => x !== s && P[x].at[1] < 215 && near(P[x].at, defenders)[1] < 75).map((x) => {
        const odds = g.passOdds(s, x, true);
        return { to: x, lob: true, odds, worth: odds * worthAt(x, 0) * 0.95 };
      }),
      ...attackers.filter((x) => x !== s).map((x) => {
        const odds = g.passOdds(s, x), moved = Math.abs(P.G.at[0] - goalieSpot(P[x].at)) / 60;
        return { to: x, odds, worth: odds * worthAt(x, clamp(moved, 0, 1) * 0.1) };
      }),
    ].sort((a, b) => b.worth - a.worth);

  /** @param {string} to */
  g.pass = (to, lob = false) => {
    const a = g.ball.by;
    if (!a || a === to || !P[to] || g.over || side(to)) return false;
    const from = [...g.ball.at], aim = [...P[to].at], secs = dist(from, aim) / (lob ? LOB : PASS);
    aim[0] += P[to].v[0] * secs * 0.8;
    aim[1] += P[to].v[1] * secs * 0.8;
    g.ball = {
      at: from,
      by: null,
      fly: {
        from,
        to: aim,
        who: to,
        by: a,
        lob,
        free: freed(near(P[a].at, defenders)[0]) ? g.free.x : null,
        left: dist(from, aim),
        all: dist(from, aim),
        tried: [],
      },
    };
    g.noShot = null;
    g.free = null;
    g.loose = 0;
    g.events.push({ t: g.t, kind: "pass", from: a, to, lob });
    return true;
  };
  /** @param {boolean} [lob] @param {string} [to] which corner, "left" or "right" as you look at the goal. Left out, it's the better one. */
  g.shoot = (lob = false, to) => {
    const a = g.ball.by;
    if (!a || g.over || !canShoot(a)) return false;
    const at = P[a].at, long = at[0] < 360 ? "right" : "left";
    const way = to || (lob ? long : g.better(a)), post = CORNER[way];
    // A lob only works over the goalie, to the far corner.
    const odds = lob ? (way === long ? g.lobChance(a) : 0.03) : g.corner(a, way), goal = rnd() < odds;
    const wall = lob
      ? null
      : defenders.find((x) =>
        !freed(x) && (x !== you || g.armUp()) && toLine(P[x].at, at, post)[0] < 27 && dist(P[x].at, at) < 120
      );
    const how = goal ? "goal" : wall && rnd() < 0.6 ? "blocked" : rnd() < 0.25 ? "wide" : "saved";
    const from = [...g.ball.at];
    const end = how === "goal"
      ? [post[0] - Math.sign(post[0] - 360) * 17, 36]
      : how === "blocked"
      ? [...P[wall].at]
      : how === "wide"
      ? [post[0] + Math.sign(post[0] - 360) * 62, 34]
      : [(P.G.at[0] + post[0]) / 2, 50];
    g.ball = {
      at: from,
      by: null,
      fly: {
        from,
        to: end,
        who: "goal",
        by: a,
        lob,
        how,
        wall,
        odds,
        left: dist(from, end),
        all: dist(from, end),
        tried: [],
      },
    };
    g.events.push({
      t: g.t,
      kind: "shot",
      from: a,
      odds,
      lob,
      side: way,
      best: lob ? odds : Math.max(odds, g.chance(a)),
    });
    return true;
  };
  /**
   * Playing defense: foul the nearest opponent. What the referee calls depends on who has the ball and where you are.
   * With the ball, it's a free throw. From behind, inside 6 meters, it's a penalty. Without the ball, you're kicked out.
   */
  g.canFoul = () => {
    if (!side(you) || g.over || g.free || !defenders.includes(you)) return null;
    const [a, d] = near(P[you].at, attackers);
    return d < 58 ? a : null;
  };
  g.foul = () => {
    const a = g.canFoul();
    if (!a) return false;
    if (g.ball.by !== a || g.loose) kickout(you, a);
    else if (P[a].at[1] < 391 && P[you].at[1] > P[a].at[1] + 10 && g.turnedIn(a)) end("penalty", { by: you, from: a });
    else foul(you, a);
    return true;
  };
  /** Playing defense: your arm goes up for a second to block, and you can hardly swim with it up. */
  g.armUp = () => g.t < (P[you]?.arm || 0);
  g.arm = () => {
    if (!side(you) || g.over || g.pen || g.t < (P[you].arm || 0) + 0.4) return false;
    P[you].arm = g.t + 1.1;
    return true;
  };
  /** Playing defense: go for the ball. It works best just as they catch it. Miss, and they're past you, or it's a foul. */
  g.canSteal = () => {
    if (!side(you) || g.over || g.pen || g.free || g.t < (P[you].tried || 0) || !defenders.includes(you)) return null;
    if (g.ball.fly) return g.ball.fly.who !== "goal" && dist(P[you].at, g.ball.fly.to) < 130 ? g.ball.fly.who : null;
    return dist(P[you].at, P[g.ball.by].at) < 60 ? g.ball.by : null;
  };
  g.steal = () => {
    const a = g.canSteal();
    if (!a) return false;
    const q = P[you];
    q.tried = g.t + 1.1;
    g.events.push({ t: g.t, kind: "reach", from: you, to: a });
    if (g.ball.fly) {
      // Too early, and the ball is still on its way when you come down.
      if (dist(q.at, g.ball.at) < 125) q.lunge = g.t + 0.3;
      q.flat = g.t + 1;
      return true;
    }
    if (rnd() < 0.08 + (g.hold < 0.45 ? 0.34 : 0) + (dist(q.at, g.ball.at) < 36 ? 0.14 : 0)) {
      end("stolen", { by: you, from: a });
      return true;
    }
    q.flat = g.t + 0.8;
    if (rnd() < 0.35) foul(you, a);
    return true;
  };
  /** Facing the goal: everybody but a center forward who has only just caught it. */
  g.turnedIn = (a) => !inFront(P[a].at) || g.hold > 0.9;
  /** In front of the goal with the ball, let it go for a moment. If you're still being held, that's a kickout. */
  g.letGo = () => {
    const a = g.ball.by;
    if (!a || g.over || g.loose || !g.canLetGo()) return false;
    g.loose = 0.7;
    g.events.push({ t: g.t, kind: "let go", from: a });
    return true;
  };
  /** Having the ball isn't enough for a kickout. You have to turn and get closer to the goal than when you caught it. */
  g.turned = () =>
    !!g.ball.by && (g.ball.by !== you || (g.got ? g.got[1] - P[you].at[1] > 24 || dist(g.got, P[you].at) > 42 : false));
  g.canLetGo = () => !!g.ball.by && inFront(P[g.ball.by].at);
  const foul = (x, a) => {
    g.free = { x, until: g.t + 1.6 };
    g.noShot = P[a].at[1] > 391 ? null : a; // rule 15.3
    // Whoever is playing defense gets a moment to drop back, which is what the foul was for.
    g.wait = a === you ? 99 : g.hold + (x === you ? easy ? 1.7 : 0.7 : 0.35);
    g.events.push({ t: g.t, kind: "foul", from: x, to: a });
    // The whistle is when a driver goes.
    if (!g.drive) {
      const who = ["1", "2", "3", "4", "5"].filter((s) => s !== you && s !== a && on === "6v6");
      if (who.length && (x === you || rnd() < 0.5)) startDrive(who[Math.floor(rnd() * who.length)]);
    }
  };
  /** Out for 20 seconds, so six on five, as our Fast Snap play sets it up. */
  const kickout = (x, a) => {
    g.events.push({ t: g.t, kind: "kickout", from: x, to: a });
    if (x === you) return end("out", { by: x, from: a });
    defenders = defenders.filter((s) => s !== x);
    g.picker = null;
    P[x].to = [694, 50];
    g.out = x;
    g.free = null;
    g.noShot = null;
    g.drive = null;
    g.loose = 0;
    if (D === COUNTER) {
      g.ball = { at: holdAt(a), by: a, fly: null };
      g.hold = 0;
      g.wait = a === you ? 99 : 0.5;
      return;
    }
    D = DEFENSES.down;
    on = "6v5";
    base = spots(D);
    role = { 1: "1", 6: "2", 3: "3", 2: "4", 4: "5", 5: "6" };
    const places = Object.keys(D.at.Set).filter((s) => s[0] === "X"), left = [...defenders];
    for (const place of places) {
      const [s] = [...left].sort((p, q) => dist(P[p].at, D.at.Set[place]) - dist(P[q].at, D.at.Set[place]));
      role[s] = place;
      left.splice(left.indexOf(s), 1);
    }
    g.clock = Math.max(g.clock, 20);
    // A free throw starts it again, from somebody outside who's safe.
    const by = a === "3" || a === "6" ? "2" : a;
    g.ball = { at: holdAt(by), by, fly: null };
    g.hold = 0;
    g.wait = by === you ? 99 : 1.2;
  };
  const startDrive = (who) => {
    g.drive = { who, to: [360 + (home(who)[0] - 360) * 0.35 + (who === "3" ? 70 : 0), 135], until: g.t + 3.2 };
    if (!easy) g.sprint(who);
  };
  const end = (kind, more = {}) => {
    if (kind === "penalty" && shots) return foulShot(more);
    g.over = { kind, t: g.t, ...more };
    snap();
  };
  /* ---------- the penalty shot ---------- */
  /** You take it when your team earned it, and you're the goalie when your team gave it up. */
  function foulShot(more) {
    const by = side(you) ? more.from || "3" : you;
    g.events.push({ t: g.t, kind: "penalty", ...more });
    Object.assign(g, { free: null, noShot: null, drive: null, picker: null, loose: 0, faked: null, want: null });
    const way = ["left", "right"][Math.floor(rnd() * 2)];
    // The goalie guesses, and about half the time you can see it coming.
    const guess = rnd() < 0.15 ? null : way, shows = rnd() < 0.55;
    g.pen = { by, more, from: g.t, whistle: 0, mine: !side(you), guess, shows, way, dive: null, shot: null };
    P[by].to = [...SPOT];
    let n = 0;
    for (const s of [...attackers, ...defenders]) {
      if (s !== by) P[s].to = [n % 2 ? 694 - (n >> 1) * 44 : 26 + (n >> 1) * 43, 395], n++;
    }
    g.ball = { at: holdAt(by), by, fly: null };
  }
  /** Shoot the penalty, once the referee has blown the whistle. @param {string} to */
  g.penalty = (to) => {
    const q = g.pen;
    if (!q || q.shot || g.over) return false;
    if (!q.mine) {
      if (q.dive) return false;
      q.dive = to;
      // Too early: the shooter sees it and goes the other way.
      if (!q.tell) q.way = to === "left" ? "right" : "left";
      return true;
    }
    if (!q.whistle) return false;
    q.way = to;
    throwIt();
    return true;
  };
  const throwIt = () => {
    const q = g.pen, goalie = q.mine ? q.guess : q.dive, post = CORNER[q.way];
    const odds = q.mine
      ? goalie === q.way ? 0.5 : goalie ? 0.95 : 0.72
      : goalie === q.way
      ? 0.42
      : goalie
      ? 0.96
      : 0.78;
    const how = rnd() < odds ? "goal" : rnd() < 0.2 && goalie !== q.way ? "wide" : "saved";
    if (goalie) P.G.to = [360 + (goalie === "left" ? -62 : 62), 49];
    q.shot = { how, odds, from: [...g.ball.at], t: g.t };
    q.shot.to = how === "goal"
      ? [post[0] - Math.sign(post[0] - 360) * 17, 36]
      : how === "wide"
      ? [post[0] + Math.sign(post[0] - 360) * 62, 34]
      : [...post];
    g.ball = { ...g.ball, by: null };
  };
  const penStep = () => {
    const q = g.pen;
    g.t += STEP;
    if (q.shot) {
      const k = Math.min(1, (g.t - q.shot.t) / 0.42);
      g.ball.at = q.shot.from.map((n, i) => n + (q.shot.to[i] - n) * k);
      if (k === 1) {
        end(q.shot.how, { from: q.by, by: "G", odds: q.shot.odds, penalty: true, guess: q.guess, dive: q.dive });
      }
    } else {
      const set = dist(P[q.by].at, SPOT) < 6 || g.t - q.from > 5;
      g.ball.at = holdAt(q.by);
      if (!q.whistle) {
        P.G.to = [360 + (q.mine && q.shows && q.guess ? q.guess === "left" ? -20 : 20 : 0), 49];
        if (!set) q.ready = g.t;
        else if (g.t - (q.ready || q.from) > 1.3) {
          q.whistle = g.t;
          g.events.push({ t: g.t, kind: "whistle" });
        }
      } else if (q.mine) {
        // It has to be one movement, right after the whistle. Rule 24.4.
        if (g.t - q.whistle > 2.5) return end("late", { penalty: true, from: q.by });
      } else {
        const on = g.t - q.whistle;
        if (on > 0.25) q.tell = true;
        // The ball drifts toward the corner it's going to, just before it leaves.
        if (q.tell) g.ball.at[0] = P[q.by].at[0] + (q.way === "left" ? -1 : 1) * Math.min(1, (on - 0.25) / 0.3) * 30;
        if (on > 0.85) throwIt();
      }
    }
    move();
    if (!q.shot && g.ball.by && q.mine) g.ball.at = holdAt(q.by);
    if (n++ % 3 === 0 && !g.over) snap();
  };
  const snap = () => {
    const at = {};
    for (const s in P) at[s] = [Math.round(P[s].at[0]), Math.round(P[s].at[1])];
    const f = { t: g.t, clock: g.clock, at, ball: [Math.round(g.ball.at[0]), Math.round(g.ball.at[1])], by: g.ball.by };
    if (g.pen) f.pen = true;
    if (g.ball.by && !g.pen) {
      f.best = g.choices(g.ball.by).slice(0, 4)
        .map((c) => ({ ...c, open: !P[c.to] || (near(P[c.to].at, defenders)[1] > 56 && c.odds > 0.75) }));
    }
    if (g.out) f.out = g.out;
    if (P[you] && !side(you)) f.mine = g.chance(you);
    if (side(you)) f.right = g.rightSpot(you).map(Math.round);
    g.log.push(f);
  };

  /** Where a defender should be: our play's place for where the ball is, moved with the player they guard. */
  g.rightSpot = (x) => {
    if (D === COUNTER) return [...(back()[x] || P[x].at)];
    const who = g.ball.by || (g.ball.fly?.who !== "goal" ? g.ball.fly?.who : g.ball.fly?.by) || "3";
    const table = D.at[as(who)] || D.at.Set, xy = table[as(x)] || D.at.Set[as(x)] || P[x].at, mine = x.slice(1);
    const old = past[Math.max(0, past.length - 9)] || null; // about a third of a second late, like a person
    const man = old?.[mine] || P[mine]?.at, from = base[mine];
    if (on === "6v5" && slip && cover[x]) return [...cover[x]];
    if (on === "6v5" || !man) return [...xy];
    const pull = defense === "press" || x === "X6" ? 0.95 : who === mine ? 0.85 : 0.55;
    return [xy[0] + (man[0] - from[0]) * pull, xy[1] + (man[1] - from[1]) * pull];
  };

  /**
   * Fewer defenders than attackers: stay between the attackers and the goal, and only go to the ball when it's close
   * enough to shoot. Whoever arrives late takes the attacker nobody has.
   */
  let plan = { t: -1, who: {} };
  const back = () => {
    const ball = g.ball.by || (g.ball.fly?.who !== "goal" ? g.ball.fly?.who : null) || "2";
    if (g.t - plan.t > 0.8) {
      const list = [...attackers].sort((a, b) =>
        dist(P[a].at, GOAL) - dist(P[b].at, GOAL) + (a === ball ? -90 : 0) - (b === ball ? -90 : 0)
      );
      const left = [...defenders], who = {};
      for (const a of list) {
        const [x] = near([P[a].at[0] + (360 - P[a].at[0]) * 0.25, P[a].at[1] - 40], left);
        if (!x) break;
        who[x] = a;
        left.splice(left.indexOf(x), 1);
      }
      plan = { t: g.t, who };
    }
    return Object.fromEntries(
      defenders.map((x) => {
        const a = plan.who[x], at = a && P[a].at;
        if (!at) return [x, [360, 150]];
        const d = dist(at, GOAL) || 1,
          close = a === ball && at[1] < 315,
          k = close ? 48 / d : defenders.length > 3 ? 62 / d : 0.36;
        return [x, [at[0] + (GOAL[0] - at[0]) * k, Math.max(96, at[1] + (GOAL[1] - at[1]) * k)]];
      }),
    );
  };

  // In a challenge, the three defenders near the goal leave a different person open each time, so you have to look.
  /** @type {Record<string, number[]>} */
  const cover = {};
  const mistake = () => {
    const four = ["1", "2", "3", "6"], open = four[Math.floor(rnd() * 4)];
    four.filter((a) => a !== open).forEach((a, i) => {
      const [x, y] = base[a], d = dist(base[a], GOAL);
      cover["X" + (i + 1)] = [x + (360 - x) / d * 34, y + (58 - y) / d * 34 + 12];
    });
  };
  if (slip) {
    mistake();
    for (const x in cover) P[x].at = [...cover[x]];
  }

  function think() {
    if (late.length && g.t > HELP) defenders = [...defenders, ...late.splice(0)];
    // Defenders.
    for (const x of defenders) P[x].to = g.rightSpot(x);
    if (g.ball.by && on === "6v6") {
      // Somebody free near the goal: the nearest defender who isn't on the ball leaves their own player.
      for (const a of attackers) {
        if (P[a].at[1] > 265 || a === "6") continue;
        const wide = Math.abs(P[a].at[0] - 360) > 190;
        if (wide || near(P[a].at, defenders)[1] < 62) continue;
        const free = defenders.filter((x) => x !== "X6" && x !== "X" + g.ball.by && x !== you);
        const [help] = near(P[a].at, free);
        if (help) P[help].to = [P[a].at[0] + (360 - P[a].at[0]) * 0.1, P[a].at[1] - 34];
      }
    }
    // The ball is in front of the goal: everybody close comes to it.
    if (g.ball.by && P[g.ball.by].at[1] < 185 && Math.abs(P[g.ball.by].at[0] - 360) < 130) {
      const c = P[g.ball.by].at;
      for (const x of defenders) {
        const d = dist(P[x].at, c);
        if (x !== you && d < 150 && d > 44) {
          P[x].to = [c[0] + (P[x].at[0] - c[0]) * 0.2, c[1] + (P[x].at[1] - c[1]) * 0.2];
        }
      }
    }
    // Center forward has the ball: their defender leans on them, wherever they caught it.
    if (g.ball.by === "6" && on === "6v6" && you !== "X6" && inFront(P["6"].at)) {
      const a = P["6"].at, x = P.X6.at, d = dist(a, x) || 1;
      P.X6.to = [a[0] + (x[0] - a[0]) / d * 40, a[1] + (x[1] - a[1]) / d * 40];
    }
    if (g.free && g.ball.by && g.free.x !== you) {
      // Back away after a foul.
      const a = P[g.ball.by].at, x = P[g.free.x].at, d = dist(a, x) || 1;
      if (d < 80) P[g.free.x].to = [a[0] + (x[0] - a[0]) / d * 82, a[1] + (x[1] - a[1]) / d * 82];
    }
    if (g.free && g.t > g.free.until) g.free = null;
    if (g.noShot && (g.ball.by !== g.noShot || P[g.noShot].at[1] > 391)) g.noShot = null;
    if (side(you)) P[you].to = g.want ? [...g.want] : [...P[you].at];
    P.G.to = [goalieSpot(g.ball.at), 49];
    if (g.faked?.bit && g.t - g.faked.t < 0.7) P.G.to[0] += g.faked.side === "left" ? -48 : 48;

    // Attackers.
    const gone = P[you] && !side(you) && P[you].at[1] < home(you)[1] - 75 ? you : g.drive?.who;
    for (const a of attackers) {
      if (a === you) {
        P[a].to = g.want ? [...g.want] : [...P[a].at];
        continue;
      }
      if (g.picker?.who === a) {
        P[a].to = screen();
        continue;
      }
      let to = D === COUNTER ? [...LANES[a]] : [...home(a)];
      if (on === "6v6" && a === "6") to = [360 + clamp((g.ball.at[0] - 360) * 0.16, -45, 45), 150];
      if (g.drive?.who === a) to = g.drive.to;
      // Fill behind a driver.
      else if (on === "6v6" && gone && gone !== a && a !== "6" && a !== g.ball.by) {
        const order = ["1", "2", "3", "4", "5"], i = order.indexOf(gone), j = order.indexOf(a);
        if (i >= 0 && Math.abs(i - j) === 1 && (i < 2 ? j < i || i === 0 : i > 2 ? j > i || i === 4 : j === 1)) {
          to = [(base[a][0] + base[gone][0]) / 2, (base[a][1] + base[gone][1]) / 2];
        }
      }
      P[a].to = to;
    }
    if (on === "6v6" && !g.drive && g.t > 3 && rnd() < 0.006) {
      const who = ["1", "2", "3", "4", "5"].filter((a) =>
        a !== you && a !== g.ball.by && a !== gone
      )[Math.floor(rnd() * 3)];
      if (who) startDrive(who);
    }
    // In a challenge, the player you guard keeps driving, and coming back out.
    if (mover && !g.drive && g.t > 1.2 && g.t % 5.5 < 0.1 && g.ball.by !== mover) startDrive(mover);
    // One person in front of the goal at a time, and the person playing goes first.
    const there = P[you] && !side(you) && you !== "6" && P[you].at[1] < 250 && Math.abs(P[you].at[0] - 360) < 190;
    if (g.drive && (there || g.t > g.drive.until)) g.drive = null;

    if (g.picker && (g.t > g.picker.until || g.ball.by === you || g.ball.by === g.picker.who)) g.picker = null;

    // A teammate with the ball.
    const by = g.ball.by;
    if (by && by !== you && g.hold > g.wait) {
      // In a challenge, teammates leave the deciding to the person playing: nothing risky, and no shots until time is short.
      // They see the pick coming, and wait for you to come off it.
      const busy = g.picker && (!g.picker.set || g.t - g.picker.set < 0.9);
      const calm = (c) => !(busy && (c.to === you || c.to === g.picker.who)) && settled(c);
      const settled = (c) =>
        !easy || c.to !== mover && (c.to === you ||
            (c.to === "shoot" ? g.clock < 5 : c.to === feed || c.to !== "6" && c.odds > 0.85 && !c.lob));
      const [first] = g.choices(by).filter(calm).filter((c) =>
        c.odds > (c.to === feed ? 0.75 : g.clock < 6 ? 0.45 : P[c.to] && inFront(P[c.to].at) ? 0.6 : 0.7)
      ).map((c) => ({ ...c, worth: c.worth * (c.to === you ? 1.25 : c.to === feed ? 1.7 : 1) }))
        .sort((a, b) => b.worth - a.worth);
      const good = g.clock < 4 ? 0.1 : (on === "6v5" ? 0.3 : on === "4v3" ? 0.4 : 0.2) + g.clock / 30 * 0.18;
      // Turned, with the defender still holding on and no better shot: let it go and look for the kickout.
      if (first?.to === "let go") g.letGo();
      else if (g.canLetGo() && g.hold < 1.15 && !(first?.worth > 0.5)) { /* turn first */ }
      else if (g.loose) { /* wait for the whistle */ }
      else if (first?.to === "shoot" && first.worth > good) g.shoot(first.lob, first.side);
      else if (first && first.to !== "shoot" && first.worth > good) g.pass(first.to, first.lob);
      else {
        // Nothing yet: move it to somebody safe, and to the person playing a little more often.
        const safe = attackers.filter((a) =>
          a !== by && !(busy && (a === you || a === g.picker.who)) &&
          !(on === "6v5" ? as(a) === "2" || as(a) === "3" : a === "6") && g.passOdds(by, a) > 0.9
        );
        /** @type {Record<string, number>} */
        const turn = Object.fromEntries(safe.map((a) => [a, rnd() + (a === you ? 0.35 : 0)]));
        if (safe.length) g.pass(safe.sort((a, b) => turn[b] - turn[a])[0]);
        else g.wait = g.hold + 0.5;
      }
    }
  }

  /** Where the teammate setting your pick goes: next to your defender on the way in, still for a moment, then to the goal. */
  function screen() {
    const q = g.picker, at = P[q.who].at, x = P[q.x].at, in_ = [360 + (x[0] - 360) * 0.3, 130];
    if (!q.set) {
      // On the side of your defender the ball is on, so you come around your teammate with the pass in front of you.
      const d = dist(x, in_) || 1, u = [(in_[0] - x[0]) / d, (in_[1] - x[1]) / d];
      const turn = (g.ball.at[0] - x[0]) * -u[1] + (g.ball.at[1] - x[1]) * u[0] > 0 ? 1 : -1;
      const to = [x[0] + (-u[1] * turn * 0.9 + u[0] * 0.4) * 44, x[1] + (u[0] * turn * 0.9 + u[1] * 0.4) * 44];
      if (dist(at, to) < 16) {
        q.set = g.t;
        q.until = g.t + 5;
        q.spot = [...at];
        g.events.push({ t: g.t, kind: "pick", from: q.who });
      }
      return to;
    }
    return g.t - q.set < 2.2 ? q.spot : in_;
  }

  function move() {
    for (const s in P) {
      const p = P[s], d = dist(p.at, p.to);
      let cap = p.cap;
      if (g.ball.by === s) cap = WITH_BALL;
      const fast = g.t < (p.fast || 0);
      if (fast) cap *= g.ball.by === s ? 1.25 : 1.42;
      if (g.t < (p.flat || 0)) cap *= 0.25;
      // Stuck behind the pick.
      if (g.picker?.set && g.picker.x === s && g.t - g.picker.set < 2.2 && dist(p.at, P[g.picker.who].at) < 58) {
        cap *= 0.3;
      }
      if (s === you && side(s) && g.armUp()) cap *= 0.35;
      if (late.includes(s)) continue;
      if (g.pen) cap = s === "G" ? g.pen.shot ? 260 : 60 : 150;
      const want = d < 2
        ? [0, 0]
        : [(p.to[0] - p.at[0]) / d * Math.min(cap, d * 4), (p.to[1] - p.at[1]) / d * Math.min(cap, d * 4)];
      // It takes a moment to get going or to turn round.
      const grip = s === "G" ? 0.25 : fast ? 0.2 : 0.11;
      p.v[0] += (want[0] - p.v[0]) * grip;
      p.v[1] += (want[1] - p.v[1]) * grip;
      p.at[0] = clamp(p.at[0] + p.v[0] * STEP, 26, 694);
      p.at[1] = clamp(p.at[1] + p.v[1] * STEP, 45, Math.max(395, p.at[1]));
      p.pace = (p.pace || 0) * 0.94 + Math.hypot(...p.v) * 0.06;
      // Without the ball, nobody on offense goes inside 2 meters in front of the goal.
      if (!side(s) && s !== "G" && g.ball.by !== s && g.ball.at[1] > p.at[1] && p.at[0] > 83 && p.at[0] < 636) {
        p.at[1] = Math.max(p.at[1], 118);
      }
    }
    // Two people can't be in the same place. Someone who has stopped is harder to move, which is what makes a pick work.
    const all = [...attackers, ...defenders];
    g.touch = null;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = P[all[i]], b = P[all[j]], d = dist(a.at, b.at) || 1, over = 42 - d;
        if (over <= 0) continue;
        const va = Math.hypot(...a.v), vb = Math.hypot(...b.v), share = clamp((va + 8) / (va + vb + 16), 0.1, 0.9);
        if (a.s === you || b.s === you) g.touch = a.s === you ? b.s : a.s;
        // Your teammate's pick holds its place.
        const still = g.picker?.set && g.t - g.picker.set < 2.2 ? g.picker.who : null;
        const part = a.s === still ? 0 : b.s === still ? 1 : share;
        const n = [(a.at[0] - b.at[0]) / d, (a.at[1] - b.at[1]) / d];
        a.at[0] += n[0] * over * part;
        a.at[1] += n[1] * over * part;
        b.at[0] -= n[0] * over * (1 - part);
        b.at[1] -= n[1] * over * (1 - part);
      }
    }
  }

  function flight() {
    const b = g.ball, f = b.fly;
    if (!f) {
      const p = P[b.by];
      b.at = holdAt(b.by);
      const [who, d] = near(p.at, defenders),
        goalSide = toLine(P[who].at, p.at, GOAL),
        deep = p.at[1] < 235 && Math.abs(p.at[0] - 360) < 150;
      const behind = P[who].at[1] > p.at[1] + 12 && goalSide[0] > 26;
      if (g.loose) {
        g.loose -= STEP;
        if (g.loose <= 0) {
          g.loose = 0;
          if (d < 50 && g.hold > 1.2 && rnd() < (g.turned() ? 0.75 : 0.1)) return kickout(who, b.by);
          if (d < 60 && rnd() < 0.5) return end("stolen", { by: who, from: b.by });
          g.hold = 0.6;
        }
        return;
      }
      if (freed(who)) return;
      // Going at the goal with the defender behind: they can only touch the ball. Rule 23.9. Sitting still isn't going at it.
      if (
        deep && behind && (g.turned() || b.by === you && !inFront(p.at)) && d < 48 && g.hold > 0.35 && rnd() < 0.012
      ) return end("penalty", { by: who, from: b.by });
      // Pressed: usually an ordinary foul and a free throw, and sometimes the ball is gone.
      if (who !== you && d < 50 && g.hold > 0.6 && !deep && !g.noShot && rnd() < 0.022) return foul(who, b.by);
      // A fake with somebody on you shows them the ball.
      const shown = b.by === you && g.faked && g.t - g.faked.t < 0.5 && !easy ? 3 : 1;
      if (
        who !== you && d < 47 && g.hold > (deep ? 1.9 : 2.4) / shown && rnd() < (easy ? 0.002 : 0.012) * shown
      ) {
        end("stolen", { by: who, from: b.by });
      }
      return;
    }
    f.left -= (f.lob ? LOB : f.who === "goal" ? SHOT : PASS) * STEP;
    const k = clamp(1 - f.left / f.all, 0, 1);
    b.at = [f.from[0] + (f.to[0] - f.from[0]) * k, f.from[1] + (f.to[1] - f.from[1]) * k];
    if (f.who !== "goal") {
      for (const x of defenders) {
        if (f.lob || x === f.free || f.tried.includes(x) || k < 0.28 || k > 0.93) continue;
        const out = x === you && g.t < (P[x].lunge || 0);
        if (dist(P[x].at, b.at) < (out ? 46 : REACH)) {
          f.tried.push(x);
          if (rnd() < (out ? 0.6 : 0.45)) return end("intercepted", { by: x, from: f.by, to: f.who });
        }
      }
    }
    if (f.left > 0) return;
    if (f.who === "goal") {
      return end(f.how, { from: f.by, odds: f.odds, ...(f.how === "blocked" ? { by: f.wall } : {}) });
    }
    if (dist(P[f.who].at, f.to) > 62) return end("missed", { from: f.by, to: f.who });
    const [hands] = near(P[f.who].at, defenders);
    if (rnd() > (f.lob ? (near(P[f.who].at, defenders)[1] < 75 ? 0.66 : 0.88) : fight(f.from, P[f.who].at))) {
      // Held while the ball was on its way, with the better position: that's a kickout.
      if (inFront(P[f.who].at) && dist(P[hands].at, f.from) > dist(P[f.who].at, f.from) - 12 && rnd() < 0.75) {
        return kickout(hands, f.who);
      }
      return end("intercepted", { by: hands, from: f.by, to: f.who });
    }
    g.ball = { at: b.at, by: f.who, fly: null };
    g.hold = 0;
    g.faked = null;
    g.fakes = 0;
    g.got = [...P[f.who].at];
    g.wait = f.who === you ? 99 : inFront(P[f.who].at) ? 0.5 : 0.55 + rnd() * 0.8;
    if (slip && f.who === you) mistake();
    g.events.push({ t: g.t, kind: "catch", to: f.who });
  }

  let n = 0;
  g.step = () => {
    if (g.over) return;
    if (g.pen) return penStep();
    g.t += STEP;
    g.clock -= STEP;
    g.hold += STEP;
    if (n % 3 === 0) past.push(Object.fromEntries(attackers.map((a) => [a, [...P[a].at]])));
    think();
    move();
    flight();
    if (g.pen) return snap();
    // Swimming straight into somebody, again and again, is a foul on you.
    if (!g.over && P[you] && !side(you) && g.touch && side(g.touch) && g.want) {
      const p = P[you], x = P[g.touch].at, w = dist(p.at, g.want) || 1, d = dist(p.at, x) || 1;
      const ahead = ((g.want[0] - p.at[0]) * (x[0] - p.at[0]) + (g.want[1] - p.at[1]) * (x[1] - p.at[1])) / w / d;
      const posting = p.at[1] < 235 && Math.abs(p.at[0] - 360) < 150;
      g.rough = !posting && ahead > 0.85 && w > 60 ? g.rough + STEP : Math.max(0, g.rough - STEP * 2);
      if (g.rough > 0.9 && rnd() < 0.03) return end("offensive", { by: g.touch, from: you });
    } else g.rough = Math.max(0, g.rough - STEP * 2);
    if (g.over) return;
    if (n++ % 3 === 0) snap();
    if (g.clock <= 0 && !(g.ball.fly?.who === "goal")) end("clock");
  };
  g.ball.at = holdAt(g.ball.by);
  if (penalty) foulShot({ from: side(you) ? "3" : you });
  snap();
  return g;
}
