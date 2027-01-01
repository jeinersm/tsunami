// @ts-check
// The timed classes on Train at home: what's in each one, the clock it runs on, and the plan for a ski trip.
// home-class.js runs them. The ideas behind them are in docs/home-program.md.
/** Stations are done in order for a number of rounds, each for work seconds and then rest seconds. together means that
 * people who share a screen all do the same thing, such as the warm-up. each means that work is the time for each side of
 * a stretch that has two, so nothing gets cut in half.
 * @typedef {{ title: string, stations: string[], work: number, rest: number, rounds: number, say?: string,
 *   together?: boolean, each?: boolean, before?: number, unit?: string }} Block */
/** light is the color of the room while you work. run is how hard a ski class is, as on a trail map. count is the exercise
 * whose reps people count in its last round, so they have a score to beat next time. stretch is a class with only stretches, and moves
 * is one of those that keeps you moving and doesn't hold them.
 * @typedef {{ id: string, name: string, ski?: boolean, easy?: boolean, stretch?: boolean, moves?: boolean,
 *   light: string, kind: string, about: string, polo?: string, run?: string,
 *   count?: { id: string, what: string }, blocks: Block[] }} Class */
/** A station that isn't one of the exercises, for something else that runs on the same clock, such as a warm-up in the
 * water. words says what to do. picture draws it, moving or still. seconds is for one that's longer or shorter than the rest.
 * call is the big word over the clock when it isn't "Go", such as "Group A", and light is its own color for the room.
 * @typedef {{ name: string, words: string, seconds?: number, call?: string, light?: string,
 *   picture: (moving: boolean) => Element }} Own */
/** What the clock needs. own has the stations of its own, by the id in its blocks.
 * lines are what it says halfway through a long one, in place of the ones for exercises on land.
 * @typedef {Pick<Class, "name" | "light" | "blocks" | "count" | "stretch"> & { own?: Record<string, Own>,
 *   lines?: string[] }} Timed */

const warm = (...stations) => ({ title: "Warm-up", stations, work: 40, rest: 10, rounds: 1, together: true });
const cool = (...stations) => ({ title: "Cool-down", stations, work: 45, rest: 10, rounds: 1, together: true });
/** Part of a stretch class. @param {string} title @param {number} work @param {string} say @param {string[]} stations */
const ease = (title, work, say, stations) => ({
  title,
  stations,
  work,
  rest: 10,
  rounds: 1,
  together: true,
  each: true,
  say,
});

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
      cool("hipFlexor", "rockBack", "figureFour", "child"),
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
      cool("standQuad", "hamStrap", "rockBack", "figureFour", "child"),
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
        say: "Move your feet fast and keep your shoulders still.",
      },
      cool("calfWall", "standQuad", "figureFour", "child"),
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
    polo: "Your shot turns around your middle, so it helps to keep that steady.",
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
      cool("openBook", "hipFlexor", "lyingTwist", "child"),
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
    polo: "Hard legs, a short rest, then go again, like a fourth quarter.",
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
      cool("hipFlexor", "hamStrap", "rockBack", "figureFour", "child"),
    ],
  },
  {
    id: "apres",
    run: "lodge",
    name: "Après",
    ski: true,
    easy: true,
    stretch: true,
    light: "pink",
    kind: "Stretch",
    about: "For the evening after skiing, or the day after a hard class. Robe optional.",
    polo: "The hips and upper back are the same ones that get tight from eggbeater and throwing.",
    blocks: [
      ease("Unclip", 30, "Boots off. Breathe out longer than you breathe in.", ["catCow", "openBook", "neckSide"]),
      ease("Melt", 40, "Nothing here should hurt. If it does, do less.", [
        "hipFlexor",
        "rockBack",
        "figureFour",
        "hamStrap",
      ]),
      ease("Stay a while", 60, "Last orders. Lie back and let the floor have you.", ["child", "legsUp"]),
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
      cool("hipFlexor", "crossBody", "sphinx", "child"),
    ],
  },
  {
    id: "stage",
    count: { id: "pushUp", what: "push-ups" },
    name: "Main Stage",
    light: "purple",
    kind: "Strength",
    about: "Three small circuits, three times each. Slow, strong reps.",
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
      cool("hipFlexor", "doorway", "hamStrap", "child"),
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
      cool("standQuad", "calfWall", "crossBody", "child"),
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
      cool("neckSide", "hipFlexor", "openBook", "child"),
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
      cool("hipFlexor", "frog", "butterfly", "figureFour", "child"),
    ],
  },
  {
    id: "goalie",
    name: "Show Stopper",
    count: { id: "cornerReach", what: "corner reaches" },
    light: "red",
    kind: "Goalie legs & reach",
    about: "Strong legs, big pushes sideways and arms that stay up. You don't have to be a goalie.",
    polo: "Sit high, push across the goal and get your hands there. It's the same thing you do on a save.",
    blocks: [
      warm("march", "lateralLunge", "wallSlide"),
      {
        title: "Places, please",
        stations: ["wideHold", "seatedEgg"],
        work: 30,
        rest: 20,
        rounds: 2,
        say: "Knees wide, chest up, and hands where they can see them.",
      },
      {
        title: "Blocking",
        stations: ["cornerReach", "skater"],
        work: 20,
        rest: 25,
        rounds: 3,
        say: "Push off hard and hit your mark. Then get set before the next one.",
      },
      {
        title: "Hold for applause",
        stations: ["press", "sidePlank", "seatedEgg"],
        work: 35,
        rest: 20,
        rounds: 2,
        say: "Hips steady, shoulders strong. Let them clap.",
      },
      cool("standQuad", "frog", "latReach", "child"),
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
      cool("crossBody", "doorway", "threadNeedle", "latReach", "child"),
    ],
  },
  // Stretches. The first is for the pool deck, so it needs no mat and nobody lies down.
  // Mobility: moving the whole time, so these are also good before practice.
  {
    id: "snap",
    name: "Bend and Snap",
    easy: true,
    stretch: true,
    moves: true,
    light: "pink",
    kind: "Before practice",
    about: "Wakes up everything you're about to use. You stay on your feet, so you can do it on the pool deck.",
    polo: "Do it before you get in, and then warm up in the water too. The part in the water helps you most.",
    blocks: [
      ease("Bend", 30, "Easy to start. You're only waking things up.", ["armCircles", "twists", "rollDown"]),
      ease("And snap", 20, "Keep a hand on the wall. Nobody needs to see you slip.", [
        "legSwing",
        "ankleCircles",
      ]),
      ease("Ready", 30, "Works every time.", ["lateralLunge", "passOver", "streamline"]),
    ],
  },
  {
    id: "spin",
    name: "Spin Cycle",
    easy: true,
    stretch: true,
    moves: true,
    light: "teal",
    kind: "Eggbeater hips & ankles",
    about: "Circles for your hips and ankles, then the whole eggbeater, sitting on a chair.",
    polo: "Eggbeater needs hips that turn in and out, and feet that turn out on every kick. This works on all of it.",
    blocks: [
      ease("Wash", 30, "Slow circles. Start on delicate.", ["hipCircle", "hipSwitch", "rockBack"]),
      ease("Rinse", 30, "You turn your feet out on every eggbeater kick, so your ankles work hard too.", [
        "ankleRock",
        "ankleCircles",
        "heelSit",
      ]),
      ease("Spin", 40, "Now put it all together.", ["deepSquat", "frog", "seatedEgg"]),
    ],
  },
  {
    id: "cannon",
    name: "Loose Cannon",
    easy: true,
    stretch: true,
    moves: true,
    light: "red",
    kind: "Throwing arm & upper back",
    about: "Gets your upper back turning and your shoulders moving all the way around.",
    polo:
      "A hard throw comes from your whole body turning. This works on your upper back, where a lot of that turn happens.",
    blocks: [
      ease("Load", 30, "Move slowly, and follow your hand with your eyes.", ["catCow", "foursTurn", "openBook"]),
      ease("Aim", 30, "Big circles, no pinching.", ["armCircles", "passOver", "wallSlide"]),
      ease("Fire", 40, "Open everything up, then let it all go.", ["lungeReach", "puppy", "chestOpen"]),
    ],
  },
  {
    id: "wring",
    name: "Wring Out",
    easy: true,
    stretch: true,
    light: "teal",
    kind: "Pool deck stretch",
    about: "For the pool deck, right after practice. A bench works for anything that says chair.",
    polo: "Your shoulders, chest and forearms did the throwing and your hips did the eggbeater, so they go first.",
    blocks: [
      ease("Drip dry", 20, "Stand somewhere you won't slip, and stay near a wall.", [
        "neckSide",
        "crossBody",
        "backReach",
        "wrists",
        "doorway",
      ]),
      ease("Legs", 20, "The deck is slippery, so keep a hand on the wall.", [
        "standQuad",
        "calfWall",
        "seatFour",
        "seatHam",
      ]),
    ],
  },
  {
    id: "loose",
    name: "Long and Loose",
    easy: true,
    stretch: true,
    light: "purple",
    kind: "Whole body stretch",
    about: "For home after practice. Everything the pool made tight, from your shoulders to your ankles.",
    polo:
      "It follows a practice: the shoulders you throw with, the back you swim with, then the hips you eggbeater with.",
    blocks: [
      ease("Shoulders", 30, "Go to where you feel it, then stop there and breathe.", [
        "crossBody",
        "doorway",
        "threadNeedle",
      ]),
      ease("Back", 45, "Nobody needs anything from you for the next few minutes.", [
        "catCow",
        "latReach",
        "sphinx",
      ]),
      ease("Hips and legs", 30, "Tight hips are just feelings you haven't dealt with. Breathe out.", [
        "hipFlexor",
        "figureFour",
        "hamStrap",
      ]),
      ease("Eggbeater", 45, "Knees wide. You've been training for this.", ["frog", "butterfly"]),
      ease("Lights low", 45, "Almost there. Let the floor hold you.", ["lyingTwist", "legsUp"]),
    ],
  },
  {
    id: "season",
    name: "Shoulder Season",
    easy: true,
    stretch: true,
    light: "pink",
    kind: "Shoulder & back stretch",
    about: "Neck, shoulders, chest and upper back. Good the day after you threw a lot.",
    polo: "Throwing can make the back of your shoulder stiff, so this stretches it, and your chest too.",
    blocks: [
      ease("Standing", 30, "Drop your shoulders. Lower. There they are.", [
        "neckSide",
        "crossBody",
        "backReach",
        "sideReach",
        "streamline",
        "doorway",
      ]),
      ease("On the floor", 40, "Slow breaths, all the way into your back.", [
        "catCow",
        "latReach",
        "threadNeedle",
        "openBook",
        "child",
      ]),
    ],
  },
  {
    id: "hips",
    name: "Hips Don't Lie",
    easy: true,
    stretch: true,
    light: "red",
    kind: "Hip & leg stretch",
    about: "Everything around your hips, front, back and in between.",
    polo: "Eggbeater needs hips that open wide and turn easily. This works on both.",
    blocks: [
      ease("Warm them up", 40, "Small and easy to start.", [
        "hipSwitch",
        "rockBack",
      ]),
      ease("Front and back", 30, "Stop before it hurts. A stretch should feel like relief.", [
        "hipFlexor",
        "standQuad",
        "hamStrap",
        "calfWall",
      ]),
      ease("All the way open", 45, "Knees wide, jaw loose.", ["butterfly", "pigeon", "deepSquat", "happyBaby"]),
    ],
  },
  {
    id: "deep",
    name: "The Deep End",
    easy: true,
    stretch: true,
    light: "blue",
    kind: "Long holds",
    about: "Every hold is a full minute or more. Do it on a night off, when you want to get more flexible.",
    polo:
      "Holding a stretch for longer, on most days, is what makes you more flexible. When you don't have time for this one, do a shorter one.",
    blocks: [
      ease("Wade in", 60, "Settle in. Each breath out takes you a little deeper.", ["child", "straddle"]),
      ease("Hips", 60, "If it's too much, come up an inch and stay there.", ["hipFlexor", "pigeon", "frog"]),
      ease("Legs and back", 60, "You're floating. Nothing to do but breathe.", ["hamStrap", "puppy", "chestOpen"]),
      ease("The bottom", 90, "It's quiet down here. Stay as long as you like.", ["legsUp"]),
    ],
  },
  {
    id: "lights",
    name: "Lights Out",
    easy: true,
    stretch: true,
    light: "blue",
    kind: "Bedtime stretch",
    about: "Slow and easy, mostly lying down. You can do most of it in bed.",
    polo: "Rest is part of training, so this counts.",
    blocks: [
      ease("Wind down", 40, "Put your phone where you can see it, and leave everyone on read.", [
        "neckSide",
        "chinTuck",
        "catCow",
        "child",
      ]),
      ease("Lie back", 45, "Everything heavy. Nowhere to be until morning.", ["butterfly", "figureFour", "lyingTwist"]),
      ease("Good night", 90, "Last one. Close your eyes if you like, and listen for the beep.", ["legsUp"]),
    ],
  },
];
/** @param {string} id */
export const classById = (id) => CLASSES.find((c) => c.id === id);
export const SKI = CLASSES.filter((c) => c.ski);
export const STRETCHES = CLASSES.filter((c) => c.stretch && !c.ski);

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
  "neckSide",
  "backReach",
  "sideReach",
  "wrists",
  "standQuad",
  "calfWall",
  "seatFour",
  "seatHam",
  "figureFour",
  "threadNeedle",
  "lyingTwist",
  "hamStrap",
  "legSwing",
  "ankleCircles",
  "hipCircle",
  "ankleRock",
  "foursTurn",
  "lungeReach",
  "pigeon",
]);
const READY = 10, WATER = 45;

/** @typedef {{ kind: "ready" | "work" | "rest" | "water", seconds: number, block: number, station: number, round: number,
 *   id: string, half: boolean, count?: boolean }} Beat */
/** A class as a list of beats, each some seconds long. A rest names the station that comes next.
 * @param {Timed} c @returns {Beat[]} */
export function timeline(c) {
  /** @type {Beat[]} */
  const work = [];
  c.blocks.forEach((b, block) => {
    for (let round = 1; round <= b.rounds; round++) {
      b.stations.forEach((id, station) => {
        const own = c.own?.[id], half = !own && SIDES.has(id);
        const seconds = own?.seconds || (half && b.each ? b.work * 2 : b.work);
        work.push({ kind: "work", seconds, block, station, round, id, half });
      });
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
    const wait = c.blocks[beat.block].before, pause = fresh && !water ? wait ?? Math.max(20, seconds) : seconds;
    // Without a rest, one turn follows the other: two groups that take turns rest while the other one swims.
    return pause ? [{ ...beat, count: false, kind, seconds: pause }, beat] : [beat];
  });
}
/** @param {Timed} c */
export const classMinutes = (c) => Math.round(timeline(c).reduce((sum, b) => sum + b.seconds, 0) / 60);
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
 * hard. Goalies get theirs in place of the eggbeater one.
 * @param {string} now @param {{ on: string, class?: string, day?: string }[]} log @param {boolean} [goalie] */
export function classForToday(now, log, goalie = false) {
  const day = Date.parse(now) / DAY_MS;
  const tired = log.some((e) => {
    const hard = e.class ? !classById(e.class)?.easy : ["a", "b", "c"].includes(String(e.day));
    return hard && (e.on === now || e.on === shift(now, -1));
  });
  const picks = tired ? ["cold", "loose", "tea", "hips"] : ["stage", goalie ? "goalie" : "eggs", "dark", "counter"];
  return { id: picks[day % picks.length], tired };
}
