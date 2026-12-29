// DOM construction and display helpers shared by the browser views.
const handlers = new WeakMap();

function rememberHandler(element, type, listener) {
  element.addEventListener(type, listener);
  if (!handlers.has(element)) handlers.set(element, new Map());
  handlers.get(element).set(type, listener);
}

// Kept elements need the handlers from the latest render, including callbacks that close over roster data.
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
        e[k] = v;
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
function nodes(kids) {
  return kids.flat(2).filter((c) => c != null && c !== false).map((c) =>
    c.nodeType ? c : document.createTextNode(String(c))
  );
}
export function fill(box, ...kids) {
  box.replaceChildren(...nodes(kids));
  return box;
}
export function add(box, ...kids) {
  box.append(...nodes(kids));
  return box;
}

// The privacy policy and the culture pledge are optional; the database asks for the others before a signup.
export const agreementName = (a) =>
  a.title ||
  (a.kind === "privacy"
    ? "Privacy policy"
    : a.kind === "team_culture_pledge"
    ? "Team culture pledge"
    : a.kind === "usa_water_polo"
    ? "USA Water Polo membership"
    : "Team code of conduct");
export const requiredAgreement = (a) => a.kind !== "privacy" && a.kind !== "team_culture_pledge";

// Shapes of what is coming, while it loads (.loading in styles.css). Screen readers get the words. "rows" is for screens
// that aren't a list of practices.
export const loading = (text, rows = true) =>
  h("div", { class: rows ? "loading rows" : "loading" }, h("span", { class: "sr", text }), h("i"), h("i"), h("i"));

export const TZ = "America/Los_Angeles";
export const F = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(ms));
export const tm = (ms) => F(ms, { hour: "numeric", minute: "2-digit" });
export function range(p) {
  const a = tm(p.start), b = tm(p.end);
  return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + "–" + b;
}
export function whenText(p) {
  const d = (x) => F(x, { weekday: "short", month: "short", day: "numeric" });
  return d(p.start) === d(p.end) ? range(p) : d(p.start) + " " + tm(p.start) + " – " + d(p.end) + " " + tm(p.end);
}
export const dateBox = (p) =>
  h(
    "div",
    { class: "date" },
    h("span", { class: "d", text: F(p.start, { weekday: "short" }) }),
    h("span", { class: "n", text: F(p.start, { day: "numeric" }) }),
    h("span", { class: "d", text: F(p.start, { month: "short" }) }),
  );
export const ms = (iso) => (iso ? Date.parse(iso) : 0);
export const pacificDate = (msv) =>
  F(msv, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
export const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
// A count as a word ("two", "three"), a numeral past ten: how many USA Water Polo memberships the player is asked
// about.
export const countWord = (n) =>
  ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n);
export const money = (cents) =>
  "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const shortDate = (msv) => F(msv, { month: "short", day: "numeric", year: "numeric" });
// The export's statuses that mean the player has something to finish at USA Water Polo (same list as usaw_warning in
// SQL).
export const usawPrompting = (status) => status === "Action Required" || status === "Unpaid" || status === "Invalid";
export const usawStatusText = (status, asOf) =>
  status + (asOf ? " (as of " + shortDate(Date.parse(asOf + "T12:00:00Z")) + ")" : "");
// A membership plan in words: how often it bills, and what it covers.
export const planEvery = (pl) =>
  pl.billing === "once"
    ? "one payment · " + pl.duration_days + " days"
    : "every " + (pl.interval_count > 1 ? pl.interval_count + " " : "") + pl.interval +
      (pl.interval_count > 1 ? "s" : "");
export const planCovers = (pl) =>
  pl.practices_per_month == null ? "unlimited practices" : pl.practices_per_month + " practices a month";
// A date saved as YYYY-MM-DD, such as a birthday, in words.
export const dayText = (
  d,
) => (d ? F(Date.parse(d + "T12:00:00Z"), { month: "short", day: "numeric", year: "numeric" }) : "");
export const isoDay = (msv) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(msv),
  );
export const dt = (ms) => F(ms, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(ms);
export const upcomingTime = (
  msv,
  now,
) => (F(msv, { weekday: "short" }) === F(now, { weekday: "short" }) && msv - now < 864e5 ? tm(msv) : dt(msv));

// A search box that redraws only its list, because the page does not redraw while someone is typing.
export function liveList(id, draw) {
  const box = h("div", { id });
  fill(box, draw());
  return box;
}
export function redrawList(id, draw) {
  const box = document.getElementById(id);
  if (box) fill(box, draw());
}
export const reportDayText = (d) =>
  F(Date.parse(d + "T12:00:00Z"), { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
export const kindsText = (k) =>
  (k || []).map((
    x,
  ) => ({ practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" }[x] || x)).join(
    ", ",
  );

export function downloadCsv(name, head, rows) {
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
export const normalizeTheme = (v) => (THEMES.includes(v) ? v : "auto");
export function readTheme(storage = globalThis.localStorage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_KEY));
  } catch (_) {
    return "auto";
  }
}
export function applyTheme(theme, root = globalThis.document?.documentElement) {
  const mode = normalizeTheme(theme);
  if (!root) return mode;
  if (mode === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  return mode;
}
export function saveTheme(theme, storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  const mode = applyTheme(theme, root);
  try {
    if (mode === "auto") storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, mode);
  } catch (_) { /* ignore when storage is disabled */ }
  return mode;
}
export const applySavedTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  applyTheme(readTheme(storage), root);
export const isSunTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  root ? root.getAttribute("data-theme") === "sun" : readTheme(storage) === "sun";
export const toggleSunTheme = (storage = globalThis.localStorage, root = globalThis.document?.documentElement) =>
  saveTheme(isSunTheme(storage, root) ? "auto" : "sun", storage, root);

// A button that opens a short list below it: coach tools' groups, and the reports. Choosing something closes it, and so
// does a tap elsewhere or Escape (closeDrops).
export function dropList(name, current, items) {
  return h(
    "details",
    {
      class: "drop",
      "data-k": "drop:" + name,
      onclick: (e) => {
        if (e.target.closest("a, button")) e.currentTarget.open = false;
      },
    },
    h("summary", { "aria-current": current ? "true" : null, text: name }),
    h("div", { class: "drop-list" }, items),
  );
}
export function closeDrops(e) {
  for (const el of document.querySelectorAll("details.drop[open]")) {
    if (e.type === "click" ? el.contains(e.target) : e.key !== "Escape") continue;
    el.open = false;
    if (e.type !== "click" && el.contains(document.activeElement)) el.querySelector("summary").focus();
  }
}

// For a role="tablist": the arrow keys move between its tabs and open them, as screen readers tell people to expect.
export function tabKeys(e) {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!by) return;
  e.preventDefault();
  const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]')];
  const next = tabs[(tabs.indexOf(document.activeElement) + by + tabs.length) % tabs.length];
  next.focus();
  next.click();
}

// An explanation before a screen's main content: one line, and the rest opens on a tap.
export const explain = (line, more) => [
  h("p", { class: "sub", text: line }),
  h(
    "details",
    { class: "more-info", "data-k": "how:" + line },
    h("summary", {}, "How this works", h("span", { class: "sr", text: ": " + line })),
    h("p", { text: more }),
  ),
];

let _appCtx = null;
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
