// @ts-check
// "On your own" in Swim sets & drills (swim-sets.js), loaded when someone opens it: one swim for a missed practice, six weeks
// for anyone who wants extra, every swim to pick from, and Tsunami Swim's practices. What someone swam goes in the Train at
// home log on this device (home-log.js), so it's all in one place.
import { addEntry, read, save, today } from "./home-log.js?v=__BUILD__";
import {
  DAYS,
  EXTRA,
  extraSwims,
  hour,
  JOIN_TSUNAMI_SWIM,
  MISSED_MINUTES,
  missedSwim,
  nextPractice,
  onClock,
  SCHEDULE,
  stepsOf,
  TSUNAMI_SWIM,
  WITH_TSUNAMI_SWIM,
  yardsOf,
} from "./solo-sets.js?v=__BUILD__";
import { swimMinutes } from "./team-sets.js?v=__BUILD__";
import { F, fill, h, plural } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./solo-sets.js").SoloSwim} SoloSwim */
/** @typedef {"missed" | "extra" | "all"} Choice */
/** course is the pool they picked, and line changes a distance to match it. setCard draws one of the written swims.
 * @typedef {{ line: (text: string) => string, slower: number, unit: string, length: number, tools: unknown[] }} Course tools are
 *   the buttons for the pool length and the large text */

/** @param {{ who?: string, offline?: boolean, open?: string, swims: any[], setCard: (s: any) => HTMLElement,
 *   position?: () => { id: string, name: string } | null | undefined }} options position is what they play, which the offline page can't look up. swims are
 *   the written ones, and open is the choice or the swim a link asked for
 * @returns {{ root: HTMLElement, draw: (course: Course) => void }} */
export function soloSwims({ who, offline = false, open = "", swims, setCard, position = () => null }) {
  /** @type {{ choice: Choice, minutes: number }} */
  const state = {
    choice: open === "solo-extra"
      ? "extra"
      : open === "solo-all" || swims.some((s) => s.id === open)
      ? "all"
      : "missed",
    minutes: 30,
  };
  const root = h("div", { class: "solo-swims" });
  /** @type {Course} */
  let course;
  // A picture keeps moving while the rest is drawn again.
  /** @type {Map<string, HTMLElement>} */
  const pictures = new Map();
  /** What was logged last, so a tap by mistake can be taken back. @type {{ id: string, where: string, tick?: string } | null} */
  let latest = null;

  const plan = () => read(who).swims;
  /** @param {{ title: string, minutes: number, yards?: number, where: string, tick?: string }} what */
  function log({ title, minutes, yards, where, tick }) {
    const saved = read(who);
    // Done already, such as the same swim twice in a week: taking this one back leaves the first one's mark.
    if (tick && saved.swims.done.includes(tick)) tick = undefined;
    if (tick) saved.swims.done.push(tick);
    const before = new Set(saved.log.map((e) => e.id));
    const kept = addEntry(saved, { on: today(), title, minutes, yards, swim: true });
    latest = { id: saved.log.find((e) => !before.has(e.id))?.id || "", where, tick };
    draw(course);
    const said = root.querySelector(`[data-said="${where}"]`);
    if (said && !kept) said.textContent = "This phone isn't saving anything right now, so it couldn't be logged.";
  }
  function undo() {
    const saved = read(who), was = latest;
    if (!was) return;
    saved.log = saved.log.filter((e) => e.id !== was.id);
    saved.swims.done = saved.swims.done.filter((x) => x !== was.tick);
    save(saved);
    latest = null;
    draw(course);
    /** @type {HTMLElement | null} */ (root.querySelector(`[data-log="${was.where}"]`))?.focus({ preventScroll: true });
  }
  /** What happened, next to the button that did it. @param {string} where */
  const said = (where) =>
    h(
      "div",
      { class: "row solo-said" },
      h("p", { role: "status", "data-said": where, text: latest?.where === where ? "Logged. Good work." : "" }),
      latest?.where === where && h("button", { class: "btn sm", text: "Undo", onclick: undo }),
    );

  /** @param {SoloSwim} s @param {string} [tick] */
  function card(s, tick) {
    const run = onClock(s, course.slower), minutes = swimMinutes(run), yards = yardsOf(s) * course.length / 25;
    let pic = pictures.get(s.title);
    if (!pic) {
      const box = h("div", { class: "swim-pic" });
      pictures.set(s.title, pic = box);
      import("./team-swims.js?v=__BUILD__").then((m) => m.cover(run)).then((art) => fill(box, art)).catch(() => {});
    }
    const done = !!tick && plan().done.includes(tick);
    const entry = { title: s.title, minutes, yards: Math.round(yards), where: s.id, tick };
    const problem = h("p", { role: "status", class: "swim-said" });
    const go = h("button", {
      class: "btn",
      text: "Start",
      "aria-label": "Start " + s.title,
      onclick: async () => {
        problem.textContent = "";
        try {
          const { start } = await import("./team-swims.js?v=__BUILD__");
          await start(run, 1, (finished) => {
            if (finished) log(entry);
            /** @type {HTMLElement | null} */ (root.querySelector(`[aria-label="Start ${s.title}"]`))
              ?.focus({ preventScroll: true });
          });
        } catch (_) {
          problem.textContent =
            "The timer didn't load. Check your connection and try again. You can still swim it from the list.";
        }
      },
    });
    return h(
      "article",
      { class: "set-card swim-card", "data-swim": s.id },
      pic,
      h(
        "div",
        { class: "row sets-head" },
        h("h3", { text: s.title }),
        h("span", { class: "muted", text: `${minutes} min · ${Math.round(yards)} ${course.unit}` }),
      ),
      done && h("p", { class: "solo-done", text: "✓ Done this week" }),
      h(
        "ul",
        { class: "set-steps" },
        stepsOf(s).map((line) =>
          line.startsWith("↳ ")
            ? h("li", { class: "under", text: course.line(line) })
            : h("li", { text: course.line(line) })
        ),
      ),
      h(
        "dl",
        { class: "set-levels" },
        [["Easier", s.easier], ["Harder", s.harder]].map(([name, text]) =>
          h("div", {}, h("dt", { text: name }), h("dd", { text }))
        ),
      ),
      go,
      h("button", {
        class: "btn",
        "data-log": s.id,
        text: "I swam it without the timer",
        "aria-label": `I swam it without the timer, ${s.title}`,
        onclick: () => log(entry),
      }),
      problem,
      said(s.id),
    );
  }

  /** @param {string} label @param {[any, string][]} of @param {any} now @param {(to: any) => void} pick */
  const choose = (label, of, now, pick) =>
    h(
      "div",
      { class: "seg three", role: "group", "aria-label": label },
      of.map(([value, text]) =>
        h("button", {
          text,
          "aria-pressed": String(value === now),
          "data-k": label + value,
          onclick: () => {
            pick(value);
            draw(course);
            /** @type {HTMLElement | null} */ (root.querySelector(`[data-k="${label + value}"]`))?.focus({
              preventScroll: true,
            });
          },
        })
      ),
    );

  const missed = () => [
    h("p", {
      text:
        "One swim with a bit of everything from practice. It's a new one each week, and everyone gets the same one.",
    }),
    choose("How long", MISSED_MINUTES.map((n) => [n, n + " min"]), state.minutes, (n) => state.minutes = n),
    card(missedSwim(state.minutes, today())),
  ];

  function extra() {
    const now = plan(), week = now.week;
    const me = position(), own = swims.find((s) => s.id === "solo-" + me?.id);
    const tick = (/** @type {string} */ id) => `${week}-${id}`;
    const move = (/** @type {number} */ to) => {
      const saved = read(who);
      saved.swims.week = to;
      if (to === 0 && week === EXTRA.length - 1) {
        saved.swims.done = [];
        saved.swims.again = Date.now();
      }
      save(saved);
      latest = null;
      draw(course);
      /** @type {HTMLElement} */ (root.querySelector("#solo-week")).focus({ preventScroll: true });
      root.scrollIntoView({ block: "start" });
    };
    const last = week === EXTRA.length - 1;
    return [
      h("p", {
        text:
          "Two swims a week for six weeks, a little harder each time. They're on top of practice, so leave a day between hard ones.",
      }),
      h("h3", { id: "solo-week", tabindex: -1, text: `Week ${week + 1} of ${EXTRA.length}` }),
      h("p", { class: "muted", text: EXTRA[week].line }),
      !week || last
        ? h(
          "div",
          { class: "set-card" },
          h("b", { text: week ? "See how much faster you are" : "First, see how fast you are" }),
          h("p", {
            text: week
              ? "Do the same test as in week 1, in the same pool."
              : "Eight short sprints that someone times for you. You'll do them again in week 6.",
          }),
          offline ? null : h("a", { class: "btn", href: "#level-up/test", text: "Open the test" }),
        )
        : null,
      h("div", { class: "swim-cards" }, extraSwims(week).map((s) => card(s, tick(s.id)))),
      own
        ? [
          h("h3", { text: "If you have a third day" }),
          h("p", { class: "muted", text: `It's for the position you picked: ${me?.name.toLowerCase()}.` }),
          setCard(own),
        ]
        : offline
        ? null
        : h("a", { class: "btn", href: "#training/position", text: "Pick your position for a third swim" }),
      h(
        "div",
        { class: "row wrap" },
        week ? h("button", { class: "btn", text: `Back to week ${week}`, onclick: () => move(week - 1) }) : null,
        h("button", {
          class: "btn",
          text: last ? "Start again at week 1" : `Go to week ${week + 2}`,
          onclick: () => move(last ? 0 : week + 1),
        }),
      ),
    ];
  }

  const all = () => [
    h("p", { text: "Every swim you can do alone. The last ones are harder, one for each position." }),
    swims.map((s) => {
      const c = setCard(s);
      c.id = s.id;
      return c;
    }),
  ];

  function tsunamiSwim() {
    const now = Date.now(), day = new Date(today() + "T12:00:00Z").getUTCDay();
    const next = nextPractice(day, F(now, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
    const out = (/** @type {string} */ href) => ({ target: "_blank", rel: "noopener noreferrer", href });
    const practice = WITH_TSUNAMI_SWIM.find((p) => p.day === day);
    return h(
      "section",
      { class: "set-card", id: "tsunami-swim" },
      h("h3", { text: "Rather not swim alone?" }),
      h("p", {
        text:
          "Tsunami Swim practices most days, with LGBTQ+ swimmers and allies, and a coach leads every one. It's a good fit if you can swim 200 yards in under 5 minutes.",
      }),
      next &&
        h("p", {}, h("small", { class: "muted", text: "Their next practice" }), h("br"), h("b", { text: next.text })),
      h("p", { class: "muted", text: "That's from their usual week. Mindbody has this week's practices." }),
      h("p", {
        text:
          "Never swum with them? Start a few days ahead. You need a U.S. Masters Swimming membership, a computer to upload proof of it, and a pass from them before you can sign up.",
      }),
      h("a", { class: "btn", ...out(SCHEDULE), text: "Sign up on Mindbody" }),
      JOIN_TSUNAMI_SWIM.map((part) =>
        h(
          "details",
          { class: "fold", "data-join": part.id },
          h("summary", {}, h("span", {}, h("b", { text: part.title }), h("small", { text: part.about }))),
          h(
            "div",
            { class: "fold-body" },
            h(
              "ol",
              { class: "set-steps solo-small" },
              part.steps.map((step) =>
                h(
                  "li",
                  {},
                  step.map((x) =>
                    typeof x === "string"
                      ? x
                      : h("a", x[1].startsWith("mailto:") ? { href: x[1], text: x[0] } : { ...out(x[1]), text: x[0] })
                  ),
                )
              ),
            ),
            h(
              "p",
              { class: "muted" },
              "From ",
              h("a", { ...out(TSUNAMI_SWIM), text: "Tsunami Swim's website" }),
              ". Steps and prices can change, so check there too.",
            ),
          ),
        )
      ),
      h(
        "details",
        { class: "fold" },
        h("summary", {}, h("span", {}, h("b", { text: "Their usual week" }))),
        h(
          "div",
          { class: "fold-body" },
          h(
            "ul",
            { class: "set-steps solo-small" },
            WITH_TSUNAMI_SWIM.map((p) => h("li", { text: `${DAYS[p.day]}, ${hour(p.start)} at ${p.pool}` })),
          ),
        ),
      ),
      h("button", {
        class: "btn",
        "data-log": "tsunami",
        text: "I swam with them today",
        onclick: () => log({ title: "Tsunami Swim practice", minutes: practice?.minutes || 60, where: "tsunami" }),
      }),
      said("tsunami"),
    );
  }

  /** @param {Course} to */
  function draw(to) {
    course = to;
    const mine = read(who).log.filter((e) => e.swim), month = today().slice(0, 7);
    const count = mine.filter((e) => e.on.startsWith(month)).length;
    fill(
      root,
      choose(
        "What you're here for",
        [["missed", "Missed practice"], ["extra", "Want extra"], ["all", "All the swims"]],
        state.choice,
        (c) => {
          state.choice = c;
          latest = null;
        },
      ),
      h("p", {
        class: "muted",
        text:
          "For a lap pool, with no ball and no partner. Start sprints about a body length off the wall, where a 2-meter line would be. Swim only when a lifeguard is on duty.",
      }),
      course.tools,
      state.choice === "missed" ? missed() : state.choice === "extra" ? extra() : all(),
      tsunamiSwim(),
      offline ? null : h("a", { class: "btn", href: "#at-home", text: "No pool today? Open Train at home" }),
      who && !offline
        ? h(
          "p",
          {},
          "Swims you log here help the team reach San Diego Pride. Only the team's total shows. ",
          h("a", { href: "#san-diego", text: "See how far we are" }),
        )
        : null,
      count
        ? h("p", {
          class: "muted",
          id: "solo-count",
          text: `You've done ${
            plural(count, "swim")
          } outside practice this month. They're in Train at home, under Progress.`,
        })
        : null,
    );
  }
  // Anything logged before today's visit, such as with no signal. What's logged now can still be taken back.
  if (who && !offline) import("./own-swims.js?v=__BUILD__").then((m) => m.sendOwnSwims(who)).catch(() => {});
  return { root, draw };
}
