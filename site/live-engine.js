// @ts-check
// The game behind Play it live (live.js), with nothing about the screen in it, so it can also run thousands of plays in a test.
// Distances are in the units of the app's pool drawing (720 by 415). About 50 of them are a meter.
import { DEFENSES } from "./live-defenses.js?v=__BUILD__";

const GOAL = [360, 58], CORNER = { left: [282, 50], right: [438, 50] }, STEP = 1 / 30;
const FAST = 92, WITH_BALL = 74, DEFENDER = 88, GOALIE = 78, PASS = 430, LOB = 250, SHOT = 820, REACH = 19;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
/** How far p is from the line a to b, and how far along it. */
export function toLine(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], n = dx * dx + dy * dy || 1;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n, 0, 1);
  return [dist(p, [a[0] + dx * t, a[1] + dy * t]), t];
}

/** @param {{ defense: string, you: string, hand?: string, seed?: number, by?: string, clock?: number, slip?: boolean, mover?: string, easy?: boolean, feed?: string }} how */
export function newGame(
  { defense, you, hand = "right", seed = Math.random() * 1e9, by, clock, slip = false, mover, easy = false, feed },
) {
  let r = seed >>> 0;
  const rnd = () => {
    r = (r + 0x6d2b79f5) | 0;
    let t = Math.imul(r ^ (r >>> 15), 1 | r);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let D = DEFENSES[defense], on = D.on;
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
  let defenders = Object.keys(P).filter((s) => s[0] === "X");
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
    clock: clock || (on === "6v5" ? 20 : 30),
    over: null,
    log: [],
    events: [],
    ball: { at: [0, 0], by: by || (on === "6v5" ? "4" : "3"), fly: null },
    hold: 0,
    wait: 0.9,
    want: null,
    drive: null,
  };
  if (you === g.ball.by) g.wait = 99;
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
    let c = clamp(0.95 - d / 520, 0.04, 0.72) * (0.35 + 0.65 * flat);
    let blocks = 1;
    for (const x of defenders) {
      if (freed(x)) continue;
      const [off, along] = toLine(P[x].at, at, post), away = dist(P[x].at, at);
      if (off < 27 && along > 0.03 && away < 120) blocks *= 0.45;
      else if (away < 46) blocks *= 0.68;
    }
    // The closer the goalie is to that corner, the less of it is open.
    c *= blocks * clamp(0.46 + Math.abs(P.G.at[0] - post[0]) / 155, 0.45, 1.15);
    // A goalie who's still moving across leaves that side open.
    c += clamp((goalieSpot(at) - P.G.at[0]) * way / 60, 0, 1) * 0.22 * blocks;
    const throws = s === you ? hand : "right", bad = throws === "right" ? at[0] > 470 : at[0] < 250;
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
      : defenders.find((x) => !freed(x) && toLine(P[x].at, at, post)[0] < 27 && dist(P[x].at, at) < 120);
    const how = goal ? "goal" : wall && rnd() < 0.6 ? "blocked" : rnd() < 0.25 ? "wide" : "saved";
    const from = [...g.ball.at];
    const end = how === "goal"
      ? [post[0], 36]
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
    P[x].to = [694, 50];
    g.out = x;
    g.free = null;
    g.noShot = null;
    g.drive = null;
    g.loose = 0;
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
    g.ball = { at: [...P[by].at], by, fly: null };
    g.hold = 0;
    g.wait = by === you ? 99 : 1.2;
  };
  const startDrive = (who) => {
    g.drive = { who, to: [360 + (home(who)[0] - 360) * 0.35 + (who === "3" ? 70 : 0), 135], until: g.t + 3.2 };
  };
  const end = (kind, more = {}) => {
    g.over = { kind, t: g.t, ...more };
    snap();
  };
  const snap = () => {
    const at = {};
    for (const s in P) at[s] = [Math.round(P[s].at[0]), Math.round(P[s].at[1])];
    const f = { t: g.t, clock: g.clock, at, ball: [Math.round(g.ball.at[0]), Math.round(g.ball.at[1])], by: g.ball.by };
    if (g.ball.by) {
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
    const who = g.ball.by || (g.ball.fly?.who !== "goal" ? g.ball.fly?.who : g.ball.fly?.by) || "3";
    const table = D.at[as(who)] || D.at.Set, xy = table[as(x)] || D.at.Set[as(x)] || P[x].at, mine = x.slice(1);
    const old = past[Math.max(0, past.length - 9)] || null; // about a third of a second late, like a person
    const man = old?.[mine] || P[mine]?.at, from = base[mine];
    if (on === "6v5" && slip && cover[x]) return [...cover[x]];
    if (on === "6v5" || !man) return [...xy];
    const pull = defense === "press" || x === "X6" ? 0.95 : who === mine ? 0.85 : 0.55;
    return [xy[0] + (man[0] - from[0]) * pull, xy[1] + (man[1] - from[1]) * pull];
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

    // Attackers.
    const gone = P[you] && !side(you) && P[you].at[1] < home(you)[1] - 75 ? you : g.drive?.who;
    for (const a of attackers) {
      if (a === you) {
        P[a].to = g.want ? [...g.want] : [...P[a].at];
        continue;
      }
      let to = [...home(a)];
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

    // A teammate with the ball.
    const by = g.ball.by;
    if (by && by !== you && g.hold > g.wait) {
      // In a challenge, teammates leave the deciding to the person playing: nothing risky, and no shots until time is short.
      const calm = (c) =>
        !easy || c.to !== mover && (c.to === you ||
            (c.to === "shoot" ? g.clock < 5 : c.to === feed || c.to !== "6" && c.odds > 0.85 && !c.lob));
      const [first] = g.choices(by).filter(calm).filter((c) =>
        c.odds > (c.to === feed ? 0.75 : g.clock < 6 ? 0.45 : P[c.to] && inFront(P[c.to].at) ? 0.6 : 0.7)
      ).map((c) => ({ ...c, worth: c.worth * (c.to === you ? 1.25 : c.to === feed ? 1.7 : 1) }))
        .sort((a, b) => b.worth - a.worth);
      const good = g.clock < 4 ? 0.1 : (on === "6v5" ? 0.3 : 0.2) + g.clock / 30 * 0.18;
      // Turned, with the defender still holding on and no better shot: let it go and look for the kickout.
      if (first?.to === "let go") g.letGo();
      else if (g.canLetGo() && g.hold < 1.15 && !(first?.worth > 0.5)) { /* turn first */ }
      else if (g.loose) { /* wait for the whistle */ }
      else if (first?.to === "shoot" && first.worth > good) g.shoot(first.lob, first.side);
      else if (first && first.to !== "shoot" && first.worth > good) g.pass(first.to, first.lob);
      else {
        // Nothing yet: move it to somebody safe, and to the person playing a little more often.
        const safe = attackers.filter((a) =>
          a !== by && !(on === "6v5" ? as(a) === "2" || as(a) === "3" : a === "6") && g.passOdds(by, a) > 0.9
        );
        /** @type {Record<string, number>} */
        const turn = Object.fromEntries(safe.map((a) => [a, rnd() + (a === you ? 0.35 : 0)]));
        if (safe.length) g.pass(safe.sort((a, b) => turn[b] - turn[a])[0]);
        else g.wait = g.hold + 0.5;
      }
    }
  }

  function move() {
    for (const s in P) {
      const p = P[s], d = dist(p.at, p.to);
      let cap = p.cap;
      if (g.ball.by === s) cap = WITH_BALL;
      const want = d < 2
        ? [0, 0]
        : [(p.to[0] - p.at[0]) / d * Math.min(cap, d * 4), (p.to[1] - p.at[1]) / d * Math.min(cap, d * 4)];
      // It takes a moment to get going or to turn round.
      const grip = s === "G" ? 0.25 : 0.11;
      p.v[0] += (want[0] - p.v[0]) * grip;
      p.v[1] += (want[1] - p.v[1]) * grip;
      p.at[0] = clamp(p.at[0] + p.v[0] * STEP, 26, 694);
      p.at[1] = clamp(p.at[1] + p.v[1] * STEP, 45, 395);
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
        const n = [(a.at[0] - b.at[0]) / d, (a.at[1] - b.at[1]) / d];
        a.at[0] += n[0] * over * share;
        a.at[1] += n[1] * over * share;
        b.at[0] -= n[0] * over * (1 - share);
        b.at[1] -= n[1] * over * (1 - share);
      }
    }
  }

  function flight() {
    const b = g.ball, f = b.fly;
    if (!f) {
      const p = P[b.by];
      b.at = [p.at[0] + 20, p.at[1] - 20];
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
      // Going at the goal with the defender behind: they can only touch the ball. Rule 23.9.
      if (deep && behind && d < 48 && g.hold > 0.35 && rnd() < 0.012) return end("penalty", { by: who, from: b.by });
      // Pressed: usually an ordinary foul and a free throw, and sometimes the ball is gone.
      if (who !== you && d < 50 && g.hold > 0.6 && !deep && !g.noShot && rnd() < 0.022) return foul(who, b.by);
      if (d < 47 && g.hold > (deep ? 1.9 : 2.4) && rnd() < (easy ? 0.002 : 0.012)) {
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
        if (dist(P[x].at, b.at) < REACH) {
          f.tried.push(x);
          if (rnd() < 0.45) return end("intercepted", { by: x, from: f.by, to: f.who });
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
    g.got = [...P[f.who].at];
    g.wait = f.who === you ? 99 : inFront(P[f.who].at) ? 0.5 : 0.55 + rnd() * 0.8;
    if (slip && f.who === you) mistake();
    g.events.push({ t: g.t, kind: "catch", to: f.who });
  }

  let n = 0;
  g.step = () => {
    if (g.over) return;
    g.t += STEP;
    g.clock -= STEP;
    g.hold += STEP;
    if (n % 3 === 0) past.push(Object.fromEntries(attackers.map((a) => [a, [...P[a].at]])));
    think();
    move();
    flight();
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
  g.ball.at = [P[g.ball.by].at[0] + 20, P[g.ball.by].at[1] - 20];
  snap();
  return g;
}
