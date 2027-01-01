// @ts-check
// Where the advice in the app comes from, shown the same way on every page (docs/design-system.md, "Sources"). cite is the
// small line right under a rule, a number or health advice. whereFrom is the list at the bottom of a page.
import { h } from "./view-helpers.js?v=__BUILD__";

/** name is the page or book, by is who made it, date is its version, link is where to read it, and backs is what it backs here.
 * read is the day someone opened it and checked, such as "2026-12-31".
 * @typedef {{ name: string, by: string, date?: string, link?: string, backs: string, read: string }} Source */

const day = (/** @type {string} */ iso) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const out = { target: "_blank", rel: "noopener noreferrer" };

/** @param {string} text such as "USA Water Polo, rule 22.9" @param {string} [link] */
export const cite = (text, link) =>
  h("small", { class: "muted" }, link ? h("a", { class: "link", href: link, text, ...out }) : text);

/** @param {Source[]} sources @param {string} [note] what didn't come from any of them, such as Tsunami's own way of doing it */
export function whereFrom(sources, note) {
  const who = [...new Set(sources.map((s) => s.by))].join(", ");
  return h(
    "details",
    { class: "fold", id: "sources" },
    h(
      "summary",
      {},
      h(
        "span",
        {},
        h("b", { text: "Where this comes from" }),
        h("small", { text: who.length > 60 ? sources.length + " sources" : who }),
      ),
    ),
    h(
      "div",
      { class: "fold-body" },
      h(
        "div",
        { class: "row-links" },
        sources.map((s) =>
          h(
            s.link ? "a" : "div",
            s.link ? { href: s.link, ...out } : {},
            h(
              "span",
              {},
              h("b", { text: s.name }),
              h("small", { text: [s.by, s.date].filter(Boolean).join(", ") }),
              h("small", { text: `${s.backs} We read it on ${day(s.read)}.` }),
            ),
          )
        ),
      ),
      note && h("p", { class: "muted", text: note }),
    ),
  );
}
