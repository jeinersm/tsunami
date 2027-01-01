// @ts-check
// Runs a timed class on Train at home. It never waits for a tap: the clock moves everyone from station to station, the
// room changes color, and the screen says what's next. It covers the whole screen. With friends, one screen shows all the
// stations at once. Its only sound is beeps, which play over someone's own music (home-music.js).
import { pictureOf } from "./exercise-art.js?v=__BUILD__";
import { timeline } from "./home-classes.js?v=__BUILD__";
import { inClass } from "./home-gear.js?v=__BUILD__";
import { clock, COUNT, HALF, signals, START, STOP } from "./home-workout.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const LEVELS = ["Easier", "Standard", "Harder"];
// What the screen says halfway through a station.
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
const CALM = [
  "Breathe out slowly.",
  "Let your shoulders drop.",
  "Nowhere to be.",
  "Ease off if it pinches.",
  "Unclench your jaw.",
  "A little farther on the next breath out. Or not.",
  "Nobody is keeping score.",
  "Soft face. Soft hands.",
];

/** Without a level there are no buttons to change it, which suits stations that have only their own words.
 * @param {{ cls: import("./home-classes.js").Timed, group?: boolean, level?: string,
 *   gear?: string, silent?: boolean, onLevel?: (level: string) => void,
 *   onDone: (minutes: number) => void, onStop: (minutes: number) => void }} options */
export function runClass({ cls, group = false, level = "", gear = "bands", silent = false, onLevel, onDone, onStop }) {
  const beats = timeline(cls), total = beats.reduce((sum, b) => sum + b.seconds, 0);
  const cue = signals({ soft: !!cls.stretch, silent });
  /** What a station shows. @param {string} id @param {number} block
   * @returns {{ name: string, words: string, picture: (moving: boolean) => Element }} */
  function exercise(id, block) {
    if (cls.own?.[id]) return cls.own[id];
    const x = inClass(id, gear, cls, cls.blocks[block]);
    return {
      name: x.name,
      words: x.levels[level || "Standard"],
      picture: (moving) => pictureOf(x, level, { moving }),
    };
  }
  let at = 0, left = beats[0].seconds * 1000, endsAt = Date.now() + left, beeped = 0, halved = false;
  let ticked = Date.now(), ticking = setInterval(tick, 200);

  const face = h("div", { class: "home-clock", role: "timer", "aria-label": "Time left" });
  const toGo = h("span");
  let now = "";
  const phase = h("p", { class: "home-beat" }); // what to do right now: "Rest" or "Go"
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
          onLevel?.(level);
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
          toggle("Beeps", cue.on, (yes) => cue.on = yes),
        ),
      ),
      h("div", { class: "home-bar", "aria-hidden": "true" }, bar),
      h("div", { class: "row between" }, where, toGo),
      phase,
      face,
      h("div", { class: "home-words" }, says, longest()),
    ),
    h("div", { class: "home-side" }, stage, level ? versions : null),
    h(
      "div",
      { class: "home-acts" },
      h("button", { class: "btn", text: "Back", onclick: () => go(Math.max(0, at - 1)) }),
      pauseButton,
      h("button", { class: "btn", text: "Skip", onclick: () => go(at + 1) }),
    ),
  ));

  /** @param {string} text @param {string} [name] the next exercise, for screen readers: on screen it's already above its picture */
  const say = (text, name = "") => fill(says, name && h("span", { class: "sr", text: name + " " }), text);
  const past = () =>
    beats.slice(0, at).reduce((sum, b) => sum + b.seconds, 0) + beats[at].seconds - Math.max(0, left) / 1000;
  function stop() {
    clearInterval(ticking);
    ticking = 0;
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
    phase.textContent = "Paused";
    picture();
  }
  function on() {
    cue.open();
    ticked = Date.now();
    endsAt = ticked + left;
    ticking = setInterval(tick, 200);
    pauseButton.textContent = "Pause";
    phase.textContent = now;
    picture();
  }
  function tick() {
    if (!root.isConnected) { // the page moved on without it
      stop();
      return cue.close();
    }
    // Someone who went to their music app to change the song comes back to the same moment.
    const now = Date.now(), away = now - ticked;
    ticked = now;
    if (away > 3000) {
      endsAt += away;
      cue.open();
    }
    left = endsAt - now;
    const s = Math.ceil(left / 1000), beat = beats[at];
    if (left <= 0) { // high and long to start, low to stop
      cue.beep(beat.kind === "work" && beats[at + 1]?.kind !== "work" ? STOP : START, 0.6);
      return go(at + 1);
    }
    if (s <= 3 && s !== beeped) {
      beeped = s;
      cue.beep(COUNT, 0.15);
    }
    if (beat.kind === "work") coach(beat, s);
    times(s);
  }
  /** A few words halfway through a station. @param {import("./home-classes.js").Beat} beat @param {number} s seconds left */
  function coach(beat, s) {
    if (halved || s > beat.seconds / 2) return;
    halved = true;
    if (together() ? beat.half : beats.some((b) => b.block === beat.block && b.half)) {
      cue.beep(HALF, 0.3);
      say(together() ? "Switch sides" : "Halfway. Switch sides if your exercise has two.");
    } else if (beat.seconds >= 30 && !beat.count) {
      const lines = cls.lines || (cls.stretch || cls.blocks[beat.block].title === "Cool-down" ? CALM : COACH);
      say(lines[(first + at) % lines.length]);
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
    halved = false;
    draw();
  }

  const together = () => !group || !!cls.blocks[beats[at].block].together;
  /** The exercise, or all of them when people are spread out. The drawings hold still while the class is paused. */
  function picture() {
    const { id, block } = beats[at], x = exercise(id, block), moving = !!ticking;
    fill(
      stage,
      together() ? [h("h3", { text: x.name }), later(), x.picture(moving), h("p", { text: x.words })] : [
        later(),
        h(
          "ol",
          { class: "home-stations" },
          cls.blocks[block].stations.map((other, i) => station(exercise(other, block), i, moving)),
        ),
      ],
    );
  }
  const later = () => h("p", { class: "home-soon", text: "Up next. Just watch for now." });
  /** One station, when people are spread across all of them. @param {ReturnType<typeof exercise>} x @param {number} i
   * @param {boolean} moving */
  const station = (x, i, moving) =>
    h(
      "li",
      {},
      h("b", { text: i + 1 + ". " + x.name }),
      x.picture(moving),
      h("p", { text: x.words }),
    );
  function draw() {
    const beat = beats[at], block = cls.blocks[beat.block], spread = !together();
    const own = cls.own?.[beat.id];
    root.dataset.beat = beat.kind;
    root.dataset.light = own?.light || cls.light;
    const stretching = cls.stretch || block.title === "Cool-down";
    now = { ready: "Get ready", rest: stretching ? "Change over" : "Rest", water: "Water break" }[beat.kind] ||
      own?.call || (stretching ? "Stretch" : "Go");
    phase.textContent = ticking ? now : "Paused";
    bar.setAttribute("style", "width:" + Math.round(past() / total * 100) + "%");
    times(beat.seconds);
    where.textContent = block.title +
      (block.rounds > 1
        ? ", " + (block.unit || "round") + " " + beat.round + " of " + block.rounds
        : spread || block.stations.length === 1
        ? ""
        : ", " + (beat.station + 1) + " of " + block.stations.length);
    // With friends the stations don't change within a block, so the drawings stay up and only the words change.
    const shown = spread ? "block " + beat.block : beat.id + beat.block;
    if (stage.dataset.shown !== shown || !ticking) picture();
    stage.dataset.shown = shown;
    say(...words(at));
  }
  /** What the screen says during a beat, and the next exercise if only screen readers need to hear it. @param {number} i
   * @returns {[string, string?]} */
  function words(i) {
    const beat = beats[i], block = cls.blocks[beat.block], spread = group && !block.together;
    return beat.kind === "work" ? [goLine(beat, spread)] : nextLine(i, block, spread);
  }
  /** The three longest lines of this class, unseen. They keep room for the words, so the picture under them never moves. */
  function longest() {
    return [...new Set([...beats.map((_, i) => words(i)[0]), ...(cls.lines || [...COACH, ...CALM])])].sort((a, b) =>
      b.length - a.length
    )
      .slice(0, 3)
      .map((text) => h("i", { "data-words": text, "aria-hidden": "true" }));
  }
  /** A name in the middle of a sentence. @param {string} name */
  function lower(name) {
    return /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
  }
  /** @param {import("./home-classes.js").Beat} beat @param {boolean} spread */
  function goLine(beat, spread) {
    if (spread) return "Go for " + beat.seconds + " seconds.";
    const after = beats[beats.indexOf(beat) + 1];
    if (after?.kind === "work") return "Next, " + lower(exercise(after.id, after.block).name) + ".";
    if (cls.stretch) return (beat.half ? "First side. " : "") + "Ease into it.";
    return (beat.half ? "First side, then switch. " : "") +
      (beat.count
        ? "Go, and count your reps."
        : beat.seconds > 90 && beat.seconds % 30 === 0
        ? `Go for ${beat.seconds / 60} minutes.`
        : "Go for " + beat.seconds + " seconds.");
  }
  /** @param {number} i @param {import("./home-classes.js").Block} block @param {boolean} spread
   * @returns {[string, string?]} */
  function nextLine(i, block, spread) {
    const beat = beats[i], next = beats[i + 1];
    const name = exercise(beat.id, beat.block).name, opens = !beat.station && beat.round === 1;
    const hello = beat.kind === "ready"
      ? "Welcome to " + cls.name + "."
      : beat.kind === "water"
      ? "Get some water."
      : "";
    const more = [
      opens ? block.say : block.rounds > 1 && beat.round === block.rounds && !beat.station ? "Last round." : "",
      next.count && !spread ? "Count your reps on this one." : "",
    ];
    const line = (...words) => words.filter(Boolean).join(" ");
    if (spread) return [line(hello, opens ? "Pick a station each." : "Everyone move one station on.", ...more)];
    const up = (beat.kind === "ready" ? "First up, " : "Next, ") +
      lower(name) + ".";
    return line(hello, ...more) ? [line(hello, ...more), up] : [up];
  }
  cue.open();
  cue.beep(COUNT, 0.15); // so people know from the start that they'll hear it
  draw();
  // It covers the whole screen once it is on the page.
  queueMicrotask(() => root.isConnected && root.showModal());
  return root;
}
