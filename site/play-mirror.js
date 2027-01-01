// @ts-check
// Mirror a play across the middle of the pool: places, arrows, cap numbers, and the words that name a side, a hand or a cap.
// The players' own hands don't switch, so handCue says what the mirrored play asks of left- and right-handers.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));
const clone = (value) => JSON.parse(JSON.stringify(value));

const FOUR_TWO = { 1: "6", 6: "1", 2: "3", 3: "2", 4: "5", 5: "4" };
const UMBRELLA = { 1: "5", 5: "1", 2: "4", 4: "2" };
const THREE_THREE = { 1: "6", 6: "1", 2: "5", 5: "2" };
const FIVE_BACK = { X1: "X3", X3: "X1", X4: "X5", X5: "X4" };
const SIX_BACK = { X1: "X5", X5: "X1", X2: "X4", X4: "X2" };
/** @type {Record<string, Record<string, string>>} */
export const MIRROR_MAP = {
  "6v5": { ...FOUR_TWO, ...FIVE_BACK },
  "6v6": { ...UMBRELLA, ...SIX_BACK },
  transition: { ...UMBRELLA, ...SIX_BACK },
};

/* ---------- words ---------- */
// "Left" and "right" are swapped only where they are a side of the pool or of a player: a play for a right-handed
// finisher on the left is, mirrored, one for a left-hander on the right. "Right now", "10 seconds left" and "the right
// read" stay. No regular expression looks behind: older iPhones can't read those.
const NOT_A_SIDE = /^\s+(?:now|away|back|there|here)\b/i;
const SIDE_OF =
  /^[-\s]+(?:(?:hand|handed|hander|arm|leg|hip|wing|post|flat|side|sideline|elbow|corner|driver|split|lane|gap|half|top|perimeter|shooter|attacker|defender|shoulder|pocket|middle|point|low|high|arc|tops?)s?|post-up)\b|^(?:\s+of|\/top)\b/i;
const MOVE =
  /\b(?:shift|slid|slide|driv|drive|swing|swung|mov|move|clear|swim|swam|roll|cut|curl|go|turn|lean|cheat|step|drop|skip|sag|pop|spin|drift|look|break|crash|fade|rotate|kick|pull|push|sprint|lunge|ball)(?:[a-z]?ing|e?s|e?d)?(?:\s+(?:slightly|hard|wide|out|far))?\s+$/i;
const PLACE = /\b(?:top|bottom|low|high|far|near|back|middle|slightly|hard)[-\s]+$/i;
const ON_THE = /\b(?:on|to|from|off|toward|towards|at)\s+(?:the|your|their)\s+$/i;
const PHRASE_ENDS = /^\s*(?:$|[.,;:!?()]|(?:and|or|to|so|with|for|while|if)\b)/i;
const OTHER_SIDE_AFTER = /^\s*(?:to|or|and|\/)\s*(?:left|right)\b/i;
const OTHER_SIDE_BEFORE = /\b(?:left|right)\s*(?:to|or|and|\/)\s*$/i;

const sameCase = (was, now) => was[0] === was[0].toUpperCase() ? now[0].toUpperCase() + now.slice(1) : now;

function isSide(before, after) {
  if (NOT_A_SIDE.test(after)) return false;
  return SIDE_OF.test(after) || MOVE.test(before) || PLACE.test(before) || OTHER_SIDE_AFTER.test(after) ||
    OTHER_SIDE_BEFORE.test(before) || (ON_THE.test(before) && PHRASE_ENDS.test(after)) ||
    (!before.trim() && /^\s*(?::|[.!]?\s*$)/.test(after));
}

/**
 * @param {string} text
 * @returns {string}
 */
export function swapSides(text) {
  return text.replace(/\b(left|right)\b/gi, (word, _side, at) => {
    if (!isSide(text.slice(0, at), text.slice(at + word.length))) return word;
    const other = word.toLowerCase() === "left" ? "right" : "left";
    return sameCase(word, other);
  }).replace(/\b(?:lefty|lefties|righty|righties)\b/gi, (word) => {
    const [one, many] = word[0].toLowerCase() === "l" ? ["righty", "righties"] : ["lefty", "lefties"];
    return sameCase(word, /ies$/i.test(word) ? many : one);
  });
}

// A number is a cap unless it measures or counts something ("5 m", "3 seconds"), names a formation ("4-2", "6-on-5",
// "3v2"), or numbers a read or a step.
const COUNTS =
  /^(?:[a-z%]|-(?!in\b)[a-z]|\s*(?:m|meters?|yards?|seconds?|secs?|minutes?|players?|strokes?|times|feet|defenders?|attackers?|shooters?|lanes?|goals?|on\s+\d)\b)/i;
const NUMBERS = /\b(?:read|step|option|phase|period|quarter|under|top|wave)\s+$|[\d.$][-\s]*on[-\s]+$|[a-z\d.$:-]$/i;
// "In 3 passes" counts; "3 passes to 4" and "6 steps in" are caps doing something.
const COUNTED = /\b(?:in|after|within|every|for)\s+$/i, PASSES = /^\s+(?:passes|steps)\b/i;
const NEIGHBORS = new Set(["1-2", "2-3", "3-4", "4-5", "5-6"]);

function swapCaps(text, map) {
  const swap = (cap) => map[cap] || cap;
  return text.replace(/\bX?\d+(?:[-/]X?\d+)*/g, (found, at) => {
    const before = text.slice(0, at), after = text.slice(at + found.length);
    if (COUNTS.test(after) || NUMBERS.test(before)) return found;
    if (PASSES.test(after) && COUNTED.test(before)) return found;
    // "4-2 spot 1" and "1-in" use the 4-2's numbers, whatever numbers this play uses.
    if (/\b4-2 spot $/.test(before) || /^-in\b/.test(after)) return FOUR_TWO[found] || found;
    if (found.includes("-") && !NEIGHBORS.has(found)) return found;
    const between = found.includes("-") ? "-" : "/";
    return found.split(between).map(swap).sort().join(between);
  });
}

/** @param {string} text @param {Record<string, string>} map */
export const swapWords = (text, map) => swapCaps(swapSides(text), map);

/* ---------- plays ---------- */
function mirrorWith(step, map) {
  const next = clone(step);
  const swap = (spot) => map[spot] || spot;
  const flip = ([x, y]) => [clamp(720 - x, 0, 720), y];
  next.at = Object.fromEntries(Object.entries(next.at || {}).map(([spot, pt]) => [swap(spot), flip(pt)]));
  if (next.ball) next.ball = flip(next.ball);
  if (next.line) next.line = next.line.map(flip);
  if (next.shooter) next.shooter = swap(next.shooter);
  if (next.name) next.name = swapWords(next.name, map);
  if (next.say) next.say = swapWords(next.say, map);
  if (next.jobs) {
    next.jobs = Object.fromEntries(Object.entries(next.jobs).map(([spot, text]) => [swap(spot), swapWords(text, map)]));
  }
  return next;
}

// Which caps trade places depends on how the play numbers them, and a 6-on-5 can start in an umbrella or a 3-3. The
// right pairs are the ones that leave each number nearest to where it stood in the opening step.
function pairsFor(play) {
  const start = play.body.steps[0].at, usual = MIRROR_MAP[play.formation] || MIRROR_MAP["6v6"];
  const moved = (pairs, spots) =>
    spots.reduce((sum, spot) => {
      const from = start[spot], to = start[pairs[spot] || spot];
      return sum + (to ? Math.hypot(720 - from[0] - to[0], from[1] - to[1]) : 720);
    }, 0);
  const best = (spots, choices) => choices.reduce((a, b) => (moved(b, spots) < moved(a, spots) ? b : a), usual);
  const spots = Object.keys(start), defense = spots.filter((spot) => spot[0] === "X");
  const offense = spots.filter((spot) => /^\d$/.test(spot));
  const attack = best(offense, [FOUR_TWO, UMBRELLA, THREE_THREE]), back = best(defense, [FIVE_BACK, SIX_BACK]);
  const only = (pairs, side) =>
    Object.fromEntries(Object.entries(pairs).filter(([spot]) => (spot[0] === "X") === side));
  return { ...only(attack, false), ...only(back, true) };
}

// Why a play works names sides and caps too. Its sources are other people's titles, so they stay as written.
/** @param {any} about @param {Record<string, string>} map */
const mirrorAbout = (about, map) =>
  Object.fromEntries(
    Object.entries(about).map(([key, value]) => [key, typeof value === "string" ? swapWords(value, map) : value]),
  );

/**
 * The whole play from the other side, name included ("6 on 5: 6 in" is "6 on 5: 1 in"), and the cap each cap became.
 * @param {any} play
 * @returns {{ play: any, swap: (spot: string) => string }}
 */
export function mirrorPlay(play) {
  const pairs = pairsFor(play);
  return {
    play: {
      ...play,
      title: swapWords(play.title, pairs),
      body: {
        ...play.body,
        steps: play.body.steps.map((step) => mirrorWith(step, pairs)),
        ...(play.body.about ? { about: mirrorAbout(play.body.about, pairs) } : {}),
      },
    },
    swap: (spot) => pairs[spot] || spot,
  };
}

/* ---------- hands ---------- */
const MIDDLE = 360, SHOT_ENDS = 80;
const ANGLES = "Right-handers have the better shooting angle on the left side, and left-handers on the right.";
// Facing the goal, a right-hander's strong side is the left of the pool and a left-hander's is the right: the shooting
// arm is toward the middle, and a pass from the point arrives without crossing the body.
/**
 * What a play asks of left- and right-handers, as drawn or mirrored. Null when there is nothing to say.
 * @param {any} play the play as it is shown now
 * @param {boolean} mirrored
 * @returns {string | null}
 */
export function handCue(play, mirrored) {
  const steps = play.body.steps;
  // A play tagged lefty_wing is drawn for a left-hander on the right wing; mirrored, for a right-hander on the left.
  if (play.body.lefty_wing === true) {
    const wing = Object.entries(steps[0].at).filter(([spot]) => /^\d$/.test(spot))
      .reduce((a, b) => ((mirrored ? b[1][0] < a[1][0] : b[1][0] > a[1][0]) ? b : a), ["", [MIDDLE, 0]])[0];
    if (wing) {
      return mirrored
        ? "Put a right-hander at " + wing + ". From the left wing, their shooting arm is toward the middle of the pool."
        : "Put a left-hander at " + wing +
          ". From the right wing, their shooting arm is toward the middle of the pool.";
    }
  }
  if (!mirrored) return null;
  // An arrow that stops short of the goal is a swim or a pass, not a shot.
  const shots = steps.filter((step) => step.at[step.shooter] && step.line?.slice(-1)[0]?.[1] < SHOT_ENDS);
  if (!shots.length) {
    return play.kind === "ball"
      ? "Shot blockers: match the shooter's hand. Put your left arm up against a right-hander and your right arm up against a left-hander."
      : ANGLES;
  }
  const sides = new Set(shots.map((step) => {
    const x = step.at[step.shooter][0];
    return x < MIDDLE - 40 ? "left" : x > MIDDLE + 40 ? "right" : "middle";
  }));
  sides.delete("middle");
  if (!sides.size) return ANGLES;
  if (sides.size > 1) {
    return "Shots come from both sides. Right-handers have the better angle on the left, and left-handers on the right.";
  }
  return sides.has("right")
    ? "The shot now comes from the right, a left-hander's strong side. Right-handers: turn your hips to the passer, let the ball cross your body, and expect a tighter angle."
    : "The shot now comes from the left, a right-hander's strong side. Left-handers: turn your hips to the passer, let the ball cross your body, and expect a tighter angle.";
}
