// The colours and sizes in site/styles.css: every one is named at the top of the file, each pair of text and
// background that the app uses is readable in light and dark, and the club's old blues stay out of everyday controls.
// Needs no browser; smoke.cjs runs it.
const fs = require("fs");
const path = require("path");

// Text on background. 4.5:1 is what WCAG AA asks of small text.
const TEXT = [
  ["text", ["bg", "card", "foam"]],
  ["muted", ["bg", "card", "foam"]],
  ["wave", ["bg", "card", "foam"]], // links
  ["head-ink", ["head"]],
  ["head-muted", ["head"]],
  ["primary-ink", ["primary"]], // the main button
  ["buoy-ink", ["buoy"]],
  ["good", ["bg", "card", "good-bg"]],
  ["warn", ["bg", "card", "warn-bg"]],
  ["bad", ["bg", "card", "bad-bg"]],
  ["solid-ink", ["wave", "good", "bad"]],
  ["bg", ["text"]], // the message at the bottom of the screen
  ["panel-text", ["panel", "panel2", "panel-you"]],
  ["panel-muted", ["panel", "panel2", "panel-you"]],
  ["panel-accent", ["panel", "panel2"]],
  ["panel-bad", ["panel"]],
  ["water-ink", ["water"]], // the lines and labels in a play
  ["white", ["clock"]], // the deck timer, reversed at zero
];
// Shapes that carry meaning need 3:1: the main button against the page, chart columns, bars and focus rings.
const SHAPES = [
  ["primary", ["bg", "card"]],
  ["wave", ["bg", "card"]],
  ["head-ink", ["head"]],
  ["chart", ["card"]],
  ["panel-accent", ["panel", "panel2"]],
  ["panel-full", ["panel2"]],
  ["buoy", ["panel"]],
];

// Room for something of a fixed size (an icon, the chart's numbers), and the trick that hides text from sighted readers.
// Inside a play's drawing, sizes are in the drawing's own units, which scale with it.
const FIXED = [
  "padding-left:44px",
  "padding-left:34px",
  "margin:-1px",
  "font:700 30px var(--body)",
  "font-size:25px",
  "font-size:22px",
  "border-radius:50%/60% 60% 40% 40%", // an egg, thrown in Hunky Jesus week
  "font:800 min(38vw,220px,45vh)/1 var(--body)", // the deck timer, read from the water
  "font:800 min(34vw,20vh)/1 var(--body)", // the clock in a class, read from across the room
  "font:800 min(22vw,38vh)/1 var(--body)", // the same on a laptop or a phone held sideways
  "font:800 min(24vw,15vh)/1 var(--body)", // smaller when every station shows under it
  "font:800 min(28vw,120px)/1 var(--body)", // the clock in a guided workout, read from the floor
];

const rgb = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function light(hex) {
  const [r, g, b] = rgb(hex).map((
    c,
  ) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// Blue or purple, unless it is so grey that it reads as neither.
function isBlue(hex) {
  const [r, g, b] = rgb(hex), max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max - min > 0.12 && b === max && b - g > 0.02;
}
const names = (block) =>
  Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+):(#[0-9a-f]{6})\b/gi)].map((
      m,
    ) => [m[1], m[2]]),
  );

function paletteChecks(site) {
  const css = fs.readFileSync(path.join(site, "styles.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const from = css.indexOf(":root,"), rest = css.indexOf("*{box-sizing");
  const top = css.slice(from, rest), gateBlock = /\.gate[^{]*\{([^}]*)\}/g;
  const roots = [
    ...top.replace(gateBlock, "").matchAll(
      /(?::root|\[data-theme)[^{]*\{([^}]*)\}/g,
    ),
  ].map((m) => m[1]);
  const day = names(roots[0]),
    night = { ...day, ...names(roots[1]) },
    sun = { ...day, ...names(roots[3] || "") };
  // Golden Gate mode changes some of the names on Olympic Club days.
  const gates = [...top.matchAll(gateBlock)].map((m) => m[1]);
  const gate = { ...day, ...names(gates[0]) },
    gateNight = { ...night, ...names(gates[0]), ...names(gates[1]) };
  const out = [];
  const check = (bad, label) =>
    out.push([!bad.length, label + (bad.length ? ": " + bad.join(", ") : "")]);

  check(
    [
      ...new Set(
        css.slice(rest).match(
          /#[0-9a-f]{3,8}\b(?=[^{}]*\})|(?:rgb|hsl)a?\((?!0 0 0)[^)]*\)/gi,
        ) || [],
      ),
    ],
    "colours: every one is a name from the top of styles.css (shadows aside)",
  );
  check(
    roots.length === 4 && roots[1].trim() === roots[2].trim()
      ? []
      : ["they differ"],
    "colours: one dark mode",
  );
  check(
    gates.length === 3 && gates[1].trim() === gates[2].trim()
      ? []
      : ["they differ"],
    "colours: one dark mode in Golden Gate mode too",
  );
  for (
    const [mode, c, textMin, shapeMin] of [
      ["light", day, 4.5, 3],
      ["dark", night, 4.5, 3],
      ["sun", sun, 7, 4.5],
      ["light Golden Gate", gate, 4.5, 3],
      ["dark Golden Gate", gateNight, 4.5, 3],
    ]
  ) {
    const weak = (pairs, least) =>
      pairs.flatMap(([a, backs]) =>
        backs.filter((b) => !(contrast(c[a], c[b]) >= least))
          .map((b) => a + " on " + b + " " + contrast(c[a], c[b]).toFixed(2))
      );
    check(
      weak(TEXT, textMin),
      `colours: text and all three button styles have ${textMin}:1 contrast in ${mode} mode`,
    );
    check(
      weak(SHAPES, shapeMin),
      `colours: buttons, bars and focus rings stand out ${shapeMin}:1 in ${mode} mode`,
    );
  }
  const rules = css.slice(rest);
  const seasonal = [
    "seasonal.css",
    "home-training.css",
    "guides.css",
    "swim-sets.css",
    "pictures.css",
    "teams.css",
  ]
    .map((f) => fs.readFileSync(path.join(site, f), "utf8")).join(
      "",
    )
    .replace(/\/\*[\s\S]*?\*\//g, "");
  check(
    [...(rules + seasonal).matchAll(
      /(?:^|[;{\s])((?:font-size|font|border-radius|(?:row-|column-)?gap|(?:padding|margin)(?:-[a-z]+)?):[^;}]+)/g,
    )].map((m) => m[1].trim()).filter((d) =>
      /\d(?:px|r?em|%)/.test(d.replace(/\/\d+px/, "")) && !FIXED.includes(d)
    ),
    "sizes: every text size, padding, margin, gap and corner in styles.css is a named step",
  );
  check(
    [...new Set(rules.match(/var\(--(?:fs|sp|r)-[a-z0-9]+\)/g))].filter((v) =>
      !roots[0].includes(v.slice(4, -1) + ":")
    ),
    "sizes: every step used in styles.css exists",
  );
  // Inline styles are only for what the code works out as it runs, such as the width of a bar.
  const inline = fs.readdirSync(site).filter((f) =>
    /\.(js|html)$/.test(f) && f !== "debug.js"
  ).flatMap((f) =>
    (fs.readFileSync(path.join(site, f), "utf8").match(
      /\bstyle: *(?:"[^"]*"(?! *\+)|(?![ "]).+)|<[^>]*\sstyle="[^"]*"|\.style\.(?!left|top)\w+ *=.*/g,
    ) ||
      []).map((x) => f + " " + x)
  );
  check(inline, "sizes: no inline style that could be a class");
  // Initials circles take a colour from the person's account id, so the scenarios (fixed ids) never see most of them.
  const list = (/const hues = \[([^\]]+)\]/.exec(
    fs.readFileSync(path.join(site, "app-state.js"), "utf8"),
  ) || [])[1];
  const hues = (list || "").match(/#[0-9a-f]{6}/gi) || [];
  check(
    hues.length < 4
      ? ["too few"]
      : hues.filter((hex) => contrast(hex, "#ffffff") < 4.5),
    "every initials colour has 4.5:1 contrast with white letters",
  );
  check(
    [
      ...Object.values(day),
      ...Object.values(night),
      ...Object.values(sun),
      ...hues,
    ].filter(isBlue),
    "colours: no blue in everyday controls",
  );
  // Every static CSS class token referenced in site JS/HTML must be defined in styles.css (catches typos like .msg.err).
  const definedClasses = new Set(
    [...(css + seasonal).matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)].map((m) =>
      m[1]
    ),
  );
  // Semantic / DOM query hook classes intentionally unstyled in styles.css (keep minimal; never add visual state classes here).
  const JS_HOOK_CLASSES = new Set([
    "wrap",
    "ci-filter",
    "member",
    "staff-note-box",
    "mhist",
    "paused",
    "tu-merge",
    "cap-numbers",
    "video-clips",
  ]);
  const missingClasses = [];
  for (
    const f of fs.readdirSync(site).filter((f) =>
      /\.(js|html)$/.test(f) && f !== "debug.js"
    )
  ) {
    const src = fs.readFileSync(path.join(site, f), "utf8");
    const addTokens = (str) => {
      for (const tok of str.trim().split(/\s+/)) {
        if (!tok || definedClasses.has(tok) || JS_HOOK_CLASSES.has(tok)) {
          continue;
        }
        missingClasses.push(f + " ." + tok);
      }
    };
    for (const m of src.matchAll(/\bclass:\s*"([^"]+)"/g)) addTokens(m[1]);
    for (
      const m of src.matchAll(
        /\bclass:\s*"([^"]*)"\s*\+\s*\([^?]+\?\s*"([^"]*)"\s*:\s*"([^"]*)"\)/g,
      )
    ) {
      addTokens(m[1]);
      addTokens(m[2]);
      addTokens(m[3]);
    }
    for (const m of src.matchAll(/\bclass="([^"]+)"/g)) addTokens(m[1]);
  }
  check(
    [...new Set(missingClasses)],
    "classes: every static CSS class used in site/ exists in styles.css",
  );
  // Cap colors in pool-svg.js must maintain 4.5:1 contrast with white (both white offensive cap fills and white defense labels).
  const poolSrc = fs.readFileSync(path.join(site, "pool-svg.js"), "utf8");
  const capBlock =
    (/export const COLORS = \{([^}]+)\}/.exec(poolSrc) || [])[1] || "";
  const capHexes = capBlock.match(/#[0-9a-f]{6}/gi) || [];
  check(
    capHexes.length < 7
      ? ["too few"]
      : capHexes.filter((hex) => contrast(hex, "#ffffff") < 4.5)
        .map((hex) =>
          hex + " on #ffffff " + contrast(hex, "#ffffff").toFixed(2)
        ),
    "colours: every pool-svg cap colour has 4.5:1 contrast with white",
  );
  return out;
}
module.exports = { paletteChecks };

// Run by itself, as scripts/preflight.sh does, it lists what is wrong.
if (require.main === module) {
  const wrong = paletteChecks(
    require("node:path").join(__dirname, "../../site"),
  ).filter(([good]) => !good);
  for (const [, label] of wrong) console.log("FAIL  " + label);
  process.exitCode = wrong.length ? 1 : 0;
}
