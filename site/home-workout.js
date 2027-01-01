// @ts-check
// The guided workout on Train at home: one exercise at a time with its drawing moving, the sets counted, and a clock
// for holds and rests.
import { pictureOf } from "./exercise-art.js?v=__BUILD__";
import { GEAR, version } from "./home-gear.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const REST = 60, READY = 5;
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
            list.push({ ...base, kind: "rest", amount: "Rest", seconds: REST });
          }
        }
      }
    }
  }
  while (list.at(-1)?.kind === "rest") list.pop();
  return list;
}

/** One beep. It holds its level before it fades: one that fades from the start is gone in a fortieth of a second, and
 * nobody hears it over a song. The stretches get a softer one.
 * @param {BaseAudioContext} audio @param {number} hertz @param {number} length in seconds @param {boolean} [soft] */
export function tone(audio, hertz, length, soft = false) {
  const note = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime, end = at + length;
  const level = soft ? 0.4 : 0.6;
  note.type = soft ? "sine" : "square"; // a square note carries further from a phone's small speaker
  note.frequency.value = hertz;
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(level, at + 0.01);
  volume.gain.setValueAtTime(level, end - length / 3);
  volume.gain.linearRampToValueAtTime(0, end);
  note.connect(volume).connect(audio.destination);
  note.start(at);
  note.stop(end);
}
/** Whether silent mode can mute the beeps here: iPhones and iPads. */
export const canMute = () => "audioSession" in navigator && navigator.maxTouchPoints > 0;

/** Beeps, and a screen that stays on, for anything here that runs on a clock. open() has to come from a tap.
 * @param {{ soft?: boolean, silent?: boolean }} [how] soft: for the stretches. silent: play in an iPhone's silent mode too,
 *   which stops the music on that phone, because a web page can't have both. */
export function signals({ soft = false, silent = false } = {}) {
  /** @type {AudioContext | null} */ let audio = null;
  /** @type {any} */ let awake = null;
  let closed = false, stale = false;
  async function stayAwake() {
    try {
      if (!awake || awake.released) awake = await navigator.wakeLock.request("screen");
      if (closed) awake.release();
    } catch (_) { /* the phone may still dim */ }
  }
  try { // on an iPhone, so the beeps play over someone's own music and never stop it
    /** @type {any} */ (navigator).audioSession.type = silent ? "playback" : "ambient";
  } catch (_) { /* other phones mix sounds anyway */ }
  function turnOn() {
    try {
      if (stale) audio?.close().catch(() => {});
      if (stale || !audio) {
        audio = new (globalThis.AudioContext || /** @type {any} */ (globalThis).webkitAudioContext)();
      }
      stale = false;
      if (audio.state !== "running") audio.resume().catch(() => {});
    } catch (_) { /* no sound here: the clock still shows */ }
  }
  // After someone has been in their music app, an iPhone can keep a page silent while it says the sound is on. Turning it
  // off and on often helps. Starting over always does, but only a tap may do that, so the next tap anywhere does it.
  function back() {
    if (document.visibilityState !== "visible" || !audio) return;
    stale = true;
    audio.suspend().then(() => audio?.resume()).catch(() => {});
  }
  const tapped = () => audio && (stale || audio.state !== "running") && turnOn();
  return {
    on: true,
    open() { // phones only allow sound that starts from a tap
      stayAwake();
      turnOn();
      document.addEventListener("visibilitychange", back);
      document.addEventListener("click", tapped, true);
    },
    /** A recording, such as a whistle (whistle-sound.js). @param {(audio: AudioContext) => Promise<AudioBuffer>} make */
    async play(make) {
      if (!this.on || !audio) return;
      const now = audio, [sound] = await Promise.all([make(now), now.state === "running" ? null : now.resume()]);
      if (now !== audio) return; // closed while it loaded
      const note = now.createBufferSource();
      note.buffer = sound;
      note.connect(now.destination);
      note.start();
    },
    /** @param {number} hertz @param {number} length */
    beep(hertz, length) {
      if (!this.on || !audio) return;
      if (audio.state === "running") return tone(audio, hertz, length, soft);
      const asked = Date.now(); // just opened, or stopped by a call: a beep that comes late would be wrong
      audio.resume().then(() => audio && Date.now() - asked < 700 && tone(audio, hertz, length, soft)).catch(() => {});
    },
    close() {
      closed = true;
      document.removeEventListener("visibilitychange", back);
      document.removeEventListener("click", tapped, true);
      awake?.release?.().catch(() => {});
      audio?.close().catch(() => {});
      audio = null;
    },
  };
}

/** "Hear the beeps", and on an iPhone what to do about silent mode, for the page before anything with beeps.
 * @param {{ silent: boolean }} saved @param {(focus: string) => void} changed @param {boolean} [soft] */
export function beepCheck(saved, changed, soft = false) {
  const pick = (text, silent) =>
    h("button", {
      text,
      "aria-pressed": String(saved.silent === silent),
      onclick: () => {
        saved.silent = silent;
        changed(text);
      },
    });
  return h(
    "div",
    { class: "home-beeps" },
    canMute()
      ? [
        h(
          "div",
          { class: "seg home-tabs", role: "group", "aria-label": "When the beeps play" },
          pick("Over my music", false),
          pick("In silent mode too", true),
        ),
        h("p", {
          class: "muted",
          text: saved.silent
            ? "You'll hear the beeps in silent mode, but they stop music playing on this device."
            : "Silent mode mutes the beeps. Turn it off to hear them.",
        }),
      ]
      : null,
    h("button", {
      class: "btn sm",
      text: "Hear the beeps",
      onclick: () => {
        const cue = signals({ soft, silent: saved.silent });
        cue.open();
        cue.beep(COUNT, 0.15);
        setTimeout(() => cue.beep(START, 0.6), 700);
        setTimeout(() => cue.close(), 2000);
      },
    }),
  );
}
/** How high each beep is: the last three seconds, start, stop, and halfway. */
export const COUNT = 880, START = 1320, STOP = 660, HALF = 1047;

export const clock = (s) => (s >= 60 ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : String(s));

/** One session of the 12 weeks, on the same full screen as a class (home-class.js).
 * @param {{ plan: any, live: import("./home-log.js").Live, gear: import("./home-gear.js").Gear, light: string, silent?: boolean,
 *   level: () => string, levels: () => Element, words: (id: string) => any[], last: (id: string) => string, onChange: () => void,
 *   onDone: () => void, onStop: () => void }} options */
export function workout({ plan, live, gear, light, silent, level, levels, words, last, onChange, onDone, onStop }) {
  const list = steps(plan, gear);
  live.step = Math.min(Math.max(0, live.step | 0), list.length - 1);
  const name = (step) => step.part + step.id, moves = [...new Set(list.map(name))];
  let endsAt = 0, left = 0, ticking = 0, ready = false, beeped = 0;
  const cue = signals({ silent });
  const root = /** @type {HTMLDialogElement} */ (h("dialog", {
    class: "home-class home-workout",
    id: "home-workout",
    "aria-label": plan.title,
    "data-light": light,
    oncancel: (e) => {
      e.preventDefault();
      stop();
    },
  }));
  const face = h("div", { class: "home-clock", role: "timer", "aria-label": "Time left" });
  const says = h("p", { class: "home-says", role: "status" });

  function stop() {
    leave();
    onStop();
  }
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
        cue.beep(COUNT, 0.15);
      }
      face.textContent = clock(s);
      return;
    }
    cue.beep(START, 0.6);
    navigator.vibrate?.(200);
    if (ready) { // get set, then go
      ready = false;
      count(list[live.step].seconds || 0);
      face.textContent = clock(list[live.step].seconds || 0);
      return draw();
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
    const upcoming = list.slice(live.step + 1).find((s) => s.kind === "work");
    const rest = step.kind === "rest" && step.amount === "Rest", easy = step.kind === "rest" && !rest;
    const running = !!ticking, paused = !running && left > 0, shown = rest && upcoming ? upcoming : step;
    const side = step.side ? (step.side === 1 ? "First side. " : "Other side. ") : "";
    const count = /^(\d+)(?: (each .+))?$/.exec(step.amount), timed = !!step.seconds;
    root.dataset.beat = ready ? "ready" : rest ? "rest" : easy ? "easy" : "work";
    face.textContent = !timed
      ? count ? count[1] : step.amount
      : clock(running || paused ? Math.max(0, Math.ceil(left / 1000)) : step.seconds || 0);
    face.classList.toggle("words", !timed && !count);
    says.textContent = ready
      ? "Get into position."
      : rest
      ? "Next, " + (shown.id === list[live.step - 1]?.id
        ? "the same again"
        : shown.title[0].toLowerCase() + shown.title.slice(1)) +
        "."
      : easy
      ? "Keep moving, gently."
      : side + (timed ? running ? "" : "Press start when you're in position." : "Tap Set done when you finish.");
    const main = running
      ? h("button", { class: "btn primary home-go", text: "Pause", onclick: pause })
      : paused
      ? h("button", { class: "btn primary home-go", text: "Resume", onclick: carryOn })
      : timed
      ? h("button", {
        class: "btn primary home-go",
        text: "Start " + clock(step.seconds || 0) + ((step.seconds || 0) < 60 ? " s" : ""),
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
        { class: "home-board" },
        h(
          "div",
          { class: "row sets-top" },
          h("button", { class: "btn sm", text: "Leave", onclick: stop }),
          h("button", {
            class: "btn sm",
            text: "Beeps",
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
        h(
          "div",
          { class: "row between" },
          h("b", { text: shown.part }),
          (shown.sets || 0) > 1
            ? h(
              "div",
              { class: "home-dots", role: "img", "aria-label": "Set " + shown.set + " of " + shown.sets },
              Array.from({ length: shown.sets || 0 }, (_, i) => h("i", { class: i < (shown.set || 0) ? "on" : "" })),
            )
            : h("span", { text: "Exercise " + (moves.indexOf(name(shown)) + 1) + " of " + moves.length }),
        ),
        h("p", {
          class: "home-beat",
          text: paused ? "Paused" : ready ? "Get ready" : rest ? "Rest" : easy ? "Easy" : running ? "Go" : "Your turn",
        }),
        face,
        h("p", {
          class: "home-until",
          text: easy
            ? "until you go again"
            : count && !ready && !rest && !timed
            ? "reps" + (count[2] ? ", " + count[2] : "")
            : "",
        }),
        says,
      ),
      h(
        "div",
        { class: "home-side" },
        h(
          "div",
          { class: "home-stage" },
          h("h3", { tabIndex: -1, text: shown.title }),
          h("p", { class: "home-soon", text: rest ? "Up next. Just watch for now." : "Don't start yet." }),
          pictureOf(version(shown.id, gear), level(), { moving: true }),
          words(shown.id),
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
              before ? h("span", { text: "Last time: " + before }) : null,
            )
            : null,
        ),
        levels(),
      ),
      h(
        "div",
        { class: "home-acts" },
        h("button", { class: "btn", text: "Back", onclick: () => go(live.step - 1) }),
        main,
        h("button", { class: "btn", text: "Skip", onclick: () => go(live.step + 1) }),
      ),
    );
  }
  draw();
  root.addEventListener("level", draw);
  // It covers the whole screen once it is on the page.
  queueMicrotask(() => root.isConnected && root.showModal());
  return root;
}
