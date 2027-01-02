// @ts-check
// Photo Finish in Swim sets & drills: a race where everyone gets a head start that fits their own speed, so the newest swimmer
// and the fastest one reach the end together. The phone times each person once, then calls their names one by one. Names and
// times stay on this device, and times are never shown. swim-sets.js loads this when it's opened.
import { styled } from "./home-today.js?v=__BUILD__";
import { COUNT, signals, START } from "./home-workout.js?v=__BUILD__";
import { inWater } from "./swimmers.js?v=__BUILD__";
import { add, fill, h, plural } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ name: string, time: number | null }} Racer time is how many seconds one sprint takes them */

const STORE = "tsunami.photo_finish";
const MOST = 16;
const TOGETHER = 4; // how many people one person can time at once
const LEAD = 4; // seconds between tapping the button and the first start

/** When each person goes, in seconds after the first. The slowest goes first. People less than half a second apart go
 * together, because nobody could hear two calls that close. @param {Racer[]} racers
 * @returns {{ at: number, names: string[] }[]} */
export function starts(racers) {
  const timed = racers.filter((r) => r.time), slowest = Math.max(...timed.map((r) => r.time || 0));
  /** @type {{ at: number, names: string[] }[]} */
  const groups = [];
  for (const r of timed.sort((a, b) => (b.time || 0) - (a.time || 0))) {
    const at = slowest - (r.time || 0), last = groups.at(-1);
    if (last && at - last.at < 0.5) last.names.push(r.name);
    else groups.push({ at, names: [r.name] });
  }
  return groups;
}

/** @returns {Racer[]} */
function read() {
  try {
    const x = JSON.parse(localStorage.getItem(STORE) || "[]");
    return (Array.isArray(x) ? x : []).filter((r) => typeof r?.name === "string" && r.name).slice(0, MOST).map((r) => ({
      name: r.name.slice(0, 20),
      time: r.time > 0 && r.time < 600 ? r.time : null,
    }));
  } catch (_) {
    return []; // no storage: it lasts until the page closes
  }
}
const and = (/** @type {string[]} */ names) =>
  names.length < 3 ? names.join(" and ") : names.slice(0, -1).join(", ") + " and " + names.at(-1);

// Who is in the picture at the end. A different two each time.
const PAIRS = [["narwhal", "otter"], ["rose", "umber"], ["axolotl", "honey"], ["mint", "elf"]];

/** Says something out loud, when the phone can. It never holds up the race. @param {string} text */
function call(text) {
  try {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch (_) { /* no voice here: the screen and the beeps still say it */ }
}

/** @param {{ onBack: () => void }} options @returns {{ root: HTMLElement, draw: () => void }} */
export function photoFinish({ onBack }) {
  let racers = read(), said = "", out = true, races = 0;
  const root = h("div", { class: "swim-written photo-finish" });
  const waiting = () => racers.filter((r) => !r.time);
  function keep() {
    try {
      localStorage.setItem(STORE, JSON.stringify(racers));
    } catch (_) { /* it still works until the page closes */ }
  }
  /** @param {string} [text] @param {string} [focus] a selector */
  function change(text = "", focus = "") {
    said = text;
    keep();
    draw();
    if (focus) /** @type {HTMLElement | null} */ (root.querySelector(focus))?.focus({ preventScroll: true });
  }

  /** The whole screen, for the deck. @param {string} label @param {() => void} tick runs ten times a second */
  async function room(label, tick) {
    await styled();
    const cue = signals();
    cue.open();
    const close = () => {
      clearInterval(ticking);
      cue.close();
      try {
        speechSynthesis.cancel();
      } catch (_) { /* no voice here */ }
      page.remove();
      change("", ".btn.primary");
    };
    const body = h("div", { class: "photo-body" }), acts = h("div", { class: "home-acts" });
    const page = /** @type {HTMLDialogElement} */ (h(
      "dialog",
      {
        class: "home-class photo-room",
        "data-light": "pink",
        "aria-label": label,
        oncancel: (/** @type {Event} */ e) => {
          e.preventDefault();
          close();
        },
      },
      h("div", { class: "row" }, h("button", { class: "btn sm", text: "Leave", onclick: close })),
      body,
      acts,
    ));
    const ticking = setInterval(() => page.isConnected ? tick() : close(), 100);
    add(document.body, page);
    page.showModal();
    return { page, body, acts, cue, close };
  }
  /** Three short beeps and a long one. @param {{ beep: (hertz: number, length: number) => void }} cue */
  function counter(cue) {
    let last = LEAD + 1;
    return (/** @type {number} */ left) => {
      const s = Math.ceil(left);
      if (s < last && s <= 3) cue.beep(s > 0 ? COUNT : START, s > 0 ? 0.15 : 0.6);
      last = Math.min(last, s);
      return s;
    };
  }

  /** Times a few people at once. They start together, and each name gets a tap when that person finishes. */
  async function time() {
    const group = waiting().slice(0, TOGETHER);
    /** @type {Map<Racer, number>} */
    const done = new Map();
    let from = 0;
    /** @type {((left: number) => number) | null} */
    let count = null;
    const big = h("p", { class: "home-beat", role: "status", text: "Ready?" });
    const r = await room("Time everyone", () => {
      if (!count) return;
      const left = (from - Date.now()) / 1000;
      if (left > -1) {
        const s = count(left);
        big.textContent = s > 0 ? String(s) : "Go!";
        for (const b of names.querySelectorAll("button")) b.disabled = s > 0;
      } else if (done.size < group.length) big.textContent = "Tap each name as they finish";
    });
    const names = h(
      "div",
      { class: "photo-names" },
      group.map((x) =>
        h("button", {
          class: "btn",
          text: x.name,
          disabled: true,
          "aria-pressed": "false",
          onclick: (/** @type {Event} */ e) => {
            const b = /** @type {HTMLElement} */ (e.currentTarget);
            if (done.has(x)) done.delete(x); // tapped by mistake: they're still swimming
            else done.set(x, (Date.now() - from) / 1000);
            b.setAttribute("aria-pressed", String(done.has(x)));
            if (done.size === group.length) finished();
            else begin(true);
          },
        })
      ),
    );
    function finished() {
      big.textContent = "Got everyone";
      const more = waiting().length > group.length;
      const save = (/** @type {boolean} */ on) => () => {
        for (const [x, seconds] of done) x.time = Math.max(1, seconds);
        r.close();
        if (on) time();
      };
      fill(
        r.acts,
        h("button", { class: "btn", text: "Time them again", onclick: () => begin(false) }),
        h("button", { class: "btn primary home-go", text: more ? "Next group" : "Done", onclick: save(more) }),
      );
    }
    /** @param {boolean} going */
    function begin(going) {
      if (!going) {
        done.clear();
        count = null;
        big.textContent = "Ready?";
        for (const b of names.querySelectorAll("button")) {
          b.disabled = true;
          b.setAttribute("aria-pressed", "false");
        }
      }
      fill(
        r.acts,
        going ? h("button", { class: "btn", text: "Start again", onclick: () => begin(false) }) : h("button", {
          class: "btn primary home-go",
          text: "Start",
          onclick: () => {
            from = Date.now() + LEAD * 1000;
            count = counter(r.cue);
            begin(true);
          },
        }),
      );
    }
    fill(
      r.body,
      h("p", { text: `${and(group.map((x) => x.name))}, line up at the 2-meter line.` }),
      big,
      names,
      h("p", {
        text: "Everyone starts together and sprints to the other 2-meter line. Tapped too soon? Tap the name again.",
      }),
    );
    begin(false);
  }

  /** The race itself. */
  async function race() {
    const order = starts(racers), slowest = Math.max(...racers.map((x) => x.time || 0));
    const wait = new Map(order.flatMap((g) => g.names.map((n) => [n, g.at])));
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const big = h("p", { class: "home-beat", role: "status" }), next = h("p", { class: "photo-next" });
    const lanes = racers.map((x) => {
      const cap = h("i");
      return { x, cap, el: h("li", {}, h("b", { text: x.name }), h("span", { class: "photo-water" }, cap)) };
    }).sort((a, b) => (wait.get(a.x.name) || 0) - (wait.get(b.x.name) || 0));
    const from = Date.now() + LEAD * 1000;
    let gone = 0, called = -1, asked = false;
    const r = await room("Photo Finish", () => {
      const t = (Date.now() - from) / 1000;
      if (asked) return;
      if (gone < order.length) {
        const { at, names } = order[gone], left = at - t;
        // The name comes first, so people are ready, and the beep is when they go.
        if (out && called < gone && left < 1.4) {
          called = gone;
          call(and(names));
        }
        if (left <= 0) {
          r.cue.beep(START, 0.35);
          r.page.dataset.beat = "work";
          big.textContent = and(names) + ", go!";
          gone++;
        } else if (!gone) {
          const s = count(left);
          big.textContent = and(names) + (s > 0 ? ` in ${s}` : "");
        }
        next.textContent = gone < order.length ? "Next: " + and(order[gone].names) : "Everyone's in!";
      }
      for (const { x, cap } of lanes) {
        const done = Math.min(1, Math.max(0, (t - (wait.get(x.name) || 0)) / (x.time || 1)));
        const at = (calm ? Number(done > 0) : done) * 100;
        cap.style.left = `calc(${at}% - ${at / 100} * var(--cap))`;
      }
      if (gone === order.length && t > slowest * 0.8) ask();
    });
    const count = counter({ beep: (hertz, length) => hertz === COUNT && r.cue.beep(hertz, length) });
    /** Near the end, the names turn into buttons. */
    function ask() {
      asked = true;
      big.textContent = "Who got there first?";
      fill(
        r.body,
        big,
        h(
          "div",
          { class: "photo-names" },
          lanes.map(({ x }) => h("button", { class: "btn", text: x.name, onclick: () => won(x) })),
          h("button", { class: "btn wide", text: "Too close to call", onclick: () => won(null) }),
        ),
      );
    }
    /** @param {Racer | null} x */
    function won(x) {
      if (x) { // they're faster than we thought, so they wait a little longer next time
        x.time = Math.max(1, Math.min(x.time || 1, (Date.now() - from) / 1000 - (wait.get(x.name) || 0)));
        keep();
      }
      r.page.dataset.beat = "done";
      big.textContent = x ? `${x.name}!` : "A photo finish!";
      if (out) call(x ? `${x.name} wins!` : "It's a photo finish!");
      fill(
        r.body,
        big,
        h(
          "figure",
          { class: "photo-print" },
          inWater(PAIRS[races++ % PAIRS.length].map((who) => ({ who, move: "jump" }))),
          h("figcaption", { text: x ? "First one there, by a whisker" : "Everybody wins" }),
        ),
        h("p", {
          text: x ? "They start a little later in the next race." : "Get in close, and take a real one.",
        }),
      );
      fill(
        r.acts,
        h("button", { class: "btn", text: "Done", onclick: r.close }),
        h("button", {
          class: "btn primary home-go",
          text: "Race again",
          onclick: () => {
            r.close();
            race();
          },
        }),
      );
    }
    // Room for the longest words each line will show, so the lanes under them never move.
    const holds = (/** @type {HTMLElement} */ line, /** @type {string[]} */ texts) =>
      h(
        "div",
        { class: "photo-holds" },
        line,
        [...new Set(texts)].map((text) =>
          h(line.tagName.toLowerCase(), { class: line.className, "aria-hidden": "true", text })
        ),
      );
    const calls = order.map((g) => and(g.names));
    fill(
      r.body,
      holds(big, [`${calls[0]} in ${LEAD}`, ...calls.map((c) => c + ", go!")]),
      holds(next, ["Everyone's in!", ...calls.map((c) => "Next: " + c)]),
      h("ol", { class: "photo-lanes" }, lanes.map((l) => l.el)),
      racers.length > 8 ? null : inWater(PAIRS[races % PAIRS.length].map((who) => ({ who, move: "sprint" }))),
    );
  }

  function draw() {
    const left = waiting().length, ready = racers.length > 1 && !left;
    const name = /** @type {HTMLInputElement} */ (h("input", {
      id: "photo-name",
      maxlength: "20",
      autocomplete: "off",
      enterkeyhint: "done",
    }));
    fill(
      root,
      h("button", { class: "btn sm", text: "← Ready-made sets", onclick: onBack }),
      h("h3", { text: "Photo Finish" }),
      h("p", {
        text:
          "A race where everyone gets a head start that fits their own speed, so the newest swimmer and the fastest one reach the end together.",
      }),
      h(
        "article",
        { class: "set-card" },
        h("h4", { text: "1. Who's racing?" }),
        h(
          "form",
          {
            class: "photo-add",
            onsubmit: (/** @type {Event} */ e) => {
              e.preventDefault();
              const text = name.value.trim();
              if (!text) return change("Write a name first.", "#photo-name");
              if (racers.some((r) => r.name.toLowerCase() === text.toLowerCase())) {
                return change(`${text} is already in. Add a last initial if there are two.`, "#photo-name");
              }
              if (racers.length >= MOST) return change(`A race can have up to ${MOST} people.`, "#photo-name");
              racers.push({ name: text, time: null });
              change(`${text} is in.`, "#photo-name");
            },
          },
          h("label", { for: "photo-name", text: "Name or nickname" }),
          h("div", { class: "row" }, name, h("button", { class: "btn", text: "Add" })),
        ),
        h("p", { role: "status", class: "muted", id: "photo-said", text: said }),
        racers.length
          ? h(
            "ul",
            { class: "photo-who" },
            racers.map((r) =>
              h(
                "li",
                {},
                h("span", {}, r.name, r.time ? h("small", { class: "muted", text: " ✓ timed" }) : null),
                h("button", {
                  class: "btn sm",
                  text: "✕",
                  "aria-label": `Remove ${r.name}`,
                  onclick: () => {
                    racers = racers.filter((x) => x !== r);
                    change(`${r.name} is out.`, "#photo-name");
                  },
                }),
              )
            ),
          )
          : null,
        h("p", { class: "muted", text: "Names and times stay on this phone, and nobody's time is shown." }),
      ),
      h(
        "article",
        { class: "set-card" },
        h("h4", { text: "2. Time everyone once" }),
        h("p", {
          text:
            `Everyone swims one sprint, up to ${TOGETHER} people at a time. Start at the 2-meter line, and tap each name when they get to the other one.`,
        }),
        h("button", {
          class: "btn" + (left ? " primary" : ""),
          text: !racers.length || left ? "Start timing" : "Time everyone again",
          disabled: !racers.length,
          onclick: () => {
            if (!left) { for (const r of racers) r.time = null; }
            time();
          },
        }),
      ),
      h(
        "article",
        { class: "set-card" },
        h("h4", { text: "3. Race" }),
        h("p", {
          text: ready
            ? "Line up at the 2-meter line. When you hear your name, get ready. Go on the beep."
            : racers.length < 2
            ? "Add at least two people first."
            : `${plural(left, "person").replace("persons", "people")} still ${left === 1 ? "needs" : "need"} a time.`,
        }),
        h(
          "label",
          { class: "row" },
          h("input", {
            type: "checkbox",
            checked: out,
            onchange: (/** @type {any} */ e) => (out = e.target.checked),
          }),
          "Say the names out loud",
        ),
        h("button", {
          class: "btn" + (ready ? " primary" : ""),
          text: "Start the race",
          disabled: !ready,
          onclick: race,
        }),
      ),
      racers.length
        ? h("button", {
          class: "btn sm",
          text: "Clear everyone",
          onclick: () => {
            racers = [];
            change("Everyone is cleared.", "#photo-name");
          },
        })
        : null,
    );
  }
  draw();
  return { root, draw };
}
