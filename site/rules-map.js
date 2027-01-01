// @ts-check
// The pool from above, to scale, for the rules guide (rules-guide.js). White and Blue wear their cap numbers, and the goalies are
// red. It's as close as the play allows, so the numbers stay readable on a phone.
import { still } from "./guide-people.js?v=__BUILD__";
import { place, svg } from "./pool-svg.js?v=__BUILD__";

/** @typedef {import("./rules-words.js").Frame} Frame */

const M = 40; // how big a meter is
const X = (/** @type {number} */ x) => x * M, Y = (/** @type {number} */ y) => y * M;
const { min, max } = Math;

/** @param {string} who such as W4 or B1 */
function cap(who) {
  const goalie = who.slice(1) === "1", white = who[0] === "W";
  return svg(
    "g",
    { class: "mover" },
    svg("circle", {
      r: 18,
      fill: goalie ? "#c9362c" : white ? "#ffffff" : "#2f5fa8",
      stroke: goalie && !white ? "#1f447e" : "#1d2b36",
      "stroke-width": 3,
    }),
    svg("text", { class: "rules-cap", fill: white && !goalie ? "#1d2b36" : "#ffffff" }, who.slice(1)),
  );
}

/** The lines and the goal, and what part of the pool to show. @param {number[]} box left, top, wide, high, and 1 to put the
 * names of the lines on the left
 * @param {string} label @param {unknown[]} kids */
function pool([left, top, wide, high, flip], label, ...kids) {
  const right = left + wide;
  /** A line across, and how far it is from the goal. */
  const across = (/** @type {number} */ y, /** @type {string} */ color, /** @type {string} */ name) =>
    Y(y) > top + high - 4 ? null : svg(
      "g",
      {},
      svg("path", { d: `M${left} ${Y(y)}H${right}`, stroke: color, "stroke-width": 3, "stroke-dasharray": "12 9" }),
      name &&
        svg(
          "text",
          {
            class: "rules-line" + (flip ? " rules-left" : ""),
            x: flip ? max(left + 8, X(-10) + 14) : min(right - 8, X(10) - 14),
            y: Y(y) - 13,
          },
          name,
        ),
    );
  const side = (/** @type {number} */ x) =>
    /** @type {[number, number, string][]} */ ([[0, 2, "#d8453a"], [2, 6, "#f0c22e"], [6, 13, "#3f9d63"]]).map((
      [from, to, color],
    ) =>
      svg("path", { d: `M${X(x)} ${Y(from)}V${Y(to)}`, stroke: color, "stroke-width": 9, "stroke-dasharray": "16 4" })
    );
  return svg(
    "svg",
    { viewBox: [left, top, wide, high].join(" "), class: "pool rules-map", role: "img", "aria-label": label },
    svg("path", { d: `M${X(-3.5)} 0V${Y(2)}H${X(3.5)}V0z`, fill: "#d8453a", opacity: 0.13 }),
    svg("path", { d: `M${X(-10)} 0H${X(10)}`, stroke: "#8fa7a5", "stroke-width": 3 }),
    across(2, "#d8453a", "2 m"),
    across(6, "#cf9f0f", "6 m"),
    across(12.5, "#8fa7a5", "Half"),
    side(-10),
    side(10),
    svg("path", { class: "goal", d: `M${X(-1.5)} 0V${Y(-0.8)}H${X(1.5)}V0` }),
    ...kids,
  );
}

/** Around these places, always with the goal. @param {[number, number][]} places @param {number} [wide] at least this wide, in meters
 * @param {number} [top] how far behind the goal, in meters */
function around(places, wide = 9, top = -1.3) {
  let left = min(-2.2, ...places.map((p) => p[0] - 1.2)), right = max(2.2, ...places.map((p) => p[0] + 1.2));
  const more = max(0, wide - (right - left)) / 2;
  left = max(-10.8, left - more), right = min(10.8, right + more);
  const low = max(4.5, ...places.map((p) => p[1] + 1.1));
  // The names of the lines go where nobody is.
  const near = (/** @type {number} */ edge) =>
    places.some(([x, y]) => Math.abs(x - edge) < 2.1 && [1.7, 5.7].some((line) => Math.abs(y - line) < 1));
  return [X(left), Y(top), X(right - left), Y(low - top), near(right) && !near(left) ? 1 : 0];
}

/** One dot for where it happens. @param {[number, number]} at */
export function whereMap(at) {
  const [x, y] = at, from = Math.abs(x) < 1.5 ? "in front of the goal" : "to the side";
  return pool(
    around([at], 14),
    `Where it happens: ${y} meters out, ${from}`,
    svg("circle", { class: "rules-here", cx: X(x), cy: Y(y), r: 26 }),
    svg("circle", { cx: X(x), cy: Y(y), r: 11, fill: "#f4682e", stroke: "#ffffff", "stroke-width": 3 }),
  );
}

/** White with Blue behind them, and the way White faces. near: the ball is within reach.
 * @param {boolean} inside @param {boolean} facing @param {boolean} near */
export function facingMap(inside, facing, near) {
  const y = inside ? 3.8 : 7.6, up = facing ? -1 : 1; // up the picture is toward the goal
  return pool(
    around([[0, 9.2]], 10),
    `White is ${inside ? "inside" : "outside"} 6 meters, ${facing ? "facing" : "with their back to"} the goal`,
    inside && facing && near
      ? svg("path", { d: `M0 ${Y(y)}L${X(-1.4)} 0H${X(1.4)}z`, fill: "#f0c22e", opacity: 0.4 })
      : null,
    svg("path", {
      d: `M-9 ${Y(y) + up * 27}L0 ${Y(y) + up * 41}L9 ${Y(y) + up * 27}z`,
      fill: "#1d2b36",
    }),
    svg("g", { transform: `translate(${X(1.7)} ${Y(0.5)})` }, cap("B1")),
    svg("g", { transform: `translate(0 ${Y(y) - up * 34})` }, cap("B6")),
    svg("g", { transform: `translate(0 ${Y(y)})` }, cap("W6")),
    svg("circle", {
      cx: near ? 27 : X(3.6),
      cy: near ? Y(y) + up * 22 : Y(y - up * 0.4),
      r: 10,
      fill: "#f6c945",
      stroke: "#1d2b36",
      "stroke-width": 2.5,
    }),
  );
}

const time = (/** @type {number} */ s) => "0:" + String(s).padStart(2, "0");
/** A play that moves, one step at a time. @param {Frame[]} frames @param {string} label @param {() => void} [onEnd] */
export function playMap(frames, label, onEnd = () => {}) {
  const who = [...new Set(frames.flatMap((f) => Object.keys(f.at)))];
  const caps = who.map((name) => cap(name));
  const ball = svg("circle", { class: "mover", r: 10, fill: "#f6c945", stroke: "#1d2b36", "stroke-width": 2.5 });
  const foul = svg("g", { class: "rules-foul" }, svg("circle", { class: "rules-here", r: 34 }));
  const places = frames.flatMap((f) => [
    ...Object.values(f.at),
    .../** @type {[number, number][]} */ (f.ball ? [f.ball] : []),
  ]);
  const timed = frames.some((f) => f.clock != null || f.time != null);
  const box = around(places, 9, timed ? -2 : -1.3),
    clock = svg("text", { class: "rules-clock", x: box[0] + 12, y: box[1] + 24 });
  const root = pool(box, label, foul, ...caps, ball, clock);
  let timer = 0;
  /** @param {number} i */
  function show(i) {
    const f = frames[i];
    who.forEach((name, n) => {
      const seen = [...frames.slice(0, i + 1).reverse(), ...frames].find((x) => x.at[name]),
        last = seen?.at[name] || [0, 0];
      caps[n].setAttribute("style", place([X(last[0]), Y(last[1])]));
      caps[n].setAttribute("class", "mover" + (!f.at[name] ? " gone" : f.under?.includes(name) ? " rules-under" : ""));
    });
    if (f.ball) ball.setAttribute("style", place([X(f.ball[0]), Y(f.ball[1])]));
    ball.setAttribute("class", "mover" + (f.ball ? "" : " gone"));
    foul.setAttribute("class", "rules-foul" + (f.foul ? " on" : ""));
    if (f.foul) foul.setAttribute("style", place([X(f.foul[0]), Y(f.foul[1])]));
    clock.textContent = f.clock != null ? `Shot clock ${f.clock}` : f.time != null ? `Time left ${time(f.time)}` : "";
  }
  return {
    root,
    play() {
      clearTimeout(timer);
      if (still()) return show(frames.length - 1), onEnd();
      let i = 0;
      root.classList.add("rules-jump"); // back to the start at once
      show(0);
      void root.getBoundingClientRect();
      root.classList.remove("rules-jump");
      const next = () => {
        if (!root.isConnected) return;
        if (i === frames.length - 1) return onEnd();
        show(++i);
        timer = setTimeout(next, 1500);
      };
      timer = setTimeout(next, 1100);
    },
  };
}
