// The colours in site/styles.css (gold star plan F41): every one is named at the top of the file, each pair of text and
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

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function light(hex) {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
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
  Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));

function paletteChecks(site) {
  const css = fs.readFileSync(path.join(site, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const from = css.indexOf(":root{"), rest = css.indexOf("*{box-sizing");
  const roots = [...css.slice(from, rest).matchAll(/:root[^{]*\{([^}]*)\}/g)].map((m) => m[1]);
  const day = names(roots[0]), night = { ...day, ...names(roots[1]) };
  const out = [];
  const check = (bad, label) => out.push([!bad.length, label + (bad.length ? ": " + bad.join(", ") : "")]);

  check(
    [...new Set(css.slice(rest).match(/#[0-9a-f]{3,8}\b(?=[^{}]*\})|(?:rgb|hsl)a?\((?!0 0 0)[^)]*\)/gi) || [])],
    "colours: every one is a name from the top of styles.css (shadows aside)",
  );
  check(roots.length === 3 && roots[1].trim() === roots[2].trim() ? [] : ["they differ"], "colours: one dark mode");
  for (const [mode, c] of [["light", day], ["dark", night]]) {
    const weak = (pairs, least) =>
      pairs.flatMap(([a, backs]) =>
        backs.filter((b) => !(contrast(c[a], c[b]) >= least))
          .map((b) => a + " on " + b + " " + contrast(c[a], c[b]).toFixed(2))
      );
    check(weak(TEXT, 4.5), "colours: text and all three button styles have 4.5:1 contrast in " + mode + " mode");
    check(weak(SHAPES, 3), "colours: buttons, bars and focus rings stand out 3:1 in " + mode + " mode");
  }
  // Initials circles take a colour from the person's account id, so the scenarios (fixed ids) never see most of them.
  const list = (/const hues = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(site, "app-state.js"), "utf8")) || [])[1];
  const hues = (list || "").match(/#[0-9a-f]{6}/gi) || [];
  check(
    hues.length < 4 ? ["too few"] : hues.filter((hex) => contrast(hex, "#ffffff") < 4.5),
    "every initials colour has 4.5:1 contrast with white letters",
  );
  check(
    [...Object.values(day), ...Object.values(night), ...hues].filter(isBlue),
    "colours: no blue in everyday controls",
  );
  return out;
}
module.exports = { paletteChecks };
