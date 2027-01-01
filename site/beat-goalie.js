// @ts-check
// Beat the goalie, in Level up (level-up.js): you're the shooter, the goalie gives something away, and you choose where to
// shoot before a defender gets to you. The six things to look for come from "Reading the Goalie" (field-sources.js).
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { choose, confetti, p } from "./guide-parts.js?v=__BUILD__";
import { BESIDE, goalkeeper, shotAt, still, ZONES } from "./guide-people.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const panel = (/** @type {any[]} */ ...kids) => h("section", { class: "panel" }, ...kids);

/** @typedef {import("./guide-people.js").Tell} Tell */
/** open is where the shot goes in, for a goalie who's over to the left or has nothing on one side. The other side is the mirror.
 * @typedef {{ id: Tell, name: string, see: string, open: number[], do: string, why: string, from?: [string, string] }} Read */

// The numbers are places: 0 high left, 2 high right, 3 low left, 5 low right, and 6 and 7 close to the goalie, left and right.
const PLACES = [...ZONES, ...BESIDE], SPOTS = [0, 2, 3, 6, 7, 5], MIRROR = [2, 1, 0, 5, 4, 3, 7, 6];
/** @type {Read[]} */
export const READS = [
  {
    id: "deep",
    name: "Deep hands",
    see: "Their shoulders are low, and you can't see their hands.",
    open: [0, 2],
    do: "Shoot high.",
    why: "Deep hands have a long way to come up, so they can't get to a high corner in time.",
  },
  {
    id: "close",
    name: "Hands close in",
    see: "Both hands are right in front of their chest.",
    open: [0, 2, 3, 5],
    do: "Shoot wide.",
    why: "They expect a shot at their body, so any corner is open.",
  },
  {
    id: "wide",
    name: "Hands wide",
    see: "Their arms are stretched out to both sides.",
    open: [6, 7],
    do: "Shoot close to their body.",
    why: "They expect a corner, and their hands are too far out to come back in.",
  },
  {
    id: "up",
    name: "Hands out of the water",
    see: "Both hands are up in the air, toward one corner.",
    open: [2, 5],
    do: "Shoot at the other corner.",
    why: "A goalie pushes off the water to go sideways. With both hands in the air, they can't.",
    from: ["left flat, 2", "right flat, 4"],
  },
  {
    id: "post",
    name: "Tight to the near post",
    see: "They've moved all the way over to your side.",
    open: [2, 5],
    do: "Shoot at the far corner.",
    why: "They have the whole goal to cross.",
    from: ["left wing, 1", "right wing, 5"],
  },
  {
    id: "splash",
    name: "Splashing hands",
    see: "Their hands are churning on the surface.",
    open: [],
    do: "Fake, then shoot high while they sink.",
    why: "They're about to jump. A fake makes them go early, and they can't jump again until they've come down.",
  },
  {
    id: "light",
    name: "Quiet hands",
    see: "Their hands are on the surface, and nothing is moving.",
    open: [],
    do: "Fake, and look again.",
    why: "This goalie is ready for everything, so make them move first.",
  },
];
const readOf = (/** @type {string} */ id) => /** @type {Read} */ (READS.find((r) => r.id === id));
/** @param {number[]} zones @param {number} side */
const facing = (zones, side) => side > 0 ? zones : zones.map((z) => MIRROR[z]);

const GOALS = [
  "Goal! The goalie would like to speak to a manager.",
  "Goal! Straight into the net, which is more than we can say for you.",
  "Goal! You looked before you shot, and it shows.",
  "Goal! They never even waved at it.",
  "Goal! Somebody put that on the group chat.",
  "Goal! The net says thank you for visiting.",
];
const RANKS = [
  [10, "Sharpshooter", "Ten out of ten. Goalies will ask to change teams."],
  [8, "Top scorer", "You saw almost everything they gave you."],
  [5, "Getting your eye in", "Look at the hands first, then choose."],
  [0, "Very kind to goalies", "They loved it. Turn the clock off and have another look."],
];
/** How long you get, in seconds, for the first shots and the last ones. */
const PACE = { none: [0, 0], slower: [5, 3.5], game: [2.2, 1.2] };
const STORE = "beat-goalie";
/** @returns {Record<string, number>} the best score at each speed */
function readBest() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch (_) {
    return {};
  }
}
/** @param {string} pace @param {number} got */
function keepBest(pace, got) {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...readBest(), [pace]: got }));
  } catch (_) { /* no storage: no best score */ }
}

/** The parts of the goal you can tap. @param {(zone: number) => void} pick */
const targets = (pick) =>
  SPOTS.map((i) => {
    const [cx, cy] = PLACES[i].at;
    const spot = svg("circle", {
      cx,
      cy,
      r: i > 5 ? 15 : 17,
      fill: "#ffffff",
      "fill-opacity": 0.001,
      role: "button",
      tabindex: 0,
      "aria-label": PLACES[i].name,
      class: "guide-spot",
    });
    spot.addEventListener("pointerdown", () => pick(i));
    spot.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      pick(i);
    });
    return spot;
  });
/** Rings on what was open. @param {number[]} zones */
const rings = (zones) =>
  zones.map((i) => svg("circle", { cx: PLACES[i].at[0], cy: PLACES[i].at[1], r: 15, class: "beat-open" }));
/** Each thing to look for, one at a time, with what's open. */
function look() {
  let at = 0;
  const goal = goalkeeper();
  goal.over.setAttribute("aria-hidden", "true");
  const words = h("div", { role: "status", class: "beat-words" }), pick = h("div");
  function draw(focus = false) {
    const r = READS[at], open = r.id === "splash" ? [0, 2] : r.open;
    goal.tell(r.id, 1);
    fill(goal.over, rings(open));
    fill(
      pick,
      h(
        "div",
        { class: "filters", role: "group", "aria-label": "What to look for" },
        READS.map((x, i) =>
          h("button", {
            class: "fchip",
            text: x.name,
            "aria-pressed": String(i === at),
            onclick: () => {
              at = i;
              draw(true);
            },
          })
        ),
      ),
    );
    fill(words, h("b", { text: r.do }), p(r.see), p(r.why));
    if (focus) /** @type {HTMLElement} */ (pick.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return panel(pick, goal.root, words, cite("Jim Solum, Reading the Goalie", FIELD.goalie.link));
}

/** What the goalie does in ten shots: every read at least once, in a new order, and then harder ones.
 * @param {string[]} [only] only these, to work on what you missed */
export function tenShots(only) {
  const all = READS.map((r) => r.id), again = only?.length ? only : ["up", "splash", "light", "post", "wide", "deep"];
  const list = only?.length ? [] : [...all];
  while (list.length < 10) list.push(/** @type {Tell} */ (again[Math.floor(Math.random() * again.length)]));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.map((id) => ({ id, side: Math.random() < 0.5 ? 1 : -1 }));
}

function play() {
  let pace = "slower", at = 0, got = 0, said = Math.floor(Math.random() * GOALS.length), timer = 0;
  /** @type {ReturnType<typeof tenShots>} */ let shots = [];
  /** @type {string[]} */ let missed = [];
  /** now is what they show. open changes when a fake moves them. */
  /** @type {{ read: Read, side: number, now: Tell, open: number[], faked: boolean, done: boolean, zone: number | null,
   *   scored: boolean, began: number, wet: boolean } | null} */
  let live = null;
  const goal = goalkeeper({
    onDraw(time, it) {
      if (!live) return;
      if (live.zone === null || live.wet) return it.ball(null);
      live.began ||= time;
      const t = (time - live.began) / 620;
      const now = shotAt(live.zone, 100, still() ? 1 : t, false, !live.scored);
      if (t > 1 && now[0][1] > 124) {
        live.wet = true;
        it.splash(now[0], now[1], time);
        return it.ball(null);
      }
      it.ball(...now);
    },
  });
  const root = h("section", { class: "two-seconds beat-goalie", "aria-label": "Beat the goalie" });
  const score = h("div", { class: "guide-score" }), where = p("", "guide-lead beat-where");
  const bar = h("div", { class: "two-clock", "aria-hidden": "true" }, h("i"));
  const says = h("div", { role: "status", class: "two-says beat-says" });
  const fake = h("button", { class: "btn", text: "Fake", onclick: pump });
  const next = h("button", { class: "btn primary", text: "Next shot", onclick: () => ++at < 10 ? ask() : finish() });
  goal.over.setAttribute("role", "group");
  goal.over.setAttribute("aria-label", "The goal, and the goalie in it");

  /** @param {string[]} [only] */
  function start(only) {
    shots = tenShots(only);
    at = got = 0;
    missed = [];
    fill(root, score, where, goal.root, bar, h("div", { class: "beat-buttons" }, fake, next), says);
    ask();
    root.scrollIntoView({ block: "start" });
  }
  /** The bar runs down, and then it's too late. @param {number} seconds */
  function clock(seconds) {
    clearTimeout(timer);
    bar.classList.remove("on");
    if (!seconds) return;
    void bar.offsetWidth; // so the bar starts from full again
    bar.style.setProperty("--two-time", seconds + "s");
    bar.classList.add("on");
    timer = window.setTimeout(() => shoot(null), seconds * 1000);
  }
  const allowed = () => {
    const [first, last] = PACE[pace];
    return first && first + (last - first) * at / 9;
  };
  function ask() {
    const { id, side } = shots[at], read = readOf(id);
    live = {
      read,
      side,
      now: id,
      open: facing(read.open, side),
      faked: false,
      done: false,
      zone: null,
      scored: false,
      began: 0,
      wet: false,
    };
    goal.reach(null);
    goal.ball(null);
    goal.tell(id, side);
    fill(goal.over, targets(shoot));
    where.textContent = `You're at ${read.from ? read.from[side > 0 ? 0 : 1] : "the point, 3"}.`;
    fill(says, p("Look at their hands, then tap where you'd shoot."));
    fake.disabled = false;
    next.hidden = true;
    fake.hidden = false;
    draw();
    goal.hurry(true);
    clock(allowed());
  }
  const draw = () =>
    fill(
      score,
      h("span", { text: `Shot ${at + 1} of 10` }),
      h("span", { text: got + (got === 1 ? " goal" : " goals") }),
    );
  /** Your arm goes, and the ball stays in your hand. */
  function pump() {
    const one = live;
    if (!one || one.done || one.faked) return;
    one.faked = true;
    fake.disabled = true;
    const jumps = one.read.id === "splash" || one.read.id === "light";
    if (!jumps) {
      // They were already giving you something, and now they aren't.
      one.now = "light";
      one.open = [];
      goal.tell("light");
      fill(says, p("They had already given you something, and the fake gave them time to fix it."));
      return;
    }
    one.now = "jump";
    goal.tell("jump");
    fill(says, p("They jumped!"));
    clock(pace === "none" ? 0 : pace === "slower" ? 3.5 : 1.7);
    setTimeout(() => {
      if (live !== one || one.done) return;
      one.now = "sink";
      one.open = [0, 2];
      goal.tell("sink");
      fill(says, p("They're on the way down."));
    }, 420);
  }
  /** @param {number | null} zone where, or null when time ran out */
  function shoot(zone) {
    const one = live;
    if (!one || one.done || !root.isConnected) return;
    one.done = true;
    clock(0);
    one.zone = zone;
    // While they're in the air, the low corners are open too: they can't come down any faster.
    const open = one.now === "jump" ? [3, 5] : one.open;
    one.scored = zone !== null && open.includes(zone);
    if (one.scored) got++;
    else {
      missed.push(one.read.id);
      if (zone !== null) goal.reach(zone);
    }
    const spoiled = one.faked && one.read.open.length > 0;
    const first = one.scored
      ? GOALS[said++ % GOALS.length]
      : zone === null
      ? "Too late. Your defender got a hand on it."
      : "Saved.";
    const was = one.read.open.length ? facing(one.read.open, one.side) : [0, 2];
    fill(goal.over, rings(was));
    fill(
      says,
      h("p", {}, h("b", { text: first })),
      p(
        one.scored || !spoiled
          ? `${one.read.name}: ${one.read.do} ${one.read.why}`
          : `${one.read.name}: no fake needed. ${one.read.do}`,
      ),
    );
    draw();
    fake.hidden = true;
    next.hidden = false;
    next.textContent = at === 9 ? "See how you did" : "Next shot";
    next.focus({ preventScroll: true });
  }
  function finish() {
    live = null;
    goal.hurry(false);
    goal.ball(null);
    goal.reach(null);
    goal.tell(null);
    const best = readBest()[pace], [, rank, line] = RANKS.find(([least]) => got >= Number(least)) || RANKS[3];
    if (best == null || got > best) keepBest(pace, got);
    const weak = [...new Set(missed)];
    fill(
      root,
      h(
        "div",
        { class: "home-cheer" },
        got >= 8 ? confetti() : null,
        h("small", { text: `${got} of 10` }),
        h("h3", { text: rank, tabindex: -1 }),
        p(String(line)),
        best != null && got > best ? p(`That beats your best, which was ${best}.`) : null,
      ),
      weak.length
        ? h(
          "div",
          { class: "beat-missed" },
          h("b", { text: "What got past you" }),
          h(
            "ul",
            { class: "set-steps" },
            weak.map((id) => h("li", { text: `${readOf(id).name}: ${readOf(id).do}` })),
          ),
        )
        : null,
      weak.length ? h("button", { class: "btn primary", text: "Practice those", onclick: () => start(weak) }) : null,
      h("button", { class: weak.length ? "btn" : "btn primary", text: "Ten new shots", onclick: () => start() }),
      h("button", { class: "btn", text: "Change the speed", onclick: () => before(true) }),
    );
    root.querySelector("h3")?.focus({ preventScroll: true });
  }
  function before(focus = false) {
    const best = readBest()[pace];
    fill(
      root,
      h("b", { text: "How long you get" }),
      choose(
        "How long you get",
        [["slower", "Longer"], ["game", "Game speed"], ["none", "No clock"]],
        pace,
        (to) => {
          pace = to;
          before(true);
        },
      ),
      p(
        pace === "none"
          ? "Take as long as you like."
          : `You get ${PACE[pace][0]} seconds at first, and ${PACE[pace][1]} by the end.`,
        "muted",
      ),
      p(best == null ? "Ten shots. You can fake once on each." : `Your best is ${best} of 10.`),
      h("button", { class: "btn primary", text: "Start", onclick: () => start() }),
    );
    if (focus) {
      /** @type {HTMLElement} */ (root.querySelector(".seg [aria-pressed=true]")).focus({ preventScroll: true });
    }
  }
  before();
  return root;
}

export const beatGoalie = () => [
  p("The goalie gives something away. See it, and shoot there.", "guide-lead"),
  play(),
  h("h3", { class: "guide-big", text: "Seven things to look for" }),
  p("Tap each one. The rings are what's open."),
  look(),
  whereFrom(
    [FIELD.goalie],
    "The game scores your choice, so the right one always goes in. In the pool, a good goalie still saves some of them. How long you get is our own guess at game speed.",
  ),
];
