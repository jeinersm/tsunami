// @ts-check
// How the app dresses up for Pride, Splish, Montreal and a player's first practice. app.js loads this and seasonal.css
// only while one of them is on (dressUp). Splish and Montreal follow the club's own calendar: a club event with "Splish"
// in its name, and a tournament with "Montreal" in its name or pool.
import { S } from "./app-state.js?v=__BUILD__";
import { add, F, h, ms, pacificDate, plural, tm } from "./view-helpers.js?v=__BUILD__";

const SPLISH_LEAD = 21, MONTREAL_LEAD = 56, COUNTDOWN = 14; // days
// Where the decoration may show: never on a payment, safety, account or coach screen.
const SCREENS = new Set([
  "practices",
  "training",
  "plan",
  "plays",
  "skills",
  "sets",
  "new-player",
  "news",
  "tournaments",
  "events",
]);

const today = () => pacificDate(S.now);
const daysTo = (day) => Math.round((Date.parse(day) - Date.parse(today())) / 864e5);
const inJune = () => today().slice(5, 7) === "06";
// "2027-07-29" as "July 29". Noon UTC is the same day in Pacific time.
const longDay = (day) => F(Date.parse(day + "T12:00:00Z"), { month: "long", day: "numeric" });

function splish() {
  const event = S.splish;
  if (!event || ms(event.ends_at) <= S.now) return null;
  const days = daysTo(pacificDate(ms(event.starts_at)));
  return days <= SPLISH_LEAD ? { event, days, week: days < 7 } : null;
}

const isMontreal = (t) => /montr[eé]al/i.test(t.name + " " + (t.pool_name || ""));
function montreal() {
  const t = S.tournaments?.find((one) => isMontreal(one) && one.ends_on >= today());
  if (!t) return null;
  const days = daysTo(t.starts_on);
  const week = t.golden_gate_from ? t.golden_gate_from <= today() : days <= 3;
  return week || days <= MONTREAL_LEAD ? { t, days, week } : null;
}

// The styles, ready before the first card that needs them is drawn.
export const styled = () =>
  new Promise((done, failed) => {
    add(
      document.head,
      h("link", { rel: "stylesheet", href: "seasonal.css?v=__BUILD__", onload: done, onerror: failed }),
    );
  });

// Under the team name, where it usually says "Practice signup".
export function label() {
  if (!SCREENS.has(S.view)) return null;
  const trip = montreal();
  if (trip?.week) return "Bonjour, Montreal";
  if (splish()?.week) return "Splish week";
  if (inJune()) return "Happy Pride";
  return trip && trip.days <= COUNTDOWN ? "Montreal in " + plural(trip.days, "day") : null;
}

export function dress() {
  const shown = !!S.session && SCREENS.has(S.view) && document.documentElement.dataset.theme !== "sun";
  const list = document.documentElement.classList, show = splish()?.week;
  // One decoration at a time, so the curtain takes over from the rainbow in a June show week.
  list.toggle("splish", shown && !!show);
  list.toggle("pride", shown && !show && inJune());
  list.toggle("first-week", shown && !!S.season?.first);
}

const card = (id, picture, title, ...kids) =>
  h(
    "section",
    { class: "card seasonal", id, "aria-labelledby": id + "-title" },
    picture && h("div", { class: picture, "aria-hidden": "true" }),
    h("div", { class: "words" }, h("h2", { id: id + "-title", text: title }), ...kids),
  );

function narwhalCard() {
  if (!S.season?.first) return null;
  const next = S.practices.filter((p) => !p.cancelled && p.start > S.now && S.mine[p.id]?.status === "confirmed")
    .sort((a, b) => a.start - b.start)[0];
  const soon = next && daysTo(pacificDate(next.start)) < 7;
  return card(
    "first-practice",
    "narwhal",
    "You're a narwhal now",
    h("p", {
      text: "First practice done. " +
        (next
          ? "See you " + F(next.start, soon ? { weekday: "long" } : { month: "long", day: "numeric" }) + "."
          : "Sign up for your next one below."),
    }),
  );
}

function splishCard() {
  const show = splish();
  if (!show) return null;
  const { event, days } = show, start = ms(event.starts_at);
  const evening = Number(F(start, { hour: "numeric", hourCycle: "h23" })) >= 17;
  const when = days <= 0
    ? evening ? "tonight" : "today"
    : days === 1
    ? "tomorrow"
    : F(start, days < 7 ? { weekday: "long" } : { weekday: "long", month: "long", day: "numeric" });
  return card(
    "splish-card",
    "sequins",
    "Splish is " + when,
    h("p", { text: "Our drag show, " + tm(start) + (event.place ? " at " + event.place : "") + "." }),
    h(
      "div",
      { class: "acts" },
      event.link_url &&
        h("a", { class: "btn sm", href: event.link_url, target: "_blank", rel: "noopener", text: "Tickets and info" }),
      h("a", { class: "btn sm", href: "#events", text: "See who's going" }),
    ),
  );
}

function montrealCard() {
  const trip = montreal();
  if (!trip) return null;
  const { t, days, week } = trip;
  const button = (text) => h("div", { class: "acts" }, h("a", { class: "btn sm", href: "#tournaments", text }));
  if (week) {
    const dates = longDay(t.starts_on) + (t.ends_on === t.starts_on ? "" : " to " + longDay(t.ends_on));
    return card(
      "montreal-card",
      null,
      "Allez, Tsunami!",
      h("p", { text: t.name + ", " + dates + "." }),
      button("Open tournament"),
    );
  }
  const title = "Montreal in " + plural(days, "day");
  if (t.my_status === "spot") {
    const fee = {
      due: () => "Pay your tournament fee by " + longDay(t.my_pay_by) + ".",
      late: () => "Your tournament fee was due " + longDay(t.my_pay_by) + ".",
    }[t.my_payment]?.();
    return card(
      "montreal-card",
      null,
      title,
      h("p", { text: "You're on the roster." + (t.my_cap ? " You're wearing cap " + t.my_cap + "." : "") }),
      h(
        "ul",
        {},
        fee && h("li", { text: fee }),
        h("li", { text: "Check the expiration date on your passport." }),
      ),
      button("Open tournament"),
    );
  }
  if (!t.answers_open || (t.my_answer && t.my_answer !== "maybe")) return null;
  return card(
    "montreal-card",
    null,
    title,
    h("p", {
      text: t.response_due_on
        ? "Answer by " + longDay(t.response_due_on) + " if you want to play."
        : "Tell the coaches if you want to play.",
    }),
    button("Answer"),
  );
}

// At the top of Practices: the player's own news, then whichever of the two events comes first.
export function cards() {
  const show = splish(), trip = montreal();
  const both = [splishCard(), montrealCard()];
  if (show && trip && trip.days < show.days) both.reverse();
  const first = both.find(Boolean);
  return [narwhalCard(), first].filter(Boolean);
}
