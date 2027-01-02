// @ts-check
// The swim to San Diego Pride (#san-diego): the yards the team swims move a narwhal down the coast. The database adds them
// up from who came to practice, and from swims people logged in "On your own" (own-swims.js). Only totals are shown.
import { S } from "./app-state.js?v=__BUILD__";
import { backFrom, confetti, p, styled } from "./guide-parts.js?v=__BUILD__";
import { sendOwnSwims, WITH_THEM } from "./own-swims.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** Where the swim goes: real places, joined by straight lines. @type {[string, number, number][]} */
const PLACES = [
  ["the Golden Gate", 37.8, -122.55],
  ["Santa Cruz", 36.9, -122.1],
  ["Big Sur", 36.2, -121.95],
  ["Morro Bay", 35.35, -121],
  ["Point Conception", 34.4, -120.55],
  ["Los Angeles", 33.95, -118.6],
  ["San Diego", 32.7, -117.3],
];
const LAND = [
  [38.4, -123],
  [37.85, -122.4],
  [37.5, -122.38],
  [36.98, -121.95],
  [36.6, -121.75],
  [36.2, -121.7],
  [35.35, -120.78],
  [34.9, -120.55],
  [34.5, -120.4],
  [34.4, -119.6],
  [34.05, -118.7],
  [33.7, -118.2],
  [33.2, -117.3],
  [31, -116.9],
  [31, -114],
  [39, -114],
];
const YARDS = 1760, RAD = Math.PI / 180;
/** @param {[string, number, number]} a @param {[string, number, number]} b */
const miles = ([, a, b], [, c, d]) =>
  3959 * 2 * Math.asin(Math.sqrt(
    Math.sin((c - a) * RAD / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin((d - b) * RAD / 2) ** 2,
  ));
/** How many miles in each place is. */
const MILES = PLACES.reduce((sum, _, i) => i ? [...sum, sum[i - 1] + miles(PLACES[i - 1], PLACES[i])] : [0], [0]);
export const TOTAL = Math.round(MILES[MILES.length - 1]);

const spot = (/** @type {number} */ lat, /** @type {number} */ lon) => [26 + (lon + 123) * 49, 26 + (38 - lat) * 74];
const POINTS = PLACES.map(([, lat, lon]) => spot(lat, lon));
const path = (/** @type {number[][]} */ points) =>
  "M" + points.map((x) => x.map((n) => n.toFixed(1)).join(" ")).join("L");

const number = (/** @type {number} */ n) => Math.round(n).toLocaleString("en-US");
/** Miles, with one decimal until there are ten, so the first practices show. @param {number} yards */
const far = (yards) => {
  const n = yards / YARDS, tenths = Math.floor(n * 10) / 10;
  return n < 10 ? String(tenths) : number(Math.floor(n));
};
const mileWord = (/** @type {string} */ n) => n + (n === "1" ? " mile" : " miles");

/** Where the team is: the last place they passed, and the next. @param {number} yards */
export function where(yards) {
  const gone = Math.min(yards / YARDS, MILES[MILES.length - 1]);
  const there = yards / YARDS >= MILES[MILES.length - 1];
  const last = there ? PLACES.length - 1 : MILES.filter((m) => m <= gone).length - 1;
  const next = there ? null : last + 1;
  const part = next ? (gone - MILES[last]) / (MILES[next] - MILES[last]) : 0;
  const at = POINTS[last].map((v, i) => next ? v + (POINTS[next][i] - v) * part : v);
  return { there, last, next, at, left: next ? MILES[next] * YARDS - yards : 0 };
}
/** @param {number} yards */
function place(yards) {
  const { there, last, next, left } = where(yards);
  if (there || !next) return "We made it to San Diego!";
  const ahead = `${PLACES[next][0]} is next, ${mileWord(far(Math.max(left, YARDS / 10)))} away.`;
  return yards ? `We've passed ${PLACES[last][0]}. ${ahead}` : "We start at the Golden Gate. " + ahead;
}

/** The coast, with the narwhal where the team is. @param {number} yards */
function coast(yards) {
  const { at, last, there } = where(yards);
  const done = path([...POINTS.slice(0, last + 1), at]);
  return svg(
    "svg",
    { class: "coast", viewBox: "-70 0 446 480", role: "img", "aria-label": "A map of the coast. " + place(yards) },
    svg("path", { class: "land", d: path(LAND.map(([lat, lon]) => spot(lat, lon))) + "Z" }),
    svg("path", { class: "way", d: path(POINTS) }),
    yards ? svg("path", { class: "swum", d: done, pathLength: 1 }) : null,
    PLACES.map(([name], i) => {
      const [x, y] = POINTS[i], end = i === PLACES.length - 1;
      return svg(
        "g",
        { class: i <= last ? "been" : null },
        svg("circle", { cx: x, cy: y, r: 6 }),
        svg(
          "text",
          {
            x: end ? x + 4 : x + 22,
            y: end ? y + 44 : name === "Point Conception" ? y - 12 : y + 5,
            "text-anchor": end ? "end" : null,
          },
          name.replace("the ", ""),
        ),
      );
    }),
    svg("image", {
      href: there ? "seasonal/narwhal-crown.svg" : "seasonal/narwhal-rainbow.svg",
      x: at[0] - 100,
      y: at[1] - 34,
      width: 96,
      height: 58,
    }),
  );
}

/** @param {import("./own-swims.js").Swum} swum */
function swim({ yards, week, mine, each }) {
  const { there } = where(yards);
  return [
    h(
      "section",
      { class: "panel coast-far" },
      h("p", { class: "big" }, h("b", { text: mileWord(far(Math.min(yards, TOTAL * YARDS))) }), ` of ${TOTAL}`),
      p(place(yards)),
      there ? confetti() : null,
    ),
    coast(yards),
    h(
      "dl",
      { class: "coast-sums" },
      [["The team, last 7 days", week], ["The team, so far", yards], ["Your part", mine]].map(([name, n]) =>
        h("div", {}, h("dt", { text: String(name) }), h("dd", { text: number(Number(n)) + " yards" }))
      ),
    ),
    h(
      "section",
      { class: "panel" },
      h("h3", { text: "How we move" }),
      h(
        "ul",
        { class: "set-steps" },
        h("li", {
          text:
            `Come to practice. Everyone who comes adds ${each} yards, which is our estimate of the warm-up, the swim set and the scrimmage.`,
        }),
        h("li", { text: "It counts once attendance is in, so a practice can take a few days to show." }),
        h("li", {
          text: `Swim on your own and log it. A practice with Tsunami Swim counts as ${number(WITH_THEM)} yards.`,
        }),
        h("li", { text: "Everyone sees the team's totals. Only you see your part." }),
      ),
      h("a", { class: "btn", href: "#sets/solo", text: "Swim on your own" }),
    ),
  ];
}

export const view = () => {
  const root = h("div", { class: "guide-page", id: "guide" }), host = h("div", { class: "guide-page", id: "coast" });
  root.dataset.open = "san-diego/";
  const load = () => {
    fill(host, p("Loading…", "muted"));
    sendOwnSwims(S.session?.user.id).then((swum) => fill(host, swim(swum))).catch(() =>
      fill(
        host,
        h(
          "section",
          { class: "panel" },
          p("We couldn't load this. Check your connection."),
          h("button", { class: "btn", text: "Try again", onclick: load }),
        ),
      )
    );
  };
  load();
  return fill(
    root,
    backFrom("san-diego"),
    h("h2", { class: "page-title", tabindex: -1, text: "Swim to San Diego Pride" }),
    p(
      `It's ${TOTAL} miles by water from the Golden Gate to San Diego. Every practice gets us closer, and Pride is in July.`,
      "guide-lead",
    ),
    host,
  );
};
