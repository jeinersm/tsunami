// @ts-check
// What someone can put in a swim set they make themselves (set-maker.js): the parts to pick from, and how a set is written in a
// link. Where the ideas come from is in guide-sources.js, with the other swims for practice.
import { EACH, KINDS } from "./team-sets.js?v=__BUILD__";

/** of is how many someone can pick, and minutes is how long that many take, with the rest.
 * @typedef {{ id: string, title: string, about: string, of: number[], usual: number, line: (n: number) => string,
 *   minutes: (n: number) => number }} Idea */
/** A part of a set: an idea and how many, or something they wrote.
 * @typedef {{ idea: string, n: number } | { text: string, minutes: number }} Part */
/** @typedef {{ title: string, parts: Part[] }} OwnSet */

const LENGTHS = [2, 4, 6, 8, 10, 12], SOME = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20];
/** @param {string} id @param {string} title @param {string} about @param {number} on seconds for each @param {(n: number) => string} line
 * @param {number} usual @param {number[]} [of] @returns {Idea} */
const idea = (id, title, about, on, line, usual, of = SOME) => ({
  id,
  title,
  about,
  of,
  usual,
  line,
  minutes: (n) => n * on / 60,
});
/** @param {boolean} ball @returns {Idea[]} */
const sprints = (ball) =>
  Object.entries(KINDS).filter(([, k]) => k.ball === ball).map(([id, k]) =>
    idea(
      id,
      k.title,
      k.written,
      k.race ? k.work + 20 : k.work * 2,
      (n) => `${n} × ${k.title}${k.race ? ", both of you" : ball ? ", with the ball" : ", no ball"}: ${k.written}`,
      EACH,
    )
  );
const easy = (/** @type {string} */ id, /** @type {string} */ about) =>
  idea(id, "Easy swimming", about, 1.5, (n) => `${n} easy, any stroke`, 100, [50, 100, 200, 300]);

/** @type {[string, Idea[]][]} */
export const IDEAS = [
  ["Warm-up", [
    easy("easy", "Any stroke, at a speed you could chat at"),
    idea(
      "build",
      "Build",
      "Start easy and finish fast",
      45,
      (n) => `${n} × 25 on :45: start easy and finish fast`,
      4,
      LENGTHS,
    ),
    idea(
      "roll",
      "Back to front",
      "Start on your back, and roll over halfway",
      45,
      (n) => `${n} × 25 on :45: start on your back, then roll onto your front halfway`,
      4,
      LENGTHS,
    ),
    idea(
      "kick",
      "Kick",
      "Breaststroke kick with your head up",
      60,
      (n) => `${n} × 25 on 1:00: breaststroke kick with your head up`,
      4,
      LENGTHS,
    ),
  ]],
  // The ones the team already knows, from our own practice plans.
  ["Tsunami's own", [
    idea(
      "tsunami",
      "Tsunami sprints",
      "From 2 meters: flags and back, middle and back, far flags and back, far wall and back",
      180,
      (n) =>
        `${n} × Tsunami sprint: from 2 meters to the flags, the middle, the far flags and the far wall, back to 2 meters after each. Rest 1:00`,
      2,
      [1, 2, 3, 4, 5, 6],
    ),
    idea(
      "whistle",
      "Follow the whistle",
      "Swim hard, and turn around every time you hear it",
      60,
      (n) => `${n} × :30 swim hard, and turn around every time I whistle / :30 rest`,
      2,
      [1, 2, 3, 4, 5, 6],
    ),
    idea(
      "corkscrew",
      "Corkscrew",
      "Swim to the middle, 3 strokes on your back, then sprint to the wall",
      45,
      (n) => `${n} × 25 on :45, corkscrew: swim to the middle, 3 strokes on your back, then sprint to the wall`,
      2,
      LENGTHS,
    ),
    idea(
      "release",
      "Swivel and go",
      "Swivel your hips, sprint 3 strokes, then go a new way",
      40,
      (n) => `${n} × :20 swivel your hips, sprint 3 strokes, then go a new way / :20 rest`,
      2,
    ),
    idea(
      "slam",
      "Fake and slam",
      "Swim 5 strokes with the ball, pick it up, fake, and slam it down",
      60,
      (n) => `${n} × 25 on 1:00: swim 5 strokes with the ball, pick it up, fake, slam it down, and do it again`,
      2,
      LENGTHS,
    ),
    idea(
      "battle",
      "Eggbeater battle",
      "Back to back with a partner, and push",
      30,
      (n) => `${n} × :20 eggbeater battle, back to back, and push / :10 rest`,
      10,
    ),
    idea(
      "drag",
      "Tow a friend",
      "They hold your ankles and kick. Switch at the wall. First pair back wins",
      120,
      (n) =>
        `${n} × tow race, in pairs: your partner holds your ankles and kicks. Switch at the wall. First pair back wins`,
      2,
      [1, 2, 3, 4, 5, 6],
    ),
  ]],
  ["Sprints, no ball", [
    ...sprints(false),
    idea(
      "point",
      "Follow the point",
      "Everyone sprints the way you point, and turns when you do",
      60,
      (n) => `${n} × :30 sprint the way I point, and turn when I do / :30 rest`,
      3,
      [1, 2, 3, 4, 5, 6],
    ),
    idea(
      "chase",
      "Foot tag",
      "Start a body length behind, and tap a foot before the other 2-meter line",
      35,
      (n) => `${n} × Foot tag, in pairs: start a body length behind, and tap a foot before the other 2-meter line`,
      2,
    ),
    idea(
      "relay",
      "Relay",
      "Teams of three. A length each, twice",
      180,
      (n) => `${n} × relay, teams of three: a length each, twice`,
      2,
      [1, 2, 3, 4, 5, 6],
    ),
    idea(
      "zigzag",
      "Zigzag",
      "Change direction every few strokes, with a big kick",
      45,
      (n) => `${n} × 25 on :45, zigzag: change direction every few strokes, with a big kick`,
      2,
      LENGTHS,
    ),
    idea(
      "meet",
      "High five in the middle",
      "Start at opposite ends, sprint to the middle, high five, and sprint home",
      60,
      (n) => `${n} × high five: start at opposite ends, sprint to the middle, high five, and sprint home`,
      2,
    ),
  ]],
  ["Sprints with a ball", [
    ...sprints(true),
    idea(
      "ball-relay",
      "Ball relay",
      "Teams of three. Swim the ball a length, then hand it over",
      180,
      (n) => `${n} × ball relay, teams of three: swim it a length each, twice, and hand it over`,
      2,
      [1, 2, 3, 4, 5, 6],
    ),
    idea(
      "header",
      "Header and chase",
      "Head the ball forward, sprint to it, and do it again",
      60,
      (n) => `${n} × 25 on 1:00, header and chase: head the ball forward, sprint to it, and do it again`,
      2,
      LENGTHS,
    ),
    idea(
      "silly",
      "Silly relay",
      "Swim with the ball between your knees, then your feet",
      180,
      (n) =>
        `${n} × silly relay, teams of three: a length with the ball between your knees, then one with it between your feet`,
      1,
      [1, 2, 3, 4],
    ),
  ]],
  ["Legs", [
    idea(
      "hands",
      "Hands up",
      "Eggbeater with both hands out of the water",
      30,
      (n) => `${n} × :15 eggbeater with both hands out of the water / :15 rest`,
      4,
    ),
    idea(
      "overhead",
      "Ball up",
      "Eggbeater with the ball over your head",
      30,
      (n) => `${n} × :15 eggbeater with the ball over your head / :15 rest`,
      4,
    ),
    idea(
      "jumps",
      "Jumps",
      "Eggbeater, and jump every 5 seconds",
      30,
      (n) => `${n} × :15 eggbeater with a jump every 5 seconds / :15 rest`,
      4,
    ),
    idea(
      "walk",
      "Carry the ball",
      "Eggbeater forward with the ball held up, ready to pass",
      75,
      (n) => `${n} × 25 on 1:15: eggbeater forward with the ball held up, ready to pass`,
      2,
      LENGTHS,
    ),
  ]],
  ["Endurance", [
    idea(
      "hundreds",
      "100s",
      "The same speed every time, with about 30 seconds of rest",
      150,
      (n) => `${n} × 100 on 2:30: the same speed every time`,
      4,
      [2, 3, 4, 5, 6, 7, 8, 10],
    ),
    idea(
      "fifties",
      "50s",
      "The same speed every time, with about 15 seconds of rest",
      75,
      (n) => `${n} × 50 on 1:15: the same speed every time`,
      6,
      LENGTHS,
    ),
  ]],
  ["Cool-down", [
    easy("down", "Any stroke, as slow as you like"),
  ]],
];
const ALL = IDEAS.flatMap(([, ideas]) => ideas);
export const ideaOf = (/** @type {string} */ id) => ALL.find((x) => x.id === id);
/** @param {Part} p */
export const lineOf = (p) => ("text" in p ? p.text : ideaOf(p.idea)?.line(p.n) || "");
/** A part as it's read out. What someone wrote stays as they wrote it. @param {Part} p @param {(text: string) => string} swim changes
 * a distance to match the pool */
export const readOut = (p, swim) => ("text" in p ? p.text : swim(lineOf(p)));
/** The pool a set is swum in: swim changes a distance to match it, and slower is how much longer a length takes.
 * @typedef {{ swim: (text: string) => string, slower: number }} Pool */
/** How long a part takes in this pool: longer lengths get longer send-offs, and easy swimming takes longer too.
 * @param {Part} p @param {Pool} pool */
function minutesFor(p, { swim, slower }) {
  if ("text" in p) return p.minutes;
  const usual = ideaOf(p.idea)?.minutes(p.n) || 0, was = lineOf(p);
  const sendOff = (/** @type {string} */ line) => {
    const [, min, sec] = /\bon (\d*):(\d\d)\b/.exec(line) || [];
    return sec ? Number(min) * 60 + Number(sec) : 0;
  };
  if (sendOff(was)) return usual * sendOff(swim(was)) / sendOff(was);
  return p.idea === "easy" || p.idea === "down" ? usual * slower : usual;
}
/** @param {OwnSet} s @param {Pool} pool */
export const minutesOf = (s, pool) => Math.round(s.parts.reduce((sum, p) => sum + minutesFor(p, pool), 0));

export const MOST = 20, TEXT = 160, TITLE = 60;
/** Only what a set can hold, from a link or from this device, so one that someone changed can't break the page.
 * @param {any} x @returns {OwnSet | null} */
export function clean(x) {
  if (!x || !Array.isArray(x.parts)) return null;
  /** @type {Part[]} */
  const parts = x.parts.slice(0, MOST).flatMap((/** @type {any} */ p) => {
    if (typeof p?.text === "string" && p.text.trim()) {
      return [{
        text: p.text.trim().slice(0, TEXT),
        minutes: Math.min(60, Math.max(0, Math.round(Number(p.minutes) || 0))),
      }];
    }
    return ideaOf(p?.idea)?.of.includes(p.n) ? [{ idea: p.idea, n: p.n }] : [];
  });
  return { title: String(x.title || "").trim().slice(0, TITLE), parts };
}
/** A set as the end of a link. @param {OwnSet} s */
export function toLink(s) {
  const short = [s.title, ...s.parts.map((p) => ("text" in p ? [p.text, p.minutes, 1] : [p.idea, p.n]))];
  return "make-" + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(short))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** @param {string} link @returns {OwnSet | null} */
export function fromLink(link) {
  try {
    const bytes = atob(link.slice(5).replace(/-/g, "+").replace(/_/g, "/"));
    const [title, ...parts] = JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))));
    return clean({
      title,
      parts: parts.map((/** @type {any[]} */ [a, b, own]) => own ? { text: a, minutes: b } : { idea: a, n: b }),
    });
  } catch (_) {
    return null;
  }
}
