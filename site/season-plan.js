// @ts-check
// Season plan (#season-plan, coaches and admins): what the team works on each month of a year, next to that month's
// tournaments, events and practice plans. Loaded when it opens. The database keeps it (20270105230000_season_plan.sql).
import { ask, modal, S } from "./app-state.js?v=__BUILD__";
import { forFocus } from "./home-focus.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { picker, TIER_NAMES } from "./practice-plan.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, h, pacificDate, plural } from "./view-helpers.js?v=__BUILD__";

const noon = (day) => Date.parse(day + "T12:00:00-08:00");
const monthName = (day) => F(noon(day), { month: "long" });
const dayName = (day) => F(noon(day), { month: "short", day: "numeric" });
const dates = (d) => dayName(d.starts_on) + (d.ends_on === d.starts_on ? "" : " to " + dayName(d.ends_on));

let data = null;
export async function readSeason(year) {
  const [now, month] = pacificDate(S.now).split("-").map(Number);
  // In December, coaches are planning the next season.
  const shown = Number(year) || (month === 12 ? now + 1 : now);
  const [months, team, checklist] = await Promise.all([
    rpc("coach_season_plan", { p_year: shown }),
    rpc("coach_team_skills"),
    rpc("my_skills"),
  ]);
  data = { year: shown, months, team, skills: checklist.skills };
}

export function seasonPage(act) {
  const { year, months } = data;
  const past = (m) => m.month.slice(0, 7) < pacificDate(S.now).slice(0, 7);
  const over = months.filter(past), ahead = months.filter((m) => !past(m));
  return [
    h("a", { href: "#coach/plan", class: "link", text: "← Plan practices" }),
    h("h2", { class: "page-title", text: year + " season plan" }),
    h("p", { class: "sub", text: "Plan what the team works on each month of the season." }),
    h(
      "nav",
      { class: "row between", "aria-label": "Season" },
      [year - 1, year + 1].map((y) => h("a", { class: "btn sm", href: "#season-plan/" + y, text: String(y) })),
    ),
    teamPanel(),
    ...ahead.map((m) => monthPanel(m, act)),
    over.length
      ? h(
        "details",
        { open: !ahead.length },
        h("summary", { text: "Earlier in " + year + " (" + over.length + ")" }),
        h("div", { class: "season-past" }, over.map((m) => monthPanel(m, act))),
      )
      : null,
  ];
}

const titleOf = (id) => data.skills.find((s) => s.id === id)?.title;
// The skills most of the team hasn't got yet. Skills almost everyone is comfortable with stay off the list.
function teamPanel() {
  const top = data.team.map((r) => ({ ...r, still: r.not_yet + r.working })).filter((r) => r.still * 2 >= r.rated)
    .sort((a, b) => b.still / b.rated - a.still / a.rated || b.not_yet / b.rated - a.not_yet / a.rated).slice(0, 5);
  return h(
    "section",
    { class: "panel", id: "team-skills" },
    h("h2", { text: "What the team is still learning" }),
    h("p", { class: "sub", text: "From the skills checklists of players here in the last 90 days." }),
    top.length
      ? h(
        "div",
        { class: "list" },
        top.map((r) =>
          h(
            "div",
            { class: "li" },
            skillLine(titleOf(r.skill_id), r.still + " of " + r.rated + " aren't comfortable with it yet"),
          )
        ),
      )
      : h("div", {
        class: "empty",
        text: data.team.length
          ? "Most players are comfortable with every skill they rated."
          : "A skill shows here once 5 players have rated themselves on it.",
      }),
  );
}

function monthPanel(m, act) {
  const home = forFocus(m);
  const name = monthName(m.month), empty = !m.focus && !m.skills.length && !m.note;
  return h(
    "section",
    { class: "panel season-month", id: "month-" + m.month.slice(0, 7) },
    h(
      "div",
      { class: "row between" },
      h("h2", { text: name }),
      h("button", {
        class: "btn sm",
        text: empty ? "Plan" : "Edit",
        "aria-label": (empty ? "Plan " : "Edit ") + name,
        onclick: () => editMonth(m, act),
      }),
    ),
    h("p", {
      class: "sub",
      text: m.practices ? plural(m.practices, "practice") + ", " + m.planned + " with a plan" : "No practices yet",
    }),
    m.dates.length
      ? h(
        "ul",
        { class: "season-dates" },
        m.dates.map((d) => h("li", {}, d.tournament ? h("b", { text: d.title }) : d.title, ", " + dates(d))),
      )
      : null,
    m.focus ? h("p", {}, h("b", { text: "Focus: " }), m.focus) : null,
    m.skills.length
      ? h(
        "div",
        { class: "list" },
        m.skills.map((id) =>
          h(
            "div",
            { class: "li" },
            skillLine(titleOf(id), inPlans(m, id)),
          )
        ),
      )
      : null,
    home.length ? h("p", {}, h("b", { text: "At home: " }), home.map((id) => EXERCISES[id].name).join(" and ")) : null,
    m.note ? h("div", { class: "note" }, h("b", { text: "Note for the PDC and admins" }), m.note) : null,
  );
}
const skillLine = (title, text) => h("div", {}, h("b", { text: title }), h("small", { text }));
const inPlans = (m, id) =>
  m.covered[id] ? "in " + plural(m.covered[id], "practice plan") : "not in a practice plan yet";

function editMonth(m, act) {
  const name = monthName(m.month);
  const focus = h("textarea", { rows: 2, maxLength: 200, value: m.focus });
  const note = h("textarea", { rows: 3, maxLength: 500, value: m.note });
  const skills = picker(
    "Skills",
    data.skills.map((s) => ({ id: s.id, title: s.title, group: TIER_NAMES[s.tier] })),
    m.skills,
    {
      most: 6,
      hint: "Up to 6 skills. They come first when someone plans a practice in " + name +
        ". Players get two at-home exercises that match.",
      open: true,
    },
  );
  const now = () => ({ focus: focus.value.trim(), skills: skills.picked, note: note.value.trim() });
  const before = JSON.stringify(now());
  const close = modal([
    h("h3", { text: name + " " + data.year }),
    h(
      "label",
      { class: "f" },
      "What we're working on",
      focus,
      h("small", { class: "muted", text: "Players with a spot see this on their practice." }),
    ),
    skills.el,
    h(
      "label",
      { class: "f" },
      "Note for the PDC and admins",
      note,
      h("small", { class: "muted", text: "Players don't see this." }),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn ghost",
        text: "Cancel",
        onclick: async () => {
          if (
            JSON.stringify(now()) !== before &&
            !(await ask(
              "Leave without saving?",
              "This month has changes that aren't saved.",
              "Leave",
              false,
              "Keep editing",
            ))
          ) return;
          close();
        },
      }),
      h("button", {
        class: "btn primary",
        text: "Save month",
        onclick: () =>
          act(async () => {
            await rpc("coach_save_season_month", { p_month: m.month, p_plan: now() });
            close();
          }, name + " saved."),
      }),
    ),
  ]);
}
