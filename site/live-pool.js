// @ts-check
// The pool in Play it live (live.js): water, goal, ball and swimmers seen from above. It only draws what it's told.
import { COLORS, svg as el } from "./pool-svg.js?v=__BUILD__";
import { add, fill } from "./view-helpers.js?v=__BUILD__";
import { still } from "./guide-people.js?v=__BUILD__";

const SKIN = {
  1: "#8d5a3b",
  2: "#f0c8a4",
  3: "#c98e62",
  4: "#5f3d2a",
  5: "#e5b088",
  6: "#a8704a",
  X1: "#e9bd95",
  X2: "#754a31",
  X3: "#f2cfae",
  X4: "#bd8258",
  X5: "#90603f",
  X6: "#dba67c",
  G: "#c68a5f",
};
export const put = (e, [x, y]) => e.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
const text = (t, at) => el("text", at, t);

function swimmer(s) {
  const skin = SKIN[s] || "#c98e62", goalie = s === "G", x = s[0] === "X";
  const arm = () =>
    el("path", {
      fill: "none",
      stroke: skin,
      "stroke-width": 9,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
  const left = arm(), right = arm();
  const under = el(
    "g",
    { opacity: 0 },
    el("path", {
      d: "M-8 20Q-26 48-38 74M8 20Q26 48 38 74",
      fill: "none",
      stroke: "#fff",
      "stroke-width": 3,
      "stroke-linecap": "round",
      "stroke-opacity": .75,
    }),
    el("path", {
      d: "M-7 30L-8 56M7 30L8 56",
      stroke: skin,
      "stroke-width": 9,
      "stroke-linecap": "round",
      "stroke-opacity": .55,
    }),
    el("ellipse", { cx: 0, cy: 22, rx: 14, ry: 21, fill: skin, "fill-opacity": .8 }),
  );
  const foam = el(
    "g",
    { fill: "#fff", "fill-opacity": .9 },
    el("circle", { cx: -7, cy: 62, r: 6 }),
    el("circle", { cx: 7, cy: 66, r: 7 }),
    el("circle", { cx: 0, cy: 74, r: 5 }),
  );
  add(under, foam);
  const ripple = el("ellipse", {
    cx: 0,
    cy: 6,
    rx: 35,
    ry: 29,
    fill: "none",
    stroke: "#fff",
    "stroke-width": 2,
    "stroke-opacity": .55,
  });
  const body = el("g", {}, ripple, under, left, right, el("ellipse", { cx: 0, cy: 7, rx: 23, ry: 11, fill: skin }));
  const cap = el(
    "g",
    {},
    el("circle", {
      r: 19,
      fill: goalie ? "#c62828" : x ? "#16294d" : "#fff",
      stroke: goalie ? "#7f1414" : COLORS[s.slice(-1)],
      "stroke-width": 4,
    }),
    text(s, { fill: goalie || x ? "#fff" : "#111", class: x ? "live-small" : null }),
  );
  return {
    s,
    all: el("g", {}, body, cap),
    body,
    under,
    foam,
    left,
    right,
    ripple,
    at: null,
    face: 0,
    go: 0,
    beat: Math.random() * 6,
  };
}

export function makePool(svg, names, you) {
  const line = (y, color) =>
    el("path", {
      d: `M0 ${y}H720`,
      stroke: color,
      "stroke-width": 2.5,
      "stroke-dasharray": "14 10",
      "stroke-opacity": .8,
    });
  const mark = (y, t) => text(t, { x: 712, y, class: "live-mark" });
  const lines = el("g", {}), splashes = el("g", {});
  const ghost = el(
    "g",
    { visibility: "hidden" },
    el("circle", {
      r: 32,
      fill: "#fff",
      "fill-opacity": .25,
      stroke: "#111",
      "stroke-width": 3.5,
      "stroke-dasharray": "7 6",
    }),
  );
  const ring = el(
    "g",
    {},
    el("circle", { r: 37, fill: "#f56cc3", "fill-opacity": .3, stroke: "#e0399f", "stroke-width": 4.5 }),
  );
  const tag = text("You", { class: "live-tag" }), tagAt = el("g", {}, tag);
  const ball = el(
    "g",
    {},
    el("circle", { r: 11, fill: "#ffd92e", stroke: "#4a3b00", "stroke-width": 2 }),
    el("path", { d: "M-10 -2Q0 4 10 -2M-2 -10Q4 0 -2 10", fill: "none", stroke: "#4a3b00", "stroke-width": 1.5 }),
  );
  const shade = el("ellipse", { rx: 10, ry: 6, fill: "#0b3b46", "fill-opacity": .25 });
  const people = Object.fromEntries(names.map((s) => [s, swimmer(s)]));
  const net = el(
    "g",
    {},
    // Three meters across, at the scale the lines are drawn at.
    el("rect", { x: 274, y: 12, width: 172, height: 46, fill: "url(#live-net)" }),
    el("path", { d: "M274 62V12H446V62", fill: "none", stroke: "#fff", "stroke-width": 7, "stroke-linejoin": "round" }),
    el("path", { d: "M274 62V12H446V62", fill: "none", stroke: "#33505a", "stroke-width": 1.5 }),
  );
  fill(
    svg,
    el(
      "defs",
      {},
      el(
        "linearGradient",
        { id: "live-water", x1: 0, y1: 0, x2: 0, y2: 1 },
        el("stop", { offset: 0, "stop-color": "#a5dde2" }),
        el("stop", { offset: 1, "stop-color": "#6fc0cd" }),
      ),
      el(
        "pattern",
        { id: "live-waves", width: 120, height: 60, patternUnits: "userSpaceOnUse" },
        el("path", {
          d: "M0 14Q15 4 30 14T60 14T90 14T120 14M-30 44Q-10 34 10 44T50 44T90 44T130 44",
          fill: "none",
          stroke: "#fff",
          "stroke-width": 2.5,
          "stroke-opacity": .28,
        }),
      ),
      el(
        "pattern",
        { id: "live-net", width: 12, height: 12, patternUnits: "userSpaceOnUse" },
        el("path", { d: "M0 0L12 12M12 0L0 12", stroke: "#fff", "stroke-width": 1.3, "stroke-opacity": .9 }),
      ),
    ),
    el("rect", { width: 720, height: 415, fill: "url(#live-water)" }),
    el("rect", { x: -120, width: 960, height: 415, fill: "url(#live-waves)", class: "live-waves" }),
    line(117, "#c62828"),
    line(342, "#fff"),
    line(391, "#ffe14d"),
    mark(105, "2m"),
    mark(330, "5m"),
    mark(379, "6m"),
    net,
    splashes,
    ghost,
    ring,
    lines,
    ...names.map((s) => people[s].all),
    shade,
    ball,
    tagAt,
  );

  let before = 0;
  function pose(p, xy, ballAt, holds, dt, up) {
    const was = p.at || xy, dx = xy[0] - was[0], dy = xy[1] - was[1], d = Math.hypot(dx, dy), speed = d / dt;
    p.at = [...xy];
    if (d < 60) p.go += (Math.min(1, speed / 42) - p.go) * Math.min(1, dt * 7);
    // Face the way you're swimming, or the ball when you've stopped.
    const to = p.go > 0.45 && d > 0.05
      ? Math.atan2(dx, -dy)
      : p.s === "G"
      ? Math.PI
      : Math.atan2(ballAt[0] - xy[0], xy[1] - ballAt[1]);
    if (!holds || p.go > 0.45) p.face += Math.atan2(Math.sin(to - p.face), Math.cos(to - p.face)) * Math.min(1, dt * 6);
    if (!still()) p.beat += dt * (2.2 + p.go * 7);
    const go = p.s === "G" ? 0 : p.go, a = p.beat;
    const hand = (side, phase) => {
      const c = Math.cos(phase), s = Math.sin(phase);
      const swim = [side * (21 + 7 * Math.abs(s)), 6 - 30 * c],
        rest = [side * (p.s === "G" ? 42 : 35), (p.s === "G" ? -6 : 0) + 4 * Math.sin(a + side)];
      return [rest[0] + (swim[0] - rest[0]) * go, rest[1] + (swim[1] - rest[1]) * go];
    };
    const draw = (e, side, h) =>
      e.setAttribute(
        "d",
        `M${side * 17} 7L${((side * 17 + h[0]) / 2 + side * 5).toFixed(1)} ${((7 + h[1]) / 2).toFixed(1)}L${
          h[0].toFixed(1)
        } ${h[1].toFixed(1)}`,
      );
    // The ball sits up and to one side on the screen, whichever way the body is turned. Left-handers hold it on the left.
    const t = -p.face, hx = ballAt[0] < xy[0] ? -17 : 17, hy = -17;
    const grip = [hx * Math.cos(t) - hy * Math.sin(t), hx * Math.sin(t) + hy * Math.cos(t)], left = holds && hx < 0;
    draw(p.left, -1, left ? grip : hand(-1, a));
    draw(p.right, 1, up ? [8, -50] : holds && !left ? grip : hand(1, a + Math.PI));
    p.under.setAttribute("opacity", go.toFixed(2));
    p.ripple.setAttribute("opacity", (1 - go).toFixed(2));
    p.foam.setAttribute("transform", `translate(0 ${(Math.sin(a * 2) * 3).toFixed(1)})`);
    p.body.setAttribute("transform", `rotate(${(p.face * 180 / Math.PI).toFixed(1)})`);
    put(p.all, xy);
    // On a counterattack, help comes from below the picture. Nobody shows until all of their cap does.
    p.all.setAttribute("visibility", xy[1] > 403 ? "hidden" : "visible");
  }
  return {
    lines,
    ghost,
    people,
    // secs: how much time has gone by since the last picture, if it isn't real time. The last one: who you are now, and
    // who has an arm up to block.
    show(at, ballAt, by, secs, { you: who = you, arm = null } = {}) {
      const now = performance.now(), dt = secs || Math.min(0.1, Math.max(0.008, (now - before) / 1000));
      before = now;
      for (const s in people) if (at[s]) pose(people[s], at[s], ballAt, by === s, dt, arm === s);
      put(ball, ballAt);
      put(shade, [ballAt[0] + 3, ballAt[1] + (by ? 10 : 16)]);
      if (at[who]) {
        put(ring, at[who]);
        put(tagAt, [at[who][0], at[who][1] + (at[who][1] > 350 ? -52 : 52)]);
      }
    },
    splash([x, y], big = false) {
      if (still()) return;
      for (let i = 0; i < (big ? 3 : 2); i++) {
        const c = el("circle", { cx: x, cy: y, r: big ? 26 : 15, fill: "none", stroke: "#fff", "stroke-width": 5 });
        c.classList.add("live-splash");
        add(splashes, c);
        c.animate([{ transform: "scale(.3)", opacity: 1 }, { transform: `scale(${big ? 3.2 : 2.2})`, opacity: 0 }], {
          duration: 700,
          delay: i * 130,
          easing: "ease-out",
          fill: "both",
        }).onfinish = () => c.remove();
      }
    },
    /** The net shakes. */
    goal() {
      if (!still()) {
        net.animate([{ transform: "none" }, { transform: "translateY(-7px)" }, { transform: "translateY(3px)" }, {
          transform: "none",
        }], { duration: 420 });
      }
    },
  };
}
