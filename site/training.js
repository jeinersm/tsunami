// @ts-check
// Training hub (Wave 2 PR 4): single entry point for Plays, Skills, Swim sets, and New player guide.
// Loaded only when opened (#training). Accessible signed-out; deep links (#plays, #skills, #sets, #new-player) still work directly.
import { checkToday, isNew, styled, todayCard } from "./today-card.js?v=__BUILD__";
import { sectionTitle } from "./app-state.js?v=__BUILD__";
import { h, rowLinks } from "./view-helpers.js?v=__BUILD__";
export { checkToday, styled };

// Someone who hasn't been to a practice yet sees the new player guide first (today-card.js), and which pages wait for one.
const later = (/** @type {string} */ desc) => isNew() ? "Opens after your first practice" : desc;

export function trainingView() {
  return [
    sectionTitle("Training", "training"),
    todayCard(),
    h(
      "div",
      { class: "row-groups", id: "training-hub" },
      rowLinks("In the water", [
        {
          href: "#sets",
          title: "Swim sets & dryland",
          desc: "Sets, drills and a deck timer, for the team or on your own",
        },
        { href: "#past-plans", title: "Past practice plans", desc: later("Search what we worked on") },
      ]),
      rowLinks("At home", [
        { href: "#at-home", title: "Train at home", desc: "Classes and a 12-week program, with drawings" },
      ]),
      rowLinks("Learn the game", [
        { href: "#plays", title: "Plays & quizzes", desc: later("Step through our plays and test yourself") },
        { href: "#skills", title: "Skills checklist", desc: "From the fundamentals to competitive and goalie skills" },
        { href: "#new-player", title: "New player guide", desc: "Your first practice, positions, terms and whistles" },
      ]),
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
