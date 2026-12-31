// @ts-check
// Training hub (Wave 2 PR 4): single entry point for Plays, Skills, Swim sets, and New player guide.
// Loaded only when opened (#training). Accessible signed-out; deep links (#plays, #skills, #sets, #new-player) still work directly.
import { checkToday, styled, todayCard } from "./today-card.js?v=__BUILD__";
import { sectionTitle } from "./app-state.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";
export { checkToday, styled };

const CARDS = [
  {
    href: "#plays",
    title: "Plays & quizzes",
    desc: "Step-through play diagrams and position quizzes (opens after your first practice).",
  },
  {
    href: "#past-plans",
    title: "Past practice plans",
    desc: "Search what we worked on at earlier practices (opens after your first practice).",
  },
  {
    href: "#skills",
    title: "Skills checklist",
    desc: "Track Recreational Fundamentals, Intermediate, Competitive, and Goalie skills.",
  },
  {
    href: "#sets",
    title: "Swim sets & dryland",
    desc: "Pool sets, swims to do alone, workouts out of the water, drills, scrimmage rules, and a deck timer.",
  },
  {
    href: "#at-home",
    title: "Train at home",
    desc:
      "Home workouts with drawings, for bands, dumbbells or just your body: a 12-week program, classes and a ski series.",
  },
  {
    href: "#new-player",
    title: "New player guide",
    desc: "Pool lines, position numbers, common terms, and ref signals.",
  },
  {
    href: "#news",
    title: "Team news & socials",
    desc: "Club announcements and SF Tsunami links.",
  },
];

export function trainingView(events) {
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    sectionTitle("Training", "training"),
    h("p", { class: "sub", text: "Plays, skills, swim sets, home workouts, and club news." }),
    todayCard(),
    h(
      "nav",
      { class: "play-list", id: "training-hub", "aria-label": "Training" },
      [
        ...CARDS,
        events && { href: "#events", title: "Club events", desc: "Socials, trips, and fundraisers." },
      ].filter(Boolean).map((c) =>
        h("a", { class: "play-link", href: c.href }, h("b", { text: c.title }), h("small", { text: c.desc }))
      ),
    ),
    h(
      "details",
      { class: "panel" },
      h("summary", { text: "Competition fundamentals & body care" }),
      h(
        "ul",
        {},
        h(
          "li",
          {},
          h("strong", { text: "Drives, picks & V-outs (21 & 45): " }),
          "Drive between 2 and 1, or between 4 and 5, to make defenders switch. Set a pick with your hips to free a " +
            "teammate, or V-out to open a passing lane.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Set play & entry: " }),
          "At set, keep your hips up and legs wide. From the 1 or 5 wing, pass in dry or wet once set has " +
            "inside water.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "M-drop defense: " }),
          "Drop back off the perimeter shooters in an M shape to help cover the center forward. On a skip pass, " +
            "get out to the shooter with a hand up.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Counterattack: " }),
          "After a save or turnover, swim out wide to the wing so the goalie has an open outlet pass.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "6-on-5 (man-up): " }),
          "Pass around the 4–2 until the goalie has to move, then shoot. 1 and 6 can drive in toward the posts.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Body care & mechanics: " }),
          "Swim with your head up. Throw with your elbow bent 90 to 120°. Do rotator cuff exercises for your " +
            "shoulders, and add eggbeater a little at a time to protect your knees. Drink about half a liter of " +
            "water an hour, and wear a mouthguard.",
        ),
      ),
    ),
    h(
      "details",
      { class: "panel" },
      h("summary", { text: "Goalkeeper guide" }),
      h(
        "ul",
        {},
        h(
          "li",
          {},
          h("strong", { text: "Ready position & blocking: " }),
          "Keep your hips high and scull with your hands at the surface. Block strong-side shots with two hands. " +
            "Reach with one hand for the far corners.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Lob shot footwork: " }),
          "Kick back toward the far post, wait near the goal line and watch the arc. Don't jump until the ball " +
            "starts to drop.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Penalty shots: " }),
          "Stay on the line with your hands wide. Watch the shooter's shoulder and react to the shot. Don't guess.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Communication & outlets: " }),
          "Call defenders by name or position. After a save, throw a quick, low outlet pass to whoever is open on " +
            "the counter.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Conditioning: " }),
          "Add side-to-side leg work and eggbeater a little at a time over the season. After a goal, take a " +
            "breath and get ready for the next one.",
        ),
      ),
    ),
  ];
}
