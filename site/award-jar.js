// @ts-check
// The award jar (#award-jar): players write down things that deserve an award all year. Admins can read the notes at any
// time, and coaches in December and January, to choose the season superlatives. An admin switches this on in Setup, Features
// (20270104080000_award_jar.sql).
import { ask, featureOn, isStaff, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h } from "./view-helpers.js?v=__BUILD__";

// Null while the feature is off.
export async function readAwardJar() {
  try {
    return await rpc("award_jar_feed");
  } catch (e) {
    if (/are off/.test(e.message)) return null;
    throw e;
  }
}

function noteRow(note, act, buttons) {
  return h(
    "div",
    { class: "li" },
    h("div", {}, note.title ? h("b", { text: note.title }) : null, h("div", { text: note.note })),
    h(
      "div",
      { class: "row" },
      buttons,
      h("button", {
        class: "btn sm ghost",
        type: "button",
        text: "Remove",
        "aria-label": "Remove " + (note.title || note.note),
        onclick: async () => {
          if (await ask("Remove this note?", "The note will be deleted.", "Remove", true)) {
            act(() => rpc("remove_award_note", { p_id: note.id }), "Note removed.");
          }
        },
      }),
    ),
  );
}

// Everyone's notes from one season, for the admins and coaches who can read them now. onUse (superlatives.js) puts a suggested name on the list of awards.
export function jarNotes({ season, notes }, act, onUse = null) {
  return h(
    "section",
    { class: "panel jar-notes", id: "jar-notes-" + season },
    h("h3", { text: (onUse ? "Award jar notes from " : "Players' notes from ") + season }),
    h("p", {
      class: "muted",
      text: "Keep players' names out of the award titles.",
    }),
    notes.length
      ? h(
        "div",
        { class: "list" },
        notes.map((n) =>
          noteRow(
            n,
            act,
            onUse && n.title
              ? h("button", {
                class: "btn sm",
                type: "button",
                text: "Add award",
                "aria-label": "Add award " + n.title,
                onclick: () => onUse(n.title),
              })
              : null,
          )
        ),
      )
      : h("div", { class: "empty", text: "The jar is empty." }),
  );
}

// What someone typed, kept while the page redraws around a save.
let draft = { note: "", title: "" };
addEventListener("hashchange", () => {
  draft = { note: "", title: "" };
});
function form(act) {
  const field = (label, name, input) => {
    input.value = draft[name];
    input.addEventListener("input", () => {
      draft[name] = input.value;
    });
    return h("label", { class: "f" }, label, input);
  };
  return h(
    "form",
    {
      class: "panel",
      id: "jar-form",
      onsubmit: (e) => {
        e.preventDefault();
        act(async () => {
          await rpc("add_award_note", { p_note: draft.note, p_title: draft.title });
          draft = { note: "", title: "" };
        }, "Your note is in the jar.");
      },
    },
    field(
      "What happened",
      "note",
      h("textarea", { rows: 3, maxLength: 280, required: true, placeholder: "Sang opera from the goal all practice" }),
    ),
    field(
      "Award name (optional)",
      "title",
      h("input", { type: "text", maxLength: 60, placeholder: "The Valkyrie Crier" }),
    ),
    h("p", {
      class: "muted",
      text: "Keep it kind. Admins can read notes at any time, and coaches in December and January.",
    }),
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit", text: "Add to the jar" })),
  );
}

export function awardJarPage(feed, act) {
  const top = [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h2", { class: "page-title", text: "Award jar" }),
  ];
  const empty = (text) => h("div", { class: "empty", text });
  if (!feed) return [...top, empty("The award jar isn't open right now.")];
  if (!feed.can_add) return [...top, empty("This opens after your first practice.")];
  return [
    ...top,
    ...explain(
      "When something at practice deserves an award, write it down here.",
      "Admins can read the notes at any time. Coaches can read them in December and January. They use the notes to pick the end-of-year awards, and see them without the writer's name. You can remove your notes at any time. All notes from the year are deleted after January 31.",
    ),
    form(act),
    feed.mine.length
      ? h(
        "section",
        { class: "panel", id: "my-jar-notes" },
        h("h3", { text: "Your notes" }),
        h("div", { class: "list" }, feed.mine.map((n) => noteRow(n, act))),
      )
      : null,
    ...(isStaff() ? feed.seasons || [] : []).map((s) => jarNotes(s, act)),
    feed.seasons && isStaff() && featureOn("superlatives", S.settings)
      ? h("div", { class: "row" }, h("a", { class: "btn", href: "#superlatives", text: "Choose the awards" }))
      : null,
  ].filter(Boolean);
}
