// @ts-check
// The guided workout on Train at home: one exercise at a time with its drawing moving, the sets counted, and a clock
// for holds and rests.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { GEAR, version } from "./home-gear.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const REST = 45, POWER_REST = 60, READY = 5;
/** @typedef {{ kind: string, id: string, title: string, part: string, amount: string, set?: number, sets?: number,
 *   seconds?: number, auto?: boolean, side?: number }} Step */

/** A session as a list of things to do one after another. @param {any} plan @param {string} [gear] @returns {Step[]} */
export function steps(plan, gear) {
  /** @type {Step[]} */
  const list = [];
  for (const part of plan.parts) {
    for (const item of part.items) {
      const x = version(item.id, gear), base = { id: item.id, title: x.name, part: part.title, amount: item.amount };
      const rounds = /^(\d+) rounds of (\d+) seconds hard, (\d+) seconds easy$/.exec(item.amount);
      const timed = /^(\d+) (second|minute)s?/.exec(item.amount);
      if (rounds) {
        const [, n, hard, easy] = rounds.map(Number);
        for (let i = 1; i <= n; i++) {
          list.push({ ...base, kind: "work", set: i, sets: n, amount: "Go hard", seconds: hard, auto: i > 1 });
          if (i < n) list.push({ ...base, kind: "rest", amount: "Keep moving easily", seconds: easy });
        }
      } else {
        for (let set = 1; set <= item.sets; set++) {
          const seconds = timed ? Number(timed[1]) * (timed[2] === "minute" ? 60 : 1) : undefined;
          const sides = seconds && / each /.test(item.amount) ? [1, 2] : [0];
          for (const side of sides) list.push({ ...base, kind: "work", set, sets: item.sets, seconds, side });
          const last = set === item.sets;
          if (part.title === "Main work" || !last) {
            list.push({ ...base, kind: "rest", amount: "Rest", seconds: x.group === "power" ? POWER_REST : REST });
          }
        }
      }
    }
  }
  while (list.at(-1)?.kind === "rest") list.pop();
  return list;
}

/** Beeps, and a screen that stays on, for anything here that runs on a clock. open() has to come from a tap. */
export function signals() {
  /** @type {AudioContext | null} */ let audio = null;
  /** @type {any} */ let awake = null;
  let closed = false;
  async function stayAwake() {
    try {
      if (!awake || awake.released) awake = await navigator.wakeLock.request("screen");
      if (closed) awake.release();
    } catch (_) { /* the phone may still dim */ }
  }
  try { // on an iPhone, so the beeps play over someone's own music and never stop it
    /** @type {any} */ (navigator).audioSession.type = "ambient";
  } catch (_) { /* other phones mix sounds anyway */ }
  return {
    on: true,
    open() { // phones only allow sound that starts from a tap
      stayAwake();
      try {
        audio ??= new (globalThis.AudioContext || /** @type {any} */ (globalThis).webkitAudioContext)();
        if (audio?.state !== "running") audio?.resume();
      } catch (_) { /* no sound here: the clock still shows */ }
    },
    /** @param {number} hertz @param {number} length */
    beep(hertz, length) {
      if (!this.on || audio?.state !== "running") return;
      const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime;
      tone.frequency.value = hertz;
      volume.gain.setValueAtTime(0.4, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + length);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + length);
    },
    close() {
      closed = true;
      awake?.release?.().catch(() => {});
      audio?.close().catch(() => {});
      audio = null;
    },
  };
}

export const clock = (s) => (s >= 60 ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : String(s));

/** @param {{ plan: any, live: import("./home-log.js").Live, gear: import("./home-gear.js").Gear, words: (id: string) => any[],
 *   last: (id: string) => string, onChange: () => void, onDone: () => void, onStop: () => void }} options */
export function workout({ plan, live, gear, words, last, onChange, onDone, onStop }) {
  const list = steps(plan, gear);
  live.step = Math.min(Math.max(0, live.step | 0), list.length - 1);
  let endsAt = 0, left = 0, ticking = 0, ready = false, beeped = 0;
  const cue = signals();
  const root = h("section", { class: "home-now", id: "home-workout", "aria-label": "Workout" });
  const face = h("div", { class: "home-clock", role: "timer", "aria-label": "Time left" });
  const label = h("p", { class: "muted", role: "status" });

  function halt() {
    clearInterval(ticking);
    ticking = 0;
    endsAt = 0;
  }
  function leave() {
    halt();
    cue.close();
  }
  /** @param {number} seconds */
  function count(seconds) {
    left = seconds * 1000;
    endsAt = Date.now() + left;
    beeped = 0;
    ticking ||= setInterval(tick, 200);
  }
  function tick() {
    if (!root.isConnected) return leave();
    left = endsAt - Date.now();
    const s = Math.ceil(left / 1000);
    if (left > 0) {
      if (s <= 3 && s !== beeped) {
        beeped = s;
        cue.beep(660, 0.15);
      }
      face.textContent = clock(s);
      return;
    }
    cue.beep(880, 0.6);
    navigator.vibrate?.(200);
    if (ready) { // get set, then go
      ready = false;
      count(list[live.step].seconds || 0);
      face.textContent = clock(list[live.step].seconds || 0);
      label.textContent = "Go";
      return;
    }
    go(live.step + 1);
  }
  /** @param {number} to */
  function go(to) {
    halt();
    ready = false;
    left = 0; // a clock paused on the last step isn't this step's
    if (to >= list.length) {
      leave();
      return onDone();
    }
    live.step = Math.max(0, to);
    onChange();
    const step = list[live.step];
    if (step.kind === "rest" || step.auto) count(step.seconds || 0);
    draw();
    root.querySelector("h3")?.focus({ preventScroll: true });
  }
  function start() {
    cue.open();
    ready = true;
    count(READY);
    draw();
  }
  function pause() {
    left = Math.max(0, endsAt - Date.now());
    halt();
    draw();
  }
  function carryOn() {
    cue.open();
    endsAt = Date.now() + left;
    ticking ||= setInterval(tick, 200);
    draw();
  }

  function draw() {
    const step = list[live.step], x = version(step.id, gear);
    const resting = step.kind === "rest", upcoming = list.slice(live.step + 1).find((s) => s.kind === "work");
    const running = !!ticking, paused = !running && left > 0;
    const shown = resting && upcoming ? upcoming : step;
    const rest = resting && step.amount === "Rest";
    face.textContent = clock(running || paused ? Math.max(0, Math.ceil(left / 1000)) : step.seconds || 0);
    label.textContent = ready ? "Get into position" : step.side ? (step.side === 1 ? "First side" : "Other side") : "";
    const main = running
      ? h("button", { class: "btn home-go", text: "Pause", onclick: pause })
      : paused
      ? h("button", { class: "btn primary home-go", text: "Resume", onclick: carryOn })
      : step.seconds
      ? h("button", {
        class: "btn primary home-go",
        text: "Start " + clock(step.seconds) + (step.seconds < 60 ? " s" : ""),
        onclick: start,
      })
      : h("button", {
        class: "btn primary home-go",
        text: "Set done",
        onclick: () => {
          cue.open();
          go(live.step + 1);
        },
      });
    const reps = shown.part === "Main work" && x.group !== "power" ? shown.id : null, before = reps && last(reps);
    fill(
      root,
      h(
        "div",
        { class: "row sets-top" },
        h("button", {
          class: "btn sm",
          text: "Leave",
          onclick: () => {
            leave();
            onStop();
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Sound",
          "aria-pressed": String(cue.on),
          onclick: (e) => {
            cue.on = !cue.on;
            e.currentTarget.setAttribute("aria-pressed", String(cue.on));
          },
        }),
      ),
      h(
        "div",
        {
          class: "home-bar",
          role: "progressbar",
          "aria-label": "Workout",
          "aria-valuemin": "0",
          "aria-valuemax": "100",
          "aria-valuenow": String(Math.round(live.step / list.length * 100)),
        },
        h("i", { style: "width:" + Math.round(live.step / list.length * 100) + "%" }),
      ),
      h("p", { class: "muted", text: rest ? "Rest. Next up:" : step.part }),
      h("h3", { tabIndex: -1, text: shown.title }),
      h(
        "div",
        { class: "row between" },
        h("p", { class: "home-amount", text: resting && !rest ? step.amount : shown.amount }),
        (shown.sets || 0) > 1
          ? h(
            "div",
            { class: "home-dots", role: "img", "aria-label": "Set " + shown.set + " of " + shown.sets },
            Array.from({ length: shown.sets || 0 }, (_, i) => h("i", { class: i < (shown.set || 0) ? "on" : "" })),
          )
          : null,
      ),
      step.seconds || ready ? [face, label] : null,
      exerciseArt(version(shown.id, gear).art, shown.title, { moving: true }),
      ...words(shown.id),
      reps
        ? h(
          "label",
          { class: "f" },
          "Reps or weight (optional)",
          h("input", {
            value: live.sets[reps] || "",
            maxLength: 60,
            placeholder: before || GEAR[gear].log,
            oninput: (e) => {
              live.sets[reps] = e.currentTarget.value;
              onChange();
            },
          }),
          before ? h("span", { class: "muted", text: "Last time: " + before }) : null,
        )
        : null,
      h(
        "div",
        { class: "home-acts" },
        main,
        h(
          "div",
          { class: "row between" },
          live.step ? h("button", { class: "btn sm", text: "Back", onclick: () => go(live.step - 1) }) : h("span"),
          h("button", { class: "btn sm", text: rest ? "Skip rest" : "Skip", onclick: () => go(live.step + 1) }),
        ),
      ),
    );
  }
  draw();
  return root;
}
