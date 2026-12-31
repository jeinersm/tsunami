// @ts-check
// The picture on a lifetime milestone's card (seasonal.js). Every milestone keeps all that came before it and adds one
// thing, worn by the narwhal or in the scene around it. Flat shapes, drawn 360 wide and 180 high; sky and water run past
// both sides, so a wider card shows more of them.
import { svg } from "./pool-svg.js?v=__BUILD__";

const PINK = "#ff7eb6", GOLD = "#ffd75e", BRASS = "#c98a22", INK = "#111111", WHITE = "#ffffff", RED = "#e54a44";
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

// What the narwhal wears is drawn on its own 268 by 138 picture. `skin` keeps a piece inside the edge of its body.
const BODY = "M22 82C52 34 118 20 168 38C204 51 212 84 188 99C146 122 74 110 22 82Z";
const worn = (...kids) => g("translate(56 50) scale(.86)", ...kids);
const skin = (...kids) => worn(svg("g", { "clip-path": "url(#milestone-body)" }, ...kids));

const WAVE = "M-420 0" + "q15 -9 30 0t30 0".repeat(20) + "V60H-420Z";

/** What each milestone adds. @type {Record<number, () => SVGElement | SVGElement[]>} */
const PIECES = {
  // Swim briefs.
  10: () =>
    skin(
      path("#1c6fb8", "M36 30H76L70 130H44Z"),
      line(WHITE, 4, "M74 30L68 130"),
    ),
  25: () =>
    skin(
      path(PINK, "M118 20H142L108 124H82Z"),
      line(GOLD, 4, "M118 20L82 124M142 20L108 124"),
    ),
  50: () =>
    worn(g(
      "translate(150 31) rotate(12)",
      path(GOLD, "M-25 2L-29 -20L-14 -9L0 -29L14 -9L29 -20L25 2Q0 -5 -25 2Z", {
        stroke: BRASS,
        "stroke-width": 2,
        "stroke-linejoin": "round",
      }),
      dot(PINK, -29, -21, 3.5),
      dot(PINK, 0, -30, 4.5),
      dot(PINK, 29, -21, 3.5),
      dot(WHITE, 0, -9, 3.5),
    )),
  // Pearls.
  100: () =>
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
  // A big wig, under the crown.
  150: () =>
    worn(
      path(
        "#8240a8",
        "M176 40C172 14 134 6 116 22C94 24 84 44 92 58C80 68 84 88 98 88C108 92 120 84 118 72C128 68 130 58 128 50C144 40 160 38 176 40Z",
      ),
      line("#a86acb", 3, "M160 27C138 20 118 32 108 48M112 58C102 62 98 70 100 78"),
    ),
  // A changing hut to live in.
  200: () => [
    box("#fff6e3", 6, 86, 58, 74),
    ...many(4, (i) => box("#f0917f", 6 + i * 15, 86, 7.5, 74)),
    path("#b5432c", "M-2 88L35 58L72 88Z"),
    box("#1d3a2e", 24, 108, 22, 52, 2),
    dot(GOLD, 41, 134, 2),
  ],
  // The shower.
  250: () => [
    line("#8b9aa3", 6, "M98 -10V22"),
    path("#8b9aa3", "M82 34Q82 20 98 20T114 34Z"),
    ...many(3, (i) => line("#5bb3e0", 3, `M${88 + i * 10} 42V48M${88 + i * 10} 56V62`)),
  ],
  // Night falls.
  300: () => [box("#2b2350", -420, -200, 1200, 420), path("#fff0b8", "M330 12A19 19 0 1 0 345 42A16 16 0 0 1 330 12Z")],
  // The disco ball.
  350: () => [
    line("#d9d4ea", 2, "M133 -100V8"),
    dot("#cfd6e6", 133, 24, 17),
    line("#7d86a8", 1.5, "M117 18H149M116 26H150M121 34H145M133 7V41M133 7Q117 24 133 41M133 7Q149 24 133 41"),
    dot(PINK, 126, 22, 3),
    dot("#5bcefa", 140, 30, 3),
    dot(GOLD, 139, 15, 3),
  ],
  // Lashes and eye shadow.
  400: () =>
    worn(
      path(PINK, "M163 63C163 49 185 49 185 63Q174 55 163 63Z"),
      line(INK, 2.5, "M164 64Q174 54 184 64M165 62L156 56M170 58L165 48M177 58L179 47M183 62L191 54"),
    ),
  // The lane line.
  450: () => many(42, (i) => box([RED, WHITE, "#1c6fb8"][i % 3], -240 + i * 20, 164, 18, 9, 4)),
  // A sign on the pool deck.
  500: () => [
    box("#8a5a34", 317, 108, 6, 60),
    box(WHITE, 291, 88, 58, 30, 4),
    svg("rect", { x: 294, y: 91, width: 52, height: 24, rx: 2, fill: "none", stroke: "#1c6fb8", "stroke-width": 2 }),
    // "MY LANE", drawn as lines: real text here would be read as words on the page.
    line(
      "#1c6fb8",
      1.7,
      "M298 107V99L301 103L304 99V107M307 99L310 103L313 99M310 103V107M319 99V107H323M325 107L328 99L331 107M326 104.5H330" +
        "M333.5 107V99L338 107V99M345 99H341V107H345M341 103H344.5",
      { "stroke-linejoin": "round", transform: "translate(14.5 5) scale(.95)" },
    ),
  ],
  // The towel, over its back.
  550: () =>
    worn(
      ...many(5, (i) => box(i % 2 ? WHITE : "#f28a37", 66, 38 + i * 10, 24, 10)),
      line("#f28a37", 2, "M68 90V94M73 90V94M78 90V94M83 90V94M88 90V94"),
    ),
  // The life ring, thrown on its horn.
  600: () =>
    g(
      "translate(243 78) rotate(52) scale(1 .5)",
      svg("circle", { r: 17, fill: "none", stroke: WHITE, "stroke-width": 10 }),
      svg("circle", { r: 17, fill: "none", stroke: RED, "stroke-width": 10, "stroke-dasharray": "13.35 13.35" }),
    ),
  // Spotlights.
  650: () => [
    path("#fff0b8", "M-10 -10L120 170H230Z", { opacity: 0.3 }),
    path("#fff0b8", "M370 -10L130 170H240Z", { opacity: 0.3 }),
  ],
  // A rosette on the sash.
  700: () =>
    worn(
      path("#1c6fb8", "M92 102L84 128L93 123L99 131L105 104Z"),
      ...many(8, (i) => dot("#1c6fb8", 98 + 9 * Math.cos(i * Math.PI / 4), 98 + 9 * Math.sin(i * Math.PI / 4), 5.5)),
      dot(GOLD, 98, 98, 8),
    ),
  // The rubber duck.
  750: () =>
    g(
      "translate(284 150)",
      path(
        GOLD,
        "M-22 0C-24 -8 -20 -14 -16 -10C-8 -6 -2 -8 0 -12C-6 -26 16 -32 18 -16C18 -10 14 -8 14 -4C16 14 -18 16 -22 0Z",
      ),
      path("#f28a37", "M17 -18L27 -15L17 -11Z"),
      dot(INK, 11, -19, 2.2),
    ),
  // A heart balloon, tied to its tail.
  800: () => [
    line("#d9d4ea", 1.5, "M28 48C24 66 44 78 52 98"),
    path(RED, "M28 48C6 34 4 14 17 11C23 10 27 14 28 19C29 14 33 10 39 11C52 14 50 34 28 48Z"),
  ],
  // The crown grows: a second one on top of the first.
  850: () =>
    worn(g(
      "translate(154 6) rotate(12)",
      path(GOLD, "M-17 6L-24 -20L-10 -9L0 -32L10 -9L24 -20L17 6Q0 0 -17 6Z", {
        stroke: BRASS,
        "stroke-width": 2,
        "stroke-linejoin": "round",
      }),
      dot("#5bcefa", -24, -21, 4),
      dot("#5bcefa", 0, -33, 5),
      dot("#5bcefa", 24, -21, 4),
      dot(RED, 0, -7, 4),
    )),
  // The group chat, still typing.
  900: () => [
    path(WHITE, "M276 52H318Q326 52 326 60V70Q326 78 318 78H290L280 86V78H276Q268 78 268 70V60Q268 52 276 52Z"),
    ...many(3, (i) => dot("#6b6780", 285 + i * 12, 65, 3.5)),
  ],
  // The microphone.
  950: () => [
    line("#c3c8d6", 4, "M250 128V172"),
    line("#c3c8d6", 4, "M250 130L243 124"),
    svg("ellipse", { cx: 239, cy: 119, rx: 8, ry: 10, fill: "#8b9aa3", transform: "rotate(-48 239 119)" }),
    line("#c3c8d6", 2, "M236 128L246 116"),
  ],
  // The rainbow.
  1000: () =>
    PRIDE.map((color, i) =>
      svg("circle", { cx: 165, cy: 165, r: 150 - i * 8, fill: "none", stroke: color, "stroke-width": 8.5 })
    ),
};

// Always there. The fin is drawn again over the sash.
const NARWHAL = -1, FIN = -2, WATER = -3;
/** @type {typeof PIECES} */
const ALWAYS = {
  [NARWHAL]: () => worn(svg("image", { href: "seasonal/narwhal.svg", x: -12, y: -8, width: 268, height: 138 })),
  [FIN]: () => worn(path("#548972", "M128 92C126 112 114 122 98 124C98 110 104 98 114 90Z")),
  [WATER]: () => g("translate(0 158)", path("#5bb3e0", WAVE), path("#438bc9", WAVE, { transform: "translate(16 11)" })),
};

// From the back of the picture to the front.
const LAYERS = [
  300,
  650,
  1000,
  200,
  250,
  350,
  500,
  900,
  800,
  NARWHAL,
  10,
  550,
  25,
  FIN,
  150,
  700,
  100,
  50,
  850,
  400,
  600,
  WATER,
  950,
  450,
  750,
];

// Past 1,000 practices, one more star in the sky for every 50, up to 2,000.
const SKY = [
  [312, 14],
  [66, 14],
  [276, 32],
  [120, 10],
  [196, 10],
  [352, 66],
  [8, 62],
  [228, 14],
  [250, 48],
  [70, 44],
  [294, 10],
  [346, 12],
  [180, 26],
  [6, 10],
  [258, 8],
  [116, 34],
  [352, 86],
  [76, 72],
  [210, 34],
  [300, 36],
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
    ...SKY.slice(0, Math.max(0, Math.floor((count - 1000) / 50))).map(([x, y], i) => star(x, y, i % 3 ? 0.7 : 1)),
  );
}
