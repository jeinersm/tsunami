// @ts-check
// The referee's signals and the words in the new player guide (new-player.js). They load nothing else, so the search can read
// them too.

/** blow is how long each whistle lasts. ask is what the game shows, with its other answers.
 * @type {{ key: string, name: string, hear: string, blow: number[], means: string, you: string,
 *   ask: { q: string, wrong: string[], why: string } }[]} */
export const SIGNALS = [
  {
    key: "foul",
    name: "Ordinary foul",
    hear: "1 short whistle. One arm points straight out, and the other points down at the ball",
    blow: [0.28],
    means:
      "Something small, such as pushing a player who isn't holding the ball. The other team gets a quick free pass.",
    you: "If it was you who got fouled, pass right away. If you did the fouling, give them room to throw.",
    ask: {
      q: "One short whistle, and an arm straight out toward the goal White is attacking.",
      wrong: ["Everyone swim that way", "Time for a snack"],
      why: "A free pass for the player who was fouled. It happens all game long, so keep moving.",
    },
  },
  {
    key: "turnover",
    name: "Turnover",
    hear: "2 short whistles. The arms do the same thing, but toward the other goal",
    blow: [0.24, 0.24],
    means: "The team with the ball did something wrong, such as pushing off a defender or going into the 2 m box too " +
      "early. The other team gets the ball.",
    you: "If your team had it, turn around and swim back. If they had it, go.",
    ask: {
      q: "Two short whistles, and an arm straight out toward the goal Blue is attacking.",
      wrong: ["The referee changed their mind", "Penalty shot"],
      why: "The ball changes hands, so everyone changes direction. The quick ones are already gone.",
    },
  },
  {
    key: "exclusion",
    name: "Exclusion",
    hear: "2 short whistles and 1 long one. They point at a player, then out to the side, then show the cap number",
    blow: [0.24, 0.24, 1.1],
    means:
      "Also called a kickout. That player is out for 20 seconds, or less if someone scores or their team gets the ball " +
      "back. After three personal fouls (exclusions or penalties), you're out for the game.",
    you:
      "If it's your number, swim to the corner by your own goal without getting in anyone's way, and wait to be waved " +
      "back in. Everyone gets sent out sometimes.",
    ask: {
      q: "Two short whistles and a long one. The referee points at you, then out to the side.",
      wrong: ["Go home", "Swim to the other goal"],
      why:
        "You're out for up to 20 seconds. Swim to the corner by your own goal and wait to be waved in. You can go home later.",
    },
  },
  {
    key: "penalty",
    name: "Penalty",
    hear: "The whistle, and an open hand held up with all five fingers",
    blow: [0.24, 0.24, 0.9],
    means:
      "A free shot from the 5 m line, with only the goalie in the way. It's for a foul that stopped a likely goal, such as " +
      "grabbing someone from behind inside 6 m as they go to shoot. It also counts as a personal foul.",
    you: "Stay out of the way behind the shooter, and get ready for a rebound.",
    ask: {
      q: "The whistle goes, and five fingers go up.",
      wrong: ["Five minutes left", "High five"],
      why: "Five fingers for the 5 m line, where the shot is taken. Do not high-five the referee.",
    },
  },
  {
    key: "goal",
    name: "Goal",
    hear: "1 long whistle, and an arm pointing to the middle of the pool",
    blow: [1.2],
    means: "The ball went in. The same long whistle also ends a quarter.",
    you: "Swim back to your own half. The team that was scored on starts again from the middle.",
    ask: {
      q: "One long whistle and an arm toward the middle of the pool.",
      wrong: ["The referee dropped something", "Free pass"],
      why: "Everyone goes back to their own half and starts again from the middle. Cheer first.",
    },
  },
  {
    key: "timeout",
    name: "Timeout",
    hear: "Two hands in the shape of a T",
    blow: [0.9],
    means: "The clock stops for 1 minute.",
    you: "Swim to your bench, drink some water, and listen.",
    ask: {
      q: "Two hands make a T.",
      wrong: ["Tea time", "Turnover"],
      why: "One minute to breathe and drink something. It could be tea.",
    },
  },
];
export const MORE_CALLS = [
  ["Ball under", "If you push or hold the ball under the water while a defender is on you, the other team gets it."],
  [
    "Misconduct",
    "Taunting or shoving gets you sent out, and the referee rolls one hand. A second time puts you out for the game.",
  ],
];

export const GLOSSARY = [
  [
    "Eggbeater",
    "Treading water by turning your legs in circles, one after the other. It holds you up and keeps your hands free.",
  ],
  [
    "Hole set",
    "The player right in front of the other team's goal, with their back to it. Also called set or center. Number 6.",
  ],
  ["Hole D", "The defender on the hole set. They try to steal the pass or keep it from coming in."],
  [
    "6-on-5",
    "What happens when a defender is sent out. Also called man-up. Your team has one more player for up to 20 seconds, so somebody " +
    "is open.",
  ],
  [
    "Kickout",
    "Another word for an exclusion: up to 20 seconds out of the game, waiting in the corner by your own goal.",
  ],
  ["Press", "Everyone guards their own player up close."],
  ["Drop", "A defender backs off someone on the outside to help guard the hole set. Also called a zone."],
  ["Counter", "Swimming the other way, fast, right after your team gets the ball."],
  ["Dry pass", "A pass that goes straight to your hand through the air."],
  ["Wet pass", "A pass that lands on the water in front of you, for you to pick up."],
  ["Weak side", 'The side of the pool away from the ball. Someone who yells "Weak!" is telling you who\'s open.'],
  ["Inside water", "Being closer to the goal than your defender. It's where you want to be."],
  [
    "Ball side",
    "The side of your player that the ball is on. Defend from there, with your hips up, so they can't turn you.",
  ],
  [
    "V-out",
    "Swimming at the goal for a stroke or two so your defender follows, then popping back out to get the ball.",
  ],
  ["Pick", "Getting in a defender's way with your hips so a teammate can swim free. Also called a screen."],
  [
    "Shot clock",
    "Your team has 30 seconds to shoot. Events can reset it to 20 after a corner throw or a rebound your team gets, and an " +
    "exclusion gives you at least 20.",
  ],
  [
    "Free throw",
    "The quick pass after a foul. Pass, dribble, pop the ball up, or drop it onto the water from a raised hand. Do that " +
    "before you fake a shot.",
  ],
  ["End line", "The lane line beside the goal. If the ball bounces off it back into the pool, keep playing."],
];
