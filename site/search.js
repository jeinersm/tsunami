// @ts-check
// Search (#search): one box for the whole app, opened with the magnifying glass at the top of every page. What it can
// find is in search-index.js. Admins also find members by name. A result opens its page and goes to the right part of it.
import { contactBoard, isAdmin, S } from "./app-state.js?v=__BUILD__";
import { pages, readIndex } from "./search-index.js?v=__BUILD__";
import { almost, CLOSE, means, similarNote } from "./search-words.js?v=__BUILD__";
import { coachMembers } from "./staff-view.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, liveList, plural, redrawList } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./search-index.js").Item} Item */
/** @typedef {{ id: string, first_name: string, last_name: string }} Person */

// The order of the groups, when none has the words in a name.
const KINDS = [
  "Pages",
  "Practices",
  "Tournaments and events",
  "News",
  "Training",
  "Past practice plans",
  "Members",
  "Club tools",
];
const FIRST = 5; // how many of a group show before "Show all"
const FRESH = 60_000;

// Kept while someone opens a result and comes back, for one person only.
/** @typedef {{ who: string | undefined, text: string, all: Set<string>, items: Item[] | null, missed: boolean, at: number,
 *   people: Person[] | null, asked: string, asking: boolean }} State */
/** @type {State} */
let state;
/** @returns {State} */
const fresh = () => ({
  who: S.session?.user.id,
  text: "",
  all: new Set(),
  items: null,
  missed: false,
  at: 0,
  people: null,
  asked: "",
  asking: false,
});

/* ---------- going to a result ---------- */
/** @param {Element} el */
const words = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
const HEADINGS = ":is(h2, h3, h4, b, dt, summary, summary span)";
let going = 0;
/** @type {MutationObserver | undefined} */
let watching;
/** Opens the part of the page a result is about, as the page draws: taps the buttons that lead to it, then scrolls to its
 * heading. It stops if someone moves on or starts doing something else.
 * @param {{ href: string, at?: string, press?: string[], name?: string }} to */
export function goTo({ href, at, press = [], name }) {
  clearInterval(going);
  watching?.disconnect();
  if (name) coachMembers?.reset(); // an earlier search or filter in Club tools would hide them
  const left = [...press];
  let until = Date.now() + 10_000;
  /** @type {HTMLElement | null} */
  let there = null;
  /** @type {(selector: string) => HTMLElement[]} */
  const all = (selector) => [...document.querySelectorAll("#app " + selector)].filter((x) => x instanceof HTMLElement);
  const stop = () => {
    clearInterval(going);
    watching?.disconnect();
    for (const kind of ["pointerdown", "wheel", "keydown"]) removeEventListener(kind, stop);
  };
  const step = () => {
    if (Date.now() > until) return stop();
    if (location.hash !== href || S.view === "search") return;
    if (name) {
      const box = document.getElementById("m_search");
      if (!(box instanceof HTMLInputElement) || !S.members) return;
      stop();
      box.value = name;
      box.dispatchEvent(new Event("input"));
      const rows = all("#memberlist .member");
      if (rows.length === 1) rows[0].click();
      return;
    }
    while (left.length) {
      const button = all("button").find((b) => words(b) === left[0] || words(b.querySelector("b") || b) === left[0]);
      if (!button) return;
      left.shift();
      button.click();
    }
    if (!at) return stop();
    if (there?.isConnected) return;
    // While the page is still loading, the results are still up, and have the same words.
    const heading = all(HEADINGS).find((el) =>
      !el.closest(".page-title, .drop, #search-list, [hidden]") &&
      (words(el) === at || el.firstChild?.textContent === at)
    );
    if (!heading) return;
    // Some pages draw once more when the last of their data arrives, so it stays on this for a moment.
    if (!there) until = Date.now() + 1500;
    for (let el = heading.closest("details"); el; el = el.parentElement?.closest("details") || null) el.open = true;
    const box = heading.closest("summary") || heading;
    if (box === heading) heading.tabIndex = -1;
    box.classList.add("found");
    there = box;
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: "start" });
  };
  // Right after the page draws and before anyone sees it, so nothing moves under them. The timer is for what changes
  // without drawing, and to stop in the end.
  watching = new MutationObserver(step);
  watching.observe(/** @type {HTMLElement} */ (document.getElementById("app")), { childList: true, subtree: true });
  going = setInterval(step, 100);
  // After the tap that opened the result.
  setTimeout(() => {
    for (const kind of ["pointerdown", "wheel", "keydown"]) addEventListener(kind, stop, { passive: true });
  });
}

/* ---------- finding ---------- */
/** What was typed finds, in groups: the ones with it in a name first, then the ones that only mention it.
 * @returns {{ groups: [string, Item[]][], close: boolean }} */
function find() {
  const list = [...pages(), ...(state.items || [])];
  const same = means(state.text), near = almost(state.text);
  let found = list.filter((x) => same(x.words)), named = found.filter((x) => same(x.name));
  // Words that are only spelled almost the same are looked for in names, where a wrong guess is easy to see.
  const close = !found.length && !state.people?.length;
  if (close) found = named = list.filter((x) => near(x.name));
  const inName = new Set(named);
  /** @type {[string, Item[]][]} */
  const groups = KINDS.map((kind) => {
    const mine = found.filter((x) => x.kind === kind);
    return [kind, [...mine.filter((x) => inName.has(x)), ...mine.filter((x) => !inName.has(x))]];
  });
  const first = groups.filter(([, items]) => inName.has(items[0]));
  return { groups: [...first, ...groups.filter((g) => !first.includes(g))].filter(([, items]) => items.length), close };
}

/** Members, for admins. The database looks for them, as in Club tools. @param {() => void} draw */
async function findPeople(draw) {
  const text = state.text.trim(), mine = state;
  if (!isAdmin() || text.length < 2) {
    state.people = null;
    state.asked = "";
    state.asking = false;
    return;
  }
  if (state.asked === text) return;
  state.asked = text;
  state.asking = true;
  await new Promise((done) => setTimeout(done, 250));
  if (mine !== state || state.asked !== text) return;
  const people = await rpc("staff_find_players", { p_query: text }).catch(() => {
    mine.missed = true;
    return null;
  });
  if (mine !== state || state.asked !== text) return;
  Object.assign(state, { people, asking: false });
  draw();
}

/* ---------- the page ---------- */
/** @param {string} href @param {string} title @param {string} sub @param {Omit<Parameters<typeof goTo>[0], "href">} to */
const link = (href, title, sub, to) =>
  h(
    "a",
    { class: "play-link", href, onclick: () => goTo({ href, ...to }) },
    h("b", { text: title }),
    h("small", { text: sub }),
  );
/** @param {string} title @param {HTMLElement[]} links @param {() => void} draw @param {Node | null} [note] */
function group(title, links, draw, note = null) {
  const shown = state.all.has(title) ? links : links.slice(0, FIRST);
  return h(
    "section",
    { class: "search-group", "aria-label": title },
    h("h3", { text: title }),
    note,
    h("div", { class: "play-list" }, shown),
    shown.length < links.length
      ? h("button", {
        class: "btn sm",
        type: "button",
        text: "Show all " + links.length,
        "aria-label": "Show all " + links.length + " in " + title,
        onclick: () => {
          state.all.add(title);
          draw();
          /** @type {HTMLElement | null} */ (document.querySelector(
            `[aria-label="${title}"] a:nth-child(${FIRST + 1})`,
          ))
            ?.focus();
        },
      })
      : null,
  );
}

export function searchPage() {
  if (state?.who !== S.session?.user.id) state = fresh();
  if (!isAdmin()) state.people = null;
  const mine = state;
  const draw = () => redrawList("search-list", results);
  const load = () => {
    mine.at = Date.now();
    readIndex().then(({ items, missed }) => {
      Object.assign(mine, { items, missed, at: missed ? 0 : Date.now() });
      if (mine === state) draw();
    });
  };
  const type = () => {
    state.text = box.value;
    state.all.clear();
    if (!state.text.trim()) state.people = null;
    findPeople(draw);
    draw();
  };
  /** @param {string} text */
  const example = (text) =>
    h("button", {
      class: "btn sm",
      type: "button",
      text,
      onclick: () => {
        box.value = text;
        type();
        box.focus();
      },
    });
  function results() {
    if (!state.text.trim()) {
      return h(
        "div",
        { class: "search-try" },
        h("p", { class: "muted", text: "Try one of these:" }),
        h("div", { class: "row" }, ["refund", "6 on 5", "eggbeater", "goalie", "drag name"].map(example)),
      );
    }
    const { groups, close } = find();
    const people = (state.people || []).map((p) => {
      const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
      return link("#coach/members", name || "No name yet", "Club tools, Members", {
        name,
      });
    });
    const count = groups.reduce((sum, [, items]) => sum + items.length, people.length);
    const ready = state.items && !state.asking;
    const drawn = groups.map(([kind, items]) =>
      group(kind, items.map((x) => link(x.href, x.title, x.sub, { at: x.at, press: x.press })), draw)
    );
    if (people.length) drawn.unshift(group("Members", people, draw, similarNote(state.text, state.people || [])));
    return [
      h("p", {
        class: "muted",
        role: "status",
        text: count ? (close ? CLOSE : "") + plural(count, "result") : ready ? "" : "Looking…",
      }),
      state.items && state.missed
        ? h("p", { class: "msg warn", text: "Some things didn't load, so they aren't in these results." })
        : null,
      count || !state.items ? drawn : h(
        "div",
        { class: "empty" },
        "Nothing matches “" + state.text.trim() + "”. Try another word, or ",
        contactBoard(),
        ".",
      ),
    ].flat();
  }
  const box = h("input", {
    type: "search",
    id: "search_box",
    autocomplete: "off",
    enterKeyHint: "search",
    maxLength: 80,
    value: state.text,
    oninput: type,
    onkeydown: (e) => e.key === "Enter" && box.blur(), // puts a phone's keyboard away
  });
  if (Date.now() - state.at > FRESH) load();
  return [
    h("h2", { class: "page-title", text: "Search" }),
    h(
      "label",
      { class: "f" },
      isAdmin() ? "Find a page, practice, event, drill or member" : "Find a page, practice, event, play or drill",
      box,
    ),
    liveList("search-list", results),
  ];
}
/** Puts the cursor in the box, unless someone came back to what they found: a phone's keyboard would cover it. */
export const startTyping = () => state.text || document.getElementById("search_box")?.focus({ preventScroll: true });
