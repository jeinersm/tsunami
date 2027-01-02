// @ts-check
// What someone has done on Train at home, and what it adds up to: the saved log, weeks in a row, badges and tests.
// It stays on their own device (localStorage), so it works with no signal and without an account.
import { classById, SKI, STRETCHES } from "./home-classes.js?v=__BUILD__";
import { DAYS, WEEKS } from "./home-exercises.js?v=__BUILD__";
import { GEAR } from "./home-gear.js?v=__BUILD__";
import { pacificDate } from "./view-helpers.js?v=__BUILD__";

const STORE = "tsunami.home_program";
export const LEVELS = ["Easier", "Standard", "Harder"];
export const DAY_KEYS = Object.keys(DAYS);
export const TOTAL = WEEKS.length * DAY_KEYS.length;
export const FEELS = { easy: "Too easy", right: "About right", hard: "Too hard" };
const DAY_MS = 864e5;

/** @typedef {{ id: string, on: string, title: string, minutes: number, week?: number, day?: string, level?: string, gear?: string,
 *   round?: number, feel?: string, note?: string, class?: string, count?: number, swim?: boolean, yards?: number, sets?: Record<string, string> }} Entry */
/** @typedef {{ week: number, day: string, short: boolean, step: number, started: number, sets: Record<string, string> }} Live */
/** @typedef {{ level: string, gear: import("./home-gear.js").Gear, ball: boolean, goalie: boolean, silent: boolean, log: Entry[], numbers: Record<string, string>,
 *   live: Live | null, trip: string, round: number, swims: { week: number, done: string[], again: number } }} Saved round is which time through the 12 weeks they're on, and
 *   swims is the six weeks in solo-swims.js: the week from 0, what's done, such as "0-sprint",
 *   and when they last started again at week 1, or 0 */

/** The log that was put away when this person signed out here, if there is one (signOutHere in app.js).
 * @param {string} [who] */
export function putAway(who) {
  try {
    return who ? localStorage.getItem(STORE + ":" + who) : null;
  } catch (_) {
    return null;
  }
}
/** Brings back the log someone left here, with anything added while they were signed out. There can be more than one, if
 * they signed out again before opening this. The first has their settings. @param {string} who */
function bringBack(who) {
  const away = putAway(who);
  if (!away) return;
  const all = [JSON.parse(away), JSON.parse(localStorage.getItem(STORE) || "null")].flat(Infinity).filter(Boolean);
  // Starting the six weeks of swims again leaves behind what was done before that, so only the newest start counts.
  const again = (/** @type {any} */ x) => Number(x.swims?.again) || 0, newest = Math.max(...all.map(again));
  const swims = all.filter((x) => again(x) === newest).map((x) => x.swims);
  localStorage.setItem(
    STORE,
    JSON.stringify({
      ...all[0],
      log: all.flatMap((x) => x.log || []).sort((a, b) => a.on.localeCompare(b.on)),
      // A number they wrote before signing out stays. The workout they started last is the one to carry on with.
      numbers: Object.assign({}, ...all.map((x) => x.numbers).reverse()),
      live: all.map((x) => x.live).filter(Boolean).sort((a, b) => b.started - a.started)[0] || null,
      round: Math.max(...all.map((x) => x.round || 1)),
      // They go on from the furthest week, with everything done in either.
      swims: {
        week: Math.max(...swims.map((x) => Number(x?.week) || 0)),
        done: [...new Set(swims.flatMap((x) => Array.isArray(x?.done) ? x.done : []))],
        again: newest,
      },
    }),
  );
  localStorage.removeItem(STORE + ":" + who);
}
/** @param {string} [who] the person signed in @returns {Saved} */
export function read(who) {
  /** @type {any} */
  let saved = null;
  try {
    if (who) bringBack(who);
    saved = JSON.parse(localStorage.getItem(STORE) || "null");
  } catch (_) { /* no storage, or something else wrote there: start fresh */ }
  return {
    level: LEVELS.includes(saved?.level) ? saved.level : "Standard",
    // Before the three versions there was only a band or no band.
    gear: Object.hasOwn(GEAR, saved?.gear) ? saved.gear : saved?.band === false ? "body" : "bands",
    ball: saved?.ball !== false,
    goalie: saved?.goalie === true,
    silent: saved?.silent === true, // beeps in an iPhone's silent mode
    log: Array.isArray(saved?.log) ? saved.log.filter((e) => e && /^\d{4}-\d\d-\d\d$/.test(e.on)) : [],
    numbers: saved?.numbers && typeof saved.numbers === "object" ? saved.numbers : {},
    live: saved?.live?.week >= 1 && saved.live.week <= WEEKS.length && DAY_KEYS.includes(saved.live.day)
      ? saved.live
      : null,
    trip: /^(\d{4}-\d\d-\d\d|none)$/.test(saved?.trip) ? saved.trip : "",
    round: saved?.round > 1 ? Math.floor(saved.round) : 1,
    swims: {
      week: Math.min(5, Math.max(0, Math.floor(Number(saved?.swims?.week) || 0))),
      done: Array.isArray(saved?.swims?.done) ? saved.swims.done : [],
      again: Number(saved?.swims?.again) || 0,
    },
  };
}
/** @param {Saved} data */
export function save(data) {
  try {
    localStorage.setItem(STORE, JSON.stringify(data));
    return true;
  } catch (_) {
    return false; // storage is off or full: it still works until the page closes
  }
}

export const today = () => pacificDate(Date.now());
/** @param {Saved} data @param {Omit<Entry, "id">} entry */
export function addEntry(data, entry) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  data.log.push({ id, ...entry, ...(entry.week && data.round > 1 ? { round: data.round } : {}) });
  data.log.sort((a, b) => a.on.localeCompare(b.on));
  return save(data);
}
/** In this round of the 12 weeks. @param {Saved} data @param {number} week @param {string} day */
export const isDone = (data, week, day) =>
  data.log.some((e) => e.week === week && e.day === day && (e.round || 1) === (data.round || 1));
/** Sessions of the program that are done, each counted once. @param {Saved} data */
export const doneCount = (data) =>
  WEEKS.reduce((sum, _, i) => sum + DAY_KEYS.filter((d) => isDone(data, i + 1, d)).length, 0);
/** The first session that isn't done. @param {Saved} data */
export function nextUp(data) {
  for (let week = 1; week <= WEEKS.length; week++) {
    const day = DAY_KEYS.find((d) => !isDone(data, week, d));
    if (day) return { week, day };
  }
  return null;
}
/** The last thing someone wrote for an exercise, with the equipment they use now. @param {Saved} data @param {string} exercise */
export const lastTime = (data, exercise) =>
  [...data.log].reverse().find((e) => e.sets?.[exercise] && (e.gear || "bands") === data.gear)?.sets?.[exercise] || "";

/** The most reps someone has counted in a class, or 0. @param {Saved} data @param {string} id */
export const best = (data, id) => Math.max(0, ...data.log.map((e) => e.class === id ? e.count || 0 : 0));

/** Which week a day is in, counted from a Monday. @param {string} day */
export const weekOf = (day) => Math.floor((Date.parse(day) / DAY_MS + 3) / 7);
/** Weeks in a row with something logged. This week counts once there's something in it. @param {Saved} data */
export function weeksInARow(data, now = today()) {
  const weeks = new Set(data.log.map((e) => weekOf(e.on)));
  let week = weekOf(now), count = 0;
  if (!weeks.has(week)) week--;
  while (weeks.has(week--)) count++;
  return count;
}
/** The most weeks in a row there have ever been. @param {Saved} data */
function bestRun(data) {
  let best = 0, run = 0, last = NaN;
  for (const week of [...new Set(data.log.map((e) => weekOf(e.on)))].sort((a, b) => a - b)) {
    run = week === last + 1 ? run + 1 : 1;
    last = week;
    best = Math.max(best, run);
  }
  return best;
}
/** The days of the last 12 weeks, a column for each week from Monday. @param {Saved} data */
export function calendar(data, now = today()) {
  const on = new Set(data.log.map((e) => e.on)), monday = (weekOf(now) - 11) * 7 - 3;
  return Array.from({ length: 84 }, (_, i) => {
    const day = new Date((monday + i) * DAY_MS).toISOString().slice(0, 10);
    return { day, on: on.has(day), now: day === now, later: day > now };
  });
}

/** After two sessions in a row that felt the same way, the version to try. @param {Saved} data */
export function suggestLevel(data) {
  const last = data.log.filter((e) => e.feel).slice(-2);
  if (last.length < 2 || last.some((e) => e.level !== data.level || e.feel !== last[0].feel)) return null;
  const to = LEVELS[LEVELS.indexOf(data.level) + (last[0].feel === "easy" ? 1 : last[0].feel === "hard" ? -1 : 0)];
  return to && to !== data.level ? to : null;
}

/** @param {Saved} data */
function counts(data) {
  const day = (d) => data.log.filter((e) => e.day === d).length;
  // A badge from an earlier round stays.
  const rounds = Array.from({ length: data.round }, (_, i) => ({ ...data, round: i + 1 }));
  const weeks = (/** @type {number[]} */ all) =>
    rounds.some((r) => all.every((w) => DAY_KEYS.every((d) => isDone(r, w, d))));
  const days = [...new Set(data.log.map((e) => e.on))].sort();
  return {
    all: data.log.length,
    legs: day("a"),
    arms: day("b"),
    whole: day("c"),
    swims: data.log.filter((e) => e.swim || e.day === "swim" || e.title === "Swim").length,
    fullWeek: WEEKS.some((_, i) => weeks([i + 1])),
    base: weeks([1, 2, 3, 4]),
    strong: weeks([5, 6, 7, 8]),
    run: bestRun(data),
    back: days.some((d, i) => i > 0 && Date.parse(d) - Date.parse(days[i - 1]) >= 14 * DAY_MS),
    tested: ["push", "plank", "hold", "sit"].every((t) => data.numbers[t + 0] && data.numbers[t + 1]),
    done: Math.max(...rounds.map(doneCount)),
    classes: data.log.filter((e) => e.class).length,
    better: data.log.some((e, i) => {
      const before = e.count ? best({ ...data, log: data.log.slice(0, i) }, e.class || "") : 0;
      return before > 0 && Number(e.count) > before;
    }),
    ski: SKI.every((c) => data.log.some((e) => e.class === c.id)),
    stretch: data.log.filter((e) => classById(e.class || "")?.stretch || e.title === "Yoga or stretching").length,
    stretches: STRETCHES.every((c) => data.log.some((e) => e.class === c.id)),
  };
}
/** @type {{ id: string, face: string, name: string, how: string, got: (c: ReturnType<typeof counts>) => boolean }[]} */
const BADGES = [
  { id: "first", face: "1", name: "Feet wet", how: "Log your first workout", got: (c) => c.all >= 1 },
  { id: "week", face: "3", name: "Hat trick", how: "Finish all 3 sessions in a week", got: (c) => c.fullWeek },
  { id: "legs", face: "🦵", name: "Serving legs", how: "6 legs & hips sessions", got: (c) => c.legs >= 6 },
  { id: "arms", face: "💪", name: "Arms for days", how: "6 shoulders & core sessions", got: (c) => c.arms >= 6 },
  { id: "whole", face: "🔥", name: "The whole fantasy", how: "6 whole body sessions", got: (c) => c.whole >= 6 },
  { id: "swim", face: "🏊", name: "Lane hog", how: "3 swims on your own", got: (c) => c.swims >= 3 },
  { id: "class", face: "🪩", name: "Regular", how: "Take 5 classes", got: (c) => c.classes >= 5 },
  { id: "ski", face: "⛷️", name: "Off piste", how: "Do all 6 ski classes", got: (c) => c.ski },
  { id: "loose", face: "🪿", name: "Loosey goosey", how: "Stretch 5 times", got: (c) => c.stretch >= 5 },
  {
    id: "bend",
    face: "🤸",
    name: "Flexible about everything",
    how: "Do all " + STRETCHES.length + " stretch and mobility series",
    got: (c) => c.stretches,
  },
  { id: "better", face: "📈", name: "Outdid yourself", how: "Beat your own score in a class", got: (c) => c.better },
  { id: "run", face: "💍", name: "In a committed relationship", how: "Train 4 weeks in a row", got: (c) => c.run >= 4 },
  { id: "back", face: "↩", name: "It's giving comeback", how: "Come back after two weeks off", got: (c) => c.back },
  { id: "base", face: "⛺", name: "Base camp", how: "Finish weeks 1 to 4", got: (c) => c.base },
  { id: "strong", face: "🏋️", name: "Strong suit", how: "Finish weeks 5 to 8", got: (c) => c.strong },
  { id: "tested", face: "🧾", name: "Receipts", how: "Test your numbers in weeks 1 and 12", got: (c) => c.tested },
  { id: "all", face: "🌊", name: "You are the tsunami", how: "Finish all 36 sessions", got: (c) => c.done >= TOTAL },
];
/** @param {Saved} data */
export function badges(data) {
  const c = counts(data);
  return BADGES.map(({ got, ...b }) => ({ ...b, got: got(c) }));
}

const CHEERS = [
  "Somewhere, a goalie just got nervous.",
  "Your eggbeater got a little meaner today.",
  "You did that. In your living room, no less.",
  "Hydrate, diva.",
  "Those thighs are going to have opinions tomorrow.",
  "Set defenders hate this one weird program.",
  "Nobody saw that. We believe you.",
  "The pool is not ready for you.",
];
const SKI_CHEERS = [
  "Your thighs just bought a lift pass.",
  "The hot tub is that much closer.",
  "See you at the top. And at the lodge.",
];
const SOFT_CHEERS = [
  "Your shoulders have come down from your ears.",
  "Your eggbeater will thank you at the next practice.",
  "Loose. In the good way.",
  "Stretching counts. You're one of those people now.",
];
const WRAPS = [
  "Sit down, drink some water, accept the applause.",
  "The floor is yours. Lie on it if you need to.",
  "Take a bow, then take a shower.",
  "Somebody get this diva a towel.",
];
const SOFT_WRAPS = [
  "Get up slowly. You've earned slowly.",
  "Notice that? That's what loose feels like.",
  "Go be a puddle.",
];
/** What to say as the clock stops, before it's logged. @param {Saved} data @param {boolean} soft */
export const wrapLine = (data, soft) =>
  soft ? SOFT_WRAPS[data.log.length % SOFT_WRAPS.length] : WRAPS[data.log.length % WRAPS.length];

/** What to say after a session. @param {Saved} data @param {number} [week] @param {{ ski?: boolean, stretch?: boolean }} [cls] */
export function cheer(data, week, cls) {
  const done = doneCount(data);
  if (data.log.length === 1) return "First one done. You're really doing this.";
  if (week && done >= TOTAL) return "Twelve weeks. You are the tsunami.";
  if (week && DAY_KEYS.every((d) => isDone(data, week, d))) return "All three sessions this week. That's a hat trick.";
  if (cls?.stretch) return SOFT_CHEERS[data.log.length % SOFT_CHEERS.length];
  if (cls?.ski) return SKI_CHEERS[data.log.length % SKI_CHEERS.length];
  return CHEERS[data.log.length % CHEERS.length];
}
