// @ts-check
// Account: the positions a player plays, and whether they'd look after someone new. Whoever makes teams uses the answers.
import { explained } from "./blessing.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const CHOICES = {
  set: "I play set",
  hole_d: "I play hole D",
  lefty: "I'm left-handed",
  goal: "I'm happy to play goal",
  welcome: "I'll look after someone at their first practice",
};

// What's checked and not saved yet, so a redraw of the page doesn't undo it.
/** @type {{ uid: string, picks: Record<string, boolean> } | null} */
let draft = null;

/** @param {string} uid */
export async function readPositionsPanel(uid) {
  const saved = await rpc("my_positions");
  if (draft?.uid !== uid) draft = null;
  return (act) => {
    const now = { ...saved, ...draft?.picks };
    const save = () =>
      act(async () => {
        await rpc("save_my_positions", {
          p_set: now.set,
          p_hole_d: now.hole_d,
          p_lefty: now.lefty,
          p_goal: now.goal,
          p_welcome: now.welcome,
        });
        draft = null;
      }, "Your positions are saved.");
    return h(
      "section",
      { class: "panel", id: "my-positions" },
      h("h2", { text: "Your positions" }),
      h("p", { class: "sub", text: "These help us make even teams at practice." }),
      Object.entries(CHOICES).map(([key, label]) =>
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: !!now[key],
            onchange: (e) => {
              now[key] = e.target.checked;
              draft = { uid, picks: { ...draft?.picks, [key]: now[key] } };
            },
          }),
          " " + label,
        )
      ),
      h(
        "small",
        { class: "muted" },
        "Looking after someone new makes you part of ",
        explained("the blessing"),
        ". We'll put you on the same team as them.",
      ),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Save positions", onclick: save })),
    );
  };
}
