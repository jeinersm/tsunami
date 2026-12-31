// @ts-check
// The built-in beat for a class on Train at home: a small house track made on the spot, so there is nothing to download
// and it plays with no signal. It drops when the work starts, thins out for a rest and goes soft for the cool-down.

/** @typedef {"work" | "rest" | "calm"} Mood */
// Four bars, over and over: the bass note, then the chord above it, in half steps from the key.
const BARS = [[0, [12, 15, 19, 22]], [-4, [8, 15, 19, 24]], [3, [10, 15, 19, 22]], [-2, [10, 14, 17, 22]]];
const STABS = [0, 3, 6, 10, 13]; // where the chord hits, in sixteenths of a bar
const hertz = (half) => 55 * 2 ** (half / 12);

/** Plays into a sound context until it is stopped. tempo is in beats a minute and key in half steps from A.
 * @param {BaseAudioContext} audio @param {{ tempo?: number, key?: number }} [opts] */
export function beat(audio, { tempo = 126, key = 0 } = {}) {
  const step = 60 / tempo / 4, out = audio.createGain(), squash = audio.createDynamicsCompressor();
  out.gain.value = 0.5;
  out.connect(squash).connect(audio.destination);
  const hiss = audio.createBuffer(1, audio.sampleRate, audio.sampleRate), noise = hiss.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  let at = 0, next = audio.currentTime + 0.05, timer = 0;
  /** @type {Mood} */ let mood = "rest";

  /** A volume that jumps up and fades away. */
  function fade(when, loud, length) {
    const g = audio.createGain();
    g.gain.setValueAtTime(loud, when);
    g.gain.exponentialRampToValueAtTime(0.0005, when + length);
    g.connect(out);
    return g;
  }
  function filter(type, freq, to) {
    const f = audio.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.connect(to);
    return f;
  }
  function tone(type, freq, when, length, to) {
    const o = audio.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, when);
    o.connect(to);
    o.start(when);
    o.stop(when + length);
    return o;
  }
  function shake(when, loud, length, type, freq) {
    const n = audio.createBufferSource();
    n.buffer = hiss;
    n.connect(filter(type, freq, fade(when, loud, length)));
    n.start(when, Math.random() * 0.5, length);
  }
  const kick = (when) =>
    tone("sine", 160, when, 0.32, fade(when, 0.95, 0.32)).frequency.exponentialRampToValueAtTime(44, when + 0.11);

  /** Everything that happens on one sixteenth. @param {number} n @param {number} when */
  function play(n, when) {
    const spot = n % 16, [low, chord] = /** @type {[number, number[]]} */ (BARS[Math.floor(n / 16) % BARS.length]);
    if (mood === "calm") { // one long, soft chord a bar
      if (spot) return;
      const g = audio.createGain(), length = step * 16;
      g.gain.setValueAtTime(0.0005, when);
      g.gain.linearRampToValueAtTime(0.06, when + length * 0.35);
      g.gain.linearRampToValueAtTime(0.0005, when + length * 1.15);
      g.connect(out);
      const soft = filter("lowpass", 1600, g);
      for (const half of [low, ...chord]) tone("triangle", hertz(half + 24 + key), when, length * 1.15, soft);
      return;
    }
    const full = mood === "work";
    if (full && spot % 4 === 0) kick(when);
    if (full && spot % 8 === 4) shake(when, 1.1, 0.18, "bandpass", 1900);
    if (spot % 4 === 2) shake(when, full ? 0.5 : 0.2, 0.08, "highpass", 7000);
    else if (full && spot % 2) shake(when, 0.16, 0.035, "highpass", 8500);
    if (spot % 4 === 2) { // the bass answers the kick
      tone(
        "sawtooth",
        hertz(low + key),
        when,
        step * 1.7,
        filter("lowpass", 700, fade(when, full ? 0.34 : 0.16, step * 1.7)),
      );
    }
    if (STABS.includes(spot)) {
      const g = filter("lowpass", full ? 4200 : 1100, fade(when, full ? 0.17 : 0.08, 0.26));
      for (const half of chord) {
        tone("sawtooth", hertz(half + 24 + key), when, 0.26, g);
        tone("sawtooth", hertz(half + 24 + key) * 1.006, when, 0.26, g);
      }
    }
  }
  /** Lines up everything until a moment. @param {number} until */
  function fillTo(until) {
    if (next < audio.currentTime) next = audio.currentTime + 0.05; // the phone was asleep
    for (; next < until; next += step) play(at++, next);
  }
  return {
    fillTo,
    start() {
      timer ||= /** @type {any} */ (setInterval(() => fillTo(audio.currentTime + 0.35), 100));
    },
    stop() {
      clearInterval(timer);
      timer = 0;
    },
    /** Work starts at the top of the track, so the beat drops with "Go". @param {Mood} to */
    mood(to) {
      if (to === "work" && mood !== "work") {
        at = 0;
        next = Math.max(audio.currentTime + 0.05, Math.min(next, audio.currentTime + 0.35));
      }
      mood = to;
    },
    /** Quieter while the coach talks. @param {boolean} quiet */
    duck(quiet) {
      out.gain.setTargetAtTime(quiet ? 0.16 : 0.5, audio.currentTime, 0.08);
    },
  };
}
