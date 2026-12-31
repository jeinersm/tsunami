// @ts-check
// Runs a timed class on Train at home. It never waits for a tap: the clock moves everyone from station to station, the
// room changes color, a beat plays and a voice coaches. It covers the whole screen. With friends, one screen shows all the
// stations at once.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { beat as houseBeat } from "./home-beat.js?v=__BUILD__";
import { timeline } from "./home-classes.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { clock, signals } from "./home-workout.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const LEVELS = ["Easier", "Standard", "Harder"];
// What the coach says halfway through a station.
const COACH = [
  "Halfway. You look incredible.",
  "Shoulders away from your ears.",
  "Keep breathing. It's free.",
  "Soft knees. Strong everything else.",
  "If your form goes, slow down. If your face goes, that's fine.",
  "Unclench your jaw. And your hands.",
  "Halfway. Quitting now would be rude.",
  "Long neck. Main character posture.",
  "Smaller and cleaner beats bigger and messy.",
  "Chest up. Somebody might be looking.",
  "The other team should be worried.",
  "Halfway. Next half, same drama.",
];
const CALM = ["Breathe out slowly.", "Let your shoulders drop.", "Nowhere to be.", "Ease off if it pinches."];
const KEYS = { red: 0, blue: 3, purple: -2, pink: 5, teal: 1 };

/** @param {{ cls: import("./home-classes.js").Class, group: boolean, level: string, music: boolean,
 *   art: (id: string) => string, tell: (id: string, level: string) => string, onLevel: (level: string) => void,
 *   onDone: (minutes: number) => void, onStop: (minutes: number) => void }} options */
export function runClass({ cls, group, level, music, art, tell, onLevel, onDone, onStop }) {
  const beats = timeline(cls), total = beats.reduce((sum, b) => sum + b.seconds, 0);
  const cue = signals(), voices = globalThis.speechSynthesis;
  let at = 0, left = beats[0].seconds * 1000, endsAt = Date.now() + left, beeped = 0, halved = false, warned = false;
  let voice = true, quiet = 0, ticking = setInterval(tick, 200);
  /** @type {ReturnType<typeof houseBeat> | null} */ let track = null;

  const face = h("div", { class: "home-clock", role: "timer", "aria-label": "Time left" });
  const toGo = h("span");
  const where = h("b");
  const says = h("p", { class: "home-says", role: "status" });
  const stage = h("div", { class: "home-stage" });
  const bar = h("i");
  const pauseButton = h("button", {
    class: "btn primary home-go",
    text: "Pause",
    onclick: () => ticking ? pause() : on(),
  });
  const toggle = (text, now, set) =>
    h("button", {
      class: "btn sm",
      text,
      "aria-pressed": String(now),
      onclick: (e) => {
        now = !now;
        e.currentTarget.setAttribute("aria-pressed", String(now));
        set(now);
      },
    });
  const versions = h(
    "div",
    { class: "seg three", role: "group", "aria-label": "Version of each exercise" },
    LEVELS.map((text) =>
      h("button", {
        text,
        "aria-pressed": String(text === level),
        onclick: () => {
          level = text;
          for (const b of versions.children) b.setAttribute("aria-pressed", String(b.textContent === level));
          onLevel(level);
          picture();
        },
      })
    ),
  );
  const root = /** @type {HTMLDialogElement} */ (h(
    "dialog",
    {
      class: "home-class",
      id: "home-class",
      "aria-label": cls.name,
      "data-light": cls.light,
      oncancel: (e) => {
        e.preventDefault();
        end(onStop);
      },
    },
    h(
      "div",
      { class: "home-board" },
      h(
        "div",
        { class: "row sets-top" },
        h("button", { class: "btn sm", text: "Leave", onclick: () => end(onStop) }),
        h(
          "div",
          { class: "row" },
          toggle("Beat", music, (yes) => {
            music = yes;
            sound();
          }),
          toggle("Voice", voice, (yes) => {
            voice = yes;
            if (!yes) hush();
          }),
          toggle("Beeps", cue.on, (yes) => cue.on = yes),
        ),
      ),
      h("div", { class: "home-bar", "aria-hidden": "true" }, bar),
      h("div", { class: "row between" }, where, toGo),
      face,
      says,
    ),
    h("div", { class: "home-side" }, stage, versions),
    h(
      "div",
      { class: "home-acts" },
      h("button", { class: "btn", text: "Back", onclick: () => go(Math.max(0, at - 1)) }),
      pauseButton,
      h("button", { class: "btn", text: "Skip", onclick: () => go(at + 1) }),
    ),
  ));

  /** The beat follows the class: it drops for the work, thins out for a rest and goes soft for the cool-down. */
  function sound() {
    const context = cue.context();
    if (!music || !ticking || !context) return void track?.stop();
    track ??= houseBeat(context, { tempo: cls.tempo, key: KEYS[cls.light] });
    const now = beats[at], calm = !cls.tempo || cls.blocks[now.block].title === "Cool-down";
    track.mood(calm ? "calm" : now.kind === "work" ? "work" : "rest");
    track.start();
  }
  const hush = () => {
    voices?.cancel();
    track?.duck(false);
  };
  /** Says it out loud, and shows it for anyone who can't hear it. @param {string} text */
  function say(text) {
    says.textContent = text;
    if (!voice || !voices) return;
    voices.cancel();
    const words = new SpeechSynthesisUtterance(text);
    words.lang = "en-US";
    track?.duck(true);
    clearTimeout(quiet);
    // Some phones never say that they've finished talking.
    quiet = setTimeout(() => track?.duck(false), 1200 + text.length * 75);
    words.onend = () => {
      if (voices.speaking) return;
      clearTimeout(quiet);
      track?.duck(false);
    };
    voices.speak(words);
  }
  const past = () =>
    beats.slice(0, at).reduce((sum, b) => sum + b.seconds, 0) + beats[at].seconds - Math.max(0, left) / 1000;
  function stop() {
    clearInterval(ticking);
    ticking = 0;
    clearTimeout(quiet);
    hush();
    track?.stop();
  }
  /** @param {(minutes: number) => void} then */
  function end(then) {
    stop();
    cue.close();
    then(Math.round(past() / 60));
  }
  function pause() {
    left = endsAt - Date.now();
    stop();
    pauseButton.textContent = "Carry on";
    picture();
  }
  function on() {
    cue.open();
    endsAt = Date.now() + left;
    ticking = setInterval(tick, 200);
    pauseButton.textContent = "Pause";
    sound();
    picture();
  }
  function tick() {
    if (!root.isConnected) { // the page moved on without it
      stop();
      return cue.close();
    }
    left = endsAt - Date.now();
    const s = Math.ceil(left / 1000), beat = beats[at];
    if (left <= 0) {
      cue.beep(880, 0.6);
      return go(at + 1);
    }
    if (s <= 3 && s !== beeped) {
      beeped = s;
      cue.beep(660, 0.15);
    }
    if (beat.kind === "work") coach(beat, s);
    times(s);
  }
  /** What's said during a station. @param {import("./home-classes.js").Beat} beat @param {number} s seconds left */
  function coach(beat, s) {
    const calm = !cls.tempo || cls.blocks[beat.block].title === "Cool-down";
    if (!halved && s <= beat.seconds / 2) {
      halved = true;
      const sides = together() ? beat.half : beats.some((b) => b.block === beat.block && b.half);
      if (sides) {
        cue.beep(740, 0.3);
        say(together() ? "Switch sides" : "Halfway. Switch sides if your exercise has two.");
      } else if (beat.seconds >= 30 && !beat.count) {
        const lines = calm ? CALM : COACH;
        say(lines[(first + at) % lines.length]);
      }
    } else if (!warned && !calm && beat.seconds >= 40 && s <= 10) {
      warned = true;
      say("Ten seconds.");
    }
  }
  const first = Math.floor(Math.random() * COACH.length);
  /** @param {number} s */
  function times(s) {
    face.textContent = clock(s);
    toGo.textContent = clock(Math.max(0, Math.ceil(total - past()))) + " to go";
  }
  /** @param {number} to */
  function go(to) {
    if (to >= beats.length) {
      at = beats.length - 1;
      left = 0;
      return end(onDone);
    }
    at = to;
    left = beats[at].seconds * 1000;
    endsAt = Date.now() + left;
    beeped = 0;
    halved = warned = false;
    draw();
  }

  const together = () => !group || !!cls.blocks[beats[at].block].together;
  /** The exercise, or all of them when people are spread out. The drawings hold still while the class is paused. */
  function picture() {
    const id = beats[at].id, name = EXERCISES[id].name, moving = !!ticking;
    fill(
      stage,
      together()
        ? [h("h3", { text: name }), exerciseArt(art(id), name, { moving }), h("p", { text: tell(id, level) })]
        : h(
          "ol",
          { class: "home-stations" },
          cls.blocks[beats[at].block].stations.map((id, i) => station(id, i, moving)),
        ),
    );
  }
  /** One station, when people are spread across all of them. @param {string} id @param {number} i @param {boolean} moving */
  const station = (id, i, moving) =>
    h(
      "li",
      {},
      h("b", { text: i + 1 + ". " + EXERCISES[id].name }),
      exerciseArt(art(id), EXERCISES[id].name, { moving }),
      h("p", { text: tell(id, level) }),
    );
  function draw() {
    const beat = beats[at], block = cls.blocks[beat.block], spread = !together();
    root.dataset.beat = beat.kind;
    bar.setAttribute("style", "width:" + Math.round(past() / total * 100) + "%");
    times(beat.seconds);
    where.textContent = block.title +
      (block.rounds > 1
        ? ", round " + beat.round + " of " + block.rounds
        : spread
        ? ""
        : ", " + (beat.station + 1) + " of " + block.stations.length);
    // With friends the stations don't change within a block, so the drawings stay up and only the words change.
    const shown = spread ? "block " + beat.block : beat.id + beat.block;
    if (stage.dataset.shown !== shown || !ticking) picture();
    stage.dataset.shown = shown;
    sound();
    say(beat.kind === "work" ? goLine(beat, spread) : nextLine(beat, block, spread));
  }
  /** @param {import("./home-classes.js").Beat} beat @param {boolean} spread */
  function goLine(beat, spread) {
    if (spread) return "Go";
    return beat.count ? "Go, and count your reps." : beat.half ? "Go. First side" : "Go";
  }
  /** @param {import("./home-classes.js").Beat} beat @param {import("./home-classes.js").Block} block @param {boolean} spread */
  function nextLine(beat, block, spread) {
    const name = EXERCISES[beat.id].name, opens = !beat.station && beat.round === 1;
    const next = beats[at + 1];
    return [
      beat.kind === "ready" ? "Welcome to " + cls.name + "." : beat.kind === "water" ? "Get some water." : "",
      spread
        ? opens ? "Pick a station each." : "Everyone move one station on."
        : (beat.kind === "ready" ? "First up, " : "Next, ") +
          (/^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name) + ".",
      opens ? block.say : block.rounds > 1 && beat.round === block.rounds && !beat.station ? "Last round." : "",
      next.count && !spread ? "Count your reps on this one." : "",
    ].filter(Boolean).join(" ");
  }
  cue.open();
  draw();
  // It covers the whole screen once it is on the page.
  queueMicrotask(() => root.isConnected && root.showModal());
  return root;
}
