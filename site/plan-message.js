// @ts-check
// "Write the WhatsApp message" on a practice's plan: the plan as a message the person leading practice can change, then copy.
import { copyText, label, modal, S } from "./app-state.js?v=__BUILD__";
import { F, h, whenText } from "./view-helpers.js?v=__BUILD__";

/** A play is walked through before the scrimmage, so with plays the scrimmages go last. Without plays the order stays as
 * it was chosen, as on the plan page. Scrimmages start with "scrim-".
 * @template {{ id: string }} A @template {{ id: string }} B @param {A[]} items @param {B[]} plays @returns {(A | B)[]} */
export function inOrder(items, plays) {
  if (!plays.length) return items;
  const last = items.filter((x) => x.id.startsWith("scrim-"));
  return [...items.filter((x) => !last.includes(x)), ...plays, ...last];
}

/** @param {any} p the practice @param {{ note?: string, skills?: any[] } | undefined} session
 * @param {{ id: string, title: string, clips?: [string, string][] }[]} items @param {{ id: string, title: string }[]} plays
 * @param {Record<string, number>} minutes */
export function planMessage(p, session, items, plays, minutes) {
  const part = (/** @type {{ id: string, title: string }} */ x) =>
    "• " + x.title + (minutes[x.id] ? ", " + minutes[x.id] + " min" : "");
  const clips = items.flatMap((x) => x.clips || []);
  const link = (S.settings?.site_url || location.origin).replace(/\/$/, "") + "/#practice-" + p.id + "/plan";
  return [
    "Hi team! Here's the plan for " + F(p.start, { weekday: "long", month: "short", day: "numeric" }) + ", " +
    whenText(p) +
    " at " + label(p) + ".",
    session?.note,
    items.length || plays.length ? ["What we'll do:", ...inOrder(items, plays).map(part)].join("\n") : "",
    clips.length ? ["Watch before practice:", ...clips.map(([text, url]) => "• " + text + ": " + url)].join("\n") : "",
    "The whole plan is in the app: " + link,
  ].filter(Boolean).join("\n\n");
}

/** @param {string} text */
export function writeMessage(text) {
  const box = h("textarea", { id: "plan-message", rows: 14, value: text });
  const close = modal([
    h("h3", { text: "WhatsApp message" }),
    h("p", { class: "muted", text: "Change anything you like, then copy it and paste it into the team's chat." }),
    h("label", { class: "f" }, "Message", box),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Copy message",
        onclick: async () => {
          const message = box.value;
          close();
          await copyText(message, "Message copied. Paste it into WhatsApp.");
        },
      }),
    ),
  ]);
  // It opens at the start of the message, not where typing would go on.
  box.setSelectionRange(0, 0);
  box.scrollTop = 0;
}
