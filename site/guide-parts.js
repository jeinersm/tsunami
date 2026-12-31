// @ts-check
// Pieces the training guides share (goalie-guide.js, body-care.js): the cover, the list of chapters, a page for one
// chapter, a quiz, and a clock that runs a warm-up one step at a time.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { styled as homeStyles } from "./home-today.js?v=__BUILD__";
import { clock, signals } from "./home-workout.js?v=__BUILD__";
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
export const p = (text, cls) => h("p", { text, class: cls });
export const list = (items) => h("ul", { class: "set-steps" }, items.map((text) => h("li", { text })));
export const drawing = (id) => exerciseArt(id, EXERCISES[id].name, { moving: true });

/** One choice out of a few. @param {string} label @param {any[][]} items @param {any} now @param {(key: any) => void} pick */
export const choose = (label, items, now, pick) =>
  h(
    "div",
    { class: "seg", role: "group", "aria-label": label },
    items.map(([key, text]) =>
      h("button", { text, "aria-pressed": String(key === now), onclick: () => pick(key), "data-k": label + key })
    ),
  );

/** A guide: its cover and chapters, or one chapter with the way to the next.
 * @param {{ id: string, name: string, cover: () => unknown[], chapters: Chapter[], open: string, mark?: Mark }} guide */
export function guide({ id, name, cover, chapters, open, mark = () => null }) {
  const at = chapters.findIndex((c) => c.id === open), here = chapters[at];
  const root = h("div", { class: "guide-page", id: "guide" });
  root.dataset.open = id + "/" + open;
  if (!here) {
    return fill(
      root,
      h("a", { href: "#training", class: "link", text: "← Training" }),
      cover(),
      h(
        "nav",
        { class: "play-list", "aria-label": name },
        chapters.map((c) =>
          h(
            "a",
            { class: "play-link", href: `#${id}/${c.id}` },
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
    h("a", { href: "#" + id, class: "link", text: "← " + name }),
    h("h2", { class: "page-title", text: here.title, tabindex: -1 }),
    mark("set:" + id + "-" + here.id, name + ": " + here.title, here.words),
    here.draw(),
    h("nav", { class: "guide-steps", "aria-label": "Chapters" }, step(-1, "Before this") || h("span"), step(1, "Next")),
  );
}

/** Questions with one right answer each. @param {{ q: string, answers: string[], right: number, why: string }[]} questions
 * @param {(right: number) => string} ending */
export function quiz(questions, ending) {
  let at = 0, right = 0;
  /** @type {number | null} */ let picked = null;
  const box = h("section", { class: "guide-quiz", "aria-label": "Quiz" });
  function draw(focus = "") {
    const ask = questions[at];
    if (!ask) {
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

/** A warm-up or stretch run by a clock, one step after another.
 * @param {{ name: string, start: string, done: string, steps: { title: string, say: string, seconds: number,
 *   show?: () => unknown }[] }} options */
export function follow({ name, start, done, steps }) {
  const total = Math.round(steps.reduce((sum, s) => sum + s.seconds, 0) / 60);
  const box = h("section", { class: "home-now panel", "aria-label": name });
  const face = h("div", { class: "home-clock", role: "timer", "aria-label": "Time left" });
  let at = 0, left = 0, endsAt = 0, ticking = 0, beeped = 0;
  /** @type {ReturnType<typeof signals> | null} */ let cue = null;

  function halt() {
    clearInterval(ticking);
    ticking = 0;
  }
  function stop() {
    halt();
    cue?.close();
    cue = null;
  }
  function run() {
    endsAt = Date.now() + left;
    ticking ||= setInterval(tick, 200);
  }
  function tick() {
    if (!box.isConnected) return stop();
    left = endsAt - Date.now();
    const s = Math.max(0, Math.ceil(left / 1000));
    face.textContent = clock(s);
    if (s && s <= 3 && s !== beeped) cue?.beep(660, 0.15);
    beeped = s;
    if (left > 0) return;
    cue?.beep(880, 0.6);
    navigator.vibrate?.(200);
    go(at + 1);
  }
  function go(to) {
    at = to;
    const s = steps[at];
    if (!s) {
      stop();
      fill(
        box,
        h("div", { class: "home-cheer" }, confetti(), h("h3", { text: "Done!", tabindex: -1 }), p(done)),
        h("button", { class: "btn", text: "Do it again", onclick: open }),
      );
      box.querySelector("h3").focus({ preventScroll: true });
      return;
    }
    left = s.seconds * 1000;
    beeped = 0;
    draw();
    face.textContent = clock(s.seconds);
    run();
  }
  function open() {
    stop();
    cue = signals();
    cue.open();
    go(0);
    box.scrollIntoView({ block: "nearest" });
  }
  function draw() {
    const s = steps[at], next = steps[at + 1];
    const pause = h("button", {
      class: "btn primary",
      text: "Pause",
      onclick: () => {
        if (ticking) {
          left = Math.max(0, endsAt - Date.now());
          halt();
        } else run();
        pause.textContent = ticking ? "Pause" : "Go on";
      },
    });
    fill(
      box,
      h("div", { class: "eyebrow", text: `${at + 1} of ${steps.length}` }),
      h("div", { role: "status" }, h("h3", { text: s.title }), p(s.say)),
      s.show?.(),
      face,
      h(
        "div",
        { class: "play-steps" },
        h("button", { class: "btn", text: "Back", disabled: !at, onclick: () => go(at - 1) }),
        pause,
        h("button", { class: "btn", text: "Skip", onclick: () => go(at + 1) }),
      ),
      next && p("Next: " + next.title, "muted"),
    );
  }
  fill(
    box,
    h("ol", { class: "set-steps" }, steps.map((s) => h("li", {}, h("b", { text: s.title + ". " }), s.say))),
    p(`${total} minutes. It beeps when it's time to change.`, "muted"),
    h("button", { class: "btn primary", text: start, onclick: open }),
  );
  return box;
}
