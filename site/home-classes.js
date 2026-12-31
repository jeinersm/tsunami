// @ts-check
// The timed classes on Train at home: what's in each one, the clock it runs on, and the plan for a ski trip.
// home-class.js runs them. The ideas behind them are in docs/home-program.md.
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";

/** Stations are done in order for a number of rounds, each for work seconds and then rest seconds. together means that
 * people who share a screen all do the same thing, such as the warm-up.
 * @typedef {{ title: string, stations: string[], work: number, rest: number, rounds: number, say?: string,
 *   together?: boolean }} Block */
/** light is the color of the room while you work. run is how hard a ski class is, as on a trail map. count is the exercise
 * whose reps people count in its last round, so they have a score to beat next time.
 * @typedef {{ id: string, name: string, ski?: boolean, easy?: boolean,
 *   light: string, kind: string, about: string, polo?: string, run?: string,
 *   count?: { id: string, what: string }, blocks: Block[] }} Class */

const warm = (...stations) => ({ title: "Warm-up", stations, work: 40, rest: 10, rounds: 1, together: true });
const cool = (...stations) => ({ title: "Cool-down", stations, work: 45, rest: 10, rounds: 1, together: true });

/** @type {Class[]} */
export const CLASSES = [
  // The ski series, in the order to do it.
  {
    id: "bunny",
    run: "green",
    count: { id: "squat", what: "squats" },
    name: "Bunny Slope",
    ski: true,
    light: "blue",
    kind: "Legs & balance",
    about: "Start here. Learn the ski positions at an easy pace.",
    polo: "The tuck and the wide squat are close to how your legs sit in eggbeater.",
    blocks: [
      warm("march", "inchworm", "hipSwitch"),
      {
        title: "Find your feet",
        stations: ["squat", "balance", "tuck", "bridge"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Slow and tidy. Nobody is watching except everybody.",
      },
      {
        title: "Side to side",
        stations: ["lateralLunge", "deadBug", "wallSit"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Knees over toes, like you're steering with them.",
      },
      cool("hipFlexor", "rockBack"),
    ],
  },
  {
    id: "chair",
    run: "blue",
    count: { id: "splitSquat", what: "split squats" },
    name: "First Chair",
    ski: true,
    light: "purple",
    kind: "Leg endurance",
    about: "Long holds and slow squats, so your legs last past lunch.",
    polo: "The same burn as holding your position on set for a whole possession.",
    blocks: [
      warm("run", "hipSwitch", "lateralLunge"),
      {
        title: "Lift line",
        stations: ["wallSit", "splitSquat", "tuck"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Take three seconds on the way down. Slow is what your legs do all day on a hill.",
      },
      {
        title: "Back of the legs",
        stations: ["hinge", "hamWalkout", "adductor"],
        work: 40,
        rest: 20,
        rounds: 2,
        say: "Press through your heels and feel the back of your legs work.",
      },
      {
        title: "Last run of the day",
        stations: ["wallSit", "wideHold"],
        work: 45,
        rest: 15,
        rounds: 2,
        say: "This is where people fall over. Not you.",
      },
      cool("hipFlexor", "rockBack", "child"),
    ],
  },
  {
    id: "moguls",
    run: "black",
    count: { id: "climbers", what: "mountain climbers" },
    name: "Moguls",
    ski: true,
    light: "red",
    kind: "Quick feet",
    about: "Side-to-side jumps with soft landings, and enough rest to do them well.",
    polo: "Quick legs get you off the wall and up for a block.",
    blocks: [
      warm("jacks", "lateralLunge", "bridge"),
      {
        title: "Bumps",
        stations: ["sideHops", "deadBug", "skater", "balance"],
        work: 25,
        rest: 25,
        rounds: 3,
        say: "Land quietly. If the neighbors can hear you, bend your knees more.",
      },
      {
        title: "Between the trees",
        stations: ["run", "tuck", "climbers", "sidePlank"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Quick feet, calm shoulders.",
      },
      cool("hipFlexor", "child"),
    ],
  },
  {
    id: "powder",
    run: "blue",
    count: { id: "pushUp", what: "push-ups" },
    name: "Fresh Powder",
    ski: true,
    easy: true,
    light: "teal",
    kind: "Core & balance",
    about: "Core and one-leg work with no jumping. Good for the days between hard classes.",
    polo: "A steady middle is what your shot turns on.",
    blocks: [
      warm("march", "openBook", "plusPushUp"),
      {
        title: "Float",
        stations: ["balance", "sidePlank", "hinge", "bearTaps"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Pick a spot on the wall and stare at it like it owes you money.",
      },
      {
        title: "Dig out",
        stations: ["hollow", "bridge", "pushUp"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Push-ups are how you get up after a fall. Practice looking good doing it.",
      },
      cool("openBook", "hipFlexor", "child"),
    ],
  },
  {
    id: "diamond",
    run: "black",
    count: { id: "climbers", what: "mountain climbers" },
    name: "Black Diamond",
    ski: true,
    light: "red",
    kind: "Everything",
    about: "The big one. Holds, jumps and core, one after the other.",
    polo: "Hard legs, a short rest, then go again. That's a fourth quarter.",
    blocks: [
      warm("run", "inchworm", "lateralLunge", "bridge"),
      {
        title: "Drop in",
        stations: ["sideHops", "splitSquat", "climbers", "wallSit"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Start at a pace you can keep. The hill is long.",
      },
      {
        title: "Steep",
        stations: ["skater", "hinge", "bearTaps", "tuck"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Soft knees, big energy.",
      },
      {
        title: "Run it out",
        stations: ["run", "wideHold"],
        work: 30,
        rest: 15,
        rounds: 3,
        say: "Empty the tank. Leave some for the hot tub.",
      },
      cool("hipFlexor", "rockBack", "child"),
    ],
  },
  {
    id: "apres",
    run: "lodge",
    name: "Après",
    ski: true,
    easy: true,
    light: "pink",
    kind: "Stretch",
    about: "For the evening after skiing, or the day after a hard class. Robe optional.",
    polo: "The hips and upper back are the same ones that get tight from eggbeater and throwing.",
    blocks: [
      {
        title: "Unclip",
        stations: ["march", "hipSwitch", "openBook"],
        work: 45,
        rest: 10,
        rounds: 1,
        together: true,
        say: "Boots off. Breathe out longer than you breathe in.",
      },
      {
        title: "Melt",
        stations: ["hipFlexor", "rockBack", "bridge", "child"],
        work: 60,
        rest: 10,
        rounds: 2,
        together: true,
        say: "Nothing here should hurt. If it does, do less.",
      },
    ],
  },
  // For any time of year.
  {
    id: "dark",
    count: { id: "squat", what: "squats" },
    name: "After Dark",
    light: "red",
    kind: "Cardio & strength",
    about: "Lights low, music loud. Swap between fast rounds and floor work, twice.",
    blocks: [
      warm("jacks", "inchworm", "hipSwitch"),
      {
        title: "Fast",
        stations: ["run", "climbers", "jacks"],
        work: 40,
        rest: 15,
        rounds: 2,
        say: "Turn it up. The music does half the work.",
      },
      {
        title: "Floor",
        stations: ["pushUp", "row", "press", "hollow"],
        work: 40,
        rest: 20,
        rounds: 2,
        say: "Slow it down and make every rep look expensive.",
      },
      {
        title: "Fast again",
        stations: ["run", "sprawl", "skater"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Second song energy.",
      },
      {
        title: "Floor again",
        stations: ["squat", "bridge", "sidePlank"],
        work: 40,
        rest: 20,
        rounds: 2,
        say: "Last block. Finish it like the lights are about to come on.",
      },
      cool("hipFlexor", "crossBody", "child"),
    ],
  },
  {
    id: "stage",
    count: { id: "pushUp", what: "push-ups" },
    name: "Main Stage",
    light: "purple",
    kind: "Strength",
    about: "Three small circuits, three times each. Bring a heavy backpack.",
    blocks: [
      warm("march", "wallSlide", "bridge"),
      {
        title: "Opening number",
        stations: ["squat", "pushUp", "deadBug"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Big, clean reps. They paid for the front row.",
      },
      {
        title: "Costume change",
        stations: ["splitSquat", "row", "sidePlank"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "Shoulders back. Wear it like you mean it.",
      },
      {
        title: "Encore",
        stations: ["hinge", "press", "seatedEgg"],
        work: 40,
        rest: 20,
        rounds: 3,
        say: "They're still clapping. Keep going.",
      },
      cool("hipFlexor", "doorway", "child"),
    ],
  },
  {
    id: "counter",
    count: { id: "sprawl", what: "sprawls" },
    name: "Counterattack",
    light: "blue",
    kind: "Cardio",
    about: "Short and very fast. 20 seconds hard, 10 seconds off, eight times over.",
    blocks: [
      warm("run", "jacks", "lateralLunge", "plusPushUp"),
      {
        title: "Steal",
        stations: ["run", "climbers"],
        work: 20,
        rest: 10,
        rounds: 4,
        say: "You just stole the ball. Go.",
      },
      {
        title: "Swim it down",
        stations: ["jacks", "sprawl"],
        work: 20,
        rest: 10,
        rounds: 4,
        say: "Two strokes ahead of the defense. Stay there.",
      },
      {
        title: "Shoot",
        stations: ["skater", "run"],
        work: 20,
        rest: 10,
        rounds: 4,
        say: "Nobody between you and the goalie.",
      },
      cool("hipFlexor", "child"),
    ],
  },
  {
    id: "tea",
    count: { id: "squat", what: "squats" },
    name: "Tea Dance",
    easy: true,
    light: "pink",
    kind: "Easy on the joints",
    about: "Whole body with no jumping. Good for a sore day, thin floors or your first class.",
    blocks: [
      warm("march", "hipSwitch", "wallSlide"),
      {
        title: "First dance",
        stations: ["squat", "row", "bridge", "bearTaps"],
        work: 35,
        rest: 20,
        rounds: 2,
        say: "Sunday afternoon pace. No one's rushing you.",
      },
      {
        title: "Stay for one more",
        stations: ["lateralLunge", "pushUp", "hinge", "deadBug"],
        work: 35,
        rest: 20,
        rounds: 2,
        say: "You said you'd leave at six. It's ten.",
      },
      cool("hipFlexor", "openBook", "child"),
    ],
  },
  {
    id: "eggs",
    name: "Eggs Benefit",
    count: { id: "cornerReach", what: "corner reaches" },
    light: "teal",
    kind: "Eggbeater legs",
    about: "Hips, inner thighs and a lot of whisking. No pool and no hollandaise.",
    blocks: [
      warm("march", "hipSwitch", "lateralLunge"),
      {
        title: "Crack",
        stations: ["wideHold", "bridge", "adductor"],
        work: 35,
        rest: 20,
        rounds: 2,
        say: "Inner thighs first. They'll have something to say about it tomorrow.",
      },
      {
        title: "Whisk",
        stations: ["seatedEgg", "wallSit", "seatedEgg", "deadBug"],
        work: 40,
        rest: 20,
        rounds: 2,
        say: "Big slow circles. Toes up as each foot sweeps in.",
      },
      {
        title: "Serve",
        stations: ["cornerReach", "squat", "wideHold"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Hips high, hands up. Make them shoot around you.",
      },
      cool("rockBack", "hipFlexor", "child"),
    ],
  },
  {
    id: "cold",
    name: "Cold Shoulder",
    easy: true,
    count: { id: "pushUp", what: "push-ups" },
    light: "blue",
    kind: "Shoulder care & core",
    about: "Looks after the arm you throw with. Good the day after a hard practice.",
    blocks: [
      warm("wallSlide", "openBook", "plusPushUp"),
      {
        title: "Look away",
        stations: ["pullApart", "rotation", "deadBug"],
        work: 40,
        rest: 15,
        rounds: 2,
        say: "Light and smooth. This one isn't about winning.",
      },
      {
        title: "Turn your back",
        stations: ["row", "ytw", "sidePlank"],
        work: 40,
        rest: 20,
        rounds: 2,
        say: "Squeeze your shoulder blades like you're holding a grudge between them.",
      },
      {
        title: "Leave them on read",
        stations: ["swimPull", "pushUp", "bearTaps"],
        work: 35,
        rest: 20,
        rounds: 2,
        say: "Long arms, quiet hips.",
      },
      cool("crossBody", "doorway", "child"),
    ],
  },
];
/** @param {string} id */
export const classById = (id) => CLASSES.find((c) => c.id === id);
export const SKI = CLASSES.filter((c) => c.ski);

// Done on one side and then the other, so the time is split.
const SIDES = new Set([
  "openBook",
  "splitSquat",
  "hinge",
  "adductor",
  "row",
  "rotation",
  "sidePlank",
  "balance",
  "hipFlexor",
  "rockBack",
  "crossBody",
  "doorway",
]);
const READY = 10, WATER = 45;

/** @typedef {{ kind: "ready" | "work" | "rest" | "water", seconds: number, block: number, station: number, round: number,
 *   id: string, half: boolean, count?: boolean }} Beat */
/** A class as a list of beats, each some seconds long. A rest names the station that comes next.
 * @param {Class} c @returns {Beat[]} */
export function timeline(c) {
  /** @type {Beat[]} */
  const work = [];
  c.blocks.forEach((b, block) => {
    for (let round = 1; round <= b.rounds; round++) {
      b.stations.forEach((id, station) =>
        work.push({ kind: "work", seconds: b.work, block, station, round, id, half: SIDES.has(id) })
      );
    }
  });
  const last = work.map((b) => b.id === c.count?.id).lastIndexOf(true);
  if (last >= 0) work[last].count = true;
  return work.flatMap((beat, i) => {
    const before = work[i - 1], fresh = before && before.block !== beat.block;
    // The first circuit follows the warm-up without a long stop.
    const water = fresh && !c.blocks[before.block].together && !c.blocks[beat.block].together;
    const seconds = !before ? READY : water ? WATER : c.blocks[before.block].rest;
    /** @type {Beat["kind"]} */
    const kind = !before ? "ready" : water ? "water" : "rest";
    return [{ ...beat, count: false, kind, seconds: fresh && !water ? Math.max(20, seconds) : seconds }, beat];
  });
}
/** @param {Class} c */
export const classMinutes = (c) => Math.round(timeline(c).reduce((sum, b) => sum + b.seconds, 0) / 60);
/** What to have nearby. @param {Class} c @param {(id: string) => boolean} without exercises done with no band */
export const classKit = (c, without) => [
  ...new Set(
    c.blocks.flatMap((b) => b.stations).flatMap((id) =>
      without(id)
        ? []
        : (EXERCISES[id].kit || "").toLowerCase().split(/,? or a |,? or |, /).map((x) =>
          x === "water bottle" ? "water bottles" : x
        )
    ).filter(Boolean),
  ),
];

const DAY_MS = 864e5;
/** @param {string} day @param {number} by */
const shift = (day, by) => new Date(Date.parse(day) + by * DAY_MS).toISOString().slice(0, 10);
/** The team's ski trip. Everyone gets a countdown to it unless they pick their own dates or say they aren't going. */
export const TEAM_TRIP = { start: "2027-03-11", end: "2027-03-14", dates: "March 11 to 14" };
/** The trip someone is counting down to: their own while it lasts, then the team's. They give only the first day of their
 * own, so it lasts ten days. @param {string} now @param {string} own a day, "none" for not going, or "" */
export function nextTrip(now, own) {
  if (/^\d/.test(own) && now <= shift(own, 9)) return { start: own, team: false };
  return own !== "none" && now <= TEAM_TRIP.end ? { start: TEAM_TRIP.start, team: true } : null;
}
/** The ski plan starts this many days before a trip that's far enough away. */
export const PLAN_DAYS = 25;

/** Which class to do on which day before a ski trip: every other day for up to four weeks, nothing hard in the last two
 * days, and a stretch the day before. @param {string} now @param {string} trip @param {number} done ski classes so far
 * @returns {{ on: string, id: string }[]} */
export function skiPlan(now, trip, done) {
  const days = [];
  for (let on = shift(trip, -3); on >= now && days.length < 12; on = shift(on, -2)) days.unshift(on);
  const order = ["chair", "powder", "moguls", "diamond"];
  const plan = days.map((on, i) => {
    const at = done + i;
    // The last one before the trip is the one with no jumping, so legs arrive fresh.
    return { on, id: !at ? "bunny" : i && i === days.length - 1 ? "powder" : order[(at - 1) % order.length] };
  });
  const eve = shift(trip, -1);
  return eve >= now ? [...plan, { on: eve, id: "apres" }] : plan;
}

/** Today's class when there is no ski plan: a hard one, a different one each day, or an easy one the day after something
 * hard. @param {string} now @param {{ on: string, class?: string, day?: string }[]} log */
export function classForToday(now, log) {
  const day = Date.parse(now) / DAY_MS;
  const tired = log.some((e) => {
    const hard = e.class ? !classById(e.class)?.easy : ["a", "b", "c"].includes(String(e.day));
    return hard && (e.on === now || e.on === shift(now, -1));
  });
  const picks = tired ? ["cold", "tea", "apres"] : ["stage", "eggs", "dark", "counter"];
  return { id: picks[day % picks.length], tired };
}
