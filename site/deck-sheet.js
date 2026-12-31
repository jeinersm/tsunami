// @ts-check
// What a coach saved on this phone for a practice: the emergency sheet and the check-in list. Used by check-in
// (coach-checkin.js), and by offline.html when the app is opened with no connection.
import { CHECKIN_LIST, DECK_SHEET, purgeExpiredOffline } from "./saved-schedule.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const tel = (n) => h("a", { href: "tel:" + n.replace(/[^\d+]/g, ""), text: n });
const byName = (a, b) => a.name.localeCompare(b.name);

function read(key) {
  try {
    const d = JSON.parse(localStorage.getItem(key) || "null");
    return d && d.expiresAt && Date.now() <= d.expiresAt && Array.isArray(d.rows) ? d : null;
  } catch (_) {
    return null;
  }
}

// What to know before calling an emergency contact. Above the number, so it is read first.
export const beforeCall = (note) =>
  note ? h("div", { class: "medical" }, h("b", { text: "Before you call: " }), note) : null;

// Everyone on the sheet, health notes first.
export function emergencyRows(rows) {
  if (!rows.length) return h("p", { class: "empty", text: "No confirmed players on this roster." });
  const health = (r) => Number(Boolean(r.medical_notes || r.allergies));
  return h(
    "div",
    { class: "ice-list" },
    [...rows].sort((a, b) => health(b) - health(a) || byName(a, b)).map((r) =>
      h(
        "div",
        { class: "ice-row" },
        h("div", { class: "row" }, h("b", { text: r.name }), h("span", { class: "muted", text: r.role })),
        r.medical_notes ? h("div", { class: "medical" }, h("b", { text: "Medical: " }), r.medical_notes) : null,
        r.allergies ? h("div", { class: "medical" }, h("b", { text: "Allergies: " }), r.allergies) : null,
        beforeCall(r.emergency_note),
        r.emergency_name || r.emergency_phone
          ? h(
            "div",
            { class: "sub" },
            h("b", { text: "Emergency: " }),
            (r.emergency_name || "") + (r.emergency_relationship ? " (" + r.emergency_relationship + ")" : "") + " ",
            r.emergency_phone ? tel(r.emergency_phone) : null,
          )
          : h("div", { class: "muted", text: "No emergency contact on file." }),
      )
    ),
  );
}

// Reading only, for when the app can't tell who is signed in: one panel for each practice with something saved.
// Signing out removes all of it.
export function savedDeckPanels() {
  purgeExpiredOffline();
  let keys = [];
  try {
    keys = Object.keys(localStorage);
  } catch (_) { /* nothing saved */ }
  const ids = new Set(
    keys.flatMap((k) =>
      [DECK_SHEET, CHECKIN_LIST].filter((start) => k.startsWith(start)).map((s) => k.slice(s.length))
    ),
  );
  return [...ids].map((id) => {
    const sheet = read(DECK_SHEET + id), list = read(CHECKIN_LIST + id);
    if (!sheet && !list) return null;
    const { title, when } = sheet || list;
    const going = (list?.rows || []).map((s) => ({
      name: ((s.first_name || "") + " " + (s.last_name || "")).trim() || "Someone",
      here: !!s.checked_in_at,
    })).sort(byName);
    return h(
      "section",
      { class: "panel", "data-k": "saved-deck:" + id },
      h("h2", { text: "Saved for check-in" }),
      h("p", { class: "sub", text: [title, when].filter(Boolean).join(" · ") }),
      sheet
        ? h("details", {}, h("summary", { text: "Emergency sheet" }), emergencyRows(sheet.rows))
        : h("p", { class: "sub", text: "No emergency sheet was saved on this phone for this practice." }),
      list
        ? h(
          "details",
          {},
          h("summary", { text: plural(going.length, "player") + " signed up" }),
          h("ul", {}, going.map((s) => h("li", { text: s.name + (s.here ? " · checked in" : "") }))),
        )
        : null,
      h("p", { class: "sub", text: "To check people in, you need a connection." }),
    );
  }).filter(Boolean);
}
