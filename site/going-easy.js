// @ts-check
// Going easy: a player says what they're skipping at one practice, and whoever runs check-in sees it beside their name
// (set_going_easy and staff_going_easy in 20270107130000_looking_after_each_other.sql). Nobody asks why, and it's deleted
// the day after. Loaded when someone taps it, or when there's an answer to show.
import { modal } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { getAppCtx, h } from "./view-helpers.js?v=__BUILD__";

/** @type {Record<string, [string, string]>} */
export const EASY = {
  no_shooting: ["No shooting", "Passing is fine."],
  no_contact: ["No contact", "No wrestling for position, and no scrimmage."],
  legs_only: ["Legs only", "Your arms get the night off."],
};

/** @param {string} signup @param {string} [now] */
export function chooseEasy(signup, now) {
  const save = (/** @type {string | null} */ how) => () => {
    close();
    getAppCtx().act(
      () => rpc("set_going_easy", { p_signup: signup, p_how: how }),
      how ? "Got it. Whoever is leading practice will see it." : "You're back to a regular practice.",
    );
  };
  const close = modal([
    h("h3", { text: "Going easy?" }),
    h("p", {
      text:
        "Pick what you're skipping. It shows beside your name at check-in, so you don't have to explain it on deck.",
    }),
    h(
      "div",
      { class: "easy-list" },
      Object.entries(EASY).map(([how, [name, line]]) =>
        h(
          "button",
          { class: "play-link", "aria-pressed": String(how === now), onclick: save(how) },
          h("b", { text: name }),
          h("small", { text: line }),
        )
      ),
    ),
    h("p", { class: "muted", text: "Only you, the PDC and app admins can see it. It's deleted the day after." }),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      now ? h("button", { class: "btn", text: "I'm playing as usual", onclick: save(null) }) : null,
    ),
  ]);
}

/** What they said, on their own card. @param {string} signup @param {string} how */
export const easyLine = (signup, how) =>
  h(
    "div",
    { class: "msg info" },
    h("b", { text: "Going easy: " + EASY[how][0].toLowerCase() }),
    " ",
    h("button", {
      class: "linkish",
      text: "Change",
      "aria-label": "Change going easy",
      onclick: () => chooseEasy(signup, how),
    }),
  );
