// @ts-check
// The pictures for the classes on Train at home: a poster for each one, and the ski trail map. Flat shapes on the color
// of the room, drawn 320 wide and 150 high.
import { svg } from "./pool-svg.js?v=__BUILD__";

const SNOW = "#ffffff", SHADE = "#d5e3ee", PINE = "#1d3a2e", INK = "#111111", GOLD = "#f7dc93";
const PRIDE = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
const path = (fill, d, more = {}) => svg("path", { fill, d, ...more });
const line = (stroke, width, d, more = {}) =>
  svg("path", {
    fill: "none",
    stroke,
    "stroke-width": width,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    d,
    ...more,
  });
const dot = (fill, cx, cy, r) => svg("circle", { fill, cx, cy, r });
const box = (fill, x, y, width, height, rx = 0) => svg("rect", { fill, x, y, width, height, rx });
const at = (x, y, turn, size, ...kids) =>
  svg("g", { transform: `translate(${x} ${y}) rotate(${turn}) scale(${size})` }, ...kids);
const tree = (x, y, size = 1) =>
  at(x, y, 0, size, path(PINE, "M0 -30L11 -10H5L14 6H-14L-5 -10H-11Z"), box("#6b3a1e", -2, 6, 4, 6));
const peaks = () => path("#ffffff", "M0 150V92L42 48L76 84L128 26L186 88L226 54L320 128V150Z", { opacity: 0.22 });

/** The team's narwhal, 268 by 134 around the middle of its belly. */
const narwhal = () => svg("image", { href: "seasonal/narwhal.svg", x: -132, y: -128, width: 268, height: 134 });
/** The narwhal on skis, in goggles and a scarf, with its skis on 0, 0. */
const skier = (x, y, turn, size) =>
  at(
    x,
    y,
    turn,
    size,
    line(INK, 7, "M-104 6H96Q118 6 124 -10"),
    line("#e54a44", 7, "M-84 16H116Q138 16 144 0"),
    narwhal(),
    // A scarf in the pride colors, blowing back.
    PRIDE.map((c, i) => line(c, 5, `M${16 - i * 5} ${-92 + i * 1.5}Q${8 - i * 5} -60 ${20 - i * 5} -30`)),
    line("#1d3a2e", 8, "M30 -74Q44 -78 58 -75"),
    path("#f28a37", "M44 -72Q46 -84 60 -82L76 -78Q84 -74 80 -62Q76 -52 62 -54Q46 -56 44 -72Z", {
      stroke: INK,
      "stroke-width": 4,
    }),
    line("#ffffff", 4, "M54 -72L62 -62"),
  );

let pops = 0; // each ice pop on the page cuts out its own shape
const WATER = "M0 122Q20 110 40 122T80 122T120 122T160 122T200 122T240 122T280 122T320 122V150H0Z";
const ball = (x, y) => [
  dot("#f2c230", x, y, 18),
  line(
    INK,
    2.5,
    `M${x - 17} ${y - 6}Q${x} ${y + 2} ${x + 17} ${y - 7}M${x - 4} ${y - 17}Q${x + 2} ${y} ${x - 3} ${y + 17}`,
  ),
];
/** One for each class, one for each day of the 12 weeks, and one for a practice or a swim.
 * @type {Record<string, () => any[]>} */
const SCENES = {
  pool: () => [
    dot(GOLD, 262, 40, 20),
    path("#ffffff", "M0 96V70H28V52H70V74H112V44H150V80H196V62H232V82H320V96Z", { opacity: 0.22 }),
    path("#2f7fb8", "M0 92H320V150H0Z"),
    Array.from({ length: 20 }, (_, i) => box(PRIDE[i % 6], i * 16 + 1, 96, 13, 7, 3.5)),
    at(146, 134, -4, 0.74, narwhal()),
    ball(250, 92),
    path("#5bcefa", WATER),
  ],
  // Legs: a water ballet, with the narwhal in the front row.
  a: () => [
    path("#dff1f7", "M0 0H320V124H0Z", { opacity: 0.16 }),
    [[116, -9, 0], [162, 0, 2], [208, 9, 4], [254, 18, 1]].map(([x, turn, i]) =>
      at(
        x,
        128,
        turn,
        1,
        // One leg straight up out of the water, in a striped sock.
        path(
          ["#8d5a3b", "#f0c3a0", "#5b3826", "#c98b62"][i % 4],
          "M-13 10L-10 -58Q-9 -70 -4 -78H8Q10 -66 10 -54L13 10Z",
        ),
        [0, 1, 2].map((n) =>
          path(
            PRIDE[(i + n) % 6],
            `M${-9.6 + n * 1.6} ${-60 - n * 8}H${9.8 - n * 0.4}V${-51 - n * 8}H${-10 + n * 1.4}Z`,
          )
        ),
        path(PRIDE[(i + 3) % 6], "M-6 -80Q-4 -90 2 -98Q8 -106 11 -103Q13 -98 11 -90L9 -80Z"),
      )
    ),
    at(46, 134, -4, 0.42, narwhal()),
    path("#6aaa92", WATER),
    path(
      "#ffffff",
      "M100 124Q116 114 132 124ZM146 124Q162 114 178 124ZM194 124Q208 114 224 124ZM242 124Q256 114 272 124Z",
      { opacity: 0.7 },
    ),
    [[30, 26, 5], [292, 30, 6], [70, 48, 3], [300, 74, 4]].map(([x, y, r]) => dot(GOLD, x, y, r)),
  ],
  // Arms: a barbell with a ball on each end, balanced on the horn.
  b: () => [
    path("#ffffff", "M0 126H320V150H0Z", { opacity: 0.16 }),
    PRIDE.map((c, i) => box(c, 40, 126 + i * 2.6, 200, 2.7)),
    at(122, 128, -12, 0.62, narwhal()),
    line("#dfe6ea", 6, "M106 42H284"),
    at(106, 42, 0, 1.05, ball(0, 0)),
    at(284, 42, 0, 1.05, ball(0, 0)),
    line("#ffffff", 4, "M176 24L170 14M214 24L220 14M195 20V8", { opacity: 0.8 }),
    line("#ffffff", 4, "M26 82H44M16 98H36M26 114H42", { opacity: 0.5 }),
  ],
  // Everything at once: out of the water and through a hoop.
  c: () => [
    PRIDE.map((c, i) =>
      svg("ellipse", {
        cx: 170,
        cy: 62,
        rx: 44 - i * 2.2,
        ry: 58 - i * 2.8,
        fill: "none",
        stroke: c,
        "stroke-width": 3,
      })
    ),
    at(166, 98, -20, 0.66, narwhal()),
    // The front half of the hoop, over the narwhal.
    PRIDE.map((c, i) => line(c, 3, `M170 ${4 + i * 2.8}A${44 - i * 2.2} ${58 - i * 2.8} 0 0 1 170 ${120 - i * 2.8}`)),
    path("#6aaa92", WATER),
    path("#ffffff", "M58 124Q50 100 38 96Q56 92 70 112Q72 92 84 84Q84 104 88 124Z", { opacity: 0.85 }),
    [[30, 84, 4], [58, 74, 5], [92, 70, 4], [20, 104, 3]].map(([x, y, r]) => dot("#ffffff", x, y, r)),
    [[286, 40, 5], [268, 86, 4], [40, 30, 4], [96, 26, 3]].map(([x, y, r]) => dot(GOLD, x, y, r)),
  ],
  bunny: () => [
    peaks(),
    path(SNOW, "M0 92Q90 84 170 112T320 134V150H0Z"),
    path(SHADE, "M0 118Q100 112 190 132T320 146V150H0Z"),
    tree(34, 88),
    tree(62, 92, 0.8),
    tree(290, 122, 0.9),
    skier(168, 104, 10, 0.62),
  ],
  chair: () => [
    peaks(),
    path(SNOW, "M0 150V128Q120 124 320 74V150Z"),
    tree(18, 128, 0.8),
    tree(270, 82, 0.9),
    line(INK, 3, "M0 62L320 8"),
    line(INK, 5, "M232 104V18M220 24H246"),
    [[60, 52], [166, 34]].map(([x, y]) => [
      line(INK, 3, `M${x} ${y}V${y + 26}`),
      line("#e54a44", 6, `M${x - 26} ${y + 26}V${y + 52}H${x + 30}`),
      line(INK, 3, `M${x - 26} ${y + 26}H${x + 26}`),
    ]),
    at(66, 100, 0, 0.42, narwhal()),
    at(172, 82, 0, 0.42, narwhal()),
  ],
  moguls: () => [
    peaks(),
    path(SNOW, "M0 60L320 150H0Z"),
    [[36, 84, 26], [92, 100, 28], [150, 118, 30], [214, 134, 28], [276, 148, 24]].map(([x, y, r]) => [
      dot(SHADE, x + 4, y + 5, r),
      dot(SNOW, x, y, r),
    ]),
    line("#e54a44", 4, "M20 40Q50 8 84 44T146 58", { "stroke-dasharray": "2 9" }),
    skier(196, 80, 16, 0.6),
  ],
  powder: () => [
    peaks(),
    path(SNOW, "M0 104Q50 84 104 102T214 100T320 90V150H0Z"),
    skier(150, 104, -4, 0.62),
    path(SNOW, "M40 118Q70 86 104 106Q128 84 158 108Q190 90 212 112Q240 98 262 122V150H40Z"),
    path(SHADE, "M0 138Q80 126 160 138T320 134V150H0Z"),
    [[30, 26], [84, 48], [140, 16], [196, 34], [250, 18], [296, 52], [58, 76], [282, 84]].map(([x, y]) =>
      line(
        "#ffffff",
        3,
        `M${x - 7} ${y}H${x + 7}M${x - 4} ${y - 6}L${x + 4} ${y + 6}M${x + 4} ${y - 6}L${x - 4} ${y + 6}`,
      )
    ),
  ],
  diamond: () => [
    peaks(),
    path(SNOW, "M0 0H54L236 150H0Z"),
    path(SHADE, "M0 40L130 150H0Z"),
    skier(150, 78, 39, 0.56),
    path(INK, "M274 22L310 66L274 110L238 66Z", { stroke: "#ffffff", "stroke-width": 5 }),
  ],
  apres: () => [
    peaks(),
    path(SNOW, "M0 112H320V150H0Z"),
    path("#6b3a1e", "M212 64H300V122H212Z"),
    path(SNOW, "M200 70L256 26L312 70L304 78L256 42L208 78Z"),
    box(GOLD, 226, 82, 22, 20, 2),
    box("#3d2010", 266, 84, 20, 38, 2),
    line("#ffffff", 5, "M52 44Q42 32 52 22T52 4M98 36Q88 24 98 14M144 44Q134 32 144 22T144 4", { opacity: 0.7 }),
    at(100, 112, 0, 0.66, narwhal()),
    box("#8a5200", 24, 94, 156, 46, 6),
    line("#6b3a1e", 3, "M50 96V138M76 96V138M102 96V138M128 96V138M154 96V138"),
    box("#5bcefa", 20, 88, 164, 12, 6),
  ],
  dark: () => [
    PRIDE.map((c, i) => path(c, `M160 52L${-20 + i * 64} 150H${34 + i * 64}Z`, { opacity: 0.5 })),
    line("#ffffff", 3, "M160 0V20"),
    dot("#dfe6ea", 160, 56, 38),
    [-24, -12, 0, 12, 24].map((y) =>
      line("#8f979b", 2, `M${160 - Math.sqrt(38 ** 2 - y ** 2)} ${56 + y}H${160 + Math.sqrt(38 ** 2 - y ** 2)}`)
    ),
    [12, 27].map((r) =>
      svg("ellipse", { cx: 160, cy: 56, rx: r, ry: 38, fill: "none", stroke: "#8f979b", "stroke-width": 2 })
    ),
    [[140, 38, "#f5a9b8"], [168, 50, "#5bcefa"], [150, 62, "#f0cb4b"], [178, 68, "#e54a44"], [160, 32, "#5aae6e"]].map((
      [x, y, c],
    ) => box(c, x, y, 11, 10)),
    [[50, 30], [270, 26], [96, 20], [232, 60], [28, 78], [296, 84]].map(([x, y]) =>
      path(
        "#ffffff",
        `M${x} ${y - 10}L${x + 3} ${y - 3}L${x + 10} ${y}L${x + 3} ${y + 3}L${x} ${y + 10}L${x - 3} ${y + 3}L${
          x - 10
        } ${y}L${x - 3} ${y - 3}Z`,
      )
    ),
  ],
  stage: () => [
    path("#f7dc93", "M110 0H210L262 150H58Z", { opacity: 0.35 }),
    box("#2a1548", 0, 124, 320, 26),
    svg("ellipse", { cx: 160, cy: 128, rx: 92, ry: 13, fill: GOLD }),
    at(
      160,
      128,
      0,
      0.72,
      narwhal(),
      PRIDE.map((c, i) => line(c, 5, `M${10 - i * 5} ${-94 + i * 2}Q${-14 - i * 5} -50 ${-34 - i * 5} -10`)),
    ),
    [0, 1].map((side) =>
      at(
        side ? 320 : 0,
        0,
        0,
        1,
        svg(
          "g",
          { transform: side ? "scale(-1 1)" : "" },
          [0, 1, 2, 3].map((i) =>
            path(
              i % 2 ? "#b3202f" : "#d8323f",
              `M${i * 17} 0H${i * 17 + 17}Q${i * 13 + 14} 70 ${i * 6 + 8} 150H${i * 6}Q${i * 13} 70 ${i * 17} 0Z`,
            )
          ),
        ),
      )
    ),
  ],
  counter: () => [
    [26, 50, 74, 98].map((y, i) =>
      line("#ffffff", 6, `M${10 + (i % 2) * 22} ${y}H${92 + (i % 2) * 14}`, { opacity: 0.35 + i * 0.1 })
    ),
    line("#ffffff", 7, "M262 134V34H320"),
    [50, 66, 82, 98, 114].map((y) => line("#ffffff", 2, `M262 ${y}H320`, { opacity: 0.5 })),
    [278, 294, 310].map((x) => line("#ffffff", 2, `M${x} 34V134`, { opacity: 0.5 })),
    ball(236, 58),
    at(142, 128, -8, 0.72, narwhal()),
    path("#5bcefa", WATER),
  ],
  tea: () => [
    [62, 52, 42, 32, 22, 12].map((r, i) => dot(PRIDE[i], 236, 96, r)),
    box("#f5a9b8", 0, 96, 320, 54),
    line("#ffffff", 5, "M84 34Q74 24 84 14M110 34Q100 24 110 14M136 34Q126 24 136 14", { opacity: 0.8 }),
    path("#ffffff", "M52 46H168Q166 104 134 116H86Q54 104 52 46Z"),
    line("#ffffff", 9, "M166 58Q198 58 190 80Q184 96 156 92"),
    svg("ellipse", { cx: 110, cy: 47, rx: 56, ry: 8, fill: "#8a5200" }),
    svg("ellipse", { cx: 110, cy: 124, rx: 76, ry: 9, fill: "#ffffff" }),
    line("#8f979b", 2, "M80 50V78"),
    PRIDE.map((c, i) => box(c, 68, 76 + i * 4, 24, 4)),
  ],
  eggs: () => [
    path("#ffffff", "M44 88Q36 46 84 42Q104 14 146 34Q194 30 200 74Q214 116 164 124Q132 146 98 126Q50 128 44 88Z"),
    dot("#f2a922", 122, 82, 30),
    svg("ellipse", { cx: 112, cy: 72, rx: 9, ry: 6, fill: "#ffe39a" }),
    at(
      252,
      72,
      24,
      1,
      line("#dfe6ea", 4, "M0 -8Q-26 30 0 62Q26 30 0 -8M0 -8Q-12 30 0 62Q12 30 0 -8M0 -8V62"),
      PRIDE.map((c, i) => box(c, -6, -58 + i * 8.4, 12, 8.6)),
    ),
  ],
  // The ball never gets past the horn.
  goalie: () => [
    path(GOLD, "M126 0H194L286 150H34Z", { opacity: 0.3 }),
    [84, 110, 136, 162, 188, 214, 240].map((x) => line("#ffffff", 1.5, `M${x} 26V124`, { opacity: 0.45 })),
    [44, 62, 80, 98, 116].map((y) => line("#ffffff", 1.5, `M58 ${y}H262`, { opacity: 0.45 })),
    line("#ffffff", 8, "M58 130V24M262 130V24"),
    PRIDE.map((c, i) => box(c, 54 + i * 35.4, 16, 35.4, 9)),
    at(142, 132, 0, 0.74, narwhal()),
    ball(236, 58),
    path("#5bcefa", WATER),
  ],
  cold: (clip = "home-pop" + ++pops) => [
    [[40, 34], [92, 104], [246, 30], [286, 98], [62, 72], [264, 66]].map(([x, y]) =>
      line(
        "#ffffff",
        3,
        `M${x - 11} ${y}H${x + 11}M${x - 6} ${y - 10}L${x + 6} ${y + 10}M${x + 6} ${y - 10}L${x - 6} ${y + 10}`,
        { opacity: 0.6 },
      )
    ),
    at(
      160,
      72,
      12,
      1,
      box("#d9a86c", -7, 46, 14, 34, 7),
      svg("clipPath", { id: clip }, svg("rect", { x: -34, y: -62, width: 68, height: 116, rx: 34 })),
      svg("g", { "clip-path": `url(#${clip})` }, PRIDE.map((c, i) => box(c, -34, -62 + i * 19.4, 68, 20))),
      line("#ffffff", 6, "M-18 -28V12", { opacity: 0.6 }),
    ),
  ],
  // Reaching for a pen it dropped on purpose.
  snap: () => [
    dot("#f5a9b8", 150, 84, 74),
    svg("ellipse", { cx: 160, cy: 139, rx: 120, ry: 8, fill: INK, opacity: 0.2 }),
    PRIDE.map((c, i) =>
      line(c, 5, `M${30 + i * 5} ${84 + i * 2}A${108 - i * 5} ${76 - i * 5} 0 0 1 ${132 - i} ${8 + i * 5}`)
    ),
    at(150, 108, 34, 0.7, narwhal()),
    at(
      276,
      124,
      -24,
      1,
      line("#f5a9b8", 7, "M-24 0H18"),
      path(GOLD, "M20 -4L31 0L20 4Z"),
      [[-31, 0, 9], [-27, -8, 6], [-27, 8, 6], [-37, -5, 5], [-37, 5, 5]].map(([x, y, r]) => dot("#ffffff", x, y, r)),
    ),
    [-46, 0, 46].map((turn) => at(276, 74, turn, 1, line("#ffffff", 5, "M0 -10V-26"))),
  ],
  // A washing machine, on the setting for sea mammals.
  spin: () => [
    Array.from({ length: 5 }, (_, i) => box("#ffffff", i * 70 - 14, 0, 3, 122, 0)).map((
      b,
    ) => (b.setAttribute("opacity", "0.16"), b)),
    box(INK, 0, 136, 320, 14),
    box("#ffffff", 84, 6, 152, 134, 10),
    box("#d5e3ee", 84, 6, 152, 22, 10),
    PRIDE.map((c, i) => dot(c, 98 + i * 11, 17, 4)),
    dot("#8f979b", 216, 17, 7),
    dot("#8f979b", 160, 84, 51),
    dot("#1b3f86", 160, 84, 43),
    path("#5bcefa", "M118 92Q132 80 146 92T174 92T202 90A43 43 0 0 1 118 92Z"),
    at(162, 100, -28, 0.27, narwhal()),
    [[134, 58, 24, 1], [184, 106, -60, 4]].map(([x, y, turn, c]) =>
      at(x, y, turn, 1, path(PRIDE[c], "M-5 -10H6V4L17 9Q21 13 16 17H4Q-5 14 -5 4Z"), box("#ffffff", -6, -13, 13, 5, 2))
    ),
    [[138, 98, 4], [150, 110, 3], [188, 78, 4], [178, 60, 3]].map(([x, y, r]) =>
      svg("circle", { cx: x, cy: y, r, fill: "none", stroke: "#ffffff", "stroke-width": 2 })
    ),
    line("#ffffff", 4, "M128 62Q138 48 154 46", { opacity: 0.8 }),
    [[40, 116, 14], [58, 104, 10], [30, 96, 8], [276, 118, 13], [292, 102, 9], [268, 98, 7]].map(([x, y, r]) =>
      svg("circle", { cx: x, cy: y, r, fill: "#ffffff", opacity: 0.55 })
    ),
  ],
  cannon: () => [
    [[196, 62, 30], [226, 44, 24], [250, 70, 20], [216, 80, 18]].map(([x, y, r]) => dot("#ffffff", x, y, r)).map((
      c,
    ) => (c.setAttribute("opacity", "0.5"), c)),
    line("#ffffff", 4, "M214 66Q244 30 276 26", { "stroke-dasharray": "2 10" }),
    ball(290, 34),
    box(INK, 0, 138, 320, 12),
    at(
      150,
      96,
      -30,
      1,
      path(INK, "M-50 -24Q-66 0 -50 24L64 18V-18Z"),
      PRIDE.map((c, i) => box(c, -34 + i * 14, -22 + i * 0.7, 14.4, 44 - i * 1.4)),
      box(GOLD, 56, -23, 12, 46, 4),
      line(GOLD, 4, "M-60 0Q-74 -4 -76 -18"),
      dot("#ffffff", -76, -20, 4),
    ),
    dot("#6b3a1e", 138, 112, 27),
    dot(GOLD, 138, 112, 20),
    dot("#6b3a1e", 138, 112, 7),
    [0, 45, 90, 135].map((turn) => at(138, 112, turn, 1, line("#6b3a1e", 4, "M0 -22V22"))),
    at(60, 138, 0, 0.42, narwhal()),
  ],
  // A towel in the pride colors, twisted until it drips.
  wring: () => [
    Array.from(
      { length: 4 },
      (_, r) => Array.from({ length: 9 }, (_, c) => box("#ffffff", c * 38 - (r % 2) * 19, 108 + r * 13, 35, 10, 2)),
    ).flat().map((tile) => (tile.setAttribute("opacity", "0.16"), tile)),
    path("#2f7fb8", "M96 136Q160 122 226 136Q160 150 96 136Z", { opacity: 0.75 }),
    path("#ffffff", "M22 30Q14 52 24 78L58 66Q66 54 58 42Z"),
    path("#ffffff", "M292 30Q300 52 290 78L254 67Q246 54 254 41Z"),
    Array.from(
      { length: 12 },
      (_, i) =>
        path(
          PRIDE[i % 6],
          `M${54 + i * 17} ${40 + (i % 2)}Q${66 + i * 17} 36 ${74 + i * 17} 42L${64 + i * 17} 68Q${52 + i * 17} 72 ${
            46 + i * 17
          } 66Z`,
        ),
    ),
    [[112, 84, 1], [160, 80, 1.3], [160, 108, 0.9], [206, 86, 1], [136, 104, 0.7], [186, 106, 0.7]].map(([x, y, s]) =>
      at(x, y, 0, s, path("#5bcefa", "M0 -11Q9 2 6 7Q0 14 -6 7Q-9 2 0 -11Z"))
    ),
  ],
  // The narwhal, a good deal longer than usual.
  loose: () => [
    PRIDE.map((c, i) => box(c, 14, 112 + i * 4, 292, 4.4)),
    svg("g", { transform: "translate(158 116) scale(1.14 0.66)" }, narwhal()),
    [[40, 26], [286, 24], [250, 44]].map(([x, y]) =>
      line("#ffffff", 4, `M${x - 12} ${y}Q${x - 6} ${y - 8} ${x} ${y}T${x + 12} ${y}`, { opacity: 0.6 })
    ),
  ],
  season: () => [
    dot(GOLD, 248, 58, 30),
    Array.from({ length: 10 }, (_, i) => at(248, 58, i * 36, 1, line(GOLD, 5, "M0 -38V-48"))),
    path("#2f7fb8", "M0 104Q40 94 80 104T160 104T240 104T320 104V150H0Z"),
    path("#f7dc93", "M0 128Q120 112 320 130V150H0Z"),
    // Packed for its holidays.
    line("#6b3a1e", 7, "M84 46V32Q84 26 90 26H122Q128 26 128 32V46"),
    box("#c0362c", 42, 44, 128, 86, 12),
    PRIDE.map((c, i) => box(c, 66 + i * 4, 44, 4.2, 86)),
    PRIDE.map((c, i) => box(c, 122 + i * 4, 44, 4.2, 86)),
    dot("#ffffff", 106, 88, 14),
    at(106, 94, 0, 0.1, narwhal()),
  ],
  hips: () => [
    [[34, 34], [288, 30], [272, 108], [44, 104]].map(([x, y]) =>
      path(
        "#ffffff",
        `M${x} ${y - 9}L${x + 3} ${y - 3}L${x + 9} ${y}L${x + 3} ${y + 3}L${x} ${y + 9}L${x - 3} ${y + 3}L${
          x - 9
        } ${y}L${x - 3} ${y - 3}Z`,
      )
    ),
    svg("ellipse", { cx: 160, cy: 136, rx: 96, ry: 9, fill: INK, opacity: 0.2 }),
    // Three hula hoops, behind and then in front.
    [0, 1, 2].map((i) =>
      line(PRIDE[i * 2], 7, `M${66 - i * 8} ${66 + i * 20}A${94 + i * 8} 20 0 0 1 ${254 + i * 8} ${66 + i * 20}`)
    ),
    at(160, 130, -5, 0.84, narwhal()),
    [0, 1, 2].map((i) =>
      line(PRIDE[i * 2 + 1], 7, `M${66 - i * 8} ${66 + i * 20}A${94 + i * 8} 20 0 0 0 ${254 + i * 8} ${66 + i * 20}`)
    ),
  ],
  // All the way down, and in no hurry.
  deep: () => [
    [["#5bcefa", 0], ["#3f9fd6", 34], ["#2f7fb8", 66], ["#235f98", 100]].map(([c, y]) => box(c, 0, Number(y), 320, 60)),
    [[40, 26], [150, 34], [250, 22]].map(([x, w]) =>
      path("#ffffff", `M${x} 0H${x + w}L${x + w - 26} 132H${x - 54}Z`, { opacity: 0.14 })
    ),
    Array.from({ length: 16 }, (_, i) => box(PRIDE[i % 6], i * 20 + 2, 8, 16, 8, 4)),
    box("#173f68", 0, 132, 320, 18),
    svg("ellipse", { cx: 156, cy: 134, rx: 92, ry: 7, fill: INK, opacity: 0.25 }),
    at(156, 132, 0, 0.74, narwhal()),
    [[222, 60, 6], [232, 44, 4], [218, 34, 5], [230, 22, 3], [60, 100, 4], [66, 84, 3]].map(([x, y, r]) =>
      svg("circle", { cx: x, cy: y, r, fill: "none", stroke: "#ffffff", "stroke-width": 2.5 })
    ),
    [[290, 1], [272, 0.7]].map(([x, s]) =>
      at(x, 134, 0, s, line("#5aae6e", 6, "M0 0Q-10 -14 0 -28T0 -56"), line("#5aae6e", 6, "M12 0Q4 -10 12 -20T12 -40"))
    ),
  ],
  lights: () => [
    path(GOLD, "M66 12A30 30 0 1 0 92 58A24 24 0 0 1 66 12Z"),
    [[22, 24], [112, 34], [150, 14], [196, 40], [300, 24], [20, 92], [286, 60]].map(([x, y], i) =>
      dot("#ffffff", x, y, i % 2 ? 2 : 3)
    ),
    box("#6b3a1e", 290, 56, 12, 86, 5),
    box("#ffffff", 24, 112, 270, 20, 8),
    box("#ffffff", 214, 94, 72, 24, 12),
    at(152, 122, 0, 0.7, narwhal()),
    // Under a pride blanket.
    PRIDE.map((c, i) =>
      path(
        c,
        `M${76 + i * 1.5} ${98 + i * 6}Q${150} ${84 + i * 6} ${196 - i} ${92 + i * 6}L${198 - i} ${99 + i * 6}Q${150} ${
          91 + i * 6
        } ${76 + i * 1.5} ${105 + i * 6}Z`,
      )
    ),
    box("#6b3a1e", 24, 130, 278, 10, 4),
    [[232, 62, 15], [250, 44, 11], [264, 30, 8]].map(([x, y, s]) =>
      line("#ffffff", 3.5, `M${x} ${y - s}H${x + s}L${x} ${y}H${x + s}`)
    ),
  ],
};
const picture = (kids, height, attrs) =>
  svg("svg", { viewBox: `0 0 320 ${height}`, class: "home-pic", ...attrs }, ...kids.flat(9));
/** @param {string} id a class, a day or "pool" */
export const poster = (id) =>
  picture(SCENES[id](), 150, { "aria-hidden": "true", preserveAspectRatio: "xMidYMid slice" });

// Where each ski class is on the map, from the bottom lift to the summit and back down to the lodge.
const STOPS = [
  ["bunny", 48, 168],
  ["chair", 118, 150],
  ["powder", 100, 114],
  ["moguls", 150, 92],
  ["diamond", 176, 38],
  ["apres", 268, 166],
];
// Where the narwhal waits for each one, and which way it leans. Once they're all done it's heading for the hot tub.
/** @type {Record<string, [number, number, number]>} */
const WAITS = {
  bunny: [48, 152, 0],
  chair: [156, 134, 0],
  powder: [94, 98, 0],
  moguls: [172, 74, 0],
  diamond: [134, 50, -46],
  apres: [226, 184, 0],
  home: [226, 184, 0],
};
/** The mountain with the ski classes on it. A class that's done flies a pride flag, and the narwhal waits at the next one.
 * @param {{ id: string, run?: string }[]} classes @param {Set<string>} done @param {string} label */
export function trailMap(classes, done, label) {
  const next = STOPS.find(([id]) => !done.has(String(id)))?.[0] || "home";
  const mark = {
    green: (x, y) => dot("#2f7d1f", x, y, 9),
    blue: (x, y) => box("#1c6fb8", x - 8, y - 8, 16, 16),
    black: (x, y) => path(INK, `M${x} ${y - 12}L${x + 11} ${y}L${x} ${y + 12}L${x - 11} ${y}Z`),
    lodge: (x, y) => path("#6b3a1e", `M${x - 14} ${y + 10}V${y - 4}L${x} ${y - 16}L${x + 14} ${y - 4}V${y + 10}Z`),
  };
  return picture(
    [
      path("#ffffff", "M0 200V120L40 78L92 122L250 60L320 130V200Z", { opacity: 0.35 }),
      path(SNOW, "M0 200V182Q60 150 96 98L150 40Q176 6 198 42L236 104Q262 146 320 168V200Z"),
      path(SHADE, "M176 24Q188 26 198 42L236 104Q262 146 320 168V200H236Q220 130 176 24Z"),
      [[22, 186, 0.8], [208, 120, 0.7], [226, 146, 0.9], [110, 188, 0.7], [180, 170, 0.8]].map((
        [x, y, s],
      ) => tree(x, y, s)),
      line("#4c6358", 3, "M48 168Q84 172 118 150T100 114T150 92T176 36", { "stroke-dasharray": "1 7" }),
      line("#4c6358", 3, "M176 36Q210 70 204 100T268 166", { "stroke-dasharray": "1 7" }),
      STOPS.map(([id, x, y]) => {
        const run = classes.find((c) => c.id === id)?.run || "green";
        return [
          mark[run](x, y),
          done.has(String(id))
            ? [
              line(INK, 2.5, `M${x} ${Number(y) - 8}V${Number(y) - 34}`),
              PRIDE.map((c, i) => box(c, Number(x) + 1, Number(y) - 34 + i * 3, 24, 3)),
            ]
            : null,
        ];
      }),
      skier(...WAITS[next], 0.26),
    ],
    200,
    { role: "img", "aria-label": label },
  );
}
