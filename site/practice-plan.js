// @ts-check
// Plan for tonight: one page with everything a coach planned for a practice,
// and the dialog where the coach puts it together. Loaded when either opens. The database keeps the plan
// (coach_save_plan) and says who sees what (my_plays); the sets and drills themselves are in swim-sets.js.
import { ask, featureOn, isPast, isStaff, label, modal, S, typeNames } from "./app-state.js?v=__BUILD__";
import { deckTimer } from "./deck-timer.js?v=__BUILD__";
import { STATUSES } from "./skills.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { PLAN_ITEMS, setCard } from "./swim-sets.js?v=__BUILD__";
import { F, getAppCtx, h, ms, plural, typePicker, whenText } from "./view-helpers.js?v=__BUILD__";

const day = (p) => F(p.start, { weekday: "long", month: "short", day: "numeric" });
const playsOf = (data, p) => (data.plans[p.id] || []).map((id) => data.plays.find((x) => x.id === id)).filter(Boolean);

// Plans to start from, for what the team works on most. Copying one fills in the coach's dialog, where it can be
// changed. A play is found by its name in the club's playbook, and left out if it isn't there.
const STARTERS = [
  {
    name: "6-on-5",
    skills: ["int-drop-manup", "comp-6on5"],
    sets: ["rec-warm-up", "drill-triangle", "drill-post-to-post"],
    plays: ["6 on 5: 6 in", "6 on 5: 1 in"],
    minutes: {
      "rec-warm-up": 15,
      "drill-triangle": 10,
      "drill-post-to-post": 15,
      "6 on 5: 6 in": 20,
      "6 on 5: 1 in": 20,
    },
    note: "6-on-5 today. Know your spot in the 4-2 before you get in.",
  },
  {
    name: "Passing under pressure",
    skills: ["int-pressure-pass", "int-contact-legs"],
    sets: ["rec-ball-legs", "drill-3s", "drill-monkey", "drill-counter"],
    plays: [],
    minutes: { "rec-ball-legs": 10, "drill-3s": 10, "drill-monkey": 20, "drill-counter": 20 },
    note: "Passing under pressure today. Change partners each round so you face different defenders.",
  },
];
const total = (minutes) => Object.values(minutes || {}).reduce((sum, n) => sum + n, 0);

/* ---------- the page ---------- */
let clock = null; // the open deck timer, kept while the page redraws around it
let info = null; // who leads it, the pool's notes and the month's focus
export async function readPlan(practice, settings, summaries) {
  const [plays, planPractice, saved, rows] = await Promise.all([rpc("my_plays"), practice, settings, summaries]);
  info = rows?.[0];
  return { plays, planPractice, settings: saved };
}
export function planPage(act) {
  const p = S.planPractice, data = S.plays, session = data.sessions?.[p?.id];
  const back = h("a", { href: p ? "#practice-" + p.id : "#practices", class: "link", text: "← Practices" });
  if (!p) {
    return [back, h("div", { class: "empty", text: "That session isn't in the list anymore. Pick another one." })];
  }
  const skills = session?.skills || [], plays = playsOf(data, p);
  const items = (session?.sets || []).map((id) => PLAN_ITEMS.find((x) => x.id === id)).filter(Boolean);
  const edit = isStaff() && !isPast(p) && !p.cancelled && featureOn("practice_plans");
  const empty = !session && !plays.length;
  const minutes = session?.minutes || {}, planned = total(minutes);
  if (clock?.practice !== p.id) clock = null;
  return [
    back,
    h("h2", { class: "page-title", text: "Practice plan" }),
    h("p", { class: "sub", text: label(p) + ", " + day(p) + ", " + whenText(p) }),
    p.cancelled ? h("div", { class: "banner bad", text: "This practice was canceled." }) : null,
    p.types.length ? h("p", { class: "sub", id: "plan-types", text: typeNames(p).join(" · ") }) : null,
    info?.lead_name ? h("p", { class: "sub", id: "plan-lead", text: "Led by " + info.lead_name }) : null,
    info?.deck_notes ? h("div", { class: "msg info" }, h("b", { text: "At the pool" }), info.deck_notes) : null,
    info?.focus
      ? h("div", { class: "msg info" }, h("b", { text: F(p.start, { month: "long" }) + " focus" }), info.focus)
      : null,
    edit
      ? h("button", {
        class: "btn" + (empty ? " primary" : ""),
        text: empty ? "Make a plan" : "Edit plan",
        onclick: () => choosePlan(p, act),
      })
      : null,
    empty ? h("div", { class: "empty", text: "No plan for this practice yet." }) : null,
    session?.note ? h("div", { class: "note" }, h("b", { text: "Coach note" }), session.note) : null,
    planned ? h("p", { class: "sub", id: "plan-minutes", text: plural(planned, "minute") + " planned" }) : null,
    skills.length
      ? h(
        "section",
        { class: "panel", id: "plan-focus" },
        h("h2", { text: "Focus" }),
        p.start <= S.now ? h("p", { class: "sub", text: "How did it go? This updates your skills checklist." }) : null,
        skills.map((s) => focusCard(s, p, act)),
      )
      : null,
    items.length
      ? h(
        "section",
        { class: "panel sets-panel", id: "plan-sets" },
        h("h2", { text: "Sets and drills" }),
        items.map((s) => setCard(s, undefined, minutes[s.id])),
      )
      : null,
    plays.length
      ? h(
        "section",
        { class: "panel", id: "plan-plays" },
        h("h2", { text: "Plays" }),
        h(
          "nav",
          { class: "play-list", "aria-label": "Plays" },
          plays.map((x) =>
            h(
              "a",
              { class: "play-link", href: "#plays/" + x.id },
              h("b", { text: x.title }),
              minutes[x.id] ? h("small", { text: minutes[x.id] + " min" }) : null,
            )
          ),
        ),
      )
      : null,
    clock?.el || (empty ? null : h("button", {
      class: "btn",
      text: "Deck timer",
      onclick: () => {
        const el = deckTimer({
          onClose: () => {
            clock = null;
            getAppCtx().render();
          },
        });
        clock = { practice: p.id, el };
        getAppCtx().render();
      },
    })),
  ];
}
// One tap once the practice has started: the same three answers as on the skills checklist.
const focusCard = (s, p, act) =>
  h(
    "article",
    { class: "skill-card" },
    h("h3", { text: s.title }),
    h("p", { class: "muted", text: s.summary }),
    p.start <= S.now
      ? h(
        "div",
        { class: "row skill-status", role: "group", "aria-label": "Status for " + s.title },
        STATUSES.map(([key, text]) =>
          h("button", {
            class: "btn sm",
            text,
            "aria-pressed": String(s.status === key),
            onclick: () => act(() => rpc("set_my_skill_status", { p_skill: s.id, p_status: key }), "Saved."),
          })
        ),
      )
      : null,
  );

/* ---------- the coach's dialog ---------- */
// A list to tick, in the order it will run.
// With minutes, each part that is picked gets a box for its time.
/** @param {{ most?: number, hint?: string, open?: boolean, minutes?: Record<string, number>,
 * changed?: () => void }} [opts] */
function picker(name, list, chosen, opts = {}) {
  const { most, hint, open, minutes, changed } = opts;
  const picked = chosen.filter((id) => list.some((x) => x.id === id));
  const count = h("span", { class: "chip" });
  const rows = list.map((x) => {
    const order = h("span", { class: "chip" });
    const box = h("input", {
      type: "checkbox",
      checked: picked.includes(x.id),
      onchange: () => {
        if (box.checked) picked.push(x.id);
        else picked.splice(picked.indexOf(x.id), 1);
        number();
      },
    });
    const time = minutes && h("input", {
      type: "number",
      min: 1,
      max: 180,
      step: 1,
      inputMode: "numeric",
      placeholder: "min",
      "aria-label": "Minutes for " + x.title,
      value: minutes[x.id] ?? "",
      oninput: () => changed?.(),
    });
    const line = h("label", { class: "check" }, box, h("span", { text: x.title }), order);
    return {
      id: x.id,
      order,
      box,
      group: x.group,
      time,
      el: time ? h("div", { class: "plan-line" }, line, time) : line,
    };
  });
  function number() {
    count.textContent = picked.length ? String(picked.length) : "None";
    for (const row of rows) {
      const n = picked.indexOf(row.id) + 1;
      row.order.hidden = !n;
      row.order.textContent = n;
      row.box.checked = !!n;
      if (row.time) row.time.hidden = !n;
      row.box.disabled = !n && picked.length >= most;
    }
    changed?.();
  }
  const groups = [...new Set(rows.map((r) => r.group))];
  const el = h(
    "details",
    { class: "plan-part", open: open || picked.length > 0 },
    h("summary", {}, name + " ", count),
    h("p", { class: "muted", text: hint }),
    groups.flatMap((g) => [
      g ? h("h4", { class: "eyebrow", text: g }) : null,
      ...rows.filter((r) => r.group === g).map((r) => r.el),
    ]),
  );
  number();
  return {
    el,
    picked,
    // The times of what is picked, by id. A box left empty has none.
    times: () =>
      Object.fromEntries(
        rows.filter((r) => r.time?.value && picked.includes(r.id)).map((r) => [r.id, Number(r.time.value)]),
      ),
    wrong: () => rows.find((r) => r.time && picked.includes(r.id) && !r.time.checkValidity())?.time,
    // Picks these instead.
    use: (ids, times) => {
      picked.splice(0, picked.length, ...ids.filter((id) => list.some((x) => x.id === id)));
      for (const row of rows) if (row.time) row.time.value = times?.[row.id] ?? "";
      if (picked.length) el.open = true;
      number();
    },
  };
}

// The starter plans and the plans of other practices, with a button that copies the chosen one into the dialog.
function copyFrom(others, use) {
  const groups = {
    "Starter plans": STARTERS.map((x) => ({ ...x, text: x.name })),
    "Other practices": others.map((x) => ({
      ...x,
      text: F(ms(x.starts_at), { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + ", " + label(x),
    })),
  };
  const plans = Object.values(groups).flat();
  const select = h(
    "select",
    {},
    Object.entries(groups).map(([name, list]) =>
      list.length
        ? h("optgroup", { label: name }, list.map((x) => h("option", { value: plans.indexOf(x), text: x.text })))
        : null
    ),
  );
  return h(
    "div",
    { class: "plan-copy" },
    h("label", { class: "f" }, "Start from another plan", select),
    h("button", { class: "btn", type: "button", text: "Copy plan", onclick: () => use(plans[Number(select.value)]) }),
  );
}

const TIER_NAMES = {
  recreational: "Recreational Fundamentals",
  intermediate: "Intermediate",
  competitive: "Competitive",
  goalie: "Goalie",
};
export async function choosePlan(p, act) {
  const [data, checklist, others] = await Promise.all([
    rpc("my_plays"),
    rpc("my_skills"),
    rpc("coach_other_plans", { p_practice: p.id }).catch(() => []),
  ]);
  const session = data.sessions?.[p.id];
  const minutes = session?.minutes || {}, length = Math.round((p.end - p.start) / 6e4);
  const sum = h("p", { class: "muted", id: "plan-total", role: "status" });
  let timed = [];
  const addUp = () => {
    const planned = timed.reduce((all, part) => all + total(part.times()), 0);
    sum.textContent = !planned
      ? ""
      : planned > length
      ? planned + " minutes planned, " + (planned - length) + " more than this practice has."
      : planned + " of " + length + " minutes planned.";
  };
  const focus = picker(
    "Focus",
    checklist.skills.map((s) => ({ id: s.id, title: s.title, group: TIER_NAMES[s.tier] })),
    (session?.skills || []).map((s) => s.id),
    { most: 3, hint: "Up to 3 skills. After practice, players can rate themselves on each one." },
  );
  const sets = picker("Sets and drills", PLAN_ITEMS, session?.sets || [], {
    most: 8,
    hint: "Check them in the order you'll run them. Minutes are optional.",
    minutes,
    changed: addUp,
  });
  const plays = picker("Plays", data.plays, data.plans[p.id] || [], {
    most: 10,
    hint: "Check the plays in the order you'll run them. Minutes are optional.",
    minutes,
    changed: addUp,
    open: !session && data.plays.length > 0,
  });
  const note = h("textarea", { id: "plan-note", rows: 2, maxLength: 500, value: session?.note || "" });
  timed = [sets, plays];
  addUp();
  const types = p.kind === "practice" ? typePicker(p.types) : null;
  const now = () =>
    JSON.stringify({
      types: types?.value(),
      plan: { plays: plays.picked, sets: sets.picked, skills: focus.picked, note: note.value.trim() },
      minutes: { ...sets.times(), ...plays.times() },
    });
  const before = now();
  const from = copyFrom(others, async (plan) => {
    const { skills, sets: s, plays: y, note: text } = JSON.parse(now()).plan;
    if (
      (skills.length || s.length || y.length || text) && !(await ask(
        "Replace this plan?",
        "The plan you copy replaces the note, focus, sets, plays and minutes here.",
        "Replace",
        false,
        "Keep mine",
      ))
    ) return;
    const ids = plan.plays.map((x) => data.plays.find((one) => one.id === x || one.title === x)?.id).filter(Boolean);
    const times = { ...plan.minutes };
    for (const one of data.plays) times[one.id] ??= plan.minutes[one.title];
    focus.use(plan.skills);
    sets.use(plan.sets, times);
    plays.use(ids, times);
    note.value = plan.note;
  });
  const close = modal([
    h("h3", { text: "Plan" }),
    h("p", { class: "muted", text: label(p) + ", " + day(p) }),
    from,
    types?.el,
    h("label", { class: "f" }, "Note for players", note),
    focus.el,
    sets.el,
    data.plays.length
      ? plays.el
      : h("p", { class: "muted" }, "No plays yet. ", h("a", { href: "#plays", text: "Add some on the Plays page" })),
    sum,
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn ghost",
        text: "Cancel",
        onclick: async () => {
          if (
            now() !== before &&
            !(await ask(
              "Leave without saving?",
              "This plan has changes that aren't saved.",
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
        text: "Save plan",
        onclick: async () => {
          const { types: kinds, plan, minutes: times } = JSON.parse(now());
          const wrong = sets.wrong() || plays.wrong();
          if (wrong) {
            wrong.closest("details").open = true;
            showProblem("Use whole minutes, from 1 to 180.", wrong.getAttribute("aria-label"));
            return;
          }
          await act(
            async () => {
              if (kinds && kinds.join() !== p.types.join()) {
                await rpc("coach_set_practice_types", { p_practice: p.id, p_types: kinds });
              }
              await rpc("coach_save_plan", { p_practice: p.id, p_plan: { ...plan, minutes: times } });
              close();
            },
            () =>
              plan.note || plan.plays.length || plan.sets.length || plan.skills.length || kinds?.length
                ? "Plan saved. Players see it on the practice."
                : "Plan cleared.",
          );
        },
      }),
    ),
  ]);
}
