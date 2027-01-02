// @ts-check
// Plan for tonight: one page with everything a coach planned for a practice,
// and the dialog where the coach puts it together. Loaded when either opens. The database keeps the plan
// (coach_save_plan) and says who sees what (my_plays); the sets and drills themselves are in swim-sets.js.
import { ask, featureOn, isPast, isStaff, label, modal, S, typeNames } from "./app-state.js?v=__BUILD__";
import { readMarks } from "./coach-reads.js?v=__BUILD__";
import { deckTimer } from "./deck-timer.js?v=__BUILD__";
import { lastUsed, PLAN_NOTES, STARTERS } from "./pdc-practices.js?v=__BUILD__";
import { inOrder, planMessage, writeMessage } from "./plan-message.js?v=__BUILD__";
import { STATUSES } from "./skills.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { helpersAt, readHelpers } from "./skill-offers.js?v=__BUILD__";
import { cite } from "./sources.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { PLAN_ITEMS, setCard } from "./swim-sets.js?v=__BUILD__";
import { F, fill, getAppCtx, h, ms, pacificDate, plural, typePicker, whenText } from "./view-helpers.js?v=__BUILD__";

const day = (p) => F(p.start, { weekday: "long", month: "short", day: "numeric" });
const playsOf = (data, p) => (data.plans[p.id] || []).map((id) => data.plays.find((x) => x.id === id)).filter(Boolean);

const total = (minutes) => Object.values(minutes || {}).reduce((sum, n) => sum + n, 0);

/* ---------- the page ---------- */
let clock = null; // the open deck timer, kept while the page redraws around it
let info = null; // who leads it, the pool's notes and the month's focus
let mark = null; // which sets and drills a coach has read
let helpers = null; // who offered to help with a skill
let times = null; // what a coach reads to mark how long each part took
export async function readPlan(practice, settings, summaries) {
  const [plays, planPractice, saved, rows, marked, reads, offers] = await Promise.all([
    rpc("my_plays"),
    practice,
    settings,
    summaries,
    isStaff() ? rpc("coach_plan_times", { p_practice: S.planId }).catch(() => null) : null,
    readMarks(null),
    readHelpers(),
  ]);
  helpers = offers;
  mark = reads;
  info = rows?.[0];
  times = marked;
  return { plays, planPractice, settings: saved };
}
// my_plays has a plan until a day after its practice. After that it is in past-plans.js.
const archived = () =>
  h("a", { class: "link", href: "#past-plans/" + S.planId, text: "Look for its plan in Past practice plans" });
export function planPage(act) {
  const p = S.planPractice, data = S.plays, session = data.sessions?.[p?.id];
  const back = h("a", { href: p ? "#practice-" + p.id : "#practices", class: "link", text: "← Practices" });
  if (!p) {
    return [
      back,
      h(
        "div",
        { class: "empty" },
        "That session isn't in the list anymore. ",
        featureOn("practice_plans") && archived(),
      ),
    ];
  }
  const skills = session?.skills || [], plays = playsOf(data, p);
  const items = (session?.sets || []).map((id) => PLAN_ITEMS.find((x) => x.id === id)).filter(Boolean);
  // With plays, the scrimmage has its own part below them.
  const last = plays.length ? items.filter((x) => x.id.startsWith("scrim-")) : [];
  const first = items.filter((x) => !last.includes(x));
  const cards = (/** @type {any[]} */ list) => list.map((s) => setCard(s, undefined, minutes[s.id], mark, false));
  const edit = isStaff() && !isPast(p) && !p.cancelled && featureOn("practice_plans");
  const took = isStaff() && !p.cancelled && p.start <= S.now ? timesPanel(p, act) : null;
  const empty = !session && !plays.length && !took;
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
    edit && !empty
      ? h("button", {
        class: "btn",
        text: "Write the WhatsApp message",
        onclick: () => writeMessage(planMessage(p, session, items, plays, minutes)),
      })
      : null,
    !empty ? null : isPast(p) && !p.cancelled && featureOn("practice_plans")
      ? h(
        "div",
        { class: "empty" },
        "This practice is over. ",
        archived(),
      )
      : h("div", { class: "empty", text: "No plan for this practice yet." }),
    session?.note ? h("div", { class: "note" }, h("b", { text: "Practice note" }), session.note) : null,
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
    first.length
      ? h(
        "section",
        { class: "panel sets-panel", id: "plan-sets" },
        h("h2", { text: "Sets and drills" }),
        cards(first),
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
    last.length
      ? h(
        "section",
        { class: "panel sets-panel", id: "plan-scrimmage" },
        h("h2", { text: "Scrimmage" }),
        cards(last),
      )
      : null,
    isPast(p) ? null : helpersAt(p.id, helpers),
    took,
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
        { class: "seg", role: "group", "aria-label": "Status for " + s.title },
        STATUSES.map(([key, text]) =>
          h("button", {
            text,
            "aria-pressed": String(s.status === key),
            onclick: () => act(() => rpc("set_my_skill_status", { p_skill: s.id, p_status: key }), "Saved."),
          })
        ),
      )
      : null,
  );

// Once practice has started, a coach marks how long each part took, or that it was skipped. The next copy of the plan
// starts from these times (coach_other_plans). What was tapped and not saved yet is kept while the page redraws.
let marks = null;
const STEP = 5;
function timesPanel(p, act) {
  const parts = inOrder(
    (times?.sets || []).map((id) => PLAN_ITEMS.find((x) => x.id === id)).filter(Boolean),
    times?.plays || [],
  );
  if (!parts.length) return null;
  if (marks?.practice !== p.id) marks = { practice: p.id, changed: {} };
  const changed = marks.changed;
  // What the coach just tapped, what was saved, or what was planned. 0 is skipped, and null has no time.
  const value = (id) => id in changed ? changed[id] : times.took[id] ?? times.minutes[id] ?? null;
  const save = h("button", {
    class: "btn primary",
    text: "Save times",
    onclick: () => {
      const all = parts.filter((x) => value(x.id) !== null).map((x) => [x.id, value(x.id)]);
      act(async () => {
        await rpc("coach_save_plan_times", { p_practice: p.id, p_took: Object.fromEntries(all) });
        marks = null;
      }, "Times saved. They're used when you copy this plan.");
    },
  });
  const ready = () => save.hidden = !Object.keys(changed).length;
  const line = (part) => {
    const text = h("span", { class: "took", role: "status" });
    const button = (label, name, go) =>
      h("button", {
        class: "btn sm",
        text: label,
        "aria-label": name + ": " + part.title,
        onclick: () => {
          changed[part.id] = go(value(part.id));
          draw();
          ready();
        },
      });
    // A skipped part starts again from its planned time.
    const from = (n) => n || times.minutes[part.id] || 0;
    const less = button("−" + STEP, STEP + " minutes less", (n) => Math.max(1, from(n) - STEP));
    const more = button("+" + STEP, STEP + " minutes more", (n) => Math.min(180, from(n) + STEP));
    const skip = button("Skipped", "Skipped", (n) => n === 0 ? times.minutes[part.id] ?? null : 0);
    function draw() {
      const n = value(part.id);
      text.textContent = n === null ? "No time" : n + " min";
      skip.setAttribute("aria-pressed", String(n === 0));
    }
    draw();
    const planned = times.minutes[part.id];
    return h(
      "div",
      { class: "took-line" },
      h("b", { text: part.title }),
      planned ? h("small", { class: "muted", text: "Planned: " + planned + " min" }) : null,
      h("div", { class: "row" }, less, text, more, skip),
    );
  };
  ready();
  return h(
    "section",
    { class: "panel", id: "plan-times" },
    h("h2", { text: "How long it took" }),
    h("p", { class: "sub", text: "When you copy this plan, the copy starts with these times." }),
    parts.map(line),
    h("div", { class: "row end" }, save),
  );
}

/* ---------- the coach's dialog ---------- */
// What other teams and studies found, with its source, beside the part of the plan it's about.
const found = (/** @type {string} */ part) => {
  const note = PLAN_NOTES[part];
  return note && h("p", { class: "muted plan-found" }, note.text + " ", cite(note.from, note.link));
};
// A list to tick, in the order it will run.
// With minutes, each part that is picked gets a box for its time.
/** @param {{ most?: number, hint?: string, open?: boolean, minutes?: Record<string, number>,
 * changed?: () => void, note?: any }} [opts] */
export function picker(name, list, chosen, opts = {}) {
  const { most, hint, open, minutes, changed, note } = opts;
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
    note,
    groups.flatMap((g) => [
      g ? h("h4", { class: "eyebrow", text: g }) : null,
      found(g),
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

const starterId = (x) => "plan:" + x.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
// The starter plans and the plans of other practices, with a button that copies the chosen one into the dialog.
function copyFrom(others, use, mark) {
  const starters = (/** @type {boolean} */ draft) =>
    STARTERS.filter((x) => !!x.draft === draft).map((x) => ({ ...x, text: x.name, starter: true }));
  const groups = {
    "From the PDC's practices": starters(false),
    "Drafts for the PDC to check": starters(true),
    "Other practices": others.map((x) => ({
      ...x,
      text: F(ms(x.starts_at), { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + ", " + label(x),
    })),
  };
  const plans = Object.values(groups).flat();
  const read = h("div");
  const chosen = () => plans[Number(select.value)];
  const showRead = () => {
    const x = chosen();
    const last = x.starter && lastUsed(x, others);
    fill(
      read,
      x.starter
        ? h("p", {
          class: "muted",
          text: (x.draft
            ? "This one is a draft. The Player Development Committee (PDC) hasn't checked it yet."
            : "This one is built around a practice from the Player Development Committee (PDC).") +
            (last
              ? " It was last planned for " + F(ms(last), { weekday: "long", month: "short", day: "numeric" }) + "."
              : ""),
        })
        : null,
      x.starter ? mark(starterId(x), x.name, [x.skills, x.sets, x.plays, x.minutes, x.note]) : null,
    );
  };
  const select = h(
    "select",
    { onchange: () => showRead() },
    Object.entries(groups).map(([name, list]) =>
      list.length
        ? h("optgroup", { label: name }, list.map((x) => h("option", { value: plans.indexOf(x), text: x.text })))
        : null
    ),
  );
  showRead();
  return [
    h(
      "div",
      { class: "plan-copy" },
      h("label", { class: "f" }, "Start from another plan", select),
      h("button", { class: "btn", type: "button", text: "Copy plan", onclick: () => use(chosen()) }),
    ),
    read,
  ];
}

export const TIER_NAMES = {
  recreational: "Recreational Fundamentals",
  intermediate: "Intermediate",
  competitive: "Competitive",
  goalie: "Goalie",
};
export async function choosePlan(p, act) {
  const [year, month] = pacificDate(p.start).split("-").map(Number);
  const [data, checklist, others, season, reads] = await Promise.all([
    rpc("my_plays"),
    rpc("my_skills"),
    rpc("coach_other_plans", { p_practice: p.id }).catch(() => []),
    p.kind === "practice" ? rpc("coach_season_plan", { p_year: year }).catch(() => null) : null,
    readMarks(act),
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
  // The month's skills from the season plan come first, with how many practices have worked on each.
  const thisMonth = season?.[month - 1];
  const listed = checklist.skills.map((s) => ({ id: s.id, title: s.title, group: TIER_NAMES[s.tier] }));
  const monthly = (thisMonth?.skills || []).map((id) => listed.find((s) => s.id === id)).filter(Boolean).map((s) => ({
    ...s,
    title: s.title + " (in " + plural(thisMonth.covered[s.id] || 0, "plan") + " this month)",
    group: F(p.start, { month: "long" }) + ", from the season plan",
  }));
  const focus = picker(
    "Focus",
    [...monthly, ...listed.filter((s) => !monthly.some((x) => x.id === s.id))],
    (session?.skills || []).map((s) => s.id),
    { most: 3, hint: "Up to 3 skills. After practice, players can rate themselves on each one.", note: found("focus") },
  );
  const had = [session, ...others].flatMap((x) => x?.sets || []);
  const sets = picker(
    "Sets and drills",
    PLAN_ITEMS.filter((x) => !x.old || had.includes(x.id)).map((x) => ({
      ...x,
      title: x.kind ? x.title + ", " + x.kind : x.title,
    })),
    session?.sets || [],
    {
      most: 8,
      hint: "Check them in the order you'll run them. Minutes are optional.",
      minutes,
      changed: addUp,
      note: found("order"),
    },
  );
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
  const copied = h("p", { class: "muted", id: "plan-copied", role: "status" });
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
    const skipped = [...PLAN_ITEMS, ...data.plays].filter((x) => plan.skipped?.includes(x.id)).map((x) => x.title);
    copied.textContent = [
      plan.timed ? "The minutes are how long each part took last time." : "",
      skipped.length ? "Skipped last time: " + skipped.join(", ") + "." : "",
    ].filter(Boolean).join(" ");
  }, reads);
  const close = modal([
    h("h3", { text: "Plan" }),
    h("p", { class: "muted", text: label(p) + ", " + day(p) }),
    from,
    copied,
    types?.el,
    h("label", { class: "f" }, "Note and announcements for players", note),
    h("p", {
      class: "muted",
      text: "Players can find this plan later in Past practice plans, so leave names out of the note.",
    }),
    focus.el,
    sets.el,
    data.plays.length
      ? plays.el
      : h("p", { class: "muted" }, "No plays yet. ", h("a", { href: "#plays", text: "Add some on the Plays page" })),
    sum,
    found("minutes"),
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
