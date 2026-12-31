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
/** One for each class, and two more for the card on Training: a practice, and a workout from the 12 weeks.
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
  program: () => [
    path("#ffffff", "M0 118H320V150H0Z", { opacity: 0.18 }),
    box("#dff1f7", 28, 18, 84, 62, 4),
    path("#ffffff", "M36 66Q52 52 70 60T104 54V74H36Z"),
    line("#c0362c", 4, "M50 74V34M90 74V34M36 58H104M36 48Q44 52 50 36Q70 62 90 36Q96 52 104 48"),
    PRIDE.map((c, i) => box(c, 70, 118 + i * 3.4, 220, 3.5)),
    at(176, 118, 0, 0.72, narwhal()),
    line("#d9dfe3", 6, "M262 108H300"),
    [[258, 0], [298, 0]].map(([x]) => box(INK, x - 5, 92, 11, 32, 4)),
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
};
const picture = (kids, height, attrs) =>
  svg("svg", { viewBox: `0 0 320 ${height}`, class: "home-pic", ...attrs }, ...kids.flat(9));
/** @param {string} id a class, "pool" or "program" */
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
