// @ts-check
// The center forward guide (#center-forward) and the center defender guide (#center-defender), for people who already play.
// Two sides of the same few meters, so they share their drawings (guide-center.js) and their sources (field-sources.js).
// Each ends with a round of Two seconds and what to train. They work signed out.
import { yourPosition } from "./my-position.js?v=__BUILD__";
import { DRIVER } from "./center-driver.js?v=__BUILD__";
import { FIELD, SAYS } from "./field-sources.js?v=__BUILD__";
import { above, centerShot } from "./guide-center.js?v=__BUILD__";
import { big, choose, drawing, guide, list, p, series, styled } from "./guide-parts.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { twoSeconds } from "./two-seconds.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** @typedef {import("./guide-parts.js").Chapter} Chapter */

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
/** Who says so, under what they said. @param {string} id @param {string} [more] such as the pages */
const says = (id, more = "") => cite(SAYS[id] + more, FIELD[id].link);
const rule = (/** @type {string} */ number) => cite("USA Water Polo, rule " + number, FIELD.rules.link);
const wrong = (/** @type {string} */ text) => h("p", {}, h("b", { text: "What goes wrong: " }), text);

/** Drawings one after another, each with what happens in it. @param {string} name @param {[string, string][]} steps */
function steps(name, steps) {
  let at = 0;
  const root = h("div", { class: "guide-page", role: "group", "aria-label": name });
  function draw(focus = "") {
    const [picture, words] = steps[at];
    const move = (/** @type {number} */ by) => () => {
      at += by;
      draw(by > 0 ? "next" : "back");
    };
    fill(
      root,
      above(picture),
      h("p", { class: "guide-says", role: "status" }, h("b", { text: `${at + 1} of ${steps.length}. ` }), words),
      h(
        "div",
        { class: "play-steps" },
        h("button", { class: "btn", text: "Back", disabled: !at, "data-k": "back", onclick: move(-1) }),
        h("span"),
        h("button", {
          class: "btn primary",
          text: "Next",
          disabled: at === steps.length - 1,
          "data-k": "next",
          onclick: move(1),
        }),
      ),
    );
    if (!focus) return;
    const to = /** @type {HTMLButtonElement} */ (root.querySelector(`[data-k=${focus}]`));
    (to.disabled ? /** @type {HTMLElement} */ (root.querySelector("button:enabled")) : to).focus({
      preventScroll: true,
    });
  }
  draw();
  return root;
}

/* ---------- which shot ---------- */
const HAND = "tsunami.hand";
const lefty = () => {
  try {
    return localStorage.getItem(HAND) === "left";
  } catch (_) {
    return false;
  }
};
const swap = (/** @type {string} */ text) =>
  text.replace(/\b(right|left)\b/gi, (w) => ({ right: "left", left: "right", Right: "Left", Left: "Right" })[w] || w);

/** What to do for each place the defender can be, for a right-hander. Everything is the other way around for a lefty. */
const READS = [
  {
    id: "right",
    name: "Right shoulder",
    shot: "sweep",
    title: "Sweep",
    how: [
      "Step out about 8 inches with your right leg, and get the ball over your right foot.",
      "Slide your hand from under the ball to the side of it, and lock your arm straight.",
      "Push water forward with your left hand from beside your hip, and let your hips turn you a quarter of the way.",
      "The ball stays low and goes to the right corner. Tilt your hand back a little to go high.",
    ],
    wrong:
      "Pulling your arm back first. It adds nothing, and the ball goes wide. The power comes from turning your hips.",
    src: "shots",
  },
  {
    id: "left",
    name: "Left shoulder",
    shot: "backhand",
    title: "Backhand",
    how: [
      "Put your hand on top of the ball, and step out about 12 inches with your right leg, at an angle.",
      "Push down with your left hand and kick, so the ball comes clear of the water.",
      "Turn to your right and lead with your elbow. The ball goes where your elbow points.",
      "Your right leg swings back, and your foot ends up pointing at the goal.",
    ],
    wrong: "Shooting while the ball is still in the water. Lift it with your legs first.",
    src: "shots",
  },
  {
    id: "middle",
    name: "Tight behind you",
    shot: "layout",
    title: "Layout, or turn",
    how: [
      "They can get to both corners, so make space or go around them.",
      "For a layout, roll onto your back at an angle to the goal, with your hand under the ball.",
      "Point your left leg at the corner and keep your right leg bent. Kick down, crunch, and shoot high.",
      "Or turn. Once you're facing the goal and they're behind you, they can only touch the ball.",
    ],
    wrong: "Laying out with both feet pointing where you'll shoot. The goalie can read that too.",
    src: "shots",
  },
  {
    id: "front",
    name: "In front of you",
    title: "No shot yet",
    how: [
      "Don't ask for the ball from the top. It can't get past them.",
      "Hold one side, and let your team take the ball around to that wing.",
      "From there nobody is between you and the ball, and you have the inside.",
    ],
    wrong: "Following the ball back and forth. They can do that as well as you can.",
    src: "forward",
  },
];
function whichShot() {
  let at = READS[0].id, left = lefty();
  const root = h("div", { class: "guide-page" });
  function draw(focus = "") {
    const read = READS.find((r) => r.id === at) || READS[0], words = left ? swap : (/** @type {string} */ t) => t;
    const picture = above(read.id), shot = read.shot && centerShot(read.shot);
    if (left) {
      for (const art of [picture, shot]) if (art) art.classList.add("guide-flip");
      picture.setAttribute("aria-label", swap(picture.getAttribute("aria-label") || ""));
    }
    fill(
      root,
      choose("Which hand do you throw with?", [[false, "I throw right"], [true, "I throw left"]], left, (to) => {
        left = to;
        try {
          localStorage.setItem(HAND, left ? "left" : "right");
        } catch (_) { /* no storage: it lasts until the page closes */ }
        draw("hand");
      }),
      h("b", { text: "Where your defender is" }),
      h(
        "div",
        { class: "filters", role: "group", "aria-label": "Where your defender is" },
        READS.map((r) =>
          h("button", {
            class: "fchip",
            text: words(r.name),
            "aria-pressed": String(r.id === at),
            onclick: () => {
              at = r.id;
              draw("where");
            },
          })
        ),
      ),
      picture,
      h("div", { role: "status" }, h("h3", { class: "guide-big", text: read.title })),
      shot,
      h("ol", { class: "set-steps" }, read.how.map((text) => h("li", { text: words(text) }))),
      wrong(words(read.wrong)),
      says(read.src),
    );
    if (!focus) return;
    const group = root.querySelectorAll("[role=group]")[focus === "hand" ? 0 : 1];
    /** @type {HTMLElement} */ (group.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return panel(root);
}

/* ---------- center forward ---------- */
const SPOT = [
  "Set your back against their chest. Chest to chest turns into a wrestling match, and referees call those.",
  "Split your eggbeater. One leg is under you and holds you up. The other is out in front and pushes you back.",
  "Turn your upper body a little toward them, about 30 to 45 degrees.",
  "Put your elbow or the back of your arm on the side of their ribs, low and close to you.",
  "When they move, move with them: over your hips, a small slide, and seal them off again.",
];
const SIDES = [
  ["They're on your right", "Your right leg is down, your left leg is in front, and your right arm holds them off."],
  ["They're on your left", "Your left leg is down, your right leg is in front, and your left arm holds them off."],
];
const ASK = [
  "Show the hand that's farther from your defender, even when it's the one you never throw with.",
  "Hold them off with the near arm. If you reach with that one, you've let them go.",
  "A good pass lands about an arm's length from you, firm, with no lob. Close is better than far.",
  "Expect a bad pass every time, so you're ready to knock it down.",
  "Set up on the side of whoever passes in to you best.",
];
const TURN = /** @type {[string, string][]} */ ([
  ["hold", "Hold them off with your near arm, and take the ball with the other hand."],
  [
    "quarter",
    "Turn toward the open side, with the ball. Picture a line through you, along the 2 meter line. Get past it.",
  ],
  ["let-go", "Now let the ball go, for a second. If they're still holding you, that's the kickout."],
]);
const TURNED = [
  "If they let go and put their hands up, pick the ball up again and shoot.",
  "Facing the goal with them behind you, inside 6 meters, a foul on you is a penalty shot unless they only touch the ball or your hand.",
  "Don't push off them to get there. Pushing off somebody who isn't holding the ball gives it to the other team.",
];
const OUT = [
  "Know where the help comes from before you get the ball. It usually comes from the same place all game.",
  "If it's from the top, pass back to the top. If it's from the wing, that wing is alone.",
  "Pull them in a little closer before you pass. It gives your teammate another second.",
  "Know who your best shooters are and where they are, so you can look for them first.",
  "If you get an ordinary foul, get to the ball fast. Somebody is usually open for a moment.",
];
const EARN = [
  "Look like you'll score, early. A center forward who only wants kickouts stops getting them.",
  "Show the referee two things: you have the ball under control, and you just got somewhere better.",
  "Backing in and waiting shows neither, so it's hard to call.",
  "Keep your seal low, under their arm. A high elbow is a foul on you.",
  "If you don't get the call, don't react. Keep playing.",
];
const FRONT = /** @type {[string, string][]} */ ([
  ["one-way", "Swim a stroke or two past one side of them. They have to stop treading water and swim too."],
  ["other-way", "Put your forearm on their ribs, pull your legs in, and take one short backstroke the other way."],
  ["front", "Get your other elbow on their other side, and set your legs. They're still going the wrong way."],
]);
const MATCH = [
  [
    "They're much stronger than you",
    "Swim out, and let someone else play center forward. Then make them follow you and drive on them. Strong defenders would rather not swim.",
  ],
  [
    "You're much stronger than them",
    "Stay low and stay in contact, and push them out to 4 or 5 meters. They have to choose a side. Hold the other one.",
  ],
  ["You're about even", "Get them swimming one way, then go the other. The three steps below are how."],
];
const DROPPED = [
  "When two of them are on you, one of your teammates is open.",
  "Hold both of them there. If you swim out, the person dropping goes back to their player.",
  "If a pass gets in, it goes straight back out to whoever they left.",
];
const GAME = [
  [
    "Your first time down",
    "Try to score or earn a kickout right away. It shows the other team and the referee that you're a threat.",
  ],
  [
    "Tired",
    "Let someone else set for one possession. A teammate with fresh legs will do better there than you will when you're worn out.",
  ],
  ["Ahead, late", "They'll press. Set up at 3 meters, use the clock, and don't wait for a call."],
  ["Behind, late", "Get the ball, protect it, and turn. Don't rush the pass before it."],
  ["The ball turns over", "Your first three strokes matter most. Get in front of your defender and show your hands."],
];
const FORWARD_TRAIN = [
  "Three of you, two together and one 8 meters away. Push for the 2 meter line for 12 to 15 seconds. The defender then sprints to the third player and does it again. Do five each.",
  "Hold your spot for 30 seconds while a defender jumps from side to side. Rest 30 seconds. Do it 3 to 5 times.",
  "Take 10 sweeps and 10 backhands with nobody on you. Then do it with a defender who picks a shoulder, and choose.",
  "Do the same with your other hand.",
];

/** @param {string[]} ids @param {string} [note] */
const from = (ids, note) => whereFrom(ids.map((id) => FIELD[id]), note);
const PDC =
  "If you do something differently and it works, tell the Player Development Committee (PDC), and we'll add it.";

/** @type {Chapter[]} */
const FORWARD = [
  {
    id: "spot",
    title: "Win the spot",
    line: "What to do with your legs and your elbow",
    words: [SPOT, SIDES],
    draw: () => [
      p("Whoever holds the 2 meter line usually wins the game, and it takes strong legs to hold it.", "guide-lead"),
      panel(above("hold"), list(SPOT), says("forward", ", part 1")),
      panel(
        big("Which leg, which arm"),
        h("dl", { class: "np-dl" }, SIDES.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })])),
        wrong("Your elbow in the middle of their chest. They slide off either side of it."),
        says("forward", ", part 1"),
      ),
      from(["forward"], PDC),
    ],
  },
  {
    id: "ask",
    title: "Ask for the ball",
    line: "Which hand to show, and how to catch a bad pass",
    words: ASK,
    draw: () => [
      p("Keep the arm nearest your defender on them, and catch with the other one.", "guide-lead"),
      panel(above("left"), list(ASK), says("forward", ", parts 2 and 4"), says("entry")),
      panel(
        big("Tell your passers"),
        p("Against a press, they turn as they get fouled, then pass before their defender can drop."),
        p("Against a drop, they swim in like a shooter. When someone comes out to block, there's a gap to pass through."),
        says("entry"),
      ),
      from(["forward", "entry"]),
    ],
  },
  {
    id: "shots",
    title: "Three shots",
    line: "Say where your defender is, and see what's open",
    words: READS.map(({ name, title, how, wrong }) => [name, title, how, wrong]),
    draw: () => [
      p("Feel which shoulder your defender is on. That tells you which shot to take.", "guide-lead"),
      whichShot(),
      panel(
        big("Fast beats perfect"),
        p("The goalie hardly has time to move. Lift it smoothly and let it go."),
        says("book", ", page 63"),
      ),
      from(["shots", "book", "forward"]),
    ],
  },
  {
    id: "turn",
    title: "Turn",
    line: "You don't have to turn all the way around",
    words: [TURN, TURNED],
    draw: () => [
      p("Turning a quarter of the way toward the goal already puts you in a better spot.", "guide-lead"),
      panel(steps("How to turn", TURN), says("forward", ", part 2")),
      panel(big("What comes next"), list(TURNED), says("forward", ", part 2"), rule("23.9 and 21.9")),
      from(["forward", "rules"]),
    ],
  },
  {
    id: "pass-out",
    title: "Pass it back out",
    line: "What to do when a second defender comes",
    words: OUT,
    draw: () => [
      p(
        "Aim for three or four assists a game. When you're hard to guard, a second defender comes over and leaves someone open.",
        "guide-lead",
      ),
      panel(above("drop"), list(OUT), says("forward", ", parts 2 and 4")),
      from(["forward"]),
    ],
  },
  {
    id: "kickouts",
    title: "Earn the kickout",
    line: "What a referee has to see",
    words: EARN,
    draw: () => [
      p("A kickout gives your whole team 20 seconds with an extra player.", "guide-lead"),
      panel(list(EARN), says("forward", ", part 2")),
      panel(
        big("Don't fake it"),
        p("Pretending to be fouled is a foul. Do it again and your team can get a yellow card."),
        rule("21.17"),
        p("Struggling against a real hold is fine. That's only showing what's happening to you."),
      ),
      panel(
        big("New for 2027"),
        list([
          "If your defender is kicked out while the ball is somewhere else, nobody can pass in to you until the referee shows the cap number.",
          "Hold your spot and wait for it.",
        ]),
        rule("22.9"),
      ),
      from(["forward", "rules"]),
    ],
  },
  {
    id: "fronted",
    title: "When they're in front of you",
    line: "What to do depends on who's stronger",
    words: [MATCH, FRONT, DROPPED],
    draw: () => [
      p("Work out which of you is stronger, then find it in this list.", "guide-lead"),
      panel(
        h("dl", { class: "np-dl" }, MATCH.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })])),
        says("forward", ", part 3"),
      ),
      panel(
        big("One way, then the other"),
        steps("How to get around them", FRONT),
        p("It won't work every time. Once they've seen it they'll guess, and then you keep going the first way."),
        wrong("Using only your arms. That's how it becomes a foul on you."),
        says("forward", ", part 3"),
      ),
      panel(big("When someone drops on you too"), list(DROPPED)),
      from(["forward"], "What to do when someone drops on you is how Tsunami plays it."),
    ],
  },
  {
    id: "game",
    title: "Through a whole game",
    line: "What to do early, late and when you're tired",
    words: GAME,
    draw: () => [
      p("You won't win every possession, so save some energy for the next one.", "guide-lead"),
      panel(
        h("dl", { class: "np-dl" }, GAME.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })])),
        says("forward", ", part 4"),
      ),
      from(["forward"]),
    ],
  },
  DRIVER,
  {
    id: "your-turn",
    title: "Your turn",
    line: "Ten plays against the clock",
    words: "Ten plays from Two seconds, all at center forward.",
    draw: () => [
      p("They're all right-handed in here. Lefties, you've been translating your whole life.", "guide-lead"),
      twoSeconds({ who: "forward" }),
      from(["forward", "shots", "book"]),
    ],
  },
  {
    id: "train",
    title: "Train for it",
    line: "In the water, at home, and in our plays",
    words: FORWARD_TRAIN,
    draw: () => [
      p("The best leg drill is holding your position while somebody leans on you.", "guide-lead"),
      panel(big("In the water, with others"), list(FORWARD_TRAIN), says("forward", ", part 1")),
      training(),
      from(["forward"], "The shots at the end of the first list are Tsunami's own."),
    ],
  },
];

/** What both guides link to: swimming, home exercises, plays and the checklist. */
const training = () => [
  panel(
    big("In the water, on your own"),
    p("Bay to Breakers has sprints, hip turns, and eggbeater with your hands up. Swim it at practice or by yourself."),
    h("a", { class: "btn", href: "#sets/swim-circuit", text: "Open Bay to Breakers" }),
  ),
  panel(
    big("At home"),
    p("The inside of your thighs squeezes every eggbeater kick. Rows balance all that pushing."),
    drawing("adductor"),
    p("Eggs Benefit is the class for your eggbeater."),
    series(["eggs"]),
  ),
  panel(
    big("In our plays"),
    p("M Zone, 2/4 Drop and Driving Through a Stuck Set are all about center forward. Take the quiz as 6, then as X6."),
    h("a", { class: "btn", href: "#plays", text: "Open Plays" }),
  ),
];

/* ---------- center defender ---------- */
const EARLY = [
  "Find them in your half, and stay in their way the whole way down.",
  "Think about the ball side before you get there. It's easier to keep than to win back.",
  "Use your body and where you are. Holding them out here is a kickout that stops nothing.",
];
const BODY = [
  "Keep your hips up and away from them. A strong center forward wants all of you to lean on.",
  "Push with your legs. If your arms are doing the work, you're about to be kicked out.",
  "Match their height. If they're low, be low. On top of them, you look like the one fouling.",
  "Keep moving a little, in control, so they never get a still target to seal.",
];
const FRONTING = [
  "Get into the lane between the ball and them. If you're there early, nobody can pass to them.",
  "Keep your head turning: the ball, then them, then the ball.",
  "Don't jump for a pass unless you're sure. Miss, and they roll you.",
  "Your team has to press the ball. If the passer has time, nobody can front.",
  "They'll push you out. At 4 or 5 meters you've won: get behind, and call your team back into a zone.",
];
const BEHIND = [
  "Push them toward the teammate in front, and keep them as far out as you can.",
  "Get one arm up toward the far corner. Ask your goalie which side they want.",
  "Get a touch on the ball when it comes in. Even a small one gives your help time to arrive.",
  "Watch your other hand, the one that isn't reaching. Keep it open. Pushing down on a shoulder is always seen.",
  "Never get kicked out in a zone. You have help, so there's nothing to save.",
];
const COUNT = [
  ["None", "Front, press, and make it hard."],
  ["One, early", "Go to a zone a little sooner than you want to."],
  ["Two, before the fourth quarter", "Zone. Your team needs you at the end."],
  ["Three", "You're out for the rest of the game. Go and be loud on the bench."],
];
const LAST = [
  "Before they turn, a kickout can be worth it. Six against five is better than a sure goal.",
  "After they turn, it's too late. From behind, inside 6 meters, a foul gives them a penalty shot.",
  "So once they face the goal, go for the ball or their hand, and nothing else.",
];
const SWIM = [
  "Every time the ball turns over, go. The first three or four strokes decide it.",
  "Get in front and stay in their way, legally. They hate swimming, and they'll be slower to set up.",
  "When you get there, post up or drive. Make them defend. Most of them would rather not.",
  "It counts double late in a game, when their legs are gone and yours are better.",
];
const CALM = [
  "Sometimes they'll beat you. Expect it, and get ready for the next play.",
  "Stay calm. Thrashing around makes the referee look at you.",
  "Don't argue with the referee. It won't change the call.",
  "Some referees call everything, and some let you wrestle. Find out in the first quarter, and play that game.",
  "Learn what they like: which way they turn, their favorite shot, their bad side.",
];
const DEFENDER_TRAIN = [
  "Three of you, two together and one 8 meters away. Push for the 2 meter line for 12 to 15 seconds, then sprint to the third player and guard them. Do five each. Whoever waits keeps both hands up.",
  "For 30 seconds, push at their hips and jump from side to side, with no ball. Stay balanced. A possession is about that long.",
  "Then add a passer, and try to get a touch on everything that comes in.",
];

/** @type {Chapter[]} */
const DEFENDER = [
  {
    id: "early",
    title: "Start before they set up",
    line: "Why to get in their way while they swim in",
    words: EARLY,
    draw: () => [
      p("It's much harder to move them once they're set up at 2 meters.", "guide-lead"),
      panel(above("ball-side"), list(EARLY), says("defender", ", parts 1 and 3"), rule("22.9")),
      from(["defender", "rules"], PDC),
    ],
  },
  {
    id: "body",
    title: "Hips up, hands light",
    line: "How to push with your legs and avoid a kickout",
    words: BODY,
    draw: () => [
      p("Try to push them out to 4 meters without getting called for it.", "guide-lead"),
      panel(
        list(BODY),
        wrong(
          "Holding on with both hands. That's a kickout anywhere in the pool, even when they're nowhere near the ball.",
        ),
        says("defender", ", part 1"),
        rule("22.10"),
      ),
      from(["defender", "rules"]),
    ],
  },
  {
    id: "front",
    title: "Get in front",
    line: "When your team is pressing, and when to stop",
    words: FRONTING,
    draw: () => [
      p("In front of them, the ball has to get past you first.", "guide-lead"),
      panel(above("front"), list(FRONTING), says("defender", ", part 1")),
      from(["defender"]),
    ],
  },
  {
    id: "behind",
    title: "Play behind",
    line: "When you have help in front",
    words: BEHIND,
    draw: () => [
      p("Your teammate takes the front, and you guard from behind.", "guide-lead"),
      panel(above("drop"), list(BEHIND), says("defender", ", part 1")),
      from(["defender"], "Asking your goalie which side they want is how Tsunami plays it."),
    ],
  },
  {
    id: "which-side",
    title: "Which side to give away",
    line: "You can't take both corners, so choose",
    words: [
      "On their right shoulder, a right-hander has the sweep. On their left shoulder, they have the backhand.",
      "Off to one side of the goal, stay on the middle side.",
    ],
    draw: () => [
      p("Where you put your body decides which shot they can take. Leave them the one they're worse at.", "guide-lead"),
      panel(
        big("On a right-hander"),
        h(
          "div",
          { class: "guide-two" },
          h(
            "div",
            {},
            above("left"),
            h("p", {}, h("b", { text: "On their left shoulder: " }), "they have the backhand."),
          ),
          h(
            "div",
            {},
            above("right"),
            h("p", {}, h("b", { text: "On their right shoulder: " }), "they have the sweep."),
          ),
        ),
        p("Against most people, give up the backhand: stay on their left shoulder. For a lefty, it's the right one."),
        says("book", ", page 73"),
        says("shots"),
      ),
      panel(
        big("When they set up by a post"),
        h(
          "div",
          { class: "guide-two" },
          h("div", {}, above("pinned"), h("p", {}, h("b", { text: "Stuck outside: " }), "they have the whole goal.")),
          h(
            "div",
            {},
            above("short-side"),
            h("p", {}, h("b", { text: "On the middle side: " }), "they have the near post."),
          ),
        ),
        says("defender", ", part 2"),
      ),
      from(["defender", "book", "shots"]),
    ],
  },
  {
    id: "kickouts",
    title: "Spend your kickouts well",
    line: "You get three in a game, so here's when to use one",
    words: [COUNT, LAST],
    draw: () => [
      p("After your third one, you're out for the rest of the game.", "guide-lead"),
      panel(
        big("How many you have"),
        h("dl", { class: "np-dl" }, COUNT.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })])),
        says("defender", ", parts 2 and 3"),
      ),
      panel(
        big("To stop a goal"),
        list(LAST),
        says("defender", ", part 2"),
        rule("23.9"),
      ),
      from(
        ["defender", "rules"],
        "Terry Schroeder wrote in 2011 that a kickout is worth it to stop any goal from center forward. The rule about fouls from behind is stricter now, so we split it into before and after they turn.",
      ),
    ],
  },
  {
    id: "swim",
    title: "Make them swim",
    line: "Swim hard every time the ball turns over",
    words: SWIM,
    draw: () => [
      p("They may be stronger than you, but you can nearly always outswim them.", "guide-lead"),
      panel(list(SWIM), says("defender", ", parts 2 and 3")),
      from(["defender"]),
    ],
  },
  {
    id: "calm",
    title: "Stay calm",
    line: "How to move on after a goal or a bad call",
    words: CALM,
    draw: () => [
      p("Everyone who guards center forward gets beaten sometimes.", "guide-lead"),
      panel(list(CALM), says("defender", ", parts 2 and 3")),
      from(["defender"]),
    ],
  },
  {
    id: "your-turn",
    title: "Your turn",
    line: "Ten plays against the clock",
    words: "Ten plays from Two seconds, all at center defender.",
    draw: () => [
      p("You're X6 in all ten.", "guide-lead"),
      twoSeconds({ who: "defender" }),
      from(["defender", "rules"]),
    ],
  },
  {
    id: "train",
    title: "Train for it",
    line: "In the water, at home, and in our plays",
    words: DEFENDER_TRAIN,
    draw: () => [
      p("Ask a center forward to practice with you. It helps them too.", "guide-lead"),
      panel(big("In the water, with others"), list(DEFENDER_TRAIN), says("defender", ", part 1")),
      training(),
      from(["defender"], "The last drill in the first list is Tsunami's own."),
    ],
  },
];

const forwardCover = () => [
  h("h2", { class: "page-title", text: "Center forward guide" }),
  p("For people who already play it and want to be harder to guard.", "guide-lead"),
  centerShot("sweep"),
  p("Also called set, or hole set. It's 6 on our plays.", "muted"),
];
const defenderCover = () => [
  h("h2", { class: "page-title", text: "Center defender guide" }),
  p("For people who already guard center forward and want to get better at it.", "guide-lead"),
  centerShot("backhand"),
  p("Also called hole D. It's X6 on our plays. In this picture you're the one in blue.", "muted"),
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, page?: string }} options */
export const view = ({ open, mark, page = location.hash.slice(1).split("/")[0] }) =>
  page === "center-defender"
    ? guide({
      id: page,
      after: yourPosition(page),
      name: "Center defender guide",
      cover: defenderCover,
      chapters: DEFENDER,
      open,
      mark,
      more: [{ title: "Center forward guide", line: "Know what they're trying to do", href: "#center-forward" }],
    })
    : guide({
      id: "center-forward",
      after: yourPosition("center-forward"),
      name: "Center forward guide",
      cover: forwardCover,
      chapters: FORWARD,
      open,
      mark,
      more: [{ title: "Center defender guide", line: "Know what they're trying to stop", href: "#center-defender" }],
    });
