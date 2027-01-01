// @ts-check
// Your position (#training/position): someone says once what they play, and the page opens with the guide, the plays
// and the sets for it. Kept on this device under who they are (kept-as.js), and changed or taken off right there. It isn't the list in Account that helps
// make teams (positions.js).
import { keptAs } from "./kept-as.js?v=__BUILD__";
import { fill, h, rowLinks } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ id: string, name: string, rows: import("./view-helpers.js").RowLink[] }} Position */

const plays = (/** @type {string} */ desc) => ({ href: "#plays", title: "Plays & quizzes", desc });
const two = (/** @type {string} */ who, /** @type {string} */ desc) => ({
  href: "#two-seconds/" + who,
  title: "Two seconds",
  desc,
});
const sets = {
  href: "#sets/solo-all",
  title: "Swim sets & drills",
  desc: "A harder set for your position, last in the list",
};
const shoot = { href: "#shooting", title: "Shooting guide", desc: "What's open from where you are" };
const outside = [
  two("outside", "Plays from the wings, the flats and the point"),
  shoot,
  { href: "#level-up/beat-the-goalie", title: "Beat the goalie", desc: "Read their hands, then choose your corner" },
];
/** @type {Position[]} */
export const POSITIONS = [
  {
    id: "forward",
    name: "Center forward",
    rows: [
      {
        href: "#center-forward",
        title: "Center forward guide",
        desc: "How to hold your position, pick a shot and earn a kickout",
      },
      two("forward", "Ten plays at center forward, against the clock"),
      plays("You're 6 in these"),
      sets,
    ],
  },
  {
    id: "defender",
    name: "Center defender",
    rows: [
      {
        href: "#center-defender",
        title: "Center defender guide",
        desc: "How to guard center forward without getting kicked out",
      },
      two("defender", "Ten plays at center defender, against the clock"),
      plays("You're X6 in these"),
      sets,
    ],
  },
  {
    id: "wing",
    name: "Wing",
    rows: [
      { href: "#wing", title: "Wing guide", desc: "How to get rebounds, pass in and shoot" },
      ...outside,
      plays("You're 1 or 5 in these"),
      sets,
    ],
  },
  {
    id: "flat",
    name: "Flat",
    rows: [
      { href: "#flat", title: "Flat guide", desc: "How to shoot, drive and set a pick" },
      ...outside,
      plays("You're 2 or 4 in these"),
      sets,
    ],
  },
  {
    id: "point",
    name: "Point",
    rows: [
      { href: "#point", title: "Point guide", desc: "How to run the offense and get back first" },
      ...outside,
      plays("You're 3 in these"),
      sets,
    ],
  },
  {
    id: "goalie",
    name: "Goalie",
    rows: [
      { href: "#goalie", title: "Goalie guide", desc: "Where to stand, and ten shots to save" },
      plays("You're G in these"),
      { href: "#sets/goalie", title: "Swim sets & drills", desc: "The goalie sets: legs, jumps and passes" },
    ],
  },
];

const STORE = "tsunami.position";
/** @returns {Position | undefined} */
export function myPosition() {
  try {
    return POSITIONS.find((x) => x.id === localStorage.getItem(keptAs(STORE)));
  } catch (_) {
    return undefined;
  }
}

/** On the guide for your own position, the way to change it. @param {string} id the guide's page */
export const yourPosition = (id) =>
  myPosition()?.rows[0].href === "#" + id
    ? h("a", { href: "#training/position/change", class: "link", text: "This is your position. Change it" })
    : null;

/** What an experienced player can do for the team. */
const SHARE = [
  { href: "#skills", title: "Teach one thing", desc: "Offer to help with a skill at your next practice" },
  { href: "#plays", title: "Draw a play", desc: "Send it to the Player Development Committee" },
];

/** Your position, then the guide for every other one.
 * @param {boolean} isNew they haven't been to a practice yet, or aren't signed in @param {boolean} [change] they came to change it */
export function positionPage(isNew, change = false) {
  const top = h("div", { id: "my-position" }), others = h("div", { class: "row-groups", id: "positions" });
  const root = h("div", { class: "row-groups" }, top, others);
  let now = myPosition(), asking = change;
  function pick(/** @type {Position | undefined} */ to) {
    now = to;
    asking = false;
    try {
      if (to) localStorage.setItem(keptAs(STORE), to.id);
      else localStorage.removeItem(keptAs(STORE));
    } catch (_) { /* no storage: it lasts until the page closes */ }
    draw();
    /** @type {HTMLElement} */ (top.querySelector("button"))
      ?.focus({ preventScroll: true });
    if (to) scrollTo(0, 0);
  }
  const question = () =>
    h(
      "section",
      { class: "panel" },
      h("h3", { text: now ? "Change your position" : "What do you play?" }),
      h("p", { text: "Pick a position, and this page opens with its guide, plays and sets." }),
      h(
        "div",
        { class: "filters", role: "group", "aria-label": "Your position" },
        POSITIONS.map((x) =>
          h("button", {
            class: "fchip",
            text: x.name,
            "aria-pressed": String(x.id === now?.id),
            onclick: () => pick(x),
          })
        ),
      ),
      now && h(
        "div",
        { class: "row wrap" },
        h("button", { class: "btn", text: "Keep " + now.name.toLowerCase(), onclick: () => pick(now) }),
        h("button", { class: "btn", text: "Don't show a position", onclick: () => pick(undefined) }),
      ),
    );
  function draw() {
    fill(
      top,
      !now || asking ? question() : h(
        "section",
        { class: "row-groups" },
        ...rowLinks(now.name, now.rows),
        ...(isNew ? [] : rowLinks("Share what you know", SHARE)),
        h("button", {
          class: "btn",
          text: "Change your position",
          onclick: () => {
            asking = true;
            draw();
            /** @type {HTMLElement} */ (top.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
          },
        }),
      ),
    );
    const mine = now?.rows.map((x) => x.href) || [];
    fill(
      others,
      rowLinks(
        now ? "Other guides" : "Every guide",
        [...POSITIONS.map((x) => x.rows[0]), shoot].filter((x) => !mine.includes(x.href)),
      ),
    );
  }
  draw();
  return root;
}
