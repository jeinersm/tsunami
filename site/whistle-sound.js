// @ts-check
// A referee's whistle. One real blow, recorded in a gym so it rings the way it does at an indoor pool, becomes any signal: short
// ones stop early, and long ones go back over the middle. The recording is by SpliceSound, who gave it to everyone (CC0):
// https://freesound.org/s/218318
const { abs, max, min, round, random } = Math;
// Where the steady middle of the blow starts and stops, and where the blow ends and only the echo is left, in seconds.
const MIDDLE = [0.09, 0.35], END = 0.375, LEAD = 0.03, GAP = 0.14;

/** @type {Promise<ArrayBuffer> | null} */
let file = null;
/** Get the recording ahead of time, so a tap plays it right away, even if the signal has dropped since. */
export const getWhistle = () =>
  file ??= fetch("sounds/whistle.mp3?v=__BUILD__", { signal: AbortSignal.timeout(15000) }).then((got) => {
    if (!got.ok) throw new Error("The whistle didn't load");
    return got.arrayBuffer();
  }).catch((err) => {
    file = null; // the next tap tries again
    throw err;
  });

/** The whistles one after another. blasts is how long each one lasts, in seconds.
 * @param {BaseAudioContext} audio @param {number[]} blasts */
export async function whistleSound(audio, blasts) {
  const blow = await audio.decodeAudioData((await getWhistle()).slice(0));
  const sound = signal(blow.getChannelData(0), blasts, blow.sampleRate);
  const page = audio.createBuffer(1, sound.length, blow.sampleRate);
  page.getChannelData(0).set(sound);
  return page;
}

/** @param {Float32Array} recording @param {number[]} blasts @param {number} rate samples a second */
function signal(recording, blasts, rate) {
  const at = (/** @type {number} */ seconds) => round(seconds * rate);
  // Phones add a little silence to the front of an MP3, each its own amount, so everything counts from the first loud sound.
  const x = recording.subarray(max(0, recording.findIndex((v) => abs(v) > 0.036) - at(LEAD)));
  const join = at(0.01), [from, to] = MIDDLE.map((s) => at(s + LEAD)), end = at(END + LEAD);
  /** The place from a up to b where the whistle sounds most like it does at p, so nobody hears the jump.
   * @param {number} p @param {number} a @param {number} b */
  const like = (p, a, b) => {
    let best = a, most = -Infinity;
    for (let q = a; q < b; q++) {
      let same = 0;
      for (let i = 0; i < join; i += 2) same += x[p + i] * x[q + i];
      if (same > most) most = same, best = q;
    }
    return best;
  };
  const out = new Float32Array(at(blasts.reduce((sum, b) => sum + b + GAP, LEAD)) + x.length - end);
  let start = 0;
  for (const blast of blasts) {
    let put = start, left = at(blast + LEAD), here = 0;
    const copy = (/** @type {number} */ many) => {
      const first = put === start;
      for (let i = 0; i < many + join && here + i < x.length && put + i < out.length; i++) {
        out[put + i] += x[here + i] * (first ? 1 : min(1, i / join)) * min(1, 1 - (i - many) / join);
      }
      put += many, here += many;
    };
    while (left > to - here) {
      // A different stretch each time, or it would sound like a machine.
      const many = round(to - here - random() * (to - from) * 0.3);
      copy(many), left -= many;
      here = like(here, from, round((from + to) / 2));
    }
    copy(left);
    here = like(here, end - at(0.008), end + 1);
    copy(x.length - here - join);
    start += at(blast + GAP);
  }
  return out;
}
