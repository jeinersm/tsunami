// @ts-check
// How to do each skill in the checklist: the steps, how someone knows they have it, and where to practice it in the water
// and at home. It loads the first time a skill is opened (skills.js), because the drawings are Train at home's.
import { readMarks } from "./coach-reads.js?v=__BUILD__";
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { DESK, LESSONS } from "./lessons.js?v=__BUILD__";
import { list, p } from "./guide-parts.js?v=__BUILD__";
import { amount, FOR_SKILL } from "./home-focus.js?v=__BUILD__";
import { version } from "./home-gear.js?v=__BUILD__";
import { fromLines, SKILL_FROM } from "./guide-sources.js?v=__BUILD__";
import { read } from "./home-log.js?v=__BUILD__";
import { PLAN_ITEMS } from "./swim-sets.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

/** got finishes the sentence "You've got it when". water is a set, drill or scrimmage rule in swim-sets.js. lessons are more
 * game lessons, next to the ones on this same skill. see is another page to look at.
 * @type {Record<string, { how: string[], got: string, water?: string, lessons?: string[], see?: string[][] }>} */
export const HOW = {
  "rec-eggbeater": {
    how: [
      "Sit up tall, as if you're in a chair, with your knees wide and near the surface.",
      "Move one foot at a time in a circle, with your toes pulled up. The inside of your foot pushes the water down.",
      "Keep it slow and even. Your head shouldn't bob.",
      "To pivot, lean the way you want to go and swing your hips up behind you.",
    ],
    got: "you can hold both hands up for 20 seconds and keep telling your story.",
    water: "swim-warm-up",
  },
  "rec-ball-handling": {
    how: [
      "Get your legs going first, so your free hand isn't busy keeping you up.",
      "From underneath: slide your open hand under the ball and lift. It rolls into your palm by itself.",
      "From on top: spread your fingers, press down a little, and roll your wrist until your hand is under the ball.",
      "Hold it without squeezing. A squeezed ball jumps, like soap.",
    ],
    got: "you pick it up ten times with each hand and never need the other one.",
    water: "swim-legs",
  },
  "rec-free-throw": {
    how: [
      "When the referee calls a foul on your defender, get your hand on the ball. Your defender has to let you take it.",
      "Turn your hip toward them to make room, and look up the pool.",
      "Pass it to someone who's open, or just swim off with it. Passing it from one hand to the other along the water doesn't put it in play.",
    ],
    got: "you restart in about three seconds, and the ball reaches someone on your own team.",
    water: "drill-monkey",
    see: [["#new-player/whistles", "Whistles", "New player guide"]],
  },
  "rec-passing": {
    how: [
      "Legs first. Your arm can't throw if your hips are sinking.",
      "Put your hand under the ball and bring it up behind your head, with your elbow high.",
      "Turn your shoulders and throw. Finish with your fingers pointing at your friend.",
      "A dry pass goes to the hand. A wet pass lands on the water just past their reach, on the side away from the " +
      "defender.",
    ],
    got: "eight of ten passes reach your partner, and neither of you has to swim for it.",
    water: "drill-3s",
  },
  "rec-treading-pass": {
    how: [
      "Keep kicking while you wait. Most dropped passes start with legs that stopped.",
      "Reach out in front with soft fingers, and let your hand travel back with the ball.",
      "Your hand is already behind your head now, so turn and throw.",
    ],
    got: "you can pass back and forth for a minute with a dry chin.",
    water: "swim-legs",
  },
  "rec-shooting": {
    how: [
      "Turn sideways, with your empty hand and that hip toward the goal.",
      "Kick hard to get your chest up, with the ball high behind your head.",
      "Turn your hips, then your shoulders, then your arm.",
      "Pick a corner before you throw, and finish with your fingers pointing at it.",
    ],
    got: "five of ten shots from 5 meters go where you meant them to. Accidents don't count, even beautiful ones.",
    water: "drill-2-line",
    see: [["#goalie/shots", "Goalie guide: The five shots", "See where goalies have trouble"]],
  },
  "rec-defense": {
    how: [
      "Get between your player and the goal, about an arm's length away.",
      "Keep your hips near the surface and your legs going, so you can turn when they do.",
      "Reach for the ball with one open hand. Keep the other where the referee can see it.",
      "When the ball is somewhere else, move a little toward it, so you can reach a pass to your player.",
    ],
    got: "your player passes backward, and the referee has nothing to do.",
    water: "scrim-press",
  },
  "rec-rules": {
    how: [
      "2 meters: on attack, you can only be in this area if the ball is closer to the goal than you are.",
      "5 meters: penalty shots are taken from here.",
      "6 meters: outside this line, a free throw can go straight at the goal. Goalies can use two hands only inside it.",
    ],
    got: "someone stops you anywhere in the pool and you can say which lines you're between.",
    see: [
      ["#new-player/pool", "The pool", "New player guide"],
      ["#rules/brand-new", "Make the call", "Rules guide"],
    ],
  },
  "rec-desk": {
    how: [
      "Start with the clock. In a game it stops at the whistle, and starts again when the ball is back in play.",
      "Watch the referee's hands. They show what kind of foul it is, then the cap number.",
      "Sit next to someone who has done it, and take the pencil for one quarter.",
    ],
    got: "the referee looks over and you've already written it down.",
    see: [
      ["#new-player/whistles", "Whistles", "New player guide"],
    ],
  },
  "int-dribbling": {
    how: [
      "Swim with your head up and your elbows high. The ball rides on the little wave between your arms.",
      "Take short, fast strokes, and only touch the ball if it drifts.",
      "To stop, pull your knees up under you and set your legs wide.",
      "To turn, put one hand on the ball and swing your hips around first.",
    ],
    got: "you swim a length with the ball and can say how many fingers your friend held up.",
    water: "swim-circuit",
  },
  "int-contact-legs": {
    how: [
      "Kick wide and low, and lean into your defender a little.",
      "Put both hands out of the water, where the referee can see them.",
      "When they push, kick harder. Pushing back with your hands makes it your foul.",
    ],
    got: "a friend leans on you for 15 seconds and you're both still where you started.",
    water: "swim-legs",
  },
  "int-sprint": {
    how: [
      "Look at the far wall, with your chin on the water and your back long.",
      "Kick hard. Your legs want to sink when your head is up, and the kick is what holds them.",
      "Keep your strokes short, and reach straight ahead of each shoulder.",
      "Breathe whenever you like. Your face is already out.",
    ],
    got: "your last five strokes look like your first five.",
    water: "swim-sprint",
  },
  "int-pressure-pass": {
    how: [
      "Leave the ball on the water, on the side away from your defender.",
      "Turn so your hip and shoulder are between them and the ball.",
      "Take one strong kick away from them, then pick the ball up and pass in one motion.",
    ],
    got: "you make five passes in a row with someone leaning on you.",
    water: "drill-monkey",
  },
  "int-off-hand": {
    how: [
      "Turn the rest of you around too. With the ball in your left hand, your right hip points at the target.",
      "Work on catching first. Soft fingers, out in front, ten times before you worry about the throw.",
      "Then throw slowly with a high elbow. It'll feel like somebody else's arm for about a month.",
    ],
    got: "someone new to the team can't tell which hand you write with.",
    water: "drill-triangle",
  },
  "int-drives": {
    how: [
      "Wait until your defender looks at the ball.",
      "Take four hard strokes toward the goal, then look for the pass.",
      "Didn't get it? Swim out to the wing, so the next person has room.",
      "When someone else drives, slide into the spot they left.",
    ],
    got: "your defender has to chase you, and your spot is filled before you look back.",
    water: "scrim-no-swimming",
  },
  "int-fakes": {
    how: [
      "Get up high with the ball, exactly the way you do for a real shot.",
      "Stop your arm halfway and look at the goalie.",
      "If the goalie came up high and far out, lob it over them. If they leaned one way, shoot or pass to the other.",
      "One or two fakes are plenty. After that you're only waving.",
    ],
    got: "the goalie moves before the ball does.",
    water: "scrim-skip",
  },
  "int-man-down": {
    how: [
      "Get back in front of your goal first. Four of you guard the front, and one stays out toward the ball.",
      "Hold one arm up in the lane between the ball and your player.",
      "Move while the pass is in the air, all five of you together.",
    ],
    got: "they pass and pass, and the 20 seconds run out.",
    water: "scrim-6-on-5",
  },
  "int-drop-manup": {
    how: [
      "On defense, when the ball is on the other side, drop back toward their center forward and get a hand in the way of " +
      "the pass.",
      "When the ball comes to your player, get back out with an arm up.",
      "On a 6-on-5, swim straight to your spot: four near 2 meters and two outside.",
      "Spread out. If one defender can guard two of you, you're too close together.",
    ],
    got: "you're in your spot before anyone points at it.",
    water: "scrim-6-on-5",
    lessons: ["six-five"],
  },
  "int-field-block": {
    how: [
      "Ask your goalie which side to take.",
      "Kick up tall with one arm straight, in the lane between the ball and that corner.",
      "Go up as the shooter gets ready, and hold still. Don't swing at the ball.",
      "Use one arm. A field player who blocks with two is excluded, and closer than 6 meters it can be a penalty.",
    ],
    got: "the shooter looks at your side and changes their mind.",
    water: "drill-2-line",
    see: [["#goalie/shout", "Goalie guide: What to shout", "What your goalie is telling you"]],
  },
  "int-counter-d": {
    how: [
      "Turn as soon as your team shoots or loses the ball. The first three strokes matter most.",
      "Swim toward the middle of your own goal, then look for whoever is closest to it.",
      "Point and say who you have, so two of you don't pick the same person.",
    ],
    got: "nobody on the other team ever gets to be alone with your goalie.",
    water: "swim-chase",
    lessons: ["go"],
  },
  "comp-release": {
    how: [
      "Lean on your defender with your hip for a moment, then kick hard toward the ball. Don't push off with your hand.",
      "Catch it in the hand that's farther from them.",
      "If they reach over your shoulder for it, turn. Drop that hip, spin past them, and swim to the goal.",
    ],
    got: "people pass to you even when you're guarded, because you keep getting free.",
    water: "drill-monkey",
    lessons: ["pressure"],
  },
  "comp-draw-exclusions": {
    how: [
      "Get your hips in front of your defender, so they have to go through you to reach the ball.",
      "Keep the ball close enough that they want it.",
      "When they grab you, show both hands and keep kicking. Don't grab back.",
      "Don't sink on purpose. Pretending is a foul too, and referees have seen better acting.",
    ],
    got: "only one of you is doing something wrong, and everyone can see who.",
    water: "scrim-set",
    lessons: ["center"],
    see: [["#center-forward/kickouts", "Center forward guide: Earn the kickout", "What a referee has to see"]],
  },
  "comp-off-hand-shot": {
    how: [
      "Set your legs before the ball gets to you, with your chest facing the goal.",
      "Catch and shoot in one motion. This close, a quick shot is better than a hard one.",
      "Shoot across the goalie to the corner they're leaving.",
    ],
    got: "you don't swim around to your good side any more.",
    water: "drill-post-to-post",
  },
  "comp-set-od": {
    how: [
      "On attack, get your hips in front of your defender, with your legs wide and your back to the goal.",
      "Show the hand you want the ball in. When it lands, turn and shoot, or pass it back out.",
      "On defense, stay behind center forward when a teammate drops back to help you.",
      "When your team presses, get in front of them, because nobody else is coming to help.",
    ],
    got: "the other team starts sending two people to guard you.",
    water: "scrim-set",
    see: [
      ["#center-forward", "Center forward guide", "How to hold your position, pick a shot and earn a kickout"],
      ["#center-defender", "Center defender guide", "How to guard center forward without getting kicked out"],
    ],
  },
  "comp-6on5": {
    how: [
      "Know your spot before the player is out, and get there fast.",
      "Look at the goal every time you catch the ball. Someone has to believe you'll shoot.",
      "In 6 in, the player at 6 swims in with the ball and 3 comes up to the elbow. In 1 in, 1 swims in and 2 comes up.",
      "Watch the defender in the middle. Whoever they choose, pass to the other one.",
    ],
    got: "the shot comes from someone the goalie wasn't looking at.",
    water: "scrim-6-on-5",
    see: [["#plays", "Plays & quizzes", "Step through 6 in and 1 in"]],
  },
  "comp-man-up-clock": {
    how: [
      "When the exclusion is called, look at both clocks and say the smaller number out loud.",
      "Work for one clean shot. Take the first good one, and don't wait for a perfect one.",
      "With five seconds left, say who takes the defender coming back in.",
      "As the shot goes up, two of you start swimming back.",
    ],
    got: "someone asks how long is left and three people answer.",
    water: "scrim-6-on-5",
    lessons: ["six-five", "clock"],
  },
  "comp-6on6": {
    how: [
      "Say the defense out loud before the other team is set: press, drop or zone.",
      "In an M zone, the defender at the top stays back in front of center forward the whole time.",
      "In a 2/4 drop, the one of X2 and X4 who is farther from the ball drops back to help.",
      "On attack, empty one side. Everyone else swims away, and two of you play there against two of them.",
    ],
    got: "you can name their defense before the second pass.",
    water: "scrim-20-seconds",
    see: [["#plays", "Plays & quizzes", "Step through each defense"]],
  },
  "comp-counter-iq": {
    how: [
      "As the other team shoots, the player farthest from the ball leaves early and swims wide.",
      'Count out loud. "Three on two!" tells everyone what to do.',
      "Swim at a defender until they pick someone, then pass to whoever they left.",
      "No extra swimmer by 5 meters? Keep the ball and set up. You have a whole shot clock.",
    ],
    got: "you know whether it's worth going before the goalie lets go of the ball.",
    water: "drill-counter",
  },
  "comp-field-block": {
    how: [
      "Before the game, agree with your goalie who takes which corner.",
      "Get your arm up as the shooter picks up the ball, and keep it in your lane.",
      "Don't change corners halfway. That leaves both of them open.",
      "Look at the ball. The shooter's eyes are lying to you.",
    ],
    got: "your goalie only has half a goal to think about.",
    water: "drill-2-line",
    see: [["#goalie/shout", "Goalie guide: What to shout", "What your goalie is telling you"]],
  },
  "goalie-base": {
    how: [
      "Lean forward, with your chest over your knees and your legs wide.",
      "Keep both hands in front of you with your elbows bent, moving gently. They're just under the water when the ball is " +
      "past 6 meters, on it from 6 to 4, and up when it's closer.",
      "Rest a little when the ball is far away. Get higher as it comes closer.",
    ],
    got: "you can hold it for a minute, and jump out of it at any second.",
    water: "goalie-legs",
    see: [["#goalie/ready", "Goalie guide: Get ready for the shot", "Your legs do most of the work"]],
  },
  "goalie-angles": {
    how: [
      "Picture a line from the ball to the middle of the goal, and stay on it.",
      "With every pass, move along a small curve in front of the goal. Take small kicks.",
      "Turn your chest to the ball, and be still when they shoot.",
    ],
    got: "the shooter looks for an open corner and makes a face.",
    water: "goalie-legs",
    see: [["#goalie/stand", "Goalie guide: Where to stand", "Drag the ball and see how much you cover"]],
  },
  "goalie-lunges": {
    how: [
      "Push off with the leg that's farther from the ball.",
      "Send your head straight at the ball, a little forward, and let your arm follow. Going up first and then over is slower.",
      "Knock the ball down in front of you or out to the side, never back to the middle.",
      "Get your legs under you again right away. There may be a second shot.",
    ],
    got: "you can touch both posts, and you're ready again before the rebound is.",
    water: "goalie-jumps",
    see: [["#goalie/ten", "Goalie guide: Ten shots", "A game. Save enough and your goalie gets a boa"]],
  },
  "goalie-outlets": {
    how: [
      "With the ball in your hand, look at the far end first.",
      "Get your legs under you and throw ahead of the swimmer, so they meet the ball.",
      "Nobody open? Hold it for a moment. They can't take it off you easily, and rushing helps them.",
      "Then keep talking: who's open, press or drop, and how long is left on the clock.",
    ],
    got: "your team starts swimming the moment you touch the ball, because they trust the pass.",
    water: "goalie-outlets",
    see: [["#goalie/after", "Goalie guide: After the shot", "What to do with a save, and with a goal"]],
  },
};

/** The game lessons on a skill, then what else to look at. @param {string} id @returns {string[][]} */
const links = (id) => [
  ...[...LESSONS, DESK].filter((l) => l.skill === id || HOW[id].lessons?.includes(l.id))
    .map((l) => ["#lessons/" + l.id, "Game lesson: " + l.title, l.line]),
  ...(HOW[id].see || []),
];
const GROUP = { drill: "drills", scrim: "scrimmage" };
/** The set, drill or scrimmage rule for a skill. @param {string} id @returns {string[][]} */
const inWater = (id) =>
  PLAN_ITEMS.filter((item) => item.id === id).map((item) => {
    const kind = id.split("-")[0];
    return [
      "#sets/" + (kind === "swim" ? id : GROUP[kind] || kind),
      item.title,
      kind === "drill" ? "Drill" : item.time,
    ];
  });
const rows = (items) =>
  h(
    "div",
    { class: "play-list" },
    items.map(([href, title, line]) =>
      h("a", { class: "play-link", href }, h("b", { text: title }), h("small", { text: line }))
    ),
  );

/** @type {{ who: string | undefined, mark: Promise<import("./coach-reads.js").Mark> } | null} */
let marks = null;
/** What opens under a skill, or null for a skill that has no words yet. The at-home exercises are the ones for this month's
 * focus too (home-focus.js), for the equipment and level someone picked there.
 * @param {{ id: string, title: string }} skill @param {any} act @param {string} [who] */
export async function skillHelp({ id, title }, act, who) {
  const guide = HOW[id];
  if (!guide) return null;
  if (!marks || marks.who !== who) marks = { who, mark: readMarks(act) };
  const mark = await marks.mark, saved = read(who);
  const water = inWater(guide.water || ""), more = links(id);
  return [
    mark("set:skill-" + id, title, guide),
    list(guide.how),
    h("div", { class: "msg info" }, h("b", { text: "You've got it when " }), guide.got),
    fromLines(SKILL_FROM[id] || []),
    water.length ? [h("h4", { text: "Practice it in the water" }), rows(water)] : null,
    more.length ? [h("h4", { text: "See how it fits the game" }), rows(more)] : null,
    FOR_SKILL[id]?.length
      ? [
        h("h4", { text: "Practice it at home" }),
        h(
          "div",
          {},
          FOR_SKILL[id].slice(0, 2).map((name, i) => {
            const x = version(name, saved.gear);
            return h(
              "details",
              { class: "fold", open: !i },
              h(
                "summary",
                {},
                h("span", {}, x.name, h("small", { text: [amount(name), x.kit].filter(Boolean).join(" · ") })),
              ),
              h(
                "div",
                { class: "fold-body" },
                exerciseArt(x.art, x.name, { moving: true }),
                p(x.levels[saved.level]),
                h("a", { class: "link", href: "#at-home", text: "Open Train at home" }),
              ),
            );
          }),
        ),
      ]
      : null,
  ];
}
