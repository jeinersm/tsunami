// @ts-check
// Training hub (Wave 2 PR 4): single entry point for Plays, Skills, Swim sets, and New player guide.
// Loaded only when opened (#training). Accessible signed-out; deep links (#plays, #skills, #sets, #new-player) still work directly.
import { checkToday, isNew, styled, todayCard } from "./today-card.js?v=__BUILD__";
import { sectionTitle } from "./app-state.js?v=__BUILD__";
import { withPosition } from "./my-position.js?v=__BUILD__";
import { h, rowLinks } from "./view-helpers.js?v=__BUILD__";
export { checkToday, styled };

// Someone who hasn't been to a practice yet sees the new player guide first (today-card.js), and which pages wait for one.
const later = (/** @type {string} */ desc) => isNew() ? "Opens after your first practice" : desc;

export function trainingView() {
  return [
    sectionTitle("Training", "training"),
    withPosition(todayCard(), isNew()),
    h(
      "div",
      { class: "row-groups", id: "training-hub" },
      rowLinks("In the water", [
        {
          href: "#sets",
          title: "Swim sets & drills",
          desc: "For the team or on your own, with a deck timer",
        },
        { href: "#past-plans", title: "Past practice plans", desc: later("Search what we worked on") },
      ]),
      rowLinks("Strength and body care", [
        { href: "#at-home", title: "Train at home", desc: "Classes and a 12-week program, with drawings" },
        { href: "#body-care", title: "Body care", desc: "How to look after each part of you" },
      ]),
      rowLinks("Learn the game", [
        { href: "#plays", title: "Plays & quizzes", desc: later("Step through our plays and test yourself") },
        { href: "#skills", title: "Skills checklist", desc: "How to do each one, and how it's going" },
        { href: "#lessons", title: "Game lessons", desc: "Watch a play move, then make the call" },
        { href: "#two-seconds", title: "Two seconds", desc: "A play stops, and you decide before time's up" },
        { href: "#watch", title: "Watch a game like a player", desc: "One thing to look for in each quarter" },
        { href: "#rules", title: "Rules guide", desc: "Watch 45 plays, from your first game to the hardest calls" },
        { href: "#new-player", title: "New player guide", desc: "Your first practice, positions, terms and whistles" },
      ]),
      rowLinks("Level up", [
        {
          href: "#level-up/beat-the-goalie",
          title: "Beat the goalie",
          desc: "Read their hands, then choose your corner",
        },
        { href: "#level-up/weekly", title: "Weekly challenge", desc: later("The same ten plays for the whole team") },
        { href: "#level-up/test", title: "Test yourself", desc: "Four pool tests that studies of top players use" },
        {
          href: "#level-up/six-weeks",
          title: "Six weeks to one goal",
          desc: "Pick one thing, and get a plan for each week",
        },
        { href: "#level-up/watch", title: "Watch one thing for me", desc: "Ask a teammate what they see you do" },
        { href: "#level-up/numbers", title: "What the numbers say", desc: "Guess where goals come from, then see" },
      ]),
      rowLinks("Play your position", [
        {
          href: "#center-forward",
          title: "Center forward guide",
          desc: "How to hold your position, pick a shot and earn a kickout",
        },
        {
          href: "#center-defender",
          title: "Center defender guide",
          desc: "How to guard center forward without getting kicked out",
        },
        { href: "#wing", title: "Wing guide", desc: "How to get rebounds, pass in and shoot" },
        { href: "#flat", title: "Flat guide", desc: "How to shoot, drive and set a pick" },
        { href: "#point", title: "Point guide", desc: "How to run the offense and get back first" },
        { href: "#goalie", title: "Goalie guide", desc: "Where to stand, and ten shots to save" },
        { href: "#shooting", title: "Shooting guide", desc: "What's open from where you are" },
      ]),
    ),
  ];
}
