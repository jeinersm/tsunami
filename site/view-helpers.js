/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// @ts-check
// DOM construction and display helpers shared by the browser views.
/** @type {WeakMap<Element, Map<string, EventListener>>} */
const handlers = new WeakMap();

/** @param {Element} element @param {string} type @param {EventListener} listener */
function rememberHandler(element, type, listener) {
  element.addEventListener(type, listener);
  let listeners = handlers.get(element);
  if (!listeners) handlers.set(element, listeners = new Map());
  listeners.set(type, listener);
}

// Kept elements need the handlers from the latest render, including callbacks that close over roster data.
/** @param {Element} element @param {Element} next */
export function refreshViewHandlers(element, next) {
  for (const [type, listener] of handlers.get(element) || []) element.removeEventListener(type, listener);
  const nextHandlers = handlers.get(next);
  if (!nextHandlers) {
    handlers.delete(element);
    return;
  }
  for (const [type, listener] of nextHandlers) element.addEventListener(type, listener);
  handlers.set(element, nextHandlers);
}

/** @param {string} tag @param {Record<string, any>} [props] @param {...unknown} kids
 * @returns {any} The element with the supplied dynamic properties.
 */
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    // A missing aria-pressed or aria-expanded isn't the same as "false": the control stops being a toggle.
    if (v == null || (v === false && !k.startsWith("aria-"))) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) rememberHandler(e, k.slice(2), v);
    else if (k === "style") e.setAttribute("style", v);
    else if (k in e && k !== "list") {
      try {
        /** @type {Record<string, any>} */ (e)[k] = v;
      } catch (_) {
        e.setAttribute(k, v);
      }
    } else e.setAttribute(k, v);
  }
  e.append(...nodes(kids));
  return e;
}

// Children as h() takes them: lists flattened, null, undefined and false left out, anything else that isn't a node
// written as text. The DOM's own replaceChildren and append write a missing value out as the word "null", so the site
// fills and adds to elements only through these (tests/functions/architecture_test.ts).
/** @param {unknown[]} kids */
function nodes(kids) {
  return kids.flat(2).filter((c) => c != null && c !== false).map((c) =>
    typeof c === "object" && c && "nodeType" in c ? /** @type {Node} */ (c) : document.createTextNode(String(c))
  );
}
/** @template {ParentNode} Box @param {Box} box @param {...unknown} kids */
export function fill(box, ...kids) {
  box.replaceChildren(...nodes(kids));
  return box;
}
/** @template {ParentNode} Box @param {Box} box @param {...unknown} kids */
export function add(box, ...kids) {
  box.append(...nodes(kids));
  return box;
}

// The privacy policy and the culture pledge are optional; the database asks for the others before a signup.
/** @param {{ title?: string | null, kind: string }} a */
export const agreementName = (a) =>
  a.title ||
  (a.kind === "privacy"
    ? "Privacy policy"
    : a.kind === "team_culture_pledge"
    ? "Team culture pledge"
    : a.kind === "usa_water_polo"
    ? "USA Water Polo membership"
    : a.kind === "payment"
    ? "Payment agreement"
    : a.kind === "waiver"
    ? "Waiver"
    : "Team code of conduct");
/** @param {{ kind: string }} a */
export const requiredAgreement = (a) => a.kind !== "privacy" && a.kind !== "team_culture_pledge";

// Shapes of what is coming, while it loads (.loading in styles.css). Screen readers get the words. "rows" is for screens
// that aren't a list of practices.
/** @param {string} text */
export const loading = (text, rows = true) =>
  h("div", { class: rows ? "loading rows" : "loading" }, h("span", { class: "sr", text }), h("i"), h("i"), h("i"));

// What the pool says while a whole page loads. The first one is in index.html too.
const POOL_LINES = [
  "Warming up the pool…",
  "Pumping up the balls…",
  "Looking for the other goggle…",
  "Double-knotting our suits…",
  "Tucking our hair into our caps…",
  "Getting the goalie out of the hot tub…",
  "Asking the lap swimmers for our lanes back…",
  "Treading water…",
];
const LINE_MS = 2400, SLOW_MS = 12000;
// The pool shown while a whole page loads. Drawing the page again while it's still loading keeps the same pool, so it
// doesn't start over. "shapes" is off when there is something real to show under it.
/** @param {string} text @param {{ rows?: boolean, shapes?: boolean }} [o] */
export function loadingPage(text, { rows = true, shapes = true } = {}) {
  /** @type {(HTMLElement & { ticking?: boolean }) | null} */
  let page = document.querySelector("#app > .loads");
  if (!page) {
    page = h(
      "div",
      { class: "loads later" },
      h("span", { class: "sr" }),
      h("img", { src: "icons/loading-pool.svg", alt: "" }),
      h("p", { "aria-hidden": "true", text: POOL_LINES[Math.floor(Math.random() * POOL_LINES.length)] }),
      h("div", { class: "loading" }, h("i"), h("i")),
    );
  }
  const pool = /** @type {HTMLElement & { ticking?: boolean }} */ (page),
    line = /** @type {HTMLElement} */ (pool.querySelector("p"));
  /** @type {HTMLElement} */ (pool.querySelector(".sr")).textContent = text;
  const grey = /** @type {HTMLElement} */ (pool.querySelector(".loading"));
  grey.classList.toggle("rows", rows);
  grey.hidden = !shapes;
  if (!pool.ticking) {
    pool.ticking = true;
    const from = Date.now();
    let at = POOL_LINES.indexOf(line.textContent || "");
    const timer = setInterval(() => {
      if (!pool.isConnected) return clearInterval(timer);
      const slow = Date.now() - from > SLOW_MS;
      line.textContent = slow
        ? "This is taking longer than usual. Still trying…"
        : POOL_LINES[++at % POOL_LINES.length];
      line.classList.remove("new");
      void line.offsetWidth; // starts the fade again
      line.classList.add("new");
      if (slow) clearInterval(timer);
    }, LINE_MS);
  }
  return pool;
}

export const TZ = "America/Los_Angeles";
/** @param {number | string | Date} ms @param {Intl.DateTimeFormatOptions} o */
export const F = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(ms));
/** @param {number | string | Date} ms */
export const tm = (ms) => F(ms, { hour: "numeric", minute: "2-digit" });
/** @param {{ start: number, end: number }} p */
export function range(p) {
  const a = tm(p.start), b = tm(p.end);
  return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + "–" + b;
}
/** @param {{ start: number, end: number }} p */
export function whenText(p) {
  /** @param {number} x */
  const d = (x) => F(x, { weekday: "short", month: "short", day: "numeric" });
  return d(p.start) === d(p.end) ? range(p) : d(p.start) + " " + tm(p.start) + " – " + d(p.end) + " " + tm(p.end);
}
/** @param {{ start: number }} p */
export const dateBox = (p) =>
  h(
    "div",
    { class: "date" },
    h("span", { class: "d", text: F(p.start, { weekday: "short" }) }),
    h("span", { class: "n", text: F(p.start, { day: "numeric" }) }),
    h("span", { class: "d", text: F(p.start, { month: "short" }) }),
  );
/** @param {string | null | undefined} iso */
export const ms = (iso) => (iso ? Date.parse(iso) : 0);
/** @param {number | Date} msv */
export const pacificDate = (msv) =>
  F(msv, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
/** @param {number} n @param {string} w */
export const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
// A count as a word ("two", "three"), a numeral past ten: how many USA Water Polo memberships the player is asked
// about.
/** @param {number} n */
export const countWord = (n) =>
  ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n);
/** @param {number} cents */
export const money = (cents) =>
  "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
/** @param {number | string | Date} msv */
export const shortDate = (msv) => F(msv, { month: "short", day: "numeric", year: "numeric" });
// A tournament's dates, such as "Feb 13, 2027 to Feb 14, 2027", from its calendar days.
/** @param {{ starts_on: string, ends_on: string }} t */
export const tournamentDays = (t) =>
  [...new Set([t.starts_on, t.ends_on])].map((d) => shortDate(d + "T12:00:00Z")).join(" to ");
// The export's statuses that mean the player has something to finish at USA Water Polo (same list as usaw_warning in
// SQL).
/** @param {string | null | undefined} status */
export const usawPrompting = (status) => status === "Action Required" || status === "Unpaid" || status === "Invalid";
/** @param {string} status @param {string | null} asOf */
export const usawStatusText = (status, asOf) =>
  status + (asOf ? " (as of " + shortDate(Date.parse(asOf + "T12:00:00Z")) + ")" : "");
// A membership plan in words: how often it bills, and what it covers.
/** @param {{ billing?: string, duration_days?: number, interval?: string, interval_count: number }} pl */
export const planEvery = (pl) =>
  pl.billing === "once"
    ? "one payment · " + pl.duration_days + " days"
    : "every " + (pl.interval_count > 1 ? pl.interval_count + " " : "") + pl.interval +
      (pl.interval_count > 1 ? "s" : "");
/** @param {{ practices_per_month: number | null }} pl */
export const planCovers = (pl) =>
  pl.practices_per_month == null ? "unlimited practices" : pl.practices_per_month + " practices a month";
// A date saved as YYYY-MM-DD, such as a birthday, in words.
/** @param {string | null | undefined} d */
export const dayText = (
  d,
) => (d ? F(Date.parse(d + "T12:00:00Z"), { month: "short", day: "numeric", year: "numeric" }) : "");
/** @param {number | string | Date} msv */
export const isoDay = (msv) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(msv),
  );
/** @param {number | string | Date} ms */
export const dt = (ms) => F(ms, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(ms);
/** @param {number} msv @param {number} now */
export const upcomingTime = (
  msv,
  now,
) => (F(msv, { weekday: "short" }) === F(now, { weekday: "short" }) && msv - now < 864e5 ? tm(msv) : dt(msv));

// A search box that redraws only its list, because the page does not redraw while someone is typing.
/** @param {string} id @param {() => unknown} draw */
export function liveList(id, draw) {
  const box = h("div", { id });
  fill(box, draw());
  return box;
}
/** @param {string} id @param {() => unknown} draw */
export function redrawList(id, draw) {
  const box = document.getElementById(id);
  if (box) fill(box, draw());
}
/** @param {string} d */
export const reportDayText = (d) =>
  F(Date.parse(d + "T12:00:00Z"), { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
/** @type {Record<string, string>} */
const kindLabels = { practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" };
/** @param {string[] | null} k */
export const kindsText = (k) => (k || []).map((x) => kindLabels[x] || x).join(", ");

/** @param {string} name @param {string[]} head @param {unknown[][]} rows */
export function downloadCsv(name, head, rows) {
  /** @param {unknown} v */
  const cell = (v) => {
    let t = v == null ? "" : String(v);
    // a spreadsheet would otherwise run it as a formula
    if (/^[=+\-@]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = "'" + t;
    return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  const text = "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = h("a", { href: url, download: name });
  add(document.body, a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Theme preference ("auto" | "light" | "dark" | "sun") persisted in localStorage.
export const THEME_KEY = "tsunami.theme";
export const THEMES = Object.freeze(["auto", "light", "dark", "sun"]);
/** @param {string | null | undefined} v */
export const normalizeTheme = (v) => (v != null && THEMES.includes(v) ? v : "auto");
export function readTheme(storage = globalThis.localStorage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_KEY));
  } catch (_) {
    return "auto";
  }
}
/** @typedef {Pick<Element, "getAttribute" | "setAttribute" | "removeAttribute">} ThemeRoot */
/** @param {string | null | undefined} theme @param {ThemeRoot} [root] */
export function applyTheme(theme, root = globalThis.document?.documentElement) {
  const mode = normalizeTheme(theme);
  if (!root) return mode;
  if (mode === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  return mode;
}
/** @param {string | null | undefined} theme @param {Storage} [storage] @param {ThemeRoot} [root] */
export function saveTheme(theme, storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  const mode = applyTheme(theme, root);
  try {
    if (mode === "auto") storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, mode);
  } catch (_) { /* ignore when storage is disabled */ }
  return mode;
}
/** @param {Storage} [storage] @param {ThemeRoot} [root] */
export const applySavedTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  applyTheme(readTheme(storage), root);
/** @param {Storage} [storage] @param {ThemeRoot} [root] */
export const isSunTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  root ? root.getAttribute("data-theme") === "sun" : readTheme(storage) === "sun";
/** @param {Storage} [storage] @param {ThemeRoot} [root] */
export const toggleSunTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  saveTheme(isSunTheme(storage, root) ? "auto" : "sun", storage, root);

// A titled group of rows that each open a page: its name, one line about it, and sometimes where it stands (`note`) or
// something under that line (`more`). A row
// with `onclick` in place of `href` is a button.
/** @typedef {{ href?: string, onclick?: () => void, title: string, desc?: string, note?: any, more?: any, key?: string }} RowLink */
/** @param {string} title @param {(RowLink | false | null | undefined | "")[]} items */
export function rowLinks(title, items) {
  const rows = /** @type {RowLink[]} */ (items.filter(Boolean));
  if (!rows.length) return [];
  return [
    h("h3", { class: "eyebrow", text: title }),
    h(
      "nav",
      { class: "row-links", "aria-label": title },
      rows.map(({ href, onclick, title: name, desc, note, more, key }) =>
        h(
          href ? "a" : "button",
          {
            href,
            onclick,
            type: href ? null : "button",
            "data-k": key,
            ...(href?.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {}),
          },
          h("span", {}, h("b", { text: name }), desc ? h("small", { text: desc }) : null, more),
          note,
        )
      ),
    ),
  ];
}

// A button that opens a short list below it: Club tools' groups, and the reports. Choosing something closes it, and so
// does a tap elsewhere or Escape (closeDrops).
/** @param {string} name @param {boolean} current @param {unknown} items */
export function dropList(name, current, items) {
  return h(
    "details",
    {
      class: "drop",
      "data-k": "drop:" + name,
      onclick: (/** @type {MouseEvent} */ e) => {
        if (
          e.target instanceof Element && e.target.closest("a, button") &&
          e.currentTarget instanceof HTMLDetailsElement
        ) e.currentTarget.open = false;
      },
    },
    h("summary", { "aria-current": current ? "true" : null, text: name }),
    h("div", { class: "drop-list" }, items),
  );
}
/** @param {MouseEvent | KeyboardEvent} e */
export function closeDrops(e) {
  const clicked = e.type === "click";
  if (!clicked && !("key" in e && e.key === "Escape")) return;
  const openLists = /** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll("details.drop[open]"));
  for (const el of openLists) {
    if (clicked && el.contains(/** @type {Node | null} */ (e.target))) continue;
    el.open = false;
    if (!clicked && el.contains(document.activeElement)) el.querySelector("summary")?.focus();
  }
}

// For a role="tablist": the arrow keys move between its tabs and open them, as screen readers tell people to expect.
/** @param {KeyboardEvent} e */
export function tabKeys(e) {
  const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
  if (!by) return;
  e.preventDefault();
  const tabList = /** @type {HTMLElement} */ (e.currentTarget);
  const tabs = [.../** @type {NodeListOf<HTMLElement>} */ (tabList.querySelectorAll('[role="tab"]'))];
  const current = tabs.findIndex((tab) => tab === document.activeElement);
  const next = tabs[(current + by + tabs.length) % tabs.length];
  next?.focus();
  next?.click();
}

// An explanation before a screen's main content: one line, and the rest opens on a tap.
/** @param {string} line @param {string} more */
export const explain = (line, more) => [
  h("p", { class: "sub", text: line }),
  h(
    "details",
    { class: "more-info", "data-k": "how:" + line },
    h("summary", {}, "How this works", h("span", { class: "sr", text: ": " + line })),
    h("p", { text: more }),
  ),
];

// What kind of practice it is; a coach can choose more than one (practices.types, in this order).
export const PRACTICE_TYPES = {
  foundations: "Foundations",
  skills: "Skills",
  conditioning: "Conditioning",
  scrimmage: "Scrimmage",
};
// Practice cohorts, by the letter saved in player_cohorts.cohort and practices.cohort (cohort_name() in the database).
export const COHORTS = { A: "Nauti Nymphs", B: "Merthems", C: "Otters" };
// Choosing the types, for the practice form and the plan dialog. One or more, or none.
/** @param {string[]} chosen */
export function typePicker(chosen) {
  const boxes = Object.entries(PRACTICE_TYPES).map(([value, name]) => {
    const input = h("input", { type: "checkbox", value, checked: chosen.includes(value) });
    return { value, input, label: h("label", { class: "check" }, input, h("span", { text: name })) };
  });
  return {
    el: h(
      "fieldset",
      { class: "multi" },
      h("legend", { text: "Practice type (choose any)" }),
      h("div", { class: "two-up" }, boxes.map((b) => b.label)),
    ),
    value: () => boxes.filter((b) => b.input.checked).map((b) => b.value),
  };
}

/** @typedef {{ act: (...args: any[]) => unknown, refresh: (...args: any[]) => unknown,
 * render: (...args: any[]) => unknown, account?: Record<string | symbol, any> }} AppContext */
/** @type {Readonly<AppContext> | null} */
let _appCtx = null;
/** @param {AppContext} ctx */
export function initAppCtx(ctx) {
  if (_appCtx) throw new TypeError("App context already initialized");
  if (!ctx?.act || !ctx?.refresh || !ctx?.render) throw new TypeError("Invalid app context");
  return (_appCtx = Object.freeze({ ...ctx }));
}
export function getAppCtx() {
  if (!_appCtx) throw new TypeError("App context accessed before initAppCtx()");
  return _appCtx;
}
export function _resetAppCtxForTests() {
  _appCtx = null;
}
