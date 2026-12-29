// @ts-check
// Training hub (Wave 2 PR 4): single entry point for Plays, Skills, Swim sets, and New player guide.
// Loaded only when opened (#training). Accessible signed-out; deep links (#plays, #skills, #sets, #new-player) still work directly.
import { h } from "./view-helpers.js?v=__BUILD__";

const CARDS = [
  {
    href: "#plays",
    title: "Plays & quizzes",
    desc: "Step-through play diagrams and position quizzes (opens after your first practice).",
  },
  {
    href: "#skills",
    title: "Skills checklist",
    desc: "Track Recreational Fundamentals, Intermediate, Competitive, and Goalie skills.",
  },
  {
    href: "#sets",
    title: "Swim sets & dryland",
    desc: "Pool-deck conditioning sets, dryland circuits, the practice drill bank, and a deck timer.",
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
    h("h2", { class: "page-title", text: "Training" }),
    h("p", { class: "sub", text: "Plays, skills, swim sets, and club news." }),
    h(
      "nav",
      { class: "play-list", id: "training-hub", "aria-label": "Training" },
      [
        ...CARDS,
        events && { href: "#events", title: "Club events", desc: "Picnics, fundraisers, and volunteer shifts." },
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
          "Drive through the 2–1 and 4–5 channels to force switches; set hip-first picks to free teammates, " +
            "or V-out to create passing lanes.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Set play & entry: " }),
          "Hold position on the strong or weak side with hips up and legs wide; feed clean dry or wet entries " +
            "from the 1 or 5 wing when set gains inside water.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "M-drop defense: " }),
          "Sag off perimeter shooters in an M-shape to protect center forward while staying ready to close out " +
            "with hands high on the skip pass.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Counterattack: " }),
          "Break wide at a 90° wing-out angle after a save or turnover to give the goalkeeper an uncontested " +
            "outlet pass ahead of trailing defenders.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "6-on-5 (man-up): " }),
          "Move the ball with pass patience around the 4–2 perimeter and crash 1-in / 6-in toward the posts " +
            "to shift the goalie before shooting.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Body care & mechanics: " }),
          "Keep eyes forward with head-up swimming, cock the throwing arm with a 90–120° elbow angle, balance " +
            "shoulder work with rotator-cuff exercises, build eggbeater volume gradually to protect knees, " +
            "hydrate at ~0.5 L/hr, and wear a mouthguard.",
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
          "Stay high on the hips with hands sculling at the surface; use a 2-hand block on strong-side shots " +
            "and a long 1-hand reach for cross-cage corners.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Lob shot footwork: " }),
          "Drive the lead leg back toward the opposite post, wait near the goal line to read the arc, and " +
            "avoid jumping early before the ball drops.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Penalty shots: " }),
          "Hold your ground firmly on the line, stay balanced with hands wide, and react to the shooter's " +
            "shoulder and release rather than guessing early.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Communication & outlets: " }),
          "Give clear, direct calls by name or position to organize defenders, and deliver low-arc outlet " +
            "passes quickly into open counterattack lanes.",
        ),
        h(
          "li",
          {},
          h("strong", { text: "Conditioning & mindset: " }),
          "Build lateral leg and eggbeater conditioning gradually across the season, and take a calm breath " +
            "to reset immediately after any goal.",
        ),
      ),
    ),
  ];
}
