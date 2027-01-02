// @ts-check
// Pieces the training guides share (goalie-guide.js, body-care.js, game-lessons.js, new-player.js): the cover, the list of
// chapters, a page for one chapter, and a quiz.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { classById, classMinutes } from "./home-classes.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { poster } from "./home-posters.js?v=__BUILD__";
import { styled as homeStyles } from "./home-today.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./coach-reads.js").Mark} Mark */
/** @typedef {{ id: string, title: string, line: string, words: unknown, draw: () => unknown[] }} Chapter words: what the
 *   Player Development Committee reads before it marks the chapter as checked */

let styles;
/** The guides' own styles, and Train at home's for the exercise drawings. */
export const styled = () =>
  styles ??= Promise.all([
    homeStyles(),
    new Promise((done) =>
      add(document.head, h("link", { rel: "stylesheet", href: "guides.css?v=__BUILD__", onload: done, onerror: done }))
    ),
  ]);

export const big = (text) => h("h3", { class: "guide-big", text });
export const p = (text, cls) => h("p", { text: text && meters(text), class: cls });
/** "6 m" stays on one line. @param {string} text */
export const meters = (text) => text.replace(/(\d) m\b/g, "$1\u00a0m");
export const list = (items) => h("ul", { class: "set-steps" }, items.map((text) => h("li", { text: meters(text) })));
export const drawing = (id) => exerciseArt(id, EXERCISES[id].name, { moving: true });

/** Classes and stretch series from Train at home, which is where they run, count in the log and earn badges.
 * @param {string[]} ids */
export const series = (ids) =>
  h(
    "div",
    { class: "play-list" },
    ids.map((id) => {
      const c = classById(id);
      return c && h(
        "a",
        { class: "play-link home-pick", "data-light": c.light, href: "#at-home/" + id },
        h("span", { class: "home-thumb" }, poster(id)),
        h("span", {}, h("b", { text: c.name }), h("small", { text: `${c.kind} · ${classMinutes(c)} min` })),
      );
    }),
  );

/** One choice out of a few. @param {string} label @param {any[][]} items @param {any} now @param {(key: any) => void} pick */
export const choose = (label, items, now, pick) =>
  h(
    "div",
    { class: "seg", role: "group", "aria-label": label },
    items.map(([key, text]) =>
      h("button", { text, "aria-pressed": String(key === now), onclick: () => pick(key), "data-k": label + key })
    ),
  );

/** The page in Training that lists each of these, where its back link goes (training.js). */
const LISTED = {
  work: ["Work out", ["san-diego", "body-care", "sets", "at-home", "six-weeks", "test"]],
  learn: ["Learn", ["new-player", "rules", "watch", "shooting", "plays", "skills", "past-plans"]],
  play: ["Play", ["lessons", "two-seconds", "play-it-live", "beat-the-goalie", "numbers"]],
  position: ["Your position", ["center-forward", "center-defender", "wing", "flat", "point", "goalie"]],
};
/** @param {string} id */
export function backFrom(id) {
  if (id === "weekly") return h("a", { href: "#two-seconds", class: "link", text: "← Two seconds" });
  const [part, [name]] = Object.entries(LISTED).find(([, [, ids]]) => ids.includes(id)) || ["", ["Training"]];
  return h("a", { href: "#training" + (part && "/" + part), class: "link", text: "← " + name });
}

/** A guide: its cover and chapters, or one chapter with the way to the next.
 * @param {{ id: string, name: string, cover: () => unknown[], chapters: Chapter[], open: string, mark?: Mark,
 *   more?: { title: string, line: string, href: string }[], rows?: boolean, after?: Element | null,
 *   back?: Element, listed?: boolean }} guide listed means Training lists each chapter, so each goes back there. back replaces the cover's link to its list in Training. after goes below the cover. more is what the list also leads to, on
 *   other pages. rows is false when the cover has its own list of chapters */
export function guide(
  { id, name, cover, chapters, open, mark = () => null, more = [], rows = true, after = null, back, listed = false },
) {
  const at = chapters.findIndex((c) => c.id === open), here = chapters[at];
  const root = h("div", { class: "guide-page", id: "guide" });
  root.dataset.open = id + "/" + open;
  if (!here) {
    return fill(
      root,
      back || backFrom(id),
      cover(),
      after,
      rows && h(
        "nav",
        { class: "play-list", "aria-label": name },
        [...chapters.map((c) => ({ ...c, href: `#${id}/${c.id}` })), ...more].map((c) =>
          h(
            "a",
            { class: "play-link", href: c.href },
            h("b", { text: c.title }),
            h("small", { text: c.line }),
          )
        ),
      ),
    );
  }
  const step = (by, text) => {
    const to = chapters[at + by];
    return to &&
      h("a", { class: "guide-step", href: `#${id}/${to.id}` }, h("small", { text }), h("b", { text: to.title }));
  };
  return fill(
    root,
    listed ? backFrom(here.id) : h("a", { href: "#" + id, class: "link", text: "← " + name }),
    h("h2", { class: "page-title", text: here.title, tabindex: -1 }),
    here.words ? mark("set:" + id + "-" + here.id, name + ": " + here.title, here.words) : null,
    here.draw(),
    listed ? null : h(
      "nav",
      { class: "guide-steps", "aria-label": "Chapters" },
      step(-1, "Before this") || h("span"),
      step(1, "Next"),
    ),
  );
}

/** Questions with one right answer each. @param {{ q: string, answers: string[], right: number, why: string }[]} questions
 * @param {(right: number) => string} ending @param {(right: number) => void} [finished]
 * @param {(at: number) => void} [asked] each time a question comes up, for a picture that goes with it */
export function quiz(questions, ending, finished, asked) {
  let at = 0, right = 0;
  /** @type {number | null} */ let picked = null;
  const box = h("section", { class: "guide-quiz", "aria-label": "Quiz" });
  function draw(focus = "") {
    const ask = questions[at];
    if (ask && picked == null) asked?.(at);
    if (!ask) {
      finished?.(right);
      fill(
        box,
        h("div", { class: "eyebrow", text: "All done" }),
        h("h3", { class: "guide-big", text: `${right} of ${questions.length}`, tabindex: -1 }),
        p(ending(right)),
        h("button", {
          class: "btn",
          text: "Start over",
          onclick: () => {
            at = right = 0;
            picked = null;
            draw("h3");
          },
        }),
      );
    } else {
      fill(
        box,
        h("div", { class: "eyebrow", text: `Your call, ${at + 1} of ${questions.length}` }),
        h("h3", { class: "guide-ask", text: ask.q, tabindex: -1 }),
        h(
          "div",
          { class: "guide-answers" },
          ask.answers.map((text, i) => {
            const show = picked != null && (i === ask.right ? "right" : i === picked ? "wrong" : "");
            return h("button", {
              class: "btn" + (show === "right" ? " guide-right" : show === "wrong" ? " guide-wrong" : ""),
              text: (show === "right" ? "✓ " : show === "wrong" ? "✕ " : "") + text,
              disabled: picked != null,
              onclick: () => {
                picked = i;
                if (i === ask.right) right++;
                draw(".guide-next");
              },
            });
          }),
        ),
        h(
          "div",
          { role: "status" },
          picked == null ? null : p((picked === ask.right ? "Yes. " : "Not that one. ") + ask.why),
        ),
        picked == null ? null : h("button", {
          class: "btn guide-next",
          text: at + 1 === questions.length ? "See how you did" : "Next question",
          onclick: () => {
            at++;
            picked = null;
            draw("h3");
          },
        }),
      );
    }
    if (focus) /** @type {HTMLElement | null} */ (box.querySelector(focus))?.focus({ preventScroll: true });
  }
  draw();
  return box;
}

/** The lessons someone has finished, kept on this device. @param {string} store @returns {string[]} */
export function readDone(store) {
  try {
    const saved = JSON.parse(localStorage.getItem(store) || "[]");
    return Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : [];
  } catch (_) {
    return [];
  }
}
/** @param {string} store @param {string} id @param {boolean} [on] false takes it off again */
export function saveDone(store, id, on = true) {
  try {
    const rest = readDone(store).filter((x) => x !== id);
    localStorage.setItem(store, JSON.stringify(on ? [...rest, id] : rest));
  } catch (_) { /* no storage: nothing is ticked */ }
}

/** Pride-colored confetti, for something worth it. */
export const confetti = () =>
  h(
    "div",
    { class: "home-drops", "aria-hidden": "true" },
    Array.from(
      { length: 24 },
      (_, i) => h("i", { style: "left:" + (i * 37) % 100 + "%;animation-delay:" + (i * 83) % 700 + "ms" }),
    ),
  );
