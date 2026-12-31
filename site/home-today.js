// @ts-check
// What to do today: one answer for the card at the top of Training (today-card.js) and for the Classes tab on Train at
// home. Also the class everyone going on a ski trip does each week. No database calls.
import { classById, classForToday, classMinutes, nextTrip, PLAN_DAYS, skiPlan } from "./home-classes.js?v=__BUILD__";
import { DAYS } from "./home-exercises.js?v=__BUILD__";
import { nextUp, weekOf } from "./home-log.js?v=__BUILD__";
import { poster } from "./home-posters.js?v=__BUILD__";
import { add, h, plural, tm } from "./view-helpers.js?v=__BUILD__";

/** @param {string} day @param {number} by */
const shift = (day, by) => new Date(Date.parse(day) + by * 864e5).toISOString().slice(0, 10);
/** @param {string} from @param {string} to */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

let styles;
/** The styles for all of Train at home load with it, so the first screen stays small. */
export const styled = () =>
  styles ??= new Promise((done) => {
    add(
      document.head,
      h("link", { rel: "stylesheet", href: "home-training.css?v=__BUILD__", onload: done, onerror: done }),
    );
  });

/** The class everyone going on a ski trip does this week. It gets harder each week, and stops when each person's own plan
 * starts. @param {string} now @param {string} start the first day of the trip */
export function teamClass(now, start) {
  const plan = shift(start, -PLAN_DAYS);
  if (now >= plan) return null;
  const order = ["diamond", "moguls", "powder", "chair", "bunny"];
  return classById(order[Math.min(weekOf(plan) - weekOf(now), order.length - 1)]);
}

/** Someone's ski classes so far. @param {import("./home-log.js").Saved} saved */
export const skied = (saved) => saved.log.filter((e) => e.class !== "apres" && classById(e.class || "")?.ski);
/** Their ski plan from today on. @param {string} now @param {import("./home-log.js").Saved} saved */
export function planAhead(now, saved) {
  const trip = nextTrip(now, saved.trip);
  if (!trip || trip.start <= now) return [];
  // A class done today counts for today, so the plan carries on from the day after tomorrow.
  const from = skied(saved).some((e) => e.on === now) ? shift(now, 2) : now;
  return skiPlan(from, trip.start, skied(saved).length);
}

/** What someone booked at the pool. @typedef {{ ahead?: { id: string, name: string, start: number, place: string, event?: boolean },
 *   today?: boolean, yesterday?: boolean }} Pool */
/** @typedef {{ lead: string, title: string, why: string, light: string, pic: string, to: string, go: string,
 *   cls?: string, also?: { to: string, go: string } }} Pick */
/** @param {string} now @param {import("./home-log.js").Saved} saved @param {{ pool?: Pool, program?: boolean }} [more]
 * program: this is the card on Training. It can also suggest the 12-week program, and it says that these are workouts to
 * do at home, because nothing around it does. @returns {Pick} */
export function pickToday(now, saved, { pool = {}, program = false } = {}) {
  /** @param {string} lead */
  const home = (lead) => program ? "Train at home: " + lead[0].toLowerCase() + lead.slice(1) : lead;
  /** @param {string} id @param {string} [why] @param {string} [lead] */
  const cls = (id, why, lead = home("Today's class")) => {
    const c = /** @type {any} */ (classById(id));
    return {
      lead,
      title: c.name,
      why: why || c.about,
      light: c.light,
      pic: c.id,
      to: "#at-home/" + c.id,
      go: !program ? "Open " + c.name : c.stretch ? "Open the stretch" : "Open the home workout",
      cls: c.id,
    };
  };
  if (pool.ahead) {
    return {
      lead: "Today",
      title: pool.ahead.name + " at " + tm(pool.ahead.start),
      why: "At " + pool.ahead.place +
        (pool.ahead.event ? ". See you there." : ". Loosen up on the pool deck before you get in."),
      light: "blue",
      pic: "pool",
      to: "#practice-" + pool.ahead.id,
      go: pool.ahead.event ? "See the details" : "See your practice",
      also: pool.ahead.event ? undefined : { to: "#at-home/snap", go: "Open a warm-up" },
    };
  }
  const more = home("If you want more"), did = saved.log.filter((e) => e.on === now).at(-1);
  if (did?.class === "lights") return cls("lights", "Done for today. See you tomorrow.", more);
  if (classById(did?.class || "")?.stretch) return cls("lights", "You stretched today. This one is for bedtime.", more);
  if (did) return cls("loose", "You did " + did.title + " today. Finish with a good stretch.", home("Stretch it out"));
  if (pool.today) {
    return cls("loose", "A good stretch for everything practice made tight.", home("Stretch after practice"));
  }

  const trip = nextTrip(now, saved.trip), days = trip ? daysBetween(now, trip.start) : NaN;
  if (days <= 0) return cls("apres", "Legs up. You skied today.", "A stretch for after skiing");
  const planned = planAhead(now, saved).find((p) => p.on === now);
  if (planned) return cls(planned.id, "From your ski plan.");
  if (days <= PLAN_DAYS) return cls("apres", "A rest day in your ski plan. Stretch if you feel like it.", more);

  const pick = classForToday(now, saved.log, saved.goalie);
  if (pick.tired) return cls(pick.id, "You worked hard yesterday, so here's an easier one.");
  // The day after practice: exercises for the shoulders one time, and a stretch for them the next.
  if (pool.yesterday) {
    const id = Date.parse(now) / 864e5 % 2 ? "cold" : "season";
    return cls(id, "You had practice yesterday, so this one looks after your throwing arm.");
  }
  const next = nextUp(saved);
  if (program && next && saved.log.some((e) => e.week && daysBetween(e.on, now) <= 21)) {
    const day = DAYS[next.day];
    return {
      lead: home("Next in your 12 weeks"),
      title: day.title,
      why: "Week " + next.week + ". " + day.about,
      light: day.light,
      pic: next.day,
      to: "#at-home/" + next.week + "-" + next.day,
      go: "Open the home workout",
    };
  }
  const team = trip?.team && teamClass(now, trip.start);
  if (team && !saved.log.some((e) => e.class === team.id && weekOf(e.on) === weekOf(now))) {
    const why = "A home workout to get ready for the ski trip. Everyone going is doing it.";
    return cls(team.id, why, home("This week's ski class"));
  }
  return cls(saved.log.length ? pick.id : "tea");
}

/** The card itself. @param {Pick} pick @param {Element} action */
export const todayPoster = (pick, action) =>
  h(
    "div",
    { class: "home-poster", "data-light": pick.light, id: "home-today" },
    poster(pick.pic),
    h("p", { text: pick.lead }),
    h("h3", { text: pick.title }),
    h("p", { text: pick.why }),
    action,
  );

/** Sends words and a link through the phone's share sheet, or copies them. @param {HTMLElement} button
 * @param {string} text @param {string} [open] what the link opens on Train at home */
export async function share(button, text, open) {
  const url = location.origin + "/#at-home" + (open ? "/" + open : "");
  try {
    if (navigator.share) await navigator.share({ text, url });
    else {
      await navigator.clipboard.writeText(text + " " + url);
      button.textContent = "Copied. Paste it to them.";
    }
  } catch (_) { /* they closed the share sheet */ }
}

/** The part of a ski trip's event about getting ready for it. @param {string} now @param {string} start its first day */
export function trainTogether(now, start) {
  const days = daysBetween(now, start), team = teamClass(now, start);
  const link = (href, text) => h("a", { class: "btn sm", href, text });
  return [
    h("h4", { text: "Train for it together" }),
    h("p", {
      text: team
        ? "Everyone going does the same home workout each week. This week it's " + team.name + ", " +
          classMinutes(team) + " minutes."
        : days > 3
        ? plural(days, "day") + " to go. Do a ski workout at home every other day until you leave."
        : days > 0
        ? "It's too close to train hard now. Stretch, sleep and arrive with fresh legs."
        : "Do Après in the evening, and stop for the day while your legs still feel good.",
    }),
    h(
      "div",
      { class: "row wrap" },
      team
        ? link("#at-home/" + team.id, "Open " + team.name)
        : days > 3
        ? link("#at-home/classes", "Open your ski plan")
        : link("#at-home/apres", "Open Après"),
      days > 3
        ? h("button", {
          class: "btn sm",
          text: "Invite a teammate",
          onclick: (e) =>
            share(
              e.currentTarget,
              "I'm doing " + (team ? team.name + ", a home workout" : "a home workout") +
                " to get ready for the ski trip. Do it with me?",
              team ? team.id : "classes",
            ),
        })
        : null,
    ),
  ];
}
