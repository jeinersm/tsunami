// @ts-check
// The swims for a whole practice, as words and numbers. swim-sets.js shows them with the other sets and practice plans use them,
// so this file stays small. team-swims.js draws the swimmers and runs the clock.
//
// They follow page 37 of USA Water Polo's coaching manual: 5 to 15 seconds at a time, heads up, starting flat in the water
// and not off the wall, with at least as much rest as swimming, and 10 or more sprints. Long Program is the one for endurance, from page 85: 5 to 10
// swims of 100, with 30 seconds of rest.

/** One thing to do on the clock. group is who's working, a or b. people are the swimmers in the picture, the one in front first.
 * call is the big word on the screen, and words say what to do.
 * @typedef {{ name: string, words: string, call?: string, group?: "a" | "b", seconds?: number,
 *   people: import("./swimmers.js").Swimmer[] }} Turn */
/** before is how long everyone rests before this part starts.
 * @typedef {{ title: string, turns: string[], work: number, rest: number, rounds: number, before?: number, say?: string,
 *   unit?: string }} Part */
/** sizes is what someone can pick, such as how many sprints, and parts makes the clock for it.
 * @typedef {{ id: string, title: string, kind: string, steps: string[], levels?: Record<string, string>, light: string,
 *   cover: import("./swimmers.js").Swimmer[], sizes?: { label: string, unit: string, of: number[], usual: number },
 *   turns: Record<string, Turn>, parts: (size: number) => Part[] }} TeamSwim */

const SPRINT = "Head up, all out, to the far flags.";
/** n of something in parts of ten, with a minute for everyone in between. @param {number} n @param {Omit<Part, "rounds" | "title">} part */
const tens = (n, part) =>
  Array.from({ length: Math.ceil(n / 10) }, (_, i) => ({
    ...part,
    title: "Set " + (i + 1),
    rounds: Math.min(10, n - i * 10),
    before: i ? 60 : undefined,
    say: i ? "Everyone rests for a minute." : part.say,
  }));

/** Practice plans keep these ids, so don't change one. @type {TeamSwim[]} */
export const TEAM_SWIMS = [
  {
    id: "swim-warm-up",
    title: "Opening Number",
    kind: "warm-up",
    light: "teal",
    cover: [{ who: "otter", move: "back" }],
    steps: [
      "2 minutes of easy freestyle.",
      "1 minute on your back, kicking, with your hands by your hips.",
      "1 minute of easy swimming with your head up.",
      "1 minute of hip turns: swim six strokes on your back, roll onto your front, and swim six more.",
      "1 minute of eggbeater, with your hands on the surface.",
      "1 minute of lengths that start easy and finish fast.",
    ],
    levels: {
      Easier: "Stop at the wall whenever you want to. In shallow water, swap eggbeater for breaststroke kick.",
      Harder: "Bring a ball for the head-up minute, and keep both hands out of the water for the eggbeater.",
    },
    turns: {
      easy: {
        name: "Easy freestyle",
        words: "Any speed you could chat at.",
        seconds: 120,
        people: [{ who: "honey", move: "easy" }],
      },
      back: {
        name: "On your back",
        words: "Kick, with your hands by your hips.",
        people: [{ who: "otter", move: "back" }],
      },
      up: {
        name: "Head up",
        words: "Easy strokes, looking where you're going.",
        people: [{ who: "sky", move: "easy" }],
      },
      turn: {
        name: "Hip turns",
        words: "Six strokes on your back, then roll over and swim six more.",
        people: [{ who: "rose", move: "easy" }, { who: "rose", move: "back" }],
      },
      egg: { name: "Eggbeater", words: "Hands on the surface, hips up.", people: [{ who: "deep", move: "low" }] },
      build: {
        name: "Easy to fast",
        words: "Start each length easy and finish it fast.",
        people: [{ who: "umber", move: "sprint" }],
      },
    },
    parts: () => [{
      title: "Warm-up",
      turns: ["easy", "back", "up", "turn", "egg", "build"],
      work: 60,
      rest: 5,
      rounds: 1,
    }],
  },
  {
    id: "swim-sprint",
    title: "Lip Sprint for Your Life",
    kind: "sprints",
    light: "pink",
    cover: [{ who: "queen", move: "sprint" }],
    sizes: { label: "Sprints each", unit: "sprints each", of: [10, 20, 30], usual: 20 },
    steps: [
      "Split into group A and group B, and give each group half of the pool.",
      "Lie flat in the water under the backstroke flags. Don't hold the wall or push off it.",
      "On the beep, group A sprints to the flags at the other end with their heads up. That's about 15 yards.",
      "Group B goes 10 seconds later, while group A rests. Keep taking turns, back and forth.",
      "After every 10 sprints, everyone rests for a minute.",
    ],
    levels: {
      Easier: "Swim every other sprint, or go as far as you can until the next beep and swim the rest easy.",
      Standard: "Swim them all, and try to make the last one as fast as the first.",
      Harder: "Start in eggbeater with both hands out of the water, or swim with a ball.",
    },
    turns: {
      a: {
        name: "Group A sprints",
        call: "Group A",
        group: "a",
        words: SPRINT,
        people: [{ who: "umber", move: "sprint" }],
      },
      b: {
        name: "Group B sprints",
        call: "Group B",
        group: "b",
        words: SPRINT,
        people: [{ who: "elf", move: "sprint" }],
      },
    },
    parts: (n) =>
      tens(n, {
        unit: "sprint",
        turns: ["a", "b"],
        work: 10,
        rest: 0,
        say: "Lie flat under the flags.",
      }),
  },
  {
    id: "swim-chase",
    title: "Wig Snatch",
    kind: "chases, in pairs",
    light: "purple",
    cover: [{ who: "sealion", move: "sprint" }, { who: "shark", move: "sprint" }],
    sizes: { label: "Chases", unit: "chases", of: [10, 16, 20], usual: 10 },
    steps: [
      "Find a partner about your speed. One of you is A and the other is B.",
      "Lie flat in the water under the backstroke flags, with one of you a body length in front.",
      "On the beep, you both sprint to the flags at the other end with your heads up.",
      "The one behind wins by tapping a foot before the flags. Tap it, don't grab it.",
      "Take 20 seconds to line up again, and switch who's in front every time.",
    ],
    levels: {
      Easier: "Start two body lengths ahead, or chase every other one.",
      Standard: "Start one body length ahead.",
      Harder: "Start facing away from the far flags, and turn around when you hear the beep.",
    },
    turns: {
      a: {
        name: "A is in front",
        call: "Go!",
        group: "a",
        words: "B chases. Tap a foot before the flags.",
        people: [{ who: "sealion", move: "sprint" }, { who: "shark", move: "sprint" }],
      },
      b: {
        name: "B is in front",
        call: "Go!",
        group: "b",
        words: "A chases. Tap a foot before the flags.",
        people: [{ who: "shark", move: "sprint" }, { who: "sealion", move: "sprint" }],
      },
    },
    parts: (n) => [{
      title: "Chases",
      unit: "round",
      turns: ["a", "b"],
      work: 10,
      rest: 20,
      rounds: n / 2,
      say: "Line up under the flags.",
    }],
  },
  {
    id: "swim-legs",
    title: "Legs for Days",
    kind: "eggbeater, in pairs",
    light: "teal",
    cover: [{ who: "elf", move: "high" }],
    sizes: { label: "Turns each", unit: "turns each in every part", of: [3, 5, 7], usual: 5 },
    steps: [
      "Face a partner in deep water, an arm's length apart, with one ball between you.",
      "Take turns: 15 seconds up high for one of you, while the other rests in easy eggbeater.",
      "Part 1: both hands out of the water, up to your elbows or higher.",
      "Part 2: hold the ball over your head, then hand it to your partner.",
      "Part 3: jump as high as you can every 5 seconds, and reach up with one hand.",
      "Everyone rests for a minute between parts.",
    ],
    levels: {
      Easier: "Keep one hand on the surface, and hold the ball in front of you at the water.",
      Standard: "Keep your shoulders out of the water the whole time.",
      Harder: "Hold a ball over your head in all three parts.",
    },
    turns: {
      "hands-a": {
        name: "A goes up",
        call: "A is up",
        group: "a",
        words: "Both hands out. B rests.",
        people: [{ who: "mint", move: "high" }, { who: "rose", move: "low" }],
      },
      "hands-b": {
        name: "B goes up",
        call: "B is up",
        group: "b",
        words: "Both hands out. A rests.",
        people: [{ who: "rose", move: "high" }, { who: "mint", move: "low" }],
      },
      "ball-a": {
        name: "A holds the ball up",
        call: "A is up",
        group: "a",
        words: "Hold the ball over your head. B rests.",
        people: [{ who: "deep", move: "high", ball: true }],
      },
      "ball-b": {
        name: "B holds the ball up",
        call: "B is up",
        group: "b",
        words: "Hold the ball over your head. A rests.",
        people: [{ who: "sky", move: "high", ball: true }],
      },
      "jump-a": {
        name: "A jumps",
        call: "A jumps",
        group: "a",
        words: "Jump every 5 seconds, and reach up with one hand.",
        people: [{ who: "narwhal", move: "jump" }],
      },
      "jump-b": {
        name: "B jumps",
        call: "B jumps",
        group: "b",
        words: "Jump every 5 seconds, and reach up with one hand.",
        people: [{ who: "axolotl", move: "jump" }],
      },
    },
    parts: (n) =>
      ["hands", "ball", "jump"].map((x, i) => ({
        title: ["Hands up", "Ball up", "Jumps"][i],
        unit: "turn",
        turns: [x + "-a", x + "-b"],
        work: 15,
        rest: 0,
        rounds: n,
        before: i ? 60 : undefined,
        say: [
          "Face your partner.",
          "Get a ball. Everyone rests for a minute.",
          "Put the ball away. Everyone rests for a minute.",
        ][i],
      })),
  },
  {
    id: "swim-circuit",
    title: "Bay to Breakers",
    kind: "a bit of everything",
    light: "blue",
    cover: [{ who: "narwhal", move: "sprint" }],
    sizes: { label: "Rounds", unit: "rounds", of: [3, 4, 5], usual: 4 },
    steps: [
      "Everyone goes at the same time: 15 seconds of work, then 15 seconds of rest.",
      "1. Sprint with your head up, starting flat in the water.",
      "2. Eggbeater with both hands out of the water, wherever you stopped.",
      "3. Sprint with a ball. Without one, sprint anyway.",
      "4. Hip turns: four fast strokes on your back, roll onto your front, and four more.",
    ],
    levels: {
      Easier: "Rest through any one of the four in each round.",
      Standard: "Do all four, and stay in the deep end for the eggbeater.",
      Harder: "Keep a ball with you for all four.",
    },
    turns: {
      sprint: {
        name: "Sprint",
        words: "Head up. Start flat, without the wall.",
        people: [{ who: "honey", move: "sprint" }],
      },
      egg: {
        name: "Hands up",
        words: "Eggbeater, with both hands out of the water.",
        people: [{ who: "deep", move: "high" }],
      },
      ball: {
        name: "Sprint with a ball",
        words: "Elbows high, ball between your arms.",
        people: [{ who: "mint", move: "sprint", ball: true }],
      },
      turn: {
        name: "Hip turns",
        words: "Four fast strokes on your back, roll over, four more.",
        people: [{ who: "otter", move: "sprint" }, { who: "otter", move: "back" }],
      },
    },
    parts: (n) => [{
      title: "Circuit",
      unit: "round",
      turns: ["sprint", "egg", "ball", "turn"],
      work: 15,
      rest: 15,
      rounds: n,
      say: "Spread out, with the balls where you can reach them.",
    }],
  },
  {
    id: "swim-relay",
    title: "Three Queens Relay",
    kind: "teams of three",
    light: "pink",
    cover: [{ who: "queen", move: "sprint", ball: true }],
    sizes: { label: "Races", unit: "races", of: [4, 6, 8], usual: 4 },
    steps: [
      "Make teams of three, each with a mix of faster and slower swimmers.",
      "One of you swims a length with your head up, then the next one goes when you touch the wall.",
      "You're done when everyone on your team has gone twice. The first team back wins.",
      "There are 2 minutes for each race. When every team is in, tap Skip.",
      "Rest for a minute between races. Change the teams after every second race.",
    ],
    levels: {
      Easier: "Swim half a length, and have your teammate wait for you in the middle.",
      Standard: "Swim a whole length each time.",
      Harder: "Carry a ball, and pass it to the next swimmer instead of touching the wall.",
    },
    turns: {
      race: {
        name: "Race",
        call: "Race!",
        words: "A length each, twice. Tap Skip when every team is in.",
        people: [{ who: "queen", move: "sprint" }],
      },
    },
    parts: (n) => [{
      title: "Relay",
      unit: "race",
      turns: ["race"],
      work: 120,
      rest: 60,
      rounds: n,
      say: "Get into teams of three.",
    }],
  },
  {
    id: "swim-long",
    title: "Long Program",
    kind: "endurance",
    light: "purple",
    cover: [{ who: "sky", move: "sprint" }],
    sizes: { label: "Swims of 4 lengths", unit: "swims", of: [5, 7, 10], usual: 5 },
    steps: [
      "Swim 4 lengths, which is 100 yards in most pools. Any freestyle, and push off the wall this time.",
      "It beeps every 2 and a half minutes, and everyone starts again on the beep.",
      "Swim hard enough that you get about 30 seconds of rest before the next beep.",
      "Put the fastest swimmers at the front of each lane, and leave 5 seconds between people.",
      "Once a week is enough. The sprints are the ones to do most often.",
    ],
    levels: {
      Easier: "Swim 2 or 3 lengths each time. You should still get your 30 seconds of rest.",
      Standard: "Swim all 4, and keep every one the same speed.",
      Harder: "Swim the last length of each one with your head up.",
    },
    turns: {
      hundred: {
        name: "Another 4 lengths",
        call: "Go!",
        words: "The same speed every time. Rest until the next beep.",
        people: [{ who: "sky", move: "sprint" }],
      },
    },
    parts: (n) => [{
      title: "Endurance",
      unit: "swim",
      turns: ["hundred"],
      work: 150,
      rest: 0,
      rounds: n,
      say: "Get in order, with the fastest in front.",
    }],
  },
  {
    id: "swim-cool-down",
    title: "Last Call",
    kind: "cool-down",
    light: "blue",
    cover: [{ who: "sky", move: "back" }],
    steps: [
      "2 minutes of easy swimming, any stroke.",
      "1 minute on your back, kicking slowly.",
      "1 minute of easy eggbeater with your hands on the surface. Tell someone what they did well today.",
      "1 more minute of easy swimming, and you're done.",
    ],
    turns: {
      easy: {
        name: "Any stroke",
        words: "As slow as you like.",
        seconds: 120,
        people: [{ who: "axolotl", move: "easy" }],
      },
      back: { name: "On your back", words: "Kick slowly.", people: [{ who: "sky", move: "back" }] },
      egg: {
        name: "Easy eggbeater",
        words: "Tell someone what they did well today.",
        people: [{ who: "honey", move: "low" }, { who: "deep", move: "low" }],
      },
      last: { name: "Any stroke", words: "One more easy minute.", people: [{ who: "sealion", move: "easy" }] },
    },
    parts: () => [{ title: "Cool-down", turns: ["easy", "back", "egg", "last"], work: 60, rest: 5, rounds: 1 }],
  },
];
/** Written sets, for whoever leads practice to read out from the deck. Practice plans keep these ids too.
 * forCourse in swim-sets.js changes the distances for a longer pool. */
const SPRINTS = (/** @type {number} */ n) => [
  `${n} sprints each, from flags to flags`,
  "↳ All out, head up. Start flat, without the wall.",
  "↳ Group A goes, then group B 10 seconds later",
  ...(n > 10 ? ["↳ Rest for a minute after the first 10"] : []),
];
const LEGS = "4 × :15 eggbeater with both hands out of the water / :15 rest";
const HUNDREDS = (/** @type {number} */ n) => [
  `${n} × 100 on 2:30`,
  "↳ The same speed every time, with about 30 seconds of rest",
];
const EASIER = {
  sprints: "Swim every other sprint.",
  endurance: "Swim 2 or 3 lengths in place of each 100.",
  both: "Swim every other sprint, and 2 or 3 lengths in place of each 100.",
};
/** @type {Record<"sprints" | "endurance" | "both", Record<number, string[]>>} */
const WRITTEN = {
  sprints: {
    10: ["100 easy", ...SPRINTS(10), LEGS, "50 easy"],
    15: ["200 easy", ...SPRINTS(20), "50 easy"],
    20: [
      "200 easy",
      "4 × 25 on :45: start on your back, then roll onto your front halfway",
      ...SPRINTS(20),
      LEGS,
      "100 easy",
    ],
  },
  endurance: {
    10: ["100 easy", ...HUNDREDS(3)],
    15: ["100 easy", ...HUNDREDS(4), "50 easy"],
    20: ["200 easy", ...HUNDREDS(5), "100 easy"],
  },
  both: {
    10: ["100 easy", ...HUNDREDS(2), ...SPRINTS(6)],
    15: ["100 easy", ...HUNDREDS(3), ...SPRINTS(10), "50 easy"],
    20: ["200 easy", ...HUNDREDS(3), ...SPRINTS(10), LEGS, "50 easy"],
  },
};
export const FOCUS = /** @type {const} */ ({ sprints: "Sprints", endurance: "Endurance", both: "Both" });
export const WRITTEN_MINUTES = [10, 15, 20];
export const WRITTEN_SETS = Object.entries(WRITTEN).flatMap(([focus, sets]) =>
  Object.entries(sets).map(([minutes, steps]) => ({
    id: `written-${focus}-${minutes}`,
    title: { sprints: "Sprint set", endurance: "Endurance set", both: "Sprints and endurance" }[focus] +
      `, ${minutes} minutes`,
    time: `${minutes} min`,
    steps,
    levels: { Easier: EASIER[focus] },
    swim: true,
  }))
);

const READY = 10;
/** How many seconds a swim takes on the clock. @param {TeamSwim} swim @param {number} [size] */
export const swimSeconds = (swim, size = swim.sizes?.usual ?? 1) =>
  swim.parts(size).reduce((sum, part, i) => {
    const turns = part.turns.reduce((s, id) => s + (swim.turns[id].seconds || part.work), 0) * part.rounds;
    return sum + turns + part.rest * (part.turns.length * part.rounds - 1) + (i ? part.before ?? part.rest : READY);
  }, 0);
/** @param {TeamSwim} swim @param {number} [size] */
export const swimMinutes = (swim, size) => Math.max(1, Math.round(swimSeconds(swim, size) / 60));
