// @ts-check
// Club events (#events): socials, trips, fundraisers, volunteering and meetings, with RSVPs. Fundraisers and volunteering
// also have shifts to take (James, December 30, 2026: shifts aren't for socials or trips). Tickets are sold
// on the linked page. An admin switches this on in Setup, Features (20261229150000_club_events_and_volunteers.sql).
import {
  ask,
  featureOn,
  isStaff,
  notificationHelpButton,
  S,
  sectionTitle,
  whyNoNames,
} from "./app-state.js?v=__BUILD__";
import { newsChoice } from "./club-news.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { add, F, h, ms, pacificDate, range, tm } from "./view-helpers.js?v=__BUILD__";

const SHIFT_KINDS = ["fundraiser", "volunteer"];
const KINDS = { social: "Social", fundraiser: "Fundraiser", volunteer: "Volunteering", meeting: "Meeting" };

const isSki = (event) => /\bski\b/i.test(event.title);
/** home-today.js, loaded only when there's a ski trip. @type {any} */
let atHome = null;

// Null while the feature is off.
export async function readEvents() {
  try {
    const events = await rpc("club_events_feed");
    // The page works without it, so a failed load only leaves that part out.
    if (events?.some(isSki)) atHome ??= await import("./home-today.js?v=__BUILD__").catch(() => null);
    return events;
  } catch (e) {
    if (/are off/.test(e.message)) return null;
    throw e;
  }
}

// The open form. The same element goes back in after each redraw, so what was typed survives a save that fails.
let editor = null;
addEventListener("hashchange", () => {
  editor = null;
});
/** A trip runs longer than a day, so it shows and asks for its last day. */
const longTrip = (e) => !!e.starts_at && ms(e.ends_at) - ms(e.starts_at) > 864e5;
const field = (label, input) => h("label", { class: "f" }, label, input);

async function openForm(event, act, redraw) {
  const { pacificToUtc } = await import("./practice-scheduling.js?v=__BUILD__");
  const clock = (iso) => iso ? F(ms(iso), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
  const input = (type, value, rest) => h("input", { type, value: value ?? "", ...rest });
  const title = input("text", event.title, { required: true, maxLength: 120 });
  const kind = h(
    "select",
    { onchange: () => shiftParts.forEach((part) => part.hidden = !withShifts()) },
    Object.entries(KINDS).map(([value, text]) => h("option", { value, text, selected: value === event.kind })),
  );
  const day = input("date", event.starts_at && pacificDate(ms(event.starts_at)), { required: true });
  const last = input("date", longTrip(event) ? pacificDate(ms(event.ends_at)) : "");
  const from = input("time", clock(event.starts_at), { required: true });
  const to = input("time", clock(event.ends_at), { required: true });
  const place = input("text", event.place, { maxLength: 200 });
  const details = h("textarea", { maxLength: 1000, rows: 3, text: event.details || "" });
  const link = input("url", event.link_url, { maxLength: 400, placeholder: "https://" });
  const guests = h("input", { type: "checkbox", checked: event.guests_ok !== false });
  const shifts = h("div", { class: "list" });
  const addShift = (s = {}) => {
    const row = h(
      "div",
      { class: "grid2", "data-shift": s.id || "" },
      field("Shift", input("text", s.title, { required: true, maxLength: 120, placeholder: "Booth, 2 to 4 PM" })),
      field("People needed", input("number", s.slots ?? 2, { required: true, min: 1, max: 100 })),
      h("button", { class: "btn sm ghost", type: "button", text: "Remove shift", onclick: () => row.remove() }),
    );
    add(shifts, row);
  };
  (event.shifts || []).forEach(addShift);
  // An event that already has shifts keeps showing them, so someone's shift can't vanish unseen.
  const withShifts = () => SHIFT_KINDS.includes(kind.value) || event.shifts?.length > 0;
  const shiftParts = [
    h("h3", { text: "Volunteer shifts" }),
    shifts,
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn sm", type: "button", text: "Add shift", onclick: () => addShift() }),
    ),
  ];
  shiftParts.forEach((part) => part.hidden = !withShifts());
  const close = () => {
    editor = null;
    redraw();
  };
  const form = h(
    "form",
    {
      class: "panel",
      onsubmit: (e) => {
        e.preventDefault();
        const start = pacificToUtc(day.value, from.value);
        let end = pacificToUtc(last.value || day.value, to.value);
        if (end <= start && !last.value) end += 864e5; // past midnight
        act(async () => {
          await rpc("coach_save_club_event", {
            p_id: event.id || null,
            p_kind: kind.value,
            p_title: title.value,
            p_place: place.value,
            p_starts: new Date(start).toISOString(),
            p_ends: new Date(end).toISOString(),
            p_details: details.value,
            p_link: link.value,
            p_guests_ok: guests.checked,
            p_shifts: (withShifts() ? [...shifts.children] : []).map((row) => {
              const [name, slots] = row.querySelectorAll("input");
              return { id: row.dataset.shift || null, title: name.value, slots: Number(slots.value) };
            }),
          });
          editor = null;
        }, () => "Event saved.");
      },
    },
    h("h3", { text: event.id ? "Edit event" : "Add event" }),
    field("Event name", title),
    field("What kind", kind),
    field("Date", day),
    field("Last day (optional, for a trip)", last),
    h("div", { class: "grid2" }, field("Start", from), field("End", to)),
    field("Place (optional)", place),
    field("Details (optional)", details),
    field("Ticket or donation link (optional)", link),
    h("label", { class: "check" }, guests, h("span", { text: "Players can bring a guest" })),
    ...shiftParts,
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", type: "button", text: "Close", onclick: close }),
      h("button", { class: "btn primary", type: "submit", text: "Save event" }),
    ),
  );
  editor = { id: event.id || "new", form };
  redraw();
  title.focus();
}

function shiftRow(shift, event, act) {
  const open = !event.cancelled && ms(event.ends_at) > S.now;
  const full = shift.taken >= shift.slots;
  const canRecord = isStaff() && featureOn("volunteer_ledger") && ms(event.starts_at) <= S.now;
  return [
    h(
      "div",
      { class: "li" },
      h(
        "div",
        {},
        h("b", { text: shift.title }),
        h("small", { text: shift.taken + " of " + shift.slots + " taken" }),
        shift.people?.length && !canRecord ? h("small", { text: shift.people.map((x) => x.name).join(", ") }) : null,
      ),
      !open ? null : shift.mine
        ? h("button", {
          class: "btn sm",
          text: "Give up shift",
          "aria-label": "Give up shift: " + shift.title,
          onclick: () => act(() => rpc("take_event_shift", { p_shift: shift.id, p_take: false }), "Shift given up."),
        })
        : full
        ? h("span", { class: "chip", text: "Full" })
        : h("button", {
          class: "btn sm",
          text: "Take shift",
          "aria-label": "Take shift: " + shift.title,
          onclick: () => act(() => rpc("take_event_shift", { p_shift: shift.id, p_take: true }), "Shift taken."),
        }),
    ),
    ...(canRecord
      ? shift.people.map((x) =>
        h(
          "div",
          { class: "li" },
          h("div", {}, h("b", { text: x.name })),
          h("button", {
            class: "btn sm",
            text: x.logged ? "Remove from record" : "Record shift",
            "aria-label": (x.logged ? "Remove from record: " : "Record shift: ") + x.name,
            onclick: () =>
              x.logged
                ? act(() => rpc("coach_unlog_volunteer", { p_id: x.logged }), "Removed from the volunteer record.")
                : act(
                  () => rpc("coach_log_volunteer", { p_user: x.user_id, p_on: null, p_what: null, p_shift: shift.id }),
                  "Shift recorded for " + x.name + ".",
                ),
          }),
        )
      )
      : []),
  ];
}

function whoIsGoing(event) {
  if (!event.count) return "No one yet";
  const mine = event.my_guests == null ? 0 : 1 + event.my_guests;
  if (!event.names_hidden || event.count <= mine) return event.count + " going: " + event.going.join(", ");
  return event.count + (mine ? " going, you included. " : " going. ") + whyNoNames();
}

/** @type {Intl.DateTimeFormatOptions} */
const LONG_DAY = { weekday: "long", month: "long", day: "numeric" };
const dayAt = (at) => F(at, LONG_DAY) + " at " + tm(at);
/** A ski trip's event says how to get ready for it, with the ski classes from Train at home. */
const skiBlock = (event) =>
  isSki(event) && atHome ? atHome.trainTogether(pacificDate(Date.now()), pacificDate(ms(event.starts_at))) : null;
function eventPanel(event, act, redraw) {
  const going = event.my_guests != null, over = ms(event.ends_at) <= S.now, open = !event.cancelled && !over;
  const answer = (yes, guests, said) =>
    act(() => rpc("answer_club_event", { p_event: event.id, p_going: yes, p_guests: guests }), said);
  const times = { start: ms(event.starts_at), end: ms(event.ends_at) };
  return h(
    "section",
    { class: "panel", id: "event-" + event.id },
    h(
      "div",
      { class: "row between" },
      h("h3", { text: event.title }),
      h("span", {
        class: "chip" + (event.cancelled ? " bad" : going ? " good" : ""),
        text: event.cancelled ? "Canceled" : over ? "Over" : going ? "You're going" : KINDS[event.kind],
      }),
    ),
    h("p", {
      text: (longTrip(event)
        ? dayAt(times.start) + " to " + dayAt(times.end)
        : F(times.start, LONG_DAY) + " · " + range(times)) +
        (event.place ? " · " + event.place : ""),
    }),
    event.details ? h("p", { text: event.details }) : null,
    event.link_url
      ? h(
        "div",
        { class: "row" },
        h("a", {
          class: "btn sm",
          href: event.link_url,
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Tickets and more ↗",
        }),
      )
      : null,
    h("p", { class: "muted", text: whoIsGoing(event) }),
    open
      ? h(
        "div",
        { class: "row wrap" },
        going
          ? h("button", { class: "btn sm", text: "I can't go", onclick: () => answer(false, 0, "Answer saved.") })
          : h("button", { class: "btn sm", text: "I'm going", onclick: () => answer(true, 0, "You're going.") }),
        going && event.guests_ok
          ? h("button", {
            class: "btn sm",
            text: event.my_guests ? "Not bringing a guest" : "Bring a guest",
            onclick: () => answer(true, event.my_guests ? 0 : 1, "Answer saved."),
          })
          : null,
      )
      : null,
    open ? skiBlock(event) : null,
    event.shifts.length
      ? [
        h("h4", { text: "Volunteer shifts" }),
        h("div", { class: "list" }, event.shifts.flatMap((s) => shiftRow(s, event, act))),
      ]
      : null,
    isStaff() && open
      ? h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn sm ghost",
          text: "Edit",
          "aria-label": "Edit " + event.title,
          onclick: () => openForm(event, act, redraw),
        }),
        h("button", {
          class: "btn sm ghost",
          text: "Cancel event",
          "aria-label": "Cancel event: " + event.title,
          onclick: async () => {
            if (
              await ask(
                "Cancel " + event.title + "?",
                (event.count === 1 ? "1 person is" : event.count ? event.count + " people are" : "No one is") +
                  " going. It stays on the list, marked canceled, and members with notifications on hear about it.",
                "Cancel event",
                true,
              )
            ) act(() => rpc("coach_cancel_club_event", { p_id: event.id }), "Event canceled.");
          },
        }),
      )
      : null,
  );
}

export function eventsPage(events, act, redraw) {
  const top = [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    sectionTitle("Club events", "team"),
  ];
  if (!events) return [...top, h("div", { class: "empty", text: "Club events aren't open right now." })];
  const draw = (e) => editor?.id === e.id ? editor.form : eventPanel(e, act, redraw);
  const over = events.filter((e) => ms(e.ends_at) <= S.now).reverse();
  const coming = events.filter((e) => !over.includes(e));
  return [
    ...top,
    S.me ? newsChoice("events", act, "Tell me about new club events") : null,
    S.me ? notificationHelpButton() : null,
    isStaff() && !editor
      ? h(
        "div",
        { class: "row" },
        h("button", { class: "btn primary", text: "Add event", onclick: () => openForm({}, act, redraw) }),
      )
      : null,
    editor?.id === "new" ? editor.form : null,
    ...(coming.length
      ? coming.map(draw)
      : [h("div", { class: "empty", text: "No events coming up. Somebody throw a party." })]),
    over.length
      ? h(
        "details",
        { "data-k": "past-events" },
        h("summary", { text: "Last 90 days (" + over.length + ")" }),
        over.map(draw),
      )
      : null,
  ];
}
