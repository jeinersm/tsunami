// @ts-check
// Train at home (#at-home): a 12-week program with a guided workout, a log and every exercise drawn. Only
// #at-home/trans opens without signing in. sw.js keeps it for days with no signal. app.js reads the month's focus and what coaches have
// read, and it works without them.
import { pictureOf } from "./exercise-art.js?v=__BUILD__";
import { classById, classMinutes } from "./home-classes.js?v=__BUILD__";
import { amount, forFocus } from "./home-focus.js?v=__BUILD__";
import { DAYS, EXERCISES, GROUPS, PHASES, session, TESTS, WEEKS, weekSwim } from "./home-exercises.js?v=__BUILD__";
import { GEAR, gearPicker, inClass, kitList, SWAPS, version } from "./home-gear.js?v=__BUILD__";
import {
  addEntry,
  badges,
  best,
  calendar,
  cheer,
  DAY_KEYS,
  doneCount,
  FEELS,
  isDone,
  lastTime,
  LEVELS,
  nextUp,
  read,
  save,
  suggestLevel,
  today,
  TOTAL,
  weeksInARow,
  wrapLine,
} from "./home-log.js?v=__BUILD__";
export { putAway } from "./home-log.js?v=__BUILD__";
import { music } from "./home-music.js?v=__BUILD__";
import { poster } from "./home-posters.js?v=__BUILD__";
import { from, programSources, sessionSources, transSources, whyHere } from "./home-sources.js?v=__BUILD__";
import { share, styled } from "./home-today.js?v=__BUILD__";
export { styled };
import { studio } from "./home-studio.js?v=__BUILD__";
import { beepCheck, workout } from "./home-workout.js?v=__BUILD__";
import { setCard, SOLO_SWIMS } from "./swim-sets.js?v=__BUILD__";
import { F, fill, h, plural } from "./view-helpers.js?v=__BUILD__";

const OTHER = [
  "Swim",
  "Shoulder care",
  "Ball work",
  "Gym",
  "Run or bike",
  "Yoga or stretching",
  "Dance floor",
  "Something else",
];
const dayText = (on) => F(on + "T12:00:00Z", { weekday: "short", month: "short", day: "numeric" });

const versions = (names, levels) =>
  h("dl", { class: "set-levels" }, names.map((n) => h("div", {}, h("dt", { text: n }), h("dd", { text: levels[n] }))));
/** A piece of advice, and where it comes from. @param {string | string[]} line the words, then the names of its sources */
const advised = (line) => {
  const [text, ...ids] = [line].flat();
  return h("li", {}, text, ids.length ? from(...ids) : null);
};
/** The steps, for someone who has never done it. @param {import("./home-exercises.js").Exercise & { art?: string }} x */
const howTo = (x) =>
  h(
    "div",
    { class: "home-how" },
    h("ol", { class: "set-steps" }, x.how.map((line) => h("li", { text: line }))),
    h(
      "dl",
      { class: "set-levels" },
      [["Where you'll feel it", x.feel], ["Common mistake", x.avoid]].map(([dt, dd]) =>
        h("div", {}, h("dt", { text: dt }), h("dd", { text: dd }))
      ),
    ),
    x.note ? h("p", { text: x.note }) : null,
    whyHere(x.art || ""),
  );
const fold = (title, small, body, props = {}) =>
  h(
    "details",
    { class: "fold", ...props },
    h("summary", {}, h("span", {}, title, h("small", { text: small }))),
    h("div", { class: "fold-body" }, body),
  );

const transAdvice = () => [
  h(
    "ul",
    { class: "set-steps" },
    [
      [
        "Binding",
        "It's safest to take your binder off for these workouts, the stretches too. A sports bra or a looser top lets you " +
        "take a full breath. If you'd rather not train without one, that's your call. Wear one made for sports or one size up, " +
        "pick Easier, rest for longer and take it off when you finish. Never use duct tape or elastic bandages. Take it off " +
        "right away if your ribs or chest hurt or you're short of breath.",
        "bindingSport",
        "binding",
        "bindingReview",
      ],
      [
        "In the pool",
        "Only swim in a binder made for swimming. Other binders get tighter when they're wet. You need to be able to take " +
        "a deep breath in it, so take it off if you can't. A snug swim shirt or swim shorts are good too, because loose " +
        "fabric gets grabbed. Your regular binder can stay in your bag.",
        "bindingSport",
      ],
      [
        "Tucking",
        "Wide squats and hip exercises may feel better without tape. Take breaks, and stop if anything hurts or goes " +
        "numb. Sudden, strong pain can mean a testicle has twisted. That's an emergency, so go to the emergency room " +
        "right away.",
        "tucking",
        "torsion",
      ],
      [
        "Testosterone",
        "You may get stronger quickly, most of all in the first year. Add weight a little at a time even when it feels " +
        "easy, because your tendons may need longer to catch up. That part isn't proven, and going slowly costs you nothing.",
        "hormones",
        "tendons",
      ],
      [
        "Estrogen or blockers",
        "Your strength may stay the same or drop, most of all in the first year. That " +
        "doesn't mean you're training wrong. Use the version that fits you now.",
        "hormones",
      ],
      [
        "After top surgery",
        "Wait for your surgeon's OK, and go for walks until then. One hospital says that for the first 4 weeks you " +
        "shouldn't raise your arms above your shoulders, do cardio, or lift, push or pull more than 8 pounds. It also says to " +
        "stay out of the pool until your incisions have fully healed, which may take 4 to 6 weeks. Your surgeon may say " +
        "something else, so go with that. Then start at week 1 with Easier, and leave the stretches that open your chest " +
        "for last, such as the doorway stretch or lying over a rolled towel.",
        "topSurgery",
      ],
      [
        "After other surgery",
        "Ask your surgeon when you can squat, sit on a hard chair and swim, because the " +
        "program has all three.",
      ],
    ].map(([what, text, ...ids]) => h("li", {}, h("b", { text: what + ": " }), text, ids.length ? from(...ids) : null)),
  ),
  h("p", { text: "Wear whatever you feel good in. The program is the same for everyone, and so is the team." }),
  h("p", {
    class: "muted",
    text: "This is general advice, so go with what your own doctor or surgeon says.",
  }),
];
/** That section on a page of its own, for someone who hasn't signed in: the rest of Train at home is behind sign-in.
 * With no connection the guide can't open, so there is no link to it. */
export const transPage = ({ offline = false } = {}) => [
  offline ? null : h("a", { href: "#new-player", class: "link", text: "← New player guide" }),
  h("h2", { class: "page-title", text: "For trans and nonbinary players" }),
  h("p", { class: "sub", text: "Binding, tucking, hormones and surgery, for swimming and for our workouts at home." }),
  h("section", { class: "panel", id: "trans-page" }, transAdvice(), transSources()),
];

/** @param {{ offline?: boolean, who?: string, open?: string, mark?: import("./coach-reads.js").Mark,
 *   month?: { month: string, focus: string, skills: string[] } | null }} [options] who is the person signed in. open is
 * what a link asks for: "classes", a class, a session such as "2-b" (week 2, the second session), or "trans" for the
 * section for trans and nonbinary players. */
export function homeTrainingView({ offline = false, who, open = "", month = null, mark = () => null } = {}) {
  const saved = read(who);
  /** @type {{ tab: string, screen: string, week: number, day: string, short: boolean, clearing: boolean, news: any, cls: string,
   *   group: boolean, took: number }} */
  const state = {
    tab: "program",
    screen: "home",
    week: 1,
    day: "a",
    short: false,
    clearing: false,
    news: null,
    cls: "",
    group: false,
    took: 0,
  };
  const [, week, day] = /^(\d+)-([abc])$/.exec(open) || [];
  if (open === "classes") state.tab = open;
  else if (classById(open)) Object.assign(state, { screen: "class", cls: open });
  else if (WEEKS[Number(week) - 1]) Object.assign(state, { screen: "session", week: Number(week), day });
  const host = h("section", { class: "panel sets-panel", id: "at-home", "data-open": open });
  const keep = () => save(saved);
  const planFor = (week, day, short) => session(week, day, { short, ball: saved.ball, goalie: saved.goalie });
  const exercise = (id) => version(id, saved.gear);

  const { classes, classScreen, running } = studio({
    saved,
    state,
    keep,
    draw,
    show,
    host,
    news: () => state.news ? newsCard() : null,
    safety: () => [basics(), advice(), health(), trans()],
    fold,
    howTo,
    pickers,
    dayText,
    mark,
  });

  /** Draws, and moves focus to what the tap opened. @param {string} [focus] */
  function draw(focus) {
    const screens = {
      home,
      session: sessionScreen,
      workout: workoutScreen,
      finish: finishScreen,
      class: classScreen,
      running,
    };
    fill(host, screens[state.screen]());
    if (!focus) return;
    host.querySelector(focus)?.focus({ preventScroll: true });
    host.scrollIntoView({ block: "start" });
  }
  /** @param {string} screen @param {Partial<typeof state>} [more] */
  function show(screen, more = {}) {
    Object.assign(state, { news: null }, more, { screen });
    draw("h3");
  }

  // ---- one session ----
  const gear = () =>
    gearPicker(saved.gear, (pick) => {
      saved.gear = pick;
      keep();
      draw();
      /** @type {any} */ (host.querySelector(`[data-gear="${pick}"]`))?.focus({ preventScroll: true });
    });
  /** @param {string} text the button that was pressed */
  function refocus(text) {
    keep();
    draw();
    /** @type {any} */ ([...host.querySelectorAll(".seg button")].find((b) => b.textContent === text))
      ?.focus({ preventScroll: true });
  }
  /** @param {(level: string) => void} then */
  const levelButtons = (then) =>
    h(
      "div",
      { class: "seg three", role: "group", "aria-label": "Version of each exercise" },
      LEVELS.map((level) =>
        h("button", {
          text: level,
          "data-level": level,
          "aria-pressed": String(level === saved.level),
          onclick: () => {
            saved.level = level;
            keep();
            then(level);
          },
        })
      ),
    );
  const levelPicker = () =>
    h(
      "div",
      { class: "sets-course" },
      levelButtons((level) => {
        draw();
        host.querySelector(`[data-level="${level}"]`)?.focus({ preventScroll: true });
      }),
      h("p", {
        class: "muted",
        text: "Sets which version you see in the words and drawings. Mix them as you like.",
      }),
    );
  /** What to choose before a session or a class. @param {{ kit?: string }[]} exercises
   * @param {boolean} [stretch] stretches are the same whatever someone has */
  function pickers(exercises, stretch = false) {
    const kit = kitList(exercises);
    return [
      stretch ? null : gear(),
      kit.length ? h("p", {}, h("b", { text: "What helps: " }), kit.join(", ") + ".") : null,
      levelPicker(),
    ];
  }
  /** The words for one exercise, in the version chosen. @param {string} id @param {boolean} [open] */
  function words(id, open = false) {
    const x = exercise(id);
    return [
      h("p", { text: x.levels[saved.level] }),
      h(
        "details",
        { open },
        h("summary", { text: "How to do it", "aria-label": "How to do it: " + x.name }),
        howTo(x),
        versions(LEVELS.filter((n) => n !== saved.level), x.levels),
      ),
    ];
  }
  /** One exercise of a session, closed until someone opens it, like the ones in a class. */
  function exerciseRow(item) {
    const x = exercise(item.id), amount = item.sets > 1 ? item.sets + " × " + item.amount : item.amount;
    return fold(x.name, amount + ". " + x.levels[saved.level], [
      pictureOf(x, saved.level),
      howTo(x),
      versions(LEVELS.filter((n) => n !== saved.level), x.levels),
    ]);
  }

  function sessionScreen() {
    const { week, day, short } = state;
    const swim = day === "swim" ? SOLO_SWIMS.find((s) => s.id === weekSwim(week)) : null;
    const plan = swim ? null : planFor(week, day, short);
    const log = (primary) =>
      h("button", {
        class: primary ? "btn primary" : "btn",
        text: isDone(saved, week, day) ? "Log it again" : "Log it as done",
        onclick: () => show("finish", { cls: "" }),
      });
    const light = plan ? DAYS[day].light : "teal";
    return [
      h("button", { class: "btn sm", text: "← All weeks", onclick: () => show("home") }),
      h(
        "div",
        { class: "home-poster", "data-light": light },
        poster(plan ? day : "pool"),
        h("p", {
          text: plan ? "About " + plan.minutes + "\u00a0min" + (short ? "\u00a0· short version" : "") : "Extra",
        }),
        h("h3", { tabIndex: -1, text: "Week " + week + ": " + (plan ? plan.title : "Swim") }),
        h("p", { text: plan ? plan.about : "Do it if you can get to a lap pool with a lifeguard." }),
      ),
      plan
        ? [
          h(
            "div",
            { class: "seg home-tabs", role: "group", "aria-label": "How long" },
            [["Full workout", false], ["Short on time", true]].map(([text, value]) =>
              h("button", {
                text,
                "aria-pressed": String(short === value),
                onclick: () => {
                  state.short = !!value;
                  refocus(String(text));
                },
              })
            ),
          ),
          ...music(day),
          beepCheck(saved, refocus),
          h("button", {
            class: "btn primary home-go",
            text: "Start workout",
            onclick: () => {
              saved.live = { week, day, short, step: 0, started: Date.now(), sets: {} };
              keep();
              show("workout");
            },
          }),
          h("p", { class: "muted", text: "Go at your own pace. It counts your sets and times your rests." }),
          ...pickers(plan.parts.flatMap((p) => p.items.map((e) => exercise(e.id)))),
        ]
        : [setCard(swim), log(true)],
      ...(plan ? plan.parts : []).map((part) =>
        h(
          "section",
          { class: "home-part" },
          h("h3", { text: part.title }),
          part.title === "Main work"
            ? h(
              "p",
              { class: "muted" },
              "Rest about a minute between sets, or a little longer if you need it.",
              from("rest"),
            )
            : null,
          h("div", {}, part.items.map(exerciseRow)),
        )
      ),
      plan ? log(false) : null,
      plan ? sessionSources() : null,
    ];
  }

  // ---- the guided workout, and logging it ----
  function workoutScreen() {
    const live = saved.live;
    if (!live) return home();
    Object.assign(state, { week: live.week, day: live.day, short: live.short });
    return [workout({
      plan: planFor(live.week, live.day, live.short),
      live,
      gear: saved.gear,
      light: DAYS[live.day].light,
      silent: saved.silent,
      level: () => saved.level,
      levels: () =>
        levelButtons((level) => {
          const now = host.querySelector("#home-workout");
          now?.dispatchEvent(new Event("level"));
          /** @type {any} */ (now?.querySelector(`[data-level="${level}"]`))?.focus({ preventScroll: true });
        }),
      // The steps start open in someone's first three workouts.
      words: (id) => words(id, saved.log.length < 3),
      last: (id) => lastTime(saved, id),
      onChange: keep,
      onDone: () => show("finish", { cls: "" }),
      onStop: () => show("home"),
    })];
  }

  function finishScreen() {
    const { week, day, short } = state, cls = classById(state.cls);
    if (cls) {
      const count = state.group ? undefined : cls.count; // with friends, everyone ends on a different exercise
      return logForm(cls.name, "", state.took || classMinutes(cls), { class: cls.id, title: cls.name }, {}, count);
    }
    const live = saved.live?.week === week && saved.live.day === day ? saved.live : null;
    const plan = day === "swim" ? null : planFor(week, day, short);
    const title = plan ? plan.title : "Swim";
    const usual = plan ? plan.minutes : 30;
    // A workout left open overnight didn't take all night.
    const took = live ? Math.round((Date.now() - live.started) / 60_000) : usual;
    return logForm(
      "Week " + week + ": " + title,
      live ? "That's a wrap" : "Log your session",
      took >= 1 && took <= usual * 2 ? took : usual,
      { title, week, day },
      live?.sets,
    );
  }
  /** @param {string} what @param {string} heading @param {number} usual @param {any} entry @param {any} [reps]
   * @param {{ what: string }} [count] the score of a class */
  function logForm(what, heading, usual, entry, reps = {}, count) {
    let feel = "";
    const minutes = h("input", {
      type: "number",
      min: "1",
      max: "300",
      inputMode: "numeric",
      value: String(usual),
    });
    const score = h("input", { type: "number", min: "0", max: "999", inputMode: "numeric" });
    const top = best(saved, entry.class);
    const on = h("input", { type: "date", value: today(), max: today() });
    const note = h("input", { maxLength: 200, placeholder: "Left hip was tight. Playlist was perfect." });
    const feels = h(
      "div",
      { class: "seg three", role: "group", "aria-label": "How it felt" },
      Object.entries(FEELS).map(([id, text]) =>
        h("button", {
          text,
          "data-feel": id,
          "aria-pressed": "false",
          onclick: () => {
            feel = feel === id ? "" : id;
            for (const b of feels.children) b.setAttribute("aria-pressed", String(b.dataset.feel === feel));
          },
        })
      ),
    );
    const cls = classById(entry.class), wrapped = cls || heading === "That's a wrap";
    const plan = !cls && entry.day !== "swim" ? planFor(entry.week, entry.day, state.short) : null;
    /** @type {[string, string[]][]} what they did, part by part */
    const parts = cls
      ? cls.blocks.map((b) => [b.title, b.stations.map((id) => inClass(id, saved.gear, cls, b).name)])
      : plan
      ? plan.parts.map((p) => [p.title, p.items.map((e) => version(e.id, saved.gear).name)])
      : [];
    const moves = new Set(parts.flatMap(([, names]) => names)).size, soft = !!cls?.stretch;
    return [
      wrapped
        ? h(
          "div",
          { class: "home-cheer home-wrap", "data-light": cls ? cls.light : DAYS[entry.day].light },
          drops(),
          poster(cls ? cls.id : entry.day),
          h("h3", { tabIndex: -1, text: "That's a wrap" }),
          h("p", {}, h("b", { text: what + ". " }), wrapLine(saved, soft)),
          stats([
            [String(usual), usual === 1 ? "minute" : "minutes"],
            [String(moves), soft ? "stretches" : "exercises"],
            [String(saved.log.length + 1), saved.log.length ? "workouts" : "workout"],
          ]),
        )
        : [h("h3", { tabIndex: -1, text: heading }), h("p", { class: "muted", text: what })],
      wrapped
        ? fold(
          "What you did",
          moves + (soft ? " stretches" : " exercises"),
          parts.map(([title, names]) => h("p", {}, h("b", { text: title + ": " }), names.join(", ") + ".")),
        )
        : null,
      count
        ? h(
          "label",
          { class: "f home-form" },
          "How many " + count.what + " did you count?" + (top ? " Your best is " + top + "." : ""),
          score,
        )
        : null,
      h("p", {}, h("b", { text: "How did it feel?" })),
      feels,
      h(
        "div",
        { class: "home-pair home-form" },
        h("label", { class: "f" }, "Minutes", minutes),
        h("label", { class: "f" }, "Day", on),
      ),
      h("label", { class: "f home-form" }, "Note to yourself (optional)", note),
      h("button", {
        class: "btn primary home-go",
        text: "Save to my log",
        onclick: () => {
          const sets = Object.fromEntries(Object.entries(reps).filter(([, v]) => v.trim()));
          finish({
            on: on.value && on.value <= today() ? on.value : today(),
            ...entry,
            level: saved.level,
            gear: saved.gear,
            minutes: Math.min(300, Math.max(1, Math.round(Number(minutes.value)) || usual)),
            feel,
            note: note.value.trim(),
            sets,
            ...(count && Number(score.value) >= 1 ? { count: Math.min(999, Math.round(Number(score.value))) } : {}),
          });
        },
      }),
      h("button", {
        class: "btn ghost",
        text: wrapped ? "Leave without saving" : "Not now",
        onclick: () => show("home"),
      }),
    ];
  }
  /** Saves a workout and says well done. @param {any} entry */
  function finish(entry) {
    const cls = classById(entry.class), top = best(saved, entry.class);
    const had = new Set(badges(saved).filter((b) => b.got).map((b) => b.id));
    if (entry.week && saved.live?.week === entry.week && saved.live?.day === entry.day) saved.live = null;
    const stored = addEntry(saved, entry);
    show("home", {
      tab: entry.class ? "classes" : "program",
      news: {
        text: top && entry.count > top
          ? "New best: " + entry.count + " " + cls?.count?.what + ". You just beat yourself."
          : cheer(saved, entry.week, cls),
        won: badges(saved).filter((b) => b.got && !had.has(b.id)),
        stored,
        title: entry.title,
        cls,
      },
    });
  }
  const drops = () =>
    h(
      "div",
      { class: "home-drops", "aria-hidden": "true" },
      Array.from(
        { length: 24 },
        (_, i) => h("i", { style: "left:" + (i * 37) % 100 + "%;animation-delay:" + (i * 83) % 700 + "ms" }),
      ),
    );
  /** @param {[string, string][]} all a number and what it counts */
  const stats = (all) =>
    h(
      "div",
      { class: "home-stats" },
      all.map(([n, what]) => h("div", {}, h("b", { text: n }), h("small", { text: what }))),
    );
  const badge = (b) => h("span", { class: "home-badge", "aria-hidden": "true", text: b.face });
  function newsCard() {
    const { text, won, stored, title, cls } = state.news;
    const loose = classById("loose"), run = weeksInARow(saved);
    const invite = "I just did " + title +
      (cls ? ", a class in Tsunami's app. Do it with me?" : " from Tsunami's at-home program. " +
        "Do the next one with me?");
    return h(
      "div",
      { class: "home-cheer", id: "home-cheer" },
      drops(),
      h("h3", { tabIndex: -1, text }),
      stats([
        [String(saved.log.length), saved.log.length === 1 ? "workout" : "workouts"],
        [String(saved.log.reduce((sum, e) => sum + (Number(e.minutes) || 0), 0)), "minutes in all"],
        [String(run), run === 1 ? "week in a row" : "weeks in a row"],
      ]),
      won.map((b) =>
        h(
          "div",
          { class: "row" },
          badge(b),
          h("div", {}, h("small", { text: "New badge" }), h("p", {}, h("b", { text: b.name }))),
        )
      ),
      stored
        ? null
        : h("p", { text: "This device isn't letting the app save, so this will be gone when you close it." }),
      cls?.stretch || !loose ? null : h(
        "div",
        { class: "home-form" },
        h(
          "p",
          {},
          h("b", { text: "Stretch while you're warm. " }),
          loose.name + " takes " + classMinutes(loose) + " minutes.",
        ),
        h("button", {
          class: "btn primary",
          text: "Open " + loose.name,
          onclick: () => show("class", { cls: loose.id }),
        }),
      ),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", text: "Invite a teammate", onclick: (e) => share(e.currentTarget, invite, cls) }),
        offline ? null : h("a", { class: "btn", href: "#practices", text: "See the next practice" }),
      ),
    );
  }

  // ---- the program ----
  function lane() {
    const count = doneCount(saved), at = count / TOTAL;
    return h(
      "div",
      { class: "home-lane", role: "img", "aria-label": count + " of " + TOTAL + " sessions done" },
      h(
        "div",
        { class: "home-rope" },
        Array.from({ length: TOTAL }, (_, i) => h("b", { class: i < count ? "on" : "" })),
      ),
      h("i", {
        class: at >= 1 ? "all" : at >= 0.5 ? "half" : "",
        style: "left:calc((100% - 112px) * " + at.toFixed(3) + ")",
      }),
    );
  }

  function sessionButton(week, day) {
    const swim = day === "swim" ? SOLO_SWIMS.find((s) => s.id === weekSwim(week)) : null;
    const plan = swim ? null : planFor(week, day, false);
    const done = isDone(saved, week, day);
    return h(
      "button",
      {
        class: "play-link home-pick home-session" + (done ? " done" : ""),
        "data-light": plan ? DAYS[day].light : "teal",
        onclick: () => show("session", { week, day, short: false }),
      },
      h("span", { class: "home-thumb" }, poster(plan ? day : "pool")),
      h(
        "span",
        {},
        h("b", { text: (done ? "✓ " : "") + (plan ? plan.title : "Swim: " + swim?.title) }),
        h("small", {
          text: (done ? "Done. " : "") + (plan ? "About " + plan.minutes + " minutes" : "Extra, if you have a pool"),
        }),
      ),
    );
  }
  function weeks() {
    const now = nextUp(saved)?.week;
    const everything = WEEKS.map((w, i) => [w, DAY_KEYS.map((day) => session(i + 1, day))]);
    return PHASES.map((phase, i) =>
      h(
        "section",
        { class: "home-part" },
        h("h3", { text: phase.title }),
        h("p", { class: "muted", text: "Weeks " + phase.weeks.join(" to ") + ". " + phase.about }),
        i ? null : mark("program:12-weeks", "The 12 weeks", everything),
        h(
          "div",
          {},
          WEEKS.map((w, i) => ({ ...w, week: i + 1 })).filter((w) =>
            w.week >= phase.weeks[0] && w.week <= phase.weeks[1]
          )
            .map((w) => {
              const done = DAY_KEYS.filter((d) => isDone(saved, w.week, d)).length;
              return fold(
                "Week " + w.week,
                done === 3 ? "✓ All 3 sessions done" : done + " of 3 sessions done",
                [
                  h("p", { text: w.note }),
                  h("div", { class: "play-list" }, [...DAY_KEYS, "swim"].map((d) => sessionButton(w.week, d))),
                ],
                { open: w.week === now },
              );
            }),
        ),
      )
    );
  }

  /** How you play and whether there's a ball, which changes the exercises. */
  function setup() {
    const pick = (key, value, text) =>
      h("button", {
        class: "btn sm",
        text,
        "aria-pressed": String(value ? saved[key] : !saved[key]),
        "data-pick": key + value,
        onclick: () => {
          saved[key] = key === "goalie" ? value : !saved[key];
          keep();
          draw();
          const details = host.querySelector("#home-setup");
          details.open = true;
          details.querySelector(`[data-pick="${key}${value}"]`)?.focus({ preventScroll: true });
        },
      });
    const says = [saved.goalie ? "Goalie" : "Field player", saved.ball ? "ball" : "no ball"];
    return fold("Make it yours", says.join(", "), [
      h("p", { text: "I play" }),
      h(
        "div",
        { class: "row", role: "group", "aria-label": "I play" },
        pick("goalie", false, "Field"),
        pick("goalie", true, "Goalie"),
      ),
      h("p", { text: "I have" }),
      h(
        "div",
        { class: "row", role: "group", "aria-label": "I have" },
        pick("ball", true, "A ball"),
      ),
      h("p", {
        class: "muted",
        text: "Goalies get blocks and corner reaches. With no ball, sessions leave out the ball work.",
      }),
    ], { id: "home-setup" });
  }

  const basics = () =>
    fold(
      "New to working out?",
      "What reps, sets and planks are, and how to pick a band or weight",
      h(
        "dl",
        { class: "set-levels" },
        [
          ["Rep", "One time through a movement, such as going down into a squat and standing back up."],
          [
            "Set",
            "A group of reps you do without stopping. 3\u00a0×\u00a010 means 3 sets of 10 reps, with a rest after each set. The " +
            "guided workout counts the sets and times the rests for you.",
          ],
          ["Each side", "Do them all on one side, then do the same number on the other side."],
          ["Plank", "Holding the top or bottom of a push-up, with your body in a straight line from head to heels."],
          ["Hinge", "Bending at your hips with a flat back, as if you're closing a car door with your butt."],
          ["Squeeze your stomach", "Tighten it as if someone's about to splash you with cold water. Keep breathing."],
          [
            "Resistance band",
            "A long stretchy strap, sold at sporting goods stores and online. Light, medium and heavy ones often come as a " +
            "set. Start with the light one. When a set feels easy, use the next one.",
          ],
          [
            "How heavy",
            "Pick a weight or band that makes the last 2 reps hard while you still move well. If you can't finish the set, " +
            "go lighter.",
          ],
          [
            "Easier, Standard and Harder",
            "The drawings show the one you pick. Start with Easier if you haven't worked out in a while, and move up whenever you " +
            "like.",
          ],
        ].map(([dt, dd]) => h("div", {}, h("dt", { text: dt }), h("dd", { text: dd }))),
      ),
    );

  const advice = () =>
    fold(
      "Before you start",
      "Equipment, rest days, and how hard to go",
      h(
        "ul",
        { class: "set-steps" },
        [
          [
            "There are three versions: bands, body weight and dumbbells. Pick the one that matches what you have, and " +
            "change it any day. Bands make you about as strong as weights do. They all need a chair that won't slide, a wall " +
            "and some floor. A ball helps.",
            "bands",
          ],
          [
            "Check a band for small tears before you start, and don't use one that has any. Keep your whole foot on it when " +
            "you stand on it, and your face out of its way in case it slips. If latex bothers your skin, get a band without it.",
            "snap",
          ],
          "Put dumbbells down away from your feet. With only one, hold it in both hands or do one side at a time. Use " +
          "lighter ones in a class than you would on your own, because the clock keeps you moving.",
          "Every body on this team can do this program. Each exercise has an easier and a harder version, and there are no targets by " +
          "gender, age or size. The only numbers to compare are your own.",
          [
            "Leave a day between sessions. Monday, Wednesday and Saturday works, and so does any other three days. Two a " +
            "week still makes you stronger, so a busy week is fine.",
            "acsm",
          ],
          "On a practice day, do your session earlier in the day or skip to the next day. Practice comes first.",
          "Do the leg session at least two days before a tournament.",
          "If you miss a week, carry on from where you stopped. If you miss more than two, go back a week.",
          "Being sore for a day or two is fine. Stop an exercise that causes sharp pain, or pain in a joint, and try an " +
          "easier version next time.",
          "This is general training advice. It isn't medical advice or a plan made for you.",
        ].map(advised),
      ),
    );

  const health = () =>
    fold(
      "Your health",
      "When to see a doctor, loose shoulders and pregnancy",
      h(
        "ul",
        { class: "set-steps" },
        [
          [
            "See a doctor or physical therapist about pain that isn't better after 2 weeks, or sooner if something goes numb.",
            "sore",
          ],
          [
            "Stop if you get chest pain, faint or have trouble breathing. Call 911 for chest pain that doesn't go away, " +
            "spreads to your arm, neck, jaw or back, or comes with sweating, feeling sick or feeling lightheaded.",
            "chest",
          ],
          [
            "Ask your doctor before you start if you have heart or kidney disease or diabetes, if being active has ever given " +
            "you chest pain or made you dizzy, if you're coming back from an injury or surgery, or if you haven't exercised for " +
            "a long time.",
            "screening",
            "adults",
          ],
          [
            "If a shoulder feels loose or has ever come out, see a physical therapist before you train it. Until they say it's " +
            "fine, skip the doorway chest stretch, the towel pass-over and the reach down your back.",
            "dislocated",
            "loose",
          ],
          [
            "If you're pregnant, strength work is safe and good for you, and two sessions a week is plenty. Talk to your " +
            "doctor or midwife first, and start gently if it's new to you. Skip the jumps, and anything where you might fall. " +
            "Later on, don't lie flat on your back for more than a few minutes. Stop if you feel too hot or unwell.",
            "pregnancy",
            "pregnancyStrength",
          ],
        ].map(advised),
      ),
    );

  const trans = () =>
    fold("For trans and nonbinary players", "Binding, tucking, hormones and surgery", transAdvice(), {
      id: "home-trans",
    });

  /** Two exercises for what the team works on this month. */
  function focusCard() {
    const ids = month ? forFocus(month, saved) : [];
    if (!month || !ids.length) return null;
    return h(
      "section",
      { class: "home-part", id: "home-focus" },
      h("h3", { text: "For this month's practices" }),
      h("p", {
        class: "muted",
        text: "In " + F(month.month + "T12:00:00Z", { month: "long" }) + " the team is working on " +
          (month.focus
            ? "this: " + month.focus.replace(/[.!?]*$/, "") + ". These two help with it."
            : "skills these two help with.") +
          " Add them to any session, or do them by themselves.",
      }),
      h(
        "div",
        {},
        ids.map((id) => {
          const x = exercise(id);
          return fold(x.name, [amount(id), x.kit].filter(Boolean).join(" · "), [pictureOf(x, saved.level), words(id)]);
        }),
      ),
    );
  }

  function program() {
    const up = nextUp(saved), plan = up && planFor(up.week, up.day, false), live = saved.live;
    const move = suggestLevel(saved), run = weeksInARow(saved);
    return [
      state.news ? newsCard() : null,
      h(
        "div",
        { class: "home-up", id: "home-next" },
        h(
          "div",
          { class: "home-poster", "data-light": live || up ? DAYS[(live || up).day].light : "purple" },
          poster(live || up ? (live || up).day : "stage"),
          h("p", {
            text: live ? "You stopped halfway" : plan ? "About " + plan.minutes + "\u00a0min" : "All 12 weeks done",
          }),
          h("h3", {
            tabIndex: -1,
            text: live
              ? "Pick up where you left off"
              : up && plan
              ? "Next: week " + up.week + ", " + plan.title
              : "You finished all 12 weeks",
          }),
          h("p", {
            text: live
              ? "Week " + live.week + ": " + DAYS[live.day].title
              : plan
              ? plan.about
              : "Test your numbers again in Progress. Then start again with a harder version. You keep your log and badges.",
          }),
          live ? h("button", { class: "btn", text: "Carry on", onclick: () => show("workout") }) : up
            ? h("button", {
              class: "btn",
              text: "Open session",
              onclick: () => show("session", { ...up, short: false }),
            })
            : h("button", {
              class: "btn",
              text: "Start the 12 weeks again",
              onclick: () => {
                saved.round++;
                keep();
                draw("#home-next h3");
              },
            }),
        ),
        lane(),
        h("p", {
          class: "muted",
          text: (saved.round > 1 ? "Round " + saved.round + ": " : "") + doneCount(saved) + " of " +
            plural(TOTAL, "session") + " done" +
            (run > 1 ? " · " + run + " weeks in a row" : ""),
        }),
        move
          ? h(
            "div",
            { class: "row" },
            h("p", {
              text: "Your last two sessions felt " +
                (move === "Easier" || saved.level === "Harder" ? "too hard." : "too easy."),
            }),
            h("button", {
              class: "btn sm",
              text: "Switch to " + move,
              onclick: () => {
                saved.level = move;
                keep();
                draw("h3");
              },
            }),
          )
          : null,
      ),
      h("section", { class: "home-part" }, h("h3", { text: "What do you have?" }), gear()),
      focusCard(),
      h("div", {}, setup(), basics(), advice(), health(), trans()),
      ...weeks(),
      programSources(),
    ];
  }

  // ---- progress ----
  function logOther() {
    const what = h("select", {}, OTHER.map((text) => h("option", { value: text, text })));
    const minutes = h("input", { type: "number", min: "1", max: "300", inputMode: "numeric", value: "30" });
    const on = h("input", { type: "date", value: today(), max: today() });
    const note = h("input", { maxLength: 200 });
    return fold("Log something else", "A swim, the gym, a run, a night of dancing", [
      h("label", { class: "f home-form" }, "What you did", what),
      h(
        "div",
        { class: "home-pair home-form" },
        h("label", { class: "f" }, "Minutes", minutes),
        h("label", { class: "f" }, "Day", on),
      ),
      h("label", { class: "f home-form" }, "Note to yourself (optional)", note),
      h("button", {
        class: "btn primary",
        text: "Add to my log",
        onclick: () =>
          finish({
            on: on.value && on.value <= today() ? on.value : today(),
            title: what.value,
            minutes: Math.min(300, Math.max(1, Math.round(Number(minutes.value)) || 30)),
            note: note.value.trim(),
          }),
      }),
    ]);
  }
  function numbers() {
    return fold(
      "Your numbers",
      "Four quick tests in week 1 and again in week 12",
      TESTS.map((t) => {
        const change = h("p", { role: "status" });
        const compare = () => {
          const [a, b] = [saved.numbers[t.id + 0], saved.numbers[t.id + 1]], up = Number(b) - Number(a);
          change.textContent = a && b
            ? (up > 0 ? "Up " + up + ". Look at you." : up ? "Down " + -up + ". That happens." : "The same.")
            : "";
        };
        compare();
        return h(
          "fieldset",
          { class: "home-test" },
          h("legend", { text: t.name + " (" + t.unit + ")" }),
          h("p", { class: "muted", text: t.how }),
          h(
            "div",
            { class: "home-pair home-form" },
            ["Week 1", "Week 12"].map((when, i) =>
              h(
                "label",
                { class: "f" },
                when,
                h("input", {
                  type: "number",
                  min: "0",
                  max: "999",
                  inputMode: "numeric",
                  value: saved.numbers[t.id + i] || "",
                  oninput: (e) => {
                    saved.numbers[t.id + i] = e.currentTarget.value;
                    keep();
                    compare();
                  },
                }),
              )
            ),
          ),
          change,
        );
      }),
      { id: "home-numbers" },
    );
  }
  function history() {
    if (!saved.log.length) return h("p", { class: "muted", text: "Your workouts show here once you log one." });
    return h(
      "ul",
      { class: "home-log" },
      [...saved.log].reverse().slice(0, 60).map((e) =>
        h(
          "li",
          {},
          h(
            "div",
            { class: "row between" },
            h("b", { text: (e.week ? "Week " + e.week + ": " : "") + e.title }),
            h("button", {
              class: "btn sm",
              text: "Delete",
              "aria-label": "Delete " + e.title + ", " + dayText(e.on),
              onclick: () => {
                saved.log = saved.log.filter((x) => x.id !== e.id);
                keep();
                draw("h3");
              },
            }),
          ),
          h("small", {
            text: [dayText(e.on), e.minutes + " min", e.level, GEAR[e.gear || ""]?.name, e.feel && FEELS[e.feel]]
              .filter(Boolean).join(" · "),
          }),
          Object.entries(e.sets || {}).map(([id, text]) =>
            EXERCISES[id] ? h("p", { text: version(id, e.gear).name + ": " + text }) : null
          ),
          e.count ? h("p", { text: e.count + " " + (classById(e.class || "")?.count?.what || "reps") }) : null,
          e.note ? h("p", { class: "muted", text: e.note }) : null,
        )
      ),
    );
  }
  function progress() {
    const days = calendar(saved),
      all = badges(saved),
      hours = saved.log.reduce((sum, e) => sum + (e.minutes || 0), 0) / 60;
    const stat = (n, text) => h("div", {}, h("b", { text: n }), h("small", { text }));
    const run = weeksInARow(saved);
    const trained = days.filter((d) => d.on).length;
    return [
      h("h3", { tabIndex: -1, text: "Your progress" }),
      h(
        "div",
        { class: "home-stats" },
        stat(saved.log.length, "workouts"),
        stat(hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10, "hours"),
        stat(run, run === 1 ? "week in a row" : "weeks in a row"),
      ),
      h(
        "div",
        { class: "home-part" },
        h("p", { class: "muted", text: "The last 12 weeks, Monday at the top of each column" }),
        h(
          "div",
          {
            class: "home-cal",
            role: "img",
            "aria-label": "You trained on " + plural(trained, "day") + " in the last 12 weeks",
          },
          days.map((d) =>
            h("i", { class: [d.on && "on", d.now && "now", d.later && "later"].filter(Boolean).join(" ") })
          ),
        ),
      ),
      h("div", {}, logOther(), numbers()),
      h("h3", { text: "Badges" }),
      h(
        "ul",
        { class: "home-badges" },
        all.map((b) =>
          h(
            "li",
            { class: b.got ? "" : "to-go" },
            badge(b),
            h("b", { text: b.name }),
            h("small", { text: (b.got ? "Got it. " : "") + b.how }),
          )
        ),
      ),
      h("h3", { text: "Your log" }),
      history(),
      h("p", {
        class: "muted",
        text:
          "Your log is saved on this device only. It goes away when you sign out and comes back when you sign in here.",
      }),
      saved.log.length || Object.values(saved.numbers).some(Boolean) ? reset() : null,
    ];
  }
  function reset() {
    if (!state.clearing) {
      return h("button", {
        class: "btn ghost sm",
        text: "Erase my log",
        onclick: () => {
          state.clearing = true;
          draw();
          host.querySelector("#home-clear")?.focus();
        },
      });
    }
    const button = (cls, text, erase) =>
      h("button", {
        class: cls,
        id: erase ? "home-clear" : null,
        text,
        onclick: () => {
          if (erase) Object.assign(saved, { log: [], numbers: {}, live: null, round: 1 });
          state.clearing = false;
          keep();
          draw("h3");
        },
      });
    return h(
      "div",
      { class: "row" },
      h("p", { text: "Erase every workout, badge and number? You can't undo this." }),
      button("btn danger sm", "Erase", true),
      button("btn sm", "Keep", false),
    );
  }

  // ---- every exercise ----
  /** Easier, Standard and Harder, to look at one after another. @param {ReturnType<typeof version>} x */
  function threeVersions(x) {
    const shown = h("div");
    const see = (level) => {
      for (const b of buttons.children) b.setAttribute("aria-pressed", String(b.textContent === level));
      fill(shown, h("p", { text: x.levels[level] }), pictureOf(x, level));
    };
    const buttons = h(
      "div",
      { class: "seg three", role: "group", "aria-label": "Version of " + x.name },
      LEVELS.map((level) => h("button", { text: level, onclick: () => see(level) })),
    );
    see(saved.level);
    return h("div", { class: "home-versions" }, buttons, shown);
  }
  const library = () => [
    h("h3", { tabIndex: -1, text: "Every exercise" }),
    gear(),
    ...Object.entries(GROUPS).map(([group, title]) =>
      h(
        "section",
        { class: "home-part" },
        h("h3", { text: title }),
        h(
          "div",
          {},
          Object.keys(EXERCISES).filter((id) => EXERCISES[id].group === group).map((id) => {
            const x = exercise(id);
            // Each version that says something else is read and marked by itself.
            const own = SWAPS[saved.gear][id] ? id + "-" + saved.gear : id;
            return fold(x.name, x.kit || "No equipment", [
              threeVersions(x),
              howTo(x),
              mark("exercise:" + own, x.name, x),
            ]);
          }),
        ),
      )
    ),
  ];

  const TABS = {
    program: ["Program", program],
    classes: ["Classes", classes],
    progress: ["Progress", progress],
    exercises: ["Exercises", library],
  };
  function home() {
    return [
      h(
        "div",
        { class: "seg home-tabs", role: "group", "aria-label": "Show" },
        Object.entries(TABS).map(([id, [text]]) =>
          h("button", {
            text,
            "data-tab": id,
            "aria-pressed": String(state.tab === id),
            onclick: () => {
              Object.assign(state, { tab: id, news: null, clearing: false });
              draw();
              host.querySelector(`[data-tab="${id}"]`)?.focus({ preventScroll: true });
            },
          })
        ),
      ),
      .../** @type {any} */ (TABS[state.tab][1])(),
    ];
  }

  /** A link to the section for trans and nonbinary players opens it, once it's on the page. */
  function openTrans() {
    const section = /** @type {HTMLDetailsElement | null} */ (host.querySelector("#home-trans"));
    if (!section) return;
    section.open = true;
    section.scrollIntoView({ block: "start" });
    section.querySelector("summary")?.focus({ preventScroll: true });
  }

  draw();
  if (open === "trans") queueMicrotask(openTrans);
  return [
    offline ? null : h("a", { href: "#training/work", class: "link", text: "← Work out" }),
    h("h2", { class: "page-title", text: "Train at home" }),
    h("p", { class: "sub", text: "A 12-week program, timed classes, stretching and mobility for water polo." }),
    host,
  ];
}
