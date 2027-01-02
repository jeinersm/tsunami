// @ts-check
// How the app dresses up for Pride, Splish, Montreal, a few holidays, lifetime milestones, a player's birthday and first practice. app.js loads this and seasonal.css
// only while one of them is on (dressUp). Splish and Montreal follow the club's own calendar: a team event with "Splish"
// in its name, and a tournament with "Montreal" in its name or pool.
import { $, daysToMyBirthday, isMyBirthdayWeek, S } from "./app-state.js?v=__BUILD__";
import { add, F, fill, h, ms, pacificDate, plural, tm } from "./view-helpers.js?v=__BUILD__";

const SPLISH_LEAD = 21, MONTREAL_LEAD = 56, COUNTDOWN = 14; // days
// Where the decoration may show: never on a payment, safety, account or coach screen.
const SCREENS = new Set([
  "practices",
  "training",
  "plan",
  "plays",
  "skills",
  "sets",
  "at-home",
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

// Holidays that dress the header for seven days, the last one the day itself. When two weeks overlap, the later one starts
// when the earlier one ends and runs on past its own day, so it still gets seven. The Eurovision final moves, so each year's date is added by hand.
const EUROVISION = { 2027: "05-15" };
const BLACK = "#161413";
// The last Sunday on or before a date: a month's last Sunday from its last day, its first from the 7th.
const sunday = (year, date) => {
  const at = new Date(year + "-" + date + "T12:00:00Z");
  return new Date(at.getTime() - at.getUTCDay() * 864e5).toISOString().slice(5, 10);
};
// Western Easter (the Meeus/Jones/Butcher rule), for the Hunky Jesus contest in Dolores Park.
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - c % 4) % 7;
  const n = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return "0" + Math.floor(n / 31) + "-" + String(n % 31 + 1).padStart(2, "0");
}
/** @type {{on: (year: number) => string | undefined, look: string, label: string, bar?: string, solemn?: boolean}[]} */
const HOLIDAYS = [
  { on: easter, look: "easter", label: "Hunky Jesus week" },
  { on: () => "03-31", look: "trans-day", label: "Trans Visibility Week" },
  { on: () => "04-26", look: "lesbian", label: "Lesbian Visibility" },
  { on: (year) => EUROVISION[year], look: "eurovision", label: "Douze points" },
  { on: () => "05-22", look: "rainbow", label: "Harvey Milk Day" },
  { on: () => "06-26", look: "rings", label: "Marriage Equality" },
  { on: (year) => sunday(year, "07-31"), look: "dore", label: "Dore Alley week", bar: BLACK },
  { on: () => "09-23", look: "bi", label: "Bi Visibility Week" },
  { on: (year) => sunday(year, "09-30"), look: "folsom", label: "Folsom week", bar: BLACK },
  { on: (year) => sunday(year, "10-07"), look: "rainbow", label: "Castro Street Fair" },
  { on: () => "10-11", look: "rainbow", label: "Coming Out Day" },
  { on: () => "10-31", look: "halloween", label: "Happy Halloween", bar: "#1c1210" },
  { on: () => "11-20", look: "trans-day", label: "Remembrance", solemn: true },
  { on: () => "12-01", look: "ribbon", label: "World AIDS Day", solemn: true },
];
function holiday() {
  const year = Number(today().slice(0, 4));
  let free = -Infinity; // the first day, counted from today, that no earlier holiday has
  for (
    const one of HOLIDAYS.map((h) => ({ ...h, days: daysTo(year + "-" + h.on(year)) }))
      .filter(({ days }) => !Number.isNaN(days)).sort((a, b) => a.days - b.days)
  ) {
    const start = Math.max(one.days - 6, free);
    if (start <= 0 && start + 7 > 0) return one;
    free = start + 7;
  }
  return null;
}
const LOOKS = [
  "trans-day",
  "eurovision",
  "dore",
  "folsom",
  "rainbow",
  "halloween",
  "easter",
  "ribbon",
  "lesbian",
  "bi",
  "rings",
];
// Icing on the header, unless the week already belongs to a holiday, Splish or Montreal. Only that player sees it.
const icing = () => isMyBirthdayWeek() && !holiday() && !splish()?.week && !montreal()?.week;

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

// Under the team name, where it usually says "Team app".
export function label() {
  if (!SCREENS.has(S.view)) return null;
  const trip = montreal();
  if (trip?.week) return "Bonjour, Montreal";
  if (splish()?.week) return "Splish week";
  const day = holiday();
  if (day) return day.label;
  if (isMyBirthdayWeek()) return daysToMyBirthday() ? "Birthday week" : "Happy birthday";
  if (inJune()) return "Happy Pride";
  return trip && trip.days <= COUNTDOWN ? "Montreal in " + plural(trip.days, "day") : null;
}

// The phone's status bar matches a dark header, and goes back after. app.js does the same for Olympic Club days.
let barred = false;
function statusBar(color) {
  if (!color && !barred) return;
  barred = !!color;
  const bars = /** @type {NodeListOf<HTMLMetaElement>} */ (document.querySelectorAll('meta[name="theme-color"]'));
  for (const bar of bars) {
    bar.dataset.usual ||= bar.content;
    bar.content = color || bar.dataset.usual;
  }
}
// gate: it is an Olympic Club day or a big tournament's week, whose header stays orange.
export function dress(gate = false) {
  const shown = !!S.session && SCREENS.has(S.view) && document.documentElement.dataset.theme !== "sun";
  const list = document.documentElement.classList, show = splish()?.week;
  // One decoration at a time, so the curtain takes over from the rainbow in a June show week.
  list.toggle("splish", shown && !!show);
  list.toggle("pride", shown && !show && inJune());
  list.toggle("first-week", shown && !!S.season?.first);
  const day = shown && !show ? holiday() : null, on = day && !(gate && day.bar) ? day : null;
  for (const look of LOOKS) list.toggle(look, on?.look === look);
  list.toggle("birthday", shown && icing());
  list.remove("iced");
  list.toggle("solemn", !!on?.solemn);
  statusBar(on?.bar);
}

// A surprise: tap the header while it is dressed up and the art throws something. Nothing on screen says so, nothing
// depends on it, and it never happens on a solemn day. The shapes are in seasonal.css, under .bits.
const PRIDE = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
/** @type {Record<string, [colors: string[], shape?: string]>} */
const BITS = {
  "easter": [["#f5a9b8", "#ffd75e", "#a3cdbd", "#c9b3f0"], "egg"],
  "trans-day": [["#5bcefa", "#f5a9b8", "#fff"]],
  "lesbian": [["#d52d00", "#ff9a56", "#fff", "#d362a4", "#a30262"]],
  "eurovision": [["#ffd75e", "#f4c64e", "#c98a22"], "sequin"],
  "rainbow": [PRIDE],
  "rings": [["#fff", "#f2c14e", "#f7dc93"]],
  "dore": [["#0000"], "heart"],
  "bi": [["#d60270", "#9b4f96", "#0038a8"]],
  "folsom": [["#1f3a93", "#d62839", "#f0cb4b", "#161413", "#e8e8e8", "#5aae6e"], "hanky"],
  "halloween": [["#0000"], "bat"],
};
const THROWN = 28;
function toss(look, x, y) {
  const [colors, shape = ""] = BITS[look];
  const bits = Array.from(
    { length: THROWN },
    (_, i) => h("i", { class: shape, style: "background-color:" + colors[i % colors.length] }),
  );
  const all = h("div", { class: "bits", "aria-hidden": "true" }, bits);
  add(document.body, all);
  const thrown = bits.map((bit) => {
    const side = (Math.random() - .5) * 340, up = 40 + Math.random() * 110, turn = (Math.random() - .5) * 900;
    // Bats fly off. Everything else goes up and falls.
    const end = shape === "bat"
      ? `translate(${x + side * 3}px,${y - 60 - up * 3}px) rotate(${turn / 30}deg)`
      : `translate(${x + side}px,${y + 260 + up}px) rotate(${turn}deg)`;
    return bit.animate([
      { transform: `translate(${x}px,${y}px)`, easing: "ease-out" },
      {
        transform: `translate(${x + side * .7}px,${y - up * .5}px) rotate(${turn / (shape === "bat" ? 60 : 3)}deg)`,
        offset: .3,
        easing: "ease-in",
      },
      { transform: end, opacity: 1, offset: .85 },
      { transform: end, opacity: 0 },
    ], { duration: 1300 + Math.random() * 500, fill: "forwards" }).finished;
  });
  Promise.allSettled(thrown).then(() => all.remove());
}
$("header.top").addEventListener("click", (e) => {
  const look = LOOKS.find((name) => document.documentElement.classList.contains(name));
  // The empty parts of the header, art included; its links and buttons keep their own taps.
  if (!look || !e.target.matches("header.top, #topin") || holiday()?.solemn) return;
  if (matchMedia("(prefers-reduced-motion:reduce)").matches || document.querySelectorAll(".bits").length > 4) return;
  toss(look, e.clientX, e.clientY);
  if (look === "rings") {
    const size = (px) => ({ backgroundSize: px + "px, 100% 100%" });
    e.currentTarget.animate(["auto 68", "auto 80", "auto 64", "auto 68"].map(size), {
      duration: 450,
      pseudoElement: "::after",
    });
  }
});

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

// Never the age, on the card or anywhere else.
function birthdayCard() {
  if (!isMyBirthdayWeek()) return null;
  const on = !daysToMyBirthday(), name = S.me?.first_name?.trim();
  return card(
    "birthday-card",
    "narwhal cake",
    on ? "Happy birthday" + (name ? ", " + name : "") : "It's your birthday week",
    h("p", {
      text: on ? "Please leave the birthday suit in the locker room." : "Blow out the narwhal and make a wish.",
    }),
  );
}

// Every practice ever, TeamUp history included. The season's own count is a quiet line (practices-view.js).
// The picture adds one thing each time (milestone-art.js).
// The database sends 10, 25 and every 50th; past 1,000 two lines take turns.
const LIFETIME = {
  10: "The suit is officially broken in.",
  25: "You've earned a sash.",
  50: "Fifty practices. You get pearls.",
  100: "Triple digits. Everybody curtsy.",
  150: "Someone get this narwhal a crown.",
  200: "Do you live here now?",
  250: "Your hair may never recover.",
  300: "Please go home.",
  350: "You did not go home.",
  400: "All that chlorine. Who does your skin?",
  450: "At this point you're part of the plumbing.",
  500: "They should name a lane after you.",
  550: "Everything you own smells like the pool.",
  600: "The lifeguards call you Mother.",
  650: "Even your eggbeater has an ego.",
  700: "We're out of sashes.",
  750: "You've spent more time wet than dry.",
  800: "Put it on your dating profile.",
  850: "This narwhal needs a bigger crown.",
  900: "You've outlasted every team group chat.",
  950: "Start writing your acceptance speech.",
  1000: "Icon. Legend. Prune.",
};
const BEYOND = ["Still here. Still gorgeous.", "We ran out of jokes before you ran out of practices."];
// Loaded only for a milestone, so no holiday waits for it. Its space is kept, so nothing moves when it arrives.
let art;
function drawMilestone(box, count) {
  if (art) return add(box, art.milestoneArt(count));
  import("./milestone-art.js?v=__BUILD__").then((m) => {
    art = m;
    fill(box, m.milestoneArt(count));
  }).catch(() => {/* the card is fine without its picture */});
}
function milestoneCard(openHundred) {
  const count = S.season?.lifetime;
  if (!count) return null;
  const words = LIFETIME[count] || BEYOND[count % 100 ? 0 : 1];
  const shown = card(
    "milestone-card",
    "scene",
    "Your " + count.toLocaleString("en-US") + "th practice",
    h("p", { text: words }),
    S.season.hundred?.practices === count &&
      h("div", { class: "acts" }, h("button", { class: "btn sm", text: "See your poster", onclick: openHundred })),
  );
  drawMilestone(shown.querySelector(".scene"), count);
  return shown;
}

// A round number of practices with one teammate, when both have asked to see it (shared_practices_for).
function sharedCard() {
  const shared = S.season?.shared;
  if (!shared) return null;
  return card(
    "shared-card",
    "narwhal pair",
    shared.practices + " practices with " + shared.name,
    h("p", { text: "That's " + shared.practices + " times in the same water. Only you two can see this." }),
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
      h("a", { class: "btn sm", href: "#events/" + event.id, text: "See who's going" }),
    ),
  );
}

function montrealCard() {
  const trip = montreal();
  if (!trip) return null;
  const { t, days, week } = trip;
  const button = (text) => h("div", { class: "acts" }, h("a", { class: "btn sm", href: "#tournaments/" + t.id, text }));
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
        : "Answer here if you want to play.",
    }),
    button("Answer"),
  );
}

// At the top of Practices: the player's own news, then whichever of the two events comes first.
export function cards(openHundred) {
  const show = splish(), trip = montreal();
  const both = [splishCard(), montrealCard()];
  if (show && trip && trip.days < show.days) both.reverse();
  const first = both.find(Boolean);
  return [birthdayCard(), narwhalCard(), milestoneCard(openHundred), sharedCard(), first].filter(Boolean);
}
