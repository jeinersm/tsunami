// @ts-check
// The Classes tab on Train at home: today's class, the ski trip planner and trail map, every class, and the page for one.
// home-training.js shows it and keeps the log; home-class.js runs a class.
import { exerciseArt } from "./exercise-art.js?v=__BUILD__";
import { runClass } from "./home-class.js?v=__BUILD__";
import {
  classById,
  CLASSES,
  classMinutes,
  nextTrip,
  PLAN_DAYS,
  SKI,
  STRETCHES,
  TEAM_TRIP,
} from "./home-classes.js?v=__BUILD__";
import { inClass } from "./home-gear.js?v=__BUILD__";
import { best, today } from "./home-log.js?v=__BUILD__";
import { daysBetween, pickToday, planAhead, share, teamClass, todayPoster } from "./home-today.js?v=__BUILD__";
import { MUSIC } from "./home-music.js?v=__BUILD__";
import { poster, trailMap } from "./home-posters.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const RUNS = { green: "Green run", blue: "Blue run", black: "Black run", lodge: "Lodge" };

/** What the page lends to this tab.
 * @typedef {{ saved: import("./home-log.js").Saved, state: { cls: string, group: boolean }, keep: () => void,
 *   draw: (focus?: string) => void, show: (screen: string, more?: object) => void, host: Element,
 *   news: () => Element | null, safety: () => Element[], fold: (title: string, small: string, body: any) => Element, howTo: (x: any) => Element,
 *   pickers: (exercises: { kit?: string }[], stretch?: boolean) => (Element | null)[], dayText: (on: string) => string, mark: import("./coach-reads.js").Mark }} Page */
/** @param {Page} page */
export function studio(
  { saved, state, keep, draw, show, host, news, safety, fold, howTo, pickers, dayText, mark },
) {
  const open = (c) => show("class", { cls: c.id });
  /** @param {any} c a class @returns {(b: any) => ReturnType<typeof inClass>[]} the exercises of one of its blocks */
  const stations = (c) => (b) => b.stations.map((id) => inClass(id, saved.gear, c, b));
  const facts = (c) =>
    [c.run && RUNS[c.run], c.kind, classMinutes(c) + "\u00a0min", c.easy && !c.stretch && "no jumping"].filter(Boolean)
      .join("\u00a0· ");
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
  /** The one to do today, big. */
  function todays() {
    const pick = pickToday(now, saved);
    return todayPoster(
      pick,
      h("button", { class: "btn", text: pick.go, onclick: () => open(classById(pick.cls || "")) }),
    );
  }

  /** Counts back from the first day of the team's trip, or of their own. */
  function trip() {
    const next = nextTrip(now, saved.trip), days = next ? daysBetween(now, next.start) : NaN, away = days <= 0;
    const ahead = planAhead(now, saved), team = next?.team ? teamClass(now, next.start) : null;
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
          ? dates + (team ? "Until your own plan starts" : "Your plan starts") + " " + dayText(ahead[0].on) +
            (team ? ", everyone does the same class each week." : ". You can do any ski class before then too.")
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
      team
        ? h("div", { class: "play-list" }, card(team, "This week's class"))
        : ahead.length
        ? h("div", { class: "play-list" }, ahead.slice(0, 3).map((p) => card(classById(p.id), dayText(p.on))))
        : null,
      !team && ahead.length > 3
        ? h("p", { class: "muted", text: "Then " + (ahead.length - 3) + " more before you go." })
        : null,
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
        { class: "home-part", id: "home-stretch" },
        h("h3", { text: "Mobility" }),
        h("p", {
          class: "muted",
          text: "These keep you moving. Do Bend and Snap before practice, and the other two on any day.",
        }),
        list(STRETCHES.filter((c) => c.moves)),
        h("h3", { text: "Stretch" }),
        h("p", {
          class: "muted",
          text: "Hold these. Do Wring Out on the pool deck after every practice, or Long and Loose once you're home.",
        }),
        list(STRETCHES.filter((c) => !c.moves)),
      ),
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
      h(
        "section",
        { class: "home-part" },
        h("h3", { text: "Any season" }),
        list(CLASSES.filter((c) => !c.ski && !c.stretch)),
      ),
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
    const top = best(saved, c.id);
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
      mark(`class:${c.id}`, c.name, [c.about, c.polo, c.blocks]),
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
                "Do " + c.name + " with me? It takes " + classMinutes(c) + " minutes, in Tsunami's app.",
                c.id,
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
      h("button", {
        class: "btn primary home-go",
        text: c.stretch ? "Start stretching" : "Start class",
        onclick: () => show("running"),
      }),
      pickers(c.blocks.flatMap(stations(c)), c.stretch),
      c.blocks.map((b) =>
        h(
          "section",
          { class: "home-part" },
          h("h3", { text: b.title }),
          h("p", {
            class: "muted",
            text: b.each
              ? b.work + " seconds each, on each side if there are two"
              : b.work + " seconds each, " + b.rest + " seconds rest" +
                (b.rounds > 1 ? ", " + b.rounds + " rounds" : ""),
          }),
          h(
            "div",
            {},
            stations(c)(b).map((x) => fold(x.name, x.levels[saved.level], [exerciseArt(x.art, x.name), howTo(x)])),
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
      gear: saved.gear,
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
