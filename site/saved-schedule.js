// The practice schedule last loaded on this phone, for when there is no connection. Kept in this browser only: when,
// where, what and whether it's cancelled. Never who is going, what anyone paid or a coach's note. Signing out removes
// it. Shown by app.js, and by offline.html when the app itself can't load.
import { dateBox, F, h, pacificDate, tm, whenText } from "./view-helpers.js?v=__BUILD__";

const STORE = "tsunami.schedule";

export function saveSchedule(practices) {
  const list = practices.filter((p) => p.end > Date.now()).map((p) => ({
    id: p.id,
    start: p.start,
    end: p.end,
    title: (p.kind !== "practice" && p.name) || p.title,
    address: p.address,
    cancelled: !!p.cancelled,
  }));
  try {
    localStorage.setItem(STORE, JSON.stringify({ at: Date.now(), list }));
  } catch (_) { /* private browsing can refuse storage */ }
}
export function forgetSchedule() {
  try {
    localStorage.removeItem(STORE);
  } catch (_) { /* nothing saved */ }
}
export function savedSchedule() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    return saved && Array.isArray(saved.list) ? saved : null;
  } catch (_) {
    return null;
  }
}

// No answer at all, as opposed to an error the server sent. Each browser words it its own way.
export const noAnswer = (message) =>
  /failed to fetch|load failed|networkerror|network request failed|network connection was lost/i.test(message || "");

const loadedText = (at) =>
  pacificDate(at) === pacificDate(Date.now())
    ? "at " + tm(at)
    : F(at, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(at);

// loadedAt: when what is on screen was loaded, if anything is.
export function offlineBanner(loadedAt, tryAgain) {
  return h(
    "div",
    { class: "banner", id: "offline", role: "status" },
    h(
      "span",
      {},
      h("b", { text: navigator.onLine === false ? "You're offline. " : "We can't reach the server. " }),
      loadedAt
        ? "This is what loaded " + loadedText(loadedAt) + ", so it may have changed."
        : "Check your connection and try again.",
    ),
    h("button", { class: "btn sm", text: "Try again", onclick: tryAgain }),
  );
}

export function savedList(saved) {
  const list = saved ? saved.list.filter((p) => p.end > Date.now()) : [];
  if (!list.length) return null;
  return h(
    "section",
    { class: "panel", id: "saved-schedule" },
    h("h2", { text: "Coming up" }),
    h("p", { class: "sub", text: "To see your spots, sign up or cancel, you need a connection." }),
    h(
      "div",
      { class: "list" },
      list.map((p) =>
        h(
          "article",
          { class: "card short" },
          h(
            "div",
            { class: "head" },
            dateBox(p),
            h(
              "div",
              {},
              h("h3", { text: p.title }),
              h("div", { class: "t", text: whenText(p) }),
              p.address ? h("div", { class: "a", text: p.address }) : null,
            ),
            p.cancelled ? h("span", { class: "chip bad", text: "Cancelled" }) : null,
          ),
        )
      ),
    ),
  );
}
