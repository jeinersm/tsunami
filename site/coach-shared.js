// @ts-check
// What more than one of the Club tools tabs and check-in use, so none of them loads another tab's code for it.
import { fill, h } from "./view-helpers.js?v=__BUILD__";

// Draws a part of another file once it has loaded; once loaded, draws right away so redraws don't shift the page.
const parts = {
  lifecycle: () => import("./lifecycle.js?v=__BUILD__"),
  "my-picture": () => import("./my-picture.js?v=__BUILD__"),
  "teamup-signups": () => import("./teamup-signups.js?v=__BUILD__"),
  "coach-new-players": () => import("./coach-new-players.js?v=__BUILD__"),
};
const loaded = {};
export function later(draw, part = "lifecycle") {
  if (loaded[part]) return h("div", {}, draw(loaded[part]));
  const box = h("div", {});
  parts[part]().then((m) => {
    loaded[part] = m;
    fill(box, draw(m));
  }).catch(() => {});
  return box;
}

// People in a list, by what someone typed. When nobody matches, the ones whose names are spelled almost like it, with
// a line that says so, because opening the wrong person is worse than finding nobody. An email, phone or number that
// matches nobody finds nobody. The code for that loads the first time it is needed, then the list draws again.
/** @type {typeof import("./search-words.js") | null} */
let speller = null;
/** @template T @param {T[]} list @param {string} typed @param {(x: T) => boolean} matches
 * @param {(x: T) => string} name @param {() => void} again @returns {{ found: T[], note: HTMLElement | null }} */
export function findPeople(list, typed, matches, name, again) {
  const found = list.filter(matches);
  if (found.length || !list.length || !typed.trim() || /[@\d]/.test(typed)) return { found, note: null };
  if (speller) {
    const near = speller.almost(typed), words = speller.searchWords;
    const similar = list.filter((x) => near(words(name(x) || "")));
    return { found: similar, note: similar.length ? speller.similarNames() : null };
  }
  import("./search-words.js?v=__BUILD__").then((m) => {
    speller = m;
    again();
  }).catch(() => {});
  return { found, note: null };
}

// Why a discount code, Complimentary or credit was given, for the Treasurer report (grant_reason in the database).
export const GRANT_REASONS = [
  ["scholarship", "Financial aid"],
  ["board_50", "Board member discount"],
  ["coach", "PDC"],
  ["promo", "Promotion"],
  ["other", "Other"],
];
export const grantReasonField = (value, onpick, id) =>
  h(
    "label",
    { class: "f" },
    "Reason (for the Treasurer report)",
    h(
      "select",
      { id, onchange: (e) => onpick(e.target.value) },
      [["", "Not set"], ...GRANT_REASONS].map(([key, text]) =>
        h("option", { value: key, text, selected: key === (value || "") })
      ),
    ),
  );
