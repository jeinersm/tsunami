// @ts-check
// Plays that players draw and send to the Player Development Committee (PDC), on the Plays page. A player sees what they
// sent and the answer. Coaches and admins see what is waiting, and add it or say why not. The database decides who may
// do each (suggest_play, coach_answer_play).
import { ask, isStaff } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h, ms, shortDate } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ id: string, title: string, kind: string, formation: string, body: any, note: string, show_name: boolean,
 * sent_at: string, name?: string, status?: string, answer?: string, play_id?: string | null }} Sent */
/** @typedef {{ rows: Sent[], act: any, playView: (play: any, state: any) => Element,
 * onDraw: (sent: Sent | null) => void }} Options */

const ANSWERS = { waiting: "Waiting for an answer", added: "Added to our plays", not_now: "Not right now" };

/** What the play editor needs to send a play instead of saving it. @param {Sent | null} sent */
export const suggestPlay = (sent) => ({
  note: sent?.note || "",
  showName: sent?.show_name !== false,
  send: (/** @type {any} */ fields) => rpc("suggest_play", fields),
});

// What a coach has open or typed, kept while the page redraws around an answer, refused or not.
/** @type {Record<string, { open?: boolean, title?: string, answer?: string }>} */
let kept = {};
addEventListener("hashchange", () => {
  kept = {};
});

/** A play someone sent, opened under its name. @param {Sent} sent @param {Options["playView"]} playView
 * @param {any[]} more */
function opened(sent, playView, ...more) {
  const mine = kept[sent.id] ||= {}, body = h("div", { class: "fold-body" });
  // Its name is already the line that opens it.
  const show = () =>
    fill(
      body,
      playView({ ...sent, title: "" }, { step: 0, spot: null }),
      sent.note ? h("p", {}, h("b", { text: "When to run it: " }), sent.note) : null,
      ...more,
    );
  if (mine.open) show();
  return h(
    "details",
    {
      class: "fold",
      open: !!mine.open,
      ontoggle: (/** @type {any} */ e) => {
        mine.open = e.currentTarget.open;
        if (mine.open && !body.childElementCount) show();
      },
    },
    h(
      "summary",
      {},
      h(
        "span",
        {},
        h("b", { text: sent.title }),
        h("small", {
          text:
            (sent.name ? "From " + sent.name + ", " : ANSWERS[/** @type {keyof ANSWERS} */ (sent.status)] + ", sent ") +
            shortDate(ms(sent.sent_at)),
        }),
      ),
    ),
    body,
  );
}

/** @param {Options} options */
function mineList({ rows, act, playView, onDraw }) {
  const takeBack = async (/** @type {Sent} */ sent) => {
    const sure = await ask(
      "Take this play back?",
      sent.title + " won't be sent, and the drawing is deleted.",
      "Take back",
      true,
    );
    if (sure) act(() => rpc("withdraw_play_suggestion", { p_id: sent.id }), "Taken back.");
  };
  return h(
    "section",
    { class: "panel", id: "suggest-play" },
    h("h2", { text: "Draw a play" }),
    h("p", { text: "The Player Development Committee (PDC) reads each one and answers you." }),
    h("button", { class: "btn primary", text: "Draw a play", onclick: () => onDraw(null) }),
    rows.map((sent) =>
      opened(
        sent,
        playView,
        sent.answer ? h("div", { class: "msg info" }, h("b", { text: "From the PDC: " }), sent.answer) : null,
        sent.play_id ? h("a", { class: "link", href: "#plays/" + sent.play_id, text: "Open it in our plays" }) : null,
        sent.status === "waiting"
          ? h(
            "div",
            { class: "row wrap" },
            h("button", { class: "btn", text: "Change it", onclick: () => onDraw(sent) }),
            h("button", { class: "btn", text: "Take it back", onclick: () => takeBack(sent) }),
          )
          : null,
      )
    ),
  );
}

/** @param {Options} options */
function waitingList({ rows, act, playView }) {
  if (!rows.length) return null;
  const answer = (/** @type {Sent} */ sent, /** @type {boolean} */ add) => {
    const mine = kept[sent.id];
    act(async () => {
      await rpc("coach_answer_play", {
        p_id: sent.id,
        p_add: add,
        p_title: mine.title ?? sent.title,
        p_answer: mine.answer || "",
      });
      delete kept[sent.id];
    }, add ? "Added. The player gets an email." : "Answer sent by email.");
  };
  const fields = (/** @type {Sent} */ sent) => {
    const mine = kept[sent.id] ||= {};
    return [
      h("p", {
        class: "muted",
        text: sent.show_name ? "Their name shows with the play." : "They asked to leave their name off it.",
      }),
      h(
        "label",
        { class: "f" },
        "Play name",
        h("input", {
          type: "text",
          maxLength: 80,
          value: mine.title ?? sent.title,
          oninput: (/** @type {any} */ e) => mine.title = e.target.value,
        }),
      ),
      h(
        "label",
        { class: "f" },
        "Your answer to the player",
        h("textarea", {
          rows: 3,
          maxLength: 500,
          value: mine.answer || "",
          oninput: (/** @type {any} */ e) => mine.answer = e.target.value,
        }),
      ),
      h(
        "div",
        { class: "row wrap" },
        h("button", { class: "btn primary", text: "Add to our plays", onclick: () => answer(sent, true) }),
        h("button", { class: "btn", text: "Not right now", onclick: () => answer(sent, false) }),
      ),
    ];
  };
  return h(
    "section",
    { class: "panel", id: "suggested-plays" },
    h("h2", { text: "Plays from players" }),
    h("p", { class: "sub", text: "Once a play is added, you can edit it in the list below." }),
    rows.map((sent) => opened(sent, playView, ...fields(sent))),
  );
}

/** @param {Options} options */
export const suggestedPlays = (options) => (isStaff() ? waitingList(options) : mineList(options));
