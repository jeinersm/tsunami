// @ts-check
// "Make your own set" in Swim sets & drills: pick parts from a list, write your own, put them in order, then copy the set or
// send a link that opens it on someone else's phone. Sets and the parts someone wrote are kept on this device. swim-sets.js
// loads this when it's opened.
import {
  clean,
  fromLink,
  ideaOf,
  IDEAS,
  minutesOf,
  MOST,
  readOut,
  TEXT,
  TITLE,
  toLink,
} from "./set-ideas.js?v=__BUILD__";
import { fill, h, plural } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./set-ideas.js").OwnSet} OwnSet */
/** @typedef {{ sets: OwnSet[], own: { text: string, minutes: number }[], now: OwnSet }} Kept own is what they wrote before */

const STORE = "tsunami.swim_sets", SAVE = "Save on this phone";
/** @returns {Kept} */
function read() {
  /** @type {any} */
  let x = null;
  try {
    x = JSON.parse(localStorage.getItem(STORE) || "null");
  } catch (_) { /* no storage: it lasts until the page closes */ }
  const own = clean({ parts: Array.isArray(x?.own) ? x.own : [] })?.parts || [];
  return {
    sets: (Array.isArray(x?.sets) ? x.sets : []).map(clean).filter((/** @type {OwnSet | null} */ s) => s?.parts.length),
    own: /** @type {any} */ (own.filter((p) => "text" in p)),
    now: clean(x?.now) || { title: "", parts: [] },
  };
}

/** @param {{ open?: string, pool: () => import("./set-ideas.js").Pool, onBack: () => void }} options open is the end of a
 *   link with a set in it, and pool is the one they picked
 * @returns {{ root: HTMLElement, draw: () => void }} */
export function setMaker({ open = "", pool, onBack }) {
  const kept = read(), sent = open.startsWith("make-") ? fromLink(open) : null;
  // A set from a link doesn't throw away one they were making.
  if (sent?.parts.length) {
    if (kept.now.parts.length && !kept.sets.some((s) => same(s, kept.now))) kept.sets.unshift(kept.now);
    kept.now = sent;
  }
  let said = sent
    ? sent.parts.length
      ? "Here's the set someone sent you. Change anything you like."
      : "That link didn't have a set in it."
    : "";
  let saved = true;
  const root = h("div", { class: "swim-written set-maker" });
  function keep() {
    try {
      localStorage.setItem(STORE, JSON.stringify(kept));
      saved = true;
    } catch (_) {
      saved = false;
    }
  }
  /** @param {string} [text] @param {string} [focus] a selector */
  function change(text = "", focus = "") {
    said = text;
    keep();
    draw();
    if (focus) /** @type {HTMLElement | null} */ (root.querySelector(focus))?.focus({ preventScroll: true });
  }
  /** @param {import("./set-ideas.js").Part} part @param {string} name @param {string} focus */
  function put(part, name, focus) {
    if (kept.now.parts.length >= MOST) return change(`A set can have up to ${MOST} parts.`, focus);
    kept.now.parts.push(part);
    change(`Added ${name}.`, focus);
  }

  /** @param {import("./set-ideas.js").Part} p @param {number} i */
  function row(p, i) {
    const all = kept.now.parts, name = "text" in p ? p.text : ideaOf(p.idea)?.title || "";
    const of = "text" in p ? [] : ideaOf(p.idea)?.of || [], at = "text" in p ? 0 : of.indexOf(p.n);
    const step = (/** @type {number} */ by) => () => {
      if (!("text" in p)) p.n = of[at + by];
      change("", `[data-k="${i}${by}"]`);
    };
    const move = (/** @type {number} */ by) => () => {
      all.splice(i + by, 0, ...all.splice(i, 1));
      change(`${name} moved ${by < 0 ? "up" : "down"}.`, `[data-k="${i + by}${by < 0 ? "up" : "down"}"]`);
    };
    /** @param {string} text @param {string} label @param {string} key @param {boolean} off @param {() => void} onclick */
    const button = (text, label, key, off, onclick) =>
      h("button", { class: "btn sm", text, "aria-label": label, "data-k": i + key, disabled: off, onclick });
    return h(
      "li",
      {},
      h("span", { text: readOut(p, pool().swim) }),
      h(
        "div",
        { class: "row" },
        "text" in p ? null : [
          button("−", `Fewer, ${name}`, "-1", at <= 0, step(-1)),
          button("+", `More, ${name}`, "1", at >= of.length - 1, step(1)),
        ],
        button("↑", `Move up, ${name}`, "up", !i, move(-1)),
        button("↓", `Move down, ${name}`, "down", i === all.length - 1, move(1)),
        button("✕", `Remove ${name}`, "x", false, () => {
          all.splice(i, 1);
          change(`Removed ${name}.`, all.length ? `[data-k="${Math.min(i, all.length - 1)}x"]` : "summary");
        }),
      ),
    );
  }

  const title = () => kept.now.title || "Swim set";
  /** Whether this set is saved just as it is now. */
  const listed = () => kept.sets.some((s) => same(s, kept.now));
  const text = () =>
    [
      `${title()}, about ${plural(minutesOf(kept.now, pool()), "minute")}`,
      ...kept.now.parts.map((p) => "• " + readOut(p, pool().swim)),
    ].join("\n");
  /** @param {string} what @param {string} done */
  async function copy(what, done) {
    try {
      await navigator.clipboard.writeText(what);
      said = done;
    } catch (_) {
      said = "It couldn't be copied. Press and hold the set to copy it yourself.";
    }
    const status = root.querySelector("#maker-said");
    if (status) status.textContent = said;
  }

  // Which groups are open, and what's half written, stay when the page is drawn again.
  /** @type {Set<string>} */
  const opened = new Set(kept.now.parts.length ? [] : ["Warm-up"]);
  const words = h("textarea", {
    id: "maker-text",
    rows: 2,
    maxLength: TEXT,
    placeholder: "Such as: 6 × 25, butterfly, rest when you need to",
  });
  const mins = h("input", { id: "maker-minutes", type: "number", min: 0, max: 60, inputMode: "numeric", value: "5" });
  const name = h("input", {
    id: "maker-title",
    maxLength: TITLE,
    placeholder: "Such as: Tuesday sprints",
    oninput: () => {
      kept.now.title = name.value;
      keep();
      const heading = root.querySelector("#maker-name");
      if (heading) heading.textContent = title();
      // Only the button, so the keyboard stays up while they type.
      const save = /** @type {HTMLButtonElement | null} */ (root.querySelector("[data-k=save]"));
      if (save) [save.disabled, save.textContent] = listed() ? [true, "Saved"] : [false, SAVE];
    },
  });

  /** @param {string} group @param {unknown[]} rows */
  const fold = (group, rows) =>
    h(
      "details",
      {
        class: "fold",
        open: opened.has(group),
        ontoggle: (/** @type {Event} */ e) =>
          /** @type {HTMLDetailsElement} */ (e.currentTarget).open ? opened.add(group) : opened.delete(group),
      },
      h("summary", {}, h("span", {}, h("b", { text: group }))),
      h("div", { class: "fold-body set-ideas" }, rows),
    );
  /** @param {string} key @param {string} label @param {string} about @param {() => void} onclick */
  const add = (key, label, about, onclick) =>
    h(
      "button",
      { class: "set-idea", "data-add": key, onclick },
      h("b", { text: "+ " + label }),
      about && h("small", { text: about }),
    );

  function draw() {
    const now = kept.now;
    if (name.value !== now.title) name.value = now.title;
    fill(
      root,
      h("button", { class: "btn sm", text: "← Ready-made sets", onclick: onBack }),
      h("h3", { text: "Make your own set" }),
      h("p", { class: "muted", text: "Tap what you want to add. Then change how many, or move it up or down." }),
      h(
        "article",
        { class: "set-card" },
        h(
          "div",
          { class: "row sets-head" },
          h("h3", { id: "maker-name", text: title() }),
          h("span", {
            class: "muted",
            id: "maker-total",
            text: now.parts.length ? `about ${minutesOf(now, pool())} min` : "",
          }),
        ),
        now.parts.length
          ? h("ol", { class: "set-steps maker-parts" }, now.parts.map(row))
          : h("p", { class: "muted", text: "Nothing in it yet. Start with a warm-up." }),
      ),
      h("p", {
        role: "status",
        id: "maker-said",
        text: saved ? said : "This phone isn't saving anything right now, so copy the set before you close the page.",
      }),
      h("h3", { text: "Ideas" }),
      h(
        "div",
        {},
        IDEAS.map(([group, ideas]) =>
          fold(
            group,
            ideas.map((x) =>
              add(x.id, x.title, x.about, () => put({ idea: x.id, n: x.usual }, x.title, `[data-add="${x.id}"]`))
            ),
          )
        ),
        fold("Your own", [
          kept.own.map((p, i) =>
            h(
              "div",
              { class: "row" },
              add("own" + i, p.text, p.minutes ? `${p.minutes} min` : "", () =>
                put({ ...p }, "it", `[data-add="own${i}"]`)),
              h("button", {
                class: "btn sm",
                text: "Delete",
                "aria-label": "Delete " + p.text,
                onclick: () => {
                  kept.own.splice(i, 1);
                  change("Deleted from your ideas.", "#maker-text");
                },
              }),
            )
          ),
          h("label", { class: "f" }, h("span", { text: "Write one" }), words),
          h("label", { class: "f" }, h("span", { text: "About how many minutes it takes" }), mins),
          h("button", {
            class: "btn",
            text: "Add it to the set",
            onclick: () => {
              const part = clean({ parts: [{ text: words.value, minutes: mins.value }] })?.parts[0];
              if (!part || !("text" in part)) return change("Write what people should do first.", "#maker-text");
              if (!kept.own.some((p) => p.text === part.text)) kept.own = [{ ...part }, ...kept.own].slice(0, MOST);
              words.value = "";
              put(part, "it. It's in your ideas for next time too", "#maker-text");
            },
          }),
        ]),
      ),
      now.parts.length
        ? [
          h("label", { class: "f" }, h("span", { text: "Name it" }), name),
          h(
            "div",
            { class: "row wrap" },
            h("button", {
              class: "btn",
              text: "Copy the set",
              onclick: () => copy(text(), "Copied. Paste it into WhatsApp or a note."),
            }),
            h("button", {
              class: "btn",
              text: "Copy a link to it",
              onclick: () =>
                copy(
                  `${location.origin}/#sets/${toLink(now)}`,
                  "Link copied. It opens this set on anyone's phone, and they can change it.",
                ),
            }),
            h("button", {
              class: "btn",
              text: listed() ? "Saved" : SAVE,
              disabled: listed(),
              "data-k": "save",
              onclick: () => {
                kept.sets = [clean(now), ...kept.sets.filter((s) => !now.title || s.title !== now.title)].filter((s) =>
                  !!s
                ).slice(0, 30);
                change("Saved on this phone.", "#maker-title");
              },
            }),
            h("button", {
              class: "btn",
              text: "Start over",
              onclick: () => {
                const safe = listed();
                if (!safe) kept.sets.unshift({ ...now, title: now.title || "Not finished" });
                kept.now = { title: "", parts: [] };
                change(safe ? "" : "The one you were making is under Your sets.", "summary");
              },
            }),
          ),
        ]
        : null,
      kept.sets.length
        ? [
          h("h3", { text: "Your sets" }),
          h(
            "div",
            { class: "set-ideas" },
            kept.sets.map((s, i) =>
              h(
                "div",
                { class: "row" },
                h(
                  "button",
                  {
                    class: "set-idea",
                    onclick: () => {
                      if (now.parts.length && !listed()) kept.sets.push({ ...now, title: now.title || "Not finished" });
                      kept.now = /** @type {OwnSet} */ (clean(s));
                      change(`Opened ${s.title || "the set"}.`);
                      root.scrollIntoView({ block: "start" });
                    },
                  },
                  h("b", { text: s.title || "Swim set" }),
                  h("small", { text: `about ${minutesOf(s, pool())} min, ${plural(s.parts.length, "part")}` }),
                ),
                h("button", {
                  class: "btn sm",
                  text: "Delete",
                  "aria-label": "Delete " + (s.title || "Swim set"),
                  onclick: () => {
                    kept.sets.splice(i, 1);
                    change("Deleted.", "summary");
                  },
                }),
              )
            ),
          ),
        ]
        : null,
    );
  }
  keep();
  draw();
  return { root, draw };
}
/** @param {OwnSet} a @param {OwnSet} b */
const same = (a, b) => JSON.stringify(clean(a)) === JSON.stringify(clean(b));
