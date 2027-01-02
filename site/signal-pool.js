// @ts-check
// The pool under a referee (new-player.js, rules-guide.js), so nobody has to guess which way an arm points. It's seen from
// above and the referee is on the far side, so left in their picture is left here. White always shoots at the left goal.
import { svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** Somewhere in the pool: meters from the left goal line, and meters up from the middle. @typedef {[number, number]} At */
/** What to draw. referee is how far along the side they stand. attack is which way the ball goes next. out is where someone
 * who was kicked out was, and their team. to is what the arm points at.
 * @typedef {{ ball?: At, referee: number, foul?: At, attack?: "left" | "right", white?: At[], blue?: At[],
 *   out?: [At, "White" | "Blue"][], to?: At }} Scene */

const LONG = 25.6, LEFT = 46, WIDE = 608, TOP = 50, HIGH = 214, TALL = 14;
const { min, max } = Math;
const X = (/** @type {number} */ m) => LEFT + m / LONG * WIDE,
  Y = (/** @type {number} */ m) => TOP + HIGH / 2 - m / TALL * HIGH;
const INK = "#1d2b36", ORANGE = "#f4682e", GOLD = "#f6c945", RED = "#c9362c";

/** One example for each signal. @type {Record<string, { scene: Scene, say: string }>} */
export const EXAMPLES = {
  foul: {
    scene: { ball: [10, -2], foul: [10, -2], white: [[11.2, -2.2]], blue: [[9.2, 0.4]], referee: 7, attack: "left" },
    say:
      "White was fouled, so White gets a free throw. The straight arm points at the goal White is attacking. The lower arm points at the ball.",
  },
  turnover: {
    scene: { ball: [7, -2], foul: [7, -2], white: [[7.8, 0.4]], blue: [[5.8, -2.2]], referee: 10, attack: "right" },
    say:
      "White had the ball and fouled, so now it's Blue's ball. The straight arm points at the goal Blue is attacking. The lower arm points at the ball.",
  },
  exclusion: {
    scene: { ball: [11.4, -1], white: [[8.8, 0.6], [12.6, -1]], referee: 8, out: [[[7.4, 0.6], "Blue"]] },
    say:
      "Blue fouled. The arm points at that player, then out to the side, and they swim to the corner by Blue's own goal.",
  },
  penalty: {
    scene: { ball: [5, 0], white: [[6.3, 0]], blue: [[0.2, 0]], referee: 5, attack: "left" },
    say: "This arm doesn't point anywhere. Five fingers mean a shot from the 5 m line, and White takes it.",
  },
  goal: {
    scene: { ball: [-0.6, 0], referee: 5, to: [LONG / 2, 0] },
    say:
      "White scored. The arm points to the middle of the pool, because that's where Blue starts again with the ball.",
  },
  timeout: {
    scene: {
      ball: [LONG / 2, 0],
      blue: [[5, 3], [7, 0], [5, -3]],
      white: [[20.6, 3], [18.6, 0], [20.6, -3]],
      referee: LONG / 2,
    },
    say: "These arms don't point anywhere. Each team swims back to its own half.",
  },
  neutral: {
    scene: { ball: [9, 6.1], white: [[10.6, -1]], blue: [[7.4, -1]], referee: 9, to: [9, -1] },
    say:
      "The arm points to where the referee will throw the ball in. Then both thumbs go up, because it's anyone's ball.",
  },
  both: {
    scene: { ball: [14, -2.6], referee: 12.8, out: [[[10.8, 1], "Blue"], [[14.8, 1], "White"]] },
    say: "One player from each team is out. Each arm goes out toward the corner by that player's own goal.",
  },
};
/** Before a call, for a guess. @type {{ scene: Scene, say: string }} */
export const BEFORE_CALL = {
  scene: { ball: [9, -1], white: [[10.2, -1.2]], blue: [[8.2, 1.2]], referee: 9 },
  say: "Before the whistle, White has the ball. White shoots at the goal on the left.",
};

const cap = (/** @type {At} */ [x, y], /** @type {boolean} */ white) =>
  svg("circle", {
    cx: X(x),
    cy: Y(y),
    r: 17,
    fill: white ? "#ffffff" : "#2f5fa8",
    stroke: white ? INK : "#ffffff",
    "stroke-width": white ? 4 : 3,
  });
/** A dotted line from the referee, for where an arm points. @param {number} from @param {At} to @param {string} color */
const sight = (from, [x, y], color) =>
  svg("path", {
    d: `M${X(from)} ${TOP - 4}L${X(x)} ${Y(y)}`,
    stroke: color,
    "stroke-width": 6,
    "stroke-dasharray": "1 11",
    "stroke-linecap": "round",
    fill: "none",
  });
/** An arrow along a path. @param {string} d @param {number[]} tip @param {number} turn @param {string} color */
const arrow = (d, [x, y], turn, color) => [
  ...[["#ffffff", 17], [color, 11]].map(([stroke, wide]) =>
    svg("path", { d, stroke, "stroke-width": wide, fill: "none", "stroke-linecap": "round" })
  ),
  svg("path", {
    class: "signal-tip",
    d: "M0 -21L30 0L0 21z",
    transform: `translate(${x} ${y}) rotate(${turn})`,
    fill: color,
  }),
];

/** @param {Scene} scene */
function draw({ ball, referee, foul, attack, white = [], blue = [], out = [], to }) {
  /** A line across the pool, this far from each goal. */
  const lines = (/** @type {number} */ m, /** @type {string} */ color) =>
    svg("path", {
      d: `M${X(m)} ${TOP}v${HIGH}M${X(LONG - m)} ${TOP}v${HIGH}`,
      stroke: color,
      "stroke-width": 3,
      "stroke-dasharray": "10 8",
    });
  const goal = (/** @type {boolean} */ left) =>
    svg("path", {
      class: "goal",
      d: left
        ? `M${LEFT} ${Y(1.9)}h-30v${Y(-1.9) - Y(1.9)}h30`
        : `M${LEFT + WIDE} ${Y(1.9)}h30v${Y(-1.9) - Y(1.9)}h-30`,
    });
  const way = attack === "left" ? -1 : 1, [bx, by] = ball ? [X(ball[0]), Y(ball[1])] : [0, 0];
  const tip = attack === "left" ? max(LEFT + 64, bx - 150) : min(LEFT + WIDE - 64, bx + 150);
  // Close to the goal there's no room to point along the pool, so the arrow goes from the ball to the goal.
  const turn = Math.atan2(Y(0) - by, X(0) - bx),
    to1 = (/** @type {number} */ far) => [bx + Math.cos(turn) * far, by + Math.sin(turn) * far];
  const gap = Math.hypot(Y(0) - by, X(0) - bx) - 44;
  return svg(
    "svg",
    {
      viewBox: "0 -12 700 324",
      class: "pool signal-pool",
      role: "img",
      "aria-label": "The pool from above. White shoots at the left goal, and Blue at the right goal.",
    },
    svg("rect", { x: LEFT, y: TOP, width: WIDE, height: HIGH, fill: "none", stroke: "#8fa7a5", "stroke-width": 3 }),
    lines(2, "#d8453a"),
    lines(6, "#cf9f0f"),
    lines(LONG / 2, "#8fa7a5"),
    goal(true),
    goal(false),
    svg("text", { x: 8, y: 300 }, "White shoots here"),
    svg("text", { class: "signal-end", x: 692, y: 300 }, "Blue shoots here"),
    foul && svg("circle", { class: "rules-here", cx: X(foul[0]), cy: Y(foul[1]), r: 27 }),
    attack &&
      (way * (tip - bx) < 90
        ? arrow(`M${to1(26)}L${to1(gap)}`, to1(gap), turn * 180 / Math.PI, ORANGE)
        : arrow(`M${bx + way * 34} ${by}H${tip - way * 6}`, [tip, by], way < 0 ? 180 : 0, ORANGE)),
    ball && attack && sight(referee, ball, GOLD),
    to && sight(referee, to, to[1] ? GOLD : ORANGE),
    out.map(([[x, y], team]) => {
      // To the corner by their own goal, on the side away from the referee.
      const left = team === "Blue", side = left ? -1 : 1, low = TOP + HIGH - 24, edge = X(left ? 1.3 : LONG - 1.3);
      const near = Math.abs(X(x) - edge) < 110;
      // Someone who's close to it goes down to it, and everyone else along the pool.
      const [from, by, end] = near
        ? [[X(x), Y(y) + 26], [edge, Y(y) + 30], [edge, low - 14]]
        : [[X(x) + side * 26, Y(y) + 12], [(X(x) + edge) / 2, low], [edge - side * 24, low]];
      return [
        sight(referee, [x, y], GOLD),
        ...arrow(`M${from}Q${by} ${end}`, end, near ? 90 : left ? 180 : 0, RED),
        cap([x, y], !left),
      ];
    }),
    white.map((at) => cap(at, true)),
    blue.map((at) => cap(at, false)),
    ball && svg("circle", { cx: bx, cy: by, r: 12, fill: GOLD, stroke: INK, "stroke-width": 3 }),
    svg("rect", {
      x: X(referee) - 62,
      y: 4,
      width: 124,
      height: 36,
      rx: 18,
      fill: "#ffffff",
      stroke: INK,
      "stroke-width": 3,
    }),
    svg("text", { class: "signal-who", x: X(referee), y: 31 }, "Referee"),
  );
}

/** The pool and what it shows, in words. show changes both. @param {{ scene: Scene, say: string } | null} [first] */
export function signalPool(first = null) {
  const root = h("div", { class: "signal-below" });
  const show = (/** @type {{ scene: Scene, say: string } | null | undefined} */ it) => {
    root.hidden = !it;
    fill(root, it ? [draw(it.scene), h("p", { text: it.say })] : []);
  };
  show(first);
  return { root, show };
}

/** The same for one play in the rules guide, where White attacks the goal at the top of its own map. @param {string} signal
 * @param {[number, number]} at where it happened: meters to the right of the goal, and out from it
 * @param {[number, number]} [ball] when it's somewhere else
 * @param {{ white?: boolean, outside?: boolean }} [how] white is true when it was White who was kicked out, and outside
 * when nobody fouled and the ball went out of the pool */
export function afterPlay(signal, at, ball, { white = false, outside = false } = {}) {
  /** @param {[number, number]} p @returns {At} */
  const turned = ([x, y]) => [min(LONG, max(-0.6, y)), min(6, max(-6, x * 0.8))];
  const it = EXAMPLES[signal], spot = turned(at), where = turned(ball || at), near = min(22, max(3, where[0]));
  if (!it) return null;
  /** @type {Scene} */ const scene = signal === "exclusion"
    ? {
      ball: ball && Math.hypot(where[0] - spot[0], where[1] - spot[1]) > 1.4 ? where : undefined,
      referee: min(22, max(3, spot[0])),
      out: [[spot, white ? "White" : "Blue"]],
    }
    : signal === "goal" || signal === "both"
    ? it.scene
    : signal === "neutral"
    ? { ball: [spot[0], 6.1], referee: max(3, spot[0]), to: spot }
    : {
      ball: where,
      foul: outside ? undefined : spot,
      // On the side of the ball that the lower arm reaches from, even when the ball is close to the goal.
      referee: signal === "foul" ? max(0.8, where[0] - 2.5) : near + 3,
      attack: signal === "foul" ? "left" : "right",
    };
  return signalPool({
    scene,
    say: signal === "exclusion" && white
      ? "White fouled. The arm points at that player, then out to the side, and they swim to the corner by White's own goal."
      : signal === "foul"
      ? "It's White's ball. The straight arm points at the goal White is attacking. The lower arm points at the ball."
      : signal === "turnover"
      ? "It's Blue's ball. The straight arm points at the goal Blue is attacking. The lower arm points at the ball."
      : it.say,
  }).root;
}
