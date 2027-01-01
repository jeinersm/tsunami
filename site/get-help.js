// @ts-check
// "Get help": a player who is stuck tells the board, from the error that stopped them, the sign-in page or Account.
// It opens a case in Club tools, Reports, Player problems (site/player-problems.js). Loaded when it's tapped.
import { modal, S, toast } from "./app-state.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

// The practice whose card the error was on (its id, "p-" and the practice's own), if it was on one.
const practiceAt = (place) => S.practices?.find((p) => place?.keys?.includes("#p-" + p.id))?.id || null;

/** @param {string} happened the error they were shown, if any @param {any} place where (problems.js, whereTapped) */
export function getHelp(happened, place) {
  const known = !!S.session;
  const text = h("textarea", { rows: 4, maxLength: 1000 });
  const reach = known ? null : h("input", { type: "text", maxLength: 200, autocomplete: "email" });
  const label = happened ? "Anything to add? (optional)" : "What do you need help with?";
  const send = h("button", {
    class: "btn primary",
    text: "Send",
    onclick: async () => {
      if (!happened && !text.value.trim()) return showProblem("Say what you need help with.", label);
      if (reach && reach.value.trim().length < 5) {
        return showProblem("Add your email or phone number so we can answer you.", "Your email or phone number");
      }
      send.disabled = true;
      try {
        const number = await rpc("ask_for_help", {
          p_message: text.value,
          p_what_happened: happened,
          p_contact: reach ? reach.value : "",
          p_practice: practiceAt(place),
          .../** @type {any} */ (window).TSUNAMI_ERRORS.about(),
        });
        if (number == null) {
          send.disabled = false;
          return showProblem("We can't take more messages here today. Email secretary@tsunamipolo.org instead.");
        }
        close();
        toast("Sent. Someone from the board will get back to you.");
      } catch (_) {
        send.disabled = false;
        showProblem("That didn't send. Check your connection and try again.");
      }
    },
  });
  const close = modal([
    h("h3", { text: "Get help" }),
    happened ? h("p", {}, "We'll tell the board you saw this: ", h("b", { text: happened })) : null,
    h("label", { class: "f" }, label, text),
    reach && h("label", { class: "f" }, "Your email or phone number", reach),
    h("p", {
      class: "sub",
      text: (known ? "The board will see your name and how to reach you. " : "") +
        "They also get the screens you opened, the buttons you tapped and the kind of phone. Don't include passwords, card numbers or medical details.",
    }),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
      send,
    ),
  ]);
  text.focus();
}
