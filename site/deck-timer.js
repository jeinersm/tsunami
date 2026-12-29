// @ts-check
// The deck timer (docs/gold-star-plan.md, on-deck workflow): a shot clock or a repeating interval in numbers big enough
// to read from the water, with a beep and a flash at zero. It needs no connection: sw.js keeps it with the swim sets.
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const PRESETS = [
  [30, "30 s", "30-second possession"],
  [20, "20 s", "20-second reset"],
  [60, "1:00", "1 minute"],
];
const FLASH_MS = 1200, MIN_SECONDS = 5, MAX_SECONDS = 600;
const clock = (s) => (s >= 60 ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : String(s));

export function deckTimer({ onClose }) {
  let seconds = 30, left = 30_000, endsAt = 0, round = 1, repeat = false, sound = true;
  let ticking = 0, flash = 0, lastBeep = 0, audio = null, awake = null;

  const face = h("div", { class: "timer-face", role: "timer", "aria-label": "Time left" });
  const said = h("p", { class: "sr", role: "status" }); // the start and the end only, not every second
  const rounds = h("p", { class: "muted" });
  const running = () => endsAt > 0;

  // Phones only allow sound that starts from a tap, so every button that starts the clock opens it.
  function openSound() {
    try {
      audio ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      if (audio.state !== "running") audio.resume();
    } catch (_) { /* no sound on this device: the flash still shows */ }
  }
  function beep(hertz, length) {
    if (!sound || audio?.state !== "running") return;
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime;
    tone.type = "square";
    tone.frequency.value = hertz;
    volume.gain.setValueAtTime(0.5, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + length);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + length);
  }
  async function stayAwake(on) {
    try {
      if (!on) {
        await awake?.release();
        awake = null;
      } else if (!awake || awake.released) {
        const lock = await navigator.wakeLock.request("screen");
        if (running()) awake = lock;
        else await lock.release();
      }
    } catch (_) { /* the phone may still dim */ }
  }

  function start() {
    openSound();
    if (left <= 0) reset();
    endsAt = Date.now() + left;
    lastBeep = 0;
    ticking ||= setInterval(tick, 100);
    said.textContent = "Started at " + clock(Math.ceil(left / 1000));
    stayAwake(true);
    draw();
  }
  function stop() {
    clearInterval(ticking);
    ticking = 0;
    endsAt = 0;
    stayAwake(false);
  }
  function pause() {
    left = Math.max(0, endsAt - Date.now());
    stop();
    draw();
  }
  function reset() {
    left = seconds * 1000;
    round = 1;
    flash = 0;
    if (running()) endsAt = Date.now() + left;
    lastBeep = 0;
  }
  function setLength(s) {
    seconds = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, s));
    reset();
    draw();
  }
  function tick() {
    if (!root.isConnected) return pause();
    left = endsAt - Date.now();
    const s = Math.ceil(left / 1000);
    if (left <= 0) {
      beep(880, 0.9);
      navigator.vibrate?.(400);
      flash = Date.now() + FLASH_MS;
      if (repeat) {
        // From when it was due, so the rounds don't drift. A phone that slept catches up to the current round.
        const missed = Math.floor(-left / (seconds * 1000)) + 1;
        endsAt += missed * seconds * 1000;
        round += missed;
        left = endsAt - Date.now();
        lastBeep = 0;
      } else {
        left = 0;
        stop();
        said.textContent = "Time.";
        setTimeout(drawFace, FLASH_MS + 50);
        draw();
        return;
      }
    } else if (s <= 3 && s !== lastBeep) {
      lastBeep = s;
      beep(660, 0.15);
    }
    drawFace();
  }

  const go = h("button", { class: "btn primary timer-go", onclick: () => (running() ? pause() : start()) });
  const presets = PRESETS.map(([s, text, name]) =>
    h("button", { class: "btn", text, "aria-label": text + ", " + name, "data-s": s, onclick: () => setLength(s) })
  );
  const change = (by, text, name) =>
    h("button", { class: "btn", text, "aria-label": text + ", " + name, onclick: () => setLength(seconds + by) });
  const toggle = (text, get, set) =>
    h("button", {
      class: "btn sm",
      text,
      onclick: (e) => {
        set(!get());
        e.currentTarget.setAttribute("aria-pressed", String(get()));
        drawFace();
      },
      "aria-pressed": String(get()),
    });

  function drawFace() {
    face.textContent = clock(Math.ceil(left / 1000));
    root.classList.toggle("timer-zero", Date.now() < flash);
    root.classList.toggle("timer-low", running() && left <= 5000);
    rounds.textContent = repeat ? "Round " + round + ", every " + clock(seconds) : "Counts down from " + clock(seconds);
  }
  function draw() {
    go.textContent = running() ? "Pause" : left > 0 && left < seconds * 1000 ? "Resume" : "Start";
    for (const b of presets) b.setAttribute("aria-pressed", String(Number(b.dataset.s) === seconds));
    drawFace();
  }

  const root = h("section", { class: "deck-timer", id: "deck-timer", "aria-label": "Deck timer" });
  fill(
    root,
    h(
      "div",
      { class: "row timer-top" },
      h("h3", { text: "Deck timer" }),
      h("button", {
        class: "btn sm",
        text: "Close timer",
        onclick: () => {
          stop();
          audio?.close().catch(() => {});
          onClose();
        },
      }),
    ),
    face,
    rounds,
    said,
    h("div", { class: "timer-row", role: "group", "aria-label": "Length" }, presets),
    h(
      "div",
      { class: "timer-row" },
      change(-5, "−5 s", "5 seconds shorter"),
      h("button", {
        class: "btn",
        text: "Reset",
        onclick: () => {
          reset();
          draw();
        },
      }),
      change(5, "+5 s", "5 seconds longer"),
    ),
    go,
    h(
      "div",
      { class: "row" },
      toggle("Repeat", () => repeat, (on) => repeat = on),
      toggle("Sound", () => sound, (on) => sound = on),
    ),
  );
  draw();
  // A phone lets go of its screen lock while the app is out of sight.
  function onVisibility() {
    if (!root.isConnected) {
      document.removeEventListener("visibilitychange", onVisibility);
      return;
    }
    if (document.visibilityState === "visible" && running()) stayAwake(true);
  }
  document.addEventListener("visibilitychange", onVisibility);
  return root;
}
