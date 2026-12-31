// @ts-check
// The picture on a lifetime milestone's card (seasonal.js). Every milestone keeps all that came before it and adds one
// thing, worn by the narwhal or in the scene around it. Every 100 is something gold. Flat shapes, drawn 360 wide and 180 high; sky and water run past
// both sides, so a wider card shows more of them.
import { svg } from "./pool-svg.js?v=__BUILD__";

const PINK = "#ff7eb6", BRASS = "#c98a22", INK = "#111111", WHITE = "#ffffff", RED = "#e54a44", BLUE = "#1c6fb8";
const GOLD = "#ffc928", DEEP = "#e09a16";
const PRIDE = [RED, "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
const path = (fill, d, more = {}) => svg("path", { fill, d, ...more });
const line = (stroke, width, d, more = {}) =>
  svg("path", { fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", d, ...more });
const dot = (fill, cx, cy, r) => svg("circle", { fill, cx, cy, r });
const box = (fill, x, y, width, height, rx = 0) => svg("rect", { fill, x, y, width, height, rx });
const g = (transform, ...kids) => svg("g", { transform }, ...kids);
const many = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).flat();
const star = (x, y, size) =>
  path(GOLD, "M0 -10L2.9 -4 9.5 -3.1 4.8 1.5 5.9 8.1 0 5 -5.9 8.1 -4.8 1.5 -9.5 -3.1 -2.9 -4Z", {
    transform: `translate(${x} ${y}) scale(${size})`,
  });
const sparkle = (x, y, size) =>
  path(GOLD, "M0 -10Q1 -1 10 0Q1 1 0 10Q-1 1 -10 0Q-1 -1 0 -10Z", {
    transform: `translate(${x} ${y}) scale(${size})`,
  });

// The narwhal is seasonal/narwhal.svg, redrawn here in parts so that some can turn gold. It and all it wears are drawn on
// that picture's 268 by 138. `skin` keeps a piece inside the edge of its body.
const BODY = "M22 82C52 34 118 20 168 38C204 51 212 84 188 99C146 122 74 110 22 82Z";
const worn = (...kids) => g("translate(56 50) scale(.86)", ...kids);
const skin = (...kids) => worn(svg("g", { "clip-path": "url(#milestone-body)" }, ...kids));
const tail = (color) =>
  worn(path(color, "M34 86C26 68 12 56 -6 56C-2 68 4 77 13 82C4 88 -2 97 -2 108C14 106 28 98 36 88Z"));
const horn = (color, stripe) =>
  worn(g(
    "translate(193 56) rotate(52)",
    path(color, "M-9 4L-1.5 -66Q0 -69 1.5 -66L9 4Z"),
    line(stripe, 3, "M-7 -1L7.5 -7M-6 -12L6.5 -17M-5 -23L5 -27M-4 -34L4 -37M-2.5 -45L2.5 -47", {
      "stroke-linecap": "butt",
    }),
  ));
const body = (color, spots, belly) =>
  skin(
    path(color, BODY),
    path(belly, "M10 92C70 88 120 96 160 86C190 78 200 82 214 84V130H10Z"),
    ...[[90, 52, 4], [108, 44, 3], [118, 58, 4], [74, 64, 3], [138, 45, 3]].map(([x, y, r]) => dot(spots, x, y, r)),
  );
const fin = (color) => worn(path(color, "M128 92C126 112 114 122 98 124C98 110 104 98 114 90Z"));
const briefs = (color) => path(color, "M36 30H76L70 130H44Z");
/** @param {string} jewel @param {number} size */
const crown = (jewel, size) =>
  worn(g(
    `translate(150 31) rotate(12) scale(${size})`,
    path(GOLD, "M-25 2L-29 -20L-14 -9L0 -29L14 -9L29 -20L25 2Q0 -5 -25 2Z", {
      stroke: BRASS,
      "stroke-width": 2,
      "stroke-linejoin": "round",
    }),
    dot(jewel, -29, -21, 3.5),
    dot(jewel, 0, -30, 4.5),
    dot(jewel, 29, -21, 3.5),
    dot(WHITE, 0, -9, 3.5),
  ));
const burst = (x, y, size) =>
  line(
    GOLD,
    3,
    many(10, (i) => {
      const across = Math.cos(i * Math.PI / 5), down = Math.sin(i * Math.PI / 5);
      return `M${across * 8} ${down * 8}L${across * 20} ${down * 20}`;
    }).join(""),
    { transform: `translate(${x} ${y}) scale(${size})` },
  );

const WAVE = "M-420 0" + "q15 -9 30 0t30 0".repeat(20) + "V60H-420Z";
// deno-fmt-ignore
const CONFETTI = [
  [18, 60], [62, 40], [80, 70], [122, 38], [150, 12], [178, 28], [214, 18], [238, 46], [286, 74], [348, 64], [346, 92],
  [14, 104], [-40, 40], [-90, 80], [-140, 26], [400, 50], [450, 86], [500, 30],
];

/** What each milestone adds. Every 100 is something gold. @type {Record<number, () => SVGElement | SVGElement[]>} */
const PIECES = {
  10: () => skin(briefs(BLUE), line(WHITE, 4, "M74 30L68 130")),
  // The sash.
  25: () => skin(path(PINK, "M118 20H142L108 124H82Z"), line(WHITE, 4, "M118 20L82 124M142 20L108 124")),
  // Pearls.
  50: () =>
    worn(...many(9, (i) => {
      const t = i / 8;
      return svg("circle", {
        cx: 150 - 6 * t - 22 * t * (1 - t),
        cy: 48 + 60 * t,
        r: 5,
        fill: WHITE,
        stroke: "#c9bfae",
        "stroke-width": 1.5,
      });
    })),
  // The gold horn.
  100: () => [horn(GOLD, DEEP), sparkle(278, 48, 1), sparkle(254, 44, 0.6), sparkle(270, 80, 0.6)],
  // A rosette on the sash.
  150: () =>
    worn(
      path(BLUE, "M92 102L84 128L93 123L99 131L105 104Z"),
      ...many(8, (i) => dot(BLUE, 98 + 9 * Math.cos(i * Math.PI / 4), 98 + 9 * Math.sin(i * Math.PI / 4), 5.5)),
      dot(WHITE, 98, 98, 8),
    ),
  // The gold crown.
  200: () => crown(PINK, 1),
  // The wig, under the crown.
  250: () =>
    worn(
      path(
        "#8240a8",
        "M176 40C172 14 134 6 116 22C94 24 84 44 92 58C80 68 84 88 98 88C108 92 120 84 118 72C128 68 130 58 128 50C144 40 160 38 176 40Z",
      ),
      line("#a86acb", 3, "M160 27C138 20 118 32 108 48M112 58C102 62 98 70 100 78"),
    ),
  // The gold medal.
  300: () =>
    worn(
      line(RED, 7, "M158 42Q150 72 152 106", { "stroke-linecap": "butt" }),
      svg("circle", { cx: 152, cy: 112, r: 13, fill: GOLD, stroke: BRASS, "stroke-width": 2 }),
      line(BRASS, 3, "M149 108L153 105V119"),
    ),
  // Lashes and eye shadow.
  350: () =>
    worn(
      path(PINK, "M163 63C163 49 185 49 185 63Q174 55 163 63Z"),
      line(INK, 2.5, "M164 64Q174 54 184 64M165 62L156 56M170 58L165 48M177 58L179 47M183 62L191 54"),
    ),
  // The gold cup.
  400: () =>
    g(
      "translate(322 112)",
      line(BRASS, 4, "M-14 4C-28 2 -26 20 -11 20M14 4C28 2 26 20 11 20"),
      path(GOLD, "M-17 -2H17C17 18 12 28 4 30V40H-4V30C-12 28 -17 18 -17 -2Z"),
      box(DEEP, -11, 40, 22, 6, 1),
      box("#6b3a1e", -16, 46, 32, 14, 2),
      star(0, 12, 0.8),
      path(WHITE, "M-11 3H-7C-7 13 -5 19 -3 23C-9 20 -11 12 -11 3Z", { opacity: 0.6 }),
    ),
  // Confetti.
  450: () =>
    CONFETTI.map(([x, y], i) =>
      svg("rect", {
        x: -2.5,
        y: -4,
        width: 5,
        height: 8,
        rx: 1,
        fill: PRIDE[i % 6],
        transform: `translate(${x} ${y}) rotate(${i * 47})`,
      })
    ),
  // Gold rays, on a deep teal so that everything gold stands out.
  500: () => {
    const at = (turn) => `${165 + 900 * Math.cos(turn)} ${105 + 900 * Math.sin(turn)}`;
    const ray = (i) => `M${at((i - 0.25) * Math.PI / 8)}L165 105L${at((i + 0.25) * Math.PI / 8)}`;
    return [
      box("#0f3d33", -420, -200, 1200, 420),
      path("#1b5a4b", many(16, ray).join(""), { stroke: GOLD, "stroke-width": 1.5 }),
    ];
  },
  // A heart balloon, tied to its tail.
  550: () => [
    line("#e8dcc0", 1.5, "M28 48C24 66 44 78 52 98"),
    path(RED, "M28 48C6 34 4 14 17 11C23 10 27 14 28 19C29 14 33 10 39 11C52 14 50 34 28 48Z"),
  ],
  // The gold tail.
  600: () => tail(DEEP),
  // The disco ball.
  650: () => [
    line("#7d86a8", 2, "M96 -100V8"),
    dot("#cfd6e6", 96, 24, 17),
    line("#7d86a8", 1.5, "M80 18H112M79 26H113M84 34H108M96 7V41M96 7Q80 24 96 41M96 7Q112 24 96 41"),
    dot(PINK, 89, 22, 3),
    dot("#5bcefa", 103, 30, 3),
  ],
  // Gold swim briefs.
  700: () =>
    skin(briefs(GOLD), line(WHITE, 4, "M74 30L68 130"), ...many(12, (i) => dot(DEEP, 44 + i % 3 * 11, 56 + i * 5, 2))),
  // The rubber duck.
  750: () =>
    g(
      "translate(268 152) scale(.9)",
      path(
        "#ffe04a",
        "M-22 0C-24 -8 -20 -14 -16 -10C-8 -6 -2 -8 0 -12C-6 -26 16 -32 18 -16C18 -10 14 -8 14 -4C16 14 -18 16 -22 0Z",
        { stroke: BRASS, "stroke-width": 1.5 },
      ),
      path("#f28a37", "M17 -18L27 -15L17 -11Z"),
      dot(INK, 11, -19, 2.2),
    ),
  // Gold fireworks.
  800: () => [burst(318, 40, 1.5), burst(276, 18, 0.7)],
  // The duck has a crown now too.
  850: () =>
    path(GOLD, "M-9 1L-10 -8L-5 -4L0 -11L5 -4L10 -8L9 1Z", {
      transform: "translate(275 128)",
      stroke: BRASS,
      "stroke-width": 1.5,
      "stroke-linejoin": "round",
    }),
  // A bigger gold crown.
  900: () => crown(RED, 1.45),
  // The rainbow.
  950: () =>
    PRIDE.map((color, i) =>
      svg("circle", { cx: 165, cy: 165, r: 146 - i * 6, fill: "none", stroke: color, "stroke-width": 6.5 })
    ),
  // Its body turns gold.
  1000: () => body("#f7b52c", "#d98f14", "#fff3c4"),
};

// Always there. The horn is plain until it turns gold.
const TAIL = -1, HORN = -2, NARWHAL = -3, FIN = -4, FACE = -5, WATER = -6;
/** @type {typeof PIECES} */
const ALWAYS = {
  [TAIL]: () => tail("#548972"),
  [HORN]: () => horn("#f6f0e2", "#c9bda6"),
  [NARWHAL]: () => body("#6aaa92", "#5f9b84", WHITE),
  [FIN]: () => fin("#548972"),
  [FACE]: () =>
    worn(
      dot(INK, 174, 66, 5),
      dot(WHITE, 175.6, 64.4, 1.6),
      line("#1d3a2e", 3, "M182 82Q192 88 200 79"),
      svg("circle", { cx: 166, cy: 79, r: 5, fill: "#ff9d86", opacity: 0.8 }),
    ),
  [WATER]: () => g("translate(0 158)", path("#5bb3e0", WAVE), path("#438bc9", WAVE, { transform: "translate(16 11)" })),
};

// From the back of the picture to the front.
// deno-fmt-ignore
const LAYERS = [
  500, 950, 450, 650, 800, 550, TAIL, 600, HORN, 100, NARWHAL, 1000, 10, 700, 25, FIN, 250, 50, 150, 300, 200, 900, FACE,
  350, 400, WATER, 750, 850,
];

// Past 1,000 practices, one more star in the sky for every 50, up to 2,000.
// deno-fmt-ignore
const SKY = [
  [346, 84], [60, 14], [226, 12], [128, 46], [14, 66], [150, 10], [246, 30], [350, 10], [64, 56], [296, 78],
  [8, 10], [120, 10], [204, 24], [340, 70], [62, 34], [290, 50], [8, 90], [136, 28], [252, 10], [76, 74],
];

/** Everything someone has earned by this many practices. @param {number} count */
export function milestoneArt(count) {
  return svg(
    "svg",
    { viewBox: "0 0 360 180" },
    svg("clipPath", { id: "milestone-body" }, svg("path", { d: BODY })),
    ...LAYERS.filter((at) => at <= count).map((at) =>
      svg("g", { "data-from": at > 0 ? at : null }, (ALWAYS[at] || PIECES[at])())
    ),
    ...SKY.slice(0, Math.max(0, Math.floor((count - 1000) / 50))).map(([x, y], i) => star(x, y, i % 3 ? 0.6 : 0.8)),
  );
}
