// @ts-check
// Play it live, in Level up (level-up.js): you're one player in a play that moves. The game is in live-engine.js, the pool in
// live-pool.js, and the challenges in live-challenges.js. What you've done stays on this device.
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { FIELD } from "./field-sources.js?v=__BUILD__";
import { choose, confetti, p } from "./guide-parts.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { CHALLENGES } from "./live-challenges.js?v=__BUILD__";
import { newGame } from "./live-engine.js?v=__BUILD__";
import { makePool, put } from "./live-pool.js?v=__BUILD__";
import { hand, keepHand } from "./throwing-hand.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @type {Record<string, string>} */
const NAMES = { 1: "left wing", 2: "left flat", 3: "point", 4: "right flat", 5: "right wing", 6: "center forward" };
/** @type {Record<string, string>} */
const UP = { 1: "left wing", 2: "left post", 3: "right post", 4: "left top", 5: "right top", 6: "right wing" };
/** On a counterattack. @type {Record<string, string>} */
const FAST = { 1: "wide on the left", 2: "left, with the ball", 4: "right", 5: "wide on the right" };
const placesFor = (/** @type {any} */ set) =>
  set.defense === "counter"
    ? set.side === "defend" ? ["1", "2", "3"] : Object.keys(FAST)
    : Object.keys(NAMES).filter((n) => !(set.side === "defend" && set.defense === "down" && n === "6"));
const nameOf = (/** @type {any} */ set) =>
  (set.defense === "counter" ? FAST : set.defense === "down" ? UP : NAMES)[set.you];
/** The moves past swimming, passing and shooting, in the order their buttons stand. */
const MOVES = { attack: ["fake", "lob", "letgo", "sprint", "pick"], defend: ["steal", "arm", "sprint"] };
/** @type {Record<string, [string, string]>} */
const KINDS = {
  press: ["High-Line Press", "Each defender stays close to one player."],
  m: ["M Zone", "One defender always stays back to help in front of the goal."],
  d24: ["2/4 Drop", "The flat farther from the ball is left alone, so that defender can help in front of the goal."],
  d45: ["4-5 Drop", "Number 4 or 5 is left alone, so that defender can help in front of the goal."],
  counter: ["Counterattack", "Four attack three, and two more defenders are swimming back to help."],
  down: ["Six on five", "The defense has one player fewer, so someone is always open."],
};
const SPEEDS = [["0.45", "Slow"], ["0.65", "Medium"], ["1", "Game speed"]];
const STORE = "tsunami.live";
const WAYS = /** @type {Record<string, string>} */ ({
  intercepted: "Intercepted.",
  stolen: "Stolen.",
  missed: "The pass missed.",
  clock: "The clock ran out.",
  offensive: "Foul on you.",
  late: "You waited too long.",
});
const WAY = /** @type {Record<string, number[]>} */ ({
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
});

/** @returns {{ set: Record<string, any>, done: Record<string, any>, tally: Record<string, any> }} */
function load() {
  const usual = { side: "attack", you: "2", defense: "press", speed: "0.45", more: "no", taught: false };
  /** @type {any} */ let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
  } catch (_) { /* start fresh */ }
  const set = { ...usual, ...saved.set };
  if (!KINDS[set.defense] || !NAMES[set.you]) Object.assign(set, usual);
  return { set, done: saved.done || {}, tally: saved.tally || {} };
}

const ten = (/** @type {number} */ x) => {
  const n = Math.max(1, Math.round(x * 10));
  return n + (n === 1 ? " time in 10" : " times in 10");
};
const secs = (/** @type {any} */ f) => {
  const n = Math.max(0, Math.round(f.clock));
  return n + (n === 1 ? " second left" : " seconds left");
};
const button = (/** @type {string} */ text, /** @type {() => void} */ onclick, more = {}) =>
  h("button", { class: "btn", text, onclick, ...more });
const big = (/** @type {string} */ text, /** @type {() => void} */ onclick) =>
  button(text, onclick, { class: "btn primary" });

export function playLive() {
  const { set, done, tally } = load();
  const save = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ set, done, tally }));
    } catch (_) { /* no storage: it lasts until the page closes */ }
  };
  const wins = (/** @type {any} */ c) => Math.min(3, done[c.id]?.wins || 0);

  const root = h("section", { class: "live", id: "live", "aria-label": "Play it live" });
  const water = /** @type {SVGSVGElement} */ (svg("svg", {
    viewBox: "0 0 720 415",
    class: "pool live-pool",
    role: "img",
    "aria-label": "The pool from above",
  }));
  const say = h("b", { class: "live-say", role: "status" }),
    clock = h("span", { class: "live-clock", "aria-hidden": "true" });
  const aim = h("p", { class: "muted live-aim" }), acts = h("div", { class: "live-acts" });
  const keys = h("p", { class: "muted live-keys" }), lesson = h("div", { class: "live-steps" });
  const stage = h(
    "div",
    { class: "live-stage" },
    aim,
    h("div", { class: "live-bar" }, say, clock),
    water,
    acts,
    lesson,
    keys,
  );
  const after = h("div", { class: "panel live-after" });

  /** What's being played: the setup, or a challenge. @type {any} */ let cur = set;
  /** @type {any} */ let task = null;
  /** @type {any} */ let g = null;
  /** @type {any} */ let pool = null;
  /** @type {any} */ let teaching = null;
  /** @type {any} */ let memo = {};
  /** @type {any} */ let note = null;
  let won = 0, seen = 0, raf = 0, last = 0, spare = 0, pace = "", lob = false, told = "", said = "", hinted = -9;
  let replay = 0, bestAt = 0;
  const held = new Set();
  const me = (x = cur) => (x.side === "defend" ? "X" : "") + x.you;
  const places = () => Object.fromEntries(Object.entries(g.P).map(([s, x]) => [s, x.at]));
  const tell = (/** @type {string} */ text) => {
    if (text !== told) say.textContent = told = text;
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    clearInterval(replay);
    replay = 0;
    g = teaching = null;
    held.clear();
  };
  const top = (/** @type {Element} */ x) => x.scrollIntoView({ block: "start" });

  /* ---------- before a play ---------- */
  const pick = (/** @type {string} */ key) => (/** @type {string} */ value) => {
    if (key === "hand") keepHand(value);
    else set[key] = value;
    home(true, key + value);
  };
  /** @param {string} label @param {string[][]} items @param {string} key */
  const chips = (label, items, key) => [
    h("b", { text: label }),
    h(
      "div",
      { class: "filters", role: "group", "aria-label": label },
      items.map(([value, text]) =>
        h("button", {
          class: "fchip",
          text,
          "aria-pressed": String(value === (key === "hand" ? hand() : set[key])),
          "data-k": key + value,
          onclick: () => pick(key)(value),
        })
      ),
    ),
  ];
  function home(open = false, focus = "") {
    stop();
    const d = set.side === "defend";
    if (!placesFor(set).includes(set.you)) set.you = "2";
    save();
    const up = CHALLENGES.find((c) => wins(c) < 3), t = tally[me(set) + set.defense];
    const first = set.taught ? button("Show me how again", teach) : big("Show me how", teach);
    fill(
      root,
      h(
        "div",
        { class: "panel" },
        p("You're one player in a play. Get open, then pass or shoot."),
        set.taught ? null : first,
        set.taught
          ? big(
            up ? "Next: " + up.title : "Play the last one again",
            () => intro(up || CHALLENGES[CHALLENGES.length - 1]),
          )
          : null,
        set.taught ? first : null,
      ),
      h("h3", { class: "guide-big", text: "Challenges" }),
      p("Each one teaches one move. Do each one three times.", "muted"),
      [["Offense", 0, 11], ["Defense", 11, 16], ["Put it together", 16, 17]].flatMap(([name, from, to]) => [
        h("h4", { text: name }),
        h(
          "ol",
          { class: "live-list" },
          CHALLENGES.slice(Number(from), Number(to)).map((c, n) => [c, n + Number(from)]).map(([c, i]) =>
            h(
              "li",
              {},
              h(
                "button",
                { class: "play-link", onclick: () => intro(c) },
                h(
                  "span",
                  {},
                  h("b", { text: `${i + 1}. ${c.title}` }),
                  h("small", {
                    text: wins(c) < 3
                      ? wins(c) ? `Done ${wins(c)} of 3 times` : "Not done yet"
                      : done[c.id].fast && !c.free
                      ? "✓ Done, at game speed too"
                      : "✓ Done",
                  }),
                ),
              ),
            )
          ),
        ),
      ]),
      h("h3", { class: "guide-big", text: "Free play" }),
      p(
        `You'll play ${
          d
            ? set.defense === "counter" ? "defense" : "defense, guarding number " + set.you
            : set.defense === "counter"
            ? `number ${set.you}, ${nameOf(set)}`
            : `number ${set.you}, the ${nameOf(set)}`
        }. ${KINDS[set.defense][1]}` +
          (t ? ` So far here: ${t.goals} ${t.goals === 1 ? "goal" : "goals"} in ${t.played}.` : ""),
      ),
      button("Play a whole play", () => start()),
      h(
        "div",
        { class: "live-pair" },
        button("Take a penalty shot", () => start("attack")),
        button("Stop a penalty shot", () => start("defend")),
      ),
      h(
        "details",
        { class: "fold", open: open || null },
        h("summary", {}, h("span", {}, h("b", { text: "Change the setup" }))),
        h(
          "div",
          { class: "fold-body live-setup" },
          chips("Which side you're on", [["attack", "Offense"], ["defend", "Defense"]], "side"),
          chips(
            "Your position",
            placesFor(set).map((n) => [n, d ? "X" + n : `${n}, ${nameOf({ ...set, you: n })}`]),
            "you",
          ),
          chips("The kind of play", Object.entries(KINDS).map(([k, [name]]) => [k, name]), "defense"),
          p(KINDS[set.defense][1], "muted"),
          chips("Speed", SPEEDS, "speed"),
          chips("The hand you throw with", [["right", "Right"], ["left", "Left"]], "hand"),
          chips("Extra moves", [["no", "Leave them out"], ["yes", "Add them"]], "more"),
          p(
            d ? "Putting your arm up to block, and sprints." : "Fakes, lobs, sprints, picks and drawing a kickout.",
            "muted",
          ),
        ),
      ),
      whereFrom(
        [
          "rules",
          "forward",
          "defender",
          "entry",
          "tactics",
          "driveIn",
          "drives",
          "picks",
          "goalie",
          "lob",
          "counter",
          "press",
          "tactical",
        ].map((id) => FIELD[id]),
        "The defenders go where our own plays say. How often a pass, a shot or a call goes your way is an estimate made for " +
          "this game, not something measured. Challenges with no name under them are how Tsunami plays it. The goal and " +
          "the distance from it are to scale. The pool is narrower than a real one, like the drawings in Team plays.",
      ),
    );
    if (focus) {
      /** @type {HTMLElement | null} */ (root.querySelector(`[data-k="${focus}"]`))?.focus({ preventScroll: true });
    }
  }
  function back() {
    home();
    top(root);
  }
  /** @param {any} c */
  function intro(c) {
    stop();
    task = c;
    pace = c.free ? c.speed : pace || c.speed;
    fill(
      root,
      h(
        "div",
        { class: "panel" },
        h("h3", { class: "guide-big", text: c.title, tabindex: -1 }),
        h("b", { text: c.goal }),
        p(c.how),
        c.from ? cite(FIELD[c.from].by.split(",")[0] + ", " + FIELD[c.from].name, FIELD[c.from].link) : null,
        c.free ? null : choose("Speed", SPEEDS, pace, (to) => {
          pace = to;
          intro(c);
          /** @type {HTMLElement | null} */ (root.querySelector(`[data-k="Speed${to}"]`))?.focus({
            preventScroll: true,
          });
        }),
        big("Start", () => play(c)),
        button("All challenges", back),
      ),
    );
    top(root);
    root.querySelector("h3")?.focus({ preventScroll: true });
  }
  /** @param {any} c */
  function play(c) {
    const you = c.sides ? c.sides[(done[c.id]?.wins || 0) % c.sides.length] : c.you || me(set);
    task = c;
    cur = {
      side: you[0] === "X" ? "defend" : "attack",
      you: you.slice(-1),
      defense: c.defense,
      speed: c.free ? c.speed : pace || c.speed,
      tools: c.tools || (c.free ? toolsFor(you[0] === "X" ? "defend" : "attack") : []),
    };
    begin();
  }
  /** In free play. Defenders can always go for the ball. */
  const toolsFor = (/** @type {"attack" | "defend"} */ side) =>
    set.more === "yes"
      // Picks and kickouts belong to a set offense with everybody in the pool.
      ? MOVES[side].filter((x) =>
        !(["letgo", "pick"].includes(x) && ["counter", "down"].includes(set.defense) || x === "pick" && set.you === "6")
      )
      : side === "defend"
      ? ["steal"]
      : [];
  /** @param {string} [penalty] only a penalty shot: "attack" to take it, "defend" to stop it */
  function start(penalty) {
    task = null;
    cur = { ...set, tools: toolsFor(set.side), penalty };
    if (penalty) Object.assign(cur, { side: penalty, defense: "press", tools: [] });
    begin();
  }

  /* ---------- playing ---------- */
  const act = (/** @type {() => void} */ f) => {
    if (g && !g.over && g.ball.by === me()) f();
  };
  const toggleLob = (to = !lob) => {
    lob = to;
    acts.querySelector("[data-k=lob]")?.setAttribute("aria-pressed", String(lob));
  };
  const pass = (/** @type {string} */ to) => act(() => g.pass(to, lob) && toggleLob(false));
  const shoot = (/** @type {string} */ side) => act(() => g.shoot(lob, side) && toggleLob(false));
  const foul = () => g && !g.over && g.foul();
  const has = (/** @type {string} */ x) => cur.tools.includes(x);
  /** @type {Record<string, [string, () => void]>} */
  const TOOLS = {
    fake: ["Fake", () => act(() => g.fake())],
    lob: ["Lob", () => toggleLob()],
    letgo: ["Let it go", () => act(() => g.letGo())],
    sprint: ["Sprint", () => g && !g.over && g.sprint()],
    pick: ["Pick for me", () => g && !g.over && g.pick()],
    steal: ["Steal", () => g && !g.over && g.steal()],
    arm: ["Arm up", () => g && !g.over && g.arm()],
  };
  const aimAt = (/** @type {string} */ side) => g?.pen ? g.penalty(side) : shoot(side);
  /** The buttons for a penalty shot: the two sides of the goal. */
  function penaltyButtons() {
    acts.dataset.kind = "penalty";
    const word = cur.side === "defend" ? "Jump" : "Shoot";
    fill(
      acts,
      ["left", "right"].map((side) =>
        button(`${word} ${side}`, () => aimAt(side), { "data-k": "penalty", class: "btn live-half live-shot" })
      ),
    );
    keys.textContent = `On a keyboard, A and S ${word === "Jump" ? "jump" : "shoot"} left and right.`;
  }

  function begin() {
    stop();
    g = newGame({
      defense: cur.defense,
      you: me(),
      hand: hand(),
      ...(task
        ? { by: task.by, clock: task.clock, feed: task.feed, slip: task.slip, mover: task.mover, easy: !task.free }
        : { penalty: !!cur.penalty }),
      // In a challenge that's about one thing, everybody throws right and a penalty ends it.
      lefties: !task,
      shots: !task || task.free,
    });
    memo = {};
    won = last = spare = 0;
    note = null;
    told = said = "";
    hinted = -9;
    seen = g.events.length;
    pool = makePool(water, Object.keys(g.P), me());
    stage.classList.remove("live-teach");
    fill(root, stage);
    const L = g.lefties;
    fill(
      aim,
      task && h("b", { text: task.title + ". " }),
      task
        ? task.goal
        : !cur.penalty && L.length
        ? L.length === 1
          ? `Number ${L[0]} throws left.`
          : `Numbers ${L.slice(0, -1).join(", ")} and ${L.at(-1)} throw left.`
        : null,
    );
    fill(lesson);
    const d = cur.side === "defend";
    keys.textContent = d
      ? "On a keyboard, arrow keys swim and F fouls." + (has("steal") ? " S goes for the ball." : "") +
        (has("arm") ? " A puts your arm up." : "") + (has("sprint") ? " Shift sprints." : "")
      : "On a keyboard, arrow keys swim, number keys pass, and A and S shoot left and right." +
        (has("fake") ? " F fakes." : "") + (has("lob") ? " L turns on a lob." : "") +
        (has("letgo") ? " D lets the ball go." : "") + (has("sprint") ? " Shift sprints." : "") +
        (has("pick") ? " P asks for a pick." : "");
    lob = false;
    acts.dataset.kind = d ? "defend" : "";
    const tools = [...d ? ["foul"] : [], ...cur.tools], one = tools.length === 1;
    const extra = tools.map((k, i) =>
      button(k === "foul" ? "Foul" : TOOLS[k][0], k === "foul" ? foul : TOOLS[k][1], {
        "data-k": k,
        "aria-pressed": k === "lob" ? "false" : null,
        // Five moves stand in a row of three and a row of two.
        class: "btn " +
          (one ? "live-wide" : tools.length === 5 && i < 3 || tools.length === 3 ? "live-third" : "live-half"),
      })
    );
    fill(
      acts,
      d ? extra : [
        ...g.attackers.filter((/** @type {string} */ a) => a !== me()).map((/** @type {string} */ a) =>
          button("To " + a, () => pass(a), {
            "data-k": "pass",
            class: g.attackers.length === 4 ? "btn live-third" : "btn",
          })
        ),
        ...extra,
        button("Shoot left", () => shoot("left"), { "data-k": "shoot", class: "btn live-half live-shot" }),
        button("Shoot right", () => shoot("right"), { "data-k": "shoot", class: "btn live-half live-shot" }),
      ],
    );
    if (g.pen) penaltyButtons();
    clock.hidden = !!task?.left || !!cur.penalty;
    top(stage);
    raf = requestAnimationFrame(tick);
  }
  /** What to do now, without the ball. It only changes every second or so, so there's time to read it. */
  function hint() {
    if (g.t - hinted < 0.9 && said) return said;
    hinted = g.t;
    if (task?.hint) return said = task.hint(g, memo);
    const by = g.ball.by, you = me(), at = g.P[you].at;
    const far = (/** @type {number[]} */ xy) => Math.hypot(xy[0] - at[0], xy[1] - at[1]);
    if (cur.side === "defend") {
      return said = far(g.rightSpot(you)) > 55 ? "Swim to the dashed circle." : `Good spot. Number ${by} has the ball.`;
    }
    const close = Math.min(
      ...Object.keys(g.P).filter((s) => s[0] === "X" && s !== g.out).map((s) => far(g.P[s].at)),
    );
    return said = g.passOdds(by, you) > 0.85 && close > 60
      ? "You're open. Wait for the pass."
      : "Swim away from your defender.";
  }
  /** Goes through what just happened, for the challenge. */
  function judge() {
    if (!task || won) return;
    const hear = (/** @type {string | undefined} */ x) => {
      if (x === "done") won = g.t;
      else if (x === "lost") g.over = { kind: "lost", t: g.t };
      else if (x) note = { text: x, until: g.t + 2.4 * Number(cur.speed) };
    };
    while (seen < g.events.length && !won) hear(task.check(g, g.events[seen++], memo));
    if (!won) hear(task.check(g, null, memo));
  }
  function steer() {
    if (!held.size) return;
    const d = [...held].reduce((a, k) => [a[0] + WAY[k][0], a[1] + WAY[k][1]], [0, 0]), at = g.P[me()].at;
    g.want = d[0] || d[1] ? [at[0] + d[0] * 90, at[1] + d[1] * 90] : null;
  }
  function line() {
    const mine = g.ball.by === me();
    if (won) return "That's it.";
    if (g.pen) {
      const q = g.pen;
      if (q.shot) return told;
      if (q.mine) return q.whistle ? "Shoot now." : "Penalty shot. Watch the goalie, and wait for the whistle.";
      return q.dive ? "You jumped " + q.dive + "." : q.whistle ? "Watch the ball." : "Penalty shot. You're the goalie.";
    }
    if (note && g.t < note.until) return note.text;
    const e = [...g.events].reverse().find((x) => x.kind === "foul" || x.kind === "kickout");
    if (e && g.t - e.t < (e.kind === "foul" ? 1.6 : 3)) {
      if (e.kind === "kickout") return `${e.from} is kicked out. Six on five.`;
      if (e.to === me()) return "You were fouled. Free throw.";
      return e.from === me() ? `You fouled ${e.to}. Now drop back.` : `${e.to} was fouled.`;
    }
    if (mine) {
      if (g.noShot === me()) return "Pass it. You can't shoot yet.";
      const f = g.faked;
      if (!task?.ball && f && g.t - f.t < 1.2) return f.bit ? `The goalie went ${f.side}.` : "The goalie didn't move.";
      return task?.ball ? task.ball(g) : "Your ball. Pass or shoot.";
    }
    const call = g.picker;
    if (call && !mine && !task?.hint) {
      return call.set ? `Swim around ${call.who} to the goal.` : `Hold still. ${call.who} is coming to set the pick.`;
    }
    if (task?.left && g.ball.by) return task.left(memo) + ".";
    return g.ball.by ? hint() : told;
  }
  const ended = () => g.over || won && !g.ball.fly && g.t - won > 0.35;
  const dim = (/** @type {string | null} */ out) => {
    for (const s in pool.people) pool.people[s].all.setAttribute("opacity", s === out ? 0.4 : 1);
  };
  function tick(/** @type {number} */ now) {
    if (!g || !root.isConnected) return;
    spare += (last ? Math.min(0.1, (now - last) / 1000) : 0) * Number(cur.speed);
    last = now;
    while (spare > 1 / 30 && !ended()) {
      const was = g.events.length;
      steer();
      if (g.ball.by) task?.look?.(g, memo);
      g.step();
      judge();
      spare -= 1 / 30;
      for (const e of g.events.slice(was)) {
        if (["catch", "shot", "foul"].includes(e.kind)) pool.splash(g.P[e.to || e.from].at);
        if (e.kind === "penalty") penaltyButtons();
      }
    }
    // A fake lifts the ball for a moment.
    const up = g.faked && g.t - g.faked.t < 0.35 ? 12 : 0;
    pool.show(places(), [g.ball.at[0], g.ball.at[1] - up], g.ball.by, 0, {
      you: g.pen && !g.pen.mine ? "G" : me(),
      arm: g.armUp() ? me() : null,
    });
    clock.textContent = String(Math.max(0, Math.ceil(g.clock)));
    const mine = g.ball.by === me();
    if (g.pen) pool.ghost.setAttribute("visibility", "hidden");
    else if (cur.side === "defend" && (cur.speed !== "1" || task)) {
      pool.ghost.setAttribute("visibility", "visible");
      put(pool.ghost, task?.spot ? task.spot(g, memo) : g.rightSpot(me()));
    }
    for (const b of /** @type {any} */ (acts.children)) {
      const k = b.dataset.k;
      if (k === "foul") {
        const who = g.canFoul();
        b.disabled = !who;
        b.textContent = who ? "Foul " + who : "Foul";
      } else if (k === "shoot") b.disabled = !mine || g.noShot === me();
      else if (k === "letgo") b.disabled = !mine || !g.canLetGo() || !!g.loose;
      else if (k === "pass" || k === "lob") b.disabled = !mine;
      else if (k === "fake") b.disabled = !mine || !!g.loose || g.faked && g.t - g.faked.t < 1.2;
      else if (k === "sprint") b.disabled = g.rest() < 1;
      else if (k === "pick") b.disabled = !g.canPick();
      else if (k === "steal") b.disabled = !g.canSteal();
      else if (k === "arm") b.disabled = g.armUp();
      else if (k === "penalty") b.disabled = g.pen.mine ? !g.pen.whistle || !!g.pen.shot : !!g.pen.dive;
    }
    tell(line());
    dim(g.out);
    if (!ended()) return void (raf = requestAnimationFrame(tick));
    if (g.over?.kind === "goal") pool.goal();
    if (["goal", "saved", "blocked"].includes(g.over?.kind)) pool.splash(g.ball.at, true);
    const mineNow = g;
    for (const b of /** @type {any} */ (acts.children)) b.disabled = true;
    setTimeout(() => g === mineNow && root.isConnected && finish(), 600);
  }

  /* ---------- the pool: drag to swim, tap to pass or shoot ---------- */
  /** @type {any} */ let press = null;
  const where = (/** @type {PointerEvent} */ e) => {
    const r = water.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * 720, (e.clientY - r.top) / r.height * 415];
  };
  const inGoal = (/** @type {number[]} */ [x, y]) => y < 78 && x > 215 && x < 505;
  water.addEventListener("pointerdown", (e) => {
    if (!teaching && (!g || g.over)) return;
    e.preventDefault();
    try {
      water.setPointerCapture(e.pointerId);
    } catch (_) { /* fine without it */ }
    const xy = where(e), t = teaching;
    if (g?.pen) return void (inGoal(xy) && aimAt(xy[0] < 360 ? "left" : "right"));
    if (!t) return void (press = { xy, moved: false });
    if (t.step === 1) {
      t.drag = true;
      t.to[2] = xy;
    } else if (inGoal(xy)) t.goal();
    else if (Math.hypot(xy[0] - t.P[6][0], xy[1] - t.P[6][1]) < 60) t.six();
  });
  water.addEventListener("pointermove", (e) => {
    if (teaching?.drag && teaching.step === 1) teaching.to[2] = where(e);
    if (!press || !g || g.over) return;
    const xy = where(e);
    if (Math.hypot(xy[0] - press.xy[0], xy[1] - press.xy[1]) > 14) press.moved = true;
    if (press.moved) g.want = xy;
  });
  water.addEventListener("pointerup", () => {
    if (teaching) teaching.drag = false;
    const was = press;
    press = null;
    if (!was || was.moved || !g || g.over) return;
    if (g.ball.by === me()) {
      if (inGoal(was.xy)) return shoot(was.xy[0] < 360 ? "left" : "right");
      const [near] = g.attackers.filter((/** @type {string} */ a) => a !== me())
        .map((/** @type {string} */ a) => [a, Math.hypot(g.P[a].at[0] - was.xy[0], g.P[a].at[1] - was.xy[1])])
        .sort((/** @type {any} */ a, /** @type {any} */ b) => a[1] - b[1]);
      if (near[1] < 46) return pass(near[0]);
    }
    g.want = was.xy;
  });
  water.addEventListener("pointercancel", () => {
    press = null;
    if (teaching) teaching.drag = false;
  });
  const use = (/** @type {string} */ k) => has(k) && TOOLS[k][1]();
  const down = (/** @type {KeyboardEvent} */ e) => {
    if (!root.isConnected && g) return leave();
    if (!g || g.over || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/** @type {Element} */ (e.target).closest?.("input,textarea,select,dialog")) return;
    const k = e.key.toLowerCase();
    if (WAY[e.key]) {
      e.preventDefault();
      held.add(e.key);
    } else if (/^[1-6]$/.test(k)) pass(k);
    else if (g.pen) {
      if (k === "a" || k === "s") aimAt(k === "a" ? "left" : "right");
    } else if (cur.side === "defend") {
      if (k === "f") foul();
      else if (k === "s") use("steal");
      else if (k === "a") use("arm");
      else if (k === "shift") use("sprint");
    } else if (k === "a" || k === "s") shoot(k === "a" ? "left" : "right");
    else if (k === "f") use("fake");
    else if (k === "l") use("lob");
    else if (k === "d") use("letgo");
    else if (k === "p") use("pick");
    else if (k === "shift") use("sprint");
  };
  const letUp = (/** @type {KeyboardEvent} */ e) => {
    if (held.delete(e.key) && !held.size && g) g.want = null;
  };
  const away = () => {
    last = 0;
    if (held.size && g) g.want = null;
    held.clear();
  };
  addEventListener("keydown", down);
  addEventListener("keyup", letUp);
  addEventListener("blur", away);
  addEventListener("hashchange", leave);
  /** Another page: nothing keeps running. */
  function leave() {
    setTimeout(() => {
      if (root.isConnected) return;
      stop();
      removeEventListener("keydown", down);
      removeEventListener("keyup", letUp);
      removeEventListener("blur", away);
      removeEventListener("hashchange", leave);
    }, 1000);
  }

  /* ---------- afterward ---------- */
  function finish() {
    const o = g.over || { kind: "done" }, log = g.log, you = me(), d = cur.side === "defend";
    /** @type {string[]} */ const notes = [];
    if (o.penalty) return penaltyDone(o);
    if (!task) {
      const t = tally[you + cur.defense] ||= { goals: 0, played: 0 };
      t.played++;
      if (o.kind === "goal") t.goals++;
    }
    const who = (/** @type {string} */ s) => s === you ? "you" : "number " + s;
    const own = o.from === you, whose = own ? "Your" : o.from + "'s";
    const shot = [...g.events].reverse().find((e) => e.kind === "shot");
    let head = WAYS[o.kind] || "", text = "", showBest = true;
    if (o.kind === "goal") head = own ? "You scored." : o.from + " scored.";
    if (o.kind === "saved") head = whose + " shot was saved.";
    if (o.kind === "blocked") {
      head = o.by === you ? "You blocked it." : `${o.by} blocked ${own ? "your" : o.from + "'s"} shot.`;
    }
    if (o.kind === "wide") head = whose + " shot went wide.";
    if (o.kind === "penalty") {
      head = own
        ? "You earned a penalty shot."
        : d && o.by === you
        ? "You gave up a penalty shot."
        : o.from + " earned a penalty shot.";
      notes.push("Inside 6 meters, a defender behind you can only touch the ball. Rule 23.9.");
    }
    if (o.kind === "out") {
      head = "You were kicked out.";
      notes.push(`Number ${o.from} didn't have the ball when you held them. Without the ball, that's a kickout.`);
    }
    if (o.kind === "offensive") notes.push("You kept swimming straight into your defender. Go around them instead.");
    if (["intercepted", "stolen"].includes(o.kind) && o.by) {
      head = o.by === you ? "You won the ball." : o.by + " won the ball.";
    }
    const k = g.events.find((/** @type {any} */ e) => e.kind === "kickout");
    if (k && o.kind !== "out") {
      const f = log.find((/** @type {any} */ x) => x.t >= k.t) || log[0];
      notes.push(`${k.from} was kicked out with ${secs(f)}, so it was six on five after that.`);
    }
    if (o.odds) {
      notes.push(
        `A shot from there, at that corner, goes in about ${ten(o.odds)}.` +
          (own && shot.best > o.odds + 0.08 ? ` The other corner was about ${ten(shot.best)}.` : ""),
      );
    }
    if (o.kind === "intercepted") {
      notes.push(`The pass was from ${who(o.from)} to ${who(o.to)}. Watch where ${who(o.by)} was when it left.`);
    }
    bestAt = log.length - 1;
    if (d) {
      const off = log.filter((/** @type {any} */ f) => f.by && f.right)
        .map((
          /** @type {any} */ f,
        ) => [Math.hypot(f.at[you][0] - f.right[0], f.at[you][1] - f.right[1]), log.indexOf(f)]);
      const ok = off.filter((/** @type {number[]} */ x) => x[0] < 50).length / (off.length || 1);
      const [worst] = off.sort((/** @type {number[]} */ a, /** @type {number[]} */ b) => b[0] - a[0]);
      notes.push(`You were where the play wants you ${Math.round(ok * 100)}% of the time.`);
      showBest = !!worst && worst[0] > 50;
      if (showBest) {
        bestAt = worst[1];
        notes.push(`You were farthest out of place with ${secs(log[bestAt])}, when ${log[bestAt].by} had the ball.`);
      }
      text = o.kind === "out"
        ? "Only foul someone who has the ball."
        : o.kind === "penalty" && o.by === you
        ? "Once they're past you and close to the goal, touch only the ball."
        : ok > 0.8
        ? "You were in the right place almost the whole time."
        : `You were out of place when ${log[bestAt].by || "the other team"} had the ball.`;
    } else {
      /** @type {any} */ let best = null;
      /** @type {any} */ let mine = null;
      log.forEach((/** @type {any} */ f, /** @type {number} */ i) => {
        // Only what anyone would call open.
        const b = f.best?.find((/** @type {any} */ x) => x.open);
        if (b && f.by === you && (!best || b.worth > best.b.worth)) best = { b, i, f };
        if (f.by && f.by !== you && f.mine && (!mine || f.mine > mine.f.mine)) mine = { i, f };
      });
      if (best) {
        const { b, f } = best;
        bestAt = best.i;
        notes.push(
          b.to === "let go"
            ? `Your best chance with the ball was to let it go and draw a kickout, with ${secs(f)}.`
            : b.to === "shoot"
            ? `Your best chance with the ball was ${b.lob ? "a lob" : "your own shot"} at the ${b.side} corner, with ${
              secs(f)
            }: about ${ten(b.worth)}.`
            : `Your best chance with the ball was a ${b.lob ? "lob" : "pass"} to ${b.to}, with ${
              secs(f)
            }. That pass and a shot score about ${ten(b.worth)}.`,
        );
      }
      const made = own && o.odds ? o.odds : 0, b = best?.b;
      if (o.kind === "offensive") text = "Swim around your defender, not into them.";
      else if (own && o.kind === "goal") text = "You found a good shot and took it.";
      else if (own && o.kind === "penalty") text = "You got past your defender, and they fouled you from behind.";
      else if (!best) {
        text = "You never got the ball. Keep moving away from your defender, so there's room to pass to you.";
      } else if (made && shot.best > made + 0.08) {
        text = `The ${
          shot.side === "left" ? "right" : "left"
        } corner was more open. Look at the goalie before you shoot.`;
      } else if (b.to === "let go") text = "Your best chance was to let the ball go while you were being held.";
      else if (b.to !== "shoot" && b.worth > made + 0.1) {
        text = `Number ${b.to} was open. Passing there was your best chance.`;
      } else if (b.to === "shoot" && !own) {
        text = b.worth > 0.3
          ? "You had a good shot and didn't take it."
          : "You kept the ball moving. Getting closer to the goal would give you a better shot.";
      } else if (b.to === "shoot" && b.worth > made + 0.1) text = "You had a better shot at another moment.";
      else if (made > 0.35) text = "That was a good shot. It just didn't go in this time.";
      else if (made) text = "That was a hard shot. Get closer, or get your defender out of the way first.";
      else text = "Nothing was open yet. Keep the ball until something is.";
      if (mine) {
        if (!best) bestAt = mine.i;
        notes.push(
          `Without the ball, you were most dangerous with ${secs(mine.f)}. A shot from there goes in about ${
            ten(mine.f.mine)
          }.`,
        );
      }
    }
    let again = big("Play again", () => start()), cheer = false;
    if (task) {
      const c = task, next = CHALLENGES[CHALLENGES.indexOf(c) + 1];
      again = big("Try again", () => play(c));
      if (won) {
        const first = wins(c) < 3, x = done[c.id] ||= { wins: 0 };
        x.wins++;
        if (cur.speed === "1") x.fast = true;
        const n = wins(c);
        cheer = first && n === 3;
        showBest = false;
        head = n < 3 ? `Done. ${n} of 3.` : first ? "Challenge finished." : "Done again.";
        text = c.done;
        if (!d && c.id !== "last") {
          if (o.kind === "goal") text += " And it went in.";
          else if (own && ["saved", "blocked", "wide"].includes(o.kind)) {
            text += " It didn't go in, but it was the right choice.";
          }
        }
        again = n < 3
          ? big(`Do it again, ${n + 1} of 3`, () => play(c))
          : first && next
          ? big("Next: " + next.title, () => intro(next))
          : cur.speed === "1"
          ? big("Play again", () => play(c))
          : big("Try it at game speed", () => {
            pace = "1";
            play(c);
          });
      } else if (o.kind === "lost") {
        head = c.lost;
        text = c.after || "Start swimming as soon as the ball leaves someone's hand.";
      } else if (o.kind === "out" || o.kind === "penalty" && d) { /* what the referee called says enough */ }
      else if (d || o.kind === "goal") text = "That one didn't count for this challenge. " + c.goal;
      else if (c.miss && !["offensive", "penalty"].includes(o.kind)) {
        text = own && o.odds && c.id === "drop" ? `A shot like that goes in about ${ten(o.odds)}. ${c.miss}` : c.miss;
      }
      if (c.spot) showBest = false;
    }
    save();
    results(head, text, notes, { again, showBest, cheer });
  }
  /** After a penalty shot, yours or theirs. @param {any} o */
  function penaltyDone(o) {
    const mine = cur.side === "attack", goal = o.kind === "goal";
    const before = [...g.events].reverse().find((e) => e.kind === "penalty"), notes = [];
    if (!cur.penalty && before) {
      notes.push(
        mine
          ? `Number ${
            before.from === me() ? me() + ", you," : before.from
          } earned it. Inside 6 meters, a defender behind you can only touch the ball. Rule 23.9.`
          : "Inside 6 meters, a defender behind the shooter can only touch the ball. Rule 23.9.",
      );
      const t = tally[me() + cur.defense] ||= { goals: 0, played: 0 };
      if (!task) {
        t.played++;
        if (goal) t.goals++;
      }
    }
    let head = "", text = "";
    if (o.kind === "late") {
      head = WAYS.late;
      text = "You have to shoot right after the whistle, in one movement. Rule 24.4.";
    } else if (mine) {
      head = goal ? "You scored." : o.kind === "wide" ? "Your shot went wide." : "The goalie saved it.";
      text = o.guess && o.guess !== g.pen.way
        ? "The goalie went the other way."
        : o.guess
        ? "You shot at the side the goalie jumped to. Sometimes they lean that way before the whistle, so look first."
        : "The goalie stayed in the middle.";
    } else {
      head = goal ? "They scored." : o.kind === "wide" ? "The shot went wide." : "You saved it.";
      text = !o.dive
        ? "You stayed in the middle. Jump when you see which way the ball is going."
        : o.dive === g.pen.way
        ? goal ? "You went the right way, and it still went in. That happens a lot." : "You went the right way."
        : "You jumped before the ball moved, or to the wrong side. Wait until the ball leans one way.";
    }
    let again = cur.penalty ? big("Again", () => start(cur.penalty)) : big("Play again", () => start());
    if (task) {
      again = big("Try again", () => play(task));
      if (goal && mine) {
        const x = done[task.id] ||= { wins: 0 };
        x.wins++;
        head = wins(task) < 3 ? `Done. ${wins(task)} of 3.` : "Challenge finished.";
        text = task.done;
      }
    }
    save();
    results(head, text, notes, { again, showBest: false, cheer: false });
  }
  /** @param {string} head @param {string} text @param {string[]} notes @param {any} how */
  function results(head, text, notes, { again, showBest, cheer }) {
    const log = g.log, d = cur.side === "defend";
    const when = h("span", { class: "muted" });
    const scrub = /** @type {HTMLInputElement} */ (h("input", {
      type: "range",
      min: 0,
      max: log.length - 1,
      value: log.length - 1,
      "aria-label": "Replay",
      oninput: () => {
        pause();
        at(Number(scrub.value));
      },
    }));
    const watch = button("Play the replay", () => {
      if (replay) return pause();
      let i = Number(scrub.value);
      if (i >= log.length - 1) i = 0;
      watch.textContent = "Pause";
      top(stage);
      replay = window.setInterval(() => {
        if (!root.isConnected || i >= log.length) return pause();
        at(i++);
      }, 110);
    });
    const pause = () => {
      clearInterval(replay);
      replay = 0;
      watch.textContent = "Play the replay";
    };
    /** One moment of the play. @param {number} i */
    const at = (i) => {
      const f = log[i];
      if (!f) return;
      scrub.value = String(i);
      when.textContent = secs(f);
      scrub.setAttribute("aria-valuetext", secs(f));
      clock.textContent = String(Math.max(0, Math.ceil(f.clock)));
      pool.show(f.at, f.ball, f.by, 0.1, { you: f.pen && d ? "G" : me() });
      const right = f.right && !f.pen && !task?.spot;
      pool.ghost.setAttribute("visibility", right ? "visible" : "hidden");
      if (right) put(pool.ghost, f.right);
      const open = d || !f.by || f.pen
        ? []
        : f.best.filter((/** @type {any} */ b) => b.worth > 0.12 && b.open && b.to !== "let go");
      fill(
        pool.lines,
        open.map((/** @type {any} */ b) =>
          svg("path", {
            d: `M${f.at[f.by]}L${b.to === "shoot" ? [b.side === "left" ? 282 : 438, 50] : f.at[b.to]}`,
            stroke: "#ffffff",
            "stroke-width": 3 + b.worth * 22,
            "stroke-opacity": 0.8,
            "stroke-linecap": "round",
            "stroke-dasharray": b.lob ? "2 16" : null,
          })
        ),
      );
      dim(f.out || null);
    };
    fill(
      after,
      cheer ? confetti() : null,
      h("h3", { class: "guide-big", text: head, tabindex: -1 }),
      p(text),
      again,
      showBest
        ? button("Show me", () => {
          pause();
          at(bestAt);
          tell(
            d
              ? "The dashed circle is where to be."
              : log[bestAt].by === me()
              ? "The thickest line was your best choice."
              : "This is where you were most dangerous.",
          );
          top(stage);
        })
        : null,
      task ? button("All challenges", back) : button("Change the setup", () => {
        home(true);
        top(root);
      }),
      h(
        "details",
        { class: "fold" },
        h("summary", {}, h("span", {}, h("b", { text: "Watch the whole play" }))),
        h(
          "div",
          { class: "fold-body live-setup" },
          when,
          scrub,
          p(
            d
              ? "The dashed circle is where the play wants you."
              : "The lines are the best things the player with the ball could do. A thicker line is a better chance, and a dotted one is a lob.",
            "muted",
          ),
          watch,
          h("ul", { class: "set-steps" }, notes.map((x) => h("li", { text: x }))),
        ),
      ),
    );
    fill(acts);
    fill(lesson);
    fill(root, stage, after);
    keys.textContent = "";
    tell(head);
    at(log.length - 1);
    /** @type {HTMLElement} */ (after.querySelector("h3")).focus({ preventScroll: true });
  }

  /* ---------- show me how: the same pool with five people in it, one thing at a time ---------- */
  /** @type {[number, number]} */
  const SPOT = [215, 175];
  function teach() {
    stop();
    cur = { ...set, side: "attack", you: "2" };
    /** @type {Record<string, number[]>} */
    const P = { 2: [185, 300], X2: [225, 250], 3: [360, 360], 6: [420, 165], G: [335, 49] };
    /** @type {any} */
    const T = teaching = { P, to: {}, ball: [382, 336], holder: "3", fly: null, step: 0 };
    pool = makePool(water, Object.keys(P), "2");
    told = keys.textContent = "";
    fill(aim);
    fill(acts);
    clock.hidden = true;
    fill(root, stage);
    stage.classList.add("live-teach");
    const ghost = (/** @type {string} */ to) => pool.ghost.setAttribute("visibility", to);
    const six = (/** @type {number} */ to) => pool.people[6].all.setAttribute("opacity", to);
    six(0.25);
    const actions = (/** @type {HTMLElement[]} */ ...list) => {
      fill(lesson, list);
      list[0]?.focus({ preventScroll: true });
    };
    /** @param {number[]} to @param {number} time @param {() => void} then */
    const fly = (to, time, then) => {
      T.holder = null;
      T.fly = { from: [...T.ball], to, secs: time, t: 0, then };
      actions();
    };
    const steps = [
      () => {
        tell("This is you, number 2. Number 3 is on your team and has the ball.");
        actions(big("Next", () => go(1)));
      },
      () => {
        tell("X2 is guarding you. Drag yourself to the dashed circle.");
        ghost("visible");
        put(pool.ghost, SPOT);
        actions(button("Swim there for me", () => T.to[2] = SPOT));
      },
      () => {
        ghost("hidden");
        T.to = {};
        tell("Now you're open, so 3 passes to you.");
        fly([P[2][0] + 20, P[2][1] - 20], 1.1, () => {
          T.holder = "2";
          go(3);
        });
      },
      () => {
        tell("The goalie is on the left. Tap the right side of the goal.");
        actions(big("Shoot right", () => T.goal()));
      },
      () => {
        pool.goal();
        pool.splash(T.ball, true);
        tell("You scored.");
        actions(big("Next", () => go(5)));
      },
      () => {
        Object.assign(P, { 2: [185, 290], X2: [222, 232], G: [335, 49] });
        T.to = {};
        T.holder = "2";
        six(1);
        tell("This time X2 is in your way, but 6 is open. Tap 6 to pass.");
        actions(big("Pass to 6", () => T.six()));
      },
      () => {
        tell("6 scored. You find the open player, or you get open yourself.");
        set.taught = true;
        save();
        actions(big("First challenge", () => intro(CHALLENGES[0])), button("All challenges", back));
      },
    ];
    const go = (/** @type {number} */ n) => {
      if (teaching !== T) return;
      T.step = n;
      steps[n]();
    };
    T.goal = () => {
      if (T.step === 3 && !T.fly) fly([421, 36], 0.6, () => go(4));
      else if (T.step === 5) tell("X2 would block that. Tap 6 to pass instead.");
    };
    T.six = () => {
      if (T.step !== 5 || T.fly) return;
      fly([P[6][0] + 20, P[6][1] - 20], 0.9, () => {
        T.holder = "6";
        setTimeout(() => teaching === T && fly([299, 36], 0.5, () => go(6)), 500);
      });
    };
    go(0);
    top(stage);
    let before = 0;
    const frame = (/** @type {number} */ now) => {
      if (teaching !== T || !root.isConnected) return;
      const dt = before ? Math.min(0.05, (now - before) / 1000) : 0;
      before = now;
      for (const s in T.to) {
        const d = Math.hypot(T.to[s][0] - P[s][0], T.to[s][1] - P[s][1]), m = Math.min(d, 95 * dt);
        if (d > 1) P[s] = P[s].map((n, i) => n + (T.to[s][i] - n) / d * m);
      }
      if (T.step === 1) {
        // The defender follows, a little too slowly.
        const a = [P[2][0] + 46, P[2][1] + 30], d = Math.hypot(a[0] - P.X2[0], a[1] - P.X2[1]);
        if (T.to[2] && d > 60) P.X2 = P.X2.map((n, i) => n + (a[i] - n) / d * 38 * dt);
        if (Math.hypot(P[2][0] - SPOT[0], P[2][1] - SPOT[1]) < 30) go(2);
      }
      if (T.fly) {
        const f = T.fly;
        f.t += dt;
        const k = Math.min(1, f.t / f.secs);
        T.ball = f.from.map((/** @type {number} */ n, /** @type {number} */ i) => n + (f.to[i] - n) * k);
        if (k === 1) {
          T.fly = null;
          f.then();
        }
      } else if (T.holder) T.ball = [P[T.holder][0] + 20, P[T.holder][1] - 20];
      pool.show(P, T.ball, T.holder);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  home();
  return root;
}
