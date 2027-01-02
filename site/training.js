// @ts-check
// Training (#training): what to do today, then five buttons. Level up is a page of its own (level-up.js), and the other four
// open a short page here: #training/water, /land, /learn and /position. Loaded only when opened. Every page they lead to keeps its own address (#plays, #sets), and its back link goes to the one of these
// pages that lists it.
import { checkToday, isNew, styled, todayCard } from "./today-card.js?v=__BUILD__";
import { canOpen, S, sectionTitle } from "./app-state.js?v=__BUILD__";
import { myPosition, positionPage } from "./my-position.js?v=__BUILD__";
import { svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h, rowLinks } from "./view-helpers.js?v=__BUILD__";

// Which pages wait for someone's first practice.
const later = (/** @type {string} */ desc) => isNew() ? "Opens after your first practice" : desc;

/** @type {Record<string, { title: string, draw: (open: string) => unknown[] }>} */
const PARTS = {
  water: {
    title: "In the water",
    draw: () =>
      rowLinks("In the water", [
        { href: "#sets", title: "Swim sets & drills", desc: "For the team or on your own, with a deck timer" },
        { href: "#san-diego", title: "Swim to San Diego Pride", desc: "Our yards move the narwhal down the coast" },
        { href: "#past-plans", title: "Past practice plans", desc: later("Search what we worked on") },
      ]).slice(1),
  },
  land: {
    title: "On land",
    draw: () =>
      rowLinks("On land", [
        { href: "#at-home", title: "Train at home", desc: "Classes and a 12-week program, with drawings" },
        { href: "#body-care", title: "Body care", desc: "How to look after each part of you" },
      ]).slice(1),
  },
  learn: {
    title: "Learn the game",
    draw: () => [
      ...rowLinks("Start here", [
        { href: "#new-player", title: "New player guide", desc: "Your first practice, positions, terms and whistles" },
        { href: "#skills", title: "Skills checklist", desc: "How to do each one, and how it's going" },
        { href: "#lessons", title: "Game lessons", desc: "Watch a play move, then make the call" },
      ]),
      ...rowLinks("Go further", [
        { href: "#rules", title: "Rules guide", desc: "Watch 45 plays, from your first game to the hardest calls" },
        { href: "#plays", title: "Plays & quizzes", desc: later("Step through our plays and test yourself") },
        { href: "#watch", title: "Watch a game like a player", desc: "One thing to look for in each quarter" },
      ]),
    ],
  },
  position: { title: "Your position", draw: (open) => [positionPage(isNew(), open === "position/change")] },
};

/** The little drawing on a button. @param {string} d */
const icon = (d) => svg("svg", { viewBox: "0 0 24 24", class: "door-icon", "aria-hidden": "true" }, svg("path", { d }));
/** @param {string} href @param {string} title @param {string} about @param {string} d */
const door = (href, title, about, d) =>
  h("a", { class: "door", href }, icon(d), h("b", { text: title }), h("small", { text: about }));

/** The five buttons. Someone new has Learn the game first, and a position someone picked opens its guide. */
function doors() {
  const mine = myPosition()?.rows[0];
  const learn = door(
    "#training/learn",
    "Learn the game",
    "Skills, rules and plays",
    "M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14",
  );
  return [
    isNew() && learn,
    door(
      "#training/water",
      "In the water",
      "Sets, drills and plans",
      "M2 7q2.5-3 5 0t5 0 5 0 5 0M2 13q2.5-3 5 0t5 0 5 0 5 0M2 19q2.5-3 5 0t5 0 5 0 5 0",
    ),
    door("#training/land", "On land", "Workouts and body care", "M2 12h20M6 6v12M18 6v12M3 9v6M21 9v6"),
    !isNew() && learn,
    door(
      mine?.href || "#training/position",
      mine?.title || "Your position",
      mine ? "Your position" : "A guide for each one",
      "M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM9.5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
    ),
    door("#level-up", "Level up", "Play it live, pool tests and a six-week plan", "M3 20h5v-5h5v-5h5V5h3M14 5h7v7"),
  ];
}
/** @param {string} open which of the pages, or nothing for Training itself */
function trainingView(open = "") {
  const name = open.split("/")[0], part = Object.hasOwn(PARTS, name) ? PARTS[name] : null;
  if (part) {
    return [
      h("a", { href: "#training", class: "link", text: "← Training" }),
      h("h2", { class: "page-title", text: part.title, tabindex: -1 }),
      h("div", { class: "row-groups", id: "training-part" }, part.draw(open)),
    ];
  }
  const title = sectionTitle("Training", "training");
  title.classList.add("low");
  return [
    title,
    todayCard(),
    h("nav", { class: "doors", id: "training-hub", "aria-label": "Training" }, doors()),
  ];
}

/** Draws the page the address asks for, unless it's already there. It may draw it before it knows who is signed in or
 * whether they have been to a practice, and then it draws it again.
 * @param {HTMLElement} app @param {() => unknown[]} top what every page has above it */
export async function show(app, top) {
  await styled();
  for (const known of [false, true]) {
    if (known) await checkToday();
    if (S.view !== "training" || !canOpen()) return; // they may have signed out meanwhile
    const open = location.hash.split("/").slice(1).join("/"), who = [S.session?.user.id, isNew()].join();
    const before = app.querySelector("#training-hub, #training-part"), same = app.dataset.training === open;
    if (before && same && app.dataset.trainingFor === who) continue;
    Object.assign(app.dataset, { training: open, trainingFor: who });
    fill(app, ...top(), ...trainingView(open));
    if (before && same) continue;
    scrollTo(0, 0);
    if (before) /** @type {HTMLElement | null} */ (app.querySelector("h2"))?.focus({ preventScroll: true });
  }
}
