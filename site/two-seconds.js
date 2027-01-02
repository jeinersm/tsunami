// @ts-check
// Two seconds (#two-seconds): a play moves, stops, and you pick what to do before the time is up. Ten to a round, getting
// harder. The plays are in two-seconds-plays.js. The center forward and center defender guides have a round of their own.
// The best scores stay on this device.
import { FIELD, SAYS } from "./field-sources.js?v=__BUILD__";
import { backFrom, choose, confetti, p, styled } from "./guide-parts.js?v=__BUILD__";
import { still } from "./guide-people.js?v=__BUILD__";
import { arrowNodes, ballNode, capKey, capNode, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { MIRROR_MAP, swapWords } from "./play-mirror.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { hand, keepHand } from "./throwing-hand.js?v=__BUILD__";
import { PLAYS, SPOTS } from "./two-seconds-plays.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** @typedef {import("./two-seconds-plays.js").Play} Play */

const ROUND = 10, MOVES = 900, STORE = "tsunami.two-seconds";
/** Seconds for each level. @type {Record<string, number[]>} */
const PACE = { slower: [9, 7, 6], game: [4, 3, 2], none: [0, 0, 0] };
const WHO = [["all", "Everything"], ["forward", "Center forward"], ["defender", "Center defender"], [
  "outside",
  "Everyone else",
]];
const RIGHT = ["Yes.", "That's it.", "Good eyes.", "Exactly.", "You've done this before.", "Smooth."];
const LATE = [
  "Too late. They've already swum off with it.",
  "Time. The shot clock has no feelings.",
  "Too slow. It happens to the best of us, and to you.",
];
const RANKS = [
  [10, "You saw it before they did", "Ten out of ten. Please come to every tournament."],
  [8, "Dangerous", "The other team is asking who's guarding you."],
  [5, "Getting there", "You're choosing well. Now try to do it faster."],
  [0, "Beautiful cap, though", "Have another go. The right answers stay the same."],
];

/** The best score for who and how fast. @returns {Record<string, number>} */
function readBest() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch (_) {
    return {};
  }
}
/** @param {string} key @param {number} got */
function keepBest(key, got) {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...readBest(), [key]: got }));
  } catch (_) { /* no storage: it lasts until the page closes */ }
}
/** @template T @param {T[]} list @returns {T[]} */
const mixed = (list) =>
  list.map((x) => /** @type {[number, T]} */ ([Math.random(), x])).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

/** Who trades places in a 6-on-5 here. @type {Record<string, string>} */
const POSTS = { 1: "6", 6: "1", 2: "3", 3: "2", 4: "5", 5: "4", X1: "X4", X4: "X1", X2: "X3", X3: "X2" };
/** The same play from the other side of the pool, for someone who throws left. @param {Play} x @returns {Play} */
export function mirrored(x) {
  const map = x.on === "6v5" ? POSTS : MIRROR_MAP[x.on || "6v6"], cap = (/** @type {string} */ s) => map[s] || s;
  const flip = (
    /** @type {import("./two-seconds-plays.js").Point} */ [a, b],
  ) => /** @type {import("./two-seconds-plays.js").Point} */ ([720 - a, b]);
  const all = (/** @type {Play["at"]} */ at) =>
    at && Object.fromEntries(Object.entries(at).map(([s, xy]) => [cap(s), flip(xy)]));
  const has = (/** @type {Play["ball"]} */ b) => typeof b === "string" ? cap(b) : flip(b);
  const words = (/** @type {string} */ text) => swapWords(text, map);
  return {
    ...x,
    you: cap(x.you),
    tell: words(x.tell),
    why: words(x.why),
    was: all(x.was),
    at: all(x.at),
    ball: has(x.ball),
    from: x.from && has(x.from),
    gone: x.gone?.map(cap),
    options: x.options.map(([text, to]) => to ? [words(text), flip(to)] : [words(text)]),
  };
}
/** The answers in a new order, so the letter gives nothing away. @param {Play} x @returns {Play} */
export function shuffled(x) {
  const order = mixed([0, 1, 2]);
  return { ...x, options: order.map((i) => x.options[i]), right: order.indexOf(x.right) };
}

/** Ten plays, easy ones first. @param {string} who @param {string[]} [first] the spots to pick before the others */
export function round(who, first = []) {
  const mine = PLAYS.filter((x) => who === "all" || x.who === who);
  const own = (/** @type {Play} */ x) => Number(first.includes(x.you));
  const [easy, medium, hard] = [1, 2, 3].map((n) =>
    mixed(mine.filter((x) => x.level === n)).sort((a, b) => own(b) - own(a))
  );
  // Three easy and three hard with the rest from the middle, and more of either when the middle runs out.
  const most = [...easy.splice(0, 3), ...hard.splice(0, 3), ...medium.splice(0, ROUND - 6)];
  return [...most, ...medium, ...easy, ...hard].slice(0, ROUND).sort((a, b) => a.level - b.level);
}

/** The ten plays for one week, the same for everyone. @param {string} week the Monday it starts on, such as "2027-01-04" */
export function weekPlays(week) {
  // The same date always gives the same numbers.
  let seed = [...week].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 0x01000193) >>> 0, 0x811c9dc5);
  const next = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const order = PLAYS.map((x) => /** @type {[number, Play]} */ ([next(), x])).sort((a, b) => a[0] - b[0]);
  const some = (/** @type {number} */ level, /** @type {number} */ n) =>
    order.filter(([, x]) => x.level === level).slice(0, n).map(([, x]) => x);
  return [...some(1, 3), ...some(2, 4), ...some(3, 3)];
}

/** Where everybody in a play is, before and after. @param {Play} x */
export function spotsOf(x) {
  const usual = SPOTS[x.on || "6v6"], after = { ...usual, ...x.was, ...x.at }, before = { ...usual, ...x.at, ...x.was };
  // Someone who only has a place to stop was in the usual one before.
  for (const spot of Object.keys(x.at || {})) if (!x.was?.[spot] && usual[spot]) before[spot] = usual[spot];
  return { before, after };
}
/** The ball is beside whoever has it. @param {string | [number, number]} ball @param {Record<string, [number, number]>} at
 * @returns {[number, number]} */
const ballAt = (ball, at) => typeof ball === "string" ? [at[ball][0] + 22, at[ball][1] - 24] : ball;

/** The game. who is set when a guide has its own round. week is the weekly challenge: its plays, at game speed and once, and
 * what to do with the score. first is the spots whose plays come first. @param {{ who?: string, first?: string[], week?: { plays: Play[], done: (right: number) => void } }} [how] */
export function twoSeconds({ who, first, week } = {}) {
  let group = who || "all", pace = week ? "game" : "slower", at = 0, right = 0, timer = 0;
  /** @type {Play[]} */ let plays = [];
  const root = h("section", { class: "panel two-seconds" });
  const key = () => group + ":" + pace;

  function start() {
    plays = (week ? week.plays : round(group, first)).map((x) => shuffled(hand() === "left" ? mirrored(x) : x));
    at = right = 0;
    ask();
  }
  function before(focus = false) {
    const best = readBest()[key()];
    fill(
      root,
      who ? null : h("b", { text: "What you play" }),
      who ? null : h(
        "div",
        { class: "filters", role: "group", "aria-label": "What you play" },
        WHO.map(([id, text]) =>
          h("button", {
            class: "fchip",
            text,
            "aria-pressed": String(id === group),
            "data-k": "who" + id,
            onclick: () => {
              group = id;
              before();
              /** @type {HTMLElement} */ (root.querySelector(`[data-k=who${id}]`)).focus({ preventScroll: true });
            },
          })
        ),
      ),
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
      h("b", { text: "The hand you throw with" }),
      choose("The hand you throw with", [["right", "Right"], ["left", "Left"]], hand(), (to) => {
        keepHand(to);
        before();
        /** @type {HTMLElement} */ (root.querySelector(`[data-k="The hand you throw with${to}"]`)).focus({
          preventScroll: true,
        });
      }),
      p(
        pace === "none"
          ? "Take as long as you like."
          : `You get ${PACE[pace][0]} seconds at first, and ${PACE[pace][2]} by the end.`,
        "muted",
      ),
      p(best == null ? "Ten plays, and they get harder." : `Your best is ${best} of ${ROUND}.`),
      h("button", { class: "btn primary", text: "Start", onclick: start }),
    );
    if (focus) {
      /** @type {HTMLElement} */ (root.querySelector(".seg [aria-pressed=true]")).focus({ preventScroll: true });
    }
  }
  function ask() {
    const x = plays[at], { before: from, after } = spotsOf(x), on = x.on || "6v6", limit = PACE[pace][x.level - 1];
    const names = Object.keys(after), now = still();
    const caps = Object.fromEntries(
      names.map((spot) => [spot, capNode(spot, { class: "mover" }, on === "transition" ? "transition" : on)]),
    );
    const ball = ballNode(), arrows = svg("g", {}), ring = svg("circle", { class: "mover two-you", r: 38 });
    const pool = poolSvg(
      { ariaLabel: `The pool from above. You're ${x.you}.`, className: "pool" },
      ring,
      ...Object.values(caps),
      arrows,
      ball,
    );
    const put = (/** @type {typeof after} */ where, /** @type {Play["ball"]} */ has) => {
      for (const spot of names) caps[spot].setAttribute("style", place(where[spot]));
      ring.setAttribute("style", place(where[x.you]));
      ball.setAttribute("style", place(ballAt(has, where)));
    };
    put(from, x.from ?? x.ball);
    // With motion off the bar can't shrink, so the seconds are counted in words.
    const clock = now
      ? h("p", { class: "two-count", "aria-hidden": "true" })
      : h("div", { class: "two-clock", "aria-hidden": "true" }, h("i"));
    // The answers have their space from the start, so nothing moves when they show up.
    const answers = h(
      "div",
      { class: "guide-answers two-wait" },
      x.options.map(([text], i) =>
        h(
          "button",
          { class: "btn", onclick: () => pick(i) },
          h("b", { class: "two-letter", text: "ABC"[i] }),
          " " + text,
        )
      ),
    );
    const says = h("div", { role: "status", class: "two-says" });
    const go = h("button", {
      class: "btn primary",
      text: "Go",
      onclick: () => {
        go.remove();
        put(after, x.ball);
        timer = window.setTimeout(freeze, now ? 0 : MOVES);
      },
    });
    let over = false;
    function freeze() {
      if (!root.isConnected) return;
      answers.classList.remove("two-wait");
      fill(
        arrows,
        x.options.flatMap(([, to], i) => {
          if (!to) return [];
          // A shot or a pass starts at the ball, and a swim starts at the player.
          const a = moves(x, i) ? after[x.you] : ballAt(x.ball, after);
          // The letter is halfway along, or past the end of a short one.
          const far = Math.hypot(to[0] - a[0], to[1] - a[1]), t = far < 120 ? 1 + 18 / far : 0.5;
          const x1 = a[0] + (to[0] - a[0]) * t, y1 = a[1] + (to[1] - a[1]) * t;
          return [
            ...arrowNodes([a, to], "G"),
            svg("circle", { cx: x1, cy: y1, r: 17, class: "two-tag" }),
            svg("text", { x: x1, y: y1, class: "two-tag-text" }, "ABC"[i]),
          ];
        }),
      );
      /** @type {HTMLElement | null} */ (answers.querySelector("button"))?.focus({ preventScroll: true });
      if (!limit) return;
      clock.style.setProperty("--two-time", limit + "s");
      clock.classList.add("on");
      const tick = (/** @type {number} */ left) => {
        if (!left) return pick(-1);
        if (now) clock.textContent = left === 1 ? "1 second left" : left + " seconds left";
        timer = window.setTimeout(() => tick(left - 1), 1000);
      };
      tick(limit);
    }
    /** @param {number} i the option, or -1 when the time ran out */
    function pick(i) {
      if (over || !root.isConnected) return;
      over = true;
      clearTimeout(timer);
      clock.classList.remove("on");
      if (now) clock.textContent = "";
      if (i === x.right) right++;
      [...answers.children].forEach((b, n) => {
        /** @type {HTMLButtonElement} */ (b).disabled = true;
        b.classList.toggle("guide-right", n === x.right);
        b.classList.toggle("guide-wrong", n === i && i !== x.right);
      });
      const said = i === x.right
        ? RIGHT[Math.floor(Math.random() * RIGHT.length)]
        : i < 0
        ? LATE[Math.floor(Math.random() * LATE.length)]
        : "Not this time.";
      fill(
        says,
        h("p", {}, h("b", { text: said + " " }), `${"ABC"[x.right]}. ${x.why}`),
        x.src &&
          (SAYS[x.src]
            ? cite(SAYS[x.src], FIELD[x.src].link)
            : cite(`USA Water Polo, rule ${x.src}`, FIELD.rules.link)),
      );
      const next = h("button", {
        class: "btn primary",
        text: at + 1 === plays.length ? "See how you did" : "Next play",
        onclick: () => ++at < plays.length ? ask() : finish(),
      });
      add(root, next);
      next.focus({ preventScroll: true });
    }
    fill(
      root,
      h(
        "div",
        { class: "guide-score" },
        h("span", { text: `Play ${at + 1} of ${plays.length}` }),
        h("span", { text: `${right} right` }),
      ),
      h("p", { class: "guide-lead", text: x.tell, tabindex: -1 }),
      pool,
      p(capKey(names, on), "muted pool-key"),
      clock,
      h("div", { class: "two-ask" }, answers, go),
      says,
    );
    /** @type {HTMLElement} */ (root.querySelector(".guide-lead")).focus({ preventScroll: true });
    if (at) root.scrollIntoView({ block: "start" });
  }
  function finish() {
    if (week) return week.done(right);
    const best = readBest()[key()], [, rank, line] = RANKS.find(([least]) => right >= Number(least)) || RANKS[3];
    if (best == null || right > best) keepBest(key(), right);
    fill(
      root,
      h(
        "div",
        { class: "home-cheer" },
        right >= 8 ? confetti() : null,
        h("small", { text: `${right} of ${plays.length}` }),
        h("h3", { text: rank, tabindex: -1 }),
        p(String(line)),
        best != null && right > best ? p(`That beats your best, which was ${best}.`) : null,
      ),
      h("button", { class: "btn primary", text: "Ten more", onclick: start }),
      h("button", {
        class: "btn",
        text: "Change the speed" + (who ? "" : " or the plays"),
        onclick: () => before(true),
      }),
    );
    root.querySelector("h3")?.focus({ preventScroll: true });
  }
  week ? start() : before();
  return root;
}
/** Is this option somebody swimming, not the ball going somewhere? Only a player without the ball or a drive does that.
 * @param {Play} x @param {number} i */
export const moves = (x, i) =>
  /^(Swim|Drive|Turn|Go |Get |Move|Take|Stay|Step|Drop|Jump|Leave|Wait|Push|Follow|Rest|Two|Straight|Front|Stop|Foul|Arm's)/
    .test(
      x.options[i][0],
    );

/** @param {{ open: string }} options */
export const view = ({ open }) => {
  const root = h("div", { class: "guide-page", id: "guide" });
  root.dataset.open = "two-seconds/" + open;
  const who = WHO.some(([id]) => id === open && id !== "all") ? open : "";
  return fill(
    root,
    backFrom("two-seconds"),
    h("h2", { class: "page-title", text: "Two seconds", tabindex: -1 }),
    p("The play stops, and you decide: pass, shoot or swim.", "guide-lead"),
    twoSeconds({ who }),
    h(
      "a",
      { class: "play-link", href: "#level-up/weekly" },
      h("b", { text: "The weekly challenge" }),
      h("small", { text: "The same ten plays for the whole team" }),
    ),
    whereFrom(
      [
        "forward",
        "defender",
        "entry",
        "tactics",
        "shots",
        "book",
        "drives",
        "picks",
        "press",
        "tactical",
        "blocks",
        "lob",
        "hips",
        "rules",
      ].map((id) => FIELD[id]),
      "The answers with no name under them are how Tsunami plays it. In a real game, more than one answer can be right.",
    ),
  );
};
