// @ts-check
// The award jar (#award-jar): players write down things that deserve an award all year. Admins can read the notes at any
// time, and coaches in December and January, to choose the season superlatives. An admin switches this on in Setup, Features
// (20270105016000_award_jar.sql, 20270105019000_award_jar_history.sql).
import { ask, backToTeam, featureOn, isStaff, S } from "./app-state.js?v=__BUILD__";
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

// Notes from an earlier year, folded away.
function pastNotes(title, notes, act) {
  return h(
    "details",
    { class: "past-notes", "data-k": "jar:" + title },
    h("summary", { text: title }),
    h("div", { class: "list" }, notes.map((n) => noteRow(n, act))),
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
      text: "Keep it kind.",
    }),
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit", text: "Add to the jar" })),
  );
}

export function awardJarPage(feed, act) {
  const top = [
    backToTeam(),
    h("h2", { class: "page-title", text: "Award jar" }),
    featureOn("superlatives")
      ? h("a", { class: "link", href: "#superlatives", text: "Vote for season superlatives →" })
      : null,
  ];
  const empty = (text) => h("div", { class: "empty", text });
  if (!feed) return [...top, empty("The award jar isn't open right now.")];
  if (!feed.can_add) return [...top, empty("This opens after your first practice.")];
  const mine = feed.mine.filter((n) => n.season === feed.season);
  const myYears = [...new Set(feed.mine.map((n) => n.season))].filter((y) => y !== feed.season).sort((a, b) => b - a);
  const seasons = isStaff() ? feed.seasons || [] : [];
  const past = seasons.filter((s) => s.season < feed.reading);
  return [
    ...top,
    ...explain(
      "When something at practice deserves an award, write it down here.",
      "The notes are used to pick the end-of-year awards, and are shown without your name. You can remove your notes at any time. Notes from past years are kept.",
    ),
    form(act),
    feed.mine.length
      ? h(
        "section",
        { class: "panel", id: "my-jar-notes" },
        h("h3", { text: "Your notes" }),
        mine.length ? h("div", { class: "list" }, mine.map((n) => noteRow(n, act))) : null,
        myYears.map((y) => pastNotes("Your notes from " + y, feed.mine.filter((n) => n.season === y), act)),
      )
      : null,
    ...seasons.filter((s) => s.season >= feed.reading).map((s) => jarNotes(s, act)),
    feed.seasons && isStaff() && featureOn("superlatives", S.settings)
      ? h("div", { class: "row" }, h("a", { class: "btn", href: "#superlatives", text: "Choose the awards" }))
      : null,
    past.length
      ? h(
        "section",
        { class: "panel jar-notes", id: "jar-history" },
        h("h3", { text: "Past years" }),
        past.map((s) => pastNotes("Players' notes from " + s.season, s.notes, act)),
      )
      : null,
  ].filter(Boolean);
}
