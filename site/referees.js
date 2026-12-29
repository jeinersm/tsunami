// @ts-check
// Check-in, Teams: who is learning to referee and who can mentor them, and how long to play so every team gets the same
// time. An admin switches this on in Setup, Features.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const LEVELS = [["", "No level"], ["trainee", "Learning to ref"], ["mentor", "Mentor ref"]];
const nameOf = (s) => (s.first_name + " " + s.last_name).trim();

// With three or more teams each quarter is a different pair, so everyone plays two of them.
export function quarterPlan(minutes, teams) {
  if (!(minutes > 0) || !(teams >= 2)) return "";
  const quarters = teams === 2 ? 4 : teams, each = Math.floor(minutes / quarters);
  if (!each) return "";
  return quarters + " quarters of " + plural(each, "minute") + ". " +
    (teams === 2 ? "Both teams play all of them." : "Each team plays 2 of them.");
}

export function createReferees({ act, render }) {
  let minutes = "40", teams = null, picked = "", level = "trainee";
  const read = async (c, p) => {
    c.referees = Object.fromEntries(
      (await rpc("staff_referees", { p_practice: p.id })).map((r) => [r.user_id, r.level]),
    );
  };

  function panel(p, c, going) {
    if (c.referees === undefined) {
      c.referees = null;
      read(c, p).catch(() => c.referees = false).then(() => render());
    }
    if (!c.referees) {
      return h(
        "section",
        { class: "panel", id: "referees" },
        h("h2", { text: "Referees" }),
        h("div", {
          class: "empty",
          text: c.referees === false ? "Couldn't load the referee levels. Reload the page to try again." : "Loading…",
        }),
      );
    }
    const at = (k) => going.filter((s) => c.referees[s.user_id] === k);
    const mentors = at("mentor"), trainees = at("trainee");
    const line = (label, people) =>
      h("div", { class: "li" }, h("b", { text: label }), h("span", { text: people.map(nameOf).join(", ") || "None" }));
    const answer = h("p", { role: "status" });
    const work = () => answer.textContent = quarterPlan(+minutes, +(teams ?? c.count ?? 2));
    const number = (label, value, max, set) =>
      h(
        "label",
        { class: "f" },
        label,
        h("input", {
          type: "number",
          inputmode: "numeric",
          min: 1,
          max,
          value,
          oninput: (e) => {
            set(e.target.value);
            work();
          },
        }),
      );
    work();
    return h(
      "section",
      { class: "panel", id: "referees" },
      h("h2", { text: "Referees" }),
      h("div", { class: "list" }, line("Mentor refs", mentors), line("Learning to ref", trainees)),
      mentors.length && trainees.length
        ? h(
          "p",
          {},
          h("b", { text: "Pairs: " }),
          trainees.map((s, i) => nameOf(s) + " with " + nameOf(mentors[i % mentors.length])).join(", ") + ".",
        )
        : null,
      h(
        "div",
        { class: "grid2" },
        h(
          "label",
          { class: "f" },
          "Player",
          h(
            "select",
            {
              onchange: (e) => {
                picked = e.target.value;
                level = c.referees[picked] || "trainee";
                render();
              },
            },
            h("option", { value: "", text: "Pick a player…" }),
            going.map((s) => h("option", { value: s.user_id, text: nameOf(s), selected: s.user_id === picked })),
          ),
        ),
        h(
          "label",
          { class: "f" },
          "Referee level",
          h("select", {
            onchange: (e) => {
              level = e.target.value;
            },
          }, LEVELS.map(([value, text]) => h("option", { value, text, selected: value === level }))),
        ),
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save level",
          disabled: !going.some((s) => s.user_id === picked),
          onclick: () =>
            act(async () => {
              await rpc("staff_set_referee", { p_user: picked, p_level: level || null });
              await read(c, p);
            }, "Referee level saved."),
        }),
      ),
      h("h3", { text: "Equal quarters" }),
      h(
        "div",
        { class: "grid2" },
        number("Scrimmage minutes", minutes, 240, (x) => minutes = x),
        number("Teams", teams ?? c.count ?? 2, 6, (x) => teams = x),
      ),
      answer,
    );
  }
  return { panel };
}
