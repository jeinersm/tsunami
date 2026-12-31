// @ts-check
// Body care (#body-care): a swimmer to tap for each part of the body, what to do before, during and after practice with
// timers, and coming back after time away. General advice only. The "See a doctor" lines have no jokes in them.
import { big, choose, drawing, follow, guide, list, p, styled } from "./guide-parts.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

const panel = (...kids) => h("section", { class: "panel" }, ...kids);

/** @type {Record<string, { at: number[], name: string, says: string, why: string, before: string, after: string,
 *   art?: string, see: string, now?: string }>} */
const PARTS = {
  shoulders: {
    at: [262, 172],
    name: "Shoulders",
    says: "I carry this team.",
    why: "You swim with them and throw with them, so they get sore more than anything else in water polo.",
    before: "Do arm circles and easy passes before anyone shoots hard.",
    after: "Do two gentle stretches while you're still warm. Skip the last hard shots when your shoulder is tired.",
    art: "rotation",
    see: "Pain that wakes you at night, an arm that feels weak or numb, or a shoulder that slipped out of place.",
  },
  head: {
    at: [350, 66],
    name: "Head",
    says: "Look after this one.",
    why: "Elbows, balls and other heads all end up in the same place.",
    before: "Tie your cap so the ear guards stay over your ears. A mouthguard helps protect your teeth.",
    after:
      "If you hit your head and feel off, get out and tell whoever is leading practice. Stay out of the water for " +
      "the rest of the day, and see a doctor before you play again.",
    see: "Any headache, dizziness, foggy thinking or trouble with light after a hit.",
    now:
      "Call 911 for passing out, vomiting more than once, a seizure, a headache that keeps getting worse, confusion, " +
      "weakness, slurred speech, or someone who is hard to wake.",
  },
  ears: {
    at: [408, 112],
    name: "Ears",
    says: "What?",
    why: "Water that stays in your ear can start an infection called swimmer's ear.",
    before: "Pull your cap on so the guards sit flat over your ears.",
    after:
      "Tilt your head each way to let the water out, then dry your ears with a towel. Don't put cotton swabs in them.",
    see:
      "Pain when you tug on your ear, itching inside it, fluid coming out, or a hit that leaves you with ringing or " +
      "muffled hearing.",
  },
  fingers: {
    at: [510, 66],
    name: "Fingers",
    says: "Short nails, please. Some of us came prepared.",
    why: "They get jammed blocking shots and grabbed in a crowd.",
    before: "Take off your rings. Trim your nails, for your sake and everyone else's.",
    after: "Put ice on a jammed finger. For a mild one, taping it to the finger next to it can help.",
    art: "ballFingers",
    see:
      "A finger that looks crooked, that you can't bend or straighten, or that's still swollen after two days. Don't " +
      "try to straighten it yourself.",
  },
  back: {
    at: [350, 218],
    name: "Back and neck",
    says: "Head up, they said. For an hour, they said.",
    why: "Swimming with your head up bends your neck and lower back the whole time.",
    before: "Turn your upper body slowly each way a few times.",
    after: "Finish with an easy length on your back, looking at the ceiling. You've earned the ceiling.",
    art: "openBook",
    see: "Pain that runs down your arm or leg, or any numbness or weakness. Go to an emergency room if you also lose " +
      "control of your bladder or bowels.",
  },
  hips: {
    at: [322, 290],
    name: "Hips and groin",
    says: "We don't lie, but we do complain.",
    why: "Eggbeater asks a lot of the inside of your thighs.",
    before: "Do a minute of slow, wide eggbeater before you go hard.",
    after: "Kneel wide on a towel and rock back slowly for a minute.",
    art: "rockBack",
    see: "Groin pain that's still there after a week or two of taking it easy, or a bulge near your groin.",
  },
  knees: {
    at: [225, 338],
    name: "Knees",
    says: "We'd like a word about all the circles.",
    why: "They turn in circles for an hour. New players often feel it on the inside of the knee.",
    before: "Build up your eggbeater a little each week, and stop a set early when your knees ache.",
    after: "Finish with easy flutter kick instead of more eggbeater.",
    art: "seatedEgg",
    see: "Swelling, a pop when it happened, or a knee that locks, gives way or won't take your weight.",
  },
};

/** The swimmer, and the part picked below it. @param {string} first */
function swimmer(first) {
  let part = Object.hasOwn(PARTS, first) ? first : "shoulders";
  const host = h("section", { class: "panel", id: "body-parts" });
  function draw(focus = false) {
    const x = PARTS[part], skin = "#b7a4e3", limb = "#8f79c9", cap = "#1d8a8a";
    const pick = (key) => {
      part = key;
      draw(true);
    };
    fill(
      host,
      // The dots are a shortcut: the buttons under the picture do the same for a keyboard or a screen reader.
      svg(
        "svg",
        {
          viewBox: "0 0 700 420",
          class: "guide-scene",
          role: "img",
          "aria-label": "A swimmer waving, with a dot on each part",
        },
        svg("rect", { width: 700, height: 420, fill: "#d9eef0" }),
        svg("path", { d: "M0 190q35-14 70 0t70 0 70 0 70 0 70 0 70 0 70 0 70 0 70 0 70 0V420H0Z", fill: "#7cc3c9" }),
        svg("circle", { cx: 520, cy: 26, r: 34, fill: "#f3cf4b", stroke: "#c99a1c", "stroke-width": 4 }),
        svg(
          "g",
          { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" },
          svg("path", { d: "M318 285L225 338L262 398M382 285L475 338L438 398", stroke: limb, "stroke-width": 42 }),
          svg("path", { d: "M275 175L190 230L120 205M425 175L480 130L510 72", stroke: skin, "stroke-width": 36 }),
        ),
        svg("path", { d: "M262 165q88-38 176 0q-14 70-34 130H296q-20-60-34-130z", fill: skin }),
        svg("path", { d: "M296 270H404L398 312H362L350 296L338 312H302Z", fill: "#1d1d1b" }),
        svg("path", { d: "M297 275H403", stroke: "#f5a9b8", "stroke-width": 7 }),
        svg("circle", { cx: 350, cy: 100, r: 52, fill: skin }),
        svg("path", { d: "M296 98a54 54 0 0 1 108 0q-54-22-108 0z", fill: cap }),
        svg("circle", { cx: 297, cy: 106, r: 13, fill: cap }),
        svg("circle", { cx: 403, cy: 106, r: 13, fill: cap }),
        svg("path", {
          d: "M332 104v7M368 104v7M336 126q14 13 28 0",
          stroke: "#161616",
          "stroke-width": 6,
          "stroke-linecap": "round",
          fill: "none",
        }),
        Object.entries(PARTS).map(([key, { at: [cx, cy] }]) => {
          const on = key === part;
          const dot = svg(
            "g",
            { class: "guide-spot" }, // placed by cx and cy: with motion off, anything pressed loses its transform
            svg("circle", { cx, cy, r: 40, fill: "#ffffff", "fill-opacity": 0.001 }),
            svg("circle", {
              cx,
              cy,
              r: on ? 19 : 13,
              fill: on ? "#c9362c" : "#ffffff",
              stroke: "#c9362c",
              "stroke-width": 5,
            }),
          );
          dot.addEventListener("click", () => pick(key));
          return dot;
        }),
      ),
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
      x.art ? drawing(x.art) : null,
      h("div", { class: "msg warn" }, h("b", { text: "See a doctor" }), x.see),
      x.now ? h("div", { class: "msg err" }, h("b", { text: "Get help right away" }), x.now) : null,
    );
    if (focus) /** @type {HTMLElement} */ (host.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return host;
}

const SHOULDERS = [
  { title: "Arm circles forward", say: "Start small and let them grow.", seconds: 30 },
  { title: "Arm circles backward", say: "The same, the other way. Mind your neighbor.", seconds: 30 },
  { title: "Wall slides", say: "Slide your arms up the wall and back down, slowly.", seconds: 60, art: "wallSlide" },
  {
    title: "Shoulder blade push-ups",
    say: "Arms straight. Only your shoulder blades move.",
    seconds: 60,
    art: "plusPushUp",
  },
  {
    title: "Shoulder rotation",
    say: "Elbow at your side. Switch arms halfway. No band is fine.",
    seconds: 60,
    art: "rotation",
  },
  { title: "Easy throws", say: "Throw in the air with no ball, or pass gently with a partner.", seconds: 60 },
];
const STRETCH = [
  {
    title: "Across your chest, right arm",
    say: "Pull it gently toward you with the other arm.",
    seconds: 60,
    art: "crossBody",
  },
  { title: "Across your chest, left arm", say: "The same on the other side.", seconds: 60, art: "crossBody" },
  {
    title: "Doorway or lane post",
    say: "Rest your forearm on it and turn away until your chest stretches.",
    seconds: 60,
    art: "doorway",
  },
  {
    title: "Front of the hip, right",
    say: "Kneel on your towel and shift forward. Your knees will thank you for the towel.",
    seconds: 60,
    art: "hipFlexor",
  },
  { title: "Front of the hip, left", say: "The same on the other side.", seconds: 60, art: "hipFlexor" },
  { title: "Inner thighs", say: "Knees wide, then rock back slowly.", seconds: 60, art: "rockBack" },
  { title: "Child's pose", say: "Reach long, and let your back go.", seconds: 60, art: "child" },
  { title: "Breathe", say: "Lie down or sit. Breathe in slowly, and out for longer.", seconds: 60 },
];
const timed = (steps) => steps.map((s) => ({ ...s, show: s.art ? () => drawing(s.art) : undefined }));

const DAY = {
  before: [
    "Eat something about two hours before. Bring a snack if you're coming from work.",
    "Fill a water bottle. You sweat in the pool and don't notice.",
    "Do five minutes of shoulder warm-up on the deck. The timer below runs it.",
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
    "Stretch for eight minutes while you're warm. The timer below runs it.",
    "Rinse off, and dry your ears.",
    "Eat dinner, with teammates if you can. We're counting that as recovery.",
  ],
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
      panel(list(DAY[when])),
      when === "before"
        ? follow({
          name: "Shoulder warm-up",
          start: "Start the shoulder warm-up",
          done: "Your shoulders are ready. Go and be a menace.",
          steps: timed(SHOULDERS),
        })
        : when === "after"
        ? follow({
          name: "Stretch after practice",
          start: "Start the 8-minute stretch",
          done: "That's it. Dinner?",
          steps: timed(STRETCH),
        })
        : null,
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
    "Wet your hair and put in some conditioner before you get in, so it soaks up less pool water. Shampoo soon after. " +
    "Bleached hair can turn a little green, which is only a problem if green isn't your color.",
  ],
  [
    "Skin",
    "Rinse, then moisturize",
    "Shower with soap right after practice, and use lotion while your skin is still damp. See a doctor for a rash that " +
    "doesn't clear up in a few days.",
  ],
  [
    "Sun",
    "For outdoor pools",
    "Put on water-resistant sunscreen, SPF 30 or higher, 15 minutes before you go out. Put on more every two hours, and " +
    "after you swim. Ask a friend to do your back. That's how some of us met.",
  ],
  [
    "Eyes",
    "Take your contact lenses out",
    "The CDC says to take contact lenses out before you swim, because water can carry a germ that causes a serious eye " +
    "infection. Prescription goggles work for warm-up, and your eye doctor can tell you what's safe for scrimmages. " +
    "See a doctor the same day for eye pain, or if you can't see clearly after a hit.",
  ],
  [
    "Teeth",
    "A mouthguard is worth it",
    "One from a drugstore that you shape in hot water is fine to start with. If a tooth gets knocked out, keep it in milk " +
    "and see a dentist right away.",
  ],
  [
    "Tape, piercings and jewelry",
    "Take out what can catch",
    "Take jewelry out before you play. Keep new piercings and tattoos out of the pool until they've healed.",
  ],
];
const BACK = [
  ["After time away", [
    "Start with the easier side of the pool and add a little each week.",
    "Rest when you need to, and tell whoever is leading practice that you're easing back in.",
    "Expect your legs to go first. They always make a scene.",
  ]],
  ["After being sick", [
    "Wait until your fever has been gone for a full day without medicine.",
    "Stay out of the pool while you have diarrhea, so nobody else gets it.",
    "Keep the first practice easy, even if you feel great.",
  ]],
  ["After an injury", [
    "Ask your doctor or physical therapist when you can swim, throw and scrimmage. They may be three different dates.",
    "Go in that order: swim without pain, then throw, then scrimmage.",
    "After a head injury, wait until a doctor says you can play.",
    "You can still come. Keep score, run the clock, and heckle within reason.",
  ]],
];

/** @type {import("./guide-parts.js").Chapter[]} */
const CHAPTERS = [
  {
    id: "day",
    title: "Practice day",
    line: "Before, during and after, with timers",
    words: [DAY, SHOULDERS, STRETCH],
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
        LOOKS.map(([name, line, text], i) =>
          h(
            "details",
            { class: "fold", open: !i },
            h("summary", {}, h("span", {}, name, h("small", { text: line }))),
            h("div", { class: "fold-body" }, p(text)),
          )
        ),
      ),
    ],
  },
  {
    id: "back",
    title: "Coming back",
    line: "After time away, being sick, or an injury",
    words: BACK,
    draw: () => [
      p("We kept your spot warm. Take your time getting back to it.", "guide-lead"),
      BACK.map(([title, items]) => panel(big(title), list(items))),
    ],
  },
];

function cover(open) {
  return [
    h("h2", { class: "page-title", text: "Body care" }),
    p("Tap a part of the body to see how to look after it.", "guide-lead"),
    swimmer(open),
  ];
}
const after = () => [
  h(
    "a",
    { class: "play-link", href: "#at-home" },
    h("b", { text: "For trans and nonbinary players" }),
    h("small", { text: "Binding, tucking, hormones and surgery. It's near the end of Train at home." }),
  ),
  p("This is general advice. It isn't medical advice, and your own doctor knows more about you.", "muted"),
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark }} options */
export function view({ open, mark = () => null }) {
  const page = guide({
    id: "body-care",
    name: "Body care",
    cover: () => [...cover(open), mark("set:body-care-parts", "Body care: parts of the body", PARTS)],
    chapters: CHAPTERS,
    open,
    mark,
  });
  if (!CHAPTERS.some((c) => c.id === open)) add(page, after());
  return page;
}
