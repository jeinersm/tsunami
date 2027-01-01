// @ts-check
// Body care (#body-care): a swimmer to tap for each part of the body, what to do before, during and after practice, and
// coming back after time away. Coming back from an injury, how much to throw and the shoulder check are in body-comeback.js,
// with the studies behind all of it. Anything to do on land, such as a stretch, opens in Train at home, which has the timers.
// General advice only. The "See a doctor" lines have no jokes in them.
import { COMEBACK, from, study } from "./body-comeback.js?v=__BUILD__";
import { big, choose, drawing, guide, list, p, series, styled } from "./guide-parts.js?v=__BUILD__";
import { bodySwimmer } from "./guide-people.js?v=__BUILD__";
import { fromLines } from "./guide-sources.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { whereFrom } from "./sources.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

const panel = (...kids) => h("section", { class: "panel" }, ...kids);

/** more is the series in Train at home for that part, source is where the
 * advice comes from, and nowFrom is where the emergency advice comes from.
 * @type {Record<string, { name: string, says: string, why: string, before: string, after: string,
 *   art?: string, more?: string[], see: string, now?: string, source: () => HTMLElement | HTMLElement[],
 *   nowFrom?: () => HTMLElement | HTMLElement[] }>} */
const PARTS = {
  shoulders: {
    name: "Shoulders",
    says: "I carry this team.",
    why: "You swim with them and throw with them, so nothing else in water polo wears out as often.",
    before: "Do arm circles and easy passes before anyone shoots hard.",
    after: "Do two gentle stretches while you're still warm. Skip the last hard shots when your shoulder is tired.",
    art: "rotation",
    source: () => study("injuries", "on water polo"),
    nowFrom: () => study("nhsShoulder", "on a dislocated shoulder"),
    more: ["season", "cold"],
    see:
      "Pain that wakes you at night, an arm that feels weak or numb, or a shoulder that slipped out and went back in.",
    now:
      "If your shoulder is still out of place, have someone take you to an emergency room. Keep the arm still, put ice on it, and " +
      "don't let anyone push it back in.",
  },
  head: {
    name: "Head",
    says: "Look after this one.",
    why:
      "Elbows, balls and other heads all end up in the same place. In a survey of USA Water Polo members, about one in three " +
      "said they'd had a concussion, and so did almost half of the goalies.",
    before: "Tie your cap so the ear guards stay over your ears. A mouthguard helps protect your teeth.",
    after:
      "If you hit your head and feel off, get out and tell whoever is leading practice. Stay out of the water for " +
      "the rest of the day, and see a doctor before you play again. Britain's health service, the NHS, says no contact sports for at least three weeks.",
    source: () => [
      study("injuries", "on water polo"),
      study("concussion", "on concussion"),
      study("nhsHead", "on head injuries"),
    ],
    nowFrom: () => study("headSigns", "on when to call 911"),
    see: "Any headache, dizziness, foggy thinking or trouble with light after a hit.",
    now:
      "Call 911 for passing out, vomiting more than once, a seizure, a headache that keeps getting worse, confusion, weakness, " +
      "numbness, slurred speech, double vision, one pupil bigger than the other, or someone who is hard to wake.",
  },
  ears: {
    name: "Ears",
    says: "What?",
    why: "Water that stays in your ear can start an infection called swimmer's ear.",
    before: "Pull your cap on so the guards sit flat over your ears.",
    after:
      "Tilt your head each way and tug gently on your earlobe to let the water out, then dry your ears with a towel. Don't put " +
      "cotton swabs in them.",
    source: () => study("ears", "on swimmer's ear"),
    see:
      "Pain when you tug on your ear, itching inside it, fluid coming out, or a hit that leaves you with ringing or " +
      "muffled hearing.",
  },
  fingers: {
    name: "Fingers",
    says: "Short nails, please. Some of us came prepared.",
    why: "They get jammed blocking shots and grabbed in a crowd.",
    before: "Take off your rings. Trim your nails, for your sake and everyone else's.",
    after:
      "Wrap some ice in a towel and hold it on a jammed finger for 15 to 20 minutes. Taping it to the finger next to it can help.",
    art: "ballFingers",
    source: () => study("aspetar", "on water polo injuries"),
    nowFrom: () => study("nhsFinger", "on broken fingers"),
    see:
      "A finger that's swollen and bruised, or that you can't bend or straighten. It's hard to tell a jam from a break without an " +
      "X-ray.",
    now:
      "Go to an emergency room if a finger points the wrong way, looks blue, feels numb or has a cut where you can see bone. Don't " +
      "try to straighten it yourself.",
  },
  elbows: {
    name: "Elbows",
    says: "I only bend the one way.",
    why:
      "A hard shot can push a straight elbow backward, which happens to goalies most. Throwing a lot can also make the inside " +
      "of it sore.",
    before:
      "Build up from easy passes to hard shots. In goal, block with your arms in front of you, and move your whole body toward " +
      "the ball.",
    after:
      "Stop throwing for the night when your elbow aches. If you've hurt it before, ask a physical therapist about tape.",
    art: "wrists",
    source: () => study("aspetar", "on water polo injuries"),
    see:
      "Pain on the inside of your elbow when you throw, tingling in your ring finger and little finger, or an elbow you can't " +
      "bend or straighten all the way.",
    now:
      "Go to an emergency room if your elbow looks out of place, or your hand is numb, cold or pale after a hit. Keep the arm " +
      "still on the way.",
  },
  back: {
    name: "Back and neck",
    says: "Head up, they said. For an hour, they said.",
    why: "Swimming with your head up bends your neck and lower back the whole time.",
    before: "Turn your upper body slowly each way a few times.",
    after: "Finish with an easy length on your back, looking at the ceiling. You've earned the ceiling.",
    art: "openBook",
    source: () => study("injuries", "on water polo"),
    nowFrom: () => [study("neck", "on neck injuries in the pool"), study("nhsBack", "on back pain")],
    more: ["cannon"],
    see: "Pain that runs down your arm or leg, or any numbness or weakness, even with no hit.",
    now:
      "After a hit to the head, neck or back, call 911 for neck pain, bad back pain, numbness, weakness or trouble moving. Tell " +
      "the lifeguard. Hold their head and neck still with their face out of the water, and don't lift them out yourself. " +
      "Also go to an emergency room if your back hurts and you lose control of your bladder or bowels, or go numb between your legs " +
      "or in both legs.",
  },
  hips: {
    name: "Hips and groin",
    says: "We don't lie, but we do complain.",
    why:
      "Eggbeater asks a lot of the inside of your thighs. In a study of 153 players, a third had sore hips or groins at the time.",
    before: "Do a minute of slow, wide eggbeater before you go hard.",
    after: "Kneel wide on a towel and rock back slowly for a minute.",
    art: "rockBack",
    source: () => study("hips"),
    more: ["hips"],
    see: "Groin pain that's still there after a week or two of taking it easy, or a bulge near your groin.",
  },
  knees: {
    name: "Knees",
    says: "We'd like a word about all the circles.",
    why: "They turn in circles for an hour. New players often feel it on the inside of the knee.",
    before: "Build up your eggbeater a little each week, and stop a set early when your knees ache.",
    after: "Finish with easy flutter kick instead of more eggbeater.",
    art: "seatedEgg",
    source: () => study("aspetar", "on water polo injuries"),
    more: ["spin"],
    see: "Swelling, a pop when it happened, or a knee that locks, gives way or won't take your weight.",
  },
};

/** The swimmer, and the part picked below it. @param {string} first */
function swimmer(first) {
  let part = Object.hasOwn(PARTS, first) ? first : "shoulders";
  const words = h("div", { class: "guide-page" }), keys = Object.keys(PARTS);
  // The dots are a shortcut: the buttons under the picture do the same for a keyboard or a screen reader.
  const dots = keys.map((key) => {
    const dot = svg(
      "g",
      { class: "guide-spot" }, // placed by cx and cy: with motion off, anything pressed loses its transform
      svg("circle", { r: 12, fill: "#ffffff", "fill-opacity": 0.001 }),
      svg("circle", { fill: "#ffffff", stroke: "#c9362c", "stroke-width": 1.6 }),
    );
    dot.addEventListener("click", () => pick(key));
    return dot;
  });
  const person = bodySwimmer(part, (places) => {
    keys.forEach((key, i) => {
      const at = places[key], on = key === part;
      dots[i].setAttribute("visibility", at ? "visible" : "hidden");
      for (const circle of at ? dots[i].children : []) {
        circle.setAttribute("cx", at[0]), circle.setAttribute("cy", at[1]);
      }
      dots[i].children[1].setAttribute("r", on ? 5.6 : 3.8);
      dots[i].children[1].setAttribute("fill", on ? "#c9362c" : "#ffffff");
    });
  });
  person.over.setAttribute("role", "img");
  person.over.setAttribute("aria-label", "A swimmer showing one part of the body at a time");
  fill(person.over, dots);
  function pick(key) {
    part = key;
    person.show(key);
    draw(true);
  }
  function draw(focus = false) {
    const x = PARTS[part];
    fill(
      words,
      h(
        "div",
        { class: "choices", role: "group", "aria-label": "Part of the body" },
        Object.entries(PARTS).map(([key, { name }]) =>
          h("button", { class: "btn sm", text: name, "aria-pressed": String(key === part), onclick: () => pick(key) })
        ),
      ),
      h(
        "div",
        { class: "guide-page", role: "status" },
        big(x.name),
        h("div", { class: "guide-bubble", text: `"${x.says}"` }),
        p(x.why, "guide-lead"),
      ),
      h(
        "div",
        { class: "guide-two" },
        h("div", {}, h("b", { text: "Before you play" }), p(x.before)),
        h("div", {}, h("b", { text: "Afterward" }), p(x.after)),
      ),
      x.source(),
      x.art ? drawing(x.art) : null,
      x.more ? [h("b", { text: "In Train at home" }), series(x.more)] : null,
      x.now ? h("div", { class: "msg err" }, h("b", { text: "Get help right away" }), x.now) : null,
      x.nowFrom?.(),
      h("div", { class: "msg warn" }, h("b", { text: "See a doctor" }), x.see),
    );
    if (focus) /** @type {HTMLElement} */ (words.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return h("section", { class: "panel guide-page", id: "body-parts" }, person.root, words);
}

const DAY = {
  before: [
    "Eat something two or three hours before. Bring a snack if you're coming from work.",
    "Fill a water bottle. You sweat in the pool and don't notice.",
    "Do Bend and Snap on the pool deck. You stay on your feet the whole time.",
  ],
  during: [
    "Keep your cap tied and the ear guards on.",
    "Wear a mouthguard for scrimmages, if you have one.",
    "Drink at every break, before you're thirsty.",
    "If you get a cramp, go to the wall and stretch it slowly.",
    "Sit one out whenever you need to. The bench has good gossip.",
  ],
  after: [
    "Swim an easy length or two before you get out.",
    "Do Wring Out on the deck while you're warm, or Long and Loose once you're home.",
    "Rinse off, and dry your ears.",
    "Eat dinner, with teammates if you can. We're counting that as recovery.",
  ],
};
const DAY_FROM = {
  before: () => [study("meals", "on eating before exercise"), ...fromLines([["manual", "page 33", ""]])],
  during: () => [study("cramps"), study("teeth", "on mouthguards")],
  after: () => study("ears", "on ears"),
};
function practiceDay() {
  let when = "before";
  const host = h("div", { class: "guide-page" });
  function draw(focus = false) {
    fill(
      host,
      choose("Part of practice", [["before", "Before"], ["during", "During"], ["after", "After"]], when, (key) => {
        when = key;
        draw(true);
      }),
      panel(list(DAY[when]), DAY_FROM[when]()),
      when === "during" ? null : series(when === "before" ? ["snap"] : ["wring", "loose"]),
    );
    if (focus) /** @type {HTMLElement} */ (host.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return host;
}

const LOOKS = [
  [
    "Hair",
    "Chlorine dries it out",
    "Put in some leave-in conditioner before you get in, so less chlorine gets to your hair. Rinse right after, then use a " +
    "swimmers' shampoo and a conditioner. Blond and bleached hair can turn a little green from copper in the water, which is only a " +
    "problem if green isn't your color.",
    () => study("hair"),
  ],
  [
    "Skin",
    "Rinse, then moisturize",
    "Shower with soap right after practice, and use lotion while your skin is still damp. See a doctor for a rash that " +
    "doesn't clear up in a few days.",
    () => study("swimmers", "on skin"),
  ],
  [
    "Sun",
    "For outdoor pools",
    "Put on a water-resistant, broad-spectrum sunscreen, SPF 30 or higher, 15 minutes before you go out. Put on more every two " +
    "hours, and right after you swim. Ask a friend to do your back. That's how some of us met.",
    () => study("sun"),
  ],
  [
    "Eyes",
    "Take your contact lenses out",
    "Take contact lenses out before you swim, because water can carry a germ that causes a serious eye infection. " +
    "Prescription goggles work for warm-up, and your eye doctor can tell you what's safe for scrimmages. " +
    "See an eye doctor right away for eye pain, redness, blurry vision or trouble with light, and after a hit if you can't see " +
    "clearly.",
    () => study("lenses", "on contact lenses"),
  ],
  [
    "Teeth",
    "A mouthguard is worth it",
    "One from a drugstore that you shape in hot water is fine to start with. If an adult tooth gets knocked out, hold it by the " +
    "white part and put it back in the gap. If you can't, keep it in milk. Either way, get to a dentist right away.",
    () => [study("guards", "on mouthguards"), study("tooth", "on knocked-out teeth")],
  ],
  [
    "Tape, piercings and jewelry",
    "Take out what can catch",
    "Take jewelry out before you play. The rules say so too. Keep a new piercing or tattoo out of the pool until it's healed, " +
    "and ask whoever did it how long that takes. For a piercing, the NHS says 24 hours at the very least.",
    () => [...fromLines([["rules", "WP 5.4", ""]]), study("nhsPiercing", "on new piercings")],
  ],
];
const BACK = [
  ["After time away", [
    "Start with the easier side of the pool and add a little each week.",
    "Rest when you need to, and tell whoever is leading practice that you're easing back in.",
    "Expect your legs to go first. They always make a scene.",
  ]],
  ["After being sick", [
    "Wait until you're feeling better and your fever has been gone for a full day without medicine.",
    "Stay out of the pool until two days after diarrhea stops, so nobody else gets it. If it was crypto, a germ that lives through " +
    "chlorine, make that two weeks.",
    "If you had mono, stay out for at least three weeks from your first symptoms, and ask your doctor before you play. A hit " +
    "can damage your spleen.",
    "Keep the first practice easy, even if you feel great.",
  ]],
];

/** @type {import("./guide-parts.js").Chapter[]} */
const CHAPTERS = [
  {
    id: "day",
    title: "Practice day",
    line: "Before, during and after, with stretches to follow",
    words: DAY,
    draw: () => [practiceDay()],
  },
  {
    id: "looks",
    title: "Hair, skin, eyes and teeth",
    line: "What the pool does to them, and what helps",
    words: LOOKS,
    draw: () => [
      p("Water polo is hard on the parts people see.", "guide-lead"),
      panel(
        LOOKS.map((/** @type {any[]} */ [name, line, text, source], i) =>
          h(
            "details",
            { class: "fold", open: !i },
            h("summary", {}, h("span", {}, name, h("small", { text: line }))),
            h("div", { class: "fold-body" }, p(text), source?.()),
          )
        ),
      ),
    ],
  },
  {
    id: "back",
    title: "After time away",
    line: "Easing back in, and after being sick",
    words: BACK,
    draw: () => [
      p("We kept your spot warm. Take your time getting back to it.", "guide-lead"),
      BACK.map(([title, items]) => panel(big(title), list(items))),
      whereFrom([
        from("sick", "Waiting a full day after a fever, without medicine."),
        from("fever", "Coming back a little at a time, and mono."),
        from("nhsStomach", "Two days out of the pool after diarrhea."),
        from("crypto", "Two weeks out of the pool after crypto."),
      ], "The advice on coming back after time away is our own."),
    ],
  },
  ...COMEBACK,
];

function cover(open) {
  return [
    h("h2", { class: "page-title", text: "Body care" }),
    p("Tap a part of the body to see how to look after it.", "guide-lead"),
    swimmer(open),
  ];
}
const after = () => [
  p("This is general advice. It isn't medical advice, and your own doctor knows more about you.", "muted"),
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, act?: any }} options */
export function view({ open, mark = () => null }) {
  const page = guide({
    id: "body-care",
    name: "Body care",
    cover: () => [...cover(open), mark("set:body-care-parts", "Body care: parts of the body", PARTS)],
    chapters: CHAPTERS,
    more: [{
      title: "For trans and nonbinary players",
      line: "Binding, tucking, hormones and surgery, in Train at home",
      href: "#at-home/trans",
    }],
    open,
    mark,
  });
  if (!CHAPTERS.some((c) => c.id === open)) add(page, after());
  return page;
}
