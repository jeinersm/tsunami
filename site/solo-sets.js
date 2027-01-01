// @ts-check
// The swims for someone on their own, as words and numbers: one for a missed practice, and six weeks for anyone who wants
// extra. solo-swims.js shows them. Each is built from parts, so what's written and what the clock runs are always the same.
//
// They follow pages 37 and 85 of USA Water Polo's coaching manual, like the swims for practice (team-sets.js), for a lane
// that other people may be using: sprints stop at the middle, and nothing needs a ball or a partner.

/** @typedef {import("./swimmers.js").Swimmer} Swimmer */
/** One part. yards is how far it is, and work and rest are seconds.
 * @typedef {{ step: string | string[], yards: number, title: string, unit?: string, name: string, words: string, call?: string,
 *   work: number, rest?: number, rounds?: number, people: Swimmer[] }} Bit */
/** @typedef {{ id: string, title: string, kind: string, light: string, cover: Swimmer[], bits: Bit[], easier: string,
 *   harder: string }} SoloSwim */

const clock = (/** @type {number} */ s) => (s >= 60 ? Math.floor(s / 60) : "") + ":" + String(s % 60).padStart(2, "0");

/** @param {number} yards @param {Swimmer} who @param {string} [title] @returns {Bit} */
const easy = (yards, who, title = "Warm-up") => ({
  step: `${yards} easy, any stroke`,
  yards,
  title,
  name: `${yards / 25} easy lengths`,
  call: "Easy",
  words: "Done early? Tap Skip.",
  work: yards * 1.5,
  people: [who],
});
/** n lengths, each starting when it beeps. @param {number} n @param {number} on @param {string} how
 * @param {Pick<Bit, "title" | "name" | "words" | "people">} turn @returns {Bit} */
const lengths = (n, on, how, turn) => ({
  ...turn,
  step: `${n} × 25 on ${clock(on)}: ${how}`,
  yards: n * 25,
  unit: "length",
  work: on,
  rounds: n,
});
/** @param {number} n @param {number} work @param {number} rest @param {boolean} [high] @returns {Bit} */
const egg = (n, work, rest, high = false) => ({
  step:
    `${n} × :${work} eggbeater${high ? " with both hands out of the water" : ""} / :${rest} rest. In shallow water, ` +
    "swap in breaststroke kick.",
  yards: 0,
  title: "Eggbeater",
  name: high ? "Eggbeater, hands up" : "Eggbeater",
  words: high ? "Both hands out of the water." : "Hands on the surface, hips up.",
  work,
  rest,
  rounds: n,
  people: [{ who: high ? "mint" : "rose", move: high ? "high" : "low" }],
});
/** @param {number} n @returns {Bit} */
const hundreds = (n) => ({
  step: [`${n} × 100 on 2:30`, "↳ The same speed every time, with about 30 seconds of rest"],
  yards: n * 100,
  title: "Endurance",
  unit: "swim",
  name: "4 lengths",
  words: "The same speed every time. Rest until the next beep.",
  work: 150,
  rounds: n,
  people: [{ who: "sky", move: "sprint" }],
});

/* ---------- a missed practice ---------- */
const LEGS = {
  back: (/** @type {number} */ n) =>
    lengths(n, 60, "breaststroke kick on your back, hands on your belly", {
      title: "Legs",
      name: "Kick on your back",
      words: "Breaststroke kick, hands on your belly.",
      people: [{ who: "otter", move: "back" }],
    }),
  front: (/** @type {number} */ n) =>
    lengths(n, 60, "breaststroke kick with your head up", {
      title: "Legs",
      name: "Kick with your head up",
      words: "Breaststroke kick, hands out in front.",
      people: [{ who: "sealion", move: "flat" }],
    }),
};
const SKILL = {
  up: (/** @type {number} */ n) =>
    lengths(n, 60, "head up for the first half, easy for the second", {
      title: "Head up",
      name: "Head up, then easy",
      words: "Head up to the middle, then easy.",
      people: [{ who: "honey", move: "sprint" }],
    }),
  turn: (/** @type {number} */ n) =>
    lengths(n, 60, "6 strokes on your back, roll onto your front, and swim the rest", {
      title: "Hip turns",
      name: "Back, then front",
      words: "6 strokes on your back, then roll over.",
      people: [{ who: "deep", move: "back" }],
    }),
  build: (/** @type {number} */ n) =>
    lengths(n, 60, "start easy and finish fast", {
      title: "Build",
      name: "Easy to fast",
      words: "Start easy, finish fast.",
      people: [{ who: "mint", move: "easy" }],
    }),
};
/** Sprints that work in a lane with other people in it: everyone keeps going the same way, and nobody stops in the middle.
 * @type {Record<"half" | "bursts" | "pop" | "flip", [string, string, string, Swimmer["move"]]>} how, name, words, move */
const KINDS = {
  half: [
    "sprint to the middle with your head up, then swim in easy",
    "Sprint to the middle",
    "Head up, all out. Then swim in easy.",
    "sprint",
  ],
  bursts: [
    "4 fast strokes, 4 easy ones, and again",
    "Bursts of four",
    "4 fast strokes, 4 easy. Keep switching.",
    "sprint",
  ],
  pop: [
    "get up high with both hands out, then sprint to the middle",
    "Pop up, then sprint",
    "Both hands out of the water, then go.",
    "high",
  ],
  flip: [
    "3 fast strokes on your front, 3 on your back",
    "Front and back",
    "3 on your front, 3 on your back, all fast.",
    "sprint",
  ],
};
/** n sprints, half of one kind and half of another. @param {number} n @param {Swimmer["who"]} who @param {(keyof typeof KINDS)[]} kinds */
const sprints = (n, who, kinds) =>
  kinds.map((kind, i) => {
    const [how, name, words, move] = KINDS[kind];
    return lengths(n / 2, 60, how, { title: i ? "More sprints" : "Sprints", name, words, people: [{ who, move }] });
  });

/** What someone who missed practice swims. A new one each week, and everyone gets the same one.
 * @type {{ title: string, light: string, who: Swimmer["who"], legs: keyof typeof LEGS, skill: keyof typeof SKILL,
 *   sprints: (keyof typeof KINDS)[] }[]} */
const MISSED = [
  { title: "The Understudy", light: "teal", who: "sealion", legs: "back", skill: "up", sprints: ["half", "bursts"] },
  { title: "The Matinee", light: "pink", who: "queen", legs: "front", skill: "turn", sprints: ["half", "pop"] },
  { title: "The Encore", light: "blue", who: "narwhal", legs: "back", skill: "build", sprints: ["bursts", "flip"] },
];
export const MISSED_MINUTES = [20, 30, 40];
const WEEK_MS = 7 * 864e5;
/** @param {number} minutes @param {string} day such as "2027-01-04". A week starts on Monday. @returns {SoloSwim} */
export function missedSwim(minutes, day) {
  const week = Math.floor((Date.parse(day) + 3 * 864e5) / WEEK_MS), m = MISSED[week % MISSED.length];
  const legs = LEGS[m.legs], skill = SKILL[m.skill];
  /** @type {Record<number, Bit[]>} */
  const bits = {
    20: [easy(100, { who: "honey", move: "easy" }), legs(4), skill(3), ...sprints(8, m.who, m.sprints)],
    30: [easy(200, { who: "honey", move: "easy" }), legs(4), egg(4, 30, 30), skill(4), ...sprints(8, m.who, m.sprints)],
    40: [
      easy(200, { who: "honey", move: "easy" }),
      legs(6),
      egg(4, 30, 30),
      skill(4),
      ...sprints(10, m.who, m.sprints),
      hundreds(2),
    ],
  };
  return {
    id: "missed",
    title: m.title,
    kind: "a bit of everything",
    light: m.light,
    cover: [{ who: m.who, move: "sprint" }],
    bits: [...bits[minutes], easy(minutes === 20 ? 50 : 100, { who: "axolotl", move: "easy" }, "Cool-down")],
    easier: "Swim every other sprint, and rest as long as you like between parts.",
    harder: "Swim the sprints with a ball between your arms, if your pool lets you bring one.",
  };
}

/* ---------- extra ---------- */
/** Six weeks, a little harder each time. The last one is lighter, so the test at the end is a fair one. */
/** @type {{ kinds: (keyof typeof KINDS)[], sprints: number, hundreds: number, legs: number, line: string }[]} */
export const EXTRA = [
  { kinds: ["half", "bursts"], sprints: 10, hundreds: 4, legs: 4, line: "Find a speed you can keep." },
  { kinds: ["half", "pop"], sprints: 12, hundreds: 5, legs: 4, line: "Two more sprints, and one more 100." },
  { kinds: ["bursts", "flip"], sprints: 14, hundreds: 6, legs: 5, line: "Your legs get a little more this week." },
  { kinds: ["pop", "half"], sprints: 16, hundreds: 7, legs: 5, line: "Make the last sprint as fast as the first." },
  {
    kinds: ["flip", "bursts"],
    sprints: 18,
    hundreds: 8,
    legs: 6,
    line: "The biggest week. Sleep well, and eat after.",
  },
  {
    kinds: ["half", "bursts"],
    sprints: 10,
    hundreds: 4,
    legs: 4,
    line: "A lighter week, then see how much faster you are.",
  },
];
/** The two swims for a week of the plan. @param {number} week from 0 @returns {SoloSwim[]} */
export function extraSwims(week) {
  const w = EXTRA[week];
  return [
    {
      id: "sprint",
      title: "Quick Change",
      kind: "sprints",
      light: "pink",
      cover: [{ who: "mint", move: "sprint" }],
      bits: [
        easy(200, { who: "honey", move: "easy" }),
        SKILL.build(4),
        ...sprints(w.sprints, "mint", w.kinds),
        egg(w.legs, 20, 40, true),
        easy(100, { who: "axolotl", move: "easy" }, "Cool-down"),
      ],
      easier: "Swim every other sprint.",
      harder: "Don't push off the wall, or swim with a ball if your pool lets you bring one.",
    },
    {
      id: "long",
      title: "Slow Burn",
      kind: "endurance",
      light: "purple",
      cover: [{ who: "sky", move: "sprint" }],
      bits: [
        easy(200, { who: "honey", move: "easy" }),
        LEGS.back(4),
        hundreds(w.hundreds),
        easy(100, { who: "axolotl", move: "easy" }, "Cool-down"),
      ],
      easier: "Swim 2 or 3 lengths each time. You should still get your 30 seconds of rest.",
      harder: "Swim the last length of each 100 with your head up.",
    },
  ];
}

/* ---------- what's written, and the clock ---------- */
const BETWEEN = 20;
/** @param {SoloSwim} s */
export const stepsOf = (s) => s.bits.flatMap((b) => b.step);
/** @param {SoloSwim} s */
export const yardsOf = (s) => s.bits.reduce((sum, b) => sum + b.yards, 0);
/** A swim as the clock that runs the swims for practice takes it (team-swims.js). A longer pool gets longer turns, like the
 * written times. @param {SoloSwim} s @param {number} slower @returns {import("./team-sets.js").TeamSwim} */
export const onClock = (s, slower) => {
  const long = (/** @type {Bit} */ b) => (b.yards ? Math.ceil(b.work * slower / 5 - 0.01) * 5 : b.work);
  return {
    ...s,
    steps: stepsOf(s),
    turns: Object.fromEntries(
      s.bits.map((b, i) => ["t" + i, { name: b.name, words: b.words, call: b.call, people: b.people }]),
    ),
    parts: () =>
      s.bits.map((b, i) => ({
        title: b.title,
        unit: b.unit,
        turns: ["t" + i],
        work: long(b),
        rest: b.rest || 0,
        rounds: b.rounds || 1,
        gap: i ? BETWEEN : undefined,
      })),
  };
};

/* ---------- Tsunami Swim ---------- */
/** Their practices, from sftsunami.org/swim. It changes, so the page sends people there before they go. Checked January 1, 2027.
 * @type {{ day: number, start: string, minutes: number, pool: string }[]} day 0 is Sunday */
export const WITH_TSUNAMI_SWIM = [
  { day: 1, start: "18:00", minutes: 90, pool: "the CCSF pool" },
  { day: 2, start: "17:30", minutes: 90, pool: "Garfield Pool" },
  { day: 2, start: "18:30", minutes: 90, pool: "Hamilton Pool" },
  { day: 3, start: "17:30", minutes: 90, pool: "Sava Pool" },
  { day: 4, start: "06:45", minutes: 90, pool: "Hamilton Pool" },
  { day: 4, start: "18:30", minutes: 90, pool: "Hamilton Pool" },
  { day: 6, start: "09:00", minutes: 60, pool: "King Pool" },
  { day: 6, start: "10:00", minutes: 60, pool: "King Pool" },
];
const MINDBODY = "https://clients.mindbodyonline.com/classic/ws?studioid=157147&stype=";
/** Their practices on Mindbody's newer site, which is easier on a phone. Mindbody doesn't let an app read the schedule, so the
 * next practice comes from the list above. */
export const SCHEDULE = "https://www.mindbodyonline.com/explore/locations/san-francisco-tsunami-aquatics";
// The same schedule on the older site, where the steps below make the account and get the pass.
const OLD_SCHEDULE = MINDBODY + "-7&sTG=22&sView=week&sLoc=0";
export const TSUNAMI_SWIM = "https://www.sftsunami.org/swim";
const ACCOUNT = ["Create a Mindbody account", MINDBODY + "-98"];
const BILLING = ["billing@sftsunami.org", "mailto:billing@sftsunami.org"];
const ETIQUETTE = ["Practice Etiquette", TSUNAMI_SWIM];
const UPLOAD =
  " to Tsunami Swim's Mindbody site. At the top of the page, choose My Info, then Documents. This only works on a computer, not a phone.";
/** How to sign up with them, step by step, from their page. Each piece of a step is words, or a link as [words, address].
 * @type {{ id: string, title: string, about: string, steps: (string | string[])[][] }[]} */
export const JOIN_TSUNAMI_SWIM = [
  {
    id: "first",
    title: "Your first time",
    about: "One free practice",
    steps: [
      [ACCOUNT, "."],
      [
        ["Request a free U.S. Masters Swimming trial membership", "https://www.usms.org/join-usms/trial-membership"],
        " if you're not already a member. Everyone who swims with them needs a membership, for insurance. When it asks for a club, search for TSUN.",
      ],
      ["Upload proof of your trial membership", UPLOAD],
      [
        "Email ",
        BILLING,
        " to say you uploaded it. Include the trial's confirmation email or your U.S. Masters number, and ask for a free drop-in pass.",
      ],
      ["Wait for the billing manager to tell you the free pass is in your Mindbody account."],
      [["Sign up for a practice", OLD_SCHEDULE], " with your free pass, and read their ", ETIQUETTE, "."],
      ["Arrive early, and introduce yourself to the coach before you get in."],
    ],
  },
  {
    id: "member",
    title: "Becoming a member",
    about: "$17.50 a practice, or $70 a month",
    steps: [
      [ACCOUNT, "."],
      [
        ["Buy a U.S. Masters Swimming membership", "https://www.usms.org/join"],
        " with the club code TSUN. If you belong to another country's swimming federation, fill out the ",
        [
          "Foreign Guest Membership Application",
          "https://www.usms.org/volunteer-central/guide-to-local-operations/lmsc-operations/registration/registration-procedures/foreign-guest",
        ],
        " instead.",
      ],
      ["Upload proof of your membership", UPLOAD],
      [
        "Email ",
        BILLING,
        " to say you uploaded it. Include the membership's confirmation email or your U.S. Masters number, and ask for a free drop-in pass.",
      ],
      [
        "Once the billing manager confirms, buy a ",
        // Their page's own link to this leaves out which club it's for.
        ["drop-in pass for $17.50 a practice", MINDBODY + "41&sTG=22"],
        " or a ",
        ["monthly membership for $70", MINDBODY + "40&prodId=111"],
        ".",
      ],
      [["Sign up for practices", OLD_SCHEDULE], ", and read their ", ETIQUETTE, "."],
      ["Arrive early, and introduce yourself to the coach before you get in."],
    ],
  },
];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const hour = (/** @type {string} */ hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`;
};
/** The next one that hasn't started. @param {number} day today, 0 for Sunday @param {string} now such as "17:45" */
export function nextPractice(day, now) {
  for (let ahead = 0; ahead <= 7; ahead++) {
    const p = WITH_TSUNAMI_SWIM.find((x) => x.day === (day + ahead) % 7 && (ahead || x.start > now));
    if (p) {
      const when = ahead > 1 ? DAYS[p.day] : ahead ? "Tomorrow" : p.start >= "17:00" ? "Tonight" : "Today";
      return { ...p, text: `${when}, ${hour(p.start)} at ${p.pool}` };
    }
  }
  return null;
}
