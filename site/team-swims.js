// @ts-check
// The swims for a whole practice (team-sets.js), with the team swimming in the picture and a clock that runs the swim: the
// phone goes on the deck, counts, beeps, and says which group goes next. It's the same clock as the classes in Train at home.
import { runClass } from "./home-class.js?v=__BUILD__";
import { styled } from "./home-today.js?v=__BUILD__";
import { inWater } from "./swimmers.js?v=__BUILD__";
import { swimMinutes } from "./team-sets.js?v=__BUILD__";
import { add } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./team-sets.js").TeamSwim} TeamSwim */

// What the screen says halfway through a minute or longer.
const LINES = [
  "Halfway. Long strokes.",
  "Breathe whenever you want to.",
  "Halfway. Hips up.",
  "Look where you're going.",
  "Halfway. Say something nice to whoever is next to you.",
];

/** A swim as something the clock can run. @param {TeamSwim} swim @param {number} size
 * @returns {import("./home-classes.js").Timed} */
export const timed = (swim, size) => ({
  name: swim.title,
  light: swim.light,
  lines: LINES,
  blocks: swim.parts(size).map(({ turns, ...part }) => ({ ...part, stations: turns, together: true })),
  own: Object.fromEntries(
    Object.entries(swim.turns).map(([id, { people, group, ...turn }]) => [id, {
      ...turn,
      light: group && (group === "a" ? "pink" : "blue"),
      picture: (moving) => inWater(people, moving),
    }]),
  ),
});

/** The picture on a swim's card. @param {TeamSwim} swim */
export async function cover(swim) {
  await styled();
  return inWater(swim.cover);
}

/** Runs a swim over the whole screen. after gets the minutes when it ran to the end, or 0 if someone left early.
 * @param {TeamSwim} swim @param {number} size @param {(minutes: number) => void} after */
export async function start(swim, size, after) {
  await styled();
  const close = (/** @type {number} */ minutes) => {
    room.remove();
    after(minutes);
  };
  const room = runClass({
    cls: timed(swim, size),
    onDone: () => close(swimMinutes(swim, size)),
    onStop: () => close(0),
  });
  room.classList.add("swim-class");
  add(document.body, room);
}
