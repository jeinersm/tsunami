// @ts-check
// The shooting guide (#shooting) and the guides for wings (#wing), flats (#flat) and the point (#point), for people who
// already play. The three positions share how to drive, press and counterattack, and each has its own first chapter,
// its own shots and its own plays. They work signed out.
import { yourPosition } from "./my-position.js?v=__BUILD__";
import { FIELD, SAYS } from "./field-sources.js?v=__BUILD__";
import { big, guide, list, p, quiz, styled } from "./guide-parts.js?v=__BUILD__";
import { only, pool, usual } from "./pool-above.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { twoSeconds } from "./two-seconds.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** @typedef {import("./guide-parts.js").Chapter} Chapter */
/** @typedef {[number, number]} Point */

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
const says = (/** @type {string} */ id, more = "") => cite(SAYS[id] + more, FIELD[id].link);
const rule = (/** @type {string} */ number) => cite("USA Water Polo, rule " + number, FIELD.rules.link);
const wrong = (/** @type {string} */ text) => h("p", {}, h("b", { text: "What goes wrong: " }), text);
const from = (/** @type {string[]} */ ids, /** @type {string} */ note = "") =>
  whereFrom(ids.map((id) => FIELD[id]), note || undefined);
const pairs = (/** @type {string[][]} */ rows) =>
  h("dl", { class: "np-dl" }, rows.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })]));
const PDC =
  "If you do something differently and it works, tell the Player Development Committee (PDC), and we'll add it.";

/* ---------- shooting ---------- */
/** Where you can shoot from. near is the corner the goalie is covering and far is the other one.
 * @type {{ id: string, name: string, goalie: Point, near?: Point, far: Point, how: string[] }[]} */
const PLACES = [
  {
    id: "1",
    name: "Left wing, 1",
    goalie: [290, 52],
    near: [256, 36],
    far: [462, 36],
    how: [
      "The goalie is on your side, next to the near post. Look at the far corner first.",
      "If they're tight to the near post, lob it to the far side.",
      "If nothing is open and the clock is running out, skip it at the near corner.",
    ],
  },
  {
    id: "2",
    name: "Left flat, 2",
    goalie: [325, 50],
    near: [258, 36],
    far: [462, 36],
    how: [
      "You can reach both corners, so you can wait and choose late.",
      "If the goalie leans to your side, the far corner is open.",
      "If they hold the middle, go up as if for the high corner, and skip it at the near one.",
    ],
  },
  {
    id: "3",
    name: "Point, 3",
    goalie: [360, 50],
    near: [258, 36],
    far: [462, 36],
    how: [
      "Both corners are good from here, and it's the best place for a skip shot.",
      "Watch which way the goalie leans, and shoot the other way.",
      'There\'s usually a hand in front of you. "Around the block" is the chapter for that.',
    ],
  },
  {
    id: "4",
    name: "Right flat, 4",
    goalie: [395, 50],
    near: [462, 36],
    far: [258, 36],
    how: [
      "Shoot across to the far corner. If you throw right, the near one is a hard shot from here.",
      "A skip to the far side is safer than going high.",
      "If you throw left, this is your side. Read the left flat instead.",
    ],
  },
  {
    id: "5",
    name: "Right wing, 5",
    goalie: [430, 52],
    near: [464, 36],
    far: [258, 36],
    how: [
      "If you throw right, your arm is on the outside here, so you have less of the goal to shoot at. Teams may leave you open on purpose.",
      "With time left, pass to somebody who has a better one.",
      "If it has to be you, take the far corner, or lob it over a goalie who's tight to the near post.",
    ],
  },
];
function fromWhere() {
  let at = "2";
  const root = h("div", { class: "guide-page" });
  function draw(focus = false) {
    const x = PLACES.find((y) => y.id === at) || PLACES[0],
      me = usual[x.id],
      ball = /** @type {Point} */ ([
        me[0] + 22,
        me[1] - 24,
      ]);
    fill(
      root,
      h("b", { text: "Where you are" }),
      h(
        "div",
        { class: "filters", role: "group", "aria-label": "Where you are" },
        PLACES.map((y) =>
          h("button", {
            class: "fchip",
            text: y.name,
            "aria-pressed": String(y.id === at),
            onclick: () => {
              at = y.id;
              draw(true);
            },
          })
        ),
      ),
      pool(`From above: the shot from ${x.name}, to the far corner.`, { G: x.goalie, [x.id]: me }, ball, [
        [[ball, x.far], x.id],
      ]),
      h("div", { role: "status" }, list(x.how)),
      says("goalie"),
    );
    if (focus) {
      /** @type {HTMLElement} */ (root.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
    }
  }
  draw();
  return panel(root);
}
const HANDS = [
  ["Deep in the water", "Shoot high. They have a long way to come up."],
  ["Close to their body", "Shoot wide. They're ready for one at them."],
  ["Spread wide", "Shoot close to their body. They're ready for a corner."],
  ["Splashing on the surface", "Fake, then shoot high. They're about to jump."],
  ["Out of the water", "They've already chosen, and can't move across. Shoot at the other corner."],
  ["Light, and not telling you anything", "A good goalie. Make them move first, with a fake or a pass."],
];
const FAKES = [
  "A fake has to look like the shot. Move the arm forward fast, and keep your legs under you.",
  "Then wait and look. If the goalie jumps, shoot a moment later, while they're sinking.",
  "Shoot high at a goalie who's sinking. Low is where their hands are going.",
  "Use one. If one fake didn't move them, pass it, or shoot.",
  "Point your front foot at one corner for the fake, then move it to the other. The ball goes where that foot points.",
];
const BLOCK = [
  ["Their hand is over the far corner", "Shoot inside their thumb."],
  ["Their hand is straight up", "Shoot around their little finger."],
  ["They're low in the water", "Shoot over them."],
  ["No room anywhere", "Step out to the side about 3 feet, then shoot. Their arm can't follow you."],
];
const SKIP = [
  "Go up high, as if you're shooting at the high corner. The higher your hand, the better it skips.",
  "Aim at the water, not the goal. With an ordinary release, hit it about 3 meters out.",
  "Throw it hard. Under about 27 miles per hour, it lands and stays there.",
  "The goalie goes down for a low ball, and it comes up past them.",
];
const LOB = [
  "Take it when the goalie is tight to the near post and the far corner is empty.",
  "Kick up as hard as you would for your best shot. Slow legs tell them what's coming.",
  "Then slow only your arm.",
  "Aim about 2 feet above the crossbar. Aim at the corner and it lands in front of the goal.",
];
const QUICK = [
  "Look for the quick one right after the kickout, before they've set up. Don't force it.",
  "Then start wide. Close in, they'll knock you onto your back.",
  "Get your legs and shoulders ready before the ball comes, so the catch is the start of the shot.",
  "Look like you'll shoot every time. That's what opens the pass to the post.",
  "Don't take the shot they want you to take. For someone who throws right, that's the one from the top right, where 5 is in our plays.",
  "With 5 or 10 seconds left in the kickout, stop hunting and work for one good one.",
];
const POWER = [
  "Point your left foot at the goal, and have your right leg straight behind you.",
  "Turn your left shoulder toward the goal, with the ball high and your elbow by your ear.",
  "Keep your back straight up and down. Lying back is what sends the ball over the goal.",
  "Kick your right foot inward to start. Your hips turn first, and the arm comes last.",
  "Pull your left hand down through the water as your hips turn, and your stomach pulls your chest forward.",
  "Finish with your weight on your left foot.",
];
const WEAK = [
  ["The ball goes over the goal", "You're lying on your back, with your weight still on your right foot."],
  ["It always goes low and left", "Your body is flat. Get your back straight up before you throw."],
  [
    "It's straight, but slow",
    "You're square to the goal. Put your left foot and shoulder in front, so there's something to turn.",
  ],
  ["You fall to the left", "Your legs are snapping together. Turn the right foot in and down instead."],
];
const AFTER = [
  "You were fouled, and the ball is outside 6 meters: you can shoot right away.",
  "You can also put the ball in play where the referee can see it, then fake, swim or shoot.",
  "The ball is inside 6 meters: put it in play, then bring it outside 6, and you can shoot. Or pass it.",
];
/** @type {import("./guide-parts.js").quiz extends (q: infer Q, ...rest: any[]) => any ? Q : never} */
const SHOTS = [
  {
    q: "You're at 1. The goalie is tight to the near post, and the far corner is empty.",
    answers: ["Hard at the near corner", "Lob to the far corner", "Hold it and think"],
    right: 1,
    why: "It's the best moment for a lob, and they have the whole goal to cross.",
  },
  {
    q: "You're at 3. The goalie's hands are deep in the water.",
    answers: ["Shoot low", "Shoot high", "Lob it"],
    right: 1,
    why: "Deep hands take longest to reach a high corner.",
  },
  {
    q: "You faked, and the goalie jumped. They're on the way down.",
    answers: ["Shoot low", "Fake again", "Shoot high"],
    right: 2,
    why: "They're sinking, so their hands are low and getting lower.",
  },
  {
    q: "You're fouled at 7 meters, and the ball is there too. The goalie is talking to someone.",
    answers: ["Shoot right away", "Wait for somebody to touch it", "Swim it inside first"],
    right: 0,
    why: "From outside 6 meters, a free throw can be a shot, straight away.",
  },
  {
    q: "You have an extra player and you throw right. You're wide open at the top right, with 12 seconds left.",
    answers: ["Shoot, since you're open", "Pass it around", "Lob it"],
    right: 1,
    why: "You're open because that's the shot they want. There's time for a better one.",
  },
];
const SHOOT_TRAIN = [
  "High corners: ten shots, and only the high ones count. It makes your legs work, and goalies expect low.",
  "Far corner: start a drive at the near post with the goalie told to cheat to your side. Shoot across.",
  "Lobs: tie something 2 feet above the crossbar and aim at it. Ten each practice.",
  "Blocker: a teammate holds one hand up and moves it each time. Say what's open, then shoot there.",
];
/** @type {Chapter[]} */
const SHOOTING = [
  {
    id: "goalie",
    title: "Read the goalie's hands",
    line: "Six positions, and where to shoot for each",
    words: HANDS,
    draw: () => [
      p("Look at the goalie's hands before you choose a corner.", "guide-lead"),
      panel(
        big("Where their hands are"),
        pairs(HANDS),
        wrong("Shooting as hard as you can at the middle, where the goalie is."),
        says("goalie"),
      ),
      from(["goalie"], PDC),
    ],
  },
  {
    id: "where",
    title: "From where you are",
    line: "What's open from each of the five spots",
    words: PLACES.map(({ name, how }) => [name, how]),
    draw: () => [
      p("Most people shoot at the near corner, so goalies cover it first.", "guide-lead"),
      fromWhere(),
      from(["goalie", "tactics"], "These are for someone who throws right. If you throw left, swap the sides."),
    ],
  },
  {
    id: "fakes",
    title: "Fakes",
    line: "How to fake, and when to shoot after it",
    words: FAKES,
    draw: () => [
      p("A fake works when the goalie moves before you shoot.", "guide-lead"),
      panel(
        list(FAKES),
        wrong("Three fakes in a row. Your legs tire, and you sink before you shoot."),
        says("goalie"),
      ),
      from(["goalie"], "How many fakes to use is Tsunami's advice."),
    ],
  },
  {
    id: "power",
    title: "Throw harder",
    line: "Legs, then hips, then your arm",
    words: [POWER, WEAK],
    draw: () => [
      p("A hard shot starts at your feet. Your arm is the last part of it.", "guide-lead"),
      panel(
        h("ol", { class: "set-steps" }, POWER.map((text) => h("li", { text }))),
        p("If you throw left, switch every left and right."),
        says("power"),
      ),
      panel(big("What your shot is telling you"), pairs(WEAK), says("power")),
      panel(
        big("See if it's working"),
        p("Borrow a radar gun and measure ten shots now, then again in six weeks."),
        h("a", { class: "btn", href: "#level-up/test", text: "Open Test yourself" }),
      ),
      from(["power"]),
    ],
  },
  {
    id: "block",
    title: "Around the block",
    line: "Where to shoot when a defender has a hand up",
    words: BLOCK,
    draw: () => [
      p("Look at the blocker's hand first, then choose where to shoot.", "guide-lead"),
      panel(
        pairs(BLOCK),
        wrong("Aiming at the hand because you're looking at it."),
        says("skip", ", part 3"),
      ),
      from(["skip"]),
    ],
  },
  {
    id: "skip",
    title: "Skip shot",
    line: "Aim at the water, 3 meters out",
    words: SKIP,
    draw: () => [
      p("A skip shot bounces off the water and rises past the goalie's hands.", "guide-lead"),
      panel(
        h("ol", { class: "set-steps" }, SKIP.map((text) => h("li", { text }))),
        wrong("It goes over the goal. Hit the water a little closer to the goal, so it has less room to rise."),
        says("skip", ", part 1"),
      ),
      from(["skip"]),
    ],
  },
  {
    id: "lob",
    title: "Lob",
    line: "When to lob, and how high to aim",
    words: LOB,
    draw: () => [
      p("A lob goes over a goalie who has come too close to one post.", "guide-lead"),
      panel(
        h("ol", { class: "set-steps" }, LOB.map((text) => h("li", { text }))),
        wrong("Doing everything slowly. The goalie has time to get across."),
        says("lob"),
      ),
      from(["lob", "goalie"]),
    ],
  },
  {
    id: "extra",
    title: "With an extra player",
    line: "When to shoot during a kickout, and from where",
    words: QUICK,
    draw: () => [
      p("With six against five, somebody is always open.", "guide-lead"),
      panel(list(QUICK), says("tactics")),
      from(["tactics"]),
    ],
  },
  {
    id: "fouled",
    title: "Right after a foul",
    line: "Outside 6 meters, you can shoot",
    words: AFTER,
    draw: () => [
      p("What counts is where the ball is, not where you are.", "guide-lead"),
      panel(list(AFTER), rule("15.3")),
      from(["rules"]),
    ],
  },
  {
    id: "your-turn",
    title: "Your turn",
    line: "Five situations, and you pick the shot",
    words: SHOTS.map(({ q, answers, why }) => [q, answers, why]),
    draw: () => [
      p("Pick the best shot for each one.", "guide-lead"),
      panel(quiz(
        SHOTS,
        (n) =>
          n === SHOTS.length
            ? "All five right. Try them at practice next."
            : "The chapters above explain the ones you missed.",
      )),
      from(["goalie", "lob", "tactics", "rules"]),
    ],
  },
  {
    id: "train",
    title: "Train for it",
    line: "Four things to do with one goalie",
    words: SHOOT_TRAIN,
    draw: () => [
      p("Warm up with easy passes first, and ask the goalie before you start.", "guide-lead"),
      panel(list(SHOOT_TRAIN), says("goalie")),
      panel(
        big("How much is too much"),
        p("Hard shots add up. Body care has what to do when a shoulder complains."),
        h("a", { class: "btn", href: "#body-care/shoulders", text: "Open Shoulders in Body care" }),
      ),
      from(["goalie", "lob"], "The blocker drill is Tsunami's own."),
    ],
  },
];

/* ---------- what the three outside positions share ---------- */
const DRIVES = [
  ["Their hips are down", "Sprint past. They need two strokes just to get flat."],
  [
    "Their hips are up",
    "Swim two hard strokes to the side they're giving you. When they turn to swim, stop and cross behind their feet.",
  ],
  ["They've backed away", "Don't drive. One stroke, legs under you, and shoot."],
  ["They look away, or show you their back", "Go now. They can't defend what they can't see."],
  ["They're holding you", "Get your shoulders up with your legs, and let the referee see it. Don't push off."],
];
const DRIVE_DONE = [
  "Go when the whistle blows, or when the passer can get it to you. Early is a wasted swim.",
  "Once your head and shoulders are past, slide in front of them and keep them on your back.",
  "Stop before the goalie does it for you. The ball needs somewhere to land.",
  "No ball? Keep going, clear the middle, and get back out.",
];
const PRESS = [
  ["The ball is next to your player", "Get close, in the line of the pass, with your near hand on them."],
  ["The ball is two away", "An arm's length off, still touching them, still in the line of the pass."],
  ["The ball is further", "An arm's length off. You don't have to touch them, but know where they are."],
  ["They get it anyway", "Make them turn their back to the goal. Then it's hard to pass in."],
];
const FOUL = [
  [
    "A pass is about to go in to center forward, and they're open",
    "Foul the passer while they have the ball, then drop back into the line of the pass.",
  ],
  [
    "You're beaten, and it's going to be a goal",
    "Foul before they turn to the goal. After that, behind them, it's a penalty shot.",
  ],
  [
    "On a counterattack, their free player is behind the ball",
    "Foul and drop. The free throw holds the ball up while you get back.",
  ],
  [
    "On a counterattack, their free player is ahead of the ball",
    "Don't foul, because the free throw is a free pass. Stay on the ball and make the pass hard.",
  ],
  ["Nothing is happening", "Don't foul. Let them use up the shot clock."],
];
const STOP = [
  "Keep your hips up before they move. Two strokes late is how every goal like this starts.",
  "Start when they start, even if you're faster.",
  "Slower than you: get close. Faster than you: give them up to two arm lengths, and take an angle.",
  "Send someone who throws right to their right. The shot gets worse the further they go.",
];
const COUNTER = [
  "Swim straight up your own lane. Crossing over brings your defender with you.",
  "Between the two 10 meter lines, find three things: the ball, the extra player, and your center forward.",
  "Decide there. By the time you're close to the goal, it's too late to start thinking.",
  "With the ball and nobody on you, swim at the goal until somebody comes. Then pass.",
  "If there's nothing, get to your spot, and let the offense start.",
];
/** @returns {Chapter[]} */
const shared = (/** @type {Point[]} */ path, /** @type {string} */ spot, passer = spot === "3" ? "2" : "3") => [
  {
    id: "drive",
    title: "Drive",
    line: "Look at their hips before you go",
    words: [DRIVES, DRIVE_DONE],
    draw: () => [
      p("Your defender's position tells you which drive will work.", "guide-lead"),
      panel(
        pool(
          `From above: ${spot} drives past X${spot} toward the goal.`,
          only("G", spot, "X" + spot, passer),
          [usual[passer][0] + 22, usual[passer][1] - 24],
          [[path, spot]],
        ),
        big("What they're giving you"),
        pairs(DRIVES),
        says("drives"),
      ),
      panel(
        big("Finish it"),
        list(DRIVE_DONE),
        wrong("Swimming straight at them. That's a foul on you, and it hurts."),
        says("drives"),
        says("why"),
      ),
      from(["drives", "why"], "Clearing out when the ball doesn't come is how Tsunami plays it."),
    ],
  },
  {
    id: "press",
    title: "Press",
    line: "Where to be depends on the ball",
    words: PRESS,
    draw: () => [
      p("Change your position on every pass, even if your player stays still.", "guide-lead"),
      panel(
        pairs(PRESS),
        wrong("Watching only your player. The ball arrives, and you find out last."),
        says("press"),
      ),
      from(["press"]),
    ],
  },
  {
    id: "foul",
    title: "When to foul",
    line: "Foul to stop something, then drop back",
    words: FOUL,
    draw: () => [
      p("Only foul to stop a goal, or a pass that leads to one.", "guide-lead"),
      panel(
        pairs(FOUL),
        wrong("Fouling outside 6 meters. They can shoot straight from it."),
        says("tactical"),
        rule("15.3"),
      ),
      panel(
        big("Only with the ball"),
        p("Hold someone who doesn't have the ball and you're kicked out. Wait until it's in their hand."),
      ),
      panel(
        big("Try it"),
        p("In Play it live, one of the challenges is to foul and then drop back in time."),
        h("a", { class: "btn", href: "#level-up/play-it-live", text: "Open Play it live" }),
      ),
      from(["tactical", "rules"], "Fouling before they turn to the goal is how Tsunami plays it."),
    ],
  },
  {
    id: "stop",
    title: "Stop a driver",
    line: "Hips up, and start on time",
    words: STOP,
    draw: () => [
      p("Stay beside the driver, and push them toward a worse shot.", "guide-lead"),
      panel(list(STOP), says("hips")),
      panel(
        big("If they're past you"),
        p("Inside 6 meters and behind them, touch only the ball, or it's a penalty shot."),
        rule("23.9"),
      ),
      from(["hips", "rules"]),
    ],
  },
  {
    id: "counter",
    title: "Counterattack",
    line: "Your own lane, and decide early",
    words: COUNTER,
    draw: () => [
      p("Where you swim, and when you decide, matter as much as speed.", "guide-lead"),
      panel(list(COUNTER), says("counter")),
      from(["counter"]),
    ],
  },
];

/* ---------- each position ---------- */
const WING_JOB = [
  "You're close to the goal and far from the middle, so you get the rebounds. Turn toward every shot.",
  "Stay wide. If you drift in, your defender can guard you and help on center forward.",
  "When your defender drops to help, slide up and get your hand in the air. A pass to you is then a good shot.",
  "When the shot goes up from the other side, one of you goes for the rebound and everybody else swims back.",
];
const WING_PASS = [
  "From the wing, pass in when your center forward's hand on your side is open.",
  "If their defender is between you and them, don't. Move it to the flat, and let the angle change.",
  "The passing line from you is short. Firm and on the water is enough.",
];
const FLAT_JOB = [
  "You have a pass in every direction, so you're who the defense worries about first.",
  "Look to shoot first. A defender who's watching your arm isn't helping on center forward.",
  "When your defender drops, get your legs under you and shoot, or swim in until they come back.",
  "You and the point work together. A pick between you two is the easiest way to get somebody loose.",
];
const FLAT_PICK = [
  "Swim to your teammate's defender and stop, side on. Block with your body and keep your hands to yourself.",
  "Your teammate swims close past you, so their defender has to go around.",
  "If the defenders switch, the one who set it is free, with the inside. Turn to the goal and ask for it.",
];
const POINT_JOB = [
  "You see the whole pool. Say what you see: who's open, who's dropping, and how long is left.",
  "Keep the ball moving from one side to the other. The defense has to move further than the ball does.",
  "Know the clock. At 10 seconds, it goes to center forward or to your best shooter.",
  "When you have the ball and your defender drops, they've chosen to leave you the shot. Take it.",
];
const POINT_BACK = [
  "You're the last one in and the first one back. When somebody else drives, you stay.",
  "As the clock runs down, take a stroke toward your own goal before the shot, not after it.",
  "When it turns over, get between the ball and your goal, and point at who each person should take.",
];
/** The plays that come first in each guide. @type {Record<string, string[]>} */
const OWN = { 1: ["1", "5", "X1", "X5"], 2: ["2", "4", "X2", "X4"], 3: ["3", "X3"] };
/** @param {string} name @param {Chapter[]} own @param {Point[]} path @param {string} spot
 * @param {string} places which chapters of Shooting to read @returns {Chapter[]} */
const position = (name, own, path, spot, places, first = OWN[spot]) => [
  ...own,
  ...shared(path, spot),
  {
    id: "your-turn",
    title: "Your turn",
    line: "Ten plays against the clock",
    words: "Ten plays from Two seconds, from the wings, the flats and the point.",
    draw: () => [
      p(
        "Your own position comes first. Some are from other positions, because players move around in a game.",
        "guide-lead",
      ),
      twoSeconds({ who: "outside", first }),
      from(["drives", "picks", "tactics", "rules"]),
    ],
  },
  {
    id: "train",
    title: "Train for it",
    line: "Your shots, your swims and your plays",
    words: [name, places],
    draw: () => [
      panel(
        big("Your shots"),
        p(places),
        h("a", { class: "btn", href: "#shooting/where", text: "Open the shooting guide" }),
      ),
      panel(
        big("In the water, on your own"),
        p("There's a swim set for your position, the last ones in the list."),
        h("a", { class: "btn", href: "#sets/solo-all", text: "Open Swim on your own" }),
      ),
      panel(
        big("In our plays"),
        p(`You're ${spot === "3" ? "3" : spot === "2" ? "2 or 4" : "1 or 5"} in these.`),
        h("a", { class: "btn", href: "#plays", text: "Open Plays & quizzes" }),
      ),
    ],
  },
];
const PASSES = "Passing in to center forward is worked out from Terry Schroeder's articles, seen from the other end.";
const WING = position(
  "Wing",
  [
    {
      id: "job",
      title: "What a wing is for",
      line: "Stay wide, and get the rebound",
      words: WING_JOB,
      draw: () => [
        p("Wings keep the defense spread out and go for rebounds.", "guide-lead"),
        panel(
          pool(
            "From above: X1 drops to help on center forward, and 1 slides up, open.",
            {
              ...only("G", "3", "6", "X6"),
              1: [90, 205],
              X1: [270, 165],
            },
            [usual[3][0] + 22, usual[3][1] - 24],
            [[[usual[3], [122, 212]], "3"]],
          ),
          list(WING_JOB),
        ),
        from(["tactics"], "Most of this is how Tsunami plays it. " + PDC),
      ],
    },
    {
      id: "pass-in",
      title: "Pass in from the side",
      line: "When to, and when to move it on",
      words: WING_PASS,
      draw: () => [
        p("The pass from the wing is short, but the angle is tight.", "guide-lead"),
        panel(list(WING_PASS), says("entry")),
        from(["entry", "forward"], PASSES),
      ],
    },
  ],
  [usual[1], [150, 215], [290, 130]],
  "1",
  "From the wing the far corner is usually open, and it's the best place for a lob.",
);
const FLAT = position(
  "Flat",
  [
    {
      id: "job",
      title: "What a flat is for",
      line: "Shooting, passing in, and working with the point",
      words: FLAT_JOB,
      draw: () => [
        p("The two flats can shoot, drive, or pass to anyone.", "guide-lead"),
        panel(list(FLAT_JOB), says("tactics")),
        from(["tactics"], "Some of this is how Tsunami plays it. " + PDC),
      ],
    },
    {
      id: "pick",
      title: "Set a pick",
      line: "How to free a teammate, and get free yourself",
      words: FLAT_PICK,
      draw: () => [
        p("A pick makes your teammate's defender swim around you.", "guide-lead"),
        panel(
          pool(
            "From above: 3 stops beside X2, and 2 swims past toward the goal.",
            {
              ...only("G", "2", "X2", "X3"),
              3: [272, 268],
            },
            null,
            [[[usual[3], [300, 285]], "3"], [[usual[2], [245, 215], [300, 120]], "2"]],
          ),
          h("ol", { class: "set-steps" }, FLAT_PICK.map((text) => h("li", { text }))),
          wrong("Holding their defender. Keep your hands off them."),
          says("picks"),
        ),
        from(["picks"]),
      ],
    },
  ],
  [usual[2], [250, 215], [310, 118]],
  "2",
  "From the left flat you can reach both corners. From the right one, shoot across.",
);
const POINT = position(
  "Point",
  [
    {
      id: "job",
      title: "What the point is for",
      line: "Talking, moving the ball, and watching the clock",
      words: POINT_JOB,
      draw: () => [
        p("The point can see the whole pool, so the point does most of the talking.", "guide-lead"),
        panel(list(POINT_JOB), says("tactics")),
        from(["tactics"], "Some of this is how Tsunami plays it. " + PDC),
      ],
    },
    {
      id: "back",
      title: "First one back",
      line: "Start before the shot, not after it",
      words: POINT_BACK,
      draw: () => [
        p("The point is the first defender back after every attack.", "guide-lead"),
        panel(
          pool(
            "From above: as 2 drives, 3 stays back.",
            only("G", "2", "3", "6"),
            [usual[3][0] + 22, usual[3][1] - 24],
            [
              [[usual[2], [250, 215], [310, 118]], "2"],
              [[usual[3], [360, 405]], "3"],
            ],
          ),
          list(POINT_BACK),
          says("tactics"),
        ),
        from(
          ["tactics"],
          "Some of this is how Tsunami plays it.",
        ),
      ],
    },
  ],
  [usual[3], [300, 250], [330, 130]],
  "3",
  "From the point both corners are good, and a skip shot works best.",
);

const PAGES = {
  shooting: {
    name: "Shooting guide",
    line: "How to choose the right shot, for people who already play.",
    note: "It works from any position and for every kind of arm.",
    chapters: SHOOTING,
  },
  wing: { name: "Wing guide", line: "How to play 1 and 5, for people who already play.", note: "", chapters: WING },
  flat: { name: "Flat guide", line: "How to play 2 and 4, for people who already play.", note: "", chapters: FLAT },
  point: { name: "Point guide", line: "How to play 3, for people who already play.", note: "", chapters: POINT },
};
/** Everybody on offense, with the ones this guide is for filled with the ball. @param {string} page */
const coverPool = (page) => {
  const mine = { shooting: "2", wing: "1", flat: "2", point: "3" }[page] || "2", me = usual[mine];
  const ball = /** @type {Point} */ ([me[0] + 22, me[1] - 24]);
  return pool(
    "The offense from above.",
    only("G", "1", "2", "3", "4", "5", "6"),
    ball,
    page === "shooting" ? [[[ball, [458, 40]], mine]] : [],
  );
};
/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, page?: string }} options */
export const view = ({ open, mark, page = location.hash.slice(1).split("/")[0] }) => {
  const id = /** @type {keyof typeof PAGES} */ (Object.hasOwn(PAGES, page) ? page : "shooting"), x = PAGES[id];
  return guide({
    id,
    after: yourPosition(id),
    name: x.name,
    chapters: x.chapters,
    open,
    mark,
    cover: () => [
      h("h2", { class: "page-title", text: x.name }),
      p(x.line, "guide-lead"),
      coverPool(id),
      x.note ? p(x.note, "muted") : null,
    ],
    more: id === "shooting"
      ? []
      : [{ title: "Shooting guide", line: "What's open from where you are", href: "#shooting" }],
  });
};
