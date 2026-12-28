// Shared SVG pool, cap, ball, arrow, and color helpers for Plays, Play Editor, Position Quizzes, and New Player Guide.
import { add } from "./view-helpers.js?v=__BUILD__";

// The players' colors, the same in light and dark as the water is, like the caps. The number always says who it is.
export const COLORS = {
  1: "#c9362c",
  2: "#b85c00",
  3: "#8a6d00",
  4: "#2f7d1f",
  5: "#1c6fb8",
  6: "#8240a8",
  G: "#4a4a4a",
};
export const color = (spot) => COLORS[spot.slice(-1)] || COLORS.G;
export const isDefense = (spot) => spot[0] === "X";

export const svg = (tag, attrs, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  return add(e, ...kids);
};

export const place = ([x, y]) => "transform:translate(" + x + "px," + y + "px)";

export function poolSvg({ className = "pool", ariaLabel, showBox = false, twoLabelY = 95 } = {}, ...kids) {
  return svg(
    "svg",
    { viewBox: "0 0 720 415", class: className, role: "img", "aria-label": ariaLabel ?? null },
    svg("path", { class: "marks six-mark", d: "M0 391H720" }),
    svg("path", { class: "marks", d: "M0 117H720M0 342H720" }),
    showBox ? svg("path", { class: "marks box-mark", d: "M83 117V61H636V117" }) : null,
    svg("path", { class: "goal", d: "M241 61v-40h237v40" }),
    svg("text", { class: "mark", x: 710, y: 397 }, "6m"),
    svg("text", { class: "mark", x: 710, y: 360 }, "5m"),
    svg("text", { class: "mark", x: 710, y: twoLabelY }, "2m"),
    ...kids,
  );
}

export function capNode(spot, attrs = {}) {
  const c = color(spot), solid = isDefense(spot) || spot === "G";
  return svg(
    "g",
    attrs,
    solid
      ? svg("rect", { x: -24, y: -24, width: 48, height: 48, rx: 8, fill: c })
      : svg("circle", { r: 26, fill: "#ffffff", stroke: c, "stroke-width": 5 }),
    svg("text", { fill: solid ? "#ffffff" : c, class: isDefense(spot) ? "small" : null }, spot),
  );
}

export function ballNode({ className = "mover", r = 14 } = {}) {
  return svg("circle", { class: className, r, fill: "#f56cc3", stroke: "#111111", "stroke-width": 2 });
}

export function arrowNodes(points, spot) {
  if (!points || points.length < 2) return [];
  const c = spot ? color(spot) : COLORS.G;
  const [a, b] = points.slice(-2);
  const turn = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
  return [
    svg("polyline", {
      points: points.map((p) => p.join(",")).join(" "),
      fill: "none",
      stroke: c,
      "stroke-width": 5,
      "stroke-dasharray": "3 9",
      "stroke-linecap": "round",
    }),
    svg("path", {
      d: "M0 0l-20-11v22z",
      fill: c,
      transform: "translate(" + b.join(" ") + ") rotate(" + turn + ")",
    }),
  ];
}
