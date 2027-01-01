// @ts-check
// Why a play works, for both sides: shown under the play (plays.js) and written in the play editor. A play keeps it in
// body.about. The database checks it (play_problem), links included, before it is saved.
import { whereFrom } from "./sources.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./sources.js").Source} Source */
/** @typedef {{ why?: string, hope?: string, stop?: string, note?: string, sources?: Source[] }} About */

// The same limit as play_problem.
export const ABOUT_LIMIT = 1500;
/** @type {["why" | "hope" | "stop", string][]} */
export const ABOUT_PARTS = [
  ["why", "Why it works"],
  ["hope", "What we want them to do"],
  ["stop", "If another team runs it on us"],
];

const lines = (/** @type {string | undefined} */ text) =>
  (text || "").split("\n").map((line) => line.trim()).filter(Boolean);

/** What to save: nothing at all when nobody has written anything.
 * @param {About} about @returns {{ about?: About }} */
export function cleanAbout(about) {
  /** @type {About} */
  const out = {};
  for (const [key] of ABOUT_PARTS) {
    const text = lines(about[key]).join("\n").slice(0, ABOUT_LIMIT);
    if (text) out[key] = text;
  }
  if (!Object.keys(out).length) return {};
  if (about.note) out.note = about.note;
  if (about.sources?.length) out.sources = about.sources;
  return { about: out };
}

/** @param {About} [about] */
export function aboutPlay(about) {
  if (!about) return null;
  const parts = ABOUT_PARTS.filter(([key]) => lines(about[key]).length);
  if (!parts.length) return null;
  return h(
    "div",
    { class: "play-about" },
    parts.flatMap(([key, title]) => [
      h("h3", { text: title }),
      ...(key === "why"
        ? lines(about[key]).map((text) => h("p", { text }))
        : [h("ul", {}, lines(about[key]).map((text) => h("li", { text })))]),
    ]),
    about.sources?.length ? whereFrom(about.sources, about.note) : null,
  );
}
