// @ts-check
// The practice schedule last loaded on this phone, for when there is no connection. Kept in this browser only: when,
// where, what and whether it's cancelled. Never who is going, what anyone paid or a coach's note. Signing out removes
// it. Shown by app.js, and by offline.html when the app itself can't load.
import { dateBox, F, h, pacificDate, tm, whenText } from "./view-helpers.js?v=__BUILD__";

const STORE = "tsunami.schedule";
// Emergency sheets a coach saved from check-in (coach-checkin.js), one for each practice.
export const DECK_SHEET = "tsunami_deck_ice_";
// Check-in lists saved for offline use on this device (coach-checkin.js), one for each practice.
export const CHECKIN_LIST = "tsunami_checkin_list_";
// Check-in taps waiting for a signal (checkin-queue.js).
export const CHECKIN_QUEUE = "tsunami.checkins";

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
// Signing out or changing accounts: the saved schedule goes, and so do emergency sheets (which hold medical notes),
// saved check-in lists, and check-ins that never reached the server.
export function forgetSchedule() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k === STORE || k === CHECKIN_QUEUE || k.startsWith(DECK_SHEET) || k.startsWith(CHECKIN_LIST)) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) { /* nothing saved */ }
}
// Remove expired emergency sheets and saved check-in lists. Both expire 15 minutes after practice ends, and a sheet within
// 2 hours of being saved, so health notes never outlast their 24-hour window on a phone.
export function purgeExpiredOffline(nowMs = Date.now()) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || (!k.startsWith(DECK_SHEET) && !k.startsWith(CHECKIN_LIST))) continue;
      try {
        const d = JSON.parse(localStorage.getItem(k) || "null");
        if (!d || !d.expiresAt || nowMs > d.expiresAt) localStorage.removeItem(k);
      } catch (_) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) { /* private browsing can refuse storage */ }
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

// Whether this phone keeps someone's sign-in. With no connection the app can't check it, but it's enough to open the pages
// that work without one. Signing out removes it.
export function savedSignIn() {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    return !!key && !!JSON.parse(localStorage.getItem(key) || "null")?.refresh_token;
  } catch (_) {
    return false;
  }
}

export const WAITING = "tsunami.waiting"; // whose account waits for approval: keepDoor() in app-state.js
export const savedWaiting = () => {
  try {
    return !!localStorage.getItem(WAITING);
  } catch (_) {
    return false;
  }
};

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

export function savedList(saved, refreshing = false) {
  const list = saved ? saved.list.filter((p) => p.end > Date.now()) : [];
  if (!list.length) return null;
  return h(
    "section",
    { class: "panel", id: refreshing ? "preview-schedule" : "saved-schedule" },
    h("h2", { text: "Coming up" }),
    h("p", {
      class: "sub",
      text: refreshing
        ? "Updating spots and availability…"
        : "To see your spots, sign up or cancel, you need a connection.",
    }),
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
            p.cancelled ? h("span", { class: "chip bad", text: "Canceled" }) : null,
          ),
        )
      ),
    ),
  );
}
