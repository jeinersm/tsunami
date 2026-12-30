// @ts-check
// Plan for tonight: one page with everything a coach planned for a practice,
// and the dialog where the coach puts it together. Loaded when either opens. The database keeps the plan
// (coach_save_plan) and says who sees what (my_plays); the sets and drills themselves are in swim-sets.js.
import { ask, featureOn, isPast, isStaff, label, modal, S, typeNames } from "./app-state.js?v=__BUILD__";
import { deckTimer } from "./deck-timer.js?v=__BUILD__";
import { STATUSES } from "./skills.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { PLAN_ITEMS, setCard } from "./swim-sets.js?v=__BUILD__";
import { F, getAppCtx, h, typePicker, whenText } from "./view-helpers.js?v=__BUILD__";

const day = (p) => F(p.start, { weekday: "long", month: "short", day: "numeric" });
const playsOf = (data, p) => (data.plans[p.id] || []).map((id) => data.plays.find((x) => x.id === id)).filter(Boolean);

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
        items.map((s) => setCard(s)),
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
          plays.map((x) => h("a", { class: "play-link", href: "#plays/" + x.id }, h("b", { text: x.title }))),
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
/** @param {{ most?: number, hint?: string, open?: boolean }} [opts] */
function picker(name, list, chosen, opts = {}) {
  const { most, hint, open } = opts;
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
    return {
      id: x.id,
      order,
      box,
      group: x.group,
      el: h("label", { class: "check" }, box, h("span", { text: x.title }), order),
    };
  });
  function number() {
    count.textContent = picked.length ? String(picked.length) : "None";
    for (const row of rows) {
      const n = picked.indexOf(row.id) + 1;
      row.order.hidden = !n;
      row.order.textContent = n;
      row.box.disabled = !n && picked.length >= most;
    }
  }
  number();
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
  return { el, picked };
}

const TIER_NAMES = {
  recreational: "Recreational Fundamentals",
  intermediate: "Intermediate",
  competitive: "Competitive",
  goalie: "Goalie",
};
export async function choosePlan(p, act) {
  const [data, checklist] = await Promise.all([rpc("my_plays"), rpc("my_skills")]);
  const session = data.sessions?.[p.id];
  const focus = picker(
    "Focus",
    checklist.skills.map((s) => ({ id: s.id, title: s.title, group: TIER_NAMES[s.tier] })),
    (session?.skills || []).map((s) => s.id),
    { most: 3, hint: "Up to 3 skills. After practice, players can rate themselves on each one." },
  );
  const sets = picker("Sets and drills", PLAN_ITEMS, session?.sets || [], {
    most: 8,
    hint: "Check them in the order you'll run them.",
  });
  const plays = picker("Plays", data.plays, data.plans[p.id] || [], {
    most: 10,
    hint: "Check the plays in the order you'll run them.",
    open: !session && data.plays.length > 0,
  });
  const note = h("textarea", { id: "plan-note", rows: 2, maxLength: 500, value: session?.note || "" });
  const types = p.kind === "practice" ? typePicker(p.types) : null;
  const now = () =>
    JSON.stringify({
      types: types?.value(),
      plan: { plays: plays.picked, sets: sets.picked, skills: focus.picked, note: note.value.trim() },
    });
  const before = now();
  const close = modal([
    h("h3", { text: "Plan" }),
    h("p", { class: "muted", text: label(p) + ", " + day(p) }),
    types?.el,
    h("label", { class: "f" }, "Note for players", note),
    focus.el,
    sets.el,
    data.plays.length
      ? plays.el
      : h("p", { class: "muted" }, "No plays yet. ", h("a", { href: "#plays", text: "Add some on the Plays page" })),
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
          const { types: kinds, plan } = JSON.parse(now());
          await act(
            async () => {
              if (kinds && kinds.join() !== p.types.join()) {
                await rpc("coach_set_practice_types", { p_practice: p.id, p_types: kinds });
              }
              await rpc("coach_save_plan", { p_practice: p.id, p_plan: plan });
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
