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
/** gap is how long everyone rests before this part starts.
 * @typedef {{ title: string, turns: string[], work: number, rest: number, rounds: number, gap?: number, say?: string,
 *   unit?: string }} Part */
/** sizes is what someone can pick, such as how many sprints, and parts makes the clock for it.
 * @typedef {{ id: string, title: string, kind: string, steps: string[], levels?: Record<string, string>, light: string,
 *   cover: import("./swimmers.js").Swimmer[], sizes?: { label: string, unit: string, of: number[], usual: number },
 *   turns: Record<string, Turn>, parts: (size: number) => Part[] }} TeamSwim */

/** Every kind of sprint, half of them with a ball. Partners take turns, A and then B, or both go at once when it's a race.
 * written is what someone reads out, after how many there are. Where each one comes from is in guide-sources.js.
 * @typedef {{ title: string, ball: boolean, race?: boolean, work: number, words: string, written: string,
 *   move: import("./swimmers.js").Move, say: string }} Sprint */
/** @type {Record<string, Sprint>} */
export const KINDS = {
  straight: {
    title: "Straight",
    ball: false,
    work: 15,
    words: "Head up, all out, to the other 2-meter line.",
    written: "2 meters to 2 meters",
    move: "sprint",
    say: "Lie flat at the 2-meter line.",
  },
  handoff: {
    title: "Handoff",
    ball: true,
    work: 15,
    words: "To the middle and back, then hand it over.",
    written: "to the middle and back, then give it to your partner",
    move: "sprint",
    say: "Back to the 2-meter line.",
  },
  bursts: {
    title: "Bursts",
    ball: false,
    work: 15,
    words: "4 fast strokes, stop, then 4 more.",
    written: "4 fast strokes, stop, 4 more",
    move: "sprint",
    say: "Lie flat at the 2-meter line.",
  },
  fake: {
    title: "Fake-out",
    ball: true,
    work: 15,
    words: "At the middle, pick it up and fake 3 times.",
    written: "stop in the middle, fake 3 times, swim back",
    move: "high",
    say: "Back to the 2-meter line.",
  },
  turn: {
    title: "There and back",
    ball: false,
    work: 15,
    words: "Turn around at the middle, without the wall.",
    written: "turn around in the middle, not at the wall",
    move: "sprint",
    say: "Lie flat at the 2-meter line.",
  },
  spin: {
    title: "Spin",
    ball: true,
    work: 15,
    words: "At the middle, pick it up and turn all the way around.",
    written: "stop in the middle, spin all the way around, swim back",
    move: "high",
    say: "Back to the 2-meter line.",
  },
  rise: {
    title: "Pop up",
    ball: false,
    work: 15,
    words: "Both hands out of the water, then sprint.",
    written: "both hands out of the water, then sprint",
    move: "high",
    say: "Start in eggbeater at the 2-meter line.",
  },
  flip: {
    title: "Flip",
    ball: false,
    work: 15,
    words: "3 strokes on your front, 3 on your back.",
    written: "3 strokes on your front, 3 on your back",
    move: "sprint",
    say: "Lie flat at the 2-meter line.",
  },
  race: {
    title: "Race for the ball",
    ball: true,
    race: true,
    work: 10,
    words: "The first hand on it wins.",
    written: "float it in the middle, and the first hand on it wins",
    move: "sprint",
    say: "Float the ball in the middle.",
  },
  steal: {
    title: "Get it back",
    ball: true,
    race: true,
    work: 15,
    words: "One swims the ball. The other chases, and taps it.",
    written: "one of you swims it, the other chases. Switch every time",
    move: "sprint",
    say: "One of you takes the ball, a body length in front.",
  },
};
const PAIR =
  /** @type {[string, string][]} */ ([["umber", "elf"], ["narwhal", "axolotl"], ["mint", "deep"], ["rose", "sky"]]);
/** What the clock needs for these kinds of sprint. @param {string[]} kinds @returns {Record<string, Turn>} */
const sprintTurns = (kinds) =>
  Object.fromEntries(kinds.flatMap((id, i) => {
    const k = KINDS[id];
    return (/** @type {["a", "b"]} */ (["a", "b"])).map((group, g) => {
      const pair = group === "a" ? PAIR[i % PAIR.length] : [...PAIR[i % PAIR.length]].reverse();
      const first = { who: pair[0], move: k.move, ball: k.ball && id !== "race" };
      return [id + "-" + group, {
        name: k.race ? k.title : `Group ${"AB"[g]}: ${k.title.toLowerCase()}`,
        call: k.race ? "Go!" : `Group ${"AB"[g]}`,
        group,
        words: k.words,
        people: k.race ? [first, { who: pair[1], move: k.move }] : [first],
      }];
    });
  }));
/** How many of each kind people do before they switch. It's how Tsunami does sprints. */
export const EACH = 2;
/** Two of each kind for each person, or two races for each pair. @param {string[]} kinds @returns {Part[]} */
const sprintParts = (kinds) =>
  kinds.map((id, i) => {
    const k = KINDS[id], last = i ? KINDS[kinds[i - 1]].ball : false, moved = k.ball !== last;
    return {
      title: k.title,
      unit: k.race ? "pair" : "sprint",
      turns: [id + "-a", id + "-b"],
      work: k.work,
      rest: k.race ? 20 : 0,
      rounds: k.race ? EACH / 2 : EACH,
      gap: i ? moved || k.race ? 30 : 15 : undefined,
      say: moved && !k.race ? k.ball ? "Get one ball for the two of you." : "Put the ball on the side." : k.say,
    };
  });
/** The ones in Lip Sprint for Your Life, in order: five to start with, then all ten. The ball only comes out once. */
const FIRST_FIVE = ["straight", "bursts", "handoff", "fake", "spin"];
const ALL_TEN = ["straight", "bursts", "turn", "rise", "flip", "handoff", "fake", "spin", "race", "steal"];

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
      "Find a partner about your speed. One of you is in group A and the other is in group B. Share a ball.",
      "You do 2 of each kind, then switch. Group A goes, then group B while A rests.",
      "Start flat in the water at the 2-meter line, and sprint to the other one. That's about 20 yards in a 25-yard pool. Don't hold the wall or push off it.",
      "First without a ball, such as straight to the other 2-meter line, or bursts of 4 strokes.",
      "Then with a ball, such as a handoff to your partner, or a stop to fake 3 times.",
      "With 10 sprints you do five kinds, and with 20 you do all ten, with two races for the ball at the end. With 30 you " +
      "then start again.",
      "The screen says what's next, and when to get the ball.",
    ],
    levels: {
      Easier: "Swim every other sprint, or leave out the ball and swim easy to the middle and back.",
      Standard: "Swim them all, and try to make the last one as fast as the first.",
      Harder: "Start in eggbeater with both hands out of the water.",
    },
    turns: sprintTurns(ALL_TEN),
    parts: (n) => sprintParts([...(n > 10 ? ALL_TEN : []), ...(n === 20 ? [] : FIRST_FIVE)]),
  },
  {
    id: "swim-ball-race",
    title: "Snatch Game",
    kind: "races for the ball",
    light: "blue",
    cover: [{ who: "narwhal", move: "sprint", ball: true }, { who: "axolotl", move: "sprint" }],
    sizes: { label: "Races", unit: "races", of: [8, 12, 16], usual: 12 },
    steps: [
      "Find a partner about your speed, and share a ball. Start flat in the water at the 2-meter line.",
      "Two races: float the ball in the middle. On the beep you both sprint to it, and the first hand on it wins.",
      "The winner swims it back. Take 20 seconds to set it up again.",
      "Then two chases: one of you swims the ball, and the other starts a body length behind and tries to tap it.",
      "Switch who has it every time. Go for the ball, not the person. Then do it all again.",
    ],
    levels: {
      Easier: "The slower swimmer starts two body lengths closer to the ball.",
      Standard: "Start side by side.",
      Harder: "Start facing away from the ball, and turn around when you hear the beep.",
    },
    turns: sprintTurns(["race", "steal"]),
    parts: (n) => sprintParts(Array.from({ length: n / EACH }, (_, i) => i % 2 ? "steal" : "race")),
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
      "Lie flat in the water at the 2-meter line, with one of you a body length in front.",
      "On the beep, you both sprint to the other 2-meter line with your heads up.",
      "The one behind wins by tapping a foot before the line. Tap it, don't grab it.",
      "Take 20 seconds to line up again, and switch who's in front every time.",
    ],
    levels: {
      Easier: "Start two body lengths ahead, or chase every other one.",
      Standard: "Start one body length ahead.",
      Harder: "Start facing away from the other end, and turn around when you hear the beep.",
    },
    turns: {
      a: {
        name: "A is in front",
        call: "Go!",
        group: "a",
        words: "B chases. Tap a foot before the line.",
        people: [{ who: "sealion", move: "sprint" }, { who: "shark", move: "sprint" }],
      },
      b: {
        name: "B is in front",
        call: "Go!",
        group: "b",
        words: "A chases. Tap a foot before the line.",
        people: [{ who: "shark", move: "sprint" }, { who: "sealion", move: "sprint" }],
      },
    },
    parts: (n) => [{
      title: "Chases",
      unit: "round",
      turns: ["a", "b"],
      work: 15,
      rest: 20,
      rounds: n / 2,
      say: "Line up at the 2-meter line.",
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
        gap: i ? 60 : undefined,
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
/** Three mixes, so practices aren't all the same. Each has five kinds: some without a ball, then some with one. */
const MIXES = [
  ["straight", "bursts", "handoff", "fake", "race"],
  ["turn", "rise", "flip", "spin", "steal"],
  ["straight", "rise", "flip", "handoff", "steal"],
];
/** Three from a mix, for a shorter set. @param {string[]} mix */
const three = (mix) => [mix[0], mix[2], mix[4]];
/** Two of each kind of sprint, to read out. @param {string[]} kinds @param {boolean} [again] go through them all twice */
const SPRINTS = (kinds, again) => [
  `${
    kinds.length * EACH * (again ? 2 : 1)
  } sprints each, in pairs with one ball: A, then B, or both of you where it says so`,
  ...kinds.map((id) =>
    `↳ ${EACH} × ${KINDS[id].title}${
      KINDS[id].race ? ", both of you" : KINDS[id].ball ? ", with the ball" : ", no ball"
    }: ${KINDS[id].written}`
  ),
  ...(again ? ["↳ Then go through them all again"] : []),
  "↳ Heads up, all out. Start flat at the 2-meter line, not off the wall.",
];
const LEGS = "4 × :15 eggbeater with both hands out of the water / :15 rest";
const HUNDREDS = (/** @type {number} */ n) => [
  `${n} × 100 on 2:30`,
  "↳ The same speed every time, with about 30 seconds of rest",
];
/** The ones the team already knows, from its own practice plans. @param {number} n */
const TSUNAMI = (n) => [
  `${n} × Tsunami sprint, with 1:00 of rest after each`,
  "↳ Start at the 2-meter line. Go to the flags and back to 2 meters, the middle and back, the far flags and back, then the far wall and back",
];
const WHISTLE = "2 × :30 swim hard, and turn around every time I whistle / :30 rest";
const EASIER = {
  sprints: "Swim every other sprint, or leave out the ball.",
  endurance: "Swim 2 or 3 lengths in place of each 100.",
  tsunami: "Leave out the far flags, so you finish closer to everyone else.",
  both: "Swim every other sprint, and 2 or 3 lengths in place of each 100.",
};
/** @param {string[]} mix @returns {Record<"sprints" | "tsunami" | "endurance" | "both", Record<number, string[]>>} */
const written = (mix) => ({
  sprints: {
    10: ["100 easy", ...SPRINTS(mix), "50 easy"],
    15: ["100 easy", ...SPRINTS(mix, true), "50 easy"],
    20: [
      "100 easy",
      "4 × 25 on :45: start on your back, then roll onto your front halfway",
      ...SPRINTS(mix, true),
      LEGS,
      "50 easy",
    ],
  },
  tsunami: {
    10: ["100 easy", ...TSUNAMI(2), "50 easy"],
    15: ["100 easy", ...TSUNAMI(2), WHISTLE, LEGS, "50 easy"],
    20: ["100 easy", ...TSUNAMI(3), WHISTLE, LEGS, "100 easy"],
  },
  endurance: {
    10: ["100 easy", ...HUNDREDS(3)],
    15: ["100 easy", ...HUNDREDS(4), "50 easy"],
    20: ["200 easy", ...HUNDREDS(5), "100 easy"],
  },
  both: {
    10: ["50 easy", ...HUNDREDS(2), ...SPRINTS(three(mix))],
    15: ["100 easy", ...HUNDREDS(2), ...SPRINTS(mix), "50 easy"],
    20: ["200 easy", ...HUNDREDS(3), ...SPRINTS(mix), "50 easy"],
  },
});
export const FOCUS =
  /** @type {const} */ ({ sprints: "Sprints", tsunami: "Tsunami sprints", endurance: "Endurance", both: "A mix" });
export const WRITTEN_MINUTES = [10, 15, 20];
/** How many different sets there are for a focus with sprints in it. */
export const SPRINT_MIXES = MIXES.length;
/** Endurance and Tsunami sprints have no mixes. */
export const mixed = (/** @type {string} */ focus) => focus === "sprints" || focus === "both";
export const writtenId = (/** @type {string} */ focus, /** @type {number} */ minutes, /** @type {number} */ mix) =>
  `written-${focus}-${minutes}` + (mix && mixed(focus) ? "-" + "bc"[mix - 1] : "");
export const WRITTEN_SETS = MIXES.flatMap((mix, i) =>
  Object.entries(written(mix)).filter(([focus]) => !i || mixed(focus)).flatMap(([focus, sets]) =>
    Object.entries(sets).map(([minutes, steps]) => ({
      id: writtenId(focus, Number(minutes), i),
      title: {
        sprints: "Sprint set",
        tsunami: "Tsunami sprints",
        endurance: "Endurance set",
        both: "Sprints and endurance",
      }[focus] +
        (i ? ` ${i + 1}` : "") + `, ${minutes} minutes`,
      time: `${minutes} min`,
      steps,
      levels: { Easier: EASIER[focus] },
      swim: true,
    }))
  )
);

const READY = 10;
/** How many seconds a swim takes on the clock. @param {TeamSwim} swim @param {number} [size] */
export const swimSeconds = (swim, size = swim.sizes?.usual ?? 1) =>
  swim.parts(size).reduce((sum, part, i) => {
    const turns = part.turns.reduce((s, id) => s + (swim.turns[id].seconds || part.work), 0) * part.rounds;
    return sum + turns + part.rest * (part.turns.length * part.rounds - 1) + (i ? part.gap ?? part.rest : READY);
  }, 0);
/** @param {TeamSwim} swim @param {number} [size] */
export const swimMinutes = (swim, size) => Math.max(1, Math.round(swimSeconds(swim, size) / 60));
