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
    desc: "Pool-deck conditioning sets, dryland circuits, and the practice drill bank.",
  },
  {
    href: "#new-player",
    title: "New player guide",
    desc: "Five quick cards on the 2 m box, US position numbers, glossary, and whistles.",
  },
  {
    href: "#news",
    title: "Team news & socials",
    desc: "Club announcements (auto-expiring) and SF Tsunami links.",
  },
];

export function trainingView() {
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h2", { class: "page-title", text: "Training" }),
    h("p", { class: "sub", text: "Everything to study on deck or between practices." }),
    h(
      "nav",
      { class: "play-list", id: "training-hub", "aria-label": "Training" },
      CARDS.map((c) =>
        h("a", { class: "play-link", href: c.href }, h("b", { text: c.title }), h("small", { text: c.desc }))
      ),
    ),
  ];
}
