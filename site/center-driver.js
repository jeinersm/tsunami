// @ts-check
// The chapter of the center forward guide for people who have mostly driven, and are learning to play center forward.
import { FIELD, SAYS } from "./field-sources.js?v=__BUILD__";
import { big, list, p } from "./guide-parts.js?v=__BUILD__";
import { only, pool, usual } from "./pool-above.js?v=__BUILD__";
import { cite, whereFrom } from "./sources.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const panel = (...kids) => h("section", { class: "panel" }, ...kids);
const says = (/** @type {string} */ id, more = "") => cite(SAYS[id] + more, FIELD[id].link);
const wrong = (/** @type {string} */ text) => h("p", {}, h("b", { text: "What goes wrong: " }), text);
const numbered = (/** @type {string[]} */ steps) =>
  h("ol", { class: "set-steps" }, steps.map((text) => h("li", { text })));

const SWIM_IN = [
  "Stop at 5 or 6 meters and wait for the ball to get to your team's end. Leave the space in front of the goal empty.",
  "See which side the ball is on, and drive to that side. You can start from any position, even the wing farthest from the ball.",
  "If your defender is already on the ball side, go hard the other way first. If they follow, stop and cross back.",
  "Once your head and shoulders are past them, slide in front, stop, and bring your legs under you with them on your back.",
  "The passer draws a foul and passes right away, before the other defenders can drop.",
];
const POST_UP = [
  "On a counterattack, keep looking for the ball as you swim. Start your move at about 4 or 5 meters.",
  "Go when a teammate is ready to pass to you. Swim ahead of your defender, then cut across so they end up behind you.",
  "If your center forward is already there, wait until they've moved over to one post. Then take the other one.",
  "Stay between the posts, 2 to 4 meters from the goal. Farther out or wider, it's harder to score.",
  "If you throw right, it's easier when the ball is on the right side of the pool.",
  "If the pass doesn't come, swim out to the wing away from the ball, so the next person can drive in.",
];
const HABITS = [
  [
    "You swim to wherever the ball goes",
    "Pick one side and hold it, and let your team bring the ball around to you. Following it tires you out, and it helps a quick defender stay in front.",
  ],
  [
    "You swim out to meet the pass",
    "Hold your position first, then go for the ball. While the pass is coming, your legs have to work hardest.",
  ],
  [
    "You shoot as soon as you have it",
    "Check how close the help is. Keep the ball first, work for the kickout second, and shoot when you're open.",
  ],
  [
    "You win with one burst",
    "Your defender will get back to you. Learn the split eggbeater in the first chapter, so you can hold them there.",
  ],
];
const STRONGER = [
  "Swim the strong defender in to the goal first, then out to a wing. Now they can't easily switch onto whoever comes in next.",
  "From the wing, keep driving and posting up. Big defenders would rather stay in one place.",
  "Ask for a pick on your way in. If the defenders switch, you may get a smaller one.",
];
const TRAIN = [
  "One against one from 6 meters. Beat your defender to the front of the goal, then stop with them on your back before you take the ball.",
  "Same again, but the defender changes sides each time and doesn't tell you. Read which side is open before you go.",
  "Take as many shots as you can with a defender on your back. Feel where they are, and choose the shot from where the pass lands.",
];

/** @type {import("./guide-parts.js").Chapter} */
export const DRIVER = {
  id: "driver",
  title: "If you usually drive",
  line: "How to use your speed here, and which habits to change",
  words: [SWIM_IN, POST_UP, HABITS, STRONGER, TRAIN],
  draw: () => [
    p("You can swim into position before a stronger defender is ready for you.", "guide-lead"),
    panel(
      big("Drive into position"),
      pool(
        "From above: 5 drives from the right wing to the front of the goal, on the side where 2 has the ball.",
        only("G", "2", "X2", "5", "X5"),
        [usual[2][0] + 22, usual[2][1] - 24],
        [[[usual[5], [570, 215], [322, 168]], "5"]],
      ),
      numbered(SWIM_IN),
      wrong("Getting there early and waiting. The defender has time to set up in front of you."),
      says("driveIn"),
      says("drives"),
    ),
    panel(
      big("Post up"),
      p("Posting up is stopping in front of the goal for a moment, with your defender behind you, to get one pass."),
      list(POST_UP),
      says("postUp"),
      says("drives"),
    ),
    panel(
      big("Habits to change"),
      h("dl", { class: "np-dl" }, HABITS.flatMap(([a, b]) => [h("dt", { text: a }), h("dd", { text: b })])),
      says("twoMeters"),
      says("forward", ", part 3"),
    ),
    panel(
      big("When your defender is much stronger"),
      list(STRONGER),
      says("forward", ", part 3"),
      says("driveIn"),
    ),
    panel(big("Practice it"), list(TRAIN), says("drives"), says("twoMeters")),
    whereFrom(
      ["driveIn", "postUp", "twoMeters", "drives", "forward"].map((id) => FIELD[id]),
      "The four habits are Tsunami's own list. What to do about each one comes from these, except the last.",
    ),
  ],
};
