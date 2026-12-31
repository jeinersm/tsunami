// @ts-check
// Coach tools, Setup, Cohort days: what a cohort's day means for everyone else, and marking a run of practices for one
// cohort. The rule is in the database (20270104010000_cohort_days.sql).
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { COHORTS, explain, fill, h, pacificDate, plural } from "./view-helpers.js?v=__BUILD__";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// What was typed but not saved yet, kept when the page draws itself again (after an error, for example).
/** @type {{ rule: string, hours: string } | null} */
let draft = null;
/** @type {{ cohort: string, from: string, through: string, days: Set<number> } | null} */
let marking = null;

// Active players nobody has put in a cohort: a limited day keeps them out.
/** @type {{ active: number, names: string[] } | null} */
let missing = null;

function playersWithoutCohort() {
  const box = h("div", { class: "muted", id: "c_no_cohort" });
  const draw = () => {
    if (!missing) return fill(box, h("p", { text: "Counting active players without a cohort…" }));
    const { active, names } = missing;
    fill(
      box,
      h("p", {
        text: names.length
          ? names.length + " of " + plural(active, "active player") + (names.length === 1 ? " has" : " have") +
            " no cohort, so they can't sign up on a day for one cohort only."
          : active
          ? "Every active player has a cohort."
          : "No active players yet.",
      }),
      names.length
        ? h(
          "details",
          {},
          h("summary", { text: "See who" }),
          h("p", { text: names.join(", ") }),
          h("p", { text: "Active players have a membership, or a practice in the last 60 days or coming up." }),
        )
        : null,
    );
  };
  draw();
  rpc("coach_players_without_cohort").then((found) => {
    missing = found;
    draw();
  }).catch(() => {
    if (!missing) fill(box, h("p", { text: "Couldn't count the players without a cohort. Reload to try again." }));
  });
  return box;
}

export function cohortDaysPanel(settings, { act, radios }) {
  let { rule, hours } = draft ??
    { rule: settings.cohort_days || "any", hours: String(settings.cohort_first_hours ?? 48) };
  const run = marking ??= { cohort: "", from: pacificDate(Date.now()), through: "", days: new Set() };
  const wait = h(
    "label",
    { class: "f", hidden: rule !== "first" },
    "Open to everyone (hours before the practice)",
    h("input", {
      id: "c_cohort_hours",
      type: "number",
      min: 0,
      max: 336,
      value: hours,
      oninput: (e) => {
        hours = e.target.value;
        draft = { rule, hours };
      },
    }),
  );
  const date = (label, key, id) =>
    h(
      "label",
      { class: "f" },
      label,
      h("input", {
        id,
        type: "date",
        value: run[key],
        oninput: (e) => {
          run[key] = e.target.value;
        },
      }),
    );
  return h(
    "section",
    { class: "panel", id: "cohort-days" },
    h("h2", { text: "Cohort days" }),
    explain(
      "Choose who can sign up when a practice is for one cohort.",
      "Admins, the practice's lead and anyone invited to it can always sign up. A player with no cohort is treated like everyone outside the cohort. The PDC and admins can still add walk-ins, and spots and waitlist places people already have stay theirs. Set a player's cohort on the Check-in screen.",
    ),
    radios(
      "cohort_days",
      "Who can sign up on a cohort's day",
      [
        ["any", "No limit: the card names the cohort, and anyone can sign up"],
        ["first", "That cohort first, then everyone"],
        ["only", "That cohort only"],
      ],
      rule,
      (value) => {
        rule = value;
        draft = { rule, hours };
        wait.hidden = rule !== "first";
      },
    ),
    wait,
    playersWithoutCohort(),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save cohort days",
        onclick: () =>
          act(async () => {
            const n = Math.round(+hours);
            if (rule === "first" && (hours.trim() === "" || !(n >= 0 && n <= 336))) {
              throw fieldError("Enter 0 to 336 hours.", "c_cohort_hours");
            }
            await q(
              sb.from("settings").update(
                rule === "first" ? { cohort_days: rule, cohort_first_hours: n } : { cohort_days: rule },
              ).eq("id", 1),
            );
            draft = null;
          }, "Saved."),
      }),
    ),
    h("h3", { text: "Mark a run of practices" }),
    h("p", {
      class: "muted",
      text:
        "Changes every practice already on the schedule for these days. You can also set one when you edit a practice.",
    }),
    h(
      "label",
      { class: "f" },
      "Cohort",
      h(
        "select",
        {
          id: "c_cohort",
          onchange: (e) => {
            run.cohort = e.target.value;
          },
        },
        h("option", { value: "", text: "Not a cohort day" }),
        Object.entries(COHORTS).map(([value, text]) => h("option", { value, text, selected: value === run.cohort })),
      ),
    ),
    h(
      "fieldset",
      { class: "multi" },
      h("legend", { text: "Days of the week" }),
      h(
        "div",
        { class: "row wrap" },
        DAYS.map((text, i) =>
          h(
            "label",
            { class: "check" },
            h("input", {
              type: "checkbox",
              checked: run.days.has(i + 1),
              onchange: (e) => {
                if (e.target.checked) run.days.add(i + 1);
                else run.days.delete(i + 1);
              },
            }),
            h("span", { text }),
          )
        ),
      ),
    ),
    h("div", { class: "grid2" }, date("From", "from", "c_cohort_from"), date("Through", "through", "c_cohort_through")),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Mark practices",
        onclick: () =>
          act(async () => {
            if (!run.days.size) throw fieldError("Pick one or more weekdays.", "Days of the week");
            if (!run.from) throw fieldError("Choose a first day.", "c_cohort_from");
            if (!run.through) throw fieldError("Choose a last day.", "c_cohort_through");
            const changed = await rpc("coach_set_cohort_days", {
              p_cohort: run.cohort || null,
              p_from: run.from,
              p_through: run.through,
              p_weekdays: [...run.days].sort(),
            });
            marking = null;
            return changed;
          }, (n) => plural(n, "practice") + " changed."),
      }),
    ),
  );
}
