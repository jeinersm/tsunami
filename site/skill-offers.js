// @ts-check
// Teach one thing: a player who marks a skill Comfortable offers to help with it at a practice they have a spot in, and
// players working on it see who to ask. The database leaves out the name for anyone who can't see that practice's roster
// (skill_helpers). On the skills checklist and on a practice's plan.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, h, ms } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ practice: string, starts_at: string, skill: string, title: string, name: string | null,
 * pronouns: string | null }} Helper */
/** @typedef {{ can_offer: boolean, mine: Record<string, string>, practices: { id: string, starts_at: string }[],
 * helpers: Helper[] } | null} Helpers */

/** The page is complete without this, so a failed answer only leaves it out. @returns {Promise<Helpers>} */
export const readHelpers = () => rpc("skill_helpers").catch(() => null);

const day = (/** @type {string} */ iso) => F(ms(iso), { weekday: "long", month: "long", day: "numeric" });
const named = (/** @type {Helper} */ x) => x.name + (x.pronouns ? " (" + x.pronouns + ")" : "");

/** Who can help with a skill next. @param {string} skill @param {Helpers} help @param {"p" | "small"} [tag] */
export function askWho(skill, help, tag = "p") {
  const offers = (help?.helpers || []).filter((x) => x.skill === skill);
  // Someone they can find by name comes before someone they can't.
  const next = offers.find((x) => x.name) || offers[0];
  if (!next) return null;
  const who = next.name ? named(next) : "Someone going";
  return h(tag, { text: who + " can help with this on " + day(next.starts_at) + "." });
}

/** Everyone who offered to help at one practice. @param {string} practice @param {Helpers} help */
export function helpersAt(practice, help) {
  const here = (help?.helpers || []).filter((x) => x.practice === practice && x.name);
  return here.length
    ? h(
      "section",
      { class: "panel", id: "plan-helpers" },
      h("h2", { text: "Who can help" }),
      h("p", { class: "sub", text: "These players offered. Find them before, during or after practice." }),
      h(
        "div",
        { class: "play-list" },
        here.map((x) =>
          h(
            "a",
            { class: "play-link", href: "#skills/" + x.skill },
            h("b", { text: named(x) }),
            h("small", { text: x.title }),
          )
        ),
      ),
    )
    : null;
}

/** The offer, under a skill the player marked Comfortable. @param {{ id: string, title: string }} skill
 * @param {Helpers} help @param {any} act @param {Set<string>} open the skills whose offer is open */
export function offerBlock(skill, help, act, open) {
  if (!help?.can_offer) return null;
  const set = (/** @type {string} */ practice, /** @type {boolean} */ on) =>
    act(
      () => rpc("offer_skill", { p_practice: practice, p_skill: on ? skill.id : null }),
      on ? "Thank you. Players going can see it." : "Offer taken back.",
    );
  const offered = help.practices.some((p) => help.mine[p.id] === skill.id);
  return h(
    "details",
    {
      class: "fold",
      open: open.has(skill.id),
      ontoggle: (/** @type {any} */ e) => {
        if (e.currentTarget.isConnected) open[e.currentTarget.open ? "add" : "delete"](skill.id);
      },
    },
    h(
      "summary",
      {},
      h(
        "span",
        {},
        offered ? "You're helping with this" : "Help someone with this",
        h("span", { class: "sr", text: ": " + skill.title }),
      ),
    ),
    h(
      "div",
      { class: "fold-body" },
      help.practices.length
        ? [
          h("p", { text: "Pick a practice. Anyone who can see its roster will see that you'll help." }),
          h(
            "div",
            { class: "filters", role: "group", "aria-label": "Practices where you'll help with " + skill.title },
            help.practices.slice(0, 6).map((p) =>
              h("button", {
                class: "fchip",
                text: day(p.starts_at),
                "aria-pressed": String(help.mine[p.id] === skill.id),
                onclick: () => set(p.id, help.mine[p.id] !== skill.id),
              })
            ),
          ),
          h("p", { class: "muted", text: "It's one skill for each practice. A new pick replaces the last." }),
        ]
        : h(
          "p",
          {},
          "Sign up for a practice, then come back to offer. ",
          h("a", { href: "#practices", text: "See practices" }),
        ),
    ),
  );
}
