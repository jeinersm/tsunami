// @ts-check
// The hundredth practice: the club hands the player a cap at the pool. The player says first, in private, whether they
// want it in front of everyone (Practices, then Account). Coaches see who is close in the attendance report, and who
// gets a cap today at check-in. An admin switches this on in Setup, Features (20270106030000_hundredth_practice_cap.sql).
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

const ANSWERS = [["fuss", "In front of everyone"], ["quiet", "Quietly"], ["none", "No cap"]];
const save = (act, answer) =>
  act(() => rpc("set_my_hundredth_cap", { p_answer: answer }), "Saved. Only coaches can see your answer.");

// Practices: asks once, and is gone after any answer. Null when there is nothing to ask.
export async function readQuestion(act) {
  const mine = await rpc("my_hundredth_cap");
  if (!mine.ask) return null;
  return () =>
    h(
      "div",
      { class: "need again", id: "hundredth", "data-k": "hundredth" },
      h(
        "div",
        {},
        h("b", { text: "You've been to " + plural(mine.practices, "practice") + "." }),
        " ",
        h("span", {
          text: (mine.practices < 100 ? "At 100, a coach hands you a cap" : "A coach has a cap for you") +
            " at the pool. How would you like to get it? Only coaches see your answer.",
        }),
      ),
      h(
        "div",
        { class: "row" },
        ANSWERS.map(([key, text]) => h("button", { class: "btn sm", text, onclick: () => save(act, key) })),
      ),
    );
}

// Account: the same choice, for as long as it can still change.
export async function readChoice(act) {
  const mine = await rpc("my_hundredth_cap");
  if (!mine.open) return null;
  return () =>
    h(
      "section",
      { class: "panel", id: "hundredth" },
      h("h2", { text: "Your 100th practice" }),
      h("p", { class: "muted", text: "A coach hands you a cap at the pool. Only coaches see your answer." }),
      h(
        "label",
        { class: "f" },
        "How you'd like to get it",
        h(
          "select",
          { onchange: (e) => e.target.value && save(act, e.target.value) },
          mine.answer ? null : h("option", { value: "", text: "Choose one", selected: true }),
          ANSWERS.map(([value, text]) => h("option", { value, text, selected: mine.answer === value })),
        ),
      ),
    );
}

// Null when it couldn't be loaded.
export const readCaps = (practice) => rpc("staff_hundredth_caps", { p_practice: practice || null }).catch(() => null);

const give = (act, person, given) =>
  act(
    () => rpc("staff_give_hundredth_cap", { p_user: person.user_id, p_given: given }),
    given ? "Marked as given." : "Marked as not given.",
  );

const TODAY = {
  fuss: "They'd like their cap in front of everyone.",
  quiet: "They'd like their cap quietly.",
};
// Check-in: who gets a cap at this practice.
export const capsToday = (people, act) =>
  (people || []).map((r) =>
    h(
      "div",
      { class: "need again", "data-k": "cap:" + r.user_id },
      h(
        "div",
        {},
        h("b", { text: r.name + (r.practices < 100 ? ": 100th practice" : ": cap for 100 practices") }),
        " ",
        h("span", { text: TODAY[r.answer] || "They haven't answered. Ask them in private first." }),
      ),
      h("button", {
        class: "btn sm",
        text: "Cap given",
        "aria-label": "Cap given to " + r.name,
        onclick: () => give(act, r, true),
      }),
    )
  );

const WISH = { fuss: "In front of everyone", quiet: "Quietly" };
// The attendance report: who is close, and who has their cap.
export function capsPanel(people, act) {
  const line = (r) =>
    [
      plural(r.practices, "practice"),
      r.given_at ? "Cap given " + shortDate(Date.parse(r.given_at)) : WISH[r.answer] || "Not answered yet",
      !r.given_at && r.next_at
        ? (r.practices < 100 ? "100th: " : "Next: ") + shortDate(Date.parse(r.next_at)) + ", " + r.next_title
        : null,
    ].filter(Boolean).join(" · ");
  return h(
    "section",
    { class: "panel", id: "hundredth-caps" },
    h("h2", { text: "Caps for 100 practices" }),
    explain(
      "Players with 90 or more, until 60 days after their 100th.",
      "TeamUp practices count. The app asks each player how they'd like to get their cap. Players who said no cap aren't listed, and neither are players who turned milestones off and weren't asked.",
    ),
    !people
      ? h("div", { class: "empty", text: "Couldn't load this list. Check your connection and reload the page." })
      : people.length
      ? h(
        "div",
        { class: "list" },
        people.map((r) =>
          h(
            "div",
            { class: "li" },
            h("div", {}, h("b", { text: r.name }), h("small", { text: line(r) })),
            r.practices < 99 ? null : h("button", {
              class: "btn sm",
              text: r.given_at ? "Undo" : "Cap given",
              "aria-label": (r.given_at ? "Undo: cap given to " : "Cap given to ") + r.name,
              onclick: () => give(act, r, !r.given_at),
            }),
          )
        ),
      )
      : h("div", { class: "empty", text: "No one is close to 100 right now." }),
  );
}
