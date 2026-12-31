// @ts-check
// The Classes tab on Train at home: today's class, the ski trip planner and trail map, every class, and the page for one.
// home-training.js shows it and keeps the log; home-class.js runs a class.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { runClass } from "./home-class.js?v=__BUILD__";
import {
  classById,
  CLASSES,
  classForToday,
  classKit,
  classMinutes,
  nextTrip,
  PLAN_DAYS,
  SKI,
  skiPlan,
  TEAM_TRIP,
} from "./home-classes.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { best, today } from "./home-log.js?v=__BUILD__";
import { MUSIC } from "./home-music.js?v=__BUILD__";
import { poster, trailMap } from "./home-posters.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const RUNS = { green: "Green run", blue: "Blue run", black: "Black run", lodge: "Lodge" };

/** What the page lends to this tab.
 * @typedef {{ saved: import("./home-log.js").Saved, state: { cls: string, group: boolean }, keep: () => void,
 *   draw: (focus?: string) => void, show: (screen: string, more?: object) => void, host: Element,
 *   news: () => Element | null, safety: () => Element[], share: (button: HTMLElement, text: string) => void, fold: (title: string, small: string, body: any) => Element, howTo: (x: any, noBand?: string) => any,
 *   levelPicker: () => Element, dayText: (on: string) => string, art: (id: string) => string,
 *   swapped: (id: string) => string | undefined }} Page */
/** @param {Page} page */
export function studio(
  { saved, state, keep, draw, show, host, news, safety, share, fold, howTo, levelPicker, dayText, art, swapped },
) {
  const open = (c) => show("class", { cls: c.id });
  const tell = (id, level) => swapped(id) || EXERCISES[id].levels[level];
  const facts = (c) =>
    [c.run && RUNS[c.run], c.kind, classMinutes(c) + " min", c.easy && c.id !== "apres" && "no jumping"].filter(Boolean)
      .join(" · ");
  /** @param {any} c @param {string} [when] */
  function card(c, when) {
    const times = saved.log.filter((e) => e.class === c.id).length;
    return h(
      "button",
      { class: "play-link home-pick", "data-light": c.light, onclick: () => open(c) },
      h("span", { class: "home-thumb" }, poster(c.id)),
      h(
        "span",
        {},
        when ? h("small", { text: when }) : null,
        h("b", { text: c.name }),
        h("small", { text: facts(c) + (!when && times ? " · done " + plural(times, "time") : "") }),
      ),
    );
  }
  const list = (all) => h("div", { class: "play-list" }, all.map((c) => card(c)));

  const now = today();
  /** Days until the trip: 0 or less once it has started, and NaN with no trip. */
  function daysToGo() {
    const next = nextTrip(now, saved.trip);
    return next ? Math.round((Date.parse(next.start) - Date.parse(now)) / 864e5) : NaN;
  }
  const skied = () => saved.log.filter((e) => e.class !== "apres" && classById(e.class || "")?.ski);
  function plan() {
    const next = nextTrip(now, saved.trip);
    if (!next || !(daysToGo() > 0)) return [];
    // A class done today counts for today, so the plan carries on from tomorrow or the day after.
    const from = skied().some((e) => e.on === now)
      ? new Date(Date.parse(now) + 2 * 864e5).toISOString().slice(0, 10)
      : now;
    return skiPlan(from, next.start, skied().length);
  }

  /** The one to do today, big. */
  function todays() {
    const did = saved.log.find((e) => e.class && e.on === now), days = daysToGo();
    const planned = plan().find((p) => p.on === now);
    const pick = classForToday(now, saved.log), resting = days > 0 && days <= PLAN_DAYS && !planned;
    const c = /** @type {any} */ (classById(
      did || days <= 0 || resting ? "apres" : planned ? planned.id : pick.id,
    ));
    const why = did?.class === "apres"
      ? "Done for today. See you tomorrow."
      : did
      ? "You did " + did.title + " today. If you feel stiff, finish with this."
      : planned
      ? "From your ski plan."
      : resting
      ? "A rest day in your ski plan. Stretch if you feel like it."
      : days <= 0
      ? "Legs up. You skied today."
      : pick.tired
      ? "You worked hard yesterday, so here's an easier one."
      : c.about;
    return h(
      "div",
      { class: "home-poster", "data-light": c.light, id: "home-today" },
      poster(c.id),
      h("p", { text: did || resting ? "If you want more" : "Today's class" }),
      h("h3", { text: c.name }),
      h("p", { text: why }),
      h("button", { class: "btn", text: "Open " + c.name, onclick: () => open(c) }),
    );
  }

  /** Counts back from the first day of the team's trip, or of their own. */
  function trip() {
    const next = nextTrip(now, saved.trip), days = daysToGo(), ahead = plan(), away = days <= 0;
    const change = (to) => {
      saved.trip = to;
      keep();
      draw("#home-trip h3");
    };
    const dates = next?.team ? "The team skis " + TEAM_TRIP.dates + ". " : "";
    return h(
      "div",
      { class: "set-card", id: "home-trip" },
      h("h3", {
        tabIndex: -1,
        text: days > 0
          ? plural(days, "day") + (next?.team ? " until the ski trip" : " until you ski")
          : away
          ? "Have a great trip"
          : "Going skiing?",
      }),
      h("p", {
        text: days > PLAN_DAYS
          ? dates + "Your plan starts " + dayText(ahead[0].on) + ". You can do any ski class before then too."
          : days > 0
          ? dates +
            (ahead.length > 1
              ? "Here's what to do and when. If you miss one, the plan moves it for you."
              : "It's too close to train hard now. Stretch, sleep and arrive with fresh legs.")
          : away
          ? "Do Après in the evening, and stop for the day while your legs still feel good."
          : "Say when you ski and get a plan that builds up to it. Every class helps your water polo too.",
      }),
      h(
        "label",
        { class: "f home-form" },
        "First day of skiing",
        h("input", {
          type: "date",
          value: next?.start || "",
          min: now,
          onchange: (e) => change(e.currentTarget.value === TEAM_TRIP.start ? "" : e.currentTarget.value),
        }),
      ),
      next?.team
        ? h("button", { class: "btn sm", text: "I'm not going", onclick: () => change("none") })
        : nextTrip(now, "")
        ? h("button", { class: "btn sm", text: "Use the team trip, " + TEAM_TRIP.dates, onclick: () => change("") })
        : null,
      ahead.length
        ? h("div", { class: "play-list" }, ahead.slice(0, 3).map((p) => card(classById(p.id), dayText(p.on))))
        : null,
      ahead.length > 3 ? h("p", { class: "muted", text: "Then " + (ahead.length - 3) + " more before you go." }) : null,
    );
  }

  function classes() {
    const done = new Set(SKI.map((c) => c.id).filter((id) => saved.log.some((e) => e.class === id)));
    return [
      news(),
      h("h3", { tabIndex: -1, text: "Classes" }),
      h("p", {
        class: "muted",
        text: "Press start and follow along. The clock moves you to each exercise, and the screen shows what's next.",
      }),
      todays(),
      h(
        "section",
        { class: "home-part" },
        h("h3", { text: "Ski season" }),
        h(
          "div",
          { class: "home-map" },
          trailMap(SKI, done, done.size + " of " + SKI.length + " ski classes done"),
          h("p", {
            text: done.size === SKI.length
              ? "You've done the whole mountain. Hot tub."
              : done.size
              ? done.size + " of " + SKI.length + " done. Each class you finish gets a flag."
              : "Six classes, from the bunny slope to the hot tub. Each one you finish gets a flag.",
          }),
        ),
        trip(),
        list(SKI),
      ),
      h("section", { class: "home-part" }, h("h3", { text: "Any season" }), list(CLASSES.filter((c) => !c.ski))),
      h("p", {
        class: "muted",
        text:
          "Doing the 12 weeks too? Do a class in place of the whole body session, and leave a day between hard ones.",
      }),
      h("div", {}, safety()),
    ];
  }

  /** Two choices side by side. @param {string} label @param {[string, boolean][]} options @param {() => boolean} get
   * @param {(value: boolean) => void} set */
  const either = (label, options, get, set) =>
    h(
      "div",
      { class: "seg home-tabs", role: "group", "aria-label": label },
      options.map(([text, value]) =>
        h("button", {
          text,
          "aria-pressed": String(get() === value),
          onclick: () => {
            set(value);
            draw();
            /** @type {any} */ ([...host.querySelectorAll(".seg button")].find((b) => b.textContent === text))
              ?.focus({ preventScroll: true });
          },
        })
      ),
    );
  function classScreen() {
    const c = classById(state.cls);
    if (!c) return [];
    const kit = classKit(c, (id) => !!swapped(id)), top = best(saved, c.id);
    return [
      h("button", { class: "btn sm", text: "← All classes", onclick: () => show("home", { tab: "classes" }) }),
      h(
        "div",
        { class: "home-poster", "data-light": c.light },
        poster(c.id),
        h("p", { text: facts(c) }),
        h("h3", { tabIndex: -1, text: c.name }),
        h("p", { text: c.about }),
      ),
      c.polo ? h("p", {}, h("b", { text: "In the pool: " }), c.polo) : null,
      top && c.count
        ? h("p", {}, h("b", { text: "Your best: " }), top + " " + c.count.what + " in the last round")
        : null,
      either("Who's here", [["Just me", false], ["With friends", true]], () => state.group, (yes) => state.group = yes),
      state.group
        ? h(
          "div",
          {},
          h("p", {
            class: "muted",
            text:
              "Put one screen where everyone can see it. You each start at a different exercise and move on when it says to.",
          }),
          h("button", {
            class: "btn sm",
            text: "Invite a teammate",
            onclick: (e) =>
              share(
                e.currentTarget,
                "Do " + c.name + " with me? It's a " + classMinutes(c) +
                  "-minute class in Tsunami's app, under Classes.",
              ),
          }),
        )
        : null,
      h(
        "div",
        { class: "home-pair home-music" },
        MUSIC[c.id].map(({ app, name, url }) =>
          h(
            "a",
            { class: "btn", href: url, target: "_blank", rel: "noopener" },
            h("b", { text: app }),
            h("small", { text: name }),
          )
        ),
      ),
      h("p", {
        class: "muted",
        text: "Press play in your music app, then come back and start. The beeps play over the music. On an iPhone, " +
          "turn off silent mode to hear them.",
      }),
      h("button", { class: "btn primary home-go", text: "Start class", onclick: () => show("running") }),
      kit.length ? h("p", {}, h("b", { text: "What helps: " }), kit.join(", ") + ".") : null,
      levelPicker(),
      c.blocks.map((b) =>
        h(
          "section",
          { class: "home-part" },
          h("h3", { text: b.title }),
          h("p", {
            class: "muted",
            text: b.work + " seconds each, " + b.rest + " seconds rest" +
              (b.rounds > 1 ? ", " + b.rounds + " rounds" : ""),
          }),
          h(
            "div",
            {},
            b.stations.map((id) =>
              fold(EXERCISES[id].name, tell(id, saved.level), [
                exerciseArt(art(id), EXERCISES[id].name),
                howTo(EXERCISES[id], swapped(id)),
              ])
            ),
          ),
        )
      ),
      h("button", { class: "btn", text: "Log it as done", onclick: () => show("finish", { took: 0 }) }),
    ];
  }
  function running() {
    const c = classById(state.cls);
    if (!c) return [];
    return [runClass({
      cls: c,
      group: state.group,
      level: saved.level,
      art,
      tell,
      onLevel: (level) => {
        saved.level = level;
        keep();
      },
      onDone: (took) => show("finish", { took }),
      // Someone who did a good part of it can still log it.
      onStop: (took) => took >= 5 ? show("finish", { took }) : show("class"),
    })];
  }
  return { classes, classScreen, running };
}
