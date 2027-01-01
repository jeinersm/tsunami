// @ts-check
// The blessing, which is what a group of narwhals is called. On the card of a practice they both have a spot at, a
// newcomer can let the others know it's their first practice, and each of them can send their blessing. The newcomer
// sees how many did and never who. Loaded with the cards when one of them has something to show (app.js); what each
// person sees is decided in the database (first_practice_hellos in 20270107100000_blessings_and_birthday_hats.sql).
import { modal, S } from "./app-state.js?v=__BUILD__";
import { easyLine } from "./going-easy.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { getAppCtx, h } from "./view-helpers.js?v=__BUILD__";

const act = (...a) => getAppCtx().act(...a);

/** The word, underlined. A tap explains it. Use it wherever the word shows. @param {string} words */
export const explained = (words) =>
  h("button", { type: "button", class: "linkish", "aria-haspopup": "dialog", text: words, onclick: explain });
function explain() {
  const narwhal = (width) => h("img", { src: "seasonal/narwhal.svg", alt: "", width, height: width / 2 });
  const close = modal([
    h("h3", { text: "A group of narwhals is called a blessing" }),
    h("div", { class: "row" }, [72, 104, 72].map(narwhal)),
    h("p", { text: "Really. Ours wears caps. When teammates send you their blessing, they're glad you're coming." }),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Close", onclick: () => close() })),
  ]);
}

const NUMBERS = ["", "A teammate", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** @param {number} n */
const blessed = (n) => (n > 1 ? (NUMBERS[n] || n) + " teammates" : NUMBERS[n]) + " sent you ";

function newcomer(hello) {
  const tell = (p_on, ok) => () => act(() => rpc("tell_first_practice", { p_signup: hello.signup, p_on }), ok);
  if (!hello.told) {
    return [
      h("b", { text: "Your first practice" }),
      h("p", {}, "Want everyone who's going to know, so they can send you ", explained("their blessing"), "?"),
      h(
        "div",
        { class: "acts" },
        h("button", {
          class: "btn sm",
          text: "Yes, tell them",
          onclick: tell(true, "They'll see it on this practice."),
        }),
      ),
    ];
  }
  return [
    hello.blessings
      ? h("p", {}, blessed(hello.blessings), explained("their blessing"), ".")
      : h("p", { text: "Everyone who's going can see it's your first practice." }),
    ...walkIn(hello),
    h("button", { class: "linkish", text: "Stop telling them", onclick: tell(false, "They won't see it anymore.") }),
  ];
}
// Someone to walk in with, for a newcomer who would rather not walk in alone.
function walkIn(hello) {
  const ask = (p_on, ok) => () => act(() => rpc("ask_to_walk_in", { p_signup: hello.signup, p_on }), ok);
  if (hello.walker) {
    return [
      h(
        "p",
        {},
        h("b", { text: hello.walker + " will walk in with you." }),
        " Meet them in the lobby 15 minutes before practice.",
      ),
    ];
  }
  if (hello.wants_walk) {
    return [
      h("p", { text: "We're asking if someone can walk in with you. You'll get a message when a teammate says yes." }),
      h("button", { class: "linkish", text: "Stop asking", onclick: ask(false, "OK, we stopped asking.") }),
    ];
  }
  return [
    h("p", { text: "Want someone to walk in with you?" }),
    h(
      "div",
      { class: "acts" },
      h("button", { class: "btn sm", text: "Yes, please", onclick: ask(true, "We're asking everyone who's going.") }),
    ),
  ];
}
function walkOffer({ signup, name, walk }) {
  const offer = (p_on, ok) => () => act(() => rpc("offer_to_walk_in", { p_signup: signup, p_on }), ok);
  if (walk === "me") {
    return [
      h("p", { text: "You're walking in with " + name + ". Be in the lobby 15 minutes before practice." }),
      h("button", { class: "linkish", text: "I can't make it", onclick: offer(false, "We let them know.") }),
    ];
  }
  if (walk !== "open") return [];
  return [
    h("p", { text: name + " would like someone to walk in with. You'd meet in the lobby 15 minutes before practice." }),
    h(
      "div",
      { class: "acts" },
      h("button", {
        class: "btn sm",
        text: "Walk in with " + name,
        onclick: offer(true, "Thank you. They'll see your name."),
      }),
    ),
  ];
}
const teammate = ({ signup, name, sent, walk }) =>
  h(
    "div",
    { "data-k": "bless:" + signup },
    h("b", { text: "It's " + name + "'s first practice" }),
    sent ? h("p", {}, "You sent ", explained("your blessing"), ".") : [
      h("p", {}, "Want to send ", explained("your blessing"), "?"),
      h(
        "div",
        { class: "acts" },
        h("button", {
          class: "btn sm",
          text: "Send it to " + name,
          onclick: () => act(() => rpc("bless_newcomer", { p_signup: signup }), "Your blessing is on its way."),
        }),
      ),
    ],
    walkOffer({ signup, name, walk }),
  );

/** @param {{ id: string }} p */
export function hellos(p) {
  const hello = S.counts[p.id]?.hello;
  if (!hello) return null;
  const says = hello.newcomers ? hello.newcomers.map(teammate) : hello.signup ? newcomer(hello) : null;
  return [
    says && h("div", { class: "msg info", "data-k": "hello:" + p.id }, says),
    hello.easy && S.mine[p.id] ? easyLine(S.mine[p.id].id, hello.easy) : null,
  ];
}
