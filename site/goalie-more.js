// @ts-check
// The second half of the goalie guide (goalie-guide.js), for people who already play in goal: a player down, reading the
// shooter, one on one, starting the counterattack, and running the defense.
import { big, list, p, quiz } from "./guide-parts.js?v=__BUILD__";
import { books } from "./guide-sources.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
const steps = (/** @type {string[]} */ items) =>
  h("ol", { class: "set-steps" }, items.map((text) => h("li", { text })));
const READ = "2026-12-31";
const WILSON = {
  name: "Craig Wilson's Guide to Goalkeeping",
  by: "Craig Wilson, U.S. Olympic goalie",
  link: "https://www.waterpoloplanet.com/HTML_Mike_pages/pdf/Craig_Wilsons_Goalkeeping_Guide.pdf",
  read: READ,
};
const SHOTS = {
  name: "Shots at the 2018 men's World Cup",
  by: "Applied Sciences",
  date: "2022",
  link: "https://www.mdpi.com/2076-3417/12/3/1298",
  read: READ,
};
const HANDBALL = {
  name: "How elite and new handball goalkeepers anticipate a shot",
  by: "Journal of Human Kinetics",
  date: "2012",
  link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3590836/",
  read: READ,
};
const wilson = (/** @type {string} */ backs) => ({ ...WILSON, backs });
const fromWilson = () => cite("Craig Wilson's Guide to Goalkeeping", WILSON.link);
const OLD = "Craig Wilson's guide is older than today's rules, so we only used his technique.";

const FIVE_SIX = [
  "Before it starts, agree which part of the goal each defender takes. You take the rest, which should be the middle.",
  "Move with every pass, and be set before the ball gets to the next hand.",
  "Keep your hands on the surface or higher. There are only a few meters between you and most of these shots.",
  "On a long pass across, get to the near post first. Quick shots there are the ones that go in.",
  "Know who takes their big shots. Be ready whenever the ball is on its way to them.",
  "Tell each defender left, right, forward or back. Those are the only four words you need.",
];
const READING = [
  "Watch the ball and the arm holding it. Fakes happen everywhere else.",
  "Wait. Good goalies start moving just before the ball leaves the hand, and beginners who lunge go the wrong way more often.",
  "Match your hands to the distance. Past 6 meters they're just under the water. From 4 to 6 they're on it. Closer than 4, " +
  "they're up.",
  "In front of the goal, watch the center's shoulders. They have to dip or turn before they can shoot.",
  "Expect a lob when the shooter is off to the side with no room for a hard shot, or when you've come out too far.",
];
const READING_QUIZ = [
  {
    q: "The shooter is 7 meters out with the ball up. Where are your hands?",
    answers: ["Up out of the water", "Just under the surface", "On your hips"],
    right: 1,
    why: "You have time from there, and your hands help hold you up. Raise them as the ball gets closer.",
  },
  {
    q: "They fake once. What do you do?",
    answers: ["Jump at it", "Stay on your legs and keep watching the ball", "Fake back"],
    right: 1,
    why:
      "Once you've gone up, you're no use until you come down. The second fake is for goalies who jumped at the first.",
  },
  {
    q: "The ball goes in to their center, facing away from you. What are you watching?",
    answers: ["Their shoulders", "Their cap number", "The clock"],
    right: 0,
    why: "They can't shoot without dipping or turning a shoulder.",
  },
  {
    q: "The shooter is deep on the wing, and you're a long way out. What's coming?",
    answers: ["A skip shot", "A pass back", "A lob"],
    right: 2,
    why: "They can see the space behind you. Drift back toward the goal and get your hips turned.",
  },
];
const ALONE = [
  "Come out as they swim in, so they see less of the goal. Go early, while their head is down.",
  "Stop and get set before they pick the ball up. Moving forward is no good once the ball is in their hand.",
  "Get both arms up, with your elbows bent, and stay up. Cover the space beside your ears.",
  "Let them choose first. They're looking for you to move so they know where the hole is.",
  "Only go for the ball if you're sure you'll touch it first.",
];
const PENALTY = [
  "Decide what you'll do before the whistle. Changing your mind halfway is the worst of both.",
  "Spread wide and low. In Wilson's experience, more than three quarters of penalty shots go to the low corners.",
  "Watch how they hold the ball. A long windup and a quick wrist shot leave the hand at different times.",
  "Remember where each shooter went last time. Most people have a favorite corner.",
  "Everyone expects them to score, so the pressure is all theirs. Enjoy it.",
];
const START = [
  "Get control, then hold the ball high, so your team knows you have it.",
  "Look deep right, deep center, deep left, short right, then short left. Most shooters are right-handed, and the right side " +
  "sets them up.",
  "Nobody free yet? Swim out to the 3 or 4 meter line with your head up. The pass gets shorter.",
  "Kick up high and give the ball a little arc. Flat passes skip away.",
  "Say their name and catch their eye before you throw.",
  "Put it where they'll be, on the side away from the defender. Throw to their hand only when nobody can reach it.",
];
const LEAD = [
  "The save comes first. Stop talking when the shot is coming.",
  'Agree on your words before the game, so everyone knows what "drop" and "press" mean tonight.',
  'Say what to do, not what not to do. "Hand up" works better than "don\'t let them shoot."',
  "Say who's free, who to press, and who you're happy to let shoot.",
  "Call the shot clock at 10, and count down from 5.",
  "Call it when the ball changes hands, by cap color.",
  "Save corrections for the break. Praise can go out right away.",
];
const TRY = [
  "Before a scrimmage, ask each defender which side they block. You'll both know who has what.",
  "Have someone count your shots and saves for a month. Wilson says an average goalie stops about 40 percent, and a strong one " +
  "about 60.",
  "Have a new goalie next to you for a quarter, and explain what you're looking at.",
];

/** @param {{ pass: () => unknown }} tools the picture from Where to stand, with the ball going around
 * @returns {import("./guide-parts.js").Chapter[]} */
export const more = ({ pass }) => [
  {
    id: "five-six",
    title: "One player down",
    line: "How to run your defense when you're a player down",
    words: FIVE_SIX,
    draw: () => [
      p("Get your defense to leave you the shots you can reach.", "guide-lead"),
      pass(),
      panel(list(FIVE_SIX), fromWilson(), cite("Applied Sciences, on the near post", SHOTS.link)),
      whereFrom([
        wilson("Leaving the middle to the goalie, the four words, and knowing who takes the big shots."),
        {
          ...SHOTS,
          backs: "At the 2018 World Cup, teams scored more often when the goalie was farther from the near post.",
        },
      ], `${OLD} The study didn't see that clearly for every team.`),
    ],
  },
  {
    id: "read",
    title: "Read the shooter",
    line: "What to watch, and how long to wait",
    words: [READING, READING_QUIZ],
    draw: () => [
      p("Some shots reach you in under a fifth of a second, so you have to see them coming.", "guide-lead"),
      cite("Applied Sciences, shots at the 2018 World Cup", SHOTS.link),
      panel(list(READING), fromWilson(), cite("Journal of Human Kinetics, on handball goalkeepers", HANDBALL.link)),
      panel(
        big("How long the best ones wait"),
        p(
          "A study compared seven elite handball goalkeepers with seven beginners. Both started to move about a fifth of a second " +
            "before the ball left the hand. The elite ones moved more slowly at first, and stopped 66 percent of shots. The " +
            "beginners stopped 24 percent.",
        ),
      ),
      quiz(
        READING_QUIZ,
        (right) =>
          right === READING_QUIZ.length ? "Nothing gets past you. Well, less does." : "Now go watch some shoulders.",
      ),
      whereFrom([
        wilson(
          "Watching the ball, where your hands go at each distance, the center's shoulders, and when to expect a lob.",
        ),
        { ...HANDBALL, backs: "When elite goalkeepers start to move, and how many they stop." },
        { ...SHOTS, backs: "How little time there is." },
      ], `${OLD} The handball goalkeepers were on land, and there were only fourteen of them.`),
    ],
  },
  {
    id: "alone",
    title: "One on one, and penalties",
    line: "What to do when it's only you and the shooter",
    words: [ALONE, PENALTY],
    draw: () => [
      p("The shooter has the advantage here, but you can make the shot harder.", "guide-lead"),
      panel(big("They're swimming at you"), list(ALONE), fromWilson()),
      panel(big("Penalty shot"), list(PENALTY), fromWilson()),
      panel(
        big("Wait, or guess?"),
        p(
          "Goalies disagree. Our chapter on the five shots says to wait for the ball. Wilson also teaches picking a side and " +
            "going on the whistle. Try both at practice, and count which one stops more.",
        ),
        p("A top scorer told Jack Bowen's goalies that an early dive makes it easy, because the other corner is open."),
      ),
      whereFrom([
        wilson(
          "Coming out to cut the angle, arms up, letting the shooter choose first, and everything about penalties.",
        ),
        ...books([["bowen", "", "What a top scorer hopes you do on a penalty shot."]]),
      ], `${OLD} Going early while their head is down is our advice.`),
    ],
  },
  {
    id: "start",
    title: "Start the counterattack",
    line: "Where to look, in order",
    words: START,
    draw: () => [
      p("You're the first attacker. A good pass beats their whole team at once.", "guide-lead"),
      panel(steps(START), fromWilson()),
      panel(
        big("Practice it"),
        p("Finish your warm-up with ten long passes, five to each side. They're longer than anyone else's, so they need the work."),
        h("a", { class: "btn", href: "#sets/goalie", text: "Open Swim sets" }),
      ),
      whereFrom([wilson("The order to look in, swimming out, the arc, and leading your teammate.")], OLD),
    ],
  },
  {
    id: "lead",
    title: "Run the defense",
    line: "Say less, and say it sooner",
    words: [LEAD, TRY],
    draw: () => [
      p("You're the only one who can see all of it.", "guide-lead"),
      panel(list(LEAD), fromWilson()),
      panel(big("Try this at practice"), list(TRY), fromWilson()),
      whereFrom(
        [wilson("Saves first, short words, saying what to do, the clock calls, and the 40 and 60 percent.")],
        `${OLD} Agreeing on words and teaching a new goalie are our ideas.`,
      ),
    ],
  },
];
