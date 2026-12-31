// @ts-check
// The drawn picture beside a player's name: a swimmer or a sea creature in a water polo cap. They keep it if they add a
// photo. A look is six letters and digits, one for each part below. Someone who hasn't picked one gets theirs from
// their account ID, which is random, so it says nothing about them and stays the same everywhere. Swimmers get a playful
// skin color; real skin tones are only ever chosen. No hair or other features that read as a gender.
import { S, sessionRevision } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h, pacificDate } from "./view-helpers.js?v=__BUILD__";

const KINDS = [
  ...["swimmer", "octopus", "sea lion", "puffer", "axolotl", "crab"],
  ...["otter", "pelican", "shark", "ray", "jellyfish", "star"],
];
const FUN = ["#8fd0b8", "#f6a58f", "#b7a4e3", "#8fbfe8", "#f3cf73", "#f2a7c3"];
const TONES = ["#f8dcc4", "#e8b98f", "#c98e62", "#a56b45", "#8d5a3b", "#643f2c"];
const SKINS = [...FUN, ...TONES];
const WATER = ["#cfe6f2", "#f3d9c9", "#d8ecdf", "#dcd6ee", "#fbe3c0", "#f7d3dc"];
// James picked these eight.
const CAPS = ["#a5d334", "#1d8a8a", "#7a4a2b", "#2464b4", "#1d1d1b", "#ffffff", "rainbow", "#ee7623"];
const FACES = ["smile", "grin", "wink", "goggles", "happy", "wow"];
// What's behind them, all around San Francisco. The first is a plain color.
const PLACES = ["plain", "bridge", "fog", "sutro", "ladies", "cable car", "downtown", "castro", "alcatraz"];
const PARTS = [KINDS, SKINS, WATER, CAPS, FACES, PLACES];
const RAINBOW = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
const INK = "#161616";
const at = (n) => n.toString(36);

/** A look to shuffle to. It keeps a real skin tone someone chose. @param {string} [now] */
export function shuffled(now = "") {
  const next = lookFor(String(Math.random()));
  return parseInt(now[1], 36) >= FUN.length ? next[0] + now[1] + next.slice(2) : next;
}

/** @param {string} id */
export function lookFor(id) {
  let n = 2166136261;
  for (const c of String(id)) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  const pick = (size) => {
    n = Math.imul(n ^ (n >>> 15), 2246822519) >>> 0;
    return at((n >>> 8) % size);
  };
  // A third are swimmers. Never a real skin tone: that's for the player to choose.
  const kind = pick(3) === "0" ? "0" : at(1 + parseInt(pick(KINDS.length - 1), 36));
  return kind + [FUN, WATER, CAPS, FACES, PLACES].map((list) => pick(list.length)).join("");
}

const e = (x, y, rx, ry, fill, rest = "") =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${rest}/>`;
const line = (d, rest = "") =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width=".9" stroke-linecap="round" ${rest}/>`;
const thick = (d, color, width) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;

const shape = (d, fill, rest = "") => `<path d="${d}" fill="${fill}" ${rest}/>`;
const dots = (list, r = 1.3) => list.map(([x, y]) => e(x, y, r, r * .7, "#2224")).join("");
/* ---------- dressing up ---------- */
// Beside a name, avatars wear ski goggles the week of the team's ski trip, a rainbow cap in June, and a party hat in
// that player's birthday week, unless they turned it off (player_pictures says whose week it is). The picture they
// pick on Account is as it was.
const SKI = ["2027-03-05", "2027-03-14"]; // the trip (TEAM_TRIP in home-classes.js) and the six days before it
const SOLEMN = /^(11-(1[4-9]|20|2[5-9]|30)|12-01)$/; // the weeks of Remembrance and World AIDS Day (seasonal.js)
/** @type {{ goggles?: boolean, pride?: boolean, hat?: boolean, afloat?: boolean }} */
let wearing = {};
/** @param {string} id */
function outfit(id) {
  const day = pacificDate(S.now);
  return {
    goggles: day >= SKI[0] && day <= SKI[1],
    pride: day.slice(5, 7) === "06",
    hat: !!pictureOf(id)?.hat && !SOLEMN.test(day.slice(5)),
  };
}
const lens = (x, y, w) =>
  `<rect x="${x - w}" y="${y - 3.9}" width="${
    2 * w
  }" height="7.8" rx="3.6" fill="#f28a37" stroke="${INK}" stroke-width=".9"/>` +
  thick(`M${x - w + 2.6} ${y + 1.2}l2.6-3.4`, "#ffe3a8", 1.5);
const strap = (from, to, y) => thick(`M${from} ${y}H${to}`, "#d62839", 2.2);
// A cone on top of the cap, its tip kept inside the picture.
function partyHat(x, top) {
  if (!wearing.hat) return "";
  const tip = Math.max(2, top - 9), foot = tip + 11;
  return shape(`M${x} ${tip}L${x + 5} ${foot}q-5 2-10 0z`, "#8d61bd", EDGE) +
    thick(`M${x - 1.8} ${tip + 4.6}l3.8 1.4M${x - 3.2} ${tip + 7.8}l7 2.2`, "#f0cb4b", 1.2) +
    e(x, tip, 1.8, 1.8, "#f0cb4b");
}

// One eye, or a pair with a bridge between goggles.
function eye(face, x, y, winks = false) {
  if (wearing.goggles) return strap(x - 9, x, y) + lens(x, y, 4.6);
  if (face === "happy" || (face === "wink" && winks)) return line(`M${x - 1.5} ${y + .5}q1.5-1.8 3 0`);
  if (face !== "goggles") return e(x, y, .95, 1.15, INK);
  return e(x, y, 2.9, 2.3, "#bfe3f5", `stroke="${INK}" stroke-width=".8"`) + e(x, y, .8, 1, INK);
}
const eyes = (face, x1, x2, y) =>
  wearing.goggles
    ? strap(x1 - 7, x2 + 7, y) + lens((x1 + x2) / 2, y, (x2 - x1) / 2 + 4)
    : (face === "goggles"
      ? line(`M${x1 + 2.9} ${y}H${x2 - 2.9}M${x1 - 5.5} ${y - .7}l2.7 .5M${x2 + 5.5} ${y - .7}l-2.7 .5`)
      : "") +
      eye(face, x1, y) + eye(face, x2, y, true);
const MOUTHS = {
  smile: line("M20 30.2q4 4.2 8 0"),
  grin: shape("M19.8 29.8h8.4q-.6 4.6-4.2 4.6t-4.2-4.6z", "#7d2230") + shape("M20.2 29.8h7.6v1.2h-7.6z", "#fff"),
  wow: e(24, 31.5, 1.5, 1.9, "#7d2230"),
};
/** A mouth, its middle at x and y. */
const mouth = (face, x, y) => `<g transform="translate(${x - 24} ${y - 30.2})">${MOUTHS[face] || MOUTHS.smile}</g>`;
const cheeks = (x, y, apart) => e(x - apart, y, 1.8, 1.1, "#e2587c66") + e(x + apart, y, 1.8, 1.1, "#e2587c66");
const pale = (list) => list.map(([x, y, r = .8]) => e(x, y, r, r, "#fff8")).join("");
const ball = (x, y, r) =>
  e(x, y, r, r, "#f3cf4b") +
  thick(`M${x - r * .88} ${y - r * .4}q${r * .88} ${r * .65} ${r * 1.76} 0M${x} ${y - r}v${2 * r}`, "#c99a1c", .6);

// A cap is one shape with an ear guard on each side, or one guard when the head is drawn from the side. A white cap
// needs an edge to show on a pale face.
const paint = (cap) => cap === "rainbow" ? "url(#r)" : cap;
const edge = (cap) => cap === "#ffffff" ? 'stroke="#2223" stroke-width=".4"' : "";
const capFront = (cap, x, y, w, tall) => {
  const [left, right] = cap === "rainbow" ? [RAINBOW[0], RAINBOW[5]] : [cap, cap];
  return shape(`M${x - w} ${y}a${w} ${tall} 0 0 1 ${2 * w} 0q${-w}-3 ${-2 * w} 0z`, paint(cap), edge(cap)) +
    e(x - w + .5, y + 1.5, 2.2, 3.5, left, edge(cap)) + e(x + w - .5, y + 1.5, 2.2, 3.5, right, edge(cap)) +
    partyHat(x, y - tall);
};
const capSide = (cap, x, y, w, tall, turn) =>
  `<g transform="rotate(${turn} ${x} ${y})">` +
  shape(`M${x - w} ${y + 1}a${w} ${tall} 0 0 1 ${2 * w}-1q${-w} 2 ${-2 * w} 1z`, paint(cap), edge(cap)) +
  e(x - 1.5, y + 1.6, 2.6, 3.4, cap === "rainbow" ? RAINBOW[4] : cap, 'stroke="#0003" stroke-width=".5"') +
  partyHat(x, y - tall) + `</g>`;

const GILL = "#e2587c";
const gill = (x, y, turn, long, flip = 1) =>
  `<g transform="translate(${x} ${y}) scale(${flip} 1) rotate(${turn})">` +
  thick(`M0 0q${long / 2}-1.5 ${long} 0`, GILL, 1.7) +
  [2, 3.7, 5.4, 7.1].map((i) => thick(`M${i}-.6l1.3-2.3M${i}-.4l1.3 2.3`, GILL, .9)).join("") + `</g>`;

const EDGE = 'stroke="#0004" stroke-width=".6"';
const claw = (x, flip, c) =>
  `<path d="M-3.5 5Q-7-2-1.5-7q-.5 4 1.5 6 1.5-3 4.5-4.5Q6 1 3 5z" fill="${c}" transform="translate(${x} 17) scale(${flip} 1.15)"/>`;
// James picked each of these from four versions.
const DRAW = {
  swimmer: (c, cap, face) =>
    e(24, 47, 15, 11, c) + shape("M20 32h8v8h-8z", c) + e(24, 25, 10.6, 12.3, c) + mouth(face, 24, 30.2) +
    capFront(cap, 24, 22.5, 11.2, 13.3) + eyes(face, 20, 28, 25),
  octopus: (c, cap, face) =>
    thick("M16 33Q12 44 5 40 1 36 5 33.5 8 33 8 36M32 33q4 11 11 7 4-4 0-6.5-3-.5-3 2.5", c, 4) +
    thick("M19 35q-1 9-7 10M29 35q1 9 7 10M24 35v12", c, 4.6) +
    pale([[12, 40], [8.5, 41], [36, 40], [39.5, 41], [17.5, 41], [30.5, 41], [24, 40], [24, 43.5]]) +
    e(24, 24.5, 12.5, 12.5, c) + mouth(face, 24, 30) + cheeks(24, 29, 8.2) + capFront(cap, 24, 22, 12.4, 13.5) +
    eyes(face, 19.5, 28.5, 25),
  "sea lion": (c, cap, face) =>
    shape("M3 48Q3 37 9 30 12 25 11.5 17H29Q30 25 33 31 37 39 36 48z", c) +
    shape("M23 36q9 4 14 12H25q-4-5-2-12z", c, EDGE) + e(20.5, 17.5, 10, 9.5, c) +
    `<g transform="translate(31 18) rotate(-12)">` +
    shape("M-4-6.5Q3-6.3 7-5.2 11-4.5 11-.8 11 3.5 6 4.5 0 6-5 6.5z", c) + e(6.5, .4, 4.3, 3.7, "#fff9") +
    e(9.6, -3.6, 2, 1.6, INK) + line("M10 .3q-2.5 2.6-7 1.8") + `</g>` +
    thick("M36.5 20l1.5 5M34.5 20.3v5M38.3 19.5l3.2 4", "#2228", .5) + eye(face, 28.5, 16, true) +
    capSide(cap, 19, 14.5, 9.6, 9.8, -8) + shape("M14.5 20q-3.3 1.2-3.6 4.2 3.4.2 5-2.6z", c, EDGE),
  puffer: (c, cap, face) =>
    shape("M8 27Q0 20 1 29q0 8 8 4zM40 27q8-7 7 2 0 8-8 4z", c) +
    [...Array(18)].map((_, i) => `<path d="M22.4 12L24 7.8 25.6 12z" fill="${c}" transform="rotate(${i * 20} 24 27)"/>`)
      .join("") +
    e(24, 27, 17, 16.5, c) + shape("M8 31q16 6 32 0-3 12.5-16 12.5T8 31z", "#fffb") + cheeks(24, 29.5, 10) +
    mouth(face, 24, 29.5) + capFront(cap, 24, 22.5, 13, 12.5) + eyes(face, 18, 30, 26),
  crab: (c, cap, face) =>
    thick("M10 35L3 32M10 38l-7 2M13 41l-5 4M38 35l7-3M38 38l7 2M35 41l5 4", c, 2.4) +
    thick("M10 32Q4 28 6 22M38 32q6-4 4-10", c, 3.2) + claw(6.5, 1.15, c) + claw(41.5, -1.15, c) +
    shape("M6 33q2-10 18-10t18 10q-4 11-18 11T6 33zM8 33l-3-2.5 4-1zM40 33l3-2.5-4-1z", c) +
    shape("M13 39q11 4 22 0-4 4.5-11 4.5T13 39z", "#fff7") + mouth(face, 24, 34) + cheeks(24, 33.5, 9) +
    capFront(cap, 24, 27.5, 10.5, 13.5) + eyes(face, 19.4, 28.6, 30),
  // Floating on its back.
  otter: (c, cap, face) =>
    (wearing.afloat ? "" : shape("M0 30q4-2.5 8 0t8 0 8 0 8 0 8 0 8 0v18H0z", "#6aaa92")) +
    shape("M14 32Q28 26 40 32q3 3 0 6-13 6-26 0z", c) + shape("M18 32.5q10-3.5 19 0 1 2-1 3-9 2-18 0z", "#fff9") +
    e(43, 30, 2.2, 4.2, c, 'transform="rotate(20 43 30)"') +
    e(39.5, 28.5, 2.2, 4, c, 'transform="rotate(5 39.5 28.5)"') + ball(29, 25, 5.5) +
    thick("M22 31q2-4 3-4M36 31.5q-2-4-3-4", c, 3) + e(13, 27, 9.5, 9.5, c) + e(13, 30.5, 5.8, 4.2, "#fff9") +
    e(13, 28.6, 1.9, 1.3, INK) + line("M10.8 31.5q1.1 1.2 2.2 0 1.1 1.2 2.2 0") +
    capFront(cap, 13, 24, 9.6, 11) + eyes(face, 9.3, 16.7, 26) +
    thick("M0 40q4-2 8 0t8 0 8 0 8 0 8 0 8 0", "#fff5", 1),
  ray: (c, cap, face) =>
    thick("M24 38Q25 45 35 45", c, 1.6) +
    shape("M24 15Q32 18 38 14 43 10 47 9 47 26 36 34 29 40 24 40T12 34Q1 26 1 9q4 1 9 5 6 4 14 1z", c) +
    shape("M15 33.5q9 5 18 0-3 6-9 6t-9-6z", "#fff9") + mouth(face, 24, 29.8) + cheeks(24, 29.5, 8.5) +
    capFront(cap, 24, 22.5, 10.8, 12.8) + eyes(face, 19, 29, 26),
  jellyfish: (c, cap, face) =>
    thick("M12 32q-4 5 0 8t-2 8M36 32q4 5 0 8t2 8", c, 1.5) +
    thick("M19 32q-3 4 0 7t0 8M24 32q3 4 0 8t0 7M29 32q3 4 0 7t0 8", c, 3.2) +
    shape("M5 32Q5 11 24 11t19 21q-3 4-6.3 0-3 4-6.4 0-3 4-6.3 0-3 4-6.3 0-3.4 4-6.4 0Q8 36 5 32z", c) +
    thick("M9 27q.5-5 3-8.5", "#fff9", 1.4) + mouth(face, 24, 28) + cheeks(24, 27.5, 9) +
    capFront(cap, 24, 17.5, 9, 10.5) + eyes(face, 19, 29, 24),
  // The cap sits on its top arm.
  star: (c, cap, face) =>
    shape(
      "M24 7L30.2 18.5 43 20.8 34 30.2 35.8 43.2 24 37.5 12.2 43.2 14 30.2 5 20.8 17.8 18.5z",
      c,
      `stroke="${c}" stroke-width="6" stroke-linejoin="round"`,
    ) +
    pale([[8, 21.5, 1], [12, 23], [40, 21.5, 1], [36, 23], [14, 41, 1], [34, 41, 1], [17, 37], [31, 37]]) +
    mouth(face, 24, 28.8) + cheeks(24, 28, 7.5) + capFront(cap, 24, 17, 7.3, 13) + eyes(face, 20, 28, 24.5),
  axolotl: (c, cap, face) =>
    shape("M29 47q12 2 15-13 3 4 1 10-2 5-7 5z", c) + thick("M31 46.5q9-1 12.5-10", GILL + "88", 1.2) +
    [1, -1].map((side) =>
      gill(24 + side * 11, 20, -40, 8, side) + gill(24 + side * 12.5, 24, -5, 8.5, side) +
      gill(24 + side * 11, 28, 30, 8, side)
    ).join("") +
    e(24, 42, 9, 9, c) + e(24, 43, 5.5, 6.5, "#fff6") + thick("M16.5 38l-5 3M31.5 38l5 3", c, 3) +
    e(24, 24.5, 13.5, 9.8, c) + e(14.8, 27, 2, 1.2, GILL + "77") + e(33.2, 27, 2, 1.2, GILL + "77") +
    `<g transform="translate(0 -3.2)">${MOUTHS[face] || MOUTHS.smile}</g>` + eyes(face, 17, 31, 23.7) +
    capFront(cap, 24, 19.5, 10.5, 11),
  // With the ball in its pouch.
  pelican: (c, cap, face) =>
    e(17, 47, 15, 12, c) + thick("M15 40q-2-8 1-16", c, 9) + e(18, 18, 8.5, 8, c) +
    shape("M24 22l20 .5q1 14-9 14.5-11 0-11-15z", "#f9cf86") + e(34, 29.5, 5.6, 5.6, "#f3cf4b") +
    thick("M29 27.5q5 3.5 10 0M34 24v11", "#c99a1c", .6) +
    shape("M24 17.5L45 21.3q1 1.2-.6 1.5L24 23.5z", "#f2a03d") + eye(face, 21.5, 18.8, true) +
    capSide(cap, 17.5, 15, 8.6, 9.5, -6),
  shark: (c, cap, face) =>
    shape("M10 29Q8 18 2 15q11-1 16 7zM7 48Q6 28 17 20q8-5.5 17-3 8 2.5 13 8-5 1.5-9 2l-9 3q-4 4-3 18z", c) +
    shape("M46.5 25.3q-7 2.5-17 4.5-5 4-4 18.2H17q-1-15 7-19.5 9-4 22.5-3.2z", "#fffb") +
    shape("M30 28.5l11-2.2q-3 5-9.5 5.2z", "#7d2230") +
    shape("M31.5 28.2l1 1.9 1.3-2.4 1 1.9 1.3-2.4 1 1.8 1.3-2.3z", "#fff") + shape("M16 37q-8 2-11 9 9 1 14-4z", c) +
    dots([[13, 31], [17, 27], [11, 37], [15, 33.5]]) +
    thick("M22.5 30q1.5 1.5 1 3.5M20.5 32q1.5 1.5 1 3.5", "#0004", .6) + eye(face, 33, 22.5, true) +
    capSide(cap, 25, 20.5, 7.6, 8.8, -4),
};

// Kept pale, and to the sides, so the face stands out.
const BRIDGE = "#e58a6c", TOWER = "#d9806b";
const towers = "M6.5 6h1.2v34H6.5zM9.3 6h1.2v34H9.3zM6.5 7.5h4v1.5h-4zM6.5 15h4v1.3h-4zM6.5 23h4v1.3h-4z";
const house = (x, c) =>
  `<g transform="translate(${x})">` + shape("M0 44V19l4.5-8.5L9 19v25z", c) + thick("M0 19l4.5-8.5L9 19", "#fff", 1) +
  shape(
    "M3 16.5h3v3.5H3zM1.5 23.5h2.3v4.5H1.5zM5.2 23.5h2.3v4.5H5.2zM1.5 32h2.3v5H1.5zM5.2 32h2.3v5H5.2z",
    "#fffc",
  ) + `</g>`;
const BEHIND = {
  bridge: () =>
    shape("M0 37q12-6 22-1t26-3v10H0z", "#fff5") + thick("M0 20Q4 14 8 7.5 24 34 40 7.5 44 14 48 20", BRIDGE, .8) +
    thick("M3.5 16v17M12 14v19M16 19v14M32 19v14M36 14v19M44.5 16v17", BRIDGE, .4) + shape(towers, BRIDGE) +
    shape(towers, BRIDGE, 'transform="translate(31)"') + shape("M0 33h48v1.6H0z", BRIDGE),
  fog: () =>
    shape("M0 27Q7 14 14 22 22 30 30 22 39 10 48 21V44H0z", "#8fbf9f") +
    shape(
      "M-2 27q0-4 4-4 2-4 6-2 4-2 6 2 4 0 4 4zM30 24q0-4 4-4 2-4 6-2 5-2 6 3 4 0 4 3zM-2 36q1-4 5-3 3-4 7-1 5-1 5 4zM33 35q1-4 5-3 3-4 7-1 5-1 5 4z",
      "#fffd",
    ),
  sutro: () =>
    shape("M20 42Q32 27 40 28T52 36v8H20z", "#9cc4a8") + shape("M0 34q8-7 18 2v8H0z", "#b4d2bb") +
    thick("M36.5 29L38.2 15 37.5 4M43.5 29L41.8 15 42.5 4M40 29V5M37.3 23h5.4M38 16h4M37.8 9.5h4.4", TOWER, .9) +
    thick("M36.5 29l5.7-6M43.5 29l-5.7-6", TOWER, .4),
  ladies: () => house(-1, "#f0b9c4") + house(8, "#a9d0e6") + house(31, "#f3d58c") + house(40, "#bfb0e4"),
  "cable car": () =>
    shape("M0 44V36L48 20V44z", "#c5c0b4") + thick("M0 37.5L48 21.5", "#fff", .6) +
    `<g transform="translate(39.8 16.5) rotate(-18) scale(.88)">` + shape("M-8-8.5H8l1 2H-9z", "#8a5a3b") +
    shape("M-7.5-6.5h15V3h-15z", "#f3e3bd") + shape("M-6-5h3v4h-3zM-1.5-5h3v4h-3zM3-5h3v4H3z", "#9cc4d6") +
    shape("M-8.5 0h17v4.5h-17z", "#c4584a") + e(-5, 5.5, 1.5, 1.5, "#5a4a40") + e(5, 5.5, 1.5, 1.5, "#5a4a40") +
    `</g>` + shape("M3 12h1v26H3z", "#b0a998") + shape("M0 9h11v5H0z", "#7fae93"),
  downtown: () =>
    shape("M0 44V24h4v-4h5v24zM31 44V20h4v24zM44 44V23h4v21z", "#b9c3d6") +
    shape("M9 44L12.2 5 15.4 44zM36 44V13q0-5 4-5.5 4 .5 4 5.5v31z", "#97a5c0") +
    thick("M37.5 14v28M40 12v30M42.5 14v28", "#fff6", .5),
  castro: () =>
    shape("M0 44V27h6v-3h7v20zM35 44V30h6v-3h7v17z", "#e0c7a0") + shape("M4 3h1.2v41H4z", "#8d8d93") +
    RAINBOW.map((c, i) =>
      shape(`M5.2 ${4 + i * 2.3}q8-2.5 15 0t14 0 13-1v2.5q-6-1-13 1t-14 0-15 0z`, c, 'opacity=".65"')
    ).join(""),
  alcatraz: () =>
    shape("M25 40Q28 32 34 31h9q5 1 7 9z", "#a8b59a") + shape("M31.5 25h14v6.5h-14z", "#d8cdb4") +
    thick("M34 27v2.5M36.5 27v2.5M39 27v2.5M41.5 27v2.5", "#9b917a", .8) +
    shape("M43.3 12h2.8l.5 14h-3.8z", "#efe8d8") + shape("M42.8 10h3.8v2.5h-3.8z", "#c4584a") +
    shape("M43 11L30 6v6z", "#fff7a0aa") + thick("M5 13q2-2.5 4 0 2-2.5 4 0M3 21q1.5-2 3 0 1.5-2 3 0", "#7d8a99", .8),
};

/** The drawing as SVG text. @param {string} look @param {typeof wearing} [clothes] */
export function drawLook(look, clothes = {}) {
  const [kind, skin, water, own, face, place] = PARTS.map((list, i) => list[parseInt(look[i], 36)] ?? list[0]);
  const cap = clothes.pride ? "rainbow" : own;
  wearing = clothes;
  const stripes = RAINBOW.map((c, i) =>
    `<stop offset="${i / 6}" stop-color="${c}"/><stop offset="${(i + 1) / 6}" stop-color="${c}"/>`
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">` +
    (cap === "rainbow" ? `<linearGradient id="r">${stripes.join("")}</linearGradient>` : "") +
    (clothes.afloat ? "" : shape("M0 0h48v48H0z", water) +
      (BEHIND[place] ? `<g opacity=".85">${BEHIND[place]()}</g>` : "") +
      shape("M0 41q4-2.5 8 0t8 0 8 0 8 0 8 0 8 0v7H0z", "#6aaa92")) +
    DRAW[kind](skin, cap, face) + `</svg>`;
}

/** @param {string} look @param {boolean} [tiny] Too small for a place behind them. @param {typeof wearing} [clothes] */
export const lookImage = (look, tiny = false, clothes) =>
  h("img", {
    alt: "",
    src: "data:image/svg+xml," + encodeURIComponent(drawLook(tiny ? look.slice(0, 5) + "0" : look, clothes)),
  });

/* ---------- the pictures on a page ---------- */
// What each person picked, asked for once for everyone on the page and again after ten minutes. Until the answer comes,
// and with no connection, they have the avatar from their account ID. Nothing is saved on the phone.
/** @type {Map<string, { look?: string, thumb?: string, hat?: boolean }>} */
let picked = new Map();
let asked = new Map(), picturesFor = null, waiting = new Set();
const KEEP_MS = 10 * 60_000;
function sameSession() {
  if (picturesFor === sessionRevision) return;
  picked = new Map();
  asked = new Map();
  picturesFor = sessionRevision;
}
/** What they picked, or null. @param {string} id */
export const pictureOf = (id) => {
  sameSession();
  return picked.get(id) || null;
};
function put(box, id) {
  // In the pool on a practice card, only the swimmer: no water or place behind them, and no photo.
  const afloat = /swimmer/.test(box.className);
  const { look, thumb } = pictureOf(id) || {}, both = !!thumb && !/\b(face|badge|tiny|swimmer)\b/.test(box.className);
  const avatar = lookImage(look || lookFor(id), both || /badge|tiny/.test(box.className), { ...outfit(id), afloat });
  // A photo comes first, with the avatar on its corner.
  box.classList.toggle("both", both);
  fill(box, both ? h("img", { alt: "", src: "data:image/jpeg;base64," + thumb }) : null, avatar);
}
async function ask() {
  const ids = [...waiting].slice(0, 500), revision = sessionRevision;
  waiting = new Set();
  const rows = await rpc("player_pictures", { p_users: ids }).catch(() => null);
  if (revision !== sessionRevision) return;
  if (!rows) return ids.forEach((id) => asked.delete(id));
  for (const id of ids) picked.delete(id);
  for (const row of rows) picked.set(row.user_id, { look: row.avatar, thumb: row.thumb, hat: row.birthday_hat });
  for (const box of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-person]"))) {
    if (ids.includes(box.dataset.person)) put(box, box.dataset.person);
  }
}
/** @param {HTMLElement} box @param {string} id */
export function show(box, id) {
  sameSession();
  box.dataset.person = id;
  put(box, id);
  if (Date.now() - (asked.get(id) || 0) < KEEP_MS) return;
  asked.set(id, Date.now());
  if (!waiting.size) setTimeout(ask);
  waiting.add(id);
}
/** After someone changes a picture, the next time it's drawn asks again. @param {string} id */
export const forget = (id) => asked.delete(id);
