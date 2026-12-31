// @ts-check
// Past practice plans (#past-plans): players search what the team worked on at practices that are over, and open one with
// its drills, skills and plays. Loaded when it opens. The database decides who can see them and leaves out anything
// that wasn't for players (past_practice_plans). A plan shows each drill, skill and play as it is now.
import { featureOn, label, S, typeNames } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { PLAN_ITEMS, setCard } from "./swim-sets.js?v=__BUILD__";
import { F, h, liveList, ms, pacificDate, plural, redrawList } from "./view-helpers.js?v=__BUILD__";

const TITLE = "Past practice plans";
/** @type {Intl.DateTimeFormatOptions} */
const DAY = { weekday: "short", month: "short", day: "numeric", year: "numeric" };
// "6-on-5" and "6 on 5" are the same search, and so are "Días" and "dias".
const words = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// What was typed and chosen, kept while someone opens a plan and comes back.
const find = { text: "", part: "", month: "" };

export const readPastPlans = () => rpc("past_practice_plans");

// Each plan with the skills, drills and plays its ids stand for, and the words a search looks through.
function open(data) {
  const pick = (ids, list) => ids.map((id) => list.find((x) => x.id === id)).filter(Boolean);
  return data.plans.map((p) => {
    const start = ms(p.starts_at), skills = pick(p.skills, data.skills);
    const sets = pick(p.sets, PLAN_ITEMS), plays = pick(p.plays, data.plays);
    const text = [
      label(p),
      F(start, { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      ...typeNames(p),
      p.note,
      ...skills.flatMap((s) => [s.title, s.category]),
      ...[...sets, ...plays].map((x) => x.title),
    ].join(" ");
    return { ...p, start, skills, sets, plays, month: pacificDate(start).slice(0, 7), words: words(text) };
  });
}
function matches(p) {
  const [kind, id] = find.part.split(":");
  return (!find.month || p.month === find.month) && (!id || p[kind].some((x) => x.id === id)) &&
    words(find.text).every((w) => p.words.some((x) => x.startsWith(w)));
}

export function pastPlansPage() {
  const data = S.pastPlans, back = (href, text) => h("a", { href, class: "link", text: "← " + text });
  const empty = (...text) => [
    back("#training", "Training"),
    h("h2", { class: "page-title", text: TITLE }),
    h("div", { class: "empty" }, text),
  ];
  if (!featureOn("practice_plans")) return empty("Practice plans are turned off right now.");
  if (!data.allowed) {
    return empty(
      "Past practice plans open up after your first practice. ",
      h("a", { class: "link", href: "#new-player", text: "Read the new player guide" }),
    );
  }
  const plans = open(data);
  if (S.pastPlanId) {
    const plan = plans.find((p) => p.id === S.pastPlanId);
    return [
      back("#past-plans", TITLE),
      h("h2", { class: "page-title", text: "Practice plan" }),
      ...(plan ? planView(plan) : [h("div", { class: "empty", text: "There is no plan saved for that practice." })]),
    ];
  }
  if (!plans.length) {
    return empty("No past plans yet. When a practice with a plan is over, you can find the plan here.");
  }
  return listPage(plans, back("#training", "Training"));
}

function listPage(plans, back) {
  // Only what has been in a plan, so every choice finds something.
  /** @type {[string, [string, string][]][]} */
  const parts = [["skills", "Skills"], ["plays", "Plays"], ["sets", "Sets and drills"]].map(([kind, name]) => {
    const all = new Map(plans.flatMap((p) => p[kind]).map((x) => [kind + ":" + x.id, x.title]));
    return [name, [...all].sort((a, b) => a[1].localeCompare(b[1]))];
  });
  const months = [...new Map(plans.map((p) => [p.month, F(p.start, { month: "long", year: "numeric" })]))];
  const option = ([value, text]) => h("option", { value, text });
  const list = () => {
    const found = plans.filter(matches);
    return [
      h("p", { class: "muted", role: "status", text: found.length ? plural(found.length, "plan") : "" }),
      found.length
        ? h("nav", { class: "play-list", "aria-label": TITLE }, found.map(planLink))
        : h("div", { class: "empty" }, "No plans match your search. ", clear()),
    ];
  };
  const draw = () => redrawList("past-plan-list", list);
  const search = h("input", {
    type: "search",
    autocomplete: "off",
    maxLength: 80,
    value: find.text,
    oninput: () => {
      find.text = search.value;
      draw();
    },
  });
  const choose = (key, first, options) => {
    const select = h(
      "select",
      {
        onchange: () => {
          find[key] = select.value;
          draw();
        },
      },
      h("option", { value: "", text: first }),
      options,
    );
    select.value = find[key];
    return select;
  };
  const part = choose(
    "part",
    "Any",
    parts.map(([name, items]) => items.length ? h("optgroup", { label: name }, items.map(option)) : null),
  );
  const month = choose("month", "Any month", months.map(option));
  const clear = () =>
    h("button", {
      class: "btn sm",
      text: "Clear search",
      onclick: () => {
        for (const box of [search, part, month]) box.value = "";
        Object.assign(find, { text: "", part: "", month: "" });
        draw();
        search.focus();
      },
    });
  return [
    back,
    h("h2", { class: "page-title", text: TITLE }),
    h("p", { class: "sub", text: "Find what we worked on at earlier practices." }),
    h(
      "section",
      { class: "panel", id: "past-plan-search" },
      h("label", { class: "f" }, "Search by word", search),
      h("label", { class: "f" }, "Skill, play or drill", part),
      h("label", { class: "f" }, "Month", month),
    ),
    liveList("past-plan-list", list),
  ];
}
const planLink = (p) => {
  const names = (list) => list.map((x) => x.title).join(", ");
  return h(
    "a",
    { class: "play-link", href: "#past-plans/" + p.id },
    h("b", { text: F(p.start, DAY) }),
    h("small", { text: [label(p), ...typeNames(p)].join(" · ") }),
    p.skills.length ? h("small", { text: "Focus: " + names(p.skills) }) : null,
    p.sets.length ? h("small", { text: "Sets and drills: " + names(p.sets) }) : null,
    p.plays.length ? h("small", { text: "Plays: " + names(p.plays) }) : null,
    p.note && !p.skills.length && !p.sets.length && !p.plays.length ? h("small", { text: p.note }) : null,
  );
};

function planView(p) {
  const panel = (id, title, ...body) => h("section", { class: "panel", id }, h("h2", { text: title }), body);
  return [
    h("p", { class: "sub", text: [F(p.start, DAY), label(p), ...typeNames(p)].join(" · ") }),
    p.note ? h("div", { class: "note" }, h("b", { text: "Practice note" }), p.note) : null,
    p.skills.length
      ? panel(
        "past-focus",
        "Focus",
        p.skills.map((s) =>
          h(
            "article",
            { class: "skill-card" },
            h("h3", { text: s.title }),
            h("p", { class: "muted", text: s.summary }),
            h("a", {
              class: "link",
              href: "#skills/" + s.id,
              text: "Open in your skills checklist",
              "aria-label": "Open " + s.title + " in your skills checklist",
            }),
          )
        ),
      )
      : null,
    p.sets.length
      ? h(
        "section",
        { class: "panel sets-panel", id: "past-sets" },
        h("h2", { text: "Sets and drills" }),
        p.sets.map((s) => setCard(s, undefined, p.minutes[s.id])),
      )
      : null,
    p.plays.length
      ? panel(
        "past-plays",
        "Plays",
        h(
          "nav",
          { class: "play-list", "aria-label": "Plays" },
          p.plays.map((x) =>
            h(
              "a",
              { class: "play-link", href: "#plays/" + x.id },
              h("b", { text: x.title }),
              p.minutes[x.id] ? h("small", { text: p.minutes[x.id] + " min" }) : null,
            )
          ),
        ),
      )
      : null,
  ];
}
